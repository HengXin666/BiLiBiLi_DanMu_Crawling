import { CalendarRange } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle, ComboChart } from "../../../ui.ts";
import { fmtNum, fmtTime } from "../../../lib/format.ts";
import type { Analytics } from "../../../lib/types.ts";
import { Empty, Hint } from "../../../components/bits.tsx";
import { ChartCard, Mini } from "./parts.tsx";

export function HistoryTab({ an, t }: { an: Analytics | null; t: any }) {
  const steps = an?.steps ?? [];
  const now = Math.floor(Date.now() / 1000);
  const R = t.history.range[1] || now;
  const L = t.history.range[0] || (t.minCtime ? t.minCtime - 86400 : R - 365 * 86400);
  const cursorTs = t.history.cursor
    ? Date.parse(`${t.history.cursor}T00:00:00+08:00`) / 1000
    : t.history.completedOnce
      ? L
      : R;
  const pos = Math.min(100, Math.max(0, ((R - cursorTs) / Math.max(1, R - L)) * 100));
  const rows = steps.map((s, i) => {
    const prev = steps[i - 1];
    const jump = prev ? Math.round((Date.parse(prev.date) - Date.parse(s.date)) / 86400000) : 0;
    return { date: s.date, fetched: s.fetched, added: s.added, jump };
  });
  const totalSpanDays =
    steps.length > 1 ? Math.round((Date.parse(steps[0].date) - Date.parse(steps.at(-1)!.date)) / 86400000) : 0;
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            历史后向爬取{" "}
            <Hint>
              请求某天的历史弹幕, 得到的是 "那天结束时的弹幕池快照". 取快照里最早一条非保护弹幕的日期作为下一跳;
              仍是同一天就退一天. 一直跳到快照为空或越过左边界.
            </Hint>
          </CardTitle>
          <CardDescription>从右边界 (现在) 往左跳, 游标走到左边界即完成</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div>
            <div className="relative h-10 rounded-xl bg-muted/60">
              <div
                className="absolute inset-y-0 right-0 rounded-xl bg-gradient-to-l from-[var(--brand)]/70 to-[#fb7299]/60 transition-all duration-700"
                style={{ width: `${pos}%` }}
              />
              {steps.map((s, i) => {
                const ts = Date.parse(`${s.date}T00:00:00+08:00`) / 1000;
                const x = ((R - ts) / Math.max(1, R - L)) * 100;
                return x >= 0 && x <= 100 ? (
                  <div
                    key={i}
                    className="absolute top-1 h-8 w-px bg-background/80"
                    style={{ right: `${x}%` }}
                    title={`${s.date} 快照 ${s.fetched} 条, 新增 ${s.added}`}
                  />
                ) : null;
              })}
              {t.history.cursor && (
                <div className="absolute -top-1 h-12 w-1 rounded-full bg-foreground" style={{ right: `${pos}%` }} />
              )}
            </div>
            <div className="mt-1.5 flex justify-between text-[11px] text-muted-foreground tabular">
              <span>左边界 {fmtTime(L, false)}</span>
              <span>
                {t.history.cursor ? `游标 ${t.history.cursor}` : t.history.completedOnce ? "已完成" : "未开始"}
              </span>
              <span>右边界 {t.history.range[1] ? fmtTime(R, false) : "现在"}</span>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Mini k="请求过的日期" v={fmtNum(t.history.requests)} />
            <Mini k="覆盖跨度" v={totalSpanDays ? `${fmtNum(totalSpanDays)} 天` : "—"} />
            <Mini k="平均每步跳" v={steps.length > 1 ? `${(totalSpanDays / (steps.length - 1)).toFixed(1)} 天` : "—"} />
            <Mini
              k="按天爬需要"
              v={totalSpanDays ? `${fmtNum(totalSpanDays)} 次` : "—"}
              hint={
                totalSpanDays && steps.length
                  ? `省下 ${Math.max(0, Math.round((1 - steps.length / totalSpanDays) * 100))}%`
                  : undefined
              }
            />
          </div>
        </CardContent>
      </Card>
      {steps.length ? (
        <div className="grid gap-4 lg:grid-cols-5">
          <ChartCard
            title="每一步"
            desc="柱: 本步新增弹幕 (左轴, 条); 线: 本步跳过的天数 (右轴, 天). 跳得越远越省请求"
            className="lg:col-span-3"
          >
            <ComboChart
              data={rows}
              x="date"
              bars={[{ key: "added", label: "新增 (条)" }]}
              lines={[{ key: "jump", label: "跳过 (天)", color: "#fb7299" }]}
              height={280}
              barFormatter={(v) => `${Math.round(v)} 条`}
              lineFormatter={(v) => `${Math.round(v)} 天`}
            />
          </ChartCard>
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle>爬取记录</CardTitle>
              <CardDescription>最近 {rows.length} 步, 最新在上</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="max-h-[300px] overflow-auto rounded-xl border text-sm">
                <table className="w-full">
                  <thead className="sticky top-0 bg-muted text-[11px] text-muted-foreground">
                    <tr>
                      <th className="p-2 text-left">请求日期</th>
                      <th className="p-2 text-right">快照</th>
                      <th className="p-2 text-right">新增</th>
                      <th className="p-2 text-right">跳过</th>
                    </tr>
                  </thead>
                  <tbody className="tabular">
                    {[...rows].reverse().map((r, i) => (
                      <tr key={i} className="border-t">
                        <td className="p-2">{r.date}</td>
                        <td className="p-2 text-right">{fmtNum(r.fetched)}</td>
                        <td className="p-2 text-right">{r.added ? `+${fmtNum(r.added)}` : "0"}</td>
                        <td className="p-2 text-right text-muted-foreground">{r.jump ? `${r.jump} 天` : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </div>
      ) : (
        <Empty
          icon={CalendarRange}
          title="还没有爬取记录"
          desc={
            t.history.completedOnce
              ? "这个任务的历史是从旧版导入的, 旧版没有保存每一步的记录. 点 '从头重爬' 可以重新生成."
              : "开始历史爬取后, 这里会实时画出每一步请求的日期、新增数量和跳过的天数."
          }
        />
      )}
    </div>
  );
}
