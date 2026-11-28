import type { Engine } from "./index.ts";

/** 每个账号的负载: 最近 1 / 60 分钟请求数, 失败数, 理论上限 (由限速间隔决定) */
export function accountLoad(e: Engine) {
  const now = Date.now();
  const [lo, hi] = e.settings.interval;
  const cap = Math.round(3600 / ((lo + hi) / 2));
  const rows = new Map<
    string,
    {
      id: string | null;
      name: string;
      status: string;
      m1: number;
      m60: number;
      fail60: number;
      cap: number;
      cooling: number | null;
    }
  >();
  rows.set("anon", {
    id: null,
    name: "匿名",
    status: "ok",
    m1: 0,
    m60: 0,
    fail60: 0,
    cap: Math.round(3600 / 1.5),
    cooling: null,
  });
  for (const a of e.pool.list())
    rows.set(a.id, {
      id: a.id,
      name: a.uname ?? `账号 ${a.id.slice(0, 4)}`,
      status: a.status,
      m1: 0,
      m60: 0,
      fail60: 0,
      cap,
      cooling: a.runtime.cooldownUntil > Date.now() ? a.runtime.cooldownUntil : null,
    });
  for (const r of e.reqLog) {
    if (now - r.t > 3600_000) continue;
    const row = rows.get(r.account ?? "anon");
    if (!row) continue;
    row.m60++;
    if (!r.ok) row.fail60++;
    if (now - r.t < 60_000) row.m1++;
  }
  return {
    accounts: [...rows.values()].filter((r) => r.id || r.m60 > 0),
    projectedPerHour: e.projectedPerHour,
    requestBudget: e.settings.requestBudget,
    loadFactor: Number(e.loadFactor.toFixed(2)),
    subsPerHour: Math.round(e.subs.projectedPerHour()),
    historyRunning: [...e.running.values()].filter((v) => v.kind === "history").length,
  };
}

/** 最近 N 分钟每个账号每分钟的请求数 + 累计 */
export function requestSeries(e: Engine, minutes = 30) {
  const now = Date.now();
  const start = Math.floor(now / 60000) - minutes + 1;
  const names = new Map(e.pool.list().map((a) => [a.id, a.uname ?? a.id.slice(0, 6)]));
  const keys = new Set<string>();
  const buckets = Array.from({ length: minutes }, (_, i) => ({
    m: start + i,
    counts: new Map<string, number>(),
    err: 0,
  }));
  for (const r of e.reqLog) {
    const k = Math.floor(r.t / 60000) - start;
    if (k < 0 || k >= minutes) continue;
    const key = r.account ? (names.get(r.account) ?? "已删除账号") : "匿名";
    keys.add(key);
    buckets[k].counts.set(key, (buckets[k].counts.get(key) ?? 0) + 1);
    if (!r.ok) buckets[k].err++;
  }
  let cum = 0;
  const rows = buckets.map((b) => {
    const d = new Date(b.m * 60000 + 8 * 3600_000);
    const row: Record<string, number | string> = {
      t: `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`,
      失败: b.err,
    };
    let total = 0;
    for (const k of keys) {
      const n = b.counts.get(k) ?? 0;
      row[k] = n;
      total += n;
    }
    cum += total;
    row.累计 = cum;
    return row;
  });
  return { accounts: [...keys], rows };
}

export function stats(e: Engine) {
  const g = e.db
    .prepare(
      "SELECT COALESCE(SUM(total),0) AS total, COALESCE(SUM(advanced),0) AS advanced, COALESCE(SUM(deleted),0) AS deleted, COUNT(*) AS cids FROM cids",
    )
    .get() as any;
  const tasks = e.allTasks();
  const now = Date.now();
  const recent = e.reqLog.filter((r) => now - r.t < 10 * 60_000);
  const perMin: number[] = Array(10).fill(0);
  const errMin: number[] = Array(10).fill(0);
  for (const r of recent) {
    const k = 9 - Math.floor((now - r.t) / 60_000);
    if (k >= 0) {
      perMin[k]++;
      if (!r.ok) errMin[k]++;
    }
  }
  return {
    ...g,
    tasks: tasks.length,
    historyRunning: tasks.filter((t) => t.running === "history").length,
    queued: e.queue.length,
    monitoring: tasks.filter((t) => t.monitor.enabled).length,
    historyDone: tasks.filter((t) => t.history.completedOnce).length,
    requestsPerMin: perMin,
    errorsPerMin: errMin,
    avgMs: recent.length ? Math.round(recent.reduce((a, b) => a + b.ms, 0) / recent.length) : 0,
    totalRequests: e.totalRequests,
    paused: e.paused ? { at: e.paused.at, history: e.paused.history.length } : null,
    projectedPerHour: e.projectedPerHour,
    requestBudget: e.settings.requestBudget,
    loadFactor: Number(e.loadFactor.toFixed(2)),
    subscriptions: e.subs.count(),
    profile: e.profile.hourly.map((v) => Number(v.toFixed(3))),
    lastMinute: e.reqLog.filter((r) => now - r.t < 60_000).length,
    addedToday: (
      e.db
        .prepare("SELECT COUNT(*) AS n FROM danmaku WHERE first_seen >= ?")
        .get(Math.floor(now / 1000) - ((Math.floor(now / 1000) + 8 * 3600) % 86400)) as any
    ).n,
    accounts: e.pool.list().map((a) => ({
      id: a.id,
      uname: a.uname,
      status: a.status,
      cooling: a.runtime.cooldownUntil > now,
      requests: a.runtime.requests,
    })),
  };
}
