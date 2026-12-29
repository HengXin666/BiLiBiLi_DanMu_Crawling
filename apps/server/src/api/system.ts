import { Hono } from "hono";
import { BiliError } from "@bdc/core";
import type { Engine } from "../engine/index.ts";
import { importLegacy } from "../store/legacy.ts";
import { backfillAll, linkTask } from "../store/backfill.ts";

export function registerSystem(api: Hono, engine: Engine, opts: { token?: string; legacyDir?: string }) {
  const db = engine.db;
  // ---- 总览 ----
  api.get("/stats", (c) => c.json(engine.stats()));
  api.get("/stats/requests", (c) => c.json(engine.requestSeries(Math.min(180, Number(c.req.query("minutes") ?? 30)))));
  api.get("/stats/daily", (c) => {
    // 全库: 每天新增 (按弹幕发送日) 最近 N 天 + 每天抓到的 (first_seen)
    const days = Number(c.req.query("days") ?? 180);
    const since = Math.floor(Date.now() / 1000) - days * 86400;
    const sent = db
      .prepare(
        `SELECT date(ctime+28800,'unixepoch') AS d, COUNT(*) AS n FROM danmaku WHERE ctime>=? GROUP BY d ORDER BY d`,
      )
      .all(since);
    const caught = db
      .prepare(
        `SELECT date(first_seen+28800,'unixepoch') AS d, COUNT(*) AS n FROM danmaku WHERE first_seen>=? GROUP BY d ORDER BY d`,
      )
      .all(since);
    return c.json({ sent, caught });
  });

  // ---- 设置 ----
  api.get("/settings", (c) => c.json(engine.settings));
  api.put("/settings", async (c) => {
    const b = await c.req.json();
    const p: any = {};
    if (Array.isArray(b.interval))
      p.interval = [Math.max(0.5, +b.interval[0]), Math.max(+b.interval[0], +b.interval[1])];
    for (const k of [
      "monitorInterval",
      "monitorMin",
      "monitorMax",
      "maxConcurrent",
      "requestBudget",
      "monitorTarget",
      "subInterval",
    ])
      if (b[k] !== undefined) p[k] = Math.max(1, +b[k]);
    engine.updateSettings(p);
    return c.json(engine.settings);
  });

  api.get("/stats/load", (c) => c.json(engine.accountLoad()));

  // ---- 全部暂停 / 恢复 ----
  api.post("/control/pause", (c) => c.json({ ok: true, paused: engine.pauseAll() }));
  api.post("/control/resume", (c) => {
    engine.resumeAll();
    return c.json({ ok: true });
  });

  // ---- 回填 / 关联 ----
  api.post("/backfill", async (c) => {
    engine.setSetting("backfillTried", {});
    return c.json(await backfillAll(engine));
  });
  api.post("/tasks/:id/link", async (c) => {
    const { input } = await c.req.json();
    return c.json(await linkTask(engine, c.req.param("id"), String(input ?? "")));
  });

  // ---- 旧版数据导入 ----
  api.post("/import/legacy", async (c) => {
    const b = await c.req.json().catch(() => ({}));
    const dir = b.dir || opts.legacyDir;
    if (!dir) throw new BiliError("api", "请填写旧版数据目录 (reqData 所在目录)");
    return c.json(await importLegacy(engine, dir));
  });
  api.get("/import/legacy", (c) => c.json({ defaultDir: opts.legacyDir ?? null }));
}
