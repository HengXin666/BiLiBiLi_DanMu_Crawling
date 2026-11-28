import { runHistory, nowSec, type HistoryState, type MonitorState } from "@bdc/core";
import { hub } from "../events.ts";

import type { Engine } from "./index.ts";

/**
 * 历史爬取是 "一次一个连贯区间". 开始实时监听后, 本地最新弹幕的时间被实时池打散,
 * 再用 "本地最新时间 → 现在" 做补充爬取就不成立了, 所以监听过的任务只能从头重爬 (restart).
 */
export function startHistory(
  e: Engine,
  id: string,
  opts: { restart?: boolean } = {},
): { ok: boolean; reason?: string } {
  const r = e.row(id);
  if (!r) return { ok: false, reason: "任务不存在" };
  const h0: HistoryState = JSON.parse(r.history);
  const m0: MonitorState = JSON.parse(r.monitor);
  if (!opts.restart && h0.completedOnce && !h0.cursor && m0.rounds > 0)
    return {
      ok: false,
      reason: "这个任务已经进入过实时监听, 历史区间已被打散, 不能再做补充爬取. 需要的话请选择 '从头重爬'.",
    };
  if (e.running.get(id)?.kind === "history" || e.queue.includes(id)) return { ok: true };
  if (opts.restart) {
    const h: HistoryState = { ...JSON.parse(r.history), cursor: null, completedOnce: false, phase: "idle" };
    e.saveState(id, { history: h, ratio: 0 });
  }
  e.queue.push(id);
  e.emitTask(id);
  e.pump();
  return { ok: true };
}

export function pauseHistory(e: Engine, id: string) {
  const qi = e.queue.indexOf(id);
  if (qi >= 0) {
    e.queue.splice(qi, 1);
    e.emitTask(id);
  }
  const run = e.running.get(id);
  if (run?.kind === "history") run.abort.abort();
}

export function historyRunning(e: Engine) {
  return [...e.running.values()].filter((r) => r.kind === "history").length;
}

/** 并发数 = min(设置, 有效账号数 × 2), 账号间隔由凭证池保证 */
export function pump(e: Engine) {
  if (e.paused) return;
  const cap = Math.max(1, Math.min(e.settings.maxConcurrent, Math.max(1, e.pool.validCount) * 2));
  while (e.queue.length && e.historyRunning() < cap) {
    const id = e.queue.shift()!;
    void e.execHistory(id);
  }
}

export async function execHistory(e: Engine, id: string) {
  const r = e.row(id);
  if (!r) return;
  const abort = new AbortController();
  e.running.set(id, { kind: "history", abort });
  e.emitTask(id);
  const label = r.title;
  let lastEmit = 0;
  try {
    const st = await runHistory({
      client: e.client,
      store: e.store,
      cid: r.cid,
      aid: r.aid ?? undefined,
      pubdate: r.pubdate ?? undefined,
      state: JSON.parse(r.history),
      signal: abort.signal,
      log: (lv, m) => e.log(id, lv, m),
      save: (s) => e.saveState(id, { history: s }),
      onProgress: (p) => {
        e.saveState(id, { ratio: p.ratio, ...(p.biliCount !== undefined ? { biliCount: p.biliCount } : {}) });
        if (p.date)
          e.db
            .prepare("INSERT INTO steps(task_id,at,date,fetched,added) VALUES(?,?,?,?,?)")
            .run(id, nowSec(), p.date, p.fetched ?? 0, p.added ?? 0);
        if (Date.now() - lastEmit > 400 || p.state.phase !== "history") {
          lastEmit = Date.now();
          e.emitTask(id);
        }
        hub.emitEvent({ type: "progress", taskId: id, label, ratio: p.ratio });
      },
    });
    e.running.delete(id);
    // 历史跑完且开着监听 -> 进入监听
    if (st.phase === "done") {
      const m: MonitorState = JSON.parse(e.row(id)!.monitor);
      if (m.enabled) e.scheduleMonitor(id, 2);
    }
  } finally {
    e.running.delete(id);
    e.emitTask(id);
    e.pump();
  }
}
