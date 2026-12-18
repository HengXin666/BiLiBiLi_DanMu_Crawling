import { adapterCatalog } from "@ani-uni/dan-any/adapters/catalog";

export interface AdapterSpec {
  id: string;
  label: string;
  subpath: string;
  ext: string;
  mime?: string;
  canExport: boolean;
  extensions: string[];
  mimes: string[];
}

// 输出排除 danuni v1/v2 兼容格式, 仅保留输入能力.
const INPUT_ONLY = new Set(["dan_any.adapter.danuni-v2-json", "dan_any.adapter.danuni-v2-pb"]);

export const ADAPTERS: AdapterSpec[] = adapterCatalog.map((entry) => ({
  id: entry.adapterId,
  label: entry.displayName,
  subpath: entry.npmPath.replace(/^adapters\//, ""),
  ext: entry.extensions[0]?.replace(/^\./, "") ?? "bin",
  mime: entry.mimes[0],
  canExport: entry.canExport && !INPUT_ONLY.has(entry.adapterId),
  extensions: entry.extensions,
  mimes: entry.mimes,
}));

export const BY_ID = new Map(ADAPTERS.map((a) => [a.id, a]));

export const OUTPUT_ADAPTERS = ADAPTERS.filter((a) => a.canExport);

export const INPUT_ACCEPT = [
  ...new Set(ADAPTERS.flatMap((a) => [...a.extensions, ...a.mimes])),
  ".bin", ".dat", ".txt",
].join(",");

export function specLabel(id: string | undefined): string {
  if (!id) return "未知格式";
  const bare = id.replace(/:(detect|export)$/, "");
  const canonical = bare.startsWith("dan_any.transformer.")
    ? `dan_any.adapter.${bare.slice("dan_any.transformer.".length)}`
    : bare.startsWith("dan_any.adapter.")
      ? bare
      : `dan_any.adapter.${bare}`;
  return BY_ID.get(canonical)?.label ?? bare.replace(/^dan_any\.(adapter|transformer)\./, "");
}
