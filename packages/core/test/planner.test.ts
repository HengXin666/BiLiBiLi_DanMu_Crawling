import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyModel, emptyProfile, learn, planInterval, priorBase, bjHour } from "../src/index.ts";

test("冷启动: 新视频间隔短, 老视频间隔长", () => {
  const now = Date.UTC(2026, 10, 28, 4, 0) / 1000; // 北京 12:00
  const g = emptyProfile();
  const fresh = planInterval({
    model: emptyModel(),
    global: g,
    now,
    pubdate: now - 3600,
    minInterval: 60,
    maxInterval: 86400,
    target: 40,
    jitter: false,
  });
  const old = planInterval({
    model: emptyModel(),
    global: g,
    now,
    pubdate: now - 3 * 365 * 86400,
    minInterval: 60,
    maxInterval: 86400,
    target: 40,
    jitter: false,
  });
  assert.ok(fresh.interval < 1800, `fresh ${fresh.interval}`);
  assert.ok(old.interval > 6 * 3600, `old ${old.interval}`);
  assert.ok(priorBase(now - 3600, now) > priorBase(now - 400 * 86400, now));
});

test("学习: 观测到的到达率收敛, 凌晨间隔比晚高峰长", () => {
  let m = emptyModel();
  const g = emptyProfile();
  const start = Date.UTC(2026, 10, 1, 16, 0) / 1000; // 北京 00:00
  const trueBase = 30;
  const curve = (ts: number) =>
    [
      0.9, 0.7, 0.5, 0.35, 0.3, 0.3, 0.4, 0.55, 0.75, 0.9, 1, 1.1, 1.3, 1.25, 1.05, 1, 1, 1.05, 1.15, 1.35, 1.5, 1.55,
      1.45, 1.2,
    ][bjHour(ts)];
  let t = start,
    rounds = 0;
  while (t < start + 14 * 86400) {
    const p = planInterval({
      model: m,
      global: g,
      now: t,
      minInterval: 120,
      maxInterval: 86400,
      target: 40,
      jitter: false,
    });
    const to = t + p.interval;
    let lam = 0;
    for (let x = t; x < to; x += 300) lam += (trueBase * curve(x) * 300) / 3600;
    m = learn(m, g, Math.round(lam), t, to);
    t = to;
    rounds++;
  }
  assert.ok(Math.abs(m.base - trueBase) / trueBase < 0.35, `base ${m.base}`);
  const night = planInterval({
    model: m,
    global: g,
    now: Date.UTC(2026, 10, 20, 20, 0) / 1000,
    minInterval: 120,
    maxInterval: 86400,
    target: 40,
    jitter: false,
  }); // 北京 04:00
  const peak = planInterval({
    model: m,
    global: g,
    now: Date.UTC(2026, 10, 20, 12, 0) / 1000,
    minInterval: 120,
    maxInterval: 86400,
    target: 40,
    jitter: false,
  }); // 北京 20:00
  assert.ok(night.interval > peak.interval * 1.8, `night ${night.interval} peak ${peak.interval}`);
  const fixed = (14 * 86400) / 600;
  console.log(
    `14 天自适应 ${rounds} 轮 (固定 10 分钟需要 ${fixed} 轮), base=${m.base.toFixed(1)}, 凌晨 ${Math.round(night.interval / 60)} 分钟, 晚高峰 ${Math.round(peak.interval / 60)} 分钟`,
  );
});
