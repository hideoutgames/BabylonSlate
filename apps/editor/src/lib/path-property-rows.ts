import { parseSplineProperties, UNITS_PER_METRE, type SerializedComponent } from "@haptic/core";
import type { PropertyRow } from "@haptic/editor-kit";
import { WORLD_LENGTH_ROW, rowId, type ComponentPropertyUpdate } from "./component-property-row-helpers";

type PathPropertyRowsOptions = {
  idPrefix: string;
  points: [number, number, number][];
  curvature: number;
  curvatureDescription: string;
  pointsDescription: string;
  minPoints?: 2 | 3;
  extraPointRows?: (index: number) => PropertyRow[];
  update: (property: string, value: unknown) => void;
};

/** Shared local-space path controls for splines and water rivers. */
export function pathPropertyRows({
  idPrefix,
  points,
  curvature,
  curvatureDescription,
  pointsDescription,
  minPoints = 2,
  extraPointRows,
  update,
}: PathPropertyRowsOptions): PropertyRow[] {
  return [
    {
      kind: "number",
      id: `${idPrefix}-curvature`,
      label: "Curvature",
      value: curvature,
      defaultValue: 1,
      min: 0,
      max: 1,
      description: curvatureDescription,
      onChange: (value) => update("curvature", value),
    },
    {
      kind: "number",
      id: `${idPrefix}-pointCount`,
      label: "Path Point Count",
      value: points.length,
      min: minPoints,
      max: 128,
      description: pointsDescription,
      // Fewer points drop the last ones.
      commitOnEnd: true,
      onChange: (count) => {
        if (!Number.isFinite(count)) return;
        const length = Math.max(minPoints, Math.min(128, Math.round(count)));
        const next = points.slice(0, length);
        while (next.length < length) {
          const last = next[next.length - 1]!;
          // A new point continues 5 m along Z from the last one.
          next.push([last[0], last[1], last[2] + 5 * UNITS_PER_METRE]);
        }
        update("points", next);
      },
    },
    ...points.flatMap((point, index): PropertyRow[] => [
      {
        kind: "vector3",
        id: `${idPrefix}-point-${index}`,
        label: `Path Point ${index + 1}`,
        ...WORLD_LENGTH_ROW,
        value: point,
        onChange: (value) => update(
          "points",
          points.map((current, i) => i === index ? value.slice(0, 3) : current),
        ),
      },
      ...(extraPointRows?.(index) ?? []),
    ]),
  ];
}

export function splinePropertyRows(
  actorId: string,
  component: SerializedComponent,
  update: ComponentPropertyUpdate,
): PropertyRow[] {
  const spline = parseSplineProperties(component.properties);
  return [
    {
      kind: "boolean",
      id: rowId(actorId, component.id, "closed"),
      label: "Closed Loop",
      value: spline.closed,
      disabled: spline.points.length < 3,
      description: "Connects the last point to the first. Requires at least three points.",
      onChange: (value) => update("closed", value),
    },
    ...pathPropertyRows({
      idPrefix: `${actorId}-${component.id}`,
      points: spline.points,
      curvature: spline.curvature,
      minPoints: spline.closed ? 3 : 2,
      curvatureDescription: "0 joins points with straight segments; 1 bends the spline smoothly through every point in 3D.",
      pointsDescription: "Points use local X, Y and Z coordinates. In the viewport, drag points, drag a midpoint to add a point, and double-click a point to remove it.",
      update,
    }),
  ];
}
