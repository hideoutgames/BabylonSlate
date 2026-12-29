import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  RgbaEncodeRequest,
  SourceEncodeRequest,
} from "./encode-worker-protocol";
import { decodeStraightAlphaInWorker } from "./straight-alpha-client";
import type { StraightAlphaDecodeReply } from "./straight-alpha-worker";
import { pngFixture } from "./test-support/png-fixture";
import { canUseWorkerEncode, createWorkerEncodeFn, createWorkerEncodePool } from "./worker-encode";

const decodeSourceToRgba = vi.hoisted(() =>
  vi.fn(async () => ({
    rgba: new Uint8Array(4),
    width: 1,
    height: 1,
    clamped: false,
  })),
);

vi.mock("./decode-source-rgba", () => ({
  decodeSourceToRgba,
}));

type HostMessage =
  | { type: "init" }
  | SourceEncodeRequest
  | RgbaEncodeRequest;

class FakeWorker extends EventTarget {
  postMessage = vi.fn<
    (msg: HostMessage, transfer?: Transferable[]) => void
  >((msg) => {
    if (msg.type === "init") {
      queueMicrotask(() => {
        this.dispatchEvent(
          new MessageEvent("message", { data: { type: "loaded" } }),
        );
      });
    }
  });
  terminate = vi.fn();
}

describe("createWorkerEncodeFn", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    decodeSourceToRgba.mockClear();
  });

  it("respawns the worker after an init error so later encodes can retry", async () => {
    let constructed = 0;
    vi.stubGlobal(
      "Worker",
      class {
        constructor() {
          constructed += 1;
          const worker = new FakeWorker();
          if (constructed === 1) {
            worker.postMessage = vi.fn((msg: HostMessage) => {
              if (msg.type === "init") {
                queueMicrotask(() => {
                  worker.dispatchEvent(
                    new MessageEvent("message", {
                      data: { type: "error", error: "worker init failed" },
                    }),
                  );
                });
              }
            });
          }
          return worker;
        }
      },
    );

    const encode = createWorkerEncodeFn({ workerUrl: "/basis/encode-worker.js" });
    const settings = {
      format: "uastc" as const,
      quality: 2,
      maxDimension: 64,
      generateMipmaps: true,
    };
    await expect(encode(new Uint8Array([1]), settings)).rejects.toThrow(
      /worker init failed/,
    );
    expect(constructed).toBe(1);

    const retry = encode(new Uint8Array([1]), settings);
    await vi.waitFor(() => expect(constructed).toBe(2));
    encode.dispose();
    await retry.catch(() => undefined);
  });

  it("rejects in-flight encodes when the worker errors after load", async () => {
    let worker: FakeWorker | null = null;
    vi.stubGlobal(
      "Worker",
      class {
        constructor() {
          worker = new FakeWorker();
          return worker;
        }
      },
    );

    const encode = createWorkerEncodeFn({ workerUrl: "/basis/encode-worker.js" });
    const pending = encode(new Uint8Array([1, 2, 3]), {
      format: "uastc",
      quality: 2,
      maxDimension: 64,
      generateMipmaps: true,
    });
    await vi.waitFor(() => {
      expect(worker).not.toBeNull();
      expect(
        worker?.postMessage.mock.calls.some((call) => call[0]?.type === "encode"),
      ).toBe(true);
    });
    worker!.dispatchEvent(new Event("error"));
    await expect(pending).rejects.toThrow(/encode worker/i);
    encode.dispose();
  });

  it("transfers source bytes and MIME instead of decoded RGBA", async () => {
    let worker: FakeWorker | null = null;
    vi.stubGlobal(
      "Worker",
      class {
        constructor() {
          worker = new FakeWorker();
          return worker;
        }
      },
    );

    const encode = createWorkerEncodeFn({ workerUrl: "/basis/encode-worker.js" });
    const source = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    const pending = encode(
      source,
      {
        format: "uastc",
        quality: 2,
        maxDimension: 64,
        generateMipmaps: true,
      },
      "image/png",
    );
    await vi.waitFor(() => {
      expect(
        worker?.postMessage.mock.calls.some((call) => call[0]?.type === "encode"),
      ).toBe(true);
    });
    const encodeCall = worker!.postMessage.mock.calls.find(
      (call) => call[0].type === "encode",
    );
    expect(encodeCall).toBeDefined();
    if (!encodeCall) return;
    const [message, transfer] = encodeCall;
    expect(message).not.toHaveProperty("rgba");
    if (!("source" in message)) throw new Error("expected a source encode");
    expect(message.mime).toBe("image/png");
    expect(message.source).toBeInstanceOf(ArrayBuffer);
    expect(new Uint8Array(message.source)).toEqual(source);
    expect(transfer).toEqual([message.source]);
    expect(decodeSourceToRgba).not.toHaveBeenCalled();
    encode.dispose();
    await pending.catch(() => undefined);
  });

  describe("a PNG with transparency", () => {
    /** A copy for each encode, which empties it. */
    const leaf = () => pngFixture({ width: 1, height: 1, colorType: 6, bitDepth: 8, rows: [[20, 200, 40, 0]] });
    const settings = { format: "uastc", quality: 2, maxDimension: 64, generateMipmaps: true, blockAlign: 4 } as const;
    const pixels = { rgba: new Uint8Array(64).fill(7), width: 4, height: 4, clamped: false };
    const options = { workerUrl: "/basis/encode-worker.js", decodeStraightAlpha: decodeStraightAlphaInWorker };
    const isRgba = (msg: HostMessage) => msg.type === "encode" && "rgba" in msg;

    /** Basis workers answer every encode; each decode worker answers with `reply`, or never without one. */
    function stubWorkers(reply?: StraightAlphaDecodeReply | "broken") {
      const basis: FakeWorker[] = [], decoders: FakeWorker[] = [];
      vi.stubGlobal("Worker", class {
        constructor(url: string | URL) {
          const worker = new FakeWorker();
          if (!String(url).includes("straight-alpha-worker")) {
            const init = worker.postMessage.getMockImplementation()!;
            worker.postMessage.mockImplementation((msg) => {
              init(msg);
              if (msg.type === "encode") queueMicrotask(() => worker.dispatchEvent(new MessageEvent("message", { data: { type: "encoded", id: msg.id, ktx2: new ArrayBuffer(1), pixels: 16 } })));
            });
            basis.push(worker);
            return worker;
          }
          worker.postMessage.mockImplementation(() => {
            if (reply) queueMicrotask(() => worker.dispatchEvent(reply === "broken" ? new Event("error") : new MessageEvent("message", { data: reply })));
          });
          decoders.push(worker);
          return worker;
        }
      });
      return { basis, decoders };
    }

    it("is decoded in its own worker and handed to Basis as pixels, so its transparent texels keep their colour", async () => {
      const { basis, decoders } = stubWorkers(pixels);
      const encode = createWorkerEncodeFn(options);
      await encode(leaf(), settings, "image/png");
      expect(decoders[0]!.postMessage).toHaveBeenCalledWith({ source: leaf(), mime: "image/png", maxDimension: 64, blockAlign: 4 }, [expect.any(ArrayBuffer)]);
      expect(decoders[0]!.terminate).toHaveBeenCalledTimes(1);
      const message = basis[0]!.postMessage.mock.calls.map(([msg]) => msg).find((msg) => msg.type === "encode") as RgbaEncodeRequest;
      expect([new Uint8Array(message.rgba), message.width, message.height]).toEqual([pixels.rgba, 4, 4]);
      expect(decodeSourceToRgba).not.toHaveBeenCalled();
      encode.dispose();
    });

    it("shares that worker with an opaque image of colors that changes size, which the canvas would darken", async () => {
      const { basis, decoders } = stubWorkers(pixels);
      const encode = createWorkerEncodeFn(options);
      const opaque = (width: number) => pngFixture({ width, height: 1, colorType: 2, bitDepth: 8, rows: [Array.from({ length: width * 3 }, () => 7)] });
      await encode(opaque(128), { ...settings, holdsColor: true }, "image/png");
      expect(decoders[0]!.postMessage).toHaveBeenCalledWith({ source: opaque(128), mime: "image/png", maxDimension: 64, blockAlign: 4, color: true }, [expect.any(ArrayBuffer)]);
      // Data averages as numbers, as the Basis worker's canvas does, and an unchanged size averages nothing.
      await encode(opaque(128), settings, "image/png");
      await encode(opaque(64), { ...settings, blockAlign: undefined, holdsColor: true }, "image/png");
      expect(decoders).toHaveLength(1);
      expect(basis[0]!.postMessage.mock.calls.map(([msg]) => msg).filter((msg) => msg.type === "encode").map(isRgba)).toEqual([true, false, false]);
      encode.dispose();
    });

    it("is decoded on this thread when the worker cannot, and left to the Basis worker when neither can", async () => {
      const { basis } = stubWorkers("broken");
      const encode = createWorkerEncodeFn(options);
      const encodes = () => basis.flatMap((worker) => worker.postMessage.mock.calls.map(([msg]) => msg).filter((msg) => msg.type === "encode"));
      await encode(leaf(), settings, "image/png");
      expect(decodeSourceToRgba).toHaveBeenCalledWith(expect.any(Uint8Array), 64, "image/png", { blockAlign: 4, straightAlpha: true });
      expect(encodes().map(isRgba)).toEqual([true]);
      decodeSourceToRgba.mockRejectedValueOnce(new Error("no canvas"));
      await encode(leaf(), settings, "image/png");
      expect(encodes().map(isRgba)).toEqual([true, false]);
      encode.dispose();
    });

    it("fails at once when its pixels cannot be handed over, leaving the next encode free", async () => {
      const { basis } = stubWorkers(pixels);
      const encode = createWorkerEncodeFn(options);
      await encode(leaf(), settings, "image/png");
      const post = basis[0]!.postMessage.getMockImplementation()!;
      basis[0]!.postMessage.mockImplementationOnce(() => { throw new RangeError("Array buffer allocation failed"); });
      await expect(encode(leaf(), settings, "image/png")).rejects.toThrow("Array buffer allocation failed");
      basis[0]!.postMessage.mockImplementation(post);
      await encode(leaf(), settings, "image/png");
      encode.dispose();
    });

    it("stops decoding when its encode is aborted", async () => {
      const { basis, decoders } = stubWorkers();
      const encode = createWorkerEncodeFn(options);
      const abort = new AbortController();
      const pending = encode(leaf(), settings, "image/png", abort.signal);
      await vi.waitFor(() => expect(decoders).toHaveLength(1));
      abort.abort(new Error("superseded"));
      await expect(pending).rejects.toThrow("superseded");
      expect(decoders[0]!.terminate).toHaveBeenCalledTimes(1);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(basis.flatMap((worker) => worker.postMessage.mock.calls).some(([msg]) => msg.type === "encode")).toBe(false);
      expect(decodeSourceToRgba).not.toHaveBeenCalled();
    });
  });

  it("falls back to main-thread decode, keeping the encode block alignment, when the worker cannot decode", async () => {
    let worker: FakeWorker | null = null;
    vi.stubGlobal(
      "Worker",
      class {
        constructor() {
          worker = new FakeWorker();
          worker.postMessage = vi.fn((msg: HostMessage) => {
            if (msg.type === "init") {
              queueMicrotask(() => {
                worker!.dispatchEvent(
                  new MessageEvent("message", { data: { type: "loaded" } }),
                );
              });
            }
            if (msg.type === "encode" && msg.id != null && !("rgba" in msg)) {
              queueMicrotask(() => {
                worker!.dispatchEvent(
                  new MessageEvent("message", {
                    data: {
                      type: "decode_unavailable",
                      id: msg.id,
                      error: "createImageBitmap rejected",
                      source: "source" in msg ? msg.source : undefined,
                    },
                  }),
                );
              });
            }
          });
          return worker;
        }
      },
    );

    const encode = createWorkerEncodeFn({ workerUrl: "/basis/encode-worker.js" });
    const pending = encode(
      new Uint8Array([0xff, 0xd8]),
      {
        format: "uastc",
        quality: 2,
        maxDimension: 64,
        generateMipmaps: true,
        blockAlign: 4,
      },
      "image/jpeg",
    );
    await vi.waitFor(
      () => {
        expect(decodeSourceToRgba).toHaveBeenCalledWith(
          // The source, which the worker gave back.
          new Uint8Array([0xff, 0xd8]),
          64,
          "image/jpeg",
          { blockAlign: 4 },
        );
        expect(
          worker?.postMessage.mock.calls.some(
            (call) =>
              call[0]?.type === "encode" &&
              "rgba" in call[0] &&
              call[0].rgba instanceof ArrayBuffer,
          ),
        ).toBe(true);
      },
      { timeout: 1000 },
    );
    encode.dispose();
    await pending.catch(() => undefined);
  });

  it("does not recycle or reject an in-flight encode", async () => {
    let worker: FakeWorker | null = null;
    vi.stubGlobal(
      "Worker",
      class {
        constructor() {
          worker = new FakeWorker();
          return worker;
        }
      },
    );

    const encode = createWorkerEncodeFn({
      workerUrl: "/basis/encode-worker.js",
      recycleAfter: 1,
    });
    const settings = {
      format: "uastc" as const,
      quality: 2,
      maxDimension: 64,
      generateMipmaps: true,
    };
    const first = encode(new Uint8Array([1]), settings, "image/png");
    const second = encode(new Uint8Array([2]), settings, "image/png");
    await vi.waitFor(() => {
      expect(
        worker?.postMessage.mock.calls.filter((call) => call[0]?.type === "encode")
          .length,
      ).toBeGreaterThanOrEqual(1);
    });
    const firstEncode = worker!.postMessage.mock.calls.find(
      (call) => call[0].type === "encode",
    )?.[0];
    expect(firstEncode?.type).toBe("encode");
    if (firstEncode?.type !== "encode") return;
    const firstId = firstEncode.id;
    worker!.dispatchEvent(
      new MessageEvent("message", {
        data: {
          type: "encoded",
          id: firstId,
          ktx2: new Uint8Array([9]).buffer,
          wallMs: 1,
          pixels: 4096,
        },
      }),
    );
    await expect(first).resolves.toMatchObject({ wallMs: 1 });
    await expect(
      Promise.race([
        second.then(() => "resolved"),
        Promise.resolve("still-pending"),
      ]),
    ).resolves.toBe("still-pending");
    expect(worker!.terminate).not.toHaveBeenCalled();
    encode.dispose();
    await second.catch(() => undefined);
  });

  it("keeps no copy of the source, says when the worker has decoded it, and ends the worker of a large texture", async () => {
    const workers: FakeWorker[] = [];
    vi.stubGlobal("Worker", class {
      constructor() {
        const worker = new FakeWorker();
        const init = worker.postMessage.getMockImplementation()!;
        // Transferred, as a real worker's message is.
        worker.postMessage.mockImplementation((msg, transfer = []) => { init(structuredClone(msg, { transfer })); });
        workers.push(worker);
        return worker;
      }
    });
    const encode = createWorkerEncodeFn({ workerUrl: "/basis/encode-worker.js" });
    const settings = { format: "uastc" as const, quality: 2, maxDimension: 2048, generateMipmaps: true };
    const reply = (data: object) => workers.at(-1)!.dispatchEvent(new MessageEvent("message", { data }));
    const run = async (id: number, pixels: number) => {
      const source = new Uint8Array([1, 2, 3]);
      const decoded = vi.fn();
      const pending = encode(source, settings, "image/jpeg", undefined, decoded);
      await vi.waitFor(() => expect(source.byteLength).toBe(0));
      expect(decoded).not.toHaveBeenCalled();
      reply({ type: "decoded", id });
      expect(decoded).toHaveBeenCalledTimes(1);
      reply({ type: "encoded", id, ktx2: new ArrayBuffer(1), wallMs: 1, pixels });
      await pending;
    };
    await run(1, 1024 * 1024);
    expect(workers[0]!.terminate).not.toHaveBeenCalled();
    await run(2, 2048 * 2048);
    // Its wasm heap would stay as large as this texture made it.
    expect(workers[0]!.terminate).toHaveBeenCalledTimes(1);
    await run(3, 64);
    expect(workers).toHaveLength(2);
    encode.dispose();
  });

  it("terminates a hung worker when its encode is aborted and starts a fresh one next", async () => {
    const workers: FakeWorker[] = [];
    vi.stubGlobal(
      "Worker",
      class {
        constructor() {
          const worker = new FakeWorker();
          workers.push(worker);
          return worker;
        }
      },
    );
    const encode = createWorkerEncodeFn({ workerUrl: "/basis/encode-worker.js" });
    const settings = { format: "uastc" as const, quality: 2, maxDimension: 64, generateMipmaps: true };
    const controller = new AbortController();
    const hung = encode(new Uint8Array([1]), settings, "image/png", controller.signal);
    await vi.waitFor(() => {
      expect(workers[0]?.postMessage.mock.calls.some((call) => call[0]?.type === "encode")).toBe(true);
    });
    controller.abort(new Error("timed out"));
    await expect(hung).rejects.toThrow("timed out");
    expect(workers[0]!.terminate).toHaveBeenCalled();

    const next = encode(new Uint8Array([2]), settings, "image/png");
    await vi.waitFor(() => {
      expect(workers[1]?.postMessage.mock.calls.some((call) => call[0]?.type === "encode")).toBe(true);
    });
    encode.dispose();
    await next.catch(() => undefined);
  });

  it("terminates a worker whose init stalls when its encode is aborted and starts a fresh one next", async () => {
    const workers: FakeWorker[] = [];
    vi.stubGlobal(
      "Worker",
      class {
        constructor() {
          const worker = new FakeWorker();
          // The first worker never reports "loaded" (a stalled wasm fetch).
          if (workers.length === 0) worker.postMessage = vi.fn<(msg: HostMessage) => void>();
          workers.push(worker);
          return worker;
        }
      },
    );
    const encode = createWorkerEncodeFn({ workerUrl: "/basis/encode-worker.js" });
    const settings = { format: "uastc" as const, quality: 2, maxDimension: 64, generateMipmaps: true };
    const controller = new AbortController();
    const stalled = encode(new Uint8Array([1]), settings, "image/png", controller.signal);
    expect(workers[0]!.postMessage).toHaveBeenCalledWith({ type: "init" });
    controller.abort(new Error("timed out"));
    await expect(stalled).rejects.toThrow("timed out");
    expect(workers[0]!.terminate).toHaveBeenCalled();

    const next = encode(new Uint8Array([2]), settings, "image/png");
    await vi.waitFor(() => {
      expect(workers[1]?.postMessage.mock.calls.some((call) => call[0]?.type === "encode")).toBe(true);
    });
    const request = workers[1]!.postMessage.mock.calls.find((call) => call[0].type === "encode")![0];
    if (request.type !== "encode") throw new Error("expected an encode request");
    workers[1]!.dispatchEvent(new MessageEvent("message", {
      data: { type: "encoded", id: request.id, ktx2: new Uint8Array([9]).buffer, wallMs: 1, pixels: 4096 },
    }));
    await expect(next).resolves.toMatchObject({ wallMs: 1 });
    encode.dispose();
  });

  it("can use a Worker even when OffscreenCanvas is missing on the main thread", () => {
    vi.stubGlobal("Worker", class {});
    vi.stubGlobal("createImageBitmap", undefined);
    delete (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas;
    expect(canUseWorkerEncode()).toBe(true);
  });
});

describe("createWorkerEncodePool", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

  const settings = { format: "uastc" as const, quality: 2, maxDimension: 64, generateMipmaps: true };

  it("gives each encode running at once a worker of its own, so ending a hung one leaves the others, and ends spare workers once idle", async () => {
    vi.useFakeTimers();
    const workers: FakeWorker[] = [];
    vi.stubGlobal("Worker", class { constructor() { const worker = new FakeWorker(); workers.push(worker); return worker; } });
    const encoding = (worker: FakeWorker) => worker.postMessage.mock.calls.flatMap(([message]) => message.type === "encode" ? [message] : []);
    const reply = (worker: FakeWorker) => worker.dispatchEvent(new MessageEvent("message", {
      data: { type: "encoded", id: encoding(worker).at(-1)!.id, ktx2: new Uint8Array([7]).buffer, wallMs: 1, pixels: 4096 },
    }));
    const encode = createWorkerEncodePool(2, () => createWorkerEncodeFn());

    const hung = new AbortController();
    const first = encode(new Uint8Array([1]), settings, undefined, hung.signal);
    const second = encode(new Uint8Array([2]), settings);
    await vi.waitFor(() => expect(workers.map((worker) => encoding(worker).length)).toEqual([1, 1]));
    hung.abort(new Error("timed out"));
    await expect(first).rejects.toThrow("timed out");
    expect(workers[0]!.terminate).toHaveBeenCalled();
    reply(workers[1]!);
    expect((await second).ktx2).toEqual(new Uint8Array([7]));

    // One after another: the worker that is there is used again, and no third one starts beside it.
    const third = encode(new Uint8Array([3]), settings);
    const fourth = encode(new Uint8Array([4]), settings);
    await vi.waitFor(() => expect(workers).toHaveLength(3));
    await vi.waitFor(() => expect([encoding(workers[1]!).length, encoding(workers[2]!).length]).toEqual([2, 1]));
    reply(workers[1]!);
    reply(workers[2]!);
    await Promise.all([third, fourth]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(workers.filter((worker) => worker.terminate.mock.calls.length === 0)).toHaveLength(1);

    encode.dispose();
    expect(workers.every((worker) => worker.terminate.mock.calls.length > 0)).toBe(true);
  });
});
