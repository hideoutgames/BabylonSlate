import { Camera } from "@babylonjs/core/Cameras/camera";
import { UniversalCamera } from "@babylonjs/core/Cameras/universalCamera";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import { ParticleSystem } from "@babylonjs/core/Particles/particleSystem";
import { Scene } from "@babylonjs/core/scene";
import { createDefaultTilemapPayload, normalizeTilesetPayload, setTile, type SpritePayload } from "@haptic/assets";
import { SNAPSHOT_FLAG_VISIBLE } from "@haptic/bridge";
import { createDefaultMaterialDocument, lowerMaterialDocument } from "@haptic/shader-graph";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ForwardSceneFrameGraph } from "./framegraph-forward-scene";
import { adaptNullEngineFrameGraph } from "./framegraph-test-fixtures";
import { createHeadlessEngine } from "./large-world";
import { compileMaterialPlan } from "./material-compiler";
import { encodeRgbaPng } from "./png-encode";
import { ResourceCache } from "./resource-cache";
import { applyAssignMesh, applySnapshotToScene, applySpriteLookCommand, createSnapshotSceneBinding, disposeSnapshotBinding } from "./snapshot-apply";
import { configureCutoutSorting, RENDERING_GROUP } from "./sorting";
import { isWorldSpriteBatchMesh } from "./sprite-batch-block";
import { batchedSpriteOf, setSceneWorldSpriteBatching } from "./world-sprite-batcher";

let dispose: (() => void) | undefined;
afterEach(() => { vi.restoreAllMocks(); dispose?.(); dispose = undefined; });

/** One visual of the world: 100 units wide and high about its place, opaque unless `alpha` is below 1. */
interface Visual { name: string; x?: number; y?: number; z?: number; order?: number; layer?: string; alpha?: number; map?: boolean; image?: "a" | "b" }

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
  binding.tilemaps = new Map([["map", { ...setTile(createDefaultTilemapPayload(), "layer-1", 0, 0, 1), tilesets: [{ guid: "tiles", firstGid: 1, tileCount: 1 }] }]]);
  binding.tilesets = new Map([["tiles", normalizeTilesetPayload({ textureGuid: "tex-b", atlasWidth: 4, atlasHeight: 4, tileWidth: 4, tileHeight: 4 })]]);
  const graph = new ForwardSceneFrameGraph(scene, {});
  dispose = () => { graph.dispose(); disposeSnapshotBinding(binding); resourceCache.dispose(); scene.dispose(); engine.dispose(); };
  visuals.forEach((visual, slotId) => {
    applyAssignMesh(scene, binding, {
      type: "assignMesh", slotId, meshKind: visual.map ? "tilemap" : "sprite", meshAssetGuid: visual.map ? "map" : visual.image ?? "a",
      actorGuid: visual.name, sortingLayer: visual.layer ?? "Default", orderInLayer: visual.order ?? 0, castShadows: false, shadingMode: "unlit", primaryComponentId: "sprite",
    });
  });
  const fade = (name: string, alpha: number) => applySpriteLookCommand(binding, {
    type: "setSpriteLook", slotId: visuals.findIndex((visual) => visual.name === name), componentId: "sprite", look: { tint: [1, 1, 1, alpha], flipX: false, flipY: false },
  });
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
    if (!isWorldSpriteBatchMesh(mesh)) return [visuals[Number(/^actor-(\d+)/.exec(mesh.name)?.[1])]?.name ?? mesh.name];
    const drawn: string[] = [];
    visuals.forEach((visual, slotId) => {
      const primary = batchedSpriteOf([...binding.meshes.entries()].find(([slot]) => slot === slotId)![1])?.primary ??
        batchedSpriteOf(scene.getMeshByName(`actor-${slotId}|v`) as Mesh)?.primary;
      if (primary?.batch?.mesh === mesh) drawn[primary.slot] = visual.name;
    });
    return drawn;
  };
  const frame = () => { engine.beginFrame(); try { graph.render(camera); } finally { engine.endFrame(); } };
  return {
    scene, camera, fade, place, visuals,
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

describe.each([["batched", true], ["each a quad of its own", false]])("a see-through Sprite under an opaque one, sprites %s", (_name, batching) => {
  it("draws before what covers it and after what it covers, by Order in Layer", async () => {
    const { draws } = world(batching, [{ name: "a", order: 1 }, { name: "b", order: 0, alpha: 0.5 }, { name: "c", order: -1 }]);
    expect((await draws()).flat()).toEqual(["c", "b", "a"]);
  });

  it("is covered by a Tilemap of a higher Order in Layer", async () => {
    const { draws } = world(batching, [{ name: "ghost", alpha: 0.5 }, { name: "roof", order: 1, map: true }, { name: "floor", order: -1, map: true }]);
    expect((await draws()).flat()).toEqual(["floor", "ghost", "roof"]);
  });

  it("keeps its place among Sprites of one order, which draw by their actors", async () => {
    const { draws, fade } = world(batching, [{ name: "c" }, { name: "b" }, { name: "a" }]);
    expect((await draws()).flat()).toEqual(["a", "b", "c"]);
    fade("b", 0.5);
    expect((await draws()).flat()).toEqual(["a", "b", "c"]);
    fade("a", 0.5);
    expect((await draws()).flat()).toEqual(["a", "b", "c"]);
  });

  it("blends over an opaque Sprite farther away, wherever its order puts that", async () => {
    // One order, so one batch: only what shares the see-through Sprite's Z-Order draws after it.
    const { draws } = world(batching, [{ name: "b", alpha: 0.5 }, { name: "c" }, { name: "d", z: 10 }, { name: "e", z: -10 }]);
    const order = (await draws()).flat();
    expect([...order].sort()).toEqual(["b", "c", "d", "e"]);
    expect([order.indexOf("d") < order.indexOf("b"), order.indexOf("b") < order.indexOf("c")]).toEqual([true, true]);
  });

  it("blends over a see-through Sprite behind it, and under one in front, covered or not", async () => {
    const { draws } = world(batching, [
      { name: "glass", z: -10, alpha: 0.5 }, { name: "cover", order: 1 }, { name: "ghost", alpha: 0.5 }, { name: "fog", z: 10, alpha: 0.5 }, { name: "wall", z: 20 },
    ]);
    expect((await draws()).flat()).toEqual(["wall", "fog", "ghost", "cover", "glass"]);
  });

  it("lets particles draw where they lie: behind it, or over all that is opaque", async () => {
    const { scene, draws } = world(batching, [{ name: "cover", order: 1 }, { name: "ghost", alpha: 0.5 }]);
    const drawn: string[][] = [];
    particles(scene, "sparks", 0, drawn);
    particles(scene, "snow", 10, drawn);
    expect((await draws(drawn)).flat()).toEqual(["snow", "ghost", "cover", "sparks"]);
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
    expect((await draws()).flat()).toEqual(["under", "beside", "near", "ghost", "front"]);
  });

  it("keeps the order of a view at an angle, where the depth test tells what lies on what", async () => {
    const { draws } = world(batching, [{ name: "cover", order: 1 }, { name: "ghost", alpha: 0.5 }], new Vector3(-700, 0, -700));
    expect((await draws()).flat()).toEqual(["cover", "ghost"]);
  });

  it("draws as before once it is opaque again", async () => {
    const { draws, fade } = world(batching, [{ name: "b", alpha: 0.5 }, { name: "c" }, { name: "a" }]);
    expect((await draws()).flat()).toEqual(["a", "b", "c"]);
    fade("b", 1);
    expect(await draws()).toEqual(batching ? [["a", "b", "c"]] : [["a"], ["b"], ["c"]]);
  });
});

describe("a covered see-through Sprite in a view whose blended visuals draw in a pass of their own", () => {
  it.each([true, false])("keeps its place there, after the particles behind it, as what nothing covers does (batched: %s)", async (batching) => {
    const { scene, draws } = world(batching, [{ name: "cover", order: 1 }, { name: "ghost", alpha: 0.5 }, { name: "under", order: -1 }, { name: "glass", z: -10, alpha: 0.5 }]);
    Object.assign(scene.getEngine().getCaps(), { textureHalfFloatRender: true, textureFloatRender: true, maxMSAASamples: 1 });
    // A solid Material that reads the scene's depth: what blends then draws after the depth is copied.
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
    const passes: string[] = [], render = SubMesh.prototype.render;
    vi.spyOn(SubMesh.prototype, "render").mockImplementation(function (this: SubMesh, ...args) {
      const id = scene.getEngine().currentRenderPassId;
      passes.push(scene.objectRenderers.find((renderer) => renderer.renderPassId === id)?.name ?? "none");
      return render.apply(this, args);
    });
    const drawn: string[][] = [];
    particles(scene, "snow", 10, drawn);
    expect((await draws(drawn)).flat()).toEqual(["under", "cover", "reader", "snow", "ghost", "glass"]);
    expect(passes.slice(-5)).toEqual(["Forward objects", "Forward objects", "Forward transparent", "Forward transparent", "Forward transparent"]);
  });
});

describe("the draws of batched Sprites with a see-through one among them", () => {
  /** A hundred opaque Sprites of one order, half a width apart in rows of ten, so each overlaps its neighbours. */
  const crowd = (): Visual[] => Array.from({ length: 100 }, (_, index) => ({ name: `m${String(index * 2).padStart(3, "0")}`, x: (index % 10) * 50 - 225, y: Math.floor(index / 10) * 50 - 225 }));

  it("stay one for a crowd that nothing see-through is among, in view or not", async () => {
    expect(await world(true, crowd()).draws()).toHaveLength(1);
    dispose!();
    // A see-through Sprite beside the crowd, and a covered one out of view: a draw for the first alone.
    const draws = await world(true, [...crowd(), { name: "beside", x: 600, alpha: 0.5 }, { name: "away", x: 2000, alpha: 0.5 }, { name: "over", x: 2000, order: 1 }]).draws();
    expect(draws.map((names) => names.length)).toEqual([100, 1]);
  });

  it("gain one cut of the batch for a Sprite that fades in the crowd", async () => {
    const draws = await world(true, [...crowd(), { name: "m099", x: 25, y: 25, alpha: 0.5 }]).draws();
    expect(draws.map((names) => names.length)).toEqual([50, 1, 50]);
  });

  it("gain none for a big fade under or over the whole crowd", async () => {
    const big = (order: number): Visual => ({ name: "fade", order, alpha: 0.5 });
    const under = await world(true, [...crowd(), big(-1)]).draws();
    expect(under.map((names) => names.length)).toEqual([1, 100]);
    dispose!();
    const over = await world(true, [...crowd(), big(1)]).draws();
    expect(over.map((names) => names.length)).toEqual([100, 1]);
  });
});
