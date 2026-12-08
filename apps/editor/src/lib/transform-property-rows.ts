import type { PropertyRow } from "@haptic/editor-kit";
import {
  depthFromZOrder,
  eulerDegreesToQuaternion,
  identitySerializedTransform,
  quaternionToEulerDegrees,
  type SerializedTransform,
  type ViewportMode,
  zOrderFromDepth,
} from "@haptic/core";
import type { ScaleLink } from "./linked-scale";

/**
 * `layer3d` is Scene Layer 3D geometry: placed like 2D (Position XY plus
 * Z-Order) but rotated and scaled on all three axes.
 */
export type TransformRowsMode = ViewportMode | "layer3d";

/**
 * Position's unit: design pixels in Scene Layer content, centimetres (world units) in 3D, none in 2D world content
 * (its pixels follow the project's Pixels Per Unit).
 */
export function positionUnit(mode: TransformRowsMode, pixelUnits: boolean): { unit?: string } {
  return pixelUnits ? { unit: "px" } : mode === "3d" ? { unit: "cm" } : {};
}

/** Position / rotation / scale rows; 2D splits Position Z out as Z-Order. */
export function spatialTransformPropertyRows(
  idPrefix: string,
  mode: TransformRowsMode,
  transform: SerializedTransform,
  onUpdateTransform: (next: SerializedTransform) => void,
  options: {
    /** Reset values; identity otherwise. */
    defaults?: SerializedTransform;
    /** The owner's Scale link; without one Scale has no link toggle. */
    scaleLink?: ScaleLink;
    /** Scene Layer content: Position is in design pixels (layer units) and shows a px unit; 3D shows cm. */
    pixelUnits?: boolean;
  } = {},
): PropertyRow[] {
  const planar = mode !== "3d";
  const twoD = mode === "2d";
  const reset = options.defaults ?? identitySerializedTransform();
  const defaultEuler = quaternionToEulerDegrees(reset.rotation);
  const rows: PropertyRow[] = [
    {
      kind: "vector3",
      id: `${idPrefix}-position`,
      label: "Position",
      ...positionUnit(mode, options.pixelUnits === true),
      value: transform.position,
      defaultValue: [...reset.position] as [number, number, number],
      axes: planar ? ["X", "Y"] : ["X", "Y", "Z"],
      onChange: (position) =>
        onUpdateTransform({
          ...transform,
          position: [position[0], position[1], position[2]],
        }),
    },
  ];
  if (planar) {
    rows.push({
      kind: "number",
      id: `${idPrefix}-z-order`,
      label: "Z-Order",
      value: zOrderFromDepth(transform.position[2]),
      defaultValue: zOrderFromDepth(reset.position[2]),
      onChange: (order) =>
        onUpdateTransform({
          ...transform,
          position: [transform.position[0], transform.position[1], depthFromZOrder(order)],
        }),
    });
  }
  rows.push(
    {
      kind: "vector3",
      id: `${idPrefix}-rotation`,
      label: "Rotation",
      unit: "deg",
      value: twoD
        ? [quaternionToEulerDegrees(transform.rotation)[2], 0, 0]
        : quaternionToEulerDegrees(transform.rotation),
      defaultValue: twoD ? [defaultEuler[2], 0, 0] : defaultEuler,
      axes: twoD ? ["Z"] : ["X", "Y", "Z"],
      onChange: (next) =>
        onUpdateTransform({
          ...transform,
          rotation: eulerDegreesToQuaternion(
            twoD ? [0, 0, next[0]] : [next[0], next[1], next[2]],
          ),
        }),
    },
    {
      kind: "vector3",
      id: `${idPrefix}-scale`,
      label: "Scale",
      value: transform.scale,
      defaultValue: [...reset.scale] as [number, number, number],
      axes: twoD ? ["X", "Y"] : ["X", "Y", "Z"],
      ...options.scaleLink,
      onChange: (scale) =>
        onUpdateTransform({
          ...transform,
          scale: [scale[0], scale[1], scale[2]],
        }),
    },
  );
  return rows;
}
