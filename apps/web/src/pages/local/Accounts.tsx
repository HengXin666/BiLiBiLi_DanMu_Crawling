import { useEffect, useRef, useState } from "react";
import { QrCode, RefreshCw, Trash2, CheckCircle2, Smartphone, KeyRound, ShieldCheck, Crown } from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Button,
  Textarea,
  Badge,
  ConfirmDialog,
  toast,
  Spin,
  Alert,
  AlertDescription,
  cn,
} from "../../ui.ts";
import { useStore, store } from "../../lib/store.ts";
import { api } from "../../lib/api.ts";
import { fmtAgo, fmtNum } from "../../lib/format.ts";
import { QrImage, SectionTitle, StatusBadge } from "../../components/bits.tsx";

type QrState = {
  url: string;
  key: string;
  status: "waiting" | "scanned" | "expired" | "ok";
  message: string;
  startedAt: number;
};

export default function Accounts() {
  const accounts = useStore((s) => s.accounts);
  const [qr, setQr] = useState<QrState | null>(null);
  const [manual, setManual] = useState("");
  const [busy, setBusy] = useState(false);
  const timer = useRef<number>(0);
  const [now, setNow] = useState(Date.now());

  const startQr = async () => {
    clearInterval(timer.current);
    try {
      const q = await api<{ url: string; key: string }>("/accounts/qr", { body: {} });
      setQr({ ...q, status: "waiting", message: "打开 B 站 App 扫一扫", startedAt: Date.now() });
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  useEffect(() => {
    if (!qr || qr.status === "ok" || qr.status === "expired") return;
    timer.current = window.setInterval(async () => {
      setNow(Date.now());
      const r = await api<{ status: QrState["status"]; message: string }>(
        `/accounts/qr/${encodeURIComponent(qr.key)}`,
      ).catch(() => null);
      if (!r) return;
      setQr((q) => (q ? { ...q, status: r.status, message: r.message } : q));
      if (r.status === "ok") {
        toast.success(r.message);
        void store.refreshAccounts();
      }
    }, 1500);
    return () => clearInterval(timer.current);
  }, [qr?.key, qr?.status]);

  const addManual = async () => {
    setBusy(true);
    try {
      await api("/accounts", { body: { cookie: manual } });
      setManual("");
      toast.success("已添加");
      void store.refreshAccounts();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const left = qr ? Math.max(0, 180 - Math.floor((now - qr.startedAt) / 1000)) : 0;

  return (
    <div className="grid gap-5 lg:grid-cols-5">
      <div className="space-y-5 lg:col-span-2">
        <Card className="overflow-hidden">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <QrCode className="size-4" />
              扫码登录
            </CardTitle>
            <CardDescription>
              不用再去 F12 复制 SESSDATA. 用 TV 端授权登录, 快到期时自动续期, 不用反复扫码.
              凭证只保存在你自己的服务器上.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col items-center gap-4">
            <div className="relative grid size-[232px] place-items-center rounded-2xl border bg-muted/40">
              {qr ? (
                <>
                  <QrImage
                    text={qr.url}
                    size={200}
                    className={cn((qr.status === "expired" || qr.status === "ok") && "opacity-20 blur-[2px]")}
                  />
                  {qr.status === "scanned" && (
                    <div className="absolute inset-0 grid place-items-center rounded-2xl bg-background/80 text-sm font-medium">
                      <div className="flex flex-col items-center gap-2">
                        <Smartphone className="size-6" />
                        请在手机上确认
                      </div>
                    </div>
                  )}
                  {qr.status === "ok" && (
                    <div className="absolute inset-0 grid place-items-center">
                      <CheckCircle2 className="size-14 text-success" />
                    </div>
                  )}
                  {qr.status === "expired" && (
                    <div className="absolute inset-0 grid place-items-center">
                      <Button onClick={startQr}>
                        <RefreshCw className="size-4" />
                        刷新二维码
                      </Button>
                    </div>
                  )}
                </>
              ) : (
                <Button size="lg" variant="shimmer" onClick={startQr}>
                  <QrCode className="size-4" />
                  生成二维码
                </Button>
              )}
            </div>
            {qr && (
              <div className="text-center text-sm">
                <div className="font-medium">{qr.message}</div>
                {qr.status !== "ok" && qr.status !== "expired" && (
                  <div className="text-xs text-muted-foreground tabular">{left} 秒后失效</div>
                )}
              </div>
            )}
            {qr?.status === "ok" && (
              <Button variant="outline" size="sm" onClick={startQr}>
                再添加一个账号
              </Button>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <KeyRound className="size-4" />
              手动添加
            </CardTitle>
            <CardDescription>粘贴 SESSDATA 的值, 或整段 Cookie.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            <Textarea
              value={manual}
              onChange={(e) => setManual(e.target.value)}
              rows={2}
              placeholder="SESSDATA=…; bili_jct=…"
              className="font-mono text-xs"
            />
            <Button size="sm" onClick={addManual} disabled={!manual.trim() || busy}>
              {busy ? <Spin size="sm" /> : null}校验并添加
            </Button>
          </CardContent>
        </Card>
      </div>

      <div className="space-y-4 lg:col-span-3">
        <SectionTitle
          aside={
            <span className="text-xs text-muted-foreground">
              {accounts.filter((a) => a.status !== "invalid").length} 个可用
            </span>
          }
        >
          账号池
        </SectionTitle>
        <Alert variant="info">
          <ShieldCheck className="size-4" />
          <AlertDescription>
            每个账号独立限速, N 个账号 ≈ N 倍速度且每个账号都保持正常人的访问频率. 失效的账号会自动停用,
            被风控的会冷却后自动恢复.
          </AlertDescription>
        </Alert>
        {accounts.length === 0 && (
          <div className="rounded-2xl border border-dashed p-10 text-center text-sm text-muted-foreground">
            还没有账号. 历史弹幕必须登录; 只做实时监听可以不登录.
          </div>
        )}
        {accounts.map((a) => (
          <Card key={a.id} className="py-4">
            <CardContent className="flex items-center gap-4 px-4">
              {a.face ? (
                <img
                  src={a.face.replace(/^http:/, "https:") + "@96w_96h_1c.webp"}
                  referrerPolicy="no-referrer"
                  className="size-11 rounded-full"
                  alt=""
                />
              ) : (
                <div className="bili-gradient size-11 rounded-full" />
              )}
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="truncate font-medium">{a.uname ?? "未校验的账号"}</span>
                  {a.vip && <Crown className="size-3.5 text-[var(--bili)]" />}
                  <StatusBadge
                    label={
                      a.status === "invalid"
                        ? "已失效"
                        : a.coolingUntil
                          ? `冷却到 ${new Date(a.coolingUntil).toLocaleTimeString("zh-CN", { hour12: false })}`
                          : a.status === "ok"
                            ? "正常"
                            : "未校验"
                    }
                    tone={
                      a.status === "invalid"
                        ? "destructive"
                        : a.coolingUntil
                          ? "warning"
                          : a.status === "ok"
                            ? "success"
                            : "muted"
                    }
                  />
                </div>
                <div className="mt-0.5 text-xs text-muted-foreground">
                  {a.mid ? `UID ${a.mid} · ` : ""}SESSDATA {a.masked} · 请求 {fmtNum(a.requests)} 次
                  {a.failures ? ` · 失败 ${a.failures}` : ""} · 校验于{" "}
                  {a.lastCheckAt ? fmtAgo(Math.floor(a.lastCheckAt / 1000)) : "—"}
                </div>
                <div className="mt-0.5 text-xs">
                  {a.tvExpiresAt ? (
                    <span className="text-success">
                      授权还有 {Math.max(0, Math.round((a.tvExpiresAt - Date.now() / 1000) / 86400))} 天 · 不足 30
                      天自动续期
                    </span>
                  ) : (
                    <span className="text-muted-foreground">
                      不能自动续期 (手动 Cookie 或旧版登录), 重新扫码即可开启
                    </span>
                  )}
                </div>
                {a.lastError && <div className="mt-0.5 truncate text-xs text-destructive">{a.lastError}</div>}
              </div>
              {a.tvExpiresAt && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    api(`/accounts/${a.id}/renew`, { body: {} })
                      .then(() => toast.success("已续期"))
                      .catch((e) => toast.error(e.message))
                  }
                >
                  续期
                </Button>
              )}
              <Button
                size="icon-sm"
                variant="ghost"
                onClick={() =>
                  api(`/accounts/${a.id}/check`, { body: {} })
                    .then(() => toast.success("已校验"))
                    .catch((e) => toast.error(e.message))
                }
              >
                <RefreshCw className="size-4" />
              </Button>
              <ConfirmDialog
                trigger={
                  <Button size="icon-sm" variant="ghost" className="text-destructive">
                    <Trash2 className="size-4" />
                  </Button>
                }
                tone="destructive"
                title="移除这个账号?"
                confirmLabel="移除"
                onConfirm={() => api(`/accounts/${a.id}`, { method: "DELETE" }).then(() => store.refreshAccounts())}
              />
            </CardContent>
          </Card>
        ))}
        <Badge variant="outline" className="hidden">
          {accounts.length}
        </Badge>
      </div>
    </div>
  );
}
