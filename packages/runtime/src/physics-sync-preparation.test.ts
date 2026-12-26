import { afterEach, describe, expect, it, vi } from "vitest";
import * as assets from "@haptic/assets";
import * as physics from "@haptic/physics";
import { HavokPhysicsBackend } from "@haptic/physics/havok-backend";
import { identityTransform } from "@haptic/core";
import { ClassRegistry, World } from "@haptic/object-model";
import { PhysicsWorldSync } from "./physics-sync";
import { tableDrops } from "@haptic/test-kit";

afterEach(() => vi.restoreAllMocks());

function fixture(count: number, suppliedBackend?: physics.PhysicsBackend) {
  const world = new World({
    seed: 1,
    dt: 1 / 60,
    classRegistry: new ClassRegistry(),
  });
  const actors = Array.from({ length: count }, (_, index) => {
    const actor = world.createActor({
      classId: "Actor",
      guid: `actor-${index}`,
      transform: identityTransform(),
    });
    actor.transform.position.x = index * 4;
    actor.attachComponent(
      world.createComponent({
        classId: "RigidBodyComponent",
        guid: `body-${index}`,
        variables: {
          motionType: "dynamic",
          mass: 1,
          gravityScale: 0,
          linearDamping: 0,
          angularDamping: 0,
        },
      }),
    );
    actor.attachComponent(
      world.createComponent({
        classId: "MeshComponent",
        guid: `mesh-${index}`,
        variables: { assetGuid: "mesh", collisionMode: "complex" },
      }),
    );
    world.spawnActorNow(actor);
    return actor;
  });
  const backend =
    suppliedBackend ??
    physics.createSoftwarePhysicsBackend("3d", {
      x: 0,
      y: 0,
      z: 0,
    });
  const sync = new PhysicsWorldSync(backend);
  return { world, actors, backend, sync };
}

function triangles(count: number) {
  // Numeric collision fixture: disconnected nondegenerate triangles vary geometry
  // size without introducing a pathological native solver workload.
  const positions = new Float32Array(count * 9);
  const indices = new Uint16Array(count * 3);
  for (let i = 0; i < count; i++) {
    const z = i / count;
    positions.set([0, 0, z, 1, 0, z, 0, 1, z], i * 9);
    indices.set([i * 3, i * 3 + 1, i * 3 + 2], i * 3);
  }
  return { positions, indices };
}

function install(
  sync: PhysicsWorldSync,
  geometry: ReturnType<typeof triangles>,
) {
  sync.setModelContent({
    models: {
      mesh: {
        materialSlots: [],
        simpleColliders: [],
        autoLod: true,
        skeletonGuid: null,
        importScale: 1,
      },
    },
    complexMeshes: { mesh: geometry },
  });
}

describe("physics preparation work", () => {
  it("empties no Map or Set of the moved actors and read-back poses at each step", () => {
    const { world, actors, sync } = fixture(8);
    try {
      install(sync, triangles(1));
      sync.syncFromWorld(world);
      for (const actor of actors) sync.addImpulse(actor.guid, { x: 1, y: 0, z: 0 });
      sync.step(1 / 60, world);
      const steps = () => {
        for (let tick = 0; tick < 5; tick++) {
          actors[tick]!.transform.position.y += 1;
          sync.step(1 / 60, world);
        }
      };
      // What is left in the sync empties containers a step fills with a handful at most.
      const drops = { readback: tableDrops("physics-readback.ts", steps).clears, bodies: 0 };
      const before = actors.map((actor) => actor.transform.position.x);
      steps();
      actors.forEach((actor, index) => { expect(actor.transform.position.x).toBeGreaterThan(before[index]!); });
      expect(drops.readback).toBe(0);
      const dirty = sync as unknown as Record<string, { size: number } | Set<unknown> | Map<unknown, unknown>>;
      for (const name of ["placed", "dirtyStructure", "dirtyTransforms", "dirtyProperties", "destroyedActors", "walkedTransformRoots"])
        expect(dirty[name] instanceof Set || dirty[name] instanceof Map, name).toBe(false);
    } finally {
      sync.dispose();
    }
  });

  it.each([4, 2048])(
    "does no content-sized work for moving bodies with %i fixed triangles",
    (triangleCount) => {
      const { world, actors, backend, sync } = fixture(4);
      const geometry = triangles(triangleCount);
      const resolve = vi.spyOn(assets, "resolveMeshCollisions");
      const bake = vi.spyOn(physics, "bakeColliderLocal");
      const scaled = vi.spyOn(physics, "scaleColliderShape");
      const commit = vi.spyOn(backend, "applyColliderChanges");
      const serialize = vi.spyOn(JSON, "stringify");
      try {
        install(sync, geometry);
        sync.syncFromWorld(world);
        for (const actor of actors)
          sync.addImpulse(actor.guid, { x: 1, y: 0, z: 0 });
        resolve.mockClear();
        bake.mockClear();
        scaled.mockClear();
        commit.mockClear();
        serialize.mockClear();
        for (let tick = 0; tick < 20; tick++) sync.step(1 / 60, world);
        const geometrySerializations = serialize.mock.calls.filter(
          ([value]) => {
            const kind = (value as { shape?: { kind?: string } } | null)?.shape
              ?.kind;
            return kind === "mesh" || kind === "convex";
          },
        ).length;
        const counts = {
          triangleCount,
          resolves: resolve.mock.calls.length,
          bakes: bake.mock.calls.length,
          scaledShapes: scaled.mock.calls.length,
          geometrySerializations,
          commits: commit.mock.calls.length,
        };
        console.info("physics unchanged geometry operations", counts);
        expect(actors[0]!.transform.position.x).toBeGreaterThan(0);
        expect(counts).toEqual({
          triangleCount,
          resolves: 0,
          bakes: 0,
          scaledShapes: 0,
          geometrySerializations: 0,
          commits: 0,
        });
      } finally {
        sync.dispose();
      }
    },
  );

  it.each([128, 512, 2048])(
    "reads the ordered actor list once and each body pose into a pooled object for %i body readbacks",
    (bodyCount) => {
      const { world, actors, backend, sync } = fixture(bodyCount);
      const reads = vi.spyOn(world, "getActors");
      const bodyReads = vi.spyOn(backend, "readBodyTransform");
      const allocatedBodyReads = vi.spyOn(backend, "getBodyTransform");
      const ordered = world.getActors();
      const scans = vi.spyOn(ordered, "find");
      try {
        install(sync, triangles(1));
        sync.syncFromWorld(world);
        sync.addImpulse(actors.at(-1)!.guid, { x: 1, y: 0, z: 0 });
        reads.mockClear();
        bodyReads.mockClear();
        allocatedBodyReads.mockClear();
        scans.mockClear();
        sync.step(1 / 60, world);
        console.info("physics actor lookup operations", {
          bodyCount,
          actorListReads: reads.mock.calls.length,
          actorScans: scans.mock.calls.length,
          bodyReads: bodyReads.mock.calls.length,
        });
        expect(actors.at(-1)!.transform.position.x).toBeGreaterThan(
          (bodyCount - 1) * 4,
        );
        expect(reads).toHaveBeenCalledTimes(1);
        expect(scans).not.toHaveBeenCalled();
        expect(bodyReads).toHaveBeenCalledTimes(bodyCount);
        expect(allocatedBodyReads).not.toHaveBeenCalled();
        expect(world.getActors()).toEqual(actors);
      } finally {
        sync.dispose();
      }
    },
  );
});

it("keeps real Havok shapes/helpers stable while moving unchanged high-vertex collision content", async () => {
  const native = await HavokPhysicsBackend.create({
    kind: "3d",
    gravity: { x: 0, y: 0, z: 0 },
  });
  const { world, actors, sync } = fixture(1, native);
  actors[0]!.components
    .find((component) => component.classId === "RigidBodyComponent")!
    .setVariable("motionType", "static");
  const nativeShapeCount = () => native.havok.HP_GetStatistics()[1][1];
  try {
    install(sync, triangles(2048));
    for (let warm = 0; warm < 3; warm++) sync.step(1 / 60, world);
    const baseline = nativeShapeCount();
    const constructMesh = vi.spyOn(native.havok, "HP_Shape_CreateMesh");
    const constructContainer = vi.spyOn(native.havok, "HP_Shape_CreateContainer");
    const resolve = vi.spyOn(assets, "resolveMeshCollisions");
    const scale = vi.spyOn(physics, "scaleColliderShape");
    const step = native.step.bind(native);
    let frameStart = 0,
      afterSolver = 0;
    const preparationMs: number[] = [],
      solverMs: number[] = [],
      readbackMs: number[] = [];
    vi.spyOn(native, "step").mockImplementation((dt) => {
      const before = performance.now();
      preparationMs.push(before - frameStart);
      step(dt);
      afterSolver = performance.now();
      solverMs.push(afterSolver - before);
    });
    for (let tick = 0; tick < 30; tick++) {
      actors[0]!.transform.position.x = tick / 10;
      frameStart = performance.now();
      sync.step(1 / 60, world);
      readbackMs.push(performance.now() - afterSolver);
    }
    const distribution = (values: number[]) => {
      const sorted = [...values].sort((a, b) => a - b);
      return {
        p50: sorted[Math.floor(sorted.length / 2)],
        p95: sorted[Math.floor(sorted.length * 0.95)],
        max: sorted.at(-1),
      };
    };
    console.info("physics isolated stages (ms)", {
      preparation: distribution(preparationMs),
      solver: distribution(solverMs),
      readback: distribution(readbackMs),
      liveNativeShapes: nativeShapeCount(),
    });
    expect(constructMesh).not.toHaveBeenCalled();
    expect(constructContainer).not.toHaveBeenCalled();
    expect(resolve).not.toHaveBeenCalled();
    expect(scale).not.toHaveBeenCalled();
    expect(nativeShapeCount()).toBe(baseline);
  } finally {
    sync.dispose();
  }
});
