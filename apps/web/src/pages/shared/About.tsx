import { Badge, Button, Card, CardContent, CardHeader, CardTitle } from "../../ui.ts";
import { Github } from "../../components/bits.tsx";

const STACK = [
  ["爬虫核心", "TypeScript, 浏览器 / Node / Actions 共用 (protobuf 解码、后向爬取、实时监听、智能间隔)"],
  ["本地版后端", "Node 22+ · Hono · node:sqlite · SSE"],
  ["界面", "React 19 · HX-UI 2.6.0 (锁定版本) · Tailwind v4"],
  ["工作流版", "GitHub Pages (纯前端) + 你 Fork 仓库里的 GitHub Actions"],
];
const LOG = [
  [
    "3.0 α",
    "TS 重写; 一体化 Docker; 工作流版 (Fork + Actions); 实时监听与删除检测; 订阅 UP 主 / 合集 / 收藏夹; 智能间隔与请求预算; 新 UI",
  ],
  ["2.x", "Python FastAPI + Next.js; 多 Cookie; 番剧 / 多P (保留在 legacy/)"],
  ["1.x", "命令行版后向爬取 (思路受 BiliPlus 启发)"],
];

export default function About({ mode }: { mode: "local" | "workflow" }) {
  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div className="relative overflow-hidden rounded-3xl border bg-white dark:bg-neutral-100">
        <img src="./hero.webp" alt="弹幕守护" className="w-full" />
        <div className="absolute inset-y-0 left-0 flex w-[40%] flex-col justify-center gap-3 p-6 md:p-10">
          <img src="./icon-192.png" alt="" className="size-16 md:size-20" />
          <div className="text-2xl font-bold tracking-tight text-neutral-900 md:text-4xl">弹幕守护</div>
          <div className="text-sm text-neutral-600 md:text-base">BiLiBiLi 历史 & 实时弹幕</div>
          <div className="flex flex-wrap gap-2">
            <Badge className="bg-[#00a1d6] text-white">v3.0 α</Badge>
            <Badge variant="outline" className="border-neutral-300 text-neutral-700">
              {mode === "local" ? "本地版" : "工作流版"}
            </Badge>
          </div>
        </div>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>项目</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm leading-6 text-muted-foreground">
            <p>把每一条 B 站弹幕, 在被刷掉之前留下来. 后向爬取拿全历史, 实时监听守住新弹幕, B 站删除的本地依然保留.</p>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" asChild>
                <a href={`https://github.com/${__BDC_REPO__}`} target="_blank" rel="noreferrer">
                  <Github className="size-4" />
                  源码
                </a>
              </Button>
              <Button size="sm" variant="outline" asChild>
                <a href={`https://github.com/${__BDC_REPO__}/issues`} target="_blank" rel="noreferrer">
                  反馈问题
                </a>
              </Button>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>技术栈</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            {STACK.map(([k, v]) => (
              <div key={k} className="grid grid-cols-[6rem_minmax(0,1fr)] gap-2">
                <span className="font-medium">{k}</span>
                <span className="text-muted-foreground">{v}</span>
              </div>
            ))}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>版本</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            {LOG.map(([k, v]) => (
              <div key={k} className="grid grid-cols-[4rem_minmax(0,1fr)] gap-2">
                <Badge variant="secondary" className="h-fit">
                  {k}
                </Badge>
                <span className="text-muted-foreground">{v}</span>
              </div>
            ))}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>致谢与许可</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm leading-6 text-muted-foreground">
            <p>接口参考 bilibili-API-collect; 后向爬取思路受 BiliPlus 全弹幕下载器启发; 界面基于 HX-UI.</p>
            <p>不允许商用; 产生不良后果与作者无关; 转载请标明出处.</p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
