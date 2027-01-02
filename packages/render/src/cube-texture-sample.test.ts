import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import type { Effect } from "@babylonjs/core/Materials/effect";
import type { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { createDefaultMaterialDocument, lowerMaterialDocument, type MaterialBlendMode, type MaterialDocument } from "@haptic/shader-graph";
import { buildFloatDdsCubeFixture } from "@haptic/test-kit/environment-fixtures";
import { afterEach, describe, expect, it, vi } from "vitest";
import { compileMaterialPlan } from "./material-compiler";
import { MaterialLibrary } from "./material-library";
import { sceneRenderingSettings } from "./render-settings";
import { assetTextureSampling, acquireMaterialTexture, materialTextureSampling, ResourceCache } from "./resource-cache";
import { QualityImageSourceBlock, QualityTextureBlock } from "./texture-quality";

const disposers: (() => void)[] = [];
afterEach(() => { while (disposers.length) disposers.pop()!(); vi.restoreAllMocks(); });

function host() {
  const engine = new NullEngine(), scene = new Scene(engine), cache = new ResourceCache();
  const upload = vi.spyOn(engine, "createPrefilteredCubeTexture").mockImplementation((url) => {
    const texture = engine.createTexture(url, false, false, null);
    texture.isCube = true;
    texture.width = texture.height = 2;
    return texture;
  });
  const picture = (name: string) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new TextEncoder().encode(name)]);
  const white = vi.spyOn(engine, "createRawCubeTexture").mockImplementation(() => {
    const texture = engine.createRawTexture(new Uint8Array(4), 1, 1, 5, false, false, 1);
    texture.isCube = texture.isReady = true;
    return texture;
  });
  const bytes = new Map([["sky", buildFloatDdsCubeFixture()], ["night", buildFloatDdsCubeFixture({ size: 4 })], ["first", picture("first")], ["second", picture("second")]]);
  const library = new MaterialLibrary({ acquireTexture: (guid, _scene, filter) => {
    const source = bytes.get(guid);
    return source ? acquireMaterialTexture(cache, guid, engine, source, materialTextureSampling(filter)) : null;
  } });
  disposers.push(() => { library.dispose(); scene.dispose(); cache.dispose(); engine.dispose(); });
  return { engine, scene, cache, upload, white, library, bytes, sky: bytes.get("sky")! };
}

/** A Material whose `to` is a Cube Texture Sample read along World Normal, at LOD 2 with `lod`. */
function document({ lod = false, to = "emissive", blendMode = "opaque" as MaterialBlendMode, plain = false } = {}): MaterialDocument {
  const doc = createDefaultMaterialDocument("Sky"), position = { x: 0, y: 0 };
  // A lit one reads the environment's cube and the light tables besides.
  doc.shadingModel = "unlit";
  doc.blendMode = blendMode;
  doc.nodes.push(
    { id: "cube", type: plain ? "texture.sample" : "texture.sampleCube", position, properties: { textureGuid: "sky", ...(lod ? { "default:lod": [2] } : {}) } },
    { id: "normal", type: to === "worldPositionOffset" ? "input.vertexNormal" : "input.worldNormal", position, properties: {} },
  );
  if (!plain) doc.edges.push({ id: "along", sourceNodeId: "normal", sourcePinId: "normal", targetNodeId: "cube", targetPinId: "direction" });
  doc.edges.push({ id: "shown", sourceNodeId: "cube", sourcePinId: to === "alphaClip" ? "r" : "rgb", targetNodeId: "output", targetPinId: to });
  return doc;
}
const planOf = (doc: MaterialDocument) => {
  const lowered = lowerMaterialDocument(doc);
  if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
  return lowered.plan;
};

describe("Cube Texture Sample", () => {
  it("draws the one upload the scene's environment shares, and gives it back with the Material", async () => {
    const { engine, scene, cache, upload, library, sky } = host();
    const acquired = library.acquire(scene, "a", document());
    if (!acquired.ok) throw new Error(JSON.stringify(acquired.diagnostics));
    expect(await acquired.ready).toEqual([]);
    const environment = cache.acquireTexture("sky", engine, sky, { isCube: true });
    expect(acquired.material.getActiveTextures()).toEqual([environment.resource]);
    // A host that asks for more than the node does (the Water editor, for alpha) gets the same one, not another beside it.
    const asked = acquireMaterialTexture(cache, "sky", engine, sky, { hasAlpha: true, ...materialTextureSampling("cube") })!;
    expect(asked.resource).toBe(environment.resource);
    asked.release();
    expect(upload).toHaveBeenCalledTimes(1);
    expect(ResourceCache.hasReadyTexture(cache, "sky", engine, sky, assetTextureSampling(engine, "sky", materialTextureSampling("cube")))).toBe(true);

    scene.setTransformMatrix(Matrix.Identity(), Matrix.Identity());
    const mesh = MeshBuilder.CreateBox("ball", {}, scene), part = mesh.subMeshes[0]!;
    mesh.material = acquired.material;
    await acquired.material.forceCompilationAsync(mesh);
    expect(acquired.material.isReadyForSubMesh(mesh, part)).toBe(true);
    const bound = vi.spyOn(part.effect!, "setTexture");
    acquired.material.bindForSubMesh(mesh.computeWorldMatrix(), mesh, part);
    expect(bound.mock.calls.map(([, texture]) => texture)).toEqual([environment.resource]);

    environment.release();
    mesh.dispose();
    library.release(scene, "a");
    library.dispose();
    cache.flushUnreferenced();
    expect(cache.accountedBytes()).toBe(0);
  });

  it.each([
    ["a Material", [undefined]], ["the private Materials of two actors, which draw one graph", ["left", "right"]],
  ] as const)("is held by %s for as long as it is drawn, also once a texture parameter changed, so no other view's end takes it", async (_, keys) => {
    const { scene, cache, library } = host();
    const doc = document(), position = { x: 0, y: 0 };
    doc.nodes.push({ id: "picture", type: "param.texture", position, properties: { name: "Picture", textureGuid: "first" } });
    doc.nodes.push({ id: "read", type: "texture.sample", position, properties: {} });
    doc.edges = doc.edges.filter(({ targetPinId }) => targetPinId !== "baseColor");
    doc.edges.push({ id: "picture", sourceNodeId: "picture", sourcePinId: "out", targetNodeId: "read", targetPinId: "texture" });
    doc.edges.push({ id: "read", sourceNodeId: "read", sourcePinId: "rgb", targetNodeId: "output", targetPinId: "baseColor" });
    scene.setTransformMatrix(Matrix.Identity(), Matrix.Identity());
    const drawn = await Promise.all(keys.map(async (instanceKey) => {
      const acquired = library.acquire(scene, "a", doc, { instanceKey });
      if (!acquired.ok) throw new Error(JSON.stringify(acquired.diagnostics));
      expect(await acquired.ready).toEqual([]);
      const mesh = MeshBuilder.CreateBox("ball", {}, scene);
      mesh.material = acquired.material;
      await acquired.material.forceCompilationAsync(mesh);
      return { mesh, instanceKey, draws: () => acquired.material.isReadyForSubMesh(mesh, mesh.subMeshes[0]!) };
    }));
    // What the end of another view on the Engine does (`ResourceCacheOwner.dispose`).
    cache.flushUnreferenced();
    expect(drawn.map(({ draws }) => draws())).toEqual(keys.map(() => true));
    for (const { instanceKey } of drawn) library.setParameter(scene, "a", "Picture", { kind: "texture", textureAssetGuid: "second" }, { instanceKey });
    cache.flushUnreferenced();
    expect(drawn.map(({ draws }) => draws())).toEqual(keys.map(() => true));
    for (const { mesh } of drawn) mesh.dispose();
    for (const { instanceKey } of drawn) library.release(scene, "a", { instanceKey });
    library.dispose();
    cache.flushUnreferenced();
    expect(cache.accountedBytes()).toBe(0);
  });

  it("gives back a picture that another replaced, also where its sample draws with the Scene's own anisotropy", async () => {
    const { engine, scene, cache, library } = host();
    engine.getCaps().maxAnisotropy = 8;
    sceneRenderingSettings(scene).textureAnisotropy = 8;
    const doc = createDefaultMaterialDocument("surface"), position = { x: 0, y: 0 };
    doc.nodes.push({ id: "picture", type: "param.texture", position, properties: { name: "Picture", textureGuid: "first" } }, { id: "read", type: "texture.sample", position, properties: {} });
    doc.edges = doc.edges.filter(({ targetPinId }) => targetPinId !== "baseColor");
    doc.edges.push({ id: "picture", sourceNodeId: "picture", sourcePinId: "out", targetNodeId: "read", targetPinId: "texture" }, { id: "read", sourceNodeId: "read", sourcePinId: "rgb", targetNodeId: "output", targetPinId: "baseColor" });
    const acquired = library.acquire(scene, "a", doc);
    if (!acquired.ok) throw new Error(JSON.stringify(acquired.diagnostics));
    expect(await acquired.ready).toEqual([]);
    const material = acquired.material as NodeMaterial;
    const effect = { setTexture: vi.fn(), setFloat: vi.fn(), setMatrix: vi.fn() } as unknown as Effect;
    const draw = () => { for (const block of material.attachedBlocks) if (block instanceof QualityTextureBlock || block instanceof QualityImageSourceBlock) block.bind(effect, material); };
    draw();
    const sample = material.attachedBlocks.find((block) => block instanceof QualityTextureBlock)!;
    expect(sample.texture!.anisotropicFilteringLevel).toBe(8);
    const one = cache.resourceStats(), first = sample.sourceTexture;
    library.setParameter(scene, "a", "Picture", { kind: "texture", textureAssetGuid: "second" });
    await vi.waitFor(() => expect(sample.sourceTexture).not.toBe(first));
    draw();
    cache.flushUnreferenced();
    expect(cache.resourceStats()).toEqual(one);
  });

  it("leaves the mip level to the GPU, takes the one it is given, and the sharpest where there are no pixels", async () => {
    const { scene, library } = host();
    const shaders = async (key: string, doc: MaterialDocument) => {
      const acquired = library.acquire(scene, key, doc);
      if (!acquired.ok) throw new Error(JSON.stringify(acquired.diagnostics));
      expect(await acquired.ready).toEqual([]);
      const [vertex, fragment] = acquired.material.compiledShaders.split("// Fragment shader");
      return { vertex: vertex!, fragment: fragment! };
    };
    expect((await shaders("auto", document())).fragment).toMatch(/uniform samplerCube \w+;[^]*textureCube\(\w+, \w+, hapticTextureLodBias\)/);
    expect((await shaders("lod", document({ lod: true }))).fragment).toMatch(/textureLod\(\w+, \w+, [^)]+\)/);
    const { vertex, fragment } = await shaders("offset", document({ to: "worldPositionOffset" }));
    expect(vertex).toMatch(/uniform samplerCube \w+;[^]*textureLod\(\w+, \w+, 0\.0\)/);
    expect(fragment).not.toContain("samplerCube");
  });

  it("reads a cube in a Masked Material without having its alpha prepared for cutting, which only pictures take", async () => {
    const { scene, library } = host();
    const acquired = library.acquire(scene, "a", document({ blendMode: "masked", to: "alphaClip" }));
    if (!acquired.ok) throw new Error(JSON.stringify(acquired.diagnostics));
    expect(await acquired.ready).toEqual([]);
  });

  it("is an error with a picture for its cube, as a Texture Sample is with a cube for its picture", () => {
    const { engine, scene, library, upload } = host();
    const picture = engine.createRawTexture(new Uint8Array(4), 1, 1, 5, false, false, 1);
    const wrapped = { isCube: false, getInternalTexture: () => picture, loadingError: false, isReady: () => true };
    const compiled = compileMaterialPlan(planOf(document()), { scene, name: "a", resolveTexture: () => wrapped as never });
    expect(compiled).toMatchObject({ ok: false, diagnostics: [{ code: "material.missingTexture", nodeId: "cube" }] });
    expect(library.acquire(scene, "b", document({ plain: true }))).toMatchObject({ ok: false, diagnostics: [{ code: "material.missingTexture", nodeId: "cube" }] });
    expect(upload).not.toHaveBeenCalled();
  });
});

describe("Cube Texture Parameter", () => {
  /** `document` with its cube from the Cube Texture Parameter Sky, read once more at the sharpest level. */
  function parameter(textureGuid: string | null = "sky"): MaterialDocument {
    const doc = document(), position = { x: 0, y: 0 };
    delete doc.nodes.find(({ id }) => id === "cube")!.properties.textureGuid;
    doc.nodes.push({ id: "sky", type: "param.textureCube", position, properties: { name: "Sky", textureGuid } }, { id: "again", type: "texture.sampleCube", position, properties: { "default:direction": [0, 1, 0], "default:lod": [0] } });
    doc.edges = doc.edges.filter(({ targetPinId }) => targetPinId !== "baseColor");
    doc.edges.push({ id: "a", sourceNodeId: "sky", sourcePinId: "out", targetNodeId: "cube", targetPinId: "texture" }, { id: "b", sourceNodeId: "cube", sourcePinId: "textureOut", targetNodeId: "again", targetPinId: "texture" },
      { id: "c", sourceNodeId: "again", sourcePinId: "rgb", targetNodeId: "output", targetPinId: "baseColor" });
    return doc;
  }
  /** `acquired` on a box, and the cubes its two samples bind. */
  async function drawn(scene: Scene, material: NodeMaterial) {
    scene.setTransformMatrix(Matrix.Identity(), Matrix.Identity());
    const mesh = MeshBuilder.CreateBox("ball", {}, scene), part = mesh.subMeshes[0]!;
    mesh.material = material;
    await material.forceCompilationAsync(mesh);
    return () => {
      expect(material.isReadyForSubMesh(mesh, part)).toBe(true);
      const bound = vi.spyOn(part.effect!, "setTexture");
      scene.resetCachedMaterial();
      material.bindForSubMesh(mesh.computeWorldMatrix(), mesh, part);
      const textures = bound.mock.calls.map(([, texture]) => texture);
      bound.mockRestore();
      return textures;
    };
  }

  it("draws its cube in every sample wired to it, another one when it is set, and takes no picture", async () => {
    const { scene, library, cache, engine, bytes } = host();
    const acquired = library.acquire(scene, "a", parameter());
    if (!acquired.ok) throw new Error(JSON.stringify(acquired.diagnostics));
    expect(await acquired.ready).toEqual([]);
    const shown = await drawn(scene, acquired.material);
    const cube = (guid: string) => { const lease = cache.acquireTexture(guid, engine, bytes.get(guid)!, { isCube: true }); lease.release(); return lease.resource; };
    expect(shown()).toEqual([cube("sky"), cube("sky")]);
    const set = (guid: string | null) => library.setParameter(scene, "a", "Sky", { kind: "texture", textureAssetGuid: guid });
    const program = acquired.material.buildId, one = cache.resourceStats();
    expect(set("night")).toBe(true);
    await vi.waitFor(() => expect(shown()).toEqual([cube("night"), cube("night")]));
    // The one it replaced goes at once, not with the Material.
    cache.flushUnreferenced();
    expect(cache.resourceStats()).toEqual(one);
    expect(set("first")).toBe(false);
    expect(shown()).toEqual([cube("night"), cube("night")]);
    expect(library.resetParameter(scene, "a", "Sky")).toBe(true);
    await vi.waitFor(() => expect(shown()).toEqual([cube("sky"), cube("sky")]));
    cache.flushUnreferenced();
    expect(cache.resourceStats()).toEqual(one);
    expect(acquired.material.buildId).toBe(program);
    library.release(scene, "a");
    library.dispose();
    cache.flushUnreferenced();
    expect(cache.accountedBytes()).toBe(0);
  });

  it("is white without a cube, by itself and when it is set to none, from one cube the Engine keeps", async () => {
    const { scene, library, white } = host();
    const acquired = library.acquire(scene, "a", parameter(null)), other = library.acquire(scene, "b", parameter());
    if (!acquired.ok || !other.ok) throw new Error("not acquired");
    expect([await acquired.ready, await other.ready]).toEqual([[], []]);
    const shown = await drawn(scene, acquired.material), emptied = await drawn(scene, other.material);
    const [first, second] = shown();
    expect(first).toMatchObject({ isCube: true });
    expect(second).toBe(first);
    expect(library.setParameter(scene, "b", "Sky", { kind: "texture", textureAssetGuid: null })).toBe(true);
    expect(emptied()).toEqual([first, first]);
    expect(white).toHaveBeenCalledTimes(1);
  });

  it("gives an actor a cube of its own, and leaves the other actors theirs", async () => {
    const { scene, library } = host();
    const actors = await Promise.all(["left", "right"].map(async (instanceKey) => {
      const acquired = library.acquire(scene, "a", parameter(), { instanceKey });
      if (!acquired.ok) throw new Error(JSON.stringify(acquired.diagnostics));
      expect(await acquired.ready).toEqual([]);
      return drawn(scene, acquired.material);
    }));
    const before = actors[1]!();
    expect(library.setParameter(scene, "a", "Sky", { kind: "texture", textureAssetGuid: "night" }, { instanceKey: "left" })).toBe(true);
    await vi.waitFor(() => expect(actors[0]!()).not.toContain(before[0]));
    expect(actors[0]!()).toHaveLength(2);
    expect(actors[1]!()).toEqual(before);
  });
});
