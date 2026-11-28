import type { FlowStep } from "../components/bits.tsx";
import type { TaskView } from "./types.ts";
import { fmtTime } from "./format.ts";

/** 任务流程: 解析 → BAS 专包 → 历史后向爬取 → 补齐到现在 → 实时监听 */
export function flowSteps(t: TaskView): FlowStep[] {
  const h = t.history,
    m = t.monitor;
  const historyRunning = t.running === "history";
  const monitorOnly = !h.completedOnce && h.phase === "idle" && !h.cursor && m.enabled;
  const err = h.phase === "error";
  const steps: FlowStep[] = [
    { key: "resolve", title: "解析", desc: "链接 → cid", state: "done" },
    {
      key: "bas",
      title: "BAS/代码专包",
      desc: "独立弹幕池, 需登录",
      state: monitorOnly
        ? "skipped"
        : historyRunning && h.phase === "bas"
          ? "active"
          : h.phase === "idle" && !h.completedOnce
            ? "pending"
            : "done",
    },
    {
      key: "history",
      title: "历史后向爬取",
      desc:
        h.range[1] || h.range[0]
          ? `区间 ${h.range[0] ? fmtTime(h.range[0], false) : "最早"} ~ ${h.range[1] ? fmtTime(h.range[1], false) : "现在"}`
          : "从现在跳回最早",
      state: monitorOnly
        ? "skipped"
        : err
          ? "error"
          : historyRunning && h.phase === "history"
            ? "active"
            : h.completedOnce
              ? "done"
              : t.queued
                ? "active"
                : "pending",
      detail:
        historyRunning && h.cursor
          ? `→ ${h.cursor}`
          : h.completedOnce
            ? `${h.requests} 次请求`
            : h.phase === "paused"
              ? "已暂停"
              : undefined,
    },
    {
      key: "gap",
      title: "补齐到现在",
      desc: "选过右边界时, 监听前自动补",
      state:
        !m.enabled || monitorOnly
          ? "skipped"
          : m.rounds > 0
            ? "done"
            : h.completedOnce && historyRunning
              ? "active"
              : "pending",
    },
    {
      key: "monitor",
      title: "实时监听",
      desc: "持续抓实时池, 检测删除",
      state: !m.enabled ? (m.rounds > 0 ? "done" : "pending") : m.error ? "error" : "active",
      detail: m.enabled ? (t.running === "round" ? "抓取中" : `已 ${m.rounds} 轮`) : m.rounds ? "已关闭" : undefined,
    },
  ];
  return steps;
}
