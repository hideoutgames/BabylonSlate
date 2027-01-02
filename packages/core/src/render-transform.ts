/**
 * Render Transform of a 2D Scene Layer element: a purely visual 2D affine change applied after layout, as Unreal's
 * widget Render Transform is. It moves what the element (and, through it, its descendants) draws, and nothing else:
 * layout, sizes, the authored and laid-out transforms scripts read, physics, focus and the hit area keep the
 * untransformed rectangle.
 *
 * Frame: the element's own axes in layer units (its local space after its own scale, before its rotation), Y up.
 * - `translation`: layer units, along the element's axes (the same as Position for an unrotated element).
 * - `rotation`: degrees, positive counter-clockwise, like an actor's Z rotation.
 * - `scale`: factors, default 1, 1.
 * - `shear`: degrees, as Unreal's Shear: factors `kx = tan(shear.x)`, `ky = tan(shear.y)` (each angle clamped to
 *   ±89), applied as `x' = x - kx·y`, `y' = y - ky·x` in this Y-up frame, which is Unreal's `x' = x + kx·y`,
 *   `y' = y + ky·x` on its Y-down screen: a positive Shear X slants the bottom edge right.
 * - `pivot`: normalized over the element's drawn rectangle, 0, 0 its top-left corner and 1, 1 its bottom-right (the
 *   Left / Top naming of slot alignment), default 0.5, 0.5 (the centre).
 * Order, as Unreal's: about the pivot, Scale, then Shear, then Rotation, then Translation:
 * `p' = R · Sh · S · (p - pivot) + pivot + translation`.
 */
export interface RenderTransform2D {
  translation: [number, number];
  rotation: number;
  scale: [number, number];
  shear: [number, number];
  pivot: [number, number];
}

/** A 2D affine matrix in column-vector form: `x' = a·x + c·y + tx`, `y' = b·x + d·y + ty`. */
export type Affine2D = readonly [a: number, b: number, c: number, d: number, tx: number, ty: number];

/** A rectangle in the element's frame (layer units, Y up). */
export interface RenderTransformRect {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export const RENDER_TRANSFORM_SHEAR_LIMIT = 89;
export const IDENTITY_AFFINE_2D: Affine2D = Object.freeze([1, 0, 0, 1, 0, 0] as const);
export const DEFAULT_RENDER_TRANSFORM: Readonly<RenderTransform2D> = Object.freeze({
  translation: Object.freeze([0, 0]) as unknown as [number, number],
  rotation: 0,
  scale: Object.freeze([1, 1]) as unknown as [number, number],
  shear: Object.freeze([0, 0]) as unknown as [number, number],
  pivot: Object.freeze([0.5, 0.5]) as unknown as [number, number],
});

const finite = (value: unknown, fallback: number): number => typeof value === "number" && Number.isFinite(value) ? value : fallback;
const pair = (value: unknown, fallback: readonly [number, number]): [number, number] => {
  if (Array.isArray(value)) return [finite(value[0], fallback[0]), finite(value[1], fallback[1])];
  if (value && typeof value === "object") {
    const vector = value as { x?: unknown; y?: unknown };
    return [finite(vector.x, fallback[0]), finite(vector.y, fallback[1])];
  }
  return [fallback[0], fallback[1]];
};
const clampShear = (value: number): number => Math.max(-RENDER_TRANSFORM_SHEAR_LIMIT, Math.min(RENDER_TRANSFORM_SHEAR_LIMIT, value));

/** A render transform with every value read (non-finite values take their default, shear is clamped). */
export function renderTransformOf(value: unknown): RenderTransform2D {
  const source = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  const shear = pair(source.shear, DEFAULT_RENDER_TRANSFORM.shear);
  return {
    translation: pair(source.translation, DEFAULT_RENDER_TRANSFORM.translation),
    rotation: finite(source.rotation, 0),
    scale: pair(source.scale, DEFAULT_RENDER_TRANSFORM.scale),
    shear: [clampShear(shear[0]), clampShear(shear[1])],
    pivot: pair(source.pivot, DEFAULT_RENDER_TRANSFORM.pivot),
  };
}

/** Whether every value, pivot included, is its default: the block is then omitted. */
export function isDefaultRenderTransform(transform: RenderTransform2D): boolean {
  return transform.pivot[0] === 0.5 && transform.pivot[1] === 0.5 && isIdentityRenderTransform(transform);
}

/** Whether the transform draws nothing differently (the pivot alone changes nothing). */
export function isIdentityRenderTransform(transform: RenderTransform2D): boolean {
  return transform.translation[0] === 0 && transform.translation[1] === 0 && transform.rotation === 0 &&
    transform.scale[0] === 1 && transform.scale[1] === 1 && transform.shear[0] === 0 && transform.shear[1] === 0;
}

/** The stored block: the read transform, or undefined when every value is its default. */
export function normalizeRenderTransform(value: unknown): RenderTransform2D | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const transform = renderTransformOf(value);
  return isDefaultRenderTransform(transform) ? undefined : transform;
}

/** `rect`'s point at the normalized pivot (0, 0 top-left, 1, 1 bottom-right). */
export function renderTransformPivotPoint(transform: RenderTransform2D, rect: RenderTransformRect): [number, number] {
  return [rect.minX + transform.pivot[0] * (rect.maxX - rect.minX), rect.maxY - transform.pivot[1] * (rect.maxY - rect.minY)];
}

/** The render transform as one affine matrix about its pivot on `rect` (see {@link RenderTransform2D} for the order). */
export function composeRenderTransform(transform: RenderTransform2D, rect: RenderTransformRect): Affine2D {
  if (isIdentityRenderTransform(transform)) return IDENTITY_AFFINE_2D;
  const out: [number, number, number, number, number, number] = [0, 0, 0, 0, 0, 0];
  composeRenderTransformToRef(transform, rect, out);
  return out;
}

/** The same into `out`'s first six numbers, for what every frame composes. */
export function composeRenderTransformToRef(transform: RenderTransform2D, rect: RenderTransformRect, out: { [index: number]: number }): void {
  const radians = transform.rotation * Math.PI / 180;
  const cos = Math.cos(radians), sin = Math.sin(radians);
  const kx = Math.tan(transform.shear[0] * Math.PI / 180), ky = Math.tan(transform.shear[1] * Math.PI / 180);
  const sx = transform.scale[0], sy = transform.scale[1];
  // R · Sh with Sh = [[1, -kx], [-ky, 1]], then each column times its scale.
  const a = (cos + sin * ky) * sx, b = (sin - cos * ky) * sx;
  const c = (-cos * kx - sin) * sy, d = (cos - sin * kx) * sy;
  // The pivot's point on the rectangle (`renderTransformPivotPoint`).
  const px = rect.minX + transform.pivot[0] * (rect.maxX - rect.minX), py = rect.maxY - transform.pivot[1] * (rect.maxY - rect.minY);
  out[0] = a; out[1] = b; out[2] = c; out[3] = d;
  out[4] = transform.translation[0] + px - (a * px + c * py); out[5] = transform.translation[1] + py - (b * px + d * py);
}

/** `m ∘ n`: apply `n`, then `m`. */
export function multiplyAffine2D(m: Affine2D, n: Affine2D): Affine2D {
  return [
    m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

/** The inverse, or null for a singular matrix (a zero scale draws nothing to invert). */
export function invertAffine2D(m: Affine2D): Affine2D | null {
  const det = m[0] * m[3] - m[1] * m[2];
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return null;
  const a = m[3] / det, b = -m[1] / det, c = -m[2] / det, d = m[0] / det;
  return [a, b, c, d, -(a * m[4] + c * m[5]), -(b * m[4] + d * m[5])];
}

export function applyAffine2D(m: Affine2D, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

/** A render transform with some of its values replaced (`renderTransformOf` reads the result). */
export function withRenderTransformValues(value: unknown, patch: Partial<RenderTransform2D>): RenderTransform2D {
  return renderTransformOf({ ...renderTransformOf(value), ...patch });
}

export const componentRenderTransformOf = (component: { properties?: Readonly<Record<string, unknown>> }): RenderTransform2D =>
  renderTransformOf(component.properties?.renderTransform);
