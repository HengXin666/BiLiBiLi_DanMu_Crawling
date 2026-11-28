import { join } from "node:path";
import { OUT_DIR, gh } from "../shared/state.ts";
import { run } from "./run.ts";
import { finalize } from "./finalize.ts";

export async function demo() {
  process.env.BDC_LOCAL = "1";
  const links = process.argv.slice(3).join(" ") || "https://www.bilibili.com/video/BV1xx411c7mD";
  const n = Number(process.env.BDC_ISSUE ?? 1);
  process.env.BDC_ISSUE = String(n);
  const mode = process.env.BDC_DEMO_MODE ?? "monitor";
  const body = `### 视频链接\n\n${links}\n\n### 模式\n\n${({ history: "历史全量", monitor: "仅实时监听", "history+monitor": "历史 + 实时监听" } as any)[mode]}\n\n### 登录方式\n\n${mode === "monitor" ? "不登录 (只能抓实时弹幕池)" : "扫码登录 (推荐)"}\n\n### 通知\n\n完成和出错时\n\n### 时间范围 (可选)\n\n_No response_\n\n### 请求编号\n\ndemo${n}`;
  gh.createLocalIssue({
    number: n,
    title: `[弹幕] demo`,
    body,
    state: "open",
    user: { login: "you" },
    labels: [{ name: "bdc" }],
  });
  await run();
  process.env.ARTIFACT_URL = `file://${join(process.cwd(), OUT_DIR)}`;
  await finalize();
  console.log(`\n演示完成. 结果在 ${OUT_DIR}, 模拟的 Issue 时间线在 .bdc/local-github/timeline.md`);
}
