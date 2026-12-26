import { afterEach, describe, expect, it } from "vitest";
import { AllocationAccount, formatAllocationReport } from "./allocation-account";

const originals = { ArrayBuffer, Uint8Array, Float32Array, structuredClone, slice: Float32Array.prototype.slice, clear: Map.prototype.clear, drop: Set.prototype.delete };
let account: AllocationAccount | null = null;
let now = 0;
const start = () => (account = new AllocationAccount(globalThis, () => now));
/** The report of what `work` allocates over two seconds. */
const during = (work: () => void) => {
  start();
  now += 2000;
  work();
  const report = account!.report();
  account!.stop();
  return report;
};
afterEach(() => { account?.stop(); account = null; });

function poseCopies(from: Float32Array) { for (let i = 0; i < 20; i++) from.slice(); }
function scratchArrays() { for (let i = 0; i < 100; i++) new Float32Array(2500); }
function rowViews(from: Float32Array) { for (let i = 0; i < 1000; i++) from.subarray(i, i + 16); }

describe("the allocation account", () => {
  it("names the code that allocates, largest first, in bytes per second", () => {
    const pose = new Float32Array(25_000);
    const report = during(() => { poseCopies(pose); scratchArrays(); });
    expect(report.sites[0]!.site).toMatch(/^slice < poseCopies/);
    expect(report.sites[1]!.site).toMatch(/^(new )?Float32Array < scratchArrays/);
    // 20 copies of 100,000 bytes and 100 arrays of 10,000, each with its view, over two seconds.
    expect(report.sites[0]!.bytesPerSecond).toBeCloseTo(1_000_960, -2);
    expect(report.sites[1]!.bytesPerSecond).toBeCloseTo(504_800, -4);
    expect(report.byKind.buffers).toBeCloseTo(1_505_760, -2);
    expect(report.sites[0]!.uncollectedBytes).toBeGreaterThan(0);
  });

  it("counts small views by a sample that stands for all of them", () => {
    const pose = new Float32Array(25_000);
    const report = during(() => rowViews(pose));
    expect(report.byKind.views).toBe(48_000);
    expect(report.sites[0]!.site).toMatch(/^subarray < rowViews/);
    // 96,000 bytes in samples of 16 KB: what the last one has not reached is left out.
    expect(report.sites[0]!.bytesPerSecond).toBeGreaterThan(40_000);
  });

  it("counts a message's copied bytes by its type and moved buffers apart", () => {
    const channel = new MessageChannel();
    const moved = new ArrayBuffer(50_000);
    const report = during(() => {
      channel.port1.postMessage({ channel: "snapshot", payload: moved }, [moved]);
      channel.port1.postMessage({ channel: "commands", payload: [{ type: "animState", data: new Float32Array(5000) }, { type: "stats" }] });
    });
    channel.port1.close();
    expect(report.byKind.transfers).toBe(25_000);
    expect(report.byKind.messages).toBeGreaterThan(10_000);
    expect(report.byKind.messages).toBeLessThan(11_000);
    expect(report.sites.map(({ site }) => site.split(" < ")[0])).toEqual(expect.arrayContaining(["post snapshot (moved)", "post animState"]));
  });

  it("ranks the code that empties Maps and Sets by the entries it drops, not by how often it asks", () => {
    const named = new Map<number, number>(), kept = new Set<number>(), empty = new Set<number>(), once = new Set([1]);
    function refillLarge() { named.clear(); for (let i = 0; i < 1000; i++) named.set(i, i); }
    function emptyUnused() { for (let i = 0; i < 200; i++) { empty.clear(); empty.delete(1); } }
    function emptyAgain() { once.clear(); for (let i = 0; i < 99; i++) once.clear(); }
    function deleteSome() { for (let i = 0; i < 400; i++) { kept.add(i); kept.delete(i); } }
    refillLarge();
    const report = during(() => { for (let i = 0; i < 2; i++) refillLarge(); emptyUnused(); emptyAgain(); deleteSome(); });
    // Over two seconds: twice the tables a Map of 1,000 grows through (224 bytes, then room for 16, 64, 256 and 1,024 at
    // 40), a hundred of 224 bytes for one that was mostly empty, and 400 deleted entries at 75.
    expect(report.byKind.tables).toBe((2 * (224 + 40 * (16 + 64 + 256 + 1024)) + 100 * 224 + 400 * 75) / 2);
    expect(report.sites[0]!.site).toMatch(/^Map\.clear < refillLarge/);
    expect(report.sites[0]!.dropped).toEqual({ entriesPerSecond: 1000, size: 1000 });
    expect(report.sites.some(({ site }) => site.includes("emptyUnused"))).toBe(false);
    expect(formatAllocationReport("page", report)).toContain("(1000 entries/s, up to 1000 held): Map.clear");
  });

  it("changes nothing the code it counts can see, and puts every original back", () => {
    start();
    const values = new Float32Array([1, 2, 3]);
    expect(values).toBeInstanceOf(Float32Array);
    expect(values.constructor).toBe(Float32Array);
    expect([...values.slice(1)]).toEqual([2, 3]);
    expect([...Float32Array.from([4, 5])]).toEqual([4, 5]);
    class Samples extends Float32Array {}
    expect(new Samples(2)).toBeInstanceOf(Samples);
    expect(ArrayBuffer.isView(values)).toBe(true);
    account!.stop();
    expect({ ArrayBuffer, Uint8Array, Float32Array, structuredClone, slice: Float32Array.prototype.slice, clear: Map.prototype.clear, drop: Set.prototype.delete }).toEqual(originals);
    expect(Float32Array).toBe(originals.Float32Array);
    expect(Float32Array.prototype.slice).toBe(originals.slice);
    expect(new Float32Array(1).constructor).toBe(originals.Float32Array);
  });

  it("begins a new window with each report", () => {
    const pose = new Float32Array(25_000);
    start();
    now += 1000;
    poseCopies(pose);
    expect(account!.report().bytesPerSecond).toBeGreaterThan(0);
    now += 1000;
    const quiet = account!.report();
    expect(quiet.bytesPerSecond).toBe(0);
    expect(formatAllocationReport("page", quiet).split("\n")[0]).toBe("allocations (page), 1 s: 0.0 KB/s");
  });
});
