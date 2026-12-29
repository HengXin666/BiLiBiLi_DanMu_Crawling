import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Play,
  Pause,
  RotateCcw,
  Radar,
  Zap,
  Trash2,
  ExternalLink,
  MessagesSquare,
  Sparkles,
  ShieldAlert,
  Users,
  CalendarRange,
  Gauge as GaugeIcon,
} from "lucide-react";
import {
  Card,
  CardContent,
  Button,
  Tabs,
  TabsList,
  TabsTrigger,
  TabsContent,
  Progress,
  Gauge,
  Switch,
  Badge,
  ConfirmDialog,
  toast,
  Alert,
  AlertTitle,
  AlertDescription,
  cn,
} from "../../../ui.ts";
import { useStore } from "../../../lib/store.ts";
import { api } from "../../../lib/api.ts";
import { go } from "../../../lib/router.ts";
import { fmtCompact, fmtNum, fmtProgress, fmtTime, fmtDur } from "../../../lib/format.ts";
import { taskStatus } from "../../../lib/status.ts";
import type { Analytics, LogLine } from "../../../lib/types.ts";
import { Cover, LogPanel, Stat, StatusBadge, Empty, Flow } from "../../../components/bits.tsx";
import { flowSteps } from "../../../lib/flow.ts";
import { ExportDialog } from "../ExportDialog.tsx";
import { Overview } from "./Overview.tsx";
import { HistoryTab } from "./HistoryTab.tsx";
import { MonitorTab } from "./MonitorTab.tsx";
import { LinkVideo } from "./LinkVideo.tsx";
import { DanmakuBrowser } from "./DanmakuBrowser.tsx";
import { CreatorChannel } from "./CreatorChannel.tsx";

export default function TaskDetail({ id }: { id: string }) {
  const t = useStore((s) => s.tasks.get(id));
  const progress = useStore((s) => s.progress.get(id));
  const liveLogs = useStore((s) => s.logs.filter((l) => l.taskId === id));
  const [an, setAn] = useState<Analytics | null>(null);
  const [logs, setLogs] = useState<LogLine[]>([]);

  const load = useCallback(() => {
    void api<Analytics>(`/tasks/${id}/analytics`)
      .then(setAn)
      .catch(() => {});
  }, [id]);
  useEffect(() => {
    load();
    void api<LogLine[]>(`/tasks/${id}/logs`).then(setLogs);
  }, [id, load]);
  // 数据变化时节流刷新图表
  useEffect(() => {
    const h = setTimeout(load, 1500);
    return () => clearTimeout(h);
  }, [t?.total, t?.deleted, t?.monitor.rounds, load]);

  const allLogs = useMemo(() => {
    const last = logs.at(-1)?.ts ?? 0;
    return [...logs, ...liveLogs.filter((l) => l.ts > last)];
  }, [logs, liveLogs]);

  if (!t)
    return (
      <Empty
        icon={MessagesSquare}
        title="任务不存在"
        action={<Button onClick={() => go("tasks")}>返回任务列表</Button>}
      />
    );
  const st = taskStatus(t);
  const coverage = t.biliCount ? Math.min(999, (t.total / t.biliCount) * 100) : null;
  const span = t.minCtime && t.maxCtime ? `${fmtTime(t.minCtime, false)} → ${fmtTime(t.maxCtime, false)}` : "—";
  const hRunning = t.running === "history" || t.queued;
  const biliUrl = t.bvid
    ? `https://www.bilibili.com/video/${t.bvid}${t.page && t.page > 1 ? `?p=${t.page}` : ""}`
    : null;

  const post = (path: string, body?: unknown) =>
    api(path, { body: body ?? {} }).catch((e) => toast.error((e as Error).message));
  // 进入过实时监听且历史完成过: 区间已被打散, 只能从头重爬
  const locked = t.history.completedOnce && !t.history.cursor && t.monitor.rounds > 0;

  return (
    <div className="space-y-5">
      {/* 头部 */}
      <div className="relative overflow-hidden rounded-3xl border">
        <Cover
          src={t.cover}
          bare
          className="absolute inset-0 h-full w-full scale-110 object-cover opacity-25 blur-2xl"
        />
        <div className="relative flex flex-col gap-4 p-5 md:flex-row md:items-center">
          <Cover src={t.cover} size="xl" className="shadow-md" />
          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge {...st} />
              {t.videoTitle && t.videoTitle !== t.title && (
                <Badge variant="secondary" className="max-w-xs truncate">
                  {t.videoTitle}
                </Badge>
              )}
            </div>
            <h1 className="line-clamp-2 text-xl font-semibold md:text-2xl">{t.title}</h1>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
              <span>cid {t.cid}</span>
              {t.bvid && (
                <span>
                  {t.bvid}
                  {t.page ? ` P${t.page}` : ""}
                </span>
              )}
              {t.duration ? <span>时长 {fmtProgress(t.duration * 1000)}</span> : null}
              <span>创建于 {fmtTime(Math.floor(t.createdAt / 1000))}</span>
              {biliUrl && (
                <a
                  href={biliUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 hover:text-foreground"
                >
                  在 B 站打开
                  <ExternalLink className="size-3" />
                </a>
              )}
            </div>
            <div className="flex flex-wrap gap-2 pt-1">
              {hRunning ? (
                <Button size="sm" variant="outline" onClick={() => post(`/tasks/${id}/history/pause`)}>
                  <Pause className="size-4" />
                  暂停历史
                </Button>
              ) : (
                !locked && (
                  <Button size="sm" onClick={() => post(`/tasks/${id}/history/start`)}>
                    <Play className="size-4" />
                    {t.history.completedOnce ? "补充爬取历史" : t.history.cursor ? "继续爬取" : "开始爬取历史"}
                  </Button>
                )
              )}
              {(t.history.completedOnce || locked) && !hRunning && (
                <ConfirmDialog
                  trigger={
                    <Button size="sm" variant={locked ? "outline" : "ghost"}>
                      <RotateCcw className="size-4" />
                      从头重爬
                    </Button>
                  }
                  title="从头重新爬取历史?"
                  description="已有弹幕不会丢失 (按 id 去重), 只是游标重置到现在, 重新走一遍后向爬取."
                  onConfirm={() => post(`/tasks/${id}/history/restart`)}
                />
              )}
              <div className="flex items-center gap-2 rounded-lg border bg-background/60 px-3">
                <Radar className={cn("size-4", t.monitor.enabled ? "text-success" : "text-muted-foreground")} />
                <span className="text-sm">实时监听</span>
                <Switch
                  size="sm"
                  checked={t.monitor.enabled}
                  onCheckedChange={(v) => post(`/tasks/${id}/monitor`, { enabled: v })}
                />
              </div>
              {t.monitor.enabled && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={t.running === "round"}
                  onClick={() => post(`/tasks/${id}/monitor/now`)}
                >
                  <Zap className="size-4" />
                  立即抓一轮
                </Button>
              )}
              <ExportDialog id={id} title={t.title} />
              <ConfirmDialog
                trigger={
                  <Button size="sm" variant="ghost" className="text-destructive">
                    <Trash2 className="size-4" />
                  </Button>
                }
                tone="destructive"
                title="删除任务?"
                description="弹幕数据也会删除 (同 cid 还有其他任务时保留)."
                confirmLabel="删除"
                onConfirm={async () => {
                  await api(`/tasks/${id}?purge=1`, { method: "DELETE" });
                  go("tasks");
                }}
              />
            </div>
          </div>
        </div>
        {(t.running || t.queued) && (
          <div className="relative border-t bg-background/60 px-5 py-3">
            <div className="mb-1.5 flex justify-between text-xs">
              <span>
                {t.running === "round"
                  ? `实时监听 · ${progress?.label ?? "准备中"}`
                  : t.queued
                    ? "排队中, 等待空闲账号"
                    : `历史后向爬取 · 下一跳 ${t.history.cursor ?? "…"} · 已请求 ${t.history.requests} 个日期`}
              </span>
              <span className="tabular">
                {Math.round((t.running === "round" ? (progress?.ratio ?? 0) : t.ratio) * 100)}%
              </span>
            </div>
            <Progress
              value={t.queued ? null : Math.round((t.running === "round" ? (progress?.ratio ?? 0) : t.ratio) * 100)}
            />
          </div>
        )}
      </div>

      <Card className="py-5">
        <CardContent className="px-5">
          <Flow steps={flowSteps(t)} />
        </CardContent>
      </Card>
      {!t.bvid && <LinkVideo id={id} cid={t.cid} />}
      {locked && (
        <Alert variant="info">
          <AlertTitle>历史区间已被实时监听打散</AlertTitle>
          <AlertDescription>
            历史爬取一次只覆盖一个连贯区间; 开始实时监听后本地最新弹幕来自实时池, 不能再用 "本地最新时间 → 现在"
            做补充爬取. 监听停过很久又想补全, 请用 "从头重爬" (已有弹幕按 id 去重, 不会丢).
          </AlertDescription>
        </Alert>
      )}
      {t.history.phase === "error" && (
        <Alert variant="destructive">
          <AlertTitle>历史爬取中断: {t.history.error?.message}</AlertTitle>
          <AlertDescription>
            {t.history.error?.kind === "auth" ? (
              <>
                历史弹幕需要登录.{" "}
                <a className="underline" href="#/accounts">
                  去扫码登录
                </a>
                , 登录后会自动继续.
              </>
            ) : t.history.error?.kind === "rate" ? (
              "请求过快被风控, 账号已进入冷却. 可以多加几个账号, 或在设置里调大间隔, 然后继续."
            ) : (
              "点击继续爬取会从中断处接着走."
            )}
          </AlertDescription>
        </Alert>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Stat
          label="本地弹幕"
          value={t.total}
          icon={MessagesSquare}
          hint={t.biliCount ? `B 站显示 ${fmtNum(t.biliCount)}` : undefined}
        />
        <Card className="gap-0 py-3">
          <CardContent className="px-4">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>相对 B 站显示</span>
              <GaugeIcon className="size-3.5" />
            </div>
            {coverage != null ? (
              <Gauge
                value={Math.min(100, coverage)}
                format={() => `${coverage.toFixed(0)}%`}
                size={120}
                variant="arc"
                bands={[
                  { to: 60, color: "var(--warning)" },
                  { to: 100, color: "var(--success)" },
                ]}
              />
            ) : (
              <div className="py-5 text-center text-sm text-muted-foreground">—</div>
            )}
          </CardContent>
        </Card>
        <Stat label="神弹幕" value={t.advanced} icon={Sparkles} accent="text-amber-500" />
        <Stat
          label="B站已删除, 本地已保存"
          value={t.deleted}
          icon={ShieldAlert}
          accent="text-destructive"
          hint={t.evicted ? `另有 ${fmtNum(t.evicted)} 条被挤出池子` : "实时监听检测"}
        />
        <Stat label="发送用户" value={an?.users ?? null} icon={Users} />
        <Card className="gap-1 py-4">
          <CardContent className="px-4">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>时间跨度</span>
              <CalendarRange className="size-3.5" />
            </div>
            <div className="mt-2 text-sm font-medium tabular">{span}</div>
            <div className="text-xs text-muted-foreground">
              {t.minCtime && t.maxCtime ? fmtDur(t.maxCtime - t.minCtime) : ""}
            </div>
          </CardContent>
        </Card>
      </div>

      <Tabs defaultValue="overview">
        <TabsList variant="line">
          <TabsTrigger value="overview">概览</TabsTrigger>
          <TabsTrigger value="history">爬取过程</TabsTrigger>
          <TabsTrigger value="monitor">
            实时监听 & 删除
            {t.deleted ? (
              <Badge variant="destructive" className="ml-1.5 h-4 px-1">
                {fmtCompact(t.deleted)}
              </Badge>
            ) : null}
          </TabsTrigger>
          <TabsTrigger value="danmaku">弹幕</TabsTrigger>
          <TabsTrigger value="logs">日志</TabsTrigger>
        </TabsList>
        <TabsContent value="overview" className="mt-4">
          <Overview an={an} />
        </TabsContent>
        <TabsContent value="history" className="mt-4">
          <HistoryTab an={an} t={t} />
        </TabsContent>
        <TabsContent value="monitor" className="mt-4">
          <MonitorTab an={an} t={t} />
        </TabsContent>
        <TabsContent value="danmaku" className="mt-4 space-y-4">
          <CreatorChannel key={id} id={id} aid={t.aid} creator={t.creator} />
          <DanmakuBrowser id={id} />
        </TabsContent>
        <TabsContent value="logs" className="mt-4">
          <LogPanel lines={allLogs} className="h-[560px]" />
        </TabsContent>
      </Tabs>
    </div>
  );
}
