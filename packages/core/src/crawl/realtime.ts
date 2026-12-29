import type { BiliClient } from "../bili/client.ts";
import type { DanmakuStore } from "../data/store.ts";
import { nowSec } from "../time.ts";
import { Source, type MonitorState } from "../types.ts";

export interface RoundResult {
  at: number;
  segments: number;
  fetched: number;
  added: number;
  advanced: number;
  /** 上一轮之后新发送的弹幕数 (实时池会随机返回不同子集, 所以 added 不能代表活跃度) */
  fresh: number;
  /** 为确认删除而额外复查的次数 */
  rechecks: number;
  deleted: number;
  evicted: number;
  recovered: number;
  biliCount: number;
  ms: number;
}

export interface RoundContext {
  client: BiliClient;
  store: DanmakuStore;
  cid: number;
  aid?: number;
  /** 秒, webView 拿不到分段数时用它估算 */
  duration?: number;
  prevRoundAt: number | null;
  signal?: AbortSignal;
  /** 上一轮的 BAS 专包地址, 变了才重新拉 */
  knownSpecial?: string[];
  onSegment?: (i: number, total: number) => void;
}

/** 实时监听一轮: 拉 webView 与全部分段, 新弹幕入库, 与上一轮对账找出消失的弹幕. */
export async function runRealtimeRound(ctx: RoundContext): Promise<RoundResult & { special: string[] }> {
  const t0 = Date.now();
  const at = nowSec();
  const { client, store, cid } = ctx;
  const view = await client.webView(cid, ctx.signal, ctx.aid);
  const page = view.segPageSize || 360000;
  // webView 的 segTotal 经常是上限值 (短视频也给 100), 有时长时按时长算; 不知道时长就遇到连续空段提前停
  const byDuration = ctx.duration ? Math.max(1, Math.ceil((ctx.duration * 1000) / page)) : 0;
  const total = byDuration ? Math.min(byDuration, view.segTotal || byDuration) : view.segTotal || 100;
  const res: RoundResult = {
    at,
    segments: total,
    fetched: 0,
    added: 0,
    advanced: 0,
    fresh: 0,
    rechecks: 0,
    deleted: 0,
    evicted: 0,
    recovered: 0,
    biliCount: view.count,
    ms: 0,
  };

  const special = view.specialDms;
  const known = new Set(ctx.knownSpecial ?? []);
  for (const url of special) {
    if (known.has(url)) continue;
    const { records: list, batch } = await client.special(url, ctx.signal);
    const r = await store.ingest(cid, list, Source.Bas, at, batch);
    res.added += r.added;
    res.advanced += r.advanced;
  }

  let empty = 0,
    used = 0;
  for (let i = 1; i <= total; i++) {
    ctx.onSegment?.(i, byDuration ? total : Math.min(total, i + 1));
    const { records: list, batch } = await client.segment(cid, i, ctx.signal, ctx.aid);
    used = i;
    res.fetched += list.length;
    if (ctx.prevRoundAt) for (const d of list) if (d.ctime > ctx.prevRoundAt) res.fresh++;
    const r = await store.ingest(cid, list, Source.Realtime, at, batch);
    if (!byDuration) {
      empty = list.length ? 0 : empty + 1;
      if (empty >= 2) break;
    }
    res.added += r.added;
    res.advanced += r.advanced;
    // 复查: 实时池的返回并不稳定, 有弹幕要被判定消失时, 再拉两次取并集, 仍然不在才算
    let merged = list;
    if (
      ctx.prevRoundAt &&
      store.realtimeWouldConfirm &&
      (await store.realtimeWouldConfirm(cid, (i - 1) * page, i * page, list, at)) > 0
    ) {
      const seen = new Map(list.map((d) => [d.id, d]));
      for (let k = 0; k < 2; k++) {
        const { records: extra, batch } = await client.segment(cid, i, ctx.signal, ctx.aid);
        const r = await store.ingest(cid, extra, Source.Realtime, at, batch);
        res.added += r.added;
        res.advanced += r.advanced;
        res.fetched += extra.length;
        for (const d of extra) if (!seen.has(d.id)) seen.set(d.id, d);
        res.rechecks++;
      }
      merged = [...seen.values()];
    }
    const m = await store.realtimeReconcile(cid, (i - 1) * page, i * page, merged, at, ctx.prevRoundAt);
    res.deleted += m.deleted;
    res.evicted += m.evicted;
    res.recovered += m.recovered;
  }
  res.segments = used;
  res.ms = Date.now() - t0;
  return { ...res, special };
}

/**
 * 自适应间隔: 有新发送的弹幕 / 有删除 -> 缩短 (更可能赶在刷盘前); 连续没变化 -> 拉长 (省请求, 降低风控).
 */
export function nextInterval(m: MonitorState, r: Pick<RoundResult, "fresh" | "deleted">): number {
  let next = m.interval;
  if (r.deleted > 0) next = m.minInterval;
  else if (r.fresh > 20) next = m.interval * 0.5;
  else if (r.fresh > 0) next = m.interval * 0.8;
  else next = m.interval * 1.4;
  return Math.round(Math.min(m.maxInterval, Math.max(m.minInterval, next)));
}
