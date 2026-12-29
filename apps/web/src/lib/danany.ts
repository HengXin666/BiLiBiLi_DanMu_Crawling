import {
  createClient,
  DanAnyError,
  type DanAnyClient,
  type ProgressState,
  type v3,
} from "@ani-uni/dan-any";
import { BY_ID } from "./danany-catalog.ts";

let clientPromise: Promise<DanAnyClient> | null = null;

export function getClientAsync(): Promise<DanAnyClient> {
  if (!clientPromise) clientPromise = createClient();
  return clientPromise;
}

export async function ensureReady(): Promise<void> {
  await getClientAsync();
}

export interface DetectProgress {
  processed: number;
  total: number;
  adapterId: string;
  phase: number;
}

export interface ImportHints {
  filename?: string;
  contentType?: string;
  adapterId?: string;
}

export interface ImportBytesProgress {
  readBytes: number;
  totalBytes: number;
  ratio?: number;
  state?: ProgressState;
}

export async function detectFormat(
  bytes: Uint8Array,
  hints: ImportHints = {},
  onProgress?: (p: DetectProgress) => void,
): Promise<string | undefined> {
  const client = await getClientAsync();
  const result = await client.detect(bytes, {
    filename: hints.filename,
    contentType: hints.contentType,
    onProgress: onProgress
      ? (p) => onProgress({
          processed: p.processed,
          total: p.total,
          adapterId: p.state?.componentId ?? "",
          phase: p.state?.phase ?? 0,
        })
      : undefined,
  });
  return result.candidates[0]?.adapterId;
}

export async function importRawWithAdapter(
  bytes: Uint8Array,
  adapterId: string,
  hints: ImportHints = {},
  onProgress?: (p: ImportBytesProgress) => void,
  config?: Uint8Array,
): Promise<Uint8Array> {
  if (!BY_ID.has(adapterId)) throw new Error(`未知的输入格式: ${adapterId}`);
  const client = await getClientAsync();
  return client.importBytes(bytes, adapterId, {
    filename: hints.filename,
    contentType: hints.contentType,
    totalBytes: bytes.length,
    chunkSize: 128 * 1024,
    onProgress,
    progressStepUnits: "auto",
    config,
  });
}

export async function exportBundle(
  bundle: v3.DanmakuBundle | Uint8Array,
  adapterId: string,
  onProgress?: (p: { processed: number; total: number; state?: ProgressState }) => void,
  config?: Uint8Array,
): Promise<{ bytes: Uint8Array; ext: string; mime: string }> {
  const spec = BY_ID.get(adapterId);
  if (!spec?.canExport) throw new Error("该格式不支持导出");
  const client = await getClientAsync();
  // 始终传 onProgress 以启用上游可分片导出的 job 让出（非分片组件由上游自动回退）。
  const bytes = client.export(bundle, adapterId, undefined, {
    onProgress: onProgress ?? (() => {}),
    progressStepUnits: "auto",
    config,
  });
  return { bytes, ext: spec.ext, mime: spec.mime ?? "application/octet-stream" };
}

export async function validateBundle(bundle: v3.DanmakuBundle | Uint8Array): Promise<string[]> {
  return (await getClientAsync()).validate(bundle);
}

export async function mergeBundleBytes(
  bundles: Uint8Array[],
  dedupe = true,
  onProgress?: (p: { processed: number; total: number; state?: ProgressState }) => void,
): Promise<Uint8Array> {
  return (await getClientAsync()).mergeBytes(bundles, {
    dedupe,
    onProgress: onProgress ?? (() => {}),
    progressStepUnits: "auto",
  });
}

export function formatDanAnyError(err: unknown): string {
  if (err instanceof DanAnyError) {
    return err.message.replace(/^dan-any:\s*/, "");
  }
  return err instanceof Error ? err.message : String(err);
}

export function isLossyReimportError(err: unknown): boolean {
  return (
    err instanceof DanAnyError &&
    /LossyReimportRejected|corrupted dan-any lossy export marker|有损转换产物不允许反向还原/.test(err.message)
  );
}
