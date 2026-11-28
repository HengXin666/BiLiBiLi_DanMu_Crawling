/**
 * 工作流版协议: 用户在自己 Fork 的仓库里手动运行 (workflow_dispatch), 不用 Issue.
 * 前端只负责生成 "请求码", runner 把每个任务的状态写到 bdc-state 分支的 jobs.json, 前端读它展示进度.
 */

export type Mode = "history" | "history+monitor" | "monitor";

export const MODE_TEXT: Record<Mode, string> = {
  "history+monitor": "历史 + 实时监听",
  history: "只爬历史",
  monitor: "只实时监听",
};

export interface WorkflowRequest {
  v: 1;
  links: string;
  mode: Mode;
  /** 北京时间日期 YYYY-MM-DD */
  range?: [string, string];
  /** 完成后在自己仓库开一个 Issue 提醒 */
  notify?: boolean;
  title?: string;
}

const PREFIX = "bdc1:";

function b64url(s: string): string {
  const bytes = new TextEncoder().encode(s);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function unb64url(s: string): string {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

export function encodeRequest(r: WorkflowRequest): string {
  return PREFIX + b64url(JSON.stringify(r));
}

/** 解析 Run workflow 表单里的内容: 请求码, 或直接贴的链接 (此时用表单里的其他选项) */
export function decodeRequest(
  text: string,
  fallback: { mode?: string; range?: string; notify?: boolean } = {},
): WorkflowRequest {
  const t = text.trim();
  if (t.startsWith(PREFIX)) {
    const r = JSON.parse(unb64url(t.slice(PREFIX.length))) as WorkflowRequest;
    if (r.v !== 1 || !r.links) throw new Error("请求码无效");
    return r;
  }
  const mode = (
    ["history", "history+monitor", "monitor"].includes(fallback.mode ?? "") ? fallback.mode : "history"
  ) as Mode;
  const m = fallback.range?.match(/(\d{4}-\d{2}-\d{2})\s*[~至到-]+\s*(\d{4}-\d{2}-\d{2})/);
  return { v: 1, links: t, mode, range: m ? [m[1], m[2]] : undefined, notify: !!fallback.notify };
}

export type JobStatus = "running" | "login" | "continuing" | "monitoring" | "done" | "failed" | "stopped";

export const JOB_STATUS_TEXT: Record<JobStatus, string> = {
  running: "爬取中",
  login: "等待扫码",
  continuing: "接力续跑",
  monitoring: "实时监听中",
  done: "已完成",
  failed: "失败",
  stopped: "已停止",
};

/** bdc-state 分支 jobs.json 里的一项 */
export interface JobEntry {
  id: string;
  title: string;
  mode: Mode;
  status: JobStatus;
  message?: string;
  /** 最近一次上传 state artifact 的 run id */
  stateRun?: number;
  /** 最近一次运行 */
  lastRun?: number;
  /** 下一轮监听时间 (unix 秒) */
  nextAt?: number;
  /** 等待扫码时的二维码内容 (前端直接画出来) */
  qr?: string;
  qrExpiresAt?: number;
  items: number;
  danmaku: number;
  deleted: number;
  createdAt: number;
  updatedAt: number;
}

export interface JobsFile {
  v: 1;
  jobs: Record<string, JobEntry>;
}

export const STATE_BRANCH = "bdc-state";
export const JOBS_FILE = "jobs.json";

/** Fork 后这些地址就是用户自己的 */
export const forkUrls = (repo: string) => ({
  repo: `https://github.com/${repo}`,
  run: `https://github.com/${repo}/actions/workflows/bdc-crawl.yml`,
  actions: `https://github.com/${repo}/actions`,
  secrets: `https://github.com/${repo}/settings/secrets/actions/new`,
  enable: `https://github.com/${repo}/actions`,
});
