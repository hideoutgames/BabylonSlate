import { normalizeAppIdentity, type AppIdentity } from "./app-identity";
import { normalizeColorPalettes, type ColorPalette } from "./color-palettes";
import { normalizePlayFrameCap, type PlayFrameCap } from "./play-frame-cap";
import { MAX_RENDER_SIZE } from "./play-preview-aspect";
import { sceneLayerDesignResolution } from "./scene-layer-canvas";
import { DEFAULT_PIXELS_PER_UNIT, resolvePixelsPerUnit, UNITS_PER_METRE } from "./world-units";
import { normalizeCollisionPresets, type CollisionPreset } from "./collision-presets";
import { lookAtRotation } from "./euler";
import type { RootScale } from "./prefab-root-scale";
import { stripRepositoryUrlCredentials } from "./repository-url";
import { normalizeCelShadingSettings, type CelShadingSettings, type RenderMode } from "./cel-shading";
import { normalizePixelArtSettings, type PixelArtSettings } from "./pixel-art";
import { normalizeEnvironmentLightingSettings, type EnvironmentLightingSettings } from "./environment-lighting";
import { DEFAULT_RENDER_EFFECTS, normalizeRenderEffectsSettings, type RenderEffectsSettings } from "./render-effects";
import { normalizeWaterProjectSettings, type WaterProjectSettings } from "./water-settings";
import { DEFAULT_ANTI_ALIASING_METHOD, isAntiAliasingMethod, type AntiAliasingMethod } from "./render-quality";
import { normalizeExportScalability, type ExportScalability } from "./scalability-settings";
import { normalizeShadowProjectSettings, type ShadowProjectSettings } from "./shadows";
import type { ExtensionJsonValue } from "./extension-library";
import type { ProjectAppearance } from "./project-appearance";
import { normalizeTagContainer, type TagContainer } from "./tags";
import { normalizeTagRegistry, type TagRegistry } from "./tags";
import { normalizeAlwaysPackageFolders } from "./asset-folders";
import { normalizeFocusNavigationSettings, type FocusNavigationSettings } from "./scene-layer-focus";
import { normalizeSceneLayerPostProcessStack, type SceneLayerActorDesign, type SceneLayerPostProcessEntry } from "./scene-layer";
import {
  createActor,
  createDefaultSceneSettings,
  identitySerializedTransform,
  type SerializedActor,
  type SerializedComponent,
  type SceneSettings,
  type SerializedScene,
  type ViewportMode,
} from "./scene";
import {
  createDefaultSkyboxActor,
  createDefaultSunActor,
  DEFAULT_SCENE_SUN_POSITION,
} from "./skybox";

export const PROJECT_FILE = "project.json";
export const LAYOUT_FILE = "layout.json";
/** Marks an app-owned project folder whose scaffold or clone has not finished; a retry may clear it. */
export const PROJECT_CREATION_MARKER = ".haptic-creating";
export const MAIN_CLASS_FILE = "assets/main.class.hasset";
export const MAIN_SCENE_FILE = "assets/main.scene.hasset";
/** The starter Scene's Name, which its scene events report: its asset's display name, as New Asset gives every other Scene. */
const MAIN_SCENE_NAME = "main";

export interface ProjectMetadata {
  name: string;
  version: string;
  createdAt: string;
  updatedAt: string;
  appearance?: ProjectAppearance;
}

export interface TextureProjectSettings {
  /** Max imported texture dimension (default 2048 for A16 baseline). */
  maxTextureDimension: number;
  /** When true, missing KTX2 chunks are re-queued once transcoder is available. */
  autoRequeueUncompressed: boolean;
}

export interface TwoDProjectSettings {
  /** Texture pixels per world unit; the 2D authoring scale. */
  pixelsPerUnit: number;
  /**
   * Draw the 2D editor view at device pixels with whole device pixels per
   * texel, and snap the game camera to the pixel grid.
   */
  pixelPerfect: boolean;
  /**
   * With `pixelPerfect`, every texture a Material samples draws with nearest
   * filtering, in 3D too (sprites, tiles and 2D images always do). Inert
   * without `pixelPerfect`.
   */
  nearestTextures: boolean;
  /**
   * Ordered sorting layers, back to front. The index in this list is the
   * coarse half of the 2D sort key.
   */
  sortingLayers: string[];
}

export interface PlayPreviewProjectSettings {
  /** When true, Play overlay fills the window (current behavior). */
  followSystem: boolean;
  /** Used when followSystem is false. Width of the letterboxed game view. */
  aspectWidth: number;
  /** Used when followSystem is false. Height of the letterboxed game view. */
  aspectHeight: number;
}

export interface FontProjectSettings {
  /** Font asset guid used when a stack omits a family. */
  defaultFontGuid: string | null;
  /** Generic CSS family appended to every compiled stack. */
  globalFallback: string;
}

const DEFAULT_FONT_PROJECT_SETTINGS: FontProjectSettings = {
  defaultFontGuid: null,
  globalFallback: "sans-serif",
};

export interface AudioProjectSettings {
  /** Selected AudioMixer asset, or None. */
  audioMixerGuid: string | null;
  /** Master for wall muffling. Channel-less sounds stay unmuffled. */
  occlusionEnabled: boolean;
  /** Multiplies interpolated environment-reverb wet. */
  reverbWetScale: number;
  /** Multiplies interpolated environment-reverb decay. */
  reverbDecayScale: number;
  /** Multiplies interpolated environment-reverb damping. */
  reverbDampingScale: number;
}

/**
 * The project's authored rendering settings. Scalability (quality groups and Shadows) is not here: it belongs to the
 * device (`ScalabilitySettings`), and what renders is the two together (`RenderSettings`). A project may fix what its
 * packages start with (`ProjectSettings.exportScalability`).
 */
export interface RenderProjectSettings {
  mode?: RenderMode;
  cel?: CelShadingSettings;
  /**
   * Pixel Art: the world drawn as few, large, hard pixels, in either Render Mode (`pixel-art.ts`). Off when missing.
   */
  pixelArt?: PixelArtSettings;
  environmentLighting?: EnvironmentLightingSettings;
  /**
   * Color pipeline stage and display-space effects. Missing normalizes to the
   * Display Space block.
   */
  effects?: RenderEffectsSettings;
  /**
   * Water Blend Distance and other project water settings. Quality-independent: rendering and worker water queries
   * read the same value. Missing on older projects (normalizes to the default distance).
   */
  water?: WaterProjectSettings;
  /**
   * When false or missing, Play fills the overlay / Follow System path.
   * New projects default this on.
   */
  customResolution: boolean;
  width: number;
  height: number;
  /**
   * When true with `customResolution`, Play/export lock the framebuffer to
   * width×height and letterbox (`fitContainedRect`). When false, the host
   * fills at the window size; cameras stay centered at the live aspect
   * (never CSS stretch).
   */
  blackBars: boolean;
  /**
   * How a locked design size reaches the screen: `smooth` fits it to the window with filtering; `pixelated` shows it at
   * the largest whole multiple that fits, nearest-neighbour (`fitWholeMultipleRect`). Only with `customResolution` and
   * `blackBars` (`pixelatedUpscaling`).
   */
  upscaling: RenderUpscaling;
  /**
   * Native Resolution Scene Layers: under Upscaling Pixelated, Play's backbuffer is the window's device pixels (the
   * locked size times the whole multiple it shows at) and only the world draws at the locked size, enlarged
   * nearest-neighbour, so Scene Layers draw sharp (`nativeResolutionSceneLayers` in `play-preview-aspect.ts`). Layer
   * units stay design pixels. Off when missing; no effect with Smooth.
   */
  nativeResolutionSceneLayers?: boolean;
  /**
   * Large World Rendering: Babylon's floating origin (`useLargeWorldRendering`), which draws every placement relative
   * to the camera's eye in 64 bits so geometry kilometres from the origin does not jitter. It is an Engine construction
   * option, so the project's Engine (editor, Play, Preview Build, exported player) is built with it. Off when missing.
   */
  largeWorldRendering?: boolean;
  /**
   * Anti-Aliasing Method: which technique smooths the world view's edges. A device's Scalability decides how much it
   * may cost (its Anti-Aliasing Quality), and the two resolve to what draws in `resolveAntiAliasingMode`.
   */
  antiAliasing?: AntiAliasingProjectSettings;
  /**
   * The project's shadow defaults: filter, contact hardening, bias and distance fade (`SHADOW_PROJECT_FIELDS`). A
   * device's Scalability holds every other shadow field; a Scene's Shadows overrides layer on both.
   */
  shadows?: ShadowProjectSettings;
  /** Occlusion Culling: Play and the packaged game leave out meshes wholly hidden behind occluders. On when missing. */
  occlusionCulling?: boolean;
}

export interface AntiAliasingProjectSettings {
  method: AntiAliasingMethod;
}

export type RenderUpscaling = "smooth" | "pixelated";

export const DEFAULT_RENDER_WIDTH = 1920;
export const DEFAULT_RENDER_HEIGHT = 1080;

/** Missing field on existing projects — keep fill / Follow System. */
export const DEFAULT_RENDER_PROJECT_SETTINGS: RenderProjectSettings = {
  mode: "pbr",
  environmentLighting: normalizeEnvironmentLightingSettings(undefined),
  cel: normalizeCelShadingSettings(undefined),
  pixelArt: normalizePixelArtSettings(undefined),
  effects: normalizeRenderEffectsSettings(undefined),
  water: normalizeWaterProjectSettings(undefined),
  customResolution: false,
  width: DEFAULT_RENDER_WIDTH,
  height: DEFAULT_RENDER_HEIGHT,
  blackBars: false,
  upscaling: "smooth",
  nativeResolutionSceneLayers: false,
  largeWorldRendering: false,
  antiAliasing: { method: DEFAULT_ANTI_ALIASING_METHOD },
  shadows: normalizeShadowProjectSettings(undefined),
  occlusionCulling: true,
};

/** New projects start with 1920×1080 custom resolution and Black Bars off (fill). */
const NEW_PROJECT_RENDER_SETTINGS: RenderProjectSettings = {
  ...DEFAULT_RENDER_PROJECT_SETTINGS,
  customResolution: true,
};

/**
 * A new 3D project's look: Scene Linear with Neutral tone mapping, so lighting keeps its range and colours their
 * saturation; Ambient Occlusion, which grounds objects where they touch; and a light Bloom around what is brighter
 * than white. 2D and Pixel Art Optimized projects stay on Display Space with no effects, which leaves sprite colours
 * exactly as drawn.
 */
export const NEW_3D_PROJECT_EFFECTS = {
  ...DEFAULT_RENDER_EFFECTS,
  colorPipeline: { mode: "sceneLinear" },
  toneMapping: "neutral",
  contrast: 1.2,
  bloom: { enabled: true, threshold: 1, weight: 0.12, kernel: 96, scale: 0.25 },
  ambientOcclusion: { ...DEFAULT_RENDER_EFFECTS.ambientOcclusion, enabled: true, strength: 1.2 },
} as const satisfies RenderEffectsSettings;

/**
 * A new 3D project's Environment Lighting: a little less sky light than the sky itself shows, so the shaded side of a
 * thing stands out from its lit side and sunlit ground reads neutral instead of blue.
 */
export const NEW_3D_PROJECT_ENVIRONMENT_LIGHTING = normalizeEnvironmentLightingSettings({ intensity: 0.8 });

export interface ProjectSettings {
  /** Player saves live outside project assets; Play uses an isolated namespace. */
  saveGame: SaveGameProjectSettings;
  /** Project-wide Tag paths and stable numeric identifiers. */
  tags: TagRegistry;
  touchMinTargetPx: number;
  /**
   * Play / Preview / exported game frame cap, which also paces game logic: `PLAY_FRAME_CAP_AUTOMATIC` (the default)
   * leaves it to the engine (`resolvePlayFrameCap`: the display's refresh rate); `PLAY_FRAME_CAP_DISPLAY` (0) runs at the display's
   * refresh rate; a cap in fps paces at the largest even division of the measured refresh rate at or below it
   * (`RenderScheduler`). Editor viewports use Engine Settings.
   */
  playFrameCap: PlayFrameCap;
  /** Recompile open graphs whenever the project is saved. */
  compileOnSave: boolean;
  /**
   * Ends a game whose scripts exceed `loopCount` iterations in one tick. Every build follows it; a release export is
   * compiled to count only loops that may have lost their wait (`mayLoseItsWait`).
   */
  infiniteLoopDetection: boolean;
  /** Iterations in one tick that count as infinite when detection is on. */
  loopCount: number;
  /**
   * Real seconds between collection passes while Create Object objects exist or an
   * actor was destroyed (Play, Preview Build and exported games); a pass slices its
   * marking over frames. Range `GARBAGE_COLLECTION_INTERVAL_SECONDS`.
   */
  garbageCollectionIntervalSeconds: number;
  /** Play overlay letterbox; used when `render.customResolution` is off. */
  playPreview: PlayPreviewProjectSettings;
  /**
   * Packaged / export boot scene asset guid. Editor Play never reads this —
   * Play uses the open scene tab.
   */
  startupSceneGuid: string | null;
  /** GameInstance subclass constructed for Play, Preview, and export. */
  gameInstanceClass: string | null;
  textures: TextureProjectSettings;
  twoD: TwoDProjectSettings;
  physics: PhysicsProjectSettings;
  focusNavigation: FocusNavigationSettings;
  /**
   * Scene Layer post-processing: the passes Play starts with on the one stack every Scene Layer shares. All layers
   * draw into one transparent target, the passes run over it, and the result is blended over the world.
   */
  sceneLayerPostProcessStack: SceneLayerPostProcessEntry[];
  fonts: FontProjectSettings;
  audio: AudioProjectSettings;
  render: RenderProjectSettings;
  /** Class ids (EditorUtilityObject lineage) that run in the editor ScriptHost. */
  editorUtilityObjects: string[];
  /** Per-plugin enable overrides keyed by plugin guid (engineplan §10.4). */
  pluginOverrides: Record<string, PluginEnableOverride>;
  /** Extension enablement keyed by extension guid; gameplay (not Editor Only) extensions also follow it in Play and export. */
  extensionOverrides: Record<string, { enabled: boolean }>;
  /**
   * Values of extensions' Project Settings fields, keyed by extension guid then
   * field id. Reading resolves them against each field's type and default.
   */
  extensionSettings: Record<string, Record<string, ExtensionJsonValue>>;
  /** Named export presets; each may override plugin enablement (layer 3). */
  exportPresets: ExportPreset[];
  /**
   * The quality groups this project's packages start with instead of the packaging device's
   * (`packagedScalability`); null while it sets none.
   */
  exportScalability: ExportScalability | null;
  /**
   * Storage folders (`assets/Weapons`) whose assets always ship, with their
   * subfolders, even when nothing references them. Editor-only assets and
   * disabled plugin content stay excluded.
   */
  alwaysPackageFolders: string[];
  /** Native app identity (Project Settings > Export > App Identity). */
  appIdentity: AppIdentity;
  /**
   * Git LFS locking opt-in. Token is never stored here — it lives in the
   * platform secret store (engineplan §12).
   */
  sourceControl: SourceControlProjectSettings;
  /** Project color palettes: the swatches color pickers offer and Palette Color values name. */
  colorPalettes: ColorPalette[];
}

export interface SaveGameProjectSettings {
  definitionGuid: string | null;
  defaultSlot: string;
  defaultProfile: string;
  wipeOnPlay: boolean;
}

function normalizeSaveGameSettings(value?: Partial<SaveGameProjectSettings>): SaveGameProjectSettings {
  return {
    definitionGuid: typeof value?.definitionGuid === "string" && value.definitionGuid.trim() ? value.definitionGuid.trim() : null,
    defaultSlot: typeof value?.defaultSlot === "string" && value.defaultSlot.trim() ? value.defaultSlot.trim() : "default",
    defaultProfile: typeof value?.defaultProfile === "string" && value.defaultProfile.trim() ? value.defaultProfile.trim() : "default",
    wipeOnPlay: value?.wipeOnPlay === true,
  };
}

/**
 * Who syncs the project's files: nobody (`off`), Haptic (`integrated`) or
 * another Git app, with Haptic taking Git LFS locks only (`manual`).
 */
export type SourceControlMode = "off" | "integrated" | "manual";

export const SOURCE_CONTROL_MODES: readonly SourceControlMode[] = ["off", "integrated", "manual"];

/**
 * What the first edit of a file does to its lock: ask whether to lock it,
 * lock it at once, or leave it unlocked.
 */
export type LockOnEdit = "ask" | "always" | "never";

export const LOCK_ON_EDIT_CHOICES: readonly LockOnEdit[] = ["ask", "always", "never"];

export interface SourceControlProjectSettings {
  mode: SourceControlMode;
  repositoryUrl: string;
  branch: string;
  lockOnEdit: LockOnEdit;
  /** Integrated only: release the pushed paths' locks after a push. */
  releaseLocksAfterPush: boolean;
}

export interface PluginEnableOverride {
  enabled: boolean;
}

export const DEFAULT_EXPORT_FILE_COUNT_WARN = 800;
export const DEFAULT_EXPORT_FILE_COUNT_FAIL = 1000;

export interface ExportPreset {
  id: string;
  name: string;
  pluginOverrides: Record<string, PluginEnableOverride>;
  /** Release zip default off; Preview Build always on. */
  bundleDebugger: boolean;
  fileCountWarn: number;
  fileCountFail: number;
}

export function defaultExportPreset(
  id = "web",
  name = "Web",
): ExportPreset {
  return {
    id,
    name,
    pluginOverrides: {},
    bundleDebugger: false,
    fileCountWarn: DEFAULT_EXPORT_FILE_COUNT_WARN,
    fileCountFail: DEFAULT_EXPORT_FILE_COUNT_FAIL,
  };
}

export interface ProjectDocument {
  metadata: ProjectMetadata;
  settings: ProjectSettings;
  scenes: string[];
  graphs: string[];
}

export type GraphClassMemberKind =
  | "function"
  | "variable"
  | "event"
  | "interface"
  | "dispatcher";

/**
 * One input of a Delegate type's signature: a type picker id with its
 * parameter, container and (for a Delegate input) its own signature.
 */
export interface DelegateSignatureType {
  typeId: string;
  typeClassId?: string;
  container?: "single" | "array" | "map";
  keyTypeId?: string;
  keyTypeClassId?: string;
  signature?: DelegateSignatureType[];
}

/** Lightweight Class panel rows stored on the graph until class documents exist. */
export interface GraphClassMemberPin {
  /**
   * The row's id, which its pins on Call, event, dispatcher and function Input / Output nodes take, so wires and typed
   * values (`default:<id>`) survive a rename. Exec rows are `exec` / `then`. A row without one (an engine-owned
   * signature, which the engine never renames) uses its name.
   */
  id?: string;
  container?: "single" | "array" | "map";
  name: string;
  typeId: string;
  direction: "in" | "out";
  /** Object/class pin constraint, or Structure/Enum asset guid. Missing means unconstrained Object at pin conversion. */
  typeClassId?: string;
  /** Number and vector inputs: display unit (`VALUE_UNITS`) on the pin's literal. Missing is none. */
  unit?: string;
  /**
   * Function inputs only: the Call passes the wired variable itself, so the function's writes (Set By-Ref
   * Var, Seeded Random nodes) reach the caller's variable. Missing is pass-by-value.
   */
  byReference?: boolean;
  /**
   * Delegate pins only: the input types of the delegate's signature, copied
   * from the Event Dispatcher `typeClassId` names (`<classId>::<name>`).
   */
  signature?: DelegateSignatureType[];
}

/**
 * The Script Interface function a Class function implements, by the function's id. The implementation's name and pins
 * are the interface function's, written in when the Class is hydrated (`member-reference-stamp.ts`).
 */
export interface GraphClassMemberImplementsInterface {
  assetGuid: string;
  methodId: string;
}

/**
 * The parent function an override replaces: its original declaration (never an intermediate override), by member id.
 * The override's name, pins and Pure flag are that declaration's, written in when the Class is hydrated.
 */
export interface GraphClassMemberOverrides {
  classId: string;
  memberId: string;
}

/** A function another function calls: by the Class called and member id, with its name as it was, or the parent's version of an override, or an interface's method. */
export type GraphClassMemberCall = { name: string; classId?: string; memberId?: string; parent?: true; interfaceGuid?: string; methodId?: string };

export interface GraphClassMember {
  id: string;
  kind: GraphClassMemberKind;
  name: string;
  /** Variable pin type (bool, float, …). */
  typeId?: string;
  /**
   * Object/class constraint, Structure/Enum asset guid, Content Browser kind
   * when typeId is asset, or the Event Dispatcher a Delegate's signature comes
   * from (`<classId>::<name>`).
   */
  typeClassId?: string;
  /** Variable container. Missing or `"single"` is a scalar. Array/Map wrap `typeId`. */
  container?: "single" | "array" | "map";
  /** Map key picker id. Ignored unless `container` is `"map"`. */
  keyTypeId?: string;
  /** Map key Class/Structure/Enum/Asset parameter. */
  keyTypeClassId?: string;
  defaultValue?: unknown;
  /** Function, custom-event and Event Dispatcher signature pins (a dispatcher has inputs only). */
  pins?: GraphClassMemberPin[];
  /** Delegate variables only: the delegate's input types (see `GraphClassMemberPin.signature`). */
  signature?: DelegateSignatureType[];
  /** ScriptInterface asset guid. */
  assetGuid?: string;
  /** When set, this variable is local to that function member. */
  functionId?: string;
  /** User functions may be overridden by child classes. Default off. */
  overridable?: boolean;
  /** A Code class's method its doc comment seals (`@sealed`, never overridable): an override of it is reported as sealed. */
  sealed?: true;
  /**
   * Pure function: its Calls have no exec pins and run where their outputs are
   * read. Its own graph keeps exec pins to run statements, or has none and
   * returns what its Output node reads. Default off.
   */
  pure?: boolean;
  /** Function that implements a ScriptInterface method. */
  implementsInterface?: GraphClassMemberImplementsInterface;
  /** Function that overrides a parent-class function. */
  overrides?: GraphClassMemberOverrides;
  /**
   * A function its Calls wait for, as for a function with a latent node, whose Return Value is the settled value: a
   * Code class's `async` method, or an extension class's latent function. A graph function's waiting otherwise comes
   * from its own nodes, which its saved header records here (`headerMetaForSave`).
   */
  async?: true;
  /**
   * In a saved Class's header: the functions and interface methods this function calls, when it has no wait of its own.
   * It waits exactly when one of them does, which can have changed since the save, so `async` is then only what was true
   * at the save.
   */
  calls?: GraphClassMemberCall[];
  /**
   * In a saved Function Library's header: the title of the first node this function runs, itself or through the library
   * functions it calls, that needs a running game, which a Call in an editor tool's graph warns of.
   */
  needsGame?: string;
  /** Prefab component id when this is a virtual object-ref for that component. */
  componentId?: string;
  /** Runtime variable store key when it differs from the display `name` (engine APIs). */
  propertyKey?: string;
  /** Native runtime function id when it differs from the display `name` (engine APIs). */
  runtime?: string;
  /** Class tree folder for variables and functions; `|` nests subcategories. Missing is uncategorized. */
  category?: string;
  /**
   * Asset and Class variables only (including Map keys): `"soft"` loads the
   * reference on demand. Missing is Hard (load with owner).
   */
  loading?: "soft";
  /** Number and vector variables: display unit (`VALUE_UNITS`). Missing is none. */
  unit?: string;
  /**
   * Class variables only: Spawn Actor and Spawn Actor Deferred with this Class
   * picked show an input for the variable, set on the new actor before its
   * Begin Play. Missing is off; never stored as false.
   */
  exposeOnSpawn?: true;
  /**
   * Expose on Spawn variables only: the node that creates the object must set
   * the input, so an empty, unwired one is an error. Missing is off; never
   * stored as false.
   */
  required?: true;
  /**
   * Event Dispatchers only: game code fires it (an extension class's event),
   * so graphs Bind to it but never Call it. Missing is off; never stored as false.
   */
  external?: true;
}

export interface SerializedGraph {
  nodes: Array<{
    id: string;
    type: string;
    position: { x: number; y: number };
    data: Record<string, unknown>;
  }>;
  edges: Array<{
    id: string;
    source: string;
    target: string;
    sourceHandle?: string;
    targetHandle?: string;
    type?: string;
  }>;
  members?: GraphClassMember[];
  /** Actor prefab components authored on Class documents. */
  components?: SerializedComponent[];
  /** Per-function graphs keyed by function member id. Event graph stays in nodes/edges. */
  functionGraphs?: Record<
    string,
    {
      nodes: SerializedGraph["nodes"];
      edges: SerializedGraph["edges"];
    }
  >;
  /** Prefab Root Actor Defaults copied onto spawned / scene-realized actors. */
  actorDefaults?: ActorDefaults;
  /**
   * This Class's own defaults for variables it inherits, keyed by the variable's member id (`ClassVariableValues` in
   * `scene.ts`): a placed or spawned object's own value wins over it, and it wins over the declaration's default and
   * any ancestor's. Omitted when it holds none.
   */
  classDefaults?: Record<string, unknown>;
  /** Game Instance class defaults, read when the session creates its Game Instance. */
  gameInstanceDefaults?: GameInstanceDefaults;
  /** Editor-only SceneLayerActor Prefab frame; never read by Play. */
  overlayDesign?: SceneLayerActorDesign;
}

/** Event Tick Actor Default; omitted means `"inherit"`. */
export type ActorEventTickMode = "inherit" | "enabled" | "disabled";

/** Prefab Root Actor Defaults authored on a Class. Omitted flags inherit from the parent Class. */
export type ActorDefaults = {
  /** Authored built-in actor properties applied before per-instance overrides. */
  properties?: Record<string, unknown>;
  generateHitEvents?: boolean;
  generateOverlapEvents?: boolean;
  eventTick?: ActorEventTickMode;
  /**
   * Tick Interval: seconds of game time between the actor's Event Ticks; 0 runs Event Tick on every
   * frame. Input events ignore it. Read through `normalizeActorTickInterval`.
   */
  tickInterval?: number;
  /** Keep ticking while a script has paused the game (Set Game Paused). */
  tickOnPause?: boolean;
  /** Begin Play on Load: run Event Begin Play on an actor that Load Game makes, before its saved values are put back, or that comes back with a streamed Scene (Persistent State). */
  beginPlayOnLoad?: boolean;
  /**
   * Root Scale: X/Y/Z multipliers baked into the Class's top-level components in every template (placed and
   * spawned copies), never the actor's own Scale. Omitted when it equals what the Class inherits (the nearest
   * parent Class's, else 1, 1, 1); read through `normalizeRootScale` / `resolveRootScale`.
   */
  rootScale?: RootScale;
};

/** The longest Tick Interval, in seconds; a longer authored value clamps to it. */
export const MAX_ACTOR_TICK_INTERVAL_SECONDS = 3600;

/**
 * An authored Tick Interval clamped to 0..`MAX_ACTOR_TICK_INTERVAL_SECONDS`, or undefined when it
 * is not a finite number, so the Class chain treats it as unset.
 */
export function normalizeActorTickInterval(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  return Math.min(MAX_ACTOR_TICK_INTERVAL_SECONDS, Math.max(0, value));
}

/**
 * The actor property holding an actor's Tags (a TagContainer): a Class sets it in Actor Defaults
 * (`ActorDefaults.properties`), a placed actor overrides it in its own `properties`, and scripts read and
 * write it at runtime (Get Actor Tags, Add Actor Tag, Get All Actors With Tag).
 */
export const ACTOR_TAGS_PROPERTY = "actorTags";

/** The Tags a Class chain (nearest first) gives its actors: the nearest Class that sets them wins. */
export function resolveActorTags(chain: Iterable<ActorDefaults | undefined>): TagContainer {
  for (const defaults of chain) {
    const tags = defaults?.properties?.[ACTOR_TAGS_PROPERTY];
    if (tags !== undefined) return normalizeTagContainer(tags);
  }
  return { Tags: [] };
}

export type ResolvedActorDefaults = {
  generateHitEvents: boolean;
  generateOverlapEvents: boolean;
  eventTick: boolean;
  /** Seconds between Event Ticks; 0 ticks every step. */
  tickInterval: number;
  tickOnPause: boolean;
  beginPlayOnLoad: boolean;
};

/** Game Instance class defaults. Omitted flags inherit from the parent Class. */
export type GameInstanceDefaults = {
  /** Keep ticking while a script has paused the game. */
  tickOnPause?: boolean;
};

export type ResolvedGameInstanceDefaults = { tickOnPause: boolean };

/** Resolve Game Instance defaults along a Class chain ordered nearest first; Tick on Pause is off unless set. */
export function resolveGameInstanceDefaults(
  chain: Iterable<GameInstanceDefaults | undefined>,
): ResolvedGameInstanceDefaults {
  for (const defaults of chain) {
    if (typeof defaults?.tickOnPause === "boolean") return { tickOnPause: defaults.tickOnPause };
  }
  return { tickOnPause: false };
}

/**
 * Resolve Actor Defaults along a Class chain ordered nearest first. The
 * nearest explicit value wins; engine base classes leave every flag enabled
 * except Tick on Pause, which is off, and tick every frame (Tick Interval 0).
 */
export function resolveActorDefaults(
  chain: Iterable<ActorDefaults | undefined>,
): ResolvedActorDefaults {
  let generateHitEvents: boolean | undefined;
  let generateOverlapEvents: boolean | undefined;
  let eventTick: boolean | undefined;
  let tickInterval: number | undefined;
  let tickOnPause: boolean | undefined;
  let beginPlayOnLoad: boolean | undefined;
  for (const defaults of chain) {
    if (!defaults) continue;
    if (generateHitEvents === undefined && typeof defaults.generateHitEvents === "boolean") {
      generateHitEvents = defaults.generateHitEvents;
    }
    if (generateOverlapEvents === undefined && typeof defaults.generateOverlapEvents === "boolean") {
      generateOverlapEvents = defaults.generateOverlapEvents;
    }
    if (eventTick === undefined && (defaults.eventTick === "enabled" || defaults.eventTick === "disabled")) {
      eventTick = defaults.eventTick === "enabled";
    }
    tickInterval ??= normalizeActorTickInterval(defaults.tickInterval);
    if (tickOnPause === undefined && typeof defaults.tickOnPause === "boolean") {
      tickOnPause = defaults.tickOnPause;
    }
    if (beginPlayOnLoad === undefined && typeof defaults.beginPlayOnLoad === "boolean") {
      beginPlayOnLoad = defaults.beginPlayOnLoad;
    }
  }
  return {
    generateHitEvents: generateHitEvents ?? true,
    generateOverlapEvents: generateOverlapEvents ?? true,
    eventTick: eventTick ?? true,
    tickInterval: tickInterval ?? 0,
    tickOnPause: tickOnPause ?? false,
    beginPlayOnLoad: beginPlayOnLoad ?? true,
  };
}


const DEFAULT_SOURCE_CONTROL_BRANCH = "main";

export const DEFAULT_SOURCE_CONTROL_PROJECT_SETTINGS: SourceControlProjectSettings =
  {
    mode: "off",
    repositoryUrl: "",
    branch: DEFAULT_SOURCE_CONTROL_BRANCH,
    lockOnEdit: "ask",
    releaseLocksAfterPush: true,
  };

export const DEFAULT_INFINITE_LOOP_DETECTION = true;
export const DEFAULT_LOOP_COUNT = 1_000_000;

export function normalizeLoopCount(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 1 ? Math.round(value) : DEFAULT_LOOP_COUNT;
}
/** Garbage Collection Interval bounds, in real seconds. */
export const GARBAGE_COLLECTION_INTERVAL_SECONDS = { min: 0.1, max: 60 } as const;
export const DEFAULT_GARBAGE_COLLECTION_INTERVAL_SECONDS = 1;
const DEFAULT_PLAY_PREVIEW_ASPECT_WIDTH = 16;
const DEFAULT_PLAY_PREVIEW_ASPECT_HEIGHT = 9;

export const DEFAULT_PLAY_PREVIEW_PROJECT_SETTINGS: PlayPreviewProjectSettings =
  {
    followSystem: true,
    aspectWidth: DEFAULT_PLAY_PREVIEW_ASPECT_WIDTH,
    aspectHeight: DEFAULT_PLAY_PREVIEW_ASPECT_HEIGHT,
  };

const DEFAULT_TEXTURE_PROJECT_SETTINGS: TextureProjectSettings = {
  maxTextureDimension: 2048,
  autoRequeueUncompressed: true,
};

export const DEFAULT_SORTING_LAYERS = [
  "Background",
  "Default",
  "Foreground",
  "UI",
] as const;

export const DEFAULT_COLLISION_LAYERS = ["Default"] as const;
export const MAX_COLLISION_LAYERS = 32;

export interface PhysicsProjectSettings {
  /**
   * Named collision layers (bit 0 = first name). Storage stays 32-bit for
   * Havok membership/collide masks. Cap 32.
   */
  collisionLayers: string[];
  /**
   * Named collision filters colliders reference by id; at least one
   * ([collision-presets.ts](./collision-presets.ts)).
   */
  collisionPresets: CollisionPreset[];
  /** Fixed physics steps per real second (Hz), `PHYSICS_RATE_HZ`; the fixed step is its reciprocal. */
  physicsRate: number;
  /**
   * Physics steps one frame may run, `MAX_PHYSICS_STEPS_PER_FRAME`; a longer frame drops the rest of its time. The
   * longest Delta Seconds is `maxPhysicsStepsPerFrame / physicsRate` (`maxFrameDeltaSeconds`).
   */
  maxPhysicsStepsPerFrame: number;
}

/** Physics Rate bounds and default, in steps per second. */
export const PHYSICS_RATE_HZ = { min: 30, max: 240, default: 60 } as const;
/** Max Physics Steps per Frame bounds and default. */
export const MAX_PHYSICS_STEPS_PER_FRAME = { min: 1, max: 8, default: 4 } as const;

/** A whole Physics Rate within bounds; anything but a finite number is the default. Shared by loading, export and boot. */
export function normalizePhysicsRate(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return PHYSICS_RATE_HZ.default;
  return Math.min(PHYSICS_RATE_HZ.max, Math.max(PHYSICS_RATE_HZ.min, Math.round(value)));
}

/** A whole Max Physics Steps per Frame within bounds; anything but a finite number is the default. */
export function normalizeMaxPhysicsStepsPerFrame(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return MAX_PHYSICS_STEPS_PER_FRAME.default;
  return Math.min(MAX_PHYSICS_STEPS_PER_FRAME.max, Math.max(MAX_PHYSICS_STEPS_PER_FRAME.min, Math.round(value)));
}

/** The longest frame delta a game takes: its physics step budget, `maxPhysicsStepsPerFrame` fixed steps. */
export function maxFrameDeltaSeconds(physicsRate: number, maxPhysicsStepsPerFrame: number): number {
  return normalizeMaxPhysicsStepsPerFrame(maxPhysicsStepsPerFrame) / normalizePhysicsRate(physicsRate);
}

export const DEFAULT_TWO_D_PROJECT_SETTINGS: TwoDProjectSettings = {
  pixelsPerUnit: DEFAULT_PIXELS_PER_UNIT,
  pixelPerfect: false,
  nearestTextures: false,
  sortingLayers: [...DEFAULT_SORTING_LAYERS],
};

/** Whether Materials sample nearest: Nearest Texture Filtering holds only with Pixel-Perfect Mode. */
export function nearestTextureFiltering(twoD: Pick<TwoDProjectSettings, "pixelPerfect" | "nearestTextures">): boolean {
  return twoD.pixelPerfect && twoD.nearestTextures;
}

/**
 * Whether orthographic game cameras are pixel-matched (`pixel-matched-camera.ts`): Pixel-Perfect Mode with Nearest
 * Texture Filtering, the pixel-art look.
 */
export function pixelMatchedCameras(twoD: Pick<TwoDProjectSettings, "pixelPerfect" | "nearestTextures">): boolean {
  return nearestTextureFiltering(twoD);
}

/** Trimmed, unique, non-empty sorting layer names in order; the defaults when none remain. */
export function normalizeSortingLayers(value: unknown): string[] {
  if (!Array.isArray(value)) return [...DEFAULT_SORTING_LAYERS];
  const seen = new Set<string>();
  const layers: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string") continue;
    const name = entry.trim();
    // Duplicate names would make a sort key ambiguous.
    if (name === "" || seen.has(name)) continue;
    seen.add(name);
    layers.push(name);
  }
  return layers.length > 0 ? layers : [...DEFAULT_SORTING_LAYERS];
}

function normalizeCollisionLayers(value: unknown): string[] {
  if (!Array.isArray(value)) return [...DEFAULT_COLLISION_LAYERS];
  const seen = new Set<string>();
  const layers: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string") continue;
    const name = entry.trim();
    if (name === "" || seen.has(name)) continue;
    seen.add(name);
    layers.push(name);
    if (layers.length >= MAX_COLLISION_LAYERS) break;
  }
  return layers.length > 0 ? layers : [...DEFAULT_COLLISION_LAYERS];
}

function physicsSettings(physics: Partial<PhysicsProjectSettings> | undefined): PhysicsProjectSettings {
  return {
    collisionLayers: normalizeCollisionLayers(physics?.collisionLayers),
    collisionPresets: normalizeCollisionPresets(physics?.collisionPresets),
    physicsRate: normalizePhysicsRate(physics?.physicsRate),
    maxPhysicsStepsPerFrame: normalizeMaxPhysicsStepsPerFrame(physics?.maxPhysicsStepsPerFrame),
  };
}

function normalizePositiveAspect(value: unknown, fallback: number): number {
  return typeof value === "number" && value > 0 ? value : fallback;
}

function normalizePlayPreview(
  value: Partial<PlayPreviewProjectSettings> | undefined,
): PlayPreviewProjectSettings {
  return {
    followSystem: value?.followSystem !== false,
    aspectWidth: normalizePositiveAspect(
      value?.aspectWidth,
      DEFAULT_PLAY_PREVIEW_ASPECT_WIDTH,
    ),
    aspectHeight: normalizePositiveAspect(
      value?.aspectHeight,
      DEFAULT_PLAY_PREVIEW_ASPECT_HEIGHT,
    ),
  };
}

function normalizePositiveInt(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.max(1, Math.round(value))
    : fallback;
}

/**
 * Seconds clamped to `GARBAGE_COLLECTION_INTERVAL_SECONDS`; anything but a positive finite number is the default.
 * Shared by project loading, export and player boot.
 */
export function normalizeGarbageCollectionIntervalSeconds(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return DEFAULT_GARBAGE_COLLECTION_INTERVAL_SECONDS;
  return Math.min(GARBAGE_COLLECTION_INTERVAL_SECONDS.max, Math.max(GARBAGE_COLLECTION_INTERVAL_SECONDS.min, value));
}

/** Shared authored/export/boot boundary. Drops unknown and editor-local fields. */
export function normalizeRenderProjectSettings(input: unknown): RenderProjectSettings {
  const value = input && typeof input === "object" && !Array.isArray(input)
    ? input as Partial<RenderProjectSettings>
    : undefined;
  return {
    mode: value?.mode === "cel" ? "cel" : "pbr",
    cel: normalizeCelShadingSettings(value?.cel),
    pixelArt: normalizePixelArtSettings(value?.pixelArt),
    environmentLighting: normalizeEnvironmentLightingSettings(value?.environmentLighting),
    effects: normalizeRenderEffectsSettings(value?.effects),
    water: normalizeWaterProjectSettings(value?.water),
    customResolution: value?.customResolution === true,
    width: Math.min(normalizePositiveInt(value?.width, DEFAULT_RENDER_WIDTH), MAX_RENDER_SIZE),
    height: Math.min(normalizePositiveInt(value?.height, DEFAULT_RENDER_HEIGHT), MAX_RENDER_SIZE),
    blackBars: value?.blackBars === true,
    upscaling: value?.upscaling === "pixelated" ? "pixelated" : "smooth",
    nativeResolutionSceneLayers: value?.nativeResolutionSceneLayers === true,
    largeWorldRendering: value?.largeWorldRendering === true,
    antiAliasing: {
      method: isAntiAliasingMethod(value?.antiAliasing?.method) ? value.antiAliasing.method : DEFAULT_ANTI_ALIASING_METHOD,
    },
    shadows: normalizeShadowProjectSettings(value?.shadows),
    occlusionCulling: value?.occlusionCulling !== false,
  };
}

function normalizeStartupSceneGuid(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

function normalizeGameInstanceClass(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

function normalizePluginOverrides(value: unknown): Record<string, PluginEnableOverride> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: Record<string, PluginEnableOverride> = {};
  for (const [rawKey, raw] of Object.entries(value as Record<string, unknown>)) {
    const guid = rawKey.trim();
    if (!guid) continue;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const enabled = (raw as { enabled?: unknown }).enabled;
    if (typeof enabled !== "boolean") continue;
    out[guid] = { enabled };
  }
  return out;
}

/**
 * Whether `value` is plain JSON: strings, finite numbers, booleans, null, and
 * arrays and plain objects of them (no cycles, `undefined`, functions or class instances).
 */
export function isExtensionJsonValue(value: unknown): value is ExtensionJsonValue {
  const visiting = new Set<object>();
  const check = (entry: unknown): boolean => {
    if (entry === null || typeof entry === "string" || typeof entry === "boolean") return true;
    if (typeof entry === "number") return Number.isFinite(entry);
    if (typeof entry !== "object" || visiting.has(entry)) return false;
    if (!Array.isArray(entry) && Object.getPrototypeOf(entry) !== Object.prototype && Object.getPrototypeOf(entry) !== null) return false;
    visiting.add(entry);
    const valid = Array.isArray(entry) ? entry.every(check) : Object.values(entry).every(check);
    visiting.delete(entry);
    return valid;
  };
  return check(value);
}

function normalizeExtensionSettingValues(value: unknown): Record<string, Record<string, ExtensionJsonValue>> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: Record<string, Record<string, ExtensionJsonValue>> = {};
  for (const [rawGuid, raw] of Object.entries(value as Record<string, unknown>)) {
    const guid = rawGuid.trim();
    if (!guid || !raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const values: Record<string, ExtensionJsonValue> = {};
    for (const [key, entry] of Object.entries(raw as Record<string, unknown>)) {
      if (isExtensionJsonValue(entry)) values[key] = structuredClone(entry);
    }
    if (Object.keys(values).length) out[guid] = values;
  }
  return out;
}

function normalizeCountThreshold(
  value: unknown,
  fallback: number,
): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 1) {
    return fallback;
  }
  return Math.floor(value);
}

function normalizeExportPresets(value: unknown): ExportPreset[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const presets: ExportPreset[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const id = typeof record.id === "string" ? record.id.trim() : "";
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const name =
      typeof record.name === "string" && record.name.trim() !== ""
        ? record.name.trim()
        : id;
    presets.push({
      id,
      name,
      pluginOverrides: normalizePluginOverrides(record.pluginOverrides),
      bundleDebugger: record.bundleDebugger === true,
      fileCountWarn: normalizeCountThreshold(
        record.fileCountWarn,
        DEFAULT_EXPORT_FILE_COUNT_WARN,
      ),
      fileCountFail: normalizeCountThreshold(
        record.fileCountFail,
        DEFAULT_EXPORT_FILE_COUNT_FAIL,
      ),
    });
  }
  return presets;
}

function normalizeEditorUtilityObjects(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string") continue;
    const id = entry.trim();
    if (id === "" || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

export function normalizeProjectSettings(
  settings:
    | (Partial<Omit<ProjectSettings, "audio" | "render" | "physics">> & {
        audio?: Partial<AudioProjectSettings>;
        render?: Partial<RenderProjectSettings>;
        physics?: Partial<PhysicsProjectSettings>;
      })
    | undefined,
): ProjectSettings {
  const twoD = settings?.twoD;
  return {
    saveGame: normalizeSaveGameSettings(settings?.saveGame),
    colorPalettes: normalizeColorPalettes(settings?.colorPalettes),
    tags: normalizeTagRegistry(settings?.tags),
    touchMinTargetPx: settings?.touchMinTargetPx ?? 44,
    playFrameCap: normalizePlayFrameCap(settings?.playFrameCap),
    compileOnSave: settings?.compileOnSave !== false,
    infiniteLoopDetection: settings?.infiniteLoopDetection !== false,
    loopCount: normalizeLoopCount(settings?.loopCount),
    garbageCollectionIntervalSeconds: normalizeGarbageCollectionIntervalSeconds(settings?.garbageCollectionIntervalSeconds),
    playPreview: normalizePlayPreview(settings?.playPreview),
    twoD: {
      pixelsPerUnit: resolvePixelsPerUnit(twoD?.pixelsPerUnit),
      pixelPerfect: twoD?.pixelPerfect === true,
      nearestTextures: twoD?.nearestTextures === true,
      sortingLayers: normalizeSortingLayers(twoD?.sortingLayers),
    },
    physics: physicsSettings(settings?.physics),
    textures: {
      maxTextureDimension:
        settings?.textures?.maxTextureDimension ??
        DEFAULT_TEXTURE_PROJECT_SETTINGS.maxTextureDimension,
      autoRequeueUncompressed:
        settings?.textures?.autoRequeueUncompressed ??
        DEFAULT_TEXTURE_PROJECT_SETTINGS.autoRequeueUncompressed,
    },
    focusNavigation: normalizeFocusNavigationSettings(settings?.focusNavigation),
    sceneLayerPostProcessStack: normalizeSceneLayerPostProcessStack(settings?.sceneLayerPostProcessStack),
    fonts: {
      defaultFontGuid:
        typeof settings?.fonts?.defaultFontGuid === "string" &&
        settings.fonts.defaultFontGuid !== ""
          ? settings.fonts.defaultFontGuid
          : DEFAULT_FONT_PROJECT_SETTINGS.defaultFontGuid,
      globalFallback:
        typeof settings?.fonts?.globalFallback === "string" &&
        settings.fonts.globalFallback.trim() !== ""
          ? settings.fonts.globalFallback.trim()
          : DEFAULT_FONT_PROJECT_SETTINGS.globalFallback,
    },
    audio: normalizeAudioSettings(settings?.audio),
    startupSceneGuid: normalizeStartupSceneGuid(settings?.startupSceneGuid),
    gameInstanceClass: normalizeGameInstanceClass(settings?.gameInstanceClass),
    render: normalizeRenderProjectSettings(settings?.render),
    editorUtilityObjects: normalizeEditorUtilityObjects(
      settings?.editorUtilityObjects,
    ),
    pluginOverrides: normalizePluginOverrides(settings?.pluginOverrides),
    extensionOverrides: normalizePluginOverrides(settings?.extensionOverrides),
    extensionSettings: normalizeExtensionSettingValues(settings?.extensionSettings),
    exportPresets: normalizeExportPresets(settings?.exportPresets),
    exportScalability: normalizeExportScalability(settings?.exportScalability),
    alwaysPackageFolders: normalizeAlwaysPackageFolders(settings?.alwaysPackageFolders),
    appIdentity: normalizeAppIdentity(settings?.appIdentity),
    sourceControl: normalizeSourceControl(settings?.sourceControl),
  };
}

/** A project audio scale clamped to 0..2; `fallback` when it is not a finite number. */
export function clampAudioScale(value: unknown, fallback = 1): number {
  const n =
    typeof value === "number" && Number.isFinite(value) ? value : fallback;
  if (n < 0) return 0;
  if (n > 2) return 2;
  return n;
}

function normalizeAudioSettings(
  value: Partial<AudioProjectSettings> | undefined,
): AudioProjectSettings {
  const guid =
    typeof value?.audioMixerGuid === "string" ? value.audioMixerGuid.trim() : "";
  return {
    audioMixerGuid: guid === "" ? null : guid,
    occlusionEnabled: value?.occlusionEnabled !== false,
    reverbWetScale: clampAudioScale(value?.reverbWetScale, 1),
    reverbDecayScale: clampAudioScale(value?.reverbDecayScale, 1),
    reverbDampingScale: clampAudioScale(value?.reverbDampingScale, 1),
  };
}

function normalizeSourceControl(
  value: Partial<SourceControlProjectSettings> | undefined,
): SourceControlProjectSettings {
  const branch =
    typeof value?.branch === "string" && value.branch.trim() !== ""
      ? value.branch.trim()
      : DEFAULT_SOURCE_CONTROL_BRANCH;
  return {
    mode: SOURCE_CONTROL_MODES.includes(value?.mode as SourceControlMode)
      ? (value!.mode as SourceControlMode)
      : "off",
    // Sign-in details typed into the address go to the device's credential store, never into project.json.
    repositoryUrl:
      typeof value?.repositoryUrl === "string" ? stripRepositoryUrlCredentials(value.repositoryUrl).url : "",
    branch,
    lockOnEdit: LOCK_ON_EDIT_CHOICES.includes(value?.lockOnEdit as LockOnEdit)
      ? (value!.lockOnEdit as LockOnEdit)
      : "ask",
    releaseLocksAfterPush: value?.releaseLocksAfterPush !== false,
  };
}

/** The design sizes Create Project offers a Pixel Art Optimized project. */
export const PIXEL_ART_DESIGN_SIZES = [
  { width: 640, height: 360 },
  { width: 320, height: 180 },
] as const;

/**
 * Create Project's Pixel Art Optimized: Pixel-Perfect Mode with Nearest Texture Filtering, Custom Resolution with
 * Upscaling Pixelated (Black Bars as chosen: off extends the view to fill the window), which draws without
 * Anti-Aliasing whatever the project's Anti-Aliasing Method and the device's Scalability, so edges stay on the pixel
 * grid. The method keeps its default, so switching Upscaling back to Smooth smooths edges again. All stay ordinary
 * settings.
 */
export function pixelArtProjectSettings(settings: ProjectSettings): ProjectSettings {
  const render: RenderProjectSettings = { ...settings.render, customResolution: true, upscaling: "pixelated" };
  return { ...settings, render, twoD: { ...settings.twoD, pixelPerfect: true, nearestTextures: true } };
}

/**
 * Create Project's Pixel Art Rendering: the project draws its world as Pixel Art (`pixel-art.ts`), which is another
 * thing than Pixel Art Optimized. That one keeps a project's textures, sprites and enlarging sharp; this one draws the
 * 3D world itself as few, large, hard pixels. With both (`designPixels`) the picture is as tall as the design size, so
 * a game pixel is a design pixel; alone it keeps the default Picture Height. An ordinary setting from then on.
 */
export function pixelArtRenderingSettings(settings: ProjectSettings, enabled: boolean, designPixels = false): ProjectSettings {
  if (!enabled) return settings;
  const pixelArt = normalizePixelArtSettings({ ...settings.render.pixelArt, enabled: true, ...(designPixels ? { height: settings.render.height } : {}) });
  return { ...settings, render: { ...settings.render, pixelArt } };
}

/** A new scene's game camera framing: its camera's Orthographic Size and its Layer Camera Width × Height. */
export interface SceneCameraFraming {
  orthographicSize: number;
  cameraBounds2D: { width: number; height: number };
}

/**
 * The framing new scenes take in a project with pixel-matched cameras (`pixelMatchedCameras`): the design resolution
 * at one design pixel per texel (half its height in units, and its size in units), so a Pixel Art Optimized project
 * starts pixel for pixel. Null in every other project, whose scenes keep the defaults.
 */
export function projectSceneCameraFraming(settings: Pick<ProjectSettings, "twoD" | "render">): SceneCameraFraming | null {
  if (!pixelMatchedCameras(settings.twoD)) return null;
  const design = sceneLayerDesignResolution(settings.render);
  const ppu = resolvePixelsPerUnit(settings.twoD.pixelsPerUnit);
  return { orthographicSize: design.height / ppu / 2, cameraBounds2D: { width: design.width / ppu, height: design.height / ppu } };
}

export function createEmptyProject(
  name: string,
  options?: {
    kind?: "empty" | "2d";
    render?: Partial<RenderProjectSettings>;
    /** Create Project's Pixel Art Optimized (`pixelArtProjectSettings`). */
    pixelArt?: boolean;
    /** Create Project's Pixel Art Rendering (`pixelArtRenderingSettings`). */
    pixelArtRendering?: boolean;
  },
): ProjectDocument {
  const now = new Date().toISOString();
  const twoD =
    options?.kind === "2d"
      ? {
          ...DEFAULT_TWO_D_PROJECT_SETTINGS,
          pixelPerfect: true,
        }
      : undefined;
  const settings = normalizeProjectSettings({
    ...(twoD ? { twoD } : {}),
    render: {
      ...NEW_PROJECT_RENDER_SETTINGS,
      ...(options?.kind !== "2d" && !options?.pixelArt ? { effects: NEW_3D_PROJECT_EFFECTS, environmentLighting: NEW_3D_PROJECT_ENVIRONMENT_LIGHTING } : {}),
      ...options?.render,
      customResolution: options?.render?.customResolution ?? true,
    },
  });
  return {
    metadata: {
      name,
      version: "1.0.0",
      createdAt: now,
      updatedAt: now,
    },
    settings: pixelArtRenderingSettings(options?.pixelArt ? pixelArtProjectSettings(settings) : settings,
      options?.pixelArtRendering === true, options?.pixelArt === true),
    scenes: [MAIN_SCENE_FILE],
    graphs: [MAIN_CLASS_FILE],
  };
}

const DEFAULT_SCENE_CAMERA_ACTOR_ID = "actor-camera";
const DEFAULT_SCENE_CAMERA_COMPONENT_ID = "component-camera";
/**
 * The editor camera's default orbit about the origin (radians, world units): the pose a new viewport opens with and
 * Reset Editor Camera returns to (`@haptic/render` `createEditorCamera`), and where a new Scene's Camera actor stands.
 */
export const DEFAULT_EDITOR_CAMERA_ORBIT = { alpha: -Math.PI / 2, beta: Math.PI / 2.5, radius: 12 * UNITS_PER_METRE } as const;
const DEFAULT_SCENE_CAMERA_RADIUS = DEFAULT_EDITOR_CAMERA_ORBIT.radius;

export const DEFAULT_CAMERA_FIELD_OF_VIEW = 60;
/** What a Camera's other numbers are held to by the Inspector and by a write while the game runs; an orthographic view can also be larger than the Inspector's slider goes. */
export const CAMERA_LENS_RANGES = {
  orthographicSize: { min: 0.1 * UNITS_PER_METRE },
  nearClip: { min: 0.001 * UNITS_PER_METRE },
  farClip: { min: 0.01 * UNITS_PER_METRE },
} as const;
/** The angles, in degrees, a perspective camera can draw with: at 0 or 180 it has no view. */
export const CAMERA_FIELD_OF_VIEW_RANGE = { min: 1, max: 179 } as const;
/** `degrees` held to the range a camera draws with; one that is not finite stays as it is. */
export function clampCameraFieldOfView(degrees: number): number {
  const { min, max } = CAMERA_FIELD_OF_VIEW_RANGE;
  return Number.isFinite(degrees) ? Math.min(max, Math.max(min, degrees)) : degrees;
}
export const DEFAULT_CAMERA_ORTHOGRAPHIC_SIZE = 5 * UNITS_PER_METRE;
/** A camera's default near and far clip planes (10 cm and 1 km, the same 1:10,000 depth ratio as any scale). */
export const DEFAULT_CAMERA_NEAR_CLIP = 0.1 * UNITS_PER_METRE;
export const DEFAULT_CAMERA_FAR_CLIP = 1000 * UNITS_PER_METRE;

function defaultEditorOrbitPosition(): [number, number, number] {
  const { alpha, beta, radius } = DEFAULT_EDITOR_CAMERA_ORBIT;
  return [
    radius * Math.cos(alpha) * Math.sin(beta),
    radius * Math.cos(beta),
    radius * Math.sin(alpha) * Math.sin(beta),
  ];
}

function createDefaultCameraActor(viewportMode: ViewportMode, orthographicSize = DEFAULT_CAMERA_ORTHOGRAPHIC_SIZE): SerializedActor {
  const position: [number, number, number] =
    viewportMode === "2d"
      ? [0, 0, -DEFAULT_SCENE_CAMERA_RADIUS]
      : defaultEditorOrbitPosition();
  return createActor(DEFAULT_SCENE_CAMERA_ACTOR_ID, "Camera", {
    transform: {
      position,
      // In 3D it looks where the editor's camera does, so Play opens on the view the editor opened on.
      rotation: viewportMode === "2d" ? [0, 0, 0, 1] : lookAtRotation(position, [0, 0, 0]),
      scale: [1, 1, 1],
    },
    components: [
      {
        id: DEFAULT_SCENE_CAMERA_COMPONENT_ID,
        classId: "CameraComponent",
        properties: {
          fieldOfView: DEFAULT_CAMERA_FIELD_OF_VIEW,
          orthographicSize,
          projectionMode: viewportMode === "2d" ? "orthographic" : "perspective",
          nearClip: DEFAULT_CAMERA_NEAR_CLIP,
          farClip: DEFAULT_CAMERA_FAR_CLIP,
          attemptPossessViewTarget: true,
        },
        parentId: null,
        transform: identitySerializedTransform(),
      },
    ],
  });
}

/** Horizon blue so a deleted skybox does not flash near-black in 3D. */
const DEFAULT_3D_ENVIRONMENT_COLOR: [number, number, number] = [
  0.45, 0.62, 0.85,
];
/** Fog Color once the scene has no Atmosphere to take it from: a light sky blue, never grey. */
const DEFAULT_3D_FOG_COLOR: [number, number, number] = [0.68, 0.77, 0.95];
/**
 * What the air does in a new 3D scene: its Skybox lights it, and a clear day's haze (0.0015 per metre, squared) leaves
 * everything within a hundred metres its own colours while a kilometre of it turns ground into sky.
 */
const DEFAULT_3D_ATMOSPHERE = {
  environmentSource: "skybox", fogEnabled: true, fogMode: "exponentialSquared", fogDensity: 0.0015 / UNITS_PER_METRE,
} as const satisfies Partial<SceneSettings>;

/**
 * A scene with no actors, folders, sky or Default Camera, on a black background: a new Scene asset and the Blank
 * template. `framing` (`projectSceneCameraFraming`) replaces the Layer Camera bounds, as in `createDefaultScene`.
 */
export function createEmptyScene(
  viewportMode: ViewportMode = "3d",
  framing?: SceneCameraFraming | null,
): SerializedScene {
  return {
    name: MAIN_SCENE_NAME,
    viewportMode,
    settings: {
      ...createDefaultSceneSettings(viewportMode),
      ...(framing ? { cameraBounds2D: { ...framing.cameraBounds2D } } : {}),
      environmentColor: [0, 0, 0],
      // A Skybox added later lights the scene and colours its haze; until then distance fades into the black behind it.
      ...(viewportMode === "3d" ? { ...DEFAULT_3D_ATMOSPHERE, fogColor: [0, 0, 0] as [number, number, number] } : {}),
      defaultCameraActorId: null,
    },
    folders: [],
    actors: [],
  };
}

/** `framing` (`projectSceneCameraFraming`) replaces the default camera's Orthographic Size and Layer Camera bounds. */
export function createDefaultScene(
  viewportMode: ViewportMode = "3d",
  framing?: SceneCameraFraming | null,
): SerializedScene {
  const camera = createDefaultCameraActor(viewportMode, framing?.orthographicSize);
  const actors =
    viewportMode === "2d"
      ? [camera]
      : [
          createActor("actor-1", "Actor"),
          createDefaultSkyboxActor(),
          createDefaultSunActor(
            lookAtRotation(DEFAULT_SCENE_SUN_POSITION, [0, 0, 0]),
          ),
          camera,
        ];
  return {
    name: MAIN_SCENE_NAME,
    viewportMode,
    settings: {
      ...createDefaultSceneSettings(viewportMode),
      ...(framing ? { cameraBounds2D: { ...framing.cameraBounds2D } } : {}),
      ...(viewportMode === "3d"
        ? {
            ...DEFAULT_3D_ATMOSPHERE, environmentColor: DEFAULT_3D_ENVIRONMENT_COLOR, fogColor: DEFAULT_3D_FOG_COLOR,
          }
        : {}),
      defaultCameraActorId: camera.id,
    },
    folders: [],
    actors,
  };
}

