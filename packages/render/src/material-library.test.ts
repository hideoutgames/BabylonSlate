import { afterEach, describe, expect, it, vi } from "vitest";
import { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PointLight } from "@babylonjs/core/Lights/pointLight";
import { Scene } from "@babylonjs/core/scene";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { TextureBlock } from "@babylonjs/core/Materials/Node/Blocks/Dual/textureBlock";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Effect } from "@babylonjs/core/Materials/effect";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Material } from "@babylonjs/core/Materials/material";
import {
  createDefaultMaterialDocument,
  createDefaultMaterialFunctionDocument,
  lowerMaterialDocument,
  materializeMaterialInstance,
  type MaterialDocument,
  type MaterialFunctionDocument,
} from "@haptic/shader-graph";
import { isMaterialFallback } from "./material-fallback";
import { MaterialLibrary, ownedMaterialPreparation } from "./material-library";
import { acquireAuthoredMaterialVariant, MaterialCompileStalled, waterVariantBase } from "./material-compiler";
import { createWaterMesh } from "./water-mesh";
import { createDefaultWaterDefinition, normalizeWaterBody } from "@haptic/core";
import { syncSceneLighting } from "./scene-lighting";
import { invalidateShadowReceiverHandoffs } from "./shadow-receiver-handoff";
import { isDisposedGpuTexture } from "./gpu-resource-live";
import { acquireMaterialTexture, materialTextureSampling, ResourceCache, type ResourceLease } from "./resource-cache";
import { setNearestTextures, setPixelArtTextureFilter, setPixelArtTextures } from "./nearest-textures";
import { setTestTextureBudget } from "./test-support/resource-cache-budget";
import { applyUserInterfaceFallback } from "./overlay-texture-quad";
import { isUnlitMaterial } from "./unlit-material";
import { QualityTextureBlock } from "./texture-quality";
import { nodeBlockName } from "./test-support/material-node-blocks";
import { RENDER_QUALITY_PROFILES, type MaterialParameterValue, type QualityLevel } from "@haptic/core";
import { takeColorUploads } from "./texture-test-fixtures";
import { worldDebugFingerprint } from "./world-debug";
import { updateSceneRenderingSettings } from "./render-settings";

const disposers: Array<() => void> = [];

afterEach(() => {
  while (disposers.length > 0) disposers.pop()?.();
});

function host(): Scene {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  disposers.push(() => {
    scene.dispose();
    engine.dispose();
  });
  return scene;
}

function tinted(value: number): MaterialDocument {
  const doc = createDefaultMaterialDocument();
  doc.nodes[0]!.properties = { value: [value, 0, 0, 1] };
  return doc;
}

function textureDocument(textureGuid: string): MaterialDocument {
  const doc = createDefaultMaterialDocument();
  doc.nodes.push(
    { id: "texture", type: "param.texture", position: { x: 0, y: 0 }, properties: { name: "Albedo", textureGuid } },
    { id: "uv", type: "input.uv", position: { x: 0, y: 0 }, properties: {} },
    { id: "sample", type: "texture.sample", position: { x: 0, y: 0 }, properties: {} },
  );
  doc.edges = doc.edges.filter((edge) => edge.id !== "e-color-output");
  doc.edges.push(
    { id: "texture-sample", sourceNodeId: "texture", sourcePinId: "out", targetNodeId: "sample", targetPinId: "texture" },
    { id: "uv-sample", sourceNodeId: "uv", sourcePinId: "uv", targetNodeId: "sample", targetPinId: "uv" },
    { id: "sample-output", sourceNodeId: "sample", sourcePinId: "rgb", targetNodeId: "output", targetPinId: "baseColor" },
  );
  return doc;
}

/** Delay the real cache's header measurement, after NullEngine's upload is ready. */
function deferredTextureSource() {
  const source = new Blob([new Uint8Array([5, 6, 7])]);
  const header = source.slice(0, 64 * 1024);
  let finish!: (value: ArrayBuffer) => void;
  const bytes = new Promise<ArrayBuffer>((resolve) => { finish = resolve; });
  const read = vi.spyOn(header, "arrayBuffer").mockReturnValue(bytes);
  const slice = vi.spyOn(source, "slice").mockReturnValue(header);
  disposers.push(() => { finish(new ArrayBuffer(0)); read.mockRestore(); slice.mockRestore(); });
  return { source, finish: () => finish(new ArrayBuffer(0)) };
}

function textureLibrary() {
  const scene = host();
  const cache = new ResourceCache();
  setTestTextureBudget(cache, 16 * 1024 * 1024);
  disposers.push(() => cache.dispose());
  const sources = new Map<string, Uint8Array | Blob>([["first", new Uint8Array([1, 2, 3])]]);
  const leases = new Map<string, ResourceLease<Texture>>();
  const onTextureError = vi.fn();
  const library = new MaterialLibrary({
    acquireTexture: (guid) => {
      const source = sources.get(guid);
      if (!source) return null;
      const lease = acquireMaterialTexture(cache, guid, scene.getEngine(), source)!;
      leases.set(guid, lease);
      return lease;
    },
    textureIdentity: (guid) => sources.has(guid) ? guid : undefined,
    onTextureError,
  });
  disposers.push(() => library.dispose());
  return { scene, cache, sources, leases, library, onTextureError };
}

/**
 * Makes `doc` lower cleanly and fail when Babylon builds it: Screen Size exists in the fragment stage
 * only, and World Position Offset is computed per vertex. The library lowers without validating, so
 * the graph reaches the build.
 */
function failsToBuild(doc: MaterialDocument): void {
  doc.nodes.push({ id: "screen", type: "input.screenSize", position: { x: 0, y: 0 }, properties: {} });
  doc.edges.push({ id: "screen-offset", sourceNodeId: "screen", sourcePinId: "size", targetNodeId: "output", targetPinId: "worldPositionOffset" });
}

describe("material library", () => {
  it("keeps compile-time texture preparation alive when an initial override replaces its binding", async () => {
    const f = textureLibrary();
    const initial = deferredTextureSource();
    f.sources.set("first", initial.source);
    f.sources.set("next", new Uint8Array([4, 5, 6]));
    const acquired = f.library.acquire(f.scene, "material", textureDocument("first"));
    if (!acquired.ok) throw new Error("Material did not compile");
    expect(f.library.setParameter(f.scene, "material", "Albedo", { kind: "texture", textureAssetGuid: "next" })).toBe(true);
    await f.leases.get("next")!.ready;
    initial.finish();
    expect(await acquired.ready).toEqual([]);
    expect(f.library.materialFor(f.scene, "material")).toBe(acquired.material);
    expect((acquired.material.getBlockByName(nodeBlockName(textureDocument("tex"), "sample")) as TextureBlock).texture).toBe(f.leases.get("next")!.resource);
    expect(f.onTextureError).not.toHaveBeenCalled();
  });

  it("waits for the replacement when a texture parameter is replaced while the build prepares it", async () => {
    const f = textureLibrary();
    const obsolete = deferredTextureSource();
    f.sources.set("obsolete", obsolete.source);
    f.sources.set("winner", new Uint8Array([8, 9, 10]));
    const acquired = f.library.acquire(f.scene, "material", textureDocument("first"));
    if (!acquired.ok) throw new Error("Material did not compile");
    expect(f.library.setParameter(f.scene, "material", "Albedo", { kind: "texture", textureAssetGuid: "obsolete" })).toBe(true);
    // Let the compile settle, so the build is waiting on the parameter's texture.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(f.library.setParameter(f.scene, "material", "Albedo", { kind: "texture", textureAssetGuid: "winner" })).toBe(true);
    obsolete.finish();
    expect(await acquired.ready).toEqual([]);
    expect(f.library.materialFor(f.scene, "material")).toBe(acquired.material);
    expect(f.scene.materials).toContain(acquired.material);
    expect((acquired.material.getBlockByName(nodeBlockName(textureDocument("tex"), "sample")) as TextureBlock).texture).toBe(f.leases.get("winner")!.resource);
    expect(f.onTextureError).not.toHaveBeenCalled();
  });

  it("preserves the working texture parameter when native-ready replacement fails delayed admission", async () => {
    const f = textureLibrary();
    const deferred = deferredTextureSource();
    const material = f.library.acquire(f.scene, "material", textureDocument("first"));
    if (!material.ok) throw new Error("Material did not compile");
    await material.ready;
    const sample = material.material.getBlockByName(nodeBlockName(textureDocument("tex"), "sample")) as TextureBlock;
    const working = sample.texture;
    f.sources.set("next", deferred.source);
    setTestTextureBudget(f.cache, f.cache.accountedBytes() + 1);

    expect(f.library.setParameter(f.scene, "material", "Albedo", { kind: "texture", textureAssetGuid: "next" })).toBe(true);
    const next = f.leases.get("next")!;
    expect(next.resource.isReady()).toBe(true);
    expect(sample.texture).toBe(working);
    expect(f.cache.resourceStats().leases).toBe(2);
    deferred.finish();
    await expect(next.ready).rejects.toThrow("byte budget");
    expect(sample.texture).toBe(working);
    expect(working?.isReady()).toBe(true);
    expect(f.library.getParameter(f.scene, "material", "Albedo")).toEqual({ kind: "texture", textureAssetGuid: "first" });
    expect(isDisposedGpuTexture(next.resource)).toBe(true);
    expect(f.cache.resourceStats().leases).toBe(1);
    expect(f.onTextureError).toHaveBeenCalledOnce();
  });

  it("preserves the current texture when resetting its default fails delayed admission", async () => {
    const f = textureLibrary();
    const deferred = deferredTextureSource();
    const material = f.library.acquire(f.scene, "material", textureDocument("first"));
    if (!material.ok) throw new Error("Material did not compile");
    await material.ready;
    const sample = material.material.getBlockByName(nodeBlockName(textureDocument("tex"), "sample")) as TextureBlock;
    f.sources.set("next", new Uint8Array([4, 5, 6]));
    expect(f.library.setParameter(f.scene, "material", "Albedo", { kind: "texture", textureAssetGuid: "next" })).toBe(true);
    await f.leases.get("next")!.ready;
    const working = sample.texture;
    expect(working).toBe(f.leases.get("next")!.resource);
    f.cache.flushUnreferenced();
    f.sources.set("first", deferred.source);
    setTestTextureBudget(f.cache, f.cache.accountedBytes() + 1);

    expect(f.library.resetParameter(f.scene, "material", "Albedo")).toBe(true);
    const reset = f.leases.get("first")!;
    expect(reset.resource.isReady()).toBe(true);
    expect(sample.texture).toBe(working);
    deferred.finish();
    await expect(reset.ready).rejects.toThrow("byte budget");
    expect(sample.texture).toBe(working);
    expect(f.library.getParameter(f.scene, "material", "Albedo")).toEqual({ kind: "texture", textureAssetGuid: "next" });
    expect(f.cache.resourceStats().leases).toBe(1);
  });

  it("ignores a superseded native-ready parameter completion", async () => {
    const f = textureLibrary();
    const deferred = deferredTextureSource();
    const material = f.library.acquire(f.scene, "material", textureDocument("first"));
    if (!material.ok) throw new Error("Material did not compile");
    await material.ready;
    const sample = material.material.getBlockByName(nodeBlockName(textureDocument("tex"), "sample")) as TextureBlock;
    f.sources.set("obsolete", deferred.source);
    f.sources.set("winner", new Uint8Array([8, 9, 10]));
    f.library.setParameter(f.scene, "material", "Albedo", { kind: "texture", textureAssetGuid: "obsolete" });
    f.library.setParameter(f.scene, "material", "Albedo", { kind: "texture", textureAssetGuid: "winner" });
    await f.leases.get("winner")!.ready;
    expect(sample.texture).toBe(f.leases.get("winner")!.resource);
    deferred.finish();
    await expect(f.leases.get("obsolete")!.ready).rejects.toThrow("final owner");
    expect(sample.texture).toBe(f.leases.get("winner")!.resource);
    expect(f.cache.resourceStats().leases).toBe(1);
    expect(f.onTextureError).not.toHaveBeenCalled();
  });

  it("retains the published material generation until its native-ready texture passes admission", async () => {
    const f = textureLibrary();
    const deferred = deferredTextureSource();
    const first = f.library.acquire(f.scene, "material", textureDocument("first"));
    if (!first.ok) throw new Error("Material did not compile");
    await first.ready;
    const mesh = MeshBuilder.CreatePlane("working", {}, f.scene);
    mesh.material = first.material;
    f.sources.set("next", deferred.source);
    setTestTextureBudget(f.cache, f.cache.accountedBytes() + 1);
    const document = textureDocument("next");
    const next = f.library.acquire(f.scene, "material", document);
    if (!next.ok) throw new Error("Replacement did not compile");
    expect(f.leases.get("next")!.resource.isReady()).toBe(true);
    expect(f.library.materialFor(f.scene, "material")).toBe(first.material);
    expect(mesh.material).toBe(first.material);
    deferred.finish();
    expect(await next.ready).toEqual([expect.objectContaining({ message: expect.stringContaining("byte budget") })]);
    expect(f.library.materialFor(f.scene, "material")).toBe(first.material);
    expect(mesh.material).toBe(first.material);
    expect(f.scene.materials).toContain(first.material);
    expect(f.scene.materials).not.toContain(next.material);
    expect(f.cache.resourceStats().leases).toBe(1);
  });

  it("leaves no water variant or texture lease once a deleted Material's water mesh goes", async () => {
    const f = textureLibrary();
    const material = f.library.acquire(f.scene, "material", textureDocument("first"));
    if (!material.ok) throw new Error("Material did not compile");
    expect(await material.ready).toEqual([]);
    const lake = createWaterMesh(f.scene, "lake", normalizeWaterBody({ resolution: 8 }), createDefaultWaterDefinition(), material.material);
    const drawn = lake.material!;
    expect(waterVariantBase(drawn)).toBe(material.material);
    expect(f.scene.materials).toContain(drawn);
    // The Material is deleted while the water mesh still draws it: its water variant goes with it.
    f.library.release(f.scene, "material");
    expect(f.scene.materials).not.toContain(material.material);
    expect(f.scene.materials).not.toContain(drawn);
    lake.dispose();
    await Promise.resolve();
    expect(f.cache.resourceStats().leases).toBe(0);
  });

  it("settles cancelled material preparation without waiting for a pending texture header", async () => {
    const f = textureLibrary();
    const deferred = deferredTextureSource();
    f.sources.set("pending", deferred.source);
    const material = f.library.acquire(f.scene, "material", textureDocument("pending"));
    if (!material.ok) throw new Error("Material did not compile");
    f.library.release(f.scene, "material");
    expect(await material.ready).toEqual([expect.objectContaining({ code: "material.compile.cancelled" })]);
    expect(f.scene.materials).not.toContain(material.material);
    expect(f.cache.resourceStats().leases).toBe(0);
  });

  it("leaves the shaders of a first acquisition to its host", async () => {
    const scene = host();
    const library = new MaterialLibrary();
    disposers.push(() => library.dispose());
    const first = library.acquire(scene, "material", tinted(1));
    if (!first.ok) throw new Error("Expected a compiled material");
    // Resolving a Material binds it at once. Nothing it replaces is on screen, and the host compiles the variants it
    // draws under its final lighting and fog (a load's warm-up, a frame's readiness probe).
    const mesh = MeshBuilder.CreatePlane("bound", {}, scene);
    mesh.material = first.material;
    const compile = vi.spyOn(first.material, "forceCompilationAsync");
    expect(await first.ready).toEqual([]);
    expect(compile).not.toHaveBeenCalled();
    expect(library.materialFor(scene, "material")).toBe(first.material);
  });

  it("retires a first acquisition whose program cannot link, reporting the compiler's log once", async () => {
    const scene = host();
    const onTextureError = vi.fn();
    const library = new MaterialLibrary({ onTextureError });
    disposers.push(() => library.dispose());
    const first = library.acquire(scene, "material", tinted(1));
    if (!first.ok) throw new Error("Expected a compiled material");
    const mesh = MeshBuilder.CreatePlane("bound", {}, scene);
    mesh.material = first.material;
    expect(await first.ready).toEqual([]);
    // Nothing compiled it, so the Engine first fails to link it when a probe or a draw creates its Effect.
    // Babylon keeps the thrown Error's stack as the compile error: the shader log, then JS frames.
    const log = "FRAGMENT SHADER ERROR: 0:12: 'albedo' : undeclared identifier";
    const stack = `Error: ${log}\n    at Effect._processCompilationErrors (http://localhost/index.js:1:1)\n    at Effect._prepareEffect (http://localhost/index.js:2:2)`;
    const effect = { getCompilationError: () => stack } as Effect;
    first.material.onError?.(effect, stack);
    first.material.onError?.(effect, stack);
    await Promise.resolve();
    expect(onTextureError).toHaveBeenCalledTimes(1);
    expect(onTextureError).toHaveBeenCalledWith({ code: "material.compile.failed", message: log, severity: "error" }, "material");
    // The mesh draws the checkerboard instead of waiting forever on a program that cannot draw.
    expect(isMaterialFallback(mesh.material)).toBe(true);
    expect(scene.materials).not.toContain(first.material);
    expect(library.materialFor(scene, "material")).toBeNull();
    const retry = library.acquire(scene, "material", tinted(2));
    expect(retry.ok && retry.material).not.toBe(first.material);
  });

  it.each(["outlineMask", "captureDepth", "shadowDepth"] as const)(
    "retires the generation when its %s program cannot link, naming the program",
    async (kind) => {
      const scene = host();
      const onTextureError = vi.fn();
      const library = new MaterialLibrary({ onTextureError });
      disposers.push(() => library.dispose());
      const first = library.acquire(scene, "material", tinted(1));
      if (!first.ok) throw new Error("Expected a compiled material");
      const mesh = MeshBuilder.CreatePlane("bound", {}, scene);
      mesh.material = first.material;
      await first.ready;
      // The outline, capture and shadow passes each compile their own program; none of them can draw without it.
      const variant = acquireAuthoredMaterialVariant(first.material, kind);
      if (!variant) throw new Error("Expected an authored surface variant");
      expect(await variant.compiled.ready).toEqual([]);
      const log = "FRAGMENT SHADER ERROR: 0:4: undeclared identifier";
      variant.compiled.material.onError?.({ getCompilationError: () => log } as Effect, log);
      await Promise.resolve();
      expect(onTextureError).toHaveBeenCalledTimes(1);
      const [diagnostic] = onTextureError.mock.calls[0] as [{ code: string; message: string }];
      expect(diagnostic.code).toBe("material.compile.failed");
      expect(diagnostic.message).toMatch(/^[A-Za-z ]+ program: FRAGMENT SHADER ERROR/);
      expect(isMaterialFallback(mesh.material)).toBe(true);
      expect(library.materialFor(scene, "material")).toBeNull();
      await variant.release();
    },
  );

  /** Count the NodeMaterials compiled from now on (Babylon's own notification is deferred). */
  function compiles(scene: Scene) {
    const added = vi.spyOn(scene, "addMaterial");
    return () => added.mock.calls.length;
  }

  it("fails a plan whose program could not link at once, until its hash changes", async () => {
    const scene = host();
    const onTextureError = vi.fn();
    const library = new MaterialLibrary({ onTextureError });
    disposers.push(() => library.dispose());
    const first = library.acquire(scene, "material", tinted(1));
    if (!first.ok) throw new Error("Expected a compiled material");
    await first.ready;
    const log = "FRAGMENT SHADER ERROR: 0:2: syntax error";
    first.material.onError?.({ getCompilationError: () => log } as Effect, log);
    await Promise.resolve();
    const compiled = compiles(scene);
    // The Engine would hand a second compile of the same program its failed Effect, with no error to report.
    const again = library.acquire(scene, "material", tinted(1));
    expect(again).toEqual({ ok: false, diagnostics: [{ code: "material.compile.failed", message: log, severity: "error" }] });
    expect(isMaterialFallback(library.resolve(scene, "material", tinted(1)))).toBe(true);
    // Per-component copies compile the same program, so they fail at once too.
    expect(library.acquire(scene, "material", tinted(1), { instanceKey: "actor" }).ok).toBe(false);
    expect(compiled()).toBe(0);
    expect(onTextureError).toHaveBeenCalledTimes(1);
    expect(library.acquire(scene, "material", tinted(2)).ok).toBe(true);
    expect(compiled()).toBe(1);
  });

  it("remembers that a Material's texture is missing until the texture arrives, where the hash carries its identity", () => {
    const scene = host();
    let fingerprint: string | undefined = undefined;
    const asked: string[] = [];
    const library = new MaterialLibrary({
      onTextureError: vi.fn(),
      textureIdentity: () => fingerprint,
      acquireTexture: (guid) => { asked.push(guid); return null; },
    });
    disposers.push(() => library.dispose());
    const doc = textureDocument("tex-1");
    const first = library.acquire(scene, "material", doc);
    expect(first.ok).toBe(false);
    const attempts = asked.length;
    expect(attempts).toBeGreaterThan(0);

    // Each further mesh that asks gets the failure without another build.
    const again = library.acquire(scene, "material", doc);
    expect(again.ok).toBe(false);
    expect(library.resolve(scene, "material", doc)).toBeNull();
    expect(asked).toHaveLength(attempts);

    // The texture's bytes arrive: a new generation, built again.
    fingerprint = "bytes-1";
    library.acquire(scene, "material", doc);
    expect(asked.length).toBeGreaterThan(attempts);
  });

  /** A bound Material whose program the Engine cannot link, retired and latched. */
  async function latchedFailure() {
    const scene = host();
    const library = new MaterialLibrary({ onTextureError: vi.fn() });
    disposers.push(() => library.dispose());
    new PointLight("key", new Vector3(0, 1, 0), scene);
    const first = library.acquire(scene, "material", tinted(1));
    if (!first.ok) throw new Error("Expected a compiled material");
    await first.ready;
    const log = "VERTEX SHADER ERROR: 0:3: too many varying variables";
    first.material.onError?.({ getCompilationError: () => log } as Effect, log);
    await Promise.resolve();
    expect(library.acquire(scene, "material", tinted(1)).ok).toBe(false);
    return { scene, library };
  }

  it("keeps a failed plan latched through a lighting refresh that changes no light", async () => {
    const { scene, library } = await latchedFailure();
    // Retiring the Material is itself a refresh of the Scene's lighting.
    syncSceneLighting(scene);
    expect(library.acquire(scene, "material", tinted(1)).ok).toBe(false);
  });

  it("compiles a failed plan again once the Scene's lights change", async () => {
    const { scene, library } = await latchedFailure();
    // A varying or uniform limit is hit by the lights the receivers bind: the same plan may link without one.
    scene.lights[0]!.dispose();
    syncSceneLighting(scene);
    expect(library.acquire(scene, "material", tinted(1)).ok).toBe(true);
  });

  it("compiles a failed plan again once a shadow map changes what its receivers bind", async () => {
    const { scene, library } = await latchedFailure();
    invalidateShadowReceiverHandoffs(scene);
    expect(library.acquire(scene, "material", tinted(1)).ok).toBe(true);
  });

  it("forgets failed plans on request without touching the published generations", async () => {
    const { scene, library } = await latchedFailure();
    const other = library.acquire(scene, "other", tinted(3));
    if (!other.ok) throw new Error("Expected a compiled material");
    await other.ready;
    library.forgetFailures(scene);
    expect(library.acquire(scene, "material", tinted(1)).ok).toBe(true);
    expect(library.materialFor(scene, "other")).toBe(other.material);
  });

  it("retires an adopted instance that cannot link, under its component's key", async () => {
    const scene = host();
    const onTextureError = vi.fn();
    const library = new MaterialLibrary({ onTextureError });
    disposers.push(() => library.dispose());
    const staged = library.acquire(scene, "material", tinted(1), { instanceKey: "runtime-edit:1" });
    if (!staged.ok) throw new Error("Expected a compiled material");
    await staged.ready;
    const mesh = MeshBuilder.CreatePlane("bound", {}, scene);
    mesh.material = staged.material;
    library.adoptPreparedInstance(scene, "material", "runtime-edit:1", "slot|component", staged.material).commit();
    // A define change after the commit (a new shadow caster) makes the Engine link the program again, and it fails.
    const log = "VERTEX SHADER ERROR: 0:3: too many varying variables";
    staged.material.onError?.({ getCompilationError: () => log } as Effect, log);
    await Promise.resolve();
    expect(onTextureError).toHaveBeenCalledTimes(1);
    expect(isMaterialFallback(mesh.material)).toBe(true);
    expect(library.materialFor(scene, "material", { instanceKey: "slot|component" })).toBeNull();
  });

  it("compiles a plan that failed again once its dependencies are marked dirty", async () => {
    const scene = host();
    const library = new MaterialLibrary({ onTextureError: vi.fn() });
    disposers.push(() => library.dispose());
    const first = library.acquire(scene, "material", tinted(1));
    if (!first.ok) throw new Error("Expected a compiled material");
    await first.ready;
    first.material.onError?.({ getCompilationError: () => "ERROR: 0:1" } as Effect, "ERROR: 0:1");
    await Promise.resolve();
    expect(library.acquire(scene, "material", tinted(1)).ok).toBe(false);
    library.markDirty();
    expect(library.acquire(scene, "material", tinted(1)).ok).toBe(true);
  });

  it("fails a replacement that failed to build at once, drawing the checkerboard instead", async () => {
    const scene = host();
    const library = new MaterialLibrary();
    disposers.push(() => library.dispose());
    const first = library.acquire(scene, "material", tinted(1));
    if (!first.ok) throw new Error("Expected a compiled material");
    await first.ready;
    const invalid = tinted(0.2);
    failsToBuild(invalid);
    const failed = library.acquire(scene, "material", invalid);
    const diagnostics = failed.ok ? await failed.ready : failed.diagnostics;
    expect(diagnostics.length).toBeGreaterThan(0);
    const compiled = compiles(scene);
    expect(library.acquire(scene, "material", invalid)).toEqual({ ok: false, diagnostics });
    expect(isMaterialFallback(library.resolve(scene, "material", invalid))).toBe(true);
    expect(compiled()).toBe(0);
  });

  it("tries a replacement again after its warm-up only stalled", async () => {
    const scene = host();
    const library = new MaterialLibrary();
    disposers.push(() => library.dispose());
    const first = library.acquire(scene, "material", tinted(1));
    if (!first.ok) throw new Error("Expected a compiled material");
    await first.ready;
    const mesh = MeshBuilder.CreatePlane("shown", {}, scene);
    mesh.material = first.material;
    const next = library.acquire(scene, "material", tinted(2));
    if (!next.ok) throw new Error("Expected the replacement material");
    vi.spyOn(next.material, "forceCompilationAsync").mockRejectedValue(new MaterialCompileStalled());
    expect(await next.ready).toEqual([{ code: "material.compile.stalled", message: "The Material's shader took too long to compile. Simplify the Material, or reopen it.", severity: "error" }]);
    // Nothing finished linking for its whole bound, which says nothing about the program.
    expect(library.acquire(scene, "material", tinted(2)).ok).toBe(true);
  });

  it("warns about a retired Material when its host takes no diagnostics", async () => {
    const scene = host();
    const library = new MaterialLibrary();
    disposers.push(() => library.dispose());
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const first = library.acquire(scene, "material", tinted(1));
      if (!first.ok) throw new Error("Expected a compiled material");
      await first.ready;
      const log = "VERTEX SHADER ERROR: 0:3: syntax error";
      first.material.onError?.({ getCompilationError: () => log } as Effect, log);
      await Promise.resolve();
      expect(warn).toHaveBeenCalledWith(expect.stringContaining(log));
    } finally { warn.mockRestore(); }
  });

  it("keeps a retired generation's holders accounted, so a stale release spares its successor", async () => {
    const scene = host();
    const library = new MaterialLibrary({ onTextureError: vi.fn() });
    disposers.push(() => library.dispose());
    const first = library.acquire(scene, "material", tinted(1));
    if (!first.ok) throw new Error("Expected a compiled material");
    await first.ready;
    first.material.onError?.({ getCompilationError: () => "ERROR: 0:1" } as Effect, "ERROR: 0:1");
    await Promise.resolve();
    expect(library.materialFor(scene, "material")).toBeNull();
    // The Scene resolves the key again, while the first holder still has to release its reference.
    const again = library.acquire(scene, "material", tinted(2));
    if (!again.ok) throw new Error("Expected a fresh generation");
    await again.ready;
    library.release(scene, "material");
    expect(library.materialFor(scene, "material")).toBe(again.material);
    library.release(scene, "material");
    expect(library.materialFor(scene, "material")).toBeNull();
  });

  it("retires every material that shares a program the Engine cannot link", async () => {
    const scene = host();
    const onTextureError = vi.fn();
    const library = new MaterialLibrary({ onTextureError });
    disposers.push(() => library.dispose());
    const root = library.acquire(scene, "material", tinted(1));
    const instance = library.acquire(scene, "material", tinted(1), { instanceKey: "actor" });
    if (!root.ok || !instance.ok) throw new Error("Expected compiled materials");
    const rootMesh = MeshBuilder.CreatePlane("root", {}, scene);
    const instanceMesh = MeshBuilder.CreatePlane("instance", {}, scene);
    rootMesh.material = root.material;
    instanceMesh.material = instance.material;
    await Promise.all([root.ready, instance.ready]);
    expect(instance.material.buildId).toBe(root.material.buildId);
    // The Engine creates one Effect for both and hands only its first requester's `onError` the failure, then
    // raises it for the Engine.
    const log = "FRAGMENT SHADER ERROR: 0:7: syntax error";
    const effect = { name: { vertex: `nodeMaterial${root.material.buildId}` }, getCompilationError: () => log } as unknown as Effect;
    root.material.onError?.(effect, log);
    scene.getEngine().onEffectErrorObservable.notifyObservers({ effect, errors: log });
    await Promise.resolve();
    expect(isMaterialFallback(rootMesh.material)).toBe(true);
    expect(isMaterialFallback(instanceMesh.material)).toBe(true);
    // One Material, one report, however many copies of it failed.
    expect(onTextureError).toHaveBeenCalledTimes(1);
    expect(library.materialFor(scene, "material", { instanceKey: "actor" })).toBeNull();
  });

  it("warms a first acquisition for its bound meshes when its host captures right after, failing with the compiler's log", async () => {
    const scene = host();
    const library = new MaterialLibrary({ warmFirstAcquisition: true });
    disposers.push(() => library.dispose());
    const first = library.acquire(scene, "material", tinted(1));
    if (!first.ok) throw new Error("Expected a compiled material");
    const mesh = MeshBuilder.CreatePlane("bound", {}, scene);
    mesh.material = first.material;
    const log = "FRAGMENT SHADER ERROR: 0:9: undeclared identifier";
    // Babylon rejects a failed compile with the shader log itself, a string.
    const compile = vi.spyOn(first.material, "forceCompilationAsync").mockRejectedValue(log);
    expect(await first.ready).toEqual([{ code: "material.compile.failed", message: log, severity: "error" }]);
    expect(compile).toHaveBeenCalledWith(mesh);
  });

  it("compiles a replacement for the instances of its meshes too, before they draw it", async () => {
    const scene = host(), library = new MaterialLibrary();
    disposers.push(() => library.dispose());
    const first = library.acquire(scene, "mat-1", tinted(1)), mesh = MeshBuilder.CreateBox("box", {}, scene);
    if (!first.ok) throw new Error("Expected a compiled material");
    await first.ready;
    mesh.material = first.material;
    mesh.createInstance("copy");
    const compile = vi.spyOn(NodeMaterial.prototype, "forceCompilationAsync");
    disposers.push(() => compile.mockRestore());
    const second = library.acquire(scene, "mat-1", tinted(0.5));
    if (!second.ok) throw new Error("Expected a compiled material");
    await second.ready;
    expect(mesh.material).toBe(second.material);
    expect(compile.mock.calls.map(([target, options]) => [target, options?.useInstances === true])).toEqual([[mesh, false], [mesh, true]]);
  });

  it("compiles a replacement for its meshes while the published generation stays bound", async () => {
    const scene = host();
    const library = new MaterialLibrary();
    disposers.push(() => library.dispose());
    const first = library.acquire(scene, "material", tinted(1));
    if (!first.ok) throw new Error("Expected a compiled material");
    await first.ready;
    const mesh = MeshBuilder.CreatePlane("shown", {}, scene);
    mesh.material = first.material;
    const next = library.acquire(scene, "material", tinted(2));
    if (!next.ok) throw new Error("Expected the replacement material");
    let boundWhileCompiling: Material | null = null;
    const compile = vi.spyOn(next.material, "forceCompilationAsync").mockImplementation(async () => {
      boundWhileCompiling = mesh.material;
    });
    expect(await next.ready).toEqual([]);
    expect(compile).toHaveBeenCalledWith(mesh);
    expect(boundWhileCompiling).toBe(first.material);
    expect(mesh.material).toBe(next.material);
  });

  it("gives a 2D component its fallback look when its Material is edited out of the User Interface domain", async () => {
    const scene = host();
    const library = new MaterialLibrary();
    disposers.push(() => library.dispose());
    const first = library.acquire(scene, "material", createDefaultMaterialDocument("Widget", "ui"));
    if (!first.ok) throw new Error("Expected a compiled material");
    await first.ready;
    const component = MeshBuilder.CreatePlane("2d-material", {}, scene);
    applyUserInterfaceFallback(component);
    component.material = first.material;
    const other = MeshBuilder.CreatePlane("other", {}, scene);
    other.material = first.material;
    const next = library.acquire(scene, "material", createDefaultMaterialDocument("Widget"));
    if (!next.ok) throw new Error("Expected the replacement material");
    expect(await next.ready).toEqual([]);
    expect(isUnlitMaterial(component.material)).toBe(true);
    expect(other.material).toBe(next.material);
  });

  it("retains the displayed material while dependencies are marked dirty", async () => {
    const scene = host();
    const library = new MaterialLibrary();
    disposers.push(() => library.dispose());
    const first = library.acquire(scene, "material", tinted(1));
    if (!first.ok) throw new Error("Expected a compiled material");
    await first.ready;
    expect(library.isCompiled(scene, "material", tinted(1))).toBe(true);
    library.markDirty();
    expect(library.materialFor(scene, "material")).toBe(first.material);
    expect(library.isCompiled(scene, "material", tinted(1))).toBe(false);
    library.release(scene, "material");
    expect(scene.materials).not.toContain(first.material);
  });
  it("draws the checkerboard when an edit does not compile, and the Material again once it does", async () => {
    const scene = host();
    const library = new MaterialLibrary();
    disposers.push(() => library.dispose());
    const first = library.acquire(scene, "material", tinted(1));
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(await first.ready).toEqual([]);
    const shown = MeshBuilder.CreatePlane("shown", {}, scene);
    shown.material = first.material;
    const invalid = tinted(0.2);
    failsToBuild(invalid);
    const replacement = library.acquire(scene, "material", invalid);
    if (replacement.ok) expect((await replacement.ready).length).toBeGreaterThan(0);
    expect(isMaterialFallback(shown.material)).toBe(true);
    // Its unlit variant, on a Scene Layer, fails apart and waits for its own fix.
    const layered = MeshBuilder.CreatePlane("layered", {}, scene);
    layered.material = library.resolve(scene, "material", invalid, { unlit: true });
    expect(isMaterialFallback(layered.material)).toBe(true);
    expect(scene.materials).not.toContain(first.material);
    const fixed = library.acquire(scene, "material", tinted(0.4));
    if (!fixed.ok) throw new Error("Expected the fixed material");
    vi.spyOn(fixed.material, "forceCompilationAsync").mockResolvedValue();
    expect(await fixed.ready).toEqual([]);
    expect(shown.material).toBe(fixed.material);
    expect(isMaterialFallback(layered.material)).toBe(true);
  });

  it.each(["surface", "landscape", "decal", "ui", "text", "particle"] as const)("draws a checkerboard for a %s Material whose graph has an error", async (domain) => {
    const scene = host();
    const onMaterialFailure = vi.fn();
    const library = new MaterialLibrary({ onMaterialFailure });
    disposers.push(() => library.dispose());
    const broken = createDefaultMaterialDocument("Broken", domain);
    broken.nodes = [...broken.nodes, { id: "bogus", type: "math.doesNotExist", position: { x: 0, y: 0 }, properties: {} }];
    const drawn = library.resolve(scene, "broken", broken);
    expect(isMaterialFallback(drawn)).toBe(true);
    // Every object that asks draws the same one, a private copy one of its own of that build, and the Material is reported once.
    expect(library.resolve(scene, "broken", broken)).toBe(drawn);
    const own = library.resolve(scene, "broken", broken, { instanceKey: "actor" })!;
    expect([isMaterialFallback(own), library.resolve(scene, "broken", broken, { instanceKey: "actor" }) === own, own === drawn]).toEqual([true, true, domain === "particle"]);
    expect([own.metadata.materialDomain, own.attachedBlocks[0]]).toEqual([drawn!.metadata.materialDomain, drawn!.attachedBlocks[0]]);
    expect(onMaterialFailure).toHaveBeenCalledTimes(1);
    expect(onMaterialFailure).toHaveBeenCalledWith("broken", [expect.objectContaining({ nodeId: "bogus" })]);
    // It takes the place of a Material of its Domain: a 2D component, a 2D Text or a decal accepts it.
    expect(drawn!.metadata.materialDomain).toBe(domain === "landscape" ? "surface" : domain);
    await vi.waitFor(() => expect(drawn!.buildIsInProgress).toBe(false));
    expect(own.buildId).toBe(drawn!.buildId);
  });

  it("skips a Post-Process Material that does not compile rather than covering the game", () => {
    const scene = host();
    const library = new MaterialLibrary();
    disposers.push(() => library.dispose());
    const broken = createDefaultMaterialDocument("Broken", "postProcess");
    broken.nodes = [...broken.nodes, { id: "bogus", type: "math.doesNotExist", position: { x: 0, y: 0 }, properties: {} }];
    expect(library.resolve(scene, "broken", broken)).toBeNull();
  });
  it("compiles a material document for a scene", () => {
    const scene = host();
    const library = new MaterialLibrary();
    disposers.push(() => library.dispose());
    const result = library.acquire(scene, "mat-1", tinted(1));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.material.getClassName()).toBe("NodeMaterial");
  });

  it("recompiles when the cached material was disposed without release", () => {
    const scene = host();
    const library = new MaterialLibrary();
    disposers.push(() => library.dispose());
    const first = library.acquire(scene, "mat-1", tinted(1));
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    first.material.dispose();
    expect(library.materialFor(scene, "mat-1")).toBeNull();
    expect(library.isCompiled(scene, "mat-1", tinted(1))).toBe(false);
    const second = library.acquire(scene, "mat-1", tinted(1));
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.material).not.toBe(first.material);
    expect(scene.materials).toContain(second.material);
    expect(scene.materials).not.toContain(first.material);
  });

  it("invalidates cached materials so the next acquire rebuilds them", () => {
    const scene = host();
    const library = new MaterialLibrary();
    disposers.push(() => library.dispose());
    const first = library.acquire(scene, "mat-1", tinted(1));
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    library.invalidate();
    expect(scene.materials).not.toContain(first.material);
    const second = library.acquire(scene, "mat-1", tinted(1));
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.material).not.toBe(first.material);
    expect(scene.materials).toContain(second.material);
  });

  it("reuses one compiled material for the same graph in the same scene", () => {
    const scene = host();
    const library = new MaterialLibrary();
    disposers.push(() => library.dispose());
    const first = library.acquire(scene, "mat-1", tinted(1));
    const second = library.acquire(scene, "mat-1", tinted(1));
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(second.material).toBe(first.material);
  });

  it("validates a resolved plan before taking a cached material reference", () => {
    const scene = host();
    const library = new MaterialLibrary();
    disposers.push(() => library.dispose());
    const document = tinted(1);
    const first = library.acquire(scene, "material", document);
    if (!first.ok) throw new Error("Expected a compiled material");
    const denied = library.acquire(scene, "material", document, {
      validatePlan: (plan) => {
        expect(plan.hash).toBe(first.plan.hash);
        return { severity: "error", code: "material.capability", message: "Buffer unavailable" };
      },
    });
    expect(denied).toEqual({ ok: false, diagnostics: [expect.objectContaining({ message: "Buffer unavailable" })] });
    library.release(scene, "material");
    expect(library.materialFor(scene, "material")).toBeNull();
    expect(scene.materials).not.toContain(first.material);
  });

  it("retires only the replaced asset for an owner while preserving its pending successor", async () => {
    const scene = host();
    const library = new MaterialLibrary();
    disposers.push(() => library.dispose());
    const previous = library.acquire(scene, "old", tinted(1), { instanceKey: "actor" });
    const unrelated = library.acquire(scene, "old", tinted(1), { instanceKey: "other-actor" });
    if (!previous.ok || !unrelated.ok) throw new Error("Expected initial private materials");
    await Promise.all([previous.ready, unrelated.ready]);
    const successor = library.acquire(scene, "next", tinted(0.25), { instanceKey: "actor" });
    const obsolete = library.acquire(scene, "old", tinted(0.5), { instanceKey: "actor" });
    if (!successor.ok || !obsolete.ok) throw new Error("Expected pending private materials");

    library.releaseInstance("actor", "old");
    expect(await obsolete.ready).toEqual([expect.objectContaining({ code: "material.compile.cancelled" })]);
    expect(await successor.ready).toEqual([]);
    expect(scene.materials).not.toContain(previous.material);
    expect(scene.materials).not.toContain(obsolete.material);
    expect(library.materialFor(scene, "next", { instanceKey: "actor" })).toBe(successor.material);
    expect(library.materialFor(scene, "old", { instanceKey: "other-actor" })).toBe(unrelated.material);

    library.releaseInstance("actor");
    expect(scene.materials).not.toContain(successor.material);
    expect(scene.materials).toContain(unrelated.material);
  });

  it("recompiles when the graph content changes", () => {
    const scene = host();
    const library = new MaterialLibrary();
    disposers.push(() => library.dispose());
    const first = library.acquire(scene, "mat-1", tinted(1));
    const second = library.acquire(scene, "mat-1", tinted(0.25));
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(second.material).not.toBe(first.material);
  });

  it("moves meshes from a superseded unpublished build to its replacement", async () => {
    const scene = host();
    const library = new MaterialLibrary();
    disposers.push(() => library.dispose());
    const mesh = MeshBuilder.CreateBox("box", {}, scene);
    const first = library.resolve(scene, "material", tinted(1));
    if (!first) throw new Error("Expected a pending material");
    mesh.material = first;
    const second = library.resolve(scene, "material", tinted(0.25));
    expect(second).not.toBe(first);
    expect(mesh.material).toBe(second);
    expect(scene.materials).not.toContain(first);
    const ready = library.acquire(scene, "material", tinted(0.25));
    if (!ready.ok) throw new Error("Expected the replacement material");
    expect(await ready.ready).toEqual([]);
    expect(library.materialFor(scene, "material")).toBe(second);
    library.release(scene, "material");
    library.release(scene, "material");
    expect(scene.materials).not.toContain(second);
  });

  it("cancels pending builds for every variant of an asset", async () => {
    const scene = host();
    const library = new MaterialLibrary();
    disposers.push(() => library.dispose());
    const unlit = library.acquire(scene, "material", tinted(1), { unlit: true });
    const instance = library.acquire(scene, "material", tinted(1), { instanceKey: "actor" });
    const other = library.acquire(scene, "other", tinted(1), { unlit: true });
    if (!unlit.ok || !instance.ok || !other.ok) throw new Error("Expected pending materials");
    library.cancelPending(scene, "material");
    expect(await unlit.ready).toEqual([expect.objectContaining({ code: "material.compile.cancelled" })]);
    expect(await instance.ready).toEqual([expect.objectContaining({ code: "material.compile.cancelled" })]);
    expect(scene.materials).not.toContain(unlit.material);
    expect(scene.materials).not.toContain(instance.material);
    expect(await other.ready).toEqual([]);
  });

  it("recompiles the same graph when its material functions change", () => {
    const scene = host();
    const boosted = createDefaultMaterialFunctionDocument("Tint");
    boosted.nodes.push({ id: "boost", type: "math.multiply", position: { x: 0, y: 0 }, properties: {} });
    boosted.edges = [
      { id: "e-in-boost", sourceNodeId: "inputs", sourcePinId: "in_value", targetNodeId: "boost", targetPinId: "a" },
      { id: "e-boost-out", sourceNodeId: "boost", sourcePinId: "out", targetNodeId: "outputs", targetPinId: "out_value" },
    ];
    let functions: Record<string, MaterialFunctionDocument> = { tint: createDefaultMaterialFunctionDocument("Tint") };
    const library = new MaterialLibrary({ functions: () => functions });
    disposers.push(() => library.dispose());
    const doc = createDefaultMaterialDocument();
    doc.nodes.push({ id: "call", type: "function.call", position: { x: 0, y: 0 }, properties: { functionGuid: "tint" } });
    doc.edges = [
      { id: "e-color-call", sourceNodeId: "baseColor", sourcePinId: "out", targetNodeId: "call", targetPinId: "in_value" },
      { id: "e-call-out", sourceNodeId: "call", sourcePinId: "out_value", targetNodeId: "output", targetPinId: "baseColor" },
    ];
    const first = library.acquire(scene, "mat-1", doc);
    if (!first.ok) throw new Error("Expected a compiled material");
    expect(library.isCompiled(scene, "mat-1", doc)).toBe(true);
    functions = { tint: boosted };
    expect(library.isCompiled(scene, "mat-1", doc)).toBe(false);
    const second = library.acquire(scene, "mat-1", doc);
    if (!second.ok) throw new Error("Expected a compiled material");
    expect(second.material).not.toBe(first.material);
  });

  it("reports a generation another Scene on the Engine prepared as needing no native work once its textures are ready", async () => {
    const editor = host();
    const play = new Scene(editor.getEngine());
    disposers.push(() => play.dispose());
    let textureReady = false;
    const cache = new ResourceCache();
    setTestTextureBudget(cache, 16 * 1024 * 1024);
    disposers.push(() => cache.dispose());
    const library = new MaterialLibrary({
      acquireTexture: (guid, owner) => acquireMaterialTexture(cache, guid, owner.getEngine(), new Uint8Array([1, 2, 3])),
      textureReady: () => textureReady,
    });
    disposers.push(() => library.dispose());
    const plain = tinted(0.25);
    const sampled = textureDocument("albedo");
    // Nothing prepared yet: a first acquisition anywhere queues.
    expect(library.isPreparedOnEngine(play, "plain", plain)).toBe(false);
    const built = library.acquire(editor, "plain", plain);
    if (!built.ok) throw new Error("Expected a compiled material");
    expect(await built.ready).toEqual([]);
    // Prepared in the editor's Scene: the Play Scene's build reuses the Engine's program.
    expect(library.isCompiled(play, "plain", plain)).toBe(false);
    expect(library.isPreparedOnEngine(play, "plain", plain)).toBe(true);
    // Another generation (an edit) and another shading variant were never prepared.
    expect(library.isPreparedOnEngine(play, "plain", tinted(0.5))).toBe(false);
    expect(library.isPreparedOnEngine(play, "plain", plain, { unlit: true })).toBe(false);
    // A sampled texture the Engine has not uploaded still needs native work.
    const sampledBuilt = library.acquire(editor, "sampled", sampled);
    if (!sampledBuilt.ok) throw new Error("Expected a compiled material");
    expect(await sampledBuilt.ready).toEqual([]);
    expect(library.isPreparedOnEngine(play, "sampled", sampled)).toBe(false);
    textureReady = true;
    expect(library.isPreparedOnEngine(play, "sampled", sampled)).toBe(true);
    // A separate Engine shares nothing.
    const other = host();
    expect(library.isPreparedOnEngine(other, "plain", plain)).toBe(false);
  });

  it("recompiles a material document its host replaced with an edited one", () => {
    const scene = host();
    const library = new MaterialLibrary();
    disposers.push(() => library.dispose());
    const doc = createDefaultMaterialDocument();
    doc.nodes.push({ id: "tint", type: "const.vec3", position: { x: 0, y: 0 }, properties: { value: [1, 0, 0] } });
    const first = library.acquire(scene, "mat-1", doc);
    if (!first.ok) throw new Error("Expected a compiled material");
    expect(library.isCompiled(scene, "mat-1", doc)).toBe(true);
    const edited: MaterialDocument = { ...doc, edges: [
      ...doc.edges.filter((edge) => !(edge.targetNodeId === "output" && edge.targetPinId === "baseColor")),
      { id: "e-tint-out", sourceNodeId: "tint", sourcePinId: "out", targetNodeId: "output", targetPinId: "baseColor" },
    ] };
    const plan = library.planFor(scene, edited);
    expect(plan.ok && first.ok && plan.plan.hash !== first.plan.hash).toBe(true);
    expect(library.isCompiled(scene, "mat-1", edited)).toBe(false);
    const second = library.acquire(scene, "mat-1", edited);
    if (!second.ok) throw new Error("Expected a compiled material");
    expect(second.material).not.toBe(first.material);
    expect(second.plan).toBe(plan.ok && plan.plan);
  });

  it("resolves the last published generation while an edit recompiles", async () => {
    const scene = host();
    const library = new MaterialLibrary();
    disposers.push(() => library.dispose());
    const doc = createDefaultMaterialDocument();
    doc.nodes.push({ id: "tint", type: "const.vec3", position: { x: 0, y: 0 }, properties: { value: [1, 0, 0] } });
    const pending = library.resolve(scene, "mat-1", doc);
    if (!pending) throw new Error("Expected a pending material");
    const acquired = library.acquire(scene, "mat-1", doc);
    if (!acquired.ok) throw new Error("Expected the pending material");
    await acquired.ready;
    expect(library.resolve(scene, "mat-1", doc)).toBe(pending);
    const edited: MaterialDocument = { ...doc, edges: [
      ...doc.edges.filter((edge) => !(edge.targetNodeId === "output" && edge.targetPinId === "baseColor")),
      { id: "e-tint-out", sourceNodeId: "tint", sourcePinId: "out", targetNodeId: "output", targetPinId: "baseColor" },
    ] };
    // The edit recompiles; the last published generation stays bound.
    expect(library.resolve(scene, "mat-1", edited)).toBe(pending);
    const replacement = library.acquire(scene, "mat-1", edited);
    if (!replacement.ok) throw new Error("Expected the edited material to compile");
    await replacement.ready;
    const settled = library.resolve(scene, "mat-1", edited);
    expect(settled).toBe(replacement.material);
    expect(settled).not.toBe(pending);
    expect(isMaterialFallback(library.resolve(scene, "missing", { ...doc, nodes: [], edges: [] }))).toBe(true);
  });

  it("compiles a Material Instance as its own material on its root Material's GPU program", async () => {
    const scene = host();
    const library = new MaterialLibrary();
    const root = createDefaultMaterialDocument();
    root.nodes.push({ id: "tint", type: "param.color", position: { x: 0, y: 0 }, properties: { name: "Tint", value: [1, 1, 1, 1] } });
    root.edges = [{ id: "tint-base", sourceNodeId: "tint", sourcePinId: "rgb", targetNodeId: "output", targetPinId: "baseColor" }];
    const instance = materializeMaterialInstance(root, "root", { Tint: { kind: "color", value: [1, 0, 0, 1] } });
    const parent = library.acquire(scene, "root", root);
    const child = library.acquire(scene, "inst", instance);
    if (!parent.ok || !child.ok) throw new Error("acquire failed");
    expect(await parent.ready).toEqual([]);
    expect(await child.ready).toEqual([]);
    expect(child.material).not.toBe(parent.material);
    expect(child.material.name).toBe("material:inst");
    expect(child.material.buildId).toBe(parent.material.buildId);
    expect(library.getParameter(scene, "inst", "Tint")).toEqual({ kind: "color", value: [1, 0, 0, 1] });
    expect(library.getParameter(scene, "root", "Tint")).toEqual({ kind: "color", value: [1, 1, 1, 1] });
  });

  it("draws two Material assets of one graph with one GPU program, each with its own values", async () => {
    const scene = host();
    const library = new MaterialLibrary();
    disposers.push(() => library.dispose());
    const asset = (ids: string, tint: number[]) => {
      const doc = createDefaultMaterialDocument();
      doc.nodes.push({ id: `${ids}tint`, type: "param.color", position: { x: 0, y: 0 }, properties: { name: "Tint", value: tint } });
      doc.nodes = doc.nodes.map((node) => node.type === "output.surface" ? { ...node, id: `${ids}output` } : node);
      doc.edges = [{ id: "tint-base", sourceNodeId: `${ids}tint`, sourcePinId: "rgb", targetNodeId: `${ids}output`, targetPinId: "baseColor" }];
      return doc;
    };
    const [brick, moss] = [library.acquire(scene, "brick", asset("", [0.6, 0.2, 0.1, 1])), library.acquire(scene, "moss", asset("imported_", [0.1, 0.5, 0.2, 1]))];
    if (!brick.ok || !moss.ok) throw new Error("acquire failed");
    expect([await brick.ready, await moss.ready]).toEqual([[], []]);
    expect([brick.material.name, moss.material.name]).toEqual(["material:brick", "material:moss"]);
    expect(moss.material.buildId).toBe(brick.material.buildId);
    const meshes = [brick, moss].map((acquired, index) => {
      const mesh = MeshBuilder.CreateBox(`wall-${index}`, {}, scene);
      mesh.material = acquired.material;
      return mesh;
    });
    await brick.material.forceCompilationAsync(meshes[0]!);
    await moss.material.forceCompilationAsync(meshes[1]!);
    expect(meshes[1]!.subMeshes[0]!.effect).toBe(meshes[0]!.subMeshes[0]!.effect);
    expect(library.getParameter(scene, "moss", "Tint")).toEqual({ kind: "color", value: [0.1, 0.5, 0.2, 1] });
    expect(library.getParameter(scene, "brick", "Tint")).toEqual({ kind: "color", value: [0.6, 0.2, 0.1, 1] });
  });

  it("always compiles Material-mode library entries reading the Material record, leaving Post-Process plain", async () => {
    const scene = host();
    const library = new MaterialLibrary();
    disposers.push(() => library.dispose());
    const doc = createDefaultMaterialDocument();
    doc.nodes.push({ id: "grit", type: "param.float", position: { x: 0, y: 0 }, properties: { name: "Grit", value: [0.3] } });
    doc.edges.push({ id: "e-grit", sourceNodeId: "grit", sourcePinId: "out", targetNodeId: "output", targetPinId: "roughness" });
    const acquired = library.acquire(scene, "grit", doc, { instanceKey: "1|body" });
    if (!acquired.ok) throw new Error("acquire failed");
    expect(await acquired.ready).toEqual([]);
    library.setParameter(scene, "grit", "Grit", { kind: "float", value: 0.8 }, { instanceKey: "1|body" });
    expect(acquired.material.compiledShaders).toContain("uniform HapticMaterial");
    expect(library.getParameter(scene, "grit", "Grit", { instanceKey: "1|body" })).toEqual({ kind: "float", value: 0.8 });
    expect(worldDebugFingerprint(scene)).toBe("none");
    // A Post-Process Material never reads the record.
    const grade = createDefaultMaterialDocument("Grade", "postProcess");
    const pass = library.acquire(scene, "grade", grade);
    if (!pass.ok) throw new Error("acquire failed");
    expect(await pass.ready).toEqual([]);
    expect(pass.material.compiledShaders).not.toContain("HapticMaterial");
  });

  it("never shares one material instance across two scenes", () => {
    const first = host();
    const second = host();
    const library = new MaterialLibrary();
    disposers.push(() => library.dispose());
    const a = library.acquire(first, "mat-1", tinted(1));
    const b = library.acquire(second, "mat-1", tinted(1));
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    expect(a.material).not.toBe(b.material);
  });

  it("keeps a PBR compile next to an unlit overlay compile for the same guid", () => {
    const scene = host();
    const library = new MaterialLibrary();
    disposers.push(() => library.dispose());
    const pbr = library.acquire(scene, "mat-1", tinted(1));
    const unlit = library.acquire(scene, "mat-1", tinted(1), { unlit: true });
    expect(pbr.ok && unlit.ok).toBe(true);
    if (!pbr.ok || !unlit.ok) return;
    expect(unlit.material).not.toBe(pbr.material);
    expect(library.materialFor(scene, "mat-1")).toBe(pbr.material);
    expect(library.materialFor(scene, "mat-1", { unlit: true })).toBe(
      unlit.material,
    );
  });

  it("keeps a material alive until the last reference is released", () => {
    const scene = host();
    const library = new MaterialLibrary();
    disposers.push(() => library.dispose());
    const result = library.acquire(scene, "mat-1", tinted(1));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    library.acquire(scene, "mat-1", tinted(1));
    library.release(scene, "mat-1");
    expect(scene.materials).toContain(result.material);
    library.release(scene, "mat-1");
    expect(scene.materials).not.toContain(result.material);
  });

  it("reports compile diagnostics instead of throwing", () => {
    const scene = host();
    const library = new MaterialLibrary();
    disposers.push(() => library.dispose());
    const broken = createDefaultMaterialDocument();
    broken.nodes.push({
      id: "bogus",
      type: "math.doesNotExist",
      position: { x: 0, y: 0 },
      properties: {},
    });
    const result = library.acquire(scene, "mat-1", broken);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics.length).toBeGreaterThan(0);
  });

  it("resolves textures through the injected provider", () => {
    const scene = host();
    const texture = new Texture(null, scene, true, false);
    disposers.push(() => texture.dispose());
    const resolveTexture = vi.fn(() => texture);
    const library = new MaterialLibrary({ resolveTexture });
    disposers.push(() => library.dispose());
    const doc = createDefaultMaterialDocument();
    doc.nodes.push(
      {
        id: "tex",
        type: "param.texture",
        position: { x: 0, y: 0 },
        properties: { name: "Albedo", textureGuid: "tex-1" },
      },
      {
        id: "texUv",
        type: "input.uv",
        position: { x: 0, y: 0 },
        properties: {},
      },
      {
        id: "sample",
        type: "texture.sample",
        position: { x: 0, y: 0 },
        properties: {},
      },
    );
    doc.edges = doc.edges.filter((edge) => edge.id !== "e-color-output");
    doc.edges.push(
      {
        id: "e-tex",
        sourceNodeId: "tex",
        sourcePinId: "out",
        targetNodeId: "sample",
        targetPinId: "texture",
      },
      {
        id: "e-uv",
        sourceNodeId: "texUv",
        sourcePinId: "uv",
        targetNodeId: "sample",
        targetPinId: "uv",
      },
      {
        id: "e-out",
        sourceNodeId: "sample",
        sourcePinId: "rgb",
        targetNodeId: "output",
        targetPinId: "baseColor",
      },
    );
    library.acquire(scene, "mat-1", doc);
    // A Texture Parameter's texture is sampled linearly, here as Color.
    expect(resolveTexture).toHaveBeenCalledWith("tex-1", "linearColor");
  });

  it("samples a texture picked on a Nearest Texture Sample nearest and without mipmaps, and smoothly elsewhere", () => {
    const scene = host();
    // Two samplings of an unmeasured texture.
    const cache = new ResourceCache();
    setTestTextureBudget(cache, 512 * 1024 * 1024);
    disposers.push(() => cache.dispose());
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const library = new MaterialLibrary({
      acquireTexture: (guid, owner, filter) => acquireMaterialTexture(cache, guid, owner.getEngine(), bytes, materialTextureSampling(filter)),
      textureIdentity: () => "installed-source",
    });
    disposers.push(() => library.dispose());
    const picked = (filter?: string) => {
      const doc = createDefaultMaterialDocument();
      doc.nodes.push({ id: "sample", type: "texture.sample", position: { x: 0, y: 0 }, properties: { textureGuid: "tex", ...(filter ? { filter } : {}) } });
      doc.edges = [{ id: "e-sample", sourceNodeId: "sample", sourcePinId: "rgb", targetNodeId: "output", targetPinId: "baseColor" }];
      return doc;
    };
    const [nearest, linear] = [picked("nearest"), picked()];
    const sampled = (guid: string, doc: MaterialDocument) => {
      const result = library.acquire(scene, guid, doc);
      if (!result.ok) throw new Error(result.diagnostics[0]?.message);
      return (result.material.getBlockByName(nodeBlockName(doc, "sample")) as TextureBlock).texture!;
    };
    const [pixel, smooth] = [sampled("pixel", nearest), sampled("smooth", linear)];
    expect([pixel.samplingMode, pixel.noMipmap]).toEqual([Texture.NEAREST_SAMPLINGMODE, true]);
    expect(smooth.samplingMode).toBe(Texture.TRILINEAR_SAMPLINGMODE);
  });

  describe("in a Pixel Art picture", () => {
    const BLEND = Texture.NEAREST_NEAREST_MIPLINEAR, SNAP = Texture.NEAREST_NEAREST_MIPNEAREST;

    /** A library whose textures all sample nearest and have mip levels, on an Engine whose picture's passes draw. */
    async function pictureLibrary() {
      const f = textureLibrary();
      const engine = f.scene.getEngine();
      setNearestTextures(engine, true);
      setPixelArtTextures(engine, f.scene, true);
      setPixelArtTextureFilter(engine, true);
      const textures = new Map<string, Texture>();
      const kept: Array<ResourceLease<Texture>> = [];
      for (const guid of ["first", "next"]) {
        f.sources.set(guid, new Uint8Array([guid.length]));
        const lease = acquireMaterialTexture(f.cache, guid, engine, f.sources.get(guid)!)!;
        await lease.ready;
        kept.push(lease);
        textures.set(guid, lease.resource);
      }
      disposers.push(() => { for (const lease of kept) lease.release(); });
      const document = (blendMode: MaterialDocument["blendMode"], domain: MaterialDocument["domain"] = "surface") => {
        const doc = { ...textureDocument("first"), domain, blendMode };
        if (domain === "decal") for (const node of doc.nodes) if (node.type === "output.surface") node.type = "output.decal";
        return doc;
      };
      const acquire = async (guid: string, doc: MaterialDocument, options?: Parameters<MaterialLibrary["acquire"]>[3]) => {
        const result = f.library.acquire(f.scene, guid, doc, options);
        if (!result.ok) throw new Error(result.diagnostics[0]?.message);
        expect(await result.ready).toEqual([]);
      };
      return { ...f, document, acquire, filter: (guid = "first") => textures.get(guid)!.samplingMode };
    }

    it.each([
      ["surface", "surface", undefined],
      ["decal", "decal", undefined],
      ["Scene Layer surface", "surface", { unlit: true }],
      ["component's own surface", "surface", { instanceKey: "slot|mesh" }],
    ] as const)("a Masked %s snaps the texture it samples to one level while it lives", async (_name, domain, options) => {
      const f = await pictureLibrary();
      expect(f.filter()).toBe(BLEND);
      await f.acquire("cutout", f.document("masked", domain), options);
      expect(f.filter()).toBe(SNAP);
      f.library.release(f.scene, "cutout", options);
      // A shared graph goes once its last copy's program is released.
      await vi.waitFor(() => expect(f.filter()).toBe(BLEND));
    });

    it.each(["opaque", "translucent", "additive", "multiply"] as const)("a Material that blends or covers (%s) reads a mix of two levels", async (blendMode) => {
      const f = await pictureLibrary();
      await f.acquire("material", f.document(blendMode));
      expect(f.filter()).toBe(BLEND);
    });

    it("a texture that an opaque Material shares with a Masked one snaps until the Masked one is gone or opaque", async () => {
      const f = await pictureLibrary();
      await f.acquire("opaque", f.document("opaque"));
      await f.acquire("cutout", f.document("masked"));
      expect(f.filter()).toBe(SNAP);
      await f.acquire("cutout", f.document("opaque"));
      expect(f.filter()).toBe(BLEND);
      await f.acquire("cutout", f.document("masked"));
      expect(f.filter()).toBe(SNAP);
      f.library.releaseScene(f.scene);
      expect(f.filter()).toBe(BLEND);
    });

    it("a Masked Material's Texture Parameter moves the snapping to the texture it now samples", async () => {
      const f = await pictureLibrary();
      await f.acquire("cutout", f.document("masked"));
      expect([f.filter("first"), f.filter("next")]).toEqual([SNAP, BLEND]);
      expect(f.library.setParameter(f.scene, "cutout", "Albedo", { kind: "texture", textureAssetGuid: "next" })).toBe(true);
      await vi.waitFor(() => expect([f.filter("first"), f.filter("next")]).toEqual([BLEND, SNAP]));
    });
  });

  it.each([["a Material", undefined], ["a component's own", { instanceKey: "slot|mesh" }]] as const)(
    "gives the Color and the Data samples of one Texture Parameter each their upload, also of a picture set later (%s)", async (_name, options) => {
    const scene = host(), cache = new ResourceCache();
    takeColorUploads(scene.getEngine() as NullEngine);
    disposers.push(() => cache.dispose());
    const library = new MaterialLibrary({
      acquireTexture: (guid, owner, read) => acquireMaterialTexture(cache, guid, owner.getEngine(), new Uint8Array([guid.length]), materialTextureSampling(read)),
      textureIdentity: (guid) => guid,
    });
    disposers.push(() => library.dispose());
    const doc = textureDocument("first");
    doc.nodes.push({ id: "mask", type: "texture.sample", position: { x: 0, y: 0 }, properties: { colorSpace: "data" } });
    doc.edges.push(
      { id: "texture-mask", sourceNodeId: "texture", sourcePinId: "out", targetNodeId: "mask", targetPinId: "texture" },
      { id: "mask-output", sourceNodeId: "mask", sourcePinId: "g", targetNodeId: "output", targetPinId: "roughness" },
    );
    const acquired = library.acquire(scene, "material", doc, options);
    if (!acquired.ok) throw new Error(acquired.diagnostics[0]!.message);
    expect(await acquired.ready).toEqual([]);
    const material = acquired.material as NodeMaterial;
    /** Each sample's picture, and whether the GPU makes it linear. */
    const samples = () => Object.fromEntries(material.attachedBlocks.flatMap((block) => block instanceof QualityTextureBlock && block.sourceTexture
      ? [[block.convertToLinearSpace ? "color" : "data", [cache.resourceKey(block.sourceTexture)?.split("\0")[0], !block.sourceTexture.gammaSpace]]] : []));
    expect(samples()).toEqual({ color: ["first", true], data: ["first", false] });
    expect(library.setParameter(scene, "material", "Albedo", { kind: "texture", textureAssetGuid: "another" }, options)).toBe(true);
    await vi.waitFor(() => expect(samples()).toEqual({ color: ["another", true], data: ["another", false] }));
    expect(library.setParameter(scene, "material", "Albedo", { kind: "texture", textureAssetGuid: null }, options)).toBe(true);
    expect(samples()).toEqual({ color: ["", true], data: ["", true] });
  });

  it("releases material texture ownership without disposing an independent view's lease", async () => {
    const scene = host();
    const cache = new ResourceCache();
    setTestTextureBudget(cache, 8 * 1024 * 1024);
    disposers.push(() => cache.dispose());
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const cachedLease = acquireMaterialTexture(
      cache,
      "tex-1",
      scene.getEngine(),
      bytes,
    );
    const cached = cachedLease?.resource ?? null;
    expect(cached).not.toBeNull();
    const acquire = vi.fn((guid: string) => guid === "tex-1" ? acquireMaterialTexture(cache, guid, scene.getEngine(), bytes) : null);
    const library = new MaterialLibrary({ acquireTexture: acquire, textureIdentity: () => "installed-source" });
    disposers.push(() => library.dispose());
    const doc = createDefaultMaterialDocument();
    doc.nodes.push(
      {
        id: "tex",
        type: "param.texture",
        position: { x: 0, y: 0 },
        properties: { name: "Albedo", textureGuid: "tex-1" },
      },
      {
        id: "texUv",
        type: "input.uv",
        position: { x: 0, y: 0 },
        properties: {},
      },
      {
        id: "sample",
        type: "texture.sample",
        position: { x: 0, y: 0 },
        properties: {},
      },
    );
    doc.edges = doc.edges.filter((edge) => edge.id !== "e-color-output");
    doc.edges.push(
      {
        id: "e-tex",
        sourceNodeId: "tex",
        sourcePinId: "out",
        targetNodeId: "sample",
        targetPinId: "texture",
      },
      {
        id: "e-uv",
        sourceNodeId: "texUv",
        sourcePinId: "uv",
        targetNodeId: "sample",
        targetPinId: "uv",
      },
      {
        id: "e-out",
        sourceNodeId: "sample",
        sourcePinId: "rgb",
        targetNodeId: "output",
        targetPinId: "baseColor",
      },
    );
    const acquired = library.acquire(scene, "mat-1", doc);
    expect(acquired.ok).toBe(true);
    if (!acquired.ok) throw new Error("Material did not compile");
    expect(await acquired.ready).toEqual([]);
    expect(acquire).toHaveBeenCalledOnce();
    expect(cache.resourceStats().leases).toBe(2);
    library.release(scene, "mat-1");
    expect(cache.resourceStats().leases).toBe(1);
    expect(isDisposedGpuTexture(cached!)).toBe(false);
  });

  it("drops every material for a scene when that scene is released", () => {
    const scene = host();
    const library = new MaterialLibrary();
    disposers.push(() => library.dispose());
    const result = library.acquire(scene, "mat-1", tinted(1));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    library.releaseScene(scene);
    expect(scene.materials).not.toContain(result.material);
  });

  it("releases texture leases when a scene is disposed without releaseScene and never tracks it again", async () => {
    const f = textureLibrary();
    const layer = new Scene(f.scene.getEngine());
    const acquired = f.library.acquire(layer, "material", textureDocument("first"));
    if (!acquired.ok) throw new Error("Material did not compile");
    expect(await acquired.ready).toEqual([]);
    expect(f.cache.resourceStats().leases).toBe(1);
    layer.dispose();
    expect(f.cache.resourceStats().leases).toBe(0);
    expect(f.library.acquire(layer, "material", textureDocument("first")).ok).toBe(false);
    expect(f.library.isCompiled(layer, "material", textureDocument("first"))).toBe(false);
    expect(f.cache.resourceStats().leases).toBe(0);
  });

  it("reports whether a graph is already compiled for a scene", () => {
    const scene = host();
    const library = new MaterialLibrary();
    disposers.push(() => library.dispose());
    expect(library.isCompiled(scene, "mat-1", tinted(1))).toBe(false);
    library.acquire(scene, "mat-1", tinted(1));
    expect(library.isCompiled(scene, "mat-1", tinted(1))).toBe(true);
  });
});

describe("shared material plans", () => {
  /** A Material named `name` whose Base Color goes through Material Function `tint`, with a colour parameter. */
  function callingDocument(name: string, value = 1): MaterialDocument {
    const doc = createDefaultMaterialDocument(name);
    doc.nodes.push(
      { id: "call", type: "function.call", position: { x: 0, y: 0 }, properties: { functionGuid: "tint" } },
      { id: "param", type: "param.color", position: { x: 0, y: 0 }, properties: { name: "Tint", value: [value, 0.5, 0.25, 1] } },
    );
    doc.edges = [
      { id: "e-param-call", sourceNodeId: "param", sourcePinId: "out", targetNodeId: "call", targetPinId: "in_value" },
      { id: "e-call-out", sourceNodeId: "call", sourcePinId: "out_value", targetNodeId: "output", targetPinId: "baseColor" },
    ];
    return doc;
  }

  function boostedTint(): MaterialFunctionDocument {
    const boosted = createDefaultMaterialFunctionDocument("Tint");
    boosted.nodes.push({ id: "boost", type: "math.multiply", position: { x: 0, y: 0 }, properties: {} });
    boosted.edges = [
      { id: "e-in-boost", sourceNodeId: "inputs", sourcePinId: "in_value", targetNodeId: "boost", targetPinId: "a" },
      { id: "e-boost-out", sourceNodeId: "boost", sourcePinId: "out", targetNodeId: "outputs", targetPinId: "out_value" },
    ];
    return boosted;
  }

  function libraryWith(functions: () => Record<string, MaterialFunctionDocument>) {
    const library = new MaterialLibrary({ functions });
    disposers.push(() => library.dispose());
    return library;
  }

  it("shares one lowering of equal content across libraries, documents and functions records", () => {
    const editor = libraryWith(() => ({ tint: createDefaultMaterialFunctionDocument("Tint") }));
    const play = libraryWith(() => ({ tint: createDefaultMaterialFunctionDocument("Tint") }));
    const first = editor.planFor(host(), callingDocument("shared-equal"));
    expect(first.ok).toBe(true);
    expect(play.planFor(host(), callingDocument("shared-equal"))).toBe(first);
  });

  it("looks up an unchanged document without serializing it, though its host builds a new functions record each time", () => {
    const tint = boostedTint();
    const library = libraryWith(() => ({ tint }));
    const doc = callingDocument("shared-steady"), scene = host();
    const first = library.planFor(scene, doc);
    const stringify = vi.spyOn(JSON, "stringify");
    const parse = vi.spyOn(JSON, "parse");
    try {
      expect(library.planFor(scene, doc)).toBe(first);
      expect(library.planFor(scene, doc)).toBe(first);
      expect(stringify).not.toHaveBeenCalled();
      expect(parse).not.toHaveBeenCalled();
    } finally {
      stringify.mockRestore();
      parse.mockRestore();
    }
  });

  it("reports a failed lowering's diagnostics to every library that shares it", () => {
    const first = libraryWith(() => ({})).acquire(host(), "missing", callingDocument("shared-failure"));
    const second = libraryWith(() => ({})).acquire(host(), "missing", callingDocument("shared-failure"));
    for (const result of [first, second]) {
      expect(result).toEqual({ ok: false, diagnostics: expect.arrayContaining([
        expect.objectContaining({ code: "material.function.missing", nodeId: "call" }),
      ]) });
    }
  });

  it("hands out plans that building materials leaves unchanged", async () => {
    const functions = { tint: boostedTint() };
    const pristine = lowerMaterialDocument(callingDocument("shared-pristine"), { functions: { tint: boostedTint() } });
    const editor = libraryWith(() => functions).acquire(host(), "material", callingDocument("shared-pristine"));
    const play = libraryWith(() => functions).acquire(host(), "material", callingDocument("shared-pristine"));
    if (!editor.ok || !play.ok) throw new Error("Expected compiled materials");
    expect(play.plan).toBe(editor.plan);
    await Promise.all([editor.ready, play.ready]);
    expect(editor.plan).toEqual(pristine.ok && pristine.plan);
  });
});

describe("a Material with a Quality Switch", () => {
  /** Roughness from a parameter of each level's own, and a Base Color every level reads. */
  function switched(name = "Switched"): MaterialDocument {
    const doc = createDefaultMaterialDocument(name);
    doc.nodes.push(
      { id: "tint", type: "param.color", position: { x: 0, y: 0 }, properties: { name: "Tint", value: [1, 1, 1, 1] } },
      { id: "switch", type: "logic.qualitySwitch", position: { x: 0, y: 0 }, properties: {} },
      ...["default", "low"].map((pin) => ({ id: pin, type: "param.float", position: { x: 0, y: 0 }, properties: { name: pin, value: [0.5] } })),
    );
    doc.edges = doc.edges.filter((edge) => edge.targetNodeId !== "output");
    doc.edges.push(
      { id: "e-tint", sourceNodeId: "tint", sourcePinId: "out", targetNodeId: "output", targetPinId: "baseColor" },
      { id: "e-switch", sourceNodeId: "switch", sourcePinId: "out", targetNodeId: "output", targetPinId: "roughness" },
      ...["default", "low"].map((pin) => ({ id: `e-${pin}`, sourceNodeId: pin, sourcePinId: "out", targetNodeId: "switch", targetPinId: pin })),
    );
    return doc;
  }
  function world(options?: ConstructorParameters<typeof MaterialLibrary>[0]) {
    const scene = host(), library = new MaterialLibrary(options);
    disposers.push(() => library.dispose());
    const level = (materials: QualityLevel) => updateSceneRenderingSettings(scene, { quality: { ...RENDER_QUALITY_PROFILES.medium, materials: RENDER_QUALITY_PROFILES[materials].materials } });
    level("high");
    const box = async (guid: string, doc: MaterialDocument) => {
      const mesh = MeshBuilder.CreateBox(guid, {}, scene), acquired = library.acquire(scene, guid, doc);
      if (!acquired.ok) throw new Error("Expected a compiled material");
      mesh.material = acquired.material;
      await acquired.ready;
      return mesh;
    };
    return { scene, library, level, box };
  }

  it("keeps drawing the level it has until the next one is ready, then moves every mesh to it, one Material a call", async () => {
    const { scene, library, level, box } = world();
    const [first, second, plain] = [await box("a", switched("A")), await box("b", switched("B")), await box("c", createDefaultMaterialDocument())];
    const before = [first.material, second.material, plain.material];
    expect(library.refreshQuality()).toBe(false);
    level("low");
    expect(library.refreshQuality()).toBe(true);
    for (const [index, mesh] of [first, second].entries()) expect(mesh.material).toBe(before[index]);
    await vi.waitFor(() => expect(first.material).not.toBe(before[0]));
    expect(second.material).toBe(before[1]);
    expect(first.isEnabled() && first.isVisible).toBe(true);
    expect(library.refreshQuality()).toBe(true);
    expect(library.refreshQuality()).toBe(false);
    await vi.waitFor(() => expect(second.material).not.toBe(before[1]));
    expect(plain.material).toBe(before[2]);
    // The level before went: nothing keeps it.
    expect(scene.materials).not.toContain(before[0]);
    expect(library.isCompiled(scene, "a", switched("A"))).toBe(true);
    // A level that builds the same as the one drawn builds nothing.
    level("medium");
    while (library.refreshQuality());
    const medium = library.materialFor(scene, "a");
    await vi.waitFor(() => expect(first.material).toBe(medium));
    level("ultra");
    expect(library.refreshQuality()).toBe(false);
  });

  const tinted = { kind: "color", value: [0.25, 0.5, 0.75, 1] } satisfies MaterialParameterValue;
  /** The Engine cannot link what `mesh` draws, as a driver tells it once a draw asks for the program. */
  async function cannotLink(mesh: Mesh): Promise<void> {
    const log = "FRAGMENT SHADER ERROR: 0:2: syntax error";
    mesh.material!.onError?.({ getCompilationError: () => log } as Effect, log);
    await vi.waitFor(() => expect(isMaterialFallback(mesh.material)).toBe(true));
  }

  it("shows a Material again when the level goes back from one whose program cannot link, with what was set meanwhile", async () => {
    const { scene, library, level, box } = world({ onTextureError: vi.fn() });
    const mesh = await box("a", switched()), works = mesh.material;
    const go = async (to: QualityLevel, changed: () => void) => { level(to); while (library.refreshQuality()); await vi.waitFor(changed); };
    await go("low", () => expect(mesh.material).not.toBe(works));
    await cannotLink(mesh);
    // It is not tried again at its own level.
    expect(library.refreshQuality()).toBe(false);
    expect(library.setParameter(scene, "a", "Tint", tinted)).toBe(true);
    expect(library.getParameter(scene, "a", "Tint")).toEqual(tinted);
    await go("high", () => expect(isMaterialFallback(mesh.material)).toBe(false));
    expect(mesh.material).toBe(library.materialFor(scene, "a"));
    expect(library.getParameter(scene, "a", "Tint")).toEqual(tinted);
    // There and back once more: what failed is known, and what worked works.
    await go("low", () => expect(isMaterialFallback(mesh.material)).toBe(true));
    await go("high", () => expect(isMaterialFallback(mesh.material)).toBe(false));
    // Its one holder lets go of it, and nothing of it stays.
    library.release(scene, "a");
    expect(library.materialFor(scene, "a")).toBeNull();
    level("low");
    expect(library.refreshQuality()).toBe(false);
  });

  it("gives each of several that draw one Material its own back, with its own values, once the level is one that compiles", async () => {
    const { scene, library, level, box } = world({ onTextureError: vi.fn() });
    const doc = switched(), shared = await box("a", doc), before = scene.materials.length;
    const colors = { first: [1, 0, 0, 1], second: [0, 0, 1, 1] } as const;
    const own = ([["first", colors.first], ["second", colors.second]] as const).map(([instanceKey, value]) => {
      const mesh = MeshBuilder.CreateBox(instanceKey, {}, scene);
      mesh.material = library.resolve(scene, "a", doc, { instanceKey, parameters: new Map([["Tint", { kind: "color", value: [...value] }]]) });
      return mesh;
    });
    const meshes = [shared, ...own], keys = [undefined, "first", "second"];
    const settled = (fallback: boolean) => vi.waitFor(() => expect(meshes.map(({ material }) => isMaterialFallback(material))).toEqual(meshes.map(() => fallback)));
    await settled(false);
    await Promise.all(keys.map((instanceKey) => library.acquire(scene, "a", doc, { instanceKey })).map((acquired) => acquired.ok && acquired.ready));
    for (const instanceKey of keys) library.release(scene, "a", { instanceKey });
    for (let round = 0; round < 2; round++) {
      const works = meshes.map(({ material }) => material);
      level("low");
      while (library.refreshQuality());
      if (!round) {
        await vi.waitFor(() => expect(meshes.filter(({ material }, index) => material === works[index])).toEqual([]));
        for (const mesh of meshes) if (!isMaterialFallback(mesh.material)) await cannotLink(mesh);
      }
      await settled(true);
      level("high");
      while (library.refreshQuality());
      await settled(false);
      for (const [index, instanceKey] of keys.entries()) expect(meshes[index]!.material, String(instanceKey)).toBe(library.materialFor(scene, "a", { instanceKey }));
      for (const key of ["first", "second"] as const) expect(library.getParameter(scene, "a", "Tint", { instanceKey: key })).toEqual({ kind: "color", value: [...colors[key]] });
    }
    // One goes, and what the other draws stays.
    own[0]!.dispose();
    library.releaseInstance("first");
    expect(scene.materials).toContain(own[1]!.material);
    own[1]!.dispose();
    library.releaseInstance("second");
    // The Material, and the one checkerboard an asset keeps.
    await vi.waitFor(() => expect(scene.materials).toHaveLength(before + 1));
  });

  it("gives an object back a Material that was edited live and failed afterwards, once the level is one that compiles", async () => {
    const { scene, library, level } = world({ onTextureError: vi.fn() });
    const mesh = MeshBuilder.CreateBox("edited", {}, scene), component = { instanceKey: "slot|component" };
    const before = [scene.defaultMaterial, ...scene.materials.filter((material) => material !== scene.defaultMaterial)].length;
    const staged = library.resolve(scene, "a", switched(), { instanceKey: "runtime-edit:1", parameters: new Map([["Tint", tinted]]) })!;
    await ownedMaterialPreparation(staged);
    mesh.material = staged;
    library.adoptPreparedInstance(scene, "a", "runtime-edit:1", component.instanceKey, staged).commit();
    await cannotLink(mesh);
    level("low");
    while (library.refreshQuality());
    await vi.waitFor(() => expect(isMaterialFallback(mesh.material)).toBe(false));
    expect(mesh.material).toBe(library.materialFor(scene, "a", component));
    expect(library.getParameter(scene, "a", "Tint", component)).toEqual(tinted);
    mesh.dispose();
    library.releaseInstance(component.instanceKey);
    // The one checkerboard an asset keeps.
    await vi.waitFor(() => expect(scene.materials).toHaveLength(before + 1));
  });

  it("shows a Material that did not build at the level it was first asked for, once the level is one where it does", async () => {
    const { scene, library, level } = world({ onTextureError: vi.fn() });
    const doc = switched();
    // Low reads the surroundings, which takes cube mip sampling, and this device has none.
    scene.getEngine().getCaps().textureLOD = false;
    doc.nodes.push({ id: "sky", type: "input.environmentSample", position: { x: 0, y: 0 }, properties: {} }, { id: "glow", type: "logic.qualitySwitch", position: { x: 0, y: 0 }, properties: {} });
    doc.edges.push({ id: "e-sky", sourceNodeId: "sky", sourcePinId: "color", targetNodeId: "glow", targetPinId: "low" }, { id: "e-glow", sourceNodeId: "glow", sourcePinId: "out", targetNodeId: "output", targetPinId: "emissive" });
    level("low");
    const mesh = MeshBuilder.CreateBox("a", {}, scene);
    mesh.material = library.resolve(scene, "a", doc, { parameters: new Map([["default", { kind: "float", value: 0.25 }]]) });
    expect(isMaterialFallback(mesh.material)).toBe(true);
    expect(library.refreshQuality()).toBe(false);
    expect(library.setParameter(scene, "a", "Tint", tinted)).toBe(true);
    level("high");
    expect(library.refreshQuality()).toBe(true);
    await vi.waitFor(() => expect(isMaterialFallback(mesh.material)).toBe(false));
    expect([library.getParameter(scene, "a", "default"), library.getParameter(scene, "a", "Tint")]).toEqual([{ kind: "float", value: 0.25 }, tinted]);
    expect(library.refreshQuality()).toBe(false);
    library.release(scene, "a");
    expect(library.materialFor(scene, "a")).toBeNull();
  });

  it("does not bring an older graph back where an edit of it does not build", async () => {
    const { scene, library, level, box } = world({ onTextureError: vi.fn() });
    const mesh = await box("a", switched()), edited = createDefaultMaterialDocument();
    failsToBuild(edited);
    mesh.material = library.resolve(scene, "a", edited);
    expect(isMaterialFallback(mesh.material)).toBe(true);
    level("low");
    expect(library.refreshQuality()).toBe(false);
    expect(isMaterialFallback(mesh.material)).toBe(true);
  });

  it("follows a level for a load only once what a frame had started for it is done too, and the level that holds by then", async () => {
    const { library, level, box } = world();
    const mesh = await box("a", switched()), high = mesh.material;
    level("low");
    expect(library.refreshQuality()).toBe(true);
    expect(mesh.material).toBe(high);
    await library.followQuality();
    const low = mesh.material;
    expect(low).not.toBe(high);
    // It changes once more while the load waits for the one before.
    level("high");
    library.refreshQuality();
    const followed = library.followQuality();
    level("low");
    await followed;
    expect(library.refreshQuality()).toBe(false);
    expect(mesh.material).toBe(library.materialFor(mesh.getScene(), "a"));
  });

  it("waits for what draws a Material without a mesh to compile the next level too", async () => {
    let warmed!: () => void;
    const warming: NodeMaterial[] = [];
    const { library, level, box } = world({ warmReplacement: (_, next) => { warming.push(next); return new Promise<void>((resolve) => { warmed = resolve; }); } });
    const mesh = await box("a", switched()), drawn = mesh.material;
    // A first build takes no one's place.
    expect(warming).toEqual([]);
    level("low");
    library.refreshQuality();
    await vi.waitFor(() => expect(warming).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(mesh.material).toBe(drawn);
    warmed();
    await vi.waitFor(() => expect(mesh.material).toBe(warming[0]));
  });

  it("carries what was set to the next level, also of a parameter only that one reads", async () => {
    const { scene, library, level, box } = world();
    const doc = switched(), mesh = await box("a", doc), drawn = mesh.material;
    const color = { kind: "color", value: [0.25, 0.5, 0.75, 1] } as const, low = { kind: "float", value: 0.125 } as const;
    expect(library.setParameter(scene, "a", "Tint", { ...color, value: [...color.value] })).toBe(true);
    expect(library.setParameter(scene, "a", "low", low)).toBe(true);
    expect(library.setParameter(scene, "a", "absent", low)).toBe(false);
    expect(library.getParameter(scene, "a", "low")).toEqual(low);
    level("low");
    expect(library.refreshQuality()).toBe(true);
    await vi.waitFor(() => expect(mesh.material).not.toBe(drawn));
    expect(library.getParameter(scene, "a", "Tint")).toEqual(color);
    expect(library.getParameter(scene, "a", "low")).toEqual(low);
    // As it does where a spawn asks for the Material first.
    level("high");
    await vi.waitFor(() => expect(library.resolve(scene, "a", doc)).toBe(mesh.material));
    expect([library.refreshQuality(), library.getParameter(scene, "a", "Tint"), library.getParameter(scene, "a", "low")]).toEqual([false, color, low]);
    level("low");
    library.refreshQuality();
    // One taken back is not carried any further.
    library.resetParameter(scene, "a", "low");
    level("high");
    expect(library.refreshQuality()).toBe(true);
    expect(library.getParameter(scene, "a", "low")).toBeNull();
    expect(library.getParameter(scene, "a", "Tint")).toEqual(color);
  });
});
