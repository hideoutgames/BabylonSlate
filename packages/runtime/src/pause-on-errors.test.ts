import { describe, expect, it } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import { createActor, createDefaultScene } from "@haptic/core";
import { globalEventEntryName } from "@haptic/scripting";
import { createInProcessRuntime } from "./driver";
import { createPlayBootCoordinator } from "./play-boot";
import type { CompiledScript } from "./script-host";

/** A class whose tick logs `message` at `severity`. */
function tickLogger(classId: string, severity: "log" | "error", message: string): CompiledScript {
  return {
    classId, parentClassId: "Actor", assetGuid: `${classId}.class`, anchors: [],
    source: `export function onTick(ctx) { ctx.log(${JSON.stringify(severity)}, "Probe", ${JSON.stringify(message)}); }`,
    entryPoints: [{ name: "onTick", event: "onTick", isAsync: false }],
  };
}

async function start(pauseOnErrors: boolean) {
  const commands: CommandMessage[] = [];
  const runtime = createInProcessRuntime({
    seed: 1, preferSoftwarePhysics: true, pauseOnErrors,
    // The failing actor ticks first, so the logger shows whether the rest of its tick still ran.
    playScene: { ...createDefaultScene(), actors: [
      createActor("broken", "Broken", { classId: "Broken" }),
      createActor("logger", "Logger", { classId: "Logger" }),
    ] },
    onCommand: (command) => commands.push(command),
  });
  await runtime.loadScripts([tickLogger("Broken", "error", "boom"), tickLogger("Logger", "log", "tick")]);
  runtime.realizePlayWorld();
  runtime.start();
  const logs = () => commands.flatMap((command) => command.type === "log" && command.category === "Probe" ? [command.message] : []);
  const pauses = () => commands.filter((command) => command.type === "sessionPaused");
  return { runtime, logs, pauses };
}

describe("Pause on Errors", () => {
  it("pauses at the end of the tick of a source's first error and names it", async () => {
    const { runtime, logs, pauses } = await start(true);
    try {
      runtime.tick();
      expect(logs()).toEqual(["boom", "tick"]);
      expect(pauses()).toEqual([{ type: "sessionPaused", paused: true,
        cause: expect.objectContaining({ code: "runtime.log", message: "boom" }) }]);
      runtime.tick();
      expect(runtime.getWorld().clock.tickIndex).toBe(1);

      // Resumed, the same source keeps reporting but never pauses again.
      runtime.resume();
      runtime.tick();
      runtime.tick();
      expect(runtime.getWorld().clock.tickIndex).toBe(3);
      expect(pauses()).toHaveLength(1);
      expect(runtime.getDiagnostics().entries()).toEqual([expect.objectContaining({ code: "runtime.log", count: 3 })]);
    } finally { runtime.stop(); }
  });

  it("pauses again for a different error from the same script, and the report keeps both", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1, preferSoftwarePhysics: true, pauseOnErrors: true,
      playScene: { ...createDefaultScene(), actors: [createActor("broken", "Broken", { classId: "Broken" })] },
      onCommand: (command) => commands.push(command),
    });
    // One script with no node: its first tick reports one error, every later tick another one.
    await runtime.loadScripts([{
      classId: "Broken", parentClassId: "Actor", assetGuid: "Broken.class", anchors: [],
      source: `let ticks = 0;\nexport function onTick(ctx) { ctx.log("error", "Probe", ticks++ === 0 ? "first" : "second"); }`,
      entryPoints: [{ name: "onTick", event: "onTick", isAsync: false }],
    }]);
    runtime.realizePlayWorld();
    runtime.start();
    try {
      runtime.tick();
      runtime.resume();
      runtime.tick();
      runtime.resume();
      runtime.tick();
      const paused = commands.flatMap((command) => command.type === "sessionPaused" && command.paused ? [command.cause?.message] : []);
      expect(paused).toEqual(["first", "second"]);
      expect(runtime.getDiagnostics().entries().map(({ message, count }) => ({ message, count })))
        .toEqual([{ message: "first", count: 1 }, { message: "second", count: 2 }]);
    } finally { runtime.stop(); }
  });

  it("names the Class whose module does not load, and its asset", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1, preferSoftwarePhysics: true, pauseOnErrors: true, onCommand: (command) => commands.push(command),
    });
    try {
      const boot = createPlayBootCoordinator();
      const twice = { ...tickLogger("Door", "log", "tick"), className: "Front Door", assetGuid: "assets/Door.class.hasset" };
      twice.source += "\nconst helper = 1;\nconst helper = 2;";
      await expect(boot.queueScripts(runtime, [tickLogger("Logger", "log", "tick"), twice], [])).rejects.toThrow("Front Door");
      const message = "Front Door could not be loaded: Identifier 'helper' has already been declared";
      expect(commands).toContainEqual(expect.objectContaining({ type: "diagnostic", severity: "error", message, assetGuid: "assets/Door.class.hasset" }));
      expect(commands).toContainEqual({ type: "sessionPaused", paused: true,
        cause: expect.objectContaining({ message, assetGuid: "assets/Door.class.hasset" }) });
    } finally { runtime.stop(); }
  });

  it("keeps running on errors when it is off", async () => {
    const { runtime, pauses } = await start(false);
    try {
      runtime.tick();
      runtime.tick();
      expect(runtime.getWorld().clock.tickIndex).toBe(2);
      expect(pauses()).toEqual([]);
    } finally { runtime.stop(); }
  });
});

/** The next task: everything an event left in microtasks has run, as between two messages of the worker. */
const nextTask = () => new Promise<void>((resolve) => { setTimeout(resolve, 0); });

const EVENT = "FailingEvent";
/** One failed Assert, then calls whose results the rest of the event reads. */
const FAILING = `
  const failing = (ctx) => {
    ctx.log("error", "Assert", "assert failed");
    ctx.log("log", "Probe", "rolled " + ctx.invokeFunction(ctx.getActorOfClass("Helper"), "Roll", {}).Roll);
  };`;

/** Plays `source` as a Failing actor beside a Helper that a tick, a click and the failing event can call. */
async function startFailing(source: string, entryPoints: CompiledScript["entryPoints"]) {
  const commands: CommandMessage[] = [];
  const runtime = createInProcessRuntime({
    seed: 1, dt: 0.25, preferSoftwarePhysics: true, pauseOnErrors: true,
    playScene: { ...createDefaultScene(), actors: ["Failing", "Helper"].map((classId) => createActor(classId.toLowerCase(), classId, { classId })) },
    onCommand: (command) => commands.push(command),
  });
  await runtime.loadScripts([
    { classId: "Failing", parentClassId: "Actor", assetGuid: "Failing.class", anchors: [], source: `${FAILING}\n${source}`, entryPoints },
    {
      classId: "Helper", parentClassId: "Actor", assetGuid: "Helper.class", anchors: [],
      source: `
        export function Roll(ctx) { return { Roll: 7 }; }
        export function onHeard(ctx) { ctx.log("log", "Probe", "second receiver"); }`,
      entryPoints: [{ name: "Roll", isAsync: false }, { name: "onHeard", event: globalEventEntryName(EVENT), isAsync: false }],
    },
  ]);
  runtime.realizePlayWorld();
  return {
    runtime,
    logs: () => commands.flatMap((command) => command.type === "log" && command.category === "Probe" ? [command.message] : []),
    pauses: () => commands.filter((command) => command.type === "sessionPaused" && command.paused).length,
  };
}

describe("an event that reports an error", () => {
  const heard = { name: "onHeard", event: globalEventEntryName(EVENT), isAsync: false };
  it.each<[string, string, CompiledScript["entryPoints"], string[]]>([
    ["Begin Play", `export function onBeginPlay(ctx) { failing(ctx); }`,
      [{ name: "onBeginPlay", event: "onBeginPlay", isAsync: false }], ["rolled 7"]],
    ["Begin Play, after waiting for nothing", `export async function onBeginPlay(ctx) { failing(ctx); await null; failing(ctx); }`,
      [{ name: "onBeginPlay", event: "onBeginPlay", isAsync: true }], ["rolled 7", "rolled 7"]],
    ["a tick", `export async function onTick(ctx) { failing(ctx); await null; failing(ctx); }`,
      [{ name: "onTick", event: "onTick", isAsync: true }], ["rolled 7", "rolled 7"]],
    ["what follows a Delay", `export async function onBeginPlay(ctx) { await ctx.delay(0); failing(ctx); await null; failing(ctx); }`,
      [{ name: "onBeginPlay", event: "onBeginPlay", isAsync: true }], ["rolled 7", "rolled 7"]],
    ["a Global Event's handler called between frames", `
      export function onBeginPlay(ctx) { ctx.callGlobalEvent("${EVENT}", {}); failing(ctx); }
      export function onHeard(ctx) { failing(ctx); }`,
      [{ name: "onBeginPlay", event: "onBeginPlay", isAsync: false }, heard], ["rolled 7", "second receiver", "rolled 7"]],
    ["a Global Event's handler called in a tick", `
      export function onTick(ctx) { ctx.callGlobalEvent("${EVENT}", {}); failing(ctx); }
      export function onHeard(ctx) { failing(ctx); }`,
      [{ name: "onTick", event: "onTick", isAsync: false }, heard], ["rolled 7", "second receiver", "rolled 7"]],
  ])("runs to its end before the pause, in %s", async (_where, source, entryPoints, expected) => {
    const { runtime, logs, pauses } = await startFailing(source, entryPoints);
    try {
      runtime.start();
      await nextTask();
      for (let frame = 0; frame < 3; frame++) { runtime.tick(); await nextTask(); }
      expect(logs()).toEqual(expected);
      expect(pauses()).toBe(1);
      expect(runtime.getWorld().clock.tickIndex).toBeLessThanOrEqual(1);
    } finally { runtime.stop(); }
  });

  it("goes no further than its next wait for game time until the game resumes", async () => {
    const { runtime, logs } = await startFailing(`
      export async function onBeginPlay(ctx) { failing(ctx); await ctx.delay(0); ctx.log("log", "Probe", "after the Delay"); }`,
    [{ name: "onBeginPlay", event: "onBeginPlay", isAsync: true }]);
    try {
      runtime.start();
      for (let frame = 0; frame < 3; frame++) { runtime.tick(); await nextTask(); }
      expect(logs()).toEqual(["rolled 7"]);
      runtime.resume();
      runtime.tick();
      await nextTask();
      expect(logs()).toEqual(["rolled 7", "after the Delay"]);
    } finally { runtime.stop(); }
  });

  it("still ends where it throws", async () => {
    const { runtime, logs, pauses } = await startFailing(`
      export function onBeginPlay(ctx) { failing(ctx); throw new Error("thrown"); }
      export function onTick(ctx) { ctx.log("log", "Probe", "tick"); }`,
    [{ name: "onBeginPlay", event: "onBeginPlay", isAsync: false }, { name: "onTick", event: "onTick", isAsync: false }]);
    try {
      runtime.start();
      await nextTask();
      runtime.tick();
      expect(logs()).toEqual(["rolled 7"]);
      expect(pauses()).toBe(2);
    } finally { runtime.stop(); }
  });

  it("does not let go what an earlier pause holds", async () => {
    const { runtime, logs } = await startFailing(`
      export function onBeginPlay(ctx) { ctx.executeConsoleCommand("pause"); failing(ctx); }`,
    [{ name: "onBeginPlay", event: "onBeginPlay", isAsync: false }]);
    try {
      runtime.start();
      await nextTask();
      expect(logs()).toEqual(["rolled undefined"]);
    } finally { runtime.stop(); }
  });
});
