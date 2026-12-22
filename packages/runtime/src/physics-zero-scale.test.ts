import { describe, expect, it } from "vitest";
import { ClassRegistry, World, type Actor } from "@haptic/object-model";
import { createSoftwarePhysicsBackend, type PhysicsBackend } from "@haptic/physics";
import { HavokPhysicsBackend } from "@haptic/physics/havok-backend";
import { Rapier2DPhysicsBackend } from "@haptic/physics/rapier-backend";
import { PhysicsWorldSync } from "./physics-sync";

const gravity = { x: 0, y: 0, z: 0 };
const backends: Record<string, () => PhysicsBackend | Promise<PhysicsBackend>> = {
  havok: () => HavokPhysicsBackend.create({ kind: "3d", gravity }),
  rapier2d: () => Rapier2DPhysicsBackend.create({ kind: "2d", gravity }),
  software: () => createSoftwarePhysicsBackend("3d", gravity),
};

function newWorld(): World {
  const registry = new ClassRegistry();
  registry.register({ id: "Actor", kind: "actor", parentClassId: null, variables: [], implementedInterfaces: [] });
  for (const id of ["RigidBodyComponent", "ColliderComponent"])
    registry.register({ id, kind: "component", parentClassId: null, variables: [], implementedInterfaces: [] });
  let next = 0;
  return new World({ seed: 1, dt: 1 / 60, classRegistry: registry, guidFactory: () => `g-${++next}` });
}

function spawn(world: World, guid: string, planar: boolean, options: { x?: number; parentId?: string; motionType?: string } = {}): Actor {
  const actor = world.createActor({
    classId: "Actor", guid, variables: options.parentId ? { parentId: options.parentId } : {},
    transform: { position: { x: options.x ?? 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } },
  });
  if (options.motionType) {
    actor.attachComponent(world.createComponent({ classId: "RigidBodyComponent", variables: { motionType: options.motionType, mass: 1 } }));
    actor.attachComponent(world.createComponent({
      classId: "ColliderComponent",
      variables: { shape: planar ? { kind: "box2d", halfExtents: { x: 50, y: 50 } } : { kind: "box", halfExtents: { x: 50, y: 50, z: 50 } } },
    }));
  }
  return world.spawnActorNow(actor);
}

describe.each(Object.keys(backends))("a scale of 0 in a %s world", (name) => {
  const planar = name === "rapier2d";

  it.each([
    ["on every axis", { x: 0, y: 0, z: 0 }],
    ["on one axis", { x: 0, y: 1, z: 1 }],
  ])("%s takes the actor out of collision until it grows again", async (_axes, flat) => {
    const backend = await backends[name]!();
    const sync = new PhysicsWorldSync(backend);
    const world = newWorld();
    try {
      const actor = spawn(world, "crate", planar, { motionType: "dynamic" });
      const hit = () => backend.lineTrace({ x: -1000, y: 0, z: 0 }, { x: 1000, y: 0, z: 0 }).hit;
      sync.step(1 / 60, world);
      expect(hit()).toBe(true);
      Object.assign(actor.transform.scale, flat);
      for (let tick = 0; tick < 3; tick++) sync.step(1 / 60, world);
      expect(hit()).toBe(false);
      Object.assign(actor.transform.scale, { x: 1, y: 1, z: 1 });
      sync.step(1 / 60, world);
      expect(hit()).toBe(true);
    } finally { sync.dispose(); }
  });

  it("on a parent, a child or the collider itself goes on simulating every other actor", async () => {
    const backend = await backends[name]!();
    const sync = new PhysicsWorldSync(backend);
    const world = newWorld();
    try {
      const parent = spawn(world, "parent", planar);
      const child = spawn(world, "child", planar, { parentId: "parent", x: 300, motionType: "static" });
      const leaf = spawn(world, "leaf", planar, { parentId: "child", x: 300 });
      const other = spawn(world, "other", planar, { x: -500, motionType: "dynamic" });
      sync.step(1 / 60, world);
      const collider = child.components.find((component) => component.classId === "ColliderComponent")!;
      for (const target of [parent.transform, leaf.transform, child.transform, collider.transform]) {
        Object.assign(target.scale, { x: 0, y: 0, z: 0 });
        expect(() => { sync.step(1 / 60, world); sync.step(1 / 60, world); }).not.toThrow();
        Object.assign(target.scale, { x: 1, y: 1, z: 1 });
        expect(() => sync.step(1 / 60, world)).not.toThrow();
      }
      expect(Number.isFinite(other.transform.position.x)).toBe(true);
      expect(backend.getBodyTransform("body:child")!.position.x).toBeCloseTo(300, 3);
    } finally { sync.dispose(); }
  });
});
