import type { PropertyRow } from "@haptic/editor-kit";
import {
  depthFromZOrder,
  identitySerializedTransform,
  quaternionToEulerDegrees,
  type SerializedTransform,
  type ViewportMode,
  zOrderFromDepth,
} from "@haptic/core";
import { LAYOUT_PIXEL_ROW, WORLD_LENGTH_ROW } from "./component-property-row-helpers";
import type { ScaleLink } from "./linked-scale";
import { followingRows } from "./override-row";
import { rotationField } from "./rotation-angles";

/**
 * `layer3d` is Scene Layer 3D geometry: placed like 2D (Position XY plus
 * Z-Order) but rotated and scaled on all three axes.
 */
export type TransformRowsMode = ViewportMode | "layer3d";

/** Position's unit and drag step: design pixels in Scene Layer content; world positions drag by centimetres and show no unit. */
export function positionUnit(pixelUnits: boolean): { unit?: string; sensitivity: number } {
  return pixelUnits ? LAYOUT_PIXEL_ROW : WORLD_LENGTH_ROW;
}

/** Position / rotation / scale rows; 2D splits Position Z out as Z-Order. */
export function spatialTransformPropertyRows(
  idPrefix: string,
  mode: TransformRowsMode,
  transform: SerializedTransform,
  onUpdateTransform: (next: SerializedTransform) => void,
  options: {
    /** The transform of the Class's component this one follows (`PropertyRow.inherits`); without it Reset gives identity. */
    defaults?: SerializedTransform;
    /** The owner's Scale link; without one Scale has no link toggle. */
    scaleLink?: ScaleLink;
    /** Scene Layer content: Position is in design pixels (layer units) and shows a px unit; world positions show no unit. */
    pixelUnits?: boolean;
    /** What the Rotation row edits (`rotationField`): needed where `idPrefix` does not name one object, or it is one of a selection. */
    rotation?: { field: string; item?: string };
  } = {},
): PropertyRow[] {
  const planar = mode !== "3d";
  const twoD = mode === "2d";
  const reset = options.defaults ?? identitySerializedTransform();
  const defaultEuler = quaternionToEulerDegrees(reset.rotation);
  const rotation = rotationField(options.rotation?.field ?? idPrefix);
  const angles = rotation.angles(transform.rotation, options.rotation?.item);
  const rows: PropertyRow[] = [
    {
      kind: "vector3",
      id: `${idPrefix}-position`,
      label: "Position",
      ...positionUnit(options.pixelUnits === true),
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
      value: twoD ? [angles[2], 0, 0] : angles,
      defaultValue: twoD ? [defaultEuler[2], 0, 0] : defaultEuler,
      axes: twoD ? ["Z"] : ["X", "Y", "Z"],
      onChange: (next) =>
        onUpdateTransform({
          ...transform,
          rotation: rotation.rotation(
            twoD ? [0, 0, next[0]] : [next[0], next[1], next[2]],
            options.rotation?.item,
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
  return options.defaults ? followingRows(rows) : rows;
}
