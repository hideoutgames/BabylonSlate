import { describe, expect, it } from "vitest";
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

/**
 * The walker: from tick `start` it holds Set Movement Input toward `input` (and Jump on tick `jumpAt`), and records
 * each tick's location, Movement speed and grounded state, and each Landed and Left Ground event.
 */
function walkerScript(start: number, jumpAt = -1, input = { x: 1, y: 0, z: 0 }): CompiledScript {
  const body = `
    const rec = globalThis.__walk; const frame = rec.frame = (rec.frame ?? 0) + 1;
    const motor = ctx.self.components.find((c) => c.classId === "MovementComponent");
    if (frame >= ${start}) ctx.callComponentFunction(motor, "setMovementInput", { direction: ${JSON.stringify(input)} });
    if (frame === ${jumpAt}) ctx.callComponentFunction(motor, "jumpMovement", {});
    rec.track.push({ x: ctx.self.transform.position.x, y: ctx.self.transform.position.y, z: ctx.self.transform.position.z, speed: motor.getVariable("speed"), grounded: motor.getVariable("isGrounded") });`;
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

type Sample = { x: number; y: number; z: number; speed: number; grounded: boolean };
type Walk = { track: Sample[]; events: string[]; frame?: number };

async function record(kind: Kind, scene: SerializedActor[], walker: [number, number, number], ticks: number,
  { start = 5, jumpAt = -1, scripts = [] as CompiledScript[], input = { x: 1, y: 0, z: 0 }, motor = {} as Record<string, unknown> } = {}): Promise<Walk> {
  const rec: Walk = { track: [], events: [] };
  (globalThis as { __walk?: unknown }).__walk = rec;
  const commands: CommandMessage[] = [];
  const runtime = createInProcessRuntime({
    seed: 1, physicsWorld: kind, dt: 1 / 60, onCommand: (command) => commands.push(command),
    playScene: {
      name: "Walk", viewportMode: kind, folders: [],
      settings: { ...createDefaultSceneSettings(), physicsWorld: kind, gravity: [0, -9.81 * M, 0] },
      actors: [...scene, createActor("walker", "walker", {
        classId: "Walker", transform: { position: walker, rotation: IDENTITY, scale: [1, 1, 1] },
        components: [{ id: "motor", classId: "MovementComponent", properties: motor }] as SerializedComponent[],
      })],
    },
  });
  await runtime.loadScripts([walkerScript(start, jumpAt, input), ...scripts]);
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
    const [first, last] = [walked.track[20]!, walked.track.at(-1)!];
    expect((last.y - first.y) / (last.x - first.x)).toBeCloseTo(Math.tan((degrees * direction * Math.PI) / 180), 3);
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

  it("jumps 178.5 cm high", async () => {
    // Jump Speed 600 less one tick of gravity (981 / 60) before each move: the sum over the 36 rising ticks of
    // (600 - 16.35 k) / 60 is (600 * 36 - 16.35 * 666) / 60 = 178.515.
    const { track } = await record(kind, [ground("floor", kind, -10, 10)], STAND, 120, { start: Infinity, jumpAt: 30 });
    expect(Math.max(...track.map((sample) => sample.y)) - track[28]!.y).toBeCloseTo(178.515, 1);
  });
});

it("Movement without a Rigid Body keeps its heading and Max Speed diagonally across a 3D slope", async () => {
  const { track } = await record("3d", [slope("slope", "3d", 40, 0, 0, 20, true)], standOn(40), 60, { input: { x: 1, y: 0, z: 1 } });
  const run = track.slice(20);
  expect(run.filter((sample) => Math.abs(sample.speed - 500) > 0.5 || !sample.grounded)).toEqual([]);
  // Half of 500 squared on each axis: 353.55 cm/s, over 39 ticks.
  expect(run.at(-1)!.x - run[0]!.x).toBeCloseTo((353.553 * 39) / 60, 0);
  expect(run.at(-1)!.z - run[0]!.z).toBeCloseTo((353.553 * 39) / 60, 0);
});
