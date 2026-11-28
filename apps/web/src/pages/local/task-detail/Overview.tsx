import { useMemo } from "react";
import { MessagesSquare } from "lucide-react";
import { HeatCalendar, AreaTrend, BarCompare, Donut, Skeleton } from "../../../ui.ts";
import { fmtCompact, fmtProgress, MODE_LABEL } from "../../../lib/format.ts";
import type { Analytics } from "../../../lib/types.ts";
import { Empty } from "../../../components/bits.tsx";
import { ChartCard, RankList } from "./parts.tsx";

export function Overview({ an }: { an: Analytics | null }) {
  const daily = useMemo(() => Object.fromEntries((an?.daily ?? []).map((r) => [r.d, r.n])), [an]);
  const monthly = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of an?.daily ?? []) m.set(r.d.slice(0, 7), (m.get(r.d.slice(0, 7)) ?? 0) + r.n);
    return [...m].map(([month, n]) => ({ month, n }));
  }, [an]);
  const end = an?.daily.length ? new Date(an.daily.at(-1)!.d) : undefined;
  if (!an)
    return (
      <div className="grid gap-4 lg:grid-cols-2">
        <Skeleton className="h-72" />
        <Skeleton className="h-72" />
      </div>
    );
  if (!an.daily.length)
    return (
      <Empty
        icon={MessagesSquare}
        title="还没有弹幕"
        desc="开始爬取后这里会出现弹幕分布, 高能进度条, 活跃时段等可视化."
      />
    );
  return (
    <div className="grid gap-4 lg:grid-cols-6">
      <ChartCard title="每日弹幕热力" desc="按北京时间发送日" className="lg:col-span-6">
        <HeatCalendar values={daily} end={end} weeks={53} unit="条" label="弹幕" />
      </ChartCard>
      <ChartCard
        title="弹幕随时间 (条/月)"
        desc="按发送月份汇总, 能看出这个视频的几次考古热潮"
        className="lg:col-span-4"
      >
        <AreaTrend
          data={monthly}
          x="month"
          series={[{ key: "n", label: "弹幕数" }]}
          height={240}
          valueFormatter={(v) => `${fmtCompact(v)} 条`}
        />
      </ChartCard>
      <ChartCard title="弹幕来源" className="lg:col-span-2">
        <Donut
          data={an.sources.map((s) => ({ key: String(s.source), label: s.label, value: s.n }))}
          centerLabel="来源"
        />
      </ChartCard>
      <ChartCard
        title="高能进度条 (条)"
        desc={`视频内各时间点的弹幕数, 每格 ${fmtProgress(an.density.binMs)}`}
        className="lg:col-span-4"
      >
        <BarCompare
          data={an.density.bins.map((b) => ({ t: fmtProgress(b.b * an.density.binMs), n: b.n }))}
          x="t"
          series={[{ key: "n", label: "弹幕" }]}
          height={220}
        />
      </ChartCard>
      <ChartCard title="弹幕类型" className="lg:col-span-2">
        <Donut
          data={an.modes.map((m) => ({
            key: String(m.mode),
            label: MODE_LABEL[m.mode] ?? `类型${m.mode}`,
            value: m.n,
          }))}
          centerLabel="类型"
        />
      </ChartCard>
      <ChartCard title="活跃时段 (条)" desc="一天中各小时的发送量 (北京时间)" className="lg:col-span-2">
        <BarCompare
          data={Array.from({ length: 24 }, (_, h) => ({ h: `${h}时`, n: an.hours.find((x) => x.h === h)?.n ?? 0 }))}
          x="h"
          series={[{ key: "n", label: "弹幕" }]}
          height={220}
        />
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
