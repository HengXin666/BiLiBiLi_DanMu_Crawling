import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import QRCode from "qrcode";
import { Badge, Card, CardContent, ScrollArea, Tooltip, TooltipContent, TooltipTrigger, cn } from "../ui.ts";
import type { Tone } from "../lib/status.ts";

export function StatusBadge({ label, tone, live }: { label: string; tone: Tone; live?: boolean }) {
  return (
    <Badge variant="outline" dot={tone} live={live} className="whitespace-nowrap">
      {label}
    </Badge>
  );
}

export function Stat(props: {
  label: string;
  value: number | null | undefined;
  icon?: React.ComponentType<{ className?: string }>;
  hint?: ReactNode;
  accent?: string;
  format?: Intl.NumberFormatOptions;
  className?: string;
}) {
  const Icon = props.icon;
  return (
    <Card className={cn("gap-2 py-4", props.className)}>
      <CardContent className="px-4">
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span>{props.label}</span>
          {Icon && (
            <span className={cn("grid size-7 place-items-center rounded-lg bg-muted", props.accent)}>
              <Icon className="size-3.5" />
            </span>
          )}
        </div>
        <div className="mt-1 text-2xl font-semibold tabular tracking-tight">
          {props.value == null ? "—" : new Intl.NumberFormat("zh-CN", props.format).format(props.value)}
        </div>
        {props.hint && <div className="mt-0.5 text-xs text-muted-foreground">{props.hint}</div>}
      </CardContent>
    </Card>
  );
}

export function QrImage({ text, size = 200, className }: { text: string; size?: number; className?: string }) {
  const [src, setSrc] = useState<string>("");
  useEffect(() => {
    QRCode.toDataURL(text, { margin: 1, width: size * 2, errorCorrectionLevel: "M" }).then(setSrc);
  }, [text, size]);
  return src ? (
    <img src={src} width={size} height={size} alt="二维码" className={cn("rounded-xl bg-white p-2", className)} />
  ) : (
    <div style={{ width: size, height: size }} className="animate-pulse rounded-xl bg-muted" />
  );
}

export function LogPanel({
  lines,
  className,
  showTitle,
}: {
  lines: { id?: number; ts: number; level: string; msg: string; title?: string | null; taskId?: string | null }[];
  className?: string;
  showTitle?: boolean;
}) {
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
    <div
      ref={ref}
      className={cn("min-h-0 overflow-hidden rounded-xl border bg-muted/30", className)}
      onScrollCapture={onScroll}
    >
      <ScrollArea className="h-full">
        <div className="space-y-1 p-2 text-[12px] leading-5">
          {lines.length === 0 && <div className="p-2 text-muted-foreground">暂无日志</div>}
          {lines.map((l, i) => (
            <div
              key={(l.id ?? 0) + "-" + i}
              className={cn(
                "rounded-md px-2 py-1",
                l.level === "error" && "bg-destructive/5",
                l.level === "warn" && "bg-warning/5",
              )}
            >
              <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                <span className="log-line tabular">
                  {new Date(l.ts).toLocaleTimeString("zh-CN", { hour12: false })}
                </span>
                {showTitle &&
                  l.title &&
                  (l.taskId ? (
                    <a href={`#/tasks/${l.taskId}`} className="min-w-0 truncate hover:text-foreground">
                      {l.title}
                    </a>
                  ) : (
                    <span className="min-w-0 truncate">{l.title}</span>
                  ))}
              </div>
              <div
                className={cn(
                  "break-words",
                  l.level === "error" && "text-destructive",
                  l.level === "warn" && "text-warning",
                )}
              >
                {l.msg}
              </div>
            </div>
          ))}
        </div>
      </ScrollArea>
    </div>
  );
}

const SAMPLE = [
  "前方高能",
  "awsl",
  "这就是历史吗",
  "考古来了",
  "2026 年还有人看吗",
  "名场面",
  "泪目",
  "弹幕护体",
  "火钳刘明",
  "爷青回",
  "哈哈哈哈哈",
  "此处应有掌声",
  "全体起立",
  "下次一定",
];
/** 背景飞过的弹幕 (装饰) */
export function DanmakuSky({
  words = SAMPLE,
  rows = 5,
  className,
}: {
  words?: string[];
  rows?: number;
  className?: string;
}) {
  const items = useMemo(
    () =>
      Array.from({ length: rows * 3 }, (_, i) => ({
        text: words[(i * 7) % words.length],
        row: i % rows,
        delay: -(i * 2.7) % 18,
        dur: 14 + ((i * 5) % 9),
        color: ["#fb7299", "var(--brand)", "#22c55e", "#f59e0b", "currentColor"][i % 5],
      })),
    [words, rows],
  );
  return (
    <div aria-hidden className={cn("pointer-events-none absolute inset-0 overflow-hidden", className)}>
      {items.map((it, i) => (
        <div
          key={i}
          className="dm-fly absolute left-0 w-full text-sm font-medium opacity-30"
          style={{
            top: `${8 + it.row * (84 / rows)}%`,
            animationDuration: `${it.dur}s`,
            animationDelay: `${it.delay}s`,
            color: it.color,
          }}
        >
          <span className="inline-block pl-[100%]">{it.text}</span>
        </div>
      ))}
    </div>
  );
}

export function SectionTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="mb-3 flex items-center justify-between gap-2">
      <h2 className="text-sm font-semibold">{children}</h2>
      {aside}
    </div>
  );
}

export function Empty({
  icon: Icon,
  title,
  desc,
  action,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  desc?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed px-6 py-14 text-center">
      <div className="grid size-11 place-items-center rounded-2xl bg-muted">
        <Icon className="size-5 text-muted-foreground" />
      </div>
      <div className="mt-1 font-medium">{title}</div>
      {desc && <div className="max-w-md text-sm text-muted-foreground">{desc}</div>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

const COVER_SIZE = {
  xs: "w-12 rounded", // 树 / 列表行
  sm: "w-16 rounded-md", // 表格行
  md: "w-24 rounded-lg", // 卡片
  lg: "w-32 rounded-lg", // 解析预览
  xl: "w-full rounded-xl md:w-60", // 详情页头图
} as const;

/** 视频封面: 所有地方统一 16:10 比例, 只按 size 改宽度 */
export function Cover({
  src,
  size = "sm",
  className,
  bare,
}: {
  src?: string | null;
  size?: keyof typeof COVER_SIZE;
  className?: string;
  bare?: boolean;
}) {
  const box = bare ? className : cn("aspect-[16/10] shrink-0 overflow-hidden", COVER_SIZE[size], className);
  if (!src || src.includes("transparent.png"))
    return (
      <div className={cn("grid place-items-center bg-gradient-to-br from-[#00a1d6]/15 to-[#fb7299]/15", box)}>
        <svg
          viewBox="0 0 24 24"
          className="size-1/2 max-h-6 max-w-6 text-[#00a1d6]/60"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
        >
          <rect x="3" y="7" width="18" height="13" rx="3.5" />
          <path d="M8 3l3 4M16 3l-3 4" />
          <path d="M9 12.5v2M15 12.5v2" />
        </svg>
      </div>
    );
  const u = src.replace(/^http:/, "https:");
  return (
    <img
      src={`${u}@320w_200h_1c.webp`}
      referrerPolicy="no-referrer"
      loading="lazy"
      alt=""
      className={cn("bg-muted object-cover", box)}
      onError={(e) => ((e.target as HTMLImageElement).style.visibility = "hidden")}
    />
  );
}

export function Github({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden>
      <path d="M12 .5a11.5 11.5 0 0 0-3.64 22.41c.58.1.79-.25.79-.56v-2c-3.2.7-3.88-1.37-3.88-1.37-.53-1.33-1.28-1.69-1.28-1.69-1.05-.71.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.55-.29-5.24-1.28-5.24-5.68 0-1.26.45-2.28 1.19-3.09-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.83 1.19 3.09 0 4.41-2.69 5.38-5.26 5.67.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 12 .5Z" />
    </svg>
  );
}

export type StepState = "done" | "active" | "pending" | "skipped" | "error";
export interface FlowStep {
  key: string;
  title: string;
  desc: string;
  state: StepState;
  detail?: ReactNode;
}

/** 横向流程图: 圆圈里始终是步骤号, 完成的带勾, 当前步骤高亮呼吸; 传 onSelect 可点击切换 */
export function Flow({
  steps,
  className,
  selected,
  onSelect,
}: {
  steps: FlowStep[];
  className?: string;
  selected?: string;
  onSelect?: (key: string) => void;
}) {
  return (
    <ol
      className={cn("grid gap-2", className)}
      style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}
    >
      {steps.map((s, i) => {
        const sel = selected === s.key;
        const Tag = onSelect ? "button" : "div";
        return (
          <li key={s.key} className="relative">
            {i < steps.length - 1 && (
              <div
                className={cn(
                  "absolute left-[calc(50%+20px)] right-[calc(-50%+20px)] top-[17px] h-0.5 rounded-full",
                  s.state === "done" ? "bg-[var(--bili-blue)]" : "bg-border",
                )}
              />
            )}
            <Tag
              type={onSelect ? "button" : undefined}
              onClick={onSelect ? () => onSelect(s.key) : undefined}
              className={cn(
                "relative flex w-full flex-col items-center gap-1.5 rounded-xl px-1 py-1 text-center",
                onSelect && "cursor-pointer transition-colors hover:bg-muted/60",
                sel && "bg-muted",
              )}
            >
              <div
                className={cn(
                  "relative z-10 grid size-9 place-items-center rounded-full border-2 text-sm font-semibold tabular transition-colors",
                  s.state === "done" && "border-[var(--bili-blue)] bg-[var(--bili-blue)] text-white",
                  s.state === "active" &&
                    "border-[var(--bili-blue)] bg-background text-[var(--bili-blue)] ring-4 ring-[var(--bili-blue)]/20",
                  s.state === "pending" && "border-muted-foreground/40 bg-background text-muted-foreground",
                  s.state === "skipped" &&
                    "border-dashed border-muted-foreground/40 bg-muted text-muted-foreground line-through",
                  s.state === "error" && "border-destructive bg-destructive text-white",
                )}
              >
                {i + 1}
                {s.state === "done" && (
                  <span className="absolute -right-1 -bottom-1 grid size-4 place-items-center rounded-full bg-success text-[10px] text-white ring-2 ring-background">
                    ✓
                  </span>
                )}
                {s.state === "error" && (
                  <span className="absolute -right-1 -bottom-1 grid size-4 place-items-center rounded-full bg-background text-[10px] font-bold text-destructive ring-2 ring-destructive">
                    !
                  </span>
                )}
                {s.state === "active" && (
                  <span className="absolute inset-0 animate-ping rounded-full border-2 border-[var(--bili-blue)] opacity-25" />
                )}
              </div>
              <div
                className={cn(
                  "text-xs font-medium",
                  (s.state === "pending" || s.state === "skipped") && "text-muted-foreground",
                )}
              >
                {s.title}
              </div>
              <div className="hidden text-[11px] leading-4 text-muted-foreground md:block">
                {s.state === "skipped" ? "本任务跳过" : s.desc}
              </div>
              {s.detail && <div className="text-[11px] font-medium text-[var(--bili-blue)] tabular">{s.detail}</div>}
            </Tag>
          </li>
        );
      })}
    </ol>
  );
}

/** 说明性的小问号 */
export function Hint({ children }: { children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-grid size-4 cursor-help place-items-center rounded-full border text-[10px] text-muted-foreground">
          ?
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs leading-5">{children}</TooltipContent>
    </Tooltip>
  );
}
