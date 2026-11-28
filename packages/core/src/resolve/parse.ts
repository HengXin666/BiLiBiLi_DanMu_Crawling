export type Target =
  | { type: "short"; url: string }
  | { type: "video"; bvid?: string; aid?: number; p?: number }
  | { type: "favorite"; mediaId: number }
  | { type: "season"; mid: number; sid: number }
  | { type: "series"; mid: number; sid: number }
  | { type: "bangumi"; ep?: number; ss?: number; md?: number }
  | { type: "cheese"; ep?: number; ss?: number }
  | { type: "cid"; cid: number }
  | { type: "up"; mid: number };

/** 把一段输入 (链接 / 号码) 识别成解析目标. 识别不了返回 null. */
export function parseTarget(input: string): Target | null {
  const s = input.trim();
  if (!s) return null;
  let m: RegExpMatchArray | null;
  if ((m = s.match(/https?:\/\/(?:b23\.tv|bili2233\.cn)\/[\w-]+/i))) return { type: "short", url: m[0] };
  if ((m = s.match(/[?&]fid=(\d+)/)) && /favlist|space\.bilibili/.test(s)) return { type: "favorite", mediaId: +m[1] };
  if ((m = s.match(/medialist\/(?:detail|play)\/ml(\d+)/)) || (m = s.match(/^ml(\d+)$/i)))
    return { type: "favorite", mediaId: +m[1] };
  const mid = s.match(/space\.bilibili\.com\/(\d+)/)?.[1];
  if ((m = s.match(/space\.bilibili\.com\/(\d+)\/lists\/(\d+)\?type=(season|series)/)))
    return { type: m[3] as "season" | "series", mid: +m[1], sid: +m[2] };
  if ((m = s.match(/collectiondetail\?sid=(\d+)/)) && mid) return { type: "season", mid: +mid, sid: +m[1] };
  if ((m = s.match(/seriesdetail\?sid=(\d+)/)) && mid) return { type: "series", mid: +mid, sid: +m[1] };
  if ((m = s.match(/cheese\/play\/(ep|ss)(\d+)/)))
    return m[1] === "ep" ? { type: "cheese", ep: +m[2] } : { type: "cheese", ss: +m[2] };
  if (mid && /space\.bilibili\.com\/\d+\/?(?:$|[?#]|video|upload|dynamic|search)/.test(s))
    return { type: "up", mid: +mid };
  if ((m = s.match(/^(?:uid|mid|up)[:：=\s]*(\d+)$/i))) return { type: "up", mid: +m[1] };
  if ((m = s.match(/(?:^|[/\s])(ep|ss|md)(\d+)/i))) {
    const k = m[1].toLowerCase(),
      v = +m[2];
    return k === "ep"
      ? { type: "bangumi", ep: v }
      : k === "ss"
        ? { type: "bangumi", ss: v }
        : { type: "bangumi", md: v };
  }
  const p = s.match(/[?&]p=(\d+)/)?.[1];
  if ((m = s.match(/(BV[0-9A-Za-z]{10})/))) return { type: "video", bvid: m[1], p: p ? +p : undefined };
  if ((m = s.match(/(?:^|[/\s])av(\d+)/i))) return { type: "video", aid: +m[1], p: p ? +p : undefined };
  if ((m = s.match(/cid[=:\s]*(\d+)/i))) return { type: "cid", cid: +m[1] };
  return null;
}
