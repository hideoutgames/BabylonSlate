import { afterEach, describe, expect, it } from "vitest";
import { ClassRegistry, World, type Actor, type ActorComponent } from "@haptic/object-model";
import type { PhysicsBackend } from "@haptic/physics";
import { HavokPhysicsBackend } from "@haptic/physics/havok-backend";
import { Rapier2DPhysicsBackend } from "@haptic/physics/rapier-backend";
import { PhysicsWorldSync } from "./physics-sync";

const gravity = { x: 0, y: 0, z: 0 };
const backends: Record<string, () => Promise<PhysicsBackend>> = {
  havok: () => HavokPhysicsBackend.create({ kind: "3d", gravity }),
  rapier2d: () => Rapier2DPhysicsBackend.create({ kind: "2d", gravity }),
};
const cleanups: Array<() => void> = [];
afterEach(() => { while (cleanups.length) cleanups.pop()!(); });

async function wall(name: string, options?: ConstructorParameters<typeof PhysicsWorldSync>[1]) {
  const registry = new ClassRegistry();
  registry.register({ id: "Actor", kind: "actor", parentClassId: null, variables: [], implementedInterfaces: [] });
  for (const id of ["RigidBodyComponent", "ColliderComponent", "MeshComponent", "SpringArmComponent"])
    registry.register({ id, kind: "component", parentClassId: null, variables: [], implementedInterfaces: [] });
  const world = new World({ seed: 1, dt: 1 / 60, classRegistry: registry });
  const backend = await backends[name]!();
  const sync = new PhysicsWorldSync(backend, options);
  cleanups.push(() => sync.dispose());
  const actor: Actor = world.createActor({ classId: "Actor", guid: "wall", variables: {} });
  const attach = (guid: string, classId: string, variables: Record<string, unknown> = {}, parentId: string | null = null): ActorComponent => {
    const component = world.createComponent({ classId, guid, variables, parentId });
    actor.attachComponent(component);
    return component;
  };
  attach("body", "RigidBodyComponent", { motionType: "static" });
  return {
    actor,
    attach,
    spawn: () => world.spawnActorNow(actor),
    /** The x at which a trace along +X at height `y` first meets the wall, or null. */
    faceAt: (y: number): number | null => {
      sync.step(1 / 60, world);
      const hit = backend.lineTrace({ x: -1000, y, z: 0 }, { x: 1000, y, z: 0 });
      return hit.hit ? Math.round(hit.location!.x) : null;
    },
  };
}

const box = (name: string) => name === "rapier2d"
  ? { shape: { kind: "box2d", halfExtents: { x: 50, y: 50 } } }
  : { shape: { kind: "box", halfExtents: { x: 50, y: 50, z: 50 } } };

describe.each(Object.keys(backends))("collision under a parent component in a %s world", (name) => {
  it("puts a Collider where its moved and scaled parents put it, and follows them", async () => {
    const { attach, spawn, faceAt } = await wall(name);
    const pivot = attach("pivot", "MeshComponent", { collisionMode: "none" });
    Object.assign(pivot.transform.position, { y: 200 });
    const mesh = attach("mesh", "MeshComponent", { collisionMode: "none" }, "pivot");
    Object.assign(mesh.transform.scale, { x: 3, y: 3, z: 3 });
    const collider = attach("collider", "ColliderComponent", box(name), "mesh");
    Object.assign(collider.transform.position, { x: 10 });
    spawn();
    // Three times the box around x 30, y 200: from -120 to 180 and from 50 to 350.
    expect(faceAt(200)).toBe(-120);
    expect(faceAt(340)).toBe(-120);
    expect(faceAt(0)).toBeNull();
    pivot.transform.position.y = -400;
    expect(faceAt(200)).toBeNull();
    expect(faceAt(-400)).toBe(-120);
    // A quarter turn about Z swings the 30 of offset from X to Y.
    Object.assign(pivot.transform.rotation, { z: Math.SQRT1_2, w: Math.SQRT1_2 });
    expect(faceAt(-400)).toBe(-150);
    expect(faceAt(-230)).toBe(-150);
    // Without its parent it is on the actor again.
    collider.parentId = null;
    expect(faceAt(0)).toBe(-40);
    collider.parentId = "mesh";
    mesh.transform.scale.x = 0;
    expect(faceAt(-400)).toBeNull();
  });

  it("gives a Collider that only its parents skew the nearest pose and one warning, and still rejects one that skews itself", async () => {
    const skewed: string[] = [];
    const { actor, attach, spawn, faceAt } = await wall(name, { onColliderSkewed: (owner, component) => skewed.push(`${owner.guid}:${component.guid}`) });
    actor.transform.scale.x = 2;
    const mesh = attach("mesh", "MeshComponent", { collisionMode: "none" });
    // An eighth of a turn about Z on an actor twice as wide makes the box a rhombus, which no collider is.
    const eighth = { z: Math.sin(Math.PI / 8), w: Math.cos(Math.PI / 8) };
    Object.assign(mesh.transform.rotation, eighth);
    const collider = attach("collider", "ColliderComponent", box(name), "mesh");
    spawn();
    // Both sides keep their length, 50 × √2.5, and the turn stays an eighth: a corner at 79.06 × √2.
    expect([faceAt(0), faceAt(20), faceAt(-60)]).toEqual([-112, -92, -52]);
    // Moved, it is baked again and reported no second time.
    mesh.transform.position.y = 10;
    expect(faceAt(10)).toBe(-112);
    expect(skewed).toEqual(["wall:collider"]);
    // Turned itself on such an actor it never ran, with or without a parent.
    Object.assign(mesh.transform.rotation, { z: 0, w: 1 });
    Object.assign(collider.transform.rotation, eighth);
    expect(() => faceAt(0)).toThrow("unsupported shear");
  });
});

it("puts a Mesh's own collision where its parent Mesh puts it", async () => {
  const { attach, spawn, faceAt } = await wall("havok");
  const table = attach("table", "MeshComponent", { collisionMode: "none" });
  Object.assign(table.transform.position, { y: 500 });
  Object.assign(table.transform.scale, { x: 2, y: 2, z: 2 });
  // The built-in box is 150 across.
  const lamp = attach("lamp", "MeshComponent", { meshKind: "box", assetGuid: null, collisionMode: "simple" }, "table");
  Object.assign(lamp.transform.position, { y: 100 });
  spawn();
  expect(faceAt(700)).toBe(-150);
  expect(faceAt(100)).toBeNull();
});

it("puts a Collider under a Spring Arm at the end of the arm", async () => {
  const { attach, spawn, faceAt } = await wall("havok");
  const arm = attach("arm", "SpringArmComponent", { armLength: 300 });
  // A quarter turn about Y points the arm, which extends along -Z, at -X.
  Object.assign(arm.transform.rotation, { y: Math.SQRT1_2, w: Math.SQRT1_2 });
  attach("collider", "ColliderComponent", box("havok"), "arm");
  spawn();
  expect(faceAt(0)).toBe(-350);
});
