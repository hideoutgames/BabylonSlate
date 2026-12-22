import { LANDSCAPE_SIZE_LIMITS, parseLandscapeProperties, resizeLandscape, serializeLandscapeProperties, type LandscapeProperties, type SerializedComponent } from "@haptic/core";
import type { PropertyRow } from "@haptic/editor-kit";
import { WORLD_LENGTH_ROW, assetRow, rowId, type ComponentPropertyContext, type ComponentPropertyUpdate } from "./component-property-row-helpers";

/** A Landscape width or depth kept within `LANDSCAPE_SIZE_LIMITS` (1 m to 4096 m). */
export function landscapeSize(value: number): number {
  return Math.min(LANDSCAPE_SIZE_LIMITS[1], Math.max(LANDSCAPE_SIZE_LIMITS[0], value));
}

function formatUnits(value: number) {
  return String(Number(value.toFixed(2)));
}

/** The Cells row's note, shared with the Landscape panel. */
export function landscapeCellSizeDescription(data: LandscapeProperties): string {
  return `${formatUnits(data.width / data.subdivisions)} × ${formatUnits(data.depth / data.subdivisions)} per cell`;
}

/**
 * The Landscape settings the Landscape panel also edits. Heights and paint
 * weights are per-vertex data that only the sculpt and paint brushes write, so
 * they have no rows.
 */
export function landscapePropertyRows(
  actorId: string,
  component: SerializedComponent,
  update: ComponentPropertyUpdate,
  context: ComponentPropertyContext,
): PropertyRow[] {
  const data = parseLandscapeProperties(component.properties);
  return [
    { kind: "vector3", id: rowId(actorId, component.id, "size"), label: "Size", ...WORLD_LENGTH_ROW, axes: ["W", "D"], value: [data.width, data.depth, 0], onChange: ([width, depth]) => update("width", landscapeSize(width), { depth: landscapeSize(depth) }) },
    {
      kind: "number", id: rowId(actorId, component.id, "subdivisions"), label: "Cells", value: data.subdivisions, min: 4, max: 256, sensitivity: 1, description: landscapeCellSizeDescription(data),
      // Resampling keeps the sculpted shape and paint at the new resolution, and loses what fewer cells cannot hold.
      commitOnEnd: true,
      onChange: (value) => {
        const resized = serializeLandscapeProperties(resizeLandscape(data, value));
        update("subdivisions", resized.subdivisions, { data: resized.data });
      },
    },
    { kind: "boolean", id: rowId(actorId, component.id, "collisionsEnabled"), label: "Landscape Collisions", value: data.collisionsEnabled, onChange: (value) => update("collisionsEnabled", value) },
    assetRow(actorId, component, "materialGuid", "Landscape Material", ["Material", "MaterialInstance"], update, context, "Landscape Material", "Default", "landscape"),
  ];
}

/** Foliage instances are painted with the Foliage brush and its group is chosen in the Foliage panels, so Details shows no raw fields. */
export function foliagePropertyRows(): PropertyRow[] {
  return [];
}
