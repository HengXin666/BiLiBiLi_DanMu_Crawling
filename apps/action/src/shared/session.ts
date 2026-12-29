import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import QRCode from "qrcode";
import {
  BiliClient,
  BiliError,
  CookiePool,
  cookieHeader,
  tvNeedsRenew,
  tvQrGenerate,
  tvQrPoll,
  tvRefresh,
  xmlChunks,
  type Danmaku,
  type TvToken,
} from "@bdc/core";
import { DM_COLS, exportPublicDanuni, openDb } from "../../../server/src/store/db.ts";
import { mask, summary } from "../gh.ts";
import { OUT_DIR, decrypt, encrypt, saveState, updateJob, type Item, type State } from "./state.ts";

export type DB = ReturnType<typeof openDb>;

export function makeClient(cookie: string | null) {
  const pool = new CookiePool({
    interval: [Number(process.env.BDC_INTERVAL_MIN ?? 2.5), Number(process.env.BDC_INTERVAL_MAX ?? 5)],
    anonInterval: [1, 2],
  });
  if (cookie) pool.setAccounts([{ id: "runner", cookie, status: "ok", addedAt: Date.now() }]);
  return new BiliClient({
    pool,
    onRequest: (i) => !i.ok && console.log(`  ! 请求失败 ${new URL(i.url).pathname}: ${i.error ?? ""}`),
  });
}

/** 日志区是深色背景: 用 "亮块 = 白色模块" 画二维码 (两行合一), 手机扫起来是正常的黑码白底 */
function qrText(url: string): string {
  const q = QRCode.create(url, { errorCorrectionLevel: "L" });
  const n = q.modules.size;
  const pad = 2;
  const dark = (x: number, y: number) => x >= 0 && y >= 0 && x < n && y < n && !!q.modules.get(y, x);
  const lines: string[] = [];
  for (let y = -pad; y < n + pad; y += 2) {
    let row = "";
    for (let x = -pad; x < n + pad; x++) {
      const top = !dark(x, y);
      const bottom = !dark(x, y + 1);
      row += top && bottom ? "█" : top ? "▀" : bottom ? "▄" : " ";
    }
    lines.push(row);
  }
  return lines.join("\n");
}

/** 加密保存的登录: 快到期或已失效时用 TV 授权续期; 返回可用的 Cookie 或 null */
export async function restoreLogin(st: State): Promise<string | null> {
  let c = st.cookieEnc ? decrypt(st.cookieEnc) : null;
  const tvRaw = st.tvEnc ? decrypt(st.tvEnc) : null;
  let tv: TvToken | null = tvRaw ? JSON.parse(tvRaw) : null;
  const client = makeClient(null);
  const renew = async () => {
    if (!tv) return false;
    try {
      const r = await tvRefresh(client.fetcher, tv);
      tv = r.token;
      c = r.cookie || c;
      if (c) mask(c);
      st.cookieEnc = c ? encrypt(c) : st.cookieEnc;
      st.tvEnc = encrypt(JSON.stringify(tv));
      saveState(st);
      console.log(`登录已自动续期, 授权还有 ${Math.round((tv.expiresAt - Date.now() / 1000) / 86400)} 天`);
      return true;
    } catch (e) {
      console.warn(`续期失败: ${(e as Error).message}`);
      return false;
    }
  };
  if (tvNeedsRenew(tv ?? undefined)) await renew();
  if (!c) return null;
  mask(c);
  let nav = await client.nav(cookieHeader(c)).catch(() => null);
  if (!nav?.isLogin && (await renew())) nav = await client.nav(cookieHeader(c!)).catch(() => null);
  if (!nav?.isLogin) return null;
  console.log(`沿用已登录账号 ${nav.uname}`);
  return c;
}

/** 二维码: 优先 TV 端 (可续期), 失败退回 Web 端 */
async function newQr(client: BiliClient): Promise<{ url: string; key: string; tv: boolean }> {
  try {
    return { ...(await tvQrGenerate(client.fetcher)), tv: true };
  } catch {
    return { ...(await client.qrGenerate()), tv: false };
  }
}

/** 没有可用登录时打印二维码等待扫码 (必须登录时 3 次, 否则 1 次) */
export async function login(st: State, opts: { required: boolean }): Promise<string | null> {
  const restored = await restoreLogin(st);
  if (restored) return restored;
  if (!opts.required && process.env.BDC_SKIP_LOGIN === "1") return null;
  const client = makeClient(null);
  const attempts = opts.required ? 3 : 1;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const q = await newQr(client);
    console.log(
      `\n::notice title=请扫码登录 B 站::打开 B 站 App 扫描二维码 (第 ${attempt}/${attempts} 次, 3 分钟内有效)`,
    );
    console.log(`\n${"=".repeat(20)} 用 B 站 App 扫码登录 (第 ${attempt}/${attempts} 次) ${"=".repeat(20)}\n`);
    console.log(qrText(q.url));
    console.log(`\n「我的任务」页面也会显示这个二维码. 链接: ${q.url}\n`);
    const expiresAt = Date.now() + 175_000;
    await publishQr(st, q.url, expiresAt);
    let scanned = false;
    while (Date.now() < expiresAt) {
      await new Promise((r) => setTimeout(r, 2000));
      const r = await (q.tv ? tvQrPoll(client.fetcher, q.key) : client.qrPoll(q.key)).catch(() => null);
      if (!r) continue;
      if (r.status === "scanned" && !scanned) (console.log("已扫码, 请在手机上确认…"), (scanned = true));
      if (r.status === "ok" && r.cookie) {
        mask(r.cookie);
        for (const part of r.cookie.split(";")) mask(part.split("=")[1] ?? "");
        const nav = await client.nav(cookieHeader(r.cookie));
        st.cookieEnc = encrypt(r.cookie);
        if ("token" in r && r.token) st.tvEnc = encrypt(JSON.stringify(r.token));
        st.account = nav.uname;
        saveState(st);
        await publishQr(st, undefined, undefined);
        console.log(`登录成功: ${nav.uname ?? ""}${st.cookieEnc ? " (已加密保存, 快到期时自动续期)" : ""}`);
        if (!st.cookieEnc)
          summary(
            "> 提示: 没有设置仓库 Secret `BDC_STATE_KEY`, 登录不会保存. 实时监听时 B 站只给未登录用户返回一小部分弹幕, 强烈建议设置.",
          );
        return r.cookie;
      }
      if (r.status === "expired") break;
    }
  }
  await publishQr(st, undefined, undefined);
  if (!opts.required) return (console.log("未登录, 继续以匿名方式监听 (只能拿到一部分实时弹幕)"), null);
  throw new BiliError("auth", "扫码超时 (3 次都没有完成). 重新运行一次即可.");
}

export function itemCounts(db: DB, it: Item) {
  const s = (db.prepare("SELECT total, advanced, deleted FROM cids WHERE cid=?").get(it.cid) as any) ?? {};
  return {
    total: (s.total as number) ?? 0,
    advanced: (s.advanced as number) ?? 0,
    deleted: (s.deleted as number) ?? 0,
  };
}

export function totals(db: DB, items: Item[]) {
  return items.reduce(
    (a, it) => {
      const c = itemCounts(db, it);
      return { danmaku: a.danmaku + c.total, deleted: a.deleted + c.deleted, advanced: a.advanced + c.advanced };
    },
    { danmaku: 0, deleted: 0, advanced: 0 },
  );
}

/** 结果目录: 每个分P 一个 XML (含权重)、一个 DanUni v3 bundle + summary.json */
export async function pack(st: State, db: DB, outDir = OUT_DIR): Promise<boolean> {
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  const items: unknown[] = [];
  for (const it of st.items) {
    const rows = db
      .prepare(`SELECT ${DM_COLS} FROM danmaku WHERE cid=? ORDER BY progress`)
      .all(it.cid) as unknown as Danmaku[];
    if (!rows.length) continue;
    const name = `${String(it.page ?? "").padStart(3, "0")} ${it.title}`
      .trim()
      .replace(/[\\/:*?"<>|]/g, "_")
      .slice(0, 80);
    writeFileSync(
      join(outDir, `${name}.${it.cid}.xml`),
      [...xmlChunks(it.cid, rows, { includeWeight: true, maxlimit: rows.length })].join(""),
    );
    try {
      writeFileSync(join(outDir, `${name}.${it.cid}.binpb`), await exportPublicDanuni(db, it.cid));
    } catch (error) {
      console.warn(`[${it.cid}] DanUni v3 导出失败，将保留 XML 结果: ${String(error)}`);
    }
    items.push({ cid: it.cid, bvid: it.bvid, title: it.title, ...itemCounts(db, it) });
  }
  if (!items.length) return false;
  writeFileSync(
    join(outDir, "summary.json"),
    JSON.stringify({ id: st.id, title: st.title, generatedAt: new Date().toISOString(), items }, null, 2),
  );
  writeFileSync(
    join(outDir, "README.txt"),
    'B站弹幕抓取结果\n\n*.binpb 是 DanUni v3 公开弹幕归档，可直接导入弹幕守护的「弹幕工具」页面。\n*.xml 是 B 站标准弹幕格式，可以拖进支持弹幕的播放器，或导入「弹幕工具」。\n每条 <d p="..."> 的第 9 个字段是屏蔽权重。\n',
  );
  st.lastResultAt = Date.now();
  return true;
}

/** 把二维码写进 jobs.json, "我的任务" 页面会直接画出来 */
async function publishQr(st: State, qr: string | undefined, qrExpiresAt: number | undefined) {
  await updateJob(st.id, (old) => ({
    id: st.id,
    title: st.title,
    mode: st.request.mode,
    status: qr ? "login" : "running",
    message: qr ? "等待扫码登录" : undefined,
    qr,
    qrExpiresAt,
    lastRun: Number(process.env.GITHUB_RUN_ID ?? 0) || old?.lastRun,
    stateRun: old?.stateRun,
    items: old?.items ?? 0,
    danmaku: old?.danmaku ?? 0,
    deleted: old?.deleted ?? 0,
    createdAt: old?.createdAt ?? st.createdAt,
    updatedAt: Date.now(),
  })).catch((e) => console.warn(`写入二维码状态失败: ${(e as Error).message}`));
}
