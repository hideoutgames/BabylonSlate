import { expect, it, vi } from "vitest";
import { identityTransform } from "@haptic/core";
import { ClassRegistry, World } from "@haptic/object-model";
import { createPhysicsBackend, createSoftwarePhysicsBackend } from "@haptic/physics";
import { PhysicsWorldSync } from "./physics-sync";

import { UNITS_PER_METRE as M_UNITS } from "@haptic/core";
/** Worlds measure in centimetres; lengths below are written in metres and scaled. */
const M = M_UNITS;

function worldWithLandscape() {
  const world = new World({ seed: 1, dt: 1 / 60, classRegistry: new ClassRegistry() });
  const actor = world.createActor({ classId: "Actor", guid: "terrain", transform: identityTransform() });
  const component = world.createComponent({ classId: "LandscapeComponent", guid: "landscape",
    variables: { width: 4 * M, depth: 4 * M, subdivisions: 4, heights: new Float32Array(25) } });
  actor.attachComponent(component);
  world.spawnActorNow(actor);
  return { world, actor, component };
}

it("creates opt-in Havok terrain that follows sculpting and transforms, reuses geometry, and retires cleanly", async () => {
  const { world, actor, component } = worldWithLandscape();
  const backend = await createPhysicsBackend({ kind: "3d", gravity: { x: 0, y: 0, z: 0 } });
  const sync = new PhysicsWorldSync(backend);
  const publish = vi.spyOn(backend, "applyColliderChanges");
  const trace = (x = 14.25, z = 0.25) => backend.lineTrace({ x: x * M, y: 20 * M, z: z * M }, { x: x * M, y: -20 * M, z: z * M });
  const update = () => { sync.syncFromWorld(world); backend.step(1 / 60); };
  try {
    const parent = world.createActor({ classId: "Actor", guid: "parent", transform: {
      ...identityTransform(), position: { x: 10 * M, y: M, z: 0 }, scale: { x: 2, y: 2, z: 2 },
    } });
    world.spawnActorNow(parent);
    actor.setVariable("parentId", parent.guid);
    actor.transform.position.x = M;
    component.transform.position.x = M;
    const heights = new Float32Array(25); heights[12] = 2 * M;
    component.setVariable("heights", heights);
    update();
    expect(trace().hit).toBe(false);
    component.setVariable("collisionsEnabled", true);
    update();
    expect(trace().actorId).toBe("terrain");
    expect(trace().location!.y).toBeCloseTo(4 * M, 1);
    expect(trace(10.5, -3.5).location!.y).toBeCloseTo(1 * M, 1);

    publish.mockClear();
    component.setVariable("materialGuid", "different-material");
    component.setVariable("weights", new Uint8Array(100).fill(64));
    update();
    expect(trace().location!.y).toBeCloseTo(4 * M, 1);
    expect(publish).not.toHaveBeenCalled();

    component.setVariable("heights", heights.map((height) => height * 2));
    update();
    expect(trace().location!.y).toBeCloseTo(7 * M, 1);
    parent.transform.position.y += 2 * M;
    update();
    expect(trace().location!.y).toBeCloseTo(9 * M, 1);
    component.setVariable("collisionsEnabled", false);
    update();
    expect(trace().hit).toBe(false);
    component.setVariable("collisionsEnabled", true);
    update();
    expect(trace().location!.y).toBeCloseTo(9 * M, 1);
    component.destroyed = true;
    update();
    expect(trace().hit).toBe(false);
  } finally { publish.mockRestore(); sync.dispose(); }
});

it.each([false, true])("a falling Havok body lands only when Landscape Collisions is enabled (%s)", async (enabled) => {
  const { world, component } = worldWithLandscape();
  component.setVariable("collisionsEnabled", enabled);
  component.setVariable("heights", new Float32Array(25).fill(2 * M));
  const ball = world.createActor({ classId: "Actor", guid: "ball", transform: {
    ...identityTransform(), position: { x: 0.2 * M, y: 6 * M, z: 0.2 * M },
  } });
  ball.attachComponent(world.createComponent({ classId: "RigidBodyComponent", variables: { motionType: "dynamic", mass: 1 } }));
  ball.attachComponent(world.createComponent({ classId: "ColliderComponent", variables: { shape: { kind: "sphere", radius: 0.5 * M } } }));
  world.spawnActorNow(ball);
  const backend = await createPhysicsBackend({ kind: "3d", gravity: { x: 0, y: -9.81 * M, z: 0 } });
  const sync = new PhysicsWorldSync(backend);
  try {
    for (let i = 0; i < 180; i++) sync.step(1 / 60, world);
    if (enabled) expect(ball.transform.position.y).toBeCloseTo(2.5 * M, -1);
    else expect(ball.transform.position.y).toBeLessThan(-10 * M);
  } finally { sync.dispose(); }
});

it("overlaps a carried trigger and a crate that turns to overlap while they touch it, as its Collisions are switched in Play", async () => {
  const { world, component } = worldWithLandscape();
  const carry = (guid: string, x: number, variables: Record<string, unknown>) => {
    const actor = world.createActor({ classId: "Actor", guid, transform: { ...identityTransform(), position: { x, y: 40, z: 0 } } });
    const collider = world.createComponent({ classId: "ColliderComponent", variables: { shape: { kind: "box", halfExtents: { x: 50, y: 50, z: 50 } }, ...variables } });
    actor.attachComponent(world.createComponent({ classId: "RigidBodyComponent", variables: { motionType: "kinematic" } }));
    actor.attachComponent(collider);
    world.spawnActorNow(actor);
    return collider;
  };
  carry("sensor", -100, { isTrigger: true });
  const crate = carry("crate", 100, { collisionPreset: "custom", layer: 1, mask: 0xffffffff, overlapMask: 0 });
  const backend = await createPhysicsBackend({ kind: "3d", gravity: { x: 0, y: 0, z: 0 } });
  const sync = new PhysicsWorldSync(backend);
  const overlaps = () => Array.from({ length: 5 }, () => {
    sync.step(1 / 60, world);
    return backend.pollContacts().flatMap((event) => (event.kind === "hit" ? [] : [`${event.kind} ${event.actorAId}|${event.actorBId}`]));
  }).flat().sort();
  try {
    expect(overlaps()).toEqual([]);
    component.setVariable("collisionsEnabled", true);
    expect(overlaps()).toEqual(["overlapBegin sensor|terrain"]);
    crate.setVariable("mask", 0);
    crate.setVariable("overlapMask", 0xffffffff);
    expect(overlaps()).toEqual(["overlapBegin crate|terrain"]);
    component.setVariable("collisionsEnabled", false);
    expect(overlaps()).toEqual(["overlapEnd crate|terrain", "overlapEnd sensor|terrain"]);
    component.setVariable("collisionsEnabled", true);
    expect(overlaps()).toEqual(["overlapBegin crate|terrain", "overlapBegin sensor|terrain"]);
  } finally { sync.dispose(); }
});

it.each([{ kind: "2d" as const, enabled: true }, { kind: "3d" as const, enabled: false }])(
  "ignores nonparticipating Landscape transforms ($kind, enabled=$enabled)", ({ kind, enabled }) => {
  const { world, actor, component } = worldWithLandscape();
  component.setVariable("collisionsEnabled", enabled);
  // A visual-only sheared hierarchy must not invoke physics TRS validation.
  const parent = world.createActor({ classId: "Actor", guid: "parent", transform: {
    ...identityTransform(), scale: { x: 2, y: 1, z: 1 },
  } });
  world.spawnActorNow(parent);
  actor.setVariable("parentId", parent.guid);
  actor.transform.rotation = { x: 0, y: 0, z: Math.sin(Math.PI / 8), w: Math.cos(Math.PI / 8) };
  const backend = createSoftwarePhysicsBackend(kind);
  const sync = new PhysicsWorldSync(backend);
  try {
    sync.syncFromWorld(world);
    expect(backend.getBodyTransform("body:terrain")).toBeNull();
  } finally { sync.dispose(); }
});
