import { describe, expect, it } from "vitest";
import { createActor, createDefaultScene } from "@haptic/core";
import type { CommandMessage, SessionBoundaryRequest, SessionBoundaryResult } from "@haptic/bridge";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { createInProcessRuntime, type RuntimeDriver } from "./driver";
import { compileClassScript, graphNode, startGraphScenario, wire } from "./testing/graph-scenario";

const makeRuntime = (options: Partial<Parameters<typeof createInProcessRuntime>[0]> = {}) =>
  createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, sessionGeneration: 7,
    playScene: createDefaultScene(), playSceneGuid: "root", ...options });
const flush = async () => { for (let index = 0; index < 12; index++) await Promise.resolve(); };

describe("runtime session boundaries", () => {
  it("acknowledges reentrant pause only after the completed tick and render commands", async () => {
    const commands: CommandMessage[] = [];
    let armed = false;
    let result: Promise<SessionBoundaryResult> | undefined;
    const runtime: RuntimeDriver = makeRuntime({ onCommand: command => {
      commands.push(command);
      if (armed && command.type === "stats") {
        armed = false;
        result = runtime.requestSessionBoundary({ sessionGeneration: 7, requestId: 1,
          action: { kind: "pause", reason: "user", paused: true } });
      }
    } });
    try {
      runtime.realizePlayWorld(); runtime.start(); armed = true; runtime.tick();
      expect(result).toBeDefined();
      const reply = await result!;
      expect(reply).toMatchObject({ success: true, sessionGeneration: 7, requestId: 1,
        paused: true, pauseReasons: ["user"], tickIndex: 1, sceneAssetGuid: "root" });
      expect(reply.commandRevision).toBe(commands.length);
      runtime.frame(20); runtime.tick();
      expect(runtime.getWorld().clock.tickIndex).toBe(1);
    } finally { runtime.stop(); }
  });

  it("composes user, lifecycle and loading holds and drops the elapsed time on the final resume", async () => {
    const runtime = makeRuntime({ dt: 0.1 });
    let requestId = 0;
    const pause = (reason: "user" | "lifecycle" | "loading", paused: boolean) => runtime.requestSessionBoundary({
      sessionGeneration: 7, requestId: ++requestId, action: { kind: "pause", reason, paused } });
    try {
      runtime.realizePlayWorld(); runtime.start(); runtime.frame(0.15);
      expect(runtime.getWorld().clock.tickIndex).toBe(1);
      await pause("user", true); await pause("lifecycle", true); await pause("loading", true);
      runtime.executeConsoleCommand("resume");
      expect((await pause("lifecycle", false)).pauseReasons).toEqual(["loading"]);
      runtime.tick();
      expect(runtime.getWorld().clock.tickIndex).toBe(1);
      expect((await pause("loading", false)).paused).toBe(false);
      // The first frame after the resume carries none of the paused time.
      runtime.frame(300);
      expect(runtime.getWorld().clock).toMatchObject({ tickIndex: 2, dt: 0 });
      runtime.frame(0.1);
      expect(runtime.getWorld().clock).toMatchObject({ tickIndex: 3, dt: 0.1 });
    } finally { runtime.stop(); }
  });

  it("steps one tick from a user pause, stays paused, and refuses to step otherwise", async () => {
    const runtime = makeRuntime({ dt: 0.1 });
    let requestId = 0;
    const boundary = (action: SessionBoundaryRequest["action"]) =>
      runtime.requestSessionBoundary({ sessionGeneration: 7, requestId: ++requestId, action });
    try {
      runtime.realizePlayWorld(); runtime.start(); runtime.frame(0.15);
      expect(runtime.getWorld().clock.tickIndex).toBe(1);
      expect(await boundary({ kind: "step" })).toMatchObject({ success: false, reason: "Pause the game before stepping.", tickIndex: 1 });
      await boundary({ kind: "pause", reason: "user", paused: true });
      expect(await boundary({ kind: "step" })).toMatchObject({ success: true, paused: true, pauseReasons: ["user"], tickIndex: 2 });
      expect(await boundary({ kind: "step" })).toMatchObject({ success: true, paused: true, tickIndex: 3 });
      runtime.frame(1);
      expect(runtime.getWorld().clock.tickIndex).toBe(3);
      await boundary({ kind: "pause", reason: "lifecycle", paused: true });
      expect(await boundary({ kind: "step" })).toMatchObject({ success: false, paused: true, tickIndex: 3 });
      expect((await boundary({ kind: "pause", reason: "lifecycle", paused: false })).pauseReasons).toEqual(["user"]);
    } finally { runtime.stop(); }
  });

  it("runs what a finished load was holding on Next Frame, and nothing before it", async () => {
    const registry = createDefaultNodeRegistry();
    const loader = compileClassScript({ registry, classId: "Loader", graph: { id: "event-graph", kind: "event", nodes: [
      graphNode(registry, "begin", "flow.event.beginPlay"), graphNode(registry, "load", "assets.asyncLoad", { "default:asset": "thing" }),
      graphNode(registry, "log", "debug.log", { category: "Scenario", "default:message": "loaded" }),
    ], edges: [wire("begin", "execOut", "load", "execIn"), wire("load", "completed", "log", "execIn")] } });
    const scenario = await startGraphScenario({ scripts: [loader], actors: [createActor("loader", "Loader", { classId: "Loader" })] });
    try {
      let requestId = 0;
      const boundary = async (action: SessionBoundaryRequest["action"]) => {
        const result = await scenario.runtime.requestSessionBoundary({ sessionGeneration: 0, requestId: ++requestId, action });
        await new Promise((resolve) => setTimeout(resolve, 0));
        return result;
      };
      await scenario.tick();
      await boundary({ kind: "pause", reason: "user", paused: true });
      const request = scenario.commands.find((command) => command.type === "assetPreload");
      if (request?.type !== "assetPreload") throw new Error("No load request");
      scenario.runtime.notifyAssetPreloadResult({ preloadId: request.preloadId, success: true, progress: 1 });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(scenario.logs("Scenario")).toEqual([]);
      expect(await boundary({ kind: "step" })).toMatchObject({ success: true, paused: true });
      expect(scenario.logs("Scenario")).toEqual(["loaded"]);
    } finally { scenario.stop(); }
  });

  it("holds the game while the view waits for render pipelines and resumes without catching up", async () => {
    const runtime = makeRuntime({ dt: 0.1 });
    let requestId = 0;
    const hold = (paused: boolean) => runtime.requestSessionBoundary({
      sessionGeneration: 7, requestId: ++requestId, action: { kind: "pause", reason: "rendering", paused } });
    try {
      runtime.realizePlayWorld(); runtime.start(); runtime.frame(0.15);
      expect(runtime.getWorld().clock.tickIndex).toBe(1);
      expect(await hold(true)).toMatchObject({ success: true, paused: true, pauseReasons: ["rendering"] });
      runtime.frame(2); runtime.tick();
      expect(runtime.getWorld().clock.tickIndex).toBe(1);
      expect((await hold(false)).paused).toBe(false);
      // The elapsed time that spans the hold is discarded, not run as one long frame.
      runtime.frame(2);
      expect(runtime.getWorld().clock).toMatchObject({ tickIndex: 2, dt: 0 });
      runtime.frame(0.1);
      expect(runtime.getWorld().clock).toMatchObject({ tickIndex: 3, dt: 0.1 });
    } finally { runtime.stop(); }
  });

  it("keeps input flowing through a render hold: a held key stays held and a release during the hold lands", async () => {
    const button = (guid: string, code: string) => ({ guid, type: "InputAction" as const, name: guid, valueType: "button" as const,
      bindings: [{ id: "key", device: "key" as const, code }] });
    const runtime = makeRuntime({ dt: 0.1, inputAssets: [button("Fire", "KeyF"), button("Jump", "KeyJ")] });
    let requestId = 0;
    const pause = (reason: "rendering" | "user", paused: boolean) => runtime.requestSessionBoundary({
      sessionGeneration: 7, requestId: ++requestId, action: { kind: "pause", reason, paused } });
    try {
      runtime.realizePlayWorld(); runtime.start();
      runtime.pushInput([{ kind: "key", tick: 0, code: "KeyF", phase: "down" }, { kind: "key", tick: 0, code: "KeyJ", phase: "down" }]);
      runtime.tick();
      await pause("rendering", true);
      expect(runtime.getResolvedInput().actions).toMatchObject({ Fire: { held: true }, Jump: { held: true } });
      runtime.pushInput([{ kind: "key", tick: 1, code: "KeyF", phase: "up" }]);
      await pause("rendering", false);
      runtime.tick();
      expect(runtime.getResolvedInput().actions).toMatchObject({ Fire: { held: false }, Jump: { held: true } });
      // Any other reason still takes input away, also while a render hold is active.
      await pause("rendering", true);
      await pause("user", true);
      expect(runtime.getResolvedInput().actions).toMatchObject({ Jump: { held: false } });
      runtime.pushInput([{ kind: "key", tick: 2, code: "KeyJ", phase: "down" }]);
      await pause("rendering", false);
      await pause("user", false);
      runtime.tick();
      expect(runtime.getResolvedInput().actions).toMatchObject({ Jump: { held: false } });
    } finally { runtime.stop(); }
  });

  it("rejects stale, repeated, malformed, overflowing and stopped requests without changing the world", async () => {
    const runtime = makeRuntime();
    const pause = (requestId: number, sessionGeneration = 7) => runtime.requestSessionBoundary({
      sessionGeneration, requestId, action: { kind: "pause", reason: "user", paused: true } });
    try {
      runtime.realizePlayWorld(); runtime.start();
      expect((await pause(1, 6)).success).toBe(false);
      expect((await pause(Number.NaN)).success).toBe(false);
      const pending = Array.from({ length: 64 }, (_, index) => pause(index + 1));
      const overflow = pause(65);
      expect((await overflow).success).toBe(false);
      expect((await Promise.all(pending)).every(result => result.success)).toBe(true);
      expect((await pause(64)).success).toBe(false);
      const stopped = pause(66);
      runtime.stop();
      expect((await stopped).success).toBe(false);
      expect((await pause(67)).success).toBe(false);
      expect(runtime.getWorld().clock.tickIndex).toBe(0);
    } finally { runtime.stop(); }
  });

  it("resets every resolved input device while paused without ticking or accepting queued presses", async () => {
    const runtime = makeRuntime({ inputAssets: [
      { guid: "Fire", type: "InputAction", name: "Fire", valueType: "button", bindings: [
        { id: "key", device: "key", code: "KeyF" }, { id: "mouse", device: "mouseButton", code: "0" }, { id: "pad", device: "gamepadButton", code: "0:0" }] },
      { guid: "Move", type: "InputAxis", name: "Move", valueType: "1d", bindings: [
        { id: "stick", device: "gamepadAxis", code: "0:0" }, { id: "touch", device: "touch", code: "move" }] },
    ] });
    try {
      runtime.realizePlayWorld(); runtime.start();
      runtime.pushInput([{ kind: "key", tick: 0, code: "KeyF", phase: "down" },
        { kind: "pointer", tick: 0, pointerId: 2, phase: "down", x: 10, y: 20, button: 0 },
        { kind: "gamepad", tick: 0, gamepadIndex: 0, axes: [0.5], buttons: [1] },
        { kind: "touchAxis", tick: 0, controlId: "move", value: 0.5 }]);
      runtime.tick();
      expect(runtime.getResolvedInput().actions.Fire.held).toBe(true);
      runtime.pause();
      runtime.pushInput([{ kind: "key", tick: 1, code: "KeyF", phase: "down" }]);
      const reply = await runtime.requestSessionBoundary({ sessionGeneration: 7, requestId: 1, action: { kind: "resetInput" } });
      expect(reply).toMatchObject({ success: true, paused: true, tickIndex: 1 });
      expect(runtime.getResolvedInput()).toMatchObject({ actions: { Fire: { held: false, pressed: false } }, axes: { Move: 0 }, cursor: { pressed: false } });
      runtime.resume(); runtime.tick();
      expect(runtime.getResolvedInput().actions.Fire.held).toBe(false);
    } finally { runtime.stop(); }
  });

  /**
   * An actor whose Begin Play waits on a short Delay and whose Tick logs "tick". The Delay ends in
   * the tick's Delays phase, after the actors ticked, and a graph resumes inside that tick: only a
   * pause requested earlier in the same tick can still hold the continuation.
   */
  const delayedScript = (body: string) => ({ classId: "Delayed", parentClassId: "Actor", assetGuid: "delayed", anchors: [],
    source: `export async function begin(ctx) { ${body} }\nexport function tick(ctx) { ctx.log("log", "test", "tick"); }`,
    entryPoints: [{ name: "begin", event: "onBeginPlay", isAsync: true }, { name: "tick", event: "onTick", isAsync: false }] });
  const testLogs = (commands: CommandMessage[]) =>
    commands.flatMap(command => command.type === "log" && command.category === "test" && command.message !== "tick" ? [command.message] : []);

  it.each(["resume", "stop"] as const)("holds a delay that ends in a tick a pause was requested in until %s resolves the session", async (finish) => {
    const commands: CommandMessage[] = [];
    let pauseOnTick = true;
    const runtime = makeRuntime({ playScene: { ...createDefaultScene(), actors: [createActor("actor", "Actor", { classId: "Delayed" })] },
      onCommand: command => {
        commands.push(command);
        if (pauseOnTick && command.type === "log" && command.message === "tick") { pauseOnTick = false; runtime.pause(); }
      } });
    await runtime.loadScripts([delayedScript('await ctx.delay(0.01); ctx.log("log", "test", "continued");')]);
    try {
      runtime.realizePlayWorld(); runtime.start(); runtime.tick();
      await flush();
      expect(testLogs(commands)).toEqual([]);
      if (finish === "resume") runtime.resume(); else runtime.stop();
      await flush();
      expect(testLogs(commands)).toEqual(finish === "resume" ? ["continued"] : []);
      expect(commands.some(command => command.type === "diagnostic")).toBe(false);
    } finally { runtime.stop(); }
  });

  it("ends a held continuation whose owner was destroyed during Pause without a diagnostic", async () => {
    const commands: CommandMessage[] = [];
    let pauseOnTick = true;
    const runtime = makeRuntime({ playScene: { ...createDefaultScene(), actors: [createActor("actor", "Actor", { classId: "Delayed" })] },
      onCommand: command => {
        commands.push(command);
        if (pauseOnTick && command.type === "log" && command.message === "tick") { pauseOnTick = false; runtime.pause(); }
      } });
    await runtime.loadScripts([delayedScript(`try { await ctx.delay(0.01); } catch (error) { ctx.log("log", "test", "ended " + error.message); throw error; }
        ctx.log("log", "test", "continued");`)]);
    try {
      runtime.realizePlayWorld(); runtime.start(); runtime.tick();
      // The Delay ended in that tick; the Pause requested during it holds its continuation.
      await flush();
      expect(runtime.executeConsoleCommand('destroyactor "actor"').success).toBe(true);
      runtime.resume();
      await flush();
      expect(testLogs(commands)).toEqual(["ended Script continuation cancelled: its owner was destroyed."]);
      expect(commands.filter(command => command.type === "diagnostic")).toEqual([]);
    } finally { runtime.stop(); }
  });

  it.each(["resume", "stop"] as const)("holds a finished asset load's continuation until %s", async finish => {
    const commands: CommandMessage[] = [];
    const runtime = makeRuntime({ classAssetGuids: { Loading: "loading-class" },
      playScene: { ...createDefaultScene(), actors: [createActor("actor", "Actor", { classId: "Loading" })] },
      onCommand: command => commands.push(command) });
    try {
      await runtime.loadScripts([{ classId: "Loading", parentClassId: "Actor", assetGuid: "loading-class", anchors: [],
        source: 'export async function begin(ctx) { const result = await ctx.waitForAssetLoad(ctx.requestAssetLoad(["cold"])); ctx.$setVariable("continued", result.success); }',
        entryPoints: [{ name: "begin", event: "onBeginPlay", isAsync: true }] }]);
      runtime.realizePlayWorld(); runtime.start();
      const actor = runtime.getWorld().findActor("actor")!;
      const request = commands.find(command => command.type === "assetPreload");
      if (request?.type !== "assetPreload") throw new Error("missing asset load request");
      await runtime.requestSessionBoundary({ sessionGeneration: 7, requestId: 1, action: { kind: "pause", reason: "user", paused: true } });
      runtime.notifyAssetPreloadResult({ preloadId: request.preloadId, success: true });
      await flush();
      expect(actor.getVariable("continued")).toBeUndefined();
      if (finish === "resume") runtime.resume(); else runtime.stop();
      await flush();
      expect(actor.getVariable("continued")).toBe(finish === "resume" ? true : undefined);
      expect(runtime.getWorld().clock.tickIndex).toBe(0);
    } finally { runtime.stop(); }
  });

  it("defers a cold spawn after its sources become ready while user-paused", async () => {
    const commands: CommandMessage[] = [];
    const runtime = makeRuntime({ classAssetGuids: { Loading: "loading-class", Cold: "cold-class" },
      playScene: { ...createDefaultScene(), actors: [createActor("actor", "Actor", { classId: "Loading" })] },
      onCommand: command => commands.push(command) });
    try {
      await runtime.loadScripts([{ classId: "Loading", parentClassId: "Actor", assetGuid: "loading-class", anchors: [],
        source: 'export async function begin(ctx) { await ctx.spawnActorAsync("Cold"); ctx.$setVariable("continued", true); }',
        entryPoints: [{ name: "begin", event: "onBeginPlay", isAsync: true }] }]);
      runtime.realizePlayWorld(); runtime.start();
      const request = commands.find(command => command.type === "assetPreload");
      if (request?.type !== "assetPreload") throw new Error("missing class preload");
      runtime.pause();
      await runtime.loadScripts([{ classId: "Cold", parentClassId: "Actor", assetGuid: "cold-class", anchors: [], source: "", entryPoints: [] }]);
      runtime.setAssetLoadStates([{ guid: "cold-class", state: "ready" }]);
      runtime.notifyAssetPreloadResult({ preloadId: request.preloadId, success: true });
      await flush();
      expect(runtime.getWorld().getActors()).toHaveLength(1);
      runtime.resume(); await flush();
      expect(runtime.getWorld().getActors().map(actor => actor.classId)).toEqual(["Loading", "Cold"]);
      expect(runtime.getWorld().findActor("actor")!.getVariable("continued")).toBe(true);
      expect(runtime.getWorld().clock.tickIndex).toBe(0);
    } finally { runtime.stop(); }
  });

  it("ends a cold spawn whose owner was destroyed while its class loaded without a diagnostic", async () => {
    const commands: CommandMessage[] = [];
    const runtime = makeRuntime({ classAssetGuids: { Loading: "loading-class", Cold: "cold-class" },
      playScene: { ...createDefaultScene(), actors: [createActor("actor", "Actor", { classId: "Loading" })] },
      onCommand: command => commands.push(command) });
    try {
      await runtime.loadScripts([{ classId: "Loading", parentClassId: "Actor", assetGuid: "loading-class", anchors: [],
        source: 'export async function begin(ctx) { await ctx.spawnActorAsync("Cold"); ctx.$setVariable("continued", true); }',
        entryPoints: [{ name: "begin", event: "onBeginPlay", isAsync: true }] }]);
      runtime.realizePlayWorld(); runtime.start();
      const request = commands.find(command => command.type === "assetPreload");
      if (request?.type !== "assetPreload") throw new Error("missing class preload");
      expect(runtime.executeConsoleCommand('destroyactor "actor"').success).toBe(true);
      runtime.notifyAssetPreloadResult({ preloadId: request.preloadId, success: true });
      await flush();
      expect(runtime.getWorld().getActors()).toEqual([]);
      expect(commands.filter(command => command.type === "diagnostic")).toEqual([]);
    } finally { runtime.stop(); }
  });

  it("queues ready-scene Begin Play and audio callbacks until the user hold clears", async () => {
    const runtime = makeRuntime({ deferSceneModelsReady: true,
      playScene: { ...createDefaultScene(), actors: [createActor("actor", "Actor", { classId: "Listener", components: [
        { id: "audio", classId: "AudioComponent", properties: {} },
      ] })] } });
    try {
      await runtime.loadScripts([{ classId: "Listener", parentClassId: "Actor", assetGuid: "listener", anchors: [],
        source: 'export function begin(ctx) { ctx.self.setVariable("began", true); }\nexport function audio(ctx) { ctx.self.setVariable("heard", true); }',
        entryPoints: [{ name: "begin", event: "onBeginPlay", isAsync: false }, { name: "audio", event: "onAudioFinished", componentId: "audio", isAsync: false }] }]);
      runtime.pause(); runtime.realizePlayWorld(); runtime.start();
      runtime.notifySceneModelsReady("root", 1);
      runtime.applyAudioVoiceEnded({ type: "audioVoiceEnded", voiceId: "audio" });
      const actor = runtime.getWorld().findActor("actor")!;
      expect(actor.getVariable("began")).toBeUndefined(); expect(actor.getVariable("heard")).toBeUndefined();
      runtime.resume();
      expect(actor.getVariable("began")).toBe(true); expect(actor.getVariable("heard")).toBe(true);
      expect(runtime.getWorld().clock.tickIndex).toBe(0);
    } finally { runtime.stop(); }
  });
});
