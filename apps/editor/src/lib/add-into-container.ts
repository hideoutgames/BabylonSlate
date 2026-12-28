/**
 * Adding into the selection in a Scene Layer host: a new element goes into the one selected container instead of the
 * layer's root, taking the container's default slot, or a grid's next free cell. Containers are actors that are a
 * layout box or a 2D Panel framing its content; Place Actors also places into a 2D Background Blur, a Post-Processing
 * Panel, a 2D Button drawing its own rectangle and an image button, whose label it centres. Other 2D elements can hold
 * children too (a 2D Slider, a plain 2D Texture), but adding next to them is the common case, so they are not
 * containers here. Add Component on one actor follows the box and Panel rule only: there a 2D Button makes the actor's
 * visual clickable, and a new component beside a Blur or Post-Processing Panel draws over it.
 */
import {
  defaultActorClass,
  isOverlayHelperActor,
  isOverlaySlotBoxClass,
  OVERLAY_BUTTON_CLASS_ID,
  overlayActorContentSized,
  overlayActorRootBox,
  overlayActorRootVisual,
  overlaySlotInNextGridCell,
  type OverlayLayoutSlot,
  type SerializedActor,
  type SerializedComponent,
} from "@haptic/core";
import { isSceneLayerExclusiveComponent } from "@haptic/object-model";

const PANEL_CLASS_ID = "2DPanelComponent";

/** Whether a root component of this class makes its actor a container. */
const isContainerClass = (classId: string) => isOverlaySlotBoxClass(classId) || classId === PANEL_CLASS_ID;

/** The container component of an actor's components: its root layout box, else its root 2D Panel. */
function rootContainer<C extends { classId: string; parentId?: string | null; destroyed?: boolean }>(components: readonly C[]): C | undefined {
  const roots = components.filter((component) => !component.parentId && !component.destroyed);
  return overlayActorRootBox({ components: roots }) ?? roots.find((component) => isContainerClass(component.classId));
}

/** Content-sized frames that hold what Place Actors puts in them, filled by default, as a 2D Panel does. */
const PLACE_FRAME_CLASS_IDS: ReadonlySet<string> = new Set(["2DBackgroundBlurComponent", "2DPostProcessingPanelComponent"]);
/** Image visuals that a 2D Button on their actor makes an image button, which centres what it holds. */
const IMAGE_CLASS_IDS: ReadonlySet<string> = new Set(["2DTextureComponent", "2DMaterialComponent"]);
/** Text visuals: a 2D Button beside one makes that text clickable, and the text is already the label. */
const TEXT_CLASS_IDS: ReadonlySet<string> = new Set(["2DTextComponent", "2DRichTextComponent"]);

/**
 * Whether Place Actors (not Add Component) puts new actors into this actor beyond its root container: a root 2D
 * Background Blur or Post-Processing Panel; an image button (its root visual a 2D Texture or 2D Material, with a 2D
 * Button and no 2D Text or Rich Text on the actor); or a 2D Button that is its actor's only visual and no helper
 * making its parent's visual clickable.
 */
function isPlaceOnlyContainer(actor: SerializedActor, actors: readonly SerializedActor[]): boolean {
  const live = actor.components;
  if (live.some((component) => !component.parentId && PLACE_FRAME_CLASS_IDS.has(component.classId))) return true;
  const visual = overlayActorRootVisual(actor);
  if (visual && IMAGE_CLASS_IDS.has(visual.classId)) {
    return live.some((component) => component.classId === OVERLAY_BUTTON_CLASS_ID) && !live.some((component) => TEXT_CLASS_IDS.has(component.classId));
  }
  if (visual?.classId !== OVERLAY_BUTTON_CLASS_ID || !overlayActorContentSized(actor) || live.some((component) => TEXT_CLASS_IDS.has(component.classId))) return false;
  const parent = actor.parentId ? actors.find((entry) => entry.id === actor.parentId) : undefined;
  return !isOverlayHelperActor(actor, parent);
}

/** The selected actor new elements go into: the one selected actor, when it is a container; otherwise null. */
export function selectedPlaceContainer(
  actors: readonly SerializedActor[],
  selectedActorIds: readonly string[],
): SerializedActor | null {
  if (selectedActorIds.length !== 1) return null;
  const actor = actors.find((entry) => entry.id === selectedActorIds[0]);
  return actor && (rootContainer(actor.components) || isPlaceOnlyContainer(actor, actors)) ? actor : null;
}

const SCROLL_BOX_CLASS_ID = "2DScrollBoxComponent";
const WRAP_BOX_CLASS_ID = "2DWrapBoxComponent";
/** Boxes that stack their children. */
const STACK_CLASS_IDS: ReadonlySet<string> = new Set(["2DVerticalBoxComponent", "2DHorizontalBoxComponent"]);

type SizeAxes = { width: boolean; height: boolean };
type ParentComponent = { classId: string; properties?: Readonly<Record<string, unknown>> };

/** The axes a 2D Scroll Box scrolls along, by its Scroll Axis (Vertical when unset; Both is both). */
export function scrollBoxScrollAxes(properties: Readonly<Record<string, unknown>> | undefined): SizeAxes {
  const axis = properties?.scrollAxis;
  return { width: axis === "horizontal" || axis === "both", height: axis !== "horizontal" };
}

/** `properties` with Width Mode and Height Mode Content on `axes`, where the box has those modes. */
export function withContentSize(properties: Record<string, unknown>, axes: SizeAxes): Record<string, unknown> {
  const sized = { ...properties };
  if (axes.width && "widthMode" in sized) sized.widthMode = "content";
  if (axes.height && "heightMode" in sized) sized.heightMode = "content";
  return sized;
}

/**
 * The properties of a new component of `classId` joining `parent`: as given, except that a Vertical or Horizontal Box
 * joining any element is sized by its content, as a box is in UMG, and a Wrap Box joining a 2D Scroll Box is sized by its
 * content along the scroll direction, so it grows with its children and scrolls (a Fixed size there would give the
 * Scroll Box no scroll range). Its other axis keeps its size, where its lines wrap.
 */
export function componentPropertiesUnder(classId: string, properties: Record<string, unknown>, parent: ParentComponent | undefined): Record<string, unknown> {
  if (parent && STACK_CLASS_IDS.has(classId)) return withContentSize(properties, { width: true, height: true });
  if (parent?.classId !== SCROLL_BOX_CLASS_ID || classId !== WRAP_BOX_CLASS_ID) return properties;
  return withContentSize(properties, scrollBoxScrollAxes(parent.properties));
}

/**
 * `actor` joining the element `parent`, its root box component's properties as `componentPropertiesUnder` gives them. An
 * instance of a project Class keeps the size its Class gives it.
 */
function sizedForParent(actor: SerializedActor, parent: ParentComponent): SerializedActor {
  const own = overlayActorRootBox(actor);
  if (!own || !defaultActorClass(actor.classId)) return actor;
  const properties = componentPropertiesUnder(own.classId, own.properties, parent);
  return properties === own.properties ? actor
    : { ...actor, components: actor.components.map((component) => component === own ? { ...component, properties } : component) };
}

/**
 * New actors placed into `container`: its children, at its origin for it to lay them out, each with the container's
 * default slot (none stored: a button centres it, a panel-like frame fills) or, in a Uniform Grid or Grid Panel, the next free cell after its children and the actors placed
 * before it. A new box takes its content's size (`componentPropertiesUnder`).
 */
export function placeIntoContainer(
  actors: readonly SerializedActor[],
  placed: readonly SerializedActor[],
  container: SerializedActor,
): SerializedActor[] {
  const box = overlayActorRootBox(container);
  const siblings: unknown[] = actors.filter((actor) => actor.parentId === container.id).map((actor) => actor.layoutSlot);
  return placed.map((actor) => {
    const slot = overlaySlotInNextGridCell(undefined, box, siblings);
    siblings.push(slot);
    const child: SerializedActor = {
      ...sizedForParent(actor, box ?? overlayActorRootVisual(container) ?? { classId: container.classId }),
      parentId: container.id,
      transform: { ...actor.transform, position: [0, 0, actor.transform.position[2]] },
    };
    if (slot) child.layoutSlot = slot;
    else delete child.layoutSlot;
    return child;
  });
}

/**
 * Helpers decorate the element they sit on and take no slot; a new one stays a root component. (A 2D Button on a
 * surface is such a helper too, which layout works out for itself wherever it sits.)
 */
const HELPER_COMPONENT_CLASS_IDS: ReadonlySet<string> = new Set([
  "2DFocusTargetComponent",
  "2DMaskComponent",
]);

/** Whether a new component of this class (or of a project class with this ancestry) is a 2D element that a container lays out. */
export function isLaidOutComponentClass(classId: string, ancestry: readonly string[] = []): boolean {
  const engine = [classId, ...ancestry].find(isSceneLayerExclusiveComponent);
  return engine !== undefined && !HELPER_COMPONENT_CLASS_IDS.has(engine);
}

/** The slot a component joining `parent` among `components` stores, as `placeIntoContainer` gives an actor. */
export function componentSlotUnder(
  components: ReadonlyArray<{ parentId?: string | null; properties: Readonly<Record<string, unknown>> }>,
  parent: { id: string; classId: string; properties?: Readonly<Record<string, unknown>> },
): OverlayLayoutSlot | undefined {
  const siblings = components.filter((component) => component.parentId === parent.id).map((component) => component.properties.layoutSlot);
  return overlaySlotInNextGridCell(undefined, parent, siblings);
}

/**
 * Where Add Component puts a new component on one actor in a Scene Layer: under the actor's root container (its root
 * layout box, else its root 2D Panel) when the new component is a laid-out 2D element, with that container's default
 * slot or next free grid cell; null keeps it a root component.
 */
export function addedComponentPlacement(
  components: readonly SerializedComponent[],
  classId: string,
  ancestry?: readonly string[],
): { parentId: string; layoutSlot?: OverlayLayoutSlot } | null {
  if (!isLaidOutComponentClass(classId, ancestry)) return null;
  const parent = rootContainer(components);
  if (!parent) return null;
  const slot = componentSlotUnder(components, parent);
  return { parentId: parent.id, ...(slot ? { layoutSlot: slot } : {}) };
}
