import { CODE_ASSET_TYPE, CODE_COMPONENT_CLASS_ID, CODE_COMPONENT_CODE_PROPERTY, isClassAssetType, UI_CONTROL_2D_CLASS_IDS, OVERLAY_LAYOUT_CLASSES } from "@haptic/core";
import type { PhysicsWorldKind, SerializedComponent, SerializedScene, ViewportMode } from "@haptic/core";
import { defaultComponentAuthoringProperties } from "@haptic/runtime/component-authoring";
import { humanizePropertyLabel, walkAncestry } from "@haptic/editor-kit";
import { isLockedEngineClassId, isSceneLayerAllowedComponent, isSceneLayerExclusiveComponent } from "@haptic/object-model";
import {
  classIdFromClassAsset,
  classParentLookup,
} from "../lib/class-asset-lookup";
import { fittedColliderShape } from "../lib/fitted-collider";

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
  ...UI_CONTROL_2D_CLASS_IDS.map(classId => engineComponent(classId, humanizePropertyLabel(classId.replace(/Component$/, "")), "Interactive SceneLayer control with configurable materials and textures", "Overlay")),
  ...OVERLAY_LAYOUT_CLASSES.map(classId => engineComponent(classId, humanizePropertyLabel(classId.replace(/Component$/, "")), "Nested SceneLayer layout", "Overlay")),
  engineComponent("2DJoystickComponent", "2D Joystick", "Touch joystick with configurable background and joystick materials", "Overlay"),
  engineComponent("2DPainterComponent", "2D Painter", "Draw shapes, paths, curves and masks with graph nodes", "Overlay"),
  engineComponent(
    "2DAnchorComponent",
    "2D Anchor",
    "Pins an overlay actor to a SceneLayer edge or center",
    "Overlay",
  ),
  engineComponent(
    "2DButtonComponent",
    "2D Button",
    "Pointer events and keyboard or gamepad focus navigation",
    "Overlay",
  ),
  engineComponent("2DFocusTargetComponent", "2D Focus Target", "Keyboard and gamepad focus for any overlay element", "Overlay"),
  engineComponent(
    "2DMaterialComponent",
    "2D Material",
    "Unlit plane shaded by a surface Material",
    "Overlay",
  ),
  engineComponent("2DBackgroundBlurComponent", "2D Background Blur", "Blurs what is drawn behind its rectangle", "Overlay"),
  engineComponent(
    "2DTextureComponent",
    "2D Texture",
    "Unlit plane shaded by a Texture",
    "Overlay",
  ),
  engineComponent(
    "2DTextComponent",
    "2D Text",
    "Overlay bitmap or MSDF text from a Font",
    "Overlay",
  ),
  engineComponent(
    "2DRichTextComponent",
    "2D Rich Text",
    "Overlay text with markup, images, and letter effects",
    "Overlay",
  ),
  engineComponent(
    "2DPanelComponent",
    "2D Panel",
    "Scalable 9-slice plane from a Texture or Material",
    "Overlay",
  ),
  engineComponent(
    "2DPostProcessingPanelComponent",
    "Post Processing Panel",
    "Runs a post-process Material over the actors inside its rectangle",
    "Overlay",
  ),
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

export function defaultPropertiesFor(
  classId: string,
  physicsWorld: PhysicsWorldKind = "3d",
  viewportMode: ViewportMode = "3d",
  siblings: readonly SerializedComponent[] = [],
): Record<string, unknown> {
  const defaults = defaultComponentAuthoringProperties(classId, physicsWorld, viewportMode);
  if (classId === "DeformerComponent") {
    // Target the first sibling Mesh and apply at once, so the viewport cage edits and previews it.
    // Zero offsets leave the mesh unchanged until a control moves.
    const mesh = siblings.find((component) => component.classId === "MeshComponent");
    return mesh ? { ...defaults, targetMeshComponentId: mesh.id, enabled: true } : defaults;
  }
  if (classId !== "ColliderComponent") return defaults;
  const shape = defaults.shape as { kind: Parameters<typeof fittedColliderShape>[0] };
  return { ...defaults, shape: fittedColliderShape(shape.kind, siblings) ?? defaults.shape };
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
        properties: { [binding.property]: asset.header.guid },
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

/** Class label a component shows until it is renamed. */
export function componentTypeLabel(classId: string): string {
  return (
    ADDABLE_COMPONENT_CLASSES.find((entry) => entry.id === classId)?.label ??
    humanizePropertyLabel(classId.replace(/([a-z0-9])([A-Z])/g, "$1 $2"))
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

function isRenamedComponent(component: { classId: string; name?: string }): boolean {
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
