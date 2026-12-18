import { create, fromBinary, toBinary, v3, type ProgressState } from "@ani-uni/dan-any";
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
  blacklist: string[];
  whitelist: string[];
  minWeight: number;
  nonStrict: boolean;
}

export const DEFAULT_DETAOLU: DetaoluOptions = {
  timeWindowMs: 10000,
  maxEditDistance: 0,
  maxCosine: 100,
  trimEnding: true,
  trimSpace: true,
  trimWidth: true,
  blacklist: [],
  whitelist: [],
  minWeight: 0,
  nonStrict: false,
};

function detaoluConfig(options: DetaoluOptions) {
  return create(DetaoluConfigSchema, {
    timeWindowMs: options.timeWindowMs,
    maxEditDistance: options.maxEditDistance,
    maxCosine: options.maxCosine,
    trimEnding: options.trimEnding,
    trimSpace: options.trimSpace,
    trimWidth: options.trimWidth,
    blacklist: options.blacklist.filter(Boolean).map((pattern) => ({ pattern, isRegex: false })),
    whitelist: options.whitelist.filter(Boolean).map((pattern) => ({ pattern, isRegex: false })),
    minWeight: options.minWeight,
    nonStrict: options.nonStrict,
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
