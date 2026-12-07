import { afterEach, describe, expect, it, vi } from "vitest";
import { identityTransform } from "@haptic/core";
import { ClassRegistry, World, type Actor } from "@haptic/object-model";
import { createPhysicsBackend, createSoftwarePhysicsBackend } from "@haptic/physics";
import { PhysicsWorldSync } from "./physics-sync";

import { UNITS_PER_METRE as M_UNITS } from "@haptic/core";
/** Worlds measure in centimetres; lengths below are written in metres and scaled. */
const M = M_UNITS;

afterEach(() => vi.restoreAllMocks());

function fixture() {
  const world = new World({ seed: 1, dt: 1 / 60, classRegistry: new ClassRegistry() });
  const actor = world.createActor({ classId: "Actor", guid: "compound", transform: identityTransform() });
  actor.attachComponent(world.createComponent({
    classId: "RigidBodyComponent", guid: "body-component",
    variables: { motionType: "dynamic", mass: 1, gravityScale: 0, linearDamping: 0, angularDamping: 0 },
  }));
  world.spawnActorNow(actor);
  const backend = createSoftwarePhysicsBackend("3d", { x: 0, y: 0, z: 0 });
  const sync = new PhysicsWorldSync(backend);
  return { world, actor, backend, sync };
}

function collider(world: World, actor: Actor, guid: string, x: number) {
  const component = world.createComponent({
    classId: "ColliderComponent", guid,
    transform: { ...identityTransform(), position: { x: x * M, y: 0, z: 0 } },
    variables: { shape: { kind: "box", halfExtents: { x: 0.5 * M, y: 0.5 * M, z: 0.5 * M } } },
  });
  actor.attachComponent(component);
  return component;
}

describe("atomic runtime collider publication", () => {
  it("preserves rotated model-local scale and rejects shear before replacing a usable collider", () => {
    const { world, actor, backend, sync } = fixture();
    actor.attachComponent(world.createComponent({
      classId: "MeshComponent", guid: "scaled-model",
      transform: { ...identityTransform(), position: { x: 3 * M, y: 0, z: 0 }, scale: { x: 2, y: 1, z: 1 } },
      variables: { assetGuid: "model", collisionMode: "simple" },
    }));
    const install = (angle: number) => sync.setModelContent({ models: {
      model: { materialSlots: [], skeletonGuid: null, importScale: 1, simpleColliders: [{
        id: "box", name: "box", kind: "box", position: [M, 0, 0], rotation: [0, 0, Math.sin(angle / 2), Math.cos(angle / 2)], scale: [1, 1, 1],
        halfExtents: { x: M, y: 2 * M, z: 0.5 * M },
      }], autoLod: true },
    } });
    try {
      install(Math.PI / 2);
      sync.syncFromWorld(world);
      expect(backend.lineTrace({ x: 8 * M, y: 3 * M, z: 0 }, { x: 8 * M, y: -3 * M, z: 0 }).hit).toBe(true);
      expect(backend.lineTrace({ x: 10 * M, y: 3 * M, z: 0 }, { x: 10 * M, y: -3 * M, z: 0 }).hit).toBe(false);
      install(Math.PI / 4);
      expect(() => sync.syncFromWorld(world)).toThrow("shear");
      expect(backend.lineTrace({ x: 8 * M, y: 3 * M, z: 0 }, { x: 8 * M, y: -3 * M, z: 0 }).hit).toBe(true);
    } finally { sync.dispose(); }
  });
  it("coalesces ordinary and mesh edits, retries a failed batch, and removes only current membership", () => {
    const { world, actor, backend, sync } = fixture();
    const first = collider(world, actor, "first", -4);
    const middle = collider(world, actor, "middle", 0);
    const mesh = world.createComponent({
      classId: "MeshComponent", guid: "mesh",
      transform: { ...identityTransform(), position: { x: 4 * M, y: 0, z: 0 } },
      variables: { meshKind: "box", collisionMode: "simple" },
    });
    actor.attachComponent(mesh);
    const commit = vi.spyOn(backend, "applyColliderChanges");
    try {
      sync.syncFromWorld(world);
      expect(commit).toHaveBeenCalledTimes(1);
      expect(commit.mock.calls[0]![1].upsert).toHaveLength(3);
      expect(backend.listDebugColliders()).toHaveLength(3);
      commit.mockClear();
      sync.syncFromWorld(world);
      expect(commit).not.toHaveBeenCalled();

      first.transform.position.x = -8 * M;
      middle.destroyed = true;
      mesh.transform.position.x = 8 * M;
      commit.mockImplementationOnce(() => { throw new Error("injected attachment failure"); });
      expect(() => sync.syncFromWorld(world)).toThrow("injected attachment failure");
      expect(backend.sphereOverlap({ x: -4 * M, y: 0, z: 0 }, 0.1 * M).actorIds).toEqual([actor.guid]);
      expect(backend.sphereOverlap({ x: 0, y: 0, z: 0 }, 0.1 * M).actorIds).toEqual([actor.guid]);
      expect(backend.sphereOverlap({ x: 4 * M, y: 0, z: 0 }, 0.1 * M).actorIds).toEqual([actor.guid]);
      expect(backend.sphereOverlap({ x: 8 * M, y: 0, z: 0 }, 0.1 * M).actorIds).toEqual([]);

      commit.mockClear();
      sync.syncFromWorld(world);
      expect(commit).toHaveBeenCalledTimes(1);
      expect(commit.mock.calls[0]![1].upsert).toHaveLength(2);
      expect(commit.mock.calls[0]![1].remove).toHaveLength(1);
      expect(backend.listDebugColliders()).toHaveLength(2);
      expect(backend.sphereOverlap({ x: 0, y: 0, z: 0 }, 0.1 * M).actorIds).toEqual([]);
      expect(backend.sphereOverlap({ x: -8 * M, y: 0, z: 0 }, 0.1 * M).actorIds).toEqual([actor.guid]);
      expect(backend.sphereOverlap({ x: 8 * M, y: 0, z: 0 }, 0.1 * M).actorIds).toEqual([actor.guid]);

      first.destroyed = true;
      mesh.setVariable("collisionMode", "none");
      sync.syncFromWorld(world);
      expect(backend.listDebugColliders()).toHaveLength(0);
      expect(backend.getBodyTransform("body:compound")).not.toBeNull();
      first.destroyed = false;
      sync.syncFromWorld(world);
      expect(backend.listDebugColliders()).toHaveLength(1);
      expect(backend.sphereOverlap({ x: -8 * M, y: 0, z: 0 }, 0.1 * M).actorIds).toEqual([actor.guid]);
    } finally { sync.dispose(); }
  });

  it("retires old source collider IDs when installing a changed model generation", () => {
    const { world, actor, backend, sync } = fixture();
    actor.attachComponent(world.createComponent({
      classId: "MeshComponent", guid: "model-component",
      variables: { assetGuid: "model", collisionMode: "simple" },
    }));
    const install = (id: string, x: number) => sync.setModelContent({ models: {
      model: { materialSlots: [], skeletonGuid: null, importScale: 1, simpleColliders: [{
        id, name: id, kind: "box", position: [x * M, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1],
        halfExtents: { x: 0.5 * M, y: 0.5 * M, z: 0.5 * M },
      }], autoLod: true },
    } });
    try {
      install("old", -3);
      sync.syncFromWorld(world);
      install("new", 3);
      sync.syncFromWorld(world);
      expect(backend.listDebugColliders()).toHaveLength(1);
      expect(backend.sphereOverlap({ x: -3 * M, y: 0, z: 0 }, 0.1 * M).actorIds).toEqual([]);
      expect(backend.sphereOverlap({ x: 3 * M, y: 0, z: 0 }, 0.1 * M).actorIds).toEqual([actor.guid]);
    } finally { sync.dispose(); }
  });

  it("disposes a provisional body after initial collider preparation fails and can retry", () => {
    const { world, actor, backend, sync } = fixture();
    collider(world, actor, "collider", 0);
    vi.spyOn(backend, "applyColliderChanges").mockImplementationOnce(() => { throw new Error("cannot prepare"); });
    try {
      expect(() => sync.syncFromWorld(world)).toThrow("cannot prepare");
      expect(backend.getBodyTransform("body:compound")).toBeNull();
      sync.syncFromWorld(world);
      expect(backend.listDebugColliders()).toHaveLength(1);
      expect(backend.sphereOverlap({ x: 0, y: 0, z: 0 }, 0.1 * M).actorIds).toEqual([actor.guid]);
    } finally { sync.dispose(); }
  });

  it("uses kinematic targets without teleporting solver writeback and makes explicit world-pose teleports immediate", () => {
    const { world, actor, backend, sync } = fixture();
    collider(world, actor, "collider", 0);
    const parent = world.createActor({ classId: "Actor", guid: "parent", transform: {
      ...identityTransform(), position: { x: 10 * M, y: 0, z: 0 },
    } });
    world.spawnActorNow(parent);
    actor.setVariable("parentId", parent.guid);
    const teleport = vi.spyOn(backend, "teleportBody");
    const target = vi.spyOn(backend, "setBodyTargetTransform");
    try {
      sync.syncFromWorld(world);
      sync.addImpulse(actor.guid, { x: 6 * M, y: 0, z: 0 });
      sync.step(1 / 60, world);
      expect(teleport).not.toHaveBeenCalled();
      expect(target).not.toHaveBeenCalled();
      actor.transform.position.x = 4 * M;
      parent.transform.position.x = 20 * M;
      sync.teleportActor(actor, world);
      expect(backend.lineTrace({ x: 24 * M, y: 2 * M, z: 0 }, { x: 24 * M, y: -2 * M, z: 0 }).actorId).toBe(actor.guid);
      sync.step(1 / 60, world);
      expect(actor.transform.position.x / M).toBeCloseTo(4.1);
      sync.teleportActor(actor, world, { velocity: "reset" });
      const stoppedX = actor.transform.position.x;
      sync.step(1 / 60, world);
      expect(actor.transform.position.x).toBeCloseTo(stoppedX);

      const rigid = actor.components.find((component) => component.classId === "RigidBodyComponent")!;
      rigid.setVariable("motionType", "kinematic");
      sync.applyComponent(rigid);
      teleport.mockClear();
      actor.transform.position.x = 6 * M;
      sync.step(1 / 60, world);
      expect(target).toHaveBeenCalledTimes(1);
      expect(teleport).not.toHaveBeenCalled();
      expect(actor.transform.position.x / M).toBeCloseTo(6);
    } finally { sync.dispose(); }
  });

  it("writes every kinematic target of a sync through one reused pose, which the backend copies", () => {
    const world = new World({ seed: 1, dt: 1 / 60, classRegistry: new ClassRegistry() });
    const platform = (guid: string) => {
      const actor = world.createActor({ classId: "Actor", guid, transform: identityTransform() });
      actor.attachComponent(world.createComponent({
        classId: "RigidBodyComponent", variables: { motionType: "kinematic", mass: 1, gravityScale: 0 },
      }));
      collider(world, actor, `${guid}-collider`, 0);
      world.spawnActorNow(actor);
      return actor;
    };
    const lift = platform("lift");
    const door = platform("door");
    const backend = createSoftwarePhysicsBackend("3d", { x: 0, y: 0, z: 0 });
    const sync = new PhysicsWorldSync(backend);
    const target = vi.spyOn(backend, "setBodyTargetTransform");
    try {
      sync.syncFromWorld(world);
      lift.transform.position.x = 2 * M;
      door.transform.position.z = -3 * M;
      target.mockClear();
      sync.syncFromWorld(world);
      expect(target.mock.calls.map(([bodyId]) => bodyId)).toEqual(["body:lift", "body:door"]);
      expect(target.mock.calls[1]![1]).toBe(target.mock.calls[0]![1]);
      expect(backend.getBodyTransform("body:lift")!.position).toEqual({ x: 2 * M, y: 0, z: 0 });
      expect(backend.getBodyTransform("body:door")!.position).toEqual({ x: 0, y: 0, z: -3 * M });
    } finally { sync.dispose(); }
  });

  it.each(["3d", "2d"] as const)("keeps a kinematic body at a pose written after its pre-step target (%s native)", async (kind) => {
    const world = new World({ seed: 1, dt: 1 / 60, classRegistry: new ClassRegistry() });
    const actor = world.createActor({ classId: "Actor", guid: "platform", transform: identityTransform() });
    actor.attachComponent(world.createComponent({
      classId: "RigidBodyComponent", variables: { motionType: "kinematic", mass: 1, gravityScale: 0 },
    }));
    actor.attachComponent(world.createComponent({
      classId: "ColliderComponent",
      variables: { shape: kind === "3d" ? { kind: "box", halfExtents: { x: 0.5 * M, y: 0.5 * M, z: 0.5 * M } }
        : { kind: "box2d", halfExtents: { x: 0.5 * M, y: 0.5 * M } } },
    }));
    world.spawnActorNow(actor);
    const sync = new PhysicsWorldSync(await createPhysicsBackend({
      kind, gravity: { x: 0, y: 0, z: 0 },
    }));
    try {
      sync.step(1 / 60, world);
      // The step hook runs after the pre-step pass captured the target at x = 0,
      // as a Movement transition event's script does.
      sync.step(1 / 60, world, undefined, undefined, () => {
        actor.transform.position.x = 5 * M;
        sync.teleportActor(actor, world);
      });
      expect(actor.transform.position.x / M).toBeCloseTo(5, 4);
      expect(sync.getBackend().getBodyTransform(`body:${actor.guid}`)!.position.x / M).toBeCloseTo(5, 4);
    } finally { sync.dispose(); }
  });

  it.each([
    { name: "recomposing the world", hookResult: true },
    { name: "moving only its own bodies", hookResult: false },
  ])("never writes a destroyed actor's body pose into a same-guid replacement spawned by the step hook ($name)", ({ hookResult }) => {
    const { world, actor, backend, sync } = fixture();
    collider(world, actor, "shape", 0);
    try {
      sync.step(1 / 60, world);
      backend.setBodyLinearVelocity(`body:${actor.guid}`, { x: 6 });
      let replacement: Actor | undefined;
      sync.step(1 / 60, world, undefined, undefined, () => {
        // A script destroys the actor and respawns its guid; both commit before the step's readback.
        world.destroyActorInstance(actor);
        world.flushPending();
        replacement = world.createActor({
          classId: "Actor", guid: actor.guid,
          transform: { ...identityTransform(), position: { x: 50 * M, y: 7 * M, z: 0 } },
        });
        world.spawnActorNow(replacement);
        return hookResult;
      });
      expect(world.findActor(actor.guid)).toBe(replacement);
      // The old body did move, and the replacement kept its own pose.
      expect(backend.getBodyTransform(`body:${actor.guid}`)!.position.x).toBeGreaterThan(0);
      expect(replacement!.transform.position).toEqual({ x: 50 * M, y: 7 * M, z: 0 });
      // The next pass retires the destroyed actor's body, since the replacement has no physics components.
      sync.step(1 / 60, world);
      expect(backend.getBodyTransform(`body:${actor.guid}`)).toBeNull();
      expect(replacement!.transform.position).toEqual({ x: 50 * M, y: 7 * M, z: 0 });
    } finally { sync.dispose(); }
  });
});
