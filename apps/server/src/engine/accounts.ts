import { randomUUID } from "node:crypto";
import { BiliError, tvNeedsRenew, tvRefresh, type Account, type TvToken } from "@bdc/core";
import { hub } from "../events.ts";

import type { Engine } from "./index.ts";

export function loadAccounts(e: Engine): Account[] {
  return (e.db.prepare("SELECT * FROM accounts ORDER BY added_at").all() as any[]).map((r) => ({
    id: r.id,
    cookie: r.cookie,
    uname: r.uname ?? undefined,
    mid: r.mid ?? undefined,
    face: r.face ?? undefined,
    vip: !!r.vip,
    status: r.status,
    addedAt: r.added_at,
    lastCheckAt: r.last_check_at ?? undefined,
    tv: r.tv ? JSON.parse(r.tv) : undefined,
  }));
}

export function saveAccount(e: Engine, a: Account) {
  e.db
    .prepare(
      `INSERT INTO accounts(id,cookie,uname,mid,face,vip,status,added_at,last_check_at,tv) VALUES(?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET cookie=excluded.cookie, uname=excluded.uname, mid=excluded.mid, face=excluded.face, vip=excluded.vip,
    status=excluded.status, last_check_at=excluded.last_check_at, tv=COALESCE(excluded.tv, accounts.tv)`,
    )
    .run(
      a.id,
      a.cookie,
      a.uname ?? null,
      a.mid ?? null,
      a.face ?? null,
      a.vip ? 1 : 0,
      a.status,
      a.addedAt,
      a.lastCheckAt ?? null,
      a.tv ? JSON.stringify(a.tv) : null,
    );
}

export async function addAccount(e: Engine, cookie: string, tv?: TvToken): Promise<Account> {
  const { cookieHeader } = await import("@bdc/core");
  const info = await e.client.nav(cookieHeader(cookie));
  if (!info.isLogin) throw new BiliError("auth", "这个凭证没有登录 (可能已过期)");
  const existing = e.loadAccounts().find((a) => a.mid && a.mid === info.mid);
  const acc: Account = {
    id: existing?.id ?? randomUUID(),
    cookie,
    uname: info.uname,
    mid: info.mid,
    face: info.face,
    vip: info.vip,
    status: "ok",
    addedAt: existing?.addedAt ?? Date.now(),
    lastCheckAt: Date.now(),
    tv: tv ?? existing?.tv,
  };
  e.saveAccount(acc);
  e.pool.setAccounts(e.loadAccounts());
  hub.emitEvent({ type: "accounts" });
  e.log(null, "info", `已添加账号 ${acc.uname}`);
  // 之前因为没有账号而出错的任务, 自动继续
  for (const t of e.allTasks())
    if (t.history.phase === "error" && t.history.error?.kind === "auth") e.startHistory(t.id);
  return acc;
}

export async function checkAccount(e: Engine, id: string) {
  const { cookieHeader } = await import("@bdc/core");
  const a = e.loadAccounts().find((x) => x.id === id);
  if (!a) throw new BiliError("notfound", "账号不存在");
  const info = await e.client.nav(cookieHeader(a.cookie));
  const next: Account = {
    ...a,
    status: info.isLogin ? "ok" : "invalid",
    uname: info.uname ?? a.uname,
    face: info.face ?? a.face,
    vip: info.vip,
    lastCheckAt: Date.now(),
  };
  e.saveAccount(next);
  e.pool.setAccounts(e.loadAccounts());
  hub.emitEvent({ type: "accounts" });
  return next;
}

export function removeAccount(e: Engine, id: string) {
  e.db.prepare("DELETE FROM accounts WHERE id=?").run(id);
  e.pool.setAccounts(e.loadAccounts());
  hub.emitEvent({ type: "accounts" });
}

/** 用 TV 授权续期: 换一套新的 Cookie 和 refresh_token. force=false 时只在快到期或已失效时续期 */
export async function renewAccount(e: Engine, id: string, force = false): Promise<boolean> {
  const a = e.loadAccounts().find((x) => x.id === id);
  if (!a?.tv || (!force && a.status !== "invalid" && !tvNeedsRenew(a.tv))) return false;
  try {
    const r = await tvRefresh(e.client.fetcher, a.tv);
    const next: Account = { ...a, cookie: r.cookie || a.cookie, tv: r.token, status: "ok", lastCheckAt: Date.now() };
    e.saveAccount(next);
    e.pool.setAccounts(e.loadAccounts());
    hub.emitEvent({ type: "accounts" });
    const days = Math.round((r.token.expiresAt - Date.now() / 1000) / 86400);
    e.log(null, "info", `账号 ${a.uname ?? a.id} 已自动续期, 授权还有 ${days} 天`);
    return true;
  } catch (err) {
    e.log(null, "warn", `账号 ${a.uname ?? a.id} 续期失败: ${(err as Error).message}. 需要重新扫码`);
    return false;
  }
}

export async function renewAll(e: Engine) {
  for (const a of e.loadAccounts()) if (a.tv) await renewAccount(e, a.id);
}
