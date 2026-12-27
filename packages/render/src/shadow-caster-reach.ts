import { Camera } from "@babylonjs/core/Cameras/camera";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Scene } from "@babylonjs/core/scene";
import { UNITS_PER_METRE } from "@haptic/core";
import { sceneRenderingSettings } from "./render-settings";
import type { AtlasCascadedShadowGenerator } from "./shadow-atlas";
import { SHADOW_FILTER_REACH_TEXELS } from "./shadow-filter";

/** Numbers a plane holds: its inward normal, its distance term with the margin, and how far it falls per unit along the sun's rays. */
const PLANE = 5;
/** A cascade's planes: the view's four sides, then where the cascade starts and ends in view depth. */
const PLANES = 6;
/** Room round a caster for what a receiver's bias, its waves and rounding move it by (10 cm). */
const MARGIN = 0.1 * UNITS_PER_METRE;
/** The share of a cascade's length over which it blends into the next (`cascadeBlendPercentage`), and as much again. */
const BLEND_SHARE = 2;

/**
 * Which cascades of the sun a caster's shadow can show in. A cascade is drawn for a square round a slice of the camera's
 * view, several times the slice, so most of what stands in the square shadows nothing the view shows there: what stands
 * behind the camera or beside its view, and near casters in the far cascades. Here the caster's box, carried along the
 * sun's rays down to the lowest receiver (`floor`), is held against the slice itself: wholly outside one of its planes,
 * no point the cascade is read at lies in the shadow.
 *
 * Only for a map read by its own camera's view alone (`fit` refuses the others), with a perspective view and without
 * Contact Hardening, whose penumbra has no bound worth testing against.
 */
export class CascadeReach {
  private planes = new Float64Array(0);
  private count = 0;
  private floor = 0;
  /** World units a shadow travels per unit it falls, 0 when the sun does not shine down. */
  private travel = 0;

  /**
   * Takes the cascades of `generator` as last split, for `camera` as it stands. `floor`: a world height no receiver lies
   * below. `projection`: the camera's (`projectionOf`), taken outside any shadow pass. False where the test does not
   * hold; every caster then reaches every cascade.
   */
  fit(generator: AtlasCascadedShadowGenerator, camera: Camera | null, floor: number, projection: SunViewProjection | undefined): boolean {
    this.count = 0;
    const { ends, lengths } = generator.cascadeSplits;
    const cascades = generator.numCascades;
    if (!camera || !projection || camera.mode !== Camera.PERSPECTIVE_CAMERA || generator.useContactHardeningShadow || ends.length < cascades) return false;
    const { tanX, tanY } = projection, m = camera.getViewMatrix().m;
    if (projection.offCentre || !(tanX > 0) || !(tanY > 0)) return false;
    const light = generator.getLight();
    const direction = light.computeTransformedInformation() ? light.transformedDirection : light.direction;
    const length = Math.hypot(direction.x, direction.y, direction.z);
    if (!(length > 0)) return false;
    const lx = direction.x / length, ly = direction.y / length, lz = direction.z / length;
    this.travel = ly < -1e-3 ? -1 / ly : 0;
    this.floor = floor - MARGIN;
    if (this.planes.length < cascades * PLANES * PLANE) this.planes = new Float64Array(cascades * PLANES * PLANE);
    const eye = camera.globalPosition;
    const plane = (at: number, x: number, y: number, z: number, d: number, margin: number) => {
      const size = Math.hypot(x, y, z), planes = this.planes;
      planes[at] = x / size; planes[at + 1] = y / size; planes[at + 2] = z / size;
      planes[at + 3] = d / size + margin;
      planes[at + 4] = (x * lx + y * ly + z * lz) / size;
    };
    // The view's right, up and forward axes in the world.
    const fx = m[2]!, fy = m[6]!, fz = m[10]!;
    for (let cascade = 0; cascade < cascades; cascade++) {
      const min = generator.getCascadeMinExtents(cascade), max = generator.getCascadeMaxExtents(cascade);
      if (!min || !max) return false;
      const texel = Math.max(max.x - min.x, max.y - min.y) / generator.tiles[cascade]!.size;
      const margin = MARGIN + (SHADOW_FILTER_REACH_TEXELS + 1) * texel;
      let at = cascade * PLANES * PLANE;
      for (let side = 0; side < 4; side++, at += PLANE) {
        const axis = side >> 1, sign = side & 1 ? -1 : 1, tan = axis ? tanY : tanX;
        const x = fx * tan + sign * m[axis]!, y = fy * tan + sign * m[4 + axis]!, z = fz * tan + sign * m[8 + axis]!;
        plane(at, x, y, z, -(x * eye.x + y * eye.y + z * eye.z), margin);
      }
      const depth = fx * eye.x + fy * eye.y + fz * eye.z;
      const start = cascade ? ends[cascade - 1]! - BLEND_SHARE * generator.cascadeBlendPercentage * lengths[cascade - 1]! : 0;
      plane(at, fx, fy, fz, -depth - start, margin);
      plane(at + PLANE, -fx, -fy, -fz, depth + ends[cascade]!, margin);
    }
    for (let at = 0; at < cascades * PLANES * PLANE; at++) if (!Number.isFinite(this.planes[at]!)) return false;
    this.count = cascades;
    return true;
  }

  /** Whether a caster in the world box may shadow something `cascade` is read at. */
  reaches(cascade: number, minX: number, minY: number, minZ: number, maxX: number, maxY: number, maxZ: number): boolean {
    if (cascade >= this.count) return true;
    // How far the shadow of its highest point travels before nothing lies below it; without end where the sun does not shine down.
    const far = this.travel ? Math.max(0, maxY - this.floor) * this.travel : Infinity;
    const planes = this.planes;
    for (let at = cascade * PLANES * PLANE, end = at + PLANES * PLANE; at < end; at += PLANE) {
      const nx = planes[at]!, ny = planes[at + 1]!, nz = planes[at + 2]!, along = planes[at + 4]!;
      const nearest = nx * (nx >= 0 ? maxX : minX) + ny * (ny >= 0 ? maxY : minY) + nz * (nz >= 0 ? maxZ : minZ) + planes[at + 3]!;
      // Written so that a value that is not finite reaches.
      if (nearest + (along > 0 ? along * far : 0) < 0) return false;
    }
    return true;
  }

  /** `reached` (a bit per cascade) without the cascades the box's shadow cannot show in. */
  mask(reached: number, minX: number, minY: number, minZ: number, maxX: number, maxY: number, maxZ: number): number {
    for (let cascade = 0; cascade < this.count; cascade++)
      if (reached & (1 << cascade) && !this.reaches(cascade, minX, minY, minZ, maxX, maxY, maxZ)) reached &= ~(1 << cascade);
    return reached;
  }
}

/** Room left under the lowest receiver (1 m), and how much more it may have before the floor follows it up (4 m). */
const FLOOR_ROOM = UNITS_PER_METRE, FLOOR_SLACK = 4 * UNITS_PER_METRE;
/**
 * A height no receiver lies below, given the last one: `held` stays while the lowest is above it by no more than its room
 * and slack, so a receiver that bobs, or a foot that dips below the ground, does not redraw every cascade as it goes.
 */
export function receiverFloor(lowest: number, held = -Infinity): number {
  if (!Number.isFinite(lowest)) return -Infinity;
  return lowest >= held && lowest <= held + FLOOR_ROOM + FLOOR_SLACK ? held : lowest - FLOOR_ROOM;
}

/** The slopes of a view's right and top sides, and whether its sides are not these two each way (an off-centre projection). */
export interface SunViewProjection { tanX: number; tanY: number; offCentre: boolean }
/**
 * `camera`'s projection. Babylon works it out anew for the shape of the target bound when it is asked, so a caster list,
 * asked with the square shadow atlas bound, would get a square view: it is read before the map's passes
 * (`noteCascadeView`) and held for them.
 */
export function projectionOf(camera: Camera, into: SunViewProjection = { tanX: 0, tanY: 0, offCentre: false }): SunViewProjection {
  const p = camera.getProjectionMatrix().m;
  into.tanX = 1 / Math.abs(p[0]!);
  into.tanY = 1 / Math.abs(p[5]!);
  into.offCentre = Math.abs(p[8]!) > 1e-3 || Math.abs(p[9]!) > 1e-3;
  return into;
}
const projections = new WeakMap<AtlasCascadedShadowGenerator, SunViewProjection>();

/** What a Scene's sun maps are read by, and how low its receivers lie. */
interface SunReaders {
  /** Who draws the Scene from another camera and reads the scene view's cascades: a Fast capture, a reflection probe. */
  readonly borrowers: Set<object>;
  /** A High or Full Quality capture whose own maps found no room, which reads the scene view's too. */
  fallsBack: boolean;
  /** Meshes that receive shadows and cast none; the casters' own bounds are known. */
  readonly receivers: Set<AbstractMesh>;
  /** `receiverFloor` as of this frame. */
  floor: number;
}
const readers = new WeakMap<Scene, SunReaders>();
function sunReaders(scene: Scene): SunReaders {
  let found = readers.get(scene);
  if (!found) readers.set(scene, (found = { borrowers: new Set(), fallsBack: false, receivers: new Set(), floor: -Infinity }));
  return found;
}

/** Notes whether `owner` draws `scene` from cameras of its own that read the scene view's cascades, which then hold every caster. */
export function borrowSunMaps(scene: Scene, owner: object, borrows: boolean): void {
  const { borrowers } = sunReaders(scene);
  if (borrows) borrowers.add(owner);
  else borrowers.delete(owner);
}

/** Notes whether `mesh` receives shadows without casting any. */
export function noteShadowReceiver(scene: Scene, mesh: AbstractMesh, receives: boolean): void {
  const { receivers } = sunReaders(scene);
  if (receives) receivers.add(mesh);
  else receivers.delete(mesh);
}

/**
 * Takes the frame's lowest receiver, of the casters' box and the receivers that cast none, and whether a capture
 * `fallsBack`. Lit fog (Volumetric Lighting, Fog Volumes) reads the cascades in the air below every mesh too: no floor.
 */
export function readSunReceivers(scene: Scene, castersLowest: number | undefined, fallsBack: boolean): void {
  const found = sunReaders(scene);
  found.fallsBack = fallsBack;
  const { effects, fogVolumesPresent } = sceneRenderingSettings(scene);
  if (effects.volumetricLighting.enabled || fogVolumesPresent) { found.floor = -Infinity; return; }
  let lowest = castersLowest ?? Infinity;
  for (const mesh of found.receivers) {
    const y = mesh.getBoundingInfo().boundingBox.minimumWorld.y;
    if (y < lowest) lowest = y;
  }
  found.floor = receiverFloor(lowest, found.floor);
}

const reach = new CascadeReach();
/** The caster test for `generator` as it is split now, or null where every caster must stay (`CascadeReach`). One object, fitted anew by each call. */
export function cascadeReach(generator: AtlasCascadedShadowGenerator, scene: Scene): CascadeReach | null {
  const found = sunReaders(scene);
  // A view's own map (a capture's, a reflection's) is read by that view alone.
  if (!generator.camera && (found.borrowers.size > 0 || found.fallsBack)) return null;
  return reach.fit(generator, generator.camera ?? scene.activeCamera, found.floor, projections.get(generator)) ? reach : null;
}

/**
 * Holds `camera`'s projection for the test's use in `generator`'s passes, which follow; what the test takes besides the
 * view, the light and the split, for the map's change tracking.
 */
export function noteCascadeView(generator: AtlasCascadedShadowGenerator, scene: Scene, camera: Camera | null | undefined): number {
  if (camera) projections.set(generator, projectionOf(camera, projections.get(generator)));
  else projections.delete(generator);
  const found = sunReaders(scene);
  return !generator.camera && (found.borrowers.size > 0 || found.fallsBack) ? NaN : found.floor;
}
