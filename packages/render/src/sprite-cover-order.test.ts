import { Camera } from "@babylonjs/core/Cameras/camera";
import { UniversalCamera } from "@babylonjs/core/Cameras/universalCamera";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { ParticleSystem } from "@babylonjs/core/Particles/particleSystem";
import { Scene } from "@babylonjs/core/scene";
import type { FrameGraphObjectRendererTask } from "@babylonjs/core/FrameGraph/Tasks/Rendering/objectRendererTask";
import { createDefaultTilemapPayload, normalizeTilesetPayload, setTile, type SpritePayload } from "@haptic/assets";
import { SNAPSHOT_FLAG_VISIBLE } from "@haptic/bridge";
import type { OverlayLayoutEntry } from "@haptic/core";
import { createDefaultMaterialDocument, lowerMaterialDocument } from "@haptic/shader-graph";
import { afterEach, describe, expect, it, vi } from "vitest";
import { allocatedBytesPerCall } from "@haptic/test-kit/allocated-bytes";
import { ForwardSceneFrameGraph } from "./framegraph-forward-scene";
import { adaptNullEngineFrameGraph } from "./framegraph-test-fixtures";
import { createHeadlessEngine } from "./large-world";
import { compileMaterialPlan } from "./material-compiler";
import { applyEditorLayoutClips } from "./overlay-layout-render";
import { encodeRgbaPng } from "./png-encode";
import { ResourceCache } from "./resource-cache";
import { drawOnlySeamlessArea, type SeamlessView } from "./seamless-view";
import { applyAssignMesh, applySnapshotToScene, applySpriteLookCommand, createSnapshotSceneBinding, disposeSnapshotBinding } from "./snapshot-apply";
import { configureCutoutSorting, RENDERING_GROUP } from "./sorting";
import { isWorldSpriteBatchMesh } from "./sprite-batch-block";
import { sceneCoverPlan } from "./sprite-cover-order";
import { markWaterSurfaceMesh } from "./water-mesh-surface";
import { batchedSpriteOf, ejectBatchedSprite, findWorldSpriteBatcher, setSceneWorldSpriteBatching, worldSpriteBatcher, worldSpriteBatchStats } from "./world-sprite-batcher";

/** What lies on what after `draws`: each visual where it was drawn last, as one that covers may draw once more over what it covers. */
const seen = (draws: readonly (readonly string[])[]): string[] => draws.flat().filter((name, index, all) => all.lastIndexOf(name) === index);

let dispose: (() => void) | undefined;
afterEach(() => { vi.restoreAllMocks(); dispose?.(); dispose = undefined; });

/** One visual of the world: 100 units wide and high about its place, opaque unless `alpha` is below 1. */
interface Visual { name: string; x?: number; y?: number; z?: number; order?: number; layer?: string; alpha?: number; map?: "map" | "wide"; image?: "a" | "b" }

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
  const tiles = { tilesets: [{ guid: "tiles", firstGid: 1, tileCount: 1 }] };
  binding.tilemaps = new Map([["map", { ...setTile(createDefaultTilemapPayload(), "layer-1", 0, 0, 1), ...tiles }],
    // Two cells with one between them, each in a chunk of its own.
    ["wide", { ...setTile(setTile({ ...createDefaultTilemapPayload(), chunkSize: 2 }, "layer-1", 0, 0, 1), "layer-1", 2, 0, 1), ...tiles }]]);
  binding.tilesets = new Map([["tiles", normalizeTilesetPayload({ textureGuid: "tex-b", atlasWidth: 4, atlasHeight: 4, tileWidth: 4, tileHeight: 4 })]]);
  const graph = new ForwardSceneFrameGraph(scene, {});
  dispose = () => { graph.dispose(); disposeSnapshotBinding(binding); resourceCache.dispose(); scene.dispose(); engine.dispose(); };
  visuals.forEach((visual, slotId) => {
    applyAssignMesh(scene, binding, {
      type: "assignMesh", slotId, meshKind: visual.map ? "tilemap" : "sprite", meshAssetGuid: visual.map ?? visual.image ?? "a",
      actorGuid: visual.name, sortingLayer: visual.layer ?? "Default", orderInLayer: visual.order ?? 0, castShadows: false, shadingMode: "unlit", primaryComponentId: "sprite",
    });
  });
  const fade = (name: string, alpha: number) => {
    const slotId = visuals.findIndex((visual) => visual.name === name);
    if (visuals[slotId]!.map) for (const mesh of scene.meshes) { if (new RegExp(`^actor-${slotId}\\b`).test(mesh.name)) mesh.visibility = alpha; }
    else applySpriteLookCommand(binding, { type: "setSpriteLook", slotId, componentId: "sprite", look: { tint: [1, 1, 1, alpha], flipX: false, flipY: false } });
  };
  let frameId = 0;
  const place = () => applySnapshotToScene(scene, binding, {
    frameId: ++frameId, tickIndex: frameId, actorCount: visuals.length,
    actors: visuals.map((visual, slotId) => ({
      slotId, flags: SNAPSHOT_FLAG_VISIBLE, position: new Vector3(visual.x ?? 0, visual.y ?? 0, visual.z ?? 0),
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
  return {
    scene, camera, graph, fade, place, visuals, binding,
    /** What a frame draws, in draw order, in `into`: each draw the visuals it holds. */
    async draws(into: string[][] = []): Promise<string[][]> {
      // The Null Engine decodes no image: each texture counts as loaded.
      for (const texture of engine.getLoadedTexturesCache()) texture.isReady = true;
      await graph.prepare(camera);
      // Their instanced shader's parts load on their own.
      await vi.waitFor(() => {
        frame();
        expect(scene.meshes.filter((mesh) => mesh.isVisible && mesh.isEnabled() && mesh.getTotalVertices() > 0 && !mesh.isReady(true)).map((mesh) => mesh.name)).toEqual([]);
      });
      const draws = into, render = Mesh.prototype.render;
      draws.length = 0;
      const spy = vi.spyOn(Mesh.prototype, "render").mockImplementation(function (this: Mesh, ...args) { draws.push(members(this)); return render.apply(this, args); });
      try { frame(); } finally { spy.mockRestore(); }
      return draws;
    },
  };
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

  it("is covered by a Sprite whose Material is opaque", async () => {
    const game = world(batching, [{ name: "ghost", alpha: 0.5 }, { name: "cover", order: 1 }, { name: "under", order: -1 }]);
    const root = game.scene.getMeshByName("actor-1") as Mesh, cover = ejectBatchedSprite(root) ?? root;
    const material = new StandardMaterial("solid", game.scene);
    material.disableLighting = true;
    cover.material = material;
    expect(seen(await game.draws())).toEqual(["under", "ghost", "cover"]);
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
    const other = new UniversalCamera("other", Vector3.Zero(), scene);
    scene.onBeforeRenderObservable.add(() => { (sceneCoverPlan(scene) as { camera: Camera }).camera = other; });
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
  function field(opaque: number, glass: number, x = 0) {
    const game = world(true, []), batcher = worldSpriteBatcher(game.scene), columns = 100;
    const texture = new RawTexture(new Uint8Array(4).fill(255), 1, 1, 5, game.scene);
    texture.isReady = () => true;
    const add = (index: number, count: number, alpha: number, order: number) => {
      const root = new Mesh(`${alpha < 1 ? "glass" : "solid"}-${index}`, game.scene), rows = Math.ceil(count / columns);
      root.position.set((index % columns) * (1600 / columns) - 790 + (alpha < 1 ? x : 0), Math.floor(index / columns) * (900 / rows) - 440, 0);
      root.scaling.set(30, 30, 1);
      root.alphaIndex = order; root.renderingGroupId = RENDERING_GROUP.world;
      const handle = batcher.attach(root, { width: 1, height: 1, pivotX: 0.5, pivotY: 0.5, shadingMode: "unlit" } as never);
      const layer = handle.primary as unknown as { texture: unknown };
      layer.texture = texture;
      if (alpha < 1) handle.setLook({ tint: [1, 1, 1, alpha], flipX: false, flipY: false });
      return root;
    };
    const roots = [...Array.from({ length: opaque }, (_, index) => add(index, opaque, 1, 1)), ...Array.from({ length: glass }, (_, index) => add(index * Math.floor(100 / Math.max(1, glass / 1)) || index, glass, 0.5, 0))];
    batcher.flush();
    return { ...game, batcher, roots, plan: sceneCoverPlan(game.scene) as unknown as { compared: number; drawCount: number } };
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

  it("allocates nothing in a frame, covered or not, still or moving", () => {
    const still = field(500, 0);
    expect(allocatedBytesPerCall(() => still.batcher.flush())).toBeLessThan(8);
    dispose!();
    const game = field(500, 20);
    expect(game.plan.drawCount).toBeGreaterThan(1);
    expect(allocatedBytesPerCall(() => game.batcher.flush())).toBeLessThan(8);
    let step = 0;
    const moving = game.roots.at(-1)!;
    expect(allocatedBytesPerCall(() => { step += 1; moving.position.x = (step % 40) * 10 - 200; game.batcher.flush(); })).toBeLessThan(64);
  }, 60_000);
});
