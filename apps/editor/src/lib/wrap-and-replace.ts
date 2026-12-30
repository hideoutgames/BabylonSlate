/**
 * Wrap With and Replace With, UMG's designer hierarchy actions, on Scene Layer actors (the Outliner) and on the 2D
 * components of a SceneLayerActor Class (its component tree). Pure transforms over the documents: the panels call them
 * and write the result as one change, so each is one Undo step.
 *
 * - Wrap With puts a new container where the first selected element (in hierarchy order) was: same parent, same order,
 *   that element's slot and position. The selection moves into it in its order, each with the new parent's default
 *   slot (a grid gives each the next free cell) and the Z-Order it drew at, which now counts from the container's.
 *   Boxes are created sized by their content where they can be (`wrapContainerProperties`), so wrapping changes the
 *   look as little as it can.
 * - Replace With changes a container's class in place: same id, name, parent, order, slot, size (`sizedReplacement`),
 *   Visibility, Size Limits, Render Transform and children. What both types have (Padding, Gap, Width and Height and their modes, Clipping)
 *   carries over; the rest takes the new type's defaults. Each child keeps the slot fields the new parent's schema has.
 */
import {
  identitySerializedTransform,
  isOverlayGridClass,
  isOverlaySlotBoxClass,
  normalizeOverlayLayoutContainer,
  normalizeOverlayLayoutSlot,
  OVERLAY_SIZE_BOX_CLASS_ID,
  OVERLAY_SURFACE_SIZE,
  overlayActorElementSizesToContent,
  overlayActorRootBox,
  overlayNamedSlotComponent,
  overlayClassHasClipping,
  overlaySlotForSchema,
  overlaySlotParent,
  overlaySlotParentComponent,
  overlaySlotInNextGridCell,
  overlaySlotSchema,
  overlaySlotSchemaForComponent,
  type OverlayLayoutSlot,
  type SerializedActor,
  type SerializedComponent,
  type SerializedScene,
} from "@haptic/core";
import { defaultPropertiesFor } from "../panels/add-component-catalog";
import { isLaidOutComponentClass, scrollBoxScrollAxes, withContentSize } from "./add-into-container";
import { overlayPlaceActors, spawnPlacedActor, type PlaceActorItem } from "./place-actors";
import { uiPaletteSections, type UIElement } from "./ui-palette";

const PANEL = "2DPanelComponent";
const BUTTON = "2DButtonComponent";
const SCROLL_BOX = "2DScrollBoxComponent";

/**
 * The containers Wrap With and Replace With offer: the layout boxes, and 2D Panel and 2D Button (UMG's Border and
 * Button). Mask Panel, Spacer, the virtualized lists and Named Slot are not offered.
 */
export const WRAP_CONTAINER_CLASS_IDS: readonly string[] = [
  "2DVerticalBoxComponent", "2DHorizontalBoxComponent", "2DOverlayBoxComponent", "2DSizeBoxComponent", "2DScaleBoxComponent",
  SCROLL_BOX, "2DWrapBoxComponent", "2DGridPanelComponent", "2DUniformGridComponent", "2DSafeAreaComponent", PANEL, BUTTON,
];
const WRAP_CONTAINERS: ReadonlySet<string> = new Set(WRAP_CONTAINER_CLASS_IDS);
export const isWrapContainerClass = (classId: string): boolean => WRAP_CONTAINERS.has(classId);

/** The containers by Add Component group, in its order and with its titles (Common: 2D Panel, 2D Button; then Layout). */
export function wrapContainerSections(): Array<{ label: string; elements: UIElement[] }> {
  return uiPaletteSections("component").flatMap(({ group, elements }) => {
    const offered = elements.filter((element) => WRAP_CONTAINERS.has(element.key));
    return offered.length > 0 ? [{ label: group.label, elements: offered }] : [];
  });
}

/**
 * A new container's properties: its Add Component defaults, with Content width and height where the box has those
 * modes (a Scroll Box keeps its Fixed size along its scroll axis, which content never sizes). A Size Box is always its
 * content; a 2D Panel and 2D Button are sized by their content already.
 */
export function wrapContainerProperties(classId: string): Record<string, unknown> {
  const properties = defaultPropertiesFor(classId, "2d", "2d");
  const scrolls = classId === SCROLL_BOX ? scrollBoxScrollAxes(properties) : { width: false, height: false };
  return withContentSize(properties, { width: !scrolls.width, height: !scrolls.height });
}

const PADDING_KEYS = ["paddingLeft", "paddingTop", "paddingRight", "paddingBottom"] as const;
/** Box properties a replacement keeps when both types have them. */
const SHARED_BOX_KEYS = ["gap", "width", "height", "widthMode", "heightMode"] as const;
/** The boxes that space their children by a Gap. */
const GAP_CLASSES: ReadonlySet<string> = new Set(["2DVerticalBoxComponent", "2DHorizontalBoxComponent", SCROLL_BOX, "2DWrapBoxComponent"]);
/** Element properties every 2D component has, which a replacement keeps. */
const ELEMENT_KEYS = ["layoutSlot", "layoutSize", "visibility", "renderTransform"] as const;

/**
 * The properties `component` takes as a `classId`: the new type's defaults, with what both types have carried over
 * (Padding, whether a box's own or a Panel's or Button's container Padding; Gap; Width, Height and their modes;
 * Clipping) and the element's own slot, Size Limits, Visibility and Render Transform.
 */
export function replacedContainerProperties(component: SerializedComponent, classId: string): Record<string, unknown> {
  const next = defaultPropertiesFor(classId, "2d", "2d");
  const previousDefaults = defaultPropertiesFor(component.classId, "2d", "2d");
  for (const key of SHARED_BOX_KEYS) {
    if (key === "gap" && !(GAP_CLASSES.has(component.classId) && GAP_CLASSES.has(classId))) continue;
    if (key in next && key in previousDefaults && component.properties[key] !== undefined) next[key] = component.properties[key];
  }
  const previousContainer = normalizeOverlayLayoutContainer(component.properties.layoutContainer);
  const padding = PADDING_KEYS.map((key) => {
    const value = isOverlaySlotBoxClass(component.classId) ? component.properties[key] : previousContainer?.[key];
    return typeof value === "number" && Number.isFinite(value) ? value : 0;
  });
  const container: Record<string, unknown> = { ...(next.layoutContainer as Record<string, unknown> | undefined) };
  if (isOverlaySlotBoxClass(classId)) PADDING_KEYS.forEach((key, index) => { next[key] = padding[index]; });
  else PADDING_KEYS.forEach((key, index) => { container[key] = padding[index]; });
  if (previousContainer?.clipping && overlayClassHasClipping(classId)) container.clipping = previousContainer.clipping;
  const layoutContainer = normalizeOverlayLayoutContainer(container);
  if (layoutContainer) next.layoutContainer = layoutContainer; else delete next.layoutContainer;
  for (const key of ELEMENT_KEYS) {
    if (component.properties[key] !== undefined) next[key] = structuredClone(component.properties[key]);
  }
  return next;
}

/** 2D Panel and 2D Button: their Size is their scale over a 100-pixel square, unless they size to their content. */
const isSurfaceContainer = (classId: string): boolean => classId === PANEL || classId === BUTTON;
type Scale = [number, number, number];
const AXES = [{ size: "width", mode: "widthMode", override: "widthOverride" }, { size: "height", mode: "heightMode", override: "heightOverride" }] as const;

/** The size a container has of its own per axis, in pixels as drawn at `scale`; undefined where its content (or, `slotted`, its slot alone) sizes it. */
function ownContainerSize({ classId, properties }: SerializedComponent, scale: Scale, slotted: boolean, contentSized: boolean): Array<number | undefined> {
  const scrolls = classId === SCROLL_BOX ? scrollBoxScrollAxes(properties) : { width: false, height: false };
  return AXES.map(({ size, mode, override }, axis) => {
    if (isSurfaceContainer(classId)) return slotted || contentSized ? undefined : OVERLAY_SURFACE_SIZE * Math.abs(scale[axis]!) || undefined;
    const value = properties[classId === OVERLAY_SIZE_BOX_CLASS_ID ? override : size];
    if (typeof value !== "number" || !(value > 0)) return undefined;
    if (classId === OVERLAY_SIZE_BOX_CLASS_ID) return value;
    return properties[mode] === "content" && !scrolls[size] ? undefined : value * (slotted ? 1 : Math.abs(scale[axis]!) || 1);
  });
}

/**
 * `replaced`, the replacement of `component`, and its `scale`, drawing at the size `component` had: the two may keep a
 * size in different places (a Panel's or Button's scale and Size to Content, a box's Width and Height, a Size Box's
 * overrides). A Panel or Button fixed on one axis alone is sized by its content. `contentSized`: `component` is a Panel
 * or Button that sizes to its content.
 */
function sizedReplacement<C extends SerializedComponent>(component: C, replaced: C, scale: Scale, slotted: boolean, contentSized: boolean): { replaced: C; scale: Scale } {
  const from = component.classId, to = replaced.classId, properties = { ...replaced.properties };
  const container = (sizeToContent: boolean) => normalizeOverlayLayoutContainer({ ...properties.layoutContainer as object | undefined, sizeToContent });
  const done = (next: Scale) => ({ replaced: { ...replaced, properties }, scale: next });
  if (isSurfaceContainer(from) && isSurfaceContainer(to)) {
    properties.layoutContainer = container(contentSized);
    return done(scale);
  }
  const own = ownContainerSize(component, scale, slotted, contentSized), widthless = (classId: string) => isSurfaceContainer(classId) || classId === OVERLAY_SIZE_BOX_CLASS_ID;
  if (!widthless(from) && !widthless(to)) {
    // Width, Height and their modes carried over; a Scroll Box is fixed along its scroll axis whatever its mode says.
    if (from === SCROLL_BOX) AXES.forEach(({ mode }, axis) => { if (own[axis] !== undefined) properties[mode] = "fixed"; });
    return done(scale);
  }
  const plain = scale.map((value, axis) => axis < 2 ? Math.sign(value) || 1 : value) as Scale;
  const [width, height] = own;
  if (isSurfaceContainer(to)) {
    const fixed = width !== undefined && height !== undefined;
    properties.layoutContainer = container(!fixed);
    return done(fixed ? [plain[0] * width / OVERLAY_SURFACE_SIZE, plain[1] * height / OVERLAY_SURFACE_SIZE, plain[2]] : plain);
  }
  const scrolls = to === SCROLL_BOX ? scrollBoxScrollAxes(properties) : { width: false, height: false };
  AXES.forEach(({ size, mode, override }, axis) => {
    if (to === OVERLAY_SIZE_BOX_CLASS_ID) { if (own[axis] !== undefined) properties[override] = own[axis]; return; }
    if (own[axis] !== undefined) { properties[size] = own[axis]; properties[mode] = "fixed"; } else if (!scrolls[size]) properties[mode] = "content";
  });
  return done(plain);
}

type Refusal = { reason: string };
const withSlot = <T extends { layoutSlot?: OverlayLayoutSlot }>(element: T, slot: OverlayLayoutSlot | undefined): T => {
  const next = { ...element };
  if (slot) next.layoutSlot = slot; else delete next.layoutSlot;
  return next;
};
const withPropertySlot = <C extends SerializedComponent>(component: C, slot: OverlayLayoutSlot | undefined): C => {
  const properties = { ...component.properties };
  if (slot) properties.layoutSlot = slot; else delete properties.layoutSlot;
  return { ...component, properties };
};

/**
 * The slots children joining a container of `parent`'s class take, in order: none (the container's defaults), or in a
 * Uniform Grid or Grid Panel the next free cells.
 */
function joiningSlots(parent: { classId: string; properties?: Record<string, unknown> }, count: number): Array<OverlayLayoutSlot | undefined> {
  const slots: Array<OverlayLayoutSlot | undefined> = [];
  for (let index = 0; index < count; index++) {
    slots.push(isOverlayGridClass(parent.classId) ? overlaySlotInNextGridCell(undefined, parent, slots) : undefined);
  }
  return slots;
}

/**
 * The slots existing children keep when their container becomes `parent` (its `schema`): the fields it has, and in a
 * grid the next free cells for children that come from no grid.
 */
function keptSlots(stored: readonly unknown[], schema: ReturnType<typeof overlaySlotSchema>, parent: { classId: string; properties?: Record<string, unknown> },
  fromGrid: boolean): Array<OverlayLayoutSlot | undefined> {
  const slots: Array<OverlayLayoutSlot | undefined> = [];
  for (const slot of stored) {
    const kept = overlaySlotForSchema(slot, schema);
    slots.push(isOverlayGridClass(parent.classId) && !fromGrid ? overlaySlotInNextGridCell(kept, parent, slots) : kept);
  }
  return slots;
}

// ---- Scene Layer actors (Outliner) ----

/** Why the actors cannot be wrapped together, or null when they can: they share one parent. */
export function wrapActorsRefusal(scene: SerializedScene, actorIds: readonly string[]): Refusal | null {
  const actors = actorIds.map((id) => scene.actors.find((actor) => actor.id === id));
  if (actors.length === 0 || actors.some((actor) => !actor)) return { reason: "Select the Actors to Wrap" };
  if (new Set(actors.map((actor) => actor!.parentId)).size > 1) return { reason: "Select Actors That Share One Parent" };
  return null;
}

/** The Place Actors item that makes a container actor of this class. */
function containerPlaceItem(classId: string): PlaceActorItem | undefined {
  return overlayPlaceActors().find((item) => item.kind.type === "overlay-2d" && item.kind.classId === classId);
}

/**
 * Wrap `actorIds` (sharing one parent) in a new actor `containerId` whose root component is a `classId` container, as
 * Place Actors makes one. Undefined when they cannot be wrapped.
 */
export function wrapSceneActors(scene: SerializedScene, actorIds: readonly string[], classId: string, containerId: string): SerializedScene | undefined {
  const item = containerPlaceItem(classId);
  if (!item || !isWrapContainerClass(classId) || wrapActorsRefusal(scene, actorIds)) return undefined;
  const selected = new Set(actorIds);
  const indices = scene.actors.flatMap((actor, index) => selected.has(actor.id) ? [index] : []);
  const first = scene.actors[indices[0]!]!;
  const spawned = spawnPlacedActor(scene, item, containerId, [...first.transform.position], { overlay: true });
  // The container takes the first actor's place: its slot, and at the layer's root its Canvas slot (Unreal's wrap).
  const container = withSlot({
    ...spawned,
    parentId: first.parentId,
    folderId: first.folderId,
    ...(first.canvasSlot ? { canvasSlot: structuredClone(first.canvasSlot) } : {}),
    components: spawned.components.map((component) => component.classId === classId ? { ...component, properties: wrapContainerProperties(classId) } : component),
  }, first.layoutSlot);
  const box = overlayActorRootBox(container);
  const slots = joiningSlots(box ?? { classId }, indices.length);
  let joined = 0;
  const actors: SerializedActor[] = [];
  scene.actors.forEach((actor, index) => {
    if (index === indices[0]) actors.push(container);
    if (!selected.has(actor.id)) { actors.push(actor); return; }
    // A child has no Canvas slot: its parent places it.
    const wrapped = { ...actor };
    delete wrapped.canvasSlot;
    actors.push(withSlot({
      ...wrapped,
      parentId: containerId,
      folderId: container.folderId,
      transform: { ...actor.transform, position: [0, 0, actor.transform.position[2] - first.transform.position[2]] },
    }, box ? slots[joined++] : undefined));
  });
  return { ...scene, actors };
}

/** The component that makes an actor a container: its root layout box, else its root 2D Panel, else its root 2D Button. */
function actorContainerComponent(actor: SerializedActor): SerializedComponent | undefined {
  const roots = actor.components.filter((component) => !component.parentId);
  return overlayActorRootBox({ components: roots }) ?? roots.find((component) => component.classId === PANEL) ?? roots.find((component) => component.classId === BUTTON);
}

/**
 * What Replace With offers on an actor: its container component when it is one of the offered containers and holds
 * children (child actors, or child components of that component), with the reason it cannot be replaced, if any (it
 * comes from the actor's Class). Undefined when the actor is no such container.
 */
export function sceneReplaceTarget(scene: SerializedScene, actorId: string): { component: SerializedComponent; refusal: Refusal | null } | undefined {
  const actor = scene.actors.find((entry) => entry.id === actorId);
  const component = actor ? actorContainerComponent(actor) : undefined;
  if (!actor || !component || !isWrapContainerClass(component.classId)) return undefined;
  const holds = scene.actors.some((entry) => entry.parentId === actorId)
    || actor.components.some((entry) => entry.parentId === component.id);
  if (!holds) return undefined;
  return { component, refusal: component.sourceId ? { reason: "Its Container Comes From Its Class" } : null };
}

/** Replace the container component of `actorId` with a `classId` one in place; undefined when it cannot be replaced. */
export function replaceSceneContainer(scene: SerializedScene, actorId: string, classId: string): SerializedScene | undefined {
  const target = sceneReplaceTarget(scene, actorId);
  if (!target || target.refusal || !isWrapContainerClass(classId) || classId === target.component.classId) return undefined;
  const actor = scene.actors.find((entry) => entry.id === actorId)!;
  // The actor's scale and its container's make one size; the container keeps its own scale.
  const inner = target.component.transform?.scale ?? [1, 1, 1], outer = actor.transform.scale;
  const slotted = overlaySlotParent(actor, (id) => scene.actors.find((entry) => entry.id === id)) !== null;
  const { replaced, scale } = sizedReplacement(target.component, { ...target.component, classId, properties: replacedContainerProperties(target.component, classId) },
    [outer[0] * inner[0], outer[1] * inner[1], outer[2]], slotted, overlayActorElementSizesToContent(actor));
  const fromGrid = isOverlayGridClass(target.component.classId);
  const components = actor.components.map((component) => component.id === replaced.id ? replaced : component);
  const childComponents = components.filter((component) => component.parentId === replaced.id);
  const componentSlots = keptSlots(childComponents.map((component) => component.properties.layoutSlot), overlaySlotSchemaForComponent(replaced, components), replaced, fromGrid);
  const componentSlot = new Map(childComponents.map((component, index) => [component.id, componentSlots[index]]));
  const nextActor: SerializedActor = {
    ...actor,
    transform: { ...actor.transform, scale: [scale[0] / (inner[0] || 1), scale[1] / (inner[1] || 1), scale[2]] },
    // The container's own block says whether its content sizes it (`sizedReplacement`).
    layoutContainer: normalizeOverlayLayoutContainer({ ...actor.layoutContainer, sizeToContent: false }),
    components: components.map((component) => componentSlot.has(component.id) ? withPropertySlot(component, componentSlot.get(component.id)) : component),
  };
  // Children a Named Slot of this actor holds keep their slot: the container they sit in does not change.
  const childActors = scene.actors.filter((entry) => entry.parentId === actorId
    && !overlayNamedSlotComponent(nextActor.components, normalizeOverlayLayoutSlot(entry.layoutSlot)?.slotName));
  const box = overlayActorRootBox(nextActor);
  const actorSlots = keptSlots(childActors.map((entry) => entry.layoutSlot), overlaySlotSchema(nextActor), box ?? replaced, fromGrid);
  const actorSlot = new Map(childActors.map((entry, index) => [entry.id, actorSlots[index]]));
  return {
    ...scene,
    actors: scene.actors.map((entry) => entry.id === actorId ? nextActor : actorSlot.has(entry.id) ? withSlot(entry, actorSlot.get(entry.id)) : entry),
  };
}

// ---- SceneLayerActor Class components (component tree) ----

type ComponentRow = SerializedComponent & { inheritedFrom?: string };

/** Why the components cannot be wrapped together, or null: they are laid-out 2D elements, authored here, sharing one parent. */
export function wrapComponentsRefusal(components: readonly ComponentRow[], componentIds: readonly string[]): Refusal | null {
  const selected = componentIds.map((id) => components.find((component) => component.id === id));
  if (selected.length === 0 || selected.some((component) => !component)) return { reason: "Select the Components to Wrap" };
  if (selected.some((component) => component!.inheritedFrom)) return { reason: "Inherited Components Cannot Be Wrapped" };
  if (selected.some((component) => !isLaidOutComponentClass(component!.classId))) return { reason: "Only Laid-Out 2D Components Can Be Wrapped" };
  if (new Set(selected.map((component) => component!.parentId ?? null)).size > 1) return { reason: "Select Components That Share One Parent" };
  return null;
}

/** Wrap `componentIds` (sharing one parent) in a new `classId` component `containerId`; undefined when they cannot be wrapped. */
export function wrapComponents<C extends ComponentRow>(components: readonly C[], componentIds: readonly string[], classId: string, containerId: string): C[] | undefined {
  if (!isWrapContainerClass(classId) || wrapComponentsRefusal(components, componentIds)) return undefined;
  const selected = new Set(componentIds);
  const indices = components.flatMap((component, index) => selected.has(component.id) ? [index] : []);
  const first = components[indices[0]!]!;
  const position = first.transform?.position ?? [0, 0, 0];
  const firstSlot = first.properties.layoutSlot;
  const container = {
    id: containerId,
    classId,
    properties: { ...wrapContainerProperties(classId), ...(firstSlot ? { layoutSlot: structuredClone(firstSlot) } : {}) },
    parentId: first.parentId ?? null,
    transform: { position: [...position], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
  } as SerializedComponent as C;
  const slots = joiningSlots(container, indices.length);
  let joined = 0;
  const next: C[] = [];
  components.forEach((component, index) => {
    if (index === indices[0]) next.push(container);
    if (!selected.has(component.id)) { next.push(component); return; }
    const depth = (component.transform?.position[2] ?? 0) - position[2]!;
    const transform = component.transform ?? (depth === 0 ? undefined : identitySerializedTransform());
    next.push(withPropertySlot({
      ...component,
      parentId: containerId,
      ...(transform ? { transform: { ...transform, position: [0, 0, depth] } } : {}),
    }, slots[joined++]));
  });
  return next;
}

/**
 * What Replace With offers on a component: the component when it is one of the offered containers and holds child
 * components, with the reason it cannot be replaced, if any (inherited from a parent Class). Undefined otherwise.
 */
export function componentReplaceTarget(components: readonly ComponentRow[], componentId: string): { component: ComponentRow; refusal: Refusal | null } | undefined {
  const component = components.find((entry) => entry.id === componentId);
  if (!component || !isWrapContainerClass(component.classId) || !components.some((entry) => entry.parentId === componentId)) return undefined;
  return { component, refusal: component.inheritedFrom ? { reason: "Inherited Components Cannot Be Replaced" } : null };
}

/** Replace the container component `componentId` with a `classId` one in place; undefined when it cannot be replaced. */
export function replaceComponentContainer<C extends ComponentRow>(components: readonly C[], componentId: string, classId: string): C[] | undefined {
  const target = componentReplaceTarget(components, componentId);
  if (!target || target.refusal || !isWrapContainerClass(classId) || classId === target.component.classId) return undefined;
  const original = target.component as C, transform = original.transform ?? identitySerializedTransform();
  const sized = sizedReplacement(original, { ...original, classId, properties: replacedContainerProperties(original, classId) },
    transform.scale, overlaySlotParentComponent(original as SerializedComponent, (id) => components.find((entry) => entry.id === id)) !== null,
    normalizeOverlayLayoutContainer(original.properties.layoutContainer)?.sizeToContent === true);
  const replaced = sized.scale.every((value, axis) => value === transform.scale[axis]) ? sized.replaced : { ...sized.replaced, transform: { ...transform, scale: sized.scale } };
  const withReplaced = components.map((component) => component.id === componentId ? replaced : component);
  const children = withReplaced.filter((component) => component.parentId === componentId);
  const slots = keptSlots(children.map((component) => component.properties.layoutSlot), overlaySlotSchemaForComponent(replaced, withReplaced), replaced,
    isOverlayGridClass(target.component.classId));
  const slot = new Map(children.map((component, index) => [component.id, slots[index]]));
  return withReplaced.map((component) => slot.has(component.id) ? withPropertySlot(component, slot.get(component.id)) : component);
}
