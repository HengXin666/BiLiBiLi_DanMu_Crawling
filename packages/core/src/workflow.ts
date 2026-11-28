/** Issue 工作流的协议: 前端 / Actions 共用. 前端只依赖这个文件里的纯函数. */

export const STATUS_MARK = "bdc:status";
export const REQ_MARK = "bdc-req";

export type Mode = "history" | "history+monitor" | "monitor";
export type Login = "qr" | "none";
export type Notify = "done" | "digest" | "deleted" | "quiet";

export interface WorkflowRequest {
  links: string;
  mode: Mode;
  login: Login;
  notify: Notify;
  range?: [string, string] | null;
  requestId?: string;
}

export const MODE_TEXT: Record<Mode, string> = {
  history: "历史全量",
  "history+monitor": "历史 + 实时监听",
  monitor: "仅实时监听",
};
export const LOGIN_TEXT: Record<Login, string> = { qr: "扫码登录 (推荐)", none: "不登录 (只能抓实时弹幕池)" };
export const NOTIFY_TEXT: Record<Notify, string> = {
  done: "完成和出错时",
  deleted: "检测到弹幕被删除时立即通知",
  digest: "每日摘要",
  quiet: "只在完成时",
};

const rev =
  <T extends string>(m: Record<T, string>) =>
  (s: string) =>
    (Object.entries(m) as [T, string][]).find(([, v]) => s.trim().startsWith(v.slice(0, 4)))?.[0];

/** 解析 Issue Form 生成的 markdown */
export function parseIssueBody(body: string): WorkflowRequest {
  const sec: Record<string, string> = {};
  const parts = body.split(/^###\s+/m).slice(1);
  for (const p of parts) {
    const nl = p.indexOf("\n");
    const k = p.slice(0, nl).trim();
    const v = p.slice(nl + 1).trim();
    sec[k] = v === "_No response_" ? "" : v;
  }
  const get = (prefix: string) => Object.entries(sec).find(([k]) => k.startsWith(prefix))?.[1] ?? "";
  const range = get("时间范围").match(/(\d{4}-\d{2}-\d{2})\s*[~～至-]+\s*(\d{4}-\d{2}-\d{2})/);
  return {
    links: get("视频链接").replace(/```\w*/g, ""),
    mode: rev(MODE_TEXT)(get("模式")) ?? "history",
    login: rev(LOGIN_TEXT)(get("登录")) ?? "qr",
    notify: rev(NOTIFY_TEXT)(get("通知")) ?? "done",
    range: range ? [range[1], range[2]] : null,
    requestId: get("请求编号").match(/[a-z0-9]{6,}/i)?.[0],
  };
}

/** 前端: 生成预填好的 "新建 Issue" 链接 */
export function newIssueUrl(repo: string, r: WorkflowRequest): string {
  const first = r.links.split(/\s+/).find(Boolean) ?? "";
  const short = first.match(/BV\w{10}|ep\d+|ss\d+|md\d+|fid=\d+|sid=\d+|lists\/\d+|cid=\d+/)?.[0] ?? "视频";
  const q = new URLSearchParams({
    template: "bdc-crawl.yml",
    title: `[弹幕] ${short}${r.links.split(/\s+/).filter(Boolean).length > 1 ? " 等" : ""} · ${MODE_TEXT[r.mode]}`,
    links: r.links,
    mode: MODE_TEXT[r.mode],
    login: LOGIN_TEXT[r.login],
    notify: NOTIFY_TEXT[r.notify],
    range: r.range ? `${r.range[0]} ~ ${r.range[1]}` : "",
    request: r.requestId ?? "",
  });
  return `https://github.com/${repo}/issues/new?${q}`;
}

export type Phase =
  | "queued"
  | "login"
  | "resolving"
  | "crawling"
  | "packing"
  | "done"
  | "monitoring"
  | "failed"
  | "stopped"
  | "continuing";

export interface ItemStatus {
  cid: number;
  title: string;
  total: number;
  advanced: number;
  deleted: number;
  biliCount?: number;
  phase: string;
  cursor?: string | null;
  ratio: number;
  requests?: number;
  error?: string;
}

export interface Status {
  v: 1;
  phase: Phase;
  message: string;
  requestId?: string;
  mode: Mode;
  startedAt: number;
  updatedAt: number;
  qr?: { url: string; expiresAt: number; scanned?: boolean } | null;
  items: ItemStatus[];
  totals: { danmaku: number; advanced: number; deleted: number };
  runUrl?: string;
  resultUrl?: string;
  resultAt?: number;
  monitor?: { rounds: number; lastRoundAt?: number; nextRunAt?: number };
  error?: string;
  account?: string;
}

export function encodeStatus(s: Status): string {
  return `<!-- ${STATUS_MARK} ${JSON.stringify(s).replace(/--/g, "\\u002d\\u002d")} -->`;
}
export function decodeStatus(body: string): Status | null {
  const m = body.match(new RegExp(`<!-- ${STATUS_MARK} (\\{.*?\\}) -->`, "s"));
  if (!m) return null;
  try {
    return JSON.parse(m[1]);
  } catch {
    return null;
  }
}
