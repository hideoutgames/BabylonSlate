import { writeFileSync } from "node:fs";
import { Session, type Profiler } from "node:inspector/promises";
import { PerformanceObserver } from "node:perf_hooks";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createActor, createDefaultScene, createDefaultSceneLayer, createDefaultSceneSettings, createMeshComponent, UNITS_PER_METRE,
  type SerializedActor, type SerializedComponent, type SerializedSceneLayer,
} from "@haptic/core";
import { animRuleScriptClassId, createDefaultAnimGraph } from "@haptic/anim-graph";
import { TICK_TIMING_PHASES } from "@haptic/debugger";
import { initNavigation } from "@haptic/navigation";
import { generateNavMesh } from "@haptic/navigation/bake";
import { globalEventEntryName, type LogicGraph } from "@haptic/scripting";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { addClipState, addTransition, setStateClip } from "./anim-graph-test-fixtures";
import { createInProcessRuntime, type RuntimeDriver, type RuntimeDriverOptions } from "./driver";
import type { CompiledScript } from "./script-host";
import { verifyLayoutUpdates } from "./scene-layer-layout-verification";
import { verifySnapshotPublishes } from "./snapshot-verification";
import { compileClassScript, graphNode, wire } from "./testing/graph-scenario";

/*
 * Opt-in: the game worker's cost per frame as one kind of content grows, on the native physics backends.
 *
 *   HAPTIC_TICK_BENCH=1 pnpm test packages/runtime/src/tick-cost.bench.test.ts
 *
 * Env: HAPTIC_TICK_BENCH_LOADS (comma list of workload names, default all), HAPTIC_TICK_BENCH_TICKS (measured ticks,
 *      default 600), HAPTIC_TICK_BENCH_WARMUP (default 300), HAPTIC_TICK_BENCH_OUT (absolute path of a JSON report),
 *      HAPTIC_TICK_BENCH_PROFILE=1 (with the report: CPU profiles of each workload's start and of its measured ticks beside it),
 *      HAPTIC_TICK_BENCH_PROFILE=heap (instead: what the measured ticks allocated, collected or not, by call site),
 *      HAPTIC_TICK_BENCH_SCALE (default 1: that many times each workload's content, at the same density, so runs at
 *      1, 4 and 16 show what grows faster than the game does).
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
const HEAP_PROFILE = process.env.HAPTIC_TICK_BENCH_PROFILE === "heap" && !!OUT;
const SCALE = Math.max(0.01, Number(process.env.HAPTIC_TICK_BENCH_SCALE) || 1);
/** How many of a workload's content there are at this scale. */
const many = (total: number) => Math.max(1, Math.round(total * SCALE));
const LOADS = process.env.HAPTIC_TICK_BENCH_LOADS?.split(",");

const M = UNITS_PER_METRE;
type Vec = [number, number, number];
const at = (position: Vec, scale: Vec = [1, 1, 1]) => ({ position, rotation: [0, 0, 0, 1] as [number, number, number, number], scale });
const part = (id: string, classId: string, properties: Record<string, unknown> = {}): SerializedComponent =>
  ({ id, classId, properties }) as SerializedComponent;
/** A script as the compiler ships one: exports that read and write through `ctx`. */
const script = (classId: string, source: string, events: string[], extra: Partial<CompiledScript> = {}): CompiledScript => ({
  assetGuid: `${classId}.class`, classId, parentClassId: "Actor", source, anchors: [],
  entryPoints: events.map((event) => ({ name: event, event, isAsync: false, ...(event === "onTick" || event === "onBeginPlay" ? {} : { anyComponent: true }) })), ...extra,
});
/** Places on a square that grows with the scale, so neighbours stay as near. */
const grid = (index: number, base: number, spacing: number): [number, number] => {
  const columns = Math.max(1, Math.round(base * Math.sqrt(SCALE)));
  return [(index % columns - columns / 2) * spacing, (Math.floor(index / columns) - columns / 2) * spacing];
};

const box = (half: number) => ({ kind: "box", halfExtents: { x: half, y: half, z: half } });
const floor3d = (size = 200 * Math.max(1, Math.sqrt(SCALE))): SerializedActor => createActor("floor", "Floor", {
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
  /** More Scene Layers the session can create, by asset. */
  layers?: Record<string, SerializedSceneLayer>;
  runtime?: Partial<RuntimeDriverOptions>;
  /** Loads what the session needs before it starts. */
  ready?: (runtime: RuntimeDriver) => Promise<void>;
  /** Runs once the session has started. */
  begin?: (runtime: RuntimeDriver) => void;
  /** Runs before every tick, as part of what is timed; a load it starts is timed to its end. */
  before?: (runtime: RuntimeDriver, tick: number) => void | Promise<void>;
}

const SPIN = script("Spinner", `export function onTick(ctx) {
  const phase = ctx.getVariable("Phase") + ctx.deltaSeconds;
  ctx.setVariable("Phase", phase);
  ctx.addActorWorldOffset(ctx.self, { x: Math.cos(phase), y: 0, z: Math.sin(phase) });
}`, ["onTick"], { variables: [{ name: "Phase", type: { kind: "float" }, defaultValue: 0 }] as unknown as CompiledScript["variables"] });

const WORKLOADS: Record<string, () => Workload> = {
  /** 1500 actors with a mesh and no script: a level nothing happens in. */
  still: () => ({ actors: [floor3d(), ...props(many(1500))] }),
  /** 500 actors that each move themselves in Event Tick. */
  movers: () => ({
    scripts: [SPIN],
    actors: Array.from({ length: many(500) }, (_, index) => createActor(`mover-${index}`, `Mover ${index}`, {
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
        for (let lane = 0; lane < ${many(4)}; lane++) ctx.spawnActor("Bullet", { position: { x: 0, y: 3000, z: lane * 200 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } });
      }`, ["onTick"]),
    ],
    actors: [floor3d(), ...props(many(1000)), createActor("gun", "Gun", { classId: "Gun" })],
  }),
  /** 250 dynamic boxes that never rest. */
  bodies: () => ({
    scripts: [script("Shaker", `export function onTick(ctx) {
      if (ctx.tickIndex % 30 === 0) ctx.addImpulse(ctx.self, { x: 0, y: 400, z: 0 }, 1);
    }`, ["onTick"])],
    actors: [floor3d(), ...Array.from({ length: many(250) }, (_, index) => {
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
    actors: [floor3d(), ...props(many(600)), ...Array.from({ length: many(60) }, (_, index) => {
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
        part("floor-collider", "ColliderComponent", { shape: { kind: "box2d", halfExtents: { x: 500 * M * Math.max(1, SCALE), y: 0.5 * M } } })] }),
      ...Array.from({ length: many(1500) }, (_, index) => createActor(`tile-${index}`, `Tile ${index}`, {
        transform: at([(index % many(100) - many(100) / 2) * 2 * M, (6 + Math.floor(index / many(100)) * 2) * M, 0]),
        components: [part(`tile-${index}-body`, "RigidBodyComponent", { motionType: "static" }),
          part(`tile-${index}-collider`, "ColliderComponent", { shape: { kind: "box2d", halfExtents: { x: 0.5 * M, y: 0.5 * M } } })],
      })),
      ...Array.from({ length: many(60) }, (_, index) => createActor(`walker-${index}`, `Walker ${index}`, {
        classId: "Walker", transform: at([(index - many(60) / 2) * 3 * M, 1 * M, 0]), components: [part(`walker-${index}-move`, "MovementComponent", {})],
      })),
    ],
  }),
  /** 40 kinematic enemies, each with a trigger range that follows it as a static child, among 200 still-moving crates. */
  ranges: () => ({
    scripts: [SPIN, script("Watcher", "export function onBeginOverlap(ctx) { ctx.setVariable('Seen', 1); }", ["onBeginOverlap"])],
    actors: [floor3d(), ...Array.from({ length: many(40) }, (_, index) => {
      const [x, z] = grid(index, 7, 8 * M);
      return [
        createActor(`enemy-${index}`, `Enemy ${index}`, { classId: "Spinner", transform: at([x, 1 * M, z]), components: [
          part(`enemy-${index}-body`, "RigidBodyComponent", { motionType: "kinematic" }), part(`enemy-${index}-collider`, "ColliderComponent", { shape: box(0.4 * M) })] }),
        createActor(`range-${index}`, `Range ${index}`, { classId: "Watcher", parentId: `enemy-${index}`, transform: at([0, 0, 0]), components: [
          part(`range-${index}-body`, "RigidBodyComponent", { motionType: "static" }),
          part(`range-${index}-collider`, "ColliderComponent", { shape: { kind: "sphere", radius: 3 * M }, isTrigger: true })] }),
      ];
    }).flat(), ...Array.from({ length: many(200) }, (_, index) => {
      const [x, z] = grid(index, 15, 4 * M);
      return createActor(`crate-${index}`, `Crate ${index}`, { classId: "Spinner", transform: at([x, 6 * M, z]), components: [
        part(`crate-${index}-body`, "RigidBodyComponent", { motionType: "kinematic" }), part(`crate-${index}-collider`, "ColliderComponent", { shape: box(0.4 * M) })] });
    })],
  }),
  /** 300 pickups, each with a looping tween of its place and another of its turn. */
  tweens: () => ({
    scripts: [script("Bobber", `export function onBeginPlay(ctx) {
      const actor = ctx.self, { x, y, z } = actor.transform.position;
      const bob = async () => {
        for (;;) {
          if (!await ctx.tweenProperty(actor, "actor.position", "vec3", { x, y, z }, { x, y: y + 50, z }, 0.7, "easeInOut")) return;
          if (!await ctx.tweenProperty(actor, "actor.position", "vec3", { x, y: y + 50, z }, { x, y, z }, 0.7, "easeInOut")) return;
        }
      };
      void bob();
    }`, ["onBeginPlay"])],
    actors: Array.from({ length: many(300) }, (_, index) => createActor(`pickup-${index}`, `Pickup ${index}`, {
      classId: "Bobber", transform: at([...grid(index, 20, 3 * M), 0] as unknown as Vec), components: [createMeshComponent(`pickup-${index}-mesh`, "box", "none")],
    })),
  }),
  /** 80 actors that each look around with three Line Traces and a Sphere Overlap a tick, among 800 static props. */
  traces: () => ({
    scripts: [script("Scout", `export function onTick(ctx) {
      const { x, y, z } = ctx.self.transform.position, turn = ctx.tickIndex / 30;
      for (let ray = 0; ray < 3; ray++) {
        const angle = turn + ray * 2;
        const hit = ctx.lineTrace({ x, y, z }, { x: x + Math.cos(angle) * 2000, y, z: z + Math.sin(angle) * 2000 }, "Visibility");
        if (hit.Hit) ctx.setVariable("Seen", hit.Distance);
      }
      ctx.setVariable("Near", ctx.sphereOverlap({ x, y, z }, 600).length);
    }`, ["onTick"])],
    actors: [floor3d(), ...props(many(800)), ...Array.from({ length: many(80) }, (_, index) => {
      const [x, z] = grid(index, 10, 6 * M);
      return createActor(`scout-${index}`, `Scout ${index}`, { classId: "Scout", transform: at([x, 0.5 * M, z]), components: [createMeshComponent(`scout-${index}-mesh`, "capsule", "none")] });
    })],
  }),
  /** 100 moving vehicles of six actors each, three deep, every actor with two mesh components. */
  families: () => ({
    scripts: [SPIN],
    actors: Array.from({ length: many(100) }, (_, index) => [
      ["", -1], ["-turret", 0], ["-barrel", 1], ["-wheel-a", 0], ["-wheel-b", 0], ["-flag", 2],
    ].map(([suffix, parent], place, family) => createActor(`tank-${index}${suffix}`, `Tank ${index}${suffix}`, {
      classId: place < 2 ? "Spinner" : "Actor", parentId: parent === -1 ? undefined : `tank-${index}${family[parent as number]![0]}`,
      transform: at(place === 0 ? [...grid(index, 10, 8 * M), 0] as unknown as Vec : [20 * place, 30, 0]),
      components: [createMeshComponent(`tank-${index}${suffix}-mesh`, "box", "none"), createMeshComponent(`tank-${index}${suffix}-trim`, "box", "none")],
    }))).flat(),
  }),
  /** 150 actors whose scripts write to what they draw each tick: a mesh's visibility, a light's intensity, a scale. */
  flicker: () => ({
    scripts: [script("Flicker", `export function onTick(ctx) {
      const [mesh, light] = ctx.self.components;
      ctx.setVariableOn(light, "intensity", 1 + Math.sin(ctx.tickIndex / 10));
      if (ctx.tickIndex % 8 === 0) ctx.setVariableOn(mesh, "visible", ctx.tickIndex % 16 === 0);
      ctx.setActorScaleXYZ(ctx.self, 1, 1 + Math.sin(ctx.tickIndex / 10) / 4, 1);
    }`, ["onTick"])],
    actors: Array.from({ length: many(150) }, (_, index) => createActor(`lamp-${index}`, `Lamp ${index}`, {
      classId: "Flicker", transform: at([...grid(index, 15, 3 * M), 0] as unknown as Vec),
      components: [createMeshComponent(`lamp-${index}-mesh`, "box", "none"), part(`lamp-${index}-light`, "LightComponent", { lightType: "point", intensity: 1 })],
    })),
  }),
  /** 40 enemies on a Behaviour Tree (a guarded chase beside a patrol, its target written each tick) and a navmesh. */
  brains: () => ({
    scripts: [
      script("Brain", `export function onTick(ctx) {
        const phase = ctx.tickIndex / 40;
        ctx.setVariable("Seen", Math.sin(phase + ctx.self.guid.length) > 0);
      }`, ["onTick"], { parentClassId: "Actor" }),
      { ...script("BTTask_Look", `export function onBtTick(ctx) { ctx.setBlackboard("seen", ctx.self.getVariable("Seen") === true); if (ctx.tickIndex % 20 === 0) ctx.btFinish("success"); }`, []),
        entryPoints: [{ name: "onBtTick", event: "onBtTick", isAsync: false }] },
    ],
    actors: Array.from({ length: many(40) }, (_, index) => createActor(`enemy-${index}`, `Enemy ${index}`, {
      classId: "Brain", transform: at([...grid(index, 8, 3 * M), 0] as unknown as Vec),
      components: [createMeshComponent(`enemy-${index}-mesh`, "capsule", "none"), part(`enemy-${index}-tree`, "BehaviourTreeComponent", { treeGuid: "enemy-tree" })],
    })),
    runtime: {
      behaviourTrees: { "enemy-tree": { name: "Enemy", rootId: "root", blackboardGuid: "enemy-board", nodes: [
        { id: "root", kind: "sequence", classId: "bt.composite.sequence", children: ["look", "wait"], decorators: [], services: [], properties: {} },
        { id: "look", kind: "task", classId: "BTTask_Look", children: [], decorators: [], services: [], properties: {} },
        { id: "wait", kind: "task", classId: "bt.task.wait", children: [], decorators: [], services: [], properties: { durationMs: 300 } },
      ] } },
      blackboards: { "enemy-board": { name: "Enemy", keys: [{ name: "seen", type: { kind: "bool" }, defaultValue: false }] } },
    },
  }),
  /** 60 animated characters whose graph walks between idle, walk, run and jump by a speed their script writes each tick. */
  animated: () => {
    const doc = createDefaultAnimGraph();
    doc.variables = [{ id: "speed", name: "speed", typeId: "float", defaultValue: 0 }];
    setStateClip(doc, "idle", { assetGuid: "clip-idle", clipName: "Idle", durationMs: 2000 });
    for (const [id, durationMs] of [["walk", 1000], ["run", 700], ["jump", 900]] as const) addClipState(doc, id, id, { assetGuid: `clip-${id}`, clipName: id, durationMs });
    const rules: Array<[from: string, to: string, rule: string]> = [["idle", "walk", "speed > 0.1"], ["walk", "idle", "speed <= 0.1"], ["walk", "run", "speed > 3"], ["run", "walk", "speed <= 3"], ["run", "jump", "speed > 5.9"], ["jump", "run", "speed < 5"]];
    for (const [from, to] of rules) addTransition(doc, `${from}-${to}`, from, to, 0.2);
    return {
      scripts: [
        script("Runner", `export function onTick(ctx) {
          const turn = Number(ctx.self.guid.split("-")[1]);
          ctx.setAnimGraphVariable(ctx.self.components.find((entry) => entry.classId === "AnimationGraphComponent"), "speed", 3 + 3 * Math.sin((ctx.tickIndex + turn * 11) / 45));
        }`, ["onTick"]),
        ...rules.map(([from, to, rule]) => ({ ...script(animRuleScriptClassId("loco", `${from}-${to}`), `export function evaluate(ctx) { const speed = ctx.getVariable("speed"); return { enter: ${rule}, exit: true }; }`, [], { parentClassId: "Object" }),
          entryPoints: [{ name: "evaluate", event: "evaluate", isAsync: false }] }) as CompiledScript),
      ],
      actors: Array.from({ length: many(60) }, (_, index) => createActor(`runner-${index}`, `Runner ${index}`, {
        classId: "Runner", transform: at([...grid(index, 8, 3 * M), 0] as unknown as Vec),
        components: [createMeshComponent(`runner-${index}-mesh`, "model-1", "none"), part(`runner-${index}-anim`, "AnimationGraphComponent", { graphGuid: "loco" })],
      })),
      runtime: { animGraphs: { loco: doc } },
    };
  },
  /** 60 agents walking to the hero, who never stands still, on a 100 m square of ground. */
  chasers: () => ({
    scripts: [SPIN, script("Chaser", `export function onTick(ctx) {
      if (ctx.tickIndex % 10 === 0) ctx.moveTo(ctx.self, ctx.scene?.findActor?.("hero")?.transform.position ?? { x: 0, y: 0, z: 0 });
    }`, ["onTick"])],
    actors: [createActor("hero", "Hero", { classId: "Spinner", transform: at([0, 0, 0]) }), ...Array.from({ length: many(60) }, (_, index) => {
      const [x, z] = grid(index, 8, 5 * M);
      return createActor(`chaser-${index}`, `Chaser ${index}`, { classId: "Chaser", transform: at([x + M, 0, z + M]),
        components: [createMeshComponent(`chaser-${index}-mesh`, "capsule", "none"), part(`chaser-${index}-nav`, "NavAgentComponent", { radius: 0.4 * M, height: 2 * M, maxSpeed: 3.5 * M })] });
    })],
    ready: async (runtime) => {
      const half = 50 * M * Math.max(1, Math.sqrt(SCALE));
      await initNavigation();
      await runtime.loadNavMesh(await generateNavMesh({ positions: [-half, 0, -half, half, 0, -half, half, 0, half, -half, 0, half], indices: [0, 3, 2, 0, 2, 1] }));
    },
  }),
  /** One dispatcher with 200 listeners called every tick, and 40 actors that each ask for all 200 of a class. */
  events: () => ({
    scripts: [
      script("Listener", `export function heard(ctx) { ctx.setVariable("Heard", ctx.tickIndex); }`, [], { entryPoints: [{ name: "heard", event: "Heard", isAsync: false }] as never }),
      script("Caller", `export function onTick(ctx) {
        let total = 0;
        for (const actor of ctx.getAllActorsOfClass("Listener")) { ctx.invokeCustomEvent(actor, "Heard", {}); total++; }
        ctx.setVariable("Total", total);
      }`, ["onTick"]),
      script("Seeker", `export function onTick(ctx) {
        const { x, y } = ctx.self.transform.position;
        let best = Infinity;
        for (const actor of ctx.getAllActorsOfClass("Listener")) {
          const place = actor.transform.position;
          best = Math.min(best, (place.x - x) ** 2 + (place.y - y) ** 2);
        }
        ctx.setVariable("Nearest", best);
      }`, ["onTick"]),
    ],
    actors: [createActor("caller", "Caller", { classId: "Caller" }),
      ...Array.from({ length: many(200) }, (_, index) => createActor(`listener-${index}`, `Listener ${index}`, { classId: "Listener", transform: at([...grid(index, 20, M), 0] as unknown as Vec) })),
      ...Array.from({ length: 40 }, (_, index) => createActor(`seeker-${index}`, `Seeker ${index}`, { classId: "Seeker", transform: at([...grid(index, 8, 2 * M), 0] as unknown as Vec) }))],
  }),
  /** 1000 actors that each run a compiled Event Graph: a phase kept in a variable, a sine, a branch, an offset. */
  graphs: () => ({ scripts: [compileClassScript({ registry: NODES, classId: "Graphed", graph: DRIFT, variables: FLOAT_PHASE })],
    actors: Array.from({ length: many(1000) }, (_, index) => createActor(`graphed-${index}`, `Graphed ${index}`, {
      classId: "Graphed", transform: at([...grid(index, 32, 3 * M), 0] as unknown as Vec), components: [createMeshComponent(`graphed-${index}-mesh`, "box", "none")],
    })) }),
  /** 1000 actors of a Code class that does the same in `tick`. */
  code: () => ({ scripts: [{
    assetGuid: "Coded.class", classId: "Coded", parentClassId: "Actor", anchors: [], variables: FLOAT_PHASE,
    code: { fields: [{ field: "phase", variable: "Phase" }], methods: [] },
    source: `export function __define(Parent) { return class Coded extends Parent {
      phase = 0;
      tick(dt) {
        this.phase += dt;
        const lift = Math.sin(this.phase);
        if (lift > 0) this.ctx.addActorWorldOffset(this.self, { x: 0, y: lift, z: 0 });
      }
    }; }
    export function onTick(ctx) { return ctx.codeTick(ctx); }`,
    entryPoints: [{ name: "__define", isAsync: false }, { name: "onTick", event: "onTick", isAsync: false, title: "Tick" }],
  }], actors: Array.from({ length: many(1000) }, (_, index) => createActor(`coded-${index}`, `Coded ${index}`, {
    classId: "Coded", transform: at([...grid(index, 32, 3 * M), 0] as unknown as Vec), components: [createMeshComponent(`coded-${index}-mesh`, "box", "none")],
  })) }),
  /** 1000 actors that each wait on a Delay of their own length, over and over: 20 to 60 frames. */
  delays: () => ({ scripts: [script("Waiter", `export async function onBeginPlay(ctx) {
      const seconds = (20 + Number(ctx.self.guid.split("-")[1]) % 41) / 60;
      for (;;) { await ctx.delay(seconds); ctx.setVariable("Turns", (ctx.getVariable("Turns") ?? 0) + 1); }
    }`, [], { entryPoints: [{ name: "onBeginPlay", event: "onBeginPlay", isAsync: true }] })],
    actors: Array.from({ length: many(1000) }, (_, index) => createActor(`waiter-${index}`, `Waiter ${index}`, { classId: "Waiter" })) }),
  /** One Global Event a tick that 500 actors receive. */
  globals: () => ({ scripts: [
    script("Receiver", `export function ${globalEventEntryName("bench-ping")}(ctx) { ctx.setVariable("Points", ctx.commandArgs.Points); }`, [],
      { entryPoints: [{ name: globalEventEntryName("bench-ping"), event: globalEventEntryName("bench-ping"), isAsync: false }] }),
    script("Announcer", `export function onTick(ctx) { ctx.callGlobalEvent("bench-ping", { Points: ctx.tickIndex }); }`, ["onTick"]),
  ], actors: [createActor("announcer", "Announcer", { classId: "Announcer" }),
    ...Array.from({ length: many(500) }, (_, index) => createActor(`receiver-${index}`, `Receiver ${index}`, { classId: "Receiver" }))] }),
  /** An explosion: 200 pieces with a dynamic body spawn in one tick of 60 and go in one tick 30 later: see `max` and `p95`. */
  bursts: () => ({ scripts: [
    script("Piece", "export function onBeginPlay(ctx) { ctx.setVariable('Born', ctx.tickIndex); }", ["onBeginPlay"], { components: [createMeshComponent("piece-mesh", "box", "none"),
      part("piece-body", "RigidBodyComponent", { motionType: "dynamic", mass: 1 }), part("piece-collider", "ColliderComponent", { shape: box(0.2 * M) })] as unknown as CompiledScript["components"] }),
    script("Bomb", `export function onTick(ctx) {
      if (ctx.tickIndex % 60 === 0) for (let piece = 0; piece < ${many(200)}; piece++) ctx.spawnActor("Piece", { position: { x: (piece % 20) * 60, y: 200 + Math.floor(piece / 400) * 60, z: (Math.floor(piece / 20) % 20) * 60 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } });
      if (ctx.tickIndex % 60 === 30) for (const piece of ctx.getAllActorsOfClass("Piece")) ctx.destroyActor(piece);
    }`, ["onTick"]),
  ], actors: [floor3d(), createActor("bomb", "Bomb", { classId: "Bomb" })] }),
  /** A level of 1500 props where a streamed Scene of 100 more and 20 scripted actors loads in one tick of 60 and unloads 30 later: see `max`. */
  streamed: () => ({
    scripts: [SPIN],
    actors: [floor3d(), ...props(many(1500)), createActor("door", "Door", { classId: "SceneStreamingActor", components: [part("door-stream", "SceneStreamingComponent", { sceneGuid: "room", sceneName: "Room" })] })],
    runtime: { sceneLibrary: { room: { ...createDefaultScene(), name: "Room", actors: [...props(many(100)), ...Array.from({ length: many(20) }, (_, index) => createActor(`guest-${index}`, `Guest ${index}`, {
      classId: "Spinner", transform: at([...grid(index, 7, 3 * M), 0] as unknown as Vec), components: [createMeshComponent(`guest-${index}-mesh`, "box", "none")] }))] } } },
    before: (runtime, tick) => {
      const door = () => runtime.getWorld().findActor("door")!;
      if (tick % 60 === 0) return runtime.loadSceneStream(door());
      if (tick % 60 === 30) return runtime.unloadSceneStream(door());
    },
  }),
  /** One moving actor with 300 children: a ship and its crew. */
  carrier: () => ({ scripts: [SPIN], actors: [createActor("ship", "Ship", { classId: "Spinner", components: [createMeshComponent("ship-mesh", "box", "none")] }),
    ...Array.from({ length: many(300) }, (_, index) => createActor(`crew-${index}`, `Crew ${index}`, { parentId: "ship", transform: at([...grid(index, 17, M), 0] as unknown as Vec), components: [createMeshComponent(`crew-${index}-mesh`, "box", "none")] }))] }),
  /** 200 moving kinematic bodies inside one trigger that hears each of them. */
  zone: () => ({ scripts: [SPIN, script("Watcher", "export function onBeginOverlap(ctx) { ctx.setVariable('Seen', 1); }", ["onBeginOverlap"])], actors: [
    createActor("zone", "Zone", { classId: "Watcher", components: [part("zone-body", "RigidBodyComponent", { motionType: "static" }),
      part("zone-collider", "ColliderComponent", { shape: box(200 * M), isTrigger: true })] }),
    ...Array.from({ length: many(200) }, (_, index) => {
      const [x, z] = grid(index, 14, 2 * M);
      return createActor(`visitor-${index}`, `Visitor ${index}`, { classId: "Spinner", transform: at([x, M, z]), components: [
        part(`visitor-${index}-body`, "RigidBodyComponent", { motionType: "kinematic" }), part(`visitor-${index}-collider`, "ColliderComponent", { shape: box(0.4 * M) })] });
    })] }),
  /** 250 dynamic boxes that never rest, 2D (Rapier). */
  bodies2d: () => {
    const load = WORKLOADS.bodies!();
    // One line of the plane: the rows of the 3D square lie on each other, as many deep at every scale.
    const place = (index: number): Vec => [(index % many(16) - many(16) / 2) * 1.5 * M, 1 * M, 0];
    return { ...load, runtime: { physicsWorld: "2d" }, actors: load.actors.map((actor, index) => ({ ...actor, ...(index ? { transform: at(place(index - 1)) } : {}), components: actor.components.map((entry) => {
      const shape = (entry.properties as { shape?: { halfExtents: { x: number; y: number } } }).shape;
      return shape ? { ...entry, properties: { ...entry.properties, shape: { kind: "box2d", halfExtents: { x: shape.halfExtents.x, y: shape.halfExtents.y } } } } : entry;
    }) })) } as Workload;
  },
  /** A HUD in a finished game: 30 readouts written every tick in nested layout boxes of 150 elements, over 100 movers. */
  readouts: () => {
    const movers = WORKLOADS.movers!(), layer = readouts();
    return { ...movers, ...layer, actors: movers.actors.slice(0, 100) };
  },
  /** The readouts' columns under one root panel, where three numbers a tick change how wide they draw. */
  oneTree: () => {
    const layer = readouts(), root = createActor("root", "Root", { classId: "SceneLayerActor", components: [part("root-panel", "2DPanelComponent", { width: 1920, height: 1080 })] });
    layer.layer.actors = [root, ...layer.layer.actors.map((actor) => actor.parentId ? actor : { ...actor, parentId: "root" })];
    return { ...layer, actors: [], scripts: [SPIN, script("Readout", `export function onTick(ctx) {
      const turn = (ctx.tickIndex + Number(ctx.self.guid.split("-").at(-1)) * 3 + Number(ctx.self.guid.split("-").at(-2))) % 10;
      if (turn === 0) ctx.callComponentFunction(ctx.self.components[0], "setText", { text: String(10 ** (Math.floor(ctx.tickIndex / 10) % 6)) });
    }`, ["onTick"], { parentClassId: "SceneLayerActor" })] };
  },
  /** That one tree, still but for a line of a kill feed that joins it every third tick and leaves 40 later. */
  feed: () => {
    const load = WORKLOADS.oneTree!(), layer = load.layer!;
    layer.actors = layer.actors.map((actor) => actor.classId === "Readout" ? { ...actor, classId: "SceneLayerActor" } : actor.id === "root" ? { ...actor, classId: "Feed" } : actor);
    return { ...load, layer, scripts: [
      script("Line", `export function onTick(ctx) {
        const age = ctx.getVariable("Age") + 1;
        ctx.setVariable("Age", age);
        if (age > 40) ctx.destroyActor(ctx.self);
      }`, ["onTick"], { parentClassId: "SceneLayerActor", variables: [{ name: "Age", type: { kind: "int" }, defaultValue: 0 }] as unknown as CompiledScript["variables"],
        components: [part("line-text", "2DTextComponent", { text: "Ada won over Bo", fontSize: 24 })] as unknown as CompiledScript["components"] }),
      script("Feed", `export function onTick(ctx) {
        if (ctx.tickIndex % 3) return;
        for (let entry = 0; entry < ${many(1)}; entry++) {
          const line = ctx.spawnActor("Line", { position: { x: 700, y: 400, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } });
          ctx.attachActor(line, ctx.self);
        }
      }`, ["onTick"], { parentClassId: "SceneLayerActor" })] };
  },
  /** Damage numbers: a Scene Layer Actor with a text spawns every third tick and drifts for 40, over a HUD of 300. */
  numbers: () => {
    const layer = hud("Dealer");
    return { ...layer, actors: [], scripts: [...layer.scripts,
      script("Number", `export function onTick(ctx) {
        const age = ctx.getVariable("Age") + 1;
        ctx.setVariable("Age", age);
        if (age > 40) { ctx.destroyActor(ctx.self); return; }
        ctx.addActorWorldOffset(ctx.self, { x: 0, y: 2, z: 0 });
      }`, ["onTick"], { parentClassId: "SceneLayerActor", variables: [{ name: "Age", type: { kind: "int" }, defaultValue: 0 }] as unknown as CompiledScript["variables"],
        components: [part("number-text", "2DTextComponent", { text: "42", fontSize: 32 })] as unknown as CompiledScript["components"] }),
      script("Dealer", `export function onTick(ctx) {
        if (ctx.tickIndex % 3) return;
        for (let hit = 0; hit < ${many(1)}; hit++) ctx.spawnActor("Number", { position: { x: 100, y: 100, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } });
      }`, ["onTick"], { parentClassId: "SceneLayerActor" })] };
  },
  /** A HUD of 300 elements, 100 of them buttons, where nothing changes but one counter, over a world of 300 movers. */
  hud: () => ({ ...WORKLOADS.movers!(), ...hud() }),
  /** That HUD while a menu of 155 elements in nested boxes opens every 20 ticks and closes 10 later: see `max` and `p95`. */
  menus: () => {
    let menu: { guid: string } | null = null;
    return { ...hud(), actors: [], layers: { menu: readouts().layer }, scripts: [...hud().scripts, ...readouts().scripts],
      before: (runtime, tick) => {
        if (tick % 20 === 0) menu = runtime.createSceneLayer("menu", 1);
        else if (tick % 20 === 10 && menu) runtime.removeSceneLayer(menu.guid);
      } };
  },
  /** A Scene Layer of 100 falling bodies, 40 of them on layout panels, over a HUD of 300. */
  layerBodies: () => {
    const layer = hud();
    layer.layer.settings = { ...layer.layer.settings, physicsEnabled: true, gravity: [0, -980, 0] };
    layer.layer.actors.push(...Array.from({ length: many(100) }, (_, index) => createActor(`fall-${index}`, `Fall ${index}`, { classId: index % 5 === 0 ? "Pusher" : "SceneLayerActor",
      transform: at([(index % 20) * 50 - 500, 200 + Math.floor(index / 20) * 50, 0]), components: [
        ...(index % 5 < 2 ? [part(`fall-${index}-text`, "2DTextComponent", { text: "Falling", fontSize: 20 })] : []),
        part(`fall-${index}-body`, "RigidBodyComponent", { motionType: "dynamic", mass: 1 }), part(`fall-${index}-collider`, "ColliderComponent", { shape: { kind: "box2d", halfExtents: { x: 20, y: 20 } } })] })),
      createActor("ground", "Ground", { classId: "SceneLayerActor", transform: at([0, -400, 0]), components: [part("ground-body", "RigidBodyComponent", { motionType: "static" }), part("ground-collider", "ColliderComponent", { shape: { kind: "box2d", halfExtents: { x: 2000, y: 20 } } })] }));
    return { ...layer, actors: [], scripts: [...layer.scripts, script("Pusher", `export function onTick(ctx) { ctx.addImpulse(ctx.self, { x: 0, y: 30, z: 0 }, 1); }`, ["onTick"], { parentClassId: "SceneLayerActor" })] };
  },
  /** That HUD over the churn: every tick spawns and ends actors of the world only. */
  hudChurn: () => {
    const churn = WORKLOADS.churn!(), layer = hud();
    return { ...churn, ...layer, scripts: [...churn.scripts!, ...layer.scripts] };
  },
};

const NODES = createDefaultNodeRegistry();
const FLOAT_PHASE = [{ name: "Phase", type: "float", defaultValue: 0 }] as unknown as CompiledScript["variables"];
const PHASE = { variableName: "Phase", typeId: "float", implicitSelf: true };
/** Event Tick: Phase = Phase + Delta Seconds; when Sin(Phase) > 0, Add Actor World Offset (0, Sin(Phase), 0). */
const DRIFT: LogicGraph = {
  id: "event-graph", kind: "event",
  nodes: [graphNode(NODES, "tick", "flow.event.tick"), graphNode(NODES, "get", "variables.get", PHASE), graphNode(NODES, "sum", "math.add"),
    graphNode(NODES, "set", "variables.set", PHASE), graphNode(NODES, "read", "variables.get", PHASE), graphNode(NODES, "sine", "math.sin"),
    graphNode(NODES, "up", "math.greater", { "default:b": 0 }), graphNode(NODES, "branch", "flow.branch"),
    graphNode(NODES, "offset", "vector.make3"), graphNode(NODES, "move", "transform.addWorldOffset")],
  edges: [wire("tick", "execOut", "set", "execIn"), wire("get", "value", "sum", "a"), wire("tick", "deltaSeconds", "sum", "b"), wire("sum", "out", "set", "value"),
    wire("set", "execOut", "branch", "execIn"), wire("read", "value", "sine", "in"), wire("sine", "out", "up", "a"), wire("up", "out", "branch", "condition"),
    wire("branch", "true", "move", "execIn"), wire("sine", "out", "offset", "y"), wire("offset", "out", "move", "offset")],
};

const WALKER = script("Walker", `export function onTick(ctx) {
  const motor = ctx.self.components.find((entry) => entry.classId === "MovementComponent");
  const angle = Math.floor(ctx.tickIndex / 60) * Math.PI / 2;
  ctx.callComponentFunction(motor, "setMovementInput", { direction: { x: Math.cos(angle), y: 0, z: Math.sin(angle) } });
}`, ["onTick"]);

/** Nested boxes: five columns of ten rows, each row a label and a readout; the readouts of three columns change every tick. */
function readouts() {
  const layer = createDefaultSceneLayer();
  layer.actors = Array.from({ length: many(5) }, (_, column) => [
    createActor(`column-${column}`, `Column ${column}`, { classId: "SceneLayerActor", transform: at([column * 300, 0, 0]),
      components: [part(`column-${column}-box`, "2DVerticalBoxComponent", { width: 280, height: 900 })] }),
    ...Array.from({ length: 10 }, (_, row) => [
      createActor(`row-${column}-${row}`, `Row ${column} ${row}`, { classId: "SceneLayerActor", parentId: `column-${column}`,
        components: [part(`row-${column}-${row}-box`, "2DHorizontalBoxComponent", { width: 280, height: 80 })] }),
      createActor(`label-${column}-${row}`, `Label ${column} ${row}`, { classId: "SceneLayerActor", parentId: `row-${column}-${row}`,
        components: [part(`label-${column}-${row}-text`, "2DTextComponent", { text: `Label ${row}`, fontSize: 24 })] }),
      createActor(`value-${column}-${row}`, `Value ${column} ${row}`, { classId: column % 5 < 3 ? "Readout" : "SceneLayerActor", parentId: `row-${column}-${row}`,
        components: [part(`value-${column}-${row}-text`, "2DTextComponent", { text: "0", fontSize: 24 })] }),
    ]).flat(),
  ]).flat();
  return {
    layer,
    scripts: [SPIN, script("Readout", `export function onTick(ctx) {
      ctx.callComponentFunction(ctx.self.components[0], "setText", { text: String(ctx.tickIndex) });
    }`, ["onTick"], { parentClassId: "SceneLayerActor" })],
    begin: (runtime: RuntimeDriver) => { runtime.createSceneLayer("hud"); },
  };
}

function hud(second = "SceneLayerActor") {
  const layer = createDefaultSceneLayer();
  layer.actors = Array.from({ length: many(300) }, (_, index) => createActor(`hud-${index}`, `Hud ${index}`, {
    classId: index === 0 ? "Counter" : index === 1 ? second : "SceneLayerActor",
    parentId: index >= many(10) ? `hud-${index % many(10)}` : undefined,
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
  // The whole checks of every publish and layout are the test project's; they would dominate the frames measured here.
  beforeAll(() => { verifySnapshotPublishes(false); verifyLayoutUpdates(false); });
  afterAll(() => { verifySnapshotPublishes(true); verifyLayoutUpdates(true); });
  const report: Record<string, unknown> = {};

  for (const [name, build] of Object.entries(WORKLOADS)) {
    if (LOADS && !LOADS.includes(name)) continue;
    it(name, async () => {
      const load = build();
      let measuring = false, windows = 0, publishMs = 0;
      const phaseSums = new Float64Array(TICK_TIMING_PHASES.length);
      const commands = new Map<string, number>();
      const errors: string[] = [];
      const pauses: number[] = [];
      const collections = new PerformanceObserver((list) => { if (measuring) for (const entry of list.getEntries()) pauses.push(entry.duration); });
      collections.observe({ entryTypes: ["gc"] });
      const runtime = createInProcessRuntime({
        seed: 1,
        playSceneGuid: "bench-scene",
        playScene: { ...createDefaultScene(), settings: createDefaultSceneSettings(load.runtime?.physicsWorld ?? "3d"), actors: load.actors },
        ...(load.layer ? { sceneLayerLibrary: { hud: load.layer, ...load.layers } } : {}),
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
        const startProfile = async () => {
          if (!PROFILE) return;
          await session.post("Profiler.enable");
          await session.post("Profiler.setSamplingInterval", { interval: 100 });
          await session.post("Profiler.start");
        };
        const stopProfile = async (suffix: string) => {
          if (!PROFILE) return;
          const { profile } = await session.post("Profiler.stop") as { profile: Profiler.Profile };
          writeFileSync(`${OUT}.${name}${suffix}.cpuprofile`, JSON.stringify(profile));
        };
        await runtime.loadScripts(load.scripts ?? []);
        await startProfile();
        const booted = performance.now();
        await runtime.realizePlayWorld();
        await runtime.loadPhysics();
        await load.ready?.(runtime);
        runtime.start();
        load.begin?.(runtime);
        await load.before?.(runtime, 0);
        runtime.tick();
        const startMs = performance.now() - booted;
        await stopProfile(".start");
        for (let tick = 1; tick < WARMUP; tick++) {
          await load.before?.(runtime, tick);
          runtime.tick();
          await Promise.resolve();
        }
        const actors = runtime.getWorld().getActors().length;
        measuring = true;
        await startProfile();
        if (HEAP_PROFILE) await session.post("HeapProfiler.startSampling", { samplingInterval: 4096, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
        const times: number[] = [];
        // Bytes the heap grew in the ticks no collection ran in: what one tick leaves to collect.
        const grown: number[] = [];
        for (let tick = 0; tick < TICKS; tick++) {
          const heap = process.memoryUsage().heapUsed;
          const started = performance.now();
          const loading = load.before?.(runtime, tick);
          if (loading) await loading;
          runtime.tick();
          times.push(performance.now() - started);
          const growth = process.memoryUsage().heapUsed - heap;
          if (growth >= 0) grown.push(growth);
          await Promise.resolve();
        }
        await stopProfile("");
        if (HEAP_PROFILE) writeFileSync(`${OUT}.${name}.heapprofile`, JSON.stringify((await session.post("HeapProfiler.stopSampling")).profile));
        expect(errors).toEqual([]);
        await new Promise((resolve) => setTimeout(resolve, 0));
        grown.sort((a, b) => a - b);
        const sorted = [...times].sort((a, b) => a - b);
        const share = (value: number) => round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * value))]!);
        report[name] = {
          actors,
          startMs: round(startMs),
          tickMs: { median: share(0.5), p95: share(0.95), p99: share(0.99), max: share(1), mean: round(times.reduce((sum, ms) => sum + ms, 0) / TICKS) },
          phaseMs: Object.fromEntries(TICK_TIMING_PHASES.map((phase, index) => [phase, round(phaseSums[index]! / Math.max(1, windows))])),
          publishMs: round(publishMs / Math.max(1, windows)),
          allocatedKb: { median: round((grown[Math.floor(grown.length / 2)] ?? 0) / 1024) },
          collections: { count: pauses.length, totalMs: round(pauses.reduce((sum, ms) => sum + ms, 0)), maxMs: round(Math.max(0, ...pauses)) },
          commandsPerTick: Object.fromEntries([...commands].sort((a, b) => b[1] - a[1]).map(([type, total]) => [type, round(total / TICKS)])),
        };
        console.log(`[tick-bench] ${name} ${JSON.stringify(report[name])}`);
        if (OUT) writeFileSync(OUT, JSON.stringify({ ticks: TICKS, warmup: WARMUP, workloads: report }, null, 2));
      } finally {
        session.disconnect();
        collections.disconnect();
        runtime.stop();
      }
    }, 600_000);
  }
});
