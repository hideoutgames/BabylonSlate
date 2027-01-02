import { describe, it } from "vitest";
import { writeFileSync } from "node:fs";
import { createActor, createDefaultScene, createMeshComponent, createSceneStreamingActor, type SerializedComponent } from "@haptic/core";
import type { Actor } from "@haptic/object-model";
import { createInProcessRuntime } from "./driver";
import type { SceneStreamStates } from "./scene-stream-state";
import type { SceneStreams } from "./scene-streams";
import type { CompiledScript } from "./script-host";

/*
 * Opt-in: what Persistent State adds to the unload and the load of a streamed Scene of 1,000 actors.
 *
 *   HAPTIC_STREAM_BENCH=1 pnpm test packages/runtime/src/scene-stream-state.bench.test.ts
 *
 * Env: HAPTIC_STREAM_BENCH_ACTORS (default 1000), HAPTIC_STREAM_BENCH_ROUNDS (default 5, the middle one counts),
 *      HAPTIC_STREAM_BENCH_OUT (absolute path of a JSON report, which is also printed).
 *
 * It reports and never asserts a time: compare runs of one machine only.
 */
const ENABLED = process.env.HAPTIC_STREAM_BENCH === "1";
const count = (name: string, fallback: number) => Math.max(1, Number(process.env[name]) || fallback);
const ACTORS = count("HAPTIC_STREAM_BENCH_ACTORS", 1000), ROUNDS = count("HAPTIC_STREAM_BENCH_ROUNDS", 5);

const CRATE = { classId: "Crate", parentClassId: "Actor", assetGuid: "Crate.class", anchors: [], source: "export function begin(ctx) {}", entryPoints: [{ name: "begin", event: "onBeginPlay", isAsync: false }],
  variables: [{ id: "a", name: "a", type: "int", defaultValue: 1 }, { id: "b", name: "b", type: "string", defaultValue: "x" }, { id: "c", name: "c", type: "int", container: "array", defaultValue: [1, 2, 3] }] } as unknown as CompiledScript;
const part = (id: string, classId: string, properties: Record<string, unknown>) => ({ id, classId, properties, parentId: null }) as unknown as SerializedComponent;

interface Spent { total: number; longest: number }
/** Adds up the time that `name` of `owner` takes, and the longest single call. */
function timed<T extends object>(owner: T, name: keyof T & string): Spent {
  const spent: Spent = { total: 0, longest: 0 }, run = owner[name] as (...args: unknown[]) => unknown;
  const measure = <R>(work: () => R): R => {
    const start = performance.now();
    try { return work(); } finally { const ms = performance.now() - start; spent.total += ms; spent.longest = Math.max(spent.longest, ms); }
  };
  (owner as Record<string, unknown>)[name] = (...args: unknown[]) => {
    const made = measure(() => run.apply(owner, args)) as Generator | undefined;
    if (!made || typeof made.next !== "function" || typeof made.throw !== "function") return made;
    return (function* () { for (;;) { const step = measure(() => made.next()); if (step.done) return step.value as unknown; yield step.value as unknown; } })();
  };
  return spent;
}

/** One unload and one load of a Scene in which each `touch`th actor was moved and changed; none for 0. */
async function round(touch: number): Promise<Record<string, number>> {
  const door = createSceneStreamingActor("door", "room", "Room");
  Object.assign(door.components[0]!.properties, { persistentState: true });
  const room = { ...createDefaultScene(), actors: Array.from({ length: ACTORS }, (_, index) => createActor(`crate-${index}`, `Crate ${index}`, { classId: "Crate", components: [createMeshComponent(`mesh-${index}`, "box"),
    part(`body-${index}`, "RigidBodyComponent", { motionType: "static" }), part(`shape-${index}`, "ColliderComponent", { shape: { kind: "box", halfExtents: { x: 5, y: 5, z: 5 } } })] })) };
  const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playSceneGuid: "main", playScene: { ...createDefaultScene(), actors: [door] }, sceneLibrary: { room } }) as
    ReturnType<typeof createInProcessRuntime> & { streams: SceneStreams; streamStates: SceneStreamStates };
  try {
    await runtime.loadScripts([CRATE]);
    await runtime.realizePlayWorld();
    runtime.start();
    runtime.tick();
    const target = runtime.getWorld().findActor("door")!, states = runtime.streamStates;
    const took = async (work: () => Promise<unknown>) => { const start = performance.now(); await work(); return performance.now() - start; };
    const fresh = await took(() => runtime.loadSceneStream(target));
    runtime.tick();
    const crates: Actor[] = runtime.getWorld().getActors().filter((actor) => runtime.streams.isStreamActor(actor));
    if (touch) crates.forEach((crate, index) => {
      if (index % touch) return;
      crate.transform.position.x = 7;
      crate.setVariable("$a", 9);
      crate.components[0]!.setVariable("visible", false);
    });
    let writing: Spent | undefined, putting: Spent | undefined, back: Spent | undefined;
    const noteRun = states.note.bind(states), restoreRun = states.restore.bind(states), noting = { total: 0 };
    states.note = (live) => {
      const start = performance.now(), writer = noteRun(live);
      noting.total = performance.now() - start;
      writing = timed(writer, "step");
      return writer;
    };
    states.restore = (actor, scene) => {
      const restore = restoreRun(actor, scene);
      if (restore) { putting = timed(restore, "write"); back = timed(restore, "settle"); }
      return restore;
    };
    const unload = await took(() => runtime.unloadSceneStream(target)), kept = states.bytes;
    const again = await took(() => runtime.loadSceneStream(target));
    return { "load fresh": fresh, unload, "note at once": noting.total, "write in steps": writing!.total, "longest write step": writing!.longest, "load kept": again,
      "put in": putting!.total, "longest put in step": putting!.longest, "put back after Begin Play": back!.total, "kept bytes": kept };
  } finally { runtime.stop(); }
}

describe.skipIf(!ENABLED)("the cost of Persistent State", () => {
  it("reports it", async () => {
    await round(1);
    const report: Record<string, Record<string, number>> = {};
    for (const [name, touch] of [["nothing changed", 0], ["one in ten changed", 10], ["all changed", 1]] as const) {
      const rounds: Array<Record<string, number>> = [];
      for (let index = 0; index < ROUNDS; index++) rounds.push(await round(touch));
      report[name] = Object.fromEntries(Object.keys(rounds[0]!).map((key) => [key, Math.round(rounds.map((entry) => entry[key]!).sort((a, b) => a - b)[Math.floor(ROUNDS / 2)]! * 10) / 10]));
    }
    const text = JSON.stringify({ actors: ACTORS, rounds: ROUNDS, milliseconds: report }, null, 1);
    if (process.env.HAPTIC_STREAM_BENCH_OUT) writeFileSync(process.env.HAPTIC_STREAM_BENCH_OUT, text);
    process.stdout.write(`${text}\n`);
  }, 600_000);
});
