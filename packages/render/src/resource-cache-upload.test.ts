import { mockCubeTextureIO } from "./texture-test-fixtures";
import { afterEach, expect, it, vi } from "vitest";
import { Constants } from "@babylonjs/core/Engines/constants";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import type { CubeTexture } from "@babylonjs/core/Materials/Textures/cubeTexture";
import { acquireTextureVariant, ResourceCache } from "./resource-cache";
import { setTestTextureBudget } from "./test-support/resource-cache-budget";

it("cancels a pending upload after its final owner releases it and ignores a late native failure", async () => {
  const { cache, engine } = host();
  let fail: NonNullable<Parameters<typeof engine.createTexture>[6]> | undefined;
  const create = NullEngine.prototype.createTexture.bind(engine);
  vi.spyOn(engine, "createTexture").mockImplementation((...args) => {
    fail = args[6] ?? undefined;
    args[5] = null;
    const internal = create(...args);
    internal.isReady = false;
    return internal;
  });
  const lease = cache.acquireTexture("pending", engine, ktx2());
  const texture = lease.resource;
  lease.release();
  lease.release();
  cache.flushUnreferenced();
  expect(texture.getInternalTexture()).toBeNull();
  expect(cache.resourceStats()).toMatchObject({ leases: 0, pending: 0 });
  fail!("controlled upload failure", undefined);
  await expect(lease.ready).rejects.toThrow("final owner");
  cache.flushUnreferenced();
  expect(texture.getInternalTexture()).toBeNull();
  expect(cache.resourceStats()).toEqual({ generations: 0, wrappers: 0, leases: 0, pending: 0 });
});

it("reclaims provisional URLs and ownership when native texture construction throws", () => {
  const { cache, engine } = host();
  vi.spyOn(engine, "createTexture").mockImplementation(() => { throw new Error("controlled constructor failure"); });
  expect(() => cache.acquireTexture("failed", engine, ktx2())).toThrow("controlled constructor failure");
  expect(cache.resourceStats()).toEqual({ generations: 0, wrappers: 0, leases: 0, pending: 0 });
});

it("retries a failed upload under the same source identity before eviction", async () => {
  const { cache, engine } = host();
  const create = NullEngine.prototype.createTexture.bind(engine);
  let fail!: NonNullable<Parameters<typeof engine.createTexture>[6]>;
  vi.spyOn(engine, "createTexture").mockImplementation((...args) => {
    fail = args[6]!; args[5] = null;
    const internal = create(...args); internal.isReady = false; return internal;
  });
  const bytes = ktx2();
  const failed = cache.acquireTexture("retry", engine, bytes);
  fail("controlled failure", undefined);
  await expect(failed.ready).rejects.toThrow("controlled failure");
  failed.release();
  const retry = cache.acquireTexture("retry", engine, bytes);
  expect(retry.resource).not.toBe(failed.resource);
  expect(failed.resource.getInternalTexture()).toBeNull();
  uploaded(retry.resource, Constants.TEXTUREFORMAT_COMPRESSED_RGBA_ASTC_4x4);
  await retry.ready;
  retry.release(); cache.flushUnreferenced();
  expect(cache.resourceStats()).toEqual({ generations: 0, wrappers: 0, leases: 0, pending: 0 });
});

it("rejects an over-budget successor without retiring the working upload", () => {
  const { cache, engine } = host();
  setTestTextureBudget(cache, 200);
  const working = cache.acquireTexture("working", engine, ktx2());
  uploaded(working.resource, Constants.TEXTUREFORMAT_COMPRESSED_RGBA_ASTC_4x4);
  expect(cache.accountedBytes()).toBe(80);
  expect(() => cache.acquireTexture("successor", engine, ktx2(16, 8, 5))).toThrow(/budget/);
  expect(working.resource.isReady()).toBe(true);
  expect(cache.accountedBytes()).toBe(80);
  expect(cache.resourceStats()).toEqual({ generations: 1, wrappers: 1, leases: 1, pending: 0 });
  working.release();
});

it("admits a sampling variant that shares a live upload while over budget", async () => {
  const { cache, engine } = host();
  engine.getCaps().maxAnisotropy = 8;
  const working = cache.acquireTexture("working", engine, ktx2());
  uploaded(working.resource, Constants.TEXTUREFORMAT_COMPRESSED_RGBA_ASTC_4x4);
  const bytes = cache.accountedBytes();
  setTestTextureBudget(cache, bytes - 1);
  const variant = acquireTextureVariant(working.resource as Texture, { anisotropicFilteringLevel: 2 });
  expect(variant?.resource).not.toBe(working.resource);
  await expect(variant?.ready).resolves.toBeUndefined();
  expect(variant?.resource.getInternalTexture()).toBe(working.resource.getInternalTexture());
  expect(cache.accountedBytes()).toBe(bytes);
  expect(cache.resourceStats()).toMatchObject({ wrappers: 2, pending: 0 });
  variant?.release();
  working.release();
});

it("keeps each sampling's own wrap where they share an upload that was drawn before", async () => {
  const { cache, engine } = host();
  const mirrored = cache.acquireTexture("label", engine, ktx2(), { wrapU: Texture.MIRROR_ADDRESSMODE, wrapV: Texture.CLAMP_ADDRESSMODE });
  uploaded(mirrored.resource, Constants.TEXTUREFORMAT_COMPRESSED_RGBA_ASTC_4x4);
  // A draw notes on the GPU texture the wrap it set, which Babylon gives to a texture that loads on the same one.
  const internal = mirrored.resource.getInternalTexture()!;
  internal._cachedWrapU = Texture.MIRROR_ADDRESSMODE;
  internal._cachedWrapV = Texture.CLAMP_ADDRESSMODE;
  const plain = cache.acquireTexture("label", engine, ktx2());
  await plain.ready;
  await new Promise((resolve) => setTimeout(resolve, 20));
  const wraps = ({ resource }: typeof plain) => [resource.wrapU, resource.wrapV];
  expect(plain.resource.getInternalTexture()).toBe(internal);
  expect([wraps(plain), wraps(mirrored)]).toEqual([
    [Texture.WRAP_ADDRESSMODE, Texture.WRAP_ADDRESSMODE], [Texture.MIRROR_ADDRESSMODE, Texture.CLAMP_ADDRESSMODE],
  ]);
  plain.release();
  mirrored.release();
});

it.each([
  ["its owner", [0, 1]],
  ["the variant", [1, 0]],
] as const)("still rejects a delayed over-budget upload shared before measurement when %s measures first", async (_first, order) => {
  const { cache, engine } = host();
  engine.getCaps().maxAnisotropy = 8;
  const bytes = new Blob([ktx2()], { type: "image/ktx2" });
  const headers: Array<() => void> = [];
  const header = new Blob();
  vi.spyOn(header, "arrayBuffer").mockImplementation(() => new Promise((resolve) => { headers.push(() => resolve(ktx2().buffer)); }));
  vi.spyOn(bytes, "slice").mockReturnValue(header);
  setTestTextureBudget(cache, 79);
  const source = cache.acquireTexture("atlas", engine, bytes);
  uploaded(source.resource, Constants.TEXTUREFORMAT_COMPRESSED_RGBA_ASTC_4x4);
  const variant = acquireTextureVariant(source.resource as Texture, { anisotropicFilteringLevel: 2 })!;
  expect(variant.resource.getInternalTexture()).toBe(source.resource.getInternalTexture());
  expect(headers).toHaveLength(2);
  for (const index of order) {
    headers[index]!();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  await expect(source.ready).rejects.toThrow(/budget/);
  await expect(variant.ready).rejects.toThrow(/budget/);
  expect(cache.accountedBytes()).toBe(0);
  variant.release();
  source.release();
});

const disposers: Array<() => void> = [];
afterEach(() => {
  while (disposers.length) disposers.pop()!();
  vi.restoreAllMocks();
});

function ktx2(width = 8, height = 4, levels = 4) {
  const bytes = new Uint8Array(80);
  bytes.set([
    0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a,
  ]);
  const header = new DataView(bytes.buffer);
  header.setUint32(20, width, true);
  header.setUint32(24, height, true);
  header.setUint32(36, 1, true);
  header.setUint32(40, levels, true);
  return bytes;
}

function host() {
  const engine = new NullEngine();
  mockCubeTextureIO(engine);
  const cache = new ResourceCache();
  const create = engine.createTexture.bind(engine);
  // Keep real wrappers/cache/refcounts; control only NullEngine's pretend GPU
  // completion so source reservation and delayed real upload can be observed.
  vi.spyOn(engine, "createTexture").mockImplementation((...args) => {
    args[5] = null;
    const internal = create(...args);
    internal.isReady = false;
    return internal;
  });
  disposers.push(() => {
    cache.dispose();
    engine.dispose();
  });
  return { engine, cache };
}

function uploaded(
  texture: Texture | CubeTexture,
  format: number,
  width = 8,
  height = 4,
  mips = true,
) {
  const internal = texture.getInternalTexture()!;
  Object.assign(internal, {
    width,
    height,
    format,
    type: Constants.TEXTURETYPE_UNSIGNED_BYTE,
    generateMipMaps: mips,
    isReady: true,
  });
  texture.onLoadObservable.notifyObservers(texture as never);
}

it("reserves RGBA then independently accounts compressed and fallback sampling variants", () => {
  const { cache, engine } = host();
  const bytes = ktx2();
  const compressedLease = cache.acquireTexture("atlas", engine, bytes);
    const compressed = compressedLease.resource;
  expect(cache.accountedBytes()).toBe(172);
  expect(cache.acquireTexture("atlas", engine, bytes).resource).toBe(compressed);
  expect(cache.accountedBytes()).toBe(172);
  uploaded(compressed, Constants.TEXTUREFORMAT_COMPRESSED_RGBA_ASTC_4x4);
  expect(cache.accountedBytes()).toBe(80);
  const fallbackLease = cache.acquireTexture("atlas", engine, bytes, { noMipmap: true });
    const fallback = fallbackLease.resource;
  expect(cache.accountedBytes()).toBe(252);
  // Babylon uploads every KTX2 mip even for this no-mip sampling request, and
  // its RGBA uploader leaves dimensions at the final 1x1 mip.
  uploaded(fallback, Constants.TEXTUREFORMAT_RGBA, 1, 1);
  expect(cache.accountedBytes()).toBe(252);
  const otherOwnerDisposed = vi.fn();
  compressed.onDisposeObservable.add(otherOwnerDisposed);
  compressed.dispose();
  expect(otherOwnerDisposed).toHaveBeenCalledOnce();
  expect(cache.accountedBytes()).toBe(172);
  fallback.dispose();
  expect(cache.accountedBytes()).toBe(0);
});

it("uses uploaded raster dimensions and partial KTX2 mip chains", () => {
  const { cache, engine } = host();
  const partialLease = cache.acquireTexture("partial", engine, ktx2(8, 4, 2));
    const partial = partialLease.resource;
  expect(cache.accountedBytes()).toBe(160);
  uploaded(partial, Constants.TEXTUREFORMAT_COMPRESSED_RGBA_BPTC_UNORM);
  expect(cache.accountedBytes()).toBe(48);
  const png = new Uint8Array(24);
  png.set([0x89, 0x50, 0x4e, 0x47]);
  const header = new DataView(png.buffer);
  header.setUint32(16, 8);
  header.setUint32(20, 4);
  const rasterLease = cache.acquireTexture("raster", engine, png);
    const raster = rasterLease.resource;
  expect(cache.accountedBytes()).toBe(220);
  uploaded(raster, Constants.TEXTUREFORMAT_RGBA, 4, 2, false);
  expect(cache.accountedBytes()).toBe(80);
});

it("clears observer accounting on eviction and ignores retired upload notifications", () => {
  const { cache, engine } = host();
  const bytes = ktx2();
  const oldLease = cache.acquireTexture("atlas", engine, bytes);
    const old = oldLease.resource;
  oldLease.release();
  cache.flushUnreferenced();
  expect(cache.accountedBytes()).toBe(0);
  expect(old.onLoadObservable.hasObservers()).toBe(false);
  const replacementLease = cache.acquireTexture("atlas", engine, bytes);
    const replacement = replacementLease.resource;
  uploaded(replacement, Constants.TEXTUREFORMAT_COMPRESSED_RGBA_ASTC_4x4);
  old.onLoadObservable.notifyObservers(old as never);
  expect(cache.accountedBytes()).toBe(80);
  cache.dispose();
  replacement.onLoadObservable.notifyObservers(replacement as never);
  expect(cache.accountedBytes()).toBe(0);
});

it("reads Blob KTX2 headers without a late header reviving a disposed generation", async () => {
  const { cache, engine } = host();
  const bytes = new Blob([ktx2()], { type: "image/ktx2" });
  let complete!: (buffer: ArrayBuffer) => void;
  const header = new Blob();
  vi.spyOn(header, "arrayBuffer").mockImplementation(
    () =>
      new Promise((resolve) => {
        complete = resolve;
      }),
  );
  const slice = vi.spyOn(bytes, "slice").mockReturnValue(header);
  const oldLease = cache.acquireTexture("atlas", engine, bytes);
    const old = oldLease.resource;
  oldLease.release();
  cache.flushUnreferenced();
  slice.mockRestore();
  const replacementLease = cache.acquireTexture("atlas", engine, bytes);
    const replacement = replacementLease.resource;
  uploaded(replacement, Constants.TEXTUREFORMAT_RGBA, 1, 1);
  await vi.waitFor(() => expect(cache.accountedBytes()).toBe(172));
  complete(ktx2(64, 64).buffer);
  await Promise.resolve();
  expect(old.onLoadObservable.hasObservers()).toBe(false);
  expect(cache.accountedBytes()).toBe(172);
});

it("counts real six-face cube allocation and releases it after the final lease", () => {
  const { cache, engine } = host();
  const scene = new Scene(engine);
  const cubeLease = cache.acquireCubeTextureFromImages(
    "sky",
    scene,
    ["px", "py", "pz", "nx", "ny", "nz"],
    true,
  );
    const cube = cubeLease.resource;
  uploaded(cube, Constants.TEXTUREFORMAT_RGB, 8, 8, false);
  expect(cache.accountedBytes()).toBe(1152);
  cubeLease.release();
  cache.flushUnreferenced();
  expect(cache.accountedBytes()).toBe(0);
  expect(cube.onLoadObservable.hasObservers()).toBe(false);
  scene.dispose();
});
