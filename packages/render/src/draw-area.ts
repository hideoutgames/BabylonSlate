import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";

/** A rectangle of a target, in its pixels from the bottom left. */
export interface TargetArea {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * The part of the bound target that every draw keeps to now, a scissor: of a pass that shades no more (a planar mirror's,
 * a seamless view's), and inside that of a see-through Sprite's cut (`covered-draws.ts`). A single draw's own clip (a
 * container's, `overlay-layout-render.ts`) lies inside it and gives it back.
 */
const areas = new WeakMap<AbstractEngine, TargetArea>();

export function drawAreaOf(engine: AbstractEngine): TargetArea | null {
  return areas.get(engine) ?? null;
}

/** Keeps the next draws to `area`, which its owner leaves as it is meanwhile; null for the whole target. */
export function setDrawArea(engine: AbstractEngine, area: TargetArea | null): void {
  if (area) areas.set(engine, area);
  else areas.delete(engine);
  endDrawClip(engine);
}

/** Writes what `area` leaves of the pixels from `left` to `right` and `bottom` to `top` into `into`; false when none. */
export function intersectArea(area: TargetArea | null, left: number, bottom: number, right: number, top: number, into: TargetArea): boolean {
  if (area) {
    left = Math.max(left, area.x); right = Math.min(right, area.x + area.width);
    bottom = Math.max(bottom, area.y); top = Math.min(top, area.y + area.height);
  }
  into.x = left; into.y = bottom; into.width = Math.max(0, right - left); into.height = Math.max(0, top - bottom);
  return into.width > 0 && into.height > 0;
}

/** Clips the next draw to `clip`, inside the area, up to `endDrawClip`; `clip` holds what is left then. */
export function clipDraw(engine: AbstractEngine, clip: TargetArea): void {
  const area = areas.get(engine);
  if (area) intersectArea(area, clip.x, clip.y, clip.x + clip.width, clip.y + clip.height, clip);
  engine.enableScissor(clip.x, clip.y, clip.width, clip.height);
}

/** Ends a draw's clip: the next ones have the area again, or the whole target. */
export function endDrawClip(engine: AbstractEngine): void {
  const area = areas.get(engine);
  if (area) engine.enableScissor(area.x, area.y, area.width, area.height);
  else engine.disableScissor();
}
