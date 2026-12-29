import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_TEXTURE_ENCODE_SETTINGS, textureEncodeSettingsFor, textureEncodeSize } from "@haptic/assets";
import workerSource from "../../public/basis/encode-worker.js?raw";

type WorkerReply = { type: string; id?: number | string; error?: string; source?: ArrayBuffer; ktx2?: ArrayBuffer; pixels?: number };
/** What the vendored encoder's module has beside the encoder: a KTX2 read back. */
type BasisModule = {
  KTX2File: new (bytes: Uint8Array) => {
    startTranscoding(): number;
    getLevels(): number;
    getImageTranscodedSizeInBytes(level: number, layer: number, face: number, format: number): number;
    transcodeImage(into: Uint8Array, level: number, layer: number, face: number, format: number, alpha: number, channel0: number, channel1: number): number;
  };
};
type EncodeSize = { width: number; height: number };

afterEach(() => {
  vi.unstubAllGlobals();
});

/**
 * Runs the shipped classic encode worker with fake browser and Basis globals
 * and returns the canvas draw size and the RGBA size handed to Basis.
 */
async function workerEncodeSize(
  source: EncodeSize,
  settings: { maxDimension: number; blockAlign?: number },
): Promise<{ drawn: EncodeSize; encoded: EncodeSize; rgbaBytes: number }> {
  const replies: WorkerReply[] = [];
  const drawn: EncodeSize[] = [];
  const encoded: (EncodeSize & { rgbaBytes: number })[] = [];
  const self: {
    location: { href: string };
    postMessage: (message: WorkerReply) => void;
    onmessage?: (event: { data: unknown }) => void;
  } = {
    location: { href: "https://editor.test/basis/encode-worker.js" },
    postMessage: (message) => replies.push(message),
  };
  vi.stubGlobal("self", self);
  vi.stubGlobal("importScripts", () => undefined);
  vi.stubGlobal("BASIS", async () => ({
    BasisEncoder: class {
      setCreateKTX2File() {}
      setKTX2UASTCSupercompression() {}
      setUASTC() {}
      setMipGen() {}
      setMipSRGB() {}
      setPerceptual() {}
      setSliceSourceImage(_slice: number, rgba: Uint8Array, width: number, height: number) {
        // The encoder copies the pixels here; the worker empties its own after.
        encoded.push({ width, height, rgbaBytes: rgba.byteLength });
      }
      encode() {
        return 16;
      }
      delete() {}
    },
  }));
  vi.stubGlobal("createImageBitmap", async () => ({ ...source, close: () => undefined }));
  vi.stubGlobal(
    "OffscreenCanvas",
    class {
      getContext() {
        return {
          drawImage: (_image: unknown, _x: number, _y: number, width: number, height: number) => {
            drawn.push({ width, height });
          },
          getImageData: (_x: number, _y: number, width: number, height: number) => ({
            data: new Uint8ClampedArray(width * height * 4),
          }),
        };
      }
    },
  );
  new Function(workerSource)();
  self.onmessage!({ data: { type: "init" } });
  await vi.waitFor(() => expect(replies.map((reply) => reply.type)).toContain("loaded"));
  self.onmessage!({
    data: {
      type: "encode",
      id: 1,
      source: new Uint8Array([0x89]).buffer,
      mime: "image/png",
      settings: { format: "uastc", quality: 2, generateMipmaps: true, ...settings },
    },
  });
  await vi.waitFor(() => expect(replies.filter((reply) => reply.id === 1).map((reply) => reply.type)).toEqual(["decoded", "encoded"]));
  const { rgbaBytes, ...size } = encoded[0]!;
  return { drawn: drawn[0]!, encoded: size, rgbaBytes };
}

describe("Basis encode worker", () => {
  it("encodes Particle sources at the clamped size rounded up to 4x4 blocks", async () => {
    const particle = (width: number, height: number, maxDimension = 2048) =>
      workerEncodeSize({ width, height }, { maxDimension, blockAlign: 4 });

    const tiny = await particle(1, 1);
    expect(tiny.encoded).toEqual({ width: 4, height: 4 });
    // The whole image is stretched once to the aligned size.
    expect(tiny.drawn).toEqual({ width: 4, height: 4 });
    expect(tiny.rgbaBytes).toBe(4 * 4 * 4);
    expect((await particle(1000, 750)).encoded).toEqual({ width: 1000, height: 752 });
    expect((await particle(512, 384)).encoded).toEqual({ width: 512, height: 384 });
    // Clamp first (3000x1001 -> 2048x683), then align.
    expect((await particle(3000, 1001)).encoded).toEqual({ width: 2048, height: 684 });
  });

  it("matches the shared textureEncodeSize helper", async () => {
    const cases: [EncodeSize, { maxDimension: number; blockAlign?: number }][] = [
      [{ width: 1, height: 1 }, { maxDimension: 1, blockAlign: 4 }],
      [{ width: 1000, height: 750 }, { maxDimension: 250, blockAlign: 4 }],
      [{ width: 3, height: 4097 }, { maxDimension: 2048, blockAlign: 4 }],
      [{ width: 3000, height: 1001 }, { maxDimension: 2048 }],
      [{ width: 1, height: 1 }, { maxDimension: 2048 }],
    ];
    for (const [source, settings] of cases) {
      const expected = textureEncodeSize(source.width, source.height, settings);
      expect((await workerEncodeSize(source, settings)).encoded, JSON.stringify([source, settings])).toEqual({
        width: expected.width,
        height: expected.height,
      });
    }
  });

  /** The worker with the real encoder: what it was sent and what it replied, and the encoder's own module. */
  const realWorker = async () => {
    const basis = new URL("../../public/basis/", import.meta.url);
    const factory = new Function("require", "__dirname", `${readFileSync(new URL("basis_encoder.js", basis), "utf8")};return BASIS;`)(createRequire(import.meta.url), "") as (options: object) => Promise<BasisModule>;
    const wasmBinary = readFileSync(new URL("basis_encoder.wasm", basis));
    const replies: WorkerReply[] = [];
    const self = { location: { href: "https://editor.test/basis/encode-worker.js" }, postMessage: (message: WorkerReply) => replies.push(message), onmessage: (event: { data: unknown }): void => { throw new Error(`Not started: ${String(event.data)}`); } };
    vi.stubGlobal("self", self);
    vi.stubGlobal("importScripts", () => undefined);
    let module: BasisModule | undefined;
    vi.stubGlobal("BASIS", async (options: object) => (module = await factory({ ...options, wasmBinary })));
    vi.stubGlobal("createImageBitmap", async () => { throw new Error("not an image"); });
    vi.stubGlobal("OffscreenCanvas", class {});
    new Function(workerSource)();
    self.onmessage({ data: { type: "init" } });
    await vi.waitFor(() => expect(replies.map((reply) => reply.type)).toEqual(["loaded"]), { timeout: 20_000 });
    return { self, replies, module: module! };
  };

  it("averages the mipmaps of a color in light, and of a normal map or a mask as numbers", async () => {
    const { self, replies, module } = await realWorker();
    /** The mean red of each level below the first of a black and white checker of single texels, encoded for `usage`. */
    const levels = (usage: string) => {
      const size = 64, rgba = new Uint8Array(size * size * 4).fill(255);
      for (let at = 0; at < size * size; at++) if ((at + Math.floor(at / size)) % 2) rgba.fill(0, at * 4, at * 4 + 3);
      const settings = textureEncodeSettingsFor({ usage, width: size, height: size }, DEFAULT_TEXTURE_ENCODE_SETTINGS);
      self.onmessage({ data: { type: "encode", id: usage, rgba: rgba.buffer, width: size, height: size, settings } });
      const file = new module.KTX2File(new Uint8Array(replies.at(-1)!.ktx2!));
      expect(file.startTranscoding()).toBeTruthy();
      const RGBA32 = 13;
      return Array.from({ length: file.getLevels() - 1 }, (_, below) => {
        const texels = new Uint8Array(file.getImageTranscodedSizeInBytes(below + 1, 0, 0, RGBA32));
        expect(file.transcodeImage(texels, below + 1, 0, 0, RGBA32, 0, -1, -1)).toBeTruthy();
        const red = texels.filter((_, at) => at % 4 === 0);
        return Math.round(red.reduce((sum, value) => sum + value, 0) / red.length);
      });
    };
    for (const usage of ["albedo", "emissive", "particle"]) for (const level of levels(usage)) expect(Math.abs(level - 188), usage).toBeLessThanOrEqual(1);
    for (const usage of ["normal", "orm"]) for (const level of levels(usage)) expect(Math.abs(level - 128), usage).toBeLessThanOrEqual(1);
  }, 60_000);

  it("gives the same KTX2 for the same pixels with the real encoder, and gives an undecodable source back", async () => {
    const { self, replies } = await realWorker();

    // Numbers that do not compress away, as the encoder's input.
    const rgba = new Uint8Array(64 * 64 * 4);
    let state = 1;
    for (let index = 0; index < rgba.length; index++) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      rgba[index] = state >>> 24;
    }
    const settings = { format: "uastc", quality: 2, maxDimension: 2048, generateMipmaps: true };
    self.onmessage({ data: { type: "encode", id: 1, rgba: rgba.buffer, width: 64, height: 64, settings } });
    const encoded = replies.at(-1)!;
    expect(encoded).toMatchObject({ type: "encoded", id: 1, pixels: 64 * 64 });
    expect(createHash("sha256").update(new Uint8Array(encoded.ktx2!)).digest("hex")).toBe("f145a9f2388da1a042d48c4b1b137b3a6e630fa36d5f8772b58a3669149f3ded");
    // The worker's copy of the pixels is freed before the encode, not after.
    expect(rgba.byteLength).toBe(0);

    self.onmessage({ data: { type: "encode", id: 2, source: new Uint8Array([4, 5]).buffer, settings } });
    await vi.waitFor(() => expect(replies.at(-1)).toMatchObject({ type: "decode_unavailable", id: 2 }));
    expect(new Uint8Array(replies.at(-1)!.source!)).toEqual(new Uint8Array([4, 5]));
  }, 60_000);
});
