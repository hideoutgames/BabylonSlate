import { describe, expect, it, vi } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import { createActor, createDefaultSceneSettings, identityTransform, UNITS_PER_METRE, type SerializedActor, type SerializedComponent } from "@haptic/core";
import { ClassRegistry, World, type Actor } from "@haptic/object-model";
import { createSoftwarePhysicsBackend } from "@haptic/physics";
import { HavokPhysicsBackend } from "@haptic/physics/havok-backend";
import { PhysicsWorldSync } from "./physics-sync";
import { PhysicsConstraintSync } from "./physics-constraint-sync";
import { actorWorldTransforms } from "./actor-world-transform";
import { createInProcessRuntime } from "./driver";

function worldFixture() {
  return new World({ seed: 1, dt: 1 / 60, classRegistry: new ClassRegistry() });
}

function body(world: World, id: string, x: number, dynamic = false): Actor {
  const actor = world.createActor({ classId: "Actor", guid: id, transform: identityTransform() });
  actor.transform.position.x = x;
  actor.attachComponent(world.createComponent({ classId: "RigidBodyComponent", variables: {
    motionType: dynamic ? "dynamic" : "static", mass: dynamic ? 1 : 0,
    linearDamping: 0, angularDamping: 0, gravityScale: 1,
  } }));
  actor.attachComponent(world.createComponent({ classId: "ColliderComponent", variables: {
    shape: { kind: "sphere", radius: 0.1 },
  } }));
  world.spawnActorNow(actor);
  return actor;
}

function constrain(world: World, actor: Actor, target: string, variables: Record<string, unknown> = {}) {
  const component = world.createComponent({ classId: "PhysicsConstraintComponent", guid: "shared-joint", variables: {
    kind: "fixed", targetActorId: target, ...variables,
  } });
  actor.attachComponent(component);
  return component;
}

function advance(sync: PhysicsWorldSync, world: World, ticks = 60): void {
  for (let tick = 0; tick < ticks; tick++) sync.step(1 / 60, world);
}

describe("authored physics constraints", () => {
  it("keeps stable joints across steady ticks and responds to in-place anchor and frame edits", async () => {
    const world = worldFixture();
    const anchor = body(world, "anchor", 0);
    const joints = Array.from({ length: 128 }, (_, index) => {
      const actor = body(world, `bob-${index}`, 0, true);
      // This fixture isolates joint reconciliation, without overlapping bob contacts.
      actor.components.find((component) => component.classId === "ColliderComponent")!.setVariable("mask", 0);
      const anchorA = { x: 0, y: 0, z: 0 };
      const frameA = { x: 0, y: 0, z: 0, w: 1 };
      return { actor, anchorA, frameA, component: constrain(world, actor, anchor.guid, { anchorA, frameA }) };
    });
    const backend = await HavokPhysicsBackend.create({ kind: "3d", gravity: { x: 0, y: -9.81, z: 0 } });
    const sync = new PhysicsWorldSync(backend);
    const constraints = new PhysicsConstraintSync(backend);
    try {
      sync.syncFromWorld(world);
      const actors = world.getActors();
      const transforms = actorWorldTransforms(actors);
      const options = { world, findActor: (guid: string) => world.findActor(guid),
        worldScale: (actor: Actor) => transforms.get(actor.guid)!.scale,
        bodies: new Map(actors.map((actor) => [actor.guid, `body:${actor.guid}`])),
        bodyOwners: new Map(actors.map((actor) => [actor.guid, actor])), eligible: () => true, hasBodySource: () => true };
      for (let warm = 0; warm < 20; warm++) constraints.sync(options);
      const samples: number[] = [];
      for (let tick = 0; tick < 100; tick++) {
        const start = performance.now();
        constraints.sync(options);
        samples.push(performance.now() - start);
      }
      samples.sort((a, b) => a - b);
      console.info("128 constraint reconciliation (ms)", { p50: samples[50], p95: samples[95] });
      const create = vi.spyOn(backend, "createConstraint");
      try {
        constraints.sync(options);
        expect(create).not.toHaveBeenCalled();
        // Variable maps and nested objects can be edited without setter hooks.
        const first = joints[0]!;
        const authoredAnchor = first.component.variables.get("anchorA") as typeof first.anchorA;
        authoredAnchor.y = 2;
        const authoredFrame = first.component.variables.get("frameA") as typeof first.frameA;
        authoredFrame.z = Math.sin(Math.PI / 8);
        authoredFrame.w = Math.cos(Math.PI / 8);
        constraints.sync(options);
        backend.addImpulse(`body:${first.actor.guid}`, { x: 2, y: 0, z: 0 });
        for (let tick = 0; tick < 120; tick++) backend.step(1 / 60);
        const pose = backend.getBodyTransform(`body:${first.actor.guid}`)!;
        // Both edits must reach the solver: the anchor displaces the bob and
        // the frame rotates it, despite neither object identity changing.
        expect(pose.position.y).toBeLessThan(-1);
        expect(pose.position.x).toBeLessThan(-0.5);
        expect(Math.abs(pose.rotation.z)).toBeGreaterThan(0.1);
      } finally { create.mockRestore(); }
    } finally { constraints.dispose(); sync.dispose(); }
  });

  it("connects late targets and same-ID replacements without leaking joints across duplicate component IDs", async () => {
    const world = worldFixture();
    const first = body(world, "first", 0, true);
    const firstJoint = constrain(world, first, "first-anchor");
    const second = body(world, "second", 8, true);
    constrain(world, second, "second-anchor");
    body(world, "second-anchor", 8);
    const sync = new PhysicsWorldSync(await HavokPhysicsBackend.create({ kind: "3d", gravity: { x: 0, y: 0, z: 0 } }));
    try {
      sync.syncFromWorld(world);
      sync.addImpulse(first.guid, { x: 2 * UNITS_PER_METRE, y: 0, z: 0 });
      advance(sync, world, 30);
      expect(first.transform.position.x).toBeGreaterThan(0.5);
      const anchor = body(world, "first-anchor", 0);
      advance(sync, world);
      expect(first.transform.position.x).toBeCloseTo(0, 2);
      expect(second.transform.position.x).toBeCloseTo(8, 2);

      world.destroyActorInstance(anchor);
      world.tick();
      sync.syncFromWorld(world);
      sync.addImpulse(first.guid, { x: 2 * UNITS_PER_METRE, y: 0, z: 0 });
      advance(sync, world, 30);
      expect(first.transform.position.x).toBeGreaterThan(0.5);
      body(world, "first-anchor", 4);
      advance(sync, world);
      expect(first.transform.position.x).toBeCloseTo(4, 2);

      first.components.splice(first.components.indexOf(firstJoint), 1);
      // Removed membership is authoritative even if an old owner pointer remains.
      sync.syncFromWorld(world);
      sync.addImpulse(first.guid, { x: 2 * UNITS_PER_METRE, y: 0, z: 0 });
      advance(sync, world, 30);
      expect(first.transform.position.x).toBeGreaterThan(4.5);
      expect(second.transform.position.x).toBeCloseTo(8, 2);
    } finally { sync.dispose(); }
  });

  it("scales authored anchors and immediately releases disabled constraints", async () => {
    const world = worldFixture();
    const bob = body(world, "bob", 0, true);
    bob.transform.position.y = 2;
    bob.transform.scale.y = 2;
    const joint = constrain(world, bob, "anchor", { anchorA: { x: 0, y: 1, z: 0 } });
    const anchor = body(world, "anchor", 0);
    anchor.transform.position.y = 4;
    const sync = new PhysicsWorldSync(await HavokPhysicsBackend.create({ kind: "3d", gravity: { x: 0, y: -9.81, z: 0 } }));
    try {
      advance(sync, world);
      expect(bob.transform.position.y).toBeCloseTo(2, 2);
      joint.setVariable("enabled", false);
      sync.applyComponent(joint);
      advance(sync, world, 30);
      expect(bob.transform.position.y).toBeLessThan(1);
      joint.setVariable("enabled", true);
      sync.applyComponent(joint);
      advance(sync, world);
      expect(bob.transform.position.y).toBeCloseTo(2, 2);
    } finally { sync.dispose(); }
  });

  it("preserves a usable joint after an invalid edit and reports its authored owner", async () => {
    const world = worldFixture();
    const actor = body(world, "joint-owner", 0, true);
    actor.setVariable("name", "Joint");
    const component = constrain(world, actor, "anchor");
    body(world, "anchor", 0);
    const backend = await HavokPhysicsBackend.create({ kind: "3d", gravity: { x: 0, y: -9.81, z: 0 } });
    const sync = new PhysicsWorldSync(backend);
    try {
      sync.syncFromWorld(world);
      component.setVariable("kind", "hinge");
      component.setVariable("axisA", { x: 0, y: 0, z: 0 });
      expect(() => sync.applyComponent(component)).toThrow(/^Physics Constraint of actor "Joint": (?!.*(shared-joint|joint-owner))/);
      for (let tick = 0; tick < 60; tick++) backend.step(1 / 60);
      expect(backend.getBodyTransform("body:joint-owner")!.position.y).toBeCloseTo(0, 2);
      component.setVariable("axisA", { x: Number.NaN, y: 0, z: 0 });
      component.setVariable("enabled", false);
      expect(() => sync.applyComponent(component)).not.toThrow();
      for (let tick = 0; tick < 30; tick++) backend.step(1 / 60);
      expect(backend.getBodyTransform("body:joint-owner")!.position.y).toBeLessThan(-0.5);
      component.setVariable("kind", "fixed");
      component.setVariable("axisA", { x: 0, y: 1, z: 0 });
      component.setVariable("enabled", true);
      expect(() => sync.syncFromWorld(world)).not.toThrow();
    } finally { sync.dispose(); }
  });

  it("still releases other joints when an earlier constraint is invalid", async () => {
    const world = worldFixture();
    const bad = body(world, "bad", 0, true);
    const badJoint = constrain(world, bad, "anchor");
    const bob = body(world, "bob", 4, true);
    const bobJoint = constrain(world, bob, "anchor");
    body(world, "anchor", 2);
    const backend = await HavokPhysicsBackend.create({ kind: "3d", gravity: { x: 0, y: -9.81, z: 0 } });
    const sync = new PhysicsWorldSync(backend);
    try {
      sync.syncFromWorld(world);
      badJoint.setVariable("kind", "hinge");
      badJoint.setVariable("axisA", { x: 0, y: 0, z: 0 });
      bob.components.splice(bob.components.indexOf(bobJoint), 1);
      expect(() => sync.syncFromWorld(world)).toThrow(/^Physics Constraint of actor "Actor": /);
      for (let tick = 0; tick < 30; tick++) backend.step(1 / 60);
      // The invalid edit keeps its usable joint; the removed one is released.
      expect(backend.getBodyTransform("body:bad")!.position.y).toBeCloseTo(0, 2);
      expect(backend.getBodyTransform("body:bob")!.position.y).toBeLessThan(-0.5);
    } finally { sync.dispose(); }
  });

  it("defers temporary boot software but rejects configured constraints in explicit software sessions", () => {
    const world = worldFixture();
    const owner = body(world, "owner", 0, true);
    constrain(world, owner, "anchor");
    body(world, "anchor", 0);
    const deferred = new PhysicsWorldSync(createSoftwarePhysicsBackend("3d", { x: 0, y: 0, z: 0 }), { deferUnsupportedConstraints: true });
    const explicit = new PhysicsWorldSync(createSoftwarePhysicsBackend("3d", { x: 0, y: 0, z: 0 }));
    try {
      expect(() => deferred.syncFromWorld(world)).not.toThrow();
      expect(() => explicit.syncFromWorld(world)).toThrow(/native physics backend/);
    } finally { deferred.dispose(); explicit.dispose(); }
  });
});

describe("Physics Constraints that join nothing in Play", () => {
  async function playWith(actors: SerializedActor[]) {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1, dt: 1 / 60, physicsWorld: "3d", playSceneGuid: "constraint-scene",
      onCommand: (command) => commands.push(command),
      playScene: { name: "Constraints", viewportMode: "3d", settings: createDefaultSceneSettings(), folders: [], actors },
    });
    await runtime.loadPhysics();
    await runtime.realizePlayWorld();
    runtime.start();
    return {
      runtime,
      y: (id: string) => runtime.getWorld().findActor(id)!.transform.position.y,
      warnings: () => commands.flatMap((command) => command.type === "diagnostic"
        ? [{ code: command.code, message: command.message, severity: command.severity, assetGuid: command.assetGuid }] : []),
    };
  }
  const M = UNITS_PER_METRE;
  const placed = (id: string, name: string, y: number, components: Array<Omit<SerializedComponent, "parentId">>): SerializedActor => ({
    ...createActor(id, id, {
      transform: { position: [0, y, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
      components: components.map((component) => ({ parentId: null, ...component }) as SerializedComponent),
    }),
    name,
  });
  const falling = (id: string, name: string, joints: Record<string, string>) => placed(id, name, 5 * M, [
    { id: `${id}-body`, classId: "RigidBodyComponent", properties: { motionType: "dynamic" } },
    { id: `${id}-collider`, classId: "ColliderComponent", properties: { shape: { kind: "sphere", radius: 0.5 * M } } },
    ...Object.entries(joints).map(([jointId, target]) => ({
      id: jointId, classId: "PhysicsConstraintComponent", properties: { kind: "fixed", targetActorId: target },
    })),
  ]);

  it("a Constraint whose Target Actor is its own actor warns once and the frame keeps running", async () => {
    const game = await playWith([falling("swing", "Swing", { "swing-joint": "swing" })]);
    try {
      expect(() => { for (let tick = 0; tick < 30; tick++) game.runtime.tick(); }).not.toThrow();
      expect(game.y("swing")).toBeLessThan(4.5 * M);
      expect(game.warnings()).toEqual([{
        code: "physics.constraint_unjoined",
        message: 'The Physics Constraint on "Swing" joins nothing: its Target Actor is "Swing" itself. Pick another actor with a Rigid Body as its Target Actor.',
        severity: "warning",
        assetGuid: "constraint-scene",
      }]);
    } finally { game.runtime.stop(); }
  });

  it("a Constraint whose Target Actor has no body or is not in the scene warns once per constraint", async () => {
    const game = await playWith([
      falling("swing", "Swing", { "post-joint": "post", "lost-joint": "deleted-actor" }),
      // A post with only a Mesh and no collision has no body to join.
      placed("post", "Post", 6 * M, [{ id: "post-mesh", classId: "MeshComponent", properties: { meshKind: "box", collisionMode: "none" } }]),
    ]);
    try {
      for (let tick = 0; tick < 30; tick++) game.runtime.tick();
      expect(game.y("swing")).toBeLessThan(4.5 * M);
      expect(game.warnings()).toEqual([
        {
          code: "physics.constraint_unjoined",
          message: 'The Physics Constraint on "Swing" joins nothing: its Target Actor "Post" has no physics body. Give "Post" a Rigid Body, or pick another Target Actor.',
          severity: "warning",
          assetGuid: "constraint-scene",
        },
        {
          code: "physics.constraint_unjoined",
          message: 'The Physics Constraint on "Swing" joins nothing: its Target Actor is not in the scene. Pick an existing actor as its Target Actor.',
          severity: "warning",
          assetGuid: "constraint-scene",
        },
      ]);
    } finally { game.runtime.stop(); }
  });
});
