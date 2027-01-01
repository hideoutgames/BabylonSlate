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

const boxOf = (kind: Kind, hx: number, hy: number) =>
  kind === "3d" ? { kind: "box", halfExtents: { x: hx * M, y: hy * M, z: hx * M } } : { kind: "box2d", halfExtents: { x: hx * M, y: hy * M } };

function block(id: string, kind: Kind, [x, y]: [number, number], motionType: string, [hx, hy]: [number, number], extra: Partial<SerializedActor> = {}): SerializedActor {
  const shape = boxOf(kind, hx, hy);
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
  const asleep = (id: string) => !runtime.getPhysicsSync()!.getBackend().didBodyMoveLastStep!(`body:${id}`);
  return { runtime, place, asleep, run: (seconds: number, each: () => void = () => {}) => { for (let i = 0; i < seconds * fps; i++) { runtime.frame(1 / fps); each(); } } };
}

/** The speed of a body that a script moves at `speed`. At 144 frames a second a step has two or three frames' way in turn. */
function expectSpeed(actual: number, speed: number, fps: number): void {
  const ways = fps === 144 ? [2, 3].map((frames) => (speed * frames * 60) / fps) : [speed];
  const off = Math.min(...ways.map((way) => Math.abs(actual - way)));
  expect(off, `${actual} m a second, not ${ways.join(" or ")}`).toBeLessThan(0.05);
}

describe.each(["3d", "2d"] as const)("a Kinematic body moved by a script in %s", (kind) => {
  const crateOn = () => block("crate", kind, [0, 0.36], "dynamic", [0.25, 0.25]);
  /** A trigger on a Static actor of its own, attached to `parentId`. */
  const zone = (id: string, [x, y]: [number, number], [hx, hy]: [number, number], parentId: string | undefined, classId = "Actor") => createActor(id, id, {
    ...(parentId ? { parentId } : {}), classId, transform: { position: [x * M, y * M, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
    components: [
      { id: `${id}-body`, classId: "RigidBodyComponent", properties: { motionType: "static" } },
      { id: `${id}-shape`, classId: "ColliderComponent", properties: { shape: boxOf(kind, hx, hy), isTrigger: true } },
    ] as SerializedComponent[],
  });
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
      expectSpeed(game.runtime.getPhysicsSync()!.actorBodyVelocity("lift")!.linear.y / M, 3, fps);
      // It stays on it, to what a step more or less in a frame is worth.
      expect(Math.min(...gaps)).toBeGreaterThan(-0.05 * M);
      expect(Math.max(...gaps)).toBeLessThan(0.05 * M);
    } finally { game.runtime.stop(); }
  });

  // What looks at the lift where it goes must not take its grip: in 3D a body that leaves the world loses its contacts.
  it.each([20, 60, 144].flatMap((fps) => ["nothing", "a trace", "a trace, a second move and a second trace", "a character"].map((seen) => [seen, fps] as const)))("carries what stands on it sideways while %s looks at it, at %i frames a second", async (seen, fps) => {
    const trace = "ctx.lineTrace({ x: p.x, y: 9000, z: 0 }, { x: p.x, y: -9000, z: 0 });", move = (share: number) => `ctx.setActorLocation(ctx.self, { x: p.x + ${share * 1.5 * M} * Math.sin(t) * dt, y: p.y, z: p.z });`;
    // In 3D the character stays where it is in the world, so the crate must not reach it.
    const hero = createActor("hero", "hero", { transform: { position: [3 * M, 1.05 * M, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, components: [{ id: "walk", classId: "MovementComponent", properties: {} }] as SerializedComponent[] });
    const game = await play(kind, [block("lift", kind, [0, 0], "kinematic", [4, 0.1], { classId: "Mover" }), block("crate", kind, [-1, 0.36], "dynamic", [0.25, 0.25]), ...(seen === "a character" ? [hero] : [])],
      moving(seen === "a trace" ? `${move(1)} ${trace}` : seen.startsWith("a trace,") ? `${move(0.5)} ${trace} ${move(0.5)} ${trace}` : move(1)), fps);
    try {
      game.run(0.2);
      const from = game.place("crate").x - game.place("lift").x;
      let furthest = 0;
      game.run(4, () => { furthest = Math.max(furthest, Math.abs(game.place("crate").x - game.place("lift").x - from)); });
      expect(game.place("lift").x).toBeGreaterThan(2 * M);
      // At 144 the steps get two or three frames' way in turn, and it slips a little at each change.
      expect(furthest).toBeLessThan((fps === 144 ? 0.5 : 0.05) * M);
    } finally { game.runtime.stop(); }
  });

  it.each([["", 60], ["", 20], ["ctx.lineTrace({ x: 0, y: 9000, z: 0 }, { x: 0, y: -9000, z: 0 });", 60]])("tells the speed of its last step, and none once it stays or is teleported %s at %i frames a second", async (trace, fps) => {
    const speeds: number[][] = [];
    (globalThis as { __speeds?: number[][] }).__speeds = speeds;
    const game = await play(kind, [lift()], moving(`
      const speed = () => ctx.physicsVelocity(ctx.self, false).y / ${M};
      const before = speed();
      if (t < 1) ctx.setActorLocation(ctx.self, { x: 0, y: p.y + ${3 * M} * dt, z: 0 });
      else if (t > 1.5 && t < 2) ctx.teleportActor(ctx.self, { x: 0, y: p.y + ${3 * M} * dt, z: 0 }, { pitch: 0, yaw: 0, roll: 0 }, false);
      ${trace}
      globalThis.__speeds.push([t, before, speed()]);`), fps);
    try {
      game.run(2);
      const during = (from: number, to: number) => new Set(speeds.filter(([t]) => t! > from && t! < to).flatMap(([, before, after]) => [Math.round(before!), Math.round(after!)]));
      expect([...during(0.2, 1)]).toEqual([3]);
      expect([...during(1.2, 1.5)]).toEqual([0]);
      expect([...during(1.55, 2)]).toEqual([0]);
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

  // Every node that moves or turns an actor, 2 m to the side or by a right angle, with its Teleport checkbox.
  const right = "{ pitch: 0, yaw: 0, roll: 40 }", aside = `{ x: ${2 * M}, y: 0, z: 0 }`, turned = "{ x: 0, y: 0, z: Math.sin(Math.PI / 9), w: Math.cos(Math.PI / 9) }";
  it.each([
    ["Set Actor Location", (on: string) => `ctx.setActorLocation(ctx.self, ${aside}${on})`],
    ["Set Actor Location with its numbers", (on: string) => `ctx.setActorLocationXYZ(ctx.self, ${2 * M}, 0, 0${on})`],
    ["Set Actor World Location", (on: string) => `ctx.setActorWorldLocation(ctx.self, ${aside}${on})`],
    ["Add Actor World Offset", (on: string) => `ctx.addActorWorldOffset(ctx.self, ${aside}${on})`],
    ["Add Actor Local Offset", (on: string) => `ctx.addActorLocalOffset(ctx.self, ${aside}${on})`],
    ["Set Actor Transform", (on: string) => `ctx.setActorTransform(ctx.self, { position: ${aside}, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } }${on})`],
    ["Set Actor Rotation", (on: string) => `ctx.setActorRotation(ctx.self, ${right}${on})`],
    ["Set Actor World Rotation", (on: string) => `ctx.setActorWorldRotation(ctx.self, ${right}${on})`],
    ["Add Actor Local Rotation", (on: string) => `ctx.addActorLocalRotation(ctx.self, ${right}${on})`],
    ["Add Actor World Rotation", (on: string) => `ctx.addActorWorldRotation(ctx.self, ${right}${on})`],
    ["a turn by Set Actor Transform", (on: string) => `ctx.setActorTransform(ctx.self, { position: { x: 0, y: 0, z: 0 }, rotation: ${turned}, scale: { x: 1, y: 1, z: 1 } }${on})`],
  ])("puts the body and what is attached to it there with Teleport on, and takes them there with it off: %s", async (_node, call) => {
    const turns = call("").includes("otation(") || call("").includes("sin");
    // Something for the body and something for its arm to pass, that neither meets where it starts or ends.
    const [plank, onWay, byArm] = turns ? [[1, 0.1], [0.75, 0.27], [-0.51, 1.41]] as const : [[0.3, 0.1], [1, 0], [1, 1.5]] as const;
    const ball = (id: string, at: readonly [number, number]) => {
      const actor = block(id, kind, [...at], "dynamic", [0.08, 0.08]);
      (actor.components as SerializedComponent[])[0]!.properties = { motionType: "dynamic", gravityScale: 0 };
      return actor;
    };
    const seen: Record<string, number[]> = {};
    for (const on of ["", ", true"]) {
      const game = await play(kind, [
        block("lift", kind, [0, 0], "kinematic", [...plank], { classId: "Mover" }), block("arm", kind, [0, 1.5], "kinematic", [0.1, 0.1], { parentId: "lift" }),
        ball("on-way", onWay), ball("by-arm", byArm),
      ], moving(`if (t < 0.3 || globalThis.__went === ctx.self) return; globalThis.__went = ctx.self; ${call(on)};`), 60);
      try {
        const sync = game.runtime.getPhysicsSync()!;
        let speed = 0, armSpeed = 0;
        const fastest = (id: string) => { const { linear, angular } = sync.actorBodyVelocity(id)!; return Math.max(Math.hypot(linear.x, linear.y) / M, Math.abs(angular.z)); };
        game.run(0.4, () => { speed = Math.max(speed, fastest("lift")); armSpeed = Math.max(armSpeed, fastest("arm")); });
        const pushed = (id: string, [x, y]: readonly [number, number]) => { const at = game.place(id); return Math.hypot(at.x / M - x, at.y / M - y); };
        seen[on] = [speed, armSpeed, pushed("on-way", onWay), pushed("by-arm", byArm)];
        const arm = game.place("arm"), { position } = game.runtime.getWorld().findActor("arm")!.transform;
        expect(Math.hypot(arm.x, arm.y - 1.5 * M)).toBeGreaterThan(M / 2);
        expect(Math.hypot(position.x, position.y - 1.5 * M)).toBeLessThan(0.01);
      } finally { game.runtime.stop(); }
    }
    // Taken there, it and its arm have a speed, and push what they pass; put there they have none and pass nothing.
    // Rapier looks for no thin body between two places of a kinematic one, and neither does Havok along a turn.
    expect(Math.min(...(kind === "3d" && !turns ? seen[""]! : seen[""]!.slice(0, 2)))).toBeGreaterThan(0.1);
    expect(Math.max(...seen[", true"]!)).toBeLessThan(0.001);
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

  // The lift goes up 3 m a second in Event Tick; between the steps of a frame its Event Physics Tick writes its place again.
  it.each([20, 30])("keeps what is attached to it where it was authored at %i frames a second, whatever writes it between two steps", async (fps) => {
    const script: CompiledScript = { assetGuid: "Mover", classId: "Mover", parentClassId: "Actor", anchors: [],
      entryPoints: ["onTick", "onPhysicsTick"].map((event) => ({ name: event, event, isAsync: false })),
      source: `let step = 0;
export function onTick(ctx) { const p = ctx.self.transform.position; step = 0; ctx.setActorLocation(ctx.self, { x: p.x, y: p.y + ${3 * M} * ctx.deltaSeconds, z: p.z }); }
export function onPhysicsTick(ctx) { const p = ctx.self.transform.position; if (++step === 2) ctx.setActorLocation(ctx.self, { x: p.x + 0.5, y: p.y, z: p.z }); }` };
    const game = await play(kind, [
      lift(), block("door", kind, [2, 1], "kinematic", [0.1, 0.5], { parentId: "lift" }), block("handle", kind, [0.3, 0], "kinematic", [0.05, 0.05], { parentId: "door" }),
      zone("range", [0, 1], [0.5, 0.5], "lift"),
    ], script, fps);
    try {
      const own = (id: string) => { const { x, y } = game.runtime.getWorld().findActor(id)!.transform.position; return [x / M, y / M]; };
      const off = new Set<string>();
      let from = 0;
      game.run(1, () => {
        const at = game.place("lift");
        for (const [id, x, y] of [["door", 2, 1], ["handle", 0.3, 0], ["range", 0, 1]] as const) {
          const [ownX, ownY] = own(id);
          if (Math.hypot(ownX! - x, ownY! - y) > 1e-4) off.add(`${id} at ${ownX}, ${ownY}`);
        }
        for (const [id, x, y] of [["door", 2, 1], ["handle", 2.3, 1], ["range", 0, 1]] as const) {
          const body = game.place(id);
          if (Math.hypot(body.x - at.x - x * M, body.y - at.y - y * M) > 0.01) off.add(`the body of ${id} ${body.x - at.x}, ${body.y - at.y} from the lift`);
        }
        expect(at.y).toBeGreaterThan(from);
        from = at.y;
      });
      expect([...off]).toEqual([]);
    } finally { game.runtime.stop(); }
  });

  // Event Tick takes it up 3 m a second and turns it half round in one. Each third step, at 20 frames a second the second
  // of each frame, Event Physics Tick writes another part of its place: what the frame has left of the rest goes on.
  it.each([20, 60, 144].flatMap((fps) => [
    ["moves it sideways", fps, "ctx.setActorLocation(ctx.self, { x: p.x + 1.5, y: p.y, z: p.z });", 0.3, 3, 180],
    // On the axis it writes, the frame's way ends where the write says: a third of it is done by then.
    ["moves it up and down by turns", fps, "ctx.setActorLocation(ctx.self, { x: p.x, y: p.y + (step % 2 ? 2 : -2), z: p.z });", 0, fps === 20 ? 1 : 3, 180],
    ["holds its turn", fps, "ctx.setActorRotation(ctx.self, { pitch: 0, yaw: 0, roll: 0 });", 0, 3, null],
  ] as [string, number, string, number, number, number | null][]))("keeps the rest of its speed when a script %s between the steps of a frame, at %i frames a second", async (_what, fps, write, aside, up, turned) => {
    const script: CompiledScript = { ...moving(""), entryPoints: ["onTick", "onPhysicsTick"].map((event) => ({ name: event, event, isAsync: false })),
      source: `let roll = 0, step = 0;
export function onTick(ctx) { const p = ctx.self.transform.position; roll += 180 * ctx.deltaSeconds; ctx.setActorLocation(ctx.self, { x: p.x, y: p.y + ${3 * M} * ctx.deltaSeconds, z: p.z }); ctx.setActorRotation(ctx.self, { pitch: 0, yaw: 0, roll }); }
export function onPhysicsTick(ctx) { const p = ctx.self.transform.position; if (step++ % 3 === 1) { ${write} } }` };
    const game = await play(kind, [lift()], script, fps);
    try {
      game.run(1);
      const { position, rotation } = game.runtime.getWorld().findActor("lift")!.transform;
      expect(position.x / M).toBeCloseTo(aside, 1);
      expect(position.y / M).toBeCloseTo(up, 1);
      if (turned !== null) expect(2 * Math.acos(Math.min(1, Math.abs(rotation.w))) * 180 / Math.PI).toBeCloseTo(turned, -1);
    } finally { game.runtime.stop(); }
  });

  // Physics holds places in single precision, so what it writes back after a step is not quite the share it was sent: that
  // must not look like a script's write. The lift does not turn, and its ways are no whole numbers of a step.
  it.each([20, 60, 144].flatMap((fps) => [[0, 15], [500, 15], [0, 10], [500, 14.7], [20_000, 14.7]].flatMap(([from, way]) => [
    ["moves it sideways", "ctx.setActorLocation(ctx.self, { x: p.x + 1.5, y: p.y, z: p.z });"], ["turns it", "ctx.setActorRotation(ctx.self, { pitch: 0, yaw: 0, roll: step });"], ["makes it larger", "ctx.setActorScale(ctx.self, { x: 1 + step / 100, y: 1, z: 1 });"],
  ].map(([what, write]) => [what, fps, way, from, write] as [string, number, number, number, string]))))("goes all its way when a script %s between the steps of a frame, at %i frames a second, %f units in a twentieth of a second, from %i", async (what, fps, way, from, write) => {
    const script: CompiledScript = { ...moving(""), entryPoints: ["onTick", "onPhysicsTick"].map((event) => ({ name: event, event, isAsync: false })),
      source: `let step = 0;
export function onTick(ctx) { const p = ctx.self.transform.position; ctx.setActorLocation(ctx.self, { x: p.x, y: p.y + ${way * 20} * ctx.deltaSeconds, z: p.z }); }
export function onPhysicsTick(ctx) { const p = ctx.self.transform.position; if (step++ % 3 === 1) { ${write} } }` };
    const game = await play(kind, [block("lift", kind, [from / M, from / M], "kinematic", [1, 0.1], { classId: "Mover" })], script, fps);
    try {
      game.run(1);
      const { x, y } = game.runtime.getWorld().findActor("lift")!.transform.position;
      expect(y - from).toBeCloseTo(way * 20, 0);
      expect(x - from).toBeCloseTo(what === "moves it sideways" ? 30 : 0, 0);
    } finally { game.runtime.stop(); }
  });

  // A character makes the lift it may meet look ahead, which costs something for each such body and step.
  it.each([
    ["the one a character walks up to, not those far from it", 0, {}, null, ["near"]], ["none when every character is far", 60, {}, null, []],
    ["none for a Movement that is off", 0, { enabled: false }, null, []], ["none for one that a ragdoll holds", 0, {}, "hero", []],
    ["a far one that comes at a character", 0, {}, null, ["near", "fast"]],
  ] as const)("looks ahead at %s", async (what, at, movement, held, seen) => {
    const hero = createActor("hero", "hero", { transform: { position: [at * M, 1.2 * M, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, components: [{ id: "walk", classId: "MovementComponent", properties: { ...movement } }] as SerializedComponent[] });
    const fast = what.includes("comes at");
    const game = await play(kind, [
      block("near", kind, [1.5, 0], "kinematic", [1, 0.1], { classId: "Mover" }), block("far", kind, [30, 0], "kinematic", [1, 0.1], { classId: "Mover" }),
      block("floor", kind, [at, -0.5], "static", [1, 0.5]), hero,
      ...(fast ? [block("fast", kind, [-8, 2], "kinematic", [0.2, 0.2], { classId: "Bullet" })] : []),
    ], [moving(`ctx.setActorLocation(ctx.self, { x: p.x, y: p.y + 0.5 * dt, z: p.z });`),
      moving(`ctx.setActorLocation(ctx.self, { x: p.x + ${150 * M} * dt, y: p.y, z: p.z });`, "Bullet")], 60);
    try {
      const sync = game.runtime.getPhysicsSync()!, backend = sync.getBackend(), ahead = new Set<string>();
      if (held) sync.suppressActorBody(game.runtime.getWorld().findActor(held)!, true);
      const { standAhead, teleportBody } = backend, { lookAhead } = sync;
      let looking = false;
      sync.lookAhead = () => { looking = true; lookAhead.call(sync); looking = false; };
      if (standAhead) backend.standAhead = (bodies) => { if (looking) for (const { bodyId } of bodies) ahead.add(bodyId); standAhead.call(backend, bodies); };
      backend.teleportBody = (bodyId, ...rest) => { if (looking) ahead.add(bodyId); teleportBody.call(backend, bodyId, ...rest); };
      game.run(fast ? 0.05 : 0.2);
      expect([...ahead].sort()).toEqual(seen.map((id) => `body:${id}`).sort());
    } finally { game.runtime.stop(); }
  });

  it("reads, in Event Physics Tick, the place Event Tick moved it to first and then where each step of the frame took it", async () => {
    const seen: number[] = [];
    (globalThis as { __seen?: number[] }).__seen = seen;
    const script: CompiledScript = { ...moving(""), entryPoints: ["onTick", "onPhysicsTick"].map((event) => ({ name: event, event, isAsync: false })),
      source: `export function onTick(ctx) { const p = ctx.self.transform.position; ctx.setActorLocation(ctx.self, { x: p.x, y: p.y + 15, z: p.z }); }
export function onPhysicsTick(ctx) { globalThis.__seen.push(ctx.self.transform.position.y); }` };
    const game = await play(kind, [lift()], script, 20);
    try {
      game.run(0.1);
      expect(seen.map((y) => Math.round(y * 100) / 100)).toEqual([15, 5, 10, 30, 20, 25]);
    } finally { game.runtime.stop(); }
  });

  // A thrown crate: a script moves it 3 m a second, and in its last move lets it go.
  it.each([20, 60, 144].flatMap((fps) => [
    ["without a move", `if (t < 1) { MOVE } else LET_GO`], ["in the event that moves it", `MOVE if (t >= 1) LET_GO`], ["before it moves it", `if (t >= 1) LET_GO MOVE`],
    ["after it moved it and made a trace", `MOVE ctx.lineTrace({ x: 0, y: 9000, z: 0 }, { x: 0, y: -9000, z: 0 }); if (t >= 1) LET_GO`],
  ].flatMap(([how, body]) => [["Set Motion Type", `{ gone = true; ctx.setMotionType(ctx.self, "Dynamic"); }`], ["its component's variable", `{ gone = true; ctx.self.components[0].setVariable("motionType", "dynamic"); }`]]
    .map(([by, letGo]) => [how, by, fps, body!.replace("MOVE", `ctx.setActorLocation(ctx.self, { x: p.x + ${3 * M} * dt, y: p.y, z: p.z });`).replace("LET_GO", letGo!)] as [string, string, number, string]))))("flies on with the speed it had when a script lets it go %s, by %s, at %i frames a second", async (_how, _by, fps, body) => {
    const script = moving(`if (gone) return; ${body}`);
    const game = await play(kind, [block("crate", kind, [0, 50], "kinematic", [0.25, 0.25], { classId: "Mover" })], { ...script, source: `let gone = false;\n${script.source}` }, fps);
    try {
      game.run(0.9);
      const held = game.runtime.getPhysicsSync()!.actorBodyVelocity("crate")!.linear.x;
      game.run(0.2);
      const from = game.place("crate"), { linear } = game.runtime.getPhysicsSync()!.actorBodyVelocity("crate")!;
      for (const speed of [held, linear.x]) expectSpeed(speed / M, 3, fps);
      game.run(0.5);
      expect(game.place("crate").x - from.x).toBeCloseTo(linear.x / 2, -1);
      expect(from.y - game.place("crate").y).toBeGreaterThan(M);
    } finally { game.runtime.stop(); }
  });

  // A Movement event runs inside the physics step: the body it moves goes there in that step and stays.
  it.each([[0.37, 0], [1, 0], [0.37, 1.13], [-0.83, 0.71], [1.5, -0.25]])("goes where a Movement event moves it, by %f and %f m, and no further", async (x, y) => {
    const hero = createActor("hero", "hero", { classId: "Hero", transform: { position: [0, 1.2 * M, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, components: [{ id: "walk", classId: "MovementComponent", properties: {} }] as SerializedComponent[] });
    const landed: CompiledScript = { assetGuid: "Hero", classId: "Hero", parentClassId: "Actor", anchors: [],
      entryPoints: [{ name: "landed", event: "onMovementLanded", isAsync: false, componentId: "walk" }],
      source: `export function landed(ctx) { const lift = ctx.getAllActorsOfClass("Mover")[0], p = lift.transform.position; ctx.setActorLocation(lift, { x: p.x + ${x * M}, y: p.y + ${y * M}, z: p.z }); }` };
    const game = await play(kind, [block("floor", kind, [0, -0.5], "static", [5, 0.5]), hero, block("lift", kind, [20, 0], "kinematic", [1, 0.1], { classId: "Mover" })], [landed, moving("")], 60);
    try {
      const places = new Set<string>();
      const inMetres = ({ x: atX, y: atY }: { x: number; y: number }) => `${(atX / M).toFixed(4)}, ${(atY / M).toFixed(4)}`;
      game.run(2, () => places.add(inMetres(game.place("lift"))));
      expect([...places]).toEqual(["20.0000, 0.0000", inMetres({ x: (20 + x) * M, y: y * M })]);
      expect(inMetres(game.runtime.getWorld().findActor("lift")!.transform.position)).toBe(inMetres({ x: (20 + x) * M, y: y * M }));
      const { linear } = game.runtime.getPhysicsSync()!.actorBodyVelocity("lift")!;
      expect(Math.hypot(linear.x, linear.y, linear.z)).toBeCloseTo(0, 3);
    } finally { game.runtime.stop(); }
  });

  // At 20 frames a second the lift passes 10 cm a frame: a range that ran ahead of it and back would find the crate twice.
  // A trace or a character makes physics look at it where it goes before the step takes it there.
  it.each([[20, ""], [30, ""], [60, ""], [20, "trace"], [60, "trace"], [20, "character"], [60, "character"]])("begins and ends each overlap of a trigger attached to it once at %i frames a second %s", async (fps, seen) => {
    const events: string[] = [];
    (globalThis as { __overlaps?: string[] }).__overlaps = events;
    const hears: CompiledScript = { assetGuid: "Range", classId: "Range", parentClassId: "Actor", anchors: [],
      entryPoints: ["range-shape", "gate-shape"].flatMap((componentId) => ["onBeginOverlap", "onEndOverlap"].map((event) => ({ name: event, event, isAsync: false, componentId }))),
      source: `const name = (ctx) => ctx.self.guid.includes("gate") ? "gate " : "";
export function onBeginOverlap(ctx) { globalThis.__overlaps.push(name(ctx) + "begin"); }
export function onEndOverlap(ctx) { globalThis.__overlaps.push(name(ctx) + "end"); }` };
    const crates = [-1.13, -0.31, 0.52, 1.37].map((y, index) => block(`crate-${index}`, kind, [2, y + 1.5], "dynamic", [0.1, 0.1]));
    for (const crate of crates) (crate.components as SerializedComponent[])[0]!.properties = { motionType: "dynamic", gravityScale: 0 };
    // The lift itself passes a gate that stands still.
    const gate = zone("gate", [-0.8, 2], [0.1, 0.1], undefined, "Range");
    const game = await play(kind, [lift(), zone("range", [2, -1], [0.2, 0.2], "lift", "Range"), ...crates, gate, ...(seen === "character" ? [rider()] : [])],
      [moving(`ctx.setActorLocation(ctx.self, { x: p.x, y: p.y + ${2 * M} * dt, z: p.z }); ${seen === "trace" ? "ctx.lineTrace({ x: 0, y: 9000, z: 0 }, { x: 0, y: -9000, z: 0 });" : ""}`), hears], fps);
    try {
      // Past the last crate, which ends at 2.97 m.
      const lifted = () => game.runtime.getWorld().findActor("lift")!.transform.position.y;
      for (let frame = 0; frame < 1000 && lifted() < 4.5 * M; frame++) game.run(1 / fps);
      expect(events.filter((event) => !event.startsWith("gate"))).toEqual(["begin", "end", "begin", "end", "begin", "end", "begin", "end"]);
      expect(events.filter((event) => event.startsWith("gate"))).toEqual(["gate begin", "gate end"]);
    } finally { game.runtime.stop(); }
  });

  // Set back 20 m in one frame, over a crate half way there: 1200 m a second at 60 frames a second, 400 m a second a step at 20.
  it.each([60, 20])("is put at a place more than 200 m a second away, at %i frames a second, and pushes and carries nothing there", async (fps) => {
    const game = await play(kind, [lift(), crateOn(), block("between", kind, [10, 0], "dynamic", [0.25, 0.25], { classId: "Floating" })],
      moving(`if (t < 0.3 || globalThis.__setBack === ctx.self) return; globalThis.__setBack = ctx.self; ctx.setActorLocation(ctx.self, { x: ${20 * M}, y: 0, z: 0 });`), fps);
    try {
      game.runtime.getPhysicsSync()!.setActorLinearVelocity("between", { x: 0, y: 0, z: 0 });
      game.run(0.5);
      expect(game.place("lift").x).toBeCloseTo(20 * M, 0);
      expect(Math.abs(game.place("crate").x)).toBeLessThan(0.01 * M);
      expect(Math.abs(game.place("between").x - 10 * M)).toBeLessThan(0.01 * M);
      expect(game.runtime.getPhysicsSync()!.actorBodyVelocity("lift")!.linear.x).toBeCloseTo(0);
    } finally { game.runtime.stop(); }
  });

  /** A character that Movement moves by its own capsule, 180 cm tall, standing on the lift. */
  const rider = () => createActor("rider", "rider", {
    transform: { position: [0, 1.02 * M, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
    components: [{ id: "motor", classId: "MovementComponent", properties: {} }] as SerializedComponent[],
  });

  it.each([[60, 3], [20, 3], [60, -3], [20, -3], [60, 6]])("keeps a character that Movement moves standing on it, at %i frames a second and %i m a second", async (fps, speed) => {
    const game = await play(kind, [lift(), rider()], moving(`if (t < 0.3) return; ctx.setActorLocation(ctx.self, { x: 0, y: p.y + ${speed * M} * dt, z: 0 });`), fps);
    try {
      const actor = (id: string) => game.runtime.getWorld().findActor(id)!;
      const gaps: number[] = [], grounded = new Set<unknown>();
      game.run(0.25);
      game.run(1.5, () => {
        // Their bodies: the actor of a character is drawn between its last two steps.
        gaps.push(game.place("rider").y - game.place("lift").y - 100);
        grounded.add(actor("rider").components[0]!.getVariable("isGrounded"));
      });
      expect(Math.abs(actor("lift").transform.position.y / M)).toBeGreaterThan(4);
      // Its skin of 1 cm, and never in the lift.
      expect(Math.min(...gaps)).toBeGreaterThan(0.5);
      expect(Math.max(...gaps)).toBeLessThan(1.5);
      expect([...grounded]).toEqual([true]);
    } finally { game.runtime.stop(); }
  });

  it.each([[60, ""], [20, ""], [60, "character"]])("wakes a crate asleep on it, and carries it, at %i frames a second %s", async (fps, seen) => {
    const character = rider();
    character.transform = { ...character.transform, position: [0.7 * M, 1.02 * M, 0] };
    const game = await play(kind, [lift(), crateOn(), ...(seen ? [character] : [])], moving(`if (globalThis.__asleep !== ctx.self) return; ctx.setActorLocation(ctx.self, { x: 0, y: p.y + ${3 * M} * dt, z: 0 });`), fps);
    try {
      // Until it has not moved for ten frames.
      let still = 0;
      for (let frame = 0; frame < 1200 && still < 10; frame++) { game.run(1 / fps); still = game.asleep("crate") ? still + 1 : 0; }
      expect(game.asleep("crate")).toBe(true);
      (globalThis as { __asleep?: unknown }).__asleep = game.runtime.getWorld().findActor("lift");
      const gaps: number[] = [];
      game.run(1, () => gaps.push(game.place("crate").y - game.place("lift").y - 0.35 * M));
      expect(game.place("lift").y).toBeGreaterThan(2.5 * M);
      expect(Math.min(...gaps)).toBeGreaterThan(-0.05 * M);
      expect(Math.max(...gaps)).toBeLessThan(0.05 * M);
    } finally { game.runtime.stop(); }
  });

  it.each([60, 20])("stands still in a pause and goes on with what it carries, at %i frames a second", async (fps) => {
    const game = await play(kind, [lift(), crateOn(), { ...rider(), transform: { position: [0.7 * M, 1.02 * M, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } }],
      moving(`if (t < 0.3) return; ctx.setActorLocation(ctx.self, { x: 0, y: p.y + ${3 * M} * dt, z: 0 });`), fps);
    try {
      const gaps: number[] = [], heights = () => ["lift", "crate", "rider"].map((id) => game.place(id).y);
      const watch = () => gaps.push(game.place("crate").y - game.place("lift").y - 0.35 * M, game.place("rider").y - game.place("lift").y - 100);
      game.run(0.25);
      game.run(0.5, watch);
      game.runtime.setGamePaused(true);
      const before = heights();
      game.run(1);
      expect(heights()).toEqual(before);
      game.runtime.setGamePaused(false);
      game.run(0.5, watch);
      expect(game.place("lift").y).toBeGreaterThan(2.5 * M);
      expect(Math.min(...gaps)).toBeGreaterThan(-0.05 * M);
      expect(Math.max(...gaps)).toBeLessThan(0.05 * M);
    } finally { game.runtime.stop(); }
  });

  it("leaves the character it carried behind when a script sets it back 20 m", async () => {
    const game = await play(kind, [lift(), rider()], moving(`if (t < 0.3 || globalThis.__left === ctx.self) return; globalThis.__left = ctx.self; ctx.setActorLocation(ctx.self, { x: ${-20 * M}, y: 0, z: 0 });`), 60);
    try {
      game.run(0.5);
      expect(game.place("lift").x).toBeCloseTo(-20 * M, 0);
      expect(Math.abs(game.runtime.getWorld().findActor("rider")!.transform.position.x)).toBeLessThan(0.01 * M);
    } finally { game.runtime.stop(); }
  });

  // 80 m a second at 20 frames a second is 4 m a frame, and 1.33 m in each of its steps.
  it.each([[60, 80, 0], [20, 80, 0], [20, 190, 0], [20, 210, 1], [60, 190, 0], [60, 210, 1]])(
    "goes there in its steps at %i frames a second and %i m a second, or is put there above 200", async (fps, speed, put) => {
      const game = await play(kind, [lift()], moving(`if (t < 0.3) return; ctx.setActorLocation(ctx.self, { x: p.x + ${speed * M} * dt, y: 0, z: 0 });`), fps);
      try {
        game.run(0.5);
        const at = game.runtime.getWorld().findActor("lift")!.transform.position.x;
        expect(at).toBeCloseTo(game.place("lift").x, 0);
        expect(at / M).toBeGreaterThan(speed * 0.15);
        expect(game.runtime.getPhysicsSync()!.actorBodyVelocity("lift")!.linear.x / M).toBeCloseTo(put ? 0 : speed, 0);
      } finally { game.runtime.stop(); }
    });

  // 14 turns a second are 84 degrees in a step at 60, and 16 are 96: the turn is judged as the way is.
  it.each([[60, 14, 0], [60, 16, 1], [30, 14, 0]])("turns there in its steps at %i frames a second and %i turns a second, or is put there above 15", async (fps, turns, put) => {
    const game = await play(kind, [lift()], moving(`if (t < 0.3) return; ctx.setActorRotation(ctx.self, { pitch: 0, yaw: 0, roll: ${turns * 360} * t });`), fps);
    try {
      game.run(0.5);
      const { z } = game.runtime.getPhysicsSync()!.actorBodyVelocity("lift")!.angular;
      // Rapier counts no more than an eighth of a turn a step as speed, though the body turns all the way.
      expect(Math.abs(z) / (2 * Math.PI)).toBeCloseTo(put ? 0 : kind === "2d" ? 7.5 : turns, 1);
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

describe.each([
  ["at a Z-Order of 1000", -1000, 0], ["at a Z-Order of 10", -10, 0], ["turned round", 0, 180], ["turned round at a Z-Order of 1000", -1000, 180],
])("a Kinematic body moved by a script in 2D, %s", (_how, depth, yaw) => {
  /** `block` at the depth and with the turn out of the plane, which the physics engine of a 2D world has no place for. */
  const placed = (...[id, [x, y], motionType, half, extra = {}]: [string, [number, number], string, [number, number], Partial<SerializedActor>?]) => block(id, "2d", [x, y], motionType, half, {
    transform: { position: [x * M, y * M, depth], rotation: [0, Math.sin(yaw * Math.PI / 360), 0, Math.cos(yaw * Math.PI / 360)], scale: [1, 1, 1] }, ...extra,
  });
  // A game that turns its characters round writes the yaw each frame, where physics leaves half a turn in the plane.
  const FACE = yaw ? `ctx.setActorRotation(ctx.self, { pitch: 0, yaw: ${yaw}, roll: 0 });` : "";
  const RISE = `if (t >= 0.3) ctx.setActorLocation(ctx.self, { x: p.x, y: p.y + ${3 * M} * dt, z: p.z }); ${FACE}`;
  /** Where an actor's own X axis points in the plane. */
  const facing = ({ x, y, z, w }: { x: number; y: number; z: number; w: number }) => [1 - 2 * (y * y + z * z), 2 * (x * y + w * z)];

  it.each([20, 60, 144])("carries what stands on it, tells its speed and keeps its depth and its turn, at %i frames a second", async (fps) => {
    const game = await play("2d", [placed("lift", [0, 0], "kinematic", [1, 0.1], { classId: "Mover" }), placed("crate", [0, 0.36], "dynamic", [0.25, 0.25])], moving(RISE), fps);
    try {
      game.run(0.25);
      const gaps: number[] = [];
      game.run(1.5, () => gaps.push(game.place("crate").y - game.place("lift").y - 0.35 * M));
      expectSpeed(game.runtime.getPhysicsSync()!.actorBodyVelocity("lift")!.linear.y / M, 3, fps);
      // At 144 the steps get two or three frames' way in turn, and what stands on it hops a little.
      expect(Math.min(...gaps)).toBeGreaterThan(-0.05 * M);
      expect(Math.max(...gaps)).toBeLessThan((fps === 144 ? 0.08 : 0.05) * M);
      for (const id of ["lift", "crate"]) {
        const { position, rotation } = game.runtime.getWorld().findActor(id)!.transform;
        expect(position.z).toBe(depth);
        expect(facing(rotation)[0]).toBeCloseTo(Math.cos(yaw * Math.PI / 180), 2);
      }
    } finally { game.runtime.stop(); }
  });

  it("pushes what is in its way", async () => {
    const game = await play("2d", [placed("floor", [0, -0.5], "static", [50, 0.5]), placed("door", [-1.2, 1], "kinematic", [0.1, 0.9], { classId: "Mover" }), placed("crate", [0, 0.26], "dynamic", [0.25, 0.25])],
      moving(`if (t > 1) return; ctx.setActorLocation(ctx.self, { x: p.x + ${3 * M} * dt, y: p.y, z: p.z }); ${FACE}`), 60);
    try {
      const gaps: number[] = [];
      game.run(1.5, () => gaps.push(game.place("crate").x - game.place("door").x - 0.35 * M));
      expect(Math.min(...gaps)).toBeGreaterThan(-0.12 * M);
      expect(game.place("crate").x).toBeGreaterThan(2 * M);
    } finally { game.runtime.stop(); }
  });

  it.each([20, 60, 144])("turns as far as a frame says when a script moves it between the steps, at %i frames a second", async (fps) => {
    const asked: number[][] = [];
    (globalThis as { __asked?: number[][] }).__asked = asked;
    const script: CompiledScript = { ...moving(""), entryPoints: ["onTick", "onPhysicsTick"].map((event) => ({ name: event, event, isAsync: false })),
      source: `let roll = 0, step = 0;
export function onTick(ctx) { roll += 180 * ctx.deltaSeconds; ctx.setActorRotation(ctx.self, { pitch: 0, yaw: ${yaw}, roll }); const { x, y, z, w } = ctx.self.transform.rotation; globalThis.__asked.push([1 - 2 * (y * y + z * z), 2 * (x * y + w * z)]); }
export function onPhysicsTick(ctx) { const p = ctx.self.transform.position; if (step++ % 3 === 1) ctx.setActorLocation(ctx.self, { x: p.x + 1.5, y: p.y, z: p.z }); }` };
    const game = await play("2d", [placed("lift", [0, 0], "kinematic", [1, 0.1], { classId: "Mover" })], script, fps);
    try {
      game.run(1);
      const { position, rotation } = game.runtime.getWorld().findActor("lift")!.transform, [x, y] = asked.at(-1)!;
      expect(facing(rotation)[0]).toBeCloseTo(x!, 3);
      expect(facing(rotation)[1]).toBeCloseTo(y!, 3);
      expect([position.x, position.z]).toEqual([expect.closeTo(30, 0), depth]);
    } finally { game.runtime.stop(); }
  });

  it("keeps its depth and its turn when a script writes it between the steps of a slow frame", async () => {
    const seen: number[][] = [];
    (globalThis as { __seen?: number[][] }).__seen = seen;
    const both: CompiledScript = { ...moving(RISE), entryPoints: [{ name: "onTick", event: "onTick", isAsync: false }, { name: "nudge", event: "onPhysicsTick", isAsync: false }] };
    both.source += `
let step = 0;
export function nudge(ctx) { if (step++ % 3 === 1) ctx.addActorWorldOffset(ctx.self, { x: 1, y: 0, z: 0 }); const { position: { z }, rotation: { x, y, z: r, w } } = ctx.self.transform; globalThis.__seen.push([z, 1 - 2 * (y * y + r * r), 2 * (x * y + w * r)]); }`;
    const game = await play("2d", [placed("lift", [0, 0], "kinematic", [1, 0.1], { classId: "Mover" })], both, 20);
    try {
      game.run(1);
      expect(seen.length).toBeGreaterThan(50);
      for (const [z, x, y] of seen) {
        expect(z).toBe(depth);
        expect(x).toBeCloseTo(Math.cos(yaw * Math.PI / 180), 4);
        expect(y).toBeCloseTo(0, 4);
      }
      expect(game.runtime.getWorld().findActor("lift")!.transform.position.z).toBe(depth);
    } finally { game.runtime.stop(); }
  });
});
