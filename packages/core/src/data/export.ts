import type { Danmaku } from "../types.ts";

// XML 1.0 不允许的控制字符
const BAD = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;
export const xmlEscape = (s: string) =>
  s
    .replace(BAD, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");

export interface XmlOptions {
  includeWeight?: boolean;
  maxlimit?: number;
}

/** B 站标准 XML 弹幕 (兼容 danmaku2ass / 各播放器) */
export function* xmlChunks(cid: number, rows: Iterable<Danmaku>, o: XmlOptions = {}): Generator<string> {
  yield `<?xml version="1.0" encoding="UTF-8"?>\n<i><chatserver>chat.bilibili.com</chatserver><chatid>${cid}</chatid><mission>0</mission><maxlimit>${o.maxlimit ?? 0}</maxlimit><state>0</state><real_name>0</real_name><source>k-v</source>\n`;
  let buf = "";
  for (const d of rows) {
    const p = [(d.progress / 1000).toFixed(5), d.mode, d.fontsize, d.color, d.ctime, d.pool, d.midHash, d.id];
    if (o.includeWeight) p.push(d.weight);
    buf += `<d p="${p.join(",")}">${xmlEscape(d.content)}</d>\n`;
    if (buf.length > 1 << 16) {
      yield buf;
      buf = "";
    }
  }
  yield buf + "</i>\n";
}

export function toXml(cid: number, rows: Iterable<Danmaku>, o: XmlOptions = {}): string {
  return [...xmlChunks(cid, rows, o)].join("");
}

export function* csvChunks(
  rows: Iterable<Danmaku & { source?: number; missingSince?: number | null }>,
): Generator<string> {
  const q = (s: string) => `"${s.replace(/"/g, '""')}"`;
  yield "\uFEFFid,progress_ms,mode,fontsize,color,ctime,pool,mid_hash,weight,attr,source,missing_since,content\n";
  let buf = "";
  for (const d of rows) {
    buf +=
      [
        d.id,
        d.progress,
        d.mode,
        d.fontsize,
        d.color,
        d.ctime,
        d.pool,
        d.midHash,
        d.weight,
        d.attr,
        d.source ?? "",
        d.missingSince ?? "",
        q(d.content),
      ].join(",") + "\n";
    if (buf.length > 1 << 16) {
      yield buf;
      buf = "";
    }
  }
  yield buf;
}
