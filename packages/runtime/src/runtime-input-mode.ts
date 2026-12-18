import {
  DEFAULT_INPUT_MODE, HeldUntilReleased, INPUT_KEYS, INPUT_MODE_LABELS, inputModeReachesLayers, inputModeReachesScene, parseInputMode,
  type InputKey, type InputMode, type InputValueState, type TouchInput,
} from "@haptic/core";
import type { ResolvedInputTick } from "@haptic/input";
import { Actor, ActorComponent, SceneLayer, type EngineObject } from "@haptic/object-model";

/** Which side of the input mode an object is on: a Scene Layer's (the layer, its actors and their components) or the Scene's (everything else). */
export type InputSide = "scene" | "layers";

export function inputSideOf(owner: EngineObject | null | undefined): InputSide {
  if (owner instanceof SceneLayer) return "layers";
  if (owner instanceof Actor) return owner.sceneLayerId ? "layers" : "scene";
  if (owner instanceof ActorComponent) return owner.owner?.sceneLayerId ? "layers" : "scene";
  return "scene";
}

/** Released this tick, held no longer: what the Scene's side reads on the tick it loses an input it held. */
function releasedState(state: InputValueState): InputValueState {
  return {
    input: state.input, valueType: state.valueType, started: false, held: false, released: true,
    value: idleValue(state.valueType), heldSeconds: 0, lastHeldSeconds: state.held ? state.heldSeconds : state.lastHeldSeconds,
  };
}

function idleValue(valueType: InputValueState["valueType"]): InputValueState["value"] {
  return valueType === "button" ? false : valueType === "2d" ? { x: 0, y: 0 } : 0;
}

const live = (touch: TouchInput) => touch.Phase !== "Ended" && touch.Phase !== "Cancelled";
const NO_TOUCHES: readonly TouchInput[] = Object.freeze([]);
const NO_KEYS: readonly InputKey[] = Object.freeze([]);

/**
 * The session's input mode (Set Input Mode), the one owner of it in the runtime. A request applies at the start of the
 * next tick (`sync`), as Set Game Paused does; Get Input Mode reads the request at once. The session starts in Scene &
 * Layers (a new runtime per Play), and nothing else resets it: a Scene change keeps it.
 *
 * - Scene & Layers: every object reads input.
 * - Layers Only: objects on the Scene's side read no device input: no input events, polling at rest. On the switch's
 *   tick each input asset they held reads as released once, and each live touch ends as Cancelled.
 * - Scene Only: every script keeps its input; only Scene Layer controls are silenced (`layersTakeInput`: the overlay
 *   refuses pointer, scroll, control and focus input, and the host stops sending it).
 *
 * When the Scene's side regains input, what was held at the switch (input assets, keys, the mouse button, fingers)
 * stays hidden from it until released (`HeldUntilReleased`), so nothing starts without a fresh press.
 */
export class RuntimeInputMode {
  private requested: InputMode = DEFAULT_INPUT_MODE;
  private applied: InputMode = DEFAULT_INPUT_MODE;
  /** Input assets the Scene's side held when it lost input: released once, on the switch's tick. */
  private releasing: Set<string> | null = null;
  /** The Scene's touches as Cancelled, on the tick it lost input. */
  private cancelled: readonly TouchInput[] = NO_TOUCHES;
  /** What the Scene's side held across a switch, hidden from it until released. */
  private readonly heldAssets = new HeldUntilReleased<string>();
  private readonly heldKeys = new HeldUntilReleased<InputKey>();
  private readonly heldFingers = new HeldUntilReleased<number>();
  private readonly heldCursor = new HeldUntilReleased<"cursor">();
  /** Idle states by asset, built once: every idle read of an asset returns the same object. */
  private readonly idle = new Map<string, InputValueState>();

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
   * Tick start: lets go of held controls that were released, then applies a requested change. `previous` is the last
   * tick's resolved input and `isKeyDown` the resolver's keys: the state at the switch. Returns the newly applied
   * mode, or null when nothing changed.
   */
  sync(previous: ResolvedInputTick, isKeyDown: (key: InputKey) => boolean): InputMode | null {
    this.releasing = null;
    this.cancelled = NO_TOUCHES;
    this.heldAssets.settle((asset) => heldAsset(previous, asset));
    this.heldKeys.settle(isKeyDown);
    this.heldFingers.settle((finger) => previous.touches.some((touch) => touch.Finger === finger && live(touch)));
    this.heldCursor.settle(() => previous.cursor.pressed);
    if (this.requested === this.applied) return null;
    const before = inputModeReachesScene(this.applied);
    this.applied = this.requested;
    const after = inputModeReachesScene(this.applied);
    const heldAssetIds = () => Object.values(previous.inputs).flatMap((state) => state.held && state.input.Asset ? [state.input.Asset] : []);
    if (before && !after) {
      this.releasing = new Set(heldAssetIds());
      this.cancelled = previous.touches.filter(live).map((touch) => ({ ...touch, Phase: "Cancelled" as const }));
    } else if (!before && after) {
      this.heldAssets.blockHeld(heldAssetIds());
      this.heldKeys.blockHeld(INPUT_KEYS.flatMap(({ key }) => isKeyDown(key) ? [key] : []));
      this.heldFingers.blockHeld(previous.touches.filter(live).map((touch) => touch.Finger));
      if (previous.cursor.pressed) this.heldCursor.add("cursor");
    }
    return this.applied;
  }

  /** Whether Scene Layer controls (pointer, scroll, control keys, focus, buttons, sticks) take input now. */
  layersTakeInput(): boolean {
    return inputModeReachesLayers(this.applied);
  }

  /** Whether `owner`'s scripts read device input now: always on the layers' side, not on the Scene's in Layers Only. */
  receives(owner: EngineObject | null | undefined): boolean {
    return inputSideOf(owner) === "layers" || inputModeReachesScene(this.applied);
  }

  /** The input state `owner` reads: the resolver's, idle without input or while held across a switch, released once on the switch's tick. */
  stateFor(owner: EngineObject | null | undefined, state: InputValueState | null): InputValueState | null {
    if (!state || inputSideOf(owner) === "layers") return state;
    const asset = state.input.Asset;
    if (inputModeReachesScene(this.applied) && !this.heldAssets.has(asset)) return state;
    if (this.releasing?.has(asset)) return releasedState(state);
    let idle = this.idle.get(asset);
    if (!idle || idle.valueType !== state.valueType || idle.input.Name !== state.input.Name) {
      idle = Object.freeze({
        input: state.input, valueType: state.valueType, started: false, held: false, released: false,
        value: idleValue(state.valueType), heldSeconds: 0, lastHeldSeconds: 0,
      });
      this.idle.set(asset, idle);
    }
    return idle;
  }

  /** Is Key Down for `owner`. */
  keyDown(owner: EngineObject | null | undefined, key: InputKey, down: boolean): boolean {
    return down && this.receives(owner) && (inputSideOf(owner) === "layers" || !this.heldKeys.has(key));
  }

  /** The keys newly pressed this tick, for `owner` (a key held across a switch is never newly pressed). */
  pressedKeys(owner: EngineObject | null | undefined, keys: readonly InputKey[]): readonly InputKey[] {
    return this.receives(owner) ? keys : NO_KEYS;
  }

  /** The cursor for `owner`: at rest without input, not Pressed while the press began before the Scene regained it. */
  cursor<C extends { x: number; y: number; pressed: boolean }>(owner: EngineObject | null | undefined, cursor: C): C | { x: number; y: number; pressed: boolean } {
    if (!this.receives(owner)) return IDLE_CURSOR;
    if (inputSideOf(owner) === "scene" && cursor.pressed && this.heldCursor.size > 0) return { ...cursor, pressed: false };
    return cursor;
  }

  /** This tick's touches for `owner`, without those held across a switch. */
  touches(owner: EngineObject | null | undefined, touches: readonly TouchInput[]): readonly TouchInput[] {
    if (!this.receives(owner)) return NO_TOUCHES;
    if (inputSideOf(owner) === "layers" || this.heldFingers.size === 0) return touches;
    return touches.filter((touch) => !this.heldFingers.has(touch.Finger));
  }

  /** This tick's touch events for `owner`: on the tick the Scene loses input, its touches as Cancelled. */
  touchEvents(owner: EngineObject | null | undefined, events: readonly TouchInput[]): readonly TouchInput[] {
    if (!this.receives(owner)) return inputSideOf(owner) === "scene" ? this.cancelled : NO_TOUCHES;
    return this.touches(owner, events);
  }
}

const IDLE_CURSOR = Object.freeze({ x: 0, y: 0, pressed: false });

/** Whether an input asset (by id) is held as of `tick`, read through any name it is listed under. */
function heldAsset(tick: ResolvedInputTick, asset: string): boolean {
  for (const state of Object.values(tick.inputs)) if (state.input.Asset === asset && state.held) return true;
  return false;
}
