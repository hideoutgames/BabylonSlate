import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { afterEach, describe, expect, it } from "vitest";
import { createDefaultTilemapPayload, normalizeTilesetPayload, setTile } from "@haptic/assets";
import { SNAPSHOT_FLAG_VISIBLE } from "@haptic/bridge";
import { encodeRgbaPng } from "./png-encode";
import { ResourceCache } from "./resource-cache";
import { createTestEngine } from "./test-support/test-engine";
import { applyAssignMesh, applySnapshotToScene, applyTilemapCellsCommand, createSnapshotSceneBinding, migratePlaySlotVisual } from "./snapshot-apply";

describe("Tilemap Play presentation", () => {
  const handles: ReturnType<typeof createTestEngine>[] = [];
  afterEach(() => { for (const { scene, engine } of handles.splice(0)) { scene.dispose(); engine.dispose(); } });

  it("seeks newly built and migrated animated chunks to the retained simulation clock", () => {
    const world = createTestEngine();
    const overlay = createTestEngine();
    handles.push(world, overlay);
    const binding = createSnapshotSceneBinding();
    const map = { ...setTile(createDefaultTilemapPayload(), "layer-1", 0, 0, 1), tilesets: [{ guid: "atlas", firstGid: 1, tileCount: 2 }] };
    binding.tilemaps = new Map([["map", map]]);
    binding.tilesets = new Map([["atlas", normalizeTilesetPayload({ atlasWidth: 32, tiles: [{ id: 1, animation: [1, 2] }] })]]);
    applyAssignMesh(world.scene, binding, { type: "assignMesh", slotId: 1, meshKind: "tilemap", meshAssetGuid: "map" });
    const first = [...binding.meshes.get(1)!.getChildMeshes()[0]!.getVerticesData(VertexBuffer.UVKind)!];
    const snapshot = { frameId: 1, tickIndex: 1, actorCount: 1, actors: [{ slotId: 1, flags: 1, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } }] };
    binding.tilemapAnimationTimeMs = 100;
    applySnapshotToScene(world.scene, binding, snapshot);
    const second = [...binding.meshes.get(1)!.getChildMeshes()[0]!.getVerticesData(VertexBuffer.UVKind)!];
    expect(second).not.toEqual(first);
    applySnapshotToScene(world.scene, binding, snapshot);
    expect([...binding.meshes.get(1)!.getChildMeshes()[0]!.getVerticesData(VertexBuffer.UVKind)!]).toEqual(second);
    binding.isOverlaySlot = () => true;
    binding.sceneForSlot = () => overlay.scene;
    migratePlaySlotVisual(overlay.scene, binding, 1);
    applySnapshotToScene(world.scene, binding, snapshot);
    expect(binding.meshes.get(1)!.getScene()).toBe(overlay.scene);
    expect([...binding.meshes.get(1)!.getChildMeshes()[0]!.getVerticesData(VertexBuffer.UVKind)!]).toEqual(second);
  });

  it("draws Set Tile's cells on that slot's Tilemap only, rebuilt where they changed and kept when the visual is rebuilt", () => {
    const world = createTestEngine();
    handles.push(world);
    const binding = createSnapshotSceneBinding();
    const map = { ...setTile(createDefaultTilemapPayload(), "layer-1", 0, 0, 1), tilesets: [{ guid: "atlas", firstGid: 1, tileCount: 2 }] };
    binding.tilemaps = new Map([["map", map]]);
    binding.tilesets = new Map([["atlas", normalizeTilesetPayload({ atlasWidth: 32 })]]);
    applyAssignMesh(world.scene, binding, { type: "assignMesh", slotId: 1, meshKind: "tilemap", meshAssetGuid: "map", primaryComponentId: "tiles" });
    applyAssignMesh(world.scene, binding, { type: "assignMesh", slotId: 2, meshKind: "tilemap", meshAssetGuid: "map", primaryComponentId: "tiles" });
    const quads = (slotId: number) => binding.meshes.get(slotId)!.getChildMeshes().reduce((sum, mesh) => sum + mesh.getTotalVertices() / 4, 0);
    expect([quads(1), quads(2)]).toEqual([1, 1]);
    applyTilemapCellsCommand(binding, { type: "setTilemapCells", slotId: 1, componentId: "tiles", assetGuid: "map", writes: [{ layerId: "layer-1", x: 1, y: 0, gid: 2 }] });
    expect([quads(1), quads(2)]).toEqual([2, 1]);
    // The asset keeps its cells; a rebuilt visual of the slot draws its own.
    expect(binding.tilemaps.get("map")).toBe(map);
    applyAssignMesh(world.scene, binding, { type: "assignMesh", slotId: 1, meshKind: "tilemap", meshAssetGuid: "map", primaryComponentId: "tiles", orderInLayer: 3 });
    expect(quads(1)).toBe(2);
    applyTilemapCellsCommand(binding, { type: "setTilemapCells", slotId: 1, componentId: "tiles", assetGuid: "map", writes: [{ layerId: "layer-1", x: 0, y: 0, gid: 0 }, { layerId: "layer-1", x: 1, y: 0, gid: 0 }] });
    expect(quads(1)).toBe(0);
  });

  describe("a chunk Set Tile rebuilds", () => {
    const placed = { position: [0, 0, 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [1, 1, 1] as [number, number, number] };
    /** Two 1-tile maps on a Tileset with an image, which is what a Shading Mode lights. */
    function setup() {
      const world = createTestEngine();
      handles.push(world);
      const binding = createSnapshotSceneBinding();
      const map = { ...setTile(createDefaultTilemapPayload(), "layer-1", 0, 0, 1), tilesets: [{ guid: "atlas", firstGid: 1, tileCount: 2 }] };
      binding.resourceCache = new ResourceCache();
      binding.textureBytes = new Map([["atlas-image", encodeRgbaPng(32, 16, new Uint8Array(32 * 16 * 4).fill(200))]]);
      binding.tilemaps = new Map([["ground", map], ["cave", map]]);
      binding.tilesets = new Map([["atlas", normalizeTilesetPayload({ textureGuid: "atlas-image", atlasWidth: 32, atlasHeight: 16, tileWidth: 16, tileHeight: 16 })]]);
      const chunks = (part = "") => binding.meshes.get(1)!.getChildMeshes().filter((mesh) => mesh.name.startsWith(`actor-1${part}`) && mesh.getTotalVertices() > 0);
      const setTiles = (componentId: string, assetGuid = "ground") => applyTilemapCellsCommand(binding,
        { type: "setTilemapCells", slotId: 1, componentId, assetGuid, writes: [{ layerId: "layer-1", x: 1, y: 0, gid: 2 }, { layerId: "layer-1", x: 2, y: 0, gid: 2 }] });
      const show = (visible: boolean) => applySnapshotToScene(world.scene, binding, { frameId: 1, tickIndex: 1, actorCount: 1, actors: [{ slotId: 1, flags: visible ? SNAPSHOT_FLAG_VISIBLE : 0,
        position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } }] });
      const tiles = (part?: string) => chunks(part).reduce((sum, mesh) => sum + mesh.getTotalVertices() / 4, 0);
      return { scene: world.scene, binding, chunks, setTiles, show, tiles };
    }

    it("stays hidden with its actor or its component", () => {
      const single = setup();
      applyAssignMesh(single.scene, single.binding, { type: "assignMesh", slotId: 1, meshKind: "tilemap", meshAssetGuid: "ground", primaryComponentId: "tiles" });
      single.show(false);
      single.setTiles("tiles");
      expect(single.tiles()).toBe(3);
      expect(single.chunks().some((mesh) => mesh.isVisible)).toBe(false);
      single.show(true);
      expect(single.chunks().every((mesh) => mesh.isVisible)).toBe(true);

      const pair = setup();
      applyAssignMesh(pair.scene, pair.binding, { type: "assignMesh", slotId: 1, meshKind: null, meshAssetGuid: null, parts: [
        { ...placed, componentId: "floor", meshKind: "tilemap", meshAssetGuid: "ground", hidden: true }, { ...placed, componentId: "walls", meshKind: "tilemap", meshAssetGuid: "ground" }] });
      pair.show(true);
      pair.setTiles("floor");
      pair.setTiles("walls");
      expect([pair.tiles("|floor"), pair.tiles("|walls")]).toEqual([3, 3]);
      expect([pair.chunks("|floor").some((mesh) => mesh.isVisible), pair.chunks("|walls").every((mesh) => mesh.isVisible)]).toEqual([false, true]);
    });

    it.each([["ignore", false], ["block", true]] as const)("is hit by taps as its Hit Test %s says", (hitTest, pickable) => {
      const { scene, binding, chunks, setTiles } = setup();
      applyAssignMesh(scene, binding, { type: "assignMesh", slotId: 1, sceneLayerId: "hud", actorGuid: "board", hitTest, meshKind: "tilemap", meshAssetGuid: "ground", primaryComponentId: "tiles" });
      const answers = () => chunks().map((mesh) => [mesh.isPickable, mesh.metadata.overlayHitTest, mesh.metadata.overlayActorGuid]);
      expect(answers()).toEqual([[pickable, hitTest, "board"]]);
      setTiles("tiles");
      expect(answers()).toEqual([[pickable, hitTest, "board"]]);

      // A part beside others can say otherwise than its actor.
      const pair = setup();
      applyAssignMesh(pair.scene, pair.binding, { type: "assignMesh", slotId: 1, sceneLayerId: "hud", actorGuid: "board", hitTest: "passThrough", meshKind: null, meshAssetGuid: null, parts: [
        { ...placed, componentId: "floor", meshKind: "tilemap", meshAssetGuid: "ground", pick: { hitTest, hasButton: false } }, { ...placed, componentId: "walls", meshKind: "tilemap", meshAssetGuid: "ground" }] });
      pair.setTiles("floor");
      expect(pair.chunks("|floor").map((mesh) => [mesh.isPickable, mesh.metadata.overlayHitTest])).toEqual([[pickable, hitTest]]);
    });

    it("keeps its component's Shading Mode beside another one", () => {
      const { scene, binding, chunks, setTiles } = setup();
      applyAssignMesh(scene, binding, { type: "assignMesh", slotId: 1, meshKind: null, meshAssetGuid: null, parts: [
        { ...placed, componentId: "floor", meshKind: "tilemap", meshAssetGuid: "ground", shadingMode: "3d" }, { ...placed, componentId: "walls", meshKind: "tilemap", meshAssetGuid: "ground" }] });
      const materials = () => chunks("|floor").map((mesh) => mesh.material!.name);
      const before = materials();
      setTiles("floor");
      expect(materials()).toEqual(before);
    });

    it("belongs to the Tilemap the cells were written to, not to one assigned later", () => {
      const { scene, binding, setTiles, tiles } = setup();
      const assign = (meshAssetGuid: string) => {
        // A visual built anew, as once a staged one is adopted.
        binding.meshes.get(1)?.dispose();
        binding.meshes.delete(1);
        applyAssignMesh(scene, binding, { type: "assignMesh", slotId: 1, meshKind: "tilemap", meshAssetGuid, primaryComponentId: "tiles" });
      };
      assign("ground");
      setTiles("tiles");
      expect(tiles()).toBe(3);
      assign("cave");
      expect(tiles()).toBe(1);
      // Written in the tick that assigned the other Tilemap: they wait for their own.
      setTiles("tiles", "ground");
      expect(tiles()).toBe(1);
      assign("ground");
      expect(tiles()).toBe(3);
    });
  });
});
