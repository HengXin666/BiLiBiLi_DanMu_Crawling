import { useEffect, useMemo, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Download,
  RotateCcw,
  Sparkles,
  SlidersHorizontal,
} from "lucide-react";
import {
  Badge,
  Button,
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  Field,
  Input,
  RadioGroup,
  RadioGroupCard,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Separator,
  Slider,
  Switch,
  cn,
} from "../ui.ts";
import { fmtNum } from "../lib/format.ts";
import { OUTPUT_ADAPTERS } from "../lib/danany-catalog.ts";
import {
  assLayoutOptions,
  DEFAULT_ASS_CONFIG,
  exportCapabilityOf,
  type AssConfigDraft,
  type AssFontSizeModeValue,
  type ExportConfigDraft,
  type ExportEmbedModeValue,
} from "../lib/danany-options.ts";

export interface ExportOutputSpec {
  id: string;
  label: string;
  ext: string;
  mime: string;
  category: OutputCategory;
}

export interface ExportSubmitPayload {
  spec: ExportOutputSpec;
  fileName: string;
  exportConfig?: ExportConfigDraft;
}

type OutputCategory = "player" | "platform" | "library";
type CategoryFilter = "all" | OutputCategory;

const PLAYER_IDS = new Set([
  "csv",
  "dan_any.adapter.generic-ass",
  "dan_any.adapter.generic-delimited",
  "dan_any.adapter.dplayer-json",
  "dan_any.adapter.artplayer-json",
]);

const LIBRARY_IDS = new Set([
  "dan_any.adapter.ddplay-json",
  "dan_any.adapter.animeko-json",
  "dan_any.adapter.vod-json",
  "dan_any.adapter.danuni-v3-bundle",
]);

function categoryOf(id: string): OutputCategory {
  if (PLAYER_IDS.has(id)) return "player";
  if (LIBRARY_IDS.has(id)) return "library";
  return "platform";
}

const OUTPUTS: ExportOutputSpec[] = [
  { id: "csv", label: "完整 CSV 表格", ext: "csv", mime: "text/csv", category: "player" },
  ...OUTPUT_ADAPTERS.map((a) => ({
    id: a.id,
    label: a.label,
    ext: a.ext,
    mime: a.mime ?? "application/octet-stream",
    category: categoryOf(a.id),
  })),
];

const OUTPUT_BY_ID = new Map(OUTPUTS.map((o) => [o.id, o]));

const QUICK_OUTPUT_IDS = [
  "dan_any.adapter.generic-ass",
  "dan_any.adapter.bili-xml",
  "dan_any.adapter.ddplay-json",
  "dan_any.adapter.danuni-v3-bundle",
  "csv",
  "dan_any.adapter.generic-delimited",
];

const QUICK_OUTPUTS = QUICK_OUTPUT_IDS
  .map((id) => OUTPUT_BY_ID.get(id))
  .filter((o): o is ExportOutputSpec => Boolean(o));

const CATEGORY_TABS: { id: CategoryFilter; label: string }[] = [
  { id: "all", label: "全部" },
  { id: "player", label: "播放器 / 字幕" },
  { id: "library", label: "弹幕库 / 标准" },
  { id: "platform", label: "视频平台" },
];

const ASS_RES_PRESETS = [
  { label: "720p", x: 1280, y: 720 },
  { label: "1080p", x: 1920, y: 1080 },
  { label: "2K", x: 2560, y: 1440 },
  { label: "4K", x: 3840, y: 2160 },
];

const ASS_AREA_PRESETS = [
  { label: "1/4 屏", value: 0.25 },
  { label: "半屏", value: 0.5 },
  { label: "3/4 屏", value: 0.75 },
  { label: "全屏", value: 1.0 },
];

const ASS_SCENE_PRESETS: { label: string; patch: Partial<AssConfigDraft> }[] = [
  { label: "观影半屏", patch: { scrollArea: 0.5, opacity: 80, bottomReservePx: 90 } },
  { label: "纯净轻量", patch: { includeRaw: false, dropOverflow: true } },
];

const EMBED_MODES: { value: ExportEmbedModeValue; title: string; desc: string; tag?: string }[] = [
  { value: "embed", title: "内嵌保真", desc: "跨平台导出内嵌还原载荷，支持无损重导", tag: "默认" },
  { value: "lossy", title: "有损精简", desc: "体积更小并标记 lossy，不支持无损还原" },
  { value: "none", title: "纯净原生", desc: "不嵌入还原载荷；有损时仍可能写入独立标记" },
];

function isDefaultAss(cfg: AssConfigDraft): boolean {
  return (Object.keys(DEFAULT_ASS_CONFIG) as (keyof AssConfigDraft)[]).every(
    (k) => cfg[k] === DEFAULT_ASS_CONFIG[k],
  );
}

function AssLayoutPreview({ config }: { config: AssConfigDraft }) {
  const aspect = Math.max(0.5, Math.min(2.4, config.playResX / Math.max(1, config.playResY)));
  const { scrollArea, topArea, bottomIgnoreReserve, referenceHeight } = assLayoutOptions(config);
  const height = Math.max(1, Math.trunc(config.playResY));
  const scale = referenceHeight ? height / referenceHeight : 1;
  const reservePx = Math.round(Math.max(0, Math.trunc(config.bottomReservePx)) * scale);
  const fontPx = Math.max(1, Math.round(Math.trunc(config.baseFontSize) * scale));
  const reservePct = Math.min(100, (reservePx / height) * 100);
  const usableHeight = height - reservePx - Math.round(config.lineGap * scale);
  const areaPct = (ratio: number) => Math.max(0, (Math.min(usableHeight, Math.round(height * ratio)) / height) * 100);
  const scrollPct = areaPct(scrollArea);
  const topPct = areaPct(topArea ?? scrollArea);
  const outline = config.outline * scale;
  const shadow = config.shadow * scale;
  const alpha = Math.max(0.08, config.opacity / 100);
  const strokeShadow =
    outline > 0
      ? `0 0 ${Math.min(4, outline)}px rgba(0,0,0,0.95), 0 ${Math.min(3, shadow)}px ${Math.min(4, shadow + 1)}px rgba(0,0,0,0.75)`
      : shadow > 0
        ? `1px 1px ${Math.min(4, shadow)}px rgba(0,0,0,0.85)`
        : "none";

  return (
    <div className="flex flex-col justify-between gap-2 rounded-xl border bg-background/70 p-3">
      <div className="flex items-center justify-between text-xs">
        <span className="font-medium text-muted-foreground">版面预览</span>
        <span className="tabular text-muted-foreground">
          {config.playResX} × {config.playResY}
        </span>
      </div>

      <div
        className="relative w-full overflow-hidden rounded-lg border bg-zinc-950/95"
        style={{ aspectRatio: String(aspect) }}
      >
        <div
          className="absolute inset-x-0 top-0 border-b border-dashed border-sky-400/60 bg-sky-500/10 transition-all"
          style={{ height: `${scrollPct}%` }}
        >
          <div
            className="flex h-full flex-col justify-evenly overflow-hidden px-2 py-1 text-[10px] leading-tight text-white"
            style={{
              opacity: alpha,
              fontWeight: config.bold ? 700 : 400,
              textShadow: strokeShadow,
            }}
          >
            <div className="truncate text-right">前方高能预警 233333</div>
            {scrollPct >= 30 && <div className="truncate text-left text-sky-200">这段演出太神了！！</div>}
          </div>
          <span className="absolute right-1 bottom-0.5 rounded bg-zinc-950/75 px-1 text-[9px] text-sky-300">
            滚动区 {Math.round(scrollPct)}%
          </span>
        </div>

        {reservePct > 0 && (
          <div
            className="absolute inset-x-0 bottom-0 flex items-center justify-center border-t border-dashed border-amber-400/60 bg-amber-500/15 transition-all"
            style={{ height: `${reservePct}%` }}
          >
            <span className="text-[9px] text-amber-200">字幕预留 {reservePx}px</span>
          </div>
        )}
        <div
          className="absolute left-0 w-1/2 border-t border-dashed border-emerald-400/80"
          style={{ top: `${topPct}%` }}
        />
        <div
          className="absolute right-0 w-1/2 border-b border-dashed border-violet-400/80"
          style={{ bottom: `${bottomIgnoreReserve ? 0 : reservePct}%` }}
        />
      </div>

      <div className="flex flex-wrap gap-x-3 text-[11px] text-muted-foreground">
        <span><span className="text-emerald-500">●</span> 顶部区 {Math.round(topPct)}%</span>
        <span><span className="text-violet-500">●</span> 底部固定{bottomIgnoreReserve ? "（忽略字幕预留）" : ""}</span>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-muted-foreground">
        <span className="truncate">{config.fontName || DEFAULT_ASS_CONFIG.fontName}</span>
        <span className="tabular">
          {fontPx}px · {config.opacity}% · {(config.scrollTimeMs / 1000).toFixed(1)}s
        </span>
      </div>
    </div>
  );
}

interface ToolsExportCardProps {
  activeBundleId: string | null;
  activeRecords: number;
  isProcessed: boolean;
  defaultFileName: string;
  sourceAdapterId?: string;
  disabled: boolean;
  isHeavy: boolean;
  onExport: (payload: ExportSubmitPayload) => Promise<void>;
}

export function ToolsExportCard({
  activeBundleId,
  activeRecords,
  isProcessed,
  defaultFileName,
  sourceAdapterId,
  disabled,
  isHeavy,
  onExport,
}: ToolsExportCardProps) {
  const [output, setOutput] = useState("dan_any.adapter.generic-ass");
  const [category, setCategory] = useState<CategoryFilter>("all");
  const [exportName, setExportName] = useState(defaultFileName);
  const [exportNameEdited, setExportNameEdited] = useState(false);

  const [assConfig, setAssConfig] = useState<AssConfigDraft>(DEFAULT_ASS_CONFIG);
  const [showAssMore, setShowAssMore] = useState(false);
  const [embedMode, setEmbedMode] = useState<ExportEmbedModeValue>("embed");
  const [skipCommand, setSkipCommand] = useState(true);
  const [biliXmlLegacyP8, setBiliXmlLegacyP8] = useState(false);
  const [ddplayEmitColorV2, setDdplayEmitColorV2] = useState(false);
  const [bundleTitle, setBundleTitle] = useState("");

  useEffect(() => {
    if (!activeBundleId) {
      setExportNameEdited(false);
      setExportName(defaultFileName);
      return;
    }
    if (!exportNameEdited) setExportName(defaultFileName);
  }, [activeBundleId, defaultFileName, exportNameEdited]);

  const currentSpec = useMemo(() => OUTPUT_BY_ID.get(output) ?? OUTPUTS[0], [output]);
  const exportCap = useMemo(() => exportCapabilityOf(output), [output]);
  const filteredOutputs = useMemo(
    () => (category === "all" ? OUTPUTS : OUTPUTS.filter((o) => o.category === category)),
    [category],
  );
  const assModified = useMemo(() => !isDefaultAss(assConfig), [assConfig]);
  const adapterModified = useMemo(
    () =>
      (exportCap.hasEmbedMode && embedMode !== "embed") ||
      (exportCap.hasSkipCommand && !skipCommand) ||
      (exportCap.hasBiliXmlLegacyP8 && biliXmlLegacyP8) ||
      (exportCap.hasDdplayEmitColorV2 && ddplayEmitColorV2) ||
      (exportCap.hasTitle && bundleTitle.trim().length > 0),
    [exportCap, embedMode, skipCommand, biliXmlLegacyP8, ddplayEmitColorV2, bundleTitle],
  );

  const selectOutput = (id: string) => {
    const spec = OUTPUT_BY_ID.get(id);
    if (!spec) return;
    setOutput(id);
    if (category !== "all" && spec.category !== category) {
      setCategory("all");
    }
  };

  const selectCategory = (next: CategoryFilter) => {
    setCategory(next);
    if (next !== "all" && currentSpec.category !== next) {
      const first = OUTPUTS.find((o) => o.category === next);
      if (first) setOutput(first.id);
    }
  };

  const resetAdapterOptions = () => {
    setEmbedMode("embed");
    setSkipCommand(true);
    setBiliXmlLegacyP8(false);
    setDdplayEmitColorV2(false);
    setBundleTitle("");
  };

  const buildExportConfig = (): ExportConfigDraft | undefined => {
    if (exportCap.kind === "ass") return { ass: assConfig };
    if (exportCap.kind !== "adapter") return undefined;
    return {
      embedMode: exportCap.hasEmbedMode ? embedMode : undefined,
      skipCommand: exportCap.hasSkipCommand ? skipCommand : undefined,
      biliXmlLegacyP8: exportCap.hasBiliXmlLegacyP8 ? biliXmlLegacyP8 : undefined,
      ddplayEmitColorV2: exportCap.hasDdplayEmitColorV2 ? ddplayEmitColorV2 : undefined,
      title: exportCap.hasTitle ? bundleTitle : undefined,
    };
  };

  const resolvedFileName = (exportName.trim() || defaultFileName).replace(/[\\/:*?"<>|]/g, "_");
  const canDownload = Boolean(activeBundleId) && !disabled && !isHeavy && activeRecords > 0;
  const sourceOutputSpec = sourceAdapterId ? OUTPUT_BY_ID.get(sourceAdapterId) : undefined;

  return (
    <Card>
      <CardHeader>
        <CardTitle>导出</CardTitle>
        <CardDescription>
          选择目标格式并按需调整参数，浏览器本地生成并直接下载。
        </CardDescription>
        <CardAction>
          <Badge variant={isProcessed ? "secondary" : "outline"} className="tabular">
            {isProcessed ? "已处理" : "原始弹幕"} · {fmtNum(activeRecords)} 条
          </Badge>
        </CardAction>
      </CardHeader>

      <CardContent className="space-y-4">
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted-foreground">常用格式</span>
            {sourceOutputSpec && sourceOutputSpec.id !== output && (
              <Button
                size="sm"
                variant="ghost"
                className="h-6 px-2 text-xs text-muted-foreground"
                onClick={() => selectOutput(sourceOutputSpec.id)}
              >
                切回源格式：{sourceOutputSpec.label}
              </Button>
            )}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {QUICK_OUTPUTS.map((o) => {
              const active = output === o.id;
              return (
                <Button
                  key={o.id}
                  size="sm"
                  variant={active ? "default" : "outline"}
                  className="h-7 gap-1.5 px-2.5 text-xs"
                  onClick={() => selectOutput(o.id)}
                >
                  <span>{o.label}</span>
                  <span className={cn("text-[11px]", active ? "opacity-80" : "text-muted-foreground")}>
                    .{o.ext}
                  </span>
                </Button>
              );
            })}
          </div>
        </div>

        <div className="rounded-xl border bg-muted/15 p-3">
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-1">
              {CATEGORY_TABS.map((t) => (
                <Button
                  key={t.id}
                  size="sm"
                  variant={category === t.id ? "secondary" : "ghost"}
                  className="h-7 px-2.5 text-xs"
                  onClick={() => selectCategory(t.id)}
                >
                  {t.label}
                </Button>
              ))}
            </div>
            <div className="w-full sm:w-64">
              <Select value={output} onValueChange={selectOutput}>
                <SelectTrigger size="sm" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {filteredOutputs.map((o) => (
                    <SelectItem key={o.id} value={o.id}>
                      {o.label} (.{o.ext})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </div>

        {exportCap.kind === "ass" && (
          <div className="space-y-4 rounded-xl border bg-muted/20 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-medium">
                <SlidersHorizontal className="size-3.5 text-muted-foreground" />
                <span>ASS 字幕排版配置</span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {ASS_SCENE_PRESETS.map((scene) => (
                  <Button
                    key={scene.label}
                    size="sm"
                    variant="outline"
                    className="h-6 gap-1 px-2 text-xs"
                    onClick={() => setAssConfig((c) => ({ ...c, ...scene.patch }))}
                  >
                    <Sparkles className="size-3" />
                    {scene.label}
                  </Button>
                ))}
                {assModified && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-6 px-2 text-xs"
                    onClick={() => setAssConfig(DEFAULT_ASS_CONFIG)}
                  >
                    <RotateCcw className="size-3" />恢复默认
                  </Button>
                )}
              </div>
            </div>

            <div className="grid gap-4 lg:grid-cols-[1fr_240px]">
              <div className="space-y-3.5">
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field
                    label="画布分辨率 (px)"
                    aside={
                      <div className="flex items-center gap-1">
                        {ASS_RES_PRESETS.map((preset) => (
                          <button
                            key={preset.label}
                            type="button"
                            onClick={() => setAssConfig((c) => ({ ...c, playResX: preset.x, playResY: preset.y }))}
                            className={cn(
                              "rounded px-1.5 py-0.5 text-[11px] transition-colors",
                              assConfig.playResX === preset.x && assConfig.playResY === preset.y
                                ? "bg-secondary font-medium text-foreground"
                                : "text-muted-foreground hover:bg-muted",
                            )}
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>
                    }
                  >
                    <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-1.5">
                      <Input
                        type="number"
                        min={1}
                        aria-label="画布宽度"
                        value={assConfig.playResX}
                        onChange={(e) => setAssConfig((c) => ({ ...c, playResX: Math.max(1, +e.target.value || 1920) }))}
                      />
                      <span className="text-xs text-muted-foreground">×</span>
                      <Input
                        type="number"
                        min={1}
                        aria-label="画布高度"
                        value={assConfig.playResY}
                        onChange={(e) => setAssConfig((c) => ({ ...c, playResY: Math.max(1, +e.target.value || 1080) }))}
                      />
                    </div>
                  </Field>

                  <Field label="底部字幕预留 (px)" description="约束滚动和顶部弹幕；底部固定弹幕可单独忽略">
                    <Input
                      type="number"
                      min={0}
                      step={10}
                      value={assConfig.bottomReservePx}
                      onChange={(e) => setAssConfig((c) => ({ ...c, bottomReservePx: Math.max(0, +e.target.value || 0) }))}
                    />
                  </Field>
                  <Field label="顶部固定区域 (%)" description="留空则跟随滚动区，仍受字幕预留限制">
                    <Input
                      type="number"
                      min={1}
                      max={100}
                      value={assConfig.topArea == null ? "" : Math.round(assConfig.topArea * 100)}
                      onChange={(e) => {
                        const value = e.target.valueAsNumber;
                        setAssConfig((c) => ({ ...c, topArea: Number.isFinite(value) ? Math.min(100, Math.max(1, value)) / 100 : undefined }));
                      }}
                    />
                  </Field>
                  <Field label="基准画布高度 (px)" description="留空不缩放；否则按当前画布高度与基准高度的比例缩放字号、描边、行距和预留">
                    <Input
                      type="number"
                      min={1}
                      value={assConfig.referenceHeight ?? ""}
                      onChange={(e) => {
                        const value = e.target.valueAsNumber;
                        setAssConfig((c) => ({ ...c, referenceHeight: Number.isFinite(value) ? Math.max(1, Math.trunc(value)) : undefined }));
                      }}
                    />
                  </Field>
                  <Field label="底部固定弹幕忽略字幕预留">
                    <Switch
                      checked={assConfig.bottomIgnoreReserve}
                      onCheckedChange={(v) => setAssConfig((c) => ({ ...c, bottomIgnoreReserve: v }))}
                    />
                  </Field>
                </div>

                <div className="grid gap-3 sm:grid-cols-3">
                  <Field label="字体名称">
                    <Input
                      value={assConfig.fontName}
                      placeholder="SimHei"
                      onChange={(e) => setAssConfig((c) => ({ ...c, fontName: e.target.value }))}
                    />
                  </Field>
                  <Field label="基础字号 (px)">
                    <Input
                      type="number"
                      min={1}
                      value={assConfig.baseFontSize}
                      onChange={(e) => setAssConfig((c) => ({ ...c, baseFontSize: Math.max(1, +e.target.value || 25) }))}
                    />
                  </Field>
                  <Field label="字号模式">
                    <Select
                      value={assConfig.fontSizeMode}
                      onValueChange={(v) => setAssConfig((c) => ({ ...c, fontSizeMode: v as AssFontSizeModeValue }))}
                    >
                      <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="fallback">缺省回退 (保留原字号)</SelectItem>
                        <SelectItem value="override">全部覆写 (统一字号)</SelectItem>
                        <SelectItem value="scale">等比缩放 (25px 基准)</SelectItem>
                      </SelectContent>
                    </Select>
                  </Field>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <Field
                    label="滚动显示区域"
                    aside={
                      <div className="flex items-center gap-1">
                        {ASS_AREA_PRESETS.map((p) => (
                          <button
                            key={p.label}
                            type="button"
                            onClick={() => setAssConfig((c) => ({ ...c, scrollArea: p.value }))}
                            className={cn(
                              "rounded px-1.5 py-0.5 text-[11px] transition-colors",
                              Math.abs(assConfig.scrollArea - p.value) < 0.01
                                ? "bg-secondary font-medium text-foreground"
                                : "text-muted-foreground hover:bg-muted",
                            )}
                          >
                            {p.label}
                          </button>
                        ))}
                      </div>
                    }
                  >
                    <Slider
                      value={[Math.round(assConfig.scrollArea * 100)]}
                      min={10}
                      max={100}
                      step={5}
                      onValueChange={(v) => setAssConfig((c) => ({ ...c, scrollArea: v[0] / 100 }))}
                    />
                  </Field>

                  <Field
                    label="不透明度"
                    description="0% 全透明 · 100% 不透明"
                    aside={<span className="tabular text-xs font-medium">{assConfig.opacity}%</span>}
                  >
                    <Slider
                      value={[assConfig.opacity]}
                      min={0}
                      max={100}
                      step={5}
                      onValueChange={(v) => setAssConfig((c) => ({ ...c, opacity: v[0] }))}
                    />
                  </Field>
                </div>
              </div>

              <AssLayoutPreview config={assConfig} />
            </div>

            <div className="rounded-lg border bg-background/60">
              <button
                type="button"
                onClick={() => setShowAssMore((v) => !v)}
                className="flex w-full items-center justify-between px-3 py-2 text-xs font-medium text-muted-foreground hover:text-foreground"
              >
                <span className="flex items-center gap-1.5">
                  {showAssMore ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
                  速度、间距与高级排版
                </span>
                <span className="tabular">
                  滚动 {(assConfig.scrollTimeMs / 1000).toFixed(0)}s · 描边 {assConfig.outline} · 阴影 {assConfig.shadow}
                </span>
              </button>
              {showAssMore && (
                <div className="space-y-3.5 border-t p-3">
                  <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-4">
                    <Field label="滚动时长 (ms)">
                      <Input
                        type="number"
                        min={100}
                        step={500}
                        value={assConfig.scrollTimeMs}
                        onChange={(e) => setAssConfig((c) => ({ ...c, scrollTimeMs: Math.max(100, +e.target.value || 8000) }))}
                      />
                    </Field>
                    <Field label="顶/底固定时长 (ms)">
                      <Input
                        type="number"
                        min={100}
                        step={500}
                        value={assConfig.fixTimeMs}
                        onChange={(e) => setAssConfig((c) => ({ ...c, fixTimeMs: Math.max(100, +e.target.value || 4000) }))}
                      />
                    </Field>
                    <Field label="碰撞最大延迟 (ms)">
                      <Input
                        type="number"
                        min={0}
                        step={200}
                        value={assConfig.maxDelayMs}
                        onChange={(e) => setAssConfig((c) => ({ ...c, maxDelayMs: Math.max(0, +e.target.value || 0) }))}
                      />
                    </Field>
                    <Field label="文本宽度缩放">
                      <Input
                        type="number"
                        min={0.2}
                        max={3}
                        step={0.05}
                        value={assConfig.widthScale}
                        onChange={(e) => setAssConfig((c) => ({ ...c, widthScale: Math.max(0.2, +e.target.value || 1) }))}
                      />
                    </Field>
                    <Field label="描边宽度">
                      <Input
                        type="number"
                        min={0}
                        step={0.5}
                        value={assConfig.outline}
                        onChange={(e) => setAssConfig((c) => ({ ...c, outline: Math.max(0, +e.target.value || 0) }))}
                      />
                    </Field>
                    <Field label="阴影深度">
                      <Input
                        type="number"
                        min={0}
                        step={0.5}
                        value={assConfig.shadow}
                        onChange={(e) => setAssConfig((c) => ({ ...c, shadow: Math.max(0, +e.target.value || 0) }))}
                      />
                    </Field>
                    <Field label="行间距 (px)">
                      <Input
                        type="number"
                        min={0}
                        step={1}
                        value={assConfig.lineGap}
                        onChange={(e) => setAssConfig((c) => ({ ...c, lineGap: Math.max(0, +e.target.value || 0) }))}
                      />
                    </Field>
                    <Field label="左右边距 (px)">
                      <Input
                        type="number"
                        min={0}
                        step={2}
                        value={assConfig.sideMargin}
                        onChange={(e) => setAssConfig((c) => ({ ...c, sideMargin: Math.max(0, +e.target.value || 0) }))}
                      />
                    </Field>
                  </div>

                  <Separator />

                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    <Field label="默认粗体">
                      <Switch checked={assConfig.bold} onCheckedChange={(v) => setAssConfig((c) => ({ ...c, bold: v }))} />
                    </Field>
                    <Field label="强制覆写粗体">
                      <Switch checked={assConfig.overrideBold} onCheckedChange={(v) => setAssConfig((c) => ({ ...c, overrideBold: v }))} />
                    </Field>
                    <Field label="强制覆写原透明度">
                      <Switch checked={assConfig.overrideOpacity} onCheckedChange={(v) => setAssConfig((c) => ({ ...c, overrideOpacity: v }))} />
                    </Field>
                    <Field label="轨道溢出时丢弃">
                      <Switch checked={assConfig.dropOverflow} onCheckedChange={(v) => setAssConfig((c) => ({ ...c, dropOverflow: v }))} />
                    </Field>
                    <Field label="嵌入原始元数据注释">
                      <Switch checked={assConfig.includeRaw} onCheckedChange={(v) => setAssConfig((c) => ({ ...c, includeRaw: v }))} />
                    </Field>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {exportCap.kind === "adapter" && (
          <div className="space-y-3.5 rounded-xl border bg-muted/20 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-medium">
                <SlidersHorizontal className="size-3.5 text-muted-foreground" />
                <span>{currentSpec.label} 导出选项</span>
              </div>
              {adapterModified && (
                <Button size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={resetAdapterOptions}>
                  <RotateCcw className="size-3" />恢复默认
                </Button>
              )}
            </div>

            {exportCap.hasEmbedMode && (
              <div className="space-y-2">
                <div className="text-xs font-medium text-muted-foreground">跨格式保真模式</div>
                <RadioGroup
                  value={embedMode}
                  onValueChange={(v) => setEmbedMode(v as ExportEmbedModeValue)}
                  className="grid gap-2 md:grid-cols-3"
                >
                  {EMBED_MODES.map((m) => (
                    <RadioGroupCard
                      key={m.value}
                      value={m.value}
                      title={m.title}
                      description={m.desc}
                      aside={m.tag ? <Badge variant="secondary">{m.tag}</Badge> : undefined}
                    />
                  ))}
                </RadioGroup>
              </div>
            )}

            {(exportCap.hasSkipCommand || exportCap.hasBiliXmlLegacyP8 || exportCap.hasDdplayEmitColorV2) && (
              <div className="grid gap-3 sm:grid-cols-2">
                {exportCap.hasSkipCommand && (
                  <Field
                    label="跳过互动 / 命令弹幕"
                    description="导出 B 站格式时忽略投票、评分等互动命令弹幕"
                  >
                    <Switch checked={skipCommand} onCheckedChange={setSkipCommand} />
                  </Field>
                )}
                {exportCap.hasBiliXmlLegacyP8 && (
                  <Field
                    label="旧版 8 字段 p 属性"
                    description="省略第 9 字段权重，兼容仅支持 8 字段的旧播放器"
                  >
                    <Switch checked={biliXmlLegacyP8} onCheckedChange={setBiliXmlLegacyP8} />
                  </Field>
                )}
                {exportCap.hasDdplayEmitColorV2 && (
                  <Field
                    label="输出渐变色字段 (color_v2)"
                    description="在弹弹Play JSON 中写出渐变色扩展信息"
                  >
                    <Switch checked={ddplayEmitColorV2} onCheckedChange={setDdplayEmitColorV2} />
                  </Field>
                )}
              </div>
            )}

            {exportCap.hasTitle && (
              <Field label="Bundle 标题 (title)" description="可选，写入交换容器头 BundleHeader.title">
                <Input
                  placeholder="留空则不设置标题"
                  value={bundleTitle}
                  onChange={(e) => setBundleTitle(e.target.value)}
                />
              </Field>
            )}
          </div>
        )}

        {output === "csv" && (
          <div className="rounded-xl border bg-muted/15 px-3.5 py-2.5 text-xs text-muted-foreground">
            包含完整 12 列（ID、时间、位置、内容、字号、颜色、发送时间、作者、平台、适配器、摘要、权重），适合表格分析与二次处理。
          </div>
        )}

        {output === "dan_any.adapter.generic-delimited" && (
          <div className="rounded-xl border bg-muted/15 px-3.5 py-2.5 text-xs text-muted-foreground">
            输出精简 2 列（<code className="font-mono">&lt;秒&gt;,&lt;文本&gt;</code>），适合轻量文本导入或脚本消费。
          </div>
        )}
      </CardContent>

      <CardFooter className="flex flex-col items-stretch justify-between gap-3 border-t pt-4 sm:flex-row sm:items-center">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <div className="flex min-w-0 flex-1 items-center overflow-hidden rounded-lg border bg-background focus-within:ring-2 focus-within:ring-ring/40">
            <Input
              aria-label="导出文件名"
              value={exportName}
              placeholder={defaultFileName}
              onChange={(e) => {
                setExportName(e.target.value);
                setExportNameEdited(e.target.value.trim().length > 0);
              }}
              className="border-0 shadow-none focus-visible:ring-0"
            />
            <span className="shrink-0 border-l bg-muted/40 px-2.5 py-1.5 font-mono text-xs text-muted-foreground">
              .{currentSpec.ext}
            </span>
          </div>
          {exportNameEdited && (
            <Button
              size="sm"
              variant="ghost"
              title="恢复默认文件名"
              className="h-8 shrink-0 px-2 text-xs text-muted-foreground"
              onClick={() => {
                setExportName(defaultFileName);
                setExportNameEdited(false);
              }}
            >
              <RotateCcw className="size-3.5" />
            </Button>
          )}
        </div>

        <div className="flex items-center justify-end gap-2.5">
          {isHeavy && (
            <span className="text-xs text-muted-foreground">体积过大，请拆分或使用 CLI</span>
          )}
          {!isHeavy && activeRecords === 0 && (
            <span className="text-xs text-muted-foreground">当前没有可导出的弹幕</span>
          )}
          <Button
            disabled={!canDownload}
            onClick={() =>
              void onExport({
                spec: currentSpec,
                fileName: resolvedFileName,
                exportConfig: buildExportConfig(),
              })
            }
          >
            <Download className="size-4" />
            下载 .{currentSpec.ext}
          </Button>
        </div>
      </CardFooter>
    </Card>
  );
}
