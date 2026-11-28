import { BiliError } from "../bili/errors.ts";
import type { Resolved, VideoItem, SubTarget } from "../types.ts";

const API = "https://api.bilibili.com";

import type { Resolver } from "./resolver.ts";

/** UP 主投稿列表 (新 → 旧), stopAt 里的 bvid 出现就停 (订阅增量扫描用) */
export async function upArchives(
  e: Resolver,
  mid: number,
  opts: { limit?: number; stopAt?: Set<string> } = {},
): Promise<{
  name: string;
  face?: string;
  arcs: { bvid: string; aid: number; title: string; cover: string; pubdate: number; duration?: number }[];
}> {
  const arcs: { bvid: string; aid: number; title: string; cover: string; pubdate: number; duration?: number }[] = [];
  let name = `UP ${mid}`,
    face: string | undefined;
  const dur = (s: string) => s?.split(":").reduce((a, b) => a * 60 + Number(b), 0);
  for (let pn = 1; pn < 400; pn++) {
    e.emit(`UP 主投稿第 ${pn} 页`);
    // x/space/arc/list 不需要 WBI 签名; 失败时退回 wbi/arc/search
    let page: {
      bvid: string;
      aid: number;
      title: string;
      cover: string;
      pubdate: number;
      duration?: number;
      author?: string;
    }[] = [];
    let count = 0;
    try {
      const d = await e.c.json<any>(`${API}/x/space/arc/list?mid=${mid}&pn=${pn}&ps=50&order=pubdate`, {
        ...e.o,
        retries: 1,
      });
      page = (d?.archives ?? []).map((v: any) => ({
        bvid: v.bvid,
        aid: v.aid,
        title: v.title,
        cover: v.pic,
        pubdate: v.pubdate,
        duration: v.duration,
        author: v.author?.name,
      }));
      count = d?.page?.count ?? 0;
    } catch (ex) {
      if (ex instanceof BiliError && ex.kind === "aborted") throw ex;
      const d = await e.c.jsonWbi<any>(
        `${API}/x/space/wbi/arc/search`,
        { mid, ps: 50, pn, order: "pubdate", platform: "web", web_location: 1550101 },
        { ...e.o, retries: 1 },
      );
      page = (d?.list?.vlist ?? []).map((v: any) => ({
        bvid: v.bvid,
        aid: v.aid,
        title: v.title,
        cover: v.pic,
        pubdate: v.created,
        duration: dur(v.length),
        author: v.author,
      }));
      count = d?.page?.count ?? 0;
    }
    if (pn === 1 && page[0]?.author) name = page[0].author;
    let stop = false;
    for (const v of page) {
      if (opts.stopAt?.has(v.bvid)) {
        stop = true;
        break;
      }
      const { author: _a, ...arc } = v;
      arcs.push(arc);
      if (opts.limit && arcs.length >= opts.limit) {
        stop = true;
        break;
      }
    }
    if (stop || page.length < 50 || arcs.length >= count) break;
  }
  try {
    const card = await e.c.json<any>(`${API}/x/web-interface/card?mid=${mid}`, e.o);
    name = card?.card?.name ?? name;
    face = card?.card?.face;
  } catch {
    /* 名字拿不到不影响 */
  }
  return { name, face, arcs };
}

export async function up(e: Resolver, mid: number, sourceUrl: string, limit?: number): Promise<Resolved> {
  const { name, face, arcs } = await e.upArchives(mid, { limit });
  const items = await e.expand(arcs.map((a) => ({ ...a })));
  return {
    kind: "up",
    title: `UP 主「${name}」`,
    cover: face,
    sourceUrl,
    groups: [
      {
        key: `up:${mid}`,
        title: `全部投稿 (${arcs.length} 个稿件)`,
        items: items.map((i) => ({ ...i, ownerMid: mid, ownerName: name })),
      },
    ],
    subscribe: { type: "up", mid, name },
    hints:
      arcs.length > 200
        ? [`投稿较多 (${arcs.length} 个), 可以只勾选需要的, 或在订阅里选择 "只跟踪以后新发的视频"`]
        : [],
  };
}

/** 我关注的 UP 主 (需要该账号登录) */
export async function followings(
  e: Resolver,
  mid: number,
  pn = 1,
): Promise<{ total: number; list: { mid: number; name: string; face: string; sign: string }[] }> {
  const d = await e.c.json<any>(
    `${API}/x/relation/followings?vmid=${mid}&pn=${pn}&ps=50&order=desc&order_type=attention`,
    e.o,
  );
  return {
    total: d?.total ?? 0,
    list: (d?.list ?? []).map((u: any) => ({ mid: u.mid, name: u.uname, face: u.face, sign: u.sign })),
  };
}

/** 订阅目标的当前内容 (增量): 返回全部条目, 调用方自己和已知集合比较 */
export async function scan(
  e: Resolver,
  t: SubTarget,
  known: Set<string>,
): Promise<{ title: string; items: VideoItem[] }> {
  switch (t.type) {
    case "up": {
      const { name, arcs } = await e.upArchives(t.mid, { stopAt: known.size ? known : undefined });
      return { title: `UP 主「${name}」`, items: await e.expand(arcs) };
    }
    case "video": {
      const r = await e.video({ bvid: t.bvid }, "");
      return { title: r.title, items: r.groups[0].items };
    }
    case "favorite": {
      const r = await e.favorite(t.mediaId, "");
      return { title: r.title, items: r.groups[0].items };
    }
    case "season": {
      const r = await e.season(t.mid, t.sid, "");
      return { title: r.title, items: r.groups[0].items };
    }
    case "series": {
      const r = await e.series(t.mid, t.sid, "");
      return { title: r.title, items: r.groups[0].items };
    }
    case "bangumi": {
      const r = await e.bangumi({ ss: t.ss }, "");
      return { title: r.title, items: r.groups.flatMap((g) => g.items) };
    }
  }
}

/** 根据 cid 反查稿件 (旧版数据回填用): 尝试 aid / bvid / 标题搜索 */
export async function findByCid(
  e: Resolver,
  cid: number,
  hints: { aid?: number; bvid?: string; keyword?: string },
): Promise<VideoItem | null> {
  const tryVideo = async (q: { aid?: number; bvid?: string }) => {
    try {
      const r = await e.video(q, "");
      return r.groups.flatMap((g) => g.items).find((i) => i.cid === cid) ?? null;
    } catch {
      return null;
    }
  };
  if (hints.bvid) {
    const r = await tryVideo({ bvid: hints.bvid });
    if (r) return r;
  }
  if (hints.aid) {
    const r = await tryVideo({ aid: hints.aid });
    if (r) return r;
  }
  if (hints.keyword) {
    for (const type of ["media_bangumi", "media_ft", "video"]) {
      try {
        const d = await e.c.jsonWbi<any>(
          `${API}/x/web-interface/wbi/search/type`,
          { search_type: type, keyword: hints.keyword, page: 1 },
          e.o,
        );
        for (const r of (d?.result ?? []).slice(0, 5)) {
          if (type === "video") {
            const v = await tryVideo({ bvid: r.bvid });
            if (v) return v;
            continue;
          }
          if (!r.season_id) continue;
          const b = await e.bangumi({ ss: r.season_id }, "");
          const hit = b.groups.flatMap((g) => g.items).find((i) => i.cid === cid);
          if (hit) return hit;
        }
      } catch {
        /* 搜索失败就算了 */
      }
    }
  }
  return null;
}
