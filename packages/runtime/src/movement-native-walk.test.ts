import { describe, expect, it } from "vitest";
import { createDefaultTilemapPayload, normalizeTilesetPayload, setTile, type TilemapPayload } from "@haptic/assets";
import type { CommandMessage } from "@haptic/bridge";
import { createActor, createDefaultSceneSettings, UNITS_PER_METRE, type SerializedActor, type SerializedComponent } from "@haptic/core";
import { createInProcessRuntime } from "./driver";
import type { CompiledScript } from "./script-host";

/**
 * Movement without a Rigid Body (the character controller path) on the native backends, Havok in 3D and Rapier in 2D,
 * through a Play session: walking speed, ground and collisions as the Movement page documents them.
 */
const M = UNITS_PER_METRE;
const IDENTITY = [0, 0, 0, 1] as [number, number, number, number];
type Kind = "2d" | "3d";

const box = (kind: Kind, hx: number, hy: number, hz = hx) =>
  kind === "2d" ? { kind: "box2d", halfExtents: { x: hx, y: hy } } : { kind: "box", halfExtents: { x: hx, y: hy, z: hz } };

function solid(id: string, kind: Kind, position: [number, number, number], hx: number, hy: number, rotation = IDENTITY): SerializedActor {
  return createActor(id, id, {
    transform: { position, rotation, scale: [1, 1, 1] },
    components: [
      { id: `${id}-body`, classId: "RigidBodyComponent", properties: { motionType: "static" } },
      { id: `${id}-collider`, classId: "ColliderComponent", properties: { shape: box(kind, hx, hy, kind === "3d" ? 5 * M : hx) } },
    ] as SerializedComponent[],
  });
}

/**
 * A static slope whose surface rises by `degrees` along +X (negative falls) from the point (`x`, `y`) metres, over
 * `run` metres of ground; `run` also reaches back when `both`.
 */
function slope(id: string, kind: Kind, degrees: number, x: number, y: number, run: number, both = false): SerializedActor {
  const angle = (degrees * Math.PI) / 180, half = 0.1;
  const from = both ? -run : 0, middle = (from + run) / 2;
  return solid(id, kind,
    [(x + middle + Math.sin(angle) * half) * M, (y + middle * Math.tan(angle) - Math.cos(angle) * half) * M, 0],
    ((run - from) / 2 / Math.cos(angle)) * M, half * M, [0, 0, Math.sin(angle / 2), Math.cos(angle / 2)]);
}

/** Where the default capsule stands on a slope that passes through the origin, 1 cm of skin included. */
const standOn = (degrees: number, x = 0): [number, number, number] => {
  const angle = (degrees * Math.PI) / 180;
  return [x * M, (x * Math.tan(angle) + 0.5 + 0.41 / Math.cos(angle)) * M, 0];
};

/** A rotation about Z, counterclockwise in degrees. */
const turned = (degrees: number): [number, number, number, number] =>
  [0, 0, Math.sin((degrees * Math.PI) / 360), Math.cos((degrees * Math.PI) / 360)];

/**
 * The walker: from tick `start` it holds Set Movement Input toward `input` (and Jump on each of the `jumpAt` ticks),
 * and records each tick's location, Movement speed and grounded state, and each Landed and Left Ground event. `each`
 * is script that also runs every tick.
 */
function walkerScript(start: number, jumpAt: number | number[] = -1, input = { x: 1, y: 0, z: 0 }, each = ""): CompiledScript {
  const body = `
    const rec = globalThis.__walk; const frame = rec.frame = (rec.frame ?? 0) + 1;
    const motor = ctx.self.components.find((c) => c.classId === "MovementComponent");
    if (frame >= ${start}) ctx.callComponentFunction(motor, "setMovementInput", { direction: ${JSON.stringify(input)} });
    if (${JSON.stringify([jumpAt].flat())}.includes(frame)) ctx.callComponentFunction(motor, "jumpMovement", {});
    ${each}
    rec.track.push({ x: ctx.self.transform.position.x, y: ctx.self.transform.position.y, z: ctx.self.transform.position.z, speed: motor.getVariable("speed"), grounded: motor.getVariable("isGrounded"), moving: motor.getVariable("isMoving") });`;
  return {
    assetGuid: "Walker-asset", classId: "Walker", parentClassId: "Actor", anchors: [],
    source: `export function onTick(ctx) { ${body} }
      export function landed() { globalThis.__walk.events.push("landed at " + globalThis.__walk.frame); }
      export function left() { globalThis.__walk.events.push("left the ground at " + globalThis.__walk.frame); }`,
    entryPoints: [
      { name: "onTick", event: "onTick", isAsync: false },
      { name: "landed", event: "onMovementLanded", isAsync: false, componentId: "motor" },
      { name: "left", event: "onMovementLeftGround", isAsync: false, componentId: "motor" },
    ],
  } as CompiledScript;
}

type Sample = { x: number; y: number; z: number; speed: number; grounded: boolean; moving: boolean };
type Walk = { track: Sample[]; events: string[]; frame?: number };

async function record(kind: Kind, scene: SerializedActor[], walker: [number, number, number], ticks: number,
  { start = 5, jumpAt = -1 as number | number[], scripts = [] as CompiledScript[], input = { x: 1, y: 0, z: 0 }, motor = {} as Record<string, unknown>, each = "", rotation = IDENTITY, scale = [1, 1, 1] as [number, number, number], components = [] as SerializedComponent[], content = {} as Partial<Parameters<typeof createInProcessRuntime>[0]> } = {}): Promise<Walk> {
  const rec: Walk = { track: [], events: [] };
  (globalThis as { __walk?: unknown }).__walk = rec;
  const commands: CommandMessage[] = [];
  const runtime = createInProcessRuntime({
    ...content, seed: 1, physicsWorld: kind, dt: 1 / 60, onCommand: (command) => commands.push(command),
    playScene: {
      name: "Walk", viewportMode: kind, folders: [],
      settings: { ...createDefaultSceneSettings(), physicsWorld: kind, gravity: [0, -9.81 * M, 0] },
      actors: [...scene, createActor("walker", "walker", {
        classId: "Walker", transform: { position: walker, rotation, scale },
        components: [{ id: "motor", classId: "MovementComponent", properties: motor }, ...components] as SerializedComponent[],
      })],
    },
  });
  await runtime.loadScripts([walkerScript(start, jumpAt, input, each), ...scripts]);
  await runtime.realizePlayWorld();
  await runtime.loadPhysics();
  runtime.start();
  try {
    for (let i = 0; i < ticks; i++) runtime.tick();
  } finally { runtime.stop(); }
  return rec;
}

const walk = async (kind: Kind, scene: SerializedActor[], walker: [number, number, number], ticks: number, start = 5, jumpAt = -1, scripts: CompiledScript[] = []) =>
  (await record(kind, scene, walker, ticks, { start, jumpAt, scripts })).track;

const FLOOR_Y = -0.5 * M;
/** A static box whose top is y = 0, from x = `from` to `to` metres. */
const ground = (id: string, kind: Kind, from: number, to: number) =>
  solid(id, kind, [((from + to) / 2) * M, FLOOR_Y, 0], ((to - from) / 2) * M, 0.5 * M);
/** Standing height of the default capsule (Height 180) on y = 0, with the 1 cm skin. */
const STAND: [number, number, number] = [0, 0.92 * M, 0];

/**
 * Every tick in `samples` moves at the documented Max Speed (500): its Speed reads 500 and the walker covers
 * 500 cm/s × the ticks between the first and last sample (1/60 s each).
 */
function expectFullSpeed(samples: Sample[]): void {
  expect(samples.length).toBeGreaterThan(20);
  expect(samples.filter((sample) => Math.abs(sample.speed - 500) > 0.5)).toEqual([]);
  expect(samples.at(-1)!.x - samples[0]!.x).toBeCloseTo(((samples.length - 1) * 500) / 60, 0);
}

describe.each(["3d", "2d"] as const)("Movement without a Rigid Body on the native %s backend", (kind) => {
  it("walks along long flat ground at Max Speed and never stalls", async () => {
    const track = await walk(kind, [ground("floor", kind, -50, 50)], STAND, 150);
    // Input from tick 5, full speed 10 ticks later (Acceleration 3000).
    expectFullSpeed(track.slice(20));
    expect(track.slice(20).every((sample) => sample.grounded && Math.abs(sample.y - track[19]!.y) < 0.1)).toBe(true);
  });

  // The starter Mannequin's shape: the actor's origin at its feet and a capsule Collider lifted by half its height.
  const feetCapsule = (id: string, sourceId?: string): SerializedComponent => ({
    id, ...(sourceId ? { sourceId } : {}), classId: "ColliderComponent",
    properties: { shape: { kind: kind === "2d" ? "capsule2d" : "capsule", radius: 0.3 * M, halfHeight: 0.6 * M } },
    transform: { position: [0, 0.9 * M, 0], rotation: IDENTITY, scale: [1, 1, 1] },
  } as SerializedComponent);

  it.each([
    ["its own id", "capsule", feetCapsule("capsule")],
    ["the id of the Class component it comes from", "class-capsule", feetCapsule("capsule", "class-capsule")],
  ])("stands with its origin on the ground on the capsule Collider that Movement names by %s", async (_, colliderComponentId, capsule) => {
    const { track } = await record(kind, [ground("floor", kind, -50, 50)], [0, 2, 0], 150, { motor: { colliderComponentId }, components: [capsule] });
    // The feet rest on y = 0 with the 1 cm skin; Movement's own capsule (Height 180, centred) would rest at 92.
    expect(track[19]!.grounded).toBe(true);
    expect(track[19]!.y).toBeGreaterThan(0.5);
    expect(track[19]!.y).toBeLessThan(2.5);
    expectFullSpeed(track.slice(20));
    expect(track.slice(20).every((sample) => sample.grounded && Math.abs(sample.y - track[19]!.y) < 0.1)).toBe(true);
  });

  it("is stopped by a wall at the radius of the Collider it names, and by a ceiling at its height, both scaled with the actor", async () => {
    // Scale 2: radius 60 and height 360 from the feet, where Movement's own capsule is 40 wide and reaches 90 up.
    const scene = [ground("floor", kind, -50, 50), solid("wall", kind, [5.5 * M, 2 * M, 0], 0.5 * M, 2 * M)];
    const { track } = await record(kind, scene, [0, 0.5 * M, 0], 150, { motor: { colliderComponentId: "capsule" }, components: [feetCapsule("capsule")], scale: [2, 2, 2] });
    // The wall's face is x = 500: the capsule's side stops 60 short of it, with the skin.
    expect(track.at(-1)!.x).toBeGreaterThan(437);
    expect(track.at(-1)!.x).toBeLessThan(440.5);
    const low = await record(kind, [ground("floor", kind, -50, 50), solid("ceiling", kind, [5 * M, 3.2 * M, 0], 2 * M, 0.2 * M)], [0, 0.5 * M, 0], 150,
      { motor: { colliderComponentId: "capsule" }, components: [feetCapsule("capsule")], scale: [2, 2, 2] });
    // The ceiling's underside is y = 300, lower than the 360 the capsule stands tall: it cannot walk under it.
    expect(low.track.at(-1)!.x).toBeLessThan(3 * M - 55);
  });

  it("falls back to its own Radius and Height when the Collider it names is gone or is no capsule", async () => {
    const box = { id: "box", classId: "ColliderComponent", properties: { shape: kind === "2d" ? { kind: "box2d", halfExtents: { x: 10, y: 10 } } : { kind: "box", halfExtents: { x: 10, y: 10, z: 10 } } } } as SerializedComponent;
    for (const [colliderComponentId, components] of [["gone", []], ["box", [box]]] as const) {
      const { track } = await record(kind, [ground("floor", kind, -50, 50)], STAND, 60, { motor: { colliderComponentId }, components: [...components] });
      expect(track.at(-1)!.grounded).toBe(true);
      expect(Math.abs(track.at(-1)!.y - 91.5)).toBeLessThan(1);
    }
  });

  it("walks at Max Speed from a start on a platform's edge", async () => {
    const track = await walk(kind, [ground("floor", kind, -0.2, 30)], STAND, 120);
    expectFullSpeed(track.slice(20));
  });

  it("walks at Max Speed again once it lands from a jump", async () => {
    const track = await walk(kind, [ground("floor", kind, -50, 50)], STAND, 200, 5, 40);
    const leftAt = track.findIndex((sample, index) => index > 40 && !sample.grounded);
    const landedAt = track.findIndex((sample, index) => index > leftAt && sample.grounded);
    expect(leftAt).toBeGreaterThan(0);
    expect(landedAt).toBeGreaterThan(leftAt);
    expectFullSpeed(track.slice(landedAt + 1));
  });

  it("walks at Max Speed over the seams between floor pieces", async () => {
    // Two long pieces meeting at x = 2 m, then 1 m tiles from x = 6 m.
    const tiles = Array.from({ length: 20 }, (_, index) => ground(`tile${index}`, kind, 6 + index, 7 + index));
    const track = await walk(kind, [ground("left", kind, -10, 2), ground("right", kind, 2, 6), ...tiles], STAND, 240);
    // It crosses x = 2 m and walks well over the tiles.
    expect(track.at(-1)!.x).toBeGreaterThan(15 * M);
    expectFullSpeed(track.slice(20));
  });
});

describe.each(["3d", "2d"] as const)("Movement without a Rigid Body walking into a wall on the native %s backend", (kind) => {
  it("stops at the wall and runs no Event On Hit on it, as the Movement page says", async () => {
    const hits: string[] = [];
    (globalThis as { __wallHits?: string[] }).__wallHits = hits;
    // The wall's Event On Hit, bound to its Collider as the graph compiler binds it.
    const wallScript = {
      assetGuid: "Wall-asset", classId: "Wall", parentClassId: "Actor", anchors: [],
      source: "export function onHit(ctx) { globalThis.__wallHits.push(ctx.args.otherActor?.guid ?? '?'); }",
      entryPoints: [{ name: "onHit", event: "onHit", isAsync: false, componentId: "wall-collider" }],
    } as CompiledScript;
    const wall = { ...solid("wall", kind, [3 * M, 1 * M, 0], 0.5 * M, 1 * M), classId: "Wall" };
    const track = await walk(kind, [ground("floor", kind, -10, 10), wall], STAND, 120, 5, -1, [wallScript]);
    // Stopped by the wall's face at 2.5 m, the capsule's 40 cm radius short of it.
    expect(track.at(-1)!.x).toBeGreaterThan(2 * M);
    expect(track.at(-1)!.x).toBeLessThan(2.2 * M);
    // Held there, it reads as still.
    expect(track.slice(-30).filter((sample) => sample.speed > 0.01 || !sample.grounded)).toEqual([]);
    expect(hits).toEqual([]);
  });

  it("reads as standing still, without starting and stopping again, while it jumps against the wall", async () => {
    // 200 m from the origin, where a position rounds to a hundredth of a millimetre and more.
    const at = 200, wall = solid("wall", kind, [(at + 3.513) * M, 3 * M, 0], 0.5 * M, 3 * M);
    const { track } = await record(kind, [ground("floor", kind, at - 10, at + 10), wall], [at * M, STAND[1], 0], 240, { jumpAt: [100, 170] });
    // It is at the wall well before the first jump, and jumps twice there.
    const held = track.slice(90);
    expect(Math.max(...held.map((sample) => sample.y))).toBeGreaterThan(2 * M);
    expect(held.filter((sample) => sample.moving).map((sample) => sample.speed)).toEqual([]);
  });
});

describe.each(["3d", "2d"] as const)("Movement without a Rigid Body that is launched or placed in the air on the native %s backend", (kind) => {
  const LAUNCH = 1225;
  const apex = async (jumpAt: number, launchAt: number) => {
    const { track } = await record(kind, [ground("floor", kind, -10, 10)], STAND, 200, {
      start: Infinity, jumpAt, each: `if (frame === ${launchAt}) ctx.callComponentFunction(motor, "addMovementVelocity", { velocity: { x: 0, y: ${LAUNCH}, z: 0 } });`,
    });
    return Math.max(...track.map((sample) => sample.y)) - STAND[1];
  };

  it("keeps the height of a launch that is faster than a jump when Jump is pressed with it or just after it", async () => {
    const launched = await apex(-1, 30);
    // 12.25 m/s upward reach 7.6 m, a jump at the default 6 m/s 1.8 m.
    expect(launched).toBeGreaterThan(7 * M);
    expect(await apex(30, 30)).toBeCloseTo(launched, 0);
    expect(await apex(33, 30)).toBeCloseTo(launched, 0);
    // A jump alone is still one.
    const jumped = await apex(30, 1000);
    expect(jumped).toBeGreaterThan(1.7 * M);
    expect(jumped).toBeLessThan(1.9 * M);
  });

  // Coyote Time is 6 ticks: a jump on the tick of the Teleport or a few after it is within it.
  it.each([
    ["its capsule", 60, true], ["its capsule", 63, true], ["its capsule", 60, false], ["its capsule", 63, false], ["a Dynamic Rigid Body", 60, true], ["a Dynamic Rigid Body", 63, false],
  ] as const)("does not jump in the air where a Teleport put it, moved by %s, with Jump on tick %i of the Teleport on 60 and Reset Velocity %s", async (body, jumpAt, reset) => {
    const { track, events } = await record(kind, [ground("floor", kind, -10, 10)], STAND, 75, {
      start: Infinity, jumpAt, each: `if (frame === 60) ctx.teleportActor(ctx.self, { x: 0, y: ${10 * M}, z: 0 }, { pitch: 0, yaw: 0, roll: 0 }, ${reset})`,
      components: body === "its capsule" ? [] : [{ id: "body", classId: "RigidBodyComponent", properties: { motionType: "dynamic", mass: 1 } }] as SerializedComponent[],
    });
    expect(track[58]!.grounded).toBe(true);
    expect(Math.max(...track.map(({ y }) => y))).toBeLessThan(10.01 * M);
    expect(track.at(-1)!.y).toBeGreaterThan(9 * M);
    expect(events.filter((event) => event.startsWith("landed"))).toHaveLength(1);
  });

  it("jumps from the ground where a Teleport put it, with Jump on the same tick", async () => {
    const { track } = await record(kind, [ground("floor", kind, -10, 10)], STAND, 90, {
      start: Infinity, jumpAt: 60, motor: { jumpBufferTime: 0 }, each: `if (frame === 60) ctx.teleportActor(ctx.self, { x: ${3 * M}, y: ${STAND[1]}, z: 0 }, { pitch: 0, yaw: 0, roll: 0 }, false)`,
    });
    expect(Math.max(...track.slice(60).map(({ y }) => y)) - STAND[1]).toBeGreaterThan(1.5 * M);
  });

  it.each([[true, 0], [false, 1]])("falls on from a Teleport with Reset Velocity %s at %s times its speed", async (reset, kept) => {
    const { track } = await record(kind, [ground("floor", kind, -10, 10)], [0, 50 * M, 0], 80, {
      start: Infinity, each: `if (frame === 60) ctx.teleportActor(ctx.self, { x: 0, y: ${40 * M}, z: 0 }, { pitch: 0, yaw: 0, roll: 0 }, ${reset});`,
    });
    // The track holds each frame's place as its tick began, and the new place in frame 60's. It fell for a second: 9.8 m/s, 16 cm a tick.
    const before = track[57]!.y - track[58]!.y, after = track[60]!.y - track[61]!.y;
    expect(before).toBeGreaterThan(15);
    expect(after).toBeGreaterThan(kept * before - 1);
    expect(after).toBeLessThan(kept * before + 1.5);
  });
});

/** The samples off the ground, and the events that a run which never leaves it must not have after it first landed. */
const airborne = (walked: Walk, from: number) => ({
  samples: walked.track.slice(from).filter((sample) => !sample.grounded),
  events: walked.events.filter((event) => Number(event.split(" ").at(-1)) > from),
});
const NEVER = { samples: [], events: [] };

describe.each(["3d", "2d"] as const)("Movement without a Rigid Body on slopes on the native %s backend", (kind) => {
  it.each([
    [20, 1], [20, -1], [40, 1], [40, -1],
    // Just under the default Max Slope Angle of 50 degrees.
    [49, 1], [49, -1],
  ])("keeps Max Speed across the ground on a %s degree slope running %s, always grounded", async (degrees, direction) => {
    const walked = await record(kind, [slope("slope", kind, degrees * direction, 0, 0, 20, true)], standOn(degrees * direction), 120);
    expectFullSpeed(walked.track.slice(20));
    expect(airborne(walked, 5)).toEqual(NEVER);
    // Every tick follows the surface, to within the skin.
    for (const { x, y } of walked.track.slice(20)) expect(Math.abs(y - standOn(degrees * direction, x / M)[1])).toBeLessThan(1);
  });

  it.each([
    // The pieces' edges are within the skin of the walker, and seen from it they are some degrees steeper than the slope.
    [49, 0.16, {}], [50, 0.32, {}], [45, 0.32, { maxSlopeAngle: 45 }],
    // Havok rounds a box's edges by 1.5 cm, so in 3D the smallest walkers stand in real grooves.
    kind === "2d" ? [47, 0.16, { radius: 5, height: 14, maxSpeed: 100 }] : [45, 0.16, { radius: 12, height: 40, maxSpeed: 200 }],
  ] as Array<[number, number, { radius?: number; height?: number; maxSpeed?: number; maxSlopeAngle?: number }]>)("keeps Max Speed on a %s degree slope made of pieces %s m long, with %j", async (degrees, tile, motor) => {
    const { radius = 40, height = 180, maxSpeed = 500 } = motor, angle = (degrees * Math.PI) / 180, skin = Math.min(1, radius / 10);
    const pieces = Array.from({ length: Math.ceil((maxSpeed * 2.2) / 100 / tile) + 8 }, (_, index) => {
      const x = (index - 6) * tile;
      return slope(`piece${index}`, kind, degrees, x, x * Math.tan(angle), tile);
    });
    const walked = await record(kind, pieces, [0, height / 2 - radius + (radius + skin) / Math.cos(angle), 0], 120, { motor });
    expect(walked.track.slice(20).filter((sample) => Math.abs(sample.speed - maxSpeed) > 1)).toEqual([]);
    expect(airborne(walked, 5)).toEqual(NEVER);
  });

  it.each([20, -30, 40])("keeps Max Speed and the ground on a %s degree slope while a script sets the actor's rotation every tick", async (degrees) => {
    const walked = await record(kind, [slope("slope", kind, degrees, 0, 0, 20, true)], standOn(degrees), 120,
      { each: `ctx.setActorRotationPYR(ctx.self, 0, ${kind === "3d" ? "frame * 2" : 0}, 0);` });
    expectFullSpeed(walked.track.slice(20));
    expect(airborne(walked, 5)).toEqual(NEVER);
  });

  it("stays on the ground at 1000 cm/s down a uniform slope, wherever the ticks fall on it", async () => {
    for (const x of [0, 0.13, 0.27, 0.39, 0.51, 0.68, 0.77, 0.93]) {
      const walked = await record(kind, [slope("slope", kind, -36.97, 0, 0, 40, true)], standOn(-36.97, x), 150, { motor: { maxSpeed: 1000 } });
      expect(walked.track.slice(40).filter((sample) => Math.abs(sample.speed - 1000) > 0.5)).toEqual([]);
      expect(airborne(walked, 5)).toEqual(NEVER);
    }
  });

  it("stays on the ground down a slope that falls away further each tick than Ground Snap Distance", async () => {
    // 1000 cm/s down 40 degrees falls 14 cm a tick; the snap is 10 cm.
    const walked = await record(kind, [slope("slope", kind, -40, 0, 0, 40, true)], standOn(-40), 120, { motor: { maxSpeed: 1000 } });
    expect(walked.track.slice(40).filter((sample) => Math.abs(sample.speed - 1000) > 0.5)).toEqual([]);
    expect(airborne(walked, 5)).toEqual(NEVER);
  });

  it.each([20, 40])("runs over a %s degree hill at Max Speed: no launch at its crest, no stall at its foot", async (degrees) => {
    const height = 3 * Math.tan((degrees * Math.PI) / 180);
    const walked = await record(kind, [
      ground("floor", kind, -10, 30), slope("up", kind, degrees, 2, 0, 3), slope("down", kind, -degrees, 8, height, 3),
      solid("top", kind, [6.5 * M, (height - 0.1) * M, 0], 1.5 * M, 0.1 * M),
    ], STAND, 180);
    expectFullSpeed(walked.track.slice(20));
    expect(airborne(walked, 5)).toEqual(NEVER);
    // It ran over the top (90 cm of half height and 1 cm of skin above it) and down to the floor again.
    const top = walked.track.filter((sample) => sample.x > 5.6 * M && sample.x < 7.4 * M);
    expect(top.length).toBeGreaterThan(15);
    for (const sample of top) expect(Math.abs(sample.y - (height + 0.91) * M)).toBeLessThan(0.5);
    expect(walked.track.at(-1)!.x).toBeGreaterThan(12 * M);
    expect(Math.abs(walked.track.at(-1)!.y - 0.91 * M)).toBeLessThan(0.5);
  });

  it("stays on the ground at 2000 cm/s over the ridge from a 40 to a -20 degree slope, wherever the ticks fall on it", async () => {
    // A tick can end 28 cm higher than the ridge and more over the far slope: it comes down what it climbed and more.
    const top = 3 * Math.tan((40 * Math.PI) / 180);
    for (let start = 0; start < 32; start += 8) {
      const walked = await record(kind, [slope("up", kind, 40, 0, 0, 3, true), slope("ridge", kind, 40, -12, -4 * top, 9), slope("down", kind, -20, 3, top, 14)],
        standOn(40, -9 + start / M), 55, { motor: { maxSpeed: 2000, acceleration: 30000 } });
      expect(airborne(walked, 5)).toEqual(NEVER);
      expect(walked.track.at(-1)!.x).toBeGreaterThan(5 * M);
    }
  });

  it("runs both ways through a sloped tunnel hardly taller than the character", async () => {
    // The ceiling is parallel to the slope and clears the capsule's top by 3 cm.
    const angle = (40 * Math.PI) / 180, clear = 1 + (0.41 + 0.43) / Math.cos(angle) + 0.2 / Math.cos(angle);
    for (const direction of [1, -1]) {
      const walked = await record(kind, [slope("floor", kind, 40 * direction, 0, 0, 20, true), slope("ceiling", kind, 40 * direction, 0, clear, 20, true)],
        standOn(40 * direction), 100);
      expectFullSpeed(walked.track.slice(20));
      expect(airborne(walked, 5)).toEqual(NEVER);
    }
  });

  it("stands still on a slope, and lands on one without being kicked down it", async () => {
    const standing = await record(kind, [slope("slope", kind, 40, 0, 0, 20, true)], standOn(40), 90, { start: Infinity });
    expect(Math.abs(standing.track.at(-1)!.x - standing.track[10]!.x)).toBeLessThan(0.05);
    expect(airborne(standing, 5)).toEqual(NEVER);
    const [x, y, z] = standOn(40);
    const dropped = await record(kind, [slope("slope", kind, 40, 0, 0, 20, true)], [x, y + 2 * M, z], 90, { start: Infinity });
    expect(dropped.track.at(-1)!.grounded).toBe(true);
    expect(Math.max(...dropped.track.map((sample) => sample.speed))).toBeLessThan(0.05);
    expect(Math.abs(dropped.track.at(-1)!.x)).toBeLessThan(0.05);
  });

  it.each([51, 60, 75])("is stopped at the foot of a %s degree slope, which is steeper than Max Slope Angle", async (degrees) => {
    const walked = await record(kind, [ground("floor", kind, -10, 30), slope("slope", kind, degrees, 2, 0, 4)], STAND, 240);
    const pressed = walked.track.slice(60);
    expect(pressed.filter((sample) => sample.x > 2 * M || Math.abs(sample.y - 0.91 * M) > 0.5)).toEqual([]);
    expect(pressed.at(-1)!.x).toBeGreaterThan(1.5 * M);
    expect(airborne(walked, 5)).toEqual(NEVER);
  });

  it("is stopped by a wall at the top of a slope and does not climb it", async () => {
    const wall = solid("wall", kind, [3 * M, 3 * M, 0], 0.5 * M, 4 * M);
    const walked = await record(kind, [slope("slope", kind, 30, 0, 0, 10, true), wall], standOn(30), 120);
    // The wall's face is at 2.5 m, the capsule 41 cm short of it.
    const [, y] = standOn(30, 2.09);
    const pressed = walked.track.slice(-60);
    for (const sample of pressed) {
      expect(Math.abs(sample.x - 2.09 * M)).toBeLessThan(0.5);
      expect(Math.abs(sample.y - y)).toBeLessThan(0.5);
      expect(sample.speed).toBeLessThan(0.5);
    }
    expect(airborne(walked, 5)).toEqual(NEVER);
  });

  it("runs off the end of a ramp without being launched by its climb", async () => {
    const walked = await record(kind, [slope("ramp", kind, 30, -4, 0, 4)], [-2 * M, standOn(30, 2)[1], 0], 60);
    const left = walked.track.findIndex((sample, index) => index > 10 && !sample.grounded);
    expect(left).toBeGreaterThan(10);
    const fall = walked.track.slice(left - 1);
    expect(fall.length).toBeGreaterThan(5);
    fall.slice(1).forEach((sample, index) => expect(sample.y).toBeLessThan(fall[index]!.y));
    expect(walked.events.filter((event) => event.startsWith("left"))).toHaveLength(1);
  });

  it.each([
    // The jump starts at the root of 600 squared plus the climb, 500 tan(degrees) cm/s, squared. Over the slope that
    // is u = 7.417, 5.211 or 4.267 cm a tick, so it gains u k - 0.13625 k (k + 1) cm in k ticks: it is back on the
    // slope after u / 0.13625 - 1 ticks.
    [20, 53.4, 97.3], [40, 37.2, 47.2], [49, 30.3, 31.3],
    // Ground that falls 8.333 tan(30) cm a tick takes nothing from the jump: u = 10 + 4.811.
    [-30, 107.7, 395.1],
  ])("jumps while it runs on a %s degree slope, lands %s ticks later and can jump again", async (degrees, airtime, height) => {
    const again = 60 + Math.ceil(airtime);
    const { track, events } = await record(kind, [slope("slope", kind, degrees, 0, 0, 60, true)], standOn(degrees), again + Math.ceil(airtime) + 30, { jumpAt: [40, again] });
    const at = events.map((event) => Number(event.split(" ").at(-1)));
    expect(events.map((event) => event.split(" ")[0])).toEqual(["landed", "left", "landed", "left", "landed"]);
    expect(at[1]).toBe(40);
    expect(at[3]).toBe(again);
    for (const [left, landed] of [[at[1]!, at[2]!], [at[3]!, at[4]!]]) {
      expect(landed - left).toBeGreaterThanOrEqual(Math.floor(airtime) - 1);
      expect(landed - left).toBeLessThanOrEqual(Math.ceil(airtime) + 1);
    }
    expect(track.slice(20).filter((sample) => Math.abs(sample.speed - 500) > 0.5)).toEqual([]);
    const above = track.map(({ x, y }) => y - standOn(degrees, x / M)[1]);
    for (const gap of above.slice(at[4]! + 1)) expect(Math.abs(gap)).toBeLessThan(0.5);
    expect(Math.max(...above.slice(at[1]!, at[2]!))).toBeCloseTo(height, 0);
  });

  it.each([
    // From the root of 600 squared plus the climb squared: 627.0, 781.0 and 1081.7 cm/s, less 16.35 a tick.
    [20, 500, 195.2], [45, 500, 304.4], [45, 900, 587.4],
  ])("jumps off the top of a %s degree ramp at %s cm/s by %s cm, not by the whole speed of its climb", async (degrees, maxSpeed, height) => {
    const top = 3 * Math.tan((degrees * Math.PI) / 180);
    const { track } = await record(kind, [ground("floor", kind, -20, 1), slope("ramp", kind, degrees, 1, 0, 3), solid("top", kind, [24 * M, (top - 0.5) * M, 0], 20 * M, 0.5 * M)],
      [-3 * M, STAND[1], 0], 160, {
        motor: { maxSpeed },
        each: `if (ctx.self.transform.position.x > ${3.6 * M} && !rec.jumped) { rec.jumped = true; ctx.callComponentFunction(motor, "jumpMovement", {}); }`,
      });
    const from = track.find(({ x }) => x > 3.6 * M)!;
    expect(Math.abs(Math.max(...track.map(({ y }) => y)) - from.y - height)).toBeLessThan(1);
  });

  it.each([55, 65, 80])("does not climb a %s degree slope that it falls on and presses into", async (degrees) => {
    // With full Air Control its acceleration toward the slope is more than gravity.
    const { track } = await record(kind, [slope("steep", kind, degrees, 0, 0, 4, true)], [0, standOn(degrees)[1] + 1 * M, 0], 150, { start: 1, motor: { airControl: 1 } });
    expect(track.filter(({ y, grounded }, tick) => grounded || (tick > 0 && y > track[tick - 1]!.y))).toEqual([]);
    // It keeps sliding down.
    expect(track[60]!.y - track[149]!.y).toBeGreaterThan(30);
  });

  it("jumps as high as ever after a script put it into the floor", async () => {
    for (const depth of [5, 30, 80]) {
      const { track } = await record(kind, [ground("floor", kind, -10, 10)], STAND, 140, { start: Infinity, jumpAt: 41,
        each: `if (frame === 40) ctx.setActorLocationXYZ(ctx.self, 0, ${0.91 * M - depth}, 0);` });
      expect(Math.max(...track.map(({ y }) => y)) - 0.91 * M).toBeCloseTo(178.515, 0);
    }
  });

  it.each([[40, 150], [20, 300]])("is launched off a %s degree slope it runs up by %s cm/s added upwards", async (degrees, speed) => {
    const { track, events } = await record(kind, [slope("slope", kind, degrees, 0, 0, 40, true)], standOn(degrees), 120, {
      each: `if (frame === 40) ctx.callComponentFunction(motor, "addMovementVelocity", { velocity: { x: 0, y: ${speed}, z: 0 } });`,
    });
    expect(events.map((event) => event.split(" ")[0])).toEqual(["landed", "left", "landed"]);
    // Over the slope it rises as over flat ground: v (v / 981) / 2, less half a tick of gravity a tick.
    const above = track.slice(40).map(({ x, y }) => y - standOn(degrees, x / M)[1]);
    expect(Math.abs(Math.max(...above) - (speed * speed) / 2 / 981)).toBeLessThan(speed / 60);
  });

  // A script that turns its character each frame, as one that faces the mouse, and may have Teleport on.
  it.each([
    ["its capsule", "ctx.setActorRotation(ctx.self, { pitch: 0, yaw: frame, roll: 0 }, true);"], ["a Dynamic Rigid Body", "ctx.setActorRotation(ctx.self, { pitch: 0, yaw: frame, roll: 0 }, true);"],
    ["its capsule", "ctx.teleportActor(ctx.self, ctx.self.transform.position, { pitch: 0, yaw: frame, roll: 0 }, false);"],
  ])("jumps over an edge during Coyote Time, moved by %s, while each frame teleports it to where it is: %s", async (body, each) => {
    const run = (jumpAt: number) => record(kind, [ground("floor", kind, -10, 1)], STAND, 100, { jumpAt, each, motor: { coyoteTime: 0.1 },
      components: body === "its capsule" ? [] : [{ id: "body", classId: "RigidBodyComponent", properties: { motionType: "dynamic", mass: 1, lockRotation: true } }] as SerializedComponent[] });
    const edge = await run(-1);
    const left = Number(edge.events.find((event) => event.startsWith("left"))!.split(" ").at(-1));
    const jumped = Math.max(...(await run(left + 3)).track.map(({ y }) => y));
    expect(jumped - STAND[1]).toBeGreaterThan(1.5 * M);
  });

  it("jumps from the edge of a slope during Coyote Time and not after it", async () => {
    const run = (jumpAt: number) =>
      record(kind, [slope("ramp", kind, 30, -4, 0, 4)], [-2 * M, standOn(30, 2)[1], 0], 100, { jumpAt, motor: { coyoteTime: 0.1 } });
    const edge = await run(-1);
    const left = Number(edge.events.find((event) => event.startsWith("left"))!.split(" ").at(-1));
    // A jump gains 178.5 cm over where it starts.
    const jumped = Math.max(...(await run(left + 4)).track.map((sample) => sample.y));
    expect(jumped - edge.track[left + 3]!.y).toBeCloseTo(178.515, 0);
    expect((await run(left + 12)).track.map((sample) => sample.y)).toEqual(edge.track.map((sample) => sample.y));
  });

  it("jumps as it lands on a slope it runs up when Jump was pressed during Jump Buffer Time, and not before it", async () => {
    const run = (jumpAt: number[]) =>
      record(kind, [slope("slope", kind, 40, 0, 0, 40, true)], standOn(40), 100, { jumpAt, motor: { jumpBufferTime: 0.1 } });
    const once = await run([40]);
    const landed = Number(once.events[2]!.split(" ").at(-1));
    expect(once.events[2]).toMatch(/^landed/);
    const buffered = await run([40, landed - 4]);
    expect(buffered.events[3]).toMatch(/^left/);
    expect(Number(buffered.events[3]!.split(" ").at(-1)) - landed).toBeLessThanOrEqual(1);
    expect((await run([40, landed - 12])).events).toHaveLength(3);
  });

  it.each([10, 30, 45])("runs up a %s degree slope under a flat ceiling only as far as it fits", async (degrees) => {
    // The ceiling clears a character that stands 1 m along the slope.
    const bottom = standOn(degrees, 1)[1] + 0.91 * M;
    const walked = await record(kind, [slope("slope", kind, degrees, 0, 0, 20, true), solid("ceiling", kind, [0, bottom + 0.2 * M, 0], 10 * M, 0.2 * M)],
      standOn(degrees, -2), 200);
    for (const { x, y } of walked.track) {
      expect(y + 0.9 * M).toBeLessThan(bottom + 0.05);
      // It uses up its 1 cm of skin to get as far as it can, and never the slope itself.
      expect(y).toBeGreaterThan(standOn(degrees, x / M)[1] - 0.01 * M / Math.cos((degrees * Math.PI) / 180) - 0.05);
    }
    expect(walked.track.at(-1)!.x).toBeGreaterThan(0.95 * M);
    expect(walked.track.at(-1)!.speed).toBeLessThan(0.5);
    expect(airborne(walked, 5)).toEqual(NEVER);
  });

  it.each([10, 14])("gains no height for a jump while it rolls over the edge of a %s cm step", async (height) => {
    // Every tick of the climb over the edge, which is as steep as Max Slope Angle at first.
    for (let jumpAt = 28; jumpAt < 40; jumpAt++) {
      const { track } = await record(kind, [ground("floor", kind, -10, 10), solid("step", kind, [12 * M, (height / 2 / 100) * M, 0], 10 * M, height / 2)], STAND, 80, { jumpAt });
      expect(Math.abs(Math.max(...track.slice(jumpAt).map((sample) => sample.y)) - track[jumpAt - 1]!.y - 178.515)).toBeLessThan(1);
    }
  });

  it("jumps 178.5 cm high", async () => {
    // Jump Speed 600 less one tick of gravity (981 / 60) before each move: the sum over the 36 rising ticks of
    // (600 - 16.35 k) / 60 is (600 * 36 - 16.35 * 666) / 60 = 178.515.
    const { track } = await record(kind, [ground("floor", kind, -10, 10)], STAND, 120, { start: Infinity, jumpAt: 30 });
    expect(Math.max(...track.map((sample) => sample.y)) - track[28]!.y).toBeCloseTo(178.515, 1);
  });
});

describe.each(["3d", "2d"] as const)("Movement without a Rigid Body around walls, edges and gaps on the native %s backend", (kind) => {
  // Surfaces whose faces or edges are 9 cm from the 40 cm radius of a walker at x = 0: a move toward them meets them.
  const stack = (id: string, count: number, height: number, halfHeight: number, degrees = 0) => Array.from({ length: count }, (_, index) =>
    solid(`${id}${index}`, kind, [1 * M, (index - count / 2) * height * M, 0], 0.5 * M, halfHeight * M, turned(degrees)));
  const chain = createActor("chain", "chain", {
    transform: { position: [0.5 * M, 0, 0], rotation: IDENTITY, scale: [1, 1, 1] },
    components: [
      { id: "chain-body", classId: "RigidBodyComponent", properties: { motionType: "static" } },
      { id: "chain-collider", classId: "ColliderComponent", properties: { shape: { kind: "chain", loop: false, points: [{ x: 0, y: 1000 }, { x: 0, y: 300 }, { x: 0, y: -1000 }] } } },
    ] as SerializedComponent[],
  });
  const walls: Array<[string, SerializedActor[]]> = [
    ["one box", [solid("wall", kind, [1 * M, 0, 0], 0.5 * M, 10 * M)]],
    ["a box turned 90 degrees", [solid("wall", kind, [1 * M, 0, 0], 10 * M, 0.5 * M, turned(90))]],
    ["a stack of boxes", stack("tile", 40, 0.5, 0.25)],
    ["the edges of platforms", stack("platform", 20, 1, 0.15)],
    ["slabs turned 10 degrees", stack("slab", 20, 1, 0.3, 10)],
    ["slabs turned -10 degrees", stack("slab", 20, 1, 0.3, -10)],
    ["a shaft 2 cm wider than itself", [solid("left", kind, [-0.91 * M, 0, 0], 0.5 * M, 10 * M), solid("right", kind, [0.91 * M, 0, 0], 0.5 * M, 10 * M)]],
    ...(kind === "2d" ? [["a chain", [chain]] as [string, SerializedActor[]]] : []),
  ];

  it.each(walls)("falls freely past %s while it holds toward it", async (_, wall) => {
    const free = await record(kind, [], [0, 8 * M, 0], 100, { start: 0 });
    const walked = await record(kind, wall, [0, 8 * M, 0], 100, { start: 0 });
    expect(walked.events).toEqual([]);
    expect(walked.track.filter((sample) => sample.grounded)).toEqual([]);
    expect(Math.abs(walked.track.at(-1)!.y - free.track.at(-1)!.y)).toBeLessThan(0.5);
    // It did meet the wall.
    expect(free.track.at(-1)!.x - walked.track.at(-1)!.x).toBeGreaterThan(5 * M);
  });

  it("jumps no higher against a wall it holds toward than in the open", async () => {
    const jumps = Array.from({ length: 90 }, (_, index) => 30 + index * 6);
    for (const wall of [
      Array.from({ length: 40 }, (_, index) => solid(`tile${index}`, kind, [1.5 * M, (0.25 + index * 0.5) * M, 0], 0.5 * M, 0.25 * M)),
      [solid("wall", kind, [1.5 * M, 10 * M, 0], 0.5 * M, 10 * M)],
    ]) {
      const { track } = await record(kind, [ground("floor", kind, -10, 10), ...wall], STAND, 580, { jumpAt: jumps });
      expect(Math.max(...track.map((sample) => sample.y)) - track[20]!.y).toBeCloseTo(178.515, 0);
    }
  });

  it.each([0.3, 0.34, 0.37, 0.39])("does not hang on the corner of a platform it drops onto %s m past its edge", async (x) => {
    // Holding toward the platform, it either gets up or slides off, and then runs on.
    const walked = await record(kind, [solid("platform", kind, [-3 * M, 0, 0], 3 * M, 1 * M), solid("floor", kind, [0, -4.5 * M, 0], 40 * M, 0.5 * M)],
      [x * M, 3 * M, 0], 240, { start: 28, input: { x: -1, y: 0, z: 0 } });
    expect(walked.track.at(-1)!.x).toBeLessThan(-5 * M);
    expect(walked.track.slice(-30).filter((sample) => Math.abs(sample.speed - 500) > 0.5)).toEqual([]);
  });

  it.each([1.805, 1.81, 1.82])("walks through a door %s m high, which clears its 1.8 m by less than twice the skin", async (height) => {
    const walked = await record(kind, [ground("floor", kind, -10, 30), solid("lintel", kind, [3 * M, (height + 1) * M, 0], 1 * M, 1 * M)], STAND, 150);
    expect(walked.track.at(-1)!.x).toBeGreaterThan(10 * M);
    expect(airborne(walked, 5)).toEqual(NEVER);
    for (const { x, y } of walked.track) if (Math.abs(x - 3 * M) < 1 * M) expect(y + 0.9 * M).toBeLessThan(height * M + 0.05);
  });

  it.each([
    // The default walker, and small slow ones: a 16 pixel character in a tunnel of 16 pixel tiles.
    [40, 180, 500], [7, 16, 120], [8, 32, 150], [16, 64, 300],
  ])("walks through a tunnel exactly as high as itself with Radius %s and Height %s at %s cm/s", async (radius, height, maxSpeed) => {
    const skin = Math.min(1, radius / 10), tile = height / 2;
    for (const room of [0, 0.3]) {
      const tunnel = Array.from({ length: 6 }, (_, index) => solid(`lintel${index}`, kind, [radius * 4 + index * tile, height + room + tile, 0], tile / 2, tile));
      const walked = await record(kind, [ground("floor", kind, -10, 40), ...tunnel], [0, height / 2 + skin, 0], 60 + Math.ceil(((radius * 6 + tile * 8) / maxSpeed) * 60), { motor: { radius, height, maxSpeed } });
      expect(walked.track.at(-1)!.x).toBeGreaterThan(radius * 5 + tile * 6);
      expect(airborne(walked, 5)).toEqual(NEVER);
    }
  });

  it("falls through a shaft exactly as wide as itself", async () => {
    const side = (way: number) => solid(`side${way}`, kind, [way * 5.4 * M, 0, 0], 5 * M, 3 * M);
    const { track } = await record(kind, [side(1), side(-1), ground("floor", kind, -20, 20)].map((actor, index) =>
      index < 2 ? actor : solid("floor", kind, [0, -8 * M, 0], 20 * M, 0.5 * M)), [0, 4.5 * M, 0], 240, { start: Infinity });
    expect(track.at(-1)!.y).toBeCloseTo(-7.5 * M + 0.91 * M, 0);
  });

  it.each([0.4, 0.6, 0.7, 0.78])("runs over a gap %s m wide, narrower than itself", async (gap) => {
    // Eight starts, a millimetre over 1 cm apart, meet the gap at every phase of an 8.3 cm tick.
    for (let start = 0; start < 8; start++) {
      const { track } = await record(kind, [ground("near", kind, -10, 2), ground("far", kind, 2 + gap, 30)], [start * 1.1, STAND[1], 0], 120);
      expect(track.at(-1)!.x).toBeGreaterThan(8 * M);
      expect(track.slice(-30).filter((sample) => Math.abs(sample.speed - 500) > 0.5 || !sample.grounded || Math.abs(sample.y - 0.91 * M) > 0.5)).toEqual([]);
    }
  });

  it.each([[0.8, 6], [4, 6]])("falls into a shaft that narrows by %s degrees, stands where it is stuck and can jump out", async (degrees, from) => {
    // Its sides are as far apart as the walker is wide at y = 1 m.
    const lean = (degrees * Math.PI) / 360;
    const wall = (side: number) => solid(`side${side}`, kind, [side * (0.4 + 0.5 * Math.cos(lean)) * M, (1 - 0.5 * Math.sin(lean)) * M, 0], 0.5 * M, 8 * M, turned((-side * degrees) / 2));
    const { track } = await record(kind, [wall(1), wall(-1)], [0, from * M, 0], 200, { start: Infinity, jumpAt: 150 });
    expect(track.slice(120, 149).filter((sample) => !sample.grounded || Math.abs(sample.y - track[120]!.y) > 0.05)).toEqual([]);
    expect(Math.max(...track.slice(150).map((sample) => sample.y)) - track[120]!.y).toBeCloseTo(178.515, 0);
  });

  it("keeps running and jumping under a ceiling that a platform is flush with", async () => {
    for (let start = 0; start < 12; start++) {
      // It walks at 200 to 500 cm/s and jumps against the ceiling again and again: most jumps meet both undersides.
      const { track } = await record(kind, [
        ground("floor", kind, -40, 40), solid("ceiling", kind, [0, 2.63 * M, 0], 40 * M, 0.2 * M), solid("platform", kind, [0, 2.53 * M, 0], 6 * M, 0.1 * M),
      ], [start * 7.3, STAND[1], 0], 200, {
        jumpAt: Array.from({ length: 38 }, (_, index) => 10 + index * 5),
        each: `ctx.callComponentFunction(motor, "setMovementInput", { direction: { x: 0.4 + 0.6 * Math.abs(Math.sin(frame / 170)), y: 0, z: 0 } });`,
      });
      const steps = track.slice(20).map(({ x }, index) => x - track[index + 19]!.x);
      expect(steps.filter((step) => !(step > 2.5 && step < 8.4))).toEqual([]);
    }
  });

  it.each([51, 60, 75])("stands in a notch between two %s degree slopes, steeper than Max Slope Angle, and can jump out of it", async (degrees) => {
    const run = 7 / Math.tan((degrees * Math.PI) / 180);
    const { track, events } = await record(kind, [slope("left", kind, -degrees, -run, 7, run), slope("right", kind, degrees, 0, 0, run)],
      [0, 6 * M, 0], 260, { start: Infinity, jumpAt: 150 });
    expect(events.map((event) => event.split(" ")[0])).toEqual(["landed", "left", "landed"]);
    expect(track.slice(120, 149).filter((sample) => !sample.grounded || Math.abs(sample.y - track[120]!.y) > 0.05)).toEqual([]);
    expect(Math.max(...track.slice(150).map((sample) => sample.y)) - track[120]!.y).toBeCloseTo(178.515, 1);
  });
});

it.each([
  ["a wall that overhangs 5 degrees, on flat ground", 0, 5],
  ["a wall that overhangs 25 degrees, on flat ground", 0, 25],
  ["a wall that overhangs 40 degrees, on flat ground", 0, 40],
  ["an upright wall, on flat ground", 0, 0],
  ["an upright wall that the ground falls 10 degrees toward", -10, 0],
  ["an upright wall that the ground falls 40 degrees toward", -40, 0],
])("Movement without a Rigid Body walks along %s in 3D at the speed the wall leaves it", async (_, degrees, overhang) => {
  // The wall's face passes 2 m from the origin at the height the ground has there.
  const angle = (overhang * Math.PI) / 180, foot = 2 * Math.tan((degrees * Math.PI) / 180);
  const wall = solid("wall", "3d", [(2 + 0.5 * Math.cos(angle)) * M, (foot + 0.5 * Math.sin(angle)) * M, 0], 0.5 * M, 6 * M, turned(overhang));
  // Clear of the wall, which leans over the walker's head.
  const [x, y] = standOn(degrees, 1.4 - 1.5 * Math.tan(angle));
  for (const press of [5, 15, 45]) {
    // It walks straight into the wall first. Then pressing into it leaves the part of 500 cm/s that runs along it.
    const turn = (press * Math.PI) / 180, speed = 500 * Math.cos(turn);
    const walked = await record("3d", [slope("ground", "3d", degrees, 0, 0, 10, true), wall], [x, y, -4.5 * M], 130, {
      each: `if (frame >= 40) ctx.callComponentFunction(motor, "setMovementInput", { direction: { x: ${Math.sin(turn)}, y: 0, z: ${Math.cos(turn)} } });`,
    });
    // The more of the acceleration goes into the wall, the longer it takes to reach that speed.
    const along = walked.track.slice(press > 15 ? 90 : 70);
    expect(along.filter((sample) => Math.abs(sample.speed - speed) > 1)).toEqual([]);
    expect(along.at(-1)!.z - along[0]!.z).toBeCloseTo((speed * (along.length - 1)) / 60, -1);
    expect(airborne(walked, 5)).toEqual(NEVER);
  }
});

it.each([["3d", 0], ["2d", 0], ["3d", 0.5], ["2d", 0.5]] as const)("reports how fast a %s Dynamic body of Friction %s slides once Movement is turned off", async (kind, friction) => {
  const { track, events } = await record(kind, [ground("floor", kind, -10, 60)], STAND, 260, {
    start: 5, each: 'if (frame === 80) ctx.setVariable("off", (motor.setVariable("enabled", false), true));',
    components: [
      { id: "body", classId: "RigidBodyComponent", properties: { motionType: "dynamic", mass: 1 } },
      { id: "hull", classId: "ColliderComponent", properties: { friction, shape: { kind: kind === "3d" ? "capsule" : "capsule2d", radius: 40, halfHeight: 50 } } },
    ] as SerializedComponent[],
  });
  expect(track[78]!.speed).toBeGreaterThan(490);
  for (let i = 83; i < 259; i++) {
    // A tick's Speed is what the step before left: the way of the tick after it, but for what friction takes in one.
    expect(Math.abs(track[i]!.speed - (track[i + 1]!.x - track[i]!.x) * 60), `tick ${i}`).toBeLessThan(15);
    expect(track[i]!.moving).toBe(track[i]!.speed > 1);
  }
  if (friction === 0) expect(track.at(-1)!.speed).toBeGreaterThan(400);
  else expect(track.at(-1)!.speed).toBe(0);
  expect(events.filter((event) => event.startsWith("left"))).toEqual([]);
});

it.each(["3d", "2d"] as const)("Movement without a Rigid Body jumps off a %s lift that rises as high above it as off the ground", async (kind) => {
  const lift: SerializedActor = { ...solid("lift", kind, [0, -0.5 * M, 0], 10 * M, 0.5 * M), classId: "Lift" };
  (lift.components as SerializedComponent[])[0]!.properties = { motionType: "kinematic" };
  // 5 cm a tick, 300 cm/s.
  const script = {
    assetGuid: "Lift-asset", classId: "Lift", parentClassId: "Actor", anchors: [],
    source: "export function onTick(ctx) { const p = ctx.self.transform.position; ctx.setActorLocationXYZ(ctx.self, p.x, p.y + 5, p.z); }",
    entryPoints: [{ name: "onTick", event: "onTick", isAsync: false }],
  } as CompiledScript;
  const { track, events } = await record(kind, [lift], STAND, 160, { start: Infinity, jumpAt: 60, scripts: [script] });
  const above = track.map(({ y }, tick) => y - tick * 5);
  // It rides on its skin of 1 cm, 90 cm above its feet, and never in the lift.
  expect(Math.max(...above.slice(5, 59).map((y) => Math.abs(y - 91)))).toBeLessThan(0.1);
  // As high as from the ground, and the 5 cm that the lift raises it by in the tick of the jump.
  expect(Math.max(...above.slice(60)) - above[58]!).toBeCloseTo(178.515 + 5, 0);
  // In the air for the 72 ticks of a jump from the ground.
  const [, left, landed] = events.map((event) => Number(event.split(" ").at(-1)));
  expect(left).toBe(60);
  expect(Math.abs(landed! - left! - 72)).toBeLessThanOrEqual(2);
});

it.each(["3d", "2d"] as const)("Movement jumps as high off a %s lift while the component above its capsule Collider turns or moves", async (kind) => {
  const lift: SerializedActor = { ...solid("lift", kind, [0, -0.5 * M, 0], 10 * M, 0.5 * M), classId: "Lift" };
  (lift.components as SerializedComponent[])[0]!.properties = { motionType: "kinematic" };
  const script = {
    assetGuid: "Lift-asset", classId: "Lift", parentClassId: "Actor", anchors: [],
    source: "export function onTick(ctx) { const p = ctx.self.transform.position; ctx.setActorLocationXYZ(ctx.self, p.x, p.y + 5, p.z); }",
    entryPoints: [{ name: "onTick", event: "onTick", isAsync: false }],
  } as CompiledScript;
  const place = (position: [number, number, number]) => ({ position, rotation: IDENTITY, scale: [1, 1, 1] as [number, number, number] });
  // In 3D the capsule goes around with the turning mesh, 10 cm from its axis; in 2D the mesh carries it to and fro.
  const { track } = await record(kind, [lift], [0, 0.02 * M, 0], 160, { start: Infinity, jumpAt: 60, scripts: [script], motor: { colliderComponentId: "hull" },
    components: [
      { id: "figure", classId: "MeshComponent", properties: { meshKind: "box", collision: "none" }, transform: place([0, 0, 0]) },
      { id: "hull", classId: "ColliderComponent", parentId: "figure", transform: place([10, 90, 0]), properties: { shape: { kind: kind === "3d" ? "capsule" : "capsule2d", radius: 40, halfHeight: 50 } } },
    ] as SerializedComponent[],
    each: `const figure = ctx.self.components.find((c) => c.classId === "MeshComponent");
      ${kind === "3d" ? 'ctx.setComponentTransform(figure, "rotation", { pitch: 0, yaw: frame * 6, roll: 0 }, "relative");'
      : 'ctx.setComponentTransform(figure, "position", { x: 10 * Math.sin(frame * 0.1), y: 0, z: 0 }, "relative");'}
      rec.moved = Math.abs(figure.transform.rotation.y) + Math.abs(figure.transform.position.x);` });
  expect((globalThis as unknown as { __walk: { moved: number } }).__walk.moved).toBeGreaterThan(0.1);
  const above = track.map(({ y }, tick) => y - tick * 5);
  expect(Math.max(...above.slice(5, 59).map((y) => Math.abs(y - 1)))).toBeLessThan(0.1);
  expect(Math.max(...above.slice(60)) - above[58]!).toBeCloseTo(178.515 + 5, 0);
});

it.each(["3d", "2d"] as const)("Movement takes no lift for a jump from a %s character that stands up", async (kind) => {
  const { track } = await record(kind, [ground("floor", kind, -10, 10)], [0, 0.47 * M, 0], 160, { start: Infinity, jumpAt: 66, motor: { height: 90 },
    each: "motor.setVariable('height', 90 + Math.min(12, Math.max(0, frame - 60)) * 7.5);" });
  // The capsule grows both ways from the actor's origin, so its feet push it up by 45 cm in all.
  expect(track[59]!.y).toBeCloseTo(46, 0);
  const height = Math.max(...track.map(({ y }) => y)) - track[65]!.y;
  expect(height).toBeGreaterThan(178);
  expect(height).toBeLessThan(190);
});

it.each(["3d", "2d"] as const)("a %s character that stands up at the foot of a ramp takes no lift for its jump either", async (kind) => {
  const jump = async (jumpAt: number) => {
    const { track } = await record(kind, [ground("floor", kind, -10, 1), slope("ramp", kind, 45, 0, 0, 10)], [-41 * Math.tan(Math.PI / 8), 47, 0], 130,
      { start: Infinity, jumpAt, motor: { height: 90 }, each: "motor.setVariable('height', 90 + Math.min(4, Math.max(0, frame - 60)) * 22.5);" });
    return Math.max(...track.slice(jumpAt - 1).map(({ y }) => y)) - track[jumpAt - 2]!.y;
  };
  // The feet push the actor up by 11 cm a tick, which the ticks left to grow add to the jump.
  for (const jumpAt of [62, 63, 64]) expect(await jump(jumpAt), `jump at ${jumpAt}`).toBeLessThan(215);
});

it.each(["3d", "2d"] as const)("a %s character stays where it stands while a component above its capsule Collider is scaled flat", async (kind) => {
  const place = (y: number, scale: number) => ({ position: [0, y, 0] as [number, number, number], rotation: IDENTITY, scale: [scale, scale, scale] as [number, number, number] });
  const stand = async (from: number, scale: string, raised = 0) => (await record(kind, [ground("floor", kind, -10, 10)], [0, 1, 0], 100, { start: Infinity, motor: { colliderComponentId: "hull" },
    components: [
      { id: "figure", classId: "MeshComponent", properties: { meshKind: "box", collision: "none" }, transform: place(raised, from) },
      { id: "hull", classId: "ColliderComponent", parentId: "figure", transform: place(90 - raised, 1), properties: { shape: { kind: kind === "3d" ? "capsule" : "capsule2d", radius: 40, halfHeight: 50 } } },
    ] as SerializedComponent[],
    each: `const size = ${scale}; ctx.setComponentTransform(ctx.self.components.find((c) => c.classId === "MeshComponent"), "scale", { x: size, y: size, z: size }, "relative");` })).track;
  // Hidden by its scale for good, for a while, and from the start; it grows back within 20 ticks.
  const back = "Math.min(1, Math.max(0, frame - 60) / 20)";
  for (const track of [await stand(1, "frame < 40 ? 1 : 0", 50), await stand(1, `frame < 40 ? 1 : ${back}`), await stand(0, back)]) {
    expect(track.slice(5).map(({ y, grounded }) => [Math.round(y), grounded]).filter(([y, grounded]) => Math.abs((y as number) - 1) > 1 || !grounded)).toEqual([]);
  }
});

it.each(["3d", "2d"] as const)("Movement without a Rigid Body jumps off a %s piston at no more than twice Jump Speed", async (kind) => {
  const piston: SerializedActor = { ...solid("piston", kind, [0, -0.5 * M, 0], 10 * M, 0.5 * M), classId: "Piston" };
  (piston.components as SerializedComponent[])[0]!.properties = { motionType: "kinematic" };
  // 50 cm a tick, 3000 cm/s, for 5 ticks.
  const script = {
    assetGuid: "Piston-asset", classId: "Piston", parentClassId: "Actor", anchors: [],
    source: `export function onTick(ctx) {
      const frame = (globalThis.__walk.piston ?? 0) + 1; globalThis.__walk.piston = frame;
      const p = ctx.self.transform.position; if (frame > 40 && frame <= 45) ctx.setActorLocationXYZ(ctx.self, p.x, p.y + 50, p.z); }`,
    entryPoints: [{ name: "onTick", event: "onTick", isAsync: false }],
  } as CompiledScript;
  const { track } = await record(kind, [piston], STAND, 200, { start: Infinity, jumpAt: 45, scripts: [script] });
  // 1200 cm/s less 16.35 a tick: 724 cm, from no more than the 250 cm the piston rose.
  const top = Math.max(...track.map(({ y }) => y)) - STAND[1];
  expect(top).toBeGreaterThan(724);
  expect(top).toBeLessThan(724 + 255);
});

it("Movement without a Rigid Body moves a 3D actor that starts rolled over", async () => {
  const { track } = await record("3d", [ground("floor", "3d", -10, 30)], STAND, 60, { rotation: turned(30) });
  expectFullSpeed(track.slice(20));
});

it.each([0.8, 0.81])("Movement without a Rigid Body walks through a 3D corridor %s m wide, where it is 0.8 m wide itself", async (width) => {
  const sides = [1, -1].map((side) => createActor(`side${side}`, `side${side}`, {
    transform: { position: [3 * M, 1 * M, side * (width / 2 + 0.5) * M], rotation: IDENTITY, scale: [1, 1, 1] },
    components: [
      { id: `side${side}-body`, classId: "RigidBodyComponent", properties: { motionType: "static" } },
      { id: `side${side}-collider`, classId: "ColliderComponent", properties: { shape: { kind: "box", halfExtents: { x: 1 * M, y: 1 * M, z: 0.5 * M } } } },
    ] as SerializedComponent[],
  }));
  const walked = await record("3d", [ground("floor", "3d", -10, 30), ...sides], STAND, 150);
  expect(walked.track.at(-1)!.x).toBeGreaterThan(10 * M);
  expect(airborne(walked, 5)).toEqual(NEVER);
});

/** A static 2D chain through points in centimetres. */
const chainOf = (points: Array<[number, number]>, loop = false): SerializedActor => createActor("chain", "chain", {
  transform: { position: [0, 0, 0], rotation: IDENTITY, scale: [1, 1, 1] },
  components: [
    { id: "chain-body", classId: "RigidBodyComponent", properties: { motionType: "static" } },
    { id: "chain-collider", classId: "ColliderComponent", properties: { shape: { kind: "chain", loop, points: points.map(([x, y]) => ({ x, y })) } } },
  ] as SerializedComponent[],
});

it("Movement without a Rigid Body runs over a Landscape at Max Speed, jumps on it and stands still", async () => {
  // 40 by 40 m of hills up to 3 m high in 50 cm cells, away from its actor, so that it is not alone in its body.
  const cells = 80, heights = Float32Array.from({ length: (cells + 1) ** 2 }, (_, sample) =>
    1.5 * M * (1 + Math.sin((sample % (cells + 1)) / 9) * Math.cos(Math.floor(sample / (cells + 1)) / 7)));
  const land = createActor("land", "land", {
    transform: { position: [18 * M, 0, 0], rotation: IDENTITY, scale: [1, 1, 1] },
    components: [{ id: "landscape", classId: "LandscapeComponent", properties: { width: 40 * M, depth: 40 * M, subdivisions: cells, heights, collisionsEnabled: true },
      transform: { position: [-2 * M, -1 * M, 0], rotation: IDENTITY, scale: [1, 1, 1] } }] as unknown as SerializedComponent[],
  });
  const run = await record("3d", [land], [0, 4 * M, 0], 300, { start: 60, jumpAt: 200, input: { x: 1, y: 0, z: 0.2 } });
  expect(run.events.map((event) => event.split(" ")[0])).toEqual(["landed", "left", "landed"]);
  expect(run.track.slice(75).filter(({ speed }) => Math.abs(speed - 500) > 0.5)).toEqual([]);
  expect(run.track.at(-1)!.x).toBeGreaterThan(18 * M);
  // It went over the hills, not over flat ground.
  const ground = run.track.slice(75, 200).map(({ y }) => y);
  expect(Math.max(...ground) - Math.min(...ground)).toBeGreaterThan(1 * M);
  const still = await record("3d", [land], [6 * M, 4 * M, 3 * M], 160, { start: Infinity });
  const rest = still.track.at(-1)!;
  expect(still.track.slice(100).filter(({ x, y, z, grounded }) => !grounded || Math.hypot(x - rest.x, y - rest.y, z - rest.z) > 0.01)).toEqual([]);
});

/** Radius, Height and Max Speed of a 16 pixel hero, two of 32 pixels, and the default walker. */
const HEROES = [[8, 16, 120], [7, 32, 150], [16, 32, 250], [40, 180, 500]] as const;

it.each(HEROES)("Movement without a Rigid Body walks through a tunnel of one 2D chain exactly as high as itself with Radius %s and Height %s at %s cm/s", async (radius, height, maxSpeed) => {
  const from = height * 4, to = from + height * 8, far = height * 30, top = height * 20;
  const level = chainOf([[-far, 0], [far, 0], [far, top], [to, top], [to, height], [from, height], [from, top], [-far, top]], true);
  for (const start of [0, 1.3, 2.9, 5.1, 7.7]) {
    const walked = await record("2d", [level], [-radius - start, height / 2 + Math.min(1, radius / 10), 0], Math.ceil(((to + height * 3) / maxSpeed) * 60) + 60, { motor: { radius, height, maxSpeed } });
    expect(walked.track.at(-1)!.x).toBeGreaterThan(to + radius);
    expect(airborne(walked, 5)).toEqual(NEVER);
  }
});

it.each(HEROES)("Movement without a Rigid Body falls through a shaft of one 2D chain exactly as wide as itself with Radius %s and Height %s", async (radius, height) => {
  const depth = height * 4, floor = depth + height * 2, far = radius * 20;
  const level = chainOf([[-far, 0], [-radius, 0], [-radius, -depth], [-far, -depth], [-far, -floor], [far, -floor], [far, -depth], [radius, -depth], [radius, 0], [far, 0], [far, far * 3], [-far, far * 3]], true);
  for (const start of [0, 0.2, -0.4]) {
    const { track } = await record("2d", [level], [start, height / 2 + radius, 0], 240, { start: Infinity, motor: { radius, height } });
    expect(track.at(-1)!.y).toBeLessThan(-floor + height);
  }
});

it.each(HEROES)("Movement without gravity enters a corridor of one 2D chain exactly as high as itself with Radius %s and Height %s at %s cm/s", async (radius, height, maxSpeed) => {
  const from = height * 2, to = from + height * 6, far = to + height * 4;
  const level = chainOf([[-far, -far], [from, -far], [from, -height / 2], [to, -height / 2], [to, -far], [far, -far], [far, far], [to, far], [to, height / 2], [from, height / 2], [from, far], [-far, far]], true);
  for (const start of [0, 0.15, -0.3, 0.5]) {
    const { track } = await record("2d", [level], [0, start, 0], Math.ceil(((to + height * 2) / maxSpeed) * 60) + 60, { motor: { radius, height, maxSpeed, gravityScale: 0 } });
    expect(track.at(-1)!.x).toBeGreaterThan(to + radius);
  }
});

/**
 * A Tilemap of solid 16 pixel tiles at one unit a pixel: a room 60 tiles wide with a floor at y = 0, and a block from
 * the ceiling down to `rows` tiles over the floor at x = 8 to 16 tiles.
 */
function tilemapRoom(rows: number): { scene: SerializedActor[]; content: Partial<Parameters<typeof createInProcessRuntime>[0]> } {
  let tilemap: TilemapPayload = { ...createDefaultTilemapPayload(), tilesets: [{ guid: "tiles", firstGid: 1, tileCount: 1 }], tileWidth: 16, tileHeight: 16, unbounded: true, pivot: { x: 0, y: 0 } };
  const height = 14;
  for (let x = -10; x < 50; x++) {
    for (let y = -1; y <= height; y++) {
      if (y === -1 || y === height || x === -10 || x === 49 || (y >= rows && x >= 8 && x < 16)) tilemap = setTile(tilemap, "layer-1", x, y, 1);
    }
  }
  const tileset = normalizeTilesetPayload({ tileWidth: 16, tileHeight: 16, tiles: [{ id: 1, collision: [{ kind: "box", x: 0, y: 0, width: 1, height: 1, blocks: "physicsAndLight" }] }] });
  return {
    scene: [createActor("map", "map", { components: [{ id: "tilemap", classId: "TilemapComponent", properties: { assetGuid: "map" } }] as SerializedComponent[] })],
    content: { pixelsPerUnit: 1, tilemaps: { map: tilemap }, tilesets: { tiles: tileset } },
  };
}

it("Movement without a Rigid Body runs along a Tilemap's floor without a hitch", async () => {
  // The block ends well over its head.
  const { scene, content } = tilemapRoom(8);
  for (const [radius, height, maxSpeed] of [[8, 16, 120], [7, 32, 150], [40, 100, 500]] as const) {
    const walked = await record("2d", scene, [-90, height / 2 + 2, 0], Math.floor((760 / maxSpeed) * 60), { content, motor: { radius, height, maxSpeed } });
    const run = walked.track.slice(25);
    expect(run.at(-1)!.x).toBeGreaterThan(550);
    expect(run.filter(({ speed, y, grounded }) => !grounded || Math.abs(speed - maxSpeed) > 0.5 || Math.abs(y - run[0]!.y) > 0.05)).toEqual([]);
    expect(Math.abs(run[0]!.y - height / 2 - Math.min(1, radius / 10))).toBeLessThan(0.05);
  }
});

it.each([[8, 16, 120], [7, 32, 150], [16, 32, 250]])("Movement without a Rigid Body walks through a Tilemap's tunnel exactly as high as itself with Radius %s and Height %s at %s cm/s", async (radius, height, maxSpeed) => {
  const { scene, content } = tilemapRoom(height / 16);
  for (const start of [0, 1.3, 2.9, 5.1, 7.7]) {
    const walked = await record("2d", scene, [-start, height / 2 + 1, 0], Math.ceil((400 / maxSpeed) * 60) + 60, { content, motor: { radius, height, maxSpeed } });
    expect(walked.track.at(-1)!.x).toBeGreaterThan(16 * 16 + radius);
    expect(airborne(walked, 10)).toEqual(NEVER);
  }
});

it("Movement without a Rigid Body runs up and down the corners of one 2D chain at Max Speed, and creeps through them", async () => {
  // Flat to x = 2 m, up 40 degrees to 5 m, down 40 degrees to 8 m, then flat again.
  const top = 300 * Math.tan((40 * Math.PI) / 180);
  const hill = chainOf([[-1000, 0], [200, 0], [500, top], [800, 0], [3000, 0]]);
  const run = await record("2d", [hill], STAND, 150);
  expectFullSpeed(run.track.slice(20));
  expect(airborne(run, 5)).toEqual(NEVER);
  // At 60 cm/s, 1 cm a tick, it stands in the corner at the foot of the slope for many ticks.
  const creep = await record("2d", [hill], [1.7 * M, STAND[1], 0], 90, { motor: { maxSpeed: 60 } });
  expect(creep.track.slice(20).filter((sample) => Math.abs(sample.speed - 60) > 0.5)).toEqual([]);
  expect(airborne(creep, 5)).toEqual(NEVER);
});

it("Movement without a Rigid Body runs down stairs, over a wall's foot and along thousands of points of one 2D chain", async () => {
  // Ten steps of 15 by 30 cm down from x = 0, then ground of 3000 points 16 cm apart that rolls by 10 cm, up to a wall.
  const stairs: Array<[number, number]> = [[-1000, 0]];
  for (let step = 0; step < 10; step++) stairs.push([step * 30, -step * 15], [step * 30, -(step + 1) * 15]);
  const rolling = Array.from({ length: 3000 }, (_, index): [number, number] => [300 + index * 16, -150 + 10 * Math.sin(index / 8)]);
  const chain = chainOf([...stairs, ...rolling, [300 + 3000 * 16, 400]]);
  const run = await record("2d", [chain], [-3 * M, STAND[1], 0], 200);
  expectFullSpeed(run.track.slice(20));
  expect(airborne(run, 5)).toEqual(NEVER);
  const far = await record("2d", [chain], [300 + 2950 * 16, -150 + 10 * Math.sin(2950 / 8) + 95, 0], 200);
  // It stops 41 cm short of the wall, which leans away from it by 16 cm over its height.
  expect(Math.abs(far.track.at(-1)!.x - (300 + 2999 * 16 - 41))).toBeLessThan(4);
  expect(far.track.at(-1)!.speed).toBeLessThan(0.5);
  expect(airborne(far, 10)).toEqual(NEVER);
});

it("Movement without gravity slides along a 2D wall at the speed the wall leaves it, and stands still against it", async () => {
  const wall = solid("wall", "2d", [3 * M, 0, 0], 0.5 * M, 20 * M);
  const motor = { gravityScale: 0 };
  const sliding = await record("2d", [wall], [0, 0, 0], 120, { input: { x: 1, y: 1, z: 0 }, motor });
  // 500 cos 45 = 353.55 cm/s, over the last 40 ticks.
  expect(sliding.track.at(-1)!.y - sliding.track.at(-41)!.y).toBeCloseTo((353.553 * 40) / 60, 0);
  const held = await record("2d", [wall], [0, 0, 0], 120, { motor });
  for (const { x, y } of held.track.slice(-30)) {
    expect(Math.abs(x - 2.09 * M)).toBeLessThan(0.1);
    expect(Math.abs(y)).toBeLessThan(0.1);
  }
  expect(held.track.slice(-30).filter((sample) => sample.speed > 0.01)).toEqual([]);
});

it("Movement without gravity enters a 2D corridor exactly as high as itself", async () => {
  const sides = [1, -1].map((side) => solid(`side${side}`, "2d", [6 * M, side * 1.9 * M, 0], 2 * M, 1 * M));
  const { track } = await record("2d", sides, [0, 0.3, 0], 150, { motor: { gravityScale: 0 } });
  expect(track.at(-1)!.x).toBeGreaterThan(9 * M);
});

it.each([20, 30, 60])("Movement without gravity stands still where it is pressed into a %s degree corner of two 2D walls", async (degrees) => {
  // The walls meet at x = 8 m, opening toward -X.
  const half = (degrees * Math.PI) / 360;
  const walls = [1, -1].map((side) => solid(`wall${side}`, "2d",
    [(8 - 7 * Math.cos(half) + 0.2 * Math.sin(half)) * M, side * (7 * Math.sin(half) + 0.2 * Math.cos(half)) * M, 0], 8 * M, 0.2 * M, turned((-side * degrees) / 2)));
  for (const y of [-0.6, 0.1, 0.5]) {
    const { track } = await record("2d", walls, [-0.5 * M, 0, 0], 200, { motor: { gravityScale: 0 }, input: { x: 1, y, z: 0 } });
    const last = track.at(-1)!;
    expect(last.x).toBeGreaterThan(0);
    expect(track.slice(-40).filter(({ x, y: at }) => Math.hypot(x - last.x, at - last.y) > 0.05)).toEqual([]);
  }
});

it("Movement without a Rigid Body keeps its heading and Max Speed diagonally across a 3D slope", async () => {
  const { track } = await record("3d", [slope("slope", "3d", 40, 0, 0, 20, true)], standOn(40), 60, { input: { x: 1, y: 0, z: 1 } });
  const run = track.slice(20);
  expect(run.filter((sample) => Math.abs(sample.speed - 500) > 0.5 || !sample.grounded)).toEqual([]);
  // Half of 500 squared on each axis: 353.55 cm/s, over 39 ticks.
  expect(run.at(-1)!.x - run[0]!.x).toBeCloseTo((353.553 * 39) / 60, 0);
  expect(run.at(-1)!.z - run[0]!.z).toBeCloseTo((353.553 * 39) / 60, 0);
});
