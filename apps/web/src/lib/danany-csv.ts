import type { v3 } from "@ani-uni/dan-any";

function q(value: unknown): string {
  const s = value == null ? "" : String(value);
  return `"${s.replace(/"/g, '""')}"`;
}

function hex(bytes: Uint8Array | undefined): string {
  if (!bytes) return "";
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function contentText(record: v3.DanmakuBundle["records"][number]): string {
  const body = record.data?.content?.body;
  if (!body) return "";
  if (body.case === "text") return body.value;
  if (body.case === "richText") {
    return body.value.blocks
      .map((block) => (block.block.case === "text" ? block.block.value : ""))
      .join("");
  }
  if (body.case === "native") return "[高级弹幕]";
  return "";
}

export function danmakuBundleToCsv(bundle: v3.DanmakuBundle): string {
  const originById = new Map(bundle.origins.map((o) => [o.id, o]));
  const originByRecord = new Map<string, (typeof bundle.origins)[number]>();
  for (const link of bundle.originLinks) {
    const origin = link.origins[0] ? originById.get(link.origins[0].originId) : undefined;
    if (origin) originByRecord.set(link.recordId, origin);
  }
  const weightByRecord = new Map<string, number>();
  for (const w of bundle.weightSignals) {
    if (!weightByRecord.has(w.targetRecordId)) weightByRecord.set(w.targetRecordId, w.value);
  }

  const lines = ["\uFEFFid,position_ms,placement,text,font_size,color_argb,send_time,author,platform,adapter_id,digest,weight"];
  for (const r of bundle.records) {
    const origin = originByRecord.get(r.id);
    const meta = origin ? bundle.originMetas[origin.metaIndex] : undefined;
    const weight = weightByRecord.get(r.id);
    lines.push(
      [
        r.id,
        r.data?.time?.positionMs ?? "",
        r.data?.appearance?.placement ?? "",
        contentText(r),
        r.data?.appearance?.font?.sizePx ?? "",
        r.data?.appearance?.font?.colorArgb ?? "",
        r.data?.sendTime?.seconds != null ? String(r.data.sendTime.seconds) : "",
        r.data?.author?.id?.id ?? "",
        meta?.platform ?? "",
        meta?.adapterId ?? "",
        hex(r.contentDigest?.value),
        weight ?? "",
      ]
        .map(q)
        .join(","),
    );
  }
  return lines.join("\n") + "\n";
}
