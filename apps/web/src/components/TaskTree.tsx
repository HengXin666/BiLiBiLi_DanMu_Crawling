import { useMemo } from "react";
import { FolderHeart, Film, Library, Tv, Layers, GraduationCap, Hash, Link2, FolderInput, Radar, ShieldAlert } from "lucide-react";
import { Tree, type TreeNode, Progress, cn } from "../ui.ts";
import { aggregate, buildTree, type Agg } from "../lib/tree.ts";
import { taskStatus } from "../lib/status.ts";
import { fmtCompact, fmtNum } from "../lib/format.ts";
import { go } from "../lib/router.ts";
import type { Group, TaskView } from "../lib/types.ts";
import { StatusBadge } from "./bits.tsx";

const KIND_ICON: Record<string, React.ComponentType<{ className?: string }>> = {
  favorite: FolderHeart, video: Film, season: Library, series: Layers, bangumi: Tv, cheese: GraduationCap, cid: Hash, batch: Link2, legacy: FolderInput,
};

function AggCells({ a, live }: { a: Agg; live?: { label: string; ratio: number } }) {
  return (
    <div className="flex shrink-0 items-center gap-3 text-[11px] text-muted-foreground tabular">
      {a.monitoring > 0 && <span className="flex items-center gap-0.5 text-success"><Radar className="size-3" />{a.monitoring}</span>}
      {a.deleted > 0 && <span className="flex items-center gap-0.5 text-destructive"><ShieldAlert className="size-3" />{fmtNum(a.deleted)}</span>}
      <div className="hidden w-28 sm:block">
        <Progress value={Math.round((live ? live.ratio : a.ratio) * 100)} size="sm" tone={a.errors ? "destructive" : a.ratio >= 1 ? "success" : "default"} />
      </div>
      <span className="w-14 text-right font-medium text-foreground">{fmtCompact(a.total)}</span>
    </div>
  );
}

/** 分组 → 稿件 (多P聚合) → 分P 的树, 每层都带聚合进度与弹幕数 */
export function TaskTree({ tasks, groups, progress, defaultOpen = "groups", className }: {
  tasks: TaskView[]; groups: Map<string, Group>; progress?: Map<string, { label: string; ratio: number }>; defaultOpen?: "none" | "groups" | "all"; className?: string;
}) {
  const tree = useMemo(() => buildTree(tasks, groups), [tasks, groups]);
  const nodes: TreeNode<TaskView | null>[] = useMemo(() => tree.map((g) => {
    const GI = KIND_ICON[g.kind ?? ""] ?? Film;
    const taskNode = (t: TaskView, label?: string): TreeNode<TaskView | null> => {
      const st = taskStatus(t);
      return {
        id: `t:${t.id}`, label: label ?? t.title, textValue: t.title, data: t,
        trailing: (
          <div className="flex items-center gap-3">
            <StatusBadge {...st} />
            <AggCells a={aggregate([t])} live={t.running === "round" ? progress?.get(t.id) : undefined} />
          </div>
        ),
      };
    };
    const single = g.videos.length === 1 && g.videos[0].tasks.length === 1;
    if (single) return { ...taskNode(g.videos[0].tasks[0], g.videos[0].tasks[0].videoTitle ?? g.title), icon: <GI className="size-4" /> };
    return {
      id: `g:${g.id}`, label: g.title, textValue: g.title, icon: <GI className="size-4" />, data: null,
      trailing: <div className="flex items-center gap-3"><span className="text-[11px] text-muted-foreground">{g.tasks.length} 个分P</span><AggCells a={aggregate(g.tasks)} /></div>,
      children: g.videos.map((v) => v.tasks.length === 1 ? taskNode(v.tasks[0], v.tasks[0].page && v.tasks[0].page > 1 ? v.tasks[0].title : v.title) : {
        id: `v:${g.id}:${v.key}`, label: v.title, textValue: v.title, icon: <Film className="size-3.5" />, data: null,
        trailing: <div className="flex items-center gap-3"><span className="text-[11px] text-muted-foreground">{v.tasks.length}P</span><AggCells a={aggregate(v.tasks)} /></div>,
        children: v.tasks.map((t) => taskNode(t)),
      }),
    };
  }), [tree, progress]);
  const expanded = useMemo(() => {
    if (defaultOpen === "none") return [];
    const ids: string[] = [];
    for (const n of nodes) if (n.children) { ids.push(n.id); if (defaultOpen === "all") for (const c of n.children) if (c.children) ids.push(c.id); }
    return ids;
  }, [nodes, defaultOpen]);
  return (
    <Tree
      nodes={nodes}
      defaultExpanded={expanded}
      selectionMode="none"
      lines
      size="sm"
      className={cn("rounded-xl", className)}
      onAction={(n) => n.data && go(`tasks/${(n.data as TaskView).id}`)}
      renderLabel={(n) => (
        <span className="min-w-0 truncate" onDoubleClick={() => n.data && go(`tasks/${(n.data as TaskView).id}`)}
          onClick={(e) => { if (n.data) { e.stopPropagation(); go(`tasks/${(n.data as TaskView).id}`); } }}>
          {n.label}
        </span>
      )}
      empty={<div className="py-8 text-center text-sm text-muted-foreground">没有任务</div>}
      aria-label="任务树"
    />
  );
}
