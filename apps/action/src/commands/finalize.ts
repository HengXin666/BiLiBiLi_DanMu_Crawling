import { decodeStatus } from "@bdc/core";
import { renderStatus, renderSummary } from "../render.ts";
import { gh, loadState, saveState, issueNumber } from "../shared/state.ts";

export async function finalize() {
  const n = issueNumber();
  const st = loadState();
  if (!st || !st.statusCommentId) return;
  const comments = await gh.comments(n);
  const c = comments.find((x) => x.id === st.statusCommentId);
  const s = c ? decodeStatus(c.body) : null;
  if (!s) return;
  const url = process.env.ARTIFACT_URL;
  if (url) {
    s.resultUrl = url;
    s.resultAt = Date.now();
  }
  const finished = process.env.RUN_FINISHED !== "false";
  if (!finished) {
    s.updatedAt = Date.now();
    await gh.editComment(st.statusCommentId, renderStatus(s, undefined, st.author));
    if (!gh.local)
      await gh.dispatch(process.env.BDC_WORKFLOW_FILE ?? "bdc-crawl.yml", process.env.GITHUB_REF_NAME ?? "main", {
        issue: String(n),
      });
    return;
  }
  if (s.phase === "packing") ((s.phase = "done"), (s.message = "全部完成"));
  s.updatedAt = Date.now();
  await gh.editComment(st.statusCommentId, renderStatus(s, undefined, st.author));
  if ((s.phase === "done" || s.phase === "monitoring") && !st.summarySent) {
    await gh.comment(n, renderSummary(s, st.author));
    st.summarySent = true;
    saveState(st);
    if (s.phase === "done") {
      await gh.setPhaseLabel(n, "bdc:done");
      await gh.updateIssue(n, { state: "closed", state_reason: "completed" });
    } else await gh.setPhaseLabel(n, "bdc:done");
  }
}

/** 定时监听: 列出需要处理的 Issue */
