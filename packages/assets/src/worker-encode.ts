import type { EncodeFn } from "./encode-queue";
import { decodeSourceToRgba, type DecodedRgbaImage } from "./decode-source-rgba";
import {
  ENCODE_WORKER_DECODE_UNAVAILABLE,
  sourceEncodeTransferables,
  type EncodeWorkerReply,
  type RgbaEncodeRequest,
  type SourceEncodeRequest,
} from "./encode-worker-protocol";
import { isStraightAlphaPng } from "./straight-alpha-png";
import type { StraightAlphaDecodeReply, StraightAlphaDecodeRequest } from "./straight-alpha-worker";
import type { TextureEncodeSettings } from "./texture-compression";

export interface WorkerEncodeOptions {
  /** Absolute or site-root URL to encode-worker.js (default `/basis/encode-worker.js`). */
  workerUrl?: string;
  /** Recycle underlying Worker after this many completed encodes. */
  recycleAfter?: number;
}

interface PendingEncode {
  resolve: (value: { ktx2: Uint8Array; wallMs: number }) => void;
  reject: (error: unknown) => void;
  source: Uint8Array;
  settings: TextureEncodeSettings;
  mime?: string;
  /** Ends the source's decode in its own worker (`decodeStraightAlphaInWorker`), when it has one. */
  decoding?: AbortController;
}

/**
 * Decodes a PNG with transparency in a worker of its own: the Basis worker is a classic script whose canvas would turn
 * the colour of transparent texels black.
 */
function decodeStraightAlphaInWorker(request: StraightAlphaDecodeRequest, signal: AbortSignal): Promise<DecodedRgbaImage> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./straight-alpha-worker.ts", import.meta.url), { type: "module" });
    const cancel = () => settle(() => reject(signal.reason));
    const settle = (finish: () => void) => { signal.removeEventListener("abort", cancel); worker.terminate(); finish(); };
    signal.addEventListener("abort", cancel, { once: true });
    worker.addEventListener("message", (event: MessageEvent<StraightAlphaDecodeReply>) => {
      const reply = event.data;
      settle(() => "error" in reply ? reject(new Error(reply.error)) : resolve(reply));
    });
    worker.addEventListener("error", (event) => settle(() => reject(new Error(event.message || "Texture decode worker failed."))));
    worker.addEventListener("messageerror", () => settle(() => reject(new Error("Texture decode worker returned an invalid message."))));
    const source = request.source.slice();
    worker.postMessage({ ...request, source }, [source.buffer]);
  });
}

/**
 * Browser EncodeFn backed by a dedicated Basis Worker (engineplan §3.5).
 * Transfers source bytes + MIME into the worker for decode/clamp; falls back
 * to main-thread Image.decode when the worker reports decode_unavailable.
 * A PNG with transparency is decoded beside it and handed over as pixels.
 */
export function createWorkerEncodeFn(
  options: WorkerEncodeOptions = {},
): EncodeFn & { dispose: () => void; recycleCount: () => number } {
  const workerUrl = options.workerUrl ?? "/basis/encode-worker.js";
  const recycleAfter = options.recycleAfter ?? 5;
  let worker: Worker | null = null;
  let ready: Promise<void> | null = null;
  /** Rejects `ready` while the worker is still initializing; null once it has loaded. */
  let rejectReady: ((error: unknown) => void) | null = null;
  let nextId = 1;
  let completed = 0;
  let recycled = 0;
  const pending = new Map<number, PendingEncode>();

  const failPending = (error: unknown) => {
    rejectReady?.(error);
    rejectReady = null;
    for (const entry of pending.values()) {
      entry.decoding?.abort(error);
      entry.reject(error);
    }
    pending.clear();
    worker?.terminate();
    worker = null;
    ready = null;
  };

  const postSourceEncode = (id: number, job: PendingEncode) => {
    const sourceCopy = job.source.slice();
    const message: SourceEncodeRequest = {
      type: "encode",
      id,
      source: sourceCopy.buffer,
      mime: job.mime,
      settings: job.settings,
    };
    worker!.postMessage(message, sourceEncodeTransferables(message));
  };

  const postRgbaEncode = (
    id: number,
    decoded: { rgba: Uint8Array; width: number; height: number },
    settings: TextureEncodeSettings,
  ) => {
    const rgbaCopy = decoded.rgba.slice();
    const message: RgbaEncodeRequest = {
      type: "encode",
      id,
      rgba: rgbaCopy.buffer,
      width: decoded.width,
      height: decoded.height,
      settings,
    };
    worker!.postMessage(message, [rgbaCopy.buffer]);
  };

  const fallbackDecode = (id: number, job: PendingEncode) => {
    void decodeSourceToRgba(job.source, job.settings.maxDimension, job.mime, {
      blockAlign: job.settings.blockAlign,
    })
      .then((decoded) => {
        if (!pending.has(id) || !worker) return;
        postRgbaEncode(id, decoded, job.settings);
      })
      .catch((error) => {
        const entry = pending.get(id);
        if (!entry) return;
        pending.delete(id);
        entry.reject(error);
      });
  };

  /** Decode a PNG with transparency as it is stored, then encode its pixels; any failure leaves the file to the worker. */
  const postStraightAlphaEncode = async (id: number, job: PendingEncode) => {
    const { source, settings, mime } = job;
    const { maxDimension, blockAlign } = settings;
    job.decoding = new AbortController();
    const decoded = await decodeStraightAlphaInWorker({ source, mime, maxDimension, blockAlign }, job.decoding.signal)
      .catch(() => job.decoding!.signal.aborted ? null : decodeSourceToRgba(source, maxDimension, mime, { blockAlign, straightAlpha: true }))
      .catch(() => null);
    // A job that ended meanwhile was already rejected.
    if (!pending.has(id) || !worker) return;
    if (decoded) postRgbaEncode(id, decoded, settings);
    else postSourceEncode(id, job);
  };

  const ensureWorker = (): Promise<void> => {
    if (ready) return ready;
    worker = new Worker(workerUrl);
    ready = new Promise<void>((resolve, reject) => {
      rejectReady = reject;
      const onMessage = (event: MessageEvent) => {
        const msg = event.data as EncodeWorkerReply;
        if (msg.type === "loaded") {
          // Clear the slot only while it still belongs to this init.
          if (rejectReady === reject) rejectReady = null;
          resolve();
          return;
        }
        if (msg.type === "error" && msg.id == null) {
          failPending(new Error(msg.error ?? "worker init failed"));
          return;
        }
        if (msg.type === "encoded" && msg.id != null) {
          const entry = pending.get(msg.id);
          if (!entry) return;
          pending.delete(msg.id);
          entry.resolve({
            ktx2: new Uint8Array(msg.ktx2!),
            wallMs: msg.wallMs ?? 0,
          });
          return;
        }
        if (msg.type === ENCODE_WORKER_DECODE_UNAVAILABLE && msg.id != null) {
          const entry = pending.get(msg.id);
          if (!entry) return;
          fallbackDecode(msg.id, entry);
          return;
        }
        if (msg.type === "error" && msg.id != null) {
          const entry = pending.get(msg.id);
          if (!entry) return;
          pending.delete(msg.id);
          entry.reject(new Error(msg.error ?? "encode failed"));
        }
      };
      worker!.addEventListener("message", onMessage);
      worker!.addEventListener("error", (err) => {
        failPending(err.error ?? new Error("encode worker error"));
      });
      worker!.addEventListener("messageerror", () => {
        failPending(new Error("encode worker messageerror"));
      });
      worker!.postMessage({ type: "init" });
    });
    return ready;
  };

  const maybeRecycle = async () => {
    completed += 1;
    if (completed < recycleAfter || !worker) return;
    if (pending.size > 0) return;
    completed = 0;
    recycled += 1;
    worker.terminate();
    worker = null;
    ready = null;
  };

  const encode: EncodeFn = async (
    source: Uint8Array,
    settings: TextureEncodeSettings,
    mime?: string,
    signal?: AbortSignal,
  ) => {
    signal?.throwIfAborted();
    // An init that never loads (a stalled wasm fetch) is torn down on abort,
    // so the next encode starts a fresh worker instead of awaiting it too.
    const abortInit = () => {
      if (rejectReady) failPending(signal?.reason ?? new Error("encode aborted"));
    };
    signal?.addEventListener("abort", abortInit, { once: true });
    try {
      await ensureWorker();
    } finally {
      signal?.removeEventListener("abort", abortInit);
    }
    signal?.throwIfAborted();
    const id = nextId++;
    // A Basis encode cannot be interrupted inside the worker: an aborted job
    // terminates the worker, and the next encode starts a fresh one.
    const abort = () => {
      if (pending.has(id)) failPending(signal?.reason ?? new Error("encode aborted"));
    };
    signal?.addEventListener("abort", abort, { once: true });
    try {
      const result = await new Promise<{ ktx2: Uint8Array; wallMs: number }>(
        (resolve, reject) => {
          const job: PendingEncode = {
            resolve,
            reject,
            source,
            settings,
            mime,
          };
          pending.set(id, job);
          if (isStraightAlphaPng(source)) void postStraightAlphaEncode(id, job);
          else postSourceEncode(id, job);
        },
      );
      await maybeRecycle();
      return result;
    } finally {
      signal?.removeEventListener("abort", abort);
    }
  };

  return Object.assign(encode, {
    dispose: () => {
      failPending(new Error("encode worker disposed"));
    },
    recycleCount: () => recycled,
  });
}

/** True when a dedicated Worker can host encode (decode may still fall back). */
export function canUseWorkerEncode(): boolean {
  return typeof Worker !== "undefined";
}
