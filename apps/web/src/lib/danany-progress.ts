import {
  ProgressOperation,
  ProgressPhase,
  ProgressUnit,
  type ProgressState,
} from "@ani-uni/dan-any";
import type { DanAnyProgress } from "./danany-worker.ts";
import { specLabel } from "./danany-catalog.ts";

const PHASE_LABEL: Partial<Record<ProgressPhase, string>> = {
  [ProgressPhase.QUEUED]: "排队",
  [ProgressPhase.DETECT]: "识别格式",
  [ProgressPhase.DECODE]: "解码",
  [ProgressPhase.PARSE]: "解析",
  [ProgressPhase.MAP]: "字段映射",
  [ProgressPhase.DEDUPE]: "去重过滤",
  [ProgressPhase.SERIALIZE]: "序列化",
  [ProgressPhase.IO]: "读写",
  [ProgressPhase.DONE]: "完成",
  [ProgressPhase.ERROR]: "错误",
  [ProgressPhase.PROCESS]: "计算",
  [ProgressPhase.MERGE]: "合并批次",
};

const PLUGIN_LABEL: Record<string, string> = {
  "dan_any.plugin.detaolu": "去重与过滤",
  "dan_any.plugin.weight-formula": "权重计算",
  "dan_any.plugin.analytics": "统计分析",
  "dan_any.plugin.ad-offset": "时间轴调整",
  "dan_any.plugin.transform": "展示变换",
};

const METHOD_LABEL: Record<string, string> = {
  heatmap: "高能进度",
  content_stats: "刷屏内容",
  field_stats: "字段分布",
  daily_heatmap: "每日热力",
  apply_default: "默认权重公式",
};

export function stateToProgress(
  state: ProgressState,
  label: string,
  recordTotal?: number,
): DanAnyProgress {
  const op = state.operation;
  const phase = state.phase;
  const processed = Number(state.processed);
  const total = Number(state.total);
  const ratio = total > 0 ? Math.max(0, Math.min(1, processed / total)) : undefined;
  const phaseText = PHASE_LABEL[phase] ?? "处理中";
  const component = state.componentId ? specLabel(state.componentId) : "";
  const method = state.method ? METHOD_LABEL[state.method] ?? "" : "";
  const plugin = state.pluginId ? (PLUGIN_LABEL[state.pluginId] ?? state.pluginId) : "";

  if (op === ProgressOperation.DETECT) {
    return { kind: "detect", label: "正在识别格式", processed, total, adapterId: state.componentId, phase, ratio };
  }
  if (op === ProgressOperation.MERGE || state.unit === ProgressUnit.STEPS) {
    return { kind: "steps", label: `${label} · ${phaseText}`, processed, total, ratio };
  }
  if (state.unit === ProgressUnit.BYTES) {
    if (processed === 0 && phase !== ProgressPhase.DONE) {
      return { kind: "phase", label: `${label} · ${phaseText}` };
    }
    return { kind: "bytes", label, readBytes: processed, totalBytes: total, ratio };
  }
  if (total > 0 || state.unit === ProgressUnit.RECORDS) {
    let text = phaseText;
    if (phase !== ProgressPhase.DONE) {
      const detail = method || component || plugin || state.message;
      if (detail) text += ` · ${detail}`;
    }
    // detaolu / ASS 导出等多遍扫描可能使 processed/total 超过输入条数, 按 ratio 折算回真实条数.
    if (recordTotal && recordTotal > 0 && ratio != null) {
      return {
        kind: "records",
        label: `${label} · ${text}`,
        processed: Math.round(ratio * recordTotal),
        total: recordTotal,
        ratio,
      };
    }
    const clampedProcessed = total > 0 ? Math.min(processed, total) : processed;
    return { kind: "records", label: `${label} · ${text}`, processed: clampedProcessed, total, ratio };
  }
  return { kind: "phase", label: `${label} · ${phaseText}` };
}

export class ProgressBridge {
  private off: (() => void) | null = null;
  private active: ((state: ProgressState) => void) | null = null;
  private lastRevision = -1n;

  constructor(private client: { onProgress(cb: (state: ProgressState) => void): () => void }) {}

  start(label: string, emit: (p: DanAnyProgress) => void, recordTotal?: number) {
    this.lastRevision = -1n;
    this.active = (state) => {
      if (state.revision === this.lastRevision) return;
      this.lastRevision = state.revision;
      emit(stateToProgress(state, label, recordTotal));
    };
    if (!this.off) this.off = this.client.onProgress((state) => this.active?.(state));
  }

  stop() {
    this.active = null;
    this.lastRevision = -1n;
  }

  dispose() {
    this.stop();
    this.off?.();
    this.off = null;
  }
}
