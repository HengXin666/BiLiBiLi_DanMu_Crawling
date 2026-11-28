import { mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import QRCode from "qrcode";
import {
  BiliClient,
  CookiePool,
  cookieHeader,
  xmlChunks,
  bjDayStart,
  nowSec,
  BiliError,
  type Danmaku,
} from "@bdc/core";
import { openDb, SqliteStore, DM_COLS } from "../../../server/src/store/db.ts";
import { mask } from "../gh.ts";
import { decodeStatus, type Status, type ItemStatus } from "@bdc/core";
import { renderStatus } from "../render.ts";
import { OUT_DIR, gh, runUrl, Item, State, encrypt, decrypt, saveState } from "./state.ts";

export function makeClient(cookie: string | null) {
  const pool = new CookiePool({
    interval: [Number(process.env.BDC_INTERVAL_MIN ?? 2.5), Number(process.env.BDC_INTERVAL_MAX ?? 5)],
    anonInterval: [1, 2],
  });
  if (cookie) pool.setAccounts([{ id: "runner", cookie, status: "ok", addedAt: Date.now() }]);
  return new BiliClient({ pool });
}

/* ---------------- 状态评论 ---------------- */

export class StatusBoard {
  private last = 0;
  private qrText?: string;
  constructor(
    private st: State,
    public s: Status,
  ) {}
  static async open(st: State): Promise<StatusBoard> {
    let status: Status | null = null;
    if (st.statusCommentId) {
      const c = (await gh.comments(st.issue)).find((x) => x.id === st.statusCommentId);
      status = c ? decodeStatus(c.body) : null;
    }
    status ??= {
      v: 1,
      phase: "queued",
      message: "已收到请求, 正在准备",
      requestId: st.request.requestId,
      mode: st.request.mode,
      startedAt: Date.now(),
      updatedAt: Date.now(),
      items: [],
      totals: { danmaku: 0, advanced: 0, deleted: 0 },
    };
    status.runUrl = runUrl ?? status.runUrl;
    const b = new StatusBoard(st, status);
    if (!st.statusCommentId) {
      const c = await gh.comment(st.issue, renderStatus(status));
      st.statusCommentId = c.id;
      saveState(st);
    }
    return b;
  }
  setQr(text?: string) {
    this.qrText = text;
  }
  async push(patch: Partial<Status>, force = false) {
    Object.assign(this.s, patch, { updatedAt: Date.now() });
    if (!force && Date.now() - this.last < 15_000) return;
    this.last = Date.now();
    await gh
      .editComment(this.st.statusCommentId!, renderStatus(this.s, this.qrText, this.st.author))
      .catch((e) => console.warn("更新状态评论失败", e.message));
  }
}

export function itemStatus(store: SqliteStore, db: ReturnType<typeof openDb>, it: Item): ItemStatus {
  const s = (db.prepare("SELECT total, advanced, deleted FROM cids WHERE cid=?").get(it.cid) as any) ?? {};
  const R = it.history.range[1] || nowSec();
  const ratio =
    it.history.completedOnce && !it.history.cursor
      ? 1
      : it.history.cursor
        ? Math.min(
            1,
            (R - bjDayStart(it.history.cursor)) /
              Math.max(86400, R - Math.max(bjDayStart("2009-06-01"), (it as any).pubdate ?? 0)),
          )
        : 0;
  return {
    cid: it.cid,
    title: it.title,
    total: s.total ?? 0,
    advanced: s.advanced ?? 0,
    deleted: s.deleted ?? 0,
    biliCount: it.biliCount,
    phase: it.history.phase,
    cursor: it.history.cursor,
    ratio,
    requests: it.history.requests,
    error: it.error ?? it.history.error?.message,
  };
}
export function totals(items: ItemStatus[]) {
  return items.reduce(
    (a, i) => ({ danmaku: a.danmaku + i.total, advanced: a.advanced + i.advanced, deleted: a.deleted + i.deleted }),
    { danmaku: 0, advanced: 0, deleted: 0 },
  );
}

/* ---------------- 登录 ---------------- */

export async function login(st: State, board: StatusBoard): Promise<string | null> {
  if (st.request.login === "none") return null;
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
  const client = makeClient(null);
  for (let attempt = 1; attempt <= 3; attempt++) {
    const q = await client.qrGenerate();
    const expiresAt = Date.now() + 175_000;
    board.setQr(await QRCode.toString(q.url, { type: "utf8", margin: 1, errorCorrectionLevel: "L" }));
    await board.push(
      { phase: "login", message: `请扫码登录 (第 ${attempt}/3 次), 历史弹幕需要登录`, qr: { url: q.url, expiresAt } },
      true,
    );
    if (attempt === 1)
      await gh.comment(
        st.issue,
        `@${st.author} 📱 需要你用 B 站 App 扫码登录才能抓历史弹幕. 打开弹幕守护前端的「我的请求」页面扫码最方便, 或者直接扫上面状态卡片里的二维码 (3 分钟内有效).`,
      );
    while (Date.now() < expiresAt) {
      await new Promise((r) => setTimeout(r, 2000));
      const r = await client.qrPoll(q.key).catch(() => null);
      if (!r) continue;
      if (r.status === "scanned" && !board.s.qr?.scanned)
        await board.push({ message: "已扫码, 请在手机上确认", qr: { url: q.url, expiresAt, scanned: true } }, true);
      if (r.status === "ok" && r.cookie) {
        mask(r.cookie);
        for (const part of r.cookie.split(";")) mask(part.split("=")[1] ?? "");
        const nav = await client.nav(cookieHeader(r.cookie));
        st.cookieEnc = encrypt(r.cookie);
        st.account = nav.uname;
        board.setQr(undefined);
        await board.push(
          { phase: "resolving", message: `已登录 ${nav.uname ?? ""}`, qr: null, account: nav.uname },
          true,
        );
        saveState(st);
        return r.cookie;
      }
      if (r.status === "expired") break;
    }
  }
  board.setQr(undefined);
  throw new BiliError("auth", "扫码超时 (3 次都没有完成). 评论 /retry 重新开始, 或者选择 '不登录' 只抓实时弹幕池.");
}

/* ---------------- 打包 ---------------- */

export function pack(st: State, db: ReturnType<typeof openDb>): boolean {
  rmSync(OUT_DIR, { recursive: true, force: true });
  mkdirSync(OUT_DIR, { recursive: true });
  let any = false;
  const summary: any[] = [];
  for (const it of st.items) {
    const rows = db
      .prepare(`SELECT ${DM_COLS} FROM danmaku WHERE cid=? ORDER BY progress`)
      .all(it.cid) as unknown as Danmaku[];
    if (!rows.length) continue;
    any = true;
    const name = `${String(it.page ?? "").padStart(3, "0")} ${it.title}`
      .trim()
      .replace(/[\\/:*?"<>|]/g, "_")
      .slice(0, 80);
    writeFileSync(
      join(OUT_DIR, `${name}.${it.cid}.xml`),
      [...xmlChunks(it.cid, rows, { includeWeight: true, maxlimit: rows.length })].join(""),
    );
    summary.push({
      cid: it.cid,
      bvid: it.bvid,
      title: it.title,
      count: rows.length,
      deleted: (rows as any[]).filter((r) => r.missingKind === 1).length,
    });
  }
  writeFileSync(
    join(OUT_DIR, "summary.json"),
    JSON.stringify(
      { issue: st.issue, request: { ...st.request }, generatedAt: new Date().toISOString(), items: summary },
      null,
      2,
    ),
  );
  writeFileSync(
    join(OUT_DIR, "README.txt"),
    `B站弹幕抓取结果 (Issue #${st.issue})\n\n*.xml 是 B 站标准弹幕格式, 可直接拖进支持弹幕的播放器, 或导入弹幕守护的「弹幕工具」页面.\n每条 <d p="..."> 的第 9 个字段是屏蔽权重.\n`,
  );
  st.lastResultAt = Date.now();
  return any;
}

/* ---------------- 子命令 ---------------- */
