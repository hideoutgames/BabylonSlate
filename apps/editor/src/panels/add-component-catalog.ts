import { modelStartsWithCollision } from "@haptic/assets";
import { defaultActorClassForComponent, ENGINE_COMPONENT_DESCRIPTORS, movementColliderCandidates, CODE_ASSET_TYPE, CODE_COMPONENT_CLASS_ID, CODE_COMPONENT_CODE_PROPERTY, isClassAssetType } from "@haptic/core";
import type { PhysicsWorldKind, SerializedComponent, SerializedScene, ViewportMode } from "@haptic/core";
import { defaultComponentAuthoringProperties } from "@haptic/runtime/component-authoring";
import { humanizePropertyLabel, walkAncestry } from "@haptic/editor-kit";
import { isLockedEngineClassId, isSceneLayerAllowedComponent, isSceneLayerExclusiveComponent } from "@haptic/object-model";
import {
  classIdFromClassAsset,
  classParentLookup,
} from "../lib/class-asset-lookup";
import { fittedColliderShape } from "../lib/fitted-collider";
import { UI_ELEMENTS, uiGroupLabel } from "../lib/ui-palette";

export type AddComponentItem = {
  id: string;
  classId: string;
  ancestry?: string[];
  label: string;
  description: string;
  category: string;
  properties?: Record<string, unknown>;
};

export type AddComponentSelection = {
  classId: string;
  properties?: Record<string, unknown>;
  /** A project component class's ancestry, nearest first. */
  ancestry?: string[];
};

function engineComponent(
  id: string,
  label: string,
  description: string,
  category: string,
): AddComponentItem {
  return { id, classId: id, label, description, category };
}

export const ADDABLE_COMPONENT_CLASSES: readonly AddComponentItem[] = [
  engineComponent("SaveGameComponent", "Save Game", "Save selected actor transforms and script variables at checkpoints", "General"),
  engineComponent(
    "MovementComponent",
    "Movement",
    "Actor movement, jumping, and air control driven by graph calls",
    "General",
  ),
  engineComponent(
    "SplineComponent",
    "Spline",
    "Editable 3D path with smooth curves and optional closed loops",
    "General",
  ),
  engineComponent(
    "MeshComponent",
    "Mesh",
    "Primitive or Model asset",
    "Rendering",
  ),
  engineComponent("SpriteComponent", "Sprite", "2D sprite quad", "Rendering"),
  engineComponent("DynamicRuntimeMeshComponent", "Dynamic Runtime Mesh", "Create and update mesh geometry from component functions during Play", "Rendering"),
  engineComponent(
    "TilemapComponent",
    "Tilemap",
    "Chunked 2D tilemap",
    "Rendering",
  ),
  engineComponent(
    "AnimationGraphComponent",
    "Animation Graph",
    "Worker-evaluated clip state machine",
    "Animation",
  ),
  engineComponent(
    "BehaviourTreeComponent",
    "Behaviour Tree",
    "Worker-evaluated behaviour tree",
    "AI",
  ),
  engineComponent("CodeComponent", "Code", "Runs a Code asset's Actor Component class on the actor", "Scripting"),
  engineComponent(
    "NavAgentComponent",
    "Nav Agent",
    "Crowd agent on the baked navmesh",
    "AI",
  ),
  engineComponent("LightComponent", "Light", "Scene light", "Rendering"),
  engineComponent("AreaRectLightComponent", "Rectangular Area Light", "Unshadowed rectangular emitter; illuminates through walls", "Rendering"),
  engineComponent("FogVolumeComponent", "Fog Volume", "Local box or sphere of volumetric fog with soft edges", "Rendering"),
  engineComponent("DecalComponent", "Decal", "Projects a texture onto underlying world geometry inside a box volume", "Rendering"),
  engineComponent("MirrorComponent", "Mirror", "Flat surface showing the scene reflected from the current view", "Rendering"),
  engineComponent("PortalComponent", "Portal", "Opening that shows, and leads to, another Portal", "Rendering"),
  engineComponent("ReflectionProbeComponent", "Reflection Probe", "Captures static surroundings so surfaces inside its box reflect them", "Rendering"),
  engineComponent("OutlineComponent", "Outline", "Actor silhouette with independent color, width and visibility", "Rendering"),
  engineComponent("DeformerComponent", "Deformer", "Runtime lattice deformation of a mesh or model after material offsets", "Rendering"),
  engineComponent(
    "HemisphericFillLightComponent",
    "Hemispheric Fill Light",
    "Sky and ground fill lighting",
    "Rendering",
  ),
  engineComponent("Light2DComponent", "2D Light", "Lights 2D Sprites and Tilemaps; Point or Global", "Rendering"),
  engineComponent(
    "SkyboxComponent",
    "Skybox",
    "Cubemap sky surrounding the scene",
    "Rendering",
  ),
  engineComponent(
    "Text3DComponent",
    "3D Text",
    "Flat, unlit world-space text",
    "Rendering",
  ),
  engineComponent("LayerComponent", "Layer Component", "Shows a Scene Layer Actor or Scene Layer in the world or on screen", "Rendering"),
  engineComponent("CameraComponent", "Camera", "Scene camera", "Camera"),
  engineComponent("RenderTargetCaptureComponent", "Render Target Capture", "Captures a selected render pass into a Render Target", "Camera"),
  engineComponent(
    "SpringArmComponent",
    "Spring Arm",
    "Holds child components at the end of an arm with optional location and rotation lag",
    "Camera",
  ),
  engineComponent(
    "AudioComponent",
    "Audio",
    "Plays an Audio asset",
    "Audio",
  ),
  engineComponent(
    "ParticleComponent",
    "Particle",
    "Plays a Particle System",
    "Particles",
  ),
  engineComponent("GlobalWaterVolumeComponent", "Global Water Volume", "Horizon-wide water with camera-adaptive detail", "Water"),
  engineComponent("WaterOceanComponent", "Water Ocean", "Resizable rectangular water with broad waves", "Water"),
  engineComponent("WaterLakeComponent", "Water Lake", "Bounded water with gentle waves", "Water"),
  engineComponent("WaterRiverComponent", "Water River", "Path-shaped water with a flowing current", "Water"),
  engineComponent("WaterPuddleComponent", "Water Puddle", "Shallow water with small ripples", "Water"),
  engineComponent("WaterRemovalVolumeComponent", "Water Removal Volume", "Removes water inside a box, sphere, cylinder or capsule", "Water"),
  engineComponent("WaterBuoyancyComponent", "Water Buoyancy", "Float with waves and respond to physics impacts", "Water"),
  // The 2D elements, in taxonomy order, each in its home group (`ui-palette.ts`).
  ...UI_ELEMENTS.flatMap((entry) =>
    entry.placeOnly ? [] : [engineComponent(entry.key, entry.title, entry.description, uiGroupLabel(entry.group))]),
  engineComponent(
    "RigidBodyComponent",
    "Rigid Body",
    "Physics body",
    "Physics",
  ),
  engineComponent("CableComponent", "Cable", "Simulated cable with optional scene collision", "Physics"),
  engineComponent(
    "ColliderComponent",
    "Collider",
    "Physics collider",
    "Physics",
  ),
  engineComponent(
    "PhysicsConstraintComponent",
    "Physics Constraint",
    "Connect two physics actors with a fixed, ball socket, hinge, or distance joint",
    "Physics",
  ),
  engineComponent(
    "RagdollComponent",
    "Ragdoll",
    "Simulate a Model skeleton from its current animation pose (3D)",
    "Physics",
  ),
];

/** 2D elements that start with Size to Content on when placed or added; Textures, Materials, blurs and Post-Processing Panels do not. */
const SIZED_TO_CONTENT_WHEN_NEW: ReadonlySet<string> = new Set(["2DButtonComponent", "2DPanelComponent"]);

export function defaultPropertiesFor(
  classId: string,
  physicsWorld: PhysicsWorldKind = "3d",
  viewportMode: ViewportMode = "3d",
  siblings: readonly SerializedComponent[] = [],
  /** The component the new one goes under; null: the actor itself. */
  parentId: string | null = null,
): Record<string, unknown> {
  const defaults = defaultComponentAuthoringProperties(classId, physicsWorld, viewportMode);
  // A new 2D Button or 2D Panel sizes itself to what it holds (it keeps its own size while it holds nothing).
  if (SIZED_TO_CONTENT_WHEN_NEW.has(classId)) return { ...defaults, layoutContainer: { sizeToContent: true } };
  if (classId === "DeformerComponent") {
    // Target the first sibling Mesh and apply at once, so the viewport cage edits and previews it.
    // Zero offsets leave the mesh unchanged until a control moves.
    const mesh = siblings.find((component) => component.classId === "MeshComponent");
    return mesh ? { ...defaults, targetMeshComponentId: mesh.id, enabled: true } : defaults;
  }
  if (classId === "MovementComponent") {
    // The actor's one capsule Collider is its capsule: a character whose origin is at its feet stands on them.
    const capsules = movementColliderCandidates(siblings);
    return capsules.length === 1 ? { ...defaults, colliderComponentId: capsules[0]!.id } : defaults;
  }
  if (classId !== "ColliderComponent") return defaults;
  const shape = defaults.shape as { kind: Parameters<typeof fittedColliderShape>[0] };
  return { ...defaults, shape: fittedColliderShape(shape.kind, siblings, parentId) ?? defaults.shape };
}

export function addableComponentsForHost(options: {
  overlay: boolean;
  physicsWorld?: PhysicsWorldKind;
}): AddComponentItem[] {
  return ADDABLE_COMPONENT_CLASSES.filter((entry) => {
    if ((options.overlay || options.physicsWorld === "2d") && entry.classId === "RagdollComponent") return false;
    if (options.overlay) {
      return isSceneLayerAllowedComponent(entry.classId);
    }
    return !isSceneLayerExclusiveComponent(entry.classId);
  });
}

/**
 * The project items (`projectAddComponentItems`) a host offers. A Scene Layer host leaves out, as for engine
 * components, an item whose component a layer denies: its bound class (a Water asset's Lake) or an engine ancestor
 * of its class (a subclass of a world-only component). A Scene keeps every item.
 */
export function addableProjectItemsForHost(
  items: readonly AddComponentItem[],
  options: { overlay: boolean; physicsWorld?: PhysicsWorldKind },
): AddComponentItem[] {
  if (!options.overlay && options.physicsWorld !== "2d") return [...items];
  // Mesh collision is 3D only, so a Model whose file carried collision starts without it here.
  const flat = items.map((item) => item.classId === "MeshComponent" && item.properties?.collisionMode
    ? { ...item, properties: { ...item.properties, collisionMode: "none" } }
    : item);
  if (!options.overlay) return flat;
  return flat.filter((item) => [item.classId, ...(item.ancestry ?? [])].every(isSceneLayerAllowedComponent));
}

const PROJECT_ASSET_BINDINGS: Record<
  string,
  { classId: string; property: string }
> = {
  Model: { classId: "MeshComponent", property: "assetGuid" },
  Audio: { classId: "AudioComponent", property: "audioAssetGuid" },
  ParticleSystem: { classId: "ParticleComponent", property: "particleSystemGuid" },
  Water: { classId: "WaterLakeComponent", property: "assetGuid" },
  Sprite: { classId: "SpriteComponent", property: "assetGuid" },
  Tilemap: { classId: "TilemapComponent", property: "assetGuid" },
  AnimationGraph3D: { classId: "AnimationGraphComponent", property: "graphGuid" },
  AnimationGraph2D: { classId: "AnimationGraphComponent", property: "graphGuid" },
  BehaviourTree: { classId: "BehaviourTreeComponent", property: "treeGuid" },
  // Only a Code asset whose class is an Actor Component binds (`projectAddComponentItems`).
  Code: { classId: CODE_COMPONENT_CLASS_ID, property: CODE_COMPONENT_CODE_PROPERTY },
};

const HIDDEN_COMPONENT_ANCESTORS = new Set([
  "NavMeshComponent",
  "NavMeshBlockerComponent",
  "BlockingVolumeComponent",
]);

const COMPONENT_GUID_PROPERTIES = [
  "assetGuid",
  "audioAssetGuid",
  "particleSystemGuid",
  "graphGuid",
  "treeGuid",
  "codeGuid",
  "fontAssetGuid",
  "textureGuid",
  "materialGuid",
] as const;

export type ProjectAddComponentAsset = {
  path?: string;
  header: {
    guid: string;
    name: string;
    type: string;
    parentClass?: string | null;
    payload?: Record<string, unknown>;
  };
};

export function projectAddComponentItems(
  assets: readonly ProjectAddComponentAsset[],
): AddComponentItem[] {
  const parentOf = classParentLookup(assets);
  const items: AddComponentItem[] = [];
  for (const asset of assets) {
    const type = asset.header.type;
    const binding = PROJECT_ASSET_BINDINGS[type];
    if (binding && type !== CODE_ASSET_TYPE) {
      items.push({
        id: `asset-${asset.header.guid}`,
        classId: binding.classId,
        label: asset.header.name,
        description: type,
        category: "Project",
        properties: {
          [binding.property]: asset.header.guid,
          ...(type === "Model" && modelStartsWithCollision(asset.header.payload) ? { collisionMode: "simple" } : {}),
        },
      });
      continue;
    }
    if (!isClassAssetType(type)) continue;
    const classId = classIdFromClassAsset(asset);
    if (isLockedEngineClassId(classId)) continue;
    const ancestry = walkAncestry(classId, parentOf);
    if (!ancestry.includes("ActorComponent")) continue;
    if (ancestry.includes("Actor")) continue;
    if (ancestry.some((id) => HIDDEN_COMPONENT_ANCESTORS.has(id))) continue;
    // An Actor Component Code asset adds both ways: as a Code Component bound to it, and as its own project
    // component class, like a Class.
    if (type === CODE_ASSET_TYPE && binding) {
      items.push({
        id: `asset-${asset.header.guid}`,
        classId: binding.classId,
        label: asset.header.name,
        description: "Code Component",
        category: "Project",
        properties: { [binding.property]: asset.header.guid },
      });
    }
    items.push({
      id: `class-${classId}`,
      classId,
      ancestry,
      label: asset.header.name,
      description: "Actor Component",
      category: "Project",
      properties: {},
    });
  }
  return items;
}

/** Where a class id's words part: before a capital, with `2D` and `3D` words of their own (`Light2DActor`, but `Level2Door`). */
const CLASS_ID_WORD_END = /\dD(?=[A-Z])|[a-z](?=\dD(?![a-z])|[A-Z])|\d(?=[A-Z])(?!D(?![a-z]))/g;

const ENGINE_COMPONENT_IDS: ReadonlySet<string> = new Set(ENGINE_COMPONENT_DESCRIPTORS.map((entry) => entry.classId));

/**
 * Class label a component shows until it is renamed. An engine component that Add Component leaves out reads as its
 * default Actor does without `Actor` (`NavMesh`), else as its class id does without `Component` (`Landscape`).
 */
export function componentTypeLabel(classId: string): string {
  return (
    ADDABLE_COMPONENT_CLASSES.find((entry) => entry.id === classId)?.label ??
    defaultActorClassForComponent(classId)?.title.replace(/ Actor$/, "") ??
    humanizePropertyLabel((ENGINE_COMPONENT_IDS.has(classId) ? classId.replace(/Component$/, "") : classId).replace(CLASS_ID_WORD_END, "$& "))
  );
}

/**
 * Renamable name plus the bracketed detail that follows it and is never part of
 * it: a renamed component's type label (`Title` and `(2D Rich Text)`), else the
 * type label with the component's asset (`Mesh` and `(mannequin)`).
 */
export function prefabComponentLabelParts(
  component: {
    classId: string;
    name?: string;
    properties?: Record<string, unknown>;
  },
  assetLabel?: (guid: string) => string | undefined,
): { name: string; detail?: string } {
  const typeLabel = componentTypeLabel(component.classId);
  if (isRenamedComponent(component)) return { name: component.name!.trim(), detail: `(${typeLabel})` };
  const guid = componentAssetGuid(component.properties);
  const asset = guid ? assetLabel?.(guid) : undefined;
  return {
    name: typeLabel,
    ...(asset ? { detail: `(${asset})` } : {}),
  };
}

export function prefabComponentLabel(
  component: {
    classId: string;
    name?: string;
    properties?: Record<string, unknown>;
  },
  assetLabel?: (guid: string) => string | undefined,
): string {
  const { name, detail } = prefabComponentLabelParts(component, assetLabel);
  return detail ? `${name} ${detail}` : name;
}

/**
 * The name scripts see for a component: Class variables, Get nodes and palette entries. A renamed component is its
 * bare name (`Head`), never the type its label adds; otherwise its type label with the asset detail
 * (`Mesh (mannequin)`).
 */
export function componentScriptName(
  component: {
    classId: string;
    name?: string;
    properties?: Record<string, unknown>;
  },
  assetLabel?: (guid: string) => string | undefined,
): string {
  const { name, detail } = prefabComponentLabelParts(component, assetLabel);
  return detail && !isRenamedComponent(component) ? `${name} ${detail}` : name;
}

/** Whether a component has a name of its own, not its class label. */
export function isRenamedComponent(component: { classId: string; name?: string }): boolean {
  const custom = component.name?.trim();
  return !!custom && custom !== componentTypeLabel(component.classId);
}

/** Stored name for a typed rename; the class label clears it back to the default. */
export function renamedComponentName(classId: string, typed: string): string | undefined {
  const name = typed.trim();
  return name && name !== componentTypeLabel(classId) ? name : undefined;
}

/** The asset a component shows in its label (a Mesh's Model, an Audio's sound), if any. */
export function componentAssetGuid(
  properties: Record<string, unknown> | undefined,
): string | null {
  if (!properties) return null;
  for (const key of COMPONENT_GUID_PROPERTIES) {
    const value = properties[key];
    if (typeof value === "string" && value.trim()) return value;
  }
  return null;
}

export function physicsWorldFromOpenDocuments(
  openDocuments: ReadonlyArray<{
    ref: { kind: string };
    content: unknown;
  }>,
): PhysicsWorldKind {
  // A world Scene sets the physics world; a Scene Layer (always 2D) decides
  // only when no Scene is open.
  const sceneDoc = openDocuments.find(
    (entry) => entry.ref.kind === "scene" && entry.content,
  );
  if (sceneDoc) {
    const settings = (sceneDoc.content as SerializedScene).settings;
    return settings?.physicsWorld === "2d" ? "2d" : "3d";
  }
  return openDocuments.some(
    (entry) => entry.ref.kind === "scene-layer" && entry.content,
  )
    ? "2d"
    : "3d";
}
