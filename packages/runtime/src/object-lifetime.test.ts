import { afterEach, describe, expect, it, vi } from "vitest";
import { createActor, createMeshComponent } from "@haptic/core";
import { ActorComponent, ClassRegistry, EngineObject, World } from "@haptic/object-model";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { compileClassScript, graphNode, startGraphScenario, wire, type GraphScenario } from "./testing/graph-scenario";
import type { CompiledScript, ScriptHost } from "./script-host";
import { GARBAGE_COLLECTION_SLICE_WORK, RuntimeObjectLifetime } from "./object-lifetime";
import type { ScriptRuntime } from "./script-runtime";

const registry = createDefaultNodeRegistry();
const variable = (name: string) => ({ variableName: name, typeId: "object", typeClassId: "Object", implicitSelf: true });

/**
 * Hold: Validated Get reads Seed into the frame, Seed is cleared, a Delay waits
 * one second, then After receives the value the frame kept.
 */
const keeper = compileClassScript({
  registry,
  classId: "Keeper",
  graph: {
    id: "event-graph",
    kind: "event",
    nodes: [
      graphNode(registry, "hold", "flow.event.custom", { name: "Hold" }),
      graphNode(registry, "seed", "variables.getValidated", variable("Seed")),
      graphNode(registry, "clear", "variables.set", variable("Seed")),
      graphNode(registry, "wait", "timers.delay", { "default:duration": 1 }),
      graphNode(registry, "after", "variables.set", variable("After")),
    ],
    edges: [
      wire("hold", "execOut", "seed", "execIn"),
      wire("seed", "isValid", "clear", "execIn"),
      wire("clear", "execOut", "wait", "execIn"),
      wire("wait", "execOut", "after", "execIn"),
      wire("seed", "value", "after", "value"),
    ],
  },
});

let scenario: GraphScenario | null = null;
afterEach(() => scenario?.stop());

async function start() {
  scenario = await startGraphScenario({
    scripts: [keeper],
    actors: [createActor("keeper-1", "Keeper", { classId: "Keeper" }), createActor("keeper-2", "Spare", { classId: "Keeper" })],
    dt: 0.25,
    // One 0.25 s frame: a pass every frame.
    runtime: { garbageCollectionIntervalSeconds: 0.25 },
  });
  const lifetime = (scenario.runtime as unknown as { objectLifetime: RuntimeObjectLifetime }).objectLifetime;
  const keeperActor = scenario.runtime.getWorld().findActor("keeper-1")!;
  return { scenario, lifetime, keeperActor };
}

describe("object lifetime in Play", () => {
  it("keeps an object that only a waiting Delay frame holds, then collects it once nothing does", async () => {
    const { scenario, lifetime, keeperActor } = await start();
    const held = new EngineObject({ classId: "Object", guid: "held" });
    lifetime.collector.register(held);
    keeperActor.setVariable("$Seed", held);
    scenario.runtime.invokeScriptEvent("Keeper", "Hold", keeperActor);
    await scenario.tick();
    expect(keeperActor.getVariable("$Seed")).toBeNull();

    // Two passes run while the Delay waits; only its frame holds the object.
    await scenario.tick(2);
    expect(held.destroyed).toBe(false);

    await scenario.tick(2);
    expect(keeperActor.getVariable("$After")).toBe(held);
    expect(held.destroyed).toBe(false);

    keeperActor.setVariable("$After", null);
    await scenario.tick();
    expect(held.destroyed).toBe(true);
    expect(lifetime.lastPass).toMatchObject({ collected: 1, collectable: 0 });
  });

  it("keeps an event's inputs, and what a For Each has yet to visit, while the event waits", async () => {
    const objects = { variableName: "Things", typeId: "object", typeClassId: "Object", container: "array", implicitSelf: true };
    const thing = [{ name: "Thing", typeId: "object", typeClassId: "Object", direction: "out" }];
    const waiter = compileClassScript({
      registry,
      classId: "Keeper",
      graph: {
        id: "event-graph",
        kind: "event",
        nodes: [
          graphNode(registry, "use", "flow.event.custom", { name: "Use", pins: thing }),
          graphNode(registry, "wait", "timers.delay", { "default:duration": 1 }),
          graphNode(registry, "after", "variables.set", variable("After")),
          graphNode(registry, "walk", "flow.event.custom", { name: "Walk" }),
          graphNode(registry, "each", "flow.forEach"),
          graphNode(registry, "things", "variables.get", objects),
          graphNode(registry, "pass", "timers.delay", { "default:duration": 0.5 }),
        ],
        edges: [
          wire("use", "execOut", "wait", "execIn"), wire("wait", "execOut", "after", "execIn"), wire("use", "Thing", "after", "value"),
          wire("walk", "execOut", "each", "execIn"), wire("things", "value", "each", "array"), wire("each", "loopBody", "pass", "execIn"),
        ],
      },
    });
    scenario = await startGraphScenario({
      scripts: [waiter], actors: [createActor("keeper-1", "Keeper", { classId: "Keeper" })], dt: 0.25,
      runtime: { garbageCollectionIntervalSeconds: 0.25 },
    });
    const { collector } = (scenario.runtime as unknown as { objectLifetime: RuntimeObjectLifetime }).objectLifetime;
    const keeperActor = scenario.runtime.getWorld().findActor("keeper-1")!;
    const [passed, ...things] = ["passed", "first", "second", "third"].map((guid) => {
      const object = new EngineObject({ classId: "Object", guid });
      collector.register(object);
      return object;
    });
    scenario.runtime.invokeScriptEvent("Keeper", "Use", keeperActor, { Thing: passed });
    keeperActor.setVariable("$Things", things);
    scenario.runtime.invokeScriptEvent("Keeper", "Walk", keeperActor);
    keeperActor.setVariable("$Things", []);

    // Passes run every 0.25 s; the first item's wait ends after 0.5 s and the event's after 1 s.
    await scenario.tick(2);
    expect([passed, ...things].map((object) => object!.destroyed)).toEqual([false, false, false, false]);
    await scenario.tick(3);
    expect(keeperActor.getVariable("$After")).toBe(passed);
    expect(passed!.destroyed).toBe(false);
    await scenario.tick(3);
    expect(things.map((object) => object.destroyed)).toEqual([true, true, true]);
  });

  it("sets a stored reference to a destroyed actor to None at the next pass", async () => {
    const { scenario, keeperActor } = await start();
    const doomed = scenario.runtime.getWorld().findActor("keeper-2")!;
    keeperActor.setVariable("$Seed", doomed);
    scenario.runtime.getWorld().destroyActorInstance(doomed);
    await scenario.tick();
    expect(keeperActor.getVariable("$Seed")).toBeNull();
  });
});

describe("objects Code classes without an object of their own hold", () => {
  /** A Code class as the editor compiles it: `kept` and `target` are its public fields, `hidden` a private one it does not list. */
  function holderScript(classId: string, parentClassId: string, extra: string[] = []): CompiledScript {
    const call = (name: string, method: string) =>
      `export function ${name}(ctx) { return ctx.codeInvoke(ctx, "${method}", [], Object.freeze({ classId: "${classId}" })); }`;
    return {
      assetGuid: `${classId}-asset`, classId, parentClassId, anchors: [],
      code: { fields: [{ field: "kept", variable: "Kept" }, { field: "target", variable: "Target" }], methods: ["fill", "check", "empty"] },
      source: [
        `export function __define(Parent) { return class ${classId} extends Parent {
          kept = null; target = null; hidden = null;
          fill() {
            const make = (name) => { const item = this.ctx.createObject("Item"); item.setVariable("name", name); return item; };
            this.kept ??= [make("kept"), this.ctx.getAllActorsOfClass("Doomed")[0]];
            this.target ??= this.ctx.getAllActorsOfClass("Doomed")[0];
            this.hidden ??= make("hidden");
          }
          check() { this.ctx.log("log", "Held", this.kept.map((item) => item ? item.getVariable("name") : "None").join() + "," + this.target); }
          empty() { this.kept = null; }
        } }`,
        call("Fill", "fill"), call("Check", "check"), call("Empty", "empty"), ...extra,
      ].join("\n"),
      entryPoints: [{ name: "__define", isAsync: false }, ...["Fill", "Check", "Empty"].map((name) => ({ name, event: name, isAsync: false }))],
    };
  }
  const plain = (classId: string, parentClassId: string): CompiledScript =>
    ({ assetGuid: `${classId}-asset`, classId, parentClassId, anchors: [], source: "", entryPoints: [] });

  async function startHolders() {
    const scripts = [holderScript("Cache", "FunctionLibrary"), holderScript("ChaseTask", "BehaviourTreeTask"), plain("Item", "Object"), plain("Doomed", "Actor")];
    scenario = await startGraphScenario({
      scripts, dt: 0.25, runtime: { garbageCollectionIntervalSeconds: 0.25 },
      actors: [createActor("guard", "Guard"), createActor("doomed", "Doomed", { classId: "Doomed" })],
    });
    const { runtime } = scenario;
    const lifetime = (runtime as unknown as { objectLifetime: RuntimeObjectLifetime }).objectLifetime;
    const guard = runtime.getWorld().findActor("guard")!;
    return {
      scenario, scripts, lifetime, guard,
      // A Function Library runs with no object, a Behaviour Tree node on the actor its tree runs for.
      library: (event: string) => runtime.invokeScriptEvent("Cache", event, null),
      task: (event: string) => runtime.invokeScriptEvent("ChaseTask", event, guard),
    };
  }

  it("keeps what a Function Library's and a Behaviour Tree node's public field hold, and clears destroyed objects there", async () => {
    const { scenario, lifetime, library, task } = await startHolders();
    library("Fill");
    task("Fill");
    expect(lifetime.collector.size).toBe(4);
    await scenario.tick(3);
    // Only the private fields' objects went.
    expect(lifetime.collector.size).toBe(2);
    scenario.runtime.getWorld().destroyActor("doomed");
    await scenario.tick(2);
    library("Check");
    task("Check");
    expect(scenario.logs("Held")).toEqual(["kept,None,null", "kept,None,null"]);

    library("Empty");
    await scenario.tick(2);
    expect(lifetime.collector.size).toBe(1);
    task("Empty");
    await scenario.tick(2);
    expect(lifetime.collector.size).toBe(0);
  });

  it("lets go of them when the actor is destroyed and when the scripts are replaced", async () => {
    const { scenario, scripts, lifetime, library, task } = await startHolders();
    library("Fill");
    task("Fill");
    await scenario.tick(2);
    expect(lifetime.collector.size).toBe(2);
    scenario.runtime.getWorld().destroyActor("guard");
    await scenario.tick(3);
    expect(lifetime.collector.size).toBe(1);

    // A reload makes new instances, with their fields at their starting values.
    await scenario.runtime.loadScripts(scripts.map((script) => ({ ...script, source: `${script.source}\n// edited` })));
    await scenario.tick(2);
    expect(lifetime.collector.size).toBe(0);

    // Stop holds nothing either.
    const { scriptHost } = scenario.runtime as unknown as { scriptHost: ScriptHost };
    const held = () => { const values: unknown[] = []; scriptHost.code.visitOwnFields((value) => values.push(value)); return values.length; };
    library("Fill");
    expect(held()).toBe(2);
    scenario.stop();
    expect(held()).toBe(0);
  });
});

describe("object lifetime controls", () => {
  /**
   * A Keeper session with one registered object nothing references, run for `frames` frames of `deltaSeconds` each
   * (`frame()`, as Play runs them); returns the tick index each pass ran at.
   */
  async function passTicks(intervalSeconds: number, deltaSeconds: number, frames: number): Promise<number[]> {
    const run = await startGraphScenario({
      scripts: [keeper],
      actors: [createActor("keeper-1", "Keeper", { classId: "Keeper" })],
      runtime: { garbageCollectionIntervalSeconds: intervalSeconds },
    });
    try {
      const lifetime = (run.runtime as unknown as { objectLifetime: RuntimeObjectLifetime }).objectLifetime;
      const seen: number[] = [];
      for (let index = 0; index < frames; index++) {
        // A fresh orphan each frame, so every due pass has work.
        lifetime.collector.register(new EngineObject({ classId: "Object", guid: `orphan-${index}` }));
        run.runtime.frame(deltaSeconds);
        await Promise.resolve();
        const tick = lifetime.lastPass?.tickIndex;
        if (tick !== undefined && seen.at(-1) !== tick) seen.push(tick);
      }
      return seen;
    } finally {
      run.stop();
    }
  }

  // A pass records the World's tick count after its frame: frame k (from 0) reports k + 1.
  it.each([
    // Frames at 144, 60 and 30 Hz over 3.5 s: a pass in the frame that ends on each whole second, so none in the
    // session's first frame.
    { hz: 144, frames: 504, expected: [144, 288, 432] },
    { hz: 60, frames: 210, expected: [60, 120, 180] },
    { hz: 30, frames: 105, expected: [30, 60, 90] },
    // 0.06 s frames: 0.96–1.02 s, 1.98–2.04 s and 2.94–3.00 s reach the multiples, frames 16, 33 and 49.
    { hz: 1 / 0.06, frames: 58, expected: [17, 34, 50] },
  ])("runs a pass every Garbage Collection Interval of real time at $hz Hz", async ({ hz, frames, expected }) => {
    const first = await passTicks(1, 1 / hz, frames);
    expect(first).toEqual(expected);
    expect(await passTicks(1, 1 / hz, frames)).toEqual(first);
  });

  it("keeps the interval in real time under time dilation", async () => {
    const run = await startGraphScenario({
      scripts: [keeper],
      actors: [createActor("keeper-1", "Keeper", { classId: "Keeper" })],
      runtime: { garbageCollectionIntervalSeconds: 0.5 },
    });
    try {
      const lifetime = (run.runtime as unknown as { objectLifetime: RuntimeObjectLifetime }).objectLifetime;
      run.runtime.setTimeDilation(0.25);
      const seen: number[] = [];
      for (let index = 0; index < 60; index++) {
        lifetime.collector.register(new EngineObject({ classId: "Object", guid: `slow-${index}` }));
        run.runtime.frame(1 / 60);
        const tick = lifetime.lastPass?.tickIndex;
        if (tick !== undefined && seen.at(-1) !== tick) seen.push(tick);
      }
      // A pass every 30 frames of 1/60 s (frames 29 and 59): slow motion does not stretch housekeeping.
      expect(seen).toEqual([30, 60]);
    } finally {
      run.stop();
    }
  });

  it("gc requests a pass at the end of the tick and gc stats reports it", async () => {
    const run = await startGraphScenario({
      scripts: [keeper],
      actors: [createActor("keeper-1", "Keeper", { classId: "Keeper" })],
      runtime: { garbageCollectionIntervalSeconds: 3600, includeDebugCommands: true },
    });
    try {
      await run.tick();
      const lifetime = (run.runtime as unknown as { objectLifetime: RuntimeObjectLifetime }).objectLifetime;
      const orphan = new EngineObject({ classId: "Object", guid: "orphan" });
      lifetime.collector.register(orphan);
      expect(run.runtime.executeConsoleCommand("gc stats").output).toMatch(/^1 collectable objects; /);
      expect(run.runtime.executeConsoleCommand("gc")).toEqual({ success: true, output: "gc requested for the end of this tick" });
      expect(orphan.destroyed).toBe(false);
      await run.tick();
      expect(orphan.destroyed).toBe(true);
      expect(run.runtime.executeConsoleCommand("gc stats").output).toMatch(
        /^0 collectable objects; last pass at tick \d+: \d+ reached, 1 collected, 0 references cleared, \d+\.\d\d ms$/);
    } finally {
      run.stop();
    }
  });
});

describe("object lifetime across script hot reload", () => {
  it("scans a variable that a reloaded class now declares as an object", () => {
    const classRegistry = new ClassRegistry();
    const holderClass = (type: string) => ({ id: "Holder", parentClassId: "Actor", kind: "actor" as const,
      variables: [{ name: "Slot", type }], implementedInterfaces: [] });
    classRegistry.register(holderClass("number"));
    const world = new World({ seed: 1, dt: 1 / 60, classRegistry });
    const holder = world.spawnActorNow(world.createActor({ classId: "Holder" }));
    const lifetime = new RuntimeObjectLifetime({ world: () => world, roots: () => [holder], intervalSeconds: () => 1, now: () => 0 });
    lifetime.request();
    lifetime.afterTick(0, 1 / 60);

    classRegistry.unregister("Holder");
    classRegistry.register(holderClass("object"));
    const held = new EngineObject({ classId: "Object" });
    lifetime.collector.register(held);
    holder.setVariable("$Slot", held);
    lifetime.request();
    lifetime.afterTick(1, 1 / 60);
    expect(held.destroyed).toBe(false);
  });
});

const COMPONENT_PROPERTIES: Array<[string, Record<string, unknown>]> = [
  ["MeshComponent", { meshKind: "box", assetGuid: null, materialGuid: null, collisionMode: "none", layer: 1, mask: 0xffffffff }],
  ["PointLightComponent", { color: [1, 0.9, 0.8], intensity: 2, range: 10, castShadows: false }],
  ["ColliderComponent", { shape: { kind: "box", size: [1, 1, 1] }, isTrigger: false, friction: 0.5 }],
  ["RigidBodyComponent", { motionType: "dynamic", mass: 1, lockRotation: [false, false, false] }],
];
/** No owner in `largeWorld` holds more values than this, so a slice can pass the budget by at most this much. */
const LARGEST_OWNER_WORK = 16;

/** `count` actors with two to four engine components each, listed as Play lists its roots. */
function largeWorld(count: number, intervalSeconds = 1, now: () => number = () => 0) {
  const world = new World({ seed: 1, dt: 1 / 60, classRegistry: new ClassRegistry() });
  for (let index = 0; index < count; index++) {
    const actor = world.spawnActorNow(world.createActor({ classId: "Actor", guid: `actor-${index}`, variables: { Health: 100, Tags: ["enemy"] } }));
    for (let slot = 0; slot < 2 + (index % 3); slot++) {
      const [classId, properties] = COMPONENT_PROPERTIES[(index + slot) % COMPONENT_PROPERTIES.length]!;
      actor.attachComponent(world.createComponent({ classId, guid: `actor-${index}:${slot}`, variables: structuredClone(properties) }));
    }
  }
  const roots = () => world.getActors().flatMap((actor) => [actor, ...actor.components]);
  const lifetime = new RuntimeObjectLifetime({ world: () => world, roots, intervalSeconds: () => intervalSeconds, now });
  return { world, roots, lifetime };
}

/**
 * Runs 1/60 s frames from tick 1, where none is due before `first`, then from `first` until the cycle started there
 * has finished; returns the work units of each frame from `first`.
 */
function runCycle(lifetime: RuntimeObjectLifetime, first: number): number[] {
  for (let tick = 1; tick < first; tick++) lifetime.afterTick(tick, 1 / 60);
  expect(lifetime.collector.collecting).toBe(false);
  const work: number[] = [];
  for (let tick = first; tick === first || lifetime.collector.collecting; tick++) {
    const before = lifetime.collector.workDone;
    lifetime.afterTick(tick, 1 / 60);
    work.push(lifetime.collector.workDone - before);
  }
  return work;
}

describe("object lifetime collection slices", () => {
  it("spreads a cycle over ticks within the slice budget at 3,000 actors", () => {
    const { world, lifetime } = largeWorld(3000);
    const doomed = world.findActor("actor-0")!;
    const holder = world.findActor("actor-1")!;
    holder.setVariable("$Target", doomed);
    world.destroyActorInstance(doomed);
    world.flushPending();

    const work = runCycle(lifetime, 60);

    expect(work.length).toBeGreaterThan(10);
    expect(Math.max(...work)).toBeLessThanOrEqual(GARBAGE_COLLECTION_SLICE_WORK + LARGEST_OWNER_WORK);
    expect(lifetime.lastPass).toMatchObject({ tickIndex: 60 + work.length - 1, ticks: work.length, collected: 0 });
    expect(holder.getVariable("$Target")).toBeNull();
  });

  it("collects an unreachable object at 3,000 actors with only the finishing tick over budget, below a full pass", () => {
    const { roots, lifetime } = largeWorld(3000);
    const before = lifetime.collector.workDone;
    lifetime.collector.collect(roots());
    const fullPass = lifetime.collector.workDone - before;
    const orphan = new EngineObject({ classId: "Object", guid: "orphan" });
    lifetime.collector.register(orphan);

    const work = runCycle(lifetime, 60);

    expect(Math.max(...work.slice(0, -1))).toBeLessThanOrEqual(GARBAGE_COLLECTION_SLICE_WORK + LARGEST_OWNER_WORK);
    // The finishing tick rechecks roots, owners and containers instead of marking again.
    expect(work.at(-1)!).toBeLessThan(fullPass);
    expect(orphan.destroyed).toBe(true);
  });

  it.each([["nothing", 0, 1], ["an object nothing reached", 1, 2]])("lists the roots again for the finishing tick only when something may be collected: %s", (_what, orphans, times) => {
    const { world, lifetime } = largeWorld(3000);
    for (let index = 0; index < orphans; index++) lifetime.collector.register(new EngineObject({ classId: "Object" }));
    world.destroyActorInstance(world.findActor("actor-0")!);
    world.flushPending();
    const listed = vi.spyOn((lifetime as unknown as { deps: { roots(): unknown } }).deps, "roots");
    expect(runCycle(lifetime, 60).length).toBeGreaterThan(1);
    expect(listed).toHaveBeenCalledTimes(times);
    expect(lifetime.lastPass?.collected).toBe(orphans);
  });

  it("keeps the components that can hold a reference among the roots as actors spawn, end and gain components", async () => {
    const scenario = await startGraphScenario({ scripts: [], actors: [
      createActor("plain", "Plain", { components: [createMeshComponent("plain-mesh", "box")] }),
      createActor("held", "Held", { components: [createMeshComponent("held-mesh", "box"), { id: "held-custom", classId: "Backpack", properties: {} }] }),
    ] });
    try {
      const { runtime } = scenario;
      const world = runtime.getWorld();
      const components = () => (runtime as unknown as { scriptRuntime: ScriptRuntime }).scriptRuntime.liveObjects()
        .filter((object) => object instanceof ActorComponent).map((object) => object.guid);
      expect(components()).toEqual(["held-custom"]);
      world.findActor("plain")!.attachComponent(world.createComponent({ classId: "AnimationGraphComponent", guid: "plain-anim" }));
      expect(components()).toEqual(["plain-anim", "held-custom"]);
      world.destroyActor("held");
      world.flushPending();
      expect(components()).toEqual(["plain-anim"]);
    } finally {
      scenario.stop();
    }
  });

  it("collects the same objects on the same ticks in every run, whatever the wall clock says", () => {
    function run(clockStep: number): string[] {
      let clock = 0;
      const { world, lifetime } = largeWorld(400, 10 / 60, () => (clock += clockStep));
      const collected: string[] = [];
      let tick = 0;
      lifetime.collector.onRelease((object) => collected.push(`${tick}:${object.guid}`));
      let longestCycle = 0;
      for (tick = 1; tick <= 120; tick++) {
        const created = new EngineObject({ classId: "Object", guid: `object-${tick}` });
        lifetime.collector.register(created);
        // Every third object is held until a later tick lets go of it; the rest are dropped at once.
        if (tick % 3 === 0) world.findActor(`actor-${tick % 20}`)!.setVariable("$Held", [created]);
        if (tick % 7 === 0) world.findActor(`actor-${(tick * 3) % 20}`)!.setVariable("$Held", null);
        if (tick % 11 === 0) {
          world.destroyActorInstance(world.findActor(`actor-${100 + tick}`)!);
          world.flushPending();
        }
        lifetime.afterTick(tick, 1 / 60);
        longestCycle = Math.max(longestCycle, lifetime.lastPass?.ticks ?? 0);
      }
      expect(longestCycle).toBeGreaterThan(1);
      return collected;
    }

    const first = run(0.001);
    expect(first.length).toBeGreaterThan(40);
    expect(run(250)).toEqual(first);
  });
});
