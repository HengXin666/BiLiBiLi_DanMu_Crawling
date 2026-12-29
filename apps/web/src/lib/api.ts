/** 本地版 (Docker / 自部署) 后端接口 */
export const TOKEN_KEY = "bdc-token";
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly kind?: string,
    readonly needToken?: boolean,
  ) {
    super(message);
  }
}

export function headers(): Record<string, string> {
  const t = localStorage.getItem(TOKEN_KEY);
  return t ? { Authorization: `Bearer ${t}` } : {};
}

export async function api<T = any>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const r = await fetch(`/api${path}`, {
    method: init.method ?? (init.body !== undefined ? "POST" : "GET"),
    headers: { ...headers(), ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}) },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  const j = await r.json().catch(() => ({ ok: false, error: `HTTP ${r.status}` }));
  if (!r.ok || j?.ok === false) throw new ApiError(j?.error ?? `HTTP ${r.status}`, r.status, j?.kind, j?.needToken);
  return j as T;
}

export type ExportFormat = "xml" | "json" | "csv" | "binpb";

export const exportUrl = (taskId: string, format: ExportFormat, extra = "") => {
  const t = localStorage.getItem(TOKEN_KEY);
  return `/api/tasks/${taskId}/export?format=${format}${format === "binpb" ? "" : extra}${t ? `&token=${encodeURIComponent(t)}` : ""}`;
};

export const eventsUrl = () => {
  const t = localStorage.getItem(TOKEN_KEY);
  return `/api/events${t ? `?token=${encodeURIComponent(t)}` : ""}`;
};
