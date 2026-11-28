import { ListVideo, Loader, Radar, MessagesSquare, Activity, UserRound, Pause, Play, Gauge, Rss } from "lucide-react";
import { api } from "../lib/api.ts";
import { store } from "../lib/store.ts";
import { Button, ConfirmDialog, toast, Popover, PopoverTrigger, PopoverContent, Progress, Badge } from "../ui.ts";
import { useEffect, useState } from "react";
import { useStore } from "../lib/store.ts";
import { fmtCompact } from "../lib/format.ts";
import { go } from "../lib/router.ts";
import { Tooltip, TooltipContent, TooltipTrigger, cn } from "../ui.ts";

/** 顶部常驻状态条 */
export function StatusStrip() {
  const s = useStore((x) => x.stats);
  const accounts = useStore((x) => x.accounts);
  const tick = useStore((x) => x.reqTicker.filter((r) => Date.now() - r.t < 60_000).length);
  const valid = accounts.filter((a) => a.status !== "invalid").length;
  const items = [
    {
      icon: ListVideo,
      label: "任务",
      value: `${s?.tasks ?? 0}`,
      tip: "全部任务 (分P)",
      to: "tasks",
      hide: "hidden xl:flex",
    },
    {
      icon: Loader,
      label: "历史",
      value: `${s?.historyRunning ?? 0}${s?.queued ? `+${s.queued}` : ""}`,
      tip: "正在爬历史 + 排队",
      to: "tasks",
      live: !!s?.historyRunning,
    },
    {
      icon: Radar,
      label: "监听",
      value: `${s?.monitoring ?? 0}`,
      tip: "实时监听中的分P",
      to: "monitor",
      live: !!s?.monitoring,
    },
    {
      icon: MessagesSquare,
      label: "弹幕",
      value: fmtCompact(s?.total ?? 0),
      tip: `已保存弹幕, 今天新入库 ${s?.addedToday ?? 0} 条`,
      to: "",
      hide: "hidden lg:flex",
    },
    {
      icon: Activity,
      label: "请求",
      value: `${tick}/分`,
      tip: `最近 1 分钟请求数, 启动以来共 ${s?.totalRequests ?? 0} 次`,
      to: "",
      hide: "hidden 2xl:flex",
    },
    {
      icon: Rss,
      label: "订阅",
      value: `${s?.subscriptions ?? 0}`,
      tip: "订阅的 UP 主 / 合集 / 收藏夹 (定期扫描新视频)",
      to: "subs",
      hide: "hidden xl:flex",
    },
  ] as {
    icon: typeof ListVideo;
    label: string;
    value: string;
    tip: string;
    to: string;
    live?: boolean;
    warn?: boolean;
    hide?: string;
  }[];
  const paused = s?.paused;
  return (
    <div className="flex min-w-0 items-center gap-1 overflow-hidden px-2">
      {paused ? (
        <Button
          size="sm"
          className="h-7 shrink-0 rounded-full bg-warning text-black hover:bg-warning/90"
          onClick={async () => {
            await api("/control/resume", { body: {} });
            toast.success("已恢复全部任务");
            void store.refreshStats();
          }}
        >
          <Play className="size-3.5" />
          已全部暂停 · 恢复
        </Button>
      ) : (
        <ConfirmDialog
          trigger={
            <Button size="sm" variant="outline" className="h-7 shrink-0 rounded-full">
              <Pause className="size-3.5" />
              全部暂停
            </Button>
          }
          title="暂停全部任务?"
          description="正在爬的历史会停在当前进度, 实时监听和订阅扫描冻结. 之后点「恢复」会按原样继续 (到期的监听会在 10 分钟内打散执行)."
          confirmLabel="全部暂停"
          onConfirm={async () => {
            await api("/control/pause", { body: {} });
            toast.success("已暂停全部任务");
            void store.refreshStats();
          }}
        />
      )}
      {items.map((it) => (
        <Tooltip key={it.label}>
          <TooltipTrigger asChild>
            <button
              type="button"
              onClick={() => go(it.to)}
              className={cn(
                "flex shrink-0 items-center gap-1.5 rounded-full border bg-background/60 px-2.5 py-1 text-xs transition-colors hover:bg-muted",
                it.warn && "border-warning/50 text-warning",
                it.hide,
              )}
            >
              <it.icon className={cn("size-3.5 text-muted-foreground", it.live && "text-success")} />
              <span className="hidden text-muted-foreground 2xl:inline">{it.label}</span>
              <span className="font-medium tabular">{it.value}</span>
              {it.live && <span className="size-1.5 animate-pulse rounded-full bg-success" />}
            </button>
          </TooltipTrigger>
          <TooltipContent>{it.tip}</TooltipContent>
        </Tooltip>
      ))}
      <LoadPopover
        warn={(s?.loadFactor ?? 1) > 1 || valid === 0}
        label={`${valid}/${accounts.length} 账号 · ${s?.projectedPerHour ?? 0}/${s?.requestBudget ?? 0}`}
      />
    </div>
  );
}

interface Load {
  accounts: {
    id: string | null;
    name: string;
    status: string;
    m1: number;
    m60: number;
    fail60: number;
    cap: number;
    cooling: number | null;
  }[];
  projectedPerHour: number;
  requestBudget: number;
  loadFactor: number;
  subsPerHour: number;
  historyRunning: number;
}

/** 负载下拉: 每个账号最近 1 / 60 分钟的请求, 理论上限, 冷却; 以及监听 + 订阅的预计量与预算 */
function LoadPopover({ label, warn }: { label: string; warn: boolean }) {
  const [open, setOpen] = useState(false);
  const [d, setD] = useState<Load | null>(null);
  useEffect(() => {
    if (!open) return;
    const f = () =>
      api<Load>("/stats/load")
        .then(setD)
        .catch(() => {});
    f();
    const h = setInterval(f, 3000);
    return () => clearInterval(h);
  }, [open]);
  const pct = d ? Math.round((d.projectedPerHour / Math.max(1, d.requestBudget)) * 100) : 0;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            "flex shrink-0 items-center gap-1.5 rounded-full border bg-background/60 px-2.5 py-1 text-xs transition-colors hover:bg-muted",
            warn && "border-warning/50 text-warning",
          )}
        >
          <Gauge className="size-3.5 text-muted-foreground" />
          <UserRound className="hidden size-3.5 text-muted-foreground sm:block" />
          <span className="font-medium tabular">{label}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[26rem] p-0">
        <div className="border-b p-3">
          <div className="mb-1 flex items-center justify-between text-sm font-medium">
            <span>监听 + 订阅 预计负载</span>
            <span className="tabular">
              {d?.projectedPerHour ?? "–"} / {d?.requestBudget ?? "–"} 次/时
            </span>
          </div>
          <Progress value={Math.min(100, pct)} tone={pct > 100 ? "destructive" : pct > 80 ? "warning" : "success"} />
          <div className="mt-1.5 text-[11px] text-muted-foreground">
            其中订阅扫描约 {d?.subsPerHour ?? 0} 次/时; 历史爬取不计入预算, 由每个账号的限速控制 (正在爬{" "}
            {d?.historyRunning ?? 0} 个).
            {d && d.loadFactor > 1 && (
              <span className="text-warning"> 已超预算, 监听间隔统一放大 {d.loadFactor} 倍.</span>
            )}
          </div>
        </div>
        <div className="max-h-72 divide-y overflow-auto">
          {(d?.accounts ?? []).map((a) => (
            <div key={a.id ?? "anon"} className="space-y-1 px-3 py-2">
              <div className="flex items-center gap-2 text-sm">
                <span className="min-w-0 flex-1 truncate">{a.name}</span>
                {a.cooling ? (
                  <Badge variant="outline" dot="warning">
                    冷却中
                  </Badge>
                ) : a.status === "invalid" ? (
                  <Badge variant="outline" dot="destructive">
                    已失效
                  </Badge>
                ) : a.m1 > 0 ? (
                  <Badge variant="outline" dot="success" live>
                    请求中
                  </Badge>
                ) : (
                  <Badge variant="outline">空闲</Badge>
                )}
              </div>
              <div className="flex items-center gap-2">
                <Progress size="sm" value={Math.min(100, (a.m60 / a.cap) * 100)} className="flex-1" />
                <span className="w-40 text-right text-[11px] text-muted-foreground tabular">
                  近 1 时 {a.m60} / 上限 {a.cap} · 1 分 {a.m1}
                  {a.fail60 ? ` · 失败 ${a.fail60}` : ""}
                </span>
              </div>
            </div>
          ))}
          {!d && <div className="p-4 text-center text-xs text-muted-foreground">加载中…</div>}
        </div>
        <div className="flex justify-end gap-2 border-t p-2">
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setOpen(false);
              go("accounts");
            }}
          >
            账号
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setOpen(false);
              go("settings");
            }}
          >
            调整预算
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
