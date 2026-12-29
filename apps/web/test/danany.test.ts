import assert from "node:assert/strict";
import { test } from "node:test";
import { ass, fromBinary } from "@ani-uni/dan-any";
import { DEFAULT_ASS_CONFIG, encodeExportConfig } from "../src/lib/danany-options.ts";
import { DEFAULT_DETAOLU, DEFAULT_TIMELINE, hasActiveTimeline } from "../src/lib/danany-plugins.ts";
import type { DanAnyRequest, ImportResult, ProcessResult } from "../src/lib/danany-worker.ts";

const BILI = "dan_any.adapter.bili-xml";
const DDPLAY = "dan_any.adapter.ddplay-json";
const ASS = "dan_any.adapter.generic-ass";
const xml = (body: string) =>
  new TextEncoder().encode(
    `<?xml version="1.0" encoding="UTF-8"?><i><chatserver>chat.bilibili.com</chatserver><chatid>123</chatid>${body}</i>`,
  );
const line = (time: number, id: number, text: string, attrs = "") =>
  `<d p="${time},1,25,16777215,1700000000,0,abc,${id},7"${attrs}>${text}</d>`;

type Reply = { ok: true; result: unknown } | { ok: false; error: string; lossyAdapterId?: string };
let reply: Reply | undefined;
const worker = {
  onmessage: null as ((event: { data: DanAnyRequest }) => Promise<void>) | null,
  postMessage(message: Reply | { progress: unknown }) {
    if ("ok" in message) reply = message;
  },
};
Object.defineProperty(globalThis, "self", { value: worker, configurable: true });
await import("../src/lib/danany.worker.ts");

type Request = DanAnyRequest extends infer T ? (T extends { id: number } ? Omit<T, "id"> : never) : never;

async function send(request: Request) {
  assert.ok(worker.onmessage);
  reply = undefined;
  await worker.onmessage({ data: { id: 1, ...request } });
  assert.ok(reply);
  return reply as Reply;
}

async function success<T>(request: Request): Promise<T> {
  const response = await send(request);
  if (!response.ok) assert.fail(response.error);
  return response.result as T;
}

test("the worker calculates Bilibili weight coverage and exports source metadata to CSV", async () => {
  const imported = await success<ImportResult>({
    method: "importFile",
    adapterId: BILI,
    bytes: xml(line(1, 1, "weighted")),
  });
  assert.deepEqual(imported.summary.weight, { status: "full", weighted: 1, missing: 0, total: 1, source: "formula" });
  const csv = await success<string>({ method: "csv", bundleId: imported.bundleId });
  assert.match(csv, /"weighted".*"bili","dan_any\.adapter\.bili-xml"/);
});

test("timeline trimming activates without a shift and reports clamped, dropped, and empty results", async () => {
  const imported = await success<ImportResult>({
    method: "importFile",
    adapterId: BILI,
    bytes: xml(line(1, 1, "first") + line(2, 2, "second") + line(3, 3, "third")),
  });
  const process = (options: Partial<typeof DEFAULT_TIMELINE>) => ({
    method: "process" as const,
    bundleId: imported.bundleId,
    pipeline: {
      enableDetaolu: false,
      detaoluMethod: "run" as const,
      detaolu: DEFAULT_DETAOLU,
      timeline: { ...DEFAULT_TIMELINE, ...options },
    },
  });
  assert.equal(hasActiveTimeline(DEFAULT_TIMELINE), false);
  assert.equal(hasActiveTimeline({ ...DEFAULT_TIMELINE, clipEndMs: 0 }), true);

  const trimmed = await success<ProcessResult>(process({ clipStartMs: 2000, clipEndMs: 3000 }));
  assert.deepEqual(trimmed.stats.timeline, { inputCount: 3, keptCount: 2, droppedCount: 1, clampedCount: 0 });
  const clamped = await success<ProcessResult>(process({ clipEndMs: 2000, offsetMs: -1500, negativePolicy: "clamp" }));
  assert.deepEqual(clamped.stats.timeline, { inputCount: 3, keptCount: 2, droppedCount: 1, clampedCount: 1 });
  const csv = await success<string>({ method: "csv", bundleId: clamped.bundleId });
  assert.match(csv, /,"0","1","first"/);
  const dropped = await success<ProcessResult>(process({ offsetMs: -4000 }));
  assert.deepEqual(dropped.stats.timeline, { inputCount: 3, keptCount: 0, droppedCount: 3, clampedCount: 0 });
  assert.equal(dropped.summary.weight.status, "empty");
  const invalid = await send(process({ clipStartMs: 2000, clipEndMs: 1000 }));
  assert.equal(invalid.ok, false);
});

test("a lossy import fails by default, reports its adapter, and succeeds only on explicit retry", async () => {
  const bytes = new TextEncoder().encode(
    JSON.stringify({
      count: 1,
      comments: [{ cid: 1, p: "1,1,16777215,abc", m: "lossy", dan_any: "lossy" }],
    }),
  );
  const denied = await send({ method: "importFile", filename: "sample.json", bytes });
  if (denied.ok) assert.fail("expected lossy reimport rejection");
  assert.equal(denied.lossyAdapterId, DDPLAY, denied.error);
  const retry = await success<ImportResult>({
    method: "importFile",
    bytes,
    adapterId: denied.lossyAdapterId,
    importConfig: { allowLossyReimport: true },
  });
  assert.equal(retry.summary.records, 1);
  assert.equal((await send({ method: "importFile", adapterId: DDPLAY, bytes })).ok, false);
  const unsupported = await send({
    method: "importFile",
    adapterId: BILI,
    bytes: xml(line(1, 1, "lossy", ' dan_any="lossy"')),
  });
  if (unsupported.ok) assert.fail("expected lossy reimport rejection");
  assert.match(unsupported.error, /不支持有损重导入/);
  assert.equal(unsupported.lossyAdapterId, undefined);
  const unrelated = await send({ method: "importFile", bytes: new Uint8Array() });
  assert.equal(unrelated.ok, false);
  if (!unrelated.ok) assert.equal(unrelated.lossyAdapterId, undefined);
});

test("ASS export encodes layout options and leaves optional defaults unset", () => {
  const defaults = encodeExportConfig(ASS, { ass: DEFAULT_ASS_CONFIG });
  assert.ok(defaults);
  const defaultOptions = fromBinary(ass.AssOptionsSchema, defaults);
  assert.equal(defaultOptions.topArea, undefined);
  assert.equal(defaultOptions.bottomIgnoreReserve, false);
  assert.equal(defaultOptions.referenceHeight, undefined);
  const configured = encodeExportConfig(ASS, {
    ass: { ...DEFAULT_ASS_CONFIG, topArea: 0.4, bottomIgnoreReserve: true, referenceHeight: 720 },
  });
  assert.ok(configured);
  const options = fromBinary(ass.AssOptionsSchema, configured);
  assert.equal(options.topArea, 0.4);
  assert.equal(options.bottomIgnoreReserve, true);
  assert.equal(options.referenceHeight, 720);
});
