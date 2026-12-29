import type { Danmaku, Source } from "../types.ts";
import type { CreatorPage, CreatorScope } from "../bili/creator.ts";

export interface IngestResult {
  added: number;
  advanced: number;
}

export type BiliBatchLocation =
  | { channel: "realtime"; segment: number }
  | { channel: "history"; date: string }
  | { channel: "bas"; url: string };

export type BiliBatch = BiliBatchLocation & { bytes: Uint8Array; signal?: AbortSignal };

export interface CreatorDanmakuStore extends DanmakuStore {
  ingestCreator(scope: CreatorScope, page: CreatorPage, seenAt: number, signal?: AbortSignal): Promise<void>;
}

export interface MissingResult {
  /** 本轮新消失的: ctime 比分段内现存最早的非保护弹幕还新 => 不可能是被挤出, 判定为删除/屏蔽 */
  deleted: number;
  /** 本轮新消失的: 比现存最早的还旧 => 可能是池满被挤出 */
  evicted: number;
  /** 之前消失, 这轮又出现了 */
  recovered: number;
}

/** 爬虫核心对存储的最小要求. 服务端用 SQLite 实现, 将来浏览器端可用 IndexedDB 实现. */
export interface DanmakuStore {
  ingest(
    cid: number,
    elems: Danmaku[],
    source: Source,
    seenAt: number,
    batch?: BiliBatch,
  ): Promise<IngestResult> | IngestResult;
  /** 本地最新一条弹幕的 ctime (补充爬取的左边界) */
  latestCtime(cid: number): Promise<number | null> | number | null;
  /**
   * 实时池对账: present 是本轮在 [from, to) 毫秒分段里看到的全部弹幕,
   * 上一轮 (prevRoundAt) 在这个分段里还在、本轮不见了的标记为消失.
   */
  realtimeReconcile(
    cid: number,
    fromMs: number,
    toMs: number,
    present: Danmaku[],
    roundAt: number,
    prevRoundAt: number | null,
  ): Promise<MissingResult> | MissingResult;
  /** 这一轮如果按 present 对账, 会有多少条被判定消失 (有的话先复查再对账) */
  realtimeWouldConfirm?(
    cid: number,
    fromMs: number,
    toMs: number,
    present: Danmaku[],
    roundAt: number,
  ): Promise<number> | number;
}
