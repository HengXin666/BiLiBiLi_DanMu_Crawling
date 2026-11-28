export type BiliErrorKind = "auth" | "rate" | "notfound" | "forbidden" | "network" | "api" | "aborted";

export class BiliError extends Error {
  constructor(
    readonly kind: BiliErrorKind,
    message: string,
    readonly code?: number,
  ) {
    super(message);
    this.name = "BiliError";
  }
  /** 值得换个账号/稍后重试 */
  get retryable() {
    return this.kind === "rate" || this.kind === "network";
  }
}

export const KIND_LABEL: Record<BiliErrorKind, string> = {
  auth: "登录失效",
  rate: "触发风控 (请求过快)",
  notfound: "视频不存在",
  forbidden: "无权限",
  network: "网络错误",
  api: "接口错误",
  aborted: "已取消",
};

/** 把 B 站 JSON 错误码归类 */
export function classifyCode(code: number, message: string): BiliError {
  if (code === -101 || code === -111 || code === -2) return new BiliError("auth", `${message} (${code})`, code);
  if (code === -412 || code === -352 || code === -509 || code === -799)
    return new BiliError("rate", `${message} (${code})`, code);
  if (code === -404 || code === 62002 || code === 62004 || code === -400)
    return new BiliError("notfound", `${message} (${code})`, code);
  if (code === -403 || code === 87008) return new BiliError("forbidden", `${message} (${code})`, code);
  return new BiliError("api", `${message} (${code})`, code);
}

export function toBiliError(e: unknown): BiliError {
  if (e instanceof BiliError) return e;
  if (e instanceof Error && e.name === "AbortError") return new BiliError("aborted", "已取消");
  return new BiliError("network", e instanceof Error ? e.message : String(e));
}
