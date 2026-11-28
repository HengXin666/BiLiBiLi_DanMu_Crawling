import { join } from "node:path";
import { openDb } from "../../../server/src/store/db.ts";
import { summary } from "../gh.ts";
import { renderSummary } from "../render.ts";
import { totals } from "../shared/session.ts";
import { STATE_DIR, gh, loadState, runId, runUrl, saveState, updateJob } from "../shared/state.ts";

/** 写运行摘要, 更新 jobs.json, 需要时派发续跑 / 开提醒 Issue */
export async function finalize() {
  const st = loadState();
  if (!st) return;
  // 运行被取消 / 超时时 run 步骤没能写结果
  const outcome = process.env.RUN_OUTCOME;
  if (outcome && outcome !== "success" && ["running", "login"].includes(st.status))
    ((st.status = "failed"), (st.message = outcome === "cancelled" ? "运行被取消" : "运行中断"));
  const db = openDb(join(STATE_DIR, "bdc.sqlite"));
  const resultUrl = process.env.ARTIFACT_URL || undefined;
  const md = renderSummary(st, db, { resultUrl, runUrl });
  if (process.env.BDC_PHASE !== "monitor" || resultUrl) summary(md);
  const t = totals(db, st.items);
  const nextAt = st.status === "monitoring" ? Math.min(...st.items.map((i) => i.nextRoundAt ?? Infinity)) : undefined;
  await updateJob(st.id, (old) => ({
    id: st.id,
    title: st.title,
    mode: st.request.mode,
    status: st.status,
    message: st.message,
    qr: undefined,
    stateRun: runId || old?.stateRun,
    lastRun: runId || old?.lastRun,
    nextAt: Number.isFinite(nextAt) ? nextAt : undefined,
    items: st.items.length,
    danmaku: t.danmaku,
    deleted: t.deleted,
    createdAt: old?.createdAt ?? st.createdAt,
    updatedAt: Date.now(),
  }));
  // 刚进入监听: 启动监听接力 (已有接力在跑时会被并发组合并)
  if (st.status === "monitoring" && process.env.BDC_PHASE !== "monitor")
    await gh.dispatch("bdc-monitor.yml", process.env.GITHUB_REF_NAME ?? "main", {});
  if (st.status === "continuing")
    await gh.dispatch("bdc-crawl.yml", process.env.GITHUB_REF_NAME ?? "main", { request: "resume", resume: st.id });
  if (st.request.notify && !st.notified && ["done", "failed", "monitoring"].includes(st.status)) {
    await gh.notify(`[弹幕] ${st.title}`, md);
    st.notified = true;
    saveState(st);
  }
  db.close();
}
