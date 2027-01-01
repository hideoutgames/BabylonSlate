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
import { body as labBody, box, physicsLab, WORLDS } from "./testing/physics-lab";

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
        bodyOwners: new Map(actors.map((actor) => [actor.guid, actor])), eligible: () => true, hasBodySource: () => true, settled: true };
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

  it("preserves a usable joint after an invalid edit, and tells its owner of it at the next step", async () => {
    const world = worldFixture();
    const actor = body(world, "joint-owner", 0, true);
    actor.setVariable("name", "Joint");
    const component = constrain(world, actor, "anchor");
    body(world, "anchor", 0);
    const backend = await HavokPhysicsBackend.create({ kind: "3d", gravity: { x: 0, y: -9.81, z: 0 } });
    const told = vi.fn();
    const sync = new PhysicsWorldSync(backend, { onConstraintUnjoined: told });
    try {
      sync.syncFromWorld(world);
      component.setVariable("kind", "hinge");
      component.setVariable("axisA", { x: 0, y: 0, z: 0 });
      expect(() => sync.applyComponent(component)).not.toThrow();
      expect(told).not.toHaveBeenCalled();
      sync.syncFromWorld(world);
      sync.syncFromWorld(world);
      expect(told.mock.calls).toEqual([[actor, { reason: "invalid", detail: expect.stringContaining("hinge axis"), kept: true }]]);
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
      expect(() => sync.syncFromWorld(world)).not.toThrow();
      for (let tick = 0; tick < 30; tick++) backend.step(1 / 60);
      // The invalid edit keeps its usable joint; the removed one is released.
      expect(backend.getBodyTransform("body:bad")!.position.y).toBeCloseTo(0, 2);
      expect(backend.getBodyTransform("body:bob")!.position.y).toBeLessThan(-0.5);
    } finally { sync.dispose(); }
  });

  it("joins nothing to an actor of another physics world and says so, and waits for one that is not ready yet", async () => {
    const world = worldFixture();
    const bob = body(world, "bob", 0, true);
    const joint = constrain(world, bob, "panel");
    const panel = world.createActor({ classId: "Actor", guid: "panel", sceneLayerId: "hud", transform: identityTransform() });
    world.spawnActorNow(panel);
    const late = body(world, "late", 2);
    let ready = false;
    const backend = await HavokPhysicsBackend.create({ kind: "3d", gravity: { x: 0, y: -9.81, z: 0 } });
    const told = vi.fn();
    const sync = new PhysicsWorldSync(backend, { onConstraintUnjoined: told, actorFilter: (actor) => actor !== panel && (actor !== late || ready) });
    try {
      advance(sync, world, 2);
      expect(told.mock.calls).toEqual([[bob, { reason: "otherWorld", target: panel }]]);
      joint.setVariable("targetActorId", "late");
      sync.applyComponent(joint);
      advance(sync, world, 30);
      expect(told).toHaveBeenCalledTimes(1);
      expect(bob.transform.position.y).toBeLessThan(-0.5);
      const fallen = bob.transform.position.y;
      ready = true;
      advance(sync, world, 30);
      // The late one holds it from here on.
      expect(bob.transform.position.y).toBeGreaterThan(fallen - 0.5);
      expect(told).toHaveBeenCalledTimes(1);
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

describe.each(WORLDS)("Physics Constraints whose values make no joint (%s)", (kind) => {
  const Z = { x: 0, y: 0, z: 1 }, X = { x: 1, y: 0, z: 0 };
  /** An arm of two metres on a post, by a hinge that lets it hang 45 degrees down, and a crate that falls while the game runs. */
  const arm = (joint: Record<string, unknown> = {}) => {
    const held = labBody("arm", [100, 0], box(kind, 100, 10), { linearDamping: 1, angularDamping: 1 });
    held.components.push({ id: "joint", classId: "PhysicsConstraintComponent", properties: {
      kind: "hinge", targetActorId: "post", anchorA: { x: -100, y: 0, z: 0 }, axisA: Z, axisB: Z, referenceAxisA: X, referenceAxisB: X,
      limitsEnabled: true, minAngle: -45, maxAngle: 45, ...joint,
    } });
    return [labBody("post", [0, 0], box(kind, 5), { motionType: "static" }), held, labBody("crate", [1000, 0], box(kind, 5))];
  };
  /** Writes the values one after another, as a graph's Set nodes do. */
  const write = (lab: Awaited<ReturnType<typeof physicsLab>>, ...values: [string, unknown][]) => lab.script((ctx) => {
    const joint = lab.actor("arm").components.find(({ guid }) => guid === "joint")!;
    for (const [name, value] of values) ctx.$setVariableOn(joint, name, value);
  });
  /** How many degrees the arm hangs below the post. */
  const below = (lab: Awaited<ReturnType<typeof physicsLab>>) => Math.atan2(-lab.at("arm").y, lab.at("arm").x) * 180 / Math.PI;

  it.each([["the lower one first", [["minAngle", -80], ["maxAngle", -60]]], ["the upper one first", [["maxAngle", -60], ["minAngle", -80]]]] as [string, [string, number][]][])(
    "move both limits of a hinge past the old ones, %s", async (_order, limits) => {
      const lab = await physicsLab(kind, arm());
      try {
        lab.run(1);
        expect(below(lab)).toBeCloseTo(45, 0);
        write(lab, ...limits);
        lab.run(2);
        expect(below(lab)).toBeCloseTo(80, 0);
        expect(lab.diagnostics).toEqual([]);
      } finally { lab.stop(); }
    });

  it("pass through an axis and a zero direction that are the same, on the way to ones that are not", async () => {
    const lab = await physicsLab(kind, arm());
    try {
      lab.run(0.1);
      write(lab, ["referenceAxisA", Z], ["axisA", X], ["axisA", Z], ["referenceAxisA", X]);
      lab.run(1);
      expect(below(lab)).toBeCloseTo(45, 0);
      expect(lab.diagnostics).toEqual([]);
    } finally { lab.stop(); }
  });

  it("keep the joint they had, say so once, and let the game go on", async () => {
    const lab = await physicsLab(kind, arm());
    try {
      lab.run(1);
      write(lab, ["minAngle", 60]);
      lab.run(1);
      expect(below(lab)).toBeCloseTo(45, 0);
      expect(lab.at("crate").y).toBeLessThan(-1000);
      expect(lab.diagnostics).toEqual(['The Physics Constraint on "arm" keeps the joint it had: its Minimum Angle is above its Maximum Angle.']);
    } finally { lab.stop(); }
  });

  /** What a script can write into each place of a constraint, whatever the type uses of it. */
  const ODD: ReadonlyArray<readonly [string, unknown]> = [
    ["zeros", { x: 0, y: 0, z: 0, w: 0 }], ["not numbers", { x: NaN, y: NaN, z: NaN, w: NaN }], ["endless numbers", { x: Infinity, y: 0, z: -Infinity, w: 1 }],
    ["numbers too large for the engine", { x: 1e300, y: 1e300, z: 1e300, w: 1e300 }], ["a place light years away", { x: 1e30, y: 1e30, z: 0, w: 1 }], ["nothing", null], ["text", "up"], ["a list", [1, 2, 3]],
  ];
  it.each(["fixed", "ballSocket", "hinge", ...(kind === "3d" ? ["distance"] : [])])("never stop the game, whatever a script writes into a %s constraint", async (type) => {
    for (const name of ["anchorA", "anchorB", "axisA", "axisB", "referenceAxisA", "referenceAxisB", "frameA", "frameB", "distance", "minAngle", "maxAngle"]) for (const [what, value] of ODD) {
      const lab = await physicsLab(kind, arm({ kind: type, distance: 50 }));
      try {
        lab.run(0.1);
        // A number's place takes the first of them.
        write(lab, [name, /distance|Angle/.test(name) && value && typeof value === "object" && "x" in value ? value.x : value]);
        lab.run(0.5);
        expect([name, what, lab.at("crate").y < -100, Number.isFinite(lab.at("arm").y), lab.diagnostics.length <= 1]).toEqual([name, what, true, true, true]);
      } finally { lab.stop(); }
    }
  });

  it("join nothing when they are placed like that, and the game starts", async () => {
    const lab = await physicsLab(kind, arm({ minAngle: 60 }));
    try {
      lab.run(1);
      expect(lab.at("arm").y).toBeLessThan(-300);
      expect(lab.diagnostics).toEqual(['The Physics Constraint on "arm" joins nothing: its Minimum Angle is above its Maximum Angle.']);
    } finally { lab.stop(); }
  });
});
