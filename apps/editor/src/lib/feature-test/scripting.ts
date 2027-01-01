import {
  applyRootScaleToComponents,
  type RootScale,
  createDataDefinitionAsset,
  createDataTreeAsset,
  createDataTreeEntry,
  createDefaultScene,
  createSceneStreamingActor,
  createTag,
  createText3DComponent,
  findTag,
  ACTOR_TAGS_PROPERTY,
  normalizeInputAssetPayload,
  normalizeTagRegistry,
  validateSaveGameDefinition,
  type DataDefinitionField,
  type GraphClassMember,
  type GraphClassMemberPin,
  type SerializedActor,
  type SerializedComponent,
  type SerializedGraph,
  createDefaultCameraShakePayload,
  type CameraShakePayload,
  type ColorPalette,
  parseSpringArmProperties,
} from "@haptic/core";
import { CUSTOM_EASING_CURVE_CLASS_ID, CUSTOM_EASING_CURVE_EVALUATE_FUNCTION } from "@haptic/object-model";
import { newAssetFileName } from "../content-browser-helpers";
import { instanceOverrideKeys } from "../component-overrides";
import {
  actor,
  comp,
  meshComp,
  requireRef,
  SCENE_SAVE_ORDER,
  tf,
  tfm,
  type FeatureTestClassRef,
  type FeatureTestContext,
  type Vec3,
} from "./context";
import {
  classGraph,
  fnGraph,
  fnMember,
  gChain,
  gExec,
  getVar,
  gNode,
  gWire,
  setVar,
  varMember,
  type GraphNode,
} from "./graph";
import { m, metrePoint, zonePoint } from "./layout";
import { FEATURE_TEST_TAGS } from "./settings";
import { FEATURE_TEST_TWO_D_SCENE_NAME } from "./two-d";

/**
 * Visual scripting and object model area: every scripting engine base class
 * (Object, Actor, ActorComponent, Game Instance, both subsystems, Function
 * Library, Editor Function Library, Debug Command, Editor Utility Object,
 * Scene Streaming Actor, Custom Easing Curve), Enum / Structure / Script Interface / Data
 * Definition / Data Tree / Save Game / Input assets, a Prefab and the
 * `FT_StreamedRoom` sub-scene. Placed in the Scripting and Scene Streaming
 * zones of the main scene.
 */

const SCRIPT_FOLDER = "Scripting";
const TYPES_FOLDER = "Types";
const DATA_FOLDER = "Data";
const INPUT_FOLDER = "Input";
const PREFAB_FOLDER = "Prefabs";
const EDITOR_FOLDER = "Editor";
const SCENES_FOLDER = "Scenes";

/**
 * Perf knob: Spinner grid in the Scripting zone (columns × rows, metres
 * apart). Each Spinner ticks a short graph with a member function call, a
 * nested static library call, a rotation write and one ticking component.
 */
const SPINNER_GRID = { columns: 4, rows: 4, spacing: 2.5 } as const;

/** Perf knob: `ft_spawn` default count; agents pass a count for heavier spikes. */
const SPAWN_COMMAND_DEFAULT_COUNT = 10;

/** Seconds after Begin Play before the Stream Loader streams `FT_StreamedRoom` in. */
const STREAM_DELAY_SECONDS = 1.5;

/** World offset per tick while an `FT_ScriptNudge` arrow key is held (5 cm). */
const NUDGE_STEP = m(0.05);

const SPEED_MODES = ["Slow", "Medium", "Fast"] as const;
type SpeedMode = (typeof SPEED_MODES)[number];
/** Each Speed Mode member's stable id: stored values, Switch case pins and saves name the member by it. */
const SPEED_MODE_ID: Record<SpeedMode, string> = { Slow: "ft-speed-mode-slow", Medium: "ft-speed-mode-medium", Fast: "ft-speed-mode-fast" };
/** Spin Speed (degrees per second) that Begin Play selects from Speed Mode. */
const SPEED_BY_MODE: Record<SpeedMode, number> = { Slow: 20, Medium: 45, Fast: 120 };

const CLASS = {
  mathLib: "FT_ScriptMathLib",
  dataObject: "FT_ScriptDataObject",
  ticker: "FT_ScriptTicker",
  objectProbe: "FT_ScriptObjectProbe",
  paletteProbe: "FT_ScriptPaletteProbe",
  cameraShakeProbe: "FT_ScriptCameraShakeProbe",
  pulseComponent: "FT_ScriptPulseComponent",
  spawned: "FT_ScriptSpawned",
  spinner: "FT_ScriptSpinner",
  spinnerFast: "FT_ScriptSpinnerFast",
  spinnerStepped: "FT_ScriptSpinnerStepped",
  interfaceProbe: "FT_ScriptInterfaceProbe",
  touchProbe: "FT_ScriptTouchProbe",
  lookProbe: "FT_ScriptLookProbe",
  statsCommand: "FT_ScriptStatsCommand",
  systemCommand: "FT_ScriptSystemCommand",
  spawnCommand: "FT_ScriptSpawnCommand",
  streamCommand: "FT_ScriptStreamCommand",
  travelCommand: "FT_ScriptTravelCommand",
  gameInstance: "FT_GameInstance",
  scoreSubsystem: "FT_GameScoreSubsystem",
  sceneWatcher: "FT_GameSceneWatcher",
  dataProbe: "FT_DataProbe",
  saveProbe: "FT_DataSaveProbe",
  saveMark: "FT_DataSaveMark",
  saveMarkQuiet: "FT_DataSaveMarkQuiet",
  streamLoader: "FT_StreamLoader",
  roomMemory: "FT_StreamedMemory",
  editorProbe: "FT_EditorProbe",
  editorMath: "FT_EditorMath",
} as const;

/**
 * The custom easing curve (Evaluate: Alpha × Alpha). The camera rig's Zoom tween, the FT_HUD rich text's Appear
 * Transition and a Door Loop key ease along it as `class:FT_ScriptEaseSquare`.
 */
export const FEATURE_TEST_EASING_CURVE_CLASS = "FT_ScriptEaseSquare";

const STREAMED_ROOM_NAME = "FT_StreamedRoom";
const ZERO_ROTATOR = { pitch: 0, yaw: 0, roll: 0 };

/** `FT_ScriptScored`, a Global Event: the Interface Probe calls it; the probe and the Game Instance receive it. */
const SCORED_EVENT = "Scored";
const SCORED_FIELDS = [
  { id: "ft-scored-points", name: "Points", typeId: "int" },
  { id: "ft-scored-source", name: "Source", typeId: "string" },
] as const;

const DESCRIBE_METHOD = "Describe";
const DESCRIBE_METHOD_ID = "ft-describable-describe";
const DESCRIBE_BRIEFLY_METHOD = "Describe Briefly";
const DESCRIBE_BRIEFLY_METHOD_ID = "ft-describable-describe-briefly";
const DESCRIBE_PINS: GraphClassMemberPin[] = [{ id: "Label", name: "Label", typeId: "string", direction: "out" }];
const WAVE_PINS: GraphClassMemberPin[] = [
  { id: "Time", name: "Time", typeId: "float", direction: "in", unit: "s" },
  { id: "Value", name: "Value", typeId: "float", direction: "out" },
];

/** Data Definition fields (stable ids; Data Tree values and Break pins are keyed by field id). */
const ITEM_FIELDS: DataDefinitionField[] = [
  { id: "ft-data-field-damage", name: "Damage", typeId: "int", defaultValue: 10, min: 0, max: 999, category: "Combat" },
  { id: "ft-data-field-weight", name: "Weight", typeId: "float", defaultValue: 1, min: 0, category: "Physical" },
  { id: "ft-data-field-label", name: "Label", typeId: "string", defaultValue: "", category: "Display" },
  // A built-in range Structure field: the Inspector edits it with a Min – Max row.
  { id: "ft-data-field-damage-roll", name: "DamageRoll", typeId: "struct", typeClassId: "engine:FloatRange", defaultValue: { Min: 0, Max: 1 }, category: "Combat" },
];

const ITEM_FIELD = {
  damage: "ft-data-field-damage", weight: "ft-data-field-weight", label: "ft-data-field-label", damageRoll: "ft-data-field-damage-roll",
} as const;

/** FT_ScriptSpinConfig's fields; its values and Break pins are keyed by these ids. */
const SPIN_FIELD = { label: "ft-script-field-label", rate: "ft-script-field-rate" } as const;
const SPIN_CONFIG_FIELDS = [
  { id: "ft-script-field-label", name: "Label", typeId: "string", defaultValue: "Spinner" },
  { id: "ft-script-field-rate", name: "Rate", typeId: "float", defaultValue: 1, unit: "/s" },
];

/** Save Game field node data (permanent field id, display name, type). */
const VISITS_FIELD = { fieldId: "visits", fieldName: "Visits", typeId: "int" };
/** Structure Save Fields: a range and a curve, stored as plain records. */
const SAVED_RANGE_FIELD = { fieldId: "saved-range", fieldName: "SavedRange", typeId: "struct", typeClassId: "engine:IntRange" };
const SAVED_CURVE_FIELD = { fieldId: "saved-curve", fieldName: "SavedCurve", typeId: "struct", typeClassId: "engine:FloatCurve" };
/** A Tag and an Enum Save Field the Save Probe stores and reads back. */
const SAVED_TAG_FIELD = { fieldId: "saved-tag", fieldName: "SavedTag", typeId: "tag" };
const savedSpeedField = (speedMode: string) =>
  ({ fieldId: "saved-speed", fieldName: "SavedSpeed", typeId: "enum", typeClassId: speedMode });

/**
 * `FT_DataProgressFields`: the default Save Game's fields, one of each type a save can hold. The Save Probe stores
 * and reads Visits, the range, the curve, the Tag and the Enum member, and `ft_code`'s `FT_CodeReach` reads Visits and
 * writes BestScore from Code; the rest keep their defaults through every Save Game and Load Game.
 */
function progressFieldDefinitions(speedMode: string): DataDefinitionField[] {
  return [
    { id: VISITS_FIELD.fieldId, name: VISITS_FIELD.fieldName, typeId: "int", defaultValue: 0 },
    { id: "best-score", name: "BestScore", typeId: "float", defaultValue: 0 },
    { id: SAVED_RANGE_FIELD.fieldId, name: SAVED_RANGE_FIELD.fieldName, typeId: "struct", typeClassId: SAVED_RANGE_FIELD.typeClassId },
    { id: SAVED_CURVE_FIELD.fieldId, name: SAVED_CURVE_FIELD.fieldName, typeId: "struct", typeClassId: SAVED_CURVE_FIELD.typeClassId },
    { id: SAVED_TAG_FIELD.fieldId, name: SAVED_TAG_FIELD.fieldName, typeId: "tag", defaultValue: 0 },
    { id: "saved-speed", name: "SavedSpeed", typeId: "enum", typeClassId: speedMode, defaultValue: SPEED_MODE_ID.Slow },
    { id: "saved-tags", name: "SavedTags", typeId: "struct", typeClassId: "engine:TagContainer" },
    { id: "saved-aim", name: "SavedAim", typeId: "vec2", defaultValue: { x: 0, y: 1 } },
    { id: "saved-weights", name: "SavedWeights", typeId: "vec4", defaultValue: { x: 1, y: 0, z: 0, w: 0 } },
    { id: "saved-facing", name: "SavedFacing", typeId: "rotator", defaultValue: { pitch: 0, yaw: 90, roll: 0 } },
    { id: "saved-spin", name: "SavedSpin", typeId: "quat", defaultValue: { x: 0, y: 0, z: 0, w: 1 } },
    { id: "saved-tint", name: "SavedTint", typeId: "color", container: "array", defaultValue: [{ x: 1, y: 0.5, z: 0, w: 1 }] },
    { id: "saved-checkpoint", name: "SavedCheckpoint", typeId: "transform" },
    { id: "saved-class", name: "SavedClass", typeId: "class" },
    { id: "saved-best-times", name: "SavedBestTimes", typeId: "float", container: "map", keyTypeId: "string", defaultValue: [{ key: "Forest", value: 61.5 }] },
  ];
}

/**
 * `FT_GlobalParams`: one parameter of each type. The Data Probe sets and reads Wind Strength (units per second; the
 * glow Particle Graph's Emit Power); Materials and Particle Graphs read the others.
 */
const FEATURE_TEST_GLOBAL_PARAMETERS = {
  parameters: [
    { id: "ft-global-wind-strength", name: "Wind Strength", type: "float", defaultValue: [m(1)] },
    { id: "ft-global-uv-offset", name: "UV Offset", type: "vec2", defaultValue: [0, 0] },
    { id: "ft-global-wind-direction", name: "Wind Direction", type: "vec3", defaultValue: [1, 0, 0] },
    { id: "ft-global-uv-rect", name: "UV Rect", type: "vec4", defaultValue: [0, 0, 1, 1] },
    { id: "ft-global-sky-tint", name: "Sky Tint", type: "color", defaultValue: [0.6, 0.8, 1, 1] },
  ],
} as const;

interface ScriptingTypes {
  speedMode: { guid: string; members: Array<{ id: string; name: string; value: number }> };
  spinConfig: string;
  describable: string;
  /** `FT_ScriptScored`, a Global Event (`SCORED_FIELDS`). */
  scored: string;
  itemStats: string;
  itemsTree: string;
  /** Float, Vector and Color Curve assets; the Data Probe reads the Float one through its Curve Object. */
  curves: { float: string; vector: string; color: string };
  /** `FT_GlobalParams`, a Global Parameter Collection (`FEATURE_TEST_GLOBAL_PARAMETERS`). */
  globalParameters: string;
  pulseAction: string;
  nudgeAxis: string;
  touchGestureAction: string;
  touchTwistAxis: string;
  touchTiltAxis: string;
  lookAxis: string;
  mouseLockAction: string;
  tags: { scripting: number; perfHeavy: number };
}

/** A Class plus the prefab components its scene instances copy. */
interface PlacedClass {
  ref: FeatureTestClassRef;
  components: SerializedComponent[];
}

interface ScriptingRefs {
  spinner: PlacedClass;
  interfaceProbe: PlacedClass;
  objectProbe: PlacedClass;
  paletteProbe: PlacedClass;
  cameraShakeProbe: PlacedClass;
  touchProbe: PlacedClass;
  lookProbe: PlacedClass;
  dataProbe: PlacedClass;
  saveProbe: PlacedClass;
  streamLoader: PlacedClass;
  marker: { guid: string; components: SerializedComponent[] };
  roomGuid: string;
}

const typesByContext = new WeakMap<FeatureTestContext, ScriptingTypes>();
const refsByContext = new WeakMap<FeatureTestContext, ScriptingRefs>();

/**
 * Type and input assets the scripting Classes use: Enum, Structure, Script
 * Interface and Save Game through the New Asset path (their payload embeds the
 * asset guid and the header keeps the full schema), then Data Definition, Data
 * Tree and an Input Action / 2D Input Axis through ProjectService saves.
 */
export async function buildFeatureTestScriptingTypes(ctx: FeatureTestContext): Promise<void> {
  const tags = featureTestTagIds();
  ctx.patchSettings((settings) => {
    // Graph literals store numeric Tag ids; fail loudly if the registry drifts.
    for (const [path, id] of tags) {
      const actual = findTag(settings.tags, path);
      if (actual !== id) {
        throw new Error(`FeatureTest Tag "${path}" has id ${actual}; scripting graphs expect ${id}.`);
      }
    }
    return settings;
  });

  const members = SPEED_MODES.map((name, value) => ({ id: SPEED_MODE_ID[name], name, value }));
  const speedMode = await ctx.createAsset("Enum", TYPES_FOLDER, "FT_ScriptSpeedMode", {
    payload: (payload) => ({ ...payload, members }),
  });
  const spinConfig = await ctx.createAsset("Structure", TYPES_FOLDER, "FT_ScriptSpinConfig", {
    payload: (payload) => ({ ...payload, fields: SPIN_CONFIG_FIELDS }),
  });
  const describable = await ctx.createAsset("ScriptInterface", TYPES_FOLDER, "FT_ScriptDescribable", {
    // Describe must be implemented; Describe Briefly may be left out (Require Implementation off), so a Class that
    // leaves it out gets a warning and a Call of it returns an empty Label.
    payload: (payload) => ({ ...payload, methods: [
      { id: DESCRIBE_METHOD_ID, name: DESCRIBE_METHOD, pins: DESCRIBE_PINS },
      { id: DESCRIBE_BRIEFLY_METHOD_ID, name: DESCRIBE_BRIEFLY_METHOD, pins: DESCRIBE_PINS, requireImplementation: false },
    ] }),
  });
  const scored = await ctx.createAsset("GlobalEvent", TYPES_FOLDER, "FT_ScriptScored", {
    payload: (payload) => ({ ...payload, name: SCORED_EVENT, fields: SCORED_FIELDS.map((field) => ({ ...field })) }),
  });
  // The default Save Game takes its fields from this Data Definition and overrides one default.
  const progressFields = await saveDocumentGuid(ctx, "data-definition", DATA_FOLDER, newAssetFileName("DataDefinition", "FT_DataProgressFields"),
    { ...createDataDefinitionAsset(progressFieldDefinitions(speedMode.guid)) });
  const progress = await ctx.createAsset("SaveGame", DATA_FOLDER, "FT_DataProgress", {
    payload: (payload) => ({
      ...validateSaveGameDefinition({ ...payload, fields: [], dataDefinitionId: progressFields, defaults: { "saved-aim": { x: 1, y: 0 } } }),
    }),
  });
  ctx.patchSettings((settings) => ({
    ...settings,
    // Wiped on every Play so performance runs always start from a missing save.
    saveGame: { definitionGuid: progress.guid, defaultSlot: "featuretest", defaultProfile: "default", wipeOnPlay: true },
  }));

  const itemStats = await saveDocumentGuid(ctx, "data-definition", DATA_FOLDER,
    newAssetFileName("DataDefinition", "FT_DataItemStats"), { ...createDataDefinitionAsset(ITEM_FIELDS) });
  const itemsTree = await saveDocumentGuid(ctx, "data-tree", DATA_FOLDER, newAssetFileName("DataTree", "FT_DataItems"),
    { ...createDataTreeAsset(itemStats, itemEntries()) });

  const curveKey = (Time: number, Value: unknown, zero: unknown) =>
    ({ Time, Value, Interpolation: "linear", ArriveTangent: zero, LeaveTangent: zero });
  const curveAsset = async (type: "FloatCurve" | "VectorCurve" | "ColorCurve", name: string, keys: unknown[], description: string) =>
    (await ctx.createAsset(type, DATA_FOLDER, name, {
      payload: () => ({ curve: { Keys: keys, Before: "constant", After: "constant" }, description }),
    })).guid;
  const zero3 = { x: 0, y: 0, z: 0 };
  const zero4 = { x: 0, y: 0, z: 0, w: 0 };
  const curves = {
    float: await curveAsset("FloatCurve", "FT_DataFalloffCurve", [curveKey(0, 100, 0), curveKey(4, 20, 0)], "Damage by distance."),
    vector: await curveAsset("VectorCurve", "FT_DataSwayCurve",
      [curveKey(0, zero3, zero3), curveKey(1, { x: m(1), y: m(0.5), z: 0 }, zero3), curveKey(2, zero3, zero3)], "Sway offset over two seconds."),
    color: await curveAsset("ColorCurve", "FT_DataTintCurve",
      [curveKey(0, { x: 1, y: 0.9, z: 0.6, w: 1 }, zero4), curveKey(1, { x: 0.3, y: 0.1, z: 0.1, w: 0 }, zero4)], "Tint over life."),
  };

  const globalParameters = (await ctx.createAsset("GlobalParameterCollection", DATA_FOLDER, "FT_GlobalParams", {
    payload: () => structuredClone(FEATURE_TEST_GLOBAL_PARAMETERS) as unknown as Record<string, unknown>,
  })).guid;

  const pulseAction = await saveDocumentGuid(ctx, "input-action", INPUT_FOLDER,
    newAssetFileName("InputAction", "FT_ScriptPulse"), {
      ...normalizeInputAssetPayload("InputAction", {
        bindings: [
          { id: "ft-script-pulse-key", device: "key", code: "KeyP" },
          { id: "ft-script-pulse-pad", device: "gamepadButton", code: "0:3" },
          { id: "ft-script-pulse-swipe", device: "touch", code: "swipe-up" },
          { id: "ft-script-pulse-double-tap", device: "touch", code: "double-tap" },
          { id: "ft-script-pulse-shake", device: "touch", code: "shake" },
        ],
      }),
    });
  const nudgeAxis = await saveDocumentGuid(ctx, "input-axis", INPUT_FOLDER,
    newAssetFileName("InputAxis", "FT_ScriptNudge"), {
      ...normalizeInputAssetPayload("InputAxis", {
        valueType: "2d",
        bindings: [
          { id: "ft-script-nudge-left", device: "key", code: "ArrowLeft", component: "x", digitalValue: -1 },
          { id: "ft-script-nudge-right", device: "key", code: "ArrowRight", component: "x", digitalValue: 1 },
          { id: "ft-script-nudge-down", device: "key", code: "ArrowDown", component: "y", digitalValue: -1 },
          { id: "ft-script-nudge-up", device: "key", code: "ArrowUp", component: "y", digitalValue: 1 },
          // A drag across the whole view is about 50 nudges.
          { id: "ft-script-nudge-drag-x", device: "touch", code: "two-finger-drag-x", component: "x", scale: 50 },
          { id: "ft-script-nudge-drag-y", device: "touch", code: "two-finger-drag-y", component: "y", scale: 50 },
        ],
      }),
    });
  const touchGestureAction = await saveDocumentGuid(ctx, "input-action", INPUT_FOLDER,
    newAssetFileName("InputAction", "FT_ScriptTouchGesture"), {
      ...normalizeInputAssetPayload("InputAction", {
        bindings: ["tap", "long-press", "swipe-down", "swipe-left", "swipe-right"].map((code) => ({
          id: `ft-script-touch-gesture-${code}`, device: "touch", code,
        })),
      }),
    });
  const touchTwistAxis = await saveDocumentGuid(ctx, "input-axis", INPUT_FOLDER,
    newAssetFileName("InputAxis", "FT_ScriptTouchTwist"), {
      ...normalizeInputAssetPayload("InputAxis", {
        valueType: "1d",
        bindings: [
          { id: "ft-script-touch-twist-pinch", device: "touch", code: "pinch" },
          { id: "ft-script-touch-twist-rotate", device: "touch", code: "two-finger-rotate" },
        ],
      }),
    });
  const touchTiltAxis = await saveDocumentGuid(ctx, "input-axis", INPUT_FOLDER,
    newAssetFileName("InputAxis", "FT_ScriptTouchTilt"), {
      ...normalizeInputAssetPayload("InputAxis", {
        valueType: "2d",
        bindings: [
          { id: "ft-script-touch-tilt-x", device: "touch", code: "tilt-x", component: "x" },
          { id: "ft-script-touch-tilt-y", device: "touch", code: "tilt-y", component: "y" },
        ],
      }),
    });
  const lookAxis = await saveDocumentGuid(ctx, "input-axis", INPUT_FOLDER,
    newAssetFileName("InputAxis", "FT_ScriptLook"), {
      ...normalizeInputAssetPayload("InputAxis", {
        valueType: "2d",
        // A quarter of a degree for each pixel the mouse moves.
        bindings: [
          { id: "ft-script-look-x", device: "mouseAxis", code: "x", component: "x", scale: 0.25 },
          { id: "ft-script-look-y", device: "mouseAxis", code: "y", component: "y", scale: 0.25 },
        ],
      }),
    });
  const mouseLockAction = await saveDocumentGuid(ctx, "input-action", INPUT_FOLDER,
    newAssetFileName("InputAction", "FT_ScriptMouseLock"), {
      ...normalizeInputAssetPayload("InputAction", {
        bindings: [{ id: "ft-script-mouse-lock-key", device: "key", code: "KeyM" }],
      }),
    });

  typesByContext.set(ctx, {
    speedMode: { guid: speedMode.guid, members },
    spinConfig: spinConfig.guid,
    describable: describable.guid,
    scored: scored.guid,
    itemStats,
    itemsTree,
    curves,
    globalParameters,
    pulseAction,
    nudgeAxis,
    touchGestureAction,
    touchTwistAxis,
    touchTiltAxis,
    lookAxis,
    mouseLockAction,
    tags: { scripting: tagId(tags, "FeatureTest.Scripting"), perfHeavy: tagId(tags, "FeatureTest.Perf.Heavy") },
  });
}

/**
 * Classes for every scripting base class, the console commands `ft_spawn`,
 * `ft_stream`, `ft_travel` and `ft_stats`, the editor utility, the `FT_ScriptMarker`
 * Prefab and the `FT_StreamedRoom` sub-scene; selects the Game Instance and
 * registers the Editor Utility Object.
 */
/** `FT_GlobalParams`, which the Global Parameter Material and the glow Particle Graph read. */
export function featureTestGlobalParameterCollection(ctx: FeatureTestContext): string {
  const types = typesByContext.get(ctx);
  if (!types) throw new Error("FeatureTest scripting types must be built before the Global Parameter readers.");
  return types.globalParameters;
}

export async function buildFeatureTestScripting(ctx: FeatureTestContext): Promise<void> {
  const types = typesByContext.get(ctx);
  if (!types) throw new Error("FeatureTest scripting types must be built before the scripting Classes.");
  const font = requireRef(ctx.assets.fonts.facetype, "the facetype Font");
  const materials = ctx.assets.materials;

  // Referenced Classes first so header dependencies resolve.
  await saveMathLibrary(ctx);
  await saveEasingCurve(ctx);
  await saveScoreSubsystem(ctx);
  await saveDataObject(ctx);
  await saveTicker(ctx);
  await savePulseComponent(ctx);
  await saveSpawned(ctx, materials.emissive ?? null);
  const spinner = await saveSpinner(ctx, types, materials.surface ?? null);
  await saveSpinnerFast(ctx, types);
  await saveSpinnerStepped(ctx);
  await saveSceneWatcher(ctx);
  await saveGameInstance(ctx, types);
  const interfaceProbe = await saveInterfaceProbe(ctx, types, font, materials.surfaceInstance ?? null);
  const objectProbe = await saveObjectProbe(ctx, font, materials.surfaceInstance ?? null);
  const paletteProbe = await savePaletteProbe(ctx, font, materials.surfaceInstance ?? null);
  const cameraShakeProbe = await saveCameraShakeProbe(ctx, await saveCameraShakes(ctx), font, materials.surfaceInstance ?? null);
  const touchProbe = await saveTouchProbe(ctx, types, font, materials.surfaceInstance ?? null);
  const lookProbe = await saveLookProbe(ctx, types, font, materials.surfaceInstance ?? null);
  const dataProbe = await saveDataProbe(ctx, types, font, materials.surfaceInstance ?? null);
  const saveProbe = await saveSaveProbe(ctx, types, font, materials.surfaceInstance ?? null);
  const streamLoader = await saveStreamLoader(ctx);
  await saveStatsCommand(ctx);
  await saveSystemCommand(ctx);
  await saveSpawnCommand(ctx);
  await saveStreamCommand(ctx);
  await saveTravelCommand(ctx);
  await saveEditorClasses(ctx);
  const marker = await saveMarkerPrefab(ctx, font, materials.surfaceInstance ?? null);
  const room = await addStreamedRoom(ctx, spinner, font);

  ctx.patchSettings((settings) => ({
    ...settings,
    gameInstanceClass: CLASS.gameInstance,
    // Twice the default rate, so the Object Probe's created objects see more automatic passes.
    garbageCollectionIntervalSeconds: 0.5,
    editorUtilityObjects: [...new Set([...settings.editorUtilityObjects, CLASS.editorProbe])],
  }));
  refsByContext.set(ctx, { spinner, interfaceProbe, objectProbe, paletteProbe, cameraShakeProbe, touchProbe, lookProbe, dataProbe, saveProbe, streamLoader, marker, roomGuid: room });
}

/** Scripting zone (Spinner grid, Fast Spinner, probes, Prefab instances) and the Stream Loader. */
export async function placeFeatureTestScripting(ctx: FeatureTestContext): Promise<void> {
  const refs = refsByContext.get(ctx);
  const types = typesByContext.get(ctx);
  if (!refs || !types) throw new Error("FeatureTest scripting assets must be built before placement.");
  placeScriptingZone(ctx, refs, types);
  placeStreamingZone(ctx, refs);
}

// ---------------------------------------------------------------------------
// Types

/** Replays the base FeatureTest Tag registry so graph literals match `settings.ts`. */
function featureTestTagIds(): Map<string, number> {
  let registry = normalizeTagRegistry(undefined);
  for (const path of FEATURE_TEST_TAGS) registry = createTag(registry, path).registry;
  return new Map(registry.tags.map((entry) => [entry.path, entry.id]));
}

function tagId(tags: ReadonlyMap<string, number>, path: string): number {
  const id = tags.get(path);
  if (!id) throw new Error(`FeatureTest Tag "${path}" is not registered.`);
  return id;
}

/**
 * ProjectService save, then the guid the registry indexed (the save assigns
 * it; a guid reserved before the first save is not reused).
 */
async function saveDocumentGuid(
  ctx: FeatureTestContext,
  kind: "data-definition" | "data-tree" | "input-action" | "input-axis" | "prefab",
  folder: string,
  fileName: string,
  content: Record<string, unknown>,
): Promise<string> {
  const { path } = await ctx.saveDocument(kind, folder, fileName, content);
  return requireRef(ctx.registry.getByPath(path)?.header.guid, path);
}

/** An item entry's values, keyed by field id; DamageRoll is an engine range, keyed by name. */
const itemValues = (damage: number, weight: number, label: string, damageRoll: { Min: number; Max: number }) =>
  ({ [ITEM_FIELD.damage]: damage, [ITEM_FIELD.weight]: weight, [ITEM_FIELD.label]: label, [ITEM_FIELD.damageRoll]: damageRoll });

/** Untyped Weapons / Consumables groups (None); their entries pass them and take the tree's Default Definition. */
function itemEntries() {
  const schema = ITEM_FIELDS.map(({ id, name, typeId, typeClassId }) => ({ id, name, typeId, ...(typeClassId ? { typeClassId } : {}) }));
  const item = (id: string, name: string, parentId: string, values: Record<string, unknown>) =>
    createDataTreeEntry({ id, name, parentId, values, schema });
  return [
    createDataTreeEntry({ id: "ft-data-weapons", name: "Weapons", definitionGuid: null, values: {} }),
    item("ft-data-sword", "Sword", "ft-data-weapons", itemValues(25, 3.5, "Iron Sword", { Min: 20, Max: 30 })),
    item("ft-data-shield", "Shield", "ft-data-weapons", itemValues(5, 6, "Oak Shield", { Min: 4, Max: 6 })),
    createDataTreeEntry({ id: "ft-data-consumables", name: "Consumables", definitionGuid: null, values: {} }),
    item("ft-data-potion", "Potion", "ft-data-consumables", itemValues(0, 0.25, "Health Potion", { Min: 0, Max: 0 })),
  ];
}

// ---------------------------------------------------------------------------
// Graph helpers

const fmtArg = (name: string) => `arg:${encodeURIComponent(name)}`;
const outputId = (member: GraphClassMember) => `${member.id}-output`;
const inputId = (member: GraphClassMember) => `${member.id}-input`;

function format(id: string, x: number, y: number, template: string): GraphNode {
  return gNode(id, "string.format", x, y, { "default:format": template });
}

/** Keyed Print String: repeated prints replace one on-screen line. */
function printText(id: string, x: number, y: number, key: string, text?: string, duration = 5): GraphNode {
  return gNode(id, "debug.printString", x, y, {
    ...(text !== undefined ? { "default:inString": text } : {}),
    "default:key": key,
    "default:duration": duration,
  });
}

/** Output Log line (kept in exported builds, unlike Print). */
function logLine(id: string, x: number, y: number, message?: string): GraphNode {
  return gNode(id, "debug.log", x, y, {
    severity: "log",
    category: "FeatureTest",
    ...(message !== undefined ? { "default:message": message } : {}),
  });
}

function delay(id: string, x: number, y: number, seconds: number): GraphNode {
  return gNode(id, "timers.delay", x, y, { "default:duration": seconds });
}

function cast(id: string, x: number, y: number, classId: string): GraphNode {
  return gNode(id, "casting.cast", x, y, { "default:class": classId });
}

/** Get Variable on another object (Target wired). */
function getVarOn(id: string, member: GraphClassMember, classId: string, x: number, y: number): GraphNode {
  const node = getVar(id, member, x, y);
  node.data.implicitSelf = false;
  node.data.classId = classId;
  return node;
}

/** Set Variable on another object (Target wired). */
function setVarOn(id: string, member: GraphClassMember, classId: string, x: number, y: number, value?: unknown): GraphNode {
  const node = setVar(id, member, x, y, value);
  node.data.implicitSelf = false;
  node.data.classId = classId;
  return node;
}

/** Call a function on self; exec handles are `exec` / `then`. */
function callSelf(id: string, x: number, y: number, member: GraphClassMember, defaults: Record<string, unknown> = {}): GraphNode {
  return gNode(id, "functions.call", x, y, {
    title: member.name,
    memberId: member.id,
    functionName: member.name,
    implicitSelf: true,
    pins: member.pins,
    ...defaults,
  });
}

/** Static Function Library call (no Target). */
function callStatic(
  id: string,
  x: number,
  y: number,
  classId: string,
  member: GraphClassMember,
  defaults: Record<string, unknown> = {},
): GraphNode {
  return gNode(id, "functions.call", x, y, {
    title: member.name,
    memberId: member.id,
    functionName: member.name,
    classId,
    implicitSelf: true,
    static: true,
    pins: member.pins,
    ...defaults,
  });
}

/** Call a function on a wired Target of `classId`. */
function callOn(
  id: string,
  x: number,
  y: number,
  classId: string,
  member: GraphClassMember,
  defaults: Record<string, unknown> = {},
): GraphNode {
  return gNode(id, "functions.call", x, y, {
    title: member.name,
    memberId: member.id,
    functionName: member.name,
    classId,
    implicitSelf: false,
    pins: member.pins,
    ...defaults,
  });
}

function callEvent(id: string, x: number, y: number, event: GraphClassMember, defaults: Record<string, unknown>): GraphNode {
  return gNode(id, "flow.event.call", x, y, {
    title: `Call ${event.name}`,
    memberId: event.id,
    name: event.name,
    implicitSelf: true,
    pins: event.pins,
    ...defaults,
  });
}

function commandRun(name: string, description: string, parameters: unknown[] = []): GraphNode {
  return gNode("run", "flow.event.commandRun", 0, 0, { commandName: name, description, category: "FeatureTest", parameters });
}

function report(id: string, x: number, y: number, success: boolean, output?: string): GraphNode {
  return gNode(id, "debug.reportCommand", x, y, {
    "default:success": success,
    ...(output !== undefined ? { "default:output": output } : {}),
  });
}

/** Function body whose Output pin is a literal (no wire). */
function literalOutput(member: GraphClassMember, pin: string, value: unknown): ReturnType<typeof fnGraph> {
  const graph = fnGraph(member);
  const output = graph.nodes.find((node) => node.id === outputId(member));
  if (output) output.data[`default:${pin}`] = value;
  return graph;
}

function vec(position: Vec3): { x: number; y: number; z: number } {
  return { x: position[0], y: position[1], z: position[2] };
}

/** 3D Text at a local `position`, `size` metres tall (both in metres). */
function textLabel(id: string, text: string, font: string, position: Vec3, size = 0.3, parentId: string | null = null): SerializedComponent {
  const label = createText3DComponent(id);
  Object.assign(label.properties, { text, size: m(size), color: [0.92, 0.95, 1], alignment: "center", fontAssetGuid: font });
  label.parentId = parentId;
  label.transform = tfm(position);
  return label;
}

function scaledMesh(
  id: string,
  kind: "box" | "sphere" | "cylinder",
  scale: number,
  materialGuid: string | null,
): SerializedComponent {
  const mesh = meshComp(id, kind, { materialGuid });
  mesh.transform = tf([0, 0, 0], { scale: [scale, scale, scale] });
  return mesh;
}

// ---------------------------------------------------------------------------
// Shared members (Callers keep the same ids and pins as the owning Class).

/** Pure, without exec pins: its graph returns what its Output reads, and its Calls have no exec pins. */
const LIB_WAVE: GraphClassMember = {
  id: "ft-script-fn-lib-wave",
  kind: "function",
  name: "Wave",
  pure: true,
  pins: [
    { id: "Time", name: "Time", typeId: "float", direction: "in" },
    { id: "Amplitude", name: "Amplitude", typeId: "float", direction: "in" },
    { id: "Value", name: "Value", typeId: "float", direction: "out" },
  ],
};
const SCORE = varMember("ft-game-var-score", "Score", "int", 0, { category: "Score" });
const ADD_SCORE = fnMember("ft-game-fn-add-score", "AddScore", [{ id: "Amount", name: "Amount", typeId: "int", direction: "in" }]);
const GI_BOOTED = varMember("ft-game-var-booted", "Booted", "bool", false);
/** Set by the Game Instance on its Spawn Actor Deferred result before Begin Play; `ft_spawn` keeps the default. */
const SPAWNED_BY = varMember("ft-script-var-spawned-by", "SpawnedBy", "string", "ft_spawn");
/** Expose on Spawn: the Game Instance's Spawn Actor Deferred sets it through its own input; `ft_spawn` keeps the default. */
const SPAWN_ZONE = varMember("ft-script-var-spawn-zone", "SpawnZone", "string", "none", { exposeOnSpawn: true });
const GI_OBJECT_CLASS = varMember("ft-game-var-object-class", "ObjectClass", "class", CLASS.dataObject, {
  typeClassId: CLASS.dataObject,
});
/** Counted by `FT_ScriptTicker`'s Tick, so the Object Probe can see a collected object stop ticking. */
const GI_OBJECT_TICKS = varMember("ft-game-var-object-ticks", "ObjectTicks", "float", 0);
/** Called by `ft_travel` once its Change Scene runs: prints Get Scene Loading Progress until that Scene has loaded. */
const GI_SHOW_LOADING: GraphClassMember = { id: "ft-game-evt-show-scene-loading", kind: "event", name: "Show Scene Loading", pins: [] };
/** Exposed on spawn: the Object Probe's Create Object sets it, and its On Init would already see that value. */
const DATA_OBJECT_NOTE = varMember("ft-script-var-note", "Note", "string", "FeatureTest Object", { exposeOnSpawn: true });
/** What the Object Probe's Create Object passes for Note. */
const KEPT_OBJECT_NOTE = "Made by Create Object";
/** Pure with exec pins: its graph runs from Input to Output, and its Calls have no exec pins. */
const DATA_OBJECT_DESCRIBE = fnMember("ft-script-fn-describe-object", "DescribeObject", [
  { id: "Text", name: "Text", typeId: "string", direction: "out" },
], { pure: true });
/** A custom event with one input, which `FT_CodeReach` calls from Code as `stamp(mark)`. */
const DATA_OBJECT_STAMP: GraphClassMember = {
  id: "ft-script-evt-stamp",
  kind: "event",
  name: "Stamp",
  pins: [{ id: "Mark", name: "Mark", typeId: "string", direction: "out" }],
};
const COMPUTE_WAVE = fnMember("ft-script-fn-compute-wave", "ComputeWave", WAVE_PINS, { overridable: true, category: "Spin" });

function describeMember(id: string, interfaceGuid: string): GraphClassMember {
  return fnMember(id, DESCRIBE_METHOD, DESCRIBE_PINS, {
    implementsInterface: { assetGuid: interfaceGuid, methodId: DESCRIBE_METHOD_ID },
  });
}

/** Global Scored (`kind` event) or Call Global Scored (`kind` call): its asset, name and fields. */
function scoredNode(globalEventGuid: string, kind: "event" | "call", defaults: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    title: kind === "call" ? `Call Global ${SCORED_EVENT}` : `Global ${SCORED_EVENT}`,
    globalEventGuid,
    globalEventName: SCORED_EVENT,
    pins: SCORED_FIELDS.map((field) => ({ ...field, direction: "in" })),
    ...defaults,
  };
}

/** Global Scored → `Global Scored <Points> from <Source> (<listener>)`, printed under `key`. */
function scoredReceiver(globalEventGuid: string, prefix: string, x: number, y: number, key: string, listener: string) {
  return {
    nodes: [
      gNode(`${prefix}-scored`, "globalEvent.event", x, y, scoredNode(globalEventGuid, "event")),
      format(`${prefix}-scored-text`, x + 240, y + 160, `Global ${SCORED_EVENT} {points} from {source} (${listener})`),
      printText(`${prefix}-scored-print`, x + 480, y, key, undefined, 8),
    ],
    edges: [
      gExec(`${prefix}-scored`, `${prefix}-scored-print`),
      gWire(`${prefix}-scored`, "ft-scored-points", `${prefix}-scored-text`, fmtArg("points")),
      gWire(`${prefix}-scored`, "ft-scored-source", `${prefix}-scored-text`, fmtArg("source")),
      gWire(`${prefix}-scored-text`, "out", `${prefix}-scored-print`, "inString"),
    ],
  };
}

function describeCall(interfaceGuid: string): Record<string, unknown> {
  return {
    title: `Call Interface ${DESCRIBE_METHOD}`,
    interfaceGuid,
    methodId: DESCRIBE_METHOD_ID,
    method: DESCRIBE_METHOD,
    implicitSelf: false,
    pins: DESCRIBE_PINS,
  };
}

async function saveClass(
  ctx: FeatureTestContext,
  name: string,
  parentClass: string,
  graph: SerializedGraph,
  folder = SCRIPT_FOLDER,
): Promise<FeatureTestClassRef> {
  return ctx.saveClass({ folder, name, parentClass, graph });
}

// ---------------------------------------------------------------------------
// Classes

/** Function Library: static `Wave(Time, Amplitude)`, called from every Spinner tick. */
/** Overrides the engine's Evaluate: Value is Alpha × Alpha, sampled once when scripts load. */
async function saveEasingCurve(ctx: FeatureTestContext): Promise<void> {
  const evaluate: GraphClassMember = {
    id: "ft-script-fn-evaluate", kind: "function", name: CUSTOM_EASING_CURVE_EVALUATE_FUNCTION.name,
    pins: CUSTOM_EASING_CURVE_EVALUATE_FUNCTION.pins.map((pin) => ({ ...pin })),
    overrides: { classId: CUSTOM_EASING_CURVE_CLASS_ID, memberId: `engine:${CUSTOM_EASING_CURVE_CLASS_ID}:function:${CUSTOM_EASING_CURVE_EVALUATE_FUNCTION.name}` },
  };
  const graph = classGraph({
    members: [evaluate],
    functionGraphs: {
      [evaluate.id]: fnGraph(evaluate, {
        nodes: [gNode("ease-square", "math.mul", 400, 240)],
        edges: [
          gWire(inputId(evaluate), "Alpha", "ease-square", "a"),
          gWire(inputId(evaluate), "Alpha", "ease-square", "b"),
          gWire("ease-square", "out", outputId(evaluate), "Value"),
        ],
      }),
    },
  });
  await saveClass(ctx, FEATURE_TEST_EASING_CURVE_CLASS, CUSTOM_EASING_CURVE_CLASS_ID, graph);
}

/** `FT_ScriptMathLib`'s graph: the Pure `Wave(Time, Amplitude)` = sin(Time) × Amplitude (Code calls it as `FT_ScriptMathLib.wave`). */
export function featureTestMathLibraryGraph(): SerializedGraph {
  return classGraph({
    members: [LIB_WAVE],
    functionGraphs: {
      [LIB_WAVE.id]: fnGraph(LIB_WAVE, {
        nodes: [gNode("wave-sin", "math.sin", 320, 200), gNode("wave-scale", "math.mul", 540, 200)],
        edges: [
          gWire(inputId(LIB_WAVE), "Time", "wave-sin", "in"),
          gWire("wave-sin", "out", "wave-scale", "a"),
          gWire(inputId(LIB_WAVE), "Amplitude", "wave-scale", "b"),
          gWire("wave-scale", "out", outputId(LIB_WAVE), "Value"),
        ],
      }, false),
    },
  });
}

async function saveMathLibrary(ctx: FeatureTestContext): Promise<void> {
  await saveClass(ctx, CLASS.mathLib, "FunctionLibrary", featureTestMathLibraryGraph());
}

/** The Script Interface `FT_ScriptDescribable`'s guid: Code classes implement it too (`code.ts`). */
export function featureTestDescribableInterface(ctx: FeatureTestContext): string {
  const types = typesByContext.get(ctx);
  if (!types) throw new Error("FeatureTest scripting types must be built before the Code showcase.");
  return types.describable;
}

/** `FT_ScriptDescribable`'s one function, as Code implements it (`describe(): string`) and graphs call it. */
export const FEATURE_TEST_DESCRIBE = { method: DESCRIBE_METHOD, pins: DESCRIBE_PINS } as const;

/** Game Subsystem: Score plus `AddScore`, called through Get Subsystem by every Pulse and by `FT_CodeReach` (`code.ts`). */
async function saveScoreSubsystem(ctx: FeatureTestContext): Promise<void> {
  await saveClass(ctx, CLASS.scoreSubsystem, "GameSubsystem", featureTestScoreSubsystemGraph());
}

/** `FT_GameScoreSubsystem`'s graph. */
export function featureTestScoreSubsystemGraph(): SerializedGraph {
  return classGraph({
    members: [SCORE, ADD_SCORE],
    nodes: [gNode("init", "flow.event.init", 0, 0), logLine("ready", 240, 0, "FT_GameScoreSubsystem ready")],
    edges: [gExec("init", "ready")],
    functionGraphs: {
      [ADD_SCORE.id]: fnGraph(ADD_SCORE, {
        nodes: [
          getVar("add-get-score", SCORE, 280, 260),
          gNode("add-sum", "math.add", 480, 260, { aType: "int", bType: "int" }),
          setVar("add-set-score", SCORE, 520, 120),
        ],
        edges: [
          gWire(inputId(ADD_SCORE), "exec", "add-set-score", "execIn"),
          gWire("add-set-score", "execOut", outputId(ADD_SCORE), "then"),
          gWire("add-get-score", "value", "add-sum", "a"),
          gWire(inputId(ADD_SCORE), "Amount", "add-sum", "b"),
          gWire("add-sum", "out", "add-set-score", "value"),
        ],
      }, false),
    },
  });
}

/** Object: a variable and a function; referenced as a Class variable by the Game Instance. */
async function saveDataObject(ctx: FeatureTestContext): Promise<void> {
  await saveClass(ctx, CLASS.dataObject, "Object", featureTestDataObjectGraph());
}

/**
 * `FT_ScriptDataObject`'s graph: the variable Note, the Pure function DescribeObject returning it and the custom event
 * Stamp (Mark), which sets Note to its input; `FT_CodeReach` reaches all three.
 */
export function featureTestDataObjectGraph(): SerializedGraph {
  const note = DATA_OBJECT_NOTE;
  const describe = DATA_OBJECT_DESCRIBE;
  const stamp = DATA_OBJECT_STAMP;
  return classGraph({
    members: [note, describe, stamp],
    nodes: [
      gNode(stamp.id, "flow.event.custom", 0, 0, { title: "Event Stamp", name: stamp.name, pins: stamp.pins }),
      setVar("stamp-note", note, 280, 0),
    ],
    edges: [gExec(stamp.id, "stamp-note"), gWire(stamp.id, "Mark", "stamp-note", "value")],
    functionGraphs: {
      [describe.id]: fnGraph(describe, {
        nodes: [getVar("describe-note", note, 360, 240)],
        edges: [gWire("describe-note", "value", outputId(describe), "Text")],
      }),
    },
  });
}

/** Object with the engine Tickable Object interface: On Init logs, Tick adds one to the Game Instance's ObjectTicks. */
async function saveTicker(ctx: FeatureTestContext): Promise<void> {
  const tickable: GraphClassMember = {
    id: "ft-script-iface-tickable",
    kind: "interface",
    name: "Tickable Object",
    assetGuid: "engine:TickableObject",
  };
  const graph = classGraph({
    members: [tickable],
    nodes: [
      gNode("init", "flow.event.init", 0, 0),
      logLine("init-log", 240, 0, "FT_ScriptTicker created"),
      gNode("tick", "flow.event.tick", 0, 200),
      gNode("game-instance", "gameInstance.get", 0, 380),
      cast("as-game-instance", 240, 200, CLASS.gameInstance),
      getVarOn("get-ticks", GI_OBJECT_TICKS, CLASS.gameInstance, 480, 380),
      gNode("next-ticks", "math.add", 720, 380, { "default:b": 1 }),
      setVarOn("set-ticks", GI_OBJECT_TICKS, CLASS.gameInstance, 720, 200),
    ],
    edges: [
      ...gChain("init", "init-log"),
      gExec("tick", "as-game-instance"),
      gExec("as-game-instance", "set-ticks", "success"),
      gWire("game-instance", "gameInstance", "as-game-instance", "object"),
      gWire("as-game-instance", "result", "get-ticks", "target"),
      gWire("as-game-instance", "result", "set-ticks", "target"),
      gWire("get-ticks", "value", "next-ticks", "a"),
      gWire("next-ticks", "out", "set-ticks", "value"),
    ],
  });
  await saveClass(ctx, CLASS.ticker, "Object", graph);
}

/** Actor Component: Begin Play print and a per-tick counter on every Spinner. */
async function savePulseComponent(ctx: FeatureTestContext): Promise<void> {
  const ticks = varMember("ft-script-var-tick-count", "TickCount", "int", 0);
  const graph = classGraph({
    members: [ticks],
    nodes: [
      gNode("begin", "flow.event.beginPlay", 0, 0),
      printText("ready", 240, 0, "ft-script-component", "FT_ScriptPulseComponent Begin Play"),
      gNode("tick", "flow.event.tick", 0, 200),
      getVar("get-ticks", ticks, 0, 340),
      gNode("next-ticks", "math.add", 240, 340, { aType: "int", bType: "int", "default:b": 1 }),
      setVar("set-ticks", ticks, 480, 200),
    ],
    edges: [
      gExec("begin", "ready"),
      gExec("tick", "set-ticks"),
      gWire("get-ticks", "value", "next-ticks", "a"),
      gWire("next-ticks", "out", "set-ticks", "value"),
    ],
  });
  await saveClass(ctx, CLASS.pulseComponent, "ActorComponent", graph);
}

/** Spawn target (the Game Instance's Spawn Actor Deferred and `ft_spawn`); Begin Play prints who set it up, and where. */
async function saveSpawned(ctx: FeatureTestContext, materialGuid: string | null): Promise<void> {
  const graph = classGraph({
    members: [SPAWNED_BY, SPAWN_ZONE],
    components: [scaledMesh("prefab-mesh", "sphere", 0.5, materialGuid)],
    nodes: [
      gNode("begin", "flow.event.beginPlay", 0, 0),
      getVar("get-spawned-by", SPAWNED_BY, 0, 160),
      getVar("get-spawn-zone", SPAWN_ZONE, 0, 260),
      format("ready-text", 240, 160, "FT_ScriptSpawned entered play (spawned by {by} in {zone})"),
      printText("ready", 480, 0, "ft-script-spawned", undefined, 3),
    ],
    edges: [
      gExec("begin", "ready"),
      gWire("get-spawned-by", "value", "ready-text", fmtArg("by")),
      gWire("get-spawn-zone", "value", "ready-text", fmtArg("zone")),
      gWire("ready-text", "out", "ready", "inString"),
    ],
  });
  await saveClass(ctx, CLASS.spawned, "Actor", graph);
}

/**
 * The per-tick workload and the variable / event / function / interface /
 * input showcase: Speed Mode (Enum) picks Spin Speed, Config (Structure)
 * scales it, Actor Tags (TagContainer) gate a print, Pulse (custom event)
 * calls the Score subsystem, Tick spins by `ComputeWave` (overridable, calls
 * the static library), `FT_ScriptPulse` pulses and `FT_ScriptNudge` slides.
 * Begin Play also sorts Configs (an Array of Config) by Rate, descending, and
 * asserts that the slowest, Fast, is then last (Sort and Find Array Item by Field).
 */
/** The Spinner's variables that placed Spinners set values of, by member id. */
const SPINNER_VAR = {
  speedMode: "ft-script-var-speed-mode",
  config: "ft-script-var-config",
  actorTags: "ft-script-var-actor-tags",
} as const;

async function saveSpinner(ctx: FeatureTestContext, types: ScriptingTypes, materialGuid: string | null): Promise<PlacedClass> {
  const spinSpeed = varMember("ft-script-var-spin-speed", "SpinSpeed", "float", SPEED_BY_MODE.Medium, { category: "Spin" });
  const speedMode = varMember(SPINNER_VAR.speedMode, "SpeedMode", "enum", SPEED_MODE_ID.Medium, {
    typeClassId: types.speedMode.guid,
    category: "Spin",
  });
  const config = varMember(SPINNER_VAR.config, "Config", "struct", { [SPIN_FIELD.label]: "Spinner", [SPIN_FIELD.rate]: 1 }, {
    typeClassId: types.spinConfig,
    category: "Spin",
  });
  const actorTags = varMember(SPINNER_VAR.actorTags, "ActorTags", "struct", { Tags: [types.tags.scripting] }, {
    typeClassId: "engine:TagContainer",
  });
  const configs = varMember("ft-script-var-configs", "Configs", "struct", [
    { [SPIN_FIELD.label]: "Slow", [SPIN_FIELD.rate]: 3 },
    { [SPIN_FIELD.label]: "Fast", [SPIN_FIELD.rate]: 1 },
    { [SPIN_FIELD.label]: "Mid", [SPIN_FIELD.rate]: 2 },
  ], { typeClassId: types.spinConfig, container: "array", category: "Spin" });
  const elapsed = varMember("ft-script-var-elapsed", "Elapsed", "float", 0, { category: "Spin" });
  const pulseCount = varMember("ft-script-var-pulse-count", "PulseCount", "int", 0);
  const pulse: GraphClassMember = {
    id: "ft-script-evt-pulse",
    kind: "event",
    name: "Pulse",
    pins: [{ id: "Strength", name: "Strength", typeId: "float", direction: "out" }],
  };
  // Event Dispatcher: Begin Play binds Pulsed Echo to On Pulsed; each Pulse calls it.
  const onPulsed: GraphClassMember = {
    id: "ft-script-dispatcher-on-pulsed",
    kind: "dispatcher",
    name: "On Pulsed",
    pins: [{ id: "Strength", name: "Strength", typeId: "float", direction: "in" }],
  };
  const pulsedEcho: GraphClassMember = {
    id: "ft-script-evt-pulsed-echo",
    kind: "event",
    name: "Pulsed Echo",
    pins: [{ id: "Strength", name: "Strength", typeId: "float", direction: "out" }],
  };
  const onPulsedNode = (id: string, x: number, y: number, typeId: string, title: string) =>
    gNode(id, typeId, x, y, { title, memberId: onPulsed.id, name: onPulsed.name, implicitSelf: true, pins: onPulsed.pins });
  const describable: GraphClassMember = {
    id: "ft-script-iface-describable",
    kind: "interface",
    name: "FT_ScriptDescribable",
    assetGuid: types.describable,
  };
  const describe = describeMember("ft-script-fn-describe", types.describable);
  const structFields = { structGuid: types.spinConfig, fields: SPIN_CONFIG_FIELDS };
  const binding = (name: string, asset: string) => ({ Input: { Name: name, Asset: asset } });

  const components = [
    scaledMesh("prefab-mesh", "box", 0.8, materialGuid),
    comp("prefab-pulse", CLASS.pulseComponent),
  ];
  const graph = classGraph({
    members: [spinSpeed, speedMode, config, configs, actorTags, elapsed, pulseCount, pulse, onPulsed, pulsedEcho, COMPUTE_WAVE, describable, describe],
    components,
    nodes: [
      // Begin Play: ready print | Speed Mode switch | Tag branch | bind On Pulsed, then a delayed Pulse | sort Configs.
      gNode("begin", "flow.event.beginPlay", 0, 0),
      gNode("begin-steps", "flow.sequence", 220, 0, { count: 5 }),
      getVar("get-configs", configs, 220, -640),
      gNode("sort-configs", "array.sortByField", 480, -520, { fieldId: SPIN_FIELD.rate, "default:descending": true }),
      getVar("get-sorted-configs", configs, 480, -760),
      gNode("find-fast", "array.findByField", 760, -760, { fieldId: SPIN_FIELD.label, "default:value": "Fast" }),
      gNode("assert-sorted", "debug.assertEqual", 1000, -520, {
        "default:expected": 2,
        "default:message": "Sort Array by Field did not put Fast (the lowest Rate) last in Configs",
      }),
      printText("ready", 480, -240, "ft-script-spinner", "FT_ScriptSpinner Begin Play"),
      getVar("get-mode", speedMode, 220, 200),
      gNode("mode-switch", "enum.switch", 480, -60, { enumGuid: types.speedMode.guid, members: types.speedMode.members }),
      ...SPEED_MODES.map((mode, index) =>
        setVar(`speed-${mode.toLowerCase()}`, spinSpeed, 760, -180 + index * 120, SPEED_BY_MODE[mode])),
      getVar("get-tags", actorTags, 220, 420),
      gNode("has-tag", "tags.has", 480, 420, { "default:tag": types.tags.scripting, "default:exact": false }),
      gNode("tag-branch", "flow.branch", 760, 260),
      // Reroute knots: one carries Begin Play's third step into the Tag branch, one its condition.
      gNode("tag-exec-knot", "flow.reroute", 640, 200),
      gNode("tag-condition-knot", "flow.reroute", 640, 420),
      printText("tagged", 1000, 260, "ft-script-tag", "Spinner tagged FeatureTest.Scripting"),
      onPulsedNode("bind-pulsed", 480, 600, "flow.dispatcher.bind", "Bind Event to On Pulsed"),
      delay("pulse-delay", 760, 600, 2),
      callEvent("pulse-call", 1040, 600, pulse, { "default:Strength": 2.5 }),
      gNode(pulsedEcho.id, "flow.event.custom", 1240, 860, { title: "Event Pulsed Echo", name: pulsedEcho.name, pins: pulsedEcho.pins }),
      printText("pulsed-print", 1500, 860, "ft-script-pulsed", "On Pulsed reached its bound event"),
      // Pulse: count, add score through the Game Subsystem, print.
      gNode(pulse.id, "flow.event.custom", 0, 860, { title: "Event Pulse", name: pulse.name, pins: pulse.pins }),
      getVar("get-pulses", pulseCount, 0, 1020),
      gNode("next-pulse", "math.add", 220, 1020, { aType: "int", bType: "int", "default:b": 1 }),
      setVar("set-pulses", pulseCount, 440, 860),
      gNode("score-subsystem", "subsystem.get", 440, 1060, { classId: CLASS.scoreSubsystem }),
      callOn("add-score", 700, 860, CLASS.scoreSubsystem, ADD_SCORE, { "default:Amount": 1 }),
      format("pulse-text", 700, 1060, "Pulse {strength} (#{count})"),
      printText("pulse-print", 960, 860, "ft-script-pulse"),
      onPulsedNode("call-pulsed", 960, 1060, "flow.dispatcher.call", "Call On Pulsed"),
      // Input Action / Axis events (evaluated on Tick).
      gNode("on-pulse", "input.actionEvent", 0, 1300, {
        valueType: "button",
        "default:binding": binding("FT_ScriptPulse", types.pulseAction),
      }),
      callEvent("input-pulse", 260, 1300, pulse, { "default:Strength": 1 }),
      // Every Pulse press, from P, pad button 3 or a touch gesture, rumbles pad 0 and the device briefly.
      gNode("pulse-rumble", "input.setGamepadRumble", 520, 1300, {
        "default:index": 0,
        "default:intensity": 0.6,
        "default:durationMs": 150,
      }),
      gNode("pulse-vibrate", "input.vibrateDevice", 780, 1300, { "default:durationMs": 60 }),
      gNode("on-nudge", "input.axisEvent", 0, 1500, {
        valueType: "2d",
        "default:binding": binding("FT_ScriptNudge", types.nudgeAxis),
      }),
      gNode("nudge-axes", "vector.break2", 260, 1620),
      gNode("nudge-vector", "vector.make3", 460, 1620, { "default:y": 0 }),
      gNode("nudge-scale", "math.mul", 660, 1620, { aType: "vec3", bType: "float", "default:b": NUDGE_STEP }),
      gNode("nudge-self", "actor.getSelf", 660, 1780),
      gNode("nudge", "transform.addWorldOffset", 900, 1500),
      // Tick: Elapsed += dt, ComputeWave(Elapsed), yaw += dt * SpinSpeed * Rate * (1 + wave).
      gNode("tick", "flow.event.tick", 0, 1960),
      getVar("get-elapsed", elapsed, 0, 2120),
      gNode("next-elapsed", "math.add", 220, 2120),
      setVar("set-elapsed", elapsed, 440, 1960),
      callSelf("wave", 700, 1960, COMPUTE_WAVE),
      getVar("get-speed", spinSpeed, 0, 2300),
      getVar("get-config", config, 0, 2440),
      gNode("config-fields", "struct.break", 220, 2440, structFields),
      gNode("rate", "math.mul", 440, 2300),
      gNode("step", "math.mul", 660, 2300),
      gNode("factor", "math.add", 880, 2160, { "default:b": 1 }),
      gNode("yaw-step", "math.mul", 1100, 2220),
      gNode("yaw", "struct.makeRotator", 1320, 2220, { "default:pitch": 0, "default:roll": 0 }),
      gNode("spin-self", "actor.getSelf", 1100, 2440),
      gNode("current", "transform.getRotation", 1320, 2440),
      gNode("combined", "rotator.combine", 1540, 2300),
      gNode("turn", "transform.setRotation", 1760, 1960),
    ],
    edges: [
      gExec("begin", "begin-steps"),
      gWire("begin-steps", "then0", "ready", "execIn"),
      gWire("begin-steps", "then1", "mode-switch", "execIn"),
      gWire("begin-steps", "then2", "tag-exec-knot", "in"),
      gWire("tag-exec-knot", "out", "tag-branch", "execIn"),
      gWire("begin-steps", "then3", "bind-pulsed", "execIn"),
      gWire("begin-steps", "then4", "sort-configs", "execIn"),
      gWire("get-configs", "value", "sort-configs", "target"),
      gExec("sort-configs", "assert-sorted"),
      gWire("get-sorted-configs", "value", "find-fast", "array"),
      gWire("find-fast", "index", "assert-sorted", "actual"),
      gExec("bind-pulsed", "pulse-delay"),
      gWire(pulsedEcho.id, "OutputDelegate", "bind-pulsed", "event"),
      gExec(pulsedEcho.id, "pulsed-print"),
      gWire("get-mode", "value", "mode-switch", "value"),
      ...SPEED_MODES.map((mode) => gWire("mode-switch", `case:${SPEED_MODE_ID[mode]}`, `speed-${mode.toLowerCase()}`, "execIn")),
      gWire("get-tags", "value", "has-tag", "container"),
      gWire("has-tag", "out", "tag-condition-knot", "in"),
      gWire("tag-condition-knot", "out", "tag-branch", "condition"),
      gWire("tag-branch", "true", "tagged", "execIn"),
      gExec("pulse-delay", "pulse-call"),

      gExec(pulse.id, "set-pulses"),
      gWire("get-pulses", "value", "next-pulse", "a"),
      gWire("next-pulse", "out", "set-pulses", "value"),
      gWire("set-pulses", "execOut", "add-score", "exec"),
      gWire("score-subsystem", "subsystem", "add-score", "target"),
      gWire("add-score", "then", "pulse-print", "execIn"),
      gWire(pulse.id, "Strength", "pulse-text", fmtArg("strength")),
      gWire("set-pulses", "out", "pulse-text", fmtArg("count")),
      gWire("pulse-text", "out", "pulse-print", "inString"),
      gExec("pulse-print", "call-pulsed"),
      gWire(pulse.id, "Strength", "call-pulsed", "Strength"),

      gWire("on-pulse", "started", "input-pulse", "execIn"),
      gExec("input-pulse", "pulse-rumble"),
      gExec("pulse-rumble", "pulse-vibrate"),
      gWire("on-nudge", "held", "nudge", "execIn"),
      gWire("on-nudge", "value", "nudge-axes", "in"),
      gWire("nudge-axes", "x", "nudge-vector", "x"),
      gWire("nudge-axes", "y", "nudge-vector", "z"),
      gWire("nudge-vector", "out", "nudge-scale", "a"),
      gWire("nudge-scale", "out", "nudge", "offset"),
      gWire("nudge-self", "out", "nudge", "target"),

      gExec("tick", "set-elapsed"),
      gWire("get-elapsed", "value", "next-elapsed", "a"),
      gWire("tick", "deltaSeconds", "next-elapsed", "b"),
      gWire("next-elapsed", "out", "set-elapsed", "value"),
      gWire("set-elapsed", "execOut", "wave", "exec"),
      gWire("set-elapsed", "out", "wave", "Time"),
      gWire("wave", "then", "turn", "execIn"),
      gWire("get-speed", "value", "rate", "a"),
      gWire("get-config", "value", "config-fields", "in"),
      gWire("config-fields", SPIN_FIELD.rate, "rate", "b"),
      gWire("tick", "deltaSeconds", "step", "a"),
      gWire("rate", "out", "step", "b"),
      gWire("wave", "Value", "factor", "a"),
      gWire("step", "out", "yaw-step", "a"),
      gWire("factor", "out", "yaw-step", "b"),
      gWire("yaw-step", "out", "yaw", "yaw"),
      gWire("spin-self", "out", "current", "target"),
      gWire("spin-self", "out", "turn", "target"),
      gWire("current", "out", "combined", "a"),
      gWire("yaw", "out", "combined", "b"),
      gWire("combined", "out", "turn", "rotation"),
    ],
    functionGraphs: {
      [COMPUTE_WAVE.id]: fnGraph(COMPUTE_WAVE, {
        nodes: [callStatic("wave-library", 400, 240, CLASS.mathLib, LIB_WAVE, { "default:Amplitude": 0.5, pure: true })],
        edges: [
          gWire(inputId(COMPUTE_WAVE), "Time", "wave-library", "Time"),
          gWire("wave-library", "Value", outputId(COMPUTE_WAVE), "Value"),
        ],
      }),
      [describe.id]: fnGraph(describe, {
        nodes: [
          getVar("describe-config", config, 300, 240),
          gNode("describe-fields", "struct.break", 520, 240, structFields),
        ],
        edges: [
          gWire("describe-config", "value", "describe-fields", "in"),
          gWire("describe-fields", SPIN_FIELD.label, outputId(describe), "Label"),
        ],
      }),
    },
  });
  const ref = await saveClass(ctx, CLASS.spinner, "Actor", graph);
  return { ref, components };
}

/**
 * The Fast Spinner's `ComputeWave` scale: it calls its parent's at twice the Time and triples it, so its wave is
 * 1.5 × sin(2 × Time) (the parent's is 0.5 × sin(Time)). The Interface Probe asserts it at Time π/4.
 */
const FAST_WAVE = { timeScale: 2, valueScale: 3, probeTime: Math.PI / 4, probeValue: 1.5 } as const;

/** Child Class: overrides `ComputeWave` (Call Parent Function at a faster rate, so it reverses sooner) and the interface `Describe`. */
async function saveSpinnerFast(ctx: FeatureTestContext, types: ScriptingTypes): Promise<void> {
  const wave = fnMember("ft-script-fn-compute-wave-fast", COMPUTE_WAVE.name, WAVE_PINS, {
    overrides: { classId: CLASS.spinner, memberId: COMPUTE_WAVE.id },
    category: "Spin",
  });
  const describe = describeMember("ft-script-fn-describe-fast", types.describable);
  const graph = classGraph({
    members: [wave, describe],
    functionGraphs: {
      [wave.id]: fnGraph(wave, {
        nodes: [
          gNode("fast-double", "math.mul", 300, 220, { "default:b": FAST_WAVE.timeScale }),
          // Call ComputeWave Parent: the Spinner's own wave, at the doubled Time.
          gNode("fast-parent", "functions.callParent", 500, 120, {
            title: "Call ComputeWave Parent", memberId: COMPUTE_WAVE.id, functionName: COMPUTE_WAVE.name, pins: wave.pins,
          }),
          gNode("fast-amplitude", "math.mul", 760, 220, { "default:b": FAST_WAVE.valueScale }),
        ],
        edges: [
          gWire(inputId(wave), "exec", "fast-parent", "exec"),
          gWire("fast-parent", "then", outputId(wave), "then"),
          gWire(inputId(wave), "Time", "fast-double", "a"),
          gWire("fast-double", "out", "fast-parent", "Time"),
          gWire("fast-parent", "Value", "fast-amplitude", "a"),
          gWire("fast-amplitude", "out", outputId(wave), "Value"),
        ],
      }, false),
      [describe.id]: literalOutput(describe, "Label", "Fast Spinner (override)"),
    },
    // Keeps spinning while `ft_system pause` pauses the game, beside the plain Spinners that stop.
    actorDefaults: { tickOnPause: true },
  });
  await saveClass(ctx, CLASS.spinnerFast, CLASS.spinner, graph);
}

/** The Stepped Spinner's Root Scale: its inherited box is wide and flat. */
const SPINNER_STEPPED_ROOT_SCALE: RootScale = [1.5, 0.5, 1.5];

/**
 * Child Class with a Tick Interval of 0.25 s: the inherited Event Tick runs four times a second with the time since
 * the last one, so it turns as fast as a Spinner on average, in visible steps. Its Root Scale flattens the box it
 * inherits, in every placed and spawned copy.
 */
async function saveSpinnerStepped(ctx: FeatureTestContext): Promise<void> {
  await saveClass(ctx, CLASS.spinnerStepped, CLASS.spinner, classGraph({
    actorDefaults: { tickInterval: 0.25, rootScale: SPINNER_STEPPED_ROOT_SCALE },
  }));
}

/** Scene Subsystem: counts spawned scene actors, names Spawn Actor results, reports streaming. */
async function saveSceneWatcher(ctx: FeatureTestContext): Promise<void> {
  const spawnedActors = varMember("ft-game-var-spawned-actors", "SpawnedActors", "int", 0);
  const graph = classGraph({
    members: [spawnedActors],
    nodes: [
      gNode("spawned", "flow.event.sceneActorSpawned", 0, 0),
      getVar("get-spawned", spawnedActors, 0, 160),
      gNode("next-spawned", "math.add", 220, 160, { aType: "int", bType: "int", "default:b": 1 }),
      setVar("set-spawned", spawnedActors, 440, 0),
      cast("as-spawned", 680, 0, CLASS.spawned),
      gNode("spawned-name", "object.getDisplayName", 920, 180),
      format("spawned-text", 1140, 180, "Spawned {name}"),
      printText("spawned-print", 1360, 0, "ft-game-spawned"),
      gNode("streamed", "flow.event.streamedSceneLoaded", 0, 400),
      gNode("loader-name", "actor.getName", 220, 540),
      format("streamed-text", 440, 540, "Streamed scene loaded by {loader}"),
      printText("streamed-print", 660, 400, "ft-stream", undefined, 6),
      gNode("unstreamed", "flow.event.streamedSceneUnloaded", 0, 720),
      printText("unstreamed-print", 220, 720, "ft-stream", "Streamed scene unloaded", 6),
    ],
    edges: [
      gExec("spawned", "set-spawned"),
      gWire("get-spawned", "value", "next-spawned", "a"),
      gWire("next-spawned", "out", "set-spawned", "value"),
      gExec("set-spawned", "as-spawned"),
      gWire("spawned", "actor", "as-spawned", "object"),
      gExec("as-spawned", "spawned-print", "success"),
      gWire("as-spawned", "result", "spawned-name", "object"),
      gWire("spawned-name", "name", "spawned-text", fmtArg("name")),
      gWire("spawned-text", "out", "spawned-print", "inString"),
      gExec("streamed", "streamed-print"),
      gWire("streamed", "streamingActor", "loader-name", "target"),
      gWire("loader-name", "out", "streamed-text", fmtArg("loader")),
      gWire("streamed-text", "out", "streamed-print", "inString"),
      gExec("unstreamed", "unstreamed-print"),
    ],
  });
  await saveClass(ctx, CLASS.sceneWatcher, "SceneSubsystem", graph);
}

/**
 * Game Instance (Project Settings): On Init flags Booted; On First Scene
 * Loaded prints the scene, spawns `FT_ScriptSpawned` with Spawn Actor
 * Deferred when the Scripting zone exists (its SpawnZone through the node's
 * Expose on Spawn input, its SpawnedBy with a Set on the typed result before
 * Begin Play; Finish Deferred Spawn Actor's typed Out reads SpawnZone back
 * without a Cast) and runs the `ft_stats` console command. On Game Loaded prints once
 * a Load Game, such as the Save Probe's, has restored the saved state. Show Scene Loading (`ft_travel`) prints Get
 * Scene Loading Progress ten times a second until the Scene has loaded.
 */
async function saveGameInstance(ctx: FeatureTestContext, types: ScriptingTypes): Promise<void> {
  // The Game Instance hears the Interface Probe's Global Scored as every receiver does: no target, no binding.
  const scored = scoredReceiver(types.scored, "gi", 0, 860, "ft-script-global-game-instance", "Game Instance");
  const graph = classGraph({
    members: [GI_BOOTED, GI_OBJECT_CLASS, GI_OBJECT_TICKS, GI_SHOW_LOADING],
    nodes: [
      gNode("init", "flow.event.init", 0, 0),
      setVar("set-booted", GI_BOOTED, 220, 0, true),
      logLine("booted-log", 460, 0, "FT_GameInstance initialized"),
      gNode("first-scene", "flow.event.firstSceneLoaded", 0, 240),
      format("scene-text", 220, 400, "FeatureTest loaded {scene}"),
      printText("scene-print", 460, 240, "ft-game-scene", undefined, 6),
      delay("settle", 700, 240, 0.5),
      gNode("find-spinner", "actor.getOfClass", 700, 420, { "default:classId": CLASS.spinner }),
      gNode("has-scripting-zone", "actor.isValid", 940, 420),
      gNode("zone-branch", "flow.branch", 940, 240),
      gNode("spawn-pose", "struct.makeTransform", 1180, 420, {
        "default:location": vec(zonePoint("scripting", [0, 4, 5])),
        "default:rotation": ZERO_ROTATOR,
      }),
      gNode("spawn", "actor.deferredSpawn", 1180, 240, {
        "default:classId": CLASS.spawned,
        // The Expose on Spawn input of SpawnZone, by its member id.
        [`default:${SPAWN_ZONE.id}`]: "Scripting",
      }),
      setVarOn("set-spawned-by", SPAWNED_BY, CLASS.spawned, 1660, 240, "FT_GameInstance"),
      gNode("finish-spawn", "actor.finishDeferredSpawn", 1900, 240),
      gNode("assert-spawned", "debug.assertIsValid", 2140, 240, { "default:message": "Game Instance could not spawn FT_ScriptSpawned" }),
      getVarOn("spawned-zone", SPAWN_ZONE, CLASS.spawned, 2140, 420),
      gNode("assert-zone", "debug.assertEqual", 2380, 240, {
        "default:expected": "Scripting", "default:message": "Expose on Spawn did not set SpawnZone",
      }),
      // 1.75 s after Begin Play with `settle`: the streamed room's Spinner is there to count (`STREAM_DELAY_SECONDS`), and
      // no Spinner has scored its first Pulse yet (`pulse-delay`, 2 s).
      delay("stats-delay", 2620, 240, 1.25),
      gNode("stats", "debug.executeConsoleCommand", 2860, 240, { "default:command": "ft_stats" }),
      gNode("assert-stats", "debug.assert", 3100, 400, { "default:condition": false, "default:message": "The ft_stats console command failed" }),
      printText("stats-print", 3340, 240, "ft-game-stats", undefined, 8),
      gNode("game-loaded", "flow.event.gameLoaded", 0, 640),
      printText("restored-print", 220, 640, "ft-data-save-restored", "Save Game restored the Save Probe"),
      ...scored.nodes,
      gNode(GI_SHOW_LOADING.id, "flow.event.custom", 0, 1160, { title: "Event Show Scene Loading", name: GI_SHOW_LOADING.name, pins: GI_SHOW_LOADING.pins }),
      gNode("loading-progress", "gameInstance.getSceneLoadingProgress", 0, 1340),
      gNode("loading-hundredths", "math.mul", 240, 1340, { "default:b": 100 }),
      gNode("loading-percent", "math.round", 460, 1340),
      format("loading-text", 680, 1340, "Loading Scene: {percent}%"),
      printText("loading-print", 240, 1160, "ft-game-scene-loading"),
      gNode("still-loading", "math.less", 460, 1480, { "default:b": 1 }),
      gNode("loading-branch", "flow.branch", 460, 1160),
      delay("loading-wait", 680, 1160, 0.1),
    ],
    edges: [
      ...scored.edges,
      ...gChain("init", "set-booted", "booted-log"),
      gExec("game-loaded", "restored-print"),
      ...gChain(GI_SHOW_LOADING.id, "loading-print", "loading-branch"),
      gWire("loading-branch", "true", "loading-wait", "execIn"),
      gExec("loading-wait", "loading-print"),
      gWire("loading-progress", "progress", "loading-hundredths", "a"),
      gWire("loading-hundredths", "out", "loading-percent", "in"),
      gWire("loading-percent", "out", "loading-text", fmtArg("percent")),
      gWire("loading-text", "out", "loading-print", "inString"),
      gWire("loading-progress", "progress", "still-loading", "a"),
      gWire("still-loading", "out", "loading-branch", "condition"),
      ...gChain("first-scene", "scene-print", "settle", "zone-branch"),
      gWire("first-scene", "sceneName", "scene-text", fmtArg("scene")),
      gWire("scene-text", "out", "scene-print", "inString"),
      gWire("find-spinner", "out", "has-scripting-zone", "target"),
      gWire("has-scripting-zone", "out", "zone-branch", "condition"),
      gWire("zone-branch", "true", "spawn", "execIn"),
      gWire("spawn-pose", "out", "spawn", "transform"),
      ...gChain("spawn", "set-spawned-by", "finish-spawn", "assert-spawned", "assert-zone", "stats-delay", "stats"),
      // The command prints its numbers from Completed; Failed trips the assert.
      gExec("stats", "stats-print", "completed"),
      gExec("stats", "assert-stats", "failed"),
      // Spawn Actor Deferred's Out is typed as FT_ScriptSpawned, and Finish Deferred Spawn Actor's as what it is given.
      gWire("spawn", "out", "set-spawned-by", "target"),
      gWire("spawn", "out", "finish-spawn", "actor"),
      gWire("finish-spawn", "out", "assert-spawned", "object"),
      gWire("finish-spawn", "out", "spawned-zone", "target"),
      gWire("spawned-zone", "value", "assert-zone", "actual"),
      gWire("stats", "output", "stats-print", "inString"),
    ],
    // Its Object Ticks counter keeps counting while `ft_system pause` pauses the game.
    gameInstanceDefaults: { tickOnPause: true },
  });
  await saveClass(ctx, CLASS.gameInstance, "GameInstance", graph);
}

/**
 * Calls `Describe` on both Spinner Classes and reads Game Instance variables through a Cast, then calls the Global
 * Event Scored, which it receives too, as does the Game Instance.
 */
/** Variables of the Interface Probe whose values the placed probe sets for itself. */
const PROBE_VAR = { route: "ft-script-var-route", loads: "ft-script-var-loads", buddy: "ft-script-var-buddy" } as const;

async function saveInterfaceProbe(
  ctx: FeatureTestContext,
  types: ScriptingTypes,
  font: string,
  materialGuid: string | null,
): Promise<PlacedClass> {
  const components = [
    scaledMesh("prefab-mesh", "sphere", 0.7, materialGuid),
    textLabel("prefab-label", "Interface Probe", font, [0, 1, 0]),
  ];
  // Empty in the Class: the placed probe holds its own Array, Map and actor.
  const route = varMember(PROBE_VAR.route, "Route", "int", [], { container: "array" });
  const loads = varMember(PROBE_VAR.loads, "Loads", "int", [], { container: "map", keyTypeId: "string" });
  const buddy = varMember(PROBE_VAR.buddy, "Buddy", "object", undefined, { typeClassId: CLASS.spinner });
  const scored = scoredReceiver(types.scored, "probe", 0, 560, "ft-script-global-probe", "Interface Probe");
  const graph = classGraph({
    members: [route, loads, buddy],
    components,
    nodes: [
      gNode("begin", "flow.event.beginPlay", 0, 0),
      delay("settle", 220, 0, 1),
      gNode("find-fast", "actor.getOfClass", 220, 180, { "default:classId": CLASS.spinnerFast }),
      gNode("find-base", "actor.getOfClass", 220, 300, { "default:classId": CLASS.spinner }),
      gNode("assert-fast", "debug.assertIsValid", 440, 0, { "default:message": "Interface Probe found no Fast Spinner" }),
      gNode("describe-fast", "interface.call", 660, 0, describeCall(types.describable)),
      gNode("describe-base", "interface.call", 880, 0, describeCall(types.describable)),
      // The Fast Spinner's ComputeWave override runs its parent's at twice the Time and triples it: 1.5 at π/4.
      callOn("fast-wave", 1100, 0, CLASS.spinner, COMPUTE_WAVE, { "default:Time": FAST_WAVE.probeTime }),
      gNode("assert-fast-wave", "debug.assertEqual", 1320, 0, {
        "default:expected": FAST_WAVE.probeValue, "default:message": "The Fast Spinner's ComputeWave did not scale its parent's wave",
      }),
      gNode("game-instance", "gameInstance.get", 1320, 220),
      cast("as-game-instance", 1540, 0, CLASS.gameInstance),
      getVarOn("get-booted", GI_BOOTED, CLASS.gameInstance, 1780, 220),
      gNode("assert-booted", "debug.assert", 1780, 0, { "default:message": "Game Instance did not run On Init before Begin Play" }),
      gNode("assert-game-instance", "debug.assert", 1780, -160, {
        "default:condition": false,
        "default:message": `Get Game Instance did not return a ${CLASS.gameInstance}`,
      }),
      getVarOn("get-object-class", GI_OBJECT_CLASS, CLASS.gameInstance, 1780, 340),
      format("report-text", 2000, 220, "Describe {fast} | {base} - Game Instance booted {booted}, object class {object}"),
      printText("report", 2240, 0, "ft-script-interface", undefined, 8),
      // The placed probe's own values: three stops, 4 crates and the Fast Spinner.
      getVar("get-route", route, 2480, 200),
      gNode("route-length", "array.length", 2700, 200),
      gNode("assert-route", "debug.assertEqual", 2920, 0, { "default:expected": 3, "default:message": "The placed Interface Probe lost its own Route" }),
      getVar("get-loads", loads, 2920, 240),
      gNode("crates", "map.get", 3140, 240, { "default:key": "crate" }),
      gNode("assert-loads", "debug.assertEqual", 3360, 0, { "default:expected": 4, "default:message": "The placed Interface Probe lost its own Loads" }),
      getVar("get-buddy", buddy, 3360, 240),
      gNode("assert-buddy", "debug.assertIsValid", 3580, 0, { "default:message": "The placed Interface Probe's Buddy is not the actor it names" }),
      gNode("call-scored", "globalEvent.call", 2480, 0, scoredNode(types.scored, "call", { "default:ft-scored-points": 5, "default:ft-scored-source": "Interface Probe" })),
      ...scored.nodes,
    ],
    edges: [
      ...gChain("begin", "settle", "assert-fast", "describe-fast", "describe-base"),
      gWire("describe-base", "execOut", "fast-wave", "exec"),
      gWire("fast-wave", "then", "assert-fast-wave", "execIn"),
      gExec("assert-fast-wave", "as-game-instance"),
      gWire("find-fast", "out", "fast-wave", "target"),
      gWire("fast-wave", "Value", "assert-fast-wave", "actual"),
      gExec("as-game-instance", "assert-booted", "success"),
      gExec("as-game-instance", "assert-game-instance", "failed"),
      ...gChain("assert-booted", "report", "call-scored"),
      ...gChain("call-scored", "assert-route", "assert-loads", "assert-buddy"),
      gWire("get-route", "value", "route-length", "array"),
      gWire("route-length", "out", "assert-route", "actual"),
      gWire("get-loads", "value", "crates", "map"),
      gWire("crates", "out", "assert-loads", "actual"),
      gWire("get-buddy", "value", "assert-buddy", "object"),
      ...scored.edges,
      gWire("get-booted", "value", "assert-booted", "condition"),
      gWire("find-fast", "out", "assert-fast", "object"),
      gWire("find-fast", "out", "describe-fast", "target"),
      gWire("find-base", "out", "describe-base", "target"),
      gWire("game-instance", "gameInstance", "as-game-instance", "object"),
      gWire("as-game-instance", "result", "get-booted", "target"),
      gWire("as-game-instance", "result", "get-object-class", "target"),
      gWire("describe-fast", "Label", "report-text", fmtArg("fast")),
      gWire("describe-base", "Label", "report-text", fmtArg("base")),
      gWire("get-booted", "value", "report-text", fmtArg("booted")),
      gWire("get-object-class", "value", "report-text", fmtArg("object")),
      gWire("report-text", "out", "report", "inString"),
    ],
  });
  const ref = await saveClass(ctx, CLASS.interfaceProbe, "Actor", graph);
  return { ref, components };
}

/**
 * Object lifetime in Play: Begin Play keeps an FT_ScriptDataObject in a
 * variable; Make Ticker and Drop Ticker, which never wait, hold an
 * FT_ScriptTicker only in Ticker, so nothing else keeps it once Drop Ticker
 * clears it and runs Collect Garbage. Begin Play then asserts that the ticker
 * ticked, stopped once collected, and that the kept object is still valid.
 */
/** The Feature Test's Camera Shake assets: a noise hit faded by a Float Curve, an endless sine sway and a keyed Curves path. */
export interface FeatureTestCameraShakes {
  hit: string;
  sway: string;
  path: string;
}

const cameraShakesByContext = new WeakMap<FeatureTestContext, FeatureTestCameraShakes>();

/** The Camera Shake assets `buildFeatureTestScripting` made, for areas built after it (the overlay layer's camera rig). */
export function featureTestCameraShakes(ctx: FeatureTestContext): FeatureTestCameraShakes {
  const shakes = cameraShakesByContext.get(ctx);
  if (!shakes) throw new Error("Feature Test Camera Shakes are built with the scripting area.");
  return shakes;
}

async function saveCameraShakes(ctx: FeatureTestContext): Promise<FeatureTestCameraShakes> {
  const key = (Time: number, Value: unknown, zero: unknown) => ({ Time, Value, Interpolation: "linear", ArriveTangent: zero, LeaveTangent: zero });
  const curve = (keys: unknown[]) => ({ curve: { Keys: keys, Before: "constant", After: "constant" } });
  const zero3 = { x: 0, y: 0, z: 0 };
  const fade = (await ctx.createAsset("FloatCurve", DATA_FOLDER, "FT_CameraShakeFade", {
    payload: () => curve([key(0, 1, 0), key(0.6, 0, 0)]),
  })).guid;
  const pathCurve = (await ctx.createAsset("VectorCurve", DATA_FOLDER, "FT_CameraShakePathCurve", {
    payload: () => curve([key(0, zero3, zero3), key(0.25, { x: m(0.08), y: m(-0.05), z: 0 }, zero3), key(0.5, { x: m(-0.06), y: m(0.04), z: 0 }, zero3), key(1, zero3, zero3)]),
  })).guid;
  const shake = async (name: string, payload: Partial<CameraShakePayload>) => (await ctx.createAsset("CameraShake", SCRIPT_FOLDER, name, {
    payload: () => ({ ...createDefaultCameraShakePayload(), ...payload }) as unknown as Record<string, unknown>,
  })).guid;
  const shakes = {
    hit: await shake("FT_CameraShakeHit", { pattern: "noise", duration: 0.6, intensityCurveGuid: fade }),
    sway: await shake("FT_CameraShakeSway", {
      pattern: "sine", duration: 0, blendInTime: 0.3, blendOutTime: 0.3,
      locationAmplitude: { x: m(0.02), y: m(0.03), z: 0 }, locationFrequency: { x: 0.5, y: 0.8, z: 0 },
      rotationAmplitude: { pitch: 0.4, yaw: 0.3, roll: 0.6 }, rotationFrequency: { pitch: 0.7, yaw: 0.5, roll: 0.6 },
    }),
    path: await shake("FT_CameraShakePath", { pattern: "curves", duration: 1, blendOutTime: 0.2, locationCurveGuid: pathCurve }),
  };
  cameraShakesByContext.set(ctx, shakes);
  return shakes;
}

/**
 * Every Camera Shake node on the main view: a scaled noise hit, a world sway that it pauses, resumes and halves,
 * and a Curves path; then Stop (blending) and Stop All (at once), asserting each handle's state on the way.
 */
async function saveCameraShakeProbe(ctx: FeatureTestContext, shakes: FeatureTestCameraShakes, font: string, materialGuid: string | null): Promise<PlacedClass> {
  const components = [
    scaledMesh("prefab-mesh", "box", 0.6, materialGuid),
    textLabel("prefab-label", "Camera Shake Probe", font, [0, 1, 0]),
  ];
  const graph = classGraph({
    components,
    nodes: [
      gNode("begin", "flow.event.beginPlay", 0, 0),
      delay("settle", 240, 0, 1),
      gNode("hit", "camera.playShake", 480, 0, { "default:shake": shakes.hit, "default:scale": 0.5 }),
      gNode("hit-playing", "camera.isShakePlaying", 720, 240),
      gNode("assert-hit", "debug.assert", 720, 0, { "default:message": "Play Camera Shake started no shake" }),
      gNode("sway", "camera.playWorldShake", 960, 0, {
        "default:shake": shakes.sway, "default:epicenter": vec(metrePoint([-32, 1, 64])), "default:innerRadius": m(12), "default:outerRadius": m(60),
      }),
      gNode("pause", "camera.pauseShake", 1200, 0),
      gNode("sway-paused", "camera.isShakePaused", 1440, 240),
      gNode("assert-paused", "debug.assert", 1440, 0, { "default:message": "Pause Camera Shake did not pause it" }),
      gNode("resume", "camera.resumeShake", 1680, 0),
      gNode("halve", "camera.setShakeScale", 1920, 0, { "default:scale": 0.5 }),
      gNode("path", "camera.playShake", 2160, 0, { "default:shake": shakes.path }),
      delay("shaking", 2400, 0, 1.5),
      gNode("stop-sway", "camera.stopShake", 2640, 0),
      gNode("stop-all", "camera.stopAllShakes", 2880, 0, { "default:immediately": true }),
      gNode("path-playing", "camera.isShakePlaying", 3120, 240),
      gNode("path-stopped", "boolean.not", 3120, 400),
      gNode("assert-stopped", "debug.assert", 3120, 0, { "default:message": "Stop All Camera Shakes left a shake playing" }),
      printText("report", 3360, 0, "ft-script-camera-shake", "Camera Shake: hit, world sway, path, stopped", 8),
    ],
    edges: [
      ...gChain("begin", "settle", "hit", "assert-hit", "sway", "pause", "assert-paused", "resume", "halve", "path", "shaking",
        "stop-sway", "stop-all", "assert-stopped", "report"),
      gWire("hit", "handle", "hit-playing", "handle"),
      gWire("hit-playing", "playing", "assert-hit", "condition"),
      ...["pause", "sway-paused", "resume", "halve", "stop-sway"].map((target) => gWire("sway", "handle", target, "handle")),
      gWire("sway-paused", "paused", "assert-paused", "condition"),
      gWire("path", "handle", "path-playing", "handle"),
      gWire("path-playing", "playing", "path-stopped", "in"),
      gWire("path-stopped", "out", "assert-stopped", "condition"),
    ],
  });
  const ref = await saveClass(ctx, CLASS.cameraShakeProbe, "Actor", graph);
  return { ref, components };
}

async function saveObjectProbe(ctx: FeatureTestContext, font: string, materialGuid: string | null): Promise<PlacedClass> {
  const kept = varMember("ft-script-var-kept-object", "KeptObject", "object", null, { typeClassId: CLASS.dataObject });
  const ticker = varMember("ft-script-var-ticker", "Ticker", "object", null, { typeClassId: CLASS.ticker });
  const ticksAtCollection = varMember("ft-script-var-ticks-at-collection", "TicksAtCollection", "float", 0);
  // Never set: an empty Ticker reference that clears Ticker.
  const noTicker = varMember("ft-script-var-no-ticker", "NoTicker", "object", null, { typeClassId: CLASS.ticker });
  const makeTicker: GraphClassMember = { id: "ft-script-evt-make-ticker", kind: "event", name: "Make Ticker", pins: [] };
  const dropTicker: GraphClassMember = { id: "ft-script-evt-drop-ticker", kind: "event", name: "Drop Ticker", pins: [] };
  const components = [
    scaledMesh("prefab-mesh", "box", 0.6, materialGuid),
    textLabel("prefab-label", "Object Probe", font, [0, 1, 0]),
  ];
  const graph = classGraph({
    members: [kept, ticker, ticksAtCollection, noTicker, makeTicker, dropTicker],
    components,
    nodes: [
      gNode("begin", "flow.event.beginPlay", 0, 0),
      delay("settle", 220, 0, 1),
      gNode("make-kept", "object.create", 440, 0, {
        "default:class": CLASS.dataObject,
        // The Expose on Spawn input of Note, by its member id.
        [`default:${DATA_OBJECT_NOTE.id}`]: KEPT_OBJECT_NOTE,
      }),
      setVar("set-kept", kept, 680, 0),
      callEvent("call-make-ticker", 920, 0, makeTicker, {}),
      delay("ticking", 1160, 0, 0.5),
      gNode("game-instance", "gameInstance.get", 1160, 240),
      cast("as-game-instance", 1400, 0, CLASS.gameInstance),
      getVarOn("get-ticks", GI_OBJECT_TICKS, CLASS.gameInstance, 1400, 240),
      gNode("ticked", "math.greater", 1640, 240),
      gNode("assert-ticked", "debug.assert", 1640, 0, { "default:message": "A Tickable Object made by Create Object did not tick" }),
      gNode("assert-game-instance", "debug.assert", 1640, -160, {
        "default:condition": false,
        "default:message": `Get Game Instance did not return a ${CLASS.gameInstance}`,
      }),
      callEvent("call-drop-ticker", 1880, 0, dropTicker, {}),
      delay("collected", 2120, 0, 0.25),
      setVar("set-at-collection", ticksAtCollection, 2360, 0),
      delay("after", 2600, 0, 0.25),
      getVar("get-at-collection", ticksAtCollection, 2600, 240),
      gNode("assert-stopped", "debug.assertEqual", 2840, 0, { "default:message": "A collected object kept ticking" }),
      getVar("get-kept", kept, 2840, 240),
      gNode("assert-kept", "debug.assertIsValid", 3080, 0, { "default:message": "A referenced object was collected" }),
      callOn("describe-kept", 3080, 240, CLASS.dataObject, DATA_OBJECT_DESCRIBE, { pure: true }),
      gNode("assert-described", "debug.assertEqual", 3320, 0, {
        "default:expected": KEPT_OBJECT_NOTE,
        "default:message": "Create Object did not set the kept object's Note, or a Pure Call of DescribeObject did not return it",
      }),
      format("report-text", 3320, 240, "Objects: kept {note}, {ticks} ticks before Collect Garbage"),
      printText("report", 3560, 0, "ft-script-objects", undefined, 8),
      gNode(makeTicker.id, "flow.event.custom", 0, 600, { title: "Event Make Ticker", name: makeTicker.name, pins: makeTicker.pins }),
      gNode("make-ticker", "object.create", 240, 600, { "default:class": CLASS.ticker }),
      setVar("set-ticker", ticker, 480, 600),
      gNode(dropTicker.id, "flow.event.custom", 0, 900, { title: "Event Drop Ticker", name: dropTicker.name, pins: dropTicker.pins }),
      setVar("drop-ticker", ticker, 240, 900),
      getVar("get-no-ticker", noTicker, 240, 1100),
      gNode("collect", "object.collectGarbage", 480, 900),
    ],
    edges: [
      ...gChain("begin", "settle", "make-kept", "set-kept", "call-make-ticker", "ticking", "as-game-instance"),
      gExec("as-game-instance", "assert-ticked", "success"),
      gExec("as-game-instance", "assert-game-instance", "failed"),
      ...gChain("assert-ticked", "call-drop-ticker", "collected", "set-at-collection", "after", "assert-stopped", "assert-kept", "assert-described",
        "report"),
      gWire("make-kept", "object", "set-kept", "value"),
      gWire("game-instance", "gameInstance", "as-game-instance", "object"),
      gWire("as-game-instance", "result", "get-ticks", "target"),
      gWire("get-ticks", "value", "ticked", "a"),
      gWire("ticked", "out", "assert-ticked", "condition"),
      gWire("get-ticks", "value", "set-at-collection", "value"),
      gWire("get-ticks", "value", "assert-stopped", "actual"),
      gWire("get-at-collection", "value", "assert-stopped", "expected"),
      gWire("get-kept", "value", "assert-kept", "object"),
      gWire("get-kept", "value", "describe-kept", "target"),
      gWire("describe-kept", "Text", "report-text", fmtArg("note")),
      gWire("describe-kept", "Text", "assert-described", "actual"),
      gWire("get-at-collection", "value", "report-text", fmtArg("ticks")),
      gWire("report-text", "out", "report", "inString"),
      ...gChain(makeTicker.id, "make-ticker", "set-ticker"),
      gWire("make-ticker", "object", "set-ticker", "value"),
      ...gChain(dropTicker.id, "drop-ticker", "collect"),
      gWire("get-no-ticker", "value", "drop-ticker", "value"),
    ],
  });
  const ref = await saveClass(ctx, CLASS.objectProbe, "Actor", graph);
  return { ref, components };
}

/**
 * `FT_ScriptPalette`, the project color palette the Palette Probe reads. Its ids are fixed so graph literals can
 * name them; it is added beside any palettes the project already has. A different palette with its name fails the
 * build, since the probe also finds it by name.
 */
const FT_PALETTE: ColorPalette = {
  id: "ft-script-palette",
  name: "FT_ScriptPalette",
  swatches: [
    { id: "ft-script-palette-signal", name: "Signal", color: [0.95, 0.4, 0.1, 1] },
    { id: "ft-script-palette-calm", name: "Calm", color: [0.15, 0.55, 0.9, 1] },
  ],
};

function addFeatureTestPalette(ctx: FeatureTestContext): void {
  ctx.patchSettings((settings) => {
    const palettes = settings.colorPalettes;
    if (palettes.some((palette) => palette.id === FT_PALETTE.id)) return settings;
    const sameName = palettes.find((palette) => palette.name.trim().toLowerCase() === FT_PALETTE.name.toLowerCase());
    if (sameName) throw new Error(`FeatureTest palette "${FT_PALETTE.name}" is taken by palette ${sameName.id}.`);
    return { ...settings, colorPalettes: [...palettes, structuredClone(FT_PALETTE)] };
  });
}

/**
 * Palette Color: a Tint variable and an Accents array reference `FT_ScriptPalette` swatches; Begin Play resolves
 * Tint (Get Palette Color), finds colors and palettes by name, compares references and prints the Tint color.
 */
async function savePaletteProbe(ctx: FeatureTestContext, font: string, materialGuid: string | null): Promise<PlacedClass> {
  addFeatureTestPalette(ctx);
  const [signal, calm] = FT_PALETTE.swatches.map((swatch) => ({ paletteId: FT_PALETTE.id, swatchId: swatch.id }));
  const tint = varMember("ft-script-var-tint", "Tint", "paletteColor", signal, { category: "Palette" });
  const accents = varMember("ft-script-var-accents", "Accents", "paletteColor", [signal, calm], { container: "array", category: "Palette" });
  const names = { "default:paletteName": FT_PALETTE.name.toLowerCase(), "default:colorName": "SIGNAL" };
  const components = [
    scaledMesh("prefab-mesh", "box", 0.6, materialGuid),
    textLabel("prefab-label", "Palette Probe", font, [0, 1, 0]),
  ];
  const graph = classGraph({
    members: [tint, accents],
    components,
    nodes: [
      gNode("begin", "flow.event.beginPlay", 0, 0),
      getVar("get-tint", tint, 0, 200),
      gNode("tint-color", "colorPalettes.getColor", 240, 200),
      gNode("assert-valid", "debug.assert", 480, 0, { "default:message": "The Tint Palette Color did not resolve to FT_ScriptPalette's Signal" }),
      gNode("by-name", "colorPalettes.make", 480, 200, names),
      gNode("same", "colorPalettes.equals", 720, 200),
      gNode("assert-same", "debug.assert", 720, 0, { "default:message": "Make Palette Color by name did not give the Tint reference" }),
      gNode("calm-by-name", "colorPalettes.getColorByName", 960, 200, { "default:paletteName": FT_PALETTE.name, "default:colorName": "Calm" }),
      gNode("assert-calm", "debug.assert", 960, 0, { "default:message": "Get Palette Color by Name did not find FT_ScriptPalette's Calm" }),
      getVar("get-accents", accents, 960, 400),
      gNode("accent-count", "array.length", 1200, 400),
      gNode("color-names", "colorPalettes.getColorNames", 1200, 560, { "default:paletteName": FT_PALETTE.name }),
      gNode("name-count", "array.length", 1440, 560),
      gNode("assert-names", "debug.assertEqual", 1200, 0, { "default:message": "The Accents array and FT_ScriptPalette's color names differ in length" }),
      gNode("palette-names", "colorPalettes.getPaletteNames", 1440, 720),
      format("report-text", 1440, 200, "Palette: Tint {tint}, palettes {palettes}"),
      printText("report", 1680, 0, "ft-script-palette", undefined, 8),
    ],
    edges: [
      ...gChain("begin", "assert-valid", "assert-same", "assert-calm", "assert-names", "report"),
      gWire("get-tint", "value", "tint-color", "value"),
      gWire("tint-color", "isValid", "assert-valid", "condition"),
      gWire("by-name", "out", "same", "a"),
      gWire("get-tint", "value", "same", "b"),
      gWire("same", "out", "assert-same", "condition"),
      gWire("calm-by-name", "isValid", "assert-calm", "condition"),
      gWire("get-accents", "value", "accent-count", "array"),
      gWire("color-names", "names", "name-count", "array"),
      gWire("accent-count", "out", "assert-names", "actual"),
      gWire("name-count", "out", "assert-names", "expected"),
      gWire("tint-color", "color", "report-text", fmtArg("tint")),
      gWire("palette-names", "names", "report-text", fmtArg("palettes")),
      gWire("report-text", "out", "report", "inString"),
    ],
  });
  const ref = await saveClass(ctx, CLASS.paletteProbe, "Actor", graph);
  return { ref, components };
}

/**
 * Every touch node: a new touch casts into the scene and reports the touch list,
 * a moving touch is followed by its finger, and an ending touch says whether it was cancelled.
 * The gesture inputs bind the gestures Pulse and Nudge do not; a gesture also
 * recentres tilt, which the tilt input reports.
 */
async function saveTouchProbe(ctx: FeatureTestContext, types: ScriptingTypes, font: string, materialGuid: string | null): Promise<PlacedClass> {
  const binding = (name: string, asset: string) => ({ Input: { Name: name, Asset: asset } });
  const components = [
    scaledMesh("prefab-mesh", "sphere", 0.7, materialGuid),
    textLabel("prefab-label", "Touch Probe", font, [0, 1, 0]),
  ];
  const graph = classGraph({
    components,
    nodes: [
      gNode("began", "input.onTouchBegan", 0, 0),
      gNode("project", "input.projectTouchToScene", 260, 0, { "default:drawDebug": true, "default:duration": 1 }),
      gNode("count", "input.getTouchCount", 260, 340),
      gNode("first", "input.getTouch", 260, 460, { "default:index": 0 }),
      format("began-text", 560, 260, "Finger {finger} began (hit {hit}), {count} down, first is finger {first}"),
      printText("began-print", 820, 0, "ft-script-touch"),
      gNode("moved", "input.onTouchMoved", 0, 640),
      gNode("follow", "input.findTouch", 260, 760),
      format("moved-text", 560, 760, "Finger {finger} at {position}, pressure {pressure}"),
      printText("moved-print", 820, 640, "ft-script-touch-move", undefined, 1),
      gNode("ended", "input.onTouchEnded", 0, 1040),
      format("ended-text", 260, 1160, "Finger {finger} ended (cancelled {cancelled})"),
      printText("ended-print", 560, 1040, "ft-script-touch"),
      gNode("gesture", "input.actionEvent", 0, 1420, {
        valueType: "button",
        "default:binding": binding("FT_ScriptTouchGesture", types.touchGestureAction),
      }),
      gNode("calibrate", "input.calibrateTilt", 260, 1420),
      gNode("device-motion", "input.getDeviceMotion", 260, 1540),
      format("gesture-text", 520, 1540, "Tap, Long Press or Swipe: tilt recentred (motion available {available})"),
      printText("gesture-print", 780, 1420, "ft-script-touch-gesture"),
      gNode("twist", "input.axisEvent", 0, 1660, {
        valueType: "1d",
        "default:binding": binding("FT_ScriptTouchTwist", types.touchTwistAxis),
      }),
      format("twist-text", 260, 1780, "Pinch or Rotate {value}"),
      printText("twist-print", 560, 1660, "ft-script-touch-twist", undefined, 1),
      gNode("tilt", "input.axisEvent", 0, 1900, {
        valueType: "2d",
        "default:binding": binding("FT_ScriptTouchTilt", types.touchTiltAxis),
      }),
      format("tilt-text", 260, 2020, "Tilt {value}"),
      printText("tilt-print", 560, 1900, "ft-script-touch-tilt", undefined, 1),
    ],
    edges: [
      ...gChain("began", "project", "began-print"),
      gWire("began", "finger", "project", "finger"),
      gWire("began", "finger", "began-text", fmtArg("finger")),
      gWire("project", "hit", "began-text", fmtArg("hit")),
      gWire("count", "count", "began-text", fmtArg("count")),
      gWire("first", "finger", "began-text", fmtArg("first")),
      gWire("began-text", "out", "began-print", "inString"),
      gExec("moved", "moved-print"),
      gWire("moved", "finger", "follow", "finger"),
      gWire("moved", "finger", "moved-text", fmtArg("finger")),
      gWire("follow", "position", "moved-text", fmtArg("position")),
      gWire("follow", "pressure", "moved-text", fmtArg("pressure")),
      gWire("moved-text", "out", "moved-print", "inString"),
      gExec("ended", "ended-print"),
      gWire("ended", "finger", "ended-text", fmtArg("finger")),
      gWire("ended", "cancelled", "ended-text", fmtArg("cancelled")),
      gWire("ended-text", "out", "ended-print", "inString"),
      gWire("gesture", "started", "calibrate", "execIn"),
      gExec("calibrate", "gesture-print"),
      gWire("device-motion", "available", "gesture-text", fmtArg("available")),
      gWire("gesture-text", "out", "gesture-print", "inString"),
      gWire("tilt", "held", "tilt-print", "execIn"),
      gWire("tilt", "value", "tilt-text", fmtArg("value")),
      gWire("tilt-text", "out", "tilt-print", "inString"),
      gWire("twist", "held", "twist-print", "execIn"),
      gWire("twist", "value", "twist-text", fmtArg("value")),
      gWire("twist-text", "out", "twist-print", "inString"),
    ],
  });
  const ref = await saveClass(ctx, CLASS.touchProbe, "Actor", graph);
  return { ref, components };
}

/**
 * Mouse look: a third-person camera on a Spring Arm, turned each Event Tick by how far the mouse moved (Mouse X and
 * Mouse Y), with the body turning along. `possess "Look Probe"` shows its view. The starter keeps the mouse free for the
 * HUD and the Touch Probe (Set Mouse Lock off on Begin Play); M asks for the lock, and frees it again.
 */
async function saveLookProbe(ctx: FeatureTestContext, types: ScriptingTypes, font: string, materialGuid: string | null): Promise<PlacedClass> {
  const binding = (name: string, asset: string) => ({ Input: { Name: name, Asset: asset } });
  const yaw = varMember("ft-look-var-yaw", "Yaw", "float", 0, { category: "Look" });
  const pitch = varMember("ft-look-var-pitch", "Pitch", "float", 15, { category: "Look" });
  const lockOn = varMember("ft-look-var-lock-on", "LockOn", "bool", false, { category: "Look" });
  const components = [
    scaledMesh("prefab-mesh", "box", 0.7, materialGuid),
    textLabel("prefab-label", "Look Probe", font, [0, 1, 0]),
    comp("prefab-arm", "SpringArmComponent", { ...parseSpringArmProperties({ armLength: m(4) }) }, tfm([0, 0.5, 0], { rotationDeg: [15, 0, 0] })),
    comp("prefab-camera", "CameraComponent", { fieldOfView: 70, farClip: m(300) }, undefined, { parentId: "prefab-arm" }),
  ];
  const graph = classGraph({
    members: [yaw, pitch, lockOn],
    components,
    nodes: [
      gNode("begin", "flow.event.beginPlay", 0, 0),
      gNode("free", "input.setMouseLock", 260, 0, { "default:enabled": false }),
      gNode("tick", "flow.event.tick", 0, 200),
      gNode("look", "input.getAxisValue", 0, 340, { valueType: "2d", "default:input": { Name: "FT_ScriptLook", Asset: types.lookAxis } }),
      gNode("moved", "vector.break2", 260, 340),
      getVar("get-yaw", yaw, 260, 460),
      gNode("turned", "math.add", 520, 340),
      setVar("set-yaw", yaw, 780, 200),
      getVar("get-pitch", pitch, 260, 580),
      gNode("tilted", "math.sub", 520, 500),
      gNode("limited", "math.clamp", 780, 500, { "default:min": -60, "default:max": 60 }),
      setVar("set-pitch", pitch, 1040, 200),
      getVar("yaw-now", yaw, 1040, 500),
      gNode("facing", "struct.makeRotator", 1300, 500, { "default:pitch": 0, "default:roll": 0 }),
      gNode("self", "actor.getSelf", 1040, 380),
      gNode("turn-body", "transform.setRotation", 1300, 200),
      getVar("pitch-now", pitch, 1300, 640),
      gNode("view", "struct.makeRotator", 1560, 500, { "default:roll": 0 }),
      gNode("arm", "component.get", 1300, 380, { "default:classId": "SpringArmComponent" }),
      gNode("turn-view", "transform.setComponentWorldRotation", 1560, 200),
      gNode("look-event", "input.axisEvent", 0, 800, { valueType: "2d", "default:binding": binding("FT_ScriptLook", types.lookAxis) }),
      gNode("locked", "input.isMouseLocked", 0, 1080),
      format("look-text", 260, 960, "Mouse Look {value}, mouse locked {locked}"),
      printText("look-print", 520, 800, "ft-script-look", undefined, 1),
      gNode("lock-key", "input.actionEvent", 0, 1240, { valueType: "button", "default:binding": binding("FT_ScriptMouseLock", types.mouseLockAction) }),
      getVar("lock-was", lockOn, 0, 1460),
      gNode("lock-next", "boolean.not", 260, 1460),
      setVar("set-lock", lockOn, 260, 1240),
      getVar("lock-now", lockOn, 520, 1460),
      gNode("apply-lock", "input.setMouseLock", 520, 1240),
      format("lock-text", 780, 1460, "Mouse lock on: {on}"),
      printText("lock-print", 780, 1240, "ft-script-mouse-lock"),
    ],
    edges: [
      gExec("begin", "free"),
      ...gChain("tick", "set-yaw", "set-pitch", "turn-body", "turn-view"),
      gWire("look", "value", "moved", "in"),
      gWire("get-yaw", "value", "turned", "a"),
      gWire("moved", "x", "turned", "b"),
      gWire("turned", "out", "set-yaw", "value"),
      gWire("get-pitch", "value", "tilted", "a"),
      gWire("moved", "y", "tilted", "b"),
      gWire("tilted", "out", "limited", "value"),
      gWire("limited", "out", "set-pitch", "value"),
      gWire("self", "out", "turn-body", "target"),
      gWire("yaw-now", "value", "facing", "yaw"),
      gWire("facing", "out", "turn-body", "rotation"),
      gWire("arm", "out", "turn-view", "target"),
      gWire("pitch-now", "value", "view", "pitch"),
      gWire("yaw-now", "value", "view", "yaw"),
      gWire("view", "out", "turn-view", "value"),
      gWire("look-event", "held", "look-print", "execIn"),
      gWire("look-event", "value", "look-text", fmtArg("value")),
      gWire("locked", "locked", "look-text", fmtArg("locked")),
      gWire("look-text", "out", "look-print", "inString"),
      gWire("lock-key", "started", "set-lock", "execIn"),
      gWire("lock-was", "value", "lock-next", "in"),
      gWire("lock-next", "out", "set-lock", "value"),
      ...gChain("set-lock", "apply-lock", "lock-print"),
      gWire("lock-now", "value", "apply-lock", "enabled"),
      gWire("lock-now", "value", "lock-text", fmtArg("on")),
      gWire("lock-text", "out", "lock-print", "inString"),
    ],
  });
  const ref = await saveClass(ctx, CLASS.lookProbe, "Actor", graph);
  return { ref, components };
}

/** The Data Probe's Seeds and the first Random Int in Range (1 to 1000) each gives, from `drawSeeded` in core. */
const LOOT_SEED = "FeatureTest Loot";
/** Break Structure on a built-in range: the range nodes take its Min and Max as separate inputs. */
const DATA_TREE_ENTRY_FIELDS = { structGuid: "engine:DataTreeEntry",
  fields: [{ name: "Tree", typeId: "asset", typeClassId: "DataTree" }, { name: "Entry", typeId: "string" }] };
const INT_RANGE_FIELDS = { structGuid: "engine:IntRange", fields: [{ name: "Min", typeId: "int" }, { name: "Max", typeId: "int" }] };
const FLOAT_RANGE_FIELDS = { structGuid: "engine:FloatRange", fields: [{ name: "Min", typeId: "float" }, { name: "Max", typeId: "float" }] };
const LOOT_FIRST_ROLL = 113;
const GLOBAL_SEED = "FeatureTest Global";
const GLOBAL_FIRST_ROLL = 803;

/** Make Seed: `text` at Step 0. */
function seedNode(id: string, x: number, y: number, text: string): GraphNode {
  return gNode(id, "struct.make", x, y, {
    structGuid: "engine:Seed",
    fields: [{ name: "Seed", typeId: "string", defaultValue: "" }, { name: "Step", typeId: "int", defaultValue: 0 }],
    "default:Seed": text,
    "default:Step": 0,
  });
}

/** Read Data Entry `Weapons/Sword` + Break and Get Data Children of `Weapons`; Asserts check both reads. */
async function saveDataProbe(
  ctx: FeatureTestContext,
  types: ScriptingTypes,
  font: string,
  materialGuid: string | null,
): Promise<PlacedClass> {
  const components = [
    scaledMesh("prefab-mesh", "box", 0.6, materialGuid),
    textLabel("prefab-label", "Data Probe", font, [0, 1, 0]),
  ];
  // Built-in range and curve Structures: Begin Play evaluates the curve and clamps into the range.
  const curveKey = (Time: number, Value: number) =>
    ({ Time, Value, Interpolation: "linear", ArriveTangent: 0, LeaveTangent: 0 });
  const spawnCount = varMember("ft-data-var-spawn-count", "SpawnCount", "struct", { Min: 2, Max: 5 }, {
    typeClassId: "engine:IntRange",
  });
  const damageFalloff = varMember("ft-data-var-damage-falloff", "DamageFalloff", "struct", {
    Keys: [curveKey(0, 100), curveKey(2, 50), curveKey(4, 0)], Before: "constant", After: "constant",
  }, { typeClassId: "engine:FloatCurve" });
  // A built-in Data Tree Entry. Its path is one the Sword never had, so reading it proves the entry is found by its id.
  const startingItem = varMember("ft-data-var-starting-item", "StartingItem", "struct",
    { Tree: types.itemsTree, Entry: "Weapons/Old Sword", EntryId: "ft-data-sword" }, { typeClassId: "engine:DataTreeEntry" });
  // Random: a Seed variable rolled through a Pass-By-Reference function and rewound with Set By-Ref Var,
  // and the global seed fixed so the normal Random nodes repeat. Expected values come from the seeds.
  const lootSeed = varMember("ft-data-var-loot-seed", "LootSeed", "struct", { Seed: LOOT_SEED, Step: 0 }, {
    typeClassId: "engine:Seed",
  });
  // Shuffle Array reorders this variable in place.
  const lootTable = varMember("ft-data-var-loot-table", "LootTable", "int", [10, 20, 30], { container: "array", category: "Random" });
  const seedByReference = { id: "Seed", name: "Seed", typeId: "struct", typeClassId: "engine:Seed", direction: "in" as const, byReference: true };
  const rollLoot = fnMember("ft-data-fn-roll-loot", "RollLoot", [seedByReference, { id: "Roll", name: "Roll", typeId: "int", direction: "out" }], {
    category: "Random",
  });
  const rewindLoot = fnMember("ft-data-fn-rewind-loot", "RewindLoot", [seedByReference], { category: "Random" });
  const graph = classGraph({
    actorDefaults: { properties: { [ACTOR_TAGS_PROPERTY]: { Tags: [types.tags.scripting] } } },
    members: [spawnCount, damageFalloff, startingItem, lootSeed, lootTable, rollLoot, rewindLoot],
    functionGraphs: {
      [rollLoot.id]: fnGraph(rollLoot, {
        nodes: [gNode("ft-data-roll", "random.seededIntInRange", 400, 240, { "default:min": 1, "default:max": 1000 })],
        edges: [gWire(`${rollLoot.id}-input`, "Seed", "ft-data-roll", "seed"), gWire("ft-data-roll", "value", `${rollLoot.id}-output`, "Roll")],
      }),
      [rewindLoot.id]: fnGraph(rewindLoot, {
        nodes: [
          seedNode("ft-data-rewound-seed", 280, 360, LOOT_SEED),
          gNode("ft-data-rewind", "variables.setByRef", 480, 120),
        ],
        edges: [
          gWire(`${rewindLoot.id}-input`, "exec", "ft-data-rewind", "execIn"),
          gWire("ft-data-rewind", "execOut", `${rewindLoot.id}-output`, "then"),
          gWire(`${rewindLoot.id}-input`, "Seed", "ft-data-rewind", "target"),
          gWire("ft-data-rewound-seed", "out", "ft-data-rewind", "value"),
        ],
      }, false),
    },
    components,
    nodes: [
      gNode("begin", "flow.event.beginPlay", 0, 0),
      getVar("get-falloff", damageFalloff, 940, 400),
      gNode("falloff", "curve.evaluateFloat", 1180, 400, { "default:time": 1 }),
      gNode("assert-falloff", "debug.assertEqual", 1420, 0, { "default:expected": 75, "default:message": "Evaluate Float Curve read the wrong Damage Falloff" }),
      getVar("get-spawn-count", spawnCount, 1420, 400),
      gNode("spawn-bounds", "struct.break", 1420, 560, INT_RANGE_FIELDS),
      gNode("clamp-spawn", "range.clampInt", 1660, 400, { "default:value": 9 }),
      gNode("assert-spawn", "debug.assertEqual", 1660, 0, { "default:expected": 5, "default:message": "Clamp Int to Range ignored Spawn Count" }),
      gNode("falloff-object", "curveObject.getFloat", 2140, 400, { "default:curveAsset": types.curves.float }),
      gNode("falloff-at", "curveObject.valueAtTimeFloat", 2380, 400, { "default:time": 1 }),
      gNode("assert-asset", "debug.assertEqual", 2140, 0, { "default:expected": 80, "default:message": "Get Float Curve Object read the wrong FT_DataFalloffCurve value" }),
      gNode("set-global", "globalParameters.setFloatParameter", 2380, -200, {
        "default:collection": types.globalParameters, "default:parameter": "Wind Strength", "default:value": m(2.5),
      }),
      gNode("get-global", "globalParameters.getFloatParameter", 2380, -380, {
        "default:collection": types.globalParameters, "default:parameter": "Wind Strength",
      }),
      gNode("assert-global", "debug.assertEqual", 2620, -200, {
        "default:expected": m(2.5), "default:message": "Get Global Float Parameter did not read the Wind Strength Set Global Float Parameter wrote",
      }),
      // Time nodes: the simulation step and wall clock read sane values; nothing prints them, so output stays deterministic.
      gNode("delta", "time.getDeltaSeconds", 2860, -380),
      gNode("assert-delta", "debug.assertEqual", 2860, -200, { "default:expected": 0, "default:message": "Get Delta Seconds read a frame before the first one" }),
      gNode("tick", "flow.event.tick", 0, 800),
      gNode("first-tick", "flow.doOnce", 240, 800),
      gNode("tick-delta", "time.getDeltaSeconds", 480, 960),
      gNode("assert-tick-delta", "debug.assertEqual", 720, 800, { "default:message": "Get Delta Seconds did not read the first Event Tick's Delta Seconds" }),
      gNode("frame-count", "time.getCurrentFrameCount", 3340, -380),
      gNode("frame-counted", "math.greaterEqual", 3580, -380),
      gNode("assert-frame", "debug.assert", 3340, -200, { "default:message": "Get Current Frame Count read no frame count" }),
      gNode("time-now", "time.getTimeNow", 3820, -560),
      gNode("time-fields", "struct.break", 4060, -560, {
        structGuid: "engine:Time", fields: [{ name: "Hour", typeId: "float" }],
      }),
      gNode("hour-valid", "math.lessEqual", 4300, -380, { "default:b": 23 }),
      gNode("assert-time", "debug.assert", 3820, -200, { "default:message": "Get Time Now has no Hour" }),
      gNode("date-now", "time.getDateNow", 4540, -560),
      gNode("date-fields", "struct.break", 4780, -560, {
        structGuid: "engine:Date", fields: [{ name: "Month", typeId: "int" }],
      }),
      gNode("month-valid", "math.greaterEqual", 5020, -380, { "default:b": 1 }),
      gNode("assert-date", "debug.assert", 4540, -200, { "default:message": "Get Date Now has no Month" }),
      gNode("time-ms", "time.getTimeMs", 5260, -380),
      gNode("time-ms-positive", "math.greater", 5500, -380),
      gNode("assert-time-ms", "debug.assert", 5260, -200, { "default:message": "Get Time in Milliseconds read no Unix time" }),
      gNode("dilation", "time.getTimeDilation", 5740, -380),
      gNode("dilation-positive", "math.greater", 5980, -380),
      gNode("assert-dilation", "debug.assert", 5740, -200, { "default:message": "Get Time Dilation read no game speed" }),
      gNode("local-date", "time.getLocalDateNow", 6220, -560),
      gNode("local-date-fields", "struct.break", 6460, -560, {
        structGuid: "engine:Date", fields: [{ name: "Month", typeId: "int" }],
      }),
      gNode("local-month-valid", "math.greaterEqual", 6700, -380, { "default:b": 1 }),
      gNode("assert-local-date", "debug.assert", 6220, -200, { "default:message": "Get Local Date Now has no Month" }),
      // System nodes: the Assert family runs only in development builds, so Is Development Build reads true here.
      gNode("development", "system.isDevelopmentBuild", 6940, -380),
      gNode("assert-development", "debug.assert", 6940, -200, { "default:message": "Is Development Build read false where Development Only nodes run" }),
      gNode("guid", "system.newGuid", 7180, -560),
      gNode("guid-length", "string.length", 7420, -560),
      gNode("guid-made", "math.greater", 7660, -380),
      gNode("assert-guid", "debug.assert", 7180, -200, { "default:message": "New GUID returned no identifier" }),
      gNode("locale", "system.getLocale", 7900, -560),
      gNode("language-length", "string.length", 8140, -560),
      gNode("language-known", "math.greater", 8380, -380),
      gNode("assert-locale", "debug.assert", 7900, -200, { "default:message": "Get Locale returned no language" }),
      gNode("game-paused", "system.isGamePaused", 8620, -380),
      gNode("assert-not-paused", "debug.assertEqual", 8620, -200, { "default:expected": false, "default:message": "Is Game Paused read true before anything paused the game" }),
      getVar("get-loot", lootSeed, 8860, -560),
      callSelf("call-roll-loot", 8860, -200, rollLoot),
      gNode("assert-loot-roll", "debug.assertEqual", 9100, -200, { "default:expected": LOOT_FIRST_ROLL, "default:message": "Seeded Random Int in Range rolled the wrong value from LootSeed" }),
      gNode("loot-step", "random.getStepCount", 9340, -380),
      gNode("assert-loot-step", "debug.assertEqual", 9340, -200, { "default:expected": 1, "default:message": "The roll did not move LootSeed on through its Pass-By-Reference input" }),
      callSelf("call-rewind-loot", 9580, -200, rewindLoot),
      gNode("loot-rewound-step", "random.getStepCount", 9820, -380),
      gNode("assert-loot-rewound", "debug.assertEqual", 9820, -200, { "default:expected": 0, "default:message": "Set By-Ref Var did not rewind LootSeed" }),
      seedNode("global-seed-value", 10060, -560, GLOBAL_SEED),
      gNode("set-global-seed", "random.setGlobalSeed", 10060, -200),
      gNode("global-roll", "range.randomInt", 10300, -380, { "default:min": 1, "default:max": 1000 }),
      gNode("assert-global-roll", "debug.assertEqual", 10300, -200, { "default:expected": GLOBAL_FIRST_ROLL, "default:message": "Random Int in Range ignored Set Global Randomization Seed" }),
      gNode("global-seed", "random.getGlobalSeed", 10540, -560),
      gNode("global-step", "random.getStepCount", 10540, -380),
      gNode("assert-global-step", "debug.assertEqual", 10540, -200, { "default:expected": 1, "default:message": "Get Global Randomization Seed did not count the Random Int in Range draw" }),
      gNode("weighted", "random.boolWithWeight", 10780, -380, { "default:weight": 1 }),
      gNode("assert-weighted", "debug.assert", 10780, -200, { "default:message": "Random Bool With Weight 1 returned false" }),
      getVar("loot-table", lootTable, 11020, -380),
      gNode("shuffled", "random.shuffleArray", 11020, -200),
      getVar("shuffled-table", lootTable, 11260, -560),
      gNode("shuffled-count", "array.length", 11260, -380),
      gNode("assert-shuffled", "debug.assertEqual", 11260, -200, { "default:expected": 3, "default:message": "Shuffle Array lost items" }),
      // Actor Tags (Scripting from Actor Defaults, Perf.Heavy from the placed probe), visibility, class and component reads.
      gNode("own-tag", "tags.actorHasTag", 11500, -380, { "default:tag": types.tags.perfHeavy, "default:exact": true }),
      gNode("assert-own-tag", "debug.assert", 11500, -200, { "default:message": "The placed Data Probe lost its Perf.Heavy Tag" }),
      gNode("class-tag", "tags.actorHasTag", 11740, -380, { "default:tag": types.tags.scripting }),
      gNode("assert-class-tag", "debug.assert", 11740, -200, { "default:message": "The Data Probe lost its Class's Scripting Tag" }),
      gNode("tagged", "tags.getAllActorsWithTag", 11980, -560, { "default:tag": types.tags.perfHeavy, "default:exact": true }),
      gNode("tagged-count", "array.length", 11980, -380),
      gNode("tagged-found", "math.greaterEqual", 12220, -380, { "default:b": 1 }),
      gNode("assert-tagged-found", "debug.assert", 12220, -200, { "default:message": "Get All Actors With Tag missed the Data Probe" }),
      gNode("probe-hidden", "actor.isHiddenInGame", 12460, -380),
      gNode("assert-not-hidden", "debug.assertEqual", 12460, -200, { "default:expected": false, "default:message": "Is Actor Hidden in Game read true for a visible probe" }),
      gNode("probe-mesh", "component.get", 12700, -560, { "default:classId": "MeshComponent" }),
      gNode("mesh-visible", "component.isVisible", 12700, -380),
      gNode("assert-mesh-visible", "debug.assert", 12700, -200, { "default:message": "Is Visible read false for the probe's box" }),
      gNode("probe-self", "actor.getSelf", 12940, -740),
      gNode("probe-class", "object.getClass", 12940, -560),
      gNode("probe-is-actor", "object.classIsChildOf", 12940, -380, { "default:parentClass": "Actor" }),
      gNode("assert-is-actor", "debug.assert", 12940, -200, { "default:message": "Class Is Child of did not find Actor above the Data Probe's Class" }),
      gNode("mesh-world", "transform.getComponentWorldLocation", 13180, -560),
      gNode("probe-location", "transform.getLocation", 13180, -740),
      gNode("mesh-offset", "vector.distance3", 13180, -380),
      gNode("assert-mesh-at-origin", "debug.assertEqual", 13180, -200, { "default:expected": 0, "default:message": "Get Component World Location moved the probe's box off the actor" }),
      gNode("damage-roll-bounds", "struct.break", 1900, 560, FLOAT_RANGE_FIELDS),
      gNode("roll-in-range", "range.isFloatInRange", 1900, 400),
      gNode("assert-roll", "debug.assert", 1900, 0, { "default:message": "Sword Damage is outside its Damage Roll range" }),
      gNode("read", "data.readEntry", 220, 160, {
        definitionGuid: types.itemStats,
        "default:tree": types.itemsTree,
        "default:entryPath": "Weapons/Sword",
      }),
      gNode("fields", "struct.break", 460, 160, { structGuid: types.itemStats, fields: ITEM_FIELDS }),
      gNode("children", "data.getChildren", 220, 400, { "default:tree": types.itemsTree, "default:entryPath": "Weapons" }),
      gNode("child-count", "array.length", 460, 400),
      format("text", 700, 160, "{label}: {damage} dmg, {weight} kg (found {found}, {weapons} weapons, Math Expression {length})"),
      // A Math Expression node: Length = |(A, B, 0)|, 5 for its inline 3 and 4, asserted and printed.
      gNode("math-expression", "math.expression", 13420, -560, {
        formula: "Length = length(vec3(A, B, 0))",
        "default:in_A": 3,
        "default:in_B": 4,
      }),
      gNode("assert-math-expression", "debug.assertEqual", 13420, -200, { "default:expected": 5, "default:message": "Math Expression computed the wrong Length" }),
      // A disabled node never runs: this failing Assert is skipped and the chain goes on to the report.
      gNode("assert-disabled-skipped", "debug.assert", 13660, -200, {
        enabledState: "disabled",
        "default:condition": false,
        "default:message": "A disabled node ran",
      }),
      // Set Input Mode reads back through Get Input Mode, then returns to the default Scene & Layers.
      gNode("input-layers", "input.setInputMode", 13900, -200, { "default:mode": "Layers Only" }),
      gNode("read-input-layers", "input.getInputMode", 14140, -380),
      gNode("assert-input-layers", "debug.assertEqual", 14140, -200, { "default:expected": "Layers Only", "default:message": "Get Input Mode did not read back Layers Only" }),
      gNode("input-scene", "input.setInputMode", 14380, -200, { "default:mode": "Scene & Layers" }),
      gNode("read-input-scene", "input.getInputMode", 14620, -380),
      gNode("assert-input-scene", "debug.assertEqual", 14620, -200, { "default:expected": "Scene & Layers", "default:message": "Get Input Mode did not read back Scene & Layers" }),
      // Sort Array (Descending) puts the shuffled LootTable back in order, whatever order the shuffle left.
      getVar("sort-table", lootTable, 14860, -380),
      gNode("sort-loot", "array.sort", 14860, -200, { "default:descending": true }),
      getVar("sorted-table", lootTable, 15100, -560),
      gNode("sorted-first", "array.get", 15100, -380, { "default:index": 0 }),
      gNode("assert-sorted-first", "debug.assertEqual", 15100, -200, { "default:expected": 30, "default:message": "Sort Array (Descending) did not put 30 first" }),
      gNode("sorted-last", "array.get", 15340, -380, { "default:index": 2 }),
      gNode("assert-sorted-last", "debug.assertEqual", 15340, -200, { "default:expected": 10, "default:message": "Sort Array (Descending) did not put 10 last" }),
      // Starting Item broken into the Tree and Entry of a Read whose Data Definition is chosen on the node.
      getVar("get-starting", startingItem, 15580, -740),
      gNode("starting-fields", "struct.break", 15580, -560, DATA_TREE_ENTRY_FIELDS),
      gNode("read-starting", "data.readEntry", 15820, -560, { definitionGuid: types.itemStats }),
      gNode("assert-starting", "debug.assert", 15820, -200, { "default:message": "Starting Item did not follow the Sword to Weapons/Sword" }),
      gNode("starting-item", "struct.break", 16060, -560, { structGuid: types.itemStats, fields: ITEM_FIELDS }),
      format("starting-text", 16300, -560, "Starting Item {entry} is {label}"),
      printText("print-starting", 16300, -200, "ft-data-starting-item", undefined, 8),
      gNode("assert-found", "debug.assert", 700, 0, { "default:message": "Data Probe could not read Weapons/Sword" }),
      gNode("assert-weapons", "debug.assertEqual", 700, 400, { "default:expected": 2, "default:message": "Data Probe expected two Weapons" }),
      printText("print", 2380, 0, "ft-data-probe", undefined, 8),
    ],
    edges: [
      ...gChain("begin", "assert-found", "assert-weapons", "assert-falloff", "assert-spawn", "assert-roll", "assert-asset",
        "set-global", "assert-global", "assert-delta", "assert-frame", "assert-time", "assert-date", "assert-time-ms", "assert-dilation", "assert-local-date",
        "assert-development", "assert-guid", "assert-locale", "assert-not-paused"),
      gWire("assert-not-paused", "execOut", "call-roll-loot", "exec"),
      gWire("call-roll-loot", "then", "assert-loot-roll", "execIn"),
      ...gChain("assert-loot-roll", "assert-loot-step"),
      gWire("assert-loot-step", "execOut", "call-rewind-loot", "exec"),
      gWire("call-rewind-loot", "then", "assert-loot-rewound", "execIn"),
      ...gChain("assert-loot-rewound", "set-global-seed", "assert-global-roll", "assert-global-step", "assert-weighted", "shuffled", "assert-shuffled",
        "assert-own-tag", "assert-class-tag", "assert-tagged-found", "assert-not-hidden", "assert-mesh-visible", "assert-is-actor", "assert-mesh-at-origin", "assert-math-expression", "assert-disabled-skipped",
        "input-layers", "assert-input-layers", "input-scene", "assert-input-scene", "sort-loot", "assert-sorted-first", "assert-sorted-last", "assert-starting", "print-starting", "print"),
      gWire("get-starting", "value", "starting-fields", "in"),
      gWire("starting-fields", "Tree", "read-starting", "tree"),
      gWire("starting-fields", "Entry", "read-starting", "entryPath"),
      gWire("read-starting", "found", "assert-starting", "condition"),
      gWire("read-starting", "value", "starting-item", "in"),
      gWire("starting-fields", "Entry", "starting-text", fmtArg("entry")),
      gWire("starting-item", ITEM_FIELD.label, "starting-text", fmtArg("label")),
      gWire("starting-text", "out", "print-starting", "inString"),
      gWire("read-input-layers", "mode", "assert-input-layers", "actual"),
      gWire("read-input-scene", "mode", "assert-input-scene", "actual"),
      gWire("sort-table", "value", "sort-loot", "target"),
      gWire("sorted-table", "value", "sorted-first", "array"),
      gWire("sorted-first", "out", "assert-sorted-first", "actual"),
      gWire("sorted-table", "value", "sorted-last", "array"),
      gWire("sorted-last", "out", "assert-sorted-last", "actual"),
      gWire("own-tag", "out", "assert-own-tag", "condition"),
      gWire("class-tag", "out", "assert-class-tag", "condition"),
      gWire("tagged", "actors", "tagged-count", "array"),
      gWire("tagged-count", "out", "tagged-found", "a"),
      gWire("tagged-found", "out", "assert-tagged-found", "condition"),
      gWire("probe-hidden", "hidden", "assert-not-hidden", "actual"),
      gWire("probe-mesh", "out", "mesh-visible", "target"),
      gWire("mesh-visible", "visible", "assert-mesh-visible", "condition"),
      gWire("probe-self", "out", "probe-class", "object"),
      gWire("probe-class", "class", "probe-is-actor", "testClass"),
      gWire("probe-is-actor", "out", "assert-is-actor", "condition"),
      gWire("probe-mesh", "out", "mesh-world", "target"),
      gWire("mesh-world", "out", "mesh-offset", "a"),
      gWire("probe-location", "out", "mesh-offset", "b"),
      gWire("mesh-offset", "out", "assert-mesh-at-origin", "actual"),
      gWire("get-loot", "value", "call-roll-loot", "Seed"),
      gWire("call-roll-loot", "Roll", "assert-loot-roll", "actual"),
      gWire("get-loot", "value", "loot-step", "seed"),
      gWire("loot-step", "step", "assert-loot-step", "actual"),
      gWire("get-loot", "value", "call-rewind-loot", "Seed"),
      gWire("get-loot", "value", "loot-rewound-step", "seed"),
      gWire("loot-rewound-step", "step", "assert-loot-rewound", "actual"),
      gWire("global-seed-value", "out", "set-global-seed", "seed"),
      gWire("global-roll", "value", "assert-global-roll", "actual"),
      gWire("global-seed", "seed", "global-step", "seed"),
      gWire("global-step", "step", "assert-global-step", "actual"),
      gWire("weighted", "out", "assert-weighted", "condition"),
      gWire("loot-table", "value", "shuffled", "target"),
      gWire("shuffled-table", "value", "shuffled-count", "array"),
      gWire("shuffled-count", "out", "assert-shuffled", "actual"),
      gWire("get-global", "value", "assert-global", "actual"),
      gWire("delta", "deltaSeconds", "assert-delta", "actual"),
      gExec("tick", "first-tick"),
      gWire("first-tick", "then", "assert-tick-delta", "execIn"),
      gWire("tick-delta", "deltaSeconds", "assert-tick-delta", "actual"),
      gWire("tick", "deltaSeconds", "assert-tick-delta", "expected"),
      gWire("frame-count", "frameCount", "frame-counted", "a"),
      gWire("frame-counted", "out", "assert-frame", "condition"),
      gWire("time-now", "time", "time-fields", "in"),
      gWire("time-fields", "Hour", "hour-valid", "a"),
      gWire("hour-valid", "out", "assert-time", "condition"),
      gWire("date-now", "date", "date-fields", "in"),
      gWire("date-fields", "Month", "month-valid", "a"),
      gWire("month-valid", "out", "assert-date", "condition"),
      gWire("time-ms", "milliseconds", "time-ms-positive", "a"),
      gWire("time-ms-positive", "out", "assert-time-ms", "condition"),
      gWire("dilation", "timeDilation", "dilation-positive", "a"),
      gWire("dilation-positive", "out", "assert-dilation", "condition"),
      gWire("local-date", "date", "local-date-fields", "in"),
      gWire("local-date-fields", "Month", "local-month-valid", "a"),
      gWire("local-month-valid", "out", "assert-local-date", "condition"),
      gWire("development", "developmentBuild", "assert-development", "condition"),
      gWire("guid", "guid", "guid-length", "in"),
      gWire("guid-length", "out", "guid-made", "a"),
      gWire("guid-made", "out", "assert-guid", "condition"),
      gWire("locale", "language", "language-length", "in"),
      gWire("language-length", "out", "language-known", "a"),
      gWire("language-known", "out", "assert-locale", "condition"),
      gWire("game-paused", "paused", "assert-not-paused", "actual"),
      gWire("falloff-object", "object", "falloff-at", "target"),
      gWire("falloff-at", "value", "assert-asset", "actual"),
      gWire("fields", ITEM_FIELD.damage, "roll-in-range", "value"),
      gWire("fields", ITEM_FIELD.damageRoll, "damage-roll-bounds", "in"),
      gWire("damage-roll-bounds", "Min", "roll-in-range", "min"),
      gWire("damage-roll-bounds", "Max", "roll-in-range", "max"),
      gWire("roll-in-range", "result", "assert-roll", "condition"),
      gWire("get-falloff", "value", "falloff", "curve"),
      gWire("falloff", "value", "assert-falloff", "actual"),
      gWire("get-spawn-count", "value", "spawn-bounds", "in"),
      gWire("spawn-bounds", "Min", "clamp-spawn", "min"),
      gWire("spawn-bounds", "Max", "clamp-spawn", "max"),
      gWire("clamp-spawn", "result", "assert-spawn", "actual"),
      gWire("read", "found", "assert-found", "condition"),
      gWire("child-count", "out", "assert-weapons", "actual"),
      gWire("read", "value", "fields", "in"),
      gWire("fields", ITEM_FIELD.label, "text", fmtArg("label")),
      gWire("fields", ITEM_FIELD.damage, "text", fmtArg("damage")),
      gWire("fields", ITEM_FIELD.weight, "text", fmtArg("weight")),
      gWire("read", "found", "text", fmtArg("found")),
      gWire("children", "paths", "child-count", "array"),
      gWire("child-count", "out", "text", fmtArg("weapons")),
      gWire("text", "out", "print", "inString"),
      gWire("math-expression", "out_Length", "assert-math-expression", "actual"),
      gWire("math-expression", "out_Length", "text", fmtArg("length")),
    ],
  });
  const ref = await saveClass(ctx, CLASS.dataProbe, "Actor", graph, DATA_FOLDER);
  return { ref, components };
}

/**
 * What the Save Probe spawns, saves, destroys and loads again: the load makes it, and its Event Begin Play runs with
 * Is Loading on True. The quiet one turns Begin Play on Load off, so True never runs in it.
 */
async function saveSaveMarks(ctx: FeatureTestContext, materialGuid: string | null): Promise<void> {
  for (const quiet of [false, true]) {
    await saveClass(ctx, quiet ? CLASS.saveMarkQuiet : CLASS.saveMark, "Actor", classGraph({
      components: [scaledMesh("prefab-mesh", "sphere", 0.2, materialGuid), comp("prefab-save", "SaveGameComponent", {})],
      nodes: [
        gNode("begin", "flow.event.beginPlay", 0, 0),
        gNode("loading", "saveGame.isLoading", 220, 0),
        quiet ? gNode("again", "debug.assert", 440, 100, { "default:condition": false, "default:message": "Save Mark Quiet began play on a load with Begin Play on Load off" })
          : printText("again", 440, 100, "ft-data-save-mark", "Save Mark began play again as Load Game made it", 8),
      ],
      edges: [gExec("begin", "loading"), gWire("loading", "true", "again", "execIn")],
      ...(quiet ? { actorDefaults: { beginPlayOnLoad: false } } : {}),
    }), DATA_FOLDER);
  }
}

/**
 * Load Game, increment the Visits Save Field, store a range and a curve in Structure Save Fields and a Tag and an
 * Enum member in their own fields, Save Game, then read them back and assert them; a Save Game Component keeps Visits.
 * It then clears Visits and runs Load Game again, asserting it reports the actors restored (the save is this Scene's),
 * the component restored Visits and the field reads what was saved. That load also makes the two Save Marks again,
 * which it spawned before the save and destroyed after it.
 */
async function saveSaveProbe(ctx: FeatureTestContext, types: ScriptingTypes, font: string, materialGuid: string | null): Promise<PlacedClass> {
  await saveSaveMarks(ctx, materialGuid);
  const markAt = (x: number) => {
    const [px, py, pz] = ctx.zone("scripting").at(x, 0.45, -9);
    return { position: { x: px, y: py, z: pz }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } };
  };
  const savedSpeed = savedSpeedField(types.speedMode.guid);
  const visits = varMember("ft-data-var-visits", "Visits", "int", 0);
  const savedRange = varMember("ft-data-var-saved-range", "SavedRange", "struct", { Min: 3, Max: 7 }, {
    typeClassId: "engine:IntRange",
  });
  const curveKey = (Time: number, Value: number) =>
    ({ Time, Value, Interpolation: "linear", ArriveTangent: 0, LeaveTangent: 0 });
  const savedCurve = varMember("ft-data-var-saved-curve", "SavedCurve", "struct", {
    Keys: [curveKey(0, 10), curveKey(2, 30)], Before: "constant", After: "constant",
  }, { typeClassId: "engine:FloatCurve" });
  const components = [
    scaledMesh("prefab-mesh", "box", 0.6, materialGuid),
    textLabel("prefab-label", "Save Probe", font, [0, 1, 0]),
    comp("prefab-save", "SaveGameComponent", { actorVariables: [visits.id] }),
  ];
  const graph = classGraph({
    members: [visits, savedRange, savedCurve],
    components,
    nodes: [
      gNode("begin", "flow.event.beginPlay", 0, 0),
      gNode("load", "saveGame.loadGame", 220, 0),
      getVar("get-saved-range", savedRange, 900, 760),
      gNode("store-range", "saveGame.setField", 900, 900, SAVED_RANGE_FIELD),
      getVar("get-saved-curve", savedCurve, 1140, 760),
      gNode("store-curve", "saveGame.setField", 1140, 900, SAVED_CURVE_FIELD),
      gNode("stored-range", "saveGame.getField", 1380, 760, SAVED_RANGE_FIELD),
      gNode("stored-bounds", "struct.break", 1380, 1060, INT_RANGE_FIELDS),
      gNode("clamp-stored", "range.clampInt", 1620, 760, { "default:value": 9 }),
      gNode("assert-range", "debug.assertEqual", 1380, 900, { "default:expected": 7, "default:message": "The SavedRange Save Field lost its range" }),
      gNode("stored-curve", "saveGame.getField", 1620, 1060, SAVED_CURVE_FIELD),
      gNode("evaluate-stored", "curve.evaluateFloat", 1860, 1000, { "default:time": 1 }),
      gNode("assert-curve", "debug.assertEqual", 1620, 900, { "default:expected": 20, "default:message": "The SavedCurve Save Field lost its curve" }),
      gNode("store-tag", "saveGame.setField", 1380, 1200, { ...SAVED_TAG_FIELD, "default:value": types.tags.scripting }),
      gNode("store-speed", "saveGame.setField", 1620, 1200, { ...savedSpeed, "default:value": SPEED_MODE_ID.Fast }),
      gNode("stored-tag", "saveGame.getField", 1860, 1360, SAVED_TAG_FIELD),
      gNode("assert-tag", "debug.assertEqual", 1860, 1200, { "default:expected": types.tags.scripting, "default:message": "The SavedTag Save Field lost its Tag" }),
      gNode("stored-speed", "saveGame.getField", 2100, 1360, savedSpeed),
      gNode("assert-speed", "debug.assertEqual", 2100, 1200, { "default:expected": SPEED_MODE_ID.Fast, "default:message": "The SavedSpeed Save Field lost its Enum member" }),
      gNode("stored-visits", "saveGame.getField", 220, 300, VISITS_FIELD),
      gNode("next-visits", "math.add", 440, 300, { aType: "int", bType: "int", "default:b": 1 }),
      setVar("set-visits", visits, 660, 0),
      gNode("store-visits", "saveGame.setField", 900, 0, VISITS_FIELD),
      // Beside the probe (its place in the scene), and gone again before the load that makes them.
      ...(["mark", "quiet"] as const).flatMap((id, index) => [
        gNode(id, "actor.spawn", 660 + index * 240, 1560, { "default:classId": index ? CLASS.saveMarkQuiet : CLASS.saveMark,
          "default:transform": markAt(index ? 10.2 : 8.8) }),
        gNode(`end-${id}`, "actor.destroy", 1860 + index * 240, 1560),
      ]),
      gNode("save", "saveGame.saveGame", 1140, 0),
      format("saved-text", 1380, 220, "Saved visits {visits}"),
      printText("saved", 1620, 0, "ft-data-save", undefined, 8),
      // Load Game reads the save back: Visits is cleared first, so only the Save Game Component's restore sets it.
      setVar("clear-visits", visits, 1860, 0, 0),
      gNode("reload", "saveGame.loadGame", 2100, 0),
      getVar("reloaded-visits", visits, 2340, 220),
      gNode("assert-reloaded-visits", "debug.assertEqual", 2340, 0, { "default:message": "Load Game did not restore the saved Visits" }),
      gNode("reloaded-field", "saveGame.getField", 2580, 220, VISITS_FIELD),
      gNode("assert-reloaded-field", "debug.assertEqual", 2580, 0, { "default:message": "Load Game did not read back the Visits Save Field" }),
      gNode("assert-actors-restored", "debug.assert", 2820, 0, { "default:message": "Load Game reported this Scene's saved actors as skipped" }),
      format("reloaded-text", 3060, 220, "Save Probe loaded Visits {visits} back from its save"),
      printText("reloaded", 3060, 0, "ft-data-reload", undefined, 8),
      gNode("assert-reload", "debug.assert", 2340, 380, { "default:condition": false }),
      format("failed-text", 1380, 380, "Save failed: {error}"),
      gNode("assert-saved", "debug.assert", 1380, 540, { "default:condition": false }),
      printText("save-failed", 1620, 220, "ft-data-save", undefined, 8),
    ],
    edges: [
      gExec("begin", "load"),
      gWire("load", "completed", "set-visits", "execIn"),
      gWire("load", "failed", "set-visits", "execIn"),
      gWire("stored-visits", "value", "next-visits", "a"),
      gWire("next-visits", "out", "set-visits", "value"),
      gExec("set-visits", "store-visits"),
      gWire("set-visits", "out", "store-visits", "value"),
      gExec("store-visits", "store-range"),
      gWire("get-saved-range", "value", "store-range", "value"),
      gExec("store-range", "store-curve"),
      gWire("get-saved-curve", "value", "store-curve", "value"),
      gExec("store-curve", "store-tag"),
      gExec("store-tag", "store-speed"),
      ...gChain("store-speed", "mark", "quiet", "save"),
      gWire("mark", "out", "end-mark", "target"),
      gWire("quiet", "out", "end-quiet", "target"),
      gWire("save", "completed", "assert-range", "execIn"),
      gWire("stored-range", "value", "stored-bounds", "in"),
      gWire("stored-bounds", "Min", "clamp-stored", "min"),
      gWire("stored-bounds", "Max", "clamp-stored", "max"),
      gWire("clamp-stored", "result", "assert-range", "actual"),
      gExec("assert-range", "assert-curve"),
      gWire("stored-curve", "value", "evaluate-stored", "curve"),
      gWire("evaluate-stored", "value", "assert-curve", "actual"),
      gExec("assert-curve", "assert-tag"),
      gWire("stored-tag", "value", "assert-tag", "actual"),
      gExec("assert-tag", "assert-speed"),
      gWire("stored-speed", "value", "assert-speed", "actual"),
      gExec("assert-speed", "saved"),
      ...gChain("saved", "end-mark", "end-quiet", "clear-visits"),
      gWire("clear-visits", "execOut", "reload", "execIn"),
      gWire("reload", "completed", "assert-reloaded-visits", "execIn"),
      gWire("reloaded-visits", "value", "assert-reloaded-visits", "actual"),
      // Against the count this Play saved: a packaged game keeps its saves, so its next launch counts on.
      gWire("set-visits", "out", "assert-reloaded-visits", "expected"),
      gWire("set-visits", "out", "assert-reloaded-field", "expected"),
      gWire("reloaded-visits", "value", "reloaded-text", fmtArg("visits")),
      gWire("reloaded-text", "out", "reloaded", "inString"),
      ...gChain("assert-reloaded-visits", "assert-reloaded-field", "assert-actors-restored", "reloaded"),
      gWire("reload", "actorsRestored", "assert-actors-restored", "condition"),
      gWire("reloaded-field", "value", "assert-reloaded-field", "actual"),
      gWire("reload", "failed", "assert-reload", "execIn"),
      gWire("reload", "error", "assert-reload", "message"),
      gWire("save", "failed", "assert-saved", "execIn"),
      gExec("assert-saved", "save-failed"),
      gWire("set-visits", "out", "saved-text", fmtArg("visits")),
      gWire("saved-text", "out", "saved", "inString"),
      gWire("save", "error", "failed-text", fmtArg("error")),
      gWire("failed-text", "out", "save-failed", "inString"),
      gWire("failed-text", "out", "assert-saved", "message"),
    ],
  });
  const ref = await saveClass(ctx, CLASS.saveProbe, "Actor", graph, DATA_FOLDER);
  return { ref, components };
}

/** Scene Streaming Actor Class: Begin Play waits, then Load Scene (Async) on itself. */
async function saveStreamLoader(ctx: FeatureTestContext): Promise<PlacedClass> {
  const components = createSceneStreamingActor("prefab").components;
  Object.assign(components[0]!.properties, { persistentState: true });
  const graph = classGraph({
    components,
    nodes: [
      gNode("begin", "flow.event.beginPlay", 0, 0),
      delay("settle", 220, 0, STREAM_DELAY_SECONDS),
      gNode("self", "actor.getSelf", 220, 180),
      cast("as-streaming", 460, 0, "SceneStreamingActor"),
      gNode("load", "sceneStreaming.loadSceneAsync", 700, 0),
      gNode("scene-name", "sceneStreaming.getTargetSceneName", 700, 200),
      format("loading-text", 940, 200, "Streaming {scene}"),
      printText("loading", 1180, 0, "ft-stream-loader"),
      // Once, so that Persistent State brings the room back: the Streamed Spinner goes on from its angle.
      delay("stay", 1420, 0, 0.5),
      gNode("is-loaded", "sceneStreaming.isSceneLoaded", 1420, 200),
      gNode("if-loaded", "flow.branch", 1660, 0),
      gNode("unload-room", "sceneStreaming.unloadSceneBlocking", 1900, 0),
      gNode("reload-room", "sceneStreaming.loadSceneBlocking", 2140, 0),
    ],
    edges: [
      ...gChain("begin", "settle", "as-streaming"),
      gExec("as-streaming", "load", "success"),
      gExec("load", "loading"),
      gWire("self", "out", "as-streaming", "object"),
      gWire("as-streaming", "result", "load", "target"),
      gWire("as-streaming", "result", "scene-name", "target"),
      gWire("scene-name", "out", "loading-text", fmtArg("scene")),
      gWire("loading-text", "out", "loading", "inString"),
      ...gChain("loading", "stay", "if-loaded"),
      gExec("if-loaded", "unload-room", "true"),
      gExec("unload-room", "reload-room"),
      ...["is-loaded", "unload-room", "reload-room"].map((id) => gWire("as-streaming", "result", id, "target")),
      gWire("is-loaded", "out", "if-loaded", "condition"),
    ],
  });
  const ref = await saveClass(ctx, CLASS.streamLoader, "SceneStreamingActor", graph);
  return { ref, components };
}

/**
 * An actor of the Streamed Room that counts its first Begin Play. When the room comes back (Is Loading), its Begin Play
 * clears the count, and Event On State Restored finds it again: Persistent State puts it back after Begin Play.
 */
async function saveRoomMemory(ctx: FeatureTestContext): Promise<PlacedClass> {
  const visits = varMember("ft-stream-var-visits", "Visits", "int", 0);
  const components = [scaledMesh("prefab-mesh", "sphere", 0.3, null)];
  const ref = await saveClass(ctx, CLASS.roomMemory, "Actor", classGraph({
    members: [visits],
    components,
    nodes: [
      gNode("begin", "flow.event.beginPlay", 0, 0),
      gNode("loading", "saveGame.isLoading", 220, 0),
      setVar("count", visits, 460, -80, 1),
      setVar("clear", visits, 460, 80, 0),
      gNode("restored", "flow.event.stateRestored", 0, 320),
      getVar("visits", visits, 220, 480),
      gNode("assert-visits", "debug.assertEqual", 220, 320, { "default:expected": 1, "default:message": "Persistent State did not put Visits back after Begin Play" }),
      printText("back", 460, 320, "ft-stream-memory", "Streamed Room came back as it was", 8),
    ],
    edges: [
      gExec("begin", "loading"),
      gWire("loading", "false", "count", "execIn"),
      gWire("loading", "true", "clear", "execIn"),
      ...gChain("restored", "assert-visits", "back"),
      gWire("visits", "value", "assert-visits", "actual"),
    ],
  }));
  return { ref, components };
}

/** `ft_stats`: Score, Spinner and spawned counts. */
async function saveStatsCommand(ctx: FeatureTestContext): Promise<void> {
  const graph = classGraph({
    nodes: [
      commandRun("ft_stats", "Print FeatureTest scripting counters"),
      gNode("score-subsystem", "subsystem.get", 0, 200, { classId: CLASS.scoreSubsystem }),
      getVarOn("get-score", SCORE, CLASS.scoreSubsystem, 220, 200),
      gNode("spinners", "actor.getAllOfClass", 0, 340, { "default:classId": CLASS.spinner }),
      gNode("spinner-count", "array.length", 220, 340),
      gNode("spawned", "actor.getAllOfClass", 0, 460, { "default:classId": CLASS.spawned }),
      gNode("spawned-count", "array.length", 220, 460),
      format("stats-text", 460, 300, "FeatureTest score {score}, spinners {spinners}, spawned {spawned}"),
      report("report", 700, 0, true),
    ],
    edges: [
      gExec("run", "report"),
      gWire("score-subsystem", "subsystem", "get-score", "target"),
      gWire("get-score", "value", "stats-text", fmtArg("score")),
      gWire("spinners", "out", "spinner-count", "array"),
      gWire("spinner-count", "out", "stats-text", fmtArg("spinners")),
      gWire("spawned", "out", "spawned-count", "array"),
      gWire("spawned-count", "out", "stats-text", fmtArg("spawned")),
      gWire("stats-text", "out", "report", "output"),
    ],
  });
  await saveClass(ctx, CLASS.statsCommand, "DebugCommand", graph);
}

/** The Feature Test's link for `ft_system docs`: the public documentation. */
const FEATURE_TEST_DOCS_URL = "https://hideoutgames.github.io/BabylonSlate/docs/";

/**
 * `ft_system <info|copy|docs|slomo|quit> [value]`: the System and time-control nodes whose
 * results or side effects vary by device, so they run only when someone asks. `info` reports
 * the device, view, locale and both clocks; `copy` copies that report; `docs` opens the
 * documentation; `slomo` sets time dilation to `value`; `quit` ends the session.
 */
async function saveSystemCommand(ctx: FeatureTestContext): Promise<void> {
  const graph = classGraph({
    nodes: [
      commandRun("ft_system", "Report the device, or copy, open docs, set slow motion or quit", [
        { name: "action", type: "string" },
        { name: "value", type: "float", optional: true, defaultValue: 1 },
      ]),
      gNode("action", "flow.switchString", 240, 0, { cases: ["info", "copy", "docs", "slomo", "pause", "resume", "quit"] }),
      gNode("platform", "system.getPlatform", 0, 900),
      gNode("platform-text", "enum.toString", 220, 900, { enumGuid: "engine:Platform" }),
      gNode("touch", "system.isTouchDevice", 0, 1000),
      gNode("editor", "system.isInEditor", 0, 1080),
      gNode("development", "system.isDevelopmentBuild", 0, 1160),
      gNode("view", "system.getViewportSize", 0, 1240),
      gNode("locale", "system.getLocale", 0, 1360),
      gNode("game-time", "time.getGameTimeSeconds", 0, 1460),
      gNode("real-time", "time.getRealTimeSeconds", 0, 1540),
      gNode("dilation", "time.getTimeDilation", 0, 1620),
      gNode("game-paused", "system.isGamePaused", 0, 1700),
      gNode("input-mode", "input.getInputMode", 0, 1780),
      gNode("input-mode-text", "enum.toString", 220, 1780, { enumGuid: "engine:InputMode" }),
      format("info-text", 480, 900,
        "{platform}, touch {touch}, in editor {editor}, development {development}, view {view} ({aspect}), " +
        "locale {locale}, game time {game}s, real time {real}s, dilation {dilation}, paused {paused}, input {input}"),
      report("report-info", 720, -160, true),
      gNode("copy", "system.copyToClipboard", 720, -40),
      report("report-copy", 960, -40, true, "Copied the ft_system info report"),
      gNode("docs", "system.openUrl", 720, 80, { "default:url": FEATURE_TEST_DOCS_URL }),
      report("report-docs", 960, 80, true, "Opening the Haptic documentation"),
      gNode("slomo", "time.setTimeDilation", 720, 200),
      report("report-slomo", 960, 200, true, "Time dilation set from the next step"),
      gNode("pause", "system.setGamePaused", 720, 440, { "default:paused": true }),
      // A pause menu's input: only Scene Layers (FT_HUD) take input until resume gives it back to the Scene.
      gNode("pause-input", "input.setInputMode", 960, 440, { "default:mode": "Layers Only" }),
      report("report-pause", 1220, 440, true, "Game paused: FT_HUD, the Fast Spinner and the Game Instance keep ticking; input goes to Scene Layers only"),
      gNode("resume", "system.setGamePaused", 720, 560, { "default:paused": false }),
      gNode("resume-input", "input.setInputMode", 960, 560, { "default:mode": "Scene & Layers" }),
      report("report-resume", 1220, 560, true, "Game resumed"),
      gNode("quit", "system.quitGame", 720, 320),
      report("report-quit", 960, 320, true, "Quitting after this step"),
      report("report-unknown", 720, 680, false, "Use ft_system info, copy, docs, slomo [rate], pause, resume or quit"),
    ],
    edges: [
      gExec("run", "action"),
      gWire("run", "action", "action", "value"),
      gWire("action", "case:info", "report-info", "execIn"),
      gWire("action", "case:copy", "copy", "execIn"),
      gWire("action", "case:docs", "docs", "execIn"),
      gWire("action", "case:slomo", "slomo", "execIn"),
      gWire("action", "case:pause", "pause", "execIn"),
      gWire("action", "case:resume", "resume", "execIn"),
      gWire("action", "case:quit", "quit", "execIn"),
      gWire("action", "default", "report-unknown", "execIn"),
      gExec("copy", "report-copy"),
      gExec("docs", "report-docs"),
      gExec("slomo", "report-slomo"),
      gExec("pause", "pause-input"),
      gExec("pause-input", "report-pause"),
      gExec("resume", "resume-input"),
      gExec("resume-input", "report-resume"),
      gExec("quit", "report-quit"),
      gWire("run", "value", "slomo", "timeDilation"),
      gWire("platform", "platform", "platform-text", "in"),
      gWire("platform-text", "out", "info-text", fmtArg("platform")),
      gWire("touch", "touchDevice", "info-text", fmtArg("touch")),
      gWire("editor", "inEditor", "info-text", fmtArg("editor")),
      gWire("development", "developmentBuild", "info-text", fmtArg("development")),
      gWire("view", "size", "info-text", fmtArg("view")),
      gWire("view", "aspectRatio", "info-text", fmtArg("aspect")),
      gWire("locale", "locale", "info-text", fmtArg("locale")),
      gWire("game-time", "seconds", "info-text", fmtArg("game")),
      gWire("real-time", "seconds", "info-text", fmtArg("real")),
      gWire("dilation", "timeDilation", "info-text", fmtArg("dilation")),
      gWire("game-paused", "paused", "info-text", fmtArg("paused")),
      gWire("input-mode", "mode", "input-mode-text", "in"),
      gWire("input-mode-text", "out", "info-text", fmtArg("input")),
      gWire("info-text", "out", "report-info", "output"),
      gWire("info-text", "out", "copy", "text"),
    ],
  });
  await saveClass(ctx, CLASS.systemCommand, "DebugCommand", graph);
}

/**
 * `ft_spawn [count]`: For Loop of Spawn Actor in a 10 × 10 grid, stacked in layers. Its Preload Class is off, so
 * `FT_ScriptSpawned` stays a Load on Demand reference of the command's Class (`ft_code` keeps the default, on).
 */
async function saveSpawnCommand(ctx: FeatureTestContext): Promise<void> {
  const origin = zonePoint("scripting", [-10, 3, 1]);
  const spacing = m(1);
  const graph = classGraph({
    nodes: [
      commandRun("ft_spawn", "Spawn FT_ScriptSpawned actors in the Scripting zone", [
        { name: "count", type: "int", optional: true, defaultValue: SPAWN_COMMAND_DEFAULT_COUNT },
      ]),
      gNode("last-index", "math.sub", 220, 200, { aType: "int", bType: "int", "default:b": 1 }),
      gNode("loop", "flow.forLoop", 440, 0, { "default:firstIndex": 0 }),
      gNode("column", "math.mod", 680, 200, { aType: "int", bType: "int", "default:b": 10 }),
      gNode("row-raw", "math.div", 680, 320, { aType: "int", bType: "int", "default:b": 10 }),
      gNode("row", "math.mod", 880, 320, { aType: "int", bType: "int", "default:b": 10 }),
      gNode("layer", "math.div", 680, 440, { aType: "int", bType: "int", "default:b": 100 }),
      gNode("x-step", "math.mul", 1080, 200, { "default:b": spacing }),
      gNode("x", "math.add", 1280, 200, { "default:b": origin[0] }),
      gNode("y-step", "math.mul", 1080, 440, { "default:b": spacing }),
      gNode("y", "math.add", 1280, 440, { "default:b": origin[1] }),
      gNode("z-step", "math.mul", 1080, 320, { "default:b": spacing }),
      gNode("z", "math.add", 1280, 320, { "default:b": origin[2] }),
      gNode("location", "vector.make3", 1480, 320),
      gNode("pose", "struct.makeTransform", 1680, 320, { "default:rotation": ZERO_ROTATOR }),
      gNode("spawn", "actor.spawn", 1900, 0, { "default:classId": CLASS.spawned, preloadClass: false }),
      format("done-text", 680, 600, "Spawned {count} FT_ScriptSpawned"),
      report("report", 900, 560, true),
    ],
    edges: [
      gExec("run", "loop"),
      gWire("run", "count", "last-index", "a"),
      gWire("last-index", "out", "loop", "lastIndex"),
      gWire("loop", "loopBody", "spawn", "execIn"),
      gWire("loop", "completed", "report", "execIn"),
      gWire("loop", "index", "column", "a"),
      gWire("loop", "index", "row-raw", "a"),
      gWire("row-raw", "out", "row", "a"),
      gWire("loop", "index", "layer", "a"),
      gWire("column", "out", "x-step", "a"),
      gWire("x-step", "out", "x", "a"),
      gWire("layer", "out", "y-step", "a"),
      gWire("y-step", "out", "y", "a"),
      gWire("row", "out", "z-step", "a"),
      gWire("z-step", "out", "z", "a"),
      gWire("x", "out", "location", "x"),
      gWire("y", "out", "location", "y"),
      gWire("z", "out", "location", "z"),
      gWire("location", "out", "pose", "location"),
      gWire("pose", "out", "spawn", "transform"),
      gWire("run", "count", "done-text", fmtArg("count")),
      gWire("done-text", "out", "report", "output"),
    ],
  });
  await saveClass(ctx, CLASS.spawnCommand, "DebugCommand", graph);
}

/** `ft_stream`: toggles the Stream Loader's room (Load / Unload Scene (Async)). */
async function saveStreamCommand(ctx: FeatureTestContext): Promise<void> {
  const graph = classGraph({
    nodes: [
      commandRun("ft_stream", "Toggle the streamed FT_StreamedRoom"),
      gNode("find-loader", "actor.getOfClass", 0, 200, { "default:classId": CLASS.streamLoader }),
      cast("as-streaming", 240, 0, "SceneStreamingActor"),
      gNode("is-loaded", "sceneStreaming.isSceneLoaded", 480, 200),
      gNode("loaded-branch", "flow.branch", 720, 0),
      gNode("unload", "sceneStreaming.unloadSceneAsync", 960, -80),
      report("report-unload", 1200, -80, true, `Unloading ${STREAMED_ROOM_NAME}`),
      gNode("load", "sceneStreaming.loadSceneAsync", 960, 80),
      report("report-load", 1200, 80, true, `Loading ${STREAMED_ROOM_NAME}`),
      report("report-missing", 720, 240, false, "No FT_StreamLoader in this scene"),
    ],
    edges: [
      gExec("run", "as-streaming"),
      gWire("find-loader", "out", "as-streaming", "object"),
      gWire("as-streaming", "success", "loaded-branch", "execIn"),
      gWire("as-streaming", "failed", "report-missing", "execIn"),
      gWire("as-streaming", "result", "is-loaded", "target"),
      gWire("is-loaded", "out", "loaded-branch", "condition"),
      gWire("loaded-branch", "true", "unload", "execIn"),
      gWire("loaded-branch", "false", "load", "execIn"),
      gWire("as-streaming", "result", "unload", "target"),
      gWire("as-streaming", "result", "load", "target"),
      gExec("unload", "report-unload"),
      gExec("load", "report-load"),
    ],
  });
  await saveClass(ctx, CLASS.streamCommand, "DebugCommand", graph);
}

/**
 * `ft_travel`: Change Scene to `FT_2D`. Its Preload Scene is off, so `FT_2D` stays a Load on Demand reference of the
 * command's Class: no Scene of the starter loads it at start-up, and the Game Instance prints its loading progress.
 */
async function saveTravelCommand(ctx: FeatureTestContext): Promise<void> {
  const scene = await ctx.host.guidForAsset(ctx.storagePath(SCENES_FOLDER, newAssetFileName("Scene", FEATURE_TEST_TWO_D_SCENE_NAME)));
  const graph = classGraph({
    nodes: [
      commandRun("ft_travel", `Change Scene to ${FEATURE_TEST_TWO_D_SCENE_NAME}, loaded on demand`),
      gNode("change", "scene.change", 220, 0, { "default:scene": scene, preloadScene: false }),
      gNode("game-instance", "gameInstance.get", 220, 200),
      cast("as-game-instance", 460, 0, CLASS.gameInstance),
      gNode("show-loading", "flow.event.call", 700, 0, {
        title: `Call ${GI_SHOW_LOADING.name}`,
        memberId: GI_SHOW_LOADING.id,
        name: GI_SHOW_LOADING.name,
        classId: CLASS.gameInstance,
        implicitSelf: false,
        pins: GI_SHOW_LOADING.pins,
      }),
      report("report", 940, 0, true, `Changing Scene to ${FEATURE_TEST_TWO_D_SCENE_NAME}`),
    ],
    edges: [
      ...gChain("run", "change", "as-game-instance"),
      gWire("game-instance", "gameInstance", "as-game-instance", "object"),
      gExec("as-game-instance", "show-loading", "success"),
      gWire("as-game-instance", "result", "show-loading", "target"),
      gExec("show-loading", "report"),
    ],
  });
  await saveClass(ctx, CLASS.travelCommand, "DebugCommand", graph);
}

/** Editor Function Library (authored only) and the registered Editor Utility Object. */
async function saveEditorClasses(ctx: FeatureTestContext): Promise<void> {
  const double = fnMember("ft-editor-fn-double", "DoubleIt", [
    { id: "Value", name: "Value", typeId: "float", direction: "in" },
    { id: "Result", name: "Result", typeId: "float", direction: "out" },
  ]);
  await saveClass(ctx, CLASS.editorMath, "EditorFunctionLibrary", classGraph({
    members: [double],
    functionGraphs: {
      [double.id]: fnGraph(double, {
        nodes: [gNode("double-mul", "math.mul", 400, 220, { "default:b": 2 })],
        edges: [
          gWire(inputId(double), "Value", "double-mul", "a"),
          gWire("double-mul", "out", outputId(double), "Result"),
        ],
      }),
    },
  }), EDITOR_FOLDER);

  await saveClass(ctx, CLASS.editorProbe, "EditorUtilityObject", featureTestEditorProbeGraph(), EDITOR_FOLDER);
}

/**
 * `FT_EditorProbe`, the registered Editor Utility Object: it logs editor startup and scene opens, and counts the
 * scene saves of the session in its SaveCount variable.
 */
export function featureTestEditorProbeGraph(): SerializedGraph {
  const saves = varMember("ft-editor-var-save-count", "SaveCount", "int", 0);
  return classGraph({
    members: [saves],
    nodes: [
      gNode("startup", "flow.event.editorStartup", 0, 0),
      logLine("startup-log", 240, 0, "FeatureTest editor utility started"),
      gNode("scene-open", "flow.event.sceneOpen", 0, 160),
      logLine("open-log", 240, 160, "FeatureTest scene opened"),
      gNode("scene-saved", "flow.event.sceneSaved", 0, 320),
      getVar("get-saves", saves, 0, 480),
      gNode("next-saves", "math.add", 220, 480, { aType: "int", bType: "int", "default:b": 1 }),
      setVar("set-saves", saves, 440, 320),
      format("saved-text", 660, 480, "FeatureTest scene saved {count} times this session"),
      logLine("saved-log", 880, 320),
    ],
    edges: [
      gExec("startup", "startup-log"),
      gExec("scene-open", "open-log"),
      gExec("scene-saved", "set-saves"),
      gWire("get-saves", "value", "next-saves", "a"),
      gWire("next-saves", "out", "set-saves", "value"),
      gExec("set-saves", "saved-log"),
      gWire("set-saves", "out", "saved-text", fmtArg("count")),
      gWire("saved-text", "out", "saved-log", "message"),
    ],
  });
}

// ---------------------------------------------------------------------------
// Prefab and streamed sub-scene

/** Logic-free Prefab: cylinder plus a 3D Text label. */
async function saveMarkerPrefab(
  ctx: FeatureTestContext,
  font: string,
  materialGuid: string | null,
): Promise<{ guid: string; components: SerializedComponent[] }> {
  const mesh = meshComp("prefab-mesh", "cylinder", { materialGuid });
  const components = [mesh, textLabel("prefab-label", "FT Prefab", font, [0, 1.1, 0], 0.3, mesh.id)];
  const guid = await saveDocumentGuid(ctx, "prefab", PREFAB_FOLDER, newAssetFileName("Prefab", "FT_ScriptMarker"), { components });
  return { guid, components };
}

/** `FT_StreamedRoom`: platform, pillars, sign and a scripted Spinner; no camera, sky or lights. */
async function addStreamedRoom(ctx: FeatureTestContext, spinner: PlacedClass, font: string): Promise<string> {
  const room = createDefaultScene("3d");
  room.name = STREAMED_ROOM_NAME;
  room.actors = [];
  room.settings.defaultCameraActorId = null;
  const add = (entry: SerializedActor) => ctx.addActor(entry, { scene: room });
  add(actor("ft-scripting-room-platform", "Room Platform", tfm([0, 0.15, 0], { scale: [5, 0.2, 5] }), [
    meshComp("ft-scripting-room-platform-mesh", "box", { collision: "simple" }),
  ]));
  ([[-3, -3], [3, -3], [-3, 3], [3, 3]] as const).forEach(([x, z], index) => {
    const id = `ft-scripting-room-pillar-${index + 1}`;
    add(actor(id, `Room Pillar ${index + 1}`, tfm([x, 1.05, z], { scale: [0.4, 1, 0.4] }), [
      meshComp(`${id}-mesh`, "cylinder"),
    ]));
  });
  const memory = await saveRoomMemory(ctx);
  add(actor("ft-scripting-room-memory", "Room Memory", tfm([1.5, 0.6, 0]), instanceComponents("ft-scripting-room-memory", memory.components), { classId: memory.ref.classId }));
  add(actor("ft-scripting-room-sign", "Room Sign", tfm([0, 2.6, 3.4]), [
    textLabel("ft-scripting-room-sign-text", "Streamed Room", font, [0, 0, 0], 0.45),
  ]));
  add(actor("ft-scripting-room-spinner", "Streamed Spinner", tfm([0, 1.4, 0]),
    instanceComponents("ft-scripting-room-spinner", spinner.components),
    {
      classId: spinner.ref.classId,
      variables: { [SPINNER_VAR.speedMode]: SPEED_MODE_ID.Fast, [SPINNER_VAR.config]: { [SPIN_FIELD.label]: "Streamed Spinner", [SPIN_FIELD.rate]: 1.5 } },
    }));
  const saved = await ctx.addSceneDocument({
    kind: "scene",
    folder: SCENES_FOLDER,
    name: STREAMED_ROOM_NAME,
    content: room,
    order: SCENE_SAVE_ORDER.subScene,
  });
  return saved.guid;
}

// ---------------------------------------------------------------------------
// Placement

/**
 * Class instance rows: `prefab-<suffix>` becomes `<actorId>-<suffix>` with
 * `sourceId` kept. `overrides` are instance-owned properties (`overrideKeys`).
 */
function instanceComponents(
  actorId: string,
  templates: readonly SerializedComponent[],
  overrides: Record<string, Record<string, unknown>> = {},
): SerializedComponent[] {
  const idOf = (id: string) => `${actorId}-${id.replace(/^prefab-/, "")}`;
  return templates.map((template) => {
    const override = overrides[template.id];
    return {
      ...structuredClone(template),
      id: idOf(template.id),
      parentId: template.parentId ? idOf(template.parentId) : null,
      sourceId: template.id,
      ...(override
        ? { properties: { ...structuredClone(template.properties), ...override }, overrideKeys: instanceOverrideKeys(template, Object.keys(override)) }
        : {}),
    };
  });
}

function placeScriptingZone(ctx: FeatureTestContext, refs: ScriptingRefs, types: ScriptingTypes): void {
  const zone = ctx.zone("scripting");
  zone.floor();
  const folder = (suffix: string, name: string) => {
    const id = `${zone.folderId}-${suffix}`;
    ctx.mainScene.folders.push({ id, name, parentFolderId: zone.folderId });
    return id;
  };
  const spinnersFolder = folder("spinners", "Spinners");
  const probesFolder = folder("probes", "Probes");
  const prefabsFolder = folder("prefabs", "Prefabs");
  const add = (entry: SerializedActor, folderId: string) => {
    entry.folderId = folderId;
    return ctx.addActor(entry, { zone: "scripting" });
  };
  const placeClass = (
    id: string,
    name: string,
    placed: PlacedClass,
    position: Vec3,
    folderId: string,
    // `properties` are engine properties (Tags); `variables` the Class's variables' values by member id.
    options: { classId?: string; properties?: Record<string, unknown>; variables?: Record<string, unknown>; overrides?: Record<string, Record<string, unknown>> } = {},
  ) => add(actor(id, name, tf(position), instanceComponents(id, placed.components, options.overrides), {
    classId: options.classId ?? placed.ref.classId,
    ...(options.properties ? { properties: options.properties } : {}),
    ...(options.variables ? { variables: options.variables } : {}),
  }), folderId);

  // Spinner grid: Speed Mode per row, an extra Perf.Heavy Tag on the last column.
  const { columns, rows, spacing } = SPINNER_GRID;
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      // The Spinner's variables' values, by member id.
      const variables: Record<string, unknown> = { [SPINNER_VAR.speedMode]: SPEED_MODE_ID[SPEED_MODES[row % SPEED_MODES.length]!] };
      if (column === columns - 1) variables[SPINNER_VAR.actorTags] = { Tags: [types.tags.scripting, types.tags.perfHeavy] };
      placeClass(
        `ft-scripting-spinner-${row + 1}-${column + 1}`,
        `Spinner ${row + 1}-${column + 1}`,
        refs.spinner,
        zone.at(-10 + column * spacing, 1.2, -10 + row * spacing),
        spinnersFolder,
        { variables },
      );
    }
  }
  const emissive = ctx.assets.materials.emissive;
  placeClass("ft-scripting-spinner-fast", "Fast Spinner", refs.spinner, zone.at(2, 1.2, -9), spinnersFolder, {
    classId: CLASS.spinnerFast,
    variables: { [SPINNER_VAR.speedMode]: SPEED_MODE_ID.Fast },
    overrides: emissive ? { "prefab-mesh": { materialGuid: emissive } } : {},
  });

  // Placed already synced: its Class's Root Scale is baked into the inherited top-level rows.
  const stepped = { ...refs.spinner, components: applyRootScaleToComponents(refs.spinner.components, SPINNER_STEPPED_ROOT_SCALE) };
  placeClass("ft-scripting-spinner-stepped", "Stepped Spinner", stepped, zone.at(2, 1.2, -6), spinnersFolder, {
    classId: CLASS.spinnerStepped,
    variables: { [SPINNER_VAR.speedMode]: SPEED_MODE_ID.Fast },
  });

  placeClass("ft-scripting-interface-probe", "Interface Probe", refs.interfaceProbe, zone.at(4.5, 0.6, -9), probesFolder, {
    variables: {
      [PROBE_VAR.route]: [3, 1, 2],
      [PROBE_VAR.loads]: [{ key: "crate", value: 4 }],
      [PROBE_VAR.buddy]: { $sceneValue: "reference", actorId: "ft-scripting-spinner-fast" },
    },
  });
  placeClass("ft-scripting-object-probe", "Object Probe", refs.objectProbe, zone.at(7, 0.6, -6), probesFolder);
  placeClass("ft-scripting-palette-probe", "Palette Probe", refs.paletteProbe, zone.at(0, 0.6, -3), probesFolder);
  placeClass("ft-scripting-camera-shake-probe", "Camera Shake Probe", refs.cameraShakeProbe, zone.at(9.5, 0.6, -6), probesFolder);
  placeClass("ft-scripting-touch-probe", "Touch Probe", refs.touchProbe, zone.at(4.5, 0.6, -6), probesFolder);
  placeClass("ft-scripting-look-probe", "Look Probe", refs.lookProbe, zone.at(4.5, 0.6, 1), probesFolder);
  // The placed probe overrides its Class's Tags, adding Perf.Heavy.
  placeClass("ft-scripting-data-probe", "Data Probe", refs.dataProbe, zone.at(7, 0.45, -9), probesFolder, {
    properties: { [ACTOR_TAGS_PROPERTY]: { Tags: [types.tags.scripting, types.tags.perfHeavy] } },
  });
  placeClass("ft-scripting-save-probe", "Save Probe", refs.saveProbe, zone.at(9.5, 0.45, -9), probesFolder);

  [3, 6, 9].forEach((x, index) => {
    const id = `ft-scripting-marker-${index + 1}`;
    add(actor(id, `Prefab Marker ${index + 1}`, tf(zone.at(x, 0.75, -3)),
      instanceComponents(id, refs.marker.components), { prefabGuid: refs.marker.guid }), prefabsFolder);
  });

  const font = requireRef(ctx.assets.fonts.facetype, "the facetype Font");
  add(actor("ft-scripting-console-sign", "Console Commands Sign", tf(zone.at(6, 2.4, 11)), [
    textLabel("ft-scripting-console-sign-text", "Console: ft_spawn 10 | ft_stream | ft_travel | ft_stats | ft_system info | ft_code", font, [0, 0, 0], 0.4),
  ]), zone.folderId);
}

/** Stream Loader (Scene Streaming Actor Class) targeting `FT_StreamedRoom`. */
function placeStreamingZone(ctx: FeatureTestContext, refs: ScriptingRefs): void {
  const zone = ctx.zone("streaming");
  zone.floor();
  const id = "ft-scripting-stream-loader";
  const target = { sceneGuid: refs.roomGuid, sceneName: STREAMED_ROOM_NAME };
  ctx.addActor(actor(id, "Stream Loader", tf(zone.at(0, 0, -1)),
    instanceComponents(id, refs.streamLoader.components, {
      "prefab-scene-streaming": target,
      "prefab-scene-name": { text: STREAMED_ROOM_NAME },
    }),
    { classId: refs.streamLoader.ref.classId }), { zone: "streaming" });
}
