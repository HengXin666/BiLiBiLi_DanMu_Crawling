import { useMemo, useState } from "react";
import { Link2, Search, Film, FolderHeart, Library, Tv, GraduationCap, Hash, Layers, Users, Rss } from "lucide-react";
import { Switch } from "../../ui.ts";
import { go } from "../../lib/router.ts";
type DateRange = { from: Date | undefined; to?: Date };
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetFooter,
  Button,
  Textarea,
  Alert,
  AlertDescription,
  Tree,
  type TreeNode,
  RadioGroup,
  RadioGroupCard,
  Field,
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
  DateRangePicker,
  Badge,
  Skeleton,
  toast,
  ScrollArea,
} from "../../ui.ts";
import { api, headers as authHeaders } from "../../lib/api.ts";
import { useStore } from "../../lib/store.ts";
import { Flow } from "../../components/bits.tsx";
import { fmtDur } from "../../lib/format.ts";
import type { Resolved, VideoItem } from "../../lib/types.ts";
import { Cover } from "../../components/bits.tsx";
import { parseTarget } from "@bdc/core";

const KIND_ICON: Record<string, React.ComponentType<{ className?: string }>> = {
  up: Users,
  video: Film,
  favorite: FolderHeart,
  season: Library,
  series: Layers,
  bangumi: Tv,
  cheese: GraduationCap,
  cid: Hash,
  batch: Link2,
};
const KIND_LABEL: Record<string, string> = {
  up: "UP 主",
  video: "视频",
  favorite: "收藏夹",
  season: "合集",
  series: "系列",
  bangumi: "番剧/影视",
  cheese: "课程",
  cid: "cid",
  batch: "批量",
  short: "短链",
};
const EXAMPLES = [
  ["单视频 / 多P", "https://www.bilibili.com/video/BV1xx411c7mD"],
  ["收藏夹", "https://space.bilibili.com/<mid>/favlist?fid=<fid>"],
  ["合集", "https://space.bilibili.com/<mid>/lists/<sid>?type=season"],
  ["番剧", "https://www.bilibili.com/bangumi/play/ss33802"],
  ["UP 主", "https://space.bilibili.com/<mid>"],
];

export default function NewTaskSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [res, setRes] = useState<Resolved | null>(null);
  const [checked, setChecked] = useState<string[]>([]);
  const [mode, setMode] = useState("history+monitor");
  const [range, setRange] = useState<DateRange | undefined>();
  const [interval, setInterval_] = useState("600");
  const [creating, setCreating] = useState(false);
  const accounts = useStore((s) => s.accounts.filter((a) => a.status !== "invalid"));
  const [account, setAccount] = useState("auto");
  const [stage, setStage] = useState("");
  const [found, setFound] = useState(0);
  const [live, setLive] = useState<{ cid: number; title: string; videoTitle?: string }[]>([]);
  const [track, setTrack] = useState(true);

  const detected = useMemo(
    () =>
      input
        .split(/[\n\s,，]+/)
        .filter(Boolean)
        .map((l) => ({ l, t: parseTarget(l) })),
    [input],
  );

  const resolve = async () => {
    setLoading(true);
    setRes(null);
    setLive([]);
    setStage("开始解析");
    setFound(0);
    try {
      const r = await fetch("/api/resolve/stream", {
        method: "POST",
        headers: { ...authHeaders(), "Content-Type": "application/json" },
        body: JSON.stringify({ input, account: account === "auto" ? undefined : account }),
      });
      if (!r.body) throw new Error(`HTTP ${r.status}`);
      const reader = r.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let nl: number;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl);
          buf = buf.slice(nl + 1);
          if (!line.trim()) continue;
          const m = JSON.parse(line);
          if (m.type === "progress") {
            setStage(m.stage);
            setFound(m.found);
            if (m.items?.length) setLive((x) => [...x, ...m.items].slice(-300));
          } else if (m.type === "result") {
            const res: Resolved = m.result;
            setRes(res);
            // 默认勾选第一组 (本视频/收藏夹/正片), 合集等附加组不勾
            setChecked(res.groups[0]?.items.map((_, i) => `${res.groups[0].key}::${i}`) ?? []);
          } else if (m.type === "error") {
            toast.error(m.error, {
              description:
                m.kind === "forbidden" || m.kind === "auth"
                  ? "私密收藏夹 / 已购课程: 在上方选择收藏夹主人自己的账号再解析"
                  : undefined,
            });
          }
        }
      }
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const nodes: TreeNode[] = useMemo(
    () =>
      (res?.groups ?? []).map((g) => {
        const leaf = (it: VideoItem, i: number, label?: string): TreeNode => ({
          id: `${g.key}::${i}`,
          label: label ?? it.title,
          textValue: it.title,
          trailing: (
            <span className="text-[11px] text-muted-foreground tabular">
              {it.duration ? fmtDur(it.duration) : ""} · cid {it.cid}
            </span>
          ),
        });
        // 同一稿件的多个分P再嵌套一层
        const byVideo = new Map<string, { title: string; list: [VideoItem, number][] }>();
        g.items.forEach((it, i) => {
          const k = it.bvid ?? `cid:${it.cid}`;
          const v = byVideo.get(k) ?? { title: it.videoTitle ?? it.title, list: [] };
          v.list.push([it, i]);
          byVideo.set(k, v);
        });
        const children: TreeNode[] = [];
        for (const [k, v] of byVideo) {
          if (v.list.length === 1) children.push(leaf(v.list[0][0], v.list[0][1]));
          else
            children.push({
              id: `v::${g.key}::${k}`,
              label: v.title,
              textValue: v.title,
              trailing: <span className="text-[11px] text-muted-foreground">{v.list.length}P</span>,
              children: v.list.map(([it, i]) => leaf(it, i)),
            });
        }
        return { id: `g::${g.key}`, label: g.title, children };
      }),
    [res],
  );

  const selectedItems: VideoItem[] = useMemo(() => {
    if (!res) return [];
    const seen = new Set<number>();
    const out: VideoItem[] = [];
    for (const id of checked) {
      const [gk, idx] = id.split("::");
      const g = res.groups.find((x) => x.key === gk);
      const it = g?.items[Number(idx)];
      if (it && !seen.has(it.cid)) {
        seen.add(it.cid);
        out.push(it);
      }
    }
    return out;
  }, [checked, res]);

  const create = async () => {
    if (!res || !selectedItems.length) return;
    setCreating(true);
    try {
      const r0 = range?.from ? Math.floor(range.from.getTime() / 1000) : 0;
      const r1 = range?.to ? Math.floor(range.to.getTime() / 1000) + 86399 : 0;
      const { ids } = await api<{ ids: string[] }>("/tasks", {
        body: {
          title: res.title,
          kind: res.kind,
          sourceUrl: res.sourceUrl,
          cover: res.cover,
          items: selectedItems,
          range: [r0, r1],
          history: mode !== "monitor",
          monitor: mode !== "history",
          monitorInterval: Number(interval),
          subscribe: res.subscribe,
          track: track && !!res.subscribe,
          allItems: res.groups[0]?.items,
          account: account === "auto" ? undefined : account,
        },
      });
      toast.success(`已创建 ${ids.length} 个任务`, {
        description: mode === "monitor" ? "马上开始第一轮实时抓取" : "已加入队列, 按账号池节奏爬取",
      });
      onOpenChange(false);
      setRes(null);
      setInput("");
      go(ids.length === 1 ? `tasks/${ids[0]}` : "tasks");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setCreating(false);
    }
  };

  const Icon = res ? (KIND_ICON[res.kind] ?? Film) : Link2;
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-2xl">
        <SheetHeader className="border-b p-5">
          <SheetTitle>新建爬取任务</SheetTitle>
          <SheetDescription>
            粘贴一个或多个链接: 视频、多P、合集、系列、收藏夹、番剧、课程、b23 短链或 cid.
          </SheetDescription>
        </SheetHeader>
        <ScrollArea className="min-h-0 flex-1">
          <div className="space-y-5 p-5">
            <div className="rounded-2xl border bg-muted/30 p-3">
              <Flow
                steps={[
                  { key: "1", title: "粘贴并解析", desc: "勾选要爬的分P", state: res ? "done" : "active" },
                  {
                    key: "2",
                    title: "历史后向爬取",
                    desc: "一次爬一个连贯区间",
                    state: mode === "monitor" ? "skipped" : "pending",
                  },
                  {
                    key: "3",
                    title: "补齐到现在",
                    desc: "选过右边界才需要",
                    state: mode === "history+monitor" && range?.to ? "pending" : "skipped",
                  },
                  {
                    key: "4",
                    title: "实时监听",
                    desc: "持续守护新弹幕",
                    state: mode === "history" ? "skipped" : "pending",
                  },
                ]}
              />
            </div>
            <div className="space-y-2">
              <Textarea
                value={input}
                onChange={(e) => setInput(e.target.value)}
                rows={3}
                placeholder={"https://www.bilibili.com/video/BV…\n一行一个, 也可以用空格分隔"}
                onKeyDown={(e) => (e.metaKey || e.ctrlKey) && e.key === "Enter" && resolve()}
                className="font-mono text-sm"
              />
              <div className="flex flex-wrap items-center gap-1.5">
                {detected.map(({ l, t }, i) => (
                  <Badge
                    key={i}
                    variant={t ? "secondary" : "outline"}
                    dot={t ? "success" : "destructive"}
                    className="max-w-[260px] truncate"
                  >
                    {t ? KIND_LABEL[t.type] : "无法识别"} · {l.replace(/^https?:\/\/(www\.)?/, "").slice(0, 32)}
                  </Badge>
                ))}
                {!input &&
                  EXAMPLES.map(([n, u]) => (
                    <button
                      key={n}
                      type="button"
                      className="rounded-full border px-2.5 py-0.5 text-xs text-muted-foreground hover:bg-muted"
                      onClick={() => !u.includes("<") && setInput(u)}
                      title={u}
                    >
                      {n}
                    </button>
                  ))}
                <div className="ml-auto flex items-center gap-2">
                  <Select value={account} onValueChange={setAccount}>
                    <SelectTrigger size="sm" className="w-44">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="auto">公开内容 (不指定账号)</SelectItem>
                      {accounts.map((a) => (
                        <SelectItem key={a.id} value={a.id}>
                          用 {a.uname ?? a.masked} 的账号
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button size="sm" onClick={resolve} disabled={!input.trim() || loading}>
                    <Search className="size-3.5" />
                    {loading ? "解析中…" : "解析"}
                  </Button>
                </div>
              </div>
              <p className="text-[11px] text-muted-foreground">
                私密收藏夹、已购课程需要选择收藏夹主人 / 购买者自己的账号. 解析用的账号只影响解析, 爬取时仍使用账号池.
                想按关注的 UP 主批量订阅?{" "}
                <button
                  type="button"
                  className="text-primary underline-offset-2 hover:underline"
                  onClick={() => {
                    onOpenChange(false);
                    go("subs");
                  }}
                >
                  去订阅页多选
                </button>
              </p>
            </div>

            {loading && (
              <div className="space-y-2 rounded-2xl border p-3">
                <div className="flex items-center justify-between text-sm">
                  <span className="truncate">{stage || "解析中"}</span>
                  <span className="tabular text-muted-foreground">已找到 {found} 个分P</span>
                </div>
                <div className="max-h-48 space-y-1 overflow-auto text-xs text-muted-foreground">
                  {live.length === 0 && <Skeleton className="h-6 w-full" />}
                  {[...live]
                    .reverse()
                    .slice(0, 60)
                    .map((it, i) => (
                      <div key={`${it.cid}-${i}`} className="flex justify-between gap-3">
                        <span className="truncate">
                          {it.videoTitle && it.videoTitle !== it.title ? `${it.videoTitle} · ${it.title}` : it.title}
                        </span>
                        <span className="shrink-0 tabular">cid {it.cid}</span>
                      </div>
                    ))}
                </div>
              </div>
            )}

            {res && (
              <>
                <div className="flex gap-4 rounded-2xl border p-3">
                  <Cover
                    src={res.cover}
                    size="lg"
                    className={res.kind === "up" ? "aspect-square w-20 rounded-full" : undefined}
                  />
                  <div className="min-w-0 space-y-1">
                    <Badge variant="outline">
                      <Icon className="size-3" />
                      {KIND_LABEL[res.kind]}
                    </Badge>
                    <div className="line-clamp-2 font-medium">{res.title}</div>
                    <div className="text-xs text-muted-foreground">
                      共 {res.groups.reduce((a, g) => a + g.items.length, 0)} 个分P, 已选 {selectedItems.length}
                    </div>
                  </div>
                </div>
                {res.hints?.map((h) => (
                  <Alert key={h} variant="info">
                    <AlertDescription>{h}</AlertDescription>
                  </Alert>
                ))}
                <div className="max-h-80 overflow-auto rounded-2xl border p-2">
                  <Tree
                    nodes={nodes}
                    selectionMode="multiple"
                    checkboxes
                    selected={checked}
                    onSelectedChange={(ids) =>
                      setChecked(ids.filter((x) => !x.startsWith("g::") && !x.startsWith("v::")))
                    }
                    defaultExpanded={nodes.slice(0, 1).map((n) => n.id)}
                    size="sm"
                    lines
                    aria-label="选择要爬取的分P"
                  />
                </div>

                <Field label="模式">
                  <RadioGroup value={mode} onValueChange={setMode} className="grid gap-2 sm:grid-cols-3">
                    <RadioGroupCard
                      value="history+monitor"
                      title="历史 + 实时监听"
                      description="先爬完历史, 补齐到现在, 再持续监听 (推荐)"
                    />
                    <RadioGroupCard value="history" title="只爬历史" description="一次性拿全历史弹幕" />
                    <RadioGroupCard value="monitor" title="只实时监听" description="不需要登录, 马上开始" />
                  </RadioGroup>
                </Field>
                {res.subscribe && (
                  <div className="flex items-start gap-3 rounded-2xl border p-3">
                    <Rss className="mt-0.5 size-4 shrink-0 text-primary" />
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium">跟踪新增</div>
                      <div className="text-xs text-muted-foreground">
                        {res.subscribe.type === "video"
                          ? "每天检查一次是否补发了新分P, 有就自动加入"
                          : res.subscribe.type === "up"
                            ? "每天扫描一次 UP 主的新投稿 (含近期视频补发的分P), 自动加入"
                            : "每天扫描一次是否有新视频 / 新分P, 自动加入同一分组"}
                        . 扫描时间自动打散.
                      </div>
                    </div>
                    <Switch checked={track} onCheckedChange={setTrack} />
                  </div>
                )}
                <div className="grid gap-4 sm:grid-cols-2">
                  {mode !== "monitor" && (
                    <Field
                      label="历史时间范围"
                      description={
                        mode === "history+monitor"
                          ? "留空 = 全部. 选了右边界, 进入监听前会自动把右边界到现在补齐"
                          : "留空 = 从现在一直爬到最早"
                      }
                    >
                      <DateRangePicker value={range} onChange={setRange} placeholder="全部" clearable />
                    </Field>
                  )}
                  {mode !== "history" && (
                    <Field label="监听起始间隔" description="之后按新增/删除情况自动调整">
                      <Select value={interval} onValueChange={setInterval_}>
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {[
                            ["120", "2 分钟 (很热门)"],
                            ["300", "5 分钟"],
                            ["600", "10 分钟"],
                            ["1800", "30 分钟"],
                            ["3600", "1 小时"],
                            ["21600", "6 小时 (冷门)"],
                          ].map(([v, l]) => (
                            <SelectItem key={v} value={v}>
                              {l}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </Field>
                  )}
                </div>
              </>
            )}
          </div>
        </ScrollArea>
        <SheetFooter className="flex-row items-center justify-between border-t p-4">
          <span className="text-xs text-muted-foreground">
            {res ? `将创建 ${selectedItems.length} 个任务` : "先解析链接"}
          </span>
          <Button variant="shimmer" onClick={create} disabled={!selectedItems.length || creating}>
            {creating ? "创建中…" : "开始"}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
