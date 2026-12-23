import { writeFileSync } from "node:fs";
import { Session, type Profiler } from "node:inspector/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createActor, createDefaultScene, createDefaultSceneLayer, createDefaultSceneSettings, createMeshComponent, UNITS_PER_METRE,
  type SerializedActor, type SerializedComponent, type SerializedSceneLayer,
} from "@haptic/core";
import { TICK_TIMING_PHASES } from "@haptic/debugger";
import { createInProcessRuntime, type RuntimeDriver, type RuntimeDriverOptions } from "./driver";
import type { CompiledScript } from "./script-host";
import { verifySnapshotPublishes } from "./snapshot-verification";

/*
 * Opt-in: the game worker's cost per frame as one kind of content grows, on the native physics backends.
 *
 *   HAPTIC_TICK_BENCH=1 pnpm test packages/runtime/src/tick-cost.bench.test.ts
 *
 * Env: HAPTIC_TICK_BENCH_LOADS (comma list of workload names, default all), HAPTIC_TICK_BENCH_TICKS (measured ticks,
 *      default 600), HAPTIC_TICK_BENCH_WARMUP (default 300), HAPTIC_TICK_BENCH_OUT (absolute path of a JSON report),
 *      HAPTIC_TICK_BENCH_PROFILE=1 (with the report: a CPU profile of each workload's measured ticks beside it).
 *
 * It reports and never asserts a time: compare runs of one machine only. The Feature Test scenes have their own
 * (`apps/editor/src/services/feature-test-tick-bench.test.ts`).
 */
const ENABLED = process.env.HAPTIC_TICK_BENCH === "1";
const count = (name: string, fallback: number) => Math.max(1, Number(process.env[name]) || fallback);
const TICKS = count("HAPTIC_TICK_BENCH_TICKS", 600);
const WARMUP = count("HAPTIC_TICK_BENCH_WARMUP", 300);
const OUT = process.env.HAPTIC_TICK_BENCH_OUT;
const PROFILE = process.env.HAPTIC_TICK_BENCH_PROFILE === "1" && !!OUT;
const LOADS = process.env.HAPTIC_TICK_BENCH_LOADS?.split(",");

const M = UNITS_PER_METRE;
type Vec = [number, number, number];
const at = (position: Vec, scale: Vec = [1, 1, 1]) => ({ position, rotation: [0, 0, 0, 1] as [number, number, number, number], scale });
const part = (id: string, classId: string, properties: Record<string, unknown> = {}): SerializedComponent =>
  ({ id, classId, properties }) as SerializedComponent;
/** A script as the compiler ships one: exports that read and write through `ctx`. */
const script = (classId: string, source: string, events: string[], extra: Partial<CompiledScript> = {}): CompiledScript => ({
  assetGuid: `${classId}.class`, classId, parentClassId: "Actor", source, anchors: [],
  entryPoints: events.map((event) => ({ name: event, event, isAsync: false, ...(event === "onTick" ? {} : { anyComponent: true }) })), ...extra,
});
const grid = (index: number, columns: number, spacing: number): [number, number] =>
  [(index % columns - columns / 2) * spacing, (Math.floor(index / columns) - columns / 2) * spacing];

const box = (half: number) => ({ kind: "box", halfExtents: { x: half, y: half, z: half } });
const floor3d = (size = 200): SerializedActor => createActor("floor", "Floor", {
  transform: at([0, -0.5 * M, 0]),
  components: [part("floor-body", "RigidBodyComponent", { motionType: "static" }),
    part("floor-collider", "ColliderComponent", { shape: { kind: "box", halfExtents: { x: size * M, y: 0.5 * M, z: size * M } } })],
});
const props = (total: number, half = 0.4 * M): SerializedActor[] => Array.from({ length: total }, (_, index) => {
  const [x, z] = grid(index, 40, 5 * M);
  return createActor(`prop-${index}`, `Prop ${index}`, {
    transform: at([x + 2 * M, half, z + 2 * M]),
    components: [createMeshComponent(`prop-${index}-mesh`, "box", "none"),
      part(`prop-${index}-body`, "RigidBodyComponent", { motionType: "static" }),
      part(`prop-${index}-collider`, "ColliderComponent", { shape: box(half) })],
  });
});

interface Workload {
  scripts?: CompiledScript[];
  actors: SerializedActor[];
  layer?: SerializedSceneLayer;
  runtime?: Partial<RuntimeDriverOptions>;
  /** Runs once the session has started. */
  begin?: (runtime: RuntimeDriver) => void;
}

const SPIN = script("Spinner", `export function onTick(ctx) {
  const phase = ctx.getVariable("Phase") + ctx.deltaSeconds;
  ctx.setVariable("Phase", phase);
  ctx.addActorWorldOffset(ctx.self, { x: Math.cos(phase), y: 0, z: Math.sin(phase) });
}`, ["onTick"], { variables: [{ name: "Phase", type: { kind: "float" }, defaultValue: 0 }] as unknown as CompiledScript["variables"] });

const WORKLOADS: Record<string, () => Workload> = {
  /** 1500 actors with a mesh and no script: a level nothing happens in. */
  still: () => ({ actors: [floor3d(), ...props(1500)] }),
  /** 500 actors that each move themselves in Event Tick. */
  movers: () => ({
    scripts: [SPIN],
    actors: Array.from({ length: 500 }, (_, index) => createActor(`mover-${index}`, `Mover ${index}`, {
      classId: "Spinner", transform: at([...grid(index, 25, 3 * M), 0] as unknown as Vec), components: [createMeshComponent(`mover-${index}-mesh`, "box", "none")],
    })),
  }),
  /** A shooter's churn: 1000 still actors while four bullets spawn and four end every tick, about 120 alive. */
  churn: () => ({
    scripts: [
      script("Bullet", `export function onTick(ctx) {
        const age = ctx.getVariable("Age") + 1;
        ctx.setVariable("Age", age);
        if (age > 30) { ctx.destroyActor(ctx.self); return; }
        ctx.addActorWorldOffset(ctx.self, { x: 20, y: 0, z: 0 });
      }`, ["onTick"], { variables: [{ name: "Age", type: { kind: "int" }, defaultValue: 0 }] as unknown as CompiledScript["variables"],
        components: [createMeshComponent("bullet-mesh", "sphere", "none"),
          part("bullet-body", "RigidBodyComponent", { motionType: "kinematic" }),
          part("bullet-collider", "ColliderComponent", { shape: { kind: "sphere", radius: 10 }, isTrigger: true })] as unknown as CompiledScript["components"] }),
      script("Gun", `export function onTick(ctx) {
        for (let lane = 0; lane < 4; lane++) ctx.spawnActor("Bullet", { position: { x: 0, y: 3000, z: lane * 200 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } });
      }`, ["onTick"]),
    ],
    actors: [floor3d(), ...props(1000), createActor("gun", "Gun", { classId: "Gun" })],
  }),
  /** 250 dynamic boxes that never rest. */
  bodies: () => ({
    scripts: [script("Shaker", `export function onTick(ctx) {
      if (ctx.tickIndex % 30 === 0) ctx.addImpulse(ctx.self, { x: 0, y: 400, z: 0 }, 1);
    }`, ["onTick"])],
    actors: [floor3d(), ...Array.from({ length: 250 }, (_, index) => {
      const [x, z] = grid(index, 16, 1.5 * M);
      return createActor(`body-${index}`, `Body ${index}`, {
        classId: "Shaker", transform: at([x, 1 * M, z]),
        components: [createMeshComponent(`body-${index}-mesh`, "box", "none"),
          part(`body-${index}-body`, "RigidBodyComponent", { motionType: "dynamic", mass: 1 }),
          part(`body-${index}-collider`, "ColliderComponent", { shape: box(0.4 * M) })],
      });
    })],
  }),
  /** 60 Movement characters walking among 600 static props, 3D. */
  walkers: () => ({
    scripts: [WALKER],
    actors: [floor3d(), ...props(600), ...Array.from({ length: 60 }, (_, index) => {
      const [x, z] = grid(index, 8, 5 * M);
      return createActor(`walker-${index}`, `Walker ${index}`, {
        classId: "Walker", transform: at([x, 1 * M, z]),
        components: [createMeshComponent(`walker-${index}-mesh`, "capsule", "none"), part(`walker-${index}-move`, "MovementComponent", {})],
      });
    })],
  }),
  /** 60 Movement characters on a floor beside 1500 static colliders, 2D (Rapier). */
  walkers2d: () => ({
    scripts: [WALKER],
    runtime: { physicsWorld: "2d" },
    actors: [
      createActor("floor", "Floor", { transform: at([0, -0.5 * M, 0]), components: [part("floor-body", "RigidBodyComponent", { motionType: "static" }),
        part("floor-collider", "ColliderComponent", { shape: { kind: "box2d", halfExtents: { x: 500 * M, y: 0.5 * M } } })] }),
      ...Array.from({ length: 1500 }, (_, index) => createActor(`tile-${index}`, `Tile ${index}`, {
        transform: at([(index % 100 - 50) * 2 * M, (6 + Math.floor(index / 100) * 2) * M, 0]),
        components: [part(`tile-${index}-body`, "RigidBodyComponent", { motionType: "static" }),
          part(`tile-${index}-collider`, "ColliderComponent", { shape: { kind: "box2d", halfExtents: { x: 0.5 * M, y: 0.5 * M } } })],
      })),
      ...Array.from({ length: 60 }, (_, index) => createActor(`walker-${index}`, `Walker ${index}`, {
        classId: "Walker", transform: at([(index - 30) * 3 * M, 1 * M, 0]), components: [part(`walker-${index}-move`, "MovementComponent", {})],
      })),
    ],
  }),
  /** 40 kinematic enemies, each with a trigger range that follows it as a static child, among 200 still-moving crates. */
  ranges: () => ({
    scripts: [SPIN, script("Watcher", "export function onBeginOverlap(ctx) { ctx.setVariable('Seen', 1); }", ["onBeginOverlap"])],
    actors: [floor3d(), ...Array.from({ length: 40 }, (_, index) => {
      const [x, z] = grid(index, 7, 8 * M);
      return [
        createActor(`enemy-${index}`, `Enemy ${index}`, { classId: "Spinner", transform: at([x, 1 * M, z]), components: [
          part(`enemy-${index}-body`, "RigidBodyComponent", { motionType: "kinematic" }), part(`enemy-${index}-collider`, "ColliderComponent", { shape: box(0.4 * M) })] }),
        createActor(`range-${index}`, `Range ${index}`, { classId: "Watcher", parentId: `enemy-${index}`, transform: at([0, 0, 0]), components: [
          part(`range-${index}-body`, "RigidBodyComponent", { motionType: "static" }),
          part(`range-${index}-collider`, "ColliderComponent", { shape: { kind: "sphere", radius: 3 * M }, isTrigger: true })] }),
      ];
    }).flat(), ...Array.from({ length: 200 }, (_, index) => {
      const [x, z] = grid(index, 15, 4 * M);
      return createActor(`crate-${index}`, `Crate ${index}`, { classId: "Spinner", transform: at([x, 6 * M, z]), components: [
        part(`crate-${index}-body`, "RigidBodyComponent", { motionType: "kinematic" }), part(`crate-${index}-collider`, "ColliderComponent", { shape: box(0.4 * M) })] });
    })],
  }),
  /** A HUD of 300 elements, 100 of them buttons, where nothing changes but one counter, over a world of 300 movers. */
  hud: () => ({ ...WORKLOADS.movers!(), ...hud() }),
  /** That HUD over the churn: every tick spawns and ends actors of the world only. */
  hudChurn: () => {
    const churn = WORKLOADS.churn!(), layer = hud();
    return { ...churn, ...layer, scripts: [...churn.scripts!, ...layer.scripts] };
  },
};

const WALKER = script("Walker", `export function onTick(ctx) {
  const motor = ctx.self.components.find((entry) => entry.classId === "MovementComponent");
  const angle = Math.floor(ctx.tickIndex / 60) * Math.PI / 2;
  ctx.callComponentFunction(motor, "setMovementInput", { direction: { x: Math.cos(angle), y: 0, z: Math.sin(angle) } });
}`, ["onTick"]);

function hud() {
  const layer = createDefaultSceneLayer();
  layer.actors = Array.from({ length: 300 }, (_, index) => createActor(`hud-${index}`, `Hud ${index}`, {
    classId: index === 0 ? "Counter" : "SceneLayerActor",
    parentId: index >= 10 ? `hud-${index % 10}` : undefined,
    transform: at([(index % 20) * 40, Math.floor(index / 20) * 40, 0]),
    components: [index % 3 === 0
      ? part(`hud-${index}-button`, "2DButtonComponent", { width: 120, height: 40 })
      : part(`hud-${index}-text`, "2DTextComponent", { text: `Label ${index}`, fontSize: 24 })],
  }));
  return {
    layer,
    scripts: [SPIN, script("Counter", `export function onTick(ctx) { ctx.setVariable("Count", ctx.tickIndex); }`, ["onTick"], { parentClassId: "SceneLayerActor" })],
    begin: (runtime: RuntimeDriver) => { runtime.createSceneLayer("hud"); },
  };
}

const round = (value: number) => Math.round(value * 1000) / 1000;

describe.skipIf(!ENABLED)("game frame cost by workload", () => {
  // The whole-World check of every publish is the test project's; it would dominate the frames measured here.
  beforeAll(() => verifySnapshotPublishes(false));
  afterAll(() => verifySnapshotPublishes(true));
  const report: Record<string, unknown> = {};

  for (const [name, build] of Object.entries(WORKLOADS)) {
    if (LOADS && !LOADS.includes(name)) continue;
    it(name, async () => {
      const load = build();
      let measuring = false, windows = 0, publishMs = 0;
      const phaseSums = new Float64Array(TICK_TIMING_PHASES.length);
      const commands = new Map<string, number>();
      const errors: string[] = [];
      const runtime = createInProcessRuntime({
        seed: 1,
        playSceneGuid: "bench-scene",
        playScene: { ...createDefaultScene(), settings: createDefaultSceneSettings(load.runtime?.physicsWorld ?? "3d"), actors: load.actors },
        ...(load.layer ? { sceneLayerLibrary: { hud: load.layer } } : {}),
        ...load.runtime,
        onCommand: (command) => {
          if (command.type === "diagnostic" && command.severity === "error") errors.push(command.message);
          if (!measuring) return;
          commands.set(command.type, (commands.get(command.type) ?? 0) + 1);
          if (command.type !== "stats" || !command.phaseMs) return;
          command.phaseMs.forEach((ms, index) => { phaseSums[index]! += ms; });
          publishMs += command.publishMs ?? 0;
          windows += 1;
        },
      });
      const session = new Session();
      session.connect();
      try {
        await runtime.loadScripts(load.scripts ?? []);
        await runtime.realizePlayWorld();
        await runtime.loadPhysics();
        runtime.start();
        load.begin?.(runtime);
        const step = async () => { runtime.tick(); await Promise.resolve(); };
        for (let tick = 0; tick < WARMUP; tick++) await step();
        const actors = runtime.getWorld().getActors().length;
        measuring = true;
        if (PROFILE) {
          await session.post("Profiler.enable");
          await session.post("Profiler.setSamplingInterval", { interval: 100 });
          await session.post("Profiler.start");
        }
        const times: number[] = [];
        for (let tick = 0; tick < TICKS; tick++) {
          const started = performance.now();
          runtime.tick();
          times.push(performance.now() - started);
          await Promise.resolve();
        }
        if (PROFILE) {
          const { profile } = await session.post("Profiler.stop") as { profile: Profiler.Profile };
          writeFileSync(`${OUT}.${name}.cpuprofile`, JSON.stringify(profile));
        }
        expect(errors).toEqual([]);
        const sorted = [...times].sort((a, b) => a - b);
        const share = (value: number) => round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * value))]!);
        report[name] = {
          actors,
          tickMs: { median: share(0.5), p95: share(0.95), max: share(1), mean: round(times.reduce((sum, ms) => sum + ms, 0) / TICKS) },
          phaseMs: Object.fromEntries(TICK_TIMING_PHASES.map((phase, index) => [phase, round(phaseSums[index]! / Math.max(1, windows))])),
          publishMs: round(publishMs / Math.max(1, windows)),
          commandsPerTick: Object.fromEntries([...commands].sort((a, b) => b[1] - a[1]).map(([type, total]) => [type, round(total / TICKS)])),
        };
        console.log(`[tick-bench] ${name} ${JSON.stringify(report[name])}`);
        if (OUT) writeFileSync(OUT, JSON.stringify({ ticks: TICKS, warmup: WARMUP, workloads: report }, null, 2));
      } finally {
        session.disconnect();
        runtime.stop();
      }
    }, 600_000);
  }
});
