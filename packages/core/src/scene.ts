import { normalizeOverlayLayoutBlocks, type OverlayLayoutContainer, type OverlayLayoutSize, type OverlayLayoutSlot } from "./overlay-slot";
import { normalizeOverlayCanvasSlot, type OverlayCanvasSlot } from "./overlay-canvas-slot";
import { normalizeRenderTransform, type RenderTransform2D } from "./render-transform";
import { storedOverlayVisibility, type OverlayVisibility } from "./overlay-visibility";
import { normalizeCelShadingOverrides } from "./cel-shading";
import { normalizePixelArtOverrides } from "./pixel-art";
import { normalizeWaterOverrides } from "./water-settings";
import { normalizeSerializedLandscapeProperties } from "./landscape";
import { normalizeFoliageGroups, normalizeSerializedFoliageProperties, type FoliageGroup } from "./foliage";
import { normalizeMaterialInstanceOverrides, normalizeMaterialParameterOverrides, type MaterialInstanceOverrides, type MaterialParameterValue } from "./material-parameter-value";
import { normalizeShadowOverrides } from "./shadows";
import { normalizeEnvironmentLightingOverrides, type EnvironmentLightingOverrides } from "./environment-lighting";
import { normalizeRenderEffectsOverrides, type RenderEffectsOverrides } from "./render-effects";
import { parseSplineProperties, SPLINE_COMPONENT_CLASS_ID } from "./spline-component";
import { normalizeSceneStreamingProperties } from "./scene-streaming";
import type { SerializedGraph } from "./project";
import { applyRootScaleToComponents, isIdentityRootScale, normalizeRootScale, type RootScale } from "./prefab-root-scale";
import {
  SCENE_LAYER_FALLBACK_RESOLUTION,
  normalizeSceneLayerCanvasDesign,
  sceneLayerCanvasRect,
  sceneLayerFitToAspect,
  type SceneLayerCanvasContext,
  type SceneLayerCanvasDesign,
  type SceneLayerContentBounds,
} from "./scene-layer-canvas";
import { normalizeTimelineClips, type SerializedTimelineClip } from "./timeline-clips";
import { pixelMatchedDesignFrame } from "./pixel-matched-camera";
import { defaultGravity, resolvePixelsPerUnit, UNITS_PER_METRE } from "./world-units";


/**
 * Scene document schema (v4): actors, components and scene settings.
 *
 * The 2D convention is fixed here and assumed by every consumer: 2D lives on
 * the XY plane with +Y up and +X right, and the editor camera sits at negative
 * Z looking toward +Z because Babylon is left-handed.
 *
 * v3 adds `settings.physicsWorld` (`"3d"` | `"2d"`). Older documents default
 * from `viewportMode` on normalize. `grid.showGrid` is additive (missing keys
 * normalize to true so older scenes keep the editor grid). `showNavmesh` is
 * additive (missing keys normalize to false). Fog color/start/end,
 * `environmentTextureGuid` and `environmentSource` are additive on v3 (missing
 * keys normalize to defaults). v4 distinguishes automatic shadow capacity from a saved
 * manual local-light limit. Fog mode/density are additive on v4; missing mode
 * preserves linear fog in existing scenes.
 */

export type ViewportMode = "3d" | "2d";

/** Where image-based lighting comes from. A missing source follows `environmentTextureGuid`. */
export type EnvironmentSource = "none" | "skybox" | "texture";
export const ENVIRONMENT_SOURCES: readonly EnvironmentSource[] = ["none", "skybox", "texture"];

export type SceneFogMode = "linear" | "exponential" | "exponentialSquared";

/** Which physics backend a scene uses — never both (engineplan §13.4). */
export type PhysicsWorldKind = "3d" | "2d";


export interface SerializedTransform {
  position: [number, number, number];
  /** Quaternion as [x, y, z, w]. */
  rotation: [number, number, number, number];
  scale: [number, number, number];
}

export interface SerializedComponent {
  id: string;
  classId: string;
  /** Editor display name; missing shows the class label. Asset details in brackets are never part of it. */
  name?: string;
  /**
   * Class tree category of this component's object-ref variable; `|` nests
   * subcategories. Missing shows it under Components; empty is uncategorized.
   */
  category?: string;
  properties: Record<string, unknown>;
  /**
   * A Class-typed component's values of its Class's variables, keyed by member id (`ClassVariableValues`); engine
   * properties stay in `properties`. Omitted when it holds none.
   */
  variables?: ClassVariableValues;
  /** Prefab / actor component attach parent; missing documents normalize to null. */
  parentId?: string | null;
  /** Local TRS relative to parent component, or the actor origin when unparented. */
  transform?: SerializedTransform;
  /**
   * Prefab component id this instance row was spawned from. Missing means the
   * component was added on the scene actor and prefab sync must not remove it.
   */
  sourceId?: string;
  /**
   * Property names, `var:<member id>` for a Class variable value (`variableOverrideKey`), plus `transform` /
   * `parentId` that the scene instance owns. Prefab sync copies every other field from the Class prefab.
   */
  overrideKeys?: string[];
  /** Private surface parameters, valid only for the named material assignment. */
  materialInstance?: MaterialInstanceOverrides;
}

/**
 * Values of Class variables stored in a document (a placed actor, a Class-typed component, a child Class's defaults),
 * keyed by the variable's member id, so renaming the variable keeps them. The running game reads them by the name the
 * id resolves to when the object is made. A value whose id resolves to no variable is kept as it is and reported.
 */
export type ClassVariableValues = Record<string, unknown>;

/** A component's `overrideKeys` entry for its value of Class variable `memberId`. */
export function variableOverrideKey(memberId: string): string {
  return `var:${memberId}`;
}

/** The member id an `overrideKeys` entry names, or null when it names a property or field. */
export function variableOverrideMemberId(key: string): string | null {
  return key.startsWith("var:") ? key.slice(4) : null;
}

function normalizeVariableValues(value: unknown): ClassVariableValues | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const entries = Object.entries(value as Record<string, unknown>).filter(([key, entry]) => key && entry !== undefined);
  return entries.length ? structuredClone(Object.fromEntries(entries)) : undefined;
}

export interface SerializedActor {
  id: string;
  name: string;
  /** Class id from the object-model class registry, e.g. "Actor". */
  classId: string;
  parentId: string | null;
  transform: SerializedTransform;
  visible: boolean;
  locked: boolean;
  components: SerializedComponent[];
  /** Per-instance engine properties (Tags, SceneLayer switcher entries); never a Class variable's value. */
  properties?: Record<string, unknown>;
  /** This instance's values of its Class's variables, keyed by member id (`ClassVariableValues`); omitted when none. */
  variables?: ClassVariableValues;
  /** Removed Class prefab rows; source IDs survive actor/component duplication. */
  suppressedComponentSourceIds?: string[];
  /**
   * Prefab asset GUID this logic-free actor was placed from. Editor sync uses
   * it; the runtime ignores it because the components are already baked in.
   */
  prefabGuid?: string;
  /**
   * Outliner folder that lists this actor, or null for the scene root. Purely
   * organizational: `parentId` still owns transform attachment, and the runtime
   * ignores folders entirely.
   */
  folderId: string | null;
  /** Scene Layer slot data, read when the actor's parent is a slot parent (`overlaySlotParent`); omitted when it stores none. */
  layoutSlot?: OverlayLayoutSlot;
  /** Scene Layer container settings for this actor's slotted children (Padding, Size to Content); omitted at defaults. */
  layoutContainer?: OverlayLayoutContainer;
  /** Scene Layer Min and Max Width and Height; omitted without limits. */
  layoutSize?: OverlayLayoutSize;
  /**
   * Scene Layer Canvas slot (`overlay-canvas-slot.ts`): the anchors and Alignment of a top-level layer actor, read only
   * while it has no spatial parent; omitted when it stores none.
   */
  canvasSlot?: OverlayCanvasSlot;
  /** Scene Layer Render Transform: what the actor and its descendants draw, never its layout or hit area; omitted at defaults. */
  renderTransform?: RenderTransform2D;
  /**
   * Scene Layer Visibility (`overlay-visibility.ts`): the only visibility a Scene Layer actor stores or reads; omitted
   * at Visible. Its `visible` stays true (`normalizeSceneLayer`), which only 3D actors use.
   */
  visibility?: Exclude<OverlayVisibility, "visible">;
}

/**
 * A 2D view's camera sits on -Z looking toward +Z, so a nearer (smaller) local Z draws in front. Z-Order counts the
 * other way: a higher order is in front. The editor's Z-Order rows and the Set and Get Actor Z-Order nodes read and
 * write an actor's Z-Order through these two, so both store the same local Z.
 */
export function zOrderFromDepth(z: number): number {
  return z === 0 ? 0 : -z;
}

/** The local Z that stores `order` (`zOrderFromDepth`'s inverse). */
export function depthFromZOrder(order: number): number {
  return order === 0 ? 0 : -order;
}

/**
 * The Z-Order range (either way) every 2D view keeps apart and every 2D ray reaches. Every orthographic 2D view fits its
 * near and far planes to its Scene's content, so no Z-Order is ever clipped; within ±this limit two visuals one Z-Order
 * apart always draw in order (the fitted depth range keeps whole orders in separate 24-bit depth steps and float32
 * view depths), and Play's 2D rays (Project Cursor to Scene, taps) span world Z −limit … limit. Past it nothing is
 * clipped either, but neighbouring Z-Orders may share a depth and draw in either order, and rays do not reach them.
 */
export const TWO_D_Z_ORDER_LIMIT = 1_000_000;

/** A camera's projection: its Projection Mode, or while that is unset the one a new camera has in a scene of this view. */
export function cameraProjectionMode(viewportMode: ViewportMode | undefined, projectionMode: unknown): "perspective" | "orthographic" {
  if (projectionMode === "perspective" || projectionMode === "orthographic") return projectionMode;
  return viewportMode === "2d" ? "orthographic" : "perspective";
}

/**
 * Whether a camera fits its near and far planes to its Scene's content (as every orthographic 2D view does) instead of
 * using its Camera component's Near Clip and Far Clip: an orthographic camera in a 2D Scene.
 */
export function cameraFitsTwoDDepth(viewportMode: ViewportMode | undefined, projectionMode: unknown): boolean {
  return viewportMode === "2d" && projectionMode === "orthographic";
}

/** Editor-only Outliner grouping. Never instantiated as a runtime actor. */
export interface SerializedOutlinerFolder {
  id: string;
  name: string;
  parentFolderId: string | null;
}

export interface SceneGridSettings {
  snapEnabled: boolean;
  /** World units per translate snap step. */
  snapTranslate: number;
  snapRotateDeg: number;
  snapScale: number;
  /** Tile size in world units, used by the 2D tile grid. */
  tileSize: number;
  /** Minor grid lines drawn between two major tile lines. */
  tileSubdivisions: number;
  /** Editor viewport grid visibility; missing keys normalize to true. */
  showGrid: boolean;
}

/** Rectangle a Layer Camera frames at zoom 1, drawn as the orange outline in the 2D viewport. */
export interface SceneCameraBounds2D {
  width: number;
  height: number;
}

export interface SceneSettings {
  /** Model-only brush palettes, shared by this scene's Foliage mode. */
  foliageGroups?: FoliageGroup[];
  shadowOverrides?: import("./shadows").ShadowOverrides;
  /** Absent CEL fields inherit from Project Settings. Inactive in PBR mode. */
  celShading?: import("./cel-shading").CelShadingOverrides;
  /** Absent Pixel Art fields inherit from Project Settings. */
  pixelArt?: import("./pixel-art").PixelArtOverrides;
  /** Water settings this Scene sets (Water Style); absent ones inherit from Project Settings. */
  water?: import("./water-settings").WaterOverrides;
  /** Post-Processing (`render.effects`) fields this Scene sets; absent ones inherit from Project Settings. */
  effectsOverrides?: RenderEffectsOverrides;
  /** Clear colour as [r, g, b] in 0..1. */
  environmentColor: [number, number, number];
  fogEnabled: boolean;
  /** Babylon distance-fog falloff; older scenes retain linear fog. */
  fogMode: SceneFogMode;
  /** Fog colour as [r, g, b] in 0..1; unused while the fog takes the sky's (`fogMatchesSky`). */
  fogColor: [number, number, number];
  /** The fog takes its colour from the Skybox's Atmosphere, where the scene has one. On when missing. */
  fogMatchesSky?: boolean;
  /** Nonnegative density for exponential and exponential-squared fog. */
  fogDensity: number;
  /** Linear fog distances in world units; end must be greater than start. */
  fogStart: number;
  fogEnd: number;
  /** IBL source: none, the scene's Skybox, or `environmentTextureGuid`. */
  environmentSource: EnvironmentSource;
  /** IBL cube texture asset guid; used only when `environmentSource` is `"texture"`, kept otherwise. */
  environmentTextureGuid: string | null;
  environmentLighting?: EnvironmentLightingOverrides;
  /**
   * Default Camera: the placed actor Play possesses when the Scene starts. Play
   * looks through its first Camera component; None, a missing actor or one
   * without a Camera component leaves Play on the Scene's Layer Camera.
   */
  defaultCameraActorId: string | null;
  gravity: [number, number, number];
  /**
   * Physics backend for this scene. Defaults from `viewportMode` on create;
   * a scene never mixes 2D and 3D physics worlds.
   */
  physicsWorld: PhysicsWorldKind;
  grid: SceneGridSettings;
  /** The Layer Camera's view at zoom 1 (world Scenes; a Scene Layer's canvas is `layerCanvas`). */
  cameraBounds2D: SceneCameraBounds2D;
  /** Where the Layer Camera starts: the XY centre of its view and of the orange outline. */
  cameraLocation2D: [number, number];
  /** Editor viewport navmesh debug overlay. Missing keys normalize to false. */
  showNavmesh: boolean;
  /**
   * Ordered post-process Material passes for the active camera. Empty by
   * default: a full-screen pass is the classic mobile fill-rate cost.
   */
  postProcessStack: ScenePostProcessEntry[];
  /**
   * SceneLayer overlays to spawn with this world scene and tear down when it
   * unloads. Missing keys normalize to [].
   */
  sceneLayers: SceneLayerSpawnEntry[];
  /**
   * SceneLayer tabs only: the hosted layer's `physicsEnabled`. World Scenes
   * always simulate physics and omit it.
   */
  layerPhysicsEnabled?: boolean;
  /** SceneLayer tabs only: the hosted layer's `tickOnPause`. World Scenes omit it. */
  layerTickOnPause?: boolean;
  /** SceneLayer tabs only: the hosted layer's `canvas`. World Scenes omit it. */
  layerCanvas?: SceneLayerCanvasDesign;
}

/** One entry of the scene's ordered post-process chain. */
export interface ScenePostProcessEntry {
  /**
   * Stable within the owning Scene/SceneLayer; parameter writes target it.
   * Normalized Scene and SceneLayer stacks always carry it.
   */
  id?: string;
  scalable?: boolean;
  materialGuid: string;
  enabled: boolean;
  parameters?: Record<string, MaterialParameterValue>;
}

/** World-scene default overlay to spawn with that scene. */
export interface SceneLayerSpawnEntry {
  assetGuid: string;
  zOrder: number;
  enabled: boolean;
}

export interface SerializedScene {
  name: string;
  /** Mode the scene opens in; the viewport toggle stays available regardless. */
  viewportMode: ViewportMode;
  settings: SceneSettings;
  actors: SerializedActor[];
  /** Outliner folders; missing on older documents and normalized to []. */
  folders: SerializedOutlinerFolder[];
  /**
   * Editor-only SceneLayer tab flag. Opaque black clear; not persisted on
   * SceneLayer or world Scene documents.
   */
  overlayEditor?: boolean;
  /**
   * The SceneScript: an Object-like graph (events, functions, variables; no
   * components) that runs as this Scene's object for as long as it is loaded.
   * Absent until authored.
   */
  script?: SerializedGraph;
  /** Timeline Clips authored in Timeline mode; absent until one is created. */
  timelineClips?: SerializedTimelineClip[];
}

export const SCENE_SCHEMA_VERSION = 1;

/**
 * Keep an authored embedded script (SceneScript, SceneLayerScript) as a graph
 * without the Actor-only parts; anything else is no script.
 */
export function normalizeEmbeddedScript(value: unknown): SerializedGraph | undefined {
  if (!value || typeof value !== "object") return undefined;
  const source = value as Record<string, unknown>;
  if (!Array.isArray(source.nodes) || !Array.isArray(source.edges)) return undefined;
  const { components: _components, actorDefaults: _actorDefaults, gameInstanceDefaults: _gameInstanceDefaults, overlayDesign: _overlayDesign, ...script } =
    source as unknown as SerializedGraph;
  void _components;
  void _actorDefaults;
  void _gameInstanceDefaults;
  void _overlayDesign;
  return script;
}

export function identitySerializedTransform(): SerializedTransform {
  return {
    position: [0, 0, 0],
    rotation: [0, 0, 0, 1],
    scale: [1, 1, 1],
  };
}

/** A Point or Spot light's default Range (10 m). */
export const DEFAULT_LIGHT_RANGE = 10 * UNITS_PER_METRE;
/** Exponential fog extinction per world unit (0.01 per metre). */
export const DEFAULT_FOG_DENSITY = 0.01 / UNITS_PER_METRE;
/** Linear fog's far distance (100 m). */
export const DEFAULT_FOG_END = 100 * UNITS_PER_METRE;
/** The editor grid's tile and the default move snap (1 m, 100 px of 2D world content). */
export const DEFAULT_GRID_TILE_SIZE = UNITS_PER_METRE;
/** A Scene's default Layer Camera Width × Height, 16:9. */
export const DEFAULT_CAMERA_BOUNDS_2D: Readonly<{ width: number; height: number }> = { width: 16 * UNITS_PER_METRE, height: 9 * UNITS_PER_METRE };
/** What the Inspector holds a Layer Camera's Width and Height to: it frames nothing at 0 or below. */
export const CAMERA_BOUNDS_2D_RANGE = { min: 0.01 } as const;

/** A Layer Camera's Width and Height, a side that is not above 0 at its default. */
export function normalizeCameraBounds2D(bounds: { width?: unknown; height?: unknown } | null | undefined): SceneCameraBounds2D {
  const side = (value: unknown, fallback: number) => typeof value === "number" && value > 0 ? value : fallback;
  return { width: side(bounds?.width, DEFAULT_CAMERA_BOUNDS_2D.width), height: side(bounds?.height, DEFAULT_CAMERA_BOUNDS_2D.height) };
}

export function createDefaultSceneSettings(
  viewportMode: ViewportMode = "3d",
): SceneSettings {
  return {
    celShading: {},
    pixelArt: {},
    water: {},
    shadowOverrides: {},
    effectsOverrides: {},
    environmentColor: [0.06, 0.07, 0.09],
    fogEnabled: false,
    fogMode: "linear",
    fogColor: [0.5, 0.5, 0.5],
    fogMatchesSky: true,
    fogDensity: DEFAULT_FOG_DENSITY,
    fogStart: 0,
    fogEnd: DEFAULT_FOG_END,
    environmentSource: "none",
    environmentTextureGuid: null,
    environmentLighting: {},
    defaultCameraActorId: null,
    gravity: defaultGravity(),
    physicsWorld: viewportMode === "2d" ? "2d" : "3d",
    grid: {
      snapEnabled: false,
      snapTranslate: DEFAULT_GRID_TILE_SIZE,
      snapRotateDeg: 15,
      snapScale: 0.25,
      tileSize: DEFAULT_GRID_TILE_SIZE,
      tileSubdivisions: 4,
      showGrid: true,
    },
    cameraBounds2D: { ...DEFAULT_CAMERA_BOUNDS_2D },
    cameraLocation2D: [0, 0],
    showNavmesh: false,
    postProcessStack: [],
    sceneLayers: [],
  };
}

/**
 * A new MeshComponent draws only: collision is opt-in ("simple" or "complex"),
 * so it never adds a hidden shape beside the actor's explicit colliders.
 */
export function createMeshComponent(
  id: string,
  meshKind = "box",
  collisionMode: "none" | "simple" | "complex" = "none",
): SerializedComponent {
  return {
    id,
    classId: "MeshComponent",
    // `materialGuid` overrides the whole mesh; imported models can additionally
    // override one slot at a time through `materialSlots`.
    properties: {
      meshKind,
      assetGuid: null,
      materialGuid: null,
      collisionMode,
      layer: 1,
      mask: 0xffffffff,
    },
    parentId: null,
    transform: identitySerializedTransform(),
  };
}

export function createActor(
  id: string,
  name: string,
  overrides: Partial<Omit<SerializedActor, "id" | "name">> = {},
): SerializedActor {
  return {
    id,
    name,
    classId: overrides.classId ?? "Actor",
    parentId: overrides.parentId ?? null,
    transform: overrides.transform ?? identitySerializedTransform(),
    visible: overrides.visible ?? true,
    locked: overrides.locked ?? false,
    components: overrides.components ?? [],
    ...(overrides.properties ? { properties: structuredClone(overrides.properties) } : {}),
    ...(overrides.variables && Object.keys(overrides.variables).length ? { variables: structuredClone(overrides.variables) } : {}),
    ...(overrides.suppressedComponentSourceIds?.length
      ? { suppressedComponentSourceIds: normalizeSuppressedComponentSourceIds(overrides.suppressedComponentSourceIds) } : {}),
    ...(overrides.prefabGuid ? { prefabGuid: overrides.prefabGuid } : {}),
    folderId: overrides.folderId ?? null,
    ...layoutBlocks(overrides),
  };
}

export function normalizeSuppressedComponentSourceIds(value: unknown): string[] {
  return Array.isArray(value)
    ? [...new Set(value.filter((entry): entry is string => typeof entry === "string" && !!entry.trim()).map((entry) => entry.trim()))]
    : [];
}

function asNumberTuple3(
  value: unknown,
  fallback: [number, number, number],
): [number, number, number] {
  if (!Array.isArray(value) || value.length < 3) return fallback;
  const [x, y, z] = value as unknown[];
  return [
    typeof x === "number" ? x : fallback[0],
    typeof y === "number" ? y : fallback[1],
    typeof z === "number" ? z : fallback[2],
  ];
}

export function normalizeTransform(value: unknown): SerializedTransform {
  const source = (value ?? {}) as Record<string, unknown>;
  const rotation = source.rotation;
  const identity = identitySerializedTransform();
  return {
    position: asNumberTuple3(source.position, identity.position),
    rotation:
      Array.isArray(rotation) && rotation.length >= 4
        ? [
            Number(rotation[0]) || 0,
            Number(rotation[1]) || 0,
            Number(rotation[2]) || 0,
            typeof rotation[3] === "number" ? rotation[3] : 1,
          ]
        : identity.rotation,
    scale: asNumberTuple3(source.scale, identity.scale),
  };
}

function normalizeOverrideKeys(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const keys = value.filter(
    (entry): entry is string => typeof entry === "string" && entry.trim().length > 0,
  );
  return keys.length > 0 ? keys : undefined;
}

function normalizeComponent(
  value: unknown,
  index: number,
): SerializedComponent {
  const source = (value ?? {}) as Record<string, unknown>;
  const sourceId =
    typeof source.sourceId === "string" && source.sourceId.trim()
      ? source.sourceId.trim()
      : undefined;
  const overrideKeys = normalizeOverrideKeys(source.overrideKeys);
  const materialInstance = normalizeMaterialInstanceOverrides(source.materialInstance);
  const variables = normalizeVariableValues(source.variables);
  const name = typeof source.name === "string" ? source.name.trim() : "";
  return {
    id: typeof source.id === "string" ? source.id : `component-${index}`,
    classId:
      typeof source.classId === "string" ? source.classId : "MeshComponent",
    ...(name ? { name } : {}),
    properties:
      source.classId === "CableComponent" ? { ...parseCableProperties(source.properties) } :
      source.classId === SPLINE_COMPONENT_CLASS_ID ? { ...parseSplineProperties(source.properties) } :
      source.classId === "SceneStreamingComponent" ? { ...normalizeSceneStreamingProperties(source.properties) } :
      source.classId === "LandscapeComponent" ? { ...normalizeSerializedLandscapeProperties(source.properties) } :
      source.classId === "FoliageComponent" ? { ...normalizeSerializedFoliageProperties(source.properties) } :
      source.classId === MIRROR_CLASS_ID ? { ...parseMirrorProperties(source.properties) } :
      source.classId === PORTAL_CLASS_ID ? { ...parsePortalProperties(source.properties) } :
      source.classId === "FogVolumeComponent" ? { ...parseFogVolumeProperties(source.properties) } :
      source.classId === "DecalComponent" ? { ...parseDecalProperties(source.properties) } :
      source.classId === "ReflectionProbeComponent" ? { ...parseReflectionProbeProperties(source.properties) } :
      source.classId === "DeformerComponent" ? { ...parseDeformerProperties(source.properties) } :
      source.classId === "AreaRectLightComponent" ? { ...parseAreaRectLightProperties(source.properties) } :
      source.classId === LIGHT_2D_CLASS_ID ? { ...parseLight2DProperties(source.properties) } : source.classId === "OutlineComponent" ? { ...parseOutlineProperties(source.properties) } : source.classId === SPRING_ARM_COMPONENT_CLASS_ID ? { ...parseSpringArmProperties(source.properties) } : typeof source.properties === "object" && source.properties !== null
        ? { ...(source.properties as Record<string, unknown>) }
        : {},
    ...(variables ? { variables } : {}),
    parentId: typeof source.parentId === "string" ? source.parentId : null,
    transform: normalizeTransform(source.transform),
    ...(sourceId ? { sourceId } : {}),
    ...(overrideKeys ? { overrideKeys } : {}),
    ...(materialInstance ? { materialInstance } : {}),
  };
}

/** Prefab asset payload: logic-free component templates only. */
export interface SerializedPrefab {
  components: SerializedComponent[];
  /** The Prefab Root's Scale, baked into the top-level rows of its template; omitted for 1, 1, 1. */
  rootScale?: RootScale;
}

export function normalizePrefab(value: unknown): SerializedPrefab {
  const source = (value ?? {}) as Record<string, unknown>;
  // A Prefab inherits nothing, so 1, 1, 1 is never stored.
  const rootScale = normalizeRootScale(source.rootScale);
  return {
    components: Array.isArray(source.components)
      ? source.components.map(normalizeComponent)
      : [],
    ...(rootScale && !isIdentityRootScale(rootScale) ? { rootScale } : {}),
  };
}

/**
 * The components a Prefab asset's placed copies take: its rows with its Root Scale baked into the top-level ones
 * (`applyRootScaleToComponents`). Every Prefab template producer reads it, so placement, sync, Play and export agree.
 */
export function prefabTemplateComponents(value: unknown): SerializedComponent[] {
  const prefab = normalizePrefab(value);
  return applyRootScaleToComponents(prefab.components, prefab.rootScale);
}

/** A missing actor id becomes `actor-<index>`, suffixed until no other actor uses it. */
function freshActorId(index: number, taken: Set<string>): string {
  let id = `actor-${index}`;
  for (let suffix = 2; taken.has(id); suffix += 1) id = `actor-${index}-${suffix}`;
  taken.add(id);
  return id;
}

function normalizeActor(value: unknown, index: number, takenIds: Set<string>): SerializedActor {
  const source = (value ?? {}) as Record<string, unknown>;
  const components = Array.isArray(source.components) ? source.components.map(normalizeComponent) : [];
  const suppressedComponentSourceIds = normalizeSuppressedComponentSourceIds(source.suppressedComponentSourceIds);
  return {
    id: typeof source.id === "string" ? source.id : freshActorId(index, takenIds),
    name: typeof source.name === "string" ? source.name : `Actor ${index + 1}`,
    classId: typeof source.classId === "string" ? source.classId : "Actor",
    parentId: typeof source.parentId === "string" ? source.parentId : null,
    transform: normalizeTransform(source.transform),
    visible: source.visible !== false,
    locked: source.locked === true,
    components,
    ...(suppressedComponentSourceIds.length ? { suppressedComponentSourceIds } : {}),
    ...(typeof source.prefabGuid === "string" && source.prefabGuid.trim() ? { prefabGuid: source.prefabGuid.trim() } : {}),
    ...(source.properties && typeof source.properties === "object" && !Array.isArray(source.properties)
      ? { properties: structuredClone(source.properties as Record<string, unknown>) } : {}),
    ...(normalizeVariableValues(source.variables) ? { variables: normalizeVariableValues(source.variables) } : {}),
    folderId: asNullableString(source.folderId),
    ...layoutBlocks(source),
    ...(storedOverlayVisibility(source.visibility) ? { visibility: storedOverlayVisibility(source.visibility) } : {}),
  };
}

function layoutBlocks(source: { layoutSlot?: unknown; layoutContainer?: unknown; layoutSize?: unknown; canvasSlot?: unknown; renderTransform?: unknown }): Pick<SerializedActor, "layoutSlot" | "layoutContainer" | "layoutSize" | "canvasSlot" | "renderTransform"> {
  const renderTransform = normalizeRenderTransform(source.renderTransform);
  const canvasSlot = normalizeOverlayCanvasSlot(source.canvasSlot);
  return { ...normalizeOverlayLayoutBlocks(source), ...(canvasSlot ? { canvasSlot } : {}), ...(renderTransform ? { renderTransform } : {}) };
}

/**
 * Folders are editor metadata, so a malformed row is dropped rather than
 * repaired into a phantom group. Surviving rows get unique ids (a repeated id
 * never takes one a later folder owns, so its actors stay put), and parent
 * links that dangle or form a cycle fall back to the root so no folder can
 * become unreachable in the Outliner.
 */
function normalizeFolders(value: unknown): SerializedOutlinerFolder[] {
  if (!Array.isArray(value)) return [];
  const rows = value.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const source = entry as Record<string, unknown>;
    const id = asNullableString(source.id);
    const name = asNullableString(source.name);
    return id && name ? [{ id, name, parentFolderId: asNullableString(source.parentFolderId) }] : [];
  });
  const authored = new Set(rows.map((row) => row.id));
  const taken = new Set<string>();
  const folders: SerializedOutlinerFolder[] = [];
  for (const { id, name, parentFolderId } of rows) {
    let unique = id;
    let suffix = 2;
    while (taken.has(unique) || (unique !== id && authored.has(unique))) {
      unique = `${id}-${suffix}`;
      suffix += 1;
    }
    taken.add(unique);
    folders.push({ id: unique, name, parentFolderId });
  }

  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  return folders.map((folder) => {
    let parent = folder.parentFolderId;
    if (parent !== null && !byId.has(parent)) parent = null;
    // Walk up to the root; a loop means this link cannot stay.
    const seen = new Set<string>([folder.id]);
    let cursor = parent;
    while (cursor !== null) {
      if (seen.has(cursor)) {
        parent = null;
        break;
      }
      seen.add(cursor);
      cursor = byId.get(cursor)?.parentFolderId ?? null;
    }
    return parent === folder.parentFolderId ? folder : { ...folder, parentFolderId: parent };
  });
}

function withResolvedFolderIds(
  actors: SerializedActor[],
  folders: readonly SerializedOutlinerFolder[],
): SerializedActor[] {
  const known = new Set(folders.map((folder) => folder.id));
  return actors.map((actor) =>
    actor.folderId !== null && !known.has(actor.folderId)
      ? { ...actor, folderId: null }
      : actor,
  );
}

function normalizeEnvironmentSource(
  value: unknown,
  textureGuid: unknown,
): Pick<SceneSettings, "environmentSource" | "environmentTextureGuid"> {
  const environmentTextureGuid = asNullableString(textureGuid);
  const environmentSource = ENVIRONMENT_SOURCES.includes(value as EnvironmentSource)
    ? (value as EnvironmentSource)
    : environmentTextureGuid ? "texture" : "none";
  return { environmentSource, environmentTextureGuid };
}

/** The environment texture a scene draws with, or null when it uses none or its Skybox. */
export function sceneEnvironmentTextureGuid(
  settings: Pick<SceneSettings, "environmentTextureGuid"> & { environmentSource?: EnvironmentSource },
): string | null {
  // A source missing from unnormalized data follows the guid, as normalization does.
  return (settings.environmentSource ?? "texture") === "texture" ? settings.environmentTextureGuid : null;
}

function asNullableString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

/**
 * Actor ids are the runtime guids of a document's actors, and two live actors
 * never share a guid. A document that repeats one is rejected, never repaired.
 */
export function assertUniqueSceneActorIds(
  actors: readonly Pick<SerializedActor, "id" | "name">[],
  documentName: string,
): void {
  const names = new Map<string, string>();
  for (const actor of actors) {
    const first = names.get(actor.id);
    if (first !== undefined) {
      throw new Error(`"${documentName}" contains duplicate actor id "${actor.id}" (actors "${first}" and "${actor.name}"). ` +
        "Actor ids must be unique; give one of these actors a new id in the document file.");
    }
    names.set(actor.id, actor.name);
  }
}

/** A Camera Location: two finite numbers; anything else is the origin. */
export function normalizeCameraLocation2D(value: unknown): [number, number] {
  if (!Array.isArray(value)) return [0, 0];
  const [x, y] = value as unknown[];
  return [
    typeof x === "number" && Number.isFinite(x) ? x : 0,
    typeof y === "number" && Number.isFinite(y) ? y : 0,
  ];
}

/**
 * The Default Camera actor Play possesses at the start of the Scene, or null
 * when it is None, missing, or has no Camera component (Play then stays on the
 * Layer Camera).
 */
export function sceneDefaultCameraActor(scene: Pick<SerializedScene, "actors" | "settings">): SerializedActor | null {
  const id = scene.settings.defaultCameraActorId;
  if (!id) return null;
  const actor = scene.actors.find((entry) => entry.id === id);
  return actor && actorCameraComponent(actor) ? actor : null;
}

/**
 * The orange outline the 2D viewport draws: what the Layer Camera frames at
 * zoom 1 when it starts. A world Scene's is its Layer Camera Width × Height
 * centred on its Layer Camera Location, and none while it starts on a Default
 * Camera actor, because Play does not start on its Layer Camera. A Scene
 * Layer's is its canvas (`sceneLayerCanvasRect`: the project's design
 * resolution in `layer.context`, in design pixels, the drawn content's
 * bounds for Desired, none without content) moved by its Camera Location.
 * With `pixelMatched` (Pixel-Perfect Mode with Nearest Texture Filtering) a world Scene's is the design area its
 * Layer Camera frames at the whole ratio its Width × Height picks (`pixelMatchedDesignFrame`).
 */
export function sceneLayerCameraFrame(
  scene: Pick<SerializedScene, "actors" | "settings" | "overlayEditor">,
  layer?: {
    context?: SceneLayerCanvasContext;
    /** The project's Pixels per Unit, which a world Scene's pixel-matched frame converts with. */
    pixelsPerUnit?: number;
    contentBounds?: SceneLayerContentBounds | null;
    pixelMatched?: boolean;
  },
): { width: number; height: number; center: [number, number] } | null {
  const [x, y] = scene.settings.cameraLocation2D;
  if (scene.overlayEditor) {
    const canvas = sceneLayerCanvasRect(
      normalizeSceneLayerCanvasDesign(scene.settings.layerCanvas),
      layer?.context ?? { resolution: { ...SCENE_LAYER_FALLBACK_RESOLUTION } },
      layer?.contentBounds ?? null,
    );
    return canvas ? { width: canvas.width, height: canvas.height, center: [canvas.center[0] + x, canvas.center[1] + y] } : null;
  }
  if (sceneDefaultCameraActor(scene)) return null;
  if (layer?.pixelMatched && layer.context) {
    const design = layer.context.resolution;
    const fitted = sceneLayerFitToAspect(normalizeCameraBounds2D(scene.settings.cameraBounds2D), design.width / Math.max(1, design.height));
    const frame = pixelMatchedDesignFrame(fitted.height, { design, pixelsPerUnit: resolvePixelsPerUnit(layer.pixelsPerUnit) });
    return { width: frame.width, height: frame.height, center: [x, y] };
  }
  return { ...normalizeCameraBounds2D(scene.settings.cameraBounds2D), center: [x, y] };
}

/** The Camera component an actor is looked through: its first one. */
export function actorCameraComponent<T extends { classId: string }>(actor: { components: readonly T[] }): T | null {
  return actor.components.find((component) => component.classId === "CameraComponent") ?? null;
}

/** Keep authored fog safe for both document loading and live viewport edits. */
export function normalizeSceneFogSettings(
  value: unknown,
): Pick<SceneSettings, "fogMode" | "fogDensity" | "fogStart" | "fogEnd"> {
  const source = (value ?? {}) as Record<string, unknown>;
  const defaults = createDefaultSceneSettings();
  const finite = (value: unknown, fallback: number): number =>
    typeof value === "number" && Number.isFinite(value) ? value : fallback;
  let fogStart = finite(source.fogStart, defaults.fogStart);
  let fogEnd = finite(source.fogEnd, defaults.fogEnd);
  if (fogEnd <= fogStart) {
    // The relative increment stays representable for large authored distances.
    fogEnd = fogStart + Math.max(0.01 * UNITS_PER_METRE, Math.abs(fogStart) * Number.EPSILON);
    if (!Number.isFinite(fogEnd)) {
      fogStart = defaults.fogStart;
      fogEnd = defaults.fogEnd;
    }
  }
  return {
    fogMode:
      source.fogMode === "exponential" || source.fogMode === "exponentialSquared"
        ? source.fogMode
        : "linear",
    fogDensity: Math.max(0, finite(source.fogDensity, defaults.fogDensity)),
    fogStart,
    fogEnd,
  };
}

export function normalizeSceneSettings(
  value: unknown,
  viewportMode: ViewportMode = "3d",
): SceneSettings {
  const defaults = createDefaultSceneSettings(viewportMode);
  const source = (value ?? {}) as Record<string, unknown>;
  const grid = (source.grid ?? {}) as Record<string, unknown>;
  const physicsWorld: PhysicsWorldKind =
    source.physicsWorld === "2d" || source.physicsWorld === "3d"
      ? source.physicsWorld
      : defaults.physicsWorld;
  return {
    celShading: normalizeCelShadingOverrides(source.celShading),
    pixelArt: normalizePixelArtOverrides(source.pixelArt),
    water: normalizeWaterOverrides(source.water),
    shadowOverrides: normalizeShadowOverrides(source.shadowOverrides),
    effectsOverrides: normalizeRenderEffectsOverrides(source.effectsOverrides),
    environmentColor: asNumberTuple3(
      source.environmentColor,
      defaults.environmentColor,
    ),
    fogEnabled: source.fogEnabled === true,
    fogColor: asNumberTuple3(source.fogColor, defaults.fogColor),
    fogMatchesSky: source.fogMatchesSky !== false,
    ...normalizeSceneFogSettings(source),
    ...normalizeEnvironmentSource(source.environmentSource, source.environmentTextureGuid),
    environmentLighting: normalizeEnvironmentLightingOverrides(source.environmentLighting),
    defaultCameraActorId: asNullableString(source.defaultCameraActorId),
    gravity: asNumberTuple3(source.gravity, defaults.gravity),
    physicsWorld,
    grid: {
      snapEnabled: grid.snapEnabled === true,
      snapTranslate:
        typeof grid.snapTranslate === "number"
          ? grid.snapTranslate
          : defaults.grid.snapTranslate,
      snapRotateDeg:
        typeof grid.snapRotateDeg === "number"
          ? grid.snapRotateDeg
          : defaults.grid.snapRotateDeg,
      snapScale:
        typeof grid.snapScale === "number"
          ? grid.snapScale
          : defaults.grid.snapScale,
      tileSize:
        typeof grid.tileSize === "number" ? grid.tileSize : defaults.grid.tileSize,
      tileSubdivisions:
        typeof grid.tileSubdivisions === "number"
          ? Math.max(1, Math.round(grid.tileSubdivisions))
          : defaults.grid.tileSubdivisions,
      showGrid: grid.showGrid !== false,
    },
    cameraBounds2D: normalizeCameraBounds2D(source.cameraBounds2D as Record<string, unknown> | undefined),
    cameraLocation2D: normalizeCameraLocation2D(source.cameraLocation2D),
    showNavmesh: source.showNavmesh === true,
    postProcessStack: normalizeScenePostProcessStack(source.postProcessStack),
    sceneLayers: normalizeSceneLayerSpawnList(source.sceneLayers),
    ...(source.foliageGroups !== undefined ? { foliageGroups: normalizeFoliageGroups(source.foliageGroups) } : {}),
    ...(source.layerPhysicsEnabled !== undefined ? { layerPhysicsEnabled: source.layerPhysicsEnabled === true } : {}),
    ...(source.layerTickOnPause !== undefined ? { layerTickOnPause: source.layerTickOnPause === true } : {}),
    ...(source.layerCanvas !== undefined ? { layerCanvas: normalizeSceneLayerCanvasDesign(source.layerCanvas) } : {}),
  };
}

/**
 * Authored order is the array order; entries default to enabled. An entry's id
 * is its identity, so one without an id, or repeating an earlier entry's id, is
 * not a pass, as an entry without a material is not.
 */
export function normalizeScenePostProcessStack(
  value: unknown,
): Array<ScenePostProcessEntry & { id: string }> {
  if (!Array.isArray(value)) return [];
  const used = new Set<string>();
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const record = entry as Record<string, unknown>;
    const { id, materialGuid } = record;
    if (typeof materialGuid !== "string" || materialGuid === "") return [];
    if (typeof id !== "string" || !id.trim() || used.has(id)) return [];
    used.add(id);
    const parameters = normalizeMaterialParameterOverrides(record.parameters);
    return [{
      id,
      materialGuid,
      enabled: record.enabled !== false,
      ...(record.scalable === true ? { scalable: true } : {}),
      ...(Object.keys(parameters).length ? { parameters } : {}),
    }];
  });
}

/** Authored order is the array order; entries default to enabled. */
export function normalizeSceneLayerSpawnList(
  value: unknown,
): SceneLayerSpawnEntry[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const record = entry as Record<string, unknown>;
    const assetGuid = record.assetGuid;
    if (typeof assetGuid !== "string" || assetGuid === "") return [];
    const zRaw = record.zOrder;
    const zOrder =
      typeof zRaw === "number" && Number.isFinite(zRaw) ? Math.trunc(zRaw) : 0;
    return [{ assetGuid, zOrder, enabled: record.enabled !== false }];
  });
}

/** Coerce an unknown payload into a structurally valid scene document. */
export function normalizeScene(value: unknown): SerializedScene {
  const source = (value ?? {}) as Record<string, unknown>;
  const viewportMode: ViewportMode =
    source.viewportMode === "2d" ? "2d" : "3d";
  const folders = normalizeFolders(source.folders);
  const name = typeof source.name === "string" ? source.name : "Untitled";
  const rawActors: unknown[] = Array.isArray(source.actors) ? source.actors : [];
  // Authored ids first, so a repaired missing id never takes one a later actor owns.
  const takenIds = new Set(rawActors.flatMap((entry) => {
    const id = entry && typeof entry === "object" ? (entry as Record<string, unknown>).id : undefined;
    return typeof id === "string" ? [id] : [];
  }));
  const actors = rawActors.map((entry, index) => normalizeActor(entry, index, takenIds));
  assertUniqueSceneActorIds(actors, name);
  const script = normalizeEmbeddedScript(source.script);
  const timelineClips = normalizeTimelineClips(source.timelineClips);
  return {
    name,
    viewportMode,
    settings: normalizeSceneSettings(source.settings, viewportMode),
    actors: withResolvedFolderIds(actors, folders),
    folders,
    ...(script ? { script } : {}),
    ...(timelineClips ? { timelineClips } : {}),
  };
}

export function findActor(
  scene: SerializedScene,
  actorId: string,
): SerializedActor | undefined {
  return scene.actors.find((actor) => actor.id === actorId);
}

/** The actors plus every descendant of each, once each, in scene order. */
export function actorSubtrees(
  scene: SerializedScene,
  actorIds: Iterable<string>,
): SerializedActor[] {
  const childrenOf = new Map<string, string[]>();
  for (const { id, parentId } of scene.actors) {
    if (parentId === null) continue;
    const siblings = childrenOf.get(parentId);
    if (siblings) siblings.push(id);
    else childrenOf.set(parentId, [id]);
  }
  // A Set visits what is added to it while it is walked, and an attachment loop only once.
  const ids = new Set(actorIds);
  for (const id of ids) for (const child of childrenOf.get(id) ?? []) ids.add(child);
  return scene.actors.filter((actor) => ids.has(actor.id));
}

export function findFolder(
  scene: SerializedScene,
  folderId: string,
): SerializedOutlinerFolder | undefined {
  return scene.folders.find((folder) => folder.id === folderId);
}

/** Folder plus every descendant folder, in scene order. */
export function folderSubtree(
  scene: SerializedScene,
  folderId: string,
): SerializedOutlinerFolder[] {
  const ids = new Set<string>([folderId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const folder of scene.folders) {
      if (
        folder.parentFolderId !== null &&
        ids.has(folder.parentFolderId) &&
        !ids.has(folder.id)
      ) {
        ids.add(folder.id);
        grew = true;
      }
    }
  }
  return scene.folders.filter((folder) => ids.has(folder.id));
}

/** True when moving `folderId` under `parentFolderId` would create a cycle. */
export function wouldCreateFolderCycle(
  scene: SerializedScene,
  folderId: string,
  parentFolderId: string | null,
): boolean {
  if (parentFolderId === null) return false;
  if (parentFolderId === folderId) return true;
  return folderSubtree(scene, folderId).some(
    (folder) => folder.id === parentFolderId,
  );
}

export function nextFolderId(scene: SerializedScene): string {
  let index = 1;
  while (scene.folders.some((folder) => folder.id === `folder-${index}`)) {
    index += 1;
  }
  return `folder-${index}`;
}

/** True when moving `actorId` under `parentId` would create a cycle. */
export function wouldCreateCycle(
  scene: SerializedScene,
  actorId: string,
  parentId: string | null,
): boolean {
  if (parentId === null) return false;
  const byId = new Map(scene.actors.map((actor) => [actor.id, actor]));
  let cursor: string | null = parentId;
  const seen = new Set<string>();
  while (cursor !== null) {
    if (cursor === actorId) return true;
    // A loop above the new parent never ends at the root, so refuse the move.
    if (seen.has(cursor)) return true;
    seen.add(cursor);
    cursor = byId.get(cursor)?.parentId ?? null;
  }
  return false;
}

/** True when moving `componentId` under `parentId` would create a cycle. */
export function wouldCreateComponentCycle(
  components: readonly SerializedComponent[],
  componentId: string,
  parentId: string | null,
): boolean {
  if (!parentId) return false;
  const byId = new Map(components.map((component) => [component.id, component]));
  let cursor: string | null = parentId;
  const seen = new Set<string>();
  while (cursor !== null) {
    if (cursor === componentId) return true;
    if (seen.has(cursor)) return true;
    seen.add(cursor);
    cursor = byId.get(cursor)?.parentId ?? null;
  }
  return false;
}
import { parseAreaRectLightProperties } from "./area-rect-light";
import { LIGHT_2D_CLASS_ID, parseLight2DProperties } from "./light-2d";
import { parseFogVolumeProperties } from "./fog-volume";
import { parseDecalProperties } from "./decal";
import { parseReflectionProbeProperties } from "./reflection-probe";
import { parseOutlineProperties } from "./outline-component";
import { parseDeformerProperties } from "./deformer-component";
import { parseSpringArmProperties, SPRING_ARM_COMPONENT_CLASS_ID } from "./spring-arm-component";
import { parseCableProperties } from "./cable-component";
import { MIRROR_CLASS_ID, parseMirrorProperties } from "./mirror";
import { PORTAL_CLASS_ID, parsePortalProperties } from "./portal";
