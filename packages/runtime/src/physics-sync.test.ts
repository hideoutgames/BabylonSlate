import { describe, expect, it, vi } from "vitest";
import {
  createDefaultSpriteAnimationPayload,
  createDefaultSpritePayload,
  createDefaultTilemapPayload,
  normalizeTilesetPayload,
  resolveSpriteAnimation,
  textureSpriteId,
  setTile,
  type TilemapPayload,
} from "@haptic/assets";
import { identityTransform } from "@haptic/core";
import { ClassRegistry, World } from "@haptic/object-model";
import { createSoftwarePhysicsBackend } from "@haptic/physics";
import { PhysicsWorldSync } from "./physics-sync";

function createWorld() {
  return new World({
    seed: 1,
    dt: 1 / 60,
    classRegistry: new ClassRegistry(),
  });
}

function spawnBoxActor(
  world: World,
  options: {
    guid: string;
    motionType: "static" | "kinematic" | "dynamic";
    position?: { x: number; y: number; z: number };
  },
) {
  const actor = world.createActor({
    classId: "Actor",
    guid: options.guid,
    transform: {
      ...identityTransform(),
      position: options.position ?? { x: 0, y: 0, z: 0 },
    },
  });
  actor.attachComponent(
    world.createComponent({
      classId: "RigidBodyComponent",
      guid: `${options.guid}-rb`,
      variables: {
        motionType: options.motionType,
        mass: options.motionType === "dynamic" ? 1 : 0,
        gravityScale: 0,
      },
    }),
  );
  actor.attachComponent(
    world.createComponent({
      classId: "ColliderComponent",
      guid: `${options.guid}-col`,
      variables: {
        shape: { kind: "box", halfExtents: { x: 0.5, y: 0.5, z: 0.5 } },
      },
    }),
  );
  world.spawnActorNow(actor);
  return actor;
}

function collisionTilemap(): TilemapPayload {
  let tilemap = createDefaultTilemapPayload();
  tilemap = {
    ...tilemap,
    tilesets: [{ guid: "tileset-1", firstGid: 1, tileCount: 1 }],
    tileWidth: 16,
    tileHeight: 16,
  };
  return setTile(tilemap, "layer-1", 0, 0, 1);
}

describe("PhysicsWorldSync collider translation", () => {
  it("passes the collider component local position into the backend", () => {
    const world = createWorld();
    const actor = world.createActor({
      classId: "Actor",
      guid: "hero",
      transform: identityTransform(),
    });
    actor.attachComponent(
      world.createComponent({
        classId: "RigidBodyComponent",
        guid: "rb",
        variables: { motionType: "static", mass: 0, gravityScale: 0 },
      }),
    );
    const collider = world.createComponent({
      classId: "ColliderComponent",
      guid: "col",
      variables: {
        shape: { kind: "box", halfExtents: { x: 0.5, y: 0.5, z: 0.5 } },
      },
      transform: {
        position: { x: 3, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
        scale: { x: 1, y: 1, z: 1 },
      },
    });
    actor.attachComponent(collider);
    world.spawnActorNow(actor);

    const backend = createSoftwarePhysicsBackend("3d", { x: 0, y: 0, z: 0 });
    const sync = new PhysicsWorldSync(backend);
    sync.syncFromWorld(world);

    expect(backend.sphereOverlap({ x: 3, y: 0, z: 0 }, 0.2).actorIds).toContain(
      "hero",
    );
    expect(backend.sphereOverlap({ x: 0, y: 0, z: 0 }, 0.2).actorIds).toEqual([]);
    sync.dispose();
  });

  it("bakes actor and component scale into collider half-extents", () => {
    const world = createWorld();
    const actor = world.createActor({
      classId: "Actor",
      guid: "hero",
      transform: {
        ...identityTransform(),
        scale: { x: 2, y: 2, z: 2 },
      },
    });
    actor.attachComponent(
      world.createComponent({
        classId: "RigidBodyComponent",
        guid: "rb",
        variables: { motionType: "static", mass: 0, gravityScale: 0 },
      }),
    );
    actor.attachComponent(
      world.createComponent({
        classId: "ColliderComponent",
        guid: "col",
        variables: {
          shape: { kind: "box", halfExtents: { x: 0.5, y: 0.5, z: 0.5 } },
        },
        transform: {
          position: { x: 0, y: 0, z: 0 },
          rotation: { x: 0, y: 0, z: 0, w: 1 },
          scale: { x: 1, y: 2, z: 1 },
        },
      }),
    );
    world.spawnActorNow(actor);

    const backend = createSoftwarePhysicsBackend("3d", { x: 0, y: 0, z: 0 });
    const sync = new PhysicsWorldSync(backend);
    sync.syncFromWorld(world);

    expect(backend.sphereOverlap({ x: 0.9, y: 0, z: 0 }, 0.05).actorIds).toContain(
      "hero",
    );
    expect(backend.sphereOverlap({ x: 0, y: 1.9, z: 0 }, 0.05).actorIds).toContain(
      "hero",
    );
    expect(backend.sphereOverlap({ x: 1.2, y: 0, z: 0 }, 0.05).actorIds).toEqual([]);
    sync.dispose();
  });

  it("passes collider component rotation and scaled local translation", () => {
    const yaw90 = Math.SQRT1_2;
    const world = createWorld();
    const actor = world.createActor({
      classId: "Actor",
      guid: "hero",
      transform: {
        ...identityTransform(),
        scale: { x: 2, y: 1, z: 1 },
      },
    });
    actor.attachComponent(
      world.createComponent({
        classId: "RigidBodyComponent",
        guid: "rb",
        variables: { motionType: "static", mass: 0, gravityScale: 0 },
      }),
    );
    actor.attachComponent(
      world.createComponent({
        classId: "ColliderComponent",
        guid: "col",
        variables: {
          shape: { kind: "box", halfExtents: { x: 0.5, y: 0.5, z: 0.5 } },
        },
        transform: {
          position: { x: 1, y: 0, z: 0 },
          rotation: { x: 0, y: yaw90, z: 0, w: yaw90 },
          scale: { x: 1, y: 1, z: 1 },
        },
      }),
    );
    world.spawnActorNow(actor);

    const backend = createSoftwarePhysicsBackend("3d", { x: 0, y: 0, z: 0 });
    const sync = new PhysicsWorldSync(backend);
    sync.syncFromWorld(world);

    expect(backend.sphereOverlap({ x: 2.3, y: 0, z: 0 }, 0.05).actorIds).toContain(
      "hero",
    );
    expect(backend.sphereOverlap({ x: 0.7, y: 0, z: 0 }, 0.05).actorIds).toEqual(
      [],
    );
    sync.dispose();
  });
});

describe("PhysicsWorldSync destroy and transform ownership", () => {
  it("destroys the backend body after the actor is flushed from the world", () => {
    const world = createWorld();
    spawnBoxActor(world, { guid: "hero", motionType: "static" });
    const backend = createSoftwarePhysicsBackend("3d", { x: 0, y: 0, z: 0 });
    const sync = new PhysicsWorldSync(backend);
    sync.syncFromWorld(world);
    expect(backend.sphereOverlap({ x: 0, y: 0, z: 0 }, 0.2).actorIds).toContain(
      "hero",
    );

    world.destroyActor("hero");
    world.flushPending();
    sync.syncFromWorld(world);

    expect(backend.getBodyTransform("body:hero")).toBeNull();
    expect(backend.sphereOverlap({ x: 0, y: 0, z: 0 }, 0.2).actorIds).toEqual([]);
    sync.dispose();
  });

  it("copies static actor transforms into the backend on resync", () => {
    const world = createWorld();
    const actor = spawnBoxActor(world, { guid: "wall", motionType: "static" });
    const backend = createSoftwarePhysicsBackend("3d", { x: 0, y: 0, z: 0 });
    const sync = new PhysicsWorldSync(backend);
    sync.syncFromWorld(world);

    actor.transform.position.x = 4;
    sync.syncFromWorld(world);

    expect(backend.getBodyTransform("body:wall")?.position.x).toBe(4);
    expect(backend.sphereOverlap({ x: 4, y: 0, z: 0 }, 0.2).actorIds).toContain(
      "wall",
    );
    sync.dispose();
  });

  it("does not overwrite a dynamic body from the actor transform on resync", () => {
    const world = createWorld();
    const actor = spawnBoxActor(world, { guid: "ball", motionType: "dynamic" });
    const backend = createSoftwarePhysicsBackend("3d", { x: 0, y: 0, z: 0 });
    const sync = new PhysicsWorldSync(backend);
    sync.syncFromWorld(world);

    actor.transform.position.x = 8;
    sync.syncFromWorld(world);

    expect(backend.getBodyTransform("body:ball")?.position.x).toBe(0);
    sync.dispose();
  });

  it("no-ops addImpulse when the actor has no body", () => {
    const backend = createSoftwarePhysicsBackend("3d", { x: 0, y: 0, z: 0 });
    const sync = new PhysicsWorldSync(backend);
    expect(() =>
      sync.addImpulse("missing", { x: 10, y: 0, z: 0 }),
    ).not.toThrow();
    sync.dispose();
  });

  it("applies addImpulse to a dynamic body so a later step moves it", () => {
    const world = createWorld();
    spawnBoxActor(world, { guid: "ball", motionType: "dynamic" });
    const backend = createSoftwarePhysicsBackend("3d", { x: 0, y: 0, z: 0 });
    const sync = new PhysicsWorldSync(backend);
    sync.syncFromWorld(world);
    sync.addImpulse("ball", { x: 60, y: 0, z: 0 }, 1);
    backend.step(1 / 60);
    expect(backend.getBodyTransform("body:ball")?.position.x).toBeGreaterThan(0);
    sync.dispose();
  });
});

describe("PhysicsWorldSync tilemap colliders", () => {
  const tileset = normalizeTilesetPayload({
    tileWidth: 16,
    tileHeight: 16,
    tiles: [{ id: 1, collision: [{ kind: "box", x: 0, y: 0, width: 1, height: 1, blocks: "physicsAndLight" }] }],
  });

  it("skips layers with collision false so decorative tiles do not block", () => {
    let tilemap = collisionTilemap();
    tilemap = {
      ...tilemap,
      layers: tilemap.layers.map((layer) => ({ ...layer, collision: false })),
    };
    const world = createWorld();
    const ground = world.createActor({
      guid: "ground",
      classId: "Actor",
      transform: identityTransform(),
    });
    ground.attachComponent(
      world.createComponent({
        classId: "TilemapComponent",
        assetGuid: "map-1",
        variables: { assetGuid: "map-1" },
      }),
    );
    world.spawnActorNow(ground);

    const backend = createSoftwarePhysicsBackend("2d", { x: 0, y: 0, z: 0 });
    const sync = new PhysicsWorldSync(backend);
    sync.setTileContent({
      tilemaps: { "map-1": tilemap },
      tilesets: { "tileset-1": tileset },
      pixelsPerUnit: 16,
    });
    sync.syncFromWorld(world);

    expect(backend.sphereOverlap({ x: 0.5, y: 0.5, z: 0 }, 0.2).actorIds).toEqual(
      [],
    );
    sync.dispose();
  });

  it("creates chain colliders for collision layers when tile content is present", () => {
    const world = createWorld();
    const ground = world.createActor({
      guid: "ground",
      classId: "Actor",
      transform: identityTransform(),
    });
    ground.attachComponent(
      world.createComponent({
        classId: "TilemapComponent",
        assetGuid: "map-1",
        variables: { assetGuid: "map-1" },
      }),
    );
    world.spawnActorNow(ground);

    const backend = createSoftwarePhysicsBackend("2d", { x: 0, y: 0, z: 0 });
    const sync = new PhysicsWorldSync(backend);
    sync.setTileContent({
      tilemaps: new Map([["map-1", collisionTilemap()]]),
      tilesets: new Map([["tileset-1", tileset]]),
      pixelsPerUnit: 16,
    });
    sync.syncFromWorld(world);

    expect(
      backend.sphereOverlap({ x: 0.5, y: 0.5, z: 0 }, 0.2).actorIds,
    ).toContain("ground");
    sync.dispose();
  });

  it("scales tilemap chains with the actor and places them by the component transform, as drawn", () => {
    const world = createWorld();
    const ground = world.createActor({
      guid: "ground",
      classId: "Actor",
      transform: { ...identityTransform(), scale: { x: 2, y: 3, z: 1 } },
    });
    ground.attachComponent(
      world.createComponent({
        classId: "TilemapComponent",
        assetGuid: "map-1",
        transform: { ...identityTransform(), position: { x: 0.5, y: 0, z: 0 } },
        variables: { assetGuid: "map-1" },
      }),
    );
    world.spawnActorNow(ground);
    const backend = createSoftwarePhysicsBackend("2d", { x: 0, y: 0, z: 0 });
    const sync = new PhysicsWorldSync(backend);
    sync.setTileContent({
      tilemaps: new Map([["map-1", collisionTilemap()]]),
      tilesets: new Map([["tileset-1", tileset]]),
      pixelsPerUnit: 16,
    });
    try {
      sync.syncFromWorld(world);
      // The unit tile spans x 1..3 and y 0..3 once scaled and offset by 0.5 × 2.
      expect(backend.sphereOverlap({ x: 2.5, y: 2.5, z: 0 }, 0.2).actorIds).toEqual(["ground"]);
      expect(backend.sphereOverlap({ x: 0.5, y: 0.5, z: 0 }, 0.2).actorIds).toEqual([]);
    } finally {
      sync.dispose();
    }
  });

  it("does not emit tilemap colliders when the asset guid is missing", () => {
    const world = createWorld();
    const ground = world.createActor({
      guid: "ground",
      classId: "Actor",
      transform: identityTransform(),
    });
    ground.attachComponent(
      world.createComponent({
        classId: "TilemapComponent",
      }),
    );
    world.spawnActorNow(ground);

    const backend = createSoftwarePhysicsBackend("2d", { x: 0, y: 0, z: 0 });
    const sync = new PhysicsWorldSync(backend);
    sync.setTileContent({
      tilemaps: { "map-1": collisionTilemap() },
      tilesets: { "tileset-1": tileset },
      pixelsPerUnit: 16,
    });
    sync.syncFromWorld(world);

    expect(backend.sphereOverlap({ x: 0.5, y: 0.5, z: 0 }, 0.2).actorIds).toEqual(
      [],
    );
    sync.dispose();
  });

  it.each([false, true])("does not borrow another tileset when the payload is missing (other: %s)", (withOther) => {
    const world = createWorld();
    const ground = world.createActor({
      guid: "ground",
      classId: "Actor",
      transform: identityTransform(),
    });
    ground.attachComponent(
      world.createComponent({
        classId: "TilemapComponent",
        assetGuid: "map-1",
        variables: { assetGuid: "map-1" },
      }),
    );
    world.spawnActorNow(ground);

    const backend = createSoftwarePhysicsBackend("2d", { x: 0, y: 0, z: 0 });
    const sync = new PhysicsWorldSync(backend);
    sync.setTileContent({
      tilemaps: { "map-1": collisionTilemap() },
      tilesets: withOther ? { unrelated: tileset } : {},
      pixelsPerUnit: 16,
    });
    sync.syncFromWorld(world);

    expect(backend.sphereOverlap({ x: 0.5, y: 0.5, z: 0 }, 0.2).actorIds).toEqual(
      [],
    );
    sync.dispose();
  });

  it("ignores a non-positive pixelsPerUnit so existing scale stays in world units", () => {
    const world = createWorld();
    const ground = world.createActor({
      guid: "ground",
      classId: "Actor",
      transform: identityTransform(),
    });
    ground.attachComponent(
      world.createComponent({
        classId: "TilemapComponent",
        assetGuid: "map-1",
        variables: { assetGuid: "map-1" },
      }),
    );
    world.spawnActorNow(ground);

    const backend = createSoftwarePhysicsBackend("2d", { x: 0, y: 0, z: 0 });
    const sync = new PhysicsWorldSync(backend);
    sync.setTileContent({
      tilemaps: { "map-1": collisionTilemap() },
      tilesets: { "tileset-1": tileset },
      pixelsPerUnit: 16,
    });
    sync.setTileContent({
      tilemaps: { "map-1": collisionTilemap() },
      tilesets: { "tileset-1": tileset },
      pixelsPerUnit: 0,
    });
    sync.syncFromWorld(world);

    expect(
      backend.sphereOverlap({ x: 0.5, y: 0.5, z: 0 }, 0.2).actorIds,
    ).toContain("ground");
    sync.dispose();
  });
});

describe("PhysicsWorldSync sprite collision", () => {
  it.each([
    { flipX: false, inside: 0.25, outside: -0.4 },
    // Flip Frame mirrors the box across the pivot.
    { flipX: true, inside: -0.25, outside: 0.4 },
  ])("gives a Sprite Collision Collider the current Sprite Animation frame's shapes (flipX $flipX)", ({ flipX, inside, outside }) => {
    const world = createWorld();
    const actor = world.createActor({
      classId: "Actor",
      guid: "hero",
      transform: identityTransform(),
    });
    actor.attachComponent(
      world.createComponent({
        classId: "RigidBodyComponent",
        guid: "rb",
        variables: { motionType: "static", mass: 0, gravityScale: 0 },
      }),
    );
    actor.attachComponent(
      world.createComponent({
        classId: "ColliderComponent",
        guid: "col",
        variables: {
          shape: { kind: "sprite" },
        },
      }),
    );
    actor.attachComponent(
      world.createComponent({
        classId: "SpriteComponent",
        guid: "spr",
        assetGuid: "hero-sprite",
        variables: { assetGuid: "hero-sprite" },
      }),
    );
    world.spawnActorNow(actor);

    const sprite = createDefaultSpritePayload(100);
    sprite.pixelsPerUnit = 100;
    sprite.width = 100;
    sprite.height = 100;
    const animation = createDefaultSpriteAnimationPayload();
    animation.frames[0] = {
      textureGuid: "tex-walk",
      durationMs: 100,
      pivot: { x: 0.5, y: 0.5 },
      collision: [{ kind: "box", x: 0.5, y: 0, width: 0.5, height: 1, blocks: "physicsAndLight" }],
      width: 100,
      height: 100,
    };

    const backend = createSoftwarePhysicsBackend("2d", { x: 0, y: 0, z: 0 });
    const sync = new PhysicsWorldSync(backend);
    sync.setSpriteContent({
      sprites: new Map([["hero-sprite", sprite]]),
      spriteAnimations: new Map([["walk-anim", animation]]),
      pixelsPerUnit: 100,
    });
    sync.setActorSpriteClip(world.findActor("hero")!, {
      assetGuid: "walk-anim",
      clipName: "",
      normalisedTime: 0,
      flipX,
    });
    sync.syncFromWorld(world);

    expect(
      backend.sphereOverlap({ x: inside, y: 0, z: 0 }, 0.05).actorIds,
    ).toContain("hero");
    expect(
      backend.sphereOverlap({ x: outside, y: 0, z: 0 }, 0.05).actorIds,
    ).toEqual([]);
    sync.dispose();
  });

  it("keeps a circle Collider's own shape beside a Sprite", () => {
    const world = createWorld();
    const actor = world.createActor({
      classId: "Actor",
      guid: "hero",
      transform: identityTransform(),
    });
    actor.attachComponent(
      world.createComponent({
        classId: "RigidBodyComponent",
        guid: "rb",
        variables: { motionType: "static", mass: 0, gravityScale: 0 },
      }),
    );
    actor.attachComponent(
      world.createComponent({
        classId: "ColliderComponent",
        guid: "col",
        variables: {
          shape: { kind: "circle", radius: 0.1 },
        },
      }),
    );
    actor.attachComponent(
      world.createComponent({
        classId: "SpriteComponent",
        guid: "spr",
        assetGuid: "hero-sprite",
        variables: { assetGuid: "hero-sprite" },
      }),
    );
    world.spawnActorNow(actor);

    const sprite = createDefaultSpritePayload(100);
    const animation = createDefaultSpriteAnimationPayload();
    animation.frames[0]!.collision = [{ kind: "box", x: 0.5, y: 0, width: 0.5, height: 1, blocks: "physicsAndLight" }];
    animation.frames[0]!.width = 100;
    animation.frames[0]!.height = 100;

    const backend = createSoftwarePhysicsBackend("2d", { x: 0, y: 0, z: 0 });
    const sync = new PhysicsWorldSync(backend);
    sync.setSpriteContent({
      sprites: new Map([["hero-sprite", sprite]]),
      spriteAnimations: new Map([["walk-anim", animation]]),
    });
    sync.setActorSpriteClip(world.findActor("hero")!, {
      assetGuid: "walk-anim",
      clipName: "",
      normalisedTime: 0,
    });
    sync.syncFromWorld(world);

    expect(
      backend.sphereOverlap({ x: 0, y: 0, z: 0 }, 0.05).actorIds,
    ).toContain("hero");
    expect(
      backend.sphereOverlap({ x: 0.25, y: 0, z: 0 }, 0.02).actorIds,
    ).toEqual([]);
    sync.dispose();
  });

  it("sizes Sprite Collision from the texture pixel size when the frame omits width and height", () => {
    const world = createWorld();
    const actor = world.createActor({
      classId: "Actor",
      guid: "hero",
      transform: identityTransform(),
    });
    actor.attachComponent(
      world.createComponent({
        classId: "RigidBodyComponent",
        guid: "rb",
        variables: { motionType: "static", mass: 0, gravityScale: 0 },
      }),
    );
    actor.attachComponent(
      world.createComponent({
        classId: "ColliderComponent",
        guid: "col",
        variables: {
          shape: { kind: "sprite" },
        },
      }),
    );
    actor.attachComponent(
      world.createComponent({
        classId: "SpriteComponent",
        guid: "spr",
        assetGuid: "hero-sprite",
        variables: { assetGuid: "hero-sprite" },
      }),
    );
    world.spawnActorNow(actor);

    const sprite = createDefaultSpritePayload(100);
    sprite.pixelsPerUnit = 100;
    const animation = createDefaultSpriteAnimationPayload();
    animation.frames[0] = {
      textureGuid: "tex-walk",
      durationMs: 100,
      pivot: { x: 0.5, y: 0.5 },
      collision: [{ kind: "box", x: 0, y: 0, width: 1, height: 1, blocks: "physicsAndLight" }],
    };
    const sized = resolveSpriteAnimation(animation, {
      sprite: () => null,
      textureSize: (guid) => (guid === "tex-walk" ? { width: 200, height: 50 } : null),
    });

    const backend = createSoftwarePhysicsBackend("2d", { x: 0, y: 0, z: 0 });
    const sync = new PhysicsWorldSync(backend);
    sync.setSpriteContent({
      sprites: new Map([["hero-sprite", sprite]]),
      spriteAnimations: new Map([["walk-anim", sized]]),
      pixelsPerUnit: 100,
    });
    sync.setActorSpriteClip(world.findActor("hero")!, {
      assetGuid: "walk-anim",
      clipName: "",
      normalisedTime: 0,
    });
    sync.syncFromWorld(world);

    expect(
      backend.sphereOverlap({ x: 0.9, y: 0, z: 0 }, 0.05).actorIds,
    ).toContain("hero");
    expect(
      backend.sphereOverlap({ x: 0, y: 0.4, z: 0 }, 0.05).actorIds,
    ).toEqual([]);
    sync.dispose();
  });

  it("gives a texture-backed Sprite (Convert to Sprite) one full-image box sized from its Texture", () => {
    const world = createWorld();
    const actor = world.createActor({ classId: "Actor", guid: "hero", transform: identityTransform() });
    actor.attachComponent(world.createComponent({
      classId: "RigidBodyComponent", guid: "rb", variables: { motionType: "static", mass: 0, gravityScale: 0 },
    }));
    actor.attachComponent(world.createComponent({ classId: "ColliderComponent", guid: "col", variables: { shape: { kind: "sprite" } } }));
    actor.attachComponent(world.createComponent({
      classId: "SpriteComponent", guid: "spr", variables: { assetGuid: textureSpriteId("tex-wide") },
    }));
    world.spawnActorNow(actor);

    const backend = createSoftwarePhysicsBackend("2d", { x: 0, y: 0, z: 0 });
    const sync = new PhysicsWorldSync(backend);
    // No Sprite asset is installed: the Texture's 200 x 50 px at 100 px per unit make a 2 x 0.5 box on the centre.
    sync.setSpriteContent({
      sprites: new Map(),
      spriteAnimations: new Map(),
      textureSizes: { "tex-wide": { width: 200, height: 50 } },
      pixelsPerUnit: 100,
    });
    sync.syncFromWorld(world);

    expect(backend.sphereOverlap({ x: 0.9, y: 0, z: 0 }, 0.05).actorIds).toContain("hero");
    expect(backend.sphereOverlap({ x: 0, y: 0.4, z: 0 }, 0.05).actorIds).toEqual([]);
    sync.dispose();
  });

  it("restores the Sprite's shapes after the graph leaves a sprite clip", () => {
    const world = createWorld();
    const actor = world.createActor({
      classId: "Actor",
      guid: "hero",
      transform: identityTransform(),
    });
    actor.attachComponent(
      world.createComponent({
        classId: "RigidBodyComponent",
        guid: "rb",
        variables: { motionType: "static", mass: 0, gravityScale: 0 },
      }),
    );
    actor.attachComponent(
      world.createComponent({
        classId: "ColliderComponent",
        guid: "col",
        variables: {
          shape: { kind: "sprite" },
        },
      }),
    );
    actor.attachComponent(
      world.createComponent({
        classId: "SpriteComponent",
        guid: "spr",
        assetGuid: "hero-sprite",
        variables: { assetGuid: "hero-sprite" },
      }),
    );
    world.spawnActorNow(actor);

    const sprite = createDefaultSpritePayload(100);
    sprite.pixelsPerUnit = 100;
    sprite.width = 100;
    sprite.height = 100;
    sprite.collision = [{ kind: "box", x: 0, y: 0, width: 1, height: 1, blocks: "physicsAndLight" }];
    const animation = createDefaultSpriteAnimationPayload();
    animation.frames[0] = {
      textureGuid: "tex-walk",
      durationMs: 100,
      pivot: { x: 0.5, y: 0.5 },
      collision: [{ kind: "box", x: 0.5, y: 0, width: 0.5, height: 1, blocks: "physicsAndLight" }],
      width: 100,
      height: 100,
    };

    const backend = createSoftwarePhysicsBackend("2d", { x: 0, y: 0, z: 0 });
    const sync = new PhysicsWorldSync(backend);
    sync.setSpriteContent({
      sprites: new Map([["hero-sprite", sprite]]),
      spriteAnimations: new Map([["walk-anim", animation]]),
      pixelsPerUnit: 100,
    });
    sync.setActorSpriteClip(world.findActor("hero")!, {
      assetGuid: "walk-anim",
      clipName: "",
      normalisedTime: 0,
    });
    sync.syncFromWorld(world);
    expect(
      backend.sphereOverlap({ x: -0.4, y: 0, z: 0 }, 0.05).actorIds,
    ).toEqual([]);

    sync.setActorSpriteClip(world.findActor("hero")!, null);
    sync.syncFromWorld(world);
    expect(
      backend.sphereOverlap({ x: -0.4, y: 0, z: 0 }, 0.05).actorIds,
    ).toContain("hero");
    sync.dispose();
  });

  it("makes one collider per physics shape and none for a Light Only shape, which queries never hit", () => {
    const world = createWorld();
    const actor = world.createActor({ classId: "Actor", guid: "hero", transform: identityTransform() });
    actor.attachComponent(world.createComponent({ classId: "RigidBodyComponent", guid: "rb", variables: { motionType: "static" } }));
    // Light Only kept from the shape the Collider had before: with Sprite Collision each shape's own Blocks applies.
    actor.attachComponent(world.createComponent({ classId: "ColliderComponent", guid: "col", variables: { shape: { kind: "sprite" }, blocks: "light" } }));
    actor.attachComponent(world.createComponent({ classId: "SpriteComponent", guid: "spr", assetGuid: "hero-sprite", variables: { assetGuid: "hero-sprite" } }));
    world.spawnActorNow(actor);
    const sprite = createDefaultSpritePayload(100);
    sprite.width = 100;
    sprite.height = 100;
    // Left and right quarters block physics; the middle half blocks light only. The image spans -0.5..0.5.
    sprite.collision = [
      { kind: "box", x: 0, y: 0, width: 0.25, height: 1, blocks: "physics" },
      { kind: "box", x: 0.75, y: 0, width: 0.25, height: 1, blocks: "physicsAndLight" },
      { kind: "box", x: 0.25, y: 0, width: 0.5, height: 1, blocks: "light" },
    ];
    const backend = createSoftwarePhysicsBackend("2d", { x: 0, y: 0, z: 0 });
    const sync = new PhysicsWorldSync(backend);
    sync.setSpriteContent({ sprites: new Map([["hero-sprite", sprite]]), spriteAnimations: new Map(), pixelsPerUnit: 100 });
    sync.syncFromWorld(world);

    expect([...sync.publishedColliders(world.findActor("hero")!)!.keys()]).toHaveLength(2);
    expect(backend.sphereOverlap({ x: -0.4, y: 0, z: 0 }, 0.02).actorIds).toContain("hero");
    expect(backend.sphereOverlap({ x: 0.4, y: 0, z: 0 }, 0.02).actorIds).toContain("hero");
    expect(backend.sphereOverlap({ x: 0, y: 0, z: 0 }, 0.02).actorIds).toEqual([]);
    expect(backend.lineTrace({ x: 0, y: 1, z: 0 }, { x: 0, y: -1, z: 0 }).hit).toBe(false);
    sync.dispose();
  });
});

describe("PhysicsWorldSync 2D light casters", () => {
  const box = (blocks: "physicsAndLight" | "physics" | "light", x = 0, width = 1) =>
    ({ kind: "box" as const, x, y: 0, width, height: 1, blocks });

  function setup(spriteCollision: ReturnType<typeof box>[], extra: (world: ReturnType<typeof createWorld>, actor: ReturnType<ReturnType<typeof createWorld>["createActor"]>) => void = () => {}) {
    const world = createWorld();
    const actor = world.createActor({ classId: "Actor", guid: "hero", transform: identityTransform() });
    actor.attachComponent(world.createComponent({ classId: "SpriteComponent", guid: "spr", assetGuid: "hero-sprite", variables: { assetGuid: "hero-sprite" } }));
    extra(world, actor);
    world.spawnActorNow(actor);
    const sprite = createDefaultSpritePayload(100);
    sprite.width = 200;
    sprite.height = 100;
    sprite.collision = spriteCollision;
    const backend = createSoftwarePhysicsBackend("2d", { x: 0, y: 0, z: 0 });
    const sync = new PhysicsWorldSync(backend);
    sync.setSpriteContent({ sprites: new Map([["hero-sprite", sprite]]), spriteAnimations: new Map(), pixelsPerUnit: 100 });
    sync.syncFromWorld(world);
    return { world, sync, backend, hero: world.findActor("hero")! };
  }

  it("casts a Sprite's light shapes with no Collider or body, and never its Physics Only ones", () => {
    const { sync, hero, backend } = setup([box("light", 0, 0.5), box("physics", 0.5, 0.5)]);
    // The 2 x 1 image is centred on the origin: its left half is x -1..0, y -0.5..0.5.
    expect(sync.lightOutlines(hero)).toEqual([{ closed: true, points: [-1, -0.5, 0, -0.5, 0, 0.5, -1, 0.5] }]);
    expect(sync.publishedColliders(hero)).toBeUndefined();
    expect(backend.sphereOverlap({ x: -0.5, y: 0, z: 0 }, 0.05).actorIds).toEqual([]);
    sync.dispose();
  });

  it("casts a Collider by its Blocks: Physics Only casts nothing, Light Only casts with no physics collider", () => {
    const { sync, hero, backend } = setup([], (world, actor) => {
      actor.attachComponent(world.createComponent({ classId: "RigidBodyComponent", guid: "rb", variables: { motionType: "static" } }));
      actor.attachComponent(world.createComponent({ classId: "ColliderComponent", guid: "solid", variables: { shape: { kind: "box2d", halfExtents: { x: 0.5, y: 0.5 } }, blocks: "physics" } }));
      actor.attachComponent(world.createComponent({
        classId: "ColliderComponent", guid: "shade",
        variables: { shape: { kind: "box2d", halfExtents: { x: 0.25, y: 0.25 } }, blocks: "light" },
        transform: { ...identityTransform(), position: { x: 3, y: 0, z: 0 } },
      }));
    });
    expect(sync.lightOutlines(hero)).toEqual([{ closed: true, points: [2.75, -0.25, 3.25, -0.25, 3.25, 0.25, 2.75, 0.25] }]);
    expect(backend.sphereOverlap({ x: 0, y: 0, z: 0 }, 0.05).actorIds).toContain("hero");
    expect(backend.sphereOverlap({ x: 3, y: 0, z: 0 }, 0.05).actorIds).toEqual([]);
    sync.dispose();
  });

  it("stops casting Physics and Light shapes while Enable Collision is off, keeping Light Only ones", () => {
    const published: string[] = [];
    const world = createWorld();
    const actor = world.createActor({ classId: "Actor", guid: "hero", transform: identityTransform() });
    actor.attachComponent(world.createComponent({ classId: "SpriteComponent", guid: "spr", assetGuid: "hero-sprite", variables: { assetGuid: "hero-sprite" } }));
    // Sprite Collision makes the Physics and Light half collide, so it also casts; no body is needed for light.
    actor.attachComponent(world.createComponent({ classId: "ColliderComponent", guid: "col", variables: { shape: { kind: "sprite" } } }));
    world.spawnActorNow(actor);
    const sprite = createDefaultSpritePayload(100);
    sprite.width = 200;
    sprite.height = 100;
    sprite.collision = [box("physicsAndLight", 0, 0.5), box("light", 0.5, 0.5)];
    const sync = new PhysicsWorldSync(createSoftwarePhysicsBackend("2d", { x: 0, y: 0, z: 0 }), { onCollidersPublished: (changed) => published.push(changed.guid) });
    sync.setSpriteContent({ sprites: new Map([["hero-sprite", sprite]]), spriteAnimations: new Map(), pixelsPerUnit: 100 });
    sync.syncFromWorld(world);
    const hero = world.findActor("hero")!;
    expect(sync.lightOutlines(hero)).toHaveLength(2);
    sync.setActorCollisionEnabled(hero, false);
    // The renderer hears of it although the actor has no body.
    expect(published).toContain("hero");
    expect(sync.lightOutlines(hero)).toEqual([{ closed: true, points: [0, -0.5, 1, -0.5, 1, 0.5, 0, 0.5] }]);
    sync.setActorCollisionEnabled(hero, true);
    expect(sync.lightOutlines(hero)).toHaveLength(2);
    sync.dispose();
  });

  it("casts a Sprite's Physics and Light shapes only through a non-trigger Sprite Collision Collider", () => {
    // The default Sprite: one full Physics and Light box. With no Collider it casts nothing.
    const bare = setup([box("physicsAndLight")]);
    expect(bare.sync.lightOutlines(bare.hero)).toEqual([]);
    bare.sync.dispose();
    const withCollider = setup([box("physicsAndLight")], (world, actor) => {
      actor.attachComponent(world.createComponent({ classId: "ColliderComponent", guid: "col", variables: { shape: { kind: "sprite" } } }));
    });
    expect(withCollider.sync.lightOutlines(withCollider.hero)).toEqual([{ closed: true, points: [-1, -0.5, 1, -0.5, 1, 0.5, -1, 0.5] }]);
    withCollider.sync.dispose();
    const trigger = setup([box("physicsAndLight")], (world, actor) => {
      actor.attachComponent(world.createComponent({ classId: "ColliderComponent", guid: "col", variables: { shape: { kind: "sprite" }, isTrigger: true } }));
    });
    expect(trigger.sync.lightOutlines(trigger.hero)).toEqual([]);
    trigger.sync.dispose();
  });

  it("casts the published Movement capsule and Blocking Volume box in the body's frame, as before", () => {
    const world = createWorld();
    const mover = world.createActor({ classId: "Actor", guid: "mover", transform: identityTransform() });
    mover.attachComponent(world.createComponent({ classId: "MovementComponent", guid: "move" }));
    world.spawnActorNow(mover);
    const wall = world.createActor({ classId: "Actor", guid: "wall", transform: { ...identityTransform(), scale: { x: 4, y: 2, z: 1 } } });
    wall.attachComponent(world.createComponent({ classId: "BlockingVolumeComponent", guid: "volume" }));
    world.spawnActorNow(wall);
    const sync = new PhysicsWorldSync(createSoftwarePhysicsBackend("2d", { x: 0, y: 0, z: 0 }));
    sync.syncFromWorld(world);
    const capsule = sync.bodyLightOutlines(world.findActor("mover")!);
    expect(capsule).toHaveLength(1);
    const ys = capsule[0]!.points.filter((_, index) => index % 2 === 1);
    // The default capsule is 1.8 m (180 cm) tall; the volume is 1 m at scale 1, so 4 m × 2 m here.
    expect(Math.round((Math.max(...ys) - Math.min(...ys)) * 1000) / 1000).toBe(180);
    expect(sync.bodyLightOutlines(world.findActor("wall")!)).toEqual([{ closed: true, points: [-200, -100, 200, -100, 200, 100, -200, 100] }]);
    sync.setActorCollisionEnabled(world.findActor("wall")!, false);
    expect(sync.bodyLightOutlines(world.findActor("wall")!)).toEqual([]);
    sync.dispose();
  });

  it("follows the shown frame and its flip, and changes its key only when they change", () => {
    const { world, sync, hero } = setup([box("light", 0, 0.5)]);
    const animation = createDefaultSpriteAnimationPayload();
    animation.frames = [
      { textureGuid: "a", durationMs: 100, pivot: { x: 0.5, y: 0.5 }, collision: [box("light", 0, 0.5)], width: 200, height: 100 },
      { textureGuid: "b", durationMs: 100, pivot: { x: 0.5, y: 0.5 }, collision: [], width: 200, height: 100 },
    ];
    sync.setSpriteContent({ sprites: new Map([["hero-sprite", (() => { const s = createDefaultSpritePayload(100); s.collision = []; return s; })()]]), spriteAnimations: new Map([["walk", animation]]), pixelsPerUnit: 100 });
    void world;
    sync.setActorSpriteClip(hero, { assetGuid: "walk", clipName: "", normalisedTime: 0.1 });
    const first = sync.spriteLightKey(hero);
    expect(sync.lightOutlines(hero)[0]!.points.slice(0, 2)).toEqual([-1, -0.5]);
    sync.setActorSpriteClip(hero, { assetGuid: "walk", clipName: "", normalisedTime: 0.2 });
    expect(sync.spriteLightKey(hero)).toBe(first);
    sync.setActorSpriteClip(hero, { assetGuid: "walk", clipName: "", normalisedTime: 0.2, flipX: true });
    expect(sync.spriteLightKey(hero)).not.toBe(first);
    // Mirrored: the box is now the image's right half.
    expect(sync.lightOutlines(hero)[0]!.points.slice(0, 2)).toEqual([0, -0.5]);
    sync.setActorSpriteClip(hero, { assetGuid: "walk", clipName: "", normalisedTime: 0.7 });
    expect(sync.lightOutlines(hero)).toEqual([]);
    sync.dispose();
  });
});

describe("PhysicsWorldSync blocking volume", () => {
  it("creates a static box collider from actor TRS without a RigidBody", () => {
    const world = createWorld();
    const actor = world.createActor({
      classId: "Actor",
      guid: "wall",
      transform: {
        ...identityTransform(),
        position: { x: 200, y: 0, z: 0 },
        scale: { x: 4, y: 2, z: 2 },
      },
    });
    actor.attachComponent(
      world.createComponent({
        classId: "BlockingVolumeComponent",
        guid: "vol",
        variables: {},
      }),
    );
    world.spawnActorNow(actor);

    const backend = createSoftwarePhysicsBackend("3d", { x: 0, y: 0, z: 0 });
    const sync = new PhysicsWorldSync(backend);
    sync.syncFromWorld(world);

    // A metre (100 units) across at scale 1: 400 units wide here.
    expect(backend.sphereOverlap({ x: 200, y: 0, z: 0 }, 20).actorIds).toContain(
      "wall",
    );
    expect(backend.sphereOverlap({ x: 500, y: 0, z: 0 }, 20).actorIds).toEqual([]);
    sync.dispose();
  });

  it("skips overlay-tagged actors when actorFilter excludes them", () => {
    const world = createWorld();
    spawnBoxActor(world, {
      guid: "world-box",
      motionType: "static",
      position: { x: 0, y: 0, z: 0 },
    });
    const overlay = spawnBoxActor(world, {
      guid: "overlay-box",
      motionType: "static",
      position: { x: 10, y: 0, z: 0 },
    });
    overlay.sceneLayerId = "hud";
    const backend = createSoftwarePhysicsBackend("3d", { x: 0, y: 0, z: 0 });
    const sync = new PhysicsWorldSync(backend, {
      actorFilter: (actor) => actor.sceneLayerId == null,
    });
    sync.syncFromWorld(world);
    expect(backend.sphereOverlap({ x: 0, y: 0, z: 0 }, 0.2).actorIds).toContain(
      "world-box",
    );
    expect(backend.sphereOverlap({ x: 10, y: 0, z: 0 }, 0.2).actorIds).toEqual([]);
    sync.dispose();
  });
});

describe("PhysicsWorldSync live component updates", () => {
  it("applyComponent mass changes how far an impulse moves the body", () => {
    const world = createWorld();
    const actor = spawnBoxActor(world, {
      guid: "hero",
      motionType: "dynamic",
    });
    const rigid = actor.components.find(
      (component) => component.classId === "RigidBodyComponent",
    )!;
    rigid.setVariable("gravityScale", 0);
    const backend = createSoftwarePhysicsBackend("3d", { x: 0, y: 0, z: 0 });
    const sync = new PhysicsWorldSync(backend);
    sync.syncFromWorld(world);
    rigid.setVariable("mass", 10);
    sync.applyComponent(rigid);
    sync.addImpulse("hero", { x: 10, y: 0, z: 0 }, 1);
    backend.step(1 / 60);
    const transform = backend.getBodyTransform("body:hero");
    expect(transform!.position.x).toBeCloseTo(1 / 60, 5);
    sync.dispose();
  });

  it("applyComponent isTrigger flips a blocking overlap to a trigger begin", () => {
    const world = createWorld();
    spawnBoxActor(world, { guid: "a", motionType: "static" });
    const other = spawnBoxActor(world, {
      guid: "b",
      motionType: "static",
      position: { x: 0.25, y: 0, z: 0 },
    });
    const collider = other.components.find(
      (component) => component.classId === "ColliderComponent",
    )!;
    const backend = createSoftwarePhysicsBackend("3d", { x: 0, y: 0, z: 0 });
    const sync = new PhysicsWorldSync(backend);
    sync.syncFromWorld(world);
    expect(backend.pollContacts().map((event) => event.kind)).toEqual(["hit"]);
    collider.setVariable("isTrigger", true);
    sync.applyComponent(collider);
    expect(backend.pollContacts().map((event) => event.kind)).toEqual([
      "overlapBegin",
    ]);
    sync.dispose();
  });
});

describe("PhysicsWorldSync MeshComponent collision", () => {
  function spawnMeshActor(
    world: World,
    options: {
      guid: string;
      variables?: Record<string, unknown>;
      position?: { x: number; y: number; z: number };
      withRigidBody?: boolean;
    },
  ) {
    const actor = world.createActor({
      classId: "Actor",
      guid: options.guid,
      transform: {
        ...identityTransform(),
        position: options.position ?? { x: 0, y: 0, z: 0 },
      },
    });
    if (options.withRigidBody) {
      actor.attachComponent(
        world.createComponent({
          classId: "RigidBodyComponent",
          guid: `${options.guid}-rb`,
          variables: { motionType: "static", mass: 0, gravityScale: 0 },
        }),
      );
    }
    actor.attachComponent(
      world.createComponent({
        classId: "MeshComponent",
        guid: `${options.guid}-mesh`,
        variables: { meshKind: "box", ...options.variables },
      }),
    );
    world.spawnActorNow(actor);
    return actor;
  }

  it("creates an implicit static body from primitive simple collision", () => {
    const world = createWorld();
    spawnMeshActor(world, { guid: "crate" });
    const backend = createSoftwarePhysicsBackend("3d", { x: 0, y: 0, z: 0 });
    const sync = new PhysicsWorldSync(backend);
    sync.syncFromWorld(world);
    expect(backend.sphereOverlap({ x: 0, y: 0, z: 0 }, 0.2).actorIds).toContain(
      "crate",
    );
    sync.dispose();
  });

  it("rebuilds Mesh colliders when actor scale changes the baked size", () => {
    const world = createWorld();
    const actor = spawnMeshActor(world, { guid: "crate" });
    const backend = createSoftwarePhysicsBackend("3d", { x: 0, y: 0, z: 0 });
    const sync = new PhysicsWorldSync(backend);
    sync.syncFromWorld(world);
    expect(
      backend.sphereOverlap({ x: 70, y: 0, z: 0 }, 1).actorIds,
    ).toContain("crate");
    actor.transform.scale = { x: 0.1, y: 0.1, z: 0.1 };
    sync.syncFromWorld(world);
    expect(backend.sphereOverlap({ x: 70, y: 0, z: 0 }, 1).actorIds).toEqual(
      [],
    );
    expect(
      backend.sphereOverlap({ x: 0, y: 0, z: 0 }, 1).actorIds,
    ).toContain("crate");
    sync.dispose();
  });

  it("skips MeshComponent collision when mode is none", () => {
    const world = createWorld();
    spawnMeshActor(world, {
      guid: "deco",
      variables: { collisionMode: "none" },
    });
    const backend = createSoftwarePhysicsBackend("3d", { x: 0, y: 0, z: 0 });
    const sync = new PhysicsWorldSync(backend);
    sync.syncFromWorld(world);
    expect(backend.sphereOverlap({ x: 0, y: 0, z: 0 }, 0.2).actorIds).toEqual([]);
    sync.dispose();
  });

  it("skips MeshComponent collision in a 2D world", () => {
    const world = createWorld();
    spawnMeshActor(world, { guid: "crate" });
    const backend = createSoftwarePhysicsBackend("2d", { x: 0, y: 0, z: 0 });
    const sync = new PhysicsWorldSync(backend);
    sync.syncFromWorld(world);
    expect(backend.sphereOverlap({ x: 0, y: 0, z: 0 }, 0.2).actorIds).toEqual([]);
    sync.dispose();
  });

  it("uses Model simple colliders when a payload is registered", () => {
    const world = createWorld();
    spawnMeshActor(world, {
      guid: "statue",
      variables: { assetGuid: "model-1", collisionMode: "simple" },
    });
    const backend = createSoftwarePhysicsBackend("3d", { x: 0, y: 0, z: 0 });
    const sync = new PhysicsWorldSync(backend);
    sync.setModelContent({
      models: {
        "model-1": {
          materialSlots: [],
          skeletonGuid: null,
          importScale: 1,
          simpleColliders: [
            {
              id: "box-1",
              name: "Box",
              kind: "box",
              position: [3, 0, 0],
              rotation: [0, 0, 0, 1],
              scale: [1, 1, 1],
              halfExtents: { x: 0.5, y: 0.5, z: 0.5 },
            },
          ],
          autoLod: true,
        },
      },
    });
    sync.syncFromWorld(world);
    expect(backend.sphereOverlap({ x: 3, y: 0, z: 0 }, 0.2).actorIds).toContain(
      "statue",
    );
    expect(backend.sphereOverlap({ x: 0, y: 0, z: 0 }, 0.2).actorIds).toEqual([]);
    sync.dispose();
  });

  it("uses a cooked triangle mesh for Use Complex Collision", () => {
    const world = createWorld();
    spawnMeshActor(world, {
      guid: "rock",
      variables: { assetGuid: "model-1", collisionMode: "complex" },
    });
    const backend = createSoftwarePhysicsBackend("3d", { x: 0, y: 0, z: 0 });
    const sync = new PhysicsWorldSync(backend);
    sync.setModelContent({
      models: {
        "model-1": {
          materialSlots: [],
          skeletonGuid: null,
          importScale: 1,
          simpleColliders: [],
          autoLod: true,
        },
      },
      complexMeshes: {
        "model-1": {
          positions: new Float32Array([
            -0.5, -0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, -0.5, -0.5, 0.5, -0.5,
            -0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, 0.5, -0.5, 0.5, 0.5,
          ]),
          indices: new Uint16Array([0, 1, 2, 0, 2, 3]),
        },
      },
    });
    sync.syncFromWorld(world);
    expect(backend.sphereOverlap({ x: 0, y: 0, z: 0 }, 0.2).actorIds).toContain(
      "rock",
    );
    sync.dispose();
  });
});

describe("PhysicsWorldSync Collider without its own Rigid Body", () => {
  /** An actor with `sources` plus a Collider box whose centre is 3 units along +X. */
  function sync(sources: Array<[string, Record<string, unknown>]>, colliderVariables: Record<string, unknown> = {}) {
    const world = createWorld();
    const actor = world.createActor({ classId: "Actor", guid: "sensor", transform: identityTransform() });
    sources.forEach(([classId, variables], index) =>
      actor.attachComponent(world.createComponent({ classId, guid: `source-${index}`, variables })));
    actor.attachComponent(world.createComponent({
      classId: "ColliderComponent",
      guid: "col",
      variables: { shape: { kind: "box", halfExtents: { x: 0.5, y: 0.5, z: 0.5 } }, ...colliderVariables },
      transform: { position: { x: 3, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } },
    }));
    world.spawnActorNow(actor);
    const backend = createSoftwarePhysicsBackend("3d", { x: 0, y: 0, z: 0 });
    const physics = new PhysicsWorldSync(backend);
    physics.syncFromWorld(world);
    return { backend, physics, owners: (x: number) => backend.sphereOverlap({ x, y: 0, z: 0 }, 0.2).actorIds };
  }

  it("does not simulate a Collider on an actor with no body source", () => {
    const { owners, physics } = sync([]);
    expect(owners(3)).toEqual([]);
    physics.dispose();
    const none = sync([["MeshComponent", { meshKind: "box", collisionMode: "none" }]]);
    expect(none.owners(3)).toEqual([]);
    none.physics.dispose();
  });

  it.each([
    ["Mesh with Use Simple Collision", "MeshComponent", { meshKind: "box", collisionMode: "simple" }],
    ["Blocking Volume", "BlockingVolumeComponent", {}],
  ])("attaches the Collider's shape, trigger or solid, to the implicit body of a %s", (_name, classId, variables) => {
    for (const isTrigger of [false, true]) {
      const { owners, physics } = sync([[classId, variables]], { isTrigger });
      expect(owners(3), `isTrigger ${isTrigger}`).toContain("sensor");
      // The implicit shape stays beside it.
      expect(owners(0), `isTrigger ${isTrigger}`).toContain("sensor");
      physics.dispose();
    }
  });
});

describe("PhysicsWorldSync actor candidates", () => {
  it("considers only actors that own a physics component class and creates bodies in world order as the world changes", () => {
    const world = createWorld();
    const backend = createSoftwarePhysicsBackend("3d", { x: 0, y: 0, z: 0 });
    const created = vi.spyOn(backend, "createBody");
    const considered = new Set<string>();
    const sync = new PhysicsWorldSync(backend, { actorFilter: (actor) => (considered.add(actor.guid), true) });
    const spawnPlain = (guid: string) => {
      const actor = world.createActor({ classId: "Actor", guid });
      actor.attachComponent(world.createComponent({ classId: "LightComponent" }));
      return world.spawnActorNow(actor);
    };
    const bodies = () => created.mock.calls.map(([desc]) => desc.actorId);
    const light = spawnPlain("light-a");
    spawnBoxActor(world, { guid: "box-a", motionType: "static" });
    spawnPlain("light-b");
    spawnBoxActor(world, { guid: "box-b", motionType: "static" });
    sync.syncFromWorld(world);
    expect(bodies()).toEqual(["box-a", "box-b"]);
    expect([...considered].sort()).toEqual(["box-a", "box-b"]);

    // A component attached to the first actor and a new actor last: each body appears, in world order.
    created.mockClear();
    light.attachComponent(world.createComponent({ classId: "RigidBodyComponent", variables: { motionType: "static", mass: 0 } }));
    light.attachComponent(world.createComponent({ classId: "ColliderComponent", variables: { shape: { kind: "box", halfExtents: { x: 0.5, y: 0.5, z: 0.5 } } } }));
    spawnBoxActor(world, { guid: "box-c", motionType: "static" });
    sync.syncFromWorld(world);
    expect(bodies()).toEqual(["light-a", "box-c"]);
    expect([...considered].sort()).toEqual(["box-a", "box-b", "box-c", "light-a"]);

    world.destroyActor("box-a");
    world.flushPending();
    sync.syncFromWorld(world);
    expect(backend.getBodyTransform("body:box-a")).toBeNull();
    expect(backend.getBodyTransform("body:box-b")).not.toBeNull();
    sync.dispose();
  });
});
