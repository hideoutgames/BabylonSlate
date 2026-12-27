import type { Camera } from "@babylonjs/core/Cameras/camera";
import { Camera as BabylonCamera } from "@babylonjs/core/Cameras/camera";
import type { Effect } from "@babylonjs/core/Materials/effect";
import type { Scene } from "@babylonjs/core/scene";
import type { PortalSurfaceBinding } from "./portal-surface-state";

/** Openings a view's occlusion leaves out at most: the nearest that face it. */
export const MAX_VIEW_OPENINGS = 4;
const OPENINGS_UNIFORM = "viewOpenings", OPENINGS_STATE_UNIFORM = "viewOpeningsState";
export const VIEW_OPENING_UNIFORMS: readonly string[] = [OPENINGS_UNIFORM, OPENINGS_STATE_UNIFORM];

/**
 * Declares `onViewOpening(ray, distance)`: whether what shows at `distance` along the view on `ray` (view space, 1
 * ahead) is a Portal's surface. Its depth is a flat plane's, where what one sees through it lies further: an effect
 * that reads depth takes no surface for a wall.
 *
 * On a plane, the position across an opening and 1 are, over the distance, linear in the ray: three products give them.
 */
export const VIEW_OPENINGS_GLSL = `uniform vec4 ${OPENINGS_UNIFORM}[${MAX_VIEW_OPENINGS * 3}];
uniform vec2 ${OPENINGS_STATE_UNIFORM};
bool onViewOpening(vec3 ray, float distance) {
  for (int i = 0; i < ${MAX_VIEW_OPENINGS}; i++) {
    if (float(i) >= ${OPENINGS_STATE_UNIFORM}.x) { return false; }
    float reach = dot(${OPENINGS_UNIFORM}[i * 3 + 2].xyz, ray);
    float share = distance * reach;
    if (reach <= 0.0 || share > 1.004 || (share < 0.996 && distance > ${OPENINGS_STATE_UNIFORM}.y)) { continue; }
    if (abs(dot(${OPENINGS_UNIFORM}[i * 3].xyz, ray)) <= reach && abs(dot(${OPENINGS_UNIFORM}[i * 3 + 1].xyz, ray)) <= reach) { return true; }
  }
  return false;
}
`;

type OpeningSource = () => readonly PortalSurfaceBinding[];
const sources = new WeakMap<Scene, OpeningSource>();

/** The scene's portal owner lists the openings drawn now. Returns the release. */
export function registerViewOpenings(scene: Scene, source: OpeningSource): () => void {
  sources.set(scene, source);
  return () => { if (sources.get(scene) === source) sources.delete(scene); };
}

const values = new Float32Array(MAX_VIEW_OPENINGS * 12);
type Vec = readonly [number, number, number];
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** Writes the rows of the inverse of [across, up, centre], all in view space, at `out[at]`; false for an edge-on one. */
export function writeViewOpening(across: Vec, up: Vec, center: Vec, out: Float32Array, at: number): boolean {
  const rows = [cross(up, center), cross(center, across), cross(across, up)] as const;
  const volume = across[0] * rows[0][0] + across[1] * rows[0][1] + across[2] * rows[0][2];
  if (!(Math.abs(volume) > 1e-9)) return false;
  rows.forEach((row, index) => row.forEach((value, axis) => { out[at + index * 4 + axis] = value / volume; }));
  return true;
}

/** Binds the openings `camera` faces, the nearest first (`VIEW_OPENINGS_GLSL`). */
export function bindViewOpenings(effect: Effect, camera: Camera): void {
  const openings = camera.mode === BabylonCamera.PERSPECTIVE_CAMERA ? sources.get(camera.getScene())?.() ?? [] : [];
  let count = 0;
  if (openings.length) {
    const v = camera.getViewMatrix().m, eye = camera.globalPosition;
    // The distance ahead is positive in either handedness.
    const ahead = camera.getScene().useRightHandedSystem ? -1 : 1;
    const turn = (x: number, y: number, z: number): Vec => [
      x * v[0]! + y * v[4]! + z * v[8]!, x * v[1]! + y * v[5]! + z * v[9]!, (x * v[2]! + y * v[6]! + z * v[10]!) * ahead,
    ];
    const facing = openings
      .map((opening) => ({ opening, x: opening.center.x - eye.x, y: opening.center.y - eye.y, z: opening.center.z - eye.z }))
      .filter(({ opening: { normal }, x, y, z }) => x * normal.x + y * normal.y + z * normal.z < 0)
      .sort((a, b) => a.x * a.x + a.y * a.y + a.z * a.z - b.x * b.x - b.y * b.y - b.z * b.z);
    for (const { opening: { halfWidth: across, halfHeight: up }, x, y, z } of facing) {
      if (count === MAX_VIEW_OPENINGS) break;
      if (writeViewOpening(turn(across.x, across.y, across.z), turn(up.x, up.y, up.z), turn(x, y, z), values, count * 12)) count++;
    }
  }
  // Anything as near as the near plane is the cap over an opening the eye is about to enter (`portals.ts`).
  effect.setFloat2(OPENINGS_STATE_UNIFORM, count, camera.minZ * 1.01);
  if (count) effect.setArray4(OPENINGS_UNIFORM, values as unknown as number[]);
}
