import { decodeStatus, type Status } from "@bdc/core";

/** 浏览器直接调 GitHub REST (支持 CORS). 用 ETag 条件请求: 304 不计入未登录 60 次/小时的额度. */
const etags = new Map<string, { etag: string; data: unknown }>();
export const PAT_KEY = "bdc-gh-pat";

export async function ghGet<T>(path: string): Promise<{ data: T; changed: boolean; remaining?: number }> {
  const h: Record<string, string> = { Accept: "application/vnd.github+json" };
  const pat = localStorage.getItem(PAT_KEY);
  if (pat) h.Authorization = `Bearer ${pat}`;
  const cached = etags.get(path);
  if (cached) h["If-None-Match"] = cached.etag;
  const r = await fetch(`https://api.github.com${path}`, { headers: h, cache: "no-store" });
  const remaining = Number(r.headers.get("x-ratelimit-remaining") ?? NaN);
  if (r.status === 304 && cached) return { data: cached.data as T, changed: false, remaining };
  if (!r.ok)
    throw new Error(
      r.status === 403 ? "GitHub 接口额度用完了, 稍后自动恢复 (可在设置里填 Token 提高额度)" : `GitHub ${r.status}`,
    );
  const data = (await r.json()) as T;
  const etag = r.headers.get("etag");
  if (etag) etags.set(path, { etag, data });
  return { data, changed: true, remaining };
}

export interface GhIssue {
  number: number;
  title: string;
  state: string;
  html_url: string;
  body: string;
  labels: { name: string }[];
  created_at: string;
  user: { login: string };
}
export interface GhComment {
  id: number;
  body: string;
  user: { login: string; type: string };
  created_at: string;
  updated_at: string;
}

export async function findIssueByRequest(repo: string, requestId: string): Promise<GhIssue | null> {
  const { data } = await ghGet<GhIssue[]>(
    `/repos/${repo}/issues?labels=bdc&state=all&sort=created&direction=desc&per_page=50`,
  );
  return data.find((i) => i.body?.includes(requestId)) ?? null;
}

export async function issueStatus(
  repo: string,
  n: number,
): Promise<{ issue: GhIssue; status: Status | null; comments: GhComment[]; remaining?: number }> {
  const [i, c] = await Promise.all([
    ghGet<GhIssue>(`/repos/${repo}/issues/${n}`),
    ghGet<GhComment[]>(`/repos/${repo}/issues/${n}/comments?per_page=100`),
  ]);
  let status: Status | null = null;
  for (const cm of c.data) {
    const s = decodeStatus(cm.body);
    if (s) status = s;
  }
  return { issue: i.data, status, comments: c.data, remaining: c.remaining };
}
