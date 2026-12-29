import assert from "node:assert/strict";
import test from "node:test";
import { fromBinary, v3 } from "@ani-uni/dan-any";
import { createApi } from "../../../apps/server/src/api/index.ts";
import { Engine } from "../../../apps/server/src/engine/index.ts";
import { openDb } from "../../../apps/server/src/store/db.ts";
import { mergeDanuniBundles } from "../src/danuni/index.ts";
import {
  BiliClient,
  CookiePool,
  encodeSegReply,
  runCreator,
  Source,
  type CreatorPage,
  type FetchLike,
} from "../src/index.ts";

const scope = { aid: 7, cid: 9, accountId: "fixed" };
const cookie = "SESSDATA=fixed-test";
const item = (id: number) => ({ id, msg: `dm ${id}`, progress: id, mode: 1, color: "000000" });
const rows = (first: number, size: number) => Array.from({ length: size }, (_, i) => item(first + i));
const page = (result: unknown[], total?: number) => Response.json({ code: 0, data: { result, page: { total } } });

function client(fetch: FetchLike) {
  const pool = new CookiePool({ interval: [0, 0] });
  pool.setAccounts([{ id: "other", status: "ok", cookie: "SESSDATA=not-selected", addedAt: 0 }]);
  return new BiliClient({ pool, fetch });
}

test("creator probe distinguishes explicit denial, expired login, rate limit, malformed and empty responses", async () => {
  const cases = [
    [() => Response.json({ code: -403 }), "unauthorized"],
    [() => Response.json({ code: "-101" }), "unauthenticated"],
    [() => new Response(null, { status: 412 }), "rate_limited"],
    [() => Response.json({ code: -352 }), "rate_limited"],
    [() => Response.json({ code: 0, data: {} }), "error"],
    [() => page([{ id: 42, progress: 1 }]), "error"],
    [() => page([]), "unconfirmed"],
    [() => page([item(1)], 1), "authorized"],
  ] as const;
  for (const [response, expected] of cases) {
    const probe = await client(async () => response()).probeCreator(scope, cookie);
    assert.equal(probe.status, expected);
    if (probe.status === "unconfirmed") assert.deepEqual(probe.firstPage.records, []);
    if (probe.status === "authorized") assert.equal(probe.firstPage.records[0].id, "1");
  }
  const noRequest = client(async () => assert.fail("must not send an unauthenticated request"));
  assert.deepEqual(await noRequest.probeCreator(scope, ""), { status: "unauthenticated" });
});

test("creator crawler reuses the first page, pins the cookie and stops on a short page", async () => {
  const calls: number[] = [];
  let active = 0;
  let peak = 0;
  const c = client(async (href, req) => {
    const url = new URL(href);
    assert.equal(url.origin + url.pathname, "https://api.bilibili.com/x/v2/dm/search");
    assert.deepEqual(Object.fromEntries(url.searchParams), {
      oid: "9",
      type: "1",
      keyword: "",
      order: "ctime",
      sort: "desc",
      pn: url.searchParams.get("pn"),
      ps: "50",
      cp_filter: "false",
    });
    assert.equal(req.headers.Cookie, cookie);
    assert.equal(req.headers.Origin, "https://member.bilibili.com");
    assert.equal(req.headers.Referer, "https://member.bilibili.com/");
    assert.equal(req.redirect, "error");
    const pn = Number(url.searchParams.get("pn"));
    calls.push(pn);
    peak = Math.max(peak, ++active);
    await Promise.resolve();
    active--;
    if (pn === 3) return new Response(null, { status: 500 });
    return page(rows((pn - 1) * 50 + 1, pn === 1 ? 50 : 7), 999);
  });
  const stored: CreatorPage[] = [];
  const result = await runCreator({
    client: c,
    scope,
    cookie,
    crawl: true,
    store: {
      ingestCreator: async (value, batch) => {
        assert.deepEqual(value, scope);
        stored.push(batch);
      },
    },
  });
  assert.deepEqual(calls, [1, 2, 3]);
  assert.equal(peak, 2);
  assert.deepEqual(
    stored.map((value) => value.page),
    [1, 2],
  );
  assert.deepEqual(result, { permission: "authorized", pages: 2, fetched: 57 });
});

test("creator pagination obeys totals and the 200-page cap, and reports a failure in scope", async () => {
  for (const [total, expected] of [
    [100, 2],
    [50_000, 200],
  ] as const) {
    const calls: number[] = [];
    const c = client(async (href) => {
      const pn = Number(new URL(href).searchParams.get("pn"));
      calls.push(pn);
      return page(rows((pn - 1) * 50 + 1, 50), total);
    });
    const probe = await c.probeCreator(scope, cookie);
    assert.equal(probe.status, "authorized");
    if (probe.status !== "authorized") assert.fail();
    const received = [];
    for await (const value of probe.pages()) received.push(value.page);
    assert.deepEqual(
      calls,
      Array.from({ length: expected }, (_, i) => i + 1),
    );
    assert.deepEqual(received, calls);
  }

  const c = client(async (href) =>
    new URL(href).searchParams.get("pn") === "1" ? page(rows(1, 50), 100) : Response.json({ code: -101 }),
  );
  const result = await runCreator({
    client: c,
    scope,
    cookie,
    crawl: true,
    store: { ingestCreator: async () => {} },
  });
  assert.deepEqual(result, { permission: "authorized", pages: 1, fetched: 50, crawlError: "unauthenticated" });
});

test("Server opt-in preserves private creator provenance without leaking it into public task data", async (t) => {
  const db = openDb(":memory:");
  t.after(() => db.close());
  const engine = new Engine(db);
  const id = engine.createTasks({
    title: "video",
    items: [{ aid: scope.aid, cid: scope.cid, title: "video" }],
    history: false,
  })[0];
  for (const accountId of [scope.accountId, "other"])
    engine.saveAccount({ id: accountId, cookie, status: "ok", addedAt: 0 });
  const dmid = "999999999999999999";
  const mid = "888888888888888888";
  const upstream = t.mock.method(
    globalThis,
    "fetch",
    async () =>
      new Response(
        `{"code":0,"data":{"result":[{"id":${dmid},"msg":"private text","progress":0,"mid":${mid},"like_count":5,"state":2}]}}`,
      ),
  );
  const publicRow = {
    id: dmid,
    content: "public text",
    progress: 0,
    mode: 1,
    fontsize: 25,
    color: 0,
    midHash: "hash",
    ctime: 1,
    weight: 0,
    action: "",
    pool: 0,
    attr: 0,
  };
  await engine.store.ingest(scope.cid, [publicRow], Source.Realtime, 3, {
    channel: "realtime",
    segment: 1,
    bytes: encodeSegReply([publicRow]),
  });
  const token = "test-auth-token";
  const api = createApi(engine, { token });
  const base = `/tasks/${id}`;
  const auth = { authorization: `Bearer ${token}` };
  const post = (body: unknown) =>
    api.request(`${base}/creator`, {
      method: "POST",
      headers: { ...auth, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  assert.equal((await post({ accountId: "fixed" })).status, 200);
  assert.equal(upstream.mock.callCount(), 1);
  assert.equal(engine.store.creatorBundles(scope).length, 0);
  const crawled = await post({ accountId: "fixed", crawl: true });
  assert.equal(crawled.status, 200);
  assert.equal(upstream.mock.callCount(), 2);
  assert.equal((await crawled.json()).creator.fetched, 1);
  assert.equal(engine.task(id)?.creator?.permission, "authorized");
  assert.equal(engine.task(id)?.total, 1);
  assert.equal(engine.store.creatorBundles({ ...scope, accountId: "other" }).length, 0);
  assert.equal(engine.store.creatorBundles({ ...scope, aid: 999 }).length, 0);
  for (const path of [
    "",
    "/danmaku",
    "/analytics",
    "/export?format=json",
    "/export?format=csv",
    "/export?format=xml",
  ]) {
    const response = await api.request(`${base}${path}`, { headers: auth });
    assert.equal(response.status, 200);
    assert.doesNotMatch(await response.text(), /private text|888888888888888888|like_count|SESSDATA/);
  }
  const download = `${base}/creator/export?accountId=fixed`;
  assert.equal((await api.request(`${download}&token=${token}`)).status, 403);
  assert.equal((await api.request(`${base}/creator/export?accountId=other`, { headers: auth })).status, 404);
  const response = await api.request(download, { headers: auth });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  const bytes = new Uint8Array(await response.arrayBuffer());
  const bundle = fromBinary(v3.DanmakuBundleSchema, bytes);
  assert.equal(bundle.header?.formatVersion, 1);
  assert.equal(bundle.records[0].id, dmid);
  assert.equal(bundle.origins[0].sourceAuthor?.id, mid);
  assert.equal(bundle.originMetas[0].adapterId, "bdc.bili.creator");
  const decodeExtension = (data: Uint8Array) => JSON.parse(new TextDecoder().decode(data));
  assert.deepEqual(decodeExtension(bundle.originMetas[0].extensions[0].data), {
    ...scope,
    channel: "creator",
    visibility: "private",
    permission: "authorized",
    page: 1,
  });
  const extra = decodeExtension(bundle.origins[0].extensions[0].data);
  assert.equal(extra.like_count, 5);
  assert.equal(extra.state, 2);
  const indexed = db.prepare("SELECT binpb FROM danmaku_bundles").get() as { binpb: Uint8Array };
  const merged = fromBinary(v3.DanmakuBundleSchema, await mergeDanuniBundles([indexed.binpb, bytes]));
  assert.equal(merged.records.length, 1);
  assert.equal(merged.originLinks[0].origins.length, 2);
  engine.deleteTasks([id], true);
  assert.equal(engine.store.creatorBundles(scope).length, 0);
});
