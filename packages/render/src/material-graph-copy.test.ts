import { afterEach, describe, expect, it, vi } from "vitest";
import type { DataBuffer } from "@babylonjs/core/Buffers/dataBuffer";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import type { Effect } from "@babylonjs/core/Materials/effect";
import { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import type { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { createDefaultMaterialDocument, type MaterialDocument } from "@haptic/shader-graph";
import type { MaterialParameterValue } from "@haptic/core";
import { isMaterialFallback } from "./material-fallback";
import { MaterialLibrary } from "./material-library";
import { acquireAuthoredMaterialVariant, acquireWaterVariant, waterVariantBase } from "./material-compiler";
import { MATERIAL_RECORD_BLOCK } from "./material-record";
import { materialParameterRevision } from "./material-parameters";
import { hasStockVertexStage } from "./shadow-material-policy";
import { ViewportShadingOverlay } from "./viewport-shading-mode";
import { ResourceCache, acquireMaterialTexture } from "./resource-cache";
import { setSceneRenderSettings } from "./scene-render-mode";
import { normalizeRenderingQuality, normalizeShadowSettings } from "@haptic/core";

const disposers: Array<() => void> = [];
afterEach(() => { while (disposers.length) disposers.pop()?.(); vi.restoreAllMocks(); });

function host() {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  disposers.push(() => { scene.dispose(); engine.dispose(); });
  /** What each live uniform buffer holds. */
  const buffers = new Map<DataBuffer, number[]>();
  type Buffers = { createUniformBuffer(data: Float32Array, label?: string): DataBuffer; updateUniformBuffer(buffer: DataBuffer, data: Float32Array): void };
  const native = engine as unknown as Buffers;
  const create = native.createUniformBuffer.bind(engine), update = native.updateUniformBuffer.bind(engine), release = engine._releaseBuffer.bind(engine);
  vi.spyOn(native, "createUniformBuffer").mockImplementation((data, label) => {
    const buffer = create(data, label);
    if (label === MATERIAL_RECORD_BLOCK) buffers.set(buffer, Array.from(data));
    return buffer;
  });
  vi.spyOn(native, "updateUniformBuffer").mockImplementation((buffer, data) => {
    if (buffers.has(buffer)) buffers.set(buffer, Array.from(data));
    update(buffer, data);
  });
  vi.spyOn(engine, "_releaseBuffer").mockImplementation((buffer) => { buffers.delete(buffer); return release(buffer); });
  return { engine, scene, buffers };
}

/** Roughness, Tint and Albedo parameters; `masked` clips by an Opacity parameter, so the Material has an authored shadow pass. */
function document(options: { masked?: boolean; roughness?: number } = {}): MaterialDocument {
  const doc = createDefaultMaterialDocument();
  const add = (id: string, type: string, properties: Record<string, unknown>) =>
    doc.nodes.push({ id, type, position: { x: 0, y: 0 }, properties } as MaterialDocument["nodes"][number]);
  const wire = (from: string, pin: string, to: string, target: string) => {
    doc.edges = doc.edges.filter((edge) => edge.targetNodeId !== to || edge.targetPinId !== target);
    doc.edges.push({ id: `${from}-${to}-${target}`, sourceNodeId: from, sourcePinId: pin, targetNodeId: to, targetPinId: target });
  };
  add("tint", "param.color", { name: "Tint", value: [1, 1, 1, 1] });
  add("rough", "param.float", { name: "Roughness", value: [options.roughness ?? 0.5] });
  add("albedo", "param.texture", { name: "Albedo", textureGuid: "first" });
  add("uv", "input.uv", {});
  add("sample", "texture.sample", {});
  add("mul", "math.multiply", {});
  wire("albedo", "out", "sample", "texture");
  wire("uv", "uv", "sample", "uv");
  wire("sample", "rgb", "mul", "a");
  wire("tint", "rgb", "mul", "b");
  wire("mul", "out", "output", "baseColor");
  wire("rough", "out", "output", "roughness");
  if (options.masked) {
    doc.blendMode = "masked";
    add("cut", "param.float", { name: "Cut", value: [1] });
    wire("cut", "out", "output", "opacity");
  }
  return doc;
}

const float = (value: number): MaterialParameterValue => ({ kind: "float", value });
const color = (...value: [number, number, number, number]): MaterialParameterValue => ({ kind: "color", value });
const texture = (textureAssetGuid: string | null): MaterialParameterValue => ({ kind: "texture", textureAssetGuid });

function setup() {
  const context = host();
  const { scene } = context;
  const make = (texel: number) => RawTexture.CreateRGBATexture(new Uint8Array([texel, texel, texel, 255]), 1, 1, scene);
  const textures: Record<string, Texture> = { first: make(1), second: make(2), third: make(3) };
  const library = new MaterialLibrary({ resolveTexture: (guid) => textures[guid] ?? null });
  disposers.push(() => library.dispose());
  const copy = (doc: MaterialDocument, key: string, parameters: Record<string, MaterialParameterValue> = {}) =>
    library.resolve(scene, "mat", doc, { instanceKey: key, parameters: new Map(Object.entries(parameters)) })!;
  return { ...context, textures, library, copy };
}

/** Binds every block of `material` and answers what it bound: the bytes of its record and the textures by sampler. */
function bound(material: NodeMaterial, buffers: Map<DataBuffer, number[]>) {
  const samplers: Record<string, unknown> = {};
  let record: number[] | undefined;
  const effect = new Proxy({}, { get: (_target, key) => {
    if (key === "setTexture") return (name: string, value: unknown) => { samplers[name] = value; };
    if (key === "bindUniformBuffer") return (buffer: DataBuffer, name: string) => { if (name === MATERIAL_RECORD_BLOCK) record = buffers.get(buffer); };
    if (key === "getEngine") return () => material.getScene().getEngine();
    return () => undefined;
  } }) as Effect;
  for (const block of material.attachedBlocks)
    if (["MaterialRecordReadBlock", "ImageSourceBlock", "QualityTextureBlock"].includes(block.getClassName()) || "sampleAs" in block) block.bind(effect, material);
  return { record: record!, textures: Object.values(samplers) };
}

describe("private Materials of one Material", () => {
  it("draw one built graph with one program, each binding its own values", async () => {
    const { scene, library, copy, buffers } = setup();
    const doc = document();
    const built = vi.spyOn(NodeMaterial.prototype, "build");
    const copies = [0.1, 0.2, 0.3].map((roughness, index) => copy(doc, `actor-${index}`, { Roughness: float(roughness) }));
    expect(built).toHaveBeenCalledTimes(1);
    await Promise.all(copies.map((_, index) => library.acquire(scene, "mat", doc, { instanceKey: `actor-${index}` }).ok));
    expect(new Set(copies).size).toBe(3);
    expect(new Set(copies.map((material) => material.buildId)).size).toBe(1);
    expect(new Set(copies.flatMap((material) => material.attachedBlocks)).size).toBe(copies[0]!.attachedBlocks.length);
    await vi.waitFor(() => expect(copies[0]!.buildIsInProgress).toBe(false));
    const records = copies.map((material) => bound(material, buffers).record);
    // One slot differs between them, holding each one's Roughness.
    const differing = records[0]!.flatMap((value, index) => value !== records[1]![index] ? [index] : []);
    expect(differing).toHaveLength(1);
    records.forEach((record, index) => expect(record[differing[0]!]).toBeCloseTo([0.1, 0.2, 0.3][index]!, 6));
    // Policies that ask for exactly a NodeMaterial take a copy for one, and its vertex stage for the stock one.
    for (const material of copies) {
      expect(material.constructor).toBe(NodeMaterial);
      expect(hasStockVertexStage(material)).toBe(true);
    }
  });

  it("take values from a script at runtime without touching their siblings or building anything", async () => {
    const { scene, library, copy, buffers } = setup();
    const doc = document();
    const written = copy(doc, "written", { Roughness: float(0.1) }), sibling = copy(doc, "sibling", { Roughness: float(0.1) });
    await vi.waitFor(() => expect(written.buildIsInProgress).toBe(false));
    const before = bound(sibling, buffers).record;
    bound(written, buffers);
    const built = vi.spyOn(NodeMaterial.prototype, "build"), created = vi.spyOn(scene, "addMaterial");
    const revision = materialParameterRevision(written)!;
    expect(library.setParameter(scene, "mat", "Tint", color(1, 0, 0, 1), { instanceKey: "written" })).toBe(true);
    expect(library.setParameter(scene, "mat", "Roughness", float(0.9), { instanceKey: "written" })).toBe(true);
    expect(materialParameterRevision(written)).toBe(revision + 2);
    const after = bound(written, buffers).record;
    expect(after).not.toEqual(before);
    expect(after.some((value) => Math.abs(value - 0.9) < 1e-6)).toBe(true);
    expect(bound(sibling, buffers).record).toEqual(before);
    expect(library.getParameter(scene, "mat", "Roughness", { instanceKey: "sibling" })).toEqual(float(0.1));
    expect(library.resetParameter(scene, "mat", "Roughness", { instanceKey: "written" })).toBe(true);
    expect(library.getParameter(scene, "mat", "Roughness", { instanceKey: "written" })).toEqual(float(0.5));
    expect(built).not.toHaveBeenCalled();
    expect(created).not.toHaveBeenCalled();
  });

  it("sample their own textures at once, and the graph's again once reset", async () => {
    const { scene, library, copy, buffers, textures } = setup();
    const doc = document();
    const [plain, second, third] = [copy(doc, "plain"), copy(doc, "second", { Albedo: texture("second") }), copy(doc, "third", { Albedo: texture("third") })];
    await vi.waitFor(() => expect(plain.buildIsInProgress).toBe(false));
    const drawn = (material: NodeMaterial) => new Set(bound(material, buffers).textures);
    expect(drawn(plain)).toEqual(new Set([textures.first]));
    expect(drawn(second)).toEqual(new Set([textures.second]));
    expect(drawn(third)).toEqual(new Set([textures.third]));
    // What asks a Material for its textures (loading, streaming, budgets) hears of each copy's.
    expect(new Set(second.getActiveTextures())).toEqual(new Set([textures.second]));
    expect(plain.hasTexture(textures.second!)).toBe(false);
    library.setParameter(scene, "mat", "Albedo", texture("third"), { instanceKey: "second" });
    expect(drawn(second)).toEqual(new Set([textures.third]));
    expect(drawn(plain)).toEqual(new Set([textures.first]));
    library.resetParameter(scene, "mat", "Albedo", { instanceKey: "second" });
    expect(drawn(second)).toEqual(new Set([textures.first]));
    library.setParameter(scene, "mat", "Albedo", texture(null), { instanceKey: "third" });
    const [white] = drawn(third) as Set<Texture>;
    expect(white!.getSize()).toMatchObject({ width: 1, height: 1 });
    expect(Object.values(textures)).not.toContain(white);
    library.releaseInstance("third");
    expect(white!.getInternalTexture()).toBeNull();
    expect(drawn(plain)).toEqual(new Set([textures.first]));
  });

  it("release everything they hold, and the graph with the last of them", async () => {
    const { scene, library, copy, buffers } = setup();
    const doc = document();
    const materials = scene.materials.length;
    for (let round = 0; round < 3; round++) {
      const copies = Array.from({ length: 4 }, (_, index) => copy(doc, `actor-${index}`, { Roughness: float((index + 1) / 10) }));
      await vi.waitFor(() => expect(copies[0]!.buildIsInProgress).toBe(false));
      for (const material of copies) bound(material, buffers);
      expect(buffers.size).toBe(4);
      const blocks = [...copies[0]!.attachedBlocks];
      const disposed = blocks.map((block) => vi.spyOn(block, "dispose"));
      for (let index = 0; index < 3; index++) library.releaseInstance(`actor-${index}`);
      await Promise.resolve();
      expect(buffers.size).toBe(1);
      // The survivor still draws the graph.
      expect(disposed.some((spy) => spy.mock.calls.length > 0)).toBe(false);
      expect(copies[3]!.attachedBlocks).toHaveLength(blocks.length);
      library.releaseInstance("actor-3");
      await vi.waitFor(() => expect(scene.materials).toHaveLength(materials));
      expect(disposed.every((spy) => spy.mock.calls.length === 1)).toBe(true);
      expect(buffers.size).toBe(0);
    }
  });

  it("give back the anisotropy variants of their textures", async () => {
    const { scene, engine } = host();
    const cache = new ResourceCache();
    disposers.push(() => cache.dispose());
    const library = new MaterialLibrary({
      acquireTexture: (guid) => acquireMaterialTexture(cache, guid, engine, new Uint8Array([guid.length])),
      textureIdentity: (guid) => guid,
    });
    disposers.push(() => library.dispose());
    setSceneRenderSettings(scene, { quality: normalizeRenderingQuality({ textureAnisotropy: 8 }), shadows: normalizeShadowSettings({ enabled: false }) });
    const doc = document();
    const acquire = async (key: string, guid: string) => {
      const material = library.resolve(scene, "mat", doc, { instanceKey: key, parameters: new Map([["Albedo", texture(guid)]]) })!;
      await library.acquire(scene, "mat", doc, { instanceKey: key }).ok;
      await vi.waitFor(() => expect(library.materialFor(scene, "mat", { instanceKey: key })?.buildIsInProgress).toBe(false));
      return material;
    };
    const kept = await acquire("kept", "second");
    const unbound = cache.resourceStats().leases;
    bound(kept, new Map());
    const settled = cache.resourceStats().leases;
    // Binding took the variant of the Scene's anisotropy.
    expect(settled).toBeGreaterThan(unbound);
    for (let round = 0; round < 3; round++) {
      const material = await acquire("passing", "thirdly");
      bound(material, new Map());
      expect(cache.resourceStats().leases).toBeGreaterThan(settled);
      library.releaseInstance("passing");
    }
    // Only the kept copy's textures are leased, whatever came and went.
    expect(cache.resourceStats().leases).toBe(settled);
  });

  it("move to an edited Material's graph with their values, and let the old one go", async () => {
    const { scene, copy, buffers, library } = setup();
    const meshes = ["a", "b"].map((name) => MeshBuilder.CreateBox(name, {}, scene));
    const before = document();
    const old = meshes.map((mesh, index) => (mesh.material = copy(before, mesh.name, { Tint: color(index, 0, 1, 1) })) as NodeMaterial);
    await vi.waitFor(() => expect(library.materialFor(scene, "mat", { instanceKey: "b" })).toBe(old[1]));
    await vi.waitFor(() => expect(old[0]!.buildIsInProgress).toBe(false));
    const materials = scene.materials.length;
    const after = document({ roughness: 0.8 });
    // One actor resolves the edit first: the other keeps drawing the old graph until it does.
    copy(after, "a", { Tint: color(0, 0, 1, 1) });
    await vi.waitFor(() => expect(meshes[0]!.material).not.toBe(old[0]));
    expect(meshes[1]!.material).toBe(old[1]);
    expect(old[1]!.attachedBlocks.length).toBeGreaterThan(0);
    copy(after, "b", { Tint: color(1, 0, 1, 1) });
    await vi.waitFor(() => expect(meshes[1]!.material).not.toBe(old[1]));
    await vi.waitFor(() => expect(scene.materials).toHaveLength(materials));
    const records = meshes.map((mesh) => bound(mesh.material as NodeMaterial, buffers).record);
    for (const record of records) expect(record.some((value) => Math.abs(value - 0.8) < 1e-6)).toBe(true);
    expect(records[0]).not.toEqual(records[1]);
  });

  it("draw their pass variants from one shared build too, following each copy's writes", async () => {
    const { scene, library, copy, buffers } = setup();
    const doc = document({ masked: true });
    // A Masked Material installs its authored shadow pass at once.
    const built = vi.spyOn(NodeMaterial.prototype, "build");
    const copies = ["a", "b", "c"].map((key, index) => copy(doc, key, { Cut: float((index + 1) / 4) }));
    expect(built).toHaveBeenCalledTimes(2);
    const outlines = copies.map((material) => acquireAuthoredMaterialVariant(material, "outlineMask")!);
    const water = copies.map((material) => acquireWaterVariant(material)!);
    expect(built).toHaveBeenCalledTimes(4);
    expect(water.map((variant) => waterVariantBase(variant.compiled.material))).toEqual(copies);
    const depth = copies.map((material) => (material.shadowDepthWrapper as unknown as { baseMaterial: NodeMaterial }).baseMaterial);
    expect(new Set(depth).size).toBe(3);
    await vi.waitFor(() => expect(depth[0]!.buildIsInProgress).toBe(false));
    const revision = materialParameterRevision(depth[1]!)!;
    library.setParameter(scene, "mat", "Cut", float(0.9), { instanceKey: "b" });
    // The shadow map redraws for the depth Material's revision.
    expect(materialParameterRevision(depth[1]!)).toBe(revision + 1);
    for (const variants of [depth, outlines.map((variant) => variant.compiled.material), water.map((variant) => variant.compiled.material)]) {
      const cuts = variants.map((material) => bound(material, buffers).record);
      expect(cuts[0]!.some((value) => Math.abs(value - 0.25) < 1e-6)).toBe(true);
      expect(cuts[1]!.some((value) => Math.abs(value - 0.9) < 1e-6)).toBe(true);
      expect(cuts[2]!.some((value) => Math.abs(value - 0.75) < 1e-6)).toBe(true);
    }
    // A pass that still holds a variant keeps the graph after the actors are gone, and lets go of it last.
    await Promise.all([...outlines.slice(1), ...water].map((variant) => variant.release()));
    for (const key of ["a", "b", "c"]) library.releaseInstance(key);
    await new Promise((resolve) => setTimeout(resolve));
    expect(outlines[0]!.compiled.material.attachedBlocks.length).toBeGreaterThan(0);
    await outlines[0]!.release();
    await vi.waitFor(() => expect(scene.materials).toHaveLength(0));
    expect(buffers.size).toBe(0);
  });

  it("all draw the checkerboard when their program cannot link, and share a new graph after the fix", async () => {
    const { scene, library, copy } = setup();
    const doc = document();
    const meshes = ["a", "b"].map((name) => MeshBuilder.CreateBox(name, {}, scene));
    for (const mesh of meshes) mesh.material = copy(doc, mesh.name, { Roughness: float(0.2) });
    const failed = meshes[0]!.material as NodeMaterial;
    await vi.waitFor(() => expect(failed.buildIsInProgress).toBe(false));
    await Promise.resolve();
    const log = "FRAGMENT SHADER ERROR: 0:7: syntax error";
    const effect = { name: { vertex: `nodeMaterial${failed.buildId}` }, getCompilationError: () => log } as unknown as Effect;
    scene.getEngine().onEffectErrorObservable.notifyObservers({ effect, errors: log });
    await vi.waitFor(() => { for (const mesh of meshes) expect(isMaterialFallback(mesh.material)).toBe(true); });
    library.markDirty();
    const fixed = meshes.map((mesh) => copy(doc, mesh.name, { Roughness: float(0.2) }));
    expect(fixed.every((material) => !isMaterialFallback(material))).toBe(true);
    expect(fixed[0]!.attachedBlocks[0]).toBe(fixed[1]!.attachedBlocks[0]);
    expect(fixed[0]!.buildId).not.toBe(-1);
  });

  it("each switch to the viewport's Unlit look and back, though they share the lighting block", async () => {
    const { scene, copy } = setup();
    // NullEngine cannot upload the BRDF lookup.
    scene.environmentBRDFTexture = RawTexture.CreateRGBATexture(new Uint8Array([255, 255, 255, 255]), 1, 1, scene);
    vi.spyOn(scene.environmentBRDFTexture, "isReady").mockReturnValue(true);
    const doc = createDefaultMaterialDocument();
    const meshes = ["a", "b"].map((name) => MeshBuilder.CreateBox(name, {}, scene));
    for (const mesh of meshes) mesh.material = copy(doc, mesh.name);
    await vi.waitFor(() => expect((meshes[0]!.material as NodeMaterial).buildIsInProgress).toBe(false));
    const unlit = () => meshes.map((mesh) => {
      scene.incrementRenderId();
      expect(mesh.material!.isReadyForSubMesh(mesh, mesh.subMeshes[0]!)).toBe(true);
      return mesh.subMeshes[0]!.effect!.defines.includes("#define HAPTIC_UNLIT");
    });
    const overlay = new ViewportShadingOverlay(scene);
    expect(unlit()).toEqual([false, false]);
    overlay.setMode("unlit");
    expect(unlit()).toEqual([true, true]);
    overlay.setMode("pbr");
    expect(unlit()).toEqual([false, false]);
  });
});
