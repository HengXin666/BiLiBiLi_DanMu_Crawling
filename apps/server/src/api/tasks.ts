import { Hono } from "hono";
import { stream } from "hono/streaming";
import { BiliError, KIND_LABEL } from "@bdc/core";
import { mergeDanuniBundles } from "@bdc/core/danuni";
import type { Engine } from "../engine/index.ts";
import { checkCreator } from "../engine/creator.ts";

export function registerTasks(api: Hono, engine: Engine, opts: { token?: string; legacyDir?: string }) {
  const db = engine.db;
  // ---- 解析 / 任务 ----
  api.post("/resolve", async (c) => {
    const { input, account } = await c.req.json();
    return c.json(await engine.resolve(String(input ?? ""), { account }));
  });
  /** 流式解析: 每解析出一批分P就推一行 NDJSON, 收藏夹很大时前端能实时看到进度 */
  api.post("/resolve/stream", async (c) => {
    const { input, account } = await c.req.json();
    const abort = new AbortController();
    return stream(c, async (s) => {
      s.onAbort(() => abort.abort());
      const send = (o: unknown) => s.write(JSON.stringify(o) + "\n");
      try {
        const res = await engine.resolve(String(input ?? ""), {
          account,
          signal: abort.signal,
          onProgress: (p) =>
            void send({
              type: "progress",
              stage: p.stage,
              found: p.found,
              items: p.items?.map((i) => ({ cid: i.cid, title: i.title, videoTitle: i.videoTitle, bvid: i.bvid })),
            }),
        });
        await send({ type: "result", result: res });
      } catch (e) {
        await send({
          type: "error",
          error: e instanceof BiliError ? `${KIND_LABEL[e.kind]}: ${e.message}` : String(e),
          kind: e instanceof BiliError ? e.kind : undefined,
        });
      }
    });
  });
  api.get("/groups", (c) => c.json(engine.groups()));
  api.get("/tasks", (c) => c.json(engine.allTasks()));
  api.post("/tasks", async (c) => {
    const b = await c.req.json();
    if (!Array.isArray(b.items) || !b.items.length) throw new BiliError("api", "没有选择任何视频");
    const ids = engine.createTasks({
      title: String(b.title ?? "未命名"),
      kind: b.kind,
      sourceUrl: b.sourceUrl,
      cover: b.cover,
      items: b.items,
      range: b.range,
      history: b.history !== false,
      monitor: !!b.monitor,
      monitorInterval: b.monitorInterval,
    });
    // 跟踪新增: 合集/收藏夹/UP 主出新视频, 或视频补发新分P 时自动加入同一分组
    let sub = null;
    if (b.subscribe && b.track) {
      const gid = (engine.db.prepare("SELECT group_id FROM tasks WHERE id=?").get(ids[0]) as any)?.group_id;
      sub = engine.subs.create({
        target: b.subscribe,
        title: String(b.title ?? "订阅"),
        cover: b.cover,
        groupId: gid,
        items: b.allItems ?? b.items,
        opts: { history: b.history !== false, monitor: !!b.monitor, range: b.range },
        account: b.account,
      });
    }
    return c.json({ ids, sub });
  });
  api.post("/tasks/batch", async (c) => {
    const { ids, action, purge } = await c.req.json();
    const skipped: string[] = [];
    for (const id of ids as string[]) {
      if (action === "start") {
        const r = engine.startHistory(id);
        if (!r.ok) skipped.push(id);
      } else if (action === "pause") engine.pauseHistory(id);
      else if (action === "monitor-on") engine.setMonitor(id, true);
      else if (action === "monitor-off") engine.setMonitor(id, false);
    }
    if (action === "delete") engine.deleteTasks(ids, !!purge);
    return c.json({
      ok: true,
      skipped: skipped.length,
      note: skipped.length
        ? `${skipped.length} 个任务已进入过实时监听, 不能补充爬取历史 (可在详情页从头重爬)`
        : undefined,
    });
  });

  api.get("/tasks/:id", (c) => {
    const t = engine.task(c.req.param("id"));
    return t ? c.json(t) : c.json({ ok: false, error: "任务不存在" }, 404);
  });
  api.post("/tasks/:id/creator", async (c) => {
    const body = await c.req.json().catch(() => null);
    if (typeof body?.accountId !== "string" || !body.accountId.trim())
      return c.json({ ok: false, error: "请选择账号" }, 400);
    const result = await checkCreator(engine, c.req.param("id"), body.accountId, body.crawl === true, c.req.raw.signal);
    if (result.status) return c.json({ ok: false, error: result.error }, result.status);
    return c.json({ ok: true, creator: result.creator });
  });
  api.get("/tasks/:id/creator/export", async (c) => {
    if (!opts.token || c.req.header("authorization") !== `Bearer ${opts.token}`)
      return c.json({ ok: false, error: "创作中心导出需要配置 BDC_TOKEN 并使用 Bearer 凭证" }, 403);
    const task = engine.row(c.req.param("id"));
    if (!task) return c.json({ ok: false, error: "任务不存在" }, 404);
    const accountId = c.req.query("accountId");
    if (!task.aid || !accountId || !engine.loadAccounts().some((account) => account.id === accountId))
      return c.json({ ok: false, error: "请选择账号并关联视频" }, 400);
    const bundles = engine.store.creatorBundles({ cid: task.cid, aid: task.aid, accountId });
    if (!bundles.length) return c.json({ ok: false, error: "没有此账号的创作中心数据" }, 404);
    const result = bundles.length === 1 ? bundles[0] : await mergeDanuniBundles(bundles);
    return c.body(new Uint8Array(result), 200, {
      "Cache-Control": "private, no-store",
      "Content-Type": "application/x-protobuf",
      "Content-Disposition": `attachment; filename="creator.${task.cid}.binpb"`,
    });
  });
  api.post("/tasks/:id/history/start", (c) => {
    const r = engine.startHistory(c.req.param("id"));
    return c.json(r.ok ? { ok: true } : { ok: false, error: r.reason }, r.ok ? 200 : 409);
  });
  api.post("/tasks/:id/history/restart", (c) => {
    engine.startHistory(c.req.param("id"), { restart: true });
    return c.json({ ok: true });
  });
  api.post("/tasks/:id/history/pause", (c) => {
    engine.pauseHistory(c.req.param("id"));
    return c.json({ ok: true });
  });
  api.post("/tasks/:id/monitor", async (c) => {
    const { enabled, interval } = await c.req.json();
    engine.setMonitor(c.req.param("id"), !!enabled, interval);
    return c.json({ ok: true });
  });
  api.post("/tasks/:id/monitor/now", (c) => {
    engine.runRoundNow(c.req.param("id"));
    return c.json({ ok: true });
  });
  api.delete("/tasks/:id", (c) => {
    engine.deleteTasks([c.req.param("id")], c.req.query("purge") === "1");
    return c.json({ ok: true });
  });

  api.get("/tasks/:id/logs", (c) => {
    const before = Number(c.req.query("before") ?? 1e18);
    const rows = db
      .prepare("SELECT id, ts, level, msg FROM logs WHERE task_id=? AND id<? ORDER BY id DESC LIMIT 300")
      .all(c.req.param("id"), before);
    return c.json(rows.reverse());
  });
  api.get("/logs", (c) =>
    c.json(
      db
        .prepare(
          "SELECT l.id, l.ts, l.level, l.msg, l.task_id AS taskId, t.title FROM logs l LEFT JOIN tasks t ON t.id=l.task_id ORDER BY l.id DESC LIMIT 200",
        )
        .all()
        .reverse(),
    ),
  );

  /** 可视化用的聚合 */
}
