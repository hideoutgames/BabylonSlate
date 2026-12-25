const WASM_PAGE_BYTES = 65_536;

/** True for memory two threads share, whether or not this realm has the `SharedArrayBuffer` constructor to compare with. */
export function isSharedMemory(buffer: unknown): buffer is SharedArrayBuffer {
  return Object.prototype.toString.call(buffer) === "[object SharedArrayBuffer]";
}

/**
 * Zeroed memory two threads can share, at least `bytes` long, or null where the platform has none.
 *
 * The iOS app's page is cross-origin isolated and may post shared memory to its workers, but WebKit leaves the
 * `SharedArrayBuffer` constructor out of a page a native scheme handler serves. A shared `WebAssembly.Memory` holds the
 * same kind of buffer there, in whole 64 KiB pages. Some WebKit versions make one yet refuse to post it to a worker, or
 * post a copy, so it counts only once a structured clone of it is shared too.
 */
export function allocateSharedMemory(bytes: number): SharedArrayBuffer | null {
  if (typeof Atomics === "undefined") return null;
  if (typeof SharedArrayBuffer !== "undefined") return new SharedArrayBuffer(bytes);
  if ((globalThis as { crossOriginIsolated?: boolean }).crossOriginIsolated !== true || typeof WebAssembly === "undefined") return null;
  const pages = Math.max(1, Math.ceil(bytes / WASM_PAGE_BYTES));
  try {
    const { buffer } = new WebAssembly.Memory({ initial: pages, maximum: pages, shared: true });
    return isSharedMemory(buffer) && isSharedMemory(structuredClone(buffer)) ? buffer : null;
  } catch {
    return null;
  }
}
