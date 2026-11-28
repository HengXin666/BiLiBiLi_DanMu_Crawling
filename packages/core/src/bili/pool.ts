import { BiliError } from "./errors.ts";
import { sleep } from "../time.ts";

export interface Account {
  id: string;
  /** 完整 cookie 串, 或仅 SESSDATA 值 */
  cookie: string;
  uname?: string;
  mid?: number;
  face?: string;
  vip?: boolean;
  status: "ok" | "invalid" | "unknown";
  addedAt: number;
  lastCheckAt?: number;
  /** TV 登录得到的授权, 用来续期 Cookie */
  tv?: import("./tv.ts").TvToken;
}

export interface AccountRuntime {
  id: string;
  nextAt: number;
  cooldownUntil: number;
  strikes: number;
  requests: number;
  failures: number;
  lastError?: string;
}

export interface PoolOptions {
  /** 每个账号两次请求之间的随机间隔 [min, max] 秒 */
  interval: [number, number];
  /** 匿名通道的间隔 (实时弹幕等不需要登录的接口) */
  anonInterval?: [number, number];
  onAccountChange?: (acc: Account) => void;
}

export interface Lease {
  accountId: string | null;
  cookie: string | null;
  report(outcome: "ok" | BiliError): void;
}

export const ANON = "__anon__";
export type AuthMode = "login" | "prefer" | "anon";

export function cookieHeader(raw: string): string {
  raw = raw.trim();
  if (!raw.includes("=")) return `SESSDATA=${raw}`;
  return raw
    .split(/;\s*|\n/)
    .filter(Boolean)
    .join("; ");
}

export function maskCookie(raw: string): string {
  const m = cookieHeader(raw).match(/SESSDATA=([^;]+)/);
  const v = m ? m[1] : raw;
  return v.length <= 10 ? "****" : `${v.slice(0, 4)}…${v.slice(-4)}`;
}

/**
 * 凭证池: 每个账号独立限速 + 冷却 + 失效剔除.
 * k 个账号 = 最多 k 个请求并行, 每个账号仍保持 "正常人" 的访问频率.
 */
export class CookiePool {
  private accounts = new Map<string, Account>();
  private rt = new Map<string, AccountRuntime>();
  constructor(private opts: PoolOptions) {
    this.rt.set(ANON, this.blank(ANON));
  }
  private blank(id: string): AccountRuntime {
    return { id, nextAt: 0, cooldownUntil: 0, strikes: 0, requests: 0, failures: 0 };
  }
  setInterval(interval: [number, number]) {
    this.opts.interval = interval;
  }
  get interval() {
    return this.opts.interval;
  }

  setAccounts(list: Account[]) {
    const ids = new Set(list.map((a) => a.id));
    for (const id of [...this.accounts.keys()])
      if (!ids.has(id)) {
        this.accounts.delete(id);
        this.rt.delete(id);
      }
    for (const a of list) {
      this.accounts.set(a.id, a);
      if (!this.rt.has(a.id)) this.rt.set(a.id, this.blank(a.id));
    }
  }
  list(): (Account & { runtime: AccountRuntime })[] {
    return [...this.accounts.values()].map((a) => ({ ...a, runtime: this.rt.get(a.id)! }));
  }
  runtime(id: string) {
    return this.rt.get(id);
  }
  get validCount() {
    return [...this.accounts.values()].filter((a) => a.status !== "invalid").length;
  }

  private rand([a, b]: [number, number]) {
    return (a + Math.random() * Math.max(0, b - a)) * 1000;
  }

  /** mode: login 必须账号 / prefer 优先账号 (实时池必须) / anon 可匿名兜底; pin 指定账号. */
  async acquire(mode: AuthMode | boolean, signal?: AbortSignal, pin?: string): Promise<Lease> {
    if (typeof mode === "boolean") mode = mode ? "login" : "prefer";
    for (;;) {
      if (signal?.aborted) throw new BiliError("aborted", "已取消");
      const cands: string[] = [];
      if (pin) {
        const a = this.accounts.get(pin);
        if (!a || a.status === "invalid") throw new BiliError("auth", "指定的账号不可用 (已失效或已删除)");
        cands.push(pin);
      } else {
        for (const a of this.accounts.values()) if (a.status !== "invalid") cands.push(a.id);
        if (mode === "anon" || (mode === "prefer" && cands.length === 0)) cands.push(ANON);
      }
      if (cands.length === 0) throw new BiliError("auth", "没有可用的登录凭证, 请先扫码登录或添加 SESSDATA");
      const now = Date.now();
      let best: AccountRuntime | null = null,
        bestAt = Infinity;
      for (const id of cands) {
        const r = this.rt.get(id)!;
        const at = Math.max(r.nextAt, r.cooldownUntil);
        // 登录接口优先用账号, 匿名通道只在账号都忙时兜底
        const bias = id === ANON && cands.length > 1 ? 1 : 0;
        if (at + bias < bestAt) {
          best = r;
          bestAt = at + bias;
        }
      }
      const wait = bestAt - now;
      if (wait > 0) {
        await sleep(Math.min(wait, 1000), signal);
        continue;
      }
      const r = best!;
      const isAnon = r.id === ANON;
      r.nextAt = now + this.rand(isAnon ? (this.opts.anonInterval ?? [1, 2]) : this.opts.interval);
      r.requests++;
      const acc = isAnon ? null : this.accounts.get(r.id)!;
      return {
        accountId: isAnon ? null : r.id,
        cookie: acc ? cookieHeader(acc.cookie) : null,
        report: (o) => this.report(r.id, o),
      };
    }
  }

  private report(id: string, o: "ok" | BiliError) {
    const r = this.rt.get(id);
    if (!r) return;
    if (o === "ok") {
      r.strikes = 0;
      return;
    }
    r.failures++;
    r.lastError = o.message;
    if (o.kind === "rate") {
      r.strikes++;
      // 5 分钟起, 指数退避, 最长 2 小时
      r.cooldownUntil = Date.now() + Math.min(2 * 3600_000, 5 * 60_000 * 2 ** (r.strikes - 1));
    } else if (o.kind === "network") {
      r.cooldownUntil = Date.now() + 5_000;
    } else if (o.kind === "auth" && id !== ANON) {
      const acc = this.accounts.get(id);
      if (acc) {
        acc.status = "invalid";
        acc.lastCheckAt = Date.now();
        this.opts.onAccountChange?.(acc);
      }
    }
  }
}
