import { useEffect, useRef, useState } from "react";
import {
  ExternalLink,
  Download,
  Smartphone,
  CheckCircle2,
  ListChecks,
  Trash2,
  Search,
  Bell,
  KeyRound,
} from "lucide-react";
import type { Status } from "@bdc/core";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
  Button,
  Badge,
  Progress,
  Input,
  Spin,
  Alert,
  AlertTitle,
  AlertDescription,
  toast,
  cn,
} from "../../ui.ts";
import { findIssueByRequest, issueStatus, PAT_KEY, type GhIssue } from "../../lib/github.ts";
import { fmtNum } from "../../lib/format.ts";
import { Empty, QrImage, Stat, Github } from "../../components/bits.tsx";
import { requests, useRequests, type SavedRequest } from "./requests.ts";
import { go } from "../../lib/router.ts";

const PHASE: Record<
  string,
  { label: string; tone: "success" | "warning" | "destructive" | "info" | "muted"; step: number }
> = {
  queued: { label: "排队中", tone: "muted", step: 1 },
  login: { label: "等你扫码", tone: "warning", step: 2 },
  resolving: { label: "解析链接", tone: "info", step: 3 },
  crawling: { label: "爬取中", tone: "info", step: 3 },
  continuing: { label: "接力续跑", tone: "info", step: 3 },
  packing: { label: "打包中", tone: "info", step: 4 },
  done: { label: "已完成", tone: "success", step: 5 },
  monitoring: { label: "实时监听中", tone: "success", step: 5 },
  failed: { label: "失败", tone: "destructive", step: 0 },
  stopped: { label: "已停止", tone: "muted", step: 5 },
};
const STEPS = ["提交", "登录", "爬取", "打包", "完成"];

function notify(title: string, body: string) {
  if ("Notification" in window && Notification.permission === "granted")
    new Notification(title, { body, icon: "./favicon.svg" });
}

export default function Track({ focus }: { focus?: string }) {
  const reqs = useRequests();
  const [manual, setManual] = useState("");
  const [pat, setPat] = useState(localStorage.getItem(PAT_KEY) ?? "");
  if (!reqs.length)
    return (
      <Empty
        icon={ListChecks}
        title="还没有请求"
        desc="在「提交抓取」里贴链接并确认后, 进度会出现在这里."
        action={<Button onClick={() => go("submit")}>去提交</Button>}
      />
    );
  const sorted = focus
    ? [...reqs.filter((r) => r.requestId === focus), ...reqs.filter((r) => r.requestId !== focus)]
    : reqs;
  return (
    <div className="space-y-5">
      {sorted.map((r) => (
        <RequestCard key={r.requestId} r={r} highlight={r.requestId === focus} />
      ))}
      <Card>
        <CardHeader>
          <CardTitle className="text-sm">追踪其他 Issue / 提高额度</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3 md:grid-cols-2">
          <div className="flex gap-2">
            <Input value={manual} onChange={(e) => setManual(e.target.value)} placeholder="Issue 编号或链接" />
            <Button
              variant="outline"
              onClick={() => {
                const n = Number(manual.match(/(\d+)\s*$/)?.[1]);
                if (!n) return toast.error("请输入 Issue 编号");
                requests.add({
                  requestId: `issue-${n}`,
                  issue: n,
                  createdAt: Date.now(),
                  links: "",
                  mode: "history",
                  login: "qr",
                  notify: "done",
                });
                setManual("");
              }}
            >
              <Search className="size-4" />
              追踪
            </Button>
          </div>
          <div className="flex gap-2">
            <Input
              type="password"
              value={pat}
              onChange={(e) => setPat(e.target.value)}
              placeholder="可选: GitHub Token (只需公开读权限)"
            />
            <Button
              variant="outline"
              onClick={() => {
                pat ? localStorage.setItem(PAT_KEY, pat) : localStorage.removeItem(PAT_KEY);
                toast.success("已保存");
              }}
            >
              <KeyRound className="size-4" />
              保存
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

function RequestCard({ r, highlight }: { r: SavedRequest; highlight?: boolean }) {
  const [issue, setIssue] = useState<GhIssue | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const prevPhase = useRef<string | null>(null);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    let alive = true;
    let timer = 0;
    const tick = async () => {
      try {
        let n = r.issue;
        if (!n) {
          const found = await findIssueByRequest(__BDC_REPO__, r.requestId);
          if (found) {
            n = found.number;
            requests.update(r.requestId, { issue: n, title: found.title });
          }
        }
        if (n) {
          const s = await issueStatus(__BDC_REPO__, n);
          if (!alive) return;
          setIssue(s.issue);
          setStatus(s.status);
          setErr(null);
          const ph = s.status?.phase ?? null;
          if (ph && prevPhase.current && ph !== prevPhase.current) {
            if (ph === "login") notify("需要扫码登录", "回到弹幕守护页面, 用 B 站 App 扫码");
            if (ph === "done") notify("弹幕抓取完成", `${fmtNum(s.status!.totals.danmaku)} 条弹幕, 可以下载了`);
            if (ph === "failed") notify("弹幕抓取失败", s.status?.error ?? "");
            if (ph === "monitoring" && prevPhase.current !== "monitoring") notify("历史已完成", "已进入实时监听");
          }
          prevPhase.current = ph;
          const finished = ph === "done" || ph === "stopped" || s.issue.state === "closed";
          if (finished !== !!r.finished || s.issue.title !== r.title)
            requests.update(r.requestId, { finished, title: s.issue.title });
        }
      } catch (e) {
        setErr((e as Error).message);
      }
      const fast =
        !status || ["queued", "login", "resolving", "crawling", "packing"].includes(status?.phase ?? "queued");
      if (alive) timer = window.setTimeout(tick, fast ? (status?.phase === "login" ? 3000 : 6000) : 60000);
    };
    void tick();
    const clock = window.setInterval(() => setNow(Date.now()), 1000);
    return () => {
      alive = false;
      clearTimeout(timer);
      clearInterval(clock);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [r.requestId, r.issue]);

  const ph = status ? PHASE[status.phase] : issue ? PHASE.queued : null;
  const overall = status?.items.length ? status.items.reduce((a, i) => a + i.ratio, 0) / status.items.length : 0;

  return (
    <Card
      className={cn(highlight && "ring-2 ring-[var(--brand)]/40")}
      effect={status?.phase === "crawling" ? "beam" : "none"}
    >
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <CardTitle className="truncate">{issue?.title ?? r.title ?? r.links.split("\n")[0] ?? "请求"}</CardTitle>
            <CardDescription>
              {new Date(r.createdAt).toLocaleString("zh-CN")} ·{" "}
              {issue ? `Issue #${issue.number}` : "等待你在 GitHub 上确认提交…"}
            </CardDescription>
          </div>
          <div className="flex items-center gap-1.5">
            {ph && (
              <Badge variant="outline" dot={ph.tone} live={ph.tone === "info" || status?.phase === "login"}>
                {ph.label}
              </Badge>
            )}
            {issue && (
              <Button size="icon-sm" variant="ghost" asChild>
                <a href={issue.html_url} target="_blank" rel="noreferrer">
                  <Github className="size-4" />
                </a>
              </Button>
            )}
            <Button size="icon-sm" variant="ghost" onClick={() => requests.remove(r.requestId)}>
              <Trash2 className="size-4" />
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-center gap-1">
          {STEPS.map((s, i) => (
            <div key={s} className="flex flex-1 flex-col gap-1">
              <div
                className={cn(
                  "h-1.5 rounded-full",
                  (ph?.step ?? 0) > i
                    ? status?.phase === "failed"
                      ? "bg-destructive"
                      : "bg-[var(--brand)]"
                    : (ph?.step ?? 0) === i + 1 - 1 && i === (ph?.step ?? 0)
                      ? "bg-muted"
                      : "bg-muted",
                )}
              />
              <span className="text-[11px] text-muted-foreground">{s}</span>
            </div>
          ))}
        </div>
        {!issue && !err && (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Spin size="sm" />在 GitHub 页面点「Create」后, 这里会自动接上 (每几秒检查一次).
          </div>
        )}
        {err && (
          <Alert variant="warning">
            <AlertDescription>{err}</AlertDescription>
          </Alert>
        )}

        {status?.phase === "login" && status.qr && (
          <div className="flex flex-col items-center gap-3 rounded-2xl border bg-muted/30 p-5 sm:flex-row sm:items-center sm:gap-6">
            <div className="relative">
              <QrImage text={status.qr.url} size={190} className={cn(status.qr.scanned && "opacity-20")} />
              {status.qr.scanned && (
                <div className="absolute inset-0 grid place-items-center">
                  <Smartphone className="size-10" />
                </div>
              )}
            </div>
            <div className="space-y-1 text-center sm:text-left">
              <div className="text-lg font-semibold">
                {status.qr.scanned ? "已扫码, 请在手机上确认" : "用 B 站 App 扫码登录"}
              </div>
              <div className="text-sm text-muted-foreground">
                二维码由 GitHub Actions 生成, 还剩{" "}
                <span className="tabular">{Math.max(0, Math.round((status.qr.expiresAt - now) / 1000))}</span> 秒.
                过期后会自动换新的.
              </div>
              <div className="text-xs text-muted-foreground">
                登录凭证只存在于这次 Actions 运行的内存里, 不会经过这个网页, 也不会写进 Issue.
              </div>
            </div>
          </div>
        )}

        {status && (
          <>
            <div className="text-sm">
              {status.message}
              {status.account ? ` · 账号 ${status.account}` : ""}
            </div>
            {status.items.length > 0 && (
              <>
                <div className="grid grid-cols-3 gap-3">
                  <Stat label="弹幕" value={status.totals.danmaku} className="py-3" />
                  <Stat label="神弹幕" value={status.totals.advanced} className="py-3" />
                  <Stat label="B站已删除 (已保存)" value={status.totals.deleted} className="py-3" />
                </div>
                {status.phase !== "monitoring" && status.phase !== "done" && (
                  <Progress value={Math.round(overall * 100)} />
                )}
                <div className="max-h-64 divide-y overflow-auto rounded-xl border text-sm">
                  {status.items.map((it) => (
                    <div key={it.cid} className="flex items-center gap-3 px-3 py-2">
                      <span className="min-w-0 flex-1 truncate">{it.title}</span>
                      <Progress
                        value={Math.round(it.ratio * 100)}
                        size="sm"
                        className="w-24"
                        tone={it.phase === "error" ? "destructive" : it.phase === "done" ? "success" : "default"}
                      />
                      <span className="w-20 text-right tabular text-muted-foreground">{fmtNum(it.total)}</span>
                    </div>
                  ))}
                </div>
              </>
            )}
            {status.error && (
              <Alert variant="destructive">
                <AlertTitle>{status.error}</AlertTitle>
                <AlertDescription>
                  在 Issue 里评论 <code>/retry</code> 可以从中断处重试.
                </AlertDescription>
              </Alert>
            )}
            <div className="flex flex-wrap gap-2">
              {status.resultUrl && (
                <Button asChild variant="shimmer">
                  <a href={status.resultUrl} target="_blank" rel="noreferrer">
                    <Download className="size-4" />
                    下载弹幕
                  </a>
                </Button>
              )}
              {status.runUrl && (
                <Button asChild variant="outline" size="sm">
                  <a href={status.runUrl} target="_blank" rel="noreferrer">
                    运行日志
                    <ExternalLink className="size-3.5" />
                  </a>
                </Button>
              )}
              {status.phase === "done" && (
                <Badge variant="secondary" className="gap-1">
                  <CheckCircle2 className="size-3.5 text-success" />
                  GitHub 已通过邮件 / App 通知你
                </Badge>
              )}
              {"Notification" in window && Notification.permission !== "granted" && (
                <Button size="sm" variant="ghost" onClick={() => Notification.requestPermission()}>
                  <Bell className="size-3.5" />
                  开启浏览器通知
                </Button>
              )}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
