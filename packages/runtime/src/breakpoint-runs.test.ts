import { describe, expect, it } from "vitest";
import type { Breakpoint, CommandMessage } from "@haptic/bridge";
import { createActor, createDefaultScene, createDefaultSceneLayer } from "@haptic/core";
import { createInProcessRuntime } from "./driver";
import type { CompiledScript } from "./script-host";

/** The next task: everything a tick or an event left in microtasks has run, as between two messages of the worker. */
const nextTask = () => new Promise<void>((resolve) => { setTimeout(resolve, 0); });

type Entry = CompiledScript["entryPoints"][number];

function script(classId: string, parentClassId: string, source: string, entryPoints: Entry[]): CompiledScript {
  // `reach` is the check the compiler emits at a node's visit.
  const helpers = `
    const note = (ctx, text) => ctx.log("log", "Probe", text);
    const reach = (ctx, node, entry) => {
      const bp = ctx.breakpoints === null ? null : ctx.breakpoints.graph("${classId}.class", "event-graph");
      const trace = ctx.debugTrace === null ? null : ctx.debugTrace.graph("${classId}.class", "event-graph");
      if (trace !== null) trace.exec(node);
      if (bp !== null && bp.has(node)) bp.hit(node, entry, ctx.self);
    };
  `;
  return { assetGuid: `${classId}.class`, classId, parentClassId, source: helpers + source, anchors: [], entryPoints };
}

/** What a Caller does from `node`: calls that return, calls that wait, a spawn and a tween, through several objects. */
const WORK = `
  const work = async (ctx, node) => {
    note(ctx, node + " begins");
    reach(ctx, node, node);
    const menu = ctx.getActorOfClass("Menu");
    note(ctx, "shown " + ctx.invokeFunction(menu, "Show", {}).ok);
    reach(ctx, "second", node);
    await ctx.invokeFunction(menu, "Open", {});
    note(ctx, "opened " + ctx.invokeFunction(menu, "Show", {}).ok);
    const spark = await ctx.spawnActorAsync("Spark");
    note(ctx, "spawned " + (spark !== null));
    note(ctx, "tweened " + await ctx.tweenProperty(ctx.self, "actor.position", "vec3", { x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, 0, "linear", "local"));
    await ctx.delay(0.01);
    note(ctx, "ends " + ctx.invokeFunction(menu, "Show", {}).ok);
  };
`;

const SCRIPTS: CompiledScript[] = [
  script("Caller", "Actor", `${WORK}
    export async function onBeginPlay(ctx) { reach(ctx, "begin", "begin"); await ctx.delay(0.03); await work(ctx, "delayed"); }
    export function onTick(ctx) { if (ctx.tickIndex === 6) return work(ctx, "ticked"); }`,
  [
    { name: "onBeginPlay", event: "onBeginPlay", isAsync: true },
    { name: "onTick", event: "onTick", isAsync: true },
  ]),
  script("Button", "SceneLayerActor", `${WORK}
    export function onClick(ctx) { return work(ctx, "clicked"); }`,
  [{ name: "onClick", event: "onClick", isAsync: true, componentId: "hit" }]),
  script("Menu", "Actor", `
    export function Show(ctx) { reach(ctx, "show", "show"); note(ctx, "Menu.Show"); ctx.invokeFunction(ctx.getActorOfClass("Door"), "Ring", {}); return { ok: true }; }
    export async function Open(ctx) {
      note(ctx, "Menu.Open");
      await null;
      await ctx.invokeFunction(ctx.getActorOfClass("Door"), "Unlock", {});
      ctx.invokeFunction(ctx.getActorOfClass("Door"), "Ring", {});
      return {};
    }`,
  [{ name: "Show", isAsync: false }, { name: "Open", isAsync: true }]),
  script("Door", "Actor", `
    export function Ring(ctx) { note(ctx, "Door.Ring"); return {}; }
    export async function Unlock(ctx) { await null; note(ctx, "Door.Unlock"); return {}; }
    export function onTick(ctx) { reach(ctx, "door tick", "door tick"); note(ctx, "tick " + ctx.tickIndex); }`,
  [{ name: "Ring", isAsync: false }, { name: "Unlock", isAsync: true }, { name: "onTick", event: "onTick", isAsync: false }]),
  script("Spark", "Actor", `export function onBeginPlay(ctx) { note(ctx, "Spark begins"); }`,
    [{ name: "onBeginPlay", event: "onBeginPlay", isAsync: false }]),
];

async function start(breakpoints: Breakpoint[], replaced: CompiledScript[] = []) {
  const commands: CommandMessage[] = [];
  const hud = {
    ...createDefaultSceneLayer(),
    actors: [createActor("button", "Button", { classId: "Button", components: [{ id: "hit", classId: "2DButtonComponent", properties: {} }] })],
  };
  const runtime = createInProcessRuntime({
    seed: 1, dt: 0.02, preferSoftwarePhysics: true, includeDebugCommands: true, pauseOnErrors: true, breakpoints,
    playScene: { ...createDefaultScene(), actors: ["Caller", "Menu", "Door"].map((classId) => createActor(classId.toLowerCase(), classId, { classId })) },
    sceneLayerLibrary: { hud },
    onCommand: (command) => commands.push(command),
  });
  await runtime.loadScripts(SCRIPTS.map((entry) => replaced.find((other) => other.classId === entry.classId) ?? entry));
  runtime.realizePlayWorld();
  const layer = runtime.createSceneLayer("hud", 0)!;
  const logs = () => commands.flatMap((command) => command.type === "log" && command.category === "Probe" ? [command.message] : []);
  const stops = () => commands.flatMap((command) => command.type === "sessionPaused" && command.cause ? [command.cause.nodeId] : []);
  const traces = () => commands.flatMap((command) => command.type === "executionTrace" ? [command] : []);
  const click = () => runtime.applySceneLayerPointer({
    type: "sceneLayerPointer", layerId: layer.guid, actorGuid: `${layer.guid}:button`, event: "onClick", componentId: "hit",
  });
  return { runtime, layer, commands, logs, stops, traces, click };
}

const at = (classId: string, nodeId: string): Breakpoint => ({ assetGuid: `${classId}.class`, graphId: "event-graph", nodeId });

/**
 * Plays 3 ticks, a click and 9 more ticks, each a task of its own as the worker's messages are. After a stop it checks
 * that a tick and a click start nothing, then goes on with Resume, or with Next Frame twice and Resume.
 */
async function play(breakpoints: Breakpoint[], next: "resume" | "step" = "resume") {
  const session = await start(breakpoints);
  const { runtime, logs, stops } = session;
  let requestId = 0;
  const run = async (action: () => unknown): Promise<void> => {
    const before = stops().length;
    await action();
    await nextTask();
    runtime.nextTask();
    if (stops().length === before) return;
    const atStop = logs();
    runtime.tick();
    session.click();
    await nextTask();
    expect(logs()).toEqual(atStop);
    if (next === "step") {
      const step = () => runtime.requestSessionBoundary({ sessionGeneration: 0, requestId: ++requestId, action: { kind: "step" } });
      for (let count = 0; count < 2; count++) {
        const tickIndex = runtime.getWorld().clock.tickIndex;
        expect(await step()).toMatchObject({ success: true });
        await nextTask();
        runtime.nextTask();
        expect(runtime.getWorld().clock.tickIndex).toBe(tickIndex + 1);
      }
    }
    await run(() => runtime.resume());
  };
  const tickTo = async (tickIndex: number) => {
    while (runtime.getWorld().clock.tickIndex < tickIndex) await run(() => runtime.tick());
  };
  try {
    await run(() => runtime.start());
    await tickTo(3);
    await run(session.click);
    await tickTo(12);
    return { logs: logs(), stops: stops() };
  } finally { runtime.stop(); }
}

describe("a game with a breakpoint", () => {
  it.each([
    ["a click", at("Button", "clicked"), 1],
    ["a tick", at("Caller", "ticked"), 1],
    ["the rest of a graph after a Delay", at("Caller", "delayed"), 1],
    ["Begin Play", at("Caller", "begin"), 1],
    // Three runs call it before their last Delay, and again in the tick that Delay ends in.
    ["another object the graph calls", at("Menu", "show"), 6],
  ])("runs every event of the same game without one when it stops in %s", async (_where, breakpoint, stops) => {
    const plain = await play([]);
    expect(plain.stops).toEqual([]);
    // Each of the three runs reaches its end, with every call answered.
    for (const [text, count] of [
      ["clicked begins", 1], ["ticked begins", 1], ["delayed begins", 1], ["shown true", 3], ["opened true", 3], ["spawned true", 3],
      ["Spark begins", 3], ["tweened true", 3], ["ends true", 3], ["Door.Unlock", 3], ["Menu.Show", 9],
    ] as const) {
      expect([text, plain.logs.filter((entry) => entry === text).length]).toEqual([text, count]);
    }
    const resumed = await play([breakpoint]);
    expect(resumed.stops).toEqual(Array(stops).fill(breakpoint.nodeId));
    expect(resumed.logs).toEqual(plain.logs);
  });

  it("finishes what a stepped tick runs, calls to other objects included", async () => {
    const plain = await play([]);
    // Stopped by the first ticks of Door: Next Frame runs the tick the Delay ends in, and the one after it.
    const stepped = await play([{ ...at("Door", "door tick"), hitCount: 1 }], "step");
    expect(stepped.stops).toEqual(["door tick"]);
    expect(stepped.logs).toEqual(plain.logs);
  });

  it("stops once for the breakpoints of one click, and again for a click after Resume that no tick came before", async () => {
    const { runtime, stops, click } = await start([at("Button", "clicked"), at("Button", "second"), at("Menu", "show")]);
    try {
      runtime.start();
      // The runtime finds out by itself that the click's scripts have run.
      click();
      await nextTask();
      expect(stops()).toEqual(["clicked"]);
      runtime.resume();
      expect(stops()).toEqual(["clicked"]);
      click();
      // The next tick comes before anything else: it does not start.
      runtime.tick();
      expect(stops()).toEqual(["clicked", "clicked"]);
      expect(runtime.getWorld().clock.tickIndex).toBe(0);
    } finally { runtime.stop(); }
  });

  it.each([
    ["keeps refusing calls after a script's own pause", "pause", "undefined"],
    ["keeps refusing calls after a script's own quit", "quit", "undefined"],
    ["lets a script that reports an error finish, whatever it calls", "error", "true"],
  ])("%s, with a breakpoint before it too", async (_title, what, answer) => {
    const played = async (breakpoints: Breakpoint[]) => {
      const { runtime, logs, stops, click } = await start(breakpoints, [script("Button", "SceneLayerActor", `
        export async function onClick(ctx) {
          reach(ctx, "clicked", "clicked");
          const menu = ctx.getActorOfClass("Menu");
          note(ctx, "before " + ctx.invokeFunction(menu, "Show", {}).ok);
          if (${what === "pause"}) ctx.executeConsoleCommand("pause");
          if (${what === "error"}) ctx.log("error", "Boom", "boom");
          if (${what === "quit"}) ctx.executeConsoleCommand("quit");
          note(ctx, "after " + ctx.invokeFunction(menu, "Show", {}).ok);
          await null;
          note(ctx, "later " + ctx.invokeFunction(menu, "Show", {}).ok);
        }`, [{ name: "onClick", event: "onClick", isAsync: true, componentId: "hit" }])]);
      runtime.start();
      click();
      await nextTask();
      const result = { logs: logs(), stops: stops() };
      runtime.stop();
      return result;
    };
    const plain = await played([]);
    const shown = ["Menu.Show", "Door.Ring"];
    const answered = answer === "true" ? shown : [];
    expect(plain.logs).toEqual([...shown, "before true", ...answered, `after ${answer}`, ...answered, `later ${answer}`]);
    const stopped = await played([at("Button", "clicked")]);
    expect(stopped.logs).toEqual(plain.logs);
  });
});

describe("the frame a breakpoint outside a tick stopped in", () => {
  const target = { kind: "class", classId: "Button" } as const;
  const clicked = (instanceId: string) => expect.objectContaining({
    target, instanceId, graphs: [expect.objectContaining({ assetGuid: "Button.class", graphId: "event-graph", nodes: ["clicked", "second"] })],
    steps: [[0, "clicked", null, []], [0, "second", null, []]],
  });

  it.each(["after the stop", "before the click"])("reaches the editor once when it follows the object %s", async (when) => {
    const { runtime, layer, traces, stops, click } = await start([at("Button", "clicked")]);
    const id = `${layer.guid}:button`;
    try {
      runtime.start();
      runtime.tick();
      if (when === "before the click") runtime.applyDebugObserve(target, id);
      click();
      await nextTask();
      expect(stops()).toEqual(["clicked"]);
      if (when === "after the stop") {
        expect(traces()).toEqual([]);
        runtime.applyDebugObserve(target, id);
      }
      expect(traces()).toEqual([clicked(id)]);
      runtime.resume();
      runtime.tick();
      await nextTask();
      runtime.tick();
      expect(traces()).toHaveLength(1);
    } finally { runtime.stop(); }
  });
});
