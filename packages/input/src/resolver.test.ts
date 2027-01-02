import { describe, expect, it, vi } from "vitest";
import { inputMappingKey } from "./input-assets";
import {
  createDefaultInputMappings,
  normalizeInputMappings,
  type ActionBinding,
  type InputMappings,
} from "./mappings";
import { InputResolver } from "./resolver";
import type { RawInputEvent } from "./ring-buffer";

// Passes through; a sample reads each mapping's key once, so the calls count samples.
vi.mock("./input-assets", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./input-assets")>();
  return { ...actual, inputMappingKey: vi.fn(actual.inputMappingKey) };
});

function key(tick: number, code: string, phase: "down" | "up"): RawInputEvent {
  return { kind: "key", tick, code, phase };
}

describe("gamepad triggers", () => {
  const pull = (left: number, right = 0, axes: number[] = [0, 0, 0, 0]): RawInputEvent =>
    ({ kind: "gamepad", tick: 0, gamepadIndex: 0, axes, buttons: [0, 0, 0, 0, 0, 0, left, right] });
  const triggers = () => new InputResolver({
    actions: [{ name: "Aim", bindings: [{ device: "gamepadButton", code: "0:6" }] }, { name: "AimAxis", bindings: [{ device: "gamepadAxis", code: "0:4" }] }],
    axes: [
      { name: "Left", kind: "1d", bindings: [{ device: "gamepadAxis", code: "0:4" }] },
      { name: "Right", kind: "1d", bindings: [{ device: "gamepadAxis", code: "0:5", deadZone: 0.2 }] },
      { name: "Both", kind: "2d", bindings: [{ device: "gamepadAxis", code: "0:4", component: "x", deadZone: 0.5 }, { device: "gamepadAxis", code: "0:5", component: "y", deadZone: 0.5 }] },
    ],
  });

  it("read from 0 to 1 as axes and stay buttons that are pressed above half", () => {
    const resolver = triggers();
    const light = resolver.resolve([pull(0.3)]);
    expect(light.axes.Left).toBeCloseTo(0.3, 9);
    expect([light.actions.Aim!.held, light.actions.AimAxis!.held, resolver.isKeyDown("Gamepad1Button6"), light.pressedKeys]).toEqual([false, false, false, []]);
    const deep = resolver.resolve([pull(0.7)]);
    expect(deep.axes.Left).toBeCloseTo(0.7, 9);
    // One pull is one pressed key: the button.
    expect([deep.actions.Aim!.held, deep.actions.AimAxis!.held, resolver.isKeyDown("Gamepad1Axis4"), deep.pressedKeys]).toEqual([true, true, true, ["Gamepad1Button6"]]);
    const let_go = resolver.resolve([pull(0)]);
    expect([let_go.axes.Left, let_go.actions.Aim!.released]).toEqual([0, true]);
  });

  it("take a binding's Dead Zone each on its own, as no stick holds them", () => {
    const resolver = triggers();
    const state = resolver.resolve([pull(0.4, 0.6)]);
    expect(state.axes.Right).toBeCloseTo(0.5, 9);
    expect(state.axes2D.Both).toEqual({ x: 0, y: expect.closeTo(0.2, 9) });
    expect(resolver.resolve([pull(0.4, 0.15)]).axes.Right).toBe(0);
  });

  it("are the pad's triggers whatever further axes it reports, and rest when it goes", () => {
    const resolver = triggers();
    expect(resolver.resolve([pull(0.3, 0, [0, 0, 0, 0, -1, -1])]).axes.Left).toBeCloseTo(0.3, 9);
    expect(resolver.resolve([{ kind: "gamepadDisconnect", tick: 0, gamepadIndex: 0 }]).axes.Left).toBe(0);
    resolver.resolve([pull(0.8)]);
    expect(resolver.resolve([{ kind: "gamepad", tick: 0, gamepadIndex: 0, axes: [], buttons: [] }]).axes.Left).toBe(0);
  });

  it("count as held from their rest on for an input boundary", () => {
    const resolver = triggers();
    resolver.resolve([pull(0.3)]);
    expect(resolver.heldControls()).toMatchObject({ padButtons: ["0:6"], padAxes: [] });
    resolver.resolve([pull(0.9, 0.4, [0.5, 0, 0, 0])]);
    expect(resolver.heldControls()).toMatchObject({ padButtons: ["0:6", "0:7"], padAxes: [["0:0", 0.5]] });
  });
});

describe("InputResolver event transitions", () => {
  it.each([
    ["shift", "ShiftLeft", "ShiftRight"],
    ["ctrl", "ControlLeft", "ControlRight"],
    ["alt", "AltLeft", "AltRight"],
    ["meta", "MetaLeft", "MetaRight"],
  ])("keeps %s bindings held until both modifier keys are released", (modifier, left, right) => {
    const resolver = new InputResolver({ actions: [{ name: "Modified", bindings: [
      { device: "key", code: "Space", modifiers: { [modifier]: true } },
    ] }], axes: [] });
    expect(resolver.resolve([key(0, left, "down"), key(0, right, "down"), key(0, "Space", "down")]).actions.Modified.held).toBe(true);
    expect(resolver.resolve([key(1, left, "up")]).actions.Modified).toEqual({ held: true, pressed: false, released: false });
    expect(resolver.resolve([key(2, right, "up")]).actions.Modified).toEqual({ held: false, pressed: false, released: true });
  });

  it("resolves only the inputs a follower names, each as a follower of all of them does, whatever shares their keys and modifiers", () => {
    const action = (id: string, name: string, ...bindings: ActionBinding[]) => ({ id, name, bindings });
    const device = new InputResolver({
      actions: [
        action("activate", "Use", { device: "key", code: "Enter" }, { device: "gamepadButton", code: "0:0" }), action("jump", "Jump", { device: "key", code: "Space" }, { device: "gamepadButton", code: "0:0" }),
        action("other-use", "Use", { device: "key", code: "KeyE" }), action("save", "Save", { device: "key", code: "Enter", modifiers: { ctrl: true } }),
      ],
      axes: [
        { id: "navigate", name: "Menu", kind: "2d", bindings: [{ device: "key", code: "ArrowLeft", digitalValue: -1 }, { device: "gamepadAxis", code: "0:0", component: "x" }, { device: "gamepadAxis", code: "0:1", component: "y" }] },
        { id: "walk", name: "Walk", kind: "2d", bindings: [{ device: "key", code: "ArrowLeft", digitalValue: -1 }, { device: "mouseAxis", code: "x", component: "x" }] },
        { id: "zoom", name: "Zoom", kind: "1d", bindings: [{ device: "key", code: "KeyQ" }] },
      ],
    });
    const all = InputResolver.follower(device), named = InputResolver.follower(device, ["navigate", "activate"]);
    const codes = ["Enter", "Space", "KeyE", "ArrowLeft", "KeyQ", "ControlLeft"], seen = new Set<string>();
    let at = 7;
    const next = (below: number) => { at = (at * 16807) % 2147483647; return at % below; };
    for (let tick = 0; tick < 400; tick += 1) {
      const events: RawInputEvent[] = Array.from({ length: next(4) }, () => next(4) ? key(tick, codes[next(codes.length)]!, next(2) ? "down" : "up")
        : { kind: "gamepad", tick, gamepadIndex: 0, buttons: [next(2)], axes: [next(3) - 1, next(3) - 1] });
      const whole = all.resolve(events, 0.1), part = named.resolve(events, 0.1);
      expect(part.inputs, `tick ${tick}`).toEqual({ activate: whole.inputs.activate, navigate: whole.inputs.navigate });
      expect(part.pressedKeys).toEqual(whole.pressedKeys);
      for (const state of Object.values(part.inputs)) seen.add(`${state.valueType} ${state.held} ${state.started} ${state.released}`);
    }
    expect(seen.size).toBeGreaterThan(8);
    expect(Object.keys(named.resolve([]).actions)).toEqual(["Use"]);
    expect(Object.keys(named.resolve([]).axes)).toEqual(["Menu"]);
  });

  it("preserves a released axis tap direction for navigation without keeping it active next tick", () => {
    const resolver = new InputResolver({ actions: [], axes: [{ id: "nav", name: "Menu", kind: "2d", bindings: [{ device: "key", code: "ArrowLeft", digitalValue: -1 }] }] });
    const state = resolver.resolve([key(0, "ArrowLeft", "down"), key(0, "ArrowLeft", "up")]).inputs.nav;
    expect(state).toMatchObject({ value: { x: 0, y: 0 }, activeValue: { x: -1, y: 0 }, held: false, started: true, released: true });
    expect(resolver.resolve([]).inputs.nav.activeValue).toBeUndefined();
  });
  it("reports every physical press once, including taps and gamepad threshold crossings", () => {
    const resolver = new InputResolver({ actions: [], axes: [] });
    const pad = (buttons: number[], axes: number[]): RawInputEvent => ({ kind: "gamepad", tick: 0, gamepadIndex: 1, buttons, axes });
    expect(resolver.resolve([
      key(0, "KeyW", "down"), key(0, "KeyW", "down"), key(0, "KeyW", "up"),
      key(0, "KeyW", "down"), pad([1], [0.5, -0.6]), pad([1], [0.5, -0.8]),
    ]).pressedKeys).toEqual(["KeyW", "KeyW", "Gamepad2Button0", "Gamepad2Axis1"]);
    expect(resolver.resolve([pad([1], [0, 0.4])]).pressedKeys).toEqual([]);
    expect(resolver.resolve([pad([0], [0, 0.7]), pad([1], [0, 0.7])]).pressedKeys)
      .toEqual(["Gamepad2Axis1", "Gamepad2Button0"]);
    expect(resolver.resolve([]).pressedKeys).toEqual([]);
  });

  it("lets a primary touch activate mouse bindings without a second finger releasing or moving it, and promotes a new finger", () => {
    const resolver = new InputResolver({ actions: [{ name: "Click", bindings: [{ device: "mouseButton", code: "0" }] }], axes: [] });
    const pointer = (pointerId: number, phase: "down" | "move" | "up" | "cancel", x: number): RawInputEvent => ({ kind: "pointer", tick: 0, pointerId, phase, x, y: 20, button: 0 });
    resolver.resolve([pointer(9, "move", 50)]);
    const down = resolver.resolve([pointer(1, "down", 10), pointer(2, "down", 90)]);
    expect(down.actions.Click).toMatchObject({ pressed: true, held: true });
    expect(down.pressedKeys).toEqual(["MouseLeft"]);
    expect(down.cursor).toEqual({ x: 10, y: 20, pressed: true });
    expect(resolver.resolve([pointer(2, "up", 90)]).actions.Click.held).toBe(true);
    resolver.resolve([pointer(2, "down", 90)]);
    const up = resolver.resolve([pointer(1, "up", 15), pointer(2, "move", 100)]);
    expect(up.actions.Click).toMatchObject({ released: true, held: false });
    expect(up.cursor).toEqual({ x: 15, y: 20, pressed: false });
    // Finger 2 stays secondary, but a new finger takes over while it is still down.
    const next = resolver.resolve([pointer(3, "down", 30)]);
    expect(next.pressedKeys).toEqual(["MouseLeft"]);
    expect(next.actions.Click).toMatchObject({ pressed: true, held: true });
    expect(next.cursor).toEqual({ x: 30, y: 20, pressed: true });
    expect(resolver.resolve([pointer(2, "up", 100)]).actions.Click.held).toBe(true);
    expect(resolver.resolve([pointer(3, "cancel", 30)]).actions.Click.released).toBe(true);
  });

  it("combines assets that share a display name in name lookups", () => {
    const resolver = new InputResolver({
      actions: [
        { id: "jump-a", name: "Jump", bindings: [{ device: "key", code: "KeyA" }] },
        { id: "jump-b", name: "Jump", bindings: [{ device: "key", code: "KeyB" }] },
      ],
      axes: [
        { id: "throttle-a", name: "Throttle", bindings: [{ device: "key", code: "KeyA" }] },
        { id: "throttle-b", name: "Throttle", bindings: [{ device: "key", code: "KeyB" }] },
      ],
    });
    const first = resolver.resolve([key(0, "KeyA", "down")]);
    expect(first.actions.Jump).toEqual({ held: true, pressed: true, released: false });
    expect(first.axes.Throttle).toBe(1);
    expect(first.inputs["jump-b"]?.held).toBe(false);
    expect(resolver.resolve([key(1, "KeyB", "down"), key(1, "KeyA", "up")]).actions.Jump)
      .toEqual({ held: true, pressed: false, released: false });
    expect(resolver.resolve([key(2, "KeyB", "up")]).actions.Jump)
      .toEqual({ held: false, pressed: false, released: true });
  });

  it("releases gamepad controls a later sample omits", () => {
    const resolver = new InputResolver({ actions: [{ name: "Menu", bindings: [{ device: "gamepadButton", code: "0:9" }] }],
      axes: [{ name: "Look", bindings: [{ device: "gamepadAxis", code: "0:3" }] }] });
    const pad = (buttons: number[], axes: number[] = []): RawInputEvent => ({ kind: "gamepad", tick: 0, gamepadIndex: 0, axes, buttons });
    const full = resolver.resolve([pad([0, 0, 0, 0, 0, 0, 0, 0, 0, 1], [0, 0, 0, 0.75])]);
    expect(full.actions.Menu.held).toBe(true);
    expect(full.axes.Look).toBe(0.75);
    const short = resolver.resolve([pad([0, 0, 0, 0], [0, 0])]);
    expect(short.actions.Menu).toEqual({ held: false, pressed: false, released: true });
    expect(short.axes.Look).toBe(0);
  });

  it("samples an idle tick once, and twice when recognition changed a value or mappings share a key", () => {
    const resolver = new InputResolver({
      actions: [
        { name: "Jump", bindings: [{ device: "key", code: "Space" }] },
        { name: "Hold", bindings: [{ device: "touch", code: "long-press" }] },
      ],
      axes: [{ name: "Turn", kind: "1d", bindings: [{ device: "key", code: "KeyD" }] }],
    });
    const samples = (events: RawInputEvent[]) => {
      vi.mocked(inputMappingKey).mockClear();
      const resolved = resolver.resolve(events, 1 / 60);
      return { resolved, samples: vi.mocked(inputMappingKey).mock.calls.length / 3 };
    };
    resolver.resolve([key(0, "Space", "down"), { kind: "pointer", tick: 0, pointerId: 1, phase: "down", x: 10, y: 10, button: 0, pointerType: "touch" }], 1 / 60);
    resolver.resolve([], 1 / 60);
    const idle = samples([]);
    expect(idle.samples).toBe(1);
    expect(idle.resolved.actions.Jump).toEqual({ held: true, pressed: false, released: false });
    // The 30th tick of the press recognizes Long Press: its first sample still sees it up, so the press edges.
    for (let tick = 3; tick < 29; tick++) expect(samples([]).samples).toBe(1);
    const recognized = samples([]);
    expect(recognized.samples).toBe(2);
    expect(recognized.resolved.actions.Hold).toEqual({ held: true, pressed: true, released: false });
    expect(samples([]).resolved.actions.Hold).toEqual({ held: true, pressed: false, released: false });

    const shared = new InputResolver({ actions: [
      { name: "Fire", bindings: [{ device: "key", code: "KeyF" }] },
      { name: "Fire", bindings: [{ device: "key", code: "KeyG" }] },
    ], axes: [] });
    shared.resolve([]);
    vi.mocked(inputMappingKey).mockClear();
    shared.resolve([]);
    expect(vi.mocked(inputMappingKey)).toHaveBeenCalledTimes(4);
  });

  it("releases a whole mouse contact when pointerup names a button whose chord edge was missed", () => {
    const resolver = new InputResolver({ actions: [{ name: "Fire", bindings: [{ device: "mouseButton", code: "0" }] }], axes: [] });
    const mouse = (phase: "down" | "up", button: number): RawInputEvent => ({ kind: "pointer", tick: 0, pointerId: 1, phase, x: 5, y: 6, button });
    expect(resolver.resolve([mouse("down", 0)]).actions.Fire.held).toBe(true);
    const up = resolver.resolve([mouse("up", 2)]);
    expect(up.actions.Fire).toMatchObject({ held: false, released: true });
    expect(up.cursor.pressed).toBe(false);
  });
  it("keeps a complete key tap received between two simulation ticks", () => {
    const resolver = new InputResolver(createDefaultInputMappings());
    const tapped = resolver.resolve([
      key(0, "Enter", "down"),
      key(0, "Enter", "up"),
    ]);
    expect(tapped.actions.Confirm).toEqual({
      held: false,
      pressed: true,
      released: true,
    });
    expect(resolver.resolve([]).actions.Confirm).toEqual({
      held: false,
      pressed: false,
      released: false,
    });
  });
  it.each<[string, ActionBinding, RawInputEvent[]]>([
    ["mouse", { device: "mouseButton", code: "0" }, [
      { kind: "pointer", tick: 0, pointerId: 1, phase: "down", x: 1, y: 1, button: 0 },
      { kind: "pointer", tick: 0, pointerId: 1, phase: "move", x: 2, y: 2, button: 0 },
      { kind: "pointer", tick: 0, pointerId: 1, phase: "up", x: 2, y: 2, button: 0 },
    ]],
    ["gamepad button", { device: "gamepadButton", code: "0:0" }, [
      { kind: "gamepad", tick: 0, gamepadIndex: 0, axes: [], buttons: [1] },
      { kind: "gamepad", tick: 0, gamepadIndex: 0, axes: [], buttons: [1] },
      { kind: "gamepad", tick: 0, gamepadIndex: 0, axes: [], buttons: [0] },
    ]],
    ["gamepad stick", { device: "gamepadAxis", code: "0:0" }, [
      { kind: "gamepad", tick: 0, gamepadIndex: 0, axes: [1], buttons: [] },
      { kind: "gamepad", tick: 0, gamepadIndex: 0, axes: [1], buttons: [] },
      { kind: "gamepad", tick: 0, gamepadIndex: 0, axes: [0], buttons: [] },
    ]],
    ["touch control", { device: "touch", code: "fire" }, [
      { kind: "touchAxis", tick: 0, controlId: "fire", value: 1 },
      { kind: "touchAxis", tick: 0, controlId: "fire", value: 1 },
      { kind: "touchAxis", tick: 0, controlId: "fire", value: 0 },
    ]],
    ["gamepad disconnect", { device: "gamepadButton", code: "0:0" }, [
      { kind: "gamepad", tick: 0, gamepadIndex: 0, axes: [], buttons: [1] },
      { kind: "gamepadDisconnect", tick: 0, gamepadIndex: 0 },
      { kind: "gamepadDisconnect", tick: 0, gamepadIndex: 0 },
    ]],
  ])("keeps a complete %s tap received between two simulation ticks", (_device, binding, events) => {
    const resolver = new InputResolver({ actions: [{ name: "Fire", bindings: [binding] }], axes: [] });
    expect(resolver.resolve(events).actions.Fire).toEqual({ held: false, pressed: true, released: true });
    expect(resolver.resolve([]).actions.Fire).toEqual({ held: false, pressed: false, released: false });
  });
  it("does not release an action while another binding is held or retrigger on key repeat", () => {
    const resolver = new InputResolver({
      actions: [
        {
          name: "Jump",
          bindings: [
            { device: "key", code: "KeyH" },
            { device: "key", code: "KeyG" },
          ],
        },
      ],
      axes: [],
    });
    resolver.resolve([key(0, "KeyH", "down")]);
    const overlap = resolver.resolve([
      key(1, "KeyH", "down"),
      key(1, "KeyG", "down"),
      key(1, "KeyH", "up"),
    ]);
    expect(overlap.actions.Jump).toEqual({
      held: true,
      pressed: false,
      released: false,
    });
    const retrigger = resolver.resolve([
      key(2, "KeyG", "up"),
      key(2, "KeyG", "down"),
    ]);
    expect(retrigger.actions.Jump).toEqual({
      held: true,
      pressed: true,
      released: true,
    });
  });
});

describe("normalizeInputMappings", () => {
  it("H13: keeps explicit empty and missing action and axis lists empty", () => {
    expect(normalizeInputMappings({})).toEqual({ actions: [], axes: [] });
    const resolver = new InputResolver(
      normalizeInputMappings({ actions: [], axes: [] }),
    );
    const resolved = resolver.resolve([
      key(0, "Space", "down"),
      key(0, "KeyW", "down"),
    ]);
    expect(resolved.actions).toEqual({});
    expect(resolved.axes2D).toEqual({});
  });

  it("drops malformed bindings and keeps valid ones", () => {
    const mappings = normalizeInputMappings({
      actions: [
        {
          name: "Jump",
          bindings: [
            { device: "key", code: "Space" },
            { device: "nope", code: "X" },
            { device: "key" },
          ],
        },
      ],
      axes: [],
    });
    expect(mappings.actions).toEqual([
      { name: "Jump", bindings: [{ device: "key", code: "Space" }] },
    ]);
  });

  it("drops empty-code drafts", () => {
    const mappings = normalizeInputMappings({
      actions: [
        {
          name: "Jump",
          bindings: [
            { device: "key", code: "Space" },
            { device: "key", code: "" },
          ],
        },
      ],
      axes: [
        {
          name: "Look",
          kind: "1d",
          bindings: [{ device: "gamepadAxis", code: "" }],
        },
      ],
    });
    expect(mappings.actions).toEqual([
      { name: "Jump", bindings: [{ device: "key", code: "Space" }] },
    ]);
    expect(mappings.axes).toEqual([{ name: "Look", kind: "1d", bindings: [] }]);
  });
});

describe("InputResolver", () => {
  const mappings: InputMappings = createDefaultInputMappings();

  it("reports pressed, held and released for a key-bound action", () => {
    const resolver = new InputResolver(mappings);

    const down = resolver.resolve([key(1, "Space", "down")]);
    expect(down.actions.Jump).toEqual({
      pressed: true,
      held: true,
      released: false,
    });

    const held = resolver.resolve([]);
    expect(held.actions.Jump).toEqual({
      pressed: false,
      held: true,
      released: false,
    });

    const up = resolver.resolve([key(3, "Space", "up")]);
    expect(up.actions.Jump).toEqual({
      pressed: false,
      held: false,
      released: true,
    });
  });

  it("folds WASD and a gamepad stick into the Move 2D axis", () => {
    const resolver = new InputResolver(mappings);

    const keyboard = resolver.resolve([
      key(1, "KeyW", "down"),
      key(1, "KeyD", "down"),
    ]);
    expect(keyboard.axes2D.Move).toEqual({ x: expect.closeTo(Math.SQRT1_2, 9), y: expect.closeTo(Math.SQRT1_2, 9) });

    resolver.resolve([key(1, "KeyW", "up"), key(1, "KeyD", "up")]);
    const stick = resolver.resolve([
      {
        kind: "gamepad",
        tick: 1,
        gamepadIndex: 0,
        axes: [0.8, -0.6, 0, 0],
        buttons: [],
      },
    ]);
    expect(stick.axes2D.Move!.x).toBeGreaterThan(0.5);
    expect(stick.axes2D.Move!.y).toBeGreaterThan(0.4);
    expect(stick.gamepadConnections).toEqual([
      { gamepadIndex: 0, connected: true },
    ]);
    const next = resolver.resolve([
      {
        kind: "gamepad",
        tick: 2,
        gamepadIndex: 0,
        axes: [0.8, -0.6, 0, 0],
        buttons: [],
      },
    ]);
    expect(next.gamepadConnections).toEqual([]);
    expect(next.axes2D.Move!.x).toBeGreaterThan(0.5);
  });

  it("releases an action and an axis whose control was let go for the game, and marks only that release as cancelled", () => {
    const resolver = new InputResolver({
      actions: [{ id: "jump", name: "Jump", bindings: [{ device: "key", code: "Space" }, { device: "gamepadButton", code: "0:0" }] }],
      axes: [{ id: "move", name: "Move", bindings: [{ device: "key", code: "KeyD" }] }],
    });
    const key = (code: string, phase: "down" | "up" | "cancel") => ({ kind: "key" as const, tick: 0, code, phase });
    resolver.resolve([key("Space", "down"), key("KeyD", "down")]);
    const lost = resolver.resolve([key("Space", "cancel"), key("KeyD", "cancel")]).inputs;
    expect(lost.jump).toMatchObject({ held: false, released: true, cancelled: true });
    expect(lost.move).toMatchObject({ value: 0, held: false, released: true, cancelled: true });
    expect(resolver.resolve([]).inputs.jump).toMatchObject({ released: false });
    // The player lets go in the same tick another device goes: that release is the player's.
    resolver.resolve([key("Space", "down"), { kind: "gamepad", tick: 0, gamepadIndex: 0, axes: [], buttons: [0] }]);
    const own = resolver.resolve([{ kind: "gamepadDisconnect", tick: 0, gamepadIndex: 0 }, key("Space", "up")]).inputs.jump!;
    expect(own.released).toBe(true);
    expect(own.cancelled).toBeUndefined();
  });

  it("reports a disconnected pad once and drops only its held buttons and stick", () => {
    const resolver = new InputResolver({
      actions: [
        { name: "Jump", bindings: [{ device: "gamepadButton", code: "0:0" }] },
        { name: "Fire", bindings: [{ device: "gamepadButton", code: "1:0" }] },
      ],
      axes: [
        {
          name: "Move",
          kind: "2d",
          bindings: [{ device: "gamepadAxis", code: "0:0", component: "x" }],
        },
      ],
    });
    const pad = (tick: number, gamepadIndex: number): RawInputEvent => ({
      kind: "gamepad",
      tick,
      gamepadIndex,
      axes: [0.8],
      buttons: [1],
    });
    const disconnect = (tick: number): RawInputEvent => ({
      kind: "gamepadDisconnect",
      tick,
      gamepadIndex: 0,
    });
    resolver.resolve([pad(1, 0), pad(1, 1)]);

    const lost = resolver.resolve([disconnect(2)]);
    expect(lost.gamepadConnections).toEqual([
      { gamepadIndex: 0, connected: false },
    ]);
    expect(lost.actions.Jump).toEqual({
      pressed: false,
      released: true,
      held: false,
    });
    expect(lost.actions.Fire?.held).toBe(true);
    expect(lost.axes2D.Move).toEqual({ x: 0, y: 0 });
    expect(resolver.resolve([disconnect(3)]).gamepadConnections).toEqual([]);

    const back = resolver.resolve([pad(4, 0)]);
    expect(back.gamepadConnections).toEqual([
      { gamepadIndex: 0, connected: true },
    ]);
    expect(back.actions.Jump?.pressed).toBe(true);
  });

  it("applies dead zone, scale and inversion on a 1D axis", () => {
    const resolver = new InputResolver({
      actions: [],
      axes: [
        {
          name: "Look",
          kind: "1d",
          bindings: [
            {
              device: "gamepadAxis",
              code: "0:0",
              deadZone: 0.2,
              scale: 2,
              invert: true,
            },
          ],
        },
      ],
    });

    const insideDeadZone = resolver.resolve([
      {
        kind: "gamepad",
        tick: 1,
        gamepadIndex: 0,
        axes: [0.1],
        buttons: [],
      },
    ]);
    expect(insideDeadZone.axes.Look).toBe(0);

    const outside = resolver.resolve([
      {
        kind: "gamepad",
        tick: 2,
        gamepadIndex: 0,
        axes: [0.6],
        buttons: [],
      },
    ]);
    // (0.6 - 0.2) / 0.8 = 0.5, then * scale 2 = 1, then invert = -1, clamped.
    expect(outside.axes.Look).toBeCloseTo(-1, 10);
  });

  it("reads a touch control as an axis contribution", () => {
    const resolver = new InputResolver({
      actions: [],
      axes: [
        {
          name: "Move",
          kind: "2d",
          bindings: [
            {
              device: "touch",
              code: "joystick-x",
              component: "x",
            },
          ],
        },
      ],
    });
    const resolved = resolver.resolve([
      { kind: "touchAxis", tick: 1, controlId: "joystick-x", value: 0.75 },
    ]);
    expect(resolved.axes2D.Move!.x).toBeCloseTo(0.75, 5);
    expect(resolved.axes2D.Move!.y).toBe(0);
  });

  it("does not treat an empty mouseButton code as left click", () => {
    const resolver = new InputResolver({
      actions: [
        { name: "Fire", bindings: [{ device: "mouseButton", code: "" }] },
      ],
      axes: [],
    });
    const tick = resolver.resolve([
      {
        kind: "pointer",
        tick: 1,
        pointerId: 1,
        phase: "down",
        x: 0,
        y: 0,
        button: 0,
      },
    ]);
    expect(tick.actions.Fire).toEqual({
      pressed: false,
      held: false,
      released: false,
    });
  });

  it("keeps primary pointer XY and pressed; extra fingers do not steal the cursor", () => {
    const resolver = new InputResolver(mappings);
    const down = resolver.resolve([
      {
        kind: "pointer",
        tick: 1,
        pointerId: 7,
        phase: "down",
        x: 120,
        y: 40,
        button: 0,
      },
    ]);
    expect(down.cursor).toEqual({ x: 120, y: 40, pressed: true });

    const extra = resolver.resolve([
      {
        kind: "pointer",
        tick: 2,
        pointerId: 8,
        phase: "down",
        x: 0,
        y: 0,
        button: 0,
      },
      {
        kind: "pointer",
        tick: 2,
        pointerId: 7,
        phase: "move",
        x: 130,
        y: 50,
        button: 0,
      },
    ]);
    expect(extra.cursor).toEqual({ x: 130, y: 50, pressed: true });

    const up = resolver.resolve([
      {
        kind: "pointer",
        tick: 3,
        pointerId: 7,
        phase: "up",
        x: 131,
        y: 51,
        button: 0,
      },
    ]);
    expect(up.cursor).toEqual({ x: 131, y: 51, pressed: false });

    const idle = resolver.resolve([]);
    expect(idle.cursor).toEqual({ x: 131, y: 51, pressed: false });
  });
});

describe("InputResolver input rules", () => {
  const pad = (tick: number, axes: number[]): RawInputEvent => ({ kind: "gamepad", tick, gamepadIndex: 0, buttons: [], axes });
  /** Walk on W alone and Sprint on W with `modifier`: two bindings on one key. */
  const walkAndSprint = (modifier: string): InputMappings => ({
    actions: [
      { id: "walk", name: "Walk", bindings: [{ device: "key", code: "KeyW" }] },
      { id: "sprint", name: "Sprint", bindings: [{ device: "key", code: "KeyW", modifiers: { [modifier]: true } }] },
    ],
    axes: [],
  });

  it.each([
    ["shift", "ShiftLeft"], ["shift", "ShiftRight"],
    ["ctrl", "ControlLeft"], ["ctrl", "ControlRight"],
    ["alt", "AltLeft"], ["alt", "AltRight"],
    ["meta", "MetaLeft"], ["meta", "MetaRight"],
  ])("a binding with no modifier yields to one on its key that requires %s while %s is held", (modifier, code) => {
    const resolver = new InputResolver(walkAndSprint(modifier));
    const states = (resolved: ReturnType<InputResolver["resolve"]>) => [resolved.actions.Walk, resolved.actions.Sprint];
    const off = { held: false, pressed: false, released: false };
    // W alone walks; the modifier switches to Sprint in one tick; releasing it walks again.
    expect(states(resolver.resolve([key(0, "KeyW", "down")]))).toEqual([{ held: true, pressed: true, released: false }, off]);
    expect(states(resolver.resolve([key(1, code, "down")])))
      .toEqual([{ held: false, pressed: false, released: true }, { held: true, pressed: true, released: false }]);
    expect(states(resolver.resolve([]))).toEqual([off, { held: true, pressed: false, released: false }]);
    expect(states(resolver.resolve([key(3, code, "up")])))
      .toEqual([{ held: true, pressed: true, released: false }, { held: false, pressed: false, released: true }]);
    // The modifier pressed first: only Sprint starts, and Walk never runs.
    expect(states(resolver.resolve([key(4, "KeyW", "up")]))).toEqual([{ held: false, pressed: false, released: true }, off]);
    expect(states(resolver.resolve([key(5, code, "down"), key(5, "KeyW", "down")])))
      .toEqual([off, { held: true, pressed: true, released: false }]);
    // The key itself is still down, whatever the bindings say.
    expect(resolver.isKeyDown("KeyW")).toBe(true);
  });

  it("keeps a binding with no modifier firing while a modifier no other binding on its key uses is held", () => {
    const resolver = new InputResolver({
      actions: [...walkAndSprint("shift").actions, { id: "jump", name: "Jump", bindings: [{ device: "key", code: "Space" }] }],
      axes: [],
    });
    const resolved = resolver.resolve([key(0, "ControlLeft", "down"), key(0, "KeyW", "down"), key(0, "ShiftLeft", "down"), key(0, "Space", "down")]);
    // Shift is used on W, so Walk yields to Sprint; nothing on Space uses Shift or Control.
    expect([resolved.actions.Walk!.held, resolved.actions.Sprint!.held, resolved.actions.Jump!.held]).toEqual([false, true, true]);
    // With only Control held, nothing else on W uses it, so Walk runs.
    expect(resolver.resolve([key(1, "ShiftLeft", "up")]).actions.Walk).toEqual({ held: true, pressed: true, released: false });
  });

  it("applies across actions and axes, and a binding that requires fewer of the held modifiers yields too", () => {
    const resolver = new InputResolver({
      actions: [
        { id: "dash", name: "Dash", bindings: [{ device: "key", code: "KeyW", modifiers: { shift: true } }] },
        { id: "roll", name: "Roll", bindings: [{ device: "key", code: "KeyW", modifiers: { shift: true, ctrl: true } }] },
      ],
      axes: [{ id: "throttle", name: "Throttle", kind: "1d", bindings: [{ device: "key", code: "KeyW", digitalValue: 1 }] }],
    });
    const read = (resolved: ReturnType<InputResolver["resolve"]>) =>
      [resolved.axes.Throttle, resolved.actions.Dash!.held, resolved.actions.Roll!.held];
    expect(read(resolver.resolve([key(0, "KeyW", "down")]))).toEqual([1, false, false]);
    expect(read(resolver.resolve([key(1, "ShiftLeft", "down")]))).toEqual([0, true, false]);
    expect(read(resolver.resolve([key(2, "ControlRight", "down")]))).toEqual([0, false, true]);
    // Control alone is still a modifier Roll uses on W, so Throttle waits until it is released too.
    expect(read(resolver.resolve([key(3, "ShiftLeft", "up")]))).toEqual([0, false, false]);
    expect(read(resolver.resolve([key(4, "ControlRight", "up")]))).toEqual([1, false, false]);
  });

  it("follows bindings added and removed while the game runs", () => {
    const resolver = new InputResolver({
      actions: [
        { id: "walk", name: "Walk", bindings: [{ device: "key", code: "KeyW" }] },
        { id: "sprint", name: "Sprint", bindings: [] },
      ],
      axes: [],
    });
    expect(resolver.resolve([key(0, "ShiftLeft", "down"), key(0, "KeyW", "down")]).actions.Walk!.held).toBe(true);
    expect(resolver.bindings.addInputActionBinding({ Name: "Sprint", Asset: "sprint" }, "KeyW", { Shift: true })).toBe(true);
    const added = resolver.resolve([]);
    expect([added.actions.Walk, added.actions.Sprint]).toEqual([
      { held: false, pressed: false, released: true }, { held: true, pressed: true, released: false },
    ]);
    expect(resolver.bindings.removeInputActionBinding({ Name: "Sprint", Asset: "sprint" }, "KeyW")).toBe(true);
    expect(resolver.resolve([]).actions.Walk).toEqual({ held: true, pressed: true, released: false });
  });

  it("clamps a 2D axis to length 1, adding keys and sticks before clamping", () => {
    const resolver = new InputResolver(createDefaultInputMappings());
    const move = (events: RawInputEvent[]) => {
      const resolved = resolver.resolve(events);
      return [resolved.inputs.Move!.value, resolved.axes2D.Move] as Array<{ x: number; y: number }>;
    };
    expect(move([key(0, "KeyW", "down")])[0]).toEqual({ x: 0, y: 1 });
    // W+D: as fast as W alone, not √2 times faster.
    for (const value of move([key(1, "KeyD", "down")])) {
      expect(value.x).toBeCloseTo(0.7071067812, 9);
      expect(value.y).toBeCloseTo(0.7071067812, 9);
    }
    // D (1, 0) plus the left stick half up (0, 0.5): (1, 0.5) has length 1.118, so it becomes (2, 1) / √5.
    const [mixed] = move([key(2, "KeyW", "up"), pad(2, [0, -0.575])]);
    expect(mixed!.x).toBeCloseTo(0.894427191, 6);
    expect(mixed!.y).toBeCloseTo(0.4472135955, 6);
  });

  it("applies a stick's dead zone to its length on a 2D axis and rescales from its edge to full tilt", () => {
    const resolver = new InputResolver(createDefaultInputMappings());
    const move = (axes: number[]) => resolver.resolve([pad(0, axes)]).axes2D.Move!;
    // Default Move: Left Stick, Dead Zone 0.15, Y inverted.
    expect(move([0.1, -0.1])).toEqual({ x: 0, y: 0 });
    // Length 0.198 is past the dead zone, though each axis alone is inside it.
    const small = move([0.14, -0.14]);
    expect(small.x).toBeCloseTo(0.0399, 4);
    expect(small.y).toBeCloseTo(0.0399, 4);
    // Mostly right with a little up keeps its direction instead of snapping to the X axis.
    const angled = move([0.6, -0.1]);
    expect(angled.x).toBeCloseTo(0.5318, 4);
    expect(angled.y).toBeCloseTo(0.0886, 4);
    expect(move([0.575, 0])).toEqual({ x: expect.closeTo(0.5, 9), y: 0 });
    expect(move([0.8, -0.6])).toEqual({ x: expect.closeTo(0.8, 9), y: expect.closeTo(0.6, 9) });
    // A pad that reports square corners still reads length 1.
    const corner = move([1, -1]);
    expect(Math.hypot(corner.x, corner.y)).toBeCloseTo(1, 9);
  });

  it("keeps the dead zone per axis on a 1D axis and for a stick axis bound without its partner", () => {
    const resolver = new InputResolver({
      actions: [],
      axes: [
        { name: "Look", kind: "1d", bindings: [{ device: "gamepadAxis", code: "0:2", deadZone: 0.15 }] },
        { name: "Strafe", kind: "2d", bindings: [{ device: "gamepadAxis", code: "0:0", component: "x", deadZone: 0.15 }] },
      ],
    });
    const resolved = resolver.resolve([pad(0, [0.1, 0.9, 0.1, 0.9])]);
    expect(resolved.axes.Look).toBe(0);
    expect(resolved.axes2D.Strafe).toEqual({ x: 0, y: 0 });
  });
});

describe("InputResolver touches", () => {
  type PointerEvent = Extract<RawInputEvent, { kind: "pointer" }>;
  const finger = (
    pointerId: number,
    phase: PointerEvent["phase"],
    x: number,
    y: number,
    extra: Partial<PointerEvent> = {},
  ): RawInputEvent => ({ kind: "pointer", tick: 0, pointerId, phase, x, y, button: phase === "move" ? -1 : 0, pointerType: "touch", ...extra });
  const summary = (touches: readonly { Finger: number; Phase: string }[]) => touches.map((touch) => `${touch.Finger}:${touch.Phase}`);

  it("gives each contact the lowest free finger, keeps it while held and frees it the tick after the lift", () => {
    const resolver = new InputResolver({ actions: [], axes: [] });
    const both = resolver.resolve([finger(11, "down", 10, 10), finger(12, "down", 50, 50)]);
    expect(summary(both.touches)).toEqual(["0:Began", "1:Began"]);
    expect(summary(both.touchEvents)).toEqual(["0:Began", "1:Began"]);

    // The lifted finger is still listed this tick, so a new contact cannot take its slot yet.
    const lift = resolver.resolve([finger(11, "up", 12, 10), finger(13, "down", 90, 90)]);
    expect(summary(lift.touches)).toEqual(["0:Ended", "1:Stationary", "2:Began"]);
    expect(lift.touches[0]).toMatchObject({ Position: { x: 12, y: 10 }, Delta: { x: 2, y: 0 }, StartPosition: { x: 10, y: 10 } });

    const next = resolver.resolve([finger(14, "down", 5, 5)]);
    expect(summary(next.touches)).toEqual(["0:Began", "1:Stationary", "2:Stationary"]);
    expect(next.touches[0]).toMatchObject({ Position: { x: 5, y: 5 }, Type: "Finger" });
  });

  it("reports one Moved record per contact per tick with the movement since the tick began", () => {
    const resolver = new InputResolver({ actions: [], axes: [] });
    resolver.resolve([finger(1, "down", 0, 0)]);
    const moved = resolver.resolve([finger(1, "move", 5, 0), finger(1, "move", 8, 4)]);
    expect(moved.touchEvents).toEqual([expect.objectContaining({ Finger: 0, Phase: "Moved", Position: { x: 8, y: 4 }, Delta: { x: 8, y: 4 } })]);
    expect(moved.touches).toEqual([expect.objectContaining({ Phase: "Moved", Delta: { x: 8, y: 4 } })]);

    const still = resolver.resolve([]);
    expect(still.touchEvents).toEqual([]);
    expect(still.touches).toEqual([expect.objectContaining({ Phase: "Stationary", Position: { x: 8, y: 4 }, Delta: { x: 0, y: 0 } })]);

    // A contact that begins and moves in one tick stays Began, with its movement since the press.
    const fresh = resolver.resolve([finger(2, "down", 100, 100), finger(2, "move", 103, 100)]);
    expect(summary(fresh.touchEvents)).toEqual(["1:Began", "1:Moved"]);
    expect(fresh.touches[1]).toMatchObject({ Phase: "Began", Delta: { x: 3, y: 0 } });
  });

  it("lists a tap inside one tick once, as Ended, after its Began record", () => {
    const resolver = new InputResolver({ actions: [], axes: [] });
    const tap = resolver.resolve([finger(1, "down", 20, 30), finger(1, "up", 20, 30)]);
    expect(summary(tap.touchEvents)).toEqual(["0:Began", "0:Ended"]);
    expect(summary(tap.touches)).toEqual(["0:Ended"]);
    expect(resolver.resolve([]).touches).toEqual([]);
  });

  it("ends a cancelled contact as Cancelled at its last reported position", () => {
    const resolver = new InputResolver({ actions: [], axes: [] });
    resolver.resolve([finger(1, "down", 20, 30), finger(1, "move", 25, 30)]);
    const cancelled = resolver.resolve([finger(1, "cancel", 0, 0)]);
    expect(cancelled.touchEvents).toEqual([expect.objectContaining({ Phase: "Cancelled", Position: { x: 25, y: 30 }, Delta: { x: 0, y: 0 } })]);
  });

  it("counts a pen tip and the left mouse button as contacts, not other mouse buttons, and keeps pressure from the last sample", () => {
    const resolver = new InputResolver({ actions: [], axes: [] });
    const pen = resolver.resolve([finger(5, "down", 1, 1, { pointerType: "pen", pressure: 0.3 })]);
    expect(pen.touches).toEqual([expect.objectContaining({ Type: "Pen", Pressure: 0.3 })]);
    resolver.resolve([finger(5, "move", 2, 1, { pointerType: "pen", pressure: 0.6 })]);
    const lifted = resolver.resolve([finger(5, "up", 2, 1, { pointerType: "pen", pressure: 0 })]);
    expect(lifted.touchEvents).toEqual([expect.objectContaining({ Phase: "Ended", Pressure: 0.6 })]);

    const right = resolver.resolve([{ kind: "pointer", tick: 0, pointerId: 1, phase: "down", x: 4, y: 4, button: 2 }]);
    expect(right.touches).toEqual([]);
    // Pressing left during the right-button chord makes the mouse a contact; a mouse without a type is still a mouse.
    const left = resolver.resolve([{ kind: "pointer", tick: 0, pointerId: 1, phase: "down", x: 4, y: 4, button: 0 }]);
    expect(left.touches).toEqual([expect.objectContaining({ Finger: 0, Type: "Mouse", Pressure: 0.5 })]);
    expect(summary(resolver.resolve([{ kind: "pointer", tick: 0, pointerId: 1, phase: "up", x: 4, y: 4, button: 0 }]).touches)).toEqual(["0:Ended"]);
  });

  it("drops every contact on reset", () => {
    const resolver = new InputResolver({ actions: [], axes: [] });
    resolver.resolve([finger(1, "down", 0, 0), finger(2, "down", 9, 9)]);
    expect(resolver.reset().touches).toEqual([]);
    expect(summary(resolver.resolve([finger(3, "down", 1, 1)]).touches)).toEqual(["0:Began"]);
  });
});

describe("InputResolver mouse movement", () => {
  const move = (dx: number, dy = 0): RawInputEvent => ({ kind: "mouseMove", tick: 0, dx, dy });
  const looking = (bindings: InputMappings["axes"][number]["bindings"], kind: "1d" | "2d" = "2d") =>
    new InputResolver({ actions: [], axes: [{ id: "look", name: "Look", kind, bindings }] });

  it("reads each tick's whole movement, however many events carried it and however long the tick was, and zero after", () => {
    const resolver = looking([{ device: "mouseAxis", code: "x", component: "x" }, { device: "mouseAxis", code: "y", component: "y" }]);
    const value = (events: RawInputEvent[], seconds: number) => resolver.resolve(events, seconds).inputs.look!.value;
    expect(value([move(10, 4), move(-3), move(20, -1)], 1 / 60)).toEqual({ x: 27, y: 3 });
    expect(value([], 1 / 60)).toEqual({ x: 0, y: 0 });
    // A hitch: the same travel turns a view as far as in short ticks.
    expect(value([move(300, 80), move(100)], 0.5)).toEqual({ x: 400, y: 80 });
    // Other events in the tick neither repeat nor split it.
    expect(value([key(0, "KeyA", "down"), move(5), key(0, "KeyA", "up"), move(6)], 0)).toEqual({ x: 11, y: 0 });
    expect(value([key(0, "KeyA", "down")], 1 / 60)).toEqual({ x: 0, y: 0 });
  });

  it("starts with the first moving tick, holds while it moves and releases on the first still one", () => {
    const resolver = looking([{ device: "mouseAxis", code: "x" }], "1d");
    const edges = (events: RawInputEvent[]) => {
      const { started, held, released } = resolver.resolve(events, 1 / 60).inputs.look!;
      return { started, held, released };
    };
    expect(edges([move(1)])).toEqual({ started: true, held: true, released: false });
    expect(edges([key(0, "KeyA", "down"), move(-2)])).toEqual({ started: false, held: true, released: false });
    expect(edges([])).toEqual({ started: false, held: false, released: true });
    expect(edges([])).toEqual({ started: false, held: false, released: false });
  });

  it("applies Scale, Sensitivity and Invert, ignores a Dead Zone, and is not clamped with the axis's other controls", () => {
    const resolver = looking([
      { device: "mouseAxis", code: "x", component: "x", scale: 0.5, sensitivity: 4, deadZone: 0.9 },
      { device: "mouseAxis", code: "y", component: "y", invert: true },
      { device: "key", code: "KeyD", component: "x" },
      { device: "key", code: "KeyW", component: "y" },
    ]);
    expect(resolver.resolve([move(0.25, 30)]).axes2D.Look).toEqual({ x: 0.5, y: -30 });
    const both = resolver.resolve([key(0, "KeyD", "down"), key(0, "KeyW", "down"), move(100)]);
    // The keys' diagonal is one long, as without the mouse, and the movement comes on top whole.
    expect(both.axes2D.Look!.x).toBeCloseTo(100 * 2 + Math.SQRT1_2);
    expect(both.axes2D.Look!.y).toBeCloseTo(Math.SQRT1_2);
    expect(both.inputs.look!.value).toEqual(both.axes2D.Look);
    // The same with a stick, whose full push stays a full push however far the mouse went.
    const stick = looking([
      { device: "gamepadAxis", code: "0:2", component: "x", deadZone: 0.15, scale: 3 }, { device: "gamepadAxis", code: "0:3", component: "y", deadZone: 0.15 },
      { device: "mouseAxis", code: "x", component: "x" }, { device: "mouseAxis", code: "y", component: "y" },
    ]);
    const pushed: RawInputEvent = { kind: "gamepad", tick: 0, gamepadIndex: 0, buttons: [], axes: [0, 0, 1, 0] };
    expect(stick.resolve([pushed, move(40, -7)]).axes2D.Look).toEqual({ x: 41, y: -7 });
    expect(stick.resolve([]).axes2D.Look).toEqual({ x: 1, y: 0 });
    const oneD = looking([{ device: "mouseAxis", code: "x" }, { device: "key", code: "KeyD", digitalValue: 3 }], "1d");
    expect(oneD.resolve([key(0, "KeyD", "down"), move(-40)]).axes.Look).toBe(-39);
  });

  it("is no key: nothing is pressed or held by moving the mouse", () => {
    const resolver = looking([{ device: "mouseAxis", code: "x" }], "1d");
    const moved = resolver.resolve([move(500, 500)]);
    expect(moved.pressedKeys).toEqual([]);
    expect([resolver.isKeyDown("MouseX"), resolver.isKeyDown("MouseY")]).toEqual([false, false]);
  });

  it("reports the lock as the host last sent it, and none after a reset", () => {
    const resolver = looking([]);
    expect(resolver.resolve([{ kind: "mouseLock", tick: 0, locked: true }]).mouseLocked).toBe(true);
    expect(resolver.resolve([]).mouseLocked).toBe(true);
    expect(resolver.reset().mouseLocked).toBe(false);
  });
});
