export const nf = new Intl.NumberFormat("zh-CN");
export const fmtNum = (n: number | null | undefined) => (n == null ? "—" : nf.format(n));
export function fmtCompact(n: number): string {
  if (n >= 1e8) return `${(n / 1e8).toFixed(n >= 1e9 ? 0 : 1)}亿`;
  if (n >= 1e4) return `${(n / 1e4).toFixed(n >= 1e5 ? 0 : 1)}万`;
  return nf.format(Math.round(n));
}
const pad = (n: number) => String(n).padStart(2, "0");
/** unix 秒 -> 北京时间 */
export function fmtTime(sec: number | null | undefined, withTime = true): string {
  if (!sec) return "—";
  const d = new Date((sec + 8 * 3600) * 1000);
  const s = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  return withTime ? `${s} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}` : s;
}
export function fmtAgo(sec: number | null | undefined): string {
  if (!sec) return "—";
  const d = Math.floor(Date.now() / 1000) - sec;
  if (d < 0) return `${fmtDur(-d)}后`;
  if (d < 60) return "刚刚";
  if (d < 3600) return `${Math.floor(d / 60)} 分钟前`;
  if (d < 86400) return `${Math.floor(d / 3600)} 小时前`;
  return `${Math.floor(d / 86400)} 天前`;
}
export function fmtDur(sec: number): string {
  sec = Math.max(0, Math.round(sec));
  if (sec < 60) return `${sec} 秒`;
  if (sec < 3600) return `${Math.floor(sec / 60)} 分钟`;
  if (sec < 86400)
    return `${Math.floor(sec / 3600)} 小时${Math.floor((sec % 3600) / 60) ? ` ${Math.floor((sec % 3600) / 60)} 分` : ""}`;
  return `${Math.floor(sec / 86400)} 天`;
}
export function fmtProgress(ms: number): string {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${pad(s % 60)}`;
}
export const MODE_LABEL: Record<number, string> = {
  1: "滚动",
  2: "滚动",
  3: "滚动",
  4: "底部",
  5: "顶部",
  6: "逆向",
  7: "高级",
  8: "代码",
  9: "BAS",
};
export const hexColor = (c: number) => `#${(c & 0xffffff).toString(16).padStart(6, "0")}`;
