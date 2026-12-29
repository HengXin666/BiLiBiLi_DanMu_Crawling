import { runCreator, type CreatorResult, type CreatorScope } from "@bdc/core";
import type { Engine, TaskRow } from "./index.ts";

export interface CreatorTaskState extends CreatorResult, CreatorScope {
  checkedAt: number;
}

export function creatorView(row: TaskRow) {
  const state = row.creator ? (JSON.parse(row.creator) as CreatorTaskState) : null;
  return state?.aid === row.aid && state.cid === row.cid ? state : null;
}

export async function checkCreator(e: Engine, id: string, accountId: string, crawl: boolean, signal?: AbortSignal) {
  const task = e.row(id);
  if (!task) return { error: "任务不存在", status: 404 } as const;
  if (!task.aid) return { error: "请先关联视频 AV 号", status: 409 } as const;
  const account = e.loadAccounts().find((a) => a.id === accountId);
  if (!account) return { error: "账号不存在", status: 404 } as const;
  if (e.creatorRunning.has(id)) return { error: "正在检查或获取创作中心弹幕", status: 409 } as const;

  const abort = new AbortController();
  const requestSignal = signal ? AbortSignal.any([signal, abort.signal]) : abort.signal;
  e.creatorRunning.set(id, abort);
  const scope = { aid: task.aid, cid: task.cid, accountId };
  const save = (result: CreatorResult) => {
    const state: CreatorTaskState = { ...scope, ...result, checkedAt: Date.now() };
    e.db
      .prepare("UPDATE tasks SET creator=? WHERE id=? AND aid=? AND cid=?")
      .run(JSON.stringify(state), id, scope.aid, scope.cid);
    e.emitTask(id);
    return state;
  };
  try {
    const result = await runCreator({
      client: e.client,
      store: e.store,
      scope,
      cookie: account.cookie,
      crawl,
      signal: requestSignal,
      onProbe: (permission) => save({ permission, pages: 0, fetched: 0 }),
    });
    return { creator: save(result) };
  } catch (error) {
    if (requestSignal.aborted) return { error: "已取消", status: 409 } as const;
    throw error;
  } finally {
    e.creatorRunning.delete(id);
  }
}
