import { Card, CardContent, CardHeader, CardTitle, CardDescription, Badge } from "../../ui.ts";

const Section = ({ t, children }: { t: string; children: React.ReactNode }) => (
  <Card><CardHeader><CardTitle>{t}</CardTitle></CardHeader><CardContent className="space-y-2 text-sm leading-6 text-muted-foreground">{children}</CardContent></Card>
);

export default function About() {
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <Card className="bili-gradient border-0 text-white"><CardHeader><CardTitle className="text-xl">工作原理</CardTitle><CardDescription className="text-white/80">两种部署: 本地版 (Docker, 完全私有) 和这个工作流版 (零安装, GitHub Actions 代跑).</CardDescription></CardHeader></Card>
      <Section t="历史弹幕: 后向爬取">
        <p>B 站的历史弹幕接口给出的是 "某一天结束时的弹幕池快照", 池子有容量上限, 新弹幕会把旧的挤出去 (保护弹幕除外).</p>
        <p>我们从今天开始请求快照, 取快照里<b>非保护弹幕</b>最早的发送时间作为下一个日期; 如果仍是同一天 (池子被当天的弹幕塞满), 就退一天. 这样跳过所有 "没有变化" 的日子, 请求数通常只有按天遍历的几分之一, 并且不漏掉历史池里能恢复的任何一条.</p>
      </Section>
      <Section t="实时监听: 赶在刷盘之前">
        <p>B 站会因为新增屏蔽词、举报等原因把弹幕从池子里删掉, 历史快照里也随之消失. 实时监听按 6 分钟分段抓取当前弹幕池, 新弹幕立刻入库.</p>
        <p>热门视频的实时池每次只返回一部分弹幕, 所以 "这轮没看到" 不等于被删除. 我们按每轮的返回率做序贯检验: 一条弹幕连续缺席到 "它其实还在" 的概率低于十万分之一, 并且至少连续缺席 4 轮, 才判定消失; 其中比分段里现存最早的弹幕还新的, 不可能是池满被挤出, 判定为 <Badge variant="destructive">已删除</Badge>. 发现删除后监听间隔会立刻缩到最短.</p>
      </Section>
      <Section t="工作流版的安全">
        <p>前端只负责生成一个预填好的 Issue, 由你在 GitHub 上确认. 登录二维码由 Actions runner 生成, 扫码后凭证只在 runner 内存中使用, 日志中自动打码, 不会写进 Issue, 也不会经过这个网页.</p>
        <p>结果以 Actions Artifact 形式提供下载 (保留 30 天). 机器人通过 Issue 评论 @ 你, GitHub 会发送邮件和 App 推送.</p>
      </Section>
      <Section t="Issue 里可用的命令">
        <p><code>/status</code> 刷新状态卡片 · <code>/retry</code> 从中断处重试 (会重新扫码) · <code>/export</code> 立即导出最新弹幕 · <code>/stop</code> 停止监听并关闭.</p>
      </Section>
    </div>
  );
}
