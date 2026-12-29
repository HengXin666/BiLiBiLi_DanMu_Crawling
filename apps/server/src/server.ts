import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { openDb } from "./store/db.ts";
import { Engine } from "./engine/index.ts";
import { createApi } from "./api/index.ts";

const here = fileURLToPath(new URL(".", import.meta.url));
const PORT = Number(process.env.PORT ?? 28299);
const HOST = process.env.HOST ?? "0.0.0.0";
const DATA = resolve(process.env.BDC_DATA ?? join(process.cwd(), "data"));
const WEB = resolve(process.env.BDC_WEB_DIR ?? join(here, "../../web/dist"));

const db = openDb(join(DATA, "bdc.sqlite"));
const engine = new Engine(db);
await engine.store.migrateBundles();
const app = new Hono();
app.route(
  "/api",
  createApi(engine, { token: process.env.BDC_TOKEN || undefined, legacyDir: process.env.BDC_LEGACY_DIR }),
);

if (existsSync(WEB)) {
  const root = relative(process.cwd(), WEB) || ".";
  app.use("/assets/*", serveStatic({ root }));
  app.use("/*", serveStatic({ root }));
  const index = readFileSync(join(WEB, "index.html"), "utf8");
  app.get("*", (c) => c.html(index));
} else {
  app.get("/", (c) => c.text(`前端未构建 (${WEB}). 开发时请运行 pnpm --filter @bdc/web dev`));
}

engine.boot();
serve({ fetch: app.fetch, port: PORT, hostname: HOST }, (i) => {
  console.log(`[bdc] B站弹幕爬取 3.0 已启动: http://localhost:${i.port}  数据目录: ${DATA}`);
});

const stop = () => {
  console.log("[bdc] 正在退出...");
  db.close();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
