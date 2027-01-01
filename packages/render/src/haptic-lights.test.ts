import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { LightBlock } from "@babylonjs/core/Materials/Node/Blocks/Dual/lightBlock";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PBRMetallicRoughnessBlock } from "@babylonjs/core/Materials/Node/Blocks/PBR/pbrMetallicRoughnessBlock";
import { PointLight } from "@babylonjs/core/Lights/pointLight";
import { RectAreaLight } from "@babylonjs/core/Lights/rectAreaLight";
import { Scene } from "@babylonjs/core/scene";
import { ShadowGenerator } from "@babylonjs/core/Lights/Shadows/shadowGenerator";
import { Constants } from "@babylonjs/core/Engines/constants";
import { CubeTexture } from "@babylonjs/core/Materials/Textures/cubeTexture";
import { SphericalPolynomial } from "@babylonjs/core/Maths/sphericalPolynomial";
import { SpotLight } from "@babylonjs/core/Lights/spotLight";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Effect } from "@babylonjs/core/Materials/effect";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import type { AreaEmissionPixels } from "@haptic/assets";
import { normalizeRenderingQuality, normalizeShadowSettings, qualityPresetPatch } from "@haptic/core";
import { createDefaultMaterialDocument, createWaterMaterialDocument, lowerMaterialDocument, materialPinDefaultPropertyKey } from "@haptic/shader-graph";
import { areaEmissionTexture, setRectLightEmission, syncAreaEmissionLayers } from "./area-emission-array";
import { retainAreaLightLookup } from "./area-light-resources";
import { areaLightTable, provideAreaLightTable } from "./area-light-table";
import { environmentPlaceholderCube, HapticLightingBlock } from "./haptic-lighting-block";
import {
  HAPTIC_LIGHT_MAXIMUM, HAPTIC_SHADOW_VIEW_VEC4S, bindHapticClusters, bindHapticLights, forceClusterRebuilds, hapticLightBuffer, lightClusterDiagnostics,
  setHapticLightCulling, verifyLightClusterSlots,
} from "./haptic-lights";
import { CLUSTER_COUNT, CLUSTER_HEADER_FLOATS } from "./light-clusters";

/** Floats per shadow view record. */
const VIEW = HAPTIC_SHADOW_VIEW_VEC4S * 4;
import { isForwardLightExcluded } from "./light-policy";
import { PlanarMirrorCamera } from "./planar-mirror";
import { sceneRenderingSettings, updateSceneRenderingSettings } from "./render-settings";
import { drawOutsideSceneView } from "./render-target-capture";
import { compileMaterialPlan } from "./material-compiler";
import { setSceneRenderSettings } from "./scene-render-mode";
import { sceneLightingLimits, syncSceneLighting } from "./scene-lighting";
import { createPreviewLighting } from "./preview-lighting";
import { withSceneReadinessState } from "./scene-readiness-signal";
import { ViewportShadingOverlay } from "./viewport-shading-mode";
import { setSceneWorldDebug } from "./world-debug";
import { coalesceShadowDraws, createAtlasCascadedShadowGenerator, createAtlasShadowGenerator, shadowAtlasTexture } from "./shadow-atlas";
import { shadowAllocationCheckpoint } from "./shadow-map-factory";

/** An atlas edge for the tests that place tiles themselves. */
const EDGE = 2048;
/** Its pages' edge: four pages, a texture layer each. */
const PAGE = EDGE / 2;

const engines: NullEngine[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const engine of engines.splice(0)) engine.dispose();
});

/** A NullEngine Scene (the light block's shape, `test-support/light-block-engine.ts`). */
function host() {
  const engine = new NullEngine();
  engines.push(engine);
  const scene = new Scene(engine);
  new FreeCamera("camera", new Vector3(0, 0, -5), scene);
  return { engine, scene };
}

async function litBox(scene: Scene, document = createDefaultMaterialDocument()): Promise<{ mesh: Mesh; material: NodeMaterial }> {
  const lowered = lowerMaterialDocument(document);
  if (!lowered.ok) throw new Error("Invalid fixture");
  const compiled = compileMaterialPlan(lowered.plan, { scene, name: "lit" });
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
  expect(await compiled.ready).toEqual([]);
  const mesh = MeshBuilder.CreateBox("box", {}, scene);
  mesh.material = compiled.material;
  return { mesh, material: compiled.material };
}

/** The defines of the Effect `material` draws `mesh` with, after a lighting sync and a frame. */
async function drawnDefines(scene: Scene, mesh: Mesh, material: NodeMaterial): Promise<string[]> {
  syncSceneLighting(scene);
  await material.forceCompilationAsync(mesh);
  scene.render();
  expect(material.isReadyForSubMesh(mesh, mesh.subMeshes[0]!)).toBe(true);
  return mesh.subMeshes[0]!.effect!.defines.split("\n").filter((line) => /HAPTIC_|#define LIGHT\d|SPECULARTERM|MAXLIGHTCOUNT/.test(line));
}

describe("HapticLightingBlock and the HapticLights block", () => {
  it("lights PBR graphs from the light block, with no light define, so no light change recompiles them", async () => {
    const { scene } = host();
    new PointLight("lamp", new Vector3(0, 2, 0), scene);
    const { mesh, material } = await litBox(scene);
    expect(material.attachedBlocks.some((block) => block instanceof HapticLightingBlock)).toBe(true);
    expect(material.attachedBlocks.some((block) => block instanceof PBRMetallicRoughnessBlock)).toBe(false);
    const defines = await drawnDefines(scene, mesh, material);
    expect(defines.some((line) => /#define LIGHT\d/.test(line))).toBe(false);
    expect(material.compiledShaders).toContain("uniform HapticLights");
    const effect = mesh.subMeshes[0]!.effect;
    // Lights arriving, leaving and switching keep the Effect.
    new SpotLight("spot", new Vector3(1, 3, 0), Vector3.Down(), Math.PI / 3, 2, scene);
    new DirectionalLight("sun", new Vector3(0, -1, 0), scene);
    scene.lights[0]!.setEnabled(false);
    expect(await drawnDefines(scene, mesh, material)).toEqual(defines);
    expect(mesh.subMeshes[0]!.effect).toBe(effect);
  });

  it("compiles no lighting into a geometry pass that has no colour output and overwrites the colour's attachment", async () => {
    const { scene } = host();
    new PointLight("lamp", new Vector3(0, 2, 0), scene);
    const { material } = await litBox(scene);
    // The fragment source is the contract here: which preprocessor branch holds the lighting.
    const fragment = material.compiledShaders.slice(material.compiledShaders.indexOf("// Fragment shader"));
    const unlit = fragment.indexOf("#ifdef HAPTIC_UNLIT");
    const guard = fragment.indexOf("#elif defined(PREPASS) && !defined(PREPASS_COLOR) && (", unlit);
    const lit = fragment.indexOf("#else", guard);
    expect([unlit > -1, guard > unlit, lit > guard]).toEqual([true, true, true]);
    // The geometry branch is empty: the outputs keep the zero they were declared with.
    expect(fragment.slice(fragment.indexOf("\n", guard) + 1, lit)).toBe("");
    // The end of that conditional, past the conditionals nested in the lighting.
    let depth = 0, end = -1;
    for (let at = lit; at < fragment.length && end < 0; at = fragment.indexOf("\n", at) + 1) {
      const line = fragment.slice(at, fragment.indexOf("\n", at));
      if (/^#if/.test(line)) depth += 1;
      else if (/^#endif/.test(line) && depth-- === 0) end = at;
      if (fragment.indexOf("\n", at) < 0) break;
    }
    expect(end).toBeGreaterThan(lit);
    // The lighting, from its first statement on, is in the lit branch and nowhere else in main().
    const lighting = [...fragment.matchAll(/vec3 hapticN = normalize\(|hapticSurface hapticS;/g)].map((match) => match.index);
    expect(lighting).toHaveLength(2);
    expect(lighting.every((index) => index > lit && index < end)).toBe(true);
    // Only a pass whose first attachment is one of the surface's own data outputs: the colour written there is overwritten.
    const condition = fragment.slice(guard, fragment.indexOf("\n", guard));
    for (const output of ["PREPASS_DEPTH", "PREPASS_REFLECTIVITY", "PREPASS_NORMALIZED_VIEW_DEPTH", "PREPASS_WORLD_NORMAL"])
      expect(condition).toContain(`(defined(${output}) && ${output}_INDEX == 0)`);
    expect(condition).not.toContain("PREPASS_OBJECT_ID");
  });

  it("draws Base Color alone under the Unlit viewport mode, frozen or not, and lights again after it", async () => {
    const { scene } = host();
    new PointLight("lamp", new Vector3(0, 2, 0), scene);
    const { mesh, material } = await litBox(scene);
    material.freeze();
    const overlay = new ViewportShadingOverlay(scene);
    overlay.setMode("unlit");
    expect(await drawnDefines(scene, mesh, material)).toContain("#define HAPTIC_UNLIT");
    overlay.setMode("pbr");
    expect(await drawnDefines(scene, mesh, material)).not.toContain("#define HAPTIC_UNLIT");
    expect(scene.lightsEnabled).toBe(true);
  });

  it("compiles no lighting while worlddebug has lighting or shading off, and lights again after each", async () => {
    const { scene } = host();
    new PointLight("lamp", new Vector3(0, 2, 0), scene);
    const { mesh, material } = await litBox(scene);
    for (const part of ["lighting", "shading"] as const) {
      setSceneWorldDebug(scene, part, false);
      expect(await drawnDefines(scene, mesh, material), part).toContain("#define HAPTIC_UNLIT");
      setSceneWorldDebug(scene, part, true);
      expect(await drawnDefines(scene, mesh, material), part).not.toContain("#define HAPTIC_UNLIT");
    }
  });

  it("draws CEL as a define of the same graph, which a render-mode change re-prepares even when frozen", async () => {
    const { scene } = host();
    new PointLight("lamp", new Vector3(0, 2, 0), scene);
    setSceneRenderSettings(scene, { mode: "cel" });
    const { mesh, material } = await litBox(scene);
    const lighting = material.attachedBlocks.find((block) => block instanceof HapticLightingBlock);
    expect(lighting).toBeDefined();
    expect(material.attachedBlocks.some((block) => block instanceof LightBlock)).toBe(false);
    const cel = await drawnDefines(scene, mesh, material);
    expect(cel).toContain("#define HAPTIC_CEL");
    expect(cel.some((line) => /#define (LIGHT\d|HAPTIC_ENVIRONMENT)/.test(line))).toBe(false);
    expect(material.compiledShaders).toContain("hapticCelBand");
    // Frozen and drawn, as the editor holds library Materials: only a dirty mark re-prepares its defines.
    material.freeze();
    expect(await drawnDefines(scene, mesh, material)).toEqual(cel);
    setSceneRenderSettings(scene, { mode: "pbr" });
    expect(await drawnDefines(scene, mesh, material)).not.toContain("#define HAPTIC_CEL");
    expect(material.attachedBlocks.find((block) => block instanceof HapticLightingBlock)).toBe(lighting);
  });

  it("binds every texture a program declares: the split-sum table and the cube only where PBR declares them", async () => {
    const { scene } = host();
    const { mesh, material } = await litBox(scene);
    // Only a lit program declares the cube, and it does whether or not the Scene has an environment.
    expect(material.compiledShaders).toMatch(/#if defined\(HAPTIC_ENVIRONMENT\)\s+uniform samplerCube hapticEnvironmentSampler;/);
    // CEL reads neither the split-sum table nor the cube, so its programs declare and bind neither.
    for (const [mode, pbr] of [["pbr", true], ["cel", false]] as const) {
      setSceneRenderSettings(scene, { mode });
      await drawnDefines(scene, mesh, material);
      const effect = mesh.subMeshes[0]!.effect!, bound: string[] = [];
      vi.spyOn(effect, "setTexture").mockImplementation((name) => { bound.push(name); });
      material.bindForSubMesh(mesh.computeWorldMatrix(true), mesh, mesh.subMeshes[0]!);
      expect(bound, mode).toEqual(expect.arrayContaining(["hapticAreaLtcSampler", "hapticAreaEmissionSampler"]));
      expect(bound.includes("hapticEnvironmentBrdfSampler"), mode).toBe(pbr);
      expect(bound.includes("hapticEnvironmentSampler"), mode).toBe(pbr);
    }
  });

  it("takes the Engine's empty cube where no environment lights a mesh, making no render target inside a pass", () => {
    // An Engine with a context: its own raw 1 × 1 cube. Creating a render target would unbind the framebuffer in use.
    const empty = { isCube: true };
    const createRenderTargetCubeTexture = vi.fn();
    const context = { emptyCubeTexture: empty, createRenderTargetCubeTexture } as unknown as AbstractEngine;
    expect(environmentPlaceholderCube(context)).toEqual({ texture: empty, release: null });
    expect(createRenderTargetCubeTexture).not.toHaveBeenCalled();
    // A headless Engine has no raw cubes: a render target's, released with its Scene.
    const { engine, scene } = host();
    const created = vi.spyOn(engine, "createRenderTargetCubeTexture");
    const headless = environmentPlaceholderCube(engine);
    expect(created).toHaveBeenCalledTimes(1);
    const target = created.mock.results[0]!.value as { texture: unknown; dispose(): void };
    expect(headless.texture).toBe(target.texture);
    const disposed = vi.spyOn(target, "dispose");
    headless.release!();
    expect(disposed).toHaveBeenCalledTimes(1);
    expect(scene.isDisposed).toBe(false);
  });

  it("draws a lit Material with one program whatever environment lights its mesh, binding its presence and form in HapticEnvironment", async () => {
    const { engine, scene } = host();
    const uboBytes = new Map<unknown, Float32Array>();
    const createUbo = engine.createUniformBuffer.bind(engine);
    vi.spyOn(engine, "createUniformBuffer").mockImplementation((elements) => {
      const buf = createUbo(elements);
      uboBytes.set(buf, Float32Array.from(elements as ArrayLike<number>));
      return buf;
    });
    const updateUbo = engine.updateUniformBuffer.bind(engine);
    vi.spyOn(engine, "updateUniformBuffer").mockImplementation((buf, elements, offset, count) => {
      updateUbo(buf, elements, offset, count);
      uboBytes.set(buf, Float32Array.from(elements as ArrayLike<number>));
    });
    const { mesh, material } = await litBox(scene);
    const none = await drawnDefines(scene, mesh, material);
    expect(none).toContain("#define HAPTIC_ENVIRONMENT");
    const bound = () => {
      const effect = mesh.subMeshes[0]!.effect!;
      let envBuf: unknown;
      vi.spyOn(effect, "bindUniformBuffer").mockImplementation((buf, name) => { if (name === "HapticEnvironment") envBuf = buf; });
      material.bindForSubMesh(mesh.computeWorldMatrix(true), mesh, mesh.subMeshes[0]!);
      const data = uboBytes.get(envBuf);
      return { scale: data?.[19], form: data ? Array.from(data.subarray(20, 24)) : undefined };
    };
    // No environment: a scale of zero and zeroed form in the disabled UBO.
    expect(bound()).toEqual({ scale: 0, form: [0, 0, 0, 0] });
    const cube = (setup: (texture: CubeTexture) => void) => {
      const internal = engine.createTexture("sky", false, false, null);
      internal.isCube = true;
      internal._sphericalPolynomial = new SphericalPolynomial();
      const texture = new CubeTexture("", scene);
      texture._texture = internal;
      texture.level = 0.5;
      setup(texture);
      scene.environmentTexture = texture;
    };
    // A linear cube, then a reflection probe's gamma cube with a box, then an RGBD cube sampled with y inverted: each
    // draws with the program the mesh already had. The form is the box, the signs of y and z, and the encoding.
    cube((texture) => { texture.gammaSpace = false; });
    expect(await drawnDefines(scene, mesh, material)).toEqual(none);
    expect(bound()).toEqual({ scale: 0.5, form: [0, 1, 1, 0] });
    cube((texture) => { texture.boundingBoxSize = new Vector3(4, 4, 4); texture.gammaSpace = true; texture.invertZ = true; });
    expect(await drawnDefines(scene, mesh, material)).toEqual(none);
    expect(bound()).toEqual({ scale: 0.5, form: [1, 1, -1, 1] });
    cube((texture) => { texture.isRGBD = true; texture.coordinatesMode = Constants.TEXTURE_INVCUBIC_MODE; });
    expect(await drawnDefines(scene, mesh, material)).toEqual(none);
    expect(bound()).toEqual({ scale: 0.5, form: [0, -1, 1, 2] });
  });

  it("compiles the environment's light out of a Material whose Environment Influence is a constant 0, as built-in water's is", async () => {
    const { engine, scene } = host();
    const internal = engine.createTexture("sky", false, false, null);
    internal.isCube = true;
    internal._sphericalPolynomial = new SphericalPolynomial();
    const sky = new CubeTexture("", scene);
    sky._texture = internal;
    scene.environmentTexture = sky;
    const environment = /^#define HAPTIC_ENVIRONMENT$/;
    const lit = await litBox(scene);
    expect((await drawnDefines(scene, lit.mesh, lit.material)).some((line) => environment.test(line))).toBe(true);
    const document = createDefaultMaterialDocument("Dry");
    document.nodes.find((node) => node.id === "output")!.properties[materialPinDefaultPropertyKey("environmentInfluence")] = [0];
    const dry = await litBox(scene, document);
    expect((await drawnDefines(scene, dry.mesh, dry.material)).some((line) => environment.test(line))).toBe(false);
    const effect = dry.mesh.subMeshes[0]!.effect!, bound: string[] = [];
    vi.spyOn(effect, "setTexture").mockImplementation((name) => { bound.push(name); });
    dry.material.bindForSubMesh(dry.mesh.computeWorldMatrix(true), dry.mesh, dry.mesh.subMeshes[0]!);
    expect(bound).not.toContain("hapticEnvironmentSampler");
    // The water starter's constant node does the same.
    const water = await litBox(scene, createWaterMaterialDocument("Sea"));
    expect((await drawnDefines(scene, water.mesh, water.material)).some((line) => environment.test(line))).toBe(false);
  });

  it("binds the shadow atlas to every draw (plain depth only for Contact Hardening), and whether the drawn mesh receives shadows", async () => {
    const { scene } = host();
    const { mesh, material } = await litBox(scene);
    await drawnDefines(scene, mesh, material);
    const atlas = shadowAtlasTexture(scene);

    // Default PCF omits hapticShadowAtlasDepth.
    const pcfEffect = mesh.subMeshes[0]!.effect!, pcfAtlases: unknown[] = [], receivers: number[] = [];
    vi.spyOn(pcfEffect, "setDepthStencilTexture").mockImplementation((name, texture) => { pcfAtlases.push([name, texture]); });
    vi.spyOn(pcfEffect, "setFloat").mockImplementation((name, value) => {
      if (name === "hapticShadowReceiver") receivers.push(value);
      return pcfEffect;
    });
    for (const receives of [true, false]) {
      mesh.receiveShadows = receives;
      material.bindForSubMesh(mesh.computeWorldMatrix(true), mesh, mesh.subMeshes[0]!);
    }
    expect(receivers).toEqual([1, 0]);
    expect(pcfAtlases).toEqual([["hapticShadowAtlas", atlas], ["hapticShadowAtlas", atlas]]);

    // Contact Hardening (PCSS) compiles and binds both compare and plain depth samplers.
    updateSceneRenderingSettings(scene, { shadows: normalizeShadowSettings({ filter: "pcss" }) });
    await drawnDefines(scene, mesh, material);
    const pcssEffect = mesh.subMeshes[0]!.effect!, pcssAtlases: unknown[] = [];
    vi.spyOn(pcssEffect, "setDepthStencilTexture").mockImplementation((name, texture) => { pcssAtlases.push([name, texture]); });
    mesh.receiveShadows = true;
    material.bindForSubMesh(mesh.computeWorldMatrix(true), mesh, mesh.subMeshes[0]!);
    expect(pcssAtlases).toEqual([["hapticShadowAtlas", atlas], ["hapticShadowAtlasDepth", atlas]]);
  });

  it("binds the Scene's light, cluster, environment and Material record blocks at every draw of a frozen Material, a second mesh's that shares its program too", async () => {
    const { scene } = host();
    const { mesh, material } = await litBox(scene);
    await drawnDefines(scene, mesh, material);
    const second = mesh.clone("second");
    await vi.waitFor(() => expect(material.isReadyForSubMesh(second, second.subMeshes[0]!)).toBe(true));
    const effect = mesh.subMeshes[0]!.effect!;
    expect(second.subMeshes[0]!.effect).toBe(effect);
    material.freeze();
    const bound: string[] = [];
    vi.spyOn(effect, "bindUniformBuffer").mockImplementation((_buffer, name) => { bound.push(name); });
    // The first draw binds everything. Babylon skips the next one's bindings, as it shares the Material and the
    // Effect.
    material.bindForSubMesh(mesh.computeWorldMatrix(true), mesh, mesh.subMeshes[0]!);
    bound.length = 0;
    material.bindForSubMesh(second.computeWorldMatrix(true), second, second.subMeshes[0]!);
    expect(bound.filter((name) => name.startsWith("Haptic")).sort()).toEqual(["HapticClusters", "HapticEnvironment", "HapticLights", "HapticMaterial"]);
  });

  it("reads the atlas plainly on WebGL2 through a sampler object without compare on its own unit, which a texture bound there next does without", async () => {
    const { engine, scene } = host();
    setSceneRenderSettings(scene, { shadows: normalizeShadowSettings({ filter: "pcss" }) });
    const { mesh, material } = await litBox(scene);
    await drawnDefines(scene, mesh, material);
    // The WebGL2 context's sampler objects, which NullEngine has none of.
    const created: object[] = [], parameters = new Map<number, number>(), bound = new Map<number, object | null>();
    const gl = {
      TEXTURE_2D: 0x0de1, TEXTURE_MIN_FILTER: 0x2801, TEXTURE_MAG_FILTER: 0x2800, TEXTURE_WRAP_S: 0x2802, TEXTURE_WRAP_T: 0x2803,
      TEXTURE_COMPARE_MODE: 0x884c, NEAREST: 0x2600, CLAMP_TO_EDGE: 0x812f, NONE: 0,
      createSampler: () => { const sampler = {}; created.push(sampler); return sampler; },
      samplerParameteri: (_sampler: object, name: number, value: number) => parameters.set(name, value),
      bindSampler: (unit: number, sampler: object | null) => bound.set(unit, sampler),
      deleteSampler: (sampler: object) => deleted.push(sampler),
      isSampler: (sampler: object) => created.includes(sampler),
      isContextLost: () => false,
      texParameteri: () => {},
    };
    const deleted: object[] = [];
    Object.assign(engine, { _webGLVersion: 2, _gl: gl });
    // A draw's bind sets the engine up; its Effect binds the atlas to two units by name, as NullEngine's Effects, which
    // hold no sampler locations, cannot.
    material.bindForSubMesh(mesh.computeWorldMatrix(true), mesh, mesh.subMeshes[0]!);
    const [compare, plain] = [2, 3];
    engine.setDepthStencilTexture(compare, null, shadowAtlasTexture(scene), "hapticShadowAtlas");
    engine.setDepthStencilTexture(plain, null, shadowAtlasTexture(scene), "hapticShadowAtlasDepth");
    expect(created).toHaveLength(1);
    expect(bound.get(plain)).toBe(created[0]);
    expect(bound.get(compare)).toBeNull();
    expect([...parameters]).toEqual([
      [gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
      [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_COMPARE_MODE, gl.NONE],
    ]);
    // Another texture on that unit samples with its own state.
    engine.setTexture(plain, null, shadowAtlasTexture(scene), "anything");
    expect(bound.get(plain)).toBeNull();
    // The context can outlive the Engine: its sampler goes with the Engine.
    expect(deleted).toEqual([]);
    engine.onDisposeObservable.notifyObservers(engine);
    expect(deleted).toEqual(created);
  });

  it("makes no atlas sampler object while the context is lost, and binds a new one after the restore, never one the lost context made", async () => {
    const { engine, scene } = host();
    setSceneRenderSettings(scene, { shadows: normalizeShadowSettings({ filter: "pcss" }) });
    const { mesh, material } = await litBox(scene);
    await drawnDefines(scene, mesh, material);
    // A WebGL2 context that can be lost: objects it creates meanwhile, and those it held, are never valid again.
    let lost = false;
    const valid = new Set<object>(), created: object[] = [], bound = new Map<number, object | null>();
    const gl = {
      TEXTURE_2D: 0x0de1, TEXTURE_MIN_FILTER: 0x2801, TEXTURE_MAG_FILTER: 0x2800, TEXTURE_WRAP_S: 0x2802, TEXTURE_WRAP_T: 0x2803,
      TEXTURE_COMPARE_MODE: 0x884c, NEAREST: 0x2600, CLAMP_TO_EDGE: 0x812f, NONE: 0,
      createSampler: () => { const sampler = {}; created.push(sampler); if (!lost) valid.add(sampler); return sampler; },
      samplerParameteri: () => {},
      bindSampler: (unit: number, sampler: object | null) => { if (!lost) bound.set(unit, sampler); },
      deleteSampler: (sampler: object) => valid.delete(sampler),
      isSampler: (sampler: object) => valid.has(sampler),
      isContextLost: () => lost,
      texParameteri: () => {},
    };
    Object.assign(engine, { _webGLVersion: 2, _gl: gl });
    material.bindForSubMesh(mesh.computeWorldMatrix(true), mesh, mesh.subMeshes[0]!);
    const plain = 3;
    const draw = () => engine.setDepthStencilTexture(plain, null, shadowAtlasTexture(scene), "hapticShadowAtlasDepth");
    draw();
    const [before] = created;
    expect(bound.get(plain)).toBe(before);

    lost = true;
    valid.clear();
    engine.onContextLostObservable.notifyObservers(engine);
    // A frame drawn while the context is lost.
    material.bindForSubMesh(mesh.computeWorldMatrix(true), mesh, mesh.subMeshes[0]!);
    draw();
    expect(created).toEqual([before]);

    // Babylon's restore forgets what each unit holds, rebuilds, then tells its observers.
    lost = false;
    engine.wipeCaches(true);
    engine.onContextRestoredObservable.notifyObservers(engine);
    draw();
    expect(created).toHaveLength(2);
    expect(bound.get(plain)).toBe(created[1]);
    expect(valid.has(created[1]!)).toBe(true);
  });

  it("binds environment and Material record buffers made after a restore, never those of the lost context", async () => {
    const { engine, scene } = host();
    const { mesh, material } = await litBox(scene);
    const twin = (await litBox(scene)).material;
    await drawnDefines(scene, mesh, material);
    const made = new Set<unknown>();
    const create = engine.createUniformBuffer.bind(engine);
    vi.spyOn(engine, "createUniformBuffer").mockImplementation((...args) => { const buffer = create(...args); made.add(buffer); return buffer; });
    const effect = mesh.subMeshes[0]!.effect!;
    const bound = new Map<string, unknown>();
    vi.spyOn(effect, "bindUniformBuffer").mockImplementation((buffer, name) => { bound.set(name, buffer); });
    const bind = (drawn: NodeMaterial) => {
      bound.clear();
      // Babylon skips the binds of a Material it has just bound.
      scene.resetCachedMaterial();
      drawn.bindForSubMesh(mesh.computeWorldMatrix(true), mesh, mesh.subMeshes[0]!);
      return { environment: bound.get("HapticEnvironment"), record: bound.get("HapticMaterial") };
    };
    const before = bind(material);
    expect(before.environment).toBeDefined();
    expect(before.record).toBeDefined();
    // Materials of one graph and values bind one record buffer.
    expect(bind(twin).record).toBe(before.record);

    // Babylon's restore rebuilds its own UniformBuffer wrappers, then tells its observers.
    made.clear();
    engine.onContextRestoredObservable.notifyObservers(engine);
    const after = bind(material);
    expect(after.environment).not.toBe(before.environment);
    expect(after.record).not.toBe(before.record);
    expect(made.has(after.environment)).toBe(true);
    expect(made.has(after.record)).toBe(true);
    // They share the new buffer.
    expect(bind(twin).record).toBe(after.record);
    expect(bind(material).environment).toBe(after.environment);
  });

  it("writes the Scene's lights as records, the first hemispheric light as the fill and rect lights by their half extents", async () => {
    const { scene } = host();
    const fill = new HemisphericLight("fill", Vector3.Up(), scene);
    fill.diffuse = new Color3(0.5, 0.5, 1);
    fill.groundColor = new Color3(0.2, 0.1, 0);
    fill.intensity = 2;
    new HemisphericLight("second fill", Vector3.Up(), scene);
    const sun = new DirectionalLight("sun", new Vector3(0, -2, 0), scene);
    sun.intensity = 3;
    const lamp = new PointLight("lamp", new Vector3(1, 2, 3), scene);
    lamp.range = 7;
    const spot = new SpotLight("spot", new Vector3(0, 4, 0), new Vector3(0, -2, 0), Math.PI / 2, 2, scene);
    spot.range = 9;
    spot.innerAngle = Math.PI / 3;
    new PointLight("dark", new Vector3(0, 0, 0), scene).intensity = 0;
    // A Babylon rect light without the tables in place would fetch them.
    retainAreaLightLookup(scene);
    const panel = new RectAreaLight("panel", new Vector3(1, 2, 3), 4, 2, scene);
    panel.intensity = 2;
    syncSceneLighting(scene);
    const buffer = hapticLightBuffer(scene) as unknown as { _bufferData: Float32Array; _uniformLocations: Record<string, number> };
    const read = (name: string, length: number) => [...buffer._bufferData.subarray(buffer._uniformLocations[name]!, buffer._uniformLocations[name]! + length)];
    expect(read("hapticCounts", 4)).toEqual([1, 1, 1, 1]);
    expect(read("hapticFillDirection", 4)).toEqual([0, 1, 0, 1]);
    expect(read("hapticFillSky", 3)).toEqual([1, 1, 2]);
    expect(read("hapticFillGround", 3).map((value) => Math.round(value * 10) / 10)).toEqual([0.4, 0.2, 0]);
    expect(read("hapticDirectional", 8)).toEqual([0, -2, 0, sun.radius, 3, 3, 3, 0].map(Math.fround));
    expect(read("hapticPoint", 12)).toEqual([1, 2, 3, lamp.radius, 1, 1, 1, 7, -1, 0, 0, 0].map(Math.fround));
    expect(read("hapticSpot", 16).map((value) => Math.round(value * 1000) / 1000)).toEqual([0, 4, 0, 0, 0, -1, 0, 0.707, 1, 1, 1, 9, -1, 0.866, 0, 0]);
    const scaled = Math.fround(panel.getScaledIntensity());
    // No emission: layer -1, its flat colour.
    expect(read("hapticRect", 16)).toEqual([1, 2, 3, 0, 2, 0, 0, 0, 0, 1, 0, 0, scaled, scaled, scaled, -1]);
    expect(scene._ltcTextures).toBeDefined();
    // Not before its tables are loaded: it would light wrongly.
    const table = areaLightTable();
    provideAreaLightTable(null);
    try {
      syncSceneLighting(scene);
      expect(read("hapticCounts", 4)).toEqual([1, 1, 1, 0]);
    } finally { provideAreaLightTable(table); }
    syncSceneLighting(scene);
    expect(read("hapticCounts", 4)).toEqual([1, 1, 1, 1]);
    expect(HAPTIC_LIGHT_MAXIMUM.point).toBeGreaterThan(0);
    // The Unlit viewport: Babylon's materials light with no light, and so does the block.
    scene.lightsEnabled = false;
    syncSceneLighting(scene);
    expect(read("hapticCounts", 4)).toEqual([0, 0, 0, 0]);
    expect(read("hapticFillDirection", 4)[3]).toBe(0);
  });

  it("asks a caster for the same depth defines for a spot light's tile and a point light's faces", () => {
    const { engine, scene } = host();
    engine._features.supportShadowSamplers = true;
    const caster = MeshBuilder.CreateBox("caster", {}, scene);
    const spot = createAtlasShadowGenerator(new SpotLight("spot", new Vector3(0, 4, 0), new Vector3(0, -1, 0), Math.PI / 2, 2, scene), EDGE / 4, EDGE)!;
    const point = createAtlasShadowGenerator(new PointLight("point", new Vector3(0, 4, 0), scene), EDGE / 4, EDGE)!;
    const defines = (generator: ShadowGenerator) => {
      generator.usePercentageCloserFiltering = true;
      return (generator as unknown as { _prepareShadowDefines(subMesh: unknown, instances: boolean, defines: string[], transparent: boolean): string[] })
        ._prepareShadowDefines(caster.subMeshes[0]!, false, [], false);
    };
    // One program then draws the caster into both: Babylon's light-class define, which no shader reads, is gone, and
    // the point light's casters write no distance, a colour the depth-only atlas has no attachment for.
    expect(defines(point)).toEqual(defines(spot));
    expect(defines(point).filter((define) => define.includes("SM_LIGHTTYPE_"))).toEqual([]);
    expect(defines(point).filter((define) => define.includes("SM_USEDISTANCE"))).toEqual(["#define SM_USEDISTANCE 0"]);
  });

  it("names each spot light's shadow view of the atlas in its record, after the sun's: its transform, tile, darkness, filter and Contact Hardening's terms", () => {
    const { engine, scene } = host();
    // WebGL2's compare samplers, which Babylon needs for PCF and Contact Hardening (NullEngine has none).
    engine._features.supportShadowSamplers = true;
    const spots = [0, 1, 2].map((index) => new SpotLight(`spot ${index}`, new Vector3(index, 4, 0), new Vector3(0, -1, 0), Math.PI / 2, 2, scene));
    spots[1]!.shadowMinZ = 0.5;
    spots[1]!.shadowMaxZ = 20;
    const [first, second] = [spots[0]!, spots[1]!].map((spot) => createAtlasShadowGenerator(spot, EDGE / 2, EDGE)!);
    second!.filteringQuality = ShadowGenerator.QUALITY_MEDIUM;
    second!.setDarkness(0.25);
    second!.useContactHardeningShadow = true;
    second!.contactHardeningLightSizeUVRatio = 0.08;
    syncSceneLighting(scene);
    const buffer = hapticLightBuffer(scene) as unknown as { _bufferData: Float32Array; _uniformLocations: Record<string, number> };
    const read = (name: string, from: number, length: number) =>
      [...buffer._bufferData.subarray(buffer._uniformLocations[name]! + from, buffer._uniformLocations[name]! + from + length)];
    const views = () => [0, 1, 2].map((index) => read("hapticSpot", index * 16 + 12, 1)[0]);
    // The first four views are the sun's; the third spot casts no shadow.
    expect(views()).toEqual([4, 5, -1]);
    expect(read("hapticShadowViews", 4 * VIEW, 16)).toEqual([...first!.getTransformMatrix().m].map(Math.fround));
    // Each fills one of the atlas's four pages: its tile in that page's coordinates, and the page (the texture layer).
    const texel = 1 / PAGE;
    expect(read("hapticShadowViews", 4 * VIEW + 16, 8)).toEqual([0, 0, 1, texel, 0, 2, 0, 0].map(Math.fround));
    expect(read("hapticShadowViews", 4 * VIEW + 29, 1)).toEqual([0]);
    // Contact Hardening at medium quality, and the planes of its perspective view and the light's size.
    expect(read("hapticShadowViews", 5 * VIEW + 16, 8)).toEqual([0, 0, 1, texel, 0.25, 4, 0, 0].map(Math.fround));
    expect(read("hapticShadowViews", 5 * VIEW + 29, 1)).toEqual([1]);
    read("hapticShadowViews", 5 * VIEW + 24, 4).forEach((value, index) => expect(value).toBeCloseTo([0.5, 20, 0, 0.08][index]!, 4));
    // Under automatic bias it compares against the receiver's plane.
    first!.autoBias = true;
    syncSceneLighting(scene);
    expect([read("hapticShadowViews", 4 * VIEW + 23, 1), read("hapticShadowViews", 5 * VIEW + 23, 1)]).toEqual([[1], [0]]);
    // A light's or the Scene's shadows switched off sample none.
    spots[0]!.shadowEnabled = false;
    syncSceneLighting(scene);
    expect(views()).toEqual([-1, 4, -1]);
    scene.shadowsEnabled = false;
    syncSceneLighting(scene);
    expect(views()).toEqual([-1, -1, -1]);
    // Two more tiles of a quarter fill the atlas; disposing a map frees its tile.
    expect([createAtlasShadowGenerator(spots[2]!, EDGE / 2, EDGE), createAtlasShadowGenerator(spots[2]!, EDGE / 2, EDGE)].every(Boolean)).toBe(true);
    expect(createAtlasShadowGenerator(spots[2]!, EDGE / 4, EDGE)).toBeNull();
    first!.dispose();
    expect(createAtlasShadowGenerator(spots[0]!, EDGE / 2, EDGE)!.tile).toEqual({ layer: 0, x: 0, y: 0, size: EDGE / 2 });
  });

  it("writes the shadowed sun's cascades as views, and how the block chooses between them, as they were last drawn", () => {
    const { engine, scene } = host();
    engine._features.supportCSM = true;
    const sun = new DirectionalLight("sun", new Vector3(0.2, -1, 0.3), scene);
    const generator = createAtlasCascadedShadowGenerator(sun, EDGE / 4, 3, EDGE)!;
    generator.cascadeBlendPercentage = 0.05;
    generator.fadeFraction = 0.1;
    expect(generator.numCascades).toBe(3);
    syncSceneLighting(scene);
    const buffer = hapticLightBuffer(scene) as unknown as { _bufferData: Float32Array; _uniformLocations: Record<string, number> };
    const read = (name: string, from: number, length: number) =>
      [...buffer._bufferData.subarray(buffer._uniformLocations[name]! + from, buffer._uniformLocations[name]! + from + length)];
    // w marks the shadowed sun; its record: three cascades, blending over their last twentieth, fading over the last
    // tenth of the shadow distance, from view 0.
    expect(read("hapticDirectional", 7, 1)).toEqual([1]);
    expect(read("hapticSunShadow", 0, 4).map((value) => Math.round(value * 1000) / 1000)).toEqual([3, 20, 0.1, 0]);
    // Each cascade a tile, its depth clamped.
    const texel = Math.fround(1 / PAGE);
    expect([0, 1, 2].map((view) => read("hapticShadowViews", view * VIEW + 16, 8))).toEqual([
      [0, 0, 0.5, texel, 0, 2, 1, 0], [0.5, 0, 0.5, texel, 0, 2, 1, 0], [0, 0.5, 0.5, texel, 0, 2, 1, 0],
    ]);
    // Drawn, the views and splits are the ones the cascades were drawn with, and the block takes them at once.
    scene.incrementRenderId();
    scene.updateTransformMatrix(true);
    generator.getShadowMap()!.render();
    expect(generator.cascadeEnds.every((end) => end > 0)).toBe(true);
    expect(read("hapticSunShadow", 8, 3)).toEqual(generator.cascadeEnds.slice(0, 3).map(Math.fround));
    expect(read("hapticShadowViews", VIEW, 16)).toEqual([...generator.getCascadeTransformMatrix(1)!.m].map(Math.fround));
    // Contact Hardening's corrections toward the first cascade, as drawn: its orthographic projection's width, height and
    // depth range over the first's (Babylon's from the cascades' extents), and the light's size.
    const first = generator.getCascadeProjectionMatrix(0)!.m;
    [0, 1, 2].forEach((view) => {
      const projection = generator.getCascadeProjectionMatrix(view)!.m;
      read("hapticShadowViews", view * VIEW + 24, 4).forEach((value, index) =>
        expect(value).toBeCloseTo([projection[0]! / first[0]!, projection[5]! / first[5]!, first[10]! / projection[10]!, 0.1][index]!, 4));
      // The filter's texel ratio: the first cascade's world texel over this one's, on the coarser axis (equal tiles here,
      // so the projections' scales), which picks the kernel holding the first cascade's width in the world.
      expect(read("hapticShadowViews", view * VIEW + 28, 1)[0]).toBeCloseTo(
        Math.min(1, projection[0]! / first[0]!, projection[5]! / first[5]!), 4);
    });
    expect(read("hapticShadowViews", 2 * VIEW + 28, 1)[0]).toBeLessThan(1);
    // The camera's view depth plane: its forward axis and the camera's depth.
    const plane = read("hapticSunShadow", 4, 4);
    const camera = scene.activeCamera!;
    expect(plane[0]! * camera.globalPosition.x + plane[1]! * camera.globalPosition.y + plane[2]! * camera.globalPosition.z + plane[3]!).toBeCloseTo(0);
  });

  it("draws a point light's shadow as six face tiles of the atlas, in Babylon's face order, filtered with PCF", () => {
    const { scene } = host();
    const lamp = new PointLight("lamp", new Vector3(0, 2, 0), scene);
    const generator = createAtlasShadowGenerator(lamp, EDGE / 4, EDGE)!;
    generator.usePercentageCloserFiltering = true;
    // Babylon's own cube maps fall back to Poisson sampling.
    expect([generator.tiles.length, generator.filter]).toEqual([6, ShadowGenerator.FILTER_PCF]);
    syncSceneLighting(scene);
    const buffer = hapticLightBuffer(scene) as unknown as { _bufferData: Float32Array; _uniformLocations: Record<string, number> };
    const read = (name: string, from: number, length: number) =>
      [...buffer._bufferData.subarray(buffer._uniformLocations[name]! + from, buffer._uniformLocations[name]! + from + length)];
    // Its record's shadow: the first view after the sun's and six faces.
    expect(read("hapticPoint", 8, 4)).toEqual([4, 6, 0, 0]);
    // Drawn, each face's view is the one Babylon drew that face with: face 2 looks down.
    generator.getShadowMap()!.render();
    const below = Vector3.TransformCoordinates(new Vector3(0, 0, 0), generator.drawnViews[2]!);
    const above = Vector3.TransformCoordinates(new Vector3(0, 0, 0), generator.drawnViews[3]!);
    expect([Math.abs(below.x) < 1e-6 && Math.abs(below.y) < 1e-6, below.z > 0 && below.z < 1]).toEqual([true, true]);
    expect(above.z < 0 || above.z > 1).toBe(true);
    expect(read("hapticShadowViews", (4 + 2) * VIEW, 16)).toEqual([...generator.drawnViews[2]!.m].map(Math.fround));
  });

  it("uploads the light block only when what it holds changed, and once for maps drawn one after another", () => {
    // The breaks: a block uploaded on every sync or map draw whether or not anything changed (a dynamic buffer, which
    // keeps no copy to compare), or uploaded after each map of a shadow pass instead of once after the last.
    const { engine, scene } = host();
    const spot = new SpotLight("spot", new Vector3(0, 4, 0), new Vector3(0, -1, 0), Math.PI / 2, 2, scene);
    const spotMap = createAtlasShadowGenerator(spot, EDGE / 4, EDGE)!;
    const lamp = new PointLight("lamp", new Vector3(3, 2, 0), scene);
    const lampMap = createAtlasShadowGenerator(lamp, EDGE / 4, EDGE)!;
    syncSceneLighting(scene);
    const block = hapticLightBuffer(scene) as unknown as {
      getBuffer(): unknown; _bufferData: Float32Array; _uniformLocations: Record<string, number>;
    };
    let uploads = 0;
    const upload = engine.updateUniformBuffer.bind(engine);
    vi.spyOn(engine, "updateUniformBuffer").mockImplementation((buffer, elements, offset, count) => {
      if (buffer === block.getBuffer()) uploads++;
      upload(buffer, elements, offset, count);
    });
    // A still Scene's frames write the same lights: nothing is uploaded.
    syncSceneLighting(scene);
    syncSceneLighting(scene);
    expect(uploads).toBe(0);
    // A moved light is.
    lamp.position.x = 4;
    syncSceneLighting(scene);
    expect(uploads).toBe(1);
    // A shadow pass draws both maps: the block takes their views once, after the last, as it would after each.
    const read = (name: string, from: number, length: number) =>
      [...block._bufferData.subarray(block._uniformLocations[name]! + from, block._uniformLocations[name]! + from + length)];
    const view = (index: number) => read("hapticShadowViews", index * VIEW, 16);
    // Each record names its first view.
    const spotView = read("hapticSpot", 12, 1)[0]!;
    const lampView = read("hapticPoint", 8, 1)[0]!;
    expect([spotView, lampView].every((first) => first >= 0)).toBe(true);
    uploads = 0;
    coalesceShadowDraws(scene, () => {
      spotMap.getShadowMap()!.render();
      expect(uploads).toBe(0);
      lampMap.getShadowMap()!.render();
      expect(uploads).toBe(0);
    });
    expect(uploads).toBe(1);
    expect(view(spotView)).toEqual([...spotMap.drawnViews[0]!.m].map(Math.fround));
    expect(view(lampView + 2)).toEqual([...lampMap.drawnViews[2]!.m].map(Math.fround));
    // Outside a pass (a reflection's own maps), each map's views reach the block as it draws.
    lamp.position.x = 5;
    lampMap.getShadowMap()!.render();
    expect(view(lampView + 2)).toEqual([...lampMap.drawnViews[2]!.m].map(Math.fround));
  });

  it("writes the sun's cascades of the camera rendering: a view's own map while it draws, the scene view's after", () => {
    const { engine, scene } = host();
    engine._features.supportCSM = true;
    const main = scene.activeCamera!;
    const capture = new FreeCamera("capture", new Vector3(20, 6, 20), scene);
    scene.activeCamera = main;
    const sun = new DirectionalLight("sun", new Vector3(0.2, -1, 0.3), scene);
    createAtlasCascadedShadowGenerator(sun, EDGE / 4, 2, EDGE)!;
    // A High or Full Quality capture's own cascades, keyed to its camera.
    const own = createAtlasCascadedShadowGenerator(sun, EDGE / 4, 2, EDGE, capture)!;
    const spot = new SpotLight("spot", new Vector3(0, 4, 0), new Vector3(0, -1, 0), Math.PI / 2, 2, scene);
    const lamp = createAtlasShadowGenerator(spot, EDGE / 4, EDGE)!;
    syncSceneLighting(scene);
    const buffer = hapticLightBuffer(scene) as unknown as {
      _bufferData: Float32Array; _uniformLocations: Record<string, number>; update(): void;
    };
    const read = (name: string, from: number, length: number) =>
      [...buffer._bufferData.subarray(buffer._uniformLocations[name]! + from, buffer._uniformLocations[name]! + from + length)];
    const tiles = () => [0, 1].map((view) => read("hapticShadowViews", view * VIEW + 16, 2));
    const scene0 = tiles();
    expect(scene0).toEqual([[0, 0], [0.5, 0]]);
    const update = vi.spyOn(buffer, "update");
    scene.activeCamera = capture;
    expect(tiles()).toEqual(own.tiles.map((tile) => [tile.x / PAGE, tile.y / PAGE]));
    // The spot light's view keeps its place.
    expect(read("hapticSpot", 12, 1)).toEqual([4]);
    expect(read("hapticShadowViews", 4 * VIEW + 16, 2)).toEqual([lamp.tile.x / PAGE, lamp.tile.y / PAGE]);
    scene.activeCamera = main;
    expect(tiles()).toEqual(scene0);
    expect(update).toHaveBeenCalledTimes(2);
    // A camera without its own map samples the scene view's: nothing to write.
    scene.activeCamera = new FreeCamera("other", Vector3.Zero(), scene);
    expect(update).toHaveBeenCalledTimes(2);
    // A readiness probe of the capture's view, within the scene view's frame: it puts its camera in place and back
    // unannounced, and its map reports a draw meanwhile. The scene view draws next, with its own.
    scene.activeCamera = main;
    scene.setSceneUniformBuffer(scene.createSceneUniformBuffer());
    scene.updateTransformMatrix(true);
    drawOutsideSceneView(scene, () => withSceneReadinessState(scene, () => {
      scene._activeCamera = capture;
      own.getShadowMap()!.isReadyForRendering();
      expect(tiles()).not.toEqual(scene0);
      return true;
    }));
    expect(scene.activeCamera).toBe(main);
    expect(tiles()).toEqual(scene0);
  });

  it.each([true, false])("keeps lights and shadows in place for every eye that draws (Large World Rendering %s)", (useFloatingOrigin) => {
    const engine = new NullEngine();
    engines.push(engine);
    engine._features.supportCSM = true;
    const scene = new Scene(engine, { useFloatingOrigin });
    const main = new FreeCamera("main", new Vector3(1000, 0, 0), scene);
    const capture = new FreeCamera("capture", new Vector3(0, 0, -50), scene);
    for (const camera of [main, capture]) camera.computeWorldMatrix();
    scene.activeCamera = main;
    new PointLight("lamp", new Vector3(1010, 5, 0), scene);
    createAtlasCascadedShadowGenerator(new DirectionalLight("sun", new Vector3(0.2, -1, 0.3), scene), EDGE / 4, 2, EDGE);
    createAtlasShadowGenerator(new SpotLight("spot", new Vector3(1000, 20, 0), new Vector3(0, -1, 0), 1, 1, scene), EDGE / 4, EDGE);
    syncSceneLighting(scene);
    const buffer = hapticLightBuffer(scene) as unknown as { _bufferData: Float32Array; _uniformLocations: Record<string, number>; update(): void };
    const read = (name: string, from: number, length: number) =>
      [...buffer._bufferData.subarray(buffer._uniformLocations[name]! + from, buffer._uniformLocations[name]! + from + length)];
    const update = vi.spyOn(buffer, "update");
    const effect = { bindUniformBuffer: () => {} } as unknown as Effect;
    /** The lamp, and where the sun's first cascade and the spot light's map put the world's origin, all as `eye` reads them. */
    const seenFrom = (eye: Vector3) => {
      const from = scene.floatingOriginMode ? eye : Vector3.Zero();
      return [
        ...Vector3.FromArray(read("hapticPoint", 0, 3)).add(from).asArray(),
        ...[0, 4].flatMap((view) => Vector3.TransformCoordinates(from.negate(), Matrix.FromArray(read("hapticShadowViews", view * VIEW, 16))).asArray()),
      ].map((value) => Math.round(value * 100) / 100 + 0);
    };
    bindHapticLights(scene, effect);
    const placed = seenFrom(main.globalPosition);
    expect(placed.slice(0, 3)).toEqual([1010, 5, 0]);
    // A Fast capture has no sun map of its own.
    scene.activeCamera = capture;
    scene.updateTransformMatrix();
    bindHapticClusters(scene, effect);
    expect(seenFrom(capture.globalPosition)).toEqual(placed);
    // A probe's faces draw from its centre, without another active camera.
    scene._forcedViewPosition = new Vector3(400, 30, 0);
    bindHapticLights(scene, effect);
    expect(seenFrom(scene._forcedViewPosition)).toEqual(placed);
    scene._forcedViewPosition = null;
    scene.activeCamera = main;
    bindHapticLights(scene, effect);
    expect(seenFrom(main.globalPosition)).toEqual(placed);
    expect(update).toHaveBeenCalledTimes(useFloatingOrigin ? 3 : 0);
  });

  it("draws a planar reflection without a sun map of its own with no sun cascades, and keeps its spot shadow", () => {
    const { engine, scene } = host();
    engine._features.supportCSM = true;
    const main = scene.activeCamera!;
    const reflection = new PlanarMirrorCamera("mirror", new Vector3(0, 2, 10), scene, false);
    const sun = new DirectionalLight("sun", new Vector3(0.2, -1, 0.3), scene);
    createAtlasCascadedShadowGenerator(sun, EDGE / 4, 2, EDGE)!;
    const spot = new SpotLight("spot", new Vector3(0, 4, 0), new Vector3(0, -1, 0), Math.PI / 2, 2, scene);
    const lamp = createAtlasShadowGenerator(spot, EDGE / 4, EDGE)!;
    syncSceneLighting(scene);
    const buffer = hapticLightBuffer(scene) as unknown as { _bufferData: Float32Array; _uniformLocations: Record<string, number> };
    const read = (name: string, from: number, length: number) =>
      [...buffer._bufferData.subarray(buffer._uniformLocations[name]! + from, buffer._uniformLocations[name]! + from + length)];
    const sunRecord = () => read("hapticSunShadow", 0, 16);
    const drawn = sunRecord();
    // The scene view's two cascades.
    expect(drawn[0]).toBe(2);
    const spotView = () => [read("hapticSpot", 12, 1), read("hapticShadowViews", 4 * VIEW + 16, 2)];
    const lampView = [[4], [lamp.tile.x / PAGE, lamp.tile.y / PAGE]];
    expect(spotView()).toEqual(lampView);
    // While the reflection draws, the block holds no sun cascades: the sun's shadow factor is 1 (lit), and the sun still
    // marks itself shadowed, so no light define changes. The spot light keeps its shadow view.
    scene.activeCamera = reflection;
    expect(sunRecord()).toEqual(Array(16).fill(0));
    expect(read("hapticDirectional", 7, 1)).toEqual([1]);
    expect(spotView()).toEqual(lampView);
    // The scene view's camera active again: its cascades are back as they were.
    scene.activeCamera = main;
    expect(sunRecord()).toEqual(drawn);
    expect(spotView()).toEqual(lampView);
  });

  it("keeps every Material's defines while a planar reflection draws, under a sun with Contact Hardening", () => {
    const { engine, scene } = host();
    engine._features.supportCSM = true;
    engine._features.supportShadowSamplers = true;
    const main = scene.activeCamera!;
    const reflection = new PlanarMirrorCamera("mirror", new Vector3(0, 2, 10), scene, false);
    const sun = new DirectionalLight("sun", new Vector3(0.2, -1, 0.3), scene);
    const cascades = createAtlasCascadedShadowGenerator(sun, EDGE / 4, 2, EDGE)!;
    const changed = vi.fn();
    sceneRenderingSettings(scene).listeners.add(changed);
    cascades.useContactHardeningShadow = true;
    syncSceneLighting(scene);
    // The settings listeners mark every Material dirty: once for the sun's filter, never for the camera that draws.
    expect(changed).toHaveBeenCalledTimes(1);
    for (const camera of [reflection, main, reflection, main]) { scene.activeCamera = camera; syncSceneLighting(scene); }
    expect(changed).toHaveBeenCalledTimes(1);
    cascades.useContactHardeningShadow = false;
    cascades.usePercentageCloserFiltering = true;
    syncSceneLighting(scene);
    expect(changed).toHaveBeenCalledTimes(2);
  });

  it("makes the atlas again after a failed shadow allocation released it with the first tile", () => {
    const { scene } = host();
    const spot = new SpotLight("spot", new Vector3(0, 4, 0), new Vector3(0, -1, 0), Math.PI / 2, 2, scene);
    const placeholder = shadowAtlasTexture(scene);
    // As a failed allocation check releases what the attempt made.
    const rollback = shadowAllocationCheckpoint(scene);
    const failed = createAtlasShadowGenerator(spot, EDGE / 2, EDGE)!;
    const released = shadowAtlasTexture(scene);
    expect(released).not.toBe(placeholder);
    rollback(failed);
    expect(shadowAtlasTexture(scene)).toBe(placeholder);
    const generator = createAtlasShadowGenerator(spot, EDGE / 2, EDGE)!;
    const atlas = shadowAtlasTexture(scene);
    expect(atlas).not.toBe(released);
    expect(generator.tile).toEqual({ layer: 0, x: 0, y: 0, size: EDGE / 2 });
    expect(generator.getShadowMap()!.renderTarget).toBe(atlas.renderTarget);
    scene.dispose();
    expect(atlas.getInternalTexture()).toBeNull();
  });

  it("draws the lights nearest the camera within the Local Light Budget and this device's maximum, and reports the rest", () => {
    const { scene } = host();
    const lamps = Array.from({ length: 20 }, (_, index) => new PointLight(`lamp ${index}`, new Vector3(0, 0, index + 1), scene));
    const sun = new DirectionalLight("sun", new Vector3(0, -1, 0), scene);
    new DirectionalLight("second sun", new Vector3(0, -1, 0), scene);
    const fill = new HemisphericLight("fill", Vector3.Up(), scene);
    new HemisphericLight("second fill", Vector3.Up(), scene);
    const buffer = hapticLightBuffer(scene) as unknown as { _bufferData: Float32Array; _uniformLocations: Record<string, number> };
    const counts = () => [...buffer._bufferData.subarray(buffer._uniformLocations.hapticCounts!, buffer._uniformLocations.hapticCounts! + 4)];
    const budget = (lights: number) => {
      const quality = normalizeRenderingQuality(qualityPresetPatch("high"));
      quality.lighting.localLightMode = "manual";
      quality.lighting.maxLocalLights = lights;
      updateSceneRenderingSettings(scene, { quality });
      syncSceneLighting(scene);
    };
    // The budget ranks out the farthest lights, which the editor shows as limited; one sun and one fill stay.
    budget(12);
    expect(counts()).toEqual([1, 12, 0, 0]);
    expect(lamps.map(isForwardLightExcluded)).toEqual(lamps.map((_, index) => index >= 12));
    expect([sun.isEnabled(), fill.isEnabled()]).toEqual([true, true]);
    expect(sceneLightingLimits(scene).join()).toContain("Light block: 14/23 requested lights admitted; 12 scalability local lights");
    // A phone or tablet draws as many as a desktop.
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)", maxTouchPoints: 5 });
    budget(64);
    expect(counts()).toEqual([1, 20, 0, 0]);
    vi.unstubAllGlobals();
    budget(64);
    expect(counts()).toEqual([1, 20, 0, 0]);
    // The block holds one fill.
    expect(sceneLightingLimits(scene).join()).toContain("Light block: 22/23 requested lights admitted; 64 scalability local lights");
    expect(sceneLightingLimits(scene).join()).toMatch(/Limited: second fill$/);
  });

  it("builds and uploads the light clusters once per view and set of local lights, whatever number of passes draws them", () => {
    // The break: rebuilding (and uploading 15 KiB) at each pass's first draw, or after every lighting sync that writes
    // the same lights, instead of only when the view, its camera or the local lights change.
    const { engine, scene } = host();
    const camera = scene.activeCamera as FreeCamera;
    const lamp = new PointLight("lamp", new Vector3(0, 0, 2), scene);
    lamp.range = 4;
    const viewOf = (from: FreeCamera) => scene.setTransformMatrix(from.getViewMatrix(true), from.getProjectionMatrix(true));
    viewOf(camera);
    syncSceneLighting(scene);
    const uploads: Uint32Array[] = [];
    let clusterBuffer: unknown;
    const effect = {
      bindUniformBuffer: (buffer: unknown, name: string) => { if (name === "HapticClusters") clusterBuffer = buffer; },
    } as unknown as Effect;
    vi.spyOn(engine, "updateUniformBuffer").mockImplementation((buffer, elements) => {
      // The light block's own updates go through here too; the clusters' upload is its words, the header then masks.
      if (elements.length === CLUSTER_HEADER_FLOATS + CLUSTER_COUNT * 2)
        uploads.push(new Uint32Array(new Float32Array(elements as Float32Array).buffer, CLUSTER_HEADER_FLOATS * 4));
      void buffer;
    });
    // A view's passes: each its own render id, each drawing more than one lit draw.
    const pass = () => {
      scene.incrementRenderId();
      bindHapticClusters(scene, effect);
      bindHapticClusters(scene, effect);
    };
    const pointBits = (masks: Uint32Array) => masks.filter((_, index) => index % 2 === 0).some((word) => word !== 0);
    pass();
    pass();
    expect(clusterBuffer).toBeTruthy();
    expect(uploads).toHaveLength(1);
    expect(pointBits(uploads[0]!)).toBe(true);
    // A sync that writes the same lights builds none.
    syncSceneLighting(scene);
    pass();
    expect(uploads).toHaveLength(1);
    // A moved light builds again, from its new place: behind the camera, it reaches no cluster.
    lamp.position.set(0, 0, -20);
    syncSceneLighting(scene);
    pass();
    expect(uploads).toHaveLength(2);
    expect(pointBits(uploads[1]!)).toBe(false);
    pass();
    expect(uploads).toHaveLength(2);
    // So does a moved view, and another camera drawing, into a block of its own.
    camera.position.z = -6;
    viewOf(camera);
    pass();
    expect(uploads).toHaveLength(3);
    const viewBuffer = clusterBuffer;
    const other = new FreeCamera("other", new Vector3(0, 0, -6), scene);
    other.setTarget(new Vector3(0, 0, -20));
    scene.activeCamera = other;
    viewOf(other);
    pass();
    expect(uploads).toHaveLength(4);
    expect(clusterBuffer).not.toBe(viewBuffer);
    // Views that take turns keep their own blocks: the first view's still view builds nothing when it draws again
    // (its block holds the light it reaches), nor does the other's.
    scene.activeCamera = camera;
    viewOf(camera);
    pass();
    expect(uploads).toHaveLength(4);
    expect(clusterBuffer).toBe(viewBuffer);
    scene.activeCamera = other;
    viewOf(other);
    pass();
    expect(uploads).toHaveLength(4);
    // The old path (one block for every view) builds again at each turn.
    forceClusterRebuilds(true);
    try {
      scene.activeCamera = camera;
      viewOf(camera);
      pass();
      expect(uploads).toHaveLength(5);
    } finally {
      forceClusterRebuilds(false);
    }
    // And a culling switch, which builds the header that sends every position to every light.
    setHapticLightCulling(scene, false);
    pass();
    expect(uploads).toHaveLength(6);
    pass();
    expect(uploads).toHaveLength(6);
    // A disposed camera gives its block back.
    const slots = lightClusterDiagnostics(scene)!.slots;
    other.dispose();
    expect(lightClusterDiagnostics(scene)!.slots).toBe(slots - 1);
  });

  it("checks a block kept across another view's turn against a fresh build when verifying, and counts one that differs", () => {
    const { engine, scene } = host();
    const camera = scene.activeCamera as FreeCamera;
    const lamp = new PointLight("lamp", new Vector3(0, 0, 2), scene);
    lamp.range = 4;
    syncSceneLighting(scene);
    const blocks = new Map<unknown, Float32Array>();
    let bound: unknown;
    const effect = { bindUniformBuffer: (buffer: unknown, name: string) => { if (name === "HapticClusters") bound = buffer; } } as unknown as Effect;
    vi.spyOn(engine, "updateUniformBuffer").mockImplementation((buffer, elements) => {
      if (elements.length === CLUSTER_HEADER_FLOATS + CLUSTER_COUNT * 2) blocks.set(buffer, elements as Float32Array);
    });
    const other = new FreeCamera("other", new Vector3(0, 0, -6), scene);
    const draw = (with_: FreeCamera) => {
      scene.activeCamera = with_;
      scene.setTransformMatrix(with_.getViewMatrix(true), with_.getProjectionMatrix(true));
      scene.incrementRenderId();
      bindHapticClusters(scene, effect);
    };
    verifyLightClusterSlots(true);
    try {
      draw(camera);
      const first = bound;
      draw(other);
      draw(camera);
      draw(other);
      expect(lightClusterDiagnostics(scene)).toMatchObject({ builds: 2, checks: 2, mismatches: 0 });
      // A kept block that no longer holds what its inputs build is a mismatch.
      const words = new Uint32Array(blocks.get(first)!.buffer);
      words[CLUSTER_HEADER_FLOATS] = words[CLUSTER_HEADER_FLOATS]! ^ 1;
      draw(camera);
      expect(lightClusterDiagnostics(scene)).toMatchObject({ builds: 2, checks: 3, mismatches: 1 });
    } finally {
      verifyLightClusterSlots(false);
    }
  });

  it("draws the preview studio rig whole: one directional key and one fill", () => {
    const { scene } = host();
    createPreviewLighting(scene);
    syncSceneLighting(scene);
    const buffer = hapticLightBuffer(scene) as unknown as { _bufferData: Float32Array; _uniformLocations: Record<string, number> };
    const read = (name: string) => [...buffer._bufferData.subarray(buffer._uniformLocations[name]!, buffer._uniformLocations[name]! + 4)];
    expect(read("hapticCounts")).toEqual([1, 0, 0, 0]);
    expect(read("hapticFillDirection")[3]).toBe(1);
    expect(sceneLightingLimits(scene)).toEqual([]);
  });

  it("gives each distinct rect light emission a layer of one array, rebuilt only when the set changes", () => {
    const { scene } = host();
    retainAreaLightLookup(scene);
    const emission = (hash: string) =>
      ({ metadata: { processor: "test", pixelsHash: hash, width: 1, height: 1 }, rgba: new Uint8Array(4) }) as unknown as AreaEmissionPixels;
    const panels = ["a", "b", "a", "c"].map((hash, index) => {
      const panel = new RectAreaLight(`panel ${index}`, new Vector3(index, 2, 0), 1, 1, scene);
      setRectLightEmission(panel, emission(hash));
      return panel;
    });
    const layers: number[] = [];
    syncAreaEmissionLayers(scene, panels, 2, layers);
    // A shared emission shares its layer; one past the cap draws its flat colour.
    expect(layers).toEqual([0, 1, 0, -1]);
    const array = areaEmissionTexture(scene);
    expect(array.is2DArray).toBe(true);
    syncAreaEmissionLayers(scene, panels, 2, layers);
    expect(areaEmissionTexture(scene)).toBe(array);
    setRectLightEmission(panels[1]!, undefined);
    syncAreaEmissionLayers(scene, panels, 2, layers);
    expect(layers).toEqual([0, -1, 0, 1]);
    expect(areaEmissionTexture(scene)).not.toBe(array);
    // The block's records carry each light's layer.
    syncSceneLighting(scene);
    const buffer = hapticLightBuffer(scene) as unknown as { _bufferData: Float32Array; _uniformLocations: Record<string, number> };
    const records = buffer._bufferData.subarray(buffer._uniformLocations.hapticRect!, buffer._uniformLocations.hapticRect! + 64);
    expect([0, 1, 2, 3].map((index) => records[index * 16 + 15]).sort()).toEqual([-1, 0, 0, 1]);
  });

  it("keeps a light that went dark and comes back unchanged its own record, whatever another Scene lit meanwhile", () => {
    const { engine, scene } = host();
    const moved = new PointLight("moved", new Vector3(1, 0, 0), scene);
    const steady = new PointLight("steady", new Vector3(2, 0, 0), scene);
    syncSceneLighting(scene);
    steady.setEnabled(false);
    syncSceneLighting(scene);
    // Another view's Scene, lit by as many lights of its own.
    const other = new Scene(engine);
    new FreeCamera("other camera", new Vector3(0, 0, -5), other);
    new PointLight("other a", new Vector3(70, 0, 0), other);
    new PointLight("other b", new Vector3(80, 0, 0), other);
    syncSceneLighting(other);
    moved.position.x = 3;
    syncSceneLighting(scene);
    steady.setEnabled(true);
    syncSceneLighting(scene);
    const buffer = hapticLightBuffer(scene) as unknown as { _bufferData: Float32Array; _uniformLocations: Record<string, number> };
    const at = buffer._uniformLocations["hapticPoint"]!;
    expect([...new Set([buffer._bufferData[at], buffer._bufferData[at + 12]])].sort()).toEqual([2, 3]);
  });

  it("skips redundant HapticLights UBO uploads when lighting state is unchanged", () => {
    const { scene } = host();
    const light = new PointLight("lamp", new Vector3(1, 2, 3), scene);
    light.intensity = 2;
    syncSceneLighting(scene);
    const buffer = hapticLightBuffer(scene);
    const update = vi.spyOn(buffer, "update");
    // Unchanged lighting does not upload the UBO again.
    syncSceneLighting(scene);
    syncSceneLighting(scene);
    expect(update).not.toHaveBeenCalled();
    // Moving the light triggers a single UBO upload.
    light.position.x = 4;
    syncSceneLighting(scene);
    expect(update).toHaveBeenCalledTimes(1);
    syncSceneLighting(scene);
    expect(update).toHaveBeenCalledTimes(1);
  });
});
