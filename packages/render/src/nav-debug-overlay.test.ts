import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  initNavigation,
  navMeshDebugPrimitives,
  staticBlockerBakeParts,
  withNavigation,
} from "@haptic/navigation";
import { generateNavMesh } from "@haptic/navigation/bake";

vi.mock("@haptic/navigation", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@haptic/navigation")>();
  return { ...actual, navMeshDebugPrimitives: vi.fn(actual.navMeshDebugPrimitives) };
});
import { createTestEngine } from "./test-support/test-engine";
import {
  NAVMESH_DEBUG_Y_OFFSET,
  NavMeshDebugOverlay,
  navDebugBlockersFromActors,
} from "./nav-debug-overlay";
import { createActor } from "@haptic/core";
import { isUnlitMaterial } from "./unlit-material";

function groundPrism(): { positions: number[]; indices: number[] } {
  const half = 1000;
  return {
    positions: [
      -half, 0, -half,
      half, 0, -half,
      half, 0, half,
      -half, 0, half,
    ],
    indices: [0, 3, 2, 0, 2, 1],
  };
}

describe("NavMeshDebugOverlay", () => {
  const handles: Array<{ engine: { dispose: () => void }; scene: { dispose: () => void } }> =
    [];

  afterEach(() => {
    while (handles.length > 0) {
      const handle = handles.pop();
      handle?.scene.dispose();
      handle?.engine.dispose();
    }
  });

  it("creates a debug mesh from baked bytes and disposes it", async () => {
    await initNavigation();
    const bytes = await generateNavMesh(groundPrism());
    const handle = createTestEngine();
    handles.push(handle);
    const overlay = new NavMeshDebugOverlay(handle.scene);
    await overlay.sync(bytes);
    expect(overlay.mesh).not.toBeNull();
    expect(overlay.mesh!.isPickable).toBe(false);
    expect(overlay.mesh!.receiveShadows).toBe(false);
    expect(overlay.mesh!.renderingGroupId).toBe(1);
    const positions = overlay.mesh!.getVerticesData(VertexBuffer.PositionKind);
    // The overlay let go of the Recast module once it had drawn: decode again as it does.
    const primitives = await withNavigation(() => navMeshDebugPrimitives(bytes));
    const rawY = primitives.find((primitive) => primitive.type === "tris")
      ?.vertices[0]?.[1] ?? 0;
    expect(positions?.[1]).toBeCloseTo(rawY + NAVMESH_DEBUG_Y_OFFSET, 5);
    expect(overlay.mesh!.edgesWidth).toBeGreaterThan(0);
    // The Scene's unlit Material outlives the overlay.
    expect(isUnlitMaterial(overlay.mesh!.material)).toBe(true);
    const meshes = handle.scene.meshes.length;
    overlay.clear();
    expect(overlay.mesh).toBeNull();
    expect(handle.scene.meshes.length).toBeLessThan(meshes);
    overlay.dispose();
  });

  it("draws a navmesh on the plane it was baked on", async () => {
    const bytes = await generateNavMesh({ ...groundPrism(), settings: { plane: "xy" } });
    const handle = createTestEngine();
    handles.push(handle);
    const overlay = new NavMeshDebugOverlay(handle.scene);
    await overlay.sync(bytes);
    const positions = overlay.mesh!.getVerticesData(VertexBuffer.PositionKind)!;
    const xs: number[] = [];
    const ys: number[] = [];
    for (let index = 0; index < positions.length; index += 3) {
      xs.push(positions[index]!);
      ys.push(positions[index + 1]!);
      expect(positions[index + 2]).toBeCloseTo(-4);
    }
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(1000);
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(1000);
    overlay.dispose();
  });

  it("does not resurrect an overlay disabled while navigation initializes", async () => {
    const bytes = await generateNavMesh(groundPrism());
    const handle = createTestEngine();
    handles.push(handle);
    const overlay = new NavMeshDebugOverlay(handle.scene);
    const pending = overlay.sync(bytes);
    overlay.clear();
    await pending;
    expect(overlay.mesh).toBeNull();
    expect(handle.scene.getMeshByName("navmeshDebug")).toBeNull();
    expect(handle.scene.materials.some((material) => material.name === "navmeshDebugMat")).toBe(false);
  });

  it("keeps what it draws until the next navmesh takes its place", async () => {
    const small = await generateNavMesh(groundPrism());
    const large = await generateNavMesh({ positions: groundPrism().positions.map((value) => value * 2), indices: groundPrism().indices });
    const handle = createTestEngine();
    handles.push(handle);
    const overlay = new NavMeshDebugOverlay(handle.scene);
    await overlay.sync(small);
    const first = overlay.mesh!, pending = overlay.sync(large);
    expect([overlay.mesh, first.isDisposed()]).toEqual([first, false]);
    await pending;
    expect(first.isDisposed()).toBe(true);
    expect(overlay.mesh).not.toBe(first);
    expect(isUnlitMaterial(overlay.mesh!.material)).toBe(true);
    expect(handle.scene.materials).toContain(overlay.mesh!.material);
    expect(handle.scene.meshes.filter((mesh) => mesh.name === "navmeshDebug")).toEqual([overlay.mesh]);
    await overlay.sync(null);
    expect(handle.scene.getMeshByName("navmeshDebug")).toBeNull();
  });

  it("draws no navmesh fill when the bake has no walkable triangles", async () => {
    const bytes = await generateNavMesh(groundPrism());
    const handle = createTestEngine();
    handles.push(handle);
    const overlay = new NavMeshDebugOverlay(handle.scene);
    vi.mocked(navMeshDebugPrimitives).mockReturnValueOnce([]);
    await overlay.sync(bytes);
    expect(overlay.mesh).toBeNull();
    expect(handle.scene.getMeshByName("navmeshDebug")).toBeNull();
    expect(handle.scene.materials.some((material) => material.name === "navmeshDebugMat")).toBe(false);
  });

  it("draws NavMesh Blocker volumes when the overlay is on", async () => {
    const handle = createTestEngine();
    handles.push(handle);
    const overlay = new NavMeshDebugOverlay(handle.scene);
    const world = Matrix.Compose(new Vector3(2, 3, 4), Quaternion.Identity(), new Vector3(100, 0, 200));
    await overlay.sync(null, [{ id: "door", kind: "box", world: world.asArray() }]);
    expect(overlay.mesh).toBeNull();
    expect(overlay.blockerMeshes).toHaveLength(1);
    expect(overlay.blockerMeshes[0]!.renderingGroupId).toBe(1);
    const box = worldBox(overlay.blockerMeshes[0]!);
    expectClose(box.min, [0, -150, 0]);
    expectClose(box.max, [200, 150, 400]);
    overlay.clear();
    expect(overlay.blockerMeshes).toHaveLength(0);
  });

  it("keeps the drawn overlay, and the scene's meshes and materials, when synced again with the same request", async () => {
    const bytes = await generateNavMesh(groundPrism());
    const handle = createTestEngine();
    handles.push(handle);
    const overlay = new NavMeshDebugOverlay(handle.scene);
    const door = (x: number) => ({ id: "door", kind: "box" as const, world: Matrix.Translation(x, 0, 0).asArray() });
    await overlay.sync(bytes, [door(100)]);
    const fill = overlay.mesh!;
    const blocker = overlay.blockerMeshes[0]!;
    const added = vi.fn();
    const removed = vi.fn();
    handle.scene.onNewMeshAddedObservable.add(added);
    handle.scene.onMeshRemovedObservable.add(removed);
    // A scene edit hands over equal blockers in a fresh array.
    await overlay.sync(bytes, [door(100)]);
    expect(overlay.mesh).toBe(fill);
    expect(overlay.blockerMeshes[0]).toBe(blocker);
    expect(fill.isDisposed()).toBe(false);
    expect(blocker.isDisposed()).toBe(false);
    expect(added).not.toHaveBeenCalled();
    expect(removed).not.toHaveBeenCalled();

    // Reading the stored chunk again after a save hands over equal bytes in a new array.
    await overlay.sync(new Uint8Array(bytes), [door(100)]);
    expect(overlay.mesh).toBe(fill);
    expect(overlay.blockerMeshes[0]).toBe(blocker);
    expect(removed).not.toHaveBeenCalled();

    // A moved blocker, another bake, or a mesh the scene dropped, is a new request.
    await overlay.sync(bytes, [door(500)]);
    expect(blocker.isDisposed()).toBe(true);
    expect(overlay.blockerMeshes[0]).not.toBe(blocker);
    const moved = overlay.blockerMeshes[0]!;
    expect(worldBox(moved).min[0]).toBeCloseTo(450, 5);
    const other = await generateNavMesh({ positions: [-500, 0, -500, 500, 0, -500, 500, 0, 500, -500, 0, 500], indices: [0, 3, 2, 0, 2, 1] });
    await overlay.sync(other, [door(500)]);
    expect(moved.isDisposed()).toBe(true);
    const rebuilt = overlay.blockerMeshes[0]!;
    rebuilt.dispose();
    await overlay.sync(other, [door(500)]);
    expect(overlay.blockerMeshes[0]!.isDisposed()).toBe(false);
    expect(overlay.blockerMeshes[0]).not.toBe(rebuilt);
    overlay.dispose();
  });
});

describe("navmesh overlay helpers", () => {
  it("places NavMesh Blockers where the bake carves them, through their parents", async () => {
    const blocker = (kind: string) => [
      { id: "vol", classId: "NavMeshBlockerComponent", properties: { kind } },
    ];
    const actors = [
      createActor("empty", "Empty"),
      createActor("pillar", "Pillar", { components: blocker("cylinder") }),
      createActor("rig", "Rig", {
        transform: {
          position: [1000, 0, 0],
          rotation: [0, Math.SQRT1_2, 0, Math.SQRT1_2],
          scale: [1, 2, 1],
        },
      }),
      createActor("door", "Door", {
        parentId: "rig",
        transform: {
          position: [100, 50, 0],
          rotation: [0, 0, 0, 1],
          scale: [2, 1, 4],
        },
        components: blocker("box"),
      }),
    ];
    const poses = navDebugBlockersFromActors(actors);
    expect(poses.map(({ id, kind }) => [id, kind])).toEqual([
      ["pillar", "cylinder"],
      ["door", "box"],
    ]);
    // Play leaves the Dynamic ones to the game, which knows where they are.
    const dynamic = { ...actors[0]!, id: "lift", components: [{ id: "lift-blocker", classId: "NavMeshBlockerComponent", properties: { dynamic: true } }] };
    expect(navDebugBlockersFromActors([...actors, dynamic]).map(({ id }) => id)).toEqual(["pillar", "door", "lift"]);
    expect(navDebugBlockersFromActors([...actors, dynamic], "static").map(({ id }) => id)).toEqual(["pillar", "door"]);
    const { engine, scene } = createTestEngine();
    const overlay = new NavMeshDebugOverlay(scene);
    await overlay.sync(null, poses.filter((pose) => pose.id === "door"));
    const drawn = worldBox(overlay.blockerMeshes[0]!);
    const carved = staticBlockerBakeParts(actors, "xz").map(boundsOf)[1]!;
    expectClose(drawn.min, carved.min);
    expectClose(drawn.max, carved.max);
    // The rig at x = 10 m turns the door a quarter turn and doubles its height.
    expectClose(drawn.min, [800, 0, -200]);
    expectClose(drawn.max, [1200, 200, 0]);
    overlay.dispose();
    scene.dispose();
    engine.dispose();
  });
});

function expectClose(actual: readonly number[], expected: readonly number[]): void {
  expect(actual).toHaveLength(expected.length);
  expected.forEach((value, index) => expect(actual[index]).toBeCloseTo(value, 5));
}

function boundsOf(part: { positions: ArrayLike<number> }): { min: number[]; max: number[] } {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let index = 0; index < part.positions.length; index += 1) {
    const axis = index % 3;
    min[axis] = Math.min(min[axis]!, part.positions[index]!);
    max[axis] = Math.max(max[axis]!, part.positions[index]!);
  }
  return { min, max };
}

function worldBox(mesh: Mesh): { min: number[]; max: number[] } {
  mesh.computeWorldMatrix(true);
  const { minimumWorld, maximumWorld } = mesh.getBoundingInfo().boundingBox;
  return { min: minimumWorld.asArray(), max: maximumWorld.asArray() };
}
