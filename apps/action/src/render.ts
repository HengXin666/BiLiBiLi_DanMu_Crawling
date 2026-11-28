import { JOB_STATUS_TEXT, MODE_TEXT } from "@bdc/core";
import { itemCounts, totals, type DB } from "./shared/session.ts";
import type { State } from "./shared/state.ts";

const n = (v: number) => v.toLocaleString("zh-CN");

/** 运行摘要 / 提醒 Issue 的正文 */
export function renderSummary(st: State, db: DB, opts: { resultUrl?: string; runUrl?: string } = {}): string {
  const t = totals(db, st.items);
  const lines = [
    `## 🛡️ ${st.title}`,
    "",
    `**${JOB_STATUS_TEXT[st.status]}**${st.message ? ` · ${st.message}` : ""}`,
    "",
    `| 模式 | 分P | 弹幕 | 神弹幕 | B站已删除 (本地保留) |`,
    `|---|---|---|---|---|`,
    `| ${MODE_TEXT[st.request.mode]} | ${st.items.length} | ${n(t.danmaku)} | ${n(t.advanced)} | ${n(t.deleted)} |`,
    "",
  ];
  if (opts.resultUrl) lines.push(`📦 **[下载弹幕文件](${opts.resultUrl})** (XML, 可直接拖进播放器)`, "");
  if (st.items.length > 1) {
    lines.push("<details><summary>每个分P</summary>", "", "| 分P | 弹幕 | 已删除 | 历史进度 |", "|---|---|---|---|");
    for (const it of st.items.slice(0, 100)) {
      const c = itemCounts(db, it);
      const h = it.history.phase === "done" ? "完成" : it.history.cursor ? `到 ${it.history.cursor}` : it.history.phase;
      lines.push(`| ${it.title.replace(/\|/g, "/").slice(0, 40)} | ${n(c.total)} | ${n(c.deleted)} | ${h} |`);
    }
    lines.push("", "</details>", "");
  }
  if (st.status === "monitoring")
    lines.push(
      `实时监听由 \`弹幕实时监听\` 工作流接手, 下次大约 ${Math.round((Math.min(...st.items.map((i) => i.nextRoundAt ?? Infinity)) - Date.now() / 1000) / 60)} 分钟后.`,
      `要停止: 再运行一次 **弹幕抓取**, 请求一栏填 \`stop:${st.id}\`.`,
      "",
      "> 长期监听建议用 Docker 本地版: GitHub 每个运行最长 6 小时, 监听靠接力维持, 长时间运行不如本地稳定.",
    );
  if (opts.runUrl) lines.push("", `[运行详情](${opts.runUrl})`);
  return lines.join("\n");
}
