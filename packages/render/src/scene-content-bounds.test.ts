import { describe, expect, it } from "vitest";
import { createActor, createDefaultScene, createMeshComponent, identitySerializedTransform, type SerializedActor, type SerializedComponent } from "@haptic/core";
import { createDefaultTilemapPayload, parseSpritePayload, setTiles } from "@haptic/assets";
import { sceneContentBounds, type SceneContentSizes } from "./scene-content-bounds";

const at = (position: [number, number, number], scale: [number, number, number] = [1, 1, 1], rotation: [number, number, number, number] = [0, 0, 0, 1]) =>
  ({ ...identitySerializedTransform(), position, scale, rotation });
const part = (classId: string, properties: Record<string, unknown>): SerializedComponent => ({ id: "part", classId, properties });
const actor = (id: string, component: SerializedComponent, transform = at([0, 0, 0]), parentId?: string): SerializedActor =>
  createActor(id, id, { transform, components: [component], ...(parentId ? { parentId } : {}) });
const bounds = (actors: SerializedActor[], sizes?: SceneContentSizes) => sceneContentBounds({ ...createDefaultScene(), actors }, sizes);
const QUARTER: [number, number, number, number] = [0, Math.SQRT1_2, 0, Math.SQRT1_2];

describe("what a Scene's content takes up", () => {
  it("is the box around its actors where they stand, scaled, turned and attached", () => {
    // A box is 150 wide: 300 at twice the size, from 850 to 1150.
    expect(bounds([actor("a", createMeshComponent("m", "box"), at([1000, 0, 0], [2, 1, 1]))])).toEqual({ center: [1000, 0, 0], size: [300, 150, 150] });
    const carried = [actor("a", createMeshComponent("m", "box"), at([0, 0, 0], [1, 1, 1], QUARTER)), actor("b", createMeshComponent("n", "box"), at([0, 0, 1000]), "a")];
    // 1000 along the turned actor's own +Z is the Scene's +X.
    expect(bounds(carried)).toEqual({ center: [500, 0, 0], size: [1150, 150, 150] });
  });

  it.each<[string, SerializedComponent, SceneContentSizes | undefined, [number, number, number], [number, number, number]]>([
    ["a ground", part("MeshComponent", { meshKind: "ground" }), undefined, [0, 0, 0], [1000, 0, 1000]],
    ["a cylinder", part("MeshComponent", { meshKind: "cylinder" }), undefined, [0, 0, 0], [100, 150, 100]],
    ["a Model", part("MeshComponent", { assetGuid: "tree" }), { models: new Map([["tree", { min: [-10, 0, -20], max: [30, 400, 20] }]]) }, [10, 200, 0], [40, 400, 40]],
    ["a Collider", part("ColliderComponent", { shape: { kind: "capsule", radius: 50, halfHeight: 100 } }), undefined, [0, 0, 0], [100, 300, 100]],
    ["a Blocking Volume", part("BlockingVolumeComponent", {}), undefined, [0, 0, 0], [100, 100, 100]],
    ["a Landscape", part("LandscapeComponent", { width: 4000, depth: 2000, subdivisions: 4 }), undefined, [0, 0, 0], [4000, 0, 2000]],
    ["a Portal", part("PortalComponent", { width: 200, height: 300 }), undefined, [0, 0, 0], [200, 300, 0]],
    ["a Lake", part("WaterLakeComponent", { width: 1000, length: 600, depth: 200 }), undefined, [0, -100, 0], [1000, 200, 600]],
    ["a Sprite", part("SpriteComponent", { assetGuid: "hero" }),
      { sprites: new Map([["hero", parseSpritePayload({ pixelsPerUnit: 1, width: 40, height: 80, pivot: { x: 0.5, y: 1 } })]]) }, [0, 40, 0], [40, 80, 0]],
  ])("measures %s", (_name, component, sizes, center, size) => {
    expect(bounds([actor("a", component)], sizes)).toEqual({ center, size });
  });

  it("measures a Tilemap by its painted cells", () => {
    const empty = { ...createDefaultTilemapPayload(), tileWidth: 16, tileHeight: 16 }, layer = empty.layers[0]!.id;
    const map = setTiles(empty, layer, [{ x: 0, y: 0, id: 1 }, { x: 3, y: 0, id: 1 }]);
    expect(bounds([actor("a", part("TilemapComponent", { assetGuid: "level" }))], { tilemaps: new Map([["level", map]]), pixelsPerUnit: 1 }))
      .toEqual({ center: [32, 8, 0], size: [64, 16, 0] });
  });

  it("leaves out what has no size or no end, and is nothing without the rest", () => {
    const sky = actor("sky", part("SkyboxComponent", {})), sea = actor("sea", part("WaterOceanComponent", {})), lamp = actor("lamp", part("LightComponent", {}), at([0, 90000, 0]));
    const unknown = actor("gone", part("MeshComponent", { assetGuid: "gone" }));
    expect(bounds([sky, sea, lamp, unknown])).toBeNull();
    expect(bounds([sky, sea, lamp, unknown, actor("box", createMeshComponent("m", "box"))])).toEqual({ center: [0, 0, 0], size: [150, 150, 150] });
  });
});
