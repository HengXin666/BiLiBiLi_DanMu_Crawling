import { useMemo, useRef, useState } from "react";
import { Upload, FileText, Download, Trash2, Wrench, Filter } from "lucide-react";
import { toXml, csvChunks, type Danmaku } from "@bdc/core";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Button,
  Input,
  Badge,
  Donut,
  BarCompare,
  HeatCalendar,
  Slider,
  Field,
  Switch,
  toast,
  cn,
} from "../../ui.ts";
import { fmtNum, fmtProgress, MODE_LABEL, fmtTime } from "../../lib/format.ts";
import { Empty, Stat } from "../../components/bits.tsx";

interface Loaded {
  name: string;
  cid: number;
  items: Danmaku[];
}

function parseXml(text: string): { cid: number; items: Danmaku[] } {
  const doc = new DOMParser().parseFromString(text, "text/xml");
  const cid = Number(doc.querySelector("chatid")?.textContent ?? 0);
  const items: Danmaku[] = [];
  doc.querySelectorAll("d").forEach((el) => {
    const p = (el.getAttribute("p") ?? "").split(",");
    // 标准: 时间,模式,字号,颜色,发送时间,池,midHash,dmid[,权重]
    items.push({
      progress: Math.round(parseFloat(p[0]) * 1000),
      mode: +p[1] || 1,
      fontsize: +p[2] || 25,
      color: +p[3] || 0xffffff,
      ctime: +p[4] || 0,
      pool: +p[5] || 0,
      midHash: p[6] ?? "",
      id: p[7] ?? `${p[4]}-${p[6]}-${p[0]}`,
      weight: +(p[8] ?? 0),
      content: el.textContent ?? "",
      action: "",
      attr: 0,
    });
  });
  return { cid, items };
}
function parseJson(text: string): { cid: number; items: Danmaku[] } {
  const j = JSON.parse(text);
  const arr: any[] = Array.isArray(j) ? j : (j.danmaku ?? j.danmakus ?? j.data ?? []);
  return {
    cid: j.cid ?? 0,
    items: arr.map((d) => ({
      id: String(d.id ?? d.idStr),
      progress: d.progress,
      mode: d.mode,
      fontsize: d.fontsize ?? 25,
      color: d.color,
      midHash: d.midHash ?? d.mid_hash ?? "",
      content: d.content,
      ctime: d.ctime,
      weight: d.weight ?? 0,
      action: "",
      pool: d.pool ?? 0,
      attr: d.attr ?? 0,
    })),
  };
}

function download(name: string, data: BlobPart, type: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([data], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/** 纯前端弹幕处理: 导入 XML/JSON, 合并去重, 过滤, 统计, 导出. 不上传任何数据. */
export default function Tools() {
  const [files, setFiles] = useState<Loaded[]>([]);
  const [kw, setKw] = useState("");
  const [minWeight, setMinWeight] = useState(0);
  const [dedupeText, setDedupeText] = useState(false);
  const [drag, setDrag] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const add = async (list: FileList | File[]) => {
    const out: Loaded[] = [];
    for (const f of Array.from(list)) {
      try {
        const text = await f.text();
        const r =
          f.name.endsWith(".json") || text.trimStart().startsWith("{") || text.trimStart().startsWith("[")
            ? parseJson(text)
            : parseXml(text);
        out.push({ name: f.name, ...r });
      } catch (e) {
        toast.error(`${f.name}: ${(e as Error).message}`);
      }
    }
    setFiles((x) => [...x, ...out]);
  };

  const merged = useMemo(() => {
    const m = new Map<string, Danmaku>();
    for (const f of files) for (const d of f.items) if (!m.has(d.id)) m.set(d.id, d);
    let arr = [...m.values()];
    const total = arr.length;
    if (kw) {
      const ks = kw.split(/\s+/).filter(Boolean);
      arr = arr.filter((d) => !ks.some((k) => d.content.includes(k)));
    }
    if (minWeight > 0) arr = arr.filter((d) => !d.weight || d.weight >= minWeight);
    if (dedupeText) {
      const seen = new Set<string>();
      arr = arr.filter((d) => {
        const k = `${Math.floor(d.progress / 5000)}|${d.content}`;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
    }
    arr.sort((a, b) => a.progress - b.progress);
    return { arr, total };
  }, [files, kw, minWeight, dedupeText]);

  const stats = useMemo(() => {
    const modes = new Map<number, number>(),
      daily: Record<string, number> = {},
      content = new Map<string, number>();
    let maxP = 0;
    for (const d of merged.arr) {
      modes.set(d.mode, (modes.get(d.mode) ?? 0) + 1);
      if (d.ctime) {
        const k = fmtTime(d.ctime, false);
        daily[k] = (daily[k] ?? 0) + 1;
      }
      content.set(d.content, (content.get(d.content) ?? 0) + 1);
      if (d.progress > maxP) maxP = d.progress;
    }
    const bin = Math.max(1000, Math.ceil((maxP + 1) / 100));
    const dens = new Array(Math.ceil((maxP + 1) / bin)).fill(0);
    for (const d of merged.arr) dens[Math.floor(d.progress / bin)]++;
    const days = Object.keys(daily).sort();
    return {
      modes: [...modes],
      daily,
      end: days.length ? new Date(days.at(-1)!) : undefined,
      top: [...content].sort((a, b) => b[1] - a[1]).slice(0, 10),
      dens: dens.map((n, i) => ({ t: fmtProgress(i * bin), n })),
    };
  }, [merged]);

  const cid = files[0]?.cid ?? 0;
  const base = files.length === 1 ? files[0].name.replace(/\.(xml|json)$/i, "") : `merged-${files.length}`;

  return (
    <div className="space-y-5">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          void add(e.dataTransfer.files);
        }}
        onClick={() => input.current?.click()}
        className={cn(
          "flex cursor-pointer flex-col items-center justify-center gap-2 rounded-3xl border-2 border-dashed px-6 py-10 text-center transition-colors",
          drag ? "border-[var(--brand)] bg-[var(--brand)]/5" : "hover:bg-muted/40",
        )}
      >
        <Upload className="size-6 text-muted-foreground" />
        <div className="font-medium">拖入弹幕文件, 或点击选择</div>
        <div className="text-sm text-muted-foreground">
          支持 B 站 XML / 本工具导出的 JSON, 多个文件会按 dmid 合并去重. 全程在浏览器里处理.
        </div>
        <input
          ref={input}
          type="file"
          multiple
          accept=".xml,.json"
          className="hidden"
          onChange={(e) => e.target.files && add(e.target.files)}
        />
      </div>

      {files.length === 0 ? (
        <Empty
          icon={Wrench}
          title="还没有导入文件"
          desc="可以把旧版导出的 XML 和新版的合并, 过滤掉关键词或低权重弹幕, 再导出给播放器用."
        />
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            {files.map((f, i) => (
              <Badge key={i} variant="secondary" className="gap-1.5">
                <FileText className="size-3" />
                {f.name} · {fmtNum(f.items.length)}
                <button onClick={() => setFiles(files.filter((_, k) => k !== i))}>
                  <Trash2 className="size-3" />
                </button>
              </Badge>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="合并后 (去重)" value={merged.total} />
            <Stat label="过滤后" value={merged.arr.length} />
            <Stat label="神弹幕" value={merged.arr.filter((d) => d.mode >= 7).length} />
            <Stat label="发送用户" value={new Set(merged.arr.map((d) => d.midHash)).size} />
          </div>
          <div className="grid gap-4 lg:grid-cols-3">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Filter className="size-4" />
                  过滤
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <Field label="屏蔽关键词" description="空格分隔">
                  <Input value={kw} onChange={(e) => setKw(e.target.value)} placeholder="例如: 前排 打卡" />
                </Field>
                <Field
                  label="最低权重"
                  description="B 站屏蔽等级, 0 = 不过滤"
                  aside={<span className="tabular">{minWeight}</span>}
                >
                  <Slider value={[minWeight]} min={0} max={10} step={1} onValueChange={(v) => setMinWeight(v[0])} />
                </Field>
                <Field label="合并 5 秒内的重复内容" orientation="horizontal">
                  <Switch checked={dedupeText} onCheckedChange={setDedupeText} />
                </Field>
                <div className="flex flex-wrap gap-2 pt-2">
                  <Button
                    size="sm"
                    onClick={() =>
                      download(`${base}.xml`, toXml(cid, merged.arr, { includeWeight: true }), "application/xml")
                    }
                  >
                    <Download className="size-3.5" />
                    XML
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      download(`${base}.json`, JSON.stringify({ cid, danmaku: merged.arr }), "application/json")
                    }
                  >
                    JSON
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => download(`${base}.csv`, [...csvChunks(merged.arr)].join(""), "text/csv")}
                  >
                    CSV
                  </Button>
                </div>
              </CardContent>
            </Card>
            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle>高能进度条</CardTitle>
                <CardDescription>视频内弹幕密度</CardDescription>
              </CardHeader>
              <CardContent>
                <BarCompare data={stats.dens} x="t" series={[{ key: "n", label: "弹幕" }]} height={230} />
              </CardContent>
            </Card>
            <Card className="lg:col-span-3">
              <CardHeader>
                <CardTitle>每日弹幕热力</CardTitle>
              </CardHeader>
              <CardContent>
                <HeatCalendar values={stats.daily} end={stats.end} weeks={53} unit="条" />
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>类型</CardTitle>
              </CardHeader>
              <CardContent>
                <Donut
                  data={stats.modes.map(([m, n]) => ({ key: String(m), label: MODE_LABEL[m] ?? `类型${m}`, value: n }))}
                  centerLabel="类型"
                />
              </CardContent>
            </Card>
            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle>刷屏最多</CardTitle>
              </CardHeader>
              <CardContent className="space-y-1.5">
                {stats.top.map(([c, n]) => (
                  <div key={c} className="flex justify-between gap-3 text-sm">
                    <span className="truncate">{c}</span>
                    <span className="tabular text-muted-foreground">{fmtNum(n)}</span>
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
