import { randomUUID } from "node:crypto";
import { BiliError, type Account } from "@bdc/core";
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
  }));
}

export function saveAccount(e: Engine, a: Account) {
  e.db
    .prepare(
      `INSERT INTO accounts(id,cookie,uname,mid,face,vip,status,added_at,last_check_at) VALUES(?,?,?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET cookie=excluded.cookie, uname=excluded.uname, mid=excluded.mid, face=excluded.face, vip=excluded.vip,
    status=excluded.status, last_check_at=excluded.last_check_at`,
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
    );
}

export async function addAccount(e: Engine, cookie: string): Promise<Account> {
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
