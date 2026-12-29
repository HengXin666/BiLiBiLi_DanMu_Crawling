import { fromBinary, ProgressPhase, v3 } from "@ani-uni/dan-any";
import { BY_ID } from "./danany-catalog.ts";
import {
  detectFormat,
  ensureReady,
  exportBundle,
  formatDanAnyError,
  getClientAsync,
  importRawWithAdapter,
  isLossyReimportError,
  mergeBundleBytes,
  validateBundle,
} from "./danany.ts";
import {
  applyDefaultWeights,
  contentStats,
  dailyHeatmap,
  DEFAULT_DETAOLU,
  fieldStats,
  hasActiveTimeline,
  hasActiveTransform,
  heatmap,
  parseDetaoluReport,
  probeDefaultWeightSignals,
  runTimeline,
  runDetaolu,
  runTransform,
  type DetaoluOptions,
  type PluginProgress,
} from "./danany-plugins.ts";
import { danmakuBundleToCsv } from "./danany-csv.ts";
import { encodeExportConfig, encodeImportConfig } from "./danany-options.ts";
import { ProgressBridge } from "./danany-progress.ts";
import type {
  BlacklistHitStat,
  BundleSummary,
  DanAnyProgress,
  DanAnyRequest,
  DetaoluStats,
  ProcessPipelineStats,
  StatBucket,
  StatsPayload,
  TimelineStats,
  TransformStats,
  WeightCoverage,
} from "./danany-worker.ts";

type WorkerResponse =
  | { id: number; ok: true; result: unknown }
  | { id: number; ok: false; error: string; lossyAdapterId?: string }
  | { id: number; progress: DanAnyProgress };

const ctx = self as unknown as {
  onmessage: ((event: MessageEvent<DanAnyRequest>) => void) | null;
  postMessage: (message: WorkerResponse, transfer?: Transferable[]) => void;
};

const PLACEMENT: Record<number, string> = {
  // dan-any: mode 7/8/9 (高级/代码/BAS) 及未知 mode -> PLACEMENT_UNSPECIFIED.
  0: "高级/代码/BAS", 1: "滚动 (右→左)", 2: "逆向滚动 (左→右)", 3: "顶部", 4: "底部",
};
const TAG: Record<number, string> = {
  0: "普通", 1: "字幕/科普", 2: "高级 (特殊渲染)", 3: "交互", 4: "受保护", 5: "直播来源",
};

// 处理/导出/CSV 在浏览器堆内需要保留完整来源并序列化, 超过该上限提示改用 CLI 以免标签页 OOM.
const HEAVY_BUNDLE_BYTES = 192 * 1024 * 1024;

const bundles = new Map<string, Uint8Array>();
const summaries = new Map<string, BundleSummary>();
let bundleSeq = 0;
let progressBridge: ProgressBridge | null = null;

async function withProgress<T>(
  id: number,
  label: string,
  run: () => Promise<T>,
  recordTotal?: number,
): Promise<T> {
  if (!progressBridge) progressBridge = new ProgressBridge(await getClientAsync());
  const emit = (p: DanAnyProgress) => ctx.postMessage({ id, progress: p });
  progressBridge.start(label, emit, recordTotal);
  try {
    return await run();
  } finally {
    progressBridge.stop();
  }
}

function putBundle(bytes: Uint8Array, summary?: BundleSummary): string {
  const id = `b${++bundleSeq}`;
  bundles.set(id, bytes);
  if (summary) summaries.set(id, summary);
  return id;
}

function getBundle(id: string): Uint8Array {
  const bytes = bundles.get(id);
  if (!bytes) throw new Error("批次已失效，请重新导入文件");
  return bytes;
}

async function getSummary(id: string): Promise<BundleSummary> {
  const cached = summaries.get(id);
  if (cached) return cached;
  const summary = await summarize(getBundle(id));
  summaries.set(id, summary);
  return summary;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KiB", "MiB", "GiB"];
  let value = bytes / 1024;
  let i = 0;
  while (value >= 1024 && i + 1 < units.length) { value /= 1024; i++; }
  return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[i]}`;
}

function assertLight(bytes: Uint8Array, action: string) {
  if (bytes.length > HEAVY_BUNDLE_BYTES) {
    throw new Error(
      `文件过大（${formatSize(bytes.length)} 弹幕数据），浏览器内${action}内存不足；请拆分文件或改用 CLI。`,
    );
  }
}

async function probeWeightCoverage(
  bytes: Uint8Array,
  records: number,
  existingSignals: number,
): Promise<WeightCoverage> {
  if (records === 0) {
    return { status: "empty", weighted: 0, missing: 0, total: 0, source: "none" };
  }
  if (bytes.length > HEAVY_BUNDLE_BYTES) {
    return { status: "unknown", weighted: 0, missing: 0, total: records, source: "none" };
  }
  if (existingSignals >= records) {
    return { status: "full", weighted: records, missing: 0, total: records, source: "preset" };
  }

  let formulaSignals = 0;
  try {
    const client = await getClientAsync();
    // 保留 record.id、来源索引及扩展、关联和共享来源元数据。
    const lean = client.projectBatch(bytes, {
      topLevelFields: [1, 2, 3, 11],
      recordFields: [1],
      originFields: [1, 2, 7],
      linkFields: [1, 2],
    });
    formulaSignals = await probeDefaultWeightSignals(lean);
  } catch {
    formulaSignals = 0;
  }

  const usePreset = existingSignals > formulaSignals;
  const weighted = Math.min(records, usePreset ? existingSignals : formulaSignals);
  const missing = Math.max(0, records - weighted);
  const source = weighted === 0 ? "none" : usePreset ? "preset" : "formula";
  const status = weighted === 0 ? "missing_all" : missing > 0 ? "partial" : "full";
  return { status, weighted, missing, total: records, source };
}

async function summarize(bytes: Uint8Array): Promise<BundleSummary> {
  const info = (await getClientAsync()).batchSummary(bytes, { include: ["advanced", "authors"] });
  const weight = await probeWeightCoverage(bytes, info.records, info.weightSignals);
  return {
    records: info.records,
    advanced: info.advancedRecords,
    authors: info.distinctAuthors,
    bytes: info.bytes,
    weight,
    heavy: info.bytes > HEAVY_BUNDLE_BYTES,
  };
}

function cssColor(argb: number): string {
  const rgb = argb & 0x00ffffff;
  return `#${rgb.toString(16).padStart(6, "0")}`;
}

function timeLabel(ms: number): string {
  const total = Math.floor(ms / 1000);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

function reply(id: number, result: unknown, transfer: Transferable[] = []) {
  ctx.postMessage({ id, ok: true, result }, transfer);
}

function sendProgress(id: number, progress: DanAnyProgress) {
  ctx.postMessage({ id, progress });
}

function sendRecords(id: number, label: string, processed: number, total: number) {
  sendProgress(id, {
    kind: "records",
    label,
    processed,
    total,
    ratio: total > 0 ? Math.max(0, Math.min(1, processed / total)) : undefined,
  });
}

function stageProgress(id: number, label: string, base: number, span: number, total: number) {
  return (p: PluginProgress) => {
    const local = p.ratio ?? (p.total > 0 ? p.processed / p.total : 0);
    const clamped = Math.max(0, Math.min(1, local));
    sendRecords(id, label, Math.round(base + clamped * span), total);
  };
}

function mergeBlacklistHits(
  acc: Map<string, BlacklistHitStat>,
  incoming: { pattern: string; hitCount: number; samples: string[] }[],
  sampleLimit: number,
) {
  for (const item of incoming) {
    let cur = acc.get(item.pattern);
    if (!cur) {
      cur = { pattern: item.pattern, hitCount: 0, samples: [] };
      acc.set(item.pattern, cur);
    }
    cur.hitCount += item.hitCount;
    for (const s of item.samples) {
      if (cur.samples.length >= sampleLimit) break;
      if (!cur.samples.includes(s)) cur.samples.push(s);
    }
  }
}

async function computeStats(reqId: number, bundleId: string): Promise<StatsPayload> {
  const client = await getClientAsync();
  const bytes = getBundle(bundleId);
  const totalRecords = (await getSummary(bundleId)).records;
  const totalUnits = totalRecords * 4;

  // 热力/内容/每日只需要 records(1); 字段分布还需要精简后的 origins(2) 与 origin_links(3).
  const lean = client.projectBatch(bytes, { topLevelFields: [1] });
  const fieldLean = client.projectBatch(bytes, {
    topLevelFields: [1, 2, 3],
    originFields: [1, 2, 3, 7],
    linkFields: [1, 2],
  });

  sendRecords(reqId, "正在统计 · 高能进度 (1/4)", 0, totalUnits);
  const h = await heatmap(lean, 0, undefined, stageProgress(reqId, "正在统计 · 高能进度 (1/4)", 0, totalRecords, totalUnits), 400);
  const c = await contentStats(lean, 10, stageProgress(reqId, "正在统计 · 刷屏内容 (2/4)", totalRecords, totalRecords, totalUnits));
  const f = await fieldStats(fieldLean, 10, stageProgress(reqId, "正在统计 · 字段分布 (3/4)", totalRecords * 2, totalRecords, totalUnits));
  const d = await dailyHeatmap(lean, stageProgress(reqId, "正在统计 · 每日热力 (4/4)", totalRecords * 3, totalRecords, totalUnits));
  if (totalUnits > 0) sendRecords(reqId, "正在统计 · 完成", totalUnits, totalUnits);

  const buckets = <T>(items: T[], map: (x: T) => StatBucket): StatBucket[] => items.map(map);
  return {
    heat: h.points.map((p) => ({ t: timeLabel(p.timeMs), n: p.count })),
    daily: d.days.map((day) => [day.date, day.count] as [string, number]),
    content: c.items.map((i) => [i.text, i.count] as [string, number]),
    fields: {
      placements: buckets(f.placements, (p) => ({ label: PLACEMENT[p.placement] ?? `位置 ${p.placement}`, count: p.count })),
      colors: buckets(f.colors, (p) => ({ label: cssColor(p.colorArgb), count: p.count, color: cssColor(p.colorArgb) })),
      fontSizes: buckets(f.fontSizes, (p) => ({ label: `${p.sizePx}px`, count: p.count })),
      tags: buckets(f.tags, (p) => ({ label: TAG[p.tag] ?? `标签 ${p.tag}`, count: p.count })),
      authors: buckets(f.authors, (p) => ({ label: p.id ? `${p.id}@${p.domain}` : p.domain, count: p.count })),
      platforms: buckets(f.platforms, (p) => ({ label: p.platform || "未知", count: p.count })),
    },
  };
}

ctx.onmessage = async (event) => {
  const msg = event.data;
  let lossyRetryAdapterId: string | undefined;
  try {
    switch (msg.method) {
      case "init": {
        await ensureReady();
        reply(msg.id, null);
        break;
      }
      case "release": {
        for (const id of msg.ids) {
          bundles.delete(id);
          summaries.delete(id);
        }
        reply(msg.id, null);
        break;
      }
      case "importFile": {
        const manual = !!msg.adapterId;
        const hints = { filename: msg.filename, contentType: msg.contentType };
        let adapterId = msg.adapterId;
        if (!manual) {
          adapterId = await withProgress(msg.id, "正在识别格式", () => detectFormat(msg.bytes, hints));
        }
        if (!adapterId) throw new Error("无法识别弹幕格式，请在文件卡片中手动选择输入格式");
        if (!msg.importConfig?.allowLossyReimport) lossyRetryAdapterId = adapterId;
        const importConfigBytes = encodeImportConfig(adapterId, msg.importConfig);
        const raw = await withProgress(msg.id, "正在导入", () =>
          importRawWithAdapter(msg.bytes, adapterId, hints, (p) => {
            // importPush 推送阶段报字节进度; 进入 importFinish (DEDUPE/SERIALIZE/DONE) 后交由 ProgressBridge 接管.
            const phase = p.state?.phase;
            if (phase === ProgressPhase.DEDUPE || phase === ProgressPhase.SERIALIZE || phase === ProgressPhase.DONE) {
              return;
            }
            sendProgress(msg.id, {
              kind: "bytes",
              label: "正在导入…",
              readBytes: p.readBytes,
              totalBytes: p.totalBytes,
              ratio: p.ratio,
            });
          }, importConfigBytes),
        );
        lossyRetryAdapterId = undefined;
        const summary = await summarize(raw);
        reply(msg.id, {
          bundleId: putBundle(raw, summary),
          adapterId,
          evidence: manual ? "手动指定" : "自动识别",
          summary,
        });
        break;
      }
      case "merge": {
        const sources = msg.ids.map((id) => getBundle(id));
        const total = sources.reduce((n, b) => n + b.length, 0);
        if (total > HEAVY_BUNDLE_BYTES) {
          throw new Error(`合并后数据过大（${formatSize(total)}），浏览器内存不足；请拆分文件或改用 CLI。`);
        }
        const bytes = await withProgress(msg.id, `正在合并 ${sources.length} 个文件`, () =>
          mergeBundleBytes(sources, true));
        const summary = await summarize(bytes);
        reply(msg.id, { bundleId: putBundle(bytes, summary), report: await validateBundle(bytes), summary });
        break;
      }
      case "process": {
        const source = getBundle(msg.bundleId);
        assertLight(source, "处理");
        const client = await getClientAsync();
        const sourceSummary = await getSummary(msg.bundleId);
        const { pipeline } = msg;

        let current = source;
        let currentRecordCount = sourceSummary.records;
        let timelineStats: TimelineStats | undefined;
        let detaoluStats: DetaoluStats | undefined;
        let transformStats: TransformStats | undefined;

        if (hasActiveTimeline(pipeline.timeline)) {
          const res = await withProgress(
            msg.id,
            "正在调整时间轴",
            () => runTimeline(current, pipeline.timeline!),
            currentRecordCount,
          );
          current = res.bundle;
          if (res.report) {
            timelineStats = {
              inputCount: res.report.inputCount,
              keptCount: res.report.keptCount,
              droppedCount: res.report.droppedCount,
              clampedCount: res.report.clampedCount,
            };
            currentRecordCount = res.report.keptCount;
          }
        }

        if (pipeline.enableDetaolu) {
          const options: DetaoluOptions = { ...DEFAULT_DETAOLU, ...pipeline.detaolu };
          // UI 按 B 站原生屏蔽权重 0~11 设置, detaolu 内部按 0..1 归一化比较.
          const normalizedMin = options.minWeight > 0 ? options.minWeight / 11 : 0;
          const needFormula = normalizedMin > 0 && sourceSummary.weight.source !== "preset";

          if (!options.nonStrict) {
            await withProgress(msg.id, "正在去重与过滤", async () => {
              if (needFormula) {
                current = await applyDefaultWeights(current);
              }
              const result = await runDetaolu(current, pipeline.detaoluMethod, { ...options, minWeight: normalizedMin });
              current = result.bundle;
              const r = parseDetaoluReport(result.report);
              if (r) {
                detaoluStats = {
                  inputCount: r.inputCount,
                  keptCount: r.keptCount,
                  droppedCount: r.droppedCount,
                  mergedCount: r.mergedCount,
                  blacklistHits: r.blacklistStats.length
                    ? r.blacklistStats.map((s) => ({
                        pattern: s.pattern,
                        hitCount: s.hitCount,
                        samples: [...s.samples],
                      }))
                    : undefined,
                };
                currentRecordCount = r.keptCount;
              }
            }, currentRecordCount);
          } else {
            if (needFormula) {
              sendProgress(msg.id, { kind: "phase", label: "正在计算默认权重…" });
              current = await applyDefaultWeights(current);
            }
            const chunks = client.splitBatch(current, { recordsPerChunk: 3000, mode: "fullMetadata" });
            const parts: Uint8Array[] = [];
            let inputCount = 0;
            let keptCount = 0;
            let droppedCount = 0;
            let mergedCount = 0;
            let done = 0;
            const hitAcc = new Map<string, BlacklistHitStat>();
            const sampleLimit = Math.max(0, Math.trunc(options.blacklistSampleLimit));

            for (const chunk of chunks) {
              const span = client.batchSummary(chunk).records;
              const result = await runDetaolu(
                chunk,
                pipeline.detaoluMethod,
                { ...options, minWeight: normalizedMin, nonStrict: true },
                stageProgress(msg.id, "正在去重与过滤…", done, span, currentRecordCount),
              );
              parts.push(result.bundle);
              done += span;
              const r = parseDetaoluReport(result.report);
              if (r) {
                inputCount += r.inputCount;
                keptCount += r.keptCount;
                droppedCount += r.droppedCount;
                mergedCount += r.mergedCount;
                if (r.blacklistStats.length) {
                  mergeBlacklistHits(hitAcc, r.blacklistStats, sampleLimit);
                }
              }
            }
            if (currentRecordCount > 0) sendRecords(msg.id, "正在去重与过滤…", currentRecordCount, currentRecordCount);
            current = parts.length > 1 ? client.mergeBytes(parts, { dedupe: false }) : (parts[0] ?? current);
            detaoluStats = {
              inputCount,
              keptCount,
              droppedCount,
              mergedCount,
              batchCount: chunks.length,
              blacklistHits: hitAcc.size ? [...hitAcc.values()] : undefined,
            };
            currentRecordCount = keptCount;
          }
        }

        if (hasActiveTransform(pipeline.transform)) {
          sendProgress(msg.id, { kind: "phase", label: "正在应用展示变换…" });
          const res = await runTransform(current, pipeline.transform!);
          current = res.bundle;
          if (res.report) {
            transformStats = {
              inputCount: res.report.inputCount,
              outputCount: res.report.outputCount,
              sampledDropped: res.report.sampledDropped,
              placementFolded: res.report.placementFolded,
              colorChanged: res.report.colorChanged,
            };
            currentRecordCount = res.report.outputCount;
          }
        }

        const summary = await summarize(current);
        const stats: ProcessPipelineStats = {
          inputCount: sourceSummary.records,
          outputCount: summary.records,
          timeline: timelineStats,
          detaolu: detaoluStats,
          transform: transformStats,
        };
        reply(msg.id, {
          bundleId: putBundle(current, summary),
          stats,
          validation: await validateBundle(current),
          summary,
        });
        break;
      }
      case "stats": {
        reply(msg.id, await computeStats(msg.id, msg.bundleId));
        break;
      }
      case "export": {
        const bytes = getBundle(msg.bundleId);
        assertLight(bytes, "导出");
        const totalRecords = (await getSummary(msg.bundleId)).records;
        const exportConfigBytes = encodeExportConfig(msg.adapterId, msg.exportConfig);
        const result = await withProgress(
          msg.id,
          "正在导出",
          () => exportBundle(bytes, msg.adapterId, undefined, exportConfigBytes),
          totalRecords,
        );
        reply(msg.id, result, [result.bytes.buffer]);
        break;
      }
      case "csv": {
        sendProgress(msg.id, { kind: "phase", label: "正在生成 CSV…" });
        const bytes = getBundle(msg.bundleId);
        assertLight(bytes, "生成 CSV");
        reply(msg.id, danmakuBundleToCsv(fromBinary(v3.DanmakuBundleSchema, bytes)));
        break;
      }
    }
  } catch (e) {
    const lossyAdapterId = isLossyReimportError(e) ? lossyRetryAdapterId : undefined;
    const acceptsOptions = lossyAdapterId &&
      BY_ID.get(lossyAdapterId)?.importOptions.schema === "dan_any.v3.AdapterImportOptions";
    ctx.postMessage({
      id: msg.id,
      ok: false,
      error: lossyAdapterId && !acceptsOptions
        ? "此文件含有损标记；当前格式的适配器不支持有损重导入。"
        : formatDanAnyError(e),
      lossyAdapterId: acceptsOptions ? lossyAdapterId : undefined,
    });
  }
};
