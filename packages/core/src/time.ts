/** B 站历史弹幕按北京时间 (UTC+8) 的自然日划分 */
const BJ = 8 * 3600;

export const nowSec = () => Math.floor(Date.now() / 1000);

/** unix 秒 -> 北京时间 YYYY-MM-DD */
export function bjDate(ts: number): string {
  return new Date((ts + BJ) * 1000).toISOString().slice(0, 10);
}

/** 北京时间 YYYY-MM-DD 00:00 -> unix 秒 */
export function bjDayStart(date: string): number {
  return Math.floor(Date.parse(`${date}T00:00:00Z`) / 1000) - BJ;
}

export function addDays(date: string, n: number): string {
  return bjDate(bjDayStart(date) + n * 86400 + 3600);
}

/** B 站最早的弹幕视频大约在 2009-06 */
export const BILI_EPOCH = bjDayStart("2009-06-01");

export function fmtDuration(sec: number): string {
  sec = Math.max(0, Math.round(sec));
  const h = Math.floor(sec / 3600),
    m = Math.floor((sec % 3600) / 60),
    s = sec % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}

export const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException("aborted", "AbortError"));
    const t = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(new DOMException("aborted", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
