import { inputs, setOutput } from "../gh.ts";
import { gh, runId } from "../shared/state.ts";

/** 决定这次运行的任务 id 和命令, 找到上一次的 state artifact */
export async function prepare(): Promise<{ id: string; command: string; stateRun: number | null }> {
  const inp = inputs();
  const raw = (inp.request ?? "").trim();
  let id = (inp.resume ?? "").trim();
  let command = id ? "resume" : "run";
  const stop = raw.match(/^stop:\s*([\w-]+)$/i);
  if (stop) ((id = stop[1]), (command = "stop"));
  if (!id) id = `j${runId || Date.now().toString(36)}`;
  const stateRun = command === "run" ? null : await gh.latestArtifactRun(`bdc-state-${id}`);
  setOutput("id", id);
  setOutput("command", command);
  setOutput("state_run_id", stateRun ? String(stateRun) : "");
  return { id, command, stateRun };
}
