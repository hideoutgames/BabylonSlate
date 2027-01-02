import { describe, expect, it } from "vitest";
import { createDefaultAnimGraph } from "@haptic/anim-graph";
import type { CommandMessage } from "@haptic/bridge";
import {
  createActor, createDefaultScene, createDefaultSceneLayer, createDefaultTimelineClipAsset, createTimelineClip, timelineClipAssetCatalogEntry,
  type SerializedTimelineClip,
} from "@haptic/core";
import type { GraphEdge, GraphNode, LogicGraph } from "@haptic/scripting";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { setStateClip } from "./anim-graph-test-fixtures";
import { createInProcessRuntime } from "./driver";
import { compileClassScript, graphNode, startGraphScenario, wire, type GraphScenario } from "./testing/graph-scenario";

const registry = createDefaultNodeRegistry();

type Step = GraphNode | { print: string } | { printOf: [nodeId: string, pinId: string] };

/** One exec chain from `event`, in order; Print steps print a literal or a source output. Sources join unwired. */
function chain(prefix: string, event: string, steps: Step[], sources: GraphNode[] = []): { nodes: GraphNode[]; edges: GraphEdge[] } {
  const entry = graphNode(registry, `${prefix}-event`, event);
  const nodes: GraphNode[] = [entry, ...sources];
  const edges: GraphEdge[] = [];
  let previous = entry.id;
  steps.forEach((step, index) => {
    const node = "id" in step ? step
      : graphNode(registry, `${prefix}-print${index}`, "debug.print", "print" in step ? { "default:value": step.print } : {});
    nodes.push(node);
    edges.push(wire(previous, "execOut", node.id, "execIn"));
    if ("printOf" in step) edges.push(wire(step.printOf[0], step.printOf[1], node.id, "value"));
    previous = node.id;
  });
  return { nodes, edges };
}

function graphOf(...chains: { nodes: GraphNode[]; edges: GraphEdge[] }[]): LogicGraph {
  return { id: "event-graph", kind: "event", nodes: chains.flatMap((c) => c.nodes), edges: chains.flatMap((c) => c.edges) };
}

function printed(scenario: GraphScenario): string[] {
  return scenario.commands.flatMap((command) => command.type === "print" ? [command.message] : []);
}

function after<T extends CommandMessage["type"]>(scenario: GraphScenario, from: number, type: T): Extract<CommandMessage, { type: T }>[] {
  return scenario.commands.slice(from).filter((command): command is Extract<CommandMessage, { type: T }> => command.type === type);
}

/**
 * Player: plays music on Begin Play, then waits 0.05 s; prints each Tick. Menu (Tick on Pause): pauses the
 * game on Begin Play, plays a click, then waits 0.05 s; prints each Tick with game and real time.
 */
async function play(): Promise<GraphScenario> {
  const player = graphOf(
    chain("b", "flow.event.beginPlay", [
      graphNode(registry, "music", "audio.playAttached", { "default:asset": "music" }),
      graphNode(registry, "wait", "timers.delay", { "default:duration": 0.05 }),
      { print: "player waited" },
    ]),
    chain("t", "flow.event.tick", [{ print: "player tick" }]),
  );
  const menu = graphOf(
    chain("b", "flow.event.beginPlay", [
      graphNode(registry, "pause", "system.setGamePaused"),
      { printOf: ["paused", "paused"] },
      graphNode(registry, "click", "audio.playAttached", { "default:asset": "click" }),
      graphNode(registry, "wait", "timers.delay", { "default:duration": 0.05 }),
      { print: "menu waited" },
    ], [graphNode(registry, "paused", "system.isGamePaused")]),
    chain("t", "flow.event.tick", [{ printOf: ["game", "seconds"] }, { printOf: ["real", "seconds"] }], [
      graphNode(registry, "game", "time.getGameTimeSeconds"),
      graphNode(registry, "real", "time.getRealTimeSeconds"),
    ]),
  );
  return startGraphScenario({
    scripts: [
      compileClassScript({ registry, classId: "Player", graph: player }),
      { ...compileClassScript({ registry, classId: "Menu", graph: menu }), actorDefaults: { tickOnPause: true } },
    ],
    actors: [createActor("player", "Player", { classId: "Player" }), createActor("menu", "Menu", { classId: "Menu" })],
    // 1/32 s sums exactly, so printed times are hand-checkable.
    dt: 1 / 32,
  });
}

/** A Game Instance class that prints each Tick, with or without Tick on Pause in its class defaults. */
async function playWithGameInstance(tickOnPause: boolean | undefined): Promise<GraphScenario> {
  const gameInstance = graphOf(
    chain("i", "flow.event.init", [graphNode(registry, "pause", "system.setGamePaused")]),
    chain("t", "flow.event.tick", [{ print: "game instance tick" }]),
  );
  const script = { ...compileClassScript({ registry, classId: "SessionGI", parentClassId: "GameInstance", graph: gameInstance }) };
  return startGraphScenario({
    scripts: [tickOnPause === undefined ? script : { ...script, gameInstanceDefaults: { tickOnPause } }],
    runtime: { gameInstanceClass: "SessionGI" },
  });
}

describe("Set Game Paused", () => {
  it("holds the letter effects of what does not tick on pause, of a text that comes during the pause too", async () => {
    const richText = (id: string) => ({ ...createActor(id, id, { components: [{ id: `${id}-text`, classId: "2DRichTextComponent", properties: { text: "[shake]!!![/shake]" } }] }), classId: "SceneLayerActor" });
    const layer = (name: string, tickOnPause: boolean) => {
      const base = createDefaultSceneLayer();
      return { ...base, name, settings: { ...base.settings, tickOnPause }, actors: [richText(name)] };
    };
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1, preferSoftwarePhysics: true, playScene: { ...createDefaultScene(), actors: [] }, onCommand: (command) => commands.push(command),
      sceneLayerLibrary: { hud: layer("hud", false), menu: layer("menu", true), late: layer("late", false) },
    });
    try {
      runtime.realizePlayWorld();
      runtime.start();
      const world = runtime.getWorld();
      /** What the view was told since the last call, by the text's Scene Layer. */
      const told = () => commands.splice(0).flatMap((command) => {
        if (command.type !== "setText2DEffectsPaused") return [];
        const actor = [...world.liveActorsByGuid().values()].find((entry) => runtime.actorSlot(entry) === command.slotId);
        return [`${world.findSceneLayer(actor!.sceneLayerId!)!.assetGuid} ${command.paused ? "holds" : "goes on"}`];
      });
      for (const guid of ["hud", "menu"]) runtime.createSceneLayer(guid);
      runtime.tick(); runtime.tick();
      expect(told()).toEqual([]);
      runtime.setGamePaused(true);
      runtime.tick(); runtime.tick();
      expect(told()).toEqual(["hud holds"]);
      runtime.createSceneLayer("late");
      runtime.tick(); runtime.tick();
      expect(told()).toEqual(["late holds"]);
      runtime.setGamePaused(false);
      runtime.tick(); runtime.tick();
      expect(told()).toEqual(["hud goes on", "late goes on"]);
    } finally { runtime.stop(); }
  });

  it("keeps ticking only actors with Tick on Pause, with their Delays, holding game time but not real time", async () => {
    const scenario = await play();
    expect(printed(scenario)).toEqual(["true"]);
    await scenario.tick(3);
    expect(scenario.runtime.isGamePaused()).toBe(true);
    // The menu's 0.05 s Delay ends in the second step (0.0625 s); the player neither ticks nor waits.
    expect(printed(scenario)).toEqual(["true", "0", "0.03125", "0", "0.0625", "menu waited", "0", "0.09375"]);

    const before = printed(scenario).length;
    scenario.runtime.setGamePaused(false);
    await scenario.tick(3);
    scenario.stop();
    expect(printed(scenario).slice(before)).toEqual([
      "player tick", "0.03125", "0.125",
      "player tick", "0.0625", "0.15625", "player waited",
      "player tick", "0.09375", "0.1875",
    ]);
    expect(scenario.diagnostics()).toEqual([]);
  });

  it("holds sounds whose owner does not tick on pause and freezes render-side clocks until it ends", async () => {
    const scenario = await play();
    const voiceOf = (asset: string) => after(scenario, 0, "playSound").find((command) => command.assetGuid === asset)?.voiceId;
    const music = voiceOf("music");
    expect(music).toBeTruthy();
    expect(voiceOf("click")).toBeTruthy();

    const paused = scenario.commands.length;
    await scenario.tick();
    expect(after(scenario, paused, "setVoicePaused")).toEqual([{ type: "setVoicePaused", voiceId: music, paused: true }]);
    expect(after(scenario, paused, "setSimulationTimeScale")).toEqual([{ type: "setSimulationTimeScale", scale: 0 }]);

    const resumed = scenario.commands.length;
    scenario.runtime.setGamePaused(false);
    await scenario.tick();
    scenario.stop();
    expect(after(scenario, resumed, "setVoicePaused")).toEqual([{ type: "setVoicePaused", voiceId: music, paused: false }]);
    expect(after(scenario, resumed, "setSimulationTimeScale")).toEqual([{ type: "setSimulationTimeScale", scale: 1 }]);
  });

  it("holds an Audio component's sound played again during the pause, which the host starts unheld", async () => {
    const scenario = await startGraphScenario({
      scripts: [{
        assetGuid: "speaker.class", classId: "Speaker", parentClassId: "Actor", anchors: [],
        entryPoints: [{ name: "Replay", event: "Replay", isAsync: false }],
        source: 'export function Replay(ctx) { ctx.callComponentFunction(ctx.getComponentById(ctx.self, "music"), "playAudio", {}); }',
      }],
      actors: [createActor("speaker", "Speaker", { classId: "Speaker", components: [
        { id: "music", classId: "AudioComponent", properties: { audioAssetGuid: "song", loop: true } },
      ] })],
    });
    scenario.runtime.setGamePaused(true);
    await scenario.tick();
    const replayed = scenario.commands.length;
    // A click reaches the paused actor.
    scenario.runtime.invokeScriptEvent("Speaker", "Replay", scenario.runtime.getWorld().findActor("speaker")!);
    const sent = scenario.commands.slice(replayed).filter((command) => command.type === "playSound" || command.type === "setVoicePaused");
    expect(sent).toEqual([
      expect.objectContaining({ type: "playSound", voiceId: "music" }),
      { type: "setVoicePaused", voiceId: "music", paused: true },
    ]);
    const resumed = scenario.commands.length;
    scenario.runtime.setGamePaused(false);
    await scenario.tick();
    scenario.stop();
    expect(after(scenario, resumed, "setVoicePaused")).toEqual([{ type: "setVoicePaused", voiceId: "music", paused: false }]);
  });

  it("lets the sounds of a Scene loaded again play on, as Change Scene ends the pause", async () => {
    const scene = { ...createDefaultScene(), actors: [createActor("speaker", "Speaker", { components: [
      { id: "music", classId: "AudioComponent", properties: { audioAssetGuid: "song", loop: true } },
    ] })] };
    const scenario = await startGraphScenario({
      scripts: [], actors: scene.actors,
      runtime: { sceneLibrary: { Level: scene }, sceneGuidByKey: { Level: "scenario-scene" } },
    });
    scenario.runtime.setGamePaused(true);
    await scenario.tick();
    const restarted = scenario.commands.length;
    scenario.runtime.executeConsoleCommand("changescene Level");
    await scenario.tick(5);
    scenario.stop();
    const sent = scenario.commands.slice(restarted).flatMap((command) =>
      command.type === "playSound" ? ["play"] : command.type === "setVoicePaused" ? [`paused ${String(command.paused)}`] : []);
    // The pause holds the new sound until the next tick, from which the game runs.
    expect(sent).toEqual(["play", "paused true", "paused false"]);
  });

  it("keeps the Game Instance ticking only when its class defaults set Tick on Pause", async () => {
    for (const [tickOnPause, ticks] of [[undefined, []], [false, []], [true, ["game instance tick", "game instance tick"]]] as const) {
      const scenario = await playWithGameInstance(tickOnPause);
      const before = printed(scenario).length;
      await scenario.tick(2);
      scenario.stop();
      expect(printed(scenario).slice(before), `tickOnPause ${String(tickOnPause)}`).toEqual(ticks);
    }
  });

  describe("for clips and animations", () => {
    /** Moves `actorId` 10 units a second along X for 4 seconds. */
    const slide = (id: string, actorId: string, autoPlay: boolean): SerializedTimelineClip => ({ ...createTimelineClip(id, id), length: 4, autoPlay, objects: [{ id: "o", actorId, tracks: [{
      id: "t", target: { kind: "transform", property: "location" }, valueType: "vec3",
      keys: [0, 4].map((Time) => ({ id: `k${Time}`, Time, Value: { x: Time * 10, y: 0, z: 0 }, Interpolation: "linear" as const, ArriveTangent: 0, LeaveTangent: 0 })),
    }] }] });
    const animated = (id: string, classId: string, graphGuid: string) => createActor(id, id, { classId, components: [{ id: `${id}-graph`, classId: "AnimationGraphComponent", properties: { graphGuid } }] });

    async function play() {
      const walk = createDefaultAnimGraph(), flip = createDefaultAnimGraph("Flip", { dimension: "2d" });
      setStateClip(walk, walk.stateMachine.states[0]!.id, { assetGuid: "walk", durationMs: 4000 });
      setStateClip(flip, flip.stateMachine.states[0]!.id, { assetGuid: "flip", durationMs: 4000 }, "2d");
      const asset = { ...createDefaultTimelineClipAsset("story"), length: 4, proxies: [{ id: "who", name: "Who", represents: "actor" as const, classId: "Actor", tracks: slide("x", "who", false).objects[0]!.tracks }] };
      // Each creates an instance of the clip that moves its own prop.
      const mover = (classId: string, prop: string) => ({ assetGuid: `${classId}.class`, classId, parentClassId: "Actor", anchors: [], entryPoints: [{ name: "begin", event: "onBeginPlay", isAsync: false }],
        source: `export function begin(ctx) { const prop = ctx.getAllActorsOfClass("Actor").find((actor) => actor.guid === "${prop}"); ctx.timelineClipControl(ctx.createTimelineClip(ctx.getTimeline("story"), "swing", { who: prop }), "play", {}); }` });
      const layer = (tickOnPause: boolean) => {
        const blank = createDefaultSceneLayer();
        return { ...blank, settings: { ...blank.settings, tickOnPause }, actors: [animated("panel", "SceneLayerActor", "flip")], timelineClips: [slide("in", "panel", true)] };
      };
      const scenario = await startGraphScenario({
        scripts: [mover("Hero", "crate"), { ...mover("Ghost", "lamp"), actorDefaults: { tickOnPause: true } }],
        actors: [animated("hero", "Hero", "walk"), animated("ghost", "Ghost", "walk"), createActor("crate", "crate"), createActor("lamp", "lamp"), createActor("door", "door")],
        runtime: {
          animGraphs: { walk, flip }, sceneLayerLibrary: { menu: layer(true), hud: layer(false) },
          timelineClipAssets: [timelineClipAssetCatalogEntry("swing", "TimelineClip3D", "Swing", asset)],
        },
        dt: 1 / 32,
      });
      const world = scenario.runtime.getWorld(), x = (guid: string) => world.findActor(guid)!.transform.position.x;
      const slots = () => new Map(scenario.commands.flatMap((command) => command.type === "spawn" ? [[command.slotId, command.actorGuid] as const] : []));
      /** The actors whose animation moved since command `from`. */
      const moving = (from: number) => {
        const seen = new Set<string>(), nameOf = (slot: number) => slots().get(slot)!;
        for (const command of scenario.commands.slice(from)) {
          if (command.type === "animState") seen.add(nameOf(command.slotId));
          if (command.type !== "animClocks") continue;
          for (let at = 0; at < command.data.length; at += 3 + command.data[at + 2]! * 2) seen.add(nameOf(command.data[at]!));
        }
        return [...seen].sort();
      };
      return { scenario, x, moving };
    }

    it("plays on the clips and the 2D and 3D animations of what ticks on pause, a Scene Layer that slides in meanwhile included, and holds the others", async () => {
      const { scenario, x, moving } = await play();
      await scenario.tick(8);
      const held = scenario.commands.length, before = [x("crate"), x("lamp")];
      expect(before).toEqual([2.5, 2.5]);
      expect(moving(0)).toEqual(["ghost", "hero"]);
      scenario.runtime.setGamePaused(true);
      const menu = scenario.runtime.createSceneLayer("menu")!.guid, hud = scenario.runtime.createSceneLayer("hud")!.guid;
      await scenario.tick(32);
      // A second of the pause: the menu came 10 units in, and the instance that the Ghost made moved its lamp on.
      expect([x(`${menu}:panel`), x("lamp"), x("crate"), x(`${hud}:panel`)]).toEqual([expect.closeTo(10, 0), 12.5, 2.5, 0]);
      expect(moving(held)).toEqual(["ghost", `${menu}:panel`].sort());
      scenario.runtime.setGamePaused(false);
      const resumed = scenario.commands.length;
      await scenario.tick(32);
      scenario.stop();
      // The others go on from where the pause held them.
      expect([x("lamp"), x("crate")]).toEqual([22.5, 12.5]);
      expect(moving(resumed)).toEqual(["ghost", "hero", `${hud}:panel`, `${menu}:panel`].sort());
      expect(scenario.diagnostics()).toEqual([]);
    });
  });
});
