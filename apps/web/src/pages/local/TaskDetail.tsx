import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Play, Pause, RotateCcw, Radar, Zap, Download, Trash2, ExternalLink, MessagesSquare, Sparkles, ShieldAlert, Users, CalendarRange, Gauge as GaugeIcon,
} from "lucide-react";
import {
  Card, CardContent, CardDescription, CardHeader, CardTitle, Button, Tabs, TabsList, TabsTrigger, TabsContent, Progress, HeatCalendar, AreaTrend,
  BarCompare, Donut, ComboChart, Gauge, Switch, Badge, ConfirmDialog, Input, Select, SelectTrigger, SelectValue, SelectContent, SelectItem, toast,
  Tooltip, TooltipContent, TooltipTrigger, Alert, AlertTitle, AlertDescription, Skeleton, cn,
} from "../../ui.ts";
import { useStore } from "../../lib/store.ts";
import { api, exportUrl } from "../../lib/api.ts";
import { go } from "../../lib/router.ts";
import { fmtAgo, fmtCompact, fmtNum, fmtProgress, fmtTime, MODE_LABEL, hexColor, fmtDur } from "../../lib/format.ts";
import { taskStatus } from "../../lib/status.ts";
import type { Analytics, DmRow, LogLine } from "../../lib/types.ts";
import { Cover, LogPanel, Stat, StatusBadge, Empty, Flow, Hint } from "../../components/bits.tsx";
import { flowSteps } from "../../lib/flow.ts";
import { ExportDialog } from "./ExportDialog.tsx";

export default function TaskDetail({ id }: { id: string }) {
  const t = useStore((s) => s.tasks.get(id));
  const progress = useStore((s) => s.progress.get(id));
  const liveLogs = useStore((s) => s.logs.filter((l) => l.taskId === id));
  const [an, setAn] = useState<Analytics | null>(null);
  const [logs, setLogs] = useState<LogLine[]>([]);

  const load = useCallback(() => { void api<Analytics>(`/tasks/${id}/analytics`).then(setAn).catch(() => {}); }, [id]);
  useEffect(() => { load(); void api<LogLine[]>(`/tasks/${id}/logs`).then(setLogs); }, [id, load]);
  // 数据变化时节流刷新图表
  useEffect(() => { const h = setTimeout(load, 1500); return () => clearTimeout(h); }, [t?.total, t?.deleted, t?.monitor.rounds, load]);

  const allLogs = useMemo(() => {
    const last = logs.at(-1)?.ts ?? 0;
    return [...logs, ...liveLogs.filter((l) => l.ts > last)];
  }, [logs, liveLogs]);

  if (!t) return <Empty icon={MessagesSquare} title="任务不存在" action={<Button onClick={() => go("tasks")}>返回任务列表</Button>} />;
  const st = taskStatus(t);
  const coverage = t.biliCount ? Math.min(999, (t.total / t.biliCount) * 100) : null;
  const span = t.minCtime && t.maxCtime ? `${fmtTime(t.minCtime, false)} → ${fmtTime(t.maxCtime, false)}` : "—";
  const hRunning = t.running === "history" || t.queued;
  const biliUrl = t.bvid ? `https://www.bilibili.com/video/${t.bvid}${t.page && t.page > 1 ? `?p=${t.page}` : ""}` : null;

  const post = (path: string, body?: unknown) => api(path, { body: body ?? {} }).catch((e) => toast.error((e as Error).message));
  // 进入过实时监听且历史完成过: 区间已被打散, 只能从头重爬
  const locked = t.history.completedOnce && !t.history.cursor && t.monitor.rounds > 0;

  return (
    <div className="space-y-5">
      {/* 头部 */}
      <div className="relative overflow-hidden rounded-3xl border">
        <Cover src={t.cover} bare className="absolute inset-0 h-full w-full scale-110 object-cover opacity-25 blur-2xl" />
        <div className="relative flex flex-col gap-4 p-5 md:flex-row md:items-center">
          <Cover src={t.cover} size="xl" className="shadow-md" />
          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge {...st} />
              {t.videoTitle && t.videoTitle !== t.title && <Badge variant="secondary" className="max-w-xs truncate">{t.videoTitle}</Badge>}
            </div>
            <h1 className="line-clamp-2 text-xl font-semibold md:text-2xl">{t.title}</h1>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
              <span>cid {t.cid}</span>
              {t.bvid && <span>{t.bvid}{t.page ? ` P${t.page}` : ""}</span>}
              {t.duration ? <span>时长 {fmtProgress(t.duration * 1000)}</span> : null}
              <span>创建于 {fmtTime(Math.floor(t.createdAt / 1000))}</span>
              {biliUrl && <a href={biliUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:text-foreground">在 B 站打开<ExternalLink className="size-3" /></a>}
            </div>
            <div className="flex flex-wrap gap-2 pt-1">
              {hRunning
                ? <Button size="sm" variant="outline" onClick={() => post(`/tasks/${id}/history/pause`)}><Pause className="size-4" />暂停历史</Button>
                : !locked && <Button size="sm" onClick={() => post(`/tasks/${id}/history/start`)}><Play className="size-4" />{t.history.completedOnce ? "补充爬取历史" : t.history.cursor ? "继续爬取" : "开始爬取历史"}</Button>}
              {(t.history.completedOnce || locked) && !hRunning && (
                <ConfirmDialog trigger={<Button size="sm" variant={locked ? "outline" : "ghost"}><RotateCcw className="size-4" />从头重爬</Button>} title="从头重新爬取历史?"
                  description="已有弹幕不会丢失 (按 id 去重), 只是游标重置到现在, 重新走一遍后向爬取." onConfirm={() => post(`/tasks/${id}/history/restart`)} />
              )}
              <div className="flex items-center gap-2 rounded-lg border bg-background/60 px-3">
                <Radar className={cn("size-4", t.monitor.enabled ? "text-success" : "text-muted-foreground")} />
                <span className="text-sm">实时监听</span>
                <Switch size="sm" checked={t.monitor.enabled} onCheckedChange={(v) => post(`/tasks/${id}/monitor`, { enabled: v })} />
              </div>
              {t.monitor.enabled && (
                <Button size="sm" variant="ghost" disabled={t.running === "round"} onClick={() => post(`/tasks/${id}/monitor/now`)}><Zap className="size-4" />立即抓一轮</Button>
              )}
              <ExportDialog id={id} title={t.title} />
              <ConfirmDialog trigger={<Button size="sm" variant="ghost" className="text-destructive"><Trash2 className="size-4" /></Button>} tone="destructive"
                title="删除任务?" description="弹幕数据也会删除 (同 cid 还有其他任务时保留)." confirmLabel="删除"
                onConfirm={async () => { await api(`/tasks/${id}?purge=1`, { method: "DELETE" }); go("tasks"); }} />
            </div>
          </div>
        </div>
        {(t.running || t.queued) && (
          <div className="relative border-t bg-background/60 px-5 py-3">
            <div className="mb-1.5 flex justify-between text-xs">
              <span>{t.running === "round" ? `实时监听 · ${progress?.label ?? "准备中"}` : t.queued ? "排队中, 等待空闲账号" : `历史后向爬取 · 下一跳 ${t.history.cursor ?? "…"} · 已请求 ${t.history.requests} 个日期`}</span>
              <span className="tabular">{Math.round((t.running === "round" ? progress?.ratio ?? 0 : t.ratio) * 100)}%</span>
            </div>
            <Progress value={t.queued ? null : Math.round((t.running === "round" ? progress?.ratio ?? 0 : t.ratio) * 100)} />
          </div>
        )}
      </div>

      <Card className="py-5"><CardContent className="px-5"><Flow steps={flowSteps(t)} /></CardContent></Card>
      {!t.bvid && <LinkVideo id={id} cid={t.cid} />}
      {locked && (
        <Alert variant="info">
          <AlertTitle>历史区间已被实时监听打散</AlertTitle>
          <AlertDescription>历史爬取一次只覆盖一个连贯区间; 开始实时监听后本地最新弹幕来自实时池, 不能再用 "本地最新时间 → 现在" 做补充爬取. 监听停过很久又想补全, 请用 "从头重爬" (已有弹幕按 id 去重, 不会丢).</AlertDescription>
        </Alert>
      )}
      {t.history.phase === "error" && (
        <Alert variant="destructive">
          <AlertTitle>历史爬取中断: {t.history.error?.message}</AlertTitle>
          <AlertDescription>
            {t.history.error?.kind === "auth" ? <>历史弹幕需要登录. <a className="underline" href="#/accounts">去扫码登录</a>, 登录后会自动继续.</>
              : t.history.error?.kind === "rate" ? "请求过快被风控, 账号已进入冷却. 可以多加几个账号, 或在设置里调大间隔, 然后继续." : "点击继续爬取会从中断处接着走."}
          </AlertDescription>
        </Alert>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Stat label="本地弹幕" value={t.total} icon={MessagesSquare} hint={t.biliCount ? `B 站显示 ${fmtNum(t.biliCount)}` : undefined} />
        <Card className="gap-0 py-3"><CardContent className="px-4">
          <div className="flex items-center justify-between text-xs text-muted-foreground"><span>相对 B 站显示</span><GaugeIcon className="size-3.5" /></div>
          {coverage != null ? <Gauge value={Math.min(100, coverage)} format={() => `${coverage.toFixed(0)}%`} size={120} variant="arc" bands={[{ to: 60, color: "var(--warning)" }, { to: 100, color: "var(--success)" }]} /> : <div className="py-5 text-center text-sm text-muted-foreground">—</div>}
        </CardContent></Card>
        <Stat label="神弹幕" value={t.advanced} icon={Sparkles} accent="text-amber-500" />
        <Stat label="B站已删除, 本地已保存" value={t.deleted} icon={ShieldAlert} accent="text-destructive" hint={t.evicted ? `另有 ${fmtNum(t.evicted)} 条被挤出池子` : "实时监听检测"} />
        <Stat label="发送用户" value={an?.users ?? null} icon={Users} />
        <Card className="gap-1 py-4"><CardContent className="px-4">
          <div className="flex items-center justify-between text-xs text-muted-foreground"><span>时间跨度</span><CalendarRange className="size-3.5" /></div>
          <div className="mt-2 text-sm font-medium tabular">{span}</div>
          <div className="text-xs text-muted-foreground">{t.minCtime && t.maxCtime ? fmtDur(t.maxCtime - t.minCtime) : ""}</div>
        </CardContent></Card>
      </div>

      <Tabs defaultValue="overview">
        <TabsList variant="line">
          <TabsTrigger value="overview">概览</TabsTrigger>
          <TabsTrigger value="history">爬取过程</TabsTrigger>
          <TabsTrigger value="monitor">实时监听 & 删除{t.deleted ? <Badge variant="destructive" className="ml-1.5 h-4 px-1">{fmtCompact(t.deleted)}</Badge> : null}</TabsTrigger>
          <TabsTrigger value="danmaku">弹幕</TabsTrigger>
          <TabsTrigger value="logs">日志</TabsTrigger>
        </TabsList>
        <TabsContent value="overview" className="mt-4"><Overview an={an} /></TabsContent>
        <TabsContent value="history" className="mt-4"><HistoryTab an={an} t={t} /></TabsContent>
        <TabsContent value="monitor" className="mt-4"><MonitorTab an={an} t={t} /></TabsContent>
        <TabsContent value="danmaku" className="mt-4"><DanmakuBrowser id={id} /></TabsContent>
        <TabsContent value="logs" className="mt-4"><LogPanel lines={allLogs} className="h-[560px]" /></TabsContent>
      </Tabs>
    </div>
  );
}

function ChartCard({ title, desc, children, className }: { title: string; desc?: string; children: React.ReactNode; className?: string }) {
  return (
    <Card className={className}>
      <CardHeader><CardTitle>{title}</CardTitle>{desc && <CardDescription>{desc}</CardDescription>}</CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

function Overview({ an }: { an: Analytics | null }) {
  const daily = useMemo(() => Object.fromEntries((an?.daily ?? []).map((r) => [r.d, r.n])), [an]);
  const monthly = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of an?.daily ?? []) m.set(r.d.slice(0, 7), (m.get(r.d.slice(0, 7)) ?? 0) + r.n);
    return [...m].map(([month, n]) => ({ month, n }));
  }, [an]);
  const end = an?.daily.length ? new Date(an.daily.at(-1)!.d) : undefined;
  if (!an) return <div className="grid gap-4 lg:grid-cols-2"><Skeleton className="h-72" /><Skeleton className="h-72" /></div>;
  if (!an.daily.length) return <Empty icon={MessagesSquare} title="还没有弹幕" desc="开始爬取后这里会出现弹幕分布, 高能进度条, 活跃时段等可视化." />;
  return (
    <div className="grid gap-4 lg:grid-cols-6">
      <ChartCard title="每日弹幕热力" desc="按北京时间发送日" className="lg:col-span-6">
        <HeatCalendar values={daily} end={end} weeks={53} unit="条" label="弹幕" />
      </ChartCard>
      <ChartCard title="弹幕随时间 (条/月)" desc="按发送月份汇总, 能看出这个视频的几次考古热潮" className="lg:col-span-4">
        <AreaTrend data={monthly} x="month" series={[{ key: "n", label: "弹幕数" }]} height={240} valueFormatter={(v) => `${fmtCompact(v)} 条`} />
      </ChartCard>
      <ChartCard title="弹幕来源" className="lg:col-span-2">
        <Donut data={an.sources.map((s) => ({ key: String(s.source), label: s.label, value: s.n }))} centerLabel="来源" />
      </ChartCard>
      <ChartCard title="高能进度条 (条)" desc={`视频内各时间点的弹幕数, 每格 ${fmtProgress(an.density.binMs)}`} className="lg:col-span-4">
        <BarCompare data={an.density.bins.map((b) => ({ t: fmtProgress(b.b * an.density.binMs), n: b.n }))} x="t" series={[{ key: "n", label: "弹幕" }]} height={220} />
      </ChartCard>
      <ChartCard title="弹幕类型" className="lg:col-span-2">
        <Donut data={an.modes.map((m) => ({ key: String(m.mode), label: MODE_LABEL[m.mode] ?? `类型${m.mode}`, value: m.n }))} centerLabel="类型" />
      </ChartCard>
      <ChartCard title="活跃时段 (条)" desc="一天中各小时的发送量 (北京时间)" className="lg:col-span-2">
        <BarCompare data={Array.from({ length: 24 }, (_, h) => ({ h: `${h}时`, n: an.hours.find((x) => x.h === h)?.n ?? 0 }))} x="h" series={[{ key: "n", label: "弹幕" }]} height={220} />
      </ChartCard>
      <ChartCard title="刷屏最多" className="lg:col-span-2">
        <RankList items={an.topContent.map((c) => ({ label: c.content, n: c.n }))} />
      </ChartCard>
      <ChartCard title="最活跃用户 (mid hash)" className="lg:col-span-2">
        <RankList items={an.topUsers.map((c) => ({ label: c.midHash, n: c.n }))} mono />
      </ChartCard>
    </div>
  );
}

function RankList({ items, mono }: { items: { label: string; n: number }[]; mono?: boolean }) {
  const max = items[0]?.n ?? 1;
  return (
    <div className="space-y-1.5">
      {items.slice(0, 10).map((it, i) => (
        <div key={i} className="relative overflow-hidden rounded-md px-2 py-1 text-sm">
          <div className="absolute inset-y-0 left-0 rounded-md bg-[var(--brand)]/10" style={{ width: `${(it.n / max) * 100}%` }} />
          <div className="relative flex justify-between gap-2"><span className={cn("truncate", mono && "font-mono text-xs")}>{it.label}</span><span className="shrink-0 tabular text-muted-foreground">{fmtNum(it.n)}</span></div>
        </div>
      ))}
    </div>
  );
}

function HistoryTab({ an, t }: { an: Analytics | null; t: any }) {
  const steps = an?.steps ?? [];
  const now = Math.floor(Date.now() / 1000);
  const R = t.history.range[1] || now;
  const L = t.history.range[0] || (t.minCtime ? t.minCtime - 86400 : R - 365 * 86400);
  const cursorTs = t.history.cursor ? Date.parse(`${t.history.cursor}T00:00:00+08:00`) / 1000 : t.history.completedOnce ? L : R;
  const pos = Math.min(100, Math.max(0, ((R - cursorTs) / Math.max(1, R - L)) * 100));
  const rows = steps.map((s, i) => {
    const prev = steps[i - 1];
    const jump = prev ? Math.round((Date.parse(prev.date) - Date.parse(s.date)) / 86400000) : 0;
    return { date: s.date, fetched: s.fetched, added: s.added, jump };
  });
  const totalSpanDays = steps.length > 1 ? Math.round((Date.parse(steps[0].date) - Date.parse(steps.at(-1)!.date)) / 86400000) : 0;
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">历史后向爬取 <Hint>请求某天的历史弹幕, 得到的是 "那天结束时的弹幕池快照". 取快照里最早一条非保护弹幕的日期作为下一跳; 仍是同一天就退一天. 一直跳到快照为空或越过左边界.</Hint></CardTitle>
          <CardDescription>从右边界 (现在) 往左跳, 游标走到左边界即完成</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div>
            <div className="relative h-10 rounded-xl bg-muted/60">
              <div className="absolute inset-y-0 right-0 rounded-xl bg-gradient-to-l from-[var(--brand)]/70 to-[#fb7299]/60 transition-all duration-700" style={{ width: `${pos}%` }} />
              {steps.map((s, i) => {
                const ts = Date.parse(`${s.date}T00:00:00+08:00`) / 1000;
                const x = ((R - ts) / Math.max(1, R - L)) * 100;
                return x >= 0 && x <= 100 ? <div key={i} className="absolute top-1 h-8 w-px bg-background/80" style={{ right: `${x}%` }} title={`${s.date} 快照 ${s.fetched} 条, 新增 ${s.added}`} /> : null;
              })}
              {t.history.cursor && <div className="absolute -top-1 h-12 w-1 rounded-full bg-foreground" style={{ right: `${pos}%` }} />}
            </div>
            <div className="mt-1.5 flex justify-between text-[11px] text-muted-foreground tabular">
              <span>左边界 {fmtTime(L, false)}</span>
              <span>{t.history.cursor ? `游标 ${t.history.cursor}` : t.history.completedOnce ? "已完成" : "未开始"}</span>
              <span>右边界 {t.history.range[1] ? fmtTime(R, false) : "现在"}</span>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Mini k="请求过的日期" v={fmtNum(t.history.requests)} />
            <Mini k="覆盖跨度" v={totalSpanDays ? `${fmtNum(totalSpanDays)} 天` : "—"} />
            <Mini k="平均每步跳" v={steps.length > 1 ? `${(totalSpanDays / (steps.length - 1)).toFixed(1)} 天` : "—"} />
            <Mini k="按天爬需要" v={totalSpanDays ? `${fmtNum(totalSpanDays)} 次` : "—"} hint={totalSpanDays && steps.length ? `省下 ${Math.max(0, Math.round((1 - steps.length / totalSpanDays) * 100))}%` : undefined} />
          </div>
        </CardContent>
      </Card>
      {steps.length ? (
        <div className="grid gap-4 lg:grid-cols-5">
          <ChartCard title="每一步" desc="柱: 本步新增弹幕 (左轴, 条); 线: 本步跳过的天数 (右轴, 天). 跳得越远越省请求" className="lg:col-span-3">
            <ComboChart data={rows} x="date" bars={[{ key: "added", label: "新增 (条)" }]} lines={[{ key: "jump", label: "跳过 (天)", color: "#fb7299" }]} height={280}
              barFormatter={(v) => `${Math.round(v)} 条`} lineFormatter={(v) => `${Math.round(v)} 天`} />
          </ChartCard>
          <Card className="lg:col-span-2">
            <CardHeader><CardTitle>爬取记录</CardTitle><CardDescription>最近 {rows.length} 步, 最新在上</CardDescription></CardHeader>
            <CardContent>
              <div className="max-h-[300px] overflow-auto rounded-xl border text-sm">
                <table className="w-full">
                  <thead className="sticky top-0 bg-muted text-[11px] text-muted-foreground"><tr><th className="p-2 text-left">请求日期</th><th className="p-2 text-right">快照</th><th className="p-2 text-right">新增</th><th className="p-2 text-right">跳过</th></tr></thead>
                  <tbody className="tabular">
                    {[...rows].reverse().map((r, i) => (
                      <tr key={i} className="border-t"><td className="p-2">{r.date}</td><td className="p-2 text-right">{fmtNum(r.fetched)}</td><td className="p-2 text-right">{r.added ? `+${fmtNum(r.added)}` : "0"}</td><td className="p-2 text-right text-muted-foreground">{r.jump ? `${r.jump} 天` : "—"}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </div>
      ) : (
        <Empty icon={CalendarRange} title="还没有爬取记录" desc={t.history.completedOnce ? "这个任务的历史是从旧版导入的, 旧版没有保存每一步的记录. 点 '从头重爬' 可以重新生成." : "开始历史爬取后, 这里会实时画出每一步请求的日期、新增数量和跳过的天数."} />
      )}
    </div>
  );
}
const Mini = ({ k, v, hint }: { k: string; v: React.ReactNode; hint?: string }) => (
  <div className="rounded-xl border p-3"><div className="text-[11px] text-muted-foreground">{k}</div><div className="mt-0.5 text-lg font-semibold tabular">{v}</div>{hint && <div className="text-[11px] text-success">{hint}</div>}</div>
);

function MonitorTab({ an, t }: { an: Analytics | null; t: any }) {
  const rounds = an?.rounds ?? [];
  const data = rounds.map((r) => ({ at: fmtTime(r.at).slice(5), added: r.added, deleted: r.deleted, local: r.localCount, bili: r.biliCount, interval: Math.round(r.interval / 60) }));
  if (!t.monitor.enabled && !rounds.length)
    return <Empty icon={Radar} title="还没有开启实时监听" desc="开启后会按自适应间隔抓取实时弹幕池, 把新弹幕立刻存下来, 并检测哪些弹幕被 B 站删除或被新屏蔽词刷掉." />;
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-4">
        <Stat label="已监听轮数" value={t.monitor.rounds} />
        <Stat label="当前间隔 (分钟)" value={Math.round(t.monitor.interval / 60)} hint={t.monitor.planReason ?? `范围 ${Math.round(t.monitor.minInterval / 60)} 分钟 – ${Math.round(t.monitor.maxInterval / 3600)} 小时`} />
        <Stat label="上一轮新增" value={t.monitor.lastAdded} hint={fmtAgo(t.monitor.lastRoundAt)} />
        <Stat label="下一轮" value={null} hint={t.monitor.enabled ? fmtAgo(t.monitor.nextRoundAt) : "已关闭"} />
      </div>
      {t.monitor.error && <Alert variant="warning"><AlertTitle>上一轮出错: {t.monitor.error.message}</AlertTitle><AlertDescription>会自动退避重试.</AlertDescription></Alert>}
      <div className="grid gap-4 lg:grid-cols-2">
        <ChartCard title="每轮新入库 / B站删除 (条)" desc="新入库 = 本地以前没有的弹幕; B站删除 = 之前在池里、连续多轮都不见了 (判定方法见下方)">
          {data.length ? <BarCompare data={data} x="at" series={[{ key: "added", label: "新入库" }, { key: "deleted", label: "B站删除", color: "var(--destructive)" }]} height={240} /> : <Pending />}
        </ChartCard>
        <ChartCard title="本地 vs B 站显示总数 (条)" desc="B 站显示的是当前池容量内的数量; 本地累计超过它的部分, 就是被挤出 / 被删掉但我们留下的">
          {data.length ? <AreaTrend data={data} x="at" series={[{ key: "local", label: "本地" }, { key: "bili", label: "B站显示", color: "#fb7299" }]} height={240} valueFormatter={fmtCompact} /> : <Pending />}
        </ChartCard>
      </div>
      <DeletionAnalysis an={an} />
    </div>
  );
}

function LinkVideo({ id, cid }: { id: string; cid: number }) {
  const [v, setV] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Alert variant="info">
      <AlertTitle>没有视频信息 (旧版导入或直接输入的 cid)</AlertTitle>
      <AlertDescription className="space-y-2">
        <div>贴一个包含 cid {cid} 的视频 / 番剧链接, 就能补全封面、BV、时长和发布时间 (发布时间会让实时监听的间隔更准).</div>
        <div className="flex gap-2">
          <Input size="sm" value={v} onChange={(e) => setV(e.target.value)} placeholder="https://www.bilibili.com/video/BV… 或 bangumi/play/ss…" className="max-w-md" />
          <Button size="sm" disabled={!v || busy} onClick={async () => { setBusy(true); try { const r: any = await api(`/tasks/${id}/link`, { body: { input: v } }); toast.success(`已关联: ${r.videoTitle ?? r.title}`); } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); } }}>关联</Button>
        </div>
      </AlertDescription>
    </Alert>
  );
}

function DeletionAnalysis({ an }: { an: Analytics | null }) {
  const c = an?.causes ?? [];
  const sys = c.filter((x) => x.kind === 1 && x.cause === 1).reduce((a, b) => a + b.n, 0);
  const user = c.filter((x) => x.kind === 1 && x.cause !== 1).reduce((a, b) => a + b.n, 0);
  const evicted = c.filter((x) => x.kind === 2).reduce((a, b) => a + b.n, 0);
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card className="lg:col-span-1">
        <CardHeader><CardTitle>消失的弹幕, 本地全部保留</CardTitle><CardDescription>B 站不提供删除原因, 以下为推测</CardDescription></CardHeader>
        <CardContent>
          {sys + user + evicted ? (
            <Donut data={[{ key: "sys", label: "疑似系统和谐", value: sys, color: "var(--destructive)" }, { key: "user", label: "零星删除 (疑似用户/UP)", value: user, color: "var(--warning)" }, { key: "ev", label: "池满挤出", value: evicted, color: "var(--muted-foreground)" }]} centerLabel="消失" />
          ) : <div className="py-10 text-center text-sm text-muted-foreground">还没有检测到消失的弹幕</div>}
        </CardContent>
      </Card>
      <Card className="lg:col-span-2">
        <CardHeader><CardTitle>疑似屏蔽词</CardTitle><CardDescription>在 "B站已删除" 里出现频率远高于全部弹幕的 2 字片段, 数值为倍数</CardDescription></CardHeader>
        <CardContent className="space-y-3 text-sm text-muted-foreground">
          {an?.keywords?.length ? (
            <div className="flex flex-wrap gap-2">{an.keywords.map((k) => <Badge key={k.word} variant="outline" className="text-sm">{k.word}<span className="ml-1 text-[11px] text-muted-foreground">×{k.lift.toFixed(0)} · {k.n}条</span></Badge>)}</div>
          ) : <div>被删除的弹幕少于 3 条, 还看不出规律.</div>}
          <div className="rounded-xl bg-muted/40 p-3 text-xs leading-5">
            <b className="text-foreground">怎么判定 "被删除"</b>: 实时池每次只返回池里的一部分, 所以一轮没看到不算. 我们按每轮的返回率累计 "它其实还在却一直没被返回" 的概率, 低于十万分之一且连续缺席至少 4 轮才判定消失.
            比分段里现存最早的弹幕还新却消失了的, 不可能是池满被挤出, 记为 <b className="text-foreground">B站删除</b>; 其余记为 <b className="text-foreground">挤出</b>.
            同一轮一下子删了 3 条以上, 或者和最近被删的弹幕共用同一个词, 标为 <b className="text-foreground">疑似系统和谐</b>; 零星一条标为 <b className="text-foreground">疑似用户/UP 主动删除</b>.
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
const Pending = () => <div className="py-16 text-center text-sm text-muted-foreground">等待第一轮完成…</div>;
const Row = ({ k, v }: { k: string; v: React.ReactNode }) => <div className="flex justify-between gap-3"><span className="text-muted-foreground">{k}</span><span className="text-right tabular">{v}</span></div>;

function DanmakuBrowser({ id }: { id: string }) {
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState("all");
  const [sort, setSort] = useState("new");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ total: number; rows: DmRow[] } | null>(null);
  useEffect(() => {
    const p = new URLSearchParams({ page: String(page), size: "50", sort, ...(q ? { q } : {}) });
    if (filter === "deleted") p.set("missing", "deleted");
    if (filter === "system") p.set("missing", "system");
    if (filter === "user") p.set("missing", "user");
    if (filter === "missing") p.set("missing", "1");
    if (filter === "advanced") p.set("advanced", "1");
    if (filter === "realtime") p.set("source", "3");
    const h = setTimeout(() => void api(`/tasks/${id}/danmaku?${p}`).then(setData), 200);
    return () => clearTimeout(h);
  }, [id, q, filter, sort, page]);
  const pages = data ? Math.max(1, Math.ceil(data.total / 50)) : 1;
  return (
    <Card>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap gap-2">
          <Input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="搜索弹幕内容" className="w-64" size="sm" />
          <Select value={filter} onValueChange={(v) => { setFilter(v); setPage(1); }}>
            <SelectTrigger size="sm" className="w-40"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部</SelectItem>
              <SelectItem value="deleted">B站已删除 (全部)</SelectItem>
              <SelectItem value="system">疑似系统和谐</SelectItem>
              <SelectItem value="user">疑似用户/UP 删除</SelectItem>
              <SelectItem value="missing">已从弹幕池消失</SelectItem>
              <SelectItem value="advanced">神弹幕</SelectItem>
              <SelectItem value="realtime">实时监听抓到</SelectItem>
            </SelectContent>
          </Select>
          <Select value={sort} onValueChange={setSort}>
            <SelectTrigger size="sm" className="w-36"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="new">最新发送</SelectItem>
              <SelectItem value="old">最早发送</SelectItem>
              <SelectItem value="progress">视频进度</SelectItem>
              <SelectItem value="missing">最近消失</SelectItem>
            </SelectContent>
          </Select>
          <span className="ml-auto self-center text-xs text-muted-foreground">{data ? `${fmtNum(data.total)} 条` : ""}</span>
        </div>
        <div className="divide-y rounded-xl border">
          {!data && Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="m-2 h-6" />)}
          {data?.rows.map((d) => (
            <div key={d.id} className={cn("flex items-center gap-3 px-3 py-2 text-sm", d.missingKind === 1 && "bg-destructive/5")}>
              <span className="w-14 shrink-0 text-xs text-muted-foreground tabular">{fmtProgress(d.progress)}</span>
              <span className="size-2.5 shrink-0 rounded-full border" style={{ background: hexColor(d.color) }} />
              <span className="min-w-0 flex-1 break-all">{d.content}</span>
              {d.mode >= 4 && <Badge variant="outline" className="shrink-0">{MODE_LABEL[d.mode]}</Badge>}
              {d.missingKind === 1 && <Tooltip><TooltipTrigger asChild><Badge variant="destructive" className="shrink-0">{d.missingCause === 1 ? "疑似和谐" : d.missingCause === 2 ? "疑似自删" : "B站已删"}</Badge></TooltipTrigger><TooltipContent>{fmtTime(d.missingSince)} 发现 B 站已删除 (本地保留)</TooltipContent></Tooltip>}
              {d.missingKind === 2 && <Badge variant="secondary" className="shrink-0">已挤出</Badge>}
              <span className="w-32 shrink-0 text-right text-xs text-muted-foreground tabular">{fmtTime(d.ctime)}</span>
            </div>
          ))}
          {data && !data.rows.length && <div className="py-10 text-center text-sm text-muted-foreground">没有弹幕</div>}
        </div>
        <div className="flex items-center justify-end gap-2 text-sm">
          <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>上一页</Button>
          <span className="tabular text-muted-foreground">{page} / {pages}</span>
          <Button size="sm" variant="outline" disabled={page >= pages} onClick={() => setPage(page + 1)}>下一页</Button>
        </div>
      </CardContent>
    </Card>
  );
}
