import { describe, expect, it, vi } from "vitest";
import { Material } from "@babylonjs/core/Materials/material";
import type { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import {
  applyAlbedoTexture,
  applySpriteVisibility,
  applyTilemapAlbedoTextures,
  installTextureBytes,
  meshAssetFingerprint,
  meshAssetKeys,
  modelSlotFingerprint,
  ownedVisualTexturePreparation,
  PayloadFingerprints,
  type MeshAssetContext,
} from "./mesh-assets";
import { acquireMaterialTexture, materialTextureSampling, PIXEL_ART_TEXTURE_SAMPLING, ResourceCache } from "./resource-cache";
import { resampleMaterialTexture, setPixelArtTextureFilter, setPixelArtTextures } from "./nearest-textures";
import { createOverlayPanelMesh } from "./overlay-panel-mesh";
import { createOverlayTextureQuad } from "./overlay-texture-quad";
import { setTestTextureBudget } from "./test-support/resource-cache-budget";
import { isDisposedGpuTexture } from "./gpu-resource-live";
import { parseOverlayPanelProperties } from "@haptic/core";
import { createDefaultSpriteAnimationPayload, createDefaultSpritePayload } from "@haptic/assets";
import { createSpriteQuad } from "./sprite-quad";
import { applyAssignMaterial, createSnapshotSceneBinding } from "./snapshot-apply";
import { applyAnimStateToScene, sceneAnimHostFromBinding } from "./anim-apply";
import { onSceneReadinessDirty } from "./scene-perf";
import { unlitBinding } from "./unlit-material-blocks";

it("installs KTX2 bytes unchanged without mutating stored asset bytes", async () => {
  const source = new Uint8Array(140);
  source.set([0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a]);
  const view = new DataView(source.buffer);
  view.setUint32(44, 2, true);
  view.setUint32(48, 80, true);
  view.setUint32(52, 44, true);
  view.setUint16(88, 2, true);
  view.setUint16(90, 40, true);
  source[92] = 166;
  source[96] = source[97] = 3;
  source.fill(123, 124);
  const original = source.slice();
  const installed = installTextureBytes(new Map([["atlas", source]]))!;
  const blob = installed.get("atlas")!;
  expect(blob.type).toBe("image/ktx2");
  const uploaded = new Uint8Array(await blob.arrayBuffer());
  expect(uploaded).toEqual(original);
  expect(source).toEqual(original);
  expect(installTextureBytes(installed)!.get("atlas")).toBe(blob);
});

describe("meshAssetFingerprint", () => {
  it("detects same-size texture replacements while retaining equal-content snapshot keys", () => {
    const original = meshAssetFingerprint({ textureBytes: new Map([["texture", new Uint8Array([1, 2, 3, 4, 5])]]) });
    expect(meshAssetFingerprint({ textureBytes: new Map([["texture", new Uint8Array([1, 2, 3, 4, 5])]]) })).toBe(original);
    expect(meshAssetFingerprint({ textureBytes: new Map([["texture", new Uint8Array([1, 9, 3, 4, 5])]]) })).not.toBe(original);
  });
  it("includes compiled CSS stack values so a fallback change rebuilds 2D text", () => {
    expect(meshAssetFingerprint({ fontCssStack: "A, sans-serif" })).not.toBe(
      meshAssetFingerprint({ fontCssStack: "B, sans-serif" }),
    );
    expect(
      meshAssetFingerprint({
        fontCssStackByGuid: new Map([["g", '"Display", sans-serif']]),
      }),
    ).not.toBe(
      meshAssetFingerprint({
        fontCssStackByGuid: new Map([["g", '"Other", sans-serif']]),
      }),
    );
  });
});

describe("remembered payload fingerprints", () => {
  const maps = (tilemaps: object, tilesets: object, waters: object) => ({
    tilemaps: new Map(Object.entries(tilemaps)),
    tilesets: new Map(Object.entries(tilesets)),
    waters: new Map(Object.entries(waters)),
  }) as unknown as MeshAssetContext;

  it("give exactly the keys that serializing every payload gives", () => {
    const assets = maps({ "map-b": { layers: [2] }, "map-a": { layers: [1] } }, { set: { tiles: 4 } }, { lake: { depth: 3 } });
    const withRevisions: MeshAssetContext = {
      ...assets,
      payloadRevisions: new Map([["map-a", "1"], ["map-b", "1"], ["set", "1"], ["lake", "1"]]),
    };
    const serialized = meshAssetKeys(assets);
    const memory = new PayloadFingerprints();

    expect(meshAssetKeys(withRevisions, memory)).toEqual(serialized);
    expect(meshAssetKeys(withRevisions, memory)).toEqual(serialized);
    expect(Object.fromEntries(serialized.assets)).toEqual({
      "map-a": '|tilemap:{"layers":[1]}', "map-b": '|tilemap:{"layers":[2]}', set: '|tileset:{"tiles":4}', lake: '|water:{"depth":3}',
    });
  });

  it("serialize a payload again only when its revision moved or none was given", () => {
    let serialized = 0;
    const payload = (cell: number) => ({ toJSON: () => { serialized += 1; return { cell }; } });
    const memory = new PayloadFingerprints();
    const key = (cell: number, revision?: string) => meshAssetKeys({
      tilemaps: new Map([["map", payload(cell)]]),
      ...(revision === undefined ? {} : { payloadRevisions: new Map([["map", revision]]) }),
    } as unknown as MeshAssetContext, memory).assets.get("map");

    const first = key(1, "r1");
    expect(key(1, "r1")).toBe(first);
    expect(serialized).toBe(1);
    const second = key(2, "r2");
    expect(second).not.toBe(first);
    expect(second).toContain('"cell":2');
    expect(serialized).toBe(2);
    key(2);
    key(2);
    expect(serialized).toBe(4);
    // Without a revision nothing was remembered, so the same revision again is serialized once more.
    key(2, "r2");
    key(2, "r2");
    expect(serialized).toBe(5);
  });
});

describe("modelSlotFingerprint", () => {
  it("changes when Model simple colliders change", () => {
    const base = {
      materialSlots: [] as { index: number; name: string; materialGuid: string | null }[],
      skeletonGuid: null,
      importScale: 1,
      simpleColliders: [],
      autoLod: true,
    };
    const empty = modelSlotFingerprint(new Map([["model-1", { ...base, simpleColliders: [] }]]));
    const withHull = modelSlotFingerprint(
      new Map([
        [
          "model-1",
          {
            ...base,
            simpleColliders: [
              {
                id: "hull",
                name: "Generated Collision",
                kind: "generated",
                position: [0, 0, 0],
                rotation: [0, 0, 0, 1],
                scale: [1, 1, 1],
                points: [{ x: 1, y: 0, z: 0 }],
              },
            ],
          },
        ],
      ]),
    );
    expect(withHull).not.toBe(empty);
  });

  it("changes when Model Auto LOD changes, so loaded actors re-realize", () => {
    const payload = {
      materialSlots: [] as { index: number; name: string; materialGuid: string | null }[],
      skeletonGuid: null,
      importScale: 1,
      simpleColliders: [],
      autoLod: true,
    };
    expect(modelSlotFingerprint(new Map([["model-1", { ...payload, autoLod: false }]]))).not.toBe(
      modelSlotFingerprint(new Map([["model-1", payload]])),
    );
  });
});

describe("applyAlbedoTexture", () => {
  function spriteFixture() {
    const engine = new NullEngine({ renderWidth: 64, renderHeight: 64, textureSize: 4,
      deterministicLockstep: false, lockstepMaxSteps: 1 });
    const scene = new Scene(engine);
    const cache = new ResourceCache();
    const sprite = createDefaultSpritePayload();
    sprite.textureGuid = "atlas";
    const mesh = createSpriteQuad(scene, "actor-1", sprite);
    const assets = { resourceCache: cache, textureBytes: installTextureBytes(new Map([
      ["atlas", new Uint8Array([1, 2, 3])], ["next", new Uint8Array([1, 2, 4])],
    ]))! };
    const acquire = vi.spyOn(cache, "acquireTexture");
    applyAlbedoTexture(mesh, scene, "atlas", assets);
    const auto = mesh.material as NodeMaterial;
    const authored = new StandardMaterial("authored", scene);
    const binding = createSnapshotSceneBinding();
    binding.meshes.set(1, mesh);
    binding.meshAssetGuids.set(1, "sprite");
    binding.resolveMaterial = () => authored;
    const assign = (materialAssetGuid: string | null) => applyAssignMaterial(scene, binding, {
      type: "assignMaterial", slotId: 1, materialAssetGuid,
    });
    return { engine, scene, cache, sprite, mesh, assets, acquire, auto, authored, binding, assign,
      dispose: () => { scene.dispose(); cache.dispose(); engine.dispose(); } };
  }

  it("restores a static sprite's owned material immediately after clearing an authored assignment", () => {
    const f = spriteFixture();
    try {
      const construction = f.mesh.material;
      const texture = unlitBinding(f.mesh).texture;
      const bounds = f.mesh.getBoundingInfo();
      f.authored.metadata = { boundsPadding: 2 };
      f.assign("authored");
      applyAlbedoTexture(f.mesh, f.scene, "atlas", f.assets);
      expect(f.mesh.material).toBe(f.authored);
      expect(f.scene.materials).toContain(construction);
      expect(f.cache.resourceStats().leases).toBe(1);
      f.assign(null);
      expect(f.mesh.material).toBe(f.auto);
      expect(f.mesh.getBoundingInfo()).toBe(bounds);
      expect(unlitBinding(f.mesh).texture).toBe(texture);
      expect(f.acquire).toHaveBeenCalledOnce();
      f.mesh.dispose();
      expect(f.auto.getActiveTextures()).not.toContain(texture);
      expect(f.scene.materials).toContain(f.authored);
      expect(f.cache.resourceStats().leases).toBe(0);
    } finally { f.dispose(); }
  });

  it("resumes the latest animation texture after clearing an authored sprite material", async () => {
    const f = spriteFixture();
    try {
      const animation = createDefaultSpriteAnimationPayload();
      animation.frames[0]!.textureGuid = "next";
      const host = sceneAnimHostFromBinding(f.binding, {
        spritePayloads: new Map([["sprite", f.sprite]]),
        spriteAnimations: new Map([["animation", animation]]),
        applyTexture: (mesh, guid) => applyAlbedoTexture(mesh, mesh.getScene(), guid, f.assets),
      });
      const command = { type: "animState" as const, slotId: 1, stateId: "idle", normalisedTime: 0,
        blendWeights: { idle: 1 }, clipName: "Idle", clipKind: "sprite" as const, clipAssetGuid: "animation" };
      f.assign("authored");
      applyAnimStateToScene(host, command);
      expect(f.mesh.material).toBe(f.authored);
      expect(f.acquire).toHaveBeenCalledOnce();
      f.assign(null);
      applyAnimStateToScene(host, command);
      expect(f.acquire).toHaveBeenCalledTimes(2);
      const next = f.acquire.mock.results[1]!.value as ReturnType<ResourceCache["acquireTexture"]>;
      next.resource.getInternalTexture()!.isReady = true;
      next.resource.onLoadObservable.notifyObservers(next.resource as never);
      await next.ready;
      expect(f.mesh.material).toBe(f.auto);
      expect(unlitBinding(f.mesh).texture).toBe(next.resource);
      expect(f.cache.resourceStats().leases).toBe(1);
      for (let i = 0; i < 100; i++) applyAnimStateToScene(host, command);
      expect(f.acquire).toHaveBeenCalledTimes(2);
      expect(f.scene.materials).toContain(f.authored);
    } finally { f.dispose(); }
  });

  it("does not let a pending sprite upload replace a newer authored material assignment", async () => {
    const f = spriteFixture();
    const nativeCreate = f.engine.createTexture.bind(f.engine);
    const create = vi.spyOn(f.engine, "createTexture").mockImplementation((...args) => {
      args[5] = null;
      const texture = nativeCreate(...args);
      texture.isReady = false;
      return texture;
    });
    try {
      applyAlbedoTexture(f.mesh, f.scene, "next", f.assets);
      const next = f.acquire.mock.results[1]!.value as ReturnType<ResourceCache["acquireTexture"]>;
      const previous = unlitBinding(f.mesh).texture;
      f.assign("authored");
      expect(unlitBinding(f.mesh).texture).toBe(previous);
      next.resource.getInternalTexture()!.isReady = true;
      next.resource.onLoadObservable.notifyObservers(next.resource as never);
      await next.ready;
      expect(f.mesh.material).toBe(f.authored);
      f.assign(null);
      expect(f.mesh.material).toBe(f.auto);
      expect(unlitBinding(f.mesh).texture).toBe(next.resource);
      expect(f.cache.resourceStats().leases).toBe(1);
    } finally { create.mockRestore(); f.dispose(); }
  });

  it("blends owned sprite crossfades and invalidates readiness only at classification boundaries", () => {
    const f = spriteFixture();
    let invalidations = 0;
    const detach = onSceneReadinessDirty(f.scene, () => invalidations++);
    try {
      const overlay = createSpriteQuad(f.scene, "overlay", f.sprite);
      applyAlbedoTexture(overlay, f.scene, "atlas", f.assets);
      const secondary = overlay.material as NodeMaterial;
      const materials = f.scene.materials.length;
      const acquisitions = f.acquire.mock.calls.length;
      const still = createDefaultSpriteAnimationPayload();
      still.frames[0]!.textureGuid = "atlas";
      const fade = (weight: number) => applyAnimStateToScene({
        getPoseClips: () => [],
        getSpriteSlot: () => ({ mesh: f.mesh, overlayMesh: overlay, payload: f.sprite, spriteAnimations: new Map([["still", still]]) }),
      }, {
        type: "animState", slotId: 1, stateId: "idle", normalisedTime: 0, blendWeights: {},
        layers: [
          { stateId: "idle", clipAssetGuid: "still", clipName: "", clipKind: "sprite", normalisedTime: 0, weight },
          { stateId: "next", clipAssetGuid: "still", clipName: "", clipKind: "sprite", normalisedTime: 0, weight: 1 - weight },
        ],
      });
      expect(f.auto.needAlphaBlendingForMesh(f.mesh)).toBe(false);
      fade(0.4);
      expect(f.auto.needAlphaBlendingForMesh(f.mesh)).toBe(true);
      expect(secondary.needAlphaBlendingForMesh(overlay)).toBe(true);
      expect(f.auto.needAlphaTestingForMesh(f.mesh)).toBe(true);
      expect(secondary.needAlphaTestingForMesh(overlay)).toBe(true);
      expect(invalidations).toBe(2);
      invalidations = 0;
      for (let i = 0; i < 100; i++) fade(i % 2 ? 0.2 : 0.4);
      expect(invalidations).toBe(0);
      expect(f.scene.materials).toHaveLength(materials);
      expect(f.mesh.material).toBe(f.auto);
      expect(overlay.material).toBe(secondary);
      expect(f.acquire).toHaveBeenCalledTimes(acquisitions);

      f.authored.transparencyMode = Material.MATERIAL_OPAQUE;
      f.assign("authored");
      fade(0.3);
      expect(f.mesh.material).toBe(f.authored);
      expect(f.authored.needAlphaBlendingForMesh(f.mesh)).toBe(false);
      expect(f.authored.transparencyMode).toBe(Material.MATERIAL_OPAQUE);
      expect(invalidations).toBe(0);
      f.assign(null);
      expect(f.mesh.material).toBe(f.auto);
      fade(1);
      expect(f.auto.needAlphaBlendingForMesh(f.mesh)).toBe(false);
      expect(secondary.needAlphaBlendingForMesh(overlay)).toBe(false);
      expect(f.auto.needAlphaTestingForMesh(f.mesh)).toBe(true);
      expect(overlay.visibility).toBe(0);
      expect(invalidations).toBe(2);
    } finally { detach(); f.dispose(); }
  });

  it("preserves the working sprite while a native-ready replacement fails delayed budget admission", async () => {
    const f = spriteFixture();
    const source = new Blob([new Uint8Array([5, 6, 7])]);
    const header = source.slice(0, 64 * 1024);
    let finishHeader!: (value: ArrayBuffer) => void;
    const headerReady = new Promise<ArrayBuffer>((resolve) => { finishHeader = resolve; });
    const read = vi.spyOn(header, "arrayBuffer").mockReturnValue(headerReady);
    const slice = vi.spyOn(source, "slice").mockReturnValue(header);
    const report = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const first = f.acquire.mock.results[0]!.value as ReturnType<ResourceCache["acquireTexture"]>;
      await first.ready;
      const working = unlitBinding(f.mesh).texture;
      const bytes = f.cache.accountedBytes();
      expect(bytes).toBeGreaterThan(0);
      setTestTextureBudget(f.cache, bytes + 1);
      const assets = { ...f.assets, textureBytes: new Map(f.assets.textureBytes).set("deferred", source) };
      applyAlbedoTexture(f.mesh, f.scene, "deferred", assets);
      const next = f.acquire.mock.results[1]!.value as ReturnType<ResourceCache["acquireTexture"]>;
      expect(next.resource.isReady()).toBe(true);
      expect(unlitBinding(f.mesh).texture).toBe(working);
      expect(f.cache.resourceStats().leases).toBe(2);

      finishHeader(new ArrayBuffer(0));
      await expect(next.ready).rejects.toThrow("byte budget");
      expect(f.mesh.material).toBe(f.auto);
      expect(unlitBinding(f.mesh).texture).toBe(working);
      expect(working?.isReady()).toBe(true);
      expect(isDisposedGpuTexture(next.resource)).toBe(true);
      expect(f.cache.resourceStats().leases).toBe(1);
      expect(report).toHaveBeenCalledOnce();
      applyAlbedoTexture(f.mesh, f.scene, "deferred", assets);
      expect(f.acquire).toHaveBeenCalledTimes(2);
    } finally {
      finishHeader(new ArrayBuffer(0));
      read.mockRestore(); slice.mockRestore(); report.mockRestore(); f.dispose();
    }
  });

  it("keeps the previous texture after upload failure and ignores an obsolete completion", async () => {
    const engine = new NullEngine(); const scene = new Scene(engine); const cache = new ResourceCache();
    const mesh = MeshBuilder.CreatePlane("sprite", {}, scene);
    const sources = installTextureBytes(new Map([
      ["first", new Uint8Array([1, 2, 3])], ["failed", new Uint8Array([1, 2, 4])], ["winner", new Uint8Array([1, 2, 5])],
    ]))!;
    const assets = { resourceCache: cache, textureBytes: sources };
    applyAlbedoTexture(mesh, scene, "first", assets);
    const material = mesh.material;
    const working = unlitBinding(mesh).texture;
    const nativeCreate = engine.createTexture.bind(engine);
    const failures: Array<NonNullable<Parameters<typeof engine.createTexture>[6]>> = [];
    const create = vi.spyOn(engine, "createTexture").mockImplementation((...args) => {
      failures.push(args[6]!); args[5] = null;
      const texture = nativeCreate(...args); texture.isReady = false; return texture;
    });
    const report = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      applyAlbedoTexture(mesh, scene, "failed", assets);
      expect(unlitBinding(mesh).texture).toBe(working);
      failures[0]!("controlled failure", undefined);
      await Promise.resolve();
      expect(unlitBinding(mesh).texture).toBe(working);
      expect(report).toHaveBeenCalledOnce();
      applyAlbedoTexture(mesh, scene, "winner", assets);
      const winner = cache.acquireTexture("winner", engine, sources.get("winner")!, { ...PIXEL_ART_TEXTURE_SAMPLING, hasAlpha: true });
      winner.resource.getInternalTexture()!.isReady = true;
      winner.resource.onLoadObservable.notifyObservers(winner.resource as never);
      await winner.ready;
      expect(unlitBinding(mesh).texture).toBe(winner.resource);
      failures[0]!("obsolete failure", undefined);
      await Promise.resolve();
      expect(unlitBinding(mesh).texture).toBe(winner.resource);
      expect(mesh.material).toBe(material);
      winner.release();
    } finally { create.mockRestore(); report.mockRestore(); scene.dispose(); cache.dispose(); engine.dispose(); }
  });
  it("reapplies equal installed content without acquiring and clears its exact binding", () => {
    const engine = new NullEngine(); const scene = new Scene(engine); const cache = new ResourceCache();
    const mesh = MeshBuilder.CreatePlane("sprite", {}, scene);
    const acquire = vi.spyOn(cache, "acquireTexture");
    const bytes = new Uint8Array([1, 2, 3, 4]);
    applyAlbedoTexture(mesh, scene, "atlas", { resourceCache: cache, textureBytes: installTextureBytes(new Map([["atlas", bytes]])) });
    applyAlbedoTexture(mesh, scene, "atlas", { resourceCache: cache, textureBytes: installTextureBytes(new Map([["atlas", bytes.slice()]])) });
    expect(acquire).toHaveBeenCalledOnce();
    applyAlbedoTexture(mesh, scene, null, { resourceCache: cache });
    expect(unlitBinding(mesh).texture).toBeNull();
    expect(cache.resourceStats().leases).toBe(0);
    scene.dispose(); cache.dispose(); engine.dispose();
  });
  it("keeps the material and binding stable across repeated sprite selections", () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const cache = new ResourceCache();
    const mesh = MeshBuilder.CreatePlane("sprite", {}, scene);
    const assets = { resourceCache: cache, textureBytes: installTextureBytes(new Map([["atlas", new Uint8Array([1, 2, 3, 4])]])) };
    applyAlbedoTexture(mesh, scene, "atlas", assets);
    const material = mesh.material;
    const texture = unlitBinding(mesh).texture;
    for (let i = 0; i < 100; i++) applyAlbedoTexture(mesh, scene, "atlas", assets);
    expect(unlitBinding(mesh).texture).toBe(texture);
    expect(mesh.material).toBe(material);
    scene.dispose();
    cache.flushUnreferenced();
    expect(isDisposedGpuTexture(texture as Texture)).toBe(true);
    cache.dispose();
    engine.dispose();
  });
  it("does not dispose a live material Texture when overlay sampling flags differ", () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    // NullEngine reserves unknown-format 512x512 uploads as RGBA float.
    const cache = new ResourceCache();
    setTestTextureBudget(cache, 16 * 1024 * 1024);
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const albedoLease = acquireMaterialTexture(cache, "tex-1", engine, bytes);
    const albedo = albedoLease?.resource ?? null;
    expect(albedo).not.toBeNull();
    const mesh = MeshBuilder.CreatePlane("overlay", { size: 1 }, scene);
    applyAlbedoTexture(mesh, scene, "tex-1", {
      resourceCache: cache,
      textureBytes: new Map([["tex-1", bytes]]),
    });
    expect(isDisposedGpuTexture(albedo!)).toBe(false);
    expect(albedo!.invertY).toBe(false);
    expect(albedo!.hasAlpha).toBe(false);
    const overlay = unlitBinding(mesh);
    // Both sites load unflipped; the overlay's own wrapper differs in alpha and mipmaps.
    expect(overlay.texture).not.toBe(albedo);
    expect((overlay.texture as Texture | null)?.invertY).toBe(false);
    // The cutout reads the texture's alpha, which a texture without hasAlpha never contributes.
    expect(overlay.texture?.hasAlpha).toBe(true);
    expect(overlay.textureAlpha).toBe(true);
    expect({ cutoff: overlay.cutoff, testing: mesh.material!.needAlphaTestingForMesh(mesh) }).toEqual({ cutoff: 0.4, testing: true });
    cache.dispose();
    scene.dispose();
    engine.dispose();
  });
});

describe("an image that a 2D surface draws and an opaque Material samples without filtering", () => {
  const BLEND = Texture.NEAREST_NEAREST_MIPLINEAR, SNAP = Texture.NEAREST_NEAREST_MIPNEAREST;

  /** The Materials' samplings of two images, with mip levels, on an Engine whose Pixel Art picture's passes draw. */
  async function picture() {
    const engine = new NullEngine(), scene = new Scene(engine), cache = new ResourceCache();
    setTestTextureBudget(cache, 64 * 1024 * 1024);
    setPixelArtTextures(engine, scene, true);
    setPixelArtTextureFilter(engine, true);
    const textureBytes = new Map([["image", new Uint8Array([1, 2, 3, 4])], ["other", new Uint8Array([5, 6, 7, 8])]]);
    const [image, other] = await Promise.all(["image", "other"].map(async (guid) => {
      const { resource, ready } = acquireMaterialTexture(cache, guid, engine, textureBytes.get(guid)!, materialTextureSampling("nearest"))!;
      await ready;
      resource.getInternalTexture()!.generateMipMaps = true;
      resampleMaterialTexture(engine, resource);
      return resource;
    }));
    return {
      scene, assets: { resourceCache: cache, textureBytes } as MeshAssetContext,
      modes: () => [image!.samplingMode, other!.samplingMode],
      dispose: () => { scene.dispose(); cache.dispose(); engine.dispose(); },
    };
  }

  it.each<[string, (scene: Scene, assets: MeshAssetContext) => AbstractMesh]>([
    ["Sprite", (scene, assets) => {
      const mesh = MeshBuilder.CreatePlane("sprite", {}, scene);
      applyAlbedoTexture(mesh, scene, "image", assets, { shadingMode: "2d" });
      return mesh;
    }],
    ["Tilemap chunk", (scene, assets) => {
      const root = MeshBuilder.CreatePlane("tilemap", {}, scene), chunk = MeshBuilder.CreatePlane("chunk", {}, scene);
      chunk.parent = root;
      chunk.metadata = { tilemapTextureGuid: "image" };
      applyTilemapAlbedoTextures(root, scene, assets);
      return root;
    }],
    ["2D Texture", (scene, assets) => createOverlayTextureQuad(scene, "2d-texture", "image", assets)],
    ["2D Panel", (scene, assets) => createOverlayPanelMesh(scene, "panel", parseOverlayPanelProperties({ source: "texture", textureGuid: "image" }), assets)],
  ])("snaps to one mip level in the picture while a %s cuts it out, and blends two once that is gone", async (_name, create) => {
    const f = await picture();
    expect(f.modes()).toEqual([BLEND, BLEND]);
    const surface = create(f.scene, f.assets);
    expect(f.modes()).toEqual([SNAP, BLEND]);
    surface.dispose();
    expect(f.modes()).toEqual([BLEND, BLEND]);
    f.dispose();
  });

  it("follows the image a surface shows now, and only while the surface cuts it", async () => {
    const f = await picture();
    const mesh = MeshBuilder.CreatePlane("sprite", {}, f.scene);
    const show = (guid: string | null, alwaysBlend = false) => applyAlbedoTexture(mesh, f.scene, guid, f.assets, { alwaysBlend });
    // A 2D control's image, or a fading inline one, blends by its alpha: no cutoff thins it.
    show("image", true);
    expect(f.modes()).toEqual([BLEND, BLEND]);
    show("image");
    expect(f.modes()).toEqual([SNAP, BLEND]);
    show("image", true);
    expect(f.modes()).toEqual([BLEND, BLEND]);
    show("image");
    // The surface keeps showing the image it has, and cutting it, until the next one is ready.
    show("other");
    expect(f.modes()).toEqual([SNAP, BLEND]);
    await ownedVisualTexturePreparation(mesh);
    expect(f.modes()).toEqual([BLEND, SNAP]);
    show(null);
    expect(f.modes()).toEqual([BLEND, BLEND]);
    f.dispose();
  });
});

it("writes a sprite's visibility only when it changes, and marks a move between the opaque and blended lists", () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const mesh = MeshBuilder.CreatePlane("sprite", {}, scene);
  const material = mesh.material = new StandardMaterial("sprite", scene);
  const marks: [string, readonly AbstractMesh[] | undefined][] = [];
  const stop = onSceneReadinessDirty(scene, (reason, scope) => marks.push([reason, scope]));
  const asked = vi.spyOn(material, "needAlphaBlendingForMesh");
  applySpriteVisibility(mesh, 1);
  expect(asked).not.toHaveBeenCalled();
  applySpriteVisibility(mesh, 0.5);
  expect(mesh.visibility).toBe(0.5);
  expect(marks).toEqual([["blendChange", undefined]]);
  asked.mockClear();
  applySpriteVisibility(mesh, 0.5);
  expect(asked).not.toHaveBeenCalled();
  applySpriteVisibility(mesh, 0.25);
  expect(marks).toHaveLength(1);
  applySpriteVisibility(mesh, 1);
  expect(marks).toEqual([["blendChange", undefined], ["blendChange", undefined]]);
  stop();
  scene.dispose();
  engine.dispose();
});
