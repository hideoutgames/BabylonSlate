import { expect, it, vi } from "vitest";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { Scene } from "@babylonjs/core/scene";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import type { InternalTexture } from "@babylonjs/core/Materials/Textures/internalTexture";
import type { Effect } from "@babylonjs/core/Materials/effect";
import { installAssetBytes, packRawRgbaTexture } from "@haptic/assets";
import { createDefaultMaterialDocument, lowerMaterialDocument } from "@haptic/shader-graph";
import { compileMaterialPlan } from "./material-compiler";
import { setNearestTextures, setPixelArtTextures, setTextureSamplers } from "./nearest-textures";
import { acquireMaterialTexture, ResourceCache } from "./resource-cache";
import { sceneRenderingSettings } from "./render-settings";
import { QualityImageSourceBlock, QualityTextureBlock, TextureQualityPlugin } from "./texture-quality";

// Closing the project Engine (or unmounting the homepage Engine before the project's
// exists) leaves Babylon with no Engine; it then drops every global material plugin
// factory. Materials built for the next Engine must still carry the plugin that applies
// the texture LOD bias, or Low quality silently stops biasing their mips.
it("attaches the texture-quality plugin to native materials created after every Engine was disposed", () => {
  for (let cycle = 0; cycle < 2; cycle++) {
    new NullEngine().dispose();
    const engine = new NullEngine();
    const scene = new Scene(engine);
    try {
      for (const material of [new StandardMaterial("standard", scene), new PBRMaterial("pbr", scene)]) {
        expect(material.pluginManager?.getPlugin("HapticTextureQuality"), `${material.name} after close ${cycle + 1}`).toBeInstanceOf(TextureQualityPlugin);
      }
    } finally { scene.dispose(); engine.dispose(); }
  }
});

it("retains renderer-owned sampling when a graph binds a render target", () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const target = new RenderTargetTexture("rendered input", 16, scene);
  target.anisotropicFilteringLevel = 1;
  const block = new QualityTextureBlock("input");
  block.texture = target;
  const material = new NodeMaterial("receiver", scene);
  const effect = { setTexture: vi.fn(), setFloat: vi.fn(), setMatrix: vi.fn() } as unknown as Effect;
  try {
    sceneRenderingSettings(scene).textureAnisotropy = 8;
    block.bind(effect, material);
    expect(block.texture).toBe(target);
    expect(target.anisotropicFilteringLevel).toBe(1);
    sceneRenderingSettings(scene).textureAnisotropy = 2;
    block.bind(effect, material);
    expect(target.anisotropicFilteringLevel).toBe(1);
  } finally { block.dispose(); scene.dispose(); engine.dispose(); }
});

it("isolates scene sampler quality without duplicating uploads or reacquiring steady bindings", () => {
  const engine = new NullEngine();
  engine.getCaps().maxAnisotropy = 8;
  const cache = new ResourceCache();
  const first = new Scene(engine);
  const second = new Scene(engine);
  const bytes = installAssetBytes(new Uint8Array([1, 2, 3]));
  const lease = cache.acquireTexture("shared", engine, bytes);
  const source = lease.resource as Texture;
  const a = new QualityTextureBlock("first");
  const b = new QualityTextureBlock("second");
  a.texture = b.texture = source;
  const materialA = new NodeMaterial("first", first);
  const materialB = new NodeMaterial("second", second);
  sceneRenderingSettings(first).textureAnisotropy = 1;
  sceneRenderingSettings(second).textureAnisotropy = 8;
  const effect = { setTexture: vi.fn(), setFloat: vi.fn(), setMatrix: vi.fn() } as unknown as Effect;
  try {
    a.bind(effect, materialA);
    b.bind(effect, materialB);
    expect(a.texture?.anisotropicFilteringLevel).toBe(1);
    expect(b.texture?.anisotropicFilteringLevel).toBe(8);
    expect(source.anisotropicFilteringLevel).toBe(4);
    expect(a.texture).not.toBe(b.texture);
    expect(a.texture?.getInternalTexture()).toBe(source.getInternalTexture());
    expect(b.texture?.getInternalTexture()).toBe(source.getInternalTexture());
    const acquire = vi.spyOn(cache, "acquireTexture");
    for (let i = 0; i < 1000; i++) { a.bind(effect, materialA); b.bind(effect, materialB); }
    expect(acquire).not.toHaveBeenCalled();
    a.dispose();
    expect(b.texture?.getInternalTexture()).not.toBeNull();
    b.dispose();
    lease.release();
    cache.flushUnreferenced();
    expect(cache.resourceStats().leases).toBe(0);
  } finally {
    a.dispose(); b.dispose(); lease.release(); cache.dispose(); first.dispose(); second.dispose(); engine.dispose();
  }
});

it("has an image source bind the scene's variant of its texture once a draw, whatever its texture and the quality become", () => {
  const engine = new NullEngine();
  engine.getCaps().maxAnisotropy = 8;
  const cache = new ResourceCache();
  const scene = new Scene(engine);
  const leases = ["one", "two"].map((name, index) => cache.acquireTexture(name, engine, installAssetBytes(new Uint8Array([1, 2, index]))));
  const [one, two] = leases.map((lease) => lease.resource as Texture);
  const source = new QualityImageSourceBlock("image");
  const samples = ["first", "second"].map((name) => new QualityTextureBlock(name));
  source.texture = one!;
  for (const sample of samples) {
    source.source.connectTo(sample.source);
    // What a sample's build records of its connection.
    (sample as unknown as { _imageSource: unknown })._imageSource = source;
  }
  const material = new NodeMaterial("graph", scene);
  sceneRenderingSettings(scene).textureAnisotropy = 8;
  const bound: Texture[] = [];
  const effect = { setTexture: (_name: string, texture: Texture) => { bound.push(texture); }, setFloat: vi.fn(), setMatrix: vi.fn() } as unknown as Effect;
  /** The textures one draw binds: the last is what it samples. */
  const draw = () => {
    bound.length = 0;
    source.bind(effect, material);
    for (const sample of samples) sample.bind(effect, material);
    return bound.map((texture) => [texture.getInternalTexture() === one!.getInternalTexture() ? "one" : "two", texture.anisotropicFilteringLevel]);
  };
  try {
    expect(draw().at(-1)).toEqual(["one", 8]);
    expect(draw()).toEqual([["one", 8]]);
    source.texture = two!;
    expect(draw().at(-1)).toEqual(["two", 8]);
    expect(draw()).toEqual([["two", 8]]);
    // The source's own level needs no variant.
    sceneRenderingSettings(scene).textureAnisotropy = 4;
    expect(draw().at(-1)).toEqual(["two", 4]);
    expect(draw()).toEqual([["two", 4]]);
    sceneRenderingSettings(scene).textureAnisotropy = 2;
    draw();
    expect(draw()).toEqual([["two", 2]]);
    samples[0]!.dispose();
    samples.shift();
    expect(draw().at(-1)).toEqual(["two", 2]);
    samples.shift()!.dispose();
    expect(draw()).toEqual([["two", 4]]);
  } finally {
    source.dispose(); material.dispose(); for (const lease of leases) lease.release(); cache.dispose(); scene.dispose(); engine.dispose();
  }
});

it.each([
  ["an encoded image", () => new Uint8Array([1, 2, 3]), false],
  ["an encoded image, switched on after the first draw", () => new Uint8Array([1, 2, 3]), true],
  ["raw pixels", () => packRawRgbaTexture(2, 2, new Uint8Array(16).fill(255)), false],
  ["raw pixels, switched on after the first draw", () => packRawRgbaTexture(2, 2, new Uint8Array(16).fill(255)), true],
] as const)("draws the scene anisotropy variant of %s with Nearest Texture Filtering on the source's own upload", async (_name, bytes, late) => {
  const engine = new NullEngine();
  // As a real engine's: raw pixels are uploaded at once.
  const createRaw = engine.createRawTexture.bind(engine), create = engine.createTexture.bind(engine);
  const uploads: InternalTexture[] = [];
  const uploaded = (texture: InternalTexture) => { uploads.push(texture); return texture; };
  vi.spyOn(engine, "createRawTexture").mockImplementation((...args) => uploaded(Object.assign(createRaw(...args), { isReady: true })));
  vi.spyOn(engine, "createTexture").mockImplementation((...args) => uploaded(create(...args)));
  engine.getCaps().maxAnisotropy = 16;
  const scene = new Scene(engine);
  const cache = new ResourceCache();
  if (!late) setNearestTextures(engine, true);
  const lease = acquireMaterialTexture(cache, "tiles", engine, bytes())!;
  await lease.ready;
  const source = lease.resource, accounted = cache.accountedBytes();
  const block = new QualityTextureBlock("sample");
  block.texture = source;
  const material = new NodeMaterial("floor", scene);
  const effect = { setTexture: vi.fn(), setFloat: vi.fn(), setMatrix: vi.fn() } as unknown as Effect;
  const modes = () => [source.samplingMode, block.texture!.samplingMode];
  const nearest = [Texture.NEAREST_SAMPLINGMODE, Texture.NEAREST_SAMPLINGMODE], trilinear = [Texture.TRILINEAR_SAMPLINGMODE, Texture.TRILINEAR_SAMPLINGMODE];
  try {
    sceneRenderingSettings(scene).textureAnisotropy = 8;
    block.bind(effect, material);
    if (late) { expect(modes()).toEqual(trilinear); setNearestTextures(engine, true); }
    expect(block.texture).not.toBe(source);
    expect(block.texture!.anisotropicFilteringLevel).toBe(8);
    expect(modes()).toEqual(nearest);
    // One upload, so its accounted bytes are all there are.
    expect(uploads).toEqual([source.getInternalTexture()]);
    expect(cache.accountedBytes()).toBe(accounted);
    setNearestTextures(engine, false);
    expect(modes()).toEqual(trilinear);
    setNearestTextures(engine, true);
    expect(modes()).toEqual(nearest);
    // Another tier while it is on, then both go with their last owner.
    sceneRenderingSettings(scene).textureAnisotropy = 16;
    block.bind(effect, material);
    expect(block.texture!.anisotropicFilteringLevel).toBe(16);
    expect(modes()).toEqual(nearest);
    expect(uploads).toHaveLength(1);
    block.dispose(); lease.release();
    cache.flushUnreferenced();
    expect(cache.accountedBytes()).toBe(0);
    expect(uploads[0]!._references).toBe(0);
  } finally { block.dispose(); lease.release(); cache.dispose(); scene.dispose(); engine.dispose(); }
});

it("counts the mip levels Pixel Art gives a texture among the cache's bytes, until the texture goes", async () => {
  const engine = new NullEngine();
  // As a real engine's: raw pixels are uploaded at once, and a context generates mip levels.
  const createRaw = engine.createRawTexture.bind(engine);
  vi.spyOn(engine, "createRawTexture").mockImplementation((...args) => Object.assign(createRaw(...args), { isReady: true }));
  (engine as unknown as { _gl: object })._gl = {};
  const generate = vi.spyOn(engine, "generateMipmaps").mockImplementation(() => {});
  const cache = new ResourceCache();
  setNearestTextures(engine, true);
  // A texture that loaded without mip levels, as a nearest-sampled one does.
  const lease = acquireMaterialTexture(cache, "tiles", engine, packRawRgbaTexture(4, 4, new Uint8Array(64).fill(255)),
    { noMipmap: true, samplingMode: Texture.NEAREST_SAMPLINGMODE })!;
  const view = {};
  try {
    await lease.ready;
    // One level of 4 by 4 texels.
    expect(cache.accountedBytes()).toBe(64);
    setPixelArtTextures(engine, view, true);
    expect(generate).toHaveBeenCalledTimes(1);
    // And its 2 by 2 and 1 by 1.
    expect(cache.accountedBytes()).toBe(84);
    // The levels stay with the texture once no view draws Pixel Art, and so does their count.
    setPixelArtTextures(engine, view, false);
    expect(cache.accountedBytes()).toBe(84);
    lease.release();
    cache.flushUnreferenced();
    expect(cache.accountedBytes()).toBe(0);
  } finally { setPixelArtTextures(engine, view, false); lease.release(); cache.dispose(); engine.dispose(); }
});

it("binds the scene anisotropy variant through a compiled graph's image source", async () => {
  const engine = new NullEngine();
  engine.getCaps().maxAnisotropy = 8;
  const scene = new Scene(engine);
  scene.setTransformMatrix(Matrix.Identity(), Matrix.Identity());
  const cache = new ResourceCache();
  const lease = cache.acquireTexture("albedo", engine, installAssetBytes(new Uint8Array([1, 2, 3])));
  const source = lease.resource as Texture;
  const doc = createDefaultMaterialDocument();
  doc.nodes.push({ id: "sample", type: "texture.sample", position: { x: 0, y: 0 }, properties: { textureGuid: "albedo" } });
  doc.edges.push({ id: "sample-emission", sourceNodeId: "sample", sourcePinId: "rgb", targetNodeId: "output", targetPinId: "emissive" });
  const lowered = lowerMaterialDocument(doc, { functions: {} });
  if (!lowered.ok) throw new Error("Material did not lower");
  const compiled = compileMaterialPlan(lowered.plan, { scene, name: "sampled", resolveTexture: () => source });
  if (!compiled.ok) throw new Error("Material did not compile");
  try {
    const mesh = MeshBuilder.CreateBox("box", {}, scene);
    mesh.material = compiled.material;
    await compiled.material.forceCompilationAsync(mesh);
    const block = compiled.material.attachedBlocks.find((candidate) => candidate instanceof QualityTextureBlock)!;
    expect(block.hasImageSource).toBe(true);
    sceneRenderingSettings(scene).textureAnisotropy = 8;
    const subMesh = mesh.subMeshes[0]!;
    expect(compiled.material.isReadyForSubMesh(mesh, subMesh)).toBe(true);
    const setTexture = vi.spyOn(subMesh.effect!, "setTexture");
    compiled.material.bindForSubMesh(mesh.computeWorldMatrix(true), mesh, subMesh);
    const bound = setTexture.mock.calls.filter(([name]) => name === block.samplerName).at(-1)?.[1];
    expect(bound).not.toBe(source);
    expect(bound?.anisotropicFilteringLevel).toBe(8);
    expect(bound?.getInternalTexture()).toBe(source.getInternalTexture());
    expect(source.anisotropicFilteringLevel).toBe(4);
  } finally { compiled.dispose(); lease.release(); cache.dispose(); scene.dispose(); engine.dispose(); }
});

it.each(["texture.sample", "texture.sampleLod"])("turns V over in a compiled %s for a texture whose first row is its image's bottom, and only for one", async (type) => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  scene.setTransformMatrix(Matrix.Identity(), Matrix.Identity());
  const cache = new ResourceCache();
  const lease = cache.acquireTexture("albedo", engine, installAssetBytes(new Uint8Array([1, 2, 3])));
  const source = lease.resource as Texture;
  const doc = createDefaultMaterialDocument();
  doc.nodes.push({ id: "sample", type, position: { x: 0, y: 0 }, properties: { textureGuid: "albedo" } });
  doc.edges = [{ id: "sample-color", sourceNodeId: "sample", sourcePinId: "rgb", targetNodeId: "output", targetPinId: "baseColor" }];
  const lowered = lowerMaterialDocument(doc, { functions: {} });
  if (!lowered.ok) throw new Error("Material did not lower");
  const defines: boolean[] = [];
  for (const turned of [false, true]) {
    // As a Render Target Capture's texture places itself.
    source.vScale = turned ? -1 : 1;
    source.vOffset = turned ? 1 : 0;
    const compiled = compileMaterialPlan(lowered.plan, { scene, name: `sampled ${turned}`, resolveTexture: () => source });
    if (!compiled.ok) throw new Error("Material did not compile");
    const mesh = MeshBuilder.CreateBox("box", {}, scene);
    mesh.material = compiled.material;
    await compiled.material.forceCompilationAsync(mesh);
    expect(compiled.material.compiledShaders).toMatch(/\w+\(\w+,\s*hapticTextureUv\w*\(/);
    expect(compiled.material.isReadyForSubMesh(mesh, mesh.subMeshes[0]!)).toBe(true);
    defines.push(/#define TEXTURE_TURNED_OVER/.test(mesh.subMeshes[0]!.effect!.defines));
    mesh.dispose();
    compiled.dispose();
  }
  expect(defines).toEqual([false, true]);
  lease.release(); cache.dispose(); scene.dispose(); engine.dispose();
});

it.each(["texture.sample", "texture.sampleLod", "texture.sampleBias", "texture.sampleDerivatives", "texture.triplanar"] as const)("turns the green round in a compiled %s of a Texture with Flip Green Channel, and leaves the program of any other as it was", async (type) => {
  const engine = new NullEngine(), scene = new Scene(engine), cache = new ResourceCache();
  scene.setTransformMatrix(Matrix.Identity(), Matrix.Identity());
  const lease = acquireMaterialTexture(cache, "bumps", engine, installAssetBytes(new Uint8Array([1, 2, 3])))!;
  const doc = createDefaultMaterialDocument();
  doc.nodes.push({ id: "sample", type, position: { x: 0, y: 0 }, properties: { textureGuid: "bumps", colorSpace: "data", "default:ddx": [0.1, 0], "default:ddy": [0, 0.1] } });
  doc.nodes.push({ id: "map", type: "param.texture", position: { x: 0, y: 0 }, properties: { name: "Map", textureGuid: "bumps" } });
  doc.edges = [...(type === "texture.triplanar" ? [{ id: "map", sourceNodeId: "map", sourcePinId: "out", targetNodeId: "sample", targetPinId: "texture" }] : []), { id: "shown", sourceNodeId: "sample", sourcePinId: "rgb", targetNodeId: "output", targetPinId: "baseColor" }];
  const lowered = lowerMaterialDocument(doc, { functions: {} });
  if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
  const found: (string[] | null)[] = [];
  for (const samplers of [new Map(), new Map([["bumps", { flipGreenChannel: true } as const]]), new Map([["other", { flipGreenChannel: true } as const]])]) {
    setTextureSamplers(engine, samplers);
    const compiled = compileMaterialPlan(lowered.plan, { scene, name: "bumpy", resolveTexture: () => lease.resource as Texture });
    if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
    const mesh = MeshBuilder.CreateBox("box", {}, scene);
    mesh.material = compiled.material;
    await compiled.material.forceCompilationAsync(mesh);
    expect(compiled.material.isReadyForSubMesh(mesh, mesh.subMeshes[0]!)).toBe(true);
    const [, fragment] = compiled.material.compiledShaders.split("// Fragment shader");
    // After the texel is read and before anything is made of it.
    const turned = /vec4 (\w+) ?= ?[^;]*;\s*#ifdef (TEXTURE_GREEN_TURNED\d+)\s*\1\.g = 1\.0 - \1\.g;/.exec(fragment!) ?? /#ifdef (TEXTURE_GREEN_TURNED\d+)\s*(\w+)\.g = 1\.0 - \2\.g;/.exec(fragment!);
    expect(turned).not.toBeNull();
    found.push(mesh.subMeshes[0]!.effect!.defines.match(/TEXTURE_GREEN_TURNED\d+/g));
    mesh.dispose();
    compiled.dispose();
  }
  expect(found).toEqual([null, [expect.stringMatching(/^TEXTURE_GREEN_TURNED/)], null]);
  lease.release(); cache.dispose(); scene.dispose(); engine.dispose();
});

it("turns the green round for a vertex as for a pixel, under the one define of both", async () => {
  const engine = new NullEngine(), scene = new Scene(engine), source = new Texture(null, scene);
  const doc = createDefaultMaterialDocument();
  doc.nodes.push({ id: "sample", type: "texture.sample", position: { x: 0, y: 0 }, properties: { textureGuid: "bumps", colorSpace: "data" } });
  doc.edges = ["baseColor", "worldPositionOffset"].map((pin) => ({ id: pin, sourceNodeId: "sample", sourcePinId: "rgb", targetNodeId: "output", targetPinId: pin }));
  const lowered = lowerMaterialDocument(doc, { functions: {} });
  if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
  const compiled = compileMaterialPlan(lowered.plan, { scene, name: "bumpy", resolveTexture: () => source });
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
  expect(await compiled.ready).toEqual([]);
  const turns = compiled.material.compiledShaders.split("// Fragment shader").map((stage) => stage.match(/#ifdef TEXTURE_GREEN_TURNED\d+/g)?.length);
  expect(turns).toEqual([1, 1]);
  const samples = compiled.material.attachedBlocks.filter((block) => block instanceof QualityTextureBlock);
  const defined = new Set(samples.flatMap((block) => { const names: string[] = []; block.prepareDefines({ _areTexturesDirty: true, setValue: (name: string) => { names.push(name); } } as never); return names.filter((name) => name.startsWith("TEXTURE_GREEN_TURNED")); }));
  const named = new Set(compiled.material.compiledShaders.match(/TEXTURE_GREEN_TURNED\d+/g));
  expect(defined).toEqual(named);
  compiled.dispose(); scene.dispose(); engine.dispose();
});

it("keeps sampling the source without retrying every frame when a variant cannot be acquired", () => {
  const engine = new NullEngine();
  engine.getCaps().maxAnisotropy = 8;
  const scene = new Scene(engine);
  const cache = new ResourceCache();
  const lease = cache.acquireTexture("shared", engine, installAssetBytes(new Uint8Array([1, 2, 3])));
  const source = lease.resource as Texture;
  const block = new QualityTextureBlock("sample");
  block.texture = source;
  const material = new NodeMaterial("receiver", scene);
  const effect = { setTexture: vi.fn(), setFloat: vi.fn(), setMatrix: vi.fn() } as unknown as Effect;
  const acquire = vi.spyOn(cache, "acquireTexture").mockImplementation(() => { throw new Error("Texture replacement exceeds the live texture byte budget"); });
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    sceneRenderingSettings(scene).textureAnisotropy = 2;
    for (let frame = 0; frame < 3; frame++) expect(() => block.bind(effect, material)).not.toThrow();
    expect(acquire).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledOnce();
    expect(block.texture).toBe(source);
    expect(source.anisotropicFilteringLevel).toBe(4);
  } finally { warn.mockRestore(); acquire.mockRestore(); block.dispose(); lease.release(); cache.dispose(); scene.dispose(); engine.dispose(); }
});
