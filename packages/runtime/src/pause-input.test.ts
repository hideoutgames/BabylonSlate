import { describe, expect, it } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import { createActor, createDefaultSceneLayer, createDefaultSceneSettings, type InputAssetDefinition, type SerializedActor } from "@haptic/core";
import type { RawInputEvent } from "@haptic/input";
import type { LogicGraph } from "@haptic/scripting";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { createInProcessRuntime } from "./driver";
import type { CompiledScript } from "./script-host";
import { compileClassScript, graphNode, wire } from "./testing/graph-scenario";

/** Set Game Paused lets go of every input that an object which does not tick on pause holds, as Layers Only does. */
const registry = createDefaultNodeRegistry();
const JUMP = { Name: "Jump", Asset: "jump" }, MOVE = { Name: "Move", Asset: "move" };
const inputAssets = [
  { guid: "jump", name: "Jump", type: "InputAction", valueType: "button", bindings: [{ id: "space", device: "key", code: "Space" }] },
  { guid: "move", name: "Move", type: "InputAxis", valueType: "1d", bindings: [{ id: "stick", device: "gamepadAxis", code: "0:0" }] },
] as unknown as InputAssetDefinition[];

/** Logs, under its own object's name, what Jump, Move and touches run, how long Jump was held, and on custom event Poll what polling reads. */
function graph(name: string): LogicGraph {
  const n = (id: string, typeId: string, properties: Record<string, unknown> = {}) => graphNode(registry, id, typeId, properties);
  const log = (id: string, message?: string) => n(id, "debug.log", { category: name, ...(message ? { "default:message": message } : {}) });
  return {
    id: "event-graph", kind: "event",
    nodes: [
      n("jump", "input.actionEvent", { "default:binding": { Input: JUMP } }), log("jump-started", "started"), log("jump-held", "held"), log("jump-released", "released"),
      n("move", "input.axisEvent", { "default:binding": { Input: MOVE }, valueType: "1d" }), log("move-started", "move"), log("move-released", "move ends"),
      n("lifted", "input.onTouchEnded"), log("touch-ended"),
      n("poll", "flow.event.custom", { name: "Poll" }), n("polled", "input.isActionHeld", { "default:input": JUMP }), log("poll-log"),
    ],
    edges: [
      wire("jump", "started", "jump-started", "execIn"), wire("jump", "held", "jump-held", "execIn"), wire("jump", "released", "jump-released", "execIn"),
      wire("move", "started", "move-started", "execIn"), wire("move", "released", "move-released", "execIn"),
      wire("lifted", "execOut", "touch-ended", "execIn"), wire("lifted", "cancelled", "touch-ended", "message"),
      wire("poll", "execOut", "poll-log", "execIn"), wire("polled", "held", "poll-log", "message"),
    ],
  };
}

async function play(only?: string[]) {
  const commands: CommandMessage[] = [], hud = createDefaultSceneLayer(), menu = createDefaultSceneLayer();
  menu.settings = { ...menu.settings, tickOnPause: true };
  hud.actors = [createActor("badge", "Badge", { classId: "Badge" })];
  menu.actors = [createActor("button", "Button", { classId: "Button" })];
  const runtime = createInProcessRuntime({
    seed: 1, preferSoftwarePhysics: true, dt: 0.1, inputAssets, playSceneGuid: "scene", gameInstanceClass: "Game",
    playScene: { name: "Pause", viewportMode: "3d", settings: createDefaultSceneSettings(), folders: [], actors: [
      createActor("walker", "Walker", { classId: "Walker", components: [{ id: "legs", classId: "Legs", properties: {} }] }) as SerializedActor,
      createActor("camera", "Camera", { classId: "Watcher" }) as SerializedActor,
    ] },
    sceneLayerLibrary: { hud, menu }, onCommand: (command) => commands.push(command),
  });
  const script = (classId: string, parentClassId: string, extra: Partial<CompiledScript> = {}) => ({ ...compileClassScript({ registry, classId, parentClassId, graph: graph(classId) }), ...extra });
  await runtime.loadScripts([
    script("Walker", "Actor"), script("Legs", "ActorComponent"), script("Watcher", "Actor", { actorDefaults: { tickOnPause: true } } as Partial<CompiledScript>),
    script("Badge", "SceneLayerActor"), script("Button", "SceneLayerActor"), script("Game", "GameInstance"),
  ]);
  await runtime.realizePlayWorld();
  for (const layer of ["hud", "menu"]) runtime.createSceneLayer(layer);
  runtime.start();
  runtime.tick();
  let seen = commands.length;
  /** What each object logged since the last call, without the Held of every tick unless it is asked for. */
  const lines = (withHeld = false): Record<string, string[]> => {
    const out: Record<string, string[]> = {};
    for (const command of commands.slice(seen)) {
      if (command.type !== "log" || !command.category || !/^(Walker|Legs|Watcher|Badge|Button|Game)$/.test(command.category)) continue;
      if (only && !only.includes(command.category)) continue;
      if (command.message === "held" && !withHeld) continue;
      (out[command.category] ??= []).push(command.message);
    }
    seen = commands.length;
    return out;
  };
  const step = (...events: Array<Record<string, unknown>>) => {
    if (events.length) runtime.pushInput(events.map((event) => ({ tick: 0, ...event })) as RawInputEvent[]);
    runtime.tick();
  };
  const poll = (id: string) => { const actor = runtime.getWorld().findActor(id)!; runtime.invokeScriptEvent(actor.classId, "Poll", actor); };
  return { runtime, lines, step, poll };
}

const space = (phase: "down" | "up") => ({ kind: "key", code: "Space", phase });
const stick = (value: number) => ({ kind: "gamepad", gamepadIndex: 0, buttons: [], axes: [value] });
const finger = (phase: "down" | "up") => ({ kind: "pointer", pointerId: 5, phase, x: 10, y: 10, button: 0, pointerType: "touch" });
const each = (names: string[], messages: string[]) => Object.fromEntries(names.map((name) => [name, messages]));
/** What stands still in the pause: Scene actors and their components, a Scene Layer's without Tick on Pause, the Game Instance. */
const PAUSED = ["Walker", "Legs", "Badge", "Game"], TICKING = ["Watcher", "Button"];

describe("input that is held as Set Game Paused pauses the game", () => {
  it("runs Released once for what it pauses, and leaves what ticks on pause as it is", async () => {
    const { runtime, step, lines } = await play();
    try {
      step(space("down"), stick(1), finger("down"));
      expect(lines()).toEqual(each([...PAUSED, ...TICKING], ["started", "move"]));
      runtime.setGamePaused(true);
      step();
      expect(lines()).toEqual(each(PAUSED, ["released", "move ends", "true"]));
      step();
      expect(lines()).toEqual({});
      step(space("up"), stick(0), finger("up"));
      expect(lines()).toEqual(each(TICKING, ["released", "move ends", "false"]));
      runtime.setGamePaused(false);
      for (let i = 0; i < 3; i++) step();
      expect(lines(true)).toEqual({});
      // Back to a press as any other.
      step(space("down"));
      step(space("up"));
      expect(lines(true)).toEqual(each([...PAUSED, ...TICKING], ["started", "held", "released"]));
    } finally { runtime.stop(); }
  });

  it("hears nothing of an input held on through the pause, or pressed in it, until it is pressed anew", async () => {
    const { runtime, step, lines, poll } = await play();
    try {
      step(space("down"));
      runtime.setGamePaused(true);
      step();
      step(stick(1));
      lines();
      runtime.setGamePaused(false);
      for (let i = 0; i < 3; i++) step();
      poll("walker");
      poll("camera");
      expect(lines()).toEqual({ Walker: ["false"], Watcher: ["true"] });
      step(space("up"), stick(0));
      expect(lines()).toEqual(each(TICKING, ["released", "move ends"]));
      step(space("down"), stick(1));
      poll("walker");
      expect(lines()).toEqual({ ...each([...PAUSED, ...TICKING], ["started", "move"]), Walker: ["started", "move", "true"] });
    } finally { runtime.stop(); }
  });

  it("runs Released once when the same event also gives the input to Scene Layers alone, and hears the next press after both end", async () => {
    const { runtime, step, lines } = await play(["Walker", "Watcher"]);
    try {
      step(space("down"));
      lines();
      runtime.setGamePaused(true);
      (runtime as unknown as { inputMode: { request(mode: string): void } }).inputMode.request("Layers Only");
      step();
      expect(lines()).toEqual(each(["Walker", "Watcher"], ["released"]));
      runtime.setGamePaused(false);
      (runtime as unknown as { inputMode: { request(mode: string): void } }).inputMode.request("Scene & Layers");
      step();
      step(space("up"));
      expect(lines()).toEqual({});
      step(space("down"));
      expect(lines()).toEqual(each(["Walker", "Watcher"], ["started"]));
    } finally { runtime.stop(); }
  });

  it("pauses again before the last pause's inputs were let go, and releases what was pressed between", async () => {
    const { runtime, step, lines } = await play(["Walker"]);
    try {
      step(space("down"));
      runtime.setGamePaused(true);
      step();
      runtime.setGamePaused(false);
      step(stick(1));
      expect(lines()).toEqual({ Walker: ["started", "released", "move"] });
      runtime.setGamePaused(true);
      step();
      expect(lines()).toEqual({ Walker: ["move ends"] });
      runtime.setGamePaused(false);
      step(stick(0), space("up"));
      step(stick(1), space("down"));
      expect(lines()).toEqual({ Walker: ["started", "move"] });
    } finally { runtime.stop(); }
  });
});
