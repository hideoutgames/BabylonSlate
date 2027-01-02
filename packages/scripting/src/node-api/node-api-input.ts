/**
 * `Engine.Input`'s hand-written functions: the input events as bindings (`bindAction`, `bindAxis`, `bindAnyKey`,
 * `bindGamepadConnected`, `bindGamepadDisconnected`, `bindTouch`) and reads of the tick's input (`getActionValue`,
 * `getAxisValue`, `isKeyDown`, `getPressedKeys`). Each binding's listener runs every tick in its object's input phase
 * (`CodeApiScope.bindInput`, where a graph Class's input events run) and does what the event node's compiled entry does
 * (`compile-input-events.ts`): the same reads of the script context, the same phases in the same order.
 */
import type { NodeApiFunction } from "./node-api-build";

/** The input event nodes and the `Engine.Input` call a Code class binds each with instead of a method. */
export const INPUT_EVENT_BINDINGS: Readonly<Record<string, string>> = {
  "input.actionEvent": "Engine.Input.bindAction(action, { started, held, released })",
  "input.axisEvent": "Engine.Input.bindAxis(axis, { started, held, released })",
  "input.onAnyKeyPressed": "Engine.Input.bindAnyKey(handler)",
  "input.onGamepadConnected": "Engine.Input.bindGamepadConnected(handler)",
  "input.onGamepadDisconnected": "Engine.Input.bindGamepadDisconnected(handler)",
  "input.onTouchBegan": "Engine.Input.bindTouch({ began })",
  "input.onTouchMoved": "Engine.Input.bindTouch({ moved })",
  "input.onTouchEnded": "Engine.Input.bindTouch({ ended })",
};

/** The callees whose first argument is an Input Action or Input Axis, by what it must be. */
export const INPUT_REFERENCE_CALLS: Readonly<Record<string, "InputAction" | "InputAxis">> = {
  "Engine.Input.bindAction": "InputAction",
  "Engine.Input.bindAxis": "InputAxis",
  "Engine.Input.getActionValue": "InputAction",
  "Engine.Input.getAxisValue": "InputAxis",
};

/**
 * The shared part: the error each problem throws (with where the call is), the input a reference names, the binding
 * of one handler object once per object, and a handler's result as the listener's (several waits, one Promise).
 */
const INPUT_PRELUDE = `
  const fail = (fn, message, where) => { throw new Error("Engine.Input." + fn + ": " + message + (where ? " (" + where + ")" : "") + "."); };
  const inputOf = (ctx, fn, reference, kind, where) => {
    let guid = "", label = "";
    if (typeof reference === "string") {
      const text = reference.trim();
      const hash = text.lastIndexOf("#");
      guid = (hash >= 0 ? text.slice(hash + 1) : text).trim();
      label = (hash >= 0 ? text.slice(0, hash).trim() : "") || guid;
    } else if (reference !== null && typeof reference === "object") {
      const input = typeof reference.Asset === "string" ? reference : reference.Input !== null && typeof reference.Input === "object" && typeof reference.Input.Asset === "string" ? reference.Input : null;
      if (input) { guid = input.Asset; label = (typeof input.Name === "string" && input.Name) || guid; }
    }
    if (!label) label = JSON.stringify(String(reference));
    const name = kind === "action" ? "Input Action" : "Input Axis";
    const state = guid ? ctx.getInputState?.({ Name: "", Asset: guid }) : null;
    if (!state) fail(fn, label + " is not an " + name + " of this game", where);
    if ((state.valueType === "button") !== (kind === "action")) fail(fn, (state.input.Name || label) + " is not an " + name, where);
    return { Name: state.input.Name, Asset: guid };
  };
  const copy = (value) => value !== null && typeof value === "object" ? { ...value } : value;
  const bound = new WeakMap();
  const bindOnce = (scope, ctx, handlers, key, listener, fn, what, where) => {
    const self = ctx.self;
    let entries = bound.get(handlers);
    if (!entries) bound.set(handlers, entries = []);
    const existing = entries.find((entry) => entry.key === key && entry.self === self && entry.live);
    if (existing) return existing.unbind;
    const unbind = scope.bindInput(listener);
    if (!unbind) fail(fn, "only a class with an object can receive " + what, where);
    const entry = { key, self, live: true, unbind: () => { entry.live = false; unbind(); } };
    entries.push(entry);
    return entry.unbind;
  };
  const waitFor = (waits, result) => {
    if (result === null || typeof result !== "object" && typeof result !== "function" || typeof result.then !== "function") return waits;
    (waits ??= []).push(result);
    return waits;
  };
  const handlersOf = (fn, handlers, phases, what, where) => {
    if (handlers === null || typeof handlers !== "object") fail(fn, "the handlers of " + what + " are not an object of " + phases.join(", "), where);
    for (const key of Object.keys(handlers)) {
      if (!phases.includes(key)) fail(fn, what + " has no " + key + ": its handlers are " + phases.join(", "), where);
      if (typeof handlers[key] !== "function") fail(fn, "the " + key + " handler of " + what + " is not a function", where);
    }
  };`;

/**
 * `bindAction` and `bindAxis(reference, handlers, where, scope)`: Event Input Action / Axis on the binding object. Each
 * tick the input is active, as the event node: Released, Started then Held while it is held (a release and a new
 * press in one tick finish the old hold first), else Started then Released, each with its value (Started the one that
 * started it, also for a tap between two ticks, Released the one at rest), held seconds and last held seconds.
 */
function phaseBindSource(fn: string, kind: "action" | "axis"): string {
  return `(() => {${INPUT_PRELUDE}
  const PHASES = ["started", "held", "released"], HELD_ORDER = ["released", "started", "held"], ORDER = ["started", "released"];
  const valueIn = (phase, state) => {
    if (phase === "held") return copy(state.value);
    if (state.valueType === "button") return phase === "started";
    return phase === "started" ? copy(state.activeValue ?? state.value) : state.valueType === "2d" ? { x: 0, y: 0 } : 0;
  };
  return function (ctx, reference, handlers, where, scope) {
    const input = inputOf(ctx, ${JSON.stringify(fn)}, reference, ${JSON.stringify(kind)}, where);
    handlersOf(${JSON.stringify(fn)}, handlers, PHASES, input.Name, where);
    return bindOnce(scope, ctx, handlers, input.Asset, (tick) => {
      const state = tick.getInputState?.(input);
      if (!state || (state.valueType === "button") !== ${kind === "action" ? "true" : "false"}) return undefined;
      let waits = null;
      for (const phase of state.held ? HELD_ORDER : ORDER) {
        const handler = handlers[phase];
        if (!state[phase] || typeof handler !== "function") continue;
        waits = waitFor(waits, handler({ value: valueIn(phase, state), heldSeconds: state.heldSeconds, lastHeldSeconds: state.lastHeldSeconds }));
      }
      return waits && Promise.all(waits);
    }, ${JSON.stringify(fn)}, input.Name, where);
  };
})()`;
}

/** `bindAnyKey(handler, where, scope)`: Event On Any Key Pressed: once per key newly pressed this tick, in order. */
const ANY_KEY_SOURCE = `(() => {${INPUT_PRELUDE}
  return function (ctx, handler, where, scope) {
    if (typeof handler !== "function") fail("bindAnyKey", "the handler is not a function", where);
    return bindOnce(scope, ctx, handler, "anyKey", (tick) => {
      let waits = null;
      for (const key of tick.getPressedKeys?.() ?? []) waits = waitFor(waits, handler({ key }));
      return waits && Promise.all(waits);
    }, "bindAnyKey", "keys", where);
  };
})()`;

/** `bindGamepadConnected` / `bindGamepadDisconnected(handler, where, scope)`: once per pad that came or went this tick. */
function gamepadBindSource(fn: string, connected: boolean): string {
  return `(() => {${INPUT_PRELUDE}
  return function (ctx, handler, where, scope) {
    if (typeof handler !== "function") fail(${JSON.stringify(fn)}, "the handler is not a function", where);
    return bindOnce(scope, ctx, handler, ${JSON.stringify(fn)}, (tick) => {
      let waits = null;
      for (const pad of tick.gamepadConnections ?? []) {
        if (pad.connected !== ${connected}) continue;
        waits = waitFor(waits, handler({ index: pad.gamepadIndex }));
      }
      return waits && Promise.all(waits);
    }, ${JSON.stringify(fn)}, "gamepads", where);
  };
})()`;
}

/**
 * `bindTouch(handlers, where, scope)`: Event On Touch Began, Moved and Ended, in that order, each once per touch record
 * of its phase this tick (Ended also for a cancelled touch), in input order.
 */
const TOUCH_SOURCE = `(() => {${INPUT_PRELUDE}
  const PHASES = ["began", "moved", "ended"];
  const outputs = {
    began: (touch) => ({ touch: { ...touch }, finger: touch.Finger, position: { ...touch.Position } }),
    moved: (touch) => ({ touch: { ...touch }, finger: touch.Finger, position: { ...touch.Position }, delta: { ...touch.Delta } }),
    ended: (touch) => ({ touch: { ...touch }, finger: touch.Finger, position: { ...touch.Position }, cancelled: touch.Phase === "Cancelled" }),
  };
  const matches = {
    began: (touch) => touch.Phase === "Began",
    moved: (touch) => touch.Phase === "Moved",
    ended: (touch) => touch.Phase === "Ended" || touch.Phase === "Cancelled",
  };
  return function (ctx, handlers, where, scope) {
    handlersOf("bindTouch", handlers, PHASES, "touches", where);
    return bindOnce(scope, ctx, handlers, "touch", (tick) => {
      let waits = null;
      const events = tick.getTouchEvents?.() ?? [];
      for (const phase of PHASES) {
        const handler = handlers[phase];
        if (typeof handler !== "function") continue;
        for (const touch of events) if (matches[phase](touch)) waits = waitFor(waits, handler(outputs[phase](touch)));
      }
      return waits && Promise.all(waits);
    }, "bindTouch", "touches", where);
  };
})()`;

/** `getActionValue` / `getAxisValue(reference, where)`: the input's state this tick. */
function readSource(fn: string, kind: "action" | "axis"): string {
  return `(() => {${INPUT_PRELUDE}
  return function (ctx, reference, where) {
    const input = inputOf(ctx, ${JSON.stringify(fn)}, reference, ${JSON.stringify(kind)}, where);
    const state = ctx.getInputState(input);
    return { value: copy(state.value), started: state.started, held: state.held, released: state.released, heldSeconds: state.heldSeconds, lastHeldSeconds: state.lastHeldSeconds };
  };
})()`;
}

const IS_KEY_DOWN_SOURCE = `(ctx, key) => ctx.isKeyDown?.(key) === true`;
const GET_PRESSED_KEYS_SOURCE = `(ctx) => [...(ctx.getPressedKeys?.() ?? [])]`;

const reference = (name: string) => ({ name, type: "String | InputType", optional: false });
const state = (value: string) => `{ value: ${value}, started: Bool, held: Bool, released: Bool, heldSeconds: Float, lastHeldSeconds: Float }`;
const handlers = { name: "handlers", type: "any", optional: false };
const handler = { name: "handler", type: "any", optional: false };

function input(fn: Omit<NodeApiFunction, "id" | "namespace" | "fields" | "async" | "usesContext" | "handWritten">): NodeApiFunction {
  return { id: `handwritten:Engine.Input.${fn.name}`, namespace: "Input", fields: [], async: false, usesContext: true, handWritten: true, ...fn };
}

export const NODE_API_INPUT: readonly NodeApiFunction[] = [
  input({
    title: "Bind Input Action", name: "bindAction", graphNodes: ["input.actionEvent"], params: [reference("action"), handlers], returns: "() => void",
    description: "Runs started, held and released on this object as Event Input Action does; returns the function that unbinds them.",
    source: phaseBindSource("bindAction", "action"), hiddenParams: 1, passesScope: true,
    declaration: "bindAction(action: HapticInputReference, handlers: HapticInputPhaseHandlers<boolean>): () => void;",
  }),
  input({
    title: "Bind Input Axis", name: "bindAxis", graphNodes: ["input.axisEvent"], params: [reference("axis"), handlers], returns: "() => void",
    description: "Runs started, held and released on this object as Event Input Axis does; returns the function that unbinds them.",
    source: phaseBindSource("bindAxis", "axis"), hiddenParams: 1, passesScope: true,
    declaration: "bindAxis<TValue extends number | HapticVector2 = number | HapticVector2>(axis: HapticInputReference, handlers: HapticInputPhaseHandlers<TValue>): () => void;",
  }),
  input({
    title: "Bind Any Key", name: "bindAnyKey", graphNodes: ["input.onAnyKeyPressed"], params: [handler], returns: "() => void",
    description: "Runs on this object for every key newly pressed, as Event On Any Key Pressed does; returns the function that unbinds it.",
    source: ANY_KEY_SOURCE, hiddenParams: 1, passesScope: true,
    declaration: "bindAnyKey(handler: (input: { key: HapticKey }) => void | Promise<void>): () => void;",
  }),
  input({
    title: "Bind Gamepad Connected", name: "bindGamepadConnected", graphNodes: ["input.onGamepadConnected"], params: [handler], returns: "() => void",
    description: "Runs on this object when a gamepad connects, as Event On Gamepad Connected does; returns the function that unbinds it.",
    source: gamepadBindSource("bindGamepadConnected", true), hiddenParams: 1, passesScope: true,
    declaration: "bindGamepadConnected(handler: (pad: { index: number }) => void | Promise<void>): () => void;",
  }),
  input({
    title: "Bind Gamepad Disconnected", name: "bindGamepadDisconnected", graphNodes: ["input.onGamepadDisconnected"], params: [handler], returns: "() => void",
    description: "Runs on this object when a gamepad disconnects, as Event On Gamepad Disconnected does; returns the function that unbinds it.",
    source: gamepadBindSource("bindGamepadDisconnected", false), hiddenParams: 1, passesScope: true,
    declaration: "bindGamepadDisconnected(handler: (pad: { index: number }) => void | Promise<void>): () => void;",
  }),
  input({
    title: "Bind Touch", name: "bindTouch", graphNodes: ["input.onTouchBegan", "input.onTouchMoved", "input.onTouchEnded"], params: [handlers], returns: "() => void",
    description: "Runs began, moved and ended on this object as Event On Touch Began, Moved and Ended do; returns the function that unbinds them.",
    source: TOUCH_SOURCE, hiddenParams: 1, passesScope: true,
    declaration: "bindTouch(handlers: HapticTouchHandlers): () => void;",
  }),
  input({
    title: "Get Input Action Value", name: "getActionValue", params: [reference("action")], returns: state("Bool"),
    description: "An Input Action's state this tick: its value, whether it started, is held or was released, and its held seconds.",
    source: readSource("getActionValue", "action"), hiddenParams: 1,
    declaration: "getActionValue(action: HapticInputReference): HapticInputState<boolean>;",
  }),
  input({
    title: "Get Input Axis Value", name: "getAxisValue", params: [reference("axis")], returns: state("Float | Vector2"),
    description: "An Input Axis's state this tick: its value (a number, or X and Y), whether it started, is held or was released, and its held seconds.",
    source: readSource("getAxisValue", "axis"), hiddenParams: 1,
    declaration: "getAxisValue<TValue extends number | HapticVector2 = number | HapticVector2>(axis: HapticInputReference): HapticInputState<TValue>;",
  }),
  input({
    title: "Is Key Down", name: "isKeyDown", params: [{ name: "key", type: "Key", optional: false }], returns: "Bool",
    description: "Whether a key, mouse button, gamepad button, trigger or stick direction is held this tick.",
    source: IS_KEY_DOWN_SOURCE,
    declaration: "isKeyDown(key: HapticKey): boolean;",
  }),
  input({
    title: "Get Pressed Keys", name: "getPressedKeys", params: [], returns: "Key[]",
    description: "The keys, buttons and stick directions newly pressed this tick, in the order they were pressed.",
    source: GET_PRESSED_KEYS_SOURCE,
    declaration: "getPressedKeys(): HapticKey[];",
  }),
];
