import { useState } from "react";
import { ShieldCheck } from "lucide-react";
import type { CreatorPermission } from "@bdc/core";
import { api } from "../../../lib/api.ts";
import { useStore } from "../../../lib/store.ts";
import type { CreatorTaskView } from "../../../lib/types.ts";
import {
  Badge,
  Button,
  Card,
  CardContent,
  Field,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../../ui.ts";

const permissionText: Record<CreatorPermission, string> = {
  authorized: "有权访问",
  unconfirmed: "结果为空，无法确认权限",
  unauthorized: "无访问权限",
  unauthenticated: "未登录或登录已失效",
  rate_limited: "请求受限，请稍后再试",
  error: "创作中心请求失败",
};

export function CreatorChannel({
  id,
  aid,
  creator,
}: {
  id: string;
  aid: number | null;
  creator?: CreatorTaskView | null;
}) {
  const accounts = useStore((s) => s.accounts);
  const [accountId, setAccountId] = useState(creator?.accountId ?? "");
  const [result, setResult] = useState<CreatorTaskView | null>(null);
  const [pending, setPending] = useState<"probe" | "crawl" | null>(null);
  const [error, setError] = useState("");
  const account = accounts.find((item) => item.id === accountId);
  const status = [result, creator]
    .filter((item) => item?.accountId === account?.id && item?.aid === aid)
    .reduce<CreatorTaskView | null>(
      (latest, item) => (item && item.checkedAt > (latest?.checkedAt ?? 0) ? item : latest),
      null,
    );

  const request = async (crawl: boolean) => {
    if (!account || !aid || pending) return;
    setPending(crawl ? "crawl" : "probe");
    setError("");
    try {
      const response = await api<{ creator: CreatorTaskView }>(`/tasks/${id}/creator`, { body: { accountId, crawl } });
      setResult(response.creator);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPending(null);
    }
  };

  return (
    <Card className="py-4">
      <CardContent className="space-y-3 px-5">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <ShieldCheck className="size-4 text-muted-foreground" />
          创作中心弹幕 · UP 主 / 骑士
        </h2>
        <p className="text-sm text-muted-foreground">
          选择有权限的 B 站账号。创作中心弹幕单独保存，不计入公开统计或默认导出。
        </p>
        {!aid && <p className="text-sm text-muted-foreground">请先关联原视频，获取 AV 号。</p>}
        {!accounts.length ? (
          <a href="#/accounts" className="text-sm underline">
            先添加 B 站账号
          </a>
        ) : (
          <div className="flex flex-wrap items-end gap-2">
            <Field label="检查账号" className="w-56 max-w-full">
              <Select
                value={account?.id ?? ""}
                disabled={!!pending}
                onValueChange={(value) => {
                  setAccountId(value);
                  setError("");
                }}
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="选择账号" />
                </SelectTrigger>
                <SelectContent>
                  {accounts.map((item) => (
                    <SelectItem key={item.id} value={item.id}>
                      {item.uname || item.masked}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Button
              size="sm"
              variant="outline"
              disabled={!account || !aid || !!pending}
              onClick={() => void request(false)}
            >
              {pending === "probe" ? "检查中…" : "检查 UP 主 / 骑士权限"}
            </Button>
            <Button
              size="sm"
              disabled={!account || !aid || !!pending || status?.permission !== "authorized"}
              onClick={() => void request(true)}
            >
              {pending === "crawl" ? "获取中…" : "获取 UP 渠道弹幕"}
            </Button>
          </div>
        )}
        <div role="status" className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <Badge variant={status?.permission === "authorized" ? "default" : "secondary"}>
            {status ? permissionText[status.permission] : "尚未检查"}
          </Badge>
          {!!status?.pages && (
            <span>
              本次已处理 {status.pages} 页 · {status.fetched} 条
            </span>
          )}
          {status?.crawlError && <span>获取中断：{permissionText[status.crawlError]}</span>}
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
