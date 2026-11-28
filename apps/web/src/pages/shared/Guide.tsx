import { useEffect, useState } from "react";
import { Link2, QrCode, History, CalendarClock, Radar, ArrowRight } from "lucide-react";
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, cn } from "../../ui.ts";
import { Flow, type FlowStep } from "../../components/bits.tsx";
import { go } from "../../lib/router.ts";
import { StepLink, StepLogin, StepHistory, StepGap, StepMonitor } from "./GuideSteps.tsx";

const STEPS = [
  { key: "link", title: "粘贴链接", desc: "视频 / 合集 / 收藏夹 / UP 主…", icon: Link2 },
  { key: "login", title: "扫码登录", desc: "历史与完整实时池都要登录", icon: QrCode },
  { key: "history", title: "历史后向爬取", desc: "一次爬一个连贯区间", icon: History },
  { key: "gap", title: "补齐到现在", desc: "选了右边界才需要", icon: CalendarClock },
  { key: "monitor", title: "实时监听", desc: "持续守护, 检测删除", icon: Radar },
];

/** 教程: 可点击的流程图 + 每一步的说明和可交互的小演示 */
export default function Guide({
  mode,
  profile,
  stageCounts,
}: {
  mode: "local" | "workflow";
  profile?: number[];
  stageCounts?: Record<string, number>;
}) {
  const [sel, setSel] = useState("link");
  const [auto, setAuto] = useState(true);
  useEffect(() => {
    if (!auto) return;
    const h = setInterval(
      () => setSel((k) => STEPS[(STEPS.findIndex((s) => s.key === k) + 1) % STEPS.length].key),
      9000,
    );
    return () => clearInterval(h);
  }, [auto]);
  const idx = STEPS.findIndex((s) => s.key === sel);
  const steps: FlowStep[] = STEPS.map((s, i) => ({
    key: s.key,
    title: s.title,
    desc: s.desc,
    state: i < idx ? "done" : i === idx ? "active" : "pending",
  }));
  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            一条弹幕从链接到被守护 <Badge variant="secondary">点任意一步查看</Badge>
          </CardTitle>
          <CardDescription>历史爬取在前, 实时监听在后. 两者的边界见第 4 步.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <Flow
            steps={steps}
            selected={sel}
            onSelect={(k) => {
              setSel(k);
              setAuto(false);
            }}
          />
          <div className="min-h-[340px] rounded-2xl border bg-muted/20 p-5">
            {sel === "link" && <StepLink mode={mode} />}
            {sel === "login" && <StepLogin mode={mode} />}
            {sel === "history" && <StepHistory />}
            {sel === "gap" && <StepGap />}
            {sel === "monitor" && <StepMonitor profile={profile} />}
          </div>
          <div className="flex items-center justify-between">
            <Button
              variant="ghost"
              size="sm"
              disabled={idx === 0}
              onClick={() => {
                setSel(STEPS[idx - 1].key);
                setAuto(false);
              }}
            >
              上一步
            </Button>
            <span className="text-xs text-muted-foreground">
              {auto ? "自动播放中, 点任意步骤停止" : `第 ${idx + 1} / ${STEPS.length} 步`}
            </span>
            <Button
              variant="ghost"
              size="sm"
              disabled={idx === STEPS.length - 1}
              onClick={() => {
                setSel(STEPS[idx + 1].key);
                setAuto(false);
              }}
            >
              下一步
              <ArrowRight className="size-3.5" />
            </Button>
          </div>
        </CardContent>
      </Card>

      {mode === "local" && stageCounts && (
        <Card>
          <CardHeader>
            <CardTitle>你的任务现在在哪一步</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-5">
            {[
              ["idle", "未开始"],
              ["history", "历史爬取中"],
              ["done", "历史已完成"],
              ["monitor", "实时监听中"],
              ["issue", "需要处理"],
            ].map(([k, l]) => (
              <button
                key={k}
                onClick={() => go("tasks")}
                className="rounded-xl border p-3 text-left transition-colors hover:bg-muted"
              >
                <div className="text-xs text-muted-foreground">{l}</div>
                <div
                  className={cn(
                    "text-2xl font-semibold tabular",
                    k === "issue" && (stageCounts[k] ?? 0) > 0 && "text-destructive",
                  )}
                >
                  {stageCounts[k] ?? 0}
                </div>
              </button>
            ))}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>常见问题</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 text-sm leading-6 text-muted-foreground md:grid-cols-2">
          <Faq q="「B站已删除」是什么意思?">
            B 站那边这条弹幕没了 (被删除 / 被屏蔽词刷掉), <b className="text-foreground">本地一直保留</b>.
            导出时可以选择要不要它们.
          </Faq>
          <Faq q="「挤出」又是什么?">
            弹幕池有容量上限, 新弹幕会把最旧的挤出去. 被挤出的弹幕在 B 站还能通过历史接口找到一部分, 本地同样保留.
          </Faq>
          <Faq q="为什么一定要登录?">
            历史弹幕必须登录; 实时池不登录只返回一小部分 (实测同一视频 1405 条 vs 登录 10714 条).
            BAS/代码专包也需要登录.
          </Faq>
          <Faq q="会不会被风控?">
            每个账号独立限速 (默认每 3-6 秒一次), 实时监听和订阅扫描还有一个全局「每小时请求预算」,
            到期的任务会排队并打散, 不会在同一时刻集中请求.
          </Faq>
          <Faq q="监听了很多视频, 请求会不会爆?">
            间隔按每个视频的弹幕到达率和时段自动学习: 老视频可能一天一次, 新视频高峰期几分钟一次.
            总量超过预算时统一放大间隔.
          </Faq>
          <Faq q="UP 主出新视频 / 视频补发 P2 怎么办?">
            新建任务时打开「跟踪新增」或订阅 UP 主, 默认每天扫描一次 (扫描时间按订阅打散到全天), 发现新视频 / 新分P
            自动加入同一分组.
          </Faq>
        </CardContent>
      </Card>
    </div>
  );
}

const Faq = ({ q, children }: { q: string; children: React.ReactNode }) => (
  <div>
    <div className="mb-1 font-medium text-foreground">{q}</div>
    <div>{children}</div>
  </div>
);
