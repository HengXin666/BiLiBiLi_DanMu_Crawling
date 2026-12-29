import { BiliError } from "./errors.ts";

export interface CreatorScope {
  aid: number;
  cid: number;
  accountId: string;
}

export interface CreatorRecord extends Record<string, unknown> {
  id: string;
  msg: string;
  progress: number;
}

export interface CreatorPage {
  page: number;
  total?: number;
  records: CreatorRecord[];
}

export type CreatorPermission =
  | "authorized"
  | "unconfirmed"
  | "unauthorized"
  | "unauthenticated"
  | "rate_limited"
  | "error";

export type CreatorProbe =
  | { status: "authorized"; firstPage: CreatorPage; pages: () => AsyncGenerator<CreatorPage> }
  | { status: "unconfirmed"; firstPage: CreatorPage }
  | { status: Exclude<CreatorPermission, "authorized" | "unconfirmed"> };

export const CREATOR_PAGE_SIZE = 50;
const MAX_PAGES = 200;

export function parseCreatorJson(text: string): unknown {
  const revive = (_key: string, value: unknown, context?: { source?: string }) => {
    if (typeof value === "number" && Number.isInteger(value) && !Number.isSafeInteger(value)) {
      if (context?.source && /^-?\d+$/.test(context.source)) return context.source;
      throw new BiliError("api", "创作中心响应包含无法无损读取的整数");
    }
    return value;
  };
  return JSON.parse(text, revive);
}

export function creatorPage(data: unknown, page: number): CreatorPage {
  const body = data as { result?: unknown; page?: { total?: unknown } } | null;
  if (!Array.isArray(body?.result)) throw new BiliError("api", "创作中心分页响应格式无效");
  const records = body.result.map((value: unknown): CreatorRecord => {
    const row = value as Record<string, unknown> | null;
    const id = typeof row?.id === "number" && Number.isSafeInteger(row.id) ? String(row.id) : row?.id;
    if (
      !row ||
      typeof id !== "string" ||
      !/^[1-9]\d*$/.test(id) ||
      typeof row.msg !== "string" ||
      typeof row.progress !== "number" ||
      !Number.isInteger(row.progress) ||
      row.progress < 0 ||
      row.progress > 0xffffffff
    )
      throw new BiliError("api", "创作中心弹幕记录格式无效");
    return { ...row, id, msg: row.msg, progress: row.progress };
  });
  const total = body.page?.total;
  return {
    page,
    records,
    ...(typeof total === "number" && Number.isSafeInteger(total) && total >= 0 ? { total } : {}),
  };
}

export async function* creatorPages(first: CreatorPage, fetchPage: (page: number) => Promise<CreatorPage>) {
  yield first;
  if (first.records.length < CREATOR_PAGE_SIZE) return;
  let last =
    first.total && first.total >= first.records.length
      ? Math.min(MAX_PAGES, Math.ceil(first.total / CREATOR_PAGE_SIZE))
      : MAX_PAGES;
  for (let start = 2; start <= last; start += 2) {
    const batch = [fetchPage(start)];
    if (start + 1 <= last) batch.push(fetchPage(start + 1));
    for (const result of await Promise.allSettled(batch)) {
      if (result.status === "rejected") throw result.reason;
      const page = result.value;
      yield page;
      if (page.records.length < CREATOR_PAGE_SIZE || page.page >= last) return;
      if (page.total && page.total >= (page.page - 1) * CREATOR_PAGE_SIZE + page.records.length) {
        last = Math.min(last, Math.ceil(page.total / CREATOR_PAGE_SIZE));
        if (page.page >= last) return;
      }
    }
  }
}

export function creatorFailure(error: unknown): Exclude<CreatorPermission, "authorized" | "unconfirmed"> {
  if (error instanceof BiliError) {
    if (error.kind === "auth") return "unauthenticated";
    if (error.kind === "forbidden") return "unauthorized";
    if (error.kind === "rate") return "rate_limited";
  }
  return "error";
}
