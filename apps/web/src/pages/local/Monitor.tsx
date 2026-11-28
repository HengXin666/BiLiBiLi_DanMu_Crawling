import { useEffect, useState } from "react";
import { Radar, ShieldAlert, Zap } from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Badge,
  Button,
  Switch,
  BarCompare,
  Progress,
  toast,
  cn,
} from "../../ui.ts";
import { useStore } from "../../lib/store.ts";
import { Gauge as GaugeChart } from "../../ui.ts";
import { Hint } from "../../components/bits.tsx";
import { api } from "../../lib/api.ts";
import { go } from "../../lib/router.ts";
import { fmtAgo, fmtNum, fmtProgress, fmtTime, hexColor } from "../../lib/format.ts";
import { Cover, Empty, SectionTitle, Stat } from "../../components/bits.tsx";

interface Rescued {
  cid: number;
  id: string;
  content: string;
  ctime: number;
  progress: number;
  color: number;
  missingSince: number;
  title: string;
  taskId: string;
  cause: number | null;
}

export default function Monitor() {
  const tasks = useStore((s) => [...s.tasks.values()].filter((t) => t.monitor.enabled || t.monitor.rounds > 0));
  const progress = useStore((s) => s.progress);
  const [rescued, setRescued] = useState<Rescued[]>([]);
  const [sparks, setSparks] = useState<Record<string, { t: string; 新入库: number; B站删除: number }[]>>({});
  const deletedTotal = tasks.reduce((a, t) => a + t.deleted, 0);
  const roundsTotal = tasks.reduce((a, t) => a + t.monitor.rounds, 0);
  const stats = useStore((s) => s.stats);

  useEffect(() => {
    void api<Rescued[]>("/rescued?limit=60").then(setRescued);
  }, [deletedTotal]);
  useEffect(() => {
    for (const t of tasks)
      void api(`/tasks/${t.id}/analytics`).then((a: any) =>
        setSparks((s) => ({
          ...s,
          [t.id]: a.rounds
            .slice(-24)
            .map((r: any) => ({ t: fmtTime(r.at).slice(11), 新入库: r.added, B站删除: r.deleted })),
        })),
      );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roundsTotal]);

  if (!tasks.length)
    return (
      <Empty
        icon={Radar}
        title="没有正在监听的视频"
        desc="在任务里打开 '实时监听': 我们会按自适应间隔抓取实时弹幕池, 在 B 站刷盘 (新屏蔽词 / 删除) 之前把弹幕存下来."
        action={<Button onClick={() => go("tasks")}>去任务列表</Button>}
      />
    );

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="监听中" value={tasks.filter((t) => t.monitor.enabled).length} icon={Radar} accent="text-success" />
        <Stat label="累计轮数" value={roundsTotal} />
        <Stat label="B站已删除, 本地已保存" value={deletedTotal} icon={ShieldAlert} accent="text-destructive" />
        <Stat label="被挤出池子" value={tasks.reduce((a, t) => a + t.evicted, 0)} hint="池满被新弹幕顶掉, 本地仍保留" />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              请求预算{" "}
              <Hint>
                实时监听 + 订阅扫描共用一个每小时预算 (设置里可改). 预计超出时, 所有视频的间隔按同一比例放大;
                到期的轮次排队执行, 不会集中在同一时刻.
              </Hint>
            </CardTitle>
            <CardDescription>
              预计 {fmtNum(stats?.projectedPerHour ?? 0)} 次/小时, 预算 {fmtNum(stats?.requestBudget ?? 0)} 次/小时
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col items-center">
            <GaugeChart
              value={Math.min(
                150,
                Math.round(((stats?.projectedPerHour ?? 0) / Math.max(1, stats?.requestBudget ?? 1)) * 100),
              )}
              max={150}
              format={(v) => `${Math.round(v)}%`}
              size={150}
              bands={[
                { to: 80, color: "var(--success)" },
                { to: 100, color: "var(--warning)" },
                { to: 150, color: "var(--destructive)" },
              ]}
            />
            <div className="text-xs text-muted-foreground">
              {(stats?.loadFactor ?? 1) > 1 ? `超出预算, 间隔已统一放大 ${stats?.loadFactor} 倍` : "在预算内"}
            </div>
          </CardContent>
        </Card>
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              学到的时段曲线{" "}
              <Hint>
                所有监听视频合起来学到的 "每个整点的弹幕到达倍数" (1 = 全天平均). 凌晨低、午饭和晚上高;
                每个视频再叠加自己的曲线和热度.
              </Hint>
            </CardTitle>
            <CardDescription>北京时间, 倍数越高, 那个时段的间隔越短</CardDescription>
          </CardHeader>
          <CardContent>
            <BarCompare
              data={(stats?.profile ?? []).map((v, h) => ({ t: `${h}时`, 倍数: Number(v.toFixed(2)) }))}
              x="t"
              series={[{ key: "倍数", label: "到达倍数" }]}
              height={170}
              legend={false}
            />
          </CardContent>
        </Card>
      </div>

      <div>
        <SectionTitle>监听中的视频</SectionTitle>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {tasks.map((t) => {
            const p = progress.get(t.id);
            const busy = t.running === "round";
            return (
              <Card key={t.id} effect={busy ? "beam" : "none"} className="gap-3 py-4">
                <CardContent className="space-y-3 px-4">
                  <div className="flex items-start gap-3">
                    <Cover src={t.cover} size="md" className="cursor-pointer" />
                    <div className="min-w-0 flex-1 cursor-pointer" onClick={() => go(`tasks/${t.id}`)}>
                      <div className="line-clamp-2 text-sm font-medium">{t.title}</div>
                      <div className="mt-1 flex flex-wrap gap-1.5">
                        <Badge
                          variant="outline"
                          dot={t.monitor.error ? "warning" : t.monitor.enabled ? "success" : "muted"}
                          live={busy}
                        >
                          {busy
                            ? "抓取中"
                            : t.monitor.enabled
                              ? `当前间隔 ${t.monitor.interval >= 3600 ? `${(t.monitor.interval / 3600).toFixed(1)} 小时` : `${Math.round(t.monitor.interval / 60)} 分钟`}`
                              : "已关闭"}
                        </Badge>
                        {t.deleted > 0 && <Badge variant="destructive">B站已删 {fmtNum(t.deleted)}</Badge>}
                      </div>
                    </div>
                    <Switch
                      size="sm"
                      checked={t.monitor.enabled}
                      onCheckedChange={(v) => api(`/tasks/${t.id}/monitor`, { body: { enabled: v } })}
                    />
                  </div>
                  {sparks[t.id]?.length ? (
                    <div>
                      <div className="mb-1 text-[11px] text-muted-foreground">
                        最近 {sparks[t.id].length} 轮: 每轮新入库 / B站删除 (条)
                      </div>
                      <BarCompare
                        data={sparks[t.id]}
                        x="t"
                        series={[
                          { key: "新入库", label: "新入库" },
                          { key: "B站删除", label: "B站删除", color: "var(--destructive)" },
                        ]}
                        height={130}
                        legend={false}
                      />
                    </div>
                  ) : (
                    <div className="py-6 text-center text-xs text-muted-foreground">等待第一轮完成</div>
                  )}
                  {busy ? (
                    <Progress value={Math.round((p?.ratio ?? 0) * 100)} size="sm" />
                  ) : (
                    <div className="flex items-center justify-between text-xs text-muted-foreground">
                      <span className="min-w-0 truncate" title={t.monitor.planReason}>
                        {t.monitor.planRate != null ? `≈${t.monitor.planRate.toFixed(1)} 条/时 · ` : ""}上轮 +
                        {fmtNum(t.monitor.lastAdded)} · {fmtAgo(t.monitor.lastRoundAt)}
                      </span>
                      <span className="flex items-center gap-2">
                        下轮 {t.monitor.enabled ? fmtAgo(t.monitor.nextRoundAt) : "—"}
                        {t.monitor.enabled && (
                          <Button
                            size="icon-xs"
                            variant="ghost"
                            onClick={() =>
                              api(`/tasks/${t.id}/monitor/now`, { body: {} }).then(() => toast.success("已开始抓取"))
                            }
                          >
                            <Zap className="size-3" />
                          </Button>
                        )}
                      </span>
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShieldAlert className="size-4 text-destructive" />
            B站已删除的弹幕
          </CardTitle>
          <CardDescription>
            B 站那边已经没有了, 本地一直保留 (最近 60 条). 删除原因 B 站不公开, 标签为推测
          </CardDescription>
        </CardHeader>
        <CardContent>
          {rescued.length ? (
            <div className="divide-y rounded-xl border">
              {rescued.map((r) => (
                <div key={r.cid + r.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                  <span className="size-2.5 shrink-0 rounded-full border" style={{ background: hexColor(r.color) }} />
                  <span className="min-w-0 flex-1 break-all">{r.content}</span>
                  <Badge variant={r.cause === 1 ? "destructive" : "secondary"} className="shrink-0">
                    {r.cause === 1 ? "疑似系统和谐" : r.cause === 2 ? "疑似用户/UP 删除" : "待判定"}
                  </Badge>
                  <button
                    className="max-w-[200px] shrink-0 truncate text-xs text-muted-foreground hover:text-foreground"
                    onClick={() => go(`tasks/${r.taskId}`)}
                  >
                    {r.title} · {fmtProgress(r.progress)}
                  </button>
                  <span className={cn("w-36 shrink-0 text-right text-xs text-muted-foreground tabular")}>
                    消失于 {fmtTime(r.missingSince)}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div className="py-8 text-center text-sm text-muted-foreground">
              还没有检测到 B 站删除弹幕. 监听需要几轮才能确认删除 (避免误判).
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
