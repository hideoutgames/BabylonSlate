import { createDefaultSpritePayload, createDefaultTilemapPayload, normalizeTilesetPayload, setTile, textureSpriteId, type SpritePayload } from "@haptic/assets";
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
    expect(authoredOccluders2D(actor, undefined, true).shapes).toEqual([
      { closed: true, points: [1, -1, 3, -1, 3, 1, 1, 1] },
      { closed: true, points: [-1, -1, 1, -1, 1, 1, -1, 1] },
    ]);
    // Under a moved and scaled component, a Collider's outline moves and scales with it.
    const pivot = identitySerializedTransform(); pivot.position = [10, 0, 0]; pivot.scale = [2, 2, 1];
    expect(authoredOccluders2D(createActor("post", "Post", { components: [
      { id: "pivot", classId: "SpriteComponent", properties: {}, transform: pivot },
      { id: "solid", classId: "ColliderComponent", parentId: "pivot", properties: { shape: { kind: "box2d", halfExtents: { x: 0.5, y: 1 } } } },
    ] }), undefined, true).shapes).toEqual([{ closed: true, points: [9, -2, 11, -2, 11, 2, 9, 2] }]);
    // Outside a 2D physics Scene Colliders cast nothing.
    expect(authoredOccluders2D(actor, undefined, false).shapes).toEqual([]);
  });

  it("casts a Sprite's Light Only shapes with no Collider, and its Physics and Light ones only through Sprite Collision", () => {
    const sprite = { ...createDefaultSpritePayload(), width: 200, height: 100, pixelsPerUnit: 100,
      collision: [box("light", 0, 0.5), box("physics", 0.5, 0.5), box("physicsAndLight", 0.5, 0.5)] };
    const assets = { spritePayloads: new Map([["hero", sprite]]) };
    const actor = createActor("hero", "Hero", { components: [
      { id: "sprite", classId: "SpriteComponent", properties: { assetGuid: "hero" } },
    ] });
    const left = { closed: true, points: [-1, -0.5, 0, -0.5, 0, 0.5, -1, 0.5] };
    const right = { closed: true, points: [0, -0.5, 1, -0.5, 1, 0.5, 0, 0.5] };
    // The left half of a 2 × 1 image, centred on its pivot; even outside a 2D physics Scene.
    expect(authoredOccluders2D(actor, assets, false).shapes).toEqual([left]);
    expect(authoredOccluders2D(actor, assets, true).shapes).toEqual([left]);
    actor.components.push({ id: "col", classId: "ColliderComponent", properties: { shape: { kind: "sprite" } } });
    expect(authoredOccluders2D(actor, assets, true).shapes).toEqual([left, right]);
    actor.components[1]!.properties.isTrigger = true;
    expect(authoredOccluders2D(actor, assets, true).shapes).toEqual([left]);
  });

  it("casts a texture-backed Sprite's full-image box through Sprite Collision, sized from its Texture", () => {
    const assets = { spritePayloads: new Map(), texturePixelSizes: new Map([["wide", { width: 200, height: 100 }]]), pixelsPerUnit: 100 };
    const actor = createActor("hero", "Hero", { components: [
      { id: "sprite", classId: "SpriteComponent", properties: { assetGuid: textureSpriteId("wide") } },
      { id: "col", classId: "ColliderComponent", properties: { shape: { kind: "sprite" } } },
    ] });
    expect(authoredOccluders2D(actor, assets, true).shapes).toEqual([{ closed: true, points: [-1, -0.5, 1, -0.5, 1, 0.5, -1, 0.5] }]);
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
      { id: "map", classId: "TilemapComponent", properties: { assetGuid: "map" }, parentId: "sprite", transform: turned },
      { id: "map-2", classId: "TilemapComponent", properties: { assetGuid: "map" } },
      { id: "shade", classId: "ColliderComponent", parentId: "map", properties: { shape: { kind: "capsule2d", radius: 0.25, halfHeight: 0.5 }, blocks: "light" } },
      { id: "body", classId: "ColliderComponent", properties: { shape: { kind: "sprite" } } },
    ] });
    const wall: SerializedActor = createActor("wall", "Wall", { components: [{ id: "volume", classId: "BlockingVolumeComponent", properties: {} }] });
    wall.transform.scale = [3, 1, 1];
    const mover: SerializedActor = createActor("mover", "Mover", { components: [{ id: "move", classId: "MovementComponent", properties: { radius: 0.3, height: 1.2 } }] });
    // Its capsule is a Collider under a moved, turned and scaled Sprite.
    const raised = identitySerializedTransform();
    raised.position = [0.25, 0.75, 0];
    raised.rotation = turned.rotation;
    raised.scale = [2, 2, 1];
    const aside = identitySerializedTransform();
    aside.position = [0.5, 0.25, 0];
    const rider: SerializedActor = createActor("rider", "Rider", { components: [
      { id: "ride", classId: "MovementComponent", properties: { colliderComponentId: "hull" } },
      { id: "seat", classId: "SpriteComponent", properties: {}, transform: raised },
      { id: "hull", classId: "ColliderComponent", parentId: "seat", transform: aside,
        properties: { shape: { kind: "capsule2d", radius: 0.2, halfHeight: 0.3 }, blocks: "physics" } },
    ] });
    const settings = createDefaultSceneSettings();
    settings.physicsWorld = "2d";
    const runtime = createInProcessRuntime({
      seed: 1, preferSoftwarePhysics: true, physicsWorld: "2d", pixelsPerUnit: 32,
      sprites: { hero: sprite }, tilemaps: { map: tilemap }, tilesets: { tiles: tileset },
      playScene: { name: "Lit", viewportMode: "2d", settings, folders: [], actors: [actor, wall, mover, rider] },
    });
    try {
      runtime.realizePlayWorld();
      runtime.start();
      runtime.tick();
      const sync = runtime.getPhysicsSync()!;
      const world = runtime.getWorld();
      const play = sync.lightOutlines(world.findActor("hero")!);
      const assets = { spritePayloads: new Map([["hero", sprite]]), tilemaps: new Map([["map", tilemap]]), tilesets: new Map([["tiles", tileset]]), pixelsPerUnit: 32 };
      const editor = authoredOccluders2D(actor, assets, true);
      expect(play.length).toBe(7);
      const rounded = (shapes: typeof play) => shapes.map((shape) => ({ closed: shape.closed, points: shape.points.map((value) => Math.round(value * 1e6) / 1e6 + 0) }));
      expect(rounded(editor.shapes)).toEqual(rounded(play));
      expect(editor.bodyShapes).toEqual([]);
      // Body casters: a Blocking Volume's box and a Movement capsule, as Play publishes them.
      const wallPlay = sync.bodyLightOutlines(world.findActor("wall")!);
      expect(wallPlay).toHaveLength(1);
      expect(rounded(authoredOccluders2D(wall, assets, true, { scale: { x: 3, y: 1 }, angle: 0 }).bodyShapes)).toEqual(rounded(wallPlay));
      const moverPlay = sync.bodyLightOutlines(world.findActor("mover")!);
      expect(moverPlay).toHaveLength(1);
      expect(rounded(authoredOccluders2D(mover, assets, true).bodyShapes)).toEqual(rounded(moverPlay));
      const riderPlay = sync.bodyLightOutlines(world.findActor("rider")!);
      expect(riderPlay).toHaveLength(1);
      expect(rounded(authoredOccluders2D(rider, assets, true).bodyShapes)).toEqual(rounded(riderPlay));
      // The capsule stands where the Collider is once its Sprite has moved, turned and scaled it: 0.4 either side of
      // 0.25 - 0.25 * 2, and (0.3 + 0.2) * 2 up and down from 0.75 + 0.5 * 2.
      const extent = (axis: 0 | 1) => {
        const values = riderPlay[0]!.points.filter((_, index) => index % 2 === axis);
        return [Math.min(...values), Math.max(...values)].map((value) => Math.round(value * 1e3) / 1e3);
      };
      expect([extent(0), extent(1)]).toEqual([[-0.65, 0.15], [0.75, 2.75]]);
    } finally { runtime.stop(); }
  });
});
