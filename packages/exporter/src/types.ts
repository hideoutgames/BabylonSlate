import type { TextureSampler } from "@haptic/assets";
import type {
  RenderSettings,
  SerializedGraph,
  SerializedScene,
  ConsoleCommandMetadata,
  AssetPackageQuery,
  PlayFrameCap,
} from "@haptic/core";
import type { ScriptBundleEntry } from "@haptic/bridge";

export type ExportIndexedAsset = {
  guid: string;
  type: string;
  name: string;
  /** Asset path. */
  path?: string;
  parentClass?: string | null;
  dependencies: string[];
  requiredDependencies?: string[];
  requiredVariableNames?: string[];
  classReferences?: string[];
  requiredClassReferences?: string[];
  /** The required Classes no asset, or more than one, answers to: an export that ships this asset fails. */
  unresolvedRequiredClasses?: string[];
  consoleCommand?: ConsoleCommandMetadata;
  /** Asset Registry queries with literal arguments: every included asset each matches ships with this one. */
  packageQueries?: readonly AssetPackageQuery[];
  rootId: string;
  /** A Code asset's saved header payload: its fields and their types, which stored values of them are translated by. */
  codeHeader?: Record<string, unknown>;
};

export type ExportClosureInput = {
  startupSceneGuid: string | null;
  saveGameDefinitionGuid?: string | null;
  /** Project Game Instance class id or Class asset guid; a startup root. */
  gameInstanceClass?: string | null;
  /** Project AudioMixer guid; packed even when no scene actor references it. */
  audioMixerGuid?: string | null;
  /** Assets referenced by project render settings, such as the grading LUT. */
  renderAssetGuids?: readonly string[];
  /** The project's Color Grading, on or off: a reached Scene ships the LUT it shows by it (`sceneLut`), and no other. */
  colorGrading?: import("@haptic/core").RenderEffectsSettings["colorGrading"];
  /**
   * Project Default Font. An export ships it only when a reached document may draw text with it
   * (`documentMayUseDefaultFont`) or a Code asset is reached; the header-only walk always lists it.
   */
  defaultFontGuid?: string | null;
  /**
   * Storage folders (`assets/Weapons`) whose assets all ship, with their
   * subfolders, even when nothing references them.
   */
  alwaysPackageFolders?: readonly string[];
  assets: readonly ExportIndexedAsset[];
  pluginEnabledGuids: ReadonlySet<string>;
  parentOf: (classId: string) => string | null | undefined;
  sceneByGuid: (guid: string) => SerializedScene | null;
  graphByGuid: (guid: string) => SerializedGraph | null;
  payloadByGuid?: (guid: string) => unknown | null;
};

/** What decides the roots of a packaged set, without any opened document. */
export type ExportRootInput = Omit<ExportClosureInput, "sceneByGuid" | "graphByGuid" | "payloadByGuid">;

/** Header-only reachability: the roots of an export, plus Scenes started beside the startup Scene. */
export type HeaderReachabilityInput = ExportRootInput & {
  /** For example the Scene Editor Play starts from. */
  extraSceneGuids?: readonly string[];
};

/** The complete export closure and the assets attributable to each Scene root. */
export type ExportReachability = {
  guids: string[];
  bySceneGuid: ReadonlyMap<string, ReadonlySet<string>>;
  /**
   * The reached roots every session loads when the game starts, with no Scene naming them: Input assets, subsystem
   * Classes, the Classes named only by a string (`NAMED_BY_STRING_CLASS_BASES`), the Game Instance Class, the audio
   * mixer and the render assets. An export marks them `startupRequired`.
   */
  startupGuids: ReadonlySet<string>;
  /**
   * References the walk met that name no included asset (engine class ids, guids of missing assets, content of a
   * disabled plugin), each with the guid of the first asset naming it, or null for a root. Callers check the ones that
   * must resolve: Project Settings, built-in Engine Content, content of a plugin the export leaves out.
   */
  unresolvedRefs: ReadonlyMap<string, string | null>;
};

export type ExportAssetBytes = {
  guid: string;
  type: string;
  classId?: string;
  ownerGuid?: string;
  parentClass?: string | null;
  /** Complete references retained for export and explicit dynamic lookup. */
  dependencies?: readonly string[];
  /** Dependencies needed whenever this asset is acquired. */
  requiredDependencies?: readonly string[];
  requiredVariableNames?: readonly string[];
  classReferences?: readonly string[];
  requiredClassReferences?: readonly string[];
  consoleCommand?: ConsoleCommandMetadata;
  /** A required project system independent of the initial scene. */
  startupRequired?: boolean;
  /** Scene guid this asset was reached through; boot assets use the startup scene. */
  sceneGuid: string;
  bytes: Uint8Array;
  /** Verified lowercase SHA-256 hex digest of `bytes` when already known (e.g. from `.hasset` chunk header). */
  sha256?: string;
  encoding?: "json" | "bytes";
  /** Asset display name; FontFace family falls back to this. */
  name?: string;
  /** Authored storage path of an asset from the project or a plugin, such as `assets/Weapons/Rifle.class.hasset`. */
  assetPath?: string;
  /** Authored Texture payload pixels for overlay 2DTexture layout. */
  width?: number;
  height?: number;
  /** A pixel Font's Pixel Size: the em height its glyphs are drawn at, one texel per font pixel. */
  pixelSize?: number;
};

export type GameAssetIndexEntry = {
  guid: string;
  type: string;
  classId?: string;
  ownerGuid?: string;
  parentClass?: string | null;
  encoding: "json" | "bytes";
  byteLength?: number;
  revision?: string;
  dependencies?: string[];
  requiredDependencies?: string[];
  startupRequired?: boolean;
  consoleCommand?: ConsoleCommandMetadata;
  /** Exported file. Editor Play's in-memory catalog has none. */
  path?: string;
  name?: string;
  /**
   * Authored storage path of an exported project or plugin asset. Absent on
   * generated entries such as compiled scripts and sidecars; `path` is the
   * exported file.
   */
  assetPath?: string;
  /** Authored Texture payload pixels for overlay 2DTexture layout. */
  width?: number;
  height?: number;
  /** A pixel Font's Pixel Size. */
  pixelSize?: number;
  /** Standalone media file paths per clip chunkId for streamed Audio assets. */
  streamClips?: Record<string, string>;
  /** SHA-256 hex digests per clip chunkId for exported streamed Audio sidecars. */
  streamRevisions?: Record<string, string>;
};

export type GameManifest = {
  /** Independent asset files and required-edge loading. */
  assetCatalogVersion: 1;
  saveGame?: import("@haptic/core").SaveGameConfiguration;
  /** Authored build identity; every export writes it. Editor Play's in-memory catalog has none. */
  project?: { name: string; version: string; buildNumber: number };
  inputAssets?: import("@haptic/core").InputAssetDefinition[];
  focusNavigation?: import("@haptic/core").FocusNavigationSettings;
  /** Project Scene Layer post-processing: the passes the shared layer stack starts with. */
  sceneLayerPostProcessStack: import("@haptic/core").SceneLayerPostProcessEntry[];
  startupSceneGuid: string;
  gameInstanceClass?: string;
  audioMixerGuid?: string;
  defaultFontGuid?: string;
  /** Project Global Fallback: the generic CSS family that ends every Bitmap 2D Text font stack. */
  globalFallback: string;
  occlusionEnabled?: boolean;
  reverbWetScale?: number;
  reverbDecayScale?: number;
  reverbDampingScale?: number;
  bundleDebugger: boolean;
  /** The project's rendering settings with the packaged Scalability (`packagedScalability`): the game's starting values. */
  render: RenderSettings;
  /** The project's Play Frame Cap as authored: the player resolves Automatic on the device the game runs on. */
  playFrameCap: PlayFrameCap;
  /** Project Garbage Collection Interval in real seconds. */
  garbageCollectionIntervalSeconds: number;
  /** Project Physics Rate in Hz. */
  physicsRate: number;
  /** Project Max Physics Steps per Frame. */
  maxPhysicsStepsPerFrame: number;
  touchMinTargetPx?: number;
  pixelsPerUnit: number;
  /** Ordered 2D sorting layers. */
  sortingLayers: readonly string[];
  pixelPerfect: boolean;
  /** Nearest Texture Filtering as the game draws it (`nearestTextureFiltering`: only with Pixel-Perfect Mode). */
  nearestTextures: boolean;
  /** The sampler settings of the packed Textures that have any, by guid; left out when none has. */
  textureSamplers?: Readonly<Record<string, TextureSampler>>;
  /** The Startup Scene's Physics World; a later Scene brings its own. */
  physicsWorld: "2d" | "3d";
  /**
   * A web game's build: a hash of everything in the package, so the same content always gets the same id. Its page
   * asks by it (`?v=`) for each file whose name stays the same in every version. Other packages have none.
   */
  buildId?: string;
  /** The platform the game was packaged for; the player's platform modules for other platforms were left out. */
  platform: import("@haptic/core").BuildPlatform;
  /** Project Collision Presets. */
  collisionPresets: import("@haptic/core").CollisionPreset[];
  /** Project color palettes, every one of them; read only at runtime. */
  colorPalettes: import("@haptic/core").ColorPalette[];
  /** Linked game modules of enabled gameplay Extensions, dependencies first; absent when there are none. */
  extensionLibraries?: import("@haptic/core").ExtensionGameLibrary[];
  assets: GameAssetIndexEntry[];
  /** Project Settings' Infinite Loop Detection and Loop Count, in every build (`mayLoseItsWait` has the loops of a release). */
  infiniteLoopDetection: boolean;
  loopCount: number;
};

export type ExportGameOptions = {
  /** Editor-hosted Preview only; never enables diagnostics in ordinary exports. */
  includePreviewDiagnostics?: boolean;
  defaultFontGuid?: string | null;
  /** Project Global Fallback; missing or blank writes `sans-serif`. */
  globalFallback?: string;
  saveGame?: import("@haptic/core").SaveGameConfiguration;
  project?: { name: string; version: string; buildNumber: number };
  /** Project Settings Display Name (`resolvedAppIdentity`): the page's title. Missing uses the project's name. */
  displayName?: string;
  inputAssets?: import("@haptic/core").InputAssetDefinition[];
  focusNavigation?: import("@haptic/core").FocusNavigationSettings;
  /** Project Scene Layer post-processing passes; their assets load at startup. */
  sceneLayerPostProcessStack?: import("@haptic/core").SceneLayerPostProcessEntry[];
  bundleDebugger: boolean;
  startupSceneGuid: string;
  gameInstanceClass?: string | null;
  audioMixerGuid?: string | null;
  occlusionEnabled?: boolean;
  reverbWetScale?: number;
  reverbDecayScale?: number;
  reverbDampingScale?: number;
  /**
   * The project's rendering settings with the Scalability the game starts with (`packagedScalability`, from the
   * caller), serialized as game.json `render`. The exporter never reads Engine Settings itself.
   */
  renderSettings: RenderSettings;
  playFrameCap?: PlayFrameCap;
  garbageCollectionIntervalSeconds?: number;
  /** Project Physics Rate (Hz) and Max Physics Steps per Frame; omitted: 60 and 4. */
  physicsRate?: number;
  maxPhysicsStepsPerFrame?: number;
  touchMinTargetPx?: number;
  pixelsPerUnit?: number;
  sortingLayers?: readonly string[];
  pixelPerfect?: boolean;
  /** Nearest Texture Filtering as the game draws it (`nearestTextureFiltering`). */
  nearestTextures?: boolean;
  /** The sampler settings of the project's Textures, by guid; the manifest holds those of the ones the game packs. */
  textureSamplers?: Readonly<Record<string, TextureSampler>>;
  /** The Startup Scene's Physics World, which the player starts with; the other Scenes' are read from `assets`. */
  physicsWorld?: "2d" | "3d";
  /** The platform this export is packaged for: its platform modules ship, other platforms' are left out. */
  platform: import("@haptic/core").BuildPlatform;
  /** Project Collision Presets (`PhysicsProjectSettings.collisionPresets`). */
  collisionPresets?: readonly import("@haptic/core").CollisionPreset[];
  /** Project color palettes (`ProjectSettings.colorPalettes`); every palette ships. */
  colorPalettes?: readonly import("@haptic/core").ColorPalette[];
  infiniteLoopDetection?: boolean;
  loopCount?: number;
  scripts: readonly ScriptBundleEntry[];
  /** Game libraries of enabled gameplay Extensions, dependencies first. */
  extensionLibraries?: readonly import("@haptic/core").ExtensionGameLibrary[];
  assets: readonly ExportAssetBytes[];
  playerFiles?: ReadonlyMap<string, Uint8Array>;
  fileCountWarn?: number;
  fileCountFail?: number;
  /** Project Settings App Icon rendered at `APP_ICON_SIZES`: the page's favicon, and returned for native packages. */
  appIcon?: import("./app-icon").AppIconImages;
};

export type ExportArtifact = {
  files: Map<string, Uint8Array>;
  fileCount: number;
  warnings: string[];
  manifest: GameManifest;
  /** The App Icon the export was given, for the native package that wraps it. */
  appIcon?: import("./app-icon").AppIconImages;
};
