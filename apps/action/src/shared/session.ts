import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import QRCode from "qrcode";
import { BiliClient, BiliError, CookiePool, cookieHeader, xmlChunks, type Danmaku } from "@bdc/core";
import { DM_COLS, openDb } from "../../../server/src/store/db.ts";
import { mask, summary } from "../gh.ts";
import { OUT_DIR, decrypt, encrypt, saveState, type Item, type State } from "./state.ts";

export type DB = ReturnType<typeof openDb>;

export function makeClient(cookie: string | null) {
  const pool = new CookiePool({
    interval: [Number(process.env.BDC_INTERVAL_MIN ?? 2.5), Number(process.env.BDC_INTERVAL_MAX ?? 5)],
    anonInterval: [1, 2],
  });
  if (cookie) pool.setAccounts([{ id: "runner", cookie, status: "ok", addedAt: Date.now() }]);
  return new BiliClient({ pool });
}

/** 沿用加密保存的登录; 没有就在日志里打印二维码等待扫码 (3 次, 每次约 3 分钟) */
export async function login(st: State, opts: { required: boolean }): Promise<string | null> {
  if (st.cookieEnc) {
    const c = decrypt(st.cookieEnc);
    if (c) {
      mask(c);
      const nav = await makeClient(null)
        .nav(cookieHeader(c))
        .catch(() => null);
      if (nav?.isLogin) {
        console.log(`沿用已登录账号 ${nav.uname}`);
        return c;
      }
    }
  }
  if (!opts.required && process.env.BDC_SKIP_LOGIN === "1") return null;
  const client = makeClient(null);
  const attempts = opts.required ? 3 : 1;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const q = await client.qrGenerate();
    const qr = await QRCode.toString(q.url, { type: "terminal", small: true, errorCorrectionLevel: "L" });
    console.log(
      `\n::notice title=请扫码登录 B 站::打开 B 站 App 扫描日志里的二维码 (第 ${attempt}/${attempts} 次, 3 分钟内有效)`,
    );
    console.log(`\n${"=".repeat(20)} 用 B 站 App 扫码登录 (第 ${attempt}/${attempts} 次) ${"=".repeat(20)}\n`);
    console.log(qr);
    console.log(`二维码扫不出来时, 把这个链接用任意二维码工具生成后再扫: ${q.url}\n`);
    const expiresAt = Date.now() + 175_000;
    let scanned = false;
    while (Date.now() < expiresAt) {
      await new Promise((r) => setTimeout(r, 2000));
      const r = await client.qrPoll(q.key).catch(() => null);
      if (!r) continue;
      if (r.status === "scanned" && !scanned) (console.log("已扫码, 请在手机上确认…"), (scanned = true));
      if (r.status === "ok" && r.cookie) {
        mask(r.cookie);
        for (const part of r.cookie.split(";")) mask(part.split("=")[1] ?? "");
        const nav = await client.nav(cookieHeader(r.cookie));
        st.cookieEnc = encrypt(r.cookie);
        st.account = nav.uname;
        saveState(st);
        console.log(`登录成功: ${nav.uname ?? ""}${st.cookieEnc ? " (已加密保存, 之后的运行不用再扫码)" : ""}`);
        if (!st.cookieEnc)
          summary(
            "> 提示: 没有设置仓库 Secret `BDC_STATE_KEY`, 登录不会保存. 实时监听时 B 站只给未登录用户返回一小部分弹幕, 强烈建议设置.",
          );
        return r.cookie;
      }
      if (r.status === "expired") break;
    }
  }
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

/** 结果目录: 每个分P 一个 XML (含权重) + summary.json */
export function pack(st: State, db: DB): boolean {
  rmSync(OUT_DIR, { recursive: true, force: true });
  mkdirSync(OUT_DIR, { recursive: true });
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
      join(OUT_DIR, `${name}.${it.cid}.xml`),
      [...xmlChunks(it.cid, rows, { includeWeight: true, maxlimit: rows.length })].join(""),
    );
    items.push({ cid: it.cid, bvid: it.bvid, title: it.title, ...itemCounts(db, it) });
  }
  if (!items.length) return false;
  writeFileSync(
    join(OUT_DIR, "summary.json"),
    JSON.stringify({ id: st.id, title: st.title, generatedAt: new Date().toISOString(), items }, null, 2),
  );
  writeFileSync(
    join(OUT_DIR, "README.txt"),
    'B站弹幕抓取结果\n\n*.xml 是 B 站标准弹幕格式, 可以拖进支持弹幕的播放器, 或导入弹幕守护的「弹幕工具」页面.\n每条 <d p="..."> 的第 9 个字段是屏蔽权重.\n',
  );
  st.lastResultAt = Date.now();
  return true;
}
