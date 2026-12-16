import {
  composeAffineTransform,
  createAffineTransform,
  decomposeAffineTransform,
  invertAffineTransform,
  multiplyAffineTransforms,
} from "./affine-transform";
import { componentHasTransform } from "./engine-components";
import type { Transform } from "./math-rng";
import type { ActorDefaults } from "./project";
import type { SerializedComponent, SerializedTransform } from "./scene";

/**
 * A Class's or Prefab's Root Scale: X/Y/Z multipliers on its Prefab Root, baked into the top-level component rows of
 * every template (`applyRootScaleToComponents`), so placed and spawned copies show it while their own actor Scale
 * stays theirs. Every axis is finite and non-zero; a negative axis mirrors, as a component Scale does.
 */
export type RootScale = [number, number, number];

const IDENTITY_ROOT_SCALE: Readonly<RootScale> = [1, 1, 1];

/**
 * A stored Root Scale, or undefined when the value is not one: three finite non-zero numbers (a zero axis would
 * collapse the components beyond recovery, so it is never stored). 1, 1, 1 is kept: a Class stores it to override
 * a parent Class's Root Scale. Writers omit the value when it equals what it inherits.
 */
export function normalizeRootScale(value: unknown): RootScale | undefined {
  if (!Array.isArray(value) || value.length !== 3) return undefined;
  const [x, y, z] = value as unknown[];
  if (![x, y, z].every((axis) => typeof axis === "number" && Number.isFinite(axis) && axis !== 0)) return undefined;
  return [x as number, y as number, z as number];
}

/** Whether a stored Root Scale is the identity (or absent). */
export function isIdentityRootScale(scale: Readonly<RootScale> | undefined): boolean {
  return !scale || (scale[0] === 1 && scale[1] === 1 && scale[2] === 1);
}

/**
 * The Root Scale a Class chain (nearest first) gives its components: the nearest Class that sets one wins, as for
 * the other Actor Defaults; values never multiply along the chain. 1, 1, 1 when no Class sets one.
 */
export function resolveRootScale(chain: Iterable<Pick<ActorDefaults, "rootScale"> | undefined>): RootScale {
  for (const defaults of chain) {
    const scale = normalizeRootScale(defaults?.rootScale);
    if (scale) return scale;
  }
  return [...IDENTITY_ROOT_SCALE];
}

function toTransform(transform: SerializedTransform): Transform {
  const [px, py, pz] = transform.position;
  const [rx, ry, rz, rw] = transform.rotation;
  const [sx, sy, sz] = transform.scale;
  return { position: { x: px, y: py, z: pz }, rotation: { x: rx, y: ry, z: rz, w: rw }, scale: { x: sx, y: sy, z: sz } };
}

function fromTransform(transform: Transform): SerializedTransform {
  const { position: p, rotation: r, scale: s } = transform;
  return { position: [p.x, p.y, p.z], rotation: [r.x, r.y, r.z, r.w], scale: [s.x, s.y, s.z] };
}

function copySerializedTransform(transform: SerializedTransform | undefined): SerializedTransform {
  return transform
    ? { position: [...transform.position], rotation: [...transform.rotation], scale: [...transform.scale] }
    : { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] };
}

/** Uniform scale, or an unrotated row, commutes with the row's rotation: the per-axis product is exact. */
function commutes(transform: SerializedTransform, scale: Readonly<RootScale>): boolean {
  const [x, y, z] = transform.rotation;
  return (scale[0] === scale[1] && scale[1] === scale[2]) || (x === 0 && y === 0 && z === 0);
}

const localScratch = createAffineTransform();
const rootScratch = createAffineTransform();
const worldScratch = createAffineTransform();

function rootMatrix(scale: Readonly<RootScale>) {
  return composeAffineTransform(
    { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: scale[0], y: scale[1], z: scale[2] } },
    rootScratch,
  );
}

/**
 * A top-level component's local transform under a Prefab Root scaled by `scale`, as the one transform the row
 * stores: the same composition as a child under a scaled parent (`local × parentWorld`, the runtime's
 * `composeParentChildTransform`). Position scales per axis exactly. Uniform scale, an unrotated row and
 * axis-aligned (quarter-turn) rotations are exact; non-uniform scale over an obliquely rotated row would shear the
 * row's basis, which no transform stores, so the row keeps each axis's world length and the nearest rotation.
 */
export function rootScaledTransform(transform: SerializedTransform | undefined, scale: Readonly<RootScale>): SerializedTransform {
  const local = copySerializedTransform(transform);
  const [sx, sy, sz] = scale;
  if (commutes(local, scale)) {
    return {
      position: [local.position[0] * sx, local.position[1] * sy, local.position[2] * sz],
      rotation: local.rotation,
      scale: [local.scale[0] * sx, local.scale[1] * sy, local.scale[2] * sz],
    };
  }
  const source = toTransform(local);
  const world = multiplyAffineTransforms(composeAffineTransform(source, localScratch), rootMatrix(scale), worldScratch);
  const out = toTransform(local);
  decomposeAffineTransform(world, source.rotation, out, { x: sx * local.scale[0], y: sy * local.scale[1], z: sz * local.scale[2] });
  return fromTransform(out);
}

/**
 * The inverse of `rootScaledTransform`: the authored local transform of a top-level component shown at `transform`
 * under a Prefab Root scaled by `scale`. Exact wherever `rootScaledTransform` is; under non-uniform scale with an
 * oblique rotation it returns the nearest transform, so a round trip there is approximate.
 */
export function rootUnscaledTransform(transform: SerializedTransform, scale: Readonly<RootScale>): SerializedTransform {
  const shown = copySerializedTransform(transform);
  const [sx, sy, sz] = scale;
  if (commutes(shown, scale)) {
    return {
      position: [shown.position[0] / sx, shown.position[1] / sy, shown.position[2] / sz],
      rotation: shown.rotation,
      scale: [shown.scale[0] / sx, shown.scale[1] / sy, shown.scale[2] / sz],
    };
  }
  const inverse = rootMatrix(scale);
  if (!invertAffineTransform(inverse, inverse)) return shown;
  const source = toTransform(shown);
  const local = multiplyAffineTransforms(composeAffineTransform(source, localScratch), inverse, worldScratch);
  const out = toTransform(shown);
  decomposeAffineTransform(local, source.rotation, out, { x: shown.scale[0] / sx, y: shown.scale[1] / sy, z: shown.scale[2] / sz });
  return fromTransform(out);
}

/**
 * A template's rows with the Root Scale baked into each top-level row that has a transform (`rootScaledTransform`);
 * rows with a parent component inherit it through the hierarchy and are kept as they are. Returns `rows` itself
 * for no Root Scale or 1, 1, 1.
 */
export function applyRootScaleToComponents<R extends readonly SerializedComponent[]>(
  rows: R,
  scale: Readonly<RootScale> | undefined,
): R {
  if (!scale || isIdentityRootScale(scale)) return rows;
  return rows.map((row) =>
    row.parentId || !componentHasTransform(row.classId)
      ? row
      : { ...row, transform: rootScaledTransform(row.transform, scale) }) as unknown as R;
}
