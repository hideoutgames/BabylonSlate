import { describe, expect, it } from "vitest";
import { composeAffineTransform, createActor, createAffineTransform, createDefaultScene, multiplyAffineTransforms, type SerializedActor } from "@haptic/core";
import type { Actor } from "@haptic/object-model";
import { createInProcessRuntime } from "./driver";
import { actorChainWorldTransform } from "./actor-world-transform";
import { ball, body, box, physicsLab, WORLDS } from "./testing/physics-lab";

const turned = (degrees: number): [number, number, number, number] => [0, 0, Math.sin((degrees * Math.PI) / 360), Math.cos((degrees * Math.PI) / 360)];
const round = (value: object) => Object.fromEntries(Object.entries(value).map(([key, part]) => [key, Object.values(part as Record<string, number>).map((number) => Number(number.toFixed(3)) + 0)]));
/** An actor whose Destroyed event runs the test's `onDestroyed`. */
const placed = (id: string, parentId: string | null, x: number, degrees: number, scale: number): SerializedActor => createActor(id, id, {
  classId: "Thing", parentId, transform: { position: [x, 10, 5], rotation: turned(degrees), scale: [scale, scale, scale] },
});

/** A cart turned by 30 degrees at twice its size, a rider on it and a hat on the rider. */
async function ride(onDestroyed: (actor: Actor) => void = () => {}) {
  (globalThis as { __parentRelease?: unknown }).__parentRelease = onDestroyed;
  const scene = { ...createDefaultScene(), actors: [placed("cart", null, 100, 30, 2), placed("rider", "cart", 40, 45, 1.5), placed("hat", "rider", 0, 10, 0.5)] };
  const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: scene, playSceneGuid: "level" });
  await runtime.loadScripts([{ assetGuid: "thing", classId: "Thing", parentClassId: "Actor", anchors: [], entryPoints: [{ name: "gone", event: "onDestroyed", isAsync: false }], source: "export function gone(ctx) { globalThis.__parentRelease(ctx.self); }" }]);
  await runtime.realizePlayWorld();
  runtime.start();
  runtime.tick();
  const world = runtime.getWorld(), actor = (id: string) => world.findActor(id)!;
  return {
    runtime, world, actor,
    /** Where the actor stands in the world. */
    place: (id: string) => round(actorChainWorldTransform(actor(id), (guid) => world.findActor(guid))!),
    destroy: (...ids: string[]) => { for (const found of ids.map(actor)) world.destroyActorInstance(found); world.flushPending(); },
  };
}

describe("an actor whose parent is destroyed", () => {
  it("keeps its location, rotation and scale in the world, without a parent, and so does what is attached to it", async () => {
    const { runtime, actor, place, destroy } = await ride();
    try {
      const rider = place("rider"), hat = place("hat");
      expect(rider).not.toEqual(round(actor("rider").transform));
      destroy("cart");
      expect([place("rider"), place("hat")]).toEqual([rider, hat]);
      expect(round(actor("rider").transform)).toEqual(rider);
      expect([actor("rider").getVariable("parentId"), actor("hat").getVariable("parentId")]).toEqual([null, "rider"]);
      destroy("rider");
      expect([place("hat"), actor("hat").getVariable("parentId")]).toEqual([hat, null]);
    } finally { runtime.stop(); }
  });

  it.each([["the parent first", ["cart", "rider"]], ["the child first", ["rider", "cart"]]])("keeps its place when the parent's own parent goes in the same tick, %s", async (_order, ids) => {
    const { runtime, place, destroy } = await ride();
    try {
      const hat = place("hat");
      destroy(...ids);
      expect(place("hat")).toEqual(hat);
    } finally { runtime.stop(); }
  });

  it.each([["the parent first", ["cart", "rider", "hat"]], ["the child first", ["hat", "rider", "cart"]]])("reads the place it had in its own Event Destroyed as all go in one tick, %s", async (_order, ids) => {
    const read: Record<string, unknown> = {};
    const ridden = await ride((actor) => {
      read[actor.guid] = round(actorChainWorldTransform(actor as Actor, (guid) => ridden.world.findActor(guid))!);
    });
    const { runtime, place, destroy } = ridden;
    try {
      const stood = Object.fromEntries(["cart", "rider", "hat"].map((id) => [id, place(id)]));
      destroy(...ids);
      expect(read).toEqual(stood);
    } finally { runtime.stop(); }
  });

  /** The ride with a cart three times as long as wide, a rider turned by `rider` degrees and, off its middle, a hat turned by `hat`. */
  async function longRide(rider: number, hat: number) {
    const ridden = await ride(), { actor } = ridden;
    const turn = (id: string, degrees: number) => { const [x, y, z, w] = turned(degrees); Object.assign(actor(id).transform.rotation, { x, y, z, w }); };
    Object.assign(actor("cart").transform.scale, { x: 3, y: 1, z: 1 });
    Object.assign(actor("hat").transform.position, { x: 20, y: 30, z: 0 });
    turn("rider", rider);
    turn("hat", hat);
    return ridden;
  }
  /** The actor's corners in the world, which a slant moves too. */
  const corners = ({ world, actor }: Awaited<ReturnType<typeof ride>>, id: string) => {
    let matrix = createAffineTransform();
    for (let index = 0; index < 9; index += 4) matrix[index] = 1;
    for (let current: Actor | undefined = actor(id); current; current = world.findActor(current.getVariable("parentId") as string)) {
      matrix = multiplyAffineTransforms(matrix, composeAffineTransform(current.transform, createAffineTransform()), createAffineTransform());
    }
    return Array.from(matrix, (value) => Number(value.toFixed(3)) + 0);
  };

  it.each([["an unturned rider", 0, 30], ["a rider turned by a quarter", 90, 30], ["an unturned hat", 0, 0]])("keeps all that is attached to it exactly under an unevenly scaled parent: %s", async (_name, rider, hat) => {
    const ridden = await longRide(rider, hat), { runtime, actor, destroy } = ridden;
    try {
      const stood = [corners(ridden, "rider"), corners(ridden, "hat")], { position, rotation, scale } = actor("hat").transform;
      const own = structuredClone({ position: { ...position }, rotation: { ...rotation }, scale: { ...scale } });
      destroy("cart");
      expect([corners(ridden, "rider"), corners(ridden, "hat")]).toEqual(stood);
      expect({ position: { ...position }, rotation: { ...rotation }, scale: { ...scale } }).toEqual(own);
    } finally { runtime.stop(); }
  });

  it.each([[30, 10], [45, 10], [60, 75]])("keeps the places of what is attached to it when the parent had slanted it, turned by %s and %s degrees", async (rider, hat) => {
    const ridden = await longRide(rider, hat), { runtime, actor, place, destroy } = ridden;
    try {
      const stood = [place("rider"), place("hat").position], { rotation, scale } = actor("hat").transform, own = structuredClone([{ ...rotation }, { ...scale }]);
      destroy("cart");
      expect([place("rider"), place("hat").position, actor("hat").getVariable("parentId")]).toEqual([...stood, "rider"]);
      expect([{ ...rotation }, { ...scale }]).toEqual(own);
    } finally { runtime.stop(); }
  });

  it("stands where a move of it or of its parent in the same tick took it", async () => {
    const { runtime, actor, place, destroy } = await ride();
    try {
      actor("rider").transform.position.x = -70;
      actor("cart").transform.position.y = 300;
      const moved = place("rider");
      destroy("cart");
      expect(place("rider")).toEqual(moved);
    } finally { runtime.stop(); }
  });

  it("is still attached in the parent's Event Destroyed, and stays as that leaves it", async () => {
    const seen: unknown[] = [];
    const ridden = await ride((actor) => {
      if (actor.guid !== "cart") return;
      seen.push([...ridden.world.getChildren("cart")!].map((child) => child.guid));
      ridden.actor("rider").transform.position = { x: 1, y: 2, z: 3 };
    });
    const { runtime, place, destroy } = ridden;
    try {
      const { rotation, scale } = place("rider");
      destroy("cart");
      expect(seen).toEqual([["rider"]]);
      expect(place("rider")).toEqual({ position: [1, 2, 3], rotation, scale });
    } finally { runtime.stop(); }
  });

  it("goes with it when the parent's Event Destroyed destroys it too", async () => {
    const ridden = await ride((actor) => { if (actor.guid === "cart") ridden.world.destroyActorInstance(ridden.actor("rider")); });
    const { runtime, world, place, destroy } = ridden;
    try {
      const hat = place("hat");
      destroy("cart");
      expect(world.findActor("rider")).toBeUndefined();
      expect(place("hat")).toEqual(hat);
    } finally { runtime.stop(); }
  });
});

describe.each(WORLDS)("the body of an actor whose parent is destroyed (%s)", (kind) => {
  it.each([["static", "static"], ["static", "dynamic"], ["kinematic", "dynamic"], ["dynamic", "static"], ["dynamic", "dynamic"]])("stays where it is, or goes on, a %s one under a %s one", async (motionType, parentMotion) => {
    const parent = body("parent", [100, 200], ball(kind, 5), { motionType: parentMotion, gravityScale: 0 });
    parent.transform = { position: [100, 200, 0], rotation: turned(30), scale: [2, 2, 2] };
    // 144 frames a second: most of them show a body between its last two steps.
    const lab = await physicsLab(kind, [parent, body("child", [100, 0], box(kind, 10), { motionType }, {}, { parentId: "parent" })], { fps: 144 });
    try {
      if (parentMotion === "dynamic") lab.script((ctx) => ctx.setPhysicsVelocity(lab.actor("parent"), false, { x: 300, y: 0, z: 0 }, false));
      lab.run(0.2);
      // A static child's shapes are part of a moving parent's body, so it has none of its own until the parent goes.
      const before = { ...actorChainWorldTransform(lab.actor("child"), (guid) => lab.runtime.getWorld().findActor(guid))!.position };
      const falling = motionType === "dynamic" ? { ...lab.velocity("child").linear } : { y: 0 };
      lab.script((ctx) => ctx.destroyActor(lab.actor("parent")));
      lab.run(3 / 144);
      // Up to three steps of 5 units with the parent, or of a fall of 200 units a second.
      const after = lab.at("child");
      expect([Math.abs(after.x - before.x), Math.abs(after.y - before.y)].every((way) => way < 16)).toBe(true);
      if (motionType === "dynamic") {
        expect(falling.y).toBeLessThan(-100);
        expect(lab.velocity("child").linear.y).toBeLessThan(falling.y);
        return;
      }
      lab.run(0.2);
      expect(lab.at("child")).toEqual(after);
      expect(lab.actor("child").transform.position.x).toBeCloseTo(after.x, 2);
    } finally { lab.stop(); }
  });
});
