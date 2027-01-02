import { NAV_AGENT_RANGES, NAV_MESH_BLOCKER_RANGES, type SerializedComponent } from "@haptic/core";
import type { PropertyRow } from "@haptic/editor-kit";
import {
  DEFAULT_NAV_AGENT_PARAMS,
  DEFAULT_NAV_MESH_SETTINGS,
  defaultNavMeshComponentProperties,
  NAV_MIN_DETAIL_SAMPLE_CELLS,
  NAV_MIN_WALKABLE_HEIGHT_CELLS,
  NAV_UNITS_PER_METRE,
  NAV_XY_UNUSED_SETTINGS,
  navMeshRecastConfig,
  parseNavMeshActorSettings,
  type NavMeshActorSettings,
  type NavMeshPlane,
} from "@haptic/navigation";
import {
  rowOptions,
  asNumber, FINE_LENGTH_ROW, rowId, WORLD_LENGTH_ROW, type ComponentPropertyContext, type ComponentPropertyUpdate,
} from "./component-property-row-helpers";

const formatLength = (value: number) => String(Number(value.toFixed(2)));

/**
 * Why characters may not follow a NavMesh: its plane is not the one the Scene's Physics World simulates on. Allowed, so
 * it is only said.
 */
function planeStatus(plane: NavMeshPlane, physicsWorld: "2d" | "3d"): string | undefined {
  if ((plane === "xy") === (physicsWorld === "2d")) return undefined;
  return `This Scene's Physics World is ${physicsWorld === "2d" ? "2D (Rapier)" : "3D (Havok)"}, so characters may not follow this NavMesh.`;
}

/**
 * What a limit bakes as when the cells change it beyond rounding: a height under Recast's three cell heights, a climb
 * under one cell height, a radius under one cell size, a detail sample distance under one cell.
 */
function cellStatuses(settings: NavMeshActorSettings) {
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
  const detail = settings.detailSampleDist > 0 && settings.detailSampleDist < NAV_MIN_DETAIL_SAMPLE_CELLS
    ? `Under one cell, so it bakes as ${NAV_MIN_DETAIL_SAMPLE_CELLS}.`
    : undefined;
  return { height, climb, radius, detail };
}

export function navMeshPropertyRows(
  actorId: string,
  component: SerializedComponent,
  update: ComponentPropertyUpdate,
  context: ComponentPropertyContext,
): PropertyRow[] {
  const settings = parseNavMeshActorSettings(component.properties);
  const dynamic = settings.type === "dynamic";
  const cells = cellStatuses(settings);
  const defaults = DEFAULT_NAV_MESH_SETTINGS;
  const mismatch = planeStatus(settings.plane, context.physicsWorld);
  const rows: PropertyRow[] = [
    {
      kind: "enum",
      id: rowId(actorId, component.id, "type"),
      label: "Type",
      value: settings.type,
      options: [
        { value: "static", label: "Static" },
        { value: "dynamicObstacles", label: "Dynamic Obstacles" },
        { value: "dynamic", label: "Dynamic" },
      ],
      description: dynamic ? "Built while the game runs, and follows changes to the level."
        : "Takes effect at the next bake, except for Dynamic, which is built while the game runs.",
      ...(!dynamic && context.sceneStreams ? { status: "Agents do not walk in streamed Scenes. Dynamic covers them." } : {}),
      onChange: (next) => update("type", next),
    },
    {
      kind: "enum",
      id: rowId(actorId, component.id, "plane"),
      label: "Plane",
      value: settings.plane,
      options: [
        { value: "xz", label: "Ground (X/Z)" },
        { value: "xy", label: "2D (X/Y)" },
      ],
      description: "The plane characters walk on. Viewport and Physics World do not change it.",
      ...(mismatch ? { status: mismatch } : {}),
      onChange: (next) => update("plane", next),
    },
    {
      kind: "number",
      id: rowId(actorId, component.id, "cellSize"),
      label: "Cell Size",
      ...FINE_LENGTH_ROW,
      value: asNumber(component.properties.cellSize, defaults.cellSize),
      min: 0.05 * NAV_UNITS_PER_METRE,
      onChange: (next) => update("cellSize", next),
    },
    {
      kind: "number",
      id: rowId(actorId, component.id, "cellHeight"),
      label: "Cell Height",
      ...FINE_LENGTH_ROW,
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
      ...WORLD_LENGTH_ROW,
      value: asNumber(component.properties.walkableHeight, defaults.walkableHeight),
      min: 0,
      ...(cells.height ? { status: cells.height } : {}),
      onChange: (next) => update("walkableHeight", next),
    },
    {
      kind: "number",
      id: rowId(actorId, component.id, "walkableClimb"),
      label: "Walkable Climb",
      ...WORLD_LENGTH_ROW,
      value: asNumber(component.properties.walkableClimb, defaults.walkableClimb),
      min: 0,
      ...(cells.climb ? { status: cells.climb } : {}),
      onChange: (next) => update("walkableClimb", next),
    },
    {
      kind: "number",
      id: rowId(actorId, component.id, "walkableRadius"),
      label: "Walkable Radius",
      ...WORLD_LENGTH_ROW,
      value: asNumber(component.properties.walkableRadius, defaults.walkableRadius),
      min: 0,
      ...(cells.radius ? { status: cells.radius } : {}),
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
      ...(cells.detail ? { status: cells.detail } : {}),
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
    // The other types are always made in tiles.
    ...(settings.type === "static" ? [{
      kind: "enum" as const,
      id: rowId(actorId, component.id, "tiled"),
      label: "Generate",
      value: settings.tiled ? "tiled" : "solo",
      defaultValue: defaultNavMeshComponentProperties().tiled ? "tiled" : "solo",
      options: [
        { value: "solo", label: "Solo" },
        { value: "tiled", label: "Tiled" },
      ],
      onChange: (next: string) => update("tiled", next === "tiled"),
    }] : []),
    ...(dynamic ? [] : [{
      kind: "boolean" as const,
      id: rowId(actorId, component.id, "autoBakeOnSave"),
      label: "Auto Bake on Save",
      value: settings.autoBakeOnSave,
      onChange: (next: boolean) => update("autoBakeOnSave", next),
    }]),
    {
      kind: "boolean",
      id: rowId(actorId, component.id, "bakeBoundsEnabled"),
      label: dynamic ? "Bounds" : "Bake Bounds",
      value: settings.bakeBoundsEnabled,
      onChange: (next) => update("bakeBoundsEnabled", next),
    },
    bakeBoundsRow(actorId, component, settings, "bakeBoundsMin", dynamic ? "Bounds Min" : "Bake Bounds Min", update),
    bakeBoundsRow(actorId, component, settings, "bakeBoundsMax", dynamic ? "Bounds Max" : "Bake Bounds Max", update),
  ];
  // A flat floor has no use for these; the bake then takes their defaults, and the stored values wait for Ground.
  const hidden = new Set(settings.plane === "xy" ? NAV_XY_UNUSED_SETTINGS.map((key) => rowId(actorId, component.id, key)) : []);
  return rows.filter((row) => !hidden.has(row.id));
}

/** One corner of the Bake Bounds: X and Y only on the 2D plane, where the stored Z stays as it was. */
function bakeBoundsRow(
  actorId: string,
  component: SerializedComponent,
  settings: NavMeshActorSettings,
  key: "bakeBoundsMin" | "bakeBoundsMax",
  label: string,
  update: ComponentPropertyUpdate,
): PropertyRow {
  const { x, y, z } = settings[key];
  const id = rowId(actorId, component.id, key);
  if (settings.plane === "xy") {
    const corner = defaultNavMeshComponentProperties()[key];
    return {
      kind: "vector3",
      id,
      label,
      ...WORLD_LENGTH_ROW,
      axes: ["X", "Y"],
      value: [x, y, 0],
      defaultValue: [corner.x, corner.y, 0],
      onChange: (value) => update(key, { x: value[0], y: value[1], z }),
    };
  }
  return {
    kind: "vector3",
    id,
    label,
    ...WORLD_LENGTH_ROW,
    value: [x, y, z],
    onChange: (value) => update(key, { x: value[0], y: value[1], z: value[2] }),
  };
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
      ...WORLD_LENGTH_ROW,
      value: asNumber(component.properties.radius, defaults.radius),
      min: NAV_AGENT_RANGES.radius.min,
      onChange: (next) => update("radius", next),
    },
    {
      kind: "number",
      id: rowId(actorId, component.id, "height"),
      label: "Height",
      ...WORLD_LENGTH_ROW,
      value: asNumber(component.properties.height, defaults.height),
      min: NAV_AGENT_RANGES.height.min,
      onChange: (next) => update("height", next),
    },
    {
      kind: "number",
      id: rowId(actorId, component.id, "maxSpeed"),
      label: "Max Speed",
      ...WORLD_LENGTH_ROW,
      value: asNumber(component.properties.maxSpeed, defaults.maxSpeed),
      min: NAV_AGENT_RANGES.maxSpeed.min,
      onChange: (next) => update("maxSpeed", next),
    },
    {
      kind: "number",
      id: rowId(actorId, component.id, "maxAcceleration"),
      label: "Max Acceleration",
      ...WORLD_LENGTH_ROW,
      value: asNumber(component.properties.maxAcceleration, defaults.maxAcceleration),
      min: NAV_AGENT_RANGES.maxAcceleration.min,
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
      options: rowOptions(component.classId, "kind"),
      onChange: (next) => update("kind", next),
    },
    {
      kind: "enum",
      id: rowId(actorId, component.id, "area"),
      label: "Area",
      value: component.properties.area === "cost" ? "cost" : "unwalkable",
      options: rowOptions(component.classId, "area"),
      onChange: (next) => update("area", next),
    },
    ...(component.properties.area === "cost"
      ? [
          {
            kind: "number" as const,
            id: rowId(actorId, component.id, "cost"),
            label: "Cost",
            value: asNumber(component.properties.cost, 10),
            min: NAV_MESH_BLOCKER_RANGES.cost.min,
            onChange: (next: number) => update("cost", next),
          },
        ]
      : []),
  ];
}
