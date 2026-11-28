import { Card, CardContent, CardDescription, CardHeader, CardTitle, cn } from "../../../ui.ts";
import { fmtNum } from "../../../lib/format.ts";

export function ChartCard({
  title,
  desc,
  children,
  className,
}: {
  title: string;
  desc?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {desc && <CardDescription>{desc}</CardDescription>}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

export function RankList({ items, mono }: { items: { label: string; n: number }[]; mono?: boolean }) {
  const max = items[0]?.n ?? 1;
  return (
    <div className="space-y-1.5">
      {items.slice(0, 10).map((it, i) => (
        <div key={i} className="relative overflow-hidden rounded-md px-2 py-1 text-sm">
          <div
            className="absolute inset-y-0 left-0 rounded-md bg-[var(--brand)]/10"
            style={{ width: `${(it.n / max) * 100}%` }}
          />
          <div className="relative flex justify-between gap-2">
            <span className={cn("truncate", mono && "font-mono text-xs")}>{it.label}</span>
            <span className="shrink-0 tabular text-muted-foreground">{fmtNum(it.n)}</span>
          </div>
        </div>
      ))}
    </div>
  );
}

export const Mini = ({ k, v, hint }: { k: string; v: React.ReactNode; hint?: string }) => (
  <div className="rounded-xl border p-3">
    <div className="text-[11px] text-muted-foreground">{k}</div>
    <div className="mt-0.5 text-lg font-semibold tabular">{v}</div>
    {hint && <div className="text-[11px] text-success">{hint}</div>}
  </div>
);

export const Pending = () => <div className="py-16 text-center text-sm text-muted-foreground">等待第一轮完成…</div>;
export const Row = ({ k, v }: { k: string; v: React.ReactNode }) => (
  <div className="flex justify-between gap-3">
    <span className="text-muted-foreground">{k}</span>
    <span className="text-right tabular">{v}</span>
  </div>
);
