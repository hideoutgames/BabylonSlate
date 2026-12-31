import { HeldUntilReleased } from "@haptic/core";
import type { PointerKind, RawInputEvent } from "./ring-buffer";

/** A deviation at or below this counts as at rest when deciding whether a held pad control was let go. */
export const PAD_REST = 0.01;
/** A stick blocked at a boundary also comes back once it moves this far from where it was held. */
export const PAD_AXIS_FRESH = 0.25;

/** What a resolver holds as of its last tick (`InputResolver.heldControls`): the controls a gate releases or blocks. */
export interface HeldControls {
  /** Held key codes. */
  keys: readonly string[];
  /** Pointers holding a button, with the buttons, the kind, and where a cancel puts them. */
  pointers: ReadonlyArray<{ pointerId: number; buttons: readonly number[]; pointerType: PointerKind; x: number; y: number }>;
  /** Connected pads by index. */
  pads: readonly number[];
  /** Pressed pad buttons as `${pad}:${index}`. */
  padButtons: readonly string[];
  /** Pad axes off rest (above `PAD_REST`) as `${pad}:${index}` and value. */
  padAxes: ReadonlyArray<readonly [string, number]>;
  /** On-screen control axes (2D Joysticks) off zero. */
  touchAxes: readonly string[];
  /** Whether a device motion reading is in. */
  motion: boolean;
}

type GamepadEvent = Extract<RawInputEvent, { kind: "gamepad" }>;

const NO_EVENTS: readonly RawInputEvent[] = Object.freeze([]);

/** No reading: the motion sample that leaves tilt, acceleration and rotation at rest (`MotionInput.apply`). */
const NO_MOTION: RawInputEvent = Object.freeze({
  kind: "motion", tick: 0, beta: Number.NaN, gamma: Number.NaN, screenAngle: 0,
  accelerationX: 0, accelerationY: 0, accelerationZ: 0, peakAcceleration: 0, rotationX: 0, rotationY: 0, rotationZ: 0,
});

function padControl(key: string): { pad: number; index: number } {
  const [pad, index] = key.split(":").map(Number);
  return { pad: pad!, index: index! };
}

/**
 * The raw input one side of an input boundary receives, for a resolver of its own: the Scene's side of the input mode
 * (Set Input Mode). Silenced, the side gets a release for everything its resolver holds (keys up, pointers cancelled,
 * pads, on-screen sticks and motion at rest) and then nothing. Given input back, every control the device holds then
 * stays away from it until released, as if never pressed: no press, no hold and no release reach it, so a pointer held
 * across never starts a touch or a gesture and the side sees each control only from its next fresh press. Pad
 * connections reach it as they stand then, not as the history it missed.
 */
export class InputSideGate {
  private silenced = false;
  private readonly keys = new HeldUntilReleased<string>();
  /** Blocked pointers and the buttons each still holds; it comes back when none is left (or it is cancelled). */
  private readonly pointers = new Map<number, Set<number>>();
  /** Blocked pad buttons by pad: they come back once at rest. */
  private readonly padButtons = new Map<number, Set<number>>();
  /** Blocked pad axes by pad, with where each was held: back once at rest or moved `PAD_AXIS_FRESH` from there. */
  private readonly padAxes = new Map<number, Map<number, number>>();
  private readonly touchAxes = new Set<string>();

  /** Whether the side receives no input now. */
  get isSilenced(): boolean {
    return this.silenced;
  }

  /** Whether a control the side regained input over is still kept from it. */
  get blocking(): boolean {
    return this.keys.size > 0 || this.pointers.size > 0 || this.padButtons.size > 0 || this.padAxes.size > 0 || this.touchAxes.size > 0;
  }

  /** The side stops receiving input: the events that release what `sideHeld` (its own resolver's state) holds. */
  silence(sideHeld: HeldControls): readonly RawInputEvent[] {
    this.silenced = true;
    this.clearBlocks();
    const events: RawInputEvent[] = [];
    for (const code of sideHeld.keys) events.push({ kind: "key", tick: 0, code, phase: "up" });
    for (const { pointerId, pointerType, x, y } of sideHeld.pointers) {
      events.push({ kind: "pointer", tick: 0, pointerId, phase: "cancel", x, y, button: 0, pointerType });
    }
    // A sample is the pad's whole state: an empty one rests every control and keeps the pad connected.
    for (const gamepadIndex of sideHeld.pads) events.push({ kind: "gamepad", tick: 0, gamepadIndex, axes: [], buttons: [] });
    for (const controlId of sideHeld.touchAxes) events.push({ kind: "touchAxis", tick: 0, controlId, value: 0 });
    if (sideHeld.motion) events.push(NO_MOTION);
    return events;
  }

  /**
   * The side receives input again: everything `deviceHeld` (the device's state, from the resolver that heard every
   * event) holds stays away until released. Returns the pad connections the side missed, as they stand now: a pad
   * connected meanwhile connects (at rest), one gone meanwhile disconnects.
   */
  restore(deviceHeld: HeldControls, sideHeld: HeldControls): readonly RawInputEvent[] {
    this.silenced = false;
    this.clearBlocks();
    this.keys.blockHeld(deviceHeld.keys);
    for (const { pointerId, buttons } of deviceHeld.pointers) this.pointers.set(pointerId, new Set(buttons));
    for (const key of deviceHeld.padButtons) {
      const { pad, index } = padControl(key);
      let buttons = this.padButtons.get(pad);
      if (!buttons) this.padButtons.set(pad, buttons = new Set());
      buttons.add(index);
    }
    for (const [key, value] of deviceHeld.padAxes) {
      const { pad, index } = padControl(key);
      let axes = this.padAxes.get(pad);
      if (!axes) this.padAxes.set(pad, axes = new Map());
      axes.set(index, value);
    }
    for (const controlId of deviceHeld.touchAxes) this.touchAxes.add(controlId);
    const events: RawInputEvent[] = [];
    for (const gamepadIndex of deviceHeld.pads) {
      if (!sideHeld.pads.includes(gamepadIndex)) events.push({ kind: "gamepad", tick: 0, gamepadIndex, axes: [], buttons: [] });
    }
    for (const gamepadIndex of sideHeld.pads) {
      if (!deviceHeld.pads.includes(gamepadIndex)) events.push({ kind: "gamepadDisconnect", tick: 0, gamepadIndex });
    }
    return events;
  }

  /** Forgets every block (the resolvers were reset); a silenced side stays silenced. */
  reset(): void {
    this.clearBlocks();
  }

  /** This tick's events as the side receives them: none while silenced, and none from a blocked control. */
  filter(events: readonly RawInputEvent[]): readonly RawInputEvent[] {
    if (this.silenced) return NO_EVENTS;
    if (!this.blocking) return events;
    const out: RawInputEvent[] = [];
    for (const event of events) {
      const passed = this.pass(event);
      if (passed) out.push(passed);
    }
    return out;
  }

  /** The event as the side receives it, or null when a blocked control's. Lets go of a control as it is released. */
  private pass(event: RawInputEvent): RawInputEvent | null {
    switch (event.kind) {
      case "key":
        if (!this.keys.has(event.code)) return event;
        if (event.phase !== "down") this.keys.delete(event.code);
        return null;
      case "pointer": {
        const buttons = this.pointers.get(event.pointerId);
        if (!buttons) return event;
        if (event.phase === "down") buttons.add(event.button);
        else if (event.phase === "up") {
          // pointerup only fires once no buttons remain; an up for a button never seen held ends them all.
          if (!buttons.delete(event.button)) buttons.clear();
        } else if (event.phase === "cancel") buttons.clear();
        if (buttons.size === 0 && event.phase !== "move") this.pointers.delete(event.pointerId);
        // A mouse held across still moves the cursor, as a hover: the side never saw its press.
        return event.phase === "move" && (event.pointerType ?? "mouse") === "mouse" ? event : null;
      }
      case "gamepad":
        return this.passGamepad(event);
      case "gamepadDisconnect":
        this.padButtons.delete(event.gamepadIndex);
        this.padAxes.delete(event.gamepadIndex);
        return event;
      case "touchAxis":
        if (!this.touchAxes.has(event.controlId)) return event;
        if (event.value === 0) this.touchAxes.delete(event.controlId);
        return null;
      default:
        return event;
    }
  }

  /** The sample with each blocked control at rest; a control at rest (or a stick moved on) comes back. */
  private passGamepad(event: GamepadEvent): GamepadEvent {
    const pad = event.gamepadIndex;
    const buttons = this.padButtons.get(pad);
    const axes = this.padAxes.get(pad);
    if (!buttons && !axes) return event;
    const sample = { ...event, buttons: [...event.buttons], axes: [...event.axes] };
    if (buttons) {
      for (const index of buttons) {
        const value = sample.buttons[index] ?? 0;
        if (Math.abs(value) <= PAD_REST) buttons.delete(index);
        else sample.buttons[index] = 0;
      }
      if (buttons.size === 0) this.padButtons.delete(pad);
    }
    if (axes) {
      for (const [index, heldAt] of axes) {
        const value = sample.axes[index] ?? 0;
        // A stick worn off centre must not stay away for good: moving on from where it was held counts as fresh.
        if (Math.abs(value) <= PAD_REST || Math.abs(value - heldAt) > PAD_AXIS_FRESH) axes.delete(index);
        else sample.axes[index] = 0;
      }
      if (axes.size === 0) this.padAxes.delete(pad);
    }
    return sample;
  }

  private clearBlocks(): void {
    this.keys.clear();
    this.pointers.clear();
    this.padButtons.clear();
    this.padAxes.clear();
    this.touchAxes.clear();
  }
}
