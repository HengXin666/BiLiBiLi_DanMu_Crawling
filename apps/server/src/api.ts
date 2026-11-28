import { Hono } from "hono";
import { streamSSE, stream } from "hono/streaming";
import { BiliError, KIND_LABEL, maskCookie, xmlChunks, csvChunks, SOURCE_LABEL, type Danmaku } from "@bdc/core";
import type { Engine } from "./engine.ts";
import { hub, type ServerEvent } from "./events.ts";
import { DM_COLS, type DmRow } from "./db.ts";
import { importLegacy } from "./legacy.ts";

const VERSION = "3.0.0-alpha.1";

export function createApi(engine: Engine, opts: { token?: string; legacyDir?: string }) {
  const api = new Hono();
  const db = engine.db;

  api.onError((e, c) => {
    if (e instanceof BiliError) return c.json({ ok: false, kind: e.kind, error: `${KIND_LABEL[e.kind]}: ${e.message}` }, 400);
    console.error(e);
    return c.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, 500);
  });

  // ---- 可选访问令牌 ----
  api.use("*", async (c, next) => {
    if (!opts.token || c.req.path.endsWith("/health") || c.req.path.endsWith("/auth")) return next();
    const h = c.req.header("authorization")?.replace(/^Bearer\s+/i, "") ?? c.req.query("token");
    if (h !== opts.token) return c.json({ ok: false, error: "需要访问令牌", needToken: true }, 401);
    return next();
  });

  api.get("/health", (c) => c.json({ ok: true, version: VERSION, mode: "local", needToken: !!opts.token }));
  api.post("/auth", async (c) => {
    const { token } = await c.req.json();
    return c.json({ ok: !opts.token || token === opts.token });
  });

  // ---- SSE ----
  api.get("/events", (c) =>
    streamSSE(c, async (s) => {
      const send = (e: ServerEvent) => void s.writeSSE({ data: JSON.stringify(e) }).catch(() => {});
      hub.on("event", send);
      const ping = setInterval(() => void s.writeSSE({ event: "ping", data: "" }).catch(() => {}), 20000);
      await new Promise<void>((resolve) => s.onAbort(() => resolve()));
      clearInterval(ping);
      hub.off("event", send);
    }),
  );

  // ---- 总览 ----
  api.get("/stats", (c) => c.json(engine.stats()));
  api.get("/stats/daily", (c) => {
    // 全库: 每天新增 (按弹幕发送日) 最近 N 天 + 每天抓到的 (first_seen)
    const days = Number(c.req.query("days") ?? 180);
    const since = Math.floor(Date.now() / 1000) - days * 86400;
    const sent = db.prepare(`SELECT date(ctime+28800,'unixepoch') AS d, COUNT(*) AS n FROM danmaku WHERE ctime>=? GROUP BY d ORDER BY d`).all(since);
    const caught = db.prepare(`SELECT date(first_seen+28800,'unixepoch') AS d, COUNT(*) AS n FROM danmaku WHERE first_seen>=? GROUP BY d ORDER BY d`).all(since);
    return c.json({ sent, caught });
  });

  // ---- 设置 ----
  api.get("/settings", (c) => c.json(engine.settings));
  api.put("/settings", async (c) => {
    const b = await c.req.json();
    const p: any = {};
    if (Array.isArray(b.interval)) p.interval = [Math.max(0.5, +b.interval[0]), Math.max(+b.interval[0], +b.interval[1])];
    for (const k of ["monitorInterval", "monitorMin", "monitorMax", "maxConcurrent"]) if (b[k] !== undefined) p[k] = Math.max(1, +b[k]);
    engine.updateSettings(p);
    return c.json(engine.settings);
  });

  // ---- 账号 ----
  const accView = () => engine.pool.list().map((a) => ({
    id: a.id, uname: a.uname ?? null, mid: a.mid ?? null, face: a.face ?? null, vip: !!a.vip, status: a.status, addedAt: a.addedAt,
    lastCheckAt: a.lastCheckAt ?? null, masked: maskCookie(a.cookie), requests: a.runtime.requests, failures: a.runtime.failures,
    coolingUntil: a.runtime.cooldownUntil > Date.now() ? a.runtime.cooldownUntil : null, lastError: a.runtime.lastError ?? null,
  }));
  api.get("/accounts", (c) => c.json(accView()));
  api.post("/accounts", async (c) => {
    const { cookie } = await c.req.json();
    if (!cookie || typeof cookie !== "string") throw new BiliError("api", "请填写 SESSDATA 或完整 Cookie");
    await engine.addAccount(cookie.trim());
    return c.json(accView());
  });
  api.post("/accounts/:id/check", async (c) => { await engine.checkAccount(c.req.param("id")); return c.json(accView()); });
  api.delete("/accounts/:id", (c) => { engine.removeAccount(c.req.param("id")); return c.json(accView()); });

  const qrSessions = new Map<string, { createdAt: number; done?: boolean }>();
  api.post("/accounts/qr", async (c) => {
    const q = await engine.client.qrGenerate();
    qrSessions.set(q.key, { createdAt: Date.now() });
    return c.json(q);
  });
  api.get("/accounts/qr/:key", async (c) => {
    const key = c.req.param("key");
    const s = qrSessions.get(key);
    if (!s) return c.json({ status: "expired", message: "二维码不存在" });
    if (s.done) return c.json({ status: "ok", message: "已登录" });
    const r = await engine.client.qrPoll(key);
    if (r.status === "ok" && r.cookie) {
      s.done = true;
      const acc = await engine.addAccount(r.cookie);
      return c.json({ status: "ok", message: `已登录: ${acc.uname}`, account: { uname: acc.uname, face: acc.face } });
    }
    if (r.status === "expired") qrSessions.delete(key);
    return c.json({ status: r.status, message: r.message });
  });

  // ---- 解析 / 任务 ----
  api.post("/resolve", async (c) => {
    const { input } = await c.req.json();
    return c.json(await engine.resolve(String(input ?? "")));
  });
  api.get("/groups", (c) => c.json(engine.groups()));
  api.get("/tasks", (c) => c.json(engine.allTasks()));
  api.post("/tasks", async (c) => {
    const b = await c.req.json();
    if (!Array.isArray(b.items) || !b.items.length) throw new BiliError("api", "没有选择任何视频");
    const ids = engine.createTasks({
      title: String(b.title ?? "未命名"), kind: b.kind, sourceUrl: b.sourceUrl, cover: b.cover, items: b.items,
      range: b.range, history: b.history !== false, monitor: !!b.monitor, monitorInterval: b.monitorInterval,
    });
    return c.json({ ids });
  });
  api.post("/tasks/batch", async (c) => {
    const { ids, action, purge } = await c.req.json();
    for (const id of ids as string[]) {
      if (action === "start") engine.startHistory(id);
      else if (action === "pause") engine.pauseHistory(id);
      else if (action === "monitor-on") engine.setMonitor(id, true);
      else if (action === "monitor-off") engine.setMonitor(id, false);
    }
    if (action === "delete") engine.deleteTasks(ids, !!purge);
    return c.json({ ok: true });
  });

  api.get("/tasks/:id", (c) => {
    const t = engine.task(c.req.param("id"));
    return t ? c.json(t) : c.json({ ok: false, error: "任务不存在" }, 404);
  });
  api.post("/tasks/:id/history/start", (c) => { engine.startHistory(c.req.param("id")); return c.json({ ok: true }); });
  api.post("/tasks/:id/history/restart", (c) => { engine.startHistory(c.req.param("id"), { restart: true }); return c.json({ ok: true }); });
  api.post("/tasks/:id/history/pause", (c) => { engine.pauseHistory(c.req.param("id")); return c.json({ ok: true }); });
  api.post("/tasks/:id/monitor", async (c) => {
    const { enabled, interval } = await c.req.json();
    engine.setMonitor(c.req.param("id"), !!enabled, interval);
    return c.json({ ok: true });
  });
  api.post("/tasks/:id/monitor/now", (c) => { engine.runRoundNow(c.req.param("id")); return c.json({ ok: true }); });
  api.delete("/tasks/:id", (c) => { engine.deleteTasks([c.req.param("id")], c.req.query("purge") === "1"); return c.json({ ok: true }); });

  api.get("/tasks/:id/logs", (c) => {
    const before = Number(c.req.query("before") ?? 1e18);
    const rows = db.prepare("SELECT id, ts, level, msg FROM logs WHERE task_id=? AND id<? ORDER BY id DESC LIMIT 300").all(c.req.param("id"), before);
    return c.json(rows.reverse());
  });
  api.get("/logs", (c) => c.json((db.prepare("SELECT l.id, l.ts, l.level, l.msg, l.task_id AS taskId, t.title FROM logs l LEFT JOIN tasks t ON t.id=l.task_id ORDER BY l.id DESC LIMIT 200").all()).reverse()));

  /** 可视化用的聚合 */
  api.get("/tasks/:id/analytics", (c) => {
    const t = engine.task(c.req.param("id"));
    if (!t) return c.json({ ok: false, error: "任务不存在" }, 404);
    const cid = t.cid;
    const daily = db.prepare(`SELECT date(ctime+28800,'unixepoch') AS d, COUNT(*) AS n FROM danmaku WHERE cid=? GROUP BY d ORDER BY d`).all(cid);
    const dur = (t.duration ?? 0) * 1000 || ((db.prepare("SELECT MAX(progress) AS m FROM danmaku WHERE cid=?").get(cid) as any)?.m ?? 0) + 1;
    const binMs = Math.max(1000, Math.ceil(dur / 120));
    const density = db.prepare(`SELECT progress/? AS b, COUNT(*) AS n FROM danmaku WHERE cid=? GROUP BY b ORDER BY b`).all(binMs, cid);
    const modes = db.prepare(`SELECT mode, COUNT(*) AS n FROM danmaku WHERE cid=? GROUP BY mode ORDER BY n DESC`).all(cid);
    const sources = db.prepare(`SELECT source, COUNT(*) AS n FROM danmaku WHERE cid=? GROUP BY source`).all(cid).map((r: any) => ({ ...r, label: SOURCE_LABEL[r.source] }));
    const hours = db.prepare(`SELECT CAST(strftime('%H', ctime+28800, 'unixepoch') AS INTEGER) AS h, COUNT(*) AS n FROM danmaku WHERE cid=? GROUP BY h ORDER BY h`).all(cid);
    const topContent = db.prepare(`SELECT content, COUNT(*) AS n FROM danmaku WHERE cid=? GROUP BY content ORDER BY n DESC LIMIT 15`).all(cid);
    const topUsers = db.prepare(`SELECT mid_hash AS midHash, COUNT(*) AS n FROM danmaku WHERE cid=? GROUP BY mid_hash ORDER BY n DESC LIMIT 15`).all(cid);
    const users = (db.prepare(`SELECT COUNT(DISTINCT mid_hash) AS n FROM danmaku WHERE cid=?`).get(cid) as any).n;
    const steps = db.prepare(`SELECT at, date, fetched, added FROM steps WHERE task_id=? ORDER BY at DESC LIMIT 400`).all(t.id).reverse();
    const rounds = db.prepare(`SELECT at, added, deleted, evicted, recovered, fetched, bili_count AS biliCount, local_count AS localCount, ms, interval FROM rounds WHERE task_id=? ORDER BY at DESC LIMIT 300`).all(t.id).reverse();
    return c.json({ daily, density: { binMs, bins: density }, modes, sources, hours, topContent, topUsers, users, steps, rounds });
  });

  /** 弹幕浏览 */
  api.get("/tasks/:id/danmaku", (c) => {
    const t = engine.task(c.req.param("id"));
    if (!t) return c.json({ ok: false, error: "任务不存在" }, 404);
    const q = c.req.query();
    const where = ["cid=?"];
    const args: any[] = [t.cid];
    if (q.q) { where.push("content LIKE ?"); args.push(`%${q.q}%`); }
    if (q.missing === "1") where.push("missing_since IS NOT NULL");
    if (q.missing === "deleted") where.push("missing_kind=1");
    if (q.advanced === "1") where.push("mode>=7");
    if (q.source) { where.push("source=?"); args.push(+q.source); }
    if (q.user) { where.push("mid_hash=?"); args.push(q.user); }
    const order = q.sort === "progress" ? "progress ASC" : q.sort === "old" ? "ctime ASC" : q.sort === "missing" ? "missing_since DESC" : "ctime DESC";
    const size = Math.min(500, Number(q.size ?? 50));
    const page = Math.max(1, Number(q.page ?? 1));
    const total = (db.prepare(`SELECT COUNT(*) AS n FROM danmaku WHERE ${where.join(" AND ")}`).get(...args) as any).n;
    const rows = db.prepare(`SELECT ${DM_COLS} FROM danmaku WHERE ${where.join(" AND ")} ORDER BY ${order} LIMIT ? OFFSET ?`).all(...args, size, (page - 1) * size);
    return c.json({ total, page, size, rows });
  });

  /** 导出 (流式, 百万级也不会占满内存) */
  api.get("/tasks/:id/export", (c) => {
    const t = engine.task(c.req.param("id"));
    if (!t) return c.json({ ok: false, error: "任务不存在" }, 404);
    const fmt = c.req.query("format") ?? "xml";
    const onlyAlive = c.req.query("alive") === "1";
    const includeWeight = c.req.query("weight") === "1";
    const iter = function* () {
      const stmt = db.prepare(`SELECT ${DM_COLS} FROM danmaku WHERE cid=? ${onlyAlive ? "AND missing_since IS NULL" : ""} ORDER BY progress`);
      for (const r of stmt.iterate(t.cid) as Iterable<DmRow>) yield r as unknown as Danmaku & DmRow;
    };
    const safe = (t.title || String(t.cid)).replace(/[\\/:*?"<>|]/g, "_").slice(0, 80);
    const ext = fmt === "csv" ? "csv" : fmt === "json" ? "json" : "xml";
    c.header("Content-Type", fmt === "csv" ? "text/csv; charset=utf-8" : fmt === "json" ? "application/json" : "application/xml");
    c.header("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(`${safe}.${t.cid}.${ext}`)}`);
    return stream(c, async (s) => {
      if (fmt === "csv") for (const ch of csvChunks(iter())) await s.write(ch);
      else if (fmt === "json") {
        await s.write(`{"cid":${t.cid},"title":${JSON.stringify(t.title)},"exportedAt":${Date.now()},"danmaku":[\n`);
        let first = true, buf = "";
        for (const r of iter()) { buf += (first ? "" : ",\n") + JSON.stringify(r); first = false; if (buf.length > 65536) { await s.write(buf); buf = ""; } }
        await s.write(buf + "\n]}\n");
      } else for (const ch of xmlChunks(t.cid, iter(), { includeWeight, maxlimit: t.total })) await s.write(ch);
    });
  });

  /** 最近抢救下来的已删除弹幕 (全部任务) */
  api.get("/rescued", (c) => {
    const limit = Math.min(500, Number(c.req.query("limit") ?? 100));
    const rows = db.prepare(`SELECT d.cid, d.id, d.content, d.ctime, d.progress, d.color, d.mode, d.missing_since AS missingSince,
      (SELECT title FROM tasks t WHERE t.cid=d.cid LIMIT 1) AS title, (SELECT id FROM tasks t WHERE t.cid=d.cid LIMIT 1) AS taskId
      FROM danmaku d WHERE d.missing_kind=1 ORDER BY d.missing_since DESC LIMIT ?`).all(limit);
    return c.json(rows);
  });

  // ---- 旧版数据导入 ----
  api.post("/import/legacy", async (c) => {
    const b = await c.req.json().catch(() => ({}));
    const dir = b.dir || opts.legacyDir;
    if (!dir) throw new BiliError("api", "请填写旧版数据目录 (reqData 所在目录)");
    return c.json(importLegacy(engine, dir));
  });
  api.get("/import/legacy", (c) => c.json({ defaultDir: opts.legacyDir ?? null }));

  return api;
}
