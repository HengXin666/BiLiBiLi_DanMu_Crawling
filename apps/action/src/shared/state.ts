import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type RateModel, type GlobalProfile, type HistoryState, type VideoItem } from "@bdc/core";
import { GH } from "../gh.ts";
import { type WorkflowRequest } from "@bdc/core";

export const STATE_DIR = process.env.BDC_STATE_DIR ?? ".bdc/state";
export const OUT_DIR = process.env.BDC_OUT_DIR ?? ".bdc/out";
export const BUDGET_MS = Number(process.env.BDC_BUDGET_MIN ?? 320) * 60_000;
export const MAX_ITEMS = Number(process.env.BDC_MAX_ITEMS ?? 200);
export const T0 = Date.now();
export const gh = new GH();
export const runUrl = process.env.GITHUB_RUN_ID
  ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`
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
  issue: number;
  author: string;
  request: WorkflowRequest;
  items: Item[];
  statusCommentId?: number;
  cookieEnc?: string;
  account?: string;
  profile?: GlobalProfile;
  startedAt: number;
  summarySent?: boolean;
  digestAt?: number;
  lastDeletedNotified?: number;
  rounds: number;
  lastResultAt?: number;
  stopped?: boolean;
}

/* ---------------- 工具 ---------------- */

export function key(): Buffer | null {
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
export const event = (): any =>
  process.env.GITHUB_EVENT_PATH && existsSync(process.env.GITHUB_EVENT_PATH)
    ? JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"))
    : {};
export const issueNumber = (): number =>
  Number(process.env.BDC_ISSUE ?? event().issue?.number ?? event().inputs?.issue ?? 0);
export const budgetLeft = () => BUDGET_MS - (Date.now() - T0);
