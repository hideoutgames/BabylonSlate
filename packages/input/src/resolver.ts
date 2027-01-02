import {
  INPUT_GAMEPAD_TRIGGER_AXES,
  inputControlFromKey,
  inputKeyFromControl,
  type InputKey,
  type InputTypeValue,
  type InputValueState,
  type DeviceMotionState,
  type TouchInput,
  type TouchType,
} from "@haptic/core";
import { inputMappingKey } from "./input-assets";
import { cancelsControl, type PointerKind, type RawInputEvent } from "./ring-buffer";
import { GestureRecognizer, TOUCH_PULSE_GESTURES } from "./gestures";
import { MOTION_CODES, MotionInput } from "./motion";
import { PAD_REST, type HeldControls } from "./input-side-gate";

/** Recognized controls that last one tick. */
const PULSE_CODES: readonly string[] = [...TOUCH_PULSE_GESTURES, MOTION_CODES.shake];
/** A pad that never reported a control has no keys. */
const NO_PAD_KEYS: readonly string[] = [];
import { InputBindingProfile } from "./input-bindings";
import { mappingsUseMouseAxis } from "./mappings";
import type {
  ActionBinding,
  ActionMapping,
  AxisBinding,
  AxisMapping,
  BindingModifiers,
  InputMappings,
} from "./mappings";

export interface ActionState {
  pressed: boolean;
  released: boolean;
  held: boolean;
}

export interface Axis2DValue {
  x: number;
  y: number;
}

export interface GamepadConnectionEvent {
  gamepadIndex: number;
  connected: boolean;
}

export interface ResolvedInputTick {
  inputs: Record<string, InputValueState>;
  /** Physical rising edges in delivery order; analog controls cross 0.5. */
  pressedKeys: InputKey[];
  actions: Record<string, ActionState>;
  axes: Record<string, number>;
  axes2D: Record<string, Axis2DValue>;
  gamepadConnections: GamepadConnectionEvent[];
  /** Primary pointer / mouse in canvas CSS pixels. XY sticks after release. */
  cursor: { x: number; y: number; pressed: boolean };
  /** Every contact down during this tick in Finger order, including those lifted this tick. */
  touches: TouchInput[];
  /** Began, Moved (one per contact per tick) and Ended or Cancelled records in input order. */
  touchEvents: TouchInput[];
  deviceMotion: DeviceMotionState;
  /** Whether the mouse is locked to the game view. */
  mouseLocked: boolean;
}

/** A pointer holding its primary button: a finger, a pen tip or the left mouse button. */
interface Contact {
  /** Live state; copied whenever it leaves the resolver. */
  touch: TouchInput;
  /** Position at the start of this tick, or at the press. */
  baseX: number;
  baseY: number;
  /** This tick's Moved record, updated in place by later moves in the tick. */
  moved: TouchInput | null;
}

interface ModifierState {
  shift: boolean;
  ctrl: boolean;
  alt: boolean;
  meta: boolean;
}

interface ResolverInternals {
  heldKeys: Set<string>;
  heldPointerButtons: Set<number>;
  pointerButtons: Map<number, Set<number>>;
  heldGamepadButtons: Set<string>;
  gamepadAxes: Map<string, number>;
  touchAxes: Map<string, number>;
  connectedPads: Set<number>;
  modifiers: ModifierState;
  previousHeldActions: Set<string>;
  cursor: { x: number; y: number; pressed: boolean };
  primaryPointerId: number | null;
  /** Live contacts by pointer id. */
  contacts: Map<number, Contact>;
  /** Contacts lifted this tick; their fingers stay taken until the next tick. */
  liftedContacts: Contact[];
  /** This tick's gesture and motion values by `touch` binding code. */
  recognizedValues: Map<string, number>;
  /** How far the mouse moved this tick, by `mouseAxis` binding code. */
  mouseMovement: { x: number; y: number };
  mouseLocked: boolean;
}

function modifiersMatch(
  required: BindingModifiers | undefined,
  state: ModifierState,
): boolean {
  if (!required) return true;
  if (required.shift === true && !state.shift) return false;
  if (required.ctrl === true && !state.ctrl) return false;
  if (required.alt === true && !state.alt) return false;
  if (required.meta === true && !state.meta) return false;
  return true;
}

const MODIFIER_BITS = { shift: 1, ctrl: 2, alt: 4, meta: 8 } as const;

function modifierMask(modifiers: BindingModifiers | ModifierState | undefined): number {
  if (!modifiers) return 0;
  return (modifiers.shift === true ? MODIFIER_BITS.shift : 0)
    | (modifiers.ctrl === true ? MODIFIER_BITS.ctrl : 0)
    | (modifiers.alt === true ? MODIFIER_BITS.alt : 0)
    | (modifiers.meta === true ? MODIFIER_BITS.meta : 0);
}

const isTriggerAxis = (axis: number): boolean => INPUT_GAMEPAD_TRIGGER_AXES.some(([trigger]) => trigger === axis);

function controlKey(binding: ActionBinding | AxisBinding): string {
  return `${binding.device}:${binding.code}`;
}

/** A dead zone remapped so the value runs on from 0 at its edge: `magnitude` in [0, 1] → [0, 1]. */
function deadZoneMagnitude(magnitude: number, deadZone: number): number {
  if (magnitude < deadZone) return 0;
  if (deadZone > 0 && deadZone < 1) return (magnitude - deadZone) / (1 - deadZone);
  return magnitude;
}

/** Invert, Scale and Sensitivity: what a binding does after its dead zone. */
function applyAxisTuning(value: number, binding: AxisBinding): number {
  let tuned = binding.invert ? -value : value;
  tuned *= binding.scale ?? 1;
  tuned *= binding.sensitivity ?? 1;
  return tuned;
}

function applyAxisShape(raw: number, binding: AxisBinding): number {
  // Per axis: the live range is remapped onto [-1, 1] so a stick resting at the
  // dead-zone edge does not produce a sudden jump.
  return applyAxisTuning(Math.sign(raw) * deadZoneMagnitude(Math.abs(raw), binding.deadZone ?? 0), binding);
}

/**
 * Bindings that read the two axes of one gamepad stick (`pad:2n` and `pad:2n+1`) onto X and Y of a 2D axis: each
 * binding's index in `mapping.bindings` → its partner's index, both ways. Such a pair takes a radial dead zone.
 */
function stickPairs(mapping: AxisMapping): Map<number, number> {
  const pairs = new Map<number, number>();
  if (mapping.kind !== "2d") return pairs;
  const byStick = new Map<string, { x: number[]; y: number[] }>();
  mapping.bindings.forEach((binding, index) => {
    if (binding.device !== "gamepadAxis" || !binding.code) return;
    const [pad, axis] = binding.code.split(":").map(Number);
    if (!Number.isInteger(pad) || !Number.isInteger(axis)) return;
    // The triggers are no stick: each has a dead zone of its own.
    if (isTriggerAxis(axis!)) return;
    const stick = `${pad}:${Math.floor(axis! / 2)}`;
    const entry = byStick.get(stick) ?? { x: [], y: [] };
    (binding.component === "y" ? entry.y : entry.x).push(index);
    byStick.set(stick, entry);
  });
  for (const { x, y } of byStick.values()) {
    // Exactly one binding per direction, on the stick's two different axes.
    if (x.length !== 1 || y.length !== 1) continue;
    if (mapping.bindings[x[0]!]!.code === mapping.bindings[y[0]!]!.code) continue;
    pairs.set(x[0]!, y[0]!);
    pairs.set(y[0]!, x[0]!);
  }
  return pairs;
}

/** Length clamp for a 2D value: a diagonal is as long as a straight push. */
function clampLength(value: Axis2DValue): void {
  const length = Math.hypot(value.x, value.y);
  if (length > 1) {
    value.x /= length;
    value.y /= length;
  }
}

function actionBindingHeld(
  binding: ActionBinding,
  state: ResolverInternals,
): boolean {
  if (!binding.code) return false;
  if (!modifiersMatch(binding.modifiers, state.modifiers)) return false;
  switch (binding.device) {
    case "key":
      return state.heldKeys.has(binding.code);
    case "mouseButton":
      return state.heldPointerButtons.has(Number(binding.code));
    case "gamepadButton":
      return state.heldGamepadButtons.has(binding.code);
    case "touch":
      return touchControlValue(state, binding.code) > 0.5;
    case "gamepadAxis":
      return Math.abs(state.gamepadAxes.get(binding.code) ?? 0) > 0.5;
    default:
      return false;
  }
}

function axisBindingValue(
  binding: AxisBinding,
  state: ResolverInternals,
): number {
  if (!binding.code) return 0;
  if (!modifiersMatch(binding.modifiers, state.modifiers)) return 0;
  switch (binding.device) {
    case "key":
    case "mouseButton":
    case "gamepadButton": {
      const held = actionBindingHeld(
        {
          device: binding.device,
          code: binding.code,
          modifiers: binding.modifiers,
        },
        state,
      );
      if (!held) return 0;
      return applyAxisShape(binding.digitalValue ?? 1, binding);
    }
    case "touch": {
      const raw = touchControlValue(state, binding.code);
      return applyAxisShape(raw, binding);
    }
    case "gamepadAxis": {
      const raw = state.gamepadAxes.get(binding.code) ?? 0;
      return applyAxisShape(raw, binding);
    }
    case "mouseAxis": {
      // A distance, not a deflection: it has no dead zone.
      const raw = binding.code === "y" ? state.mouseMovement.y : binding.code === "x" ? state.mouseMovement.x : 0;
      return raw === 0 ? 0 : applyAxisTuning(raw, binding);
    }
    default:
      return 0;
  }
}

const TOUCH_TYPE: Record<PointerKind, TouchType> = { mouse: "Mouse", touch: "Finger", pen: "Pen" };
const POINTER_KIND: Record<TouchType, PointerKind> = { Mouse: "mouse", Finger: "touch", Pen: "pen" };

/** A `touch` binding code: an on-screen control's axis, a gesture or device motion. */
function touchControlValue(state: ResolverInternals, code: string): number {
  // A released joystick axis stores 0; it must not hide a gesture with the same code.
  return (state.touchAxes.get(code) ?? 0) || (state.recognizedValues.get(code) ?? 0);
}

function copyTouch(touch: TouchInput): TouchInput {
  return {
    ...touch,
    Position: { ...touch.Position },
    Delta: { ...touch.Delta },
    Velocity: { ...touch.Velocity },
    StartPosition: { ...touch.StartPosition },
  };
}

/** Browsers report 0.5 while pressed on hardware without pressure; a missing value reads the same. */
function contactPressure(pressure: number | undefined, fallback: number): number {
  return typeof pressure === "number" && Number.isFinite(pressure)
    ? Math.min(1, Math.max(0, pressure))
    : fallback;
}

/** Whether every recognized control reads the same value from both maps. */
function sameRecognizedValues(a: ReadonlyMap<string, number>, b: ReadonlyMap<string, number>): boolean {
  if (a.size !== b.size) return false;
  for (const [code, value] of a) {
    if (!Object.is(b.get(code), value)) return false;
  }
  return true;
}

function sameMembers(a: ReadonlySet<number>, b: ReadonlySet<number>): boolean {
  if (a.size !== b.size) return false;
  for (const value of a) if (!b.has(value)) return false;
  return true;
}

function updateModifiers(state: ResolverInternals): void {
  const held = state.heldKeys;
  state.modifiers.shift = held.has("ShiftLeft") || held.has("ShiftRight");
  state.modifiers.ctrl = held.has("ControlLeft") || held.has("ControlRight");
  state.modifiers.alt = held.has("AltLeft") || held.has("AltRight");
  state.modifiers.meta = held.has("MetaLeft") || held.has("MetaRight");
}

/**
 * Stateful fold of raw tick-stamped events into per-tick action / axis values.
 * Pure with respect to the browser: feed it synthetic streams from the
 * deterministic harness (engineplan §11.1).
 */
export class InputResolver {
  private readonly state: ResolverInternals = {
    heldKeys: new Set(),
    heldPointerButtons: new Set(),
    pointerButtons: new Map(),
    heldGamepadButtons: new Set(),
    gamepadAxes: new Map(),
    touchAxes: new Map(),
    connectedPads: new Set(),
    modifiers: { shift: false, ctrl: false, alt: false, meta: false },
    previousHeldActions: new Set(),
    cursor: { x: 0, y: 0, pressed: false },
    primaryPointerId: null,
    contacts: new Map(),
    liftedContacts: [],
    recognizedValues: new Map(),
    mouseMovement: { x: 0, y: 0 },
    mouseLocked: false,
  };

  private readonly gestures = new GestureRecognizer();
  private readonly motion = new MotionInput();
  /** The tick being resolved, for touch velocities. */
  private tickSeconds = 0;
  private mappings: InputMappings;
  private inputStates: Record<string, InputValueState> = {};
  /** `mappingKeysShared` for the mappings object it was computed from; a binding change replaces that object. */
  private keysSharedFor: InputMappings | null = null;
  private keysShared = false;
  /** `modifiersUsed`, `pairs` and `mouseAxisUsed` for the mappings object they were computed from; a binding change replaces it. */
  private rulesFor: InputMappings | null = null;
  /** Every modifier some binding on a control requires, by `device:code`. */
  private modifiersUsed = new Map<string, number>();
  /** Each axis mapping's stick pairs (`stickPairs`), by mapping index. */
  private pairs: Array<Map<number, number>> = [];
  private mouseAxisUsed = false;
  /** A gamepad's `${pad}:${index}` control keys by index, made once per pad and index. */
  private readonly padKeys = new Map<number, string[]>();
  // Scratch `resolve` rewrites each tick; none of it leaves the resolver.
  private readonly heldNow = new Set<string>();
  private readonly heldByName = new Map<string, boolean>();
  private readonly axisValues: Axis2DValue[] = [];
  /** Each axis mapping's mouse movement, which adds to its clamped `axisValues`. */
  private readonly axisMovements: Axis2DValue[] = [];
  readonly bindings: InputBindingProfile;
  /** The resolver whose mappings, tilt calibration and view size this one follows (`follower`). */
  private source: InputResolver | null = null;
  private only: ReadonlySet<string> | null = null;

  constructor(mappings: InputMappings) {
    this.mappings = structuredClone(mappings);
    this.bindings = new InputBindingProfile(mappings, (current) => {
      this.mappings = current;
    });
  }

  /**
   * A resolver for one side of an input boundary, fed its own events: it reads `source`'s bindings (rebinding
   * included), tilt calibration and view size as of each tick it resolves, and keeps its own control state. With `only`,
   * the keys of some actions and axes (`inputMappingKey`), it resolves those and leaves every other out of its answer.
   */
  static follower(source: InputResolver, only?: readonly string[]): InputResolver {
    const follower = new InputResolver(source.mappings);
    follower.source = source;
    if (only) follower.only = new Set(only);
    return follower;
  }

  /** Whether this resolver leaves `mapping` out (`follower`'s `only`): a tick makes an object or more for each it resolves. */
  private leavesOut(mapping: ActionMapping | AxisMapping): boolean {
    return this.only !== null && !this.only.has(inputMappingKey(mapping));
  }

  /**
   * A follower that holds what this resolver holds as of its last tick, and hears its own events from there on. Gestures
   * in progress and the last motion reading stay behind.
   */
  fork(): InputResolver {
    const fork = InputResolver.follower(this);
    Object.assign(fork.state, structuredClone(this.state));
    fork.inputStates = structuredClone(this.inputStates);
    for (const [pad, keys] of this.padKeys) fork.padKeys.set(pad, [...keys]);
    return fork;
  }

  /** Clear physical/derived input without advancing time or changing binding overrides. */
  reset(): ResolvedInputTick {
    this.state.heldKeys.clear();
    this.state.heldPointerButtons.clear();
    this.state.pointerButtons.clear();
    this.state.heldGamepadButtons.clear();
    this.state.gamepadAxes.clear();
    this.state.touchAxes.clear();
    this.state.connectedPads.clear();
    this.state.previousHeldActions.clear();
    this.state.modifiers = { shift: false, ctrl: false, alt: false, meta: false };
    this.state.cursor.pressed = false;
    this.state.primaryPointerId = null;
    this.state.contacts.clear();
    this.state.liftedContacts.length = 0;
    this.state.recognizedValues.clear();
    this.state.mouseMovement = { x: 0, y: 0 };
    this.state.mouseLocked = false;
    this.gestures.reset();
    this.motion.reset();
    this.inputStates = {};
    return this.resolve([]);
  }

  /** Whether an Input Axis reads how far the mouse moves, with the bindings as they stand. */
  get usesMouseAxis(): boolean {
    this.refreshRules();
    return this.mouseAxisUsed;
  }

  /** Calibrate Tilt: the device's current pose becomes zero tilt. */
  calibrateTilt(): void {
    this.motion.calibrate();
  }

  /** The game view's CSS size, which two-finger drags are measured against. */
  setViewSize(width: number, height: number): void {
    this.gestures.setViewSize(width, height);
  }

  /** An on-screen control's raw value (a 2D Joystick axis) as of the last resolved tick; 0 when released. */
  touchAxis(controlId: string): number {
    return this.state.touchAxes.get(controlId) ?? 0;
  }

  /**
   * Apply one tick's events and return the resolved action / axis snapshot.
   * `deltaSeconds` is game time (Held Seconds); `inputSeconds`, real time for
   * human gestures and touch velocity, so time dilation does not change them.
   */
  resolve(
    events: readonly RawInputEvent[],
    deltaSeconds = 0,
    inputSeconds = deltaSeconds,
  ): ResolvedInputTick {
    if (this.source) {
      this.mappings = this.source.mappings;
      this.motion.followCalibration(this.source.motion);
      this.gestures.followViewSize(this.source.gestures);
    }
    const inputs: Record<string, InputValueState> = {};
    const pressedKeys: InputKey[] = [];
    const pressed = (
      device: Parameters<typeof inputKeyFromControl>[0],
      code: string,
    ) => {
      const key = inputKeyFromControl(device, code);
      if (key) pressedKeys.push(key);
    };
    const clamp = (value: number) => Math.max(-1, Math.min(1, value));
    /** The event being sampled lets go of its control for the game, not for the player. */
    let cancelling = false;
    const recordInput = (
      mapping: ActionMapping | AxisMapping,
      valueType: InputValueState["valueType"],
      value: InputValueState["value"],
    ) => {
      const key = inputMappingKey(mapping);
      const held =
        typeof value === "object" ? value.x !== 0 || value.y !== 0 : !!value;
      const previous = inputs[key] ?? this.inputStates[key];
      const accumulated = inputs[key];
      inputs[key] = {
        input: { Name: mapping.name, Asset: mapping.id ?? "" },
        valueType,
        value,
        ...(valueType !== "button" && held && typeof value !== "boolean" ? { activeValue: value }
          : accumulated?.activeValue !== undefined ? { activeValue: accumulated.activeValue } : {}),
        held,
        started: !!accumulated?.started || (held && !previous?.held),
        released: !!accumulated?.released || (!held && !!previous?.held),
        heldSeconds: held ? (previous?.held ? previous.heldSeconds : 0) : 0,
        // From the tick that started it to this one, which a tap within this tick has not reached.
        lastHeldSeconds:
          !held && previous?.held
            ? previous.heldSeconds + (accumulated?.started ? 0 : dt)
            : (previous?.lastHeldSeconds ?? 0),
        ...(accumulated?.cancelled || (cancelling && !held && previous?.held) ? { cancelled: true as const } : {}),
      };
    };
    const connections: GamepadConnectionEvent[] = [];
    const touchEvents: TouchInput[] = [];
    const dt = Number.isFinite(deltaSeconds) ? Math.max(0, deltaSeconds) : 0;
    const inputDt = Number.isFinite(inputSeconds) ? Math.max(0, inputSeconds) : 0;
    this.tickSeconds = inputDt;
    this.beginTouchTick();
    // Name lookups (`isActionHeld("Jump")`) cover every asset with that display
    // name; `inputs` keeps each asset's own state.
    const actions: Record<string, ActionState> = {};
    const heldNow = this.heldNow;
    heldNow.clear();
    for (const name of this.state.previousHeldActions) heldNow.add(name);
    const heldByName = this.heldByName;
    // Each axis mapping's clamped value at the latest sample; `axes` reuses it.
    // Every sample writes every entry before anything reads it.
    const axisValues = this.axisValues;
    while (axisValues.length < this.mappings.axes.length) axisValues.push({ x: 0, y: 0 });
    axisValues.length = this.mappings.axes.length;
    const axisMovements = this.axisMovements;
    while (axisMovements.length < axisValues.length) axisMovements.push({ x: 0, y: 0 });
    axisMovements.length = axisValues.length;
    // One pass reads every binding once and updates both per-asset `inputs` and
    // name-keyed `actions`.
    this.refreshRules();
    const modifiersUsed = this.modifiersUsed;
    let heldModifiers = 0;
    // A binding counts only if no held modifier it does not require is required by another binding on its control.
    const yields = (binding: ActionBinding | AxisBinding) =>
      heldModifiers !== 0 && (heldModifiers & (modifiersUsed.get(controlKey(binding)) ?? 0) & ~modifierMask(binding.modifiers)) !== 0;
    const sample = () => {
      heldModifiers = modifierMask(this.state.modifiers);
      heldByName.clear();
      for (const mapping of this.mappings.actions) {
        if (this.leavesOut(mapping)) continue;
        let held = false;
        for (const binding of mapping.bindings) {
          if (!yields(binding) && actionBindingHeld(binding, this.state)) {
            held = true;
            break;
          }
        }
        heldByName.set(mapping.name, heldByName.get(mapping.name) === true || held);
        recordInput(mapping, "button", held);
      }
      for (const [name, held] of heldByName) {
        const wasHeld = heldNow.has(name);
        const prior = actions[name];
        actions[name] = {
          held,
          pressed: (prior?.pressed ?? false) || (held && !wasHeld),
          released: (prior?.released ?? false) || (!held && wasHeld),
        };
        if (held) heldNow.add(name);
        else heldNow.delete(name);
      }
      this.mappings.axes.forEach((mapping, index) => {
        if (this.leavesOut(mapping)) return;
        const twoD = mapping.kind === "2d";
        const pairs = this.pairs[index]!;
        let x = 0;
        let y = 0;
        const moved = axisMovements[index]!;
        moved.x = 0;
        moved.y = 0;
        const bindings = mapping.bindings;
        for (let i = 0; i < bindings.length; i++) {
          const binding = bindings[i]!;
          const partner = pairs.get(i);
          if (partner !== undefined) {
            const other = bindings[partner]!;
            if (!yields(binding) && !yields(other)
              && modifiersMatch(binding.modifiers, this.state.modifiers) && modifiersMatch(other.modifiers, this.state.modifiers)) {
              // The pair is read once, at its X binding.
              if (binding.component === "y") continue;
              // One stick: the dead zone applies to its length, the larger of the two bindings' Dead Zones.
              const rawX = this.state.gamepadAxes.get(binding.code) ?? 0;
              const rawY = this.state.gamepadAxes.get(other.code) ?? 0;
              const length = Math.hypot(rawX, rawY);
              const live = deadZoneMagnitude(Math.min(1, length), Math.max(binding.deadZone ?? 0, other.deadZone ?? 0));
              const factor = length > 0 ? live / length : 0;
              x += applyAxisTuning(rawX * factor, binding);
              y += applyAxisTuning(rawY * factor, other);
              continue;
            }
          }
          if (yields(binding)) continue;
          const amount = axisBindingValue(binding, this.state);
          if (binding.device === "mouseAxis") {
            if (twoD && binding.component === "y") moved.y += amount;
            else moved.x += amount;
            continue;
          }
          if (twoD && binding.component === "y") y += amount;
          else x += amount;
        }
        const value = axisValues[index]!;
        if (twoD) {
          value.x = x;
          value.y = y;
          clampLength(value);
        } else {
          value.x = clamp(x);
          value.y = 0;
        }
        // The other controls clamp to a full deflection; how far the mouse moved is a distance, added whole.
        recordInput(mapping, twoD ? "2d" : "1d", twoD ? { x: value.x + moved.x, y: value.y + moved.y } : value.x + moved.x);
      });
    };

    // Pulse gestures last one tick. Releasing them before the first sample
    // lets a pulse on the very next tick start the input again.
    for (const code of PULSE_CODES) this.state.recognizedValues.delete(code);
    // With no events, the first sample would read what the last one reads
    // unless recognition changes a value, so it waits for that answer. Shared
    // keys fold again on every sample, so they always take both.
    const idle = events.length === 0 && !this.mappingKeysShared();
    // A mapping change can release an action before the first new event arrives.
    // Observe that boundary so a fresh press of the replacement key keeps its edge.
    if (!idle) sample();
    // Each event samples on its own so a press and release in one tick both
    // edge. An event that left every control `sample` reads unchanged (pointer
    // move, key repeat, steady stick) is skipped: a repeat sample rewrites the
    // same results unless mappings share an `inputs` key.
    let dirty = false;
    let keysShared: boolean | undefined;
    const movement = { x: 0, y: 0 };
    for (const event of events) {
      cancelling = cancelsControl(event);
      switch (event.kind) {
        case "key": {
          const down = event.phase === "down";
          const wasHeld = this.state.heldKeys.has(event.code);
          if (down && !wasHeld) pressed("key", event.code);
          if (down) this.state.heldKeys.add(event.code);
          else this.state.heldKeys.delete(event.code);
          if (down !== wasHeld) dirty = true;
          updateModifiers(this.state);
          break;
        }
        case "pointer": {
          const contacts = this.state.pointerButtons;
          // Only the first contact controls the cursor. Existing secondary
          // fingers stay secondary until lifted, even after the first lifts;
          // a new contact becomes primary whenever no primary contact is down.
          const primary = this.state.primaryPointerId;
          const primaryDown = primary !== null && contacts.has(primary);
          if (
            (contacts.size === 0 &&
              (event.phase === "down" || event.phase === "move")) ||
            (event.phase === "down" &&
              !primaryDown &&
              !contacts.has(event.pointerId))
          ) {
            this.state.primaryPointerId = event.pointerId;
          }
          if (event.phase === "down") {
            const buttons = contacts.get(event.pointerId) ?? new Set<number>();
            buttons.add(event.button);
            contacts.set(event.pointerId, buttons);
          } else if (event.phase === "cancel") {
            contacts.delete(event.pointerId);
          } else if (event.phase === "up") {
            const buttons = contacts.get(event.pointerId);
            // pointerup only fires once no buttons remain. An up for a button
            // this contact never pressed means a chord edge was missed.
            if (!buttons?.delete(event.button)) buttons?.clear();
            if (!buttons?.size) contacts.delete(event.pointerId);
          }
          if (event.pointerId === this.state.primaryPointerId) {
            this.state.cursor.x = event.x;
            this.state.cursor.y = event.y;
            if (
              event.phase === "down" &&
              !this.state.heldPointerButtons.has(event.button)
            )
              pressed("mouseButton", String(event.button));
            const heldButtons = new Set(contacts.get(event.pointerId));
            if (!sameMembers(this.state.heldPointerButtons, heldButtons))
              dirty = true;
            this.state.heldPointerButtons = heldButtons;
            this.state.cursor.pressed = this.state.heldPointerButtons.has(0);
            if (
              (event.phase === "up" || event.phase === "cancel") &&
              !contacts.has(event.pointerId)
            ) {
              this.state.primaryPointerId = null;
            }
          }
          this.trackContact(event, touchEvents);
          break;
        }
        case "gamepad": {
          const pad = event.gamepadIndex;
          if (!this.state.connectedPads.has(pad)) {
            this.state.connectedPads.add(pad);
            connections.push({ gamepadIndex: pad, connected: true });
          }
          for (let i = 0; i < event.buttons.length; i++) {
            const key = this.padKey(pad, i);
            if ((event.buttons[i] ?? 0) > 0.5) {
              if (!this.state.heldGamepadButtons.has(key)) {
                pressed("gamepadButton", key);
                dirty = true;
              }
              this.state.heldGamepadButtons.add(key);
            } else if (this.state.heldGamepadButtons.delete(key)) {
              dirty = true;
            }
          }
          for (let i = 0; i < event.axes.length; i++) {
            // Whatever a pad reports there, these two are its triggers.
            if (isTriggerAxis(i)) continue;
            const key = this.padKey(pad, i);
            const value = event.axes[i] ?? 0;
            const previous = this.state.gamepadAxes.get(key);
            if (Math.abs(value) > 0.5 && Math.abs(previous ?? 0) <= 0.5)
              pressed("gamepadAxis", key);
            if (!Object.is(previous, value)) dirty = true;
            this.state.gamepadAxes.set(key, value);
          }
          // A pulled trigger is one pressed key, its button's: no `pressed` here.
          for (const [axis, button] of INPUT_GAMEPAD_TRIGGER_AXES) {
            const key = this.padKey(pad, axis);
            const value = event.buttons[button] ?? 0;
            if (!Object.is(this.state.gamepadAxes.get(key) ?? 0, value)) dirty = true;
            this.state.gamepadAxes.set(key, value);
          }
          // A sample is the pad's whole state: controls it omits are at rest.
          // Every control key of this pad came from `padKey`, so its key list covers them.
          const keys = this.padKeys.get(pad) ?? NO_PAD_KEYS;
          for (let i = event.buttons.length; i < keys.length; i++) {
            if (this.state.heldGamepadButtons.delete(keys[i]!)) dirty = true;
          }
          for (let i = event.axes.length; i < keys.length; i++) {
            if (!isTriggerAxis(i) && this.state.gamepadAxes.delete(keys[i]!)) dirty = true;
          }
          break;
        }
        case "gamepadDisconnect": {
          const pad = event.gamepadIndex;
          if (!this.state.connectedPads.delete(pad)) break;
          connections.push({ gamepadIndex: pad, connected: false });
          // The pad's last sample must not keep actions held or sticks deflected.
          for (const key of this.padKeys.get(pad) ?? NO_PAD_KEYS) {
            if (this.state.heldGamepadButtons.delete(key)) dirty = true;
            if (this.state.gamepadAxes.delete(key)) dirty = true;
          }
          break;
        }
        case "touchAxis": {
          if (!Object.is(this.state.touchAxes.get(event.controlId), event.value))
            dirty = true;
          this.state.touchAxes.set(event.controlId, event.value);
          break;
        }
        case "motion":
          // Tilt and shake reach bindings with the gestures, after the event loop.
          this.motion.apply(event);
          break;
        case "mouseMove":
          // The tick's whole movement replaces the last tick's after the loop, as recognized values do.
          movement.x += event.dx;
          movement.y += event.dy;
          break;
        case "mouseLock":
          this.state.mouseLocked = event.locked;
          break;
        default:
          break;
      }
      if (dirty || (keysShared ??= this.mappingKeysShared())) {
        sample();
        dirty = false;
      }
    }

    cancelling = false;
    this.settleTouchVelocities();
    const touches = [...this.state.contacts.values(), ...this.state.liftedContacts]
      .map((contact) => copyTouch(contact.touch))
      .sort((a, b) => a.Finger - b.Finger);
    const recognized = this.gestures.step(touchEvents, touches, inputDt);
    for (const [code, value] of this.motion.step(inputDt)) recognized.set(code, value);
    // Recognition neither reads nor writes what `sample` does, so an idle
    // tick's first sample can run here, still reading the earlier values.
    const last = this.state.mouseMovement;
    if (idle && (last.x !== movement.x || last.y !== movement.y || !sameRecognizedValues(this.state.recognizedValues, recognized))) sample();
    this.state.recognizedValues = recognized;
    this.state.mouseMovement = movement;
    sample();
    const previousHeld = this.state.previousHeldActions;
    previousHeld.clear();
    for (const mapping of this.mappings.actions) {
      if (heldNow.has(mapping.name)) previousHeld.add(mapping.name);
    }

    // Assets sharing a display name add up like the bindings of one asset.
    const sums1D = new Map<string, number>();
    const sums2D = new Map<string, Axis2DValue>();
    const movements = new Map<string, Axis2DValue>();
    this.mappings.axes.forEach((mapping, index) => {
      if (this.leavesOut(mapping)) return;
      const value = axisValues[index]!;
      const moved = axisMovements[index]!;
      if (moved.x !== 0 || moved.y !== 0) {
        const total = movements.get(mapping.name) ?? { x: 0, y: 0 };
        movements.set(mapping.name, { x: total.x + moved.x, y: total.y + moved.y });
      }
      if (mapping.kind === "2d") {
        const sum = sums2D.get(mapping.name) ?? { x: 0, y: 0 };
        sums2D.set(mapping.name, { x: sum.x + value.x, y: sum.y + value.y });
      } else {
        sums1D.set(mapping.name, (sums1D.get(mapping.name) ?? 0) + value.x);
      }
    });
    const axes: Record<string, number> = {};
    const axes2D: Record<string, Axis2DValue> = {};
    for (const [name, sum] of sums2D) {
      clampLength(sum);
      const moved = movements.get(name);
      if (moved) {
        sum.x += moved.x;
        sum.y += moved.y;
      }
      axes2D[name] = sum;
      // A 2D axis is also readable as its magnitude for getAxis callers.
      axes[name] = Math.hypot(axes2D[name]!.x, axes2D[name]!.y);
    }
    for (const [name, sum] of sums1D) axes[name] = clamp(sum) + (movements.get(name)?.x ?? 0);

    for (const [key, value] of Object.entries(inputs)) {
      if (value.held && !value.started && this.inputStates[key]?.held)
        value.heldSeconds += dt;
    }
    this.inputStates = inputs;
    return {
      inputs,
      pressedKeys,
      actions,
      axes,
      axes2D,
      gamepadConnections: connections,
      cursor: { ...this.state.cursor },
      touches,
      touchEvents,
      deviceMotion: this.motion.state(),
      mouseLocked: this.state.mouseLocked,
    };
  }

  /** Free last tick's lifted fingers; live contacts start the tick unmoved. */
  private beginTouchTick(): void {
    this.state.liftedContacts.length = 0;
    for (const contact of this.state.contacts.values()) {
      const touch = contact.touch;
      contact.baseX = touch.Position.x;
      contact.baseY = touch.Position.y;
      contact.moved = null;
      touch.Delta = { x: 0, y: 0 };
      touch.Phase = "Stationary";
    }
  }

  /** Halfway between the last velocity and this tick's movement, so one uneven tick does not dominate. */
  private settleVelocity(contact: Contact): void {
    if (this.tickSeconds <= 0) return;
    const touch = contact.touch;
    touch.Velocity = {
      x: (touch.Velocity.x + touch.Delta.x / this.tickSeconds) / 2,
      y: (touch.Velocity.y + touch.Delta.y / this.tickSeconds) / 2,
    };
  }

  /** Live contacts take this tick's velocity; lifted ones took it as they lifted. */
  private settleTouchVelocities(): void {
    for (const contact of this.state.contacts.values()) {
      this.settleVelocity(contact);
      if (contact.moved) contact.moved.Velocity = { ...contact.touch.Velocity };
    }
  }

  private freeFinger(): number {
    const taken = new Set<number>();
    for (const contact of this.state.contacts.values()) taken.add(contact.touch.Finger);
    for (const contact of this.state.liftedContacts) taken.add(contact.touch.Finger);
    let finger = 0;
    while (taken.has(finger)) finger++;
    return finger;
  }

  /**
   * A contact begins when its pointer starts holding button 0 and ends when
   * it stops, after `pointerButtons` has taken the event into account.
   */
  private trackContact(
    event: Extract<RawInputEvent, { kind: "pointer" }>,
    touchEvents: TouchInput[],
  ): void {
    const holdsPrimary = this.state.pointerButtons.get(event.pointerId)?.has(0) === true;
    const contact = this.state.contacts.get(event.pointerId);
    if (!contact) {
      if (event.phase !== "down" || !holdsPrimary) return;
      const touch: TouchInput = {
        Finger: this.freeFinger(),
        Position: { x: event.x, y: event.y },
        Delta: { x: 0, y: 0 },
        Velocity: { x: 0, y: 0 },
        StartPosition: { x: event.x, y: event.y },
        Pressure: contactPressure(event.pressure, 0.5),
        Phase: "Began",
        Type: TOUCH_TYPE[event.pointerType ?? "mouse"],
      };
      this.state.contacts.set(event.pointerId, { touch, baseX: event.x, baseY: event.y, moved: null });
      touchEvents.push(copyTouch(touch));
      return;
    }
    const touch = contact.touch;
    // A cancel may carry no real position; an up reports where the contact lifted.
    if (event.phase !== "cancel") {
      touch.Position = { x: event.x, y: event.y };
      touch.Delta = { x: event.x - contact.baseX, y: event.y - contact.baseY };
    }
    // Pressure drops to 0 once nothing is pressed, so a lift keeps the last sample.
    if (event.phase === "down" || event.phase === "move") {
      touch.Pressure = contactPressure(event.pressure, touch.Pressure);
    }
    if (!holdsPrimary) {
      this.settleVelocity(contact);
      if (contact.moved) contact.moved.Velocity = { ...touch.Velocity };
      touch.Phase = event.phase === "cancel" ? "Cancelled" : "Ended";
      this.state.contacts.delete(event.pointerId);
      this.state.liftedContacts.push(contact);
      touchEvents.push(copyTouch(touch));
      return;
    }
    if (contact.moved) {
      // The tick's one Moved record ends where the contact ends the tick.
      contact.moved.Position = { ...touch.Position };
      contact.moved.Delta = { ...touch.Delta };
      contact.moved.Pressure = touch.Pressure;
      return;
    }
    if (touch.Delta.x === 0 && touch.Delta.y === 0) return;
    if (touch.Phase !== "Began") touch.Phase = "Moved";
    contact.moved = { ...copyTouch(touch), Phase: "Moved" };
    touchEvents.push(contact.moved);
  }

  /**
   * Mappings with one `inputs` key accumulate it once per sample, so sampling
   * unchanged state again is a no-op. Mappings sharing a key fold into each
   * other's entry within one sample, so a repeat sample would change it.
   */
  private refreshRules(): void {
    if (this.rulesFor === this.mappings) return;
    this.rulesFor = this.mappings;
    const used = new Map<string, number>();
    for (const row of [...this.mappings.actions, ...this.mappings.axes]) {
      for (const binding of row.bindings) {
        const mask = modifierMask(binding.modifiers);
        if (mask) used.set(controlKey(binding), (used.get(controlKey(binding)) ?? 0) | mask);
      }
    }
    this.modifiersUsed = used;
    this.pairs = this.mappings.axes.map(stickPairs);
    this.mouseAxisUsed = mappingsUseMouseAxis(this.mappings);
  }

  private mappingKeysShared(): boolean {
    if (this.keysSharedFor !== this.mappings) {
      const rows = [...this.mappings.actions, ...this.mappings.axes];
      this.keysShared = new Set(rows.map((row) => inputMappingKey(row))).size !== rows.length;
      this.keysSharedFor = this.mappings;
    }
    return this.keysShared;
  }

  /** The `${pad}:${index}` key of a gamepad control; the pad's list grows to hold every index below it. */
  private padKey(pad: number, index: number): string {
    let keys = this.padKeys.get(pad);
    if (!keys) this.padKeys.set(pad, keys = []);
    for (let i = keys.length; i <= index; i++) keys.push(`${pad}:${i}`);
    return keys[index]!;
  }

  /**
   * Whether `key` (an `engine:Key` member) is held as of the last resolved tick: the control itself, so a binding on it
   * that yields to a modifier binding (`resolve`) does not change it. A name that is no key is never held.
   */
  isKeyDown(key: InputKey): boolean {
    const control = inputControlFromKey(key);
    return control !== null && actionBindingHeld({ device: control.device, code: control.code }, this.state);
  }

  /** What is held as of the last resolved tick: what an input boundary (`InputSideGate`) releases or blocks. */
  heldControls(): HeldControls {
    const state = this.state;
    const pointers: Array<HeldControls["pointers"][number]> = [];
    for (const [pointerId, buttons] of state.pointerButtons) {
      if (buttons.size === 0) continue;
      const touch = state.contacts.get(pointerId)?.touch;
      const at = pointerId === state.primaryPointerId || !touch ? state.cursor : touch.Position;
      pointers.push({ pointerId, buttons: [...buttons], pointerType: touch ? POINTER_KIND[touch.Type] : "mouse", x: at.x, y: at.y });
    }
    const padAxes: Array<readonly [string, number]> = [];
    // A trigger is held as its button, from its rest on rather than from where that counts as pressed.
    const padButtons = new Set(state.heldGamepadButtons);
    for (const [key, value] of state.gamepadAxes) {
      if (Math.abs(value) <= PAD_REST) continue;
      const [pad, index] = key.split(":").map(Number);
      const trigger = INPUT_GAMEPAD_TRIGGER_AXES.find(([axis]) => axis === index);
      if (trigger) padButtons.add(`${pad}:${trigger[1]}`);
      else padAxes.push([key, value]);
    }
    const touchAxes: string[] = [];
    for (const [controlId, value] of state.touchAxes) if (value !== 0) touchAxes.push(controlId);
    return {
      keys: [...state.heldKeys],
      pointers,
      pads: [...state.connectedPads],
      padButtons: [...padButtons],
      padAxes,
      touchAxes,
      motion: this.motion.hasReading,
    };
  }

  getInputState(input: InputTypeValue): InputValueState | null {
    const action = this.mappings.actions.find((entry) => entry.id === input?.Asset);
    const axis = action ? undefined : this.mappings.axes.find((entry) => entry.id === input?.Asset);
    const mapping = action ?? axis;
    if (!mapping) return null;
    const valueType = axis ? (axis.kind === "2d" ? "2d" : "1d") : "button";
    return (
      this.inputStates[mapping.id!] ?? {
        input: { Name: mapping.name, Asset: mapping.id! },
        valueType,
        started: false,
        held: false,
        released: false,
        value:
          valueType === "button"
            ? false
            : valueType === "2d"
              ? { x: 0, y: 0 }
              : 0,
        heldSeconds: 0,
        lastHeldSeconds: 0,
      }
    );
  }
}
