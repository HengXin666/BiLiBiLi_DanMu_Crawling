import {
  BiliClient,
  CookiePool,
  Resolver,
  nowSec,
  emptyProfile,
  spread,
  type Account,
  type TvToken,
  type HistoryState,
  type MonitorState,
  type Resolved,
  type VideoItem,
  type GlobalProfile,
} from "@bdc/core";
import { Subscriptions } from "./subs.ts";
import { backfillAll } from "../store/backfill.ts";
import { type DB, SqliteStore } from "../store/db.ts";
import { hub } from "../events.ts";
import * as accounts from "./accounts.ts";
import * as history from "./history.ts";
import * as monitor from "./monitor.ts";
import * as stats from "./stats.ts";
import * as tasks from "./tasks.ts";
import { creatorView, type CreatorTaskState } from "./creator.ts";

export interface Settings {
  interval: [number, number];
  monitorInterval: number;
  monitorMin: number;
  monitorMax: number;
  maxConcurrent: number;
  /** 实时监听 + 订阅扫描的总请求预算 (次/小时), 超了就统一拉长间隔 */
  requestBudget: number;
  /** 两轮监听之间允许的新弹幕数 (越大越省请求, 越小越不容易漏) */
  monitorTarget: number;
  /** 订阅 (UP 主 / 合集 / 收藏夹 / 新分P) 的扫描间隔 (秒) */
  subInterval: number;
}
const DEFAULT_SETTINGS: Settings = {
  interval: [3, 6],
  monitorInterval: 600,
  monitorMin: 120,
  monitorMax: 24 * 3600,
  maxConcurrent: 4,
  requestBudget: 600,
  monitorTarget: 40,
  subInterval: 86400,
};

export interface TaskRow {
  id: string;
  group_id: string | null;
  cid: number;
  aid: number | null;
  bvid: string | null;
  page: number | null;
  ep_id: number | null;
  title: string;
  video_title: string | null;
  cover: string | null;
  duration: number | null;
  pubdate: number | null;
  history: string;
  monitor: string;
  ratio: number;
  bili_count: number | null;
  special: string | null;
  creator: string | null;
  sort: number;
  created_at: number;
  updated_at: number;
}

export interface TaskView {
  id: string;
  groupId: string | null;
  cid: number;
  aid: number | null;
  bvid: string | null;
  page: number | null;
  title: string;
  videoTitle: string | null;
  cover: string | null;
  duration: number | null;
  history: HistoryState;
  monitor: MonitorState;
  ratio: number;
  biliCount: number | null;
  total: number;
  advanced: number;
  deleted: number;
  evicted: number;
  minCtime: number | null;
  maxCtime: number | null;
  running: "history" | "round" | null;
  queued: boolean;
  creator: CreatorTaskState | null;
  createdAt: number;
  updatedAt: number;
}

export class Engine {
  readonly pool: CookiePool;
  readonly client: BiliClient;
  readonly store: SqliteStore;
  settings: Settings;
  running = new Map<string, { kind: "history" | "round"; abort: AbortController }>();
  creatorRunning = new Map<string, AbortController>();
  queue: string[] = [];
  /** 实时监听的到期表 (taskId → unix 秒), 由调度循环统一执行, 不再每个任务一个定时器 */
  due = new Map<string, number>();
  rounds = 0;
  tokens = 0;
  tokenAt = Date.now();
  loadFactor = 1;
  projectedPerHour = 0;
  profile: GlobalProfile;
  paused: { at: number; history: string[] } | null;
  readonly subs: Subscriptions;
  /** 最近请求 (仪表盘用) */
  readonly reqLog: { t: number; ok: boolean; ms: number; account: string | null }[] = [];
  readonly startedAt = Date.now();
  totalRequests = 0;

  constructor(readonly db: DB) {
    this.settings = { ...DEFAULT_SETTINGS, ...this.getSetting("settings", {}) };
    this.pool = new CookiePool({
      interval: this.settings.interval,
      anonInterval: [0.8, 1.6],
      onAccountChange: (a) => {
        this.saveAccount(a);
        hub.emitEvent({ type: "accounts" });
        // 有 TV 授权的先尝试续期, 不行再停用
        void this.renewAccount(a.id).then(
          (ok) => !ok && this.log(null, "warn", `账号 ${a.uname ?? a.id} 登录已失效, 已停用`),
        );
      },
    });
    this.pool.setAccounts(this.loadAccounts());
    this.client = new BiliClient({
      pool: this.pool,
      onRequest: (i) => {
        this.totalRequests++;
        this.reqLog.push({ t: Date.now(), ok: i.ok, ms: i.ms, account: i.account });
        if (this.reqLog.length > 20000) this.reqLog.splice(0, this.reqLog.length - 20000);
        hub.emitEvent({
          type: "request",
          ok: i.ok,
          ms: i.ms,
          account: i.account,
          path: new URL(i.url).pathname,
          error: i.error,
        });
      },
    });
    this.store = new SqliteStore(db);
    this.profile = this.getSetting("profile", emptyProfile());
    this.paused = this.getSetting<{ at: number; history: string[] } | null>("paused", null);
    this.subs = new Subscriptions(this);
  }

  /* ------------------------------------------------ 设置 / 账号 */

  getSetting<T>(key: string, def: T): T {
    const r = this.db.prepare("SELECT value FROM settings WHERE key=?").get(key) as { value: string } | undefined;
    return r ? (JSON.parse(r.value) as T) : def;
  }
  setSetting(key: string, v: unknown) {
    this.db
      .prepare("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
      .run(key, JSON.stringify(v));
  }
  updateSettings(p: Partial<Settings>) {
    this.settings = { ...this.settings, ...p };
    this.setSetting("settings", this.settings);
    this.pool.setInterval(this.settings.interval);
    this.recomputeLoad?.();
    this.pump();
  }

  loadAccounts(): Account[] {
    return accounts.loadAccounts(this);
  }
  saveAccount(a: Account) {
    return accounts.saveAccount(this, a);
  }
  addAccount(cookie: string, tv?: TvToken): Promise<Account> {
    return accounts.addAccount(this, cookie, tv);
  }
  renewAccount(id: string, force = false) {
    return accounts.renewAccount(this, id, force);
  }
  checkAccount(id: string) {
    return accounts.checkAccount(this, id);
  }
  removeAccount(id: string) {
    return accounts.removeAccount(this, id);
  }

  /* ------------------------------------------------ 日志 */

  log(taskId: string | null, level: "info" | "warn" | "error", msg: string) {
    const ts = Date.now();
    this.db.prepare("INSERT INTO logs(task_id, ts, level, msg) VALUES(?,?,?,?)").run(taskId, ts, level, msg);
    hub.emitEvent({ type: "log", taskId, ts, level, msg });
  }
  pruneLogs() {
    this.db.exec(`DELETE FROM logs WHERE id < (SELECT COALESCE(MAX(id),0) - 200000 FROM logs)`);
  }

  /* ------------------------------------------------ 任务 */

  resolve(
    text: string,
    opts: {
      account?: string;
      onProgress?: (p: import("@bdc/core").ResolveProgress) => void;
      signal?: AbortSignal;
    } = {},
  ): Promise<Resolved> {
    return new Resolver(this.client, opts.signal, {
      account: opts.account || undefined,
      onProgress: opts.onProgress,
    }).resolveMany(text);
  }

  createTasks(input: {
    title: string;
    kind?: string;
    sourceUrl?: string;
    cover?: string;
    items: VideoItem[];
    groupId?: string;
    range?: [number, number];
    history?: boolean;
    monitor?: boolean;
    monitorInterval?: number;
  }): string[] {
    return tasks.createTasks(this, input);
  }

  row(id: string): TaskRow | undefined {
    return this.db.prepare("SELECT * FROM tasks WHERE id=?").get(id) as TaskRow | undefined;
  }

  view(r: TaskRow, stats?: any): TaskView {
    const s = stats ?? (this.db.prepare("SELECT * FROM cids WHERE cid=?").get(r.cid) as any) ?? {};
    const run = this.running.get(r.id);
    return {
      id: r.id,
      groupId: r.group_id,
      cid: r.cid,
      aid: r.aid,
      bvid: r.bvid,
      page: r.page,
      title: r.title,
      videoTitle: r.video_title,
      cover: r.cover,
      duration: r.duration,
      history: JSON.parse(r.history),
      monitor: JSON.parse(r.monitor),
      ratio: r.ratio,
      biliCount: r.bili_count,
      total: s.total ?? 0,
      advanced: s.advanced ?? 0,
      deleted: s.deleted ?? 0,
      evicted: s.evicted ?? 0,
      minCtime: s.min_ctime ?? null,
      maxCtime: s.max_ctime ?? null,
      running: run?.kind ?? null,
      queued: this.queue.includes(r.id),
      creator: creatorView(r),
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  }

  task(id: string): TaskView | null {
    const r = this.row(id);
    return r ? this.view(r) : null;
  }

  allTasks(): TaskView[] {
    const stats = new Map((this.db.prepare("SELECT * FROM cids").all() as any[]).map((s) => [s.cid, s]));
    return (
      this.db.prepare("SELECT * FROM tasks ORDER BY created_at DESC, sort ASC").all() as unknown as TaskRow[]
    ).map((r) => this.view(r, stats.get(r.cid) ?? {}));
  }

  groups() {
    return this.db
      .prepare(
        "SELECT id, title, kind, source_url AS sourceUrl, cover, created_at AS createdAt FROM groups ORDER BY created_at DESC",
      )
      .all();
  }

  emitTask(id: string) {
    const t = this.task(id);
    if (t) hub.emitEvent({ type: "task", task: t });
  }

  saveState(
    id: string,
    patch: { history?: HistoryState; monitor?: MonitorState; ratio?: number; biliCount?: number; special?: string[] },
  ) {
    const sets: string[] = ["updated_at=?"];
    const vals: any[] = [Date.now()];
    if (patch.history) {
      sets.push("history=?");
      vals.push(JSON.stringify(patch.history));
    }
    if (patch.monitor) {
      sets.push("monitor=?");
      vals.push(JSON.stringify(patch.monitor));
    }
    if (patch.ratio !== undefined) {
      sets.push("ratio=?");
      vals.push(patch.ratio);
    }
    if (patch.biliCount !== undefined) {
      sets.push("bili_count=?");
      vals.push(patch.biliCount);
    }
    if (patch.special) {
      sets.push("special=?");
      vals.push(JSON.stringify(patch.special));
    }
    vals.push(id);
    this.db.prepare(`UPDATE tasks SET ${sets.join(",")} WHERE id=?`).run(...vals);
  }

  /* ---------- 历史 ---------- */

  startHistory(id: string, opts: { restart?: boolean } = {}): { ok: boolean; reason?: string } {
    return history.startHistory(this, id, opts);
  }

  pauseHistory(id: string) {
    return history.pauseHistory(this, id);
  }

  historyRunning() {
    return history.historyRunning(this);
  }

  pump() {
    return history.pump(this);
  }

  execHistory(id: string) {
    return history.execHistory(this, id);
  }

  /* ---------- 实时监听 ---------- */

  setMonitor(id: string, enabled: boolean, interval?: number) {
    return monitor.setMonitor(this, id, enabled, interval);
  }

  scheduleMonitor(id: string, delaySec: number) {
    return monitor.scheduleMonitor(this, id, delaySec);
  }

  runRoundNow(id: string) {
    this.scheduleMonitor(id, 1);
  }

  roundCost(r: TaskRow) {
    return monitor.roundCost(this, r);
  }

  takeTokens(n: number): boolean {
    return monitor.takeTokens(this, n);
  }

  recomputeLoad() {
    return monitor.recomputeLoad(this);
  }

  tick() {
    return monitor.tick(this);
  }

  execRound(id: string) {
    return monitor.execRound(this, id);
  }

  /* ---------- 全部暂停 / 恢复 ---------- */

  pauseAll() {
    return monitor.pauseAll(this);
  }

  resumeAll() {
    return monitor.resumeAll(this);
  }

  /* ---------- 删除 / 启动恢复 ---------- */

  deleteTasks(ids: string[], purgeData: boolean) {
    return tasks.deleteTasks(this, ids, purgeData);
  }

  boot() {
    const now = nowSec();
    let late = 0;
    for (const t of this.allTasks()) {
      if ((t.history.phase === "history" || t.history.phase === "bas") && !this.paused) {
        this.log(t.id, "info", "服务重启, 自动继续历史爬取");
        this.startHistory(t.id);
      } else if (t.monitor.enabled) {
        // 停机期间错过的轮次: 打散到接下来 15 分钟内, 而不是重启瞬间一起发
        const at =
          t.monitor.nextRoundAt && t.monitor.nextRoundAt > now ? t.monitor.nextRoundAt : now + 5 + spread(t.id, 900);
        if (!(t.monitor.nextRoundAt && t.monitor.nextRoundAt > now)) late++;
        this.due.set(t.id, at);
      }
    }
    if (late) this.log(null, "info", `${late} 个实时监听在停机期间到期, 已打散到接下来 15 分钟内执行`);
    this.subs.boot();
    this.recomputeLoad();
    setInterval(() => this.tick(), 1000).unref();
    setInterval(() => this.recomputeLoad(), 60_000).unref();
    setInterval(() => this.pruneLogs(), 3600_000).unref();
    // TV 授权: 启动后和之后每 12 小时检查一次, 剩余不足 30 天就续期
    setTimeout(() => void accounts.renewAll(this), 30_000).unref();
    setInterval(() => void accounts.renewAll(this), 12 * 3600_000).unref();
    setTimeout(() => void backfillAll(this).catch((e) => this.log(null, "warn", `旧数据回填失败: ${e}`)), 5000).unref();
  }

  accountLoad() {
    return stats.accountLoad(this);
  }

  requestSeries(minutes = 30) {
    return stats.requestSeries(this, minutes);
  }

  stats() {
    return stats.stats(this);
  }
}
