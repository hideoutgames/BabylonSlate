import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import type { FrameGraph } from "@babylonjs/core/FrameGraph/frameGraph";
import type { FrameGraphObjectRendererTask } from "@babylonjs/core/FrameGraph/Tasks/Rendering/objectRendererTask";
import { Material } from "@babylonjs/core/Materials/material";
import { MultiMaterial } from "@babylonjs/core/Materials/multiMaterial";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import { Scene } from "@babylonjs/core/scene";
import { createDefaultMaterialDocument, lowerMaterialDocument, type MaterialBlendMode } from "@haptic/shader-graph";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ForwardSceneFrameGraph } from "./framegraph-forward-scene";
import { limitManagedRenderBytes, managedRenderReservations } from "./managed-render-resources";
import { compileMaterialPlan } from "./material-compiler";
import { sceneDepthForPass, sceneHasDepthMaterials } from "./material-scene-depth";
import { allowSceneScreenShadows } from "./render-settings";
import { sceneRenderTargetShortfalls } from "./render-target-shortfall";
import { configureEditorRenderingGroups } from "./sorting";

const engines: NullEngine[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const engine of engines.splice(0)) engine.dispose();
});

function host({ floatTargets = true, multisampled = false } = {}) {
  const engine = new NullEngine();
  engines.push(engine);
  Object.assign(engine.getCaps(), { textureHalfFloatRender: true, textureFloatRender: floatTargets, maxMSAASamples: multisampled ? 4 : 1 });
  // NullEngine lacks the multi-target extension and FrameGraph allocation: only those GPU boundaries stand in.
  vi.spyOn(engine, "buildTextureLayout").mockImplementation((enabled, backbuffer) =>
    backbuffer ? [0x0405] : enabled.map((value, index) => (value ? 0x8ce0 + index : 0)));
  for (const method of ["bindAttachments", "clearAttachments", "restoreSingleAttachment", "restoreSingleAttachmentForRenderTarget"] as const)
    vi.spyOn(engine, method).mockImplementation(() => {});
  vi.spyOn(engine, "_createInternalTexture").mockImplementation((size, options) => {
    const wrapper = engine.createRenderTargetTexture(size, { ...(typeof options === "object" ? options : {}), generateDepthBuffer: false });
    const texture = wrapper.texture!;
    texture.format = typeof options === "object" ? (options.format ?? 5) : 5;
    wrapper.dispose(true);
    return texture;
  });
  vi.spyOn(engine, "createMultipleRenderTarget").mockImplementation((size) => engine._createHardwareRenderTargetWrapper(true, false, size));
  const scene = new Scene(engine);
  configureEditorRenderingGroups(scene);
  if (multisampled) allowSceneScreenShadows(scene, () => false);
  const camera = new FreeCamera("camera", new Vector3(0, 6, -12), scene);
  camera.setTarget(Vector3.Zero());
  scene.activeCamera = camera;
  return { engine, scene, camera };
}

/** A lit Surface Material, whose Roughness is a Depth Fade with `reads`. */
function material(scene: Scene, name: string, reads: boolean, blendMode: MaterialBlendMode = "opaque", overlay = false) {
  const doc = createDefaultMaterialDocument(name);
  doc.blendMode = blendMode;
  if (reads) {
    doc.nodes.push({ id: "fade", type: "input.depthFade", position: { x: 0, y: 0 }, properties: {} });
    doc.edges.push({ id: "fade", sourceNodeId: "fade", sourcePinId: "fade", targetNodeId: "output", targetPinId: "roughness" });
  }
  const lowered = lowerMaterialDocument(doc);
  if (!lowered.ok) throw new Error(lowered.diagnostics.map((entry) => entry.message).join());
  const compiled = compileMaterialPlan(lowered.plan, { scene, name, overlay });
  if (!compiled.ok) throw new Error(compiled.diagnostics.map((entry) => entry.message).join());
  return compiled;
}

/** Each part drawn from now on, as `Material: pass`, in order. */
function partsDrawn(scene: Scene): string[] {
  const drawn: string[] = [];
  const render = SubMesh.prototype.render;
  vi.spyOn(SubMesh.prototype, "render").mockImplementation(function (this: SubMesh, ...args) {
    const id = scene.getEngine().currentRenderPassId;
    const pass = scene.objectRenderers.find((renderer) => renderer.renderPassId === id)?.name;
    if (pass) drawn.push(`${this.getMaterial()?.name}: ${pass}`);
    return render.apply(this, args);
  });
  return drawn;
}

const objectsOf = (graph: ForwardSceneFrameGraph) =>
  (graph as unknown as { graph: FrameGraph }).graph.tasks.find((task) => task.name === "Forward objects") as FrameGraphObjectRendererTask;

describe("the scene's depth in Surface Materials", () => {
  it("compiles nothing of it into a Material without the nodes, nor late drawing for one in a Scene Layer", async () => {
    const { scene } = host();
    const plain = material(scene, "plain", false), reader = material(host().scene, "reader", true);
    await Promise.all([plain.ready, reader.ready]);
    // The names a Material with a node does compile.
    expect(reader.material.compiledShaders).toMatch(/HAPTIC_SCENE_DEPTH[^]*hapticSceneZ[^]*hapticSceneBehind/);
    expect(plain.material.compiledShaders).toContain("void main");
    expect(plain.material.compiledShaders).not.toMatch(/scene_?depth|hapticScene(Z|Behind)/i);
    expect(sceneHasDepthMaterials(scene)).toBe(false);
    material(scene, "layer", true, "opaque", true);
    expect(sceneHasDepthMaterials(scene)).toBe(false);
  });

  it("reads Scene Depth behind the pixel while its UV is unconnected, and at the UV once it is", async () => {
    const { scene } = host();
    const shader = async (connected: boolean) => {
      const doc = createDefaultMaterialDocument("depth");
      doc.nodes.push({ id: "depth", type: "input.sceneDepth", position: { x: 0, y: 0 }, properties: {} }, { id: "uv", type: "input.screenUv", position: { x: 0, y: 0 }, properties: {} });
      doc.edges.push({ id: "out", sourceNodeId: "depth", sourcePinId: "depth", targetNodeId: "output", targetPinId: "roughness" });
      if (connected) doc.edges.push({ id: "in", sourceNodeId: "uv", sourcePinId: "uv", targetNodeId: "depth", targetPinId: "uv" });
      const lowered = lowerMaterialDocument(doc);
      if (!lowered.ok) throw new Error("did not lower");
      const compiled = compileMaterialPlan(lowered.plan, { scene, name: "depth" });
      if (!compiled.ok) throw new Error("did not compile");
      await compiled.ready;
      return compiled.material.compiledShaders.split("void main").at(-1)!;
    };
    expect(await shader(false)).toMatch(/= hapticSceneBehind\(/);
    expect(await shader(true)).toMatch(/min\(hapticSceneZ\(ivec2\(/);
  });

  it("keeps an Opaque Material opaque, so it casts and receives shadows as one, and plans the view for it only while it lives", async () => {
    const { scene, camera } = host();
    MeshBuilder.CreateBox("box", {}, scene).material = material(scene, "plain", false).material;
    const graph = new ForwardSceneFrameGraph(scene);
    await graph.prepare(camera);
    const today = graph.taskNames();
    const reader = material(scene, "reader", true);
    expect(reader.material.transparencyMode).toBe(Material.MATERIAL_OPAQUE);
    expect(graph.readiness(camera)).toMatchObject({ ready: false, preparationRequired: true });
    await graph.prepare(camera);
    expect(graph.taskNames()).toEqual(expect.arrayContaining(["Scene depth copy", "Forward transparent"]));
    expect(managedRenderReservations(scene.getEngine()).categoryBytes.depth).toBeGreaterThan(0);
    reader.dispose();
    await graph.prepare(camera);
    expect(graph.taskNames()).toEqual(today);
    graph.dispose();
  });

  it("draws the parts that read the depth after the copy, before anything blended, and the rest of their mesh with the solid scene", async () => {
    const { scene, camera } = host();
    const plain = material(scene, "plain", false).material, reader = material(scene, "reader", true).material;
    const both = new MultiMaterial("both", scene);
    both.subMaterials.push(plain, reader);
    const mixed = MeshBuilder.CreateBox("mixed", {}, scene);
    mixed.material = both;
    mixed.subMeshes = [];
    new SubMesh(0, 0, 24, 0, 18, mixed);
    new SubMesh(1, 0, 24, 18, 18, mixed);
    const glass = MeshBuilder.CreateBox("glass", {}, scene);
    // Farther than the reader, so distance alone would draw it first.
    glass.position.z = 3;
    glass.material = material(scene, "glass", false, "translucent").material;
    const graph = new ForwardSceneFrameGraph(scene);
    await graph.prepare(camera);
    const names = graph.taskNames();
    expect(names.indexOf("Scene depth copy")).toBe(names.indexOf("Forward objects") + 1);
    expect(names.indexOf("Forward transparent")).toBe(names.indexOf("Scene depth copy") + 1);
    const { renderPassId } = graph.lateSurfacesDiagnostics()!;
    expect(sceneDepthForPass(scene, renderPassId)).not.toBeNull();
    expect(sceneDepthForPass(scene, objectsOf(graph).objectRenderer.renderPassId)).toBeNull();
    const drawn = partsDrawn(scene);
    expect(graph.render(camera)).toMatchObject({ drewOutput: true });
    expect(drawn).toEqual(["plain: Forward objects", "reader: Forward transparent", "glass: Forward transparent"]);
    expect(graph.lateSurfacesDiagnostics()).toMatchObject({ source: "copy", visible: true, solid: true, copies: 1 });
    // Out of view: one pass draws the frame, and nothing is copied.
    mixed.isVisible = false;
    drawn.length = 0;
    expect(graph.render(camera)).toMatchObject({ drewOutput: true });
    expect(drawn).toEqual(["glass: Forward objects"]);
    expect(graph.lateSurfacesDiagnostics()).toMatchObject({ visible: false, copies: 1 });
    graph.dispose();
    expect(sceneDepthForPass(scene, renderPassId)).toBeNull();
  });

  it.each([false, true])("draws a pooled mesh's instances late too, with lean preparation %s", async (leanPreparation) => {
    const { scene, camera } = host();
    const plain = MeshBuilder.CreateBox("plain", {}, scene);
    plain.material = material(scene, "plain", false).material;
    const source = MeshBuilder.CreateBox("source", {}, scene);
    source.material = material(scene, "reader", true).material;
    // As a pool's drawn source: only its instances show.
    source.isVisible = false;
    source.createInstance("one").position.x = -2;
    source.createInstance("two").position.x = 2;
    const graph = new ForwardSceneFrameGraph(scene, { leanPreparation });
    await graph.prepare(camera);
    const drawn: string[] = [];
    // NullEngine cannot draw instances: what Babylon would draw of the source, and the active flag a draw ends.
    vi.spyOn(source, "render").mockImplementation(() => {
      const { visibleInstances, renderSelf } = source._getInstancesRenderList(0), id = scene.getEngine().currentRenderPassId;
      drawn.push(`${scene.objectRenderers.find((renderer) => renderer.renderPassId === id)?.name}: ${visibleInstances[0]?.length ?? 0}${renderSelf[0] ? " and itself" : ""}`);
      (source as unknown as { _internalAbstractMeshDataInfo: { _isActiveIntermediate: boolean } })._internalAbstractMeshDataInfo._isActiveIntermediate = false;
      return source;
    });
    for (let frame = 0; frame < 3; frame += 1) {
      drawn.length = 0;
      expect(graph.render(camera)).toMatchObject({ drewOutput: true });
      expect(drawn, `frame ${frame}`).toEqual(["Forward transparent: 2"]);
    }
    graph.dispose();
  });

  it("reads a multisampled view's resolved depth instead of a copy, resolving it only in frames that show such a Material", async () => {
    const { scene, camera } = host({ multisampled: true });
    const pane = MeshBuilder.CreateBox("pane", {}, scene);
    pane.material = material(scene, "reader", true, "translucent").material;
    const graph = new ForwardSceneFrameGraph(scene);
    await graph.prepare(camera);
    expect(graph.taskNames()).not.toContain("Scene depth copy");
    expect(graph.render(camera)).toMatchObject({ drewOutput: true });
    expect(graph.lateSurfacesDiagnostics()).toMatchObject({ source: "resolve", visible: true, solid: false });
    expect(objectsOf(graph).resolveMSAADepth).toBe(true);
    pane.isVisible = false;
    expect(graph.render(camera)).toMatchObject({ drewOutput: true });
    expect(objectsOf(graph).resolveMSAADepth).toBe(false);
    graph.dispose();
  });

  it("draws such a Material with the solid scene where the copy cannot be made, and says so for lack of memory", async () => {
    const { scene, camera } = host({ floatTargets: false });
    MeshBuilder.CreateBox("box", {}, scene).material = material(scene, "reader", true).material;
    const graph = new ForwardSceneFrameGraph(scene);
    await graph.prepare(camera);
    expect(graph.lateSurfacesDiagnostics()).toBeNull();
    const drawn = partsDrawn(scene);
    expect(graph.render(camera)).toMatchObject({ drewOutput: true });
    expect(drawn).toEqual(["reader: Forward objects"]);
    graph.dispose();

    const view = () => {
      const { engine, scene, camera } = host();
      MeshBuilder.CreateBox("box", {}, scene).material = material(scene, "reader", true).material;
      return { engine, scene, camera };
    };
    const roomy = view(), whole = new ForwardSceneFrameGraph(roomy.scene);
    await whole.prepare(roomy.camera);
    const { reservedBytes, shadowExemptBytes } = managedRenderReservations(roomy.engine);
    whole.dispose();
    const small = view();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    limitManagedRenderBytes(small.engine, reservedBytes - shadowExemptBytes - 1);
    const tight = new ForwardSceneFrameGraph(small.scene);
    await tight.prepare(small.camera);
    expect(tight.lateSurfacesDiagnostics()).toBeNull();
    expect(sceneRenderTargetShortfalls(small.scene).flatMap(({ features }) => features)).toEqual(["sceneDepth"]);
    tight.dispose();
  });
});
