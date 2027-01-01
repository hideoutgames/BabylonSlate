import { describe, expect, it } from "vitest";
import type { ScriptContext } from "./script-context-types";
import type { Actor, ActorComponent } from "@haptic/object-model";
import { createActor } from "@haptic/core";
import { ball, body, box, physicsLab, WORLDS } from "./testing/physics-lab";

// What the physics pages say, on both native engines.
describe.each(WORLDS)("as the physics pages say (%s)", (kind) => {
  const still = { gravityScale: 0 }, fixed = { motionType: "static" };
  const floor = (collider = {}) => body("floor", [0, -10], box(kind, 2000, 10), fixed, collider);

  it.each<[string, string, string]>([
    ["block", "block", "hit"], ["block", "overlap", "overlap"], ["overlap", "block", "overlap"], ["overlap", "overlap", "overlap"],
    ["ignore", "block", "nothing"], ["block", "ignore", "nothing"], ["overlap", "ignore", "nothing"],
  ])("a collider that answers %s and one that answers %s take the weaker of the two", async (own, other, result) => {
    const layers = (layer: number, answer: string) => ({ layer, mask: answer === "block" ? 3 : 0, overlapMask: answer === "overlap" ? 3 : 0, collisionPreset: "" });
    const lab = await physicsLab(kind, [floor(layers(2, other)), body("crate", [0, 60], ball(kind, 20), {}, layers(1, own))]);
    try {
      lab.run(1);
      const events = Object.keys(lab.events()).map((event) => event.split(" ")[0]);
      expect(new Set(events)).toEqual(new Set(result === "hit" ? ["Hit"] : result === "overlap" ? ["Begin", "End"] : []));
      if (result === "hit") expect(lab.at("crate").y).toBeCloseTo(20, 0);
      else expect(lab.at("crate").y).toBeLessThan(-100);
    } finally { lab.stop(); }
  });

  it("an overlap begins and ends once: of a body that starts inside, sleeps, is teleported, loses its collision, changes its Motion Type or is destroyed", async () => {
    const lab = await physicsLab(kind, [body("zone", [0, 0], box(kind, 100), fixed, { isTrigger: true }), body("crate", [0, 0], ball(kind, 20), still)]);
    const begun = { "Begin zone.collider0 crate": 1, "Begin crate.collider0 zone": 1 }, ended = { "End zone.collider0 crate": 1, "End crate.collider0 zone": 1 };
    const after = (change: (ctx: ScriptContext, crate: Actor) => void) => {
      lab.script((ctx) => change(ctx, lab.actor("crate")));
      lab.run(0.1);
      return lab.events();
    };
    try {
      lab.run(0.1);
      expect(lab.events()).toEqual(begun);
      lab.run(3);
      expect(lab.events()).toEqual({});
      expect(after((ctx, crate) => ctx.setActorLocation(crate, { x: 1000, y: 0, z: 0 }, true))).toEqual(ended);
      expect(after((ctx, crate) => ctx.setActorLocation(crate, { x: 0, y: 0, z: 0 }, true))).toEqual(begun);
      expect(after((ctx, crate) => ctx.setActorCollisionEnabled(crate, false))).toEqual(ended);
      expect(after((ctx, crate) => ctx.setActorCollisionEnabled(crate, true))).toEqual(begun);
      // Two bodies that never move overlap nothing.
      expect(after((ctx, crate) => ctx.setMotionType(crate, "Static"))).toEqual(ended);
      expect(after((ctx, crate) => ctx.setMotionType(crate, "Dynamic"))).toEqual(begun);
      expect(after((ctx, crate) => ctx.destroyActor(crate))).toEqual({ "End zone.collider0 crate": 1 });
    } finally { lab.stop(); }
  });

  it("an impulse, a force and a torque do the same at 30, 60 and 144 frames a second", async () => {
    const results: Record<string, number[]> = { impulse: [], force: [], torque: [], distance: [] };
    for (const fps of [30, 60, 144]) {
      const lab = await physicsLab(kind, [body("hit", [0, 0], ball(kind, 25), { ...still, mass: 2 }), body("pushed", [0, 200], ball(kind, 25), { ...still, mass: 2 }), body("turned", [0, 400], ball(kind, 25), still)], { fps });
      try {
        lab.script((ctx) => ctx.addImpulse(lab.actor("hit"), { x: 300, y: 0, z: 0 }, 1));
        for (let frame = 0; frame < fps; frame++) lab.script((ctx) => {
          ctx.addForce(lab.actor("pushed"), { x: 300, y: 0, z: 0 }, ctx.getDeltaSeconds());
          ctx.addTorque(lab.actor("turned"), { x: 0, y: 0, z: 1000 }, ctx.getDeltaSeconds());
        });
        results.impulse!.push(lab.velocity("hit").linear.x);
        results.force!.push(lab.velocity("pushed").linear.x);
        results.torque!.push(lab.velocity("turned").angular.z);
        results.distance!.push(lab.at("pushed").x);
      } finally { lab.stop(); }
    }
    for (const velocity of results.impulse!) expect(velocity).toBeCloseTo(150, 3);
    for (const velocity of results.force!) expect(Math.abs(velocity - 150)).toBeLessThan(3);
    for (const spin of results.torque!) expect(spin / results.torque![1]!).toBeCloseTo(1, 1);
    expect(results.torque![1]).toBeGreaterThan(0.5);
    for (const distance of results.distance!) expect(Math.abs(distance - 75)).toBeLessThan(3);
  });

  it.each([[1, 0.25, 0.25], [0.25, 1, 0.25], [1, 0, 0]])("colliders of Friction %s and %s slide by the smaller", async (ground, own, friction) => {
    const lab = await physicsLab(kind, [floor({ friction: ground }), body("crate", [0, 25], box(kind, 25), {}, { friction: own })]);
    try {
      lab.run(0.2);
      lab.script((ctx) => ctx.setPhysicsVelocity(lab.actor("crate"), false, { x: 400, y: 0, z: 0 }, false));
      const before = lab.velocity("crate").linear.x;
      lab.run(0.5);
      expect(Math.abs(before - lab.velocity("crate").linear.x - 981 * friction * 0.5)).toBeLessThan(12);
    } finally { lab.stop(); }
  });

  it.each([[0.8, 0, 0.8], [0.3, 0.8, 0.8], [0, 0, 0]])("colliders of Restitution %s and %s bounce by the larger", async (ground, own, restitution) => {
    const lab = await physicsLab(kind, [floor({ restitution: ground }), body("ball", [0, 225], ball(kind, 25), {}, { restitution: own })]);
    try {
      // 200 units down take 0.64 seconds.
      lab.run(0.7);
      let top = 0;
      for (let frame = 0; frame < 45; frame++) { lab.run(1 / 60); top = Math.max(top, lab.at("ball").y - 25); }
      expect(Math.abs(top - 200 * restitution ** 2)).toBeLessThan(8);
    } finally { lab.stop(); }
  });

  it.each([30, 60, 144])("a small body stops at a thin wall at any speed, and meets a trigger before it once, at %s frames a second", async (fps) => {
    // Its steps of 33, 117 and 317 units fall differently on the wall from each start.
    for (const speed of [2000, 7000, 19_000]) for (const start of [0, 37, 151]) {
      // A 3D body meets a thin trigger on its way; a 2D one only those it is in after a step.
      const lab = await physicsLab(kind, [body("wall", [1000, 0], box(kind, 1, 200), fixed), body("gate", [500, 0], box(kind, kind === "3d" ? 1 : 170, 200), fixed, { isTrigger: true }), body("shot", [start, 0], ball(kind, 5), still)], { fps });
      try {
        lab.script((ctx) => ctx.setPhysicsVelocity(lab.actor("shot"), false, { x: speed, y: 0, z: 0 }, false));
        let furthest = 0;
        for (let frame = 0; frame < fps; frame++) { lab.run(1 / fps); furthest = Math.max(furthest, lab.at("shot").x); }
        expect([speed, start, furthest < 1000, lab.at("shot").x > 900]).toEqual([speed, start, true, true]);
        expect(lab.events()).toMatchObject({ "Begin gate.collider0 shot": 1, "End gate.collider0 shot": 1, "Hit wall.collider0 shot": expect.any(Number) });
      } finally { lab.stop(); }
    }
  });

  describe("a Collider whose shape only the other Physics World has", () => {
    const wrong = kind === "3d" ? { kind: "circle", radius: 20 } : { kind: "sphere", radius: 20 };
    const says = (actor: string) => kind === "3d"
      ? `The Collider on "${actor}" does nothing: Circle is a 2D shape, but physics is 3D here. Choose another Shape Kind.`
      : `The Collider on "${actor}" does nothing: Sphere is a 3D shape, but physics is 2D here. Choose another Shape Kind.`;

    it("is left out with one warning, and the Scene, its actor and the actor's other Colliders go on", async () => {
      const lab = await physicsLab(kind, [floor(), body("alone", [-200, 60], wrong), body("both", [200, 60], [wrong, ball(kind, 20)]), body("crate", [0, 60], ball(kind, 20)),
        body("zone", [0, 40], wrong, fixed, { isTrigger: true })]);
      try {
        lab.run(1);
        expect([lab.at("alone").y < -100, Math.round(lab.at("both").y), Math.round(lab.at("crate").y)]).toEqual([true, 20, 20]);
        expect(Object.keys(lab.events()).filter((event) => event.startsWith("Begin"))).toEqual([]);
        expect(lab.diagnostics).toEqual([says("alone"), says("both"), says("zone")]);
      } finally { lab.stop(); }
    });

    it("does not count for the middle of its actor, which Portals follow", async () => {
      const both = body("both", [0, 60], [ball(kind, 20), wrong]), alone = body("alone", [300, 60], wrong);
      for (const { components } of [both, alone]) components.at(-1)!.transform = { position: [100, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] };
      const lab = await physicsLab(kind, [both, alone]);
      try {
        const middle = (id: string) => lab.runtime.getPhysicsSync()!.actorMiddle(lab.actor(id));
        expect([middle("both"), middle("alone")]).toEqual([{ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }]);
      } finally { lab.stop(); }
    });

    it("is not drawn by Render in Game until it has a shape of this world", async () => {
      const drawn: string[] = [];
      const lab = await physicsLab(kind, [body("wrong", [0, 60], wrong, fixed, { renderInGame: true }), body("right", [300, 60], ball(kind, 20), fixed, { renderInGame: true })],
        { onCommand: (command) => { if (command.type === "assignMesh" && command.meshKind?.startsWith("collider:")) drawn.push((JSON.parse(command.meshKind.slice("collider:".length)) as { kind: string }).kind); } });
      try {
        lab.run(0.1);
        expect(drawn.splice(0)).toEqual([ball(kind, 20).kind]);
        const collider = (ctx: ScriptContext) => lab.actor("wrong").components.find(({ classId }) => classId === "ColliderComponent") ?? ctx.self;
        lab.script((ctx) => ctx.setColliderShape(collider(ctx), "box", { halfExtents: { x: 20, y: 20, z: 20 } }));
        lab.run(0.1);
        expect(drawn.splice(0)).toEqual([box(kind, 20).kind]);
      } finally { lab.stop(); }
    });

    it("keeps no actor from being spawned, and works once a script gives it a shape of this world", async () => {
      const lab = await physicsLab(kind, [floor(), body("crate", [300, 60], ball(kind, 20))]);
      try {
        lab.run(0.1);
        const spawned = lab.script((ctx) => {
          const actor = ctx.spawnActor("Actor", { position: { x: 0, y: 100, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } }) as Actor;
          ctx.addComponent(actor, "RigidBodyComponent");
          const collider = ctx.addComponent(actor, "ColliderComponent");
          ctx.$setVariableOn(collider as ActorComponent, "shape", wrong);
          return actor;
        });
        lab.run(0.2);
        expect(spawned.transform.position.y).toBeLessThan(95);
        lab.script((ctx) => ctx.setColliderShape(spawned.components.find(({ classId }) => classId === "ColliderComponent"), "sphere", { radius: 20 }));
        lab.run(2);
        expect(spawned.transform.position.y).toBeCloseTo(20, 0);
        expect(Math.round(lab.at("crate").y)).toBe(20);
        expect(lab.diagnostics).toHaveLength(1);
      } finally { lab.stop(); }
    });
  });

  describe("a hinge with Angle Limits", () => {
    /** A door of two metres on a post, pushed one way; how far it has turned at most, in degrees about the hinge. */
    const turned = async (carrier: "door" | "post", push: 1 | -1, axis: "y" | "z", joint: Record<string, unknown> = {}) => {
      const at = { x: -100, y: 0, z: 0 }, along = axis === "y" ? { x: 0, y: 1, z: 0 } : { x: 0, y: 0, z: 1 }, ahead = { x: 1, y: 0, z: 0 };
      const post = body("post", [0, 0], box(kind, 5), fixed), door = body("door", [100, 0], box(kind, 100, 10, 10), { ...still, angularDamping: 1, linearDamping: 1 });
      (carrier === "door" ? door : post).components.push({ id: "joint", classId: "PhysicsConstraintComponent", properties: {
        kind: "hinge", targetActorId: carrier === "door" ? "post" : "door", [carrier === "door" ? "anchorA" : "anchorB"]: at,
        ...(kind === "3d" ? { axisA: along, axisB: along, referenceAxisA: ahead, referenceAxisB: ahead } : {}), limitsEnabled: true, minAngle: 0, maxAngle: 90, ...joint,
      } });
      const lab = await physicsLab(kind, [post, door]);
      try {
        lab.run(0.1);
        // About Y a positive turn takes +X to -Z, as an actor's own Rotation does.
        for (let frame = 0; frame < 60; frame++) lab.script((ctx) => ctx.addTorque(lab.actor("door"), { ...along, x: 0, y: along.y * push * 1e6, z: along.z * push * 1e6 }, ctx.getDeltaSeconds()));
        lab.run(1);
        const { x, y, z } = lab.at("door");
        return Math.round((axis === "y" ? Math.atan2(-z, x) : Math.atan2(y, x)) * 180 / Math.PI) + 0;
      } finally { lab.stop(); }
    };

    it("limits the turn of the actor that carries it less the target's turn when both can turn", async () => {
      const turnOf = (lab: Awaited<ReturnType<typeof physicsLab>>, id: string) => { const { z, w } = lab.runtime.getPhysicsSync()!.getBackend().getBodyTransform(`body:${id}`)!.rotation; return 2 * Math.atan2(z, w) * 180 / Math.PI; };
      for (const push of [1, -1]) {
        const free = { ...still, angularDamping: 1, linearDamping: 1 }, carrier = body("carrier", [-60, 0], box(kind, 50, 10, 10), free), target = body("target", [60, 0], box(kind, 50, 10, 10), free);
        carrier.components.push({ id: "joint", classId: "PhysicsConstraintComponent", properties: {
          kind: "hinge", targetActorId: "target", anchorA: { x: 60, y: 0, z: 0 }, anchorB: { x: -60, y: 0, z: 0 }, limitsEnabled: true, minAngle: -20, maxAngle: 50,
          ...(kind === "3d" ? { axisA: { x: 0, y: 0, z: 1 }, axisB: { x: 0, y: 0, z: 1 }, referenceAxisA: { x: 1, y: 0, z: 0 }, referenceAxisB: { x: 1, y: 0, z: 0 } } : {}),
        } });
        const lab = await physicsLab(kind, [carrier, target]);
        try {
          lab.run(0.1);
          // The carrier one way, the target the other.
          for (let frame = 0; frame < 90; frame++) lab.script((ctx) => { for (const [id, way] of [["carrier", push], ["target", -push]] as const) ctx.addTorque(lab.actor(id), { x: 0, y: 0, z: way * 2e5 }, ctx.getDeltaSeconds()); });
          lab.run(1);
          expect(Math.abs(turnOf(lab, "target"))).toBeGreaterThan(5);
          expect(Math.abs(turnOf(lab, "carrier") - turnOf(lab, "target") - (push > 0 ? 50 : -20))).toBeLessThan(2);
        } finally { lab.stop(); }
      }
    });

    it.each(kind === "3d" ? ["y", "z"] as const : ["z"] as const)("counts the turn of the actor that carries it about %s: a door from 0 to 90 opens to 90", async (axis) => {
      expect([await turned("door", 1, axis), await turned("door", -1, axis)]).toEqual([90, 0]);
      // Carried by the post, it is the post's turn against the door, so the door opens the other way.
      expect([await turned("post", 1, axis), await turned("post", -1, axis)]).toEqual([0, -90]);
    });

    it("counts from where its own Reference Axis points along the target's", async () => {
      // Zero lies straight up for the target, so 0 to 30 is 90 to 120 from here on; 2D knows no Reference Axis.
      if (kind === "3d") expect([await turned("door", 1, "z", { referenceAxisB: { x: 0, y: 1, z: 0 }, maxAngle: 30 }), await turned("door", -1, "z", { referenceAxisB: { x: 0, y: 1, z: 0 }, maxAngle: 30 })]).toEqual([120, 90]);
    });
  });

  describe("a Blocking Volume", () => {
    const volume = (extra = {}) => createActor("volume", "volume", { components: [{ id: "box", classId: "BlockingVolumeComponent", properties: {} }], ...extra });

    it("that a script moves far is at its new place at once and passes what lay between", async () => {
      const lab = await physicsLab(kind, [volume(), body("crate", [300, 0], ball(kind, 20), still)]);
      try {
        lab.run(0.1);
        lab.script((ctx) => ctx.setActorLocation(lab.actor("volume"), { x: 600, y: 0, z: 0 }));
        lab.run(0.5);
        expect(lab.at("crate").x).toBeCloseTo(300, 0);
        expect(lab.at("volume").x).toBeCloseTo(600, 0);
      } finally { lab.stop(); }
    });

    it.each([["of its own", []], ["of a parent", [0]]])("pushes what it meets as a part of a Rigid Body %s", async (_whose, parent) => {
      const cart = body("cart", [0, 0], parent.length ? ball(kind, 5) : [], { motionType: "kinematic" });
      if (!parent.length) cart.components.push({ id: "box", classId: "BlockingVolumeComponent", properties: {} } as never);
      const lab = await physicsLab(kind, [cart, ...(parent.length ? [volume({ parentId: "cart" })] : []), body("crate", [90, 0], ball(kind, 20), still)]);
      try {
        lab.run(0.1);
        for (let x = 2; x <= 100; x += 2) lab.script((ctx) => ctx.setActorLocation(lab.actor("cart"), { x, y: 0, z: 0 }));
        lab.run(0.1);
        // The box reaches 50 units ahead of the cart, and the ball 20 back.
        expect(lab.at("crate").x).toBeGreaterThan(165);
      } finally { lab.stop(); }
    });
  });

  describe("a character with Movement that carries a body by a Physics Constraint", () => {
    /** A standing character, and a ball that a joint holds at its right side, a part of it inside the capsule. */
    const carrying = () => {
      const ballast = body("ballast", [50, 100], ball(kind, 20), { linearDamping: 1, angularDamping: 1 });
      ballast.components.push({ id: "joint", classId: "PhysicsConstraintComponent", properties: { kind: "ballSocket", targetActorId: "hero", anchorA: { x: 0, y: 30, z: 0 }, anchorB: { x: 50, y: 39, z: 0 } } });
      const hero = createActor("hero", "hero", { transform: { position: [0, 91, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, components: [{ id: "motor", classId: "MovementComponent", properties: { maxSpeed: 400 } }] });
      return [floor(), hero, ballast];
    };

    /** The same with a link between: the ball hangs on the link, and only that on the character. */
    const flail = () => {
      const [ground, hero, ballast] = carrying(), link = body("link", [85, 130], ball(kind, 5), { linearDamping: 1, angularDamping: 1 });
      link.components.push({ id: "joint", classId: "PhysicsConstraintComponent", properties: { kind: "ballSocket", targetActorId: "hero", anchorA: { x: 0, y: 0, z: 0 }, anchorB: { x: 85, y: 39, z: 0 } } });
      Object.assign(ballast!.components.at(-1)!.properties, { targetActorId: "link", anchorB: { x: -35, y: 0, z: 0 } });
      return [ground!, hero!, link, ballast!];
    };

    it.each([["a ball", carrying], ["a ball on a link", flail]])("stays where it stands with %s: Collide Connected is off, so what it carries does not push it", async (_what, carried) => {
      const lab = await physicsLab(kind, carried());
      try {
        lab.run(2);
        expect(Math.hypot(lab.at("hero").x, lab.at("hero").z)).toBeLessThan(1);
        expect(Math.abs(lab.at("ballast").x - 50)).toBeLessThan(40);
      } finally { lab.stop(); }
    });

    it.each([["a ball", carrying], ["a ball on a link", flail]])("walks through %s at full speed", async (_what, carried) => {
      const lab = await physicsLab(kind, carried());
      try {
        lab.run(0.2);
        const from = lab.at("hero").x;
        for (let frame = 0; frame < 60; frame++) lab.script((ctx) => {
          ctx.callComponentFunction(lab.actor("hero").components.find(({ guid }) => guid === "motor"), "setMovementInput", { direction: { x: 1, y: 0, z: 0 } });
        });
        expect(lab.at("hero").x - from).toBeGreaterThan(300);
      } finally { lab.stop(); }
    });

    it("stands on the Static body it is joined to, which no joint moves", async () => {
      const ground = floor();
      ground.components.push({ id: "joint", classId: "PhysicsConstraintComponent", properties: { kind: "ballSocket", targetActorId: "hero" } });
      const lab = await physicsLab(kind, [ground, carrying()[1]!]);
      try {
        lab.run(1);
        expect(lab.at("hero").y).toBeGreaterThan(85);
      } finally { lab.stop(); }
    });
  });
});
