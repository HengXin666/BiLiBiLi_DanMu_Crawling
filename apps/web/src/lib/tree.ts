import type { Group, TaskView } from "./types.ts";

export interface VideoNode {
  key: string;
  bvid: string | null;
  title: string;
  cover: string | null;
  tasks: TaskView[];
}
export interface GroupNode {
  id: string;
  title: string;
  kind: string | null;
  cover: string | null;
  videos: VideoNode[];
  tasks: TaskView[];
}

export interface Agg {
  total: number;
  deleted: number;
  advanced: number;
  ratio: number;
  running: number;
  monitoring: number;
  errors: number;
  count: number;
}

export function aggregate(ts: TaskView[]): Agg {
  const a: Agg = {
    total: 0,
    deleted: 0,
    advanced: 0,
    ratio: 0,
    running: 0,
    monitoring: 0,
    errors: 0,
    count: ts.length,
  };
  for (const t of ts) {
    a.total += t.total;
    a.deleted += t.deleted;
    a.advanced += t.advanced;
    a.ratio += t.history.completedOnce && !t.running ? 1 : t.ratio;
    if (t.running || t.queued) a.running++;
    if (t.monitor.enabled) a.monitoring++;
    if (t.history.phase === "error" || t.monitor.error) a.errors++;
  }
  a.ratio = ts.length ? a.ratio / ts.length : 0;
  return a;
}

/** 分组 (收藏夹/合集/番剧/单视频) → 稿件 (多P 聚合) → 分P 任务 */
export function buildTree(tasks: TaskView[], groups: Map<string, Group>): GroupNode[] {
  const byGroup = new Map<string, TaskView[]>();
  for (const t of tasks) {
    const k = t.groupId ?? "_";
    byGroup.set(k, [...(byGroup.get(k) ?? []), t]);
  }
  const out: GroupNode[] = [];
  for (const [gid, ts] of byGroup) {
    const g = groups.get(gid);
    ts.sort(
      (a, b) =>
        (a.bvid ?? "").localeCompare(b.bvid ?? "") ||
        (a.page ?? 0) - (b.page ?? 0) ||
        a.title.localeCompare(b.title, "zh"),
    );
    const vids = new Map<string, VideoNode>();
    for (const t of ts) {
      const key = t.bvid ?? `cid:${t.cid}`;
      const v = vids.get(key) ?? { key, bvid: t.bvid, title: t.videoTitle ?? t.title, cover: t.cover, tasks: [] };
      v.tasks.push(t);
      vids.set(key, v);
    }
    out.push({
      id: gid,
      title: g?.title ?? ts[0].videoTitle ?? "未分组",
      kind: g?.kind ?? null,
      cover: g?.cover ?? ts[0].cover,
      videos: [...vids.values()],
      tasks: ts,
    });
  }
  return out.sort(
    (a, b) => Math.max(...b.tasks.map((t) => t.createdAt)) - Math.max(...a.tasks.map((t) => t.createdAt)),
  );
}

/** 任务所处阶段: 历史 / 监听 / 需处理 / 已完成 */
export function stageOf(t: TaskView): "history" | "monitor" | "issue" | "done" | "idle" {
  if (t.history.phase === "error" || t.monitor.error) return "issue";
  if (
    t.monitor.enabled &&
    (t.monitor.rounds > 0 || t.history.completedOnce || t.history.phase === "idle") &&
    t.running !== "history" &&
    !t.queued
  )
    return "monitor";
  if (
    t.running === "history" ||
    t.queued ||
    t.history.phase === "paused" ||
    (t.history.cursor && !t.history.completedOnce)
  )
    return "history";
  if (t.history.completedOnce) return "done";
  return "idle";
}
