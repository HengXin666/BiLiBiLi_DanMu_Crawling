import {
  runRealtimeRound,
  nowSec,
  BiliError,
  emptyModel,
  learn,
  learnGlobal,
  planInterval,
  spread,
  type HistoryState,
  type MonitorState,
} from "@bdc/core";
import { classifyDeletions } from "../store/db.ts";
import { hub } from "../events.ts";

import type { Engine, TaskRow } from "./index.ts";

export function setMonitor(e: Engine, id: string, enabled: boolean, interval?: number) {
  const r = e.row(id);
  if (!r) return;
  const m: MonitorState = { ...JSON.parse(r.monitor), enabled };
  if (interval) m.interval = Math.max(m.minInterval, Math.min(m.maxInterval, interval));
  if (!enabled) {
    m.nextRoundAt = undefined;
    e.due.delete(id);
    e.running.get(id)?.kind === "round" && e.running.get(id)!.abort.abort();
  }
  e.saveState(id, { monitor: m });
  if (enabled) {
    const h: HistoryState = JSON.parse(r.history);
    const now = nowSec();
    // 进入监听前把历史区间补齐到 "现在": 选过右边界, 或者历史跑完已经过了一段时间.
    // 只能在第一轮监听之前做 (之后区间会被实时池打散, 见 startHistory 的说明).
    const gap =
      h.completedOnce &&
      m.rounds === 0 &&
      ((h.range[1] && h.range[1] < now - 3600) || (h.lastRunAt && now - h.lastRunAt > 3600));
    if (gap && !e.running.has(id)) {
      e.log(
        id,
        "info",
        `进入实时监听前, 先把历史补齐到现在 (${h.range[1] ? "之前选择的右边界之后" : "上次爬取之后"} 的弹幕)`,
      );
      // 选过右边界: 以 "右边界前一天" 为左边界爬到现在; 否则按本地最新弹幕做补充爬取
      const nh: HistoryState = h.range[1]
        ? { ...h, cursor: null, completedOnce: false, range: [h.range[1] - 86400, 0] }
        : { ...h, cursor: null };
      e.saveState(id, { history: nh });
      e.startHistory(id);
    } else e.scheduleMonitor(id, m.rounds ? 1 : 2 + spread(id, 60));
  }
  e.emitTask(id);
}

export function scheduleMonitor(e: Engine, id: string, delaySec: number) {
  const r = e.row(id);
  if (!r) return;
  const m: MonitorState = JSON.parse(r.monitor);
  if (!m.enabled) {
    e.due.delete(id);
    return;
  }
  m.nextRoundAt = nowSec() + Math.max(1, Math.round(delaySec));
  e.saveState(id, { monitor: m });
  e.due.set(id, m.nextRoundAt);
  e.emitTask(id);
}

/** 一轮实时监听大约要几次请求 (webView + 每 6 分钟一个分段) */
export function roundCost(e: Engine, r: TaskRow) {
  return 1 + Math.max(1, Math.ceil(((r.duration ?? 360) * 1000) / 360000));
}

/** 令牌桶: 每小时 requestBudget 次, 最多攒 10 分钟的量, 防止大量到期任务集中请求 */
export function takeTokens(e: Engine, n: number): boolean {
  const now = Date.now();
  const perSec = e.settings.requestBudget / 3600;
  e.tokens = Math.min(e.settings.requestBudget / 6, e.tokens + ((now - e.tokenAt) / 1000) * perSec);
  e.tokenAt = now;
  if (e.tokens < n) return false;
  e.tokens -= n;
  return true;
}

/** 预测负载, 超出预算时统一放大间隔 */
export function recomputeLoad(e: Engine) {
  let perHour = 0;
  const rows = e.db.prepare("SELECT id, duration, monitor FROM tasks").all() as {
    id: string;
    duration: number | null;
    monitor: string;
  }[];
  for (const r of rows) {
    const m: MonitorState = JSON.parse(r.monitor);
    if (!m.enabled) continue;
    perHour += (e.roundCost(r as TaskRow) * 3600) / Math.max(60, m.interval || 600);
  }
  perHour += e.subs.projectedPerHour();
  e.projectedPerHour = Math.round(perHour);
  e.loadFactor = Math.max(1, perHour / Math.max(1, e.settings.requestBudget));
}

/** 调度循环: 每秒取出到期的监听轮次和订阅扫描, 按预算和并发执行 */
export function tick(e: Engine) {
  if (e.paused) return;
  const now = nowSec();
  const conc = Math.max(1, Math.min(8, e.pool.validCount || 1));
  if (e.rounds < conc) {
    const dueList = [...e.due].filter(([, t]) => t <= now).sort((a, b) => a[1] - b[1]);
    for (const [id] of dueList) {
      if (e.rounds >= conc) break;
      if (e.running.has(id)) continue;
      const r = e.row(id);
      if (!r) {
        e.due.delete(id);
        continue;
      }
      if (!e.takeTokens(e.roundCost(r))) break; // 预算不够: 等下一秒, 保持先后顺序
      e.due.delete(id);
      void e.execRound(id);
    }
  }
  e.subs.tick(now, (n) => e.takeTokens(n));
}

export async function execRound(e: Engine, id: string) {
  const r = e.row(id);
  if (!r) return;
  let m: MonitorState = JSON.parse(r.monitor);
  if (!m.enabled) return;
  const abort = new AbortController();
  e.running.set(id, { kind: "round", abort });
  e.rounds++;
  e.emitTask(id);
  try {
    const res = await runRealtimeRound({
      client: e.client,
      store: e.store,
      cid: r.cid,
      aid: r.aid ?? undefined,
      duration: r.duration ?? undefined,
      prevRoundAt: m.lastRoundAt ?? null,
      signal: abort.signal,
      knownSpecial: r.special ? JSON.parse(r.special) : [],
      onSegment: (i, n) => hub.emitEvent({ type: "progress", taskId: id, label: `实时分段 ${i}/${n}`, ratio: i / n }),
    });
    m = JSON.parse(e.row(id)!.monitor);
    // 学习: 首轮只建立基线 (fresh 无意义), 之后每轮更新到达率模型
    let model = m.model ?? emptyModel();
    if (m.lastRoundAt) {
      model = learn(model, e.profile, res.fresh, m.lastRoundAt, res.at, {
        pubdate: r.pubdate ?? undefined,
        biliCount: res.biliCount,
        deleted: res.deleted,
      });
      e.profile = learnGlobal(e.profile, res.fresh, m.lastRoundAt, res.at, model.base);
      e.setSetting("profile", e.profile);
    }
    const plan = planInterval({
      model,
      global: e.profile,
      now: nowSec(),
      pubdate: r.pubdate ?? undefined,
      biliCount: res.biliCount,
      minInterval: m.minInterval || e.settings.monitorMin,
      maxInterval: m.maxInterval || e.settings.monitorMax,
      target: e.settings.monitorTarget,
      loadFactor: e.loadFactor,
    });
    const interval = plan.interval;
    m = {
      ...m,
      rounds: m.rounds + 1,
      lastRoundAt: res.at,
      lastAdded: res.added,
      lastMissing: res.deleted,
      interval,
      error: undefined,
      model,
      planReason: plan.reason,
      planRate: plan.rateNow,
    };
    const local = (e.db.prepare("SELECT total FROM cids WHERE cid=?").get(r.cid) as any)?.total ?? 0;
    e.db
      .prepare(
        "INSERT INTO rounds(task_id,at,added,deleted,evicted,recovered,fetched,bili_count,local_count,ms,interval) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
      )
      .run(
        id,
        res.at,
        res.added,
        res.deleted,
        res.evicted,
        res.recovered,
        res.fetched,
        res.biliCount,
        local,
        res.ms,
        interval,
      );
    e.saveState(id, { monitor: m, biliCount: res.biliCount, special: res.special });
    if (res.deleted) classifyDeletions(e.db, r.cid, res.at);
    const parts = [`实时池 ${res.segments} 段 ${res.fetched} 条`, `新入库 ${res.added}`, `其中新发送 ${res.fresh}`];
    if (res.deleted) parts.push(`⚠ B站删除了 ${res.deleted} 条 (本地已保存)`);
    if (res.evicted) parts.push(`挤出 ${res.evicted}`);
    if (res.recovered) parts.push(`恢复 ${res.recovered}`);
    if (res.rechecks) parts.push(`为确认删除复查 ${res.rechecks} 次`);
    const iv = interval >= 3600 ? `${(interval / 3600).toFixed(1)} 小时` : `${Math.round(interval / 60)} 分钟`;
    e.log(id, res.deleted ? "warn" : "info", `${parts.join(", ")}; ${plan.reason}, 下一轮 ${iv}后`);
    e.running.delete(id);
    e.scheduleMonitor(id, interval);
  } catch (ex) {
    const err = ex instanceof BiliError ? ex : new BiliError("network", String(ex));
    e.running.delete(id);
    if (err.kind === "aborted") {
      e.emitTask(id);
      return;
    }
    m = JSON.parse(e.row(id)!.monitor);
    m.error = { kind: err.kind, message: err.message };
    e.saveState(id, { monitor: m });
    e.log(id, "error", `实时监听出错: ${err.message}, 稍后重试`);
    e.scheduleMonitor(
      id,
      err.kind === "rate" ? 15 * 60 + spread(id, 600) : Math.min(m.maxInterval, Math.max(300, m.interval * 2)),
    );
  } finally {
    e.rounds = Math.max(0, e.rounds - 1);
    e.running.delete(id);
    e.emitTask(id);
  }
}

export function pauseAll(e: Engine) {
  if (e.paused) return e.paused;
  const history = [...new Set([...e.queue, ...[...e.running].filter(([, v]) => v.kind === "history").map(([k]) => k)])];
  e.paused = { at: Date.now(), history };
  e.setSetting("paused", e.paused);
  e.queue = [];
  for (const [, v] of e.running) v.abort.abort();
  e.log(null, "warn", `已暂停全部: ${history.length} 个历史任务, 实时监听与订阅扫描冻结`);
  for (const t of e.allTasks()) e.emitTask(t.id);
  hub.emitEvent({ type: "accounts" });
  return e.paused;
}

export function resumeAll(e: Engine) {
  const p = e.paused;
  e.paused = null;
  e.setSetting("paused", null);
  if (!p) return;
  for (const id of p.history) e.startHistory(id);
  // 暂停期间到期的监听: 在接下来 10 分钟内均匀放回去, 避免恢复瞬间集中请求
  const now = nowSec();
  for (const [id, t] of e.due) if (t <= now) e.due.set(id, now + 5 + spread(id, 600));
  e.log(null, "info", `已恢复: ${p.history.length} 个历史任务重新排队, 实时监听继续`);
  for (const t of e.allTasks()) e.emitTask(t.id);
  hub.emitEvent({ type: "accounts" });
}
