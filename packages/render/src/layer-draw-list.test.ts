import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import type { Scene } from "@babylonjs/core/scene";
import { afterEach, describe, expect, it, vi } from "vitest";
import { sceneDrawBatcher } from "./draw-batching";
import { adaptNullEngineFrameGraph } from "./framegraph-test-fixtures";
import { drawLayersFullPath, layerDrawListWork, verifyLayerDrawLists } from "./layer-draw-list";
import { sceneDrawBatchWork, setSceneDrawBatching } from "./overlay-draw-batcher";
import { applyOverlayUnlitMaterial } from "./overlay-texture-quad";
import { applyOverlayVisualStyle, setOverlayInheritedOpacity } from "./overlay-visual-style";
import { SceneLayerCompositor } from "./scene-layer-compositor";
import { layerCanvas } from "./scene-layer-canvas-fixtures";
import { openRenderChangeReader, RenderChange } from "./render-change-journal";
import { createUIControl2DMesh, uiControl2DMesh } from "./ui-controls2d-mesh";
import { markSceneReadinessDirty } from "./scene-readiness-signal";
import { RENDERING_GROUP } from "./sorting";
import { createSpriteQuad } from "./sprite-quad";
import { createText2DMesh } from "./text2d-mesh";
import { setUnlitMaterial } from "./unlit-material";
import { tableDrops } from "@haptic/test-kit";

const engines: NullEngine[] = [];
afterEach(() => {
  verifyLayerDrawLists(false);
  vi.restoreAllMocks();
  for (const engine of engines.splice(0)) engine.dispose();
});

/** A Play compositor with one Scene Layer, its camera 10 units in front of the origin, looking along +Z. */
async function layer(build: (scene: Scene) => void) {
  const engine = adaptNullEngineFrameGraph(new NullEngine({
    renderWidth: 1280, renderHeight: 720, textureSize: 512, deterministicLockstep: false, lockstepMaxSteps: 1,
  }));
  engines.push(engine);
  const compositor = new SceneLayerCompositor({ engine });
  const { scene } = compositor.create({ type: "sceneLayerCreate", layerId: "hud", assetGuid: "hud", zOrder: 0, ownerSceneGuid: null, canvas: layerCanvas(32, 18) });
  build(scene);
  await compositor.prepare("hud", () => {});
  /** The lists the layer's batcher is handed in each of `count` frames: the last frame's, by mesh name. */
  const handed: Array<{ transparent: boolean; names: string[] }> = [];
  const batcher = sceneDrawBatcher(scene)!;
  const draw = batcher.draw.bind(batcher);
  batcher.draw = (sorted: readonly SubMesh[], count: number, transparent: boolean, drawOne: (subMesh: SubMesh) => void) => {
    handed.push({ transparent, names: sorted.slice(0, count).map((subMesh) => subMesh.getMesh().name) });
    draw(sorted, count, transparent, drawOne);
  };
  const frames = (count = 1) => {
    for (let index = 0; index < count; index += 1) {
      handed.length = 0;
      engine.beginFrame();
      try { compositor.render(); } finally { engine.endFrame(); }
    }
    return handed.map((list) => ({ ...list, names: [...list.names] }));
  };
  // Past the first full read, so the next frames draw from the retained lists.
  frames(2);
  return { engine, compositor, scene, frames, work: () => layerDrawListWork(scene)! };
}

/** A unit quad of the overlay unlit Material at (x, y, z), blended by its tint's alpha unless `opaque`. */
function quad(scene: Scene, name: string, x: number, z = 0, options: { opaque?: boolean; y?: number } = {}): Mesh {
  const mesh = MeshBuilder.CreatePlane(name, { size: 1 }, scene);
  applyOverlayUnlitMaterial(mesh);
  mesh.position.set(x, options.y ?? 0, z);
  applyOverlayVisualStyle(mesh, { tint: [0.2, 0.3, 0.5, options.opaque ? 1 : 0.8] });
  return mesh;
}

/** The blended list the last frame handed the batcher, by mesh name. */
function blended(lists: Array<{ transparent: boolean; names: string[] }>): string[] {
  return lists.filter((list) => list.transparent).flatMap((list) => list.names);
}

/** Each member's world translation along X as the batches drawn last frame carry it (their world rows), sorted. */
function batchedX(scene: Scene): number[] {
  const xs = new Set<number>();
  for (const mesh of sceneDrawBatcher(scene)!.outputs()) {
    // Each vertex's first world row (four floats, the last its translation), for the vertices in use: the buffers keep spare room.
    const rows = (mesh as Mesh).getVerticesData("batchWorld0");
    if (!rows) continue;
    const used = (mesh as Mesh).subMeshes[0]!.verticesCount * 4;
    for (let at = 3; at < used; at += 4) xs.add(Math.round(rows[at]! * 1000) / 1000);
  }
  return [...xs].sort((a, b) => a - b);
}

/** What a batch carries for the member at `x` last frame: its alpha with its fade, and what its draw does with it (1 blends by it, -1 writes 1). */
function batchedAlpha(scene: Scene, x: number): { alpha: number; use: number } | null {
  for (const mesh of sceneDrawBatcher(scene)!.outputs()) {
    const read = (kind: string, vertex: number) => (mesh as Mesh).getVerticesData(kind)!.slice(vertex * 4, vertex * 4 + 4);
    if (!(mesh as Mesh).getVerticesData("batchWorld0")) continue;
    for (let vertex = 0; vertex < (mesh as Mesh).subMeshes[0]!.verticesCount; vertex += 1)
      if (Math.abs(read("batchWorld0", vertex)[3]! - x) < 1e-3) return { alpha: read("batchTint", vertex)[3]!, use: read("batchAlpha", vertex)[1]! };
  }
  return null;
}

describe("layer draw list", () => {
  it("counts each frame drawLayersFullPath sends down Babylon's full path, so a parity check can tell its frames apart", async () => {
    const { frames, work } = await layer((scene) => {
      quad(scene, "q0", -3, 0);
      quad(scene, "q1", 0, 2);
    });
    const before = { ...work() };
    frames();
    expect([work().retainedFrames - before.retainedFrames, work().fullPathFrames - before.fullPathFrames]).toEqual([1, 0]);
    drawLayersFullPath(true);
    try {
      frames(2);
    } finally {
      drawLayersFullPath(false);
    }
    expect([work().retainedFrames - before.retainedFrames, work().fullPathFrames - before.fullPathFrames]).toEqual([1, 2]);
  });

  it("hands the batcher Babylon's back-to-front order while Babylon reads only the meshes the batcher draws", async () => {
    // Distances to the camera at (0, 0, -10): q0 10.44, q1 12, q2 11.40.
    const { scene, frames, work } = await layer((scene) => {
      quad(scene, "q0", -3, 0);
      quad(scene, "q1", 0, 2);
      quad(scene, "q2", 3, 1);
    });
    const candidates: string[][] = [];
    const loop = scene.getActiveMeshCandidates;
    scene.getActiveMeshCandidates = () => {
      const listed = loop.call(scene);
      candidates.push((listed.data as AbstractMesh[]).slice(0, listed.length).map((mesh) => mesh.name));
      return listed;
    };
    const asked: string[] = [];
    const isReady = Mesh.prototype.isReady;
    vi.spyOn(Mesh.prototype, "isReady").mockImplementation(function (this: Mesh, ...args) {
      asked.push(this.name);
      return isReady.apply(this, args);
    });
    const retained = work().retainedFrames;
    expect(blended(frames())).toEqual(["q1", "q2", "q0"]);
    expect(work().retainedFrames).toBe(retained + 1);
    // The mesh loop walked the one batch mesh the batcher drew last frame, and no visual was asked whether it is ready.
    expect(candidates).toEqual([["drawBatch:0"]]);
    expect(asked.filter((name) => name.startsWith("q"))).toEqual([]);
  });

  it("follows each kind of change, and members whose moves cross each other", async () => {
    const meshes: Record<string, Mesh> = {};
    const { scene, frames, work, compositor } = await layer((scene) => {
      meshes.q0 = quad(scene, "q0", -3, 0);
      meshes.q1 = quad(scene, "q1", 0, 2);
      meshes.q2 = quad(scene, "q2", 3, 1);
    });
    const { q0, q1, q2 } = meshes as Record<"q0" | "q1" | "q2", Mesh>;
    // A move that crosses both others (q0 13.34): it draws first.
    q0.position.z = 3;
    expect(blended(frames())).toEqual(["q0", "q1", "q2"]);
    // A move that keeps every place.
    q0.position.z = 2.9;
    expect(blended(frames())).toEqual(["q0", "q1", "q2"]);
    // At one depth (one Z-Order), a lower alphaIndex sorts first (no write point notes it: polled).
    q2.position.z = 2.9;
    expect(blended(frames())).toEqual(["q0", "q2", "q1"]);
    q2.alphaIndex = 0;
    expect(blended(frames())).toEqual(["q2", "q0", "q1"]);
    q2.alphaIndex = Number.MAX_VALUE;
    expect(blended(frames())).toEqual(["q0", "q2", "q1"]);
    q2.position.z = 1;
    expect(blended(frames())).toEqual(["q0", "q1", "q2"]);
    // Moved out of the camera's view, then back: its pose alone takes it out of the cull and in again.
    q1.position.x = 500;
    expect(blended(frames())).toEqual(["q0", "q2"]);
    q1.position.x = 0;
    expect(blended(frames())).toEqual(["q0", "q1", "q2"]);
    // Hidden, disabled, faded out, then back.
    q1.isVisible = false;
    expect(blended(frames())).toEqual(["q0", "q2"]);
    q1.isVisible = true;
    q2.setEnabled(false);
    expect(blended(frames())).toEqual(["q0", "q1"]);
    q2.setEnabled(true);
    q1.visibility = 0;
    expect(blended(frames())).toEqual(["q0", "q2"]);
    q1.visibility = 1;
    expect(blended(frames())).toEqual(["q0", "q1", "q2"]);
    // Out of the camera's layers, then back.
    q1.layerMask = 0;
    expect(blended(frames())).toEqual(["q0", "q2"]);
    q1.layerMask = q0.layerMask;
    expect(blended(frames())).toEqual(["q0", "q1", "q2"]);
    // A style that turns opaque keeps its place: a layer's 2D visuals all sort in one blended list (its paint order).
    applyOverlayVisualStyle(q1, { tint: [0.2, 0.3, 0.5, 1] });
    const lists = frames();
    expect(blended(lists)).toEqual(["q0", "q1", "q2"]);
    expect(lists.filter((list) => !list.transparent)).toEqual([]);
    // Added and removed at runtime: q3 at (0, 0, 5), 15 away, draws first.
    quad(scene, "q3", 0, 5);
    expect(blended(frames())).toEqual(["q3", "q0", "q1", "q2"]);
    q0.dispose();
    expect(blended(frames())).toEqual(["q3", "q1", "q2"]);
    // A camera panned away frames nothing; back, the same lists.
    compositor.setCamera("hud", { x: 100, y: 0, rotation: 0, zoom: 1 });
    expect(blended(frames())).toEqual([]);
    compositor.setCamera("hud", { x: 0, y: 0, rotation: 0, zoom: 1 });
    expect(blended(frames())).toEqual(["q3", "q1", "q2"]);
    expect(work()).toMatchObject({ fallbackFrames: 0, heals: 0, mismatches: 0 });
  });

  it("recomputes exactly what moved, whoever wrote the pose, before the batches read it", async () => {
    const meshes: Record<string, Mesh> = {};
    const { scene, frames } = await layer((scene) => {
      // An actor root draws nothing and is hidden: the drawable list leaves it out, its children move with it.
      const root = meshes.root = new Mesh("actor-1", scene);
      root.isVisible = false;
      meshes.other = new Mesh("actor-2", scene);
      meshes.other.isVisible = false;
      meshes.other.position.x = 10;
      for (const [name, x] of [["a", -2], ["b", 2]] as const) {
        const mesh = meshes[name] = quad(scene, name, x);
        mesh.parent = root;
      }
    });
    const { root, other, a, b } = meshes as Record<"root" | "other" | "a" | "b", Mesh>;
    expect(batchedX(scene)).toEqual([-2, 2]);
    // A hidden ancestor written in place.
    root.position.x = 1;
    frames();
    expect(batchedX(scene)).toEqual([-1, 3]);
    // A replaced vector.
    a.position = new Vector3(-4, 0, 0);
    frames();
    expect(batchedX(scene)).toEqual([-3, 3]);
    // A scaled ancestor.
    root.scaling.x = 2;
    frames();
    expect(batchedX(scene)).toEqual([-7, 5]);
    // Re-parented under an actor at x 10.
    b.parent = other;
    frames();
    expect(batchedX(scene)).toEqual([-7, 12]);
    // An ancestor two up, of several children whose own poses did not change.
    const base = new TransformNode("base", scene);
    b.parent = root;
    root.parent = base;
    frames();
    expect(batchedX(scene)).toEqual([-7, 5]);
    base.position.x = 100;
    a.position.x = -3;
    root.position.x = 0;
    base.position.x = 3;
    frames();
    expect(batchedX(scene)).toEqual([-3, 7]);
    base.rotationQuaternion = Quaternion.Identity();
    frames();
    // Turned in place, then moved and computed by someone else before the frame.
    base.rotationQuaternion.copyFrom(Quaternion.RotationAxis(Vector3.Forward(), Math.PI));
    frames();
    expect(batchedX(scene)).toEqual([-1, 9]);
    base.position.x = 2;
    base.computeWorldMatrix();
    frames();
    expect(batchedX(scene)).toEqual([-2, 8]);
    base.position.x = 3;
    // Its own turn, a pivot, and a frozen matrix, which holds until it is freed.
    b.freezeWorldMatrix();
    base.position.x = 4;
    frames();
    expect(batchedX(scene)).toEqual([-1, 10]);
    b.unfreezeWorldMatrix();
    frames();
    expect(batchedX(scene)).toEqual([0, 10]);
    a.rotation.z = Math.PI;
    frames();
    expect(batchedX(scene)).toEqual([0, 10]);
    a.setPivotPoint(new Vector3(1, 0, 0));
    frames();
    expect(batchedX(scene)).toEqual([0, 6]);
  });

  it("empties no Map or Set in a frame whose meshes move", async () => {
    let mover!: Mesh;
    const { frames, scene } = await layer((built) => { mover = quad(built, "q0", -3); quad(built, "q1", 2, 1); });
    const emptied = tableDrops("layer-draw-list.ts", () => {
      for (let step = 1; step <= 5; step++) { mover.position.x = step; frames(); }
    });
    expect(emptied.clears).toBe(0);
    expect(batchedX(scene)).toEqual([2, 5]);
  });

  it("asks a billboard itself, whose pose also follows the camera", async () => {
    let q0!: Mesh, q1!: Mesh;
    const { frames, compositor } = await layer((scene) => {
      q0 = quad(scene, "q0", -3, 0);
      q1 = quad(scene, "q1", 3, 0);
    });
    q0.billboardMode = Mesh.BILLBOARDMODE_ALL;
    frames(2);
    /** How often its world matrix was computed. */
    const computed = (mesh: AbstractMesh) => (mesh as unknown as { _childUpdateId: number })._childUpdateId;
    const [turned, still] = [computed(q0), computed(q1)];
    compositor.setCamera("hud", { x: 0, y: 0, rotation: 30, zoom: 1 });
    frames();
    expect(computed(q0)).toBeGreaterThan(turned);
    expect(computed(q1)).toBe(still);
  });

  it("takes Babylon's full path for a frame it cannot represent, and counts why", async () => {
    let q0!: Mesh;
    const { scene, frames, work } = await layer((scene) => {
      q0 = quad(scene, "q0", -3, 0);
      quad(scene, "q1", 0, 2);
    });
    // A level of detail is chosen per frame by Babylon's preparation.
    q0.addLODLevel(1000, null);
    expect(blended(frames(2))).toEqual(["q1", "q0"]);
    expect(work().fallbacks).toEqual({ lod: 2 });
    q0.removeLODLevel(null);
    const retained = work().retainedFrames;
    expect(blended(frames())).toEqual(["q1", "q0"]);
    expect(work().retainedFrames).toBe(retained + 1);
    // Without a batcher (the batching proof turns it off) the list draws nothing.
    setSceneDrawBatching(scene, false);
    frames();
    expect(work().fallbacks).toEqual({ lod: 2, batcher: 1 });
  });

  it("heals a change nothing heard at its next periodic check, and counts it", async () => {
    let q0!: Mesh;
    const { frames, work } = await layer((scene) => {
      q0 = quad(scene, "q0", -3, 0);
      quad(scene, "q1", 0, 2);
    });
    // Bounds replaced without a pose or geometry change: the cull would now leave it out.
    q0.getBoundingInfo().reConstruct(new Vector3(500, 500, 0), new Vector3(501, 501, 0), q0.getWorldMatrix());
    expect(blended(frames())).toEqual(["q1", "q0"]);
    frames(100);
    expect(work().heals).toBe(0);
    frames(20);
    expect(work()).toMatchObject({ heals: 1, mismatches: 0 });
    expect(work().mismatchDetails).toEqual(["group 0 blended: Babylon 1, retained 2, first difference at 1 (none / q0)"]);
    expect(blended(frames())).toEqual(["q1"]);
  });

  it("checks every fourth frame against Babylon's while verifying, and counts a difference as a mismatch", async () => {
    let q0!: Mesh;
    const { frames, work } = await layer((scene) => {
      q0 = quad(scene, "q0", -3, 0);
      quad(scene, "q1", 0, 2);
      quad(scene, "q2", 3, 1, { opaque: true });
    });
    verifyLayerDrawLists(true);
    const checked = work().checkedFrames;
    frames(8);
    expect(work()).toMatchObject({ checkedFrames: checked + 2, mismatches: 0 });
    q0.getBoundingInfo().reConstruct(new Vector3(500, 500, 0), new Vector3(501, 501, 0), q0.getWorldMatrix());
    frames(4);
    expect(work()).toMatchObject({ mismatches: 1, heals: 0 });
  });

  it("handles scoped readiness marks incrementally and keeps orthographic X/Y motion order-invariant", async () => {
    let q0!: Mesh, q1!: Mesh;
    const { scene, frames, work } = await layer((scene) => {
      q0 = quad(scene, "q0", -2, 0);
      q1 = quad(scene, "q1", 2, 0);
    });
    frames(2);
    const before = work();
    // Moving a quad in X/Y on an orthographic Scene Layer leaves signed view-Z unchanged: zero relists.
    q0.position.x = 6;
    q0.position.y = -3;
    frames(2);
    expect(work().relists).toBe(before.relists);
    expect(work().fullReads).toBe(before.fullReads);
    // Scoped readiness marks re-read only the named mesh without triggering a full layer read.
    markSceneReadinessDirty(scene, "layerStyle", [q0]);
    frames(1);
    expect(work().fullReads).toBe(before.fullReads);
    expect(work().fullReadReasons.readiness ?? 0).toBe(before.fullReadReasons.readiness ?? 0);
    expect(work().rereads).toBeGreaterThan(before.rereads);
    // Unscoped readiness marks still trigger a full layer read.
    markSceneReadinessDirty(scene, "renderSettings");
    frames(1);
    expect(work().fullReads).toBe(before.fullReads + 1);
    expect(work().fullReadReasons.readiness).toBe((before.fullReadReasons.readiness ?? 0) + 1);
    expect(q1.isDisposed()).toBe(false);
  });
  it("fades a visual of the paint order across full opacity without asking its readiness, and asks where the crossing changes the draw", async () => {
    const meshes: Record<string, Mesh> = {};
    const { scene, compositor, frames, work } = await layer((scene) => {
      meshes.hud = quad(scene, "hud", -3, 0, { opaque: true });
      quad(scene, "still", 0, 0, { opaque: true });
      meshes.above = quad(scene, "above", 3, 0, { opaque: true });
      meshes.above.renderingGroupId = RENDERING_GROUP.world;
      meshes.standard = MeshBuilder.CreatePlane("standard", { size: 1 }, scene);
      meshes.standard.material = new StandardMaterial("standard", scene);
      meshes.standard.position.x = 6;
      applyOverlayVisualStyle(meshes.standard, {});
    });
    const { hud, above, standard } = meshes as Record<"hud" | "above" | "standard", Mesh>;
    const checks = () => compositor.diagnostics()[0]!.work.strictReadinessChecks;
    checks();
    frames(2);
    const before = { checks: checks(), rereads: work().rereads };
    expect(batchedAlpha(scene, -3)).toEqual({ alpha: 1, use: -1 });
    applyOverlayVisualStyle(hud, { opacity: 0.5 });
    frames();
    expect(batchedAlpha(scene, -3)).toEqual({ alpha: 0.5, use: 1 });
    applyOverlayVisualStyle(hud, { opacity: 1 });
    frames();
    expect(batchedAlpha(scene, -3)).toEqual({ alpha: 1, use: -1 });
    // Faded by an ancestor's Opacity alike.
    setOverlayInheritedOpacity(scene, "hud", 0.25);
    frames();
    expect(batchedAlpha(scene, -3)).toEqual({ alpha: 0.25, use: 1 });
    expect({ checks: checks(), rereads: work().rereads }).toEqual(before);
    // Outside the paint order the visual moves to the blended list and back, and a Standard Material blends anew.
    const lists = (name: string) => frames().filter((list) => list.names.includes(name)).map((list) => list.transparent);
    expect(lists("above")).toEqual([false]);
    applyOverlayVisualStyle(above, { opacity: 0.5 });
    expect(lists("above")).toEqual([true]);
    expect(checks()).toBeGreaterThan(before.checks);
    applyOverlayVisualStyle(above, { opacity: 1 });
    expect(lists("above")).toEqual([false]);
    const asked = checks();
    expect(lists("standard")).toEqual([false]);
    applyOverlayVisualStyle(standard, { opacity: 0.5 });
    expect(lists("standard")).toEqual([true]);
    expect(checks()).toBeGreaterThan(asked);
  });
  it("draws a meter's new value by moving its fill alone, and hides and shows a part as the value empties and fills it", async () => {
    let meter!: Mesh;
    const at = (value: number) => ({ classId: "2DProgressBarComponent", properties: { width: 4, height: 1, min: 0, max: 10, value } });
    const { scene, compositor, frames, work } = await layer((scene) => { meter = createUIControl2DMesh(scene, "meter", at(5)); });
    const control = uiControl2DMesh(meter)!;
    frames(2);
    const checks = () => compositor.diagnostics()[0]!.work.strictReadinessChecks;
    checks();
    const before = { checks: checks(), rereads: work().rereads }, reposed = work().reposes;
    expect(batchedX(scene)).toEqual([-1, 0]);
    const named: string[] = [];
    const reader = openRenderChangeReader(scene);
    control.update(at(7.5));
    expect(blended(frames())).toEqual(["meter", "meter:track", "meter:fill"]);
    // A fill of 3 of the meter's 4 units, from its left end.
    expect(batchedX(scene)).toEqual([-0.5, 0]);
    reader.drain((node, kinds) => { named.push(`${node.name} ${kinds}`); });
    reader.dispose();
    expect(named).toEqual([`meter:fill ${RenderChange.Transform}`]);
    expect({ checks: checks(), rereads: work().rereads }).toEqual(before);
    expect(work().reposes).toBe(reposed + 1);
    control.update(at(0));
    expect(blended(frames())).toEqual(["meter", "meter:track"]);
    control.update(at(10));
    expect(blended(frames())).toEqual(["meter", "meter:track", "meter:fill"]);
    expect(batchedX(scene)).toEqual([0]);
  });
  it("does nothing again in a steady layer of quads, a sprite, a text and a control", async () => {
    let q0!: Mesh;
    const { engine, scene, compositor, frames, work } = await layer((scene) => {
      q0 = quad(scene, "q0", -3, 0, { opaque: true });
      quad(scene, "q1", 0, 2);
      const image = RawTexture.CreateRGBATexture(new Uint8Array(64).fill(255), 4, 4, scene, false, false, Texture.NEAREST_SAMPLINGMODE);
      const sprite = createSpriteQuad(scene, "sprite", { pivot: { x: 0.5, y: 0.5 }, width: 64, height: 64 }, 100);
      setUnlitMaterial(sprite, { textured: true, backFaceCulling: true, fog: true, role: "world" },
        { texture: image, color: [1, 1, 1], alpha: 1, cutoff: 0.4, blend: false, textureAlpha: true });
      createText2DMesh(scene, "text", { text: "Steady", size: 1, renderer: "bitmap" }).position.y = 4;
      createUIControl2DMesh(scene, "slider", { classId: "2DSliderComponent", properties: { width: 4, height: 1, min: 0, max: 10, value: 5 } }).position.y = -4;
    });
    // The shared page takes the sprite's image, and the draws that sample it settle.
    frames(4);
    const { fallbackFrames, checkedFrames, fullReads, rereads, reposes, relists, keptOrders, retainedFrames } = work();
    const renderer = () => {
      const { strictReadinessChecks, shadowAdmissions, graphBuilds } = compositor.diagnostics()[0]!.work;
      return { strictReadinessChecks, shadowAdmissions, graphBuilds };
    };
    renderer();
    frames();
    const batching = sceneDrawBatchWork(scene)!, before = renderer();
    // Who is asked how it blends outside its own draw.
    const asked: string[] = [];
    let drawing = false;
    const batcher = sceneDrawBatcher(scene)!, draw = batcher.draw.bind(batcher);
    batcher.draw = (...args) => {
      drawing = true;
      try { draw(...args); } finally { drawing = false; }
    };
    for (const material of new Set(scene.meshes.map((mesh) => mesh.material))) {
      if (!material) continue;
      const blends = material.needAlphaBlendingForMesh.bind(material);
      vi.spyOn(material, "needAlphaBlendingForMesh").mockImplementation((mesh) => {
        if (!drawing) asked.push(mesh.name);
        return blends(mesh);
      });
    }
    const uploads = [vi.spyOn(engine, "updateDynamicVertexBuffer"), vi.spyOn(engine, "updateDynamicIndexBuffer"), vi.spyOn(engine, "createVertexBuffer"),
      vi.spyOn(engine, "createDynamicVertexBuffer"), vi.spyOn(engine, "createIndexBuffer")];
    const changes = openRenderChangeReader(scene);
    for (let frame = 0; frame < 10; frame += 1) {
      frames();
      expect(compositor.frameStats).toMatchObject({ uploads: 0, beforeWorld: { uploads: 0 } });
    }
    expect(asked).toEqual([]);
    expect(changes.pending()).toBe(false);
    changes.dispose();
    for (const upload of uploads) expect(upload).not.toHaveBeenCalled();
    expect(renderer()).toEqual(before);
    expect(work()).toMatchObject({ fallbackFrames, checkedFrames, fullReads, rereads, reposes, relists, keptOrders, retainedFrames: retainedFrames + 11 });
    const { rereadMembers, fullMembers, regroupedPasses, tightenedPasses, fullPasses, heals } = batching;
    expect(sceneDrawBatchWork(scene)).toMatchObject({ rereadMembers, fullMembers, regroupedPasses, tightenedPasses, fullPasses, heals });
    // One that leaves the paint order draws by its own alpha, and blends again once back.
    const opaque = () => frames().filter((list) => !list.transparent).flatMap((list) => list.names);
    q0.renderingGroupId = RENDERING_GROUP.world;
    expect(opaque()).toEqual(["q0"]);
    q0.renderingGroupId = RENDERING_GROUP.background;
    expect(opaque()).toEqual([]);
  });
});
