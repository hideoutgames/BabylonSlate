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
import type { StraightAlphaDecodeRequest } from "./straight-alpha-worker";
import type { TextureEncodeSettings } from "./texture-compression";

export interface WorkerEncodeOptions {
  /** Absolute or site-root URL to encode-worker.js (default `/basis/encode-worker.js`). */
  workerUrl?: string;
  /** Recycle underlying Worker after this many completed encodes. */
  recycleAfter?: number;
  /** Decodes a PNG with transparency off this thread (`decodeStraightAlphaInWorker`); omitted, or when it fails, this thread does. */
  decodeStraightAlpha?: (request: StraightAlphaDecodeRequest, signal: AbortSignal) => Promise<DecodedRgbaImage>;
}

interface PendingEncode {
  resolve: (value: { ktx2: Uint8Array; wallMs: number }) => void;
  reject: (error: unknown) => void;
  source: Uint8Array;
  settings: TextureEncodeSettings;
  mime?: string;
  /** Ends the source's `decodeStraightAlpha`, when it has one. */
  decoding?: AbortController;
}

/**
 * Browser EncodeFn backed by a dedicated Basis Worker (engineplan §3.5).
 * Transfers source bytes + MIME into the worker for decode/clamp; falls back
 * to main-thread Image.decode when the worker reports decode_unavailable.
 * A PNG with transparency is decoded beside it and handed over as pixels: the
 * worker's canvas would turn the colour of its transparent texels black.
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
    const { signal } = job.decoding = new AbortController();
    let decoded = await options.decodeStraightAlpha?.({ source, mime, maxDimension, blockAlign }, signal).catch(() => null);
    if (!decoded && !signal.aborted) decoded = await decodeSourceToRgba(source, maxDimension, mime, { blockAlign, straightAlpha: true }).catch(() => null);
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
          if (isStraightAlphaPng(source)) {
            postStraightAlphaEncode(id, job).catch((error: unknown) => { if (pending.delete(id)) reject(error); });
          }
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

/** How long an encoder beyond the first keeps its worker, and that worker's grown wasm heap, after its last encode. */
const SPARE_ENCODER_LINGER_MS = 5_000;

/**
 * `size` encoders behind one `EncodeFn`, each with a worker of its own: a Basis encode holds its worker's thread to the
 * end, and a hung one is ended with its worker, which must not take other encodes along. An encoder starts when every
 * started one is busy; those beyond the first are disposed once idle. Callers run at most `size` encodes at once
 * (`EncodeQueueOptions.concurrency`); one more shares a busy encoder.
 */
export function createWorkerEncodePool(size: number, create: () => ReturnType<typeof createWorkerEncodeFn>): ReturnType<typeof createWorkerEncodeFn> {
  interface Slot { encode: ReturnType<typeof createWorkerEncodeFn>; active: number; linger?: ReturnType<typeof setTimeout> }
  const slots: Slot[] = [];
  let recycled = 0;
  const drop = (slot: Slot) => {
    clearTimeout(slot.linger);
    slots.splice(slots.indexOf(slot), 1);
    recycled += slot.encode.recycleCount();
    slot.encode.dispose();
  };
  const take = (): Slot => {
    let slot = slots.find((candidate) => candidate.active === 0);
    if (!slot && slots.length < size) slots.push(slot = { encode: create(), active: 0 });
    slot ??= slots.reduce((least, candidate) => (candidate.active < least.active ? candidate : least));
    clearTimeout(slot.linger);
    return slot;
  };
  const encode: EncodeFn = async (...args) => {
    const slot = take();
    slot.active += 1;
    try {
      return await slot.encode(...args);
    } finally {
      slot.active -= 1;
      if (slot.active === 0 && slots.includes(slot)) {
        slot.linger = setTimeout(() => { if (slots.length > 1) drop(slot); }, SPARE_ENCODER_LINGER_MS);
      }
    }
  };
  return Object.assign(encode, {
    dispose: () => { for (const slot of [...slots]) drop(slot); },
    recycleCount: () => slots.reduce((sum, slot) => sum + slot.encode.recycleCount(), recycled),
  });
}

/** True when a dedicated Worker can host encode (decode may still fall back). */
export function canUseWorkerEncode(): boolean {
  return typeof Worker !== "undefined";
}
