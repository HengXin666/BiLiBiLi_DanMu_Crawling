import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** GitHub REST 极简封装. BDC_LOCAL=1 时读写本地目录, 用于本机演示 */
export class GH {
  readonly repo = process.env.GITHUB_REPOSITORY ?? "local/demo";
  get local() {
    return process.env.BDC_LOCAL === "1";
  }
  readonly dir = process.env.BDC_LOCAL_DIR ?? ".bdc/local-github";
  private token = process.env.GITHUB_TOKEN ?? "";

  private async req<T>(method: string, path: string, body?: unknown): Promise<T> {
    const r = await fetch(`https://api.github.com${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${this.token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "bdc-action",
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (r.status === 204) return undefined as T;
    const j = await r.json().catch(() => ({}));
    if (!r.ok)
      throw Object.assign(new Error(`GitHub ${method} ${path}: ${r.status} ${(j as any).message ?? ""}`), {
        status: r.status,
      });
    return j as T;
  }

  private log(s: string) {
    mkdirSync(this.dir, { recursive: true });
    appendFileSync(join(this.dir, "timeline.md"), `\n\n---\n**${new Date().toISOString()}** ${s}\n`);
  }

  /* ---------- bdc-state 分支上的文件 ---------- */

  async readFile(branch: string, path: string): Promise<{ text: string; sha?: string } | null> {
    if (this.local) {
      const f = join(this.dir, branch, path);
      return existsSync(f) ? { text: readFileSync(f, "utf8") } : null;
    }
    try {
      const r = await this.req<{ content: string; sha: string }>(
        "GET",
        `/repos/${this.repo}/contents/${path}?ref=${encodeURIComponent(branch)}`,
      );
      return { text: Buffer.from(r.content, "base64").toString("utf8"), sha: r.sha };
    } catch (e) {
      if ((e as any).status === 404) return null;
      throw e;
    }
  }

  /** 分支不存在时创建一个只有这个文件的孤立分支, 不碰用户的代码分支 */
  async writeFile(branch: string, path: string, text: string, sha: string | undefined, message: string) {
    if (this.local) {
      const f = join(this.dir, branch, path);
      mkdirSync(dirname(f), { recursive: true });
      writeFileSync(f, text);
      return;
    }
    const content = Buffer.from(text).toString("base64");
    try {
      await this.req("PUT", `/repos/${this.repo}/contents/${path}`, { message, content, sha, branch });
    } catch (e) {
      if ((e as any).status !== 404 && (e as any).status !== 422) throw e;
      if (sha) throw e;
      const blob = await this.req<{ sha: string }>("POST", `/repos/${this.repo}/git/blobs`, {
        content,
        encoding: "base64",
      });
      const tree = await this.req<{ sha: string }>("POST", `/repos/${this.repo}/git/trees`, {
        tree: [{ path, mode: "100644", type: "blob", sha: blob.sha }],
      });
      const commit = await this.req<{ sha: string }>("POST", `/repos/${this.repo}/git/commits`, {
        message,
        tree: tree.sha,
        parents: [],
      });
      await this.req("POST", `/repos/${this.repo}/git/refs`, { ref: `refs/heads/${branch}`, sha: commit.sha });
    }
  }

  /* ---------- Actions ---------- */

  async latestArtifactRun(name: string): Promise<number | null> {
    if (this.local) return null;
    const r = await this.req<{ artifacts: { workflow_run?: { id: number }; expired: boolean }[] }>(
      "GET",
      `/repos/${this.repo}/actions/artifacts?name=${encodeURIComponent(name)}&per_page=5`,
    );
    return r.artifacts.find((a) => !a.expired)?.workflow_run?.id ?? null;
  }

  dispatch(workflow: string, ref: string, inputs: Record<string, string>) {
    if (this.local) return (this.log(`派发 ${workflow} ${JSON.stringify(inputs)}`), Promise.resolve());
    return this.req("POST", `/repos/${this.repo}/actions/workflows/${workflow}/dispatches`, { ref, inputs });
  }

  /** 在用户自己的仓库开 Issue 提醒 (Fork 默认关闭 Issues, 失败就算了) */
  async notify(title: string, body: string): Promise<string | null> {
    if (this.local) return (this.log(`通知: ${title}\n\n${body}`), "local://issue");
    try {
      const r = await this.req<{ html_url: string }>("POST", `/repos/${this.repo}/issues`, { title, body });
      return r.html_url;
    } catch (e) {
      console.warn(`没有开出提醒 Issue (仓库可能关闭了 Issues): ${(e as Error).message}`);
      return null;
    }
  }
}

export function setOutput(k: string, v: string) {
  const f = process.env.GITHUB_OUTPUT;
  if (f) appendFileSync(f, `${k}=${v}\n`);
  else console.log(`[output] ${k}=${v}`);
}

export function summary(md: string) {
  const f = process.env.GITHUB_STEP_SUMMARY;
  if (f) appendFileSync(f, md + "\n");
  else console.log(`\n[summary]\n${md}\n`);
}

export function mask(v: string) {
  if (v && process.env.GITHUB_ACTIONS) console.log(`::add-mask::${v}`);
}

/** workflow_dispatch 的 inputs */
export function inputs(): Record<string, string> {
  const p = process.env.GITHUB_EVENT_PATH;
  const ev = p && existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : {};
  const local = process.env.BDC_INPUTS ? JSON.parse(process.env.BDC_INPUTS) : {};
  return { ...(ev.inputs ?? {}), ...local };
}
