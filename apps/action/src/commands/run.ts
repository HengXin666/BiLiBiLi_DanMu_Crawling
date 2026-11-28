import { join } from "node:path";
import {
  Resolver,
  runHistory,
  runRealtimeRound,
  defaultHistoryState,
  spread,
  bjDayStart,
  BiliError,
  type VideoItem,
} from "@bdc/core";
import { openDb, SqliteStore } from "../../../server/src/store/db.ts";
import { setOutput } from "../gh.ts";
import { parseIssueBody, type Status } from "@bdc/core";
import { STATE_DIR, MAX_ITEMS, gh, loadState, saveState, issueNumber, budgetLeft } from "../shared/state.ts";
import { makeClient, StatusBoard, itemStatus, totals, login, pack } from "../shared/session.ts";

export async function run() {
  const n = issueNumber();
  const issue = await gh.issue(n);
  const command = process.env.BDC_COMMAND || "";
  let st = loadState();
  if (!st || command === "retry") {
    const request = parseIssueBody(issue.body ?? "");
    st = {
      issue: n,
      author: issue.user.login,
      request,
      items: st?.items ?? [],
      statusCommentId: st?.statusCommentId,
      cookieEnc: command === "retry" ? undefined : st?.cookieEnc,
      startedAt: Date.now(),
      rounds: st?.rounds ?? 0,
    };
    if (command === "retry")
      for (const it of st.items)
        if (it.history.phase === "error") it.history = { ...it.history, phase: "paused", error: undefined };
  }
  saveState(st);
  const db = openDb(join(STATE_DIR, "bdc.sqlite"));
  const store = new SqliteStore(db);
  const board = await StatusBoard.open(st);
  const refresh = async (patch: Partial<Status>, force = false) => {
    const items = st!.items.map((it) => itemStatus(store, db, it));
    await board.push({ ...patch, items, totals: totals(items) }, force);
  };

  if (command === "stop") {
    st.stopped = true;
    saveState(st);
    await refresh({ phase: "stopped", message: "已按要求停止" }, true);
    await gh.removeLabel(n, "bdc:monitor");
    await gh.updateIssue(n, { state: "closed", state_reason: "completed" });
    setOutput("finished", "true");
    setOutput("has_results", String(pack(st, db)));
    db.close();
    return;
  }
  if (command === "status") {
    await refresh({}, true);
    setOutput("finished", "true");
    setOutput("has_results", "false");
    db.close();
    return;
  }
  if (command === "export") {
    await refresh({ phase: board.s.phase, message: "正在导出最新弹幕" }, true);
    setOutput("finished", "true");
    setOutput("has_results", String(pack(st, db)));
    db.close();
    return;
  }

  await gh.setPhaseLabel(n, "bdc:running");
  try {
    const needHistory = st.request.mode !== "monitor";
    const cookie = needHistory ? await login(st, board) : null;
    if (needHistory && !cookie && st.request.login === "none")
      throw new BiliError("auth", "历史弹幕必须登录. 请重新提交并选择 '扫码登录', 或选择 '仅实时监听'.");
    const client = makeClient(cookie);

    if (!st.items.length) {
      await refresh({ phase: "resolving", message: "正在解析链接" }, true);
      const res = await new Resolver(client).resolveMany(st.request.links);
      const seen = new Set<number>();
      const items: VideoItem[] = [];
      for (const g of res.groups.filter(
        (g) =>
          !g.key.includes("season:") ||
          res.kind === "season" ||
          (res.kind === "batch" && !g.title.includes("所属合集")),
      )) {
        for (const it of g.items)
          if (!seen.has(it.cid)) {
            seen.add(it.cid);
            items.push(it);
          }
      }
      if (!items.length) throw new BiliError("notfound", "没有解析到任何视频");
      if (items.length > MAX_ITEMS)
        throw new BiliError("api", `一次最多 ${MAX_ITEMS} 个分P, 这次有 ${items.length} 个. 请拆分成多个请求.`);
      const range: [number, number] = st.request.range
        ? [bjDayStart(st.request.range[0]), bjDayStart(st.request.range[1]) + 86399]
        : [0, 0];
      st.items = items.map((it) => ({ ...it, history: defaultHistoryState(range) }));
      saveState(st);
      await gh.updateIssue(n, { title: `[弹幕] ${res.title.slice(0, 60)} (${items.length}P)` }).catch(() => {});
    }

    if (needHistory) {
      for (const it of st.items) {
        if (it.history.phase === "done" || (it.history.completedOnce && !it.history.cursor)) continue;
        if (budgetLeft() < 5 * 60_000) break;
        const abort = new AbortController();
        const timer = setTimeout(() => abort.abort(), Math.max(0, budgetLeft() - 4 * 60_000));
        await refresh({ phase: "crawling", message: `正在爬取「${it.title}」` }, true);
        it.history = await runHistory({
          client,
          store,
          cid: it.cid,
          aid: it.aid,
          state: it.history,
          signal: abort.signal,
          log: (lv, m) => console.log(`[${it.cid}] ${lv}: ${m}`),
          save: (h) => {
            it.history = h;
            saveState(st!);
          },
          onProgress: async (p) => {
            if (p.biliCount) it.biliCount = p.biliCount;
            await refresh({ phase: "crawling", message: `正在爬取「${it.title}」${p.date ? ` · ${p.date}` : ""}` });
          },
        });
        clearTimeout(timer);
        saveState(st);
        if (it.history.phase === "error" && it.history.error?.kind === "auth")
          throw new BiliError("auth", `登录失效: ${it.history.error.message}. 评论 /retry 重新扫码.`);
      }
    }
    const historyDone =
      !needHistory || st.items.every((it) => it.history.phase === "done" || it.history.phase === "error");
    if (!historyDone) {
      await refresh({ phase: "continuing", message: "本次运行接近 6 小时上限, 进度已保存, 自动接力续跑" }, true);
      setOutput("finished", "false");
      setOutput("has_results", String(pack(st, db)));
      db.close();
      return;
    }

    if (st.request.mode !== "history") {
      await refresh({ phase: "monitoring", message: "建立实时监听基线 (第一轮)" }, true);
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
        it.interval = 600;
        it.nextRoundAt = r.at + 600 + spread(String(it.cid), 1800);
      }
      st.rounds++;
      saveState(st);
      await gh.addLabels(n, ["bdc:monitor"]);
      await refresh(
        {
          phase: "monitoring",
          message: "历史已完成, 进入实时监听. 定时任务大约每 10 分钟唤醒一次.",
          monitor: { rounds: st.rounds, lastRoundAt: Date.now() },
        },
        true,
      );
    } else {
      await refresh({ phase: "packing", message: "正在打包" }, true);
    }
    setOutput("finished", "true");
    setOutput("has_results", String(pack(st, db)));
  } catch (e) {
    const err = e instanceof BiliError ? e : new BiliError("api", String(e));
    console.error(e);
    board.setQr(undefined);
    await refresh({ phase: "failed", message: "运行失败", error: err.message, qr: null }, true);
    await gh.setPhaseLabel(n, "bdc:failed");
    if (st.request.notify !== "quiet")
      await gh.comment(n, `@${st.author} ❌ 弹幕抓取失败: ${err.message}\n\n评论 \`/retry\` 可以从中断处重试.`);
    setOutput("finished", "true");
    setOutput("has_results", String(pack(st, db)));
  }
  db.close();
}
