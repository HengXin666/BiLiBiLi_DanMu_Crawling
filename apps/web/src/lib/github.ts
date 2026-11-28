/** 浏览器直接调 GitHub REST (不需要令牌). ETag 条件请求: 304 不计入未登录 60 次/小时的额度. */
const etags = new Map<string, { etag: string; data: unknown }>();

export async function ghGet<T>(path: string): Promise<{ data: T | null; changed: boolean }> {
  const h: Record<string, string> = { Accept: "application/vnd.github+json" };
  const cached = etags.get(path);
  if (cached) h["If-None-Match"] = cached.etag;
  const r = await fetch(`https://api.github.com${path}`, { headers: h, cache: "no-store" });
  if (r.status === 304 && cached) return { data: cached.data as T, changed: false };
  if (r.status === 404) return { data: null, changed: true };
  if (!r.ok) throw new Error(r.status === 403 ? "GitHub 接口额度暂时用完了, 一小时内自动恢复" : `GitHub ${r.status}`);
  const data = (await r.json()) as T;
  const etag = r.headers.get("etag");
  if (etag) etags.set(path, { etag, data });
  return { data, changed: true };
}

export interface GhRun {
  id: number;
  run_number: number;
  status: string;
  conclusion: string | null;
  html_url: string;
  created_at: string;
  updated_at: string;
  display_title: string;
  event: string;
}

/** 解码 contents API 的 base64 (UTF-8) */
export const decodeContent = (b64: string) =>
  new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\n/g, "")), (c) => c.charCodeAt(0)));

const REPO_KEY = "bdc-fork-repo";
export const savedRepo = () => localStorage.getItem(REPO_KEY) ?? "";
export const saveRepo = (r: string) =>
  localStorage.setItem(
    REPO_KEY,
    r
      .trim()
      .replace(/^https:\/\/github\.com\//, "")
      .replace(/\/$/, ""),
  );
export const isRepo = (r: string) => /^[\w.-]+\/[\w.-]+$/.test(r.trim());
