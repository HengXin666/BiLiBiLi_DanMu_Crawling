import { useEffect, useMemo, useRef, useState } from "react";
import {
  Upload, FileText, Trash2, Wrench, Filter, Play, BarChart3,
  RotateCcw, ChevronDown, ChevronRight, ShieldAlert, Lock, Unlock, SlidersHorizontal, X,
} from "lucide-react";
import {
  Card, CardContent, CardDescription, CardHeader, CardTitle,
  Button, Input, Badge, Alert, AlertTitle, AlertDescription,
  BarCompare, Donut, HeatCalendar, Slider, Field, Switch,
  Select, SelectTrigger, SelectValue, SelectContent, SelectItem,
  Tabs, TabsList, TabsTrigger, TabsContent,
  Progress, toast, cn,
  Dialog, DialogContent, DialogHeader, DialogTitle,
} from "../../ui.ts";
import { fmtNum } from "../../lib/format.ts";
import { Empty, Stat } from "../../components/bits.tsx";
import { ToolsExportCard, type ExportSubmitPayload } from "../../components/ToolsExportCard.tsx";
import { ADAPTERS, BY_ID, INPUT_ACCEPT, specLabel } from "../../lib/danany-catalog.ts";
import {
  danAnyWorker,
  LossyReimportError,
  type BundleSummary,
  type DanAnyProgress,
  type ProcessPipelineOptions,
  type ProcessPipelineStats,
} from "../../lib/danany-worker.ts";
import {
  DEFAULT_COLOR_POOL,
  DEFAULT_DETAOLU,
  DEFAULT_TIMELINE,
  DEFAULT_TRANSFORM,
  hasActiveTimeline,
  hasActiveTransform,
  type ColorTransformModeValue,
  type DetaoluOptions,
  type TimelineOptions,
  type TransformOptions,
} from "../../lib/danany-plugins.ts";
import {
  hasActiveImportConfig,
  importCapabilityOf,
  type ImportConfigDraft,
} from "../../lib/danany-options.ts";

interface Loaded {
  key: string;
  name: string;
  size: number;
  file: File;
  adapterId?: string;
  bundleId?: string;
  summary?: BundleSummary;
  error?: string;
  lossyRetryAdapterId?: string;
  loading: boolean;
  importConfig?: ImportConfigDraft;
  walFileName?: string;
  configOpen?: boolean;
}

interface StatBucket { label: string; count: number; color?: string }
interface Stats {
  heat: { t: string; n: number }[];
  daily: [string, number][];
  content: [string, number][];
  fields: {
    placements: StatBucket[];
    colors: StatBucket[];
    fontSizes: StatBucket[];
    tags: StatBucket[];
    authors: StatBucket[];
    platforms: StatBucket[];
  };
}

interface BlockingState { label: string; progress?: DanAnyProgress; startedAt: number }

const TIMELINE_OFFSET_PRESETS = [
  { label: "-30s", ms: -30000 },
  { label: "-15s", ms: -15000 },
  { label: "-5s", ms: -5000 },
  { label: "0", ms: 0 },
  { label: "+5s", ms: 5000 },
];

const DONUT_COLORS = ["#60a5fa", "#34d399", "#fbbf24", "#f472b6", "#a78bfa", "#22d3ee", "#fb923c", "#f87171"];

function FieldCard({ title, buckets }: { title: string; buckets: StatBucket[] }) {
  return (
    <Card>
      <CardHeader><CardTitle>{title}</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        {buckets.length ? (
          <>
            <Donut
              data={buckets.map((b, i) => ({
                key: `s${i}`,
                label: b.label,
                value: b.count,
                color: DONUT_COLORS[i % DONUT_COLORS.length],
              }))}
              centerLabel={title}
              size={160}
            />
            <div className="max-h-32 space-y-1 overflow-auto">
              {buckets.map((b, i) => (
                <div key={i} className="flex justify-between gap-2 text-xs">
                  <span className="flex min-w-0 items-center gap-2 truncate">
                    <span
                      className="size-2.5 shrink-0 rounded-sm border"
                      style={{ backgroundColor: b.color ?? DONUT_COLORS[i % DONUT_COLORS.length] }}
                    />
                    <span className="truncate">{b.label}</span>
                  </span>
                  <span className="tabular text-muted-foreground">{fmtNum(b.count)}</span>
                </div>
              ))}
            </div>
          </>
        ) : <div className="text-xs text-muted-foreground">无数据</div>}
      </CardContent>
    </Card>
  );
}

function download(name: string, data: BlobPart, type: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([data], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

function baseName(name: string) {
  return name.replace(/\.[^.]+$/, "");
}

function parseKeywords(raw: string): string[] {
  return raw
    .split(/[,，;\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KiB", "MiB", "GiB", "TiB"];
  let value = bytes / 1024;
  let i = 0;
  while (value >= 1024 && i + 1 < units.length) { value /= 1024; i++; }
  return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[i]}`;
}

function formatPct(part: number, total: number): string {
  if (total <= 0) return "0%";
  const pct = (part / total) * 100;
  return pct < 1 && pct > 0 ? "<1%" : `${pct.toFixed(pct >= 10 ? 0 : 1)}%`;
}

function progressRatio(p?: DanAnyProgress | null): number | undefined {
  if (!p) return undefined;
  if ("ratio" in p && p.ratio != null) return p.ratio;
  if (p.kind === "detect") {
    if (p.phase === 2 && p.processed === 0) return undefined;
    return p.total > 0 ? p.processed / p.total : undefined;
  }
  if (p.kind === "bytes") return p.totalBytes > 0 ? p.readBytes / p.totalBytes : undefined;
  if (p.kind === "records") return p.total > 0 ? p.processed / p.total : undefined;
  if (p.kind === "steps") return p.total > 0 ? p.processed / p.total : undefined;
  return undefined;
}

function progressText(p?: DanAnyProgress | null): string {
  if (!p) return "";
  if (p.kind === "detect") {
    const at = p.adapterId ? ` · ${specLabel(p.adapterId)}` : "";
    return `已测试 ${p.processed} / ${p.total} 个格式${at}`;
  }
  if (p.kind === "bytes") return `${formatSize(p.readBytes)} / ${formatSize(p.totalBytes)}`;
  if (p.kind === "records") return `${fmtNum(p.processed)} / ${fmtNum(p.total)} 条`;
  if (p.kind === "steps") return `${fmtNum(p.processed)} / ${fmtNum(p.total)} 个文件`;
  return p.label;
}

export default function Tools() {
  const [files, setFiles] = useState<Loaded[]>([]);
  const [drag, setDrag] = useState(false);
  const [tab, setTab] = useState("process");
  const [blocking, setBlocking] = useState<BlockingState | null>(null);
  const [localProgress, setLocalProgress] = useState<DanAnyProgress | null>(null);
  const [statsError, setStatsError] = useState<string | null>(null);

  const [sourceBundleId, setSourceBundleId] = useState<string | null>(null);
  const [sourceSummary, setSourceSummary] = useState<BundleSummary | null>(null);
  const [mergedSourceId, setMergedSourceId] = useState<string | null>(null);
  const [processedBundleId, setProcessedBundleId] = useState<string | null>(null);
  const [processedSummary, setProcessedSummary] = useState<BundleSummary | null>(null);

  const [enableDetaolu, setEnableDetaolu] = useState(true);
  const [detaolu, setDetaolu] = useState<DetaoluOptions>(DEFAULT_DETAOLU);
  const [blacklistText, setBlacklistText] = useState("");
  const [whitelistText, setWhitelistText] = useState("");
  const [weightOverride, setWeightOverride] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [timeline, setTimeline] = useState<TimelineOptions>(DEFAULT_TIMELINE);
  const [timelinePlatformsText, setTimelinePlatformsText] = useState("");
  const [showTimeline, setShowTimeline] = useState(false);
  const [transformOpts, setTransformOpts] = useState<TransformOptions>(DEFAULT_TRANSFORM);
  const [colorPoolText, setColorPoolText] = useState(DEFAULT_COLOR_POOL.join(", "));
  const [showTransform, setShowTransform] = useState(false);
  const [processStats, setProcessStats] = useState<ProcessPipelineStats | null>(null);
  const [validation, setValidation] = useState<string[]>([]);
  const [stats, setStats] = useState<Stats | null>(null);

  const input = useRef<HTMLInputElement>(null);
  const generation = useRef(0);
  const [clock, setClock] = useState(0);

  const activeBundleId = processedBundleId ?? sourceBundleId;
  const activeSummary = processedSummary ?? sourceSummary;
  const weightCoverage = sourceSummary?.weight;
  const weightMissing = weightCoverage?.status === "missing_all" || weightCoverage?.status === "partial";
  const weightSoftDisabled = weightMissing && !weightOverride;
  const isHeavy = activeSummary?.heavy ?? false;
  const totalFileSize = useMemo(() => files.reduce((sum, f) => sum + f.size, 0), [files]);

  const { defaultExportName, singleSourceAdapterId } = useMemo(() => {
    const ok = files.filter((f) => f.bundleId);
    if (ok.length === 1) {
      return { defaultExportName: baseName(ok[0].name), singleSourceAdapterId: ok[0].adapterId };
    }
    if (ok.length > 1) {
      return { defaultExportName: `merged-${ok.length}`, singleSourceAdapterId: undefined };
    }
    return { defaultExportName: "danmaku", singleSourceAdapterId: undefined };
  }, [files]);

  useEffect(() => {
    if (!blocking) return;
    const timer = setInterval(() => setClock(Date.now()), 250);
    return () => clearInterval(timer);
  }, [blocking?.startedAt]);

  useEffect(() => {
    void danAnyWorker.init().catch((e) => {
      if ((e as Error).message === "Worker 已关闭") return;
      toast.error(`初始化弹幕工具失败: ${(e as Error).message}`);
    });
    return () => danAnyWorker.dispose();
  }, []);

  const onProgress = (p: DanAnyProgress) => {
    setBlocking((cur) => (cur ? { ...cur, label: p.label, progress: p } : null));
  };
  const startBlocking = (label: string) => setBlocking({ label, startedAt: Date.now() });
  const endBlocking = () => setBlocking(null);
  const patch = (key: string, p: Partial<Loaded>) => setFiles((xs) => xs.map((x) => (x.key === key ? { ...x, ...p } : x)));
  const patchImportConfig = (key: string, next: Partial<ImportConfigDraft>) => {
    setFiles((xs) =>
      xs.map((x) => (x.key === key ? { ...x, importConfig: { ...x.importConfig, ...next } } : x)),
    );
  };

  const clearProcessed = () => {
    if (processedBundleId) {
      void danAnyWorker.release([processedBundleId]);
      setProcessedBundleId(null);
      setProcessedSummary(null);
      setProcessStats(null);
      setStats(null);
    }
  };

  const applySourceBundle = (
    nextSourceId: string | null,
    nextSummary: BundleSummary | null,
    nextMergedId: string | null,
    nextValidation: string[],
  ) => {
    const toRelease: string[] = [];
    if (processedBundleId) toRelease.push(processedBundleId);
    if (mergedSourceId && mergedSourceId !== nextMergedId) toRelease.push(mergedSourceId);
    if (toRelease.length) void danAnyWorker.release(toRelease);

    setSourceBundleId(nextSourceId);
    setSourceSummary(nextSummary);
    setMergedSourceId(nextMergedId);
    setProcessedBundleId(null);
    setProcessedSummary(null);
    setProcessStats(null);
    setValidation(nextValidation);
    setStats(null);
    setWeightOverride(false);

    if (
      nextSummary?.weight.status === "missing_all" ||
      nextSummary?.weight.status === "partial"
    ) {
      setDetaolu((cur) => (cur.minWeight > 0 ? { ...cur, minWeight: 0 } : cur));
    }
  };

  const load = async (list: FileList | File[]) => {
    const added: Loaded[] = Array.from(list).map((f, i) => ({
      key: `${Date.now()}-${i}-${f.name}`,
      name: f.name,
      size: f.size,
      file: f,
      loading: true,
    }));
    if (!added.length) return;
    const token = ++generation.current;
    let current = [...files, ...added];
    setFiles(current);
    startBlocking("正在读取文件…");
    const started = performance.now();
    for (const item of added) {
      try {
        const r = await danAnyWorker.importFile(item.file, undefined, onProgress);
        current = current.map((x) =>
          x.key === item.key
            ? { ...x, bundleId: r.bundleId, summary: r.summary, adapterId: r.adapterId, loading: false }
            : x,
        );
      } catch (e) {
        current = current.map((x) =>
          x.key === item.key
            ? {
                ...x,
                error: (e as Error).message,
                lossyRetryAdapterId: e instanceof LossyReimportError ? e.adapterId : undefined,
                loading: false,
              }
            : x,
        );
        toast.error(`${item.name}: ${(e as Error).message}`);
      }
      setFiles(current);
      if (token !== generation.current) return;
    }
    if (token !== generation.current) return;
    if (performance.now() - started > 5000) {
      setDetaolu((d) => (d.nonStrict ? d : { ...d, nonStrict: true }));
      toast.info("导入耗时超过 5 秒，已自动启用非严格分批处理");
    }
    await rebuild(current);
    endBlocking();
  };

  const reimport = async (
    item: Loaded,
    adapterId: string,
    overrideConfig?: ImportConfigDraft,
    allowLossyReimport = false,
  ) => {
    const previousBundleId = item.bundleId;
    const sameCapKind = importCapabilityOf(item.adapterId).kind === importCapabilityOf(adapterId).kind;
    const nextConfig = overrideConfig !== undefined ? overrideConfig : sameCapKind ? item.importConfig : undefined;
    const nextWalName = sameCapKind && nextConfig?.walBytes ? item.walFileName : undefined;
    patch(item.key, {
      loading: true,
      error: undefined,
      lossyRetryAdapterId: undefined,
      importConfig: nextConfig,
      walFileName: nextWalName,
    });
    const token = ++generation.current;
    startBlocking("正在重新导入…");
    try {
      const config = allowLossyReimport ? { ...nextConfig, allowLossyReimport: true } : nextConfig;
      const r = await danAnyWorker.importFile(item.file, adapterId, onProgress, config);
      const next = files.map((x) =>
        x.key === item.key
          ? {
              ...x,
              bundleId: r.bundleId,
              summary: r.summary,
              adapterId,
              importConfig: nextConfig,
              walFileName: nextWalName,
              loading: false,
              error: undefined,
              lossyRetryAdapterId: undefined,
            }
          : x,
      );
      setFiles(next);
      if (previousBundleId) void danAnyWorker.release([previousBundleId]);
      if (token !== generation.current) return;
      await rebuild(next);
    } catch (e) {
      patch(item.key, {
        error: (e as Error).message,
        lossyRetryAdapterId: e instanceof LossyReimportError ? e.adapterId : undefined,
        loading: false,
      });
      toast.error(`${item.name}: ${(e as Error).message}`);
    } finally {
      endBlocking();
    }
  };

  const rebuild = async (nextFiles: Loaded[] = files) => {
    const ok = nextFiles.filter((f) => f.bundleId);
    if (!ok.length) {
      applySourceBundle(null, null, null, []);
      endBlocking();
      return;
    }
    if (ok.length === 1) {
      applySourceBundle(ok[0].bundleId!, ok[0].summary ?? null, null, []);
      endBlocking();
      return;
    }
    startBlocking(`正在合并 ${ok.length} 个文件…`);
    try {
      const result = await danAnyWorker.merge(ok.map((f) => f.bundleId!), onProgress);
      applySourceBundle(result.bundleId, result.summary, result.bundleId, result.report);
    } catch (e) {
      applySourceBundle(null, null, null, []);
      toast.error(`合并失败: ${(e as Error).message}`);
    } finally {
      endBlocking();
    }
  };

  const clearAllFiles = () => {
    const ids = files.map((f) => f.bundleId).filter((id): id is string => Boolean(id));
    if (mergedSourceId) ids.push(mergedSourceId);
    if (processedBundleId) ids.push(processedBundleId);
    if (ids.length) void danAnyWorker.release(ids);
    setFiles([]);
    setSourceBundleId(null);
    setSourceSummary(null);
    setMergedSourceId(null);
    setProcessedBundleId(null);
    setProcessedSummary(null);
    setProcessStats(null);
    setValidation([]);
    setStats(null);
    setWeightOverride(false);
  };

  const resetOptions = () => {
    setEnableDetaolu(true);
    setDetaolu(DEFAULT_DETAOLU);
    setBlacklistText("");
    setWhitelistText("");
    setWeightOverride(false);
    setTimeline(DEFAULT_TIMELINE);
    setTimelinePlatformsText("");
    setTransformOpts(DEFAULT_TRANSFORM);
    setColorPoolText(DEFAULT_COLOR_POOL.join(", "));
  };

  const effectiveTimeline = useMemo<TimelineOptions>(
    () => ({ ...timeline, applyPlatforms: parseKeywords(timelinePlatformsText) }),
    [timeline, timelinePlatformsText],
  );
  const effectiveTransform = useMemo<TransformOptions>(
    () => ({ ...transformOpts, colorPoolHex: parseKeywords(colorPoolText) }),
    [transformOpts, colorPoolText],
  );
  const timelineActive = useMemo(() => hasActiveTimeline(effectiveTimeline), [effectiveTimeline]);
  const transformActive = useMemo(() => hasActiveTransform(effectiveTransform), [effectiveTransform]);
  const hasAnyPipelineStep = enableDetaolu || timelineActive || transformActive;

  const detectedPlatforms = useMemo(() => {
    const set = new Set<string>();
    for (const f of files) {
      if (!f.adapterId) continue;
      const spec = BY_ID.get(f.adapterId);
      const platform = spec?.subpath.split("/")[0];
      if (platform && platform !== "generic" && platform !== "danuni") set.add(platform);
    }
    return [...set];
  }, [files]);

  const onProcess = async () => {
    if (!sourceBundleId) return;
    if (!hasAnyPipelineStep) {
      toast.error("请至少启用一项处理步骤（去重过滤 / 时间轴调整 / 展示变换）");
      return;
    }
    const pipeline: ProcessPipelineOptions = {
      enableDetaolu,
      detaoluMethod: "run",
      detaolu: {
        ...detaolu,
        blacklist: parseKeywords(blacklistText),
        whitelist: parseKeywords(whitelistText),
        minWeight: weightSoftDisabled ? 0 : detaolu.minWeight,
      },
      timeline: timelineActive ? effectiveTimeline : undefined,
      transform: transformActive ? effectiveTransform : undefined,
    };
    startBlocking("正在处理弹幕…");
    try {
      const result = await danAnyWorker.process(sourceBundleId, pipeline, onProgress);
      if (processedBundleId) void danAnyWorker.release([processedBundleId]);
      setProcessedBundleId(result.bundleId);
      setProcessedSummary(result.summary);
      setProcessStats(result.stats);
      setValidation(result.validation);
      setStats(null);
      toast.success("综合处理完成");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      endBlocking();
    }
  };

  const onExport = async ({ spec, fileName, exportConfig }: ExportSubmitPayload) => {
    if (!activeBundleId) return;
    if (!activeSummary?.records) { toast.error("没有可导出的弹幕"); return; }
    startBlocking("正在导出…");
    try {
      if (spec.id === "csv") {
        const csv = await danAnyWorker.csv(activeBundleId, onProgress);
        download(`${fileName}.csv`, csv, spec.mime);
      } else {
        const r = await danAnyWorker.exportBundle(activeBundleId, spec.id, onProgress, exportConfig);
        download(`${fileName}.${r.ext}`, r.bytes.slice().buffer, r.mime);
      }
      toast.success("导出完成");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      endBlocking();
    }
  };

  useEffect(() => {
    if (tab !== "stats" || !activeBundleId || stats) return;
    let cancelled = false;
    setLocalProgress(null);
    setStatsError(null);
    danAnyWorker.stats(activeBundleId, (p) => { if (!cancelled) setLocalProgress(p); }).then((result) => {
      if (cancelled) return;
      setStats(result);
    }).catch((e) => {
      if (cancelled) return;
      setStatsError((e as Error).message);
      toast.error(`统计失败: ${(e as Error).message}`);
    }).finally(() => {
      if (!cancelled) setLocalProgress(null);
    });
    return () => { cancelled = true; };
  }, [tab, activeBundleId, stats]);

  const mergedStats = useMemo(() => ({
    source: sourceSummary?.records ?? 0,
    records: activeSummary?.records ?? 0,
    advanced: activeSummary?.advanced,
    authors: activeSummary?.authors,
  }), [sourceSummary, activeSummary]);

  const blacklistCount = useMemo(() => parseKeywords(blacklistText).length, [blacklistText]);
  const whitelistCount = useMemo(() => parseKeywords(whitelistText).length, [whitelistText]);
  const localRatio = progressRatio(localProgress);
  const dailyEnd = stats?.daily?.length ? new Date(stats.daily[stats.daily.length - 1][0]) : undefined;

  return (
    <div className="space-y-5">
      <div
        onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => { e.preventDefault(); setDrag(false); void load(e.dataTransfer.files); }}
        onClick={() => input.current?.click()}
        className={cn(
          "flex cursor-pointer items-center justify-center rounded-3xl border-2 border-dashed text-center transition-colors",
          files.length === 0 ? "flex-col gap-2 px-6 py-10" : "flex-wrap gap-3 px-5 py-4",
          drag ? "border-[var(--brand)] bg-[var(--brand)]/5" : "hover:bg-muted/40",
        )}
      >
        <Upload className={cn("text-muted-foreground", files.length === 0 ? "size-6" : "size-4")} />
        <div className={cn("font-medium", files.length > 0 && "text-sm")}>
          {files.length === 0 ? "拖入弹幕文件, 或点击选择" : "拖入或点击继续添加弹幕文件"}
        </div>
        <div className="text-xs text-muted-foreground">
          支持 dan-any 的全部 {ADAPTERS.length} 种输入格式 · 自动解压与编码归一化 · 全程浏览器本地处理
        </div>
        <input ref={input} type="file" multiple
          accept={INPUT_ACCEPT}
          className="hidden" onChange={(e) => {
            if (e.target.files) void load(e.target.files);
            e.target.value = "";
          }} />
      </div>

      <Dialog open={!!blocking}>
        <DialogContent className="sm:max-w-xs [&>button]:hidden">
          <DialogHeader><DialogTitle>{blocking?.label ?? "处理中"}</DialogTitle></DialogHeader>
          <div className="flex flex-col items-center gap-3 py-6">
            <Progress
              value={progressRatio(blocking?.progress) != null ? Math.round((progressRatio(blocking?.progress) ?? 0) * 100) : null}
              className="w-full"
            />
            <div className="text-center text-sm text-muted-foreground">
              {blocking?.progress ? progressText(blocking.progress) : "处理完成后会自动关闭, 请勿关闭页面"}
              {blocking && clock > blocking.startedAt && (
                <span className="tabular"> · 已用时 {((clock - blocking.startedAt) / 1000).toFixed(1)}s</span>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {files.length === 0 ? (
        <Empty icon={Wrench} title="还没有导入文件" desc="导入后可以转换格式、去重/合并、统计并导出." />
      ) : (
        <>
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2 px-1 text-xs text-muted-foreground">
              <span>已导入 {files.length} 个文件 · 共 {formatSize(totalFileSize)}</span>
              <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={clearAllFiles}>
                <Trash2 className="size-3.5" />清空全部
              </Button>
            </div>
            {files.map((f) => {
              const w = f.summary?.weight;
              const importCap = importCapabilityOf(f.adapterId);
              const lossyRetryAdapterId = f.lossyRetryAdapterId;
              const configured = hasActiveImportConfig(f.adapterId, f.importConfig);
              return (
                <Card key={f.key} className={cn(f.error && "border-destructive/40")}>
                  <CardContent className="py-3">
                    <div className="flex flex-wrap items-center gap-3">
                      <FileText className="size-4 shrink-0 text-muted-foreground" />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate text-sm font-medium">{f.name}</span>
                          {f.summary && (
                            <Badge variant="secondary" className="tabular">
                              {fmtNum(f.summary.records)} 条
                            </Badge>
                          )}
                          {w?.status === "missing_all" && (
                            <Badge variant="outline" className="text-muted-foreground">
                              无权重条目
                            </Badge>
                          )}
                          {w?.status === "partial" && (
                            <Badge variant="outline" className="text-muted-foreground">
                              缺权重 {fmtNum(w.missing)}/{fmtNum(w.total)}
                            </Badge>
                          )}
                          {configured && (
                            <Badge variant="outline">已设导入参数</Badge>
                          )}
                        </div>
                        <div className={cn("text-xs", f.error ? "text-destructive" : "text-muted-foreground")}>
                          {formatSize(f.size)} · {f.loading ? "正在识别…" : specLabel(f.adapterId)}
                          {f.error && ` · ${f.error}`}
                        </div>
                      </div>
                      {!f.loading && (
                        <>
                          {lossyRetryAdapterId && (
                            <Button
                              size="sm"
                              variant="outline"
                              title="只允许本次导入，无法恢复有损转换中丢失的数据"
                              onClick={() => void reimport(f, lossyRetryAdapterId, undefined, true)}
                            >
                              仍然导入（有损）
                            </Button>
                          )}
                          {importCap.kind !== "none" && (
                            <Button
                              size="sm"
                              variant={f.configOpen || configured ? "secondary" : "ghost"}
                              className="h-8 px-2 text-xs"
                              onClick={() => patch(f.key, { configOpen: !f.configOpen })}
                            >
                              <SlidersHorizontal className="size-3.5" />导入选项
                            </Button>
                          )}
                          <Select value={f.adapterId ?? ""} onValueChange={(v) => void reimport(f, v)}>
                            <SelectTrigger size="sm" className="w-52"><SelectValue placeholder="手动指定格式" /></SelectTrigger>
                            <SelectContent>{ADAPTERS.map((a) => <SelectItem key={a.id} value={a.id}>{a.label}</SelectItem>)}</SelectContent>
                          </Select>
                        </>
                      )}
                      <Button size="sm" variant="ghost" onClick={() => {
                        const next = files.filter((x) => x.key !== f.key);
                        setFiles(next);
                        if (f.bundleId) void danAnyWorker.release([f.bundleId]);
                        void rebuild(next);
                      }}><Trash2 className="size-3.5" /></Button>
                    </div>

                    {f.configOpen && !f.loading && f.adapterId && importCap.kind !== "none" && (
                      <div className="mt-3 space-y-3 border-t pt-3">
                        {importCap.kind === "media_id" && (
                          <Field
                            label={importCap.mediaIdLabel ?? "媒体 ID"}
                            description="注入到 OriginMeta.source_media，往返导出时可保留来源媒体标识"
                          >
                            <Input
                              placeholder={importCap.mediaIdPlaceholder}
                              value={f.importConfig?.mediaId ?? ""}
                              onChange={(e) => patchImportConfig(f.key, { mediaId: e.target.value })}
                            />
                          </Field>
                        )}

                        {importCap.kind === "sqlite" && (
                          <div className="grid gap-3 md:grid-cols-3">
                            <Field label="伴随 WAL 文件（可选）" description="若数据库存在未 checkpoint 的 -wal 文件可一并载入">
                              <div className="flex items-center gap-2">
                                <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 text-xs hover:bg-muted/50">
                                  <Upload className="size-3.5" />
                                  <span>{f.walFileName ? "更换 WAL" : "选择 -wal 文件"}</span>
                                  <input
                                    type="file"
                                    className="hidden"
                                    onChange={(e) => {
                                      const walFile = e.target.files?.[0];
                                      if (!walFile) return;
                                      void walFile.arrayBuffer().then((buf) => {
                                        patch(f.key, {
                                          walFileName: walFile.name,
                                          importConfig: { ...f.importConfig, walBytes: new Uint8Array(buf) },
                                        });
                                      });
                                      e.target.value = "";
                                    }}
                                  />
                                </label>
                                {f.walFileName && (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    className="h-8 px-2 text-xs"
                                    onClick={() => patch(f.key, {
                                      walFileName: undefined,
                                      importConfig: { ...f.importConfig, walBytes: undefined },
                                    })}
                                  >
                                    <span className="max-w-28 truncate">{f.walFileName}</span>
                                    <X className="size-3" />
                                  </Button>
                                )}
                              </div>
                            </Field>
                            <Field label="起始行偏移 (row_offset)" description="跳过前 N 条记录">
                              <Input
                                type="number"
                                min={0}
                                placeholder="0"
                                value={f.importConfig?.rowOffset ?? ""}
                                onChange={(e) => {
                                  const v = e.target.value === "" ? undefined : Math.max(0, +e.target.value || 0);
                                  patchImportConfig(f.key, { rowOffset: v });
                                }}
                              />
                            </Field>
                            <Field label="最大行数 (row_limit)" description="留空表示读取全部">
                              <Input
                                type="number"
                                min={1}
                                placeholder="不限"
                                value={f.importConfig?.rowLimit ?? ""}
                                onChange={(e) => {
                                  const v = e.target.value === "" ? undefined : Math.max(1, +e.target.value || 1);
                                  patchImportConfig(f.key, { rowLimit: v });
                                }}
                              />
                            </Field>
                          </div>
                        )}

                        {importCap.kind === "danuni_v2" && (
                          <Field label="默认作者域 (default_domain)" description="原始记录未指定 domain 时的缺省域">
                            <Input
                              placeholder="如 bilibili"
                              value={f.importConfig?.defaultDomain ?? ""}
                              onChange={(e) => patchImportConfig(f.key, { defaultDomain: e.target.value })}
                            />
                          </Field>
                        )}

                        {importCap.kind === "danuni_v3" && (
                          <div className="grid gap-3 md:grid-cols-2">
                            <Field label="来源实例 ID (instance_id)" description="可选，记录导入来源的联邦实例标识">
                              <Input
                                placeholder="可选实例标识"
                                value={f.importConfig?.instanceId ?? ""}
                                onChange={(e) => patchImportConfig(f.key, { instanceId: e.target.value })}
                              />
                            </Field>
                            <Field label="导入时严格校验 (validate)" description="开启后导入期间直接执行完整性校验">
                              <Switch
                                checked={Boolean(f.importConfig?.validate)}
                                onCheckedChange={(v) => patchImportConfig(f.key, { validate: v })}
                              />
                            </Field>
                          </div>
                        )}

                        <div className="flex justify-end gap-2">
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={!!blocking}
                            onClick={() => void reimport(f, f.adapterId!, undefined)}
                          >
                            清空参数并重导
                          </Button>
                          <Button
                            size="sm"
                            disabled={!!blocking}
                            onClick={() => void reimport(f, f.adapterId!, f.importConfig)}
                          >
                            应用并重新导入
                          </Button>
                        </div>
                      </div>
                    )}
                  </CardContent>
                </Card>
              );
            })}
          </div>

          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="当前弹幕" value={mergedStats.source} format={{ notation: "compact" }} />
            <Stat label="过滤后" value={mergedStats.records} format={{ notation: "compact" }} />
            <Stat label="神弹幕" value={mergedStats.advanced} format={{ notation: "compact" }} />
            <Stat label="发送用户" value={mergedStats.authors} format={{ notation: "compact" }} />
          </div>

          {isHeavy && (
            <Alert variant="info">
              <AlertTitle>弹幕体积较大（{formatSize(activeSummary?.bytes ?? 0)}）</AlertTitle>
              <AlertDescription>
                超过浏览器内存安全上限，仍可切换到「统计」页查看图表；如需处理或导出，建议拆分文件或使用 CLI。
              </AlertDescription>
            </Alert>
          )}

          {validation.length > 0 && (
            <Card>
              <CardHeader><CardTitle>校验问题</CardTitle><CardDescription>共 {validation.length} 项</CardDescription></CardHeader>
              <CardContent><div className="max-h-48 space-y-1 overflow-auto text-xs">{validation.map((v, i) => <div key={i} className="break-all">{v}</div>)}</div></CardContent>
            </Card>
          )}

          <Tabs value={tab} onValueChange={setTab}>
            <TabsList variant="line">
              <TabsTrigger value="process"><Filter className="mr-1 inline size-3.5" />过滤与处理</TabsTrigger>
              <TabsTrigger value="stats"><BarChart3 className="mr-1 inline size-3.5" />统计</TabsTrigger>
            </TabsList>

            <TabsContent value="process" className="mt-4 space-y-4">
              <Card>
                <CardHeader className="flex flex-row items-center justify-between gap-2">
                  <div>
                    <CardTitle>过滤与处理</CardTitle>
                    <CardDescription>每次执行均基于导入后的原始弹幕重新计算，可随时调整参数或还原。</CardDescription>
                  </div>
                  <Button size="sm" variant="ghost" onClick={resetOptions}>
                    <RotateCcw className="size-3.5" />重置参数
                  </Button>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="flex items-center justify-between gap-2 rounded-xl border bg-muted/20 px-3.5 py-2.5">
                    <div className="space-y-0.5">
                      <div className="text-xs font-medium">去重与过滤</div>
                      <div className="text-xs text-muted-foreground">
                        关闭后可单独执行下方的时间轴调整或展示变换
                      </div>
                    </div>
                    <Switch checked={enableDetaolu} onCheckedChange={setEnableDetaolu} />
                  </div>

                  {enableDetaolu && (
                    <>
                      <div className="grid gap-4 md:grid-cols-2">
                        <Field label="聚类时间窗 (ms)" description="在此时间范围内的重复/相似弹幕参与合并">
                          <Input
                            type="number"
                            min={0}
                            step={500}
                            value={detaolu.timeWindowMs}
                            onChange={(e) => setDetaolu({ ...detaolu, timeWindowMs: Math.max(0, +e.target.value || 0) })}
                          />
                        </Field>

                        <div className="space-y-2">
                          <Field
                            label="最低屏蔽权重 (0 ~ 11)"
                            description={
                              weightSoftDisabled
                                ? "已软禁用：缺少计算权重所需的字段"
                                : "0 = 不过滤；按来源平台默认公式归一化比较"
                            }
                            aside={
                              weightSoftDisabled ? (
                                <Badge variant="outline" className="gap-1 text-muted-foreground">
                                  <Lock className="size-3" />已软禁用
                                </Badge>
                              ) : (
                                <span className="tabular text-sm">
                                  {detaolu.minWeight === 0 ? "不限" : `≥ ${detaolu.minWeight}`}
                                </span>
                              )
                            }
                          >
                            <div className={cn(weightSoftDisabled && "opacity-50")}>
                              <Slider
                                value={[weightSoftDisabled ? 0 : detaolu.minWeight]}
                                min={0}
                                max={11}
                                step={1}
                                disabled={weightSoftDisabled}
                                onValueChange={(v) => setDetaolu({ ...detaolu, minWeight: v[0] })}
                              />
                            </div>
                          </Field>

                          {weightMissing && weightCoverage && (
                            <div className="rounded-lg border bg-muted/40 p-2.5 text-xs">
                              <div className="flex items-start justify-between gap-2">
                                <div className="flex items-start gap-2 text-muted-foreground">
                                  <ShieldAlert className="mt-0.5 size-3.5 shrink-0 text-amber-500" />
                                  <div className="space-y-0.5">
                                    {weightCoverage.status === "missing_all" ? (
                                      <div>
                                        当前导入的 {fmtNum(weightCoverage.total)} 条弹幕<strong>全部缺失</strong>等级/权重计算条目。
                                        {weightOverride && detaolu.minWeight > 0
                                          ? `已强制启用（≥ ${detaolu.minWeight}），执行处理后全部弹幕将被视为 0 级并清空。`
                                          : "已默认软禁用，避免开启后误清空全部弹幕。"}
                                      </div>
                                    ) : (
                                      <div>
                                        共 {fmtNum(weightCoverage.total)} 条弹幕中，有 <strong>{fmtNum(weightCoverage.missing)} 条（{formatPct(weightCoverage.missing, weightCoverage.total)}）</strong>缺失等级/权重计算条目（可用 {fmtNum(weightCoverage.weighted)} 条）。
                                        {weightOverride && detaolu.minWeight > 0
                                          ? `已强制启用（≥ ${detaolu.minWeight}），缺失条目的 ${fmtNum(weightCoverage.missing)} 条弹幕将按 0 级被丢弃。`
                                          : "已默认软禁用，防止缺失权重的弹幕被误删。"}
                                      </div>
                                    )}
                                  </div>
                                </div>
                                {weightSoftDisabled ? (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="h-6 shrink-0 px-2 text-xs"
                                    onClick={() => setWeightOverride(true)}
                                  >
                                    <Unlock className="size-3" />仍要启用
                                  </Button>
                                ) : (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    className="h-6 shrink-0 px-2 text-xs"
                                    onClick={() => {
                                      setWeightOverride(false);
                                      setDetaolu((d) => ({ ...d, minWeight: 0 }));
                                    }}
                                  >
                                    <Lock className="size-3" />恢复禁用
                                  </Button>
                                )}
                              </div>
                            </div>
                          )}
                        </div>

                        <Field
                          label="黑名单关键词"
                          description="支持中英文逗号、分号或换行分隔，命中直接丢弃"
                          aside={blacklistCount > 0 ? <Badge variant="secondary">{blacklistCount} 项</Badge> : undefined}
                        >
                          <Input
                            placeholder="如: 剧透, 广告"
                            value={blacklistText}
                            onChange={(e) => setBlacklistText(e.target.value)}
                          />
                        </Field>
                        <Field
                          label="白名单关键词"
                          description="支持中英文逗号、分号或换行分隔，命中不参与合并"
                          aside={whitelistCount > 0 ? <Badge variant="secondary">{whitelistCount} 项</Badge> : undefined}
                        >
                          <Input
                            placeholder="如: 字幕, 科普"
                            value={whitelistText}
                            onChange={(e) => setWhitelistText(e.target.value)}
                          />
                        </Field>
                      </div>

                      <Field label="非严格模式（分批去重）" description="导入超过 5 秒会自动勾选；按每 3,000 条分片处理，不跨片比对">
                        <Switch checked={detaolu.nonStrict} onCheckedChange={(v) => setDetaolu({ ...detaolu, nonStrict: v })} />
                      </Field>

                      <div className="rounded-xl border">
                        <button
                          type="button"
                          onClick={() => setShowAdvanced((v) => !v)}
                          className="flex w-full items-center justify-between px-3.5 py-2.5 text-xs font-medium text-muted-foreground hover:text-foreground"
                        >
                          <span className="flex items-center gap-1.5">
                            {showAdvanced ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
                            高级去重、合并后缀与文本归一化选项
                          </span>
                          <span>
                            编辑距离 {detaolu.maxEditDistance} · 余弦 {detaolu.maxCosine === 100 ? "关闭" : `≥ ${detaolu.maxCosine}%`}
                            {detaolu.appendCountSuffix ? " · 重数后缀" : ""}
                          </span>
                        </button>
                        {showAdvanced && (
                          <div className="space-y-4 border-t px-3.5 py-3.5">
                            <div className="grid gap-4 md:grid-cols-2">
                              <Field
                                label="最大编辑距离"
                                description="0 = 仅精确匹配；调高可合并错别字/微调重复"
                                aside={<span className="tabular text-xs">{detaolu.maxEditDistance === 0 ? "关闭" : detaolu.maxEditDistance}</span>}
                              >
                                <Slider
                                  value={[detaolu.maxEditDistance]}
                                  min={0}
                                  max={5}
                                  step={1}
                                  onValueChange={(v) => setDetaolu({ ...detaolu, maxEditDistance: v[0] })}
                                />
                              </Field>
                              <Field
                                label="2-gram 余弦相似度阈值 (%)"
                                description="100 = 关闭；调低可合并大量重复字刷屏"
                                aside={<span className="tabular text-xs">{detaolu.maxCosine === 100 ? "关闭" : `${detaolu.maxCosine}%`}</span>}
                              >
                                <Slider
                                  value={[detaolu.maxCosine]}
                                  min={50}
                                  max={100}
                                  step={5}
                                  onValueChange={(v) => setDetaolu({ ...detaolu, maxCosine: v[0] })}
                                />
                              </Field>
                            </div>
                            <div className="grid gap-3 sm:grid-cols-3">
                              <Field label="忽略末尾标点" description="比较前去除尾部叹号/问号等">
                                <Switch checked={detaolu.trimEnding} onCheckedChange={(v) => setDetaolu({ ...detaolu, trimEnding: v })} />
                              </Field>
                              <Field label="忽略多余空白" description="比较前折叠连续空格">
                                <Switch checked={detaolu.trimSpace} onCheckedChange={(v) => setDetaolu({ ...detaolu, trimSpace: v })} />
                              </Field>
                              <Field label="统一全角/半角" description="比较前归一化全半角字符">
                                <Switch checked={detaolu.trimWidth} onCheckedChange={(v) => setDetaolu({ ...detaolu, trimWidth: v })} />
                              </Field>
                              <Field label="跨位置合并" description="允许滚动/顶部/底部不同位置的相似弹幕合并">
                                <Switch checked={detaolu.crossMode} onCheckedChange={(v) => setDetaolu({ ...detaolu, crossMode: v })} />
                              </Field>
                              <Field label="白名单保持原样" description="命中白名单的记录完全跳过处理">
                                <Switch checked={detaolu.keepWhitelistUntouched} onCheckedChange={(v) => setDetaolu({ ...detaolu, keepWhitelistUntouched: v })} />
                              </Field>
                              <Field label="合并后追加重数后缀" description="如将多条重复弹幕显示为「哈哈 x 5」">
                                <Switch checked={detaolu.appendCountSuffix} onCheckedChange={(v) => setDetaolu({ ...detaolu, appendCountSuffix: v })} />
                              </Field>
                            </div>
                            {detaolu.appendCountSuffix && (
                              <div className="grid gap-3 border-t pt-3 md:grid-cols-2">
                                <Field label="重数后缀模板" description="支持 {text} 与 {count} 占位符，留空使用默认模板">
                                  <Input
                                    placeholder="{text} x {count}"
                                    value={detaolu.countSuffixFormat}
                                    onChange={(e) => setDetaolu({ ...detaolu, countSuffixFormat: e.target.value })}
                                  />
                                </Field>
                                <Field label="按独立来源归一" description="多平台合并时按簇内不同来源平台数归一化计数">
                                  <Switch
                                    checked={detaolu.normalizeByDistinctOrigins}
                                    onCheckedChange={(v) => setDetaolu({ ...detaolu, normalizeByDistinctOrigins: v })}
                                  />
                                </Field>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </>
                  )}

                  <div className="rounded-xl border">
                    <button
                      type="button"
                      onClick={() => setShowTimeline((v) => !v)}
                      className="flex w-full items-center justify-between px-3.5 py-2.5 text-xs font-medium text-muted-foreground hover:text-foreground"
                    >
                      <span className="flex items-center gap-1.5">
                        {showTimeline ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
                        时间轴偏移与缩放（片头广告补偿 / 帧率同步）
                      </span>
                      <span className={cn(timelineActive && "text-foreground")}>
                        {timelineActive
                          ? [
                              effectiveTimeline.offsetMs !== 0 && `偏移 ${effectiveTimeline.offsetMs > 0 ? "+" : ""}${(effectiveTimeline.offsetMs / 1000).toFixed(1)}s`,
                              Math.abs(effectiveTimeline.scaleRatio - 1) > 1e-6 && `倍率 ${effectiveTimeline.scaleRatio}x`,
                              effectiveTimeline.sourceDurationMs && effectiveTimeline.targetDurationMs && "按时长缩放",
                              (effectiveTimeline.clipStartMs !== undefined || effectiveTimeline.clipEndMs !== undefined) && "区间裁剪",
                            ].filter(Boolean).join(" · ")
                          : "未启用"}
                      </span>
                    </button>
                    {showTimeline && (
                      <div className="space-y-3 border-t px-3.5 py-3.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs text-muted-foreground">快捷偏移：</span>
                          {TIMELINE_OFFSET_PRESETS.map((p) => (
                            <Button
                              key={p.label}
                              size="sm"
                              variant={timeline.offsetMs === p.ms ? "secondary" : "outline"}
                              className="h-6 px-2 text-xs"
                              onClick={() => setTimeline((t) => ({ ...t, offsetMs: p.ms }))}
                            >
                              {p.label}
                            </Button>
                          ))}
                        </div>
                        <div className="grid gap-3 md:grid-cols-2">
                          <Field label="时间轴偏移 (ms)" description="负数前移，正数延后">
                            <Input
                              type="number"
                              step={1000}
                              value={timeline.offsetMs}
                              onChange={(e) => setTimeline((t) => ({ ...t, offsetMs: Math.trunc(+e.target.value || 0) }))}
                            />
                          </Field>
                          <Field label="倍率缩放 (scale_ratio)" description="1 = 不缩放；如 23.976→25fps 可填 0.959">
                            <Input
                              type="number"
                              min={0.1}
                              max={10}
                              step={0.01}
                              value={timeline.scaleRatio}
                              onChange={(e) => {
                                const v = Number(e.target.value);
                                setTimeline((t) => ({ ...t, scaleRatio: Number.isFinite(v) && v > 0 ? v : 1 }));
                              }}
                            />
                          </Field>
                          <Field label="源视频时长 (ms，可选)" description="与目标时长同时填写且倍率为 1 时按比例自动缩放">
                            <Input
                              type="number"
                              min={0}
                              placeholder="留空不按时长缩放"
                              value={timeline.sourceDurationMs ?? ""}
                              onChange={(e) => {
                                const v = e.target.value === "" ? undefined : Math.max(0, Math.trunc(+e.target.value || 0));
                                setTimeline((t) => ({ ...t, sourceDurationMs: v }));
                              }}
                            />
                          </Field>
                          <Field label="目标视频时长 (ms，可选)" description="公式：round(t × 目标 / 源) + 偏移">
                            <Input
                              type="number"
                              min={0}
                              placeholder="留空不按时长缩放"
                              value={timeline.targetDurationMs ?? ""}
                              onChange={(e) => {
                                const v = e.target.value === "" ? undefined : Math.max(0, Math.trunc(+e.target.value || 0));
                                setTimeline((t) => ({ ...t, targetDurationMs: v }));
                              }}
                            />
                          </Field>
                        </div>
                        <div className="grid gap-3 md:grid-cols-2">
                          {([
                            ["clipStartMs", "裁剪起点 (ms，可选)", "留空从 0 开始"],
                            ["clipEndMs", "裁剪终点 (ms，可选)", "留空不限终点"],
                          ] as const).map(([key, label, placeholder]) => (
                            <Field key={key} label={label} description="按调整前的时间筛选，包含边界">
                              <Input
                                type="number"
                                min={0}
                                max={0xffffffff}
                                placeholder={placeholder}
                                value={timeline[key] ?? ""}
                                onChange={(e) => {
                                  const value = e.target.valueAsNumber;
                                  setTimeline((t) => ({
                                    ...t,
                                    [key]: Number.isFinite(value) ? Math.min(0xffffffff, Math.max(0, Math.trunc(value))) : undefined,
                                  }));
                                }}
                              />
                            </Field>
                          ))}
                          <Field label="负时间处理" description="应用偏移和缩放后，如何处理早于 0 秒的弹幕">
                            <Select value={timeline.negativePolicy} onValueChange={(v) =>
                              setTimeline((t) => ({ ...t, negativePolicy: v === "clamp" ? "clamp" : "drop" }))
                            }>
                              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                              <SelectContent>
                                <SelectItem value="drop">丢弃</SelectItem>
                                <SelectItem value="clamp">保留并归零</SelectItem>
                              </SelectContent>
                            </Select>
                          </Field>
                        </div>
                        <Field
                          label="仅作用于指定平台（可选）"
                          description="留空作用于全部弹幕；可填平台名（如 renren, bili），逗号分隔"
                        >
                          <div className="space-y-1.5">
                            <Input
                              placeholder="留空表示全部平台"
                              value={timelinePlatformsText}
                              onChange={(e) => setTimelinePlatformsText(e.target.value)}
                            />
                            {detectedPlatforms.length > 0 && (
                              <div className="flex flex-wrap items-center gap-1 text-xs">
                                <span className="text-muted-foreground">当前已导入平台：</span>
                                {detectedPlatforms.map((plat) => {
                                  const selected = parseKeywords(timelinePlatformsText).includes(plat);
                                  return (
                                    <Button
                                      key={plat}
                                      size="sm"
                                      variant={selected ? "secondary" : "outline"}
                                      className="h-5 px-2 text-xs"
                                      onClick={() => {
                                        const cur = parseKeywords(timelinePlatformsText);
                                        const next = selected ? cur.filter((x) => x !== plat) : [...cur, plat];
                                        setTimelinePlatformsText(next.join(", "));
                                      }}
                                    >
                                      {plat}
                                    </Button>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        </Field>
                      </div>
                    )}
                  </div>

                  <div className="rounded-xl border">
                    <button
                      type="button"
                      onClick={() => setShowTransform((v) => !v)}
                      className="flex w-full items-center justify-between px-3.5 py-2.5 text-xs font-medium text-muted-foreground hover:text-foreground"
                    >
                      <span className="flex items-center gap-1.5">
                        {showTransform ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
                        展示变换（均匀限流采样 / 位置折叠 / 统一或调色板染色）
                      </span>
                      <span className={cn(transformActive && "text-foreground")}>
                        {transformActive
                          ? [
                              effectiveTransform.maxRecords > 0 && `限流 ${fmtNum(effectiveTransform.maxRecords)} 条`,
                              effectiveTransform.foldTopBottomToScroll && "折叠顶底",
                              effectiveTransform.foldReverseToScroll && "折叠逆向",
                              effectiveTransform.colorMode === "reset" && `去色 ${effectiveTransform.resetColorHex}`,
                              effectiveTransform.colorMode === "palette" && "调色板染色",
                            ].filter(Boolean).join(" · ")
                          : "未启用"}
                      </span>
                    </button>
                    {showTransform && (
                      <div className="space-y-3 border-t px-3.5 py-3.5">
                        <div className="grid gap-3 md:grid-cols-2">
                          <Field label="最大保留条数 (max_records)" description="0 = 不限；超过上限时按时间轴均匀等间隔抽样">
                            <Input
                              type="number"
                              min={0}
                              step={500}
                              value={transformOpts.maxRecords}
                              onChange={(e) =>
                                setTransformOpts((t) => ({ ...t, maxRecords: Math.max(0, Math.trunc(+e.target.value || 0)) }))
                              }
                            />
                          </Field>
                          <Field label="颜色变换模式 (color_mode)">
                            <Select
                              value={transformOpts.colorMode}
                              onValueChange={(v) => setTransformOpts((t) => ({ ...t, colorMode: v as ColorTransformModeValue }))}
                            >
                              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                              <SelectContent>
                                <SelectItem value="none">保持原色 (默认)</SelectItem>
                                <SelectItem value="reset">统一重置为单色 (去色)</SelectItem>
                                <SelectItem value="palette">从调色板随机染色</SelectItem>
                              </SelectContent>
                            </Select>
                          </Field>
                        </div>

                        <div className="grid gap-3 sm:grid-cols-2">
                          <Field label="顶/底弹幕转滚动" description="将顶部和底部固定弹幕折叠为普通滚动弹幕">
                            <Switch
                              checked={transformOpts.foldTopBottomToScroll}
                              onCheckedChange={(v) => setTransformOpts((t) => ({ ...t, foldTopBottomToScroll: v }))}
                            />
                          </Field>
                          <Field label="逆向弹幕转滚动" description="将从左向右的逆向弹幕折叠为普通滚动弹幕">
                            <Switch
                              checked={transformOpts.foldReverseToScroll}
                              onCheckedChange={(v) => setTransformOpts((t) => ({ ...t, foldReverseToScroll: v }))}
                            />
                          </Field>
                        </div>

                        {transformOpts.colorMode === "reset" && (
                          <div className="grid gap-3 border-t pt-3 md:grid-cols-2">
                            <Field label="目标颜色" description="重置所有符合条件弹幕的字体颜色">
                              <div className="flex items-center gap-2">
                                <input
                                  type="color"
                                  value={/^#[0-9a-fA-F]{6}$/.test(transformOpts.resetColorHex) ? transformOpts.resetColorHex : "#ffffff"}
                                  onChange={(e) => setTransformOpts((t) => ({ ...t, resetColorHex: e.target.value }))}
                                  className="h-8 w-10 cursor-pointer rounded border bg-transparent p-0.5"
                                />
                                <Input
                                  value={transformOpts.resetColorHex}
                                  placeholder="#ffffff"
                                  onChange={(e) => setTransformOpts((t) => ({ ...t, resetColorHex: e.target.value }))}
                                />
                              </div>
                            </Field>
                            <Field label="保留已有渐变色" description="开启后不对带渐变效果的弹幕覆盖颜色">
                              <Switch
                                checked={transformOpts.preserveGradient}
                                onCheckedChange={(v) => setTransformOpts((t) => ({ ...t, preserveGradient: v }))}
                              />
                            </Field>
                          </div>
                        )}

                        {transformOpts.colorMode === "palette" && (
                          <div className="space-y-3 border-t pt-3">
                            <Field label="调色板颜色列表" description="十六进制颜色，逗号分隔（如 #ffffff, #60a5fa, #fbbf24）">
                              <Input
                                value={colorPoolText}
                                onChange={(e) => setColorPoolText(e.target.value)}
                              />
                            </Field>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {parseKeywords(colorPoolText).map((hex, i) => (
                                <span key={`${hex}-${i}`} className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-xs">
                                  <span className="size-2.5 rounded-sm border" style={{ backgroundColor: hex }} />
                                  <span className="tabular">{hex}</span>
                                </span>
                              ))}
                            </div>
                            <div className="grid gap-3 sm:grid-cols-2">
                              <Field label="仅对白色弹幕染色" description="保留原本带有彩色的弹幕，仅给白色弹幕上色">
                                <Switch
                                  checked={transformOpts.onlyRecolorWhite}
                                  onCheckedChange={(v) => setTransformOpts((t) => ({ ...t, onlyRecolorWhite: v }))}
                                />
                              </Field>
                              <Field label="跳过带渐变弹幕" description="不对已包含渐变样式的弹幕重染色">
                                <Switch
                                  checked={transformOpts.preserveGradient}
                                  onCheckedChange={(v) => setTransformOpts((t) => ({ ...t, preserveGradient: v }))}
                                />
                              </Field>
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      size="sm"
                      disabled={!sourceBundleId || !!blocking || isHeavy || !hasAnyPipelineStep}
                      onClick={() => void onProcess()}
                    >
                      <Play className="size-3.5" />{processedBundleId ? "重新应用综合处理" : "综合处理"}
                    </Button>
                    {processedBundleId && (
                      <Button size="sm" variant="outline" disabled={!!blocking} onClick={clearProcessed}>
                        <RotateCcw className="size-3.5" />还原原始弹幕
                      </Button>
                    )}
                  </div>

                  {processStats && (
                    <div className="space-y-2.5 rounded-xl bg-muted/50 p-3 text-xs">
                      {processStats.detaolu ? (
                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                          <div>
                            <div className="text-muted-foreground">输入</div>
                            <div className="tabular text-sm font-medium">{fmtNum(processStats.inputCount)} 条</div>
                          </div>
                          <div>
                            <div className="text-muted-foreground">最终保留 ({formatPct(processStats.outputCount, processStats.inputCount)})</div>
                            <div className="tabular text-sm font-medium">{fmtNum(processStats.outputCount)} 条</div>
                          </div>
                          <div>
                            <div className="text-muted-foreground">过滤丢弃</div>
                            <div className="tabular text-sm font-medium">{fmtNum(processStats.detaolu.droppedCount)} 条</div>
                          </div>
                          <div>
                            <div className="text-muted-foreground">
                              合并{processStats.detaolu.batchCount ? ` (${processStats.detaolu.batchCount} 批)` : ""}
                            </div>
                            <div className="tabular text-sm font-medium">{fmtNum(processStats.detaolu.mergedCount)} 条</div>
                          </div>
                        </div>
                      ) : (
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <div className="text-muted-foreground">输入</div>
                            <div className="tabular text-sm font-medium">{fmtNum(processStats.inputCount)} 条</div>
                          </div>
                          <div>
                            <div className="text-muted-foreground">最终保留 ({formatPct(processStats.outputCount, processStats.inputCount)})</div>
                            <div className="tabular text-sm font-medium">{fmtNum(processStats.outputCount)} 条</div>
                          </div>
                        </div>
                      )}

                      {processStats.timeline && (
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t pt-2 text-muted-foreground">
                          <span className="font-medium text-foreground">时间轴调整</span>
                          <span>保留 {fmtNum(processStats.timeline.keptCount)} 条</span>
                          <span>丢弃 {fmtNum(processStats.timeline.droppedCount)} 条</span>
                          <span>归零 {fmtNum(processStats.timeline.clampedCount)} 条</span>
                        </div>
                      )}

                      {processStats.transform && (
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t pt-2 text-muted-foreground">
                          <span className="font-medium text-foreground">展示变换</span>
                          <span>采样丢弃 {fmtNum(processStats.transform.sampledDropped)} 条</span>
                          <span>折叠位置 {fmtNum(processStats.transform.placementFolded)} 条</span>
                          <span>颜色变更 {fmtNum(processStats.transform.colorChanged)} 条</span>
                        </div>
                      )}

                      {processStats.detaolu?.blacklistHits && processStats.detaolu.blacklistHits.length > 0 && (
                        <div className="space-y-1.5 border-t pt-2">
                          <div className="font-medium text-foreground">黑名单命中统计</div>
                          <div className="space-y-1">
                            {processStats.detaolu.blacklistHits.map((h) => (
                              <div key={h.pattern} className="space-y-0.5">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="truncate font-mono">{h.pattern}</span>
                                  <Badge variant="secondary" className="tabular">
                                    命中 {fmtNum(h.hitCount)} 条
                                  </Badge>
                                </div>
                                {h.samples.length > 0 && (
                                  <div className="truncate text-muted-foreground">
                                    样本：{h.samples.join(" / ")}
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </CardContent>
              </Card>

              <ToolsExportCard
                activeBundleId={activeBundleId}
                activeRecords={activeSummary?.records ?? 0}
                isProcessed={Boolean(processedBundleId)}
                defaultFileName={defaultExportName}
                sourceAdapterId={singleSourceAdapterId}
                disabled={Boolean(blocking)}
                isHeavy={isHeavy}
                onExport={onExport}
              />
            </TabsContent>

            <TabsContent value="stats" className="mt-4 space-y-4">
              {statsError ? (
                <Empty icon={BarChart3} title="统计失败" desc={statsError} />
              ) : !stats ? (
                <div className="space-y-2 rounded-xl border p-4">
                  <div className="flex items-center justify-between gap-2 text-sm">
                    <span className="font-medium">{localProgress?.label ?? "正在统计…"}</span>
                    <span className="tabular text-xs text-muted-foreground">
                      {localProgress ? progressText(localProgress) : ""}
                    </span>
                  </div>
                  <Progress value={localRatio != null ? Math.round(localRatio * 100) : null} />
                </div>
              ) : (
                <div className="grid gap-4 lg:grid-cols-3">
                  <Card className="lg:col-span-2">
                    <CardHeader><CardTitle>高能进度条</CardTitle><CardDescription>时间轴弹幕密度</CardDescription></CardHeader>
                    <CardContent>
                      {stats.heat.length ? (
                        <BarCompare data={stats.heat} x="t" series={[{ key: "n", label: "弹幕" }]} height={230} />
                      ) : (
                        <div className="py-12 text-center text-xs text-muted-foreground">无时间轴位置数据</div>
                      )}
                    </CardContent>
                  </Card>
                  <Card>
                    <CardHeader><CardTitle>刷屏最多</CardTitle></CardHeader>
                    <CardContent className="space-y-1.5">
                      {stats.content.length ? stats.content.map(([c, n]) => (
                        <div key={c} className="flex justify-between gap-3 text-sm">
                          <span className="truncate">{c}</span>
                          <span className="tabular text-muted-foreground">{fmtNum(n)}</span>
                        </div>
                      )) : <div className="text-xs text-muted-foreground">无文本弹幕数据</div>}
                    </CardContent>
                  </Card>
                  <Card className="lg:col-span-3">
                    <CardHeader><CardTitle>每日弹幕热力</CardTitle></CardHeader>
                    <CardContent>
                      {stats.daily.length ? (
                        <HeatCalendar values={Object.fromEntries(stats.daily)} end={dailyEnd} unit="条" weeks={53} />
                      ) : (
                        <div className="py-8 text-center text-xs text-muted-foreground">当前弹幕缺少发送时间字段，无法绘制每日热力</div>
                      )}
                    </CardContent>
                  </Card>
                  <FieldCard title="位置" buckets={stats.fields.placements} />
                  <FieldCard title="颜色" buckets={stats.fields.colors} />
                  <FieldCard title="字号" buckets={stats.fields.fontSizes} />
                  <FieldCard title="标签" buckets={stats.fields.tags} />
                  <FieldCard title="作者" buckets={stats.fields.authors} />
                  <FieldCard title="平台" buckets={stats.fields.platforms} />
                </div>
              )}
            </TabsContent>
          </Tabs>
        </>
      )}
    </div>
  );
}
