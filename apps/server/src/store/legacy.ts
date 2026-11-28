import { DatabaseSync } from "node:sqlite";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { defaultHistoryState, Source, type Danmaku } from "@bdc/core";
import type { Engine } from "../engine/index.ts";

/** 导入 1.x / 2.x Python 版的数据目录 (reqData/<任务>/<cid>_config.json + <cid>_dm_data.db) */
export function importLegacy(
  engine: Engine,
  root: string,
): { tasks: number; danmaku: number; accounts: number; skipped: string[] } {
  const res = { tasks: 0, danmaku: 0, accounts: 0, skipped: [] as string[] };
  if (!existsSync(root)) throw new Error(`目录不存在: ${root}`);
  engine.setSetting("legacyDir", root);
  const walk = (dir: string, out: string[]) => {
    for (const f of readdirSync(dir)) {
      const p = join(dir, f);
      const st = statSync(p);
      if (st.isDirectory()) walk(p, out);
      else if (/^\d+_config\.json$/.test(f)) out.push(p);
      else if (f === "main_config.json") out.push(p);
    }
  };
  const files: string[] = [];
  walk(root, files);

  for (const f of files.filter((x) => basename(x) === "main_config.json")) {
    try {
      const cfg = JSON.parse(readFileSync(f, "utf8"));
      for (const c of cfg.cookies ?? []) {
        // 只存, 不在这里校验 (校验要联网); 状态 unknown, 用到时失效会被自动停用
        const exists = engine.loadAccounts().some((a) => a.cookie === c);
        if (!exists && c) {
          engine.saveAccount({ id: crypto.randomUUID(), cookie: c, status: "unknown", addedAt: Date.now() });
          res.accounts++;
        }
      }
      if (Array.isArray(cfg.timer) && cfg.timer.length === 2)
        engine.updateSettings({ interval: [Number(cfg.timer[0]), Number(cfg.timer[1])] });
    } catch (e) {
      res.skipped.push(`${f}: ${e}`);
    }
  }
  engine.pool.setAccounts(engine.loadAccounts());

  const byDir = new Map<string, string[]>();
  for (const f of files.filter((x) => basename(x) !== "main_config.json")) {
    const d = dirname(dirname(f)) === root ? dirname(f) : dirname(dirname(f));
    byDir.set(d, [...(byDir.get(d) ?? []), f]);
  }
  for (const [dir, cfgs] of byDir) {
    const items: { cid: number; title: string; done: boolean; range: [number, number]; cursor?: number }[] = [];
    for (const f of cfgs) {
      try {
        const c = JSON.parse(readFileSync(f, "utf8"));
        const dbPath = f.replace(/_config\.json$/, "_dm_data.db");
        let rows: Danmaku[] = [];
        if (existsSync(dbPath)) {
          const ldb = new DatabaseSync(dbPath, { readOnly: true });
          rows = (
            ldb
              .prepare(
                "SELECT CAST(id AS TEXT) AS id, progress, mode, fontsize, color, mid_hash AS midHash, content, CAST(ctime AS INTEGER) AS ctime, action, pool, id_str AS idStr, attr, weight, animation, colorful FROM danmaku",
              )
              .all() as any[]
          ).map((r) => ({
            id: r.idStr || String(r.id),
            progress: r.progress,
            mode: r.mode,
            fontsize: r.fontsize,
            color: r.color,
            midHash: r.midHash,
            content: r.content,
            ctime: r.ctime,
            weight: r.weight,
            action: r.action,
            pool: r.pool,
            attr: r.attr,
            animation: r.animation ?? undefined,
            colorful: r.colorful ?? undefined,
          }));
          ldb.close();
        }
        for (let i = 0; i < rows.length; i += 5000)
          res.danmaku += engine.store.ingest(
            c.cid,
            rows.slice(i, i + 5000),
            Source.Import,
            Math.floor(Date.now() / 1000),
          ).added;
        items.push({
          cid: c.cid,
          title: c.title || `cid ${c.cid}`,
          done: c.status === "爬取历史弹幕完成",
          range: (c.range ?? [0, 0]) as [number, number],
          cursor: c.currentTime,
        });
      } catch (e) {
        res.skipped.push(`${f}: ${e}`);
      }
    }
    if (!items.length) continue;
    const ids = engine.createTasks({
      title: `[导入] ${basename(dir)}`,
      kind: "legacy",
      items: items.map((i) => ({ cid: i.cid, title: i.title })),
      history: false,
    });
    ids.forEach((id, k) => {
      const it = items[k];
      const h = {
        ...defaultHistoryState(it.range),
        completedOnce: it.done,
        phase: it.done ? ("done" as const) : ("paused" as const),
        cursor: it.done || !it.cursor ? null : new Date((it.cursor + 8 * 3600) * 1000).toISOString().slice(0, 10),
      };
      engine.db.prepare("UPDATE tasks SET history=?, ratio=? WHERE id=?").run(JSON.stringify(h), it.done ? 1 : 0, id);
      engine.emitTask(id);
    });
    res.tasks += ids.length;
  }
  setTimeout(() => void import("./backfill.ts").then((m) => m.backfillAll(engine)), 500);
  return res;
}
