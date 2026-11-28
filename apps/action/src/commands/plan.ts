import { setOutput } from "../gh.ts";
import { gh, readJobs } from "../shared/state.ts";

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
  setOutput("active", String(Object.values(file.jobs).filter((j) => j.status === "monitoring").length));
  console.log(`到期的监听任务: ${due.length}`);
}

/** 接力: 等到最早的到期时间 (最多 5 小时) 后再派发一次监听; 没有监听任务就结束 */
export async function chain() {
  const maxWait = Number(process.env.BDC_CHAIN_MAX_MIN ?? 300) * 60;
  const { file } = await readJobs();
  const active = Object.values(file.jobs).filter((j) => j.status === "monitoring");
  if (!active.length) return console.log("没有监听中的任务, 接力结束");
  const next = Math.min(...active.map((j) => j.nextAt ?? 0));
  const wait = Math.max(0, Math.min(maxWait, next - Date.now() / 1000 - 60));
  console.log(`${active.length} 个监听任务, ${Math.round(wait / 60)} 分钟后派发下一轮`);
  if (!gh.local) await new Promise((r) => setTimeout(r, wait * 1000));
  await gh.dispatch("bdc-monitor.yml", process.env.GITHUB_REF_NAME ?? "main", {});
}
