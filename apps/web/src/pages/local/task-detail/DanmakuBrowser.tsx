import { useEffect, useState } from "react";
import {
  Card,
  CardContent,
  Button,
  Badge,
  Input,
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  Skeleton,
  cn,
} from "../../../ui.ts";
import { api } from "../../../lib/api.ts";
import { fmtNum, fmtProgress, fmtTime, MODE_LABEL, hexColor } from "../../../lib/format.ts";
import type { DmRow } from "../../../lib/types.ts";

export function DanmakuBrowser({ id }: { id: string }) {
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState("all");
  const [sort, setSort] = useState("new");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ total: number; rows: DmRow[] } | null>(null);
  useEffect(() => {
    const p = new URLSearchParams({ page: String(page), size: "50", sort, ...(q ? { q } : {}) });
    if (filter === "deleted") p.set("missing", "deleted");
    if (filter === "system") p.set("missing", "system");
    if (filter === "user") p.set("missing", "user");
    if (filter === "missing") p.set("missing", "1");
    if (filter === "advanced") p.set("advanced", "1");
    if (filter === "realtime") p.set("source", "3");
    const h = setTimeout(() => void api(`/tasks/${id}/danmaku?${p}`).then(setData), 200);
    return () => clearTimeout(h);
  }, [id, q, filter, sort, page]);
  const pages = data ? Math.max(1, Math.ceil(data.total / 50)) : 1;
  return (
    <Card>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap gap-2">
          <Input
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(1);
            }}
            placeholder="搜索弹幕内容"
            className="w-64"
            size="sm"
          />
          <Select
            value={filter}
            onValueChange={(v) => {
              setFilter(v);
              setPage(1);
            }}
          >
            <SelectTrigger size="sm" className="w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部</SelectItem>
              <SelectItem value="deleted">B站已删除 (全部)</SelectItem>
              <SelectItem value="system">疑似系统和谐</SelectItem>
              <SelectItem value="user">疑似用户/UP 删除</SelectItem>
              <SelectItem value="missing">已从弹幕池消失</SelectItem>
              <SelectItem value="advanced">神弹幕</SelectItem>
              <SelectItem value="realtime">实时监听抓到</SelectItem>
            </SelectContent>
          </Select>
          <Select value={sort} onValueChange={setSort}>
            <SelectTrigger size="sm" className="w-36">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="new">最新发送</SelectItem>
              <SelectItem value="old">最早发送</SelectItem>
              <SelectItem value="progress">视频进度</SelectItem>
              <SelectItem value="missing">最近消失</SelectItem>
            </SelectContent>
          </Select>
          <span className="ml-auto self-center text-xs text-muted-foreground">
            {data ? `${fmtNum(data.total)} 条` : ""}
          </span>
        </div>
        <div className="divide-y rounded-xl border">
          {!data && Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="m-2 h-6" />)}
          {data?.rows.map((d) => (
            <div
              key={d.id}
              className={cn("flex items-center gap-3 px-3 py-2 text-sm", d.missingKind === 1 && "bg-destructive/5")}
            >
              <span className="w-14 shrink-0 text-xs text-muted-foreground tabular">{fmtProgress(d.progress)}</span>
              <span className="size-2.5 shrink-0 rounded-full border" style={{ background: hexColor(d.color) }} />
              <span className="min-w-0 flex-1 break-all">{d.content}</span>
              {d.mode >= 4 && (
                <Badge variant="outline" className="shrink-0">
                  {MODE_LABEL[d.mode]}
                </Badge>
              )}
              {d.missingKind === 1 && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Badge variant="destructive" className="shrink-0">
                      {d.missingCause === 1 ? "疑似和谐" : d.missingCause === 2 ? "疑似自删" : "B站已删"}
                    </Badge>
                  </TooltipTrigger>
                  <TooltipContent>{fmtTime(d.missingSince)} 发现 B 站已删除 (本地保留)</TooltipContent>
                </Tooltip>
              )}
              {d.missingKind === 2 && (
                <Badge variant="secondary" className="shrink-0">
                  已挤出
                </Badge>
              )}
              <span className="w-32 shrink-0 text-right text-xs text-muted-foreground tabular">{fmtTime(d.ctime)}</span>
            </div>
          ))}
          {data && !data.rows.length && <div className="py-10 text-center text-sm text-muted-foreground">没有弹幕</div>}
        </div>
        <div className="flex items-center justify-end gap-2 text-sm">
          <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            上一页
          </Button>
          <span className="tabular text-muted-foreground">
            {page} / {pages}
          </span>
          <Button size="sm" variant="outline" disabled={page >= pages} onClick={() => setPage(page + 1)}>
            下一页
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
