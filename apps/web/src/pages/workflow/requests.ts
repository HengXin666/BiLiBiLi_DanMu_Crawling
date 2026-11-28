import { useSyncExternalStore } from "react";
import type { WorkflowRequest } from "@bdc/core";

export interface SavedRequest extends WorkflowRequest {
  requestId: string;
  createdAt: number;
  issue?: number;
  finished?: boolean;
  title?: string;
  notified?: string[];
}
const KEY = "bdc-requests";
const listeners = new Set<() => void>();
let cache: SavedRequest[] = JSON.parse(localStorage.getItem(KEY) ?? "[]");
const emit = () => {
  localStorage.setItem(KEY, JSON.stringify(cache));
  listeners.forEach((l) => l());
};

export const requests = {
  all: () => cache,
  add(r: SavedRequest) {
    cache = [r, ...cache];
    emit();
  },
  update(id: string, patch: Partial<SavedRequest>) {
    cache = cache.map((r) => (r.requestId === id ? { ...r, ...patch } : r));
    emit();
  },
  remove(id: string) {
    cache = cache.filter((r) => r.requestId !== id);
    emit();
  },
};
export function useRequests() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => cache,
  );
}
export const newRequestId = () => Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
