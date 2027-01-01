import { describe, expect, it } from "vitest";
import { DEFAULT_NAV_MESH_SETTINGS, NAV_UNITS_PER_METRE as M, type NavMeshSettings } from "./types";
import {
  defaultNavMeshBlockerComponentProperties,
  defaultNavMeshComponentProperties,
  parseNavAgentParams,
  parseNavMeshActorSettings,
  parseNavMeshBlockerProperties,
  navMeshGenerateSettings,
} from "./settings";
import { navMeshRecastConfig } from "./recast-config";

describe("nav mesh settings", () => {
  it("fills Recast defaults and host toggles", () => {
    expect(defaultNavMeshComponentProperties()).toMatchObject({
      ...DEFAULT_NAV_MESH_SETTINGS,
      tiled: false,
      type: "static",
      autoBakeOnSave: false,
      bakeBoundsEnabled: false,
      bakeBoundsMin: { x: -50 * M, y: -10 * M, z: -50 * M },
      bakeBoundsMax: { x: 50 * M, y: 10 * M, z: 50 * M },
    });
    // A 20 cm voxel grid and a 2 m tall, 50 cm wide character that steps up 40 cm, all in centimetres.
    expect(DEFAULT_NAV_MESH_SETTINGS).toMatchObject({
      cellSize: 20,
      cellHeight: 20,
      walkableHeight: 200,
      walkableClimb: 40,
      walkableRadius: 50,
    });
  });

  it("parses authored Recast numbers and host toggles", () => {
    const parsed = parseNavMeshActorSettings({
      cellSize: 0.4,
      tiled: true,
      type: "dynamicObstacles",
    });
    expect(parsed.cellSize).toBe(0.4);
    expect(parsed.walkableRadius).toBe(DEFAULT_NAV_MESH_SETTINGS.walkableRadius);
    expect(parsed.tiled).toBe(true);
    expect(parsed.type).toBe("dynamicObstacles");
    expect(parsed.autoBakeOnSave).toBe(false);
  });

  it("converts the walkable limits to cells: height and radius round up, climb rounds down", () => {
    expect(navMeshRecastConfig(DEFAULT_NAV_MESH_SETTINGS)).toMatchObject({
      cs: 20,
      ch: 20,
      walkableHeight: 10,
      walkableClimb: 2,
      walkableRadius: 3,
      maxEdgeLen: 12,
      minRegionArea: 8,
    });
    const odd = { ...DEFAULT_NAV_MESH_SETTINGS, walkableHeight: 201, walkableClimb: 59, walkableRadius: 41 };
    expect(navMeshRecastConfig(odd)).toMatchObject({ walkableHeight: 11, walkableClimb: 2, walkableRadius: 3 });
    // Halving the cells doubles the counts for the same centimetres.
    const fine = { ...DEFAULT_NAV_MESH_SETTINGS, cellSize: 10, cellHeight: 10 };
    expect(navMeshRecastConfig(fine)).toMatchObject({ walkableHeight: 20, walkableClimb: 4, walkableRadius: 5 });
    // 0.3 m cells are 30.000000000000004 cm: a 30 cm climb is still one cell.
    const metric = { ...DEFAULT_NAV_MESH_SETTINGS, cellSize: 0.3 * M, cellHeight: 0.3 * M, walkableClimb: 30, walkableRadius: 30 };
    expect(navMeshRecastConfig(metric)).toMatchObject({ walkableClimb: 1, walkableRadius: 1 });
  });

  it("raises Walkable Height to Recast's three cells and lets climb and radius reach zero", () => {
    const low = { ...DEFAULT_NAV_MESH_SETTINGS, walkableHeight: 30, walkableClimb: 19, walkableRadius: 0 };
    expect(navMeshRecastConfig(low)).toMatchObject({ walkableHeight: 3, walkableClimb: 0, walkableRadius: 0 });
  });

  it("keeps the walkable slope inclusive, and Recast's detail distance off or at least a cell", () => {
    const config = (settings: Partial<NavMeshSettings>) => navMeshRecastConfig({ ...DEFAULT_NAV_MESH_SETTINGS, ...settings });
    // Recast compares strictly, so its angle is a little more than the authored one, never past a wall's 90.
    expect(config({ walkableSlopeAngle: 0 }).walkableSlopeAngle).toBeGreaterThan(0);
    expect(config({ walkableSlopeAngle: 45 }).walkableSlopeAngle).toBeCloseTo(45, 0);
    expect(config({ walkableSlopeAngle: 90 }).walkableSlopeAngle).toBe(90);
    expect(config({ detailSampleDist: 0.5 }).detailSampleDist).toBe(1);
    expect(config({ detailSampleDist: 6 }).detailSampleDist).toBe(6);
    // Off is a distance longer than Recast's widest grid, 65535 cells.
    expect(config({ detailSampleDist: 0 }).detailSampleDist).toBeGreaterThan(65535);
  });

  it("bakes on the 2D plane with the defaults of the settings it has no use for, and keeps the rest", () => {
    const authored: NavMeshSettings = {
      ...DEFAULT_NAV_MESH_SETTINGS,
      cellSize: 10, walkableRadius: 30, maxEdgeLen: 7,
      cellHeight: 5, walkableSlopeAngle: 0, walkableHeight: 40, walkableClimb: 400, detailSampleDist: 0, detailSampleMaxError: 0,
    };
    const defaults = navMeshRecastConfig(DEFAULT_NAV_MESH_SETTINGS);
    expect(navMeshRecastConfig({ ...authored, plane: "xy" })).toEqual({ ...defaults, cs: 10, walkableRadius: 3, maxEdgeLen: 7 });
    expect(navMeshRecastConfig({ ...authored, plane: "xz" })).toMatchObject({ ch: 5, walkableHeight: 8, walkableClimb: 80 });
  });

  it("reads the plane, and Ground when it is missing or unknown", () => {
    expect(parseNavMeshActorSettings({ plane: "xy" }).plane).toBe("xy");
    expect(navMeshGenerateSettings({ plane: "xy" }).plane).toBe("xy");
    for (const plane of [undefined, "2d", 1]) expect(parseNavMeshActorSettings({ plane }).plane).toBe("xz");
  });

  it("reads the Type, and Static when it is missing or unknown, and bakes with it", () => {
    expect(navMeshGenerateSettings({ type: "dynamicObstacles" }).type).toBe("dynamicObstacles");
    for (const type of [undefined, "baked", true]) expect(navMeshGenerateSettings({ type }).type).toBe("static");
  });

  it("parses bake bounds vectors when enabled", () => {
    const parsed = parseNavMeshActorSettings({
      bakeBoundsEnabled: true,
      bakeBoundsMin: { x: -2, y: -1, z: -2 },
      bakeBoundsMax: { x: 2, y: 3, z: 2 },
    });
    expect(parsed.bakeBoundsEnabled).toBe(true);
    expect(parsed.bakeBoundsMin).toEqual({ x: -2, y: -1, z: -2 });
    expect(parsed.bakeBoundsMax).toEqual({ x: 2, y: 3, z: 2 });
  });

  it("parses crowd agent params", () => {
    // A 2 m agent accelerating at 8 m/s², in centimetres.
    expect(parseNavAgentParams({ radius: 100, maxSpeed: 800 })).toEqual({
      radius: 100,
      height: 200,
      maxSpeed: 800,
      maxAcceleration: 800,
    });
  });

  it("defaults and parses NavMeshBlockerComponent properties", () => {
    expect(defaultNavMeshBlockerComponentProperties()).toEqual({
      dynamic: false,
      kind: "box",
      area: "unwalkable",
      cost: 10,
    });
    expect(
      parseNavMeshBlockerProperties({
        dynamic: true,
        kind: "cylinder",
        area: "cost",
        cost: 25,
      }),
    ).toEqual({ dynamic: true, kind: "cylinder", area: "cost", cost: 25 });
    expect(parseNavMeshBlockerProperties({ cost: 1 }).cost).toBe(10);
    expect(parseNavMeshBlockerProperties({ cost: 0.5 }).cost).toBe(10);
  });
});
