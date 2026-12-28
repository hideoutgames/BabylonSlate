/**
 * The engine's default actor classes: one actor class per default actor kind, each hosting one engine component (its
 * primary component). Place Actors and Content Browser drops create these classes; scripts get every function,
 * variable and event of the component directly on the actor (generated wrappers, `engine-script-api.ts`). The one
 * table every consumer reads: the class registry, the script catalog, the editor's placement, labels and icons, and
 * the hand-written node families whose Target is a component (`componentTargetAccepts`).
 */
import { ENGINE_COMPONENT_DESCRIPTORS } from "./engine-components";

export interface DefaultActorClass {
  /** The actor class id: the component class id with `Component` replaced by `Actor`, except the kept ids below. */
  readonly classId: string;
  /** `SceneLayerActor` for a component only a Scene Layer holds, else `Actor`. */
  readonly parent: "Actor" | "SceneLayerActor";
  /** The engine component the actor hosts and forwards to. */
  readonly componentClassId: string;
  /** Title Case display name. */
  readonly title: string;
}

/** Default actor kinds, by primary component, in Place Actors order (world kinds, then 2D elements). */
const DEFAULT_ACTOR_COMPONENTS: readonly string[] = [
  "MeshComponent",
  "LightComponent",
  "HemisphericFillLightComponent",
  "Light2DComponent",
  "CameraComponent",
  "RenderTargetCaptureComponent",
  "SkyboxComponent",
  "FogVolumeComponent",
  "DecalComponent",
  "MirrorComponent",
  "PortalComponent",
  "ReflectionProbeComponent",
  "Text3DComponent",
  "CableComponent",
  "SceneStreamingComponent",
  "NavMeshComponent",
  "NavMeshBlockerComponent",
  "BlockingVolumeComponent",
  "AudioComponent",
  "ParticleComponent",
  "WaterOceanComponent",
  "WaterLakeComponent",
  "WaterRiverComponent",
  "WaterPuddleComponent",
  "GlobalWaterVolumeComponent",
  "WaterRemovalVolumeComponent",
  "SpriteComponent",
  "TilemapComponent",
  ...ENGINE_COMPONENT_DESCRIPTORS.flatMap((descriptor) => descriptor.placement === "overlay" ? [descriptor.classId] : []),
];

/** Classes that existed before this table under another id: they keep it. */
const KEPT_CLASS_IDS: Readonly<Record<string, string>> = {
  RenderTargetCaptureComponent: "RenderTargetCapture",
};

/** Titles the word split cannot give (`Light2D` reads `2D Light`, `NavMesh` stays one word). */
const TITLE_OVERRIDES: Readonly<Record<string, string>> = {
  Light2DComponent: "2D Light Actor",
  Text3DComponent: "3D Text Actor",
  NavMeshComponent: "NavMesh Actor",
  NavMeshBlockerComponent: "NavMesh Blocker Actor",
  RenderTargetCaptureComponent: "Render Target Capture",
  "2DPostProcessingPanelComponent": "Post-Processing Panel Actor",
};

/** `2DRangeSliderComponent` → `2D Range Slider Actor`. */
function derivedTitle(componentClassId: string): string {
  const stem = componentClassId.replace(/Component$/, "");
  const prefix = /^\d+D/.exec(stem)?.[0] ?? "";
  const words = stem.slice(prefix.length).replace(/([a-z0-9])([A-Z])/g, "$1 $2");
  return `${prefix ? `${prefix} ` : ""}${words} Actor`;
}

const OVERLAY_COMPONENTS: ReadonlySet<string> = new Set(
  ENGINE_COMPONENT_DESCRIPTORS.flatMap((descriptor) => descriptor.placement === "overlay" ? [descriptor.classId] : []),
);

export const ENGINE_DEFAULT_ACTOR_CLASSES: readonly DefaultActorClass[] = DEFAULT_ACTOR_COMPONENTS.map((componentClassId) => ({
  classId: KEPT_CLASS_IDS[componentClassId] ?? componentClassId.replace(/Component$/, "Actor"),
  parent: OVERLAY_COMPONENTS.has(componentClassId) ? "SceneLayerActor" : "Actor",
  componentClassId,
  title: TITLE_OVERRIDES[componentClassId] ?? derivedTitle(componentClassId),
}));

export const ENGINE_DEFAULT_ACTOR_CLASS_IDS: readonly string[] = ENGINE_DEFAULT_ACTOR_CLASSES.map((entry) => entry.classId);

const BY_CLASS = new Map(ENGINE_DEFAULT_ACTOR_CLASSES.map((entry) => [entry.classId, entry]));
const BY_COMPONENT = new Map(ENGINE_DEFAULT_ACTOR_CLASSES.map((entry) => [entry.componentClassId, entry]));

/** The default actor class row of `classId` (exact id, not a subclass), or undefined. */
export function defaultActorClass(classId: string | null | undefined): DefaultActorClass | undefined {
  return classId ? BY_CLASS.get(classId) : undefined;
}

/** The default actor class whose primary component is `componentClassId`, or undefined. */
export function defaultActorClassForComponent(componentClassId: string | null | undefined): DefaultActorClass | undefined {
  return componentClassId ? BY_COMPONENT.get(componentClassId) : undefined;
}

/** Whether `classId` is one of the default actor classes itself (a project subclass is not). */
export function isDefaultActorClassId(classId: string | null | undefined): boolean {
  return classId ? BY_CLASS.has(classId) : false;
}

/**
 * The class an actor placed by the editor gets: the default actor class of its primary component, else plain
 * `Actor`. On a Scene Layer (`overlay`) an actor class must descend from `SceneLayerActor`, so a world kind there
 * (a Mesh or Sprite on a layer) stays a plain `SceneLayerActor`.
 */
export function placedActorClassId(componentClassId: string | null | undefined, overlay: boolean): string {
  const entry = defaultActorClassForComponent(componentClassId);
  if (overlay) return entry?.parent === "SceneLayerActor" ? entry.classId : "SceneLayerActor";
  return entry?.parent === "Actor" ? entry.classId : "Actor";
}

/**
 * The class an actor of `classId` takes on a Scene Layer: plain `Actor` and the world default actor classes become
 * `SceneLayerActor` (a layer keeps only actors of that lineage); any other class is kept.
 */
export function sceneLayerActorClassId(classId: string): string {
  if (classId === "Actor") return "SceneLayerActor";
  return defaultActorClass(classId)?.parent === "Actor" ? "SceneLayerActor" : classId;
}

/**
 * The further object types a Target typed as `componentClassId` accepts: the default actor class that hosts it,
 * which the runtime resolves to its component. Empty for a component no default actor hosts.
 */
export function componentTargetAcceptedClassIds(componentClassId: string): readonly string[] {
  const entry = defaultActorClassForComponent(componentClassId);
  return entry ? [entry.classId] : [];
}
