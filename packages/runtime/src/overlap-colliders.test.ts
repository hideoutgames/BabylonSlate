import { describe, expect, it } from "vitest";
import { ball, body, box, physicsLab, WORLDS } from "./testing/physics-lab";

describe.each(WORLDS)("overlap events of an actor with several Colliders (%s)", (kind) => {
  const still = { gravityScale: 0 };

  it.each([["the wide one first", [300, 100]], ["the narrow one first", [100, 300]]] as const)("run on the trigger that is entered or left, %s", async (_order, radii) => {
    const wide = `zone.collider${radii.indexOf(300)}`, narrow = `zone.collider${radii.indexOf(100)}`;
    const lab = await physicsLab(kind, [
      body("zone", [0, 0], radii.map((radius) => ball(kind, radius)), { motionType: "static" }, { isTrigger: true }),
      body("hero", [1000, 0], ball(kind, 10), { motionType: "kinematic" }),
    ]);
    const walkTo = (x: number) => {
      lab.script((ctx) => ctx.setActorLocation(lab.actor("hero"), { x, y: 0, z: 0 }));
      lab.run(0.1);
      return lab.events();
    };
    try {
      expect(walkTo(200)).toEqual({ [`Begin ${wide} hero`]: 1, "Begin hero.collider0 zone": 1 });
      expect(walkTo(0)).toEqual({ [`Begin ${narrow} hero`]: 1 });
      expect(walkTo(200)).toEqual({ [`End ${narrow} hero`]: 1 });
      expect(walkTo(1000)).toEqual({ [`End ${wide} hero`]: 1, "End hero.collider0 zone": 1 });
    } finally { lab.stop(); }
  });

  it("run once on a trigger for an actor with two Colliders, as its first enters and its last leaves", async () => {
    const lab = await physicsLab(kind, [
      body("zone", [0, 0], box(kind, 100), { motionType: "static" }, { isTrigger: true }),
      body("pair", [-200, 0], [box(kind, 20), ball(kind, 30)], still),
    ]);
    try {
      lab.script((ctx) => ctx.setPhysicsVelocity(lab.actor("pair"), false, { x: 600, y: 0, z: 0 }, false));
      lab.run(1);
      expect(lab.events()).toEqual({
        "Begin zone.collider0 pair": 1, "Begin pair.collider0 zone": 1, "Begin pair.collider1 zone": 1,
        "End zone.collider0 pair": 1, "End pair.collider0 zone": 1, "End pair.collider1 zone": 1,
      });
    } finally { lab.stop(); }
  });

  it("go on as a body passes from one shape of an actor to the next in a step, and end with the last", async () => {
    const beside = (x: number) => ({ id: x < 0 ? "left" : "right", classId: "ActorComponent", properties: {}, transform: { position: [x, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } });
    const zone = body("zone", [0, 0], [box(kind, 100), box(kind, 100)], { motionType: "static" }, { isTrigger: true });
    zone.components.push(beside(-105) as never, beside(105) as never);
    zone.components.filter(({ classId }) => classId === "ColliderComponent").forEach((collider, index) => { collider.parentId = index ? "right" : "left"; });
    const lab = await physicsLab(kind, [zone, body("hero", [-105, 0], ball(kind, 1), { motionType: "kinematic" })]);
    try {
      lab.run(0.1);
      expect(lab.events()).toEqual({ "Begin zone.collider0 hero": 1, "Begin hero.collider0 zone": 1 });
      lab.script((ctx) => ctx.setActorLocation(lab.actor("hero"), { x: 105, y: 0, z: 0 }));
      lab.run(0.1);
      expect(lab.events()).toEqual({ "End zone.collider0 hero": 1, "Begin zone.collider1 hero": 1 });
      lab.script((ctx) => ctx.destroyActor(lab.actor("hero")));
      lab.run(0.1);
      expect(lab.events()).toEqual({ "End zone.collider1 hero": 1 });
    } finally { lab.stop(); }
  });
});
