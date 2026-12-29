import { Hono } from "hono";
import { stream } from "hono/streaming";
import { xmlChunks, csvChunks, SOURCE_LABEL, type Danmaku } from "@bdc/core";
import type { Engine } from "../engine/index.ts";
import { DM_COLS, bigrams, exportPublicDanuni, type DmRow } from "../store/db.ts";

export function registerData(api: Hono, engine: Engine) {
  const db = engine.db;
  api.get("/tasks/:id/analytics", (c) => {
    const t = engine.task(c.req.param("id"));
    if (!t) return c.json({ ok: false, error: "任务不存在" }, 404);
    const cid = t.cid;
    const daily = db
      .prepare(
        `SELECT date(ctime+28800,'unixepoch') AS d, COUNT(*) AS n FROM danmaku WHERE cid=? GROUP BY d ORDER BY d`,
      )
      .all(cid);
    const dur =
      (t.duration ?? 0) * 1000 ||
      ((db.prepare("SELECT MAX(progress) AS m FROM danmaku WHERE cid=?").get(cid) as any)?.m ?? 0) + 1;
    const binMs = Math.max(1000, Math.ceil(dur / 120));
    const density = db
      .prepare(
        `SELECT CAST(progress / ? AS INTEGER) AS b, COUNT(*) AS n FROM danmaku WHERE cid=? GROUP BY b ORDER BY b`,
      )
      .all(binMs, cid);
    const modes = db
      .prepare(`SELECT mode, COUNT(*) AS n FROM danmaku WHERE cid=? GROUP BY mode ORDER BY n DESC`)
      .all(cid);
    const sources = db
      .prepare(`SELECT source, COUNT(*) AS n FROM danmaku WHERE cid=? GROUP BY source`)
      .all(cid)
      .map((r: any) => ({ ...r, label: SOURCE_LABEL[r.source] }));
    const hours = db
      .prepare(
        `SELECT CAST(strftime('%H', ctime+28800, 'unixepoch') AS INTEGER) AS h, COUNT(*) AS n FROM danmaku WHERE cid=? GROUP BY h ORDER BY h`,
      )
      .all(cid);
    const topContent = db
      .prepare(`SELECT content, COUNT(*) AS n FROM danmaku WHERE cid=? GROUP BY content ORDER BY n DESC LIMIT 15`)
      .all(cid);
    const topUsers = db
      .prepare(
        `SELECT mid_hash AS midHash, COUNT(*) AS n FROM danmaku WHERE cid=? GROUP BY mid_hash ORDER BY n DESC LIMIT 15`,
      )
      .all(cid);
    const users = (db.prepare(`SELECT COUNT(DISTINCT mid_hash) AS n FROM danmaku WHERE cid=?`).get(cid) as any).n;
    const steps = db
      .prepare(`SELECT at, date, fetched, added FROM steps WHERE task_id=? ORDER BY at DESC LIMIT 400`)
      .all(t.id)
      .reverse();
    const rounds = db
      .prepare(
        `SELECT at, added, deleted, evicted, recovered, fetched, bili_count AS biliCount, local_count AS localCount, ms, interval FROM rounds WHERE task_id=? ORDER BY at DESC LIMIT 300`,
      )
      .all(t.id)
      .reverse();
    const causes = db
      .prepare(
        `SELECT missing_kind AS kind, missing_cause AS cause, COUNT(*) AS n FROM danmaku WHERE cid=? AND missing_since IS NOT NULL GROUP BY missing_kind, missing_cause`,
      )
      .all(cid);
    // 疑似屏蔽词: 在 "已删除" 里出现得远比在全部弹幕里频繁的 2 字片段
    const del = db.prepare(`SELECT content FROM danmaku WHERE cid=? AND missing_kind=1 LIMIT 5000`).all(cid) as {
      content: string;
    }[];
    let keywords: { word: string; n: number; lift: number }[] = [];
    if (del.length >= 3) {
      const base = db.prepare(`SELECT content FROM danmaku WHERE cid=? ORDER BY random() LIMIT 20000`).all(cid) as {
        content: string;
      }[];
      const cnt = (rows: { content: string }[]) => {
        const m = new Map<string, number>();
        for (const r of rows) for (const g of bigrams(r.content)) m.set(g, (m.get(g) ?? 0) + 1);
        return m;
      };
      const dm = cnt(del),
        bm = cnt(base);
      keywords = [...dm]
        .filter(([, n]) => n >= 2)
        .map(([word, n]) => ({ word, n, lift: n / del.length / (((bm.get(word) ?? 0) + 1) / (base.length + 1)) }))
        .sort((a, b) => b.lift * Math.log(1 + b.n) - a.lift * Math.log(1 + a.n))
        .slice(0, 20);
    }
    return c.json({
      daily,
      density: { binMs, bins: density },
      modes,
      sources,
      hours,
      topContent,
      topUsers,
      users,
      steps,
      rounds,
      causes,
      keywords,
    });
  });

  /** 弹幕浏览 */
  api.get("/tasks/:id/danmaku", (c) => {
    const t = engine.task(c.req.param("id"));
    if (!t) return c.json({ ok: false, error: "任务不存在" }, 404);
    const q = c.req.query();
    const where = ["cid=?"];
    const args: any[] = [t.cid];
    if (q.q) {
      where.push("content LIKE ?");
      args.push(`%${q.q}%`);
    }
    if (q.missing === "1") where.push("missing_since IS NOT NULL");
    if (q.missing === "deleted") where.push("missing_kind=1");
    if (q.missing === "system") where.push("missing_kind=1 AND missing_cause=1");
    if (q.missing === "user") where.push("missing_kind=1 AND missing_cause=2");
    if (q.advanced === "1") where.push("mode>=7");
    if (q.source) {
      where.push("source=?");
      args.push(+q.source);
    }
    if (q.user) {
      where.push("mid_hash=?");
      args.push(q.user);
    }
    const order =
      q.sort === "progress"
        ? "progress ASC"
        : q.sort === "old"
          ? "ctime ASC"
          : q.sort === "missing"
            ? "missing_since DESC"
            : "ctime DESC";
    const size = Math.min(500, Number(q.size ?? 50));
    const page = Math.max(1, Number(q.page ?? 1));
    const total = (db.prepare(`SELECT COUNT(*) AS n FROM danmaku WHERE ${where.join(" AND ")}`).get(...args) as any).n;
    const rows = db
      .prepare(`SELECT ${DM_COLS} FROM danmaku WHERE ${where.join(" AND ")} ORDER BY ${order} LIMIT ? OFFSET ?`)
      .all(...args, size, (page - 1) * size);
    return c.json({ total, page, size, rows });
  });

  /** 导出 (流式, 百万级也不会占满内存) */
  /** 导出前预估条数 */
  api.get("/tasks/:id/export/count", (c) => {
    const t = engine.task(c.req.param("id"));
    if (!t) return c.json({ ok: false, error: "任务不存在" }, 404);
    const r = db
      .prepare(
        `SELECT COUNT(*) AS total, IFNULL(SUM(missing_kind=1),0) AS deleted, IFNULL(SUM(missing_kind=1 AND missing_cause=1),0) AS system, IFNULL(SUM(missing_kind=1 AND missing_cause=2),0) AS user, IFNULL(SUM(missing_kind=2),0) AS evicted, IFNULL(SUM(mode>=7),0) AS advanced FROM danmaku WHERE cid=?`,
      )
      .get(t.cid);
    return c.json(r);
  });
  api.get("/tasks/:id/export", async (c) => {
    const t = engine.task(c.req.param("id"));
    if (!t) return c.json({ ok: false, error: "任务不存在" }, 404);
    const q = c.req.query();
    const fmt = q.format ?? "xml";
    const safe = (t.title || String(t.cid)).replace(/[\\/:*?"<>|]/g, "_").slice(0, 80);
    if (fmt === "binpb") {
      const bytes = await exportPublicDanuni(db, t.cid);
      return c.body(new Uint8Array(bytes), 200, {
        "Content-Type": "application/x-protobuf",
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(`${safe}.${t.cid}.binpb`)}`,
      });
    }
    const includeWeight = q.weight === "1";
    // 筛选: deleted=include|exclude|only|system|user, evicted=include|exclude, advanced=1, from/to=unix 秒, minWeight, kw=空格分隔的屏蔽词
    const where = ["cid=?"];
    const args: any[] = [t.cid];
    if (q.alive === "1" || q.deleted === "exclude") where.push("(missing_kind IS NULL OR missing_kind<>1)");
    if (q.deleted === "only") where.push("missing_kind=1");
    if (q.deleted === "system") where.push("missing_kind=1 AND missing_cause=1");
    if (q.deleted === "user") where.push("missing_kind=1 AND missing_cause=2");
    if (q.deleted === "no-system") where.push("NOT (missing_kind=1 AND COALESCE(missing_cause,0)=1)");
    if (q.deleted === "no-user") where.push("NOT (missing_kind=1 AND COALESCE(missing_cause,0)=2)");
    if (q.evicted === "exclude") where.push("(missing_kind IS NULL OR missing_kind<>2)");
    if (q.advanced === "1") where.push("mode>=7");
    if (q.from) {
      where.push("ctime>=?");
      args.push(+q.from);
    }
    if (q.to) {
      where.push("ctime<=?");
      args.push(+q.to);
    }
    if (q.minWeight) {
      where.push("(weight=0 OR weight>=?)");
      args.push(+q.minWeight);
    }
    for (const k of (q.kw ?? "").split(/\s+/).filter(Boolean).slice(0, 20)) {
      where.push("content NOT LIKE ?");
      args.push(`%${k}%`);
    }
    const iter = function* () {
      const stmt = db.prepare(`SELECT ${DM_COLS} FROM danmaku WHERE ${where.join(" AND ")} ORDER BY progress`);
      for (const r of stmt.iterate(...args) as Iterable<DmRow>) yield r as unknown as Danmaku & DmRow;
    };
    const ext = fmt === "csv" ? "csv" : fmt === "json" ? "json" : "xml";
    c.header(
      "Content-Type",
      fmt === "csv" ? "text/csv; charset=utf-8" : fmt === "json" ? "application/json" : "application/xml",
    );
    c.header("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(`${safe}.${t.cid}.${ext}`)}`);
    return stream(c, async (s) => {
      if (fmt === "csv") for (const ch of csvChunks(iter())) await s.write(ch);
      else if (fmt === "json") {
        await s.write(`{"cid":${t.cid},"title":${JSON.stringify(t.title)},"exportedAt":${Date.now()},"danmaku":[\n`);
        let first = true,
          buf = "";
        for (const r of iter()) {
          buf += (first ? "" : ",\n") + JSON.stringify(r);
          first = false;
          if (buf.length > 65536) {
            await s.write(buf);
            buf = "";
          }
        }
        await s.write(buf + "\n]}\n");
      } else for (const ch of xmlChunks(t.cid, iter(), { includeWeight, maxlimit: t.total })) await s.write(ch);
    });
  });

  /** 最近抢救下来的已删除弹幕 (全部任务) */
  api.get("/rescued", (c) => {
    const limit = Math.min(500, Number(c.req.query("limit") ?? 100));
    const rows = db
      .prepare(
        `SELECT d.cid, d.id, d.content, d.ctime, d.progress, d.color, d.mode, d.missing_since AS missingSince,
      d.missing_cause AS cause, (SELECT title FROM tasks t WHERE t.cid=d.cid LIMIT 1) AS title, (SELECT id FROM tasks t WHERE t.cid=d.cid LIMIT 1) AS taskId
      FROM danmaku d WHERE d.missing_kind=1 ORDER BY d.missing_since DESC LIMIT ?`,
      )
      .all(limit);
    return c.json(rows);
  });
}
