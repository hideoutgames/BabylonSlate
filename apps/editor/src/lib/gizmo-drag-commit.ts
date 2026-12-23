import {
  TEXT2D_COMPONENT_CLASS_IDS,
  overlayCanvasDesignPoses,
  patchComponentProperties,
  type OverlayCanvasLivePose,
  type OverlayLayoutOptions,
  type SerializedActor,
} from "@haptic/core";
import { overlayOwnSizeResize, overlaySizeOwner, withOverlaySizeEdit } from "./overlay-size-rows";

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

/**
 * Persist gizmo TRS. A resize writes what the element's Size row writes: a 2D Text / Rich Text its wrap px, an element with
 * its own Width and Height (`overlayOwnSizeResize`) those, any other its scale. `keepOwnSize`: its scale all the same,
 * where a Timeline Clip animates that Width or Height.
 */
export function applyLiveGizmoToActor(
  actor: SerializedActor,
  live: LiveGizmoTransform,
  { keepOwnSize = false }: { keepOwnSize?: boolean } = {},
): SerializedActor {
  const wrap = live.text2dWrap;
  const owner = wrap || keepOwnSize ? undefined : overlaySizeOwner(actor);
  const resized = owner ? overlayOwnSizeResize(owner, actor.transform.scale, live.scale) : null;
  if (resized) {
    const { scale, size } = resized;
    return withOverlaySizeEdit({ ...actor, transform: { position: live.position, rotation: live.rotation, scale } }, { size });
  }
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
 * The document after a gizmo drag over `actors` (the document as the drag began), from the poses it left each selected
 * root's mesh at (`lives`). A top-level Scene Layer element's mesh is where layout drew it: its centre, for the view a
 * Preview Size lays the layer out at; its stored pose is its design pose, its Position its Canvas Alignment point. So
 * each such actor gets the design pose that layout draws exactly where the drag left it (`overlayCanvasDesignPoses`,
 * the canvas placement reversed); child actors and the rest keep what the drag wrote. `options` are the layout's the
 * viewport drew with, its Preview Size's canvas included.
 */
export function withGizmoDesignPoses(actors: readonly SerializedActor[], lives: readonly LiveGizmoTransform[], options: OverlayLayoutOptions | null): SerializedActor[] {
  const byId = new Map(lives.map((live) => [live.actorId, live]));
  const designs = options ? overlayCanvasDesignPoses(actors, byId, options) : new Map<string, OverlayCanvasLivePose>();
  return actors.map((actor) => {
    const live = byId.get(actor.id);
    if (!live) return actor;
    const design = designs.get(actor.id);
    return applyLiveGizmoToActor(actor, design ? { ...live, ...design, actorId: actor.id } : live);
  });
}
