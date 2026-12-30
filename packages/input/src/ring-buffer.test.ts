import { describe, expect, it } from "vitest";
import { InputResolver } from "./resolver";
import {
  InputRingBuffer,
  decodeInputEvents,
  encodeInputEvents,
  isInputReleaseEvent,
  type RawInputEvent,
} from "./ring-buffer";

describe("input ring buffer", () => {
  it("round-trips large controllers and UTF-8 identifiers without truncation", () => {
    const events: RawInputEvent[] = [
      { kind: "gamepad", tick: 1, gamepadIndex: 0,
        axes: [0.5, -0.25, 0, 1, -1, 0.75], buttons: Array.from({ length: 32 }, (_, i) => i % 2) },
      { kind: "touchAxis", tick: 2, controlId: "操縦".repeat(90), value: 0.5 },
      { kind: "key", tick: 3, code: "KeyW", phase: "down" },
    ];
    expect(decodeInputEvents(encodeInputEvents(events))).toEqual(events);
    expect(decodeInputEvents(encodeInputEvents([events[0]!]))).toEqual([events[0]]);
  });

  it("round-trips tick-stamped raw events", () => {
    const events: RawInputEvent[] = [
      {
        kind: "pointer",
        tick: 3,
        pointerId: 1,
        phase: "down",
        x: 10,
        y: 20,
        button: 0,
      },
      { kind: "key", tick: 3, code: "KeyW", phase: "down" },
      {
        kind: "gamepad",
        tick: 4,
        gamepadIndex: 0,
        axes: [0.5, -0.25, 0, 0],
        buttons: [1, 0, 0, 0],
      },
      { kind: "gamepadDisconnect", tick: 5, gamepadIndex: 3 },
      { kind: "touchAxis", tick: 5, controlId: "stick-x", value: 0.5 },
    ];
    const bytes = encodeInputEvents(events);
    expect(decodeInputEvents(bytes)).toEqual(events);
  });

  it("keeps pointer ids above 16 bits distinct and a hover move's button -1", () => {
    const pointer = (pointerId: number, phase: "down" | "move", button: number): RawInputEvent =>
      ({ kind: "pointer", tick: 1, pointerId, phase, x: 1, y: 2, button });
    const events = [pointer(70000, "down", 0), pointer(1, "down", 0), pointer(65537, "down", 0), pointer(1, "move", -1)];
    expect(decodeInputEvents(encodeInputEvents(events))).toEqual(events);
  });

  it("round-trips a motion sample, including a released one with no reading", () => {
    const sample: RawInputEvent = {
      kind: "motion", tick: 4, beta: -45, gamma: 12.5, screenAngle: 90, accelerationX: 0.5, accelerationY: -1, accelerationZ: 9.75,
      peakAcceleration: 14, rotationX: 30, rotationY: -60, rotationZ: 0.25,
    };
    const released: RawInputEvent = { ...sample, beta: Number.NaN, gamma: Number.NaN };
    expect(decodeInputEvents(encodeInputEvents([sample, released]))).toEqual([sample, released]);
  });

  it("round-trips the pointer type and pressure, and leaves them out when not given", () => {
    const events: RawInputEvent[] = [
      { kind: "pointer", tick: 1, pointerId: 7, phase: "down", x: 1, y: 2, button: 0, pointerType: "pen", pressure: 0.25 },
      { kind: "pointer", tick: 1, pointerId: 8, phase: "down", x: 3, y: 4, button: 0, pointerType: "touch", pressure: 0 },
      { kind: "pointer", tick: 1, pointerId: 1, phase: "move", x: 5, y: 6, button: -1, pointerType: "mouse" },
      { kind: "pointer", tick: 1, pointerId: 2, phase: "up", x: 7, y: 8, button: 0 },
    ];
    expect(decodeInputEvents(encodeInputEvents(events))).toEqual(events);
  });
});

describe("input ring buffer overflow", () => {
  const pad = (axis: number, button = 0): RawInputEvent =>
    ({ kind: "gamepad", tick: 2, gamepadIndex: 0, axes: [axis], buttons: [button] });
  const move = (x: number): RawInputEvent =>
    ({ kind: "pointer", tick: 2, pointerId: 1, phase: "move", x, y: 0, button: -1 });

  it("delivers a key release queued ahead of hundreds of samples and keeps the latest sample", () => {
    const resolver = new InputResolver({
      actions: [{ name: "Forward", bindings: [{ device: "key", code: "KeyW" }] }],
      axes: [{ name: "Steer", bindings: [{ device: "gamepadAxis", code: "0:0" }] }],
    });
    const ring = new InputRingBuffer(512);
    ring.push({ kind: "key", tick: 1, code: "KeyW", phase: "down" });
    expect(resolver.resolve(ring.drain()).actions.Forward.held).toBe(true);
    ring.push({ kind: "key", tick: 2, code: "KeyW", phase: "up" });
    for (let i = 0; i < 600; i++) {
      ring.push(pad(0.6 + (i % 3) / 10));
      ring.push(move(i));
    }
    const state = resolver.resolve(ring.drain());
    expect(state.actions.Forward).toEqual({ held: false, pressed: false, released: true });
    expect(state.axes.Steer).toBeCloseTo(0.8);
    expect(state.cursor.x).toBe(599);
  });

  it("coalesces by the controls queued after a drain, not the ones drained", () => {
    const axis = (value: number): RawInputEvent => ({ kind: "touchAxis", tick: 2, controlId: "stick", value });
    const ring = new InputRingBuffer(2);
    for (const value of [0.6, 0.7, 0.8]) ring.push(axis(value));
    expect(ring.drain()).toEqual([axis(0.7), axis(0.8)]);
    for (const x of [1, 2, 3]) ring.push(move(x));
    expect(ring.drain()).toEqual([move(2), move(3)]);
  });

  it("keeps a gamepad button tap while coalescing the samples around it", () => {
    const resolver = new InputResolver({ actions: [{ name: "Jump", bindings: [{ device: "gamepadButton", code: "0:0" }] }], axes: [] });
    const ring = new InputRingBuffer(4);
    for (let i = 0; i < 10; i++) ring.push(pad(i / 100));
    ring.push(pad(0, 1));
    for (let i = 0; i < 10; i++) ring.push(pad(i / 100));
    expect(resolver.resolve(ring.drain()).actions.Jump).toEqual({ held: false, pressed: true, released: true });
  });

  it.each([
    ["every control at the same level", [0.2, 0.7], [0, 1], [0.3, 0.9], [0, 0.8], true],
    ["an axis crossing 0.5", [0.2, 0.7], [0, 1], [0.6, 0.7], [0, 1], false],
    ["a button leaving rest", [0.2, 0.7], [0, 1], [0.2, 0.7], [0.1, 1], false],
    ["one axis more", [0.2], [0], [0.2, 0], [0], false],
    ["one button more, same axes", [0.2], [0], [0.2], [0, 0], false],
  ])("coalesces a full queue's gamepad sample only when the next one keeps its edges: %s", (_name, axes, buttons, nextAxes, nextButtons, coalesced) => {
    const first: RawInputEvent = { kind: "gamepad", tick: 1, gamepadIndex: 0, axes, buttons };
    const next: RawInputEvent = { kind: "gamepad", tick: 2, gamepadIndex: 0, axes: nextAxes, buttons: nextButtons };
    const ring = new InputRingBuffer(1);
    ring.push(first);
    ring.push(next);
    expect(ring.drain()).toEqual(coalesced ? [next] : [first, next]);
  });

  it("grows for press and release edges, then drops the oldest presses before any release", () => {
    const key = (code: string, phase: "down" | "up"): RawInputEvent => ({ kind: "key", tick: 1, code, phase });
    const ring = new InputRingBuffer(2);
    for (const code of ["KeyA", "KeyB", "KeyC", "KeyD", "KeyE", "KeyF", "KeyG", "KeyH"]) ring.push(key(code, "down"));
    for (const code of ["KeyA", "KeyB", "KeyC"]) ring.push(key(code, "up"));
    expect(ring.drain().map(event => event.kind === "key" ? `${event.phase} ${event.code}` : "")).toEqual([
      "down KeyD", "down KeyE", "down KeyF", "down KeyG", "down KeyH", "up KeyA", "up KeyB", "up KeyC",
    ]);
  });

  it("never drops a pad's newest sample from an overflowing queue, dropping the oldest press instead", () => {
    const key = (code: string): RawInputEvent => ({ kind: "key", tick: 1, code, phase: "down" });
    const ring = new InputRingBuffer(1);
    // The stick is back to rest while a button stays held: not a release, and the pad's newest state.
    ring.push(pad(0, 1));
    for (const code of ["KeyA", "KeyB", "KeyC", "KeyD"]) ring.push(key(code));
    expect(ring.drain()).toEqual([pad(0, 1), key("KeyB"), key("KeyC"), key("KeyD")]);
  });

  it("lets a pad's new sample replace its older one in a queue of releases, rather than dropping it", () => {
    const up = (code: string): RawInputEvent => ({ kind: "key", tick: 1, code, phase: "up" });
    const ring = new InputRingBuffer(1);
    ring.push(pad(0.9, 1));
    for (const code of ["KeyA", "KeyB", "KeyC"]) ring.push(up(code));
    ring.push(pad(0.3, 1));
    expect(ring.drain()).toEqual([up("KeyA"), up("KeyB"), up("KeyC"), pad(0.3, 1)]);
    for (const code of ["KeyA", "KeyB", "KeyC", "KeyD"]) ring.push(up(code));
    ring.push(pad(0.3, 1));
    expect(ring.drain()).toEqual([up("KeyA"), up("KeyB"), up("KeyC"), up("KeyD"), pad(0.3, 1)]);
  });

  it("keeps every release in a full queue of releases, dropping only a repeated one", () => {
    const ring = new InputRingBuffer(1);
    for (const code of ["KeyA", "KeyB", "KeyC", "KeyD", "KeyE", "KeyA"]) ring.push({ kind: "key", tick: 1, code, phase: "up" });
    expect(ring.drain().map(event => event.kind === "key" ? event.code : "")).toEqual([
      "KeyB", "KeyC", "KeyD", "KeyE", "KeyA",
    ]);
  });

  it("round-trips a key and a pad let go for the game, and counts both as releases", () => {
    const events: RawInputEvent[] = [
      { kind: "key", tick: 1, code: "Space", phase: "cancel" },
      { kind: "gamepad", tick: 1, gamepadIndex: 0, axes: [0], buttons: [0, 0], cancelled: true },
      { kind: "gamepad", tick: 2, gamepadIndex: 1, axes: [], buttons: [0] },
    ];
    expect(decodeInputEvents(encodeInputEvents(events))).toEqual(events);
    expect(events.map(isInputReleaseEvent)).toEqual([true, true, true]);
  });

  it("round-trips the mouse's movement and lock", () => {
    const events: RawInputEvent[] = [
      { kind: "mouseMove", tick: 7, dx: -12.5, dy: 340 },
      { kind: "mouseLock", tick: 7, locked: true },
      { kind: "mouseLock", tick: 8, locked: false },
      { kind: "key", tick: 8, code: "KeyW", phase: "down" },
    ];
    expect(decodeInputEvents(encodeInputEvents(events))).toEqual(events);
  });

  it("adds queued mouse movements up in one event, loses none of an overflowing queue, and starts again once drained", () => {
    const move = (dx: number, dy: number): RawInputEvent => ({ kind: "mouseMove", tick: 1, dx, dy });
    const ring = new InputRingBuffer(1);
    const first = move(3, 1);
    ring.push(first);
    for (const code of ["KeyA", "KeyB", "KeyC", "KeyD", "KeyE"]) ring.push({ kind: "key", tick: 1, code, phase: "down" });
    ring.push(move(4, -6));
    const drained = ring.drain();
    expect(drained.filter((event) => event.kind === "mouseMove")).toEqual([move(7, -5)]);
    // The caller's own event is left as it was.
    expect(first).toEqual(move(3, 1));
    ring.push(move(1, 1));
    expect(ring.drain()).toEqual([move(1, 1)]);
    // The first movement joins a queue full of releases.
    for (const code of ["KeyA", "KeyB", "KeyC", "KeyD"]) ring.push({ kind: "key", tick: 1, code, phase: "up" });
    ring.push(move(2, 0));
    expect(ring.drain()).toHaveLength(5);
  });
});
