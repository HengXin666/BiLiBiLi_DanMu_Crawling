/**
 * TV 端扫码登录与授权续期 (思路来自 HX-Workflows/bilibili-api):
 * TV 登录同时给 Web Cookie 和 OAuth 的 access_token / refresh_token,
 * Cookie 失效或快到期时用 refresh_token 换一套新的, 不用重新扫码.
 */
import { md5 } from "./md5.ts";
import { BiliError } from "./errors.ts";
import { UA, type FetchLike } from "./client.ts";

const APP_KEY = "4409e2ce8ffd12b8";
const APP_SEC = "59b43e04ad6965f34319062b478f83dd";
const PASSPORT = "https://passport.bilibili.com";

export interface TvToken {
  accessToken: string;
  refreshToken: string;
  /** access_token 到期时间 (unix 秒) */
  expiresAt: number;
  mid?: number;
}

export function tvSign(params: Record<string, string | number>): URLSearchParams {
  const p: Record<string, string> = { ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])) };
  p.appkey = APP_KEY;
  p.ts = String(Math.floor(Date.now() / 1000));
  const q = Object.keys(p)
    .sort()
    .map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(p[k])}`)
    .join("&");
  return new URLSearchParams(`${q}&sign=${md5(q + APP_SEC)}`);
}

async function post(f: FetchLike, path: string, params: Record<string, string | number>): Promise<any> {
  const r = await f(`${PASSPORT}${path}`, {
    method: "POST",
    headers: { "User-Agent": UA, "Content-Type": "application/x-www-form-urlencoded" },
    body: tvSign(params).toString(),
  });
  return r.json();
}

/** 兼容两种返回: 顶层 access_token, 或嵌套 token_info; Cookie 在 cookie_info.cookies 里 */
function parse(d: any): { token: TvToken; cookie: string } {
  const ti = d.token_info ?? d;
  const exp = Number(ti.expires_in ?? 0);
  const now = Math.floor(Date.now() / 1000);
  const cookies: { name: string; value: string }[] = d.cookie_info?.cookies ?? [];
  return {
    token: {
      accessToken: ti.access_token,
      refreshToken: ti.refresh_token,
      expiresAt: exp > 1e9 ? exp : now + exp,
      mid: ti.mid ?? d.mid,
    },
    cookie: cookies.map((c) => `${c.name}=${c.value}`).join("; "),
  };
}

export async function tvQrGenerate(f: FetchLike): Promise<{ url: string; key: string }> {
  const j = await post(f, "/x/passport-tv-login/qrcode/auth_code", { local_id: 0 });
  if (j.code !== 0) throw new BiliError("api", `TV 二维码获取失败: ${j.message}`, j.code);
  return { url: j.data.url, key: j.data.auth_code };
}

export async function tvQrPoll(
  f: FetchLike,
  authCode: string,
): Promise<{ status: "waiting" | "scanned" | "expired" | "ok"; cookie?: string; token?: TvToken; message: string }> {
  const j = await post(f, "/x/passport-tv-login/qrcode/poll", { auth_code: authCode, local_id: 0 });
  switch (j.code) {
    case 0: {
      const { token, cookie } = parse(j.data);
      return { status: "ok", cookie, token, message: "登录成功" };
    }
    case 86039:
      return { status: "waiting", message: "等待扫码" };
    case 86090:
      return { status: "scanned", message: "已扫码, 请在手机上确认" };
    case 86038:
      return { status: "expired", message: "二维码已失效" };
    default:
      throw new BiliError("api", `扫码登录失败: ${j.message}`, j.code);
  }
}

/** 用 refresh_token 续期, 同时拿到新的 Cookie */
export async function tvRefresh(f: FetchLike, t: TvToken): Promise<{ token: TvToken; cookie: string }> {
  const j = await post(f, "/x/passport-login/oauth2/refresh_token", {
    access_token: t.accessToken,
    refresh_token: t.refreshToken,
  });
  if (j.code !== 0) throw new BiliError("auth", `授权续期失败: ${j.message}`, j.code);
  const r = parse(j.data);
  r.token.mid ??= t.mid;
  return r;
}

/** 剩余不足 days 天就该续期 */
export const tvNeedsRenew = (t: TvToken | undefined, days = 30) =>
  !!t && t.expiresAt - Date.now() / 1000 < days * 86400;
