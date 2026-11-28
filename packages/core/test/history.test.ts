import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BiliClient,
  CookiePool,
  MemoryStore,
  runHistory,
  encodeSegReply,
  bjDayStart,
  defaultHistoryState,
  type Danmaku,
  decodeSegReply,
} from "../src/index.ts";

/** 造一个 "B 站弹幕池" 模型: 每天若干弹幕, 池容量 cap, 保护弹幕不被淘汰 */
function makeVideo(seed: number, days: number, cap: number) {
  let x = seed;
  const rnd = () => (x = (x * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  const start = bjDayStart("2012-03-01");
  const all: Danmaku[] = [];
  let id = 10n ** 17n;
  for (let d = 0; d < days; d++) {
    // 偶尔爆发 (塞满池子), 大部分时候稀疏, 中间有空档
    const burst = rnd() < 0.05 ? cap * 2 : rnd() < 0.5 ? Math.floor(rnd() * 15) : 0;
    for (let k = 0; k < burst; k++) {
      id += 1n;
      all.push({
        id: id.toString(),
        progress: Math.floor(rnd() * 600000),
        mode: rnd() < 0.02 ? 7 : 1,
        fontsize: 25,
        color: 16777215,
        midHash: "h" + Math.floor(rnd() * 1000),
        content: `d${id}`,
        ctime: start + d * 86400 + Math.floor(rnd() * 86000),
        weight: 5,
        action: "",
        pool: 0,
        attr: rnd() < 0.01 ? 1 : 0,
      });
    }
  }
  all.sort((a, b) => a.ctime - b.ctime);
  const snapshot = (date: string) => {
    const end = bjDayStart(date) + 86400;
    const upto = all.filter((d) => d.ctime < end);
    const prot = upto.filter((d) => d.attr & 1);
    const normal = upto.filter((d) => !(d.attr & 1));
    return [...prot, ...normal.slice(-cap)];
  };
  return { all, snapshot, start, end: start + days * 86400 };
}

function fakeFetch(v: ReturnType<typeof makeVideo>, counter: { n: number }) {
  return async (url: string) => {
    const u = new URL(url);
    if (u.pathname.endsWith("/history/seg.so")) {
      counter.n++;
      return new Response(encodeSegReply(v.snapshot(u.searchParams.get("date")!)) as any, {
        headers: { "content-type": "application/octet-stream" },
      });
    }
    if (u.pathname.endsWith("/dm/web/view"))
      return new Response(new Uint8Array(), { headers: { "content-type": "application/octet-stream" } });
    return new Response("{}", { status: 404 });
  };
}

test("protobuf 往返", () => {
  const d: Danmaku = {
    id: "1234567890123456789",
    progress: 1500,
    mode: 1,
    fontsize: 25,
    color: 255,
    midHash: "abc",
    content: "你好 & <b>",
    ctime: 1700000000,
    weight: 3,
    action: "",
    pool: 0,
    attr: 1,
  };
  assert.deepEqual(decodeSegReply(encodeSegReply([d]))[0], { ...d });
});

for (const seed of [1, 7, 42, 99]) {
  test(`后向爬取拿到理论上可恢复的全部弹幕 (seed=${seed})`, async () => {
    const cap = 40;
    const v = makeVideo(seed, 900, cap);
    // 理论最优: 所有日期快照的并集
    const ideal = new Set<string>();
    for (let t = v.start; t < v.end + 86400 * 3; t += 86400)
      for (const d of v.snapshot(new Date((t + 8 * 3600) * 1000).toISOString().slice(0, 10))) ideal.add(d.id);
    const counter = { n: 0 };
    const pool = new CookiePool({ interval: [0, 0] });
    pool.setAccounts([{ id: "a", cookie: "SESSDATA=x", status: "ok", addedAt: 0 }]);
    const client = new BiliClient({ pool, fetch: fakeFetch(v, counter) as any });
    const store = new MemoryStore();
    const st = await runHistory({ client, store, cid: 1, state: defaultHistoryState([0, v.end + 86400 * 2]) });
    assert.equal(st.phase, "done", st.error?.message);
    const got = new Set(store.rows.get(1)!.keys());
    assert.equal(got.size, ideal.size, `got ${got.size} ideal ${ideal.size}`);
    // 请求次数远小于天数
    assert.ok(counter.n < 900, `requests=${counter.n}`);
    console.log(`seed=${seed} 弹幕 ${v.all.length}, 可恢复 ${ideal.size}, 请求 ${counter.n} 次 (按天爬需要 ~900 次)`);

    // 补充爬取: 再跑一次, 不应该一天天退
    counter.n = 0;
    const st2 = await runHistory({ client, store, cid: 1, state: { ...st } });
    assert.equal(st2.phase, "done");
    assert.ok(counter.n <= 5, `补充爬取请求 ${counter.n} 次`);
  });
}

test("登录失效被识别成 auth 而不是封禁", async () => {
  const pool = new CookiePool({ interval: [0, 0] });
  pool.setAccounts([{ id: "a", cookie: "x", status: "ok", addedAt: 0 }]);
  const client = new BiliClient({
    pool,
    fetch: (async () =>
      new Response(JSON.stringify({ code: -101, message: "账号未登录" }), {
        headers: { "content-type": "application/json" },
      })) as any,
  });
  const st = await runHistory({
    client,
    store: new MemoryStore(),
    cid: 1,
    state: defaultHistoryState(),
    includeSpecial: false,
  });
  assert.equal(st.phase, "error");
  assert.equal(st.error?.kind, "auth");
});

test("实时对账: 接口随机抽样不误报, 真删除能确认", async () => {
  const { MemoryStore } = await import("../src/index.ts");
  let x = 3;
  const rnd = () => (x = (x * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  const pool: Danmaku[] = Array.from({ length: 2000 }, (_, i) => ({
    id: String(1e15 + i),
    progress: Math.floor(rnd() * 360000),
    mode: 1,
    fontsize: 25,
    color: 0,
    midHash: "",
    content: "x",
    ctime: 1.7e9 + i,
    weight: 0,
    action: "",
    pool: 0,
    attr: 0,
  }));
  const store = new MemoryStore();
  const deletedIds = new Set(pool.slice(1500, 1510).map((d) => d.id)); // 10 条较新的弹幕在第 20 轮被删
  let prev: number | null = null,
    falsePos = 0,
    caught = 0;
  for (let round = 1; round <= 60; round++) {
    const alive = pool.filter((d) => round < 20 || !deletedIds.has(d.id));
    const sample = alive.filter(() => rnd() < 0.5); // 每次只返回一半
    store.ingest(1, sample, 3, round);
    const r = store.realtimeReconcile(1, 0, 360000, sample, round, prev);
    prev = round;
    caught += r.deleted + r.evicted;
  }
  for (const row of store.rows.get(1)!.values()) if (row.missingSince && !deletedIds.has(row.id)) falsePos++;
  console.log(
    `抽样 50%: 误报 ${falsePos}, 确认删除 ${[...store.rows.get(1)!.values()].filter((r) => r.missingSince && deletedIds.has(r.id)).length}/10`,
  );
  assert.ok(falsePos <= 2, `误报 ${falsePos}`);
  assert.ok([...store.rows.get(1)!.values()].filter((r) => r.missingSince && deletedIds.has(r.id)).length >= 9);
});
