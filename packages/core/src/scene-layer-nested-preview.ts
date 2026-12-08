import { storedOverlayVisibility } from "./overlay-visibility";
import { isVirtualizedOverlayClass, overlayVirtualizedItemsRealize, parseOverlayContainerProperties, serializedVirtualizedItem } from "./overlay-containers";
import { overlayActorLayoutProxy, overlayLayoutKey, resolveOverlayLayout, type OverlayLayoutOptions } from "./overlay-layout";
import { isOverlaySlotParent, normalizeOverlayLayoutBlocks, overlayLayoutPixels, overlaySlotSchema, type OverlayLayoutSlot } from "./overlay-slot";
import { normalizeRenderTransform } from "./render-transform";
import { identitySerializedTransform, type SerializedActor, type SerializedComponent } from "./scene";
import { SCENE_LAYER_SPAWN_DEPTH_LIMIT, sceneLayerActorSwitcherEntryAt, sceneLayerActorSwitcherStartIndex } from "./scene-layer-actor-switcher";

/**
 * Editor preview of the Scene Layer Actor Classes Play realizes inside a layer: the entry each Scene Layer Actor
 * Switcher shows when Play starts and the items each Virtualized List and Grid shows at its authored scroll. They are
 * generated as ordinary actors after the document's own (children of their Switcher or list owner, an item carrying
 * `itemIndex` and `virtualizedContainerId` properties as Play's items carry those variables), so the one layout resolver
 * places them as it places Play's, and the viewport draws them as any actor. They are never written into a document.
 */

/** What the preview needs of a Scene Layer Actor Class; `classOf` answers null for any other or unknown Class. */
export type SceneLayerPreviewClass = {
  /** Its ancestor-merged Prefab components: what Play attaches to an actor of it. Empty when its lineage authored none. */
  components: readonly SerializedComponent[];
  /** Its ancestor-merged Actor Defaults properties: a Switcher Class's Scene Layer Actors and Initial Index among them. */
  properties: Readonly<Record<string, unknown>>;
  /** Whether it is a Scene Layer Actor Switcher (the engine base included). */
  switcher: boolean;
  /** The name its generated actors take. */
  name: string;
};

/** A Switcher that is no actor of the previewed list: a SceneLayerActor Class's own, in its Prefab preview. */
export type SceneLayerPreviewRoot = {
  /** What the Switcher's entry is owned by (picks select it) and keyed by (`previewEntry`). */
  id: string;
  classId: string;
  /**
   * The Class's components, each previewed as a stand-in actor of its id at the origin's frame (`previewSceneFor`).
   * The entry is laid out as in a placed instance, whose actor holds them all: in their root layout box
   * (`overlayActorLayoutProxy`), else, when they make the actor a slot parent, in one cell of the actor's rectangle
   * (a generated frame of that size at the origin stands for it), else free at the origin.
   */
  components: readonly SerializedComponent[];
  /** Properties over the Class's, as an instance's override its Class's. */
  properties?: Readonly<Record<string, unknown>>;
  locked?: boolean;
};

export type SceneLayerNestedPreviewOptions = {
  classOf(classId: string): SceneLayerPreviewClass | null;
  /** The entry the editor previews for a Switcher (by its id) instead of the one Play starts with. */
  previewEntry?(switcherId: string): number | undefined;
  /** The viewport's layout inputs, with which lists' windows are found. */
  layout?: OverlayLayoutOptions;
  roots?: readonly SceneLayerPreviewRoot[];
  /** Classes every listed actor counts as inside (a Prefab's own Class), for the list's ancestor-Class rule. */
  ancestorClassIds?: readonly string[];
  /** The most items one list previews (`SCENE_LAYER_PREVIEW_ITEM_LIMIT`). */
  itemLimit?: number;
  /** The most actors one preview generates (`SCENE_LAYER_PREVIEW_ACTOR_LIMIT`). */
  actorLimit?: number;
};

export type SceneLayerNestedPreview = {
  /** The previewed actors followed by the generated ones; `source` itself when nothing was generated. */
  actors: readonly SerializedActor[];
  generated: readonly SerializedActor[];
  /** Each generated actor's owner: the listed actor (or root) whose Switcher or list made it, at any depth. */
  owners: ReadonlyMap<string, string>;
  /** How many times the expansion laid the content out to find lists' windows: one per level of lists nested in realized items. */
  layoutPasses: number;
};

/** The most items one Virtualized List or Grid previews: those its viewport shows at its scroll, up to this many. */
export const SCENE_LAYER_PREVIEW_ITEM_LIMIT = 50;
/** The most actors one nested preview generates, however deeply its Classes nest lists. */
export const SCENE_LAYER_PREVIEW_ACTOR_LIMIT = 1000;
const PREVIEW_MARKER = ":preview:";

/** A Switcher's previewed entry's actor id. The last part never ends in two numbers, which mesh names would read as a chunk. */
export const sceneLayerPreviewEntryId = (switcherId: string, index: number): string => `${switcherId}${PREVIEW_MARKER}entry@${index}`;
/** A list's previewed item's actor id. */
export const sceneLayerPreviewItemId = (ownerId: string, componentId: string, index: number): string =>
  `${ownerId}${PREVIEW_MARKER}${componentId}@${index}`;
/** Whether an actor id names generated preview content (`sceneLayerPreviewEntryId`, `sceneLayerPreviewItemId`). */
export const isSceneLayerPreviewActorId = (id: string): boolean => id.includes(PREVIEW_MARKER);

/** Where an actor sits for the realization rules: who owns it, how deep it spawned and inside which Classes. */
type Placement = { owner: string; locked: boolean; chain: number; virtualDepth: number; classes: ReadonlySet<string> };

const EMPTY: ReadonlyMap<string, string> = new Map();

export function expandSceneLayerNestedPreview(source: readonly SerializedActor[], options: SceneLayerNestedPreviewOptions): SceneLayerNestedPreview {
  const itemLimit = Math.max(0, options.itemLimit ?? SCENE_LAYER_PREVIEW_ITEM_LIMIT);
  const actorLimit = Math.max(0, options.actorLimit ?? SCENE_LAYER_PREVIEW_ACTOR_LIMIT);
  const base = options.ancestorClassIds ?? [];
  const byId = new Map<string, SerializedActor>();
  for (const actor of source) if (!byId.has(actor.id)) byId.set(actor.id, actor);
  const generated: SerializedActor[] = [];
  const owners = new Map<string, string>();
  const placements = new Map<string, Placement>();
  const classCache = new Map<string, SceneLayerPreviewClass | null>();
  const classOf = (classId: string): SceneLayerPreviewClass | null => {
    if (!classCache.has(classId)) classCache.set(classId, options.classOf(classId));
    return classCache.get(classId)!;
  };
  /** A listed actor's placement: Play realizes it with nothing in progress, inside its ancestors' Classes. */
  const placementOf = (actor: SerializedActor): Placement => {
    const known = placements.get(actor.id);
    if (known) return known;
    const classes = new Set(base);
    let virtualDepth = 0;
    const seen = new Set<string>();
    for (let current: SerializedActor | undefined = actor; current && !seen.has(current.id); current = current.parentId ? byId.get(current.parentId) : undefined) {
      seen.add(current.id);
      classes.add(current.classId);
      if (serializedVirtualizedItem(current.properties)) virtualDepth++;
    }
    const placement = { owner: actor.id, locked: actor.locked === true, chain: 0, virtualDepth, classes };
    placements.set(actor.id, placement);
    return placement;
  };
  const generate = (id: string, classId: string, cls: SceneLayerPreviewClass, parentId: string | null, defaults: Readonly<Record<string, unknown>>,
    placement: Placement): SerializedActor => {
    const properties: Record<string, unknown> = { ...cls.properties, ...defaults };
    const renderTransform = normalizeRenderTransform(properties.renderTransform);
    const actor: SerializedActor = {
      id, name: typeof properties.name === "string" && properties.name ? properties.name : cls.name, classId, parentId,
      transform: identitySerializedTransform(), visible: true,
      locked: placement.locked, folderId: null, components: cls.components as SerializedComponent[], properties,
      ...normalizeOverlayLayoutBlocks(properties), ...(renderTransform ? { renderTransform } : {}),
    };
    // Its Visibility, as Play's actor reads it from its variables (a disabled actor counts as Collapsed).
    const visibility = storedOverlayVisibility(properties.enabled === false ? "collapsed" : properties.visibility);
    if (visibility) actor.visibility = visibility;
    generated.push(actor);
    owners.set(id, placement.owner);
    placements.set(id, placement);
    byId.set(id, actor);
    return actor;
  };
  /** A Switcher shows its entry as soon as it is realized, and that entry's Switchers theirs, in one spawn chain. */
  const showEntry = (switcherId: string, classId: string, ownProperties: Readonly<Record<string, unknown>> | undefined, parentId: string | null,
    placement: Placement): void => {
    const cls = classOf(classId);
    if (!cls?.switcher || placement.chain >= SCENE_LAYER_SPAWN_DEPTH_LIMIT || generated.length >= actorLimit) return;
    const properties = ownProperties ? { ...cls.properties, ...ownProperties } : cls.properties;
    const index = options.previewEntry?.(switcherId) ?? sceneLayerActorSwitcherStartIndex(properties);
    const entry = sceneLayerActorSwitcherEntryAt(properties.sceneLayerActors, index);
    const entryClass = entry ? classOf(entry.classId) : null;
    if (!entry || !entryClass) return;
    const shown = generate(sceneLayerPreviewEntryId(switcherId, index as number), entry.classId, entryClass, parentId, entry.defaults, {
      ...placement, chain: placement.chain + 1, classes: new Set([...placement.classes, entry.classId]),
    });
    showEntry(shown.id, shown.classId, shown.properties, shown.id, placements.get(shown.id)!);
  };
  /** The slot a frame's entry takes: the alignments the instance actor's own cell gives a child actor (`overlaySlotSchema`). */
  const frameSlots = new Map<string, OverlayLayoutSlot>();
  /** Where a root's entry hangs: as a placed instance of the Class, whose one actor holds all its components, lays it out. */
  const rootEntryParent = (root: SceneLayerPreviewRoot, placement: Placement): string | null => {
    const proxy = overlayActorLayoutProxy(root.components);
    if (proxy) return proxy.id;
    if (!isOverlaySlotParent({ id: root.id, parentId: null, components: root.components })) return null;
    // The instance actor's own rectangle, which its components alone make (a slotted child actor takes no part in it):
    // a generated frame of that size at the origin gives the entry the same cell.
    const instance: SerializedActor = { id: `${root.id}${PREVIEW_MARKER}instance`, name: root.classId, classId: root.classId, parentId: null,
      transform: identitySerializedTransform(), visible: true, locked: false, folderId: null, components: root.components as SerializedComponent[] };
    const [width, height] = resolveOverlayLayout([instance], { ...options.layout, includeUnmanagedBounds: true }).sizes.get(instance.id) ?? [0, 0];
    const frame: SerializedActor = { id: `${root.id}${PREVIEW_MARKER}frame`, name: "Frame", classId: "SceneLayerActor", parentId: null,
      transform: identitySerializedTransform(), visible: true, locked: placement.locked, folderId: null,
      // Box sizes are stored in pixels; the laid-out size is layer units.
      components: [{ id: "frame", classId: "2DOverlayBoxComponent", parentId: null, properties: { widthMode: "fixed", heightMode: "fixed",
        width: overlayLayoutPixels(width, options.layout?.pixelsPerUnit), height: overlayLayoutPixels(height, options.layout?.pixelsPerUnit) } }] };
    generated.push(frame);
    const { horizontalAlignment, verticalAlignment } = overlaySlotSchema(instance).defaults;
    frameSlots.set(frame.id, { horizontalAlignment, verticalAlignment });
    owners.set(frame.id, placement.owner);
    placements.set(frame.id, placement);
    byId.set(frame.id, frame);
    return frame.id;
  };
  for (const actor of source) showEntry(actor.id, actor.classId, actor.properties, actor.id, placementOf(actor));
  for (const root of options.roots ?? []) {
    const placement = { owner: root.id, locked: root.locked === true, chain: 0, virtualDepth: 0, classes: new Set([...base, root.classId]) };
    if (!classOf(root.classId)?.switcher) continue;
    const parentId = rootEntryParent(root, placement);
    showEntry(root.id, root.classId, root.properties, parentId, placement);
    // An Overlay Box frame places its child top-left by default: the entry takes the instance's cell defaults instead.
    const slot = parentId ? frameSlots.get(parentId) : undefined;
    const entry = slot ? generated.find((actor) => actor.parentId === parentId) : undefined;
    if (entry && slot) entry.layoutSlot = slot;
  }

  // Lists realize what layout shows, so each pass lays the content out and realizes the lists it has not yet: those in
  // the items it realized last pass, as Play realizes a list inside an item once that item is laid out.
  const listed = new Set<string>();
  let layoutPasses = 0;
  for (;;) {
    const current: readonly SerializedActor[] = generated.length > 0 ? [...source, ...generated] : source;
    const pending = current.filter((actor) => actor.components.some((component) => isVirtualizedOverlayClass(component.classId) &&
      !listed.has(overlayLayoutKey(actor.id, component.id))));
    if (pending.length === 0 || generated.length >= actorLimit) break;
    const layout = resolveOverlayLayout(current, options.layout);
    layoutPasses++;
    for (const owner of pending) {
      const placement = placementOf(owner);
      for (const component of owner.components) {
        const key = overlayLayoutKey(owner.id, component.id);
        if (!isVirtualizedOverlayClass(component.classId) || listed.has(key)) continue;
        listed.add(key);
        const window = layout.entries.get(key);
        const { itemClassId } = parseOverlayContainerProperties(component.properties);
        if (!window?.virtual || window.interactive === false || !overlayVirtualizedItemsRealize(itemClassId, placement.virtualDepth, placement.classes)) continue;
        const itemClass = classOf(itemClassId);
        if (!itemClass) continue;
        const end = Math.min(window.virtual.visibleEnd, window.virtual.visibleFirst + itemLimit);
        for (let index = window.virtual.visibleFirst; index < end && generated.length < actorLimit; index++) {
          const item = generate(sceneLayerPreviewItemId(owner.id, component.id, index), itemClassId, itemClass, owner.id,
            { itemIndex: index, virtualizedContainerId: component.id },
            { ...placement, chain: 1, virtualDepth: placement.virtualDepth + 1, classes: new Set([...placement.classes, itemClassId]) });
          showEntry(item.id, item.classId, item.properties, item.id, placements.get(item.id)!);
        }
      }
    }
  }
  return generated.length > 0 ? { actors: [...source, ...generated], generated, owners, layoutPasses } : { actors: source, generated, owners: EMPTY, layoutPasses };
}
