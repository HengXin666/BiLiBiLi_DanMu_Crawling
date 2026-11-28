import { Card, CardContent, CardHeader, CardTitle } from "../../ui.ts";
import AboutView from "../shared/AboutView.tsx";

export default function About() {
  return (
    <div className="space-y-4">
      <AboutView mode="workflow" />
      <div className="mx-auto grid max-w-5xl gap-4 md:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>工作流版的安全</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm leading-6 text-muted-foreground">
            <p>这个网页只负责生成预填好的 Issue, 由你在 GitHub 上确认. 二维码由 Actions runner 生成, 扫码后的凭证只在 runner 内存里使用, 日志自动打码, 不写进 Issue, 也不经过这个网页.</p>
            <p>结果以 Actions Artifact 提供下载 (保留 30 天). 想完全私有: Fork 仓库, Issue 就会在你自己的仓库由你自己的 Actions 运行.</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Issue 里可用的命令</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm leading-6 text-muted-foreground">
            <p><code>/status</code> 刷新状态卡片 · <code>/retry</code> 从中断处重试 (会重新扫码) · <code>/export</code> 立即导出最新弹幕 · <code>/stop</code> 停止监听并关闭.</p>
            <p>通知: 需要扫码、完成、失败、发现删除 (可选)、每日摘要 (可选) 时机器人会 @ 你, GitHub 会发邮件和 App 推送; 这个页面开着时也会弹浏览器通知.</p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
