import { describe, expect, it } from "vitest";
import { createActor, createDefaultSceneSettings, UNITS_PER_METRE, type SerializedActor, type SerializedComponent } from "@haptic/core";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { createInProcessRuntime } from "./driver";
import type { CompiledScript } from "./script-host";
import { compileClassScript, graphNode, wire } from "./testing/graph-scenario";

/** A Kinematic Rigid Body that a script moves (Set Actor Location, a tween) pushes and carries Dynamic ones, as the Physics page says. */
const M = UNITS_PER_METRE;
type Kind = "3d" | "2d";
const registry = createDefaultNodeRegistry();

function block(id: string, kind: Kind, [x, y]: [number, number], motionType: string, [hx, hy]: [number, number], extra: Partial<SerializedActor> = {}): SerializedActor {
  const shape = kind === "3d" ? { kind: "box", halfExtents: { x: hx * M, y: hy * M, z: hx * M } } : { kind: "box2d", halfExtents: { x: hx * M, y: hy * M } };
  return createActor(id, id, {
    transform: { position: [x * M, y * M, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
    components: [
      { id: `${id}-body`, classId: "RigidBodyComponent", properties: { motionType } },
      { id: `${id}-shape`, classId: "ColliderComponent", properties: { shape } },
    ] as SerializedComponent[], ...extra,
  });
}

/** A class that moves its actor: each `event`, `body` runs with the actor's place `p`, the time `dt` and the time `t` since it began. */
const moving = (body: string, classId = "Mover", event: "onTick" | "onPhysicsTick" = "onTick"): CompiledScript => ({
  assetGuid: classId, classId, parentClassId: "Actor", anchors: [], entryPoints: [{ name: event, event, isAsync: false }],
  source: `let t = 0;
export function ${event}(ctx) { const p = ctx.self.transform.position, dt = ctx.deltaSeconds; t += dt; ${body} }`,
});

async function play(kind: Kind, actors: SerializedActor[], scripts: CompiledScript | CompiledScript[], fps: number) {
  const runtime = createInProcessRuntime({
    seed: 1, physicsWorld: kind, playSceneGuid: "scene",
    playScene: { name: "Lifts", viewportMode: kind, settings: { ...createDefaultSceneSettings(kind), physicsWorld: kind }, folders: [], actors },
  });
  await runtime.loadScripts([scripts].flat());
  await runtime.realizePlayWorld();
  await runtime.loadPhysics();
  runtime.start();
  const place = (id: string) => runtime.getPhysicsSync()!.getBackend().getBodyTransform(`body:${id}`)!.position;
  return { runtime, place, run: (seconds: number, each: () => void = () => {}) => { for (let i = 0; i < seconds * fps; i++) { runtime.frame(1 / fps); each(); } } };
}

describe.each(["3d", "2d"] as const)("a Kinematic body moved by a script in %s", (kind) => {
  const crateOn = () => block("crate", kind, [0, 0.36], "dynamic", [0.25, 0.25]);
  const lift = () => block("lift", kind, [0, 0], "kinematic", [1, 0.1], { classId: "Mover" });

  it.each([
    ["one physics step a frame", 60, ""], ["three steps a frame", 20, ""], ["frames without a step", 144, ""],
    ["a trace after each move", 60, "ctx.lineTrace({ x: 0, y: 9000, z: 0 }, { x: 0, y: -9000, z: 0 });"],
  ])("carries what stands on it up at 3 m a second, with %s", async (_how, fps, after) => {
    const game = await play(kind, [lift(), crateOn()], moving(`if (t < 0.3) return; ctx.setActorLocation(ctx.self, { x: p.x, y: p.y + ${3 * M} * dt, z: p.z }); ${after}`), fps);
    try {
      game.run(0.25);
      const gaps: number[] = [];
      game.run(1.5, () => gaps.push(game.place("crate").y - game.place("lift").y - 0.35 * M));
      expect(game.place("lift").y).toBeGreaterThan(4 * M);
      // It has a speed of its own while it moves.
      expect(game.runtime.getPhysicsSync()!.actorBodyVelocity("lift")!.linear.y / M).toBeCloseTo(3, fps === 144 ? -1 : 1);
      // It stays on it, to what a step more or less in a frame is worth.
      expect(Math.min(...gaps)).toBeGreaterThan(-0.05 * M);
      expect(Math.max(...gaps)).toBeLessThan(0.05 * M);
    } finally { game.runtime.stop(); }
  });

  it("pushes what is in its way", async () => {
    const game = await play(kind, [
      block("floor", kind, [0, -0.5], "static", [50, 0.5]), block("door", kind, [-1.2, 1], "kinematic", [0.1, 0.9], { classId: "Mover" }), block("crate", kind, [0, 0.26], "dynamic", [0.25, 0.25]),
    ], moving(`if (t > 1) return; ctx.setActorLocation(ctx.self, { x: p.x + ${3 * M} * dt, y: p.y, z: p.z });`), 60);
    try {
      const gaps: number[] = [];
      game.run(1.5, () => gaps.push(game.place("crate").x - game.place("door").x - 0.35 * M));
      expect(game.place("door").x).toBeGreaterThan(1.7 * M);
      expect(Math.min(...gaps)).toBeGreaterThan(-0.12 * M);
      expect(game.place("crate").x).toBeGreaterThan(2 * M);
    } finally { game.runtime.stop(); }
  });

  it("is put in its new place by a Teleport, through what lies between, and leaves what stood on it", async () => {
    const game = await play(kind, [lift(), crateOn(), block("bystander", kind, [2.5, 0], "dynamic", [0.25, 0.25])],
      moving(`if (t < 0.3 || globalThis.__jumped === ctx.self) return; globalThis.__jumped = ctx.self; ctx.teleportActor(ctx.self, { x: ${5 * M}, y: 0, z: 0 }, { pitch: 0, yaw: 0, roll: 0 }, false);`), 60);
    try {
      game.runtime.getPhysicsSync()!.setActorLinearVelocity("bystander", { x: 0, y: 0, z: 0 });
      game.run(0.5);
      expect(game.place("lift").x).toBeCloseTo(5 * M, 0);
      expect(Math.abs(game.place("crate").x)).toBeLessThan(0.05 * M);
      expect(Math.abs(game.place("bystander").x - 2.5 * M)).toBeLessThan(0.05 * M);
      expect(game.runtime.getPhysicsSync()!.actorBodyVelocity("lift")!.linear.x).toBeCloseTo(0);
    } finally { game.runtime.stop(); }
  });

  it.each([60, 20])("moves as far as Event Physics Tick says at %i frames a second, and a child that Event Tick moves keeps to it", async (fps) => {
    const slides = moving(`ctx.setActorLocation(ctx.self, { x: p.x + ${M} * dt, y: p.y, z: 0 });`, "Shelf");
    const lifts = moving(`ctx.setActorLocation(ctx.self, { x: 0, y: p.y + ${2 * M} * dt, z: 0 });`, "Mover", "onPhysicsTick");
    const game = await play(kind, [lift(), block("shelf", kind, [2, 0], "kinematic", [0.3, 0.1], { parentId: "lift", classId: "Shelf" })], [slides, lifts], fps);
    try {
      game.run(1);
      const at = (id: string) => game.runtime.getWorld().findActor(id)!.transform.position;
      // To a frame more or less.
      expect(Math.abs(at("lift").y / M - 2)).toBeLessThan(0.11);
      expect(Math.abs(at("shelf").x / M - 3)).toBeLessThan(0.06);
      expect(at("shelf").y).toBeCloseTo(0, 1);
    } finally { game.runtime.stop(); }
  });

  // Held until 0.3 s, then put 2 m up and let go in the same event: by Set Motion Type, or by writing the Rigid Body's Motion Type itself.
  it.each([
    ["Set Motion Type", 60, `ctx.setMotionType(ctx.self, "Dynamic");`], ["Set Motion Type after a trace", 60, `ctx.lineTrace({ x: 0, y: 9000, z: 0 }, { x: 0, y: -9000, z: 0 }); ctx.setMotionType(ctx.self, "Dynamic");`],
    ["Set Motion Type in a slow frame", 20, `ctx.setMotionType(ctx.self, "Dynamic");`], ["its component's variable", 60, `ctx.self.components[0].setVariable("motionType", "dynamic");`],
  ])("falls from where the script put it when it turns Dynamic in the same event, by %s", async (_how, fps, letGo) => {
    const game = await play(kind, [block("ball", kind, [0, 0], "kinematic", [0.25, 0.25], { classId: "Mover" })],
      moving(`if (t < 0.3 || globalThis.__letGo === ctx.self) return; globalThis.__letGo = ctx.self; ctx.setActorLocation(ctx.self, { x: 0, y: ${2 * M}, z: 0 }); ${letGo}`), fps);
    try {
      const heights: number[] = [];
      game.run(0.6, () => heights.push(game.place("ball").y / M));
      expect(Math.max(...heights)).toBeGreaterThan(1.9);
      expect(heights.at(-1)).toBeLessThan(1.8);
      expect(heights.at(-1)).toBeGreaterThan(1);
    } finally { game.runtime.stop(); }
  });

  it("carries what stands on it when a Tween moves it", async () => {
    const to = { x: 0, y: 3 * M, z: 0 };
    const script = compileClassScript({ registry, classId: "Mover", graph: { id: "event-graph", kind: "event",
      nodes: [graphNode(registry, "begin", "flow.event.beginPlay"), graphNode(registry, "tween", "tween.actorPosition", { "default:a": { x: 0, y: 0, z: 0 }, "default:b": to, "default:duration": 1.5 })],
      edges: [wire("begin", "execOut", "tween", "execIn")] } });
    const game = await play(kind, [lift(), crateOn()], script, 60);
    try {
      let lowest = Infinity;
      game.run(1.4, () => { lowest = Math.min(lowest, game.place("crate").y - game.place("lift").y - 0.35 * M); });
      expect(game.place("lift").y).toBeGreaterThan(2.5 * M);
      expect(lowest).toBeGreaterThan(-0.05 * M);
    } finally { game.runtime.stop(); }
  });
});
