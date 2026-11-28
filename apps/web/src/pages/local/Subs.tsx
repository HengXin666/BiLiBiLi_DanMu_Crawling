import { useEffect, useMemo, useState } from "react";
import {
  Rss,
  UserPlus,
  Users,
  RefreshCw,
  Trash2,
  Search,
  FolderHeart,
  Library,
  Layers,
  Tv,
  Film,
  UserRound,
} from "lucide-react";
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Badge,
  Switch,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
  Input,
  Checkbox,
  RadioGroup,
  RadioGroupCard,
  Field,
  ConfirmDialog,
  toast,
  Spin,
  cn,
} from "../../ui.ts";
import { useStore, store } from "../../lib/store.ts";
import { api } from "../../lib/api.ts";
import { fmtAgo, fmtNum } from "../../lib/format.ts";
import { Cover, Empty, Hint, Stat } from "../../components/bits.tsx";
import type { SubView } from "../../lib/types.ts";

const ICON: Record<string, React.ComponentType<{ className?: string }>> = {
  up: UserRound,
  season: Library,
  series: Layers,
  favorite: FolderHeart,
  bangumi: Tv,
  video: Film,
};
const LABEL: Record<string, string> = {
  up: "UP 主",
  season: "合集",
  series: "系列",
  favorite: "收藏夹",
  bangumi: "番剧",
  video: "视频 (新分P)",
};
const IV: [string, string][] = [
  ["21600", "每 6 小时"],
  ["43200", "每 12 小时"],
  ["86400", "每天"],
  ["259200", "每 3 天"],
  ["604800", "每周"],
];

export default function Subs() {
  const subs = useStore((s) => s.subs);
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("all");
  useEffect(() => {
    void store.refreshSubs();
  }, []);
  const rows = subs.filter((s) => filter === "all" || s.target.type === filter);
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="订阅" value={subs.length} icon={Rss} hint={`${subs.filter((s) => s.enabled).length} 个启用`} />
        <Stat label="已跟踪稿件" value={subs.reduce((a, s) => a + s.knownVideos, 0)} />
        <Stat label="累计自动加入" value={subs.reduce((a, s) => a + s.totalAdded, 0)} hint="新视频 / 新分P" />
        <Stat
          label="今天还要扫描"
          value={subs.filter((s) => s.enabled && s.nextScanAt - Date.now() / 1000 < 86400).length}
          hint="已按订阅打散到全天"
        />
      </div>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            订阅{" "}
            <Hint>
              定期扫描 UP 主 / 合集 / 系列 / 收藏夹 / 番剧, 发现新视频自动建任务; 单个视频订阅用来发现补发的新分P.
              扫描时间按订阅打散到整个周期, 订阅再多也不会集中在同一时段请求.
            </Hint>
          </CardTitle>
          <CardDescription>在新建任务时打开「跟踪新增」也会自动创建订阅</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="shimmer" onClick={() => setOpen(true)}>
              <Users className="size-4" />
              从关注的 UP 主添加
            </Button>
            <Button size="sm" variant="outline" onClick={() => dispatchEvent(new Event("bdc:new-task"))}>
              <UserPlus className="size-4" />
              按链接添加 (UP 主 / 合集 / 收藏夹)
            </Button>
            <Select value={filter} onValueChange={setFilter}>
              <SelectTrigger size="sm" className="ml-auto w-36">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">全部类型</SelectItem>
                {Object.entries(LABEL).map(([k, v]) => (
                  <SelectItem key={k} value={k}>
                    {v}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {rows.length === 0 ? (
            <Empty icon={Rss} title="还没有订阅" desc="订阅 UP 主后, 他以后发的视频会自动开始历史爬取 + 实时监听." />
          ) : (
            <div className="divide-y rounded-xl border">
              {rows.map((s) => (
                <SubRow key={s.id} s={s} />
              ))}
            </div>
          )}
        </CardContent>
      </Card>
      <FollowingsDialog open={open} onOpenChange={setOpen} />
    </div>
  );
}

function SubRow({ s }: { s: SubView }) {
  const I = ICON[s.target.type] ?? Rss;
  const patch = (p: unknown) => api(`/subs/${s.id}`, { method: "PATCH", body: p }).then(() => store.refreshSubs());
  return (
    <div className="flex flex-wrap items-center gap-3 px-3 py-2.5">
      <Cover
        src={s.cover}
        bare
        className={cn("size-10 shrink-0 object-cover", s.target.type === "up" ? "rounded-full" : "rounded-lg")}
      />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate text-sm font-medium">{s.title}</span>
          <Badge variant="outline" className="shrink-0">
            <I className="size-3" />
            {LABEL[s.target.type]}
          </Badge>
          {s.opts.onlyNew && (
            <Badge variant="secondary" className="shrink-0">
              只跟踪新发
            </Badge>
          )}
          {s.scanning && (
            <Badge variant="outline" dot="info" live>
              扫描中
            </Badge>
          )}
        </div>
        <div className="mt-0.5 text-xs text-muted-foreground">
          跟踪 {fmtNum(s.knownVideos)} 个稿件 · 累计加入 {fmtNum(s.totalAdded)} · 上次{" "}
          {s.lastScanAt ? fmtAgo(s.lastScanAt) : "未扫描"}
          {s.lastAdded ? ` (+${s.lastAdded})` : ""} · 下次 {s.enabled ? fmtAgo(s.nextScanAt) : "已停用"}·{" "}
          {s.opts.history ? "历史" : ""}
          {s.opts.history && s.opts.monitor ? " + " : ""}
          {s.opts.monitor ? "监听" : ""}
        </div>
        {s.error && <div className="truncate text-xs text-destructive">{s.error}</div>}
      </div>
      <Select value={String(s.interval)} onValueChange={(v) => patch({ interval: Number(v) })}>
        <SelectTrigger size="sm" className="w-28">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {IV.map(([v, l]) => (
            <SelectItem key={v} value={v}>
              {l}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Button
        size="icon-sm"
        variant="ghost"
        disabled={s.scanning}
        onClick={() => api(`/subs/${s.id}/scan`, { body: {} }).then(() => toast.success("已排队, 几秒内开始扫描"))}
      >
        <RefreshCw className="size-4" />
      </Button>
      <Switch size="sm" checked={s.enabled} onCheckedChange={(v) => patch({ enabled: v })} />
      <ConfirmDialog
        trigger={
          <Button size="icon-sm" variant="ghost" className="text-destructive">
            <Trash2 className="size-4" />
          </Button>
        }
        tone="destructive"
        title="取消订阅?"
        description="已经建好的任务和弹幕不受影响, 只是不再扫描新增."
        confirmLabel="取消订阅"
        onConfirm={() => api(`/subs/${s.id}`, { method: "DELETE" }).then(() => store.refreshSubs())}
      />
    </div>
  );
}

interface Up {
  mid: number;
  name: string;
  face: string;
  sign: string;
}

function FollowingsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const accounts = useStore((s) => s.accounts.filter((a) => a.status !== "invalid" && a.mid));
  const subs = useStore((s) => s.subs);
  const [acc, setAcc] = useState<string>("");
  const [list, setList] = useState<Up[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [mode, setMode] = useState("history+monitor");
  const [existing, setExisting] = useState("new");
  const [busy, setBusy] = useState(false);
  const subscribed = useMemo(
    () => new Set(subs.filter((s) => s.target.type === "up").map((s) => (s.target as any).mid as number)),
    [subs],
  );

  useEffect(() => {
    if (open && !acc && accounts[0]) setAcc(accounts[0].id);
  }, [open, accounts, acc]);
  useEffect(() => {
    if (!open || !acc) return;
    let alive = true;
    setLoading(true);
    setList([]);
    setSel(new Set());
    (async () => {
      try {
        const all: Up[] = [];
        for (let pn = 1; pn <= 20; pn++) {
          const r = await api<{ total: number; list: Up[] }>(`/accounts/${acc}/followings?pn=${pn}`);
          if (!alive) return;
          all.push(...r.list);
          setTotal(r.total);
          setList([...all]);
          if (r.list.length < 50 || all.length >= r.total) break;
        }
      } catch (e) {
        toast.error((e as Error).message);
      } finally {
        alive && setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [open, acc]);

  const shown = list.filter((u) => !q || u.name.includes(q) || String(u.mid) === q);
  const toggle = (mid: number) =>
    setSel((s) => {
      const n = new Set(s);
      n.has(mid) ? n.delete(mid) : n.add(mid);
      return n;
    });
  const submit = async () => {
    setBusy(true);
    try {
      const targets = list
        .filter((u) => sel.has(u.mid))
        .map((u) => ({ type: "up", mid: u.mid, name: u.name, title: `UP 主「${u.name}」`, cover: u.face }));
      await api("/subs", {
        body: {
          targets,
          history: mode !== "monitor",
          monitor: mode !== "history",
          onlyNew: existing === "new",
          account: acc,
        },
      });
      toast.success(`已订阅 ${targets.length} 个 UP 主`, {
        description:
          existing === "new" ? "先记录现有投稿, 之后发的新视频会自动加入" : "会逐个拉取全部投稿, 按请求预算慢慢建任务",
      });
      onOpenChange(false);
      void store.refreshSubs();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>从关注的 UP 主订阅</DialogTitle>
          <DialogDescription>需要用你自己的账号读取关注列表 (B 站只对本人开放完整列表)</DialogDescription>
        </DialogHeader>
        {accounts.length === 0 ? (
          <div className="py-8 text-center text-sm text-muted-foreground">先在「账号」页扫码登录</div>
        ) : (
          <div className="space-y-4">
            <div className="flex gap-2">
              <Select value={acc} onValueChange={setAcc}>
                <SelectTrigger className="w-48">
                  <SelectValue placeholder="选择账号" />
                </SelectTrigger>
                <SelectContent>
                  {accounts.map((a) => (
                    <SelectItem key={a.id} value={a.id}>
                      {a.uname}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="搜索 UP 主"
                leading={<Search className="size-3.5" />}
              />
            </div>
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>
                {loading ? (
                  <span className="inline-flex items-center gap-1">
                    <Spin size="sm" />
                    加载中 {list.length}/{total || "…"}
                  </span>
                ) : (
                  `共 ${total} 个关注`
                )}
              </span>
              <span className="flex gap-3">
                <button
                  className="hover:text-foreground"
                  onClick={() => setSel(new Set(shown.filter((u) => !subscribed.has(u.mid)).map((u) => u.mid)))}
                >
                  全选当前
                </button>
                <button className="hover:text-foreground" onClick={() => setSel(new Set())}>
                  清空
                </button>
              </span>
            </div>
            <div className="grid max-h-72 grid-cols-1 gap-1 overflow-auto rounded-xl border p-1 sm:grid-cols-2">
              {shown.map((u) => (
                <label
                  key={u.mid}
                  className={cn(
                    "flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-muted",
                    sel.has(u.mid) && "bg-muted",
                  )}
                >
                  <Checkbox
                    checked={sel.has(u.mid) || subscribed.has(u.mid)}
                    disabled={subscribed.has(u.mid)}
                    onCheckedChange={() => toggle(u.mid)}
                  />
                  <img
                    src={`${u.face.replace(/^http:/, "https:")}@64w_64h_1c.webp`}
                    referrerPolicy="no-referrer"
                    className="size-7 rounded-full"
                    alt=""
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm">{u.name}</span>
                    <span className="block truncate text-[11px] text-muted-foreground">
                      {subscribed.has(u.mid) ? "已订阅" : u.sign || `UID ${u.mid}`}
                    </span>
                  </span>
                </label>
              ))}
            </div>
            <Field label="现有投稿">
              <RadioGroup value={existing} onValueChange={setExisting} className="grid grid-cols-2 gap-2">
                <RadioGroupCard value="new" title="只跟踪以后新发的" description="现有投稿只记录不爬, 省请求" />
                <RadioGroupCard value="all" title="全部投稿都爬" description="投稿多时会很久, 按预算慢慢来" />
              </RadioGroup>
            </Field>
            <Field label="新视频怎么处理">
              <RadioGroup value={mode} onValueChange={setMode} className="grid grid-cols-3 gap-2">
                <RadioGroupCard value="history+monitor" title="历史 + 监听" />
                <RadioGroupCard value="monitor" title="只监听" />
                <RadioGroupCard value="history" title="只爬历史" />
              </RadioGroup>
            </Field>
          </div>
        )}
        <DialogFooter className="items-center sm:justify-between">
          <span className="text-xs text-muted-foreground">已选 {sel.size} 个 · 每天扫描一次, 时间自动打散</span>
          <Button variant="shimmer" disabled={!sel.size || busy} onClick={submit}>
            订阅
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
