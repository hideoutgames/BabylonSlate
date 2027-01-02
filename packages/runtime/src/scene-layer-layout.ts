import { keepOverlayLayout, overlayCanvasDesignPosition, overlayLayoutKey, overlayRotationAngle, sameOverlayCanvasPlacement, overlayLayoutTraits, overlayTextMeasuresAlike, resolveOverlayLayout, sameOverlayLayoutTraits, storedOverlayVisibility, TEXT2D_LINE_WRAP_KEY, UI_CONTROL_2D_CLASS_IDS, type OverlayVisibility, type OverlayCanvasPlacement, type OverlayLayoutText, type OverlayLayoutTraits, type OverlaySafeAreaInsets, type VirtualizedItem, type KeptOverlayLayout, type OverlayLayoutEntry, type OverlayLayoutOptions, type OverlayLayoutResult, type OverlayLayoutCanvas, type SerializedActor, type SerializedTransform, type Transform } from "@haptic/core";
import { Actor, ActorComponent } from "@haptic/object-model";
import { samePlainData } from "./plain-data";
import { hasLayerVisibility } from "./scene-layer-visibility";
import { SceneLayerActorRecord } from "./scene-layer-layout-record";
import { noteLayoutUpdateCheck, verifyingLayoutUpdates } from "./scene-layer-layout-verification";
import type { SceneLayerWrites } from "./scene-layer-writes";
import { actorLayoutBlocks, actorLayoutName, actorLayoutParentId, actorLayoutVisibility, actorVirtualItem, holdsLayoutDesign, layoutProperties, type SceneLayerTextInputs } from "./scene-layer-layout-inputs";

/**
 * An element's design pose and the pose layout applied from it; `design`: scripts read the design pose
 * (`holdsLayoutDesign`). An actor also has what its last layout gave it whatever physics did since: `placement` (a
 * top-level one's) or `laid`; `physics`: physics wrote the pose it holds, and no layout has placed it since.
 */
type CachedPose = {
  authored: SerializedTransform; applied: SerializedTransform; design?: boolean;
  placement?: OverlayCanvasPlacement; laid?: SerializedTransform; physics?: boolean;
};
/**
 * The variables a slot resizes: a text box's wrap (and, for an unwrapped text its Overflow Policy boxes, where its lines
 * break), a UI control's or Painter's width and height, a Joystick's radius.
 */
const FILL_KEYS = ["wrapWidth", "wrapHeight", TEXT2D_LINE_WRAP_KEY, "width", "height", "radius"] as const;
const TEXT_CLASSES: ReadonlySet<string> = new Set(["2DTextComponent", "2DRichTextComponent"]);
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
const NO_ENTRIES: ReadonlyMap<string, OverlayLayoutEntry> = new Map();
const NO_ACTORS: ReadonlyMap<string, SerializedActor> = new Map();
/** A top-level actor drawn where its design pose is. */
const NO_PLACEMENT: OverlayCanvasPlacement = { offset: [0, 0], shift: [0, 0] };

/** A top-level actor of a layer and every actor under it, in layout order: laid out together, and apart from the rest. */
interface LayoutTree {
  members: SceneLayerActorRecord[];
  traits: OverlayLayoutTraits | null;
  /** The keys of its entries. */
  keys: string[];
  /** The wraps its layout measured each text at. */
  textWraps: OverlayLayoutResult["textWraps"];
  /** Its layout, to be updated with what writes change; null for a tree too small for a part to be less than the whole. */
  kept: KeptOverlayLayout | null;
}

/** The virtualized items among a tree's actors, by guid. */
function virtualItemsOf(tree: LayoutTree): Record<string, VirtualizedItem> {
  const items: Record<string, VirtualizedItem> = {};
  for (const { actor, item } of tree.members) if (item) items[actor.guid] = item;
  return items;
}

/** Actors a tree has from which its layout is kept. */
const KEPT_TREE_ACTORS = 3;

/** An entry to send, and the pose the layout gave its component. */
export interface SceneLayerLaidEntry {
  entry: OverlayLayoutEntry;
  transform: SerializedTransform | undefined;
  /** A scrolling box's place in layout order: its top-level actor's in the World, then its own under it. */
  scrollOrder?: readonly [tree: number, place: number];
}

/** One layer as last laid out. */
interface LayerState {
  /** The very list laid out: the same array holds the same actors, so only their writes can tell them apart. */
  list: readonly Actor[] | null;
  /** The layer's live actors by guid, in layout order. */
  records: Map<string, SceneLayerActorRecord>;
  trees: Map<string, LayoutTree>;
  /** What the elements of the whole layer switch on for all of them. */
  traits: OverlayLayoutTraits | null;
  entries: Map<string, OverlayLayoutEntry>;
  /** What the layout measured each texture it met at, and what every texture measures. */
  textures: Map<string, { width: unknown; height: unknown }>;
  texturePixelSizes: Readonly<Record<string, { width: number; height: number }>>;
  safeArea: unknown[];
  canvas: string;
  /** The canvas the last update was given, and its text. */
  canvasSeen: OverlayLayoutCanvas | undefined;
  canvasSeenKey: string;
  fontsRevision: number | undefined;
  revealRevision: number | undefined;
  /** Whether an actor has a Rich Text, whose reveal the layout reads. */
  richText: boolean;
  /** Set while a layout is under way: one that threw is made again from scratch. */
  incomplete: boolean;
  /** What changed since `takeChanges`. */
  laid: Map<string, SceneLayerLaidEntry>;
  removed: Set<string>;
}

const sameValue = (a: unknown, b: unknown): boolean => a === b || (a !== a && b !== b);
/** Whether `b` lays elements out as `a` did: a layer's bounds are always measured, so a hidden or clipped element switches nothing more on for one that lays out. */
const sameTraits = (a: OverlayLayoutTraits | null, b: OverlayLayoutTraits): boolean =>
  !!a && a.layout === b.layout && a.canvas === b.canvas && (a.layout || a.canvas || a.visibility === b.visibility);

/** Those of `actors` that are in the layer. */
const actorsOf = (layerId: string, actors: readonly Actor[]): Actor[] => actors.filter((actor) => actor.sceneLayerId === layerId && !actor.destroyed);

/**
 * Lays Scene Layers out. Retains design poses while arranging; script transform edits replace the design pose.
 *
 * A top-level actor and everything under it never read or move another's, so a layer is kept as those trees
 * (`LayoutTree`): an update reads again the actors written since the last one, and lays out, places and reports only
 * the trees whose inputs those writes changed or whose actors came or went. Of such a tree, only the actors written or new,
 * what they or those that went are under, and what these then place otherwise lay out again (`KeptOverlayLayout`), as
 * long as the elements that stayed are the ones they were (words, sizes, poses, slots and Visibility may change). A change every tree reads (the canvas, the safe area, the
 * fonts, a trait of the whole layer) lays them all out.
 */
export class SceneLayerLayout {
  private poses = new WeakMap<Actor | ActorComponent, CachedPose>();
  /** Each element's last laid-out `drawn` and `hitTestable`: a change re-sends its actor's visuals (hidden parts, Hit Test). */
  private inputStates = new WeakMap<Actor | ActorComponent, string>();
  /** Actors whose drawn size a layout changed since `takeResized`: their visuals need sending again, unless they were since (`noteSent`). */
  private readonly resized = new Map<Actor, { sent: boolean }>();
  /** Root visuals the last layout sized themselves, and not their actor. */
  private readonly sizedVisuals = new WeakSet<ActorComponent>();
  private readonly scrollOrders = new WeakMap<OverlayLayoutEntry, readonly [tree: number, place: number]>();
  private readonly layers = new Map<string, LayerState>();
  private readonly writes: SceneLayerWrites | undefined;
  /** The last `update` found nothing the layout reads changed since its layer was laid out. */
  unchanged = false;
  /** A layout since `takeVisibilityChange` read another Visibility of an element than the one before it. */
  private visibilityChanged = false;

  /** Actors a layout moved since `takeMoved`, for another reason than that physics had moved them. */
  private readonly moved = new Set<Actor>();
  /** Told before a layout moves an actor so, with where it goes. */
  private readonly moving: ((actor: Actor, to: SerializedTransform) => void) | undefined;

  /** With `writes`, a layer is checked only for the actors written since its last layout. */
  constructor(writes?: SceneLayerWrites, moving?: (actor: Actor, to: SerializedTransform) => void) {
    this.writes = writes;
    this.moving = moving;
  }

  /** The actors layouts moved since the last call (`place`): their bodies go with them. */
  takeMoved(): Actor[] {
    if (this.moved.size === 0) return [];
    const moved = [...this.moved];
    this.moved.clear();
    return moved;
  }

  /** Whether layout drew `actor` elsewhere than its own pose says: after a write of that pose, only a layout knows where it is drawn. */
  displaces(actor: Actor): boolean {
    const cached = this.poses.get(actor);
    return !!cached && !samePlainData(cached.authored, cached.applied);
  }

  entries(layerId: string): ReadonlyMap<string, OverlayLayoutEntry> { return this.layers.get(layerId)?.entries ?? NO_ENTRIES; }
  /** The design pose: reused while the live pose is still the one layout applied. */
  private authored(target: Actor | ActorComponent): SerializedTransform {
    const current = serialize(target.transform), cached = this.poses.get(target);
    const designWritten = cached?.design === true && target instanceof Actor && !holdsLayoutDesign(target);
    if (cached && !designWritten && samePlainData(cached.applied, current)) return cached.authored;
    if (cached && target instanceof Actor && target.poseWrittenByPhysics) {
      // Physics moved the pose layout placed (a body simulates where its actor draws, and only moves and turns it): the
      // design pose is the one that placement draws there, at the size it had.
      const a = cached.applied.position, c = current.position, d = cached.authored.position;
      const position: SerializedTransform["position"] = cached.placement
        ? [...overlayCanvasDesignPosition([c[0], c[1]], overlayRotationAngle(current.rotation), cached.placement), c[2]]
        : [d[0] + c[0] - a[0], d[1] + c[1] - a[1], d[2] + c[2] - a[2]];
      cached.authored = { position, rotation: current.rotation, scale: cached.authored.scale };
      cached.applied = current;
      cached.physics = true;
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
  /**
   * Write an actor's laid-out poses and sizes to it and its components, from the design poses and sizes it was laid out
   * from. `placement` is how the layout placed a top-level actor from its design pose, null for one under another.
   *
   * This is what tells the two causes of a drawn pose apart: where physics wrote the pose and layout gives the actor just
   * what it gave it before (`placement`, or a child's pose under its parent), physics is all that moved it. A top-level
   * actor then stays where its body is, to the bit, and a slotted one returns to its slot. Whatever else changes a pose
   * is layout moving the actor (`moved`), and its body goes with it.
   */
  private place(record: SceneLayerActorRecord, actor: SerializedActor, placement: OverlayCanvasPlacement | null): void {
    const apply = (target: Actor | ActorComponent, transform: SerializedTransform) => {
      target.transform = live(transform);
      const cache = this.poses.get(target);
      if (cache) cache.applied = serialize(target.transform);
    };
    const target = record.actor, design = record.source.transform, topLevel = placement !== null;
    const before = this.poses.get(target), held = serialize(target.transform);
    const physicsAlone = !!before?.physics && (topLevel
      ? sameOverlayCanvasPlacement(before.placement, placement) && samePlainData(held.scale, actor.transform.scale)
      : samePlainData(before.laid, actor.transform));
    if (!physicsAlone && !samePlainData(held, actor.transform)) {
      this.moving?.(target, actor.transform);
      this.moved.add(target);
    }
    if (!physicsAlone || !topLevel) apply(target, actor.transform);
    if (before) {
      before.physics = false;
      before.placement = placement ?? undefined;
      before.laid = topLevel ? undefined : actor.transform;
    }
    // A top-level actor (no parent actor in the layer) is placed from its design pose by its Canvas slot: scripts read and
    // write that pose, wherever its anchors and Alignment placed it for the view.
    target.setLayoutDesign(topLevel && !samePlainData(design, serialize(target.transform)) ? live(design) : null);
    const pose = this.poses.get(target);
    if (pose) pose.design = holdsLayoutDesign(target);
    const components = new Map(target.components.map(c => [c.guid, c]));
    const authored = new Map(record.source.components.map(c => [c.id, c.properties] as const));
    for (const c of actor.components) {
      const component = components.get(c.id); if (!component) continue;
      if (c.transform) apply(component, c.transform);
      const design = this.poses.get(component)?.authored.scale, scale = c.transform?.scale;
      if (!c.parentId && design && scale && (scale[0] !== design[0] || scale[1] !== design[1])) {
        // An actor's only visual may have been sent as the actor's own mesh: sized apart from it, it is a part.
        if (!this.sizedVisuals.has(component)) this.resized.set(target, { sent: false });
        this.sizedVisuals.add(component);
      } else this.sizedVisuals.delete(component);
      if (FILL_CLASSES.has(c.classId) && this.applySize(component, authored.get(c.id) ?? {}, c.properties)) this.resized.set(target, { sent: false });
    }
  }
  /**
   * What draws follows from the laid-out Visibility (`OverlayLayoutEntry.drawn`): written to the element's `visible`,
   * which the renderer, input and focus read; a change of it or of `hitTestable` sends the actor's visuals again, as
   * does a Panel's destination size.
   */
  private settle(target: Actor, actor: SerializedActor, entries: ReadonlyMap<string, OverlayLayoutEntry>): void {
    const settled = (element: Actor | ActorComponent, key: string): boolean => {
      const entry = entries.get(key);
      // Only Visibility decides the visuals' Hit Test (a disabled or unrealized element is not interactive either way).
      const drawn = entry?.drawn !== false, state = `${drawn}|${entry?.hitTestable !== false || entry.interactive === false}`;
      if (hasLayerVisibility(element) && element.getVariable("visible") !== drawn) element.setVariable("visible", drawn);
      // Visuals are first sent drawn and hit-testable.
      const before = this.inputStates.get(element) ?? "true|true";
      this.inputStates.set(element, state);
      return before === state;
    };
    let resized = !settled(target, actor.id);
    const components = new Map(target.components.map(c => [c.guid, c]));
    for (const c of actor.components) {
      const component = components.get(c.id); if (!component) continue;
      if (!settled(component, overlayLayoutKey(actor.id, c.id))) resized = true;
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
    if (resized) this.resized.set(target, { sent: false });
  }
  /** The actors whose drawn size the layouts since the last call changed, and whether their visuals were sent at it since. */
  takeResized(): Array<[actor: Actor, sent: boolean]> {
    const actors = Array.from(this.resized, ([actor, { sent }]): [Actor, boolean] => [actor, sent]);
    this.resized.clear();
    return actors;
  }
  /** An actor's visuals were just sent, at the size it was last laid out at. */
  noteSent(actor: Actor): void {
    const resized = this.resized.get(actor);
    if (resized) resized.sent = true;
  }
  /** Whether an element's Visibility changed since the last call, as laid out: what decides which visuals take a hit. */
  takeVisibilityChange(): boolean {
    const changed = this.visibilityChanged;
    this.visibilityChanged = false;
    return changed;
  }
  /** What the layout reads from an actor: its design pose, its layout blocks and its live components. */
  private read(actor: Actor, text: SceneLayerTextInputs | undefined): SerializedActor {
    return {
      id: actor.guid, classId: actor.classId, name: actorLayoutName(actor), parentId: actorLayoutParentId(actor),
      transform: this.authored(actor), visible: true, locked: false, folderId: null,
      ...actorLayoutBlocks(actor), ...visibilityField(actorLayoutVisibility(actor)),
      components: actor.components.filter(c => !c.destroyed).map(c => ({ id: c.guid, classId: c.classId, parentId: c.parentId, transform: this.authored(c), properties: this.sized(c, text) })),
    };
  }
  /**
   * Lay a layer out (null when nothing it reads changed). `canvas` is its design canvas and the view it shows: top-level
   * elements follow the view by their Canvas slots from their design poses, which a script's transform write replaces.
   * What was laid out, and the keys that went, wait in `takeChanges`.
   */
  update(layerId: string, actors: readonly Actor[], texturePixelSizes: Readonly<Record<string, { width: number; height: number }>> = {}, safeAreaInsets: Partial<OverlaySafeAreaInsets> = {}, text?: SceneLayerLayoutText, canvas?: OverlayLayoutCanvas): { entries: ReadonlyMap<string, OverlayLayoutEntry> } | null {
    const inputs = text?.inputs;
    let state = this.layers.get(layerId);
    if (!state) this.layers.set(layerId, state = createState());
    // Written again only for another object: each tick hands on the canvas it had.
    if (state.canvasSeen !== canvas) { state.canvasSeen = canvas; state.canvasSeenKey = canvas ? JSON.stringify(canvas) : ""; }
    // A layout that threw half way: everything is read, laid out and sent again.
    const retry = state.incomplete, { safeArea } = state;
    const all = state.traits === null || retry || state.fontsRevision !== inputs?.fontsRevision || state.canvas !== state.canvasSeenKey ||
      !sameValue(safeAreaInsets.left, safeArea[0]) || !sameValue(safeAreaInsets.right, safeArea[1]) ||
      !sameValue(safeAreaInsets.top, safeArea[2]) || !sameValue(safeAreaInsets.bottom, safeArea[3]);
    // Some text revealed letters or draws another text: only the Rich Texts can tell which.
    const revealed = state.revealRevision !== inputs?.revealRevision && state.richText;
    const written = retry ? undefined : this.writes?.written(layerId);
    // The check below runs for every layer in every tick, and in most finds nothing: it makes no list and no function then,
    // which is why what follows a change stands in a function of its own.
    const changes = this.changes;
    changes.changed.length = changes.added.length = changes.left.length = 0;
    changes.all = all;
    let listed: Actor[] | null = null;
    if (written && state.list === actors) {
      if (written.size > 0) {
        const check = this.checking;
        check.state = state; check.layerId = layerId; check.inputs = inputs; check.revealed = revealed; check.elsewhere = false;
        written.forEach(this.checkWritten);
        if (check.elsewhere) listed = actorsOf(layerId, actors);
      }
      if (revealed && !listed) for (const record of state.records.values()) if (record.richText && !written.has(record.actor) && !record.holds(inputs, revealed)) changes.changed.push(record);
    } else listed = actorsOf(layerId, actors);
    if (listed) this.listChanges(state, listed, written, inputs, revealed, retry);
    this.unchanged = !changes.all && !this.texturesChanged(state, texturePixelSizes) && !changes.changed.length && !changes.added.length && !changes.left.length;
    if (this.unchanged) {
      // Whatever was written is not read by the layout: only later writes count.
      state.list = actors;
      state.revealRevision = inputs?.revealRevision;
      this.writes?.take(layerId);
      return null;
    }
    return this.layOut(layerId, state, actors, listed, texturePixelSizes, safeAreaInsets, text, canvas, retry);
  }

  /** What `update` found changed in the layer under way. Lists of its own: nothing of them is kept past it. */
  private readonly changes = { changed: [] as SceneLayerActorRecord[], added: [] as Actor[], left: [] as SceneLayerActorRecord[], all: false };
  /** What `checkWritten` checks against, and whether an actor that was written is in the layer no more. */
  private readonly checking: { state: LayerState | null; layerId: string; inputs: SceneLayerTextInputs | undefined; revealed: boolean; elsewhere: boolean } =
    { state: null, layerId: "", inputs: undefined, revealed: false, elsewhere: false };
  private readonly checkWritten = (actor: Actor): void => {
    const check = this.checking, record = check.elsewhere ? undefined : check.state!.records.get(actor.guid);
    if (record?.actor !== actor) return;
    if (actor.sceneLayerId !== check.layerId || actor.destroyed) check.elsewhere = true;
    else if (!record.holds(check.inputs, check.revealed)) this.changes.changed.push(record);
  };

  /** Finds, among the actors a layer lists now, those that changed, came or left. */
  private listChanges(state: LayerState, listed: readonly Actor[], written: ReadonlySet<Actor> | undefined, inputs: SceneLayerTextInputs | undefined, revealed: boolean, retry: boolean): void {
    const { changed, added, left } = this.changes;
    changed.length = 0;
    let before = -1, kept = 0;
    for (const actor of listed) {
      const record = state.records.get(actor.guid);
      if (record?.actor !== actor) { added.push(actor); continue; }
      kept++;
      // List order is layout order: actors that changed places lay out again in theirs.
      if (record.index < before) this.changes.all = true;
      before = record.index;
      // After a layout that threw, what it read of an actor may never have been laid out, or have been put back since.
      if (retry || (!written || written.has(actor) || revealed && record.richText) && !record.holds(inputs, revealed)) changed.push(record);
    }
    if (kept < state.records.size) {
      const live = new Set(listed);
      for (const record of state.records.values()) if (!live.has(record.actor)) left.push(record);
    }
  }

  /** Whether an image the layout measured has another size now. */
  private texturesChanged({ textures }: LayerState, texturePixelSizes: Readonly<Record<string, { width: number; height: number }>>): boolean {
    if (textures.size === 0) return false;
    this.sizesNow = texturePixelSizes;
    this.sizeChanged = false;
    textures.forEach(this.checkSize);
    return this.sizeChanged;
  }
  private sizesNow: Readonly<Record<string, { width: number; height: number }>> = {};
  private sizeChanged = false;
  private readonly checkSize = (size: { width: unknown; height: unknown }, guid: string): void => {
    const now = this.sizesNow[guid];
    if (!sameValue(now?.width, size.width) || !sameValue(now?.height, size.height)) this.sizeChanged = true;
  };

  /** Lays out what `changes` says changed. */
  private layOut(layerId: string, state: LayerState, actors: readonly Actor[], listed: readonly Actor[] | null, texturePixelSizes: Readonly<Record<string, { width: number; height: number }>>,
    safeAreaInsets: Partial<OverlaySafeAreaInsets>, text: SceneLayerLayoutText | undefined, canvas: OverlayLayoutCanvas | undefined, retry: boolean): { entries: ReadonlyMap<string, OverlayLayoutEntry> } | null {
    const inputs = text?.inputs, { changed, added, left } = this.changes, { textures } = state;
    let { all } = this.changes;
    const measured = new Set<string>();
    for (const [guid, size] of textures) {
      const now = texturePixelSizes[guid];
      if (sameValue(now?.width, size.width) && sameValue(now?.height, size.height)) continue;
      measured.add(guid);
      textures.set(guid, { width: now?.width, height: now?.height });
    }
    state.incomplete = true;
    state.texturePixelSizes = texturePixelSizes;

    /** Top-level actors whose trees lay out again, those that do whole, those whose members came or went, and those that may switch something else on for the layer. */
    const dirty = new Set<string>(), whole = new Set<string>(), restructured = new Set<string>(), switching = new Set<string>();
    /** The actors read otherwise than they were laid out, by tree. */
    const reread = new Map<string, Map<string, SerializedActor>>();
    const restored: SceneLayerActorRecord[] = [];
    let regroup = state.trees.size === 0 || added.length > 0 || left.length > 0;
    for (const record of changed) {
      const source = this.read(record.actor, inputs), item = actorVirtualItem(record.actor);
      // Equal to what was laid out, so what was read now stands in for it; a write that put back a pose or size layout
      // read (a script's restores the design pose first) gets the laid-out one again.
      const sameItem = samePlainData(item, record.item);
      if (record.laid && record.sameComponents() && sameItem && this.laysOutAlike(state, record, source, text?.layout)) {
        restored.push(record);
        state.trees.get(record.root)?.kept?.replace(source);
      } else {
        dirty.add(record.root);
        if (!sameItem || !record.laid) whole.add(record.root);
        if (!sameOverlayLayoutTraits(record.source, source)) switching.add(record.root);
        let sources = reread.get(record.root);
        if (!sources) reread.set(record.root, sources = new Map());
        sources.set(source.id, source);
      }
      if (source.parentId !== record.source.parentId) { regroup = true; whole.add(record.root); }
      if (!sameVisibility(source, record.source)) this.visibilityChanged = true;
      record.source = source;
      record.item = item;
    }
    if (listed) {
      const records = new Map<string, SceneLayerActorRecord>();
      listed.forEach((actor, index) => {
        const known = state.records.get(actor.guid);
        const record = known?.actor === actor ? known : new SceneLayerActorRecord(actor, this.read(actor, inputs), actorVirtualItem(actor));
        record.index = index;
        records.set(actor.guid, record);
      });
      state.records = records;
    }
    for (const record of left) {
      dirty.add(record.root); restructured.add(record.root);
      // Another actor under the guid of one that left is not the element laid out.
      if (state.records.has(record.actor.guid)) whole.add(record.root);
    }
    const before = regroup ? this.regroup(state, dirty, whole, restructured) : state.trees;
    if (measured.size) for (const record of state.records.values()) {
      if (record.source.components.some(c => typeof c.properties.textureGuid === "string" && measured.has(c.properties.textureGuid))) { dirty.add(record.root); whole.add(record.root); }
    }

    // What any tree switches on for the whole layer: another answer lays every tree out again.
    const traits = { layout: false, visibility: false, textClips: false, canvas: false };
    for (const [root, tree] of state.trees) {
      if (all || !tree.traits || whole.has(root) || restructured.has(root) || switching.has(root)) tree.traits = overlayLayoutTraits(tree.members.map(record => record.source), canvas);
      traits.layout ||= tree.traits.layout; traits.visibility ||= tree.traits.visibility;
      traits.textClips ||= tree.traits.textClips; traits.canvas ||= tree.traits.canvas;
    }
    if (!sameTraits(state.traits, traits)) all = true;

    /** The trees laid out in part, with the actors that were. */
    const updated: Array<[LayoutTree, ReadonlyMap<string, SerializedActor>]> = [];
    if (!all) for (const root of dirty) {
      const tree = state.trees.get(root);
      if (whole.has(root) || !tree?.kept) { whole.add(root); continue; }
      const again = tree.kept.update(reread.get(root) ?? NO_ACTORS, restructured.has(root)
        ? { source: tree.members.map(record => record.source), virtualItems: virtualItemsOf(tree) } : undefined);
      if (again) updated.push([tree, again]); else whole.add(root);
    }
    const gone = new Set<string>();
    for (const [root, tree] of before) if (all || whole.has(root)) for (const key of tree.keys) gone.add(key);
    for (const { root, laid } of left) {
      const tree = state.trees.get(root);
      if (all || whole.has(root) || !tree || !laid) continue;
      const keys = new Set([laid.id, ...laid.components.map(({ id }) => overlayLayoutKey(laid.id, id))]);
      for (const key of keys) gone.add(key);
      tree.keys = tree.keys.filter(key => !keys.has(key));
    }
    // The trees as they were went with the layout that threw.
    if (retry) for (const key of state.entries.keys()) gone.add(key);
    const laidLayer = state, textureSize = (guid: string) => {
      const size = laidLayer.texturePixelSizes[guid];
      textures.set(guid, { width: size?.width, height: size?.height });
      return size;
    };
    const optionsOf = (tree: LayoutTree): OverlayLayoutOptions =>
      ({ safeAreaInsets, virtualItems: virtualItemsOf(tree), textureSize, text: text?.layout, includeUnmanagedBounds: true, canvas, traits });
    const laid: Array<[LayoutTree, OverlayLayoutResult]> = [];
    for (const [root, tree] of state.trees) {
      if (!all && !whole.has(root)) continue;
      const sources = tree.members.map(record => record.source);
      tree.kept = sources.length >= KEPT_TREE_ACTORS ? keepOverlayLayout(sources, optionsOf(tree)) : null;
      laid.push([tree, tree.kept?.result ?? resolveOverlayLayout(sources, optionsOf(tree))]);
    }
    const placementOf = ({ source: { id, parentId } }: SceneLayerActorRecord, { canvasPlacements }: Pick<OverlayLayoutResult, "canvasPlacements">) =>
      !parentId || !state.records.has(parentId) ? canvasPlacements.get(id) ?? NO_PLACEMENT : null;
    for (const [tree, result] of laid) {
      result.actors.forEach((actor, index) => {
        const record = tree.members[index]!;
        record.laid = actor;
        this.place(record, actor, placementOf(record, result));
      });
      for (const { actor, laid } of tree.members) this.settle(actor, laid!, result.entries);
      tree.keys = [...result.entries.keys()];
      tree.textWraps = result.textWraps;
      const transforms = new Map(result.actors.flatMap(actor => actor.components.map(c => [overlayLayoutKey(actor.id, c.id), c.transform] as const)));
      // The actors of a World are in the order they spawned in, and so are the trees they are at the top of.
      const order = state.records.get(tree.members[0]!.root)?.actor.spawnOrder ?? 0;
      let place = 0;
      for (const [key, entry] of result.entries) {
        gone.delete(key);
        state.removed.delete(key);
        state.entries.set(key, entry);
        if (entry.scroll) this.scrollOrders.set(entry, [order, place]);
        place++;
        state.laid.set(key, this.laidEntry(entry, transforms.get(key)));
      }
      for (const record of tree.members) record.take(inputs);
    }
    for (const [tree, again] of updated) {
      const records = [...again].map(([id, actor]) => {
        const record = state.records.get(id)!;
        // New in the tree: its keys join the tree's.
        if (!record.laid) tree.keys.push(id, ...actor.components.map(c => overlayLayoutKey(id, c.id)));
        record.laid = actor;
        this.place(record, actor, placementOf(record, tree.kept!.result));
        return record;
      });
      const { entries } = tree.kept!.result;
      for (const { actor, laid } of records) this.settle(actor, laid!, entries);
      const send = (key: string, transform: SerializedTransform | undefined) => {
        const entry = entries.get(key);
        if (!entry) return;
        // An actor under the guid of one that left another tree.
        gone.delete(key);
        state.removed.delete(key);
        // An update leaves the tree's scrolling boxes in the order they were in, so each keeps its place.
        const place = entry.scroll && this.scrollOrders.get(state.entries.get(key)!);
        if (place) this.scrollOrders.set(entry, place);
        state.entries.set(key, entry);
        state.laid.set(key, this.laidEntry(entry, transform));
      };
      for (const { laid } of records) {
        send(laid!.id, undefined);
        for (const { id, transform } of laid!.components) send(overlayLayoutKey(laid!.id, id), transform);
      }
      for (const record of records) record.take(inputs);
      if (verifyingLayoutUpdates()) this.verifyUpdate(state, tree, optionsOf(tree));
    }
    for (const key of gone) {
      state.entries.delete(key);
      state.laid.delete(key);
      state.removed.add(key);
    }
    for (const record of restored) {
      if (all || whole.has(record.root) || updated.some(([, again]) => again.has(record.source.id))) continue;
      this.place(record, record.laid!, record.source.parentId && state.records.has(record.source.parentId) ? null : this.poses.get(record.actor)?.placement ?? NO_PLACEMENT);
      record.take(inputs);
    }
    state.traits = traits;
    state.safeArea = [safeAreaInsets.left, safeAreaInsets.right, safeAreaInsets.top, safeAreaInsets.bottom];
    state.canvas = state.canvasSeenKey;
    state.fontsRevision = inputs?.fontsRevision;
    state.revealRevision = inputs?.revealRevision;
    state.richText = false;
    for (const record of state.records.values()) if (record.richText) { state.richText = true; break; }
    state.list = actors;
    state.incomplete = false;
    // What was just laid out and placed is what was recorded: only later writes count.
    this.writes?.take(layerId);
    return laid.length > 0 || updated.length > 0 || gone.size > 0 ? { entries: state.entries } : null;
  }
  /** Compares a tree laid out in part with a whole layout of it (`verifyLayoutUpdates`). */
  private verifyUpdate(state: LayerState, tree: LayoutTree, options: OverlayLayoutOptions): void {
    const expected = resolveOverlayLayout(tree.members.map(record => record.source), options);
    let difference: string | null = null;
    for (const [key, entry] of expected.entries) if (!samePlainData(state.entries.get(key), entry)) difference ??= `entry ${key}: ${JSON.stringify(state.entries.get(key))} laid out in part, ${JSON.stringify(entry)} whole`;
    expected.actors.forEach((actor, index) => {
      const { laid } = tree.members[index]!;
      if (!samePlainData(laid, actor)) difference ??= `actor ${actor.id}: ${JSON.stringify(laid)} laid out in part, ${JSON.stringify(actor)} whole`;
    });
    noteLayoutUpdateCheck(difference);
  }
  /**
   * Whether an actor read as `source` lays out as it did: nothing of it changed, or only the words of texts that measure
   * as the old ones did (`overlayTextMeasuresAlike`). Its laid-out copy then says the new words.
   */
  private laysOutAlike(state: LayerState, record: SceneLayerActorRecord, source: SerializedActor, text: OverlayLayoutText | undefined): boolean {
    const old = record.source, words = new Map<number, unknown>();
    if (source.components.length !== old.components.length) return false;
    source.components.forEach((component, index) => {
      const before = old.components[index]!.properties.text;
      if (TEXT_CLASSES.has(component.classId) && component.properties.text !== before) words.set(index, before);
    });
    if (words.size === 0) return samePlainData(source, old);
    const reworded = (actor: SerializedActor, wordsOf: (index: number) => unknown): SerializedActor => ({
      ...actor, components: actor.components.map((component, index) => words.has(index)
        ? { ...component, properties: { ...component.properties, text: wordsOf(index) } } : component),
    });
    if (!samePlainData(reworded(source, (index) => words.get(index)), old)) return false;
    const wraps = state.trees.get(record.root)?.textWraps;
    for (const index of words.keys()) {
      const { id, classId, properties } = source.components[index]!;
      if (!wraps || !overlayTextMeasuresAlike(old.components[index]!.properties, properties, classId, wraps.get(overlayLayoutKey(source.id, id)), { text })) return false;
    }
    record.laid = reworded(record.laid!, (index) => source.components[index]!.properties.text);
    return true;
  }
  /**
   * Finds each actor's top-level actor again and groups the layer into its trees, in layout order; an actor that moved
   * to another tree marks both in `dirty` and `whole`, a new one its tree in `dirty` and `restructured`. A parent cycle, which has
   * no top, makes the layer one tree. Returns the trees as they were.
   */
  private regroup(state: LayerState, dirty: Set<string>, whole: Set<string>, restructured: Set<string>): Map<string, LayoutTree> {
    const { records, trees: before } = state;
    const roots = new Map<string, string>();
    let cyclic = false;
    for (const id of records.keys()) {
      const path: string[] = [];
      let at = id;
      while (!roots.has(at)) {
        path.push(at);
        const parentId = records.get(at)!.source.parentId;
        if (!parentId || parentId === at || !records.has(parentId)) { roots.set(at, at); break; }
        at = parentId;
        if (path.includes(at)) { cyclic = true; roots.set(at, at); break; }
      }
      const root = roots.get(at)!;
      for (const entry of path) roots.set(entry, root);
    }
    state.trees = new Map();
    for (const [id, record] of records) {
      const root = cyclic ? "" : roots.get(id)!;
      if (!record.laid) { dirty.add(root); restructured.add(root); }
      else if (record.root !== root) for (const changed of [record.root, root]) { dirty.add(changed); whole.add(changed); }
      record.root = root;
      let tree = state.trees.get(root);
      if (!tree) state.trees.set(root, tree = {
        members: [], traits: before.get(root)?.traits ?? null, keys: before.get(root)?.keys ?? [], textWraps: before.get(root)?.textWraps ?? new Map(),
        kept: before.get(root)?.kept ?? null,
      });
      tree.members.push(record);
    }
    return before;
  }
  /** Whether a layer has anything for `takeChanges`. */
  hasChanges(layerId: string): boolean {
    const state = this.layers.get(layerId);
    return !!state && (state.laid.size > 0 || state.removed.size > 0);
  }
  /** The entries laid out since the last call, by key, and the keys that went: with those before, the layer's entries. */
  takeChanges(layerId: string): { laid: ReadonlyMap<string, SceneLayerLaidEntry>; removed: string[] } {
    const state = this.layers.get(layerId);
    if (!state) return { laid: new Map(), removed: [] };
    const { laid, removed } = state;
    state.laid = new Map();
    state.removed = new Set();
    return { laid, removed: [...removed] };
  }
  /** Counts an actor's entries as laid out again: what it draws them on (its render slot) is another. */
  resend(actor: Actor): void {
    const state = actor.sceneLayerId === null ? undefined : this.layers.get(actor.sceneLayerId);
    const record = state?.records.get(actor.guid);
    if (!state || record?.actor !== actor || !record.laid) return;
    const own = state.entries.get(actor.guid);
    if (own) state.laid.set(actor.guid, this.laidEntry(own, undefined));
    for (const { id, transform } of record.laid.components) {
      const key = overlayLayoutKey(actor.guid, id), entry = state.entries.get(key);
      if (entry) state.laid.set(key, this.laidEntry(entry, transform));
    }
  }
  /** The actor lost its render slot ahead of the World letting it go: nothing of it is drawn any more. */
  retire(actor: Actor): void {
    const state = actor.sceneLayerId === null ? undefined : this.layers.get(actor.sceneLayerId);
    const record = state?.records.get(actor.guid);
    if (!state || record?.actor !== actor || !record.laid) return;
    for (const key of [actor.guid, ...record.laid.components.map(({ id }) => overlayLayoutKey(actor.guid, id))]) {
      if (state.entries.has(key)) state.removed.add(key);
    }
  }
  private laidEntry(entry: OverlayLayoutEntry, transform: SerializedTransform | undefined): SceneLayerLaidEntry {
    const scrollOrder = this.scrollOrders.get(entry);
    return scrollOrder ? { entry, transform, scrollOrder } : { entry, transform };
  }
  remove(layerId: string): void {
    this.layers.delete(layerId);
    this.writes?.remove(layerId);
  }
  clear(): void {
    this.layers.clear(); this.writes?.clear(); this.poses = new WeakMap(); this.inputStates = new WeakMap();
    this.resized.clear(); this.moved.clear();
  }
}

/** Whether an actor and its components had the Visibility they were read with before (another list of components does not count). */
function sameVisibility(source: SerializedActor, before: SerializedActor): boolean {
  if (source.visibility !== before.visibility) return false;
  if (source.components.length !== before.components.length) return true;
  return source.components.every((component, index) => component.properties.visibility === before.components[index]!.properties.visibility);
}

function createState(): LayerState {
  return {
    list: null, records: new Map(), trees: new Map(), traits: null, entries: new Map(), textures: new Map(), texturePixelSizes: {}, safeArea: [], canvas: "", canvasSeen: undefined, canvasSeenKey: "",
    fontsRevision: undefined, revealRevision: undefined, richText: false, incomplete: false, laid: new Map(), removed: new Set(),
  };
}
