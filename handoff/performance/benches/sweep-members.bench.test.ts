import { appendFileSync } from "node:fs";
import { it } from "vitest";
import { codeNodeApi } from "../../../apps/editor/src/lib/code-api";
import { codeApiMembers } from "../../../apps/editor/src/lib/code-api-members";
const out = (name: string, value: number, unit = "ms") => appendFileSync(process.env.SWEEP_OUT!, JSON.stringify({ name, value, unit }) + "\n");
it("members", () => {
  const gc = (globalThis as any).gc as () => void;
  let at = performance.now(); codeNodeApi(); out("node API, first use", performance.now() - at);
  gc(); const heap = process.memoryUsage().heapUsed;
  at = performance.now(); const all = codeApiMembers().all; out("engine member table, first use", performance.now() - at);
  gc(); out("engine member table, kept", (process.memoryUsage().heapUsed - heap) / 1024, "KB");
  out("engine members", all.length, "count");
});
