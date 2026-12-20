import type { SerializedComponent } from "@haptic/core";
import type { PropertyRow } from "@haptic/editor-kit";
import {
  DEFAULT_NAV_AGENT_PARAMS,
  DEFAULT_NAV_MESH_SETTINGS,
  defaultNavMeshComponentProperties,
  NAV_MIN_WALKABLE_HEIGHT_CELLS,
  NAV_UNITS_PER_METRE,
  navMeshRecastConfig,
  parseNavMeshActorSettings,
  type NavMeshActorSettings,
} from "@haptic/navigation";
import { asNumber, rowId, type ComponentPropertyUpdate } from "./component-property-row-helpers";

const formatLength = (value: number) => String(Number(value.toFixed(2)));

/**
 * What a Walkable limit bakes as when the cells change it beyond rounding: a height under Recast's three cell heights,
 * a climb under one cell height, a radius under one cell size.
 */
function walkableStatuses(settings: NavMeshActorSettings) {
  const cells = navMeshRecastConfig(settings);
  // Ratios with a little slack, as the conversion has: 90 is three 0.3 m (30.000000000000004) cell heights.
  const below = (length: number, cells: number, cell: number) => length / cell < cells - 1e-6;
  const height = below(settings.walkableHeight, NAV_MIN_WALKABLE_HEIGHT_CELLS, settings.cellHeight)
    ? `Under ${NAV_MIN_WALKABLE_HEIGHT_CELLS} Cell Heights, so it bakes as ${formatLength(cells.walkableHeight * settings.cellHeight)}.`
    : undefined;
  const climb = settings.walkableClimb > 0 && cells.walkableClimb === 0
    ? "Under one Cell Height, so it bakes as 0."
    : undefined;
  const radius = settings.walkableRadius > 0 && below(settings.walkableRadius, 1, settings.cellSize)
    ? `Under one Cell Size, so it bakes as ${formatLength(cells.walkableRadius * settings.cellSize)}.`
    : undefined;
  return { height, climb, radius };
}

export function navMeshPropertyRows(
  actorId: string,
  component: SerializedComponent,
  update: ComponentPropertyUpdate,
): PropertyRow[] {
  const settings = parseNavMeshActorSettings(component.properties);
  const walkable = walkableStatuses(settings);
  const defaults = DEFAULT_NAV_MESH_SETTINGS;
  return [
    {
      kind: "number",
      id: rowId(actorId, component.id, "cellSize"),
      label: "Cell Size",
      value: asNumber(component.properties.cellSize, defaults.cellSize),
      min: 0.05 * NAV_UNITS_PER_METRE,
      onChange: (next) => update("cellSize", next),
    },
    {
      kind: "number",
      id: rowId(actorId, component.id, "cellHeight"),
      label: "Cell Height",
      value: asNumber(component.properties.cellHeight, defaults.cellHeight),
      min: 0.05 * NAV_UNITS_PER_METRE,
      onChange: (next) => update("cellHeight", next),
    },
    {
      kind: "number",
      id: rowId(actorId, component.id, "walkableSlopeAngle"),
      label: "Walkable Slope Angle",
      unit: "deg",
      value: asNumber(component.properties.walkableSlopeAngle, defaults.walkableSlopeAngle),
      min: 0,
      max: 90,
      onChange: (next) => update("walkableSlopeAngle", next),
    },
    {
      kind: "number",
      id: rowId(actorId, component.id, "walkableHeight"),
      label: "Walkable Height",
      value: asNumber(component.properties.walkableHeight, defaults.walkableHeight),
      min: 0,
      ...(walkable.height ? { status: walkable.height } : {}),
      onChange: (next) => update("walkableHeight", next),
    },
    {
      kind: "number",
      id: rowId(actorId, component.id, "walkableClimb"),
      label: "Walkable Climb",
      value: asNumber(component.properties.walkableClimb, defaults.walkableClimb),
      min: 0,
      ...(walkable.climb ? { status: walkable.climb } : {}),
      onChange: (next) => update("walkableClimb", next),
    },
    {
      kind: "number",
      id: rowId(actorId, component.id, "walkableRadius"),
      label: "Walkable Radius",
      value: asNumber(component.properties.walkableRadius, defaults.walkableRadius),
      min: 0,
      ...(walkable.radius ? { status: walkable.radius } : {}),
      onChange: (next) => update("walkableRadius", next),
    },
    {
      kind: "number",
      id: rowId(actorId, component.id, "maxEdgeLen"),
      label: "Max Edge Length",
      value: asNumber(component.properties.maxEdgeLen, defaults.maxEdgeLen),
      min: 0,
      onChange: (next) => update("maxEdgeLen", next),
    },
    {
      kind: "number",
      id: rowId(actorId, component.id, "maxSimplificationError"),
      label: "Max Simplification Error",
      value: asNumber(component.properties.maxSimplificationError, defaults.maxSimplificationError),
      min: 0,
      onChange: (next) => update("maxSimplificationError", next),
    },
    {
      kind: "number",
      id: rowId(actorId, component.id, "minRegionArea"),
      label: "Min Region Area",
      value: asNumber(component.properties.minRegionArea, defaults.minRegionArea),
      min: 0,
      onChange: (next) => update("minRegionArea", next),
    },
    {
      kind: "number",
      id: rowId(actorId, component.id, "mergeRegionArea"),
      label: "Merge Region Area",
      value: asNumber(component.properties.mergeRegionArea, defaults.mergeRegionArea),
      min: 0,
      onChange: (next) => update("mergeRegionArea", next),
    },
    {
      kind: "number",
      id: rowId(actorId, component.id, "maxVertsPerPoly"),
      label: "Max Verts per Polygon",
      value: asNumber(component.properties.maxVertsPerPoly, defaults.maxVertsPerPoly),
      min: 3,
      onChange: (next) => update("maxVertsPerPoly", next),
    },
    {
      kind: "number",
      id: rowId(actorId, component.id, "detailSampleDist"),
      label: "Detail Sample Distance",
      value: asNumber(component.properties.detailSampleDist, defaults.detailSampleDist),
      min: 0,
      onChange: (next) => update("detailSampleDist", next),
    },
    {
      kind: "number",
      id: rowId(actorId, component.id, "detailSampleMaxError"),
      label: "Detail Sample Max Error",
      value: asNumber(component.properties.detailSampleMaxError, defaults.detailSampleMaxError),
      min: 0,
      onChange: (next) => update("detailSampleMaxError", next),
    },
    {
      kind: "enum",
      id: rowId(actorId, component.id, "tiled"),
      label: "Generate",
      value: settings.tiled ? "tiled" : "solo",
      defaultValue: defaultNavMeshComponentProperties().tiled ? "tiled" : "solo",
      options: [
        { value: "solo", label: "Solo" },
        { value: "tiled", label: "Tiled" },
      ],
      onChange: (next) => update("tiled", next === "tiled"),
    },
    {
      kind: "boolean",
      id: rowId(actorId, component.id, "supportDynamicObstacles"),
      label: "Support Dynamic Obstacles",
      value: settings.supportDynamicObstacles,
      onChange: (next) => update("supportDynamicObstacles", next),
    },
    {
      kind: "boolean",
      id: rowId(actorId, component.id, "autoBakeOnSave"),
      label: "Auto Bake on Save",
      value: settings.autoBakeOnSave,
      onChange: (next) => update("autoBakeOnSave", next),
    },
    {
      kind: "boolean",
      id: rowId(actorId, component.id, "bakeBoundsEnabled"),
      label: "Bake Bounds",
      value: settings.bakeBoundsEnabled,
      onChange: (next) => update("bakeBoundsEnabled", next),
    },
    {
      kind: "vector3",
      id: rowId(actorId, component.id, "bakeBoundsMin"),
      label: "Bake Bounds Min",
      value: [
        settings.bakeBoundsMin.x,
        settings.bakeBoundsMin.y,
        settings.bakeBoundsMin.z,
      ],
      onChange: (value) =>
        update("bakeBoundsMin", { x: value[0], y: value[1], z: value[2] }),
    },
    {
      kind: "vector3",
      id: rowId(actorId, component.id, "bakeBoundsMax"),
      label: "Bake Bounds Max",
      value: [
        settings.bakeBoundsMax.x,
        settings.bakeBoundsMax.y,
        settings.bakeBoundsMax.z,
      ],
      onChange: (value) =>
        update("bakeBoundsMax", { x: value[0], y: value[1], z: value[2] }),
    },
  ];
}

export function navAgentPropertyRows(
  actorId: string,
  component: SerializedComponent,
  update: ComponentPropertyUpdate,
): PropertyRow[] {
  const defaults = DEFAULT_NAV_AGENT_PARAMS;
  return [
    {
      kind: "number",
      id: rowId(actorId, component.id, "radius"),
      label: "Radius",
      value: asNumber(component.properties.radius, defaults.radius),
      min: 0.05 * NAV_UNITS_PER_METRE,
      onChange: (next) => update("radius", next),
    },
    {
      kind: "number",
      id: rowId(actorId, component.id, "height"),
      label: "Height",
      value: asNumber(component.properties.height, defaults.height),
      min: 0.1 * NAV_UNITS_PER_METRE,
      onChange: (next) => update("height", next),
    },
    {
      kind: "number",
      id: rowId(actorId, component.id, "maxSpeed"),
      label: "Max Speed",
      value: asNumber(component.properties.maxSpeed, defaults.maxSpeed),
      min: 0,
      onChange: (next) => update("maxSpeed", next),
    },
    {
      kind: "number",
      id: rowId(actorId, component.id, "maxAcceleration"),
      label: "Max Acceleration",
      value: asNumber(component.properties.maxAcceleration, defaults.maxAcceleration),
      min: 0,
      onChange: (next) => update("maxAcceleration", next),
    },
  ];
}

export function navMeshBlockerPropertyRows(
  actorId: string,
  component: SerializedComponent,
  update: ComponentPropertyUpdate,
): PropertyRow[] {
  return [
    {
      kind: "boolean",
      id: rowId(actorId, component.id, "dynamic"),
      label: "Dynamic",
      value: component.properties.dynamic === true,
      onChange: (next) => update("dynamic", next),
    },
    {
      kind: "enum",
      id: rowId(actorId, component.id, "kind"),
      label: "Kind",
      value:
        component.properties.kind === "cylinder" ? "cylinder" : "box",
      options: [
        { value: "box", label: "Box" },
        { value: "cylinder", label: "Cylinder" },
      ],
      onChange: (next) => update("kind", next),
    },
    {
      kind: "enum",
      id: rowId(actorId, component.id, "area"),
      label: "Area",
      value: component.properties.area === "cost" ? "cost" : "unwalkable",
      options: [
        { value: "unwalkable", label: "Unwalkable" },
        { value: "cost", label: "Cost" },
      ],
      onChange: (next) => update("area", next),
    },
    ...(component.properties.area === "cost"
      ? [
          {
            kind: "number" as const,
            id: rowId(actorId, component.id, "cost"),
            label: "Cost",
            value: asNumber(component.properties.cost, 10),
            min: 1.01,
            onChange: (next: number) => update("cost", next),
          },
        ]
      : []),
  ];
}
