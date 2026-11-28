import { useEffect, useState } from "react";
import { ComboChart } from "../ui.ts";
import { api } from "../lib/api.ts";
import type { RequestSeries } from "../lib/types.ts";

const COLORS = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)", "var(--chart-5)", "#fb7299"];

/** 每分钟请求数: 每个账号一种颜色 (堆叠柱), 加一条累计线 (右轴) */
export function RequestChart({
  minutes = 30,
  height = 240,
  tick,
}: {
  minutes?: number;
  height?: number;
  tick?: unknown;
}) {
  const [d, setD] = useState<RequestSeries | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () =>
      api<RequestSeries>(`/stats/requests?minutes=${minutes}`)
        .then((x) => alive && setD(x))
        .catch(() => {});
    void load();
    const h = setInterval(load, 15_000);
    return () => {
      alive = false;
      clearInterval(h);
    };
  }, [minutes, tick]);
  if (!d) return <div style={{ height }} className="animate-pulse rounded-xl bg-muted/40" />;
  const accounts = d.accounts.length ? d.accounts : ["请求"];
  return (
    <ComboChart
      data={d.rows}
      x="t"
      stacked
      height={height}
      bars={accounts.map((a, i) => ({
        key: a,
        label: a,
        color: a === "匿名" ? "var(--muted-foreground)" : COLORS[i % COLORS.length],
      }))}
      lines={[{ key: "累计", label: `累计 (${minutes} 分钟)`, color: "#fb7299" }]}
      barFormatter={(v) => String(Math.round(v))}
      lineFormatter={(v) => String(Math.round(v))}
    />
  );
}
