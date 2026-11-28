import { randomUUID } from "node:crypto";
import {
  BiliClient, CookiePool, Resolver, runHistory, runRealtimeRound, nextInterval, defaultHistoryState, defaultMonitorState,
  nowSec, BiliError, type Account, type HistoryState, type MonitorState, type Resolved, type VideoItem,
} from "@bdc/core";
import { type DB, SqliteStore, tx } from "./db.ts";
import { hub } from "./events.ts";

export interface Settings {
  interval: [number, number];
  monitorInterval: number;
  monitorMin: number;
  monitorMax: number;
  maxConcurrent: number;
}
const DEFAULT_SETTINGS: Settings = { interval: [3, 6], monitorInterval: 600, monitorMin: 60, monitorMax: 6 * 3600, maxConcurrent: 4 };

interface TaskRow {
  id: string; group_id: string | null; cid: number; aid: number | null; bvid: string | null; page: number | null; ep_id: number | null;
  title: string; video_title: string | null; cover: string | null; duration: number | null; pubdate: number | null;
  history: string; monitor: string; ratio: number; bili_count: number | null; special: string | null; sort: number;
  created_at: number; updated_at: number;
}

export interface TaskView {
  id: string; groupId: string | null; cid: number; aid: number | null; bvid: string | null; page: number | null; title: string;
  videoTitle: string | null; cover: string | null; duration: number | null; history: HistoryState; monitor: MonitorState;
  ratio: number; biliCount: number | null; total: number; advanced: number; deleted: number; evicted: number;
  minCtime: number | null; maxCtime: number | null; running: "history" | "round" | null; queued: boolean;
  createdAt: number; updatedAt: number;
}

export class Engine {
  readonly pool: CookiePool;
  readonly client: BiliClient;
  readonly store: SqliteStore;
  settings: Settings;
  private running = new Map<string, { kind: "history" | "round"; abort: AbortController }>();
  private queue: string[] = [];
  private timers = new Map<string, NodeJS.Timeout>();
  /** 最近请求 (仪表盘用) */
  readonly reqLog: { t: number; ok: boolean; ms: number }[] = [];

  constructor(readonly db: DB) {
    this.settings = { ...DEFAULT_SETTINGS, ...this.getSetting("settings", {}) };
    this.pool = new CookiePool({
      interval: this.settings.interval,
      anonInterval: [0.8, 1.6],
      onAccountChange: (a) => { this.saveAccount(a); this.log(null, "warn", `账号 ${a.uname ?? a.id} 登录已失效, 已停用`); hub.emitEvent({ type: "accounts" }); },
    });
    this.pool.setAccounts(this.loadAccounts());
    this.client = new BiliClient({
      pool: this.pool,
      onRequest: (i) => {
        this.reqLog.push({ t: Date.now(), ok: i.ok, ms: i.ms });
        if (this.reqLog.length > 2000) this.reqLog.splice(0, this.reqLog.length - 2000);
        hub.emitEvent({ type: "request", ok: i.ok, ms: i.ms, account: i.account, path: new URL(i.url).pathname, error: i.error });
      },
    });
    this.store = new SqliteStore(db);
  }

  /* ------------------------------------------------ 设置 / 账号 */

  getSetting<T>(key: string, def: T): T {
    const r = this.db.prepare("SELECT value FROM settings WHERE key=?").get(key) as { value: string } | undefined;
    return r ? (JSON.parse(r.value) as T) : def;
  }
  setSetting(key: string, v: unknown) {
    this.db.prepare("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(key, JSON.stringify(v));
  }
  updateSettings(p: Partial<Settings>) {
    this.settings = { ...this.settings, ...p };
    this.setSetting("settings", this.settings);
    this.pool.setInterval(this.settings.interval);
    this.pump();
  }

  loadAccounts(): Account[] {
    return (this.db.prepare("SELECT * FROM accounts ORDER BY added_at").all() as any[]).map((r) => ({
      id: r.id, cookie: r.cookie, uname: r.uname ?? undefined, mid: r.mid ?? undefined, face: r.face ?? undefined, vip: !!r.vip,
      status: r.status, addedAt: r.added_at, lastCheckAt: r.last_check_at ?? undefined,
    }));
  }
  saveAccount(a: Account) {
    this.db.prepare(`INSERT INTO accounts(id,cookie,uname,mid,face,vip,status,added_at,last_check_at) VALUES(?,?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET cookie=excluded.cookie, uname=excluded.uname, mid=excluded.mid, face=excluded.face, vip=excluded.vip,
      status=excluded.status, last_check_at=excluded.last_check_at`)
      .run(a.id, a.cookie, a.uname ?? null, a.mid ?? null, a.face ?? null, a.vip ? 1 : 0, a.status, a.addedAt, a.lastCheckAt ?? null);
  }
  async addAccount(cookie: string): Promise<Account> {
    const { cookieHeader } = await import("@bdc/core");
    const info = await this.client.nav(cookieHeader(cookie));
    if (!info.isLogin) throw new BiliError("auth", "这个凭证没有登录 (可能已过期)");
    const existing = this.loadAccounts().find((a) => a.mid && a.mid === info.mid);
    const acc: Account = {
      id: existing?.id ?? randomUUID(), cookie, uname: info.uname, mid: info.mid, face: info.face, vip: info.vip,
      status: "ok", addedAt: existing?.addedAt ?? Date.now(), lastCheckAt: Date.now(),
    };
    this.saveAccount(acc);
    this.pool.setAccounts(this.loadAccounts());
    hub.emitEvent({ type: "accounts" });
    this.log(null, "info", `已添加账号 ${acc.uname}`);
    // 之前因为没有账号而出错的任务, 自动继续
    for (const t of this.allTasks()) if (t.history.phase === "error" && t.history.error?.kind === "auth") this.startHistory(t.id);
    return acc;
  }
  async checkAccount(id: string) {
    const { cookieHeader } = await import("@bdc/core");
    const a = this.loadAccounts().find((x) => x.id === id);
    if (!a) throw new BiliError("notfound", "账号不存在");
    const info = await this.client.nav(cookieHeader(a.cookie));
    const next: Account = { ...a, status: info.isLogin ? "ok" : "invalid", uname: info.uname ?? a.uname, face: info.face ?? a.face, vip: info.vip, lastCheckAt: Date.now() };
    this.saveAccount(next);
    this.pool.setAccounts(this.loadAccounts());
    hub.emitEvent({ type: "accounts" });
    return next;
  }
  removeAccount(id: string) {
    this.db.prepare("DELETE FROM accounts WHERE id=?").run(id);
    this.pool.setAccounts(this.loadAccounts());
    hub.emitEvent({ type: "accounts" });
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

  resolve(text: string): Promise<Resolved> {
    return new Resolver(this.client).resolveMany(text);
  }

  createTasks(input: {
    title: string; kind?: string; sourceUrl?: string; cover?: string; items: VideoItem[];
    range?: [number, number]; history?: boolean; monitor?: boolean; monitorInterval?: number;
  }): string[] {
    const gid = randomUUID();
    const now = Date.now();
    const ids: string[] = [];
    tx(this.db, () => {
      this.db.prepare("INSERT INTO groups(id,title,kind,source_url,cover,created_at) VALUES(?,?,?,?,?,?)")
        .run(gid, input.title, input.kind ?? null, input.sourceUrl ?? null, input.cover ?? null, now);
      const ins = this.db.prepare(`INSERT INTO tasks(id,group_id,cid,aid,bvid,page,ep_id,title,video_title,cover,duration,history,monitor,sort,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
      input.items.forEach((it, i) => {
        const id = randomUUID();
        const m: MonitorState = { ...defaultMonitorState(input.monitorInterval ?? this.settings.monitorInterval), enabled: !!input.monitor,
          minInterval: this.settings.monitorMin, maxInterval: this.settings.monitorMax };
        ins.run(id, gid, it.cid, it.aid ?? null, it.bvid ?? null, it.page ?? null, it.epId ?? null, it.title, it.videoTitle ?? null,
          it.cover ?? null, it.duration ?? null, JSON.stringify(defaultHistoryState(input.range ?? [0, 0])), JSON.stringify(m), i, now, now);
        ids.push(id);
      });
    });
    for (const id of ids) {
      if (input.history !== false) this.startHistory(id);
      else if (input.monitor) this.scheduleMonitor(id, 1);
      this.emitTask(id);
    }
    return ids;
  }

  private row(id: string): TaskRow | undefined {
    return this.db.prepare("SELECT * FROM tasks WHERE id=?").get(id) as TaskRow | undefined;
  }

  private view(r: TaskRow, stats?: any): TaskView {
    const s = stats ?? (this.db.prepare("SELECT * FROM cids WHERE cid=?").get(r.cid) as any) ?? {};
    const run = this.running.get(r.id);
    return {
      id: r.id, groupId: r.group_id, cid: r.cid, aid: r.aid, bvid: r.bvid, page: r.page, title: r.title, videoTitle: r.video_title,
      cover: r.cover, duration: r.duration, history: JSON.parse(r.history), monitor: JSON.parse(r.monitor), ratio: r.ratio,
      biliCount: r.bili_count, total: s.total ?? 0, advanced: s.advanced ?? 0, deleted: s.deleted ?? 0, evicted: s.evicted ?? 0,
      minCtime: s.min_ctime ?? null, maxCtime: s.max_ctime ?? null, running: run?.kind ?? null, queued: this.queue.includes(r.id),
      createdAt: r.created_at, updatedAt: r.updated_at,
    };
  }

  task(id: string): TaskView | null {
    const r = this.row(id);
    return r ? this.view(r) : null;
  }

  allTasks(): TaskView[] {
    const stats = new Map((this.db.prepare("SELECT * FROM cids").all() as any[]).map((s) => [s.cid, s]));
    return (this.db.prepare("SELECT * FROM tasks ORDER BY created_at DESC, sort ASC").all() as unknown as TaskRow[]).map((r) => this.view(r, stats.get(r.cid) ?? {}));
  }

  groups() {
    return this.db.prepare("SELECT id, title, kind, source_url AS sourceUrl, cover, created_at AS createdAt FROM groups ORDER BY created_at DESC").all();
  }

  emitTask(id: string) {
    const t = this.task(id);
    if (t) hub.emitEvent({ type: "task", task: t });
  }

  private saveState(id: string, patch: { history?: HistoryState; monitor?: MonitorState; ratio?: number; biliCount?: number; special?: string[] }) {
    const sets: string[] = ["updated_at=?"];
    const vals: any[] = [Date.now()];
    if (patch.history) { sets.push("history=?"); vals.push(JSON.stringify(patch.history)); }
    if (patch.monitor) { sets.push("monitor=?"); vals.push(JSON.stringify(patch.monitor)); }
    if (patch.ratio !== undefined) { sets.push("ratio=?"); vals.push(patch.ratio); }
    if (patch.biliCount !== undefined) { sets.push("bili_count=?"); vals.push(patch.biliCount); }
    if (patch.special) { sets.push("special=?"); vals.push(JSON.stringify(patch.special)); }
    vals.push(id);
    this.db.prepare(`UPDATE tasks SET ${sets.join(",")} WHERE id=?`).run(...vals);
  }

  /* ---------- 历史 ---------- */

  startHistory(id: string, opts: { restart?: boolean } = {}) {
    const r = this.row(id);
    if (!r) return;
    if (this.running.get(id)?.kind === "history" || this.queue.includes(id)) return;
    if (opts.restart) {
      const h: HistoryState = { ...JSON.parse(r.history), cursor: null, completedOnce: false, phase: "idle" };
      this.saveState(id, { history: h, ratio: 0 });
    }
    this.queue.push(id);
    this.emitTask(id);
    this.pump();
  }

  pauseHistory(id: string) {
    const qi = this.queue.indexOf(id);
    if (qi >= 0) { this.queue.splice(qi, 1); this.emitTask(id); }
    const run = this.running.get(id);
    if (run?.kind === "history") run.abort.abort();
  }

  private historyRunning() { return [...this.running.values()].filter((r) => r.kind === "history").length; }

  /** 并发数 = min(设置, 有效账号数 × 2), 账号间隔由凭证池保证 */
  private pump() {
    const cap = Math.max(1, Math.min(this.settings.maxConcurrent, Math.max(1, this.pool.validCount) * 2));
    while (this.queue.length && this.historyRunning() < cap) {
      const id = this.queue.shift()!;
      void this.execHistory(id);
    }
  }

  private async execHistory(id: string) {
    const r = this.row(id);
    if (!r) return;
    const abort = new AbortController();
    this.running.set(id, { kind: "history", abort });
    this.emitTask(id);
    const label = r.title;
    let lastEmit = 0;
    try {
      const st = await runHistory({
        client: this.client, store: this.store, cid: r.cid, aid: r.aid ?? undefined, pubdate: r.pubdate ?? undefined,
        state: JSON.parse(r.history), signal: abort.signal,
        log: (lv, m) => this.log(id, lv, m),
        save: (s) => this.saveState(id, { history: s }),
        onProgress: (p) => {
          this.saveState(id, { ratio: p.ratio, ...(p.biliCount !== undefined ? { biliCount: p.biliCount } : {}) });
          if (p.date) this.db.prepare("INSERT INTO steps(task_id,at,date,fetched,added) VALUES(?,?,?,?,?)").run(id, nowSec(), p.date, p.fetched ?? 0, p.added ?? 0);
          if (Date.now() - lastEmit > 400 || p.state.phase !== "history") { lastEmit = Date.now(); this.emitTask(id); }
          hub.emitEvent({ type: "progress", taskId: id, label, ratio: p.ratio });
        },
      });
      this.running.delete(id);
      // 历史跑完且开着监听 -> 进入监听
      if (st.phase === "done") {
        const m: MonitorState = JSON.parse(this.row(id)!.monitor);
        if (m.enabled) this.scheduleMonitor(id, 2);
      }
    } finally {
      this.running.delete(id);
      this.emitTask(id);
      this.pump();
    }
  }

  /* ---------- 实时监听 ---------- */

  setMonitor(id: string, enabled: boolean, interval?: number) {
    const r = this.row(id);
    if (!r) return;
    const m: MonitorState = { ...JSON.parse(r.monitor), enabled };
    if (interval) m.interval = Math.max(m.minInterval, Math.min(m.maxInterval, interval));
    if (!enabled) { m.nextRoundAt = undefined; this.clearTimer(id); this.running.get(id)?.kind === "round" && this.running.get(id)!.abort.abort(); }
    this.saveState(id, { monitor: m });
    if (enabled) {
      const h: HistoryState = JSON.parse(r.history);
      // 历史爬完很久了: 先补一轮历史, 再进入监听 (历史跑完会自动接上监听)
      if (h.completedOnce && h.lastRunAt && nowSec() - h.lastRunAt > 86400 && !this.running.has(id)) {
        this.log(id, "info", "距上次历史爬取已超过 1 天, 先补充历史弹幕再开始监听");
        this.startHistory(id);
      } else this.scheduleMonitor(id, 1);
    }
    this.emitTask(id);
  }

  private clearTimer(id: string) {
    const t = this.timers.get(id);
    if (t) clearTimeout(t);
    this.timers.delete(id);
  }

  scheduleMonitor(id: string, delaySec: number) {
    this.clearTimer(id);
    const r = this.row(id);
    if (!r) return;
    const m: MonitorState = JSON.parse(r.monitor);
    if (!m.enabled) return;
    m.nextRoundAt = nowSec() + Math.max(1, Math.round(delaySec));
    this.saveState(id, { monitor: m });
    this.timers.set(id, setTimeout(() => void this.execRound(id), Math.max(1, delaySec) * 1000));
    this.emitTask(id);
  }

  runRoundNow(id: string) { this.scheduleMonitor(id, 0.1); }

  private async execRound(id: string) {
    this.timers.delete(id);
    const r = this.row(id);
    if (!r) return;
    let m: MonitorState = JSON.parse(r.monitor);
    if (!m.enabled) return;
    if (this.running.has(id)) { this.scheduleMonitor(id, 30); return; }
    const abort = new AbortController();
    this.running.set(id, { kind: "round", abort });
    this.emitTask(id);
    try {
      const res = await runRealtimeRound({
        client: this.client, store: this.store, cid: r.cid, aid: r.aid ?? undefined, duration: r.duration ?? undefined,
        prevRoundAt: m.lastRoundAt ?? null, signal: abort.signal, knownSpecial: r.special ? JSON.parse(r.special) : [],
        onSegment: (i, n) => hub.emitEvent({ type: "progress", taskId: id, label: `实时分段 ${i}/${n}`, ratio: i / n }),
      });
      m = JSON.parse(this.row(id)!.monitor);
      const interval = nextInterval(m, res);
      m = { ...m, rounds: m.rounds + 1, lastRoundAt: res.at, lastAdded: res.added, lastMissing: res.deleted, interval, error: undefined };
      const local = (this.db.prepare("SELECT total FROM cids WHERE cid=?").get(r.cid) as any)?.total ?? 0;
      this.db.prepare("INSERT INTO rounds(task_id,at,added,deleted,evicted,recovered,fetched,bili_count,local_count,ms,interval) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
        .run(id, res.at, res.added, res.deleted, res.evicted, res.recovered, res.fetched, res.biliCount, local, res.ms, interval);
      this.saveState(id, { monitor: m, biliCount: res.biliCount, special: res.special });
      const parts = [`实时池 ${res.segments} 段 ${res.fetched} 条`, `新入库 ${res.added}`, `其中新发送 ${res.fresh}`];
      if (res.deleted) parts.push(`⚠ 抢救下 ${res.deleted} 条已被删除/屏蔽的弹幕`);
      if (res.evicted) parts.push(`挤出 ${res.evicted}`);
      if (res.recovered) parts.push(`恢复 ${res.recovered}`);
      this.log(id, res.deleted ? "warn" : "info", `${parts.join(", ")}; 下一轮 ${Math.round(interval / 60)} 分钟后`);
      this.running.delete(id);
      this.scheduleMonitor(id, interval);
    } catch (e) {
      const err = e instanceof BiliError ? e : new BiliError("network", String(e));
      this.running.delete(id);
      if (err.kind === "aborted") { this.emitTask(id); return; }
      m = JSON.parse(this.row(id)!.monitor);
      m.error = { kind: err.kind, message: err.message };
      this.saveState(id, { monitor: m });
      this.log(id, "error", `实时监听出错: ${err.message}, 稍后重试`);
      this.scheduleMonitor(id, err.kind === "rate" ? 15 * 60 : Math.min(m.maxInterval, m.interval * 2));
    } finally {
      this.running.delete(id);
      this.emitTask(id);
    }
  }

  /* ---------- 删除 / 启动恢复 ---------- */

  deleteTasks(ids: string[], purgeData: boolean) {
    for (const id of ids) {
      this.pauseHistory(id);
      this.setMonitor(id, false);
      const r = this.row(id);
      if (!r) continue;
      this.db.prepare("DELETE FROM tasks WHERE id=?").run(id);
      this.db.prepare("DELETE FROM steps WHERE task_id=?").run(id);
      this.db.prepare("DELETE FROM rounds WHERE task_id=?").run(id);
      this.db.prepare("DELETE FROM logs WHERE task_id=?").run(id);
      const left = (this.db.prepare("SELECT COUNT(*) AS n FROM tasks WHERE cid=?").get(r.cid) as any).n;
      if (purgeData && left === 0) {
        this.db.prepare("DELETE FROM danmaku WHERE cid=?").run(r.cid);
        this.db.prepare("DELETE FROM cids WHERE cid=?").run(r.cid);
      }
      hub.emitEvent({ type: "task-removed", id });
    }
    this.db.exec("DELETE FROM groups WHERE id NOT IN (SELECT DISTINCT group_id FROM tasks WHERE group_id IS NOT NULL)");
  }

  boot() {
    for (const t of this.allTasks()) {
      if (t.history.phase === "history" || t.history.phase === "bas") {
        this.log(t.id, "info", "服务重启, 自动继续历史爬取");
        this.startHistory(t.id);
      } else if (t.monitor.enabled) {
        const wait = t.monitor.nextRoundAt ? Math.max(5, t.monitor.nextRoundAt - nowSec()) : 5;
        this.scheduleMonitor(t.id, wait);
      }
    }
    setInterval(() => this.pruneLogs(), 3600_000).unref();
  }

  stats() {
    const g = this.db.prepare("SELECT COALESCE(SUM(total),0) AS total, COALESCE(SUM(advanced),0) AS advanced, COALESCE(SUM(deleted),0) AS deleted, COUNT(*) AS cids FROM cids").get() as any;
    const tasks = this.allTasks();
    const now = Date.now();
    const recent = this.reqLog.filter((r) => now - r.t < 10 * 60_000);
    const perMin: number[] = Array(10).fill(0);
    const errMin: number[] = Array(10).fill(0);
    for (const r of recent) { const k = 9 - Math.floor((now - r.t) / 60_000); if (k >= 0) { perMin[k]++; if (!r.ok) errMin[k]++; } }
    return {
      ...g,
      tasks: tasks.length,
      historyRunning: tasks.filter((t) => t.running === "history").length,
      queued: this.queue.length,
      monitoring: tasks.filter((t) => t.monitor.enabled).length,
      historyDone: tasks.filter((t) => t.history.completedOnce).length,
      requestsPerMin: perMin,
      errorsPerMin: errMin,
      avgMs: recent.length ? Math.round(recent.reduce((a, b) => a + b.ms, 0) / recent.length) : 0,
      accounts: this.pool.list().map((a) => ({ id: a.id, uname: a.uname, status: a.status, cooling: a.runtime.cooldownUntil > now, requests: a.runtime.requests })),
    };
  }
}
