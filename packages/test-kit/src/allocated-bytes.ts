import { GCProfiler, setFlagsFromString } from "node:v8";

/** Calls before the first reading, after which V8 has compiled most paths for good. */
const WARM_CALLS = 5_000;
const READINGS = 9;
/** The most rounds of readings a path gets that still allocates less in each. */
const MAX_ROUNDS = 5;

/**
 * The bytes one call of `run` allocates once V8 has optimised it, for a path that must allocate nothing or little: the
 * heap's growth over many calls, plus what each collection meanwhile freed. Without that a reading over more than the
 * young generation holds would show only what came after its last collection, a small number for a large regression.
 *
 * The third lowest of nine readings. Other work of the process, V8's compiler above all, adds to some of them; V8
 * sweeping up after an earlier full collection takes from one now and then, which the lowest alone would believe. A
 * reading's own objects are a few hundred bytes, so over 2,000 calls a path that allocates nothing reads well under 1.
 *
 * Code that is not optimised yet allocates what optimised code does not: 16 bytes for each fraction it reads from an
 * object, for one. V8 optimises on a thread of its own, which a busy machine can starve past every reading, so each
 * reading first waits for what that thread has to do: how far V8 is then depends on the calls alone. Some paths take over
 * 15,000: one that still allocates is read in further rounds until a round reads no less than the one before.
 */
export function allocatedBytesPerCall(run: () => void, calls = 2_000): number {
  for (let call = 0; call < WARM_CALLS; call++) run();
  let bytes = readRound(run, calls);
  for (let round = 1; round < MAX_ROUNDS && bytes >= 1; round++) {
    const before = bytes;
    bytes = readRound(run, calls);
    if (bytes > before * 0.99) break;
  }
  return bytes;
}

/** Waits for the functions V8 is optimising and puts their code in place, as V8's own tests do. */
const finishOptimizing = (() => {
  setFlagsFromString("--allow-natives-syntax");
  try { return new Function("%FinalizeOptimization();") as () => void; } finally { setFlagsFromString("--no-allow-natives-syntax"); }
})();

function readRound(run: () => void, calls: number): number {
  const readings: number[] = [];
  for (let reading = 0; reading < READINGS; reading++) {
    finishOptimizing();
    const collections = new GCProfiler();
    collections.start();
    const before = process.memoryUsage().heapUsed;
    for (let call = 0; call < calls; call++) run();
    let allocated = process.memoryUsage().heapUsed - before;
    for (const { beforeGC, afterGC } of collections.stop().statistics)
      allocated += beforeGC.heapStatistics.usedHeapSize - afterGC.heapStatistics.usedHeapSize;
    readings.push(allocated / calls);
  }
  return readings.sort((a, b) => a - b)[2]!;
}
