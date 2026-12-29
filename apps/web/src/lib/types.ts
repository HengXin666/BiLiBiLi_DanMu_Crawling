import type { HistoryState, MonitorState, Resolved, VideoItem } from "@bdc/core";
import type { CreatorResult, CreatorScope } from "@bdc/core";
export type { HistoryState, MonitorState, Resolved, VideoItem };

export interface CreatorTaskView extends CreatorResult, CreatorScope {
  checkedAt: number;
}

export interface TaskView {
  id: string;
  groupId: string | null;
  cid: number;
  aid: number | null;
  bvid: string | null;
  page: number | null;
  title: string;
  videoTitle: string | null;
  cover: string | null;
  duration: number | null;
  history: HistoryState;
  monitor: MonitorState;
  ratio: number;
  biliCount: number | null;
  total: number;
  advanced: number;
  deleted: number;
  evicted: number;
  minCtime: number | null;
  maxCtime: number | null;
  running: "history" | "round" | null;
  queued: boolean;
  creator?: CreatorTaskView | null;
  createdAt: number;
  updatedAt: number;
}
export interface Stats {
  total: number;
  advanced: number;
  deleted: number;
  cids: number;
  tasks: number;
  historyRunning: number;
  queued: number;
  monitoring: number;
  historyDone: number;
  requestsPerMin: number[];
  errorsPerMin: number[];
  avgMs: number;
  totalRequests: number;
  lastMinute: number;
  addedToday: number;
  paused: { at: number; history: number } | null;
  projectedPerHour: number;
  requestBudget: number;
  loadFactor: number;
  subscriptions: number;
  profile: number[];
  accounts: { id: string; uname?: string; status: string; cooling: boolean; requests: number }[];
}
export interface LogLine {
  id: number;
  ts: number;
  level: string;
  msg: string;
  taskId?: string | null;
  title?: string | null;
}
export interface AccountView {
  id: string;
  tvExpiresAt: number | null;
  uname: string | null;
  mid: number | null;
  face: string | null;
  vip: boolean;
  status: string;
  addedAt: number;
  lastCheckAt: number | null;
  masked: string;
  requests: number;
  failures: number;
  coolingUntil: number | null;
  lastError: string | null;
}
export interface Analytics {
  daily: { d: string; n: number }[];
  density: { binMs: number; bins: { b: number; n: number }[] };
  modes: { mode: number; n: number }[];
  sources: { source: number; n: number; label: string }[];
  hours: { h: number; n: number }[];
  topContent: { content: string; n: number }[];
  topUsers: { midHash: string; n: number }[];
  users: number;
  steps: { at: number; date: string; fetched: number; added: number }[];
  causes: { kind: number; cause: number | null; n: number }[];
  keywords: { word: string; n: number; lift: number }[];
  rounds: {
    at: number;
    added: number;
    deleted: number;
    evicted: number;
    recovered: number;
    fetched: number;
    biliCount: number;
    localCount: number;
    ms: number;
    interval: number;
  }[];
}
export interface DmRow {
  id: string;
  progress: number;
  mode: number;
  fontsize: number;
  color: number;
  midHash: string;
  content: string;
  ctime: number;
  weight: number;
  pool: number;
  attr: number;
  source: number;
  firstSeen: number;
  missingSince: number | null;
  missingKind: number | null;
  missingCause?: number | null;
}

export interface Group {
  id: string;
  title: string;
  kind: string | null;
  sourceUrl: string | null;
  cover: string | null;
  createdAt: number;
}
export interface RequestSeries {
  accounts: string[];
  rows: Record<string, number | string>[];
}

import type { SubTarget } from "@bdc/core";
export interface SubView {
  id: string;
  target: SubTarget;
  title: string;
  cover: string | null;
  groupId: string | null;
  opts: { history: boolean; monitor: boolean; onlyNew?: boolean };
  interval: number;
  enabled: boolean;
  account: string | null;
  nextScanAt: number;
  lastScanAt: number | null;
  lastAdded: number;
  totalAdded: number;
  scans: number;
  error: string | null;
  knownVideos: number;
  knownParts: number;
  createdAt: number;
  scanning: boolean;
}
