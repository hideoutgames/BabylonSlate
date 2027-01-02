import {
  authoredUIControl2DRange,
  clampUIControl2DValue,
  stepUIControl2DValue,
  isUIControl2DClass,
  normalizeUIControl2DText,
  overlayComponentOff,
  parseUIControl2DProperties,
  type FocusDirection,
  type UIControl2DProperties,
} from "@haptic/core";
import type { ControlMessage } from "@haptic/bridge";
import type { Actor, ActorComponent } from "@haptic/object-model";
import { layerElementTurnedOff } from "./scene-layer-turned-off";
import { layerActorTakesPointer, layerComponentTakesInput, layerVisibilityDrawn } from "./scene-layer-visibility";
import { actorParentGuid } from "./actor-world-transform";

type ControlInput = Extract<ControlMessage, { type: "sceneLayerControl" }>;
type ControlHost = {
  actors(): readonly Actor[];
  canRun(actor: Actor): boolean;
  update(component: ActorComponent, properties: UIControl2DProperties): void;
  event(component: ActorComponent, name: string, args: Record<string, unknown>): void;
  /** Opens or closes a Dropdown's list in the view. */
  expand(component: ActorComponent, expanded: boolean): void;
  /** Opens the native editor of a text or number in the view, or confirms the one that is open. */
  edit(component: ActorComponent): void;
};

const numericClasses = new Set(["2DSliderComponent", "2DNumericInputComponent", "2DProgressBarComponent"]);
const checkedClasses = new Set(["2DCheckboxComponent", "2DRadioButtonComponent", "2DToggleComponent"]);
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/** Every property of a control, in the order it is stored in: what `parseUIControl2DProperties` reads, it answers under the same name. */
const PROPERTY_KEYS = Object.keys(parseUIControl2DProperties("2DSliderComponent")) as readonly (keyof UIControl2DProperties)[];
/** What a control is parsed from, written over for each: nothing of it is kept in what it is parsed into. */
const source: Record<string, unknown> = {};

/** Component state is authoritative; render hosts only propose input values. */
export class UIControls2DRuntime {
  private readonly previous = new WeakMap<ActorComponent, UIControl2DProperties>();
  private readonly host: ControlHost;
  /** The focused Dropdown whose list is open. The view draws it, and says when the player opens or closes it there. */
  private openList: ActorComponent | null = null;
  /** The value each control's view last proposed, until the view confirms it (`confirms`). */
  private readonly proposals = new WeakMap<ActorComponent, Pick<ControlInput, "value" | "secondaryValue">>();

  constructor(host: ControlHost) { this.host = host; }

  private alive(component: ActorComponent): boolean {
    const actor = component.owner;
    return isUIControl2DClass(component.classId) && !component.destroyed && !!actor?.sceneLayerId &&
      !actor.destroyed && this.host.canRun(actor);
  }

  /** Reject stale input after an owner or any of its attachments was hidden or made Not Hit-Testable. */
  private interactive(component: ActorComponent): boolean {
    if (!this.alive(component) || component.classId === "2DProgressBarComponent") return false;
    const owner = component.owner!;
    const properties = this.read(component);
    if (!properties.enabled || layerElementTurnedOff(component) || properties.readOnly || component.getVariable("visible") === false || !layerVisibilityDrawn(component)) return false;
    const seenComponents = new Set<ActorComponent>([component]);
    let parentId = component.parentId;
    while (parentId) {
      const parent = owner.components.find((entry) => entry.guid === parentId || entry.sourceId === parentId);
      if (!parent || seenComponents.has(parent) || parent.destroyed || overlayComponentOff(parent.classId, parent.getVariable("enabled")) || parent.getVariable("visible") === false || !layerVisibilityDrawn(parent)) return false;
      seenComponents.add(parent);
      parentId = parent.parentId;
    }
    const actors = this.host.actors();
    const seenActors = new Set<Actor>();
    let actor: Actor | undefined = owner;
    while (actor) {
      if (seenActors.has(actor) || actor.destroyed || actor.getVariable("enabled") === false || actor.getVariable("visible") === false || !layerVisibilityDrawn(actor)) return false;
      seenActors.add(actor);
      const parent = actorParentGuid(actor);
      if (!parent) break;
      actor = actors.find((entry) => entry.guid === parent && entry.sceneLayerId === owner.sceneLayerId);
      if (!actor) return false;
    }
    return layerComponentTakesInput(component) && layerActorTakesPointer(owner, (guid) => actors.find((entry) => entry.guid === guid));
  }

  private read(component: ActorComponent): UIControl2DProperties {
    // By name from the live variables: a value that a script moves is read anew several times at each write.
    for (let index = 0; index < PROPERTY_KEYS.length; index += 1) source[PROPERTY_KEYS[index]!] = component.variables.get(PROPERTY_KEYS[index]!);
    return parseUIControl2DProperties(component.classId, source);
  }

  /** Normalize persisted values so graph getters and the displayed values agree. */
  payload(component: ActorComponent): UIControl2DProperties {
    const properties = this.read(component);
    if (!this.previous.has(component) && component.classId === "2DRadioButtonComponent" && properties.checked && component.owner?.sceneLayerId) {
      // Resolve authored conflicts in world/component order before emitting any
      // visual. Disabled radios can remain selected; enablement controls input.
      const actors = this.host.actors();
      const candidates = actors.includes(component.owner) ? actors : [...actors, component.owner];
      const selected = candidates.filter((actor) => !actor.destroyed && actor.sceneLayerId === component.owner!.sceneLayerId)
        .flatMap((actor) => actor.components)
        .find((peer) => !peer.destroyed && peer.classId === "2DRadioButtonComponent" &&
          peer.getVariable("checked") === true && this.read(peer).group === properties.group);
      if (selected !== component) properties.checked = false;
    }
    this.store(component, properties);
    return properties;
  }

  private store(component: ActorComponent, properties: UIControl2DProperties): void {
    // Array values (`options`, `tint`) are copied so a script editing the variable in place cannot reach the properties already emitted.
    // Min and Max stay as they were set: a graph sets them one after the other, and in between Min may be above Max.
    const range = authoredUIControl2DRange(component.classId, { min: component.getVariable("min"), max: component.getVariable("max") });
    for (let index = 0; index < PROPERTY_KEYS.length; index += 1) {
      const key = PROPERTY_KEYS[index]!, value: unknown = key === "min" ? range.min : key === "max" ? range.max : properties[key];
      component.setVariable(key, Array.isArray(value) ? [...value] : value);
    }
    this.previous.set(component, properties);
  }

  private notify(component: ActorComponent, before: UIControl2DProperties, after: UIControl2DProperties): void {
    if (!this.alive(component)) return;
    this.host.update(component, after);
    if (numericClasses.has(component.classId) && before.value !== after.value) {
      this.host.event(component, "onUIValueChanged", { value: after.value });
    } else if (component.classId === "2DRangeSliderComponent" && (before.lowerValue !== after.lowerValue || before.upperValue !== after.upperValue)) {
      this.host.event(component, "onUIRangeChanged", { lowerValue: after.lowerValue, upperValue: after.upperValue });
    } else if (checkedClasses.has(component.classId) && before.checked !== after.checked) {
      this.host.event(component, "onUICheckedChanged", { checked: after.checked });
    } else if (component.classId === "2DTextInputComponent" && before.text !== after.text) {
      this.host.event(component, "onUITextChanged", { text: after.text });
    } else if (component.classId === "2DDropdownComponent" && (before.selectedIndex !== after.selectedIndex || before.options[before.selectedIndex] !== after.options[after.selectedIndex])) {
      this.host.event(component, "onUISelectionChanged", { index: after.selectedIndex, value: after.options[after.selectedIndex] ?? "" });
    }
  }

  refresh(component: ActorComponent): void {
    if (!this.alive(component)) return;
    const before = this.previous.get(component) ?? this.read(component);
    this.stopAtOtherHandle(component, before);
    const after = this.read(component);
    // Update every member before dispatch so graph handlers observe one selection.
    const changes = this.checkedPeers(component, after).map(({ peer, current }) => {
      const next = { ...current, checked: false };
      this.store(peer, next);
      return { component: peer, before: current, after: next };
    });
    this.store(component, after);
    // A handler may select another member meanwhile, which told these their newer state already.
    for (const change of [...changes, { component, before, after }]) {
      if (this.previous.get(change.component) === change.after) this.notify(change.component, change.before, change.after);
    }
  }

  /** A script (or tween) set one value of a Range Slider past the other, where a drag stops: it stops there too. Both together are sorted. */
  private stopAtOtherHandle(component: ActorComponent, before: UIControl2DProperties): void {
    if (component.classId !== "2DRangeSliderComponent") return;
    const lower = component.getVariable("lowerValue"), upper = component.getVariable("upperValue");
    if (!finite(lower) || !finite(upper) || lower <= upper) return;
    if (upper === before.upperValue) component.setVariable("lowerValue", upper);
    else if (lower === before.lowerValue) component.setVariable("upperValue", lower);
  }

  /** The other selected Radio Buttons of a selected one's group. */
  private checkedPeers(component: ActorComponent, properties: UIControl2DProperties): Array<{ peer: ActorComponent; current: UIControl2DProperties }> {
    const peers: Array<{ peer: ActorComponent; current: UIControl2DProperties }> = [];
    if (component.classId !== "2DRadioButtonComponent" || !properties.checked) return peers;
    for (const actor of this.host.actors()) {
      if (actor.sceneLayerId !== component.owner!.sceneLayerId || actor.destroyed) continue;
      for (const peer of actor.components) {
        if (peer === component || peer.destroyed || peer.classId !== "2DRadioButtonComponent") continue;
        const current = this.read(peer);
        if (current.checked && current.group === properties.group) peers.push({ peer, current });
      }
    }
    return peers;
  }

  /** Whether setting the normalized `values` leaves the control, whose state is `current`, as the view last got it. */
  private unchanged(component: ActorComponent, current: UIControl2DProperties, values: Record<string, unknown>): boolean {
    const sent = this.previous.get(component);
    if (!sent) return false;
    for (const key in values) if (component.getVariable(key) !== values[key]) return false;
    for (const key in current) {
      const a = sent[key as keyof UIControl2DProperties], b = current[key as keyof UIControl2DProperties];
      if (a !== b && !(Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((entry, index) => entry === b[index]))) return false;
    }
    return this.checkedPeers(component, current).length === 0;
  }

  private change(component: ActorComponent, current: UIControl2DProperties, values: Record<string, unknown>, proposed: boolean): boolean {
    if (!this.alive(component)) return false;
    // The view shows what it proposed before it was normalized, so it always gets an answer.
    if (!proposed && this.unchanged(component, current, values)) return true;
    if (!this.previous.has(component)) this.payload(component);
    for (const [key, value] of Object.entries(values)) component.setVariable(key, value);
    this.refresh(component);
    return true;
  }

  /** A control function. `proposed`: by input in the view, not by a graph. */
  invoke(component: ActorComponent, name: string, args: Record<string, unknown>, proposed = false): boolean {
    if (!this.alive(component)) return false;
    const properties = this.read(component);
    if (name === "setUIControlValue" && numericClasses.has(component.classId) && finite(args.value)) {
      return this.change(component, properties, { value: clampUIControl2DValue(args.value, properties) }, proposed);
    }
    if (name === "incrementUIControl" && numericClasses.has(component.classId) && finite(args.delta)) {
      return this.change(component, properties, { value: stepUIControl2DValue(properties.value, args.delta, properties, properties.step || 1) }, proposed);
    }
    if (name === "setUIControlRange" && component.classId === "2DRangeSliderComponent" && finite(args.lowerValue) && finite(args.upperValue)) {
      const lower = clampUIControl2DValue(args.lowerValue, properties), upper = clampUIControl2DValue(args.upperValue, properties);
      return this.change(component, properties, { lowerValue: Math.min(lower, upper), upperValue: Math.max(lower, upper) }, proposed);
    }
    if (name === "setUIControlChecked" && checkedClasses.has(component.classId) && typeof args.checked === "boolean") {
      return this.change(component, properties, { checked: args.checked }, proposed);
    }
    if (name === "setUIControlText" && component.classId === "2DTextInputComponent" && typeof args.text === "string") {
      return this.change(component, properties, { text: normalizeUIControl2DText(args.text, properties) }, proposed);
    }
    if (name === "setUIControlSelectedIndex" && component.classId === "2DDropdownComponent" && finite(args.index)) {
      return this.change(component, properties, { selectedIndex: Math.max(-1, Math.min(properties.options.length - 1, Math.trunc(args.index))) }, proposed);
    }
    return false;
  }

  activate(component: ActorComponent): boolean {
    if (!this.interactive(component)) return false;
    const properties = this.read(component);
    if (checkedClasses.has(component.classId)) return this.invoke(component, "setUIControlChecked", {
      checked: component.classId === "2DRadioButtonComponent" || !properties.checked,
    });
    if (component.classId === "2DDropdownComponent") {
      const expanded = this.openList !== component;
      this.noteList(component, expanded);
      this.host.expand(component, expanded);
      return true;
    }
    if (component.classId === "2DTextInputComponent" || component.classId === "2DNumericInputComponent") { this.host.edit(component); return true; }
    return false;
  }

  /**
   * A direction of focus navigation on a focused control that holds a value: along its axis (Left and Right, or Up and
   * Down on a Vertical slider) it steps the value, as that arrow key does in the view; across it, it is navigation's.
   * An open Dropdown list takes all four, and goes up and down.
   */
  adjust(component: ActorComponent, towards: FocusDirection): boolean {
    const range = component.classId === "2DRangeSliderComponent", dropdown = component.classId === "2DDropdownComponent";
    if (!range && !dropdown && !numericClasses.has(component.classId) || !this.interactive(component)) return false;
    const p = this.read(component), open = dropdown && this.openList === component;
    if (open && (towards === "left" || towards === "right")) return true;
    if (!open && (towards === "up" || towards === "down") !== (p.orientation === "vertical")) return false;
    const direction = open ? (towards === "down" ? 1 : -1) : towards === "right" || towards === "up" ? 1 : -1;
    if (dropdown) return this.invoke(component, "setUIControlSelectedIndex", {
      index: Math.max(Math.min(0, p.selectedIndex), Math.min(p.options.length - 1, p.selectedIndex + direction)),
    });
    const value = stepUIControl2DValue(range ? p.lowerValue : p.value, direction, p, p.step || (p.max - p.min) / 100);
    return range ? this.invoke(component, "setUIControlRange", { lowerValue: Math.min(value, p.upperValue), upperValue: p.upperValue })
      : this.invoke(component, "setUIControlValue", { value });
  }

  /** The list of `component` opened or closed; one that lost the focus is closed. */
  noteList(component: ActorComponent, expanded: boolean): void {
    if (expanded) this.openList = component;
    else if (this.openList === component) this.openList = null;
  }

  /** Closes the open list of a control that `within` names, in the view too. */
  closeList(within: (component: ActorComponent) => boolean): void {
    const list = this.openList;
    if (!list || !within(list)) return;
    this.openList = null;
    this.host.expand(list, false);
  }

  /** Whether the message ends an interaction with the value it proposed last. The view sends each value as it changes and again at the end. */
  private confirms(component: ActorComponent, { action, value, secondaryValue }: ControlInput): boolean {
    const proposed = this.proposals.get(component);
    if (action === "change") this.proposals.set(component, { value, secondaryValue });
    else this.proposals.delete(component);
    return action === "commit" && !!proposed && proposed.value === value && proposed.secondaryValue === secondaryValue;
  }

  input(component: ActorComponent, message: ControlInput): void {
    if (!this.interactive(component)) return;
    if (message.action !== "change" && message.action !== "commit") return;
    if (this.confirms(component, message)) {
      // Taken as it was proposed; a handler that replaced it since must not hear it again.
    } else if (numericClasses.has(component.classId)) this.invoke(component, "setUIControlValue", { value: message.value }, true);
    else if (component.classId === "2DRangeSliderComponent") this.invoke(component, "setUIControlRange", { lowerValue: message.value, upperValue: message.secondaryValue }, true);
    else if (checkedClasses.has(component.classId)) this.invoke(component, "setUIControlChecked", { checked: component.classId === "2DRadioButtonComponent" ? true : message.value }, true);
    else if (component.classId === "2DTextInputComponent") this.invoke(component, "setUIControlText", { text: message.value }, true);
    else if (component.classId === "2DDropdownComponent") this.invoke(component, "setUIControlSelectedIndex", { index: message.value }, true);
    if (message.action === "commit" && component.classId === "2DTextInputComponent" && this.interactive(component)) {
      this.host.event(component, "onUITextSubmitted", { text: this.read(component).text });
    }
  }
}
