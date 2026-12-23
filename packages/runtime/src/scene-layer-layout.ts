import { overlayLayoutKey, resolveOverlayLayout, storedOverlayVisibility, TEXT2D_LINE_WRAP_KEY, UI_CONTROL_2D_CLASS_IDS, type OverlayVisibility, type OverlayLayoutText, type OverlaySafeAreaInsets, type VirtualizedItem, type OverlayLayoutEntry, type OverlayLayoutResult, type OverlayLayoutCanvas, type SerializedActor, type SerializedTransform, type Transform } from "@haptic/core";
import { Actor, ActorComponent } from "@haptic/object-model";
import { samePlainData } from "./plain-data";
import { hasLayerVisibility } from "./scene-layer-visibility";
import { SceneLayerLayoutGate } from "./scene-layer-layout-gate";
import type { SceneLayerWrites } from "./scene-layer-writes";
import { actorLayoutBlocks, actorLayoutName, actorLayoutParentId, actorLayoutVisibility, actorVirtualItem, holdsLayoutDesign, layoutProperties, type SceneLayerTextInputs } from "./scene-layer-layout-inputs";

/** An element's design pose and the pose layout applied from it; `design`: scripts read the design pose (`holdsLayoutDesign`). */
type CachedPose = { authored: SerializedTransform; applied: SerializedTransform; design?: boolean };
/**
 * The variables a slot resizes: a text box's wrap (and, for an unwrapped text its Overflow Policy boxes, where its lines
 * break), a UI control's or Painter's width and height, a Joystick's radius.
 */
const FILL_KEYS = ["wrapWidth", "wrapHeight", TEXT2D_LINE_WRAP_KEY, "width", "height", "radius"] as const;
const FILL_CLASSES: ReadonlySet<string> = new Set(["2DTextComponent", "2DRichTextComponent", "2DPainterComponent", "2DJoystickComponent", ...UI_CONTROL_2D_CLASS_IDS]);

/** How a layer's text lays out: the layout fonts the session measured, and what texts draw beyond their variables. */
export type SceneLayerLayoutText = { layout: OverlayLayoutText; inputs: SceneLayerTextInputs };

/**
 * A 2D Panel's destination as its layout resolved it (`layoutDestWidth`/`layoutDestHeight`): the size it draws, its own
 * world scale, so every panel component of an actor slices for its own size.
 */
export const overlayPanelLayoutDest = new WeakMap<ActorComponent, { destWidth: number; destHeight: number }>();
/** A layout box's laid-out size in its local units (`layoutResolvedWidth`/`layoutResolvedHeight`): its render transform's rectangle. */
export const overlayBoxLayoutSize = new WeakMap<ActorComponent, [number, number]>();
const serialize = (t: Transform): SerializedTransform => ({ position: [t.position.x, t.position.y, t.position.z], rotation: [t.rotation.x, t.rotation.y, t.rotation.z, t.rotation.w], scale: [t.scale.x, t.scale.y, t.scale.z] });
const live = (t: SerializedTransform): Transform => ({ position: { x: t.position[0], y: t.position[1], z: t.position[2] }, rotation: { x: t.rotation[0], y: t.rotation[1], z: t.rotation[2], w: t.rotation[3] }, scale: { x: t.scale[0], y: t.scale[1], z: t.scale[2] } });


/** A serialized actor's `visibility` field, omitted at Visible. */
const visibilityField = (state: OverlayVisibility) => { const stored = storedOverlayVisibility(state); return stored ? { visibility: stored } : {}; };

/** Retains design poses while arranging; script transform edits replace the design pose. */
export class SceneLayerLayout {
  private poses = new WeakMap<Actor | ActorComponent, CachedPose>();
  /** Each element's last laid-out `drawn` and `hitTestable`: a change re-sends its actor's visuals (hidden parts, Hit Test). */
  private inputStates = new WeakMap<Actor | ActorComponent, string>();
  /** Actors whose drawn size a layout changed since `takeResized`: their visuals need sending again. */
  private readonly resized = new Set<Actor>();
  /** Root visuals the last layout sized themselves, and not their actor. */
  private readonly sizedVisuals = new WeakSet<ActorComponent>();
  /** Each layer's last laid-out inputs; layout reads but never mutates them. */
  private readonly inputs = new Map<string, unknown[]>();
  private readonly results = new Map<string, OverlayLayoutResult>();
  private readonly owners = new Map<string, Array<Actor | ActorComponent>>();
  /** Recognises an unchanged layer before its inputs are built; see `SceneLayerLayoutGate`. */
  private readonly gate: SceneLayerLayoutGate;
  /** The last `update` found nothing the layout reads changed since its layer was laid out. */
  unchanged = false;

  /** With `writes`, a layer is checked only for the actors written since its last layout. */
  constructor(writes?: SceneLayerWrites) {
    this.gate = new SceneLayerLayoutGate(writes);
  }

  entries(layerId: string): ReadonlyMap<string, OverlayLayoutEntry> { return this.results.get(layerId)?.entries ?? new Map(); }
  /** The design pose: reused while the live pose is still the one layout applied. */
  private authored(target: Actor | ActorComponent): SerializedTransform {
    const current = serialize(target.transform), cached = this.poses.get(target);
    const designWritten = cached?.design === true && target instanceof Actor && !holdsLayoutDesign(target);
    if (cached && !designWritten && samePlainData(cached.applied, current)) return cached.authored;
    if (cached && target instanceof Actor && target.poseWrittenByPhysics) {
      // Physics moved the pose layout placed (a body simulates where its actor draws, and only moves and turns it): the
      // design pose moves by as much and keeps its size, so the next layout draws the actor where the body is.
      const a = cached.applied.position, c = current.position, d = cached.authored.position;
      cached.authored = { position: [d[0] + c[0] - a[0], d[1] + c[1] - a[1], d[2] + c[2] - a[2]], rotation: current.rotation, scale: cached.authored.scale };
      cached.applied = current;
      return cached.authored;
    }
    // A write over the pose layout applied (a slotted element's) replaces only what it wrote: the location or its Z
    // alone (the Z-Order, which layout never places), the rotation, the scale. One in design space is the whole pose.
    const authored: SerializedTransform = !cached || designWritten ? current : {
      position: cached.applied.position[0] === current.position[0] && cached.applied.position[1] === current.position[1]
        ? [cached.authored.position[0], cached.authored.position[1], current.position[2]] : current.position,
      rotation: samePlainData(cached.applied.rotation, current.rotation) ? cached.authored.rotation : current.rotation,
      scale: samePlainData(cached.applied.scale, current.scale) ? cached.authored.scale : current.scale,
    };
    this.poses.set(target, { authored, applied: current });
    return authored;
  }
  /**
   * The authored values of what Fill wrote to a component (`ActorComponent.layoutAuthored`, which forgets a value
   * anything else wrote since), so the layout always reads the authored size.
   */
  private sized(component: ActorComponent, text: SceneLayerTextInputs | undefined): Record<string, unknown> {
    const properties = layoutProperties(component, text);
    if (!component.hasLayoutSizes) return properties;
    for (const key of FILL_KEYS) {
      const held = component.layoutAuthored(key);
      if (!held.found) continue;
      if (held.authored === undefined) delete properties[key]; else properties[key] = held.authored;
    }
    return properties;
  }
  /**
   * Write the sizes Fill gave a component to its variables (or restore the authored ones); true when one changed. The
   * component keeps each authored value beside the one written (`setLayoutSize`), so script reads return it.
   */
  private applySize(component: ActorComponent, authored: Readonly<Record<string, unknown>>, laidOut: Readonly<Record<string, unknown>>): boolean {
    let changed = false;
    for (const key of FILL_KEYS) {
      const want = laidOut[key];
      if (want === authored[key]) {
        const held = component.layoutAuthored(key);
        if (!held.found) continue;
        component.releaseLayoutSize(key);
        component.setVariable(key, held.authored);
        changed = true;
        continue;
      }
      if (typeof want !== "number") continue;
      component.setLayoutSize(key, authored[key], want);
      if (component.getVariable(key) === want) continue;
      component.setVariable(key, want);
      changed = true;
    }
    return changed;
  }
  /** `source` as the gate compares it: live variables, which hold the sizes Fill wrote, not the authored ones. */
  private recordable(source: SerializedActor[], owners: ReadonlyArray<Actor | ActorComponent>, text: SceneLayerTextInputs | undefined): SerializedActor[] {
    const filled = new Map<string, ActorComponent>();
    for (const owner of owners) if (owner instanceof ActorComponent && owner.hasLayoutSizes) filled.set(owner.guid, owner);
    if (filled.size === 0) return source;
    return source.map(actor => actor.components.some(c => filled.has(c.id))
      ? { ...actor, components: actor.components.map(c => { const live = filled.get(c.id); return live ? { ...c, properties: layoutProperties(live, text) } : c; }) }
      : actor);
  }
  /** Write a layout's poses and sizes to its actors and components, from the design poses and sizes in `source` it was laid out from. */
  private place(result: OverlayLayoutResult, source: readonly SerializedActor[], byId: ReadonlyMap<string, Actor>): void {
    const apply = (target: Actor | ActorComponent, transform: SerializedTransform) => {
      target.transform = live(transform);
      const cache = this.poses.get(target);
      if (cache) cache.applied = serialize(target.transform);
    };
    const designs = new Map(source.map(actor => [actor.id, actor.transform] as const));
    const authoredProperties = new Map(source.flatMap(actor => actor.components.map(c => [c.id, c.properties] as const)));
    // A top-level actor (no parent actor in the layer) is placed from its design pose by its Canvas slot.
    const topLevel = (actor: SerializedActor) => !actor.parentId || !designs.has(actor.parentId);
    for (const actor of result.actors) {
      const target = byId.get(actor.id); if (!target) continue;
      apply(target, actor.transform);
      // Scripts read and write a top-level actor's design pose, wherever its anchors and Alignment placed it for the view.
      const design = designs.get(actor.id);
      target.setLayoutDesign(design && topLevel(actor) && !samePlainData(design, serialize(target.transform)) ? live(design) : null);
      const pose = this.poses.get(target);
      if (pose) pose.design = holdsLayoutDesign(target);
      const components = new Map(target.components.map(c => [c.guid, c]));
      for (const c of actor.components) {
        const component = components.get(c.id); if (!component) continue;
        if (c.transform) apply(component, c.transform);
        const design = this.poses.get(component)?.authored.scale, scale = c.transform?.scale;
        if (!c.parentId && design && scale && (scale[0] !== design[0] || scale[1] !== design[1])) {
          // An actor's only visual may have been sent as the actor's own mesh: sized apart from it, it is a part.
          if (!this.sizedVisuals.has(component)) this.resized.add(target);
          this.sizedVisuals.add(component);
        } else this.sizedVisuals.delete(component);
        if (FILL_CLASSES.has(c.classId) && this.applySize(component, authoredProperties.get(c.id) ?? {}, c.properties)) this.resized.add(target);
      }
    }
  }
  /** The actors whose drawn size the layouts since the last call changed. */
  takeResized(): Actor[] {
    const actors = [...this.resized];
    this.resized.clear();
    return actors;
  }
  /**
   * Lay a layer out (null when nothing it reads changed). `canvas` is its design canvas and the view it shows: top-level
   * elements follow the view by their Canvas slots from their design poses, which a script's transform write replaces.
   */
  update(layerId: string, actors: readonly Actor[], texturePixelSizes: Readonly<Record<string, { width: number; height: number }>> = {}, safeAreaInsets: Partial<OverlaySafeAreaInsets> = {}, text?: SceneLayerLayoutText, canvas?: OverlayLayoutCanvas): OverlayLayoutResult | null {
    const textInputs = text?.inputs;
    // Nothing the layout reads has changed since it last ran: skip building its inputs.
    this.unchanged = this.gate.unchanged(layerId, actors, this.owners.get(layerId), texturePixelSizes, safeAreaInsets, textInputs, canvas);
    if (this.unchanged) return null;
    const owners = actors.filter(actor => actor.sceneLayerId === layerId && !actor.destroyed).flatMap(actor => [actor, ...actor.components.filter(component => !component.destroyed)]);
    const source: SerializedActor[] = actors.filter(a => a.sceneLayerId === layerId && !a.destroyed).map(a => ({
      id: a.guid, classId: a.classId, name: actorLayoutName(a), parentId: actorLayoutParentId(a),
      transform: this.authored(a), visible: true, locked: false, folderId: null,
      ...actorLayoutBlocks(a), ...visibilityField(actorLayoutVisibility(a)),
      components: a.components.filter(c => !c.destroyed).map(c => ({ id: c.guid, classId: c.classId, parentId: c.parentId, transform: this.authored(c), properties: this.sized(c, textInputs) })),
    }));
    const virtualItems: Record<string, VirtualizedItem> = {};
    for (const actor of actors) {
      const item = actor.sceneLayerId === layerId ? actorVirtualItem(actor) : undefined;
      if (item) virtualItems[actor.guid] = item;
    }
    const sizes = source.flatMap(actor => actor.components.flatMap(component => {
      const guid = component.properties.textureGuid;
      if (typeof guid !== "string") return [];
      const size = texturePixelSizes[guid];
      return [[guid, size?.width, size?.height]];
    }));
    const inputs = [source, sizes, { ...safeAreaInsets }, virtualItems, textInputs?.fontsRevision, canvas ? JSON.stringify(canvas) : ""];
    const previousInputs = this.inputs.get(layerId);
    const previousOwners = this.owners.get(layerId);
    if (previousInputs && previousOwners && samePlainData(previousInputs, inputs) && previousOwners.length === owners.length && owners.every((owner, index) => previousOwners[index] === owner)) {
      // Equal to what was laid out, so what was read now stands in for it; a write that put back a pose or size layout
      // read (a script's restores the design pose first) gets the laid-out one again.
      const previous = this.results.get(layerId);
      if (previous) this.place(previous, source, new Map(actors.map(a => [a.guid, a])));
      this.gate.record(layerId, actors, previousOwners, texturePixelSizes, safeAreaInsets, this.recordable(source, previousOwners, textInputs), virtualItems, textInputs, canvas);
      return null;
    }
    const result = resolveOverlayLayout(source, { safeAreaInsets, virtualItems, textureSize: (guid) => texturePixelSizes[guid], text: text?.layout, includeUnmanagedBounds: true, canvas });
    const byId = new Map(actors.map(a => [a.guid, a]));
    this.place(result, source, byId);
    /**
     * What draws follows from the laid-out Visibility (`OverlayLayoutEntry.drawn`): written to the element's `visible`,
     * which the renderer, input and focus read; a change of it or of `hitTestable` sends the actor's visuals again.
     */
    const settle = (target: Actor | ActorComponent, key: string): boolean => {
      const entry = result.entries.get(key);
      // Only Visibility decides the visuals' Hit Test (a disabled or unrealized element is not interactive either way).
      const drawn = entry?.drawn !== false, state = `${drawn}|${entry?.hitTestable !== false || entry.interactive === false}`;
      if (hasLayerVisibility(target) && target.getVariable("visible") !== drawn) target.setVariable("visible", drawn);
      // Visuals are first sent drawn and hit-testable.
      const before = this.inputStates.get(target) ?? "true|true";
      this.inputStates.set(target, state);
      return before !== state;
    };
    for (const actor of result.actors) {
      const target = byId.get(actor.id); if (!target) continue;
      if (settle(target, actor.id)) this.resized.add(target);
      const components = new Map(target.components.map(c => [c.guid, c]));
      let resized = false;
      for (const c of actor.components) {
        const component = components.get(c.id); if (!component) continue;
        if (settle(component, overlayLayoutKey(actor.id, c.id))) resized = true;
        const boxWidth = c.properties.layoutResolvedWidth, boxHeight = c.properties.layoutResolvedHeight;
        if (typeof boxWidth === "number" && typeof boxHeight === "number") overlayBoxLayoutSize.set(component, [boxWidth, boxHeight]);
        if (c.classId === "2DPanelComponent") {
          const before = overlayPanelLayoutDest.get(component);
          const width = c.properties.layoutDestWidth, height = c.properties.layoutDestHeight;
          if (typeof width === "number" && typeof height === "number") {
            if (before?.destWidth !== width || before.destHeight !== height) { overlayPanelLayoutDest.set(component, { destWidth: width, destHeight: height }); resized = true; }
          } else if (before) { overlayPanelLayoutDest.delete(component); resized = true; }
        }
      }
      if (resized) this.resized.add(target);
    }
    this.results.set(layerId, result);
    this.inputs.set(layerId, inputs);
    this.owners.set(layerId, owners);
    this.gate.record(layerId, actors, owners, texturePixelSizes, safeAreaInsets, this.recordable(source, owners, textInputs), virtualItems, textInputs, canvas);
    return result;
  }
  remove(layerId: string): void {
    this.results.delete(layerId); this.inputs.delete(layerId); this.owners.delete(layerId); this.gate.remove(layerId);
  }
  clear(): void {
    this.results.clear(); this.inputs.clear(); this.owners.clear(); this.gate.clear(); this.poses = new WeakMap(); this.inputStates = new WeakMap();
    this.resized.clear();
  }
}

