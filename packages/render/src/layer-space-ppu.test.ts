import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDefaultSpritePayload, createDefaultTilemapPayload, normalizeTilesetPayload, setTile } from "@haptic/assets";
import type { SerializedComponent } from "@haptic/core";
import { spritePixelsPerUnit, type MeshAssetContext } from "./mesh-assets";
import { ResourceCache } from "./resource-cache";
import { createSpriteComponentMesh, createTilemapComponentMesh } from "./scene-component-mesh";
import { createTestEngine } from "./test-support/test-engine";

/** World width × height of a mesh and its children, to 3 digits. */
function extent(mesh: AbstractMesh): [number, number] {
  mesh.computeWorldMatrix(true);
  for (const child of mesh.getChildMeshes()) child.computeWorldMatrix(true);
  const { min, max } = mesh.getHierarchyBoundingVectors(true);
  return [Math.round((max.x - min.x) * 1000) / 1000, Math.round((max.y - min.y) * 1000) / 1000];
}

describe("Pixels Per Unit in the world and on a Scene Layer", () => {
  it("converts world Sprites and Tilemaps at their own or the project's Pixels Per Unit, and layer ones at one pixel per unit", () => {
    expect(spritePixelsPerUnit(16, { pixelsPerUnit: 32 })).toBe(16);
    expect(spritePixelsPerUnit(undefined, { pixelsPerUnit: 32 })).toBe(32);
    expect(spritePixelsPerUnit(undefined, undefined)).toBe(100);
    expect(spritePixelsPerUnit(16, { pixelsPerUnit: 32, layerSpace: true })).toBe(1);
    expect(spritePixelsPerUnit(undefined, { pixelsPerUnit: 32 }, true)).toBe(1);
  });

  describe("meshes", () => {
    let handle: ReturnType<typeof createTestEngine>;
    let cache: ResourceCache;
    beforeEach(() => {
      handle = createTestEngine();
      cache = new ResourceCache();
    });
    afterEach(() => {
      cache.dispose();
      handle.scene.dispose();
      handle.engine.dispose();
    });

    it("draws a 32 × 16 px Sprite at 16 Pixels Per Unit 2 × 1 world units, and 32 × 16 layer pixels on a layer", () => {
      const sprite = { ...createDefaultSpritePayload(), width: 32, height: 16, pixelsPerUnit: 16, textureGuid: null };
      const component: SerializedComponent = { id: "sprite", classId: "SpriteComponent", properties: { assetGuid: "flag" } };
      const assets: MeshAssetContext = { resourceCache: cache, spritePayloads: new Map([["flag", sprite]]), pixelsPerUnit: 100 };
      expect(extent(createSpriteComponentMesh(handle.scene, "world", component, assets))).toEqual([2, 1]);
      expect(extent(createSpriteComponentMesh(handle.scene, "layer", component, { ...assets, layerSpace: true }))).toEqual([32, 16]);
    });

    it("draws a 16 px tile at the project's 16 Pixels Per Unit one world unit across, and 16 layer pixels on a layer", () => {
      const tileset = normalizeTilesetPayload({ textureGuid: null, atlasWidth: 16, atlasHeight: 16, tileWidth: 16, tileHeight: 16 });
      const tilemap = setTile({ ...createDefaultTilemapPayload(), tileWidth: 16, tileHeight: 16, chunkSize: 2,
        tilesets: [{ guid: "tileset", firstGid: 1, tileCount: 1 }] }, "layer-1", 0, 0, 1);
      const component: SerializedComponent = { id: "tiles", classId: "TilemapComponent", properties: { assetGuid: "map" } };
      const assets: MeshAssetContext = { resourceCache: cache, tilemaps: new Map([["map", tilemap]]), tilesets: new Map([["tileset", tileset]]), pixelsPerUnit: 16 };
      expect(extent(createTilemapComponentMesh(handle.scene, "world", component, assets))).toEqual([1, 1]);
      expect(extent(createTilemapComponentMesh(handle.scene, "layer", component, { ...assets, layerSpace: true }))).toEqual([16, 16]);
    });
  });
});
