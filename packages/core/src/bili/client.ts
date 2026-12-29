import { BiliError, classifyCode, toBiliError } from "./errors.ts";
import { cookieHeader, CookiePool, type Lease, type AuthMode } from "./pool.ts";
import {
  CREATOR_PAGE_SIZE,
  creatorFailure,
  creatorPage,
  creatorPages,
  parseCreatorJson,
  type CreatorProbe,
  type CreatorScope,
} from "./creator.ts";
import { decodeSegReply, decodeWebView, type WebViewReply } from "./proto.ts";
import type { Danmaku } from "../types.ts";
import type { BiliBatch } from "../data/store.ts";
import { sleep } from "../time.ts";
import { mixinKey, signWbi } from "./wbi.ts";

export type FetchLike = (
  url: string,
  init: {
    headers: Record<string, string>;
    signal?: AbortSignal;
    redirect?: RequestRedirect;
    method?: string;
    body?: string;
  },
) => Promise<Response>;

/** 机房 IP (如 GitHub Actions) 用浏览器 UA 请求部分接口会被 412, 换成客户端 UA 通常可以 */
export const ALT_UA = "okhttp/4.9.3";
export const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export interface ClientOptions {
  pool: CookiePool;
  fetch?: FetchLike;
  /** 浏览器环境 (油猴) 不能设置 Cookie/UA/Referer 头, 交给浏览器 */
  browser?: boolean;
  timeoutMs?: number;
  onRequest?: (info: { url: string; ok: boolean; ms: number; account: string | null; error?: string }) => void;
  /** 解析类请求默认的账号 (例如解析私密收藏夹时指定自己的账号) */
  account?: string;
}

interface ReqOpts {
  needLogin?: boolean;
  auth?: AuthMode;
  account?: string;
  signal?: AbortSignal;
  retries?: number;
}

interface DanmakuResponse {
  records: Danmaku[];
  batch: BiliBatch;
}

export class BiliClient {
  readonly pool: CookiePool;
  private f: FetchLike;
  /** 原始 fetch (TV 登录 / 续期等不走凭证池的请求用) */
  get fetcher(): FetchLike {
    return this.f;
  }
  constructor(private opts: ClientOptions) {
    this.pool = opts.pool;
    this.f = opts.fetch ?? ((u, i) => fetch(u, i));
  }

  /** 当前优先的 UA; 遇到 412 时换另一个试一次, 成功就切换 */
  private ua = UA;
  private headers(lease: Lease, ua = this.ua): Record<string, string> {
    if (this.opts.browser) return {};
    const h: Record<string, string> = {
      "User-Agent": ua,
      Referer: "https://www.bilibili.com/",
      Origin: "https://www.bilibili.com",
      Accept: "*/*",
      "Cache-Control": "no-cache",
      Pragma: "no-cache",
    };
    if (lease.cookie) h.Cookie = lease.cookie;
    return h;
  }

  private async raw(url: string, o: ReqOpts, kind: "json" | "bin"): Promise<unknown> {
    const retries = o.retries ?? 4;
    let last: BiliError | null = null;
    for (let i = 0; i <= retries; i++) {
      const lease = await this.pool.acquire(
        o.auth ?? (o.needLogin ? "login" : "prefer"),
        o.signal,
        o.account ?? this.opts.account,
      );
      const t0 = Date.now();
      const ctl = new AbortController();
      const onAbort = () => ctl.abort();
      o.signal?.addEventListener("abort", onAbort, { once: true });
      const timer = setTimeout(() => ctl.abort(), this.opts.timeoutMs ?? 15000);
      try {
        let resp = await this.f(url, { headers: this.headers(lease), signal: ctl.signal });
        if (resp.status === 412 && !this.opts.browser) {
          const other = this.ua === UA ? ALT_UA : UA;
          const r2 = await this.f(url, { headers: this.headers(lease, other), signal: ctl.signal });
          if (r2.status !== 412) ((this.ua = other), (resp = r2));
        }
        if (resp.status === 412 || resp.status === 429)
          throw new BiliError("rate", `HTTP ${resp.status} 请求被风控拦截`, resp.status);
        if (resp.status === 404) throw new BiliError("notfound", "HTTP 404");
        // 分段没有内容时 CDN 偶尔回 304, 当作空包
        if (resp.status === 304 && kind === "bin") {
          lease.report("ok");
          this.opts.onRequest?.({ url, ok: true, ms: Date.now() - t0, account: lease.accountId });
          return new Uint8Array();
        }
        if (!resp.ok) throw new BiliError(resp.status >= 500 ? "network" : "api", `HTTP ${resp.status}`, resp.status);
        const buf = new Uint8Array(await resp.arrayBuffer());
        const ct = resp.headers.get("content-type") ?? "";
        const looksJson =
          ct.includes("json") ||
          (buf[0] === 0x7b /* { */ &&
            kind === "bin" &&
            buf.length < 4096 &&
            /"code"/.test(new TextDecoder().decode(buf.subarray(0, 200))));
        let out: unknown;
        if (kind === "json" || looksJson) {
          const j = JSON.parse(new TextDecoder().decode(buf));
          if (typeof j.code === "number" && j.code !== 0) throw classifyCode(j.code, j.message ?? "接口错误");
          if (kind === "bin") throw new BiliError("api", "期望 protobuf 却收到 JSON");
          out = j;
        } else out = buf;
        lease.report("ok");
        this.opts.onRequest?.({ url, ok: true, ms: Date.now() - t0, account: lease.accountId });
        return out;
      } catch (e) {
        let err = toBiliError(e);
        if (err.kind === "aborted" && !o.signal?.aborted) err = new BiliError("network", "请求超时");
        lease.report(err);
        this.opts.onRequest?.({ url, ok: false, ms: Date.now() - t0, account: lease.accountId, error: err.message });
        if (err.kind === "aborted") throw err;
        last = err;
        // 登录失效: 换下一个账号再试 (pool 已把当前账号标成 invalid)
        if (err.kind === "auth" && (o.needLogin || o.auth === "login") && !o.account && this.pool.validCount > 0)
          continue;
        if (!err.retryable) throw err;
        if (err.kind === "network") await sleep(1000 * (i + 1), o.signal);
      } finally {
        clearTimeout(timer);
        o.signal?.removeEventListener("abort", onAbort);
      }
    }
    throw last ?? new BiliError("network", "重试次数耗尽");
  }

  async json<T = any>(url: string, o: ReqOpts = {}): Promise<T> {
    const j: any = await this.raw(url, o, "json");
    return (j.data ?? j.result) as T;
  }
  /** 返回完整 JSON (有些接口数据在 result 字段) */
  async jsonFull<T = any>(url: string, o: ReqOpts = {}): Promise<T> {
    return (await this.raw(url, o, "json")) as T;
  }
  async bin(url: string, o: ReqOpts = {}): Promise<Uint8Array> {
    return (await this.raw(url, o, "bin")) as Uint8Array;
  }

  private wbiKey: { key: string; at: number } | null = null;
  /** WBI 签名的 GET (部分空间/搜索接口需要), key 每 6 小时刷新 */
  async jsonWbi<T = any>(base: string, params: Record<string, string | number>, o: ReqOpts = {}): Promise<T> {
    if (!this.wbiKey || Date.now() - this.wbiKey.at > 6 * 3600_000) {
      const j: any = await this.raw("https://api.bilibili.com/x/web-interface/nav", { ...o, retries: 2 }, "json").catch(
        (e) => {
          // 未登录时 nav 返回 -101 但 data 里仍有 wbi_img
          if (e instanceof BiliError && e.kind === "auth") return null;
          throw e;
        },
      );
      let img = j?.data?.wbi_img;
      if (!img) {
        const r = await this.f("https://api.bilibili.com/x/web-interface/nav", {
          headers: this.opts.browser ? {} : { "User-Agent": UA, Referer: "https://www.bilibili.com/" },
        });
        img = ((await r.json()) as any).data?.wbi_img;
      }
      const k = (u: string) => u.slice(u.lastIndexOf("/") + 1).split(".")[0];
      this.wbiKey = { key: mixinKey(k(img.img_url), k(img.sub_url)), at: Date.now() };
    }
    return this.json<T>(`${base}?${signWbi(params, this.wbiKey.key)}`, o);
  }

  /* ---------------- 弹幕 ---------------- */

  /** 历史弹幕: date 当天 24:00 (北京时间) 时刻的弹幕池快照, 需要登录 */
  async history(cid: number, date: string, signal?: AbortSignal): Promise<DanmakuResponse> {
    const buf = await this.bin(`https://api.bilibili.com/x/v2/dm/web/history/seg.so?type=1&oid=${cid}&date=${date}`, {
      needLogin: true,
      signal,
    });
    return { records: decodeSegReply(buf), batch: { channel: "history", date, bytes: buf, signal } };
  }

  /** 实时弹幕池: 第 index 个 6 分钟分段 (从 1 开始) */
  async segment(cid: number, index: number, signal?: AbortSignal, aid?: number): Promise<DanmakuResponse> {
    const pid = aid ? `&pid=${aid}` : "";
    const buf = await this.bin(
      `https://api.bilibili.com/x/v2/dm/web/seg.so?type=1&oid=${cid}${pid}&segment_index=${index}`,
      { signal },
    );
    return { records: decodeSegReply(buf), batch: { channel: "realtime", segment: index, bytes: buf, signal } };
  }

  async webView(cid: number, signal?: AbortSignal, aid?: number): Promise<WebViewReply> {
    const pid = aid ? `&pid=${aid}` : "";
    const buf = await this.bin(`https://api.bilibili.com/x/v2/dm/web/view?type=1&oid=${cid}${pid}`, { signal });
    return decodeWebView(buf);
  }

  /** BAS / 代码弹幕专包 (地址在 webView.specialDms, 是 bfs 静态文件) */
  async special(url: string, signal?: AbortSignal): Promise<DanmakuResponse> {
    const u = url.startsWith("//") ? `https:${url}` : url.replace(/^http:/, "https:");
    const bytes = await this.bin(u, { signal });
    return { records: decodeSegReply(bytes), batch: { channel: "bas", url: u, bytes, signal } };
  }

  async probeCreator(scope: CreatorScope, cookie: string, signal?: AbortSignal): Promise<CreatorProbe> {
    const fixedCookie = cookieHeader(cookie);
    if (!/(?:^|;\s*)SESSDATA=[^;\s]+/i.test(fixedCookie)) return { status: "unauthenticated" };
    const fetchPage = async (page: number) => {
      const params = new URLSearchParams({
        oid: String(scope.cid),
        type: "1",
        keyword: "",
        order: "ctime",
        sort: "desc",
        pn: String(page),
        ps: String(CREATOR_PAGE_SIZE),
        cp_filter: "false",
      });
      const url = `https://api.bilibili.com/x/v2/dm/search?${params}`;
      const timeout = AbortSignal.timeout(this.opts.timeoutMs ?? 15000);
      const response = await this.f(url, {
        headers: {
          "User-Agent": UA,
          Origin: "https://member.bilibili.com",
          Referer: "https://member.bilibili.com/",
          Cookie: fixedCookie,
        },
        redirect: "error",
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      if (response.status === 412 || response.status === 429) throw new BiliError("rate", "创作中心请求受限");
      if (response.status === 401) throw new BiliError("auth", "创作中心需要登录");
      const text = await response.text();
      let payload: { code?: unknown; data?: unknown } | null;
      try {
        payload = parseCreatorJson(text) as typeof payload;
      } catch {
        if (response.status === 403) throw new BiliError("forbidden", "创作中心拒绝访问");
        throw new BiliError("api", "创作中心响应不是有效 JSON");
      }
      const rawCode = payload?.code;
      const code = typeof rawCode === "string" && /^-?\d+$/.test(rawCode) ? Number(rawCode) : rawCode;
      if (typeof code === "number" && Number.isInteger(code) && code !== 0)
        throw classifyCode(code, "创作中心接口错误");
      if (response.status === 403) throw new BiliError("forbidden", "创作中心拒绝访问");
      if (!response.ok || code !== 0) throw new BiliError("api", "创作中心响应格式无效");
      return creatorPage(payload?.data, page);
    };
    try {
      const firstPage = await fetchPage(1);
      return firstPage.records.length
        ? { status: "authorized", firstPage, pages: () => creatorPages(firstPage, fetchPage) }
        : { status: "unconfirmed", firstPage };
    } catch (error) {
      if (signal?.aborted) signal.throwIfAborted();
      return { status: creatorFailure(error) };
    }
  }

  /* ---------------- 账号 ---------------- */

  /** 用指定 cookie 校验 (不走池) */
  async nav(
    cookie: string | null,
  ): Promise<{ isLogin: boolean; uname?: string; mid?: number; face?: string; vip?: boolean }> {
    const h: Record<string, string> = this.opts.browser
      ? {}
      : { "User-Agent": UA, Referer: "https://www.bilibili.com/" };
    if (cookie && !this.opts.browser) h.Cookie = cookie;
    const r = await this.f("https://api.bilibili.com/x/web-interface/nav", { headers: h });
    const j: any = await r.json();
    const d = j.data ?? {};
    return { isLogin: !!d.isLogin, uname: d.uname, mid: d.mid, face: d.face, vip: d.vipStatus === 1 };
  }

  async qrGenerate(): Promise<{ url: string; key: string }> {
    const r = await this.f("https://passport.bilibili.com/x/passport-login/web/qrcode/generate?source=main-fe-header", {
      headers: this.opts.browser ? {} : { "User-Agent": UA, Referer: "https://www.bilibili.com/" },
    });
    const j: any = await r.json();
    if (j.code !== 0) throw classifyCode(j.code, j.message);
    return { url: j.data.url, key: j.data.qrcode_key };
  }

  /**
   * 轮询扫码状态. 成功时从 Set-Cookie (Node) 或回跳 url 的 query 里拿到 SESSDATA 等.
   * code: 86101 未扫码, 86090 已扫码未确认, 86038 已失效, 0 成功
   */
  async qrPoll(
    key: string,
  ): Promise<{ status: "waiting" | "scanned" | "expired" | "ok"; cookie?: string; message: string }> {
    const r = await this.f(
      `https://passport.bilibili.com/x/passport-login/web/qrcode/poll?qrcode_key=${encodeURIComponent(key)}&source=main-fe-header`,
      {
        headers: this.opts.browser ? {} : { "User-Agent": UA, Referer: "https://www.bilibili.com/" },
      },
    );
    const j: any = await r.json();
    const d = j.data ?? {};
    switch (d.code) {
      case 86101:
        return { status: "waiting", message: "等待扫码" };
      case 86090:
        return { status: "scanned", message: "已扫码, 请在手机上确认" };
      case 86038:
        return { status: "expired", message: "二维码已失效" };
      case 0: {
        const parts: Record<string, string> = {};
        // 1) Set-Cookie (Node fetch 支持 getSetCookie)
        const sc: string[] = (r.headers as any).getSetCookie?.() ?? [];
        for (const line of sc) {
          const [kv] = line.split(";");
          const i = kv.indexOf("=");
          if (i > 0) parts[kv.slice(0, i).trim()] = kv.slice(i + 1).trim();
        }
        // 2) 回跳 url 的 query (浏览器拿不到 Set-Cookie 时)
        if (!parts.SESSDATA && d.url) {
          try {
            const q = new URL(d.url).searchParams;
            for (const k of ["SESSDATA", "bili_jct", "DedeUserID", "DedeUserID__ckMd5", "sid"]) {
              const v = q.get(k);
              if (v) parts[k] = encodeURIComponent(decodeURIComponent(v));
            }
          } catch {
            /* ignore */
          }
        }
        if (d.refresh_token) parts.__refresh_token = d.refresh_token;
        const keep = ["SESSDATA", "bili_jct", "DedeUserID", "DedeUserID__ckMd5", "sid"];
        const cookie = keep
          .filter((k) => parts[k])
          .map((k) => `${k}=${parts[k]}`)
          .join("; ");
        if (!parts.SESSDATA) return { status: "expired", message: "登录成功但没有拿到 SESSDATA" };
        return { status: "ok", cookie, message: "登录成功" };
      }
      default:
        return { status: "expired", message: d.message ?? j.message ?? "未知状态" };
    }
  }

  /** b23.tv 短链 -> 真实地址 */
  async expandShortLink(url: string): Promise<string> {
    const r = await this.f(url, { headers: { "User-Agent": UA }, redirect: "manual" });
    const loc = r.headers.get("location");
    if (loc) return loc;
    // 某些环境会自动跟随
    return r.url || url;
  }
}
