import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import QRCode from "qrcode";
import { Badge, Card, CardContent, NumberRoll, ScrollArea, cn } from "../ui.ts";
import type { Tone } from "../lib/status.ts";

export function StatusBadge({ label, tone, live }: { label: string; tone: Tone; live?: boolean }) {
  return <Badge variant="outline" dot={tone} live={live} className="whitespace-nowrap">{label}</Badge>;
}

export function Stat(props: { label: string; value: number | null | undefined; icon?: React.ComponentType<{ className?: string }>; hint?: ReactNode; accent?: string; format?: Intl.NumberFormatOptions; className?: string }) {
  const Icon = props.icon;
  return (
    <Card className={cn("gap-2 py-4", props.className)}>
      <CardContent className="px-4">
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span>{props.label}</span>
          {Icon && <span className={cn("grid size-7 place-items-center rounded-lg bg-muted", props.accent)}><Icon className="size-3.5" /></span>}
        </div>
        <div className="mt-1 text-2xl font-semibold tabular tracking-tight">
          {props.value == null ? "—" : <NumberRoll value={props.value} format={props.format} />}
        </div>
        {props.hint && <div className="mt-0.5 text-xs text-muted-foreground">{props.hint}</div>}
      </CardContent>
    </Card>
  );
}

export function QrImage({ text, size = 200, className }: { text: string; size?: number; className?: string }) {
  const [src, setSrc] = useState<string>("");
  useEffect(() => { QRCode.toDataURL(text, { margin: 1, width: size * 2, errorCorrectionLevel: "M" }).then(setSrc); }, [text, size]);
  return src ? <img src={src} width={size} height={size} alt="二维码" className={cn("rounded-xl bg-white p-2", className)} /> : <div style={{ width: size, height: size }} className="animate-pulse rounded-xl bg-muted" />;
}

export function LogPanel({ lines, className, showTitle }: { lines: { id?: number; ts: number; level: string; msg: string; title?: string | null }[]; className?: string; showTitle?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  useEffect(() => {
    const el = ref.current?.querySelector("[data-slot=scroll-area-viewport]") as HTMLDivElement | null;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [lines.length]);
  const onScroll = (e: React.UIEvent) => {
    const el = e.target as HTMLDivElement;
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
  };
  return (
    <div ref={ref} className={cn("rounded-xl border bg-muted/30", className)} onScrollCapture={onScroll}>
      <ScrollArea className="h-full">
        <div className="log-line space-y-0.5 p-3 text-[12px] leading-5">
          {lines.length === 0 && <div className="text-muted-foreground">暂无日志</div>}
          {lines.map((l, i) => (
            <div key={(l.id ?? 0) + "-" + i} className="flex gap-2">
              <span className="shrink-0 text-muted-foreground tabular">{new Date(l.ts).toLocaleTimeString("zh-CN", { hour12: false })}</span>
              <span className={cn("min-w-0 break-all", l.level === "error" && "text-destructive", l.level === "warn" && "text-warning")}>
                {showTitle && l.title && <span className="mr-1.5 text-muted-foreground">[{l.title}]</span>}
                {l.msg}
              </span>
            </div>
          ))}
        </div>
      </ScrollArea>
    </div>
  );
}

const SAMPLE = ["前方高能", "awsl", "这就是历史吗", "考古来了", "2026 年还有人看吗", "名场面", "泪目", "弹幕护体", "火钳刘明", "爷青回", "哈哈哈哈哈", "此处应有掌声", "全体起立", "下次一定"];
/** 背景飞过的弹幕 (装饰) */
export function DanmakuSky({ words = SAMPLE, rows = 5, className }: { words?: string[]; rows?: number; className?: string }) {
  const items = useMemo(() => Array.from({ length: rows * 3 }, (_, i) => ({
    text: words[(i * 7) % words.length], row: i % rows, delay: -(i * 2.7) % 18, dur: 14 + ((i * 5) % 9),
    color: ["#fb7299", "var(--brand)", "#22c55e", "#f59e0b", "currentColor"][i % 5],
  })), [words, rows]);
  return (
    <div aria-hidden className={cn("pointer-events-none absolute inset-0 overflow-hidden", className)}>
      {items.map((it, i) => (
        <div key={i} className="dm-fly absolute left-0 w-full text-sm font-medium opacity-30"
          style={{ top: `${8 + it.row * (84 / rows)}%`, animationDuration: `${it.dur}s`, animationDelay: `${it.delay}s`, color: it.color }}>
          <span className="inline-block pl-[100%]">{it.text}</span>
        </div>
      ))}
    </div>
  );
}

export function SectionTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return <div className="mb-3 flex items-center justify-between gap-2"><h2 className="text-sm font-semibold">{children}</h2>{aside}</div>;
}

export function Empty({ icon: Icon, title, desc, action }: { icon: React.ComponentType<{ className?: string }>; title: string; desc?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed px-6 py-14 text-center">
      <div className="grid size-11 place-items-center rounded-2xl bg-muted"><Icon className="size-5 text-muted-foreground" /></div>
      <div className="mt-1 font-medium">{title}</div>
      {desc && <div className="max-w-md text-sm text-muted-foreground">{desc}</div>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function Cover({ src, className }: { src?: string | null; className?: string }) {
  if (!src) return <div className={cn("bili-gradient opacity-60", className)} />;
  const s = src.replace(/^http:/, "https:");
  return <img src={`${s}@320w_200h_1c.webp`} referrerPolicy="no-referrer" loading="lazy" alt="" className={cn("object-cover", className)} onError={(e) => ((e.target as HTMLImageElement).style.visibility = "hidden")} />;
}

export function Github({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden>
      <path d="M12 .5a11.5 11.5 0 0 0-3.64 22.41c.58.1.79-.25.79-.56v-2c-3.2.7-3.88-1.37-3.88-1.37-.53-1.33-1.28-1.69-1.28-1.69-1.05-.71.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.55-.29-5.24-1.28-5.24-5.68 0-1.26.45-2.28 1.19-3.09-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.83 1.19 3.09 0 4.41-2.69 5.38-5.26 5.67.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 12 .5Z" />
    </svg>
  );
}
