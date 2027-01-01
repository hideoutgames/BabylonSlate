import { afterEach, describe, expect, it } from "vitest";
import { createActor, createDefaultSceneSettings, UNITS_PER_METRE, type SerializedActor, type SerializedComponent } from "@haptic/core";
import { actorChainWorldTransform } from "./actor-world-transform";
import { createInProcessRuntime } from "./driver";
import type { CompiledScript } from "./script-host";

/** Worlds measure in centimetres; lengths and speeds below are written in metres. */
const M = UNITS_PER_METRE;
type Kind = "3d" | "2d";
type Place = { x: number; y: number; z: number };

let stop: (() => void) | null = null;
afterEach(() => { stop?.(); stop = null; });

const NO_TURN: [number, number, number, number] = [0, 0, 0, 1];
/** A box: `size` its half width, height and depth in metres. */
function block(id: string, kind: Kind, [x, y, z = 0]: number[], size: [number, number, number?], motionType: "static" | "kinematic" | "dynamic", extra: { classId?: string; body?: object } = {}): SerializedActor {
  const [w, h, d = w] = size;
  return createActor(id, id, { classId: extra.classId ?? "Actor", transform: { position: [x! * M, y! * M, z * M], rotation: NO_TURN, scale: [1, 1, 1] }, components: [
    { id: `${id}-body`, classId: "RigidBodyComponent", properties: { motionType, ...extra.body } },
    { id: `${id}-shape`, classId: "ColliderComponent", properties: { friction: 0.8, shape: kind === "3d"
      ? { kind: "box", halfExtents: { x: w * M, y: h * M, z: d * M } } : { kind: "box2d", halfExtents: { x: w * M, y: h * M } } } },
  ] as SerializedComponent[] });
}
/** A Movement character whose feet are at `at`. */
const hero = (kind: Kind, [x, y, z = 0]: number[], movement: object = {}, components: unknown[] = []): SerializedActor =>
  createActor("hero", "hero", { classId: "Hero", transform: { position: [x! * M, (y! + 0.92) * M, z * M], rotation: NO_TURN, scale: [1, 1, 1] },
    components: [{ id: "walk", classId: "MovementComponent", properties: movement }, ...components] as SerializedComponent[] });

const each = (classId: string, body: string): CompiledScript => ({
  assetGuid: classId, classId, parentClassId: "Actor", anchors: [], entryPoints: [{ name: "onTick", event: "onTick", isAsync: false }],
  source: `export function onTick(ctx) { const t = ctx.$getVariable("t") ?? 0, dt = ctx.deltaSeconds, p = ctx.self.transform.position; ctx.$setVariable("t", t + dt); ${body} }`,
});
/** The platform's place in metres, and its turn about Y (3D) or Z (2D) in degrees, at the time `t`. */
const platform = (x: string, y = "0", z = "0", turn = "0", kind: Kind = "3d") => each("Platform", `const at = t + dt;
  ((t) => { ctx.setActorLocation(ctx.self, { x: (${x}) * ${M}, y: (${y}) * ${M}, z: (${z}) * ${M} }); ${turn === "0" ? "" : `ctx.setActorRotation(ctx.self, { pitch: 0, yaw: ${kind === "3d" ? turn : "0"}, roll: ${kind === "3d" ? "0" : turn} });`} })(at);`);

async function play(kind: Kind, actors: SerializedActor[], scripts: CompiledScript[] = [], fps = 60) {
  const runtime = createInProcessRuntime({ seed: 1, dt: 1 / 60, playScene: { name: "Level", viewportMode: kind, settings: { ...createDefaultSceneSettings(), physicsWorld: kind }, folders: [], actors } as never });
  stop = () => runtime.stop();
  await runtime.loadPhysics();
  await runtime.loadScripts([...scripts, ...(scripts.some((script) => script.classId === "Hero") ? [] : [each("Hero", "")])]);
  runtime.realizePlayWorld();
  runtime.start();
  const world = runtime.getWorld(), motor = world.findActor("hero")!.components.find((component) => component.guid === "walk" || component.classId === "MovementComponent")!;
  /** Where the actor is drawn, as scripts read it too. */
  const place = (id: string): Place => {
    const { position: p } = actorChainWorldTransform(world.findActor(id)!, (guid) => world.findActor(guid))!;
    return { x: p.x / M, y: p.y / M, z: p.z / M };
  };
  const read = (name: string) => motor.getVariable(name);
  const call = (name: string, args: object = {}) => (runtime as unknown as { movement: { invoke(...call: unknown[]): unknown } }).movement.invoke(motor, name, args);
  /** Runs `seconds`, and calls `seen` after each frame. */
  const run = (seconds: number, seen: () => void = () => {}) => {
    for (let frame = Math.round(seconds * fps); frame > 0; frame--) { runtime.frame(1 / fps); seen(); }
  };
  return { runtime, world, motor, place, read, call, run };
}

/** How far the hero's feet are from a place on the platform. */
const WIDTH: Record<Kind, [number, number, number?]> = { "3d": [3, 0.25, 3], "2d": [3, 0.25] };
const deck = (kind: Kind, at: number[] = [0, 0], extra: object = {}) => block("deck", kind, at, WIDTH[kind], "kinematic", { classId: "Platform", ...extra });
/** Steps the game and returns how far the hero strayed from where it stood on the deck, across it and above it. */
function rides(game: Awaited<ReturnType<typeof play>>, seconds: number) {
  const start = { hero: game.place("hero"), deck: game.place("deck") };
  let across = 0, above = 0, airborne = 0;
  game.run(seconds, () => {
    const at = game.place("hero"), on = game.place("deck");
    across = Math.max(across, Math.abs(at.x - on.x - start.hero.x + start.deck.x), Math.abs(at.z - on.z - start.hero.z + start.deck.z));
    above = Math.max(above, Math.abs(at.y - on.y - start.hero.y + start.deck.y));
    if (game.read("isGrounded") !== true) airborne++;
  });
  return { across, above, airborne };
}

describe.each(["3d", "2d"] as const)("a Movement character on moving ground in %s", (kind) => {
  it.each([60, 20, 144])("is carried sideways by a platform that starts, turns back and stops at once, at %i frames a second", async (fps) => {
    // 4 m a second one way, then back, then still.
    const game = await play(kind, [deck(kind), hero(kind, [1, 0.25])], [platform("t < 1 ? 0 : t < 2 ? 4 * (t - 1) : t < 3 ? 4 * (3 - t) : 0")], fps);
    game.run(0.5);
    const strayed = rides(game, 3.5);
    expect(strayed.across).toBeLessThan(0.01);
    expect(strayed.above).toBeLessThan(0.01);
    expect(strayed.airborne).toBe(0);
    // Standing still on it is no movement of its own.
    expect(game.read("isMoving")).toBe(false);
  });

  it.each([60, 20])("stays on a lift that starts and stops at once, fast up and fast down, at %i frames a second", async (fps) => {
    // 20 m a second: 33 cm a step, more than gravity takes it and than it snaps to.
    const game = await play(kind, [deck(kind), hero(kind, [1, 0.25])], [platform("0", "t < 1 ? 0 : t < 1.5 ? 20 * (t - 1) : t < 2 ? 10 : t < 2.5 ? 10 - 20 * (t - 2) : 0")], fps);
    game.run(0.5);
    const strayed = rides(game, 2.5);
    expect(strayed.above).toBeLessThan(0.02);
    expect(strayed.across).toBeLessThan(0.01);
    expect(strayed.airborne).toBe(0);
  });

  it("walks on it with its own speed on top", async () => {
    const game = await play(kind, [block("deck", kind, [0, 0], [kind === "3d" ? 20 : 20, 0.25, 3], "kinematic", { classId: "Platform" }), hero(kind, [0, 0.25])], [platform("3 * t")]);
    game.run(0.5);
    game.call("setMovementInput", { direction: { x: 1, y: 0, z: 0 } });
    game.run(0.5);
    const from = game.place("hero").x, deckFrom = game.place("deck").x;
    game.run(1);
    expect(game.place("deck").x - deckFrom).toBeCloseTo(3, 1);
    expect(game.place("hero").x - from).toBeCloseTo(8, 1);
    expect(game.read("speed")).toBeCloseTo(5 * M, 0);
  });

  it("lands on the spot it jumped from, and walks off with the platform's speed, unless Keep Base Velocity is off", async () => {
    for (const keepBaseVelocity of [true, false]) {
      const game = await play(kind, [deck(kind), block("floor", kind, [0, -6], [60, 0.5, 20], "static"), hero(kind, [0, 0.25], { keepBaseVelocity })], [platform("3 * t")]);
      game.run(0.5);
      game.call("jumpMovement");
      const start = game.place("hero").x - game.place("deck").x;
      game.run(0.1);
      expect(game.read("isGrounded")).toBe(false);
      game.run(1.4);
      if (!keepBaseVelocity) {
        // It rose straight up, and the platform went on under it: 3 m a second for 1.2 s.
        expect(game.place("hero").x - game.place("deck").x - start).toBeLessThan(-2.5);
        stop?.();
        continue;
      }
      expect(game.read("isGrounded")).toBe(true);
      expect(game.place("hero").x - game.place("deck").x - start).toBeCloseTo(0, 1);
      expect(game.read("speed")).toBeLessThan(1);
      // Off its back edge it still goes forward.
      game.call("setMovementInput", { direction: { x: -1, y: 0, z: 0 } });
      let left = Infinity, speed = 0;
      game.run(1, () => { if (game.read("isGrounded") === false && left === Infinity) { left = game.place("hero").x; speed = (game.read("velocity") as Place).x / M; } });
      expect(left).toBeLessThan(Infinity);
      expect(speed).toBeCloseTo(-5 + 3, 0);
      stop?.();
    }
  });

  it("is not carried by what only touches its side, nor by a platform that a script puts elsewhere", async () => {
    const game = await play(kind, [block("floor", kind, [0, -0.25], [20, 0.25, 20], "static"), block("deck", kind, [1.5, 1], [1, 0.9, 1], "kinematic", { classId: "Platform" }), hero(kind, [0, 0])],
      [platform("1.5 + (t > 0.5 ? 2 * (t - 0.5) : 0)", "1")]);
    game.run(1.5);
    expect(game.place("deck").x).toBeGreaterThan(3);
    expect(game.place("hero").x).toBeCloseTo(0, 2);
    stop?.();
    const gone = await play(kind, [deck(kind), hero(kind, [0, 0.25])], [platform("t < 0.5 ? 0 : 40")]);
    gone.run(1);
    expect(gone.place("deck").x).toBeCloseTo(40, 1);
    expect(gone.place("hero").x).toBeCloseTo(0, 2);
  });

  it("goes along with ground without a body that moves, which a script moves too", async () => {
    const game = await play(kind, [block("deck", kind, [0, 0], WIDTH[kind], "static", { classId: "Platform" }), hero(kind, [0, 0.25])], [platform("t < 1 ? 0 : 3 * (t - 1)")]);
    game.run(0.5);
    const strayed = rides(game, 2);
    expect(strayed.across).toBeLessThan(0.01);
    expect(strayed.airborne).toBe(0);
  });

  it("stands on a raft that physics moves, and on a crate that a lift carries", async () => {
    const raft = await play(kind, [block("deck", kind, [0, 0], WIDTH[kind], "dynamic", { body: { gravityScale: 0, linearDamping: 0, mass: 1000 } }), hero(kind, [0, 0.25])]);
    raft.runtime.getPhysicsSync()!.setActorLinearVelocity("deck", { x: 2 * M, y: 0, z: 0 });
    raft.run(0.3);
    const drifted = rides(raft, 2);
    expect(raft.place("deck").x).toBeGreaterThan(4);
    expect(drifted.across).toBeLessThan(0.02);
    expect(drifted.airborne).toBe(0);
    stop?.();
    const crate = await play(kind, [deck(kind), block("crate", kind, [0, 0.76], [1, 0.5, 1], "dynamic", { body: { mass: 200 } }), hero(kind, [0, 1.27])],
      [platform("t < 1 ? 0 : t - 1", "t < 1 ? 0 : 2 * (t - 1)")]);
    crate.run(0.9);
    const from = crate.place("hero").x - crate.place("crate").x;
    crate.run(2);
    expect(crate.place("crate").y).toBeGreaterThan(4);
    expect(crate.place("hero").x - crate.place("crate").x).toBeCloseTo(from, 1);
    expect(crate.place("hero").y - crate.place("crate").y).toBeCloseTo(0.5 + 0.91, 1);
  });

  it("falls with the speed it was carried at when its base is destroyed", async () => {
    const game = await play(kind, [deck(kind), hero(kind, [0, 0.25])], [platform("3 * t")]);
    game.run(0.5);
    game.world.destroyActor("deck");
    game.run(0.1);
    expect(game.read("isGrounded")).toBe(false);
    expect((game.read("velocity") as Place).x / M).toBeCloseTo(3, 1);
  });

  it("is carried once as a child of the platform", async () => {
    const rider = hero(kind, [0.5, 0.25]);
    (rider as { parentId?: string }).parentId = "deck";
    const game = await play(kind, [deck(kind), rider], [platform("2 * t")]);
    game.run(0.3);
    const strayed = rides(game, 1);
    expect(strayed.across).toBeLessThan(0.01);
  });

  it("names the actor and the component it stands on, and neither in the air", async () => {
    const game = await play(kind, [deck(kind), hero(kind, [0, 0.25])], [platform("t"), each("Hero", `const base = ctx.getMovementBase(ctx.self); ctx.$setVariable("base", [base.actor && base.actor.guid, base.component && base.component.classId]);`)]);
    const base = () => game.world.findActor("hero")!.getVariable("$base") ?? game.world.findActor("hero")!.getVariable("base");
    game.run(0.5);
    expect(base()).toEqual(["deck", "ColliderComponent"]);
    game.call("jumpMovement");
    game.run(0.2);
    expect(base()).toEqual([null, null]);
  });

  it("holds still with its platform in a pause, and rides on after it", async () => {
    const game = await play(kind, [deck(kind), hero(kind, [0, 0.25])], [platform("2 * t")]);
    game.run(0.5);
    const off = game.place("hero").x - game.place("deck").x;
    game.runtime.pause();
    game.run(0.5);
    expect(game.place("hero").x - game.place("deck").x).toBeCloseTo(off, 5);
    game.runtime.resume();
    game.run(0.5);
    expect(game.place("hero").x - game.place("deck").x).toBeCloseTo(off, 2);
  });

  it("stands where the save says after a load, and is not moved by what its base did since", async () => {
    const rider = hero(kind, [0, 0.25], {}, [{ id: "save", classId: "SaveGameComponent", properties: {} }]);
    const game = await play(kind, [block("floor", kind, [0, -0.25], [30, 0.25, 30], "static"), deck(kind), rider], [platform("3 * t")]);
    const files = new Map<string, string>();
    const service = game.runtime.configureSaveGame({ projectId: "project", definition: { id: "progress", schemaVersion: 1, fields: [] }, storage: {
      read: async (key) => files.get(key) ?? null, write: async (key, text) => { files.set(key, text); }, remove: async (key) => { files.delete(key); },
      list: async () => [...files.keys()], withLock: async (_key, operation) => operation() } });
    game.run(0.5);
    const saved = game.place("hero").x;
    expect(await service.saveGame()).toMatchObject({ ok: true });
    game.run(1);
    expect(game.place("hero").x).toBeCloseTo(saved + 3, 1);
    expect(await service.loadGame()).toMatchObject({ ok: true });
    game.run(0.2);
    // The platform is not in the save and is 3 m on by now: nothing is under the character but the floor.
    expect(game.place("hero").x).toBeCloseTo(saved, 2);
    expect(JSON.stringify([...files.values()])).not.toContain("body:deck");
  });

  it("goes along with a platform that a tween moves", async () => {
    const tweened: CompiledScript = { assetGuid: "Platform", classId: "Platform", parentClassId: "Actor", anchors: [], entryPoints: [{ name: "begin", event: "onBeginPlay", isAsync: false }],
      source: `export function begin(ctx) { ctx.tweenProperty(ctx.self, "actor.position", "vec3", { x: 0, y: 0, z: 0 }, { x: 600, y: 100, z: 0 }, 2, "easeInOut"); }` };
    const game = await play(kind, [deck(kind), hero(kind, [1, 0.25])], [tweened]);
    game.run(0.4);
    const strayed = rides(game, 2.5);
    expect(game.place("deck").x).toBeCloseTo(6, 2);
    expect(strayed.across).toBeLessThan(0.01);
    expect(strayed.airborne).toBe(0);
  });

  it("is held by a wall while its platform goes on under it", async () => {
    const wide = block("deck", kind, [0, 0], [8, 0.25, 3], "kinematic", { classId: "Platform" });
    const game = await play(kind, [wide, hero(kind, [0, 0.25]), block("wall", kind, [2, 1.6], [0.2, 1.2, 3], "static")], [platform("2 * t")]);
    game.run(2.5);
    // Its capsule's side against the wall's.
    expect(game.place("hero").x).toBeGreaterThan(1.3);
    expect(game.place("hero").x).toBeLessThan(1.41);
    expect(game.place("deck").x).toBeCloseTo(5, 1);
    expect(game.read("isGrounded")).toBe(true);
  });

  it("asks nothing more of physics on ground that stays than whether it does", async () => {
    const game = await play(kind, [block("floor", kind, [0, -0.25], [20, 0.25, 20], "static"), hero(kind, [0, 0])]);
    game.run(0.5);
    const backend = game.runtime.getPhysicsSync()!.getBackend(), read = backend.readBodyTransform.bind(backend), asked: string[] = [];
    backend.readBodyTransform = (id, out) => { asked.push(id); return read(id, out); };
    const moves: unknown[] = [], move = backend.moveCharacter.bind(backend);
    backend.moveCharacter = (...args) => { moves.push(args[4]); return move(...args); };
    game.call("setMovementInput", { direction: { x: 1, y: 0, z: 0 } });
    game.run(1);
    expect(asked.filter((id) => id === "body:floor")).toEqual([]);
    expect(moves.length).toBe(60);
    expect(new Set(moves)).toEqual(new Set([null]));
  });
});

describe("a Movement character on ground that turns", () => {
  it.each([60, 20])("goes around with a turntable and turns with it, unless Turn With Base is off, at %i frames a second", async (fps) => {
    for (const turnWithBase of [true, false]) {
      // A quarter turn a second.
      const game = await play("3d", [deck("3d"), hero("3d", [2, 0.25], { turnWithBase })], [platform("0", "0", "0", "90 * t")], fps);
      game.run(4 / 3 + 0.5);
      let furthest = 0, off = 0;
      const actor = game.world.findActor("hero")!, table = game.world.findActor("deck")!;
      const yaw = (q: { y: number; w: number }) => 2 * Math.atan2(q.y, q.w) * 180 / Math.PI;
      const began = { place: Math.atan2(game.place("hero").x, game.place("hero").z), table: yaw(table.transform.rotation), facing: yaw(actor.transform.rotation) };
      game.run(2, () => {
        const at = game.place("hero"), turned = yaw(table.transform.rotation) - began.table;
        furthest = Math.max(furthest, Math.abs(Math.hypot(at.x, at.z) - 2));
        const round = (Math.atan2(at.x, at.z) - began.place) * 180 / Math.PI - turned;
        off = Math.max(off, Math.abs(round - 360 * Math.round(round / 360)));
      });
      expect(furthest).toBeLessThan(0.01);
      expect(off).toBeLessThan(0.5);
      // It turned with the table since then, or not at all.
      const facing = yaw(actor.transform.rotation) - began.facing - (turnWithBase ? yaw(table.transform.rotation) - began.table : 0);
      expect(Math.abs(facing - 360 * Math.round(facing / 360))).toBeLessThan(0.5);
      stop?.();
    }
  });

  it("stays on a platform that rocks in 2D", async () => {
    const game = await play("2d", [deck("2d"), hero("2d", [1.5, 0.25])], [platform("0", "0", "0", "15 * Math.sin(3 * t)", "2d")]);
    game.run(0.3);
    let airborne = 0;
    game.run(4, () => { if (game.read("isGrounded") !== true) airborne++; });
    expect(airborne).toBe(0);
    expect(Math.abs(Math.hypot(game.place("hero").x, game.place("hero").y - 0.91) - 1.5)).toBeLessThan(0.1);
  });
});

describe.each(["3d", "2d"] as const)("Movement beside a Dynamic Rigid Body on moving ground in %s", (kind) => {
  const body = [{ id: "body", classId: "RigidBodyComponent", properties: { motionType: "dynamic", mass: 70 } },
    { id: "hull", classId: "ColliderComponent", properties: { friction: 0, shape: { kind: kind === "3d" ? "capsule" : "capsule2d", radius: 40, halfHeight: 50 } } }];

  it("is carried sideways without any friction, with its own way on top, and lands where it jumped", async () => {
    const game = await play(kind, [block("deck", kind, [0, 0], [20, 0.25, 3], "kinematic", { classId: "Platform" }), hero(kind, [0, 0.25], {}, body)], [platform("t < 1 ? 0 : 3 * (t - 1)")]);
    game.run(0.8);
    const strayed = rides(game, 2);
    // It is drawn between its last two steps, as any body that physics moves: up to one step's 5 cm behind, and as much before the start.
    expect(strayed.across).toBeLessThan(0.11);
    expect(strayed.airborne).toBe(0);
    expect(game.read("isMoving")).toBe(false);
    const on = game.place("hero").x - game.place("deck").x;
    game.call("jumpMovement");
    game.run(0.1);
    expect(game.read("isGrounded")).toBe(false);
    game.run(1.5);
    expect(game.read("isGrounded")).toBe(true);
    expect(game.place("hero").x - game.place("deck").x - on).toBeCloseTo(0, 1);
    game.call("setMovementInput", { direction: { x: 1, y: 0, z: 0 } });
    game.run(0.5);
    const from = game.place("hero").x - game.place("deck").x;
    game.run(1);
    expect(game.place("hero").x - game.place("deck").x - from).toBeCloseTo(5, 1);
    expect((game.read("speed") as number) / M).toBeCloseTo(5, 1);
  });

  it("leaves with its own speed alone while Keep Base Velocity is off", async () => {
    const speedAfterJump = async (keepBaseVelocity: boolean) => {
      const game = await play(kind, [block("deck", kind, [0, 0], [20, 0.25, 3], "kinematic", { classId: "Platform" }), hero(kind, [0, 0.25], { keepBaseVelocity, airControl: 0 }, body)], [platform("3 * t")]);
      game.run(0.5);
      game.call("jumpMovement");
      game.run(0.3);
      expect(game.read("isGrounded")).toBe(false);
      const speed = (game.read("velocity") as Place).x / M;
      game.runtime.stop();
      return speed;
    };
    expect(await speedAfterJump(true)).toBeCloseTo(3, 1);
    expect(await speedAfterJump(false)).toBeCloseTo(0, 1);
  });

  it("stays grounded on a lift that goes up and down", async () => {
    const game = await play(kind, [deck(kind), hero(kind, [0, 0.25], {}, body)], [platform("0", "t < 1 ? 0 : 1.5 * Math.sin(2 * (t - 1))")]);
    game.run(0.8);
    const strayed = rides(game, 4);
    expect(strayed.airborne).toBe(0);
    expect(strayed.above).toBeLessThan(0.12);
  });
});

it("a character beside a Dynamic Rigid Body goes around with a turntable and turns with it", async () => {
  const body = [{ id: "body", classId: "RigidBodyComponent", properties: { motionType: "dynamic", mass: 70 } },
    { id: "hull", classId: "ColliderComponent", properties: { friction: 0, shape: { kind: "capsule", radius: 40, halfHeight: 50 } } }];
  const game = await play("3d", [deck("3d"), hero("3d", [2, 0.25], {}, body)], [platform("0", "0", "0", "45 * t")]);
  const yaw = (q: { y: number; w: number }) => 2 * Math.atan2(q.y, q.w) * 180 / Math.PI;
  game.run(0.5);
  const from = yaw(game.world.findActor("hero")!.transform.rotation), at = game.place("hero"), began = Math.atan2(at.x, at.z);
  game.run(1);
  const then = game.place("hero");
  expect(Math.hypot(then.x, then.z)).toBeCloseTo(2, 1);
  expect((Math.atan2(then.x, then.z) - began) * 180 / Math.PI).toBeCloseTo(45, -1);
  expect(yaw(game.world.findActor("hero")!.transform.rotation) - from).toBeCloseTo(45, 0);
});
