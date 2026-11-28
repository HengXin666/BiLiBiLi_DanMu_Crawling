import { useEffect, useState } from "react";
import { Gauge, Radar, FolderInput, Palette } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle, Button, Slider, Field, Input, toast, useTheme, cn, Alert, AlertDescription } from "../../ui.ts";
import { api } from "../../lib/api.ts";
import { store } from "../../lib/store.ts";

interface Settings { interval: [number, number]; monitorInterval: number; monitorMin: number; monitorMax: number; maxConcurrent: number }
const ACCENTS = ["indigo", "rose", "emerald", "amber", "zinc", "ink"] as const;

export default function SettingsPage() {
  const [s, setS] = useState<Settings | null>(null);
  const [legacyDir, setLegacyDir] = useState("");
  const [importing, setImporting] = useState(false);
  const { accent, setAccent } = useTheme();
  useEffect(() => {
    void api<Settings>("/settings").then(setS);
    void api<{ defaultDir: string | null }>("/import/legacy").then((r) => setLegacyDir(r.defaultDir ?? ""));
  }, []);
  if (!s) return null;
  const save = async (p: Partial<Settings>) => {
    const n = await api<Settings>("/settings", { method: "PUT", body: { ...s, ...p } });
    setS(n); toast.success("已保存");
  };
  const doImport = async () => {
    setImporting(true);
    try {
      const r = await api<{ tasks: number; danmaku: number; accounts: number; skipped: string[] }>("/import/legacy", { body: { dir: legacyDir } });
      toast.success(`导入 ${r.tasks} 个任务, ${r.danmaku} 条弹幕, ${r.accounts} 个凭证`, { description: r.skipped.length ? `${r.skipped.length} 个文件跳过` : undefined });
      void store.refresh();
    } catch (e) { toast.error((e as Error).message); }
    finally { setImporting(false); }
  };

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2"><Gauge className="size-4" />请求节奏</CardTitle><CardDescription>每个账号两次请求之间的随机间隔. 越小越快, 也越容易被风控.</CardDescription></CardHeader>
        <CardContent className="space-y-6">
          <Field label="每账号请求间隔" aside={<span className="tabular">{s.interval[0]}–{s.interval[1]} 秒</span>}>
            <Slider value={s.interval} min={1} max={30} step={0.5} onValueChange={(v) => setS({ ...s, interval: [v[0], v[1]] })} onValueCommit={(v) => save({ interval: [v[0], v[1]] })} thumbLabels={["最小", "最大"]} />
          </Field>
          <Field label="同时运行的历史任务" description="实际并发 = min(这个值, 有效账号数 × 2)" aside={<span className="tabular">{s.maxConcurrent}</span>}>
            <Slider value={[s.maxConcurrent]} min={1} max={16} step={1} onValueChange={(v) => setS({ ...s, maxConcurrent: v[0] })} onValueCommit={(v) => save({ maxConcurrent: v[0] })} />
          </Field>
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2"><Radar className="size-4" />实时监听默认值</CardTitle><CardDescription>间隔会自适应: 有新弹幕缩短, 发现删除直接拉到最短, 长时间没变化慢慢拉长.</CardDescription></CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-3">
          <Field label="起始间隔 (分钟)"><Input type="number" value={Math.round(s.monitorInterval / 60)} onChange={(e) => setS({ ...s, monitorInterval: +e.target.value * 60 })} onBlur={() => save({})} /></Field>
          <Field label="最短 (分钟)"><Input type="number" value={Math.round(s.monitorMin / 60)} onChange={(e) => setS({ ...s, monitorMin: +e.target.value * 60 })} onBlur={() => save({})} /></Field>
          <Field label="最长 (分钟)"><Input type="number" value={Math.round(s.monitorMax / 60)} onChange={(e) => setS({ ...s, monitorMax: +e.target.value * 60 })} onBlur={() => save({})} /></Field>
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2"><FolderInput className="size-4" />导入旧版数据</CardTitle><CardDescription>2.x Python 版的 reqData 目录 (含 *_config.json 和 *_dm_data.db). Docker 里把旧的 config 目录挂到 /legacy 即可.</CardDescription></CardHeader>
        <CardContent className="flex gap-2">
          <Input value={legacyDir} onChange={(e) => setLegacyDir(e.target.value)} placeholder="/legacy/reqData" className="font-mono" />
          <Button onClick={doImport} disabled={!legacyDir || importing}>{importing ? "导入中…" : "导入"}</Button>
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2"><Palette className="size-4" />外观</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap gap-2">
            {ACCENTS.map((a) => (
              <button key={a} type="button" onClick={() => setAccent(a)} data-theme={a}
                className={cn("flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm capitalize", accent === a && "ring-2 ring-ring")}>
                <span className="size-3 rounded-full bg-[var(--brand)]" />{a}
              </button>
            ))}
          </div>
          <Alert><AlertDescription>需要访问控制时, 给容器设置环境变量 <code>BDC_TOKEN</code>.</AlertDescription></Alert>
        </CardContent>
      </Card>
    </div>
  );
}
