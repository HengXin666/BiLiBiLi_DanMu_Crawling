import GuideShared from "../shared/Guide.tsx";
import { useStore } from "../../lib/store.ts";
import { stageOf } from "../../lib/tree.ts";
export default function Guide() {
  const profile = useStore((s) => s.stats?.profile);
  const counts = useStore((s) => {
    const c: Record<string, number> = {};
    for (const t of s.tasks.values()) {
      const k = stageOf(t);
      c[k] = (c[k] ?? 0) + 1;
    }
    return c;
  });
  return <GuideShared mode="local" profile={profile} stageCounts={counts} />;
}
