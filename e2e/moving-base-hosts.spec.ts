import { expect, test } from "@playwright/test";
import { createActor, type SerializedActor, type SerializedComponent, type SerializedGraph } from "../packages/core/src/index";
import { expectAlike, inEveryHost, onEvent, type TestGame } from "./four-hosts";

const SECONDS = 10;
/** One that goes on at one speed, in centimetres a second: who jumps on it lands on the same spot of it. */
const BARGE = { z: 3000, speed: 300 };
const id = (n: number) => `50000000-0000-4000-8000-00000000000${n}`;

/** Where each base stands, in centimetres, and how it moves from there: `t` in seconds since it began, turned in degrees. */
const BASES = {
  Ferry: { at: [0, 0, 0], way: "{ x: 250 * Math.sin(t * 1.3), y: 0, z: 0 }", yaw: "0" },
  Lift: { at: [0, 0, 1000], way: "{ x: 0, y: 150 * Math.sin(t * 1.7), z: 0 }", yaw: "0" },
  Turntable: { at: [0, 0, 2000], way: "{ x: 0, y: 0, z: 0 }", yaw: "t * 70" },
} as const;
type Base = keyof typeof BASES;
const names = Object.keys(BASES) as Base[];

const base = (name: Base): SerializedActor => createActor(name, name, { classId: name,
  transform: { position: [...BASES[name].at], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, components: [
    { id: `${name}-body`, classId: "RigidBodyComponent", properties: { motionType: "kinematic" } },
    { id: `${name}-shape`, classId: "ColliderComponent", properties: { shape: { kind: "box", halfExtents: { x: 200, y: 20, z: 200 } } } },
  ] as SerializedComponent[] });
/** A character that no one steers, 120 cm from the middle of its base. */
const rider = (name: Base): SerializedActor => createActor(`${name} Rider`, `${name} Rider`, { classId: "Actor",
  transform: { position: [BASES[name].at[0] + 120, 112, BASES[name].at[2]], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
  components: [{ id: `${name}-walk`, classId: "MovementComponent", properties: {} }] as SerializedComponent[] });

const mover = (name: Base): SerializedGraph => onEvent("flow.event.beginPlay", `
const from = { ...${JSON.stringify({ x: BASES[name].at[0], y: BASES[name].at[1], z: BASES[name].at[2] })} };
// It stands for a second, so that its rider is on it, and then moves at once.
for (let time = -1; ; time += ctx.getDeltaSeconds()) {
  const t = Math.max(0, time), way = ${BASES[name].way};
  ctx.setActorLocation(ctx.self, { x: from.x + way.x, y: from.y + way.y, z: from.z + way.z });
  ctx.setActorRotation(ctx.self, { pitch: 0, yaw: ${BASES[name].yaw}, roll: 0 });
  await ctx.delay(0);
}`);

const barge: SerializedActor = createActor("Barge", "Barge", { classId: "Barge", transform: { position: [0, 0, BARGE.z], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, components: [
  { id: "barge-body", classId: "RigidBodyComponent", properties: { motionType: "kinematic" } },
  { id: "barge-shape", classId: "ColliderComponent", properties: { shape: { kind: "box", halfExtents: { x: 400, y: 20, z: 200 } } } },
] as SerializedComponent[] });
const jumper: SerializedActor = createActor("Jumper", "Jumper", { classId: "Actor", transform: { position: [0, 112, BARGE.z], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
  components: [{ id: "jumper-walk", classId: "MovementComponent", properties: {} }] as SerializedComponent[] });
const sail = onEvent("flow.event.tick", `const p = ctx.getActorWorldLocation(ctx.self); ctx.setActorLocation(ctx.self, { x: p.x + ${BARGE.speed} * ctx.getDeltaSeconds(), y: p.y, z: p.z });`);
/** Jumps again and again, each time a few frames after it landed, and says how far from the spot it landed at most. */
const jumps = onEvent("flow.event.beginPlay", `
const named = (name) => ctx.getAllActorsOfClass("Actor").find((actor) => ctx.getActorName(actor) === name);
const barge = named("Barge"), jumper = named("Jumper"), walk = jumper.components.find((part) => part.classId === "MovementComponent");
const spot = () => ctx.getActorWorldLocation(jumper).x - ctx.getActorWorldLocation(barge).x;
await ctx.delay(1);
let most = 0, slowest = 9999;
for (let jump = 0; jump < 6; jump++) {
  for (let frame = 0; frame < 3 + jump; frame++) await ctx.delay(0);
  const from = spot();
  ctx.callComponentFunction(walk, "jumpMovement", {});
  do { await ctx.delay(0); } while (walk.getVariable("isGrounded"));
  while (!walk.getVariable("isGrounded")) { slowest = Math.min(slowest, walk.getVariable("speed")); await ctx.delay(0); }
  most = Math.max(most, Math.abs(spot() - from));
}
say("jumped", { lands: most < 15, keeps: Math.abs(slowest - ${BARGE.speed}) < 15 });`);

/**
 * Each frame, before the bases move on: where every rider stands on its base, in that one's own axes, and what it has
 * under it. It begins first and waits frame by frame as they do, so it goes before them in each.
 */
const watcher = onEvent("flow.event.beginPlay", `
const named = (name) => ctx.getAllActorsOfClass("Actor").find((actor) => ctx.getActorName(actor) === name);
const pairs = ${JSON.stringify(names)}.map((name) => [name, named(name), named(name + " Rider")]);
const stand = ([name, base, rider]) => {
  const b = ctx.getActorWorldLocation(base), r = ctx.getActorWorldLocation(rider), yaw = ctx.getActorWorldRotation(base).yaw, a = yaw * Math.PI / 180;
  const x = r.x - b.x, z = r.z - b.z, turned = ctx.getActorWorldRotation(rider).yaw - yaw;
  return { x: x * Math.cos(a) - z * Math.sin(a), y: r.y - b.y, z: x * Math.sin(a) + z * Math.cos(a), turned: turned - 360 * Math.round(turned / 360), on: ctx.getMovementBase(rider).actor === base };
};
for (let t = 0; t < 0.8; t += ctx.getDeltaSeconds()) await ctx.delay(0);
const first = pairs.map(stand), worst = pairs.map(() => ({ strayed: 0, turned: 0, off: 0 })), far = pairs.map(() => 0);
for (let t = 0; t < ${SECONDS}; t += ctx.getDeltaSeconds()) {
  pairs.forEach((pair, n) => {
    const now = stand(pair), was = first[n], at = ctx.getActorWorldLocation(pair[2]);
    worst[n].strayed = Math.max(worst[n].strayed, Math.hypot(now.x - was.x, now.y - was.y, now.z - was.z));
    worst[n].turned = Math.max(worst[n].turned, Math.abs(now.turned - was.turned));
    if (!now.on) worst[n].off++;
    far[n] = Math.max(far[n], Math.hypot(at.x - 120, at.y - 111, at.z - pair[1].transform.position.z));
  });
  await ctx.delay(0);
}
say("stood", Object.fromEntries(pairs.map(([name], n) => [name, { at: [first[n].x, first[n].y, first[n].z].map((value) => Math.round(value)), still: worst[n].strayed < 1, faces: worst[n].turned < 1, off: worst[n].off, moved: far[n] > 100 }])));`);

const game: TestGame = {
  classes: { ...Object.fromEntries(names.map((name, n) => [name, { guid: id(n + 1), graph: mover(name) }])), Watcher: { guid: id(4), graph: watcher },
    Barge: { guid: id(5), graph: sail }, Jumps: { guid: id(6), graph: jumps } },
  actors: [createActor("watcher", "Watcher", { classId: "Watcher" }), ...names.flatMap((name) => [base(name), rider(name)]),
    barge, jumper, createActor("jumps", "Jumps", { classId: "Jumps" })],
};

test("a ferry, a lift and a turntable carry who stands on them, and a barge who jumps, alike in Play, a Preview Build and both packages", async ({ page }) => {
  test.setTimeout(300_000);
  const found = await inEveryHost(page, game, async (host) => {
    await expect(host.said("stood"), host.name).toBeVisible({ timeout: 60_000 });
    await expect(host.said("jumped"), host.name).toBeVisible({ timeout: 60_000 });
    const read = async (key: string) => JSON.parse((await host.said(key).innerText()).replace(`${key}: `, "")) as object;
    return { ...await read("stood"), jumped: await read("jumped") };
  });
  // For ten seconds each stays within a centimetre and a degree of where it stood on its base.
  const stood = { at: [120, 111, 0], still: true, faces: true, off: 0, moved: true };
  // And one that jumps on a barge lands where it jumped, with the barge's speed all the way.
  expect(found.Play).toEqual({ Ferry: stood, Lift: stood, Turntable: stood, jumped: { lands: true, keeps: true } });
  expectAlike(found);
});
