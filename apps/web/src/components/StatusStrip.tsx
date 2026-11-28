import { ListVideo, Loader, Radar, MessagesSquare, Activity, UserRound, Pause, Play, Gauge, Rss } from "lucide-react";
import { api } from "../lib/api.ts";
import { store } from "../lib/store.ts";
import { Button, ConfirmDialog, toast } from "../ui.ts";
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
    { icon: ListVideo, label: "任务", value: `${s?.tasks ?? 0}`, tip: "全部任务 (分P)", to: "tasks" },
    { icon: Loader, label: "历史", value: `${s?.historyRunning ?? 0}${s?.queued ? `+${s.queued}` : ""}`, tip: "正在爬历史 + 排队", to: "tasks", live: !!s?.historyRunning },
    { icon: Radar, label: "监听", value: `${s?.monitoring ?? 0}`, tip: "实时监听中的分P", to: "monitor", live: !!s?.monitoring },
    { icon: MessagesSquare, label: "弹幕", value: fmtCompact(s?.total ?? 0), tip: `已保存弹幕, 今天新入库 ${s?.addedToday ?? 0} 条`, to: "" },
    { icon: Activity, label: "请求", value: `${tick}/分`, tip: `最近 1 分钟请求数, 启动以来共 ${s?.totalRequests ?? 0} 次`, to: "" },
    { icon: Rss, label: "订阅", value: `${s?.subscriptions ?? 0}`, tip: "订阅的 UP 主 / 合集 / 收藏夹 (定期扫描新视频)", to: "subs" },
    { icon: Gauge, label: "负载", value: `${s?.projectedPerHour ?? 0}/${s?.requestBudget ?? 0}`, tip: `预计每小时请求数 / 预算${(s?.loadFactor ?? 1) > 1 ? `, 已把间隔统一放大 ${s?.loadFactor} 倍` : ""}`, to: "monitor", warn: (s?.loadFactor ?? 1) > 1 },
    { icon: UserRound, label: "账号", value: `${valid}/${accounts.length}`, tip: "可用账号 / 全部", to: "accounts", warn: valid === 0 },
  ];
  const paused = s?.paused;
  return (
    <div className="flex items-center gap-1 overflow-x-auto px-2 [scrollbar-width:none]">
      {paused ? (
        <Button size="sm" className="h-7 shrink-0 rounded-full bg-warning text-black hover:bg-warning/90" onClick={async () => { await api("/control/resume", { body: {} }); toast.success("已恢复全部任务"); void store.refreshStats(); }}>
          <Play className="size-3.5" />已全部暂停 · 恢复
        </Button>
      ) : (
        <ConfirmDialog
          trigger={<Button size="sm" variant="outline" className="h-7 shrink-0 rounded-full"><Pause className="size-3.5" />全部暂停</Button>}
          title="暂停全部任务?" description="正在爬的历史会停在当前进度, 实时监听和订阅扫描冻结. 之后点「恢复」会按原样继续 (到期的监听会在 10 分钟内打散执行)."
          confirmLabel="全部暂停" onConfirm={async () => { await api("/control/pause", { body: {} }); toast.success("已暂停全部任务"); void store.refreshStats(); }}
        />
      )}
      {items.map((it) => (
        <Tooltip key={it.label}>
          <TooltipTrigger asChild>
            <button type="button" onClick={() => go(it.to)}
              className={cn("flex shrink-0 items-center gap-1.5 rounded-full border bg-background/60 px-2.5 py-1 text-xs transition-colors hover:bg-muted", it.warn && "border-warning/50 text-warning")}>
              <it.icon className={cn("size-3.5 text-muted-foreground", it.live && "text-success")} />
              <span className="hidden text-muted-foreground lg:inline">{it.label}</span>
              <span className="font-medium tabular">{it.value}</span>
              {it.live && <span className="size-1.5 animate-pulse rounded-full bg-success" />}
            </button>
          </TooltipTrigger>
          <TooltipContent>{it.tip}</TooltipContent>
        </Tooltip>
      ))}
    </div>
  );
}
