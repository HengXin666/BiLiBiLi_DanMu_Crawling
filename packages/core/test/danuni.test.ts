import assert from "node:assert/strict";
import test from "node:test";
import { fromBinary, v3 } from "@ani-uni/dan-any";
import { openDb, SqliteStore } from "../../../apps/server/src/store/db.ts";
import { mergeDanuniBundles } from "../src/danuni/index.ts";
import { BiliClient, CookiePool, encodeSegReply, Source, type Danmaku } from "../src/index.ts";

const cid = 123;
const dm: Danmaku = {
  id: "1234567890123456789",
  progress: 1234,
  mode: 4,
  fontsize: 25,
  color: 0,
  midHash: "abc",
  content: "测试",
  ctime: 1700000000,
  weight: 8,
  action: "",
  pool: 0,
  attr: 1,
};
const decode = (binpb: Uint8Array) => fromBinary(v3.DanmakuBundleSchema, binpb);

test("persists raw channels with independent origins, while indexing each dmid only once", async (t) => {
  const db = openDb(":memory:");
  t.after(() => db.close());
  const store = new SqliteStore(db);
  const raw = Uint8Array.from([...encodeSegReply([dm]), 0xa0, 0x06, 0x01]);
  const pool = new CookiePool({ interval: [0, 0], anonInterval: [0, 0] });
  pool.setAccounts([{ id: "test", status: "ok", cookie: "SESSDATA=test", addedAt: 0 }]);
  const client = new BiliClient({ pool, fetch: async () => new Response(raw) });
  const web = await client.segment(cid, 2);
  const history = await client.history(cid, "2025-01-03");
  const bas = await client.special("//example.test/bas.pb");
  assert.deepEqual(await store.ingest(cid, web.records, Source.Realtime, 100, web.batch), { added: 1, advanced: 0 });
  assert.deepEqual(await store.ingest(cid, history.records, Source.History, 101, history.batch), {
    added: 0,
    advanced: 0,
  });
  await store.ingest(cid, bas.records, Source.Bas, 101, bas.batch);
  await store.ingest(cid, web.records, Source.Realtime, 102, web.batch);
  const batches = db.prepare("SELECT binpb FROM danmaku_bundles").all() as { binpb: Uint8Array }[];
  assert.equal(batches.length, 3);
  assert.deepEqual(
    db
      .prepare("SELECT id, source FROM danmaku")
      .all()
      .map(({ id, source }) => [id, source]),
    [[dm.id, Source.Realtime]],
  );
  for (const { binpb } of batches) {
    const bundle = decode(binpb);
    assert.equal(bundle.header?.formatVersion, 1);
    assert.equal(bundle.records[0]?.id, dm.id);
    assert.ok(bundle.attachments.some((blob) => Buffer.from(blob.data).equals(raw)));
    assert.equal(bundle.originMetas[bundle.origins[0].metaIndex].sourceMedia?.mediaId, String(cid));
  }
  const merged = decode(await mergeDanuniBundles(batches.map(({ binpb }) => binpb)));
  assert.equal(merged.records.length, 1);
  assert.equal(merged.originLinks[0]?.origins.length, 3);
  const locations = merged.originMetas.flatMap((meta) =>
    meta.extensions
      .filter((ext) => ext.payloadType === "bdc.bili.batch")
      .map((ext) => JSON.parse(new TextDecoder().decode(ext.data))),
  );
  assert.deepEqual(
    locations.sort((a, b) => a.channel.localeCompare(b.channel)),
    [
      { cid, channel: "bas", url: "https://example.test/bas.pb" },
      { cid, channel: "history", date: "2025-01-03" },
      { cid, channel: "realtime", segment: 2 },
    ],
  );
  store.purge(cid);
  for (const table of ["danmaku", "danmaku_bundles", "cids"])
    assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()?.n, 0);
});

test("empty, aborted and failed writes do not leave inconsistent batches or rows", async (t) => {
  const db = openDb(":memory:");
  t.after(() => db.close());
  const store = new SqliteStore(db);
  assert.deepEqual(
    await store.ingest(cid, [], Source.Realtime, 100, {
      channel: "realtime",
      segment: 1,
      bytes: new Uint8Array(),
    }),
    { added: 0, advanced: 0 },
  );
  const batch = { channel: "realtime", segment: 1, bytes: encodeSegReply([dm]) } as const;
  await assert.rejects(
    store.ingest(cid, [dm], Source.Realtime, 100, {
      ...batch,
      signal: AbortSignal.abort(),
    }),
    { kind: "aborted" },
  );
  db.exec("CREATE TRIGGER reject_row BEFORE INSERT ON danmaku BEGIN SELECT RAISE(ABORT, 'failed index'); END");
  await assert.rejects(store.ingest(cid, [dm], Source.Realtime, 100, batch), /failed index/);
  for (const table of ["danmaku", "danmaku_bundles"])
    assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()?.n, 0);

  const metadataOnly = Uint8Array.of(16, 1);
  await store.ingest(cid, [], Source.Realtime, 101, { ...batch, bytes: metadataOnly });
  const row = db.prepare("SELECT binpb FROM danmaku_bundles").get() as { binpb: Uint8Array };
  const bundle = decode(row.binpb);
  assert.equal(bundle.records.length, 0);
  assert.equal(bundle.originMetas[0]?.sourceMedia?.mediaId, String(cid));
  assert.equal(bundle.originMetas[0]?.extensions[0]?.payloadType, "bdc.bili.batch");
  assert.ok(bundle.attachments.some((blob) => Buffer.from(blob.data).equals(metadataOnly)));
});

test("migrates existing rows once without changing their SQL state or claiming byte fidelity", async (t) => {
  const db = openDb(":memory:");
  t.after(() => db.close());
  db.prepare(
    `INSERT INTO danmaku(cid,id,progress,mode,fontsize,color,mid_hash,content,ctime,weight,action,pool,attr,source,first_seen,rt_seen)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    cid,
    dm.id,
    dm.progress,
    dm.mode,
    dm.fontsize,
    dm.color,
    dm.midHash,
    dm.content,
    dm.ctime,
    dm.weight,
    dm.action,
    dm.pool,
    dm.attr,
    Source.Realtime,
    1,
    2,
  );
  const store = new SqliteStore(db);
  await store.migrateBundles();
  await store.migrateBundles();
  const batches = db.prepare("SELECT binpb FROM danmaku_bundles").all() as { binpb: Uint8Array }[];
  assert.equal(batches.length, 1);
  assert.equal(db.prepare("SELECT rt_seen FROM danmaku").get()?.rt_seen, 2);
  const bundle = decode(batches[0].binpb);
  assert.equal(bundle.records[0]?.id, dm.id);
  assert.equal(bundle.attachments.length, 0);
  const ext = bundle.origins[0]?.extensions.find((x) => x.payloadType === "bdc.bili.legacy-row");
  assert.equal(JSON.parse(new TextDecoder().decode(ext?.data)).weight, dm.weight);
});
