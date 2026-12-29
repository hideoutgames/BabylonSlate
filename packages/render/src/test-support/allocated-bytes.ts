/**
 * The bytes one call of `run` leaves on the heap, for a path that must allocate nothing or little: the heap's growth over
 * many calls, after enough of them that V8 has compiled `run` for good. The least of several readings, since a reading
 * that a collection falls into says too little and is left out, and other work of the process only adds.
 */
export function allocatedBytesPerCall(run: () => void, calls = 20_000): number {
  for (let call = 0; call < calls; call++) run();
  let least = Infinity;
  for (let reading = 0; reading < 8; reading++) {
    const before = process.memoryUsage().heapUsed;
    for (let call = 0; call < calls; call++) run();
    const grown = process.memoryUsage().heapUsed - before;
    if (grown >= 0) least = Math.min(least, grown);
  }
  return least / calls;
}
