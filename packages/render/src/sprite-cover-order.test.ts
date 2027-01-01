import { Camera } from "@babylonjs/core/Cameras/camera";
import { UniversalCamera } from "@babylonjs/core/Cameras/universalCamera";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import { ParticleSystem } from "@babylonjs/core/Particles/particleSystem";
import { Scene } from "@babylonjs/core/scene";
import type { FrameGraphObjectRendererTask } from "@babylonjs/core/FrameGraph/Tasks/Rendering/objectRendererTask";
import { createDefaultTilemapPayload, normalizeTilesetPayload, setTile, type SpritePayload } from "@haptic/assets";
import { SNAPSHOT_FLAG_VISIBLE } from "@haptic/bridge";
import { passEnding, setSceneDrawBatcher } from "./draw-batching";
import { createSeededRng, DEFAULT_SORTING_LAYERS, type OverlayLayoutEntry } from "@haptic/core";
import { createDefaultMaterialDocument, lowerMaterialDocument } from "@haptic/shader-graph";
import { afterEach, describe, expect, it, vi } from "vitest";
import { allocatedBytesPerCall } from "@haptic/test-kit/allocated-bytes";
import { CameraShakeView } from "./camera-shake-view";
import { CoverInputs } from "./cover-inputs";
import { ForwardSceneFrameGraph } from "./framegraph-forward-scene";
import { adaptNullEngineFrameGraph } from "./framegraph-test-fixtures";
import { createHeadlessEngine } from "./large-world";
import { compileMaterialPlan } from "./material-compiler";
import { applyEditorLayoutClips } from "./overlay-layout-render";
import { beginProjectionOverscan, endProjectionOverscan } from "./pixel-art-overscan";
import { encodeRgbaPng } from "./png-encode";
import { ResourceCache } from "./resource-cache";
import { drawOnlySeamlessArea, type SeamlessView } from "./seamless-view";
import { applyAssignMesh, applySnapshotToScene, applySpriteLookCommand, applyTilemapCellsCommand, createSnapshotSceneBinding, despawnPlaySlot, disposeSnapshotBinding, notePlaySnapshotReceived } from "./snapshot-apply";
import { applyComponentSorting, configureCutoutSorting, RENDERING_GROUP } from "./sorting";
import { isWorldSpriteBatchMesh } from "./sprite-batch-block";
import { sceneCoverPlanner, setSceneCoverPlanner, SpriteCoverPlan } from "./sprite-cover-order";
import { markWaterSurfaceMesh } from "./water-mesh-surface";
import { setSceneWorldDebug } from "./world-debug";
import { batchedSpriteOf, ejectBatchedSprite, findWorldSpriteBatcher, setSceneWorldSpriteBatching, worldSpriteBatcher, worldSpriteBatchStats } from "./world-sprite-batcher";

/** What lies on what after `draws`: each visual where it was drawn last, as one that covers may draw once more over what it covers. */
const seen = (draws: readonly (readonly string[])[]): string[] => draws.flat().filter((name, index, all) => all.lastIndexOf(name) === index);

let dispose: (() => void) | undefined;
afterEach(() => { vi.restoreAllMocks(); dispose?.(); dispose = undefined; });

/** One visual of the world: 100 units wide and high about its place, opaque unless `alpha` is below 1. */
interface Visual { name: string; x?: number; y?: number; z?: number; order?: number; layer?: string; alpha?: number; map?: "map" | "wide"; image?: "a" | "b"; shading?: "3d"; /** Hidden in the game, or not spawned. */ hidden?: boolean; gone?: boolean }

const IMAGE = encodeRgbaPng(4, 4, new Uint8Array(64).fill(255));
const sprite = (textureGuid: string): SpritePayload => ({
  textureGuid, pixelsPerUnit: 1, pivot: { x: 0.5, y: 0.5 }, width: 1, height: 1,
  collision: [{ kind: "box" as const, x: 0, y: 0, width: 1, height: 1, blocks: "physicsAndLight" as const }],
});

/**
 * A Play world of sprites and tilemaps seen along Z by an orthographic camera 1600 × 900 units wide, from `eye`, batched
 * (`batching`) or each a quad of its own. Each visual is an actor named `name`, which decides a tie.
 */
function world(batching: boolean, visuals: Visual[], eye = new Vector3(0, 0, -1000)) {
  const engine = adaptNullEngineFrameGraph(createHeadlessEngine());
  engine.getCaps().instancedArrays = true;
  const scene = new Scene(engine);
  configureCutoutSorting(scene);
  const camera = new UniversalCamera("camera", eye, scene);
  camera.setTarget(Vector3.Zero());
  camera.minZ = 1; camera.maxZ = 10_000;
  camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
  camera.orthoLeft = -800; camera.orthoRight = 800; camera.orthoTop = 450; camera.orthoBottom = -450;
  scene.activeCamera = camera;
  setSceneWorldSpriteBatching(scene, batching);
  const binding = createSnapshotSceneBinding();
  const resourceCache = new ResourceCache();
  binding.resourceCache = resourceCache;
  binding.pixelsPerUnit = 1;
  binding.textureBytes = new Map([["tex-a", IMAGE], ["tex-b", IMAGE]]);
  binding.spritePayloads = new Map([["a", sprite("tex-a")], ["b", sprite("tex-b")]]);
  const tiles = { tilesets: [{ guid: "tiles", firstGid: 1, tileCount: 2 }] };
  binding.tilemaps = new Map([["map", { ...setTile(createDefaultTilemapPayload(), "layer-1", 0, 0, 1), ...tiles }],
    // Two cells with one between them, each in a chunk of its own.
    ["wide", { ...setTile(setTile({ ...createDefaultTilemapPayload(), chunkSize: 2 }, "layer-1", 0, 0, 1), "layer-1", 2, 0, 1), ...tiles }]]);
  binding.tilesets = new Map([["tiles", normalizeTilesetPayload({ textureGuid: "tex-b", atlasWidth: 8, atlasHeight: 4, tileWidth: 4, tileHeight: 4 })]]);
  const graph = new ForwardSceneFrameGraph(scene, {});
  dispose = () => { graph.dispose(); disposeSnapshotBinding(binding); resourceCache.dispose(); scene.dispose(); engine.dispose(); };
  const assign = (visual: Visual, slotId = visuals.indexOf(visual)) => {
    applyAssignMesh(scene, binding, {
      type: "assignMesh", slotId, meshKind: visual.map ? "tilemap" : "sprite", meshAssetGuid: visual.map ?? visual.image ?? "a",
      actorGuid: visual.name, sortingLayer: visual.layer ?? "Default", orderInLayer: visual.order ?? 0, castShadows: false, shadingMode: visual.shading ?? "unlit", primaryComponentId: "sprite",
    });
  };
  visuals.forEach((visual, slotId) => assign(visual, slotId));
  const fade = (name: string, alpha: number) => {
    const slotId = visuals.findIndex((visual) => visual.name === name);
    if (visuals[slotId]!.map) for (const mesh of scene.meshes) { if (new RegExp(`^actor-${slotId}\\b`).test(mesh.name)) mesh.visibility = alpha; }
    else applySpriteLookCommand(binding, { type: "setSpriteLook", slotId, componentId: "sprite", look: { tint: [1, 1, 1, alpha], flipX: false, flipY: false } });
  };
  let frameId = 0;
  const place = () => applySnapshotToScene(scene, binding, {
    frameId: ++frameId, tickIndex: frameId, actorCount: visuals.filter((visual) => !visual.gone).length,
    actors: visuals.map((visual, slotId) => ({ visual, slotId })).filter(({ visual }) => !visual.gone).map(({ visual, slotId }) => ({
      slotId, flags: visual.hidden ? 0 : SNAPSHOT_FLAG_VISIBLE, position: new Vector3(visual.x ?? 0, visual.y ?? 0, visual.z ?? 0),
      // A quad of one texture pixel, and a map's cell of four.
      rotation: Quaternion.Identity(), scale: new Vector3(visual.map ? 25 : 100, visual.map ? 25 : 100, 1),
    })),
  });
  place();
  for (const visual of visuals) if (visual.alpha !== undefined) fade(visual.name, visual.alpha);
  /** The visuals `mesh` draws, in its order. */
  const members = (mesh: Mesh): string[] => {
    const named = (name: string) => visuals[Number(/^actor-(\d+)/.exec(name)?.[1])]?.name ?? name;
    if (!isWorldSpriteBatchMesh(mesh)) return [named(mesh.name)];
    const { allBatches } = findWorldSpriteBatcher(scene) as unknown as { allBatches: Array<{ mesh: Mesh; count: number; members: Array<{ owner: { root: Mesh } }> }> };
    const batch = allBatches.find((entry) => entry.mesh === mesh)!;
    return batch.members.slice(0, batch.count).map(({ owner }) => named(owner.root.name));
  };
  const frame = () => { engine.beginFrame(); try { graph.render(camera); } finally { engine.endFrame(); } };
  /** What one frame draws now, as `draws` gives it. */
  const now = (into: string[][] = [], noted?: (names: string[], mesh: Mesh) => void): string[][] => {
    const render = Mesh.prototype.render;
    into.length = 0;
    const spy = vi.spyOn(Mesh.prototype, "render").mockImplementation(function (this: Mesh, ...args) { const names = members(this); into.push(names); noted?.(names, this); return render.apply(this, args); });
    try { frame(); } finally { spy.mockRestore(); }
    return into;
  };
  /** Gives `name` the Sorting Layer and order it has in `visuals` now. */
  const sort = (name: string) => {
    const slotId = visuals.findIndex((visual) => visual.name === name), visual = visuals[slotId]!;
    applyComponentSorting(scene.getMeshByName(`actor-${slotId}`) as Mesh, DEFAULT_SORTING_LAYERS, visual.layer ?? "Default", visual.order ?? 0, name);
  };
  return {
    scene, camera, graph, fade, place, sort, now, visuals, binding, assign,
    /** What a frame draws, in draw order, in `into`: each draw the visuals it holds. `noted` hears of each as it is made. */
    async draws(into: string[][] = [], noted?: (names: string[], mesh: Mesh) => void): Promise<string[][]> {
      // The Null Engine decodes no image: each texture counts as loaded.
      for (const texture of engine.getLoadedTexturesCache()) texture.isReady = true;
      await graph.prepare(camera);
      // Their instanced shader's parts load on their own.
      await vi.waitFor(() => {
        frame();
        expect(scene.meshes.filter((mesh) => mesh.isVisible && mesh.isEnabled() && mesh.getTotalVertices() > 0 && !mesh.isReady(true)).map((mesh) => mesh.name)).toEqual([]);
      });
      return now(into, noted);
    },
  };
}

/**
 * Where the picture of a frame is not the one the order of Z-Order, Order in Layer and actor makes: each such point with
 * what shows there and what should, an opaque Sprite and the see-through ones over it from the bottom up. Each draw counts
 * with the clip and the view it was made with, at every fourth pixel of 1600 × 900. Sprites only.
 */
async function wrongPoints({ scene, visuals, draws }: ReturnType<typeof world>): Promise<Array<{ at: [number, number]; shows: string; should: string }>> {
  const engine = scene.getEngine(), noted: Array<{ names: string[]; clip: number[] | null; view: Float64Array }> = [];
  let clip: number[] | null = null;
  await draws();
  vi.spyOn(engine, "getRenderWidth").mockReturnValue(1600);
  vi.spyOn(engine, "getRenderHeight").mockReturnValue(900);
  vi.spyOn(engine, "enableScissor").mockImplementation((...area) => { clip = area; });
  vi.spyOn(engine, "disableScissor").mockImplementation(() => { clip = null; });
  const note = (names: string[]) => { noted.push({ names, clip, view: Float64Array.from(scene.getTransformMatrix().m) }); };
  await draws([], note);
  const named = new Map(visuals.map((visual) => [visual.name, visual]));
  /** Whether `visual`, as `view` shows it, holds the middle of a pixel. */
  const holds = ({ x = 0, y = 0, z = 0 }: Visual, m: Float64Array, px: number, py: number) => {
    const across = (px + 0.5) / 800 - 1 - m[8]! * z - m[12]!, up = (py + 0.5) / 450 - 1 - m[9]! * z - m[13]!, det = m[0]! * m[5]! - m[4]! * m[1]!;
    return Math.abs((across * m[5]! - up * m[4]!) / det - x) < 50 && Math.abs((up * m[0]! - across * m[1]!) / det - y) < 50;
  };
  const stack = (names: readonly string[]) => names.filter((_, index) => !names.slice(index + 1).some((name) => named.get(name)!.alpha === undefined)).join();
  const right = [...visuals].sort((a, b) => (b.z ?? 0) - (a.z ?? 0) || (a.order ?? 0) - (b.order ?? 0) || (a.name < b.name ? -1 : 1));
  const view = noted.at(-1)!.view, wrong: Array<{ at: [number, number]; shows: string; should: string }> = [];
  for (let py = 0; py < 900; py += 4) for (let px = 0; px < 1600; px += 4) {
    const shown: string[] = [];
    for (const draw of noted) {
      if (draw.clip && (px < draw.clip[0]! || py < draw.clip[1]! || px >= draw.clip[0]! + draw.clip[2]! || py >= draw.clip[1]! + draw.clip[3]!)) continue;
      // A nearer opaque one holds its place against a later draw: the depth test.
      for (const name of draw.names) if (holds(named.get(name)!, draw.view, px, py) && !shown.some((other) => named.get(other)!.alpha === undefined && (named.get(other)!.z ?? 0) < (named.get(name)!.z ?? 0))) shown.push(name);
    }
    const shows = stack(shown), should = stack(right.filter((visual) => holds(visual, view, px, py)).map(({ name }) => name));
    if (shows !== should) wrong.push({ at: [px, py], shows, should });
  }
  return wrong;
}

/** A particle system at depth `z`, which notes its draw in `drawn`. */
function particles(scene: Scene, name: string, z: number, drawn: string[][]): void {
  const system = new ParticleSystem(name, 4, scene);
  system.emitter = new Vector3(0, 0, z);
  system.renderingGroupId = RENDERING_GROUP.world;
  system.start();
  vi.spyOn(system, "isReady").mockReturnValue(true);
  vi.spyOn(system, "render").mockImplementation(() => { drawn.push([name]); return 0; });
}

/** Gives the Sprite or Tilemap `name` a Material of its own whose Blend Mode is Opaque. */
function opaqueMaterial({ scene, visuals }: ReturnType<typeof world>, name: string): void {
  const lowered = lowerMaterialDocument(createDefaultMaterialDocument(name));
  if (!lowered.ok) throw new Error("The Material did not lower");
  const compiled = compileMaterialPlan(lowered.plan, { scene, name });
  if (!compiled.ok) throw new Error("The Material did not compile");
  const slotId = visuals.findIndex((visual) => visual.name === name), root = scene.getMeshByName(`actor-${slotId}`) as Mesh;
  const meshes = visuals[slotId]!.map ? scene.meshes.filter((mesh) => mesh.getTotalVertices() > 0 && (mesh === root || mesh.isDescendantOf(root))) : [ejectBatchedSprite(root) ?? root];
  for (const mesh of meshes) mesh.material = compiled.material;
}

/** Adds a solid box to the world's side whose Material reads the scene's depth: what blends then draws after that is copied. */
function readsDepth(scene: Scene): void {
  Object.assign(scene.getEngine().getCaps(), { textureHalfFloatRender: true, textureFloatRender: true, maxMSAASamples: 1 });
  const document = createDefaultMaterialDocument("reader");
  document.nodes.push({ id: "fade", type: "input.depthFade", position: { x: 0, y: 0 }, properties: {} });
  document.edges.push({ id: "fade", sourceNodeId: "fade", sourcePinId: "fade", targetNodeId: "output", targetPinId: "roughness" });
  const lowered = lowerMaterialDocument(document);
  if (!lowered.ok) throw new Error("The Material did not lower");
  const compiled = compileMaterialPlan(lowered.plan, { scene, name: "reader" });
  if (!compiled.ok) throw new Error("The Material did not compile");
  const reader = MeshBuilder.CreateBox("reader", { size: 50 }, scene);
  reader.position.set(400, 0, 0);
  reader.material = compiled.material;
  reader.renderingGroupId = RENDERING_GROUP.world;
}

describe.each([["batched", true], ["each a quad of its own", false]])("a see-through Sprite under an opaque one, sprites %s", (_name, batching) => {
  it("draws before what covers it and after what it covers, by Order in Layer", async () => {
    const { draws } = world(batching, [{ name: "a", order: 1 }, { name: "b", order: 0, alpha: 0.5 }, { name: "c", order: -1 }]);
    expect(seen(await draws())).toEqual(["c", "b", "a"]);
  });

  it("is covered by a Tilemap of a higher Order in Layer", async () => {
    const { draws } = world(batching, [{ name: "ghost", alpha: 0.5 }, { name: "roof", order: 1, map: "map" }, { name: "floor", order: -1, map: "map" }]);
    expect(seen(await draws())).toEqual(["floor", "ghost", "roof"]);
  });

  it("keeps its place among Sprites of one order, which draw by their actors", async () => {
    const { draws, fade } = world(batching, [{ name: "c" }, { name: "b" }, { name: "a" }]);
    expect(seen(await draws())).toEqual(["a", "b", "c"]);
    fade("b", 0.5);
    expect(seen(await draws())).toEqual(["a", "b", "c"]);
    fade("a", 0.5);
    expect(seen(await draws())).toEqual(["a", "b", "c"]);
  });

  it("blends over an opaque Sprite farther away, wherever its order puts that", async () => {
    // One order, so one batch: only what shares the see-through Sprite's Z-Order draws after it.
    const { draws } = world(batching, [{ name: "b", alpha: 0.5 }, { name: "c" }, { name: "d", z: 10 }, { name: "e", z: -10 }]);
    const order = seen(await draws());
    expect([...order].sort()).toEqual(["b", "c", "d", "e"]);
    expect([order.indexOf("d") < order.indexOf("b"), order.indexOf("b") < order.indexOf("c")]).toEqual([true, true]);
  });

  it("blends over a see-through Sprite behind it, and under one in front, covered or not", async () => {
    const { draws } = world(batching, [
      { name: "glass", z: -10, alpha: 0.5 }, { name: "cover", order: 1 }, { name: "ghost", alpha: 0.5 }, { name: "fog", z: 10, alpha: 0.5 }, { name: "wall", z: 20 },
    ]);
    expect(seen(await draws())).toEqual(["wall", "fog", "ghost", "cover", "glass"]);
  });

  it("lets particles draw where they lie: behind it, or over all that is opaque", async () => {
    const { scene, draws } = world(batching, [{ name: "cover", order: 1 }, { name: "ghost", alpha: 0.5 }]);
    const drawn: string[][] = [];
    particles(scene, "sparks", 0, drawn);
    particles(scene, "snow", 10, drawn);
    expect(seen(await draws(drawn))).toEqual(["snow", "ghost", "cover", "sparks"]);
  });

  it("moves no other one: beside it, what nothing covers stays where particles draw under it", async () => {
    // Nothing is over the veil, which draws first of the three; the ghost is what the cover lies on.
    const beside: Visual[] = [{ name: "veil", order: -1, x: 600, alpha: 0.5 }, { name: "ghost", alpha: 0.5 }, { name: "cover", order: 1 }];
    const drawn: string[][] = [];
    const covered = world(batching, beside);
    particles(covered.scene, "smoke", 0, drawn);
    expect(seen(await covered.draws(drawn))).toEqual(["ghost", "cover", "smoke", "veil"]);
    dispose!();
    const open = world(batching, beside.slice(0, 2));
    particles(open.scene, "smoke", 0, drawn);
    expect(seen(await open.draws(drawn))).toEqual(["smoke", "veil", "ghost"]);
  });

  it("takes with it what lies behind it and touches it, also through another, and the rest of a Tilemap's layer", async () => {
    const { scene, draws } = world(batching, [
      { name: "ghost", alpha: 0.5 }, { name: "cover", order: 1 }, { name: "touching", order: -1, x: 60, alpha: 0.5 }, { name: "behind", order: -2, x: 140, alpha: 0.5 }, { name: "apart", order: -2, x: -600, alpha: 0.5 },
    ]);
    const drawn: string[][] = [];
    particles(scene, "smoke", 0, drawn);
    expect(seen(await draws(drawn))).toEqual(["behind", "touching", "ghost", "cover", "smoke", "apart"]);
    dispose!();
    const map = world(batching, [{ name: "mist", map: "wide", x: -500, alpha: 0.5 }, { name: "roof", order: 1, x: -300, y: 200 }]);
    particles(map.scene, "smoke", 0, drawn);
    const order = (await map.draws(drawn)).flat();
    expect([order.filter((name) => name === "mist").length, order.lastIndexOf("mist") < order.indexOf("smoke"), order.indexOf("mist") < order.lastIndexOf("roof")]).toEqual([2, true, true]);
  });

  it("is under an opaque Sprite that lies on the one over it, and under both", async () => {
    // The third reaches over the cover and not over the ghost: the cover draws again in the ghost's rectangle alone, so the two keep their order.
    const { scene, draws } = world(batching, [{ name: "a", alpha: 0.5 }, { name: "b", x: 60 }, { name: "c", x: 120 }, { name: "d", x: 600 }]);
    const clips: unknown[] = [], engine = scene.getEngine();
    await draws();
    // The Null Engine's targets are a pixel wide: here as many as the view has units.
    vi.spyOn(engine, "getRenderWidth").mockReturnValue(1600);
    vi.spyOn(engine, "getRenderHeight").mockReturnValue(900);
    vi.spyOn(engine, "enableScissor").mockImplementation((...clip) => { clips.push(clip); });
    vi.spyOn(engine, "disableScissor").mockImplementation(() => { clips.push("end"); });
    expect((await draws()).flat()).toEqual(["b", "c", "d", "a", "b"]);
    expect(clips.slice(-2)).toEqual([[750, 400, 100, 100], "end"]);
  });

  it("is under what covers it at every pixel, wherever the camera goes before the frame is drawn", async () => {
    const pile: Visual[] = [{ name: "shadow", x: 30, y: 20, alpha: 0.5 }, { name: "hero", order: 1 }, { name: "mist", order: -1, x: 60, alpha: 0.5 }, { name: "roof", order: 2, x: 90, y: 40 }, { name: "wall", z: 10, x: -20 }];
    const still = world(batching, pile);
    expect(await wrongPoints(still)).toEqual([]);
    vi.restoreAllMocks();
    // A Camera Shake, made after what the Sprites need: along both axes, then turned and zoomed too.
    const shaken = new CameraShakeView(still.scene, () => still.camera);
    for (const offset of [{ x: 10, y: -7, roll: 0, fov: 0 }, { x: -25, y: 4, roll: 6, fov: 8 }]) {
      shaken.set({ z: 0, pitch: 0, yaw: 0, ...offset });
      expect(await wrongPoints(still)).toEqual([]);
      vi.restoreAllMocks();
    }
    shaken.set(null);
    // A Portal moves the camera last of all before the draw.
    const moved = still.scene.onBeforeRenderObservable.add(() => { still.camera.position.x = 37; });
    still.scene.onAfterRenderObservable.add(() => { still.camera.position.x = 0; });
    expect(await wrongPoints(still)).toEqual([]);
    vi.restoreAllMocks();
    still.scene.onBeforeRenderObservable.remove(moved);
    // Pixel Art widens the view for the picture's own passes.
    const { objects } = still.graph as unknown as { objects: FrameGraphObjectRendererTask };
    objects.onBeforeTaskExecute.add(() => beginProjectionOverscan(still.camera, { shareX: 0.95, shareY: 0.9, aspect: 16 / 9 }));
    objects.onAfterTaskExecute.add(() => endProjectionOverscan(still.camera));
    expect(await wrongPoints(still)).toEqual([]);
  });

  it("keeps a pass that shades a part of its target to that part, before and after", async () => {
    const { scene, graph, draws } = world(batching, [{ name: "a", alpha: 0.5 }, { name: "b", x: 60 }, { name: "far", x: 600, alpha: 0.5 }]);
    const area = { x: 700, y: 300, width: 100, height: 400 }, engine = scene.getEngine(), clips: unknown[] = [];
    await draws();
    drawOnlySeamlessArea((graph as unknown as { objects: FrameGraphObjectRendererTask }).objects, { area: () => area } as unknown as SeamlessView, engine);
    vi.spyOn(engine, "getRenderWidth").mockReturnValue(1600);
    vi.spyOn(engine, "getRenderHeight").mockReturnValue(900);
    vi.spyOn(engine, "enableScissor").mockImplementation((...clip) => { clips.push(clip); });
    vi.spyOn(engine, "disableScissor").mockImplementation(() => { clips.push("end"); });
    await draws();
    // The ghost's rectangle is 750 to 850 across: half of it lies in the pass's part, which what draws last still has.
    expect(clips.slice(-4)).toEqual([[700, 300, 100, 400], [750, 400, 50, 100], [700, 300, 100, 400], "end"]);
    clips.length = 0;
    area.x = 100;
    await draws();
    expect(clips.filter((clip) => clip !== "end" && (clip as number[])[0] !== 100)).toEqual([]);
  });

  it("is covered inside a container's clip by what the clip leaves of the one over it", async () => {
    // As a Sprite above the 2D elements of a Scene Layer, in a Clip container: 60 units wide, across the covers' left part.
    const { scene, draws } = world(batching, [{ name: "ghost", alpha: 0.5 }, { name: "first", x: 60, order: 1 }, { name: "second", x: 70, order: 2 }]);
    const clip = { x: 20, y: 0, width: 60, height: 200 }, engine = scene.getEngine(), clips: unknown[] = [];
    const container = new Mesh("editorActor:container", scene);
    for (const slotId of [1, 2]) {
      const root = scene.getMeshByName(`actor-${slotId}`) as Mesh;
      (ejectBatchedSprite(root) ?? root).parent = container;
    }
    applyEditorLayoutClips(scene, new Map([["container", { actorId: "container", rect: clip, clip } as OverlayLayoutEntry]]));
    await draws();
    vi.spyOn(engine, "getRenderWidth").mockReturnValue(1600);
    vi.spyOn(engine, "getRenderHeight").mockReturnValue(900);
    vi.spyOn(engine, "enableScissor").mockImplementation((...area) => { clips.push(area); });
    vi.spyOn(engine, "disableScissor").mockImplementation(() => { clips.push("end"); });
    expect((await draws()).flat()).toEqual(["first", "second", "ghost", "first", "second"]);
    const own = [790, 350, 60, 200], cut = [750, 400, 100, 100], both = [790, 400, 60, 100];
    expect(clips.slice(-10)).toEqual([own, "end", own, "end", cut, both, cut, both, cut, "end"]);
  });

  it("is covered by what receives shadows as it does elsewhere, from the first frame that it is covered", async () => {
    const game = world(batching, [{ name: "ghost", x: 400, alpha: 0.5, shading: "3d" }, { name: "cover", order: 1, shading: "3d" }]), receives: Array<[string, boolean]> = [];
    await game.draws();
    game.visuals[0]!.x = 40;
    game.place();
    game.now([], (names, mesh) => { receives.push([names.join(), mesh.receiveShadows]); });
    expect(receives).toEqual([["cover", true], ["ghost", true], ["cover", true]]);
  });

  it("lies among Sprites whose Material is opaque as among others, and those among themselves, over the whole picture", async () => {
    // The Materials are made against the order of the Sprites that draw with them.
    const game = world(batching, [
      { name: "ghost", alpha: 0.5 }, { name: "crate", order: 1, x: 20, y: 30 }, { name: "sign", order: 2, x: 40, y: 10 }, { name: "base", order: -1, x: -30, y: -20 }, { name: "post", order: 3, x: 70, y: 40 },
      { name: "floor", order: -2, x: 10, y: -40 }, { name: "far", z: 10, x: -60, y: 20 }, { name: "apart", order: 1, x: 300 }, { name: "over", order: 2, x: 330, y: 10 },
    ]);
    for (const name of ["over", "far", "post", "base", "sign"]) opaqueMaterial(game, name);
    expect(await wrongPoints(game)).toEqual([]);
    // Once it is opaque again nothing draws twice, and the order is the same.
    game.fade("ghost", 1);
    delete game.visuals[0]!.alpha;
    vi.restoreAllMocks();
    expect(await wrongPoints(game)).toEqual([]);
  });

  it("lies among Tilemaps whose Material is opaque as among others, and those among Sprites", async () => {
    const pile: Visual[] = [{ name: "ghost", alpha: 0.5, x: 20 }, { name: "base", order: -1 }, { name: "ground", map: "map", order: 1 }, { name: "hero", order: 2, x: 30 }, { name: "roof", map: "map", order: 3, x: 40 }];
    const stock = await world(batching, pile).draws();
    dispose!();
    const game = world(batching, pile);
    // Made from the front to the back, where the lists for opaque Materials went by when each was made.
    for (const name of ["roof", "ground"]) opaqueMaterial(game, name);
    expect([seen(await game.draws()), seen(stock)]).toEqual([["base", "ghost", "ground", "hero", "roof"], ["base", "ghost", "ground", "hero", "roof"]]);
  });

  it("keeps its place in a group that draws water, whose surface needs the finished scene behind it", async () => {
    const { scene, draws } = world(batching, [{ name: "ghost", alpha: 0.5 }, { name: "cover", order: 1 }]);
    const water = MeshBuilder.CreatePlane("water", { size: 50 }, scene);
    water.position.set(600, 0, 0);
    water.renderingGroupId = RENDERING_GROUP.world;
    water.visibility = 0.5;
    markWaterSurfaceMesh(water);
    expect(seen(await draws())).toEqual(["cover", "ghost", "water"]);
  });

  it("keeps its place, with the particles and all else, in a view whose blended visuals draw in a pass of their own", async () => {
    const { scene, draws } = world(batching, [{ name: "ghost", alpha: 0.5 }, { name: "cover", order: 1 }, { name: "under", order: -1 }]);
    const drawn: string[][] = [];
    particles(scene, "snow", 10, drawn);
    expect(seen(await draws(drawn))).toEqual(["under", "snow", "ghost", "cover"]);
    readsDepth(scene);
    expect(seen(await draws(drawn))).toEqual(["under", "cover", "reader", "snow", "ghost"]);
  });

  it("lets no draw after a particle system behind it reuse what was read before the system drew", async () => {
    const { scene, draws } = world(batching, [{ name: "cover", order: 1 }, { name: "ghost", alpha: 0.5 }]);
    const drawn: string[][] = [], engine = scene.getEngine() as unknown as { _recordedDrawReferencesEpoch: number };
    particles(scene, "snow", 10, drawn);
    await draws(drawn);
    const before = engine._recordedDrawReferencesEpoch, noted: number[] = [];
    vi.mocked(scene.particleSystems[0]!.render).mockImplementation(() => { noted.push(engine._recordedDrawReferencesEpoch); return 0; });
    await draws(drawn);
    expect(noted.length).toBeGreaterThan(0);
    // Babylon's own pass raises it after the systems it draws; this one it does not draw.
    expect(engine._recordedDrawReferencesEpoch - before).toBeGreaterThanOrEqual(noted.length);
  });

  it("changes nothing where no opaque Sprite covers it", async () => {
    // Beside it, under it, nearer than it, and over it on a Sorting Layer that draws later anyway.
    const { draws } = world(batching, [
      { name: "ghost", alpha: 0.5 }, { name: "beside", order: 1, x: 100 }, { name: "under", order: -1 }, { name: "near", order: 1, z: -10 }, { name: "front", layer: "Foreground" },
    ]);
    expect(seen(await draws())).toEqual(["under", "beside", "near", "ghost", "front"]);
  });

  it("keeps the order of a view at an angle, where the depth test tells what lies on what", async () => {
    const { draws } = world(batching, [{ name: "cover", order: 1 }, { name: "ghost", alpha: 0.5 }], new Vector3(-700, 0, -700));
    expect(seen(await draws())).toEqual(["cover", "ghost"]);
  });

  it("keeps its plan while nothing moves, and draws whatever changes as a new plan would", async () => {
    const rng = createSeededRng(batching ? 5 : 6), pick = <T,>(values: readonly T[]): T => values[Math.floor(rng.nextFloat() * values.length)]!;
    const game = world(batching, [...Array.from({ length: 9 }, (_, index): Visual => ({ name: `s${index}`, x: (index % 3) * 60 - 60, y: Math.floor(index / 3) * 60 - 60, order: index % 2, alpha: index % 3 ? 1 : 0.5 })),
      { name: "tiles", map: "map", order: 1, x: 30 }, { name: "mist", map: "wide", alpha: 0.5, x: -40 }]);
    const { scene, visuals, camera, binding } = game, engine = scene.getEngine();
    vi.spyOn(engine, "getRenderWidth").mockReturnValue(1600);
    vi.spyOn(engine, "getRenderHeight").mockReturnValue(900);
    const clips: string[] = [], made = vi.spyOn(SpriteCoverPlan.prototype, "begin"), end = CoverInputs.prototype.end;
    /** Has the next frames make their plans afresh. */
    let afresh = false;
    vi.spyOn(CoverInputs.prototype, "end").mockImplementation(function (this: CoverInputs) { const same = end.call(this); return same && !afresh; });
    vi.spyOn(engine, "enableScissor").mockImplementation((...clip) => { clips.push(clip.join()); });
    vi.spyOn(engine, "disableScissor").mockImplementation(() => {});
    await game.draws();
    /** What a frame draws, and the plans it makes. */
    const frame = () => { clips.length = 0; made.mockClear(); const names = game.now().map((draw) => draw.join()); return { picture: [...names, ...clips].join(" "), plans: made.mock.calls.length }; };
    frame();
    /** One the game assigned anew: what its look and its Order in Layer were. */
    const assigned = async (visual: Visual) => { game.assign(visual); game.place(); if (visual.alpha !== undefined) game.fade(visual.name, visual.alpha); await game.draws(); };
    let kept = 0, covered = 0;
    const edited = new Map<string, number>();
    for (let step = 0; step < 400; step += 1) {
      const slotId = Math.floor(rng.nextFloat() * visuals.length), visual = visuals[slotId]!;
      // One that is gone comes back, and a third of them never get the Opaque Material, which ends what shows through.
      const edit = visual.gone ? "remove" : pick(["move", "move", "fade", "order", "depth", "camera", "hide", "remove", "tiles", "image", slotId % 3 ? "material" : "fade", "nothing", "nothing"]);
      if (edit === "move") { visual.x = pick([-90, -30, 0, 30, 90, 2000]); visual.y = pick([-60, 0, 60]); }
      else if (edit === "fade") game.fade(visual.name, (visual.alpha = pick([0.5, 1])));
      else if (edit === "order") { visual.order = pick([0, 1, 2]); game.sort(visual.name); }
      else if (edit === "depth") visual.z = pick([0, 0, 10]);
      else if (edit === "camera") camera.position.x = pick([0, 15, 40]);
      else if (edit === "hide") visual.hidden = !visual.hidden && rng.nextFloat() < 0.5;
      else if (edit === "remove" && !visual.gone) { despawnPlaySlot(binding, slotId); visual.gone = true; }
      else if (edit === "remove") { notePlaySnapshotReceived(binding, 1); visual.gone = false; await assigned(visual); }
      else if (edit === "tiles" && visual.map) {
        applyTilemapCellsCommand(binding, { type: "setTilemapCells", slotId, componentId: "sprite", assetGuid: visual.map, writes: [{ layerId: "layer-1", x: pick([0, 1, 2]), y: pick([0, 1]), gid: pick([0, 1, 1, 2, 2]) }] });
        game.fade(visual.name, visual.alpha ?? 1);
        await game.draws();
      } else if (edit === "image" && !visual.map) { visual.image = visual.image === "b" ? "a" : "b"; await assigned(visual); }
      else if (edit === "material") { opaqueMaterial(game, visual.name); await game.draws(); }
      game.place();
      const { picture, plans } = frame();
      if (clips.length > 0) { covered += 1; edited.set(edit, (edited.get(edit) ?? 0) + 1); }
      if (edit === "nothing" && plans === 0) kept += 1;
      if (edit === "nothing") expect([step, plans]).toEqual([step, 0]);
      afresh = true;
      expect([step, edit, frame().picture]).toEqual([step, edit, picture]);
      afresh = false;
    }
    // Each kind of change was made with something covered in view, and most with much of it.
    const least = Math.min(...["move", "fade", "order", "depth", "camera", "hide", "remove", "tiles", "image", "material"].map((edit) => edited.get(edit) ?? 0));
    expect([kept > 40, covered > 200, least > 5], `${kept} kept, ${covered} covered, ${[...edited]}`).toEqual([true, true, true]);
  });

  it("keeps its place while the console switches the order off", async () => {
    const { scene, draws } = world(batching, [{ name: "ghost", alpha: 0.5 }, { name: "cover", order: 1 }, { name: "apart", order: 1, x: 600 }]);
    const batches = () => worldSpriteBatchStats(scene)?.batches ?? 0;
    expect((await draws()).flat()).toEqual(["apart", "cover", "ghost", "cover"]);
    const drawn = batches();
    setSceneWorldDebug(scene, "spriteorder", false);
    expect((await draws()).flat()).toEqual(["apart", "cover", "ghost"]);
    await draws();
    // The batch that drew the cover once more is given back.
    expect(drawn - batches()).toBe(batching ? 1 : 0);
    setSceneWorldDebug(scene, "spriteorder", true);
    expect((await draws()).flat()).toEqual(["apart", "cover", "ghost", "cover"]);
  });

  it("draws as before once it is opaque again", async () => {
    const { draws, fade } = world(batching, [{ name: "b", alpha: 0.5 }, { name: "c" }, { name: "a" }]);
    expect(seen(await draws())).toEqual(["a", "b", "c"]);
    fade("b", 1);
    expect(await draws()).toEqual(batching ? [["a", "b", "c"]] : [["a"], ["b"], ["c"]]);
  });
});

describe("the draws of batched Sprites with a see-through one among them", () => {
  /** A hundred opaque Sprites of one order, half a width apart in rows of ten, so each overlaps its neighbours. */
  const crowd = (): Visual[] => Array.from({ length: 100 }, (_, index) => ({ name: `m${String(index * 2).padStart(3, "0")}`, x: (index % 10) * 50 - 225, y: Math.floor(index / 10) * 50 - 225 }));
  /** The same with room between them. */
  const apart = (): Visual[] => crowd().map((visual) => ({ ...visual, x: visual.x! * 2.5, y: visual.y! * 2.2 }));
  const sizes = async (...visuals: Visual[]) => { const draws = await world(true, visuals).draws(); dispose!(); dispose = undefined; return draws.map((names) => names.length); };

  it("stay one for a crowd that nothing see-through is among, in view or not", async () => {
    expect(await sizes(...crowd())).toEqual([100]);
    // A see-through Sprite beside the crowd, and a covered one out of view: a draw for the first alone.
    expect(await sizes(...crowd(), { name: "beside", x: 600, alpha: 0.5 }, { name: "away", x: 2000, alpha: 0.5 }, { name: "over", x: 2000, order: 1 })).toEqual([100, 1]);
  });

  it("end for a batch whose Sprites have all left the view", async () => {
    const game = world(true, [{ name: "a", x: -300 }, { name: "b", x: -200 }, { name: "rock", x: 300, image: "b", order: 1 }]);
    expect(await game.draws()).toEqual([["a", "b"], ["rock"]]);
    for (const visual of game.visuals.slice(0, 2)) visual.x! += 5_000;
    game.place();
    expect(game.now()).toEqual([["rock"]]);
    game.visuals[1]!.x = -200;
    game.place();
    expect(game.now()).toEqual([["a", "b"], ["rock"]]);
  });

  it("leave every batch whole, and draw once more only what lies over the one that fades", async () => {
    const { scene, fade, draws: again } = world(true, [...apart(), { name: "m099", x: 60, y: 40, alpha: 0.5 }]), draws = await again();
    expect(draws.map((names) => names.length)).toEqual([100, 1, 1]);
    expect(draws[2]).toEqual(["m110"]);
    // Three batches draw 101 Sprites, and give the third back once it covers nothing.
    expect(worldSpriteBatchStats(scene)).toMatchObject({ batches: 3, sprites: 101 });
    fade("m099", 1);
    await again();
    expect(worldSpriteBatchStats(scene)).toMatchObject({ batches: 1, sprites: 101 });
  });

  it("gain none for a fade under or over the whole view", async () => {
    // A view of 60 units in the middle of a crowd, all of it in the fade.
    const close = async (order: number) => {
      const { camera, draws } = world(true, [...crowd().map((visual) => ({ ...visual, x: visual.x! / 9, y: visual.y! / 9 })), { name: "fade", order, alpha: 0.5 }]);
      camera.orthoLeft = camera.orthoBottom = -30; camera.orthoRight = camera.orthoTop = 30;
      const result = await draws();
      dispose!();
      return result.map((names) => names.length);
    };
    expect(await close(-1)).toEqual([1, 100]);
    expect(await close(1)).toEqual([100, 1]);
  });

  it("gain one for the covers of each image and order, in a row, over each that fades, and touch no batch elsewhere", async () => {
    // Two images by turns on two orders: a batch for each run of one image. The fade lies under three of them.
    const turns: Visual[] = ["a", "b", "a", "b", "a", "b"].map((image, index) => ({ name: `s${index}`, image: image as "a" | "b", x: index * 20, order: index < 3 ? 1 : 2 }));
    const far: Visual[] = Array.from({ length: 5 }, (_, index) => ({ name: `f${index}`, x: -700 + index * 40, y: 300, order: 1 }));
    const draws = await world(true, [...turns, ...far, { name: "ghost", alpha: 0.5 }]).draws();
    expect(seen(draws).filter((name) => !name.startsWith("f"))).toEqual(["ghost", "s0", "s1", "s2", "s3", "s4", "s5"]);
    expect(draws.filter((names) => names.some((name) => name.startsWith("f")))).toHaveLength(1);
  });

  it("keep their order in a view other than the one the plan is made for", async () => {
    const { scene, draws } = world(true, [{ name: "ghost", alpha: 0.5 }, { name: "cover", order: 1 }]);
    expect(seen(await draws())).toEqual(["ghost", "cover"]);
    const planner = sceneCoverPlanner(scene)!, other = new UniversalCamera("other", Vector3.Zero(), scene);
    setSceneCoverPlanner(scene, () => planner(other));
    expect(seen(await draws())).toEqual(["cover", "ghost"]);
  });

  it("hold the two halves of a transition together, under what covers them and over what they cover", async () => {
    const game = world(true, [{ name: "a", order: 1 }, { name: "b" }, { name: "c", order: -1 }, { name: "z", x: 20, alpha: 0.5 }]);
    const handle = batchedSpriteOf(game.scene.getMeshByName("actor-1")!)!;
    handle.updateFrame("secondary", { textureGuid: "tex-b", assets: game.binding, uv: null, width: 1, height: 1, pivotX: 0.5, pivotY: 0.5 });
    handle.setLayerVisibility("primary", 0.5);
    handle.setLayerVisibility("secondary", 0.5);
    expect((await game.draws()).flat()).toEqual(["c", "b", "b", "z", "a"]);
  });
});

describe("what the plan costs", () => {
  /** `opaque` Sprites in rows over the view, each overlapping its neighbours, and `glass` see-through ones under them. */
  function field(opaque: number, glass: number, x = 0, images = 1) {
    const game = world(true, []), batcher = worldSpriteBatcher(game.scene), columns = 100;
    const textures = Array.from({ length: images }, () => new RawTexture(new Uint8Array(4).fill(255), 1, 1, 5, game.scene));
    for (const texture of textures) texture.isReady = () => true;
    const add = (index: number, count: number, alpha: number, order: number) => {
      const root = new Mesh(`${alpha < 1 ? "glass" : "solid"}-${index}`, game.scene), rows = Math.ceil(count / columns);
      root.position.set((index % columns) * (1600 / columns) - 790 + (alpha < 1 ? x : 0), Math.floor(index / columns) * (900 / rows) - 440, 0);
      root.scaling.set(30, 30, 1);
      root.alphaIndex = order; root.renderingGroupId = RENDERING_GROUP.world;
      const handle = batcher.attach(root, { width: 1, height: 1, pivotX: 0.5, pivotY: 0.5, shadingMode: "unlit" } as never);
      const layer = handle.primary as unknown as { texture: unknown };
      layer.texture = textures[index % images];
      if (alpha < 1) handle.setLook({ tint: [1, 1, 1, alpha], flipX: false, flipY: false });
      return root;
    };
    const roots = [...Array.from({ length: opaque }, (_, index) => add(index, opaque, 1, 1)), ...Array.from({ length: glass }, (_, index) => add(index * Math.floor(100 / Math.max(1, glass / 1)) || index, glass, 0.5, 0))];
    /** A frame's part of it: what the frame prepares, and the plan its pass asks for. Without a new render id no Sprite moves. */
    const frame = () => { game.scene.incrementRenderId(); batcher.flush(); return sceneCoverPlanner(game.scene)!(game.camera) as unknown as { compared: number; drawCount: number }; };
    return { ...game, batcher, roots, frame, plan: frame() };
  }

  it("is nothing with nothing see-through in view, and grows with both counts, not with one times the other", () => {
    const away = field(5_000, 50, 5_000);
    expect([away.plan.compared, away.plan.drawCount]).toEqual([0, 0]);
    dispose!();
    const few = field(5_000, 5);
    expect(few.plan.drawCount).toBeGreaterThan(1);
    dispose!();
    const many = field(5_000, 50);
    expect(many.plan.drawCount).toBeGreaterThan(1);
    // 5,000 times 50 is 250,000.
    expect(many.plan.compared).toBeLessThan(15_000);
  });

  /**
   * The part of a frame that its pass does: what its lists held is put back, arranged and drawn, each draw a call that
   * does nothing. `batches`: the Scene hands its lists to a batcher, as a Scene Layer does.
   */
  async function passOf(batching: boolean, batches: boolean, visuals: Visual[]) {
    const game = world(batching, visuals), { scene, camera } = game;
    const system = new ParticleSystem("snow", 4, scene);
    system.emitter = new Vector3(0, 0, 10); system.renderingGroupId = RENDERING_GROUP.world; system.isReady = () => true; system.render = () => 0;
    system.start();
    await game.draws();
    const { objectRenderer: renderer } = (game.graph as unknown as { objects: FrameGraphObjectRendererTask }).objects;
    const { _renderingGroups: groups } = (renderer as unknown as { _renderingManager: { _renderingGroups: Array<Record<string, { data: unknown[]; length: number }> | undefined> } })._renderingManager;
    const held: Array<{ list: { data: unknown[]; length: number }; was: unknown[] }> = [], cutouts: object[] = [];
    const arrange = renderer.onBeforeRenderingManagerRenderObservable.observers.find(({ callback }) => callback.name === "arrange")!.callback as () => void;
    renderer.onBeforeRenderingManagerRenderObservable.add(() => {
      held.length = cutouts.length = 0;
      for (const group of groups) if (group) for (const key of ["_alphaTestSubMeshes", "_transparentSubMeshes", "_particleSystems"]) {
        const list = group[key]!;
        held.push({ list, was: list.data.slice(0, list.length) });
        if (key === "_alphaTestSubMeshes") cutouts.push(list);
      }
    }, undefined, true);
    game.now();
    const drawn: unknown[] = [], note = { on: true };
    const render = SubMesh.prototype.render;
    SubMesh.prototype.render = function () { if (note.on) drawn.push(this); return this; };
    if (batches) setSceneDrawBatcher(scene, { draw(list: readonly SubMesh[], count: number) { if (note.on) for (let index = 0; index < count; index += 1) drawn.push(list[index]); }, dispose() {} } as never);
    scene.activeCamera = camera;
    const pass = () => {
      for (let index = 0; index < held.length; index += 1) {
        const { list, was } = held[index]!;
        for (let at = 0; at < was.length; at += 1) list.data[at] = was[at];
        list.length = was.length;
      }
      arrange();
      for (let index = 0; index < cutouts.length; index += 1) {
        const ending = passEnding(cutouts[index]!);
        if (!ending) continue;
        ending.take(cutouts[index] as never);
        ending.draw();
      }
    };
    pass();
    note.on = false;
    return { ...game, pass, drawn, end: () => { SubMesh.prototype.render = render; setSceneDrawBatcher(scene, null); } };
  }

  it.each([["a world's batched Sprites", true, false], ["Sprites each a quad of its own", false, false], ["a Scene Layer's", false, true]])("allocates nothing as the pass draws them either: %s", async (_name, batching, batches) => {
    const pile = Array.from({ length: 24 }, (_, index): Visual => ({ name: `s${index}`, image: index % 2 ? "a" : "b", x: (index % 6) * 70 - 180, y: Math.floor(index / 6) * 70 - 100, order: index % 3, ...(index % 4 ? {} : { alpha: 0.5 }) }));
    const game = await passOf(batching, batches, [...pile, { name: "fog", x: 500, alpha: 0.5 }]);
    try {
      // What is covered, what covers it once more, and what lies behind.
      expect(game.drawn.length).toBeGreaterThan(12);
      expect(allocatedBytesPerCall(game.pass)).toBeLessThan(8);
    } finally { game.end(); }
  }, 60_000);

  it("does not grow with the Z-Orders that have something see-through, each over the whole view", () => {
    /** 2,000 opaque Sprites on `planes` Z-Orders, and on each a see-through one as large as the view. */
    const compared = (planes: number) => {
      const game = field(2_000, planes);
      game.roots.forEach((root, index) => {
        const glass = index - 2_000;
        root.position.z = (glass < 0 ? index % planes : glass) * 10;
        if (glass >= 0) { root.position.x = root.position.y = 0; root.scaling.set(1_600, 900, 1); }
      });
      const plan = game.frame();
      expect(plan.drawCount).toBeGreaterThan(planes);
      dispose!();
      return plan.compared;
    };
    expect(compared(40)).toBeLessThan(compared(1) * 1.5);
  });

  it("allocates nothing in a frame, covered or not, still or moving", () => {
    const still = field(500, 0);
    expect(allocatedBytesPerCall(still.frame)).toBeLessThan(8);
    dispose!();
    const game = field(500, 20);
    expect(game.plan.drawCount).toBeGreaterThan(1);
    expect(allocatedBytesPerCall(game.frame)).toBeLessThan(8);
    let step = 0;
    const moving = game.roots.at(-1)!;
    const move = () => { step += 1; moving.position.x = (step % 40) * 10 - 200; return game.frame(); };
    expect(new Set([move().compared, move().compared, move().compared]).size).toBeGreaterThan(1);
    /** What a frame allocates more than its flush alone, which writes the rows of what moved. */
    const added = (each: () => void, { batcher, scene, camera }: ReturnType<typeof field>, calls?: number) => {
      const planner = sceneCoverPlanner(scene)!, flush = allocatedBytesPerCall(() => { each(); scene.incrementRenderId(); batcher.flush(); }, calls);
      return allocatedBytesPerCall(() => { each(); scene.incrementRenderId(); batcher.flush(); planner(camera); }, calls) - flush;
    };
    expect(added(() => { step += 1; moving.position.x = (step % 40) * 10 - 200; }, game)).toBeLessThan(8);
    dispose!();
    // Of two images by turns, a column apart: as the crowd moves by one, each draw over what fades changes its image.
    const turns = field(200, 20, 0, 2);
    const crowd = () => { step += 1; for (let index = 0; index < 200; index += 1) turns.roots[index]!.position.x += step % 2 ? 16 : -16; };
    const shift = () => { crowd(); turns.frame(); };
    const images = () => (turns.batcher as unknown as { copies: Array<{ texture: { uniqueId: number } }> }).copies.map(({ texture }) => texture.uniqueId).join();
    shift(); shift();
    const before = images();
    shift();
    expect(images()).not.toBe(before);
    // Some eighty draws change their image, and one comes or goes.
    expect(added(crowd, turns, 500)).toBeLessThan(1_500);
  }, 60_000);
});
