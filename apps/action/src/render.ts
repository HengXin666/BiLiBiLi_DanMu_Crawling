import { encodeStatus, type Status, MODE_TEXT } from "@bdc/core";

const bar = (r: number, w = 16) => {
  const n = Math.round(Math.max(0, Math.min(1, r)) * w);
  return "█".repeat(n) + "░".repeat(w - n);
};
const num = (n: number) => n.toLocaleString("zh-CN");
const PH: Record<string, string> = {
  queued: "⏳ 排队中",
  login: "📱 等待扫码登录",
  resolving: "🔎 解析链接",
  crawling: "⛏️ 爬取中",
  packing: "📦 打包结果",
  done: "✅ 完成",
  monitoring: "📡 实时监听中",
  failed: "❌ 失败",
  stopped: "⏹️ 已停止",
  continuing: "🔁 接力中 (单次运行时长到上限, 已自动续跑)",
};
const ITEM_PH: Record<string, string> = {
  idle: "等待",
  bas: "BAS",
  history: "历史",
  done: "✅",
  paused: "⏸",
  error: "❌",
};

export function renderStatus(s: Status, qrText?: string, author?: string): string {
  const L: string[] = [];
  L.push(`## ${PH[s.phase] ?? s.phase}`);
  L.push("");
  L.push(`> ${s.message}`);
  L.push("");
  if (s.phase === "login" && s.qr) {
    L.push(
      `**${author ? `@${author} ` : ""}请用 B 站 App 扫码登录** (约 ${Math.max(0, Math.round((s.qr.expiresAt - Date.now()) / 1000))} 秒内有效). 推荐在弹幕守护前端页面上扫码, 那里显示的二维码更清晰.`,
    );
    L.push("");
    if (qrText) {
      L.push("```text");
      L.push(qrText.trimEnd());
      L.push("```");
    }
    L.push("");
    L.push(
      `凭证只在本次 Actions 运行内存中使用${process.env.BDC_STATE_KEY ? ", 续跑时以加密形式保存" : ""}, 日志中已打码, 不会写进 Issue.`,
    );
    L.push("");
  }
  L.push(`| 模式 | 弹幕 | 神弹幕 | B站已删除 (已保存) |`);
  L.push(`|---|---:|---:|---:|`);
  L.push(
    `| ${MODE_TEXT[s.mode]} | **${num(s.totals.danmaku)}** | ${num(s.totals.advanced)} | ${num(s.totals.deleted)} |`,
  );
  L.push("");
  if (s.items.length) {
    L.push(`<details${s.items.length <= 12 ? " open" : ""}><summary>分P明细 (${s.items.length})</summary>`);
    L.push("");
    L.push(`| # | 标题 | 状态 | 进度 | 弹幕 | B站显示 |`);
    L.push(`|---|---|---|---|---:|---:|`);
    s.items.slice(0, 200).forEach((it, i) => {
      L.push(
        `| ${i + 1} | ${it.title.replace(/\|/g, "/").slice(0, 40)} | ${ITEM_PH[it.phase] ?? it.phase}${it.error ? ` ${it.error.slice(0, 30)}` : ""} | \`${bar(it.ratio, 10)}\` ${it.cursor ? `→${it.cursor}` : ""} | ${num(it.total)} | ${it.biliCount ? num(it.biliCount) : "—"} |`,
      );
    });
    L.push("");
    L.push(`</details>`);
    L.push("");
  }
  if (s.resultUrl)
    L.push(
      `### 📥 [下载弹幕 (XML + JSON)](${s.resultUrl})${s.resultAt ? ` · 生成于 ${new Date(s.resultAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })}` : ""}\n`,
    );
  if (s.monitor && s.phase === "monitoring")
    L.push(
      `📡 已监听 ${s.monitor.rounds} 轮, 上次 ${s.monitor.lastRoundAt ? new Date(s.monitor.lastRoundAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" }) : "—"}. 评论 \`/stop\` 停止, \`/export\` 立即导出最新弹幕.\n`,
    );
  if (s.error) L.push(`> [!CAUTION]\n> ${s.error}\n>\n> 评论 \`/retry\` 重试.\n`);
  L.push(
    `<sub>${s.runUrl ? `[运行日志](${s.runUrl}) · ` : ""}更新于 ${new Date(s.updatedAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })} · 可用命令: \`/status\` \`/retry\` \`/stop\` \`/export\`</sub>`,
  );
  L.push("");
  L.push(encodeStatus(s));
  return L.join("\n");
}

export function renderSummary(s: Status, author: string): string {
  const head =
    s.phase !== "monitoring"
      ? "你的弹幕抓取已完成 🎉"
      : s.mode === "monitor"
        ? "实时监听已开始 📡 第一轮已经存好"
        : "历史弹幕已完成 🎉 现在进入实时监听";
  const L = [`@${author} ${head}`, ""];
  L.push(`共 **${num(s.totals.danmaku)}** 条弹幕 (神弹幕 ${num(s.totals.advanced)}), ${s.items.length} 个分P.`);
  if (s.resultUrl) L.push("", `📥 **[点这里下载](${s.resultUrl})** (需登录 GitHub, 保留 30 天)`);
  if (s.phase === "monitoring")
    L.push("", "实时监听会持续进行: 每次发现 B 站删除弹幕, 我们都已经提前存好了. 评论 `/stop` 可停止.");
  return L.join("\n");
}
