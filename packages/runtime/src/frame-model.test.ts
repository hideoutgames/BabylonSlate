import { describe, expect, it } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import { createActor, createDefaultSceneSettings, createMeshComponent, type SerializedActor } from "@haptic/core";
import { createInProcessRuntime } from "./driver";
import { runtimeOptionsFromLoadControl } from "./play-load";
import type { CompiledScript } from "./script-host";

/** Frame deltas in seconds: `count` frames at `hz`. */
const at = (hz: number, count: number): number[] => Array.from({ length: count }, () => 1 / hz);
/** An uneven run, 16.7, 33.4, 8, 50 and 2 ms over and over, closed by one frame that brings it to exactly `total` seconds. */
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
const RATES: Array<[string, number[]]> = [
  ["60 Hz", at(60, 60)],
  ["90 Hz", at(90, 90)],
  ["120 Hz", at(120, 120)],
  ["144 Hz", at(144, 144)],
  ["an irregular rate", irregular(1)],
];

const box = { kind: "box", halfExtents: { x: 0.5, y: 0.5, z: 0.5 } };
const scene = (actors: SerializedActor[]) => ({ name: "Frames", viewportMode: "3d" as const, settings: createDefaultSceneSettings(), folders: [], actors });

/** Run a session's frames; returns the trace frames recorded for them. */
function runFrames(runtime: ReturnType<typeof createInProcessRuntime>, deltas: readonly number[], each?: (index: number) => void) {
  expect(runtime.executeConsoleCommand("snapshot start").success).toBe(true);
  for (const [index, delta] of deltas.entries()) {
    runtime.frame(delta);
    each?.(index);
  }
  runtime.executeConsoleCommand("snapshot stop");
  return runtime.stopTrace()!.frames;
}

describe("one game frame per host frame", () => {
  const SPEED = 3;
  /** Event Tick adds Speed × Delta Seconds to a value and writes it to a material parameter, one command per write. */
  const accumulator: CompiledScript = {
    assetGuid: "accumulator", classId: "Accumulator", parentClassId: "Actor", anchors: [],
    source: `export function onTick(ctx) {
      const value = (ctx.getVariable("value") || 0) + ${SPEED} * ctx.getDeltaSeconds();
      ctx.setVariable("value", value);
      const material = ctx.callComponentFunction(ctx.getComponentById(ctx.self, "mesh"), "getMaterialObject", {}).material;
      ctx.setMaterialFloatParameter(material, "Gain", value);
    }`,
    entryPoints: [{ name: "onTick", event: "onTick", isAsync: false }],
  };

  async function accumulatorSession() {
    const commands: CommandMessage[] = [];
    const mesh = createMeshComponent("mesh", "box");
    mesh.properties.materialGuid = "mat";
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true,
      playScene: scene([createActor("counter", "Counter", { classId: "Accumulator", components: [mesh] })]),
      materialParameterCatalog: { mat: { domain: "surface", planHash: "mat", parameters: { Gain: { kind: "float", value: 0 } } } },
      onCommand: (command) => commands.push(command) });
    await runtime.loadScripts([accumulator]);
    runtime.realizePlayWorld();
    runtime.start();
    /** The Gain values written since `from`. */
    const written = (from: number) => commands.slice(from).flatMap((command) =>
      command.type === "setMaterialParameter" && command.parameter.kind === "float" ? [command.parameter.value as number] : []);
    return { runtime, commands, written };
  }

  it.each([...RATES, ["59.94 Hz", at(60000 / 1001, 60)] as [string, number[]]])(
    "runs Event Tick once per frame at %s, each frame adding Speed × its own Delta Seconds",
    async (_rate, deltas) => {
      const { runtime, commands, written } = await accumulatorSession();
      try {
        let previous = 0;
        for (const delta of deltas) {
          const from = commands.length;
          runtime.frame(delta);
          const values = written(from);
          // Exactly one write per frame: the frame ran Event Tick once, not once per fixed step it owed.
          expect(values).toHaveLength(1);
          expect(values[0]! - previous).toBeCloseTo(SPEED * delta, 12);
          expect(runtime.getWorld().clock.dt).toBe(delta);
          previous = values[0]!;
        }
        const total = deltas.reduce((sum, delta) => sum + delta, 0);
        expect(previous).toBeCloseTo(SPEED * total, 9);
      } finally { runtime.stop(); }
    },
  );

  it("reaches the same value at every rate for the same total time", async () => {
    const finals: number[] = [];
    for (const [, deltas] of RATES) {
      const { runtime } = await accumulatorSession();
      try {
        runFrames(runtime, deltas);
        finals.push(runtime.getWorld().findActor("counter")!.getVariable("value") as number);
      } finally { runtime.stop(); }
    }
    for (const value of finals) expect(value).toBeCloseTo(SPEED, 9);
  });

  it("scales Delta Seconds by the time dilation", async () => {
    const { runtime } = await accumulatorSession();
    try {
      expect(runtime.executeConsoleCommand("slomo 0.5").success).toBe(true);
      runtime.frame(1 / 144);
      expect(runtime.getWorld().clock.dt).toBe(0.5 / 144);
    } finally { runtime.stop(); }
  });
});

describe("fixed physics steps inside variable frames", () => {
  const faller = () => createActor("ball", "Ball", {
    transform: { position: [0, 50, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
    components: [
      { id: "body", classId: "RigidBodyComponent", properties: { motionType: "dynamic", mass: 1, gravityScale: 1 } },
      { id: "collider", classId: "ColliderComponent", properties: { shape: box } },
    ],
  });
  const fallerSession = () => {
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: scene([faller()]) });
    runtime.realizePlayWorld();
    runtime.start();
    /** Where the latest step left the body (`physicsPose`), not the blend shown between steps. */
    const pose = () => {
      const actor = runtime.getWorld().findActor("ball")!;
      const { position, rotation } = runtime.physicsPose(actor) ?? actor.transform;
      return { position: { ...position }, rotation: { ...rotation } };
    };
    return { runtime, pose };
  };

  it.each([["30 Hz", at(30, 30)] as [string, number[]], ...RATES])(
    "runs the same 60 steps in one second at %s and leaves a falling body where 60 Steps do",
    (_rate, deltas) => {
      const reference = fallerSession();
      const { runtime, pose } = fallerSession();
      try {
        for (let step = 0; step < 60; step++) reference.runtime.tick();
        const frames = runFrames(runtime, deltas);
        expect(frames.reduce((sum, frame) => sum + frame.physicsSteps, 0)).toBe(60);
        expect(pose().position.y).toBeLessThan(50 - 4);
        expect(pose()).toEqual(reference.pose());
      } finally { runtime.stop(); reference.runtime.stop(); }
    },
  );

  it("runs no physics step in a frame shorter than the step and catches up in the next", () => {
    const { runtime, pose } = fallerSession();
    try {
      const start = pose();
      const frames = runFrames(runtime, at(144, 3));
      // 1/144, 2/144 and 3/144 s owed: the third frame owes the first whole step.
      expect(frames.map((frame) => frame.physicsSteps)).toEqual([0, 0, 1]);
      expect(frames.map((frame) => frame.deltaSeconds)).toEqual(at(144, 3));
      expect(pose().position.y).toBeLessThan(start.position.y);
    } finally { runtime.stop(); }
  });

  it("clamps a 500 ms frame to four steps of game time and runs exactly four physics steps", () => {
    const reference = fallerSession();
    const { runtime, pose } = fallerSession();
    try {
      for (let step = 0; step < 4; step++) reference.runtime.tick();
      const [frame] = runFrames(runtime, [0.5]);
      expect(frame).toMatchObject({ physicsSteps: 4, deltaSeconds: 4 / 60 });
      expect(runtime.getWorld().clock.dt).toBe(4 / 60);
      expect(pose()).toEqual(reference.pose());
      // The dropped time is gone: the next short frame owes no step.
      expect(runFrames(runtime, [0.01]).map((next) => next.physicsSteps)).toEqual([0]);
    } finally { runtime.stop(); reference.runtime.stop(); }
  });

  it("runs exactly one physics step per Step whatever the accumulator holds", () => {
    const { runtime } = fallerSession();
    try {
      runFrames(runtime, [0.012]);
      expect(runtime.executeConsoleCommand("snapshot start").success).toBe(true);
      runtime.tick();
      runtime.tick();
      runtime.executeConsoleCommand("snapshot stop");
      expect(runtime.stopTrace()!.frames.map((frame) => [frame.physicsSteps, frame.deltaSeconds])).toEqual([[1, 1 / 60], [1, 1 / 60]]);
      // Step left the accumulator alone: the 12 ms it held and 5 ms more owe one step.
      expect(runFrames(runtime, [0.005]).map((frame) => frame.physicsSteps)).toEqual([1]);
    } finally { runtime.stop(); }
  });
});

describe("Physics Rate and Max Physics Steps Per Frame from the load message", () => {
  const ball = () => createActor("ball", "Ball", {
    transform: { position: [0, 50, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
    components: [
      { id: "body", classId: "RigidBodyComponent", properties: { motionType: "dynamic", mass: 1, gravityScale: 1 } },
      { id: "collider", classId: "ColliderComponent", properties: { shape: box } },
    ],
  });
  /** A session built as a worker builds it from `load`, with the project's physics settings. */
  const session = (physicsRate?: number, maxPhysicsStepsPerFrame?: number) => {
    // Only the physics timing: the rest of a worker's options wait on host acknowledgements this test has no host for.
    const { dt, maxPhysicsStepsPerFrame: maxSteps } =
      runtimeOptionsFromLoadControl({ type: "load", sceneAssetGuid: "frames", physicsRate, maxPhysicsStepsPerFrame });
    const runtime = createInProcessRuntime({ seed: 1, dt, maxPhysicsStepsPerFrame: maxSteps, preferSoftwarePhysics: true, playScene: scene([ball()]) });
    runtime.realizePlayWorld();
    runtime.start();
    const height = () => {
      const actor = runtime.getWorld().findActor("ball")!;
      return (runtime.physicsPose(actor) ?? actor.transform).position.y;
    };
    return { runtime, height };
  };

  // Every frame within the 4/120 s clamp: a longer one (the irregular run's 50 ms) drops time by design.
  it.each([["30 Hz", at(30, 30)] as [string, number[]], ["60 Hz", at(60, 60)] as [string, number[]], ["144 Hz", at(144, 144)] as [string, number[]]])(
    "runs 120 physics steps in one second of %s frames at a Physics Rate of 120",
    (_rate, deltas) => {
      const reference = session(120);
      const { runtime, height } = session(120);
      try {
        // 120 Steps of the 1/120 s fixed step: where the body must be after one second.
        for (let step = 0; step < 120; step++) reference.runtime.tick();
        const frames = runFrames(runtime, deltas);
        expect(frames.reduce((sum, frame) => sum + frame.physicsSteps, 0)).toBe(120);
        expect(height()).toBe(reference.height());
        expect(height()).toBeLessThan(50 - 4);
      } finally { runtime.stop(); reference.runtime.stop(); }
    },
  );

  it("clamps a long frame to Max Physics Steps Per Frame steps and that much game time", () => {
    const { runtime } = session(120, 2);
    try {
      const [long] = runFrames(runtime, [0.5]);
      // Two steps of 1/120 s: 2/120 s of game time, the rest of the half second dropped.
      expect(long).toMatchObject({ physicsSteps: 2, deltaSeconds: 2 / 120 });
      expect(runtime.getWorld().clock.dt).toBe(2 / 120);
      expect(runFrames(runtime, [0.005]).map((frame) => frame.physicsSteps)).toEqual([0]);
      // A Step is one frame of the 1/120 s fixed step.
      expect(runtime.executeConsoleCommand("snapshot start").success).toBe(true);
      runtime.tick();
      runtime.executeConsoleCommand("snapshot stop");
      expect(runtime.stopTrace()!.frames.map((frame) => [frame.physicsSteps, frame.deltaSeconds])).toEqual([[1, 1 / 120]]);
    } finally { runtime.stop(); }
  });

  it("uses 60 Hz and four steps when the host sends neither", () => {
    const { runtime } = session();
    try {
      expect(runFrames(runtime, [0.5])[0]).toMatchObject({ physicsSteps: 4, deltaSeconds: 4 / 60 });
    } finally { runtime.stop(); }
  });
});

describe("Movement input in variable frames", () => {
  /** Event Tick adds full forward input every frame. */
  const walker: CompiledScript = {
    assetGuid: "walker", classId: "Walker", parentClassId: "Actor", anchors: [],
    source: `export function onTick(ctx) {
      ctx.callComponentFunction(ctx.getComponentById(ctx.self, "motor"), "addMovementInput", { direction: { x: 1, y: 0, z: 0 } });
    }`,
    entryPoints: [{ name: "onTick", event: "onTick", isAsync: false }],
  };
  async function walk(deltas: readonly number[]) {
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, physicsWorld: "3d",
      playScene: scene([createActor("hero", "Hero", { classId: "Walker",
        components: [{ id: "motor", classId: "MovementComponent", properties: { gravityScale: 0, acceleration: 20, braking: 20, maxSpeed: 5, airControl: 1 } }] })]) });
    await runtime.loadScripts([walker]);
    runtime.realizePlayWorld();
    runtime.start();
    try {
      const steps = runFrames(runtime, deltas).reduce((sum, frame) => sum + frame.physicsSteps, 0);
      const hero = runtime.getWorld().findActor("hero")!;
      // Where the latest step left the character, not the blend shown between steps.
      return { x: (runtime.physicsPose(hero) ?? hero.transform).position.x, steps };
    } finally { runtime.stop(); }
  }

  it("covers the same distance at 30 Hz and at 144 Hz, each step steering by the frame's input", async () => {
    const slow = await walk(at(30, 30));
    const fast = await walk(at(144, 144));
    const irregularRate = await walk(irregular(1));
    expect([slow.steps, fast.steps, irregularRate.steps]).toEqual([60, 60, 60]);
    // 20 m/s² towards 5 m/s in 1/60 s steps: 15 steps gaining 1/3 m/s each (2/3 m), then 45 steps at 5 m/s (3.75 m).
    expect(fast.x).toBeCloseTo(4.4167, 2);
    expect(slow.x).toBeCloseTo(fast.x, 9);
    expect(irregularRate.x).toBeCloseTo(fast.x, 9);
  });
});
