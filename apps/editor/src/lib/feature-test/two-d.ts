import {
  addTilemapTileset,
  applyTilemapPaint,
  centerTilemapPivot,
  createDefaultSpriteAnimationSheet,
  createDefaultTilemapPayload,
  createTilemapLayer,
  emptyChunkTiles,
  encodeTileGid,
  ensureTilesetTiles,
  fullCollision2DBox,
  localIndex,
  normalizeTilemapPayload,
  normalizeTilesetPayload,
  setTilemapUnbounded,
  spriteAnimationDurationMs,
  TERRAIN_ALL,
  TERRAIN_E,
  TERRAIN_NE,
  TERRAIN_NW,
  TERRAIN_S,
  TERRAIN_SE,
  TERRAIN_SW,
  TERRAIN_W,
  tilesetAtlasColumns,
  tilesetAtlasRows,
  type SpriteAnimationPayload,
  type SpriteBlendSpacePayload,
  type Collision2D,
  type SpritePayload,
  type TilemapChunk,
  type TilemapPayload,
  type TilesetPayload,
  type TilesetTerrain,
  type TilesetTile,
} from "@haptic/assets";
import {
  ANIM_EXIT_TIME_REACHED_TYPE,
  ANIM_RULE_ENTER_NODE_ID,
  animGraphMembersFromVariables,
  createDefaultTransitionRuleGraph,
  defaultAnimStatePosition,
  type AnimGraphDocument,
  type AnimGraphVariable,
  type AnimState,
  type AnimTransition,
} from "@haptic/anim-graph";
import {
  createDefaultScene,
  DEFAULT_TWO_D_PROJECT_SETTINGS,
  depthFromZOrder,
  parseLight2DProperties,
  type Light2DProperties,
  type ProjectSettings,
  type SerializedComponent,
  type SerializedGraph,
  type SerializedScene,
  type Collision2DBlocks,
} from "@haptic/core";
import {
  mergeNavBakeMeshes,
  NAV_2D_WALL_HEIGHT,
  navMeshGenerateSettings,
  parseNavMeshActorSettings,
  recastWalkableQuadFromXy,
  recastWallsFromXyChains,
  type NavMeshGenerateInput,
} from "@haptic/navigation";
import { parseColliderProperties, parseConstraintProperties } from "@haptic/physics";
import { engineScriptApiFor } from "@haptic/object-model";
import { classGraph, gChain, gExec, getVar, gNode, gWire, printString, varMember } from "./graph";
import { FEATURE_TEST_MATERIAL_NAMES, featureTestMaterialAssetGuid } from "./materials";
import { OWNED_COMPONENT_GET_NODE_ID, ownedGetNodeProperties } from "@haptic/scripting-nodes";
import { animationObjectHearing, playerNode, playerState, poseGraph, stateMachineGraph } from "./anim-pose-graphs";
import {
  actor,
  comp,
  instanceComponents,
  requireRef,
  SCENE_SAVE_ORDER,
  tf,
  type FeatureTestContext,
  type Vec3,
} from "./context";
import { PLATFORMER_TILE_PX, ROBOT_FRAMES, type RobotFrame } from "./engine-content-files";
import { navBakeTilemapChains } from "../nav-bake-tilemaps";

/** Folder under `assets/FeatureTest/` for every 2D asset (the scene goes to `Scenes`). */
const FEATURE_TEST_TWO_D_FOLDER = "TwoD";

/** The 2D world scene (`FeatureTest/Scenes/FT_2D`): open its tab and press Play. */
export const FEATURE_TEST_TWO_D_SCENE_NAME = "FT_2D";

/** Asset names, so sibling FeatureTest modules and docs can find them by path. */
const FEATURE_TEST_TWO_D_NAMES = {
  robotIdleSprite: "FT_2DRobotIdleSprite",
  robotJumpSprite: "FT_2DRobotJumpSprite",
  robotFallSprite: "FT_2DRobotFallSprite",
  robotWalkSprite: "FT_2DRobotWalkSprite",
  idleAnimation: "FT_2DRobotIdleAnim",
  walkAnimation: "FT_2DRobotWalkAnim",
  jumpAnimation: "FT_2DRobotJumpAnim",
  fallAnimation: "FT_2DRobotFallAnim",
  robotGraph: "FT_2DRobotGraph",
  /** Speed Sprite Blend Space of the robot's Idle and Walk, which its Walk state plays. */
  robotGait: "FT_2DRobotGait",
  torchAnimation: "FT_2DTorchSheetAnim",
  torchUnlitAnimation: "FT_2DTorchUnlitAnim",
  torchGraph: "FT_2DTorchGraph",
  torchMode: "FT_2DTorchMode",
  torch: "FT_2DTorch",
  cameraProbe: "FT_2DCameraProbe",
  orbitLight: "FT_2DOrbitLight",
  navScout: "FT_2DNavScout",
  textureSprite: "FT_2DTextureSprite",
  tiles: "FT_2DTiles",
  decorTiles: "FT_2DDecorTiles",
  worldMap: "FT_2DWorldMap",
  skyIsland: "FT_2DSkyIsland",
} as const;

/** `FT_2DTorchMode`'s member ids, which stored values name. */
const TORCH_MODE = { lit: "ft-2d-torch-lit", unlit: "ft-2d-torch-unlit" } as const;

/** Custom sorting layer between Default and Foreground (world rendering group). */
export const FEATURE_TEST_TWO_D_CHARACTERS_LAYER = "Characters";

/** Project sorting layers FT_2D uses, back to front; missing ones are merged in. */
const FEATURE_TEST_TWO_D_SORTING_LAYERS = [
  "Background",
  "Default",
  FEATURE_TEST_TWO_D_CHARACTERS_LAYER,
  "Foreground",
  "UI",
] as const;

const NAMES = FEATURE_TEST_TWO_D_NAMES;
const FOLDER = FEATURE_TEST_TWO_D_FOLDER;
const CHARACTERS = FEATURE_TEST_TWO_D_CHARACTERS_LAYER;

/**
 * Equal to the project PPU (FeatureTest keeps the engine default of 1), so a world unit is a texture pixel: the
 * positions and sizes below are pixels.
 */
const PPU = DEFAULT_TWO_D_PROJECT_SETTINGS.pixelsPerUnit;
const TILE_PX = PLATFORMER_TILE_PX;
const TILE = TILE_PX / PPU;

/**
 * Perf knobs. The map is 16 × 9 tiles of 128 px (2048 × 1152 units, exactly
 * the camera view at 16:9) in 8-tile chunks: one draw per non-empty chunk per
 * atlas per layer, plus `:anim` siblings for animated tiles.
 */
const MAP_W = 16;
const MAP_H = 9;
const CHUNK = 8;
const MAP_ORIGIN: readonly [number, number] = [-(MAP_W * TILE) / 2, -(MAP_H * TILE) / 2];

/** Play clear color behind the backdrop layer (the editor 2D viewport keeps its own background). */
const SKY_COLOR: [number, number, number] = [0.45, 0.7, 0.9];

/**
 * Perf knob: falling dynamic robot bodies, one Sprite draw and one 2D body
 * each. Columns are aimed at the floating ledge, the chain funnel, the switch
 * blocks and the ramp; rows stack upward above every obstacle.
 */
const BODY_COLUMNS = [-700, -560, -430, -260, -120, 200, 320, 460] as const;
const BODY_ROWS = [150, 240, 330, 420] as const;
/** Uniform actor scales; Sprite quads (texture px / PPU) and collider shapes follow them. */
const BODY_SCALE = 0.5;
const BOB_SCALE = 0.6;

/** Kenney platformer tilesheet: 1664 × 1536 px, 13 × 12 cells of 128 px. Tile id = row × 13 + col + 1. */
const ATLAS_COLUMNS = 13;
const ATLAS_ROWS = 12;

/** Kenney toon robot frames, measured once: opaque bounds (left, top, right, bottom) of the 96 × 128 px source. */
const ROBOT_FRAME_PX = { width: 96, height: 128 } as const;
const ROBOT_BOUNDS: Record<RobotFrame, readonly [number, number, number, number]> = {
  idle: [16, 38, 80, 128],
  jump: [9, 33, 90, 127],
  fall: [3, 33, 95, 127],
  walk0: [7, 36, 82, 127],
  walk1: [12, 40, 76, 128],
  walk2: [17, 38, 76, 128],
  walk3: [12, 36, 76, 128],
  walk4: [7, 38, 82, 128],
  walk5: [12, 40, 76, 128],
  walk6: [17, 38, 76, 128],
  walk7: [12, 36, 76, 128],
};
const WALK_FRAMES = ROBOT_FRAMES.filter((frame) => frame.startsWith("walk"));

const FOLDERS = {
  world: { id: "ft-2d-folder-world", name: "World" },
  bodies: { id: "ft-2d-folder-bodies", name: "Falling Bodies" },
  animation: { id: "ft-2d-folder-animation", name: "Sprite Animation" },
  pendulum: { id: "ft-2d-folder-pendulum", name: "Hinge Pendulum" },
  lights: { id: "ft-2d-folder-lights", name: "2D Lights" },
  navigation: { id: "ft-2d-folder-navigation", name: "2D Navigation" },
} as const;

const CENTER_PIVOT = { x: 0.5, y: 0.5 } as const;

type Shape2D = Record<string, unknown> & { kind: "box2d" | "circle" | "capsule2d" | "polygon" | "chain" | "sprite" };

/** Robot pose Sprites (one whole frame Texture each). */
const ROBOT_SPRITES = {
  robotIdle: { name: NAMES.robotIdleSprite, frame: "idle" },
  robotJump: { name: NAMES.robotJumpSprite, frame: "jump" },
  robotFall: { name: NAMES.robotFallSprite, frame: "fall" },
  robotWalk: { name: NAMES.robotWalkSprite, frame: "walk0" },
} as const satisfies Record<string, { name: string; frame: RobotFrame }>;
type RobotSpriteKey = keyof typeof ROBOT_SPRITES;

/**
 * Body kinds cycle through every 2D Collider shape, each sized to its robot
 * pose at scale 1 (the actor scale shrinks both). Sprite takes the Sprite's
 * collision shapes (Sprite Collision); the other shapes sit on the pose's
 * opaque bounds. Circle bodies block Physics Only: their shadow is the Fall
 * Sprite's Light Only box, which casts without a Collider.
 */
const BODY_KINDS: ReadonlyArray<{ title: string; sprite: RobotSpriteKey; shape: Shape2D; restitution: number; blocks?: "physics" }> = [
  { title: "Sprite", sprite: "robotIdle", shape: { kind: "sprite" }, restitution: 0.1 },
  { title: "Circle", sprite: "robotFall", shape: { kind: "circle", radius: 46 }, restitution: 0.45, blocks: "physics" },
  { title: "Capsule", sprite: "robotJump", shape: { kind: "capsule2d", radius: 34, halfHeight: 13 }, restitution: 0.2 },
  {
    title: "Hexagon",
    sprite: "robotWalk",
    shape: {
      kind: "polygon",
      points: [
        { x: 37.5, y: 23 },
        { x: 0, y: 45.5 },
        { x: -37.5, y: 23 },
        { x: -37.5, y: -23 },
        { x: 0, y: -45.5 },
        { x: 37.5, y: -23 },
      ],
    },
    restitution: 0.1,
  },
];

/**
 * 2D area: robot Sprites (whole Kenney frames with measured collision rects;
 * plus an authored colormap strip Sprite), four robot Sprite Animations
 * played by a 2D AnimationGraph, a terrain Tileset (full, chain, one-way and
 * animated tiles, blob and 4-side autotile terrains) and a decor Tileset on
 * the same Kenney tilesheet, a chunked Tilemap painted in code (partly with
 * terrain brush strokes), and the `FT_2D` scene (2D physics world) where
 * robot bodies fall onto the tilemap collision and a Nav Agent flies round the
 * Sky Island on a NavMesh of the 2D plane. Queues the project sorting
 * layers FT_2D uses (PPU and pixel snap untouched).
 */
export async function buildFeatureTestTwoD(ctx: FeatureTestContext): Promise<void> {
  const sprites = await buildSprites(ctx);
  const { graph, slotAnimation } = await buildRobotGraph(ctx, sprites);
  const torch = await saveTorch(ctx, sprites, await buildTorchGraph(ctx));
  const { tilemap, skyIsland, tilemaps, tilesets } = await buildTilemap(ctx);
  const cameraProbe = (await saveCameraProbe(ctx)).classId;
  const orbitLight = await saveOrbitLight(ctx);
  const textureSprite = await saveTextureSprite(ctx, sprites);
  const navScout = (await saveNavScout(ctx)).classId;
  const scene = buildScene(ctx, { sprites, graph, slotAnimation, torch, tilemap, skyIsland, cameraProbe, orbitLight, textureSprite, navScout });
  placeThreeDShadedSprite(ctx, sprites);
  await ctx.addSceneDocument({
    kind: "scene",
    folder: "Scenes",
    name: FEATURE_TEST_TWO_D_SCENE_NAME,
    content: scene,
    order: SCENE_SAVE_ORDER.scene,
    navBake: skyNavBakeInput(scene, tilemaps, tilesets),
  });
  ctx.patchSettings((settings) => withTwoDSortingLayers(settings));
}

/** World X and Y of the NavMesh around the Sky Island: above the ground, the funnel and the switch blocks. */
const SKY_NAV_BOUNDS = { min: { x: -260, y: 200 }, max: { x: 340, y: 560 } } as const;
/** Where the Nav Scout starts and where it goes, on either side of the island. */
const NAV_SCOUT_ROUTE = { from: [-160, 340], to: [240, 340] } as const;

/**
 * What Bake NavMesh collects for `FT_2D`'s NavMesh on the 2D plane: a floor over its Bake Bounds and the walls of the
 * Tilemap collision inside them. No Collider there affects navigation: the falling bodies move.
 */
function skyNavBakeInput(
  scene: SerializedScene,
  tilemaps: ReadonlyMap<string, TilemapPayload>,
  tilesets: ReadonlyMap<string, TilesetPayload>,
): NavMeshGenerateInput {
  const navMesh = scene.actors.flatMap((entry) => entry.components).find((component) => component.classId === "NavMeshComponent");
  if (!navMesh) throw new Error("FT_2D has no NavMesh.");
  const { bakeBoundsMin: min, bakeBoundsMax: max } = parseNavMeshActorSettings(navMesh.properties);
  const walls = navBakeTilemapChains(scene, tilemaps, tilesets, PPU).filter(({ points }) =>
    points.some((point) => point.x > min.x && point.x < max.x && point.y > min.y && point.y < max.y));
  if (walls.length === 0) throw new Error("FT_2D's NavMesh has no Tilemap wall to go round.");
  return {
    ...mergeNavBakeMeshes([
      recastWalkableQuadFromXy({ minX: min.x, minY: min.y, maxX: max.x, maxY: max.y }),
      recastWallsFromXyChains(walls, NAV_2D_WALL_HEIGHT),
    ]),
    settings: navMeshGenerateSettings(navMesh.properties),
  };
}

/**
 * A robot Sprite with Shading Mode 3D in the main scene's Lights and Shadows zone, between the colour lights: the 3D
 * lights and the sun light it and it casts a shadow, as a lit Material surface does. It is authored with a pale blue
 * Tint and Flip X, so the lit path draws a tinted, mirrored sprite.
 */
function placeThreeDShadedSprite(ctx: FeatureTestContext, sprites: SpriteGuids): void {
  const zone = ctx.zone("lights");
  ctx.addActor(actor("ft-2d-lit-3d-sprite", "3D Shaded Sprite", tf(zone.at(-3, 1, 7.5)), [
    comp("ft-2d-lit-3d-sprite-sprite", "SpriteComponent", {
      assetGuid: sprites.robotIdle, sortingLayer: "Default", orderInLayer: 0, shadingMode: "3d", castShadows: true,
      tint: [0.8, 0.9, 1, 1], flipX: true,
    }),
  ], { folderId: zone.folderId }), { zone: "lights" });
}

/** A 2D Light actor in FT_2D's 2D Lights folder. */
function light2D(id: string, name: string, position: Vec3, properties: Partial<Light2DProperties>, rotationDeg?: Vec3) {
  return actor(id, name, tf(position, rotationDeg ? { rotationDeg } : {}), [
    comp(`${id}-light`, "Light2DComponent", { ...parseLight2DProperties(properties) }),
  ], { folderId: FOLDERS.lights.id });
}

// ---------------------------------------------------------------------------
// Sprites and Sprite Animations

type SpriteGuids = Record<RobotSpriteKey, string>;

async function buildSprites(ctx: FeatureTestContext): Promise<SpriteGuids> {
  const robot = async (key: RobotSpriteKey) => {
    const spec = ROBOT_SPRITES[key];
    return (await ctx.createAsset("Sprite", FOLDER, spec.name, { payload: payload(robotSprite(ctx, spec.frame)) }))
      .guid;
  };
  return {
    robotIdle: await robot("robotIdle"),
    robotJump: await robot("robotJump"),
    robotFall: await robot("robotFall"),
    robotWalk: await robot("robotWalk"),
  };
}

/**
 * One robot Texture as a Sprite; the quad is texture px / PPU, collision the opaque bounds. The Fall pose's box
 * blocks Light Only: it shadows 2D lights with no Collider behind it.
 */
function robotSprite(ctx: FeatureTestContext, frame: RobotFrame): SpritePayload {
  return {
    textureGuid: robotTexture(ctx, frame),
    pixelsPerUnit: PPU,
    pivot: { ...CENTER_PIVOT },
    collision: robotCollision(frame, frame === "fall" ? "light" : "physicsAndLight"),
  };
}

/**
 * Robot frames: a pose with a robot Sprite is a Sprite frame (its pivot and
 * collision), the others whole-Texture frames with per-frame collision.
 * `holds` override chosen frame durations.
 */
function robotAnimation(
  ctx: FeatureTestContext,
  sprites: SpriteGuids,
  frames: readonly RobotFrame[],
  frameDurationMs: number,
  holds: Readonly<Partial<Record<RobotFrame, number>>> = {},
): SpriteAnimationPayload {
  return {
    frameDurationMs,
    source: "frames",
    sheet: createDefaultSpriteAnimationSheet(),
    frames: frames.map((frame) => {
      const holdMs = holds[frame];
      const timing = { durationMs: holdMs ?? frameDurationMs, ...(holdMs !== undefined ? { durationMsOverride: true } : {}) };
      // The Fall Sprite blocks Light Only, so the Walking Robot's body would drop through the ground on that frame.
      const spriteKey = (Object.keys(ROBOT_SPRITES) as RobotSpriteKey[]).find((key) => key !== "robotFall" && ROBOT_SPRITES[key].frame === frame);
      if (spriteKey) {
        return { textureGuid: "", spriteGuid: sprites[spriteKey], ...timing, pivot: { ...CENTER_PIVOT }, collision: robotCollision(frame) };
      }
      const size = robotFrameSize(ctx, frame);
      return {
        textureGuid: robotTexture(ctx, frame),
        ...timing,
        pivot: { ...CENTER_PIVOT },
        collision: robotCollision(frame),
        width: size.width,
        height: size.height,
      };
    }),
  };
}

/**
 * A Sheet Sprite Animation cut from the Kenney tilesheet's 128 px cells (the
 * lit and flickering torch, as the decor Tileset animates them), one of the
 * unlit torch, and the AnimationGraph that plays the one its `Mode` variable
 * says: an Enum both transition rules compare with a member.
 */
async function buildTorchGraph(ctx: FeatureTestContext): Promise<string> {
  const modeGuid = (await ctx.createAsset("Enum", FOLDER, NAMES.torchMode, {
    payload: (created) => ({ ...created, members: [{ id: TORCH_MODE.lit, name: "Lit", value: 0 }, { id: TORCH_MODE.unlit, name: "Unlit", value: 1 }] }),
  })).guid;
  const textureGuid = requireRef(ctx.assets.textures.platformerTiles, "the Kenney platformer tilesheet Texture");
  const cellFrame = (cell: number) => ({
    textureGuid: "",
    cell,
    durationMs: 160,
    pivot: { ...CENTER_PIVOT },
    // Decor: the torch casts no shadow of its own.
    collision: [],
  });
  const sheetClip = async (name: string, cells: readonly number[]) => {
    const animation: SpriteAnimationPayload = {
      frameDurationMs: 160,
      source: "sheet",
      sheet: { textureGuid, cellWidth: TILE_PX, cellHeight: TILE_PX, margin: 0, spacing: 0 },
      frames: cells.map(cellFrame),
    };
    const { guid } = await ctx.createAsset("SpriteAnimation", FOLDER, name, { payload: payload(animation) });
    return { assetGuid: guid, clipName: "", durationMs: spriteAnimationDurationMs(animation) };
  };
  const burn = await sheetClip(NAMES.torchAnimation, [DECOR.torch, DECOR.torchFlicker]);
  const out = await sheetClip(NAMES.torchUnlitAnimation, [DECOR.torchUnlit]);
  const mode: AnimGraphVariable = { id: "ft-2d-torch-mode", name: "Mode", typeId: "enum", typeClassId: modeGuid, defaultValue: TORCH_MODE.lit };
  const { x, y } = defaultAnimStatePosition(0);
  const outAt = defaultAnimStatePosition(1);
  const graph: AnimGraphDocument = stateMachineGraph("2d", {
    name: NAMES.torchGraph,
    skeletonGuid: null,
    entryStateId: "burn",
    states: [playerState("2d", "burn", "Burn", x, y, burn), playerState("2d", "out", "Out", outAt.x, outAt.y, out)],
    transitions: [
      { id: "burn-to-out", fromStateId: "burn", toStateId: "out", blendSeconds: 0, priority: 0, ruleGraph: modeRule(mode, TORCH_MODE.unlit), sourceHandle: "right-out", targetHandle: "left-in" },
      { id: "out-to-burn", fromStateId: "out", toStateId: "burn", blendSeconds: 0, priority: 0, ruleGraph: modeRule(mode, TORCH_MODE.lit), sourceHandle: "left-out", targetHandle: "right-in" },
    ],
    variables: [mode],
  });
  return (await ctx.createAsset("AnimationGraph2D", FOLDER, NAMES.torchGraph, { payload: payload(graph) })).guid;
}

/** A transition rule that enters while the Enum variable `mode` equals `member`. */
function modeRule(mode: AnimGraphVariable, member: string): SerializedGraph {
  const rule = createDefaultTransitionRuleGraph();
  rule.nodes.push(
    getVar("get-mode", animGraphMembersFromVariables([mode])[0]!, -240, 40),
    gNode("is-member", "enum.equals", 0, 40, { enumGuid: mode.typeClassId, "default:b": member }),
  );
  rule.edges.push(gWire("get-mode", "value", "is-member", "a"), gWire("is-member", "out", ANIM_RULE_ENTER_NODE_ID, "value"));
  return rule;
}

/**
 * `FT_2DTorch`: the Sheet Torch, a Sprite with the torch graph. Its Begin Play sets the graph's Enum variable Mode to
 * Unlit, asserts after half a second that the graph is in Out and Mode reads Unlit, then lights it again and asserts
 * Burn. Mode comes and goes as the Enum, since the nodes' Target is this Class's own Animation Graph component.
 */
async function saveTorch(ctx: FeatureTestContext, sprites: SpriteGuids, graphGuid: string): Promise<{ classId: string; components: SerializedComponent[] }> {
  const modeGuid = ctx.registry.list().find((asset) => asset.header.type === "Enum" && asset.header.name === NAMES.torchMode)!.header.guid;
  const components = [
    sprite("prefab-torch-sprite", sprites.robotIdle, "UI", 1),
    comp("prefab-torch-graph", "AnimationGraphComponent", { graphGuid }),
  ];
  const mode = { "default:name": "Mode", variableEnumGuid: modeGuid };
  const graph = classGraph({
    actorDefaults: { eventTick: "disabled" },
    components,
    nodes: [
      gNode("begin", "flow.event.beginPlay", 0, 0),
      gNode("torch-graph", "component.getNamed", 0, 240, { componentClassId: "AnimationGraphComponent", implicitSelf: true }),
      gNode("put-out", "anim.actor.setVariable", 280, 0, { ...mode, "default:value": TORCH_MODE.unlit }),
      gNode("wait-out", "timers.delay", 600, 0, { "default:duration": 0.5 }),
      gNode("out-state", "anim.actor.getCurrentState", 600, 240),
      gNode("check-out", "debug.assertEqual", 920, 0, { "default:expected": "Out", "default:message": "Mode Unlit did not take the torch's Animation Graph to Out" }),
      gNode("read-mode", "anim.actor.getVariable", 920, 240, mode),
      gNode("is-unlit", "enum.equals", 1240, 240, { enumGuid: modeGuid, "default:b": TORCH_MODE.unlit }),
      gNode("check-mode", "debug.assert", 1240, 0, { "default:message": "Get Anim Graph Variable did not read back the Mode the Class set" }),
      gNode("light", "anim.actor.setVariable", 1560, 0, { ...mode, "default:value": TORCH_MODE.lit }),
      gNode("wait-lit", "timers.delay", 1880, 0, { "default:duration": 0.5 }),
      gNode("lit-state", "anim.actor.getCurrentState", 1880, 240),
      gNode("check-lit", "debug.assertEqual", 2200, 0, { "default:expected": "Burn", "default:message": "Mode Lit did not take the torch's Animation Graph back to Burn" }),
      printString("report", 2520, 0, "FT_2D Sheet Torch went out and burns again by its graph's Mode"),
    ],
    edges: [
      gExec("begin", "put-out"),
      ...gChain("put-out", "wait-out", "check-out", "check-mode", "light", "wait-lit", "check-lit", "report"),
      ...["put-out", "out-state", "read-mode", "light", "lit-state"].map((id) => gWire("torch-graph", "out", id, "target")),
      gWire("out-state", "name", "check-out", "actual"),
      gWire("read-mode", "value", "is-unlit", "a"),
      gWire("is-unlit", "out", "check-mode", "condition"),
      gWire("lit-state", "name", "check-lit", "actual"),
    ],
  });
  const { classId } = await ctx.saveClass({ folder: FOLDER, name: NAMES.torch, parentClass: "Actor", graph });
  return { classId, components };
}

/**
 * Four robot Sprite Animations and the 2D AnimationGraph that cycles them:
 * Idle (500 ms) → Walk (walk0–7, contact frames held 110 ms; 700 ms loop at
 * 1.25×) → Jump (one-shot 300 ms) → Fall (300 ms) → Idle, all on exit time.
 */
/** The robot's Frame Slot, where `FT_2D`'s scene script plays the robot's Jump at Begin Play. */
const ROBOT_SLOT = "Action";

async function buildRobotGraph(ctx: FeatureTestContext, sprites: SpriteGuids): Promise<{ graph: string; slotAnimation: string }> {
  // Each contact frame of the walk fires Step as it shows (with the one-shot sound when the audio slot is filled).
  const sound = ctx.assets.audio.oneShot;
  const walkCycle = robotAnimation(ctx, sprites, WALK_FRAMES, 80, { walk0: 110, walk4: 110 });
  walkCycle.frames = walkCycle.frames.map((frame, index) =>
    WALK_FRAMES[index] === "walk0" || WALK_FRAMES[index] === "walk4"
      ? {
          ...frame,
          events: [{
            id: "step",
            name: "Step",
            triggerWeight: 0.5,
            action: sound ? { kind: "playSound" as const, assetGuid: sound, volume: 0.3 } : null,
          }],
        }
      : frame,
  );
  const animations = {
    idle: robotAnimation(ctx, sprites, ["idle"], 500),
    walk: walkCycle,
    jump: robotAnimation(ctx, sprites, ["jump"], 300),
    fall: robotAnimation(ctx, sprites, ["fall"], 300),
  };
  const save = async (name: string, value: SpriteAnimationPayload) =>
    (await ctx.createAsset("SpriteAnimation", FOLDER, name, { payload: payload(value) })).guid;
  const guids = {
    idle: await save(NAMES.idleAnimation, animations.idle),
    walk: await save(NAMES.walkAnimation, animations.walk),
    jump: await save(NAMES.jumpAnimation, animations.jump),
    fall: await save(NAMES.fallAnimation, animations.fall),
  };
  const clip = (key: keyof typeof animations) => ({
    assetGuid: guids[key],
    clipName: "",
    durationMs: spriteAnimationDurationMs(animations[key]),
  });
  // Idle at Speed 0 and Walk at 1: the Sprite Blend Space plays the nearer alone, keeping its time when it changes.
  const gait: SpriteBlendSpacePayload = {
    axes: [{ name: "Speed", min: 0, max: 1, gridDivisions: 2, smoothingSeconds: 0, wrap: false }],
    samples: [
      { animationGuid: guids.idle, x: 0, y: 0, rateScale: 1 },
      { animationGuid: guids.walk, x: 1, y: 0, rateScale: 1 },
    ],
    hysteresis: 0.05,
    keepTime: true,
  };
  const gaitGuid = (await ctx.createAsset("SpriteBlendSpace", FOLDER, NAMES.robotGait, { payload: payload(gait) })).guid;
  const at = (index: number) => defaultAnimStatePosition(index);
  // Idle shows through the Action Frame Slot, where scripts play one-shots instead of the idle frame.
  const idle: AnimState = {
    id: "idle", name: "Idle", position: at(0),
    stateGraph: poseGraph("2d", "slot", [
      playerNode("2d", "player", 60, 80, clip("idle")),
      gNode("slot", "anim.frame.slot", 500, 80, { slotName: ROBOT_SLOT }),
    ], [gWire("player", "pose", "slot", "source")]),
  };
  // Walk plays the gait Sprite Blend Space at Speed 1 and mirrors through Flip Frame (Flip X off, so the robot still
  // faces right); Jump and Fall pick their frame with Select Frame by Bool and By Int, whose first input plays.
  const walk: AnimState = {
    id: "walk", name: "Walk", position: at(1),
    stateGraph: poseGraph("2d", "flip", [
      gNode("player", "anim.frame.spriteBlendSpacePlayer", 60, 80, { assetGuid: gaitGuid, "default:x": 1, "default:playRate": 1.25 }),
      gNode("flip", "anim.frame.flip", 500, 80),
    ], [gWire("player", "pose", "flip", "frame")]),
  };
  const jump: AnimState = {
    id: "jump", name: "Jump", position: at(2),
    // A state event: the Animation Object hears Jump Started as Jump begins.
    events: { enter: "Jump Started" },
    stateGraph: poseGraph("2d", "pick", [
      playerNode("2d", "jump", 60, 40, clip("jump"), { loop: false }),
      playerNode("2d", "fall", 60, 220, clip("fall")),
      gNode("pick", "anim.frame.selectByBool", 500, 120),
    ], [gWire("jump", "pose", "pick", "trueFrame"), gWire("fall", "pose", "pick", "falseFrame")]),
  };
  const fall: AnimState = {
    id: "fall", name: "Fall", position: at(3),
    stateGraph: poseGraph("2d", "pick", [
      playerNode("2d", "fall", 60, 40, clip("fall")),
      playerNode("2d", "idle", 60, 220, clip("idle")),
      gNode("pick", "anim.frame.selectByInt", 500, 120, { count: 2 }),
    ], [gWire("fall", "pose", "pick", "frame0"), gWire("idle", "pose", "pick", "frame1")]),
  };

  const graph: AnimGraphDocument = stateMachineGraph("2d", {
    name: NAMES.robotGraph,
    skeletonGuid: null,
    entryStateId: "idle",
    states: [idle, walk, jump, fall],
    // One-way cycle: the disconnected Exit State sink stays true, so each exit time drives Enter State.
    transitions: [
      exitTimeTransition("idle-to-walk", "idle", "walk", 0, 3),
      exitTimeTransition("walk-to-jump", "walk", "jump", 0.1, 2),
      exitTimeTransition("jump-to-fall", "jump", "fall", 0, 1),
      exitTimeTransition("fall-to-idle", "fall", "idle", 0, 2),
    ],
    variables: [],
  });
  graph.animationObject = animationObjectHearing(NAMES.robotGraph, [{ name: "Step" }, { name: "Jump Started" }]);
  const graphGuid = (await ctx.createAsset("AnimationGraph2D", FOLDER, NAMES.robotGraph, { payload: payload(graph) })).guid;
  return { graph: graphGuid, slotAnimation: guids.jump };
}

/**
 * `FT_2D`'s scene script: on Begin Play, Register Scene Layer Post-Processing adds `FT_MatLayerGrade`, so the scene's
 * `FT_LayerGrade` layer draws through the shared target and its Multiply darkens by grey (the pass ends with the Play
 * session), then Play Slot Animation plays the robot's Jump on the mascot's Action slot.
 */
function robotSlotScript(mascot: { id: string; name: string; graphComponentId: string }, animation: string, layerGrade: string): SerializedGraph {
  return classGraph({
    nodes: [
      gNode("begin", "flow.event.beginPlay", 0, 0),
      gNode("mascot-graph", OWNED_COMPONENT_GET_NODE_ID, 240, 180, ownedGetNodeProperties({
        actorId: mascot.id,
        actorName: mascot.name,
        actorClassId: "Actor",
        componentId: mascot.graphComponentId,
        componentName: "Animation Graph",
        componentClassId: "AnimationGraphComponent",
      })),
      gNode("play", "anim.actor.playSlotAnimation", 480, 0, {
        "default:animation": animation,
        "default:slotName": ROBOT_SLOT,
        "default:blendInTime": 0,
        "default:blendOutTime": 0,
      }),
      printString("report", 780, 0, `FT_2D script played Jump on ${mascot.name}'s ${ROBOT_SLOT} slot`),
      gNode("layer-grade", "scene-layer.registerPostProcess", 240, -180, { "default:material": layerGrade }),
    ],
    edges: [
      gWire("begin", "execOut", "layer-grade", "execIn"),
      gWire("layer-grade", "execOut", "play", "execIn"),
      gWire("mascot-graph", "component", "play", "target"),
      gWire("play", "onCompleted", "report", "execIn"),
    ],
  });
}

/** Transition whose rule is `Exit Time Reached(exitTime) → Enter State`. */
function exitTimeTransition(
  id: string,
  fromStateId: string,
  toStateId: string,
  blendSeconds: number,
  exitTime: number,
): AnimTransition {
  const ruleGraph: SerializedGraph = createDefaultTransitionRuleGraph();
  ruleGraph.nodes.push({
    id: "exit-time",
    type: ANIM_EXIT_TIME_REACHED_TYPE,
    position: { x: 80, y: 40 },
    data: { title: "Exit Time Reached", exitTime },
  });
  ruleGraph.edges.push({
    id: "e-exit-time-enter",
    source: "exit-time",
    sourceHandle: "value",
    target: ANIM_RULE_ENTER_NODE_ID,
    targetHandle: "value",
  });
  return {
    id,
    fromStateId,
    toStateId,
    blendSeconds,
    priority: 0,
    ruleGraph,
    sourceHandle: "right-out",
    targetHandle: "left-in",
  };
}

// ---------------------------------------------------------------------------
// Tilesets and Tilemap

/** Terrain cells of the Kenney tilesheet (row 0 is the top of the image). */
const CELL = {
  crate: cell(0, 0),
  crateCross: cell(1, 0),
  crateSlash: cell(2, 0),
  grassBlock: cell(3, 2),
  dirt: cell(5, 2),
  dirtBlock: cell(6, 2),
  islandLeft: cell(7, 2),
  islandRight: cell(8, 2),
  /** Dirt with a grass corner at the top right: the fill left of a `\` slope. */
  grassCornerRight: cell(11, 2),
  /** Dirt with a grass corner at the top left: the fill right of a `/` slope. */
  grassCornerLeft: cell(12, 2),
  ledge: cell(0, 3),
  ledgeLeft: cell(1, 3),
  ledgeMid: cell(2, 3),
  ledgeRight: cell(3, 3),
  slopeDown: cell(4, 3),
  slopeUp: cell(5, 3),
  grassLeft: cell(6, 3),
  grass: cell(7, 3),
  grassRight: cell(8, 3),
  lockOrange: cell(4, 4),
  lockYellow: cell(5, 4),
  cloud: cell(10, 7),
  snow: cell(11, 7),
  /** Snow corner at the top right: the fill left of a `\` snow slope. */
  snowCornerRight: cell(4, 8),
  /** Snow corner at the top left: the fill right of a `/` snow slope. */
  snowCornerLeft: cell(5, 8),
  snowSlopeDown: cell(10, 8),
  snowSlopeUp: cell(11, 8),
} as const;

/** Decor cells of the same sheet, painted through the second Tileset. */
const DECOR = {
  bush: cell(7, 0),
  tuft: cell(4, 2),
  mushroom: cell(6, 4),
  signExit: cell(6, 7),
  signLeft: cell(7, 7),
  signRight: cell(8, 7),
  torch: cell(12, 10),
  torchFlicker: cell(0, 11),
  torchUnlit: cell(1, 11),
  water: cell(2, 11),
  waterTop: cell(3, 11),
  waterTopLow: cell(4, 11),
} as const;

/** Tileset flags (free-form game data bits). */
const FLAG_SOLID = 1;
const FLAG_RAMP = 2;
const FLAG_ANIMATED = 4;
/** Thin top-edge platform (one-way in game logic; the chain itself is two-sided). */
const FLAG_PLATFORM = 8;
const FLAG_LIQUID = 16;
const FLAG_DECOR = 32;

/** Ramp steps from the ground (row 1 top) to the plateau (row 3 top). */
const RAMP_STEPS = 2;

/** Backdrop clouds (x, y in tiles). */
const CLOUDS: ReadonlyArray<readonly [number, number]> = [
  [2, 7],
  [6, 8],
  [10, 7],
  [13, 8],
];

/**
 * Tilesets (terrain: full, chain slope, one-way platform and animated switch
 * tiles plus Grass and Ledge autotile terrains; decor: animated water and
 * torch tiles, both on the 13 × 12 Kenney sheet) and the Tilemap: Backdrop
 * (Background, parallax 0.5, no collision), Ground (collision) and Decor
 * (Foreground, second Tileset) layers painted chunk by chunk, then terrain
 * brush strokes for the ledge and a backdrop island; and the unbounded Sky
 * Island map (`buildSkyIsland`).
 */
async function buildTilemap(ctx: FeatureTestContext): Promise<{
  tilemap: string; skyIsland: string;
  /** Both maps and their Tilesets by guid, for the NavMesh bake. */
  tilemaps: ReadonlyMap<string, TilemapPayload>; tilesets: ReadonlyMap<string, TilesetPayload>;
}> {
  const tileset = terrainTileset(ctx);
  const tilesGuid = (await ctx.createAsset("Tileset", FOLDER, NAMES.tiles, { payload: payload(tileset) })).guid;
  const decorTileset = decorAtlasTileset(ctx);
  const decorTilesGuid = (await ctx.createAsset("Tileset", FOLDER, NAMES.decorTiles, { payload: payload(decorTileset) }))
    .guid;

  let map: TilemapPayload = {
    ...createDefaultTilemapPayload(),
    tileWidth: TILE_PX,
    tileHeight: TILE_PX,
    width: MAP_W,
    height: MAP_H,
    chunkSize: CHUNK,
    layers: [],
  };
  const known = new Map([
    [tilesGuid, tileset],
    [decorTilesGuid, decorTileset],
  ]);
  map = addTilemapTileset(map, tilesGuid, tileset, known);
  map = addTilemapTileset(map, decorTilesGuid, decorTileset, known);
  const firstGid = (guid: string) => {
    const ref = map.tilesets.find((entry) => entry.guid === guid);
    if (!ref) throw new Error("FeatureTest Tilemap lost a Tileset reference.");
    return ref.firstGid;
  };
  const tile = (local: number) => encodeTileGid(firstGid(tilesGuid), local);
  const decorTile = (local: number) => encodeTileGid(firstGid(decorTilesGuid), local);

  // Backdrop: three snowy peaks standing on the ground line, and clouds.
  const backdrop = new TileCanvas(MAP_W, MAP_H);
  paintMountain(backdrop, -1, 2, 3, tile);
  paintMountain(backdrop, 5, 2, 4, tile);
  paintMountain(backdrop, 12, 4, 3, tile);
  for (const [x, y] of CLOUDS) backdrop.set(x, y, tile(CELL.cloud));

  // Ground: dirt with a grass top (surface at row 1), a left cliff, a pool, crates,
  // a two-step ramp to the right plateau, a floating ledge and switch blocks.
  const ground = new TileCanvas(MAP_W, MAP_H);
  ground.fill(0, 0, MAP_W - 1, 0, tile(CELL.dirt));
  ground.fill(0, 1, 0, 2, tile(CELL.dirt));
  ground.set(0, 3, tile(CELL.grassRight));
  ground.fill(1, 1, 6, 1, tile(CELL.grass));
  ground.set(7, 1, tile(CELL.grassRight));
  ground.set(10, 1, tile(CELL.grassLeft));
  ground.set(5, 2, tile(CELL.crate));
  // Physics Only: it merges with the crate beside it for physics but casts no 2D shadow.
  ground.set(6, 2, tile(CELL.crateSlash));
  for (let step = 0; step < RAMP_STEPS; step++) {
    const x = 11 + step;
    const y = 2 + step;
    ground.set(x, y, tile(CELL.slopeUp));
    ground.set(x, y - 1, tile(CELL.grassCornerLeft));
    ground.fill(x, 1, x, y - 2, tile(CELL.dirt));
  }
  ground.fill(13, 1, MAP_W - 1, 2, tile(CELL.dirt));
  ground.fill(13, 3, MAP_W - 1, 3, tile(CELL.grass));
  // Opposite phases, so the pair swaps orange and yellow.
  ground.set(9, 4, tile(CELL.lockOrange));
  ground.set(10, 4, tile(CELL.lockYellow));

  // Decor (second Tileset): the pool's animated water and torches draw over the robots.
  const decor = new TileCanvas(MAP_W, MAP_H);
  decor.fill(8, 1, 9, 1, decorTile(DECOR.waterTop));
  decor.set(1, 2, decorTile(DECOR.signRight));
  decor.set(2, 2, decorTile(DECOR.bush));
  decor.set(3, 2, decorTile(DECOR.tuft));
  decor.set(4, 2, decorTile(DECOR.mushroom));
  decor.set(7, 2, decorTile(DECOR.torch));
  decor.set(10, 2, decorTile(DECOR.tuft));
  decor.set(13, 4, decorTile(DECOR.torch));
  decor.set(15, 4, decorTile(DECOR.signExit));

  map = {
    ...map,
    layers: [
      {
        ...createTilemapLayer("backdrop", "Backdrop"),
        collision: false,
        sortingLayer: "Background",
        parallax: { x: 0.5, y: 1 },
        chunks: backdrop.chunks(CHUNK),
      },
      { ...createTilemapLayer("ground", "Ground"), collision: true, sortingLayer: "Default", chunks: ground.chunks(CHUNK) },
      {
        ...createTilemapLayer("decor", "Decor"),
        collision: false,
        sortingLayer: "Foreground",
        orderInLayer: 1,
        chunks: decor.chunks(CHUNK),
      },
    ],
  };

  // Terrain brush strokes through the Tilemap editor's paint path: the floating
  // ledge resolves to its left, middle and right pieces (Ledge, 4-side), and a
  // stepped island in the backdrop gets a grass top, an inner corner and fill
  // (Grass, 8-neighbour blob). Each stroke also re-resolves the cells it touches.
  const terrainStroke = (
    layerId: string,
    terrainId: string,
    tool: "brush" | "rect",
    start: { x: number; y: number },
    end: { x: number; y: number },
  ) => {
    const next = applyTilemapPaint(
      map,
      { tool, layerId, tileId: 0, start, end, terrain: { guid: tilesGuid, terrainId } },
      undefined,
      known,
    );
    if (next === map) throw new Error(`FeatureTest ${terrainId} terrain stroke painted nothing.`);
    map = next;
  };
  terrainStroke("ground", "ledge", "brush", { x: 2, y: 4 }, { x: 4, y: 4 });
  terrainStroke("backdrop", "grass", "rect", { x: 3, y: 5 }, { x: 5, y: 6 });
  terrainStroke("backdrop", "grass", "brush", { x: 4, y: 7 }, { x: 5, y: 7 });
  const tilemap = (
    await ctx.createAsset("Tilemap", FOLDER, NAMES.worldMap, { payload: payload(normalizeTilemapPayload(map)) })
  ).guid;
  const island = await buildSkyIsland(ctx, tilesGuid, tileset);
  return { tilemap, skyIsland: island.guid, tilemaps: new Map([[tilemap, map], [island.guid, island.map]]), tilesets: known };
}

/**
 * `FT_2DSkyIsland`: an unbounded Tilemap of cells at columns -2..0, rows
 * -1..0 (four chunks, three at negative chunk coordinates), painted with one Grass rect
 * stroke (an unbounded map has no outside to join, so every edge resolves
 * open), its pivot moved by **Center Pivot** to the painted centre, map point
 * (-0.5, 0). Collision on: a static body nothing falls onto.
 */
async function buildSkyIsland(ctx: FeatureTestContext, tilesGuid: string, tileset: TilesetPayload): Promise<{ guid: string; map: TilemapPayload }> {
  const known = new Map([[tilesGuid, tileset]]);
  let island: TilemapPayload = setTilemapUnbounded({
    ...createDefaultTilemapPayload(),
    tileWidth: TILE_PX,
    tileHeight: TILE_PX,
    chunkSize: CHUNK,
    layers: [{ ...createTilemapLayer("island", "Island"), collision: true }],
  }, true);
  island = addTilemapTileset(island, tilesGuid, tileset, known);
  island = applyTilemapPaint(
    island,
    { tool: "rect", layerId: "island", tileId: 0, start: { x: -2, y: -1 }, end: { x: 0, y: 0 }, terrain: { guid: tilesGuid, terrainId: "grass" } },
    undefined,
    known,
  );
  island = centerTilemapPivot(island);
  if (!island.unbounded || island.layers[0]!.chunks.length !== 4) {
    throw new Error("FeatureTest Sky Island lost its negative chunks.");
  }
  const { guid } = await ctx.createAsset("Tilemap", FOLDER, NAMES.skyIsland, { payload: payload(normalizeTilemapPayload(island)) });
  return { guid, map: island };
}

/** The Kenney sheet as an empty 128 px grid; atlas size equals the Texture. */
function platformerAtlas(ctx: FeatureTestContext): TilesetPayload {
  const textureGuid = requireRef(ctx.assets.textures.platformerTiles, "the Kenney platformer tilesheet Texture");
  const size = textureSize(ctx, textureGuid, "Kenney platformer tilesheet Texture");
  const base = ensureTilesetTiles(
    normalizeTilesetPayload({
      textureGuid,
      atlasWidth: size.width,
      atlasHeight: size.height,
      tileWidth: TILE_PX,
      tileHeight: TILE_PX,
      margin: 0,
      spacing: 0,
    }),
  );
  if (tilesetAtlasColumns(base) !== ATLAS_COLUMNS || tilesetAtlasRows(base) !== ATLAS_ROWS) {
    throw new Error("FeatureTest expects the 1664 × 1536 Kenney platformer tilesheet for the 2D Tilesets.");
  }
  return base;
}

/** Tile metadata by id; untouched cells keep the empty defaults. */
function withTileData(
  base: TilesetPayload,
  data: ReadonlyMap<number, Partial<TilesetTile>>,
  terrains: TilesetTerrain[] = [],
): TilesetPayload {
  const tiles = base.tiles.map((entry): TilesetTile => ({ ...entry, ...data.get(entry.id), id: entry.id }));
  return normalizeTilesetPayload({ ...base, tiles, terrains });
}

/**
 * Autotile terrains on the sheet's grass and ledge cells. The sheet has no
 * bottom or side edges and no outer corners below the top row, so Grass relies
 * on closest-match resolution; Ledge has every horizontal 4-side piece.
 */
const TERRAINS: TilesetTerrain[] = [
  { id: "grass", name: "Grass", style: "blob" },
  { id: "ledge", name: "Ledge", style: "sides" },
];
const GRASS_TERRAIN: ReadonlyArray<readonly [number, number]> = [
  [CELL.grassBlock, 0],
  [CELL.islandLeft, TERRAIN_E],
  [CELL.islandRight, TERRAIN_W],
  [CELL.grassLeft, TERRAIN_E | TERRAIN_SE | TERRAIN_S],
  [CELL.grass, TERRAIN_E | TERRAIN_SE | TERRAIN_S | TERRAIN_SW | TERRAIN_W],
  [CELL.grassRight, TERRAIN_S | TERRAIN_SW | TERRAIN_W],
  [CELL.dirt, TERRAIN_ALL],
  [CELL.grassCornerRight, TERRAIN_ALL & ~TERRAIN_NE],
  [CELL.grassCornerLeft, TERRAIN_ALL & ~TERRAIN_NW],
];
const LEDGE_TERRAIN: ReadonlyArray<readonly [number, number]> = [
  [CELL.ledge, 0],
  [CELL.ledgeLeft, TERRAIN_E],
  [CELL.ledgeMid, TERRAIN_E | TERRAIN_W],
  [CELL.ledgeRight, TERRAIN_W],
];

/**
 * Terrain: full-cell boxes for dirt, grass tops, crates and switch blocks
 * (the slashed crate blocks Physics Only, so it casts no 2D shadow); chain
 * diagonals for the grass slopes; top-edge chains for the thin ledge pieces;
 * two lock blocks that swap colors (animated, still solid); and the Grass
 * (8-neighbour blob) and Ledge (4-side) autotile terrains. Shapes are in tile
 * units with Y down from the top edge.
 */
function terrainTileset(ctx: FeatureTestContext): TilesetPayload {
  const data = new Map<number, Partial<TilesetTile>>();
  const solid = [
    CELL.crate,
    CELL.crateCross,
    CELL.grassBlock,
    CELL.dirt,
    CELL.dirtBlock,
    CELL.islandLeft,
    CELL.islandRight,
    CELL.grassCornerRight,
    CELL.grassCornerLeft,
    CELL.grassLeft,
    CELL.grass,
    CELL.grassRight,
  ];
  const chain = (points: Array<{ x: number; y: number }>): Collision2D => [{ kind: "chain", points, loop: false, blocks: "physicsAndLight" }];
  for (const id of solid) data.set(id, { collision: [fullCollision2DBox()], flags: FLAG_SOLID });
  data.set(CELL.crateSlash, { collision: [fullCollision2DBox("physics")], flags: FLAG_SOLID });
  data.set(CELL.slopeUp, { collision: chain([{ x: 0, y: 1 }, { x: 1, y: 0 }]), flags: FLAG_RAMP });
  data.set(CELL.slopeDown, { collision: chain([{ x: 0, y: 0 }, { x: 1, y: 1 }]), flags: FLAG_RAMP });
  for (const id of [CELL.ledge, CELL.ledgeLeft, CELL.ledgeMid, CELL.ledgeRight]) {
    data.set(id, { collision: chain([{ x: 0, y: 0 }, { x: 1, y: 0 }]), flags: FLAG_PLATFORM });
  }
  const lock = (from: number, to: number): Partial<TilesetTile> => ({
    collision: [fullCollision2DBox()],
    flags: FLAG_SOLID | FLAG_ANIMATED,
    animation: [from, to],
    animationFrameDurationMs: 450,
  });
  data.set(CELL.lockOrange, lock(CELL.lockOrange, CELL.lockYellow));
  data.set(CELL.lockYellow, lock(CELL.lockYellow, CELL.lockOrange));
  for (const [terrain, members] of [["grass", GRASS_TERRAIN], ["ledge", LEDGE_TERRAIN]] as const) {
    for (const [id, mask] of members) data.set(id, { ...data.get(id), terrain: { id: terrain, mask } });
  }
  return withTileData(platformerAtlas(ctx), data, TERRAINS);
}

/**
 * Decor (second Tileset on the same sheet, drawn as `:a1` chunk meshes): the
 * water surface bobs between its high and low cells, the torch flickers, and
 * plants, signs and torches carry the decor flag. The bush (a polygon mound)
 * and the mushroom (a circle cap) block Light Only, so they shadow 2D lights
 * on the Decor layer, whose Collision is off; nothing else has collision.
 */
function decorAtlasTileset(ctx: FeatureTestContext): TilesetPayload {
  const data = new Map<number, Partial<TilesetTile>>();
  for (const id of [DECOR.tuft, DECOR.signExit, DECOR.signLeft, DECOR.signRight, DECOR.torchUnlit]) {
    data.set(id, { flags: FLAG_DECOR });
  }
  data.set(DECOR.bush, {
    flags: FLAG_DECOR,
    collision: [{
      kind: "polygon",
      points: [{ x: 0.1, y: 1 }, { x: 0.2, y: 0.55 }, { x: 0.5, y: 0.35 }, { x: 0.8, y: 0.55 }, { x: 0.9, y: 1 }],
      blocks: "light",
    }],
  });
  data.set(DECOR.mushroom, { flags: FLAG_DECOR, collision: [{ kind: "circle", x: 0.5, y: 0.55, radius: 0.22, blocks: "light" }] });
  data.set(DECOR.torch, {
    flags: FLAG_DECOR | FLAG_ANIMATED,
    animation: [DECOR.torch, DECOR.torchFlicker],
    animationFrameDurationMs: 160,
  });
  data.set(DECOR.torchFlicker, { flags: FLAG_DECOR });
  data.set(DECOR.water, { flags: FLAG_LIQUID });
  data.set(DECOR.waterTop, {
    flags: FLAG_LIQUID | FLAG_ANIMATED,
    animation: [DECOR.waterTop, DECOR.waterTopLow],
    animationFrameDurationMs: 420,
  });
  data.set(DECOR.waterTopLow, { flags: FLAG_LIQUID });
  return withTileData(platformerAtlas(ctx), data);
}

/**
 * Snow mountain whose base row is `y0`: `/` and `\` slopes rise `height` rows
 * to a two-tile peak; inner corners continue each slope's snow band.
 */
function paintMountain(
  canvas: TileCanvas,
  x0: number,
  y0: number,
  height: number,
  tile: (local: number) => number,
): void {
  const last = x0 + 2 * height - 1;
  for (let step = 0; step < height; step++) {
    const y = y0 + step;
    const left = x0 + step;
    const right = last - step;
    canvas.set(left, y, tile(CELL.snowSlopeUp));
    canvas.set(right, y, tile(CELL.snowSlopeDown));
    for (let x = left + 1; x < right; x++) {
      const id = x === left + 1 ? CELL.snowCornerLeft : x === right - 1 ? CELL.snowCornerRight : CELL.snow;
      canvas.set(x, y, tile(id));
    }
  }
}

/** Dense layer grid (+Y up, origin bottom-left) converted to sparse chunks once. */
class TileCanvas {
  private readonly width: number;
  private readonly height: number;
  private readonly cells: number[];

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.cells = new Array<number>(width * height).fill(0);
  }

  /** Paint a rectangle; cells outside the map are skipped. */
  fill(x0: number, y0: number, x1: number, y1: number, gid: number | ((x: number, y: number) => number)): void {
    for (let y = Math.max(0, y0); y <= Math.min(this.height - 1, y1); y++) {
      for (let x = Math.max(0, x0); x <= Math.min(this.width - 1, x1); x++) {
        this.cells[y * this.width + x] = typeof gid === "number" ? gid : gid(x, y);
      }
    }
  }

  set(x: number, y: number, gid: number): void {
    this.fill(x, y, x, y, gid);
  }

  /** Chunks with `chunkSize²` global GIDs; empty chunks are omitted. */
  chunks(chunkSize: number): TilemapChunk[] {
    const chunks: TilemapChunk[] = [];
    for (let cy = 0; cy * chunkSize < this.height; cy++) {
      for (let cx = 0; cx * chunkSize < this.width; cx++) {
        const tiles = emptyChunkTiles(chunkSize);
        let used = false;
        for (let ly = 0; ly < chunkSize; ly++) {
          for (let lx = 0; lx < chunkSize; lx++) {
            const x = cx * chunkSize + lx;
            const y = cy * chunkSize + ly;
            if (x >= this.width || y >= this.height) continue;
            const gid = this.cells[y * this.width + x] ?? 0;
            if (gid <= 0) continue;
            tiles[localIndex(lx, ly, chunkSize)] = gid;
            used = true;
          }
        }
        if (used) chunks.push({ cx, cy, tiles });
      }
    }
    return chunks;
  }
}

// ---------------------------------------------------------------------------
// FT_2D scene

/** World x of a tile column's center. */
function tileCenterX(column: number): number {
  return MAP_ORIGIN[0] + (column + 0.5) * TILE;
}

/** World y of a tile row's bottom edge (the top of the row below). */
function tileBottomY(row: number): number {
  return MAP_ORIGIN[1] + row * TILE;
}

/**
 * The Scene Camera Manager on `FT_2D`'s Begin Play: the Scene starts on its
 * Layer Camera, so Get Camera Actor and Get Camera Component are None and its
 * Layer Camera is unzoomed; Possess Camera with None keeps it there.
 */
async function saveCameraProbe(ctx: FeatureTestContext) {
  const managerVariable = (id: string, propertyKey: string, x: number, y: number) => {
    const variable = engineScriptApiFor("SceneCameraManager")?.variables?.find((entry) => entry.propertyKey === propertyKey);
    if (!variable) throw new Error(`SceneCameraManager has no ${propertyKey} variable.`);
    return gNode(id, "variables.get", x, y, {
      variableName: variable.name, variableId: `engine:SceneCameraManager:var:${propertyKey}`, scope: "member",
      typeId: variable.typeId, typeClassId: variable.typeClassId, classId: "SceneCameraManager", propertyKey, getOnly: true,
    });
  };
  const graph = classGraph({
    actorDefaults: { eventTick: "disabled" },
    nodes: [
      gNode("begin", "flow.event.beginPlay", 0, 0),
      gNode("manager", "camera.getSceneCameraManager", 0, 200),
      managerVariable("camera-actor", "cameraActor", 240, 200),
      managerVariable("camera-component", "cameraComponent", 240, 320),
      managerVariable("layer-camera", "layerCamera", 240, 440),
      gNode("actor-valid", "actor.isValid", 480, 200),
      gNode("component-valid", "actor.isValid", 480, 320),
      gNode("no-actor", "boolean.not", 680, 200),
      gNode("no-component", "boolean.not", 680, 320),
      gNode("zoom", "variables.get", 480, 440, {
        variableName: "Camera Zoom", variableId: "engine:LayerCamera:var:zoom", scope: "member",
        typeId: "float", classId: "LayerCamera", propertyKey: "zoom",
      }),
      gNode("unzoomed", "math.equals", 680, 440, { "default:b": 1 }),
      gNode("check-actor", "debug.assert", 240, 0, { "default:message": "FT_2D did not start on its Layer Camera" }),
      gNode("check-component", "debug.assert", 480, 0, { "default:message": "Get Camera Component is not None on the Layer Camera" }),
      gNode("check-zoom", "debug.assert", 720, 0, { "default:message": "FT_2D's Layer Camera did not start at zoom 1" }),
      gNode("possess-none", "camera.possess", 960, 0),
      // The Tilemap nodes on the first Tilemap (FT_2DMap): cell (2, 1)'s centre maps back to that cell, and Set Tile
      // writing back the Ground grass tile Get Tile read there succeeds (the cells do not change).
      gNode("tiles", "component.getFirstOfType", 960, 600, { "default:classId": "TilemapComponent" }),
      gNode("cell-centre", "tilemap.tileToWorld", 1200, 600, { "default:x": 2, "default:y": 1 }),
      gNode("cell-back", "tilemap.worldToTile", 1440, 600),
      gNode("check-cell", "debug.assertEqual", 1200, 0, { "default:expected": 2, "default:message": "World to Tile did not map Tile to World's centre back to its cell" }),
      gNode("read-tile", "tilemap.getTile", 1440, 800, { "default:layer": "Ground", "default:x": 2, "default:y": 1 }),
      gNode("write-tile", "tilemap.setTile", 1440, 0, { "default:layer": "Ground", "default:x": 2, "default:y": 1 }),
      gNode("check-tile", "debug.assertEqual", 1680, 0, { "default:message": "Set Tile of the tile Get Tile read did not succeed exactly when the cell held one" }),
    ],
    edges: [
      ...gChain("begin", "check-actor", "check-component", "check-zoom", "possess-none", "check-cell", "write-tile", "check-tile"),
      ...["cell-centre", "cell-back", "read-tile", "write-tile"].map((target) => gWire("tiles", "out", target, "target")),
      gWire("cell-centre", "location", "cell-back", "location"),
      gWire("cell-back", "x", "check-cell", "actual"),
      gWire("read-tile", "tileset", "write-tile", "tileset"),
      gWire("read-tile", "tileId", "write-tile", "tileId"),
      gWire("write-tile", "success", "check-tile", "actual"),
      gWire("read-tile", "hasTile", "check-tile", "expected"),
      ...["camera-actor", "camera-component", "layer-camera"].map((target) => gWire("manager", "out", target, "target")),
      gWire("camera-actor", "value", "actor-valid", "target"),
      gWire("camera-component", "value", "component-valid", "target"),
      gWire("actor-valid", "out", "no-actor", "in"),
      gWire("component-valid", "out", "no-component", "in"),
      gWire("no-actor", "out", "check-actor", "condition"),
      gWire("no-component", "out", "check-component", "condition"),
      gWire("layer-camera", "value", "zoom", "target"),
      gWire("zoom", "value", "unzoomed", "a"),
      gWire("unzoomed", "out", "check-zoom", "condition"),
      // A wired None returns the view to (here: keeps it on) the Layer Camera.
      gWire("camera-actor", "value", "possess-none", "target"),
    ],
  });
  return ctx.saveClass({ folder: FOLDER, name: NAMES.cameraProbe, parentClass: "Actor", graph });
}

/** How far `FT_2DOrbitLight` holds its light from the actor it turns about. */
const ORBIT_LIGHT_REACH = 220;

/**
 * `FT_2DOrbitLight`: a shadow-casting Point 2D Light held `ORBIT_LIGHT_REACH` out along the actor's +X, which Tick turns
 * about Z at Spin Rate degrees a second, so the light circles the actor and its shadows are drawn again every frame.
 */
async function saveOrbitLight(ctx: FeatureTestContext): Promise<{ classId: string; components: SerializedComponent[] }> {
  const spinRate = varMember("ft-2d-var-spin-rate", "SpinRate", "float", 40, { category: "Orbit" });
  const components = [
    comp("prefab-light", "Light2DComponent", {
      ...parseLight2DProperties({ lightKind: "point", color: [0.6, 1, 0.75], intensity: 1.3, radius: 400, innerRadius: 30 }),
    }, tf([ORBIT_LIGHT_REACH, 0, 0])),
  ];
  const graph = classGraph({
    members: [spinRate],
    components,
    nodes: [
      gNode("tick", "flow.event.tick", 0, 0),
      getVar("get-spin-rate", spinRate, 0, 160),
      gNode("degrees", "math.mul", 240, 120),
      gNode("roll", "struct.makeRotator", 460, 120, { "default:pitch": 0, "default:yaw": 0 }),
      gNode("self", "actor.getSelf", 240, 300),
      gNode("current", "transform.getRotation", 460, 300),
      gNode("combine", "rotator.combine", 700, 200),
      gNode("turn", "transform.setRotation", 940, 0),
    ],
    edges: [
      gExec("tick", "turn"),
      gWire("tick", "deltaSeconds", "degrees", "a"),
      gWire("get-spin-rate", "value", "degrees", "b"),
      gWire("degrees", "out", "roll", "roll"),
      gWire("self", "out", "current", "target"),
      gWire("self", "out", "turn", "target"),
      gWire("current", "out", "combine", "a"),
      gWire("roll", "out", "combine", "b"),
      gWire("combine", "out", "turn", "rotation"),
    ],
  });
  const { classId } = await ctx.saveClass({ folder: FOLDER, name: NAMES.orbitLight, parentClass: "Actor", graph });
  return { classId, components };
}

/**
 * `FT_2DNavScout`: its Begin Play moves it to the far side of the Sky Island, and On Finished asserts the move's Result.
 * The straight line crosses the island, so it arrives only by the NavMesh's way round.
 */
async function saveNavScout(ctx: FeatureTestContext) {
  const [x, y] = NAV_SCOUT_ROUTE.to;
  const graph = classGraph({
    actorDefaults: { eventTick: "disabled" },
    nodes: [
      gNode("begin", "flow.event.beginPlay", 0, 0),
      gNode("move", "navigation.moveTo", 240, 0, { "default:destination": { x, y, z: 0 } }),
      gNode("check-result", "debug.assertEqual", 560, 0, {
        "default:expected": "Success", "default:message": "The Nav Scout did not reach the far side of the Sky Island",
      }),
      printString("report", 880, 0, "FT_2D Nav Scout flew round the Sky Island"),
    ],
    edges: [
      gExec("begin", "move"),
      gWire("move", "onFinished", "check-result", "execIn"),
      gWire("move", "result", "check-result", "actual"),
      gExec("check-result", "report"),
    ],
  });
  return ctx.saveClass({ folder: FOLDER, name: NAMES.navScout, parentClass: "Actor", graph });
}

/** The robot pose no Sprite asset shows (only Sprite Animation frames do), which Convert to Sprite shows whole. */
const TEXTURE_SPRITE_FRAME: RobotFrame = "walk3";

/**
 * A robot placed with the Idle Sprite whose Begin Play shows the Walk 3 robot Texture instead: Convert to Sprite turns
 * the Texture into a Sprite value and Set Sprite sets it on its own Sprite component (no Sprite asset is made), then
 * Get Sprite reads it back. The Texture literal loads with the Class, so the switch applies at once.
 */
async function saveTextureSprite(ctx: FeatureTestContext, sprites: SpriteGuids): Promise<{ classId: string; components: SerializedComponent[] }> {
  const texture = robotTexture(ctx, TEXTURE_SPRITE_FRAME);
  const spriteVariable = engineScriptApiFor("SpriteComponent")?.variables?.find((entry) => entry.propertyKey === "assetGuid");
  if (!spriteVariable) throw new Error("SpriteComponent has no Sprite variable.");
  const spriteNode = (id: string, access: "get" | "set", x: number, y: number) =>
    gNode(id, access === "get" ? "variables.get" : "variables.set", x, y, {
      variableName: spriteVariable.name, variableId: `engine:SpriteComponent:var:${spriteVariable.propertyKey}`, scope: "member",
      typeId: spriteVariable.typeId, typeClassId: spriteVariable.typeClassId, classId: "SpriteComponent", propertyKey: spriteVariable.propertyKey,
    });
  const components = [sprite("prefab-texture-sprite", sprites.robotIdle, CHARACTERS, 200)];
  const graph = classGraph({
    members: [],
    components,
    nodes: [
      gNode("begin", "flow.event.beginPlay", 0, 0),
      gNode("own-sprite", "component.getNamed", 0, 320, { componentClassId: "SpriteComponent", implicitSelf: true }),
      gNode("convert", "render.convertToSprite", 0, 480, { "default:texture": texture }),
      spriteNode("set-sprite", "set", 440, 0),
      spriteNode("get-sprite", "get", 440, 340),
      gNode("convert-expected", "render.convertToSprite", 440, 480, { "default:texture": texture }),
      gNode("check-sprite", "debug.assertEqual", 880, 0, {
        "default:message": "Get Sprite did not read back the Texture Convert to Sprite gave Set Sprite",
      }),
      // Its Sprite also takes a warm Tint and faces left (Flip X), which Get Sprite Flip reads back.
      gNode("set-tint", "sprite.setTint", 1320, 0, { "default:tint": { x: 1, y: 0.85, z: 0.6, w: 1 } }),
      gNode("set-flip", "sprite.setFlip", 1760, 0, { "default:flipX": true }),
      gNode("get-flip", "sprite.getFlip", 1760, 340),
      gNode("check-flip", "debug.assert", 2200, 0, { "default:message": "Get Sprite Flip did not read back the Flip X Set Sprite Flip gave" }),
      printString("report", 2640, 0, `FT_2D Texture Sprite shows the robot ${TEXTURE_SPRITE_FRAME} Texture through Convert to Sprite`),
    ],
    edges: [
      gWire("begin", "execOut", "set-sprite", "execIn"),
      gWire("set-sprite", "execOut", "check-sprite", "execIn"),
      gWire("check-sprite", "execOut", "set-tint", "execIn"),
      gWire("set-tint", "execOut", "set-flip", "execIn"),
      gWire("set-flip", "execOut", "check-flip", "execIn"),
      gWire("check-flip", "execOut", "report", "execIn"),
      gWire("own-sprite", "out", "set-tint", "target"),
      gWire("own-sprite", "out", "set-flip", "target"),
      gWire("own-sprite", "out", "get-flip", "target"),
      gWire("get-flip", "flipX", "check-flip", "condition"),
      gWire("own-sprite", "out", "set-sprite", "target"),
      gWire("own-sprite", "out", "get-sprite", "target"),
      gWire("convert", "sprite", "set-sprite", "value"),
      gWire("get-sprite", "value", "check-sprite", "actual"),
      gWire("convert-expected", "sprite", "check-sprite", "expected"),
    ],
  });
  const { classId } = await ctx.saveClass({ folder: FOLDER, name: NAMES.textureSprite, parentClass: "Actor", graph });
  return { classId, components };
}

/**
 * `FT_2D`: its Layer Camera framing the whole map over a sky clear color (no camera actor),
 * the Tilemap (Background), falling robot bodies (Characters) of every 2D
 * Collider shape, a chain funnel, a 2D hinge pendulum (Default), a Nav Agent
 * on a NavMesh of the 2D plane round the Sky Island, and two robots on the AnimationGraph: a UI-layer mascot on the left cliff and a
 * dynamic body on the plateau whose box follows each frame's collision rect.
 */
function buildScene(
  ctx: FeatureTestContext,
  refs: {
    sprites: SpriteGuids; graph: string; slotAnimation: string; torch: { classId: string; components: SerializedComponent[] }; tilemap: string; skyIsland: string; cameraProbe: string;
    orbitLight: { classId: string; components: SerializedComponent[] };
    textureSprite: { classId: string; components: SerializedComponent[] };
    navScout: string;
  },
): SerializedScene {
  const scene = createDefaultScene("2d");
  scene.name = FEATURE_TEST_TWO_D_SCENE_NAME;
  scene.settings = {
    ...scene.settings,
    physicsWorld: "2d",
    environmentColor: [...SKY_COLOR],
    // Play starts on the Scene's Layer Camera: the whole map, centred on the origin.
    defaultCameraActorId: null,
    cameraBounds2D: { width: MAP_W * TILE, height: MAP_H * TILE },
    cameraLocation2D: [0, 0],
    grid: { ...scene.settings.grid, tileSize: TILE },
  };
  scene.actors = scene.actors.filter((entry) => !entry.components.some((component) => component.classId === "CameraComponent"));
  scene.folders.push(...Object.values(FOLDERS).map((folder) => ({ ...folder, parentFolderId: null })));

  const add = (
    folder: keyof typeof FOLDERS,
    id: string,
    name: string,
    position: Vec3,
    components: SerializedComponent[],
    scale = 1,
  ) =>
    ctx.addActor(
      actor(id, name, tf(position, scale === 1 ? {} : { scale: [scale, scale, scale] }), components, {
        folderId: FOLDERS[folder].id,
      }),
      { scene },
    );

  ctx.addActor(actor("ft-2d-camera-probe", "Camera Probe", tf([0, 0, 0]), [], {
    folderId: FOLDERS.world.id, classId: refs.cameraProbe,
  }), { scene });
  add("world", "ft-2d-tilemap", "World Tilemap", [MAP_ORIGIN[0], MAP_ORIGIN[1], 0], [
    comp("ft-2d-tilemap-map", "TilemapComponent", { assetGuid: refs.tilemap, sortingLayer: "Background", orderInLayer: 0 }),
  ]);
  // The unbounded island's pivot (its painted centre) sits on the actor: half-size, above the
  // pool, between the falling body columns at -120 and 200, so nothing lands on it.
  add("world", "ft-2d-sky-island", "Sky Island", [40, 340, 0], [
    comp("ft-2d-sky-island-map", "TilemapComponent", { assetGuid: refs.skyIsland, sortingLayer: "Background", orderInLayer: 1 }),
  ], 0.5);
  // The 2D plane (X/Y) is the ground of this NavMesh, and the island's tiles are walls on it. The Scout's Nav Agent
  // flies round them; the falling robots do not touch it.
  add("navigation", "ft-2d-navmesh", "Sky NavMesh", [SKY_NAV_BOUNDS.min.x + 40, SKY_NAV_BOUNDS.max.y - 40, 0], [
    comp("ft-2d-navmesh-navmesh", "NavMeshComponent", {
      cellSize: 10,
      walkableRadius: 30,
      bakeBoundsEnabled: true,
      bakeBoundsMin: { ...SKY_NAV_BOUNDS.min, z: 0 },
      bakeBoundsMax: { ...SKY_NAV_BOUNDS.max, z: 0 },
    }, undefined, { physicsWorld: "2d" }),
  ]);
  ctx.addActor(actor("ft-2d-nav-scout", "Nav Scout", tf([...NAV_SCOUT_ROUTE.from, 0], { scale: [0.4, 0.4, 0.4] }), [
    sprite("ft-2d-nav-scout-sprite", refs.sprites.robotJump, CHARACTERS, 300),
    comp("ft-2d-nav-scout-agent", "NavAgentComponent", { radius: 30, height: 60, maxSpeed: 420, maxAcceleration: 2000 }),
  ], { folderId: FOLDERS.navigation.id, classId: refs.navScout }), { scene });
  // Floats over the crates, right of the ledge; robots sliding off the ledge end up in it.
  add("world", "ft-2d-funnel", "Chain Funnel", [tileCenterX(6), -120, 0], [
    rigidBody("ft-2d-funnel-body", "static"),
    collider(
      "ft-2d-funnel-collider",
      {
        kind: "chain",
        points: [
          { x: -130, y: 45 },
          { x: 0, y: 0 },
          { x: 130, y: 45 },
        ],
        loop: false,
      },
      // A floating funnel walls no NavMesh (Affects Navigation Never).
      { renderInGame: true, affectsNavigation: "never" },
    ),
  ]);

  BODY_ROWS.forEach((y, row) => {
    BODY_COLUMNS.forEach((x, column) => {
      const index = row * BODY_COLUMNS.length + column;
      const kind = BODY_KINDS[(row + column) % BODY_KINDS.length]!;
      const id = `ft-2d-body-${index + 1}`;
      add(
        "bodies",
        id,
        `${kind.title} Robot ${index + 1}`,
        [x, y, 0],
        [
          sprite(`${id}-sprite`, refs.sprites[kind.sprite], CHARACTERS, index),
          rigidBody(`${id}-body`, "dynamic", { mass: 1 }),
          collider(`${id}-collider`, kind.shape, { restitution: kind.restitution, ...(kind.blocks ? { blocks: kind.blocks } : {}) }, robotBodyOffset(kind)),
        ],
        BODY_SCALE,
      );
    });
  });

  // Feet on the left cliff top (row 3) and on the plateau (dropped 30 units).
  const robotHalfHeight = ROBOT_FRAME_PX.height / PPU / 2;
  // The mascot stays Unlit: full brightness in the 2D-lit scene, as a HUD-like figure.
  scene.script = robotSlotScript(
    { id: "ft-2d-anim-mascot", name: "Robot Mascot", graphComponentId: "ft-2d-anim-mascot-graph" },
    refs.slotAnimation,
    featureTestMaterialAssetGuid(ctx, "Material", FEATURE_TEST_MATERIAL_NAMES.layerGrade),
  );
  add("animation", "ft-2d-anim-mascot", "Robot Mascot", [tileCenterX(0), tileBottomY(4) + robotHalfHeight, 0], [
    sprite("ft-2d-anim-mascot-sprite", refs.sprites.robotIdle, "UI", 0, { shadingMode: "unlit" }),
    comp("ft-2d-anim-mascot-graph", "AnimationGraphComponent", { graphGuid: refs.graph }),
  ]);
  add("animation", "ft-2d-anim-body", "Walking Robot", [tileCenterX(14), tileBottomY(4) + robotHalfHeight + 30, 0], [
    sprite("ft-2d-anim-body-sprite", refs.sprites.robotIdle, CHARACTERS, 100),
    comp("ft-2d-anim-body-graph", "AnimationGraphComponent", { graphGuid: refs.graph }),
    rigidBody("ft-2d-anim-body-body", "dynamic", { mass: 1 }),
    collider("ft-2d-anim-body-collider", BODY_KINDS[0]!.shape),
  ]);
  // Placed showing the Idle Sprite; its Begin Play shows a robot Texture through Convert to Sprite and Set Sprite.
  ctx.addActor(actor("ft-2d-texture-sprite", "Texture Sprite Robot", tf([tileCenterX(1), tileBottomY(4) + robotHalfHeight, 0]),
    instanceComponents("ft-2d-texture-sprite", refs.textureSprite.components), {
      folderId: FOLDERS.animation.id, classId: refs.textureSprite.classId,
    }), { scene });
  // Z-Order 60,000 sits behind the Layer Camera (Z-Order 50,000) and every 2D view's old far plane: the fitted planes
  // still draw it, over the mascot it overlaps.
  add("animation", "ft-2d-high-z-order", "High Z-Order Robot", [tileCenterX(0) + TILE / 2, tileBottomY(4) + robotHalfHeight, depthFromZOrder(60_000)], [
    sprite("ft-2d-high-z-order-sprite", refs.sprites.robotIdle, "UI", 2, { shadingMode: "unlit" }),
  ]);
  // The torch graph's Sheet animation replaces the placeholder robot pose with a tilesheet cell on its first tick.
  ctx.addActor(actor("ft-2d-anim-torch", "Sheet Torch", tf([tileCenterX(2), tileBottomY(4) + TILE / 2, 0]),
    instanceComponents("ft-2d-anim-torch", refs.torch.components), { folderId: FOLDERS.animation.id, classId: refs.torch.classId }), { scene });

  // 2D lighting: a dim blue Global light keeps the map readable, a warm Point light glows around the sheet torch, a
  // cone lamp above the pendulum points down (+Y turned 180 degrees), and a green Point light circles the Sky Island,
  // its shadows redrawn as it moves. Their Shading Mode 2D Sprites and Tilemaps draw lit; the mascot is Unlit.
  ctx.addActor(light2D("ft-2d-light-ambient", "Ambient 2D Light", [0, 0, 0], {
    lightKind: "global", color: [0.7, 0.78, 1], intensity: 0.65,
  }), { scene });
  ctx.addActor(light2D("ft-2d-light-torch", "Torch 2D Light", [tileCenterX(2), tileBottomY(4) + TILE / 2, 0], {
    lightKind: "point", color: [1, 0.72, 0.38], intensity: 1.4, radius: 350, innerRadius: 40,
  }), { scene });
  ctx.addActor(light2D("ft-2d-light-lamp", "Lamp 2D Light", [790, 620, 0], {
    lightKind: "point", color: [0.75, 0.9, 1], intensity: 1.2, radius: 600, innerRadius: 100, outerAngle: 70, innerAngle: 40,
  }, [0, 0, 180]), { scene });
  // Turns about the Sky Island's pivot, so the island's shadow sweeps round it.
  ctx.addActor(actor("ft-2d-light-orbit", "Orbiting 2D Light", tf([40, 340, 0]), instanceComponents("ft-2d-light-orbit", refs.orbitLight.components), {
    folderId: FOLDERS.lights.id, classId: refs.orbitLight.classId,
  }), { scene });

  // Released horizontally above the plateau, the bob swings under the pivot without touching it or the walker.
  const pivot: Vec3 = [790, 360, 0];
  const length = 160;
  const bob = BODY_KINDS[1]!;
  add("pendulum", "ft-2d-pendulum-pivot", "Pendulum Pivot", pivot, [
    rigidBody("ft-2d-pendulum-pivot-body", "static"),
    collider("ft-2d-pendulum-pivot-collider", { kind: "circle", radius: 12 }, { renderInGame: true }),
  ]);
  add(
    "pendulum",
    "ft-2d-pendulum-bob",
    "Pendulum Bob",
    [pivot[0] - length, pivot[1], 0],
    [
      sprite("ft-2d-pendulum-bob-sprite", refs.sprites[bob.sprite], "Default", 0),
      rigidBody("ft-2d-pendulum-bob-body", "dynamic", { mass: 2 }),
      collider("ft-2d-pendulum-bob-collider", bob.shape, bob.blocks ? { blocks: bob.blocks } : {}, robotBodyOffset(bob)),
      // Anchors are actor-local and scale with the actor.
      hinge("ft-2d-pendulum-bob-hinge", "ft-2d-pendulum-pivot", { x: length / BOB_SCALE, y: 0, z: 0 }),
    ],
    BOB_SCALE,
  );
  return scene;
}

function sprite(id: string, assetGuid: string, sortingLayer: string, orderInLayer: number, extra: Record<string, unknown> = {}): SerializedComponent {
  return comp(id, "SpriteComponent", { assetGuid, sortingLayer, orderInLayer, ...extra });
}

function rigidBody(
  id: string,
  motionType: "static" | "dynamic" | "kinematic",
  extra: Record<string, unknown> = {},
): SerializedComponent {
  return comp(id, "RigidBodyComponent", { motionType, ...extra }, undefined, { physicsWorld: "2d" });
}

/**
 * 2D Collider, validated with the strict simulation parser so a bad shape
 * fails the scaffold. `offset` is actor-local (scaled with the actor).
 */
function collider(
  id: string,
  shape: Shape2D,
  extra: Record<string, unknown> = {},
  offset: { x: number; y: number } = { x: 0, y: 0 },
): SerializedComponent {
  const transform = offset.x === 0 && offset.y === 0 ? undefined : tf([offset.x, offset.y, 0]);
  const component = comp(id, "ColliderComponent", { shape, ...extra }, transform, { physicsWorld: "2d" });
  parseColliderProperties(component.properties, "2d");
  return component;
}

/** 2D hinge owned by body A; `anchorA` is A-local, `anchorB` sits on the target's origin. */
function hinge(id: string, targetActorId: string, anchorA: { x: number; y: number; z: number }): SerializedComponent {
  const component = comp(
    id,
    "PhysicsConstraintComponent",
    { kind: "hinge", targetActorId, anchorA, anchorB: { x: 0, y: 0, z: 0 } },
    undefined,
    { physicsWorld: "2d" },
  );
  parseConstraintProperties(component.properties, "2d");
  return component;
}

// ---------------------------------------------------------------------------
// Project settings

/** Merge the sorting layers FT_2D uses into the project list, keeping any existing order. */
function withTwoDSortingLayers(settings: ProjectSettings): ProjectSettings {
  const layers = [...settings.twoD.sortingLayers];
  let previous = -1;
  for (const name of FEATURE_TEST_TWO_D_SORTING_LAYERS) {
    const at = layers.indexOf(name);
    if (at >= 0) {
      previous = at;
      continue;
    }
    layers.splice(previous + 1, 0, name);
    previous += 1;
  }
  return { ...settings, twoD: { ...settings.twoD, sortingLayers: layers } };
}

// ---------------------------------------------------------------------------
// Helpers

/** 1-based platformer tile id of a 128 px cell (row 0 is the top of the atlas). */
function cell(column: number, row: number): number {
  return row * ATLAS_COLUMNS + column + 1;
}

function robotTexture(ctx: FeatureTestContext, frame: RobotFrame): string {
  return requireRef(ctx.assets.textures.robotFrames[frame], `the robot ${frame} Texture`);
}

/** Robot frame pixel size; the measured bounds assume the 96 × 128 Kenney source. */
function robotFrameSize(ctx: FeatureTestContext, frame: RobotFrame): { width: number; height: number } {
  const size = textureSize(ctx, robotTexture(ctx, frame), `robot ${frame} Texture`);
  if (size.width !== ROBOT_FRAME_PX.width || size.height !== ROBOT_FRAME_PX.height) {
    throw new Error("FeatureTest expects 96 × 128 Kenney robot frames for the 2D Sprites.");
  }
  return size;
}

/** One box over the normalized opaque bounds (y from the top) of a robot frame. */
function robotCollision(frame: RobotFrame, blocks: Collision2DBlocks = "physicsAndLight"): Collision2D {
  const [left, top, right, bottom] = ROBOT_BOUNDS[frame];
  const unit = (value: number, size: number) => Math.round((value / size) * 10_000) / 10_000;
  return [{
    kind: "box",
    x: unit(left, ROBOT_FRAME_PX.width),
    y: unit(top, ROBOT_FRAME_PX.height),
    width: unit(right - left, ROBOT_FRAME_PX.width),
    height: unit(bottom - top, ROBOT_FRAME_PX.height),
    blocks,
  }];
}

/**
 * Collider offset that centers a shape on its pose's opaque bounds (scale 1,
 * +Y up). Sprite Collision already follows the frame's shapes at runtime.
 */
function robotBodyOffset(kind: (typeof BODY_KINDS)[number]): { x: number; y: number } {
  if (kind.shape.kind === "sprite") return { x: 0, y: 0 };
  const [left, top, right, bottom] = ROBOT_BOUNDS[ROBOT_SPRITES[kind.sprite].frame];
  const round = (value: number) => Math.round(value * 1000) / 1000;
  return {
    x: round(((left + right) / 2 - ROBOT_FRAME_PX.width / 2) / PPU),
    y: round((ROBOT_FRAME_PX.height / 2 - (top + bottom) / 2) / PPU),
  };
}

/** Pixel size the image importer recorded on the Texture header. */
function textureSize(ctx: FeatureTestContext, guid: string, label: string): { width: number; height: number } {
  const header = ctx.registry.getByGuid(guid)?.header.payload;
  const width = header?.width;
  const height = header?.height;
  if (typeof width !== "number" || typeof height !== "number" || width <= 0 || height <= 0) {
    throw new Error(`FeatureTest ${label} has no pixel size.`);
  }
  return { width, height };
}

function payload(value: object): Record<string, unknown> {
  return value as Record<string, unknown>;
}
