import { afterEach, describe, expect, it, vi } from "vitest";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Skeleton } from "@babylonjs/core/Bones/skeleton";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { MorphTargetManager } from "@babylonjs/core/Morph/morphTargetManager";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Scene } from "@babylonjs/core/scene";
import { Effect } from "@babylonjs/core/Materials/effect";
import type { Material } from "@babylonjs/core/Materials/material";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import { ObjectRenderer } from "@babylonjs/core/Rendering/objectRenderer";
import { parseMirrorProperties } from "@haptic/core";
import { createDefaultMaterialDocument, lowerMaterialDocument, type MaterialDocument } from "@haptic/shader-graph";
import { isDisposedNodeMaterial } from "./gpu-resource-live";
import { setLatticeBinding, setMeshWindingTurned } from "./lattice-deformer-binding";
import { createMirrorSurfaceMesh } from "./mirrors";
import { acquireAuthoredOutlineVariant, compileMaterialPlan } from "./material-compiler";
import { markSceneReadinessDirty } from "./scene-readiness-signal";
import { SharedOutlineOwner } from "./shared-outline";
import { SharedOutlineMaskRenderer } from "./shared-outline-mask";
import { registerSharedOutlineShaders } from "./shared-outline-shaders";
import { setOutlineContribution } from "./test-support/shared-outline-contributions";

afterEach(() => vi.restoreAllMocks());

it("retains a live instance mask program across pruning and releases it with its owner", async () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const camera = new FreeCamera("camera", new Vector3(0, 0, -4), scene);
  scene.activeCamera = camera;
  const source = MeshBuilder.CreateBox("source", {}, scene);
  const instance = source.createInstance("actor");
  const owner = SharedOutlineOwner.forScene(scene), view = owner.createView("test");
  setOutlineContribution(view, "actor", { kind: "component", targets: [{ key: "actor", meshes: [instance] }],
    color: [1, 0, 0], width: 1 });
  registerSharedOutlineShaders();
  const objects = new ObjectRenderer("mask", scene);
  objects.activeCamera = camera;
  objects.renderList = [instance];
  const mask = new SharedOutlineMaskRenderer(objects, view, "strict");
  try {
    objects.isReadyForRendering(80, 64);
    const subMesh = instance.subMeshes![0]!;
    const wrapper = subMesh._getDrawWrapper(objects.renderPassId)!;
    const effect = wrapper.effect!;
    expect(effect).toBeTruthy();
    // The GPU compiler is the external boundary: keep this program pending
    // across repeated preparation/cleanup, as native parallel WebGL does.
    const readiness = vi.spyOn(effect, "isReady").mockReturnValue(false);
    for (let attempt = 0; attempt < 3; attempt++) {
      mask.prune();
      expect(subMesh._getDrawWrapper(objects.renderPassId)).toBe(wrapper);
      expect(effect.isDisposed).toBe(false);
      expect(objects.isReadyForRendering(80, 64)).toBe(false);
    }
    readiness.mockRestore();
    expect(objects.isReadyForRendering(80, 64)).toBe(true);
    instance.dispose();
    mask.prune();
    await mask.whenReleased();
    expect(subMesh._getDrawWrapper(objects.renderPassId)).toBeUndefined();
  } finally {
    mask.dispose(); objects.dispose(); view.dispose();
    await owner.whenReleased();
    scene.dispose(); engine.dispose();
  }
});

it("masks a Mirror surface with the built-in mirror material as opaque coverage", async () => {
  // The mask pass prepares every mesh it draws, not only outlined ones, so a scene with outlines and a Mirror loads.
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const camera = new FreeCamera("camera", new Vector3(0, 0, -4), scene);
  scene.activeCamera = camera;
  const outlined = MeshBuilder.CreateBox("actor", {}, scene);
  const mirror = createMirrorSurfaceMesh(scene, "mirror", parseMirrorProperties({ width: 2, height: 2 }));
  const owner = SharedOutlineOwner.forScene(scene), view = owner.createView("test");
  setOutlineContribution(view, "actor", { kind: "component", targets: [{ key: "actor", meshes: [outlined] }],
    color: [1, 0, 0], width: 1 });
  registerSharedOutlineShaders();
  const objects = new ObjectRenderer("mask", scene);
  objects.activeCamera = camera;
  objects.renderList = [outlined, mirror];
  const mask = new SharedOutlineMaskRenderer(objects, view, "strict");
  try {
    expect(objects.isReadyForRendering(80, 64)).toBe(true);
    const defines = mirror.subMeshes[0]!._getDrawWrapper(objects.renderPassId)?.defines;
    expect(defines).toBeTypeOf("string");
    expect(defines).not.toContain("ALPHATEST");
  } finally {
    mask.dispose(); objects.dispose(); view.dispose();
    await owner.whenReleased();
    scene.dispose(); engine.dispose();
  }
});

it("outlines the whole geometry of a User Interface Material, which has no outline variant, and says so once", async () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const camera = new FreeCamera("camera", new Vector3(0, 0, -4), scene);
  scene.activeCamera = camera;
  const lowered = lowerMaterialDocument(createDefaultMaterialDocument("Panel", "ui"));
  if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
  const ui = compileMaterialPlan(lowered.plan, { scene, name: "panel ui" });
  if (!ui.ok) throw new Error(JSON.stringify(ui.diagnostics));
  expect(await ui.ready).toEqual([]);
  expect(acquireAuthoredOutlineVariant(ui.material)).toBeUndefined();
  // A selected 2D Panel and a 2D Material visual in a Scene Layer.
  const panels = ["panel", "material"].map((name) => {
    const mesh = MeshBuilder.CreatePlane(name, { size: 1 }, scene);
    mesh.material = ui.material;
    return mesh;
  });
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const owner = SharedOutlineOwner.forScene(scene), view = owner.createView("test");
  setOutlineContribution(view, "actors", { kind: "component", targets: panels.map((mesh) => ({ key: mesh.name, meshes: [mesh] })),
    color: [1, 0, 0], width: 1 });
  registerSharedOutlineShaders();
  const objects = new ObjectRenderer("mask", scene);
  objects.activeCamera = camera;
  objects.renderList = panels;
  const mask = new SharedOutlineMaskRenderer(objects, view, "strict");
  try {
    expect(objects.isReadyForRendering(80, 64)).toBe(true);
    expect(objects.isReadyForRendering(80, 64)).toBe(true);
    // The position-only mask: the plane's rectangle, with no coverage sampling.
    const defines = panels[0]!.subMeshes[0]!._getDrawWrapper(objects.renderPassId)?.defines;
    expect(defines).toBeTypeOf("string");
    expect(defines).not.toContain("ALPHATEST");
    expect(warn.mock.calls.filter(([message]) => String(message).includes('"panel ui"'))).toHaveLength(1);
  } finally {
    mask.dispose(); objects.dispose(); view.dispose();
    await owner.whenReleased();
    ui.dispose(); scene.dispose(); engine.dispose();
  }
});

it("revalidates coverage edited after a drawn mask pass for readiness and the next pass", async () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const camera = new FreeCamera("camera", new Vector3(0, 0, -4), scene);
  scene.activeCamera = camera;
  const source = MeshBuilder.CreateBox("source", {}, scene);
  const material = new StandardMaterial("coverage", scene);
  source.material = material;
  const instance = source.createInstance("actor");
  const owner = SharedOutlineOwner.forScene(scene), view = owner.createView("test");
  setOutlineContribution(view, "actor", { kind: "component", targets: [{ key: "actor", meshes: [instance] }],
    color: [1, 0, 0], width: 1 });
  registerSharedOutlineShaders();
  const objects = new ObjectRenderer("mask", scene);
  objects.activeCamera = camera;
  objects.renderList = [instance];
  owner.registerRenderPass(objects.renderPassId);
  const mask = new SharedOutlineMaskRenderer(objects, view, "strict");
  // As FrameGraph object passes: a fresh render id and intermediate rendering.
  const render = () => {
    scene.incrementRenderId(); scene._intermediateRendering = true;
    objects.prepareRenderList(); objects.initRender(80, 64); objects.render(); objects.finishRender();
    scene._intermediateRendering = false;
  };
  const defines = (subMesh: SubMesh) => subMesh._getDrawWrapper(objects.renderPassId)?.defines;
  try {
    expect(objects.isReadyForRendering(80, 64)).toBe(true);
    render();
    // The instance is probed; its source submesh is what the pass submits.
    const probed = instance.subMeshes![0]!, drawn = source.subMeshes[0]!;
    expect(defines(drawn)).toBeTypeOf("string");
    expect(defines(drawn)).not.toContain("ALPHATEST");
    const texture = RawTexture.CreateRGBATexture(new Uint8Array(4), 1, 1, scene);
    texture.hasAlpha = true;
    texture.getInternalTexture()!.isReady = true; // NullEngine never completes raw uploads.
    material.diffuseTexture = texture;
    // A between-frame probe follows the last mask pass without a new render id.
    objects.isReadyForRendering(80, 64);
    expect(defines(probed)).toContain("#define ALPHATEST");
    render();
    expect(defines(drawn)).toContain("#define ALPHATEST");
  } finally {
    mask.dispose(); objects.dispose(); view.dispose();
    await owner.whenReleased();
    scene.dispose(); engine.dispose();
  }
});

it("draws nearer by a small offset, added to the Material's own, only over a depth seeded from the scene's", async () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const camera = new FreeCamera("camera", new Vector3(0, 0, -4), scene);
  scene.activeCamera = camera;
  const member = MeshBuilder.CreateBox("member", {}, scene);
  const material = new StandardMaterial("decal", scene);
  material.zOffset = 2; material.zOffsetUnits = 3;
  member.material = material;
  const owner = SharedOutlineOwner.forScene(scene), view = owner.createView("test");
  setOutlineContribution(view, "member", { kind: "component", targets: [{ key: "member", meshes: [member] }], color: [1, 0, 0], width: 1 });
  registerSharedOutlineShaders();
  const objects = new ObjectRenderer("mask", scene);
  objects.activeCamera = camera;
  objects.renderList = [member];
  owner.registerRenderPass(objects.renderPassId);
  const mask = new SharedOutlineMaskRenderer(objects, view, "strict");
  const state = vi.spyOn(engine, "setState");
  /** The polygon offset (slope factor, units) of the mask pass's draw. */
  const offsets = () => {
    state.mockClear();
    scene.incrementRenderId(); scene._intermediateRendering = true;
    objects.prepareRenderList(); objects.initRender(80, 64); objects.render(); objects.finishRender();
    scene._intermediateRendering = false;
    expect(state).toHaveBeenCalledTimes(1);
    return [state.mock.calls[0]![1], state.mock.calls[0]![6]];
  };
  try {
    expect(objects.isReadyForRendering(80, 64)).toBe(true);
    // Its own depth, drawn by its own occluders: the Material's offsets as they are.
    expect(offsets()).toEqual([2, 3]);
    // Over the scene's depth the outlined mesh is there already, at the depth this program computes again.
    mask.overSceneDepth = true;
    expect(offsets()).toEqual([1, -1]);
  } finally {
    mask.dispose(); objects.dispose(); view.dispose();
    await owner.whenReleased();
    scene.dispose(); engine.dispose();
  }
});

it("releases the authored coverage variants of pruned and disposed mask programs", async () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const camera = new FreeCamera("camera", new Vector3(0, 0, -4), scene);
  scene.activeCamera = camera;
  const lowered = lowerMaterialDocument(createDefaultMaterialDocument());
  if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
  const authored = compileMaterialPlan(lowered.plan, { scene, name: "authored" });
  if (!authored.ok) throw new Error(JSON.stringify(authored.diagnostics));
  expect(await authored.ready).toEqual([]);
  const meshes = ["a", "b"].map((name) => {
    const mesh = MeshBuilder.CreateBox(name, {}, scene);
    mesh.material = authored.material;
    return mesh;
  });
  // A consumer outside the pass shares the same reference-counted variant.
  const outside = acquireAuthoredOutlineVariant(authored.material)!;
  expect(await outside.compiled.ready).toEqual([]);
  const owner = SharedOutlineOwner.forScene(scene), view = owner.createView("test");
  setOutlineContribution(view, "actors", { kind: "component", targets: meshes.map((mesh) => ({ key: mesh.name, meshes: [mesh] })),
    color: [1, 0, 0], width: 1 });
  registerSharedOutlineShaders();
  const objects = new ObjectRenderer("mask", scene);
  objects.activeCamera = camera;
  objects.renderList = meshes;
  const mask = new SharedOutlineMaskRenderer(objects, view, "strict");
  try {
    // Readiness stops at the first pending mesh; ready means both programs exist.
    expect(objects.isReadyForRendering(80, 64)).toBe(true);
    meshes[0]!.dispose();
    mask.prune();
    mask.dispose();
    await mask.whenReleased();
    expect(isDisposedNodeMaterial(outside.compiled.material, scene)).toBe(false);
    await outside.release();
    expect(isDisposedNodeMaterial(outside.compiled.material, scene)).toBe(true);
  } finally {
    mask.dispose(); objects.dispose(); view.dispose();
    await owner.whenReleased();
    authored.dispose(); scene.dispose(); engine.dispose();
  }
});


describe("a mask over compiled Materials", () => {
  /** A mask pass over `count` boxes (or instances of one box) that draw `source`, and what its variant was asked. */
  async function masked(edit: (doc: MaterialDocument) => void = () => {}, instances = 0, prepare: (engine: NullEngine) => void = () => {}) {
    const engine = new NullEngine();
    prepare(engine);
    const scene = new Scene(engine);
    const camera = new FreeCamera("camera", new Vector3(0, 0, -4), scene);
    scene.activeCamera = camera;
    const document = createDefaultMaterialDocument();
    edit(document);
    const lowered = lowerMaterialDocument(document);
    if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
    const authored = compileMaterialPlan(lowered.plan, { scene, name: "authored" });
    if (!authored.ok) throw new Error(JSON.stringify(authored.diagnostics));
    expect(await authored.ready).toEqual([]);
    const variant = acquireAuthoredOutlineVariant(authored.material)!;
    expect(await variant.compiled.ready).toEqual([]);
    const box = MeshBuilder.CreateBox("box", {}, scene);
    box.material = authored.material;
    const meshes: AbstractMesh[] = instances ? Array.from({ length: instances }, (_, index) => box.createInstance(`instance ${index}`)) : [box];
    const owner = SharedOutlineOwner.forScene(scene), view = owner.createView("test");
    setOutlineContribution(view, "actors", { kind: "component", targets: meshes.map((mesh) => ({ key: mesh.name, meshes: [mesh] })), color: [1, 0, 0], width: 1 });
    registerSharedOutlineShaders();
    const objects = new ObjectRenderer("mask", scene);
    objects.activeCamera = camera;
    objects.renderList = meshes;
    owner.registerRenderPass(objects.renderPassId);
    const mask = new SharedOutlineMaskRenderer(objects, view, "strict");
    expect(objects.isReadyForRendering(80, 64)).toBe(true);
    const asked = vi.spyOn(variant.compiled.material, "isReadyForSubMesh");
    const drawn = vi.spyOn(variant.compiled.material, "bindForSubMesh");
    /** Draws one pass, which must draw, and returns how often the variant's program was read for a sub-mesh. */
    const pass = () => {
      asked.mockClear(); drawn.mockClear();
      scene.incrementRenderId(); scene._intermediateRendering = true;
      objects.prepareRenderList(); objects.initRender(80, 64); objects.render(); objects.finishRender();
      scene._intermediateRendering = false;
      expect(drawn).toHaveBeenCalled();
      return asked.mock.calls.length;
    };
    const defines = () => String(box.subMeshes[0]!._getDrawWrapper(objects.renderPassId)!.defines);
    const dispose = async () => {
      mask.dispose(); objects.dispose(); view.dispose();
      await owner.whenReleased();
      await variant.release();
      authored.dispose(); scene.dispose(); engine.dispose();
    };
    return { scene, camera, box, meshes, pass, defines, dispose };
  }

  it("reads a sub-mesh's program again only after something it depends on changed", async () => {
    const { scene, camera, box, pass, defines, dispose } = await masked();
    try {
      expect(pass()).toBe(1);
      expect([pass(), pass()]).toEqual([0, 0]);
      const changes: Record<string, () => void> = {
        "vertex colours arrive": () => box.setVerticesData(VertexBuffer.ColorKind, new Float32Array(box.getTotalVertices() * 4).fill(1)),
        "another geometry": () => { VertexData.CreateSphere({ segments: 2 }).applyToMesh(box); },
        "a skeleton arrives": () => { box.skeleton = new Skeleton("rig", "rig", scene); },
        "the camera turns orthographic": () => { camera.mode = Camera.ORTHOGRAPHIC_CAMERA; },
        "the Scene's readiness is marked": () => markSceneReadinessDirty(scene, "materialParameters"),
      };
      for (const [name, change] of Object.entries(changes)) {
        change();
        expect(pass(), name).toBe(1);
        expect(pass(), name).toBe(0);
      }
      setLatticeBinding(box, { active: true, revision: () => 0, widens: () => true, bindEffect() {} } as unknown as Parameters<typeof setLatticeBinding>[1]);
      expect(pass()).toBe(1);
      expect(defines()).toContain("#define HAPTIC_LATTICE");
      setLatticeBinding(box);
      expect(pass()).toBe(1);
      expect(defines()).not.toContain("#define HAPTIC_LATTICE");
      // Morph influences change the program without a mark: a morphed mesh is read every pass.
      box.morphTargetManager = new MorphTargetManager(scene);
      expect([pass(), pass(), pass()]).toEqual([1, 1, 1]);
    } finally { await dispose(); }
  });

  it("culls by the winding a cage turned since, though it keeps the program's last answer", async () => {
    const { scene, box, pass, dispose } = await masked();
    try {
      pass();
      const states = vi.spyOn(scene.getEngine(), "setState");
      const reversed = () => { states.mockClear(); expect(pass()).toBe(0); return states.mock.calls.at(-1)![3]; };
      const plain = reversed();
      // Inactive, so that the program stays the one it is: only the winding changes.
      const cage = { active: false, revision: () => 0, widens: () => false, bindEffect() {}, bindBuffer() {} };
      setLatticeBinding(box, cage);
      setMeshWindingTurned(box, cage, true);
      expect(reversed()).toBe(!plain);
      setMeshWindingTurned(box, cage, false);
      expect(reversed()).toBe(plain);
      setLatticeBinding(box);
    } finally { await dispose(); }
  });

  it("reads a program that animates every pass", async () => {
    const { pass, dispose } = await masked((doc) => {
      doc.nodes.push({ id: "time", type: "input.time", position: { x: 0, y: 0 }, properties: {} },
        { id: "offset", type: "vector.combine", position: { x: 0, y: 0 }, properties: {} });
      doc.edges.push({ id: "a", sourceNodeId: "time", sourcePinId: "time", targetNodeId: "offset", targetPinId: "y" },
        { id: "b", sourceNodeId: "offset", sourcePinId: "xyz", targetNodeId: "output", targetPinId: "worldPositionOffset" });
    });
    try { expect([pass(), pass(), pass()]).toEqual([1, 1, 1]); } finally { await dispose(); }
  });

  it("reads the program of a batch once for all its instances", async () => {
    const { pass, scene, dispose } = await masked(undefined, 5);
    try {
      expect(pass()).toBe(1);
      expect(pass()).toBe(0);
      markSceneReadinessDirty(scene, "materialParameters");
      expect(pass()).toBe(1);
    } finally { await dispose(); }
  });

  it("records a batch's vertex arrays once, and leaves the source its own after every draw, a mirrored instance's too", async () => {
    /** Vertex array objects not released yet; every one a draw binds must be among them. */
    const live = new Set<object>();
    let records = 0;
    const { box, meshes, pass, dispose } = await masked(undefined, 3, (engine) => {
      Object.assign(engine.getCaps(), { instancedArrays: true, vertexArrayObject: true });
      vi.spyOn(engine, "recordVertexArrayObject").mockImplementation(() => { const array = {}; records += 1; live.add(array); return array as WebGLVertexArrayObject; });
      vi.spyOn(engine, "bindVertexArrayObject").mockImplementation((array) => { expect(live.has(array)).toBe(true); });
      vi.spyOn(engine, "releaseVertexArrayObject").mockImplementation((array) => { expect(live.delete(array)).toBe(true); });
    });
    try {
      const own = () => box._userInstancedBuffersStorage!.vertexArrayObjects!;
      // Drawn by itself: mirrored against its source, it is no part of the instanced batch.
      meshes[2]!.scaling.x = -1;
      meshes[2]!.computeWorldMatrix(true);
      // Its first draw takes another program than the batch's, which it was validated with: the batch records again once.
      pass();
      pass();
      // The batch's belong to the pass; the source's own holds the mirrored instance's only.
      const first = own();
      expect(live.size).toBe(2);
      expect(Object.keys(first)).toHaveLength(1);
      records = 0;
      pass();
      expect(records).toBe(0);
      expect(own()).toBe(first);
      // Only the mirrored one in view while a buffer of the batch goes: its draw must not put the released arrays back.
      meshes[0]!.isVisible = meshes[1]!.isVisible = false;
      box._invalidateInstanceVertexArrayObject();
      const second = own();
      pass();
      pass();
      expect(records).toBe(1);
      expect(own()).toBe(second);
      meshes[0]!.isVisible = meshes[1]!.isVisible = true;
      pass();
      pass();
      expect(records).toBe(2);
      expect(own()).toBe(second);
      expect(live.size).toBe(2);
      // Another program: the arrays of the one that retires go with it, the pass's and the source's own.
      setLatticeBinding(box, { active: true, revision: () => 0, widens: () => true, bindEffect() {} } as unknown as Parameters<typeof setLatticeBinding>[1]);
      pass();
      pass();
      expect(records).toBeGreaterThanOrEqual(4);
      expect(live.size).toBe(2);
      records = 0;
      pass();
      expect(records).toBe(0);
    } finally { await dispose(); }
    expect(live.size).toBe(0);
  });
});

it("starts the programs of every mesh it waits for in the first probe that finds one unready", async () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const camera = new FreeCamera("camera", new Vector3(0, 0, -4), scene);
  scene.activeCamera = camera;
  const lowered = lowerMaterialDocument(createDefaultMaterialDocument());
  if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
  const authored = ["a", "b", "c", "hidden"].map((name) => {
    const compiled = compileMaterialPlan(lowered.plan, { scene, name });
    if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
    return compiled;
  });
  for (const compiled of authored) expect(await compiled.ready).toEqual([]);
  const drawnWith = (material: Material) => {
    const mesh = MeshBuilder.CreateBox(material.name, {}, scene);
    mesh.material = material;
    return mesh;
  };
  const meshes = authored.map((compiled) => drawnWith(compiled.material));
  meshes[3]!.setEnabled(false);
  const plain = ["d", "e"].map((name) => drawnWith(new StandardMaterial(name, scene)));
  const owner = SharedOutlineOwner.forScene(scene), view = owner.createView("test");
  setOutlineContribution(view, "actors", { kind: "component", targets: [...meshes, ...plain].map((mesh) => ({ key: mesh.name, meshes: [mesh] })),
    color: [1, 0, 0], width: 1 });
  registerSharedOutlineShaders();
  const objects = new ObjectRenderer("mask", scene);
  objects.activeCamera = camera;
  objects.renderList = [...meshes, ...plain];
  const mask = new SharedOutlineMaskRenderer(objects, view, "strict");
  const variants = () => scene.materials.filter((material) => material.name.endsWith(":outlineMask")).map((material) => material.name);
  const requested = (mesh: (typeof meshes)[number]) => !!mesh.subMeshes[0]!._getDrawWrapper(objects.renderPassId)?.effect;
  try {
    // A variant builds asynchronously: the scan stops at the first mesh.
    expect(objects.isReadyForRendering(80, 64)).toBe(false);
    expect(variants()).toEqual(["a:outlineMask", "b:outlineMask", "c:outlineMask"]);
    // Without parallel compile a link would hold the probe, so nothing links ahead.
    expect(plain.map(requested)).toEqual([false, false]);
    engine.getCaps().parallelShaderCompile = { COMPLETION_STATUS_KHR: 0 };
    const linking = vi.spyOn(Effect.prototype, "isReady").mockReturnValue(false);
    expect(objects.isReadyForRendering(80, 64)).toBe(false);
    expect(plain.map(requested)).toEqual([true, true]);
    linking.mockRestore();
    await vi.waitFor(() => expect(objects.isReadyForRendering(80, 64)).toBe(true));
    expect(variants()).toHaveLength(3);
  } finally {
    mask.dispose(); objects.dispose(); view.dispose();
    await owner.whenReleased();
    for (const compiled of authored) compiled.dispose();
    scene.dispose(); engine.dispose();
  }
});
