import { overlayCanvasAlignmentOffset, overlayCanvasUnplace, resolveOverlayCanvasSlot, sameSceneLayerRect } from "./overlay-canvas-slot";
import { isOverlayCanvasSizedActor, resolveOverlayLayout, type OverlayLayoutOptions } from "./overlay-layout";
import type { SerializedActor, SerializedTransform } from "./scene";
import { TEXT2D_COMPONENT_CLASS_IDS } from "./text2d";

/** A pose a viewport gesture left an actor's mesh at (its laid-out frame), and a 2D Text's resized wraps in pixels. */
export type OverlayCanvasLivePose = SerializedTransform & { text2dWrap?: { wrapWidth: number; wrapHeight: number } };

const zAngle = ([x, y, z, w]: readonly number[]) => Math.atan2(2 * (w! * z! + x! * y!), 1 - 2 * (y! * y! + z! * z!));
const isText = (actor: SerializedActor) =>
  actor.components.some((component) => !component.parentId && (TEXT2D_COMPONENT_CLASS_IDS as readonly string[]).includes(component.classId));
const topLevel = (actor: SerializedActor, ids: ReadonlySet<string>) => !actor.parentId || actor.parentId === actor.id || !ids.has(actor.parentId);

/**
 * The design poses of top-level Scene Layer actors a viewport gesture moved, resized or turned while the layer was laid
 * out for `options.canvas` (a Preview Size's view) or at a non-centre Alignment: `live` holds each mesh's pose, which is
 * where layout drew it (its centre, its laid-out scale). Each top-level actor of `live` gets the design pose that lays out
 * exactly there (`overlayCanvasUnplace`, the inverse of the canvas placement): its centre on the design canvas less its
 * Alignment offset, and its design size, written as its scale (a scale ratio against its design size, so a stretched
 * axis keeps its insets and a dragged edge changes only its own) or, for a resized 2D Text, as its wraps. An element
 * that cannot stretch moves as a point anchor. Child actors (their poses are local to a parent) are left out, and so is
 * everything when nothing needs converting (no view other than the canvas and only centre Alignments): the live pose is
 * then the design pose.
 */
export function overlayCanvasDesignPoses(actors: readonly SerializedActor[], live: ReadonlyMap<string, OverlayCanvasLivePose>,
  options: OverlayLayoutOptions): Map<string, OverlayCanvasLivePose> {
  const designs = new Map<string, OverlayCanvasLivePose>();
  const ids = new Set(actors.map((actor) => actor.id));
  const canvas = options.canvas && !sameSceneLayerRect(options.canvas.design, options.canvas.view) ? options.canvas : undefined;
  const moved = actors.filter((actor) => live.has(actor.id) && topLevel(actor, ids));
  const aligned = (actor: SerializedActor) => {
    const { alignment } = resolveOverlayCanvasSlot(actor.canvasSlot);
    return isOverlayCanvasSizedActor(actor) && (alignment[0] !== 0.5 || alignment[1] !== 0.5);
  };
  if (moved.length === 0 || !canvas && !moved.some(aligned)) return designs;
  const ppu = options.pixelsPerUnit !== undefined && options.pixelsPerUnit > 0 ? options.pixelsPerUnit : 100;
  // Where layout drew each actor when the gesture began, and the size it has on the design canvas.
  const laid = resolveOverlayLayout(actors, { ...options, canvas, includeUnmanagedBounds: true });
  const design = canvas ? resolveOverlayLayout(actors, { ...options, canvas: undefined, includeUnmanagedBounds: true }) : laid;
  const laidById = new Map(laid.actors.map((actor) => [actor.id, actor]));
  for (const actor of moved) {
    const pose = live.get(actor.id)!;
    const slot = resolveOverlayCanvasSlot(actor.canvasSlot, canvas?.rootAnchor);
    const start = laidById.get(actor.id)?.transform;
    const viewSize = laid.sizes.get(actor.id), designSize = design.sizes.get(actor.id);
    const center: [number, number] = [pose.position[0], pose.position[1]];
    if (!isOverlayCanvasSizedActor(actor) || !start || !viewSize || !designSize) {
      // Its origin follows the middle of its anchors as a point.
      const placed = canvas ? overlayCanvasUnplace({ center, size: [0, 0] }, slot, canvas, false).center : center;
      designs.set(actor.id, { ...pose, position: [placed[0], placed[1], pose.position[2]] });
      continue;
    }
    const text = isText(actor);
    // The gesture's resize as a factor of the drawn size: a 2D Text's wraps, any other element's mesh scale.
    const factor = ([0, 1] as const).map((axis) => {
      if (text) return 1;
      const from = start.scale[axis]!, to = pose.scale[axis]!;
      return Math.abs(from) > 1e-9 ? to / from : 1;
    });
    const wraps = pose.text2dWrap ? [pose.text2dWrap.wrapWidth, pose.text2dWrap.wrapHeight] : undefined;
    const drawn: [number, number] = [0, 1].map((axis) =>
      wraps && wraps[axis]! > 0 ? wraps[axis]! / ppu : viewSize[axis]! * factor[axis]!) as [number, number];
    const box = canvas ? overlayCanvasUnplace({ center, size: drawn }, slot, canvas, true) : { center, size: drawn };
    const offset = overlayCanvasAlignmentOffset(box.size, slot.alignment, zAngle(pose.rotation));
    const position: [number, number, number] = [box.center[0] - offset[0], box.center[1] - offset[1], pose.position[2]];
    if (text) {
      designs.set(actor.id, {
        position, rotation: pose.rotation, scale: [...actor.transform.scale],
        ...(wraps ? { text2dWrap: { wrapWidth: wraps[0]! > 0 ? box.size[0] * ppu : 0, wrapHeight: wraps[1]! > 0 ? box.size[1] * ppu : 0 } } : {}),
      });
      continue;
    }
    // Its stored scale sizes it on the design canvas: scaled by how its design size changed.
    const scale = [0, 1].map((axis) => {
      const authored = actor.transform.scale[axis]!;
      return Math.abs(designSize[axis]!) > 1e-9 ? authored * box.size[axis]! / designSize[axis]! : authored * factor[axis]!;
    });
    designs.set(actor.id, { position, rotation: pose.rotation, scale: [scale[0]!, scale[1]!, actor.transform.scale[2]] });
  }
  return designs;
}
