import type { GeometrySurfaceOutputBlock } from "./geometry-surface-output-block";
import type { PortalOpeningBlock, PortalViewBlock } from "./portal-view-block";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Bone } from "@babylonjs/core/Bones/bone";
import { Logger } from "@babylonjs/core/Misc/logger";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import { Skeleton } from "@babylonjs/core/Bones/skeleton";
import { Material } from "@babylonjs/core/Materials/material";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { NodeMaterial, type NodeMaterialDefines } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Observable } from "@babylonjs/core/Misc/observable";
import { ParticleBlendMultiplyBlock } from "@babylonjs/core/Materials/Node/Blocks/Particle/particleBlendMultiplyBlock";
import { ParticleSystem } from "@babylonjs/core/Particles/particleSystem";
import { Scene } from "@babylonjs/core/scene";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { TextureBlock } from "@babylonjs/core/Materials/Node/Blocks/Dual/textureBlock";
import { FragmentOutputBlock } from "@babylonjs/core/Materials/Node/Blocks/Fragment/fragmentOutputBlock";
import type { ClampBlock } from "@babylonjs/core/Materials/Node/Blocks/clampBlock";
import { Effect } from "@babylonjs/core/Materials/effect";
import { InputBlock } from "@babylonjs/core/Materials/Node/Blocks/Input/inputBlock";
import { VectorMergerBlock } from "@babylonjs/core/Materials/Node/Blocks/vectorMergerBlock";
import { BonesBlock } from "@babylonjs/core/Materials/Node/Blocks/Vertex/bonesBlock";
import { NodeMaterialConnectionPoint } from "@babylonjs/core/Materials/Node/nodeMaterialBlockConnectionPoint";
import type { MorphTargetsBlock } from "@babylonjs/core/Materials/Node/Blocks/Vertex/morphTargetsBlock";
import type { Rotate2dBlock } from "@babylonjs/core/Materials/Node/Blocks/rotate2dBlock";
import { type TrigonometryBlock, TrigonometryBlockOperations } from "@babylonjs/core/Materials/Node/Blocks/trigonometryBlock";
import {
  createDefaultMaterialDocument,
  createDefaultMaterialFunctionDocument,
  lowerMaterialDocument,
  materialPinDefaultPropertyKey,
  createImportedMaterialDocument,
  ignoredMaterialOutputPins,
  materialNodeDefinition,
  newCustomGlslProperties,
  setMaterialDomain,
  type MaterialDocument,
} from "@haptic/shader-graph";
import { isBoundedMaterial, isDrawBatchMaterial, isDrawBatchTextMaterial, mixesBatchTextures } from "./draw-batch-world-block";
import { unlitMaterial } from "./unlit-material";
import { acquireAuthoredMaterialVariant, compileMaterialPlan, isGpuTextureSampleReady, MATERIAL_BLOCK_PREFIX, NAMED_PROGRAM_CACHE_SIZE, prewarmMaterial } from "./material-compiler";
import { fnv1a } from "@haptic/core";
import { nodeBlockName } from "./test-support/material-node-blocks";
import { materialProgramCensus } from "./material-program-census";
import { MATERIAL_RECORD_MAX_SLOTS, MaterialRecordReadBlock } from "./material-record";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { NormalMapStrengthBlock } from "./normal-map-strength-block";
import { blockAdapterFor } from "./material-block-registry";
import { TransformBlock } from "@babylonjs/core/Materials/Node/Blocks/transformBlock";
import { HapticLightingBlock } from "./haptic-lighting-block";
import { HAPTIC_VIEW_VECTOR_GLSL } from "./view-vector-block";
import { sceneInstancePool, setMeshShadowFlags } from "./instance-pool";
import { isDisposedGpuTexture, isDisposedNodeMaterial } from "./gpu-resource-live";
import { OwnedPostProcess } from "./owned-post-process";
import { acquireMaterialTexture, ResourceCache } from "./resource-cache";
import { setTestTextureBudget } from "./test-support/resource-cache-budget";
import { SCENE_DRIVER_COMPILE_TIMEOUT_MS, SCENE_SHADER_WARM_TIMEOUT_MS, SCENE_THREAD_HELD_BUDGET_MS } from "./stall-deadline";
import { installTimerClock, installVirtualClock, POLL_MS } from "./virtual-clock-test-fixtures";
import { Constants } from "@babylonjs/core/Engines/constants";
import { ImageProcessingBlock } from "@babylonjs/core/Materials/Node/Blocks/Fragment/imageProcessingBlock";
import { MultiplyBlock } from "@babylonjs/core/Materials/Node/Blocks/multiplyBlock";
import { OverlayStyleBlock } from "./overlay-style-block";
import { SceneFogBlock } from "./scene-fog-block";
import { ColorEncodingBlock } from "./color-encoding-block";
import { updateSceneRenderingSettings } from "./render-settings";
import { fragmentCanDiscard, preprocessedFragment } from "./test-support/preprocessed-glsl";

vi.mock("@haptic/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@haptic/core")>();
  return { ...actual, fnv1a: vi.fn(actual.fnv1a) };
});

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

it("rebinds each mesh's bone palette when sharing a frozen compiled material", async () => {
  const scene = host();
  scene.setTransformMatrix(Matrix.Identity(), Matrix.Identity());
  const caps = scene.getEngine().getCaps();
  caps.textureFloat = true;
  caps.maxVertexTextureImageUnits = 16;
  const result = compileMaterialPlan(planFor(createDefaultMaterialDocument()), { scene, name: "shared-skins" });
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  const meshes = [1, 3].map((count, index) => {
    const mesh = MeshBuilder.CreateBox(`skin-${index}`, {}, scene);
    const skeleton = new Skeleton(`rig-${index}`, `rig-${index}`, scene);
    for (let i = 0; i < count; i++) new Bone(`bone-${i}`, skeleton, null, Matrix.Translation(index, 0, 0));
    mesh.skeleton = skeleton;
    mesh.setVerticesData("matricesIndices", new Float32Array(mesh.getTotalVertices() * 4));
    const weights = new Float32Array(mesh.getTotalVertices() * 4);
    for (let i = 0; i < weights.length; i += 4) weights[i] = 1;
    mesh.setVerticesData("matricesWeights", weights);
    mesh.material = result.material;
    skeleton.prepare(true);
    return mesh;
  });
  await result.material.forceCompilationAsync(meshes[0]!);
  await result.material.forceCompilationAsync(meshes[1]!);
  for (const mesh of meshes) expect(result.material.isReadyForSubMesh(mesh, mesh.subMeshes![0]!)).toBe(true);
  result.material.freeze();
  const effect = meshes[0]!.subMeshes![0]!.effect!;
  expect(meshes[1]!.subMeshes![0]!.effect).toBe(effect);
  const setTexture = vi.spyOn(effect, "setTexture");
  for (const mesh of meshes) result.material.bindForSubMesh(mesh.computeWorldMatrix(true), mesh, mesh.subMeshes![0]!);
  const palettes = setTexture.mock.calls.filter(([name]) => name === "boneSampler").map(([, texture]) => texture);
  expect(palettes.at(-1)).toBe(meshes[1]!.skeleton!.getTransformMatrixTexture(meshes[1]!));
  expect(palettes).toContain(meshes[0]!.skeleton!.getTransformMatrixTexture(meshes[0]!));
  expect(palettes[0]).not.toBe(palettes.at(-1));
});

it("rebinds each mesh's Receive Shadows and caster mark when sharing a frozen compiled material", async () => {
  const scene = host();
  scene.setTransformMatrix(Matrix.Identity(), Matrix.Identity());
  const result = compileMaterialPlan(planFor(createDefaultMaterialDocument()), { scene, name: "shared-surface" });
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  const [receiver, other] = ["receiver", "other"].map((name) => {
    const mesh = MeshBuilder.CreateBox(name, {}, scene);
    mesh.material = result.material;
    return mesh;
  });
  setMeshShadowFlags(receiver!, true, true);
  setMeshShadowFlags(other!, false, false);
  for (const mesh of [receiver!, other!]) {
    await result.material.forceCompilationAsync(mesh);
    expect(result.material.isReadyForSubMesh(mesh, mesh.subMeshes![0]!)).toBe(true);
  }
  result.material.freeze();
  const effect = receiver!.subMeshes![0]!.effect!;
  expect(other!.subMeshes![0]!.effect).toBe(effect);
  const setFloat = vi.spyOn(effect, "setFloat");
  // The second draw shares the first's Material and Effect, so Babylon skips the frozen Material's bindings for it.
  for (const mesh of [receiver!, other!]) result.material.bindForSubMesh(mesh.computeWorldMatrix(true), mesh, mesh.subMeshes![0]!);
  const values = (pattern: RegExp) => setFloat.mock.calls.filter(([name]) => pattern.test(name)).map(([, value]) => value);
  expect(values(/^hapticShadowReceiver$/).at(-1)).toBe(0);
  expect(values(/^hapticGeometryCaster/).at(-1)).toBe(0);
  expect(values(/^hapticShadowReceiver$/)).toContain(1);
  expect(values(/^hapticGeometryCaster/)).toContain(1);
});

it("compiles a Surface's foliage fade only for fading meshes, discarding before the surface samples or lights", async () => {
  const scene = host();
  scene.setTransformMatrix(Matrix.Identity(), Matrix.Identity());
  const result = compileMaterialPlan(planFor(createDefaultMaterialDocument()), { scene, name: "shared-surface" });
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  const [wall, cell] = ["wall", "cell"].map((name) => {
    const mesh = MeshBuilder.CreateBox(name, {}, scene);
    mesh.material = result.material;
    return mesh;
  });
  // A Play foliage cell in its fade band (`setFoliageFadeRange`, then `updateFoliageDistances`).
  cell!.metadata = { hapticFoliageFade: [40, 60] };
  for (const mesh of [wall!, cell!]) {
    await result.material.forceCompilationAsync(mesh);
    expect(result.material.isReadyForSubMesh(mesh, mesh.subMeshes![0]!)).toBe(true);
  }
  const fragment = result.material.compiledShaders.split("// Fragment shader")[1]!.replace(/\s+/g, " ");
  // The fade is the first thing the fragment's main does, under its define.
  expect(fragment).toMatch(/void main\(void\) \{ #ifdef HAPTIC_FOLIAGE_FADE if \((\w+)\.y > 0\.0\) \{ float _hapticFadeDist = length\(\(\w+ \* v_\w+\)\.xyz\);[^}]* discard; \} #endif/);
  const wallEffect = wall!.subMeshes![0]!.effect!;
  const cellEffect = cell!.subMeshes![0]!.effect!;
  expect(fragmentCanDiscard(wallEffect)).toBe(false);
  expect(fragmentCanDiscard(cellEffect)).toBe(true);
  result.material.freeze();
  const setFloat2 = [wallEffect, cellEffect].map((effect) => vi.spyOn(effect, "setFloat2"));
  for (const mesh of [wall!, cell!]) result.material.bindForSubMesh(mesh.computeWorldMatrix(true), mesh, mesh.subMeshes![0]!);
  const fades = setFloat2.map((spy) => spy.mock.calls.filter(([name]) => /^hapticFoliageFade/.test(name)).map(([, x, y]) => [x, y]));
  // Only the fading variant declares and binds the range.
  expect(fades[0]).toEqual([]);
  expect(fades[1]!.at(-1)).toEqual([40, 60]);
});

it("rebinds the caster mark of a pool member drawn on its own when sharing a frozen compiled material", async () => {
  // Babylon draws a member whose handedness differs from its source's as a mesh of its own (`_actAsRegularMesh`), binding
  // the member: a frozen Material must still mark it as its group casts, not as what drew before it with the Effect.
  const scene = host();
  scene.setTransformMatrix(Matrix.Identity(), Matrix.Identity());
  const result = compileMaterialPlan(planFor(createDefaultMaterialDocument()), { scene, name: "shared-surface" });
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  const geometry = { key: "box", build: (owner: Scene, name: string) => MeshBuilder.CreateBox(name, {}, owner) };
  const [caster, member] = [true, false].map((castShadows) => sceneInstancePool(scene).join(
    { geometry, material: result.material, receiveShadows: true, castShadows, renderingGroupId: 0 }, castShadows ? "caster" : "member"));
  for (const { sourceMesh } of [caster!, member!]) {
    await result.material.forceCompilationAsync(sourceMesh);
    expect(result.material.isReadyForSubMesh(sourceMesh, sourceMesh.subMeshes![0]!)).toBe(true);
  }
  result.material.freeze();
  const effect = caster!.sourceMesh.subMeshes![0]!.effect!;
  expect(member!.sourceMesh.subMeshes![0]!.effect).toBe(effect);
  const setFloat = vi.spyOn(effect, "setFloat");
  for (const drawn of [caster!, member!])
    result.material.bindForSubMesh(drawn.computeWorldMatrix(true), drawn as never, drawn.sourceMesh.subMeshes![0]!);
  const marks = setFloat.mock.calls.filter(([name]) => /^hapticGeometryCaster/.test(name)).map(([, value]) => value);
  expect(marks.at(-1)).toBe(0);
  expect(marks).toContain(1);
});

it("widens a Vector2 wire by the engine's rule: an added z is 0 and an added w is 1", () => {
  const scene = host();
  const doc = createDefaultMaterialDocument();
  doc.shadingModel = "unlit";
  doc.blendMode = "translucent";
  doc.nodes.push(
    { id: "uv", type: "input.uv", position: { x: -600, y: 0 }, properties: {} },
    { id: "split", type: "vector.split", position: { x: -300, y: 0 }, properties: {} },
  );
  // UV into Base Color (Vector3) and into Split's Value (Vector4), whose W drives Opacity.
  doc.edges = [
    { id: "e-uv-color", sourceNodeId: "uv", sourcePinId: "uv", targetNodeId: "output", targetPinId: "baseColor" },
    { id: "e-uv-split", sourceNodeId: "uv", sourcePinId: "uv", targetNodeId: "split", targetPinId: "value" },
    { id: "e-w-opacity", sourceNodeId: "split", sourcePinId: "w", targetNodeId: "output", targetPinId: "opacity" },
  ];
  const result = compileMaterialPlan(planFor(doc), { scene, name: "widening" });
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  const mergers = result.material.attachedBlocks.filter((block): block is VectorMergerBlock =>
    block instanceof VectorMergerBlock && /_resize$/.test(block.name));
  const padding = (point: NodeMaterialConnectionPoint) => (point.connectedPoint?.ownerBlock as InputBlock | undefined)?.value as number | undefined;
  const widths = mergers.map((merger) => [merger.xyzOut.hasEndpoints ? 3 : 4, padding(merger.z), padding(merger.w)]).sort();
  expect(widths).toEqual([[3, 0, undefined], [4, 0, 1]]);
});

/** Every block that feeds `point`, directly or through other blocks. */
function upstreamBlocks(point: NodeMaterialConnectionPoint): Set<string> {
  const seen = new Set<string>();
  const pending = [point];
  while (pending.length) {
    const source = pending.pop()!.connectedPoint?.ownerBlock;
    if (!source || seen.has(source.name)) continue;
    seen.add(source.name);
    pending.push(...source.inputs);
  }
  return seen;
}

describe("Opacity on a world Surface", () => {
  // The fragment output's alpha reaches the target unblended for Opaque and Masked, which then shows through (a black
  // Material preview at Opacity 0): only the blending modes draw by Opacity, and Masked clips by it.
  const opacityMaterial = (shadingModel: "pbr" | "unlit", blendMode: MaterialDocument["blendMode"], wired: boolean) => {
    const doc = createDefaultMaterialDocument();
    doc.shadingModel = shadingModel;
    doc.blendMode = blendMode;
    const output = doc.nodes.find((node) => node.type === "output.surface")!;
    if (wired) {
      doc.nodes.push({ id: "fade", type: "param.float", position: { x: 0, y: 0 }, properties: { name: "Fade", value: [0.75] } });
      doc.edges.push({ id: "fade-output", sourceNodeId: "fade", sourcePinId: "out", targetNodeId: output.id, targetPinId: "opacity" });
    } else output.properties[materialPinDefaultPropertyKey("opacity")] = [0.75];
    return doc;
  };
  const compiled = (doc: MaterialDocument) => {
    const result = compileMaterialPlan(planFor(doc), { scene: host(), name: "opacity" });
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    disposers.push(result.dispose);
    return { material: result.material, fragment: result.material.getBlockByName(`${MATERIAL_BLOCK_PREFIX}_fragment`) as FragmentOutputBlock };
  };

  for (const shadingModel of ["pbr", "unlit"] as const) {
    for (const wired of [false, true]) {
      const opacity = wired ? "a wired Opacity" : "a constant Opacity";
      it(`leaves a ${shadingModel} Opaque surface's alpha unset with ${opacity}`, () => {
        const doc = opacityMaterial(shadingModel, "opaque", wired);
        const { material, fragment } = compiled(doc);
        expect(fragment.a.isConnected).toBe(false);
        expect(fragment.rgba.isConnected).toBe(false);
        if (wired) expect(material.getBlockByName(nodeBlockName(doc, "fade"))).toBeNull();
      });

      it(`clips a ${shadingModel} Masked surface by ${opacity} without writing it to alpha`, () => {
        const doc = opacityMaterial(shadingModel, "masked", wired);
        const { material, fragment } = compiled(doc);
        expect(fragment.a.isConnected).toBe(false);
        expect(fragment.rgba.isConnected).toBe(false);
        const clip = material.getBlockByName(`${MATERIAL_BLOCK_PREFIX}_alphaClip`)!;
        expect(clip.getInputByName("value")!.isConnected).toBe(true);
        if (wired) expect(upstreamBlocks(clip.getInputByName("value")!)).toContain(nodeBlockName(doc, "fade"));
      });
    }

    it(`clips a ${shadingModel} Masked surface by a wired Alpha Clip, reading Opacity nowhere`, () => {
      const doc = opacityMaterial(shadingModel, "masked", true);
      doc.nodes.push({ id: "clip", type: "param.float", position: { x: 0, y: 0 }, properties: { name: "Clip", value: [0.6] } });
      doc.edges.push({ id: "clip-output", sourceNodeId: "clip", sourcePinId: "out", targetNodeId: "output", targetPinId: "alphaClip" });
      const { material, fragment } = compiled(doc);
      expect(fragment.a.isConnected).toBe(false);
      expect(fragment.rgba.isConnected).toBe(false);
      const clipValue = material.getBlockByName(`${MATERIAL_BLOCK_PREFIX}_alphaClip`)!.getInputByName("value")!;
      expect(upstreamBlocks(clipValue)).toContain(nodeBlockName(doc, "clip"));
      expect(upstreamBlocks(clipValue)).not.toContain(nodeBlockName(doc, "fade"));
      expect(upstreamBlocks(fragment.rgb)).not.toContain(nodeBlockName(doc, "fade"));
    });

    for (const blendMode of ["translucent", "additive"] as const) {
      it(`draws a ${shadingModel} ${blendMode} surface by its Opacity`, () => {
        const doc = opacityMaterial(shadingModel, blendMode, true);
        const { fragment } = compiled(doc);
        expect(upstreamBlocks(fragment.a)).toContain(nodeBlockName(doc, "fade"));
      });
    }

    it(`mixes a ${shadingModel} Multiply surface's factor by its Opacity`, () => {
      const doc = opacityMaterial(shadingModel, "multiply", true);
      const { fragment } = compiled(doc);
      expect(upstreamBlocks(fragment.rgb)).toContain(nodeBlockName(doc, "fade"));
      expect(upstreamBlocks(fragment.a)).not.toContain(nodeBlockName(doc, "fade"));
    });
  }
});

describe("the output inputs a Blend Mode or Shading Model ignores", () => {
  // `ignoredMaterialOutputPins` (the validation warning) against what the compiler builds: every input of the output
  // node wired to its own parameter, a parameter the table calls used reaches the program and one it calls ignored
  // does not.
  const combinations = (["surface", "landscape", "decal", "portal"] as const).flatMap((domain) =>
    (["opaque", "masked", "translucent", "additive", "multiply"] as const).flatMap((blendMode) =>
      (["pbr", "unlit"] as const).flatMap((shadingModel) =>
        (domain === "decal" || domain === "portal" ? [false] : [true, false]).map((alphaClip) => [domain, blendMode, shadingModel, alphaClip] as const))));

  it.each(combinations)("%s %s %s (Alpha Clip wired: %s)", (domain, blendMode, shadingModel, alphaClip) => {
    const doc = { ...createDefaultMaterialDocument("Inputs", domain), blendMode, shadingModel };
    const output = doc.nodes.find((node) => node.id === "output")!;
    const pins = materialNodeDefinition(output.type)!.inputs.map((pin) => pin.id).filter((pinId) => alphaClip || pinId !== "alphaClip");
    doc.edges = [];
    for (const pinId of pins) {
      doc.nodes.push({ id: `in-${pinId}`, type: "param.float", position: { x: 0, y: 0 }, properties: { name: pinId, value: [0.5] } });
      doc.edges.push({ id: `e-${pinId}`, sourceNodeId: `in-${pinId}`, sourcePinId: "out", targetNodeId: "output", targetPinId: pinId });
    }
    const result = compileMaterialPlan(planFor(doc), { scene: host(), name: "inputs" });
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    disposers.push(result.dispose);
    const ignored = ignoredMaterialOutputPins(doc, alphaClip);
    const built = (pinId: string) => result.material.getBlockByName(nodeBlockName(doc, `in-${pinId}`)) !== null;
    expect(pins.filter((pinId) => !built(pinId))).toEqual(pins.filter((pinId) => ignored.has(pinId)));
  });
});

describe("a Portal Material", () => {
  /** Mask, Emissive and Offset, each from its own parameter where `wired` names it, and a Mask that reads the UV. */
  const portalMaterial = (blendMode: "masked" | "translucent", wired: readonly string[]) => {
    const doc = { ...createDefaultMaterialDocument("Rift", "portal"), blendMode };
    doc.nodes.push({ id: "uv", type: "input.uv", position: { x: 0, y: 0 }, properties: {} }, { id: "axes", type: "vector.split", position: { x: 0, y: 0 }, properties: {} });
    doc.edges.push(
      { id: "e-uv", sourceNodeId: "uv", sourcePinId: "uv", targetNodeId: "axes", targetPinId: "value" },
      { id: "e-mask", sourceNodeId: "axes", sourcePinId: "x", targetNodeId: "output", targetPinId: "mask" });
    for (const pinId of wired) {
      doc.nodes.push({ id: pinId, type: "param.float", position: { x: 0, y: 0 }, properties: { name: pinId, value: [0.5] } });
      doc.edges.push({ id: `e-${pinId}`, sourceNodeId: pinId, sourcePinId: "out", targetNodeId: "output", targetPinId: pinId });
    }
    return doc;
  };
  const compiled = async (doc: MaterialDocument) => {
    const result = compileMaterialPlan(planFor(doc), { scene: host(), name: "portal" });
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    disposers.push(result.dispose);
    expect(await result.ready).toEqual([]);
    return result.material;
  };
  const upstream = (point: NodeMaterialConnectionPoint): string[] => {
    const owner = point.connectedPoint?.ownerBlock;
    return owner ? [owner.name, ...owner.inputs.flatMap(upstream)] : [];
  };

  it("cuts the view by its Mask over the opening's own UV, and leaves the view as it is without Emissive or Offset", async () => {
    const material = await compiled(portalMaterial("masked", []));
    expect((material.metadata as { materialDomain: string }).materialDomain).toBe("portal");
    const view = material.getBlockByName(`${MATERIAL_BLOCK_PREFIX}_portalView`) as PortalViewBlock;
    expect(view.emissive.isConnected || view.offset.isConnected).toBe(false);
    const clip = material.getBlockByName(`${MATERIAL_BLOCK_PREFIX}_alphaClip`)!;
    expect(upstream(clip.inputs.find((input) => input.name === "value")!)).toContain(`${MATERIAL_BLOCK_PREFIX}_portalOpening`);
    expect(material.needAlphaBlending()).toBe(false);
    expect(material.backFaceCulling).toBe(true);
  });

  it("blends by its Mask when Translucent, and takes Emissive and Offset where wired", async () => {
    const material = await compiled(portalMaterial("translucent", ["emissive", "offset"]));
    const view = material.getBlockByName(`${MATERIAL_BLOCK_PREFIX}_portalView`) as PortalViewBlock;
    expect(view.emissive.isConnected && view.offset.isConnected).toBe(true);
    const fragment = material.getBlockByName(`${MATERIAL_BLOCK_PREFIX}_fragment`) as GeometrySurfaceOutputBlock;
    expect(upstream(fragment.a)).toContain(`${MATERIAL_BLOCK_PREFIX}_portalOpening`);
    expect(material.getBlockByName(`${MATERIAL_BLOCK_PREFIX}_alphaClip`)).toBeNull();
    expect(material.needAlphaBlending()).toBe(true);
  });

  it("reads World Position on the opening and a Fresnel against its front, whatever geometry stands in for it", async () => {
    const doc = portalMaterial("masked", []);
    doc.nodes.push({ id: "world", type: "input.worldPosition", position: { x: 0, y: 0 }, properties: {} }, { id: "facing", type: "shading.fresnel", position: { x: 0, y: 0 }, properties: {} },
      { id: "sum", type: "math.add", position: { x: 0, y: 0 }, properties: {} });
    doc.edges.push(
      { id: "e-world", sourceNodeId: "world", sourcePinId: "position", targetNodeId: "sum", targetPinId: "a" },
      { id: "e-facing", sourceNodeId: "facing", sourcePinId: "out", targetNodeId: "sum", targetPinId: "b" },
      { id: "e-sum", sourceNodeId: "sum", sourcePinId: "out", targetNodeId: "output", targetPinId: "emissive" });
    const material = await compiled(doc);
    const opening = material.getBlockByName(`${MATERIAL_BLOCK_PREFIX}_portalOpening`) as PortalOpeningBlock;
    const readers = (point: NodeMaterialConnectionPoint) => point.connectedBlocks.map((block) => block.name);
    expect(readers(opening.point)).toEqual(expect.arrayContaining([`${nodeBlockName(doc, "world")}_absolute`, `${MATERIAL_BLOCK_PREFIX}_portalView`]));
    expect(readers(opening.normal)).toEqual([`${nodeBlockName(doc, "facing")}_normal`]);
    // The opening's own normal is written only for a Fresnel that has none wired.
    const plain = (await compiled(portalMaterial("masked", []))).getBlockByName(`${MATERIAL_BLOCK_PREFIX}_portalOpening`) as PortalOpeningBlock;
    expect([opening.meshNormal.isConnected, plain.meshNormal.isConnected]).toEqual([true, false]);
  });
});

function planFor(doc: MaterialDocument, functions = {}) {
  const lowered = lowerMaterialDocument(doc, { functions });
  if (!lowered.ok) {
    throw new Error(
      `lowering failed: ${lowered.diagnostics.map((d) => d.code).join(", ")}`,
    );
  }
  return lowered.plan;
}

it("reads Vertex Color as white on a mesh that has none", async () => {
  const doc = createDefaultMaterialDocument("Painted");
  doc.nodes.push({ id: "paint", type: "input.vertexColor", position: { x: 0, y: 0 }, properties: {} });
  doc.edges = [{ id: "e", sourceNodeId: "paint", sourcePinId: "rgb", targetNodeId: "output", targetPinId: "baseColor" }];
  const result = compileMaterialPlan(planFor(doc), { scene: host(), name: "painted" });
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  disposers.push(result.dispose);
  expect(await result.ready).toEqual([]);
  // The source is the contract: Babylon compiles the second branch for a mesh without the buffer.
  const attribute = /#ifdef VERTEXCOLOR_NME\s+attribute vec4 color;\s+#else\s+vec4 color ?= ?(.*?);\s+#endif/.exec(result.material.compiledShaders);
  expect(attribute?.[1]).toBe("vec4(1.)");
});

it("turns the winding of a mirrored mesh round for a Material that draws both sides, as for one that culls", () => {
  const scene = host();
  for (const twoSided of [false, true]) {
    const result = compileMaterialPlan(planFor({ ...createDefaultMaterialDocument("Mirrored"), twoSided }), { scene, name: `sides-${twoSided}` });
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    disposers.push(result.dispose);
    const [plain, mirrored] = [MeshBuilder.CreateBox("plain", {}, scene), MeshBuilder.CreateBox("mirrored", {}, scene)];
    mirrored.scaling.x = -1;
    // The lighting reads `gl_FrontFacing` to turn the normal of a back face: both must call their outside the front.
    const drawn = [plain, mirrored].map((mesh) => {
      mesh.material = result.material;
      mesh.computeWorldMatrix(true);
      return mesh._getDrawSideOrientation(result.material);
    });
    expect(drawn, `Two Sided ${twoSided}`).toEqual([Material.CounterClockWiseSideOrientation, Material.ClockWiseSideOrientation]);
  }
});

it("sends the mirror of a cage between the stages only in a program drawn under one", async () => {
  const result = compileMaterialPlan(planFor(createDefaultMaterialDocument("Uncaged")), { scene: host(), name: "uncaged" });
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  disposers.push(result.dispose);
  expect(await result.ready).toEqual([]);
  // The parts of the source between `#ifdef HAPTIC_LATTICE` and its `#else` or `#endif`, which a program without a cage drops.
  const caged = /#ifdef HAPTIC_LATTICE\n(?:(?!#(?:if|else|endif)).*\n)*/g;
  const source = result.material.compiledShaders;
  expect(source).toContain("varying float vHapticLatticeMirror;");
  expect(source.replace(caged, "")).not.toContain("vHapticLatticeMirror");
});

it("scales only indirect surface lighting with a live Environment Influence parameter", async () => {
  const scene = host();
  const doc = createDefaultMaterialDocument();
  doc.nodes.push({ id: "environmentWeight", type: "param.float", position: { x: 0, y: 0 }, properties: { name: "Environment Weight", value: [0] } });
  const output = doc.nodes.find((node) => node.type === "output.surface")!;
  doc.edges.push({ id: "environment-weight-output", sourceNodeId: "environmentWeight", sourcePinId: "out", targetNodeId: output.id, targetPinId: "environmentInfluence" });
  const result = compileMaterialPlan(planFor(doc), { scene, name: "influence" });
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  expect(await result.ready).toEqual([]);
  // The light block scales its environment terms by the input; its direct terms leave it out.
  const lighting = result.material.getBlockByName(`${MATERIAL_BLOCK_PREFIX}_lighting`) as HapticLightingBlock;
  expect(lighting.environmentInfluence.connectedPoint?.ownerBlock.name).toBe(nodeBlockName(doc, "environmentWeight"));
  expect(result.setParameter("Environment Weight", { kind: "float", value: 0.6 })).toBe(true);
  expect(result.material.getBlockByName(nodeBlockName(doc, "environmentWeight"))).toHaveProperty("value", 0.6);
  result.dispose();
});

it.each([["flat", true], ["model", false]] as const)("blends a surface that sets no Normal with the %s normal that Default Normals chooses", async (defaultNormals, flat) => {
  const scene = host(), position = { x: 0, y: 0 };
  const doc = { ...createDefaultMaterialDocument(), defaultNormals };
  doc.edges = [];
  doc.nodes.find((node) => node.type === "output.surface")!.properties.useMaterialAttributes = true;
  doc.nodes.push({ id: "rock", type: "attributes.make", position, properties: {} }, { id: "moss", type: "attributes.make", position, properties: { [materialPinDefaultPropertyKey("normal")]: [0, 1, 0] } }, { id: "blend", type: "attributes.blend", position, properties: {} });
  for (const [from, to, pin] of [["rock", "blend", "a"], ["moss", "blend", "b"], ["blend", "output", "attributes"]]) doc.edges.push({ id: `${from}-${pin}`, sourceNodeId: from!, sourcePinId: "out", targetNodeId: to!, targetPinId: pin! });
  const result = compileMaterialPlan(planFor(doc), { scene, name: "mossy" });
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  expect(await result.ready).toEqual([]);
  expect(result.material.attachedBlocks.some((block) => block.getClassName() === "FlatNormalBlock")).toBe(flat);
  result.dispose();
});

it.each(["surface", "decal"] as const)("compiles Ambient Occlusion into a lit %s that sets it, and nothing of it into one that leaves it at 1", async (domain) => {
  const scene = host();
  for (const [value, reads] of [[1, false], [0.4, true]] as const) {
    const doc = createDefaultMaterialDocument("crease", domain);
    doc.nodes.find((node) => node.type === `output.${domain}`)!.properties[materialPinDefaultPropertyKey("ambientOcclusion")] = [value];
    const result = compileMaterialPlan(planFor(doc), { scene, name: "crease" });
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    expect(await result.ready).toEqual([]);
    const lighting = result.material.getBlockByName(`${MATERIAL_BLOCK_PREFIX}_lighting`) as HapticLightingBlock;
    expect(lighting.ambientOcclusion.isConnected).toBe(reads);
    if (reads) expect((lighting.ambientOcclusion.connectedPoint!.ownerBlock as InputBlock).value).toBeCloseTo(0.4, 6);
    const defines: Record<string, unknown> = {};
    lighting.prepareDefines({ setValue: (name: string, to: unknown) => { defines[name] = to; } } as unknown as NodeMaterialDefines, result.material, MeshBuilder.CreateBox("box", {}, scene));
    expect(defines.HAPTIC_MATERIAL_OCCLUSION).toBe(reads);
    result.dispose();
  }
});

it.each([["surface", "pbr"], ["surface", "cel"], ["decal", "pbr"]] as const)("compiles a %s in %s without Ambient Occlusion to the very program it has where there is no such input", async (domain, mode) => {
  const scene = host();
  updateSceneRenderingSettings(scene, { mode });
  const program = async (value: number | null) => {
    const doc = createDefaultMaterialDocument("plain", domain), plan = (doc.nodes.find((node) => node.type === `output.${domain}`)!.properties[materialPinDefaultPropertyKey("ambientOcclusion")] = [value ?? 1], planFor(doc));
    if (value === null) {
      // As the plans were before the input.
      delete plan.outputs.ambientOcclusion;
      delete (plan.outputFlags as Partial<typeof plan.outputFlags>).ambientOcclusionOne;
    }
    const result = compileMaterialPlan(plan, { scene, name: "plain" });
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    expect(await result.ready).toEqual([]);
    const mesh = MeshBuilder.CreateBox("box", {}, scene);
    mesh.material = result.material;
    await result.material.forceCompilationAsync(mesh);
    expect(result.material.isReadyForSubMesh(mesh, mesh.subMeshes[0]!)).toBe(true);
    const text = preprocessedFragment(mesh.subMeshes[0]!.effect!);
    mesh.dispose();
    result.dispose();
    return text;
  };
  const plain = await program(1), before = await program(null);
  expect(plain).toBe(before);
  expect(plain).not.toMatch(/ambientOcclusion|hapticOpenness|hapticOccluded/);
  expect(await program(0.4)).toMatch(/hapticOpenness = clamp\(/);
});

it("gives the light block a Specular other than the default, constant or not", async () => {
  const scene = host();
  const doc = createDefaultMaterialDocument();
  const output = doc.nodes.find((node) => node.type === "output.surface")!;
  output.properties[materialPinDefaultPropertyKey("specular")] = [0.255];
  const result = compileMaterialPlan(planFor(doc), { scene, name: "water" });
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  expect(await result.ready).toEqual([]);
  const specular = (result.material.getBlockByName(`${MATERIAL_BLOCK_PREFIX}_lighting`) as HapticLightingBlock).specular.connectedPoint?.ownerBlock as InputBlock;
  expect(specular.value).toBeCloseTo(0.255, 6);
  result.dispose();

  doc.nodes.push({ id: "shine", type: "param.float", position: { x: 0, y: 0 }, properties: { name: "Shine", value: [0.3] } });
  doc.edges.push({ id: "shine-output", sourceNodeId: "shine", sourcePinId: "out", targetNodeId: output.id, targetPinId: "specular" });
  const lowered = lowerMaterialDocument(doc);
  if (!lowered.ok) throw new Error("did not lower");
  expect(lowered.diagnostics).toEqual([]);
  const live = compileMaterialPlan(lowered.plan, { scene, name: "shiny" });
  if (!live.ok) throw new Error(JSON.stringify(live.diagnostics));
  expect((live.material.getBlockByName(`${MATERIAL_BLOCK_PREFIX}_lighting`) as HapticLightingBlock).specular.connectedPoint?.ownerBlock.name).toBe(nodeBlockName(doc, "shine"));
  live.dispose();
  // The default reflectance is the block's own: no input.
  const plain = compileMaterialPlan(planFor(createDefaultMaterialDocument()), { scene, name: "plain" });
  if (!plain.ok) throw new Error(JSON.stringify(plain.diagnostics));
  expect((plain.material.getBlockByName(`${MATERIAL_BLOCK_PREFIX}_lighting`) as HapticLightingBlock).specular.isConnected).toBe(false);
  plain.dispose();
});

/** The four floats of `block`'s slot in its Material's record. */
function slotData(block: MaterialRecordReadBlock): number[] {
  return Array.from(block.record.data.subarray(block.slot * 4, block.slot * 4 + 4));
}

/** `doc` with every node and edge id prefixed, as another Material's (an imported one's) ids would differ. */
function renamedNodes(doc: MaterialDocument, prefix: string): MaterialDocument {
  if (!prefix) return doc;
  const id = (value: string) => `${prefix}${value}`;
  doc.nodes = doc.nodes.map((node) => ({ ...node, id: id(node.id) }));
  doc.edges = doc.edges.map((edge) => ({ ...edge, id: id(edge.id), sourceNodeId: id(edge.sourceNodeId), targetNodeId: id(edge.targetNodeId) }));
  return doc;
}

/** Base Color driven by a Multiply so the graph is not a bare constant. */
function multiplyMaterial(): MaterialDocument {
  const doc = createDefaultMaterialDocument();
  doc.nodes.push(
    {
      id: "tint",
      type: "const.vec3",
      position: { x: 0, y: 0 },
      properties: { value: [1, 0, 0] },
    },
    { id: "mul", type: "math.multiply", position: { x: 0, y: 0 }, properties: {} },
  );
  doc.edges = doc.edges.filter((edge) => edge.id !== "e-color-output");
  doc.edges.push(
    {
      id: "e-color-mul",
      sourceNodeId: "baseColor",
      sourcePinId: "out",
      targetNodeId: "mul",
      targetPinId: "a",
    },
    {
      id: "e-tint-mul",
      sourceNodeId: "tint",
      sourcePinId: "out",
      targetNodeId: "mul",
      targetPinId: "b",
    },
    {
      id: "e-mul-out",
      sourceNodeId: "mul",
      sourcePinId: "out",
      targetNodeId: "output",
      targetPinId: "baseColor",
    },
  );
  return doc;
}

describe("material compiler", () => {
  it.each([
    ["a Surface", () => createDefaultMaterialDocument()],
    ["an unlit masked Surface", () => { const doc = createDefaultMaterialDocument(); doc.shadingModel = "unlit"; doc.blendMode = "masked"; return doc; }],
    ["a Decal", () => setMaterialDomain(createDefaultMaterialDocument(), "decal")],
    ["a Text", () => setMaterialDomain(createDefaultMaterialDocument(), "text")],
    ["a parameterised Surface", () => {
      const doc = multiplyMaterial();
      doc.nodes.push({ id: "grit", type: "param.float", position: { x: 0, y: 0 }, properties: { name: "Grit", value: [0.3] } });
      doc.edges.push({ id: "e-grit", sourceNodeId: "grit", sourcePinId: "out", targetNodeId: "output", targetPinId: "roughness" });
      return doc;
    }],
  ] as const)("always compiles %s reading the Material record", async (_kind, make) => {
    const result = compileMaterialPlan(planFor(make()), { scene: host(), name: "recorded" });
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    disposers.push(() => result.dispose());
    await result.ready;
    expect(result.material.compiledShaders).toContain("uniform HapticMaterial");
    expect(result.material.attachedBlocks.some((block) => block instanceof MaterialRecordReadBlock)).toBe(true);
  });

  it("shares one program between Materials with bound and unset Texture Parameters via a neutral fallback texture", async () => {
    const scene = host();
    const resolved = new Texture(null, scene, true, false);
    disposers.push(() => resolved.dispose());
    const makeDoc = (textureGuid?: string) => {
      const doc = createDefaultMaterialDocument();
      doc.nodes.push(
        { id: "tex", type: "param.texture", position: { x: 0, y: 0 }, properties: textureGuid ? { name: "Albedo", textureGuid } : { name: "Albedo" } },
        { id: "sample", type: "texture.sample", position: { x: 0, y: 0 }, properties: {} },
      );
      doc.edges = doc.edges.filter((edge) => edge.id !== "e-color-output");
      doc.edges.push(
        { id: "e-tex", sourceNodeId: "tex", sourcePinId: "out", targetNodeId: "sample", targetPinId: "texture" },
        { id: "e-sample", sourceNodeId: "sample", sourcePinId: "rgb", targetNodeId: "output", targetPinId: "baseColor" },
      );
      return doc;
    };
    const bound = compileMaterialPlan(planFor(makeDoc("tex-1")), { scene, name: "bound", resolveTexture: (guid) => guid === "tex-1" ? resolved : null });
    const unset = compileMaterialPlan(planFor(makeDoc()), { scene, name: "unset" });
    if (!bound.ok || !unset.ok) throw new Error("compile failed");
    disposers.push(() => bound.dispose(), () => unset.dispose());
    await Promise.all([bound.ready, unset.ready]);
    expect(unset.material.compiledShaders).toBe(bound.material.compiledShaders);
    expect(unset.material.buildId).toBe(bound.material.buildId);
    const unsetSample = unset.material.attachedBlocks.find((block) => block instanceof TextureBlock) as TextureBlock | undefined;
    expect(unsetSample?.texture).not.toBeNull();
    expect(unsetSample?.texture?.getSize()).toMatchObject({ width: 1, height: 1 });
  });

  it("reads a parameter from the Material's record, which a write changes, and sends no loose uniform", async () => {
    const doc = createDefaultMaterialDocument("literals");
    doc.nodes.push({ id: "grit", type: "param.float", position: { x: 0, y: 100 }, properties: { name: "Grit", value: [0.3] } });
    doc.edges.push({ id: "e-grit", sourceNodeId: "grit", sourcePinId: "out", targetNodeId: "output", targetPinId: "roughness" });
    const scene = host();
    const result = compileMaterialPlan(planFor(doc), { scene, name: "literals" });
    if (!result.ok) throw new Error(result.diagnostics.map((row) => row.message).join(", "));
    disposers.push(() => result.dispose());
    await result.ready;
    const grit = result.material.getBlockByName(nodeBlockName(doc, "grit")) as MaterialRecordReadBlock;
    expect(grit).toBeInstanceOf(MaterialRecordReadBlock);
    expect(slotData(grit)).toEqual([Math.fround(0.3), 0, 0, 0]);
    // The program declares the record once per stage and reads the slot; no uniform carries the parameter.
    const source = result.material.compiledShaders;
    // (Its other slots hold the Material Output's hoisted literals.)
    expect(source).toMatch(/layout\(std140\) uniform HapticMaterial \{\n {2}vec4 hapticMaterial\[\d+\];\n\};/);
    expect(source).toContain(`= hapticMaterial[${grit.slot}].x;`);
    const buildId = result.material.buildId;
    const built = vi.fn();
    result.material.onBuildObservable.add(built);
    expect(result.setParameter("Grit", { kind: "float", value: 0.7 })).toBe(true);
    expect(slotData(grit)).toEqual([Math.fround(0.7), 0, 0, 0]);
    // A write is bytes, never a compile.
    expect([built.mock.calls.length, result.material.buildId]).toEqual([0, buildId]);
    // No value the graph holds is a loose uniform: the Material Output's literals are record slots too, and whatever
    // else is an input block is a literal in the code.
    const values = result.material.getInputBlocks().filter((block) => block.isUniform && !block.isSystemValue);
    expect(values.every((block) => block.isConstant)).toBe(true);
    expect(result.material.attachedBlocks.filter((block) => block instanceof MaterialRecordReadBlock).length).toBeGreaterThan(1);
  });

  it("holds a Color parameter's RGB in linear space and a Vector's raw, and binds each Material's own record on its draws", async () => {
    const scene = host();
    scene.setTransformMatrix(Matrix.Identity(), Matrix.Identity());
    const compile = (tint: number[], glow: number[], name: string) => {
      const doc = createDefaultMaterialDocument();
      const color = doc.nodes.find((node) => node.id === "baseColor")!;
      color.type = "param.color";
      color.properties = { name: "Tint", value: tint };
      doc.edges.find((edge) => edge.sourceNodeId === "baseColor")!.sourcePinId = "rgb";
      doc.nodes.push({ id: "glow", type: "param.vec3", position: { x: 0, y: 0 }, properties: { name: "Glow", value: glow } });
      doc.edges.push({ id: "glow-out", sourceNodeId: "glow", sourcePinId: "out", targetNodeId: "output", targetPinId: "emissive" });
      const result = compileMaterialPlan(planFor(doc), { scene, name });
      if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
      disposers.push(() => result.dispose());
      const slot = (id: string) => result.material.getBlockByName(nodeBlockName(doc, id)) as MaterialRecordReadBlock;
      return { result, tint: slot("baseColor"), glow: slot("glow") };
    };
    const first = compile([0.5, 0.5, 0.5, 1], [2, 0.25, 0], "material:first");
    const second = compile([1, 0, 0, 1], [0, 0, 3], "material:second");
    await Promise.all([first.result.ready, second.result.ready]);
    expect(second.result.material.buildId).toBe(first.result.material.buildId);
    // Tint in linear space as Babylon converts a Color uniform; Glow as authored.
    const linear = new Color4(0.5, 0.5, 0.5, 1).toLinearSpace(scene.getEngine().useExactSrgbConversions);
    expect([slotData(first.tint), slotData(first.glow)]).toEqual([[linear.r, linear.g, linear.b, 1].map(Math.fround), [2, 0.25, 0, 0].map(Math.fround)]);
    expect([slotData(second.tint), slotData(second.glow)]).toEqual([[1, 0, 0, 1], [0, 0, 3, 0]]);
    const meshes = [first, second].map(({ result }, index) => {
      const mesh = MeshBuilder.CreateBox(`record-${index}`, {}, scene);
      mesh.material = result.material;
      return mesh;
    });
    for (const [index, { result }] of [first, second].entries()) {
      await result.material.forceCompilationAsync(meshes[index]!);
      expect(result.material.isReadyForSubMesh(meshes[index]!, meshes[index]!.subMeshes[0]!)).toBe(true);
    }
    const effect = meshes[0]!.subMeshes[0]!.effect!;
    expect(effect).toBeTruthy();
    expect(meshes[1]!.subMeshes[0]!.effect).toBe(effect);
    expect(effect.getUniformBuffersNames()).toContain("HapticMaterial");
    const bound = vi.spyOn(effect, "bindUniformBuffer");
    for (const material of [first.result.material, second.result.material]) material.freeze();
    // Each draw binds its own Material's record, a frozen Material's included, even right after the same Material.
    const perDraw = [0, 1, 1, 0].map((index) => {
      bound.mockClear();
      const mesh = meshes[index]!;
      [first, second][index]!.result.material.bindForSubMesh(mesh.computeWorldMatrix(true), mesh, mesh.subMeshes[0]!);
      const records = new Set(bound.mock.calls.filter(([, name]) => name === "HapticMaterial").map(([buffer]) => buffer));
      expect(records.size).toBe(1);
      return [...records][0];
    });
    const [a, b, c, d] = perDraw;
    expect([a === d, b === c, a === b]).toEqual([true, true, false]);
  });

  it("shares one program between Materials that differ only in hoisted literals, each reading its own values", async () => {
    const scene = host();
    scene.setTransformMatrix(Matrix.Identity(), Matrix.Identity());
    /** Base Color = World Normal x a Color literal, Roughness = Time x a Float literal: both literals meet runtime values. */
    const compile = (shade: number[], scale: number, name: string) => {
      const doc = createDefaultMaterialDocument();
      doc.nodes.push(
        { id: "normal", type: "input.worldNormal", position: { x: 0, y: 0 }, properties: {} },
        { id: "shade", type: "const.color", position: { x: 0, y: 0 }, properties: { value: shade } },
        { id: "tinted", type: "math.multiply", position: { x: 0, y: 0 }, properties: {} },
        { id: "time", type: "input.time", position: { x: 0, y: 0 }, properties: {} },
        { id: "scaled", type: "math.multiply", position: { x: 0, y: 0 }, properties: { "default:b": [scale] } },
      );
      doc.edges = doc.edges.filter((edge) => !["baseColor", "roughness"].includes(edge.targetPinId));
      doc.edges.push(
        { id: "e1", sourceNodeId: "normal", sourcePinId: "normal", targetNodeId: "tinted", targetPinId: "a" },
        { id: "e2", sourceNodeId: "shade", sourcePinId: "out", targetNodeId: "tinted", targetPinId: "b" },
        { id: "e3", sourceNodeId: "tinted", sourcePinId: "out", targetNodeId: "output", targetPinId: "baseColor" },
        { id: "e4", sourceNodeId: "time", sourcePinId: "time", targetNodeId: "scaled", targetPinId: "a" },
        { id: "e5", sourceNodeId: "scaled", sourcePinId: "out", targetNodeId: "output", targetPinId: "roughness" },
      );
      const plan = planFor(doc);
      const result = compileMaterialPlan(plan, { scene, name });
      if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
      disposers.push(() => result.dispose());
      const shadeBlock = result.material.getBlockByName(nodeBlockName(doc, "shade")) as MaterialRecordReadBlock;
      return { result, plan, record: shadeBlock.record, shadeBlock };
    };
    const warm = compile([1, 0.5, 0.25], 0.3, "material:warm");
    const cool = compile([0.25, 0.5, 1], 0.8, "material:cool");
    await Promise.all([warm.result.ready, cool.result.ready]);
    expect(warm.plan.programHash).toBe(cool.plan.programHash);
    expect(cool.result.material.compiledShaders).toBe(warm.result.material.compiledShaders);
    expect(cool.result.material.buildId).toBe(warm.result.material.buildId);
    // Neither literal is in the code; each Material's record holds its own, the Color in linear space as a Color
    // literal was written, and the observable value stays the authored one.
    expect(warm.result.material.compiledShaders).not.toMatch(/0\.3\b|0\.8\b/);
    expect(warm.shadeBlock).toBeInstanceOf(MaterialRecordReadBlock);
    expect(warm.shadeBlock.value).toEqual(new Color3(1, 0.5, 0.25));
    const linear = (color: number[]) => new Color3(color[0]!, color[1]!, color[2]!).toLinearSpace(scene.getEngine().useExactSrgbConversions).asArray();
    expect(slotData(warm.shadeBlock)).toEqual([...linear([1, 0.5, 0.25]), 0].map(Math.fround));
    expect(slotData(cool.shadeBlock)).toEqual([...linear([0.25, 0.5, 1]), 0].map(Math.fround));
    expect([Array.from(warm.record.data).includes(Math.fround(0.3)), Array.from(cool.record.data).includes(Math.fround(0.8))]).toEqual([true, true]);
    // Each draws with the one program and binds its own record.
    const meshes = [warm, cool].map(({ result }, index) => {
      const mesh = MeshBuilder.CreateBox(`literal-${index}`, {}, scene);
      mesh.material = result.material;
      return mesh;
    });
    for (const [index, { result }] of [warm, cool].entries()) {
      await result.material.forceCompilationAsync(meshes[index]!);
      expect(result.material.isReadyForSubMesh(meshes[index]!, meshes[index]!.subMeshes[0]!)).toBe(true);
    }
    const effect = meshes[0]!.subMeshes[0]!.effect!;
    expect(meshes[1]!.subMeshes[0]!.effect).toBe(effect);
    const bound = vi.spyOn(effect, "bindUniformBuffer");
    const records = [0, 1].map((index) => {
      bound.mockClear();
      const mesh = meshes[index]!;
      [warm, cool][index]!.result.material.bindForSubMesh(mesh.computeWorldMatrix(true), mesh, mesh.subMeshes[0]!);
      return bound.mock.calls.filter(([, name]) => name === "HapticMaterial").map(([buffer]) => buffer);
    });
    expect(records.map((calls) => calls.length > 0)).toEqual([true, true]);
    expect(records[0]![0]).not.toBe(records[1]![0]);
  });

  it("shares one program between Materials that differ only in Material Output literals whose flags agree", async () => {
    const scene = host();
    const compile = (defaults: Record<string, number[]>, name: string) => {
      const doc = createDefaultMaterialDocument();
      const output = doc.nodes.find((node) => node.id === "output")!;
      for (const [pin, value] of Object.entries(defaults)) output.properties[`default:${pin}`] = value;
      doc.nodes.find((node) => node.id === "baseColor")!.properties.value = defaults.baseColor ?? [0.8, 0.8, 0.8];
      const result = compileMaterialPlan(planFor(doc), { scene, name });
      if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
      disposers.push(() => result.dispose());
      return result;
    };
    const brick = compile({ baseColor: [0.6, 0.2, 0.1], roughness: [0.9], metallic: [0], emissive: [0.1, 0, 0], specular: [0.3] }, "material:brick");
    const brass = compile({ baseColor: [0.9, 0.7, 0.3], roughness: [0.25], metallic: [1], emissive: [0, 0.2, 0], specular: [0.6] }, "material:brass");
    // No emission and the default Specular: the code differs, so the program does.
    const plain = compile({ baseColor: [0.5, 0.5, 0.5], roughness: [0.5], metallic: [0], emissive: [0, 0, 0], specular: [0.5] }, "material:plain");
    await Promise.all([brick.ready, brass.ready, plain.ready]);
    expect(brass.material.compiledShaders).toBe(brick.material.compiledShaders);
    expect(brass.material.buildId).toBe(brick.material.buildId);
    expect(plain.material.buildId).not.toBe(brick.material.buildId);
    // Each binds its own literals: the brass's roughness is in its record, not the brick's.
    const values = (material: NodeMaterial) => material.attachedBlocks.flatMap((block) => block instanceof MaterialRecordReadBlock ? [block.value] : []);
    expect(values(brass.material)).toContain(0.25);
    expect(values(brick.material)).not.toContain(0.25);
  });

  it("gives the record one binding point in every program and binds it only when another Material's record is drawn", async () => {
    const scene = host();
    scene.setTransformMatrix(Matrix.Identity(), Matrix.Identity());
    const engine = scene.getEngine() as NullEngine & { _features: { useUBOBindingCache: boolean } };
    // As on WebGL: Babylon skips a bind whose buffer is already at its binding point.
    engine._features.useUBOBindingCache = true;
    const compile = (roughness: number, shading: "pbr" | "unlit", name: string) => {
      const doc = createDefaultMaterialDocument();
      doc.shadingModel = shading;
      doc.nodes.find((node) => node.id === "output")!.properties["default:roughness"] = [roughness];
      const result = compileMaterialPlan(planFor(doc), { scene, name });
      if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
      disposers.push(() => result.dispose());
      return result;
    };
    // `twin` holds what `a` holds: they bind one shared buffer.
    const [a, b, flat, twin] = [compile(0.3, "pbr", "material:a"), compile(0.8, "pbr", "material:b"), compile(0.5, "unlit", "material:flat"), compile(0.3, "pbr", "material:twin")];
    await Promise.all([a.ready, b.ready, flat.ready, twin.ready]);
    const all = [a, b, flat, twin];
    const meshes = all.map((compiled, index) => {
      const mesh = MeshBuilder.CreateBox(`bind-${index}`, {}, scene);
      mesh.material = compiled.material;
      return mesh;
    });
    for (const [index, compiled] of all.entries()) {
      await compiled.material.forceCompilationAsync(meshes[index]!);
      expect(compiled.material.isReadyForSubMesh(meshes[index]!, meshes[index]!.subMeshes[0]!)).toBe(true);
      compiled.material.freeze();
    }
    // Lit or unlit, the light/environment blocks are binding points 0, 1 and 2, and the record 3.
    for (const mesh of meshes) expect(mesh.subMeshes[0]!.effect!.getUniformBuffersNames()).toEqual(["HapticLights", "HapticClusters", "HapticEnvironment", "HapticMaterial"]);
    Effect.ResetCache();
    const binds = vi.spyOn(engine, "bindUniformBufferBase");
    const draw = (...indices: number[]) => {
      for (const index of indices) {
        const mesh = meshes[index]!;
        all[index]!.material.bindForSubMesh(mesh.computeWorldMatrix(true), mesh, mesh.subMeshes[0]!);
      }
    };
    draw(0, 0, 1, 1, 0, 3, 0, 2, 2, 1);
    const at = (point: number) => binds.mock.calls.filter(([, location]) => location === point).length;
    // a, b, a (twin and a again bind nothing: one buffer), flat, b: one bind per change of bytes, none for a repeated,
    // frozen or identical Material's draw.
    expect(at(3)).toBe(5);
    expect(at(0)).toBeLessThanOrEqual(1);
    // A write gives the twin a buffer of its own; a keeps the shared one.
    const slot = twin.material.attachedBlocks.find((block): block is MaterialRecordReadBlock => block instanceof MaterialRecordReadBlock && block.value === 0.3)!;
    slot.value = 0.4;
    binds.mockClear();
    draw(0, 3, 3, 0);
    expect(at(3)).toBe(3);
  });

  it("keeps plain uniforms for a plan whose record would pass the safe block size", async () => {
    const doc = createDefaultMaterialDocument();
    const count = MATERIAL_RECORD_MAX_SLOTS + 1;
    for (let index = 0; index < count; index++) {
      doc.nodes.push({ id: `p${index}`, type: "param.float", position: { x: 0, y: 0 }, properties: { name: `P${index}`, value: [index / count] } });
      doc.nodes.push({ id: `sum${index}`, type: "math.add", position: { x: 0, y: 0 }, properties: {} });
      doc.edges.push({ id: `p${index}-sum`, sourceNodeId: `p${index}`, sourcePinId: "out", targetNodeId: `sum${index}`, targetPinId: "a" });
      if (index) doc.edges.push({ id: `sum${index - 1}-sum`, sourceNodeId: `sum${index - 1}`, sourcePinId: "out", targetNodeId: `sum${index}`, targetPinId: "b" });
    }
    doc.edges.push({ id: "sum-out", sourceNodeId: `sum${count - 1}`, sourcePinId: "out", targetNodeId: "output", targetPinId: "roughness" });
    const result = compileMaterialPlan(planFor(doc), { scene: host(), name: "wide" });
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    disposers.push(() => result.dispose());
    expect(result.material.attachedBlocks.some((block) => block instanceof MaterialRecordReadBlock)).toBe(false);
    expect(result.material.compiledShaders).not.toContain("HapticMaterial");
    expect(result.setParameter("P3", { kind: "float", value: 0.9 })).toBe(true);
    expect((result.material.getBlockByName(nodeBlockName(doc, "p3")) as InputBlock).isConstant).toBe(false);
  });

  it.each(["pbr", "unlit"] as const)("compiles live scene fog into %s surfaces", async (shadingModel) => {
    const scene = host();
    scene.setTransformMatrix(Matrix.Identity(), Matrix.Identity());
    scene.fogMode = Scene.FOGMODE_LINEAR;
    scene.fogStart = 2;
    scene.fogEnd = 10;
    const doc = createDefaultMaterialDocument();
    doc.shadingModel = shadingModel;
    const result = compileMaterialPlan(planFor(doc), { scene, name: "fogged" });
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    disposers.push(() => result.dispose());
    expect(await result.ready).toEqual([]);
    const mesh = MeshBuilder.CreateBox("fogged-box", {}, scene);
    mesh.material = result.material;
    await result.material.forceCompilationAsync(mesh);
    const subMesh = mesh.subMeshes![0]!;
    expect(result.material.isReadyForSubMesh(mesh, subMesh)).toBe(true);
    const effect = subMesh.effect!;
    expect(effect.defines).toMatch(/^#define FOG$/m);
    // The final compiled fragment shader must actually evaluate the fog factor.
    expect(result.material.compiledShaders).toMatch(/= sceneFogKeep\(/);
    const setFloat4 = vi.spyOn(effect, "setFloat4");
    result.material.bindForSubMesh(mesh.computeWorldMatrix(true), mesh, subMesh);
    expect(setFloat4).toHaveBeenCalledWith("sceneFogInfo", Scene.FOGMODE_LINEAR, 2, 10, scene.fogDensity);
    scene.fogMode = Scene.FOGMODE_EXP2;
    scene.fogDensity = 0.7;
    scene.resetCachedMaterial();
    result.material.bindForSubMesh(mesh.computeWorldMatrix(true), mesh, subMesh);
    expect(setFloat4).toHaveBeenCalledWith("sceneFogInfo", Scene.FOGMODE_EXP2, 2, 10, 0.7);
  });

  it.each(["pbr", "unlit"] as const)("leaves %s color linear for a Scene Linear display stage", async (shadingModel) => {
    const scene = host();
    scene.setTransformMatrix(Matrix.Identity(), Matrix.Identity());
    const doc = createDefaultMaterialDocument();
    doc.shadingModel = shadingModel;
    const result = compileMaterialPlan(planFor(doc), { scene, name: "encoded" });
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    disposers.push(() => result.dispose());
    expect(await result.ready).toEqual([]);
    const mesh = MeshBuilder.CreateBox("encoded-box", {}, scene);
    mesh.material = result.material;
    // Babylon's two display encodings: in-material image processing, or the
    // fragment output's gamma conversion.
    const displayEncodings = async () => {
      // A new frame: readiness is cached per render id.
      scene.incrementRenderId();
      await result.material.forceCompilationAsync(mesh);
      const subMesh = mesh.subMeshes![0]!;
      expect(result.material.isReadyForSubMesh(mesh, subMesh)).toBe(true);
      return subMesh.effect!.defines.match(/^#define (IMAGEPROCESSING|CONVERTTOGAMMA\d*)$/gm) ?? [];
    };
    expect(await displayEncodings()).toHaveLength(1);
    // Scene Linear: the Display Color stage encodes the frame exactly once.
    scene.imageProcessingConfiguration.applyByPostProcess = true;
    expect(await displayEncodings()).toEqual([]);
  });

  it.each(["particle", "text"] as const)("decodes %s display color only for a Scene Linear display stage", async (domain) => {
    const scene = host();
    scene.setTransformMatrix(Matrix.Identity(), Matrix.Identity());
    const result = compileMaterialPlan(planFor(createDefaultMaterialDocument("Display", domain)), { scene, name: "display" });
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    disposers.push(() => result.dispose());
    expect(await result.ready).toEqual([]);
    const mesh = MeshBuilder.CreatePlane("display-plane", {}, scene);
    mesh.material = result.material;
    const linearDecodes = async () => {
      let defines: string;
      if (domain === "particle") {
        const system = new ParticleSystem("display-particles", 1, scene);
        disposers.push(() => system.dispose());
        result.material.createEffectForParticles(system);
        defines = system.getCustomEffect()!.defines;
      } else {
        // A new frame: readiness is cached per render id.
        scene.incrementRenderId();
        await result.material.forceCompilationAsync(mesh);
        const subMesh = mesh.subMeshes![0]!;
        expect(result.material.isReadyForSubMesh(mesh, subMesh)).toBe(true);
        defines = subMesh.effect!.defines;
      }
      return defines.match(/^#define CONVERTTOLINEAR\d*$/gm) ?? [];
    };
    // Display Space shows Particle Color and glyph span colors unchanged.
    expect(await linearDecodes()).toEqual([]);
    // Scene Linear: decoded once so the Display Color stage encodes them once.
    scene.imageProcessingConfiguration.applyByPostProcess = true;
    expect(await linearDecodes()).toHaveLength(1);
  });

  it("encodes a Text graph's linear colour for display once, before the display-space glyph colour multiplies it", async () => {
    const scene = host();
    const doc = createDefaultMaterialDocument("Letters", "text");
    doc.nodes.push({ id: "pick", type: "const.color", position: { x: 0, y: 0 }, properties: { value: [0.5, 0.25, 0.75] } });
    doc.edges.push({ id: "pick-output", sourceNodeId: "pick", sourcePinId: "out", targetNodeId: "output", targetPinId: "color" });
    const result = compileMaterialPlan(planFor(doc), { scene, name: "letters" });
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    disposers.push(() => result.dispose());
    expect(await result.ready).toEqual([]);
    // The constant is the decoded pick; written as is, a picked mid grey showed at its linear value (128 as 55 of 255).
    const fill = result.material.getBlockByName(`${MATERIAL_BLOCK_PREFIX}_textFill`) as MultiplyBlock;
    const encode = fill.left.connectedPoint!.ownerBlock;
    expect(encode).toBeInstanceOf(ColorEncodingBlock);
    expect((encode as ColorEncodingBlock).to).toBe("display");
    expect(encode.inputs[0]!.connectedPoint!.ownerBlock.getClassName()).not.toBe("TextMaterialBlock");
    expect(fill.right.connectedPoint!.ownerBlock.getClassName()).toBe("TextMaterialBlock");
    const fragment = result.material.compiledShaders.split("// Fragment shader")[1]!;
    expect(fragment).toMatch(/vec4 \w+ = toGammaSpace\(/);
  });

  it("keeps screen overlays independent of world fog", async () => {
    const scene = host();
    scene.fogMode = Scene.FOGMODE_LINEAR;
    const doc = createDefaultMaterialDocument();
    doc.shadingModel = "unlit";
    const result = compileMaterialPlan(planFor(doc), { scene, name: "overlay", overlay: true });
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    disposers.push(() => result.dispose());
    expect(await result.ready).toEqual([]);
    expect(result.material.compiledShaders).not.toContain("CalcFogFactor(");
  });

  it("marks a Scene Layer surface whose draws may batch: the stock vertex stage and nothing bound that depends on the mesh", async () => {
    const scene = host();
    const compiled = async (name: string, edit: (doc: MaterialDocument) => void, overlay: boolean, domain: "surface" | "text" = "surface") => {
      const doc = createDefaultMaterialDocument(name, domain);
      if (domain === "surface") doc.shadingModel = "unlit";
      edit(doc);
      const result = compileMaterialPlan(planFor(doc), { scene, name, overlay });
      if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
      disposers.push(() => result.dispose());
      expect(await result.ready).toEqual([]);
      return result.material;
    };
    const overlay = await compiled("overlay", () => {}, true);
    expect(isDrawBatchMaterial(overlay)).toBe(true);
    // A batch's mesh takes each vertex's world matrix and tint from the vertex; every other draw binds them.
    const [vertex, fragment] = overlay.compiledShaders.split("// Fragment shader").map((stage) => stage.replace(/\s+/g, " "));
    expect(vertex).toMatch(/#ifdef HAPTIC_BATCH mat4 \w+ = mat4\(vec4\(batchWorld0\.x, batchWorld1\.x, batchWorld2\.x, 0\.0\)/);
    expect(fragment).toMatch(/#ifdef HAPTIC_BATCH vec4 (\w+) = v_batchTint; #else vec4 \1 = overlayVisualTint\w*; #endif/);
    expect(vertex).toContain("#ifdef HAPTIC_BATCH flat varying vec4 v_batchTint; #endif");
    // Last, the pixels a batch member's clip cuts away go, in every Material that may batch and in no other.
    const clip = "#ifdef HAPTIC_BATCH if (any(lessThan(gl_FragCoord.xy, v_batchClip.xy)) || any(greaterThanEqual(gl_FragCoord.xy, v_batchClip.zw))) { discard; } #endif }";
    const cuts = (material: NodeMaterial) => material.compiledShaders.replace(/\s+/g, " ").trimEnd().endsWith(clip);
    expect(cuts(overlay)).toBe(true);
    // The surface's colour is linear until the output encodes it, so the tint, a display colour, is decoded first.
    expect(fragment).toMatch(/vec4 (\w+) = overlayVisualTint\w*; #endif .*vec3 \w+ = toLinearSpace\(\1\.rgb\);/);
    // A world surface binds its own fog and takes no overlay style: it is not a batch's to draw.
    const world = await compiled("world", () => {}, false);
    expect(isDrawBatchMaterial(world)).toBe(false);
    expect(world.compiledShaders).not.toContain("batchClip");
    // A World Position Offset moves vertices off the mesh's own bounds, which order a batch's draws.
    const lifted = await compiled("lifted", (doc) => {
      doc.nodes.find((node) => node.type === "output.surface")!.properties = { "default:worldPositionOffset": [0, 1, 0] };
    }, true);
    expect(isDrawBatchMaterial(lifted)).toBe(false);
    // A Mirror's reflection is its own mesh's: a value bound per mesh that no batch carries.
    const mirrored = await compiled("mirrored", (doc) => {
      doc.nodes.push({ id: "reflection", type: "input.mirrorReflection", position: { x: 0, y: 0 }, properties: {} });
      doc.edges = [{ id: "reflection-output", sourceNodeId: "reflection", sourcePinId: "color", targetNodeId: "output", targetPinId: "baseColor" }];
    }, true);
    expect(isDrawBatchMaterial(mirrored)).toBe(false);
    // What a Material reads of the object it draws, the members of a batch may share.
    const placed = await compiled("placed", (doc) => {
      doc.nodes.push({ id: "place", type: "input.objectPosition", position: { x: 0, y: 0 }, properties: {} });
      doc.edges = [{ id: "place-output", sourceNodeId: "place", sourcePinId: "position", targetNodeId: "output", targetPinId: "baseColor" }];
    }, true);
    expect(isDrawBatchMaterial(placed)).toBe(true);
    // Whether a mesh stays inside its bounds is the vertex stage's alone: the mirror's and a world surface's do, an
    // offset one's does not.
    expect([overlay, mirrored, lifted].map(isBoundedMaterial)).toEqual([true, true, false]);
    expect(isBoundedMaterial(await compiled("world bounds", () => {}, false))).toBe(true);
    // A text's Material binds each glyph's own rectangles, colour and visibility, which a batch of glyphs carries with
    // their vertices: marked as a text's, in a Scene Layer or the world.
    for (const overlay of [true, false]) {
      const text = await compiled(`text ${overlay}`, () => {}, overlay, "text");
      expect({ bounded: isBoundedMaterial(text), batches: isDrawBatchMaterial(text), text: isDrawBatchTextMaterial(text) })
        .toEqual({ bounded: true, batches: true, text: true });
      expect(cuts(text)).toBe(true);
    }
    expect(isDrawBatchTextMaterial(overlay)).toBe(false);
    const glyphs = (await compiled("glyphs", () => {}, true, "text")).compiledShaders.split("// Fragment shader").map((stage) => stage.replace(/\s+/g, " "));
    for (const [kind, bound] of [["batchTextAtlasRect", /textAtlasRect\w*/], ["batchTextMaterialRect", /textMaterialRect\w*/],
      ["batchTextTint", /vec4\(textGlyphTint\w*, textGlyphOpacity\w*\)/]] as const) {
      expect(glyphs[0]).toContain(`#ifdef HAPTIC_BATCH attribute vec4 ${kind}; #endif`);
      expect(glyphs[1]).toMatch(new RegExp(`#ifdef HAPTIC_BATCH vec4 (\\w+) = v_${kind}; #else vec4 \\1 = ${bound.source}; #endif`));
    }
  });

  it("lets a batch of glyphs sample several atlas pages, unless the Text Material's own textures need the samplers", async () => {
    const scene = host();
    const compiled = async (textureSamples: number) => {
      const plan = planFor(createDefaultMaterialDocument("text", "text"));
      const result = compileMaterialPlan({ ...plan, cost: { ...plan.cost, textureSamples } }, { scene, name: "text", overlay: true });
      if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
      disposers.push(() => result.dispose());
      expect(await result.ready).toEqual([]);
      return { batches: isDrawBatchTextMaterial(result.material), mixes: mixesBatchTextures(result.material), fragment: result.material.compiledShaders.replace(/\s+/g, " ") };
    };
    const plain = await compiled(0), textured = await compiled(9);
    expect({ batches: plain.batches, mixes: plain.mixes }).toEqual({ batches: true, mixes: true });
    // Each page is read at the glyph's own UV as its own draw reads it, and the vertices' number picks one.
    const [, own, uv] = plain.fragment.match(/vec4 (\w+) = texture2D\(textGlyphAtlas, (\w+)\); #ifdef HAPTIC_BATCH/)!;
    for (const page of [1, 2, 3]) {
      const other = plain.fragment.match(new RegExp(`vec4 (\\w+) = texture2D\\(textGlyphAtlasBatch${page}, ${uv}\\);`))?.[1];
      expect(plain.fragment).toContain(`if (v_batchAlpha.w > ${page - 1}.5) { ${own} = ${other}; }`);
    }
    expect({ batches: textured.batches, mixes: textured.mixes }).toEqual({ batches: true, mixes: false });
    expect(textured.fragment).not.toContain("textGlyphAtlasBatch");
  });

  it("reports deferred Babylon build failures through readiness", async () => {
    const scene = host();
    const doc = createDefaultMaterialDocument();
    doc.nodes.push({ id: "normal", type: "shading.normalMap", position: { x: 0, y: 0 }, properties: {} });
    doc.edges.push({ id: "normal-output", sourceNodeId: "normal", sourcePinId: "normal", targetNodeId: "output", targetPinId: "normal" });
    // A plan whose Normal Map has no Packed input at all: Babylon refuses the block only when it builds.
    const plan = structuredClone(planFor(doc));
    delete plan.operations.find((operation) => operation.id === "normal")!.inputs.packed;
    const result = compileMaterialPlan(plan, { scene, name: "missing-packed-normal" });
    if (!result.ok) {
      expect(result.diagnostics.some((error) => error.code === "material.compile.buildFailed")).toBe(true);
      return;
    }
    disposers.push(result.dispose);
    const errors = await result.ready;
    expect(errors).toEqual(expect.arrayContaining([expect.objectContaining({ code: "material.compile.buildFailed" })]));
    expect(result.buildState).toBe("failed");
  });

  // The break: a page's first build waits for Babylon's shader code and finishes in a callback, so a block that threw
  // there left `ready` pending for good, and whatever waited for it (a loading Scene, a proof) with it.
  it("fails a deferred build whose block throws, rather than never becoming ready", async () => {
    const codeIsReady = vi.spyOn(HapticLightingBlock.prototype, "codeIsReady", "get").mockReturnValue(false);
    const build = vi.spyOn(HapticLightingBlock.prototype as unknown as { _buildBlock(): unknown }, "_buildBlock").mockImplementation(() => { throw new Error("the block broke"); });
    try {
      const result = compileMaterialPlan(planFor(createDefaultMaterialDocument()), { scene: host(), name: "throwing" });
      if (!result.ok) throw new Error("The build did not wait.");
      disposers.push(result.dispose);
      expect(result.buildState).toBe("pending");
      codeIsReady.mockRestore();
      const block = result.material.attachedBlocks.find((entry) => entry instanceof HapticLightingBlock)!;
      block.onCodeIsReadyObservable.notifyObservers(block);
      expect(await result.ready).toEqual([expect.objectContaining({ code: "material.compile.buildFailed", message: expect.stringContaining("the block broke") })]);
      expect(result.buildState).toBe("failed");
    } finally {
      codeIsReady.mockRestore();
      build.mockRestore();
    }
  });

  // Validation keeps these from an authored Material: each plan is broken after lowering, and compiles when it is not.
  describe("a plan the engine cannot build", () => {
    const tangled = (change: (plan: ReturnType<typeof planFor>) => void) => {
      const doc = createDefaultMaterialDocument();
      doc.nodes.push(
        { id: "clock", type: "input.time", position: { x: 0, y: 0 }, properties: {} },
        { id: "facing", type: "vector.normalize", position: { x: 0, y: 0 }, properties: { "pinType:value": "vec3" } },
        { id: "bend", type: "vector.cross", position: { x: 0, y: 0 }, properties: {} },
      );
      doc.edges.push(
        { id: "clock-facing", sourceNodeId: "clock", sourcePinId: "time", targetNodeId: "facing", targetPinId: "value" },
        { id: "facing-bend", sourceNodeId: "facing", sourcePinId: "out", targetNodeId: "bend", targetPinId: "a" },
        { id: "bend-output", sourceNodeId: "bend", sourcePinId: "out", targetNodeId: "output", targetPinId: "emissive" },
      );
      const plan = structuredClone(planFor(doc));
      change(plan);
      const result = compileMaterialPlan(plan, { scene: host(), name: "tangled" });
      if (!result.ok) return result.diagnostics.map(({ code, nodeId }) => [code, nodeId]);
      disposers.push(result.dispose);
      return [];
    };
    const operation = (plan: ReturnType<typeof planFor>, id: string) => plan.operations.find((entry) => entry.id === id)!;

    it("builds as lowered", () => expect(tangled(() => undefined)).toEqual([]));

    it("reports a node this engine has no block for", () => {
      expect(tangled((plan) => { operation(plan, "facing").nodeType = "vector.fromNewerEngine"; })).toEqual([["material.compile.unsupportedNode", "facing"]]);
    });

    it("reports a node whose block cannot be made", () => {
      // A post-process pass has no surface to look at.
      expect(tangled((plan) => { plan.domain = "postProcess"; operation(plan, "facing").nodeType = "input.viewDirection"; })).toEqual([["material.compile.blockFailed", "facing"]]);
    });

    it("reports a value its node cannot take", () => {
      const connect = NodeMaterialConnectionPoint.prototype.connectTo;
      const spy = vi.spyOn(NodeMaterialConnectionPoint.prototype, "connectTo").mockImplementation(function (this: NodeMaterialConnectionPoint, point, ignore) {
        if (point.ownerBlock.getClassName() === "CrossBlock" && point.name === "left") throw new Error("Cannot connect these two connectors");
        return connect.call(this, point, ignore);
      });
      try {
        expect(tangled(() => undefined)).toEqual([["material.compile.connectionFailed", "bend"]]);
      } finally {
        spy.mockRestore();
      }
    });

    it("reports a shared vertex setup that cannot be made", () => {
      const bones = vi.spyOn(BonesBlock.prototype, "matricesIndicesExtra", "get").mockImplementation(() => { throw new Error("no bones"); });
      try {
        expect(tangled(() => undefined)).toEqual([["material.compile.plumbingFailed", undefined]]);
      } finally {
        bones.mockRestore();
      }
    });
  });

  it("builds a Normal Map's frame around a unit normal, whatever the mesh's scale", () => {
    // Without tangents Babylon's block keeps the normal it is given as its frame's third axis: one whose length
    // followed the mesh's scale made the map weaker or stronger with it.
    const adapter = blockAdapterFor("shading.normalMap")!;
    const transform = new TransformBlock("worldNormal");
    const built = adapter({ name: "bump", plumbing: { worldNormal4: transform.output }, operation: { inputs: {}, properties: {} } } as never);
    const perturb = built.blocks.find((block) => block.getClassName() === "SurfacePerturbNormalBlock")!;
    const normal = perturb.getInputByName("worldNormal")!.connectedPoint!.ownerBlock;
    expect(normal.getClassName()).toBe("NormalizeBlock");
    expect(normal.getInputByName("input")!.connectedPoint).toBe(transform.output);
    expect(built.blocks).toContain(normal);
    // glTF's red points toward +U: Babylon's frame points it the other way in a left-handed scene unless told so.
    expect(perturb).toMatchObject({ invertX: true, invertY: false });
  });

  it("scales a Normal Map's bend by Strength, where Babylon's own divides the normal by it", async () => {
    const doc = createDefaultMaterialDocument();
    doc.nodes.push({ id: "bump", type: "shading.normalMap", position: { x: 0, y: 0 }, properties: { "default:strength": [0] } });
    doc.edges.push({ id: "bump-output", sourceNodeId: "bump", sourcePinId: "normal", targetNodeId: "output", targetPinId: "normal" });
    const result = compileMaterialPlan(planFor(doc), { scene: host(), name: "strength" });
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    disposers.push(result.dispose);
    expect(await result.ready).toEqual([]);
    const perturb = result.material.attachedBlocks.find((block) => block.getClassName() === "SurfacePerturbNormalBlock")!;
    // Dividing by a Strength of 0 left no normal at all, and the surface black.
    expect((perturb.getInputByName("strength")!.connectedPoint!.ownerBlock as InputBlock).value).toBe(1);
    expect(perturb.getInputByName("normalMapColor")!.connectedPoint!.ownerBlock).toBeInstanceOf(NormalMapStrengthBlock);
  });
  it.each(["pbr", "unlit"] as const)(
    "keeps authored emissive color on the %s fragment path without creating lights",
    (shadingModel) => {
      const scene = host();
      const doc = createDefaultMaterialDocument();
      doc.shadingModel = shadingModel;
      doc.nodes.find((node) => node.id === "output")!.properties[
        "default:emissive"
      ] = [4, 0.25, 0];
      const result = compileMaterialPlan(planFor(doc), {
        scene,
        name: "emission",
      });
      expect(result.ok).toBe(true);
      if (!result.ok)
        throw new Error(result.diagnostics.map((d) => d.message).join(", "));
      disposers.push(result.dispose);
      const fragment = result.material.attachedBlocks.find(
        (block) => block instanceof FragmentOutputBlock,
      )!;
      const visited = new Set<import("@babylonjs/core").NodeMaterialBlock>();
      const visit = (block: import("@babylonjs/core").NodeMaterialBlock) => {
        if (visited.has(block)) return;
        visited.add(block);
        for (const input of block.inputs) {
          if (input.connectedPoint) visit(input.connectedPoint.ownerBlock);
        }
      };
      visit(fragment);
      const colors = [...visited]
        .filter((block) => block.getClassName() === "InputBlock" || block.getClassName() === "MaterialRecordReadBlock")
        .map((block) => (block as { value?: unknown }).value);
      expect(colors).toContainEqual(
        expect.objectContaining({ r: 4, g: 0.25, b: 0 }),
      );
      expect(scene.lights).toHaveLength(0);
    },
  );

  it("keeps an emissive texture mask connected through the fragment shader", () => {
    const scene = host();
    const doc = createDefaultMaterialDocument();
    doc.nodes.push({
      id: "mask",
      type: "texture.sample",
      position: { x: 0, y: 0 },
      properties: { textureGuid: "mask" },
    });
    doc.edges.push({
      id: "mask-emission",
      sourceNodeId: "mask",
      sourcePinId: "rgb",
      targetNodeId: "output",
      targetPinId: "emissive",
    });
    const texture = new Texture(null, scene);
    disposers.push(() => texture.dispose());
    const result = compileMaterialPlan(planFor(doc), {
      scene,
      name: "masked-emission",
      resolveTexture: () => texture,
    });
    expect(result.ok).toBe(true);
    if (!result.ok)
      throw new Error(result.diagnostics.map((d) => d.message).join(", "));
    disposers.push(result.dispose);
    const sample = result.material.attachedBlocks.find(
      (block) => block instanceof TextureBlock,
    ) as TextureBlock;
    expect(sample.texture).toBe(texture);
    expect(sample.rgb.hasEndpoints).toBe(true);
    expect(sample.uv.isConnected).toBe(true);
  });

  it("applies opaque blendMode as MATERIAL_OPAQUE after build, including unlit", () => {
    const scene = host();
    const pbr = compileMaterialPlan(planFor(createDefaultMaterialDocument()), {
      scene,
      name: "opaque-pbr",
    });
    expect(pbr.ok).toBe(true);
    if (!pbr.ok) return;
    disposers.push(() => pbr.material.dispose());
    expect(pbr.material.transparencyMode).toBe(Material.MATERIAL_OPAQUE);

    const unlitDoc = createDefaultMaterialDocument();
    unlitDoc.shadingModel = "unlit";
    const unlit = compileMaterialPlan(planFor(unlitDoc), {
      scene,
      name: "opaque-unlit",
    });
    expect(unlit.ok).toBe(true);
    if (!unlit.ok) return;
    disposers.push(() => unlit.material.dispose());
    expect(unlit.material.transparencyMode).toBe(Material.MATERIAL_OPAQUE);
  });

  it("applies masked and translucent blendMode plus two-sided culling", () => {
    const scene = host();
    const maskedDoc = createDefaultMaterialDocument();
    maskedDoc.blendMode = "masked";
    maskedDoc.alphaCutoff = 0.4;
    const masked = compileMaterialPlan(planFor(maskedDoc), {
      scene,
      name: "masked",
    });
    expect(masked.ok).toBe(true);
    if (!masked.ok) return;
    disposers.push(() => masked.material.dispose());
    expect(masked.material.transparencyMode).toBe(Material.MATERIAL_ALPHATEST);
    expect(
      masked.material.getInputBlockByPredicate((block) => block.name.endsWith("_alphaCutoff"))?.value,
    ).toBeCloseTo(0.4);

    const glassDoc = createDefaultMaterialDocument();
    glassDoc.blendMode = "translucent";
    glassDoc.twoSided = true;
    const glass = compileMaterialPlan(planFor(glassDoc), {
      scene,
      name: "glass",
    });
    expect(glass.ok).toBe(true);
    if (!glass.ok) return;
    disposers.push(() => glass.material.dispose());
    expect(glass.material.transparencyMode).toBe(Material.MATERIAL_ALPHABLEND);
    expect(glass.material.needDepthPrePass).toBe(true);
    expect(glass.material.backFaceCulling).toBe(false);
  });

  describe("particle program sharing", () => {
    /** A particle Material whose colour is the particle's times `scale`, a literal in its code. */
    const particle = async (scene: Scene, scale: number) => {
      const doc = createDefaultMaterialDocument("Sparks", "particle");
      doc.nodes.push({ id: "scale", type: "math.multiply", position: { x: 200, y: 0 }, properties: { [materialPinDefaultPropertyKey("b")]: [scale] } });
      doc.edges = [
        { id: "e-color-scale", sourceNodeId: "particleColor", sourcePinId: "color", targetNodeId: "scale", targetPinId: "a" },
        { id: "e-scale-output", sourceNodeId: "scale", sourcePinId: "out", targetNodeId: "output", targetPinId: "color" },
      ];
      const result = compileMaterialPlan(planFor(doc), { scene, name: "sparks" });
      if (!result.ok) throw new Error(result.diagnostics.map((row) => row.message).join(", "));
      disposers.push(result.dispose);
      expect(await result.ready).toEqual([]);
      return result.material;
    };

    afterEach(() => vi.mocked(fnv1a).mockReset());

    it("shares one program between particle Materials with the same code, never one whose digest only matches", async () => {
      const scene = host();
      const first = await particle(scene, 2);
      expect((await particle(scene, 2)).buildId).toBe(first.buildId);
      // Every program's digest the same: other code under it is not the same program.
      vi.mocked(fnv1a).mockReturnValue("00000000");
      const other = await particle(scene, 3);
      expect(other.compiledShaders).not.toBe(first.compiledShaders);
      expect(other.buildId).not.toBe(first.buildId);
      expect((await particle(scene, 3)).buildId).toBe(other.buildId);
    });

    it("remembers only the most recently used particle programs", async () => {
      const scene = host();
      const first = await particle(scene, 2);
      const second = await particle(scene, 4);
      for (let index = 0; index < NAMED_PROGRAM_CACHE_SIZE - 2; index++) await particle(scene, 10 + index);
      // Adopting the first program makes the second the least recently used: the next new program pushes it out.
      expect((await particle(scene, 2)).buildId).toBe(first.buildId);
      await particle(scene, 9);
      expect((await particle(scene, 2)).buildId).toBe(first.buildId);
      expect((await particle(scene, 4)).buildId).not.toBe(second.buildId);
    });
  });

  it("compiles a particle-domain graph in Particle mode for createEffectForParticles", () => {
    const scene = host();
    const result = compileMaterialPlan(
      planFor(createDefaultMaterialDocument("Sparks", "particle")),
      { scene, name: "particle" },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) {
      throw new Error(result.diagnostics.map((row) => row.message).join(", "));
    }
    disposers.push(result.dispose);
    expect(result.material.mode).toBe(2);
    expect(
      result.material.attachedBlocks.some(
        (block) => block instanceof HapticLightingBlock,
      ),
    ).toBe(false);
    expect(
      result.material.attachedBlocks.some((block) => {
        const input = block as { isAttribute?: boolean; name?: string };
        return (
          input.isAttribute === true ||
          block.name.toLowerCase().includes("color")
        );
      }),
    ).toBe(true);
  });

  it("samples particle textures at particle_uv and keeps transparent texels neutral under Multiply", () => {
    const scene = host();
    const doc = createDefaultMaterialDocument("Sparks", "particle");
    doc.nodes.push({
      id: "tex",
      type: "texture.sample",
      position: { x: 0, y: 80 },
      properties: { textureGuid: "sparks" },
    });
    doc.edges = [
      {
        id: "e-tex-output",
        sourceNodeId: "tex",
        sourcePinId: "rgba",
        targetNodeId: "output",
        targetPinId: "color",
      },
    ];
    const texture = new Texture(null, scene);
    disposers.push(() => texture.dispose());
    const result = compileMaterialPlan(planFor(doc), {
      scene,
      name: "particleSample",
      resolveTexture: () => texture,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) {
      throw new Error(result.diagnostics.map((row) => row.message).join(", "));
    }
    disposers.push(result.dispose);
    const sample = result.material.attachedBlocks.find(
      (block) => block instanceof TextureBlock,
    ) as TextureBlock;
    const uv = sample.uv.connectedPoint?.ownerBlock as InputBlock | undefined;
    expect(uv?.isAttribute).toBe(true);
    expect(uv?.name).toBe("particle_uv");
    // Emitters own blend; the Multiply effect maps a transparent texel to white.
    const fragment = result.material.attachedBlocks.find(
      (block) => block instanceof FragmentOutputBlock,
    ) as FragmentOutputBlock;
    const blend = fragment.rgba.connectedPoint?.ownerBlock;
    expect(blend).toBeInstanceOf(ParticleBlendMultiplyBlock);
    // The linear sample is encoded for display once, before the blend that works on display colours.
    const encode = (blend as ParticleBlendMultiplyBlock).color.connectedPoint?.ownerBlock;
    expect(encode).toBeInstanceOf(ColorEncodingBlock);
    expect((encode as ColorEncodingBlock).to).toBe("display");
    expect((encode as ColorEncodingBlock).input.connectedPoint).toBe(sample.rgba);
    expect((blend as ParticleBlendMultiplyBlock).alphaTexture.isConnected).toBe(true);
  });

  it.each([false, true])("keeps a particle graph linear, Particle Color decoded where it enters, encoded once at the output (preview %s)", async (particlePreview) => {
    // Particle Color is a display colour and the rest of a graph is linear: written as they were, a picked mid grey
    // Color showed at its linear value (128 as 55 of 255) while the emitter's colour showed as set.
    const scene = host();
    const doc = createDefaultMaterialDocument("Sparks", "particle");
    const particle = doc.nodes.find((node) => node.type === "input.particleColor")!.id;
    doc.nodes.push(
      { id: "pick", type: "const.color", position: { x: 0, y: 0 }, properties: { value: [0.5, 0.5, 0.5] } },
      { id: "tint", type: "math.multiply", position: { x: 0, y: 0 }, properties: {} },
    );
    doc.edges = [
      { id: "pick-tint", sourceNodeId: "pick", sourcePinId: "out", targetNodeId: "tint", targetPinId: "a" },
      { id: "particle-tint", sourceNodeId: particle, sourcePinId: "color", targetNodeId: "tint", targetPinId: "b" },
      { id: "tint-output", sourceNodeId: "tint", sourcePinId: "out", targetNodeId: "output", targetPinId: "color" },
    ];
    const result = compileMaterialPlan(planFor(doc), { scene, name: "sparks", particlePreview });
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    disposers.push(result.dispose);
    expect(await result.ready).toEqual([]);
    const encodings = result.material.attachedBlocks.filter((block): block is ColorEncodingBlock => block instanceof ColorEncodingBlock);
    const decode = encodings.find((block) => block.to === "linear")!;
    const encode = encodings.find((block) => block.to === "display")!;
    expect(encodings).toHaveLength(2);
    // Decoded from the emitter's colour (the preview's white constant), encoded from the graph's result.
    const decoded = decode.input.connectedPoint!.ownerBlock as InputBlock;
    expect(decoded.isAttribute ? decoded.name : "constant").toBe(particlePreview ? "constant" : "particle_color");
    expect(encode.input.connectedPoint!.ownerBlock.name).toBe(nodeBlockName(doc, "tint"));
    const fragment = result.material.attachedBlocks.find((block): block is FragmentOutputBlock => block instanceof FragmentOutputBlock)!;
    const fed = fragment.rgba.connectedPoint!.ownerBlock;
    expect(particlePreview ? fed : (fed as ParticleBlendMultiplyBlock).color.connectedPoint!.ownerBlock).toBe(encode);
  });

  it("connects the graph so the output block is actually fed", () => {
    const scene = host();
    const result = compileMaterialPlan(planFor(multiplyMaterial()), {
      scene,
      name: "test",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    disposers.push(() => result.material.dispose());
    const multiply = result.material.attachedBlocks.find(
      (block) => block.getClassName() === "MultiplyBlock",
    );
    expect(multiply?.inputs.every((input) => input.isConnected)).toBe(true);
    expect(multiply?.outputs[0]?.isConnected).toBe(true);
  });

  it("shares one GPU program between Materials of one graph shape, whatever their names, node ids and parameter values", async () => {
    const scene = host();
    const variant = (roughness: number, name: string, ids = "") => {
      const doc = renamedNodes(createDefaultMaterialDocument(), ids);
      doc.nodes.push({ id: `${ids}rough`, type: "param.float", position: { x: 0, y: 0 }, properties: { name: "Roughness", value: [roughness] } });
      doc.edges.push({ id: "rough-out", sourceNodeId: `${ids}rough`, sourcePinId: "out", targetNodeId: `${ids}output`, targetPinId: "roughness" });
      const result = compileMaterialPlan(planFor(doc), { scene, name });
      if (!result.ok) throw new Error("compile failed");
      disposers.push(() => result.dispose());
      return result;
    };
    // Another Material asset (another name), imported with other node ids.
    const [parent, instance] = [variant(0.2, "material:parent"), variant(0.9, "material:imported", "glb-3_")];
    const other = compileMaterialPlan(planFor(multiplyMaterial()), { scene, name: "material:parent" });
    if (!other.ok) throw new Error("compile failed");
    disposers.push(() => other.dispose());
    // Blocks may load shader code asynchronously; builds settle through `ready`.
    await Promise.all([parent.ready, instance.ready, other.ready]);

    expect(instance.material.buildId).toBe(parent.material.buildId);
    expect(other.material.buildId).not.toBe(parent.material.buildId);
    const meshes = [parent, instance].map((compiled, index) => {
      const mesh = MeshBuilder.CreateBox(`variant-${index}`, {}, scene);
      mesh.material = compiled.material;
      return mesh;
    });
    await parent.material.forceCompilationAsync(meshes[0]!);
    await instance.material.forceCompilationAsync(meshes[1]!);
    expect(meshes[1]!.subMeshes[0]!.effect).toBe(meshes[0]!.subMeshes[0]!.effect);
    expect(instance.getParameter("Roughness")).toEqual({ kind: "float", value: 0.9 });
    expect(parent.getParameter("Roughness")).toEqual({ kind: "float", value: 0.2 });
  });

  it.each([
    ["Surface", () => createDefaultMaterialDocument(), false],
    ["Scene Layer surface", () => createDefaultMaterialDocument(), true],
    ["Decal", () => setMaterialDomain(createDefaultMaterialDocument(), "decal"), false],
    ["Text", () => setMaterialDomain(createDefaultMaterialDocument(), "text"), true],
  ] as const)("names no block after its Material, so a %s Material's twin elsewhere shares its program", async (kind, make, overlay) => {
    const scene = host();
    const [first, second] = [["material:first", ""], ["material:second", "other-"]].map(([name, ids]) => {
      const result = compileMaterialPlan(planFor(renamedNodes(make(), ids!)), { scene, name: name!, overlay });
      if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
      disposers.push(() => result.dispose());
      return result;
    });
    await Promise.all([first!.ready, second!.ready]);
    expect(second!.material.compiledShaders).toBe(first!.material.compiledShaders);
    expect(second!.material.buildId).toBe(first!.material.buildId);
    expect(materialProgramCensus(scene.getEngine())).toMatchObject({ builds: 2, programs: 1, adopted: 1 });
    if (kind !== "Surface") return;
    // Its auxiliary passes' programs too.
    const [mine, twins] = [first!, second!].map((compiled) => acquireAuthoredMaterialVariant(compiled.material, "outlineMask")!);
    await Promise.all([mine!.compiled.ready, twins!.compiled.ready]);
    expect(twins!.compiled.material.buildId).toBe(mine!.compiled.material.buildId);
  });

  it("forgets a shared program once every material on it is disposed", async () => {
    const scene = host();
    const compile = () => {
      const result = compileMaterialPlan(planFor(multiplyMaterial()), { scene, name: "material:released" });
      if (!result.ok) throw new Error("compile failed");
      disposers.push(() => result.dispose());
      return result;
    };
    const [first, sharer] = [compile(), compile()];
    await Promise.all([first.ready, sharer.ready]);
    first.dispose();
    const whileShared = compile();
    await whileShared.ready;
    expect(whileShared.material.buildId).toBe(first.material.buildId);
    sharer.dispose();
    whileShared.dispose();
    const afterRelease = compile();
    await afterRelease.ready;
    expect(afterRelease.material.buildId).not.toBe(first.material.buildId);
  });

  it("counts an Engine's Material builds against the programs they share, the builds that adopted one and the rebuilds that compiled theirs again", async () => {
    const scene = host();
    const engine = scene.getEngine();
    const compile = (doc: MaterialDocument, name: string) => {
      const result = compileMaterialPlan(planFor(doc), { scene, name });
      if (!result.ok) throw new Error("compile failed");
      disposers.push(() => result.dispose());
      return result;
    };
    const [first, sharer, other] = [compile(multiplyMaterial(), "material:census"), compile(multiplyMaterial(), "material:census"), compile(createDefaultMaterialDocument(), "material:other")];
    await Promise.all([first.ready, sharer.ready, other.ready]);
    expect(materialProgramCensus(engine)).toEqual({ builds: 3, programs: 2, adopted: 1, sameShaderRebuilds: 0 });
    sharer.dispose();
    other.dispose();
    expect(materialProgramCensus(engine)).toMatchObject({ builds: 1, programs: 1, adopted: 1 });

    // A texture that arrives rebuilds the Material; nothing in its shader text changed, so it keeps its program.
    const texture = new Texture(null, scene, true, false);
    disposers.push(() => texture.dispose());
    let loaded = false;
    vi.spyOn(texture, "isReady").mockImplementation(() => loaded);
    const imported = compileMaterialPlan(planFor(createImportedMaterialDocument({ textureGuid: "albedo" })), { scene, name: "imported", resolveTexture: () => texture });
    if (!imported.ok) throw new Error("compile failed");
    disposers.push(() => imported.dispose());
    await imported.ready;
    const builtAs = imported.material.buildId;
    const builds = vi.fn();
    imported.material.onBuildObservable.add(builds);
    loaded = true;
    texture.onLoadObservable.notifyObservers(texture);
    await vi.waitFor(() => expect(builds).toHaveBeenCalled());
    expect(imported.material.buildId).toBe(builtAs);
    expect(materialProgramCensus(engine)).toMatchObject({ builds: 2, programs: 2, sameShaderRebuilds: 1 });
  });

  it.each(["surface", "postProcess"] as const)("builds a %s Material whole each time another of its textures arrives, under the program it had", async (domain) => {
    const scene = host();
    const doc = createDefaultMaterialDocument("Textured", domain);
    const [colour, result] = domain === "surface" ? ["rgb", "baseColor"] as const : ["rgba", "color"] as const;
    const position = { x: 0, y: 0 }, guids = ["first", "second", "third"];
    for (const guid of guids) doc.nodes.push({ id: guid, type: "texture.sample", position, properties: { textureGuid: guid } });
    doc.nodes.push({ id: "two", type: "math.multiply", position, properties: {} }, { id: "all", type: "math.multiply", position, properties: {} });
    doc.edges = [["first", colour, "two", "a"], ["second", colour, "two", "b"], ["two", "out", "all", "a"], ["third", colour, "all", "b"], ["all", "out", "output", result]]
      .map(([sourceNodeId, sourcePinId, targetNodeId, targetPinId], index) => ({ id: `e${index}`, sourceNodeId: sourceNodeId!, sourcePinId: sourcePinId!, targetNodeId: targetNodeId!, targetPinId: targetPinId! }));
    const loaded = new Set<string>();
    const textures = new Map(guids.map((guid) => {
      const texture = new Texture(null, scene, true, false);
      disposers.push(() => texture.dispose());
      vi.spyOn(texture, "isReady").mockImplementation(() => loaded.has(guid));
      return [guid, texture];
    }));
    const failures = vi.fn();
    const compiled = compileMaterialPlan(planFor(doc), { scene, name: "textured", resolveTexture: (guid) => textures.get(guid) ?? null, onTextureError: failures });
    if (!compiled.ok) throw new Error("compile failed");
    disposers.push(() => compiled.dispose());
    await compiled.ready;
    const { material } = compiled, program = [material.buildId, material.compiledShaders], builds = vi.fn();
    material.onBuildObservable.add(builds);
    for (const [index, guid] of guids.entries()) {
      loaded.add(guid);
      textures.get(guid)!.onLoadObservable.notifyObservers(textures.get(guid)!);
      // What is kept per build (shadow shapes, reflections) stays the same Material's while the build waits for its code.
      expect(material.buildId).toBe(program[0]);
      await vi.waitFor(() => expect(builds.mock.calls.length + failures.mock.calls.length).toBe(index + 1));
      expect(failures).not.toHaveBeenCalled();
      expect([material.buildId, material.compiledShaders]).toEqual(program);
    }
  });

  it("carries a constant value onto its input block", () => {
    const scene = host();
    const doc = createDefaultMaterialDocument();
    doc.nodes[0]!.properties = { value: [0.25, 0.5, 0.75, 1] };
    const result = compileMaterialPlan(planFor(doc), { scene, name: "test" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    disposers.push(() => result.material.dispose());
    const constants = result.material.attachedBlocks.filter(
      (block) => block.getClassName() === "InputBlock" || block.getClassName() === "MaterialRecordReadBlock",
    );
    const authored = constants.find((block) => {
      const value = (block as unknown as { value?: { r?: number } }).value;
      return typeof value?.r === "number" && Math.abs(value.r - 0.25) < 1e-6;
    });
    expect(authored).toBeDefined();
  });

  it("builds a post-process material in post-process mode", () => {
    const scene = host();
    const doc = createDefaultMaterialDocument("Blur", "postProcess");
    const result = compileMaterialPlan(planFor(doc), { scene, name: "blur" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    disposers.push(() => result.material.dispose());
    // NodeMaterialModes.PostProcess
    expect(result.material.mode).toBe(1);
    expect(
      result.material.attachedBlocks.some(
        (block) => block.getClassName() === "CurrentScreenBlock",
      ),
    ).toBe(true);
  });

  it("gates compiled material disposal on the owned shader prewarm pass release", async () => {
    const scene = host();
    // The custom-shader prewarm check is skipped on NullEngine; model the real
    // engine class so the pass is created while keeping NullEngine ownership.
    vi.spyOn(scene.getEngine(), "getClassName").mockReturnValue("WebGL2Engine");
    const doc = createDefaultMaterialDocument("Glow", "postProcess");
    doc.nodes.push({
      id: "glsl",
      type: "custom.glsl",
      position: { x: 0, y: 0 },
      properties: {
        inputs: [{ id: "a", name: "A", type: "vec4" }],
        outputs: [{ id: "out", name: "Result", type: "vec4" }],
        body: "return A;",
      },
    });
    doc.edges = doc.edges.map((edge) =>
      edge.id === "e-scene-output"
        ? { ...edge, sourceNodeId: "glsl", sourcePinId: "out" }
        : edge,
    );
    doc.edges.push({
      id: "e-color-glsl",
      sourceNodeId: "sceneColor",
      sourcePinId: "color",
      targetNodeId: "glsl",
      targetPinId: "a",
    });
    // A ready-on-NullEngine effect retires the probe inside the build tick, so
    // capture the pass as it is handed to the material and hold its release.
    let pass: OwnedPostProcess | undefined;
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const createEffect = NodeMaterial.prototype.createEffectForPostProcess;
    vi.spyOn(NodeMaterial.prototype, "createEffectForPostProcess").mockImplementation(function (this: NodeMaterial, probe) {
      pass = probe as OwnedPostProcess;
      vi.spyOn(pass, "isReleased", "get").mockReturnValue(false);
      vi.spyOn(pass, "whenReleased").mockReturnValue(held);
      return createEffect.call(this, probe);
    });
    const plan = planFor(doc);
    const result = compileMaterialPlan(plan, { scene, name: "glow" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // The pass is created inside the build observer, which may settle after
    // compileMaterialPlan returns; awaiting ready guarantees it ran.
    await result.ready;
    expect(pass).toBeInstanceOf(OwnedPostProcess);
    result.dispose();
    expect(isDisposedNodeMaterial(result.material, scene)).toBe(false);
    release();
    await result.whenReleased();
    expect(isDisposedNodeMaterial(result.material, scene)).toBe(true);
  });

  it("samples linearized scene depth instead of fragment coordinates", () => {
    const scene = host();
    const doc = createDefaultMaterialDocument("Depth", "postProcess");
    doc.nodes.push({
      id: "depth",
      type: "input.sceneDepth",
      position: { x: 0, y: 0 },
      properties: {},
    });
    doc.edges.push({
      id: "e-uv-depth",
      sourceNodeId: "screenUv",
      sourcePinId: "uv",
      targetNodeId: "depth",
      targetPinId: "uv",
    });
    doc.nodes.push({
      id: "mul",
      type: "math.multiply",
      position: { x: 0, y: 0 },
      properties: {},
    });
    doc.edges = doc.edges.map((edge) =>
      edge.id === "e-scene-output"
        ? { ...edge, sourceNodeId: "mul", sourcePinId: "out" }
        : edge,
    );
    doc.edges.push(
      {
        id: "e-color-mul",
        sourceNodeId: "sceneColor",
        sourcePinId: "color",
        targetNodeId: "mul",
        targetPinId: "a",
      },
      {
        id: "e-depth-mul",
        sourceNodeId: "depth",
        sourcePinId: "depth",
        targetNodeId: "mul",
        targetPinId: "b",
      },
    );
    const result = compileMaterialPlan(planFor(doc), { scene, name: "depth" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    disposers.push(() => result.material.dispose());
    expect(
      result.material.attachedBlocks.some(
        (block) => block.getClassName() === "SceneDepthBlock",
      ),
    ).toBe(true);
    expect(
      result.material.attachedBlocks.some(
        (block) => block.getClassName() === "FragCoordBlock",
      ),
    ).toBe(false);
  });

  it("samples scene normals from a pre-pass texture", () => {
    const scene = host();
    const doc = createDefaultMaterialDocument("Normals", "postProcess");
    doc.nodes.push(
      {
        id: "normal",
        type: "input.sceneNormal",
        position: { x: 0, y: 0 },
        properties: {},
      },
      {
        id: "len",
        type: "vector.length",
        position: { x: 0, y: 0 },
        properties: {},
      },
      {
        id: "mul",
        type: "math.multiply",
        position: { x: 0, y: 0 },
        properties: {},
      },
    );
    doc.edges.push({
      id: "e-uv-normal",
      sourceNodeId: "screenUv",
      sourcePinId: "uv",
      targetNodeId: "normal",
      targetPinId: "uv",
    });
    doc.edges = doc.edges.map((edge) =>
      edge.id === "e-scene-output"
        ? { ...edge, sourceNodeId: "mul", sourcePinId: "out" }
        : edge,
    );
    doc.edges.push(
      {
        id: "e-color-mul",
        sourceNodeId: "sceneColor",
        sourcePinId: "color",
        targetNodeId: "mul",
        targetPinId: "a",
      },
      {
        id: "e-normal-len",
        sourceNodeId: "normal",
        sourcePinId: "normal",
        targetNodeId: "len",
        targetPinId: "value",
      },
      {
        id: "e-len-mul",
        sourceNodeId: "len",
        sourcePinId: "out",
        targetNodeId: "mul",
        targetPinId: "b",
      },
    );
    const result = compileMaterialPlan(planFor(doc), { scene, name: "normals" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    disposers.push(() => result.material.dispose());
    expect(
      result.material.attachedBlocks.some(
        (block) => block.getClassName() === "PrePassTextureBlock",
      ),
    ).toBe(true);
  });

  it("emits a vertex output so a surface material can build", () => {
    const scene = host();
    const result = compileMaterialPlan(planFor(createDefaultMaterialDocument()), {
      scene,
      name: "test",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    disposers.push(() => result.material.dispose());
    expect(
      result.material.attachedBlocks.some(
        (block) => block.getClassName() === "VertexOutputBlock",
      ),
    ).toBe(true);
  });

  it("lights the pbr shading model with the light block", () => {
    const scene = host();
    const result = compileMaterialPlan(planFor(createDefaultMaterialDocument()), {
      scene,
      name: "test",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    disposers.push(() => result.material.dispose());
    expect(
      result.material.attachedBlocks.some(
        (block) => block instanceof HapticLightingBlock,
      ),
    ).toBe(true);
  });

  it("skips the light block for an unlit material", () => {
    const scene = host();
    const doc = createDefaultMaterialDocument();
    doc.shadingModel = "unlit";
    const result = compileMaterialPlan(planFor(doc), { scene, name: "test" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    disposers.push(() => result.material.dispose());
    expect(
      result.material.attachedBlocks.some(
        (block) => block instanceof HapticLightingBlock,
      ),
    ).toBe(false);
  });

  it("draws a Material's meshes with one program however they are scaled, and gives the nodes that read the normal's length a unit normal", async () => {
    const scene = host();
    const doc = createDefaultMaterialDocument();
    doc.nodes.push({ id: "rim", type: "shading.fresnel", position: { x: 0, y: 0 }, properties: {} });
    doc.nodes.push({ id: "facing", type: "input.worldNormal", position: { x: 0, y: 0 }, properties: {} });
    doc.nodes.push({ id: "view", type: "input.viewDirection", position: { x: 0, y: 0 }, properties: {} });
    doc.edges.push({ id: "rim-out", sourceNodeId: "rim", sourcePinId: "out", targetNodeId: "output", targetPinId: "metallic" });
    doc.edges.push({ id: "facing-out", sourceNodeId: "facing", sourcePinId: "normal", targetNodeId: "output", targetPinId: "normal" });
    doc.edges = doc.edges.filter((edge) => edge.targetPinId !== "baseColor");
    doc.edges.push({ id: "view-out", sourceNodeId: "view", sourcePinId: "direction", targetNodeId: "output", targetPinId: "baseColor" });
    const result = compileMaterialPlan(planFor(doc), { scene, name: "scaled" });
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    disposers.push(() => result.material.dispose());
    expect(await result.ready).toEqual([]);
    const meshes = [[1, 1, 1], [2, 2, 2], [3, 0.5, 1]].map((scale, index) => {
      const mesh = MeshBuilder.CreateBox(`box${index}`, {}, scene);
      mesh.scaling.set(scale[0]!, scale[1]!, scale[2]!);
      mesh.computeWorldMatrix(true);
      mesh.material = result.material;
      return mesh;
    });
    await vi.waitFor(() => { for (const mesh of meshes) expect(result.material.isReadyForSubMesh(mesh, mesh.subMeshes[0]!)).toBe(true); });
    // A scaling define that followed the mesh compiled the Material once for evenly scaled meshes and once for the rest.
    expect(new Set(meshes.map((mesh) => mesh.subMeshes[0]!.effect)).size).toBe(1);
    const [vertex, fragment] = result.material.compiledShaders.split("// Fragment shader").map((stage) => stage.replace(/\s+/g, " "));
    // The vertex stage turns the normal by the inverse transpose, whose length follows the mesh's scale, so Fresnel
    // normalises the interpolated normal at each pixel.
    expect(vertex).toMatch(/#ifdef NONUNIFORMSCALING (\w+) = transposeMat3\(inverseMat3\(\1\)\); #endif/);
    const main = fragment.slice(fragment.lastIndexOf("void main(void)"));
    const fresnelDot = main.match(/float \w+ = dot\((\w+), (\w+)\);/);
    expect(fresnelDot, "Fresnel's N·V in the fragment stage").not.toBeNull();
    const [, normal, view] = fresnelDot!;
    expect(main).toMatch(new RegExp(`vec3 ${normal} = normalize\\(\\w+\\);`));
    // The view vector Fresnel, View Direction and the lighting read is one, made at each pixel from the interpolated
    // world position (never an interpolated direction, which across a four-vertex face would shorten toward the middle
    // and follow the triangles) and the camera's view and projection: parallel under an orthographic camera, by uniform.
    expect(main).toMatch(new RegExp(`vec3 ${view} = hapticViewVector\\(u_material_cameraPosition, v_\\w+\\.xyz, u_View_\\w+, u_Projection_\\w+\\);`));
    expect(main).toContain(`vec3 hapticV = normalize(${view});`);
    expect(vertex).not.toContain("hapticViewVector(");
    expect(fragment).toContain(HAPTIC_VIEW_VECTOR_GLSL.replace(/\s+/g, " ").trim());
    const blocks = result.material.attachedBlocks;
    const lighting = blocks.find((block) => block instanceof HapticLightingBlock) as HapticLightingBlock;
    const viewInput = lighting.baseColor.connectedPoint!;
    expect(viewInput.associatedVariableName).toBe(view);
    // The World Normal node gives a unit normal too, so no second node is needed for one.
    const normalised = (point: NodeMaterialConnectionPoint | null): boolean => !!point && (point.ownerBlock.getClassName() === "NormalizeBlock" ||
      point.ownerBlock.inputs.some((input) => normalised(input.connectedPoint)));
    expect(lighting.normal.isConnected).toBe(true);
    expect(normalised(lighting.normal.connectedPoint)).toBe(true);
  });

  it("builds the view vector in the vertex stage for World Position Offset, from the camera's view and projection", async () => {
    const scene = host();
    const doc = createDefaultMaterialDocument();
    doc.nodes.push({ id: "view", type: "input.viewDirection", position: { x: 0, y: 0 }, properties: {} });
    doc.edges.push({ id: "view-offset", sourceNodeId: "view", sourcePinId: "direction", targetNodeId: "output", targetPinId: "worldPositionOffset" });
    const result = compileMaterialPlan(planFor(doc), { scene, name: "offsetView" });
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    disposers.push(() => result.material.dispose());
    expect(await result.ready).toEqual([]);
    const vertex = result.material.compiledShaders.split("// Fragment shader")[0]!.replace(/\s+/g, " ");
    expect(vertex).toContain(HAPTIC_VIEW_VECTOR_GLSL.replace(/\s+/g, " ").trim());
    expect(vertex).toMatch(/= hapticViewVector\(u_material_cameraPosition, \w+\.xyz, u_View_\w+, u_Projection_\w+\);/);
  });

  it("computes Fresnel as Unreal's node: Base Reflect Fraction facing the camera, 1 at the silhouette, shaped by Exponent", () => {
    // Walks the realized blocks feeding Metallic for a geometric normal and view direction (unit vectors) that stand
    // in for the surface plumbing at one pixel.
    type Value = number | number[];
    const evaluate = (point: NodeMaterialConnectionPoint, pixel: { normal: number[]; view: number[] }): Value => {
      const block = point.ownerBlock;
      const source = (name: string) => {
        const connected = block.getInputByName(name)?.connectedPoint;
        if (!connected) throw new Error(`${block.getClassName()}.${name} is not connected`);
        return connected;
      };
      const input = (name: string) => evaluate(source(name), pixel);
      const scalar = (name: string) => input(name) as number;
      const vector = (name: string) => input(name) as number[];
      switch (block.getClassName()) {
        case "InputBlock": {
          const value = (block as InputBlock).value as number | { x: number; y: number; z: number };
          return typeof value === "number" ? value : [value.x, value.y, value.z];
        }
        // The surface plumbing's geometric world normal (the lattice deformer's split of it).
        case "VectorSplitterBlock":
          return pixel.normal;
        case "NormalizeBlock": {
          const value = vector("input");
          const length = Math.hypot(...value);
          return value.map((component) => component / length);
        }
        case "DotBlock": {
          // The right side is the plumbing's view direction, checked per pixel by the stage test above.
          expect(source("right").ownerBlock.getClassName()).not.toBe("InputBlock");
          const left = vector("left");
          return left.reduce((sum, component, index) => sum + component * pixel.view[index]!, 0);
        }
        case "TrigonometryBlock":
          expect((block as TrigonometryBlock).operation).toBe(TrigonometryBlockOperations.Abs);
          return Math.abs(scalar("input"));
        case "OneMinusBlock":
          return 1 - scalar("input");
        case "PowBlock":
          return Math.max(scalar("value"), 0) ** scalar("power");
        case "ClampBlock": {
          const clamp = block as ClampBlock;
          return Math.min(clamp.maximum, Math.max(clamp.minimum, scalar("value")));
        }
        case "LerpBlock": {
          const left = scalar("left");
          return left + (scalar("right") - left) * scalar("gradient");
        }
        case "ElbowBlock":
          return input("input");
        default:
          throw new Error(`Unexpected ${block.getClassName()} in the Fresnel output`);
      }
    };
    const fresnel = (properties: Record<string, unknown>, normal?: number[]) => {
      const scene = host();
      const doc = createDefaultMaterialDocument();
      doc.nodes.push({ id: "rim", type: "shading.fresnel", position: { x: 0, y: 0 }, properties });
      doc.edges.push({ id: "e-rim-out", sourceNodeId: "rim", sourcePinId: "out", targetNodeId: "output", targetPinId: "metallic" });
      if (normal) {
        doc.nodes.push({ id: "custom", type: "const.vec3", position: { x: 0, y: 0 }, properties: { value: normal } });
        doc.edges.push({ id: "e-custom", sourceNodeId: "custom", sourcePinId: "out", targetNodeId: "rim", targetPinId: "normal" });
      }
      const result = compileMaterialPlan(planFor(doc), { scene, name: "test" });
      if (!result.ok) throw new Error("Fresnel material did not compile");
      disposers.push(() => result.material.dispose());
      const lighting = result.material.attachedBlocks.find((block) => block instanceof HapticLightingBlock) as HapticLightingBlock;
      // N·V is the cosine of the angle between the geometric normal (0, 0, 1) and the view direction.
      return (cosine: number) => evaluate(lighting.metallic.connectedPoint!,
        { normal: [0, 0, 1], view: [Math.sqrt(1 - cosine * cosine), 0, cosine] }) as number;
    };

    const unreal = fresnel({});
    // Facing the camera: Base Reflect Fraction, 0.04 by default. At the silhouette: 1.
    expect(unreal(1)).toBeCloseTo(0.04, 6);
    expect(unreal(0)).toBeCloseTo(1, 6);
    // 60° off the view: 0.04 + 0.96 × 0.5^5.
    expect(unreal(0.5)).toBeCloseTo(0.07, 6);
    // A back face (two-sided) is shaded as its front.
    expect(unreal(-1)).toBeCloseTo(0.04, 6);
    expect(unreal(-0.5)).toBeCloseTo(0.07, 6);
    // Exponent shapes the falloff: 0.04 + 0.96 × 0.5².
    expect(fresnel({ "default:exponent": [2] })(0.5)).toBeCloseTo(0.28, 6);
    // Base Reflect Fraction 0 is the bare power curve; 1 is fully reflective everywhere.
    expect(fresnel({ "default:baseReflectFraction": [0] })(0.5)).toBeCloseTo(0.03125, 6);
    expect(fresnel({ "default:baseReflectFraction": [0] })(1)).toBeCloseTo(0, 6);
    expect(fresnel({ "default:baseReflectFraction": [1] })(0.5)).toBeCloseTo(1, 6);
    // Outside 0 to 1 it extrapolates like Unreal's lerp instead of clamping.
    expect(fresnel({ "default:baseReflectFraction": [-0.5] })(1)).toBeCloseTo(-0.5, 6);
    // Exponent 0 never meets pow(0, 0) (undefined on the GPU) facing the camera: the clamped base gives 1.
    expect(fresnel({ "default:exponent": [0] })(1)).toBeCloseTo(1, 6);
    // A wired Normal replaces the geometric one and is normalised: (0, 3, 4) is (0, 0.6, 0.8), so N·V is 0.8 against a
    // view along Z (unnormalised it would be 4, and the result 0; the geometric normal would give 0.04).
    const wired = fresnel({ "default:exponent": [1], "default:baseReflectFraction": [0] }, [0, 3, 4]);
    expect(wired(1)).toBeCloseTo(0.2, 6);
    expect(wired(0.6)).toBeCloseTo(1 - 0.8 * 0.6, 6);
  });

  it("composes fwidth from derivatives instead of custom source", () => {
    const scene = host();
    const doc = createDefaultMaterialDocument();
    doc.nodes.push(
      {
        id: "fwUv",
        type: "input.uv",
        position: { x: 0, y: 0 },
        properties: {},
      },
      {
        id: "fwSplit",
        type: "vector.split",
        position: { x: 0, y: 0 },
        properties: {},
      },
      {
        id: "fw",
        type: "derivative.fwidth",
        position: { x: 0, y: 0 },
        properties: {},
      },
    );
    doc.edges.push(
      {
        id: "e-uv-split",
        sourceNodeId: "fwUv",
        sourcePinId: "uv",
        targetNodeId: "fwSplit",
        targetPinId: "value",
      },
      {
        id: "e-split-fw",
        sourceNodeId: "fwSplit",
        sourcePinId: "x",
        targetNodeId: "fw",
        targetPinId: "value",
      },
      {
        id: "e-fw-out",
        sourceNodeId: "fw",
        sourcePinId: "out",
        targetNodeId: "output",
        targetPinId: "metallic",
      },
    );
    const result = compileMaterialPlan(planFor(doc), { scene, name: "test" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    disposers.push(() => result.material.dispose());
    const names = result.material.attachedBlocks.map((block) =>
      block.getClassName(),
    );
    expect(names).toContain("DerivativeBlock");
    expect(names).not.toContain("CustomBlock");
  });

  it("realizes Custom GLSL through a Babylon CustomBlock", () => {
    const scene = host();
    const doc = createDefaultMaterialDocument();
    doc.nodes.push({
      id: "glsl",
      type: "custom.glsl",
      position: { x: 0, y: 0 },
      properties: newCustomGlslProperties(),
    });
    doc.edges = doc.edges.filter((edge) => edge.id !== "e-color-output");
    doc.edges.push(
      {
        id: "e-color-a",
        sourceNodeId: "baseColor",
        sourcePinId: "out",
        targetNodeId: "glsl",
        targetPinId: "a",
      },
      {
        id: "e-glsl-out",
        sourceNodeId: "glsl",
        sourcePinId: "out",
        targetNodeId: "output",
        targetPinId: "baseColor",
      },
    );
    const result = compileMaterialPlan(planFor(doc), { scene, name: "test" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    disposers.push(() => result.material.dispose());
    expect(
      result.material.attachedBlocks.map((block) => block.getClassName()),
    ).toContain("CustomBlock");
  });

  describe("Custom GLSL readiness with a loading texture", () => {
    async function compileWithLoadingTexture() {
      const scene = host();
      // The custom-shader check is skipped on NullEngine; model a real engine.
      vi.spyOn(scene.getEngine(), "getClassName").mockReturnValue("WebGL2Engine");
      const doc = createDefaultMaterialDocument();
      doc.nodes.push(
        { id: "glsl", type: "custom.glsl", position: { x: 0, y: 0 }, properties: {
          inputs: [{ id: "a", name: "A", type: "vec3" }],
          outputs: [{ id: "out", name: "Result", type: "vec3" }],
          body: "return A;",
        } },
        { id: "mask", type: "texture.sample", position: { x: 0, y: 0 }, properties: { textureGuid: "mask" } },
      );
      doc.edges = doc.edges.filter((edge) => edge.id !== "e-color-output");
      doc.edges.push(
        { id: "e-color-a", sourceNodeId: "baseColor", sourcePinId: "out", targetNodeId: "glsl", targetPinId: "a" },
        { id: "e-glsl-out", sourceNodeId: "glsl", sourcePinId: "out", targetNodeId: "output", targetPinId: "baseColor" },
        { id: "e-mask-emission", sourceNodeId: "mask", sourcePinId: "rgb", targetNodeId: "output", targetPinId: "emissive" },
      );
      const texture = new Texture(null, scene);
      disposers.push(() => texture.dispose());
      const loaded = vi.spyOn(texture, "isReady").mockReturnValue(false);
      const result = compileMaterialPlan(planFor(doc), { scene, name: "slow", resolveTexture: () => texture });
      if (!result.ok) throw new Error(result.diagnostics.map((d) => d.message).join(", "));
      disposers.push(result.dispose);
      // Babylon loads block shader code asynchronously before the build completes.
      await new Promise((resolve) => result.material.onBuildObservable.addOnce(resolve));
      return { texture, loaded, result };
    }

    afterEach(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
    });

    it("does not charge the texture wait against the shader compile budget", async () => {
      vi.useFakeTimers();
      const { texture, loaded, result } = await compileWithLoadingTexture();
      vi.advanceTimersByTime(20_000);
      expect(result.buildState).toBe("pending");
      loaded.mockReturnValue(true);
      const rebuilt = new Promise((resolve) => result.material.onBuildObservable.addOnce(resolve));
      texture.onLoadObservable.notifyObservers(texture);
      await rebuilt;
      vi.advanceTimersByTime(100);
      expect(await result.ready).toEqual([]);
      expect(result.buildState).toBe("ready");
    });

    it("still applies the shader compile budget once loaded textures let the effect start", async () => {
      vi.useFakeTimers();
      const { texture, loaded, result } = await compileWithLoadingTexture();
      loaded.mockReturnValue(true);
      // The real readiness check creates the probe effect, which never compiles, so the Engine never sees it ready.
      const isReadyForSubMesh = result.material.isReadyForSubMesh.bind(result.material);
      vi.spyOn(result.material, "isReadyForSubMesh").mockImplementation((...args) => {
        isReadyForSubMesh(...args);
        if (args[1].effect) vi.spyOn(args[1].effect, "isReady").mockReturnValue(false);
        return false;
      });
      const rebuilt = new Promise((resolve) => result.material.onBuildObservable.addOnce(resolve));
      texture.onLoadObservable.notifyObservers(texture);
      await rebuilt;
      vi.advanceTimersByTime(14_000);
      expect(result.buildState).toBe("pending");
      vi.advanceTimersByTime(2_000);
      expect(result.buildState).toBe("failed");
      expect(await result.ready).toEqual([expect.objectContaining({ code: "material.compile.stalled", message: "The Custom GLSL shader took too long to compile. Simplify its Function Body, or reopen the Material.", severity: "error" })]);
    });

    // A stall says nothing about the program, but a compile error does: only the error is a GLSL diagnostic.
    it("settles a Custom GLSL compile error as one GLSL diagnostic per shader error, not as a stall", async () => {
      vi.useFakeTimers();
      const { texture, loaded, result } = await compileWithLoadingTexture();
      loaded.mockReturnValue(true);
      const isReadyForSubMesh = result.material.isReadyForSubMesh.bind(result.material);
      vi.spyOn(result.material, "isReadyForSubMesh").mockImplementation((...args) => {
        isReadyForSubMesh(...args);
        const effect = args[1].effect;
        if (effect) {
          vi.spyOn(effect, "isReady").mockReturnValue(false);
          vi.spyOn(effect, "getCompilationError").mockReturnValue(
            "Error: FRAGMENT SHADER ERROR: 0:3: syntax error\nERROR: 0:7: undeclared identifier\n\n    at Effect._prepareEffect (http://localhost/index.js:1:1)",
          );
          vi.spyOn(effect, "allFallbacksProcessed").mockReturnValue(true);
        }
        return false;
      });
      const rebuilt = new Promise((resolve) => result.material.onBuildObservable.addOnce(resolve));
      texture.onLoadObservable.notifyObservers(texture);
      await rebuilt;
      vi.advanceTimersByTime(100);
      expect(await result.ready).toEqual([
        expect.objectContaining({ code: "material.compile.glsl", message: "FRAGMENT SHADER ERROR: 0:3: syntax error" }),
        expect.objectContaining({ code: "material.compile.glsl", message: "FRAGMENT SHADER ERROR: 0:7: undeclared identifier" }),
      ]);
    });

    // A parallel-compile driver (D3D11 through ANGLE) reports completion only, so a probe effect still pending is not
    // a stall until the same set has been pending for SCENE_DRIVER_COMPILE_TIMEOUT_MS: a hung compile ends about 75 s in.
    it("waits for a probe compile pending on a parallel-compile driver for the driver bound past the shader compile budget", async () => {
      vi.useFakeTimers();
      const { texture, loaded, result } = await compileWithLoadingTexture();
      result.material.getScene().getEngine().getCaps().parallelShaderCompile = { COMPLETION_STATUS_KHR: 0x91b1 };
      loaded.mockReturnValue(true);
      const isReadyForSubMesh = result.material.isReadyForSubMesh.bind(result.material);
      vi.spyOn(result.material, "isReadyForSubMesh").mockImplementation((...args) => {
        isReadyForSubMesh(...args);
        if (args[1].effect) vi.spyOn(args[1].effect, "isReady").mockReturnValue(false);
        return false;
      });
      const rebuilt = new Promise((resolve) => result.material.onBuildObservable.addOnce(resolve));
      texture.onLoadObservable.notifyObservers(texture);
      await rebuilt;
      vi.advanceTimersByTime(15_000 + SCENE_DRIVER_COMPILE_TIMEOUT_MS - 1_000);
      expect(result.buildState).toBe("pending");
      vi.advanceTimersByTime(2_000);
      expect(result.buildState).toBe("failed");
      expect(await result.ready).toEqual([expect.objectContaining({ code: "material.compile.stalled", message: "The Custom GLSL shader took too long to compile. Simplify its Function Body, or reopen the Material.", severity: "error" })]);
    });

    /**
     * Texture loaded, so the readiness probe creates the probe effect. Each probe
     * that finds the effect takes `held(probe)` of virtual time, and `ready(probe)`
     * says whether the effect has compiled by then (the Engine sees it ready only
     * then). `held` gets the Engine's compiled effects, so it can model other
     * shaders finishing meanwhile.
     */
    async function probeWithVirtualClock(
      held: (probe: number, effects: Record<string, unknown>) => number,
      ready: (probe: number) => boolean,
    ) {
      const clock = installVirtualClock();
      const { texture, loaded, result } = await compileWithLoadingTexture();
      loaded.mockReturnValue(true);
      const isReadyForSubMesh = result.material.isReadyForSubMesh.bind(result.material);
      const effects = (result.material.getScene().getEngine() as unknown as { _compiledEffects: Record<string, unknown> })._compiledEffects;
      let probe = 0;
      vi.spyOn(result.material, "isReadyForSubMesh").mockImplementation((...args) => {
        isReadyForSubMesh(...args);
        const effect = args[1].effect;
        if (!effect) return false;
        probe += 1;
        clock.advance(held(probe, effects));
        const compiled = ready(probe);
        vi.spyOn(effect, "isReady").mockReturnValue(compiled);
        return compiled;
      });
      const rebuilt = new Promise((resolve) => result.material.onBuildObservable.addOnce(resolve));
      texture.onLoadObservable.notifyObservers(texture);
      await rebuilt;
      return { clock, result };
    }

    // Without KHR_parallel_shader_compile the probe links the effect before it returns.
    it("does not charge a probe that held the thread against the shader compile budget", async () => {
      const { result } = await probeWithVirtualClock((probe) => probe === 1 ? 20_000 : POLL_MS, (probe) => probe > 1);
      expect(await result.ready).toEqual([]);
      expect(result.buildState).toBe("ready");
    });

    // Links shorter than SCENE_THREAD_HELD_MS earn no held-thread credit; each shader that finishes is progress.
    it("keeps waiting past the shader compile budget while short links keep finishing shaders on the Engine", async () => {
      const { clock, result } = await probeWithVirtualClock((probe, effects) => {
        effects[`linked-${probe}`] = { isReady: () => true, getCompilationError: () => "" };
        return 500;
      }, (probe) => probe > 50);
      expect(await result.ready).toEqual([]);
      expect(result.buildState).toBe("ready");
      expect(clock.elapsed()).toBeGreaterThan(20_000);
    });

    it("fails a shader that never compiles while every probe holds the thread, once the credit budget is spent", async () => {
      const held = 10_000;
      const { clock, result } = await probeWithVirtualClock(() => held, () => false);
      expect(await result.ready).toEqual([expect.objectContaining({ code: "material.compile.stalled", message: "The Custom GLSL shader took too long to compile. Simplify its Function Body, or reopen the Material.", severity: "error" })]);
      expect(result.buildState).toBe("failed");
      expect(clock.elapsed()).toBeGreaterThan(SCENE_THREAD_HELD_BUDGET_MS);
      expect(clock.elapsed()).toBeLessThanOrEqual(15_000 + SCENE_THREAD_HELD_BUDGET_MS + held);
    });

    it("reports a texture diagnostic instead of a GLSL timeout when textures never become ready", async () => {
      vi.useFakeTimers();
      const { result } = await compileWithLoadingTexture();
      vi.advanceTimersByTime(125_000);
      expect(await result.ready).toEqual([expect.objectContaining({ code: "material.missingTexture", severity: "error" })]);
      expect(result.buildState).toBe("failed");
    });
  });

  it("resolves a texture through the injected texture provider", () => {
    const scene = host();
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
        id: "e-sample",
        sourceNodeId: "sample",
        sourcePinId: "rgb",
        targetNodeId: "output",
        targetPinId: "baseColor",
      },
    );
    const requested: string[] = [];
    const resolved = new Texture(null, scene, true, false);
    disposers.push(() => resolved.dispose());
    const result = compileMaterialPlan(planFor(doc), {
      scene,
      name: "test",
      resolveTexture: (guid) => {
        requested.push(guid);
        return resolved;
      },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    disposers.push(() => result.material.dispose());
    expect(requested).toEqual(["tex-1"]);
    expect(
      result.material.attachedBlocks.some(
        (block) => block instanceof TextureBlock,
      ),
    ).toBe(true);
  });

  it("binds an inline Texture asset when no texture parameter is wired", () => {
    const scene = host();
    const doc = createDefaultMaterialDocument();
    doc.nodes.push(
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
        properties: { textureGuid: "tex-inline" },
      },
    );
    doc.edges = doc.edges.filter((edge) => edge.id !== "e-color-output");
    doc.edges.push(
      {
        id: "e-uv",
        sourceNodeId: "texUv",
        sourcePinId: "uv",
        targetNodeId: "sample",
        targetPinId: "uv",
      },
      {
        id: "e-sample",
        sourceNodeId: "sample",
        sourcePinId: "rgb",
        targetNodeId: "output",
        targetPinId: "baseColor",
      },
    );
    const requested: string[] = [];
    const resolved = new Texture(null, scene, true, false);
    disposers.push(() => resolved.dispose());
    const result = compileMaterialPlan(planFor(doc), {
      scene,
      name: "test",
      resolveTexture: (guid) => {
        requested.push(guid);
        return resolved;
      },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    disposers.push(() => result.material.dispose());
    expect(requested).toEqual(["tex-inline"]);
  });

  it("samples an inline Texture on mesh UVs when UV is unwired", () => {
    const scene = host();
    const resolved = new Texture(null, scene, true, false);
    disposers.push(() => resolved.dispose());
    const doc = createDefaultMaterialDocument();
    doc.nodes.push({
      id: "sample",
      type: "texture.sample",
      position: { x: 0, y: 0 },
      properties: { textureGuid: "tex-inline" },
    });
    doc.edges = doc.edges.filter((edge) => edge.id !== "e-color-output");
    doc.edges.push({
      id: "e-sample",
      sourceNodeId: "sample",
      sourcePinId: "rgb",
      targetNodeId: "output",
      targetPinId: "baseColor",
    });
    const result = compileMaterialPlan(planFor(doc), {
      scene,
      name: "test",
      resolveTexture: () => resolved,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) {
      throw new Error(result.diagnostics.map((row) => row.message).join(", "));
    }
    disposers.push(() => result.material.dispose());
    const sample = result.material.attachedBlocks.find(
      (block) => block instanceof TextureBlock,
    ) as TextureBlock | undefined;
    expect(sample?.texture).toBe(resolved);
    expect(sample?.uv.isConnected).toBe(true);
    const morph = sample?.uv.connectedPoint?.ownerBlock as unknown as { uv?: { connectedPoint?: { ownerBlock?: unknown } } };
    const uvSource = morph?.uv?.connectedPoint?.ownerBlock as
      | { isAttribute?: boolean; name?: string }
      | undefined;
    expect(uvSource?.isAttribute).toBe(true);
    expect(uvSource?.name).toMatch(/uv/i);
  });

  it("samples an inline Texture on screen UVs in a post-process material", () => {
    const scene = host();
    const resolved = new Texture(null, scene, true, false);
    disposers.push(() => resolved.dispose());
    const doc = createDefaultMaterialDocument("Bloom", "postProcess");
    doc.nodes.push({
      id: "sample",
      type: "texture.sample",
      position: { x: 0, y: 0 },
      properties: { textureGuid: "tex-inline" },
    });
    doc.edges = [
      {
        id: "e-sample",
        sourceNodeId: "sample",
        sourcePinId: "rgba",
        targetNodeId: "output",
        targetPinId: "color",
      },
    ];
    const result = compileMaterialPlan(planFor(doc), {
      scene,
      name: "bloom",
      resolveTexture: () => resolved,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) {
      throw new Error(result.diagnostics.map((row) => row.message).join(", "));
    }
    disposers.push(() => result.material.dispose());
    const sample = result.material.attachedBlocks.find(
      (block) => block instanceof TextureBlock,
    ) as TextureBlock | undefined;
    expect(sample?.texture).toBe(resolved);
    expect(sample?.uv.isConnected).toBe(true);
    expect(sample?.uv.connectedPoint?.ownerBlock.name).toMatch(/screenUv/i);
  });

  it("keeps an authored Transform UV connection instead of the mesh UV default", () => {
    const scene = host();
    const resolved = new Texture(null, scene, true, false);
    disposers.push(() => resolved.dispose());
    const doc = createDefaultMaterialDocument();
    doc.nodes.push(
      {
        id: "sample",
        type: "texture.sample",
        position: { x: 0, y: 0 },
        properties: { textureGuid: "tex-inline" },
      },
      {
        id: "xform",
        type: "texture.transformUv",
        position: { x: 0, y: 0 },
        properties: {},
      },
    );
    doc.edges = doc.edges.filter((edge) => edge.id !== "e-color-output");
    doc.edges.push(
      {
        id: "e-xform",
        sourceNodeId: "xform",
        sourcePinId: "out",
        targetNodeId: "sample",
        targetPinId: "uv",
      },
      {
        id: "e-sample",
        sourceNodeId: "sample",
        sourcePinId: "rgb",
        targetNodeId: "output",
        targetPinId: "baseColor",
      },
    );
    const result = compileMaterialPlan(planFor(doc), {
      scene,
      name: "test",
      resolveTexture: () => resolved,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) {
      throw new Error(result.diagnostics.map((row) => row.message).join(", "));
    }
    disposers.push(() => result.material.dispose());
    const sample = result.material.attachedBlocks.find(
      (block) => block instanceof TextureBlock,
    ) as TextureBlock | undefined;
    expect(sample?.uv.connectedPoint?.ownerBlock.getClassName()).toBe("AddBlock");
  });

  /** A Texture Sample whose UV pin reads `uvSource`'s `uvPin`, compiled with `nodes` added to the default Material. */
  function compileSampledUv(nodes: MaterialDocument["nodes"], uvSource: string, uvPin: string) {
    const scene = host();
    const resolved = new Texture(null, scene, true, false);
    disposers.push(() => resolved.dispose());
    const doc = createDefaultMaterialDocument();
    doc.nodes.push({ id: "sample", type: "texture.sample", position: { x: 0, y: 0 }, properties: { textureGuid: "tex-inline" } }, ...nodes);
    doc.edges = doc.edges.filter((edge) => edge.id !== "e-color-output");
    doc.edges.push(
      { id: "e-uv", sourceNodeId: uvSource, sourcePinId: uvPin, targetNodeId: "sample", targetPinId: "uv" },
      { id: "e-sample", sourceNodeId: "sample", sourcePinId: "rgb", targetNodeId: "output", targetPinId: "baseColor" },
    );
    const result = compileMaterialPlan(planFor(doc), { scene, name: "test", resolveTexture: () => resolved });
    if (!result.ok) throw new Error(result.diagnostics.map((row) => row.message).join(", "));
    disposers.push(() => result.material.dispose());
    return result.material.attachedBlocks.find((block) => block instanceof TextureBlock) as TextureBlock;
  }

  it("transforms UV by Tiling, then Rotation in degrees around the origin, then Offset", () => {
    const sample = compileSampledUv([
      { id: "uv", type: "input.uv", position: { x: 0, y: 0 }, properties: {} },
      { id: "xform", type: "texture.transformUv", position: { x: 0, y: 0 }, properties: { "default:rotation": [30] } },
    ], "xform", "out");
    const offset = sample.uv.connectedPoint!.ownerBlock;
    const rotate = offset.inputs[0]!.connectedPoint!.ownerBlock as Rotate2dBlock;
    expect([offset.getClassName(), rotate.getClassName()]).toEqual(["AddBlock", "Rotate2dBlock"]);
    expect(rotate.input.connectedPoint!.ownerBlock.getClassName()).toBe("MultiplyBlock");
    const radians = rotate.angle.connectedPoint!.ownerBlock as TrigonometryBlock;
    expect([radians.getClassName(), radians.operation]).toEqual(["TrigonometryBlock", TrigonometryBlockOperations.Radians]);
    expect((radians.input.connectedPoint!.ownerBlock as InputBlock).value).toBe(30);
  });

  /**
   * The UV a Texture Sample reads at mesh UV `uv`, evaluated over the blocks the compiler wired into it with each
   * block's GLSL: radians(x) = x·π/180 and Rotate 2D's vec2(cos·x − sin·y, sin·x + cos·y).
   */
  function sampledUv(sample: TextureBlock, uv: readonly number[]): number[] {
    const value = (point: NodeMaterialConnectionPoint): number[] => {
      const block = point.ownerBlock;
      const input = (index: number) => value(block.inputs[index]!.connectedPoint!);
      const each = (combine: (a: number, b: number) => number) => {
        const [a, b] = [input(0), input(1)];
        return Array.from({ length: Math.max(a.length, b.length) }, (_, index) => combine(a[index] ?? a[0]!, b[index] ?? b[0]!));
      };
      if (block instanceof InputBlock) {
        const held = block.value as number | { x: number; y: number };
        return typeof held === "number" ? [held] : [held.x, held.y];
      }
      switch (block.getClassName()) {
        case "MorphTargetsBlock": return [...uv];
        case "AddBlock": return each((a, b) => a + b);
        case "SubtractBlock": return each((a, b) => a - b);
        case "MultiplyBlock": return each((a, b) => a * b);
        case "TrigonometryBlock":
          expect((block as TrigonometryBlock).operation).toBe(TrigonometryBlockOperations.Radians);
          return input(0).map((degrees) => (degrees * Math.PI) / 180);
        case "Rotate2dBlock": {
          const [[x, y], [angle]] = [input(0), input(1)];
          return [Math.cos(angle!) * x! - Math.sin(angle!) * y!, Math.sin(angle!) * x! + Math.cos(angle!) * y!];
        }
      }
      throw new Error(`No evaluation for ${block.getClassName()}`);
    };
    return value(sample.uv.connectedPoint!);
  }

  it.each([
    // A quarter turn counter-clockwise around (0.5, 0.5) takes (1, 0.5) to (0.5, 1).
    ["Rotator", { id: "turn", type: "texture.rotator", position: { x: 0, y: 0 }, properties: { "default:angle": [90] } }, [0.5, 1]],
    // (1, 0.5) tiled by (2, 1) is (2, 0.5), a quarter turn around the origin makes it (-0.5, 2), offset by (0.25, 0).
    ["Transform UV", {
      id: "turn", type: "texture.transformUv", position: { x: 0, y: 0 },
      properties: { "default:tiling": [2, 1], "default:rotation": [90], "default:offset": [0.25, 0] },
    }, [-0.25, 2]],
  ] as const)("turns UV counter-clockwise by %s's angle in degrees", (_, node, expected) => {
    const sample = compileSampledUv([node], "turn", "out");
    const [u, v] = sampledUv(sample, [1, 0.5]);
    expect(u).toBeCloseTo(expected[0], 6);
    expect(v).toBeCloseTo(expected[1], 6);
  });

  it("reads a mesh's second UV set from a UV node on channel 1", () => {
    // Surface UVs pass through the morph target block, which offsets each set.
    const source = (properties: Record<string, unknown>) => {
      const sample = compileSampledUv([{ id: "uv", type: "input.uv", position: { x: 0, y: 0 }, properties }], "uv", "uv");
      const morph = sample.uv.connectedPoint!.ownerBlock as MorphTargetsBlock;
      return [morph.getClassName(), sample.uv.connectedPoint === morph.uvOutput ? "uv" : sample.uv.connectedPoint === morph.uv2Output ? "uv2" : "other"];
    };
    expect([source({}), source({ channel: 1 })]).toEqual([["MorphTargetsBlock", "uv"], ["MorphTargetsBlock", "uv2"]]);
  });

  // Particle quads, glyphs and User Interface elements have one UV set: a mesh's second set would read zeros there,
  // sampling one texel over the whole draw, while Play's particles (`particle_uv`) and decals already read their only set.
  it.each([
    ["a Particle Material in the Material preview", "particle", { particlePreview: true }],
    ["a Particle Material on an emitter", "particle", {}],
    ["a Text Material", "text", {}],
    ["a User Interface Material", "ui", {}],
  ] as const)("reads the one UV set of %s from a UV node on channel 1", (_kind, domain, options) => {
    const scene = host();
    const resolved = new Texture(null, scene, true, false);
    disposers.push(() => resolved.dispose());
    const uvSource = (properties: Record<string, unknown>) => {
      const doc = setMaterialDomain(createDefaultMaterialDocument(), domain);
      const output = doc.nodes.find((node) => node.type.startsWith("output."))!;
      doc.edges = doc.edges.filter((edge) => edge.targetNodeId !== output.id);
      doc.nodes.push(
        { id: "sample", type: "texture.sample", position: { x: 0, y: 0 }, properties: { textureGuid: "tex-inline" } },
        { id: "uv", type: "input.uv", position: { x: 0, y: 0 }, properties },
      );
      doc.edges.push(
        { id: "e-uv", sourceNodeId: "uv", sourcePinId: "uv", targetNodeId: "sample", targetPinId: "uv" },
        { id: "e-sample", sourceNodeId: "sample", sourcePinId: domain === "ui" ? "rgb" : "rgba", targetNodeId: output.id, targetPinId: "color" },
      );
      const result = compileMaterialPlan(planFor(doc), { scene, name: "test", resolveTexture: () => resolved, ...options });
      if (!result.ok) throw new Error(result.diagnostics.map((row) => row.message).join(", "));
      disposers.push(() => result.dispose());
      return (result.material.attachedBlocks.find((block) => block instanceof TextureBlock) as TextureBlock).uv.connectedPoint;
    };
    const first = uvSource({});
    expect(first).toBeTruthy();
    expect(uvSource({ channel: 1 })?.name).toBe(first!.name);
    expect(uvSource({ channel: 1 })?.ownerBlock.getClassName()).toBe(first!.ownerBlock.getClassName());
  });

  // Wiring UV (or a Texture Parameter) gives a Texture Sample LOD a non-literal input, so its LOD default is hoisted into
  // a `float` local of the record. Babylon wrote the LOD after the sample call as well, which then declared a second
  // variable of that name: a program that does not compile, so the texture vanished from the Preview.
  const UV_SOURCES = {
    "UV unwired": [],
    "a UV node": [{ id: "uv", type: "input.uv", position: { x: 0, y: 0 }, properties: {} }],
    "a Transform UV": [{ id: "uv", type: "texture.transformUv", position: { x: 0, y: 0 }, properties: {} }],
  } as const satisfies Record<string, MaterialDocument["nodes"]>;
  it.each((["texture.sample", "texture.sampleLod"] as const).flatMap((nodeType) =>
    (["picked on the node", "a Texture Parameter"] as const).flatMap((texture) =>
      Object.keys(UV_SOURCES).map((uv) => [nodeType, texture, uv as keyof typeof UV_SOURCES] as const))))(
    "compiles one sample statement for %s with its texture %s and %s", async (nodeType, texture, uv) => {
    const scene = host();
    const resolved = new Texture(null, scene, true, false);
    disposers.push(() => resolved.dispose());
    const doc = createDefaultMaterialDocument();
    const parameter = texture === "a Texture Parameter";
    doc.nodes.push({ id: "sample", type: nodeType, position: { x: 0, y: 0 }, properties: parameter ? {} : { textureGuid: "tex" } }, ...UV_SOURCES[uv]);
    doc.edges = doc.edges.filter((edge) => edge.id !== "e-color-output");
    doc.edges.push({ id: "e-sample", sourceNodeId: "sample", sourcePinId: "rgb", targetNodeId: "output", targetPinId: "baseColor" });
    if (UV_SOURCES[uv].length) doc.edges.push({ id: "e-uv", sourceNodeId: "uv", sourcePinId: UV_SOURCES[uv][0]!.type === "input.uv" ? "uv" : "out", targetNodeId: "sample", targetPinId: "uv" });
    if (parameter) {
      doc.nodes.push({ id: "albedo", type: "param.texture", position: { x: 0, y: 0 }, properties: { name: "Albedo", textureGuid: "tex" } });
      doc.edges.push({ id: "e-albedo", sourceNodeId: "albedo", sourcePinId: "out", targetNodeId: "sample", targetPinId: "texture" });
    }
    const result = compileMaterialPlan(planFor(doc), { scene, name: "test", resolveTexture: () => resolved });
    if (!result.ok) throw new Error(result.diagnostics.map((row) => row.message).join(", "));
    disposers.push(() => result.dispose());
    expect(await result.ready).toEqual([]);
    const sample = result.material.attachedBlocks.find((block) => block instanceof TextureBlock) as TextureBlock;
    expect(sample.texture).toBe(resolved);
    const fragment = result.material.compiledShaders.split("// Fragment shader")[1]!;
    const statements = fragment.split(";").map((statement) => statement.trim().split("\n").at(-1)!).filter((statement) => statement.includes(`(${sample.samplerName},`));
    // The statement ends with the call: `vec4 read = texture2D…(sampler, uv[, lod])`, declaring nothing else.
    expect(statements).toHaveLength(1);
    expect(statements[0]).toMatch(new RegExp(`^vec4 \\w+ = texture2D(?:LodEXT)?\\(${sample.samplerName},[^()]*(?:\\([^()]*\\))?[^()]*\\)$`));
  });

  it.each([["texture.sample", "0.0"], ["texture.sampleLod", "\\w+"]] as const)("reads a %s that feeds World Position Offset at an explicit level in the vertex stage", async (type, level) => {
    const scene = host();
    const resolved = new Texture(null, scene, true, false);
    vi.spyOn(resolved, "isReady").mockReturnValue(true);
    disposers.push(() => resolved.dispose());
    const doc = createDefaultMaterialDocument();
    doc.nodes.push({ id: "height", type, position: { x: 0, y: 0 }, properties: { textureGuid: "tex" } });
    doc.edges = [
      { id: "lift", sourceNodeId: "height", sourcePinId: "rgb", targetNodeId: "output", targetPinId: "worldPositionOffset" },
      { id: "color", sourceNodeId: "height", sourcePinId: "rgb", targetNodeId: "output", targetPinId: "baseColor" },
    ];
    const result = compileMaterialPlan(planFor(doc), { scene, name: "lifted", resolveTexture: () => resolved });
    if (!result.ok) throw new Error(result.diagnostics.map((row) => row.message).join(", "));
    disposers.push(() => result.dispose());
    expect(await result.ready).toEqual([]);
    const samples = result.material.attachedBlocks.filter((block): block is TextureBlock => block instanceof TextureBlock);
    // One in each stage: the pixels' sample still picks its mip level.
    expect(samples).toHaveLength(2);
    const [vertex, fragment] = result.material.compiledShaders.split("// Fragment shader") as [string, string];
    const reads = (source: string) => samples.flatMap(({ samplerName }) => source.match(new RegExp(`\\w+\\(${samplerName},[^;]*;`, "g")) ?? []);
    expect(reads(vertex).length).toBeGreaterThan(0);
    for (const read of reads(vertex)) expect(read).toMatch(new RegExp(`^textureLod\\(\\w+,\\s*\\w+, ${level.replace(".", "\\.")}\\);$`));
    expect(reads(fragment)).toHaveLength(1);
    expect(reads(fragment)[0]).toMatch(/^texture2D/);
  });

  it("reports a missing Texture when the provider cannot resolve the guid", () => {
    const scene = host();
    const doc = createDefaultMaterialDocument();
    doc.nodes.push({
      id: "sample",
      type: "texture.sample",
      position: { x: 0, y: 0 },
      properties: { textureGuid: "gone" },
    });
    doc.edges = doc.edges.filter((edge) => edge.id !== "e-color-output");
    doc.edges.push({
      id: "e-sample",
      sourceNodeId: "sample",
      sourcePinId: "rgb",
      targetNodeId: "output",
      targetPinId: "baseColor",
    });
    const result = compileMaterialPlan(planFor(doc), {
      scene,
      name: "test",
      resolveTexture: () => null,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    // By the node's title, never the Texture's guid.
    expect(result.diagnostics.filter((row) => row.code === "material.missingTexture").map((row) => row.message)).toEqual([
      "The Texture on \"Texture Sample\" could not be loaded. Reimport it, or choose another Texture.",
    ]);
  });

  it("reports a disposed Texture the same as a missing one", () => {
    const scene = host();
    const doc = createDefaultMaterialDocument();
    doc.nodes.push({
      id: "sample",
      type: "texture.sample",
      position: { x: 0, y: 0 },
      properties: { name: "Albedo", textureGuid: "tex-1" },
    });
    doc.edges = doc.edges.filter((edge) => edge.id !== "e-color-output");
    doc.edges.push({
      id: "e-sample",
      sourceNodeId: "sample",
      sourcePinId: "rgb",
      targetNodeId: "output",
      targetPinId: "baseColor",
    });
    const disposed = new Texture(null, scene, true, false);
    disposed.dispose();
    const result = compileMaterialPlan(planFor(doc), {
      scene,
      name: "test",
      resolveTexture: () => disposed,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics.map((row) => row.code)).toContain(
      "material.missingTexture",
    );
  });

  it("assigns the Texture Parameter asset onto the sampling TextureBlock", () => {
    const scene = host();
    const resolved = new Texture(null, scene, true, false);
    disposers.push(() => resolved.dispose());
    const doc = createDefaultMaterialDocument();
    doc.nodes.push(
      {
        id: "tex",
        type: "param.texture",
        position: { x: 0, y: 0 },
        properties: { name: "Albedo", textureGuid: "tex-1" },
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
        id: "e-sample",
        sourceNodeId: "sample",
        sourcePinId: "rgb",
        targetNodeId: "output",
        targetPinId: "baseColor",
      },
    );
    const result = compileMaterialPlan(planFor(doc), {
      scene,
      name: "test",
      resolveTexture: (guid) => (guid === "tex-1" ? resolved : null),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) {
      throw new Error(result.diagnostics.map((row) => row.message).join(", "));
    }
    disposers.push(() => result.material.dispose());
    const sample = result.material.attachedBlocks.find(
      (block) => block instanceof TextureBlock,
    ) as TextureBlock | undefined;
    expect(sample?.texture).toBe(resolved);
  });

  it("rebuilds the NodeMaterial when a packed Texture Parameter becomes ready", async () => {
    const scene = host();
    const resolved = new Texture(null, scene, true, false);
    disposers.push(() => resolved.dispose());
    let ready = false;
    vi.spyOn(resolved, "isReady").mockImplementation(() => ready);
    const doc = createImportedMaterialDocument({ textureGuid: "tex-1" });
    const result = compileMaterialPlan(planFor(doc), {
      scene,
      name: "imported-albedo",
      resolveTexture: (guid) => (guid === "tex-1" ? resolved : null),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) {
      throw new Error(result.diagnostics.map((row) => row.message).join(", "));
    }
    disposers.push(() => result.material.dispose());
    const rebuild = vi.spyOn(result.material, "build");
    const warn = vi.spyOn(Logger, "Warn");
    const builds = vi.fn();
    result.material.onBuildObservable.add(builds);
    ready = true;
    // The first build still waits for its blocks' shader code: Babylon would drop a build() now.
    resolved.onLoadObservable.notifyObservers(resolved);
    await vi.waitFor(() => expect(builds).toHaveBeenCalledTimes(2));
    expect(rebuild).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls.flat().join(" ")).not.toMatch(/Build is already in progress/);
  });

  it("unfreezes a frozen NodeMaterial before rebuilding when a packed texture becomes ready", async () => {
    const scene = host();
    const resolved = new Texture(null, scene, true, false);
    disposers.push(() => resolved.dispose());
    let ready = false;
    vi.spyOn(resolved, "isReady").mockImplementation(() => ready);
    const doc = createImportedMaterialDocument({ textureGuid: "tex-1" });
    const result = compileMaterialPlan(planFor(doc), {
      scene,
      name: "imported-albedo",
      resolveTexture: (guid) => (guid === "tex-1" ? resolved : null),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) {
      throw new Error(result.diagnostics.map((row) => row.message).join(", "));
    }
    disposers.push(() => result.material.dispose());
    result.material.freeze();
    expect(result.material.isFrozen).toBe(true);
    const unfreeze = vi.spyOn(result.material, "unfreeze");
    const rebuild = vi.spyOn(result.material, "build");
    ready = true;
    resolved.onLoadObservable.notifyObservers(resolved);
    await vi.waitFor(() => expect(rebuild).toHaveBeenCalled());
    expect(unfreeze).toHaveBeenCalled();
    expect(unfreeze.mock.invocationCallOrder[0]!).toBeLessThan(
      rebuild.mock.invocationCallOrder[0]!,
    );
    expect(result.material.isFrozen).toBe(true);
  });

  it("re-applies authored blend after a packed-texture rebuild", () => {
    const scene = host();
    const resolved = new Texture(null, scene, true, false);
    disposers.push(() => resolved.dispose());
    let ready = false;
    vi.spyOn(resolved, "isReady").mockImplementation(() => ready);
    const doc = createImportedMaterialDocument({ textureGuid: "tex-1" });
    doc.blendMode = "masked";
    doc.alphaCutoff = 0.4;
    const result = compileMaterialPlan(planFor(doc), {
      scene,
      name: "masked-albedo",
      resolveTexture: (guid) => (guid === "tex-1" ? resolved : null),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) {
      throw new Error(result.diagnostics.map((row) => row.message).join(", "));
    }
    disposers.push(() => result.material.dispose());
    expect(result.material.transparencyMode).toBe(Material.MATERIAL_ALPHATEST);
    result.material.freeze();
    ready = true;
    resolved.onLoadObservable.notifyObservers(resolved);
    expect(result.material.transparencyMode).toBe(Material.MATERIAL_ALPHATEST);
    expect(
      result.material.getInputBlockByPredicate((block) => block.name.endsWith("_alphaCutoff"))?.value,
    ).toBeCloseTo(0.4);
  });

  it("reports material.missingTexture when a packed texture fails to load", () => {
    const scene = host();
    const resolved = new Texture(null, scene, true, false);
    disposers.push(() => resolved.dispose());
    vi.spyOn(resolved, "isReady").mockReturnValue(false);
    const errors = new Observable<{ message?: string }>();
    (
      resolved as Texture & { onErrorObservable: Observable<{ message?: string }> }
    ).onErrorObservable = errors;
    const diagnostics: Array<{ code: string }> = [];
    const doc = createImportedMaterialDocument({ textureGuid: "tex-1" });
    const result = compileMaterialPlan(planFor(doc), {
      scene,
      name: "imported-albedo",
      resolveTexture: (guid) => (guid === "tex-1" ? resolved : null),
      onTextureError: (diagnostic) => diagnostics.push(diagnostic),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) {
      throw new Error(result.diagnostics.map((row) => row.message).join(", "));
    }
    disposers.push(() => result.material.dispose());
    result.material.freeze();
    const rebuild = vi.spyOn(result.material, "build");
    const unfreeze = vi.spyOn(result.material, "unfreeze");
    errors.notifyObservers({ message: "ktx2 decode failed" });
    expect(diagnostics).toEqual([
      expect.objectContaining({
        code: "material.missingTexture",
        severity: "error",
      }),
    ]);
    expect(rebuild).not.toHaveBeenCalled();
    expect(unfreeze).not.toHaveBeenCalled();
  });

  it("rebuilds and reports once for a pending texture shared by two samples", async () => {
    const scene = host();
    const resolved = new Texture(null, scene, true, false);
    disposers.push(() => resolved.dispose());
    let ready = false;
    vi.spyOn(resolved, "isReady").mockImplementation(() => ready);
    const errors = new Observable<{ message?: string }>();
    (
      resolved as Texture & { onErrorObservable: Observable<{ message?: string }> }
    ).onErrorObservable = errors;
    const diagnostics: Array<{ code: string }> = [];
    const doc = createDefaultMaterialDocument();
    doc.nodes.push(
      { id: "base", type: "texture.sample", position: { x: 0, y: 0 }, properties: { textureGuid: "tex-1" } },
      { id: "glow", type: "texture.sample", position: { x: 0, y: 0 }, properties: { textureGuid: "tex-1" } },
    );
    doc.edges = doc.edges.filter((edge) => edge.id !== "e-color-output");
    doc.edges.push(
      { id: "e-base", sourceNodeId: "base", sourcePinId: "rgb", targetNodeId: "output", targetPinId: "baseColor" },
      { id: "e-glow", sourceNodeId: "glow", sourcePinId: "rgb", targetNodeId: "output", targetPinId: "emissive" },
    );
    const result = compileMaterialPlan(planFor(doc), {
      scene,
      name: "shared-texture",
      resolveTexture: (guid) => (guid === "tex-1" ? resolved : null),
      onTextureError: (diagnostic) => diagnostics.push(diagnostic),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) {
      throw new Error(result.diagnostics.map((row) => row.message).join(", "));
    }
    disposers.push(() => result.material.dispose());
    const samples = result.material.attachedBlocks.filter(
      (block): block is TextureBlock => block instanceof TextureBlock,
    );
    expect(samples.map((sample) => sample.texture)).toEqual([resolved, resolved]);
    errors.notifyObservers({ message: "ktx2 decode failed" });
    expect(diagnostics).toEqual([
      expect.objectContaining({ code: "material.missingTexture" }),
    ]);
    const rebuild = vi.spyOn(result.material, "build");
    ready = true;
    resolved.onLoadObservable.notifyObservers(resolved);
    await vi.waitFor(() => expect(rebuild).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(rebuild).toHaveBeenCalledTimes(1);
  });

  it("rebuilds when isReady is true only because loading failed onto the error sampler", async () => {
    const scene = host();
    const resolved = new Texture(null, scene, true, false);
    disposers.push(() => resolved.dispose());
    vi.spyOn(resolved, "isReady").mockReturnValue(true);
    (resolved as unknown as { _loadingError: boolean })._loadingError = true;
    expect(isGpuTextureSampleReady(resolved)).toBe(false);
    const doc = createImportedMaterialDocument({ textureGuid: "tex-1" });
    const result = compileMaterialPlan(planFor(doc), {
      scene,
      name: "error-sampler",
      resolveTexture: (guid) => (guid === "tex-1" ? resolved : null),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) {
      throw new Error(result.diagnostics.map((row) => row.message).join(", "));
    }
    disposers.push(() => result.material.dispose());
    const rebuild = vi.spyOn(result.material, "build");
    (resolved as unknown as { _loadingError: boolean })._loadingError = false;
    resolved.onLoadObservable.notifyObservers(resolved);
    await vi.waitFor(() => expect(rebuild).toHaveBeenCalled());
  });

  it("marks the NodeMaterial dirty after a packed-texture rebuild even when dirty is blocked", async () => {
    const scene = host();
    const resolved = new Texture(null, scene, true, false);
    disposers.push(() => resolved.dispose());
    let ready = false;
    vi.spyOn(resolved, "isReady").mockImplementation(() => ready);
    const doc = createImportedMaterialDocument({ textureGuid: "tex-1" });
    const result = compileMaterialPlan(planFor(doc), {
      scene,
      name: "blocked-dirty",
      resolveTexture: (guid) => (guid === "tex-1" ? resolved : null),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) {
      throw new Error(result.diagnostics.map((row) => row.message).join(", "));
    }
    disposers.push(() => result.material.dispose());
    scene.blockMaterialDirtyMechanism = true;
    result.material.freeze();
    const dirtyWhileBlocked: boolean[] = [];
    vi.spyOn(result.material, "markDirty").mockImplementation(function (
      this: NodeMaterial,
    ) {
      dirtyWhileBlocked.push(this.getScene().blockMaterialDirtyMechanism);
    });
    ready = true;
    resolved.onLoadObservable.notifyObservers(resolved);
    await vi.waitFor(() => expect(dirtyWhileBlocked).toContain(false));
    expect(scene.blockMaterialDirtyMechanism).toBe(true);
  });

  it("does not forceCompilationAsync until sampled textures are sample-ready", async () => {
    const scene = host();
    const resolved = new Texture(null, scene, true, false);
    disposers.push(() => resolved.dispose());
    vi.spyOn(resolved, "isReady").mockReturnValue(false);
    const doc = createImportedMaterialDocument({ textureGuid: "tex-1" });
    const result = compileMaterialPlan(planFor(doc), {
      scene,
      name: "prewarm-wait",
      resolveTexture: (guid) => (guid === "tex-1" ? resolved : null),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) {
      throw new Error(result.diagnostics.map((row) => row.message).join(", "));
    }
    disposers.push(() => result.material.dispose());
    const mesh = MeshBuilder.CreateBox("box", {}, scene);
    disposers.push(() => mesh.dispose());
    mesh.material = result.material;
    const force = vi.spyOn(result.material, "forceCompilationAsync");
    await prewarmMaterial(result.material, mesh);
    expect(force).not.toHaveBeenCalled();
  });

  it("stops listening for Engine link failures when its material is disposed directly", async () => {
    const scene = host();
    const onLinkError = vi.fn();
    const result = compileMaterialPlan(planFor(createDefaultMaterialDocument()), { scene, name: "direct-dispose", onLinkError });
    if (!result.ok) throw new Error(result.diagnostics.map((row) => row.message).join(", "));
    await result.ready;
    // Babylon's own teardown, or a harness, never goes through the compiler's dispose.
    result.material.dispose();
    const log = "FRAGMENT SHADER ERROR: 0:3: syntax error";
    const effect = { name: { vertex: `nodeMaterial${result.material.buildId}` }, getCompilationError: () => log } as unknown as Effect;
    scene.getEngine().onEffectErrorObservable.notifyObservers({ effect, errors: log });
    expect(onLinkError).not.toHaveBeenCalled();
  });

  it("builds its own program once the shared one failed to link, even while a material still uses it", async () => {
    const scene = host();
    const compile = (name: string) => {
      const result = compileMaterialPlan(planFor(createDefaultMaterialDocument()), { scene, name: "shared-program", onLinkError: vi.fn() });
      if (!result.ok) throw new Error(`${name}: ${result.diagnostics.map((row) => row.message).join(", ")}`);
      disposers.push(() => result.material.dispose());
      return result;
    };
    const first = compile("first");
    const second = compile("second");
    await Promise.all([first.ready, second.ready]);
    expect(second.material.buildId).toBe(first.material.buildId);
    const log = "VERTEX SHADER ERROR: 0:3: too many varying variables";
    const effect = { name: { vertex: `nodeMaterial${first.material.buildId}` }, getCompilationError: () => log } as unknown as Effect;
    scene.getEngine().onEffectErrorObservable.notifyObservers({ effect, errors: log });
    // Neither material was disposed, as when their owner has not retired them yet; a new one still must not adopt the
    // dead program, which the Engine would hand it without reporting anything.
    const third = compile("third");
    await third.ready;
    expect(third.material.buildId).not.toBe(first.material.buildId);
  });

  it("warms a Material that is still building in the task that ends its build, without waiting for a compile poll", async () => {
    const scene = host();
    const mesh = MeshBuilder.CreateBox("box", {}, scene);
    disposers.push(() => mesh.dispose());
    // A Scene's first unlit Material of a kind, as a new Scene Layer's first text makes it: its blocks' code is loading.
    const material = unlitMaterial(scene, { role: "world", textured: true, backFaceCulling: false, fog: true });
    mesh.material = material;
    expect(material.buildIsInProgress).toBe(true);
    const compile = vi.spyOn(material, "forceCompilationAsync");
    // No timer fires: Babylon's compile poll (16 ms) would be the only thing left to notice the build.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      let warmed = false;
      const warming = prewarmMaterial(material, mesh).then(() => { warmed = true; });
      for (let turn = 0; turn < 200 && !warmed; turn += 1) await new Promise<void>((resolve) => setImmediate(resolve));
      expect(material.buildIsInProgress).toBe(false);
      expect(warmed).toBe(true);
      expect(compile).toHaveBeenCalledTimes(1);
      await warming;
    } finally {
      vi.useRealTimers();
    }
  });

  // Without KHR_parallel_shader_compile one of Babylon's compile polls links the effect before it returns, and a
  // plain 4 s timer then fires overdue, ahead of the next poll.
  describe("prewarmMaterial while the thread is held", () => {
    afterEach(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
    });

    /** A mesh whose compile never settles until `compiled()`. */
    function pendingCompile() {
      const scene = host();
      const result = compileMaterialPlan(planFor(createDefaultMaterialDocument()), { scene, name: "held-prewarm" });
      if (!result.ok) throw new Error(result.diagnostics.map((row) => row.message).join(", "));
      disposers.push(() => result.material.dispose());
      const mesh = MeshBuilder.CreateBox("box", {}, scene);
      disposers.push(() => mesh.dispose());
      mesh.material = result.material;
      let compiled!: () => void;
      vi.spyOn(result.material, "forceCompilationAsync").mockReturnValue(new Promise<void>((resolve) => { compiled = resolve; }));
      const clock = installTimerClock();
      let outcome = "pending";
      prewarmMaterial(result.material, mesh).then(
        () => { outcome = "ready"; },
        (error: Error) => { outcome = error.message; },
      );
      const effects = (scene.getEngine() as unknown as { _compiledEffects: Record<string, unknown> })._compiledEffects;
      /** Another shader variant finishes compiling on the Engine. */
      const finishShader = (key: string) => { effects[key] = { isReady: () => true, getCompilationError: () => "" }; };
      return { clock, outcome: () => outcome, compiled: () => compiled(), finishShader, material: result.material, mesh };
    }

    it("waits out a compile poll that held the thread past the shader warm bound", async () => {
      const { clock, outcome, compiled } = pendingCompile();
      await vi.advanceTimersByTimeAsync(0);
      clock.hold(SCENE_SHADER_WARM_TIMEOUT_MS * 4);
      await clock.run(16);
      expect(outcome()).toBe("pending");
      compiled();
      await vi.advanceTimersByTimeAsync(0);
      expect(outcome()).toBe("ready");
    });

    it.each(["material", "mesh"] as const)("ends at once, reporting no stall, when its %s is disposed while it compiles", async (target) => {
      const pending = pendingCompile();
      await vi.advanceTimersByTimeAsync(0);
      expect(pending.outcome()).toBe("pending");

      pending[target].dispose();
      await vi.advanceTimersByTimeAsync(0);

      expect(pending.outcome()).toBe("ready");
      // Nothing is left polling for the stall.
      await pending.clock.run(2 * SCENE_SHADER_WARM_TIMEOUT_MS);
      expect(pending.outcome()).toBe("ready");
    });

    it("still reports a compile that never finishes once the credit budget is spent", async () => {
      const { clock, outcome } = pendingCompile();
      await vi.advanceTimersByTimeAsync(0);
      const held = 10_000;
      let elapsed = 0;
      while (outcome() === "pending" && elapsed < 2 * SCENE_THREAD_HELD_BUDGET_MS) {
        clock.hold(held);
        await clock.run(16);
        elapsed += held + 16;
      }
      expect(outcome()).toBe("The Material's shader took too long to compile. Simplify the Material, or reopen it.");
      expect(elapsed).toBeGreaterThan(SCENE_THREAD_HELD_BUDGET_MS);
      expect(elapsed).toBeLessThanOrEqual(SCENE_SHADER_WARM_TIMEOUT_MS + SCENE_THREAD_HELD_BUDGET_MS + held + 16);
    });

    it("reports a stall, instead of waiting for good, when a Material's build never ends", async () => {
      const scene = host();
      const result = compileMaterialPlan(planFor(createDefaultMaterialDocument()), { scene, name: "endless-build" });
      if (!result.ok) throw new Error(result.diagnostics.map((row) => row.message).join(", "));
      disposers.push(() => result.material.dispose());
      const mesh = MeshBuilder.CreateBox("box", {}, scene);
      disposers.push(() => mesh.dispose());
      mesh.material = result.material;
      // A block whose shader code never arrives leaves the build in progress and announces nothing.
      vi.spyOn(result.material, "buildIsInProgress", "get").mockReturnValue(true);
      const clock = installTimerClock();
      let outcome = "pending";
      prewarmMaterial(result.material, mesh).then(() => { outcome = "ready"; }, (error: Error) => { outcome = error.message; });
      await clock.run(SCENE_SHADER_WARM_TIMEOUT_MS - 32);
      expect(outcome).toBe("pending");
      await clock.run(64);
      expect(outcome).toBe("The Material's shader took too long to compile. Simplify the Material, or reopen it.");
    });

    // Links shorter than SCENE_THREAD_HELD_MS earn no held-thread credit; each one that finishes is progress.
    it("keeps waiting past the bound while short links keep finishing shaders on the Engine", async () => {
      const { clock, outcome, compiled, finishShader } = pendingCompile();
      await vi.advanceTimersByTimeAsync(0);
      for (let step = 0; step < 6 * SCENE_SHADER_WARM_TIMEOUT_MS / 500; step++) {
        finishShader(`linked-${step}`);
        await clock.run(500);
      }
      expect(outcome()).toBe("pending");
      compiled();
      await vi.advanceTimersByTimeAsync(0);
      expect(outcome()).toBe("ready");
    });

    it("times out within two bounds once no shader finishes", async () => {
      const { clock, outcome, finishShader } = pendingCompile();
      await vi.advanceTimersByTimeAsync(0);
      for (let step = 0; step < 10; step++) {
        finishShader(`linked-${step}`);
        await clock.run(500);
      }
      await clock.run(2 * SCENE_SHADER_WARM_TIMEOUT_MS);
      expect(outcome()).toBe("The Material's shader took too long to compile. Simplify the Material, or reopen it.");
    });
  });

  it("keeps invertY false on the compiled sampling TextureBlock", () => {
    const scene = host();
    const resolved = new Texture(null, scene, true, false);
    disposers.push(() => resolved.dispose());
    expect(resolved.invertY).toBe(false);
    const doc = createDefaultMaterialDocument();
    doc.nodes.push(
      {
        id: "tex",
        type: "param.texture",
        position: { x: 0, y: 0 },
        properties: { name: "Albedo", textureGuid: "tex-1" },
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
        id: "e-sample",
        sourceNodeId: "sample",
        sourcePinId: "rgb",
        targetNodeId: "output",
        targetPinId: "baseColor",
      },
    );
    const result = compileMaterialPlan(planFor(doc), {
      scene,
      name: "test",
      resolveTexture: (guid) => (guid === "tex-1" ? resolved : null),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) {
      throw new Error(result.diagnostics.map((row) => row.message).join(", "));
    }
    disposers.push(() => result.material.dispose());
    const sample = result.material.attachedBlocks.find(
      (block) => block instanceof TextureBlock,
    ) as TextureBlock | undefined;
    expect(sample?.texture).toBe(resolved);
    expect(sample?.texture?.invertY).toBe(false);
  });

  it("does not dispose a ResourceCache Texture when the compiled material is dropped", () => {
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
    // A real sibling checks TextureBlock dirty notifications. Connected samples
    // expose their source texture, but do not own the setter's backing texture.
    const sibling = new ShaderMaterial("sibling", scene, "color", {});
    sibling.setTexture("shared", cached!);
    const doc = createDefaultMaterialDocument();
    doc.nodes.push(
      {
        id: "tex",
        type: "param.texture",
        position: { x: 0, y: 0 },
        properties: { name: "Albedo", textureGuid: "tex-1" },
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
        id: "e-sample",
        sourceNodeId: "sample",
        sourcePinId: "rgb",
        targetNodeId: "output",
        targetPinId: "baseColor",
      },
    );
    const result = compileMaterialPlan(planFor(doc), {
      scene,
      name: "test",
      resolveTexture: (guid) => (guid === "tex-1" ? cached : null),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) {
      throw new Error(result.diagnostics.map((row) => row.message).join(", "));
    }
    expect(() => result.dispose()).not.toThrow();
    expect(sibling.hasTexture(cached!)).toBe(true);
    expect(isDisposedGpuTexture(cached!)).toBe(false);
  });

  it("inlines a material function into the same block graph", () => {
    const scene = host();
    const fn = createDefaultMaterialFunctionDocument("Tint");
    fn.nodes.push({
      id: "boost",
      type: "math.multiply",
      position: { x: 0, y: 0 },
      properties: {},
    });
    fn.edges = [
      {
        id: "e-in-boost",
        sourceNodeId: "inputs",
        sourcePinId: "in_value",
        targetNodeId: "boost",
        targetPinId: "a",
      },
      {
        id: "e-boost-out",
        sourceNodeId: "boost",
        sourcePinId: "out",
        targetNodeId: "outputs",
        targetPinId: "out_value",
      },
    ];
    const doc = createDefaultMaterialDocument();
    doc.nodes.push({
      id: "call",
      type: "function.call",
      position: { x: 0, y: 0 },
      properties: { functionGuid: "fn-tint" },
    });
    doc.edges = doc.edges.filter((edge) => edge.id !== "e-color-output");
    doc.edges.push(
      {
        id: "e-color-call",
        sourceNodeId: "baseColor",
        sourcePinId: "out",
        targetNodeId: "call",
        targetPinId: "in_value",
      },
      {
        id: "e-call-out",
        sourceNodeId: "call",
        sourcePinId: "out_value",
        targetNodeId: "output",
        targetPinId: "baseColor",
      },
    );
    const result = compileMaterialPlan(
      planFor(doc, { "fn-tint": fn }),
      { scene, name: "test" },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    disposers.push(() => result.material.dispose());
    expect(
      result.material.attachedBlocks.filter(
        (block) => block.getClassName() === "MultiplyBlock",
      ).length,
    ).toBe(1);
  });

  it("reports a diagnostic anchored to the node when a block fails", () => {
    const scene = host();
    const plan = planFor(createDefaultMaterialDocument());
    plan.operations.push({
      id: "broken",
      nodeType: "math.notARealNode",
      resolvedType: "float",
      inputs: {},
      properties: {},
      source: { nodeId: "broken", callPath: [] },
    });
    const result = compileMaterialPlan(plan, { scene, name: "test" });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0]?.nodeId).toBe("broken");
  });

  it("maps a failure inside a function back to the call node", () => {
    const scene = host();
    const plan = planFor(createDefaultMaterialDocument());
    plan.operations.push({
      id: "call/broken",
      nodeType: "math.notARealNode",
      resolvedType: "float",
      inputs: {},
      properties: {},
      source: { nodeId: "broken", callPath: ["call"], functionGuid: "fn-1" },
    });
    const result = compileMaterialPlan(plan, { scene, name: "test" });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0]?.nodeId).toBe("call");
  });

  it("disposes every block it created when the result is disposed", () => {
    const scene = host();
    const before = scene.materials.length;
    const result = compileMaterialPlan(planFor(multiplyMaterial()), {
      scene,
      name: "test",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(scene.materials.length).toBe(before + 1);
    result.dispose();
    expect(scene.materials.length).toBe(before);
  });

  it("is idempotent when disposed twice", () => {
    const scene = host();
    const result = compileMaterialPlan(planFor(multiplyMaterial()), {
      scene,
      name: "test",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    result.dispose();
    expect(() => result.dispose()).not.toThrow();
  });

  it("skips a World Position Offset add when the channel is the zero default", () => {
    const scene = host();
    const result = compileMaterialPlan(planFor(createDefaultMaterialDocument()), {
      scene,
      name: "test",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    disposers.push(() => result.material.dispose());
    expect(
      result.material.attachedBlocks.some((block) =>
        block.name.includes("worldPosOffset"),
      ),
    ).toBe(false);
  });

  it("adds a world-space offset into the clip chain for a constant lift", () => {
    const scene = host();
    const doc = createDefaultMaterialDocument();
    const output = doc.nodes.find((node) => node.type === "output.surface");
    expect(output).toBeDefined();
    output!.properties = { "default:worldPositionOffset": [0, 1, 0] };
    const result = compileMaterialPlan(planFor(doc), { scene, name: "lift" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    disposers.push(() => result.material.dispose());
    expect(
      result.material.attachedBlocks.some(
        (block) =>
          block.getClassName() === "AddBlock" &&
          block.name.includes("worldPosOffset"),
      ),
    ).toBe(true);
    const clip = result.material.attachedBlocks.find((block) =>
      block.name.endsWith("_clipPos"),
    );
    expect(clip?.inputs[0]?.isConnected).toBe(true);
  });

  it("builds a Time and Sine graph wired into World Position Offset", () => {
    const scene = host();
    const doc = createDefaultMaterialDocument();
    doc.nodes.push(
      { id: "time", type: "input.time", position: { x: 0, y: 0 }, properties: {} },
      { id: "sin", type: "math.sin", position: { x: 0, y: 0 }, properties: {} },
      {
        id: "combine",
        type: "vector.combine",
        position: { x: 0, y: 0 },
        properties: {},
      },
    );
    doc.edges.push(
      {
        id: "e-time-sin",
        sourceNodeId: "time",
        sourcePinId: "time",
        targetNodeId: "sin",
        targetPinId: "value",
      },
      {
        id: "e-sin-combine",
        sourceNodeId: "sin",
        sourcePinId: "out",
        targetNodeId: "combine",
        targetPinId: "y",
      },
      {
        id: "e-combine-wpo",
        sourceNodeId: "combine",
        sourcePinId: "xyz",
        targetNodeId: "output",
        targetPinId: "worldPositionOffset",
      },
    );
    const result = compileMaterialPlan(planFor(doc), { scene, name: "waves" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    disposers.push(() => result.material.dispose());
    const names = result.material.attachedBlocks.map((block) =>
      block.getClassName(),
    );
    expect(names).toContain("TrigonometryBlock");
    expect(
      result.material.attachedBlocks.some(
        (block) =>
          block.getClassName() === "AddBlock" &&
          block.name.includes("worldPosOffset"),
      ),
    ).toBe(true);
  });

  it("builds when World Position feeds World Position Offset", () => {
    const scene = host();
    const doc = createDefaultMaterialDocument();
    doc.nodes.push({
      id: "worldPos",
      type: "input.worldPosition",
      position: { x: 0, y: 0 },
      properties: {},
    });
    doc.edges.push({
      id: "e-world-wpo",
      sourceNodeId: "worldPos",
      sourcePinId: "position",
      targetNodeId: "output",
      targetPinId: "worldPositionOffset",
    });
    const result = compileMaterialPlan(planFor(doc), {
      scene,
      name: "fromWorld",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    disposers.push(() => result.material.dispose());
    expect(
      result.material.attachedBlocks.some(
        (block) => block.getClassName() === "VertexOutputBlock",
      ),
    ).toBe(true);
  });

  it("reads fragment World Position after WPO and lattice deformation", () => {
    const scene = host();
    const doc = createDefaultMaterialDocument();
    const output = doc.nodes.find((node) => node.type === "output.surface");
    expect(output).toBeDefined();
    output!.properties = { "default:worldPositionOffset": [0, 1, 0] };
    doc.nodes.push({
      id: "worldPos",
      type: "input.worldPosition",
      position: { x: 0, y: 0 },
      properties: {},
    });
    doc.edges = doc.edges.filter((edge) => edge.id !== "e-color-output");
    doc.edges.push({
      id: "e-world-color",
      sourceNodeId: "worldPos",
      sourcePinId: "position",
      targetNodeId: "output",
      targetPinId: "baseColor",
    });
    const result = compileMaterialPlan(planFor(doc), { scene, name: "foam" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    disposers.push(() => result.material.dispose());
    const displaced = result.material.attachedBlocks.find((block) =>
      block.name.endsWith("_worldPosDisplaced"),
    );
    const splitter = result.material.attachedBlocks.find(
      (block) => block.name === `${nodeBlockName(doc, "worldPos")}_xyz`,
    );
    expect(displaced).toBeDefined();
    expect(splitter).toBeDefined();
    const source = splitter?.inputs[0]?.connectedPoint?.ownerBlock;
    expect(source?.getClassName()).toBe("LatticeDeformerBlock");
    expect(source?.inputs.find((input) => input.name === "position")?.connectedPoint?.ownerBlock).toBe(displaced);
  });
});

it("gates optional vertex streams behind defines so meshes without them still draw", async () => {
  const scene = host();
  const result = compileMaterialPlan(planFor(createDefaultMaterialDocument()), {
    scene,
    name: "optional-attrs",
  });
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  disposers.push(() => result.material.dispose());
  expect(await result.ready).toEqual([]);
  const vertex = result.material.compiledShaders;
  // These streams must fall back to constants when a mesh does not provide
  // them, like the existing tangent/uv2 fallbacks.
  for (const attribute of ["matricesIndices", "matricesWeights"]) {
    expect(vertex).toMatch(
      new RegExp(`#if NUM_BONE_INFLUENCERS > 0\\nattribute vec4 ${attribute};`),
    );
  }
  for (const attribute of ["matricesIndicesExtra", "matricesWeightsExtra"]) {
    expect(vertex).toMatch(
      new RegExp(`#if NUM_BONE_INFLUENCERS > 4\\nattribute vec4 ${attribute};`),
    );
  }
  for (const attribute of ["world0", "world3"]) {
    expect(vertex).toMatch(
      new RegExp(`#ifdef INSTANCES\\nattribute vec4 ${attribute};`),
    );
  }
});

describe("User Interface Materials", () => {
  function uiDocument(edit: (doc: MaterialDocument) => void = () => {}): MaterialDocument {
    const doc = createDefaultMaterialDocument("Widget", "ui");
    edit(doc);
    return doc;
  }
  async function compileUi(doc: MaterialDocument, overlay = false, scene = host(), name = "widget") {
    const result = compileMaterialPlan(planFor(doc), { scene, name, overlay });
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    disposers.push(() => result.dispose());
    expect(await result.ready).toEqual([]);
    return result.material;
  }
  const wireUi = (doc: MaterialDocument, source: string, sourcePin: string, target: string, targetPin: string) => {
    doc.edges = doc.edges.filter((edge) => !(edge.targetNodeId === target && edge.targetPinId === targetPin));
    doc.edges.push({ id: `${source}-${sourcePin}-${target}-${targetPin}`, sourceNodeId: source, sourcePinId: sourcePin, targetNodeId: target, targetPinId: targetPin });
  };

  it.each([["translucent", Constants.ALPHA_COMBINE], ["additive", Constants.ALPHA_ADD]] as const)(
    "draws a %s one blended from both sides, unlit and unfogged, times its component's tint",
    async (blendMode, alphaMode) => {
      const scene = host();
      scene.fogMode = Scene.FOGMODE_LINEAR;
      const material = await compileUi(uiDocument((doc) => { doc.blendMode = blendMode; }), false, scene);
      expect(material.metadata.materialDomain).toBe("ui");
      expect({ alphaMode: material.alphaMode, transparency: material.transparencyMode, culling: material.backFaceCulling, prePass: material.needDepthPrePass })
        .toEqual({ alphaMode, transparency: Material.MATERIAL_ALPHABLEND, culling: false, prePass: false });
      const blocks = material.attachedBlocks;
      expect(blocks.some((block) => block instanceof HapticLightingBlock || block instanceof SceneFogBlock || block instanceof ImageProcessingBlock)).toBe(false);
      expect(material.compiledShaders).not.toContain("CalcFogFactor(");
      // Colour and Opacity each times the style's, on the fragment output; the colour is linear there, so the tint is too.
      const style = blocks.find((block): block is OverlayStyleBlock => block instanceof OverlayStyleBlock)!;
      const output = blocks.find((block): block is FragmentOutputBlock => block instanceof FragmentOutputBlock)!;
      const styledBy = (point: NodeMaterialConnectionPoint) => {
        const multiply = point.connectedPoint?.ownerBlock;
        return multiply instanceof MultiplyBlock ? multiply.right.connectedPoint : null;
      };
      expect([styledBy(output.rgb), styledBy(output.a)]).toEqual([style.linearRgb, style.alpha]);
      expect(material.compiledShaders).toMatch(/ = toLinearSpace\(\w*(?:overlayVisualTint|[tT]int)\w*\.rgb\);/);
    },
  );

  it("compiles the same with or without the library's overlay option", async () => {
    const doc = uiDocument((doc) => {
      doc.nodes.push({ id: "panel", type: "ui.roundedRectangle", position: { x: 0, y: 0 }, properties: {} });
      wireUi(doc, "panel", "fill", "output", "opacity");
    });
    const [plain, overlay] = [await compileUi(doc, false), await compileUi(doc, true)];
    expect(overlay.compiledShaders).toBe(plain.compiledShaders);
    expect([overlay.alphaMode, overlay.transparencyMode, overlay.backFaceCulling, isDrawBatchMaterial(overlay)])
      .toEqual([plain.alphaMode, plain.transparencyMode, plain.backFaceCulling, isDrawBatchMaterial(plain)]);
  });

  it("shows a picked Color as a Scene Layer's unlit surface does, and leaves it linear for a Scene Linear display stage", async () => {
    const scene = host();
    scene.setTransformMatrix(Matrix.Identity(), Matrix.Identity());
    const picked = [0.5, 0.25, 0.75];
    const ui = await compileUi(uiDocument((doc) => { doc.nodes.find((node) => node.id === "color")!.properties.value = picked; }), true, scene);
    const surfaceDoc = createDefaultMaterialDocument("Overlay surface");
    surfaceDoc.shadingModel = "unlit";
    surfaceDoc.nodes.find((node) => node.id === "baseColor")!.properties.value = picked;
    const surface = await compileUi(surfaceDoc, true, scene, "surface");
    const encodings = async (material: Material) => {
      const mesh = MeshBuilder.CreatePlane(`${material.name}-plane`, {}, scene);
      mesh.material = material;
      // A new frame: readiness is cached per render id.
      scene.incrementRenderId();
      await material.forceCompilationAsync(mesh);
      const subMesh = mesh.subMeshes![0]!;
      expect(material.isReadyForSubMesh(mesh, subMesh)).toBe(true);
      const defines = subMesh.effect!.defines;
      mesh.dispose();
      return (defines.match(/^#define (IMAGEPROCESSING|CONVERTTOGAMMA|CONVERTTOLINEAR)\d*$/gm) ?? []).map((define) => define.replace(/\d+$/, ""));
    };
    // Both write the colour's linear value into their Material record (the Color node's sRGB pick, decoded) and encode
    // it once with the same conversion: the screen shows the pick.
    const colorBlock = (material: NodeMaterial) =>
      material.attachedBlocks.find((block): block is MaterialRecordReadBlock => block instanceof MaterialRecordReadBlock && block.convertToLinearSpace)!;
    const linear = slotData(colorBlock(ui)).slice(0, 3);
    expect(linear).not.toEqual(picked);
    expect(slotData(colorBlock(surface)).slice(0, 3)).toEqual(linear);
    expect(await encodings(ui)).toEqual(["#define CONVERTTOGAMMA"]);
    expect(await encodings(ui)).toEqual(await encodings(surface));
    // The editor's Scene Layer tab and the Material preview may have a Scene Linear display stage, which encodes once.
    scene.imageProcessingConfiguration.applyByPostProcess = true;
    expect(await encodings(ui)).toEqual([]);
  });

  it("batches one that reads its element and the screen, and keeps one with Custom GLSL out", async () => {
    const elementAndScreen = uiDocument((doc) => {
      doc.nodes.push(
        { id: "element", type: "input.ui", position: { x: 0, y: 0 }, properties: {} },
        { id: "sum", type: "math.add", position: { x: 0, y: 0 }, properties: {} },
        { id: "total", type: "math.add", position: { x: 0, y: 0 }, properties: {} },
        { id: "panel", type: "ui.roundedRectangle", position: { x: 0, y: 0 }, properties: {} },
      );
      wireUi(doc, "element", "screenSize", "sum", "a");
      wireUi(doc, "element", "screenPosition", "sum", "b");
      wireUi(doc, "sum", "out", "total", "a");
      wireUi(doc, "element", "screenUv", "total", "b");
      wireUi(doc, "total", "out", "output", "color");
      wireUi(doc, "panel", "fill", "output", "opacity");
    });
    for (const overlay of [false, true]) {
      const material = await compileUi(elementAndScreen, overlay);
      // The screen size is bound (the render target's, the same for every member); the element's size is derived.
      expect(material.compiledShaders).toMatch(/uniform vec2 \w*screenSize\w*;/);
      expect(material.compiledShaders).toContain("dFdx(");
      expect({ bounded: isBoundedMaterial(material), batches: isDrawBatchMaterial(material), text: isDrawBatchTextMaterial(material) })
        .toEqual({ bounded: true, batches: true, text: false });
    }
    const custom = await compileUi(uiDocument((doc) => {
      doc.nodes.push({ id: "glsl", type: "custom.glsl", position: { x: 0, y: 0 }, properties: newCustomGlslProperties() });
      wireUi(doc, "color", "out", "glsl", "a");
      wireUi(doc, "glsl", "out", "output", "color");
    }), true);
    expect([isBoundedMaterial(custom), isDrawBatchMaterial(custom)]).toEqual([false, false]);
  });
});
