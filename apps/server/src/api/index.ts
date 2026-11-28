import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { BiliError, KIND_LABEL } from "@bdc/core";
import type { Engine } from "../engine/index.ts";
import { hub, type ServerEvent } from "../events.ts";

const VERSION = "3.0.0-alpha.1";

import { registerSystem } from "./system.ts";
import { registerAccounts } from "./accounts.ts";
import { registerTasks } from "./tasks.ts";
import { registerData } from "./data.ts";
import { registerSubs } from "./subs.ts";

export function createApi(engine: Engine, opts: { token?: string; legacyDir?: string }) {
  const api = new Hono();

  api.onError((e, c) => {
    if (e instanceof BiliError)
      return c.json({ ok: false, kind: e.kind, error: `${KIND_LABEL[e.kind]}: ${e.message}` }, 400);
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

  registerSystem(api, engine, opts);
  registerAccounts(api, engine);
  registerTasks(api, engine, opts);
  registerData(api, engine);
  registerSubs(api, engine, opts);
  return api;
}
