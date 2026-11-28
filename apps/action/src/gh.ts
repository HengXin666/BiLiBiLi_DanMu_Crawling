import { mkdirSync, readFileSync, writeFileSync, existsSync, appendFileSync } from "node:fs";
import { join } from "node:path";

export interface Comment {
  id: number;
  body: string;
  user: { login: string; type?: string };
  created_at: string;
}
export interface Issue {
  number: number;
  title: string;
  body: string;
  state: string;
  user: { login: string };
  labels: { name: string }[];
  html_url: string;
}

/** GitHub REST 极简封装. BDC_LOCAL=1 时写到本地目录, 方便本机演示整条流程 */
export class GH {
  readonly repo = process.env.GITHUB_REPOSITORY ?? "local/demo";
  get local() {
    return process.env.BDC_LOCAL === "1";
  }
  private dir = process.env.BDC_LOCAL_DIR ?? ".bdc/local-github";
  private token = process.env.GITHUB_TOKEN ?? "";

  private async req<T>(method: string, path: string, body?: unknown): Promise<T> {
    if (this.local) return this.localReq<T>(method, path, body);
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
    if (!r.ok) throw new Error(`GitHub ${method} ${path}: ${r.status} ${(j as any).message ?? ""}`);
    return j as T;
  }

  /* ---------- 本地模拟 ---------- */
  private db(): { issues: Record<number, Issue>; comments: Record<number, Comment[]>; nextId: number } {
    const f = join(this.dir, "db.json");
    return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : { issues: {}, comments: {}, nextId: 1000 };
  }
  private save(d: ReturnType<GH["db"]>) {
    mkdirSync(this.dir, { recursive: true });
    writeFileSync(join(this.dir, "db.json"), JSON.stringify(d, null, 1));
  }
  private async localReq<T>(method: string, fullPath: string, body?: any): Promise<T> {
    const d = this.db();
    const path = fullPath.split("?")[0];
    if (fullPath.includes("/issues?"))
      return Object.values(d.issues).filter(
        (i) => i.state === "open" && i.labels.some((l) => l.name === "bdc:monitor"),
      ) as T;
    let m: RegExpMatchArray | null;
    const log = (s: string) => {
      mkdirSync(this.dir, { recursive: true });
      appendFileSync(join(this.dir, "timeline.md"), `\n\n---\n**${new Date().toISOString()}** ${s}\n`);
    };
    if ((m = path.match(/\/issues\/(\d+)\/comments$/)) && method === "GET") return (d.comments[+m[1]] ?? []) as T;
    if ((m = path.match(/\/issues\/(\d+)\/comments$/)) && method === "POST") {
      const c: Comment = {
        id: d.nextId++,
        body: body.body,
        user: { login: "github-actions[bot]", type: "Bot" },
        created_at: new Date().toISOString(),
      };
      (d.comments[+m[1]] ??= []).push(c);
      this.save(d);
      log(`新评论 #${c.id}\n\n${c.body}`);
      console.log(`\n[本地 GitHub] 新评论 #${c.id}:\n${c.body.replace(/<!--[\s\S]*?-->/g, "").slice(0, 1500)}\n`);
      return c as T;
    }
    if ((m = path.match(/\/issues\/comments\/(\d+)$/)) && method === "PATCH") {
      for (const list of Object.values(d.comments)) for (const c of list) if (c.id === +m[1]) c.body = body.body;
      this.save(d);
      return {} as T;
    }
    if ((m = path.match(/\/issues\/(\d+)$/)) && method === "GET") return d.issues[+m[1]] as T;
    if ((m = path.match(/\/issues\/(\d+)$/)) && method === "PATCH") {
      Object.assign(d.issues[+m[1]], body);
      this.save(d);
      log(`Issue 更新 ${JSON.stringify(body)}`);
      return {} as T;
    }
    if ((m = path.match(/\/issues\/(\d+)\/labels$/))) {
      const iss = d.issues[+m[1]];
      if (method === "POST")
        for (const l of body.labels) if (!iss.labels.some((x) => x.name === l)) iss.labels.push({ name: l });
      this.save(d);
      return iss.labels as T;
    }
    if ((m = path.match(/\/issues\/(\d+)\/labels\/(.+)$/)) && method === "DELETE") {
      const iss = d.issues[+m[1]];
      iss.labels = iss.labels.filter((x) => x.name !== decodeURIComponent(m![2]));
      this.save(d);
      return undefined as T;
    }
    if (path.includes("/actions/")) return { artifacts: [] } as T;
    throw new Error(`本地模拟不支持 ${method} ${path}`);
  }
  createLocalIssue(i: Omit<Issue, "html_url">) {
    const d = this.db();
    d.issues[i.number] = { ...i, html_url: `local://issue/${i.number}` };
    d.comments[i.number] ??= [];
    this.save(d);
  }

  /* ---------- API ---------- */
  issue(n: number) {
    return this.req<Issue>("GET", `/repos/${this.repo}/issues/${n}`);
  }
  comments(n: number) {
    return this.req<Comment[]>("GET", `/repos/${this.repo}/issues/${n}/comments?per_page=100`);
  }
  comment(n: number, body: string) {
    return this.req<Comment>("POST", `/repos/${this.repo}/issues/${n}/comments`, { body });
  }
  editComment(id: number, body: string) {
    return this.req("PATCH", `/repos/${this.repo}/issues/comments/${id}`, { body });
  }
  updateIssue(n: number, patch: Record<string, unknown>) {
    return this.req("PATCH", `/repos/${this.repo}/issues/${n}`, patch);
  }
  addLabels(n: number, labels: string[]) {
    return this.req("POST", `/repos/${this.repo}/issues/${n}/labels`, { labels });
  }
  async removeLabel(n: number, l: string) {
    try {
      await this.req("DELETE", `/repos/${this.repo}/issues/${n}/labels/${encodeURIComponent(l)}`);
    } catch {
      /* 没有这个标签 */
    }
  }
  async setPhaseLabel(n: number, label: string) {
    for (const l of ["bdc:queued", "bdc:login", "bdc:running", "bdc:done", "bdc:failed"])
      if (l !== label) await this.removeLabel(n, l);
    await this.addLabels(n, [label]);
  }
  monitorIssues() {
    return this.req<Issue[]>("GET", `/repos/${this.repo}/issues?state=open&labels=bdc:monitor&per_page=100`);
  }
  async latestArtifactRun(name: string): Promise<number | null> {
    const r = await this.req<{ artifacts: { workflow_run?: { id: number }; expired: boolean }[] }>(
      "GET",
      `/repos/${this.repo}/actions/artifacts?name=${encodeURIComponent(name)}&per_page=5`,
    );
    return r.artifacts.find((a) => !a.expired)?.workflow_run?.id ?? null;
  }
  dispatch(workflow: string, ref: string, inputs: Record<string, string>) {
    return this.req("POST", `/repos/${this.repo}/actions/workflows/${workflow}/dispatches`, { ref, inputs });
  }
}

export function setOutput(k: string, v: string) {
  const f = process.env.GITHUB_OUTPUT;
  if (f) appendFileSync(f, `${k}=${v}\n`);
  else console.log(`[output] ${k}=${v}`);
}
export function mask(v: string) {
  if (process.env.GITHUB_ACTIONS) console.log(`::add-mask::${v}`);
}
