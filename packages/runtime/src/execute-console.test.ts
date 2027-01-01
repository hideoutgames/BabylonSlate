import { describe, expect, it } from "vitest";
import { GameInstance } from "@haptic/object-model";
import { createActor, createDefaultScene } from "@haptic/core";
import type { CommandMessage } from "@haptic/bridge";
import type { GraphEdge, GraphNode, LogicGraph } from "@haptic/scripting";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { createInProcessRuntime } from "./driver";
import { compileClassScript, graphNode, startGraphScenario, wire } from "./testing/graph-scenario";

describe("RuntimeDriver.executeConsoleCommand", () => {
  it("registers command metadata without loading source and prepares only the invoked Class", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true,
      classAssetGuids: { Heal: "heal-class", Unused: "unused-class" },
      consoleCommands: [{ classId: "Heal", assetGuid: "heal-class", name: "heal", description: "Heal", category: "game", parameters: [{ name: "amount", type: "int" }] }],
      onCommand: command => commands.push(command),
    });
    try {
      expect(runtime.listConsoleCommands().some(command => command.name === "heal")).toBe(true);
      expect(runtime.executeConsoleCommand("help").output).toContain("heal");
      expect(commands.some(command => command.type === "assetPreload")).toBe(false);
      expect(runtime.executeConsoleCommand("heal 4").output).toContain("executeConsoleCommandAsync");
      const operation = runtime.executeConsoleCommandAsync("heal 4");
      const request = commands.find(command => command.type === "assetPreload");
      if (request?.type !== "assetPreload") throw new Error("Expected on-demand command acquisition");
      expect(request.assetGuids).toEqual(["heal-class"]);
      await runtime.loadScripts([{ assetGuid: "heal-class", classId: "Heal", parentClassId: "DebugCommand", anchors: [],
        entryPoints: [{ name: "onCommandRun", event: "onCommandRun", isAsync: true }],
        source: 'export async function onCommandRun(ctx) { await Promise.resolve(); ctx.reportCommand(true, "healed " + ctx.args.amount); }',
      }]);
      runtime.setAssetLoadStates([{ guid: "heal-class", state: "ready" }]);
      runtime.notifyAssetPreloadResult({ preloadId: request.preloadId, success: true });
      expect(await operation).toEqual({ success: true, output: "healed 4" });
      expect(commands.at(-1)).toEqual({ type: "assetPreloadRelease", preloadId: request.preloadId });
    } finally { runtime.stop(); }
  });

  it("settles a cold console invocation when its session stops", async () => {
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true,
      classAssetGuids: { Cold: "cold" }, consoleCommands: [{ classId: "Cold", assetGuid: "cold", name: "cold", description: "", category: "game", parameters: [] }],
    });
    const operation = runtime.executeConsoleCommandAsync("cold");
    runtime.stop();
    expect(await operation).toMatchObject({ success: false });
  });

  it.each([
    ["its Class loads", "cold", false],
    ["it runs", "cold", true],
    ["it is quit, which stops the session itself", "quit", false],
  ])("ends the graph that waits for a command quietly when Play stops while %s", async (_when, command, loaded) => {
    const registry = createDefaultNodeRegistry();
    // The caller is the Game Instance, which Stop does not destroy as it does the Scene's actors.
    const caller = compileClassScript({ registry, classId: "Caller", parentClassId: "GameInstance", graph: {
      id: "caller",
      kind: "event",
      nodes: [
        graphNode(registry, "init", "flow.event.init"),
        graphNode(registry, "run", "debug.executeConsoleCommand", { "default:command": command }),
        graphNode(registry, "completed", "debug.printString", { "default:inString": "completed" }),
        graphNode(registry, "failed", "debug.assert", { "default:condition": false, "default:message": "failed" }),
      ],
      edges: [
        wire("init", "execOut", "run", "execIn"),
        wire("run", "completed", "completed", "execIn"),
        wire("run", "failed", "failed", "execIn"),
      ],
    } });
    const cold = { assetGuid: "cold.class", classId: "Cold", parentClassId: "DebugCommand", anchors: [],
      entryPoints: [{ name: "onCommandRun", event: "onCommandRun", isAsync: true }],
      source: 'export async function onCommandRun(ctx) { ctx.log("log", "Cold", "running"); await ctx.delay(60); ctx.log("log", "Cold", "ran on"); }' };
    const { runtime, commands, tick } = await startGraphScenario({
      scripts: loaded ? [caller, cold] : [caller],
      runtime: { gameInstanceClass: "Caller", classAssetGuids: { Cold: "cold.class" },
        consoleCommands: [{ classId: "Cold", assetGuid: "cold.class", name: "cold", description: "", category: "game", parameters: [] }] },
    });
    const logs = () => commands.flatMap((entry) => entry.type === "log" || entry.type === "print" || entry.type === "diagnostic" ? [entry.message] : []);
    if (command === "cold") {
      const request = commands.find((entry) => entry.type === "assetPreload");
      if (request?.type !== "assetPreload") throw new Error("Expected the command to load its Class");
      if (loaded) {
        runtime.setAssetLoadStates([{ guid: "cold.class", state: "ready" }]);
        runtime.notifyAssetPreloadResult({ preloadId: request.preloadId, success: true });
        await tick();
      }
      expect(logs()).toEqual(loaded ? ["running"] : []);
      runtime.stop();
    }
    const stoppedAt = commands.length;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(runtime.executeConsoleCommand("help")).toEqual({ success: false, output: "The runtime session has ended" });
    expect(logs()).toEqual(loaded ? ["running"] : []);
    // Its Class is let go within the Stop; nothing is sent afterwards.
    if (command === "cold") expect(commands.filter((entry) => entry.type === "assetPreloadRelease")).toHaveLength(1);
    expect(commands.slice(stoppedAt)).toEqual([]);
  });

  it("refuses synchronous and asynchronous commands alike once the session stopped", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true,
      onCommand: command => commands.push(command) });
    runtime.stop();
    commands.length = 0;
    const refusal = { success: false, output: "The runtime session has ended" };
    expect(runtime.executeConsoleCommand("showfps")).toEqual(refusal);
    expect(runtime.executeConsoleCommand("slomo 2")).toEqual(refusal);
    expect(await runtime.executeConsoleCommandAsync("showfps")).toEqual(refusal);
    expect(commands).toEqual([]);
  });

  it("does not send renderer work for repeated quality presets, values or resets", () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1,
      preferSoftwarePhysics: true, onCommand: (command) => commands.push(command) });
    try {
      for (const line of ["quality low", "quality resolution scale 0.5", "quality shadows reset", "quality reset"])
        for (let repeat = 0; repeat < 20; repeat++)
          expect(runtime.executeConsoleCommand(line).success).toBe(true);
      expect(commands.filter((command) => command.type === "setScalability")).toHaveLength(4);
      expect(commands.at(-1)).toMatchObject({ type: "setScalability", transaction: { overrides: {} } });
      // Back to the Scalability the session started with: here the default, Medium.
      expect(runtime.executeConsoleCommand("quality resolution").output).toBe("quality resolution medium\n  scale            0.85\n  pixelArtSamples  3");
    } finally { runtime.stop(); }
  });
  it("takes every setting the quality tables print by a name of their own: Pixel Art's samples, as the console page lists them", () => {
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, onCommand: () => {} });
    try {
      expect(runtime.executeConsoleCommand("quality resolution pixelArtSamples 4")).toEqual({
        success: true, output: "quality resolution custom (from medium)\n  scale            0.85\n  pixelArtSamples  4" });
      expect(runtime.executeConsoleCommand("quality resolution pixelArtSamples 5").success).toBe(false);
    } finally { runtime.stop(); }
  });
  it.each([0, -1])("follows the display by default and for framecap %s", (cap) => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      preferSoftwarePhysics: true,
      onCommand: (command) => commands.push(command),
    });
    try {
      // The default already follows the display, so asking for it changes nothing.
      expect(runtime.executeConsoleCommand("framecap").output).toBe("framecap 0 (display refresh rate)");
      expect(runtime.executeConsoleCommand(`framecap ${cap}`).output).toBe("framecap 0 (display refresh rate)");
      expect(runtime.getScalability().requested.frameCap).toBe(0);
      expect(commands.filter((command) => command.type === "setScalability")).toHaveLength(0);
      // From an explicit cap, back to the display.
      expect(runtime.executeConsoleCommand("framecap 30").output).toBe("framecap 30");
      expect(runtime.executeConsoleCommand(`framecap ${cap}`).output).toBe("framecap 0 (display refresh rate)");
      expect(commands.filter((command) => command.type === "setScalability").map((command) =>
        (command as Extract<CommandMessage, { type: "setScalability" }>).transaction.settings.frameCap)).toEqual([30, 0]);
    } finally {
      runtime.stop();
    }
  });

  it("possesses a live camera and destroys it while paused through debug commands", () => {
    const commands: CommandMessage[] = [];
    const scene = createDefaultScene();
    scene.actors = [createActor("cam", "Camera", {
      components: [
        { id: "cam-component", classId: "CameraComponent", properties: {} },
        { id: "audio", classId: "AudioComponent", properties: {} },
        { id: "particle", classId: "ParticleComponent", properties: {} },
      ],
    })];
    const runtime = createInProcessRuntime({ seed: 1,
      playScene: scene, preferSoftwarePhysics: true, onCommand: (command) => commands.push(command) });
    runtime.realizePlayWorld();
    runtime.start();
    const world = runtime.getWorld();
    runtime.tick();
    runtime.pause();
    const pausedTick = world.clock.tickIndex;
    commands.length = 0;
    // It names the actor as it was asked for, not by its guid.
    expect(runtime.executeConsoleCommand('possess "Camera"')).toEqual({ success: true, output: "possessed Camera" });
    expect(commands).toContainEqual({ type: "setFreeCam", enabled: false });
    expect(commands).toContainEqual({ type: "possessCamera", slotId: 0 });
    expect(runtime.executeConsoleCommand('destroyactor "cam"')).toEqual({ success: true, output: "destroyed Camera" });
    expect(runtime.inspectWorld().nodes.some((node) => node.id === "cam")).toBe(false);
    expect(commands).toContainEqual(expect.objectContaining({ type: "despawn", slotId: 0, actorGuid: "cam" }));
    expect(commands).toContainEqual({ type: "stopSound", voiceId: "audio" });
    expect(commands).toContainEqual({ type: "assignParticle", slotId: 0, actorGuid: "cam",
      componentId: "particle", particleSystemGuid: null });
    expect(scene.actors).toHaveLength(1);
    runtime.tick();
    expect(world.clock.tickIndex).toBe(pausedTick);
    expect(runtime.executeConsoleCommand('destroyactor "cam"').success).toBe(false);
    runtime.stop();
  });

  it("adds the guid of an actor whose name another live actor has", () => {
    const scene = createDefaultScene();
    scene.actors = ["camera-a", "camera-b"].map((id) => createActor(id, "Camera", {
      components: [{ id: `${id}-lens`, classId: "CameraComponent", properties: {} }],
    }));
    const runtime = createInProcessRuntime({ seed: 1, playScene: scene, preferSoftwarePhysics: true, onCommand: () => {} });
    runtime.realizePlayWorld();
    runtime.start();
    runtime.tick();
    expect(runtime.executeConsoleCommand('possess "camera-b"').output).toBe("possessed Camera (camera-b)");
    expect(runtime.executeConsoleCommand('destroyactor "camera-b"').output).toBe("destroyed Camera (camera-b)");
    expect(runtime.executeConsoleCommand('possess "Camera"').output).toBe("possessed Camera");
    runtime.stop();
  });

  it("defers console destruction invoked inside a tick until actor callbacks finish", () => {
    const events: string[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      preferSoftwarePhysics: true,
    });
    const world = runtime.getWorld();
    const actor = world.createActor({
      guid: "actor",
      classId: "Actor",
      hooks: {
        onTick: () => {
          expect(runtime.executeConsoleCommand("destroyactor actor").success).toBe(true);
          events.push("tick returned");
        },
        onDestroyed: () => events.push("destroyed"),
      },
    });
    world.spawnActorNow(actor);
    runtime.start();
    runtime.tick();
    expect(events).toEqual(["tick returned", "destroyed"]);
    expect(world.getActors()).toHaveLength(0);
    runtime.stop();
  });

  it("projects the cursor from the Layer Camera after the possessed actor's slot is reused", async () => {
    const commands: CommandMessage[] = [];
    const scene = createDefaultScene();
    scene.settings.defaultCameraActorId = "fallback";
    scene.actors = [
      createActor("selected", "Selected", {
        transform: { position: [2000, 0, -1000], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
        components: [{ id: "selected-camera", classId: "CameraComponent", properties: {} }],
      }),
      createActor("fallback", "Fallback", {
        transform: { position: [300, 0, -1000], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
        components: [{ id: "fallback-camera", classId: "CameraComponent", properties: {} }],
      }),
    ];
    const runtime = createInProcessRuntime({ seed: 1,
      playScene: scene, preferSoftwarePhysics: true, onCommand: (command) => commands.push(command) });
    try {
      await runtime.loadScripts([{
        assetGuid: "probe-script",
        classId: "Probe",
        parentClassId: "Actor",
        source: 'export function onTick(ctx) { ctx.projectCursorToScene("Default", { drawDebug: true }); }',
        anchors: [],
        entryPoints: [{ name: "onTick", event: "onTick", isAsync: false }],
      }]);
      runtime.realizePlayWorld();
      runtime.spawnScriptedActor({ classId: "Probe" });
      runtime.start();
      expect(runtime.executeConsoleCommand("possess selected").success).toBe(true);
      runtime.tick();
      expect(commands.some((command) => command.type === "debugDraw" &&
        command.kind === "line" && command.start !== undefined && command.start.x > 1900)).toBe(true);
      runtime.pause();
      expect(runtime.executeConsoleCommand("destroyactor selected").success).toBe(true);
      const replacement = runtime.spawnScriptedActor({ classId: "Probe" })!;
      expect(commands).toContainEqual(expect.objectContaining({
        type: "spawn", actorGuid: replacement.guid, slotId: 0,
      }));
      commands.length = 0;
      runtime.resume();
      runtime.tick();
      // Losing the possessed actor returns the view to the Scene's Layer Camera, not to the Default Camera
      // it replaced, and never to the actor that now holds the old slot. The Layer Camera's ray is a 2D view's: it starts
      // at the far end of the supported Z-Order range (`TWO_D_Z_ORDER_LIMIT`), behind the camera itself, which no
      // perspective camera's ray does.
      expect(commands.some((command) => command.type === "debugDraw" &&
        command.kind === "line" && command.start !== undefined && command.start.z === -1_000_000)).toBe(true);
    } finally {
      runtime.stop();
    }
  });

  it("rejects ambiguous names and actors without cameras", () => {
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true });
    runtime.start();
    for (const guid of ["a", "b"]) {
      const actor = runtime.getWorld().createActor({ guid, classId: "Actor", variables: { name: "Camera" } });
      runtime.getWorld().spawnActorNow(actor);
    }
    runtime.tick();
    expect(runtime.executeConsoleCommand('destroyactor "Camera"').success).toBe(false);
    expect(runtime.executeConsoleCommand('possess "a"').success).toBe(false);
    expect(runtime.executeConsoleCommand("possess").success).toBe(false);
    expect(runtime.executeConsoleCommand('destroyactor ""').success).toBe(false);
    expect(runtime.executeConsoleCommand('destroyactor "missing"').success).toBe(false);
    expect(runtime.getWorld().getActors()).toHaveLength(2);
    runtime.stop();
  });

  it("does not expose actor mutation commands without the debugger", () => {
    const runtime = createInProcessRuntime({ seed: 1,
      preferSoftwarePhysics: true, includeDebugCommands: false });
    expect(runtime.executeConsoleCommand("possess cam").success).toBe(false);
    expect(runtime.executeConsoleCommand("destroyactor cam").success).toBe(false);
    runtime.stop();
  });
  it("reports changescene to a name that is no Scene as a failure when Scenes load on demand", async () => {
    const commands: CommandMessage[] = [];
    const requested: string[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playSceneGuid: "level-1", playScene: createDefaultScene(),
      sceneGuidByKey: { "level-2": "level-2", Cave: "level-2" },
      acquireScene: async (guid) => {
        requested.push(guid);
        if (guid !== "level-2") throw new Error(`Play needs an asset that does not exist: ${guid}.`);
        return { scene: { ...createDefaultScene(), actors: [createActor("bat", "Bat")] }, release() {} };
      },
      onCommand: (command) => commands.push(command) });
    try {
      await runtime.realizePlayWorld();
      runtime.start();
      expect(runtime.executeConsoleCommand("changescene nowhere")).toEqual({ success: false, output: "unknown scene: nowhere" });
      await new Promise((resolve) => setTimeout(resolve, 0));
      // Nothing was requested, so nothing fails later and the game keeps running.
      expect(requested).toEqual([]);
      expect(commands.filter((command) => command.type === "diagnostic")).toEqual([]);
      expect(runtime.executeConsoleCommand("changescene Cave")).toEqual({ success: true, output: "changed scene to Cave" });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(runtime.getWorld().getActors().map((actor) => actor.guid)).toEqual(["bat"]);
    } finally { runtime.stop(); }
  });

  it("reports changescene to a scene outside the library as a failure", () => {
    let loaded: string | undefined;
    const runtime = createInProcessRuntime({
      seed: 1,
      preferSoftwarePhysics: true,
    });
    runtime.getWorld().setGameInstance(
      new GameInstance({
        classId: "GameInstance",
        guid: "gi",
        hooks: {
          onSceneFinishLoading: (_self, sceneName) => {
            loaded = sceneName;
          },
        },
      }),
    );
    expect(runtime.executeConsoleCommand("changescene other-level")).toEqual({
      success: false,
      output: "unknown scene: other-level",
    });
    expect(loaded).toBeUndefined();
    runtime.stop();
  });

  it("reports stripped debug commands when includeDebugCommands is false", () => {
    const runtime = createInProcessRuntime({
      seed: 1,
      preferSoftwarePhysics: true,
      includeDebugCommands: false,
    });
    expect(runtime.executeConsoleCommand("showfps")).toEqual({
      success: false,
      output: "debug command 'showfps' is not available in this build",
    });
    runtime.stop();
  });

  it("tells of the user's pause alone while the page is hidden, and of one a script asks for during a tick", () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, onCommand: (command) => commands.push(command) });
    const told = () => commands.splice(0).flatMap((command) => command.type === "sessionPaused" ? [command.paused] : []);
    runtime.start();
    runtime.executeConsoleCommand("pause");
    runtime.pause("lifecycle");
    runtime.executeConsoleCommand("resume");
    expect(told()).toEqual([true, false]);
    runtime.resume("lifecycle");
    runtime.getWorld().spawnActorNow(runtime.getWorld().createActor({
      guid: "pauser", classId: "Actor", hooks: { onTick: () => { runtime.executeConsoleCommand("pause"); } },
    }));
    const before = runtime.getWorld().clock.tickIndex;
    runtime.tick();
    expect(told()).toEqual([true]);
    runtime.tick();
    expect(runtime.getWorld().clock.tickIndex).toBe(before + 1);
    runtime.stop();
  });

  it("emits sessionPaused from pause and resume without treating overlay pause as a console command", () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      preferSoftwarePhysics: true,
      onCommand: (command) => commands.push(command),
    });
    runtime.start();
    runtime.pause();
    expect(commands.some((command) => command.type === "sessionPaused")).toBe(
      false,
    );
    expect(runtime.executeConsoleCommand("pause")).toEqual({
      success: true,
      output: "paused",
    });
    expect(
      commands.filter((command) => command.type === "sessionPaused"),
    ).toEqual([{ type: "sessionPaused", paused: true }]);
    commands.length = 0;
    expect(runtime.executeConsoleCommand("resume")).toEqual({
      success: true,
      output: "resumed",
    });
    expect(
      commands.filter((command) => command.type === "sessionPaused"),
    ).toEqual([{ type: "sessionPaused", paused: false }]);
    expect(runtime.executeConsoleCommand("unpause").output).toBe("resumed");
    runtime.stop();
  });

  it("tells the host when quit stops the session, and refuses every later command", () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      preferSoftwarePhysics: true,
      onCommand: (command) => commands.push(command),
    });
    runtime.start();
    expect(commands.some((command) => command.type === "sessionEnded")).toBe(false);
    expect(runtime.executeConsoleCommand("quit")).toEqual({ success: true, output: "quit" });
    expect(commands.filter((command) => command.type === "sessionEnded")).toEqual([{ type: "sessionEnded" }]);
    expect(runtime.executeConsoleCommand("help")).toEqual({ success: false, output: "The runtime session has ended" });
  });

  it("advances one tick from step while staying paused", () => {
    const runtime = createInProcessRuntime({
      seed: 1,
      preferSoftwarePhysics: true,
    });
    runtime.start();
    runtime.pause();
    const before = runtime.getWorld().clock.tickIndex;
    expect(runtime.executeConsoleCommand("step")).toEqual({
      success: true,
      output: "step",
    });
    expect(runtime.getWorld().clock.tickIndex).toBe(before + 1);
    runtime.tick();
    expect(runtime.getWorld().clock.tickIndex).toBe(before + 1);
    runtime.stop();
  });

  it("pauses after a step taken while the game runs, and says so to the host", () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, onCommand: (command) => commands.push(command) });
    runtime.start();
    try {
      const before = runtime.getWorld().clock.tickIndex;
      expect(runtime.executeConsoleCommand("step")).toEqual({ success: true, output: "step" });
      expect(runtime.getWorld().clock.tickIndex).toBe(before + 1);
      runtime.tick();
      expect(runtime.getWorld().clock.tickIndex).toBe(before + 1);
      expect(commands.filter((command) => command.type === "sessionPaused")).toEqual([{ type: "sessionPaused", paused: true }]);
    } finally { runtime.stop(); }
  });

  it("reports inspect of no actor, an ambiguous or differently cased name, or no name as a failure", () => {
    const scene = createDefaultScene();
    scene.actors = [createActor("a1", "Crate"), createActor("a2", "Crate"), createActor("hero", "Hero Ship")];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: scene });
    runtime.realizePlayWorld();
    runtime.start();
    try {
      expect(runtime.executeConsoleCommand("inspect ghost")).toEqual({ success: false, output: "no live actor matches 'ghost'" });
      expect(runtime.executeConsoleCommand("inspect Crate")).toEqual({ success: false, output: "actor name 'Crate' is ambiguous; use its GUID" });
      expect(runtime.executeConsoleCommand('inspect "hero ship"')).toEqual({ success: false, output: "no live actor matches 'hero ship'" });
      expect(runtime.executeConsoleCommand("inspect")).toEqual({ success: false, output: "an actor GUID or unique exact name is required" });
      const byName = runtime.executeConsoleCommand('inspect "Hero Ship"');
      expect(byName.success).toBe(true);
      expect(byName.output.split("\n")[0]).toBe("Hero Ship Actor hero");
      expect(runtime.executeConsoleCommand("inspect a2").output.split("\n")[0]).toBe("Crate Actor a2");
    } finally { runtime.stop(); }
  });

  it("prints the value of gpuload and framesinflight when it is left out, as it does for every command that sets one", () => {
    const runtime = createInProcessRuntime({ seed: 1 });
    const said = (line: string) => runtime.executeConsoleCommand(line).output;
    expect([said("gpuload"), said("framesinflight")]).toEqual(["gpuload 0", "framesinflight 2"]);
    for (const line of ["gpuload 8", "framesinflight off"]) runtime.executeConsoleCommand(line);
    expect([said("gpuload"), said("framesinflight")]).toEqual(["gpuload 8", "framesinflight off"]);
    runtime.stop();
  });

  it("says that no snapshot is recording instead of reporting one stopped", () => {
    const runtime = createInProcessRuntime({ seed: 1 });
    expect(runtime.executeConsoleCommand("snapshot stop")).toEqual({ success: false, output: "no snapshot is recording" });
    runtime.executeConsoleCommand("snapshot start");
    expect(runtime.executeConsoleCommand("snapshot start")).toEqual({ success: false, output: "snapshot already recording" });
    expect(runtime.executeConsoleCommand("snapshot stop")).toEqual({ success: true, output: "snapshot stopped" });
    runtime.stop();
  });

  it("refuses extra arguments instead of dropping them", () => {
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true });
    runtime.start();
    try {
      expect(runtime.executeConsoleCommand("slomo 0.5 2")).toEqual({ success: false, output: 'unexpected argument "2"' });
      expect(runtime.executeConsoleCommand("pause now")).toEqual({ success: false, output: 'unexpected argument "now"' });
      expect(runtime.executeConsoleCommand("possess Hero Ship")).toEqual({
        success: false,
        output: 'unexpected argument "Ship"; put a name with spaces in quotes: "Hero Ship"',
      });
      expect(runtime.executeConsoleCommand("slomo").output).toBe("slomo 1");
    } finally { runtime.stop(); }
  });

  it("resets the frame cap and the master volume to the session's own with reset", () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, includeDebugCommands: false, onCommand: (command) => commands.push(command) });
    try {
      expect(runtime.executeConsoleCommand("framecap 30").output).toBe("framecap 30");
      expect(runtime.executeConsoleCommand("framecap reset")).toEqual({ success: true, output: "framecap 0 (display refresh rate)" });
      expect(runtime.executeConsoleCommand("framecap").output).toBe("framecap 0 (display refresh rate)");
      expect(runtime.executeConsoleCommand("volume 0.5").output).toBe("volume 0.5");
      expect(runtime.executeConsoleCommand("volume reset")).toEqual({ success: true, output: "volume follows the Audio Mixer" });
      expect(runtime.executeConsoleCommand("volume").output).toBe("volume follows the Audio Mixer");
      expect(commands.filter((command) => command.type === "setGlobalVolume")).toEqual([
        { type: "setGlobalVolume", volume: 0.5 },
        { type: "setGlobalVolume", volume: null },
      ]);
    } finally { runtime.stop(); }
  });

  it("prints the master volume Set Global Volume set", async () => {
    const registry = createDefaultNodeRegistry();
    const nodes: GraphNode[] = [
      graphNode(registry, "begin", "flow.event.beginPlay"),
      graphNode(registry, "setVolume", "audio.setGlobalVolume", { "default:volume": 0.25 }),
      graphNode(registry, "query", "debug.executeConsoleCommand", { "default:command": "volume" }),
      graphNode(registry, "print", "debug.print"),
    ];
    const edges: GraphEdge[] = [
      wire("begin", "execOut", "setVolume", "execIn"),
      wire("setVolume", "execOut", "query", "execIn"),
      wire("query", "completed", "print", "execIn"),
      wire("query", "output", "print", "value"),
    ];
    const graph: LogicGraph = { id: "event-graph", kind: "event", nodes, edges };
    const scenario = await startGraphScenario({
      scripts: [compileClassScript({ registry, classId: "Probe", graph })],
      actors: [createActor("probe", "Probe", { classId: "Probe" })],
    });
    await scenario.tick(2);
    scenario.stop();
    expect(scenario.commands.flatMap((command) => command.type === "print" ? [command.message] : [])).toEqual(["volume 0.25"]);
  });

  it("emits apply commands for core setters and prints current with no args", () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      preferSoftwarePhysics: true,
      includeDebugCommands: false,
      onCommand: (command) => commands.push(command),
    });
    expect(runtime.executeConsoleCommand("volume 0.25")).toEqual({
      success: true,
      output: "volume 0.25",
    });
    expect(runtime.executeConsoleCommand("framecap 30")).toEqual({
      success: true,
      output: "framecap 30",
    });
    expect(runtime.executeConsoleCommand("quality low").success).toBe(true);
    expect(runtime.executeConsoleCommand("quality resolution scale 0.5").success).toBe(true);
    expect(commands.filter((command) => command.type === "setScalability")).toHaveLength(3);
    expect(commands.at(-1)).toMatchObject({ type: "setScalability", transaction: { overrides: { quality: { resolution: { scale: 0.5 } } } } });
    expect(runtime.executeConsoleCommand("quality resolution").output).toBe("quality resolution custom (from low)\n  scale            0.5\n  pixelArtSamples  2");
    expect(runtime.executeConsoleCommand("quality resolution scale 8").success).toBe(false);
    expect(commands.filter((command) => command.type === "setScalability")).toHaveLength(3);
    expect(runtime.executeConsoleCommand("volume").output).toBe("volume 0.25");
    expect(runtime.executeConsoleCommand("framecap").output).toBe("framecap 30");
    runtime.stop();
  });

  it("dispatches complete presets after manual lighting edits and reports Custom without resetting simulation", () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, includeDebugCommands: false, onCommand: (command) => commands.push(command) });
    runtime.executeConsoleCommand("quality ultra");
    runtime.executeConsoleCommand("quality shadows budget 16");
    expect(runtime.executeConsoleCommand("quality shadows").output).toContain("shadows custom");
    expect(runtime.executeConsoleCommand("quality lighting budget 3").success).toBe(true);
    expect(commands.at(-1)).toMatchObject({ type: "setScalability", transaction: { overrides: { quality: { lighting: { preset: "custom", maxLocalLights: 3 } }, shadows: { maxLocalLights: 16 } } } });
    runtime.executeConsoleCommand("quality shadows low");
    expect(commands.at(-1)).toMatchObject({ type: "setScalability", transaction: { overrides: { shadows: { preset: "low", profile: "low", maxLocalLights: 1, localLightMode: "auto" }, quality: { lighting: { maxLocalLights: 3 } } } } });
    expect(runtime.executeConsoleCommand("quality shadows").output).toContain("shadows low");
    runtime.stop();
  });

  it("scales script and physics tick dt by slomo and rejects out-of-range rates", () => {
    const dts: number[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      dt: 1 / 60,
      preferSoftwarePhysics: true,
    });
    runtime.start();
    const actor = runtime.getWorld().createActor({
      guid: "probe",
      classId: "Actor",
      hooks: {
        onTick: (_self, ctx) => {
          dts.push(ctx.dt);
        },
      },
    });
    runtime.getWorld().spawnActorNow(actor);
    runtime.tick();
    expect(dts.at(-1)).toBeCloseTo(1 / 60);
    expect(runtime.executeConsoleCommand("slomo 2")).toEqual({
      success: true,
      output: "slomo 2",
    });
    runtime.tick();
    expect(dts.at(-1)).toBeCloseTo(2 / 60);
    expect(runtime.getWorld().clock.dt).toBeCloseTo(2 / 60);
    expect(runtime.executeConsoleCommand("slomo").output).toBe("slomo 2");
    // Out-of-range rates are rejected and leave the current dilation alone.
    expect(runtime.executeConsoleCommand("slomo 99").success).toBe(false);
    expect(runtime.executeConsoleCommand("slomo -1").success).toBe(false);
    runtime.tick();
    expect(dts.at(-1)).toBeCloseTo(2 / 60);
    expect(runtime.executeConsoleCommand("slomo 8").output).toBe("slomo 8");
    runtime.tick();
    expect(dts.at(-1)).toBeCloseTo(8 / 60);
    runtime.stop();
  });

  it("sends the render host the time scale at start and on every change", () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true,
      onCommand: (command) => commands.push(command) });
    const scales = () => commands.flatMap((command) => (command.type === "setSimulationTimeScale" ? [command.scale] : []));
    try {
      runtime.start();
      expect(scales()).toEqual([1]);
      runtime.executeConsoleCommand("slomo 0.5");
      runtime.executeConsoleCommand("slomo 0.5");
      runtime.executeConsoleCommand("slomo 99");
      runtime.executeConsoleCommand("slomo 0");
      expect(scales()).toEqual([1, 0.5, 0]);
    } finally {
      runtime.stop();
    }
  });

  it("counts Delays with the tick's step when slomo changes mid-tick", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, dt: 0.5, preferSoftwarePhysics: true,
      onCommand: (command) => commands.push(command) });
    const resumed = () => commands.some((command) => command.type === "log" && command.message === "resumed");
    const flush = async () => { for (let index = 0; index < 8; index++) await Promise.resolve(); };
    try {
      await runtime.loadScripts([{ classId: "Waiter", parentClassId: "Actor", assetGuid: "waiter", anchors: [],
        source: 'export async function begin(ctx) { await ctx.delay(1); ctx.log("log", "test", "resumed"); }',
        entryPoints: [{ name: "begin", event: "onBeginPlay", isAsync: true }] }]);
      runtime.start();
      expect(runtime.spawnScriptedActor({ classId: "Waiter" })).not.toBeNull();
      const world = runtime.getWorld();
      let changed = false;
      world.spawnActorNow(world.createActor({ guid: "slomo", classId: "Actor", hooks: { onTick: () => {
        if (!changed) changed = runtime.executeConsoleCommand("slomo 4").success;
      } } }));
      // The 1 s Delay counts this tick's 0.5 s step, not the 2 s step slomo 4 sets for the next tick.
      runtime.tick(); await flush();
      expect(changed).toBe(true);
      expect(resumed()).toBe(false);
      runtime.tick(); await flush();
      expect(resumed()).toBe(true);
    } finally { runtime.stop(); }
  });

  it("emits setFreeCam without pausing the simulation", () => {
    const commands: CommandMessage[] = [];
    const dts: number[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      preferSoftwarePhysics: true,
      onCommand: (command) => commands.push(command),
    });
    runtime.start();
    const actor = runtime.getWorld().createActor({
      guid: "probe",
      classId: "Actor",
      hooks: {
        onTick: (_self, ctx) => {
          dts.push(ctx.dt);
        },
      },
    });
    runtime.getWorld().spawnActorNow(actor);
    const before = runtime.getWorld().clock.tickIndex;
    expect(runtime.executeConsoleCommand("freecam")).toEqual({
      success: true,
      output: "freecam on",
    });
    expect(
      commands.filter((command) => command.type === "setFreeCam"),
    ).toEqual([{ type: "setFreeCam", enabled: true }]);
    expect(commands.some((command) => command.type === "sessionPaused")).toBe(
      false,
    );
    runtime.tick();
    expect(runtime.getWorld().clock.tickIndex).toBe(before + 1);
    expect(dts.length).toBeGreaterThan(0);
    runtime.stop();
  });

  it("emits visualization commands and formats dumpactors/inspect", () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      preferSoftwarePhysics: true,
      onCommand: (command) => commands.push(command),
    });
    runtime.start();
    const actor = runtime.getWorld().createActor({
      guid: "cube",
      classId: "Actor",
      variables: { name: "Cube" },
    });
    runtime.getWorld().spawnActorNow(actor);
    // Physics and transform math leave float noise that must not reach the console.
    const drifted = runtime.getWorld().createActor({
      guid: "drifted",
      classId: "Actor",
      variables: { name: "Drifted" },
      transform: {
        position: { x: 6.988249910934554e-16, y: -1e-9, z: 12.345678901 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
        scale: { x: 1, y: 1, z: 1 },
      },
    });
    runtime.getWorld().spawnActorNow(drifted);
    expect(runtime.executeConsoleCommand("showfps")).toEqual({
      success: true,
      output: "showfps on",
    });
    expect(runtime.executeConsoleCommand("stat unit")).toEqual({
      success: true,
      output: "stat unit on",
    });
    expect(runtime.executeConsoleCommand("wireframe")).toEqual({
      success: true,
      output: "wireframe on",
    });
    expect(runtime.executeConsoleCommand("showbounds")).toEqual({
      success: true,
      output: "showbounds on",
    });
    expect(runtime.executeConsoleCommand("actorboundingbox off")).toEqual({
      success: true,
      output: "actorboundingbox off",
    });
    expect(runtime.executeConsoleCommand("shownav")).toEqual({
      success: true,
      output: "shownav on",
    });
    expect(runtime.executeConsoleCommand("showaudiodebug")).toEqual({
      success: true,
      output: "showaudiodebug on",
    });
    expect(runtime.executeConsoleCommand("showcollision")).toEqual({
      success: true,
      output: "showcollision on",
    });
    expect(
      commands.filter((command) => command.type === "setShowFps"),
    ).toEqual([
      { type: "setShowFps", enabled: true },
      { type: "setShowFps", enabled: true },
    ]);
    expect(
      commands.some((command) => command.type === "setStat" && command.name === "unit"),
    ).toBe(true);
    expect(
      commands.filter((command) => command.type === "setShowNav"),
    ).toEqual([{ type: "setShowNav", enabled: true, navmesh: null }]);
    expect(
      commands.filter((command) => command.type === "setShowAudioDebug"),
    ).toEqual([{ type: "setShowAudioDebug", enabled: true }]);
    expect(
      commands.filter((command) => command.type === "setWireframe"),
    ).toEqual([{ type: "setWireframe", enabled: true }]);
    expect(
      commands.filter((command) => command.type === "debugColliders"),
    ).toEqual([{ type: "debugColliders", colliders: [] }]);
    expect(runtime.executeConsoleCommand("dumpactors").output).toContain(
      "Cube Actor cube",
    );
    expect(runtime.executeConsoleCommand("inspect Cube").output).toContain(
      "Cube Actor cube",
    );
    expect(runtime.executeConsoleCommand("dumpactors").output).toContain(
      "Drifted Actor drifted 0,0,12.3457",
    );
    expect(runtime.executeConsoleCommand("inspect Drifted").output).toContain(
      "  position 0, 0, 12.3457",
    );
    expect(runtime.executeConsoleCommand("inspect")).toEqual({
      success: false,
      output: "an actor GUID or unique exact name is required",
    });
    runtime.stop();
  });
});
