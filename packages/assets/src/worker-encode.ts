import type { EncodeFn } from "./encode-queue";
import { decodeSourceToRgba, type DecodedRgbaImage } from "./decode-source-rgba";
import {
  ENCODE_WORKER_DECODE_UNAVAILABLE,
  sourceEncodeTransferables,
  type EncodeWorkerReply,
  type RgbaEncodeRequest,
  type SourceEncodeRequest,
} from "./encode-worker-protocol";
import { releaseBytes, takeBuffer } from "./bytes";
import { isStraightAlphaPng } from "./straight-alpha-png";
import type { StraightAlphaDecodeRequest } from "./straight-alpha-worker";
import { sniffSourceImageSize } from "./image-size";
import { textureEncodeSize, type TextureEncodeSettings } from "./texture-compression";

/**
 * An encode of this many pixels ends its worker, whatever `recycleAfter` says: a wasm heap never shrinks, and this one
 * grew past 60 MB. A new worker starts in a fraction of what such an encode takes.
 */
const LARGE_ENCODE_PIXELS = 2048 * 1024;

export interface WorkerEncodeOptions {
  /** Absolute or site-root URL to encode-worker.js (default `/basis/encode-worker.js`). */
  workerUrl?: string;
  /** Recycle underlying Worker after this many completed encodes. */
  recycleAfter?: number;
  /** Decodes a PNG with transparency, or an image of colors that changes size, off this thread (`decodeStraightAlphaInWorker`); omitted, or when it fails, this thread does. */
  decodeStraightAlpha?: (request: StraightAlphaDecodeRequest, signal: AbortSignal) => Promise<DecodedRgbaImage>;
}

interface EncodedByWorker { ktx2: Uint8Array; wallMs: number; pixels: number }

interface PendingEncode {
  resolve: (value: EncodedByWorker) => void;
  reject: (error: unknown) => void;
  settings: TextureEncodeSettings;
  mime?: string;
  /** See `EncodeFn`'s `onDecoded`. */
  onDecoded?: () => void;
  /** Ends the source's `decodeStraightAlpha`, when it has one. */
  decoding?: AbortController;
}

/** Whether `source` is encoded at another size than its own; one whose size its header does not tell is not known to be. */
function changesSize(source: Uint8Array, settings: TextureEncodeSettings): boolean {
  const size = sniffSourceImageSize(source);
  if (!size) return false;
  const encoded = textureEncodeSize(size.width, size.height, settings);
  return encoded.width !== size.width || encoded.height !== size.height;
}

/**
 * Browser EncodeFn backed by a dedicated Basis Worker (engineplan §3.5).
 * Transfers source bytes + MIME into the worker for decode/clamp; falls back
 * to main-thread Image.decode when the worker reports decode_unavailable.
 * A PNG with transparency is decoded beside it and handed over as pixels: the
 * worker's canvas would turn the colour of its transparent texels black. So is
 * an image of colors that changes size: the canvas would darken its detail.
 * Neither the source nor the pixels stay on this thread while the worker encodes.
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

  const postSourceEncode = (id: number, job: PendingEncode, source: Uint8Array) => {
    const message: SourceEncodeRequest = {
      type: "encode",
      id,
      source: takeBuffer(source),
      mime: job.mime,
      settings: job.settings,
    };
    worker!.postMessage(message, sourceEncodeTransferables(message));
  };

  const postRgbaEncode = (
    id: number,
    decoded: { rgba: Uint8Array; width: number; height: number },
    { settings, onDecoded }: PendingEncode,
  ) => {
    const rgba = takeBuffer(decoded.rgba);
    const message: RgbaEncodeRequest = {
      type: "encode",
      id,
      rgba,
      width: decoded.width,
      height: decoded.height,
      settings,
    };
    worker!.postMessage(message, [rgba]);
    onDecoded?.();
  };

  const fallbackDecode = (id: number, job: PendingEncode, source: Uint8Array) => {
    void decodeSourceToRgba(source, job.settings.maxDimension, job.mime, {
      blockAlign: job.settings.blockAlign,
      color: job.settings.holdsColor,
    })
      .then((decoded) => {
        if (!pending.has(id) || !worker) return;
        postRgbaEncode(id, decoded, job);
      })
      .catch((error) => {
        const entry = pending.get(id);
        if (!entry) return;
        pending.delete(id);
        entry.reject(error);
      });
  };

  /** Decode and resize the source beside the worker, then encode its pixels; any failure leaves the file to the worker. */
  const postPixelsEncode = async (id: number, job: PendingEncode, source: Uint8Array) => {
    const { settings, mime } = job;
    const { maxDimension, blockAlign, holdsColor: color } = settings;
    const { signal } = job.decoding = new AbortController();
    let decoded = await options.decodeStraightAlpha?.({ source, mime, maxDimension, blockAlign, color }, signal).catch(() => null);
    if (!decoded && !signal.aborted) decoded = await decodeSourceToRgba(source, maxDimension, mime, { blockAlign, color, straightAlpha: true }).catch(() => null);
    // A job that ended meanwhile was already rejected.
    if (!pending.has(id) || !worker) return;
    if (!decoded) return postSourceEncode(id, job, source);
    releaseBytes(source);
    postRgbaEncode(id, decoded, job);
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
            pixels: msg.pixels,
          });
          return;
        }
        if (msg.type === ENCODE_WORKER_DECODE_UNAVAILABLE && msg.id != null) {
          const entry = pending.get(msg.id);
          if (!entry) return;
          fallbackDecode(msg.id, entry, new Uint8Array(msg.source));
          return;
        }
        if (msg.type === "decoded") {
          pending.get(msg.id)?.onDecoded?.();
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

  const maybeRecycle = async (pixels: number) => {
    completed += 1;
    if ((completed < recycleAfter && pixels < LARGE_ENCODE_PIXELS) || !worker) return;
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
    onDecoded?: () => void,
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
      const { pixels, ...result } = await new Promise<EncodedByWorker>(
        (resolve, reject) => {
          const job: PendingEncode = {
            resolve,
            reject,
            settings,
            mime,
            onDecoded,
          };
          pending.set(id, job);
          if (isStraightAlphaPng(source) || (settings.holdsColor && changesSize(source, settings))) {
            postPixelsEncode(id, job, source).catch((error: unknown) => { if (pending.delete(id)) reject(error); });
          }
          else postSourceEncode(id, job, source);
        },
      );
      await maybeRecycle(pixels);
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
