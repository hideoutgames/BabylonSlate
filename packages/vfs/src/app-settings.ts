import { z } from "zod";
import {
  DEFAULT_EDITOR_DROP_DISTANCE,
  DEFAULT_TRACE_BYTE_BUDGET,
  DEFAULT_TRACES_KEPT,
  MAX_TRACES_KEPT,
  normalizeProjectAppearance,
  normalizeScalabilitySettings,
  QUALITY_GROUPS,
  storedProjectAppearance,
  storedScalabilitySettings,
  type StoredScalabilitySettings,
  DEFAULT_GRID_TILE_SIZE,
  UNITS_PER_METRE,
} from "@haptic/core";

/** Each undo step retains a document snapshot; keep the history bounded. */
export const MAX_UNDO_HISTORY_LENGTH = 1000;
/** Placement trace reach for new actors (25 m); short, so far surfaces do not grab them. */
const DEFAULT_EDITOR_PLACEMENT_DISTANCE = 25 * UNITS_PER_METRE;

const MEBIBYTE = 1024 * 1024;
/** Per-document Undo memory limit, in bytes (Undo Memory Limit preference). */
export const DEFAULT_UNDO_BYTE_BUDGET = 16 * MEBIBYTE;
export const MIN_UNDO_BYTE_BUDGET = MEBIBYTE;
export const MAX_UNDO_BYTE_BUDGET = 1024 * MEBIBYTE;
/** Below this a visible viewport is unusably choppy. */
export const MIN_VIEWPORT_FRAME_CAP = 10;
export const MAX_VIEWPORT_FRAME_CAP = 240;
/** Selected camera and capture lens previews; at most the rate a 60 Hz viewport presents. */
export const MIN_CAMERA_PREVIEW_FRAME_RATE = 1;
export const MAX_CAMERA_PREVIEW_FRAME_RATE = 60;
export const DEFAULT_CAMERA_PREVIEW_FRAME_RATE = 30;
/** Selection Warm-Up Limit, in megabytes of a million bytes, as a capped warm-up starts out. */
export const DEFAULT_SELECTION_WARM_UP_LIMIT_MB = 10;
/** Rendering Overrides take what Scalability's own fields do: a fraction of the width and height, and a budget from 1 MiB. */
export const MIN_EDITOR_RESOLUTION_SCALE = 0.25;
export const MAX_EDITOR_RESOLUTION_SCALE = 1;
export const MIN_EDITOR_TEXTURE_BYTE_BUDGET = MEBIBYTE;
/** Large Pins: graph pin glyph, hit-area and wire scale, in tenths. */
export const MIN_GRAPH_PIN_SCALE = 1;
export const MAX_GRAPH_PIN_SCALE = 2;
export const GRAPH_PIN_SCALE_STEP = 0.1;
/** Touch Target Size: multiplies the 44px touch target, in quarter steps. */
export const MIN_TOUCH_TARGET_SCALE = 1;
export const MAX_TOUCH_TARGET_SCALE = 2;
export const TOUCH_TARGET_SCALE_STEP = 0.25;
/** Text Size: the root font size as a percentage, in steps of 10. */
export const MIN_TEXT_SIZE_PERCENT = 50;
export const MAX_TEXT_SIZE_PERCENT = 150;
export const TEXT_SIZE_PERCENT_STEP = 10;
/** Hold Time: how long a stationary press takes to open a menu; drags arm at half of it. */
export const MIN_HOLD_TIME_MS = 300;
export const MAX_HOLD_TIME_MS = 1500;
export const HOLD_TIME_MS_STEP = 100;
export const DEFAULT_HOLD_TIME_MS = 500;
/** Double-Tap Time: the longest gap between the taps of a double-tap. */
export const MIN_DOUBLE_TAP_TIME_MS = 200;
export const MAX_DOUBLE_TAP_TIME_MS = 1000;
export const DOUBLE_TAP_TIME_MS_STEP = 50;
export const DEFAULT_DOUBLE_TAP_TIME_MS = 350;
/** Snapped Nodes: the grid a released graph node lands on, in graph units (pixels at 100% zoom). */
export const MIN_GRAPH_SNAP_GRID_SIZE = 1;
export const MAX_GRAPH_SNAP_GRID_SIZE = 200;
export const DEFAULT_GRAPH_SNAP_GRID_SIZE = 32;
/** Auto-Save Interval bounds and default, in whole minutes. */
export const AUTO_SAVE_INTERVAL_MINUTES = { min: 1, max: 60, default: 2 } as const;
/** Number Snap Strength: 0 Off, 1 Light, 2 Normal, 3 Strong. */
export const MAX_NUMBER_SNAP_STRENGTH = 3;
export const DEFAULT_NUMBER_SNAP_STRENGTH = 2;

/** A number a device may set or leave out, held to its range. */
function optionalNumber(min: number, max: number) {
  return z.preprocess((value) => (typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : value),
    z.number().min(min).max(max).optional());
}

/** A stepped number setting: rounds to its step and clamps to its range. */
function steppedNumber(min: number, max: number, step: number, fallback: number) {
  return z.preprocess((value) => {
    if (typeof value !== "number" || !Number.isFinite(value)) return value;
    const stepped = Math.round((value - min) / step) * step + min;
    return Math.min(max, Math.max(min, Number(stepped.toFixed(6))));
  }, z.number().min(min).max(max).default(fallback));
}
/** Linked Inspector Scale fields remembered on this device; linking another forgets the oldest. */
const MAX_LINKED_SCALE_KEYS = 1000;
/** Entries a Recently Used list keeps; adding another forgets the oldest. */
export const MAX_RECENTLY_USED_ENTRIES = 6;

/** A Recently Used list: ids newest first, bounded; anything malformed reads as empty. */
const recentlyUsedIds = () =>
  z
    .array(z.string())
    .catch([])
    .default([])
    .transform((ids) => ids.slice(0, MAX_RECENTLY_USED_ENTRIES));

/**
 * Focus keep-list defaults: one key per dock document kind (plus the Scene
 * Landscape / Foliage modes and Animation Graph Object), each keeping that
 * editor's primary panel.
 */
const DEFAULT_FOCUS_KEEP_PANELS = {
  scene: ["viewport"],
  sceneLandscape: ["viewport"],
  sceneFoliage: ["viewport"],
  sceneScript: ["graph"],
  sceneTimeline: ["viewport", "scene-timeline"],
  "scene-layer": ["viewport"],
  sceneLayerScript: ["graph"],
  sceneLayerTimeline: ["viewport", "scene-timeline"],
  graph: ["graph"],
  prefab: ["prefab-viewport"],
  enum: ["enum-members"],
  structure: ["structure-members"],
  "data-definition": ["data-definition-fields"],
  "data-tree": ["data-tree-entries"],
  "float-curve": ["curve-asset-editor"],
  timeline: ["timeline-asset-clips"],
  "timeline-clip-2d": ["timeline-clip-viewport", "timeline-clip-proxies", "timeline-clip-timeline"],
  "timeline-clip-3d": ["timeline-clip-viewport", "timeline-clip-proxies", "timeline-clip-timeline"],
  "vector-curve": ["curve-asset-editor"],
  "color-curve": ["curve-asset-editor"],
  "global-parameter-collection": ["global-parameter-collection"],
  "script-interface": ["script-interface-preview"],
  "global-event": ["global-event-graph"],
  sprite: ["sprite-preview"],
  "sprite-animation": ["sprite-animation-preview"],
  tileset: ["tileset-preview"],
  tilemap: ["tilemap-paint"],
  material: ["material-graph"],
  "material-function": ["material-function-graph"],
  "material-instance": ["material-instance-preview"],
  "plugin-settings": ["plugin-settings-details"],
  "anim-graph": ["anim-graph-graph", "anim-object-graph"],
  "behaviour-tree": ["behaviour-tree-graph"],
  audio: ["audio-preview"],
  "save-game": ["save-game-fields"],
  "audio-mixer": ["audio-mixer"],
  "input-action": ["input-bindings"],
  "input-axis": ["input-bindings"],
  "audio-channel": ["audio-channel-routing"],
  "sound-attenuation": ["sound-attenuation-falloff"],
  "camera-shake": ["camera-shake-details"],
  "particle-emitter": ["particle-emitter-preview"],
  "particle-graph": ["particle-graph-canvas"],
  "particle-system": ["particle-system-preview"],
  water: ["water-preview"],
  "render-target": ["render-target-preview"],
  "render-target-texture": ["render-target-texture-preview"],
  model: ["model-preview"],
  skeleton: ["skeleton-preview"],
  animation: ["animation-preview"],
  "skybox-creator": ["skybox-creator-preview"],
  trace: ["trace-timeline"],
  texture: ["texture-preview"],
  "extension-asset": ["extension-asset-details"],
  "extension-graph": ["extension-graph-canvas"],
} as const;

type FocusKeepPanelKey = keyof typeof DEFAULT_FOCUS_KEEP_PANELS;

function mutableFocusKeepPanels(): Record<FocusKeepPanelKey, string[]> {
  return Object.fromEntries(
    Object.entries(DEFAULT_FOCUS_KEEP_PANELS).map(([key, value]) => [
      key,
      [...value],
    ]),
  ) as Record<FocusKeepPanelKey, string[]>;
}

/** Every default key is a schema key, so a new kind cannot be dropped on load. */
const focusKeepPanelsShape = Object.fromEntries(
  Object.entries(DEFAULT_FOCUS_KEEP_PANELS).map(([key, value]) => [
    key,
    z.array(z.string()).default([...value]),
  ]),
) as Record<FocusKeepPanelKey, z.ZodDefault<z.ZodArray<z.ZodString>>>;

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

/** A user-made editor theme; colors map token names (no `--`) to `#rrggbb`. */
const customEditorThemeSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1),
  colors: z
    .record(z.string(), z.unknown())
    .transform((colors) =>
      Object.fromEntries(
        Object.entries(colors).filter(
          (entry): entry is [string, string] =>
            typeof entry[1] === "string" && HEX_COLOR.test(entry[1]),
        ).map(([key, value]) => [key, value.toLowerCase()]),
      ),
    ),
});

export type CustomEditorTheme = z.infer<typeof customEditorThemeSchema>;

/** New Project's Hosting choices: this device only, or a new repository on a Git host. */
export const NEW_PROJECT_HOSTINGS = ["local", "remote"] as const;
export type NewProjectHosting = (typeof NEW_PROJECT_HOSTINGS)[number];

/** Where Stack New 2D Actors applies: no host, 2D Scenes, Scene Layers, or both. */
export const STACK_NEW_ACTORS_2D_MODES = ["disabled", "scenes", "sceneLayers", "both"] as const;
export type StackNewActors2D = (typeof STACK_NEW_ACTORS_2D_MODES)[number];
/** Whether a graph's Cut Links tool mode stays until another tool is chosen, or returns to the previous one after one cut. */
export const GRAPH_CUT_TOOL_MODES = ["toggle", "oneShot"] as const;
export type GraphCutToolMode = (typeof GRAPH_CUT_TOOL_MODES)[number];

export const engineSettingsSchema = z.object({
  automaticUpdatesEnabled: z.boolean().default(true),
  seenReleaseVersions: z.array(z.string()).catch([]).default([]),
  /**
   * Workspace Trust: projects whose Extensions and Editor Utilities may run on this computer,
   * each keyed by its folder and project GUID (`projectTrustKeyFor`).
   * Kept in Engine Settings, never in the project, so a project cannot trust itself.
   */
  trustedProjects: z.array(z.string()).catch([]).default([]),
  recents: z
    .array(
      z.object({
        id: z.string(),
        name: z.string(),
        tier: z.enum(["documents", "external", "opfs"]),
        lastOpenedAt: z.string(),
        createdAt: z.string().optional(),
        bookmark: z.string().nullable().optional(),
        // A recent's picture lives in derived storage (`recent-covers/`), never in settings.
        appearance: z.unknown().transform((value) => {
          const appearance = normalizeProjectAppearance(value);
          return appearance ? storedProjectAppearance(appearance) : undefined;
        }).optional(),
        /** Cached `settings.sourceControl.enabled` so Homepage need not open the folder. */
        sourceControl: z.boolean().optional().catch(undefined),
      }),
    )
    .default([]),
  appearance: z
    .object({
      theme: z.enum(["system", "light", "dark"]).default("system"),
    })
    .default({ theme: "system" }),
  /**
   * Compact desktop density instead of the touch layout. Unset follows the
   * platform: on except on iOS and Android (`resolveCompactMode`).
   */
  compactMode: z.boolean().optional().catch(undefined),
  /** Active editor theme: a built-in theme id or a `customEditorThemes` id. */
  editorTheme: z.string().min(1).catch("default").default("default"),
  /** Invalid entries are dropped one by one so one bad theme keeps the rest. */
  customEditorThemes: z
    .array(z.unknown())
    .catch([])
    .default([])
    .transform((themes) =>
      themes.flatMap((theme) => {
        const parsed = customEditorThemeSchema.safeParse(theme);
        return parsed.success ? [parsed.data] : [];
      }),
    ),
  /**
   * Save All runs on its own (dirty documents and never-saved new assets),
   * `autoSaveIntervalMinutes` after the first unsaved change, in every project
   * opened on this device.
   */
  autoSave: z.boolean().catch(true).default(true),
  /** Whole minutes within `AUTO_SAVE_INTERVAL_MINUTES`; anything not a positive number is the default. */
  autoSaveIntervalMinutes: z.preprocess((value) => {
    const { min, max, default: fallback } = AUTO_SAVE_INTERVAL_MINUTES;
    if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return fallback;
    return Math.min(max, Math.max(min, Math.round(value)));
  }, z.number().int().min(AUTO_SAVE_INTERVAL_MINUTES.min).max(AUTO_SAVE_INTERVAL_MINUTES.max)),
  undoHistoryLength: z.preprocess((value) => {
    if (typeof value !== "number" || !Number.isFinite(value)) return value;
    return Math.min(MAX_UNDO_HISTORY_LENGTH, Math.max(1, Math.round(value)));
  }, z.number().int().min(1).max(MAX_UNDO_HISTORY_LENGTH).default(50)),
  undoByteBudget: z.preprocess((value) => {
    if (typeof value !== "number" || !Number.isFinite(value)) return value;
    return Math.min(MAX_UNDO_BYTE_BUDGET, Math.max(MIN_UNDO_BYTE_BUDGET, Math.round(value)));
  }, z.number().int().min(MIN_UNDO_BYTE_BUDGET).max(MAX_UNDO_BYTE_BUDGET).default(DEFAULT_UNDO_BYTE_BUDGET)),
  traceByteBudget: z.preprocess((value) => {
    if (typeof value !== "number" || !Number.isFinite(value)) return value;
    // Leave headroom for whole-file JSON and native storage's base64 strings.
    return Math.min(256 * 1024 * 1024, Math.max(1024 * 1024, Math.round(value)));
  }, z.number().int().min(1024 * 1024).max(256 * 1024 * 1024).default(DEFAULT_TRACE_BYTE_BUDGET)),
  /** Recorded traces kept per project on this device; recording another deletes the oldest beyond it. */
  tracesKept: z.preprocess((value) => {
    if (typeof value !== "number" || !Number.isFinite(value)) return value;
    return Math.min(MAX_TRACES_KEPT, Math.max(1, Math.round(value)));
  }, z.number().int().min(1).max(MAX_TRACES_KEPT).default(DEFAULT_TRACES_KEPT)),
  viewportFrameCap: z.preprocess((value) => {
    if (typeof value !== "number" || !Number.isFinite(value)) return value;
    return Math.min(MAX_VIEWPORT_FRAME_CAP, Math.max(MIN_VIEWPORT_FRAME_CAP, value));
  }, z.number().min(MIN_VIEWPORT_FRAME_CAP).max(MAX_VIEWPORT_FRAME_CAP).default(60)),
  /** Editor viewports draw at half `viewportFrameCap` after a second without activity (`RenderScheduler.setIdleHalfRate`). */
  viewportIdleHalfRate: z.boolean().default(true),
  /**
   * Whether an editor viewport prepares its first selection whatever graphics memory that holds. Off, only one that
   * holds at most `selectionWarmUpLimitMb` does (`setSelectionWarmUpLimit`).
   */
  selectionWarmUpUncapped: z.boolean().default(true),
  selectionWarmUpLimitMb: z.preprocess((value) => {
    if (typeof value !== "number" || !Number.isFinite(value)) return DEFAULT_SELECTION_WARM_UP_LIMIT_MB;
    return Math.max(0, value);
  }, z.number().min(0)),
  /**
   * Play and Simulation release the editor's Scene viewports (their authoring Scenes and GPU memory) while the game
   * runs and rebuild them when it stops, instead of keeping them built and paused (`keepEditorViewsForPlay`).
   */
  dropEditorWorldDuringPlay: z.boolean().default(false),
  cameraPreviewFrameRate: z.preprocess((value) => {
    if (typeof value !== "number" || !Number.isFinite(value)) return value;
    return Math.min(MAX_CAMERA_PREVIEW_FRAME_RATE, Math.max(MIN_CAMERA_PREVIEW_FRAME_RATE, value));
  }, z.number().min(MIN_CAMERA_PREVIEW_FRAME_RATE).max(MAX_CAMERA_PREVIEW_FRAME_RATE).default(DEFAULT_CAMERA_PREVIEW_FRAME_RATE)),
  viewportDropDistance: z.number().finite().positive().default(DEFAULT_EDITOR_DROP_DISTANCE),
  /** New actors placed into the 3D viewport land on the surface a trace from the camera hits. */
  viewportPlaceOnSurfaces: z.boolean().default(true),
  /** How far that trace reaches, in world units; a miss places the actor at its end. */
  viewportPlacementDistance: z.number().finite().positive().default(DEFAULT_EDITOR_PLACEMENT_DISTANCE),
  /** The viewport View menu's Show FPS: editor viewports show their rendered frames per second under the toolbar. */
  viewportShowFps: z.boolean().default(false),
  /**
   * Which 2D hosts stack new actors: an actor placed, dragged in, pasted or
   * duplicated there goes one Z-Order above the highest actor that draws.
   * Elsewhere placed actors take Z-Order 0 and copies keep theirs.
   */
  viewportStackNewActors2D: z.enum(STACK_NEW_ACTORS_2D_MODES).catch("disabled").default("disabled"),
  /**
   * Rendering Overrides: what the editor's views and Play use on this device instead of its `scalability` (Post-Processing
   * is on there). Each is left out while it follows Scalability. Packages and Preview Builds never take them.
   */
  editorResolutionScale: optionalNumber(MIN_EDITOR_RESOLUTION_SCALE, MAX_EDITOR_RESOLUTION_SCALE),
  editorPostProcessing: z.boolean().optional(),
  editorTextureByteBudget: optionalNumber(MIN_EDITOR_TEXTURE_BYTE_BUDGET, Number.MAX_SAFE_INTEGER),
  /** Shows developer diagnostics: the Feature Test starter, its device check, and Copy Error on load failures. */
  debugMode: z.boolean().default(false),
  /** Debug Mode only: check every WebGL call so load reports name the failing one. Slow. */
  traceGraphicsErrors: z.boolean().default(false),
  modelImportDefaultScale: z.preprocess((value) => {
    if (typeof value !== "number" || !Number.isFinite(value)) return value;
    return Math.max(0.0001, value);
  }, z.number().positive().default(100)),
  /** Largest cube face for `.hdr` panoramas imported from now on; each Texture can change its own. */
  hdrImportFaceSize: z.union([z.literal(128), z.literal(256), z.literal(512)]).catch(256).default(256),
  /** Fonts imported from now on get an MSDF atlas generated with the default options (never a pixel font). */
  fontImportGenerateMsdf: z.boolean().catch(true).default(true),
  viewportFlySpeed: z.preprocess((value) => {
    if (typeof value !== "number" || !Number.isFinite(value)) return value;
    return Math.max(0.0001, value);
  }, z.number().positive().default(800)),
  /** The on-screen editor camera stick in every editor viewport (Viewport Settings > Joystick, Engine Settings > Viewport). */
  viewportJoystickEnabled: z.boolean().default(true),
  /** With the Joystick on, editor viewports in 2D (and every Scene Layer viewport) hide it. */
  viewportDisableJoystickIn2D: z.boolean().default(true),
  viewportGridSize: z.preprocess((value) => {
    if (typeof value !== "number" || !Number.isFinite(value)) return value;
    return Math.max(0.0001, value);
  }, z.number().positive().default(DEFAULT_GRID_TILE_SIZE)),
  viewportSnapRotateDeg: z.number().finite().positive().default(15),
  viewportSnapTranslate: z.number().finite().positive().default(DEFAULT_GRID_TILE_SIZE),
  viewportSnapScale: z.number().finite().positive().default(0.25),
  /** Inspector Scale fields whose axes are linked, by owner key, newest last; the rest start unlinked. */
  linkedScaleKeys: z
    .array(z.string())
    .catch([])
    .default([])
    .transform((keys) => keys.slice(-MAX_LINKED_SCALE_KEYS)),
  /** Place Actors items last placed in a Scene, by place item id, newest first. */
  sceneRecentPlaceActors: recentlyUsedIds(),
  /** Place Actors items last placed in a Scene Layer, by place item id, newest first. */
  sceneLayerRecentPlaceActors: recentlyUsedIds(),
  /** Add Component items last added in a Scene Layer host, by catalog item id, newest first. */
  sceneLayerRecentComponents: recentlyUsedIds(),
  /**
   * New Project's last Hosting choice on this device (`local`, or `remote`: a
   * new repository on a Git host) and the host account Remote used, by its
   * origin, so the next New Project starts from them.
   */
  newProjectHosting: z
    .object({
      hosting: z.enum(NEW_PROJECT_HOSTINGS).catch("local").default("local"),
      origin: z.string().catch("").default(""),
    })
    .catch({ hosting: "local", origin: "" })
    .default({ hosting: "local", origin: "" }),
  /**
   * The Debug menu Git benchmark run on this device that has not ended: the
   * stage it entered last (written, and awaited, before each stage) and when
   * it started. A run clears it when it ends, failed or not, so one found
   * while no run is going is a run the app did not survive.
   */
  gitBenchmarkRun: z
    .object({ stage: z.string(), startedAt: z.string() })
    .nullable()
    .catch(null)
    .default(null),
  /** Project and Engine Settings sub-categories collapsed on this device, as `scope:category:section`; the rest start open. */
  collapsedSettingsSections: z.array(z.string()).catch([]).default([]),
  /**
   * This device's Scalability: every quality group and Shadows. Editor viewports, asset previews and Play use it with
   * the open project's rendering settings, and a package or Preview Build starts with it, except the groups
   * the project sets (`exportScalability`). Medium in every group until changed.
   */
  scalability: z.unknown().optional().transform(normalizeScalabilitySettings),
  /** Scene viewports skip what solid shapes hide, as Play does with Scalability's Occlusion Culling on. */
  viewportOcclusionCulling: z.boolean().default(true),
  editorTextureLodEnabled: z.boolean().default(false),
  editorTextureLodQuality: z.preprocess((value) => {
    if (typeof value !== "number" || !Number.isFinite(value)) return value;
    return Math.min(1, Math.max(0.25, value));
  }, z.number().min(0.25).max(1).default(0.5)),
  audioBudgetEnabled: z.boolean().default(true),
  audioByteCeiling: z.preprocess((value) => {
    if (typeof value !== "number" || !Number.isFinite(value)) return value;
    return Math.min(
      2 * 1024 * 1024 * 1024,
      Math.max(32 * 1024 * 1024, value),
    );
  }, z.number().min(32 * 1024 * 1024).max(2 * 1024 * 1024 * 1024).default(256 * 1024 * 1024)),
  audioMaxVoices: z.preprocess((value) => {
    if (typeof value !== "number" || !Number.isFinite(value)) return value;
    return Math.min(128, Math.max(8, Math.round(value)));
  }, z.number().int().min(8).max(128).default(32)),
  thumbnailsEnabled: z.boolean().default(true),
  graphAssistantEnabled: z.boolean().default(true),
  graphShakeEnabled: z.boolean().default(true),
  /** Rank Add Node picks from a dragged pin by past choices; off keeps the saved history. */
  graphAddNodeHistoryEnabled: z.boolean().default(true),
  readOnlyPinDefaults: z.boolean().default(false),
  graphCutToolMode: z.enum(GRAPH_CUT_TOOL_MODES).catch("toggle").default("toggle"),
  /** Accessibility: tap one graph pin, then one on the other side, to connect them. */
  graphTapToConnect: z.boolean().default(false),
  /** Accessibility (Large Pins): multiplies graph pin glyphs, their hit areas and wires. */
  graphPinScale: steppedNumber(MIN_GRAPH_PIN_SCALE, MAX_GRAPH_PIN_SCALE, GRAPH_PIN_SCALE_STEP, MIN_GRAPH_PIN_SCALE),
  /** Accessibility: a type letter (B for Bool) inside every graph data pin. */
  graphPinTypeLetters: z.boolean().default(false),
  /** Accessibility: Zoom In and Zoom Out buttons in viewports and asset previews. */
  viewportZoomButtons: z.boolean().default(false),
  /** Particle previews' **Loop Preview** toolbar toggle: a finished Once run replays after a short pause. */
  particlePreviewLoop: z.boolean().default(true),
  /** Accessibility (Snapped Nodes): a released graph node drag lands on the `graphSnapGridSize` grid. */
  graphSnapNodes: z.boolean().default(false),
  graphSnapGridSize: steppedNumber(MIN_GRAPH_SNAP_GRID_SIZE, MAX_GRAPH_SNAP_GRID_SIZE, 1, DEFAULT_GRAPH_SNAP_GRID_SIZE),
  /** Accessibility: multiplies the touch target (44px) of controls, rows and pins. */
  touchTargetScale: steppedNumber(MIN_TOUCH_TARGET_SCALE, MAX_TOUCH_TARGET_SCALE, TOUCH_TARGET_SCALE_STEP, MIN_TOUCH_TARGET_SCALE),
  /** Accessibility: the editor's root font size, as a percentage. */
  textSizePercent: steppedNumber(MIN_TEXT_SIZE_PERCENT, MAX_TEXT_SIZE_PERCENT, TEXT_SIZE_PERCENT_STEP, 100),
  /** Accessibility: `system` follows the device's reduced-motion setting. */
  reduceMotion: z.enum(["system", "on", "off"]).catch("system").default("system"),
  /** Accessibility: hold before a press opens a menu; hold-to-drag arms at half of it. */
  holdTimeMs: steppedNumber(MIN_HOLD_TIME_MS, MAX_HOLD_TIME_MS, HOLD_TIME_MS_STEP, DEFAULT_HOLD_TIME_MS),
  /** Accessibility: the longest gap between the two taps of a double-tap. */
  doubleTapTimeMs: steppedNumber(MIN_DOUBLE_TAP_TIME_MS, MAX_DOUBLE_TAP_TIME_MS, DOUBLE_TAP_TIME_MS_STEP, DEFAULT_DOUBLE_TAP_TIME_MS),
  /** Accessibility: off turns the on-screen keyboard's auto-correction, auto-capitalisation and spelling suggestions off in the editor's text fields. */
  textAutoCorrect: z.boolean().default(true),
  /** Accessibility: how long number field scrubs hold on round values. */
  numberSnapStrength: steppedNumber(0, MAX_NUMBER_SNAP_STRENGTH, 1, DEFAULT_NUMBER_SNAP_STRENGTH),
  graphAssistantDistance: z.number().min(8).max(200).default(48),
  graphDefaultZoom: z.preprocess((value) => {
    if (typeof value !== "number" || !Number.isFinite(value)) return value;
    return Math.min(1.5, Math.max(0.1, value));
  }, z.number().min(0.1).max(1.5).default(0.5)),
  /**
   * Editor command id → chords that replace its defaults. An empty list
   * unassigns the command; commands without an entry keep their defaults.
   */
  keybinds: z
    .record(z.string(), z.array(z.string()))
    .catch({})
    .default({}),
  debuggerDefaults: z
    .object({
      previewBuild: z.boolean().default(false),
      /** Play starts Simulate; Preview Build is ignored while this is set. */
      simulate: z.boolean().default(false),
      playFromScene: z.boolean().default(true),
      /** The debug tools' panel stands over the whole screen; off, over `toolsHeight` of it. */
      toolsFullScreen: z.boolean().default(true),
      toolsHeight: z.number().min(0.2).max(0.88).catch(0.5).default(0.5),
      /** Stats opens to its card; off, it is the plain frame rate. */
      statsExpanded: z.boolean().default(false),
      pauseOnPlay: z.boolean().default(false),
      /** Play shows its toolbar over the game; off, Escape or a double tap of a finger stops it. */
      playToolbar: z.boolean().default(true),
      keepSimulationChanges: z.boolean().default(false),
      /** Simulation pauses the first time each node reports an error. */
      pauseSimulationOnErrors: z.boolean().default(true),
      profileDurationSeconds: z.preprocess((value) => {
        if (typeof value !== "number" || !Number.isFinite(value)) return value;
        return Math.min(60, Math.max(1, Math.round(value)));
      }, z.number().int().min(1).max(60).default(10)),
      profileByteBudget: z.preprocess((value) => {
        if (typeof value !== "number" || !Number.isFinite(value)) return value;
        return Math.min(64 * 1024 * 1024, Math.max(4 * 1024 * 1024, Math.round(value)));
      }, z.number().int().min(4 * 1024 * 1024).max(64 * 1024 * 1024).default(16 * 1024 * 1024)),
      profileGpuTiming: z.boolean().default(false),
    })
    .default({
      previewBuild: false,
      simulate: false,
      playFromScene: true,
      toolsFullScreen: true,
      toolsHeight: 0.5,
      statsExpanded: false,
      pauseOnPlay: false,
      playToolbar: true,
      keepSimulationChanges: false,
      pauseSimulationOnErrors: true,
      profileDurationSeconds: 10,
      profileByteBudget: 16 * 1024 * 1024,
      profileGpuTiming: false,
    }),
  focusKeepPanels: z
    .object(focusKeepPanelsShape)
    .default(mutableFocusKeepPanels),
  /**
   * How the desktop app on a Mac signs packaged macOS games: a Developer ID
   * identity from this Mac's keychain (null signs ad-hoc, for local testing)
   * and the name of a notarytool keychain profile (empty skips notarization).
   * Per computer, as the keychain is; never credentials themselves.
   */
  macSigning: z
    .object({
      identity: z.string().min(1).max(256).nullable().catch(null).default(null),
      notaryProfile: z.string().max(128).regex(/^[A-Za-z0-9._-]*$/).catch("").default(""),
    })
    .catch({ identity: null, notaryProfile: "" })
    .default({ identity: null, notaryProfile: "" }),
  /**
   * How the desktop app on a Mac signs packaged iOS games: the Apple
   * Developer team Xcode's automatic signing uses, with the Apple account
   * signed into Xcode. Per computer; empty until set.
   */
  iosSigning: z
    .object({
      teamId: z.string().regex(/^(?:[A-Z0-9]{10})?$/).catch("").default(""),
    })
    .catch({ teamId: "" })
    .default({ teamId: "" }),
});

export type EngineSettings = z.infer<typeof engineSettingsSchema>;

export const ENGINE_SETTINGS_CHANGED_EVENT = "haptic:engine-settings";
/** Dispatched with an `AppSettingsSaveFailure` when a settings change does not reach storage. */
export const ENGINE_SETTINGS_SAVE_FAILED_EVENT = "haptic:engine-settings-save-failed";

export interface AppSettingsSaveFailure {
  reason: string;
  /** The change still applies until the app closes. */
  kept: boolean;
}

/** Tells the user, through `ENGINE_SETTINGS_SAVE_FAILED_EVENT`, that a settings change was not stored. */
export function reportAppSettingsSaveFailure(error: unknown, kept: boolean): void {
  console.warn("A settings change could not be saved:", error);
  if (typeof globalThis.dispatchEvent !== "function" || typeof globalThis.CustomEvent !== "function") return;
  const detail: AppSettingsSaveFailure = { reason: error instanceof Error ? error.message : String(error), kept };
  globalThis.dispatchEvent(new CustomEvent(ENGINE_SETTINGS_SAVE_FAILED_EVENT, { detail }));
}
export type AppSettingsMutation = (settings: EngineSettings) => void;

export function defaultEngineSettings(): EngineSettings {
  return engineSettingsSchema.parse({});
}

/** The object settings stored by field, `scalability` (`storedScalabilitySettings`) aside. */
const FIELD_STORED_SETTINGS = ["debuggerDefaults", "focusKeepPanels"] as const;
type FieldStoredSetting = (typeof FIELD_STORED_SETTINGS)[number];

/**
 * What a device stores: only the settings someone set there, by top-level key. Every other setting follows the defaults
 * of the build that runs, so a new default reaches a device that never touched the setting. `scalability`,
 * `debuggerDefaults` and `focusKeepPanels` hold only their changed fields, whose neighbours follow the defaults too.
 */
export type StoredEngineSettings = Partial<Omit<EngineSettings, FieldStoredSetting | "scalability">>
  & { [K in FieldStoredSetting]?: Partial<EngineSettings[K]> }
  & { scalability?: StoredScalabilitySettings };

function fieldsOf(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" ? value as Record<string, unknown> : {};
}

/** The validated settings of a stored object, without the keys and fields it does not hold. Throws when it is unreadable. */
export function parseStoredEngineSettings(value: unknown): StoredEngineSettings {
  const settings = engineSettingsSchema.parse(value);
  const stored = fieldsOf(value);
  const held: Record<string, unknown> = Object.fromEntries(Object.entries(settings).filter(([key]) => stored[key] !== undefined));
  for (const key of FIELD_STORED_SETTINGS) {
    const fields = fieldsOf(stored[key]);
    held[key] = Object.fromEntries(Object.entries(settings[key]).filter(([field]) => fields[field] !== undefined));
  }
  const { quality, shadows } = fieldsOf(stored.scalability);
  const groups: Record<string, unknown> = { ...fieldsOf(quality), shadows };
  held.scalability = storedScalabilitySettings(settings.scalability, QUALITY_GROUPS.filter((group) => groups[group] !== undefined));
  for (const key of [...FIELD_STORED_SETTINGS, "scalability"]) if (Object.keys(fieldsOf(held[key])).length === 0) delete held[key];
  return held as StoredEngineSettings;
}

/** A field's value as text; a Scalability group reads the same whatever the order of its fields. */
function valueText(value: unknown): string | undefined {
  const isGroup = value !== null && typeof value === "object" && !Array.isArray(value);
  return JSON.stringify(isGroup ? Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)) : value);
}

/** `stored` with the fields that differ between `before` and `after`; one the edit assigned `undefined` is `undefined`. */
function withChangedFields(stored: unknown, before: unknown, after: unknown): Record<string, unknown> {
  const [was, next] = [fieldsOf(before), fieldsOf(after)];
  const changed = Object.keys({ ...was, ...next }).filter((field) => valueText(next[field]) !== valueText(was[field]));
  return { ...fieldsOf(stored), ...Object.fromEntries(changed.map((field) => [field, next[field]])) };
}

/** What an edited setting stores: its new value or, of one stored by field, the fields it already held and the changed ones. */
function storedEdit(key: string, stored: unknown, before: unknown, after: unknown): unknown {
  if (after === undefined) return undefined;
  if ((FIELD_STORED_SETTINGS as readonly string[]).includes(key)) return withChangedFields(stored, before, after);
  if (key !== "scalability") return after;
  const [held, was, next] = [fieldsOf(stored), fieldsOf(before), fieldsOf(after)];
  return {
    ...withChangedFields({ shadows: held.shadows }, { shadows: was.shadows }, { shadows: next.shadows }),
    quality: withChangedFields(held.quality, was.quality, next.quality),
  };
}

export interface AppSettingsStore {
  /** Every setting: the stored ones over this build's defaults. */
  load(): Promise<EngineSettings>;
  /** Replaces what is stored. Every key of `settings` counts as set. */
  save(settings: StoredEngineSettings): Promise<void>;
  /**
   * Stores the settings `mutate` assigns or edits in place, also at a value equal to the default; of a setting stored
   * by field, the fields whose value it changes. Assigning `undefined` removes a setting or a field, which then follows
   * the default again (Reset).
   */
  update(mutate: AppSettingsMutation): Promise<EngineSettings>;
}

let settingsUpdateQueue: Promise<void> = Promise.resolve();

/** Serialize latest-read, mutation, validation, and persistence across stores. */
export function runSerializedAppSettingsUpdate(
  loadStored: () => Promise<StoredEngineSettings>,
  save: (settings: StoredEngineSettings) => Promise<void>,
  mutate: AppSettingsMutation,
): Promise<EngineSettings> {
  const operation = settingsUpdateQueue.then(async () => {
    const stored = await loadStored();
    const next = engineSettingsSchema.parse(stored);
    const before = new Map(Object.entries(next).map(([key, value]) => [key, JSON.stringify(value)]));
    const valueBefore = (key: string): unknown => JSON.parse(before.get(key) ?? "null");
    const edited = new Set<string>();
    mutate(new Proxy(next, {
      set(target, key, value) {
        edited.add(String(key));
        return Reflect.set(target, key, value);
      },
    }));
    for (const [key, value] of Object.entries(next))
      if (JSON.stringify(value) !== before.get(key)) edited.add(key);
    const kept = parseStoredEngineSettings({
      ...stored,
      ...Object.fromEntries([...edited].map((key) =>
        [key, storedEdit(key, fieldsOf(stored)[key], valueBefore(key), next[key as keyof EngineSettings])])),
    });
    await save(kept);
    // Removed settings stay as keys, so a listener that merges the change drops the old value of an optional one.
    const validated: EngineSettings = {
      ...Object.fromEntries([...edited].map((key) => [key, undefined])),
      ...engineSettingsSchema.parse(kept),
    };
    if (
      typeof globalThis.dispatchEvent === "function" &&
      typeof globalThis.CustomEvent === "function"
    ) {
      globalThis.dispatchEvent(
        new CustomEvent(ENGINE_SETTINGS_CHANGED_EVENT, {
          detail: {
            ...validated,
            theme: validated.appearance.theme,
          },
        }),
      );
    }
    return validated;
  });
  settingsUpdateQueue = operation.then(
    () => undefined,
    () => undefined,
  );
  return operation;
}
