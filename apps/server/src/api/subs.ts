import { Hono } from "hono";
import type { Engine } from "../engine/index.ts";
import { type SubTarget } from "@bdc/core";

export function registerSubs(api: Hono, engine: Engine, opts: { token?: string; legacyDir?: string }) {
  // ---- 订阅 (UP 主 / 合集 / 系列 / 收藏夹 / 番剧 / 新分P) ----
  api.get("/subs", (c) => c.json(engine.subs.list()));
  api.post("/subs", async (c) => {
    const b = await c.req.json();
    const opts = { history: b.history !== false, monitor: !!b.monitor, onlyNew: !!b.onlyNew, range: b.range };
    const out = [];
    for (const t of (b.targets ?? []) as (SubTarget & { title?: string; cover?: string })[]) {
      const title = t.title ?? (t.type === "up" ? `UP 主「${(t as any).name ?? t.mid}」` : "订阅");
      out.push(
        engine.subs.create({ target: t, title, cover: t.cover, opts, interval: b.interval, account: b.account }),
      );
    }
    // 立即扫描: 排在接下来几分钟内打散, 不一起发
    for (const [i, s] of out.entries())
      if (b.scanNow !== false)
        engine.db
          .prepare("UPDATE subscriptions SET next_scan_at=? WHERE id=?")
          .run(Math.floor(Date.now() / 1000) + 5 + i * 20, s.id);
    return c.json(out);
  });
  api.patch("/subs/:id", async (c) => {
    engine.subs.update(c.req.param("id"), await c.req.json());
    return c.json({ ok: true });
  });
  api.delete("/subs/:id", (c) => {
    engine.subs.remove(c.req.param("id"));
    return c.json({ ok: true });
  });
  api.post("/subs/:id/scan", (c) => {
    engine.subs.scanNow(c.req.param("id"));
    return c.json({ ok: true });
  });

  /** 某个账号关注的 UP 主 */
}
