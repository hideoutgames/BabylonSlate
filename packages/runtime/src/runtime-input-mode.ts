import {
  DEFAULT_INPUT_MODE, INPUT_MODE_LABELS, inputModeReachesLayers, inputModeReachesScene, parseInputMode,
  type DeviceMotionState, type InputKey, type InputMode, type InputTypeValue, type InputValueState, type TouchInput,
} from "@haptic/core";
import { InputResolver, InputSideGate, type HeldControls, type RawInputEvent, type ResolvedInputTick } from "@haptic/input";
import { Actor, ActorComponent, SceneLayer, type EngineObject } from "@haptic/object-model";

/** Which side of the input mode an object is on: a Scene Layer's (the layer, its actors and their components) or the Scene's (everything else). */
export type InputSide = "scene" | "layers";

export function inputSideOf(owner: EngineObject | null | undefined): InputSide {
  if (owner instanceof SceneLayer) return "layers";
  if (owner instanceof Actor) return owner.sceneLayerId ? "layers" : "scene";
  if (owner instanceof ActorComponent) return owner.owner?.sceneLayerId ? "layers" : "scene";
  return "scene";
}

const NO_TOUCHES: readonly TouchInput[] = Object.freeze([]);
const NO_KEYS: readonly InputKey[] = Object.freeze([]);
const NO_EVENTS: readonly RawInputEvent[] = Object.freeze([]);
const IDLE_CURSOR = Object.freeze({ x: 0, y: 0, pressed: false });
const NOTHING_HELD: HeldControls = Object.freeze({ keys: [], pointers: [], pads: [], padButtons: [], padAxes: [], touchAxes: [], motion: false });
type GamepadConnections = ReadonlyArray<ResolvedInputTick["gamepadConnections"][number]>;

/**
 * The session's input mode (Set Input Mode), the one owner of it in the runtime. A request applies at the start of the
 * next tick (`sync`), as Set Game Paused does; Get Input Mode reads the request at once. The session starts in Scene &
 * Layers (a new runtime per Play), and nothing else resets it: a Scene change keeps it.
 *
 * - Scene & Layers: every object reads input.
 * - Layers Only: objects on the Scene's side read no device input: no input events, polling at rest. On the switch's
 *   tick everything they held is released once (input assets read Released, touches end Cancelled).
 * - Scene Only: every script keeps its input; only Scene Layer controls are silenced (`layersTakeInput`: the overlay
 *   refuses pointer, scroll, control and focus input, and the host stops sending it).
 *
 * The Scene's side reads its own resolver (`scene`), which hears the device through `gate`: the one place its input is
 * gated, for every input family (keys, pointers and touches with their gestures, pads, on-screen sticks, motion and pad
 * connections). Whatever the device holds when the Scene regains input never reaches it until released, so it sees
 * each control only from its next fresh press. Scene Layer objects read the session's resolver, which hears everything.
 */
export class RuntimeInputMode {
  private requested: InputMode = DEFAULT_INPUT_MODE;
  private applied: InputMode = DEFAULT_INPUT_MODE;
  private readonly gate = new InputSideGate();
  /** The Scene's side's resolver: the session resolver's bindings, fed through `gate`. */
  private readonly scene: InputResolver;
  private sceneTick: ResolvedInputTick;
  /** What a switch has the Scene's resolver take before this tick's events: releases, or the pads as they stand. */
  private switchEvents: readonly RawInputEvent[] = NO_EVENTS;
  /** The same gate for Scene Layer controls' focus navigation, which Scene Only silences (`controlEvents`). */
  private readonly controlsGate = new InputSideGate();
  private controlsSwitchEvents: readonly RawInputEvent[] = NO_EVENTS;
  private controls: readonly RawInputEvent[] = NO_EVENTS;

  /** The session's resolver, which hears every event. */
  private readonly device: InputResolver;

  constructor(device: InputResolver) {
    this.device = device;
    this.scene = InputResolver.follower(device);
    this.sceneTick = this.scene.reset();
  }

  /** Get Input Mode: the requested mode's enum value. */
  label(): string {
    return INPUT_MODE_LABELS[this.requested];
  }

  /** Set Input Mode: a mode by enum value, id or index; anything else is ignored. */
  request(value: unknown): void {
    const mode = parseInputMode(value);
    if (mode) this.requested = mode;
  }

  /** The mode in effect this tick. */
  get mode(): InputMode {
    return this.applied;
  }

  /**
   * Tick start, before the tick's input resolves: applies a requested change, against what the device and the Scene's
   * side hold as of the last tick. Returns the newly applied mode, or null when nothing changed.
   */
  sync(): InputMode | null {
    if (this.requested === this.applied) return null;
    const before = inputModeReachesScene(this.applied);
    const layersBefore = inputModeReachesLayers(this.applied);
    this.applied = this.requested;
    const after = inputModeReachesScene(this.applied);
    const layersAfter = inputModeReachesLayers(this.applied);
    if (before && !after) this.switchEvents = this.gate.silence(this.scene.heldControls());
    else if (!before && after) this.switchEvents = this.gate.restore(this.device.heldControls(), this.scene.heldControls());
    // Focus navigation's resolvers hold at most what the device holds: releasing all of it lets go of theirs.
    if (layersBefore && !layersAfter) this.controlsSwitchEvents = this.controlsGate.silence(this.device.heldControls());
    else if (!layersBefore && layersAfter) this.controlsSwitchEvents = this.controlsGate.restore(this.device.heldControls(), NOTHING_HELD);
    return this.applied;
  }

  /** Resolves the Scene's side's input for the tick from the events the session resolver took. */
  resolve(events: readonly RawInputEvent[], deltaSeconds: number, inputSeconds: number): void {
    const passed = this.gate.filter(events);
    const switched = this.switchEvents;
    this.switchEvents = NO_EVENTS;
    this.sceneTick = this.scene.resolve(switched.length > 0 ? [...switched, ...passed] : passed, deltaSeconds, inputSeconds);
    const controls = this.controlsGate.filter(events);
    this.controls = this.controlsSwitchEvents.length > 0 ? [...this.controlsSwitchEvents, ...controls] : controls;
    this.controlsSwitchEvents = NO_EVENTS;
  }

  /**
   * This tick's events as Scene Layer controls' focus navigation receives them: none while Scene Only lasts, after a
   * release of everything held, and none from a control held when it ends until that control is released.
   */
  controlEvents(): readonly RawInputEvent[] {
    return this.controls;
  }

  /** The session's input was reset: the Scene's side holds nothing either, and nothing stays blocked. */
  reset(): void {
    this.gate.reset();
    this.controlsGate.reset();
    this.switchEvents = NO_EVENTS;
    this.controlsSwitchEvents = NO_EVENTS;
    this.controls = NO_EVENTS;
    this.sceneTick = this.scene.reset();
  }

  /** Whether Scene Layer controls (pointer, scroll, control keys, focus, buttons, sticks) take input now. */
  layersTakeInput(): boolean {
    return inputModeReachesLayers(this.applied);
  }

  /** Whether `owner`'s scripts read device input now: always on the layers' side, not on the Scene's in Layers Only. */
  receives(owner: EngineObject | null | undefined): boolean {
    return inputSideOf(owner) === "layers" || inputModeReachesScene(this.applied);
  }

  /** The input state `owner` reads: its side's resolver's (the Scene's at rest without input, released once on the switch's tick). */
  inputState(owner: EngineObject | null | undefined, input: InputTypeValue): InputValueState | null {
    return (inputSideOf(owner) === "layers" ? this.device : this.scene).getInputState(input);
  }

  /** Is Key Down for `owner`, given the device's answer. */
  keyDown(owner: EngineObject | null | undefined, key: InputKey, down: boolean): boolean {
    return inputSideOf(owner) === "layers" ? down : this.scene.isKeyDown(key);
  }

  /** The keys newly pressed this tick for `owner`, given the device's. */
  pressedKeys(owner: EngineObject | null | undefined, keys: readonly InputKey[]): readonly InputKey[] {
    if (inputSideOf(owner) === "layers") return keys;
    return this.receives(owner) ? this.sceneTick.pressedKeys : NO_KEYS;
  }

  /** The cursor for `owner`, given the device's: at rest without input. */
  cursor<C extends { x: number; y: number; pressed: boolean }>(owner: EngineObject | null | undefined, cursor: C): C | { x: number; y: number; pressed: boolean } {
    if (inputSideOf(owner) === "layers") return cursor;
    return this.receives(owner) ? this.sceneTick.cursor : IDLE_CURSOR;
  }

  /** This tick's touches for `owner`, given the device's: none without input. */
  touches(owner: EngineObject | null | undefined, touches: readonly TouchInput[]): readonly TouchInput[] {
    if (inputSideOf(owner) === "layers") return touches;
    return this.receives(owner) ? this.sceneTick.touches : NO_TOUCHES;
  }

  /** This tick's touch events for `owner`, given the device's: on the tick the Scene loses input, its touches as Cancelled. */
  touchEvents(owner: EngineObject | null | undefined, events: readonly TouchInput[]): readonly TouchInput[] {
    return inputSideOf(owner) === "layers" ? events : this.sceneTick.touchEvents;
  }

  /** Device motion for `owner`, given the device's: at rest without input, though still reporting whether the device has it. */
  motion(owner: EngineObject | null | undefined, motion: DeviceMotionState): DeviceMotionState {
    return inputSideOf(owner) === "layers" ? motion : { ...this.sceneTick.deviceMotion, available: motion.available };
  }

  /** The pads that came or went this tick for `owner`, given the device's: the Scene's side hears none without input. */
  gamepadConnections(owner: EngineObject | null | undefined, connections: GamepadConnections): GamepadConnections {
    return inputSideOf(owner) === "layers" ? connections : this.sceneTick.gamepadConnections;
  }

  /** The cursor and touches the Scene's side projects into the Scene from (Project Cursor / Touch To Scene). */
  sceneCursor(): ResolvedInputTick["cursor"] {
    return this.sceneTick.cursor;
  }

  sceneTouches(): ResolvedInputTick["touches"] {
    return this.sceneTick.touches;
  }
}
