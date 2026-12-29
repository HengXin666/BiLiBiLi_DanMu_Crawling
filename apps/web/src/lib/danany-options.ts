import { adapterOptions, ass, create, toBinary } from "@ani-uni/dan-any";
import { BY_ID, canonicalAdapterId } from "./danany-catalog.ts";

export type ImportOptionKind = "none" | "media_id" | "sqlite" | "danuni_v2" | "danuni_v3";

export interface ImportOptionCapability {
  kind: ImportOptionKind;
  mediaIdLabel?: string;
  mediaIdPlaceholder?: string;
}

export interface ExportOptionCapability {
  kind: "none" | "ass" | "adapter";
  hasEmbedMode: boolean;
  hasSkipCommand: boolean;
  hasBiliXmlLegacyP8: boolean;
  hasDdplayEmitColorV2: boolean;
  hasTitle: boolean;
  hasDefaultDomain: boolean;
}

export interface ImportConfigDraft {
  allowLossyReimport?: boolean;
  mediaId?: string;
  walBytes?: Uint8Array;
  rowOffset?: number;
  rowLimit?: number;
  defaultDomain?: string;
  validate?: boolean;
  instanceId?: string;
}

export type AssFontSizeModeValue = "fallback" | "override" | "scale";
export type ExportEmbedModeValue = "embed" | "lossy" | "none";

export interface AssConfigDraft {
  playResX: number;
  playResY: number;
  fontName: string;
  baseFontSize: number;
  scrollTimeMs: number;
  fixTimeMs: number;
  bottomReservePx: number;
  scrollArea: number;
  topArea?: number;
  bottomIgnoreReserve: boolean;
  referenceHeight?: number;
  maxDelayMs: number;
  widthScale: number;
  includeRaw: boolean;
  outline: number;
  shadow: number;
  bold: boolean;
  opacity: number;
  lineGap: number;
  sideMargin: number;
  dropOverflow: boolean;
  fontSizeMode: AssFontSizeModeValue;
  overrideOpacity: boolean;
  overrideBold: boolean;
}

export interface ExportConfigDraft {
  ass?: AssConfigDraft;
  embedMode?: ExportEmbedModeValue;
  skipCommand?: boolean;
  biliXmlLegacyP8?: boolean;
  ddplayEmitColorV2?: boolean;
  title?: string;
}

export const DEFAULT_ASS_CONFIG: AssConfigDraft = {
  playResX: 1920,
  playResY: 1080,
  fontName: "SimHei",
  baseFontSize: 25,
  scrollTimeMs: 8000,
  fixTimeMs: 4000,
  bottomReservePx: 60,
  scrollArea: 1.0,
  topArea: undefined,
  bottomIgnoreReserve: false,
  referenceHeight: undefined,
  maxDelayMs: 2000,
  widthScale: 1.0,
  includeRaw: true,
  outline: 2.0,
  shadow: 0.0,
  bold: false,
  opacity: 100,
  lineGap: 0.0,
  sideMargin: 0.0,
  dropOverflow: false,
  fontSizeMode: "fallback",
  overrideOpacity: false,
  overrideBold: false,
};

const MEDIA_ID_ALIAS_META: Record<string, { label: string; placeholder: string }> = {
  episode_id: { label: "剧集 ID (episode_id)", placeholder: "如 100010001" },
  player_id: { label: "播放器 ID (player_id)", placeholder: "可选媒体/播放器标识" },
  tvid: { label: "视频 ID (tvid)", placeholder: "爱奇艺 tvid" },
  pid: { label: "视频 ID (pid)", placeholder: "韩剧TV pid" },
  vid: { label: "视频 ID (vid)", placeholder: "视频平台 vid" },
  sn: { label: "动画疯编号 (sn)", placeholder: "巴哈姆特 sn" },
};

const EMPTY_EXPORT_CAP: ExportOptionCapability = {
  kind: "none",
  hasEmbedMode: false,
  hasSkipCommand: false,
  hasBiliXmlLegacyP8: false,
  hasDdplayEmitColorV2: false,
  hasTitle: false,
  hasDefaultDomain: false,
};

export function importCapabilityOf(adapterId: string | undefined): ImportOptionCapability {
  const spec = BY_ID.get(canonicalAdapterId(adapterId));
  const fields = spec?.importOptions.fields ?? [];
  if (!fields.length) return { kind: "none" };
  const set = new Set(fields);
  if (set.has("wal") || set.has("row_offset") || set.has("row_limit")) {
    return { kind: "sqlite" };
  }
  if (set.has("default_domain")) {
    return { kind: "danuni_v2" };
  }
  if (set.has("validate") || set.has("instance_id")) {
    return { kind: "danuni_v3" };
  }
  if (set.has("media_id")) {
    const alias = spec?.importOptions.aliases?.media_id?.[0];
    const meta = alias ? MEDIA_ID_ALIAS_META[alias] : undefined;
    return {
      kind: "media_id",
      mediaIdLabel: meta?.label ?? (alias ? `媒体 ID (${alias})` : "媒体 ID (media_id)"),
      mediaIdPlaceholder: meta?.placeholder ?? "可选来源媒体标识",
    };
  }
  return { kind: "none" };
}

export function exportCapabilityOf(outputId: string): ExportOptionCapability {
  if (!outputId || outputId === "csv") return EMPTY_EXPORT_CAP;
  const spec = BY_ID.get(canonicalAdapterId(outputId));
  const opts = spec?.exportOptions;
  if (!opts || !opts.fields.length) return EMPTY_EXPORT_CAP;
  if (opts.schema === "dan_any.v3.AssOptions") {
    return { ...EMPTY_EXPORT_CAP, kind: "ass" };
  }
  const set = new Set(opts.fields);
  return {
    kind: "adapter",
    hasEmbedMode: set.has("embed_mode"),
    hasSkipCommand: set.has("skip_command"),
    hasBiliXmlLegacyP8: set.has("bili_xml_legacy_p8"),
    hasDdplayEmitColorV2: set.has("ddplay_emit_color_v2"),
    hasTitle: set.has("title"),
    hasDefaultDomain: set.has("default_domain"),
  };
}

export function hasActiveImportConfig(adapterId: string | undefined, draft?: ImportConfigDraft): boolean {
  if (!draft) return false;
  const cap = importCapabilityOf(adapterId);
  switch (cap.kind) {
    case "media_id":
      return Boolean(draft.mediaId?.trim());
    case "sqlite":
      return Boolean(
        (draft.walBytes && draft.walBytes.length > 0) ||
        (draft.rowOffset != null && draft.rowOffset > 0) ||
        (draft.rowLimit != null && draft.rowLimit > 0),
      );
    case "danuni_v2":
      return Boolean(draft.defaultDomain?.trim());
    case "danuni_v3":
      return Boolean(draft.validate || draft.instanceId?.trim());
    default:
      return false;
  }
}

export function encodeImportConfig(
  adapterId: string,
  draft?: ImportConfigDraft,
): Uint8Array | undefined {
  if (!draft) return undefined;
  const cap = importCapabilityOf(adapterId);
  const options = {
    allowLossyReimport: draft.allowLossyReimport || undefined,
    mediaId: cap.kind === "media_id" ? draft.mediaId?.trim() || undefined : undefined,
    wal: cap.kind === "sqlite" && draft.walBytes?.length ? draft.walBytes : undefined,
    rowOffset: cap.kind === "sqlite" && draft.rowOffset != null && draft.rowOffset >= 0 ? Math.trunc(draft.rowOffset) : undefined,
    rowLimit: cap.kind === "sqlite" && draft.rowLimit != null && draft.rowLimit > 0 ? Math.trunc(draft.rowLimit) : undefined,
    defaultDomain: cap.kind === "danuni_v2" ? draft.defaultDomain?.trim() || undefined : undefined,
    validate: cap.kind === "danuni_v3" ? draft.validate : undefined,
    instanceId: cap.kind === "danuni_v3" ? draft.instanceId?.trim() || undefined : undefined,
  };
  return Object.values(options).some((value) => value !== undefined)
    ? toBinary(adapterOptions.AdapterImportOptionsSchema, create(adapterOptions.AdapterImportOptionsSchema, options))
    : undefined;
}

function mapAssFontSizeMode(mode: AssFontSizeModeValue): ass.AssFontSizeMode {
  if (mode === "override") return ass.AssFontSizeMode.OVERRIDE;
  if (mode === "scale") return ass.AssFontSizeMode.SCALE;
  return ass.AssFontSizeMode.FALLBACK;
}

function mapEmbedMode(mode: ExportEmbedModeValue | undefined): adapterOptions.ExportEmbedMode | undefined {
  if (mode === "lossy") return adapterOptions.ExportEmbedMode.LOSSY;
  if (mode === "none") return adapterOptions.ExportEmbedMode.NONE;
  if (mode === "embed") return adapterOptions.ExportEmbedMode.EMBED;
  return undefined;
}

export function assLayoutOptions(cfg: AssConfigDraft) {
  const scrollArea = Number.isFinite(cfg.scrollArea) && cfg.scrollArea > 0
    ? Math.min(1, Math.max(0.1, cfg.scrollArea))
    : DEFAULT_ASS_CONFIG.scrollArea;
  return {
    scrollArea,
    topArea: cfg.topArea != null && Number.isFinite(cfg.topArea) && cfg.topArea > 0 ? Math.min(1, cfg.topArea) : undefined,
    bottomIgnoreReserve: cfg.bottomIgnoreReserve,
    referenceHeight: cfg.referenceHeight != null && Number.isFinite(cfg.referenceHeight) && cfg.referenceHeight >= 1
      ? Math.min(0xffffffff, Math.trunc(cfg.referenceHeight))
      : undefined,
  };
}

export function encodeExportConfig(
  adapterId: string,
  draft?: ExportConfigDraft,
): Uint8Array | undefined {
  if (!draft) return undefined;
  const cap = exportCapabilityOf(adapterId);
  if (cap.kind === "none") return undefined;

  if (cap.kind === "ass") {
    const cfg = draft.ass;
    if (!cfg) return undefined;
    return toBinary(
      ass.AssOptionsSchema,
      create(ass.AssOptionsSchema, {
        playResX: Math.max(1, Math.trunc(cfg.playResX)),
        playResY: Math.max(1, Math.trunc(cfg.playResY)),
        fontName: cfg.fontName.trim() || DEFAULT_ASS_CONFIG.fontName,
        baseFontSize: Math.max(1, Math.trunc(cfg.baseFontSize)),
        scrollTimeMs: Math.max(100, Math.trunc(cfg.scrollTimeMs)),
        fixTimeMs: Math.max(100, Math.trunc(cfg.fixTimeMs)),
        bottomReservePx: Math.max(0, Math.trunc(cfg.bottomReservePx)),
        ...assLayoutOptions(cfg),
        maxDelayMs: Math.max(0, Math.trunc(cfg.maxDelayMs)),
        widthScale: cfg.widthScale > 0 ? cfg.widthScale : DEFAULT_ASS_CONFIG.widthScale,
        includeRaw: cfg.includeRaw,
        outline: Math.max(0, cfg.outline),
        shadow: Math.max(0, cfg.shadow),
        bold: cfg.bold,
        opacity: Math.max(0, Math.min(100, Math.trunc(cfg.opacity))),
        lineGap: Math.max(0, cfg.lineGap),
        sideMargin: Math.max(0, cfg.sideMargin),
        dropOverflow: cfg.dropOverflow,
        fontSizeMode: mapAssFontSizeMode(cfg.fontSizeMode),
        overrideOpacity: cfg.overrideOpacity,
        overrideBold: cfg.overrideBold,
      }),
    );
  }

  const embedMode = cap.hasEmbedMode ? mapEmbedMode(draft.embedMode) : undefined;
  const skipCommand = cap.hasSkipCommand ? draft.skipCommand : undefined;
  const biliXmlLegacyP8 = cap.hasBiliXmlLegacyP8 && draft.biliXmlLegacyP8 ? true : undefined;
  const ddplayEmitColorV2 = cap.hasDdplayEmitColorV2 && draft.ddplayEmitColorV2 ? true : undefined;
  const title = cap.hasTitle ? (draft.title?.trim() || undefined) : undefined;

  if (
    embedMode === undefined &&
    skipCommand === undefined &&
    biliXmlLegacyP8 === undefined &&
    ddplayEmitColorV2 === undefined &&
    title === undefined
  ) {
    return undefined;
  }

  return toBinary(
    adapterOptions.AdapterExportOptionsSchema,
    create(adapterOptions.AdapterExportOptionsSchema, {
      embedMode,
      skipCommand,
      biliXmlLegacyP8,
      ddplayEmitColorV2,
      title,
    }),
  );
}
