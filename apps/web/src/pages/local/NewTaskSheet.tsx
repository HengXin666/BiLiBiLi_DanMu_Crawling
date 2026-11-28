import { useMemo, useState } from "react";
import { Link2, Search, Film, FolderHeart, Library, Tv, GraduationCap, Hash, Layers } from "lucide-react";
type DateRange = { from: Date | undefined; to?: Date };
import {
  Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription, SheetFooter, Button, Textarea, Alert, AlertDescription, Tree, type TreeNode,
  RadioGroup, RadioGroupCard, Field, Select, SelectTrigger, SelectValue, SelectContent, SelectItem, DateRangePicker, Badge, Skeleton, toast, ScrollArea,
} from "../../ui.ts";
import { api } from "../../lib/api.ts";
import { go } from "../../lib/router.ts";
import { fmtDur } from "../../lib/format.ts";
import type { Resolved, VideoItem } from "../../lib/types.ts";
import { Cover } from "../../components/bits.tsx";
import { parseTarget } from "@bdc/core";

const KIND_ICON: Record<string, React.ComponentType<{ className?: string }>> = { video: Film, favorite: FolderHeart, season: Library, series: Layers, bangumi: Tv, cheese: GraduationCap, cid: Hash, batch: Link2 };
const KIND_LABEL: Record<string, string> = { video: "视频", favorite: "收藏夹", season: "合集", series: "系列", bangumi: "番剧/影视", cheese: "课程", cid: "cid", batch: "批量", short: "短链" };
const EXAMPLES = [
  ["单视频 / 多P", "https://www.bilibili.com/video/BV1xx411c7mD"],
  ["收藏夹", "https://space.bilibili.com/<mid>/favlist?fid=<fid>"],
  ["合集", "https://space.bilibili.com/<mid>/lists/<sid>?type=season"],
  ["番剧", "https://www.bilibili.com/bangumi/play/ss33802"],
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

  const detected = useMemo(() => input.split(/[\n\s,，]+/).filter(Boolean).map((l) => ({ l, t: parseTarget(l) })), [input]);

  const resolve = async () => {
    setLoading(true); setRes(null);
    try {
      const r = await api<Resolved>("/resolve", { body: { input } });
      setRes(r);
      // 默认勾选第一组 (本视频/收藏夹/正片), 合集等附加组不勾
      setChecked(r.groups[0]?.items.map((_, i) => `${r.groups[0].key}::${i}`) ?? []);
    } catch (e) { toast.error((e as Error).message); }
    finally { setLoading(false); }
  };

  const nodes: TreeNode[] = useMemo(() => (res?.groups ?? []).map((g) => ({
    id: `g::${g.key}`, label: g.title,
    children: g.items.map((it, i) => ({
      id: `${g.key}::${i}`, label: it.title, textValue: it.title,
      trailing: <span className="text-[11px] text-muted-foreground tabular">{it.duration ? fmtDur(it.duration) : ""} · cid {it.cid}</span>,
    })),
  })), [res]);

  const selectedItems: VideoItem[] = useMemo(() => {
    if (!res) return [];
    const seen = new Set<number>();
    const out: VideoItem[] = [];
    for (const id of checked) {
      const [gk, idx] = id.split("::");
      const g = res.groups.find((x) => x.key === gk);
      const it = g?.items[Number(idx)];
      if (it && !seen.has(it.cid)) { seen.add(it.cid); out.push(it); }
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
          title: res.title, kind: res.kind, sourceUrl: res.sourceUrl, cover: res.cover, items: selectedItems, range: [r0, r1],
          history: mode !== "monitor", monitor: mode !== "history", monitorInterval: Number(interval),
        },
      });
      toast.success(`已创建 ${ids.length} 个任务`, { description: mode === "monitor" ? "马上开始第一轮实时抓取" : "已加入队列, 按账号池节奏爬取" });
      onOpenChange(false);
      setRes(null); setInput("");
      go(ids.length === 1 ? `tasks/${ids[0]}` : "tasks");
    } catch (e) { toast.error((e as Error).message); }
    finally { setCreating(false); }
  };

  const Icon = res ? KIND_ICON[res.kind] ?? Film : Link2;
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-2xl">
        <SheetHeader className="border-b p-5">
          <SheetTitle>新建爬取任务</SheetTitle>
          <SheetDescription>粘贴一个或多个链接: 视频、多P、合集、系列、收藏夹、番剧、课程、b23 短链或 cid.</SheetDescription>
        </SheetHeader>
        <ScrollArea className="min-h-0 flex-1">
          <div className="space-y-5 p-5">
            <div className="space-y-2">
              <Textarea value={input} onChange={(e) => setInput(e.target.value)} rows={3} placeholder={"https://www.bilibili.com/video/BV…\n一行一个, 也可以用空格分隔"}
                onKeyDown={(e) => (e.metaKey || e.ctrlKey) && e.key === "Enter" && resolve()} className="font-mono text-sm" />
              <div className="flex flex-wrap items-center gap-1.5">
                {detected.map(({ l, t }, i) => (
                  <Badge key={i} variant={t ? "secondary" : "outline"} dot={t ? "success" : "destructive"} className="max-w-[260px] truncate">
                    {t ? KIND_LABEL[t.type] : "无法识别"} · {l.replace(/^https?:\/\/(www\.)?/, "").slice(0, 32)}
                  </Badge>
                ))}
                {!input && EXAMPLES.map(([n, u]) => (
                  <button key={n} type="button" className="rounded-full border px-2.5 py-0.5 text-xs text-muted-foreground hover:bg-muted" onClick={() => !u.includes("<") && setInput(u)} title={u}>{n}</button>
                ))}
                <Button size="sm" className="ml-auto" onClick={resolve} disabled={!input.trim() || loading}><Search className="size-3.5" />{loading ? "解析中…" : "解析"}</Button>
              </div>
            </div>

            {loading && <div className="space-y-2"><Skeleton className="h-20 w-full" /><Skeleton className="h-40 w-full" /></div>}

            {res && (
              <>
                <div className="flex gap-4 rounded-2xl border p-3">
                  <Cover src={res.cover} className="h-20 w-32 shrink-0 rounded-lg" />
                  <div className="min-w-0 space-y-1">
                    <Badge variant="outline"><Icon className="size-3" />{KIND_LABEL[res.kind]}</Badge>
                    <div className="line-clamp-2 font-medium">{res.title}</div>
                    <div className="text-xs text-muted-foreground">共 {res.groups.reduce((a, g) => a + g.items.length, 0)} 个分P, 已选 {selectedItems.length}</div>
                  </div>
                </div>
                {res.hints?.map((h) => <Alert key={h} variant="info"><AlertDescription>{h}</AlertDescription></Alert>)}
                <div className="max-h-80 overflow-auto rounded-2xl border p-2">
                  <Tree nodes={nodes} selectionMode="multiple" checkboxes selected={checked} onSelectedChange={(ids) => setChecked(ids.filter((x) => !x.startsWith("g::")))}
                    defaultExpanded={nodes.slice(0, 1).map((n) => n.id)} size="sm" lines aria-label="选择要爬取的分P" />
                </div>

                <Field label="模式">
                  <RadioGroup value={mode} onValueChange={setMode} className="grid gap-2 sm:grid-cols-3">
                    <RadioGroupCard value="history+monitor" title="历史 + 实时监听" description="先爬完历史, 再持续监听, 推荐" />
                    <RadioGroupCard value="history" title="只爬历史" description="一次性拿全历史弹幕" />
                    <RadioGroupCard value="monitor" title="只实时监听" description="不需要登录, 马上开始" />
                  </RadioGroup>
                </Field>
                <div className="grid gap-4 sm:grid-cols-2">
                  {mode !== "monitor" && (
                    <Field label="历史时间范围" description="留空 = 从现在一直爬到最早">
                      <DateRangePicker value={range} onChange={setRange} placeholder="全部" clearable />
                    </Field>
                  )}
                  {mode !== "history" && (
                    <Field label="监听起始间隔" description="之后按新增/删除情况自动调整">
                      <Select value={interval} onValueChange={setInterval_}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {[["120", "2 分钟 (很热门)"], ["300", "5 分钟"], ["600", "10 分钟"], ["1800", "30 分钟"], ["3600", "1 小时"], ["21600", "6 小时 (冷门)"]].map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}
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
          <span className="text-xs text-muted-foreground">{res ? `将创建 ${selectedItems.length} 个任务` : "先解析链接"}</span>
          <Button variant="shimmer" onClick={create} disabled={!selectedItems.length || creating}>{creating ? "创建中…" : "开始"}</Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
