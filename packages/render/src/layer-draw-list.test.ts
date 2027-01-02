import { UniversalCamera } from "@babylonjs/core/Cameras/universalCamera";
import { BoundingInfo } from "@babylonjs/core/Culling/boundingInfo";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import "@babylonjs/core/Meshes/instancedMesh";
import type { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import type { Material } from "@babylonjs/core/Materials/material";
import type { DataBuffer } from "@babylonjs/core/Buffers/dataBuffer";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Scene as BabylonScene, type Scene } from "@babylonjs/core/scene";
import { afterEach, describe, expect, it, vi } from "vitest";
import { sceneDrawBatcher } from "./draw-batching";
import { adaptNullEngineFrameGraph } from "./framegraph-test-fixtures";
import { drawLayersFullPath, layerDrawListWork, verifyLayerDrawLists } from "./layer-draw-list";
import { sceneDrawBatchWork, setSceneDrawBatching } from "./overlay-draw-batcher";
import { applyOverlayUnlitMaterial } from "./overlay-texture-quad";
import { applyOverlayVisualStyle, setOverlayInheritedOpacity } from "./overlay-visual-style";
import { SceneLayerCompositor, type SceneLayerCompositorOptions } from "./scene-layer-compositor";
import { layerCanvas } from "./scene-layer-canvas-fixtures";
import { openRenderChangeReader, RenderChange } from "./render-change-journal";
import { configureOverlayPaintOrder, OverlayPaintOrder, overlayPaintKey } from "./overlay-paint-order";
import { createUIControl2DMesh, uiControl2DMesh } from "./ui-controls2d-mesh";
import { markSceneReadinessDirty } from "./scene-readiness-signal";
import { applyComponentSorting, RENDERING_GROUP } from "./sorting";
import { createSpriteQuad } from "./sprite-quad";
import { createText2DMesh, text2DMeshLayout, text2DRedraw } from "./text2d-mesh";
import { setUnlitMaterial } from "./unlit-material";
import { parseLayerComponentProperties, type LayerComponentHost } from "@haptic/core";
import { tableDrops } from "@haptic/test-kit";

/** How often a layer's safety checks run: a test that counts what a frame costs turns them off (`workOf`). */
const checks = vi.hoisted(() => ({ interval: 0 }));
vi.mock("./layer-drawable-meshes", async (load) => {
  const module = await load<typeof import("./layer-drawable-meshes")>();
  checks.interval = module.LAYER_FULL_CHECK_INTERVAL;
  return { ...module, get LAYER_FULL_CHECK_INTERVAL() { return checks.interval; } };
});
const checkInterval = checks.interval;

const engines: NullEngine[] = [];
afterEach(() => {
  checks.interval = checkInterval;
  verifyLayerDrawLists(false);
  vi.restoreAllMocks();
  for (const engine of engines.splice(0)) engine.dispose();
});

/**
 * A Play compositor with one Scene Layer, its camera 10 units in front of the origin, looking along +Z; `screen` makes it
 * a Screen Layer Component's, on a node in front of a world camera.
 */
async function layer(build: (scene: Scene) => void, screen?: LayerComponentHost) {
  const options = { renderWidth: 1280, renderHeight: 720, textureSize: 512, deterministicLockstep: false, lockstepMaxSteps: 1 };
  const engine = adaptNullEngineFrameGraph(new NullEngine(options));
  engines.push(engine);
  const gpu = recordBuffers(engine);
  let host: Partial<SceneLayerCompositorOptions> = {};
  if (screen) {
    const world = new BabylonScene(engine), node = new Mesh("node", world);
    const camera = world.activeCamera = new UniversalCamera("world", new Vector3(0, 0, -10), world);
    host = { worldScene: world, worldCamera: () => camera, hostNode: () => node };
  }
  const compositor = new SceneLayerCompositor({ engine, ...host });
  const { scene } = compositor.create({ type: "sceneLayerCreate", layerId: "hud", assetGuid: "hud", zOrder: 0, ownerSceneGuid: null, canvas: layerCanvas(32, 18), ...(screen ? { host: screen } : {}) });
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
  return {
    engine, compositor, scene, frames, gpu, work: () => layerDrawListWork(scene)!,
    /** The blended list of the last frame, by mesh name; empty when it drew none. */
    drawn: () => blended(handed),
    /** Gives the engine's output another width, as a resized window does. */
    resize: (width: number) => { options.renderWidth = width; },
  };
}

/** A write of a buffer: the elements from and to, and whether the buffer was made with it. */
interface BufferWrite { buffer: DataBuffer; from: number; to: number; made: boolean }

/** Keeps what the GPU would hold of each vertex and index buffer `engine` makes, and the writes of them in order. */
function recordBuffers(engine: NullEngine) {
  const held = new Map<DataBuffer, Float64Array>(), writes: BufferWrite[] = [];
  const make = (buffer: DataBuffer, data: ArrayLike<number>) => {
    held.set(buffer, Float64Array.from(data));
    writes.push({ buffer, from: 0, to: data.length, made: true });
    return buffer;
  };
  const write = (buffer: DataBuffer, data: ArrayLike<number>, from: number) => {
    held.get(buffer)!.set(data, from);
    writes.push({ buffer, from, to: from + data.length, made: false });
  };
  const { createVertexBuffer, createDynamicVertexBuffer, createIndexBuffer } = engine;
  engine.createVertexBuffer = (data) => make(createVertexBuffer.call(engine, data), data as Float32Array);
  engine.createDynamicVertexBuffer = (data) => make(createDynamicVertexBuffer.call(engine, data), data as Float32Array);
  engine.createIndexBuffer = (data) => make(createIndexBuffer.call(engine, data), data);
  engine.updateDynamicVertexBuffer = (buffer, data, offset) => write(buffer as DataBuffer, data as Float32Array, (offset ?? 0) / 4);
  engine.updateDynamicIndexBuffer = (buffer, data, offset) => write(buffer as DataBuffer, data, offset ?? 0);
  return {
    writes,
    /** What the vertices `mesh` draws hold of `kind`. */
    vertices(mesh: Mesh, kind: string): number[][] {
      const view = mesh.getVertexBuffer(kind)!, data = held.get(view.getBuffer()!)!, stride = view.byteStride / 4, start = view.byteOffset / 4;
      return Array.from({ length: mesh.subMeshes[0]!.verticesCount }, (_, vertex) => [...data.slice(start + vertex * stride, start + vertex * stride + view.getSize())]);
    },
    /** The vertices `mesh`'s triangles draw. */
    indices: (mesh: Mesh): number[] => [...held.get(mesh.geometry!.getIndexBuffer()!)!.slice(0, mesh.subMeshes[0]!.indexCount)],
  };
}

/** Where each member of the batches drawn last frame stands (x, y), in their order, as uploaded. */
function placed({ scene, gpu }: Awaited<ReturnType<typeof layer>>): number[][] {
  const places: number[][] = [];
  for (const mesh of sceneDrawBatcher(scene)!.outputs() as Mesh[]) {
    if (!mesh.isVerticesDataPresent("batchWorld0")) continue;
    const y = gpu.vertices(mesh, "batchWorld1");
    gpu.vertices(mesh, "batchWorld0").forEach((row, vertex) => {
      const at = [row[3]!, y[vertex]![3]!], last = places.at(-1);
      if (last?.[0] !== at[0] || last?.[1] !== at[1]) places.push(at);
    });
  }
  return places;
}

/** A unit quad of the overlay unlit Material at (x, y, z), blended by its tint's alpha unless `opaque`. */
function quad(scene: Scene, name: string, x: number, z = 0, options: { opaque?: boolean; y?: number } = {}): Mesh {
  const mesh = MeshBuilder.CreatePlane(name, { size: 1 }, scene);
  applyOverlayUnlitMaterial(mesh);
  mesh.position.set(x, options.y ?? 0, z);
  applyOverlayVisualStyle(mesh, { tint: [0.2, 0.3, 0.5, options.opaque ? 1 : 0.8] });
  return mesh;
}

/** A Sprite's quad on a Sorting Layer of the Scene Layer: cut out, or see-through with `alpha` below 1. */
function sprite(scene: Scene, name: string, order: number, options: { alpha?: number; x?: number; z?: number } = {}): Mesh {
  const mesh = MeshBuilder.CreatePlane(name, { size: 1 }, scene);
  const texture = RawTexture.CreateRGBATexture(new Uint8Array(4).fill(255), 1, 1, scene);
  setUnlitMaterial(mesh, { textured: true, backFaceCulling: true, fog: false, role: "world" }, { texture, color: [1, 1, 1], alpha: 1, cutoff: 0.4, blend: false, textureAlpha: true });
  mesh.visibility = options.alpha ?? 1;
  mesh.position.set(options.x ?? 0, 0, options.z ?? 0);
  applyComponentSorting(mesh, ["Background", "Default", "Foreground"], "Default", order);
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

/** What `workOf` counts of frames in which a layer's visuals cost nothing. */
const NOTHING = {
  changed: [], asked: [], probes: 0, rereads: 0, reposes: 0, relists: 0, fullReads: 0, members: 0, regrouped: 0, laidOut: [], pages: 0, uploads: [],
} as const;

/**
 * Counts what `change` and the frames drawn after it cost the layer's visuals: those the render change journal names,
 * those asked whether they are ready (by the cull, a probe or their Material), strict probes, the draw list's and the
 * batcher's work, the texts laid out again, glyph page uploads, and what is written into vertex and index buffers (a
 * batch's by its kind, a visual's own by its name and kind, `new` for one made, and the elements from and to). The
 * safety checks, which ask a visual now and then, are off from here on (`checks`).
 */
function workOf({ scene, compositor, frames, gpu, work }: Awaited<ReturnType<typeof layer>>, texts: Record<string, Mesh> = {}) {
  checks.interval = Infinity;
  const asked = new Set<string>();
  // The batches' own meshes are not the Scene's.
  const note = (mesh: AbstractMesh) => { if (scene.meshes.includes(mesh)) asked.add(mesh.name); };
  const isReady = Mesh.prototype.isReady;
  vi.spyOn(Mesh.prototype, "isReady").mockImplementation(function (this: Mesh, ...args) {
    note(this);
    return isReady.apply(this, args);
  });
  const gated = new Set<Material>();
  const gate = () => {
    for (const { material } of scene.meshes) {
      if (!material || gated.has(material)) continue;
      gated.add(material);
      const ready = material.isReadyForSubMesh.bind(material);
      vi.spyOn(material, "isReadyForSubMesh").mockImplementation((mesh, ...args) => { note(mesh); return ready(mesh, ...args); });
    }
  };
  gate();
  const uploaded = ({ buffer, from, to, made }: BufferWrite): [kind: string, from: number, to: number] => {
    const outputs = sceneDrawBatcher(scene)!.outputs() as Mesh[];
    for (const mesh of [...outputs, ...(scene.meshes as Mesh[])]) {
      const kind = mesh.geometry?.getIndexBuffer() === buffer ? "index" : mesh.getVerticesDataKinds().find((name) => mesh.getVertexBuffer(name)?.getBuffer() === buffer);
      if (kind) return [`${made ? "new " : ""}${scene.meshes.includes(mesh) ? `${mesh.name} ` : ""}${kind}`, from, to];
    }
    return ["other", from, to];
  };
  const changes = openRenderChangeReader(scene);
  let probes = 0;
  const read = () => {
    // A hidden Layer Component's layer is not listed: nothing of it was probed.
    probes = compositor.diagnostics()[0]?.work.strictReadinessChecks ?? probes;
    const list = work(), batches = sceneDrawBatchWork(scene)!;
    return {
      probes, rereads: list.rereads, reposes: list.reposes, relists: list.relists,
      fullReads: list.fullReads, members: batches.rereadMembers + batches.fullMembers, regrouped: batches.regroupedPasses,
    };
  };
  return (change: () => void = () => {}, draw: () => void = () => { frames(); }) => {
    const before = read(), layouts = Object.entries(texts).map(([name, mesh]) => [name, mesh, text2DMeshLayout(mesh)] as const);
    asked.clear();
    gpu.writes.length = 0;
    change();
    gate();
    draw();
    const after = read(), changed: string[] = [];
    changes.drain((node) => { changed.push(node.name); });
    const counts = Object.fromEntries(Object.entries(after).map(([key, value]) => [key, value - before[key as keyof typeof before]])) as typeof after;
    return {
      ...counts, changed: changed.sort(), asked: [...asked].sort(), pages: compositor.frameStats.uploads, uploads: gpu.writes.map(uploaded),
      laidOut: layouts.filter(([, mesh, layout]) => text2DMeshLayout(mesh) !== layout).map(([name]) => name),
    };
  };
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

  it("draws a see-through Sprite under the opaque one over it, from the retained lists as on Babylon's full path", async () => {
    let ghost!: Mesh;
    const { frames, work } = await layer((scene) => {
      sprite(scene, "cover", 1);
      ghost = sprite(scene, "ghost", 0, { alpha: 0.5 });
      sprite(scene, "under", -1);
      sprite(scene, "beside", 1, { x: 3 });
      sprite(scene, "fog", 0, { alpha: 0.5, z: -1 });
    });
    verifyLayerDrawLists(true);
    const before = { ...work() };
    const seen = new Set<string>();
    for (let index = 0; index < 8; index += 1) seen.add(frames().flatMap(({ names }) => names).join(" "));
    expect([...seen]).toEqual(["under beside cover ghost cover fog"]);
    // Two of the eight frames took the full path, and its lists were the retained ones.
    expect([work().checkedFrames - before.checkedFrames, work().retainedFrames - before.retainedFrames, work().mismatches, work().mismatchDetails]).toEqual([2, 6, 0, []]);
    ghost.position.x = -3;
    expect(frames().flatMap(({ names }) => names).join(" ")).toBe("under beside cover ghost fog");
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

  it("drops and draws a still visual again, and places it among the others, in the frame its bounds alone are replaced", async () => {
    let q0!: Mesh;
    const { frames, work } = await layer((scene) => {
      q0 = quad(scene, "q0", -3, 0);
      quad(scene, "q1", 0, 2);
    });
    const own = q0.getBoundingInfo(), before = work();
    const bounds = (x: number, z: number) => new BoundingInfo(new Vector3(x, -0.5, z), new Vector3(x + 1, 0.5, z), q0.getWorldMatrix());
    q0.setBoundingInfo(bounds(500, 0));
    expect(blended(frames())).toEqual(["q1"]);
    q0.setBoundingInfo(own);
    expect(blended(frames())).toEqual(["q1", "q0"]);
    // Blended draws sort by the depth of their bounds' centre: past the other, it draws first.
    q0.setBoundingInfo(bounds(-0.5, 5));
    expect(blended(frames())).toEqual(["q0", "q1"]);
    expect(work()).toMatchObject({ fullReads: before.fullReads, checkedFrames: before.checkedFrames, heals: 0 });
    // Still in view and in its place, it alone is asked again, and the frame after asks nothing.
    const { rereads, reposes, relists } = work();
    q0.setBoundingInfo(bounds(-0.5, 5));
    frames();
    expect(work()).toMatchObject({ rereads, reposes: reposes + 1, relists });
    frames();
    expect(work()).toMatchObject({ rereads, reposes: reposes + 1, relists });
  });

  it("draws a source alone from the retained lists as soon as its last instance is disposed", async () => {
    let source!: Mesh, instance!: AbstractMesh;
    const { frames, work } = await layer((scene) => {
      scene.getEngine().getCaps().instancedArrays = true;
      source = MeshBuilder.CreatePlane("source", { size: 1 }, scene);
      source.material = new StandardMaterial("surface", scene);
      source.position.x = -3;
      instance = source.createInstance("instance");
      instance.position.x = 3;
    });
    // What each draw of the source finds to draw, itself counted, as the draw asks it.
    type Batches = { _getInstancesRenderList(subMeshId: number): { visibleInstances: (unknown[] | null)[]; renderSelf: boolean[] } };
    const asked: number[] = [], render = source.render.bind(source);
    source.render = (subMesh, alpha, replacement) => {
      const batch = (source as unknown as Batches)._getInstancesRenderList(subMesh._id);
      asked.push(batch.visibleInstances[subMesh._id]!.length + Number(batch.renderSelf[subMesh._id]));
      return render(subMesh, alpha, replacement);
    };
    const copies = () => { asked.length = 0; frames(); return [...asked]; };
    expect(copies()).toEqual([2]);
    // Babylon's own path while an instance lives.
    expect(work().fallbacks.instances).toBeGreaterThan(0);
    instance.dispose();
    const { retainedFrames, fallbacks } = work(), before = fallbacks.instances;
    for (let index = 0; index < 5; index++) expect(copies()).toEqual([1]);
    expect(work().retainedFrames).toBeGreaterThanOrEqual(retainedFrames + 4);
    expect(work().fallbacks.instances).toBe(before);
  });

  it("heals a change nothing heard at its next periodic check, and counts it", async () => {
    let q0!: Mesh;
    const { frames, work } = await layer((scene) => {
      q0 = quad(scene, "q0", -3, 0);
      quad(scene, "q1", 0, 2);
    });
    // Bounds written in place without a pose or geometry change: the cull would now leave it out.
    q0.getBoundingInfo().reConstruct(new Vector3(500, 500, 0), new Vector3(501, 501, 0), q0.getWorldMatrix());
    expect(blended(frames())).toEqual(["q1", "q0"]);
    frames(24);
    expect(work().heals).toBe(0);
    frames(8);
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
  it("follows a paint order configured again, and a Material that blends no visual, in the next frame", async () => {
    let a!: Mesh;
    const { scene, frames, work } = await layer((scene) => {
      a = quad(scene, "a", -1, 0, { opaque: true });
      quad(scene, "b", 1, 0, { opaque: true });
    });
    /** The blended draws, then the others. */
    const lists = () => {
      const drawn = frames();
      return [blended(drawn), drawn.filter((list) => !list.transparent).flatMap((list) => list.names)];
    };
    const ordered = (...names: string[]) => {
      const order = new OverlayPaintOrder();
      names.forEach((name, rank) => order.set(name, overlayPaintKey(rank + 1)));
      return order;
    };
    // Orders of as many writes, so that their revisions are the same.
    configureOverlayPaintOrder(scene, ordered("a", "b"), RENDERING_GROUP.background);
    expect(lists()).toEqual([["a", "b"], []]);
    const order = ordered("b", "a");
    configureOverlayPaintOrder(scene, order, RENDERING_GROUP.background);
    expect(lists()).toEqual([["b", "a"], []]);
    // Ordering another group, the Scene leaves these visuals to their own alpha, which is 1; and takes them back.
    configureOverlayPaintOrder(scene, order, RENDERING_GROUP.world);
    expect(lists()).toEqual([[], ["a", "b"]]);
    configureOverlayPaintOrder(scene, order, RENDERING_GROUP.background);
    expect(lists()).toEqual([["b", "a"], []]);
    // A Standard Material blends by its own alpha in any group, and the unlit Material every visual of this one.
    const unlit = a.material;
    a.material = new StandardMaterial("opaque", scene);
    expect(lists()).toEqual([["b"], ["a"]]);
    a.material = unlit;
    expect(lists()).toEqual([["b", "a"], []]);
    expect(work()).toMatchObject({ fallbackFrames: 0, heals: 0, checkedFrames: 0 });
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

  it("reads, probes, lays out and uploads just the visual that a text's change, a hide and show, a move or its making names, and draws it so", async () => {
    const meshes: Record<string, Mesh> = {}, texts: Record<string, Mesh> = {};
    const context = await layer((scene) => {
      for (const [name, x] of [["q0", -6], ["q1", -3], ["q2", 0]] as const) meshes[name] = quad(scene, name, x);
      for (const [name, text, y] of [["still", "AB", 4], ["score", "CD", -4]] as const) {
        texts[name] = createText2DMesh(scene, name, { text, size: 1, renderer: "bitmap" });
        texts[name].position.y = y;
      }
    });
    const { scene, frames, gpu, drawn } = context;
    frames(3);
    const work = workOf(context, texts), { q1 } = meshes as Record<"q1", Mesh>;
    const glyphs = [[0, 4], [0, -4]];
    expect(work()).toEqual(NOTHING);
    expect(drawn()).toEqual(["q0", "q1", "q2", "still:glyphs:0", "score:glyphs:0"]);
    expect(placed(context)).toEqual([[-6, 0], [-3, 0], [0, 0], ...glyphs]);

    // One made now is counted as those there from the start are, and no other is read or asked. Beside the texts, which
    // are drawn before it, it joins the quads' batch.
    const { uploads: joined, ...made } = work(() => { quad(scene, "q3", 15); });
    expect(made).toEqual({ changed: ["q3"], asked: ["q3"], probes: 1, rereads: 2, reposes: 0, relists: 1, fullReads: 0, members: 1, regrouped: 1, laidOut: [], pages: 0 });
    // Its own new buffers, then its part of the quads' batch.
    const kindsOf = (name: string) => ["index", "normal", "position", "uv"].map((kind) => `new ${name} ${kind}`);
    expect(joined.map(([kind]) => kind).sort()).toEqual(["batchColor", "batchWorld0", "index", ...kindsOf("q3"), "position", "uv"]);
    const all = ["q0", "q1", "q2", "still:glyphs:0", "score:glyphs:0", "q3"], still = [[0, 0], [15, 0], ...glyphs];
    expect(drawn()).toEqual(all);
    expect(placed(context)).toEqual([[-6, 0], [-3, 0], ...still]);
    expect(work()).toEqual(NOTHING);

    // A longer text with glyphs its page lacks: its pick plane and its glyphs' one mesh. The six members that draw are
    // the four quads and a mesh of glyphs a text.
    const { uploads, ...text } = work(() => text2DRedraw(texts.score!, { text: "EFGH", size: 1, renderer: "bitmap" })!.apply());
    const own = ["score", "score:glyphs:0"];
    expect(text).toEqual({ changed: own, asked: own, probes: 0, rereads: 2, reposes: 0, relists: 1, fullReads: 0, members: 1, regrouped: 1, laidOut: ["score"], pages: 1 });
    // Its two meshes' own new buffers, and in the texts' batch what is past the eight vertices of the text before it.
    expect(uploads.map(([kind]) => kind).sort()).toEqual(["batchColor", "batchWorld0", "index", ...own.flatMap(kindsOf), "position", "uv"]);
    const floats: Record<string, number> = { position: 3, uv: 2, batchWorld0: 12, batchColor: 20 };
    for (const [kind, from] of uploads) if (kind in floats) expect([kind, from]).toEqual([kind, Math.max(from, 8 * floats[kind]!)]);
    expect(work()).toEqual(NOTHING);
    // As many other letters go into the buffers it has: it alone is read, and no list or batch is made anew.
    const { uploads: again, ...rewritten } = work(() => text2DRedraw(texts.score!, { text: "HFGE", size: 1, renderer: "bitmap" })!.apply());
    expect(rewritten).toEqual({ changed: own, asked: ["score:glyphs:0"], probes: 0, rereads: 1, reposes: 1, relists: 0, fullReads: 0, members: 1, regrouped: 0, laidOut: ["score"], pages: 0 });
    // Its own letters' places and images, and in the texts' batch the images of its four letters after the other text's two.
    expect(again).toEqual([["score:glyphs:0 uv", 0, 32], ["score:glyphs:0 position", 0, 48], ["uv", 2 * 8, expect.any(Number)]]);
    work(() => text2DRedraw(texts.score!, { text: "EFGH", size: 1, renderer: "bitmap" })!.apply());
    expect(work()).toEqual(NOTHING);
    // Two letters and four are drawn, the four with the images of the new text's letters.
    const batch = (sceneDrawBatcher(scene)!.outputs() as Mesh[]).find((mesh) => gpu.vertices(mesh, "batchWorld1")[0]![3] === 4)!;
    const uvs = gpu.vertices(batch, "uv");
    expect(uvs).toHaveLength(6 * 4);
    expect(gpu.indices(batch)).toEqual([0, 1, 2, 3, 4, 5].flatMap((letter) => [0, 1, 2, 0, 2, 3].map((corner) => letter * 4 + corner)));
    const fresh = createText2DMesh(scene, "fresh", { text: "EFGH", size: 1, renderer: "bitmap" });
    const expected = Array.from((fresh.getChildMeshes()[0] as Mesh).getVerticesData("uv")!);
    expect(uvs.slice(8).flat()).toEqual(expected);
    expect(new Set(uvs.map(String)).size).toBe(6 * 4);
    work(() => { fresh.dispose(); });
    expect(work()).toEqual(NOTHING);
    expect(drawn()).toEqual(all);

    // Hidden, it leaves the list with nothing read; what follows it in the batch moves up. Shown, it alone is read.
    expect(work(() => { q1.isVisible = false; })).toMatchObject({ ...NOTHING, changed: ["q1"], relists: 1, regrouped: 1, uploads: [["batchWorld0", expect.any(Number), expect.any(Number)]] });
    expect(drawn()).toEqual(all.filter((name) => name !== "q1"));
    expect(placed(context)).toEqual([[-6, 0], ...still]);
    expect(work()).toEqual(NOTHING);
    expect(work(() => { q1.isVisible = true; })).toMatchObject({ ...NOTHING, changed: ["q1"], asked: ["q1"], rereads: 1, relists: 1, members: 1, regrouped: 1, uploads: [["batchWorld0", expect.any(Number), expect.any(Number)]] });
    expect(drawn()).toEqual(all);
    expect(placed(context)).toEqual([[-6, 0], [-3, 0], ...still]);
    expect(work()).toEqual(NOTHING);

    for (const y of [0.5, 1, 1.5]) {
      const { uploads: rows, ...move } = work(() => { q1.position.y = y; });
      expect({ ...move, uploads: [] }).toEqual({ ...NOTHING, changed: ["q1"], reposes: 1, members: 1 });
      // The second of the quads' batch: vertices 4 to 7, of twelve floats each.
      expect(rows).toHaveLength(1);
      expect(rows[0]![0]).toBe("batchWorld0");
      expect(rows[0]![1]).toBeGreaterThanOrEqual(48);
      expect(rows[0]![2]).toBeLessThanOrEqual(96);
      expect(placed(context)).toEqual([[-6, 0], [-3, y], ...still]);
    }
    expect(work()).toEqual(NOTHING);
  });

  it("reads nothing again of a Screen Layer Component's layer that is hidden and shown", async () => {
    const display = parseLayerComponentProperties({ space: "screen", drawSize: [32, 18] });
    const host: LayerComponentHost = { ...display, componentId: "layer", ownerActorGuid: "owner", ownerSlotId: 1, visible: true };
    const context = await layer((scene) => { quad(scene, "q0", -3); quad(scene, "q1", 0); }, host);
    const { compositor, frames } = context;
    frames(3);
    const work = workOf(context), drawn = () => blended(frames());
    const shown = drawn();
    expect(shown).toEqual(["q0", "q1"]);
    let names: string[] = [];
    const draw = () => { names = drawn(); };
    expect(work(() => compositor.setHost("hud", { ...host, visible: false }), draw)).toEqual(NOTHING);
    expect(names).toEqual([]);
    expect(work(undefined, draw)).toEqual(NOTHING);
    for (const change of [() => compositor.setHost("hud", host), () => {}]) {
      expect(work(change, draw)).toEqual(NOTHING);
      expect(names).toEqual(shown);
    }
  });

  it("reads each visual once for a resized output, lays out no text again and uploads nothing, and then does nothing", async () => {
    const texts: Record<string, Mesh> = {};
    const context = await layer((scene) => {
      quad(scene, "q0", -3);
      quad(scene, "q1", 0);
      for (const [name, y] of [["a", 4], ["b", -4]] as const) {
        texts[name] = createText2DMesh(scene, name, { text: "AB", size: 1, renderer: "bitmap" });
        texts[name].position.y = y;
      }
    });
    const { scene, compositor, frames, resize, drawn } = context;
    frames(3);
    const work = workOf(context, texts);
    /** How much of the output a unit of the layer takes across and up, as the last frame drew it. */
    const scale = () => { const { m } = scene.getTransformMatrix(); return [m[0]!, m[5]!]; };
    expect(work()).toEqual(NOTHING);
    const shown = drawn(), at = placed(context);
    expect(shown).toEqual(["q0", "q1", "a:glyphs:0", "b:glyphs:0"]);
    // The canvas's 32 by 18 units fill a 16 to 9 output: half the output is 16 units wide and 9 high.
    expect(scale()).toEqual([expect.closeTo(1 / 16, 6), expect.closeTo(1 / 9, 6)]);
    // The layer draws nothing until its frame graph is prepared for the new size.
    expect(work(() => resize(1000))).toEqual(NOTHING);
    expect(drawn()).toEqual([]);
    await compositor.prepare("hud", () => {});
    // Its new objects pass takes a list read in full, and the batcher groups at the new size what it holds unread.
    expect(work()).toEqual({ ...NOTHING, asked: ["a", "a:glyphs:0", "b", "b:glyphs:0", "q0", "q1"], fullReads: 1, relists: 1, regrouped: 1 });
    // At 1000 by 720 the same width shows, and 23.04 units of height.
    expect(scale()).toEqual([expect.closeTo(1 / 16, 6), expect.closeTo(1 / 11.52, 6)]);
    expect(drawn()).toEqual(shown);
    expect(placed(context)).toEqual(at);
    expect(work()).toEqual(NOTHING);
  });
});
