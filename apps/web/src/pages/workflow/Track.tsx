import { useCallback, useEffect, useRef, useState } from "react";
import { ExternalLink, RefreshCw, Square, ListChecks } from "lucide-react";
import { JOBS_FILE, JOB_STATUS_TEXT, MODE_TEXT, STATE_BRANCH, forkUrls, type JobEntry, type JobsFile } from "@bdc/core";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  toast,
  cn,
} from "../../ui.ts";
import { decodeContent, ghGet, isRepo, saveRepo, savedRepo, type GhRun } from "../../lib/github.ts";
import { fmtAgo, fmtNum } from "../../lib/format.ts";
import { Empty, QrImage, Stat } from "../../components/bits.tsx";

const TONE: Record<string, "success" | "warning" | "destructive" | "info"> = {
  done: "success",
  monitoring: "info",
  running: "info",
  login: "warning",
  continuing: "info",
  failed: "destructive",
  stopped: "warning",
};
const RUN_TEXT: Record<string, string> = {
  queued: "排队中",
  in_progress: "运行中",
  completed: "已结束",
  waiting: "等待中",
};

/** 我的任务: 读自己仓库 bdc-state 分支的 jobs.json 和最近的运行 (公开接口, 每分钟刷新) */
export default function Track() {
  const [repo, setRepo] = useState(savedRepo());
  const [jobs, setJobs] = useState<JobEntry[] | null>(null);
  const [runs, setRuns] = useState<GhRun[]>([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const ok = isRepo(repo);

  const lastRuns = useRef(0);
  const load = useCallback(
    async (force = false) => {
      if (!isRepo(repo)) return;
      setLoading(true);
      try {
        const f = await ghGet<{ content: string }>(`/repos/${repo}/contents/${JOBS_FILE}?ref=${STATE_BRANCH}`);
        const file: JobsFile | null = f.data ? JSON.parse(decodeContent(f.data.content)) : null;
        setJobs(file ? Object.values(file.jobs).sort((a, b) => b.updatedAt - a.updatedAt) : []);
        // 运行列表 5 分钟才刷新一次: 未登录的 GitHub 接口每个 IP 每小时只有 60 次 (304 不计)
        if (force || Date.now() - lastRuns.current > 5 * 60_000) {
          const r = await ghGet<{ workflow_runs: GhRun[] }>(`/repos/${repo}/actions/runs?per_page=8`);
          setRuns(r.data?.workflow_runs ?? []);
          lastRuns.current = Date.now();
        }
        setErr(null);
      } catch (e) {
        setErr((e as Error).message);
      } finally {
        setLoading(false);
      }
    },
    [repo],
  );

  // 有任务在等扫码时每 4 秒刷新 (ETag 304 不计额度), 否则每分钟
  const waitingQr = (jobs ?? []).some((j) => j.status === "login" && j.qr);
  useEffect(() => {
    void load(true);
  }, [load]);
  useEffect(() => {
    const h = setInterval(() => document.visibilityState === "visible" && void load(), waitingQr ? 4000 : 60_000);
    return () => clearInterval(h);
  }, [load, waitingQr]);

  const urls = ok ? forkUrls(repo.trim()) : null;
  const stop = async (j: JobEntry) => {
    await navigator.clipboard.writeText(`stop:${j.id}`);
    window.open(urls!.run, "_blank", "noopener");
    toast.success(`已复制 stop:${j.id}`, { description: "在打开的页面 Run workflow, 粘贴到第一栏即可停止" });
  };
  const all = jobs ?? [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-64 flex-1">
          <div className="mb-1 text-xs text-muted-foreground">你 Fork 的仓库</div>
          <Input
            value={repo}
            onChange={(e) => setRepo(e.target.value)}
            onBlur={() => ok && saveRepo(repo)}
            placeholder="yourname/BiLiBiLi_DanMu_Crawling"
          />
        </div>
        <Button variant="outline" disabled={!ok || loading} onClick={() => void load(true)}>
          <RefreshCw className={cn("size-4", loading && "animate-spin")} />
          刷新
        </Button>
        {urls && (
          <Button variant="ghost" asChild>
            <a href={urls.actions} target="_blank" rel="noreferrer">
              <ExternalLink className="size-4" />
              Actions
            </a>
          </Button>
        )}
      </div>
      {err && <div className="text-sm text-destructive">{err}</div>}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="任务" value={all.length} icon={ListChecks} />
        <Stat label="监听中" value={all.filter((j) => j.status === "monitoring").length} />
        <Stat label="已保存弹幕" value={all.reduce((a, j) => a + j.danmaku, 0)} />
        <Stat label="B站已删除 (本地保留)" value={all.reduce((a, j) => a + j.deleted, 0)} />
      </div>
      <Card>
        <CardHeader>
          <CardTitle>任务</CardTitle>
          <CardDescription>
            来自你仓库 {STATE_BRANCH} 分支的 {JOBS_FILE}, 每分钟刷新
          </CardDescription>
        </CardHeader>
        <CardContent>
          {!ok ? (
            <Empty icon={ListChecks} title="先填你 Fork 的仓库" desc="格式: 用户名/仓库名" />
          ) : !all.length ? (
            <Empty icon={ListChecks} title="还没有任务" desc="第一次运行完成后这里就会出现" />
          ) : (
            <div className="divide-y rounded-xl border">
              {all.map((j) => (
                <div key={j.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-sm font-medium">{j.title}</span>
                      <Badge
                        variant="outline"
                        dot={TONE[j.status]}
                        live={j.status === "running" || j.status === "login"}
                      >
                        {JOB_STATUS_TEXT[j.status]}
                      </Badge>
                    </div>
                    <div className="mt-0.5 text-xs text-muted-foreground">
                      {MODE_TEXT[j.mode]} · {j.items} 个分P · {fmtNum(j.danmaku)} 条弹幕 · 已删除 {fmtNum(j.deleted)} ·
                      更新于 {fmtAgo(Math.floor(j.updatedAt / 1000))}
                      {j.status === "monitoring" && j.nextAt ? ` · 下次 ${fmtAgo(j.nextAt)}` : ""}
                      {j.message ? ` · ${j.message}` : ""}
                    </div>
                  </div>
                  {j.status === "login" && j.qr && (j.qrExpiresAt ?? 0) > Date.now() && (
                    <div className="flex w-full items-center gap-4 rounded-xl border bg-white p-3 text-black">
                      <QrImage text={j.qr} size={160} />
                      <div className="text-sm">
                        <div className="font-medium">用 B 站 App 扫码登录</div>
                        <div className="mt-1 text-xs text-neutral-600">
                          二维码由你仓库里的这次运行生成, 约{" "}
                          {Math.max(0, Math.round(((j.qrExpiresAt ?? 0) - Date.now()) / 1000))} 秒后过期.
                          运行日志的「运行」步骤里也有同一个二维码.
                        </div>
                      </div>
                    </div>
                  )}
                  {j.lastRun && (
                    <Button size="sm" variant="outline" asChild>
                      <a href={`${urls!.repo}/actions/runs/${j.lastRun}`} target="_blank" rel="noreferrer">
                        结果 / 日志
                      </a>
                    </Button>
                  )}
                  {j.status === "monitoring" && (
                    <Button size="sm" variant="ghost" onClick={() => void stop(j)}>
                      <Square className="size-3.5" />
                      停止
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
      {runs.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>最近的运行</CardTitle>
            <CardDescription>需要扫码时, 点进 "等待中 / 运行中" 的那一次, 展开「运行」步骤</CardDescription>
          </CardHeader>
          <CardContent className="divide-y rounded-xl border p-0">
            {runs.map((r) => (
              <a
                key={r.id}
                href={r.html_url}
                target="_blank"
                rel="noreferrer"
                className="flex items-center gap-3 px-3 py-2 text-sm hover:bg-muted"
              >
                <Badge
                  variant="outline"
                  dot={r.conclusion === "success" ? "success" : r.conclusion ? "destructive" : "info"}
                  live={!r.conclusion}
                >
                  {r.conclusion
                    ? r.conclusion === "success"
                      ? "成功"
                      : r.conclusion
                    : (RUN_TEXT[r.status] ?? r.status)}
                </Badge>
                <span className="min-w-0 flex-1 truncate">
                  {r.display_title} #{r.run_number}
                </span>
                <span className="text-xs text-muted-foreground">
                  {fmtAgo(Math.floor(Date.parse(r.created_at) / 1000))}
                </span>
              </a>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
