import { randomUUID } from "node:crypto";
import { Resolver, nowSec, spread, BiliError, type SubTarget, type VideoItem } from "@bdc/core";
import type { Engine } from "./index.ts";
import { hub } from "../events.ts";

export interface SubOpts {
  history: boolean;
  monitor: boolean;
  range?: [number, number];
  /** 只跟踪以后新发的: 首次扫描只记录现有视频, 不建任务 */
  onlyNew?: boolean;
}
/** 已知条目: key = bvid (或 cid:xxx), value = { cids, pubdate } */
type Known = Record<string, { cids: number[]; pubdate?: number; base?: boolean }>;

export interface SubRow {
  id: string;
  target: string;
  title: string;
  cover: string | null;
  group_id: string | null;
  opts: string;
  known: string;
  interval: number;
  enabled: number;
  account: string | null;
  next_scan_at: number;
  last_scan_at: number | null;
  last_added: number;
  total_added: number;
  scans: number;
  error: string | null;
  created_at: number;
}

export interface SubView {
  id: string;
  target: SubTarget;
  title: string;
  cover: string | null;
  groupId: string | null;
  opts: SubOpts;
  interval: number;
  enabled: boolean;
  account: string | null;
  nextScanAt: number;
  lastScanAt: number | null;
  lastAdded: number;
  totalAdded: number;
  scans: number;
  error: string | null;
  knownVideos: number;
  knownParts: number;
  createdAt: number;
  scanning: boolean;
}

export const TARGET_LABEL: Record<SubTarget["type"], string> = {
  up: "UP 主",
  season: "合集",
  series: "系列",
  favorite: "收藏夹",
  bangumi: "番剧",
  video: "视频 (新分P)",
};

/**
 * 订阅: 定期扫描 UP 主 / 合集 / 系列 / 收藏夹 / 番剧 / 单个视频, 发现新视频或新分P 自动建任务并加入同一分组.
 * 扫描时间按订阅 id 哈希打散到整个周期, 1 万个订阅也不会集中在同一时段.
 */
export class Subscriptions {
  private scanning = new Set<string>();
  constructor(private e: Engine) {}

  private get db() {
    return this.e.db;
  }
  private row(id: string) {
    return this.db.prepare("SELECT * FROM subscriptions WHERE id=?").get(id) as SubRow | undefined;
  }
  view(r: SubRow): SubView {
    const known: Known = JSON.parse(r.known);
    return {
      id: r.id,
      target: JSON.parse(r.target),
      title: r.title,
      cover: r.cover,
      groupId: r.group_id,
      opts: JSON.parse(r.opts),
      interval: r.interval,
      enabled: !!r.enabled,
      account: r.account,
      nextScanAt: r.next_scan_at,
      lastScanAt: r.last_scan_at,
      lastAdded: r.last_added,
      totalAdded: r.total_added,
      scans: r.scans,
      error: r.error,
      knownVideos: Object.keys(known).length,
      knownParts: Object.values(known).reduce((a, k) => a + k.cids.length, 0),
      createdAt: r.created_at,
      scanning: this.scanning.has(r.id),
    };
  }
  list(): SubView[] {
    return (this.db.prepare("SELECT * FROM subscriptions ORDER BY created_at DESC").all() as unknown as SubRow[]).map(
      (r) => this.view(r),
    );
  }
  count() {
    return (this.db.prepare("SELECT COUNT(*) AS n FROM subscriptions WHERE enabled=1").get() as any).n as number;
  }
  projectedPerHour() {
    const rows = this.db.prepare("SELECT interval, known, target FROM subscriptions WHERE enabled=1").all() as {
      interval: number;
      known: string;
      target: string;
    }[];
    let s = 0;
    for (const r of rows) {
      const t: SubTarget = JSON.parse(r.target);
      const cost = t.type === "up" ? 2 + 2 : t.type === "video" ? 1 : 3; // 列表一两页 + 新视频展开 (估计)
      s += (cost * 3600) / Math.max(3600, r.interval);
    }
    return s;
  }
  private emit() {
    hub.emitEvent({ type: "subs" } as any);
  }

  /** 首次扫描排在 [0.5, 1.5) 个周期之间, 由 id 决定, 天然打散 */
  firstScanAt(id: string, interval: number) {
    return nowSec() + Math.floor(interval / 2) + spread(id, interval);
  }

  create(input: {
    target: SubTarget;
    title: string;
    cover?: string;
    groupId?: string;
    opts: SubOpts;
    items?: VideoItem[];
    interval?: number;
    account?: string;
  }): SubView {
    const keyOf = (t: SubTarget) => JSON.stringify(t.type === "up" ? { type: "up", mid: t.mid } : t);
    const exist = (this.db.prepare("SELECT * FROM subscriptions").all() as unknown as SubRow[]).find(
      (r) => keyOf(JSON.parse(r.target)) === keyOf(input.target),
    );
    const known: Known = exist ? JSON.parse(exist.known) : {};
    for (const it of input.items ?? []) {
      const k = it.bvid ?? `cid:${it.cid}`;
      const v = (known[k] ??= { cids: [], pubdate: it.pubdate });
      if (!v.cids.includes(it.cid)) v.cids.push(it.cid);
    }
    const interval = input.interval ?? this.e.settings.subInterval;
    if (exist) {
      this.db
        .prepare("UPDATE subscriptions SET known=?, opts=?, enabled=1, group_id=COALESCE(group_id, ?) WHERE id=?")
        .run(JSON.stringify(known), JSON.stringify(input.opts), input.groupId ?? null, exist.id);
      this.emit();
      return this.view(this.row(exist.id)!);
    }
    const id = randomUUID();
    this.db
      .prepare(
        `INSERT INTO subscriptions(id,target,title,cover,group_id,opts,known,interval,enabled,account,next_scan_at,created_at) VALUES(?,?,?,?,?,?,?,?,1,?,?,?)`,
      )
      .run(
        id,
        JSON.stringify(input.target),
        input.title,
        input.cover ?? null,
        input.groupId ?? null,
        JSON.stringify(input.opts),
        JSON.stringify(known),
        interval,
        input.account ?? null,
        this.firstScanAt(id, interval),
        Date.now(),
      );
    this.e.log(null, "info", `已订阅 ${input.title}, 每 ${Math.round(interval / 3600)} 小时扫描一次新增`);
    this.emit();
    return this.view(this.row(id)!);
  }

  update(id: string, p: { enabled?: boolean; interval?: number; opts?: SubOpts }) {
    const r = this.row(id);
    if (!r) return;
    if (p.enabled !== undefined)
      this.db.prepare("UPDATE subscriptions SET enabled=? WHERE id=?").run(p.enabled ? 1 : 0, id);
    if (p.interval)
      this.db
        .prepare("UPDATE subscriptions SET interval=?, next_scan_at=? WHERE id=?")
        .run(p.interval, (r.last_scan_at ?? nowSec()) + p.interval, id);
    if (p.opts) this.db.prepare("UPDATE subscriptions SET opts=? WHERE id=?").run(JSON.stringify(p.opts), id);
    this.emit();
  }
  remove(id: string) {
    this.db.prepare("DELETE FROM subscriptions WHERE id=?").run(id);
    this.emit();
  }
  scanNow(id: string) {
    this.db.prepare("UPDATE subscriptions SET next_scan_at=? WHERE id=?").run(nowSec(), id);
    this.emit();
  }

  boot() {
    // 停机期间到期的扫描: 打散到接下来 1 小时
    const now = nowSec();
    for (const r of this.db
      .prepare("SELECT id, next_scan_at FROM subscriptions WHERE enabled=1 AND next_scan_at<?")
      .all(now) as { id: string }[])
      this.db.prepare("UPDATE subscriptions SET next_scan_at=? WHERE id=?").run(now + 60 + spread(r.id, 3600), r.id);
  }

  /** 每秒调用: 至多同时扫描 1 个订阅 (低优先级), 且要拿到令牌 */
  tick(now: number, take: (n: number) => boolean) {
    if (this.scanning.size >= 1) return;
    const r = this.db
      .prepare("SELECT * FROM subscriptions WHERE enabled=1 AND next_scan_at<=? ORDER BY next_scan_at LIMIT 1")
      .get(now) as SubRow | undefined;
    if (!r) return;
    const t: SubTarget = JSON.parse(r.target);
    if (!take(t.type === "video" ? 1 : 3)) return;
    void this.scan(r);
  }

  private async scan(r: SubRow) {
    this.scanning.add(r.id);
    this.emit();
    const t: SubTarget = JSON.parse(r.target);
    const known: Known = JSON.parse(r.known);
    const opts: SubOpts = JSON.parse(r.opts);
    const now = nowSec();
    let added = 0;
    try {
      const res = new Resolver(this.e.client, undefined, { account: r.account ?? undefined });
      const knownBvids = new Set(Object.keys(known));
      // 只跟踪新发: 首次扫描只建立基线 (UP 主只拉列表, 不展开分P, 省请求)
      if (opts.onlyNew && r.scans === 0 && knownBvids.size === 0) {
        if (t.type === "up") {
          const { arcs } = await res.upArchives(t.mid);
          for (const a of arcs) known[a.bvid] = { cids: [], pubdate: a.pubdate, base: true };
        } else {
          const { items } = await res.scan(t, knownBvids);
          for (const it of items) {
            const k = it.bvid ?? `cid:${it.cid}`;
            (known[k] ??= { cids: [], pubdate: it.pubdate }).cids.push(it.cid);
          }
        }
        this.db
          .prepare(
            "UPDATE subscriptions SET known=?, last_scan_at=?, next_scan_at=?, last_added=0, scans=scans+1, error=NULL WHERE id=?",
          )
          .run(JSON.stringify(known), now, now + r.interval + spread(r.id, Math.floor(r.interval / 10)), r.id);
        this.e.log(
          null,
          "info",
          `订阅 ${r.title} 已建立基线: 现有 ${Object.keys(known).length} 个稿件不爬, 只跟踪以后新发的`,
        );
        return;
      }
      const { items } = await res.scan(t, knownBvids);
      let fresh = items.filter((it) => !known[it.bvid ?? `cid:${it.cid}`]?.cids.includes(it.cid));
      // UP 主: 列表增量只能发现新视频; 最近 30 天的老视频再查一次分P, 发现补发的 P2
      if (t.type === "up") {
        const recent = Object.entries(known)
          .filter(([k, v]) => !k.startsWith("cid:") && v.pubdate && now - v.pubdate < 30 * 86400)
          .slice(0, 20);
        for (const [bvid] of recent) {
          try {
            const ps = await res.pagelist(bvid);
            if (known[bvid].base) {
              known[bvid] = { cids: ps.map((p) => p.cid), pubdate: known[bvid].pubdate };
              continue;
            } // 基线视频: 只记录
            for (const p of ps)
              if (!known[bvid].cids.includes(p.cid))
                fresh.push({ ...p, title: `P${p.page} ${p.title}`, videoTitle: bvid });
          } catch {
            /* 视频可能已删除 */
          }
        }
      }
      // 去掉库里已经有任务的 cid
      const have = new Set((this.db.prepare("SELECT cid FROM tasks").all() as { cid: number }[]).map((x) => x.cid));
      fresh = fresh.filter((it) => !have.has(it.cid));
      for (const it of items) {
        const k = it.bvid ?? `cid:${it.cid}`;
        const v = (known[k] ??= { cids: [], pubdate: it.pubdate });
        if (!v.cids.includes(it.cid)) v.cids.push(it.cid);
      }
      for (const it of fresh) {
        const k = it.bvid ?? `cid:${it.cid}`;
        (known[k] ??= { cids: [] }).cids.includes(it.cid) || known[k].cids.push(it.cid);
      }
      if (fresh.length) {
        let gid = r.group_id;
        if (gid && !this.db.prepare("SELECT 1 FROM groups WHERE id=?").get(gid)) gid = null;
        const ids = this.e.createTasks({
          title: r.title,
          kind: t.type,
          cover: r.cover ?? undefined,
          items: fresh,
          groupId: gid ?? undefined,
          history: opts.history,
          monitor: opts.monitor,
          range: opts.range,
        });
        if (!gid) {
          const g = (this.db.prepare("SELECT group_id FROM tasks WHERE id=?").get(ids[0]) as any)?.group_id;
          this.db.prepare("UPDATE subscriptions SET group_id=? WHERE id=?").run(g, r.id);
        }
        added = ids.length;
        this.e.log(
          null,
          "info",
          `订阅 ${r.title} 发现 ${added} 个新分P, 已自动加入 (${fresh
            .slice(0, 3)
            .map((f) => f.title)
            .join(" / ")}${fresh.length > 3 ? " …" : ""})`,
        );
      }
      this.db
        .prepare(
          "UPDATE subscriptions SET known=?, last_scan_at=?, next_scan_at=?, last_added=?, total_added=total_added+?, scans=scans+1, error=NULL WHERE id=?",
        )
        .run(
          JSON.stringify(known),
          now,
          now + r.interval + Math.round((Math.random() - 0.5) * 0.1 * r.interval),
          added,
          added,
          r.id,
        );
    } catch (e) {
      const msg = e instanceof BiliError ? e.message : String(e);
      this.db
        .prepare("UPDATE subscriptions SET error=?, last_scan_at=?, next_scan_at=? WHERE id=?")
        .run(msg, now, now + Math.min(r.interval, 3 * 3600) + spread(r.id, 1800), r.id);
      this.e.log(null, "warn", `订阅 ${r.title} 扫描失败: ${msg}, 稍后重试`);
    } finally {
      this.scanning.delete(r.id);
      this.emit();
    }
  }
}
