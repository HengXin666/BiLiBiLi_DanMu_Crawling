import { finalize } from "./finalize.ts";
import { prepare } from "./prepare.ts";
import { run } from "./run.ts";

/** 本机演示: BDC_LOCAL=1, 用本地目录模拟 GitHub, 跑一次 prepare → run → finalize */
export async function demo() {
  process.env.BDC_LOCAL = "1";
  const request = process.argv.slice(3).join("\n") || "https://www.bilibili.com/video/BV1GJ411x7h7";
  process.env.BDC_INPUTS = JSON.stringify({ request, mode: process.env.BDC_DEMO_MODE ?? "history", notify: "true" });
  const { id, command } = await prepare();
  process.env.BDC_JOB_ID = id;
  process.env.BDC_COMMAND = command;
  await run();
  await finalize();
  console.log("\n演示完成: 结果在 .bdc/out, 任务列表在 .bdc/local-github/bdc-state/jobs.json");
}
