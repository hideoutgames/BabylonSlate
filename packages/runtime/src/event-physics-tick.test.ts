import { afterEach, describe, expect, it } from "vitest";
import {
  createActor,
  createDefaultScene,
  createDefaultSceneLayer,
  createDefaultSceneSettings,
  type SerializedActor,
  type SerializedComponent,
  type SerializedSceneLayer,
} from "@haptic/core";
import { sceneAssetClassId, sceneLayerAssetClassId, type Actor } from "@haptic/object-model";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { createInProcessRuntime, type RuntimeDriver } from "./driver";
import type { CompiledScript, ScriptHost } from "./script-host";
import { compileClassScript, graphNode, startGraphScenario, wire } from "./testing/graph-scenario";
import { replayTracePayload } from "./testing/trace-replay";

const STEP = 1 / 60;
/** Frame deltas in seconds: `count` frames at `hz`. */
const at = (hz: number, count: number): number[] => Array.from({ length: count }, () => 1 / hz);
/** 16.7, 33.4, 8, 50 and 2 ms over and over, closed by one frame that brings the run to exactly `total` seconds. */
function irregular(total: number): number[] {
  const pattern = [16.7, 33.4, 8, 50, 2];
  const frames: number[] = [];
  let ms = 0;
  for (let index = 0; ms + pattern[index % pattern.length]! < total * 1000; index++) {
    frames.push(pattern[index % pattern.length]! / 1000);
    ms += pattern[index % pattern.length]!;
  }
  frames.push((total * 1000 - ms) / 1000);
  return frames;
}
/** One second of frames at each rate: 60 physics steps in all. */
const RATES: Array<[string, number[]]> = [
  ["30 Hz", at(30, 30)],
  ["60 Hz", at(60, 60)],
  ["144 Hz", at(144, 144)],
  ["an irregular rate", irregular(1)],
];

const box = { kind: "box", halfExtents: { x: 0.5, y: 0.5, z: 0.5 } };
const body = (): SerializedComponent[] => [
  { id: "body", classId: "RigidBodyComponent", properties: { motionType: "dynamic", mass: 1, gravityScale: 0, linearDamping: 0, angularDamping: 0 } },
  { id: "collider", classId: "ColliderComponent", properties: { shape: box } },
];
const scene = (actors: SerializedActor[]) => ({
  name: "Physics Tick", viewportMode: "3d" as const,
  settings: { ...createDefaultSceneSettings(), gravity: [0, 0, 0] as [number, number, number] }, folders: [], actors,
});

/** What the hand-written scripts below record; reset before each test. */
type Recorder = { events: string[]; deltas: number[]; readDeltas: number[]; positions: number[] };
afterEach(() => { delete (globalThis as { __physicsTick?: Recorder }).__physicsTick; });
function record(): Recorder {
  const fresh: Recorder = { events: [], deltas: [], readDeltas: [], positions: [] };
  (globalThis as { __physicsTick?: Recorder }).__physicsTick = fresh;
  return fresh;
}

const K = 40;
const DAMPING = 2;
/**
 * A damped spring pulling the body's x toward 0: Add Force of -K·x - c·v for the event's Delta Seconds. In Event
 * Physics Tick it acts once per step on the step's true pose; in Event Tick once per frame on the displayed pose.
 */
const spring = (event: "onPhysicsTick" | "onTick"): CompiledScript => ({
  assetGuid: `spring-${event}`, classId: "Spring", parentClassId: "Actor", anchors: [],
  source: `export function ${event}(ctx) {
    const x = ctx.self.transform.position.x;
    const v = ctx.physicsVelocity(ctx.self, false).x;
    ctx.addForce(ctx.self, { x: -${K} * x - ${DAMPING} * v, y: 0, z: 0 }, ctx.deltaSeconds);
    globalThis.__physicsTick.positions.push(x);
  }`,
  entryPoints: [{ name: event, event, isAsync: false }],
});

async function springSession(script: CompiledScript) {
  const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, gravity: [0, 0, 0],
    playScene: scene([createActor("spring", "Spring", { classId: "Spring", transform: { position: [1, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, components: body() })]) });
  await runtime.loadScripts([script]);
  await runtime.realizePlayWorld();
  runtime.start();
  const actor = (): Actor => runtime.getWorld().findActor("spring")!;
  const trueX = () => runtime.physicsPose(actor())?.position.x ?? actor().transform.position.x;
  return { runtime, trueX };
}

function runFrames(runtime: RuntimeDriver, deltas: readonly number[]) {
  expect(runtime.executeConsoleCommand("snapshot start").success).toBe(true);
  for (const delta of deltas) runtime.frame(delta);
  runtime.executeConsoleCommand("snapshot stop");
  return runtime.stopTrace()!;
}

const scriptHostOf = (runtime: RuntimeDriver): ScriptHost => (runtime as unknown as { scriptHost: ScriptHost }).scriptHost;

describe("Event Physics Tick", () => {
  it.each(RATES)("drives a spring along the same trajectory at %s as 60 Steps do", async (_rate, deltas) => {
    const log = record();
    const reference = await springSession(spring("onPhysicsTick"));
    try {
      for (let step = 0; step < 60; step++) reference.runtime.tick();
    } finally { reference.runtime.stop(); }
    const steps = [...log.positions];
    expect(steps).toHaveLength(60);
    // The spring moved the body: the trajectory is not a resting one that any rate would match.
    expect(Math.min(...steps)).toBeLessThan(0.5);

    log.positions.length = 0;
    const { runtime, trueX } = await springSession(spring("onPhysicsTick"));
    try {
      const trace = runFrames(runtime, deltas);
      expect(trace.frames.reduce((sum, frame) => sum + frame.physicsSteps, 0)).toBe(60);
      // Every step read the same true pose and pushed the same impulse: identical, not merely close.
      expect(log.positions).toEqual(steps);
      expect(trueX()).toBe(reference.trueX());
    } finally { runtime.stop(); }
  });

  it("gives the same spring in Event Tick a trajectory that depends on the frame rate", async () => {
    const log = record();
    const finals: number[] = [];
    for (const deltas of [at(30, 30), at(144, 144)]) {
      const { runtime, trueX } = await springSession(spring("onTick"));
      try {
        runFrames(runtime, deltas);
        finals.push(trueX());
      } finally { runtime.stop(); }
    }
    expect(log.positions.length).toBe(30 + 144);
    expect(finals[0]).not.toBe(finals[1]);
    expect(Math.abs(finals[0]! - finals[1]!)).toBeGreaterThan(1e-3);
  });

  /** Counts its Event Physics Tick and Event Tick runs and records each one's Delta Seconds and Get Delta Seconds. */
  const counter: CompiledScript = {
    assetGuid: "counter", classId: "Counter", parentClassId: "Actor", anchors: [],
    source: `export function onPhysicsTick(ctx) {
      const log = globalThis.__physicsTick;
      log.events.push("physics");
      log.deltas.push(ctx.deltaSeconds);
      log.readDeltas.push(ctx.getDeltaSeconds());
    }
    export function onTick(ctx) {
      const log = globalThis.__physicsTick;
      log.events.push("tick");
      log.readDeltas.push(ctx.getDeltaSeconds());
    }`,
    entryPoints: [
      { name: "onPhysicsTick", event: "onPhysicsTick", isAsync: false },
      { name: "onTick", event: "onTick", isAsync: false },
    ],
  };

  async function counterSession(actors: SerializedActor[] = [createActor("counter", "Counter", { classId: "Counter" })], scripts = [counter]) {
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, gravity: [0, 0, 0], playScene: scene(actors) });
    await runtime.loadScripts(scripts);
    await runtime.realizePlayWorld();
    runtime.start();
    return runtime;
  }

  it.each([
    ["144 Hz then 30 Hz", [...at(144, 20), ...at(30, 10)]] as [string, number[]],
    ["an irregular rate", irregular(0.7)] as [string, number[]],
  ])(
    "runs once per physics step at %s: none in a frame without one, several in a frame with several",
    async (_rate, deltas) => {
      const log = record();
      const runtime = await counterSession();
      try {
        expect(runtime.executeConsoleCommand("snapshot start").success).toBe(true);
        for (const delta of deltas) {
          const before = log.events.filter((event) => event === "physics").length;
          runtime.frame(delta);
          // The frame's step count is in its trace frame, compared below.
          log.events.push(`frame:${log.events.filter((event) => event === "physics").length - before}`);
        }
        runtime.executeConsoleCommand("snapshot stop");
        const steps = runtime.stopTrace()!.frames.map((frame) => frame.physicsSteps);
        const perFrame = log.events.filter((event) => event.startsWith("frame:")).map((event) => Number(event.slice(6)));
        expect(perFrame).toEqual(steps);
        expect(steps).toContain(0);
        expect(Math.max(...steps)).toBeGreaterThan(1);
        expect(log.events.filter((event) => event === "tick")).toHaveLength(deltas.length);
      } finally { runtime.stop(); }
    },
  );

  it("gives Delta Seconds and Get Delta Seconds the step length times the time dilation, and Event Tick the frame's", async () => {
    const log = record();
    const runtime = await counterSession();
    try {
      expect(runtime.executeConsoleCommand("slomo 0.5").success).toBe(true);
      runtime.frame(1 / 30);
      // Two steps owed (1/30 s real): each simulates 1/60 × 0.5 s, the length the step itself runs.
      expect(log.deltas).toEqual([0.5 / 60, 0.5 / 60]);
      expect(log.events).toEqual(["tick", "physics", "physics"]);
      expect(log.readDeltas).toEqual([0.5 / 30, 0.5 / 60, 0.5 / 60]);
      // Outside the event, Get Delta Seconds reads the frame's delta again.
      log.readDeltas.length = 0;
      runtime.frame(1 / 144);
      expect(log.readDeltas).toEqual([0.5 / 144]);
    } finally { runtime.stop(); }
  });

  it("runs exactly once per Step, whatever the accumulator holds", async () => {
    const log = record();
    const runtime = await counterSession();
    try {
      runtime.frame(0.012);
      log.events.length = 0;
      runtime.tick();
      runtime.tick();
      runtime.tick();
      expect(log.events).toEqual(["tick", "physics", "tick", "physics", "tick", "physics"]);
      expect(log.deltas.slice(-3)).toEqual([STEP, STEP, STEP]);
    } finally { runtime.stop(); }
  });

  it("registers only objects whose Class implements it, and visits nothing for the rest", async () => {
    const log = record();
    const ticker: CompiledScript = {
      assetGuid: "ticker", classId: "Ticker", parentClassId: "Actor", anchors: [],
      source: `export function onTick(ctx) { globalThis.__physicsTick.events.push("tick"); }`,
      entryPoints: [{ name: "onTick", event: "onTick", isAsync: false }],
    };
    const runtime = await counterSession(
      Array.from({ length: 20 }, (_, index) => createActor(`ticker-${index}`, "Ticker", { classId: "Ticker", components: body() })),
      [ticker, counter],
    );
    try {
      expect(scriptHostOf(runtime).physicsTickOwnerCount).toBe(0);
      runFrames(runtime, at(30, 10));
      // Every Event Tick ran; no step dispatched anything.
      expect(log.events).toHaveLength(200);
      expect(log.events.every((event) => event === "tick")).toBe(true);
      expect(log.deltas).toEqual([]);
      expect(scriptHostOf(runtime).physicsTickOwnerCount).toBe(0);
      // A spawned Counter joins, and leaves when it is destroyed.
      const spawned = runtime.spawnScriptedActor({ classId: "Counter" })!;
      runtime.tick();
      expect(scriptHostOf(runtime).physicsTickOwnerCount).toBe(1);
      expect(log.deltas).toEqual([STEP]);
      runtime.getWorld().destroyActor(spawned.guid);
      runtime.tick();
      expect(scriptHostOf(runtime).physicsTickOwnerCount).toBe(0);
      expect(log.deltas).toEqual([STEP]);
    } finally { runtime.stop(); }
  });

  it("registers the owners a script load adds the event to, and drops those it removes it from", async () => {
    const log = record();
    const plain: CompiledScript = {
      assetGuid: "counter", classId: "Counter", parentClassId: "Actor", anchors: [],
      source: "export function onBeginPlay(ctx) {}", entryPoints: [{ name: "onBeginPlay", event: "onBeginPlay", isAsync: false }],
    };
    const runtime = await counterSession(undefined, [plain]);
    try {
      runtime.tick();
      expect(scriptHostOf(runtime).physicsTickOwnerCount).toBe(0);
      await runtime.loadScripts([counter]);
      runtime.tick();
      expect(log.deltas).toEqual([STEP]);
      await runtime.loadScripts([plain]);
      runtime.tick();
      expect(scriptHostOf(runtime).physicsTickOwnerCount).toBe(0);
      expect(log.deltas).toEqual([STEP]);
    } finally { runtime.stop(); }
  });

  it("runs actors and their components in spawn order, then the Scene script, then Scene Layer scripts", async () => {
    const log = record();
    const named = (classId: string, parentClassId: string, label: string): CompiledScript => ({
      assetGuid: `${classId}-asset`, classId, parentClassId, anchors: [],
      source: `export function onPhysicsTick(ctx) { globalThis.__physicsTick.events.push(${JSON.stringify(label)}); }`,
      entryPoints: [{ name: "onPhysicsTick", event: "onPhysicsTick", isAsync: false }],
    });
    const layer: SerializedSceneLayer = { ...createDefaultSceneLayer(), name: "HUD", actors: [createActor("chip", "Chip", { classId: "LayerChip" })] };
    const playScene = { ...createDefaultScene(), actors: [
      createActor("first", "First", { classId: "Body", components: [{ id: "part", classId: "Part", properties: {} }] }),
      createActor("second", "Second", { classId: "Body" }),
    ], settings: { ...createDefaultScene().settings, sceneLayers: [{ assetGuid: "hud", zOrder: 0, enabled: true }] } };
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene, playSceneGuid: "level", sceneLayerLibrary: { hud: layer } });
    await runtime.loadScripts([
      named("Body", "Actor", "actor"), named("Part", "ActorComponent", "component"), named("LayerChip", "SceneLayerActor", "layer actor"),
      named(sceneAssetClassId("level"), "Scene", "scene"), named(sceneLayerAssetClassId("hud"), "SceneLayer", "layer"),
    ]);
    await runtime.realizePlayWorld();
    runtime.start();
    try {
      runtime.tick();
      // The layer's actor spawned after the main Scene's: actors by spawn order, then the scripts.
      expect(log.events).toEqual(["actor", "component", "actor", "layer actor", "scene", "layer"]);
      expect(scriptHostOf(runtime).physicsTickOwnerCount).toBe(6);
    } finally { runtime.stop(); }
  });

  it("does not run while the game is paused, even for Tick On Pause owners and Scene Layers, nor while Play is paused", async () => {
    const log = record();
    const layerTick: CompiledScript = {
      assetGuid: "layer-asset", classId: sceneLayerAssetClassId("hud"), parentClassId: "SceneLayer", anchors: [],
      source: `export function onPhysicsTick(ctx) { globalThis.__physicsTick.events.push("layer physics"); }
      export function onTick(ctx) { globalThis.__physicsTick.events.push("layer tick"); }`,
      entryPoints: [{ name: "onPhysicsTick", event: "onPhysicsTick", isAsync: false }, { name: "onTick", event: "onTick", isAsync: false }],
    };
    const layer: SerializedSceneLayer = { ...createDefaultSceneLayer(), name: "Menu", settings: { ...createDefaultSceneLayer().settings, tickOnPause: true } };
    const playScene = { ...createDefaultScene(), actors: [createActor("counter", "Counter", { classId: "Counter" })],
      settings: { ...createDefaultScene().settings, sceneLayers: [{ assetGuid: "hud", zOrder: 0, enabled: true }] } };
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene, playSceneGuid: "level", sceneLayerLibrary: { hud: layer } });
    await runtime.loadScripts([{ ...counter, actorDefaults: { tickOnPause: true } }, layerTick]);
    await runtime.realizePlayWorld();
    runtime.start();
    try {
      runtime.tick();
      expect(log.events).toEqual(["tick", "physics", "layer physics", "layer tick"]);
      log.events.length = 0;
      runtime.setGamePaused(true);
      runFrames(runtime, at(60, 3));
      runtime.tick();
      // Tick On Pause keeps both Event Ticks; physics holds, and with it every Event Physics Tick.
      expect(log.events).toEqual(["tick", "layer tick", "tick", "layer tick", "tick", "layer tick", "tick", "layer tick"]);
      log.events.length = 0;
      runtime.setGamePaused(false);
      runtime.pause();
      runtime.frame(1 / 30);
      expect(log.events).toEqual([]);
      runtime.resume();
      runtime.tick();
      expect(log.events).toEqual(["tick", "physics", "layer physics", "layer tick"]);
    } finally { runtime.stop(); }
  });

  it("skips an actor whose Event Tick is disabled, but not its components", async () => {
    const log = record();
    const part: CompiledScript = {
      assetGuid: "part", classId: "Part", parentClassId: "ActorComponent", anchors: [],
      source: `export function onPhysicsTick(ctx) { globalThis.__physicsTick.events.push("component"); }`,
      entryPoints: [{ name: "onPhysicsTick", event: "onPhysicsTick", isAsync: false }],
    };
    const runtime = await counterSession([createActor("counter", "Counter", { classId: "Counter", components: [{ id: "part", classId: "Part", properties: {} }] })], [counter, part]);
    try {
      runtime.getWorld().findActor("counter")!.tickEnabled = false;
      runtime.tick();
      expect(log.events).toEqual(["component"]);
    } finally { runtime.stop(); }
  });

  it("is reproduced by trace replay of a variable-rate recording", async () => {
    const log = record();
    const recorded = await springSession(spring("onPhysicsTick"));
    const replayed = await springSession(spring("onPhysicsTick"));
    try {
      const trace = runFrames(recorded.runtime, [...at(144, 40), ...irregular(0.5)]);
      const recordedPositions = [...log.positions];
      log.positions.length = 0;
      replayTracePayload({
        pushInput: (events) => replayed.runtime.pushInput(events),
        setTimeDilation: (rate) => { replayed.runtime.executeConsoleCommand(`slomo ${rate}`); },
        frame: (delta, options) => replayed.runtime.frame(delta, options),
      }, trace);
      expect(log.positions).toEqual(recordedPositions);
      expect(replayed.trueX()).toBe(recorded.trueX());
    } finally { recorded.runtime.stop(); replayed.runtime.stop(); }
  });
});

describe("Event Physics Tick from a compiled graph", () => {
  const registry = createDefaultNodeRegistry();

  it("compiles to an onPhysicsTick entry whose Delta Seconds pin reads the step length", async () => {
    const graph = {
      id: "event-graph", kind: "event" as const,
      nodes: [
        graphNode(registry, "physics", "flow.event.physicsTick"),
        graphNode(registry, "print", "debug.print"),
      ],
      edges: [wire("physics", "execOut", "print", "execIn"), wire("physics", "deltaSeconds", "print", "value")],
    };
    const script = compileClassScript({ registry, classId: "Stepper", graph });
    expect(script.entryPoints.map((point) => point.event)).toEqual(["onPhysicsTick"]);
    const scenario = await startGraphScenario({ scripts: [script], actors: [createActor("stepper", "Stepper", { classId: "Stepper" })], dt: 1 / 50 });
    try {
      expect(scriptHostOf(scenario.runtime).physicsTickOwnerCount).toBe(1);
      await scenario.tick(2);
      const printed = scenario.commands.flatMap((command) => command.type === "print" ? [command.message] : []);
      expect(printed).toEqual(["0.02", "0.02"]);
      expect(scenario.diagnostics()).toEqual([]);
    } finally { scenario.stop(); }
  });
});
