/** GitHub Actions 工作流版入口. 子命令: prepare / run / finalize / plan / chain / monitor / demo. */
import { demo } from "./commands/demo.ts";
import { finalize } from "./commands/finalize.ts";
import { monitor } from "./commands/monitor.ts";
import { chain, plan } from "./commands/plan.ts";
import { prepare } from "./commands/prepare.ts";
import { run } from "./commands/run.ts";

const cmd = process.argv[2];
const table: Record<string, () => Promise<unknown>> = { prepare, run, finalize, plan, chain, monitor, demo };
if (!table[cmd]) {
  console.error(`未知子命令 ${cmd}`);
  process.exit(2);
}
table[cmd]().catch((e) => {
  console.error(e);
  process.exit(1);
});
