import { GCProfiler } from "node:v8";

/** Calls before the first reading, after which V8 has compiled the path for good. */
const WARM_CALLS = 5_000;

/**
 * The bytes one call of `run` allocates, for a path that must allocate nothing or little: the heap's growth over many
 * calls, plus what each collection meanwhile freed. Without that a reading over more than the young generation holds
 * would show only what came after its last collection, a small number for a large regression.
 *
 * The third lowest of nine readings. Other work of the process, V8's compiler above all, adds to some of them; V8
 * sweeping up after an earlier full collection takes from one now and then, which the lowest alone would believe. A
 * reading's own objects are a few hundred bytes, so over 2,000 calls a path that allocates nothing reads well under 1.
 */
export function allocatedBytesPerCall(run: () => void, calls = 2_000): number {
  for (let call = 0; call < WARM_CALLS; call++) run();
  const readings: number[] = [];
  for (let reading = 0; reading < 9; reading++) {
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
