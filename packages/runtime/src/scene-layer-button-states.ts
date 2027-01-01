import { overlayButtonHasMaterial } from "@haptic/core";
import type { ActorComponent } from "@haptic/object-model";
import { layerElementTurnedOff } from "./scene-layer-turned-off";
import { layerActorTakesPointer, layerComponentTakesInput } from "./scene-layer-visibility";

export type OverlayButtonPointerEvent = "onMouseEnter" | "onMouseLeave" | "onClick" | "onPressStart" | "onPressEnd";

/** One button's pointer state: what the pointer does (`over`) and what the button shows of it. */
type ButtonState = {
  /** What the host's events name the hover over it by (Is Enabled aside), null while none is: Hovered while it takes input. */
  over: string | null;
  /** On Mouse Enter ran for the hover, so On Mouse Leave ends it. */
  entered: boolean;
  /** What the host's events name the press on it by, null while none holds it. */
  pressed: string | null;
  /** Focus navigation's Activate input holds it down (keyboard or gamepad): Pressed too while it takes input. */
  activated: boolean;
  /** The press was refused or ended by the button (it stopped taking input): the release runs no On Click. */
  cancelled: boolean;
};

export interface SceneLayerButtonStatesHost {
  /** False in Scene Only (Set Input Mode): no button takes input, so a press ends without a Click and hover clears. */
  layersTakeInput(): boolean;
  /** Whether a button's owner may run (admission). */
  canRun(button: ActorComponent): boolean;
  findActor(guid: string): import("@haptic/object-model").Actor | undefined;
  /** Run one of the button's pointer events on its owner. */
  event(button: ActorComponent, event: OverlayButtonPointerEvent): void;
  /** Send the Material the button draws now (`overlayButtonCurrentMaterial` of its variables). */
  material(button: ActorComponent): void;
}

/**
 * The 2D Buttons' Hovered and Pressed, kept in the game worker from the pointer events the host sends (the same ones
 * that run On Mouse Enter / Leave / Press Start / Press End / Click) and from focus navigation's Activate input held
 * down on a focused button (`activation`), with Focused from focus navigation and Is
 * Enabled: the button's `hovered` and `pressed` variables, and the state Material it draws, sent like any other
 * property change when it changes. The worker is the one owner of the state, so editor Play and the exported player
 * agree and a Material never lags the events that changed it.
 *
 * A button takes input while Is Enabled is on, of it and of the buttons that hold it, and its Visibility (and its holders') lets it (`takesInput`). One that
 * does not runs no pointer event; its Hovered and Pressed read false, and a press it had ends with On Press End and no
 * On Click. The pointer still counts as over it, so it is Hovered again once it takes input.
 */
export class SceneLayerButtonStates {
  private readonly states = new Map<ActorComponent, ButtonState>();
  private readonly host: SceneLayerButtonStatesHost;

  constructor(host: SceneLayerButtonStatesHost) { this.host = host; }

  /** Whether the button takes pointer input now. */
  takesInput(button: ActorComponent): boolean {
    const owner = button.owner;
    if (!this.host.layersTakeInput()) return false;
    if (!owner || owner.destroyed || button.destroyed || button.getVariable("enabled") === false || layerElementTurnedOff(button)) return false;
    if (owner.getVariable("visible") === false || button.getVariable("visible") === false) return false;
    return layerActorTakesPointer(owner, (guid) => this.host.findActor(guid)) && layerComponentTakesInput(button);
  }

  /** The live button that heard the hover or press `event` ends begin under the name `source`, whichever actor it is on now. */
  begun(event: OverlayButtonPointerEvent, source: string): ActorComponent | undefined {
    const field = event === "onMouseLeave" ? "over" : event === "onPressEnd" ? "pressed" : undefined;
    if (field) for (const [button, state] of this.states) if (state[field] === source && button.owner && !button.owner.destroyed) return button;
    return undefined;
  }

  private stateOf(button: ActorComponent): ButtonState {
    let state = this.states.get(button);
    if (!state) { state = { over: null, entered: false, pressed: null, activated: false, cancelled: false }; this.states.set(button, state); }
    return state;
  }

  /**
   * A pointer event the host sent for `button`, naming it by `source`: updates its state, and runs the event when the
   * button takes it.
   */
  pointer(button: ActorComponent, event: OverlayButtonPointerEvent, source: string): void {
    const state = this.stateOf(button);
    const takes = this.takesInput(button);
    switch (event) {
      case "onMouseEnter": {
        const was = state.over !== null;
        state.over = source;
        if (!takes || was) break;
        state.entered = true;
        this.host.event(button, event);
        break;
      }
      case "onMouseLeave": {
        const { entered } = state;
        state.over = null;
        state.entered = false;
        if (takes && entered) this.host.event(button, event);
        break;
      }
      case "onPressStart":
        state.cancelled = !takes;
        if (!takes) break;
        state.pressed = source;
        this.host.event(button, event);
        break;
      case "onPressEnd":
        if (state.pressed === null) break;
        state.pressed = null;
        this.host.event(button, event);
        break;
      case "onClick":
        if (takes && !state.cancelled) this.host.event(button, event);
        state.cancelled = false;
        break;
    }
    this.sync(button);
  }

  /**
   * Focus navigation's Activate input went down (`held`) or up on `button`. It shows Pressed from down to up while it
   * takes input, as a pointer press does; the events (Press Start, Press End, Focus Activate, Click) stay focus
   * navigation's, which ends the press without a Click when the focus moves or the button stops taking it.
   */
  activation(button: ActorComponent, held: boolean): void {
    if (button.classId !== "2DButtonComponent") return;
    const state = this.stateOf(button);
    state.activated = held && this.takesInput(button);
    this.sync(button);
  }

  /** Note that `button`'s Focused changed: settle it now and send the Material it draws. */
  note(button: ActorComponent): void {
    if (button.classId !== "2DButtonComponent") return;
    this.stateOf(button);
    this.sync(button, true);
  }

  /**
   * Settle every tracked button once per tick: a press ends (On Press End, no On Click) when the button stops taking
   * input, Hovered and Pressed follow, and a changed Material is sent. Buttons at rest are forgotten.
   */
  tick(): void {
    for (const button of [...this.states.keys()]) this.sync(button);
  }

  /** End every press and hover without events (the layer went, or Play stopped). */
  clear(): void { this.states.clear(); }

  private sync(button: ActorComponent, changed = false): void {
    const state = this.states.get(button);
    if (!state) return;
    if (button.destroyed || !button.owner || button.owner.destroyed) { this.states.delete(button); return; }
    const takes = this.takesInput(button);
    // Scene Only: the host has let go of every pointer, and the session drops the leaves it sends for them.
    if (!this.host.layersTakeInput()) { state.over = null; state.entered = false; }
    if (state.pressed !== null && !takes) {
      state.pressed = null;
      state.cancelled = true;
      if (this.host.canRun(button)) this.host.event(button, "onPressEnd");
    }
    // An activation that stops taking input ends with the button's focus, which navigation drops then (no Click).
    if (state.activated && !takes) state.activated = false;
    const hovered = state.over !== null && takes, pressed = (state.pressed !== null || state.activated) && takes;
    if (button.getVariable("hovered") !== hovered) { button.setVariable("hovered", hovered); changed = true; }
    if (button.getVariable("pressed") !== pressed) { button.setVariable("pressed", pressed); changed = true; }
    // The state Material follows the state (`overlayButtonCurrentMaterial` of the variables just written).
    if (changed && overlayButtonHasMaterial(Object.fromEntries(button.variables))) this.host.material(button);
    if (state.over === null && state.pressed === null && !state.activated && !state.cancelled) this.states.delete(button);
  }
}
