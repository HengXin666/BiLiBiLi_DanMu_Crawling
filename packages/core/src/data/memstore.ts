import type { BiliBatch, DanmakuStore, IngestResult, MissingResult } from "./store.ts";
import { isAdvanced, isProtected, type Danmaku, type Source } from "../types.ts";

interface Row extends Danmaku {
  source: Source;
  firstSeen: number;
  rtSeen: number | null;
  missingSince: number | null;
  miss: number;
  hits: number;
  lp: number;
}

/** 内存实现: 测试 / 小任务用 */
export class MemoryStore implements DanmakuStore {
  rows = new Map<number, Map<string, Row>>();
  private of(cid: number) {
    let m = this.rows.get(cid);
    if (!m) this.rows.set(cid, (m = new Map()));
    return m;
  }
  ingest(cid: number, elems: Danmaku[], source: Source, seenAt: number, _batch?: BiliBatch): IngestResult {
    const m = this.of(cid);
    let added = 0,
      advanced = 0;
    for (const d of elems) {
      if (m.has(d.id)) continue;
      m.set(d.id, { ...d, source, firstSeen: seenAt, rtSeen: null, missingSince: null, miss: 0, hits: 0, lp: 0 });
      added++;
      if (isAdvanced(d)) advanced++;
    }
    return { added, advanced };
  }
  latestCtime(cid: number) {
    let mx: number | null = null;
    for (const r of this.of(cid).values()) if (mx === null || r.ctime > mx) mx = r.ctime;
    return mx;
  }
  realtimeReconcile(
    cid: number,
    fromMs: number,
    toMs: number,
    present: Danmaku[],
    roundAt: number,
    prevRoundAt: number | null,
  ): MissingResult {
    const m = this.of(cid);
    const ids = new Set(present.map((d) => d.id));
    let oldest = Infinity;
    for (const d of present) if (!isProtected(d) && d.ctime < oldest) oldest = d.ctime;
    const res = { deleted: 0, evicted: 0, recovered: 0 };
    if (prevRoundAt !== null && present.length) {
      const alive = [...m.values()].filter(
        (r) => r.rtSeen !== null && !r.missingSince && r.progress >= fromMs && r.progress < toMs,
      );
      if (alive.length) {
        const rr = Math.min(0.95, alive.filter((a) => ids.has(a.id)).length / alive.length);
        for (const r of alive) {
          if (ids.has(r.id)) continue;
          r.miss++;
          r.lp += Math.log(1 - rr);
          if (r.lp >= Math.log(1e-5) || r.miss < 4) continue;
          r.missingSince = roundAt;
          if (r.ctime > oldest) res.deleted++;
          else res.evicted++;
        }
      }
    }
    for (const d of present) {
      const r = m.get(d.id)!;
      if (r.missingSince) {
        r.missingSince = null;
        res.recovered++;
      }
      r.rtSeen = roundAt;
      r.miss = 0;
      r.lp = 0;
      r.hits++;
    }
    return res;
  }
}
