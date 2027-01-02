import { describe, expect, it, vi } from "vitest";
import { createActor, createDefaultScene } from "@haptic/core";
import type { CommandMessage } from "@haptic/bridge";
import { Actor } from "@haptic/object-model";
import { createInProcessRuntime } from "./driver";
import type { RuntimeDriverOptions } from "./driver-types";
import { ScriptHost, type CompiledScript, type ScriptHostServices } from "./script-host";

const flush = async () => { for (let index = 0; index < 12; index++) await Promise.resolve(); };

function loader(source: string): CompiledScript {
  return { classId: "Loader", parentClassId: "Actor", assetGuid: "loader-script", anchors: [], source,
    entryPoints: [{ name: "begin", event: "onBeginPlay", isAsync: true }] };
}

/** One Loader actor whose Begin Play runs `source`; the Class catalog makes the host demand-driven. */
async function start(source: string, classAssetGuids: Record<string, string> = {}, options: Partial<RuntimeDriverOptions> = {}) {
  const commands: CommandMessage[] = [];
  const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, sessionGeneration: 1,
    playScene: { ...createDefaultScene(), actors: [createActor("actor", "Actor", { classId: "Loader" })] }, playSceneGuid: "root",
    classAssetGuids: { Loader: "loader-script", ...classAssetGuids }, onCommand: command => commands.push(command), ...options });
  await runtime.loadScripts([loader(source)]);
  await runtime.realizePlayWorld();
  runtime.start();
  return { runtime, commands, world: runtime.getWorld(), actor: runtime.getWorld().findActor("actor")! };
}

const requests = (commands: CommandMessage[]) => commands.flatMap(command => command.type === "assetPreload" ? [command] : []);
const releases = (commands: CommandMessage[]) => commands.flatMap(command => command.type === "assetPreloadRelease" ? [command.preloadId] : []);
const blocking = (commands: CommandMessage[]) => commands.flatMap(command => command.type === "simulationBlocking" ? [command.blocking] : []);

describe("script load handles in a running session", () => {
  it.each([true, false])("a blocking load holds gameplay ticks until its handle settles (success=%s), then continues with the result", async success => {
    const { runtime, commands, world, actor } = await start(`export async function begin(ctx) {
      const handle = ctx.requestAssetLoad(["cold"], { priority: "High" });
      const result = await ctx.waitForAssetLoad(handle, { blocking: true });
      ctx.$setVariable("settled", result.success ? "loaded" : result.errorMessage);
    }`);
    try {
      const [request] = requests(commands);
      expect(request).toMatchObject({ assetGuids: ["cold"], ownerId: "actor", priority: "gameplay" });
      expect(blocking(commands)).toEqual([true]);
      runtime.tick();
      expect(world.clock.tickIndex).toBe(0);
      runtime.notifyAssetPreloadResult({ preloadId: request!.preloadId, success, error: success ? undefined : "Missing cold" });
      await flush();
      expect(actor.getVariable("settled")).toBe(success ? "loaded" : "Missing cold");
      expect(blocking(commands)).toEqual([true, false]);
      runtime.tick();
      expect(world.clock.tickIndex).toBe(1);
    } finally { runtime.stop(); }
  });

  it("a blocking wait on a handle that has already settled never pauses the simulation", async () => {
    const { runtime, commands, actor } = await start(`export async function begin(ctx) {
      const empty = await ctx.waitForAssetLoad(ctx.requestAssetLoad([]), { blocking: true });
      const unknown = await ctx.waitForAssetLoad("never-requested", { blocking: true });
      ctx.$setVariable("settled", [empty.success, unknown.success]);
    }`);
    try {
      await vi.waitFor(() => expect(actor.getVariable("settled")).toEqual([true, false]));
      expect(blocking(commands)).toEqual([]);
      expect(requests(commands)).toEqual([]);
    } finally { runtime.stop(); }
  });

  it("a missing Assets array loads nothing, as an empty one does", async () => {
    const { runtime, commands, actor } = await start(`export async function begin(ctx) {
      const results = [await ctx.waitForAssetLoad(ctx.requestAssetLoad(null)), await ctx.waitForAssetLoad(ctx.requestAssetLoad(undefined))];
      ctx.$setVariable("settled", results.map((result) => result.success));
    }`);
    try {
      await vi.waitFor(() => expect(actor.getVariable("settled")).toEqual([true, true]));
      expect(requests(commands)).toEqual([]);
    } finally { runtime.stop(); }
  });

  it("an asynchronous wait leaves gameplay running and never holds the simulation", async () => {
    const { runtime, commands, world, actor } = await start(`export async function begin(ctx) {
      const result = await ctx.waitForAssetLoad(ctx.requestAssetLoad(["cold"]));
      ctx.$setVariable("settled", result.success);
    }`);
    try {
      const [request] = requests(commands);
      expect(request).toMatchObject({ priority: "preload" });
      runtime.tick();
      expect(world.clock.tickIndex).toBe(1);
      runtime.notifyAssetPreloadResult({ preloadId: request!.preloadId, success: true });
      await flush();
      expect(actor.getVariable("settled")).toBe(true);
      expect(blocking(commands)).toEqual([]);
    } finally { runtime.stop(); }
  });

  it("releases a destroyed owner's handles and abandons its wait, while session-wide handles last until Stop", async () => {
    const { runtime, commands, actor } = await start(`export async function begin(ctx) {
      ctx.$setVariable("owned", ctx.requestAssetLoad(["tree"]));
      ctx.$setVariable("session", ctx.requestAssetLoad(["font"], { sessionWide: true }));
      await ctx.waitForAssetLoad(ctx.$getVariable("owned"));
      ctx.$setVariable("continued", true);
    }`);
    try {
      const [tree, font] = requests(commands);
      expect(font).toMatchObject({ assetGuids: ["font"], ownerId: "session" });
      expect(runtime.executeConsoleCommand('destroyactor "actor"').success).toBe(true);
      await flush();
      expect(releases(commands)).toEqual([tree!.preloadId]);
      expect(actor.getVariable("continued")).toBeUndefined();
      runtime.stop();
      expect(releases(commands)).toEqual([tree!.preloadId, font!.preloadId]);
    } finally { runtime.stop(); }
  });

  it("releases the load handles of a created object once nothing references it", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, sessionGeneration: 1,
      playScene: { ...createDefaultScene(), actors: [createActor("actor", "Actor", { classId: "Loader" })] }, playSceneGuid: "root",
      classAssetGuids: { Loader: "loader-script", Crate: "crate-script" }, onCommand: command => commands.push(command) });
    await runtime.loadScripts([
      { classId: "Loader", parentClassId: "Actor", assetGuid: "loader-script", anchors: [],
        source: `export function begin(ctx) { ctx.createObject("Crate"); ctx.collectGarbage(); }`,
        entryPoints: [{ name: "begin", event: "onBeginPlay", isAsync: false }] },
      { classId: "Crate", parentClassId: "Object", assetGuid: "crate-script", anchors: [],
        source: `export function init(ctx) { ctx.requestAssetLoad(["tree"]); }`,
        entryPoints: [{ name: "init", event: "onInit", isAsync: false }] },
    ]);
    await runtime.realizePlayWorld();
    runtime.start();
    try {
      const [tree] = requests(commands);
      expect(tree).toMatchObject({ assetGuids: ["tree"] });
      expect(releases(commands)).toEqual([]);
      // The requested pass runs at the end of the next tick and finds the Crate unreachable.
      runtime.tick();
      expect(releases(commands)).toEqual([tree!.preloadId]);
    } finally { runtime.stop(); }
  });

  it("Unload Asset releases the caller's handle that includes the asset and Release drops one handle", async () => {
    const { runtime, commands, actor } = await start(`export async function begin(ctx) {
      const both = ctx.requestAssetLoad(["tree", "rock"]);
      const rock = ctx.requestAssetLoad(["rock"]);
      const extra = ctx.requestAssetLoad(["bush"]);
      ctx.unloadAsset("tree");
      ctx.releaseAssetLoad(extra);
      ctx.$setVariable("states", [both, rock, extra].map(handle => ctx.getAssetLoadHandleState(handle)));
    }`);
    try {
      const [both, , extra] = requests(commands);
      expect(releases(commands)).toEqual([both!.preloadId, extra!.preloadId]);
      expect(actor.getVariable("states")).toEqual(["Released", "Loading", "Released"]);
    } finally { runtime.stop(); }
  });

  it("a spawn prepares a cold Class at High priority, holding gameplay ticks until it is prepared, then spawns it", async () => {
    const { runtime, commands, world, actor } = await start(`export async function begin(ctx) {
      const boss = await ctx.spawnActorAsync("Boss");
      ctx.$setVariable("spawned", boss ? boss.classId : "none");
    }`, { Boss: "boss-class" });
    try {
      const [request] = requests(commands);
      expect(request).toMatchObject({ assetGuids: ["boss-class"], ownerId: "actor", priority: "gameplay" });
      runtime.tick();
      expect(world.clock.tickIndex).toBe(0);
      await runtime.loadScripts([{ classId: "Boss", parentClassId: "Actor", assetGuid: "boss-class", anchors: [], source: "", entryPoints: [] }]);
      runtime.setAssetLoadStates([{ guid: "boss-class", state: "ready" }]);
      runtime.notifyAssetPreloadResult({ preloadId: request!.preloadId, success: true });
      await vi.waitFor(() => expect(actor.getVariable("spawned")).toBe("Boss"));
      expect(blocking(commands)).toEqual([true, false]);
    } finally { runtime.stop(); }
  });

  it("spawns a prepared Class in the caller's stack, holding nothing, and the actor holds its own Class load", async () => {
    // The scene's Loader waits; a Loader spawned once Boss is prepared spawns it at once.
    const { runtime, commands, world } = await start(`export function begin(ctx) {
      if (ctx.self.guid === "actor") return;
      const boss = ctx.spawnActorAsync("Boss");
      ctx.$setVariable("spawned", boss && typeof boss.then !== "function" ? boss.guid : "waiting");
    }`, { Boss: "boss-class" });
    try {
      await runtime.loadScripts([{ classId: "Boss", parentClassId: "Actor", assetGuid: "boss-class", anchors: [], source: "", entryPoints: [] }]);
      runtime.setAssetLoadStates([{ guid: "boss-class", state: "ready" }, { guid: "loader-script", state: "ready" }]);
      commands.length = 0;
      const spawner = runtime.spawnScriptedActor({ classId: "Loader" })!;
      await vi.waitFor(() => expect(spawner.getVariable("spawned")).toBeTypeOf("string"));
      const guid = spawner.getVariable("spawned") as string;
      expect(world.findActor(guid)?.classId).toBe("Boss");
      expect(blocking(commands)).toEqual([]);
      expect(requests(commands).filter((request) => request.assetGuids.includes("boss-class")))
        .toMatchObject([{ assetGuids: ["boss-class"], ownerId: guid }]);
    } finally { runtime.stop(); }
  });

  it("spawns a Class it has loaded again and again, in the caller's stack, without asking the host to load it again", async () => {
    // The spawner of a small game: Load Class (Async), then Spawn Actor and Load Class (Async) on every round.
    const { runtime, commands, world, actor } = await start(`export async function begin(ctx) {
      const rounds = [];
      for (let round = 0; round < 5; round++) {
        const loaded = await ctx.waitForAssetLoad(ctx.requestClassLoad("Item"));
        const item = ctx.spawnActorAsync("Item");
        rounds.push(loaded.success && item && typeof item.then !== "function" ? "spawned" : "waited");
        ctx.destroyActor(item);
      }
      ctx.$setVariable("rounds", rounds);
    }`, { Item: "item-class" });
    try {
      const [request] = requests(commands);
      expect(request).toMatchObject({ assetGuids: ["item-class"], ownerId: "actor" });
      await runtime.loadScripts([{ classId: "Item", parentClassId: "Actor", assetGuid: "item-class", anchors: [], source: "", entryPoints: [] }]);
      runtime.setAssetLoadStates([{ guid: "item-class", state: "ready" }]);
      runtime.notifyAssetPreloadResult({ preloadId: request!.preloadId, success: true });
      await vi.waitFor(() => expect(actor.getVariable("rounds")).toEqual(Array(5).fill("spawned")));
      world.flushPending();
      expect(world.getActors().map(entry => entry.classId)).toEqual(["Loader"]);
      expect(requests(commands)).toHaveLength(1);
      expect(blocking(commands)).toEqual([]);
      // The spawner's handles still hold the Class; Stop releases the one host request.
      expect(releases(commands)).toEqual([]);
      runtime.stop();
      expect(releases(commands)).toEqual([request!.preloadId]);
    } finally { runtime.stop(); }
  });

  it("loads a Class through its asset so the synchronous spawn accepts it, and fails an unknown Class at once", async () => {
    const { runtime, commands, world, actor } = await start(`export async function begin(ctx) {
      const handle = ctx.requestClassLoad("Boss");
      try { ctx.spawnActor("Boss"); } catch (error) { ctx.$setVariable("early", error.message); }
      ctx.$setVariable("result", (await ctx.waitForAssetLoad(handle)).success);
      ctx.$setVariable("late", ctx.spawnActor("Boss") ? "spawned" : "none");
      const missing = ctx.requestClassLoad("Nowhere");
      ctx.$setVariable("missing", [ctx.getAssetLoadHandleState(missing), (await ctx.waitForAssetLoad(missing)).errorMessage]);
      ctx.$setVariable("engine", ctx.getAssetLoadHandleState(ctx.requestClassLoad("Actor")));
    }`, { Boss: "boss-class" });
    try {
      const [request] = requests(commands);
      expect(request).toMatchObject({ assetGuids: ["boss-class"], ownerId: "actor" });
      expect(String(actor.getVariable("early"))).toContain("Load Class (Async)");
      await runtime.loadScripts([{ classId: "Boss", parentClassId: "Actor", assetGuid: "boss-class", anchors: [], source: "", entryPoints: [] }]);
      runtime.setAssetLoadStates([{ guid: "boss-class", state: "ready" }]);
      runtime.notifyAssetPreloadResult({ preloadId: request!.preloadId, success: true });
      await vi.waitFor(() => expect(actor.getVariable("engine")).toBe("Loaded"));
      expect(actor.getVariable("result")).toBe(true);
      expect(actor.getVariable("late")).toBe("spawned");
      expect(world.getActors().map(entry => entry.classId)).toEqual(["Loader", "Boss"]);
      expect(actor.getVariable("missing")).toEqual(["Failed", "Class Nowhere is missing from the asset catalog; choose a Class from this project"]);
      expect(actor.getVariable("engine")).toBe("Loaded");
      expect(requests(commands)).toHaveLength(1);
    } finally { runtime.stop(); }
  });

  it("a Scene that Play enters by its name brings the Classes it refers to, through others and their parents, and no others", async () => {
    const entry = (guid: string, type: string, dependencies: string[] = [], parentClass?: string) => ({ guid, name: guid, type, path: `assets/${guid}.hasset`, dependencies, requiredDependencies: [], ...(parentClass ? { parentClass } : {}) });
    const { runtime, commands } = await start("export async function begin() {}", { Bat: "bat", Cave: "roost", Wing: "wing", Crate: "crate" }, {
      assetCatalog: [entry("loader-script", "Class")], unpackagedAssetCatalog: [entry("cave", "Scene", ["roost", "gone"]), entry("roost", "Class", ["bat"]), entry("bat", "Class", ["cave"], "Wing"), entry("wing", "Class"), entry("crate", "Class")],
      acquireScene: async () => ({ scene: { ...createDefaultScene(), actors: [createActor("bats", "Bats", { classId: "Actor" })] }, release: () => {} }),
    });
    try {
      const known = () => ["Bat", "Cave", "Wing", "Crate"].filter((classId) => (runtime as unknown as { scriptRuntime: { classAssetGuid(id: string): string | undefined } }).scriptRuntime.classAssetGuid(classId));
      expect(known()).toEqual([]);
      await runtime.changeSceneAsync("cave");
      expect(known()).toEqual(["Bat", "Cave", "Wing"]);
      expect(commands.filter((command) => command.type === "diagnostic")).toEqual([]);
    } finally { runtime.stop(); }
  });

  it("a Class of the project that the game's asset catalog does not hold is missing, as in a package, and asks the host for nothing", async () => {
    const { runtime, commands, actor } = await start(`export async function begin(ctx) {
      const told = async (run) => { try { return String(await run()); } catch (error) { return error.message; } };
      ctx.$setVariable("told", [await told(() => ctx.spawnActorAsync("Crate")), await told(() => ctx.beginDeferredSpawnActorAsync("Crate")),
        (await ctx.waitForAssetLoad(ctx.requestClassLoad("Crate"))).errorMessage]);
    }`, { Crate: "crate-script" }, { assetCatalog: [{ guid: "loader-script", name: "Loader", type: "Class", path: "assets/Loader.hasset", dependencies: [], requiredDependencies: [] }] });
    try {
      const missing = "Class Crate is missing from the asset catalog";
      await vi.waitFor(() => expect(actor.getVariable("told")).toEqual([missing, missing, `${missing}; choose a Class from this project`]));
      expect(requests(commands)).toEqual([]);
    } finally { runtime.stop(); }
  });
});

describe("a load that fails in the project", () => {
  const diagnostics = (commands: CommandMessage[]) => commands.flatMap(command => command.type === "diagnostic"
    ? [{ code: command.code, message: command.message, assetGuid: command.assetGuid, graphId: command.graphId, nodeId: command.nodeId }] : []);
  const WIDGET = { assetGuid: "assets/Widget.class.hasset", graphId: "graph:assets/Widget.class.hasset" };
  const staleCall = { code: "member.missing_function", message: 'Class "Widget" does not compile. Widget no longer has the function Go.', ...WIDGET, nodeId: "call-go" };
  const staleVariable = { code: "member.missing_variable", message: 'Class "Widget" does not compile. Widget no longer has the variable Speed.', ...WIDGET, nodeId: "get-speed" };

  it("reports a Scene Layer that cannot be created at the node that does not compile, naming the layer, then each further error", async () => {
    const { runtime, commands } = await start(`export async function begin(ctx) { await ctx.createSceneLayerAsync("hud-layer", 0); }`);
    try {
      await vi.waitFor(() => expect(requests(commands)).toHaveLength(1));
      const [request] = requests(commands);
      expect(request!.assetGuids).toEqual(["hud-layer"]);
      runtime.notifyAssetPreloadResult({ preloadId: request!.preloadId, success: false, assetLabel: 'Scene Layer "HUD"',
        error: 'Class "Widget" does not compile. Widget no longer has the function Go. 1 more compile error.', sources: [staleCall, staleVariable] });
      await vi.waitFor(() => expect(diagnostics(commands)).toHaveLength(2));
      expect(diagnostics(commands)).toEqual([
        { code: "runtime.uncaught", ...WIDGET, nodeId: "call-go",
          message: 'Scene Layer "HUD" could not be created: Class "Widget" does not compile. Widget no longer has the function Go. 1 more compile error.' },
        staleVariable,
      ]);
    } finally { runtime.stop(); }
  });

  it("reports a Class that cannot be spawned at its cause, and as the runtime knows it when the host names nothing", async () => {
    const { runtime, commands } = await start(`export async function begin(ctx) {
      try { await ctx.spawnActorAsync("Boss"); } catch (error) { ctx.$setVariable("first", error.message); }
      await ctx.spawnActorAsync("Boss");
    }`, { Boss: "boss-class" });
    try {
      const [first] = requests(commands);
      runtime.notifyAssetPreloadResult({ preloadId: first!.preloadId, success: false, assetLabel: 'Class "Boss"', error: "Storage is offline" });
      await vi.waitFor(() => expect(requests(commands)).toHaveLength(2));
      expect(runtime.getWorld().findActor("actor")!.getVariable("first")).toBe('Class "Boss" could not be spawned: Storage is offline');
      runtime.notifyAssetPreloadResult({ preloadId: requests(commands)[1]!.preloadId, success: false, error: staleCall.message, sources: [staleCall] });
      await vi.waitFor(() => expect(diagnostics(commands)).toHaveLength(1));
      expect(diagnostics(commands)).toEqual([{ code: "runtime.uncaught", ...WIDGET, nodeId: "call-go",
        message: 'Class Boss could not be spawned: Class "Widget" does not compile. Widget no longer has the function Go.' }]);
    } finally { runtime.stop(); }
  });
});

describe("script load handles without a host loader", () => {
  const services = (extra: Partial<ScriptHostServices> = {}): ScriptHostServices => ({
    log() {}, print() {}, destroyActor() {}, executeConsoleCommand: () => ({ success: true, output: "" }),
    delay: async () => {}, reportError() {}, ...extra });

  it("fails every load with an unavailable-host error instead of throwing", async () => {
    const ctx = new ScriptHost(services()).createContext(new Actor({ classId: "Hero", guid: "hero" }), 0, 0);
    const handle = ctx.requestAssetLoad(["texture"]);
    expect(ctx.getAssetLoadHandleState(handle)).toBe("Failed");
    expect(ctx.getAssetLoadHandleProgress(handle)).toBe(0);
    expect(await ctx.waitForAssetLoad(handle, { blocking: true })).toEqual({ success: false, errorMessage: "Asset loading is unavailable in this host" });
    expect(await ctx.waitForAssetLoad(ctx.requestClassLoad("Boss"))).toMatchObject({ success: false });
  });

  it.each([
    ["ready", "Loaded"], ["loading", "Loading"], ["failed", "Failed"], ["unloaded", "Unloaded"], [undefined, "Unloaded"],
  ] as const)("reads a host-published %s asset as %s", (published, expected) => {
    const ctx = new ScriptHost(services({ getAssetLoadState: () => published as never })).createContext(new Actor({ classId: "Hero", guid: "hero" }), 0, 0);
    expect(ctx.getAssetLoadState("asset")).toBe(expected);
  });
});
