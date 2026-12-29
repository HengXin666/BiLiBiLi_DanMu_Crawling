import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { createClient, fromBinary, v3 } from "@ani-uni/dan-any";
import { pack } from "../../../apps/action/src/shared/session.ts";
import type { State } from "../../../apps/action/src/shared/state.ts";
import { createApi } from "../../../apps/server/src/api/index.ts";
import { Engine } from "../../../apps/server/src/engine/index.ts";
import { openDb } from "../../../apps/server/src/store/db.ts";
import { defaultHistoryState, encodeSegReply, Source, type Danmaku } from "../src/index.ts";

const item = { aid: 123, cid: 456, title: "弹幕样本", page: 1 };
const scope = { aid: item.aid, cid: item.cid, accountId: "creator-account" };
const privateText = "private creator message";
const row: Danmaku = {
  id: "42",
  content: "public message",
  progress: 1000,
  mode: 1,
  fontsize: 25,
  color: 0,
  midHash: "hash",
  ctime: 2,
  weight: 5,
  action: "",
  pool: 0,
  attr: 0,
};
const raw = encodeSegReply([row]);
const adapter = "dan_any.adapter.danuni-v3-bundle";
const decode = (bytes: Uint8Array) => fromBinary(v3.DanmakuBundleSchema, bytes);

async function fixture(t: TestContext) {
  const db = openDb(":memory:");
  t.after(() => db.close());
  const engine = new Engine(db);
  const [id] = engine.createTasks({ title: item.title, items: [item], history: false });
  await engine.store.ingestCreator(
    scope,
    {
      page: 1,
      records: [
        { id: row.id, msg: privateText, progress: row.progress, mid: "12345678123" },
        { id: "43", msg: privateText, progress: 0 },
      ],
    },
    1,
  );
  const api = createApi(engine, {});
  return { api, db, engine, id };
}

async function publicRows(engine: Engine) {
  await engine.store.ingest(item.cid, [row], Source.Realtime, 2, { channel: "realtime", segment: 1, bytes: raw });
  await engine.store.ingest(item.cid, [row], Source.History, 3, { channel: "history", date: "2025-01-01", bytes: raw });
}

test("native Server export is an importable public archive, including when the only data is private", async (t) => {
  const { api, engine, id } = await fixture(t);
  const endpoint = `/tasks/${id}/export`;
  const empty = await api.request(`${endpoint}?format=binpb`);
  assert.equal(empty.status, 200);
  assert.equal(decode(new Uint8Array(await empty.arrayBuffer())).records.length, 0);
  await publicRows(engine);
  const response = await api.request(`${endpoint}?format=binpb&deleted=only&kw=public`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "application/x-protobuf");
  assert.equal(
    response.headers.get("content-disposition"),
    "attachment; filename*=UTF-8''%E5%BC%B9%E5%B9%95%E6%A0%B7%E6%9C%AC.456.binpb",
  );
  const bytes = new Uint8Array(await response.arrayBuffer());
  const danAny = await createClient();
  assert.equal((await danAny.detect(bytes, { filename: "export.binpb" })).candidates[0]?.adapterId, adapter);
  const bundle = await danAny.import(bytes, adapter);
  assert.deepEqual(
    bundle.records.map((record) => record.id),
    [row.id],
  );
  assert.equal(bundle.originLinks[0].origins.length, 2);
  assert.ok(bundle.attachments.some((blob) => Buffer.from(blob.data).equals(raw)));
  assert.doesNotMatch(Buffer.from(bytes).toString(), /private creator message|creator-account|12345678123/);
  for (const fmt of ["xml", "csv", "json"]) {
    const legacy = await api.request(`${endpoint}?format=${fmt}`);
    assert.equal(legacy.status, 200);
    assert.match(await legacy.text(), /public message/);
  }
  assert.equal((await api.request("/tasks/missing/export?format=binpb")).status, 404);
});

test("Action packs public XML and binary side by side and keeps XML if a bundle cannot merge", async (t) => {
  const { api, db, engine, id } = await fixture(t);
  const base = mkdtempSync(join(tmpdir(), "bdc-public-export-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const output = join(base, "out");
  const state: State = {
    id: "job",
    request: { v: 1, links: "av123", mode: "history" },
    title: item.title,
    items: [{ ...item, history: defaultHistoryState() }],
    createdAt: 0,
    rounds: 0,
    status: "done",
  };
  assert.equal(await pack(state, db, output), false);
  assert.deepEqual(readdirSync(output), []);
  await publicRows(engine);
  assert.equal(await pack(state, db, output), true);
  assert.deepEqual(readdirSync(output).sort(), [
    "001 弹幕样本.456.binpb",
    "001 弹幕样本.456.xml",
    "README.txt",
    "summary.json",
  ]);
  const binary = readFileSync(join(output, "001 弹幕样本.456.binpb"));
  const response = await api.request(`/tasks/${id}/export?format=binpb`);
  assert.deepEqual(binary, Buffer.from(await response.arrayBuffer()));
  assert.doesNotMatch(binary.toString(), /private creator message|creator-account|12345678123/);
  assert.match(readFileSync(join(output, "001 弹幕样本.456.xml"), "utf8"), /public message/);

  db.prepare("UPDATE danmaku_bundles SET binpb=? WHERE channel='history'").run(Uint8Array.of(0xff));
  const warn = t.mock.method(console, "warn", () => {});
  assert.equal(await pack(state, db, output), true);
  assert.equal(warn.mock.callCount(), 1);
  assert.deepEqual(readdirSync(output).sort(), ["001 弹幕样本.456.xml", "README.txt", "summary.json"]);
});
