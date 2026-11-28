import { useState } from "react";
import { Button, Input, toast, Alert, AlertTitle, AlertDescription } from "../../../ui.ts";
import { api } from "../../../lib/api.ts";

export function LinkVideo({ id, cid }: { id: string; cid: number }) {
  const [v, setV] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Alert variant="info">
      <AlertTitle>没有视频信息 (旧版导入或直接输入的 cid)</AlertTitle>
      <AlertDescription className="space-y-2">
        <div>
          贴一个包含 cid {cid} 的视频 / 番剧链接, 就能补全封面、BV、时长和发布时间 (发布时间会让实时监听的间隔更准).
        </div>
        <div className="flex gap-2">
          <Input
            size="sm"
            value={v}
            onChange={(e) => setV(e.target.value)}
            placeholder="https://www.bilibili.com/video/BV… 或 bangumi/play/ss…"
            className="max-w-md"
          />
          <Button
            size="sm"
            disabled={!v || busy}
            onClick={async () => {
              setBusy(true);
              try {
                const r: any = await api(`/tasks/${id}/link`, { body: { input: v } });
                toast.success(`已关联: ${r.videoTitle ?? r.title}`);
              } catch (e) {
                toast.error((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            关联
          </Button>
        </div>
      </AlertDescription>
    </Alert>
  );
}
