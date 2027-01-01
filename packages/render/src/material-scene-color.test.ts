import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import type { FrameGraph } from "@babylonjs/core/FrameGraph/frameGraph";
import { MultiMaterial } from "@babylonjs/core/Materials/multiMaterial";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import { Scene } from "@babylonjs/core/scene";
import { RENDER_QUALITY_PROFILES, type QualityLevel } from "@haptic/core";
import { createDefaultMaterialDocument, lowerMaterialDocument, type MaterialBlendMode } from "@haptic/shader-graph";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ForwardSceneFrameGraph } from "./framegraph-forward-scene";
import { limitManagedRenderBytes, managedRenderReservations } from "./managed-render-resources";
import { compileMaterialPlan } from "./material-compiler";
import { sceneHasColorMaterials } from "./material-scene-color";
import { allowSceneScreenShadows, updateSceneRenderingSettings } from "./render-settings";
import { sceneRenderTargetShortfalls } from "./render-target-shortfall";
import { configureEditorRenderingGroups } from "./sorting";
import { sceneColorForPass, waterSceneCopyForPass } from "./water-scene-copy";

const engines: NullEngine[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const engine of engines.splice(0)) engine.dispose();
});

function host({ floatTargets = true, multisampled = false, quality = "medium" as QualityLevel } = {}) {
  const engine = new NullEngine();
  engines.push(engine);
  Object.assign(engine.getCaps(), { textureHalfFloatRender: floatTargets, textureFloatRender: true, maxMSAASamples: multisampled ? 4 : 1 });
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
  updateSceneRenderingSettings(scene, { quality: RENDER_QUALITY_PROFILES[quality] });
  if (multisampled) allowSceneScreenShadows(scene, () => false);
  const camera = new FreeCamera("camera", new Vector3(0, 6, -12), scene);
  camera.setTarget(Vector3.Zero());
  scene.activeCamera = camera;
  return { engine, scene, camera };
}

/** A Surface Material whose Emissive is Scene Color with `reads`, at a screen UV with `uv`. */
function material(scene: Scene, name: string, { reads = true, blendMode = "translucent" as MaterialBlendMode, overlay = false, uv = false } = {}) {
  const doc = createDefaultMaterialDocument(name);
  doc.blendMode = blendMode;
  if (reads) {
    doc.nodes.push({ id: "scene", type: "input.sceneColor", position: { x: 0, y: 0 }, properties: {} });
    doc.edges.push({ id: "shown", sourceNodeId: "scene", sourcePinId: "rgb", targetNodeId: "output", targetPinId: "emissive" });
    if (uv) {
      doc.nodes.push({ id: "uv", type: "input.screenUv", position: { x: 0, y: 0 }, properties: {} });
      doc.edges.push({ id: "at", sourceNodeId: "uv", sourcePinId: "uv", targetNodeId: "scene", targetPinId: "uv" });
    }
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

describe("Scene Color in Surface Materials", () => {
  it("compiles nothing of it into a Material without the node, and plans nothing for one in a Scene Layer", async () => {
    const { scene } = host();
    const plain = material(scene, "plain", { reads: false }), reader = material(host().scene, "reader"), at = material(host().scene, "at", { uv: true });
    await Promise.all([plain.ready, reader.ready, at.ready]);
    const body = (shaders: string) => shaders.split("void main").at(-1)!;
    expect(body(reader.material.compiledShaders)).toMatch(/#ifdef HAPTIC_SCENE_COLOR[^]*hapticSceneColorSampler, gl_FragCoord\.xy/);
    expect(body(at.material.compiledShaders)).toMatch(/hapticSceneColorSampler, vec2\(\w+\.x, 1\.0 - \w+\.y\)/);
    expect(plain.material.compiledShaders).not.toContain("hapticSceneColor");
    expect(sceneHasColorMaterials(scene)).toBe(false);
    material(scene, "layer", { overlay: true });
    expect(sceneHasColorMaterials(scene)).toBe(false);
  });

  it.each(["low", "medium", "ultra"] as const)("has the view copy its solid scene at full size while such a Material lives, at %s", async (quality) => {
    const { scene, camera } = host({ quality });
    MeshBuilder.CreateBox("box", {}, scene).material = material(scene, "plain", { reads: false }).material;
    const graph = new ForwardSceneFrameGraph(scene);
    await graph.prepare(camera);
    const today = graph.taskNames();
    expect(today).not.toContain("Water scene copy");
    const reader = material(scene, "reader");
    expect(graph.readiness(camera)).toMatchObject({ ready: false, preparationRequired: true });
    await graph.prepare(camera);
    expect(graph.waterSceneCopyDiagnostics()).toMatchObject({ scale: 1 });
    expect(managedRenderReservations(scene.getEngine()).categoryBytes.water).toBeGreaterThan(0);
    reader.dispose();
    await graph.prepare(camera);
    expect(graph.taskNames()).toEqual(today);
    graph.dispose();
  });

  it("draws after the copy in frames that show one, with the rest of its mesh before it, and copies nothing in others", async () => {
    const { scene, camera } = host();
    const plain = material(scene, "plain", { reads: false, blendMode: "opaque" }).material, reader = material(scene, "reader").material;
    const both = new MultiMaterial("both", scene);
    both.subMaterials.push(plain, reader);
    const mixed = MeshBuilder.CreateBox("mixed", {}, scene);
    mixed.material = both;
    mixed.subMeshes = [];
    new SubMesh(0, 0, 24, 0, 18, mixed);
    new SubMesh(1, 0, 24, 18, 18, mixed);
    const graph = new ForwardSceneFrameGraph(scene);
    await graph.prepare(camera);
    const { renderPassId } = graph.waterSceneCopyDiagnostics()!;
    expect(sceneColorForPass(scene, renderPassId)).not.toBeNull();
    const drawn = partsDrawn(scene);
    expect(graph.render(camera)).toMatchObject({ drewOutput: true });
    expect(drawn).toEqual(["plain: Forward objects", "reader: Forward transparent"]);
    expect(graph.waterSceneCopyDiagnostics()).toMatchObject({ copies: 1 });
    mixed.isVisible = false;
    drawn.length = 0;
    expect(graph.render(camera)).toMatchObject({ drewOutput: true });
    expect(drawn).toEqual([]);
    expect(graph.waterSceneCopyDiagnostics()).toMatchObject({ copies: 1 });
    graph.dispose();
    expect(sceneColorForPass(scene, renderPassId)).toBeNull();
  });

  it("leaves water as its own quality level has it: none of it reads a copy only a Material asked for", async () => {
    for (const [quality, reads] of [["low", false], ["high", true]] as const) {
      const { scene, camera } = host({ quality });
      MeshBuilder.CreateBox("pane", {}, scene).material = material(scene, "reader").material;
      const graph = new ForwardSceneFrameGraph(scene);
      await graph.prepare(camera);
      const { renderPassId } = graph.waterSceneCopyDiagnostics()!;
      expect([sceneColorForPass(scene, renderPassId) !== null, waterSceneCopyForPass(scene, renderPassId) !== null], quality).toEqual([true, reads]);
      graph.dispose();
    }
  });

  it("resolves a multisampled view's color and depth for the copy, in frames that take one", async () => {
    const { scene, camera } = host({ multisampled: true });
    const pane = MeshBuilder.CreateBox("pane", {}, scene);
    pane.material = material(scene, "reader").material;
    const graph = new ForwardSceneFrameGraph(scene);
    await graph.prepare(camera);
    const objects = (graph as unknown as { graph: FrameGraph }).graph.tasks.find((task) => task.name === "Forward objects") as unknown as { resolveMSAAColors: boolean; resolveMSAADepth: boolean };
    expect(graph.render(camera)).toMatchObject({ drewOutput: true });
    expect([objects.resolveMSAAColors, objects.resolveMSAADepth]).toEqual([true, true]);
    // The view still holds the Material. Its color is all that the rest of the frame reads, as without one.
    pane.isVisible = false;
    expect(graph.render(camera)).toMatchObject({ drewOutput: true });
    expect([objects.resolveMSAAColors, objects.resolveMSAADepth]).toEqual([true, false]);
    pane.isVisible = true;
    expect(graph.render(camera)).toMatchObject({ drewOutput: true });
    expect([objects.resolveMSAAColors, objects.resolveMSAADepth]).toEqual([true, true]);
    graph.dispose();
  });

  it("draws such a Material with the rest where no copy can be made, and says so for lack of memory", async () => {
    const { scene, camera } = host({ floatTargets: false });
    MeshBuilder.CreateBox("pane", {}, scene).material = material(scene, "reader").material;
    const graph = new ForwardSceneFrameGraph(scene);
    await graph.prepare(camera);
    expect(graph.waterSceneCopyDiagnostics()).toBeNull();
    const drawn = partsDrawn(scene);
    expect(graph.render(camera)).toMatchObject({ drewOutput: true });
    expect(drawn).toEqual(["reader: Forward objects"]);
    graph.dispose();

    const view = () => {
      const made = host();
      MeshBuilder.CreateBox("pane", {}, made.scene).material = material(made.scene, "reader").material;
      return made;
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
    expect(tight.waterSceneCopyDiagnostics()).toBeNull();
    expect(sceneRenderTargetShortfalls(small.scene).flatMap(({ features }) => features)).toEqual(["sceneColor"]);
    tight.dispose();
  });
});
