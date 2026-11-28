import type { TaskView } from "./types.ts";
export type Tone = "success" | "warning" | "destructive" | "info" | "muted";
export function taskStatus(t: TaskView): { label: string; tone: Tone; live: boolean } {
  if (t.running === "history")
    return { label: t.history.phase === "bas" ? "抓取 BAS 专包" : "爬取历史中", tone: "info", live: true };
  if (t.running === "round") return { label: "实时监听 · 抓取中", tone: "success", live: true };
  if (t.queued) return { label: "排队中", tone: "muted", live: false };
  if (t.history.phase === "error")
    return {
      label: t.history.error?.kind === "auth" ? "需要登录" : t.history.error?.kind === "rate" ? "触发风控" : "出错",
      tone: "destructive",
      live: false,
    };
  if (t.monitor.enabled)
    return {
      label: t.monitor.error ? "监听异常 · 重试中" : "实时监听中",
      tone: t.monitor.error ? "warning" : "success",
      live: !t.monitor.error,
    };
  if (t.history.phase === "paused") return { label: "已暂停", tone: "warning", live: false };
  if (t.history.completedOnce) return { label: "历史已完成", tone: "success", live: false };
  return { label: "未开始", tone: "muted", live: false };
}
