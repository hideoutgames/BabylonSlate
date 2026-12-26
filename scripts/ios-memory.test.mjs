import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { growthPerMinute, readWebFootprints, webFootprints } from "./ios-memory.mjs";

// The shape xctrace 27 exports: a value met again is a reference to its first element, nested ones included.
const table = `<?xml version="1.0"?><trace-query-result><node><schema name="activity-monitor-process-live">
<col><mnemonic>start</mnemonic></col><col><mnemonic>process</mnemonic></col><col><mnemonic>pid</mnemonic></col><col><mnemonic>memory-physical-footprint</mnemonic></col></schema>
<row><start-time id="1" fmt="0">0</start-time><process id="2" fmt="com.apple.WebKit.WebContent (70)"><pid id="3" fmt="70">70</pid><device-session id="4" fmt="TODO">TODO</device-session></process><pid ref="3"/><size-in-bytes id="5" fmt="1 MiB">1048576</size-in-bytes></row>
<row><start-time ref="1"/><process id="6" fmt="Notes (80)"><pid id="7" fmt="80">80</pid><device-session ref="4"/></process><pid ref="7"/><size-in-bytes ref="5"/></row>
<row><start-time ref="1"/><process id="8" fmt="com.apple.WebKit.GPU (71)"><pid id="9" fmt="71">71</pid><device-session ref="4"/></process><pid ref="9"/><size-in-bytes ref="5"/></row>
<row><start-time id="10" fmt="1">1</start-time><process ref="2"/><pid ref="3"/><size-in-bytes id="11" fmt="3 MiB">3145728</size-in-bytes></row>
<row><start-time ref="10"/><process id="12" fmt="com.apple.WebKit.Networking (72)"><pid id="13" fmt="72">72</pid></process><pid ref="13"/><sentinel/></row>
</node></trace-query-result>`;

test("the last footprint of each WebKit process is read through the references, and of no other app", () => {
  assert.deepEqual(webFootprints(table), [{ kind: "web", pid: 70, bytes: 3145728 }, { kind: "gpu", pid: 71, bytes: 1048576 }]);
});

test("the trace, which lists every process of the iPad, is deleted, and an error names no device", async () => {
  let trace;
  const run = async (args) => {
    if (args[0] === "record") { trace = args.at(-1); return ""; }
    return table;
  };
  assert.equal((await readWebFootprints("udid-1", { run })).length, 2);
  assert.equal(existsSync(trace), false);
  await assert.rejects(readWebFootprints("udid-1", { run: async () => { throw new Error("udid-1 is not authorized"); } }), /^Error: the iPad is not authorized$/);
});

test("the growth is the settled slope of the process sampled longest", () => {
  const at = (seconds, mib, pid = 1) => ({ seconds, pid, bytes: mib * 1048576 });
  // A steep load in the first minute, then 80 MiB a minute; another process after a crash has two samples.
  const samples = [at(20, 700), at(50, 1400), at(80, 1500), at(110, 1540), at(140, 1580), at(170, 1620), at(200, 800, 2), at(230, 1500, 2)];
  assert.ok(Math.abs(growthPerMinute(samples) - 80) < 0.01);
  assert.equal(growthPerMinute(samples.slice(0, 4)), null);
  assert.equal(growthPerMinute([]), null);
});
