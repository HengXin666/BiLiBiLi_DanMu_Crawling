import { DatabaseSync, type StatementSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { isAdvanced, isProtected, type Danmaku, type DanmakuStore, type IngestResult, type MissingResult, type Source } from "@bdc/core";

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS accounts(
  id TEXT PRIMARY KEY, cookie TEXT NOT NULL, uname TEXT, mid INTEGER, face TEXT, vip INTEGER,
  status TEXT NOT NULL DEFAULT 'unknown', added_at INTEGER NOT NULL, last_check_at INTEGER);
CREATE TABLE IF NOT EXISTS groups(
  id TEXT PRIMARY KEY, title TEXT NOT NULL, kind TEXT, source_url TEXT, cover TEXT, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS tasks(
  id TEXT PRIMARY KEY, group_id TEXT REFERENCES groups(id) ON DELETE CASCADE, cid INTEGER NOT NULL, aid INTEGER, bvid TEXT,
  page INTEGER, ep_id INTEGER, title TEXT NOT NULL, video_title TEXT, cover TEXT, duration INTEGER, pubdate INTEGER,
  history TEXT NOT NULL, monitor TEXT NOT NULL, ratio REAL NOT NULL DEFAULT 0, bili_count INTEGER, special TEXT,
  sort INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_tasks_group ON tasks(group_id, sort);
CREATE TABLE IF NOT EXISTS cids(
  cid INTEGER PRIMARY KEY, total INTEGER NOT NULL DEFAULT 0, advanced INTEGER NOT NULL DEFAULT 0,
  deleted INTEGER NOT NULL DEFAULT 0, evicted INTEGER NOT NULL DEFAULT 0, min_ctime INTEGER, max_ctime INTEGER);
CREATE TABLE IF NOT EXISTS danmaku(
  cid INTEGER NOT NULL, id TEXT NOT NULL, progress INTEGER NOT NULL, mode INTEGER NOT NULL, fontsize INTEGER NOT NULL,
  color INTEGER NOT NULL, mid_hash TEXT NOT NULL, content TEXT NOT NULL, ctime INTEGER NOT NULL, weight INTEGER NOT NULL,
  action TEXT, pool INTEGER NOT NULL, attr INTEGER NOT NULL, animation TEXT, colorful INTEGER,
  source INTEGER NOT NULL, first_seen INTEGER NOT NULL, rt_seen INTEGER, missing_since INTEGER, missing_kind INTEGER,
  PRIMARY KEY(cid, id)) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_dm_ctime ON danmaku(cid, ctime);
CREATE INDEX IF NOT EXISTS idx_dm_rt ON danmaku(cid, progress) WHERE rt_seen IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_dm_missing ON danmaku(cid, missing_since) WHERE missing_since IS NOT NULL;
CREATE TABLE IF NOT EXISTS logs(id INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT, ts INTEGER NOT NULL, level TEXT NOT NULL, msg TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_logs_task ON logs(task_id, id);
CREATE TABLE IF NOT EXISTS steps(task_id TEXT NOT NULL, at INTEGER NOT NULL, date TEXT, fetched INTEGER, added INTEGER);
CREATE INDEX IF NOT EXISTS idx_steps_task ON steps(task_id, at);
CREATE TABLE IF NOT EXISTS rounds(task_id TEXT NOT NULL, at INTEGER NOT NULL, added INTEGER, deleted INTEGER, evicted INTEGER,
  recovered INTEGER, fetched INTEGER, bili_count INTEGER, local_count INTEGER, ms INTEGER, interval INTEGER);
CREATE INDEX IF NOT EXISTS idx_rounds_task ON rounds(task_id, at);
`;

export type DB = DatabaseSync;

export function openDb(path: string): DatabaseSync {
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(SCHEMA);
  // 迁移: 实时对账需要的 "连续缺席次数 / 出现次数"
  const cols = new Set((db.prepare("PRAGMA table_info(danmaku)").all() as { name: string }[]).map((c) => c.name));
  if (!cols.has("rt_miss")) db.exec("ALTER TABLE danmaku ADD COLUMN rt_miss INTEGER NOT NULL DEFAULT 0");
  if (!cols.has("rt_hits")) db.exec("ALTER TABLE danmaku ADD COLUMN rt_hits INTEGER NOT NULL DEFAULT 0");
  if (!cols.has("rt_lp")) db.exec("ALTER TABLE danmaku ADD COLUMN rt_lp REAL NOT NULL DEFAULT 0");
  return db;
}

export function tx<T>(db: DatabaseSync, fn: () => T): T {
  db.exec("BEGIN");
  try { const r = fn(); db.exec("COMMIT"); return r; }
  catch (e) { db.exec("ROLLBACK"); throw e; }
}

/** SQLite 实现的弹幕存储 (同一 cid 的多个任务共享一份弹幕) */
export class SqliteStore implements DanmakuStore {
  private ins: StatementSync;
  private bump: StatementSync;
  private latest: StatementSync;
  private seen: StatementSync;
  private recover: StatementSync;
  private prevAlive: StatementSync;
  private markMissing: StatementSync;
  private missOnce: StatementSync;
  private bumpMissing: StatementSync;
  constructor(private db: DatabaseSync) {
    this.ins = db.prepare(`INSERT OR IGNORE INTO danmaku(cid,id,progress,mode,fontsize,color,mid_hash,content,ctime,weight,action,pool,attr,animation,colorful,source,first_seen)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    this.bump = db.prepare(`INSERT INTO cids(cid,total,advanced,min_ctime,max_ctime) VALUES(?,?,?,?,?)
      ON CONFLICT(cid) DO UPDATE SET total=total+excluded.total, advanced=advanced+excluded.advanced,
      min_ctime=MIN(COALESCE(min_ctime,excluded.min_ctime),excluded.min_ctime), max_ctime=MAX(COALESCE(max_ctime,excluded.max_ctime),excluded.max_ctime)`);
    this.latest = db.prepare(`SELECT max_ctime AS m FROM cids WHERE cid=?`);
    this.seen = db.prepare(`UPDATE danmaku SET rt_seen=?, rt_miss=0, rt_lp=0, rt_hits=rt_hits+1 WHERE cid=? AND id=?`);
    this.missOnce = db.prepare(`UPDATE danmaku SET rt_miss=?, rt_lp=? WHERE cid=? AND id=?`);
    this.recover = db.prepare(`UPDATE danmaku SET missing_since=NULL, missing_kind=NULL WHERE cid=? AND id=? AND missing_since IS NOT NULL`);
    // 见过、还没判定消失的
    this.prevAlive = db.prepare(`SELECT id, ctime, rt_miss, rt_lp FROM danmaku WHERE cid=? AND rt_seen IS NOT NULL AND missing_since IS NULL AND progress>=? AND progress<?`);
    this.markMissing = db.prepare(`UPDATE danmaku SET missing_since=?, missing_kind=?, rt_miss=?, rt_lp=? WHERE cid=? AND id=? AND missing_since IS NULL`);
    this.bumpMissing = db.prepare(`UPDATE cids SET deleted=deleted+?, evicted=evicted+? WHERE cid=?`);
  }

  ingest(cid: number, elems: Danmaku[], source: Source, seenAt: number): IngestResult {
    if (!elems.length) return { added: 0, advanced: 0 };
    return tx(this.db, () => {
      let added = 0, advanced = 0, mn = Infinity, mx = -Infinity;
      for (const d of elems) {
        const r = this.ins.run(cid, d.id, d.progress, d.mode, d.fontsize, d.color, d.midHash, d.content, d.ctime, d.weight,
          d.action || null, d.pool, d.attr, d.animation ?? null, d.colorful ?? null, source, seenAt);
        if (Number(r.changes) > 0) {
          added++;
          if (isAdvanced(d)) advanced++;
          if (d.ctime < mn) mn = d.ctime;
          if (d.ctime > mx) mx = d.ctime;
        }
      }
      if (added) this.bump.run(cid, added, advanced, mn, mx);
      return { added, advanced };
    });
  }

  latestCtime(cid: number): number | null {
    const r = this.latest.get(cid) as { m: number | null } | undefined;
    return r?.m ?? null;
  }

  /**
   * 实时池并不是确定的: 热门视频每次请求返回的是弹幕池的一个子集 (实测同一分段两次请求条数可差一倍),
   * 所以 "这轮没看到" 不等于被删除. 做法 (序贯检验):
   *   每轮先估计这个分段的 "召回率" r = 本轮看到的已知存活弹幕 / 已知存活弹幕;
   *   一条弹幕若仍存在, 某轮恰好没被返回的概率约为 (1 - r). 连续缺席时把 log(1 - r) 累加,
   *   累计概率低于 1e-5 且至少连续缺席 4 轮才判定消失 (单轮返回率按最多 95% 计; 不抽样的分段 4 轮确认, 抽样一半的要 ~17 轮).
   *   再按发送时间区分: 比本轮分段里现存最早的弹幕还新 -> 删除/屏蔽; 否则 -> 可能是池满被挤出.
   */
  realtimeReconcile(cid: number, fromMs: number, toMs: number, present: Danmaku[], roundAt: number, prevRoundAt: number | null): MissingResult {
    return tx(this.db, () => {
      const res = { deleted: 0, evicted: 0, recovered: 0 };
      const ids = new Set<string>();
      let oldest = Infinity;
      for (const d of present) { ids.add(d.id); if (!isProtected(d) && d.ctime < oldest) oldest = d.ctime; }
      if (prevRoundAt !== null && present.length) {
        const alive = this.prevAlive.all(cid, fromMs, toMs) as { id: string; ctime: number; rt_miss: number; rt_lp: number }[];
        if (alive.length) {
          let hit = 0;
          for (const a of alive) if (ids.has(a.id)) hit++;
          const r = Math.min(0.95, hit / alive.length);
          const step = Math.log(1 - r);
          for (const a of alive) {
            if (ids.has(a.id)) continue;
            const lp = a.rt_lp + step;
            if (lp < LOG_CONFIRM && a.rt_miss + 1 >= MIN_MISSES) {
              const kind = a.ctime > oldest ? 1 : 2;
              const ch = this.markMissing.run(roundAt, kind, a.rt_miss + 1, lp, cid, a.id);
              if (Number(ch.changes)) kind === 1 ? res.deleted++ : res.evicted++;
            } else this.missOnce.run(a.rt_miss + 1, lp, cid, a.id);
          }
        }
      }
      for (const d of present) {
        this.seen.run(roundAt, cid, d.id);
        res.recovered += Number(this.recover.run(cid, d.id).changes);
      }
      if (res.deleted || res.evicted) this.bumpMissing.run(res.deleted, res.evicted, cid);
      if (res.recovered) this.db.prepare(`UPDATE cids SET deleted=(SELECT COUNT(*) FROM danmaku WHERE cid=? AND missing_kind=1), evicted=(SELECT COUNT(*) FROM danmaku WHERE cid=? AND missing_kind=2) WHERE cid=?`).run(cid, cid, cid);
      return res;
    });
  }
}

/** 累计 "仍存在却一直没被返回" 的概率低于 1e-5 才判定消失 */
const LOG_CONFIRM = Math.log(1e-5);
/** 即使返回率很高, "全量" 响应也会偶尔漏掉个别弹幕, 所以至少连续缺席这么多轮 */
const MIN_MISSES = 4;

export interface DmRow {
  id: string; progress: number; mode: number; fontsize: number; color: number; midHash: string; content: string; ctime: number;
  weight: number; action: string; pool: number; attr: number; source: number; firstSeen: number; missingSince: number | null; missingKind: number | null;
}

export const DM_COLS = `id, progress, mode, fontsize, color, mid_hash AS midHash, content, ctime, weight, COALESCE(action,'') AS action, pool, attr,
  animation, colorful, source, first_seen AS firstSeen, missing_since AS missingSince, missing_kind AS missingKind`;
