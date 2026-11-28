import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  JOBS_FILE,
  STATE_BRANCH,
  type GlobalProfile,
  type HistoryState,
  type JobEntry,
  type JobsFile,
  type JobStatus,
  type RateModel,
  type VideoItem,
  type WorkflowRequest,
} from "@bdc/core";
import { GH } from "../gh.ts";

export const STATE_DIR = process.env.BDC_STATE_DIR ?? ".bdc/state";
export const OUT_DIR = process.env.BDC_OUT_DIR ?? ".bdc/out";
export const BUDGET_MS = Number(process.env.BDC_BUDGET_MIN ?? 320) * 60_000;
export const MAX_ITEMS = Number(process.env.BDC_MAX_ITEMS ?? 200);
export const T0 = Date.now();
export const gh = new GH();
export const runId = Number(process.env.GITHUB_RUN_ID ?? 0);
export const runUrl = runId
  ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${runId}`
  : undefined;

export interface Item extends VideoItem {
  history: HistoryState;
  lastRoundAt?: number;
  nextRoundAt?: number;
  interval?: number;
  special?: string[];
  biliCount?: number;
  error?: string;
  model?: RateModel;
}

export interface State {
  id: string;
  request: WorkflowRequest;
  title: string;
  items: Item[];
  cookieEnc?: string;
  /** TV 授权 (JSON, 加密), 用来续期 */
  tvEnc?: string;
  account?: string;
  profile?: GlobalProfile;
  createdAt: number;
  rounds: number;
  lastResultAt?: number;
  /** 交给 finalize 的结果 */
  status: JobStatus;
  message?: string;
  notified?: boolean;
}

/* ---------- 凭证加密: 只有设置了 BDC_STATE_KEY 才保存登录, 否则每次重新扫码 ---------- */

function key(): Buffer | null {
  const k = process.env.BDC_STATE_KEY;
  return k ? createHash("sha256").update(k).digest() : null;
}
export function encrypt(s: string): string | undefined {
  const k = key();
  if (!k) return undefined;
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", k, iv);
  const enc = Buffer.concat([c.update(s, "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), enc]).toString("base64");
}
export function decrypt(s: string): string | null {
  const k = key();
  if (!k) return null;
  try {
    const b = Buffer.from(s, "base64");
    const d = createDecipheriv("aes-256-gcm", k, b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8");
  } catch {
    return null;
  }
}

export const loadState = (): State | null =>
  existsSync(join(STATE_DIR, "state.json")) ? JSON.parse(readFileSync(join(STATE_DIR, "state.json"), "utf8")) : null;
export const saveState = (s: State) => {
  mkdirSync(STATE_DIR, { recursive: true });
  writeFileSync(join(STATE_DIR, "state.json"), JSON.stringify(s));
};
export const budgetLeft = () => BUDGET_MS - (Date.now() - T0);

/* ---------- jobs.json (bdc-state 分支) ---------- */

export async function readJobs(): Promise<{ file: JobsFile; sha?: string }> {
  const f = await gh.readFile(STATE_BRANCH, JOBS_FILE);
  return f ? { file: JSON.parse(f.text), sha: f.sha } : { file: { v: 1, jobs: {} } };
}

/** 并发运行可能同时写, 冲突时重读重试 */
export async function updateJob(id: string, patch: (old: JobEntry | undefined) => JobEntry | null) {
  for (let i = 0; i < 5; i++) {
    const { file, sha } = await readJobs();
    const next = patch(file.jobs[id]);
    if (next) file.jobs[id] = next;
    else delete file.jobs[id];
    try {
      await gh.writeFile(
        STATE_BRANCH,
        JOBS_FILE,
        JSON.stringify(file, null, 1),
        sha,
        `bdc: ${id} ${next?.status ?? "removed"}`,
      );
      return;
    } catch (e) {
      if (![409, 422].includes((e as any).status)) throw e;
      await new Promise((r) => setTimeout(r, 1000 + Math.random() * 2000));
    }
  }
  console.warn("jobs.json 更新冲突太多次, 跳过");
}
