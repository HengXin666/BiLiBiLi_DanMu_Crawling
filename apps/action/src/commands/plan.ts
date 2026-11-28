import { setOutput } from "../gh.ts";
import { gh } from "../shared/state.ts";

export async function plan() {
  const list = await gh.monitorIssues();
  const matrix = [];
  for (const i of list.slice(0, 200)) {
    const run = await gh.latestArtifactRun(`bdc-state-${i.number}`).catch(() => null);
    if (run) matrix.push({ issue: i.number, run: String(run) });
  }
  setOutput("matrix", JSON.stringify({ include: matrix }));
  setOutput("count", String(matrix.length));
}

/** 定时监听: 一个 Issue 在本次运行里 "听" 若干分钟 */
