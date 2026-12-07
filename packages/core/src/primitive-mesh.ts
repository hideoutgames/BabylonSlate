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
