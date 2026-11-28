# 3.0 设计说明 (main-2.0 分支)

## 需求 → 实现

| 需求 | 实现 |
|---|---|
| 不影响远程主分支和部署 | 只在本地 `main-2.0` 提交, 不 push. 新 workflow 只响应 issues / issue_comment / schedule / 手动, 且 issues/schedule 只在默认分支生效; `deploy.yaml` 未改动 |
| 爬取思路正确且最省请求 | `packages/core/src/history.ts`. 用 "弹幕池模型" 做了模拟测试: 4 组随机视频 (900 天, 池容量 40, 有爆发日与空档), 拿到的弹幕 = 所有日期快照并集 (理论上限), 请求 169–181 次 (按天需要 ~900 次) |
| 多P / 收藏夹 / 合集 等一键解析 | `packages/core/src/resolve/`: 视频(含所属合集)、多P、合集(season)、系列(series)、收藏夹、番剧/影视(含 PV 等 section)、课程、b23 短链、cid; 支持多行批量 |
| 实时弹幕 (监听) | `packages/core/src/realtime.ts` + 服务端调度: 自适应间隔, 每轮对账识别删除 |
| 一体化 Docker | 单镜像 (`Dockerfile`): Node 后端 + 内置前端配置页, 单端口 28299, 数据 `/data/bdc.sqlite` |
| 纯前端 → 工作流模式 | 前端 (GitHub Pages, `build:workflow`) 只生成预填 Issue; `bdc-crawl.yml` 在 Actions 中扫码登录/解析/爬取/打包/通知; `bdc-monitor.yml` 定时监听 |
| 登录简化 | 本地版: 服务端调用 B 站扫码登录接口, 页面显示二维码. 工作流版: runner 生成二维码写入 Issue 状态卡片, 前端渲染; 凭证只在 runner 内存 |
| 通知 | Issue 状态卡片实时编辑; 需要扫码 / 完成 / 失败 / 发现删除 / 每日摘要时 @ 作者 (GitHub 邮件 + App 推送); 阶段标签 `bdc:*`; 完成自动关闭; 前端浏览器通知 |
| UI 换 HX-UI 2.x 并锁版本 | `apps/web/vendor/hx-ui-2.6.0.tgz` + `file:` 依赖 + lockfile; 所有组件经 `apps/web/src/ui.ts` 引用 |

## 修掉的旧版问题

1. 登录失效 (`-101`) 被当作超时重试 5 次后标记 "封禁" → 现在按错误码分类 (auth / rate / notfound / network …), 页面显示真实原因, 登录后自动继续.
2. BAS 专包重试分支引用未定义的 `maeTime` → 协程崩溃.
3. `async` 里用同步 `requests` 阻塞事件循环.
4. 后向爬取只用 "本次新增" 弹幕更新游标 → 暂停后继续 / 补充爬取时游标只能一天一天地退. 现在用整个快照计算最早时间 (测试里补充爬取 ≤ 5 次请求).
5. 多 cookie 只是随机挑 → 每个账号独立限速、冷却 (风控指数退避)、失效剔除; 并发 = min(设置, 有效账号 × 2).
6. 旧数据库的 int64 dmid 超出 JS 安全整数 → 统一用字符串 id.

## 实时池的实测发现 (2026-11-28)

- 同一视频同一分段, 连续两次请求返回的条数可以差很多 (例: 1405 条 vs 10715 条), 实时池不是确定的快照.
  所以: (a) 反复监听能拿到远超 "B 站显示弹幕数" 的弹幕 (测试视频显示 2000, 本地已 1.2 万);
  (b) "这轮没看到" 不等于被删除.
- 删除判定改为序贯检验: 每轮估计分段召回率 r, 缺席时累加 log(1-r), 累计概率 < 1e-5 且至少连续缺席 4 轮才判定消失 (单轮返回率按最多 95% 计, 因为 "全量" 响应也会偶尔漏个别弹幕); 再按发送时间区分 "删除/屏蔽" 与 "池满挤出". 模拟 50% 随机抽样 60 轮: 误报 0, 真删除 10/10 被确认.
- 自适应间隔用 "上一轮之后新发送的弹幕数" 而不是 "新入库数".
- `webView` 的 `segTotal` 对短视频也给 100; 有时长按时长算分段, 没有时长则连续两段为空即停止. 有的老视频存在超出视频时长的弹幕 (例: 3 分钟视频有 25 分钟处的弹幕), 所以没有时长时不能只看时长.

## 未完成 / 需要你确认

- 历史弹幕的端到端实测需要一个有效登录 (本机配置里的 SESSDATA 已过期): 打开本地版 → 账号 → 扫码登录 → 对任意任务点 "开始/继续".
- 工作流版只在本机用模拟 GitHub 跑通了 (`pnpm --filter @bdc/action demo`), 真正的 Actions 需要合并到默认分支 (或 Fork) 后才会触发.
- 仓库可选 Secret `BDC_STATE_KEY`: 设置后超过 6 小时的续跑不需要重新扫码.
- 直播间弹幕不在本轮范围.

## 第三轮 (2026-11-28)

- **智能间隔** (`packages/core/src/planner.ts`): 到达率 λ(t) = base × 时段系数 × 星期系数. base 按每轮 "新发送弹幕数 / 时长" EWMA 学习, 冷启动按发布时长给先验; 时段/星期曲线全局学习并逐步混入视频自己的曲线. 间隔 = 让 ∫λ dt 累计到 target (默认 40 条) 的时长, 按 5 分钟步长积分, 会提前为高峰收紧; 近 24 小时有删除则上限 30 分钟; ±10% 抖动. 模拟 14 天: 221 轮 vs 固定 10 分钟 2016 轮, 凌晨 130 分钟 / 晚高峰 60 分钟.
- **打散与预算**: 监听不再每个任务一个定时器, 统一到期表 + 每秒调度; 令牌桶按 "每小时请求预算" 放行 (最多攒 10 分钟); 预测负载超预算时所有间隔统一放大; 重启 / 恢复时错过的轮次打散到 10~15 分钟; 订阅扫描时间按 id 哈希打散到整个周期.
- **订阅**: UP 主 (`x/space/arc/list`, 无需 WBI; 失败退回 WBI 签名接口) / 合集 / 系列 / 收藏夹 / 番剧 / 单视频 (新分P). 默认每天一次; "只跟踪新发" 首次只建基线 (UP 主只拉列表, 不展开). UP 主订阅对近 30 天的视频额外检查补发分P. 关注列表 `x/relation/followings` 需本人账号.
- **全部暂停 / 恢复**: 冻结历史队列、监听与订阅; 恢复时历史按原样重排, 到期监听打散.
- **旧数据回填**: 从 2.x 日志恢复每一步爬取记录; 用目录名 av 号 / BV / 标题搜索 (WBI) 找到 cid 对应的分P, 补全封面 / BV / 时长 / 发布时间. 实测 14/14 个旧任务补全. 找不到的可以在任务详情里贴链接手动关联.

## 代码组织 (2026-11-28)

- `packages/core/src`: `bili/` (client / errors / pool / proto / wbi / md5) · `resolve/` (parse / resolver / up) · `crawl/` (history / realtime / planner) · `data/` (store / memstore / export) · `types.ts` `time.ts` `workflow.ts`
- `apps/server/src`: `api/` (按领域拆分的路由) · `engine/` (index 与 accounts / history / monitor / tasks / stats / subs) · `store/` (db / legacy / backfill)
- `apps/action/src`: `commands/` (每个子命令一个文件) · `shared/` (state / session)
- `apps/web/src/pages/local/task-detail/`: 任务详情按标签页拆分
- 约定: Prettier (printWidth 120) 格式化后单文件 ≤ 500 行; 注释只写 "为什么", 不复述代码. `pnpm format` / `pnpm format:check`.

## 工作流版改为 Fork + workflow_dispatch (2026-11-28)

- 不再用主仓库的 Issue: 用户在自己 Fork 的仓库 Run workflow, 第一栏填请求码 (`bdc1:` + base64url JSON) 或直接贴链接.
- 浏览器无法调用 B 站登录接口 (CORS), 所以二维码由 runner 生成并打印在运行日志里; 不需要 PAT, 也没有中转服务器.
- 状态: runner 把每个任务写到孤立分支 `bdc-state` 的 `jobs.json` (GITHUB_TOKEN, contents: write); 前端用公开接口 + ETag 读取.
- 登录凭证只在设置了 `BDC_STATE_KEY` 时以 AES-256-GCM 加密存进 state artifact (公开仓库的 artifact 任何登录用户都能下载, 所以绝不明文保存).
- 定时监听只处理 10 分钟内到期的任务, 用登录态请求实时池 (匿名只返回一小部分).
- 通知: GitHub 自带的 Actions 运行通知; 可选在用户自己的仓库开提醒 Issue.
