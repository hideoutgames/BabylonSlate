import { createDefaultSpritePayload, createDefaultTilemapPayload, normalizeTilesetPayload, setTile, type SpritePayload } from "@haptic/assets";
import { createActor, createDefaultSceneSettings, identitySerializedTransform, type SerializedActor } from "@haptic/core";
import { createInProcessRuntime } from "@haptic/runtime";
import { describe, expect, it } from "vitest";
import { authoredOccluders2D } from "./authored-occluders-2d";

const box = (blocks: string, x = 0, width = 1) => ({ kind: "box", x, y: 0, width, height: 1, blocks }) as SpritePayload["collision"][number];

describe("authoredOccluders2D", () => {
  it("outlines each Collider that blocks light at its component pose, skipping triggers and Physics Only", () => {
    const offset = identitySerializedTransform(); offset.position = [2, 0, 0]; offset.scale = [2, 1, 1];
    const actor = createActor("wall", "Wall", { components: [
      { id: "solid", classId: "ColliderComponent", properties: { shape: { kind: "box2d", halfExtents: { x: 0.5, y: 1 } } }, transform: offset },
      { id: "zone", classId: "ColliderComponent", properties: { shape: { kind: "circle", radius: 3 }, isTrigger: true } },
      { id: "floor", classId: "ColliderComponent", properties: { shape: { kind: "circle", radius: 3 }, blocks: "physics" } },
      { id: "shade", classId: "ColliderComponent", properties: { shape: { kind: "box2d", halfExtents: { x: 1, y: 1 } }, blocks: "light" } },
    ] });
    // In the actor's frame before its world scale: the component's scale doubles the box's width.
    expect(authoredOccluders2D(actor, undefined, true)).toEqual([
      { closed: true, points: [1, -1, 3, -1, 3, 1, 1, 1] },
      { closed: true, points: [-1, -1, 1, -1, 1, 1, -1, 1] },
    ]);
    // Outside a 2D physics Scene Colliders cast nothing.
    expect(authoredOccluders2D(actor, undefined, false)).toEqual([]);
  });

  it("casts a Sprite's light shapes with no Collider, leaving its Physics Only shapes out", () => {
    const sprite = { ...createDefaultSpritePayload(), width: 200, height: 100, pixelsPerUnit: 100, collision: [box("light", 0, 0.5), box("physics", 0.5, 0.5)] };
    const actor = createActor("hero", "Hero", { components: [
      { id: "sprite", classId: "SpriteComponent", properties: { assetGuid: "hero" } },
    ] });
    // The left half of a 2 × 1 image, centred on its pivot; even outside a 2D physics Scene.
    expect(authoredOccluders2D(actor, { spritePayloads: new Map([["hero", sprite]]) }, false)).toEqual([
      { closed: true, points: [-1, -0.5, 0, -0.5, 0, 0.5, -1, 0.5] },
    ]);
  });

  it("builds the casters Play sends for the same actor", () => {
    const sprite: SpritePayload = { ...createDefaultSpritePayload(), width: 64, height: 32, pixelsPerUnit: 32,
      collision: [box("physicsAndLight", 0, 0.25), { kind: "circle", x: 0.75, y: 0.5, radius: 0.1, blocks: "light" }] };
    const tileset = normalizeTilesetPayload({ atlasWidth: 32, tileWidth: 16, tileHeight: 16, tiles: [
      { id: 1, collision: [box("physicsAndLight")] },
      { id: 2, collision: [{ kind: "polygon", points: [{ x: 0, y: 1 }, { x: 1, y: 1 }, { x: 0.5, y: 0 }], blocks: "light" }] },
    ] });
    let tilemap = { ...createDefaultTilemapPayload(), tilesets: [{ guid: "tiles", firstGid: 1, tileCount: 2 }], tileWidth: 16, tileHeight: 16 };
    tilemap = setTile(tilemap, "layer-1", 0, 0, 1);
    tilemap = setTile(tilemap, "layer-1", 1, 0, 1);
    tilemap = setTile(tilemap, "layer-1", 3, 0, 2);
    const turned = identitySerializedTransform();
    turned.position = [1, 2, 0];
    turned.rotation = [0, 0, Math.SQRT1_2, Math.SQRT1_2];
    const actor: SerializedActor = createActor("hero", "Hero", { components: [
      { id: "sprite", classId: "SpriteComponent", properties: { assetGuid: "hero" }, transform: turned },
      { id: "map", classId: "TilemapComponent", properties: { assetGuid: "map" } },
      { id: "shade", classId: "ColliderComponent", properties: { shape: { kind: "capsule2d", radius: 0.25, halfHeight: 0.5 }, blocks: "light" } },
    ] });
    const settings = createDefaultSceneSettings();
    settings.physicsWorld = "2d";
    const runtime = createInProcessRuntime({
      seed: 1, preferSoftwarePhysics: true, physicsWorld: "2d", pixelsPerUnit: 32,
      sprites: { hero: sprite }, tilemaps: { map: tilemap }, tilesets: { tiles: tileset },
      playScene: { name: "Lit", viewportMode: "2d", settings, folders: [], actors: [actor] },
    });
    try {
      runtime.realizePlayWorld();
      const play = runtime.getPhysicsSync()!.lightOutlines(runtime.getWorld().findActor("hero")!);
      const editor = authoredOccluders2D(actor, {
        spritePayloads: new Map([["hero", sprite]]), tilemaps: new Map([["map", tilemap]]), tilesets: new Map([["tiles", tileset]]), pixelsPerUnit: 32,
      }, true);
      expect(play.length).toBe(5);
      const rounded = (shapes: typeof play) => shapes.map((shape) => ({ closed: shape.closed, points: shape.points.map((value) => Math.round(value * 1e6) / 1e6 + 0) }));
      expect(rounded(editor)).toEqual(rounded(play));
    } finally { runtime.stop(); }
  });
});
