import { afterEach, describe, expect, it, vi } from "vitest";
import { Constants } from "@babylonjs/core/Engines/constants";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import {
  bindResourceCacheToHandle,
  describeEngineTexture,
  acquireMaterialTexture,
  acquireTextureVariant,
  ALBEDO_2D_TEXTURE_SAMPLING,
  PIXEL_ART_TEXTURE_SAMPLING,
  ResourceCache,
  resourceCacheForEngine,
  releaseResourceCacheForEngine,
  TEXTURE_HANDOVER_CLAIM_MS,
  assetTextureSampling,
  materialTextureSampling,
  MATERIAL_TEXTURE_SAMPLING,
} from "./resource-cache";
import { setPixelArtTextures, setTextureSamplers } from "./nearest-textures";
import { isDisposedGpuTexture } from "./gpu-resource-live";
import { accountedEntry, setTestTextureBudget } from "./test-support/resource-cache-budget";
import { completeRawUploads } from "./test-support/null-engine-uploads";
import { packRawRgbaTexture } from "@haptic/assets";
import { CreatePlane } from "@babylonjs/core/Meshes/Builders/planeBuilder";
import { applyAlbedoTexture, installTextureBytes } from "./mesh-assets";
import { encodeRgbaPng } from "./png-encode";
import { ktx2HeaderBytes, takeColorUploads } from "./texture-test-fixtures";
import { pickAtCanvas } from "./picking";
import { Scene } from "@babylonjs/core/scene";

// NullEngine reports a configurable synthetic upload size and has no cube IO.
// Keep native wrappers/refcounts while admitting small valid upload stand-ins.
function textureEngine() {
  const engine = new NullEngine({ renderWidth: 64, renderHeight: 64, textureSize: 16,
    deterministicLockstep: false, lockstepMaxSteps: 4 });
  vi.spyOn(engine, "createCubeTexture").mockImplementation((url, _scene, _files, noMipmap) => {
    const internal = engine.createTexture(url, noMipmap ?? false, false, null);
    internal.isCube = true;
    return internal;
  });
  return engine;
}
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("a Material's sampling of a Texture with settings of its own", () => {
  // Babylon's: 0 clamps, 1 repeats, 2 mirrors; 1 is nearest, 2 linear without mip levels, 6 nearest that blends levels.
  it.each([
    ["a wrap on each side", { wrapU: "clamp", wrapV: "mirror" }, { wrapU: 0, wrapV: 2 }, { wrapU: 0, wrapV: 2, samplingMode: 1, noMipmap: true }],
    ["no mip levels", { mipmaps: "off" }, { samplingMode: 2, noMipmap: true }, { samplingMode: 1, noMipmap: true }],
    ["mip levels", { mipmaps: "on" }, {}, { samplingMode: 6 }],
    ["smooth texels without mip levels", { mipmaps: "off", smoothFiltering: true }, { samplingMode: 2, noMipmap: true }, { samplingMode: 2, noMipmap: true }],
  ] as const)("takes %s, for a Linear and a Nearest Texture Sample", (_, sampler, linear, nearest) => {
    const engine = new NullEngine();
    try {
      setTextureSamplers(engine, new Map([["bark", sampler]]));
      const taken = (filter?: "nearest") => {
        const { invertY, anisotropicFilteringLevel, ...rest } = assetTextureSampling(engine, "bark", materialTextureSampling(filter));
        void anisotropicFilteringLevel;
        expect(invertY).toBe(false);
        return rest;
      };
      expect(taken()).toEqual(linear);
      expect(taken("nearest")).toEqual(nearest);
    } finally {
      engine.dispose();
    }
  });

  it("blends its texels with mip levels where a Texture Sample asks for Nearest, and leaves every other Texture's alone", () => {
    const engine = new NullEngine();
    try {
      setTextureSamplers(engine, new Map([["bark", { smoothFiltering: true }]]));
      const nearest = materialTextureSampling("nearest");
      expect(assetTextureSampling(engine, "leaves", nearest)).toEqual({ ...PIXEL_ART_TEXTURE_SAMPLING, ...MATERIAL_TEXTURE_SAMPLING });
      expect(assetTextureSampling(engine, "bark", nearest)).toEqual(MATERIAL_TEXTURE_SAMPLING);
      expect(assetTextureSampling(engine, "bark", { readable: true })).toEqual({ ...MATERIAL_TEXTURE_SAMPLING, readable: true });
    } finally {
      engine.dispose();
    }
  });
});

describe("a texture read as Color", () => {
  it("has an upload of its own whose texels the GPU makes linear, where it blends them", () => {
    const engine = textureEngine(), cache = new ResourceCache();
    takeColorUploads(engine);
    try {
      const take = (guid: string, bytes: Uint8Array, read: Parameters<typeof materialTextureSampling>[0]) => acquireMaterialTexture(cache, guid, engine, bytes, materialTextureSampling(read))!.resource;
      const png = new Uint8Array([1, 2, 3]), raw = packRawRgbaTexture(2, 2, new Uint8Array(16));
      for (const [guid, bytes] of [["png", png], ["raw", raw], ["ktx2", ktx2HeaderBytes(4, 4)]] as const) {
        const color = take(guid, bytes, "linearColor"), data = take(guid, bytes, "linear");
        expect([color.gammaSpace, data.gammaSpace], guid).toEqual([false, true]);
        expect(color.getInternalTexture(), guid).not.toBe(data.getInternalTexture());
        expect(take(guid, bytes, "linearColor"), guid).toBe(color);
        // Hard texels without mip levels are never blended: Color, Data and Sprites share the plain upload.
        const hard = take(guid, bytes, "nearestColor");
        expect([hard.gammaSpace, hard === take(guid, bytes, "nearest")], guid).toEqual([true, true]);
        expect(hard, guid).toBe(cache.acquireTexture(guid, engine, bytes, PIXEL_ART_TEXTURE_SAMPLING).resource);
        // A variant of the picture keeps its colors.
        expect(acquireTextureVariant(color, { anisotropicFilteringLevel: 8 })!.resource.gammaSpace, guid).toBe(false);
      }
      // Hard texels with mip levels blend those.
      setTextureSamplers(engine, new Map([["png", { mipmaps: "on" }]]));
      expect(take("png", png, "nearestColor").gammaSpace).toBe(false);
    } finally {
      cache.dispose();
      engine.dispose();
    }
  });
});

describe("what is not read as Color", () => {
  it("keeps the stored numbers: 2D images, font atlases, pixels to read back, cubes, and a Data sample under every setting of its Texture", () => {
    const engine = textureEngine(), cache = new ResourceCache();
    takeColorUploads(engine);
    const png = new Uint8Array([1, 2, 3]);
    const srgb = (texture: { getInternalTexture(): { _useSRGBBuffer: boolean } | null }) => texture.getInternalTexture()!._useSRGBBuffer;
    try {
      for (const [guid, options] of [
        ["sprite", ALBEDO_2D_TEXTURE_SAMPLING],
        ["msdf", { noMipmap: true, samplingMode: Texture.BILINEAR_SAMPLINGMODE, invertY: true }],
        ["noise", { readable: true, color: true }],
        ["skybox", { isCube: true, color: true }],
      ] as const) expect(srgb(cache.acquireTexture(guid, engine, png, options).resource), guid).toBe(false);
      for (const sampler of [{}, { mipmaps: "on" }, { mipmaps: "off" }, { smoothFiltering: true }] as const) {
        setTextureSamplers(engine, new Map([["mask", sampler]]));
        for (const read of ["linear", "nearest"] as const)
          expect(srgb(acquireMaterialTexture(cache, "mask", engine, png, materialTextureSampling(read))!.resource), `${JSON.stringify(sampler)} ${read}`).toBe(false);
        // The same picture as Color, where its texels blend.
        expect(srgb(acquireMaterialTexture(cache, "mask", engine, png, materialTextureSampling("linearColor"))!.resource), JSON.stringify(sampler)).toBe(true);
      }
    } finally {
      cache.dispose();
      engine.dispose();
    }
  });
});

describe("the mip levels Pixel Art gives a texture with hard texels", () => {
  it("average the light of an image read as Color, also one that had them as data first, and the numbers of data", async () => {
    const engine = textureEngine(), cache = new ResourceCache();
    completeRawUploads(engine);
    // A black and white checker, which the context reads back from any texture; it keeps what each level is given.
    const checker = new Uint8Array([0, 0, 0, 255, 255, 255, 255, 255, 255, 255, 255, 255, 0, 0, 0, 255]);
    const levels: number[] = [];
    (engine as unknown as { _gl: object })._gl = {
      FRAMEBUFFER_COMPLETE: 1, createFramebuffer: () => ({}), deleteFramebuffer() {}, bindFramebuffer() {}, framebufferTexture2D() {}, pixelStorei() {},
      checkFramebufferStatus: () => 1, readPixels: (...args: unknown[]) => { (args[6] as Uint8Array).set(checker); },
      texImage2D: (_target: number, level: number, ...rest: unknown[]) => { if (level === 1) levels.push((rest.at(-1) as Uint8Array)[0]!); },
    };
    const generated = vi.spyOn(engine, "generateMipmaps").mockImplementation(() => {});
    const view = {};
    try {
      const take = async (guid: string, read: Parameters<typeof materialTextureSampling>[0]) => {
        const lease = acquireMaterialTexture(cache, guid, engine, packRawRgbaTexture(2, 2, checker), materialTextureSampling(read))!;
        lease.resource.getInternalTexture()!._hardwareTexture = { underlyingResource: {} } as never;
        await lease.ready;
        await Promise.resolve();
      };
      setPixelArtTextures(engine, view, true);
      await take("mask", "nearest");
      // Opaque data takes the Engine's own levels, which are means of the numbers.
      expect([generated.mock.calls.length, levels]).toEqual([1, []]);
      await take("picture", "nearestColor");
      expect([generated.mock.calls.length, levels]).toEqual([1, [188]]);
      await take("mask", "nearestColor");
      expect([generated.mock.calls.length, levels]).toEqual([1, [188, 188]]);
      await take("mask", "nearestColor");
      await take("mask", "nearest");
      expect(levels).toHaveLength(2);
    } finally {
      setPixelArtTextures(engine, view, false);
      cache.dispose();
      engine.dispose();
    }
  });

  it("come back as they were after a lost context, once the image has: a rebuilt image's are the Engine's means of its numbers", async () => {
    const engine = textureEngine(), cache = new ResourceCache();
    completeRawUploads(engine);
    const checker = new Uint8Array([0, 0, 0, 255, 255, 255, 255, 255, 255, 255, 255, 255, 0, 0, 0, 255]);
    // A cut-out: one texel of four is there, which the mean of its alpha, 64, would clip.
    const leaves = new Uint8Array([40, 160, 60, 255, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    let read: Uint8Array = checker;
    const levels: number[][] = [];
    (engine as unknown as { _gl: object })._gl = {
      FRAMEBUFFER_COMPLETE: 1, createFramebuffer: () => ({}), deleteFramebuffer() {}, bindFramebuffer() {}, framebufferTexture2D() {}, pixelStorei() {},
      checkFramebufferStatus: () => 1, readPixels: (...args: unknown[]) => { (args[6] as Uint8Array).set(read); },
      texImage2D: (_target: number, level: number, ...rest: unknown[]) => { if (level === 1) levels.push([...(rest.at(-1) as Uint8Array)]); },
    };
    vi.spyOn(engine, "generateMipmaps").mockImplementation(() => {});
    const view = {}, other = {};
    try {
      const take = async (guid: string, texels: Uint8Array, how: Parameters<typeof materialTextureSampling>[0]) => {
        const lease = acquireMaterialTexture(cache, guid, engine, packRawRgbaTexture(2, 2, texels), materialTextureSampling(how))!;
        lease.resource.getInternalTexture()!._hardwareTexture = { underlyingResource: {} } as never;
        read = texels;
        await lease.ready;
        await Promise.resolve();
        return lease.resource.getInternalTexture()!;
      };
      const restore = () => engine.onContextRestoredObservable.notifyObservers(engine);
      const frame = () => engine.onBeginFrameObservable.notifyObservers(engine);
      setPixelArtTextures(engine, view, true);
      const picture = await take("picture", checker, "nearestColor");
      expect(levels.splice(0)).toEqual([[188, 188, 188, 255]]);
      // An image is decoded again first, over as many frames as that takes.
      picture.isReady = false;
      restore();
      frame();
      frame();
      expect(levels).toEqual([]);
      picture.isReady = true;
      frame();
      expect(levels.splice(0)).toEqual([[188, 188, 188, 255]]);
      frame();
      expect(levels).toEqual([]);

      // Raw texels are back at once, and a loss while no view draws Pixel Art is made good when one does again.
      setPixelArtTextures(engine, view, false);
      restore();
      expect(levels).toEqual([]);
      setPixelArtTextures(engine, other, true);
      expect(levels.splice(0)).toEqual([[188, 188, 188, 255]]);
      const cut = await take("leaves", leaves, "nearest");
      const kept = levels.splice(0);
      expect(kept).toHaveLength(1);
      picture.isReady = false;
      restore();
      expect([cut.isReady, levels.splice(0)]).toEqual([true, kept]);
    } finally {
      setPixelArtTextures(engine, other, false);
      cache.dispose();
      engine.dispose();
    }
  });
});

describe("bounded texture preparation ownership", () => {
  it("cancels a stalled upload only after its final independent owner releases it", async () => {
    const engine = textureEngine();
    const cache = new ResourceCache();
    const first = bindResourceCacheToHandle(cache);
    const second = bindResourceCacheToHandle(cache);
    const live = cache.acquireTexture("live", engine, new Uint8Array([1, 2, 3]));
    await live.ready;
    const baseline = cache.resourceStats();
    const nativeBaseline = engine.getLoadedTexturesCache().filter((texture) => texture._references > 0).length;
    const createTexture = engine.createTexture.bind(engine);
    const create = vi.spyOn(engine, "createTexture").mockImplementation((...args) => {
      args[5] = null;
      const internal = createTexture(...args);
      internal.isReady = false;
      return internal;
    });
    try {
      const bytes = new Uint8Array([4, 5, 6]);
      const a = first.cache.acquireTexture("pending", engine, bytes);
      const b = second.cache.acquireTexture("pending", engine, bytes);
      expect(a.resource).toBe(b.resource);
      first.dispose();
      expect(isDisposedGpuTexture(b.resource)).toBe(false);
      expect(cache.resourceStats()).toMatchObject({ leases: 2, pending: 1 });
      second.dispose();
      await expect(a.ready).rejects.toThrow("final owner");
      await expect(b.ready).rejects.toThrow("final owner");
      expect(isDisposedGpuTexture(b.resource)).toBe(true);
      expect(cache.resourceStats()).toEqual(baseline);
      // NullEngine keeps released cache slots; live native references must return to baseline.
      expect(engine.getLoadedTexturesCache().filter((texture) => texture._references > 0)).toHaveLength(nativeBaseline);
      expect(live.resource.isReady()).toBe(true);
      b.resource.onLoadObservable.notifyObservers(b.resource as never);
      await Promise.resolve();
      expect(cache.resourceStats()).toEqual(baseline);
    } finally { create.mockRestore(); first.dispose(); second.dispose(); live.release(); cache.dispose(); engine.dispose(); }
  });

  it.each(["upload", "header"])("bounds a stalled %s preparation without retiring another live texture", async (phase) => {
    const engine = textureEngine();
    const cache = new ResourceCache();
    const live = cache.acquireTexture("live", engine, new Uint8Array([1, 2, 3]));
    await live.ready;
    const baseline = cache.resourceStats();
    const bytes = cache.accountedBytes();
    const nativeBaseline = engine.getLoadedTexturesCache().filter((texture) => texture._references > 0).length;
    const source = new Blob([new Uint8Array([4, 5, 6])]);
    const header = source.slice(0, 64 * 1024);
    let finish!: (value: ArrayBuffer) => void;
    const measurement = new Promise<ArrayBuffer>((resolve) => { finish = resolve; });
    const slice = vi.spyOn(source, "slice").mockReturnValue(header);
    const read = vi.spyOn(header, "arrayBuffer").mockReturnValue(measurement);
    const createTexture = engine.createTexture.bind(engine);
    const create = vi.spyOn(engine, "createTexture").mockImplementation((...args) => {
      if (phase === "upload") args[5] = null;
      const internal = createTexture(...args);
      if (phase === "upload") internal.isReady = false;
      return internal;
    });
    vi.useFakeTimers();
    try {
      const pending = cache.acquireTexture("pending", engine, phase === "header" ? source : new Uint8Array([4, 5, 6]));
      expect(pending.resource.isReady()).toBe(phase === "header");
      expect(cache.resourceStats().pending).toBe(1);
      await vi.advanceTimersByTimeAsync(30_000);
      await expect(pending.ready).rejects.toThrow("readiness deadline");
      expect(isDisposedGpuTexture(pending.resource)).toBe(true);
      expect(cache.resourceStats().pending).toBe(0);
      expect(cache.accountedBytes()).toBe(bytes);
      expect(live.resource.isReady()).toBe(true);
      pending.release();
      cache.flushUnreferenced();
      expect(cache.resourceStats()).toEqual(baseline);
      // NullEngine keeps released cache slots; live native references must return to baseline.
      expect(engine.getLoadedTexturesCache().filter((texture) => texture._references > 0)).toHaveLength(nativeBaseline);
      finish(new ArrayBuffer(0));
      pending.resource.onLoadObservable.notifyObservers(pending.resource as never);
      await vi.advanceTimersByTimeAsync(0);
      expect(cache.resourceStats()).toEqual(baseline);
      expect(cache.accountedBytes()).toBe(bytes);
    } finally {
      finish(new ArrayBuffer(0));
      create.mockRestore(); read.mockRestore(); slice.mockRestore(); live.release(); cache.dispose(); engine.dispose(); vi.useRealTimers();
    }
  });

  it("settles native-ready header work when a leased wrapper is disposed", async () => {
    const engine = textureEngine();
    const cache = new ResourceCache();
    const source = new Blob([new Uint8Array([4, 5, 6])]);
    const header = source.slice(0, 64 * 1024);
    let finish!: (value: ArrayBuffer) => void;
    const measurement = new Promise<ArrayBuffer>((resolve) => { finish = resolve; });
    const slice = vi.spyOn(source, "slice").mockReturnValue(header);
    const read = vi.spyOn(header, "arrayBuffer").mockReturnValue(measurement);
    try {
      const pending = cache.acquireTexture("pending", engine, source);
      expect(pending.resource.isReady()).toBe(true);
      pending.resource.dispose();
      await expect(pending.ready).rejects.toThrow("retired during preparation");
      expect(cache.resourceStats()).toEqual({ generations: 1, wrappers: 0, leases: 1, pending: 0 });
      finish(new ArrayBuffer(0));
      const rebuilt = cache.acquireTexture("pending", engine, source);
      await rebuilt.ready;
      pending.release();
      expect(rebuilt.resource).not.toBe(pending.resource);
      expect(rebuilt.resource.isReady()).toBe(true);
      expect(cache.resourceStats()).toEqual({ generations: 1, wrappers: 1, leases: 1, pending: 0 });
      rebuilt.release();
      cache.flushUnreferenced();
      expect(cache.resourceStats()).toEqual({ generations: 0, wrappers: 0, leases: 0, pending: 0 });
    } finally { finish(new ArrayBuffer(0)); read.mockRestore(); slice.mockRestore(); cache.dispose(); engine.dispose(); }
  });
});

describe("resource cache getTexture", () => {
  it("keeps exact source URL generations leased independently of GPU wrappers", () => {
    const cache = new ResourceCache();
    const owner = bindResourceCacheToHandle(cache);
    const old = owner.cache.acquireBlobUrl("same-guid", new Uint8Array([1, 2, 3]));
    const next = owner.cache.acquireBlobUrl("same-guid", new Uint8Array([1, 2, 4]));
    expect(old.key).not.toBe(next.key);
    cache.flushUnreferenced();
    expect(cache.resourceStats()).toMatchObject({ generations: 2, leases: 2 });
    expect(old.resource).toBeTruthy();
    next.release(); next.release();
    cache.flushUnreferenced();
    expect(cache.resourceStats()).toMatchObject({ generations: 1, leases: 1 });
    owner.dispose();
    expect(cache.resourceStats()).toEqual({ generations: 0, leases: 0, wrappers: 0, pending: 0 });
  });
  it("honors the largest live view budget regardless of update order", () => {
    const cache = new ResourceCache();
    const high = {};
    const low = {};
    cache.setClientBudget(high, 1000);
    cache.setClientBudget(low, 100);
    accountedEntry(cache, "resident", 500).release();
    cache.setClientBudget(low, 200);
    expect(cache.accountedBytes()).toBe(500);
    cache.setClientBudget(high, null);
    expect(cache.accountedBytes()).toBe(0);
    cache.dispose();
  });
  it("never lets a budget hold unreferenced textures past the device class's ceiling", () => {
    // A phone or tablet's ceiling (768 MiB) bounds a quality level's or a view's larger budget.
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)", maxTouchPoints: 5 });
    const cache = new ResourceCache();
    const view = {};
    const mib = 1024 * 1024;
    accountedEntry(cache, "held", 500 * mib);
    accountedEntry(cache, "released", 500 * mib).release();
    cache.setClientBudget(view, 2000 * mib);
    expect(cache.accountedBytes()).toBe(500 * mib);
    cache.dispose();
  });
  it("keeps concurrent texture representations alive until their own views release them", () => {
    const engine = textureEngine();
    const cache = new ResourceCache();
    const sceneView = bindResourceCacheToHandle(cache);
    const materialView = bindResourceCacheToHandle(cache);
    const original = new Uint8Array([1, 2, 3]);
    const reduced = new Uint8Array([1, 2, 4]);
    const firstLease = sceneView.cache.acquireTexture("shared", engine, reduced);
    const first = firstLease.resource;
    const secondLease = materialView.cache.acquireTexture("shared", engine, original);
    const second = secondLease.resource;
    const disposeFirst = vi.spyOn(first, "dispose");
    const disposeSecond = vi.spyOn(second, "dispose");
    const readLease = cache.acquireTexture("shared", engine, reduced);
    expect(readLease.resource).toBe(first);
    readLease.release();
    materialView.dispose();
    expect(disposeSecond).toHaveBeenCalledOnce();
    expect(disposeFirst).not.toHaveBeenCalled();
    const rereadLease = cache.acquireTexture("shared", engine, reduced);
    expect(rereadLease.resource).toBe(first);
    rereadLease.release();
    sceneView.dispose();
    expect(disposeFirst).toHaveBeenCalledOnce();
    cache.dispose();
    engine.dispose();
  });
  it("reuses one Texture for the same guid + sampling key", () => {
    const engine = textureEngine();
    const cache = new ResourceCache();
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const aLease = cache.acquireTexture("tex", engine, bytes, {
      samplingMode: Texture.TRILINEAR_SAMPLINGMODE,
    });
    const a = aLease.resource;
    const bLease = cache.acquireTexture("tex", engine, bytes, {
      samplingMode: Texture.TRILINEAR_SAMPLINGMODE,
    });
    const b = bLease.resource;
    expect(a).toBe(b);
    aLease.release();
    bLease.release();
    cache.flushUnreferenced();
    expect(cache.accountedBytes()).toBe(0);
    cache.dispose();
    engine.dispose();
  });

  it("rebuilds a material texture after the cached instance was disposed", () => {
    const engine = textureEngine();
    const cache = new ResourceCache();
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const firstLease = acquireMaterialTexture(cache, "tex", engine, bytes);
    const first = firstLease?.resource ?? null;
    expect(first).not.toBeNull();
    first!.dispose();
    const secondLease = acquireMaterialTexture(cache, "tex", engine, bytes);
    const second = secondLease?.resource ?? null;
    expect(second).not.toBeNull();
    expect(second).not.toBe(first);
    expect(second!.getInternalTexture()).not.toBeNull();
    cache.dispose();
    engine.dispose();
  });

  it("returns a distinct no-mip wrapper without disposing the mipped Texture", () => {
    const engine = textureEngine();
    const cache = new ResourceCache();
    const bytes = new Uint8Array([9, 9, 9]);
    const aLease = cache.acquireTexture("tex", engine, bytes, { noMipmap: false });
    const a = aLease.resource;
    const bLease = cache.acquireTexture("tex", engine, bytes, { noMipmap: true });
    const b = bLease.resource;
    expect(b).not.toBe(a);
    expect(isDisposedGpuTexture(a)).toBe(false);
    expect(a.getInternalTexture()).not.toBeNull();
    expect((b as Texture).getInternalTexture()).not.toBeNull();
    const nomipUrl = (b as Texture).url ?? "";
    expect(nomipUrl.startsWith("blob:")).toBe(true);
    expect(nomipUrl).not.toContain("#nomip");
    expect(nomipUrl).not.toContain("#ninv");
    expect(nomipUrl).not.toBe((a as Texture).url);
    const againLease = cache.acquireTexture("tex", engine, bytes, { noMipmap: true });
    const again = againLease.resource;
    expect(again).toBe(b);
    cache.dispose();
    engine.dispose();
  });

  it("revokes extra object URLs when the cache entry is disposed", () => {
    const revoked: string[] = [];
    const original = URL.revokeObjectURL.bind(URL);
    const spy = vi.spyOn(URL, "revokeObjectURL").mockImplementation((url) => {
      revoked.push(String(url));
      original(url);
    });
    const engine = textureEngine();
    const cache = new ResourceCache();
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const aLease = cache.acquireTexture("tex", engine, bytes);
    const a = aLease.resource;
    const bLease = cache.acquireTexture("tex", engine, bytes, {
      noMipmap: true,
    });
    const b = bLease.resource as Texture;
    const extra = (b.url ?? "").split("#")[0] ?? "";
    expect(extra.startsWith("blob:")).toBe(true);
    expect(extra).not.toBe(((a as Texture).url ?? "").split("#")[0]);
    cache.dispose();
    expect(revoked).toContain(extra);
    spy.mockRestore();
    engine.dispose();
  });

  it("revokes extra object URLs when flushUnreferenced evicts", () => {
    const revoked: string[] = [];
    const original = URL.revokeObjectURL.bind(URL);
    const spy = vi.spyOn(URL, "revokeObjectURL").mockImplementation((url) => {
      revoked.push(String(url));
      original(url);
    });
    const engine = textureEngine();
    const cache = new ResourceCache();
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const aLease = cache.acquireTexture("tex", engine, bytes);
    const a = aLease.resource;
    const bLease = cache.acquireTexture("tex", engine, bytes, {
      noMipmap: true,
    });
    const b = bLease.resource as Texture;
    const extra = (b.url ?? "").split("#")[0] ?? "";
    aLease.release();
    bLease.release();
    cache.flushUnreferenced();
    expect(revoked).toContain(extra);
    expect(revoked).toContain(((a as Texture).url ?? "").split("#")[0]);
    spy.mockRestore();
    engine.dispose();
  });

  it("keeps glTF invertY false on a distinct wrapper from sprite albedo", () => {
    const engine = textureEngine();
    const cache = new ResourceCache();
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const spriteLease = cache.acquireTexture("shared", engine, bytes, {
      noMipmap: true,
      samplingMode: Texture.NEAREST_SAMPLINGMODE,
    });
    const sprite = spriteLease.resource;
    const materialLease = acquireMaterialTexture(cache, "shared", engine, bytes);
    const material = materialLease?.resource ?? null;
    expect(sprite).toBeInstanceOf(Texture);
    expect((sprite as Texture).invertY).toBe(true);
    const spriteUrl = (sprite as Texture).url ?? "";
    expect(spriteUrl.startsWith("blob:")).toBe(true);
    expect(spriteUrl).not.toContain("#nomip");
    expect(spriteUrl).not.toContain("#ninv");
    expect(material).not.toBeNull();
    expect(material).not.toBe(sprite);
    expect(material!.invertY).toBe(false);
    expect(material!.url ?? "").not.toContain("#ninv");
    expect(material!.url ?? "").not.toContain("#nomip");
    expect(isDisposedGpuTexture(sprite)).toBe(false);
    cache.dispose();
    engine.dispose();
  });

  it.each(["bytes", "blob"] as const)("uses explicit KTX2 loader hints with an intact %s source URL", (source) => {
    const ktx2 = new Uint8Array([
      0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a,
      1, 2, 3, 4,
    ]);
    const engine = textureEngine();
    const cache = new ResourceCache();
    const textureLease = cache.acquireTexture("tex", engine, source === "blob" ? new Blob([ktx2], { type: "image/ktx2" }) : ktx2);
    const texture = textureLease.resource;
    const loaderHints = texture as unknown as {
      mimeType?: string;
      _mimeType?: string;
      _forcedExtension?: string;
    };
    expect(loaderHints.mimeType ?? loaderHints._mimeType).toBe("image/ktx2");
    expect(loaderHints._forcedExtension).toBe(".ktx2");
    expect(texture.name || texture.url).not.toContain("#");
    cache.dispose();
    engine.dispose();
  });

  it("decodes a 2D KTX2 from its own buffer with no Blob copy, and loads images and blob URL leases from one", () => {
    const engine = textureEngine();
    const cache = new ResourceCache();
    const objectUrls = vi.spyOn(URL, "createObjectURL");
    const create = vi.spyOn(engine, "createTexture");
    const ktx2 = ktx2HeaderBytes(4, 4);
    const lease = cache.acquireTexture("ktx2", engine, ktx2);
    // Babylon decodes the copy of its bytes it is given and never fetches the URL, which only names the upload.
    const [url, , , , , , , buffer] = create.mock.calls.at(-1)!;
    expect(buffer).toEqual(ktx2);
    expect(buffer).not.toBe(ktx2);
    expect(url).not.toMatch(/^blob:/);
    expect(objectUrls).not.toHaveBeenCalled();
    // Another upload of the same bytes has a name of its own, so the two never share a native texture.
    const nearest = cache.acquireTexture("ktx2", engine, ktx2, { noMipmap: true, samplingMode: Texture.NEAREST_SAMPLINGMODE });
    expect(create.mock.calls.at(-1)![0]).not.toBe(url);
    expect(nearest.resource.getInternalTexture()).not.toBe(lease.resource.getInternalTexture());
    expect(objectUrls).not.toHaveBeenCalled();
    // A lease of the bytes' URL (a skybox face) is fetched: it mints the Blob and its object URL then.
    const face = cache.acquireBlobUrl("ktx2", ktx2);
    expect(objectUrls).toHaveBeenCalledTimes(1);
    expect(face.resource).toBe(objectUrls.mock.results[0]!.value);
    // An image loads from its object URL; Babylon's image path never reads a buffer, so none is copied for it.
    cache.acquireTexture("png", engine, encodeRgbaPng(1, 1, new Uint8Array([0, 200, 0, 255])));
    const [imageUrl, , , , , , , imageBuffer] = create.mock.calls.at(-1)!;
    expect(objectUrls).toHaveBeenCalledTimes(2);
    expect(imageUrl).toBe(objectUrls.mock.results[1]!.value);
    expect(imageBuffer).toBeFalsy();
    cache.dispose();
    engine.dispose();
  });

  it("uploads installed raw RGBA pixels as pixels, for a mesh albedo and a Material, and holds no object URL", () => {
    const createObjectURL = vi.spyOn(URL, "createObjectURL");
    const engine = textureEngine();
    const scene = new Scene(engine);
    const cache = new ResourceCache();
    const uploads: string[] = [];
    const createRaw = engine.createRawTexture.bind(engine);
    vi.spyOn(engine, "createRawTexture").mockImplementation((...args) => {
      uploads.push(`${args[1]}x${args[2]}:${args[0]!.byteLength}:${(args[0] as Uint8Array)[0]}`);
      return createRaw(...args);
    });
    const images = vi.spyOn(engine, "createTexture");
    // Past the 64 KiB an installed source keeps as its header.
    const installed = installTextureBytes(new Map([["tex", packRawRgbaTexture(256, 128, new Uint8Array(256 * 128 * 4).fill(180))]]))!;
    applyAlbedoTexture(CreatePlane("sprite", { size: 1 }, scene), scene, "tex", { textureBytes: installed, resourceCache: cache });
    const material = acquireMaterialTexture(cache, "tex", engine, installed.get("tex")!)!;
    expect(uploads).toEqual(["256x128:131072:180", "256x128:131072:180"]);
    expect(images).not.toHaveBeenCalled();
    expect(createObjectURL).not.toHaveBeenCalled();
    material.release();
    scene.dispose();
    cache.flushUnreferenced();
    expect(cache.accountedBytes()).toBe(0);
    engine.dispose();
  });

  it("loads a no-mip KTX2 wrapper from a distinct unmodified URL", () => {
    const ktx2 = new Uint8Array([
      0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a,
      1, 2, 3, 4,
    ]);
    const engine = textureEngine();
    const cache = new ResourceCache();
    const mippedLease = cache.acquireTexture("tex", engine, ktx2);
    const mipped = mippedLease.resource;
    const pixelArtLease = cache.acquireTexture("tex", engine, ktx2, {
      noMipmap: true,
      samplingMode: Texture.NEAREST_SAMPLINGMODE,
    });
    const pixelArt = pixelArtLease.resource as Texture;
    expect(pixelArt).not.toBe(mipped);
    const pixelArtUrl = pixelArt.url ?? "";
    expect(pixelArtUrl).not.toContain("#");
    expect(pixelArtUrl).not.toContain("#nomip");
    expect(pixelArtUrl.split("#")[0]).not.toBe((mipped.url ?? "").split("#")[0]);
    expect(isDisposedGpuTexture(mipped)).toBe(false);
    cache.dispose();
    engine.dispose();
  });

  it("builds a cube texture when isCube is set", () => {
    const engine = textureEngine();
    const cache = new ResourceCache();
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const cubeLease = cache.acquireTexture("env", engine, bytes, { isCube: true });
    const cube = cubeLease.resource;
    expect(cube.isCube).toBe(true);
    cache.dispose();
    engine.dispose();
  });

  it("builds a six-face cube in px py pz nx ny nz order", () => {
    const engine = textureEngine();
    const scene = new Scene(engine);
    const cache = new ResourceCache();
    const files = [
      "blob:px",
      "blob:py",
      "blob:pz",
      "blob:nx",
      "blob:ny",
      "blob:nz",
    ];
    const cubeLease = cache.acquireCubeTextureFromImages("sky-faces", scene, files);
    const cube = cubeLease.resource;
    expect(cube.isCube).toBe(true);
    expect(cube._files).toEqual(files);
    const againLease = cache.acquireCubeTextureFromImages("sky-faces", scene, files);
    const again = againLease.resource;
    expect(again).toBe(cube);
    const nearestLease = cache.acquireCubeTextureFromImages(
      "sky-faces",
      scene,
      files,
      true,
    );
    const nearest = nearestLease.resource;
    expect(nearest).not.toBe(cube);
    expect(isDisposedGpuTexture(cube)).toBe(false);
    cache.dispose();
    scene.dispose();
    engine.dispose();
  });

  it("rejects an over-budget cube successor and releases only its provisional upload", () => {
    const engine = textureEngine(); const scene = new Scene(engine);
    const cache = new ResourceCache();
    setTestTextureBudget(cache, 40_000);
    const working = cache.acquireCubeTextureFromImages("working", scene, ["px", "py", "pz", "nx", "ny", "nz"]);
    const bytes = cache.accountedBytes();
    expect(bytes).toBeGreaterThan(0);
    expect(() => cache.acquireCubeTextureFromImages("next", scene, ["other-px", "py", "pz", "nx", "ny", "nz"])).toThrow(/budget/);
    expect(working.resource.isReady()).toBe(true);
    expect(cache.accountedBytes()).toBe(bytes);
    expect(cache.resourceStats()).toEqual({ generations: 1, wrappers: 1, leases: 1, pending: 0 });
    working.release(); cache.dispose(); scene.dispose(); engine.dispose();
  });

  it("rejects a delayed cube upload before its lease becomes publishable", async () => {
    const engine = textureEngine(); const scene = new Scene(engine);
    const cache = new ResourceCache();
    setTestTextureBudget(cache, 40_000);
    const working = cache.acquireCubeTextureFromImages("working", scene, ["px", "py", "pz", "nx", "ny", "nz"]);
    await working.ready;
    vi.mocked(engine.createCubeTexture).mockImplementationOnce((url) => {
      const internal = engine.createTexture(url, false, false, null);
      internal.isCube = true; internal.isReady = false;
      return internal;
    });
    const next = cache.acquireCubeTextureFromImages("next", scene, ["other-px", "py", "pz", "nx", "ny", "nz"]);
    next.resource.getInternalTexture()!.isReady = true;
    next.resource.onLoadObservable.notifyObservers(next.resource);
    await expect(next.ready).rejects.toThrow(/budget/);
    expect(next.resource.getInternalTexture()).toBeNull();
    expect(working.resource.isReady()).toBe(true);
    next.release(); cache.flushUnreferenced();
    expect(cache.resourceStats()).toEqual({ generations: 1, wrappers: 1, leases: 1, pending: 0 });
    working.release(); cache.dispose(); scene.dispose(); engine.dispose();
  });

  // Babylon's six-face loader uploads when the last face decodes, without checking that
  // the texture was disposed meanwhile: that upload then binds no native texture.
  function pendingCubeFaces(engine: NullEngine) {
    const uploads: boolean[] = [];
    const faces: { uploads: boolean[]; finish(): void; fail(message: string): void } = {
      uploads, finish: () => {}, fail: () => {},
    };
    vi.mocked(engine.createCubeTexture).mockImplementationOnce((url, _scene, _files, noMipmap, onLoad, onError) => {
      const internal = engine.createTexture(url, noMipmap ?? false, false, null);
      internal.isCube = true; internal.isReady = false;
      faces.finish = () => {
        uploads.push(internal._references > 0);
        internal.isReady = true;
        internal.onLoadedObservable.notifyObservers(internal);
        onLoad?.();
      };
      faces.fail = (message) => { internal.dispose(); onError?.(message); };
      return internal;
    });
    return faces;
  }

  it("keeps the native texture of a cube released before its faces load until they upload", () => {
    const engine = textureEngine(); const scene = new Scene(engine);
    const cache = new ResourceCache();
    const faces = pendingCubeFaces(engine);
    const lease = cache.acquireCubeTextureFromImages("sky", scene, ["px", "py", "pz", "nx", "ny", "nz"]);
    const cube = lease.resource;
    const native = cube.getInternalTexture()!;
    lease.release();
    expect(isDisposedGpuTexture(cube)).toBe(true);
    expect(cache.resourceStats()).toEqual({ generations: 0, wrappers: 0, leases: 0, pending: 0 });
    faces.finish();
    expect(faces.uploads).toEqual([true]);
    expect(native._references).toBe(0);
    cache.dispose(); scene.dispose(); engine.dispose();
  });

  it("releases the native texture of a released cube whose faces fail to load", () => {
    const engine = textureEngine(); const scene = new Scene(engine);
    const cache = new ResourceCache();
    const faces = pendingCubeFaces(engine);
    const lease = cache.acquireCubeTextureFromImages("sky", scene, ["px", "py", "pz", "nx", "ny", "nz"]);
    const native = lease.resource.getInternalTexture()!;
    lease.release();
    faces.fail("controlled face failure");
    expect(native._references).toBe(0);
    cache.dispose(); scene.dispose(); engine.dispose();
  });

  it("stops holding the native texture of a released cube whose faces never settle", () => {
    vi.useFakeTimers();
    try {
      const engine = textureEngine(); const scene = new Scene(engine);
      const cache = new ResourceCache();
      pendingCubeFaces(engine);
      const lease = cache.acquireCubeTextureFromImages("sky", scene, ["px", "py", "pz", "nx", "ny", "nz"]);
      const native = lease.resource.getInternalTexture()!;
      lease.release();
      expect(native._references).toBe(1);
      vi.advanceTimersByTime(30_000);
      expect(native._references).toBe(0);
      cache.dispose(); scene.dispose(); engine.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a released pending cube's native texture alive for a lease acquired before its faces load", async () => {
    const engine = textureEngine(); const scene = new Scene(engine);
    const cache = new ResourceCache();
    const faces = pendingCubeFaces(engine);
    const files = ["px", "py", "pz", "nx", "ny", "nz"];
    const first = cache.acquireCubeTextureFromImages("sky", scene, files);
    const native = first.resource.getInternalTexture()!;
    first.release();
    const second = cache.acquireCubeTextureFromImages("sky", scene, files);
    expect(second.resource.getInternalTexture()).toBe(native);
    faces.finish();
    await second.ready;
    expect(faces.uploads).toEqual([true]);
    expect(native._references).toBe(1);
    second.release(); cache.dispose(); scene.dispose(); engine.dispose();
  });

  it("keeps a six-face cube off the scene so Play scene dispose cannot leak it", () => {
    const engine = textureEngine();
    const scene = new Scene(engine);
    const cache = new ResourceCache();
    const files = [
      "blob:px",
      "blob:py",
      "blob:pz",
      "blob:nx",
      "blob:ny",
      "blob:nz",
    ];
    const cubeLease = cache.acquireCubeTextureFromImages("sky-faces", scene, files);
    const cube = cubeLease.resource;
    expect(scene.textures.includes(cube)).toBe(false);
    expect(cube.getInternalTexture()).not.toBeNull();
    scene.dispose();
    expect(cube.getInternalTexture()).not.toBeNull();
    cache.dispose();
    expect(cube.getInternalTexture()).toBeNull();
    engine.dispose();
  });

  it("keeps a leased cube during unreferenced eviction", () => {
    const engine = textureEngine();
    const scene = new Scene(engine);
    const cache = new ResourceCache();
    const files = [
      "blob:px",
      "blob:py",
      "blob:pz",
      "blob:nx",
      "blob:ny",
      "blob:nz",
    ];
    const cubeLease = cache.acquireCubeTextureFromImages("engine-default-skybox", scene, files);
    const cube = cubeLease.resource;
    cache.flushUnreferenced();
    expect(isDisposedGpuTexture(cube)).toBe(false);
    expect(cube.getInternalTexture()).not.toBeNull();
    cache.dispose();
    scene.dispose();
    engine.dispose();
  });

  it("does not dispose a cache cube when a Play PBR skybox material is disposed", () => {
    const engine = textureEngine();
    const playScene = new Scene(engine);
    const cache = new ResourceCache();
    const files = [
      "blob:px",
      "blob:py",
      "blob:pz",
      "blob:nx",
      "blob:ny",
      "blob:nz",
    ];
    const cubeLease = cache.acquireCubeTextureFromImages("engine-default-skybox", playScene, files);
    const cube = cubeLease.resource;
    const material = new PBRMaterial("play-skybox", playScene);
    material.reflectionTexture = cube;
    playScene.dispose();
    expect(isDisposedGpuTexture(cube)).toBe(false);
    expect(cube.getInternalTexture()).not.toBeNull();
    cache.dispose();
    engine.dispose();
  });
});

describe("Play texture cache invariant with getTexture", () => {
  it("Play open/close cycle does not grow accounted bytes after flush", () => {
    const engine = textureEngine();
    const before = engine.getLoadedTexturesCache().filter((texture) => texture._references > 0).length;
    const cache = new ResourceCache();
    const bytes = new Uint8Array(32 * 32 * 4);
    // Editor retain
    const editorLease = cache.acquireTexture("shared", engine, bytes);
    cache.account("shared", Math.ceil(32 * 32 * 4 * (4 / 3)));
    // Play retain (same guid + sampling → same Texture)
    const playLease = cache.acquireTexture("shared", engine, bytes);
    // Play release
    playLease.release();
    // Editor still holds one ref — flush must keep entry
    cache.flushUnreferenced();
    expect(cache.accountedBytes()).toBeGreaterThan(0);
    // Editor release + flush
    editorLease.release();
    cache.flushUnreferenced();
    expect(cache.accountedBytes()).toBe(0);
    expect(engine.getLoadedTexturesCache().length).toBeLessThanOrEqual(before + 1);
    cache.dispose();
    engine.dispose();
  });
});

describe("explicit tap picking", () => {
  it("returns null when nothing is hit", () => {
    const engine = textureEngine();
    const scene = new Scene(engine);
    expect(pickAtCanvas(scene, 0, 0)).toBeNull();
    scene.dispose();
    engine.dispose();
  });

  it("walks parents to resolve tilemap chunk hits to actor-N slotId", () => {
    const engine = textureEngine();
    const scene = new Scene(engine);
    const root = { name: "actor-7", parent: null };
    const chunk = { name: "actor-7:layer:0:0", parent: root };
    vi.spyOn(scene, "pick").mockReturnValue({
      hit: true,
      pickedMesh: chunk,
    } as never);

    const hit = pickAtCanvas(scene, 12, 34);
    expect(hit).toMatchObject({ meshName: "actor-7", slotId: 7 });
    expect(scene.pick).toHaveBeenCalledWith(12, 34, expect.any(Function), false);

    scene.dispose();
    engine.dispose();
  });

  it("returns the mesh name with null slotId when no actor-* ancestor exists", () => {
    const engine = textureEngine();
    const scene = new Scene(engine);
    const mesh = { name: "gizmo-ring", parent: null };
    vi.spyOn(scene, "pick").mockReturnValue({
      hit: true,
      pickedMesh: mesh,
    } as never);

    expect(pickAtCanvas(scene, 1, 2)).toMatchObject({
      meshName: "gizmo-ring",
      slotId: null,
    });

    scene.dispose();
    engine.dispose();
  });
});

describe("resourceCacheForEngine", () => {
  it("returns the same ResourceCache for one Engine and a distinct cache per Engine", () => {
    const engineA = textureEngine();
    const engineB = textureEngine();
    const first = resourceCacheForEngine(engineA);
    const second = resourceCacheForEngine(engineA);
    const other = resourceCacheForEngine(engineB);
    expect(first).toBe(second);
    expect(other).not.toBe(first);
    releaseResourceCacheForEngine(engineA);
    releaseResourceCacheForEngine(engineB);
    engineA.dispose();
    engineB.dispose();
  });

  it("returns a new ResourceCache after releaseResourceCacheForEngine", () => {
    const engine = textureEngine();
    const first = resourceCacheForEngine(engine);
    releaseResourceCacheForEngine(engine);
    const second = resourceCacheForEngine(engine);
    expect(second).not.toBe(first);
    releaseResourceCacheForEngine(engine);
    engine.dispose();
  });
});

describe("bindResourceCacheToHandle", () => {
  it("evicts at the default ceiling again once the last view with a budget detaches", () => {
    const inner = new ResourceCache();
    const bound = bindResourceCacheToHandle(inner);
    bound.cache.setByteCeiling(100);
    accountedEntry(inner, "while-attached", 500).release();
    inner.evictToCeiling();
    expect(inner.accountedBytes()).toBe(0);
    bound.dispose();
    accountedEntry(inner, "after-detach", 500).release();
    inner.evictToCeiling();
    expect(inner.accountedBytes()).toBe(500);
    inner.dispose();
  });

  it("releases this handle's retains then flushes unreferenced GPU wrappers", () => {
    const engine = textureEngine();
    const inner = new ResourceCache();
    const bound = bindResourceCacheToHandle(inner);
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const textureLease = bound.cache.acquireTexture("tex-scene", engine, bytes);
    const texture = textureLease.resource;
    bound.dispose();
    expect(isDisposedGpuTexture(texture)).toBe(true);
    inner.dispose();
    engine.dispose();
  });

  it("keeps a stopped Play's textures uploaded for the next Play, in place of the previous Play's", async () => {
    const engine = textureEngine();
    const inner = new ResourceCache();
    const editor = bindResourceCacheToHandle(inner);
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const other = new Uint8Array([5, 6, 7, 8]);
    // The editor holds the entry through another sampling; Play alone holds its own.
    const editorLease = editor.cache.acquireTexture("albedo", engine, bytes, { noMipmap: true });
    const firstPlay = bindResourceCacheToHandle(inner);
    const playLease = firstPlay.cache.acquireTexture("albedo", engine, bytes);
    const onlyPlay = firstPlay.cache.acquireTexture("play-only", engine, other);
    await Promise.all([playLease.ready, onlyPlay.ready]);
    // Retained first, as a stopping Play view does: its Scene's Materials then release their leases as it is disposed.
    inner.retainForNextPlay(firstPlay.cache.leasedKeys());
    playLease.release();
    firstPlay.dispose();
    // Neither the sampling the editor's lease shares the entry with nor the entry only Play leased was disposed.
    expect(isDisposedGpuTexture(playLease.resource)).toBe(false);
    expect(isDisposedGpuTexture(onlyPlay.resource)).toBe(false);
    inner.flushUnreferenced();
    expect(isDisposedGpuTexture(onlyPlay.resource)).toBe(false);
    // Play's leak check counts neither: the cache holds them for the next Play.
    const held = ResourceCache.heldTextures(inner);
    expect(held.has(onlyPlay.resource.getInternalTexture()!)).toBe(true);
    expect(held.has(playLease.resource.getInternalTexture()!)).toBe(true);
    expect(held.has(editorLease.resource.getInternalTexture()!)).toBe(false);
    // The next Play leases the very uploads, ready at once.
    const secondPlay = bindResourceCacheToHandle(inner);
    const again = secondPlay.cache.acquireTexture("albedo", engine, bytes);
    expect(again.resource).toBe(playLease.resource);
    expect(again.resource.isReady()).toBe(true);
    // A Play that no longer uses "play-only" retains only what it leased: the previous Play's other entry goes.
    inner.retainForNextPlay(secondPlay.cache.leasedKeys());
    secondPlay.dispose();
    expect(isDisposedGpuTexture(onlyPlay.resource)).toBe(true);
    expect(isDisposedGpuTexture(playLease.resource)).toBe(false);
    editorLease.release();
    editor.dispose();
    inner.dispose();
    expect(isDisposedGpuTexture(playLease.resource)).toBe(true);
    engine.dispose();
  });

  it("retains no more of a stopped Play's textures than a quarter of the budget, least recently used first", async () => {
    const engine = textureEngine();
    const inner = new ResourceCache();
    const play = bindResourceCacheToHandle(inner);
    play.cache.setByteCeiling(4000);
    const older = accountedEntry(inner, "older", 600);
    const newer = accountedEntry(inner, "newer", 600);
    const keys = [older.key, newer.key];
    older.release();
    newer.release();
    inner.retainForNextPlay(keys);
    // 1000 bytes may stay: the newer entry does, the older is flushed.
    expect(inner.accountedBytes()).toBe(600);
    play.dispose();
    inner.dispose();
    engine.dispose();
  });

  it("keeps textures still retained by another handle", () => {
    const engine = textureEngine();
    const inner = new ResourceCache();
    const editor = bindResourceCacheToHandle(inner);
    const play = bindResourceCacheToHandle(inner);
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const textureLease = editor.cache.acquireTexture("tex-shared", engine, bytes);
    const texture = textureLease.resource;
    play.cache.acquireTexture("tex-shared", engine, bytes);
    play.dispose();
    expect(isDisposedGpuTexture(texture)).toBe(false);
    editor.dispose();
    expect(isDisposedGpuTexture(texture)).toBe(true);
    inner.dispose();
    engine.dispose();
  });

  it("releases a handle's sampling of a texture that another handle still holds in another sampling", () => {
    const revoked: string[] = [];
    const revoke = URL.revokeObjectURL.bind(URL);
    vi.spyOn(URL, "revokeObjectURL").mockImplementation((url) => { revoked.push(String(url)); revoke(url); });
    const engine = textureEngine();
    const inner = new ResourceCache();
    const editor = bindResourceCacheToHandle(inner);
    const play = bindResourceCacheToHandle(inner);
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const liveNative = () => engine.getLoadedTexturesCache().filter((texture) => texture._references > 0);
    const material = acquireMaterialTexture(editor.cache, "albedo", engine, bytes)!.resource;
    const editorNative = liveNative();
    const editorBytes = inner.accountedBytes();
    // The same asset in another upload (flipped): its own native texture, object URL and accounted bytes.
    const flipped = play.cache.acquireTexture("albedo", engine, bytes).resource as Texture;
    expect(flipped.getInternalTexture()).not.toBe(material.getInternalTexture());
    expect(inner.accountedBytes()).toBeGreaterThan(editorBytes);
    play.dispose();
    expect(isDisposedGpuTexture(flipped)).toBe(true);
    expect(revoked).toEqual([flipped.url]);
    expect(liveNative()).toEqual(editorNative);
    expect(inner.accountedBytes()).toBe(editorBytes);
    expect(isDisposedGpuTexture(material)).toBe(false);
    editor.dispose();
    expect(isDisposedGpuTexture(material)).toBe(true);
    inner.dispose();
    engine.dispose();
  });

  it("flushes a sampling left without leases once another handle leases its texture in another sampling", () => {
    const engine = textureEngine();
    const inner = new ResourceCache();
    const play = bindResourceCacheToHandle(inner);
    const preview = bindResourceCacheToHandle(inner);
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const liveNative = () => engine.getLoadedTexturesCache().filter((texture) => texture._references > 0);
    // Released while nothing else leases the asset, so its unreferenced entry keeps it for reuse.
    const flippedLease = play.cache.acquireTexture("albedo", engine, bytes);
    const flipped = flippedLease.resource;
    const flippedNative = flipped.getInternalTexture();
    const flippedBytes = inner.accountedBytes();
    flippedLease.release();
    // A lease in another sampling keeps the entry from eviction, and with it the idle sampling.
    const material = acquireMaterialTexture(preview.cache, "albedo", engine, bytes)!.resource;
    const bothBytes = inner.accountedBytes();
    expect(bothBytes).toBeGreaterThan(flippedBytes);
    play.dispose();
    expect(isDisposedGpuTexture(flipped)).toBe(true);
    expect(liveNative()).not.toContain(flippedNative);
    expect(inner.accountedBytes()).toBe(bothBytes - flippedBytes);
    expect(isDisposedGpuTexture(material)).toBe(false);
    expect(liveNative()).toContain(material.getInternalTexture());
    preview.dispose();
    inner.dispose();
    engine.dispose();
  });
});

/**
 * Image row (0 = top, as encoded) that NEAREST sampling at `v` reads from a
 * `rows`-row texture. The wrapper's texture matrix is applied as Babylon's
 * shaders do (`textureMatrix * vec4(uv, 1, 0)`). Upload behaviour is Babylon
 * 9.40's, which a NullEngine cannot run: an image or RGBA upload stores rows
 * bottom-first when the InternalTexture's `invertY` is set, while a
 * block-compressed KTX2 upload never flips (it sets no `UNPACK_FLIP_Y_WEBGL`).
 */
function sampledImageRow(texture: Texture, v: number, rows: number, upload: "rgba" | "block-compressed"): number {
  const m = texture.getTextureMatrix().m;
  const sampled = 0.5 * m[1]! + v * m[5]! + m[9]!;
  const stored = Math.min(rows - 1, Math.max(0, Math.floor(sampled * rows)));
  return upload === "rgba" && texture.getInternalTexture()!.invertY ? rows - 1 - stored : stored;
}

describe("KTX2 orientation", () => {
  // Sprite, Tilemap and 2D sites request this (applyAlbedoTexture).
  const PIXEL_ART_SITE = { ...PIXEL_ART_TEXTURE_SAMPLING, hasAlpha: true };
  // Two rows, green over red: the numeric PNG and a KTX2 header of the same size.
  const png = encodeRgbaPng(1, 2, new Uint8Array([0, 200, 0, 255, 200, 0, 0, 255]));
  const ktx2Sources = [
    ["raw bytes", () => ktx2HeaderBytes(1, 2)],
    ["an installed Blob", () => installTextureBytes(new Map([["atlas", ktx2HeaderBytes(1, 2)]]))!.get("atlas")!],
  ] as const;
  // UV v in the lower and the upper half of a quad.
  const lowerAndUpper = [0.25, 0.75];

  it.each(ktx2Sources)("draws a KTX2 from %s at a pixel-art site the same way up as its PNG, whichever format it decodes to", (_source, bytes) => {
    const engine = textureEngine();
    const cache = new ResourceCache();
    const pngTexture = cache.acquireTexture("png", engine, png, PIXEL_ART_SITE).resource as Texture;
    const ktx2Texture = cache.acquireTexture("ktx2", engine, bytes(), PIXEL_ART_SITE).resource as Texture;
    // Pixel-art sites load unflipped, as Material ones: v = 0 is the image's top row, and the KTX2 agrees with its PNG.
    expect(lowerAndUpper.map((v) => sampledImageRow(pngTexture, v, 2, "rgba"))).toEqual([0, 1]);
    for (const upload of ["rgba", "block-compressed"] as const)
      expect(lowerAndUpper.map((v) => sampledImageRow(ktx2Texture, v, 2, upload)), upload).toEqual([0, 1]);
    cache.dispose();
    engine.dispose();
  });

  it.each(ktx2Sources)("leaves a KTX2 from %s and a PNG requested without invertY unflipped", (_source, bytes) => {
    const engine = textureEngine();
    const cache = new ResourceCache();
    const pngTexture = acquireMaterialTexture(cache, "png", engine, png)!.resource;
    const ktx2Texture = acquireMaterialTexture(cache, "ktx2", engine, bytes())!.resource;
    // glTF convention: v = 0 is the top row.
    expect(lowerAndUpper.map((v) => sampledImageRow(pngTexture, v, 2, "rgba"))).toEqual([0, 1]);
    for (const upload of ["rgba", "block-compressed"] as const)
      expect(lowerAndUpper.map((v) => sampledImageRow(ktx2Texture, v, 2, upload)), upload).toEqual([0, 1]);
    cache.dispose();
    engine.dispose();
  });

  it("keeps a pixel-art KTX2 upright on every wrapper that shares its upload", () => {
    const engine = textureEngine();
    vi.spyOn(engine, "getCaps").mockReturnValue({ ...engine.getCaps(), maxAnisotropy: 16 });
    const cache = new ResourceCache();
    const bytes = ktx2HeaderBytes(1, 2);
    const first = cache.acquireTexture("ktx2", engine, bytes, PIXEL_ART_SITE).resource as Texture;
    // A texture-quality anisotropy variant, and a sibling request differing only in alpha.
    const variant = acquireTextureVariant(first, { anisotropicFilteringLevel: 8 })!.resource;
    const sibling = cache.acquireTexture("ktx2", engine, bytes, PIXEL_ART_TEXTURE_SAMPLING).resource as Texture;
    expect(new Set([first, variant, sibling]).size).toBe(3);
    expect(variant.getInternalTexture()).toBe(first.getInternalTexture());
    expect(sibling.getInternalTexture()).toBe(first.getInternalTexture());
    // Each reads as its PNG does at the site: v = 0 the image's top row.
    for (const texture of [first, variant, sibling])
      expect(lowerAndUpper.map((v) => sampledImageRow(texture, v, 2, "block-compressed"))).toEqual([0, 1]);
    cache.dispose();
    engine.dispose();
  });
});

describe("describeEngineTexture", () => {
  it("names a native texture and says which ResourceCache entry uploads it, even once the entry is unreferenced", async () => {
    const engine = textureEngine();
    const cache = resourceCacheForEngine(engine);
    const lease = cache.acquireTexture("asset-a", engine, new Uint8Array([1, 2, 3]));
    await lease.ready;
    const owned = lease.resource.getInternalTexture()!;
    const stray = engine.createRawTexture(new Uint8Array(4), 1, 1, Constants.TEXTUREFORMAT_RGBA, false, false, Texture.NEAREST_SAMPLINGMODE);
    try {
      expect(describeEngineTexture(engine, owned)).toMatchObject({ name: owned.url, references: owned._references, resourceCache: { assetGuid: "asset-a", leases: 1 } });
      expect(describeEngineTexture(engine, stray)).toMatchObject({ references: 1, resourceCache: null });
      lease.release();
      // Released but not evicted: the entry still holds the native texture.
      expect(describeEngineTexture(engine, owned).resourceCache).toEqual({ assetGuid: "asset-a", leases: 0 });
    } finally { releaseResourceCacheForEngine(engine); engine.dispose(); }
  });
});

describe("texture handover to the Engine's next world view", () => {
  const face = (value: number) => encodeRgbaPng(2, 2, new Uint8Array(16).fill(value));

  it("keeps a released view's textures through other owners' flushes until no view claims them in time", () => {
    vi.useFakeTimers();
    const engine = textureEngine();
    const cache = new ResourceCache();
    try {
      const editor = bindResourceCacheToHandle(cache);
      const texture = editor.cache.acquireTexture("albedo", engine, face(1)).resource;
      editor.dispose(editor.cache.leasedKeys());
      // A preview closing meanwhile flushes what nothing holds, not the handover.
      const preview = bindResourceCacheToHandle(cache);
      const other = preview.cache.acquireTexture("preview", engine, face(2)).resource;
      preview.dispose();
      expect(isDisposedGpuTexture(other)).toBe(true);
      expect(isDisposedGpuTexture(texture)).toBe(false);
      vi.advanceTimersByTime(TEXTURE_HANDOVER_CLAIM_MS - 1);
      expect(isDisposedGpuTexture(texture)).toBe(false);
      vi.advanceTimersByTime(1);
      expect(isDisposedGpuTexture(texture)).toBe(true);
      expect(cache.claimHandover([new Map([["albedo", face(1)]])])).toBeNull();
    } finally { cache.dispose(); engine.dispose(); vi.useRealTimers(); }
  });

  it.each([
    ["names every face it was built from", 6, false],
    ["leaves a face out", 5, true],
  ])("keeps a six-face cube only when the next view %s", (_case, named, released) => {
    const engine = textureEngine();
    const cache = new ResourceCache();
    const scene = new Scene(engine);
    try {
      const editor = bindResourceCacheToHandle(cache);
      const faces = [1, 2, 3, 4, 5, 6].map((value) => [`face-${value}`, face(value)] as const);
      const urls = faces.map(([guid, bytes]) => editor.cache.acquireBlobUrl(guid, bytes).resource);
      const cube = editor.cache.acquireCubeTextureFromImages("skybox", scene, urls).resource;
      editor.dispose(editor.cache.leasedKeys());
      cache.claimHandover([new Map(faces.slice(0, named))]);
      expect(isDisposedGpuTexture(cube)).toBe(released);
    } finally { scene.dispose(); cache.dispose(); engine.dispose(); }
  });
});
