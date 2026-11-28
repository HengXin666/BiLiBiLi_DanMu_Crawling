import { History, Radar, ShieldAlert, Users, Boxes } from "lucide-react";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle } from "../../ui.ts";
import { Flow, Github } from "../../components/bits.tsx";

const FLOW = [
  { key: "a", title: "粘贴链接", desc: "视频/合集/收藏夹/番剧…", state: "done" as const },
  { key: "b", title: "扫码登录", desc: "历史与 BAS 需要登录", state: "done" as const },
  { key: "c", title: "历史后向爬取", desc: "一次爬一个连贯区间", state: "done" as const },
  { key: "d", title: "补齐到现在", desc: "选过右边界时自动补", state: "done" as const },
  { key: "e", title: "实时监听", desc: "持续抓实时池, 检测删除", state: "active" as const },
];

export default function AboutView({ mode }: { mode: "local" | "workflow" }) {
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="relative overflow-hidden rounded-3xl border bg-gradient-to-br from-[#fde2ec] via-[#ece6ff] to-[#dfe3ff] dark:from-[#3a2030] dark:via-[#2a2440] dark:to-[#1f2440]">
        <img src="./hero.webp" alt="弹幕守护" className="w-full object-cover" />
        <div className="absolute inset-y-0 left-0 flex w-full max-w-md flex-col justify-center gap-3 p-6 md:p-10">
          <div className="flex items-center gap-3">
            <img src="./icon-192.png" alt="" className="size-14 rounded-2xl bg-white/70 p-1 shadow-sm" />
            <div>
              <div className="text-2xl font-bold tracking-tight text-[#3b2a4a] md:text-3xl">弹幕守护</div>
              <div className="text-sm text-[#5d4b70]">BiLiBiLi 历史 & 实时弹幕</div>
            </div>
          </div>
          <p className="hidden text-sm leading-6 text-[#4b3d5c] sm:block">把每一条弹幕, 在被刷掉之前留下来. 后向爬取拿全历史, 实时监听守住新弹幕.</p>
          <div className="flex flex-wrap gap-2">
            <Badge variant="secondary">v3.0 α</Badge>
            <Badge variant="secondary">{mode === "local" ? "本地版 (Docker)" : "工作流版 (GitHub Actions)"}</Badge>
          </div>
        </div>
      </div>

      <Card>
        <CardHeader><CardTitle>一条弹幕会经历什么</CardTitle></CardHeader>
        <CardContent><Flow steps={FLOW} /></CardContent>
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        {[
          [History, "历史: 后向爬取", "历史接口给的是 \"某天结束时的弹幕池快照\", 池子有容量上限. 从今天开始, 取快照里最早一条非保护弹幕的日期作为下一跳, 同一天就退一天, 一路跳到快照为空. 跳过所有没变化的日子, 请求数通常只有按天遍历的几分之一, 且不漏掉历史池能恢复的任何一条."],
          [Radar, "实时: 持续监听", "实时池按 6 分钟分段, 每段最多 6000 条; 不登录时只返回一部分. 监听用你的账号轮询全部分段, 新弹幕立即入库; 间隔按新发送的弹幕数自适应, 发现删除立刻缩到最短."],
          [ShieldAlert, "B站删除了, 我们还在", "本地永远不删. 连续多轮缺席且 \"其实还在\" 的概率低于十万分之一才判定消失; 比分段里现存最早的弹幕还新的, 记为 B站删除. 批量消失或共享同一个词的, 标为疑似系统和谐; 零星的标为疑似用户/UP 主动删除. 导出时可以自由筛选."],
          [Users, "多账号池", "每个账号独立限速与冷却, N 个账号约等于 N 倍速度, 每个账号仍保持正常访问频率; 登录失效自动停用, 被风控指数退避后自动恢复."],
        ].map(([I, t, d]: any) => (
          <Card key={t}><CardHeader><CardTitle className="flex items-center gap-2"><I className="size-4 text-[var(--brand)]" />{t}</CardTitle></CardHeader><CardContent className="text-sm leading-6 text-muted-foreground">{d}</CardContent></Card>
        ))}
      </div>

      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2"><Boxes className="size-4" />两种用法</CardTitle></CardHeader>
        <CardContent className="grid gap-4 text-sm leading-6 text-muted-foreground md:grid-cols-2">
          <div><b className="text-foreground">本地版</b>: <code>docker compose up -d</code>, 打开 28299 端口. 后端与这套界面在同一个镜像里, 数据和凭证只在你的机器上.</div>
          <div><b className="text-foreground">工作流版</b>: 在网页上贴链接, 去 GitHub 确认一个预填好的 Issue, Actions 自动爬取. 需要登录时 runner 生成二维码, 页面实时显示; 完成后 GitHub 发邮件和 App 通知. Issue 里可用 <code>/status</code> <code>/retry</code> <code>/export</code> <code>/stop</code>.</div>
        </CardContent>
      </Card>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-4 text-sm text-muted-foreground">
        <span>界面基于 HX-UI 2.6.0 · 接口参考 bilibili-API-collect · 思路受 BiliPlus 启发 · 不允许商用</span>
        <Button variant="outline" size="sm" asChild><a href={`https://github.com/${__BDC_REPO__}`} target="_blank" rel="noreferrer"><Github className="size-4" />源码与 Issue</a></Button>
      </div>
    </div>
  );
}
