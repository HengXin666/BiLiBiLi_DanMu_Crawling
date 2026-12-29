import type { BiliClient } from "../bili/client.ts";
import { BiliError, toBiliError } from "../bili/errors.ts";
import type { DanmakuStore } from "../data/store.ts";
import { addDays, BILI_EPOCH, bjDate, bjDayStart, nowSec } from "../time.ts";
import { isProtected, Source, type HistoryState } from "../types.ts";

export interface HistoryProgress {
  state: HistoryState;
  /** 这一步请求的日期 */
  date?: string;
  fetched?: number;
  added?: number;
  advanced?: number;
  /** 0..1, 估算 */
  ratio: number;
  biliCount?: number;
}

export interface HistoryContext {
  client: BiliClient;
  store: DanmakuStore;
  cid: number;
  aid?: number;
  /** 视频发布时间 (unix 秒), 用于更准确的进度估算与提前结束 */
  pubdate?: number;
  state: HistoryState;
  signal?: AbortSignal;
  log?: (level: "info" | "warn" | "error", msg: string) => void;
  onProgress?: (p: HistoryProgress) => void | Promise<void>;
  /** 每步结束后持久化状态 */
  save?: (s: HistoryState) => void | Promise<void>;
  /** 拉 BAS 专包 (默认 true) */
  includeSpecial?: boolean;
}

/**
 * 后向爬取历史弹幕 (#14): 请求某天的弹幕池快照, 以快照中非保护弹幕的最早日期作为下一跳,
 * 仍是同一天则退一天, 直到快照为空或越过左边界.
 */
export async function runHistory(ctx: HistoryContext): Promise<HistoryState> {
  const { client, store, cid } = ctx;
  const s: HistoryState = { ...ctx.state, error: undefined };
  const log = ctx.log ?? (() => {});
  const now = nowSec();

  // ---- 初始化游标 ----
  if (!s.cursor) {
    if (s.completedOnce) {
      // 补充爬取: [本地最新弹幕的前一天, 现在]
      const latest = await store.latestCtime(cid);
      const L = latest ? latest - 86400 : 0;
      s.range = [L, 0];
      log("info", `补充爬取: ${latest ? bjDate(L) : "本地无数据"} → 今天`);
    }
    s.cursor = bjDate(s.range[1] || now);
    s.requests = 0;
  }
  const R = s.range[1] || now;
  const Lraw = s.range[0] || 0;
  // 左边界只用用户给的 L (不拿发布日截断: 定时发布/搬运视频会有早于发布日的弹幕, 而空快照本身就会结束)
  const floor = Math.max(Lraw, BILI_EPOCH);
  // 进度估算用发布日更准
  const span = Math.max(86400, R - Math.max(floor, ctx.pubdate ? ctx.pubdate - 86400 : 0));
  const ratioOf = (cursor: string) => Math.min(1, Math.max(0, (R - bjDayStart(cursor)) / span));

  s.phase = "bas";
  s.lastRunAt = now;
  await ctx.save?.(s);

  try {
    // ---- BAS / 代码弹幕专包 ----
    let biliCount: number | undefined;
    if (ctx.includeSpecial !== false) {
      const view = await client.webView(cid, ctx.signal, ctx.aid);
      biliCount = view.count;
      let fetched = 0,
        added = 0,
        advanced = 0;
      for (const url of view.specialDms) {
        const { records: list, batch } = await client.special(url, ctx.signal);
        const r = await store.ingest(cid, list, Source.Bas, nowSec(), batch);
        fetched += list.length;
        added += r.added;
        advanced += r.advanced;
      }
      log(
        "info",
        view.specialDms.length
          ? `BAS/代码弹幕专包 ${view.specialDms.length} 个, 获取 ${fetched} 条, 新增 ${added}`
          : "没有 BAS/代码弹幕专包",
      );
      await ctx.onProgress?.({ state: s, fetched, added, advanced, ratio: ratioOf(s.cursor!), biliCount });
    }

    // ---- 历史弹幕 ----
    s.phase = "history";
    await ctx.save?.(s);
    for (;;) {
      if (ctx.signal?.aborted) throw new BiliError("aborted", "已暂停");
      const date: string = s.cursor!;
      const { records: list, batch } = await client.history(cid, date, ctx.signal);
      s.requests++;
      const r = await store.ingest(cid, list, Source.History, nowSec(), batch);
      if (list.length === 0) {
        log("info", `${date} 弹幕池为空, 历史弹幕已到尽头`);
        break;
      }

      let earliest = Infinity;
      for (const d of list) if (!isProtected(d) && d.ctime < earliest) earliest = d.ctime;
      let next: string = Number.isFinite(earliest) ? bjDate(earliest) : addDays(date, -1);
      // 快照最早的弹幕仍在当天: 池子被当天的弹幕塞满了, 只能退一天 (当天被挤掉的历史接口拿不到)
      if (next >= date) next = addDays(date, -1);
      s.cursor = next;

      const ratio = ratioOf(next);
      log(
        "info",
        `${date} 快照 ${list.length} 条, 新增 ${r.added}${r.advanced ? ` (神弹幕 +${r.advanced})` : ""}, 下一跳 ${next}`,
      );
      await ctx.onProgress?.({
        state: s,
        date,
        fetched: list.length,
        added: r.added,
        advanced: r.advanced,
        ratio,
        biliCount,
      });
      await ctx.save?.(s);

      // 下一跳那天整天都早于下界: 结束
      if (bjDayStart(next) + 86399 < floor) {
        log("info", `已到达左边界 ${bjDate(floor)}`);
        break;
      }
    }
    s.phase = "done";
    s.cursor = null;
    s.completedOnce = true;
    await ctx.save?.(s);
    await ctx.onProgress?.({ state: s, ratio: 1 });
    log("info", `历史弹幕爬取完成, 本轮共请求 ${s.requests} 个日期`);
    return s;
  } catch (e) {
    const err = toBiliError(e);
    if (err.kind === "aborted") {
      s.phase = "paused";
      log("warn", `已暂停, 下次从 ${s.cursor} 继续`);
    } else {
      s.phase = "error";
      s.error = { kind: err.kind, message: err.message };
      log("error", `出错: ${err.message}`);
    }
    await ctx.save?.(s);
    await ctx.onProgress?.({ state: s, ratio: ratioOf(s.cursor ?? bjDate(R)) });
    return s;
  }
}
