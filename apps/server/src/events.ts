import { EventEmitter } from "node:events";

export type ServerEvent =
  | { type: "task"; task: unknown }
  | { type: "task-removed"; id: string }
  | { type: "log"; taskId: string | null; ts: number; level: string; msg: string }
  | { type: "request"; ok: boolean; ms: number; account: string | null; path: string; error?: string }
  | { type: "accounts" }
  | { type: "subs" }
  | { type: "progress"; taskId: string; label: string; ratio: number };

class Hub extends EventEmitter {
  emitEvent(e: ServerEvent) {
    this.emit("event", e);
  }
}
export const hub = new Hub();
hub.setMaxListeners(100);
