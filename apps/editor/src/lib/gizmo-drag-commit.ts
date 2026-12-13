import {
  TEXT2D_COMPONENT_CLASS_IDS,
  isOverlayCanvasSizedActor,
  overlayCanvasAlignmentOffset,
  patchComponentProperties,
  resolveOverlayCanvasSlot,
  resolveOverlayLayout,
  type OverlayLayoutOptions,
  type SerializedActor,
} from "@haptic/core";

/**
 * Live mesh TRS may be written back only for an in-progress gizmo drag.
 * Spurious Babylon `onDragEnd` (attach/rebuild) must not re-dirty after Save.
 */
export function takeGizmoDragScene<T>(ref: { current: T | null }): T | null {
  const scene = ref.current;
  ref.current = null;
  return scene;
}

export type LiveGizmoTransform = {
  actorId: string;
  position: [number, number, number];
  rotation: [number, number, number, number];
  scale: [number, number, number];
  text2dWrap?: { wrapWidth: number; wrapHeight: number };
};

/** Persist gizmo TRS; 2D Text / Rich Text resize writes wrap px, not actor scale. */
export function applyLiveGizmoToActor(
  actor: SerializedActor,
  live: LiveGizmoTransform,
): SerializedActor {
  const wrap = live.text2dWrap;
  return {
    ...actor,
    transform: {
      position: live.position,
      rotation: live.rotation,
      scale: live.scale,
    },
    components: wrap
      ? actor.components.map((component) =>
          (TEXT2D_COMPONENT_CLASS_IDS as readonly string[]).includes(
            component.classId,
          )
            ? {
                ...component,
                properties: patchComponentProperties(
                  patchComponentProperties(
                    component.properties,
                    "wrapWidth",
                    wrap.wrapWidth,
                  ),
                  "wrapHeight",
                  wrap.wrapHeight,
                ),
              }
            : component,
        )
      : actor.components,
  };
}

/**
 * A gizmo drag leaves a top-level sized Scene Layer element's mesh at its laid-out centre; its stored Position is its
 * Canvas Alignment point (`overlay-canvas-slot.ts`). Each such actor of `actors` (the document after the drag) gets the
 * Position whose Alignment point puts its centre where the drag left it, at the size the drag gave it. Actors at the
 * default centre Alignment, child actors and other content are unchanged. `options` are the layout's (`OverlayLayoutOptions`).
 */
export function withCanvasAlignmentPositions(actors: readonly SerializedActor[], movedIds: ReadonlySet<string>, options: OverlayLayoutOptions): SerializedActor[] {
  const byId = new Map(actors.map((actor) => [actor.id, actor]));
  const aligned = actors.filter((actor) => {
    if (!movedIds.has(actor.id) || (actor.parentId && actor.parentId !== actor.id && byId.has(actor.parentId))) return false;
    const slot = resolveOverlayCanvasSlot(actor.canvasSlot);
    return isOverlayCanvasSizedActor(actor) && (slot.alignment[0] !== 0.5 || slot.alignment[1] !== 0.5);
  });
  if (aligned.length === 0) return [...actors];
  const ids = new Set(aligned.map((actor) => actor.id));
  // Laid out centred, the drag's pose is the centre: its sizes are what the drag gave each element.
  const centred = actors.map((actor) => {
    if (!ids.has(actor.id)) return actor;
    const rest = { ...actor };
    delete rest.canvasSlot;
    return rest;
  });
  // On the design canvas: the drag's pose is a design pose.
  const sizes = resolveOverlayLayout(centred, { ...options, canvas: undefined, includeUnmanagedBounds: true }).sizes;
  return actors.map((actor) => {
    const size = ids.has(actor.id) ? sizes.get(actor.id) : undefined;
    if (!size) return actor;
    const [x, y, z, w] = actor.transform.rotation;
    const offset = overlayCanvasAlignmentOffset(size, resolveOverlayCanvasSlot(actor.canvasSlot).alignment, Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z)));
    const [px, py, pz] = actor.transform.position;
    return { ...actor, transform: { ...actor.transform, position: [px - offset[0], py - offset[1], pz] } };
  });
}
