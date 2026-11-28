import type { BiliClient } from "../bili/client.ts";
import { BiliError } from "../bili/errors.ts";
import type { Resolved, ResolvedGroup, VideoItem, SubTarget } from "../types.ts";
import { parseTarget } from "./parse.ts";
import * as up from "./up.ts";

const API = "https://api.bilibili.com";

export interface ResolveProgress {
  /** 当前在做什么, 如 "收藏夹第 3 页" */
  stage: string;
  /** 已解析出的分P总数 */
  found: number;
  /** 本次新增的分P (实时展示用) */
  items?: VideoItem[];
}

export interface ResolverOptions {
  /** 指定用哪个账号解析 (私密收藏夹 / 已购课程需要本人账号) */
  account?: string;
  onProgress?: (p: ResolveProgress) => void;
}

export class Resolver {
  found = 0;
  constructor(
    readonly c: BiliClient,
    readonly signal?: AbortSignal,
    readonly opts: ResolverOptions = {},
  ) {}
  emit(stage: string, items?: VideoItem[]) {
    if (items) this.found += items.length;
    this.opts.onProgress?.({ stage, found: this.found, items });
  }

  async resolveMany(text: string): Promise<Resolved> {
    const lines = text
      .split(/[\n,，\s]+/)
      .map((x) => x.trim())
      .filter(Boolean);
    const results: Resolved[] = [];
    const errors: string[] = [];
    for (const l of lines) {
      this.emit(`解析 ${l.slice(0, 60)}`);
      try {
        results.push(await this.resolve(l));
      } catch (e) {
        errors.push(`${l}: ${e instanceof Error ? e.message : e}`);
      }
    }
    if (results.length === 1 && errors.length === 0) return results[0];
    if (results.length === 0) throw new BiliError("notfound", errors.join("\n") || "没有识别到链接");
    return {
      kind: "batch",
      title: `批量 (${results.length} 个链接)`,
      sourceUrl: lines.join("\n"),
      groups: results.flatMap((r) =>
        r.groups.map((g) => ({
          ...g,
          key: `${r.sourceUrl}#${g.key}`,
          title: results.length > 1 ? `${r.title} · ${g.title}` : g.title,
        })),
      ),
      hints: [...results.flatMap((r) => r.hints ?? []), ...errors.map((e) => `解析失败: ${e}`)],
    };
  }

  async resolve(input: string): Promise<Resolved> {
    let t = parseTarget(input);
    if (!t) throw new BiliError("notfound", "无法识别的链接");
    if (t.type === "short") {
      const real = await this.c.expandShortLink(t.url);
      t = parseTarget(real);
      if (!t || t.type === "short") throw new BiliError("notfound", `短链展开后无法识别: ${real}`);
      input = real;
    }
    switch (t.type) {
      case "video":
        return this.video(t, input);
      case "favorite":
        return this.favorite(t.mediaId, input);
      case "season":
        return this.season(t.mid, t.sid, input);
      case "series":
        return this.series(t.mid, t.sid, input);
      case "bangumi":
        return this.bangumi(t, input);
      case "cheese":
        return this.cheese(t, input);
      case "up":
        return this.up(t.mid, input);
      case "cid":
        return {
          kind: "cid",
          title: `cid ${t.cid}`,
          sourceUrl: input,
          groups: [{ key: "cid", title: "直接输入的 cid", items: [{ cid: t.cid, title: `cid ${t.cid}` }] }],
        };
    }
  }

  get o() {
    return this.opts.account
      ? { signal: this.signal, account: this.opts.account }
      : { signal: this.signal, auth: "anon" as const };
  }

  async pagelist(bvid: string): Promise<VideoItem[]> {
    const d = await this.c.json<any[]>(`${API}/x/player/pagelist?bvid=${bvid}`, this.o);
    return (d ?? []).map((p) => ({
      cid: p.cid,
      page: p.page,
      title: p.part || `P${p.page}`,
      duration: p.duration,
      bvid,
    }));
  }

  async video(t: { bvid?: string; aid?: number; p?: number }, sourceUrl: string): Promise<Resolved> {
    const q = t.bvid ? `bvid=${t.bvid}` : `aid=${t.aid}`;
    const d = await this.c.json<any>(`${API}/x/web-interface/view?${q}`, this.o);
    if (d.redirect_url && /bangumi\/play\/ep(\d+)/.test(d.redirect_url)) {
      return this.bangumi({ ep: +d.redirect_url.match(/ep(\d+)/)[1] }, sourceUrl);
    }
    const pages: VideoItem[] = (d.pages ?? []).map((p: any) => ({
      cid: p.cid,
      page: p.page,
      title: d.pages.length > 1 ? `P${p.page} ${p.part}` : d.title,
      duration: p.duration,
      bvid: d.bvid,
      aid: d.aid,
      videoTitle: d.title,
      cover: d.pic,
      pubdate: d.pubdate,
      ownerMid: d.owner?.mid,
      ownerName: d.owner?.name,
    }));
    const groups: ResolvedGroup[] = [
      { key: `video:${d.bvid}`, title: pages.length > 1 ? `分P (${pages.length})` : "本视频", items: pages },
    ];
    this.emit(`视频「${d.title}」`, pages);
    const hints: string[] = [];
    const season = d.ugc_season;
    if (season?.sections?.length) {
      const items = this.seasonItems(season);
      if (items.length > 1) {
        groups.push({ key: `season:${season.id}`, title: `所属合集「${season.title}」(${items.length})`, items });
        hints.push(`该视频属于合集「${season.title}」, 共 ${items.length} 个分P, 可以一并勾选`);
      }
    }
    return {
      kind: "video",
      title: d.title,
      cover: d.pic,
      sourceUrl,
      groups,
      hints,
      subscribe: { type: "video", bvid: d.bvid },
    };
  }

  seasonItems(season: any): VideoItem[] {
    const items: VideoItem[] = [];
    for (const sec of season.sections ?? []) {
      for (const ep of sec.episodes ?? []) {
        const pages: any[] = ep.pages?.length
          ? ep.pages
          : [ep.page ?? { cid: ep.cid, part: ep.title, page: 1, duration: ep.arc?.duration }];
        for (const p of pages) {
          items.push({
            cid: p.cid,
            page: p.page ?? 1,
            bvid: ep.bvid,
            aid: ep.aid,
            cover: ep.arc?.pic,
            title: pages.length > 1 ? `P${p.page} ${p.part}` : ep.title,
            duration: p.duration ?? ep.arc?.duration,
            videoTitle: ep.title,
            pubdate: ep.arc?.pubdate,
          });
        }
      }
    }
    return items;
  }

  /** 稿件列表 (bvid + 分P数) -> 逐个展开分P */
  async expand(
    list: {
      bvid: string;
      aid?: number;
      title: string;
      page?: number;
      firstCid?: number;
      duration?: number;
      cover?: string;
      pubdate?: number;
    }[],
  ): Promise<VideoItem[]> {
    const out: VideoItem[] = [];
    for (const v of list) {
      if ((v.page ?? 1) <= 1 && v.firstCid) {
        const it = {
          cid: v.firstCid,
          page: 1,
          bvid: v.bvid,
          aid: v.aid,
          title: v.title,
          duration: v.duration,
          videoTitle: v.title,
          cover: v.cover,
          pubdate: v.pubdate,
        };
        out.push(it);
        this.emit(`「${v.title}」`, [it]);
        continue;
      }
      try {
        this.emit(`展开多P「${v.title}」`);
        const ps = await this.pagelist(v.bvid);
        const add = ps.map((p) => ({
          ...p,
          aid: v.aid,
          videoTitle: v.title,
          cover: v.cover,
          pubdate: v.pubdate,
          title: ps.length > 1 ? `P${p.page} ${p.title}` : v.title,
        }));
        out.push(...add);
        this.emit(`「${v.title}」${ps.length} 个分P`, add);
      } catch (e) {
        if (e instanceof BiliError && e.kind === "aborted") throw e;
      }
    }
    return out;
  }

  async favorite(mediaId: number, sourceUrl: string): Promise<Resolved> {
    let pn = 1,
      title = `收藏夹 ${mediaId}`,
      cover: string | undefined,
      upper = "";
    const list: Parameters<Resolver["expand"]>[0] = [];
    let skipped = 0;
    for (;;) {
      this.emit(`收藏夹第 ${pn} 页`);
      const d = await this.c.json<any>(
        `${API}/x/v3/fav/resource/list?media_id=${mediaId}&pn=${pn}&ps=20&platform=web&order=mtime`,
        this.o,
      );
      if (pn === 1) {
        title = d.info?.title ?? title;
        cover = d.info?.cover;
        upper = d.info?.upper?.name ?? "";
      }
      for (const m of d.medias ?? []) {
        if (m.type !== 2 || m.attr === 9 || m.attr === 1 || !m.bvid) {
          skipped++;
          continue;
        }
        list.push({
          bvid: m.bvid,
          aid: m.id,
          title: m.title,
          page: m.page,
          firstCid: m.ugc?.first_cid,
          duration: m.duration,
          cover: m.cover,
          pubdate: m.pubtime,
        });
      }
      if (!d.has_more) break;
      pn++;
    }
    const items = await this.expand(list);
    return {
      kind: "favorite",
      title: upper ? `${title} (${upper})` : title,
      cover,
      sourceUrl,
      groups: [{ key: `fav:${mediaId}`, title: `收藏夹「${title}」(${list.length} 个稿件)`, items }],
      hints: skipped ? [`跳过了 ${skipped} 个失效/非视频条目`] : [],
      subscribe: { type: "favorite", mediaId },
    };
  }

  async season(mid: number, sid: number, sourceUrl: string): Promise<Resolved> {
    let page = 1,
      name = `合集 ${sid}`,
      cover: string | undefined;
    const arcs: any[] = [];
    for (;;) {
      const d = await this.c.json<any>(
        `${API}/x/polymer/web-space/seasons_archives_list?mid=${mid}&season_id=${sid}&sort_reverse=false&page_num=${page}&page_size=100`,
        this.o,
      );
      if (page === 1) {
        name = d.meta?.name ?? name;
        cover = d.meta?.cover;
      }
      arcs.push(...(d.archives ?? []));
      const total = d.page?.total ?? arcs.length;
      if (arcs.length >= total || !d.archives?.length) break;
      page++;
    }
    // 任意一个稿件的 view 里带完整的 ugc_season (含每集 cid), 一次请求拿全
    let items: VideoItem[] = [];
    if (arcs.length) {
      try {
        const v = await this.c.json<any>(`${API}/x/web-interface/view?bvid=${arcs[0].bvid}`, this.o);
        if (v.ugc_season?.id === sid) items = this.seasonItems(v.ugc_season);
      } catch {
        /* 回退到逐个 pagelist */
      }
      if (items.length) this.emit(`合集「${name}」`, items);
      else
        items = await this.expand(
          arcs.map((a) => ({
            bvid: a.bvid,
            aid: a.aid,
            title: a.title,
            duration: a.duration,
            cover: a.pic,
            pubdate: a.pubdate,
          })),
        );
    }
    return {
      kind: "season",
      title: name,
      cover,
      sourceUrl,
      groups: [{ key: `season:${sid}`, title: `合集「${name}」(${arcs.length} 个稿件)`, items }],
      subscribe: { type: "season", mid, sid },
    };
  }

  async series(mid: number, sid: number, sourceUrl: string): Promise<Resolved> {
    let name = `系列 ${sid}`;
    try {
      const m = await this.c.json<any>(`${API}/x/series/series?series_id=${sid}`, this.o);
      name = m.meta?.name ?? name;
    } catch {
      /* 名字拿不到不影响 */
    }
    let pn = 1;
    const arcs: any[] = [];
    for (;;) {
      const d = await this.c.json<any>(
        `${API}/x/series/archives?mid=${mid}&series_id=${sid}&only_normal=true&sort=asc&pn=${pn}&ps=100`,
        this.o,
      );
      arcs.push(...(d.archives ?? []));
      if (arcs.length >= (d.page?.total ?? 0) || !d.archives?.length) break;
      pn++;
    }
    const items = await this.expand(
      arcs.map((a) => ({
        bvid: a.bvid,
        aid: a.aid,
        title: a.title,
        duration: a.duration,
        cover: a.pic,
        pubdate: a.pubdate,
      })),
    );
    return {
      kind: "series",
      title: name,
      sourceUrl,
      groups: [{ key: `series:${sid}`, title: `系列「${name}」(${arcs.length} 个稿件)`, items }],
      subscribe: { type: "series", mid, sid },
    };
  }

  async bangumi(t: { ep?: number; ss?: number; md?: number }, sourceUrl: string): Promise<Resolved> {
    let ss = t.ss;
    if (t.md) {
      const r = await this.c.json<any>(`${API}/pgc/review/user?media_id=${t.md}`, this.o);
      ss = r.media?.season_id;
    }
    const q = t.ep ? `ep_id=${t.ep}` : `season_id=${ss}`;
    const r = await this.c.json<any>(`${API}/pgc/view/web/season?${q}`, this.o);
    const toItem = (e: any): VideoItem => ({
      cid: e.cid,
      aid: e.aid,
      bvid: e.bvid,
      epId: e.id ?? e.ep_id,
      cover: e.cover,
      title:
        [e.show_title ?? (e.title ? `第${e.title}话` : ""), e.long_title].filter(Boolean).join(" ") || String(e.id),
      duration: e.duration ? Math.round(e.duration / 1000) : undefined,
      videoTitle: r.title,
      pubdate: e.pub_time,
    });
    const groups: ResolvedGroup[] = [
      { key: `pgc:${r.season_id}`, title: `正片 (${r.episodes?.length ?? 0})`, items: (r.episodes ?? []).map(toItem) },
    ];
    this.emit(`番剧「${r.title}」`, groups[0].items);
    for (const sec of r.section ?? []) {
      if (sec.episodes?.length)
        groups.push({
          key: `pgc:${r.season_id}:${sec.id}`,
          title: `${sec.title} (${sec.episodes.length})`,
          items: sec.episodes.map(toItem),
        });
    }
    return {
      kind: "bangumi",
      title: r.title,
      cover: r.cover,
      sourceUrl,
      groups,
      subscribe: { type: "bangumi", ss: r.season_id },
    };
  }

  async cheese(t: { ep?: number; ss?: number }, sourceUrl: string): Promise<Resolved> {
    const q = t.ep ? `ep_id=${t.ep}` : `season_id=${t.ss}`;
    const d = await this.c.json<any>(`${API}/pugv/view/web/season?${q}`, this.o);
    const items: VideoItem[] = (d.episodes ?? []).map((e: any) => ({
      cid: e.cid,
      aid: e.aid,
      epId: e.id,
      title: e.title,
      duration: e.duration,
      videoTitle: d.title,
      cover: e.cover,
    }));
    return {
      kind: "cheese",
      title: d.title,
      cover: d.cover,
      sourceUrl,
      groups: [{ key: `cheese:${d.season_id}`, title: `课程 (${items.length})`, items }],
      hints: ["付费课程需要用已购买的账号登录才能拿到弹幕"],
    };
  }

  /* ---------------- UP 主 ---------------- */

  upArchives(
    mid: number,
    opts: { limit?: number; stopAt?: Set<string> } = {},
  ): Promise<{
    name: string;
    face?: string;
    arcs: { bvid: string; aid: number; title: string; cover: string; pubdate: number; duration?: number }[];
  }> {
    return up.upArchives(this, mid, opts);
  }

  up(mid: number, sourceUrl: string, limit?: number): Promise<Resolved> {
    return up.up(this, mid, sourceUrl, limit);
  }

  followings(
    mid: number,
    pn = 1,
  ): Promise<{ total: number; list: { mid: number; name: string; face: string; sign: string }[] }> {
    return up.followings(this, mid, pn);
  }

  scan(t: SubTarget, known: Set<string>): Promise<{ title: string; items: VideoItem[] }> {
    return up.scan(this, t, known);
  }

  findByCid(cid: number, hints: { aid?: number; bvid?: string; keyword?: string }): Promise<VideoItem | null> {
    return up.findByCid(this, cid, hints);
  }
}
