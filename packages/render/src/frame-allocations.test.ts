import { afterEach, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { MultiMaterial } from "@babylonjs/core/Materials/multiMaterial";
import { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import type { Effect } from "@babylonjs/core/Materials/effect";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import type { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import "@babylonjs/core/Meshes/instancedMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { readActorSlotInto } from "@haptic/bridge";
import { FrameMap, FrameSet, KeptRotation, KeptVector, parseLayerComponentProperties, type RenderTransform2D } from "@haptic/core";
import { createDefaultMaterialDocument, lowerMaterialDocument } from "@haptic/shader-graph";
import { createDynamicRuntimeMesh, hasRevisionTrackedDynamicMesh } from "./dynamic-runtime-mesh";
import { compileMaterialPlan } from "./material-compiler";
import { bindDrawBatchTextures } from "./draw-batch-world-block";
import { LayerComponentQuad } from "./layer-component-hosts";
import { overlayClipPixels, PassClipPixels } from "./overlay-layout-render";
import { memberLevel } from "./model-lod";
import { mayReflectNow } from "./reflective-materials";
import { journalFollows } from "./render-change-journal";
import { setNodeRenderTransform, syncSceneRenderTransforms } from "./render-transform";
import { screenShadowsPlaceholder } from "./screen-shadows";
import { hasStockVertexStage, registerCacheableShadowMaterial } from "./shadow-material-policy";
import { unlitMaterial } from "./unlit-material";
import { createUIControl2DMesh, uiControl2DMesh } from "./ui-controls2d-mesh";
import { allocatedBytesPerCall } from "@haptic/test-kit/allocated-bytes";

const engines: NullEngine[] = [];
afterEach(() => { for (const engine of engines.splice(0)) engine.dispose(); });

function sceneOf(): Scene {
  const engine = new NullEngine();
  engines.push(engine);
  return new Scene(engine);
}

function drawn() {
  const scene = sceneOf(), mesh = MeshBuilder.CreateBox("box", {}, scene);
  mesh.material = new StandardMaterial("material", scene);
  return { scene, mesh };
}

/**
 * Asked of every mesh, caster or lit draw of a pass, by what makes a subject it has not met. A game asks for new subjects
 * between the known ones, and V8 leaves out the allocations of a branch it never saw run: so the test does too, once V8
 * has begun to note the branches taken. An object is 16 bytes at least; the bound leaves room for the process's own work.
 */
const asked = <T>(name: string, subjects: (scene: Scene) => () => T, ask: (subject: T) => unknown) =>
  ({ name, start: () => { const next = subjects(sceneOf()); return () => { const subject = next(); return () => { ask(subject); }; }; } });
it.each([
  asked("whether a mesh of several Materials reflects", (scene) => () => {
    const mesh = new Mesh("box", scene), material = new MultiMaterial("several", scene);
    material.subMaterials.push(new StandardMaterial("one", scene), new StandardMaterial("other", scene));
    mesh.material = material;
    return mesh;
  }, mayReflectNow),
  asked("whether the change log follows a node", (scene) => () => new (class extends Mesh {})("own", scene), journalFollows),
  asked("a pool member's level", (scene) => {
    const source = MeshBuilder.CreateBox("box", {}, scene);
    return () => source.createInstance("instance");
  }, memberLevel),
  asked("whether a compiled Material moves vertices", (scene) => () => {
    const material = new NodeMaterial("graph", scene);
    registerCacheableShadowMaterial(material);
    return material;
  }, hasStockVertexStage),
  asked("the texture a pass without screen shadows binds", () => sceneOf, screenShadowsPlaceholder),
])("answers $name without allocating", ({ start }) => {
  const subject = start(), known = subject();
  for (let call = 0; call < 500; call++) known();
  for (let fresh = 0; fresh < 30; fresh++) subject()();
  expect(allocatedBytesPerCall(known)).toBeLessThan(4);
});

const KINDS = [VertexBuffer.PositionKind, VertexBuffer.NormalKind, VertexBuffer.UVKind];

it("tells a runtime's own mesh by the data it still holds, without allocating", () => {
  const { scene, mesh } = drawn();
  const data = (length: number) => ({ offset: 0, data: new Float32Array(length).fill(1) });
  const own = createDynamicRuntimeMesh(scene, "own", { meshId: 1, update: { revision: 1, reset: true, vertexCount: 3, indexCount: 3,
    positions: data(9), normals: data(9), uvs: data(6), indices: new Uint32Array([0, 1, 2]), bounds: { min: [0, 0, 0], max: [1, 1, 1] } } });
  expect(hasRevisionTrackedDynamicMesh(mesh)).toBe(false);
  expect(hasRevisionTrackedDynamicMesh(own)).toBe(true);
  // Beyond what Babylon allocates to hand out the data, which is nothing but under a coverage run.
  const babylon = allocatedBytesPerCall(() => { for (let kind = 0; kind < KINDS.length; kind++) own.getVerticesData(KINDS[kind]!); own.getIndices(); });
  expect(allocatedBytesPerCall(() => { hasRevisionTrackedDynamicMesh(own); }) - babylon).toBeLessThan(4);
  // The last of its channels, so every one is compared.
  own.setVerticesData(VertexBuffer.UVKind, new Float32Array(6));
  expect(hasRevisionTrackedDynamicMesh(own)).toBe(false);
});

it("asks whether a graph Material is ready without allocating once it is, and each of its blocks until then", async () => {
  const { scene, mesh } = drawn();
  const lowered = lowerMaterialDocument(createDefaultMaterialDocument());
  if (!lowered.ok) throw new Error("The default Material does not lower");
  const compiled = compileMaterialPlan(lowered.plan, { scene, name: "graph" });
  if (!compiled.ok) throw new Error("The default Material does not compile");
  const { material } = compiled, [subMesh] = mesh.subMeshes;
  mesh.material = material;
  await compiled.ready;
  const blocks = (material as unknown as { _sharedData: { blockingBlocks: { isReady(): boolean }[] } })._sharedData.blockingBlocks;
  const asked: string[] = [], block = (name: string, ready: boolean) => ({ isReady: () => { asked.push(name); return ready; } });
  const late = block("late", false);
  blocks.push(block("first", true), late, block("after", true));
  expect(material.isReadyForSubMesh(mesh, subMesh!)).toBe(false);
  expect(asked).toEqual(["first", "late"]);
  late.isReady = () => true;
  await material.forceCompilationAsync(mesh);
  expect(material.isReadyForSubMesh(mesh, subMesh!)).toBe(true);
  expect(allocatedBytesPerCall(() => { material.isReadyForSubMesh(mesh, subMesh!); })).toBeLessThan(4);
});

it("evaluates and lists a source without allocating, with its instances and once they are gone", () => {
  const scene = sceneOf(), source = MeshBuilder.CreateBox("source", {}, scene), instance = source.createInstance("instance");
  type Lists = {
    _registerInstanceForRenderId(instance: InstancedMesh, renderId: number): void;
    _preActivateForIntermediateRendering(renderId: number): void;
    _getInstancesRenderList(subMeshId: number): { visibleInstances: (InstancedMesh[] | null)[] };
  };
  const lists = source as unknown as Lists;
  lists._registerInstanceForRenderId(instance, scene.getRenderId());
  const pass = () => { lists._preActivateForIntermediateRendering(scene.getRenderId()); return lists._getInstancesRenderList(0).visibleInstances[0]!.length; };
  expect(pass()).toBe(1);
  expect(allocatedBytesPerCall(pass)).toBeLessThan(4);
  // Each pass has a render id of its own.
  const later = () => { scene.incrementRenderId(); return pass(); };
  expect(later()).toBe(0);
  expect(allocatedBytesPerCall(later)).toBeLessThan(4);
});

it("works an unlit draw's defines out without allocating: no unlit Material is frozen, so each of its draws asks in every frame", async () => {
  const { scene, mesh } = drawn(), [subMesh] = mesh.subMeshes;
  const material = unlitMaterial(scene, { textured: true, backFaceCulling: false, fog: true, role: "world" });
  mesh.material = material;
  await vi.waitFor(() => { scene.incrementRenderId(); expect(material.isReadyForSubMesh(mesh, subMesh!)).toBe(true); });
  type Block = { getClassName(): string; prepareDefines(defines: unknown, material: NodeMaterial, mesh: Mesh, instances: boolean, subMesh: unknown): void };
  const blocks = (material as unknown as { _sharedData: { blocksWithDefines: Block[] } })._sharedData.blocksWithDefines;
  const allocating = blocks.filter((block) => allocatedBytesPerCall(() => { block.prepareDefines(subMesh!.materialDefines, material, mesh, false, subMesh); }, 500) >= 4);
  expect(blocks.map((block) => block.getClassName())).toContain("DrawBatchWorldBlock");
  expect(allocating.map((block) => block.getClassName())).toEqual([]);
});

it("fills, visits and empties a frame's own set and map in the room they keep", () => {
  const keys = Array.from({ length: 100 }, () => ({})), set = new FrameSet<object>(), map = new FrameMap<object, object>();
  let met = 0;
  const frame = () => {
    for (const key of keys) { set.add(key); map.set(key, key); }
    for (const key of set) if (map.get(key)) met += 1;
    set.clear();
    map.clear();
  };
  // Each visit is one object; a table or list made afresh for the 200 entries would be thousands of bytes.
  expect(allocatedBytesPerCall(frame, 200)).toBeLessThan(200);
  expect(met).toBeGreaterThan(0);
});

it("reads a snapshot's rows into places of their own shape, so no literal elsewhere has their numbers allocated", () => {
  // What any `{ x, y, z }` in the program may hold.
  const others = [{ x: null, y: undefined, z: {} }, { x: null, y: "", z: undefined, w: {} }];
  const buffer = new Float32Array(16 + 300 * 16).map((_, index) => index * 0.31);
  const rows = Array.from({ length: 300 }, () => ({ slotId: 0, position: new KeptVector(), rotation: new KeptRotation(), scale: new KeptVector(1, 1, 1), flags: 0 }));
  let at = 0;
  // A row's ten numbers are 120 bytes when each is allocated.
  expect(allocatedBytesPerCall(() => { readActorSlotInto(buffer, at % 300, rows[at % 300]!); at += 1; })).toBeLessThan(40);
  expect(others).toHaveLength(2);
});

it("finds a texture's matrix again and leaves a Scene's cameras unset without allocating, as every frame asks", () => {
  const scene = sceneOf(), texture = RawTexture.CreateRGBATexture(new Uint8Array(4), 1, 1, scene);
  texture.uScale = 2;
  texture.getTextureMatrix();
  expect(allocatedBytesPerCall(() => { texture.getTextureMatrix(); })).toBeLessThan(4);
  expect(allocatedBytesPerCall(() => { scene.activeCameras = null; })).toBeLessThan(4);
});

it("turns and scales a node by its render transform in every frame without an object for it", () => {
  const scene = sceneOf(), node = MeshBuilder.CreatePlane("turned", { size: 2 }, scene), part = MeshBuilder.CreatePlane("part", {}, scene), gone = MeshBuilder.CreatePlane("gone", {}, scene);
  part.parent = node;
  gone.dispose();
  const sources = [part, gone], transform = { translation: [3, 4], rotation: 30, scale: [2, 1], shear: [5, 0], pivot: [0.25, 0.5] } satisfies RenderTransform2D;
  setNodeRenderTransform(node, { actor: transform, component: { ...transform, rotation: -10 }, actorRectSources: () => sources });
  // The lists, rectangle and affine it once made took 584 bytes.
  expect(allocatedBytesPerCall(() => { syncSceneRenderTransforms(scene); })).toBeLessThan(16);
});

it("keeps a Layer Component's quad under its node in every frame for the numbers of its place alone", () => {
  const scene = sceneOf(), node = MeshBuilder.CreateBox("node", {}, scene), quad = new LayerComponentQuad(scene, "quad");
  const host = parseLayerComponentProperties({ sceneLayerGuid: "hud", space: "world", drawSize: [400, 200] }), texture = new RenderTargetTexture("canvas", 4, scene);
  const sync = () => { quad.sync(node, host as never, texture, true, null); };
  sync();
  const material = quad.mesh.material;
  // Its Material's key and values, put together again in each frame, took 248 bytes.
  expect(allocatedBytesPerCall(sync)).toBeLessThan(16);
  expect(quad.mesh.material).toBe(material);
  quad.sync(node, { ...host, blendMode: "opaque" } as never, texture, true, null);
  expect(quad.mesh.material).not.toBe(material);
});

it("binds a draw batch's textures and measures a clip a pass without allocating", () => {
  const scene = sceneOf(), own = new RawTexture(new Uint8Array(4), 1, 1, 5, scene);
  scene.activeCamera = new FreeCamera("camera", Vector3.Zero(), scene);
  const names = new Set<string>(), effect = { setTexture: (name: string) => { names.add(name); } } as unknown as Effect, textures = [own, null, own, own];
  expect(allocatedBytesPerCall(() => { bindDrawBatchTextures(effect, "sampler", textures, own, own); })).toBeLessThan(4);
  expect([...names]).toEqual(["sampler", "samplerBatch1", "samplerBatch2", "samplerBatch3"]);
  const clips = new PassClipPixels(), clip = { x: 0.3, y: 0.7, width: 2.3, height: 1.1 };
  const measured = clips.of(scene, clip, 100, 100);
  // By itself and in a pass alike: no fraction goes through a call or a field on the way, which V8 makes an object of where it does not inline the call.
  const into = { x: 0, y: 0, width: 0, height: 0 };
  expect(allocatedBytesPerCall(() => { overlayClipPixels(scene, clip, into); })).toBeLessThan(4);
  expect(allocatedBytesPerCall(() => { clips.begin(); clips.of(scene, clip, 100, 100); })).toBeLessThan(4);
  expect(clips.of(scene, clip, 100, 100)).toBe(measured);
});

it("gives a control another value, as a game may in every tick, without making its parts' names, options and keys again", () => {
  const classId = "2DProgressBarComponent", sources = Array.from({ length: 50 }, (_, at) => ({ classId, properties: { value: at / 50 } }));
  const mesh = createUIControl2DMesh(sceneOf(), "meter", sources[0]!), fill = mesh.getChildMeshes().find(({ name }) => name === "meter:fill")!;
  // Counted: with coverage on, V8 puts half as much again on the heap for the same work.
  const made = [vi.spyOn(JSON, "stringify"), vi.spyOn(Object, "fromEntries")];
  for (const source of sources) uiControl2DMesh(mesh)!.update(source);
  const calls = made.map((spy) => spy.mock.calls.length);
  for (const spy of made) spy.mockRestore();
  expect(calls).toEqual([0, 0]);
  // And in bytes, far above what its own properties take in any V8, for what another route would make: it was 12,000.
  let at = 0;
  expect(allocatedBytesPerCall(() => { uiControl2DMesh(mesh)!.update(sources[at++ % 50]!); }, 500)).toBeLessThan(8_000);
  uiControl2DMesh(mesh)!.update(sources[25]!);
  expect(fill.scaling.x).toBeCloseTo(200);
});
