import { useEffect, useMemo, useState } from "react";
import { Download } from "lucide-react";
import {
  Button,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  Field,
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
  Switch,
  Input,
  Slider,
  RadioGroup,
  RadioGroupCard,
} from "../../ui.ts";
import { api, exportUrl, type ExportFormat } from "../../lib/api.ts";
import { fmtNum } from "../../lib/format.ts";

interface Counts {
  total: number;
  deleted: number;
  system: number;
  user: number;
  evicted: number;
  advanced: number;
}

/** 导出: 格式 + 筛选 (B站已删除 / 挤出 / 神弹幕 / 时间 / 权重 / 屏蔽词) */
export function ExportDialog({ id, title }: { id: string; title: string }) {
  const [open, setOpen] = useState(false);
  const [c, setC] = useState<Counts | null>(null);
  const [fmt, setFmt] = useState<ExportFormat>("xml");
  const [deleted, setDeleted] = useState("include");
  const [evicted, setEvicted] = useState(true);
  const [advancedOnly, setAdvancedOnly] = useState(false);
  const [weight, setWeight] = useState(true);
  const [minWeight, setMinWeight] = useState(0);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [kw, setKw] = useState("");
  useEffect(() => {
    if (open) void api<Counts>(`/tasks/${id}/export/count`).then(setC);
  }, [open, id]);

  const qs = useMemo(() => {
    const p = new URLSearchParams();
    if (deleted !== "include") p.set("deleted", deleted);
    if (!evicted) p.set("evicted", "exclude");
    if (advancedOnly) p.set("advanced", "1");
    if (fmt === "xml" && weight) p.set("weight", "1");
    if (minWeight) p.set("minWeight", String(minWeight));
    if (from) p.set("from", String(Math.floor(Date.parse(`${from}T00:00:00+08:00`) / 1000)));
    if (to) p.set("to", String(Math.floor(Date.parse(`${to}T23:59:59+08:00`) / 1000)));
    if (kw.trim()) p.set("kw", kw.trim());
    const s = p.toString();
    return s ? `&${s}` : "";
  }, [deleted, evicted, advancedOnly, weight, minWeight, from, to, kw, fmt]);

  const estimate =
    c && fmt !== "binpb"
      ? (() => {
          let n = c.total;
          if (deleted === "exclude") n -= c.deleted;
          if (deleted === "only") n = c.deleted;
          if (deleted === "system") n = c.system;
          if (deleted === "user") n = c.user;
          if (deleted === "no-system") n -= c.system;
          if (deleted === "no-user") n -= c.user;
          if (!evicted && !["only", "system", "user"].includes(deleted)) n -= c.evicted;
          return Math.max(0, n);
        })()
      : null;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        <Download className="size-4" />
        导出
      </Button>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>导出弹幕</DialogTitle>
          <DialogDescription className="truncate">{title}</DialogDescription>
        </DialogHeader>
        <div className="space-y-5">
          <Field label="格式">
            <RadioGroup
              value={fmt}
              onValueChange={(value) => setFmt(value as ExportFormat)}
              className="grid grid-cols-2 gap-2 sm:grid-cols-4"
            >
              <RadioGroupCard value="xml" title="XML" description="B站标准, 播放器可用" />
              <RadioGroupCard value="json" title="JSON" description="全部字段" />
              <RadioGroupCard value="csv" title="CSV" description="Excel 打开" />
              <RadioGroupCard value="binpb" title="DanUni v3" description=".binpb · 弹幕工具" />
            </RadioGroup>
          </Field>
          {fmt === "binpb" ? (
            <p className="text-sm text-muted-foreground">
              导出完整的公开渠道归档，保留已保存的原始响应和来源信息。可直接导入「弹幕工具」；不应用筛选，也不包含创作中心私有数据。
            </p>
          ) : (
            <>
              <Field
                label="B站已删除的弹幕"
                description={
                  c
                    ? `共 ${fmtNum(c.deleted)} 条, 其中疑似系统和谐 ${fmtNum(c.system)}, 疑似用户/UP 删除 ${fmtNum(c.user)}`
                    : undefined
                }
              >
                <Select value={deleted} onValueChange={setDeleted}>
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="include">全部保留</SelectItem>
                    <SelectItem value="exclude">全部去掉</SelectItem>
                    <SelectItem value="no-user">去掉疑似用户/UP 主动删除的 (保留被和谐的)</SelectItem>
                    <SelectItem value="no-system">去掉疑似系统和谐的</SelectItem>
                    <SelectItem value="only">只导出 B站已删除的</SelectItem>
                    <SelectItem value="system">只导出疑似系统和谐的</SelectItem>
                    <SelectItem value="user">只导出疑似用户/UP 删除的</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field
                  label="包含被挤出池子的弹幕"
                  orientation="horizontal"
                  description={c ? `${fmtNum(c.evicted)} 条` : undefined}
                >
                  <Switch checked={evicted} onCheckedChange={setEvicted} />
                </Field>
                <Field
                  label="只要神弹幕"
                  orientation="horizontal"
                  description={c ? `${fmtNum(c.advanced)} 条` : undefined}
                >
                  <Switch checked={advancedOnly} onCheckedChange={setAdvancedOnly} />
                </Field>
                {fmt === "xml" && (
                  <Field label="XML 里写入屏蔽权重" orientation="horizontal">
                    <Switch checked={weight} onCheckedChange={setWeight} />
                  </Field>
                )}
              </div>
              <Field label="发送时间 (可选)">
                <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2">
                  <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
                  <span className="text-muted-foreground">~</span>
                  <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
                </div>
              </Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="最低屏蔽权重" aside={<span className="tabular">{minWeight || "不限"}</span>}>
                  <Slider value={[minWeight]} min={0} max={10} step={1} onValueChange={(v) => setMinWeight(v[0])} />
                </Field>
                <Field label="屏蔽关键词" description="空格分隔">
                  <Input value={kw} onChange={(e) => setKw(e.target.value)} placeholder="前排 打卡" />
                </Field>
              </div>
            </>
          )}
        </div>
        <DialogFooter className="items-center sm:justify-between">
          <span className="text-xs text-muted-foreground">
            {estimate != null
              ? `约 ${fmtNum(estimate)} 条${from || to || kw || minWeight || advancedOnly ? " (时间/权重/关键词筛选前)" : ""}`
              : ""}
          </span>
          <Button asChild variant="shimmer">
            <a href={exportUrl(id, fmt, qs)} onClick={() => setOpen(false)}>
              <Download className="size-4" />
              导出
            </a>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
