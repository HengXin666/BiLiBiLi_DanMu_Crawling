import { useEffect, useState } from "react";
import {
  LayoutDashboard,
  ListVideo,
  Radar,
  Wrench,
  UserRound,
  Settings2,
  Plus,
  KeyRound,
  Wifi,
  WifiOff,
  Info,
  GraduationCap,
  Rss,
} from "lucide-react";
import Guide from "./pages/local/Guide.tsx";
import Subs from "./pages/local/Subs.tsx";
import { StatusStrip } from "./components/StatusStrip.tsx";
import AboutLocal from "./pages/local/About.tsx";
import { Shell, type NavItem } from "./components/Shell.tsx";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Spin,
  toast,
  Badge,
} from "./ui.ts";
import { store, useStore } from "./lib/store.ts";
import { api, ApiError, TOKEN_KEY } from "./lib/api.ts";
import { go, useHashRoute } from "./lib/router.ts";
import Dashboard from "./pages/local/Dashboard.tsx";
import Tasks from "./pages/local/Tasks.tsx";
import TaskDetail from "./pages/local/task-detail/index.tsx";
import Monitor from "./pages/local/Monitor.tsx";
import Accounts from "./pages/local/Accounts.tsx";
import Settings from "./pages/local/Settings.tsx";
import Tools from "./pages/shared/Tools.tsx";
import NewTaskSheet from "./pages/local/NewTaskSheet.tsx";

export default function LocalApp() {
  const route = useHashRoute();
  const [ready, setReady] = useState<"loading" | "token" | "ok" | "down">("loading");
  const [newOpen, setNewOpen] = useState(false);
  const connected = useStore((s) => s.connected);
  const monitoring = useStore((s) => [...s.tasks.values()].filter((t) => t.monitor.enabled).length);
  const running = useStore((s) => [...s.tasks.values()].filter((t) => t.running === "history").length);
  const accounts = useStore((s) => s.accounts);
  const subsCount = useStore((s) => s.subs.length);

  const boot = async () => {
    try {
      await store.refresh();
      store.connect();
      setReady("ok");
    } catch (e) {
      if (e instanceof ApiError && e.needToken) setReady("token");
      else setReady("down");
    }
  };
  useEffect(() => {
    void boot();
  }, []);
  useEffect(() => {
    const open = () => setNewOpen(true);
    addEventListener("bdc:new-task", open);
    return () => removeEventListener("bdc:new-task", open);
  }, []);

  const page = route[0] ?? "dashboard";
  const nav: NavItem[] = [
    { key: "dashboard", label: "总览", icon: LayoutDashboard, group: "工作台" },
    { key: "tasks", label: "爬取任务", icon: ListVideo, group: "工作台", badge: running || undefined },
    { key: "monitor", label: "实时监听", icon: Radar, group: "工作台", badge: monitoring || undefined },
    { key: "subs", label: "订阅", icon: Rss, group: "工作台", badge: subsCount || undefined },
    { key: "tools", label: "弹幕工具", icon: Wrench, group: "工作台" },
    { key: "accounts", label: "账号", icon: UserRound, group: "配置", badge: accounts.length || undefined },
    { key: "settings", label: "设置", icon: Settings2, group: "配置" },
    { key: "guide", label: "教程", icon: GraduationCap, group: "帮助" },
    { key: "about", label: "关于", icon: Info, group: "帮助" },
  ];
  const titles: Record<string, string> = {
    dashboard: "总览",
    tasks: "爬取任务",
    monitor: "实时监听",
    tools: "弹幕工具",
    accounts: "账号与登录",
    settings: "设置",
    about: "关于",
    guide: "教程",
    subs: "订阅",
  };

  if (ready === "loading")
    return (
      <div className="grid h-full place-items-center">
        <Spin label="连接后端…" />
      </div>
    );
  if (ready === "down") return <Down onRetry={boot} />;
  if (ready === "token") return <TokenGate onOk={boot} />;

  return (
    <Shell
      nav={nav}
      active={page}
      onNavigate={(k) => go(k)}
      modeLabel="本地版"
      status={<StatusStrip />}
      title={
        route[0] === "tasks" && route[1] ? (
          <a href="#/tasks" className="text-muted-foreground hover:text-foreground">
            爬取任务 /
          </a>
        ) : (
          titles[page]
        )
      }
      footer={
        <div className="flex items-center gap-2 px-2 text-[11px] text-muted-foreground group-data-[collapsible=icon]:justify-center">
          {connected ? <Wifi className="size-3.5 text-success" /> : <WifiOff className="size-3.5 text-destructive" />}
          <span className="group-data-[collapsible=icon]:hidden">
            {connected ? "实时连接正常" : "连接断开, 重连中"}
          </span>
        </div>
      }
      actions={
        <>
          {accounts.filter((a) => a.status !== "invalid").length === 0 && (
            <Button size="sm" variant="outline" onClick={() => go("accounts")}>
              <KeyRound className="size-3.5" />
              扫码登录
            </Button>
          )}
          <Button size="sm" variant="shimmer" onClick={() => setNewOpen(true)}>
            <Plus className="size-4" />
            新建任务
          </Button>
        </>
      }
    >
      {page === "dashboard" && <Dashboard />}
      {page === "tasks" && (route[1] ? <TaskDetail id={route[1]} /> : <Tasks />)}
      {page === "monitor" && <Monitor />}
      {page === "tools" && <Tools />}
      {page === "accounts" && <Accounts />}
      {page === "settings" && <Settings />}
      {page === "about" && <AboutLocal />}
      {page === "guide" && <Guide />}
      {page === "subs" && <Subs />}
      <NewTaskSheet open={newOpen} onOpenChange={setNewOpen} />
    </Shell>
  );
}

function Down({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="grid h-full place-items-center p-6">
      <div className="max-w-md space-y-3 text-center">
        <div className="text-lg font-semibold">连不上后端</div>
        <p className="text-sm text-muted-foreground">
          本地版需要后端服务 (Docker 或 <code>pnpm dev</code>). 请确认服务已启动, 默认端口 28299.
        </p>
        <Button onClick={onRetry}>重试</Button>
      </div>
    </div>
  );
}

function TokenGate({ onOk }: { onOk: () => void }) {
  const [v, setV] = useState("");
  const submit = async () => {
    const r = await api<{ ok: boolean }>("/auth", { body: { token: v } }).catch(() => ({ ok: false }));
    if (!r.ok) return toast.error("访问令牌不正确");
    localStorage.setItem(TOKEN_KEY, v);
    onOk();
  };
  return (
    <Dialog open>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>需要访问令牌</DialogTitle>
          <DialogDescription>
            服务端设置了 <Badge variant="secondary">BDC_TOKEN</Badge>, 输入后保存在本浏览器.
          </DialogDescription>
        </DialogHeader>
        <Input
          type="password"
          value={v}
          onChange={(e) => setV(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && submit()}
          placeholder="访问令牌"
          autoFocus
        />
        <DialogFooter>
          <Button onClick={submit}>进入</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
