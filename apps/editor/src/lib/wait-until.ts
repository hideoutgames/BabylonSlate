const POLL_MS = 50;

/** Waits until `done`, or for `timeoutMs` at most, and then for what the last render published. */
export async function waitUntil(done: () => boolean, timeoutMs: number): Promise<void> {
  const deadline = performance.now() + timeoutMs;
  const pause = () => new Promise<void>((resolve) => { setTimeout(resolve, POLL_MS); });
  while (!done() && performance.now() < deadline) await pause();
  await pause();
}
