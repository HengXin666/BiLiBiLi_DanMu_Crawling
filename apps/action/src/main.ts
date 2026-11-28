/**
 * GitHub Actions 侧的 "工作流模式": 用户在前端确认 -> 生成预填 Issue -> 本脚本在 Actions 里
 * 扫码登录 (runner 生成二维码, 前端展示) -> 解析 -> 后向爬取历史 / 实时监听 -> 打包上传 -> 通过 Issue 评论通知.
 *
 * 子命令:
 *   prepare   决定是否继续, 找到上一次的状态 artifact (输出 proceed / state_run_id / issue)
 *   run       主流程, 有时间预算; 输出 finished / has_results
 *   finalize  把下载链接写回 Issue, 发通知, 必要时派发续跑
 *   plan      (定时监听) 列出需要监听的 Issue, 输出 matrix
 *   monitor   (定时监听) 对一个 Issue 跑若干轮实时抓取
 *   demo      本机演示: 用本地模拟的 GitHub 跑完整流程 (BDC_LOCAL=1)
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync, createWriteStream, rmSync } from "node:fs";
import { join } from "node:path";
import QRCode from "qrcode";
import {
  BiliClient, CookiePool, Resolver, runHistory, runRealtimeRound, defaultHistoryState, cookieHeader, emptyModel, emptyProfile, learn, planInterval, spread, type RateModel, type GlobalProfile,
  xmlChunks, bjDayStart, nowSec, BiliError, type HistoryState, type VideoItem, type Danmaku,
} from "@bdc/core";
import { openDb, SqliteStore, DM_COLS } from "../../server/src/db.ts";
import { GH, setOutput, mask } from "./gh.ts";
import { parseIssueBody, decodeStatus, type WorkflowRequest, type Status, type ItemStatus } from "@bdc/core";
import { renderStatus, renderSummary } from "./render.ts";

const STATE_DIR = process.env.BDC_STATE_DIR ?? ".bdc/state";
const OUT_DIR = process.env.BDC_OUT_DIR ?? ".bdc/out";
const BUDGET_MS = Number(process.env.BDC_BUDGET_MIN ?? 320) * 60_000;
const MAX_ITEMS = Number(process.env.BDC_MAX_ITEMS ?? 200);
const T0 = Date.now();
const gh = new GH();
const runUrl = process.env.GITHUB_RUN_ID ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}` : undefined;

interface Item extends VideoItem { history: HistoryState; lastRoundAt?: number; nextRoundAt?: number; interval?: number; special?: string[]; biliCount?: number; error?: string; model?: RateModel }
interface State {
  issue: number; author: string; request: WorkflowRequest; items: Item[]; statusCommentId?: number; cookieEnc?: string; account?: string;
  profile?: GlobalProfile; startedAt: number; summarySent?: boolean; digestAt?: number; lastDeletedNotified?: number; rounds: number; lastResultAt?: number; stopped?: boolean;
}

/* ---------------- 工具 ---------------- */

function key(): Buffer | null {
  const k = process.env.BDC_STATE_KEY;
  return k ? createHash("sha256").update(k).digest() : null;
}
function encrypt(s: string): string | undefined {
  const k = key(); if (!k) return undefined;
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", k, iv);
  const enc = Buffer.concat([c.update(s, "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), enc]).toString("base64");
}
function decrypt(s: string): string | null {
  const k = key(); if (!k) return null;
  try {
    const b = Buffer.from(s, "base64");
    const d = createDecipheriv("aes-256-gcm", k, b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8");
  } catch { return null; }
}
const loadState = (): State | null => existsSync(join(STATE_DIR, "state.json")) ? JSON.parse(readFileSync(join(STATE_DIR, "state.json"), "utf8")) : null;
const saveState = (s: State) => { mkdirSync(STATE_DIR, { recursive: true }); writeFileSync(join(STATE_DIR, "state.json"), JSON.stringify(s)); };
const event = (): any => (process.env.GITHUB_EVENT_PATH && existsSync(process.env.GITHUB_EVENT_PATH) ? JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8")) : {});
const issueNumber = (): number => Number(process.env.BDC_ISSUE ?? event().issue?.number ?? event().inputs?.issue ?? 0);
const budgetLeft = () => BUDGET_MS - (Date.now() - T0);

function makeClient(cookie: string | null) {
  const pool = new CookiePool({ interval: [Number(process.env.BDC_INTERVAL_MIN ?? 2.5), Number(process.env.BDC_INTERVAL_MAX ?? 5)], anonInterval: [1, 2] });
  if (cookie) pool.setAccounts([{ id: "runner", cookie, status: "ok", addedAt: Date.now() }]);
  return new BiliClient({ pool });
}

/* ---------------- 状态评论 ---------------- */

class StatusBoard {
  private last = 0;
  private qrText?: string;
  constructor(private st: State, public s: Status) {}
  static async open(st: State): Promise<StatusBoard> {
    let status: Status | null = null;
    if (st.statusCommentId) {
      const c = (await gh.comments(st.issue)).find((x) => x.id === st.statusCommentId);
      status = c ? decodeStatus(c.body) : null;
    }
    status ??= { v: 1, phase: "queued", message: "已收到请求, 正在准备", requestId: st.request.requestId, mode: st.request.mode, startedAt: Date.now(), updatedAt: Date.now(), items: [], totals: { danmaku: 0, advanced: 0, deleted: 0 } };
    status.runUrl = runUrl ?? status.runUrl;
    const b = new StatusBoard(st, status);
    if (!st.statusCommentId) {
      const c = await gh.comment(st.issue, renderStatus(status));
      st.statusCommentId = c.id;
      saveState(st);
    }
    return b;
  }
  setQr(text?: string) { this.qrText = text; }
  async push(patch: Partial<Status>, force = false) {
    Object.assign(this.s, patch, { updatedAt: Date.now() });
    if (!force && Date.now() - this.last < 15_000) return;
    this.last = Date.now();
    await gh.editComment(this.st.statusCommentId!, renderStatus(this.s, this.qrText, this.st.author)).catch((e) => console.warn("更新状态评论失败", e.message));
  }
}

function itemStatus(store: SqliteStore, db: ReturnType<typeof openDb>, it: Item): ItemStatus {
  const s = (db.prepare("SELECT total, advanced, deleted FROM cids WHERE cid=?").get(it.cid) as any) ?? {};
  const R = it.history.range[1] || nowSec();
  const ratio = it.history.completedOnce && !it.history.cursor ? 1 : it.history.cursor ? Math.min(1, (R - bjDayStart(it.history.cursor)) / Math.max(86400, R - Math.max(bjDayStart("2009-06-01"), (it as any).pubdate ?? 0))) : 0;
  return { cid: it.cid, title: it.title, total: s.total ?? 0, advanced: s.advanced ?? 0, deleted: s.deleted ?? 0, biliCount: it.biliCount, phase: it.history.phase, cursor: it.history.cursor, ratio, requests: it.history.requests, error: it.error ?? it.history.error?.message };
}
function totals(items: ItemStatus[]) {
  return items.reduce((a, i) => ({ danmaku: a.danmaku + i.total, advanced: a.advanced + i.advanced, deleted: a.deleted + i.deleted }), { danmaku: 0, advanced: 0, deleted: 0 });
}

/* ---------------- 登录 ---------------- */

async function login(st: State, board: StatusBoard): Promise<string | null> {
  if (st.request.login === "none") return null;
  if (st.cookieEnc) {
    const c = decrypt(st.cookieEnc);
    if (c) {
      mask(c);
      const nav = await makeClient(null).nav(cookieHeader(c)).catch(() => null);
      if (nav?.isLogin) { console.log(`沿用已登录账号 ${nav.uname}`); return c; }
    }
  }
  const client = makeClient(null);
  for (let attempt = 1; attempt <= 3; attempt++) {
    const q = await client.qrGenerate();
    const expiresAt = Date.now() + 175_000;
    board.setQr(await QRCode.toString(q.url, { type: "utf8", margin: 1, errorCorrectionLevel: "L" }));
    await board.push({ phase: "login", message: `请扫码登录 (第 ${attempt}/3 次), 历史弹幕需要登录`, qr: { url: q.url, expiresAt } }, true);
    if (attempt === 1) await gh.comment(st.issue, `@${st.author} 📱 需要你用 B 站 App 扫码登录才能抓历史弹幕. 打开弹幕守护前端的「我的请求」页面扫码最方便, 或者直接扫上面状态卡片里的二维码 (3 分钟内有效).`);
    while (Date.now() < expiresAt) {
      await new Promise((r) => setTimeout(r, 2000));
      const r = await client.qrPoll(q.key).catch(() => null);
      if (!r) continue;
      if (r.status === "scanned" && !board.s.qr?.scanned) await board.push({ message: "已扫码, 请在手机上确认", qr: { url: q.url, expiresAt, scanned: true } }, true);
      if (r.status === "ok" && r.cookie) {
        mask(r.cookie);
        for (const part of r.cookie.split(";")) mask(part.split("=")[1] ?? "");
        const nav = await client.nav(cookieHeader(r.cookie));
        st.cookieEnc = encrypt(r.cookie);
        st.account = nav.uname;
        board.setQr(undefined);
        await board.push({ phase: "resolving", message: `已登录 ${nav.uname ?? ""}`, qr: null, account: nav.uname }, true);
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

function pack(st: State, db: ReturnType<typeof openDb>): boolean {
  rmSync(OUT_DIR, { recursive: true, force: true });
  mkdirSync(OUT_DIR, { recursive: true });
  let any = false;
  const summary: any[] = [];
  for (const it of st.items) {
    const rows = db.prepare(`SELECT ${DM_COLS} FROM danmaku WHERE cid=? ORDER BY progress`).all(it.cid) as unknown as Danmaku[];
    if (!rows.length) continue;
    any = true;
    const name = `${String(it.page ?? "").padStart(3, "0")} ${it.title}`.trim().replace(/[\\/:*?"<>|]/g, "_").slice(0, 80);
    writeFileSync(join(OUT_DIR, `${name}.${it.cid}.xml`), [...xmlChunks(it.cid, rows, { includeWeight: true, maxlimit: rows.length })].join(""));
    summary.push({ cid: it.cid, bvid: it.bvid, title: it.title, count: rows.length, deleted: (rows as any[]).filter((r) => r.missingKind === 1).length });
  }
  writeFileSync(join(OUT_DIR, "summary.json"), JSON.stringify({ issue: st.issue, request: { ...st.request }, generatedAt: new Date().toISOString(), items: summary }, null, 2));
  writeFileSync(join(OUT_DIR, "README.txt"), `B站弹幕抓取结果 (Issue #${st.issue})\n\n*.xml 是 B 站标准弹幕格式, 可直接拖进支持弹幕的播放器, 或导入弹幕守护的「弹幕工具」页面.\n每条 <d p="..."> 的第 9 个字段是屏蔽权重.\n`);
  st.lastResultAt = Date.now();
  return any;
}

/* ---------------- 子命令 ---------------- */

async function prepare() {
  const ev = event();
  const n = issueNumber();
  setOutput("issue", String(n));
  // 评论触发: 只响应 issue 作者或仓库成员的命令
  if (process.env.GITHUB_EVENT_NAME === "issue_comment") {
    const body: string = ev.comment?.body ?? "";
    const assoc: string = ev.comment?.author_association ?? "";
    const isAuthor = ev.comment?.user?.login === ev.issue?.user?.login;
    const cmd = body.trim().match(/^\/(retry|stop|status|export)\b/)?.[1];
    if (!cmd || ev.comment?.user?.type === "Bot" || !(isAuthor || ["OWNER", "MEMBER", "COLLABORATOR"].includes(assoc))) { setOutput("proceed", "false"); return; }
    setOutput("command", cmd);
  }
  if (process.env.GITHUB_EVENT_NAME === "issues" && !(ev.issue?.title ?? "").startsWith("[弹幕]") && !ev.issue?.labels?.some((l: any) => l.name === "bdc")) { setOutput("proceed", "false"); return; }
  const run = await gh.latestArtifactRun(`bdc-state-${n}`).catch(() => null);
  setOutput("state_run_id", run ? String(run) : "");
  setOutput("proceed", "true");
}

async function run() {
  const n = issueNumber();
  const issue = await gh.issue(n);
  const command = process.env.BDC_COMMAND || "";
  let st = loadState();
  if (!st || command === "retry") {
    const request = parseIssueBody(issue.body ?? "");
    st = { issue: n, author: issue.user.login, request, items: st?.items ?? [], statusCommentId: st?.statusCommentId, cookieEnc: command === "retry" ? undefined : st?.cookieEnc, startedAt: Date.now(), rounds: st?.rounds ?? 0 };
    if (command === "retry") for (const it of st.items) if (it.history.phase === "error") it.history = { ...it.history, phase: "paused", error: undefined };
  }
  saveState(st);
  const db = openDb(join(STATE_DIR, "bdc.sqlite"));
  const store = new SqliteStore(db);
  const board = await StatusBoard.open(st);
  const refresh = async (patch: Partial<Status>, force = false) => {
    const items = st!.items.map((it) => itemStatus(store, db, it));
    await board.push({ ...patch, items, totals: totals(items) }, force);
  };

  if (command === "stop") {
    st.stopped = true; saveState(st);
    await refresh({ phase: "stopped", message: "已按要求停止" }, true);
    await gh.removeLabel(n, "bdc:monitor");
    await gh.updateIssue(n, { state: "closed", state_reason: "completed" });
    setOutput("finished", "true"); setOutput("has_results", String(pack(st, db))); db.close(); return;
  }
  if (command === "status") { await refresh({}, true); setOutput("finished", "true"); setOutput("has_results", "false"); db.close(); return; }
  if (command === "export") { await refresh({ phase: board.s.phase, message: "正在导出最新弹幕" }, true); setOutput("finished", "true"); setOutput("has_results", String(pack(st, db))); db.close(); return; }

  await gh.setPhaseLabel(n, "bdc:running");
  try {
    const needHistory = st.request.mode !== "monitor";
    const cookie = needHistory ? await login(st, board) : null;
    if (needHistory && !cookie && st.request.login === "none") throw new BiliError("auth", "历史弹幕必须登录. 请重新提交并选择 '扫码登录', 或选择 '仅实时监听'.");
    const client = makeClient(cookie);

    if (!st.items.length) {
      await refresh({ phase: "resolving", message: "正在解析链接" }, true);
      const res = await new Resolver(client).resolveMany(st.request.links);
      const seen = new Set<number>();
      const items: VideoItem[] = [];
      for (const g of res.groups.filter((g) => !g.key.includes("season:") || res.kind === "season" || res.kind === "batch" && !g.title.includes("所属合集"))) {
        for (const it of g.items) if (!seen.has(it.cid)) { seen.add(it.cid); items.push(it); }
      }
      if (!items.length) throw new BiliError("notfound", "没有解析到任何视频");
      if (items.length > MAX_ITEMS) throw new BiliError("api", `一次最多 ${MAX_ITEMS} 个分P, 这次有 ${items.length} 个. 请拆分成多个请求.`);
      const range: [number, number] = st.request.range ? [bjDayStart(st.request.range[0]), bjDayStart(st.request.range[1]) + 86399] : [0, 0];
      st.items = items.map((it) => ({ ...it, history: defaultHistoryState(range) }));
      saveState(st);
      await gh.updateIssue(n, { title: `[弹幕] ${res.title.slice(0, 60)} (${items.length}P)` }).catch(() => {});
    }

    if (needHistory) {
      for (const it of st.items) {
        if (it.history.phase === "done" || (it.history.completedOnce && !it.history.cursor)) continue;
        if (budgetLeft() < 5 * 60_000) break;
        const abort = new AbortController();
        const timer = setTimeout(() => abort.abort(), Math.max(0, budgetLeft() - 4 * 60_000));
        await refresh({ phase: "crawling", message: `正在爬取「${it.title}」` }, true);
        it.history = await runHistory({
          client, store, cid: it.cid, aid: it.aid, state: it.history, signal: abort.signal,
          log: (lv, m) => console.log(`[${it.cid}] ${lv}: ${m}`),
          save: (h) => { it.history = h; saveState(st!); },
          onProgress: async (p) => { if (p.biliCount) it.biliCount = p.biliCount; await refresh({ phase: "crawling", message: `正在爬取「${it.title}」${p.date ? ` · ${p.date}` : ""}` }); },
        });
        clearTimeout(timer);
        saveState(st);
        if (it.history.phase === "error" && it.history.error?.kind === "auth") throw new BiliError("auth", `登录失效: ${it.history.error.message}. 评论 /retry 重新扫码.`);
      }
    }
    const historyDone = !needHistory || st.items.every((it) => it.history.phase === "done" || it.history.phase === "error");
    if (!historyDone) {
      await refresh({ phase: "continuing", message: "本次运行接近 6 小时上限, 进度已保存, 自动接力续跑" }, true);
      setOutput("finished", "false"); setOutput("has_results", String(pack(st, db))); db.close(); return;
    }

    if (st.request.mode !== "history") {
      await refresh({ phase: "monitoring", message: "建立实时监听基线 (第一轮)" }, true);
      for (const it of st.items) {
        const r = await runRealtimeRound({ client, store, cid: it.cid, aid: it.aid, duration: it.duration, prevRoundAt: null, knownSpecial: it.special });
        it.lastRoundAt = r.at; it.special = r.special; it.biliCount = r.biliCount; it.interval = 600; it.nextRoundAt = r.at + 600 + spread(String(it.cid), 1800);
      }
      st.rounds++;
      saveState(st);
      await gh.addLabels(n, ["bdc:monitor"]);
      await refresh({ phase: "monitoring", message: "历史已完成, 进入实时监听. 定时任务大约每 10 分钟唤醒一次.", monitor: { rounds: st.rounds, lastRoundAt: Date.now() } }, true);
    } else {
      await refresh({ phase: "packing", message: "正在打包" }, true);
    }
    setOutput("finished", "true");
    setOutput("has_results", String(pack(st, db)));
  } catch (e) {
    const err = e instanceof BiliError ? e : new BiliError("api", String(e));
    console.error(e);
    board.setQr(undefined);
    await refresh({ phase: "failed", message: "运行失败", error: err.message, qr: null }, true);
    await gh.setPhaseLabel(n, "bdc:failed");
    if (st.request.notify !== "quiet") await gh.comment(n, `@${st.author} ❌ 弹幕抓取失败: ${err.message}\n\n评论 \`/retry\` 可以从中断处重试.`);
    setOutput("finished", "true");
    setOutput("has_results", String(pack(st, db)));
  }
  db.close();
}

async function finalize() {
  const n = issueNumber();
  const st = loadState();
  if (!st || !st.statusCommentId) return;
  const comments = await gh.comments(n);
  const c = comments.find((x) => x.id === st.statusCommentId);
  const s = c ? decodeStatus(c.body) : null;
  if (!s) return;
  const url = process.env.ARTIFACT_URL;
  if (url) { s.resultUrl = url; s.resultAt = Date.now(); }
  const finished = process.env.RUN_FINISHED !== "false";
  if (!finished) {
    s.updatedAt = Date.now();
    await gh.editComment(st.statusCommentId, renderStatus(s, undefined, st.author));
    if (!gh.local) await gh.dispatch(process.env.BDC_WORKFLOW_FILE ?? "bdc-crawl.yml", process.env.GITHUB_REF_NAME ?? "main", { issue: String(n) });
    return;
  }
  if (s.phase === "packing") s.phase = "done", s.message = "全部完成";
  s.updatedAt = Date.now();
  await gh.editComment(st.statusCommentId, renderStatus(s, undefined, st.author));
  if ((s.phase === "done" || s.phase === "monitoring") && !st.summarySent) {
    await gh.comment(n, renderSummary(s, st.author));
    st.summarySent = true; saveState(st);
    if (s.phase === "done") {
      await gh.setPhaseLabel(n, "bdc:done");
      await gh.updateIssue(n, { state: "closed", state_reason: "completed" });
    } else await gh.setPhaseLabel(n, "bdc:done");
  }
}

/** 定时监听: 列出需要处理的 Issue */
async function plan() {
  const list = await gh.monitorIssues();
  const matrix = [];
  for (const i of list.slice(0, 200)) {
    const run = await gh.latestArtifactRun(`bdc-state-${i.number}`).catch(() => null);
    if (run) matrix.push({ issue: i.number, run: String(run) });
  }
  setOutput("matrix", JSON.stringify({ include: matrix }));
  setOutput("count", String(matrix.length));
}

/** 定时监听: 一个 Issue 在本次运行里 "听" 若干分钟 */
async function monitor() {
  const n = issueNumber();
  const st = loadState();
  if (!st || st.stopped) { setOutput("has_results", "false"); return; }
  const db = openDb(join(STATE_DIR, "bdc.sqlite"));
  const store = new SqliteStore(db);
  const board = await StatusBoard.open(st);
  const client = makeClient(null); // 实时弹幕池不需要登录
  const listenMs = Number(process.env.BDC_LISTEN_MIN ?? 8) * 60_000;
  const end = Date.now() + listenMs;
  let deletedThisRun = 0;
  while (Date.now() < end) {
    const due = st.items.filter((it) => (it.nextRoundAt ?? 0) <= nowSec());
    for (const it of due) {
      try {
        const r = await runRealtimeRound({ client, store, cid: it.cid, aid: it.aid, duration: it.duration, prevRoundAt: it.lastRoundAt ?? null, knownSpecial: it.special });
        // 和本地版同一套智能间隔: 按到达率 / 时段 / 发布时长学习; 定时任务本身每 10 分钟才唤醒一次, 所以最短 10 分钟
        if (it.lastRoundAt) it.model = learn(it.model ?? emptyModel(), st.profile ?? emptyProfile(), r.fresh, it.lastRoundAt, r.at, { pubdate: it.pubdate, biliCount: r.biliCount, deleted: r.deleted });
        it.interval = planInterval({ model: it.model ?? emptyModel(), global: st.profile ?? emptyProfile(), now: r.at, pubdate: it.pubdate, biliCount: r.biliCount, minInterval: 600, maxInterval: 24 * 3600, target: 40 }).interval;
        it.lastRoundAt = r.at; it.nextRoundAt = r.at + it.interval; it.special = r.special; it.biliCount = r.biliCount; it.error = undefined;
        deletedThisRun += r.deleted;
        console.log(`[${it.cid}] 实时 ${r.fetched} 条, 新增 ${r.added}, 删除 ${r.deleted}, 下次 ${it.interval}s`);
      } catch (e) {
        it.error = (e as Error).message;
        it.nextRoundAt = nowSec() + 600;
      }
    }
    if (due.length) { st.rounds++; saveState(st); }
    const items = st.items.map((it) => itemStatus(store, db, it));
    await board.push({ phase: "monitoring", message: `实时监听中${deletedThisRun ? `, 本次抢救 ${deletedThisRun} 条被删除的弹幕` : ""}`, items, totals: totals(items), monitor: { rounds: st.rounds, lastRoundAt: Date.now() } });
    const nextDue = Math.min(...st.items.map((it) => it.nextRoundAt ?? 0)) * 1000;
    const wait = Math.min(end - Date.now(), Math.max(15_000, nextDue - Date.now()));
    if (wait <= 0 || nextDue > end) break;
    await new Promise((r) => setTimeout(r, wait));
  }
  const items = st.items.map((it) => itemStatus(store, db, it));
  await board.push({ phase: "monitoring", items, totals: totals(items), monitor: { rounds: st.rounds, lastRoundAt: Date.now() } }, true);

  // 通知策略
  if (deletedThisRun > 0 && st.request.notify === "deleted")
    await gh.comment(n, `@${st.author} 🛟 检测到 **${deletedThisRun}** 条弹幕刚被 B 站删除/屏蔽, 已经提前保存. 评论 \`/export\` 获取最新文件.`);
  const DAY = 86400_000;
  if (st.request.notify === "digest" && Date.now() - (st.digestAt ?? st.startedAt) > DAY) {
    const t = totals(items);
    await gh.comment(n, `@${st.author} 📰 每日摘要: 共 ${t.danmaku.toLocaleString()} 条弹幕, 累计抢救 ${t.deleted.toLocaleString()} 条已删除弹幕, 已监听 ${st.rounds} 轮.`);
    st.digestAt = Date.now();
  }
  // 结果文件: 每 6 小时或有删除时刷新一次, 避免 artifact 太多
  const refreshResults = deletedThisRun > 0 || Date.now() - (st.lastResultAt ?? 0) > 6 * 3600_000;
  saveState(st);
  setOutput("has_results", String(refreshResults && pack(st, db)));
  db.close();
}

/** 本机演示: 模拟一个 Issue, 跑完整条 run -> finalize */
async function demo() {
  process.env.BDC_LOCAL = "1";
  const links = process.argv.slice(3).join(" ") || "https://www.bilibili.com/video/BV1xx411c7mD";
  const n = Number(process.env.BDC_ISSUE ?? 1);
  process.env.BDC_ISSUE = String(n);
  const mode = process.env.BDC_DEMO_MODE ?? "monitor";
  const body = `### 视频链接\n\n${links}\n\n### 模式\n\n${({ history: "历史全量", monitor: "仅实时监听", "history+monitor": "历史 + 实时监听" } as any)[mode]}\n\n### 登录方式\n\n${mode === "monitor" ? "不登录 (只能抓实时弹幕池)" : "扫码登录 (推荐)"}\n\n### 通知\n\n完成和出错时\n\n### 时间范围 (可选)\n\n_No response_\n\n### 请求编号\n\ndemo${n}`;
  gh.createLocalIssue({ number: n, title: `[弹幕] demo`, body, state: "open", user: { login: "you" }, labels: [{ name: "bdc" }] });
  await run();
  process.env.ARTIFACT_URL = `file://${join(process.cwd(), OUT_DIR)}`;
  await finalize();
  console.log(`\n演示完成. 结果在 ${OUT_DIR}, 模拟的 Issue 时间线在 .bdc/local-github/timeline.md`);
}

const cmd = process.argv[2];
const table: Record<string, () => Promise<void>> = { prepare, run, finalize, plan, monitor, demo };
if (!table[cmd]) { console.error(`未知子命令 ${cmd}`); process.exit(2); }
table[cmd]().catch((e) => { console.error(e); process.exit(1); });
