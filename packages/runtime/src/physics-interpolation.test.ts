import { describe, expect, it } from "vitest";
import { readSnapshotHeader, snapshotFloatCount, type CommandMessage } from "@haptic/bridge";
import { readActorSlot } from "@haptic/bridge/read-actor-slot";
import {
  createActor,
  createDefaultSceneSettings,
  type SaveGameDefinition,
  type SaveGameStorage,
  type SerializedActor,
  type SerializedComponent,
} from "@haptic/core";
import type { Actor } from "@haptic/object-model";
import { createInProcessRuntime, type RuntimeDriver } from "./driver";
import type { CompiledScript } from "./script-host";
import { replayTracePayload } from "./testing/trace-replay";

const STEP = 1 / 60;
const SPEED = 3;
/** Frame deltas in seconds: `count` frames at `hz`. */
const at = (hz: number, count: number): number[] => Array.from({ length: count }, () => 1 / hz);
/** 16.7, 33.4, 8, 50 and 2 ms frames, over and over. */
const irregular = (count: number): number[] => Array.from({ length: count }, (_, index) => [16.7, 33.4, 8, 50, 2][index % 5]! / 1000);

const box = { kind: "box", halfExtents: { x: 0.5, y: 0.5, z: 0.5 } };
const rigidBody = (motionType: "dynamic" | "kinematic"): SerializedComponent => ({
  id: "body", classId: "RigidBodyComponent",
  properties: { motionType, mass: 1, gravityScale: 0, linearDamping: 0, angularDamping: 0 },
});
const ball = (options: { id?: string; classId?: string; y?: number; components?: SerializedComponent[] } = {}) => createActor(options.id ?? "ball", "Ball", {
  classId: options.classId,
  transform: { position: [0, options.y ?? 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
  components: [rigidBody("dynamic"), { id: "collider", classId: "ColliderComponent", properties: { shape: box } }, ...(options.components ?? [])],
});
const scene = (actors: SerializedActor[], physicsWorld: "3d" | "2d" = "3d") => ({
  name: "Interpolation", viewportMode: physicsWorld, settings: { ...createDefaultSceneSettings(), physicsWorld, gravity: [0, 0, 0] as [number, number, number] },
  folders: [], actors,
});

async function session(actors: SerializedActor[], options: { scripts?: CompiledScript[]; physicsWorld?: "3d" | "2d"; native?: boolean } = {}) {
  const slots = new Map<string, number>();
  const runtime = createInProcessRuntime({
    seed: 1, preferSoftwarePhysics: options.native !== true, gravity: [0, 0, 0], physicsWorld: options.physicsWorld ?? "3d",
    playScene: scene(actors, options.physicsWorld),
    onCommand: (command: CommandMessage) => { if (command.type === "spawn") slots.set(command.actorGuid, command.slotId); },
  });
  if (options.scripts) await runtime.loadScripts(options.scripts);
  if (options.native) await runtime.loadPhysics();
  runtime.start();
  await runtime.realizePlayWorld();
  const actor = (guid: string): Actor => runtime.getWorld().findActor(guid)!;
  /** The latest step's pose, whether or not it is shown at a blend. */
  const trueX = (guid: string): number => runtime.physicsPose(actor(guid))?.position.x ?? actor(guid).transform.position.x;
  return { runtime, slots, actor, trueX };
}

function published(runtime: RuntimeDriver, slotId: number) {
  const buf = new Float32Array(snapshotFloatCount(runtime.snapshotCapacity));
  expect(runtime.copySnapshot(buf)).toBe(true);
  const header = readSnapshotHeader(buf);
  for (let index = 0; index < header.actorCount; index++) {
    const slot = readActorSlot(buf, index);
    if (slot.slotId === slotId) return slot;
  }
  throw new Error(`slot ${slotId} not published`);
}

/** Push the ball along +X at `SPEED`; its mass is 1. */
function launch(runtime: RuntimeDriver, guid = "ball"): void {
  const sync = runtime.getPhysicsSync()!;
  // Bodies are made by the first step's sync; make them now so the push lands before any step.
  sync.syncFromWorld(runtime.getWorld());
  sync.addImpulse(guid, { x: SPEED, y: 0, z: 0 });
}

describe("physics display interpolation", () => {
  it.each([
    ["144 Hz", at(144, 288)],
    ["120 Hz", at(120, 240)],
    ["90 Hz", at(90, 180)],
    ["irregular frames", irregular(120)],
  ])("moves a constant-velocity body by speed × delta every frame at %s, which its step poses do not", async (_rate, deltas) => {
    const { runtime, actor, trueX } = await session([ball()]);
    try {
      launch(runtime);
      // Until its first step the body has no history to blend from; measure from the second step on.
      let elapsed = 0;
      let index = 0;
      while (elapsed < 2 * STEP) { runtime.frame(deltas[index]!); elapsed += deltas[index++]!; }
      let shown = actor("ball").transform.position.x;
      let stepped = trueX("ball");
      const shownSpeeds: number[] = [];
      const steppedSpeeds: number[] = [];
      for (; index < deltas.length; index++) {
        runtime.frame(deltas[index]!);
        const nextShown = actor("ball").transform.position.x;
        const nextStepped = trueX("ball");
        shownSpeeds.push((nextShown - shown) / deltas[index]!);
        steppedSpeeds.push((nextStepped - stepped) / deltas[index]!);
        shown = nextShown;
        stepped = nextStepped;
      }
      for (const speed of shownSpeeds) expect(Math.abs(speed - SPEED)).toBeLessThan(1e-6);
      // The step poses move 0, 1 or 2 steps a frame: without the blend the body stutters.
      expect(Math.max(...steppedSpeeds) - Math.min(...steppedSpeeds)).toBeGreaterThan(1);
    } finally { runtime.stop(); }
  });

  it("shows a 60 Hz body one step behind its latest step, as the accumulator's share of a step sets", async () => {
    const { runtime, actor, trueX } = await session([ball()]);
    try {
      launch(runtime);
      runtime.frame(STEP);
      for (let frame = 0; frame < 30; frame++) {
        runtime.frame(STEP);
        expect(trueX("ball") - actor("ball").transform.position.x).toBeCloseTo(SPEED * STEP, 9);
      }
      // 1.5 steps a frame: shown = prev + (curr − prev) × accumulator / step, i.e. speed × (elapsed − one step).
      let elapsed = 0;
      const start = actor("ball").transform.position.x;
      for (let frame = 0; frame < 12; frame++) {
        runtime.frame(1.5 * STEP);
        elapsed += 1.5 * STEP;
        expect(actor("ball").transform.position.x - start).toBeCloseTo(SPEED * elapsed, 9);
      }
    } finally { runtime.stop(); }
  });

  it("composes an attached child from the body's blended pose in the same frame's snapshot", async () => {
    const child = createActor("rider", "Rider", { parentId: "ball", transform: { position: [0, 2, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } });
    const { runtime, slots, actor } = await session([ball(), child]);
    try {
      launch(runtime);
      for (let frame = 0; frame < 40; frame++) {
        runtime.frame(1 / 144);
        const shown = actor("ball").transform.position;
        const rider = published(runtime, slots.get("rider")!);
        expect(rider.position.x).toBeCloseTo(shown.x, 5);
        expect(rider.position.y).toBeCloseTo(shown.y + 2, 5);
        expect(published(runtime, slots.get("ball")!).position.x).toBeCloseTo(shown.x, 5);
      }
      expect(actor("ball").transform.position.x).toBeGreaterThan(0.5);
    } finally { runtime.stop(); }
  });

  const teleporter: CompiledScript = {
    assetGuid: "teleporter", classId: "Teleporter", parentClassId: "Actor", anchors: [],
    source: [
      "export function teleport(ctx) { ctx.teleportActor(ctx.self, { x: 20, y: 0, z: 0 }, { pitch: 0, yaw: 0, roll: 0 }, false); }",
      "export function place(ctx) { ctx.setActorLocation(ctx.self, { x: -20, y: 0, z: 0 }); }",
    ].join("\n"),
    entryPoints: [
      { name: "teleport", event: "Teleport", isAsync: false },
      { name: "place", event: "Place", isAsync: false },
    ],
  };

  it.each([["Teleport", 20], ["Place", -20]])("snaps on %s with no in-between frame and blends again once physics moves it", async (event, target) => {
    const { runtime, actor, trueX } = await session([ball({ classId: "Teleporter" })], { scripts: [teleporter] });
    try {
      launch(runtime);
      for (let frame = 0; frame < 30; frame++) runtime.frame(1 / 144);
      runtime.invokeScriptEvent("Teleporter", event, actor("ball"));
      expect(actor("ball").transform.position.x).toBe(target);
      expect(runtime.physicsPose(actor("ball"))).toBeNull();
      const shown: number[] = [];
      for (let frame = 0; frame < 30; frame++) {
        runtime.frame(1 / 144);
        shown.push(actor("ball").transform.position.x);
      }
      // Never between the old place and the new one; it moves on from where it was put.
      expect(shown[0]).toBe(target);
      for (let index = 1; index < shown.length; index++) expect(shown[index]! - shown[index - 1]!).toBeGreaterThanOrEqual(0);
      for (const x of shown) expect(x - target).toBeLessThan(SPEED * 31 / 144);
      // Blending again: one step of real time behind its latest step, and moving every frame.
      expect(trueX("ball") - shown.at(-1)!).toBeGreaterThan(0);
      expect(trueX("ball") - shown.at(-1)!).toBeLessThanOrEqual(SPEED * STEP + 1e-9);
      for (let index = shown.length - 10; index < shown.length; index++) {
        expect((shown[index]! - shown[index - 1]!) * 144).toBeCloseTo(SPEED, 6);
      }
    } finally { runtime.stop(); }
  });

  it("writes nothing for a resting body and leaves a stopped one exactly where its last step put it", async () => {
    const { runtime, actor, trueX } = await session([ball(), ball({ id: "still", y: 5 })]);
    try {
      const still = actor("still");
      const revision = still.transformRevision;
      for (let frame = 0; frame < 200; frame++) runtime.frame(1 / 144);
      expect(still.transformRevision).toBe(revision);
      expect(still.transform.position).toEqual({ x: 0, y: 5, z: 0 });

      launch(runtime);
      for (let frame = 0; frame < 50; frame++) runtime.frame(1 / 144);
      runtime.getPhysicsSync()!.setActorLinearVelocity("ball", { x: 0, y: 0, z: 0 });
      for (let frame = 0; frame < 10; frame++) runtime.frame(1 / 144);
      const rest = actor("ball").transform.position.x;
      expect(rest).toBe(trueX("ball"));
      const settled = actor("ball").transformRevision;
      for (let frame = 0; frame < 200; frame++) runtime.frame(1 / 144);
      expect(actor("ball").transform.position.x).toBe(rest);
      expect(actor("ball").transformRevision).toBe(settled);
    } finally { runtime.stop(); }
  });

  it("shows a kinematic body a script moves each frame at the script's value", async () => {
    const mover: CompiledScript = {
      assetGuid: "mover", classId: "Mover", parentClassId: "Actor", anchors: [],
      source: `export function onTick(ctx) {
        const x = (ctx.$getVariable("x") || 0) + ${SPEED} * ctx.getDeltaSeconds();
        ctx.$setVariable("x", x);
        ctx.setActorLocation(ctx.self, { x, y: 0, z: 0 });
      }`,
      entryPoints: [{ name: "onTick", event: "onTick", isAsync: false }],
    };
    const kinematic = { ...ball({ classId: "Mover" }), components: [rigidBody("kinematic"), { id: "collider", classId: "ColliderComponent", properties: { shape: box } }] };
    const { runtime, actor } = await session([kinematic], { scripts: [mover] });
    try {
      for (const delta of [...at(144, 40), ...irregular(20)]) {
        runtime.frame(delta);
        expect(actor("ball").transform.position.x).toBe(actor("ball").getVariable("x"));
        expect(runtime.physicsPose(actor("ball"))).toBeNull();
      }
    } finally { runtime.stop(); }
  });

  /** Event Tick adds full forward input every frame (as the frame model's Movement test does). */
  const walker: CompiledScript = {
    assetGuid: "walker", classId: "Walker", parentClassId: "Actor", anchors: [],
    source: `export function onTick(ctx) {
      ctx.callComponentFunction(ctx.getComponentById(ctx.self, "motor"), "addMovementInput", { direction: { x: 1, y: 0, z: 0 } });
    }`,
    entryPoints: [{ name: "onTick", event: "onTick", isAsync: false }],
  };

  it("blends a Movement character and keeps its speed", async () => {
    const hero = createActor("hero", "Hero", { classId: "Walker", components: [MOTOR] });
    const { runtime, actor, trueX } = await session([hero], { scripts: [walker] });
    try {
      let shown = actor("hero").transform.position.x;
      const late: number[] = [];
      for (let frame = 0; frame < 144; frame++) {
        runtime.frame(1 / 144);
        const next = actor("hero").transform.position.x;
        if (frame >= 100) late.push((next - shown) * 144);
        shown = next;
      }
      // The latest step's distance is the frame model's: 15 steps reaching 5 m/s, then 45 at 5 m/s.
      expect(trueX("hero")).toBeCloseTo(4.4167, 2);
      expect(runtime.physicsPose(actor("hero"))).not.toBeNull();
      // At full speed the shown character moves 5 m/s every frame, not 0 or 1 step's worth.
      for (const speed of late) expect(speed).toBeCloseTo(5, 6);
    } finally { runtime.stop(); }
  });

  const MOTOR: SerializedComponent = { id: "motor", classId: "MovementComponent", properties: { gravityScale: 0, acceleration: 20, braking: 20, maxSpeed: 5, airControl: 1 } };
  /** Event Tick writes one part of its actor's transform every frame; `walks` also adds the walker's input. */
  const partWriter = (classId: string, write: string, walks = false): CompiledScript => ({
    assetGuid: classId, classId, parentClassId: "Actor", anchors: [],
    source: `export function onTick(ctx) {
      const yaw = (ctx.$getVariable("yaw") || 0) + 90 * ctx.getDeltaSeconds();
      ctx.$setVariable("yaw", yaw);
      ${walks ? 'ctx.callComponentFunction(ctx.getComponentById(ctx.self, "motor"), "addMovementInput", { direction: { x: 1, y: 0, z: 0 } });' : ""}
      ${write}
    }`,
    entryPoints: [{ name: "onTick", event: "onTick", isAsync: false }],
  });
  const PART_WRITES = [
    ["a turning rotation", "ctx.setActorRotation(ctx.self, { pitch: 0, yaw, roll: 0 });"],
    ["an unchanged rotation", "ctx.setActorRotation(ctx.self, { pitch: 0, yaw: 0, roll: 0 });"],
    ["a growing scale", "ctx.setActorScale(ctx.self, { x: 1 + yaw / 90, y: 1, z: 1 });"],
    ["an unchanged scale", "ctx.setActorScale(ctx.self, { x: 1, y: 1, z: 1 });"],
  ] as const;
  const partCases = PART_WRITES.flatMap(([name, write]) => [60, 90, 120].map((hz) => [name, hz, write] as const));

  // A write of one part teleports the body: it must not go back to the position the frame shows.
  it.each(partCases)("moves a dynamic body as far while Event Tick writes %s at %i Hz", async (name, hz, write) => {
    const { runtime, actor, trueX } = await session(
      [ball({ classId: "Spinner" }), ball({ id: "free", y: 5 })], { scripts: [partWriter("Spinner", write)] });
    try {
      launch(runtime);
      launch(runtime, "free");
      let shown = 0;
      for (let frame = 0; frame < hz; frame++) {
        runtime.frame(1 / hz);
        const next = actor("ball").transform.position.x;
        // Still blended: it moves every frame, at the body's speed.
        if (frame >= hz / 2) expect((next - shown) * hz).toBeCloseTo(SPEED, 6);
        shown = next;
      }
      expect(trueX("free")).toBeGreaterThan(SPEED * 0.9);
      expect(trueX("ball")).toBeCloseTo(trueX("free"), 9);
      expect(actor("ball").transform.position.x).toBeCloseTo(actor("free").transform.position.x, 9);
      if (name === "a turning rotation") {
        // 90 degrees of yaw after a second, as written.
        expect(Math.abs(actor("ball").transform.rotation.y)).toBeCloseTo(Math.SQRT1_2, 6);
        expect(Math.abs(actor("ball").transform.rotation.w)).toBeCloseTo(Math.SQRT1_2, 6);
      }
      if (name === "a growing scale") expect(actor("ball").transform.scale.x).toBeCloseTo(2, 6);
    } finally { runtime.stop(); }
  });

  it.each([60, 90, 120])("walks a Movement character as far while Event Tick turns it at %i Hz", async (hz) => {
    const hero = (id: string, classId: string, z: number) => createActor(id, "Hero", { classId,
      transform: { position: [0, 0, z], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, components: [MOTOR] });
    const { runtime, actor, trueX } = await session([hero("hero", "Turner", 0), hero("free", "Walker", 10)], {
      scripts: [partWriter("Turner", PART_WRITES[0][1], true), walker],
    });
    try {
      for (let frame = 0; frame < hz; frame++) runtime.frame(1 / hz);
      expect(trueX("free")).toBeGreaterThan(4);
      expect(trueX("hero")).toBeCloseTo(trueX("free"), 9);
      expect(Math.abs(actor("hero").transform.rotation.y)).toBeCloseTo(Math.SQRT1_2, 6);
    } finally { runtime.stop(); }
  });

  it("keeps a body spinning while Event Tick writes its location", async () => {
    const lifter = partWriter("Lifter", "ctx.setActorLocation(ctx.self, { x: 0, y: 2 + yaw / 90, z: 0 });");
    const { runtime, actor } = await session([ball({ classId: "Lifter" }), ball({ id: "free", y: 5 })], { scripts: [lifter] });
    try {
      const sync = runtime.getPhysicsSync()!;
      sync.syncFromWorld(runtime.getWorld());
      for (const guid of ["ball", "free"]) sync.setActorAngularVelocity(guid, { x: 0, y: 1, z: 0 });
      for (let frame = 0; frame < 90; frame++) runtime.frame(1 / 90);
      const turned = runtime.physicsPose(actor("free"))!.rotation;
      expect(Math.abs(turned.y)).toBeGreaterThan(0.4);
      const written = runtime.physicsPose(actor("ball"))!;
      expect(written.rotation.y).toBeCloseTo(turned.y, 9);
      expect(written.rotation.w).toBeCloseTo(turned.w, 9);
      expect(written.position.y).toBeCloseTo(3, 6);
      expect(actor("ball").transform.position.y).toBeCloseTo(3, 6);
    } finally { runtime.stop(); }
  });

  it("blends a Rapier body in a 2D world", async () => {
    const flat = { ...ball(), components: [rigidBody("dynamic"), { id: "collider", classId: "ColliderComponent", properties: { shape: { kind: "box2d", halfExtents: { x: 0.5, y: 0.5 } } } }] };
    const { runtime, actor, trueX } = await session([flat], { physicsWorld: "2d", native: true });
    try {
      expect(runtime.getPhysicsSync()!.getBackend().kind).toBe("2d");
      launch(runtime);
      for (let frame = 0; frame < 3; frame++) runtime.frame(1 / 144);
      let shown = actor("ball").transform.position.x;
      for (let frame = 0; frame < 60; frame++) {
        runtime.frame(1 / 144);
        const next = actor("ball").transform.position.x;
        // Rapier keeps poses in single precision.
        expect((next - shown) * 144).toBeCloseTo(SPEED, 3);
        shown = next;
      }
      expect(trueX("ball")).not.toBe(shown);
    } finally { runtime.stop(); }
  });

  it("shows the true pose after every Step, and replay reproduces every displayed pose", async () => {
    const stepped = await session([ball()]);
    try {
      launch(stepped.runtime);
      for (let step = 0; step < 5; step++) {
        stepped.runtime.tick();
        expect(stepped.actor("ball").transform.position.x).toBeCloseTo(SPEED * STEP * (step + 1), 12);
        const pose = stepped.runtime.physicsPose(stepped.actor("ball"));
        expect(pose?.position).toEqual({ ...stepped.actor("ball").transform.position });
      }
    } finally { stepped.runtime.stop(); }

    const recorded = await session([ball()]);
    const replayed = await session([ball()]);
    try {
      launch(recorded.runtime);
      launch(replayed.runtime);
      expect(recorded.runtime.executeConsoleCommand("snapshot start").success).toBe(true);
      for (const delta of [...at(144, 30), ...irregular(10)]) recorded.runtime.frame(delta);
      recorded.runtime.executeConsoleCommand("snapshot stop");
      const trace = recorded.runtime.stopTrace()!;
      expect(trace.frames.some((frame) => frame.physicsAlpha > 0 && frame.physicsAlpha < 1)).toBe(true);
      const shown: number[] = [];
      replayTracePayload({
        pushInput: (events) => replayed.runtime.pushInput(events),
        setTimeDilation: (rate) => { replayed.runtime.executeConsoleCommand(`slomo ${rate}`); },
        frame: (delta, options) => { replayed.runtime.frame(delta, options); shown.push(replayed.actor("ball").transform.position.x); },
      }, trace);
      expect(shown.at(-1)).toBe(recorded.actor("ball").transform.position.x);
      expect(replayed.trueX("ball")).toBe(recorded.trueX("ball"));
      expect(shown.at(-1)).not.toBe(replayed.trueX("ball"));
    } finally { recorded.runtime.stop(); replayed.runtime.stop(); }
  });

  class MemoryStorage implements SaveGameStorage {
    readonly files = new Map<string, string>();
    async read(key: string) { return this.files.get(key) ?? null; }
    async write(key: string, text: string) { this.files.set(key, text); }
    async remove(key: string) { this.files.delete(key); }
    async list(prefix: string) { return [...this.files.keys()].filter((key) => key.startsWith(prefix)); }
    async withLock<T>(_key: string, operation: () => Promise<T>) { return operation(); }
  }
  const definition: SaveGameDefinition = { id: "progress", schemaVersion: 1, fields: [] };

  it("saves a blended body's true pose and loads it with no history left over", async () => {
    const saved = ball({ components: [{ id: "save", classId: "SaveGameComponent", properties: { saveTransform: true } }] });
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, gravity: [0, 0, 0], playScene: scene([saved]), playSceneGuid: "level" });
    const service = runtime.configureSaveGame({ projectId: "project", definition, storage: new MemoryStorage() });
    await runtime.realizePlayWorld();
    runtime.start();
    const body = () => runtime.getWorld().findActor("ball")!;
    try {
      launch(runtime);
      for (let frame = 0; frame < 30; frame++) runtime.frame(1 / 144);
      const truth = runtime.physicsPose(body())!.position.x;
      expect(body().transform.position.x).not.toBe(truth);
      expect((await service.saveGame()).ok).toBe(true);
      for (let frame = 0; frame < 30; frame++) runtime.frame(1 / 144);
      expect((await service.loadGame()).ok).toBe(true);
      expect(body().transform.position.x).toBe(truth);
      expect(runtime.physicsPose(body())).toBeNull();
      // The first frame shows the loaded pose, never a blend toward history from before the load.
      runtime.frame(1 / 144);
      expect(body().transform.position.x).toBeGreaterThanOrEqual(truth);
      expect(body().transform.position.x - truth).toBeLessThanOrEqual(SPEED * STEP);
    } finally { runtime.stop(); }
  });

  it("lets Event Tick read the displayed pose while a line trace hits the latest step's body", async () => {
    const observer: CompiledScript = {
      assetGuid: "observer", classId: "Observer", parentClassId: "Actor", anchors: [],
      source: `export function onTick(ctx) {
        const target = ctx.getActorOfClass("Observed");
        ctx.$setVariable("seenX", target.transform.position.x);
        const hit = ctx.lineTrace({ x: -100, y: 0, z: 0 }, { x: 100, y: 0, z: 0 }, undefined, { drawDebug: false });
        ctx.$setVariable("hitX", hit.location ? hit.location.x : null);
      }`,
      entryPoints: [{ name: "onTick", event: "onTick", isAsync: false }],
    };
    const observed: CompiledScript = { assetGuid: "observed", classId: "Observed", parentClassId: "Actor", anchors: [], source: "", entryPoints: [] };
    const watcher = createActor("watcher", "Watcher", { classId: "Observer" });
    const { runtime, actor, trueX } = await session([ball({ classId: "Observed" }), watcher], { scripts: [observer, observed] });
    try {
      launch(runtime);
      for (let frame = 0; frame < 20; frame++) runtime.frame(1 / 144);
      let differed = 0;
      for (let frame = 0; frame < 40; frame++) {
        const shown = actor("ball").transform.position.x;
        const stepped = trueX("ball");
        runtime.frame(1 / 144);
        // This frame's Event Tick ran before its physics phase: it saw the last frame's display and step poses.
        expect(actor("watcher").getVariable("seenX")).toBe(shown);
        expect(actor("watcher").getVariable("hitX") as number + 0.5).toBeCloseTo(stepped, 9);
        if (Math.abs(stepped - shown) > 1e-3) differed++;
      }
      expect(differed).toBeGreaterThan(30);
    } finally { runtime.stop(); }
  });
});
