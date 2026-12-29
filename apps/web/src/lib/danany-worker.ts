import { normalizeInput } from "@ani-uni/dan-any";
import type {
  DetaoluMethod,
  DetaoluOptions,
  TimelineOptions,
  TransformOptions,
} from "./danany-plugins.ts";
import type { ExportConfigDraft, ImportConfigDraft } from "./danany-options.ts";

export interface StatBucket { label: string; count: number; color?: string }
export interface StatsPayload {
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

export type WeightCoverageStatus = "full" | "partial" | "missing_all" | "empty" | "unknown";

export interface WeightCoverage {
  status: WeightCoverageStatus;
  weighted: number;
  missing: number;
  total: number;
  source: "formula" | "preset" | "none";
}

export interface BundleSummary {
  records: number;
  advanced?: number;
  authors?: number;
  bytes: number;
  weight: WeightCoverage;
  heavy: boolean;
}

export interface BlacklistHitStat {
  pattern: string;
  hitCount: number;
  samples: string[];
}

export interface DetaoluStats {
  inputCount: number;
  keptCount: number;
  droppedCount: number;
  mergedCount: number;
  batchCount?: number;
  blacklistHits?: BlacklistHitStat[];
}

export interface TimelineStats {
  inputCount: number;
  keptCount: number;
  droppedCount: number;
  clampedCount: number;
}

export interface TransformStats {
  inputCount: number;
  outputCount: number;
  sampledDropped: number;
  placementFolded: number;
  colorChanged: number;
}

export interface ProcessPipelineOptions {
  enableDetaolu: boolean;
  detaoluMethod: DetaoluMethod;
  detaolu: DetaoluOptions;
  timeline?: TimelineOptions;
  transform?: TransformOptions;
}

export interface ProcessPipelineStats {
  inputCount: number;
  outputCount: number;
  timeline?: TimelineStats;
  detaolu?: DetaoluStats;
  transform?: TransformStats;
}

export interface ImportResult {
  bundleId: string;
  adapterId: string;
  evidence: string;
  summary: BundleSummary;
}

export interface MergeResult {
  bundleId: string;
  report: string[];
  summary: BundleSummary;
}

export interface ProcessResult {
  bundleId: string;
  stats: ProcessPipelineStats;
  validation: string[];
  summary: BundleSummary;
}

interface WorkerExportResult {
  bytes: Uint8Array;
  ext: string;
  mime: string;
}

export type DanAnyRequest =
  | { id: number; method: "init" }
  | { id: number; method: "importFile"; bytes: Uint8Array; filename?: string; contentType?: string; adapterId?: string; importConfig?: ImportConfigDraft }
  | { id: number; method: "merge"; ids: string[] }
  | { id: number; method: "process"; bundleId: string; pipeline: ProcessPipelineOptions }
  | { id: number; method: "stats"; bundleId: string }
  | { id: number; method: "export"; bundleId: string; adapterId: string; exportConfig?: ExportConfigDraft }
  | { id: number; method: "csv"; bundleId: string }
  | { id: number; method: "release"; ids: string[] };

export type DanAnyProgress =
  | { kind: "phase"; label: string }
  | { kind: "detect"; label: string; processed: number; total: number; adapterId?: string; phase?: number; ratio?: number }
  | { kind: "bytes"; label: string; readBytes: number; totalBytes: number; ratio?: number }
  | { kind: "records"; label: string; processed: number; total: number; ratio?: number }
  | { kind: "steps"; label: string; processed: number; total: number; ratio?: number };

type WorkerResponse =
  | { id: number; ok: true; result: unknown }
  | { id: number; ok: false; error: string; lossyAdapterId?: string }
  | { id: number; progress: DanAnyProgress };

function transferables(msg: DanAnyRequest): Transferable[] {
  const list: Transferable[] = [];
  if ("bytes" in msg && msg.bytes.buffer instanceof ArrayBuffer) list.push(msg.bytes.buffer);
  if (
    msg.method === "importFile" &&
    msg.importConfig?.walBytes &&
    msg.importConfig.walBytes.buffer instanceof ArrayBuffer
  ) {
    list.push(msg.importConfig.walBytes.buffer);
  }
  return list;
}

export class LossyReimportError extends Error {
  constructor(message: string, readonly adapterId: string) {
    super(message);
  }
}

class DanAnyWorkerClient {
  private worker: Worker | null = null;
  private seq = 0;
  private pending = new Map<number, {
    resolve: (v: unknown) => void;
    reject: (e: Error) => void;
    onProgress?: (p: DanAnyProgress) => void;
  }>();

  private ensure(): Worker {
    if (this.worker) return this.worker;
    const w = new Worker(new URL("./danany.worker.ts", import.meta.url), { type: "module" });
    w.onmessage = (event: MessageEvent<WorkerResponse>) => {
      const msg = event.data;
      if ("progress" in msg) {
        this.pending.get(msg.id)?.onProgress?.(msg.progress);
        return;
      }
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      if (msg.ok) p.resolve(msg.result);
      else p.reject(msg.lossyAdapterId ? new LossyReimportError(msg.error, msg.lossyAdapterId) : new Error(msg.error));
    };
    w.onerror = (e) => this.failAll(new Error(e.message || "Worker 运行失败"));
    w.onmessageerror = () => this.failAll(new Error("Worker 消息传输失败"));
    this.worker = w;
    return w;
  }

  private failAll(error: Error) {
    for (const p of this.pending.values()) p.reject(error);
    this.pending.clear();
    this.worker?.terminate();
    this.worker = null;
  }

  private call<T>(
    method: DanAnyRequest["method"],
    payload: Record<string, unknown>,
    onProgress?: (p: DanAnyProgress) => void,
  ): Promise<T> {
    const id = ++this.seq;
    const msg = { id, method, ...payload } as DanAnyRequest;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, onProgress });
      try {
        this.ensure().postMessage(msg, transferables(msg));
      } catch (e) {
        this.pending.delete(id);
        reject(e as Error);
      }
    });
  }

  init(): Promise<void> {
    return this.call("init", {});
  }

  async importFile(
    file: File,
    adapterId?: string,
    onProgress?: (p: DanAnyProgress) => void,
    importConfig?: ImportConfigDraft,
  ): Promise<ImportResult> {
    const { bytes, filename } = await normalizeInput(file);
    const clonedConfig = importConfig
      ? {
          ...importConfig,
          walBytes: importConfig.walBytes ? importConfig.walBytes.slice() : undefined,
        }
      : undefined;
    return this.call<ImportResult>("importFile", {
      bytes,
      filename,
      contentType: file.type,
      adapterId,
      importConfig: clonedConfig,
    }, onProgress);
  }

  merge(ids: string[], onProgress?: (p: DanAnyProgress) => void): Promise<MergeResult> {
    return this.call<MergeResult>("merge", { ids }, onProgress);
  }

  process(
    bundleId: string,
    pipeline: ProcessPipelineOptions,
    onProgress?: (p: DanAnyProgress) => void,
  ): Promise<ProcessResult> {
    return this.call<ProcessResult>("process", { bundleId, pipeline }, onProgress);
  }

  stats(bundleId: string, onProgress?: (p: DanAnyProgress) => void): Promise<StatsPayload> {
    return this.call<StatsPayload>("stats", { bundleId }, onProgress);
  }

  exportBundle(
    bundleId: string,
    adapterId: string,
    onProgress?: (p: DanAnyProgress) => void,
    exportConfig?: ExportConfigDraft,
  ): Promise<WorkerExportResult> {
    return this.call<WorkerExportResult>("export", { bundleId, adapterId, exportConfig }, onProgress);
  }

  csv(bundleId: string, onProgress?: (p: DanAnyProgress) => void): Promise<string> {
    return this.call<string>("csv", { bundleId }, onProgress);
  }

  release(ids: string[]): Promise<void> {
    if (!ids.length || !this.worker) return Promise.resolve();
    return this.call("release", { ids });
  }

  dispose() {
    const w = this.worker;
    this.worker = null;
    for (const p of this.pending.values()) p.reject(new Error("Worker 已关闭"));
    this.pending.clear();
    w?.terminate();
  }
}

export const danAnyWorker = new DanAnyWorkerClient();
