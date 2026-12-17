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
 * The walker: from tick `start` it holds Set Movement Input toward +X (and Jump on tick `jumpAt`), and records each
 * tick's location, Movement speed and grounded state.
 */
function walkerScript(start: number, jumpAt = -1): CompiledScript {
  const body = `
    const rec = globalThis.__walk; const frame = rec.frame = (rec.frame ?? 0) + 1;
    const motor = ctx.self.components.find((c) => c.classId === "MovementComponent");
    if (frame >= ${start}) ctx.callComponentFunction(motor, "setMovementInput", { direction: { x: 1, y: 0, z: 0 } });
    if (frame === ${jumpAt}) ctx.callComponentFunction(motor, "jumpMovement", {});
    rec.track.push({ x: ctx.self.transform.position.x, y: ctx.self.transform.position.y, speed: motor.getVariable("speed"), grounded: motor.getVariable("isGrounded") });`;
  return {
    assetGuid: "Walker-asset", classId: "Walker", parentClassId: "Actor", anchors: [],
    source: `export function onTick(ctx) { ${body} }`,
    entryPoints: [{ name: "onTick", event: "onTick", isAsync: false }],
  } as CompiledScript;
}

type Sample = { x: number; y: number; speed: number; grounded: boolean };

async function walk(kind: Kind, scene: SerializedActor[], walker: [number, number, number], ticks: number, start = 5, jumpAt = -1, scripts: CompiledScript[] = []) {
  const rec = { track: [] as Sample[] } as { track: Sample[]; frame?: number };
  (globalThis as { __walk?: unknown }).__walk = rec;
  const commands: CommandMessage[] = [];
  const runtime = createInProcessRuntime({
    seed: 1, physicsWorld: kind, dt: 1 / 60, onCommand: (command) => commands.push(command),
    playScene: {
      name: "Walk", viewportMode: kind, folders: [],
      settings: { ...createDefaultSceneSettings(), physicsWorld: kind, gravity: [0, -9.81 * M, 0] },
      actors: [...scene, createActor("walker", "walker", {
        classId: "Walker", transform: { position: walker, rotation: IDENTITY, scale: [1, 1, 1] },
        components: [{ id: "motor", classId: "MovementComponent", properties: {} }] as SerializedComponent[],
      })],
    },
  });
  await runtime.loadScripts([walkerScript(start, jumpAt), ...scripts]);
  await runtime.realizePlayWorld();
  await runtime.loadPhysics();
  runtime.start();
  try {
    for (let i = 0; i < ticks; i++) runtime.tick();
  } finally { runtime.stop(); }
  return rec.track;
}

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
    expect(hits).toEqual([]);
  });
});
