import { useEffect, useMemo, useState } from "react";
import { Link2, QrCode, History, CalendarClock, Radar, ArrowRight, Play, RotateCcw, ShieldAlert } from "lucide-react";
import { emptyModel, emptyProfile, planInterval, DEFAULT_HOURLY, type GlobalProfile } from "@bdc/core";
import { Badge, BarCompare, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Slider, cn } from "../../ui.ts";
import { Flow, type FlowStep } from "../../components/bits.tsx";
import { go } from "../../lib/router.ts";

const STEPS = [
  { key: "link", title: "粘贴链接", desc: "视频 / 合集 / 收藏夹 / UP 主…", icon: Link2 },
  { key: "login", title: "扫码登录", desc: "历史与完整实时池都要登录", icon: QrCode },
  { key: "history", title: "历史后向爬取", desc: "一次爬一个连贯区间", icon: History },
  { key: "gap", title: "补齐到现在", desc: "选了右边界才需要", icon: CalendarClock },
  { key: "monitor", title: "实时监听", desc: "持续守护, 检测删除", icon: Radar },
];

/** 教程: 可点击的流程图 + 每一步的说明和可交互的小演示 */
export default function Guide({ mode, profile, stageCounts }: { mode: "local" | "workflow"; profile?: number[]; stageCounts?: Record<string, number> }) {
  const [sel, setSel] = useState("link");
  const [auto, setAuto] = useState(true);
  useEffect(() => {
    if (!auto) return;
    const h = setInterval(() => setSel((k) => STEPS[(STEPS.findIndex((s) => s.key === k) + 1) % STEPS.length].key), 9000);
    return () => clearInterval(h);
  }, [auto]);
  const idx = STEPS.findIndex((s) => s.key === sel);
  const steps: FlowStep[] = STEPS.map((s, i) => ({ key: s.key, title: s.title, desc: s.desc, state: i < idx ? "done" : i === idx ? "active" : "pending" }));
  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">一条弹幕从链接到被守护 <Badge variant="secondary">点任意一步查看</Badge></CardTitle>
          <CardDescription>历史爬取在前, 实时监听在后. 两者的边界见第 4 步.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <Flow steps={steps} selected={sel} onSelect={(k) => { setSel(k); setAuto(false); }} />
          <div className="min-h-[340px] rounded-2xl border bg-muted/20 p-5">
            {sel === "link" && <StepLink mode={mode} />}
            {sel === "login" && <StepLogin mode={mode} />}
            {sel === "history" && <StepHistory />}
            {sel === "gap" && <StepGap />}
            {sel === "monitor" && <StepMonitor profile={profile} />}
          </div>
          <div className="flex items-center justify-between">
            <Button variant="ghost" size="sm" disabled={idx === 0} onClick={() => { setSel(STEPS[idx - 1].key); setAuto(false); }}>上一步</Button>
            <span className="text-xs text-muted-foreground">{auto ? "自动播放中, 点任意步骤停止" : `第 ${idx + 1} / ${STEPS.length} 步`}</span>
            <Button variant="ghost" size="sm" disabled={idx === STEPS.length - 1} onClick={() => { setSel(STEPS[idx + 1].key); setAuto(false); }}>下一步<ArrowRight className="size-3.5" /></Button>
          </div>
        </CardContent>
      </Card>

      {mode === "local" && stageCounts && (
        <Card>
          <CardHeader><CardTitle>你的任务现在在哪一步</CardTitle></CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-5">
            {[["idle", "未开始"], ["history", "历史爬取中"], ["done", "历史已完成"], ["monitor", "实时监听中"], ["issue", "需要处理"]].map(([k, l]) => (
              <button key={k} onClick={() => go("tasks")} className="rounded-xl border p-3 text-left transition-colors hover:bg-muted">
                <div className="text-xs text-muted-foreground">{l}</div>
                <div className={cn("text-2xl font-semibold tabular", k === "issue" && (stageCounts[k] ?? 0) > 0 && "text-destructive")}>{stageCounts[k] ?? 0}</div>
              </button>
            ))}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader><CardTitle>常见问题</CardTitle></CardHeader>
        <CardContent className="grid gap-4 text-sm leading-6 text-muted-foreground md:grid-cols-2">
          <Faq q="「B站已删除」是什么意思?">B 站那边这条弹幕没了 (被删除 / 被屏蔽词刷掉), <b className="text-foreground">本地一直保留</b>. 导出时可以选择要不要它们.</Faq>
          <Faq q="「挤出」又是什么?">弹幕池有容量上限, 新弹幕会把最旧的挤出去. 被挤出的弹幕在 B 站还能通过历史接口找到一部分, 本地同样保留.</Faq>
          <Faq q="为什么一定要登录?">历史弹幕必须登录; 实时池不登录只返回一小部分 (实测同一视频 1405 条 vs 登录 10714 条). BAS/代码专包也需要登录.</Faq>
          <Faq q="会不会被风控?">每个账号独立限速 (默认每 3-6 秒一次), 实时监听和订阅扫描还有一个全局「每小时请求预算」, 到期的任务会排队并打散, 不会在同一时刻集中请求.</Faq>
          <Faq q="监听了很多视频, 请求会不会爆?">间隔按每个视频的弹幕到达率和时段自动学习: 老视频可能一天一次, 新视频高峰期几分钟一次. 总量超过预算时统一放大间隔.</Faq>
          <Faq q="UP 主出新视频 / 视频补发 P2 怎么办?">新建任务时打开「跟踪新增」或订阅 UP 主, 默认每天扫描一次 (扫描时间按订阅打散到全天), 发现新视频 / 新分P 自动加入同一分组.</Faq>
        </CardContent>
      </Card>
    </div>
  );
}

const Faq = ({ q, children }: { q: string; children: React.ReactNode }) => <div><div className="mb-1 font-medium text-foreground">{q}</div><div>{children}</div></div>;
const Title = ({ icon: I, children }: { icon: React.ComponentType<{ className?: string }>; children: React.ReactNode }) => (
  <div className="mb-3 flex items-center gap-2 text-base font-semibold"><span className="grid size-8 place-items-center rounded-lg bg-[var(--bili-blue)]/10 text-[var(--bili-blue)]"><I className="size-4" /></span>{children}</div>
);

function StepLink({ mode }: { mode: string }) {
  const rows: [string, string, string][] = [
    ["单视频 / 多P", "bilibili.com/video/BV…", "多P 全部列出, 可勾选"],
    ["合集 / 系列", "space.bilibili.com/<mid>/lists/<id>?type=season", "也会提示视频所属的合集"],
    ["收藏夹", "space.bilibili.com/<mid>/favlist?fid=<fid>", "私密收藏夹选自己的账号解析"],
    ["UP 主", "space.bilibili.com/<mid>", "全部投稿, 可订阅以后新发的"],
    ["关注的 UP 主", "新建任务 → 关注的 UP 主", "多选订阅"],
    ["番剧 / 影视 / 课程", "bangumi/play/ss… / ep… / md…", "含 PV 花絮"],
    ["短链 / cid", "b23.tv/… · cid=123", "旧 cid 也能直接爬"],
  ];
  return (
    <div>
      <Title icon={Link2}>贴一个或多个链接, 一行一个</Title>
      <div className="overflow-hidden rounded-xl border text-sm">
        {rows.map(([a, b, c]) => (
          <div key={a} className="grid grid-cols-[8rem_minmax(0,1fr)_12rem] gap-3 border-b px-3 py-2 last:border-0">
            <span className="font-medium">{a}</span><code className="truncate text-xs text-muted-foreground">{b}</code><span className="text-xs text-muted-foreground">{c}</span>
          </div>
        ))}
      </div>
      <p className="mt-3 text-sm text-muted-foreground">解析时会实时列出已找到的分P, 收藏夹 → 稿件 → 分P 三级勾选. {mode === "local" ? "然后选模式: 历史 + 实时监听 (推荐) / 只爬历史 / 只实时监听." : "然后去 GitHub 确认一个预填好的 Issue."}</p>
      {mode === "local" && <Button className="mt-3" size="sm" onClick={() => dispatchEvent(new Event("bdc:new-task"))}><Play className="size-3.5" />现在就新建一个任务</Button>}
    </div>
  );
}

function StepLogin({ mode }: { mode: string }) {
  return (
    <div className="grid gap-6 md:grid-cols-2">
      <div>
        <Title icon={QrCode}>用 B 站 App 扫一下</Title>
        <p className="text-sm leading-6 text-muted-foreground">{mode === "local" ? "在「账号」页生成二维码, 扫码确认即可, 不需要去 F12 复制 SESSDATA. 可以添加多个账号, 速度近似按账号数叠加." : "需要登录时, GitHub Actions 会生成二维码, 「我的请求」页面实时显示. 凭证只在 runner 内存里."}</p>
        {mode === "local" && <Button className="mt-3" size="sm" variant="outline" onClick={() => go("accounts")}>去扫码登录</Button>}
      </div>
      <div className="space-y-3">
        <div className="text-sm font-medium">同一视频同一分段, 实测返回条数</div>
        {[["不登录", 1405, "bg-muted-foreground/40"], ["登录", 10714, "bg-[var(--bili-blue)]"]].map(([l, n, c]) => (
          <div key={l as string}>
            <div className="mb-1 flex justify-between text-xs"><span>{l}</span><span className="tabular">{(n as number).toLocaleString()} 条</span></div>
            <div className="h-3 rounded-full bg-muted"><div className={cn("h-3 rounded-full", c as string)} style={{ width: `${((n as number) / 10714) * 100}%` }} /></div>
          </div>
        ))}
        <p className="text-xs text-muted-foreground">历史弹幕、BAS/代码专包必须登录; 实时池不登录只给一小部分.</p>
      </div>
    </div>
  );
}

/** 后向爬取动画: 一个模拟的弹幕池, 游标按 "最早非保护弹幕" 跳日期 */
function StepHistory() {
  const sim = useMemo(() => {
    // 模拟 120 天, 有几次热潮
    const days = 120;
    const per = Array.from({ length: days }, (_, d) => (d % 37 < 3 ? 90 : d % 11 === 0 ? 25 : (d * 7) % 5));
    const cap = 120;
    const jumps: number[] = [];
    let cur = days - 1;
    while (cur >= 0 && jumps.length < 60) {
      jumps.push(cur);
      // 快照: 从 cur 往前累计 cap 条
      let acc = 0, d = cur;
      while (d >= 0 && acc + per[d] <= cap) { acc += per[d]; d--; }
      const next = d < 0 ? -1 : d >= cur ? cur - 1 : d;
      if (next < 0) break;
      cur = next;
    }
    return { days, per, jumps };
  }, []);
  const [k, setK] = useState(0);
  useEffect(() => { const h = setInterval(() => setK((x) => (x + 1) % (sim.jumps.length + 3)), 700); return () => clearInterval(h); }, [sim.jumps.length]);
  const shown = sim.jumps.slice(0, Math.min(k, sim.jumps.length));
  const max = Math.max(...sim.per);
  return (
    <div>
      <Title icon={History}>从今天往回跳, 而不是一天一天爬</Title>
      <p className="mb-4 text-sm leading-6 text-muted-foreground">请求某一天得到 "那天结束时的弹幕池快照" (池子有上限). 取快照里最早一条非保护弹幕的日期作为下一跳 —— 中间这些天的弹幕都已经在快照里了. 如果仍是同一天 (当天弹幕塞满池子), 就退一天.</p>
      <div className="relative h-28 rounded-xl border bg-background p-2">
        <div className="flex h-full items-end gap-px">
          {sim.per.map((n, d) => (
            <div key={d} className={cn("flex-1 rounded-t-sm transition-colors", shown.includes(d) ? "bg-[var(--bili-blue)]" : "bg-muted-foreground/20")} style={{ height: `${Math.max(3, (n / max) * 100)}%` }} />
          ))}
        </div>
        {shown.length > 0 && <div className="absolute top-1 h-[calc(100%-8px)] w-0.5 bg-[#fb7299] transition-all duration-500" style={{ left: `calc(${((shown.at(-1)! + 0.5) / sim.days) * 100}% )` }} />}
      </div>
      <div className="mt-2 flex justify-between text-xs text-muted-foreground"><span>← 更早</span><span>柱高 = 当天发送量, 蓝色 = 请求过的日期, 粉线 = 游标</span><span>今天 →</span></div>
      <div className="mt-4 grid grid-cols-3 gap-3 text-center">
        <div className="rounded-xl border p-3"><div className="text-xs text-muted-foreground">后向爬取请求</div><div className="text-xl font-semibold tabular">{shown.length}</div></div>
        <div className="rounded-xl border p-3"><div className="text-xs text-muted-foreground">按天爬需要</div><div className="text-xl font-semibold tabular">{sim.days}</div></div>
        <div className="rounded-xl border p-3"><div className="text-xs text-muted-foreground">节省</div><div className="text-xl font-semibold tabular text-success">{shown.length ? Math.round((1 - sim.jumps.length / sim.days) * 100) : 0}%</div></div>
      </div>
    </div>
  );
}

function StepGap() {
  return (
    <div className="space-y-4">
      <Title icon={CalendarClock}>历史是一个连贯区间, 监听会把它打散</Title>
      <div className="space-y-2">
        <div className="text-xs text-muted-foreground">① 历史爬取: 选了区间 [L, R]</div>
        <div className="relative h-8 rounded-lg bg-muted"><div className="absolute inset-y-0 left-[8%] right-[30%] rounded-lg bg-[var(--bili-blue)]/70" /><span className="absolute left-[8%] top-9 text-xs">L</span><span className="absolute right-[30%] top-9 text-xs">R</span><span className="absolute right-0 top-9 text-xs">现在</span></div>
        <div className="pt-4 text-xs text-muted-foreground">② 进入监听前, 自动补齐 R → 现在 (一次补充爬取)</div>
        <div className="relative h-8 rounded-lg bg-muted"><div className="absolute inset-y-0 left-[8%] right-[30%] rounded-l-lg bg-[var(--bili-blue)]/70" /><div className="absolute inset-y-0 left-[70%] right-0 rounded-r-lg bg-[#fb7299]/70" /></div>
        <div className="pt-2 text-xs text-muted-foreground">③ 实时监听: 之后只看实时池, 不断有新弹幕进来, 也有旧的消失</div>
        <div className="relative h-8 overflow-hidden rounded-lg bg-muted">
          <div className="absolute inset-y-0 left-[8%] right-0 bg-[var(--bili-blue)]/70" />
          {Array.from({ length: 22 }, (_, i) => <div key={i} className="absolute inset-y-1 w-1 rounded bg-success" style={{ left: `${72 + i * 1.2}%` }} />)}
        </div>
      </div>
      <div className="flex gap-3 rounded-xl border bg-background p-3 text-sm leading-6">
        <RotateCcw className="mt-1 size-4 shrink-0 text-warning" />
        <div><b>开启监听后, 就不能再做 "补充爬取历史" 了</b>: 补充爬取靠 "本地最新弹幕时间 → 现在" 定区间, 而监听会让本地最新时间一直是 "刚刚", 区间判断不再成立. 监听停了很久又想补全, 用 "从头重爬" (已有弹幕按 id 去重, 不会丢).</div>
      </div>
    </div>
  );
}

function StepMonitor({ profile }: { profile?: number[] }) {
  const [ageDays, setAge] = useState(20);
  const g: GlobalProfile = useMemo(() => ({ ...emptyProfile(), hourly: profile?.length === 24 ? profile : [...DEFAULT_HOURLY] }), [profile]);
  const data = useMemo(() => {
    const day = Date.UTC(2026, 10, 25, 16, 0) / 1000; // 北京 00:00
    const pub = day - ageDays * 86400;
    const plan = (t: number) => planInterval({ model: emptyModel(), global: g, now: t, pubdate: pub, minInterval: 120, maxInterval: 86400, target: 40, jitter: false });
    const rows = Array.from({ length: 24 }, (_, h) => ({ h: `${h}时`, 预计新弹幕: Number(plan(day + h * 3600).rateNow.toFixed(1)) }));
    let t = 0, rounds = 0;
    while (t < 86400) { t += plan(day + t).interval; rounds++; }
    const fmt = (s: number) => (s >= 3600 ? `${(s / 3600).toFixed(1)} 小时` : `${Math.round(s / 60)} 分钟`);
    return { rows, rounds, night: fmt(plan(day + 4 * 3600).interval), peak: fmt(plan(day + 21 * 3600).interval) };
  }, [ageDays, g]);
  return (
    <div className="grid gap-6 lg:grid-cols-5">
      <div className="space-y-3 lg:col-span-2">
        <Title icon={Radar}>按时段和热度自动决定多久抓一次</Title>
        <p className="text-sm leading-6 text-muted-foreground">每个视频单独学习 "每小时会来多少条新弹幕", 再乘上全站的时段曲线 (中午、晚上高, 凌晨低) 和星期曲线. 目标是两轮之间新弹幕不超过 40 条 —— 来不及丢. 发现删除会立刻收紧, 没人看的老视频可以一天只抓一次.</p>
        <div className="space-y-3 rounded-xl border bg-background p-3">
          <div className="flex justify-between text-sm"><span>视频已发布</span><span className="tabular font-medium">{ageDays < 1 ? "不到 1 天" : `${ageDays} 天`}</span></div>
          <Slider value={[ageDays]} min={0} max={1000} step={1} onValueChange={(v) => setAge(v[0])} />
          <div className="grid grid-cols-3 gap-2 text-center text-xs">
            <div className="rounded-lg bg-muted/60 p-2"><div className="text-muted-foreground">凌晨 4 点间隔</div><div className="text-sm font-semibold tabular">{data.night}</div></div>
            <div className="rounded-lg bg-muted/60 p-2"><div className="text-muted-foreground">晚 9 点间隔</div><div className="text-sm font-semibold tabular">{data.peak}</div></div>
            <div className="rounded-lg bg-muted/60 p-2"><div className="text-muted-foreground">一天请求</div><div className="text-sm font-semibold tabular">{data.rounds} 轮</div></div>
          </div>
          <div className="text-xs text-muted-foreground">固定 10 分钟一次要 144 轮. 这是冷启动的先验, 跑几轮后会换成这个视频真实学到的到达率.</div>
        </div>
        <div className="flex gap-2 text-xs text-muted-foreground"><ShieldAlert className="size-4 shrink-0 text-destructive" />每轮还会和上一轮对账, 连续多轮都不见了且复查仍不在, 才算 "B站已删除".</div>
      </div>
      <div className="lg:col-span-3">
        <div className="mb-1 text-xs text-muted-foreground">这个视频每个整点预计的新弹幕 (条/小时) — 越高, 那时抓得越勤</div>
        <BarCompare data={data.rows} x="h" series={[{ key: "预计新弹幕", label: "预计新弹幕 (条/时)", color: "var(--bili-blue)" }]} height={280} />
      </div>
    </div>
  );
}
