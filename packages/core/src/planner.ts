/**
 * 实时监听的 "智能间隔".
 *
 * 目标: 在尽量少的请求下, 让每一轮之间新发送的弹幕数维持在一个安全量 (target),
 * 这样即使弹幕池满了开始挤出旧弹幕 / 系统刷盘, 两轮之间也来不及丢东西.
 *
 * 模型: 新弹幕到达率 λ(t) = base × hourly[北京时间小时] × weekday[周几] (单位: 条/小时)
 *   - base: 这个视频自己的到达率, 按观测 EWMA 学习; 冷启动按视频发布时长给先验 (新视频高, 老视频低)
 *   - hourly: 24 小时的时段系数 (均值为 1), 先用全局 (所有视频合起来学到的) 曲线, 本视频样本够多后混合自己的
 *   - weekday: 7 天的系数 (周末通常更高), 同样学习
 * 间隔: 找最大的 Δ, 使得 ∫[now, now+Δ] λ(t) dt ≤ target  (按 10 分钟步长积分, 会提前为午间/晚间高峰收紧)
 * 再叠加: 最近发现删除 → 上限收紧; 全局请求预算超了 → 统一放大; 随机抖动 ±10% 打散同一时刻.
 */

export interface RateModel {
  /** 视频自身基础到达率 (条/小时, 已去掉时段与星期影响) */
  base: number;
  /** 本视频 24 小时系数 (均值 1) */
  hourly: number[];
  weekday: number[];
  /** 已学习的观测数 */
  samples: number;
  /** 最近一次看到新发送弹幕 (unix 秒) */
  lastFreshAt?: number;
  /** 最近一次检测到删除 (unix 秒) */
  lastDeletedAt?: number;
}

export interface GlobalProfile { hourly: number[]; weekday: number[]; samples: number }

const ones = (n: number) => Array.from({ length: n }, () => 1);
/** 没有任何数据时的经验曲线: 凌晨 3-7 点最低, 午饭 12-13 点和晚上 19-23 点最高 */
export const DEFAULT_HOURLY = [0.9, 0.7, 0.5, 0.35, 0.3, 0.3, 0.4, 0.55, 0.75, 0.9, 1.0, 1.1, 1.3, 1.25, 1.05, 1.0, 1.0, 1.05, 1.15, 1.35, 1.5, 1.55, 1.45, 1.2];
export const DEFAULT_WEEKDAY = [1.15, 0.95, 0.95, 0.95, 0.95, 1.0, 1.15]; // 周日..周六

export const emptyModel = (): RateModel => ({ base: 0, hourly: ones(24), weekday: ones(7), samples: 0 });
export const emptyProfile = (): GlobalProfile => ({ hourly: [...DEFAULT_HOURLY], weekday: [...DEFAULT_WEEKDAY], samples: 0 });

const BJ = 8 * 3600;
export const bjHour = (ts: number) => Math.floor(((ts + BJ) % 86400) / 3600);
export const bjWeekday = (ts: number) => (Math.floor((ts + BJ) / 86400) + 4) % 7; // 1970-01-01 是周四

function normalize(a: number[]): number[] {
  const m = a.reduce((x, y) => x + y, 0) / a.length || 1;
  return a.map((v) => Math.max(0.05, v / m));
}

/** 冷启动先验: 按发布时长 */
export function priorBase(pubdate: number | undefined, now: number, biliCount?: number): number {
  const age = pubdate ? Math.max(0, now - pubdate) / 86400 : 365 * 3;
  let r = age < 1 ? 300 : age < 3 ? 120 : age < 7 ? 50 : age < 30 ? 15 : age < 180 ? 4 : age < 365 * 2 ? 1.5 : 0.6;
  // B 站显示数很少的视频, 基本不会突然热起来
  if (biliCount !== undefined && biliCount < 200) r = Math.min(r, 5);
  return r;
}

/** 某一时刻的综合系数 */
export function factorAt(ts: number, m: RateModel, g: GlobalProfile): number {
  // 本视频样本越多越信自己的曲线
  const w = Math.min(0.8, m.samples / 60);
  const h = bjHour(ts), d = bjWeekday(ts);
  const hf = (1 - w) * g.hourly[h] + w * m.hourly[h];
  const df = (1 - w) * g.weekday[d] + w * m.weekday[d];
  return Math.max(0.05, hf * df);
}

/** 期间 [from, to] 的平均系数 (10 分钟步长) */
export function meanFactor(from: number, to: number, m: RateModel, g: GlobalProfile): number {
  const step = 600;
  let s = 0, n = 0;
  for (let t = from; t < to; t += step) { s += factorAt(t, m, g); n++; }
  return n ? s / n : factorAt(from, m, g);
}

/**
 * 用一轮的观测更新模型.
 * fresh: 上一轮之后新发送的弹幕数; from/to: 这段观测覆盖的时间.
 */
export function learn(m: RateModel, g: GlobalProfile, fresh: number, from: number, to: number, opts: { pubdate?: number; biliCount?: number; deleted?: number } = {}): RateModel {
  const hours = Math.max(1 / 60, (to - from) / 3600);
  const f = meanFactor(from, to, m, g);
  const obsBase = fresh / hours / f;
  const next: RateModel = { ...m, hourly: [...m.hourly], weekday: [...m.weekday] };
  if (m.samples === 0 && m.base === 0) next.base = obsBase > 0 ? obsBase : priorBase(opts.pubdate, to, opts.biliCount) * 0.5;
  else {
    // 观测越长越可信; 下降比上升慢一点 (宁可多请求一次, 不漏弹幕)
    const a = Math.min(0.6, 0.15 + hours * 0.05) * (obsBase < m.base ? 0.6 : 1);
    next.base = (1 - a) * m.base + a * obsBase;
  }
  // 时段学习: 这段时间的实际倍数 vs 基础
  if (next.base > 0.5 && fresh >= 3) {
    const ratio = Math.min(5, Math.max(0.1, fresh / hours / next.base));
    const h = bjHour((from + to) / 2), d = bjWeekday((from + to) / 2);
    next.hourly[h] = 0.85 * next.hourly[h] + 0.15 * ratio;
    next.weekday[d] = 0.92 * next.weekday[d] + 0.08 * ratio;
    next.hourly = normalize(next.hourly);
    next.weekday = normalize(next.weekday);
  }
  next.samples = m.samples + 1;
  if (fresh > 0) next.lastFreshAt = to;
  if (opts.deleted) next.lastDeletedAt = to;
  return next;
}

/** 全局曲线: 合并所有视频的观测 (按条数加权) */
export function learnGlobal(g: GlobalProfile, fresh: number, from: number, to: number, base: number): GlobalProfile {
  if (fresh < 3 || base <= 0) return g;
  const hours = Math.max(1 / 60, (to - from) / 3600);
  const ratio = Math.min(5, Math.max(0.1, fresh / hours / base));
  const h = bjHour((from + to) / 2), d = bjWeekday((from + to) / 2);
  const a = Math.min(0.05, 0.002 * fresh);
  const hourly = [...g.hourly], weekday = [...g.weekday];
  hourly[h] = (1 - a) * hourly[h] + a * ratio * g.hourly[h];
  weekday[d] = (1 - a / 2) * weekday[d] + (a / 2) * ratio * g.weekday[d];
  return { hourly: normalize(hourly), weekday: normalize(weekday), samples: g.samples + 1 };
}

export interface PlanInput {
  model: RateModel;
  global: GlobalProfile;
  now: number;
  pubdate?: number;
  biliCount?: number;
  minInterval: number;
  maxInterval: number;
  /** 两轮之间允许的新弹幕数 */
  target: number;
  /** 全局预算放大系数 (>= 1) */
  loadFactor?: number;
  jitter?: boolean;
}

export interface Plan {
  interval: number;
  /** 预测的到达率 (条/小时, 含时段系数) */
  rateNow: number;
  base: number;
  factor: number;
  reason: string;
}

export function planInterval(p: PlanInput): Plan {
  const m = p.model;
  const base = m.samples === 0 && m.base === 0 ? priorBase(p.pubdate, p.now, p.biliCount) : Math.max(0.01, m.base);
  // 累计到 target 所需的时间 (逐步积分, 高峰来临前会提前收紧)
  let t = p.now, acc = 0;
  const step = 300;
  while (t - p.now < p.maxInterval && acc < p.target) {
    acc += (base * factorAt(t, m, p.global) * step) / 3600;
    t += step;
  }
  let interval = Math.max(p.minInterval, Math.min(p.maxInterval, t - p.now));
  const reasons: string[] = [];
  reasons.push(`预计 ${(base * factorAt(p.now, m, p.global)).toFixed(1)} 条/时`);
  // 最近 24 小时检测到删除: 收紧
  if (m.lastDeletedAt && p.now - m.lastDeletedAt < 86400) {
    const cap = Math.max(p.minInterval, Math.min(interval, 30 * 60));
    if (cap < interval) { interval = cap; reasons.push("近期有删除, 收紧"); }
  }
  if (p.loadFactor && p.loadFactor > 1.01) {
    interval = Math.min(p.maxInterval, interval * p.loadFactor);
    reasons.push(`请求预算紧张 ×${p.loadFactor.toFixed(1)}`);
  }
  if (p.jitter !== false) interval *= 0.9 + Math.random() * 0.2;
  interval = Math.round(Math.max(p.minInterval, Math.min(p.maxInterval, interval)));
  return { interval, rateNow: base * factorAt(p.now, m, p.global), base, factor: factorAt(p.now, m, p.global), reason: reasons.join(", ") };
}

/** 把一个 id 稳定地映射到 [0, period) 内, 用来打散定时任务 */
export function spread(id: string, period: number): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) % Math.max(1, Math.floor(period));
}
