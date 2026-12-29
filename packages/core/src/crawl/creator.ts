import type { BiliClient } from "../bili/client.ts";
import { creatorFailure, type CreatorPermission, type CreatorScope } from "../bili/creator.ts";
import type { CreatorDanmakuStore } from "../data/store.ts";
import { nowSec } from "../time.ts";

export interface CreatorResult {
  permission: CreatorPermission;
  pages: number;
  fetched: number;
  crawlError?: ReturnType<typeof creatorFailure>;
}

export async function runCreator(ctx: {
  client: BiliClient;
  store: Pick<CreatorDanmakuStore, "ingestCreator">;
  scope: CreatorScope;
  cookie: string;
  crawl: boolean;
  signal?: AbortSignal;
  onProbe?: (permission: CreatorPermission) => void;
}): Promise<CreatorResult> {
  const { client, store, scope, cookie, crawl, signal } = ctx;
  const probe = await client.probeCreator(scope, cookie, signal);
  ctx.onProbe?.(probe.status);
  const result: CreatorResult = { permission: probe.status, pages: 0, fetched: 0 };
  if (!crawl || probe.status !== "authorized") return result;
  const at = nowSec();
  try {
    for await (const page of probe.pages()) {
      signal?.throwIfAborted();
      if (page.records.length) await store.ingestCreator(scope, page, at, signal);
      result.pages++;
      result.fetched += page.records.length;
    }
  } catch (error) {
    signal?.throwIfAborted();
    result.crawlError = creatorFailure(error);
  }
  return result;
}
