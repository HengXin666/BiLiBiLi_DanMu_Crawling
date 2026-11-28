import { setOutput } from "../gh.ts";
import { gh, event, issueNumber } from "../shared/state.ts";

export async function prepare() {
  const ev = event();
  const n = issueNumber();
  setOutput("issue", String(n));
  // 评论触发: 只响应 issue 作者或仓库成员的命令
  if (process.env.GITHUB_EVENT_NAME === "issue_comment") {
    const body: string = ev.comment?.body ?? "";
    const assoc: string = ev.comment?.author_association ?? "";
    const isAuthor = ev.comment?.user?.login === ev.issue?.user?.login;
    const cmd = body.trim().match(/^\/(retry|stop|status|export)\b/)?.[1];
    if (
      !cmd ||
      ev.comment?.user?.type === "Bot" ||
      !(isAuthor || ["OWNER", "MEMBER", "COLLABORATOR"].includes(assoc))
    ) {
      setOutput("proceed", "false");
      return;
    }
    setOutput("command", cmd);
  }
  if (
    process.env.GITHUB_EVENT_NAME === "issues" &&
    !(ev.issue?.title ?? "").startsWith("[弹幕]") &&
    !ev.issue?.labels?.some((l: any) => l.name === "bdc")
  ) {
    setOutput("proceed", "false");
    return;
  }
  const run = await gh.latestArtifactRun(`bdc-state-${n}`).catch(() => null);
  setOutput("state_run_id", run ? String(run) : "");
  setOutput("proceed", "true");
}
