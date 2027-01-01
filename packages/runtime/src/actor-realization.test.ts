import { describe, expect, it, vi } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import { createActor, createDefaultScene } from "@haptic/core";
import { INFINITE_LOOP_DIAGNOSTIC_CODE } from "@haptic/debugger";
import { createInProcessRuntime } from "./driver";
import { OwnerAdmission } from "./owner-admission";
import { compiledScriptKey } from "./compiled-script-key";
import type { CompiledScript } from "./script-host";

function tickCounter(classId: string, parentClassId: string, body = ""): CompiledScript {
  return {
    assetGuid: `${classId}.class`, classId, parentClassId, anchors: [],
    entryPoints: [{ name: "onTick", event: "onTick", isAsync: false }],
    source: `export function onTick(ctx) { ${body} ctx.self.setVariable("ticks", (ctx.self.getVariable("ticks") ?? 0) + 1); }`,
  };
}

describe("names an actor to players by its name", () => {
  const play = (actor: ReturnType<typeof createActor>) => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1, preferSoftwarePhysics: true, playSceneGuid: "world", cooperativeSceneLoading: true,
      playScene: { ...createDefaultScene(), actors: [actor] }, onCommand: (command) => commands.push(command),
    });
    return { commands, runtime };
  };

  it("sends the actor's name with its slot, and its class for one without a name", async () => {
    for (const [name, shown] of [["Crate", "Crate"], [" ", "Actor"]] as const) {
      const { commands, runtime } = play(createActor("5f0e4d3c", name, {}));
      try {
        await runtime.realizePlayWorld();
        expect(commands).toContainEqual(expect.objectContaining({ type: "spawn", actorGuid: "5f0e4d3c", actorName: shown }));
      } finally { runtime.stop(); }
    }
  });

  it("fails a Scene on a Collider it cannot read with the component's and the actor's names, never their ids", async () => {
    const { commands, runtime } = play(createActor("5f0e4d3c", "Crate", {
      components: [{ id: "9ab1", classId: "ColliderComponent", properties: { shape: { kind: "torus" } } }],
    }));
    try {
      await expect(runtime.realizePlayWorld()).rejects.toThrow();
      expect(commands).toContainEqual(expect.objectContaining({
        type: "sceneLoadFailed", message: 'Collider of actor "Crate": Unsupported collider shape',
      }));
    } finally { runtime.stop(); }
  });
});

describe("scripted actor realization", () => {
  it("removes an actor whose Begin Play loops and returns null instead of the half-spawned actor", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1, includeDebugCommands: true, infiniteLoopDetection: true, loopCount: 5,
      onCommand: (command) => commands.push(command),
    });
    try {
      await runtime.loadScripts([{
        assetGuid: "looper", classId: "Looper", parentClassId: "Actor", anchors: [],
        entryPoints: [{ name: "begin", event: "onBeginPlay", isAsync: false }],
        source: "export function begin(ctx) { while (true) { ctx.checkInfiniteLoop(); } }",
      }]);

      let spawned: unknown;
      expect(() => { spawned = runtime.spawnScriptedActor({ classId: "Looper" }); }).not.toThrow();

      expect(spawned).toBeNull();
      expect(commands.filter((command) => command.type === "diagnostic").map((command) =>
        command.type === "diagnostic" ? command.code : null)).toEqual([INFINITE_LOOP_DIAGNOSTIC_CODE]);
      const spawn = commands.find((command) => command.type === "spawn" && command.classId === "Looper");
      expect(spawn).toBeDefined();
      expect(commands).toContainEqual(expect.objectContaining({
        type: "despawn", slotId: spawn?.type === "spawn" ? spawn.slotId : -1,
      }));
      runtime.getWorld().flushPending();
      expect(runtime.getWorld().getActors().some((actor) => actor.classId === "Looper")).toBe(false);
    } finally { runtime.stop(); }
  });

  it("ticks scene, spawned and component scripts without a guard closure per call, and a looping Tick still aborts the tick", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1, preferSoftwarePhysics: true, infiniteLoopDetection: true, loopCount: 5,
      playScene: { ...createDefaultScene(), actors: [
        createActor("looper", "Looper", { classId: "Looper" }),
        createActor("ticker", "Ticker", { classId: "Ticker", components: [{ id: "counter", classId: "Counter", properties: {} }] }),
      ] },
      onCommand: (command) => commands.push(command),
    });
    const guard = vi.spyOn(OwnerAdmission.prototype, "guard");
    try {
      await runtime.loadScripts([
        tickCounter("Looper", "Actor", 'if (ctx.self.getVariable("loop") === true) { while (true) { ctx.checkInfiniteLoop(); } }'),
        tickCounter("Ticker", "Actor"),
        tickCounter("Counter", "ActorComponent"),
      ]);
      runtime.realizePlayWorld();
      runtime.start();
      const spawned = runtime.spawnScriptedActor({ classId: "Ticker" })!;
      runtime.getWorld().flushPending();
      const world = runtime.getWorld();
      const looper = world.findActor("looper")!;
      const ticker = world.findActor("ticker")!;
      const counter = ticker.components.find((component) => component.classId === "Counter")!;
      guard.mockClear();

      runtime.tick();
      runtime.tick();
      expect([looper, ticker, spawned, counter].map((owner) => owner.getVariable("ticks"))).toEqual([2, 2, 2, 2]);
      expect(guard).not.toHaveBeenCalled();

      // Through the Tick guard an infinite loop still propagates and ends the tick's actor phase.
      looper.setVariable("loop", true);
      runtime.tick();
      expect(commands.filter((command) => command.type === "diagnostic").map((command) =>
        command.type === "diagnostic" ? command.code : null)).toEqual([INFINITE_LOOP_DIAGNOSTIC_CODE]);
      expect([ticker, spawned, counter].map((owner) => owner.getVariable("ticks"))).toEqual([2, 2, 2]);
    } finally {
      guard.mockRestore();
      runtime.stop();
    }
  });
});

describe("Classes first met in a later Scene", () => {
  /** A Class with a variable of its own, whose Begin Play writes what it reads of `reads` to `seen`. */
  const script = (classId: string, parentClassId: string, variable: string, reads: string[] = []): CompiledScript => ({
    assetGuid: `${classId}.class`, classId, parentClassId, anchors: [],
    variables: [{ name: variable, type: "float", defaultValue: classId.length }],
    source: reads.length
      ? `export function onBeginPlay(ctx) { ctx.self.setVariable("seen", ${JSON.stringify(reads)}.map((name) => ctx.self.getVariable("$" + name)).join()); }`
      : `export function on${classId}(ctx) {}`,
    entryPoints: [reads.length ? { name: "onBeginPlay", event: "onBeginPlay", isAsync: false } : { name: `on${classId}`, isAsync: false }],
  });
  /** A Code class whose method its children call. */
  const code: CompiledScript = {
    assetGuid: "Base.code", classId: "Base", parentClassId: "Actor", anchors: [], code: { fields: [] },
    source: "export function __define(Parent) { return class Base extends Parent { armour() { return 7; } }; }",
    entryPoints: [{ name: "__define", isAsync: false }],
  };
  const base = script("Base", "Actor", "armour"), drone = script("Drone", "Base", "speed");
  const chaser = script("ChaserDrone", "Drone", "range", ["armour", "speed", "range"]);
  const runtimeWith = async (...loads: Array<[scripts: CompiledScript[], retain: CompiledScript[]]>) => {
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true });
    for (const [scripts, retain] of loads) await runtime.replaceScriptSources(scripts, retain.map(compiledScriptKey));
    runtime.start();
    return runtime;
  };
  const lineage = (runtime: Awaited<ReturnType<typeof runtimeWith>>) => runtime.getWorld().classRegistry.ancestry("ChaserDrone").slice(0, 3);

  it.each([
    ["its parent and grandparent stay loaded", [[[base, drone], []], [[chaser], [base, drone]]]],
    ["its parent is new too, listed after it", [[[base], []], [[chaser, drone], [base]]]],
    ["the Scene between them had neither", [[[base, drone], []], [[], [base]], [[chaser, drone], [base]]]],
    ["everything loads at once, children first", [[[chaser, drone, base], []]]],
  ] as Array<[string, Array<[CompiledScript[], CompiledScript[]]>]>)("inherit from their parents when %s", async (_case, loads) => {
    const runtime = await runtimeWith(...loads);
    expect(lineage(runtime)).toEqual(["ChaserDrone", "Drone", "Base"]);
    const actor = runtime.spawnScriptedActor({ classId: "ChaserDrone" });
    // The defaults are the class names' lengths.
    expect(actor?.getVariable("seen")).toBe("4,5,11");
    runtime.stop();
  });

  it("extend a Code class that stayed loaded", async () => {
    const child: CompiledScript = {
      ...code, assetGuid: "Elite.code", classId: "Elite", parentClassId: "Base",
      source: [
        "export function __define(Parent) { return class Elite extends Parent { beginPlay() { this.self.setVariable('seen', this.armour()); } }; }",
        "const call = Object.freeze({ classId: 'Elite', result: { kind: 'output', output: 'Return Value' } });",
        "export function onBeginPlay(ctx) { ctx.codeInvoke(ctx, 'beginPlay', [], call); }",
      ].join("\n"),
      entryPoints: [{ name: "__define", isAsync: false }, { name: "onBeginPlay", event: "onBeginPlay", isAsync: false }],
    };
    const runtime = await runtimeWith([[code], []], [[child], [code]]);
    expect(runtime.getWorld().classRegistry.ancestry("Elite").slice(0, 2)).toEqual(["Elite", "Base"]);
    expect(runtime.spawnScriptedActor({ classId: "Elite" })?.getVariable("seen")).toBe(7);
    runtime.stop();
  });
});
