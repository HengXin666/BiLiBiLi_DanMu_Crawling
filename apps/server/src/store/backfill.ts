import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { Resolver, BiliError, type VideoItem } from "@bdc/core";
import type { Engine } from "../engine/index.ts";

/** 在旧版数据目录里找 <cid>_log.log */
function findLog(root: string, cid: number): string | null {
  const name = `${cid}_log.log`;
  const walk = (d: string, depth: number): string | null => {
    if (depth > 4) return null;
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      if (f === name) return p;
      try {
        if (statSync(p).isDirectory()) {
          const r = walk(p, depth + 1);
          if (r) return r;
        }
      } catch {
        /* ignore */
      }
    }
    return null;
  };
  try {
    return existsSync(root) ? walk(root, 0) : null;
  } catch {
    return null;
  }
}

/** 旧版日志: "[2025-08-21 13:16:14] [INFO] 爬取: 2025-08-21 弹幕 1000 (+1000) | 神弹幕 0 (+0)" */
export function parseLegacySteps(text: string): { at: number; date: string; total: number; added: number }[] {
  const out: { at: number; date: string; total: number; added: number }[] = [];
  const re = /^\[(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})\] \[INFO\] 爬取: (\d{4}-\d{2}-\d{2}) 弹幕 (\d+) \(\+(\d+)\)/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)))
    out.push({
      at: Math.floor(Date.parse(`${m[1].replace(" ", "T")}+08:00`) / 1000),
      date: m[2],
      total: +m[3],
      added: +m[4],
    });
  return out;
}

function applyItem(e: Engine, taskId: string, it: VideoItem) {
  const db = e.db;
  const cur = db.prepare("SELECT title, group_id FROM tasks WHERE id=?").get(taskId) as {
    title: string;
    group_id: string | null;
  };
  const title = /^P\d+$/.test(cur.title) || cur.title.startsWith("cid ") ? it.title : cur.title;
  db.prepare(
    "UPDATE tasks SET aid=?, bvid=?, page=?, ep_id=?, title=?, video_title=?, cover=?, duration=?, pubdate=? WHERE id=?",
  ).run(
    it.aid ?? null,
    it.bvid ?? null,
    it.page ?? null,
    it.epId ?? null,
    title,
    it.videoTitle ?? null,
    it.cover ?? null,
    it.duration ?? null,
    it.pubdate ?? null,
    taskId,
  );
  if (cur.group_id && it.cover)
    db.prepare("UPDATE groups SET cover=COALESCE(cover, ?) WHERE id=?").run(it.cover, cur.group_id);
  e.emitTask(taskId);
}

/** 2.x 导入任务的回填: 从旧日志恢复爬取记录, 按 av/BV/标题搜索补全视频信息. 每个任务只试一次. */
export async function backfillAll(e: Engine) {
  const db = e.db;
  const tried: Record<string, number> = e.getSetting("backfillTried", {});
  const legacyDir = e.getSetting<string | null>("legacyDir", null) ?? process.env.BDC_LEGACY_DIR ?? null;
  const rows = db
    .prepare(
      `SELECT t.id, t.cid, t.title, t.bvid, t.cover, t.history, g.title AS gtitle, g.kind AS gkind,
    (SELECT COUNT(*) FROM steps s WHERE s.task_id=t.id) AS nsteps FROM tasks t LEFT JOIN groups g ON g.id=t.group_id`,
    )
    .all() as any[];
  const res = new Resolver(e.client);
  let steps = 0,
    meta = 0;
  for (const r of rows) {
    // 1. 日志
    if (r.gkind === "legacy" && r.nsteps === 0 && legacyDir) {
      const f = findLog(legacyDir, r.cid);
      if (f) {
        const list = parseLegacySteps(readFileSync(f, "utf8"));
        const ins = db.prepare("INSERT INTO steps(task_id,at,date,fetched,added) VALUES(?,?,?,?,?)");
        db.exec("BEGIN");
        for (const s of list) ins.run(r.id, s.at, s.date, null, s.added);
        db.exec("COMMIT");
        if (list.length) {
          const h = JSON.parse(r.history);
          if (!h.requests) {
            h.requests = list.length;
            h.lastRunAt = list.at(-1)!.at;
            db.prepare("UPDATE tasks SET history=? WHERE id=?").run(JSON.stringify(h), r.id);
          }
          steps += list.length;
          e.emitTask(r.id);
        }
      }
    }
    // 2. 视频信息
    if ((!r.cover || !r.bvid) && !tried[r.id]) {
      tried[r.id] = Date.now();
      const text = `${r.gtitle ?? ""} ${r.title}`;
      const aid = Number(text.match(/av(\d+)/i)?.[1]) || undefined;
      const bvid = text.match(/BV[0-9A-Za-z]{10}/)?.[0];
      const kw =
        r.title.match(/《(.+?)》/)?.[1] ?? (r.gtitle ?? "").replace(/^\[导入\]\s*/, "").match(/《(.+?)》/)?.[1];
      try {
        const it = await res.findByCid(r.cid, { aid, bvid, keyword: kw });
        if (it) {
          applyItem(e, r.id, it);
          meta++;
        }
      } catch (err) {
        if (err instanceof BiliError && err.kind === "rate") {
          delete tried[r.id];
          break;
        }
      }
      e.setSetting("backfillTried", tried);
    }
  }
  if (steps || meta)
    e.log(null, "info", `旧数据回填: 恢复 ${steps} 步爬取记录, 补全 ${meta} 个分P 的视频信息 (封面 / BV / 时长)`);
  return { steps, meta };
}

/** 手动关联: 用户贴一个链接, 在里面找到这个 cid 对应的分P, 补全信息 */
export async function linkTask(e: Engine, taskId: string, input: string) {
  const t = e.task(taskId);
  if (!t) throw new BiliError("notfound", "任务不存在");
  const r = await new Resolver(e.client).resolve(input);
  const all = r.groups.flatMap((g) => g.items);
  const hit = all.find((i) => i.cid === t.cid);
  if (!hit)
    throw new BiliError(
      "notfound",
      `这个链接里没有 cid ${t.cid} (共 ${all.length} 个分P). 视频重新转码过的话 cid 会变, 旧 cid 只能保留现有信息.`,
    );
  applyItem(e, taskId, hit);
  return hit;
}
