import { join } from "node:path";
import { runRealtimeRound, emptyModel, emptyProfile, learn, planInterval, nowSec } from "@bdc/core";
import { openDb, SqliteStore } from "../../../server/src/store/db.ts";
import { setOutput } from "../gh.ts";
import { STATE_DIR, gh, loadState, saveState, issueNumber } from "../shared/state.ts";
import { makeClient, StatusBoard, itemStatus, totals, pack } from "../shared/session.ts";

export async function monitor() {
  const n = issueNumber();
  const st = loadState();
  if (!st || st.stopped) {
    setOutput("has_results", "false");
    return;
  }
  const db = openDb(join(STATE_DIR, "bdc.sqlite"));
  const store = new SqliteStore(db);
  const board = await StatusBoard.open(st);
  const client = makeClient(null); // 实时弹幕池不需要登录
  const listenMs = Number(process.env.BDC_LISTEN_MIN ?? 8) * 60_000;
  const end = Date.now() + listenMs;
  let deletedThisRun = 0;
  while (Date.now() < end) {
    const due = st.items.filter((it) => (it.nextRoundAt ?? 0) <= nowSec());
    for (const it of due) {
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
        // 和本地版同一套智能间隔: 按到达率 / 时段 / 发布时长学习; 定时任务本身每 10 分钟才唤醒一次, 所以最短 10 分钟
        if (it.lastRoundAt)
          it.model = learn(it.model ?? emptyModel(), st.profile ?? emptyProfile(), r.fresh, it.lastRoundAt, r.at, {
            pubdate: it.pubdate,
            biliCount: r.biliCount,
            deleted: r.deleted,
          });
        it.interval = planInterval({
          model: it.model ?? emptyModel(),
          global: st.profile ?? emptyProfile(),
          now: r.at,
          pubdate: it.pubdate,
          biliCount: r.biliCount,
          minInterval: 600,
          maxInterval: 24 * 3600,
          target: 40,
        }).interval;
        it.lastRoundAt = r.at;
        it.nextRoundAt = r.at + it.interval;
        it.special = r.special;
        it.biliCount = r.biliCount;
        it.error = undefined;
        deletedThisRun += r.deleted;
        console.log(`[${it.cid}] 实时 ${r.fetched} 条, 新增 ${r.added}, 删除 ${r.deleted}, 下次 ${it.interval}s`);
      } catch (e) {
        it.error = (e as Error).message;
        it.nextRoundAt = nowSec() + 600;
      }
    }
    if (due.length) {
      st.rounds++;
      saveState(st);
    }
    const items = st.items.map((it) => itemStatus(store, db, it));
    await board.push({
      phase: "monitoring",
      message: `实时监听中${deletedThisRun ? `, 本次抢救 ${deletedThisRun} 条被删除的弹幕` : ""}`,
      items,
      totals: totals(items),
      monitor: { rounds: st.rounds, lastRoundAt: Date.now() },
    });
    const nextDue = Math.min(...st.items.map((it) => it.nextRoundAt ?? 0)) * 1000;
    const wait = Math.min(end - Date.now(), Math.max(15_000, nextDue - Date.now()));
    if (wait <= 0 || nextDue > end) break;
    await new Promise((r) => setTimeout(r, wait));
  }
  const items = st.items.map((it) => itemStatus(store, db, it));
  await board.push(
    { phase: "monitoring", items, totals: totals(items), monitor: { rounds: st.rounds, lastRoundAt: Date.now() } },
    true,
  );

  // 通知策略
  if (deletedThisRun > 0 && st.request.notify === "deleted")
    await gh.comment(
      n,
      `@${st.author} 🛟 检测到 **${deletedThisRun}** 条弹幕刚被 B 站删除/屏蔽, 已经提前保存. 评论 \`/export\` 获取最新文件.`,
    );
  const DAY = 86400_000;
  if (st.request.notify === "digest" && Date.now() - (st.digestAt ?? st.startedAt) > DAY) {
    const t = totals(items);
    await gh.comment(
      n,
      `@${st.author} 📰 每日摘要: 共 ${t.danmaku.toLocaleString()} 条弹幕, 累计抢救 ${t.deleted.toLocaleString()} 条已删除弹幕, 已监听 ${st.rounds} 轮.`,
    );
    st.digestAt = Date.now();
  }
  // 结果文件: 每 6 小时或有删除时刷新一次, 避免 artifact 太多
  const refreshResults = deletedThisRun > 0 || Date.now() - (st.lastResultAt ?? 0) > 6 * 3600_000;
  saveState(st);
  setOutput("has_results", String(refreshResults && pack(st, db)));
  db.close();
}

/** 本机演示: 模拟一个 Issue, 跑完整条 run -> finalize */
