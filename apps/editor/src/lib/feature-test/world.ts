import {
  createDefaultRenderTargetCaptureProperties,
  createDefaultScene,
  createSeededRng,
  DEFAULT_SCENE_SUN_ACTOR_ID,
  landscapeHeightAt,
  lookAtRotation,
  normalizeWaterBody,
  parseLandscapeProperties,
  quantizeVertexWeights,
  RENDER_TARGET_CAPTURE_QUALITY_LABELS,
  serializeLandscapeProperties,
  waterRiverCentreline,
  packFoliageTransforms,
  serializeFoliageProperties,
  type FoliageBatch,
  type FoliageGroup,
  type LandscapeProperties,
  type RenderTargetCaptureQuality,
  type SerializedActor,
  type SerializedComponent,
  type SerializedScene,
  type SerializedTransform,
  type WaterDefinition,
  type WaterRiverSample,
  type UpdateRate,
  UPDATE_RATE_LABELS,
  UNITS_PER_METRE,
} from "@haptic/core";
import { newAssetFileName, type CreatableAssetType } from "../content-browser-helpers";
import {
  actor,
  comp,
  meshComp,
  requireRef,
  SCENE_SAVE_ORDER,
  tf,
  tfm,
  type FeatureTestContext,
  type Vec3,
} from "./context";
import type { FeatureTestHolidayModel } from "./engine-content-files";
import { classGraph, gExec, gNode, gWire, printString } from "./graph";
import { m, metrePoint, stressPoint } from "./layout";
import { monitorMaterial } from "./rendering";
import { TIMELINE_PAVILION, placeTimelineListener, placeTimelinePavilion, placeTimelineSwingDoors } from "./timeline";

/**
 * `FT_World` scene: an island Landscape (painted layers, collision,
 * a river channel and a lake basin) with Foliage, every water body kind, a
 * Water Removal dry dock and river ford, buoyant presents, Splines and Cables. The dense
 * Foliage workload lives only in `FT_Stress` (`foliage` region).
 *
 * Landscape-local coordinates (`land(x, y, z)`) share the landscape actor's
 * origin, so river points, the lake, splines and foliage reuse its height data.
 * The layout and terrain are authored in metres; `at` and `land` return world
 * units (centimetres), and lengths are converted with `m` where they meet
 * a component.
 */

/**
 * Scene name. The world has its own scene: Realistic spectrum water with object
 * reflections on top of the main scene misses the first-frame deadline on
 * software GL.
 */
const FEATURE_TEST_WORLD_SCENE = "FT_World";
const SCENES_FOLDER = "Scenes";
/** High over the south shore, looking across the island to the Ocean. */
const WORLD_CAMERA = { position: metrePoint([-4, 52, -82]), target: metrePoint([4, 0, 6]) };

/** A lower sun from the left, 35 degrees up: its shadows lie across the slopes and show their shape. */
const WORLD_SUN = { position: metrePoint([-3.6, 3, -2.4]), intensity: 4.6 };

/** Folder under `assets/FeatureTest/` for the Water assets. */
const FEATURE_TEST_WORLD_FOLDER = "World";

/** Water assets, one per shading path. */
const FEATURE_TEST_WORLD_WATER = {
  /** Global Water Volume: Realistic spectrum, wind sea over the default long swell. */
  sea: "FT_WorldSea",
  /** Ocean: Realistic spectrum, a short seeded wind sea with no swell. */
  ocean: "FT_WorldOcean",
  /** Lake: the default sea. */
  lake: "FT_WorldLake",
  /** River: the default sea, drawn with `FEATURE_TEST_WORLD_RIVER_MATERIAL`. */
  river: "FT_WorldRiver",
} as const;
/** The River's Custom Material: the Realistic starter water Material. */
const FEATURE_TEST_WORLD_RIVER_MATERIAL = "FT_WorldRiverMaterial";

type WaterKey = keyof typeof FEATURE_TEST_WORLD_WATER;

/**
 * An every-frame Full Quality Scene Color capture of the Lake from the south
 * shore, on a monitor facing the world camera: it refracts the lake bed through
 * its own scene copy, as the world camera does. The Fast comparison is the main
 * scene's Render Targets zone (`rendering.ts`). World is the heaviest scene:
 * keep this one capture at 256². Perf knob.
 */
const LAKE_CAPTURES: ReadonlyArray<{ quality: RenderTargetCaptureQuality; slug: string; asset: string; x: number }> = [
  { quality: "fullQuality", slug: "full-quality", asset: "FullQuality", x: 12 },
];
const LAKE_CAPTURE_SIZE = 256;
/** In Play the Lake capture redraws on every second frame and keeps its image between. */
const LAKE_CAPTURE_UPDATE_RATE: UpdateRate = "every2ndFrame";
/** Landscape-local z of the monitors, on the south shore in front of the world camera. */
const LAKE_MONITOR_Z = -33;
const LAKE_MONITOR_SIZE = 7;

const WATER_LOOKS: Record<WaterKey, Partial<WaterDefinition>> = {
  // Ray-marched reflections over the whole horizon are the costliest pixels on software GL; the Ocean keeps them.
  sea: { objectReflections: false },
  // The Global Sea's waves in another arrangement: both leave them at their defaults, so both follow the Water Style, and
  // the Ocean's rectangle does not stand out of the sea around it.
  ocean: { waveSeed: 7 },
  // Over its sunlit sand, where the lines show best.
  lake: { caustics: 0.8 },
  // The Lake's waves at the River's own Wave Scale: equal spectra share one FFT simulation, a third would cost as much
  // as the Ocean's for centimetre ripples.
  river: {},
};

/** Global Water Volume elevation: the island shore and the Ocean surface. */
const SEA = -6;

/** Landscape: 80 m square at 64 cells (1.25 m) = 4 render chunks and 8192 collision triangles. Perf knob. */
const LAND_SIZE = 80;
const LAND_SUBDIVISIONS = 64;
/** Zone-local landscape center (x, z); its east shore faces the ocean strip. */
const LAND_CENTER = [-16, 0] as const;

// Landscape-local terrain features (metres).
const SEABED = -10;
/** The seabed falls away to here over the landscape's last metres, so the sea's colour deepens before the terrain ends. */
const DROP_OFF = { width: 3.5, depth: 14 };
const LAND_HEIGHT = 2;
const MOUNTAIN = { x: -20, z: 16, height: 9, radius: 9 };
const HILL = { x: -20, z: -22, height: 4.5, radius: 7 };
const LAKE = { x: 6, z: 14, width: 18, length: 13, surface: 0.5, bed: 2.5 };
const PUDDLE = { x: -12, z: -8, height: 2, radius: 4 };
const RIVER_WIDTH = 6;
/** River bed depth below the surface; banks rise 0.6 m above the surface at the footprint edge. */
const RIVER_BED = 1;
/**
 * River course from the mountain into the lake. A pinned `y` sets the surface;
 * otherwise it stays 1 m under the lowest uncarved terrain along both banks.
 */
const RIVER_COURSE: ReadonlyArray<{ x: number; z: number; scale: number; y?: number }> = [
  { x: -15, z: 25, scale: 0.8 },
  { x: -10, z: 22, scale: 0.9 },
  { x: -6, z: 18, scale: 1 },
  { x: -2.5, z: 15.2, scale: 1.2, y: LAKE.surface + 0.05 },
  { x: 2, z: 13.5, scale: 1.5, y: LAKE.surface },
];

// Zone-local sea features.
const OCEAN = { id: "ft-world-ocean", x: 36, z: 0, width: 40, length: 80 };
const LAKE_ID = "ft-world-lake";
const DRY_DOCK = { x: 20, z: -26, width: 7, length: 9 };
const MOORINGS: ReadonlyArray<{ pile: readonly [number, number]; present: readonly [number, number]; yaw: number }> = [
  { pile: [22, -2], present: [27, -2], yaw: 20 },
  { pile: [22, 8], present: [27, 9], yaw: -35 },
];
/** Free-floating ocean presents (scene x, z, yaw): dynamic bodies that ride the swell and never sleep. */
const OCEAN_PRESENTS: ReadonlyArray<readonly [number, number, number]> = [
  [32, -12, 10],
  [38, 0, 55],
  [44, 12, -20],
  [36, 18, 80],
  [48, -6, 35],
];

/** Holiday Pack `present-a-cube`: 0.4 m body (0.45 m lid), 0.57 m tall, origin at its base. */
const PRESENT_HALF_WIDTH = 0.21;
const PRESENT_HEIGHT = 0.57;
const PRESENT_SCALE = 2.5;

/** Main-scene island scatter (moderate showcase counts). Perf knob. */
const ISLAND_FOLIAGE: ReadonlyArray<{
  model: FeatureTestHolidayModel;
  count: number;
  seed: number;
  minScale: number;
  maxScale: number;
  minHeight: number;
  maxSlope: number;
}> = [
  { model: "tree-snow-a", count: 120, seed: 11, minScale: 0.9, maxScale: 1.6, minHeight: 1.6, maxSlope: 0.8 },
  { model: "rocks-medium", count: 36, seed: 23, minScale: 0.7, maxScale: 1.5, minHeight: -1.5, maxSlope: 1.2 },
  { model: "snow-pile", count: 70, seed: 37, minScale: 0.8, maxScale: 1.8, minHeight: 1.2, maxSlope: 0.6 },
];
const FOLIAGE_GROUP_ID = "ft-world-foliage-group";
/** `FT_Stress` Foliage: a jittered GRID × GRID carpet (72² = 5184 instances, 3 batches). Perf knob. */
const STRESS_FOLIAGE_GRID = 72;
const STRESS_FOLIAGE_SPACING = 0.42;

/**
 * Water assets: long and short seas, a lake and a river with the Realistic starter water Material as its Custom
 * Material; and the Lake captures' Render Targets, textures and monitor Materials.
 */
export async function buildFeatureTestWorld(ctx: FeatureTestContext): Promise<void> {
  // The River draws with the Realistic starter water Material: every water node on a Custom Material.
  const riverMaterial = await ctx.createAsset("Material", FEATURE_TEST_WORLD_FOLDER, FEATURE_TEST_WORLD_RIVER_MATERIAL, { build: { waterMaterial: "realistic" } });
  for (const key of Object.keys(FEATURE_TEST_WORLD_WATER) as WaterKey[]) {
    const patch = WATER_LOOKS[key];
    const custom = key === "river" ? riverMaterial.guid : null;
    await ctx.createAsset("Water", FEATURE_TEST_WORLD_FOLDER, FEATURE_TEST_WORLD_WATER[key], {
      payload: (payload) => ({ ...payload, ...patch, ...(custom ? { materialGuid: custom } : {}) }),
      ...(custom ? { dependencies: [custom] } : {}),
    });
  }
  for (const { asset } of LAKE_CAPTURES) {
    const target = await ctx.createAsset("RenderTarget", FEATURE_TEST_WORLD_FOLDER, `FT_WorldLakeCapture${asset}`, {
      payload: { mode: "SceneColor", width: LAKE_CAPTURE_SIZE, height: LAKE_CAPTURE_SIZE },
    });
    const texture = await ctx.createAsset("RenderTargetTexture", FEATURE_TEST_WORLD_FOLDER, `FT_WorldLakeTexture${asset}`, {
      payload: { renderTargetGuid: target.guid },
    });
    const monitor = `FT_WorldLakeMonitor${asset}`;
    await ctx.createAsset("Material", FEATURE_TEST_WORLD_FOLDER, monitor, { payload: monitorMaterial(monitor, texture.guid) });
  }
}

/**
 * `FT_World`: island Landscape with Foliage, Global Water Volume at sea level,
 * Ocean, Lake, River, Puddle, Water Removal dry dock and river ford, buoyant presents (two
 * moored by Cables), static Cables, two Splines; plus the `FT_Stress` Foliage.
 */
export async function placeFeatureTestWorld(ctx: FeatureTestContext): Promise<void> {
  const scene = createWorldScene();
  const add = (next: SerializedActor) => ctx.addActor(next, { scene });
  const at = (x: number, y: number, z: number): Vec3 => metrePoint([x, y, z]);
  const land = (x: number, y: number, z: number): Vec3 => at(LAND_CENTER[0] + x, y, LAND_CENTER[1] + z);
  const island = buildIsland(requireRef(ctx.assets.materials.landscape, "the landscape Material"));
  const ground = (x: number, z: number) => islandHeight(island, x, z) ?? SEABED;
  /** Terrain height under a scene point. */
  const seabed = (x: number, z: number) => ground(x - LAND_CENTER[0], z - LAND_CENTER[1]);
  const presentModel = requireRef(ctx.assets.models["present-a-cube"], "the present-a-cube Model");
  const addPresent = (id: string, name: string, position: Vec3, yaw: number, waterActorId: string) =>
    add(floatingPresent(id, name, position, yaw, presentModel, waterActorId));
  const cableMaterial = ctx.assets.materials.surface ?? null;
  /** Landscape-local discs (x, z, radius) kept clear of foliage. */
  const keepOut: Array<readonly [number, number, number]> = [[PUDDLE.x, PUDDLE.z, PUDDLE.radius + 3]];

  // Water bodies. The Global Water Volume sits at sea level around the island.
  add(actor("ft-world-sea", "Global Sea", tf(at(0, SEA, 0)), [
    comp("ft-world-sea-water", "GlobalWaterVolumeComponent", { assetGuid: waterGuid(ctx, "sea") }),
  ]));
  add(actor(OCEAN.id, "Ocean", tf(at(OCEAN.x, SEA, OCEAN.z)), [
    comp("ft-world-ocean-water", "WaterOceanComponent", {
      assetGuid: waterGuid(ctx, "ocean"),
      width: m(OCEAN.width),
      length: m(OCEAN.length),
    }),
  ]));
  add(actor(LAKE_ID, "Lake", tf(land(LAKE.x, LAKE.surface, LAKE.z)), [
    comp("ft-world-lake-water", "WaterLakeComponent", {
      assetGuid: waterGuid(ctx, "lake"),
      width: m(LAKE.width),
      length: m(LAKE.length),
      depth: m(LAKE.bed + 0.5),
    }),
  ]));
  const source = island.riverPoints[0]!;
  add(actor("ft-world-river", "River", tf(land(source[0], 0, source[2])), [
    comp("ft-world-river-water", "WaterRiverComponent", {
      assetGuid: waterGuid(ctx, "river"),
      width: m(RIVER_WIDTH),
      depth: m(RIVER_BED + 0.5),
      flowSpeed: m(2),
      curvature: 1,
      points: island.riverPoints.map(([x, y, z]) => metrePoint([round(x - source[0]), y, round(z - source[2])])),
      widthScales: RIVER_COURSE.map((point) => point.scale),
    }),
  ]));
  add(riverFord(island.riverLine, land));
  // No Water asset: the Puddle renders and simulates with the engine's Realistic defaults.
  add(actor("ft-world-puddle", "Puddle", tf(land(PUDDLE.x, PUDDLE.height + 0.03, PUDDLE.z)), [
    comp("ft-world-puddle-water", "WaterPuddleComponent", { width: m(3), length: m(2) }),
  ]));
  add(dryDock([DRY_DOCK.x, SEA, DRY_DOCK.z], seabed(DRY_DOCK.x, DRY_DOCK.z)));
  lakeCaptures(ctx, add, land, ground);
  for (const { x } of LAKE_CAPTURES) keepOut.push([x, LAKE_MONITOR_Z, LAKE_MONITOR_SIZE / 2]);

  // Buoyant presents: free in the ocean, moored to piles by Cables, and one in the lake.
  OCEAN_PRESENTS.forEach(([x, z, yaw], index) => {
    addPresent(`ft-world-float-${index + 1}`, `Floating Present ${index + 1}`, at(x, SEA + 0.15, z), yaw, OCEAN.id);
  });
  MOORINGS.forEach(({ pile, present: [x, z], yaw }, index) => {
    const presentId = `ft-world-moored-${index + 1}`;
    addPresent(presentId, `Moored Present ${index + 1}`, at(x, SEA + 0.15, z), yaw, OCEAN.id);
    const base = seabed(pile[0], pile[1]);
    const height = SEA + 1.6 - base;
    const id = `ft-world-pile-${index + 1}`;
    add(actor(id, `Mooring Pile ${index + 1}`, tf(at(pile[0], base, pile[1])), [
      postMesh(`${id}-mesh`, height, 0.5),
      comp(`${id}-line`, "CableComponent", {
        targetActorId: presentId,
        endPosition: [0, m(PRESENT_HEIGHT), 0],
        cableLength: m(7),
        numSegments: 20,
        cableWidth: m(0.06),
      }, tfm([0, height - 0.2, 0])),
    ]));
  });
  addPresent("ft-world-lake-float", "Lake Present", land(LAKE.x + 3, LAKE.surface + 0.15, LAKE.z + 1), 25, LAKE_ID);
  // Over the Lake's east half, clear of the River's mouth on its west shore.
  await placeWaterProbe(ctx, add, land(LAKE.x + 6, LAKE.surface + 1, LAKE.z));

  // Landscape and its Foliage share one origin, so instance transforms are landscape-local.
  add(actor("ft-world-landscape", "Island Landscape", tf(land(0, 0, 0)), [
    comp("ft-world-landscape-terrain", "LandscapeComponent", island.properties),
  ]));

  // Static Cables: a rope across the river, a sagging power line, a swinging rope and a draped cable.
  const crossing = riverCrossing(island.riverLine);
  const crossingIds = ["ft-world-crossing-1", "ft-world-crossing-2"] as const;
  crossing.posts.forEach(([x, z], index) => {
    const id = crossingIds[index]!;
    const components: SerializedComponent[] = [postMesh(`${id}-mesh`, 2, 0.25)];
    if (index === 0) {
      components.push(comp(`${id}-rope`, "CableComponent", {
        targetActorId: crossingIds[1],
        endPosition: [0, m(1.9), 0],
        cableLength: m(round(crossing.span * 1.12)),
        numSegments: 24,
        cableWidth: m(0.06),
        materialGuid: cableMaterial,
        tileMaterial: 6,
      }, tfm([0, 1.9, 0])));
    }
    add(actor(id, `River Crossing Post ${index + 1}`, tf(land(x, ground(x, z), z)), components));
    keepOut.push([x, z, 1.5]);
  });

  const poles = [[-6, -30], [4, -27.5], [14, -25]] as const;
  poles.forEach(([x, z], index) => {
    const id = `ft-world-pole-${index + 1}`;
    const components: SerializedComponent[] = [postMesh(`${id}-mesh`, 5, 0.3)];
    const next = poles[index + 1];
    if (next) {
      const span = Math.hypot(next[0] - x, next[1] - z);
      components.push(comp(`${id}-wire`, "CableComponent", {
        targetActorId: `ft-world-pole-${index + 2}`,
        endPosition: [0, m(4.8), 0],
        cableLength: m(round(span * 1.04)),
        numSegments: 20,
        cableWidth: m(0.04),
      }, tfm([0, 4.8, 0])));
    }
    add(actor(id, `Power Line Pole ${index + 1}`, tf(land(x, ground(x, z), z)), components));
    keepOut.push([x, z, 1.5]);
  });

  const swing = [-2, -12] as const;
  add(actor("ft-world-swing", "Rope Swing", tf(land(swing[0], ground(swing[0], swing[1]), swing[1])), [
    boxMesh("ft-world-swing-leg-1", [-1.2, 1.5, 0], [0.2, 3, 0.2]),
    boxMesh("ft-world-swing-leg-2", [1.2, 1.5, 0], [0.2, 3, 0.2]),
    boxMesh("ft-world-swing-beam", [0, 3.1, 0], [2.8, 0.2, 0.2]),
    comp("ft-world-swing-rope", "CableComponent", {
      attachEnd: false,
      cableLength: m(2.2),
      numSegments: 12,
      cableWidth: m(0.05),
      cableForce: metrePoint([0.6, 0, 0.3]),
    }, tfm([0, 3, 0])),
  ]));
  keepOut.push([swing[0], swing[1], 3.5]);

  // Collision-enabled cable: hangs between two pegs and drapes over a log and the terrain in Play.
  const drape = { x: 7, z: -4, half: 3 };
  const pegIds = ["ft-world-peg-1", "ft-world-peg-2"] as const;
  pegIds.forEach((id, index) => {
    const x = drape.x + (index === 0 ? -drape.half : drape.half);
    const components: SerializedComponent[] = [postMesh(`${id}-mesh`, 0.9, 0.12)];
    if (index === 0) {
      components.push(comp(`${id}-cable`, "CableComponent", {
        targetActorId: pegIds[1],
        endPosition: [0, m(0.8), 0],
        cableLength: m(7.2),
        numSegments: 32,
        cableWidth: m(0.05),
        solverIterations: 8,
        enableCollision: true,
      }, tfm([0, 0.8, 0])));
    }
    add(actor(id, `Draped Cable Peg ${index + 1}`, tf(land(x, ground(x, drape.z), drape.z)), components));
  });
  add(actor("ft-world-log", "Draped Cable Log", tf(land(drape.x, ground(drape.x, drape.z) + 0.35, drape.z)), [
    {
      ...meshComp("ft-world-log-mesh", "cylinder", { collision: "simple" }),
      transform: tf([0, 0, 0], { rotationDeg: [90, 0, 0], scale: [0.7, 3 / 1.5, 0.7] }),
    },
  ]));
  keepOut.push([drape.x, drape.z, drape.half + 2]);

  // Editor-only Splines: a closed trail around the lake and an open path up the mountain.
  const trail = Array.from({ length: 10 }, (_, index): readonly [number, number] => {
    const angle = (index / 10) * Math.PI * 2;
    return [LAKE.x + Math.cos(angle) * LAKE.width * 0.72, LAKE.z + Math.sin(angle) * LAKE.length * 0.72];
  });
  add(splineActor("ft-world-trail", "Lake Trail Spline", trail, ground, land, { closed: true, curvature: 1 }));
  const ridge = [[-12, -4.5], [-15, 2], [-18.5, 8], [-20, 13]] as const;
  add(splineActor("ft-world-ridge", "Ridge Path Spline", ridge, ground, land, { closed: false, curvature: 0.5 }));

  // Timeline Pavilion: a door and a lamp on FT_World's Door Loop clip (`timeline.ts`).
  const pavilion = TIMELINE_PAVILION;
  placeTimelinePavilion(ctx, scene, land(pavilion.x, ground(pavilion.x, pavilion.z), pavilion.z));
  keepOut.push([pavilion.x, pavilion.z, pavilion.radius]);

  // Island Foliage and the Foliage Group used by the Foliage mode brush.
  const models = ctx.assets.models;
  add(actor("ft-world-foliage", "Island Foliage", tf(land(0, 0, 0)), [
    comp("ft-world-foliage-instances", "FoliageComponent", {
      ...serializeFoliageProperties({ groupId: FOLIAGE_GROUP_ID, batches: scatterIsland(island, models, keepOut) }),
    }),
  ]));
  const group = foliageGroup(models);
  addFoliageGroup(scene, group);

  // FT_Stress: one dense Foliage carpet on the stress floor.
  addFoliageGroup(ctx.stressScene, group);
  ctx.addActor(actor("ft-world-stress-foliage", "Stress Foliage", tf(stressPoint("foliage")), [
    comp("ft-world-stress-foliage-instances", "FoliageComponent", {
      ...serializeFoliageProperties({ groupId: FOLIAGE_GROUP_ID, batches: stressFoliage(models) }),
    }),
  ]), { scene: ctx.stressScene });

  const { guid } = await ctx.addSceneDocument({
    kind: "scene",
    folder: SCENES_FOLDER,
    name: FEATURE_TEST_WORLD_SCENE,
    content: scene,
    order: SCENE_SAVE_ORDER.scene,
  });
  // The listener's Bind node names Door Loop's class, which carries this scene's guid.
  const listener = { x: pavilion.x - 2.5, z: pavilion.z - 1.5 };
  await placeTimelineListener(ctx, scene, guid, land(listener.x, ground(listener.x, listener.z), listener.z));
  // Two FT_SwingDoors, turned differently: each swings from where it stands.
  const swingDoors = [{ x: pavilion.x + 3.5, z: pavilion.z + 2, yaw: 0 }, { x: pavilion.x - 4.5, z: pavilion.z + 2, yaw: 150 }];
  await placeTimelineSwingDoors(ctx, scene, swingDoors.map((door) => ({ position: land(door.x, ground(door.x, door.z), door.z), yaw: door.yaw })));
}

/** Basic 3D sky, shadowed sun and a camera framing the island and the Ocean. */
function createWorldScene(): SerializedScene {
  const scene = createDefaultScene("3d");
  scene.name = FEATURE_TEST_WORLD_SCENE;
  // Basic 3D's empty placeholder actor has no role here.
  scene.actors = scene.actors.filter((entry) => entry.components.length > 0);
  const camera = scene.actors.find((entry) => entry.id === scene.settings.defaultCameraActorId);
  if (camera) {
    camera.transform = tf(WORLD_CAMERA.position, {
      rotation: lookAtRotation(WORLD_CAMERA.position, WORLD_CAMERA.target),
    });
  }
  const sun = scene.actors.find((entry) => entry.id === DEFAULT_SCENE_SUN_ACTOR_ID);
  if (sun) sun.transform = tf(WORLD_SUN.position, { rotation: lookAtRotation(WORLD_SUN.position, [0, 0, 0]) });
  for (const component of sun?.components ?? []) {
    if (component.classId === "LightComponent") component.properties = { ...component.properties, castShadows: true, intensity: WORLD_SUN.intensity };
  }
  scene.settings.fogEnabled = true;
  scene.settings.fogMode = "exponentialSquared";
  // Density per world unit (0.0016 per metre): the island keeps its colours, and the sea is the sky's haze where it ends.
  scene.settings.fogDensity = 0.0016 / UNITS_PER_METRE;
  return scene;
}

function waterGuid(ctx: FeatureTestContext, key: WaterKey): string {
  return worldAssetGuid(ctx, "Water", FEATURE_TEST_WORLD_WATER[key]);
}

function worldAssetGuid(ctx: FeatureTestContext, type: CreatableAssetType, name: string): string {
  const asset = ctx.registry.getByPath(ctx.storagePath(FEATURE_TEST_WORLD_FOLDER, newAssetFileName(type, name)));
  return requireRef(asset?.header.guid, `the ${name} ${type}`);
}

/** How far the Lake's waves may move its surface from its resting height where the water probe samples it (metres). */
const LAKE_WAVE_ALLOWANCE = 0.5;

/**
 * `FT_WorldWaterProbe`, a metre above the Lake's east half: its Begin Play samples the water there (Sample Water Surface)
 * and asserts it is found, that the Lake answers (Get Actor Name), and that the Surface Height is the Lake's resting
 * surface within its waves. It prints a line the scene check requires. Logic only: it draws nothing.
 */
async function placeWaterProbe(ctx: FeatureTestContext, add: (next: SerializedActor) => SerializedActor, position: Vec3): Promise<void> {
  const [x, y, z] = position;
  const surface = y - m(1);
  const graph = classGraph({
    actorDefaults: { eventTick: "disabled" },
    nodes: [
      gNode("begin", "flow.event.beginPlay", 0, 0),
      gNode("sample", "water.sampleSurface", 240, 0, { "default:position": { x, y, z } }),
      gNode("assert-found", "debug.assert", 500, 0, { "default:message": "Sample Water Surface found no water above the Lake" }),
      gNode("water-name", "actor.getName", 500, 300),
      gNode("assert-lake", "debug.assertEqual", 760, 0, { "default:expected": "Lake", "default:message": "Sample Water Surface did not answer with the Lake" }),
      gNode("height-near", "range.isFloatInRange", 760, 300, {
        "default:min": surface - m(LAKE_WAVE_ALLOWANCE), "default:max": surface + m(LAKE_WAVE_ALLOWANCE),
      }),
      gNode("assert-height", "debug.assert", 1020, 0, { "default:message": "Sample Water Surface read a Surface Height far from the Lake's surface" }),
      printString("heard", 1280, 0, "FT_WorldWaterProbe sampled the Lake's surface"),
    ],
    edges: [
      gExec("begin", "sample"),
      gExec("sample", "assert-found"),
      gExec("assert-found", "assert-lake"),
      gExec("assert-lake", "assert-height"),
      gExec("assert-height", "heard"),
      gWire("sample", "found", "assert-found", "condition"),
      gWire("sample", "actor", "water-name", "target"),
      gWire("water-name", "out", "assert-lake", "actual"),
      gWire("sample", "height", "height-near", "value"),
      gWire("height-near", "result", "assert-height", "condition"),
    ],
  });
  const ref = await ctx.saveClass({ folder: FEATURE_TEST_WORLD_FOLDER, name: "FT_WorldWaterProbe", parentClass: "Actor", graph });
  add(actor("ft-world-water-probe", "Water Probe", tf(position), [], { classId: ref.classId }));
}

/**
 * The Lake's Full Quality capture from the south shore and its monitor, facing
 * the world camera under its caption.
 */
function lakeCaptures(
  ctx: FeatureTestContext,
  add: (next: SerializedActor) => void,
  land: (x: number, y: number, z: number) => Vec3,
  ground: (x: number, z: number) => number,
): void {
  const aim = land(LAKE.x, LAKE.surface - 1, LAKE.z + 1);
  LAKE_CAPTURES.forEach(({ quality, slug, asset, x }, index) => {
    const label = RENDER_TARGET_CAPTURE_QUALITY_LABELS[quality];
    const lens = land(LAKE.x - 1 + index * 2, LAKE.surface + 5.5, LAKE.z - LAKE.length / 2 - 4);
    add(actor(`ft-world-lake-capture-${slug}`, `Lake ${label} Capture`, tf(lens, { rotation: lookAtRotation(lens, aim) }), [
      comp(`ft-world-lake-capture-${slug}-lens`, "RenderTargetCaptureComponent", {
        ...createDefaultRenderTargetCaptureProperties(),
        renderTargetGuid: worldAssetGuid(ctx, "RenderTarget", `FT_WorldLakeCapture${asset}`),
        quality,
        fieldOfView: 55,
        nearClip: m(0.3),
        farClip: m(120),
        // The starter's Update Rate showcase, kept out of the main scene so its measured cost stays as it was.
        updateRate: LAKE_CAPTURE_UPDATE_RATE,
      }),
    ], { classId: "RenderTargetCapture" }));
    // The plane's front faces local -Z: turn +Z away from the world camera.
    const base = land(x, Math.max(SEA, ground(x, LAKE_MONITOR_Z)), LAKE_MONITOR_Z);
    const center: Vec3 = [base[0], base[1] + m(5), base[2]];
    const away: Vec3 = [2 * center[0] - WORLD_CAMERA.position[0], 2 * center[1] - WORLD_CAMERA.position[1], 2 * center[2] - WORLD_CAMERA.position[2]];
    const facing = lookAtRotation(center, away);
    const id = `ft-world-lake-monitor-${slug}`;
    const screen = meshComp(`${id}-screen`, "plane", { materialGuid: worldAssetGuid(ctx, "Material", `FT_WorldLakeMonitor${asset}`) });
    screen.properties.castShadows = false;
    add(actor(id, `Lake ${label} Monitor`, tf(base), [
      postMesh(`${id}-post`, 5 - LAKE_MONITOR_SIZE / 2, 0.4),
      { ...screen, transform: tfm([0, 5, 0], { rotation: facing, scale: [LAKE_MONITOR_SIZE, LAKE_MONITOR_SIZE, 1] }) },
      comp(`${id}-caption`, "Text3DComponent", {
        text: `${label} (${UPDATE_RATE_LABELS[LAKE_CAPTURE_UPDATE_RATE]})`, size: m(1.2), color: [0.95, 0.95, 0.95], alignment: "center", fontAssetGuid: null,
      }, tfm([0, 5 + LAKE_MONITOR_SIZE / 2 + 0.9, 0], { rotation: facing })),
    ]));
  });
}

// ---------------------------------------------------------------------------
// Props

/** Upright cylinder (metres) standing on the actor origin, with simple collision. */
function postMesh(id: string, height: number, diameter: number): SerializedComponent {
  return {
    ...meshComp(id, "cylinder", { collision: "simple" }),
    transform: tfm([0, height / 2, 0], { scale: [diameter, height / 1.5, diameter] }),
  };
}

/** Box of `size` metres centered at `center` (metres), with simple collision. */
function boxMesh(id: string, center: Vec3, size: Vec3): SerializedComponent {
  return {
    ...meshComp(id, "box", { collision: "simple" }),
    transform: tfm(center, { scale: [size[0] / 1.5, size[1] / 1.5, size[2] / 1.5] }),
  };
}

/** Dynamic present with a fitted box collider that floats on `waterActorId`. */
function floatingPresent(
  id: string,
  name: string,
  position: Vec3,
  yaw: number,
  modelGuid: string,
  waterActorId: string,
): SerializedActor {
  const center = PRESENT_HEIGHT / 2;
  const scale: Vec3 = [PRESENT_SCALE, PRESENT_SCALE, PRESENT_SCALE];
  return actor(id, name, tf(position, { rotationDeg: [0, yaw, 0], scale }), [
    meshComp(`${id}-mesh`, "box", { assetGuid: modelGuid }),
    comp(`${id}-body`, "RigidBodyComponent", { motionType: "dynamic", mass: 40, angularDamping: 0.4 }),
    comp(`${id}-collider`, "ColliderComponent", {
      shape: { kind: "box", halfExtents: { x: m(PRESENT_HALF_WIDTH), y: m(center), z: m(PRESENT_HALF_WIDTH) } },
    }, tfm([0, center, 0])),
    comp(`${id}-buoyancy`, "WaterBuoyancyComponent", {
      width: m(PRESENT_HALF_WIDTH * 2),
      length: m(PRESENT_HALF_WIDTH * 2),
      height: m(PRESENT_HEIGHT),
      offset: [0, m(center), 0],
      waterActorId,
    }),
  ]);
}

/**
 * Water Removal box cut out of the ocean at sea level, walled from the seabed
 * to just above the surface, with a hull resting on the dry floor. Scene
 * position and seabed in metres.
 */
function dryDock(position: Vec3, seabed: number): SerializedActor {
  const wallTop = 1.2;
  const height = wallTop - (seabed - position[1]);
  const wallY = (seabed - position[1] + wallTop) / 2;
  const { width, length } = DRY_DOCK;
  return actor("ft-world-drydock", "Dry Dock", tfm(position), [
    comp("ft-world-drydock-removal", "WaterRemovalVolumeComponent", { shape: "box", width: m(width), height: m(6), length: m(length) }),
    boxMesh("ft-world-drydock-wall-north", [0, wallY, length / 2], [width + 0.4, height, 0.4]),
    boxMesh("ft-world-drydock-wall-south", [0, wallY, -length / 2], [width + 0.4, height, 0.4]),
    boxMesh("ft-world-drydock-wall-east", [width / 2, wallY, 0], [0.4, height, length]),
    boxMesh("ft-world-drydock-wall-west", [-width / 2, wallY, 0], [0.4, height, length]),
    boxMesh("ft-world-drydock-hull", [0, seabed - position[1] + 0.8, 0], [2.4, 1.6, 6]),
  ]);
}

/**
 * A dry ford across the River: a Water Removal Volume cutting its Custom Material water, a fifth of the way down the
 * course (upstream of the rope crossing), turned across the flow.
 */
function riverFord(line: readonly WaterRiverSample[], land: (x: number, y: number, z: number) => Vec3): SerializedActor {
  const index = Math.floor(line.length * 0.2);
  const at = line[index]!, next = line[index + 1]!;
  const yaw = round(Math.atan2(next.x - at.x, next.z - at.z) * 180 / Math.PI);
  return actor("ft-world-ford", "River Ford", tf(land(round(at.x), round(at.y), round(at.z)), { rotationDeg: [0, yaw, 0] }), [
    comp("ft-world-ford-removal", "WaterRemovalVolumeComponent", { shape: "box", width: m(round(at.halfWidth * 2 + 2)), height: m(4), length: m(2) }),
  ]);
}

/** Spline through landscape-local (x, z) points, 0.25 m above the ground, local to its first point. */
function splineActor(
  id: string,
  name: string,
  course: ReadonlyArray<readonly [number, number]>,
  ground: (x: number, z: number) => number,
  land: (x: number, y: number, z: number) => Vec3,
  options: { closed: boolean; curvature: number },
): SerializedActor {
  const [ox, oz] = course[0]!;
  const oy = round(ground(ox, oz) + 0.25);
  return actor(id, name, tf(land(ox, oy, oz)), [
    comp(`${id}-curve`, "SplineComponent", {
      ...options,
      points: course.map(([x, z]) => metrePoint([round(x - ox), round(ground(x, z) + 0.25 - oy), round(z - oz)])),
    }),
  ]);
}

/** Two posts facing each other across the river, 40% of the way along its centreline. */
function riverCrossing(line: readonly WaterRiverSample[]): { posts: Array<readonly [number, number]>; span: number } {
  const index = Math.floor(line.length * 0.4);
  const at = line[index]!;
  const next = line[index + 1]!;
  const length = Math.hypot(next.x - at.x, next.z - at.z) || 1;
  const [nx, nz] = [-(next.z - at.z) / length, (next.x - at.x) / length];
  const reach = at.halfWidth + 2.2;
  return {
    posts: [
      [round(at.x + nx * reach), round(at.z + nz * reach)],
      [round(at.x - nx * reach), round(at.z - nz * reach)],
    ],
    span: reach * 2,
  };
}

// ---------------------------------------------------------------------------
// Island terrain

interface Island {
  /** LandscapeComponent properties (world units; heights to the centimetre, paint weights to 0.05). */
  properties: Record<string, unknown>;
  /** Parsed copy for height queries (world units; `islandHeight` reads it in metres). */
  data: LandscapeProperties;
  /** Landscape-local river control points and the sampled centreline that carves the channel, in metres. */
  riverPoints: Vec3[];
  riverLine: WaterRiverSample[];
}

interface Channel {
  distance: number;
  halfWidth: number;
  y: number;
}

/**
 * Deterministic island heightfield: rolling grass at 2 m, a snowy mountain, a
 * hill, a flat puddle terrace, a lake basin and a river channel, sinking to the
 * seabed at every edge. Paint layers follow `landscapeMaterial`: 1 grass
 * (default), 2 snow, 3 sand, 4 exposed dark rock (steep slopes add rock by themselves).
 */
function buildIsland(materialGuid: string): Island {
  const riverPoints = riverControlPoints();
  // The River component's own centreline, in world units, read back in metres.
  const riverLine = waterRiverCentreline(normalizeWaterBody({
    width: m(RIVER_WIDTH),
    points: riverPoints.map(metrePoint),
    widthScales: RIVER_COURSE.map((point) => point.scale),
    curvature: 1,
  }, "river")).map((sample) => ({
    x: sample.x / UNITS_PER_METRE, y: sample.y / UNITS_PER_METRE, z: sample.z / UNITS_PER_METRE, halfWidth: sample.halfWidth / UNITS_PER_METRE,
  }));
  const side = LAND_SUBDIVISIONS + 1;
  const heights = new Float32Array(side * side);
  const weights = new Uint8Array(side * side * 4);
  for (let iz = 0; iz < side; iz++) {
    for (let ix = 0; ix < side; ix++) {
      const x = (ix / LAND_SUBDIVISIONS) * LAND_SIZE - LAND_SIZE / 2;
      const z = (iz / LAND_SUBDIVISIONS) * LAND_SIZE - LAND_SIZE / 2;
      const channel = riverChannelAt(riverLine, x, z);
      const lake = lakeRadius(x, z);
      const height = round(Math.min(
        baseHeight(x, z),
        channel ? channelProfile(channel) : Infinity,
        lakeProfile(lake),
      ));
      const vertex = iz * side + ix;
      heights[vertex] = Math.round(m(height));
      const [w0, w1, w2, w3] = paintLayers(height, channel, lake);
      quantizeVertexWeights(w0, w1, w2, w3, weights, vertex * 4);
    }
  }
  const data = parseLandscapeProperties({
    width: m(LAND_SIZE),
    depth: m(LAND_SIZE),
    subdivisions: LAND_SUBDIVISIONS,
    heights,
    weights,
    materialGuid,
    collisionsEnabled: true,
  });
  const properties = { ...serializeLandscapeProperties(data) };
  return { properties, data, riverPoints, riverLine };
}

/** Landscape height in metres at a landscape-local point in metres, or null outside it. */
function islandHeight(island: Island, x: number, z: number): number | null {
  const height = landscapeHeightAt(island.data, m(x), m(z));
  return height === null ? null : height / UNITS_PER_METRE;
}

/** Uncarved terrain: land, mountain, hill and puddle terrace, masked into the seabed at the shores. */
function baseHeight(x: number, z: number): number {
  let height = LAND_HEIGHT
    + 0.4 * Math.sin(0.21 * x + 0.4) * Math.cos(0.17 * z)
    + 0.2 * Math.sin(0.37 * (x + z))
    + bump(x, z, MOUNTAIN)
    + bump(x, z, HILL);
  const terrace = 1 - smooth(PUDDLE.radius, PUDDLE.radius + 3, Math.hypot(x - PUDDLE.x, z - PUDDLE.z));
  height += (PUDDLE.height - height) * terrace;
  const half = LAND_SIZE / 2;
  const shore = 22 + 2.5 * Math.sin(0.13 * z);
  const landMask = Math.min(
    smooth(-12, 4, shore - x),
    smooth(0, 9, x + half),
    smooth(0, 9, half - z),
    smooth(0, 9, z + half),
  );
  const drop = DROP_OFF.depth * (1 - smooth(0, DROP_OFF.width, Math.min(half - x, x + half, half - z, z + half)));
  return SEABED + (height - SEABED) * landMask - drop;
}

function bump(x: number, z: number, feature: { x: number; z: number; height: number; radius: number }): number {
  return feature.height * Math.exp(-((x - feature.x) ** 2 + (z - feature.z) ** 2) / (2 * feature.radius ** 2));
}

/** Normalized elliptical radius in the lake footprint (1 = its edge). */
function lakeRadius(x: number, z: number): number {
  return Math.hypot((x - LAKE.x) / (LAKE.width / 2), (z - LAKE.z) / (LAKE.length / 2));
}

/** Lake basin: the shoreline sits inside the ellipse so terrain hides the footprint edge. */
function lakeProfile(radius: number): number {
  return radius <= 0.95
    ? LAKE.surface - LAKE.bed + (LAKE.bed + 0.4) * smooth(0.5, 0.95, radius)
    : LAKE.surface + 0.4 + (radius - 0.95) * 8;
}

/** River cross-section: bed 1 m deep, banks 0.6 m above the surface at the footprint edge. */
function channelProfile({ distance, halfWidth, y }: Channel): number {
  return distance <= halfWidth
    ? y - RIVER_BED + (RIVER_BED + 0.6) * smooth(0.45 * halfWidth, halfWidth, distance)
    : y + 0.6 + (distance - halfWidth) * 1.2;
}

/** Nearest reach like `waterFootprint`: the segment with the deepest inset wins. */
function riverChannelAt(line: readonly WaterRiverSample[], x: number, z: number): Channel | null {
  let best: Channel | null = null;
  let bestInset = -Infinity;
  for (let index = 1; index < line.length; index++) {
    const a = line[index - 1]!;
    const b = line[index]!;
    const vx = b.x - a.x;
    const vz = b.z - a.z;
    const lengthSquared = vx * vx + vz * vz;
    if (lengthSquared < 1e-12) continue;
    const t = Math.max(0, Math.min(1, ((x - a.x) * vx + (z - a.z) * vz) / lengthSquared));
    const distance = Math.hypot(x - a.x - t * vx, z - a.z - t * vz);
    const halfWidth = a.halfWidth + t * (b.halfWidth - a.halfWidth);
    if (halfWidth - distance > bestInset) {
      bestInset = halfWidth - distance;
      best = { distance, halfWidth, y: a.y + t * (b.y - a.y) };
    }
  }
  return best;
}

/** River control points; unpinned surfaces stay 1 m under the lowest bank along neighbouring reaches. */
function riverControlPoints(): Vec3[] {
  const points: Vec3[] = [];
  let previous = Infinity;
  RIVER_COURSE.forEach((point, index) => {
    let y = point.y;
    if (y === undefined) {
      const reach = (RIVER_WIDTH * point.scale) / 2 + 1.5;
      let low = Infinity;
      for (const other of [RIVER_COURSE[index - 1], RIVER_COURSE[index + 1]]) {
        if (!other) continue;
        low = Math.min(low, lowestAlong(point.x, point.z, other.x, other.z, reach));
      }
      for (let step = 0; step < 8; step++) {
        const angle = (step / 8) * Math.PI * 2;
        low = Math.min(low, baseHeight(point.x + Math.cos(angle) * reach, point.z + Math.sin(angle) * reach));
      }
      y = Math.min(previous - 0.15, low - 1);
    }
    previous = round(y);
    points.push([point.x, previous, point.z]);
  });
  return points;
}

/** Lowest uncarved terrain along a segment and both of its banks. */
function lowestAlong(ax: number, az: number, bx: number, bz: number, reach: number): number {
  const length = Math.hypot(bx - ax, bz - az) || 1;
  const nx = -(bz - az) / length;
  const nz = (bx - ax) / length;
  let low = Infinity;
  for (let step = 0; step <= 8; step++) {
    const t = step / 8;
    const x = ax + (bx - ax) * t;
    const z = az + (bz - az) * t;
    for (const side of [-1, 0, 1]) low = Math.min(low, baseHeight(x + nx * reach * side, z + nz * reach * side));
  }
  return low;
}

/** Weights for paint layers 1-4 (grass, snow, sand, rock) at one vertex. */
function paintLayers(height: number, channel: Channel | null, lake: number): [number, number, number, number] {
  const riverRock = channel ? 1 - smooth(channel.halfWidth, channel.halfWidth + 1.2, channel.distance) : 0;
  const rock = quantize(Math.max(1 - smooth(-8.5, -7, height), riverRock));
  const sand = quantize(Math.min(Math.max(1 - smooth(0.6, 1.6, height), 1 - smooth(1, 1.3, lake)), 1 - rock));
  const snow = quantize(Math.min(smooth(5.2, 6.8, height), 1 - rock - sand));
  return [quantize(Math.max(0, 1 - snow - sand - rock)), snow, sand, rock];
}

// ---------------------------------------------------------------------------
// Foliage

/** Seeded scatter over dry, gentle ground outside the lake, river banks and props. */
function scatterIsland(
  island: Island,
  models: Record<FeatureTestHolidayModel, string>,
  keepOut: ReadonlyArray<readonly [number, number, number]>,
): FoliageBatch[] {
  const extent = LAND_SIZE - 6;
  return ISLAND_FOLIAGE.map((spec) => {
    const rng = createSeededRng(spec.seed);
    const transforms: SerializedTransform[] = [];
    for (let attempt = 0; transforms.length < spec.count && attempt < spec.count * 40; attempt++) {
      const x = (rng.nextFloat() - 0.5) * extent;
      const z = (rng.nextFloat() - 0.5) * extent;
      const yaw = rng.nextFloat() * 360;
      const scale = spec.minScale + rng.nextFloat() * (spec.maxScale - spec.minScale);
      if (lakeRadius(x, z) < 1.25 || keepOut.some(([kx, kz, radius]) => Math.hypot(x - kx, z - kz) < radius)) continue;
      const channel = riverChannelAt(island.riverLine, x, z);
      if (channel && channel.distance < channel.halfWidth + 2) continue;
      const height = islandHeight(island, x, z);
      if (height === null || height < spec.minHeight || slopeAt(island, x, z) > spec.maxSlope) continue;
      transforms.push(foliageTransform(x, height - 0.05, z, yaw, scale));
    }
    return {
      modelGuid: requireRef(models[spec.model], `the ${spec.model} Model`),
      materialGuid: null,
      cullDistance: m(120),
      fadeRange: m(18),
      shadowDistance: m(45),
      transforms: packFoliageTransforms(transforms),
    };
  });
}


/** Jittered grid on the flat stress floor: half trees, then snow piles and rocks. */
function stressFoliage(models: Record<FeatureTestHolidayModel, string>): FoliageBatch[] {
  const picks: FeatureTestHolidayModel[] = ["tree-snow-a", "snow-pile", "rocks-medium"];
  const instances = picks.map((): SerializedTransform[] => []);
  const rng = createSeededRng(101);
  const extent = ((STRESS_FOLIAGE_GRID - 1) * STRESS_FOLIAGE_SPACING) / 2;
  for (let iz = 0; iz < STRESS_FOLIAGE_GRID; iz++) {
    for (let ix = 0; ix < STRESS_FOLIAGE_GRID; ix++) {
      const x = ix * STRESS_FOLIAGE_SPACING - extent + (rng.nextFloat() - 0.5) * STRESS_FOLIAGE_SPACING * 0.6;
      const z = iz * STRESS_FOLIAGE_SPACING - extent + (rng.nextFloat() - 0.5) * STRESS_FOLIAGE_SPACING * 0.6;
      const roll = rng.nextFloat();
      const yaw = rng.nextFloat() * 360;
      const scale = 0.45 + rng.nextFloat() * 0.35;
      instances[roll < 0.5 ? 0 : roll < 0.8 ? 1 : 2]!.push(foliageTransform(x, 0, z, yaw, scale));
    }
  }
  return picks.map((model, index): FoliageBatch => ({
    modelGuid: requireRef(models[model], `the ${model} Model`),
    materialGuid: null,
    cullDistance: m(90),
    fadeRange: m(15),
    shadowDistance: m(35),
    transforms: packFoliageTransforms(instances[index]!),
  }));
}

function foliageGroup(models: Record<FeatureTestHolidayModel, string>): FoliageGroup {
  return {
    id: FOLIAGE_GROUP_ID,
    name: "World Island Foliage",
    models: ISLAND_FOLIAGE.map((spec) => ({
      modelGuid: requireRef(models[spec.model], `the ${spec.model} Model`),
      materialGuid: null,
      // Brush weights are 0..100; half the scatter counts keeps their ratio.
      weight: spec.count / 2,
      minScale: spec.minScale,
      maxScale: spec.maxScale,
      cullDistance: m(120),
      fadeRange: m(18),
      shadowDistance: m(45),
    })),
  };
}

function addFoliageGroup(scene: SerializedScene, group: FoliageGroup): void {
  const existing = (scene.settings.foliageGroups ?? []).filter((entry) => entry.id !== group.id);
  scene.settings.foliageGroups = [...existing, group];
}

/** Compact instance transform from a position in metres: yaw only, uniform scale. */
function foliageTransform(x: number, y: number, z: number, yawDegrees: number, scale: number): SerializedTransform {
  const half = (yawDegrees * Math.PI) / 360;
  return {
    position: [Math.round(m(x)), Math.round(m(y)), Math.round(m(z))],
    rotation: [0, round(Math.sin(half), 10000), 0, round(Math.cos(half), 10000)],
    scale: [round(scale), round(scale), round(scale)],
  };
}

function slopeAt(island: Island, x: number, z: number): number {
  const step = 0.75;
  const sample = (dx: number, dz: number) => islandHeight(island, x + dx, z + dz) ?? 0;
  return Math.hypot(sample(step, 0) - sample(-step, 0), sample(0, step) - sample(0, -step)) / (2 * step);
}

// ---------------------------------------------------------------------------
// Math

function smooth(edge0: number, edge1: number, value: number): number {
  const t = Math.max(0, Math.min(1, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function round(value: number, scale = 100): number {
  return Math.round(value * scale) / scale;
}

function quantize(weight: number): number {
  return Math.round(Math.max(0, Math.min(1, weight)) * 20) / 20;
}
