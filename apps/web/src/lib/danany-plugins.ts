import {
  create,
  fromBinary,
  timeline,
  toBinary,
  transform,
  v3,
  type ProgressState,
} from "@ani-uni/dan-any";
import { getClientAsync } from "./danany.ts";
import {
  DetaoluConfigSchema,
  DetaoluReportSchema,
} from "@ani-uni/dan-any/gen/dan_any/v3/detaolu_pb.js";
import { WeightFormulaReportSchema } from "@ani-uni/dan-any/gen/dan_any/v3/weight_formula_pb.js";
import {
  ContentStatsConfigSchema,
  ContentStatsReportSchema,
  DailyHeatmapConfigSchema,
  DailyHeatmapReportSchema,
  FieldStatsConfigSchema,
  FieldStatsReportSchema,
  HeatmapConfigSchema,
  HeatmapReportSchema,
} from "@ani-uni/dan-any/gen/dan_any/v3/analytics_pb.js";

export type PluginProgress = { processed: number; total: number; ratio?: number; state?: ProgressState };

export interface DetaoluOptions {
  timeWindowMs: number;
  maxEditDistance: number;
  maxCosine: number;
  trimEnding: boolean;
  trimSpace: boolean;
  trimWidth: boolean;
  crossMode: boolean;
  keepWhitelistUntouched: boolean;
  blacklist: string[];
  whitelist: string[];
  minWeight: number;
  nonStrict: boolean;
  appendCountSuffix: boolean;
  countSuffixFormat: string;
  normalizeByDistinctOrigins: boolean;
  blacklistSampleLimit: number;
}

export const DEFAULT_DETAOLU: DetaoluOptions = {
  timeWindowMs: 10000,
  maxEditDistance: 0,
  maxCosine: 100,
  trimEnding: true,
  trimSpace: true,
  trimWidth: true,
  crossMode: false,
  keepWhitelistUntouched: false,
  blacklist: [],
  whitelist: [],
  minWeight: 0,
  nonStrict: false,
  appendCountSuffix: false,
  countSuffixFormat: "",
  normalizeByDistinctOrigins: false,
  blacklistSampleLimit: 5,
};

export interface TimelineOptions {
  offsetMs: number;
  scaleRatio: number;
  sourceDurationMs?: number;
  targetDurationMs?: number;
  clipStartMs?: number;
  clipEndMs?: number;
  negativePolicy: "drop" | "clamp";
  applyPlatforms: string[];
}

export const DEFAULT_TIMELINE: TimelineOptions = {
  offsetMs: 0,
  scaleRatio: 1,
  negativePolicy: "drop",
  applyPlatforms: [],
};

export type ColorTransformModeValue = "none" | "reset" | "palette";

export interface TransformOptions {
  maxRecords: number;
  foldTopBottomToScroll: boolean;
  foldReverseToScroll: boolean;
  colorMode: ColorTransformModeValue;
  resetColorHex: string;
  colorPoolHex: string[];
  onlyRecolorWhite: boolean;
  preserveGradient: boolean;
}

export const DEFAULT_COLOR_POOL = ["#ffffff", "#60a5fa", "#34d399", "#fbbf24", "#f472b6", "#a78bfa"];

export const DEFAULT_TRANSFORM: TransformOptions = {
  maxRecords: 0,
  foldTopBottomToScroll: false,
  foldReverseToScroll: false,
  colorMode: "none",
  resetColorHex: "#ffffff",
  colorPoolHex: DEFAULT_COLOR_POOL,
  onlyRecolorWhite: true,
  preserveGradient: true,
};

export function hasActiveTimeline(options?: TimelineOptions): boolean {
  if (!options) return false;
  if (options.clipStartMs !== undefined || options.clipEndMs !== undefined) return true;
  if (Number.isFinite(options.offsetMs) && Math.trunc(options.offsetMs) !== 0) return true;
  if (Number.isFinite(options.scaleRatio) && options.scaleRatio > 0 && Math.abs(options.scaleRatio - 1) > 1e-6) {
    return true;
  }
  if (
    options.sourceDurationMs != null &&
    options.targetDurationMs != null &&
    options.sourceDurationMs > 0 &&
    options.targetDurationMs > 0 &&
    Math.trunc(options.sourceDurationMs) !== Math.trunc(options.targetDurationMs)
  ) {
    return true;
  }
  return false;
}

export function hasActiveTransform(options?: TransformOptions): boolean {
  if (!options) return false;
  return (
    options.maxRecords > 0 ||
    options.foldTopBottomToScroll ||
    options.foldReverseToScroll ||
    options.colorMode !== "none"
  );
}

function parseHexArgb(hex: string): number | undefined {
  const clean = hex.trim().replace(/^#/, "");
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return undefined;
  return (0xff000000 | parseInt(clean, 16)) >>> 0;
}

function detaoluConfig(options: DetaoluOptions) {
  const blacklist = options.blacklist.filter(Boolean).map((pattern) => ({ pattern, isRegex: false }));
  const whitelist = options.whitelist.filter(Boolean).map((pattern) => ({ pattern, isRegex: false }));
  const suffixFormat = options.countSuffixFormat.trim();
  return create(DetaoluConfigSchema, {
    timeWindowMs: options.timeWindowMs,
    maxEditDistance: options.maxEditDistance,
    maxCosine: options.maxCosine,
    trimEnding: options.trimEnding,
    trimSpace: options.trimSpace,
    trimWidth: options.trimWidth,
    crossMode: options.crossMode,
    keepWhitelistUntouched: options.keepWhitelistUntouched,
    blacklist,
    whitelist,
    minWeight: options.minWeight,
    nonStrict: options.nonStrict,
    appendCountSuffix: options.appendCountSuffix || undefined,
    countSuffixFormat: options.appendCountSuffix && suffixFormat ? suffixFormat : undefined,
    normalizeByDistinctOrigins: options.normalizeByDistinctOrigins || undefined,
    blacklistSampleLimit: blacklist.length > 0 ? Math.max(0, Math.trunc(options.blacklistSampleLimit)) : undefined,
  });
}

export type BundleInput = v3.DanmakuBundle | Uint8Array;

function bundlePayload(bundle: BundleInput): Uint8Array {
  return bundle instanceof Uint8Array ? bundle : toBinary(v3.DanmakuBundleSchema, bundle);
}

// 始终传 onProgress 以启用可分片插件的 job 让出；不支持分片的插件由上游自动回退。
function pluginOptions(onProgress?: (p: PluginProgress) => void) {
  return {
    onProgress: onProgress ?? (() => {}),
    progressStepUnits: "auto" as const,
  };
}

export async function applyDefaultWeights(
  bundle: BundleInput,
  onProgress?: (p: PluginProgress) => void,
): Promise<Uint8Array> {
  const response = (await getClientAsync()).plugin(
    "dan_any.plugin.weight-formula",
    "apply_default",
    new Uint8Array(0),
    bundlePayload(bundle),
    pluginOptions(onProgress),
  );
  return response.outputBundle;
}

export async function probeDefaultWeightSignals(leanBundleBytes: Uint8Array): Promise<number> {
  const response = (await getClientAsync()).plugin(
    "dan_any.plugin.weight-formula",
    "apply_default",
    new Uint8Array(0),
    leanBundleBytes,
  );
  if (!response.report.length) return 0;
  return fromBinary(WeightFormulaReportSchema, response.report).signalCount;
}

export type DetaoluMethod = "run" | "strict_deduplicate" | "dedupe" | "merge" | "similar";

export interface ProcessResult {
  bundle: Uint8Array;
  report?: Uint8Array;
}

export async function runDetaolu(
  bundle: BundleInput,
  method: DetaoluMethod,
  options: DetaoluOptions,
  onProgress?: (p: PluginProgress) => void,
): Promise<ProcessResult> {
  const response = (await getClientAsync()).plugin(
    "dan_any.plugin.detaolu",
    method,
    toBinary(DetaoluConfigSchema, detaoluConfig(options)),
    bundlePayload(bundle),
    pluginOptions(onProgress),
  );
  return {
    bundle: response.outputBundle,
    report: response.report.length ? response.report : undefined,
  };
}

export function parseDetaoluReport(bytes: Uint8Array | undefined) {
  return bytes ? fromBinary(DetaoluReportSchema, bytes) : undefined;
}

export async function runTimeline(
  bundle: BundleInput,
  options: TimelineOptions,
  onProgress?: (p: PluginProgress) => void,
) {
  const hasDurationRatio =
    options.sourceDurationMs != null &&
    options.targetDurationMs != null &&
    options.sourceDurationMs > 0 &&
    options.targetDurationMs > 0;
  const hasScale =
    Number.isFinite(options.scaleRatio) &&
    options.scaleRatio > 0 &&
    Math.abs(options.scaleRatio - 1) > 1e-6;
  const config = create(timeline.TimelineConfigSchema, {
    applyPlatforms: options.applyPlatforms.map((s) => s.trim()).filter(Boolean),
    offsetMs: BigInt(Math.trunc(options.offsetMs || 0)),
    scaleRatio: hasScale ? options.scaleRatio : undefined,
    sourceDurationMs: !hasScale && hasDurationRatio ? BigInt(Math.trunc(options.sourceDurationMs!)) : undefined,
    targetDurationMs: !hasScale && hasDurationRatio ? BigInt(Math.trunc(options.targetDurationMs!)) : undefined,
    clipStartMs: options.clipStartMs,
    clipEndMs: options.clipEndMs,
    negativePolicy:
      options.negativePolicy === "clamp"
        ? timeline.TimelineNegativePolicy.TIMELINE_NEGATIVE_CLAMP_ZERO
        : timeline.TimelineNegativePolicy.TIMELINE_NEGATIVE_DROP,
  });
  const response = (await getClientAsync()).plugin(
    "dan_any.plugin.timeline",
    "apply",
    toBinary(timeline.TimelineConfigSchema, config),
    bundlePayload(bundle),
    pluginOptions(onProgress),
  );
  return {
    bundle: response.outputBundle,
    report: response.report.length ? fromBinary(timeline.TimelineReportSchema, response.report) : undefined,
  };
}

export async function runTransform(
  bundle: BundleInput,
  options: TransformOptions,
  onProgress?: (p: PluginProgress) => void,
) {
  const colorMode =
    options.colorMode === "reset"
      ? transform.ColorTransformMode.COLOR_TRANSFORM_RESET
      : options.colorMode === "palette"
        ? transform.ColorTransformMode.COLOR_TRANSFORM_PALETTE
        : transform.ColorTransformMode.COLOR_TRANSFORM_NONE;
  const resetColorArgb =
    options.colorMode === "reset" ? (parseHexArgb(options.resetColorHex) ?? 0xffffffff) : undefined;
  const colorPool =
    options.colorMode === "palette"
      ? options.colorPoolHex.map(parseHexArgb).filter((c): c is number => c !== undefined)
      : [];
  const config = create(transform.TransformConfigSchema, {
    maxRecords: options.maxRecords > 0 ? Math.trunc(options.maxRecords) : undefined,
    foldTopBottomToScroll: options.foldTopBottomToScroll || undefined,
    foldReverseToScroll: options.foldReverseToScroll || undefined,
    colorMode: options.colorMode !== "none" ? colorMode : undefined,
    resetColorArgb,
    colorPool,
    preserveGradient: options.colorMode !== "none" ? options.preserveGradient : undefined,
    onlyRecolorWhite: options.colorMode === "palette" ? options.onlyRecolorWhite : undefined,
  });
  const response = (await getClientAsync()).plugin(
    "dan_any.plugin.transform",
    "apply",
    toBinary(transform.TransformConfigSchema, config),
    bundlePayload(bundle),
    pluginOptions(onProgress),
  );
  return {
    bundle: response.outputBundle,
    report: response.report.length ? fromBinary(transform.TransformReportSchema, response.report) : undefined,
  };
}

export async function heatmap(
  bundle: BundleInput,
  granularityMs = 1000,
  videoDurationMs?: number,
  onProgress?: (p: PluginProgress) => void,
  targetBuckets = 400,
) {
  const response = (await getClientAsync()).plugin(
    "dan_any.plugin.analytics",
    "heatmap",
    toBinary(HeatmapConfigSchema, create(HeatmapConfigSchema, {
      granularityMs,
      videoDurationMs: videoDurationMs || undefined,
      targetBuckets,
    })),
    bundlePayload(bundle),
    pluginOptions(onProgress),
  );
  return fromBinary(HeatmapReportSchema, response.report);
}

export async function contentStats(
  bundle: BundleInput,
  topN = 10,
  onProgress?: (p: PluginProgress) => void,
) {
  const response = (await getClientAsync()).plugin(
    "dan_any.plugin.analytics",
    "content_stats",
    toBinary(ContentStatsConfigSchema, create(ContentStatsConfigSchema, { topN })),
    bundlePayload(bundle),
    pluginOptions(onProgress),
  );
  return fromBinary(ContentStatsReportSchema, response.report);
}

export async function fieldStats(
  bundle: BundleInput,
  topN = 10,
  onProgress?: (p: PluginProgress) => void,
) {
  const response = (await getClientAsync()).plugin(
    "dan_any.plugin.analytics",
    "field_stats",
    toBinary(FieldStatsConfigSchema, create(FieldStatsConfigSchema, { topN })),
    bundlePayload(bundle),
    pluginOptions(onProgress),
  );
  return fromBinary(FieldStatsReportSchema, response.report);
}

export async function dailyHeatmap(
  bundle: BundleInput,
  onProgress?: (p: PluginProgress) => void,
) {
  const response = (await getClientAsync()).plugin(
    "dan_any.plugin.analytics",
    "daily_heatmap",
    toBinary(DailyHeatmapConfigSchema, create(DailyHeatmapConfigSchema, {})),
    bundlePayload(bundle),
    pluginOptions(onProgress),
  );
  return fromBinary(DailyHeatmapReportSchema, response.report);
}
