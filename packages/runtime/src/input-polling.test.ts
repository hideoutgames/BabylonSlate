import { describe, expect, it } from "vitest";
import { classVariableKey, createActor, createDefaultSceneSettings, type InputAssetDefinition, type SerializedActor } from "@haptic/core";
import type { RawInputEvent } from "@haptic/input";
import type { LogicGraph } from "@haptic/scripting";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { createInProcessRuntime } from "./driver";
import { compileClassScript, graphNode, wire } from "./testing/graph-scenario";

const registry = createDefaultNodeRegistry();
const n = (id: string, typeId: string, properties: Record<string, unknown> = {}) => graphNode(registry, id, typeId, properties);
const setSelf = (id: string, name: string, typeId: string, extra: Record<string, unknown> = {}) =>
  n(id, "variables.set", { variableName: name, typeId, implicitSelf: true, ...extra });

const JUMP = { Name: "Jump", Asset: "jump" };
const MOVE = { Name: "Move", Asset: "move" };
const THROTTLE = { Name: "Throttle", Asset: "throttle" };
const WALK = { Name: "Walk", Asset: "walk" };
const SPRINT = { Name: "Sprint", Asset: "sprint" };
const AIM = { Name: "Aim", Asset: "aim" };
const inputAssets = [
  { guid: "jump", name: "Jump", type: "InputAction", valueType: "button", bindings: [{ id: "space", device: "key", code: "Space" }] },
  { guid: "move", name: "Move", type: "InputAxis", valueType: "2d", bindings: [
    { id: "d", device: "key", code: "KeyD", component: "x", digitalValue: 1 },
    { id: "w", device: "key", code: "KeyW", component: "y", digitalValue: 1 },
  ] },
  { guid: "throttle", name: "Throttle", type: "InputAxis", valueType: "1d", bindings: [
    { id: "up", device: "key", code: "ArrowUp", digitalValue: 1 },
    { id: "down", device: "key", code: "ArrowDown", digitalValue: -0.5 },
  ] },
  { guid: "walk", name: "Walk", type: "InputAction", valueType: "button", bindings: [{ id: "e", device: "key", code: "KeyE" }] },
  { guid: "sprint", name: "Sprint", type: "InputAction", valueType: "button", bindings: [
    { id: "shift-e", device: "key", code: "KeyE", modifiers: { shift: true } },
  ] },
  { guid: "aim", name: "Aim", type: "InputAxis", valueType: "2d", bindings: [
    { id: "x", device: "gamepadAxis", code: "0:0", component: "x", deadZone: 0.15 },
    { id: "y", device: "gamepadAxis", code: "0:1", component: "y", deadZone: 0.15, invert: true },
  ] },
] as unknown as InputAssetDefinition[];

async function play(graph: LogicGraph, variables: unknown[]) {
  const runtime = createInProcessRuntime({
    seed: 1, preferSoftwarePhysics: true, dt: 1 / 60, inputAssets,
    playScene: { name: "Input", viewportMode: "3d", settings: createDefaultSceneSettings(), folders: [], actors: [
      createActor("player", "Player", { classId: "Player" }) as SerializedActor,
    ] },
  });
  await runtime.loadScripts([compileClassScript({ registry, classId: "Player", graph, variables: variables as never })]);
  await runtime.realizePlayWorld();
  runtime.start();
  const player = runtime.getWorld().findActor("player")!;
  let tickIndex = 0;
  const send = (...events: Array<Record<string, unknown>>) =>
    runtime.pushInput(events.map((event) => ({ tick: tickIndex, ...event })) as RawInputEvent[]);
  const tick = () => { runtime.tick(); tickIndex++; };
  return { runtime, player, send, tick, v: (name: string) => player.getVariable(classVariableKey(name)) };
}

/** Event Input Action on `input` keeps Event Held (true from Started, false from Released); Event Tick, after it, polls Polled Held. */
function heldGraph(input: { Name: string; Asset: string } = JUMP): LogicGraph {
  return {
    id: "event-graph", kind: "event",
    nodes: [
      n("action", "input.actionEvent", { "default:binding": { Input: input } }),
      setSelf("on", "EventHeld", "bool", { "default:value": true }),
      setSelf("off", "EventHeld", "bool", { "default:value": false }),
      n("tick", "flow.event.tick"),
      n("poll", "input.isActionHeld", { "default:input": input }),
      setSelf("polled", "PolledHeld", "bool"),
      n("poll-custom", "flow.event.custom", { name: "Poll" }),
      setSelf("polled-custom", "CustomHeld", "bool"),
    ],
    edges: [
      wire("action", "started", "on", "execIn"),
      wire("action", "released", "off", "execIn"),
      wire("tick", "execOut", "polled", "execIn"),
      wire("poll", "held", "polled", "value"),
      wire("poll-custom", "execOut", "polled-custom", "execIn"),
      wire("poll", "held", "polled-custom", "value"),
    ],
  };
}

const HELD_VARIABLES = [
  { name: "EventHeld", type: "bool", defaultValue: false },
  { name: "PolledHeld", type: "bool", defaultValue: false },
  { name: "CustomHeld", type: "bool", defaultValue: false },
];

describe("Is Input Action Held", () => {
  it("is true from the tick Started runs until the tick Released runs, as the event sees it", async () => {
    const run = await play(heldGraph(), HELD_VARIABLES);
    const event: unknown[] = [];
    const polled: unknown[] = [];
    const step = (...events: Array<Record<string, unknown>>) => {
      if (events.length) run.send(...events);
      run.tick();
      event.push(run.v("EventHeld"));
      polled.push(run.v("PolledHeld"));
    };
    try {
      step();
      step({ kind: "key", code: "Space", phase: "down" });
      step();
      step({ kind: "key", code: "Space", phase: "up" });
      step();
      // Pressed and released within one tick: Started and Released both run, and nothing is held.
      step({ kind: "key", code: "Space", phase: "down" }, { kind: "key", code: "Space", phase: "up" });
      expect(event).toEqual([false, true, true, false, false, false]);
      expect(polled).toEqual([false, true, true, false, false, false]);
    } finally {
      run.runtime.stop();
    }
  });

  it("follows the modifier rule as the event does: W alone yields to Shift+W while Shift is held", async () => {
    // One session per action, given the same keys: Walk on E, Sprint on Shift+E.
    const walk = await play(heldGraph(WALK), HELD_VARIABLES);
    const sprint = await play(heldGraph(SPRINT), HELD_VARIABLES);
    const rows: unknown[] = [];
    const step = (...events: Array<Record<string, unknown>>) => {
      for (const run of [walk, sprint]) {
        if (events.length) run.send(...events);
        run.tick();
      }
      rows.push([walk.v("EventHeld"), walk.v("PolledHeld"), sprint.v("EventHeld"), sprint.v("PolledHeld")]);
    };
    try {
      step({ kind: "key", code: "KeyE", phase: "down" });
      step({ kind: "key", code: "ShiftLeft", phase: "down" });
      step({ kind: "key", code: "ShiftLeft", phase: "up" });
      expect(rows).toEqual([
        [true, true, false, false],
        [false, false, true, true],
        [true, true, false, false],
      ]);
    } finally {
      walk.runtime.stop();
      sprint.runtime.stop();
    }
  });

  it("reads false once input is blocked, without the key coming up", async () => {
    const run = await play(heldGraph(), HELD_VARIABLES);
    try {
      run.send({ kind: "key", code: "Space", phase: "down" });
      run.tick();
      expect(run.v("PolledHeld")).toBe(true);
      // A session pause (focus lost, a debugger stop) clears held input.
      run.runtime.pause("user");
      run.runtime.resume("user");
      run.tick();
      expect(run.v("PolledHeld")).toBe(false);
    } finally {
      run.runtime.stop();
    }
  });

  it("reads false while the game is paused for an object that does not tick on pause", async () => {
    const run = await play(heldGraph(), HELD_VARIABLES);
    try {
      run.send({ kind: "key", code: "Space", phase: "down" });
      run.tick();
      run.runtime.invokeScriptEvent("Player", "Poll", run.player);
      expect(run.v("CustomHeld")).toBe(true);
      run.runtime.setGamePaused(true);
      run.tick();
      run.runtime.invokeScriptEvent("Player", "Poll", run.player);
      expect(run.v("CustomHeld")).toBe(false);
      // An object that ticks on pause still gets its input events, so it reads the key.
      run.player.tickOnPause = true;
      run.runtime.invokeScriptEvent("Player", "Poll", run.player);
      expect(run.v("CustomHeld")).toBe(true);
    } finally {
      run.runtime.stop();
    }
  });
});

describe("Get Input Axis Value", () => {
  it("reads each tick the value the Event Input Axis delivered, as a Vector2 for a 2D axis and a Float for a 1D one", async () => {
    const graph: LogicGraph = {
      id: "event-graph", kind: "event",
      nodes: [
        n("move", "input.axisEvent", { "default:binding": { Input: MOVE }, valueType: "2d" }),
        setSelf("move-held", "EventMove", "vec2"),
        setSelf("move-released", "EventMove", "vec2"),
        n("throttle", "input.axisEvent", { "default:binding": { Input: THROTTLE }, valueType: "1d" }),
        setSelf("throttle-held", "EventThrottle", "float"),
        setSelf("throttle-released", "EventThrottle", "float"),
        n("tick", "flow.event.tick"),
        n("poll-move", "input.getAxisValue", { "default:input": MOVE, valueType: "2d" }),
        n("poll-throttle", "input.getAxisValue", { "default:input": THROTTLE, valueType: "1d" }),
        setSelf("polled-move", "PolledMove", "vec2"),
        setSelf("polled-throttle", "PolledThrottle", "float"),
      ],
      edges: [
        wire("move", "held", "move-held", "execIn"), wire("move", "value", "move-held", "value"),
        wire("move", "released", "move-released", "execIn"), wire("move", "value", "move-released", "value"),
        wire("throttle", "held", "throttle-held", "execIn"), wire("throttle", "value", "throttle-held", "value"),
        wire("throttle", "released", "throttle-released", "execIn"), wire("throttle", "value", "throttle-released", "value"),
        wire("tick", "execOut", "polled-move", "execIn"), wire("poll-move", "value", "polled-move", "value"),
        wire("polled-move", "execOut", "polled-throttle", "execIn"), wire("poll-throttle", "value", "polled-throttle", "value"),
      ],
    };
    const run = await play(graph, [
      { name: "EventMove", type: "vec2", defaultValue: { x: 9, y: 9 } },
      { name: "PolledMove", type: "vec2", defaultValue: { x: 9, y: 9 } },
      { name: "EventThrottle", type: "float", defaultValue: 9 },
      { name: "PolledThrottle", type: "float", defaultValue: 9 },
    ]);
    const rows: unknown[] = [];
    const step = (...events: Array<Record<string, unknown>>) => {
      if (events.length) run.send(...events);
      run.tick();
      rows.push([run.v("EventMove"), run.v("PolledMove"), run.v("EventThrottle"), run.v("PolledThrottle")]);
    };
    try {
      step({ kind: "key", code: "KeyD", phase: "down" }, { kind: "key", code: "ArrowDown", phase: "down" });
      step({ kind: "key", code: "KeyW", phase: "down" });
      step({ kind: "key", code: "KeyD", phase: "up" }, { kind: "key", code: "KeyW", phase: "up" }, { kind: "key", code: "ArrowDown", phase: "up" });
      expect(rows).toEqual([
        [{ x: 1, y: 0 }, { x: 1, y: 0 }, -0.5, -0.5],
        // W+D is clamped to length 1.
        [{ x: 1 / Math.SQRT2, y: 1 / Math.SQRT2 }, { x: 1 / Math.SQRT2, y: 1 / Math.SQRT2 }, -0.5, -0.5],
        [{ x: 0, y: 0 }, { x: 0, y: 0 }, 0, 0],
      ]);
    } finally {
      run.runtime.stop();
    }
  });
});

describe("Get Input Axis Value and a stick's dead zone", () => {
  it("reads a stick's 2D value with the dead zone on its length, as Event Input Axis delivers it", async () => {
    const graph: LogicGraph = {
      id: "event-graph", kind: "event",
      nodes: [
        n("aim", "input.axisEvent", { "default:binding": { Input: AIM }, valueType: "2d" }),
        setSelf("aim-held", "EventAim", "vec2"),
        n("tick", "flow.event.tick"),
        n("poll", "input.getAxisValue", { "default:input": AIM, valueType: "2d" }),
        setSelf("polled", "PolledAim", "vec2"),
      ],
      edges: [
        wire("aim", "held", "aim-held", "execIn"), wire("aim", "value", "aim-held", "value"),
        wire("tick", "execOut", "polled", "execIn"), wire("poll", "value", "polled", "value"),
      ],
    };
    const run = await play(graph, [
      { name: "EventAim", type: "vec2", defaultValue: { x: 9, y: 9 } },
      { name: "PolledAim", type: "vec2", defaultValue: { x: 9, y: 9 } },
    ]);
    try {
      // Each axis is inside the 0.15 dead zone, but the stick's length (0.198) is not.
      run.send({ kind: "gamepad", gamepadIndex: 0, buttons: [], axes: [0.14, -0.14] });
      run.tick();
      for (const value of [run.v("EventAim"), run.v("PolledAim")] as Array<{ x: number; y: number }>) {
        expect(value.x).toBeCloseTo(0.0399, 4);
        expect(value.y).toBeCloseTo(0.0399, 4);
      }
    } finally {
      run.runtime.stop();
    }
  });
});
