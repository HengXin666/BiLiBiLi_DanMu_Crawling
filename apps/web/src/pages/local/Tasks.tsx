import { useMemo, useState } from "react";
import {
  Play,
  Pause,
  Radar,
  RadarIcon,
  Trash2,
  ListVideo,
  Plus,
  ShieldAlert,
  Network,
  Table2,
  Search,
} from "lucide-react";
import { TaskTree } from "../../components/TaskTree.tsx";
import { stageOf } from "../../lib/tree.ts";
import { Input } from "../../ui.ts";
import {
  DataTable,
  type ColumnDef,
  Button,
  Progress,
  ToggleGroup,
  ToggleGroupItem,
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
  ConfirmDialog,
  toast,
  Tooltip,
  TooltipTrigger,
  TooltipContent,
  cn,
} from "../../ui.ts";
import { useStore } from "../../lib/store.ts";
import { api } from "../../lib/api.ts";
import { go } from "../../lib/router.ts";
import { fmtAgo, fmtCompact, fmtNum } from "../../lib/format.ts";
import { taskStatus } from "../../lib/status.ts";
import type { TaskView } from "../../lib/types.ts";
import { Cover, Empty, StatusBadge } from "../../components/bits.tsx";

const FILTERS: [string, string, (t: TaskView) => boolean][] = [
  ["all", "全部", () => true],
  ["history", "历史爬取阶段", (t) => stageOf(t) === "history"],
  ["monitor", "实时监听阶段", (t) => stageOf(t) === "monitor"],
  ["done", "历史已完成", (t) => stageOf(t) === "done"],
  ["idle", "未开始", (t) => stageOf(t) === "idle"],
  ["issue", "需处理", (t) => stageOf(t) === "issue"],
];

async function batch(ids: string[], action: string, purge = false) {
  await api("/tasks/batch", { body: { ids, action, purge } });
}

export default function Tasks() {
  const tasks = useStore((s) => [...s.tasks.values()]);
  const groupsMap = useStore((s) => s.groups);
  const progress = useStore((s) => s.progress);
  const [view, setView] = useState<"tree" | "table">("tree");
  const [kw, setKw] = useState("");
  const [filter, setFilter] = useState("all");
  const [group, setGroup] = useState("all");
  const groups = useMemo(() => {
    const m = new Map<string, { title: string; n: number }>();
    for (const t of tasks)
      if (t.groupId) {
        const g = m.get(t.groupId) ?? {
          title: t.videoTitle && tasks.filter((x) => x.groupId === t.groupId).length === 1 ? t.videoTitle : "",
          n: 0,
        };
        g.n++;
        m.set(t.groupId, g);
      }
    return m;
  }, [tasks]);
  const rows = useMemo(() => {
    const f = FILTERS.find((x) => x[0] === filter)![2];
    const k = kw.trim().toLowerCase();
    return tasks.filter(
      (t) =>
        f(t) &&
        (group === "all" || t.groupId === group) &&
        (!k || `${t.title} ${t.videoTitle ?? ""} ${t.bvid ?? ""} ${t.cid}`.toLowerCase().includes(k)),
    );
  }, [tasks, filter, group, kw]);

  const columns: ColumnDef<TaskView>[] = useMemo(
    () => [
      {
        id: "title",
        header: "视频",
        accessorFn: (t) => `${t.title} ${t.videoTitle ?? ""} ${t.bvid ?? ""} ${t.cid}`,
        cell: ({ row: { original: t } }) => (
          <div className="flex min-w-[240px] items-center gap-3">
            <Cover src={t.cover} size="sm" />
            <div className="min-w-0">
              <div className="truncate font-medium">{t.title}</div>
              <div className="truncate text-[11px] text-muted-foreground">
                {t.bvid ?? ""}
                {t.page ? ` · P${t.page}` : ""} · cid {t.cid}
              </div>
            </div>
          </div>
        ),
      },
      { id: "status", header: "状态", cell: ({ row: { original: t } }) => <StatusBadge {...taskStatus(t)} /> },
      {
        id: "progress",
        header: "历史进度",
        accessorFn: (t) => t.ratio,
        cell: ({ row: { original: t } }) => (
          <div className="w-36">
            <Progress
              value={t.queued ? null : Math.round((t.history.completedOnce && !t.running ? 1 : t.ratio) * 100)}
              size="sm"
              tone={t.history.phase === "error" ? "destructive" : t.history.completedOnce ? "success" : "default"}
            />
            <div className="mt-1 text-[11px] text-muted-foreground tabular">
              {t.history.cursor
                ? `下一跳 ${t.history.cursor}`
                : t.history.completedOnce
                  ? `请求 ${t.history.requests} 次`
                  : (t.history.error?.message?.slice(0, 18) ?? "—")}
            </div>
          </div>
        ),
      },
      {
        id: "total",
        header: "弹幕",
        accessorFn: (t) => t.total,
        cell: ({ row: { original: t } }) => (
          <div className="text-right tabular">
            <div className="font-medium">{fmtNum(t.total)}</div>
            {t.biliCount ? (
              <div className="text-[11px] text-muted-foreground">B站显示 {fmtCompact(t.biliCount)}</div>
            ) : null}
          </div>
        ),
      },
      {
        id: "advanced",
        header: "神弹幕 / 抢救",
        accessorFn: (t) => t.deleted,
        cell: ({ row: { original: t } }) => (
          <div className="flex items-center justify-end gap-2 tabular text-sm">
            <span>{fmtNum(t.advanced)}</span>
            <span className={cn("flex items-center gap-0.5", t.deleted ? "text-destructive" : "text-muted-foreground")}>
              <ShieldAlert className="size-3" />
              {fmtNum(t.deleted)}
            </span>
          </div>
        ),
      },
      {
        id: "monitor",
        header: "监听",
        accessorFn: (t) => (t.monitor.enabled ? (t.monitor.nextRoundAt ?? 0) : -1),
        cell: ({ row: { original: t } }) =>
          t.monitor.enabled ? (
            <div className="text-[11px] tabular">
              <div>每 {Math.round(t.monitor.interval / 60)} 分钟</div>
              <div className="text-muted-foreground">下轮 {fmtAgo(t.monitor.nextRoundAt)}</div>
            </div>
          ) : (
            <span className="text-xs text-muted-foreground">关闭</span>
          ),
      },
      {
        id: "ops",
        header: "",
        enableSorting: false,
        cell: ({ row: { original: t } }) => (
          <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
            <Tooltip>
              <TooltipTrigger asChild>
                {t.running === "history" || t.queued ? (
                  <Button size="icon-sm" variant="ghost" onClick={() => batch([t.id], "pause")}>
                    <Pause className="size-4" />
                  </Button>
                ) : (
                  <Button size="icon-sm" variant="ghost" onClick={() => batch([t.id], "start")}>
                    <Play className="size-4" />
                  </Button>
                )}
              </TooltipTrigger>
              <TooltipContent>
                {t.running === "history" || t.queued ? "暂停" : t.history.completedOnce ? "补充爬取" : "开始/继续"}
              </TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  size="icon-sm"
                  variant={t.monitor.enabled ? "secondary" : "ghost"}
                  onClick={() => batch([t.id], t.monitor.enabled ? "monitor-off" : "monitor-on")}
                >
                  <Radar className={cn("size-4", t.monitor.enabled && "text-success")} />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{t.monitor.enabled ? "关闭实时监听" : "开启实时监听"}</TooltipContent>
            </Tooltip>
          </div>
        ),
      },
    ],
    [],
  );

  if (tasks.length === 0)
    return (
      <Empty
        icon={ListVideo}
        title="还没有任务"
        desc="粘贴视频、合集、收藏夹或番剧链接, 一次就能建一批任务."
        action={
          <Button onClick={() => dispatchEvent(new Event("bdc:new-task"))}>
            <Plus className="size-4" />
            新建任务
          </Button>
        }
      />
    );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <ToggleGroup
          type="single"
          value={view}
          onValueChange={(v) => v && setView(v as "tree" | "table")}
          variant="outline"
          size="sm"
        >
          <ToggleGroupItem value="tree" aria-label="树状">
            <Network className="size-3.5" />
            树状
          </ToggleGroupItem>
          <ToggleGroupItem value="table" aria-label="表格">
            <Table2 className="size-3.5" />
            表格
          </ToggleGroupItem>
        </ToggleGroup>
        <ToggleGroup type="single" value={filter} onValueChange={(v) => v && setFilter(v)} variant="outline" size="sm">
          {FILTERS.map(([k, l, f]) => (
            <ToggleGroupItem key={k} value={k}>
              {l}
              <span className="ml-1 text-muted-foreground tabular">{tasks.filter(f).length}</span>
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        {groups.size > 1 && (
          <Select value={group} onValueChange={setGroup}>
            <SelectTrigger size="sm" className="w-56">
              <SelectValue placeholder="全部分组" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部分组</SelectItem>
              {[...groups].map(([id, g]) => (
                <SelectItem key={id} value={id}>
                  {(tasks.find((t) => t.groupId === id)?.videoTitle ?? g.title) || "分组"} ({g.n})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        {view === "tree" && (
          <Input
            size="sm"
            value={kw}
            onChange={(e) => setKw(e.target.value)}
            placeholder="搜索标题 / BV / cid"
            className="w-56"
            leading={<Search className="size-3.5" />}
          />
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        流程: <b>历史爬取</b> (一次爬一个连贯区间) → <b>实时监听</b> (持续抓实时池).
        进入实时监听前会自动把历史补齐到现在; 进入监听后, 历史就不能再按区间补充了 (只能从头重爬).
      </p>
      {view === "tree" ? (
        <div className="rounded-2xl border p-2">
          <TaskTree
            tasks={rows}
            groups={groupsMap}
            progress={progress}
            defaultOpen={rows.length > 60 ? "groups" : "all"}
          />
        </div>
      ) : (
        <DataTable
          data={rows}
          columns={columns}
          getRowId={(t) => t.id}
          searchable
          searchPlaceholder="搜索标题 / BV / cid"
          pageSize={20}
          selectable
          density="compact"
          onRowClick={(t) => go(`tasks/${t.id}`)}
          empty={<div className="py-8 text-center text-sm text-muted-foreground">没有符合条件的任务</div>}
          bulkActions={(sel, clear) => {
            const ids = sel.map((t) => t.id);
            const run = (a: string) => async () => {
              const r: any = await api("/tasks/batch", { body: { ids, action: a } });
              r.note ? toast.warning(r.note) : toast.success(`已对 ${ids.length} 个任务执行`);
              clear();
            };
            return (
              <div className="flex flex-wrap gap-1.5">
                <Button size="sm" variant="outline" onClick={run("start")}>
                  <Play className="size-3.5" />
                  开始
                </Button>
                <Button size="sm" variant="outline" onClick={run("pause")}>
                  <Pause className="size-3.5" />
                  暂停
                </Button>
                <Button size="sm" variant="outline" onClick={run("monitor-on")}>
                  <RadarIcon className="size-3.5" />
                  开监听
                </Button>
                <Button size="sm" variant="outline" onClick={run("monitor-off")}>
                  关监听
                </Button>
                <ConfirmDialog
                  trigger={
                    <Button size="sm" variant="destructive">
                      <Trash2 className="size-3.5" />
                      删除
                    </Button>
                  }
                  title={`删除 ${ids.length} 个任务?`}
                  description="弹幕数据会一并删除 (同一 cid 还有其他任务时保留)."
                  tone="destructive"
                  confirmLabel="删除"
                  onConfirm={async () => {
                    await batch(ids, "delete", true);
                    clear();
                    toast.success("已删除");
                  }}
                />
              </div>
            );
          }}
        />
      )}
    </div>
  );
}
