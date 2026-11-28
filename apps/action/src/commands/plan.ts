import { setOutput } from "../gh.ts";
import { readJobs } from "../shared/state.ts";

/** 定时监听: 挑出 10 分钟内到期的监听任务 (最多 20 个, 先到期的先跑) */
export async function plan() {
  const { file } = await readJobs();
  const now = Date.now() / 1000;
  const due = Object.values(file.jobs)
    .filter((j) => j.status === "monitoring" && j.stateRun && (j.nextAt ?? 0) <= now + 600)
    .sort((a, b) => (a.nextAt ?? 0) - (b.nextAt ?? 0))
    .slice(0, 20)
    .map((j) => ({ id: j.id, run: j.stateRun }));
  setOutput("matrix", JSON.stringify({ include: due }));
  setOutput("count", String(due.length));
  console.log(`到期的监听任务: ${due.length}`);
}
