import {
  overlayComponentOff, compareSceneLayerStacking, overlayVisibilityChildrenHitTestable, overlayVisibilityDrawn, overlayVisibilitySelfHitTestable,
  isFocusTargetClass, normalizeFocusNavigationSettings, parseFocusTargetProperties,
  type FocusDirection, type FocusNavigationSettings, type FocusTargetProperties, type InputValueState,
} from "@haptic/core";
import { Actor, ActorComponent, type SceneLayer, type World } from "@haptic/object-model";
import { InputResolver, type AxisBinding, type RawInputEvent } from "@haptic/input";
import { actorParentGuid, actorWorldTransform, composeParentChildTransform } from "./actor-world-transform";
import { isInWorld, SceneLayerStructureChanges } from "./scene-layer-structure-changes";
import { layerElementTurnedOff } from "./scene-layer-turned-off";
import { layerParentHoldsInput, layerVisibilityOf } from "./scene-layer-visibility";
import { sceneLayerActors } from "./world-layer-index";

/** x/y are the rectangle center in the owning layer's design coordinates. */
export interface FocusBounds { x: number; y: number; width: number; height: number }
export interface FocusNavigationHost {
  canRun(actor: Actor): boolean;
  /** A layer the player cannot see yet: input neither moves the focus into it nor does anything with one a script gave there. */
  hidden?(layer: SceneLayer): boolean;
  event(actor: Actor, component: ActorComponent, name: string): void;
  bounds?(actor: Actor, component: ActorComponent): FocusBounds | null | undefined;
  /** Left (-1) or Right (1) on the focused component; true when it took it for its value, so the focus stays. */
  adjust?(component: ActorComponent, direction: FocusDirection): boolean;
  onFocusChange?(actor: Actor, component: ActorComponent): void;
  /**
   * The Activate input started (`held` true) or stopped (false) holding `component` down, whether or not its owner may
   * run events: a 2D Button shows Pressed for that span. Every start is followed by one stop.
   */
  activation?(component: ActorComponent, held: boolean): void;
}
interface Candidate {
  actor: Actor;
  component: ActorComponent;
  bounds: FocusBounds;
  properties: FocusTargetProperties;
}
/** A Scene Layer actor and its focus-target components. */
interface FocusEntry { actor: Actor; components: ActorComponent[] }
/** Scene Layer actors with focus-target components, as of the layers' last structure change read (`focusTargets`). */
interface FocusTargets {
  byActor: Map<Actor, FocusEntry>;
  /** Each Scene Layer id's entries, in world order. */
  byLayer: Map<string, FocusEntry[]>;
  /** The components whose `focused` variable held no value when last looked at. */
  unset: FocusEntry[];
}

/** Parsed focus properties and the variable values they were parsed from. */
interface ParsedFocusProperties { values: unknown[]; properties: FocusTargetProperties }
/** The parser reads exactly the keys it returns, so `focused` and other writes never invalidate. */
const FOCUS_PROPERTY_KEYS = Object.keys(parseFocusTargetProperties());

/** The keys and buttons of a project that names none. */
function fallbackResolver(): InputResolver {
  const directions: AxisBinding[] = [
    ...["ArrowLeft", "KeyA"].map((code): AxisBinding => ({ device: "key", code, component: "x", digitalValue: -1 })),
    ...["ArrowRight", "KeyD"].map((code): AxisBinding => ({ device: "key", code, component: "x", digitalValue: 1 })),
    ...["ArrowUp", "KeyW"].map((code): AxisBinding => ({ device: "key", code, component: "y", digitalValue: 1 })),
    ...["ArrowDown", "KeyS"].map((code): AxisBinding => ({ device: "key", code, component: "y", digitalValue: -1 })),
  ];
  for (let pad = 0; pad < 4; pad++) {
    directions.push(
      { device: "gamepadAxis", code: `${pad}:0`, component: "x", deadZone: 0.5 },
      { device: "gamepadAxis", code: `${pad}:1`, component: "y", deadZone: 0.5, invert: true },
      ...([ [14, "x", -1], [15, "x", 1], [12, "y", 1], [13, "y", -1] ] as const)
        .map(([button, component, digitalValue]): AxisBinding => ({ device: "gamepadButton", code: `${pad}:${button}`, component, digitalValue })),
    );
  }
  return new InputResolver({
    actions: [{ name: "focusActivate", bindings: [
      { device: "key", code: "Enter" }, { device: "key", code: "Space" },
      ...Array.from({ length: 4 }, (_, pad) => ({ device: "gamepadButton" as const, code: `${pad}:0` })),
    ] }],
    axes: [{ name: "focusNavigate", kind: "2d", bindings: directions }],
  });
}

function directionOf(value: InputValueState["value"] | undefined): FocusDirection | null {
  if (!value || typeof value !== "object") return null;
  if (Math.max(Math.abs(value.x), Math.abs(value.y)) < 0.15) return null;
  return Math.abs(value.x) > Math.abs(value.y)
    ? value.x > 0 ? "right" : "left"
    : value.y > 0 ? "up" : "down";
}
function available(object: Actor | ActorComponent): boolean {
  return !object.destroyed && object.getVariable("visible") !== false && !overlayComponentOff(object.classId, object.getVariable("enabled")) && overlayVisibilityDrawn(layerVisibilityOf(object));
}
/** Whether what a Scene Layer element holds may take focus: not Not Hit-Testable (Self and All Children) (`visible` already says it draws). */
const holdsFocus = (object: Actor | ActorComponent) => overlayVisibilityChildrenHitTestable(layerVisibilityOf(object));
/** Whether a Scene Layer element's own visuals may take focus: Visible. */
const takesFocus = (object: Actor | ActorComponent) => overlayVisibilitySelfHitTestable(layerVisibilityOf(object));

/** Runtime-owned focus; no browser DOM, rendering dependency, or gameplay-input consumption. */
export class SceneLayerFocusNavigation {
  private readonly defaults = fallbackResolver();
  /** The project's Navigation and Activate Input assets, read from the session's bindings (`InputResolver.follower`). */
  private mapped: InputResolver | null = null;
  private readonly settings: FocusNavigationSettings;
  private readonly world: World;
  private readonly host: FocusNavigationHost;
  private focused: Candidate | null = null;
  private pressed: Candidate | null = null;
  /** Counts the `setFocus` calls that found their target: one made by an event of a running transition replaces it. */
  private requests = 0;
  /** The direction held at the last tick, whether or not something had the focus. */
  private direction: FocusDirection | null = null;
  /**
   * A direction held as something gets the focus from nothing, or from another layer, is the game's: the player walks as a
   * menu opens. It moves nothing until it is let go and pushed again.
   */
  private awaitsRelease = false;
  private repeatRemaining = 0;
  private initialLayer: string | null = null;
  private targets: FocusTargets = { byActor: new Map(), byLayer: new Map(), unset: [] };
  private readonly structure: SceneLayerStructureChanges;
  private readonly layerScratch: SceneLayer[] = [];
  /** The layers the current `candidates` call walked, reused between calls. */
  private readonly walkedLayers = new Set<string>();
  private readonly parsed = new WeakMap<ActorComponent, ParsedFocusProperties>();
  /**
   * Parent lookups through the World's own guid registry, which holds exactly its actor list; nothing spawns or
   * destroys while candidates are collected.
   */
  private readonly actors: Pick<ReadonlyMap<string, Actor>, "get"> = { get: (guid) => this.world.findActor(guid) };

  constructor(world: World, settings: Partial<FocusNavigationSettings> | undefined, host: FocusNavigationHost) {
    this.world = world;
    this.structure = new SceneLayerStructureChanges(world);
    this.host = host;
    this.settings = normalizeFocusNavigationSettings(settings);
  }

  /**
   * Which actors and components can be focus targets changes only with the layers' structure (spawn, destroy, attach,
   * reparent of a layer's actors), so each actor is read again when a structure change names it, and a layer's list is
   * made again only when one of its focus targets came, went or changed. Availability, admission, transforms and bounds
   * are read live on every call.
   */
  private focusTargets(): FocusTargets {
    const change = this.structure.take();
    if (change === null) return this.targets;
    const { byActor, byLayer } = this.targets;
    let unset = this.targets.unset;
    /** Reads what an actor offers; whether that is, or was, anything. */
    const read = (actor: Actor): boolean => {
      const components = !isInWorld(this.world, actor) || !actor.sceneLayerId ? [] : actor.components.filter((component) => !component.destroyed && isFocusTargetClass(component.classId));
      const had = byActor.delete(actor);
      if (components.length > 0) byActor.set(actor, { actor, components });
      return had || components.length > 0;
    };
    if (change === "all") {
      byActor.clear();
      unset = [];
      for (const actor of this.world.getActors()) if (actor.sceneLayerId) read(actor);
    } else {
      const changed = new Set<Actor>();
      for (const actor of change.actors) if (read(actor)) changed.add(actor);
      if (changed.size === 0) return this.targets;
      unset = unset.filter((entry) => !changed.has(entry.actor));
    }
    byLayer.clear();
    const layerIds = new Set<string>();
    for (const actor of byActor.keys()) layerIds.add(actor.sceneLayerId!);
    for (const layerId of layerIds) {
      const entries: FocusEntry[] = [];
      for (const actor of sceneLayerActors(this.world, layerId)) {
        const entry = byActor.get(actor);
        if (!entry) continue;
        entries.push(entry);
        if (change !== "all" && !change.actors.has(actor)) continue;
        const pending = entry.components.filter((component) => component.getVariable("focused") === undefined);
        if (pending.length > 0) unset.push({ actor, components: pending });
      }
      byLayer.set(layerId, entries);
    }
    this.targets = { byActor, byLayer, unset };
    return this.targets;
  }

  /** Reparsed only when a variable the parser reads (booleans and strings) holds a different value. */
  private focusProperties(component: ActorComponent): FocusTargetProperties {
    const variables = component.variables;
    const entry = this.parsed.get(component);
    if (entry) {
      let same = true;
      for (let i = 0; i < FOCUS_PROPERTY_KEYS.length; i++) {
        if (entry.values[i] !== variables.get(FOCUS_PROPERTY_KEYS[i]!)) { same = false; break; }
      }
      if (same) return entry.properties;
    }
    const properties = parseFocusTargetProperties(Object.fromEntries(variables));
    this.parsed.set(component, { values: FOCUS_PROPERTY_KEYS.map((key) => variables.get(key)), properties });
    return properties;
  }

  /**
   * The live layers navigation walks, in the compositor's order (Z-Order, then the later created on top), in an array
   * reused between calls. A Layer Component's hosted layer takes no focus navigation: it shows content in the world or
   * beside it. A hidden one is walked while it holds the focus, or with `all`.
   */
  private navigableLayers(all = false): readonly SceneLayer[] {
    const layers = this.layerScratch;
    layers.length = 0;
    for (const layer of this.world.getSceneLayers()) {
      if (!layer.destroyed && !layer.ownerComponent && (all || layer.guid === this.focused?.actor.sceneLayerId || !this.host.hidden?.(layer))) layers.push(layer);
    }
    return layers.length > 1 ? layers.sort(compareSceneLayerStacking) : layers;
  }

  /**
   * The live candidates of the topmost layer that has any, in world order.
   *
   * Layers are walked from the top and the walk stops at the first with a
   * candidate, so the layers under it cost nothing. The one thing the walk
   * does to a target outside the owning layer is give its `focused` variable
   * its first value (false) once the target could take focus; `unset` keeps
   * exactly the components still without a value, so that write reaches the
   * layers that were not walked. A `focused` that holds a value is never
   * looked at again here: nothing clears the variable back to undefined.
   */
  private candidates(all = false): Candidate[] {
    if (!this.settings.enabled) return [];
    // Focus targets live only on Scene Layer actors; a world without a live layer has none to walk.
    const layers = this.navigableLayers(all);
    if (layers.length === 0) return [];
    const targets = this.focusTargets();
    const result: Candidate[] = [];
    // The last drawn eligible layer owns navigation.
    const walked = this.walkedLayers;
    walked.clear();
    for (let at = layers.length - 1; at >= 0 && result.length === 0; at--) {
      const layer = layers[at]!;
      walked.add(layer.guid);
      for (const entry of targets.byLayer.get(layer.guid) ?? []) this.collect(entry, result);
    }
    this.giveFirstValues(targets.unset, walked);
    return result;
  }

  /**
   * Gives the targets still without a `focused` value theirs once they can take focus, but for those of the layers in
   * `walked`, which their own walk gave one; `unset` keeps those that cannot yet, such as a hidden menu's.
   */
  private giveFirstValues(unset: FocusEntry[], walked: ReadonlySet<string> | null): void {
    if (unset.length === 0) return;
    let kept = 0;
    for (const entry of unset) {
      if (!walked?.has(entry.actor.sceneLayerId!)) this.collect(entry, null);
      let pending = 0;
      for (const component of entry.components) {
        if (component.getVariable("focused") === undefined) entry.components[pending++] = component;
      }
      entry.components.length = pending;
      if (pending > 0) unset[kept++] = entry;
    }
    unset.length = kept;
  }

  /**
   * Gives each of the entry's components that can take focus now its first `focused` value and, with `result`,
   * appends those with usable bounds as candidates.
   */
  private collect({ actor, components }: FocusEntry, result: Candidate[] | null): void {
    // A Not Hit-Testable actor's own components take no focus; nor does anything a Self and All Children one holds.
    if (!available(actor) || !takesFocus(actor) || !this.host.canRun(actor)) return;
    const byGuid = this.actors;
    let parentId = actorParentGuid(actor), child = actor;
    const visited: Set<string> | null = parentId ? new Set([actor.guid]) : null;
    while (parentId) {
      const parent = byGuid.get(parentId);
      if (!parent || visited!.has(parentId) || !available(parent) || !layerParentHoldsInput(parent, child) || parent.sceneLayerId !== actor.sceneLayerId) return;
      visited!.add(parentId);
      child = parent;
      parentId = actorParentGuid(parent);
    }
    const actorTransform = actorWorldTransform(actor, byGuid);
    if (!actorTransform) return;
    for (const component of components) {
      if (!available(component) || !takesFocus(component) || layerElementTurnedOff(component)) continue;
      const properties = this.focusProperties(component);
      if (!properties.focusEnabled) continue;
      if (component.getVariable("focused") === undefined) component.setVariable("focused", false);
      if (!result) continue;
      const chain = [component.transform];
      let attachment = component.parentId;
      const seen: Set<string> | null = attachment ? new Set([component.guid]) : null;
      let eligible = true;
      while (attachment) {
        const parent = actor.components.find((entry) => entry.guid === attachment || entry.sourceId === attachment);
        if (!parent || seen!.has(parent.guid) || !available(parent) || !holdsFocus(parent)) { eligible = false; break; }
        seen!.add(parent.guid);
        chain.unshift(parent.transform);
        attachment = parent.parentId;
      }
      if (!eligible) continue;
      let transform = actorTransform;
      for (const local of chain) transform = composeParentChildTransform(transform, local);
      const customBounds = this.host.bounds?.(actor, component);
      const bounds = customBounds === undefined ? {
        x: transform.position.x, y: transform.position.y,
        width: Math.abs(transform.scale.x), height: Math.abs(transform.scale.y),
      } : customBounds;
      if (!bounds || !Number.isFinite(bounds.x) || !Number.isFinite(bounds.y) || bounds.width <= 0 || bounds.height <= 0) continue;
      result.push({ actor, component, bounds, properties });
    }
  }

  private hidden(target: Candidate | null): boolean {
    const layer = target && this.world.findSceneLayer(target.actor.sceneLayerId!);
    return !!layer && this.host.hidden?.(layer) === true;
  }

  private emit(target: Candidate, event: string): void {
    if (!target.actor.destroyed && !target.component.destroyed && this.host.canRun(target.actor)) {
      this.host.event(target.actor, target.component, event);
    }
  }

  private transition(target: Candidate | null): void {
    if (target?.component === this.focused?.component) return;
    const previous = this.focused, requests = this.requests;
    const pressed = this.pressed;
    this.pressed = null;
    if (pressed) this.host.activation?.(pressed.component, false);
    // The press ends while the focus is still there; its handler may ask for the focus itself (Set Focus) or clear it.
    if (pressed?.component.classId === "2DButtonComponent") this.emit(pressed, "onPressEnd");
    if (this.requests !== requests) return;
    if (previous && this.focused?.component === previous.component) {
      this.focused = null;
      previous.component.setVariable("focused", false);
      this.emit(previous, "onFocusLeave");
    }
    // A leave handler can remove/disable the next target or explicitly redirect focus.
    if (this.focused || !target) return;
    const live = this.candidates(this.hidden(target)).find((entry) => entry.component === target.component);
    if (!live) return;
    this.focused = live;
    if (previous?.actor.sceneLayerId !== live.actor.sceneLayerId) this.awaitsRelease = this.direction !== null;
    live.component.setVariable("focused", true);
    this.host.onFocusChange?.(live.actor, live.component);
    this.emit(live, "onFocusEnter");
  }

  /** Revalidate the focused target and return the live candidates, read again only after a leave handler ran. */
  private refreshed(): Candidate[] {
    const candidates = this.candidates();
    const current = candidates.find((entry) => entry.component === this.focused?.component);
    if (this.focused && !current) {
      this.transition(null);
      return this.candidates();
    }
    if (current) this.focused = current;
    return candidates;
  }

  refresh(): void { this.refreshed(); }

  getFocused(): ActorComponent | null { this.refresh(); return this.focused?.component ?? null; }

  /** Whether `component` has the focus as it stands: no revalidation, which in a paused game would take it from what may not run. */
  holds(component: ActorComponent): boolean { return this.focused?.component === component; }

  setFocus(target: unknown): boolean {
    const asked = (entry: Candidate) => target instanceof ActorComponent ? entry.component === target : target instanceof Actor && entry.actor === target;
    const candidate = this.candidates().find(asked) ?? this.candidates(true).find(asked);
    if (!candidate) return false;
    this.requests++;
    this.transition(candidate);
    return this.focused?.component === candidate.component;
  }

  /** Tab: moves the focus that something has to the next in order, among the same live elements of the top layer as a direction. */
  advance(reverse = false): ActorComponent | null {
    const candidates = this.refreshed();
    if (!this.focused || this.hidden(this.focused)) return null;
    this.initialLayer = candidates[0]!.actor.sceneLayerId;
    const index = candidates.findIndex((entry) => entry.component === this.focused?.component);
    let next = index + (reverse ? -1 : 1);
    if (next < 0 || next >= candidates.length) next = this.settings.wrap ? (next + candidates.length) % candidates.length : index;
    this.transition(candidates[next] ?? null);
    return this.getFocused();
  }

  /** Whether something has the focus, as far as the last call knows: Tab is the navigation's key then, else the game's. */
  get hasFocus(): boolean { return this.focused !== null; }

  clearFocus(target?: unknown): void {
    if (target !== undefined && target !== this.focused?.component && target !== this.focused?.actor) return;
    this.transition(null);
  }

  /**
   * Moves the focus that something has. While nothing has it a direction gives none (owner decision): the player walks with
   * the same keys and stick under a HUD, and the next Activate, a jump, would click its button.
   */
  move(direction: FocusDirection): void {
    const candidates = this.refreshed();
    if (this.hidden(this.focused)) return;
    const current = this.focused;
    if (!current) return;
    const horizontal = direction === "left" || direction === "right";
    const sign = direction === "right" || direction === "up" ? 1 : -1;
    // Before an authored neighbor, as an arrow key on the focused control in the view never reaches navigation.
    if (this.host.adjust?.(current.component, direction)) return;
    const key = `focus${direction[0]!.toUpperCase()}${direction.slice(1)}` as keyof FocusTargetProperties;
    const explicit = current.properties[key];
    if (typeof explicit === "string") {
      // Prefab component IDs are relative to their owning instance. Resolve the
      // local definition even when unavailable, so a disabled sibling cannot
      // redirect navigation into another instance of the same prefab.
      const local = current.actor.components.find((component) => component.sourceId === explicit);
      const sourceMatches = local ? [] : candidates.filter((entry) => entry.component.sourceId === explicit);
      const target = local
        ? candidates.find((entry) => entry.component === local)
        : candidates.find((entry) => entry.component.guid === explicit || entry.actor.guid === explicit)
          ?? (sourceMatches.length === 1 ? sourceMatches[0] : undefined);
      // An authored missing/disabled neighbor stops here; never silently route elsewhere.
      if (target) this.transition(target);
      return;
    }
    const distances = candidates.filter((entry) => entry.component !== current.component).map((entry) => {
      const dx = entry.bounds.x - current.bounds.x, dy = entry.bounds.y - current.bounds.y;
      const along = (horizontal ? dx : dy) * sign, across = Math.abs(horizontal ? dy : dx);
      const reachX = (entry.bounds.width + current.bounds.width) / 2, reachY = (entry.bounds.height + current.bounds.height) / 2;
      // One wholly past this one that overlaps it sideways is in line: a column's narrow elements as much as its wide ones.
      const inLine = along >= (horizontal ? reachX : reachY) - 0.0001 && across < (horizontal ? reachY : reachX);
      return { entry, along, across, cost: inLine ? along : along + across * 3 };
    });
    const forward = distances.filter((entry) => entry.along > 0.0001)
      .sort((a, b) => a.cost - b.cost || a.across - b.across);
    const next = forward[0]?.entry ?? (this.settings.wrap
      ? distances.sort((a, b) => a.along - b.along || a.across - b.across)[0]?.entry : undefined);
    if (next) this.transition(next);
  }

  /**
   * Settings are normalized once and never change, so a disabled navigation never has candidates or a focus, and the
   * fallback bindings are never read once both inputs are configured; neither then needs this tick's work.
   */
  tick(events: readonly RawInputEvent[], device: InputResolver, dt: number, takesInput = true): void {
    if (!this.settings.enabled) return;
    // `events` are what Scene Layer controls receive (`RuntimeInputMode.controlEvents`): none while Scene Only lasts,
    // after a release of everything held, and nothing from a control held when it ends until that control is released.
    // So a held direction or Activate does nothing until pressed again, while a fresh one works at once.
    const usesMapped = !!(this.settings.navigationInputGuid || this.settings.activateInputGuid);
    // Of all the project's inputs it reads these two alone.
    const mapped = usesMapped
      ? (this.mapped ??= InputResolver.follower(device, [this.settings.navigationInputGuid ?? "", this.settings.activateInputGuid ?? ""])).resolve(events, dt)
      : null;
    const defaults = this.settings.navigationInputGuid && this.settings.activateInputGuid
      ? null
      : this.defaults.resolve(events, dt);
    const navigate = this.settings.navigationInputGuid
      ? mapped?.inputs[this.settings.navigationInputGuid]
      : defaults?.inputs.focusNavigate;
    const activate = this.settings.activateInputGuid
      ? mapped?.inputs[this.settings.activateInputGuid]
      : defaults?.inputs.focusActivate;
    // Scene Only (Set Input Mode): no focus and no navigation. A menu hidden meanwhile is active anew when it shows
    // again, so its Initial Focus is given again.
    if (!takesInput) {
      this.clearFocus();
      if (this.initialLayer !== null && !this.hasCandidate(this.initialLayer)) this.initialLayer = null;
      return;
    }
    // A tick without focus input only revalidates the focus; where that needs the focused target alone, it reads no other.
    const idle = this.direction === null && !navigate?.held && !navigate?.started && !navigate?.released &&
      !activate?.started && !activate?.released;
    // Without a focus no input does anything here, so such a tick is as cheap while the player walks and jumps.
    if (idle && this.revalidateFocusedAlone()) return;
    const direction = directionOf(navigate?.held ? navigate.value : undefined);
    if (this.unfocusedOwnerHolds()) { this.direction = direction; return; }
    const candidates = this.refreshed();
    const layer = candidates[0]?.actor.sceneLayerId ?? null;
    if (layer !== this.initialLayer) {
      this.initialLayer = layer;
      const initial = candidates.find((entry) => entry.properties.focusInitial);
      if (initial) this.transition(initial);
    }
    const pulse = !navigate?.held && navigate?.started ? directionOf(navigate.activeValue) : null;
    // Let go is no direction: a worn stick rests a little off its middle, which an input without a dead zone reports for good.
    if (!direction || navigate?.started) this.awaitsRelease = false;
    if (pulse) this.move(pulse);
    if (this.awaitsRelease) this.direction = direction;
    else if (direction !== this.direction || direction !== null && navigate?.started) {
      this.direction = direction;
      this.repeatRemaining = this.settings.repeatDelay;
      if (direction) this.move(direction);
    } else if (direction) {
      this.repeatRemaining -= dt;
      if (this.repeatRemaining <= 0) {
        this.move(direction);
        this.repeatRemaining = this.settings.repeatInterval;
      }
    }
    // A release and repress between ticks ends the previous press first.
    // Keep a final held press pending; a completed tap still ends this tick.
    const releaseBeforeStart = activate?.started && activate.released && (activate.held || this.pressed !== null);
    if (releaseBeforeStart) this.releaseActivation(activate.cancelled);
    if (activate?.started) {
      // While nothing has the focus the press is the game's alone, as in Unreal: a jump with Space clicks nothing in a HUD.
      this.refresh();
      this.pressed = this.hidden(this.focused) ? null : this.focused;
      if (this.pressed) this.host.activation?.(this.pressed.component, true);
      if (this.pressed?.component.classId === "2DButtonComponent") this.emit(this.pressed, "onPressStart");
    }
    if (activate?.released && (!releaseBeforeStart || !activate.held)) this.releaseActivation(activate.cancelled);
  }

  private hasCandidate(layerId: string): boolean {
    const found = this.focusedScratch;
    for (const entry of this.focusTargets().byLayer.get(layerId) ?? []) {
      this.collect(entry, found);
      if (found.length > 0) break;
    }
    const any = found.length > 0;
    found.length = 0;
    return any;
  }

  /**
   * An idle tick's `refreshed()` when its answer is known from the focused target alone, which it then refreshes; false
   * otherwise (those that can take focus for the first time get their `focused` value here, as `candidates` gives it).
   * That holds while no layer above the focused target's has a candidate (a picture or a fade over a menu has none), its
   * layer is the one navigation last started in (`initialLayer`), and the target is still a candidate: the walk would
   * stop at that layer with it among its candidates, so the focus and the owning layer stay as they are. Any other case
   * (the focus lost, a menu opened above it, no focus) takes the full walk.
   */
  private revalidateFocusedAlone(): boolean {
    const focused = this.focused;
    if (!focused) return false;
    const targets = this.focusTargets();
    const layerId = focused.actor.sceneLayerId;
    if (!layerId || layerId !== this.initialLayer) return false;
    const layers = this.navigableLayers();
    let at = layers.length - 1;
    while (at >= 0 && layers[at]!.guid !== layerId) if (this.hasCandidate(layers[at--]!.guid)) return false;
    if (at < 0) return false;
    const entry = targets.byLayer.get(layerId)?.find((candidate) => candidate.actor === focused.actor);
    if (!entry) return false;
    const found = this.focusedScratch;
    this.collect(entry, found);
    const current = found.find((candidate) => candidate.component === focused.component);
    found.length = 0;
    if (!current) return false;
    this.giveFirstValues(targets.unset, null);
    this.focused = current;
    return true;
  }

  /**
   * A tick's answer while nothing has the focus, as in every touch HUD, whatever the input: there is no focus to revalidate or move, so the
   * walk settles only which layer owns navigation, and the first candidate from the top names it without the others
   * being collected. False when the owner changed: the full walk then gives its Initial Focus.
   */
  private unfocusedOwnerHolds(): boolean {
    if (this.focused) return false;
    const layers = this.navigableLayers(), targets = this.focusTargets();
    let owner: string | null = null;
    for (let at = layers.length - 1; at >= 0 && owner === null; at--) if (this.hasCandidate(layers[at]!.guid)) owner = layers[at]!.guid;
    if (owner !== this.initialLayer) return false;
    // With no layer left, `candidates` gives none either.
    if (layers.length > 0) this.giveFirstValues(targets.unset, null);
    return true;
  }

  /** One actor's candidates, collected by a tick that reads no more (`revalidateFocusedAlone`, `unfocusedOwnerHolds`) or in Scene Only (`hasCandidate`). */
  private readonly focusedScratch: Candidate[] = [];

  /** `cancelled`: the window lost focus or the gamepad went while the press was held, so it ends without an activation. */
  private releaseActivation(cancelled = false): void {
    this.refresh();
    const pressed = this.pressed;
    this.pressed = null;
    if (!pressed) return;
    this.host.activation?.(pressed.component, false);
    if (pressed.component.classId === "2DButtonComponent") this.emit(pressed, "onPressEnd");
    if (cancelled) return;
    this.refresh();
    if (pressed.component !== this.focused?.component) return;
    this.emit(pressed, "onFocusActivate");
    this.refresh();
    if (pressed.component === this.focused?.component && pressed.component.classId === "2DButtonComponent") this.emit(pressed, "onClick");
  }
}
