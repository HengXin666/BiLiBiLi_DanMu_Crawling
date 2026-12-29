import { join } from "node:path";
import {
  BiliError,
  Resolver,
  bjDayStart,
  decodeRequest,
  defaultHistoryState,
  runHistory,
  runRealtimeRound,
  spread,
  type VideoItem,
} from "@bdc/core";
import { SqliteStore, openDb } from "../../../server/src/store/db.ts";
import { inputs, setOutput } from "../gh.ts";
import { login, makeClient, pack } from "../shared/session.ts";
import { MAX_ITEMS, STATE_DIR, budgetLeft, loadState, saveState, type State } from "../shared/state.ts";

/** 去掉 "所属合集" 这类提示分组, 按 cid 去重 */
function flatten(res: Awaited<ReturnType<Resolver["resolveMany"]>>): VideoItem[] {
  const seen = new Set<number>();
  const out: VideoItem[] = [];
  for (const g of res.groups)
    if (!g.key.includes("season:") || res.kind === "season" || (res.kind === "batch" && !g.title.includes("所属合集")))
      for (const it of g.items) if (!seen.has(it.cid)) (seen.add(it.cid), out.push(it));
  return out;
}

export async function run() {
  const id = process.env.BDC_JOB_ID!;
  const command = process.env.BDC_COMMAND ?? "run";
  const inp = inputs();
  let st = loadState();
  if (command === "stop") {
    if (st) ((st.status = "stopped"), (st.message = "已按要求停止"), saveState(st));
    setOutput("finished", "true");
    setOutput("has_results", "false");
    return;
  }
  st ??= {
    id,
    request: decodeRequest(inp.request ?? "", { mode: inp.mode, range: inp.range, notify: inp.notify === "true" }),
    title: "弹幕抓取",
    items: [],
    createdAt: Date.now(),
    rounds: 0,
    status: "running",
  };
  saveState(st);
  const db = openDb(join(STATE_DIR, "bdc.sqlite"));
  const store = new SqliteStore(db);
  const finish = async (status: State["status"], message: string, finished = true) => {
    st!.status = status;
    st!.message = message;
    saveState(st!);
    setOutput("finished", String(finished));
    try {
      setOutput("has_results", String(await pack(st!, db)));
    } finally {
      db.close();
    }
  };
  try {
    await store.migrateBundles();
    const needHistory = st.request.mode !== "monitor";
    st.status = "login";
    saveState(st);
    // 实时池不登录只给一小部分, 所以两种模式都要登录; 只监听时允许跳过
    const cookie = await login(st, { required: needHistory });
    st.status = "running";
    const client = makeClient(cookie);

    if (!st.items.length) {
      const res = await new Resolver(client).resolveMany(st.request.links);
      const items = flatten(res);
      if (!items.length) throw new BiliError("notfound", "没有解析到任何视频");
      if (items.length > MAX_ITEMS)
        throw new BiliError("api", `一次最多 ${MAX_ITEMS} 个分P, 这次有 ${items.length} 个, 请拆成多次运行`);
      const range: [number, number] = st.request.range
        ? [bjDayStart(st.request.range[0]), bjDayStart(st.request.range[1]) + 86399]
        : [0, 0];
      st.title = st.request.title ?? `${res.title.slice(0, 60)} (${items.length}P)`;
      st.items = items.map((it) => ({ ...it, history: defaultHistoryState(range) }));
      saveState(st);
      console.log(`解析到 ${items.length} 个分P: ${st.title}`);
    }

    if (needHistory)
      for (const it of st.items) {
        if (it.history.phase === "done" || (it.history.completedOnce && !it.history.cursor)) continue;
        if (budgetLeft() < 5 * 60_000) break;
        const abort = new AbortController();
        const timer = setTimeout(() => abort.abort(), Math.max(0, budgetLeft() - 4 * 60_000));
        console.log(`\n▶ ${it.title}`);
        it.history = await runHistory({
          client,
          store,
          cid: it.cid,
          aid: it.aid,
          pubdate: it.pubdate,
          state: it.history,
          signal: abort.signal,
          log: (lv, m) => console.log(`  [${lv}] ${m}`),
          save: (h) => ((it.history = h), saveState(st!)),
        });
        clearTimeout(timer);
        saveState(st);
        if (it.history.phase === "error" && it.history.error?.kind === "auth")
          throw new BiliError("auth", `登录失效: ${it.history.error.message}. 重新运行一次扫码即可.`);
      }
    const historyDone =
      !needHistory || st.items.every((it) => it.history.phase === "done" || it.history.phase === "error");
    if (!historyDone) return finish("continuing", "接近 6 小时上限, 进度已保存, 自动接力续跑", false);

    if (st.request.mode === "history") return finish("done", "历史弹幕已全部爬完");
    for (const it of st.items) {
      const r = await runRealtimeRound({
        client,
        store,
        cid: it.cid,
        aid: it.aid,
        duration: it.duration,
        prevRoundAt: null,
        knownSpecial: it.special,
      });
      it.lastRoundAt = r.at;
      it.special = r.special;
      it.biliCount = r.biliCount;
      it.nextRoundAt = r.at + 600 + spread(String(it.cid), 1800);
    }
    st.rounds++;
    return finish("monitoring", needHistory ? "历史已完成, 已建立实时监听基线" : "已建立实时监听基线");
  } catch (e) {
    const err = e instanceof BiliError ? e : new BiliError("api", String(e));
    console.error(e);
    return finish("failed", err.message);
  }
}
