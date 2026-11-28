export interface Danmaku {
  /** dmid (字符串, int64 超过 JS 安全整数) */
  id: string;
  /** 出现位置 ms */
  progress: number;
  /** 1-3 滚动 4 底部 5 顶部 6 逆向 7 高级 8 代码 9 BAS */
  mode: number;
  fontsize: number;
  color: number;
  midHash: string;
  content: string;
  /** 发送时间, unix 秒 */
  ctime: number;
  /** 屏蔽等级权重 [1,10], 0 = 未下发 */
  weight: number;
  action: string;
  /** 0 普通 1 字幕 2 特殊(代码/BAS) */
  pool: number;
  /** bit0 保护 bit1 直播 bit2 高赞 */
  attr: number;
  animation?: string;
  colorful?: number;
}

export const isProtected = (d: Danmaku) => (d.attr & 1) === 1;
/** 神弹幕 = 高级 / 代码 / BAS */
export const isAdvanced = (d: Danmaku) => d.mode >= 7;

export const Source = { Bas: 1, History: 2, Realtime: 3, Import: 4 } as const;
export type Source = (typeof Source)[keyof typeof Source];
export const SOURCE_LABEL: Record<number, string> = { 1: "BAS专包", 2: "历史", 3: "实时", 4: "导入" };

export interface VideoItem {
  cid: number;
  title: string; // 分P/单集标题
  bvid?: string;
  aid?: number;
  page?: number;
  duration?: number; // 秒
  videoTitle?: string; // 所属稿件标题
  cover?: string;
  epId?: number;
  /** 发布时间 unix 秒 */
  pubdate?: number;
  ownerMid?: number;
  ownerName?: string;
}

export interface ResolvedGroup {
  key: string;
  title: string;
  items: VideoItem[];
}

export interface Resolved {
  kind: "video" | "season" | "series" | "favorite" | "bangumi" | "cheese" | "cid" | "batch" | "up";
  title: string;
  cover?: string;
  sourceUrl: string;
  groups: ResolvedGroup[];
  /** 解析时的提示, 如 "该视频属于合集 xx, 可切换为整个合集" */
  hints?: string[];
  /** 可以订阅 (定期扫描新增) 的目标 */
  subscribe?: SubTarget;
}

export type SubTarget =
  | { type: "up"; mid: number; name?: string }
  | { type: "season"; mid: number; sid: number }
  | { type: "series"; mid: number; sid: number }
  | { type: "favorite"; mediaId: number }
  | { type: "bangumi"; ss: number }
  | { type: "video"; bvid: string };

export type HistoryPhase = "idle" | "bas" | "history" | "done" | "paused" | "error";

export interface HistoryState {
  /** [L, R] unix 秒; 0 = 自动 (L: 2009-06-26, R: 现在) */
  range: [number, number];
  /** 下一次要请求的日期 (北京时间 YYYY-MM-DD), null = 尚未开始 */
  cursor: string | null;
  phase: HistoryPhase;
  /** 已完成过一次全量历史 (之后再跑就是 "补充爬取") */
  completedOnce: boolean;
  /** 本轮请求过的日期数 */
  requests: number;
  lastRunAt?: number;
  error?: { kind: string; message: string };
}

export interface MonitorState {
  enabled: boolean;
  /** 当前轮询间隔 (秒), 自适应 */
  interval: number;
  minInterval: number;
  maxInterval: number;
  lastRoundAt?: number;
  nextRoundAt?: number;
  rounds: number;
  lastAdded: number;
  lastMissing: number;
  error?: { kind: string; message: string };
  /** 智能间隔的学习状态 */
  model?: import("./crawl/planner.ts").RateModel;
  /** 上次规划的原因 / 预测到达率 (条/小时) */
  planReason?: string;
  planRate?: number;
}

export const defaultHistoryState = (range: [number, number] = [0, 0]): HistoryState => ({
  range,
  cursor: null,
  phase: "idle",
  completedOnce: false,
  requests: 0,
});

export const defaultMonitorState = (interval = 600): MonitorState => ({
  enabled: false,
  interval,
  minInterval: 120,
  maxInterval: 24 * 3600,
  rounds: 0,
  lastAdded: 0,
  lastMissing: 0,
});
