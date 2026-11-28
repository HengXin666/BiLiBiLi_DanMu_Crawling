import { useEffect, useMemo, useState } from "react";
import { MessagesSquare, Sparkles, ShieldAlert, Radar, Plus, ArrowRight, Activity, Users } from "lucide-react";
import { AreaTrend, Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Progress, Sparkline, cn } from "../../ui.ts";
import { useStore } from "../../lib/store.ts";
import { api } from "../../lib/api.ts";
import { go } from "../../lib/router.ts";
import { fmtAgo, fmtCompact, fmtNum } from "../../lib/format.ts";
import { taskStatus } from "../../lib/status.ts";
import { DanmakuSky, LogPanel, Stat, StatusBadge, Cover } from "../../components/bits.tsx";

export default function Dashboard() {
  const stats = useStore((s) => s.stats);
  const tasks = useStore((s) => [...s.tasks.values()]);
  const logs = useStore((s) => s.logs);
  const progress = useStore((s) => s.progress);
  const accounts = useStore((s) => s.accounts);
  const [daily, setDaily] = useState<{ sent: { d: string; n: number }[]; caught: { d: string; n: number }[] } | null>(null);
  useEffect(() => { void api("/stats/daily?days=120").then(setDaily); }, [stats?.total]);

  const series = useMemo(() => {
    if (!daily) return [];
    const m = new Map<string, { d: string; sent: number; caught: number }>();
    for (const r of daily.sent) m.set(r.d, { d: r.d, sent: r.n, caught: 0 });
    for (const r of daily.caught) m.set(r.d, { ...(m.get(r.d) ?? { d: r.d, sent: 0, caught: 0 }), caught: r.n });
    return [...m.values()].sort((a, b) => a.d.localeCompare(b.d)).map((r) => ({ ...r, d: r.d.slice(5) }));
  }, [daily]);

  const active = tasks.filter((t) => t.running || t.queued).slice(0, 8);
  const monitors = tasks.filter((t) => t.monitor.enabled);
  const validAcc = accounts.filter((a) => a.status !== "invalid").length;

  if (tasks.length === 0) return <Welcome noAccount={validAcc === 0} />;

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="已保存弹幕" value={stats?.total} icon={MessagesSquare} hint={`${fmtNum(stats?.cids)} 个视频 / 分P`} accent="text-[var(--bili)]" />
        <Stat label="神弹幕 (高级/代码/BAS)" value={stats?.advanced} icon={Sparkles} accent="text-amber-500" />
        <Stat label="抢救下的已删除弹幕" value={stats?.deleted} icon={ShieldAlert} hint="实时监听发现 B 站已删掉, 本地仍保留" accent="text-destructive" />
        <Stat label="实时监听中" value={stats?.monitoring} icon={Radar} hint={`${stats?.historyRunning ?? 0} 个历史任务运行, ${stats?.queued ?? 0} 个排队`} accent="text-success" />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>近 120 天</CardTitle>
            <CardDescription>按弹幕发送日 vs 按本地抓到的日期</CardDescription>
          </CardHeader>
          <CardContent>
            {series.length ? (
              <AreaTrend data={series} x="d" height={240} valueFormatter={fmtCompact}
                series={[{ key: "sent", label: "发送" }, { key: "caught", label: "抓到", color: "#fb7299" }]} />
            ) : <div className="grid h-[240px] place-items-center text-sm text-muted-foreground">还没有近期弹幕</div>}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><Activity className="size-4" />请求</CardTitle>
            <CardDescription>最近 10 分钟, 平均 {stats?.avgMs ?? 0} ms</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <div className="mb-1 flex justify-between text-xs text-muted-foreground"><span>每分钟请求</span><span className="tabular">{stats?.requestsPerMin.at(-1) ?? 0}/min</span></div>
              <Sparkline values={stats?.requestsPerMin ?? [0]} height={48} />
            </div>
            <div>
              <div className="mb-2 flex items-center justify-between text-xs text-muted-foreground"><span className="flex items-center gap-1"><Users className="size-3.5" />账号池</span><span>{validAcc}/{accounts.length} 可用</span></div>
              <div className="space-y-1.5">
                {stats?.accounts.length ? stats.accounts.map((a) => (
                  <div key={a.id} className="flex items-center justify-between text-sm">
                    <span className="truncate">{a.uname ?? "未命名账号"}</span>
                    <StatusBadge label={a.status === "invalid" ? "已失效" : a.cooling ? "冷却中" : `${a.requests} 次`} tone={a.status === "invalid" ? "destructive" : a.cooling ? "warning" : "success"} />
                  </div>
                )) : <Button size="sm" variant="outline" className="w-full" onClick={() => go("accounts")}>扫码登录一个账号</Button>}
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader>
            <CardTitle>进行中</CardTitle>
            <CardDescription>{active.length ? "历史爬取与实时监听的实时进度" : "当前没有运行中的任务"}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {active.map((t) => {
              const st = taskStatus(t);
              const p = progress.get(t.id);
              const ratio = t.running === "round" ? (p?.ratio ?? 0) : t.ratio;
              return (
                <button key={t.id} onClick={() => go(`tasks/${t.id}`)} className="flex w-full items-center gap-3 rounded-xl p-2 text-left transition-colors hover:bg-muted/60">
                  <Cover src={t.cover} className="h-10 w-16 shrink-0 rounded-md" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2"><span className="truncate text-sm font-medium">{t.title}</span><StatusBadge {...st} /></div>
                    <div className="mt-1.5 flex items-center gap-2">
                      <Progress value={t.queued ? null : Math.round(ratio * 100)} size="sm" className="flex-1" />
                      <span className="w-28 shrink-0 truncate text-right text-[11px] text-muted-foreground tabular">
                        {t.running === "round" ? p?.label : t.history.cursor ? `→ ${t.history.cursor}` : t.queued ? "等待空闲账号" : ""}
                      </span>
                    </div>
                  </div>
                  <div className="w-16 text-right text-sm tabular">{fmtCompact(t.total)}</div>
                </button>
              );
            })}
            {monitors.length > 0 && (
              <div className="flex flex-wrap gap-2 border-t pt-3">
                {monitors.slice(0, 12).map((t) => (
                  <Badge key={t.id} variant="secondary" className="cursor-pointer" onClick={() => go(`tasks/${t.id}`)} dot={t.monitor.error ? "warning" : "success"} live={t.running === "round"}>
                    {t.title.slice(0, 16)} · {t.monitor.nextRoundAt ? fmtAgo(t.monitor.nextRoundAt) : "—"}
                  </Badge>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
        <Card className="lg:col-span-2">
          <CardHeader><CardTitle>实时日志</CardTitle></CardHeader>
          <CardContent><LogPanel lines={logs.slice(-120)} showTitle className="h-[300px]" /></CardContent>
        </Card>
      </div>
    </div>
  );
}

function Welcome({ noAccount }: { noAccount: boolean }) {
  return (
    <div className="relative overflow-hidden rounded-3xl border bg-gradient-to-br from-[var(--bili)]/10 via-background to-[var(--brand)]/10 px-6 py-16 md:px-12 md:py-24">
      <DanmakuSky rows={7} />
      <div className="relative max-w-2xl space-y-5">
        <Badge variant="outline" dot="info">3.0 · 历史全量 + 实时监听</Badge>
        <h1 className="text-3xl font-bold tracking-tight md:text-5xl">把每一条弹幕<br /><span className="text-gradient">在被刷掉之前</span>留下来</h1>
        <p className="text-muted-foreground md:text-lg">
          后向爬取用最少的请求拿到历史弹幕池能恢复的全部内容; 实时监听持续盯着弹幕池, B 站因为新屏蔽词把弹幕刷掉之前, 我们已经存好了.
          支持单视频、多P、合集、系列、收藏夹、番剧、课程, 粘贴链接即可.
        </p>
        <div className="flex flex-wrap gap-3">
          {noAccount && <Button size="lg" variant="outline" onClick={() => go("accounts")}>① 扫码登录 B 站</Button>}
          <Button size="lg" variant="shimmer" onClick={() => dispatchEvent(new Event("bdc:new-task"))}><Plus className="size-4" />{noAccount ? "② " : ""}新建任务<ArrowRight className="size-4" /></Button>
        </div>
        <div className={cn("grid gap-3 pt-4 sm:grid-cols-3")}>
          {[
            ["后向爬取", "按弹幕池最早时间跳日期, 而不是按天遍历"],
            ["实时监听", "自适应轮询, 发现删除立刻缩短间隔"],
            ["多账号池", "每个账号独立限速与冷却, 失效自动剔除"],
          ].map(([t, d]) => (
            <div key={t} className="rounded-2xl border bg-background/70 p-4 backdrop-blur">
              <div className="text-sm font-semibold">{t}</div>
              <div className="mt-1 text-xs text-muted-foreground">{d}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
