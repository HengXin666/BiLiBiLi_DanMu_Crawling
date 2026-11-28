import { useMemo, useState } from "react";
import { ArrowRight, Copy, GitFork, KeyRound, Lock, Play, QrCode } from "lucide-react";
import { encodeRequest, forkUrls, parseTarget, type Mode } from "@bdc/core";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Field,
  Input,
  RadioGroup,
  RadioGroupCard,
  Switch,
  Textarea,
  toast,
} from "../../ui.ts";
import { DanmakuSky } from "../../components/bits.tsx";
import { isRepo, saveRepo, savedRepo } from "../../lib/github.ts";
import { go } from "../../lib/router.ts";

const KIND: Record<string, string> = {
  video: "视频",
  favorite: "收藏夹",
  season: "合集",
  series: "系列",
  bangumi: "番剧",
  cheese: "课程",
  cid: "cid",
  short: "短链",
  up: "UP 主",
};

const copy = async (s: string) => {
  await navigator.clipboard.writeText(s);
};

/** 随机密钥: 只在浏览器里生成, 用来加密保存 runner 里的 B 站登录 */
const randomKey = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, "0")).join("");

export default function Submit() {
  const [repo, setRepo] = useState(savedRepo());
  const [links, setLinks] = useState("");
  const [mode, setMode] = useState<Mode>("history+monitor");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [notify, setNotify] = useState(false);
  const parsed = useMemo(
    () =>
      links
        .split(/[\s,，]+/)
        .filter(Boolean)
        .map((l) => ({ l, t: parseTarget(l) })),
    [links],
  );
  const ok = parsed.length > 0 && parsed.every((p) => p.t) && isRepo(repo);
  const urls = isRepo(repo) ? forkUrls(repo.trim()) : null;

  const submit = async () => {
    saveRepo(repo);
    const code = encodeRequest({
      v: 1,
      links: parsed.map((p) => p.l).join("\n"),
      mode,
      range: from && to ? [from, to] : undefined,
      notify,
    });
    await copy(code);
    window.open(urls!.run, "_blank", "noopener");
    toast.success("请求码已复制", {
      description: "在打开的页面点 Run workflow, 粘贴到第一栏, 再点绿色的 Run workflow.",
    });
  };

  return (
    <div className="space-y-6">
      <div className="relative overflow-hidden rounded-3xl border bg-gradient-to-br from-[var(--bili)]/10 via-background to-[var(--bili-blue)]/10 px-6 py-10 md:px-10">
        <DanmakuSky rows={5} />
        <div className="relative max-w-2xl space-y-3">
          <Badge variant="outline" dot="info">
            零安装 · 在你自己的 GitHub Actions 里运行
          </Badge>
          <h1 className="text-2xl font-bold tracking-tight md:text-4xl">
            贴链接, <span className="text-gradient">复制请求码</span>, 在自己的仓库里点运行
          </h1>
          <p className="text-muted-foreground">
            一切都发生在你 Fork 的仓库里: 扫码登录、爬取、结果下载. 不打扰任何人, 也没有第三方服务器.
          </p>
        </div>
      </div>

      <Alert variant="info">
        <Lock className="size-4" />
        <AlertTitle>这个页面是纯前端的</AlertTitle>
        <AlertDescription>
          没有后端, 不需要登录 GitHub 令牌. 它只在你的浏览器里生成请求码; B 站扫码登录发生在你自己仓库的 Actions 里,
          我们看不到任何凭证.
        </AlertDescription>
      </Alert>

      <div className="grid gap-5 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader>
            <CardTitle>要抓什么</CardTitle>
            <CardDescription>视频 / 多P / 合集 / 系列 / 收藏夹 / UP 主 / 番剧 / 课程 / b23 短链</CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <Field label="你 Fork 的仓库" description="例如 yourname/BiLiBiLi_DanMu_Crawling, 只保存在本机">
              <Input
                value={repo}
                onChange={(e) => setRepo(e.target.value)}
                placeholder="yourname/BiLiBiLi_DanMu_Crawling"
              />
            </Field>
            <div className="space-y-2">
              <Textarea
                value={links}
                onChange={(e) => setLinks(e.target.value)}
                rows={4}
                className="font-mono text-sm"
                placeholder="https://www.bilibili.com/video/BV… (一行一个)"
              />
              <div className="flex flex-wrap gap-1.5">
                {parsed.map(({ l, t }, i) => (
                  <Badge key={i} variant={t ? "secondary" : "outline"} dot={t ? "success" : "destructive"}>
                    {t ? KIND[t.type] : "无法识别"} · {l.replace(/^https?:\/\/(www\.)?/, "").slice(0, 30)}
                  </Badge>
                ))}
              </div>
            </div>
            <Field label="模式">
              <RadioGroup value={mode} onValueChange={(v) => setMode(v as Mode)} className="grid gap-2 sm:grid-cols-3">
                <RadioGroupCard value="history+monitor" title="历史 + 监听" description="之后持续守护" />
                <RadioGroupCard value="history" title="只爬历史" description="一次性拿全" />
                <RadioGroupCard value="monitor" title="只实时监听" description="从现在开始" />
              </RadioGroup>
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="历史范围 (可选)">
                <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2">
                  <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="min-w-0" />
                  <span className="text-muted-foreground">~</span>
                  <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="min-w-0" />
                </div>
              </Field>
              <Field label="完成后提醒" description="在你的仓库开一个 Issue, GitHub 会发邮件 (需开启 Issues)">
                <Switch checked={notify} onCheckedChange={setNotify} />
              </Field>
            </div>
            <Button size="lg" variant="shimmer" className="w-full" disabled={!ok} onClick={submit}>
              <Copy className="size-4" />
              复制请求码并打开运行页面
              <ArrowRight className="size-4" />
            </Button>
            <p className="text-center text-xs text-muted-foreground">
              提交后可在「我的任务」查看进度; 也可以不用请求码, 直接把链接粘贴到 Run workflow 的第一栏.
            </p>
          </CardContent>
        </Card>

        <div className="space-y-3 lg:col-span-2">
          <SetupStep
            n={1}
            icon={GitFork}
            title="Fork 仓库并启用 Actions"
            desc="Fork 后打开 Actions 页面, 点「I understand… enable them」. 只需要做一次."
          >
            <Button size="sm" variant="outline" asChild>
              <a href={`https://github.com/${__BDC_REPO__}/fork`} target="_blank" rel="noreferrer">
                Fork
              </a>
            </Button>
            {urls && (
              <Button size="sm" variant="ghost" asChild>
                <a href={urls.enable} target="_blank" rel="noreferrer">
                  启用 Actions
                </a>
              </Button>
            )}
          </SetupStep>
          <SetupStep
            n={2}
            icon={KeyRound}
            title="(推荐) 设置一个密钥"
            desc="仓库 Secret BDC_STATE_KEY: 加密保存登录, 续跑和实时监听不用再扫码. 值随便, 下面可以生成."
          >
            <Button
              size="sm"
              variant="outline"
              onClick={async () => {
                await copy(randomKey());
                toast.success("已复制一个随机密钥", { description: "名称填 BDC_STATE_KEY, 值粘贴进去" });
              }}
            >
              生成并复制
            </Button>
            {urls && (
              <Button size="sm" variant="ghost" asChild>
                <a href={urls.secrets} target="_blank" rel="noreferrer">
                  打开 Secret 设置
                </a>
              </Button>
            )}
          </SetupStep>
          <SetupStep
            n={3}
            icon={Play}
            title="粘贴请求码, 点 Run workflow"
            desc="Actions → 弹幕抓取 → Run workflow, 第一栏粘贴请求码."
          />
          <SetupStep
            n={4}
            icon={QrCode}
            title="扫码登录"
            desc="「我的任务」页面会自动显示二维码 (运行日志里也有一份), 用 B 站 App 扫一下, 3 分钟内有效."
          />
          <Button variant="ghost" className="w-full" onClick={() => go("track")}>
            查看我的任务 <ArrowRight className="size-4" />
          </Button>
        </div>
      </div>
    </div>
  );
}

function SetupStep(props: {
  n: number;
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  desc: string;
  children?: React.ReactNode;
}) {
  const I = props.icon;
  return (
    <div className="flex gap-3 rounded-2xl border p-4">
      <div className="relative grid size-9 shrink-0 place-items-center rounded-xl bg-muted">
        <I className="size-4" />
        <span className="absolute -top-1.5 -left-1.5 grid size-5 place-items-center rounded-full bg-[var(--bili-blue)] text-[10px] font-bold text-white">
          {props.n}
        </span>
      </div>
      <div className="min-w-0 space-y-2">
        <div>
          <div className="text-sm font-semibold">{props.title}</div>
          <div className="mt-0.5 text-xs text-muted-foreground">{props.desc}</div>
        </div>
        {props.children && <div className="flex flex-wrap gap-2">{props.children}</div>}
      </div>
    </div>
  );
}
