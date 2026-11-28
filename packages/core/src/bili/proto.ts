/**
 * 极简 protobuf wire 解码器, 只覆盖弹幕用到的几个消息.
 * 不引第三方库: 浏览器 (油猴/前端) 和 Node (服务端/Actions) 共用, 体积几 KB.
 * 字段号来自 legacy/py/src/api/pb/dm.proto (bilibili.community.service.dm.v1).
 */
import type { Danmaku } from "../types.ts";

class Reader {
  pos = 0;
  constructor(readonly buf: Uint8Array) {}
  get eof() {
    return this.pos >= this.buf.length;
  }
  varint(): bigint {
    let result = 0n,
      shift = 0n;
    for (;;) {
      if (this.pos >= this.buf.length) throw new Error("protobuf: varint 越界");
      const b = this.buf[this.pos++];
      result |= BigInt(b & 0x7f) << shift;
      if ((b & 0x80) === 0) return result;
      shift += 7n;
      if (shift > 70n) throw new Error("protobuf: varint 过长");
    }
  }
  /** 小于 2^53 的 varint 走 number 快速路径 */
  int(): number {
    let result = 0,
      mul = 1;
    for (let i = 0; i < 8; i++) {
      const b = this.buf[this.pos++];
      if (b === undefined) throw new Error("protobuf: varint 越界");
      result += (b & 0x7f) * mul;
      if ((b & 0x80) === 0) return result;
      mul *= 128;
    }
    // 太长, 回退
    this.pos -= 8;
    return Number(BigInt.asIntN(64, this.varint()));
  }
  bytes(): Uint8Array {
    const len = this.int();
    const end = this.pos + len;
    if (end > this.buf.length) throw new Error("protobuf: length 越界");
    const out = this.buf.subarray(this.pos, end);
    this.pos = end;
    return out;
  }
  skip(wire: number) {
    switch (wire) {
      case 0:
        this.varint();
        break;
      case 1:
        this.pos += 8;
        break;
      case 2: {
        const len = this.int();
        this.pos += len;
        break;
      }
      case 5:
        this.pos += 4;
        break;
      default:
        throw new Error(`protobuf: 未知 wire type ${wire}`);
    }
  }
  tag(): [number, number] {
    const t = this.int();
    return [Math.floor(t / 8), t & 7];
  }
}

const utf8 = new TextDecoder("utf-8");
const str = (r: Reader) => utf8.decode(r.bytes());

function decodeElem(buf: Uint8Array): Danmaku {
  const r = new Reader(buf);
  const d: Danmaku = {
    id: "",
    progress: 0,
    mode: 1,
    fontsize: 25,
    color: 16777215,
    midHash: "",
    content: "",
    ctime: 0,
    weight: 0,
    action: "",
    pool: 0,
    attr: 0,
  };
  let idNum: bigint | null = null;
  while (!r.eof) {
    const [f, w] = r.tag();
    switch (f) {
      case 1:
        idNum = r.varint();
        break;
      case 2:
        d.progress = r.int();
        break;
      case 3:
        d.mode = r.int();
        break;
      case 4:
        d.fontsize = r.int();
        break;
      case 5:
        d.color = r.int();
        break;
      case 6:
        d.midHash = str(r);
        break;
      case 7:
        d.content = str(r);
        break;
      case 8:
        d.ctime = r.int();
        break;
      case 9:
        d.weight = r.int();
        break;
      case 10:
        d.action = str(r);
        break;
      case 11:
        d.pool = r.int();
        break;
      case 12:
        d.id = str(r);
        break;
      case 13:
        d.attr = r.int();
        break;
      case 22:
        d.animation = str(r) || undefined;
        break;
      case 24: {
        const c = r.int();
        if (c) d.colorful = c;
        break;
      }
      default:
        r.skip(w);
    }
  }
  if (!d.id && idNum !== null) d.id = idNum.toString();
  return d;
}

/** DmSegMobileReply: 实时分段包 / 历史包 / BAS 专包 都是这个结构 */
export function decodeSegReply(buf: Uint8Array): Danmaku[] {
  const r = new Reader(buf);
  const out: Danmaku[] = [];
  while (!r.eof) {
    const [f, w] = r.tag();
    if (f === 1 && w === 2) out.push(decodeElem(r.bytes()));
    else r.skip(w);
  }
  return out;
}

export interface CommandDm {
  id: string;
  mid: number;
  command: string;
  content: string;
  progress: number;
  ctime: string;
  extra: string;
}

export interface WebViewReply {
  state: number;
  segPageSize: number; // 一个分段的毫秒数 (一般 360000)
  segTotal: number; // 分段总数
  specialDms: string[]; // BAS / 代码弹幕专包 url
  count: number; // B 站显示的弹幕总数
  commandDms: CommandDm[];
}

function decodeCommand(buf: Uint8Array): CommandDm {
  const r = new Reader(buf);
  const c: CommandDm = { id: "", mid: 0, command: "", content: "", progress: 0, ctime: "", extra: "" };
  let idNum: bigint | null = null;
  while (!r.eof) {
    const [f, w] = r.tag();
    switch (f) {
      case 1:
        idNum = r.varint();
        break;
      case 3:
        c.mid = r.int();
        break;
      case 4:
        c.command = str(r);
        break;
      case 5:
        c.content = str(r);
        break;
      case 6:
        c.progress = r.int();
        break;
      case 7:
        c.ctime = str(r);
        break;
      case 9:
        c.extra = str(r);
        break;
      case 10:
        c.id = str(r);
        break;
      default:
        r.skip(w);
    }
  }
  if (!c.id && idNum !== null) c.id = idNum.toString();
  return c;
}

export function decodeWebView(buf: Uint8Array): WebViewReply {
  const r = new Reader(buf);
  const v: WebViewReply = { state: 0, segPageSize: 360000, segTotal: 0, specialDms: [], count: 0, commandDms: [] };
  while (!r.eof) {
    const [f, w] = r.tag();
    switch (f) {
      case 1:
        v.state = r.int();
        break;
      case 4: {
        const s = new Reader(r.bytes());
        while (!s.eof) {
          const [sf, sw] = s.tag();
          if (sf === 1) v.segPageSize = s.int();
          else if (sf === 2) v.segTotal = s.int();
          else s.skip(sw);
        }
        break;
      }
      case 6:
        v.specialDms.push(str(r));
        break;
      case 8:
        v.count = r.int();
        break;
      case 9:
        v.commandDms.push(decodeCommand(r.bytes()));
        break;
      default:
        r.skip(w);
    }
  }
  return v;
}

/* ---------- 编码 (只给测试用: 构造样本响应) ---------- */
function encVarint(n: bigint | number, out: number[]) {
  let v = BigInt.asUintN(64, BigInt(n));
  while (v >= 0x80n) {
    out.push(Number(v & 0x7fn) | 0x80);
    v >>= 7n;
  }
  out.push(Number(v));
}
function encStr(f: number, s: string, out: number[]) {
  const b = new TextEncoder().encode(s);
  encVarint(f * 8 + 2, out);
  encVarint(b.length, out);
  out.push(...b);
}
function encInt(f: number, n: number | bigint, out: number[]) {
  encVarint(f * 8, out);
  encVarint(n, out);
}

export function encodeSegReply(elems: Danmaku[]): Uint8Array {
  const out: number[] = [];
  for (const d of elems) {
    const e: number[] = [];
    encInt(1, BigInt(d.id), e);
    encInt(2, d.progress, e);
    encInt(3, d.mode, e);
    encInt(4, d.fontsize, e);
    encInt(5, d.color, e);
    encStr(6, d.midHash, e);
    encStr(7, d.content, e);
    encInt(8, d.ctime, e);
    if (d.weight) encInt(9, d.weight, e);
    encInt(11, d.pool, e);
    encStr(12, d.id, e);
    if (d.attr) encInt(13, d.attr, e);
    encVarint(1 * 8 + 2, out);
    encVarint(e.length, out);
    out.push(...e);
  }
  return new Uint8Array(out);
}
