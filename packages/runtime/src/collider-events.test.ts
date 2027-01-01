import { describe, expect, it, vi } from "vitest";
import type { SerializedActor } from "@haptic/core";
import { ball, body, box, physicsLab, WORLDS } from "./testing/physics-lab";

/** The actor with its Colliders `offsets` units to the side of it. */
function apart(actor: SerializedActor, ...offsets: number[]): SerializedActor {
  actor.components.filter(({ classId }) => classId === "ColliderComponent").forEach((collider, index) => {
    collider.transform = { position: [offsets[index]!, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] };
  });
  return actor;
}

describe.each(WORLDS)("hit events of an actor with several Colliders (%s)", (kind) => {
  const ground = () => apart(body("ground", [0, 0], [box(kind, 50), box(kind, 50), box(kind, 50)], { motionType: "static" }), -200, 0, 200);

  /** Every event of a second, and how many a physics step raised of each: 1 for one that runs once a step. */
  async function touching(actors: SerializedActor[]) {
    const lab = await physicsLab(kind, actors);
    try {
      lab.run(1);
      lab.events();
      lab.run(1);
      return Object.fromEntries(Object.entries(lab.events()).map(([event, count]) => [event, count / 60]));
    } finally { lab.stop(); }
  }

  it.each([[0, -200], [1, 0], [2, 200]])("run on Collider %s where it is touched", async (index, x) => {
    expect(await touching([ground(), body("crate", [x, 71], box(kind, 20))])).toEqual({ [`Hit ground.collider${index} crate`]: 1, "Hit crate.collider0 ground": 1 });
  });

  it("run once a step on each Collider that touches, whatever the number of the other actor's", async () => {
    expect(await touching([ground(), body("plank", [0, 71], box(kind, 300, 20))]))
      .toEqual({ "Hit ground.collider0 plank": 1, "Hit ground.collider1 plank": 1, "Hit ground.collider2 plank": 1, "Hit plank.collider0 ground": 1 });
    expect(await touching([body("floor", [0, 0], box(kind, 500, 10), { motionType: "static" }), apart(body("table", [0, 31], [box(kind, 20), box(kind, 20)]), -50, 50)]))
      .toEqual({ "Hit floor.collider0 table": 1, "Hit table.collider0 floor": 1, "Hit table.collider1 floor": 1 });
  });

  it("run for a Kinematic body on the Collider it is moved into, and not on one that ignores it", async () => {
    const wall = apart(body("wall", [0, 0], [box(kind, 50), box(kind, 50)], { motionType: "static" }), -200, 200);
    wall.components.filter(({ classId }) => classId === "ColliderComponent")[0]!.properties = { shape: box(kind, 50), mask: 0, collisionPreset: "" };
    expect(await touching([wall, body("lift", [0, 65], box(kind, 300, 20), { motionType: "kinematic" })])).toEqual({ "Hit wall.collider1 lift": 1, "Hit lift.collider0 wall": 1 });
  });
});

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

  it("end and begin again for both sides once a Collider answers others differently, and only for that Collider", async () => {
    const lab = await physicsLab(kind, [
      body("zone", [0, 0], box(kind, 100), { motionType: "static" }, { isTrigger: true }),
      body("pair", [0, 0], [box(kind, 20), ball(kind, 30)], still),
    ]);
    const collider = (id: string, index: number) => lab.actor(id).components.find((component) => component.guid.endsWith(`collider${index}`) || component.guid === `collider${index}`)!;
    const answers = (id: string, index: number) => {
      lab.script((ctx) => ctx.$setVariableOn(collider(id, index), "mask", 1));
      lab.run(0.1);
      return lab.events();
    };
    try {
      lab.run(0.1);
      lab.events();
      expect(answers("zone", 0)).toEqual({
        "End zone.collider0 pair": 1, "End pair.collider0 zone": 1, "End pair.collider1 zone": 1,
        "Begin zone.collider0 pair": 1, "Begin pair.collider0 zone": 1, "Begin pair.collider1 zone": 1,
      });
      // The trigger still holds the other one.
      expect(answers("pair", 1)).toEqual({ "End pair.collider1 zone": 1, "Begin pair.collider1 zone": 1 });
    } finally { lab.stop(); }
  });

  it("end once for the trigger when an actor passes to its next Collider and destroys itself as the first one leaves", async () => {
    const shot = () => apart(body("shot", [-60, 0], [ball(kind, 5), ball(kind, 5)], { motionType: "kinematic" }), 55, -55);
    const lab = await physicsLab(kind, [body("zone", [0, 0], box(kind, 20), { motionType: "static" }, { isTrigger: true }), shot()]);
    try {
      lab.run(0.1);
      expect(lab.events()).toEqual({ "Begin zone.collider0 shot": 1, "Begin shot.collider0 zone": 1 });
      // The first Collider leaves and the second enters in one step, after which the actor goes.
      lab.onEvent((event) => { if (event === "End shot.collider0 zone") lab.runtime.getWorld().destroyActorInstance(lab.actor("shot")); });
      lab.script((ctx) => ctx.setActorLocation(lab.actor("shot"), { x: 55, y: 0, z: 0 }));
      lab.run(0.1);
      expect(lab.events()).toEqual({ "End shot.collider0 zone": 1, "Begin shot.collider1 zone": 1, "End zone.collider0 shot": 1 });
    } finally { lab.stop(); }
  });

  it("end for the trigger when an actor passes to its next Collider and is gone within the same step", async () => {
    const shot = apart(body("shot", [-60, 0], [ball(kind, 5), ball(kind, 5)], { motionType: "kinematic" }), 55, -55);
    const lab = await physicsLab(kind, [body("zone", [0, 0], box(kind, 20), { motionType: "static" }, { isTrigger: true }), shot]);
    try {
      lab.run(0.1);
      lab.events();
      // It leaves the world between two events of one step. The 2D engine has yet to tell of its second Collider then,
      // and the 3D one already has.
      lab.onEvent((event) => {
        if (event !== "End shot.collider0 zone") return;
        lab.runtime.getWorld().destroyActorInstance(lab.actor("shot"));
        lab.runtime.getWorld().flushPending();
      });
      lab.script((ctx) => ctx.setActorLocation(lab.actor("shot"), { x: 55, y: 0, z: 0 }));
      lab.run(0.1);
      expect(lab.events()).toEqual({ "End shot.collider0 zone": 1, ...(kind === "3d" && { "Begin shot.collider1 zone": 1 }), "End zone.collider0 shot": 1 });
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

describe("what hit events cost on the 3D engine", () => {
  const table = (id: string, x: number, z: number) => {
    const actor = body(id, [x, 20.1, z], [0, 1, 2, 3].map(() => box("3d", 5, 20, 5)));
    actor.components.filter(({ classId }) => classId === "ColliderComponent").forEach((leg, index) => {
      leg.transform = { position: [index & 1 ? 30 : -30, 0, index & 2 ? 30 : -30], rotation: [0, 0, 0, 1], scale: [1, 1, 1] };
    });
    return actor;
  };
  const floor = () => body("floor", [0, -10], box("3d", 3000, 10, 3000), { motionType: "static" }, { friction: 0 });
  /** The engine's module, whose calls are counted. */
  const native = (lab: Awaited<ReturnType<typeof physicsLab>>) =>
    (lab.runtime.getPhysicsSync()!.getBackend() as unknown as { havok: Record<"HP_Body_GetActivationState" | "HP_Shape_PathIterator_GetNext", () => unknown> }).havok;

  it("asks once a step whether a body sleeps, however many of its Colliders rest, and runs On Hit once for each that touches", async () => {
    const ids = Array.from({ length: 100 }, (_, index) => `table${index}`);
    const lab = await physicsLab("3d", [floor(), ...ids.map((id, index) => table(id, (index % 10) * 150, Math.floor(index / 10) * 150))]);
    try {
      for (let second = 0; second < 10 && !ids.every(lab.asleep); second++) lab.run(1);
      expect(ids.every(lab.asleep)).toBe(true);
      lab.events();
      const asked = vi.spyOn(native(lab), "HP_Body_GetActivationState");
      lab.run(1 / 60);
      expect(asked).toHaveBeenCalledTimes(100);
      // Each leg of each table, and the floor once for each table.
      expect(Object.values(lab.events())).toEqual(Array.from({ length: 500 }, () => 1));
    } finally { lab.stop(); }
  });

  it("looks up which Collider a contact names once, while the actor goes on moving", async () => {
    const lab = await physicsLab("3d", [floor(), table("sledge", 0, 0)]);
    try {
      const looked = vi.spyOn(native(lab), "HP_Shape_PathIterator_GetNext");
      lab.script((ctx) => ctx.setPhysicsVelocity(lab.actor("sledge"), false, { x: 300, y: 0, z: 0 }, false));
      lab.run(1);
      expect(looked.mock.calls.length).toBeGreaterThan(0);
      lab.events();
      looked.mockClear();
      const from = lab.at("sledge").x;
      lab.run(1);
      expect(lab.at("sledge").x - from).toBeGreaterThan(200);
      expect(Object.keys(lab.events())).toHaveLength(5);
      expect(looked).not.toHaveBeenCalled();
    } finally { lab.stop(); }
  });
});
