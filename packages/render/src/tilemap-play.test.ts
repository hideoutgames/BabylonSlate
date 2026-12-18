import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { afterEach, describe, expect, it } from "vitest";
import { createDefaultTilemapPayload, normalizeTilesetPayload, setTile } from "@haptic/assets";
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
});
