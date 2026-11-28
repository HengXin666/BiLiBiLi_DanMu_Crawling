import { useEffect, useState } from "react";
import { Radar, ShieldAlert, Zap } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle, Badge, Button, Switch, BarCompare, Progress, toast, cn } from "../../ui.ts";
import { useStore } from "../../lib/store.ts";
import { api } from "../../lib/api.ts";
import { go } from "../../lib/router.ts";
import { fmtAgo, fmtNum, fmtProgress, fmtTime, hexColor } from "../../lib/format.ts";
import { Cover, Empty, SectionTitle, Stat } from "../../components/bits.tsx";

interface Rescued { cid: number; id: string; content: string; ctime: number; progress: number; color: number; missingSince: number; title: string; taskId: string; cause: number | null }

export default function Monitor() {
  const tasks = useStore((s) => [...s.tasks.values()].filter((t) => t.monitor.enabled || t.monitor.rounds > 0));
  const progress = useStore((s) => s.progress);
  const [rescued, setRescued] = useState<Rescued[]>([]);
  const [sparks, setSparks] = useState<Record<string, { t: string; 新入库: number; B站删除: number }[]>>({});
  const deletedTotal = tasks.reduce((a, t) => a + t.deleted, 0);
  const roundsTotal = tasks.reduce((a, t) => a + t.monitor.rounds, 0);

  useEffect(() => { void api<Rescued[]>("/rescued?limit=60").then(setRescued); }, [deletedTotal]);
  useEffect(() => {
    for (const t of tasks) void api(`/tasks/${t.id}/analytics`).then((a: any) => setSparks((s) => ({ ...s, [t.id]: a.rounds.slice(-24).map((r: any) => ({ t: fmtTime(r.at).slice(11), 新入库: r.added, B站删除: r.deleted })) })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roundsTotal]);

  if (!tasks.length)
    return <Empty icon={Radar} title="没有正在监听的视频" desc="在任务里打开 '实时监听': 我们会按自适应间隔抓取实时弹幕池, 在 B 站刷盘 (新屏蔽词 / 删除) 之前把弹幕存下来." action={<Button onClick={() => go("tasks")}>去任务列表</Button>} />;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="监听中" value={tasks.filter((t) => t.monitor.enabled).length} icon={Radar} accent="text-success" />
        <Stat label="累计轮数" value={roundsTotal} />
        <Stat label="B站已删除, 本地已保存" value={deletedTotal} icon={ShieldAlert} accent="text-destructive" />
        <Stat label="被挤出池子" value={tasks.reduce((a, t) => a + t.evicted, 0)} hint="池满被新弹幕顶掉, 本地仍保留" />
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
                    <Cover src={t.cover} className="h-12 w-20 shrink-0 cursor-pointer rounded-lg" />
                    <div className="min-w-0 flex-1 cursor-pointer" onClick={() => go(`tasks/${t.id}`)}>
                      <div className="line-clamp-2 text-sm font-medium">{t.title}</div>
                      <div className="mt-1 flex flex-wrap gap-1.5">
                        <Badge variant="outline" dot={t.monitor.error ? "warning" : t.monitor.enabled ? "success" : "muted"} live={busy}>
                          {busy ? "抓取中" : t.monitor.enabled ? `每 ${Math.round(t.monitor.interval / 60)} 分钟` : "已关闭"}
                        </Badge>
                        {t.deleted > 0 && <Badge variant="destructive">B站已删 {fmtNum(t.deleted)}</Badge>}
                      </div>
                    </div>
                    <Switch size="sm" checked={t.monitor.enabled} onCheckedChange={(v) => api(`/tasks/${t.id}/monitor`, { body: { enabled: v } })} />
                  </div>
                  {sparks[t.id]?.length ? (
                    <div>
                      <div className="mb-1 text-[11px] text-muted-foreground">最近 {sparks[t.id].length} 轮: 每轮新入库 / B站删除 (条)</div>
                      <BarCompare data={sparks[t.id]} x="t" series={[{ key: "新入库", label: "新入库" }, { key: "B站删除", label: "B站删除", color: "var(--destructive)" }]} height={130} legend={false} />
                    </div>
                  ) : <div className="py-6 text-center text-xs text-muted-foreground">等待第一轮完成</div>}
                  {busy ? <Progress value={Math.round((p?.ratio ?? 0) * 100)} size="sm" /> : (
                    <div className="flex items-center justify-between text-xs text-muted-foreground">
                      <span>上轮 +{fmtNum(t.monitor.lastAdded)} · {fmtAgo(t.monitor.lastRoundAt)}</span>
                      <span className="flex items-center gap-2">
                        下轮 {t.monitor.enabled ? fmtAgo(t.monitor.nextRoundAt) : "—"}
                        {t.monitor.enabled && <Button size="icon-xs" variant="ghost" onClick={() => api(`/tasks/${t.id}/monitor/now`, { body: {} }).then(() => toast.success("已开始抓取"))}><Zap className="size-3" /></Button>}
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
          <CardTitle className="flex items-center gap-2"><ShieldAlert className="size-4 text-destructive" />B站已删除的弹幕</CardTitle>
          <CardDescription>B 站那边已经没有了, 本地一直保留 (最近 60 条). 删除原因 B 站不公开, 标签为推测</CardDescription>
        </CardHeader>
        <CardContent>
          {rescued.length ? (
            <div className="divide-y rounded-xl border">
              {rescued.map((r) => (
                <div key={r.cid + r.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                  <span className="size-2.5 shrink-0 rounded-full border" style={{ background: hexColor(r.color) }} />
                  <span className="min-w-0 flex-1 break-all">{r.content}</span>
                  <Badge variant={r.cause === 1 ? "destructive" : "secondary"} className="shrink-0">{r.cause === 1 ? "疑似系统和谐" : r.cause === 2 ? "疑似用户/UP 删除" : "待判定"}</Badge>
                  <button className="max-w-[200px] shrink-0 truncate text-xs text-muted-foreground hover:text-foreground" onClick={() => go(`tasks/${r.taskId}`)}>{r.title} · {fmtProgress(r.progress)}</button>
                  <span className={cn("w-36 shrink-0 text-right text-xs text-muted-foreground tabular")}>消失于 {fmtTime(r.missingSince)}</span>
                </div>
              ))}
            </div>
          ) : <div className="py-8 text-center text-sm text-muted-foreground">还没有检测到 B 站删除弹幕. 监听需要几轮才能确认删除 (避免误判).</div>}
        </CardContent>
      </Card>
    </div>
  );
}
