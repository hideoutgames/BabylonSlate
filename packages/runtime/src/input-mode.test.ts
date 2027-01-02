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
const TAP = { Name: "Tap", Asset: "tap" };
const PINCH = { Name: "Pinch", Asset: "pinch" };
const inputAssets = [
  { guid: "jump", name: "Jump", type: "InputAction", valueType: "button", bindings: [
    { id: "space", device: "key", code: "Space" }, { id: "pad", device: "gamepadButton", code: "0:0" },
  ] },
  { guid: "fire", name: "Fire", type: "InputAction", valueType: "button", bindings: [{ id: "left", device: "mouseButton", code: "0" }] },
  { guid: "tap", name: "Tap", type: "InputAction", valueType: "button", bindings: [{ id: "tap", device: "touch", code: "tap" }] },
  { guid: "pinch", name: "Pinch", type: "InputAxis", valueType: "1d", bindings: [{ id: "pinch", device: "touch", code: "pinch" }] },
  { guid: "move", name: "Move", type: "InputAxis", valueType: "1d", bindings: [
    { id: "a", device: "key", code: "KeyA", digitalValue: -1 }, { id: "d", device: "key", code: "KeyD", digitalValue: 1 },
  ] },
  { guid: "look", name: "Look", type: "InputAxis", valueType: "1d", bindings: [{ id: "stick", device: "gamepadAxis", code: "0:2" }] },
  { guid: "tilt", name: "Tilt", type: "InputAxis", valueType: "1d", bindings: [{ id: "tilt", device: "touch", code: "tilt-x" }] },
] as unknown as InputAssetDefinition[];

/**
 * Logs `<side>` started / released for Jump, fire for Fire (Mouse Left), tap for Tap and pinch for Pinch, `<side>-pad-on` and
 * `<side>-pad-off` with a pad's index as it connects and disconnects, and on custom event Poll logs Is Input Action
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
    n("tap", "input.actionEvent", { "default:binding": { Input: TAP } }),
    log("tapped", side, "tap"),
    n("pinch", "input.axisEvent", { "default:binding": { Input: PINCH }, valueType: "1d" }),
    log("pinched", side, "pinch"),
    n("pad-on", "input.onGamepadConnected"),
    log("pad-on-log", `${side}-pad-on`),
    n("pad-off", "input.onGamepadDisconnected"),
    log("pad-off-log", `${side}-pad-off`),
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
    wire("tap", "started", "tapped", "execIn"),
    wire("pinch", "started", "pinched", "execIn"),
    wire("pad-on", "execOut", "pad-on-log", "execIn"),
    wire("pad-on", "index", "pad-on-log", "message"),
    wire("pad-off", "execOut", "pad-off-log", "execIn"),
    wire("pad-off", "index", "pad-off-log", "message"),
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

/**
 * A Play session with the Player in the Scene and a Menu layer whose actor has a 2D Button that can take focus. With
 * `loading` the Scene waits for the host to show it (`shown`), as in Play and a package, and a Game Instance and a Game
 * Subsystem log the pads they hear of as `session` and `subsystem`.
 */
async function play({ loading = false } = {}) {
  const commands: CommandMessage[] = [];
  const menu = createDefaultSceneLayer();
  menu.actors = [createActor("menu", "Menu", {
    classId: "Menu",
    components: [{ id: "button", classId: "2DButtonComponent", properties: { focusInitial: true } }],
  }), createActor("above", "Above", {
    // A second button over the first, for focus navigation to move Up to.
    classId: "SceneLayerActor",
    components: [{ id: "button", classId: "2DButtonComponent", properties: {} }],
    transform: { position: [0, 200, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
  })];
  const runtime = createInProcessRuntime({
    seed: 1, preferSoftwarePhysics: true, dt: 1 / 60, inputAssets,
    deferSceneModelsReady: loading, ...(loading ? { gameInstanceClass: "Session" } : {}), playScene: scene("player"), playSceneGuid: "first", sceneLibrary: { next: scene("next-player") }, sceneLayerLibrary: { menu },
    onCommand: (command) => commands.push(command),
  });
  const hearsPads = (classId: string, parentClassId: string, side: string) => ({
    assetGuid: `${classId}.class`, classId, parentClassId, anchors: [], entryPoints: [{ name: "onTick", event: "onTick", isAsync: false }],
    source: `export function onTick(ctx) { for (const { gamepadIndex, connected } of ctx.gamepadConnections ?? []) ctx.log("log", "${side}-pad-" + (connected ? "on" : "off"), String(gamepadIndex)); }`,
  });
  await runtime.loadScripts([
    ...(loading ? [hearsPads("Session", "GameInstance", "session"), hearsPads("Lobby", "GameSubsystem", "subsystem")] : []),
    compileClassScript({ registry, classId: "Player", graph: inputGraph("scene") }),
    compileClassScript({ registry, classId: "Menu", parentClassId: "SceneLayerActor", graph: inputGraph("layer") }),
    {
      // Raw device reads, as Code calls them: Is Key Down, the cursor's Pressed and the touch count; and on Axes, the
      // Move, Look and Tilt axes' values with device motion's tilt and whether motion is available.
      assetGuid: "Probe.class", classId: "Probe", parentClassId: "Actor", anchors: [],
      source: [
        'export function Probe(ctx) { ctx.log("log", "probe", [ctx.isKeyDown("Space"), ctx.getCursorPosition().pressed, ctx.getTouches().length].join(" ")); }',
        'export function Axes(ctx) {',
        '  const value = (Name, Asset) => ctx.getInputState({ Name, Asset })?.value ?? null;',
        '  const motion = ctx.getDeviceMotion();',
        '  ctx.log("log", "probe-axes", [value("Move", "move"), value("Look", "look"), value("Tilt", "tilt"), motion.tilt.x, motion.available].join(" "));',
        '}',
      ].join("\n"),
      entryPoints: [{ name: "Probe", event: "Probe", isAsync: false }, { name: "Axes", event: "Axes", isAsync: false }],
    },
  ]);
  await runtime.realizePlayWorld();
  const layer = runtime.createSceneLayer("menu")!;
  runtime.start();
  const player = runtime.getWorld().findActor("player")!;
  const menuActor = runtime.getWorld().findActor(`${layer.guid}:menu`)!;
  const button = menuActor.components.find((component) => component.guid === "button")!;
  const above = runtime.getWorld().findActor(`${layer.guid}:above`)!.components.find((component) => component.guid === "button")!;
  let seen = 0;
  /** The log lines (`category:message`) since the last call. */
  const lines = () => {
    const out = commands.slice(seen).flatMap((command) =>
      command.type === "log" && /^(scene|layer|mode|probe|session|subsystem)/.test(command.category ?? "")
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
  /** The Scene's axes, then the same reads from the Scene Layer's side (the Menu actor's). */
  const axes = () => {
    runtime.invokeScriptEvent("Probe", "Axes", runtime.getWorld().findActor("player-probe")!);
    runtime.invokeScriptEvent("Probe", "Axes", menuActor);
  };
  /** A press on the menu's button that slides off it: it clicks nothing and leaves the focus there. */
  const press = () => {
    for (const event of ["onPressStart", "onPressEnd"] as const) runtime.applySceneLayerPointer({ type: "sceneLayerPointer", layerId: layer.guid, actorGuid: menuActor.guid, componentId: "button", event });
  };
  /** The host shows the layers and the Scene that it was told of. */
  const shown = (what: "sceneLayerRealized" | "sceneRealized") => {
    for (const command of commands) {
      if (command.type !== what) continue;
      if (command.type === "sceneRealized") runtime.notifySceneModelsReady(command.sceneAssetGuid, command.sceneLoadId);
      else if (command.type === "sceneLayerRealized") runtime.notifySceneLayerReady(command.layerId, command.layerLoadId);
    }
  };
  return { runtime, commands, layer, player, menuActor, button, above, lines, step, call, poll, press, probe, axes, shown };
}

const space = (phase: "down" | "up") => ({ kind: "key", code: "Space", phase });
const key = (code: string, phase: "down" | "up") => ({ kind: "key", code, phase });
/** Pad `index`'s whole state: Face Button Down (Jump) and axis 2 (Look). */
const pad = (index: number, jump = 0, look = 0) => ({ kind: "gamepad", gamepadIndex: index, buttons: [jump], axes: [0, 0, look] });
const motion = (gamma: number) => ({
  kind: "motion", beta: 0, gamma, screenAngle: 0, accelerationX: 0, accelerationY: 0, accelerationZ: 0, peakAcceleration: 0,
  rotationX: 0, rotationY: 0, rotationZ: 0,
});
const finger = (id: number, phase: "down" | "move" | "up", x = 10, y = 10) =>
  ({ kind: "pointer", pointerId: id, phase, x, y, button: 0, pointerType: "touch" });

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

  it("after Scene Only leaves no button hovered by a pointer the host let go of, and gives a menu hidden meanwhile its Initial Focus again", async () => {
    const run = await play();
    try {
      const pointer = (event: "onMouseEnter" | "onMouseLeave") => run.runtime.applySceneLayerPointer({
        type: "sceneLayerPointer", layerId: run.layer.guid, actorGuid: run.menuActor.guid, componentId: "button", event });
      const show = (visibility: "visible" | "collapsed") => {
        for (const actor of [run.menuActor, run.above.owner!]) actor.setVariable("visibility", visibility);
      };
      run.step();
      run.step();
      pointer("onMouseEnter");
      run.step();
      expect([run.button.getVariable("focused"), run.button.getVariable("hovered")]).toEqual([true, true]);
      show("collapsed");
      run.call("SceneOnly");
      run.step();
      // What the host sends as it lets go, which Scene Only keeps from the layer.
      pointer("onMouseLeave");
      run.step();
      show("visible");
      run.call("Both");
      run.step();
      run.step();
      expect([run.button.getVariable("focused"), run.button.getVariable("hovered")]).toEqual([true, false]);
      pointer("onMouseEnter");
      expect(run.button.getVariable("hovered")).toBe(true);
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
      // The button has the Initial Focus; a pointer press and hover hold it down.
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
      // Nothing gives the controls input back while Scene Only lasts: navigation or pointer events. A Tab is still answered.
      const heard = run.commands.length;
      run.runtime.applySceneLayerFocusNavigate(false);
      expect(run.commands.slice(heard)).toEqual([{ type: "sceneLayerFocusHeld", held: false }]);
      run.runtime.applySceneLayerPointer({ type: "sceneLayerPointer", layerId: run.layer.guid, actorGuid: run.menuActor.guid, componentId: "button", event: "onPressStart" });
      run.step(space("up"));
      run.step(space("down"));
      expect([run.button.getVariable("focused"), run.button.getVariable("pressed")]).toEqual([false, false]);
      expect(run.lines()).toEqual(["scene:released", "layer:released", "scene:started", "layer:started"]);
      run.poll();
      expect(run.lines()).toEqual(["scene-poll:true", "layer-poll:true"]);
      // Space, Activate's default, is held as Scene Only ends: it presses nothing until it is pressed again.
      run.call("Both");
      run.step();
      expect(run.button.getVariable("focused")).toBe(false);
      run.press();
      run.step();
      expect([run.button.getVariable("focused"), run.button.getVariable("pressed")]).toEqual([true, false]);
      run.step(space("up"));
      run.step(space("down"));
      expect(run.button.getVariable("pressed")).toBe(true);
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
      // The click is a tap for the Scene Layer's side, which saw it whole; never for the Scene.
      run.step(space("up"), mouse("up"));
      expect(run.lines()).toEqual(["layer:released", "layer-touch-ended:false", "layer:tap"]);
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
  it("releases every control the Scene held when Layers Only begins, and sets its axes, sticks and motion at rest", async () => {
    const run = await play();
    try {
      run.step(key("KeyD", "down"), space("down"), pad(0, 0, 0.8), motion(15));
      run.lines();
      run.axes();
      expect(run.lines()).toEqual(["probe-axes:1 0.8 0.5 0.5 true", "probe-axes:1 0.8 0.5 0.5 true"]);
      run.call("LayersOnly");
      run.step();
      // Released once on the switch's tick, the pad's connection kept; the Scene Layer's side keeps all of it.
      expect(run.lines()).toEqual(["scene:released"]);
      run.axes();
      run.probe();
      expect(run.lines()).toEqual(["probe-axes:0 0 0 0 true", "probe-axes:1 0.8 0.5 0.5 true", "probe:false false 0"]);
      // While Layers Only lasts the Scene hears nothing more, motion and the pad included.
      run.step(motion(-15), pad(0, 1, 0.8));
      run.axes();
      run.poll();
      expect(run.lines()).toEqual(["probe-axes:0 0 0 0 true", "probe-axes:1 0.8 -0.5 -0.5 true", "scene-poll:false", "layer-poll:true"]);
    } finally {
      run.runtime.stop();
    }
  });

  it("keeps each control held when the Scene regains input from it entirely, while fresh ones reach it", async () => {
    const run = await play();
    try {
      run.step(pad(0));
      run.call("LayersOnly");
      run.step();
      // Pressed while the Scene has no input: Move left (A), Jump on the pad, and Look on its stick.
      run.step(key("KeyA", "down"), pad(0, 1, 0.8));
      run.call("Both");
      run.step();
      run.step();
      run.lines();
      run.axes();
      expect(run.lines()).toEqual(["probe-axes:0 0 0 0 false", "probe-axes:-1 0.8 0 0 false"]);
      // A fresh D moves the Scene right: the A it never saw pressed does not cancel it, as it does for the Scene Layer.
      run.step(key("KeyD", "down"));
      run.axes();
      expect(run.lines()).toEqual(["probe-axes:1 0 0 0 false", "probe-axes:0 0.8 0 0 false"]);
      // Neither A's release nor the pad button's reaches the Scene; a stick moved a little stays away, moved on it is back.
      run.step(key("KeyA", "up"), pad(0, 0, 0.7));
      run.axes();
      expect(run.lines()).toEqual(["layer:released", "probe-axes:1 0 0 0 false", "probe-axes:1 0.7 0 0 false"]);
      run.step(pad(0, 1, 0.3));
      run.axes();
      expect(run.lines()).toEqual(["scene:started", "layer:started", "probe-axes:1 0.3 0 0 false", "probe-axes:1 0.3 0 0 false"]);
    } finally {
      run.runtime.stop();
    }
  });

  it("keeps a finger held when the Scene regains input from its gestures, while a fresh finger taps and touches alone", async () => {
    const run = await play();
    const lines = () => run.lines().filter((line) => !line.endsWith(":fire"));
    try {
      run.call("LayersOnly");
      run.step();
      // A quick tap that spans the switch is no tap for the Scene.
      run.step(finger(1, "down"));
      run.call("Both");
      run.step();
      run.step(finger(1, "up"));
      expect(lines().sort()).toEqual(["layer-touch-ended:false", "layer-touch:began", "layer:tap"]);
      // Finger 1 goes down again in Layers Only and stays down.
      run.call("LayersOnly");
      run.step();
      run.step(finger(1, "down", 100, 100));
      run.call("Both");
      run.step();
      lines();
      // A fresh finger is the Scene's first and only one: it begins a touch and taps, which the Scene Layer's side,
      // holding two fingers, does not see as a tap.
      run.step(finger(2, "down", 200, 200));
      run.probe();
      expect(lines()).toEqual(["scene-touch:began", "layer-touch:began", "probe:false true 1"]);
      run.step(finger(2, "up", 200, 200));
      expect(lines().sort()).toEqual(["layer-touch-ended:false", "scene-touch-ended:false", "scene:tap"]);
      // The held finger and a fresh one spreading apart pinch for the Scene Layer's side only.
      run.step(finger(3, "down", 200, 200));
      run.step(finger(1, "move", 50, 50), finger(3, "move", 300, 300));
      run.step(finger(1, "move", 20, 20), finger(3, "move", 400, 400));
      expect(lines()).toEqual(["scene-touch:began", "layer-touch:began", "layer:pinch"]);
      // The held finger's moves and lift never reach the Scene.
      run.step(finger(1, "up", 20, 20));
      expect(lines()).toEqual(["layer-touch-ended:false"]);
      // Once lifted, the finger is the Scene's again from its next press.
      run.step(finger(1, "down", 50, 50));
      expect(lines()).toEqual(["scene-touch:began", "layer-touch:began"]);
    } finally {
      run.runtime.stop();
    }
  });

  it("gives the Scene pad connections only as they stand when it regains input, while Scene Layers hear each one", async () => {
    const run = await play();
    const pads = () => run.lines().filter((line) => line.includes("-pad-"));
    try {
      run.step(pad(0));
      expect(pads()).toEqual(["scene-pad-on:0", "layer-pad-on:0"]);
      run.call("LayersOnly");
      run.step();
      // Pad 1 comes and goes, pad 0 goes and pad 2 comes while the Scene has no input.
      run.step(pad(1));
      run.step({ kind: "gamepadDisconnect", gamepadIndex: 1 }, { kind: "gamepadDisconnect", gamepadIndex: 0 }, pad(2));
      expect(pads().sort()).toEqual(["layer-pad-off:0", "layer-pad-off:1", "layer-pad-on:1", "layer-pad-on:2"]);
      run.call("Both");
      run.step();
      expect(pads().sort()).toEqual(["scene-pad-off:0", "scene-pad-on:2"]);
      run.step({ kind: "gamepadDisconnect", gamepadIndex: 2 });
      expect(pads()).toEqual(["scene-pad-off:2", "layer-pad-off:2"]);
    } finally {
      run.runtime.stop();
    }
  });

  it("tells a Scene that has loaded of the gamepads that came meanwhile, while a Scene Layer and the Game Instance hear each one at once", async () => {
    const run = await play({ loading: true });
    const pads = () => run.lines().filter((line) => line.includes("-pad-")).sort();
    const heardBy = (sides: readonly string[], what: string) => sides.map((side) => `${side}-pad-${what}`);
    const ALL = ["layer", "scene", "session", "subsystem"], RUNNING = ["layer", "session", "subsystem"];
    try {
      run.shown("sceneLayerRealized");
      // Pad 0 is there from the first frame, pad 1 comes and goes while the Scene loads.
      run.step(pad(0), pad(1));
      run.step({ kind: "gamepadDisconnect", gamepadIndex: 1 });
      expect(pads()).toEqual([...heardBy(RUNNING, "on:0"), ...heardBy(RUNNING, "on:1"), ...heardBy(RUNNING, "off:1")].sort());
      run.shown("sceneRealized");
      run.step();
      run.step();
      expect(pads()).toEqual(["scene-pad-on:0"]);
      // From then on all hear the same.
      run.step(pad(2));
      expect(pads()).toEqual(heardBy(ALL, "on:2"));
      run.step({ kind: "gamepadDisconnect", gamepadIndex: 2 });
      expect(pads()).toEqual(heardBy(ALL, "off:2"));

      // The next Scene hears of pad 1, which connects while it loads, and of pad 3, which goes, not of pad 0, which the game knows.
      run.step(pad(3));
      expect(pads()).toEqual(heardBy(ALL, "on:3"));
      run.call("Next");
      run.step();
      run.step(pad(1), { kind: "gamepadDisconnect", gamepadIndex: 3 });
      expect(pads()).toEqual([...heardBy(RUNNING, "on:1"), ...heardBy(RUNNING, "off:3")].sort());
      run.shown("sceneRealized");
      run.step();
      run.step();
      expect(run.runtime.getWorld().findActor("next-player")).toBeDefined();
      expect(pads()).toEqual(["scene-pad-off:3", "scene-pad-on:1"]);
    } finally {
      run.runtime.stop();
    }
  });

  it("keeps a direction held when Scene Only ends from focus navigation until released, while a fresh Activate works at once on what has the focus", async () => {
    const run = await play();
    const arrow = (phase: "down" | "up") => key("ArrowUp", phase);
    const enter = (phase: "down" | "up") => key("Enter", phase);
    const state = () => [run.button.getVariable("focused"), run.button.getVariable("pressed"), run.above.getVariable("focused")];
    try {
      run.step();
      run.call("SceneOnly");
      run.step();
      // Up, pressed while Scene Layer controls take no input, is still held as they get it back.
      run.step(arrow("down"));
      run.call("Both");
      run.step();
      run.step();
      expect(state()).toEqual([false, false, false]);
      // Nothing has the focus, so Enter is the game's alone.
      run.step(enter("down"));
      expect(state()).toEqual([false, false, false]);
      run.step(enter("up"));
      // A press gives it: a fresh Enter presses that button at once, though Up is still held.
      run.press();
      run.step(enter("down"));
      expect(state()).toEqual([true, true, false]);
      run.step(enter("up"));
      expect(state()).toEqual([true, false, false]);
      // Up's release moves nothing; only its next press moves focus up.
      run.step(arrow("up"));
      expect(state()).toEqual([true, false, false]);
      run.step(arrow("down"), arrow("up"));
      expect(state()).toEqual([false, false, true]);
    } finally {
      run.runtime.stop();
    }
  });
});
