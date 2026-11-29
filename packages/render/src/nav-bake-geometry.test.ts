import { createDefaultSpritePayload } from "@haptic/assets";
import { afterEach, describe, expect, it } from "vitest";
import {
  createActor,
  createDefaultScene,
  createMeshComponent,
  identitySerializedTransform,
  type SerializedComponent,
  type SerializedScene,
} from "@haptic/core";
import { generateNavMesh } from "@haptic/navigation/bake";
import { createTestEngine } from "./test-support/test-engine";
import { EditorSceneSync } from "./editor-scene-sync";
import { collectNavBakeGeometry } from "./nav-bake-geometry";

describe("collectNavBakeGeometry", () => {
  const handles: Array<{ engine: { dispose: () => void }; scene: { dispose: () => void } }> =
    [];

  afterEach(() => {
    while (handles.length > 0) {
      const handle = handles.pop();
      handle?.scene.dispose();
      handle?.engine.dispose();
    }
  });

  it("merges MeshComponent actors and skips NavMesh / light proxies", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const sync = new EditorSceneSync(handle.scene);
    const sceneData: SerializedScene = {
      ...createDefaultScene(),
      actors: [
        createActor("ground", "Ground", {
          components: [
            createMeshComponent("mesh", "ground"),
            { id: "camera", classId: "CameraComponent", properties: {} },
          ],
        }),
        createActor("nav", "NavMesh", {
          components: [
            {
              id: "nav",
              classId: "NavMeshComponent",
              properties: {},
            },
          ],
        }),
        createActor("lamp", "Lamp", {
          components: [
            {
              id: "light",
              classId: "LightComponent",
              properties: { lightKind: "point" },
            },
          ],
        }),
      ],
    };
    sync.apply(sceneData);
    const geometry = collectNavBakeGeometry(sync, sceneData);
    // Only the ground's two triangles; attached editor camera geometry is not walkable.
    expect(geometry.positions).toHaveLength(12);
    expect(geometry.indices).toHaveLength(6);
    sync.dispose();
  });

  it("bakes Recast navmesh bytes from a collected Ground mesh", async () => {
    const handle = createTestEngine();
    handles.push(handle);
    const sync = new EditorSceneSync(handle.scene);
    const sceneData: SerializedScene = {
      ...createDefaultScene(),
      actors: [
        createActor("ground", "Ground", {
          components: [createMeshComponent("mesh", "ground")],
        }),
      ],
    };
    sync.apply(sceneData);
    const geometry = collectNavBakeGeometry(sync, sceneData);
    const bytes = await generateNavMesh(geometry);
    expect(bytes.byteLength).toBeGreaterThan(32);
    sync.dispose();
  });

  it("drops 3D meshes whose world AABB is outside bake bounds", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const sync = new EditorSceneSync(handle.scene);
    const near = createActor("near", "Near", {
      transform: {
        position: [0, 0, 0],
        rotation: [0, 0, 0, 1],
        scale: [1, 1, 1],
      },
      components: [createMeshComponent("mesh", "box")],
    });
    const far = createActor("far", "Far", {
      transform: {
        position: [40, 0, 0],
        rotation: [0, 0, 0, 1],
        scale: [1, 1, 1],
      },
      components: [createMeshComponent("mesh-far", "box")],
    });
    const sceneData: SerializedScene = {
      ...createDefaultScene(),
      actors: [near, far],
    };
    sync.apply(sceneData);
    const all = collectNavBakeGeometry(sync, sceneData);
    const clipped = collectNavBakeGeometry(sync, sceneData, {
      bakeBounds: {
        min: { x: -2, y: -2, z: -2 },
        max: { x: 2, y: 2, z: 2 },
      },
    });
    expect(all.positions.length).toBeGreaterThan(clipped.positions.length);
    expect(clipped.positions.length).toBeGreaterThan(0);
    for (let i = 0; i < clipped.positions.length; i += 3) {
      expect(clipped.positions[i]).toBeGreaterThanOrEqual(-3);
      expect(clipped.positions[i]).toBeLessThanOrEqual(3);
    }
    sync.dispose();
  });

  it("includes static NavMeshBlockerComponent solids and skips dynamic ones", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const sync = new EditorSceneSync(handle.scene);
    const ground = createActor("ground", "Ground", {
      components: [createMeshComponent("mesh", "ground")],
    });
    const sceneWithout: SerializedScene = {
      ...createDefaultScene(),
      actors: [ground],
    };
    const sceneWith: SerializedScene = {
      ...createDefaultScene(),
      actors: [
        ground,
        createActor("block", "Blocker", {
          transform: {
            position: [0, 1, 0],
            rotation: [0, 0, 0, 1],
            scale: [4, 2, 4],
          },
          components: [
            {
              id: "blocker",
              classId: "NavMeshBlockerComponent",
              properties: { dynamic: false, kind: "box", area: "unwalkable" },
            },
          ],
        }),
        createActor("door", "Door", {
          components: [
            {
              id: "dyn",
              classId: "NavMeshBlockerComponent",
              properties: { dynamic: true, kind: "box", area: "unwalkable" },
            },
          ],
        }),
      ],
    };
    sync.apply(sceneWith);
    const base = collectNavBakeGeometry(sync, sceneWithout);
    const withBlocker = collectNavBakeGeometry(sync, sceneWith);
    expect(withBlocker.positions.length).toBeGreaterThan(base.positions.length);
    sync.dispose();
  });

  it("builds a Recast walkable quad for 2D scenes without MeshComponent", () => {
    const sceneData: SerializedScene = {
      ...createDefaultScene("2d"),
      viewportMode: "2d",
      actors: [
        createActor("hero", "Hero", {
          transform: {
            position: [1, 2, 0],
            rotation: [0, 0, 0, 1],
            scale: [1, 1, 1],
          },
        }),
      ],
    };
    const geometry = collectNavBakeGeometry(
      { meshForActor: () => null },
      sceneData,
    );
    expect(geometry.indices).toEqual([0, 3, 2, 0, 2, 1]);
    expect(geometry.positions[1]).toBe(0);
  });

  it("excludes SkyboxComponent meshes from Recast input", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const sync = new EditorSceneSync(handle.scene);
    const ground = createActor("ground", "Ground", {
      components: [createMeshComponent("mesh", "ground")],
    });
    const skybox = createActor("sky", "Skybox", {
      components: [
        {
          id: "sky",
          classId: "SkyboxComponent",
          properties: {
            size: 1000,
            faces: {
              px: null,
              py: null,
              pz: null,
              nx: null,
              ny: null,
              nz: null,
            },
          },
        },
      ],
    });
    const withoutSky: SerializedScene = {
      ...createDefaultScene(),
      actors: [ground],
    };
    const withSky: SerializedScene = {
      ...createDefaultScene(),
      actors: [ground, skybox],
    };
    sync.apply(withoutSky);
    const baseline = collectNavBakeGeometry(sync, withoutSky);
    sync.apply(withSky);
    const withSkybox = collectNavBakeGeometry(sync, withSky);
    expect(withSkybox.positions.length).toBe(baseline.positions.length);
    expect(withSkybox.indices.length).toBe(baseline.indices.length);
    sync.dispose();
  });

  it("reverses MeshComponent triangle winding for Recast +Y", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const sync = new EditorSceneSync(handle.scene);
    const sceneData: SerializedScene = {
      ...createDefaultScene(),
      actors: [
        createActor("ground", "Ground", {
          components: [createMeshComponent("mesh", "ground")],
        }),
      ],
    };
    sync.apply(sceneData);
    const mesh = sync.meshForActor("ground");
    expect(mesh).toBeTruthy();
    const raw = mesh!.getIndices();
    expect(raw).toBeTruthy();
    expect(raw!.length).toBeGreaterThanOrEqual(3);
    const geometry = collectNavBakeGeometry(sync, sceneData);
    expect(geometry.indices.slice(0, 3)).toEqual([
      Number(raw![0]),
      Number(raw![2]),
      Number(raw![1]),
    ]);
    sync.dispose();
  });

  it("collects origin-root MeshComponent children instead of the pick sphere", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const sync = new EditorSceneSync(handle.scene);
    const offsetBox = createMeshComponent("box", "box");
    offsetBox.transform = {
      ...identitySerializedTransform(),
      position: [0, 1, 0],
    };
    const sceneData: SerializedScene = {
      ...createDefaultScene(),
      actors: [
        createActor("compound", "Compound", {
          components: [createMeshComponent("ground", "ground"), offsetBox],
        }),
      ],
    };
    sync.apply(sceneData);
    const geometry = collectNavBakeGeometry(sync, sceneData);
    let maxAbs = 0;
    for (let i = 0; i < geometry.positions.length; i += 3) {
      maxAbs = Math.max(
        maxAbs,
        Math.abs(geometry.positions[i]!),
        Math.abs(geometry.positions[i + 2]!),
      );
    }
    expect(maxAbs).toBeGreaterThan(2);
    sync.dispose();
  });

  it("clips the 2D walkable quad and drops out-of-box colliders", () => {
    const near = createActor("near", "Near", {
      transform: {
        position: [0, 0, 0],
        rotation: [0, 0, 0, 1],
        scale: [1, 1, 1],
      },
      components: [
        {
          id: "col",
          classId: "ColliderComponent",
          properties: {
            shape: { kind: "box2d", halfExtents: { x: 0.5, y: 0.5 } },
          },
        },
      ],
    });
    const far = createActor("far", "Far", {
      transform: {
        position: [40, 0, 0],
        rotation: [0, 0, 0, 1],
        scale: [1, 1, 1],
      },
      components: [
        {
          id: "col-far",
          classId: "ColliderComponent",
          properties: {
            shape: { kind: "box2d", halfExtents: { x: 0.5, y: 0.5 } },
          },
        },
      ],
    });
    const sceneData: SerializedScene = {
      ...createDefaultScene("2d"),
      viewportMode: "2d",
      actors: [near, far],
    };
    const bounds = {
      min: { x: -2, y: -2, z: -2 },
      max: { x: 2, y: 2, z: 2 },
    };
    const all = collectNavBakeGeometry({ meshForActor: () => null }, sceneData);
    const clipped = collectNavBakeGeometry(
      { meshForActor: () => null },
      sceneData,
      { bakeBounds: bounds },
    );
    expect(all.positions.length).toBeGreaterThan(clipped.positions.length);
    for (let i = 0; i < clipped.positions.length; i += 3) {
      expect(clipped.positions[i]).toBeGreaterThanOrEqual(-3);
      expect(clipped.positions[i]).toBeLessThanOrEqual(3);
    }
  });

  it("places 2D colliders by their actor's world transform", () => {
    const parent = createActor("parent", "Parent", {
      transform: { position: [5, 0, 0], rotation: [0, 0, Math.SQRT1_2, Math.SQRT1_2], scale: [1, 1, 1] },
    });
    const child = createActor("child", "Child", {
      parentId: "parent",
      transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [4, 1, 1] },
      components: [{
        id: "col",
        classId: "ColliderComponent",
        properties: { shape: { kind: "box2d", halfExtents: { x: 0.5, y: 0.5 } } },
      }],
    });
    const sceneData: SerializedScene = {
      ...createDefaultScene("2d"),
      viewportMode: "2d",
      actors: [parent, child],
    };
    // The actor origin (5, 0) is outside these bounds; its turned, scaled box reaches in.
    const geometry = collectNavBakeGeometry({ meshForActor: () => null }, sceneData, {
      bakeBounds: { min: { x: -4, y: -4, z: -4 }, max: { x: 4.75, y: 4, z: 4 } },
    });
    // Skip the floor quad (four vertices); the rest is the collider.
    const wall = geometry.positions.slice(12);
    expect(wall.length).toBeGreaterThan(0);
    const xs = wall.filter((_, index) => index % 3 === 0);
    const ys = wall.filter((_, index) => index % 3 === 2);
    expect([Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]).toEqual([
      expect.closeTo(4.5, 5), expect.closeTo(5.5, 5), expect.closeTo(-2, 5), expect.closeTo(2, 5),
    ]);
  });

  it("walls only Colliders that affect navigation: static ones by default, Always and never Never", () => {
    const wallCount = (components: SerializedComponent[]) => {
      const sceneData: SerializedScene = {
        ...createDefaultScene("2d"),
        viewportMode: "2d",
        actors: [createActor("thing", "Thing", { components })],
      };
      return collectNavBakeGeometry({ meshForActor: () => null }, sceneData).positions.length - 12;
    };
    const shape = (properties: Record<string, unknown> = {}): SerializedComponent =>
      ({ id: "col", classId: "ColliderComponent", properties: { shape: { kind: "box2d", halfExtents: { x: 0.5, y: 0.5 } }, ...properties } });
    const body = (motionType: string): SerializedComponent => ({ id: "rb", classId: "RigidBodyComponent", properties: { motionType } });
    expect(wallCount([body("static"), shape()])).toBeGreaterThan(0);
    // A placed character: a dynamic body, or Movement, carves nothing.
    expect(wallCount([body("dynamic"), shape()])).toBe(0);
    expect(wallCount([{ id: "move", classId: "MovementComponent", properties: {} }, shape()])).toBe(0);
    expect(wallCount([body("static"), shape({ isTrigger: true })])).toBe(0);
    expect(wallCount([body("static"), shape({ blocks: "light" })])).toBe(0);
    expect(wallCount([body("static"), shape({ affectsNavigation: "never" })])).toBe(0);
    expect(wallCount([body("dynamic"), shape({ affectsNavigation: "always" })])).toBeGreaterThan(0);
  });

  it("bakes a static Sprite Collision Collider's Sprite shapes, and nothing when the Sprite is not loaded", () => {
    const sceneData: SerializedScene = {
      ...createDefaultScene("2d"),
      viewportMode: "2d",
      actors: [
        createActor("hero", "Hero", {
          transform: { position: [10, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
          components: [
            { id: "sprite", classId: "SpriteComponent", properties: { assetGuid: "hero" } },
            { id: "col", classId: "ColliderComponent", properties: { shape: { kind: "sprite" } } },
            { id: "rb", classId: "RigidBodyComponent", properties: { motionType: "static" } },
          ],
        }),
      ],
    };
    const wallXs = (geometry: { positions: number[] }) => {
      const xs = geometry.positions.slice(12).filter((_, index) => index % 3 === 0);
      if (!xs.length) return [];
      // Polygon walls are thick, so compare where they are centred and how wide they are.
      return [(Math.min(...xs) + Math.max(...xs)) / 2, Math.max(...xs) - Math.min(...xs)].map((value) => Math.round(value * 1000) / 1000);
    };
    // A 200 px image at 100 px per unit, centred: its right half blocks physics, its left half light only.
    const sprite = { ...createDefaultSpritePayload(), width: 200, height: 100, collision: [
      { kind: "box" as const, x: 0, y: 0, width: 0.5, height: 1, blocks: "light" as const },
      { kind: "box" as const, x: 0.5, y: 0, width: 0.5, height: 1, blocks: "physics" as const },
    ] };
    const withSprite = wallXs(collectNavBakeGeometry({ meshForActor: () => null }, sceneData, {
      spriteAssets: { spritePayloads: new Map([["hero", sprite]]), pixelsPerUnit: 100 },
    }));
    // Only the right half (x 10..11) is a wall; the Light Only left half is not.
    expect(withSprite[0]).toBe(10.5);
    // Without the Sprite there are no shapes to bake, and the bake still runs.
    expect(wallXs(collectNavBakeGeometry({ meshForActor: () => null }, sceneData))).toEqual([]);
  });

  it("extends the 2D floor under colliders far from every actor origin", () => {
    const sceneData: SerializedScene = {
      ...createDefaultScene("2d"),
      viewportMode: "2d",
      actors: [
        createActor("wall", "Wall", {
          components: [{
            id: "col",
            classId: "ColliderComponent",
            properties: { shape: { kind: "chain", points: [{ x: 0, y: 0 }, { x: 30, y: 0 }] } },
          }],
        }),
      ],
    };
    const geometry = collectNavBakeGeometry({ meshForActor: () => null }, sceneData);
    // The floor quad comes first; it reaches past the wall's far end.
    const floorXs = [0, 3, 6, 9].map((index) => geometry.positions[index]!);
    expect(Math.max(...floorXs)).toBeGreaterThan(30);
  });

  it("drops 2D tilemap chains whose XY misses bake bounds", () => {
    const sceneData: SerializedScene = {
      ...createDefaultScene("2d"),
      viewportMode: "2d",
      actors: [
        createActor("hero", "Hero", {
          transform: {
            position: [0, 0, 0],
            rotation: [0, 0, 0, 1],
            scale: [1, 1, 1],
          },
        }),
      ],
    };
    const clipped = collectNavBakeGeometry(
      { meshForActor: () => null },
      sceneData,
      {
        bakeBounds: {
          min: { x: -2, y: -2, z: -2 },
          max: { x: 2, y: 2, z: 2 },
        },
        tilemapChains: [
          { points: [{ x: 0, y: 0 }, { x: 1, y: 0 }], loop: false },
          { points: [{ x: 40, y: 0 }, { x: 41, y: 0 }], loop: false },
        ],
      },
    );
    for (let i = 0; i < clipped.positions.length; i += 3) {
      expect(clipped.positions[i]).toBeGreaterThanOrEqual(-4);
      expect(clipped.positions[i]).toBeLessThanOrEqual(4);
    }
  });

  it("drops static blockers whose AABB misses bake bounds", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const sync = new EditorSceneSync(handle.scene);
    const ground = createActor("ground", "Ground", {
      components: [createMeshComponent("mesh", "ground")],
    });
    const inside = createActor("in", "In", {
      transform: {
        position: [0, 1, 0],
        rotation: [0, 0, 0, 1],
        scale: [2, 2, 2],
      },
      components: [
        {
          id: "blocker",
          classId: "NavMeshBlockerComponent",
          properties: { dynamic: false, kind: "box", area: "unwalkable" },
        },
      ],
    });
    const outside = createActor("out", "Out", {
      transform: {
        position: [40, 1, 0],
        rotation: [0, 0, 0, 1],
        scale: [2, 2, 2],
      },
      components: [
        {
          id: "blocker-far",
          classId: "NavMeshBlockerComponent",
          properties: { dynamic: false, kind: "box", area: "unwalkable" },
        },
      ],
    });
    const sceneData: SerializedScene = {
      ...createDefaultScene(),
      actors: [ground, inside, outside],
    };
    sync.apply(sceneData);
    const clipped = collectNavBakeGeometry(sync, sceneData, {
      bakeBounds: {
        min: { x: -4, y: -2, z: -4 },
        max: { x: 4, y: 4, z: 4 },
      },
    });
    for (let i = 0; i < clipped.positions.length; i += 3) {
      expect(clipped.positions[i]).toBeGreaterThanOrEqual(-6);
      expect(clipped.positions[i]).toBeLessThanOrEqual(6);
    }
    sync.dispose();
  });
});
