<p align="center">
  <img src="docs/assets/banner.svg" alt="弹幕守护" width="100%">
</p>

<p align="center">
  <a href="#快速开始"><img src="https://img.shields.io/badge/Docker-一键启动-00a1d6?style=flat-square&logo=docker&logoColor=white"></a>
  <img src="https://img.shields.io/badge/Node-%E2%89%A522.13-3c873a?style=flat-square&logo=node.js&logoColor=white">
  <img src="https://img.shields.io/badge/TypeScript-核心-3178c6?style=flat-square&logo=typescript&logoColor=white">
  <img src="https://img.shields.io/badge/UI-HX--UI%202.6-fb7299?style=flat-square">
  <img src="https://img.shields.io/badge/版本-3.0-7c83ff?style=flat-square">
</p>

<p align="center"><b>把每一条 B 站弹幕, 在被刷掉之前留下来.</b><br>后向爬取拿全历史弹幕池 · 实时监听守住新弹幕 · B 站删除了, 本地还在.</p>

<p align="center">
  <img src="docs/screenshots/dashboard.webp" width="49%" alt="总览">
  <img src="docs/screenshots/detail-dark.webp" width="49%" alt="任务详情 (深色)">
</p>

---

## 3.0 有什么新东西

> 3.0 是一次整体重写. 在线使用工作流版: https://hengxin666.github.io/BiLiBiLi_DanMu_Crawling/ . 2.x (Python FastAPI + Next.js) 保留在分支 [`v2.x`](https://github.com/HengXin666/BiLiBiLi_DanMu_Crawling/tree/v2.x) 与标签 `V2.0.21`, 本仓库的 [`legacy/`](legacy/) 也有一份; 旧数据可一键迁移.

| | 2.x | **3.0** |
|---|---|---|
| 爬虫核心 | Python, 同步请求阻塞事件循环 | **TypeScript**, 一份代码跑在 Docker 后端 / GitHub Actions / 浏览器 |
| 历史弹幕 | 后向爬取; 续爬 / 补充爬取会逐日回退 | 后向爬取 **修复游标**, 补充爬取 ≤ 5 次请求; 登录失效 / 风控 / 网络错误分类处理 |
| 实时弹幕 | 实验代码, 未接入 | **实时监听**: 自适应间隔, 多轮对账识别 **B站已删除** 的弹幕, 推测 **系统和谐 / 用户自删** |
| 请求量 | 固定间隔 | **智能间隔**: 按每个视频的弹幕到达率 × 时段 × 星期学习; 全局 **每小时请求预算** + 打散 |
| 解析 | 视频 / 多P / 番剧 | + 合集 / 系列 / 收藏夹 (含私密) / **UP 主** / 关注列表多选 / 课程 / 短链, 流式显示进度 |
| 跟踪新增 | — | **订阅**: UP 主新投稿、合集 / 收藏夹新视频、视频补发的 **新分P**, 每天扫描, 时间打散 |
| 登录 | F12 复制 SESSDATA | **扫码登录**, 多账号池: 独立限速、冷却、失效自动停用 |
| 部署 | 多个 compose + GitHub Pages 前端 | **一体化 Docker** (配置页内置) · **工作流版** (Fork 后在自己仓库运行 Actions, 零安装) |
| 可视化 | 基础统计 | 热力图、高能进度条、爬取轨迹、监听轮次、请求量 (按账号)、疑似屏蔽词… 深色模式 |
| 导出 | XML | XML / JSON / CSV, 按 **已删除原因** / 挤出 / 神弹幕 / 时间 / 权重 / 关键词筛选 |

<details>
<summary><b>实测数据</b> (2026-11)</summary>

- 后向爬取模拟 (900 天, 池容量 40, 4 组随机种子): 拿到的弹幕 = 所有日期快照的并集 (理论上限), 请求 169–181 次, 按天爬约 900 次.
- 新视频实测: 一个两天前发布的视频, 历史全量 **3 次请求** 完成.
- 实时池: 同一分段不登录返回 1405 条, 登录返回 10714 条 —— 监听务必登录.
- 智能间隔模拟 14 天: **221 轮** (固定 10 分钟需 2016 轮), 凌晨 ~130 分钟一次, 晚高峰 ~60 分钟一次.
- 删除判定模拟 (实时池每次随机返回 50%, 60 轮): 误报 0, 真删除 10/10 被确认.
- 2.x 数据迁移: 39 万条弹幕与凭证导入, 14/14 个旧任务自动补全封面 / BV / 时长并恢复爬取记录.

</details>

## 它是怎么工作的

<p align="center"><img src="docs/assets/flow.svg" width="100%" alt="流程"></p>

1. **后向爬取历史**: 历史接口返回 "某天结束时的弹幕池快照" (有容量上限). 从今天开始, 取快照中最早一条 *非保护* 弹幕的日期作为下一跳, 仍是同一天就退一天, 直到快照为空. 跳过所有没变化的日子 (原理见 [#14](https://github.com/HengXin666/BiLiBiLi_DanMu_Crawling/issues/14)).
2. **补齐再监听**: 历史一次只覆盖一个连贯区间. 进入监听前自动把右边界补到现在; 进入监听后本地 "最新时间" 来自实时池, 区间判断不再成立, 只能从头重爬.
3. **实时监听**: 每轮拉全部 6 分钟分段, 新弹幕入库; 与上一轮对账, 连续缺席到 "其实还在" 的概率 < 10⁻⁵ 且至少 4 轮、复查两次仍不在, 才判定消失. 比分段内现存最早弹幕还新的记为 **B站删除**, 其余记为 **挤出**.
4. **智能间隔**: λ(t) = base × 时段系数 × 星期系数; 下一轮 = 让预计新弹幕累计到 40 条的时长. 冷启动按发布时长给先验, 有删除时收紧, 总量超预算时统一放大.

<p align="center">
  <img src="docs/screenshots/guide.webp" width="49%" alt="教程">
  <img src="docs/screenshots/monitor-dark.webp" width="49%" alt="实时监听 (深色)">
</p>

## 快速开始

### 本地版 (Docker, 推荐)

```bash
git clone https://github.com/HengXin666/BiLiBiLi_DanMu_Crawling.git
cd BiLiBiLi_DanMu_Crawling
docker compose up -d --build          # 或直接用发布的镜像: ghcr.io/hengxin666/bilibili-danmu-crawling:3
# 打开 http://localhost:28299 → 账号 → 扫码登录 → 新建任务
```

- 数据: `./data/bdc.sqlite`; 设置 `BDC_TOKEN` 开启访问令牌.
- 从 2.x 迁移: 把旧的 `config` 目录挂到 `/legacy` (compose 里已写好), 在 **设置 → 导入旧版数据** 一键导入.

### 工作流版 (零安装, 不需要服务器)

一切都在 **你自己 Fork 的仓库** 里运行, 不打扰任何人, 也没有第三方服务器:

1. **Fork** 本仓库, 打开 Fork 的 **Actions** 页面点启用.
2. (推荐) 在 Fork 的 **Settings → Secrets → Actions** 新建 `BDC_STATE_KEY`, 值随便填一串随机字符 —— 用来加密保存 B 站登录, 续跑和实时监听就不用再扫码.
3. 在工作流版前端贴链接, 点 **复制请求码并打开运行页面**; 在打开的页面点 **Run workflow**, 把请求码粘贴到第一栏 (也可以直接粘贴链接).
4. 打开前端 **我的任务**, 用 B 站 App 扫页面上出现的二维码 (运行日志的 **运行** 步骤里也有一份).
5. 完成后在运行页面下载 **弹幕-xxx** 压缩包; 勾选 "完成后提醒" 会在你的仓库开一个 Issue, GitHub 会发邮件.

> 仓库作者 / 协作者可以直接在本仓库运行, 不需要 Fork. 等待扫码时, 前端「我的任务」会直接显示二维码.

- 进度: 前端 **我的任务** 读取你仓库 `bdc-state` 分支的 `jobs.json` (公开接口, 无需令牌).
- 超过 6 小时自动接力续跑; 实时监听由 `弹幕实时监听` 工作流接手: 只在有监听任务时运行, 每次跑完等到下一个到期时间再接力 (没有任务就不会产生任何运行).
- 停止监听: Run workflow, 第一栏填 `stop:任务ID`.
- 前端是纯静态页面, 没有后端, 不接触任何凭证. 需要长期监听, 推荐用上面的 Docker 本地版 (Actions 单次运行最长 6 小时, 监听靠接力维持).

## 截图

| 爬取任务 (收藏夹 → 稿件 → 分P) | 爬取过程 |
|---|---|
| ![](docs/screenshots/tasks.webp) | ![](docs/screenshots/history.webp) |
| **新建任务 (流式解析)** | **导出筛选** |
| ![](docs/screenshots/newtask.webp) | ![](docs/screenshots/export.webp) |

## 开发

```bash
pnpm install
pnpm --filter @bdc/server dev     # 后端 http://localhost:28299
pnpm --filter @bdc/web dev        # 前端 http://localhost:5173 (代理 /api)
pnpm test                         # 核心测试: 后向爬取完整性 / 删除判定 / 智能间隔 / WBI
pnpm --filter @bdc/action demo -- <链接>   # 本机模拟一次工作流 (BDC_LOCAL=1)
```

| 目录 | 内容 |
|---|---|
| `packages/core` | 爬虫核心: protobuf、接口与错误分类、凭证池、解析、后向爬取、实时监听、智能间隔、WBI、导出、工作流协议 |
| `apps/server` | Hono + node:sqlite: REST + SSE、统一调度与请求预算、订阅、旧数据导入与回填、托管前端 |
| `apps/web` | Vite + React 19 + HX-UI 2.6.0 (锁定在 `vendor/`, 统一经 `src/ui.ts` 引用); 本地版 / 工作流版两种构建 |
| `apps/action` | GitHub Actions 脚本 (手动运行 / 接力续跑 / 定时监听) |
| `legacy/` | 2.x Python 后端与 Next.js 前端 (只读保留) |

设计与实测记录见 [`docs/v3-design.md`](docs/v3-design.md).

## 许可证

- 不允许商用行为
- 产生不良后果, 与作者无关
- 必要时, 请标明出处

## 致谢

- [哔哩哔哩 - API 收集整理](https://github.com/SocialSisterYi/bilibili-API-collect)
- BiliPlus 全弹幕下载器的思路
- [HX-UI](https://github.com/HengXin666/HX-UI)

## 更新日志

- [2026-11-28 20:00:00] [V3.0.0] **3.0 正式版: TypeScript 全量重写**. 2.x 保留在分支 `v2.x` / 标签 `V2.0.21`.
    - 爬虫核心改为 TypeScript, 同一份代码跑在 Docker 后端、GitHub Actions 和浏览器里.
    - 历史弹幕: 修复后向爬取游标 (旧版续爬 / 补充爬取会逐日回退); 登录失效、风控、网络错误分类处理; 修复 `bin` 接口返回 304 时报错.
    - 新增 **实时监听**: 持续拉取实时弹幕池, 在 B 站删除前存下弹幕; 多轮对账 + 复查识别 **B站已删除** 与 **被挤出**, 并推测 "疑似系统和谐 / 疑似用户删除", 给出疑似屏蔽词.
    - 新增 **智能间隔**: 按每个视频的弹幕到达率 × 时段 × 星期在线学习, 冷启动按发布时长估计; 全局每小时请求预算 + 令牌桶 + 打散, 监听再多也不会集中请求.
    - 新增 **订阅**: UP 主 (含关注列表多选)、合集、系列、收藏夹、番剧、单视频新分P, 每天扫描, 自动加入同一分组; 可选 "只跟踪以后新发".
    - 新增 **TV 端扫码登录与授权续期** (参考 HX-Workflows): 快到期或失效时自动用 refresh_token 续期, 不用反复扫码.
    - 解析: 视频 / 多P / 合集 / 系列 / 收藏夹 (含私密, 可指定账号) / UP 主 / 番剧 / 课程 / 短链 / cid, 流式显示进度.
    - 部署: 一体化 Docker 镜像 (GHCR); 工作流版改为 Fork 后在自己仓库 Run workflow, 二维码在前端「我的任务」直接显示, 不再使用 Issue; GitHub Pages 前端为纯静态页面.
    - 界面: 改用 HX-UI 2.6.0; 任务树 (收藏夹 → 稿件 → 分P, 带封面)、流程图与教程、顶部状态条、按账号的负载面板、全部暂停 / 恢复、深色模式; 所有图表补齐坐标轴与单位.
    - 导出: XML / JSON / CSV, 可按删除原因 / 挤出 / 神弹幕 / 时间 / 权重 / 关键词筛选.
    - 2.x 数据一键迁移: 导入弹幕与凭证, 从旧日志恢复爬取记录, 自动补全封面 / BV / 时长.

### 2.x 及以前

- [2025-08-21 22:36:59] [V2.0.20] **V2.0 第一个正式版本**! 完成所有预期功能, 通过支持 Docker 部署.

- [2025-08-07 17:03:35] [V2.0.0-Beta_18] 更新py部分, 以支持`pyinstaller`打包和运行时路径正确.

- [2025-07-30 10:29:10] [V2.0.0-Beta_15]
    - 支持 `补充 爬取历史弹幕` (用于长时间没有爬取, 又不希望重新爬取): (修复: ([#25](https://github.com/HengXin666/BiLiBiLi_DanMu_Crawling/issues/25) 的 `最后一点`: `当前的策略下若某天爬取完成, 之后无法更新弹幕 (e.g. 创建时是07.15-07.25,爬完后改为07.28则无法对07.26-07.28时间段爬取); 可以采取新建一个表保存需爬取的时段, 再在爬取时更新状态(未爬取|已爬取|跳过/无弹幕)`))
        - 扫描本地弹幕数据库中最晚(最新)的弹幕的日期. 作为 [L, R] 的 L
        - 以当前时间作为 R, 进行爬取. 用户只需要点击 `运行`, 如果该任务原本处于 `爬取历史弹幕完成`, 则会自动进行 `补充 爬取历史弹幕`.
    - 前端现在完成任务后会同步删除缓存的 taskId, 不需要点击暂停再运行.
    > 已知问题: 点击运行和暂停, 前端的数据展示并不会立即更新, 必须要等待建立ws连接后的发生配置更新信息时候, 才更新.

- [2025-07-29 10:36:31] [V2.0.0-Beta_14]
    1. 修复: ([#25](https://github.com/HengXin666/BiLiBiLi_DanMu_Crawling/issues/25)) `同cid的不同任务会显示相同的任务日志(连接到了相同的ws端内容)`, 原因是前端的 LogHashMap 依然是以cid为key, 而不是cid.
    2. 实装Bas弹幕专包爬取在协程工作函数中
    3. 为前端暂停时候新增输出, 并且修改为被动退出 (即发送关闭给服务器后, 让服务器关闭ws, 以防止缺少信息...)
    4. 新增对 `前的策略下若某天爬取完成, 之后无法更新弹幕` 描述的架构于临时架构说明...

- [2025-07-25 23:07:45] [V2.0.0-Beta_13] [#25](https://github.com/HengXin666/BiLiBiLi_DanMu_Crawling/issues/25): ` ws后端传输缺失: 当开始一个任务后, 第一次爬取的日期不会显示在web端而仅会出现在后端log`; 现在为后端新增一个 运行时消息队列, 如果前端消息小于该队列, 则补充消息; 并且提供文件日志, 不同推送ws, 仅供查看. 命名为 `{cid}_log.log`. 新增一个接口.

- [2025-07-20 14:20:25] [V2.0.0-Beta_12] 简单编写了 Web 关于界面

- [2025-07-20 13:49:01] [V2.0.0-Beta_11] 修复爬取时候因使用时间戳不是北京时间而导致丢失弹幕的问题 [#23](https://github.com/HengXin666/BiLiBiLi_DanMu_Crawling/issues/23)

- [2025-07-20 11:31:50] [V2.0.0-Beta_10] 修复弹幕导出的格式错误问题(有两个字段写错了)

- [2025-07-18 16:47:02] [V2.0.0-Beta_09] 新增弹幕处理web界面(新建文件夹); 发现问题

    1. 导出弹幕很慢, 因为需要先从数据库中查询, 然后再组装为 xml, 对于 100w 弹幕, 需要十几秒
    2. 弹幕可能不全面, 虽然爬取的很多, 但是不知道为什么高级弹幕比较少, 我的代码应该不会出问题啊qwq (今晚回去统计一下)

    3. @todo 还需要写爬取 Bas弹幕 的协程任务函数

- [2025-07-18 15:10:10] [V2.0.0-Beta_08] 修改部分接口, 因为需要支持相同cid情况, 因此为许多接口拓展出配置文件的唯一id: configId; 前端支持实时更新弹幕爬取状况, 支持删除配置

- [2025-07-16 10:22:32] [V2.0.0-Beta_07] 重构的新版本, 支持了xml导出(可选是否导出权重 (如果权重为0则不显示)); 支持爬取全弹幕; 目前还差支持 Bas弹幕 爬取; 以及前端的爬取事实状态的更新

---

- [2025-07-11 23:15:01] [V1.5.1] 修复 [#21](https://github.com/HengXin666/BiLiBiLi_DanMu_Crawling/issues/21) 爬取代码弹幕和bas直接显示内容为零的问题 (原因是爬取BAS弹幕专包时候没有使用新的解析方式)
- [2025-07-10 21:40:32] [V1.5.0] 修复了 [#18](https://github.com/HengXin666/BiLiBiLi_DanMu_Crawling/issues/18) 和 [#19](https://github.com/HengXin666/BiLiBiLi_DanMu_Crawling/issues/19) 中提到的 XML 转义字符的问题, 现在程序会对这些字符进行转义了!
- [2025-07-04 10:20:23] [V1.4.2] 合并了 [#17](https://github.com/HengXin666/BiLiBiLi_DanMu_Crawling/pull/17) 以支持获取弹幕权重(`权重字段可用于本地过滤弹幕(b站旧版的弹幕等级屏蔽功能)`), 但是似乎解析不到这个字段(?)
- [2025-06-21 23:13:02] [V1.4.1] 修复没有设置凭证, 就开始爬取会导致子线程退出的问题, 现在会及时给出提醒.
- [2025-06-21 23:04:54] [V1.4.0] 添加了一键构建 `AppImage` 的脚本 (自用) | 修改配置文件存放于系统配置文件目录 ([#16](https://github.com/HengXin666/BiLiBiLi_DanMu_Crawling/issues/16)) | 并且文件输出适配 win/linux 的环境
- [2025-06-21 17:31:55] [V1.3.2] 修复输出弹幕XML格式的问题 (注意, 如果需要获取到完整的XML, 需要手动终止爬取; 否则就需要手动为弹幕末尾添加`</i>`; 不然可能会在某些地方解析弹幕出错) ([#15](https://github.com/HengXin666/BiLiBiLi_DanMu_Crawling/issues/15)) | 调整了部分目录结构 | 新增了单独的版本描述文件
- [2025-04-29 21:00:25] [V1.3.1] 支持从番剧获取cid (支持从md、ss、ep号获取) ([#9](https://github.com/HengXin666/BiLiBiLi_DanMu_Crawling/issues/9))
- [2025-01-07 16:10:38] [V1.2.3] 修复无法保存是否使用`跳步爬取`的bug
- [2025-01-07 14:47:55] [V1.2.2] 修复`跳步爬取`, 如果跳出了有效范围, 会不爬取的问题, 即如果跳过了需要爬取的那一天, 则会默认爬取`endDate`那一天, 以防遗漏.
- [2025-01-06 17:30:33] [V1.2.1] 新增`跳步爬取`, 根据弹幕池的特性, 采取跳步爬取模式, 将连续几天的弹幕合并为一天爬取, 可是时间一般为原来的 $\frac{1}{5}$ (详细测试请查看[#8](https://github.com/HengXin666/BiLiBiLi_DanMu_Crawling/issues/8), 原理[#7](https://github.com/HengXin666/BiLiBiLi_DanMu_Crawling/issues/7))
- [2024-12-11 17:13:39] [V1.1.8] 修复指定开始、结束爬取时间无法及时生效的bug, 修复在去重文件时候出现Bas弹幕, 会导致程序崩溃的问题; 优化: 文件默认后缀是xml文件, 改名字不用手动输入后缀.xml
- [2024-11-15 14:56:05] [V1.1.7] 修复无法指定起始日期的bug
- [2024-11-02 13:21:03] [V1.1.6] 修复了一个潜在的f-string错误, 对项目进行`.exe打包`
- [2024-10-31 11:09:40] [V1.1.5] 修复了`始终爬取到当天`的日期显示不跟随的问题, 现在每次开启都会先检查一次日期
- [2024-10-28 21:38:17] [V1.1.4] 修复了`从指定日期开始`功能无法使用的问题, 现在每进行一次顺序爬取都会保存状态, 防止丢失进度.
- [2024-10-28 17:38:43] [V1.1.3] 修复了无限爬取Bas弹幕的Bug
- [2024-10-28 17:32:15] [V1.1.2] 修复了如果在继续爬取的时候, 重命名了文件并打算重新爬取, 导致删除文件, 文件找不到, 而终止线程的BUG
- [2024-10-27 15:06:19] [V1.1.1] 新增简单的弹幕文件操作, 支持去重和合并.
