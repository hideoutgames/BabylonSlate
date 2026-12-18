import { describe, expect, it } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import { createActor, createDefaultSceneLayer, createDefaultSceneSettings, type InputAssetDefinition, type SerializedActor, type SerializedScene } from "@haptic/core";
import type { RawInputEvent } from "@haptic/input";
import type { LogicGraph } from "@haptic/scripting";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { createInProcessRuntime } from "./driver";
import { compileClassScript, graphNode, wire } from "./testing/graph-scenario";

const registry = createDefaultNodeRegistry();
const n = (id: string, typeId: string, properties: Record<string, unknown> = {}) => graphNode(registry, id, typeId, properties);
const log = (id: string, category: string, message?: string) => n(id, "debug.log", { category, ...(message ? { "default:message": message } : {}) });

const JUMP = { Name: "Jump", Asset: "jump" };
const FIRE = { Name: "Fire", Asset: "fire" };
const inputAssets = [
  { guid: "jump", name: "Jump", type: "InputAction", valueType: "button", bindings: [{ id: "space", device: "key", code: "Space" }] },
  { guid: "fire", name: "Fire", type: "InputAction", valueType: "button", bindings: [{ id: "left", device: "mouseButton", code: "0" }] },
] as unknown as InputAssetDefinition[];

/**
 * Logs `<side>` started / released for Jump and fire for Fire (Mouse Left), and on custom event Poll logs Is Input Action
 * Held (Jump) as `<side>-poll`. The Scene's side also switches the mode on custom events Layers Only, Scene Only and
 * Both, and logs Get Input Mode as `mode` on custom event Mode.
 */
function inputGraph(side: "scene" | "layer"): LogicGraph {
  const nodes = [
    n("jump", "input.actionEvent", { "default:binding": { Input: JUMP } }),
    log("started", side, "started"),
    log("released", side, "released"),
    n("fire", "input.actionEvent", { "default:binding": { Input: FIRE } }),
    log("fired", side, "fire"),
    n("poll", "flow.event.custom", { name: "Poll" }),
    n("held", "input.isActionHeld", { "default:input": JUMP }),
    log("polled", `${side}-poll`),
    n("touch-began", "input.onTouchBegan"),
    log("touch-began-log", `${side}-touch`, "began"),
    n("touch-ended", "input.onTouchEnded"),
    log("touch-ended-log", `${side}-touch-ended`),
  ];
  const edges = [
    wire("jump", "started", "started", "execIn"),
    wire("jump", "released", "released", "execIn"),
    wire("fire", "started", "fired", "execIn"),
    wire("poll", "execOut", "polled", "execIn"),
    wire("held", "held", "polled", "message"),
    wire("touch-began", "execOut", "touch-began-log", "execIn"),
    wire("touch-ended", "execOut", "touch-ended-log", "execIn"),
    wire("touch-ended", "cancelled", "touch-ended-log", "message"),
  ];
  if (side === "scene") {
    for (const [event, mode] of [["LayersOnly", "Layers Only"], ["SceneOnly", "Scene Only"], ["Both", "Scene & Layers"]] as const) {
      nodes.push(n(`on-${event}`, "flow.event.custom", { name: event }), n(`set-${event}`, "input.setInputMode", { "default:mode": mode }));
      edges.push(wire(`on-${event}`, "execOut", `set-${event}`, "execIn"));
    }
    nodes.push(n("on-mode", "flow.event.custom", { name: "Mode" }), n("get-mode", "input.getInputMode"), log("mode", "mode"));
    edges.push(wire("on-mode", "execOut", "mode", "execIn"), wire("get-mode", "mode", "mode", "message"));
    nodes.push(n("on-next", "flow.event.custom", { name: "Next" }), n("change", "scene.change", { "default:scene": "next" }));
    edges.push(wire("on-next", "execOut", "change", "execIn"));
  }
  return { id: "event-graph", kind: "event", nodes, edges };
}

const scene = (playerId: string): SerializedScene => ({
  name: "Input Mode", viewportMode: "3d", settings: createDefaultSceneSettings(), folders: [],
  actors: [
    createActor(playerId, "Player", { classId: "Player" }) as SerializedActor,
    createActor(`${playerId}-probe`, "Probe", { classId: "Probe" }) as SerializedActor,
  ],
});

/** A Play session with the Player in the Scene and a Menu layer whose actor has a 2D Button that can take focus. */
async function play() {
  const commands: CommandMessage[] = [];
  const menu = createDefaultSceneLayer();
  menu.actors = [createActor("menu", "Menu", {
    classId: "Menu",
    components: [{ id: "button", classId: "2DButtonComponent", properties: { focusInitial: true } }],
  })];
  const runtime = createInProcessRuntime({
    seed: 1, preferSoftwarePhysics: true, dt: 1 / 60, inputAssets,
    playScene: scene("player"), playSceneGuid: "first", sceneLibrary: { next: scene("next-player") }, sceneLayerLibrary: { menu },
    onCommand: (command) => commands.push(command),
  });
  await runtime.loadScripts([
    compileClassScript({ registry, classId: "Player", graph: inputGraph("scene") }),
    compileClassScript({ registry, classId: "Menu", parentClassId: "SceneLayerActor", graph: inputGraph("layer") }),
    {
      // A Scene actor's raw device reads, as Code calls them: Is Key Down, the cursor's Pressed and the touch count.
      assetGuid: "Probe.class", classId: "Probe", parentClassId: "Actor", anchors: [],
      source: 'export function Probe(ctx) { ctx.log("log", "probe", [ctx.isKeyDown("Space"), ctx.getCursorPosition().pressed, ctx.getTouches().length].join(" ")); }',
      entryPoints: [{ name: "Probe", event: "Probe", isAsync: false }],
    },
  ]);
  await runtime.realizePlayWorld();
  const layer = runtime.createSceneLayer("menu")!;
  runtime.start();
  const player = runtime.getWorld().findActor("player")!;
  const menuActor = runtime.getWorld().findActor(`${layer.guid}:menu`)!;
  const button = menuActor.components.find((component) => component.guid === "button")!;
  let seen = 0;
  /** The log lines (`category:message`) since the last call. */
  const lines = () => {
    const out = commands.slice(seen).flatMap((command) =>
      command.type === "log" && /^(scene|layer|mode|probe)/.test(command.category ?? "")
        ? [`${command.category}:${command.message}`] : []);
    seen = commands.length;
    return out;
  };
  const step = (...events: Array<Record<string, unknown>>) => {
    if (events.length) runtime.pushInput(events.map((event) => ({ tick: 0, ...event })) as RawInputEvent[]);
    runtime.tick();
  };
  const call = (event: string) => runtime.invokeScriptEvent("Player", event, player);
  const poll = () => { call("Poll"); runtime.invokeScriptEvent("Menu", "Poll", menuActor); };
  const probe = () => runtime.invokeScriptEvent("Probe", "Probe", runtime.getWorld().findActor("player-probe")!);
  return { runtime, commands, layer, player, menuActor, button, lines, step, call, poll, probe };
}

const space = (phase: "down" | "up") => ({ kind: "key", code: "Space", phase });

describe("Set Input Mode", () => {
  it("starts in Scene & Layers, reads the request at once and applies it from the next tick, telling the host once", async () => {
    const run = await play();
    try {
      run.step();
      run.call("Mode");
      expect(run.lines()).toEqual(["mode:Scene & Layers"]);
      run.call("LayersOnly");
      run.call("Mode");
      expect(run.lines()).toEqual(["mode:Layers Only"]);
      expect(run.commands.filter((command) => command.type === "setInputMode")).toEqual([]);
      run.step();
      run.step();
      expect(run.commands.filter((command) => command.type === "setInputMode").map((command) => (command as { mode: string }).mode)).toEqual(["layersOnly"]);
    } finally {
      run.runtime.stop();
    }
  });

  it("in Layers Only gives the Scene no input, releases what it held once, and leaves Scene Layer scripts their input", async () => {
    const run = await play();
    try {
      run.step(space("down"));
      expect(run.lines()).toEqual(["scene:started", "layer:started"]);
      run.call("LayersOnly");
      // The switch's tick: the Scene's held Jump releases once, while the layer still holds it.
      run.step();
      expect(run.lines()).toEqual(["scene:released"]);
      run.poll();
      expect(run.lines()).toEqual(["scene-poll:false", "layer-poll:true"]);
      run.step(space("up"));
      expect(run.lines()).toEqual(["layer:released"]);
      // A new press, and Mouse Left from a press (such as on a 2D Button), reach only the layer.
      run.step(space("down"), { kind: "pointer", pointerId: 1, phase: "down", x: 10, y: 10, button: 0, pointerType: "mouse" });
      expect(run.lines()).toEqual(["layer:started", "layer:fire", "layer-touch:began"]);
      // Back in Scene & Layers the Scene reads input again.
      run.step(space("up"), { kind: "pointer", pointerId: 1, phase: "up", x: 10, y: 10, button: 0, pointerType: "mouse" });
      run.lines();
      run.call("Both");
      run.step();
      run.step(space("down"));
      expect(run.lines()).toEqual(["scene:started", "layer:started"]);
    } finally {
      run.runtime.stop();
    }
  });

  it("in Scene Only takes the focus and every press and hover from Scene Layer controls, while Scene Layer scripts keep their input", async () => {
    const run = await play();
    try {
      run.step();
      // Focus navigation's first direction gives the button focus; a pointer press and hover hold it down.
      run.step({ kind: "key", code: "ArrowDown", phase: "down" }, { kind: "key", code: "ArrowDown", phase: "up" });
      run.runtime.applySceneLayerPointer({ type: "sceneLayerPointer", layerId: run.layer.guid, actorGuid: run.menuActor.guid, componentId: "button", event: "onMouseEnter" });
      run.runtime.applySceneLayerPointer({ type: "sceneLayerPointer", layerId: run.layer.guid, actorGuid: run.menuActor.guid, componentId: "button", event: "onPressStart" });
      run.step();
      expect([run.button.getVariable("focused"), run.button.getVariable("hovered"), run.button.getVariable("pressed")]).toEqual([true, true, true]);
      run.step(space("down"));
      run.lines();
      run.call("SceneOnly");
      run.step();
      // The button loses its focus, press and hover; the layer's script still holds Jump.
      expect(run.lines()).toEqual([]);
      expect([run.button.getVariable("focused"), run.button.getVariable("hovered"), run.button.getVariable("pressed")]).toEqual([false, false, false]);
      // Nothing gives the controls input back while Scene Only lasts: navigation or pointer events.
      run.step({ kind: "key", code: "ArrowDown", phase: "down" }, { kind: "key", code: "ArrowDown", phase: "up" });
      run.runtime.applySceneLayerPointer({ type: "sceneLayerPointer", layerId: run.layer.guid, actorGuid: run.menuActor.guid, componentId: "button", event: "onPressStart" });
      run.step(space("up"));
      run.step(space("down"));
      expect([run.button.getVariable("focused"), run.button.getVariable("pressed")]).toEqual([false, false]);
      expect(run.lines()).toEqual(["scene:released", "layer:released", "scene:started", "layer:started"]);
      run.poll();
      expect(run.lines()).toEqual(["scene-poll:true", "layer-poll:true"]);
      // A direction held when Scene Only ends does not navigate until it is pressed again.
      const arrow = (phase: "down" | "up") => ({ kind: "key", code: "ArrowDown", phase });
      run.step(arrow("down"));
      run.call("Both");
      run.step();
      run.step();
      expect(run.button.getVariable("focused")).toBe(false);
      // Space, Activate's default, is still held too: both must be released.
      run.step(arrow("up"));
      expect(run.button.getVariable("focused")).toBe(false);
      run.step(space("up"));
      run.step(arrow("down"), arrow("up"));
      expect(run.button.getVariable("focused")).toBe(true);
    } finally {
      run.runtime.stop();
    }
  });

  it("hides a key, the mouse button and Is Key Down held when the Scene regains input until they are released and pressed again", async () => {
    const run = await play();
    const mouse = (phase: "down" | "up") => ({ kind: "pointer", pointerId: 1, phase, x: 10, y: 10, button: 0, pointerType: "mouse" });
    try {
      run.call("LayersOnly");
      run.step();
      run.step(space("down"), mouse("down"));
      run.probe();
      expect(run.lines()).toEqual(["layer:started", "layer:fire", "layer-touch:began", "probe:false false 0"]);
      run.call("Both");
      run.step();
      run.step();
      // Held across the switch: nothing starts for the Scene, and its reads stay at rest.
      run.poll();
      run.probe();
      expect(run.lines()).toEqual(["scene-poll:false", "layer-poll:true", "probe:false false 0"]);
      run.step(space("up"), mouse("up"));
      expect(run.lines()).toEqual(["layer:released", "layer-touch-ended:false"]);
      run.step(space("down"), mouse("down"));
      run.probe();
      expect(run.lines().sort()).toEqual(["layer-touch:began", "layer:fire", "layer:started", "probe:true true 1", "scene-touch:began", "scene:fire", "scene:started"]);
    } finally {
      run.runtime.stop();
    }
  });

  it("cancels the Scene's touches when Layers Only begins, and keeps them from it until they lift", async () => {
    const run = await play();
    const finger = (phase: "down" | "move" | "up", y = 10) => ({ kind: "pointer", pointerId: 7, phase, x: 10, y, button: 0, pointerType: "touch" });
    // The finger is also Mouse Left (Fire), which the other tests cover.
    const lines = () => run.lines().filter((line) => !line.endsWith(":fire"));
    try {
      run.step(finger("down"));
      expect(lines()).toEqual(["scene-touch:began", "layer-touch:began"]);
      run.call("LayersOnly");
      run.step(finger("move", 20));
      run.probe();
      expect(lines()).toEqual(["scene-touch-ended:true", "probe:false false 0"]);
      run.call("Both");
      run.step();
      run.step(finger("move", 30));
      run.probe();
      expect(lines()).toEqual(["probe:false false 0"]);
      run.step(finger("up", 30));
      expect(lines()).toEqual(["layer-touch-ended:false"]);
      run.step(finger("down"));
      run.probe();
      expect(lines()).toEqual(["scene-touch:began", "layer-touch:began", "probe:false true 1"]);
    } finally {
      run.runtime.stop();
    }
  });

  it("keeps the mode across a Scene change: only a new Play session starts in Scene & Layers again", async () => {
    const run = await play();
    try {
      run.call("LayersOnly");
      run.step();
      run.call("Next");
      for (let i = 0; i < 10 && run.runtime.getWorld().currentScene?.assetGuid !== "next"; i++) {
        run.step();
        await Promise.resolve();
      }
      // The new Scene's own ticks keep it too.
      run.step();
      run.step();
      const nextPlayer = run.runtime.getWorld().findActor("next-player");
      expect(nextPlayer).toBeDefined();
      run.runtime.invokeScriptEvent("Player", "Mode", nextPlayer);
      expect(run.lines()).toEqual(["mode:Layers Only"]);
    } finally {
      run.runtime.stop();
    }
    const next = await play();
    try {
      next.call("Mode");
      expect(next.lines()).toEqual(["mode:Scene & Layers"]);
    } finally {
      next.runtime.stop();
    }
  });
});
