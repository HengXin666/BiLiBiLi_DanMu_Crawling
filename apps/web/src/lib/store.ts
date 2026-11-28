import { useSyncExternalStore } from "react";
import { api, eventsUrl } from "./api.ts";
import type { TaskView, Stats, LogLine, AccountView, Group, SubView } from "./types.ts";

type Listener = () => void;

class Store {
  tasks = new Map<string, TaskView>();
  stats: Stats | null = null;
  accounts: AccountView[] = [];
  groups = new Map<string, Group>();
  subs: SubView[] = [];
  logs: LogLine[] = [];
  connected = false;
  progress = new Map<string, { label: string; ratio: number }>();
  reqTicker: { t: number; ok: boolean; ms: number }[] = [];
  private listeners = new Set<Listener>();
  private version = 0;
  private es: EventSource | null = null;
  private raf = 0;

  subscribe = (l: Listener) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };
  getVersion = () => this.version;
  private notify() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.version++;
      this.listeners.forEach((l) => l());
    });
  }

  async refresh() {
    const [tasks, stats, accounts, logs, groups] = await Promise.all([
      api<TaskView[]>("/tasks"),
      api<Stats>("/stats"),
      api<AccountView[]>("/accounts"),
      api<LogLine[]>("/logs"),
      api<Group[]>("/groups"),
    ]);
    this.groups = new Map(groups.map((g) => [g.id, g]));
    this.subs = await api<SubView[]>("/subs").catch(() => []);
    this.tasks = new Map(tasks.map((t) => [t.id, t]));
    this.stats = stats;
    this.accounts = accounts;
    this.logs = logs;
    this.notify();
  }
  async refreshStats() {
    this.stats = await api<Stats>("/stats");
    this.notify();
  }
  private subsTimer = 0;
  private scheduleSubs() {
    clearTimeout(this.subsTimer);
    this.subsTimer = window.setTimeout(() => void this.refreshSubs(), 300);
  }
  async refreshSubs() {
    this.subs = await api<SubView[]>("/subs");
    this.notify();
  }
  async refreshGroups() {
    const g = await api<Group[]>("/groups");
    this.groups = new Map(g.map((x) => [x.id, x]));
    this.notify();
  }
  async refreshAccounts() {
    this.accounts = await api<AccountView[]>("/accounts");
    this.notify();
  }

  connect() {
    if (this.es) return;
    const es = new EventSource(eventsUrl());
    this.es = es;
    es.onopen = () => {
      this.connected = true;
      this.notify();
    };
    es.onerror = () => {
      this.connected = false;
      this.notify();
    };
    es.onmessage = (m) => {
      const e = JSON.parse(m.data);
      switch (e.type) {
        case "task":
          if (e.task.groupId && !this.groups.has(e.task.groupId)) void this.refreshGroups();
          this.tasks.set(e.task.id, e.task);
          break;
        case "task-removed":
          this.tasks.delete(e.id);
          break;
        case "log":
          this.logs.push({
            id: e.ts,
            ts: e.ts,
            level: e.level,
            msg: e.msg,
            taskId: e.taskId,
            title: e.taskId ? (this.tasks.get(e.taskId)?.title ?? null) : null,
          });
          if (this.logs.length > 400) this.logs.splice(0, this.logs.length - 400);
          break;
        case "progress":
          this.progress.set(e.taskId, { label: e.label, ratio: e.ratio });
          break;
        case "request":
          this.reqTicker.push({ t: Date.now(), ok: e.ok, ms: e.ms });
          if (this.reqTicker.length > 300) this.reqTicker.splice(0, 100);
          break;
        case "accounts":
          void this.refreshAccounts();
          void this.refreshStats();
          break;
        case "subs":
          this.scheduleSubs();
          break;
      }
      this.notify();
    };
    setInterval(() => void this.refreshStats().catch(() => {}), 5_000);
  }
}

export const store = new Store();

export function useStore<T>(sel: (s: Store) => T): T {
  useSyncExternalStore(store.subscribe, store.getVersion);
  return sel(store);
}
