import { useEffect, useMemo, useState } from "react";
import { MessagesSquare, Sparkles, ShieldAlert, Radar, Plus, ArrowRight, Activity } from "lucide-react";
import { AreaTrend, Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, cn } from "../../ui.ts";
import { useStore } from "../../lib/store.ts";
import { api } from "../../lib/api.ts";
import { go } from "../../lib/router.ts";
import { fmtCompact, fmtNum } from "../../lib/format.ts";
import { DanmakuSky, LogPanel, Stat } from "../../components/bits.tsx";
import { RequestChart } from "../../components/RequestChart.tsx";
import { TaskTree } from "../../components/TaskTree.tsx";

export default function Dashboard() {
  const stats = useStore((s) => s.stats);
  const tasks = useStore((s) => [...s.tasks.values()]);
  const groups = useStore((s) => s.groups);
  const logs = useStore((s) => s.logs);
  const progress = useStore((s) => s.progress);
  const accounts = useStore((s) => s.accounts);
  const [daily, setDaily] = useState<{ sent: { d: string; n: number }[]; caught: { d: string; n: number }[] } | null>(
    null,
  );
  useEffect(() => {
    void api("/stats/daily?days=120").then(setDaily);
  }, [Math.floor((stats?.total ?? 0) / 500)]);

  const series = useMemo(() => {
    if (!daily) return [];
    const m = new Map<string, { d: string; sent: number; caught: number }>();
    for (const r of daily.sent) m.set(r.d, { d: r.d, sent: r.n, caught: 0 });
    for (const r of daily.caught) m.set(r.d, { ...(m.get(r.d) ?? { d: r.d, sent: 0, caught: 0 }), caught: r.n });
    return [...m.values()].sort((a, b) => a.d.localeCompare(b.d)).map((r) => ({ ...r, d: r.d.slice(5) }));
  }, [daily]);

  const active = tasks.filter((t) => t.running || t.queued || t.monitor.enabled);
  const validAcc = accounts.filter((a) => a.status !== "invalid").length;
  if (tasks.length === 0) return <Welcome noAccount={validAcc === 0} />;

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label="已保存弹幕"
          value={stats?.total}
          icon={MessagesSquare}
          hint={`${fmtNum(stats?.cids)} 个分P · 今天新入库 ${fmtNum(stats?.addedToday)}`}
          accent="text-[var(--bili)]"
        />
        <Stat label="神弹幕 (高级/代码/BAS)" value={stats?.advanced} icon={Sparkles} accent="text-amber-500" />
        <Stat
          label="B站已删除, 本地已保存"
          value={stats?.deleted}
          icon={ShieldAlert}
          hint="实时监听发现 B 站删掉的弹幕"
          accent="text-destructive"
        />
        <Stat
          label="实时监听中"
          value={stats?.monitoring}
          icon={Radar}
          hint={`${stats?.historyRunning ?? 0} 个在爬历史, ${stats?.queued ?? 0} 个排队`}
          accent="text-success"
        />
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Activity className="size-4" />
              请求量
            </CardTitle>
            <CardDescription>
              最近 30 分钟, 每分钟请求次数 (按账号堆叠, 灰色为匿名), 粉线为累计 (右轴). 平均响应 {stats?.avgMs ?? 0} ms
            </CardDescription>
          </CardHeader>
          <CardContent>
            <RequestChart minutes={30} height={250} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>近 120 天弹幕</CardTitle>
            <CardDescription>蓝: 按弹幕发送日期统计; 粉: 按本地抓到的日期统计 (单位: 条)</CardDescription>
          </CardHeader>
          <CardContent>
            {series.length ? (
              <AreaTrend
                data={series}
                x="d"
                height={250}
                valueFormatter={(v) => `${fmtCompact(v)} 条`}
                series={[
                  { key: "sent", label: "按发送日" },
                  { key: "caught", label: "按抓到日", color: "#fb7299" },
                ]}
              />
            ) : (
              <div className="grid h-[250px] place-items-center text-sm text-muted-foreground">最近 120 天没有弹幕</div>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 xl:grid-cols-5">
        <Card className="xl:col-span-3">
          <CardHeader>
            <CardTitle>进行中</CardTitle>
            <CardDescription>
              正在爬历史、排队、或在实时监听的任务, 按 收藏夹/合集 → 稿件 → 分P 聚合. 点分P进入详情
            </CardDescription>
          </CardHeader>
          <CardContent>
            {active.length ? (
              <div className="max-h-[420px] overflow-auto pr-1">
                <TaskTree tasks={active} groups={groups} progress={progress} defaultOpen="all" />
              </div>
            ) : (
              <div className="flex flex-col items-center gap-2 py-10 text-sm text-muted-foreground">
                没有运行中的任务
                <Button size="sm" variant="outline" onClick={() => go("tasks")}>
                  去任务列表
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
        <Card className="flex flex-col xl:col-span-2">
          <CardHeader>
            <CardTitle>实时日志</CardTitle>
            <CardDescription>所有任务的最新动态</CardDescription>
          </CardHeader>
          <CardContent className="min-h-0 flex-1">
            <LogPanel lines={logs.slice(-150)} showTitle className="h-[420px]" />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function Welcome({ noAccount }: { noAccount: boolean }) {
  return (
    <div className="relative overflow-hidden rounded-3xl border bg-gradient-to-br from-[var(--bili)]/10 via-background to-[var(--brand)]/10">
      <img
        src="./hero.webp"
        alt=""
        className="pointer-events-none absolute inset-y-0 right-0 hidden h-full w-auto object-cover opacity-90 lg:block [mask-image:linear-gradient(to_right,transparent,black_30%)]"
      />
      <DanmakuSky rows={6} className="lg:right-1/2" />
      <div className="relative max-w-xl space-y-5 px-6 py-16 md:px-12 md:py-20">
        <Badge variant="outline" dot="info">
          3.0 · 历史全量 + 实时监听
        </Badge>
        <h1 className="text-3xl font-bold tracking-tight md:text-5xl">
          把每一条弹幕
          <br />
          <span className="text-gradient">在被刷掉之前</span>留下来
        </h1>
        <p className="text-muted-foreground md:text-lg">
          先用后向爬取拿到历史弹幕池能恢复的全部内容, 再持续监听实时弹幕池 —— B 站因为新屏蔽词把弹幕刷掉之前,
          我们已经存好了.
        </p>
        <div className="flex flex-wrap gap-3">
          {noAccount && (
            <Button size="lg" variant="outline" onClick={() => go("accounts")}>
              ① 扫码登录 B 站
            </Button>
          )}
          <Button size="lg" variant="shimmer" onClick={() => dispatchEvent(new Event("bdc:new-task"))}>
            <Plus className="size-4" />
            {noAccount ? "② " : ""}新建任务
            <ArrowRight className="size-4" />
          </Button>
          <Button size="lg" variant="ghost" onClick={() => go("about")}>
            它是怎么工作的?
          </Button>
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
