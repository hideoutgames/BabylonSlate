import { describe, expect, it } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import {
  createActor, createDefaultScene, createDefaultSceneSettings, eulerDegreesToQuaternion, parsePortalProperties, quatRotateVector, UNITS_PER_METRE,
  type SerializedActor, type SerializedComponent, type SerializedScene, type Vec3,
} from "@haptic/core";
import type { Actor, ActorComponent } from "@haptic/object-model";
import { actorChainWorldTransform } from "./actor-world-transform";
import { createInProcessRuntime } from "./driver";
import type { RuntimeComposition } from "./runtime-composition";
import type { CompiledScript } from "./script-host";

/** The actors of a streamed Scene going through Portals, whichever Scene the Portals are in, on the native 3D physics. */
const M = UNITS_PER_METRE;
type Triple = [number, number, number];
type Of<T extends CommandMessage["type"]> = Extract<CommandMessage, { type: T }>;
type Place = { turn?: Triple; scale?: Triple };

const part = (id: string, classId: string, properties: Record<string, unknown>): SerializedComponent =>
  ({ id, classId, properties, transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } }) as SerializedComponent;
const at = (position: Triple, { turn = [0, 0, 0], scale = [1, 1, 1] }: Place = {}) => ({ position, rotation: eulerDegreesToQuaternion(turn), scale });

const floor = (x: number): SerializedActor => createActor(`floor-${x}`, `floor-${x}`, { transform: at([x * M, -0.5 * M, 0]), components: [
  part("body", "RigidBodyComponent", { motionType: "static" }),
  part("collider", "ColliderComponent", { shape: { kind: "box", halfExtents: { x: 9 * M, y: 0.5 * M, z: 40 * M } } }),
] });
/** A 2 × 3 m opening standing on the floor at `x` metres, its front toward -Z. */
const portal = (id: string, x: number, link: string | null): SerializedActor =>
  createActor(id, id, { classId: "Door", transform: at([x * M, 1.5 * M, 0]), components: [part("opening", "PortalComponent", {
    ...parsePortalProperties({ width: 2 * M, height: 3 * M, linkTo: link ? { $sceneValue: "reference", actorId: link, componentId: "opening" } : null }),
  })] });
const streamer = (id: string, x: number, scene = "room", place: Place = {}): SerializedActor =>
  createActor(id, id, { classId: "SceneStreamingActor", transform: at([x * M, 0, 0], place), components: [part("stream", "SceneStreamingComponent", { sceneGuid: scene, sceneName: scene })] });
/** Stands two metres before whatever is at `x` metres, walking +Z. */
const walker = (x = 0, id = "walker"): SerializedActor =>
  createActor(id, id, { classId: "Walker", transform: at([x * M, 0.92 * M, -2 * M]), components: [part("motor", "MovementComponent", {})] });
const box = (id: string, motionType: string): SerializedComponent[] => [
  part("body", "RigidBodyComponent", { motionType, mass: 1, linearDamping: 0, angularDamping: 0 }),
  part("collider", "ColliderComponent", { shape: { kind: "box", halfExtents: { x: 20, y: 20, z: 20 } } }),
];

const script = (classId: string, source: string, events: string[]): CompiledScript => ({
  assetGuid: `${classId}-asset`, classId, parentClassId: "Actor", anchors: [], source,
  entryPoints: events.map((event) => ({ name: event, event, isAsync: false })),
}) as CompiledScript;
/** Walks the way it faces in the world, and writes down what it hears of portals. */
const WALKER = script("Walker", `
  export function onTick(ctx) { const { x, y, z, w } = globalThis.__streamed.facing(ctx.self);
    ctx.callComponentFunction(ctx.self.components.find((c) => c.classId === "MovementComponent"), "setMovementInput", { direction: { x: 2 * (x * z + w * y), y: 0, z: 1 - 2 * (x * x + y * y) } }); }
  export function onPortalTraveled(ctx) { globalThis.__streamed.heard.push(["went", ctx.self, ctx.args.portal.owner, ctx.args.exitPortal.owner, ctx.args.yawChange]); }`, ["onTick", "onPortalTraveled"]);
const DOOR: CompiledScript = { ...script("Door", `
  export function onPortalActorTraveled(ctx) { globalThis.__streamed.heard.push(["took", ctx.args.actor, ctx.self, ctx.args.exitPortal.owner, ctx.args.yawChange]); }`, []),
entryPoints: [{ name: "onPortalActorTraveled", event: "onPortalActorTraveled", isAsync: false, componentId: "opening" }] } as unknown as CompiledScript;

/** An actor as its Scene document calls it. */
const nameOf = (actor: Actor): string => actor.guid.startsWith("scene-stream:") ? JSON.parse(actor.guid.slice("scene-stream:".length))[1] : actor.guid;

async function play(
  { main, room, scenes = {}, scripts = [], gravity = [0, -9.81 * M, 0] }: { main: SerializedActor[]; room: SerializedActor[]; scenes?: Record<string, SerializedActor[]>; scripts?: CompiledScript[]; gravity?: Triple },
  check: (session: ReturnType<typeof sessionOf>) => Promise<void>,
): Promise<void> {
  const commands: CommandMessage[] = [];
  const library = Object.fromEntries(Object.entries({ room, ...scenes }).map(([guid, actors]): [string, SerializedScene] => [guid, { ...createDefaultScene(), name: guid, actors }]));
  const runtime = createInProcessRuntime({
    seed: 1, physicsWorld: "3d", dt: 1 / 60, onCommand: (command) => commands.push(command), playSceneGuid: "main", sceneLibrary: library,
    playScene: { name: "Main", viewportMode: "3d", folders: [], settings: { ...createDefaultSceneSettings(), gravity }, actors: main },
  });
  const heard: [string, Actor, Actor, Actor, number][] = [];
  (globalThis as { __streamed?: unknown }).__streamed = { heard, facing: (actor: Actor) => actorChainWorldTransform(actor, (guid) => runtime.getWorld().findActor(guid))!.rotation };
  await runtime.loadScripts([WALKER, DOOR, ...scripts]);
  await runtime.realizePlayWorld();
  await runtime.loadPhysics();
  runtime.start();
  try { await check(sessionOf(runtime, commands, heard)); } finally { runtime.stop(); }
}

function sessionOf(runtime: ReturnType<typeof createInProcessRuntime>, commands: CommandMessage[], heard: [string, Actor, Actor, Actor, number][]) {
  const world = runtime.getWorld(), rt = runtime as unknown as RuntimeComposition;
  const opening = (actor: Actor): ActorComponent => actor.components.find((component) => component.classId === "PortalComponent")!;
  const poseOf = (actor: Actor) => actorChainWorldTransform(actor, (guid) => world.findActor(guid))!;
  return {
    runtime, rt,
    actor: (id: string): Actor => world.findActor(id)!,
    /** Loads the Scene of a streaming actor; finds the actors of that copy by their authored ids. */
    load: async (streaming: Actor) => {
      await runtime.loadSceneStream(streaming);
      return (name: string): Actor => world.getActors().find((actor) => nameOf(actor) === name && rt.streams.actorInstance(actor)?.actor === streaming)!;
    },
    /** What was heard of passages: who, into which, out of which. */
    passages: (kind: "went" | "took" = "went") => heard.filter(([what]) => what === kind).map(([, actor, into, out]) => [actor, into, out].map(nameOf)),
    yaws: () => heard.map((entry) => entry[4]),
    travels: () => commands.filter((command): command is Of<"portalTravel"> => command.type === "portalTravel"),
    travelers: () => commands.filter((command): command is Of<"portalTravelers"> => command.type === "portalTravelers").at(-1)!,
    link: (from: Actor, to: Actor) => rt.scriptHost.createContext(from, 1 / 60, 0).callComponentFunction(opening(from), "linkPortal", { linkTo: opening(to) }),
    poseOf,
    forward: (actor: Actor): Vec3 => quatRotateVector(poseOf(actor).rotation, { x: 0, y: 0, z: 1 }),
    /** Ticks until `done` or `ticks` are up; where `actor` was in the world after each. */
    run: (ticks: number, actor?: Actor, done?: () => boolean): Vec3[] => {
      const track: Vec3[] = [];
      for (let tick = 0; tick < ticks; tick++) {
        runtime.tick();
        if (actor) track.push({ ...poseOf(actor).position });
        if (done?.()) break;
      }
      return track;
    },
  };
}

const near = (value: Vec3, [x, y, z]: Triple, digits = 0) => {
  expect(value.x).toBeCloseTo(x, digits); expect(value.y).toBeCloseTo(y, digits); expect(value.z).toBeCloseTo(z, digits);
};

describe("a streamed Scene's own actors at Portals", () => {
  it("go through a pair of their Scene, at their pace, and stay part of their copy", async () => {
    await play({ main: [floor(100), floor(120), streamer("s", 100)], room: [portal("a", 0, "b"), portal("b", 20, "a"), walker(0.3)] }, async (s) => {
      const copy = await s.load(s.actor("s")), self = copy("walker");
      const track = s.run(120, self, () => s.passages().length > 0);
      expect(s.passages()).toEqual([["walker", "a", "b"]]);
      expect(s.passages("took")).toEqual([["walker", "a", "b"]]);
      for (const yaw of s.yaws()) expect(Math.abs(yaw)).toBeCloseTo(180, 3);
      const before = track.at(-2)!, after = track.at(-1)!;
      near(after, [119.7 * M, before.y, after.z]);
      // The step across is as long as the others: 500 cm/s for 1/60 s, and so is the next one, the other way.
      expect(-after.z - before.z).toBeCloseTo(500 / 60, 1);
      expect(s.forward(self).z).toBeCloseTo(-1, 4);
      expect(s.run(1, self)[0]!.z - after.z).toBeCloseTo(-500 / 60, 1);
      // Its transform is relative to the streaming actor, as before: 20 m along in the room.
      expect(self.getVariable("parentId")).toBe("s");
      expect(self.transform.position.x).toBeCloseTo(19.7 * M, 0);
      expect(s.actor("s").transform.position).toMatchObject({ x: 100 * M, y: 0, z: 0 });
      expect(s.travels()).toEqual([expect.objectContaining({ slotId: s.rt.actorSlot(self), slots: [s.rt.actorSlot(self)] })]);

      await s.runtime.unloadSceneStream(s.actor("s"));
      s.run(1);
      expect(self.destroyed).toBe(true);
    });
  });

  it("go through a pair of the parent Scene, and through one with a Portal in each Scene both ways", async () => {
    await play({ main: [floor(0), floor(50), portal("a", 0, "b"), portal("b", 50, "a"), streamer("s", 0)], room: [walker()] }, async (s) => {
      const self = (await s.load(s.actor("s")))("walker");
      s.run(120, self, () => s.passages().length > 0);
      expect(s.passages()).toEqual([["walker", "a", "b"]]);
      expect(s.passages("took")).toEqual([["walker", "a", "b"]]);
      expect(s.poseOf(self).position.x).toBeCloseTo(50 * M, 0);
    });
    await play({ main: [floor(0), floor(50), portal("gate", 0, null), streamer("s", 50)], room: [portal("door", 0, null), walker()] }, async (s) => {
      const copy = await s.load(s.actor("s")), self = copy("walker"), gate = s.actor("gate");
      expect(s.link(copy("door"), gate)).toEqual({ success: true });
      expect(s.link(gate, copy("door"))).toEqual({ success: true });
      s.run(120, self, () => s.passages().length > 0);
      expect(s.poseOf(self).position.x).toBeCloseTo(0, 0);
      expect(self.transform.position.x).toBeCloseTo(-50 * M, 0);
      // Turned round, it goes back.
      self.transform.rotation = { x: 0, y: 0, z: 0, w: 1 };
      s.run(120, self, () => s.passages().length > 1);
      expect(s.passages()).toEqual([["walker", "door", "gate"], ["walker", "gate", "door"]]);
      expect(s.passages("took")).toEqual(s.passages());
      expect(s.poseOf(self).position.x).toBeCloseTo(50 * M, 0);
      // Away from its room when that unloads, it goes with its copy.
      self.transform.rotation = { x: 0, y: 0, z: 0, w: 1 };
      s.run(120, self, () => s.passages().length > 2);
      await s.runtime.unloadSceneStream(s.actor("s"));
      s.run(1);
      expect(self.destroyed).toBe(true);
      expect(s.runtime.getWorld().getActors().some((actor) => nameOf(actor) === "walker")).toBe(false);
    });
  });

  it("take along what is attached to them, which does not go alone, and the camera of it", async () => {
    // The hat is ahead of the walker: it reaches the opening first.
    const hat = createActor("hat", "hat", { parentId: "walker", transform: at([0, 0.5 * M, M]) });
    await play({ main: [floor(100), floor(120), streamer("s", 100)], room: [portal("a", 0, "b"), portal("b", 20, "a"), walker(), hat] }, async (s) => {
      const copy = await s.load(s.actor("s")), self = copy("walker"), top = copy("hat");
      s.rt.camera.cameraActor = () => top;
      s.run(1);
      expect(s.travelers().view).toBe(s.rt.actorSlot(self));
      s.run(30, top, () => s.poseOf(top).position.z > 0.2 * M);
      expect(s.travels()).toEqual([]);
      expect(s.poseOf(top).position.x).toBeCloseTo(100 * M, 0);
      s.run(120, self, () => s.passages().length > 0);
      const slots = [self, top].map((actor) => s.rt.actorSlot(actor));
      expect(s.travels().map((travel) => travel.slots)).toEqual([slots]);
      near(top.transform.position, [0, 0.5 * M, M]);
      near(s.poseOf(top).position, [120 * M, s.poseOf(self).position.y + 0.5 * M, s.poseOf(self).position.z - M]);
      expect(s.travelers().travelers).toEqual([{ slotId: slots[0], middle: [0, 0, 0], slots, near: true }]);
    });
  });

  it("go through in their own copy only", async () => {
    await play({ main: [floor(100), floor(120), floor(200), floor(220), streamer("one", 100), streamer("two", 200)], room: [portal("a", 0, "b"), portal("b", 20, "a"), walker()] }, async (s) => {
      const one = await s.load(s.actor("one")), two = await s.load(s.actor("two"));
      s.run(120, undefined, () => s.travels().length >= 2);
      expect(s.poseOf(one("walker")).position.x).toBeCloseTo(120 * M, 0);
      expect(s.poseOf(two("walker")).position.x).toBeCloseTo(220 * M, 0);
      const gone = one("walker");
      await s.runtime.unloadSceneStream(s.actor("one"));
      s.run(1);
      expect([gone.destroyed, two("walker").destroyed]).toEqual([true, false]);
    });
  });

  it("go from one streamed Scene to another, and stay part of the first", async () => {
    await play({ main: [floor(100), floor(200), streamer("one", 100), streamer("two", 200, "hall")], room: [portal("a", 0, null), walker()], scenes: { hall: [portal("b", 0, null)] } }, async (s) => {
      const one = await s.load(s.actor("one")), two = await s.load(s.actor("two")), self = one("walker");
      expect(s.link(one("a"), two("b"))).toEqual({ success: true });
      s.run(120, self, () => s.passages().length > 0);
      expect(s.passages()).toEqual([["walker", "a", "b"]]);
      expect(s.poseOf(self).position.x).toBeCloseTo(200 * M, 0);
      await s.runtime.unloadSceneStream(s.actor("two"));
      s.run(1);
      expect(self.destroyed).toBe(false);
      await s.runtime.unloadSceneStream(s.actor("one"));
      s.run(1);
      expect(self.destroyed).toBe(true);
    });
  });

  it("leave room for the parent Scene's actors at the Portals of their Scene", async () => {
    await play({ main: [floor(0), floor(50), portal("gate", 0, null), walker(), streamer("s", 50)], room: [portal("door", 0, null)] }, async (s) => {
      const copy = await s.load(s.actor("s")), self = s.actor("walker");
      s.link(s.actor("gate"), copy("door"));
      s.link(copy("door"), s.actor("gate"));
      s.run(120, self, () => s.passages().length > 0);
      expect(self.transform.position.x).toBeCloseTo(50 * M, 0);
      self.transform.rotation = { x: 0, y: 0, z: 0, w: 1 };
      s.run(120, self, () => s.passages().length > 1);
      expect(s.passages()).toEqual([["walker", "gate", "door"], ["walker", "door", "gate"]]);
      expect(self.transform.position.x).toBeCloseTo(0, 0);
      expect(self.getVariable("parentId") ?? null).toBeNull();
    });
  });

  it("go through when a script of their Scene spawned them", async () => {
    const gun = script("Gun", `
      let tick = 0;
      export function onTick(ctx) { if (++tick !== 3) return;
        const shell = ctx.spawnActor("Shell");
        ctx.setActorLocation(shell, { x: 0, y: ${1.5 * M}, z: -50 });
        ctx.setPhysicsVelocity(shell, false, { x: 0, y: 0, z: 3000 }, false); }`, ["onTick"]);
    const shell = { ...script("Shell", "", []), components: box("shell", "dynamic") } as unknown as CompiledScript;
    await play({ main: [streamer("s", 100)], room: [portal("a", 0, "b"), portal("b", 20, "a"), createActor("gun", "gun", { classId: "Gun", transform: at([0, 0, -9 * M]) })], scripts: [gun, shell], gravity: [0, 0, 0] }, async (s) => {
      await s.load(s.actor("s"));
      s.run(10, undefined, () => s.travels().length > 0);
      const shot = s.runtime.getWorld().getActors().find((actor) => actor.classId === "Shell")!;
      expect(s.passages("took").map(([, into, out]) => [into, out])).toEqual([["a", "b"]]);
      expect(s.poseOf(shot).position.x).toBeCloseTo(120 * M, 0);
      await s.runtime.unloadSceneStream(s.actor("s"));
      s.run(1);
      expect(shot.destroyed).toBe(true);
    });
  });

  it("go through in a Scene that a streamed Scene streams", async () => {
    await play({
      main: [floor(100), floor(120), streamer("s", 90)], room: [portal("a", 10, "b"), portal("b", 30, "a"), streamer("inner", 10, "closet")], scenes: { closet: [walker()] },
    }, async (s) => {
      const inner = (await s.load(s.actor("s")))("inner"), self = (await s.load(inner))("walker");
      s.run(120, self, () => s.passages().length > 0);
      expect(s.passages()).toEqual([["walker", "a", "b"]]);
      expect(s.poseOf(self).position.x).toBeCloseTo(120 * M, 0);
      expect(self.getVariable("parentId")).toBe(inner.guid);
      expect(inner.transform.position).toMatchObject({ x: 10 * M, y: 0, z: 0 });
      await s.runtime.unloadSceneStream(s.actor("s"));
      s.run(1);
      expect(self.destroyed).toBe(true);
    });
  });
});

describe("below a Scene Streaming actor that is turned and scaled", () => {
  const TURNED: Place = { turn: [0, 90, 0], scale: [2, 2, 2] };
  // The room's +Z is the world's +X, and each of its units two of the world's: the opening is at x = 100 m, its exit 20 m on in z.
  const room = (...actors: SerializedActor[]) => [portal("a", 0, "b"), portal("b", -10, "a"), ...actors];

  it("carries a body with its velocity and spin in the world", async () => {
    const crate = createActor("crate", "crate", { transform: at([0, 1.5 * M, -0.5 * M]), components: box("crate", "dynamic") });
    await play({ main: [streamer("s", 100, "room", TURNED)], room: room(crate), gravity: [0, 0, 0] }, async (s) => {
      const self = (await s.load(s.actor("s")))("crate");
      s.run(2);
      near(s.poseOf(self).position, [99 * M, 3 * M, 0]);
      const physics = s.rt.physics.forActor(self)!;
      physics.setActorLinearVelocity(self.guid, { x: 600, y: 0, z: 0 });
      physics.setActorAngularVelocity(self.guid, { x: 2, y: 0, z: 0 });
      const track = s.run(60, self, () => s.travels().length > 0);
      const { linear, angular } = physics.actorBodyVelocity(self.guid)!;
      near(linear, [-600, 0, 0]);
      expect(angular.x).toBeCloseTo(-2, 2);
      expect(track.at(-1)!.x).toBeLessThan(100 * M);
      expect(track.at(-1)!.z).toBeCloseTo(20 * M, 0);
      const on = s.run(6, self);
      expect(on.at(-1)!.x - on[0]!.x).toBeCloseTo(-50, 0);
      near(self.transform.position, [-10 * M, 1.5 * M, (on.at(-1)!.x - 100 * M) / 2]);
      expect(self.transform.scale.x).toBeCloseTo(1, 5);
    });
  });

  it("follows the middle of its collision at the size it has in the world", async () => {
    // Its collision is 40 cm ahead of its origin, 80 in the world.
    const body = box("ahead", "kinematic").map((component) => component.id === "collider" ? { ...component, transform: { ...component.transform!, position: [0, 0, 40] as Triple } } : component);
    const ahead = createActor("ahead", "ahead", { classId: "Pusher", transform: at([0, 1.5 * M, -60]), components: body });
    const push = script("Pusher", `let n = 0;
      export function onTick(ctx) { if (n++ < 21) { const p = ctx.self.transform.position; ctx.setActorLocation(ctx.self, { x: p.x, y: p.y, z: p.z + 1 }); } }`, ["onTick"]);
    await play({ main: [streamer("s", 100, "room", TURNED)], room: room(ahead), scripts: [push], gravity: [0, 0, 0] }, async (s) => {
      const self = (await s.load(s.actor("s")))("ahead");
      s.run(15, self);
      expect(s.travels()).toEqual([]);
      s.run(15, self);
      expect(s.travels()).toHaveLength(1);
    });
  });

  it.each(["local", "world"])("goes on with its tweens in %s space", async (space) => {
    const from = space === "local" ? `{ x: 0, y: ${1.5 * M}, z: -100 }` : `{ x: ${98 * M}, y: ${3 * M}, z: 0 }`;
    const to = space === "local" ? `{ x: 0, y: ${1.5 * M}, z: 100 }` : `{ x: ${102 * M}, y: ${3 * M}, z: 0 }`;
    const turn = space === "local" ? "{ pitch: 0, yaw: 0, roll: 0 }, { pitch: 0, yaw: 90, roll: 0 }" : "{ pitch: 0, yaw: 90, roll: 0 }, { pitch: 0, yaw: 180, roll: 0 }";
    const mover = script("Mover", `let done = false;
      export function onTick(ctx) { if (done) return; done = true;
      ctx.tweenProperty(ctx.self, "actor.position", "vec3", ${from}, ${to}, 0.5, "linear", "${space}");
      ctx.tweenProperty(ctx.self, "actor.rotation", "rotator", ${turn}, 0.5, "linear", "${space}"); }`, ["onTick"]);
    await play({ main: [streamer("s", 100, "room", TURNED)], room: room(createActor("mover", "mover", { classId: "Mover", transform: at([0, 1.5 * M, -100]) })), scripts: [mover], gravity: [0, 0, 0] }, async (s) => {
      const self = (await s.load(s.actor("s")))("mover");
      const track = s.run(40, self);
      expect(s.travels()).toHaveLength(1);
      // It never shows behind the portal it went into, and ends as far before the other.
      expect(track.filter(({ x, z }) => z < 10 * M && x > 100 * M)).toEqual([]);
      near(s.poseOf(self).position, [98 * M, 3 * M, 20 * M]);
      // Facing the world's -Z at its end, turned half round by the passage.
      near(s.forward(self), [0, 0, 1], 3);
    });
  });
});

describe("below a Scene Streaming actor with an uneven scale", () => {
  // The stated limit: its place and speed are right, but its size follows the axes it is turned to.
  it.each([[180, [2, 1, 1]], [90, [1, 1, 2]]] as const)("an actor turned by %s degrees has the world scale of its new axes", async (turn, [x, y, z]) => {
    const pair = [portal("a", 0, "b"), { ...portal("b", 20, "a"), transform: at([20 * M, 1.5 * M, 0], { turn: [0, turn - 180, 0] }) }];
    const crate = createActor("crate", "crate", { transform: at([0, 1.5 * M, -0.5 * M]), components: box("crate", "dynamic") });
    await play({ main: [...pair, streamer("s", 0, "room", { scale: [2, 1, 1] })], room: [crate], gravity: [0, 0, 0] }, async (s) => {
      const self = (await s.load(s.actor("s")))("crate"), physics = s.rt.physics.forActor(self)!;
      s.run(2);
      physics.setActorLinearVelocity(self.guid, { x: 0, y: 0, z: 600 });
      s.run(60, self, () => s.travels().length > 0);
      const { linear } = physics.actorBodyVelocity(self.guid)!;
      expect(Math.hypot(linear.x, linear.y, linear.z)).toBeCloseTo(600, 0);
      near(s.poseOf(self).position, [20 * M, 1.5 * M, 0], -2);
      // In the world's axes: the actor's own, turned with it.
      const size = s.poseOf(self).scale, across = quatRotateVector(s.poseOf(self).rotation, { x: size.x, y: 0, z: 0 });
      expect(Math.hypot(across.x, across.z)).toBeCloseTo(x, 3);
      expect([size.y, size.z].map((value) => Math.round(value * 1000) / 1000)).toEqual([y, z]);
    });
  });
});

describe("a streamed character that comes out turned over", () => {
  it("stands up in the world, facing as its Yaw Change says", async () => {
    // Out of a wall: a lies face up in the floor, b stands.
    const faller = createActor("faller", "faller", { transform: at([0, 2 * M, 0]), components: [part("motor", "MovementComponent", {})] });
    const main = [{ ...portal("a", 0, "b"), transform: at([0, 0, 0], { turn: [90, 0, 0] }) }, { ...portal("b", 20, "a"), transform: at([20 * M, 10 * M, 0]) }, streamer("s", 0, "room", { turn: [0, 50, 0] })];
    await play({ main, room: [faller] }, async (s) => {
      const self = (await s.load(s.actor("s")))("faller"), up = () => quatRotateVector(s.poseOf(self).rotation, { x: 0, y: 1, z: 0 });
      s.run(120, self, () => s.travels().length > 0);
      expect(s.passages("took")).toEqual([["faller", "a", "b"]]);
      expect(Math.abs(up().y)).toBeLessThan(0.5);
      s.run(45);
      expect(up().y).toBeCloseTo(1, 4);
      const { x, z } = s.forward(self);
      expect(((Math.atan2(x, z) * 180 / Math.PI - 50 - s.yaws()[0]!) % 360 + 540) % 360 - 180).toBeCloseTo(0, 1);
    });
  });
});

describe("a Scene Streaming actor that is moved", () => {
  const still = createActor("still", "still", { classId: "Nudged", transform: at([0, 1.5 * M, -M]) });
  /** Moves a hair once, so that Portals follow it. */
  const nudge = script("Nudged", `let n = 0;
      export function onTick(ctx) { if (n++ === 1) { const p = ctx.self.transform.position; ctx.setActorLocation(ctx.self, { x: p.x, y: p.y, z: p.z - 1 }); } }`, ["onTick"]);

  it("takes its copy past a Portal without sending its actors through", async () => {
    // The opening is beside the streaming actor's own way, and in that of its actor. Its own Portal moves with it.
    await play({ main: [portal("a", 0, "b"), portal("b", 50, "a"), streamer("s", -5)], room: [{ ...still, transform: at([5 * M, 1.5 * M, -M]) }, portal("own", 30, null)], scripts: [nudge], gravity: [0, 0, 0] }, async (s) => {
      const self = (await s.load(s.actor("s")))("still");
      s.run(4);
      s.actor("s").transform.position.z = 2 * M;
      s.run(3);
      expect(s.travels()).toEqual([]);
      near(s.poseOf(self).position, [0, 1.5 * M, M - 1]);
      // Nor does its next own step take in the way it was carried.
      self.transform.position.z += 10;
      s.run(2);
      expect(s.travels()).toEqual([]);
    });
  });

  it("is no way for an actor that moves in its Scene while a script teleports it", async () => {
    const mover = script("Nudged", `
      export function onTick(ctx) { const p = ctx.self.transform.position; ctx.setActorLocation(ctx.self, { x: p.x, y: p.y, z: p.z + 1 }); }`, ["onTick"]);
    await play({ main: [portal("a", 0, "b"), portal("b", 50, "a"), streamer("s", 0)], room: [still], scripts: [mover], gravity: [0, 0, 0] }, async (s) => {
      const self = (await s.load(s.actor("s")))("still");
      s.run(4);
      (s.rt.scriptHost.createContext(s.actor("s"), 1 / 60, 0) as unknown as { teleportActor(...args: unknown[]): void })
        .teleportActor(s.actor("s"), { x: 0, y: 0, z: 3 * M }, { pitch: 0, yaw: 0, roll: 0 }, false);
      s.run(5);
      expect(s.travels()).toEqual([]);
      expect(s.poseOf(self).position.z).toBeGreaterThan(2 * M);
    });
  });

  it.each(["", "cart"])("stays on its side of a Portal it is pushed into, with its actors, also on what carries it (%s)", async (cart) => {
    const placed = { transform: at([0, 1.5 * M, -M]) };
    const main = [portal("a", 0, "b"), portal("b", 50, "a"), ...(cart ? [createActor("cart", "cart", placed), { ...streamer("s", 0), parentId: "cart" }] : [{ ...streamer("s", 0), ...placed }])];
    await play({ main, room: [{ ...still, transform: at([0, 0, -M]) }], scripts: [nudge], gravity: [0, 0, 0] }, async (s) => {
      const self = (await s.load(s.actor("s")))("still"), pushed = s.actor(cart || "s");
      s.run(4);
      for (let z = -0.9; z < 0.5; z += 0.1) { pushed.transform.position.z = z * M; s.run(1); }
      expect(s.travels()).toEqual([]);
      near(s.poseOf(s.actor("s")).position, [0, 1.5 * M, pushed.transform.position.z]);
      near(self.transform.position, [0, 0, -M - 1]);
      // Only its actors go through, by their own way.
      self.transform.position.z = -0.3 * M;
      s.run(2);
      expect(s.travels()).toHaveLength(1);
      expect(s.poseOf(self).position.x).toBeCloseTo(50 * M, 0);
      near(s.poseOf(s.actor("s")).position, [0, 1.5 * M, pushed.transform.position.z]);
    });
  });
});
