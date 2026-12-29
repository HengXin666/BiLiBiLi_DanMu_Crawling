import { join } from "node:path";
import { emptyModel, emptyProfile, learn, nowSec, planInterval, runRealtimeRound } from "@bdc/core";
import { SqliteStore, openDb } from "../../../server/src/store/db.ts";
import { setOutput, summary } from "../gh.ts";
import { makeClient, pack, restoreLogin } from "../shared/session.ts";
import { STATE_DIR, loadState, saveState } from "../shared/state.ts";

/** 定时监听: 对一个任务 "听" 几分钟, 智能间隔决定每个分P 什么时候再来 */
export async function monitor() {
  const st = loadState();
  if (!st || st.status !== "monitoring") return setOutput("has_results", "false");
  const db = openDb(join(STATE_DIR, "bdc.sqlite"));
  const store = new SqliteStore(db);
  await store.migrateBundles();
  const cookie = await restoreLogin(st);
  if (!cookie) summary("> 没有可用的登录 (未设置 `BDC_STATE_KEY` 或已失效), 实时池只能拿到一小部分弹幕.");
  const client = makeClient(cookie);
  const end = Date.now() + Number(process.env.BDC_LISTEN_MIN ?? 8) * 60_000;
  let deleted = 0;
  while (Date.now() < end) {
    for (const it of st.items.filter((i) => (i.nextRoundAt ?? 0) <= nowSec())) {
      try {
        const r = await runRealtimeRound({
          client,
          store,
          cid: it.cid,
          aid: it.aid,
          duration: it.duration,
          prevRoundAt: it.lastRoundAt ?? null,
          knownSpecial: it.special,
        });
        const g = st.profile ?? emptyProfile();
        if (it.lastRoundAt)
          it.model = learn(it.model ?? emptyModel(), g, r.fresh, it.lastRoundAt, r.at, {
            pubdate: it.pubdate,
            biliCount: r.biliCount,
            deleted: r.deleted,
          });
        // 定时任务每 10 分钟才唤醒一次, 最短间隔取 10 分钟
        it.interval = planInterval({
          model: it.model ?? emptyModel(),
          global: g,
          now: r.at,
          pubdate: it.pubdate,
          biliCount: r.biliCount,
          minInterval: 600,
          maxInterval: 86400,
          target: 40,
        }).interval;
        Object.assign(it, {
          lastRoundAt: r.at,
          nextRoundAt: r.at + it.interval,
          special: r.special,
          biliCount: r.biliCount,
          error: undefined,
        });
        deleted += r.deleted;
        console.log(
          `[${it.cid}] 实时 ${r.fetched} 条, 新增 ${r.added}, 删除 ${r.deleted}, 下次 ${Math.round(it.interval / 60)} 分钟后`,
        );
      } catch (e) {
        it.error = (e as Error).message;
        it.nextRoundAt = nowSec() + 600;
      }
    }
    st.rounds++;
    saveState(st);
    const next = Math.min(...st.items.map((i) => i.nextRoundAt ?? 0)) * 1000;
    if (next > end) break;
    await new Promise((r) => setTimeout(r, Math.max(15_000, next - Date.now())));
  }
  st.message = deleted ? `本次抢救了 ${deleted} 条被删除的弹幕` : "实时监听中";
  saveState(st);
  // 有删除或距上次超过 6 小时才重新打包, 避免产生太多 artifact
  try {
    const shouldPack = deleted > 0 || Date.now() - (st.lastResultAt ?? 0) > 6 * 3600_000;
    setOutput("has_results", String(shouldPack && (await pack(st, db))));
  } finally {
    db.close();
  }
}
