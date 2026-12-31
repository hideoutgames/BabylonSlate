import { afterEach, describe, expect, it, vi } from "vitest";
import { InputResolver, InputRingBuffer } from "@haptic/input";
import { attachInputCapture } from "./input-capture";
import { attachInputCapture as attachPlayerInputCapture } from "@haptic/input/dom";

class FakeCanvas {
  tabIndex = 0;
  readonly ownerDocument = { activeElement: this as FakeCanvas, visibilityState: "visible", addEventListener() {}, removeEventListener() {} };
  focus(): void {}
  style: { touchAction: string } = { touchAction: "" };
  readonly listeners = new Map<string, Set<EventListener>>();

  addEventListener(type: string, listener: EventListener): void {
    const set = this.listeners.get(type) ?? new Set<EventListener>();
    set.add(listener);
    this.listeners.set(type, set);
  }

  removeEventListener(type: string, listener: EventListener): void {
    this.listeners.get(type)?.delete(listener);
  }

  setPointerCapture(): void {}

  dispatch(type: string, event: Event): void {
    for (const listener of this.listeners.get(type) ?? []) {
      listener.call(this, event);
    }
  }
}

afterEach(() => {
  document.body.replaceChildren();
});

describe("attachInputCapture", () => {
  it("skips pointer and keyboard while free cam is on, but still forwards gamepads", () => {
    const canvas = new FakeCanvas();
    const handle = attachInputCapture(canvas as unknown as HTMLCanvasElement, {
      ring: new InputRingBuffer(32),
      skipPointerAndKeyboard: () => true,
    });
    canvas.dispatch(
      "pointerdown",
      Object.assign(new Event("pointerdown"), {
        pointerId: 1,
        offsetX: 4,
        offsetY: 5,
        button: 0,
        preventDefault() {},
      }),
    );
    window.dispatchEvent(
      Object.assign(new KeyboardEvent("keydown", { code: "KeyW" }), {}),
    );
    expect(handle.ring.drain()).toEqual([]);
    Object.assign(navigator, {
      getGamepads: () => [
        { index: 0, axes: [0.2, 0], buttons: [{ value: 0 }] },
      ],
    });
    handle.pollGamepads();
    const events = handle.ring.drain();
    expect(events.some((event) => event.kind === "gamepad")).toBe(true);
    handle.dispose();
  });
});

describe.each([
  ["Editor Play", attachInputCapture],
  ["Packaged Player", attachPlayerInputCapture],
] as const)("H21/M33 focus ownership: %s", (name, attach) => {
  const handles: Array<{ dispose(): void }> = [];
  afterEach(() => { for (const handle of handles.splice(0)) handle.dispose(); });

  function fixture() {
    const canvas = document.createElement("canvas");
    canvas.setPointerCapture = () => {};
    const input = document.createElement("textarea");
    const button = document.createElement("button");
    document.body.append(canvas, input, button);
    const handle = attach(canvas);
    handles.push(handle);
    handle.setTick(7);
    return { canvas, input, button, handle };
  }
  function key(phase: "keydown" | "keyup", code: string) {
    return new KeyboardEvent(phase, { code, bubbles: true, cancelable: true });
  }

  it("focuses the canvas on start and forwards one tick-stamped key pair", () => {
    const { canvas, handle } = fixture();
    expect(document.activeElement).toBe(canvas);
    canvas.dispatchEvent(key("keydown", "Space"));
    canvas.dispatchEvent(key("keyup", "Space"));
    expect(handle.ring.drain()).toEqual([
      { kind: "key", tick: 7, code: "Space", phase: "down" },
      { kind: "key", tick: 7, code: "Space", phase: "up" },
    ]);
  });

  it("leaves textarea and button keys with the focused UI and returns ownership on canvas pointerdown", () => {
    const { canvas, input, button, handle } = fixture();
    for (const element of [input, button]) {
      element.focus();
      const event = key("keydown", "Space");
      element.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
      expect(handle.ring.drain()).toEqual([]);
    }
    canvas.dispatchEvent(Object.assign(new Event("pointerdown", { cancelable: true }), { pointerId: 1, offsetX: 0, offsetY: 0, button: 0 }));
    expect(document.activeElement).toBe(canvas);
    handle.ring.drain();
    const event = key("keydown", "Space");
    canvas.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(handle.ring.drain()).toEqual([{ kind: "key", tick: 7, code: "Space", phase: "down" }]);
  });

  it("preserves native text focus claimed by a SceneLayer pointer handler", () => {
    const canvas = document.createElement("canvas");
    canvas.setPointerCapture = () => {};
    const input = document.createElement("input");
    document.body.append(canvas, input);
    canvas.addEventListener("pointerdown", event => {
      event.preventDefault();
      input.focus();
    });
    const handle = attach(canvas);
    handles.push(handle);
    canvas.dispatchEvent(Object.assign(new Event("pointerdown", { cancelable: true }), { pointerId: 1, offsetX: 0, offsetY: 0, button: 0 }));
    expect(document.activeElement).toBe(input);
    expect(handle.ring.drain()).toEqual([{ kind: "pointer", tick: 0, pointerId: 1, phase: "down", x: 0, y: 0, button: 0, pointerType: "mouse" }]);
    input.dispatchEvent(key("keydown", "KeyA"));
    expect(handle.ring.drain()).toEqual([]);
  });

  it("releases a held game key once when focus moves or the window blurs", () => {
    const { canvas, input, handle } = fixture();
    canvas.tabIndex = 0;
    canvas.focus();
    canvas.dispatchEvent(key("keydown", "KeyW"));
    handle.ring.drain();
    input.focus();
    expect(handle.ring.drain()).toEqual([{ kind: "key", tick: 7, code: "KeyW", phase: "cancel" }]);
    input.dispatchEvent(key("keyup", "KeyW"));
    expect(handle.ring.drain()).toEqual([]);
    canvas.focus();
    canvas.dispatchEvent(key("keydown", "KeyW"));
    handle.ring.drain();
    window.dispatchEvent(new Event("blur"));
    expect(handle.ring.drain()).toEqual([{ kind: "key", tick: 7, code: "KeyW", phase: "cancel" }]);
    window.dispatchEvent(key("keyup", "KeyW"));
    expect(handle.ring.drain()).toEqual([]);
  });

  it("reports each pad that stops being returned as disconnected once", () => {
    const { handle } = fixture();
    const second = { index: 1, axes: [0.25], buttons: [{ value: 0 }] };
    let pads: unknown[] = [
      { index: 0, axes: [0.5], buttons: [{ value: 1 }] },
      second,
    ];
    Object.assign(navigator, { getGamepads: () => pads });
    handle.pollGamepads();
    handle.ring.drain();
    pads = [null, second];
    handle.pollGamepads();
    // The pad still connected has not changed, so it sends nothing.
    expect(handle.ring.drain()).toEqual([
      { kind: "gamepadDisconnect", tick: 7, gamepadIndex: 0 },
    ]);
    pads = [null, { ...second, connected: false }];
    handle.pollGamepads();
    expect(handle.ring.drain()).toEqual([
      { kind: "gamepadDisconnect", tick: 7, gamepadIndex: 1 },
    ]);
    handle.pollGamepads();
    expect(handle.ring.drain()).toEqual([]);
  });

  it("releases a key whose keyup Cmd swallowed exactly once, when Cmd lifts", () => {
    const { canvas, handle } = fixture();
    canvas.dispatchEvent(key("keydown", "KeyW"));
    canvas.dispatchEvent(new KeyboardEvent("keydown", { code: "MetaLeft", key: "Meta", metaKey: true, bubbles: true }));
    // macOS delivers no keyup for W while Cmd is held.
    canvas.dispatchEvent(new KeyboardEvent("keyup", { code: "MetaLeft", key: "Meta", bubbles: true }));
    canvas.dispatchEvent(key("keyup", "KeyW"));
    expect(handle.ring.drain()).toEqual([
      { kind: "key", tick: 7, code: "KeyW", phase: "down" },
      { kind: "key", tick: 7, code: "MetaLeft", phase: "down" },
      { kind: "key", tick: 7, code: "KeyW", phase: "up" },
      { kind: "key", tick: 7, code: "MetaLeft", phase: "up" },
    ]);
    canvas.dispatchEvent(key("keydown", "KeyW"));
    expect(handle.ring.drain()).toEqual([{ kind: "key", tick: 7, code: "KeyW", phase: "down" }]);
  });

  it("lets go of every device once when the page is hidden, and takes input again in shared routing", () => {
    const { canvas, handle } = fixture();
    const pad = { index: 0, axes: [0.75], buttons: [{ value: 1 }] };
    Object.assign(navigator, { getGamepads: () => [pad] });
    const resolver = new InputResolver({
      actions: [
        { name: "Keyboard", bindings: [{ device: "key", code: "KeyW" }] },
        { name: "Pointer", bindings: [{ device: "mouseButton", code: "0" }] },
        { name: "Pad", bindings: [{ device: "gamepadButton", code: "0:0" }] },
      ],
      axes: [
        { name: "Stick", bindings: [{ device: "gamepadAxis", code: "0:0" }] },
        { name: "Touch", bindings: [{ device: "touch", code: "move" }] },
      ],
    });
    const pointer = (type: string, pointerId: number) => canvas.dispatchEvent(Object.assign(
      new Event(type, { cancelable: true }), { pointerId, offsetX: 1, offsetY: 2, button: 0, pointerType: "touch" }));
    canvas.dispatchEvent(key("keydown", "KeyW"));
    pointer("pointerdown", 1);
    handle.setTouchAxis("move", 1);
    handle.pollGamepads();
    const held = resolver.resolve(handle.ring.drain());
    expect([held.actions.Keyboard.held, held.actions.Pointer.held, held.actions.Pad.held]).toEqual([true, true, true]);
    expect(held.axes).toEqual({ Stick: 0.75, Touch: 1 });

    let visibility: DocumentVisibilityState = "hidden";
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
    try {
      document.dispatchEvent(new Event("visibilitychange"));
      document.dispatchEvent(new Event("visibilitychange"));
      const released = handle.ring.drain();
      expect(released.map(event => `${event.kind}:${"phase" in event ? event.phase : ""}`)).toEqual([
        "key:cancel", "pointer:cancel", "touchAxis:", "gamepad:",
      ]);
      expect(released.at(-1)).toMatchObject({ axes: [0], buttons: [0], cancelled: true });
      const state = resolver.resolve(released);
      expect([state.actions.Keyboard.held, state.actions.Pointer.held, state.actions.Pad.held]).toEqual([false, false, false]);
      expect(state.axes).toEqual({ Stick: 0, Touch: 0 });

      visibility = "visible";
      document.dispatchEvent(new Event("visibilitychange"));
      // Still held on return: a release, never a replayed press.
      handle.pollGamepads();
      canvas.dispatchEvent(key("keyup", "KeyW"));
      pointer("pointerup", 1);
      handle.setTouchAxis("move", 0);
      expect(resolver.resolve(handle.ring.drain()).actions.Pad.held).toBe(false);
      pad.axes[0] = 0; pad.buttons[0]!.value = 0;
      handle.pollGamepads();
      pad.axes[0] = 0.75; pad.buttons[0]!.value = 1;
      handle.pollGamepads();
      canvas.dispatchEvent(key("keydown", "KeyW"));
      pointer("pointerdown", 2);
      handle.setTouchAxis("move", 1);
      const again = resolver.resolve(handle.ring.drain());
      expect([again.actions.Keyboard.pressed, again.actions.Pointer.pressed, again.actions.Pad.pressed]).toEqual([true, true, true]);
      expect(again.axes).toEqual({ Stick: 0.75, Touch: 1 });
    } finally {
      Reflect.deleteProperty(document, "visibilityState");
    }
  });

  it("cancels a pointer whose capture is lost, so it cannot stay pressed for the game", () => {
    const { canvas, handle } = fixture();
    const resolver = new InputResolver({ actions: [{ name: "Fire", bindings: [{ device: "mouseButton", code: "0" }] }], axes: [] });
    const pointer = (type: string) => canvas.dispatchEvent(Object.assign(
      new Event(type, { cancelable: true }), { pointerId: 4, offsetX: 1, offsetY: 2, button: 0, pointerType: "touch" }));
    pointer("pointerdown");
    expect(resolver.resolve(handle.ring.drain()).actions.Fire.held).toBe(true);
    pointer("lostpointercapture");
    const lost = resolver.resolve(handle.ring.drain());
    expect(lost.actions.Fire).toMatchObject({ held: false, released: true });
    expect(lost.touchEvents).toEqual([expect.objectContaining({ Phase: "Cancelled" })]);
    // Its lift lands elsewhere; the window still sees it, and nothing is left to end.
    window.dispatchEvent(Object.assign(new Event("pointerup"), { pointerId: 4 }));
    pointer("pointerdown");
    expect(resolver.resolve(handle.ring.drain()).actions.Fire.pressed).toBe(true);
  });

  it.each<[string, () => Event]>([
    ["a new first finger lands", () => Object.assign(new Event("pointerdown"), { pointerId: 5, pointerType: "touch", isPrimary: true })],
    ["it moves with nothing pressed", () => Object.assign(new Event("pointermove"), { pointerId: 4, pointerType: "touch", buttons: 0 })],
    ["no finger is left on the page", () => Object.assign(new Event("touchend"), { touches: [] })],
  ])("leaves no ghost finger when a release never arrives and %s", (_case, end) => {
    const { canvas, handle } = fixture();
    const resolver = new InputResolver({ actions: [], axes: [] });
    canvas.dispatchEvent(Object.assign(new Event("pointerdown"), { pointerId: 4, offsetX: 1, offsetY: 2, button: 0, pointerType: "touch", isPrimary: true }));
    expect(resolver.resolve(handle.ring.drain()).touches).toHaveLength(1);
    window.dispatchEvent(end());
    expect(resolver.resolve(handle.ring.drain()).touchEvents).toEqual([expect.objectContaining({ Phase: "Cancelled" })]);
    expect(resolver.resolve(handle.ring.drain()).touches).toEqual([]);
    // The next touch is the only finger, and lifts as usual.
    const next = (type: string) => canvas.dispatchEvent(Object.assign(
      new Event(type, { bubbles: true }), { pointerId: 6, offsetX: 1, offsetY: 2, button: 0, pointerType: "touch", isPrimary: true }));
    next("pointerdown");
    expect(resolver.resolve(handle.ring.drain()).touches).toHaveLength(1);
    next("pointerup");
    expect(resolver.resolve(handle.ring.drain()).touchEvents).toEqual([expect.objectContaining({ Phase: "Ended" })]);
  });

  it("takes pointer capture only for a pointer the game reads, and survives a capture that throws", () => {
    const canvas = document.createElement("canvas");
    document.body.append(canvas);
    const captured: number[] = [];
    canvas.setPointerCapture = (id) => {
      if (id === 9) throw new DOMException("The pointer is no longer active.", "NotFoundError");
      captured.push(id);
    };
    const handle = attach(canvas, { ownsPointer: (id) => id === 2 });
    handles.push(handle);
    const pointer = (pointerId: number) => canvas.dispatchEvent(Object.assign(
      new Event("pointerdown", { cancelable: true }), { pointerId, offsetX: 0, offsetY: 0, button: 0, pointerType: "touch" }));
    pointer(1);
    pointer(2);
    expect(() => pointer(9)).not.toThrow();
    expect(captured).toEqual([1]);
    expect(handle.ring.drain().map(event => event.kind === "pointer" ? event.pointerId : -1)).toEqual([1, 9]);
  });

  it("pushes a pad's state when it connects, changes or disconnects, and nothing while it is idle", () => {
    const { handle } = fixture();
    const pad = { index: 0, axes: [0.3, 0], buttons: [{ value: 0 }, { value: 0 }] };
    let pads: unknown[] = [pad];
    Object.assign(navigator, { getGamepads: () => pads });
    const kinds = () => handle.ring.drain().map(event => event.kind);
    handle.pollGamepads();
    expect(handle.ring.drain()).toEqual([{ kind: "gamepad", tick: 7, gamepadIndex: 0, axes: [0.3, 0], buttons: [0, 0] }]);
    for (let frame = 0; frame < 5; frame++) handle.pollGamepads();
    expect(kinds()).toEqual([]);
    // Below the wire's float32 precision: the game would read the same value.
    pad.axes[0] = 0.3 + 1e-12;
    handle.pollGamepads();
    expect(kinds()).toEqual([]);
    pad.axes[0] = 0.3001;
    handle.pollGamepads();
    handle.pollGamepads();
    expect(handle.ring.drain()).toEqual([{ kind: "gamepad", tick: 7, gamepadIndex: 0, axes: [0.3001, 0], buttons: [0, 0] }]);
    pad.buttons[1]!.value = 1;
    handle.pollGamepads();
    handle.pollGamepads();
    expect(handle.ring.drain()).toEqual([{ kind: "gamepad", tick: 7, gamepadIndex: 0, axes: [0.3001, 0], buttons: [0, 1] }]);
    pads = [];
    handle.pollGamepads();
    handle.pollGamepads();
    expect(handle.ring.drain()).toEqual([{ kind: "gamepadDisconnect", tick: 7, gamepadIndex: 0 }]);
    pads = [pad];
    handle.pollGamepads();
    expect(handle.ring.drain()).toEqual([{ kind: "gamepad", tick: 7, gamepadIndex: 0, axes: [0.3001, 0], buttons: [0, 1] }]);
  });

  it("sends a held stick again after the runtime resets its input, keeping a held button released until it rests", () => {
    const { handle } = fixture();
    const pad = { index: 0, axes: [1], buttons: [{ value: 1 }] };
    Object.assign(navigator, { getGamepads: () => [pad] });
    const resolver = new InputResolver({
      actions: [{ name: "Fire", bindings: [{ device: "gamepadButton", code: "0:0" }] }],
      axes: [{ name: "Stick", bindings: [{ device: "gamepadAxis", code: "0:0" }] }],
    });
    handle.pollGamepads();
    expect(resolver.resolve(handle.ring.drain())).toMatchObject({ axes: { Stick: 1 }, actions: { Fire: { held: true } } });
    // A blocking pause: the runtime forgets every device; the steady stick sends nothing by itself.
    resolver.reset();
    handle.pollGamepads();
    expect(resolver.resolve(handle.ring.drain()).axes.Stick).toBe(0);
    handle.resyncGamepads();
    handle.pollGamepads();
    const resumed = resolver.resolve(handle.ring.drain());
    expect(resumed.axes.Stick).toBe(1);
    // Like a held key, the button held through the pause does not start again.
    expect(resumed.actions.Fire).toEqual({ held: false, pressed: false, released: false });
    handle.pollGamepads();
    expect(handle.ring.drain()).toEqual([]);
    pad.buttons[0]!.value = 0;
    handle.pollGamepads();
    pad.buttons[0]!.value = 1;
    handle.pollGamepads();
    expect(resolver.resolve(handle.ring.drain()).actions.Fire.pressed).toBe(true);
  });

  it("keeps a stick held through a page blur at 0 after a resync, until it rests or moves on", () => {
    const { handle } = fixture();
    const pad = { index: 0, axes: [1], buttons: [{ value: 0 }] };
    Object.assign(navigator, { getGamepads: () => [pad] });
    const resolver = new InputResolver({ actions: [], axes: [{ name: "Stick", bindings: [{ device: "gamepadAxis", code: "0:0" }] }] });
    handle.pollGamepads();
    resolver.resolve(handle.ring.drain());
    window.dispatchEvent(new Event("blur"));
    resolver.reset();
    handle.resyncGamepads();
    handle.pollGamepads();
    expect(resolver.resolve(handle.ring.drain()).axes.Stick).toBe(0);
    pad.axes[0] = 0.6;
    handle.pollGamepads();
    expect(resolver.resolve(handle.ring.drain()).axes.Stick).toBe(0.6);
  });

  it("still delivers a pad's last change when the queue overflows before the host drains it", () => {
    const canvas = document.createElement("canvas");
    canvas.setPointerCapture = () => {};
    document.body.append(canvas);
    const handle = attach(canvas, { ring: new InputRingBuffer(1) });
    handles.push(handle);
    const pad = { index: 0, axes: [0.9], buttons: [{ value: 1 }] };
    Object.assign(navigator, { getGamepads: () => [pad] });
    const resolver = new InputResolver({ actions: [], axes: [{ name: "Stick", bindings: [{ device: "gamepadAxis", code: "0:0" }] }] });
    handle.pollGamepads();
    expect(resolver.resolve(handle.ring.drain()).axes.Stick).toBe(0.9);
    // The stick returns to rest (the button stays held), then a burst of key presses overflows the queue.
    pad.axes[0] = 0;
    handle.pollGamepads();
    for (const code of ["KeyA", "KeyB", "KeyC", "KeyD", "KeyE"]) canvas.dispatchEvent(key("keydown", code));
    resolver.resolve(handle.ring.drain());
    // An idle poll sends nothing new; the game must already read the stick at rest.
    handle.pollGamepads();
    expect(resolver.resolve(handle.ring.drain()).axes.Stick).toBe(0);
  });

  it("reports chorded mouse buttons that change during one pointer contact", () => {
    const { canvas, handle } = fixture();
    const resolver = new InputResolver({ actions: [
      { name: "Fire", bindings: [{ device: "mouseButton", code: "0" }] },
      { name: "Aim", bindings: [{ device: "mouseButton", code: "2" }] },
    ], axes: [] });
    const mouse = (type: string, button: number, buttons: number) => canvas.dispatchEvent(Object.assign(
      new Event(type, { cancelable: true }), { pointerId: 1, offsetX: 3, offsetY: 4, button, buttons, pointerType: "mouse" }));
    mouse("pointerdown", 0, 1);
    expect(resolver.resolve(handle.ring.drain()).actions.Fire.held).toBe(true);
    mouse("pointermove", 2, 3);
    const aiming = resolver.resolve(handle.ring.drain());
    expect(aiming.actions.Aim).toMatchObject({ pressed: true, held: true });
    expect(aiming.actions.Fire.held).toBe(true);
    mouse("pointermove", 0, 2);
    const fireUp = resolver.resolve(handle.ring.drain());
    expect(fireUp.actions.Fire).toMatchObject({ released: true, held: false });
    expect(fireUp.actions.Aim.held).toBe(true);
    expect(fireUp.cursor.pressed).toBe(false);
    mouse("pointerup", 2, 0);
    const done = resolver.resolve(handle.ring.drain());
    expect(done.actions.Aim).toMatchObject({ released: true, held: false });
    expect(done.actions.Fire.held).toBe(false);
    expect(done.cursor.pressed).toBe(false);
  });

  it("releases chorded buttons when pointerup names a different button", () => {
    const { canvas, handle } = fixture();
    const resolver = new InputResolver({ actions: [
      { name: "Fire", bindings: [{ device: "mouseButton", code: "0" }] },
      { name: "Aim", bindings: [{ device: "mouseButton", code: "2" }] },
    ], axes: [] });
    const mouse = (type: string, button: number, buttons: number) => canvas.dispatchEvent(Object.assign(
      new Event(type, { cancelable: true }), { pointerId: 1, offsetX: 3, offsetY: 4, button, buttons, pointerType: "mouse" }));
    mouse("pointerdown", 0, 1);
    mouse("pointermove", 2, 3);
    mouse("pointerup", 0, 0);
    const done = resolver.resolve(handle.ring.drain());
    expect(done.actions.Fire.held).toBe(false);
    expect(done.actions.Aim).toMatchObject({ pressed: true, held: false });
  });

  it(name === "Editor Play" ? "keeps Escape from the game, since it stops Play" : "gives Escape to the game like any key", () => {
    const { canvas, handle } = fixture();
    const down = key("keydown", "Escape");
    canvas.dispatchEvent(down);
    canvas.dispatchEvent(key("keyup", "Escape"));
    // Neither host claims Escape's default: the editor's Stop reads it after the game input.
    expect(down.defaultPrevented).toBe(false);
    expect(handle.ring.drain()).toEqual(name === "Editor Play" ? [] : [
      { kind: "key", tick: 7, code: "Escape", phase: "down" },
      { kind: "key", tick: 7, code: "Escape", phase: "up" },
    ]);
  });

  it("removes the old listeners when a session restarts", () => {
    const { canvas, handle } = fixture();
    handle.dispose();
    const next = attach(canvas);
    handles.push(next);
    canvas.dispatchEvent(key("keydown", "KeyF"));
    expect(handle.ring.drain()).toEqual([]);
    expect(next.ring.drain()).toEqual([{ kind: "key", tick: 0, code: "KeyF", phase: "down" }]);
  });
});

describe("exclusive game input ownership", () => {
  const handles: ReturnType<typeof attachInputCapture>[] = [];
  const originalGamepads = navigator.getGamepads;
  afterEach(() => {
    for (const handle of handles.splice(0)) handle.dispose();
    Object.assign(navigator, { getGamepads: originalGamepads });
  });

  function fixture() {
    const canvas = document.createElement("canvas");
    const captured = new Set<number>();
    canvas.setPointerCapture = id => { captured.add(id); };
    canvas.releasePointerCapture = id => { captured.delete(id); };
    document.body.append(canvas);
    const handle = attachInputCapture(canvas);
    handles.push(handle);
    handle.setSuppressed(false);
    const pad = { index: 0, axes: [0], buttons: [{ value: 0 }] };
    Object.assign(navigator, { getGamepads: () => [pad] });
    const resolver = new InputResolver({
      actions: [
        { name: "Keyboard", bindings: [{ device: "key", code: "KeyW" }] },
        { name: "Pointer", bindings: [{ device: "mouseButton", code: "0" }] },
        { name: "Pad", bindings: [{ device: "gamepadButton", code: "0:0" }] },
      ],
      axes: [
        { name: "Stick", bindings: [{ device: "gamepadAxis", code: "0:0" }] },
        { name: "Touch", bindings: [{ device: "touch", code: "move" }] },
      ],
    });
    const read = () => resolver.resolve(handle.ring.drain());
    const key = (phase: "keydown" | "keyup", repeat = false) =>
      canvas.dispatchEvent(new KeyboardEvent(phase, { code: "KeyW", repeat, bubbles: true }));
    const pointer = (phase: string, id = 1) => canvas.dispatchEvent(Object.assign(
      new Event(phase, { bubbles: true, cancelable: true }),
      { pointerId: id, offsetX: 10, offsetY: 20, button: 0, pointerType: "touch" },
    ));
    const hold = () => {
      key("keydown");
      pointer("pointerdown");
      pad.axes[0] = 0.75;
      pad.buttons[0]!.value = 1;
      handle.pollGamepads();
      handle.setTouchAxis("move", 1);
    };
    return { canvas, captured, handle, pad, read, key, pointer, hold };
  }

  function expectNeutral(state: ReturnType<InputResolver["resolve"]>) {
    expect(state.actions.Keyboard.held).toBe(false);
    expect(state.actions.Pointer.held).toBe(false);
    expect(state.actions.Pad.held).toBe(false);
    expect(state.axes).toEqual({ Stick: 0, Touch: 0 });
    expect(state.cursor.pressed).toBe(false);
  }

  it("neutralizes every device and releases pointer capture across overlapping pause and blur notifications", () => {
    const { canvas, captured, handle, read, hold } = fixture();
    hold();
    const active = read();
    expect(active.actions.Keyboard.held).toBe(true);
    expect(active.actions.Pointer.held).toBe(true);
    expect(active.actions.Pad.held).toBe(true);
    expect(active.axes).toEqual({ Stick: 0.75, Touch: 1 });
    expect(captured.has(1)).toBe(true);
    handle.setSuppressed(true);
    canvas.dispatchEvent(new Event("blur"));
    window.dispatchEvent(new Event("blur"));
    expectNeutral(read());
    expect(captured.size).toBe(0);
  });

  it("requires release and a fresh press for held keys, touch gestures, virtual sticks and gamepad controls", () => {
    const { handle, pad, key, pointer, read, hold } = fixture();
    hold();
    read();
    handle.setSuppressed(true);
    expectNeutral(read());
    pointer("pointerdown", 2);
    handle.setSuppressed(false);
    key("keydown", true);
    pointer("pointermove");
    pointer("pointermove", 2);
    handle.setTouchAxis("move", 1);
    handle.pollGamepads();
    const held = read();
    expectNeutral(held);
    expect(held.pressedKeys).toEqual([]);
    key("keyup");
    pointer("pointerup");
    pointer("pointerup", 2);
    handle.setTouchAxis("move", 0);
    pad.axes[0] = 0;
    pad.buttons[0]!.value = 0;
    handle.pollGamepads();
    expectNeutral(read());
    hold();
    const fresh = read();
    expect(fresh.actions.Keyboard.pressed).toBe(true);
    expect(fresh.actions.Pointer.pressed).toBe(true);
    expect(fresh.actions.Pad.pressed).toBe(true);
    expect(fresh.axes).toEqual({ Stick: 0.75, Touch: 1 });
  });

  it("drops queued presses at the boundary and allows a new canvas gesture after focus returns", () => {
    const { canvas, handle, read, hold, pointer } = fixture();
    hold();
    const input = document.createElement("input");
    document.body.append(input);
    input.focus();
    const state = read();
    expectNeutral(state);
    expect(state.pressedKeys).toEqual([]);
    handle.pollGamepads();
    expectNeutral(read());
    pointer("pointerup");
    pointer("pointerdown", 2);
    expect(document.activeElement).toBe(canvas);
    expect(read().actions.Pointer.pressed).toBe(true);
  });

  it("takes the first key press, mouse move and click after their releases went to another app, but no key still held", () => {
    const { canvas, handle, key, read } = fixture();
    const mouse = (phase: string, button: number, buttons: number) => canvas.dispatchEvent(Object.assign(
      new Event(phase, { bubbles: true, cancelable: true }),
      { pointerId: 1, offsetX: 10, offsetY: 20, button, buttons, pointerType: "mouse" },
    ));
    handle.setSuppressed(false);
    key("keydown");
    mouse("pointerdown", 0, 1);
    read();
    window.dispatchEvent(new Event("blur"));
    expectNeutral(read());
    window.dispatchEvent(new Event("focus"));
    key("keydown", true);
    mouse("pointermove", -1, 1);
    expect(handle.ring.drain()).toEqual([]);
    key("keydown");
    mouse("pointermove", -1, 0);
    mouse("pointerdown", 0, 1);
    const fresh = read();
    expect(fresh.actions.Keyboard.pressed).toBe(true);
    expect(fresh.actions.Pointer.pressed).toBe(true);
  });

  it("neutralizes a held pad on its first explicit ownership boundary", () => {
    const canvas = document.createElement("canvas");
    document.body.append(canvas);
    const handle = attachInputCapture(canvas);
    handles.push(handle);
    Object.assign(navigator, { getGamepads: () => [{ index: 0, axes: [0.8], buttons: [{ value: 1 }] }] });
    const resolver = new InputResolver({ actions: [{ name: "Fire", bindings: [{ device: "gamepadButton", code: "0:0" }] }], axes: [] });
    handle.pollGamepads();
    expect(resolver.resolve(handle.ring.drain()).actions.Fire.held).toBe(true);
    handle.neutralize();
    expect(resolver.resolve(handle.ring.drain()).actions.Fire.held).toBe(false);
    handle.pollGamepads();
    expect(resolver.resolve(handle.ring.drain()).actions.Fire.held).toBe(false);
  });

  it("keeps a stick held across a boundary at 0 until it rests or moves on, so one resting off centre still comes back", () => {
    const { handle, pad, read } = fixture();
    // A worn stick rests at 0.05; a held one sits at 0.75.
    pad.axes = [0.05, 0.75];
    handle.pollGamepads();
    read();
    handle.setSuppressed(true);
    handle.setSuppressed(false);
    expect(read().axes.Stick).toBe(0);
    pad.axes = [0.05, 0.8];
    handle.pollGamepads();
    expect(handle.ring.drain()).toEqual([]);
    pad.axes = [0.6, 0.8];
    handle.pollGamepads();
    expect(handle.ring.drain()).toEqual([expect.objectContaining({ kind: "gamepad", axes: [0.6, 0] })]);
  });

  it("cancels lost pointer capture and blocks continuation until that contact ends", () => {
    const { handle, pointer, read } = fixture();
    pointer("pointerdown");
    expect(read().actions.Pointer.held).toBe(true);
    pointer("lostpointercapture");
    expectNeutral(read());
    pointer("pointermove");
    expect(handle.ring.drain()).toEqual([]);
    window.dispatchEvent(Object.assign(new Event("pointerup"), { pointerId: 1 }));
    pointer("pointerdown");
    expect(read().actions.Pointer.pressed).toBe(true);
  });

  it("releases pointer lock and leaves disposed capture inert", () => {
    const { canvas, captured, handle, hold, read, key, pointer } = fixture();
    let locked: Element | null = canvas;
    const originalLock = Object.getOwnPropertyDescriptor(document, "pointerLockElement");
    const originalExit = document.exitPointerLock;
    Object.defineProperty(document, "pointerLockElement", { configurable: true, get: () => locked });
    document.exitPointerLock = () => { locked = null; };
    try {
      hold();
      read();
      handle.dispose();
      expectNeutral(read());
      expect(locked).toBeNull();
      expect(captured.size).toBe(0);
      key("keydown");
      pointer("pointerdown");
      handle.pollGamepads();
      handle.setTouchAxis("move", 1);
      handle.setSuppressed(false);
      handle.dispose();
      expect(handle.ring.drain()).toEqual([]);
    } finally {
      if (originalLock) Object.defineProperty(document, "pointerLockElement", originalLock);
      else Reflect.deleteProperty(document, "pointerLockElement");
      document.exitPointerLock = originalExit;
    }
  });
});

describe("pointers engine UI owns", () => {
  const handles: Array<{ dispose(): void }> = [];
  afterEach(() => { for (const handle of handles.splice(0)) handle.dispose(); });

  function fixture() {
    const canvas = document.createElement("canvas");
    canvas.setPointerCapture = () => {};
    document.body.append(canvas);
    // The engine's own listeners settle this before capture sees the event.
    const owned = new Set<number>();
    const handle = attachInputCapture(canvas, { ownsPointer: (pointerId) => owned.has(pointerId) });
    handles.push(handle);
    const pointer = (type: string, pointerId: number, extra: Record<string, unknown> = {}) => canvas.dispatchEvent(Object.assign(
      new Event(type, { cancelable: true }), { pointerId, offsetX: 3, offsetY: 4, button: type === "pointermove" ? -1 : 0, buttons: 1, pointerType: "touch", pressure: 0.5, ...extra }));
    return { owned, handle, pointer };
  }

  it("keeps a pointer owned at the press away from the game until it lifts, and reports other fingers with their type and pressure", () => {
    const { owned, handle, pointer } = fixture();
    owned.add(1);
    pointer("pointerdown", 1);
    // The joystick lets go during its own pointerup handling, before capture runs.
    owned.delete(1);
    pointer("pointermove", 1);
    pointer("pointerup", 1);
    pointer("pointerdown", 2, { pointerType: "pen", pressure: 0.4 });
    expect(handle.ring.drain()).toEqual([
      expect.objectContaining({ kind: "pointer", pointerId: 2, phase: "down", pointerType: "pen", pressure: 0.4 }),
    ]);
    pointer("pointerdown", 1);
    expect(handle.ring.drain()).toEqual([expect.objectContaining({ pointerId: 1, phase: "down", pointerType: "touch" })]);
  });

  it("gives the game a mouse's next press when the release that ended its hold on engine UI never arrived", () => {
    const { owned, handle, pointer } = fixture();
    owned.add(1);
    pointer("pointerdown", 1, { pointerType: "mouse" });
    owned.delete(1);
    pointer("pointerdown", 1, { pointerType: "mouse" });
    expect(handle.ring.drain()).toEqual([expect.objectContaining({ pointerId: 1, phase: "down", pointerType: "mouse" })]);
  });

  it("cancels a pointer for the game once engine UI takes it over, and ignores it until it lifts", () => {
    const { owned, handle, pointer } = fixture();
    const resolver = new InputResolver({ actions: [{ name: "Fire", bindings: [{ device: "mouseButton", code: "0" }] }], axes: [] });
    pointer("pointerdown", 3);
    expect(resolver.resolve(handle.ring.drain()).actions.Fire.held).toBe(true);
    // A drag over a scroll view becomes a scroll once it passes the slop.
    owned.add(3);
    pointer("pointermove", 3, { offsetX: 3, offsetY: 40 });
    const taken = resolver.resolve(handle.ring.drain());
    expect(taken.actions.Fire).toMatchObject({ held: false, released: true });
    expect(taken.touchEvents).toEqual([expect.objectContaining({ Phase: "Cancelled" })]);
    owned.delete(3);
    pointer("pointermove", 3, { offsetX: 3, offsetY: 60 });
    pointer("pointerup", 3);
    expect(handle.ring.drain()).toEqual([]);
  });
});

it("keeps the browser's own menu from opening over the game while input is captured", () => {
  const canvas = document.createElement("canvas");
  document.body.append(canvas);
  const handle = attachInputCapture(canvas);
  const menuOpens = () => canvas.dispatchEvent(new Event("contextmenu", { bubbles: true, cancelable: true }));
  expect(menuOpens()).toBe(false);
  handle.dispose();
  expect(menuOpens()).toBe(true);
  canvas.remove();
});

describe("device motion", () => {
  const handles: Array<{ dispose(): void }> = [];
  afterEach(() => {
    for (const handle of handles.splice(0)) handle.dispose();
    delete (globalThis as { DeviceOrientationEvent?: unknown }).DeviceOrientationEvent;
  });

  function fixture() {
    const canvas = document.createElement("canvas");
    canvas.setPointerCapture = () => {};
    document.body.append(canvas);
    const handle = attachInputCapture(canvas);
    handles.push(handle);
    const tilt = (beta: number, gamma: number) => window.dispatchEvent(Object.assign(new Event("deviceorientation"), { beta, gamma }));
    const shake = (x: number) => window.dispatchEvent(Object.assign(new Event("devicemotion"), {
      acceleration: { x, y: 0, z: 0 }, rotationRate: { alpha: 1, beta: 2, gamma: 3 },
    }));
    const tap = () => canvas.dispatchEvent(Object.assign(new Event("pointerdown", { cancelable: true }),
      { pointerId: 1, offsetX: 0, offsetY: 0, button: 0, pointerType: "touch" }));
    const motionEvents = () => {
      handle.pollGamepads();
      return handle.ring.drain().filter((event) => event.kind === "motion");
    };
    return { handle, tilt, shake, tap, motionEvents };
  }

  it("starts the sensors when the game asks, then sends the latest pose and the strongest acceleration once per frame", () => {
    const { handle, tilt, shake, motionEvents } = fixture();
    tilt(10, 20);
    expect(motionEvents()).toEqual([]);
    handle.enableMotion();
    tilt(10, 20);
    tilt(-5, 30);
    shake(14);
    shake(2);
    expect(motionEvents()).toEqual([expect.objectContaining({
      beta: -5, gamma: 30, accelerationX: 2, peakAcceleration: 14, rotationX: 1, rotationY: 2, rotationZ: 3,
    })]);
    expect(motionEvents()).toEqual([expect.objectContaining({ beta: -5, peakAcceleration: 0 })]);
  });

  it("asks permission during the next tap where the browser requires it, and never again once refused", async () => {
    const requestPermission = vi.fn(async () => "granted");
    (globalThis as { DeviceOrientationEvent?: unknown }).DeviceOrientationEvent = { requestPermission };
    const { handle, tilt, tap, motionEvents } = fixture();
    handle.enableMotion();
    tilt(10, 20);
    expect(motionEvents()).toEqual([]);
    expect(requestPermission).not.toHaveBeenCalled();
    tap();
    expect(requestPermission).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    await Promise.resolve();
    tilt(10, 20);
    expect(motionEvents()).toEqual([expect.objectContaining({ beta: 10, gamma: 20 })]);

    const refused = vi.fn(async () => "denied");
    (globalThis as { DeviceOrientationEvent?: unknown }).DeviceOrientationEvent = { requestPermission: refused };
    const second = fixture();
    second.handle.enableMotion();
    second.tap();
    await Promise.resolve();
    await Promise.resolve();
    second.tap();
    second.tilt(10, 20);
    expect(refused).toHaveBeenCalledTimes(1);
    expect(second.motionEvents()).toEqual([]);
  });

  it("releases the tilt when the game loses input ownership, and sends nothing while it is held", () => {
    const { handle, tilt, motionEvents } = fixture();
    handle.enableMotion();
    tilt(10, 20);
    expect(motionEvents()).toHaveLength(1);
    handle.setSuppressed(true);
    const released = handle.ring.drain().filter((event) => event.kind === "motion");
    expect(released).toEqual([expect.objectContaining({ beta: Number.NaN, gamma: Number.NaN })]);
    tilt(15, 25);
    expect(motionEvents()).toEqual([]);
    handle.setSuppressed(false);
    expect(motionEvents()).toEqual([expect.objectContaining({ beta: 15, gamma: 25 })]);
  });
});

describe("mouse movement", () => {
  const cleanup: Array<() => void> = [];
  afterEach(() => { for (const end of cleanup.splice(0).reverse()) end(); });

  function fixture(options: Parameters<typeof attachInputCapture>[1] = {}) {
    const canvas = document.createElement("canvas");
    canvas.setPointerCapture = () => {};
    document.body.append(canvas);
    let locked: Element | null = null;
    Object.defineProperty(document, "pointerLockElement", { configurable: true, get: () => locked });
    const original = document.exitPointerLock;
    document.exitPointerLock = () => setLocked(false);
    cleanup.push(() => { Reflect.deleteProperty(document, "pointerLockElement"); document.exitPointerLock = original; });
    /** The lock stands a moment before the page hears of it. */
    const setElement = (on: boolean) => { locked = on ? canvas : null; };
    const at = (event: Event, timeStamp?: unknown) => {
      if (typeof timeStamp === "number") Object.defineProperty(event, "timeStamp", { value: timeStamp });
      return event;
    };
    const setLocked = (on: boolean, timeStamp?: number) => { setElement(on); document.dispatchEvent(at(new Event("pointerlockchange"), timeStamp)); };
    const handle = attachInputCapture(canvas, options);
    cleanup.push(() => handle.dispose());
    /** The canvas sits 100 px from the page's left edge and 50 from its top. */
    const mouse = (type: string, x: number, y: number, { timeStamp, ...more }: Record<string, unknown> = {}) => canvas.dispatchEvent(Object.assign(
      at(new Event(type, { bubbles: true, cancelable: true }), timeStamp),
      { pointerId: 1, pointerType: "mouse", button: type === "pointermove" ? -1 : 0, buttons: 0, clientX: 100 + x, clientY: 50 + y, offsetX: x, offsetY: y, movementX: 999, movementY: 999, ...more }));
    const drain = () => handle.ring.drain();
    const moved = () => drain().flatMap((event) => event.kind === "mouseMove" ? [[event.dx, event.dy]] : []);
    return { canvas, handle, mouse, setElement, setLocked, drain, moved };
  }

  it("is the change of the mouse's place on the page, up positive, without a jump when it comes back into the view", () => {
    const { mouse, moved } = fixture();
    mouse("pointermove", 10, 10);
    expect(moved()).toEqual([]);
    mouse("pointermove", 14, 7);
    mouse("pointermove", 20, 7);
    expect(moved()).toEqual([[10, 3]]);
    mouse("pointerleave", 0, 7);
    mouse("pointermove", 300, 200);
    expect(moved()).toEqual([]);
    mouse("pointermove", 299, 200);
    expect(moved()).toEqual([[-1, 0]]);
  });

  it("is none for an event that carries no place, and counts again from the next one that does", () => {
    const { canvas, mouse, moved } = fixture();
    mouse("pointermove", 10, 10);
    canvas.dispatchEvent(Object.assign(new Event("pointermove"), { pointerId: 1, pointerType: "mouse", button: -1, buttons: 0 }));
    mouse("pointermove", 90, 10);
    expect(moved()).toEqual([]);
    mouse("pointermove", 94, 7);
    expect(moved()).toEqual([[4, 3]]);
  });

  it("is none for a finger or a pen, for the free camera and for engine UI's own pointer", () => {
    let freeCam = false;
    const owned = new Set<number>();
    const { mouse, moved } = fixture({ skipPointerAndKeyboard: () => freeCam, ownsPointer: (id) => owned.has(id) });
    for (const pointerType of ["touch", "pen"]) {
      mouse("pointerdown", 10, 10, { pointerId: 7, pointerType });
      mouse("pointermove", 60, 60, { pointerId: 7, pointerType });
      mouse("pointerup", 60, 60, { pointerId: 7, pointerType });
    }
    mouse("pointermove", 0, 0);
    freeCam = true;
    mouse("pointermove", 50, 0);
    freeCam = false;
    owned.add(1);
    mouse("pointerdown", 60, 0, { buttons: 1 });
    mouse("pointermove", 90, 0, { buttons: 1 });
    owned.clear();
    mouse("pointerup", 90, 0);
    expect(moved()).toEqual([]);
    // Back with the game, it counts from where the mouse is, not from where the game last saw it.
    mouse("pointermove", 92, 0);
    expect(moved()).toEqual([[2, 0]]);
  });

  it("is what the browser reports while locked, with the position kept where the lock began and the buttons working", () => {
    const { mouse, setLocked, drain } = fixture();
    mouse("pointermove", 40, 30);
    drain();
    setLocked(true);
    mouse("pointermove", 0, 0, { movementX: 25, movementY: -8 });
    mouse("pointerdown", 0, 0, { buttons: 1, movementX: 0, movementY: 0 });
    mouse("pointermove", 0, 0, { buttons: 1, movementX: 5, movementY: 0 });
    mouse("pointerup", 0, 0, { movementX: 0, movementY: 0 });
    const events = drain();
    expect(events[0]).toEqual({ kind: "mouseLock", tick: 0, locked: true });
    expect(events.filter((event) => event.kind === "mouseMove")).toEqual([{ kind: "mouseMove", tick: 0, dx: 30, dy: 8 }]);
    expect(events.flatMap((event) => event.kind === "pointer" ? [[event.phase, event.x, event.y]] : []))
      .toEqual([["move", 40, 30], ["down", 40, 30], ["move", 40, 30], ["up", 40, 30]]);
    setLocked(false);
    // The cursor comes back somewhere: that is no movement.
    mouse("pointermove", 200, 90);
    expect(drain()).toEqual([{ kind: "mouseLock", tick: 0, locked: false }, expect.objectContaining({ kind: "pointer", x: 200, y: 90 })]);
  });

  it("ignores where the browser moves the mouse between asking for the lock and getting it", () => {
    let asked = false;
    const { mouse, setElement, setLocked, drain } = fixture({ locksMouse: () => asked });
    mouse("pointermove", 40, 30);
    drain();
    asked = true;
    // Chromium reports the page's corner around here, as a place before the lock stands or as a movement just after.
    mouse("pointermove", -100, -50, { movementX: -140, movementY: -80 });
    setElement(true);
    mouse("pointermove", -100, -50, { movementX: -140, movementY: -80 });
    setLocked(true);
    mouse("pointermove", -100, -50, { movementX: 6, movementY: 0 });
    const events = drain();
    expect(events.flatMap((event) => event.kind === "mouseMove" ? [[event.dx, event.dy]] : [])).toEqual([[6, 0]]);
    expect(events.flatMap((event) => event.kind === "pointer" ? [[event.x, event.y]] : [])).toEqual([[40, 30], [40, 30], [40, 30]]);
  });

  it("leaves out the browser's own jump that comes with a lock, alone or merged with real movement, and no other movement", () => {
    const { canvas, mouse, setLocked, moved } = fixture();
    const lock = (timeStamp: number) => {
      setLocked(false);
      mouse("pointermove", 1006, 235);
      moved();
      setLocked(true, timeStamp);
    };
    const sample = (movementX: number, movementY: number, timeStamp: number) => ({ movementX, movementY, timeStamp });
    const move = (samples: Array<ReturnType<typeof sample>>) => {
      const event = Object.assign(new Event("pointermove"), {
        pointerId: 1, pointerType: "mouse", button: -1, buttons: 0, getCoalescedEvents: () => samples,
        movementX: samples.reduce((sum, entry) => sum + entry.movementX, 0), movementY: samples.reduce((sum, entry) => sum + entry.movementY, 0),
      });
      canvas.dispatchEvent(event);
    };
    // As headed Chrome sends it for a press near the right edge: the warp to the window's centre, then the hand's steps.
    lock(5000);
    move([sample(-466, 127, 5001), sample(6, 2, 5008), sample(6, 2, 5016)]);
    expect(moved()).toEqual([[12, -4]]);
    // Made as the mouse locked, but only heard of much later; an event may name no samples.
    lock(9000);
    mouse("pointermove", 0, 0, { movementX: -740, movementY: -400, timeStamp: 8990 });
    expect(moved()).toEqual([]);
    // A fast flick is real, both as many samples around the lock and as one long sample later.
    lock(12_000);
    move(Array.from({ length: 10 }, (_, index) => sample(60, 0, 12_000 + index)));
    move([sample(400, 0, 12_500)]);
    expect(moved()).toEqual([[1000, 0]]);
  });

  it("keeps the press that locked the mouse when the browser takes its capture away", () => {
    let locking = true;
    const { mouse, drain } = fixture({ locksMouse: () => locking });
    mouse("pointerdown", 10, 10, { buttons: 1 });
    mouse("lostpointercapture", 10, 10);
    mouse("pointerup", 10, 10);
    expect(drain().map((event) => event.kind === "pointer" && event.phase)).toEqual(["down", "up"]);
    locking = false;
    mouse("pointerdown", 10, 10, { buttons: 1 });
    mouse("lostpointercapture", 10, 10);
    expect(drain().map((event) => event.kind === "pointer" && event.phase)).toEqual(["down", "cancel"]);
  });

  it("drops what the mouse moved before input was taken away, and lets the lock go", () => {
    const { mouse, setLocked, handle, drain } = fixture();
    setLocked(true);
    drain();
    mouse("pointermove", 0, 0, { movementX: 25, movementY: 0 });
    handle.setSuppressed(true);
    mouse("pointermove", 50, 0);
    mouse("pointermove", 80, 0);
    expect(document.pointerLockElement).toBeNull();
    expect(drain()).toEqual([{ kind: "mouseLock", tick: 0, locked: false }]);
  });
});
