import { md5 } from "./md5.ts";

const MIXIN = [
  46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49, 33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41,
  13, 37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4, 22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36, 20, 34,
  44, 52,
];

export function mixinKey(imgKey: string, subKey: string): string {
  const raw = imgKey + subKey;
  return MIXIN.map((i) => raw[i])
    .join("")
    .slice(0, 32);
}

/** WBI 签名: 返回带 w_rid / wts 的 query 串 */
export function signWbi(
  params: Record<string, string | number>,
  key: string,
  wts = Math.floor(Date.now() / 1000),
): string {
  const p: Record<string, string> = {
    ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])),
    wts: String(wts),
  };
  const q = Object.keys(p)
    .sort()
    .map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(p[k].replace(/[!'()*]/g, ""))}`)
    .join("&");
  return `${q}&w_rid=${md5(q + key)}`;
}
