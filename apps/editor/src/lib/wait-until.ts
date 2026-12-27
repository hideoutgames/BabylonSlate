const POLL_MS = 50;
/** How long a preview that outlasted Compile's wait has to publish the row that says so. */
export const STALL_ROW_WAIT_MS = 1_000;

/** Waits until `done`, or for `timeoutMs` at most, and then for what the last render published. Whether it was done in time. */
export async function waitUntil(done: () => boolean, timeoutMs: number): Promise<boolean> {
  const deadline = performance.now() + timeoutMs;
  const pause = () => new Promise<void>((resolve) => { setTimeout(resolve, POLL_MS); });
  while (!done() && performance.now() < deadline) await pause();
  const inTime = done();
  await pause();
  return inTime;
}
