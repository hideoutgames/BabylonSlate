/**
 * Runs `generateMsdfAtlas` in its own module worker, so the editor never loads the generator or fontkit on the main
 * thread. Each job owns its worker; Cancel terminates it.
 */
import {
  MsdfAtlasError,
  type MsdfAtlasProgress,
  type MsdfAtlasRequest,
  type MsdfAtlasResult,
  type MsdfAtlasWorkerReply,
  type MsdfAtlasWorkerRequest,
} from "./msdf-atlas-options";

export function generateMsdfAtlasInWorker(
  fontBytes: Uint8Array,
  request: MsdfAtlasRequest,
  context: { signal?: AbortSignal; onProgress?: (progress: MsdfAtlasProgress) => void } = {},
): Promise<MsdfAtlasResult> {
  const { signal, onProgress } = context;
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./msdf-atlas-worker.ts", import.meta.url), { type: "module" });
    let settled = false;
    const cleanup = () => {
      settled = true;
      worker.terminate();
      signal?.removeEventListener("abort", cancel);
    };
    const fail = (error: unknown) => {
      cleanup();
      reject(error);
    };
    const cancel = () => fail(signal?.reason ?? new DOMException("MSDF atlas generation was cancelled.", "AbortError"));
    signal?.addEventListener("abort", cancel, { once: true });
    worker.onmessage = (event: MessageEvent<MsdfAtlasWorkerReply>) => {
      if (settled) return;
      const message = event.data;
      if ("progress" in message) onProgress?.(message.progress);
      else if ("error" in message) fail(message.code ? new MsdfAtlasError(message.code, message.error) : new Error(message.error));
      else {
        cleanup();
        resolve(message.result);
      }
    };
    worker.onerror = (event) => fail(new Error(event.message || "The MSDF atlas worker failed."));
    worker.onmessageerror = () => fail(new Error("The MSDF atlas worker returned an invalid message."));
    // The worker gets its own copy: the caller's bytes stay usable.
    const bytes = fontBytes.slice();
    try {
      const message: MsdfAtlasWorkerRequest = { fontBytes: bytes, request };
      worker.postMessage(message, [bytes.buffer]);
    } catch (error) {
      fail(error);
    }
  });
}
