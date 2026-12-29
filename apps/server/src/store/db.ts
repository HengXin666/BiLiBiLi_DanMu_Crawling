import { DatabaseSync, type StatementSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import {
  isAdvanced,
  isProtected,
  BiliError,
  Source,
  type BiliBatch,
  type Danmaku,
  type CreatorDanmakuStore,
  type CreatorPage,
  type CreatorScope,
  type IngestResult,
  type MissingResult,
} from "@bdc/core";
import { importBiliBatch, importCreatorPage, importLegacyRows, mergeDanuniBundles } from "@bdc/core/danuni";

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
CREATE TABLE IF NOT EXISTS danmaku_bundles(
  cid INTEGER NOT NULL, observation TEXT NOT NULL, channel TEXT NOT NULL, provenance TEXT NOT NULL,
  seen_at INTEGER NOT NULL, record_count INTEGER NOT NULL, binpb BLOB NOT NULL,
  PRIMARY KEY(cid, observation)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS private_creator_bundles(
  cid INTEGER NOT NULL, aid INTEGER NOT NULL, account_id TEXT NOT NULL, observation TEXT NOT NULL,
  page INTEGER NOT NULL, seen_at INTEGER NOT NULL, record_count INTEGER NOT NULL, binpb BLOB NOT NULL,
  PRIMARY KEY(cid, aid, account_id, observation)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS subscriptions(
  id TEXT PRIMARY KEY, target TEXT NOT NULL, title TEXT NOT NULL, cover TEXT, group_id TEXT, opts TEXT NOT NULL,
  known TEXT NOT NULL DEFAULT '{}', interval INTEGER NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, account TEXT,
  next_scan_at INTEGER NOT NULL, last_scan_at INTEGER, last_added INTEGER NOT NULL DEFAULT 0, total_added INTEGER NOT NULL DEFAULT 0,
  scans INTEGER NOT NULL DEFAULT 0, error TEXT, created_at INTEGER NOT NULL);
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
  if (!cols.has("missing_cause")) db.exec("ALTER TABLE danmaku ADD COLUMN missing_cause INTEGER");
  if (!cols.has("rt_lp")) db.exec("ALTER TABLE danmaku ADD COLUMN rt_lp REAL NOT NULL DEFAULT 0");
  const acols = new Set((db.prepare("PRAGMA table_info(accounts)").all() as { name: string }[]).map((c) => c.name));
  if (!acols.has("tv")) db.exec("ALTER TABLE accounts ADD COLUMN tv TEXT");
  const tcols = new Set((db.prepare("PRAGMA table_info(tasks)").all() as { name: string }[]).map((c) => c.name));
  if (!tcols.has("creator")) db.exec("ALTER TABLE tasks ADD COLUMN creator TEXT");
  return db;
}

export function tx<T>(db: DatabaseSync, fn: () => T): T {
  db.exec("BEGIN");
  try {
    const r = fn();
    db.exec("COMMIT");
    return r;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

export async function exportPublicDanuni(db: DB, cid: number): Promise<Uint8Array> {
  const rows = db.prepare("SELECT binpb FROM danmaku_bundles WHERE cid=? ORDER BY seen_at, observation").all(cid) as {
    binpb: Uint8Array;
  }[];
  if (rows.length === 1) return rows[0].binpb;
  return mergeDanuniBundles(rows.map(({ binpb }) => binpb));
}

/** SQLite 实现的弹幕存储 (同一 cid 的多个任务共享一份弹幕) */
export class SqliteStore implements CreatorDanmakuStore {
  private ins: StatementSync;
  private bundleExists: StatementSync;
  private insertBundle: StatementSync;
  private bump: StatementSync;
  private latest: StatementSync;
  private seen: StatementSync;
  private recover: StatementSync;
  private prevAlive: StatementSync;
  private markMissing: StatementSync;
  private missOnce: StatementSync;
  private bumpMissing: StatementSync;
  constructor(private db: DatabaseSync) {
    this.bundleExists = db.prepare("SELECT 1 FROM danmaku_bundles WHERE cid=? AND observation=?");
    this.insertBundle = db.prepare(
      "INSERT OR IGNORE INTO danmaku_bundles(cid,observation,channel,provenance,seen_at,record_count,binpb) VALUES(?,?,?,?,?,?,?)",
    );
    this.ins =
      db.prepare(`INSERT OR IGNORE INTO danmaku(cid,id,progress,mode,fontsize,color,mid_hash,content,ctime,weight,action,pool,attr,animation,colorful,source,first_seen)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    this.bump = db.prepare(`INSERT INTO cids(cid,total,advanced,min_ctime,max_ctime) VALUES(?,?,?,?,?)
      ON CONFLICT(cid) DO UPDATE SET total=total+excluded.total, advanced=advanced+excluded.advanced,
      min_ctime=MIN(COALESCE(min_ctime,excluded.min_ctime),excluded.min_ctime), max_ctime=MAX(COALESCE(max_ctime,excluded.max_ctime),excluded.max_ctime)`);
    this.latest = db.prepare(`SELECT max_ctime AS m FROM cids WHERE cid=?`);
    this.seen = db.prepare(`UPDATE danmaku SET rt_seen=?, rt_miss=0, rt_lp=0, rt_hits=rt_hits+1 WHERE cid=? AND id=?`);
    this.missOnce = db.prepare(`UPDATE danmaku SET rt_miss=?, rt_lp=? WHERE cid=? AND id=?`);
    this.recover = db.prepare(
      `UPDATE danmaku SET missing_since=NULL, missing_kind=NULL, missing_cause=NULL WHERE cid=? AND id=? AND missing_since IS NOT NULL`,
    );
    // 见过、还没判定消失的
    this.prevAlive = db.prepare(
      `SELECT id, ctime, rt_miss, rt_lp, rt_seen FROM danmaku WHERE cid=? AND rt_seen IS NOT NULL AND missing_since IS NULL AND progress>=? AND progress<?`,
    );
    this.markMissing = db.prepare(
      `UPDATE danmaku SET missing_since=?, missing_kind=?, rt_miss=?, rt_lp=? WHERE cid=? AND id=? AND missing_since IS NULL`,
    );
    this.bumpMissing = db.prepare(`UPDATE cids SET deleted=deleted+?, evicted=evicted+? WHERE cid=?`);
  }

  async ingest(
    cid: number,
    elems: Danmaku[],
    source: Source,
    seenAt: number,
    batch?: BiliBatch,
  ): Promise<IngestResult> {
    const { bytes, signal } = batch ?? {};
    if (signal?.aborted) throw new BiliError("aborted", "已取消");
    if (!bytes?.length && !elems.length) return { added: 0, advanced: 0 };
    const location = batch && batchLocation(batch);
    const provenance = JSON.stringify(location ?? { source });
    const observation = createHash("sha256")
      .update(provenance)
      .update(bytes ?? JSON.stringify(elems))
      .digest("hex");
    if (this.bundleExists.get(cid, observation)) return { added: 0, advanced: 0 };
    const binpb = location && bytes ? await importBiliBatch(cid, location, bytes) : await importLegacyRows(cid, elems);
    if (signal?.aborted) throw new BiliError("aborted", "已取消");
    return tx(this.db, () => {
      this.insertBundle.run(cid, observation, batch?.channel ?? "legacy", provenance, seenAt, elems.length, binpb);
      let added = 0,
        advanced = 0,
        mn = Infinity,
        mx = -Infinity;
      for (const d of elems) {
        const r = this.ins.run(
          cid,
          d.id,
          d.progress,
          d.mode,
          d.fontsize,
          d.color,
          d.midHash,
          d.content,
          d.ctime,
          d.weight,
          d.action || null,
          d.pool,
          d.attr,
          d.animation ?? null,
          d.colorful ?? null,
          source,
          seenAt,
        );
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

  async migrateBundles() {
    const key = "danuniRowsMigrated";
    if (this.db.prepare("SELECT 1 FROM settings WHERE key=?").get(key)) return;
    const cids = this.db.prepare("SELECT DISTINCT cid FROM danmaku ORDER BY cid").all() as { cid: number }[];
    const first = this.db.prepare(`SELECT ${DM_PAYLOAD_COLS} FROM danmaku WHERE cid=? ORDER BY id LIMIT 500`);
    const next = this.db.prepare(`SELECT ${DM_PAYLOAD_COLS} FROM danmaku WHERE cid=? AND id>? ORDER BY id LIMIT 500`);
    for (const { cid } of cids) {
      let rows = first.all(cid) as unknown as Danmaku[];
      while (rows.length) {
        await this.ingest(cid, rows, Source.Import, Math.floor(Date.now() / 1000));
        rows = next.all(cid, rows.at(-1)!.id) as unknown as Danmaku[];
      }
    }
    this.db.prepare("INSERT OR IGNORE INTO settings(key,value) VALUES(?,'true')").run(key);
  }

  async ingestCreator(scope: CreatorScope, page: CreatorPage, seenAt: number, signal?: AbortSignal) {
    signal?.throwIfAborted();
    if (!page.records.length) return;
    const { cid, aid, accountId } = scope;
    const key = createHash("sha256")
      .update(JSON.stringify([page.page, page.records]))
      .digest("hex");
    if (
      this.db
        .prepare("SELECT 1 FROM private_creator_bundles WHERE cid=? AND aid=? AND account_id=? AND observation=?")
        .get(cid, aid, accountId, key)
    )
      return;
    const binpb = await importCreatorPage(scope, page);
    signal?.throwIfAborted();
    this.db
      .prepare(
        "INSERT OR IGNORE INTO private_creator_bundles(cid,aid,account_id,observation,page,seen_at,record_count,binpb) VALUES(?,?,?,?,?,?,?,?)",
      )
      .run(cid, aid, accountId, key, page.page, seenAt, page.records.length, binpb);
  }

  creatorBundles({ cid, aid, accountId }: CreatorScope): Uint8Array[] {
    const rows = this.db
      .prepare(
        "SELECT binpb FROM private_creator_bundles WHERE cid=? AND aid=? AND account_id=? ORDER BY seen_at DESC, page, observation",
      )
      .all(cid, aid, accountId) as { binpb: Uint8Array }[];
    return rows.map(({ binpb }) => binpb);
  }

  purge(cid: number) {
    tx(this.db, () => {
      this.db.prepare("DELETE FROM private_creator_bundles WHERE cid=?").run(cid);
      this.db.prepare("DELETE FROM danmaku_bundles WHERE cid=?").run(cid);
      this.db.prepare("DELETE FROM danmaku WHERE cid=?").run(cid);
      this.db.prepare("DELETE FROM cids WHERE cid=?").run(cid);
    });
  }

  latestCtime(cid: number): number | null {
    const r = this.latest.get(cid) as { m: number | null } | undefined;
    return r?.m ?? null;
  }

  /**
   * 实时池每次只返回一个子集, 所以用序贯检验判定消失: 按本轮召回率 r 累加 log(1 - r),
   * 低于 log(1e-5) 且连续缺席 ≥ 4 轮才算; 比分段内现存最早弹幕新的记为删除, 否则记为挤出.
   */
  private decide(cid: number, fromMs: number, toMs: number, ids: Set<string>, roundAt: number) {
    const alive = this.prevAlive.all(cid, fromMs, toMs) as {
      id: string;
      ctime: number;
      rt_miss: number;
      rt_lp: number;
      rt_seen: number;
    }[];
    if (!alive.length) return { alive, step: 0, confirm: [] as typeof alive };
    let hit = 0;
    for (const a of alive) if (ids.has(a.id)) hit++;
    const r = Math.min(0.95, hit / alive.length);
    const step = Math.log(1 - r);
    const confirm = alive.filter(
      (a) =>
        !ids.has(a.id) &&
        a.rt_lp + step < LOG_CONFIRM &&
        a.rt_miss + 1 >= MIN_MISSES &&
        roundAt - a.rt_seen >= MIN_ABSENT_SEC,
    );
    return { alive, step, confirm };
  }

  realtimeWouldConfirm(cid: number, fromMs: number, toMs: number, present: Danmaku[], roundAt: number): number {
    return this.decide(cid, fromMs, toMs, new Set(present.map((d) => d.id)), roundAt).confirm.length;
  }

  realtimeReconcile(
    cid: number,
    fromMs: number,
    toMs: number,
    present: Danmaku[],
    roundAt: number,
    prevRoundAt: number | null,
  ): MissingResult {
    return tx(this.db, () => {
      const res = { deleted: 0, evicted: 0, recovered: 0 };
      const ids = new Set<string>();
      let oldest = Infinity;
      for (const d of present) {
        ids.add(d.id);
        if (!isProtected(d) && d.ctime < oldest) oldest = d.ctime;
      }
      if (prevRoundAt !== null && present.length) {
        const { alive, step, confirm } = this.decide(cid, fromMs, toMs, ids, roundAt);
        const confirmIds = new Set(confirm.map((a) => a.id));
        if (alive.length) {
          for (const a of alive) {
            if (ids.has(a.id)) continue;
            const lp = a.rt_lp + step;
            if (confirmIds.has(a.id)) {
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
      if (res.recovered)
        this.db
          .prepare(
            `UPDATE cids SET deleted=(SELECT COUNT(*) FROM danmaku WHERE cid=? AND missing_kind=1), evicted=(SELECT COUNT(*) FROM danmaku WHERE cid=? AND missing_kind=2) WHERE cid=?`,
          )
          .run(cid, cid, cid);
      return res;
    });
  }
}

function batchLocation({ bytes: _bytes, signal: _signal, ...location }: BiliBatch) {
  return location;
}

/** 累计 "仍存在却一直没被返回" 的概率低于 1e-5 才判定消失 */
const LOG_CONFIRM = Math.log(1e-5);
/** 即使返回率很高, "全量" 响应也会偶尔漏掉个别弹幕, 所以至少连续缺席这么多轮 */
const MIN_MISSES = 4;
/** 并且距离最后一次看到至少过了这么久 (秒) */
const MIN_ABSENT_SEC = 30 * 60;

export interface DmRow {
  id: string;
  progress: number;
  mode: number;
  fontsize: number;
  color: number;
  midHash: string;
  content: string;
  ctime: number;
  weight: number;
  action: string;
  pool: number;
  attr: number;
  source: number;
  firstSeen: number;
  missingSince: number | null;
  missingKind: number | null;
}

const DM_PAYLOAD_COLS = `id, progress, mode, fontsize, color, mid_hash AS midHash, content, ctime, weight, COALESCE(action,'') AS action, pool, attr,
  animation, colorful`;
export const DM_COLS = `${DM_PAYLOAD_COLS}, source, first_seen AS firstSeen, missing_since AS missingSince, missing_kind AS missingKind, missing_cause AS missingCause`;

/** 文本切成 2 字片段 (去掉空白和标点), 用来找 "被一起删掉的弹幕共有的词" */
export function bigrams(s: string): Set<string> {
  const t = s.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, "");
  const out = new Set<string>();
  for (let i = 0; i + 2 <= t.length; i++) out.add(t.slice(i, i + 2));
  return out;
}
const COMMON = new Set(["哈哈", "啊啊", "awsl", "23", "33", "66", "77", "88", "前方", "高能"]);

/** 推测删除原因 (B 站不提供): 同轮 ≥3 条或与近期删除共享词 → 疑似系统和谐 (1), 否则 → 疑似用户删除 (2). */
export function classifyDeletions(db: DatabaseSync, cid: number, roundAt: number) {
  const now = db
    .prepare("SELECT id, content FROM danmaku WHERE cid=? AND missing_since=? AND missing_kind=1")
    .all(cid, roundAt) as { id: string; content: string }[];
  if (!now.length) return;
  const recent = db
    .prepare("SELECT content FROM danmaku WHERE cid=? AND missing_kind=1 AND missing_since>=?")
    .all(cid, roundAt - 7 * 86400) as { content: string }[];
  const df = new Map<string, number>();
  for (const r of recent) for (const g of bigrams(r.content)) if (!COMMON.has(g)) df.set(g, (df.get(g) ?? 0) + 1);
  const batch = now.length >= 3;
  const upd = db.prepare("UPDATE danmaku SET missing_cause=? WHERE cid=? AND id=?");
  tx(db, () => {
    for (const r of now) {
      let shared = false;
      for (const g of bigrams(r.content))
        if ((df.get(g) ?? 0) >= 3) {
          shared = true;
          break;
        }
      upd.run(batch || shared ? 1 : 2, cid, r.id);
    }
  });
}
