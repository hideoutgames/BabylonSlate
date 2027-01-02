import { createDefaultSpritePayload } from "@haptic/assets";
import { Material } from "@babylonjs/core/Materials/material";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { afterEach, describe, expect, it } from "vitest";
import {
  createActor,
  createDefaultScene,
  createMeshComponent,
  identitySerializedTransform,
  type SerializedComponent,
  type SerializedScene,
} from "@haptic/core";
import { createNavigationBackend } from "@haptic/navigation";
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
    const geometry = collectNavBakeGeometry(sync, sceneData, "xz");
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
    const geometry = collectNavBakeGeometry(sync, sceneData, "xz");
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
        position: [4000, 0, 0],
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
    const all = collectNavBakeGeometry(sync, sceneData, "xz");
    const clipped = collectNavBakeGeometry(sync, sceneData, "xz", {
      bakeBounds: {
        min: { x: -200, y: -200, z: -200 },
        max: { x: 200, y: 200, z: 200 },
      },
    });
    expect(all.positions.length).toBeGreaterThan(clipped.positions.length);
    expect(clipped.positions.length).toBeGreaterThan(0);
    for (let i = 0; i < clipped.positions.length; i += 3) {
      expect(clipped.positions[i]).toBeGreaterThanOrEqual(-300);
      expect(clipped.positions[i]).toBeLessThanOrEqual(300);
    }
    sync.dispose();
  });

  it("closes static NavMeshBlockerComponent volumes, adding no surface, and skips dynamic ones", () => {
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
            position: [0, 100, 0],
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
    const base = collectNavBakeGeometry(sync, sceneWithout, "xz");
    const withBlocker = collectNavBakeGeometry(sync, sceneWith, "xz");
    expect(withBlocker.positions).toEqual(base.positions);
    expect([base.blockers.length, withBlocker.blockers.length]).toEqual([0, 1]);
    // A Dynamic NavMesh counts every blocker, and so does its preview.
    expect(collectNavBakeGeometry(sync, sceneWith, "xz", { everyBlocker: true }).blockers).toHaveLength(2);
    sync.dispose();
  });

  it("builds a Recast walkable quad on the 2D plane without MeshComponent", () => {
    const sceneData: SerializedScene = {
      ...createDefaultScene("2d"),
      actors: [
        createActor("hero", "Hero", {
          transform: {
            position: [100, 200, 0],
            rotation: [0, 0, 0, 1],
            scale: [1, 1, 1],
          },
        }),
      ],
    };
    const geometry = collectNavBakeGeometry(
      { meshForActor: () => null },
      sceneData,
      "xy",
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
    const baseline = collectNavBakeGeometry(sync, withoutSky, "xz");
    sync.apply(withSky);
    const withSkybox = collectNavBakeGeometry(sync, withSky, "xz");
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
    const geometry = collectNavBakeGeometry(sync, sceneData, "xz");
    expect(geometry.indices.slice(0, 3)).toEqual([
      Number(raw![0]),
      Number(raw![2]),
      Number(raw![1]),
    ]);
    sync.dispose();
  });

  /** The way each baked triangle faces, up or down (Recast walks counter-clockwise triangles that face up). */
  const facings = ({ positions, indices }: { positions: ArrayLike<number>; indices: ArrayLike<number> }) => {
    const point = (index: number) => Vector3.FromArray(positions, index * 3);
    return Array.from({ length: indices.length / 3 }, (_, triangle) => {
      const [a, b, c] = [0, 1, 2].map((corner) => point(indices[triangle * 3 + corner]!)) as [Vector3, Vector3, Vector3];
      return Math.sign(Vector3.Cross(b.subtract(a), c.subtract(a)).y);
    });
  };

  it.each<[string, [number, number, number], [number, number, number]]>([
    ["plain", [1, 1, 1], [1, 1, 1]],
    ["mirrored by its actor", [-1, 1, 1], [1, 1, 1]],
    ["mirrored by its component", [1, 1, 1], [1, 1, -2]],
    ["mirrored twice", [-1, 1, 1], [1, 1, -1]],
  ])("bakes a walkable floor from a Ground mesh that is %s", async (_name, actorScale, componentScale) => {
    const handle = createTestEngine();
    handles.push(handle);
    const sync = new EditorSceneSync(handle.scene);
    const ground = createMeshComponent("mesh", "ground");
    ground.transform = { ...identitySerializedTransform(), scale: componentScale };
    const actor = createActor("ground", "Ground", { components: [ground] });
    actor.transform = { ...actor.transform, scale: actorScale };
    const sceneData: SerializedScene = { ...createDefaultScene(), actors: [actor] };
    sync.apply(sceneData);
    const geometry = collectNavBakeGeometry(sync, sceneData, "xz");
    expect(new Set(facings(geometry))).toEqual(new Set([1]));
    expect((await generateNavMesh(geometry)).byteLength).toBeGreaterThan(32);
    sync.dispose();
  });

  it.each([1, -1])("keeps a glTF Model's faces up under the loader's mirrored root, at an actor scale of %i", async (scale) => {
    const handle = createTestEngine();
    handles.push(handle);
    // The loader's shape: a `__root__` that mirrors, and right-handed triangles wound counter-clockwise.
    const root = new Mesh("model", handle.scene);
    root.scaling.x = scale;
    const gltfRoot = new Mesh("__root__", handle.scene);
    gltfRoot.parent = root;
    gltfRoot.scaling.z = -1;
    const floor = new Mesh("floor", handle.scene);
    floor.parent = gltfRoot;
    floor.sideOrientation = Material.ClockWiseSideOrientation;
    const data = new VertexData();
    data.positions = [-200, 0, -200, 200, 0, -200, 200, 0, 200, -200, 0, 200];
    data.indices = [0, 2, 1, 0, 3, 2];
    data.applyToMesh(floor);
    const sceneData: SerializedScene = {
      ...createDefaultScene(),
      actors: [createActor("model", "Model", { components: [createMeshComponent("mesh", "ground")] })],
    };
    const geometry = collectNavBakeGeometry({ meshForActor: () => root }, sceneData, "xz");
    expect(facings(geometry)).toEqual([1, 1]);
  });

  it("collects origin-root MeshComponent children instead of the pick sphere", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const sync = new EditorSceneSync(handle.scene);
    const offsetBox = createMeshComponent("box", "box");
    offsetBox.transform = {
      ...identitySerializedTransform(),
      position: [0, 100, 0],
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
    const geometry = collectNavBakeGeometry(sync, sceneData, "xz");
    let maxAbs = 0;
    for (let i = 0; i < geometry.positions.length; i += 3) {
      maxAbs = Math.max(
        maxAbs,
        Math.abs(geometry.positions[i]!),
        Math.abs(geometry.positions[i + 2]!),
      );
    }
    expect(maxAbs).toBeGreaterThan(200);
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
            shape: { kind: "box2d", halfExtents: { x: 50, y: 50 } },
          },
        },
      ],
    });
    const far = createActor("far", "Far", {
      transform: {
        position: [4000, 0, 0],
        rotation: [0, 0, 0, 1],
        scale: [1, 1, 1],
      },
      components: [
        {
          id: "col-far",
          classId: "ColliderComponent",
          properties: {
            shape: { kind: "box2d", halfExtents: { x: 50, y: 50 } },
          },
        },
      ],
    });
    const sceneData: SerializedScene = {
      ...createDefaultScene("2d"),
      actors: [near, far],
    };
    const bounds = {
      min: { x: -200, y: -200, z: -200 },
      max: { x: 200, y: 200, z: 200 },
    };
    const all = collectNavBakeGeometry({ meshForActor: () => null }, sceneData, "xy");
    const clipped = collectNavBakeGeometry(
      { meshForActor: () => null },
      sceneData,
      "xy",
      { bakeBounds: bounds },
    );
    expect(all.positions.length).toBeGreaterThan(clipped.positions.length);
    for (let i = 0; i < clipped.positions.length; i += 3) {
      expect(clipped.positions[i]).toBeGreaterThanOrEqual(-300);
      expect(clipped.positions[i]).toBeLessThanOrEqual(300);
    }
  });

  it("places 2D colliders by their actor's world transform", () => {
    const parent = createActor("parent", "Parent", {
      transform: { position: [500, 0, 0], rotation: [0, 0, Math.SQRT1_2, Math.SQRT1_2], scale: [1, 1, 1] },
    });
    const child = createActor("child", "Child", {
      parentId: "parent",
      transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [4, 1, 1] },
      components: [{
        id: "col",
        classId: "ColliderComponent",
        properties: { shape: { kind: "box2d", halfExtents: { x: 50, y: 50 } } },
      }],
    });
    const sceneData: SerializedScene = {
      ...createDefaultScene("2d"),
      actors: [parent, child],
    };
    // The actor origin (500, 0) is outside these bounds; its turned, scaled box reaches in.
    const geometry = collectNavBakeGeometry({ meshForActor: () => null }, sceneData, "xy", {
      bakeBounds: { min: { x: -400, y: -400, z: -400 }, max: { x: 475, y: 400, z: 400 } },
    });
    // Skip the floor quad (four vertices); the rest is the collider.
    const wall = geometry.positions.slice(12);
    expect(wall.length).toBeGreaterThan(0);
    const xs = wall.filter((_, index) => index % 3 === 0);
    const ys = wall.filter((_, index) => index % 3 === 2);
    expect([Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]).toEqual([
      expect.closeTo(450, 5), expect.closeTo(550, 5), expect.closeTo(-200, 5), expect.closeTo(200, 5),
    ]);
  });

  it("walls only Colliders that affect navigation: static ones by default, Always and never Never", () => {
    const wallCount = (components: SerializedComponent[]) => {
      const sceneData: SerializedScene = {
        ...createDefaultScene("2d"),
        actors: [createActor("thing", "Thing", { components })],
      };
      return collectNavBakeGeometry({ meshForActor: () => null }, sceneData, "xy").positions.length - 12;
    };
    const shape = (properties: Record<string, unknown> = {}): SerializedComponent =>
      ({ id: "col", classId: "ColliderComponent", properties: { shape: { kind: "box2d", halfExtents: { x: 50, y: 50 } }, ...properties } });
    const body = (motionType: string): SerializedComponent => ({ id: "rb", classId: "RigidBodyComponent", properties: { motionType } });
    expect(wallCount([body("static"), shape()])).toBeGreaterThan(0);
    // A Collider under a moved and scaled component walls where physics puts it.
    const pivot: SerializedComponent = { id: "pivot", classId: "SpriteComponent", properties: {},
      transform: { position: [1000, 0, 0], rotation: [0, 0, 0, 1], scale: [2, 1, 1] } };
    const nested = collectNavBakeGeometry({ meshForActor: () => null }, { ...createDefaultScene("2d"),
      actors: [createActor("thing", "Thing", { components: [pivot, { ...shape(), parentId: "pivot" }] })] }, "xy").positions.slice(12);
    const nestedXs = nested.filter((_, index) => index % 3 === 0);
    expect([Math.min(...nestedXs), Math.max(...nestedXs)]).toEqual([expect.closeTo(900, 5), expect.closeTo(1100, 5)]);
    // A placed character: a dynamic body, or Movement, carves nothing.
    expect(wallCount([body("dynamic"), shape()])).toBe(0);
    expect(wallCount([{ id: "move", classId: "MovementComponent", properties: {} }, shape()])).toBe(0);
    // A Nav Agent moves its actor too; a bodiless Collider without one stays put and walls.
    expect(wallCount([{ id: "agent", classId: "NavAgentComponent", properties: {} }, shape()])).toBe(0);
    expect(wallCount([{ id: "agent", classId: "NavAgentComponent", properties: {} }, shape({ affectsNavigation: "always" })])).toBeGreaterThan(0);
    expect(wallCount([shape()])).toBeGreaterThan(0);
    expect(wallCount([body("static"), shape({ isTrigger: true })])).toBe(0);
    expect(wallCount([body("static"), shape({ blocks: "light" })])).toBe(0);
    expect(wallCount([body("static"), shape({ affectsNavigation: "never" })])).toBe(0);
    expect(wallCount([body("dynamic"), shape({ affectsNavigation: "always" })])).toBeGreaterThan(0);
  });

  it("bakes an actor's own Meshes once, never those of an actor parented to it, which decide for themselves", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const sync = new EditorSceneSync(handle.scene);
    const box = (id: string, parentId: string | null, x: number, extra: SerializedComponent[] = [], affectsNavigation = "auto") => ({
      ...createActor(id, id, {
        transform: { ...identitySerializedTransform(), position: [x, 0, 0] },
        components: [{ ...createMeshComponent(`${id}-mesh`, "box"), properties: { ...createMeshComponent("mesh", "box").properties, affectsNavigation } }, ...extra],
      }),
      parentId,
    });
    const body: SerializedComponent = { id: "body", classId: "RigidBodyComponent", properties: { motionType: "dynamic" } };
    const count = (actors: SerializedScene["actors"]) => {
      const sceneData = { ...createDefaultScene(), actors };
      sync.apply(sceneData);
      return collectNavBakeGeometry(sync, sceneData, "xz").indices.length;
    };
    const one = count([box("platform", null, 0)]);
    expect(count([box("platform", null, 0), box("crate", "platform", 500, [body])])).toBe(one);
    expect(count([box("platform", null, 0), box("sign", "platform", 500, [], "never")])).toBe(one);
    expect(count([box("platform", null, 0), box("step", "platform", 500)])).toBe(2 * one);
    sync.dispose();
  });

  it("bakes a 3D Mesh only while it affects navigation: not on a moving actor under Auto, nor under Never", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const sync = new EditorSceneSync(handle.scene);
    const box = (id: string, properties: Record<string, unknown> = {}): SerializedComponent => {
      const mesh = createMeshComponent(id, "box");
      return { ...mesh, properties: { ...mesh.properties, ...properties } };
    };
    const body = (motionType: string): SerializedComponent => ({ id: "rb", classId: "RigidBodyComponent", properties: { motionType } });
    const at = (x: number) => ({ position: [x, 75, 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [1, 1, 1] as [number, number, number] });
    const scene = (actors: ReturnType<typeof createActor>[]): SerializedScene => ({ ...createDefaultScene(), actors });
    const crate = createActor("crate", "Crate", { transform: at(0), components: [box("crate-mesh")] });
    const bake = (actors: ReturnType<typeof createActor>[]) => {
      sync.apply(scene(actors));
      return collectNavBakeGeometry(sync, scene(actors), "xz").positions.length;
    };
    const one = bake([crate]);
    expect(one).toBeGreaterThan(0);
    for (const moving of [
      [body("dynamic"), box("m")],
      [body("kinematic"), box("m")],
      [{ id: "move", classId: "MovementComponent", properties: {} }, box("m")],
      [{ id: "agent", classId: "NavAgentComponent", properties: {} }, box("m")],
      [box("m", { affectsNavigation: "never" })],
    ]) {
      expect(bake([crate, createActor("other", "Other", { transform: at(400), components: moving })])).toBe(one);
    }
    expect(bake([crate, createActor("other", "Other", { transform: at(400), components: [body("dynamic"), box("m", { affectsNavigation: "always" })] })])).toBe(one * 2);
    // On one actor, a Never Mesh drops out and its Auto sibling still bakes.
    expect(bake([createActor("pair", "Pair", { transform: at(0), components: [
      box("kept"), { ...box("dropped", { affectsNavigation: "never" }), transform: { ...identitySerializedTransform(), position: [300, 0, 0] } },
    ] })])).toBe(one);
    sync.dispose();
  });

  describe("3D Colliders", () => {
    const shape = (kind: Record<string, unknown>, properties: Record<string, unknown> = {}, transform = identitySerializedTransform()): SerializedComponent =>
      ({ id: `col-${String(kind.kind)}`, classId: "ColliderComponent", properties: { shape: kind, ...properties }, transform });
    const body = (motionType: string): SerializedComponent => ({ id: "rb", classId: "RigidBodyComponent", properties: { motionType } });
    const at = (position: [number, number, number], scale: [number, number, number] = [1, 1, 1]) =>
      ({ position, rotation: [0, 0, 0, 1] as [number, number, number, number], scale });
    const collect = (components: SerializedComponent[], transform = at([0, 0, 0]), bakeBounds?: { min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number } }) =>
      collectNavBakeGeometry({ meshForActor: () => null }, { ...createDefaultScene(), actors: [createActor("thing", "Thing", { transform, components })] }, "xz", { bakeBounds });
    /** World AABB of the baked positions, rounded to 1e-6. */
    const extent = (positions: number[]) => {
      const min = [Infinity, Infinity, Infinity];
      const max = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < positions.length; i += 3) for (let axis = 0; axis < 3; axis++) {
        min[axis] = Math.min(min[axis]!, positions[i + axis]!);
        max[axis] = Math.max(max[axis]!, positions[i + axis]!);
      }
      const round = (value: number) => Math.round(value * 1e6) / 1e6 + 0;
      return { min: min.map(round), max: max.map(round) };
    };

    it("bake nothing under Auto or Never, static or not", () => {
      const box = { kind: "box", halfExtents: { x: 50, y: 50, z: 50 } };
      expect(collect([body("static"), shape(box)]).positions).toEqual([]);
      expect(collect([shape(box)]).positions).toEqual([]);
      expect(collect([body("static"), shape(box, { affectsNavigation: "never" })]).positions).toEqual([]);
      expect(collect([body("static"), shape(box, { affectsNavigation: "always", isTrigger: true })]).positions).toEqual([]);
    });

    it("bake an Always Collider's shape on a moving actor, placed by its component and actor transforms", () => {
      const box = shape({ kind: "box", halfExtents: { x: 100, y: 50, z: 50 } }, { affectsNavigation: "always" }, at([0, 50, 0]));
      expect(extent(collect([body("dynamic"), box], at([200, 100, 0], [2, 1, 1])).positions)).toEqual({ min: [0, 100, -50], max: [400, 200, 50] });
      // Under a moved and scaled component, that component's transform counts too.
      const pivot: SerializedComponent = { id: "pivot", classId: "MeshComponent", properties: { collisionMode: "none" }, transform: at([1000, 0, 0], [1, 3, 1]) };
      expect(extent(collect([pivot, { ...box, parentId: "pivot" }]).positions)).toEqual({ min: [900, 0, -50], max: [1100, 300, 50] });
      // A sphere and a capsule bake their upright bounding cylinders.
      const sphere = extent(collect([{ id: "move", classId: "MovementComponent", properties: {} },
        shape({ kind: "sphere", radius: 100 }, { affectsNavigation: "always" })]).positions);
      expect([sphere.min[1], sphere.max[1], sphere.max[0]]).toEqual([-100, 100, 100]);
      const capsule = extent(collect([shape({ kind: "capsule", radius: 50, halfHeight: 50 }, { affectsNavigation: "always" })]).positions);
      expect([capsule.min[1], capsule.max[1], capsule.max[0]]).toEqual([-100, 100, 50]);
      const cylinder = extent(collect([shape({ kind: "cylinder", radius: 50, height: 300 }, { affectsNavigation: "always" })]).positions);
      expect([cylinder.min[1], cylinder.max[1]]).toEqual([-150, 150]);
      // A convex hull bakes its bounding box; a triangle mesh its triangles.
      const convex = shape({ kind: "convex", points: [{ x: -100, y: 0, z: 0 }, { x: 100, y: 0, z: 0 }, { x: 0, y: 200, z: 0 }, { x: 0, y: 0, z: 300 }] }, { affectsNavigation: "always" });
      expect(extent(collect([convex]).positions)).toEqual({ min: [-100, 0, 0], max: [100, 200, 300] });
      const mesh = shape({ kind: "mesh", vertices: [{ x: 0, y: 0, z: 0 }, { x: 100, y: 0, z: 0 }, { x: 0, y: 0, z: 100 }], indices: [0, 1, 2] },
        { affectsNavigation: "always" });
      expect(collect([mesh]).indices).toEqual([0, 2, 1]);
    });

    it("drop an Always Collider outside the bake bounds", () => {
      const box = shape({ kind: "box", halfExtents: { x: 50, y: 50, z: 50 } }, { affectsNavigation: "always" });
      const bounds = { min: { x: -200, y: -200, z: -200 }, max: { x: 200, y: 200, z: 200 } };
      expect(collect([box], at([0, 0, 0]), bounds).positions.length).toBeGreaterThan(0);
      expect(collect([box], at([4000, 0, 0]), bounds).positions).toEqual([]);
    });

    it("leave a 3D bake of Meshes beside Auto and Never Colliders exactly as without the Colliders", () => {
      const handle = createTestEngine();
      handles.push(handle);
      const sync = new EditorSceneSync(handle.scene);
      const box = { kind: "box", halfExtents: { x: 75, y: 75, z: 75 } };
      const withColliders: SerializedScene = {
        ...createDefaultScene(),
        actors: [
          createActor("ground", "Ground", { components: [createMeshComponent("ground-mesh", "ground"), shape(box)] }),
          createActor("crate", "Crate", { transform: at([200, 75, 0]), components: [createMeshComponent("crate-mesh", "box"), body("static"), shape(box)] }),
          createActor("pillar", "Pillar", { transform: at([-200, 75, 0]), components: [createMeshComponent("pillar-mesh", "cylinder"), shape(box, { affectsNavigation: "never" })] }),
        ],
      };
      const withoutColliders: SerializedScene = {
        ...withColliders,
        actors: withColliders.actors.map((actor) => ({ ...actor, components: actor.components.filter((component) => component.classId === "MeshComponent") })),
      };
      sync.apply(withColliders);
      const baked = collectNavBakeGeometry(sync, withColliders, "xz");
      expect(baked.positions.length).toBeGreaterThan(0);
      expect(baked).toEqual(collectNavBakeGeometry(sync, withoutColliders, "xz"));
      sync.dispose();
    });
  });

  it("bakes a static Sprite Collision Collider's Sprite shapes, and nothing when the Sprite is not loaded", () => {
    const sceneData: SerializedScene = {
      ...createDefaultScene("2d"),
      actors: [
        createActor("hero", "Hero", {
          transform: { position: [1000, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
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
    // A 200 px image at one pixel per unit, centred: its right half blocks physics, its left half light only.
    const sprite = { ...createDefaultSpritePayload(), width: 200, height: 100, collision: [
      { kind: "box" as const, x: 0, y: 0, width: 0.5, height: 1, blocks: "light" as const },
      { kind: "box" as const, x: 0.5, y: 0, width: 0.5, height: 1, blocks: "physics" as const },
    ] };
    const withSprite = wallXs(collectNavBakeGeometry({ meshForActor: () => null }, sceneData, "xy", {
      spriteAssets: { spritePayloads: new Map([["hero", sprite]]), pixelsPerUnit: 1 },
    }));
    // Only the right half (x 1000..1100) is a wall; the Light Only left half is not.
    expect(withSprite[0]).toBe(1050);
    // Without the Sprite there are no shapes to bake, and the bake still runs.
    expect(wallXs(collectNavBakeGeometry({ meshForActor: () => null }, sceneData, "xy"))).toEqual([]);
  });

  it("extends the 2D floor under colliders far from every actor origin", () => {
    const sceneData: SerializedScene = {
      ...createDefaultScene("2d"),
      actors: [
        createActor("wall", "Wall", {
          components: [{
            id: "col",
            classId: "ColliderComponent",
            properties: { shape: { kind: "chain", points: [{ x: 0, y: 0 }, { x: 3000, y: 0 }] } },
          }],
        }),
      ],
    };
    const geometry = collectNavBakeGeometry({ meshForActor: () => null }, sceneData, "xy");
    // The floor quad comes first; it reaches past the wall's far end.
    const floorXs = [0, 3, 6, 9].map((index) => geometry.positions[index]!);
    expect(Math.max(...floorXs)).toBeGreaterThan(3000);
  });

  it("drops 2D tilemap chains whose XY misses bake bounds", () => {
    const sceneData: SerializedScene = {
      ...createDefaultScene("2d"),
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
      "xy",
      {
        bakeBounds: {
          min: { x: -200, y: -200, z: -200 },
          max: { x: 200, y: 200, z: 200 },
        },
        tilemapChains: [
          { points: [{ x: 0, y: 0 }, { x: 100, y: 0 }], loop: false },
          { points: [{ x: 4000, y: 0 }, { x: 4100, y: 0 }], loop: false },
        ],
      },
    );
    for (let i = 0; i < clipped.positions.length; i += 3) {
      expect(clipped.positions[i]).toBeGreaterThanOrEqual(-400);
      expect(clipped.positions[i]).toBeLessThanOrEqual(400);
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
        position: [0, 100, 0],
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
        position: [4000, 100, 0],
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
    const clipped = collectNavBakeGeometry(sync, sceneData, "xz", {
      bakeBounds: {
        min: { x: -400, y: -200, z: -400 },
        max: { x: 400, y: 400, z: 400 },
      },
    });
    expect(clipped.blockers).toHaveLength(1);
    expect(Math.max(...clipped.blockers[0]!)).toBeLessThanOrEqual(200);
    sync.dispose();
  });

  describe("the NavMesh's Plane", () => {
    const blockerAt = (id: string, position: [number, number, number]) => createActor(id, id, {
      transform: { position, rotation: [0, 0, 0, 1], scale: [2, 2, 2] },
      components: [{ id: `${id}-blocker`, classId: "NavMeshBlockerComponent", properties: { kind: "box", area: "unwalkable" } }],
    });
    /** A 15 m Ground Mesh, a wide 2D Collider above the origin and a NavMesh Blocker on it. */
    const actors = [
      createActor("ground", "Ground", {
        transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1.5, 1, 1.5] },
        components: [createMeshComponent("mesh", "ground")],
      }),
      createActor("shelf", "Shelf", {
        transform: { position: [0, 500, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
        components: [{ id: "col", classId: "ColliderComponent", properties: { shape: { kind: "box2d", halfExtents: { x: 300, y: 50 } } } }],
      }),
      blockerAt("block", [0, 0, 0]),
    ];
    const worlds = ["2d", "3d"] as const;

    it.each(["xz", "xy"] as const)("decides alone what bakes on %s, whatever the Viewport and Physics World", async (plane) => {
      const handle = createTestEngine();
      handles.push(handle);
      const sync = new EditorSceneSync(handle.scene);
      const bakes = worlds.flatMap((viewportMode) => worlds.map((physicsWorld) => {
        const scene = createDefaultScene(viewportMode);
        const sceneData: SerializedScene = { ...scene, viewportMode, settings: { ...scene.settings, physicsWorld }, actors };
        sync.apply(sceneData);
        return collectNavBakeGeometry(sync, sceneData, plane, { tilemapChains: [{ points: [{ x: -200, y: -400 }, { x: 200, y: -400 }], loop: false }] });
      }));
      for (const bake of bakes) expect(bake).toEqual(bakes[0]);

      const nav = createNavigationBackend();
      try {
        nav.importNavMesh(await generateNavMesh({ ...bakes[0]!, settings: { plane } }));
        expect(nav.plane).toBe(plane);
        // Recast's own axes: Z is the world's Z on Ground and its Y on the 2D plane. The Blocker is carved on both.
        const route = nav.findPath({ x: -400, y: 0, z: 0 }, { x: 400, y: 0, z: 0 });
        expect(route.some((point) => Math.abs(point.z) > 100)).toBe(true);
        // The Collider and the Tilemap wall only the 2D plane.
        const crosses = (z: number) => nav.findPath({ x: 0, y: 0, z: z - 200 }, { x: 0, y: 0, z: z + 200 }).length === 2;
        expect([crosses(500), crosses(-400)]).toEqual(plane === "xy" ? [false, false] : [true, true]);
      } finally {
        nav.dispose();
        sync.dispose();
      }
    });
  });
});
