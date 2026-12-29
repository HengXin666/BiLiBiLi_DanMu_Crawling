import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { create, createClient, fromBinary, toBinary, v3 } from "@ani-uni/dan-any";
import { ExtensionPayloadSchema } from "@ani-uni/dan-any/gen/dan_any/v3/common_pb.js";
import { MediaIdentifierSchema } from "@ani-uni/dan-any/gen/dan_any/v3/media_pb.js";
import { Fidelity, FidelitySummarySchema, OriginMetaSchema } from "@ani-uni/dan-any/gen/dan_any/v3/provenance_pb.js";
import type { BiliBatchLocation } from "../data/store.ts";
import type { CreatorPage, CreatorScope } from "../bili/creator.ts";
import type { Danmaku } from "../types.ts";

declare const BDC_DAN_ANY_WASM: string;
let shared: ReturnType<typeof createClient> | undefined;

function client() {
  return (shared ??= createClient(
    typeof BDC_DAN_ANY_WASM === "string" ? { wasm: Buffer.from(BDC_DAN_ANY_WASM, "base64") } : {},
  ));
}

const encoder = new TextEncoder();
const biliPb = "dan_any.adapter.bili-pb";
const extension = (payloadType: string, value: unknown) =>
  create(ExtensionPayloadSchema, { payloadType, data: encoder.encode(JSON.stringify(value)) });

function serialize(bundle: v3.DanmakuBundle): Uint8Array {
  bundle.header ??= create(v3.BundleHeaderSchema);
  bundle.header.formatVersion = 1;
  return toBinary(v3.DanmakuBundleSchema, bundle);
}

export async function importBiliBatch(cid: number, location: BiliBatchLocation, bytes: Uint8Array) {
  const danAny = await client();
  const input = await danAny.importBytes(bytes, biliPb, {
    attachment: "original",
    dedupe: false,
  });
  const bundle = fromBinary(v3.DanmakuBundleSchema, input);
  if (!bundle.originMetas.length)
    bundle.originMetas.push(create(OriginMetaSchema, { platform: "bilibili", format: "pb", adapterId: biliPb }));
  const observation = createHash("sha256")
    .update(JSON.stringify({ cid, ...location }))
    .update(bytes)
    .digest("hex");
  for (const origin of bundle.origins) origin.id = `${origin.id}:${observation}`;
  for (const link of bundle.originLinks)
    for (const origin of link.origins) origin.originId = `${origin.originId}:${observation}`;
  for (const meta of bundle.originMetas) {
    meta.sourceMedia ??= create(MediaIdentifierSchema, { platform: meta.platform, mediaId: String(cid) });
    meta.extensions.push(extension("bdc.bili.batch", { cid, ...location }));
  }
  return serialize(bundle);
}

export async function importLegacyRows(cid: number, rows: Danmaku[]) {
  const danAny = await client();
  const bundle = fromBinary(
    v3.DanmakuBundleSchema,
    danAny.importRecordsBytes(
      rows.map((row) => ({
        id: row.id,
        platformId: row.id,
        positionMs: row.progress,
        text: row.content,
        author: row.midHash,
        sendTime: row.ctime,
        placement: row.mode === 4 ? 4 : row.mode === 5 ? 3 : row.mode === 6 ? 2 : row.mode >= 7 ? 0 : 1,
        colorRgb: row.color,
        fontSize: row.fontsize,
        flags: ((row.attr & 1) << 2) | ((row.attr & 2) << 2),
      })),
      { platform: "bilibili", mediaId: String(cid), format: "bdc.sqlite-row", adapterId: "bdc.sqlite-row" },
    ),
  );
  for (const meta of bundle.originMetas)
    meta.defaultFidelity = create(FidelitySummarySchema, {
      byteFidelity: Fidelity.UNKNOWN,
      semanticFidelity: Fidelity.PARTIAL,
    });
  for (const [index, origin] of bundle.origins.entries())
    origin.extensions.push(extension("bdc.bili.legacy-row", rows[index]));
  return serialize(bundle);
}

export async function importCreatorPage(scope: CreatorScope, page: CreatorPage) {
  const danAny = await client();
  const adapterId = "bdc.bili.creator";
  const provenance = { ...scope, channel: "creator", visibility: "private", permission: "authorized", page: page.page };
  const observation = createHash("sha256")
    .update(JSON.stringify(provenance))
    .update(JSON.stringify(page.records))
    .digest("hex");
  const bundle = fromBinary(
    v3.DanmakuBundleSchema,
    danAny.importRecordsBytes(
      page.records.map((row) => {
        const color =
          typeof row.color === "string" && /^#?[\da-f]{1,6}$/i.test(row.color)
            ? Number.parseInt(row.color.replace(/^#/, ""), 16)
            : typeof row.color === "number" && Number.isInteger(row.color) && row.color >= 0 && row.color <= 0xffffff
              ? row.color
              : undefined;
        return {
          id: row.id,
          platformId: row.id,
          positionMs: row.progress,
          text: row.msg,
          ...(typeof row.mid === "string" || typeof row.mid === "number" ? { author: String(row.mid) } : {}),
          sendTime: typeof row.ctime === "number" && Number.isSafeInteger(row.ctime) ? row.ctime : undefined,
          placement:
            row.mode === 4
              ? 4
              : row.mode === 5
                ? 3
                : row.mode === 6
                  ? 2
                  : typeof row.mode === "number" && row.mode >= 7
                    ? 0
                    : 1,
          colorRgb: color,
          fontSize: typeof row.fontsize === "number" ? row.fontsize : undefined,
        };
      }),
      { platform: "bili", format: "bili.creator.json", mediaId: String(scope.cid), adapterId },
    ),
  );
  for (const meta of bundle.originMetas) {
    meta.defaultFidelity = create(FidelitySummarySchema, {
      byteFidelity: Fidelity.UNKNOWN,
      semanticFidelity: Fidelity.PARTIAL,
    });
    meta.extensions.push(extension("bdc.bili.creator-scope", provenance));
  }
  for (const [index, origin] of bundle.origins.entries()) {
    origin.id = `${adapterId}:${origin.id}:${observation}`;
    origin.extensions.push(extension("bdc.bili.creator-record", page.records[index]));
  }
  for (const link of bundle.originLinks)
    for (const origin of link.origins) origin.originId = `${adapterId}:${origin.originId}:${observation}`;
  return serialize(bundle);
}

export async function mergeDanuniBundles(bundles: Uint8Array[]): Promise<Uint8Array> {
  const danAny = await client();
  const preferred = new Map<string, v3.DanmakuBundle["records"][number]>();
  const batches = bundles.map((bytes) => {
    const bundle = fromBinary(v3.DanmakuBundleSchema, bytes);
    const origins = new Map(bundle.origins.map((origin) => [origin.id, origin] as const));
    const keys = new Map<string, string>();
    for (const link of bundle.originLinks) {
      for (const { originId } of link.origins) {
        const origin = origins.get(originId);
        const meta = origin && bundle.originMetas[origin.metaIndex];
        if (
          origin?.platformId === link.recordId &&
          /^[1-9]\d*$/.test(link.recordId) &&
          meta?.sourceMedia?.mediaId &&
          (meta.platform === "bili" || meta.platform === "bilibili")
        ) {
          keys.set(link.recordId, `${meta.sourceMedia.mediaId}:${link.recordId}`);
          break;
        }
      }
    }
    // Keep the first projection for a verified (cid, dmid); the SDK merges all source links and raw attachments.
    bundle.records = bundle.records.map((record) => {
      const key = keys.get(record.id);
      if (!key) return record;
      const first = preferred.get(key);
      if (first) return first;
      preferred.set(key, record);
      return record;
    });
    return bundle;
  });
  return serialize(fromBinary(v3.DanmakuBundleSchema, danAny.mergeBytes(batches, { dedupe: false })));
}
