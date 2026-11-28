import { useMemo, useState } from "react";
import { Send, QrCode, BellRing, Radar, History, ShieldCheck, ArrowRight } from "lucide-react";
import { parseTarget, newIssueUrl, type Mode, type Login, type Notify } from "@bdc/core";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Button,
  Textarea,
  Badge,
  Field,
  RadioGroup,
  RadioGroupCard,
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
  Input,
  Alert,
  AlertTitle,
  AlertDescription,
  toast,
} from "../../ui.ts";
import { go } from "../../lib/router.ts";
import { DanmakuSky, Github } from "../../components/bits.tsx";
import { newRequestId, requests } from "./requests.ts";

const KIND: Record<string, string> = {
  video: "视频",
  favorite: "收藏夹",
  season: "合集",
  series: "系列",
  bangumi: "番剧",
  cheese: "课程",
  cid: "cid",
  short: "短链",
};

export default function Submit() {
  const [links, setLinks] = useState("");
  const [mode, setMode] = useState<Mode>("history");
  const [login, setLogin] = useState<Login>("qr");
  const [notify, setNotify] = useState<Notify>("done");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const parsed = useMemo(
    () =>
      links
        .split(/[\s,，]+/)
        .filter(Boolean)
        .map((l) => ({ l, t: parseTarget(l) })),
    [links],
  );
  const ok = parsed.length > 0 && parsed.every((p) => p.t);
  const needLogin = mode !== "monitor";

  const submit = async () => {
    const requestId = newRequestId();
    const req = {
      links: parsed.map((p) => p.l).join("\n"),
      mode,
      login: needLogin ? ("qr" as const) : login,
      notify,
      range: from && to ? ([from, to] as [string, string]) : null,
      requestId,
    };
    requests.add({ ...req, createdAt: Date.now() });
    if ("Notification" in window && Notification.permission === "default")
      await Notification.requestPermission().catch(() => {});
    window.open(newIssueUrl(__BDC_REPO__, req), "_blank", "noopener");
    toast.success("已打开 GitHub, 点「Create」确认提交", { description: "提交后回到这里, 进度和二维码会自动出现." });
    go(`track/${requestId}`);
  };

  return (
    <div className="space-y-6">
      <div className="relative overflow-hidden rounded-3xl border bg-gradient-to-br from-[var(--bili)]/10 via-background to-[var(--brand)]/10 px-6 py-10 md:px-10">
        <DanmakuSky rows={5} />
        <div className="relative max-w-2xl space-y-3">
          <Badge variant="outline" dot="info">
            零安装 · 由 GitHub Actions 代跑
          </Badge>
          <h1 className="text-2xl font-bold tracking-tight md:text-4xl">
            贴链接, <span className="text-gradient">确认一下</span>, 剩下的交给我们
          </h1>
          <p className="text-muted-foreground">
            提交后 GitHub Actions 自动爬取. 需要登录时这个页面会弹出二维码, 用 B 站 App 扫一下即可. 完成后 GitHub
            会给你发邮件 / App 通知.
          </p>
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader>
            <CardTitle>要抓什么</CardTitle>
            <CardDescription>视频 / 多P / 合集 / 系列 / 收藏夹 / 番剧 / 课程 / b23 短链, 一行一个</CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="space-y-2">
              <Textarea
                value={links}
                onChange={(e) => setLinks(e.target.value)}
                rows={4}
                className="font-mono text-sm"
                placeholder="https://www.bilibili.com/video/BV…"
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
                <RadioGroupCard value="history" title="历史全量" description="一次性拿全" />
                <RadioGroupCard value="history+monitor" title="历史 + 监听" description="之后持续守护" />
                <RadioGroupCard value="monitor" title="仅实时监听" description="不需要登录" />
              </RadioGroup>
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="通知我">
                <Select value={notify} onValueChange={(v) => setNotify(v as Notify)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="done">完成和出错时</SelectItem>
                    <SelectItem value="deleted">发现弹幕被删除时立即</SelectItem>
                    <SelectItem value="digest">每日摘要</SelectItem>
                    <SelectItem value="quiet">只在完成时</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
              {mode === "monitor" ? (
                <Field label="登录">
                  <Select value={login} onValueChange={(v) => setLogin(v as Login)}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">不登录</SelectItem>
                      <SelectItem value="qr">扫码登录</SelectItem>
                    </SelectContent>
                  </Select>
                </Field>
              ) : (
                <Field label="历史范围 (可选)">
                  <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2">
                    <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="min-w-0" />
                    <span className="text-muted-foreground">~</span>
                    <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="min-w-0" />
                  </div>
                </Field>
              )}
            </div>
            <Button size="lg" variant="shimmer" className="w-full" disabled={!ok} onClick={submit}>
              <Github className="size-4" />
              前往 GitHub 确认提交
              <ArrowRight className="size-4" />
            </Button>
            <p className="text-center text-xs text-muted-foreground">
              会打开一个预填好的 Issue, 你只需要点「Create」. 需要一个 GitHub 账号.
            </p>
          </CardContent>
        </Card>
        <div className="space-y-3 lg:col-span-2">
          {[
            [Send, "1. 确认提交", "在 GitHub 上点一下 Create, 相当于把任务投递给 Actions."],
            [
              QrCode,
              "2. 扫码登录",
              "历史弹幕需要登录: runner 生成二维码, 这里实时显示, B 站 App 扫一下. 凭证只在 runner 内存里, 不经过这个网页.",
            ],
            [History, "3. 后台爬取", "后向爬取历史弹幕, 进度实时同步到这里. 超过 6 小时自动接力续跑."],
            [Radar, "4. 持续监听 (可选)", "每 10 分钟左右抓一次实时弹幕池, B 站删掉弹幕前就存好."],
            [
              BellRing,
              "5. 通知",
              "完成 / 出错 / 发现删除时, 机器人在 Issue 里 @ 你, GitHub 发邮件和 App 推送; 这个页面开着时也会弹浏览器通知.",
            ],
          ].map(([I, t, d]: any) => (
            <div key={t} className="flex gap-3 rounded-2xl border p-4">
              <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-muted">
                <I className="size-4" />
              </div>
              <div>
                <div className="text-sm font-semibold">{t}</div>
                <div className="mt-0.5 text-xs text-muted-foreground">{d}</div>
              </div>
            </div>
          ))}
          <Alert variant="info">
            <ShieldCheck className="size-4" />
            <AlertTitle>想要完全私有?</AlertTitle>
            <AlertDescription>
              Fork 这个仓库, 前端的 Issue 就会提交到你自己的仓库, 由你自己的 Actions 运行. 或者用 Docker 本地版.
            </AlertDescription>
          </Alert>
        </div>
      </div>
    </div>
  );
}
