import { Radar } from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  AreaTrend,
  BarCompare,
  Donut,
  Badge,
  Alert,
  AlertTitle,
  AlertDescription,
} from "../../../ui.ts";
import { fmtAgo, fmtCompact, fmtTime } from "../../../lib/format.ts";
import type { Analytics } from "../../../lib/types.ts";
import { Stat, Empty } from "../../../components/bits.tsx";
import { ChartCard, Pending } from "./parts.tsx";

export function MonitorTab({ an, t }: { an: Analytics | null; t: any }) {
  const rounds = an?.rounds ?? [];
  const data = rounds.map((r) => ({
    at: fmtTime(r.at).slice(5),
    added: r.added,
    deleted: r.deleted,
    local: r.localCount,
    bili: r.biliCount,
    interval: Math.round(r.interval / 60),
  }));
  if (!t.monitor.enabled && !rounds.length)
    return (
      <Empty
        icon={Radar}
        title="还没有开启实时监听"
        desc="开启后会按自适应间隔抓取实时弹幕池, 把新弹幕立刻存下来, 并检测哪些弹幕被 B 站删除或被新屏蔽词刷掉."
      />
    );
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-4">
        <Stat label="已监听轮数" value={t.monitor.rounds} />
        <Stat
          label="当前间隔 (分钟)"
          value={Math.round(t.monitor.interval / 60)}
          hint={
            t.monitor.planReason ??
            `范围 ${Math.round(t.monitor.minInterval / 60)} 分钟 – ${Math.round(t.monitor.maxInterval / 3600)} 小时`
          }
        />
        <Stat label="上一轮新增" value={t.monitor.lastAdded} hint={fmtAgo(t.monitor.lastRoundAt)} />
        <Stat label="下一轮" value={null} hint={t.monitor.enabled ? fmtAgo(t.monitor.nextRoundAt) : "已关闭"} />
      </div>
      {t.monitor.error && (
        <Alert variant="warning">
          <AlertTitle>上一轮出错: {t.monitor.error.message}</AlertTitle>
          <AlertDescription>会自动退避重试.</AlertDescription>
        </Alert>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        <ChartCard
          title="每轮新入库 / B站删除 (条)"
          desc="新入库 = 本地以前没有的弹幕; B站删除 = 之前在池里、连续多轮都不见了 (判定方法见下方)"
        >
          {data.length ? (
            <BarCompare
              data={data}
              x="at"
              series={[
                { key: "added", label: "新入库" },
                { key: "deleted", label: "B站删除", color: "var(--destructive)" },
              ]}
              height={240}
            />
          ) : (
            <Pending />
          )}
        </ChartCard>
        <ChartCard
          title="本地 vs B 站显示总数 (条)"
          desc="B 站显示的是当前池容量内的数量; 本地累计超过它的部分, 就是被挤出 / 被删掉但我们留下的"
        >
          {data.length ? (
            <AreaTrend
              data={data}
              x="at"
              series={[
                { key: "local", label: "本地" },
                { key: "bili", label: "B站显示", color: "#fb7299" },
              ]}
              height={240}
              valueFormatter={fmtCompact}
            />
          ) : (
            <Pending />
          )}
        </ChartCard>
      </div>
      <DeletionAnalysis an={an} />
    </div>
  );
}

export function DeletionAnalysis({ an }: { an: Analytics | null }) {
  const c = an?.causes ?? [];
  const sys = c.filter((x) => x.kind === 1 && x.cause === 1).reduce((a, b) => a + b.n, 0);
  const user = c.filter((x) => x.kind === 1 && x.cause !== 1).reduce((a, b) => a + b.n, 0);
  const evicted = c.filter((x) => x.kind === 2).reduce((a, b) => a + b.n, 0);
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card className="lg:col-span-1">
        <CardHeader>
          <CardTitle>消失的弹幕, 本地全部保留</CardTitle>
          <CardDescription>B 站不提供删除原因, 以下为推测</CardDescription>
        </CardHeader>
        <CardContent>
          {sys + user + evicted ? (
            <Donut
              data={[
                { key: "sys", label: "疑似系统和谐", value: sys, color: "var(--destructive)" },
                { key: "user", label: "零星删除 (疑似用户/UP)", value: user, color: "var(--warning)" },
                { key: "ev", label: "池满挤出", value: evicted, color: "var(--muted-foreground)" },
              ]}
              centerLabel="消失"
            />
          ) : (
            <div className="py-10 text-center text-sm text-muted-foreground">还没有检测到消失的弹幕</div>
          )}
        </CardContent>
      </Card>
      <Card className="lg:col-span-2">
        <CardHeader>
          <CardTitle>疑似屏蔽词</CardTitle>
          <CardDescription>在 "B站已删除" 里出现频率远高于全部弹幕的 2 字片段, 数值为倍数</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-sm text-muted-foreground">
          {an?.keywords?.length ? (
            <div className="flex flex-wrap gap-2">
              {an.keywords.map((k) => (
                <Badge key={k.word} variant="outline" className="text-sm">
                  {k.word}
                  <span className="ml-1 text-[11px] text-muted-foreground">
                    ×{k.lift.toFixed(0)} · {k.n}条
                  </span>
                </Badge>
              ))}
            </div>
          ) : (
            <div>被删除的弹幕少于 3 条, 还看不出规律.</div>
          )}
          <div className="rounded-xl bg-muted/40 p-3 text-xs leading-5">
            <b className="text-foreground">怎么判定 "被删除"</b>: 实时池每次只返回池里的一部分, 所以一轮没看到不算.
            我们按每轮的返回率累计 "它其实还在却一直没被返回" 的概率, 低于十万分之一且连续缺席至少 4 轮才判定消失.
            比分段里现存最早的弹幕还新却消失了的, 不可能是池满被挤出, 记为 <b className="text-foreground">B站删除</b>;
            其余记为 <b className="text-foreground">挤出</b>. 同一轮一下子删了 3 条以上,
            或者和最近被删的弹幕共用同一个词, 标为 <b className="text-foreground">疑似系统和谐</b>; 零星一条标为{" "}
            <b className="text-foreground">疑似用户/UP 主动删除</b>.
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
