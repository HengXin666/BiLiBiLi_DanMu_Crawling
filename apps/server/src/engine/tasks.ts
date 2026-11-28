import { randomUUID } from "node:crypto";
import { defaultHistoryState, defaultMonitorState, spread, type MonitorState, type VideoItem } from "@bdc/core";
import { tx } from "../store/db.ts";
import { hub } from "../events.ts";

import type { Engine } from "./index.ts";

export function createTasks(
  e: Engine,
  input: {
    title: string;
    kind?: string;
    sourceUrl?: string;
    cover?: string;
    items: VideoItem[];
    groupId?: string;
    range?: [number, number];
    history?: boolean;
    monitor?: boolean;
    monitorInterval?: number;
  },
): string[] {
  const gid = input.groupId ?? randomUUID();
  const now = Date.now();
  const ids: string[] = [];
  tx(e.db, () => {
    if (!input.groupId)
      e.db
        .prepare("INSERT INTO groups(id,title,kind,source_url,cover,created_at) VALUES(?,?,?,?,?,?)")
        .run(gid, input.title, input.kind ?? null, input.sourceUrl ?? null, input.cover ?? null, now);
    const base = input.groupId
      ? ((e.db.prepare("SELECT MAX(sort) AS m FROM tasks WHERE group_id=?").get(gid) as any)?.m ?? 0) + 1
      : 0;
    const ins = e.db
      .prepare(`INSERT INTO tasks(id,group_id,cid,aid,bvid,page,ep_id,title,video_title,cover,duration,pubdate,history,monitor,sort,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    input.items.forEach((it, j) => {
      const i = base + j;
      const id = randomUUID();
      const m: MonitorState = {
        ...defaultMonitorState(input.monitorInterval ?? e.settings.monitorInterval),
        enabled: !!input.monitor,
        minInterval: e.settings.monitorMin,
        maxInterval: e.settings.monitorMax,
      };
      ins.run(
        id,
        gid,
        it.cid,
        it.aid ?? null,
        it.bvid ?? null,
        it.page ?? null,
        it.epId ?? null,
        it.title,
        it.videoTitle ?? null,
        it.cover ?? null,
        it.duration ?? null,
        it.pubdate ?? null,
        JSON.stringify(defaultHistoryState(input.range ?? [0, 0])),
        JSON.stringify(m),
        i,
        now,
        now,
      );
      ids.push(id);
    });
  });
  for (const id of ids) {
    if (input.history !== false) e.startHistory(id);
    else if (input.monitor) e.scheduleMonitor(id, 2 + spread(id, 60));
    e.emitTask(id);
  }
  return ids;
}

export function deleteTasks(e: Engine, ids: string[], purgeData: boolean) {
  for (const id of ids) {
    e.pauseHistory(id);
    e.setMonitor(id, false);
    const r = e.row(id);
    if (!r) continue;
    e.db.prepare("DELETE FROM tasks WHERE id=?").run(id);
    e.db.prepare("DELETE FROM steps WHERE task_id=?").run(id);
    e.db.prepare("DELETE FROM rounds WHERE task_id=?").run(id);
    e.db.prepare("DELETE FROM logs WHERE task_id=?").run(id);
    const left = (e.db.prepare("SELECT COUNT(*) AS n FROM tasks WHERE cid=?").get(r.cid) as any).n;
    if (purgeData && left === 0) {
      e.db.prepare("DELETE FROM danmaku WHERE cid=?").run(r.cid);
      e.db.prepare("DELETE FROM cids WHERE cid=?").run(r.cid);
    }
    hub.emitEvent({ type: "task-removed", id });
  }
  e.db.exec("DELETE FROM groups WHERE id NOT IN (SELECT DISTINCT group_id FROM tasks WHERE group_id IS NOT NULL)");
}
