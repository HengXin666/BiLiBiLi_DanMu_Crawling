import { Hono } from "hono";
import { BiliError, maskCookie, tvQrGenerate, tvQrPoll, type TvToken } from "@bdc/core";
import type { Engine } from "../engine/index.ts";
import { Resolver } from "@bdc/core";

export function registerAccounts(api: Hono, engine: Engine) {
  // ---- 账号 ----
  const accView = () =>
    engine.pool.list().map((a) => ({
      id: a.id,
      uname: a.uname ?? null,
      mid: a.mid ?? null,
      face: a.face ?? null,
      vip: !!a.vip,
      status: a.status,
      addedAt: a.addedAt,
      lastCheckAt: a.lastCheckAt ?? null,
      masked: maskCookie(a.cookie),
      requests: a.runtime.requests,
      failures: a.runtime.failures,
      coolingUntil: a.runtime.cooldownUntil > Date.now() ? a.runtime.cooldownUntil : null,
      lastError: a.runtime.lastError ?? null,
      tvExpiresAt: a.tv?.expiresAt ?? null,
    }));
  api.get("/accounts", (c) => c.json(accView()));
  api.post("/accounts", async (c) => {
    const { cookie } = await c.req.json();
    if (!cookie || typeof cookie !== "string") throw new BiliError("api", "请填写 SESSDATA 或完整 Cookie");
    await engine.addAccount(cookie.trim());
    return c.json(accView());
  });
  api.post("/accounts/:id/check", async (c) => {
    await engine.checkAccount(c.req.param("id"));
    return c.json(accView());
  });
  api.delete("/accounts/:id", (c) => {
    engine.removeAccount(c.req.param("id"));
    return c.json(accView());
  });

  // 默认 TV 端扫码 (同时拿到可续期的授权), 失败时退回 Web 扫码
  const qrSessions = new Map<string, { createdAt: number; done?: boolean; tv: boolean }>();
  api.post("/accounts/qr", async (c) => {
    try {
      const q = await tvQrGenerate(engine.client.fetcher);
      qrSessions.set(q.key, { createdAt: Date.now(), tv: true });
      return c.json({ ...q, renewable: true });
    } catch {
      const q = await engine.client.qrGenerate();
      qrSessions.set(q.key, { createdAt: Date.now(), tv: false });
      return c.json({ ...q, renewable: false });
    }
  });
  api.post("/accounts/:id/renew", async (c) => {
    const ok = await engine.renewAccount(c.req.param("id"), true);
    if (!ok) throw new BiliError("auth", "续期失败: 这个账号没有 TV 授权或授权已失效, 请重新扫码");
    return c.json(accView());
  });
  api.get("/accounts/qr/:key", async (c) => {
    const key = c.req.param("key");
    const s = qrSessions.get(key);
    if (!s) return c.json({ status: "expired", message: "二维码不存在" });
    if (s.done) return c.json({ status: "ok", message: "已登录" });
    const r = s.tv ? await tvQrPoll(engine.client.fetcher, key) : await engine.client.qrPoll(key);
    if (r.status === "ok" && r.cookie) {
      s.done = true;
      const acc = await engine.addAccount(r.cookie, "token" in r ? (r.token as TvToken | undefined) : undefined);
      return c.json({ status: "ok", message: `已登录: ${acc.uname}`, account: { uname: acc.uname, face: acc.face } });
    }
    if (r.status === "expired") qrSessions.delete(key);
    return c.json({ status: r.status, message: r.message });
  });

  api.get("/accounts/:id/followings", async (c) => {
    const a = engine.pool.list().find((x) => x.id === c.req.param("id"));
    if (!a?.mid) throw new BiliError("auth", "账号未校验, 请先在账号页点刷新");
    return c.json(
      await new Resolver(engine.client, undefined, { account: a.id }).followings(a.mid, Number(c.req.query("pn") ?? 1)),
    );
  });
}
