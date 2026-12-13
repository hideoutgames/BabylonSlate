import { UNITS_PER_METRE } from "./world-units";

/**
 * Engine primitive Mesh dimensions (MeshComponent `meshKind`), in world units, shared by the renderer's geometry and
 * the primitives' simple and complex collision.
 */
export const PRIMITIVE_MESH_DIMENSIONS = {
  /** Box edge, Sphere diameter, Plane side and Cylinder height (1.5 m). */
  size: 1.5 * UNITS_PER_METRE,
  /** Cylinder diameter (1 m). */
  cylinderDiameter: UNITS_PER_METRE,
  /** Ground width and depth (10 m). */
  groundSize: 10 * UNITS_PER_METRE,
  /** Half thickness of a flat primitive's collider (1 cm). */
  flatHalfThickness: 0.01 * UNITS_PER_METRE,
} as const;

/**
 * A scale-sized volume's extent at scale 1 on each axis: a Blocking Volume, a Nav Mesh Blocker and a Timeline proxy
 * Shape are this big (1 m) until scaled.
 */
export const VOLUME_UNIT_SIZE = UNITS_PER_METRE;

/** A Blocking Volume's collision never thins below this half extent (5 cm) on any axis, however it is scaled. */
export const MIN_BLOCKING_VOLUME_HALF_EXTENT = 0.05 * UNITS_PER_METRE;
