import { describe, expect, it } from "vitest";
import type { Actor, ActorComponent } from "@haptic/object-model";
import type { SerializedActor } from "@haptic/core";
import type { ScriptContext } from "./script-context-types";
import { ball, body, box, physicsLab, WORLDS } from "./testing/physics-lab";

/** A body at rest sleeps, and moves no more until something wakes it. Each of these changes what holds it there. */
describe.each(WORLDS)("a body asleep at rest (%s)", (kind) => {
  const floor = (collider = {}) => body("floor", [0, -10], box(kind, 500, 10), { motionType: "static" }, collider);
  const crate = (collider = {}) => body("crate", [0, 25], box(kind, 25), {}, collider);
  const floating = (rigidBody: object) => [body("crate", [0, 0], ball(kind, 25), { ...rigidBody })];
  /** Both turned by 20 degrees about the middle of the floor's top. */
  const onSlope = () => [floor({ friction: 1 }), crate({ friction: 1 })].map((actor): SerializedActor => {
    const angle = Math.PI / 9, [x, y] = actor.transform.position;
    return { ...actor, transform: { ...actor.transform, rotation: [0, 0, Math.sin(angle / 2), Math.cos(angle / 2)], position: [x! * Math.cos(angle) - y! * Math.sin(angle), x! * Math.sin(angle) + y! * Math.cos(angle), 0] } };
  });
  const hung = () => {
    const [bob] = floating({});
    bob!.components.push({ id: "joint", classId: "PhysicsConstraintComponent", properties: { kind: "ballSocket", targetActorId: "hook", anchorA: { x: 0, y: 200, z: 0 } } });
    return [body("hook", [0, 200], box(kind, 10), { motionType: "static" }), bob!];
  };
  const component = (actor: Actor, classId: string): ActorComponent => actor.components.find((entry) => entry.classId === classId)!;

  it.each<[string, () => SerializedActor[], (ctx: ScriptContext, actor: (id: string) => Actor) => void]>([
    ["its Gravity Scale leaves 0", () => floating({ gravityScale: 0 }), (ctx, actor) => ctx.$setVariableOn(component(actor("crate"), "RigidBodyComponent"), "gravityScale", 1)],
    ["its Lock Position is freed", () => floating({ lockPositionY: true }), (ctx, actor) => ctx.setAxisLocks(actor("crate"), "position", false, false, false)],
    ["its Friction no longer holds it on a slope", onSlope, (ctx, actor) => ctx.$setVariableOn(component(actor("crate"), "ColliderComponent"), "friction", 0)],
    ["the Friction of the slope no longer holds it", onSlope, (ctx, actor) => ctx.$setVariableOn(component(actor("floor"), "ColliderComponent"), "friction", 0)],
    ["the floor is destroyed", () => [floor(), crate()], (ctx, actor) => ctx.destroyActor(actor("floor"))],
    ["the floor is moved away", () => [floor(), crate()], (ctx, actor) => ctx.setActorLocation(actor("floor"), { x: 0, y: -300, z: 0 })],
    ["the floor becomes a trigger", () => [floor(), crate()], (ctx, actor) => ctx.$setVariableOn(component(actor("floor"), "ColliderComponent"), "isTrigger", true)],
    ["the floor's collision is turned off", () => [floor(), crate()], (ctx, actor) => ctx.setActorCollisionEnabled(actor("floor"), false)],
    ["what it hangs from is destroyed", hung, (ctx, actor) => ctx.destroyActor(actor("hook"))],
    ["its Physics Constraint is turned off", hung, (ctx, actor) => ctx.$setVariableOn(component(actor("crate"), "PhysicsConstraintComponent"), "enabled", false)],
  ])("falls once %s", async (_what, actors, change) => {
    const lab = await physicsLab(kind, actors());
    try {
      lab.run(3);
      const { y } = lab.at("crate");
      lab.run(0.5);
      expect(lab.at("crate").y).toBe(y);
      lab.script((ctx) => change(ctx, lab.actor));
      lab.run(0.5);
      expect(lab.at("crate").y).toBeLessThan(y - 10);
    } finally { lab.stop(); }
  });
});
