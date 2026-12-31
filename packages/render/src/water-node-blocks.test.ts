import { afterEach, describe, expect, it, vi } from "vitest";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { WebGLPipelineContext } from "@babylonjs/core/Engines/WebGL/webGLPipelineContext";
import { Scene } from "@babylonjs/core/scene";
import type { Effect } from "@babylonjs/core/Materials/effect";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { createDefaultWaterDefinition, normalizeRenderingQuality, normalizeShadowSettings, normalizeWaterBody, UNITS_PER_METRE as M } from "@haptic/core";
import { createDefaultMaterialDocument, createWaterMaterialDocument, lowerMaterialDocument, type MaterialDocument } from "@haptic/shader-graph";
import { acquireAuthoredMaterialVariant, acquireWaterVariant, compileMaterialPlan, waterVariantBase, type CompiledMaterial } from "./material-compiler";
import { MaterialLibrary } from "./material-library";
import { updateSceneRenderingSettings } from "./render-settings";
import { createWaterMesh, sceneWaterSamplesSceneCopy, setSceneWaterDebug, updateSceneWater, waterMeshReflectsObjects, waterMeshSamplesSceneCopy } from "./water-mesh";
import { bindSurface, materialSceneCopyUse, meshWaterNodeSurface, setMeshWaterNodeSurface, WaterCoverageBlock, WaterCutBlock, WaterNodeBlock, WaterReflectionBlock } from "./water-node-blocks";
import { WaterWavesBlock } from "./water-waves-block";
import { createWaterRemovalMesh } from "./water-removal-mesh";
import type { WaterField } from "./water-field";
import { contactRange, placeholderField, sceneWaterBindingData, sceneWaterBodyLight, selectWaterRemovals, waterGridOffset, type WaterRemovalCandidate } from "./water-material";
import { registerSpatialGeometryPass, unregisterSpatialGeometryPass } from "./spatial-geometry-passes";
import { builtInWaterMaterial } from "./water-template";
import { nodeBlockName } from "./test-support/material-node-blocks";

const disposers: Array<() => void> = [];
afterEach(() => { while (disposers.length) disposers.pop()!(); vi.restoreAllMocks(); });

function host(): Scene {
  const engine = new NullEngine(), scene = new Scene(engine);
  disposers.push(() => { scene.dispose(); engine.dispose(); });
  return scene;
}

type Wire = readonly [node: string, pin: string, target: string];
/** A Surface graph of `nodes` (id = type suffix), each output wired to a Material Output pin. */
function graph(nodes: readonly string[], wires: readonly Wire[], blendMode: MaterialDocument["blendMode"] = "opaque"): MaterialDocument {
  const doc = createDefaultMaterialDocument("Water");
  doc.blendMode = blendMode;
  doc.edges = doc.edges.filter((edge) => !wires.some(([, , target]) => edge.targetNodeId === "output" && edge.targetPinId === target));
  for (const id of nodes) doc.nodes.push({ id, type: `input.${id}`, position: { x: 0, y: 0 }, properties: {} });
  for (const [node, pin, target] of wires) doc.edges.push({ id: `${node}-${pin}-${target}`, sourceNodeId: node, sourcePinId: pin, targetNodeId: "output", targetPinId: target });
  return doc;
}
/** Every water node with Water Waves: the waves displace and shade, the others feed colour, roughness and opacity. */
const allNodes = (blendMode: MaterialDocument["blendMode"] = "translucent") => graph(
  ["waterWaves", "waterFoam", "waterDepthFade", "waterSceneColor", "waterReflection"],
  [["waterWaves", "offset", "worldPositionOffset"], ["waterWaves", "normal", "normal"], ["waterReflection", "color", "baseColor"],
    ["waterSceneColor", "color", "emissive"], ["waterFoam", "foam", "roughness"], ["waterDepthFade", "fade", "opacity"], ["waterReflection", "fresnel", "metallic"]],
  blendMode,
);

function compile(scene: Scene, doc: MaterialDocument) {
  const plan = lowerMaterialDocument(doc);
  if (!plan.ok) throw new Error(JSON.stringify(plan.diagnostics));
  const result = compileMaterialPlan(plan.plan, { scene, name: "water" });
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  disposers.push(result.dispose);
  return result;
}

/** `result`'s water variant (`acquireWaterVariant`), built, held until the test ends. */
async function waterVariantOf(result: CompiledMaterial): Promise<NodeMaterial> {
  const variant = acquireWaterVariant(result.material)!;
  disposers.push(() => void variant.release());
  expect(await variant.compiled.ready).toEqual([]);
  return variant.compiled.material;
}

async function programFor(material: NodeMaterial, mesh: AbstractMesh) {
  await material.forceCompilationAsync(mesh);
  expect(material.isReadyForSubMesh(mesh, mesh.subMeshes[0]!)).toBe(true);
  return mesh.subMeshes[0]!.effect!;
}
async function definesFor(material: NodeMaterial, mesh: AbstractMesh): Promise<string> {
  return (await programFor(material, mesh)).defines as string;
}
/** A camera looking down at the origin, so water there is in view (its frame update runs) and binds a projection. */
function overlook(scene: Scene): void {
  const camera = new FreeCamera("camera", new Vector3(0, 10, -10), scene);
  camera.setTarget(Vector3.Zero());
  scene.activeCamera = camera;
  scene.setTransformMatrix(camera.getViewMatrix(), camera.getProjectionMatrix());
}
/**
 * `source` without the `#ifdef`/`#ifndef` blocks that `defines` (an Effect's `#define` lines) leave out; other
 * conditions count as met. Their directive lines are dropped.
 */
function definedOnly(source: string, defines: string): string {
  const defined = new Set([...defines.matchAll(/^#define (\w+)/gm)].map((match) => match[1]!));
  const out: string[] = [], stack: { parent: boolean; pass: boolean }[] = [];
  let keep = true;
  for (const line of source.split("\n")) {
    const directive = line.trim(), test = /^#(ifn?def) (\w+)$/.exec(directive);
    if (test || /^#if\b/.test(directive)) {
      const pass = test ? (test[1] === "ifdef") === defined.has(test[2]!) : true;
      stack.push({ parent: keep, pass });
      keep = keep && pass;
    } else if (directive === "#else" && stack.length) {
      const top = stack[stack.length - 1]!;
      keep = top.parent && !top.pass;
    } else if (directive === "#endif" && stack.length) {
      keep = stack.pop()!.parent;
    } else if (keep) out.push(line);
  }
  return out.join("\n");
}
/** The reflection march's function text. */
const march = (source: string) => /swMarch\((vec3 )?swOrigin[\s\S]*?\n\}/.exec(source)?.[0] ?? "";

describe("Water material nodes", () => {
  it("compile together with Water Waves, every prefix bound", async () => {
    const result = compile(host(), allNodes());
    expect(await result.ready).toEqual([]);
    const source = result.material.compiledShaders, [, fragment = ""] = source.split("// Fragment shader");
    expect(source).not.toMatch(/\b[UAOS]\.haptic|\bIN\.|\bU\.\w/);
    // GLSL rejects a sampler declared twice in one stage.
    const [vertex = ""] = source.split("// Fragment shader");
    const declarations = (stage: string, name: string) => stage.split(` ${name};`).length - 1;
    for (const name of ["hapticWaterSurfaceSampler", "hapticWaterPatternSampler", "hapticWaterFieldSampler", "hapticWaterContactSampler", "hapticWaterSceneSampler", "hapticWaterNodeEnvSampler", "hapticWaterNodePlanarSampler"]) {
      expect(declarations(fragment, name), name).toBe(1);
    }
    for (const name of ["hapticWaterFftSampler", "hapticWaterSurfaceSampler"]) expect(declarations(vertex, name), name).toBe(1);
    // Every preprocessor directive stands on its own line.
    expect(source).not.toMatch(/\bsw\w*[^\n]*\S#(ifdef|endif|if|else)\b/);
    for (const helper of ["swnField", "swnContact", "swSceneDepth", "swMarch", "swnEnvTap", "swnPattern", "swPlanarTexel"]) expect(fragment, helper).toContain(helper);
    // The march takes one sample per copy texel the ray crosses on screen, at most its steps, and the fades known before
    // it (grazing ripples, fog that leaves nothing of the water) gate it.
    expect(march(fragment)).toMatch(/swSteps = clamp\(ceil\(length\(\(swN1 - swN0\) \* swEnd \* 0\.5 \/ swSceneTexelUv\(\)\)\), 1\.0, float\(HAPTIC_WATER_SSR_STEPS\)\);/);
    expect(march(fragment)).toMatch(/if \(float\(swI\) > swSteps\) \{ break; \}\s+float swU = swEnd \* float\(swI\) \/ swSteps;/);
    expect(fragment).toMatch(/swnObjFade = [^;]*fwidth\(swnObjR\)[^;]*\* step\(0\.001, swnAirKeep\);/);
    expect(fragment).toMatch(/swnObj\.a = swnObj\.a \* swnObjFade;/);
    // The terrain and contact fields read the water mesh's data, the copy only with the pass's copy, the cube only with a cube.
    const sampler = (name: string) => ` ${name};`;
    for (const [name, define] of [["hapticWaterFieldSampler", "HAPTIC_WATER_SURFACE"], ["hapticWaterSceneSampler", "HAPTIC_WATER_NODE_COPY"], ["hapticWaterNodeEnvSampler", "HAPTIC_WATER_NODE_ENV"], ["hapticWaterNodePlanarSampler", "HAPTIC_WATER_NODE_PLANAR"]] as const) {
      expect(fragment).toMatch(new RegExp(`#ifdef ${define}\\s+[^#]*${sampler(name).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
    }
    expect(fragment).toContain("gl_FragCoord.xy");
    expect(fragment).toContain("vec4 swMarch(vec3 swOrigin, vec3 swRay, mat4 swVP, mat4 swV, vec3 swEyeP) {");
    expect(march(fragment)).not.toMatch(/\bvEyePosition\b|\(view \*/);
    // The march runs only where the fades that need no hit leave something of it.
    expect(fragment).toMatch(/< 0\.5 && swnObjFade > 0\.0\) \{\s*swnObj = swMarch\(/);
  });

  it("build the starter water Material, displacing and shading every kind of water body", async () => {
    const scene = host(), doc = createWaterMaterialDocument("Sea");
    const plan = lowerMaterialDocument(doc);
    expect(plan.ok && plan.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    const result = compile(scene, doc);
    expect(await result.ready).toEqual([]);
    // Its Opacity fades at the body's edges, and its refraction falls back beside silhouettes, as built-in water's.
    const [, fragment = ""] = result.material.compiledShaders.split("// Fragment shader");
    expect(fragment).toMatch(/swnEdgesKept = vec4\(swDepth, swEdgeFade \* swOpenFade, /);
    expect(fragment).toMatch(/\w+ = swnEdge\.y;/);
    // What its foam, depth and cut ask of the terrain under a pixel is read once and kept.
    expect(fragment.match(/swnFieldTap\(uv\)/g)).toHaveLength(1);
    expect(fragment).toMatch(/if \(swnFieldKnown\) \{ return swnFieldKept; \}/);
    expect(fragment).toMatch(/if \(swnEdgesKnown\) \{ return swnEdgesKept; \}/);
    // Its shoreline under the waves comes from four terrain taps, whose slope softens gentle shores, as built-in water's.
    expect(fragment).toMatch(/if \(hapticWaterFieldStep\.w > 0\.0 && swnGround\.w > [\d.]+\) \{/);
    expect(fragment).toMatch(/swShoreSlope = mix\(length\(swTerrainSlope\), 1\.0, swFineClamped\);/);
    expect(fragment).toMatch(/smoothstep\(0\.35, 1\.0, swShoreSlope\)/);
    // Beside the silhouette of something in front of the water, Water Scene Color and Water Depth Fade both take the copy
    // texel behind the water, from the four neighbour depths the fragment loads once.
    expect(fragment.match(/swCopyBehind\(swnUv, swnWaterZ, swnSceneZ\)/g)).toHaveLength(2);
    // It lets nothing through over open sky, nor one copy texel in from it: a multisampled silhouette's resolved colour
    // there holds the background while its depth is the surface's (dark dashes along a submerged landscape's border).
    expect(fragment).toMatch(/swnOpenSky = step\([\d.]+, max\(swnSceneZ, swnNearSky\)\);/);
    // Its lighting takes Water Reflection's normal: the half vector toward the reflected ray, lifted above the horizon
    // as built-in water lifts it, from the waves' normal flattened by the horizon haze through the scene's fog.
    expect(fragment).toMatch(/\w+ = swnH;/);
    expect(fragment).toMatch(/swnRLiftA = 60\.0 \* \(0\.03 - swnR\.y\)/);
    // What it refracts was fogged by what lies below: it comes undone of the Material's own fog, by the same factor.
    expect(fragment).toMatch(/swnFogKeep = max\(sceneFogKeep\([^;]*\), 0\.01\);/);
    expect(fragment).toMatch(/= \(\w+ - sceneFogTint\(swnFogAt\) \* \(1\.0 - swnFogKeep\)\) \/ swnFogKeep;/);
    // Its Roughness is built-in water's slope-variance roughness, which drops away under the haze; lights glint off more of
    // the waves than the reflection is blurred by.
    expect(fragment).toMatch(/\w+ = sqrt\(sqrt\(min\(swnShade [^;]*\+ \(swnGlint - swnLost\) \* \(1\.0 - 0\.97 \* swHaze\), 1\.0\)\)\);/);
    expect(fragment).toMatch(/swnShadeVar = \(swnLost \* 0\.5 \+ swnShadePixel\) \* \(1\.0 - 0\.97 \* swHaze\);/);
    // What it mirrors of objects follows the waves' normal with little of the smallest waves, or a lookup a pixel along
    // each ripple would scatter them.
    expect(fragment).toMatch(/vec3 swnObjR = reflect\(-swnV, normalize\(mix\(\w*[mM]irrorNormal\w*, /);
    expect(fragment).toMatch(/swnAirKeep = max\(sceneFogKeep\(/);
    // Every fog term is the one rule surfaces fog by: Babylon PBR's linear-space factor.
    expect(fragment).toMatch(/sceneFogKeep\(vec3 viewPosition[^)]*\)[^{]*\{ return toLinearSpace\(CalcFogFactor\(viewPosition, sceneFogInfo\)\); \}/);
    // It is seen from below too, as built-in water is.
    expect(result.material.backFaceCulling).toBe(false);
    for (const kind of ["ocean", "lake", "river", "puddle", "global"] as const) {
      const body = createWaterMesh(scene, kind, normalizeWaterBody({ resolution: 8 }, kind), createDefaultWaterDefinition(), result.material);
      expect(await definesFor(result.material, body), kind).toMatch(/^#define HAPTIC_WATER_GPU_WAVES$/m);
      // It shows what lies below through the scene copy, which only a translucent Material can read.
      expect(result.material.needAlphaBlendingForMesh(body), kind).toBe(true);
      // A graph that reads terrain and contacts (its foam and depth) has the water mesh build them.
      expect(meshWaterNodeSurface(body)?.contacts ?? null, kind).not.toBeNull();
      body.dispose();
    }
  });

  it("draw foam from one read of the pattern, and none where nothing foams", async () => {
    const result = compile(host(), graph(["waterFoam"], [["waterFoam", "foam", "roughness"], ["waterFoam", "shoreFoam", "metallic"]]));
    expect(await result.ready).toEqual([]);
    const [, fragment = ""] = result.material.compiledShaders.split("// Fragment shader");
    const inside = /if \(swnCrest > 0\.004 \|\| swnShoreAt < [\d.]+ \|\| swnObjectAt < [\d.]+\) \{([\s\S]*?)\n#endif/.exec(fragment)?.[1] ?? "";
    // Still water reads it once; a current blends two reads, each carried along for a while.
    expect(inside).toMatch(/if \(dot\(swnCurrent, swnCurrent\) < [\d.]+\) \{\s+swnWeb = swnPattern\([^;]*;\s+\} else \{/);
    expect(inside.match(/swnPattern\(/g)).toHaveLength(3);
    // Both outputs come from that one read.
    expect(inside.match(/= swnFoamCover\([^;]*, swnWeb\.r\);/g)).toHaveLength(2);
    expect(fragment.replace(inside, "").match(/= swnPattern\(/g) ?? []).toEqual([]);
  });

  it("give Water Colors the asset's own colours beside a Water Waves node", async () => {
    const scene = host(), water = { ...createDefaultWaterDefinition(), foamColor: [0.9, 0.5, 0.1] as [number, number, number] };
    scene.setTransformMatrix(Matrix.Identity(), Matrix.Identity());
    new FreeCamera("camera", new Vector3(0, 6, -12), scene);
    const result = compile(scene, graph(["waterWaves", "waterColors"], [["waterWaves", "offset", "worldPositionOffset"], ["waterWaves", "crestFoam", "roughness"], ["waterColors", "foamColor", "baseColor"]]));
    expect(await result.ready).toEqual([]);
    const lake = createWaterMesh(scene, "lake", normalizeWaterBody({ resolution: 8 }), water, result.material);
    await definesFor(result.material, lake);
    const effect = lake.subMeshes[0]!.effect!, bound = new Map<string, number[][]>();
    vi.spyOn(effect, "setFloat4").mockImplementation((name, x, y, z, w) => { bound.set(name, [...bound.get(name) ?? [], [x, y, z, w]]); return effect; });
    result.material.bindForSubMesh(lake.computeWorldMatrix(true), lake, lake.subMeshes[0]!);
    // The Foam Color output reads its own uniform: every block that binds it writes the linear Foam Color.
    const read = /(\w+) = (\w+)\.rgb;/.exec(result.material.compiledShaders.split("// Fragment shader")[1]!.match(/\w+ = hapticWaterNode\w*Foam\w*\.rgb;/)![0])![2]!;
    const linear = new Color3(0.9, 0.5, 0.1).toLinearSpace(scene.getEngine().useExactSrgbConversions);
    const expected = [linear.r, linear.g, linear.b].map((v) => Number(v.toFixed(5)));
    expect(bound.get(read)!.map((value) => value.slice(0, 3).map((v) => Number(v.toFixed(5))))).toEqual(bound.get(read)!.map(() => expected));
  });

  it("bind every water's colours and its partners' exactly, whatever the colours", async () => {
    const scene = host();
    overlook(scene);
    const result = compile(scene, graph(["waterColors"], [["waterColors", "shallowColor", "baseColor"]]));
    expect(await result.ready).toEqual([]);
    const lake = createWaterMesh(scene, "lake", normalizeWaterBody({ resolution: 8 }), createDefaultWaterDefinition(), result.material);
    const effect = await programFor(result.material, lake), bound = new Map<string, number[]>();
    vi.spyOn(effect, "setFloat4").mockImplementation((name, x, y, z, w) => { bound.set(name, [x, y, z, w]); return effect; });
    let state = 3;
    const random = () => { state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff; return state / 0x7fffffff; };
    const color = (n: number): [number, number, number] => n % 9 === 0 ? [0, 1, 0.04045] : [random(), random(), random()];
    const water = (n: number) => ({ ...createDefaultWaterDefinition(), shallowColor: color(n), deepColor: color(n + 1), foamColor: color(n + 2), opacity: random(), colorVariation: random() });
    const exact = scene.getEngine().useExactSrgbConversions;
    for (let n = 0; n < 2000; n++) {
      const own = water(n), partners = [0, 1, 2].map((k) => (n + k) % 3 === 0 ? null : water(n + k));
      setMeshWaterNodeSurface(lake, { water: own, field: null, contacts: null, partners, flat: true });
      result.material.bindForSubMesh(lake.computeWorldMatrix(true), lake, lake.subMeshes[0]!);
      const light = sceneWaterBodyLight(scene, own, false);
      [own, ...partners].forEach((drawn, slot) => {
        const { shallowColor, deepColor, foamColor, opacity, colorVariation } = drawn ?? own;
        for (const [name, [r, g, b], w] of [["Shallow", shallowColor, opacity], ["Deep", deepColor, light], ["Foam", foamColor, colorVariation]] as const) {
          const linear = new Color3(r, g, b).toLinearSpace(exact);
          expect(bound.get(`hapticWaterNode${name}Color${slot === 0 ? "" : slot - 1}`)).toStrictEqual([linear.r, linear.g, linear.b, w]);
        }
      });
    }
  });

  it("leave a program holding the surface values it held when every block bound every one, and write WebGL no more often", () => {
    const scene = host(), mesh = MeshBuilder.CreateGround("water", {}, scene);
    // The real cache of a WebGL program, over a WebGL that takes what it is given.
    const program = () => {
      const writes: [string, ...number[]][] = [], pipeline = new WebGLPipelineContext();
      pipeline.engine = { setFloat4: (name: string, ...values: number[]) => { writes.push([name, ...values]); return true; } } as never;
      (pipeline as unknown as { _uniforms: object })._uniforms = new Proxy({}, { get: (_, name) => name });
      const effect = { getPipelineContext: () => pipeline, setFloat4: (name: string, x: number, y: number, z: number, w: number) => pipeline.setFloat4(name, x, y, z, w), setTexture: () => {} };
      return { effect: effect as unknown as Effect, writes, pipeline };
    };
    const smooth = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
    type Surface = NonNullable<ReturnType<typeof meshWaterNodeSurface>>;
    const everyValue = (effect: Effect, { water: w, field, contacts }: Surface, ortho: number) => {
      effect.setFloat4("hapticWaterNodeOrigin", 0, 0, 0, 0);
      effect.setFloat4("hapticWaterNodeLook", w.refraction, w.roughness, w.reflectionStrength, ortho);
      effect.setFloat4("hapticWaterNodeFoamTerms", w.foamWidth, w.contactFoamWidth, smooth(0, 0.1, w.foamAmount) * Math.max(w.foamAmount, 0.85), w.depthColorDistance);
      if (field) {
        effect.setFloat4("hapticWaterFieldBounds", field.bounds[0]!, field.bounds[1]!, field.bounds[2]!, field.bounds[3]!);
        effect.setFloat4("hapticWaterFieldInfo", 1, field.fineDepthMin, field.depthRange[0]!, field.depthRange[1]!);
        effect.setFloat4("hapticWaterFieldStep", field.texelSize[0]!, field.texelSize[1]!, field.fineDepthSpan, w.waveHeight > 0 ? 1 : 0);
      } else {
        effect.setFloat4("hapticWaterFieldBounds", 0, 0, 1, 1); effect.setFloat4("hapticWaterFieldInfo", 0, 0, 0, 1); effect.setFloat4("hapticWaterFieldStep", 1, 1, 1, 0);
      }
      if (contacts) {
        effect.setFloat4("hapticWaterContactBounds", contacts.bounds[0]!, contacts.bounds[1]!, contacts.bounds[2]!, contacts.bounds[3]!);
        effect.setFloat4("hapticWaterContactInfo", 1, contacts.range, contacts.amplitude, 0);
      } else { effect.setFloat4("hapticWaterContactBounds", 0, 0, 1, 1); effect.setFloat4("hapticWaterContactInfo", 0, contactRange(w), 1, 0); }
    };
    let state = 13;
    const random = () => { state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff; return state / 0x7fffffff * 40 - 20; };
    const surfaces = Array.from({ length: 12 }, (_, n): Surface => ({
      water: { ...createDefaultWaterDefinition(), refraction: n % 3 ? random() : 0, roughness: random(), foamAmount: n / 12, contactFoamWidth: Math.abs(random()), foamWidth: random(), waveHeight: n % 4 ? 1 : 0 },
      field: n % 3 === 0 ? null : { texture: {}, bounds: [random(), random(), random(), random()], fineDepthMin: random(), fineDepthSpan: random(), depthRange: [random(), random()], texelSize: [random(), -0] },
      contacts: n % 5 === 0 ? null : { texture: {}, bounds: [random(), 0, random(), random()], range: random(), amplitude: n === 7 ? NaN : random() },
      partners: [], flat: true,
    } as unknown as Surface));
    const kept = program(), reference = program();
    for (let draw = 0; draw < 3000; draw++) {
      const surface = surfaces[Math.floor((random() + 20) / 40.001 * (draw % 2 ? 2 : surfaces.length))]!;
      setMeshWaterNodeSurface(mesh, surface);
      // A stubbed draw path empties the cache behind the program (`webgl-draw-stub.ts`), and another writer drops an entry.
      if (draw % 97 === 0) for (const { pipeline } of [kept, reference]) (pipeline as unknown as { _valueCache: object })._valueCache = {};
      if (draw % 89 === 0) for (const { pipeline } of [kept, reference]) (pipeline as unknown as { _valueCache: Record<string, unknown> })._valueCache.hapticWaterNodeLook = null;
      const from = kept.writes.length;
      for (let block = 0; block < 5; block++) { bindSurface(kept.effect, scene, mesh); everyValue(reference.effect, surface, 0); }
      expect(kept.writes.slice(from)).toStrictEqual(reference.writes.slice(from));
    }
    expect(kept.writes.length).toBeGreaterThan(3000);
  });

  it("light shallow ground with caustics only under a sun that stands out, by the asset's Caustics", async () => {
    const scene = host();
    scene.setTransformMatrix(Matrix.Identity(), Matrix.Identity());
    const camera = new FreeCamera("camera", new Vector3(0, 6, -12), scene);
    const result = compile(scene, graph(["waterSceneColor"], [["waterSceneColor", "color", "emissive"]], "translucent"));
    expect(await result.ready).toEqual([]);
    const strength = async (caustics: number) => {
      const lake = createWaterMesh(scene, "lake", normalizeWaterBody({ resolution: 8 }), { ...createDefaultWaterDefinition(), caustics }, result.material);
      const effect = await programFor(result.material, lake), bound = new Map<string, number[]>();
      vi.spyOn(effect, "setFloat4").mockImplementation((name, x, y, z, w) => { bound.set(name, [x, y, z, w]); return effect; });
      scene.incrementRenderId();
      result.material.bindForSubMesh(lake.computeWorldMatrix(true), lake, lake.subMeshes[0]!);
      lake.dispose();
      return bound.get("hapticWaterNodeCaustics")![0];
    };
    expect(await strength(1)).toBe(0);
    const sun = new DirectionalLight("sun", new Vector3(0.2, -1, 0.1), scene);
    sun.intensity = 3;
    expect(await strength(1)).toBe(1);
    // Not the default 0.5, which leaves it to the Water Style.
    expect(await strength(0.4)).toBe(0.4);
    expect(await strength(0)).toBe(0);
    // A low sun focuses nothing, and an orthographic view does not follow its rays down.
    sun.direction = new Vector3(1, -0.03, 0);
    expect(await strength(1)).toBe(0);
    sun.direction = new Vector3(0.2, -1, 0.1);
    camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
    expect(await strength(1)).toBe(0);
  });

  it("bind the scene's fog and its linear colour for Water Scene Color's pre-division", async () => {
    const scene = host();
    scene.setTransformMatrix(Matrix.Identity(), Matrix.Identity());
    new FreeCamera("camera", new Vector3(0, 6, -12), scene);
    Object.assign(scene, { fogMode: Scene.FOGMODE_LINEAR, fogStart: 10, fogEnd: 50, fogColor: new Color3(0.6, 0.3, 0.9) });
    const result = compile(scene, graph(["waterSceneColor"], [["waterSceneColor", "color", "emissive"]], "translucent"));
    expect(await result.ready).toEqual([]);
    const lake = createWaterMesh(scene, "lake", normalizeWaterBody({ resolution: 8 }), createDefaultWaterDefinition(), result.material);
    await definesFor(result.material, lake);
    const effect = lake.subMeshes[0]!.effect!, bound = new Map<string, number[]>();
    vi.spyOn(effect, "setFloat4").mockImplementation((name, x, y, z, w) => { bound.set(name, [x, y, z, w]); return effect; });
    result.material.bindForSubMesh(lake.computeWorldMatrix(true), lake, lake.subMeshes[0]!);
    expect(bound.get("sceneFogInfo")).toEqual([Scene.FOGMODE_LINEAR, 10, 50, scene.fogDensity]);
    const linear = new Color3(0.6, 0.3, 0.9).toLinearSpace(scene.getEngine().useExactSrgbConversions);
    expect(bound.get("sceneFogColor")!.map((v) => Number(v.toFixed(5)))).toEqual([linear.r, linear.g, linear.b, 0].map((v) => Number(v.toFixed(5))));
  });

  it("bind whether the asset's waves move the shoreline, for the four-tap shoreline over terrain", async () => {
    const scene = host();
    scene.setTransformMatrix(Matrix.Identity(), Matrix.Identity());
    new FreeCamera("camera", new Vector3(0, 6, -12), scene);
    const result = compile(scene, graph(["waterDepthFade"], [["waterDepthFade", "edgeFade", "opacity"]], "translucent"));
    expect(await result.ready).toEqual([]);
    for (const [water, waves] of [[createDefaultWaterDefinition(), 1], [{ ...createDefaultWaterDefinition(), waveHeight: 0 }, 0]] as const) {
      const lake = createWaterMesh(scene, "lake", normalizeWaterBody({ resolution: 8 }), water, result.material);
      await definesFor(result.material, lake);
      // Terrain under the lake (any texture stands in for its field here).
      meshWaterNodeSurface(lake)!.field = { texture: placeholderField(scene), bounds: [0, 0, 0.1, 0.1], depthRange: [-4, 2], texelSize: [0.01, 0.01], fineDepthMin: -1, fineDepthSpan: 2 } as unknown as WaterField;
      const effect = lake.subMeshes[0]!.effect!, bound = new Map<string, number[]>();
      vi.spyOn(effect, "setFloat4").mockImplementation((name, x, y, z, w) => { bound.set(name, [x, y, z, w]); return effect; });
      result.material.bindForSubMesh(lake.computeWorldMatrix(true), lake, lake.subMeshes[0]!);
      expect(bound.get("hapticWaterFieldStep")).toEqual([0.01, 0.01, 2, waves]);
      lake.dispose();
    }
  });

  it("mix Water Colors toward a differently coloured neighbour where the bodies blend", async () => {
    const scene = host(), own = createDefaultWaterDefinition(), red = { ...own, shallowColor: [1, 0.2, 0.2] as [number, number, number] };
    scene.setTransformMatrix(Matrix.Identity(), Matrix.Identity());
    new FreeCamera("camera", new Vector3(0, 30, -40), scene);
    const result = compile(scene, graph(["waterWaves", "waterColors"], [["waterWaves", "offset", "worldPositionOffset"], ["waterColors", "shallowColor", "baseColor"]]));
    expect(await result.ready).toEqual([]);
    const lake = createWaterMesh(scene, "lake", normalizeWaterBody({ width: 24, length: 24, resolution: 16 }), own, result.material);
    const neighbour = createWaterMesh(scene, "neighbour", normalizeWaterBody({ width: 24, length: 24, resolution: 16 }), red, builtInWaterMaterial(scene));
    neighbour.position.set(18, 0, 0);
    updateSceneWater(scene);
    expect(await definesFor(result.material, lake)).toMatch(/^#define HAPTIC_WATER_NODE_BLEND$/m);
    const slot = meshWaterNodeSurface(lake)!.partners.findIndex((partner) => partner?.shallowColor[0] === 1);
    expect(slot).toBeGreaterThanOrEqual(0);
    const effect = lake.subMeshes[0]!.effect!, bound = new Map<string, number[]>();
    vi.spyOn(effect, "setFloat4").mockImplementation((name, x, y, z, w) => { bound.set(name, [x, y, z, w]); return effect; });
    result.material.bindForSubMesh(lake.computeWorldMatrix(true), lake, lake.subMeshes[0]!);
    // That partner's slot carries the neighbour's Shallow Color, which the shader mixes in by the vertex's share.
    const linear = new Color3(1, 0.2, 0.2).toLinearSpace(scene.getEngine().useExactSrgbConversions);
    expect(bound.get(`hapticWaterNodeShallowColor${slot}`)!.slice(0, 3)).toEqual([linear.r, linear.g, linear.b].map((v) => expect.closeTo(v, 5)));
    expect(result.material.compiledShaders).toMatch(new RegExp(`hapticWaterNodeShallowColor${slot}\\.rgb \\* vHapticWaterNodeShares\\.`));
  });

  it("keeps the shore's foam at a Contact Foam Width of 0, which takes the foam around objects away", async () => {
    const result = compile(host(), graph(["waterFoam"], [["waterFoam", "shoreFoam", "roughness"], ["waterFoam", "contactFoam", "metallic"]]));
    expect(await result.ready).toEqual([]);
    const source = result.material.compiledShaders;
    const width = "swnTerms.y";
    expect(/float swnShore = swnShoreFoam[^;]*;/.exec(source)![0]).not.toContain(width);
    expect(/float swnObject = [^;]*;/.exec(source)![0]).toMatch(/smoothstep\(0\.0, 5\.0+, swnTerms\.y\)/);
    const scene = host(), bound = new Map<string, number[]>();
    const effect = { setFloat4: (name: string, ...value: number[]) => bound.set(name, value), setTexture: () => undefined } as unknown as Effect;
    const strength = (contactFoamWidth: number) => {
      const mesh = MeshBuilder.CreateBox("water", {}, scene);
      setMeshWaterNodeSurface(mesh, { water: { ...createDefaultWaterDefinition(), contactFoamWidth }, field: null } as never);
      bindSurface(effect, scene, mesh);
      return bound.get("hapticWaterNodeFoamTerms")![2];
    };
    expect(strength(0)).toBeGreaterThan(0.8);
    expect(strength(0)).toBe(strength(40));
  });

  it("compile without Water Waves, where Crest Foam and the per-pixel Normal fall back", async () => {
    const result = compile(host(), graph(["waterFoam", "waterReflection", "waterSceneColor"],
      [["waterFoam", "crestFoam", "roughness"], ["waterFoam", "foam", "metallic"], ["waterReflection", "color", "baseColor"], ["waterSceneColor", "color", "emissive"]]));
    expect(await result.ready).toEqual([]);
    const source = result.material.compiledShaders;
    expect(source).not.toMatch(/swnFoam\b|hapticWaterFftSampler|hapticWaterSurfaceSampler|HAPTIC_WATER_GPU_WAVES \d/);
    expect(source).toMatch(/swnN = normalize\(vec3\(0\.0, 1\.0, 0\.0\)\);/);
    // Without the waves' own slope variance the reflection roughens by distance, and objects are looked up like the sky.
    expect(source).toMatch(/swnRough = mix\(max\(swnRoughNear, [\d.]+\), swnRoughNear, /);
    expect(source).toMatch(/vec3 swnObjR = swnR;/);
  });

  it("keep neutral outputs off water meshes and read the mesh's data on water", async () => {
    const scene = host(), result = compile(scene, allNodes());
    expect(await result.ready).toEqual([]);
    const ordinary = MeshBuilder.CreateGround("ordinary", {}, scene);
    ordinary.material = result.material;
    const lake = createWaterMesh(scene, "lake", normalizeWaterBody({ resolution: 8 }), createDefaultWaterDefinition(), result.material);
    const [plain, water] = [await definesFor(result.material, ordinary), await definesFor(result.material, lake)];
    expect(plain).not.toMatch(/^#define HAPTIC_WATER_SURFACE$/m);
    expect(water).toMatch(/^#define HAPTIC_WATER_SURFACE$/m);
    // No view registered a scene copy for this pass: the copy features compile out.
    expect(water).not.toMatch(/^#define HAPTIC_WATER_NODE_COPY$/m);
    expect(water).toMatch(/^#define HAPTIC_WATER_SSR_STEPS 0$/m);
  });

  it("give every Custom Material water mesh terrain and contact fields, which its cut reads for land above the water", async () => {
    const scene = host(), water = createDefaultWaterDefinition();
    const reflection = compile(scene, graph(["waterReflection"], [["waterReflection", "color", "baseColor"]]));
    const mirror = createWaterMesh(scene, "mirror", normalizeWaterBody({ resolution: 8 }), water, reflection.material);
    expect(meshWaterNodeSurface(mirror)?.field).not.toBeNull();
    expect(meshWaterNodeSurface(mirror)?.contacts).not.toBeNull();
  });

  it("mirror the view's planar reflection from a level body with Object Reflections at Planar quality, binding it on every draw", async () => {
    const scene = host();
    overlook(scene);
    updateSceneRenderingSettings(scene, { quality: normalizeRenderingQuality({ water: { reflections: "planar" } }) });
    const result = compile(scene, graph(["waterReflection"], [["waterReflection", "color", "emissive"]]));
    expect(await result.ready).toEqual([]);
    const water = { ...createDefaultWaterDefinition(), objectReflections: true };
    const body = (name: string, definition = water, kind?: "river") =>
      createWaterMesh(scene, name, normalizeWaterBody({ resolution: 8 }, kind), definition, result.material);
    const lake = body("lake"), river = body("river", water, "river"), dull = body("dull", { ...water, objectReflections: false });
    const plain = compile(scene, createDefaultMaterialDocument("Plain"));
    const unreflecting = createWaterMesh(scene, "unreflecting", normalizeWaterBody({ resolution: 8 }), water, plain.material);
    updateSceneWater(scene);
    // Only water whose graph reads Water Reflection can take the view's mirror.
    expect([lake, river, dull, unreflecting].map(waterMeshReflectsObjects)).toEqual([true, true, false, false]);
    const planar = /^#define HAPTIC_WATER_NODE_PLANAR$/m;
    expect(await definesFor(result.material, lake)).toMatch(planar);
    for (const mesh of [river, dull]) expect(await definesFor(result.material, mesh), mesh.name).not.toMatch(planar);
    // No view drew a mirror: the planar uniform selects the march, and the sampler is still bound.
    const effect = await programFor(result.material, lake), vectors = new Map<string, number[]>(), textures: string[] = [];
    vi.spyOn(effect, "setFloat4").mockImplementation((name, x, y, z, w) => { vectors.set(name, [x, y, z, w]); return effect; });
    vi.spyOn(effect, "setTexture").mockImplementation((name) => { textures.push(name); });
    result.material.bindForSubMesh(lake.computeWorldMatrix(true), lake, lake.subMeshes[0]!);
    expect(vectors.get("hapticWaterNodePlanar")?.[0]).toBe(0);
    expect(textures).toContain("hapticWaterNodePlanarSampler");
  });

  it("re-prepare a frozen Material's water defines when the Water quality changes or a volume tilts out of level", async () => {
    const scene = host(), result = compile(scene, graph(["waterReflection"], [["waterReflection", "color", "emissive"]]));
    overlook(scene);
    expect(await result.ready).toEqual([]);
    const lake = createWaterMesh(scene, "lake", normalizeWaterBody({ resolution: 8 }), createDefaultWaterDefinition(), result.material);
    updateSceneWater(scene);
    const drawn = lake.material as NodeMaterial;
    await definesFor(drawn, lake);
    drawn.freeze();
    const dirty = vi.spyOn(drawn, "markDirty");
    updateSceneWater(scene);
    expect(dirty).not.toHaveBeenCalled();
    updateSceneRenderingSettings(scene, { quality: normalizeRenderingQuality({ water: { reflections: "sky" } }) });
    updateSceneWater(scene);
    expect(dirty).toHaveBeenCalledTimes(1);
    lake.rotation.x = 0.2;
    updateSceneWater(scene);
    expect(meshWaterNodeSurface(lake)?.flat).toBe(false);
    expect(dirty).toHaveBeenCalledTimes(2);
  });

  it("bind each body's own water when bodies share a frozen Material, for the sub-mesh drawn", async () => {
    // The break: the editor viewport freezes its Materials, and Babylon skips a frozen one's blocks for the next mesh.
    const scene = host(), own = createDefaultWaterDefinition();
    overlook(scene);
    updateSceneRenderingSettings(scene, { water: { blendDistance: 0, style: "overcast", styleWaves: true } });
    const result = compile(scene, graph(["waterColors", "waterReflection"], [["waterColors", "shallowColor", "baseColor"], ["waterReflection", "color", "emissive"]]));
    expect(await result.ready).toEqual([]);
    const body = (name: string, shallowColor: [number, number, number]) =>
      createWaterMesh(scene, name, normalizeWaterBody({ resolution: 8 }), { ...own, shallowColor }, result.material);
    const red = body("red", [1, 0, 0]), blue = body("blue", [0, 0, 1]);
    blue.position.x = 100 * 100;
    updateSceneWater(scene);
    const effect = await programFor(result.material, red);
    expect(await programFor(result.material, blue)).toBe(effect);
    result.material.freeze();
    const colors = new Map<string, number[]>();
    vi.spyOn(effect, "setFloat4").mockImplementation((name, x, y, z) => { colors.set(name, [x, y, z]); return effect; });
    const reflections = vi.spyOn(WaterReflectionBlock.prototype, "bind");
    for (const [mesh, color] of [[red, [1, 0, 0]], [blue, [0, 0, 1]], [red, [1, 0, 0]]] as const) {
      reflections.mockClear();
      result.material.bindForSubMesh(mesh.computeWorldMatrix(true), mesh, mesh.subMeshes[0]!);
      expect(colors.get("hapticWaterNodeShallowColor"), mesh.name).toEqual(color);
      // The sub-mesh's defines say whether it takes the view's mirror: without them a rebind would turn the mirror off.
      expect(reflections.mock.calls.length).toBeGreaterThan(0);
      for (const call of reflections.mock.calls) expect([call[2], call[3]]).toEqual([mesh, mesh.subMeshes[0]]);
    }
  });

  it("bind once for each draw of a frozen Material, whether or not Babylon binds the draw's blocks itself", async () => {
    // The break: a draw after another Material's gets every block from Babylon, and the frozen Material's own binding repeats them.
    const scene = host(), result = compile(scene, allNodes());
    overlook(scene);
    expect(await result.ready).toEqual([]);
    const body = (name: string) => createWaterMesh(scene, name, normalizeWaterBody({ resolution: 8 }), createDefaultWaterDefinition(), result.material);
    const lake = body("lake"), pond = body("pond");
    updateSceneWater(scene);
    const effect = await programFor(result.material, lake);
    expect(await programFor(result.material, pond)).toBe(effect);
    result.material.freeze();
    const blocks = result.material.attachedBlocks.filter((block) => block instanceof WaterNodeBlock || block instanceof WaterWavesBlock);
    expect(blocks).toHaveLength(5);
    const binds = blocks.map((block) => vi.spyOn(block, "bind"));
    const draw = (mesh: Mesh) => {
      for (const bind of binds) bind.mockClear();
      result.material.bindForSubMesh(mesh.computeWorldMatrix(true), mesh, mesh.subMeshes[0]!);
      return binds.map((bind) => bind.mock.calls.map((call) => call[2]?.name));
    };
    const once = (name: string) => blocks.map(() => [name]);
    // A mesh's first draw with an Effect always binds in full.
    draw(lake); draw(pond);
    scene.resetCachedMaterial();
    expect(draw(lake), "after another Material").toEqual(once("lake"));
    expect(draw(pond), "after the same Material and Effect").toEqual(once("pond"));
    expect(draw(lake), "after the same Material and Effect again").toEqual(once("lake"));
    scene.resetCachedMaterial();
    expect(draw(pond), "after another Material again").toEqual(once("pond"));
  });

  it("ask for the view's scene copy as built-in water does, only from alpha-blended water", () => {
    const scene = host();
    const blended = compile(scene, allNodes("translucent")), opaque = compile(scene, allNodes("opaque"));
    expect(materialSceneCopyUse(blended.material)).toEqual({ refraction: true, reflection: true });
    const water = createDefaultWaterDefinition();
    const lake = createWaterMesh(scene, "lake", normalizeWaterBody({ resolution: 8 }), { ...water, objectReflections: false }, blended.material);
    const pond = createWaterMesh(scene, "pond", normalizeWaterBody({ resolution: 8 }), water, opaque.material);
    updateSceneWater(scene);
    expect(sceneWaterSamplesSceneCopy(scene, true, false)).toBe(true);
    // Object reflections follow the asset: off on the blended lake, and the opaque pond draws before any copy exists.
    expect(waterMeshSamplesSceneCopy(lake, true, false)).toBe(true);
    expect(waterMeshSamplesSceneCopy(lake, false, true)).toBe(false);
    expect(waterMeshSamplesSceneCopy(pond, true, true)).toBe(false);
    lake.dispose(); pond.dispose();
    updateSceneWater(scene);
    expect(sceneWaterSamplesSceneCopy(scene, true, true)).toBe(false);
  });
});

/**
 * `source` as the level of Water Shading Detail draws it: only `#if HAPTIC_WATER_DETAIL >= n` blocks are evaluated (their
 * `#else` too), every other directive and line is kept. GLSL Effects keep their conditionals for the driver.
 */
function atDetail(source: string, level: number): string {
  const out: string[] = [], stack: { mine: boolean; parent: boolean; pass: boolean }[] = [];
  let keep = true;
  for (const line of source.split("\n")) {
    const directive = line.trim(), mine = /^#if HAPTIC_WATER_DETAIL (>=|<) (\d)$/.exec(directive);
    if (mine) {
      const pass = mine[1] === ">=" ? level >= Number(mine[2]) : level < Number(mine[2]);
      stack.push({ mine: true, parent: keep, pass });
      keep = keep && pass;
      continue;
    }
    if (/^#if/.test(directive)) stack.push({ mine: false, parent: keep, pass: true });
    const top = stack[stack.length - 1];
    if (directive === "#else" && top?.mine) { keep = top.parent && !top.pass; continue; }
    if (directive === "#endif" && top) {
      stack.pop();
      if (top.mine) { keep = top.parent; continue; }
    }
    if (keep) out.push(line);
  }
  return out.join("\n");
}

describe("Water Shading Detail", () => {
  const starter = (scene: Scene) => {
    const result = compile(scene, createWaterMaterialDocument("Sea"));
    const water = { ...createDefaultWaterDefinition(), objectReflections: true };
    return { result, lake: createWaterMesh(scene, "lake", normalizeWaterBody({ resolution: 8 }), water, result.material) };
  };
  const detail = (scene: Scene, shadingDetail: "low" | "medium" | "high" | "ultra", reflections: "sky" | "screenSpace" | "planar" = "sky") =>
    updateSceneRenderingSettings(scene, { quality: normalizeRenderingQuality({ water: { shadingDetail, reflections } }) });

  it.each([
    // Shoreline taps, contact foam, caustics; and whether object reflections fade out (and skip the march) at a low
    // Fresnel.
    ["low", 0, [false, false, false, true]],
    ["medium", 1, [false, true, true, true]],
    ["high", 2, [true, true, true, false]],
    ["ultra", 3, [true, true, true, false]],
  ] as const)("at %s draws the water nodes' terms of level %i", async (level, value, terms) => {
    const scene = host();
    overlook(scene);
    detail(scene, level);
    const { result, lake } = starter(scene);
    expect(await result.ready).toEqual([]);
    const effect = await programFor(result.material, lake);
    expect(effect.defines).toMatch(new RegExp(`^#define HAPTIC_WATER_DETAIL ${value}$`, "m"));
    const fragment = atDetail(effect.fragmentSourceCode, value);
    expect([
      fragment.includes("swTerrainSlope"),
      /swnObjectAt = abs\(swnContact\(/.test(fragment),
      /if \(swnFocus > 0\.0\) \{/.test(fragment),
      /swnObjFade = swnObjFade \* smoothstep\(0\.030000, 0\.060000, swnFres\)/.test(fragment),
    ]).toEqual(terms);
    // Cheap terms stay at every level: the haze and aerial perspective, the slope-variance roughness, the transmittance,
    // foam and the refraction's fallback beside silhouettes (no texture loads of its own).
    for (const kept of ["swAirOn", "swHaze =", "swnShadePixel", "swnTCosT", "= swnFoamCover(", "swCopyBehind("]) expect(fragment, kept).toContain(kept);
  });

  it("never overrides the Reflections setting: Low still mirrors the view's planar reflection", async () => {
    const scene = host();
    overlook(scene);
    detail(scene, "low", "planar");
    const { result, lake } = starter(scene);
    expect(await result.ready).toEqual([]);
    updateSceneWater(scene);
    const defines = await definesFor(result.material, lake);
    expect(defines).toMatch(/^#define HAPTIC_WATER_DETAIL 0$/m);
    expect(defines).toMatch(/^#define HAPTIC_WATER_NODE_PLANAR$/m);
  });

  it("compiles nothing while the level is unchanged, a variant for another level and the first again when it returns", async () => {
    const scene = host();
    overlook(scene);
    detail(scene, "medium");
    const { result, lake } = starter(scene);
    expect(await result.ready).toEqual([]);
    const medium = await programFor(result.material, lake);
    const create = vi.spyOn(scene.getEngine(), "createEffect");
    for (let frame = 0; frame < 3; frame++) {
      scene.incrementRenderId();
      updateSceneWater(scene);
      expect(result.material.isReadyForSubMesh(lake, lake.subMeshes[0]!)).toBe(true);
    }
    expect(create).not.toHaveBeenCalled();
    expect(lake.subMeshes[0]!.effect).toBe(medium);
    detail(scene, "low");
    scene.incrementRenderId();
    const low = await programFor(result.material, lake);
    expect(low).not.toBe(medium);
    expect(low.defines).toMatch(/^#define HAPTIC_WATER_DETAIL 0$/m);
    detail(scene, "medium");
    scene.incrementRenderId();
    expect(await programFor(result.material, lake)).toBe(medium);
  });
});

describe("Water Cut", () => {
  const stages = (source: string) => { const [vertex = "", fragment = ""] = source.split("// Fragment shader"); return { vertex, fragment }; };

  it("is only in a Surface Material's water variant, and discards removed water last", async () => {
    const result = compile(host(), createDefaultMaterialDocument("Plain"));
    expect(await result.ready).toEqual([]);
    // The base Material carries none of the cut: no removal code, uniforms or water defines.
    const base = result.material.compiledShaders;
    expect(base).not.toMatch(/swRemoval|hapticWater|DEPTHPREPASS|HAPTIC_WATER_EFFECTS_GEOMETRY/);
    const source = (await waterVariantOf(result)).compiledShaders, { vertex, fragment } = stages(source);
    expect(source).not.toMatch(/\bU\.\w|\bIN\.|\b[AO]\.haptic/);
    expect(fragment.split("float swRemoval(").length - 1).toBe(1);
    for (let i = 0; i < 4; i++) expect(fragment).toContain(`uniform mat4 hapticWaterRemoval${i};`);
    // The depth pre-pass leaves at once; the colour pass discards only after the output is written.
    const prePass = new RegExp("#ifdef DEPTHPREPASS\\s+if \\((\\w+)\\) \\{ discard; \\}\\s+return;").exec(fragment);
    expect(prePass).not.toBeNull();
    const written = Math.max(-1, ...[...fragment.matchAll(/gl_FragColor\s*=/g)].map((match) => match.index));
    expect(written).toBeGreaterThan(-1);
    expect(fragment.lastIndexOf(`if (${prePass![1]}) { discard; }`)).toBeGreaterThan(written);
    // The colour pass draws at the pre-pass's depth: both programs must place a vertex alike.
    expect(vertex).toMatch(/#ifdef HAPTIC_WATER_SURFACE\s+invariant gl_Position;/);
    // Only a graph with Water Waves has a GPU path, so only it carries the blend cull.
    expect(vertex).not.toContain("gl_Position.z");
  });

  it("culls a blending GPU-path surface's deep vertices and reads the geometry's waterline with Water Waves", async () => {
    const result = compile(host(), allNodes());
    expect(await result.ready).toEqual([]);
    const { vertex, fragment } = stages((await waterVariantOf(result)).compiledShaders), clip = "gl_Position";
    const cull = vertex.lastIndexOf(`${clip}.z = 2.0 * ${clip}.w;`);
    expect(cull).toBeGreaterThan(vertex.lastIndexOf(`${clip} =`));
    expect(vertex.slice(0, cull)).toMatch(/#if defined\(HAPTIC_WATER_GPU_WAVES\) && defined\(HAPTIC_WATER_BLEND\)\s+if \(min\([^#]*\)\) \{\s+$/);
    // Water Foam reads the per-pixel height; the cut reads the vertex stage's, as built-in water's waterline does.
    const heights = [...fragment.matchAll(/#ifdef HAPTIC_WATER_GPU_WAVES\s+swnHeight = ([\w.]+);/g)].map((match) => match[1]!.replace(/^fragmentInputs\./, ""));
    expect(heights.some((name) => new RegExp(`\\b${name} = `).test(vertex))).toBe(true);
    // The depth pre-pass samples none of the waves' per-pixel spectrum (nor does `waterdebug waves off`).
    expect(fragment).toMatch(/#ifndef DEPTHPREPASS\s+#ifndef HAPTIC_WATER_DEBUG_NO_WAVES\s+#ifdef HAPTIC_WATER_GPU_WAVES/);
  });

  it("compiles the depth pre-pass as its own variant, for water only", async () => {
    const scene = host(), result = compile(scene, allNodes());
    expect(await result.ready).toEqual([]);
    const water = createWaterMesh(scene, "lake", normalizeWaterBody({ resolution: 8 }), createDefaultWaterDefinition(), result.material);
    const box = MeshBuilder.CreateBox("box", {}, scene);
    box.material = result.material;
    updateSceneWater(scene);
    const drawn = water.material as NodeMaterial;
    expect(drawn).not.toBe(result.material);
    const engine = scene.getEngine(), colour = engine.currentRenderPassId, prePass = engine.createRenderPassId("pre-pass");
    expect(await definesFor(drawn, water)).not.toContain("#define DEPTHPREPASS");
    engine.currentRenderPassId = prePass;
    engine.setColorWrite(false);
    try {
      expect(await definesFor(drawn, water)).toContain("#define DEPTHPREPASS");
      expect(await definesFor(result.material, box)).not.toContain("#define DEPTHPREPASS");
    } finally {
      engine.setColorWrite(true);
      engine.currentRenderPassId = colour;
      engine.releaseRenderPassId(prePass);
    }
  });

  it("writes no normal or reflectivity in the scene effects' geometry pass, after the output's", async () => {
    const result = compile(host(), createDefaultMaterialDocument("Plain"));
    expect(await result.ready).toEqual([]);
    const { fragment } = stages((await waterVariantOf(result)).compiledShaders), target = "gl_FragData[0]";
    const exempt = fragment.lastIndexOf("#ifdef HAPTIC_WATER_EFFECTS_GEOMETRY");
    expect(exempt).toBeGreaterThan(fragment.lastIndexOf("* 0.5 + 0.5, 1.0);"));
    const after = fragment.slice(exempt);
    expect(after).toContain(`PREPASS_WORLD_NORMAL_INDEX == 0\n${target} = vec4(0.5, 0.5, 0.5, 1.0);`);
    expect(after).toContain(`PREPASS_REFLECTIVITY_INDEX == 0\n${target} = vec4(0.0, 0.0, 0.0, 1.0);`);
  });

  it("compiles the scene effects' geometry pass as its own variant, for water only", async () => {
    const scene = host(), result = compile(scene, createDefaultMaterialDocument("Plain"));
    expect(await result.ready).toEqual([]);
    const water = createWaterMesh(scene, "lake", normalizeWaterBody({ resolution: 8 }), createDefaultWaterDefinition(), result.material);
    const box = MeshBuilder.CreateBox("box", {}, scene);
    box.material = result.material;
    const drawn = water.material as NodeMaterial;
    const engine = scene.getEngine(), colour = engine.currentRenderPassId;
    const spatial = engine.createRenderPassId("Spatial Geometry"), authored = engine.createRenderPassId("Post-process Geometry");
    registerSpatialGeometryPass(scene, spatial);
    try {
      expect(await definesFor(drawn, water)).not.toContain("HAPTIC_WATER_EFFECTS_GEOMETRY");
      engine.currentRenderPassId = spatial;
      expect(await definesFor(drawn, water)).toContain("#define HAPTIC_WATER_EFFECTS_GEOMETRY\n");
      expect(await definesFor(result.material, box)).not.toContain("HAPTIC_WATER_EFFECTS_GEOMETRY");
      // An authored post-process chain's geometry pass keeps the water's own surface, as it does built-in water's.
      engine.currentRenderPassId = authored;
      expect(await definesFor(drawn, water)).not.toContain("HAPTIC_WATER_EFFECTS_GEOMETRY");
    } finally {
      engine.currentRenderPassId = colour;
      unregisterSpatialGeometryPass(scene, spatial);
      engine.releaseRenderPassId(spatial);
      engine.releaseRenderPassId(authored);
    }
  });

  it("raises a translucent Material's coverage for its brightest light before the fog, off in Scene Linear", async () => {
    const translucent = createDefaultMaterialDocument("Glass");
    translucent.blendMode = "translucent";
    const result = compile(host(), translucent);
    expect(await result.ready).toEqual([]);
    expect(result.material.compiledShaders).not.toContain("swnBright");
    const { fragment } = stages((await waterVariantOf(result)).compiledShaders);
    const raise = fragment.indexOf("swnBright");
    expect(raise).toBeGreaterThan(-1);
    expect(fragment.slice(0, raise)).toMatch(/#if defined\(HAPTIC_WATER_SURFACE\) && !defined\(IMAGEPROCESSINGPOSTPROCESS\)\s+\{\s+(float |var )$/);
    // The Scene Fog block mixes what the raise leaves.
    expect(fragment.lastIndexOf("= sceneFogKeep(")).toBeGreaterThan(raise);
    // An opaque Material covers everything already.
    const opaque = compile(host(), createDefaultMaterialDocument("Stone"));
    expect(await opaque.ready).toEqual([]);
    expect((await waterVariantOf(opaque)).compiledShaders).not.toContain("swnBright");
  });

  it("binds each water mesh's nearest removal volumes, clears the empty slots and binds nothing off water", async () => {
    const scene = host(), result = compile(scene, createDefaultMaterialDocument("Plain"));
    expect(await result.ready).toEqual([]);
    const body = normalizeWaterBody({ width: 10, length: 10, resolution: 8 });
    const near = createWaterMesh(scene, "near", body, createDefaultWaterDefinition(), result.material);
    const far = createWaterMesh(scene, "far", body, createDefaultWaterDefinition(), result.material);
    far.position.x = 10000;
    const box = MeshBuilder.CreateBox("box", {}, scene);
    box.material = result.material;
    const hole = createWaterRemovalMesh(scene, "hole", { shape: "sphere", width: 2 }, { editor: false });
    hole.position.set(2, 0, 1);
    updateSceneWater(scene);
    const drawn = near.material as NodeMaterial;
    expect(far.material).toBe(drawn);
    const effect = await programFor(drawn, near);
    expect(await programFor(drawn, far)).toBe(effect);
    const vectors = new Map<string, number[]>(), matrices = new Map<string, Matrix>();
    for (const program of [effect, await programFor(result.material, box)]) {
      vi.spyOn(program, "setFloat4").mockImplementation((name, x, y, z, w) => { vectors.set(name, [x, y, z, w]); return program; });
      vi.spyOn(program, "setMatrix").mockImplementation((name, matrix) => { matrices.set(name, matrix as Matrix); return program; });
    }
    const bind = (mesh: AbstractMesh) => {
      vectors.clear(); matrices.clear();
      (mesh.material as NodeMaterial).bindForSubMesh(mesh.computeWorldMatrix(true), mesh as Mesh, mesh.subMeshes[0]!);
    };
    bind(near);
    // A sphere 2 wide: shape code 2, then the half extents (Height and Length keep their 4 m defaults).
    expect(vectors.get("hapticWaterRemovalShape0")).toEqual([2, 1, 200, 200]);
    expect(matrices.get("hapticWaterRemoval0")!.getTranslation().asArray()).toEqual([-2, 0, -1]);
    for (let i = 1; i < 4; i++) expect(vectors.get(`hapticWaterRemovalShape${i}`), `slot ${i}`).toEqual([0, 0, 0, 0]);
    bind(far);
    expect(vectors.get("hapticWaterRemovalShape0")).toEqual([0, 0, 0, 0]);
    bind(box);
    expect([...vectors.keys(), ...matrices.keys()].filter((name) => name.startsWith("hapticWater"))).toEqual([]);
  });

  it("cuts the holes nearest the camera of those in its sight, where more volumes reach a water body than it can cut", () => {
    const scene = host();
    const lake = createWaterMesh(scene, "lake", normalizeWaterBody({ width: 20_000, length: 20_000, resolution: 8 }), createDefaultWaterDefinition(), builtInWaterMaterial(scene));
    lake.computeWorldMatrix(true);
    // Eight hulls in a row along Z, 20 m apart, the water's centre between the fourth and the fifth.
    for (let i = 0; i < 8; i++) createWaterRemovalMesh(scene, `hull ${i}`, { shape: "sphere", width: 400 }, { editor: false }).position.z = (i - 3.5) * 2_000;
    const camera = new FreeCamera("camera", Vector3.Zero(), scene), selected: WaterRemovalCandidate[] = [], gaps = new Float64Array(5);
    camera.maxZ = 100_000;
    const seenFrom = (z: number, towards: number) => {
      camera.position.set(0, 300, z);
      camera.setTarget(new Vector3(0, 300, z + towards));
      camera.computeWorldMatrix();
      scene.updateTransformMatrix(true);
      scene.incrementRenderId();
      selectWaterRemovals(scene, sceneWaterBindingData(scene).removals, lake, selected, gaps);
      return selected.map((entry) => entry.mesh.name);
    };
    expect(seenFrom(-9_000, 1_000)).toEqual(["hull 0", "hull 1", "hull 2", "hull 3"]);
    expect(seenFrom(9_000, -1_000)).toEqual(["hull 7", "hull 6", "hull 5", "hull 4"]);
    // Between the fifth and the sixth, looking on: those behind take no place.
    expect(seenFrom(2_000, 1_000)).toEqual(["hull 5", "hull 6", "hull 7"]);
  });
});

describe("Water variant", () => {
  const compiledEffects = (scene: Scene) => Object.keys((scene.getEngine() as unknown as { _compiledEffects: Record<string, unknown> })._compiledEffects).length;
  /** The default Material with a live Specular parameter. */
  const shiny = () => {
    const doc = createDefaultMaterialDocument("Shiny");
    const output = doc.nodes.find((node) => node.type === "output.surface")!;
    doc.nodes.push({ id: "shine", type: "param.float", position: { x: 0, y: 0 }, properties: { name: "Shine", value: [0.3] } });
    doc.edges.push({ id: "shine-output", sourceNodeId: "shine", sourcePinId: "out", targetNodeId: output.id, targetPinId: "specular" });
    return doc;
  };

  it("draws a Material's water variant on water and the base elsewhere, and one parameter edit reaches both", async () => {
    const scene = host(), result = compile(scene, shiny());
    expect(await result.ready).toEqual([]);
    const lake = createWaterMesh(scene, "lake", normalizeWaterBody({ resolution: 8 }), createDefaultWaterDefinition(), result.material);
    const box = MeshBuilder.CreateBox("box", {}, scene);
    box.material = result.material;
    updateSceneWater(scene);
    const drawn = lake.material as NodeMaterial;
    expect(box.material).toBe(result.material);
    expect(drawn).not.toBe(result.material);
    expect(waterVariantBase(drawn)).toBe(result.material);
    // The base has no water block, uniform or define; its water variant has the cut.
    expect(result.material.attachedBlocks.some((block) => block instanceof WaterCutBlock || block instanceof WaterCoverageBlock)).toBe(false);
    expect(drawn.attachedBlocks.some((block) => block instanceof WaterCutBlock)).toBe(true);
    const base = await programFor(result.material, box);
    expect(base.defines).not.toMatch(/HAPTIC_WATER/);
    expect(base.getUniformNames().filter((name) => name.startsWith("hapticWater"))).toEqual([]);
    expect((await programFor(drawn, lake)).getUniformNames()).toContain("hapticWaterRemoval0");
    expect(result.setParameter("Shine", { kind: "float", value: 0.7 })).toBe(true);
    expect(result.material.getBlockByName(nodeBlockName(shiny(), "shine"))).toHaveProperty("value", 0.7);
    expect(drawn.getBlockByName(nodeBlockName(shiny(), "shine"))).toHaveProperty("value", 0.7);
  });

  it("follows a library rebind to the next generation's warmed water variant, and goes with the Material", async () => {
    const f = { scene: host() };
    const library = new MaterialLibrary();
    disposers.push(() => library.dispose());
    const first = library.acquire(f.scene, "water", shiny());
    if (!first.ok) throw new Error("Expected a compiled material");
    expect(await first.ready).toEqual([]);
    const lake = createWaterMesh(f.scene, "lake", normalizeWaterBody({ resolution: 8 }), createDefaultWaterDefinition(), first.material);
    const box = MeshBuilder.CreateBox("box", {}, f.scene);
    box.material = first.material;
    updateSceneWater(f.scene);
    await programFor(lake.material as NodeMaterial, lake);
    const before = lake.material!;
    // An edit that changes the program: the next generation compiles for the water mesh before it moves to it.
    const edited = shiny();
    edited.nodes[0]!.properties = { value: [0.2, 0.4, 0.8, 1] };
    const next = library.acquire(f.scene, "water", edited);
    if (!next.ok) throw new Error("Expected the replacement material");
    expect(await next.ready).toEqual([]);
    expect(box.material).toBe(next.material);
    const after = lake.material as NodeMaterial;
    expect(after).not.toBe(before);
    expect(waterVariantBase(after)).toBe(next.material);
    expect(f.scene.materials).not.toContain(before);
    const effects = compiledEffects(f.scene);
    expect(after.isReadyForSubMesh(lake, lake.subMeshes[0]!)).toBe(true);
    expect(compiledEffects(f.scene)).toBe(effects);
    // The water mesh's disposal releases the variant; the library's release disposes the base.
    lake.dispose();
    await Promise.resolve();
    expect(f.scene.materials).not.toContain(after);
    library.release(f.scene, "water"); library.release(f.scene, "water");
    expect(f.scene.materials).not.toContain(next.material);
  });

  it("is disposed with its base while a water mesh still holds it", async () => {
    const scene = host(), result = compile(scene, shiny());
    expect(await result.ready).toEqual([]);
    const lake = createWaterMesh(scene, "lake", normalizeWaterBody({ resolution: 8 }), createDefaultWaterDefinition(), result.material);
    const drawn = lake.material!;
    expect(scene.materials).toContain(drawn);
    result.dispose();
    expect(scene.materials).not.toContain(drawn);
  });

  it("keeps the cut in a water mesh's outline and capture variants, not in the base's", async () => {
    const scene = host(), result = compile(scene, createDefaultMaterialDocument("Plain"));
    expect(await result.ready).toEqual([]);
    const lake = createWaterMesh(scene, "lake", normalizeWaterBody({ resolution: 8 }), createDefaultWaterDefinition(), result.material);
    for (const kind of ["outlineMask", "captureDepth", "captureNormal"] as const) {
      const water = acquireAuthoredMaterialVariant(lake.material!, kind)!, plain = acquireAuthoredMaterialVariant(result.material, kind)!;
      disposers.push(() => { void water.release(); void plain.release(); });
      expect(await water.compiled.ready).toEqual([]);
      expect(await plain.compiled.ready).toEqual([]);
      expect(water.compiled.material.attachedBlocks.some((block) => block instanceof WaterCutBlock), kind).toBe(true);
      expect(plain.compiled.material.attachedBlocks.some((block) => block instanceof WaterCutBlock), kind).toBe(false);
    }
  });
});

describe("Water ownership", () => {
  /** FT_World's sea and Ocean, drawn with the water starter's water variant. */
  const sea = (scene: Scene, waves?: ReturnType<typeof createDefaultWaterDefinition>) => {
    const material = builtInWaterMaterial(scene);
    const global = createWaterMesh(scene, "global", normalizeWaterBody({}, "global"), undefined, material);
    global.position.set(0, -6 * M, 0);
    const ocean = createWaterMesh(scene, "ocean", normalizeWaterBody({ width: 40 * M, length: 80 * M }, "ocean"), waves, material);
    ocean.position.set(36 * M, -6 * M, 0);
    updateSceneWater(scene);
    updateSceneWater(scene);
    return { global, ocean };
  };

  it("cuts a Global Water and an Ocean, and a river and its lake, along their seam per pixel, a tilted body per vertex", async () => {
    const scene = host();
    overlook(scene);
    const { global, ocean } = sea(scene);
    for (const mesh of [global, ocean]) {
      const effect = await programFor(mesh.material as NodeMaterial, mesh);
      expect(effect.defines, mesh.name).toMatch(/^#define HAPTIC_WATER_OWNERSHIP$/m);
      expect(effect.fragmentSourceCode, mesh.name).toContain("swOwnership(");
    }
    const lake = createWaterMesh(scene, "lake", normalizeWaterBody({ width: 30 * M, length: 20 * M }, "lake"), undefined, builtInWaterMaterial(scene));
    lake.position.set(-60 * M, 0, 0);
    const river = createWaterMesh(scene, "river", normalizeWaterBody({ width: 6 * M, points: [[-40 * M, 0, 0], [-12 * M, 0, 0]] }, "river"), undefined, builtInWaterMaterial(scene));
    river.position.set(-60 * M, 0, 0);
    updateSceneWater(scene);
    updateSceneWater(scene);
    for (const mesh of [lake, river]) {
      const defines = await definesFor(mesh.material as NodeMaterial, mesh);
      expect(defines, mesh.name).toMatch(/^#define HAPTIC_WATER_BLEND$/m);
      expect(defines, mesh.name).toMatch(/^#define HAPTIC_WATER_OWNERSHIP$/m);
    }
    lake.rotation.x = 0.01;
    updateSceneWater(scene);
    updateSceneWater(scene);
    for (const mesh of [lake, river]) {
      const defines = await definesFor(mesh.material as NodeMaterial, mesh);
      expect(defines, mesh.name).toMatch(/^#define HAPTIC_WATER_BLEND$/m);
      expect(defines, mesh.name).not.toMatch(/^#define HAPTIC_WATER_OWNERSHIP$/m);
    }
  });

  it("shows the sea's waves running on into an Ocean of other waves, and compiles nothing for the sea", async () => {
    const scene = host();
    overlook(scene);
    const { global, ocean } = sea(scene, { ...createDefaultWaterDefinition(), waveSeed: 7, swellHeight: 0 });
    const compiled = async (mesh: Mesh) => programFor(mesh.material as NodeMaterial, mesh);
    expect((await compiled(ocean)).defines).toMatch(/^#define HAPTIC_WATER_HOST_WAVES$/m);
    expect((await compiled(global)).defines).not.toMatch(/^#define HAPTIC_WATER_HOST_WAVES$/m);
    // On the seam the Ocean shows the sea's waves alone, as the sea does, and in its middle its own.
    const waves = ocean.getVerticesData("hapticWaterBlendWaves")!, bank = ocean.getVerticesData("hapticWaterBlend")!;
    const spread = Array.from({ length: waves.length / 2 }, (_, v) => ({ own: waves[v * 2]!, theirs: waves[v * 2 + 1]!, margin: bank[v * 4 + 2]! }));
    const outside = spread.filter(({ margin }) => margin < 0), inside = spread.reduce((a, b) => b.margin > a.margin ? b : a);
    expect(outside.length).toBeGreaterThan(0);
    for (const { own, theirs } of outside) { expect(own).toBe(0); expect(theirs).toBe(1); }
    expect(inside.own).toBeCloseTo(1, 6);
    expect(inside.theirs).toBeCloseTo(0, 6);
    expect([...global.getVerticesData("hapticWaterBlendWaves")!].every((value, i) => value === (i % 2 ? 0 : 1))).toBe(true);
  });

  it("compiles nothing as the camera moves the graded grids and recentres Global Water", async () => {
    const scene = host();
    overlook(scene);
    const { global, ocean } = sea(scene);
    const before = [await programFor(global.material as NodeMaterial, global), await programFor(ocean.material as NodeMaterial, ocean)];
    const compiled = (scene.getEngine() as unknown as { _compiledEffects: Record<string, unknown> })._compiledEffects;
    const programs = Object.keys(compiled).length;
    const camera = scene.activeCamera as FreeCamera;
    const centres = new Set<string>();
    // Across the Ocean's dense region (it regrades), past Global Water's cells (it recentres), near and far.
    for (const [x, y, z] of [[-4, 52, -82], [20, 30, -20], [36, 10, 0], [60, 20, 30], [0, 150, -250], [-200, 400, -900], [-4, 52, -82]] as const) {
      camera.position.set(x, y, z);
      camera.setTarget(new Vector3(4, -6, 6));
      scene.incrementRenderId();
      updateSceneWater(scene);
      const offset = waterGridOffset(global);
      centres.add(`${offset[0]},${offset[2]}`);
      for (const mesh of [global, ocean]) expect(mesh.material!.isReadyForSubMesh(mesh, mesh.subMeshes[0]!), mesh.name).toBe(true);
    }
    // Global Water recentred along the way (its grid offset moved), and no program was compiled: a regraded Ocean's new
    // vertex buffers re-prepare its defines, which find the same program in the Engine's cache.
    expect(centres.size).toBeGreaterThan(3);
    expect(Object.keys(compiled).length).toBe(programs);
    expect([global.subMeshes[0]!.effect, ocean.subMeshes[0]!.effect]).toEqual(before);
  });
});

describe("Water debug switches", () => {
  const starter = (scene: Scene) => {
    const result = compile(scene, createWaterMaterialDocument("Sea"));
    return { result, lake: createWaterMesh(scene, "lake", normalizeWaterBody({ resolution: 8 }), createDefaultWaterDefinition(), result.material) };
  };

  it.each([
    ["lighting", /^#define HAPTIC_UNLIT$/m],
    ["waves", /^#define HAPTIC_WATER_DEBUG_NO_WAVES$/m],
    ["foam", /^#define HAPTIC_WATER_DEBUG_NO_FOAM$/m],
  ] as const)("draws water without its %s while switched off, and the same program as before once back on", async (part, define) => {
    const scene = host();
    overlook(scene);
    const { result, lake } = starter(scene);
    expect(await result.ready).toEqual([]);
    const before = await programFor(result.material, lake);
    expect(before.defines).not.toMatch(define);
    expect(setSceneWaterDebug(scene, part, false)).toBe(true);
    // Switching it off again changes nothing.
    expect(setSceneWaterDebug(scene, part, false)).toBe(false);
    scene.incrementRenderId();
    updateSceneWater(scene);
    const off = await programFor(result.material, lake);
    expect(off.defines).toMatch(define);
    setSceneWaterDebug(scene, part, true);
    scene.incrementRenderId();
    updateSceneWater(scene);
    expect(await programFor(result.material, lake)).toBe(before);
  });

  it("switches only water: a lit surface on the same Scene keeps its lighting", async () => {
    const scene = host();
    overlook(scene);
    const surface = compile(scene, createDefaultMaterialDocument("Rock"));
    const rock = MeshBuilder.CreateBox("rock", {}, scene);
    rock.material = surface.material;
    expect(await surface.ready).toEqual([]);
    setSceneWaterDebug(scene, "lighting", false);
    scene.incrementRenderId();
    expect(await definesFor(surface.material, rock)).not.toMatch(/^#define HAPTIC_UNLIT$/m);
  });

  it("filters water's shadows with four taps and no Contact Hardening, other surfaces at their view's quality", async () => {
    const scene = host();
    overlook(scene);
    updateSceneRenderingSettings(scene, { shadows: normalizeShadowSettings({ filter: "pcss" }) });
    const { result, lake } = starter(scene);
    const surface = compile(scene, createDefaultMaterialDocument("Rock"));
    const rock = MeshBuilder.CreateBox("rock", {}, scene);
    rock.material = surface.material;
    expect(await result.ready).toEqual([]);
    expect(await surface.ready).toEqual([]);
    const water = await programFor(result.material, lake), lit = await programFor(surface.material, rock);
    expect(water.defines).toMatch(/^#define HAPTIC_SHADOW_NARROW$/m);
    expect(lit.defines).not.toMatch(/^#define HAPTIC_SHADOW_NARROW$/m);
    // The 5 × 5 and 7 × 7 kernels (their weights' sums 144 and 2704) and Contact Hardening's call stay in the rock's
    // shadow filter and are compiled out of water's.
    const filter = (effect: Effect) => /float hapticShadow\([\s\S]*?\n\}/.exec(definedOnly(effect.fragmentSourceCode, effect.defines))?.[0] ?? "";
    const kernels = (effect: Effect) => ["/ 144.0", "lit /= 2704.0", "hapticContactLit("].map((term) => filter(effect).includes(term));
    expect(kernels(lit)).toEqual([true, true, true]);
    expect(kernels(water)).toEqual([false, false, false]);
    expect(filter(water)).toMatch(/\/ 16\.0;/);
  });

  it("binds water as a shadow receiver only while its shadows are on", async () => {
    const scene = host();
    overlook(scene);
    const { result, lake } = starter(scene);
    expect(await result.ready).toEqual([]);
    lake.receiveShadows = true;
    const effect = await programFor(result.material, lake);
    const receiver = () => {
      const set = vi.spyOn(effect, "setFloat");
      result.material.bindForSubMesh(lake.getWorldMatrix(), lake, lake.subMeshes[0]!);
      const value = set.mock.calls.find(([name]) => name === "hapticShadowReceiver")?.[1];
      set.mockRestore();
      return value;
    };
    expect(receiver()).toBe(1);
    setSceneWaterDebug(scene, "shadows", false);
    expect(receiver()).toBe(0);
    setSceneWaterDebug(scene, "shadows", true);
    expect(receiver()).toBe(1);
  });

  it("hides every water surface from every camera while water is off, the ones built meanwhile included", () => {
    const scene = host();
    const { lake } = starter(scene);
    const visible = lake.layerMask;
    expect(visible).not.toBe(0);
    setSceneWaterDebug(scene, "water", false);
    expect(lake.layerMask).toBe(0);
    const later = createWaterMesh(scene, "later", normalizeWaterBody({ resolution: 8 }), createDefaultWaterDefinition(), builtInWaterMaterial(scene));
    expect(later.layerMask).toBe(0);
    setSceneWaterDebug(scene, "water", true);
    expect([lake.layerMask, later.layerMask]).toEqual([visible, visible]);
  });
});

describe("Water distance detail", () => {
  it("reads each wave layer once a pixel, roughens the reflection by what the pixel misses, and skips the contact tap off its field", async () => {
    const scene = host();
    overlook(scene);
    const result = compile(scene, createWaterMaterialDocument("Sea"));
    const lake = createWaterMesh(scene, "lake", normalizeWaterBody({ resolution: 8 }), createDefaultWaterDefinition(), result.material);
    expect(await result.ready).toEqual([]);
    const fragment = (await programFor(result.material, lake)).fragmentSourceCode;
    for (const c of [0, 1, 2]) {
      expect(fragment.match(new RegExp(`= swSurfaceTap\\([^;]*, ${c}\\.0+\\);`, "g")), `layer ${c}`).toHaveLength(1);
      // The squared slope its mips kept, less the square of the slope that is left to shade by.
      expect(fragment, `layer ${c}`).toContain(`swnVariance += max(swnT${c}.w - dot(swnSs${c}, swnSs${c}), 0.0);`);
    }
    expect(fragment).toMatch(/swnLost = \w*[sS]lopeVariance\w* \* [\d.]+;/);
    expect(fragment).toMatch(/if \(on > 0\.0\) \{ *tap = swnContactTap\(uv\); *\}/);
  });

  it.each([
    ["the starter", createWaterMaterialDocument("Sea")],
    ["a graph that takes only fragment outputs", graph(["waterWaves"], [["waterWaves", "normal", "normal"], ["waterWaves", "crestFoam", "roughness"]])],
  ])("hands %s's pixels the height its mesh was moved by, reading each wave layer once a vertex", async (_name, doc) => {
    const result = compile(host(), doc);
    expect(await result.ready).toEqual([]);
    const [vertex = ""] = result.material.compiledShaders.split("// Fragment shader");
    expect(vertex.match(/= swFftTapLod\(/g)).toHaveLength(3);
    expect(vertex.lastIndexOf("vHapticWaterWaves = swvHandoff;")).toBeGreaterThan(vertex.indexOf("swvHandoff = vec4(swvGain, "));
  });

  it("works out Color Variation once a vertex, so it costs a pixel no read", async () => {
    const result = compile(host(), graph(["waterColors"], [["waterColors", "deepColor", "baseColor"]]));
    expect(await result.ready).toEqual([]);
    const [vertex = "", fragment = ""] = result.material.compiledShaders.split("// Fragment shader");
    expect(vertex).toMatch(/vHapticWaterNodePlace = dot\(textureLod\(hapticWaterPatternSampler, /);
    expect(fragment).not.toContain("hapticWaterPatternSampler");
  });
});
