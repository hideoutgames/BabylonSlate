import {
  cameraProjectionMode, defaultCastShadows, isFocusTargetClass, OVERLAY_SIZE_BOX_CLASS_ID, OVERLAY_SIZE_BOX_KEYS, OVERLAY_SIZE_BOX_RATIO_KEYS, OVERLAY_WRAP_BOX_CLASS_ID,
  parseFocusTargetProperties, parseLayerComponentProperties, supportsOverlayOpacity, supportsOverlayVisualStyle,
} from "@haptic/core";
import { engineScriptApiFor } from "@haptic/object-model";
import { DEFAULT_CAMERA_FAR_CLIP, DEFAULT_CAMERA_NEAR_CLIP, DEFAULT_LIGHT_RANGE } from "@haptic/core";
import { OVERLAY_CONTAINER_CLASSES, parseOverlayContainerProperties, isUIControl2DClass, parseUIControl2DProperties } from "@haptic/core";
import { normalizeWaterBody, normalizeWaterBuoyancy, normalizeWaterRemoval, waterKindForClass } from "@haptic/core";
import { isOverlayLayoutClass, OVERLAY_NAMED_SLOT_CLASS_ID, OVERLAY_NAMED_SLOT_DEFAULT_NAME, overlayPanelBoxAuthoringProperties, parseOverlayLayoutProperties } from "@haptic/core";
import { DEFAULT_COLLISION_PRESET_ID } from "@haptic/core";
import { parseBackgroundBlurProperties } from "@haptic/core";
import type {
  PhysicsWorldKind,
  ViewportMode,
} from "@haptic/core";
import {
  DEFAULT_CAMERA_FIELD_OF_VIEW,
  DEFAULT_CAMERA_ORTHOGRAPHIC_SIZE,
  createSkyboxComponent,
  parseText3DProperties,
  parsePainter2DProperties,
  parseJoystick2DProperties,
  parseAreaRectLightProperties,
  parseFogVolumeProperties,
  parseDecalProperties,
  parseMirrorProperties,
  parsePortalProperties,
  PORTAL_CLASS_ID,
  parseReflectionProbeProperties,
  parseOutlineProperties,
  parseDeformerProperties,
  parseRagdollProperties,
  parseMovementProperties,
  parseSpringArmProperties,
  parseCableProperties,
  parseSplineProperties,
  createRichText2DComponent,
  createText2DComponent,
  createDefaultRenderTargetCaptureProperties,
  createDefaultLayerComponentProperties,
} from "@haptic/core";
import {
  parseColliderProperties,
  parseConstraintProperties,
  parseRigidBodyProperties,
} from "@haptic/physics/component-props";
import {
  DEFAULT_NAV_AGENT_PARAMS,
  defaultNavMeshBlockerComponentProperties,
  defaultNavMeshComponentProperties,
} from "@haptic/navigation/settings";
import { normalizeSceneStreamingProperties, normalizeSerializedFoliageProperties, normalizeSerializedLandscapeProperties, parseLight2DProperties } from "@haptic/core";

/** Canonical authorable fields shared by scene editing and final-state capture. */
export function defaultComponentAuthoringProperties(
  classId: string,
  physicsWorld: PhysicsWorldKind = "3d",
  viewportMode: ViewportMode = "3d",
): Record<string, unknown> {
  if (isUIControl2DClass(classId)) return { ...parseUIControl2DProperties(classId, {}) };
  const panelBox = overlayPanelBoxAuthoringProperties(classId);
  if (panelBox) return panelBox;
  // A Named Slot has only its Slot Name and Padding: it is always sized by its content.
  if (classId === OVERLAY_NAMED_SLOT_CLASS_ID) return { slotName: OVERLAY_NAMED_SLOT_DEFAULT_NAME, paddingLeft: 0, paddingTop: 0, paddingRight: 0, paddingBottom: 0 };
  if (isOverlayLayoutClass(classId)) return { ...parseOverlayLayoutProperties({}, classId), ...((OVERLAY_CONTAINER_CLASSES as readonly string[]).includes(classId) ? parseOverlayContainerProperties({}) : {}) };
  const waterKind = waterKindForClass(classId);
  if (waterKind) return { ...normalizeWaterBody({}, waterKind) };
  if (classId === "WaterBuoyancyComponent") return { ...normalizeWaterBuoyancy({}), mass: 1 };
  if (classId === "WaterRemovalVolumeComponent") return { ...normalizeWaterRemoval({}) };
  switch (classId) {
    case "SceneStreamingComponent":
      return { ...normalizeSceneStreamingProperties({}) };
    case "LandscapeComponent":
      return { ...normalizeSerializedLandscapeProperties({}) };
    case "FoliageComponent":
      return { ...normalizeSerializedFoliageProperties({}) };
    case "SaveGameComponent":
      return { saveTransform: true, persistDestruction: true, actorVariables: [], componentVariables: {} };
    case "MovementComponent":
      return { ...parseMovementProperties({}) };
    case "DynamicRuntimeMeshComponent":
      return { materialGuid: null, enableCollision: false, castShadows: true, receiveShadows: true, layer: 1, mask: 0xffffffff, overlapMask: 0, collisionPreset: DEFAULT_COLLISION_PRESET_ID };
    case "MeshComponent":
      return {
        meshKind: "box",
        assetGuid: null,
        collisionMode: "none",
        layer: 1,
        mask: 0xffffffff,
        overlapMask: 0,
        collisionPreset: DEFAULT_COLLISION_PRESET_ID,
      };
    case "SpriteComponent":
      return { assetGuid: null, sortingLayer: "Default", orderInLayer: 0, shadingMode: "2d", tint: [1, 1, 1, 1], flipX: false, flipY: false };
    case "TilemapComponent":
      return { assetGuid: null, sortingLayer: "Default", orderInLayer: 0, shadingMode: "2d" };
    case "AnimationGraphComponent":
      return { graphGuid: null };
    case "BehaviourTreeComponent":
      return { treeGuid: null, blackboardGuid: null };
    case "CodeComponent":
      return { codeGuid: null };
    case "NavAgentComponent":
      return { ...DEFAULT_NAV_AGENT_PARAMS };
    case "NavMeshComponent":
      // A new NavMesh lies on its Scene's physics plane; from then on only its own Plane setting decides.
      return { ...defaultNavMeshComponentProperties(), plane: physicsWorld === "2d" ? "xy" : "xz" };
    case "NavMeshBlockerComponent":
      return { ...defaultNavMeshBlockerComponentProperties() };
    case "BlockingVolumeComponent":
      return {};
    case "CameraComponent":
      return {
        fieldOfView: DEFAULT_CAMERA_FIELD_OF_VIEW,
        orthographicSize: DEFAULT_CAMERA_ORTHOGRAPHIC_SIZE,
        projectionMode: cameraProjectionMode(viewportMode, undefined),
        nearClip: DEFAULT_CAMERA_NEAR_CLIP,
        farClip: DEFAULT_CAMERA_FAR_CLIP,
        attemptPossessViewTarget: false,
      };
    case "LightComponent":
      return {
        intensity: 1,
        color: [1, 1, 1],
        lightKind: "point",
        range: DEFAULT_LIGHT_RANGE,
        outerAngle: 45,
        innerAngle: 30,
        enabled: true,
        castShadows: false,
      };
    case "AreaRectLightComponent":
      return { ...parseAreaRectLightProperties({}) };
    case "RenderTargetCaptureComponent":
      return { ...createDefaultRenderTargetCaptureProperties() };
    case "LayerComponent":
      return createDefaultLayerComponentProperties();
    case "FogVolumeComponent":
      return { ...parseFogVolumeProperties({}) };
    case "DecalComponent":
      return { ...parseDecalProperties({}) };
    case PORTAL_CLASS_ID:
      return { ...parsePortalProperties({}) };
    case "MirrorComponent":
      return { ...parseMirrorProperties({}) };
    case "ReflectionProbeComponent":
      return { ...parseReflectionProbeProperties({}) };
    case "OutlineComponent":
      return { ...parseOutlineProperties({}) };
    case "DeformerComponent":
      return { ...parseDeformerProperties({}) };
    case "SpringArmComponent":
      return { ...parseSpringArmProperties({}) };
    case "CableComponent":
      return { ...parseCableProperties({}) };
    case "SplineComponent":
      return { ...parseSplineProperties({}) };
    case "HemisphericFillLightComponent":
      return {
        intensity: 0.9,
        color: [1, 1, 1],
        groundColor: [0, 0, 0],
        enabled: true,
      };
    case "Light2DComponent":
      return { ...parseLight2DProperties({}) };
    case "SkyboxComponent":
      return createSkyboxComponent("").properties;
    case "Text3DComponent":
      return { ...parseText3DProperties({}) };
    case "AudioComponent":
      return {
        audioAssetGuid: null,
        playOnStart: true,
        loop: false,
        volume: 1,
      };
    case "ParticleComponent":
      return {
        particleSystemGuid: null,
        playOnStart: true,
        retrigger: "overlap",
        sortingLayer: "Default",
        orderInLayer: 0,
        parameterOverrides: {},
      };
    case "2DJoystickComponent": return { ...parseJoystick2DProperties({}) };
    case "2DPainterComponent": return { ...parsePainter2DProperties({}) };
    case "2DButtonComponent":
      return {
        hitTest: "block", enabled: true, normalMaterialGuid: null, hoveredMaterialGuid: null, pressedMaterialGuid: null, disabledMaterialGuid: null, focusedMaterialGuid: null,
        focusEnabled: true, focusInitial: false, focusUp: null, focusDown: null, focusLeft: null, focusRight: null,
      };
    case "2DFocusTargetComponent":
      return { focusEnabled: true, focusInitial: false, focusUp: null, focusDown: null, focusLeft: null, focusRight: null };
    case "2DMaterialComponent":
      return { materialGuid: null, hitTest: "ignore" };
    case "2DTextureComponent":
      return { textureGuid: null, hitTest: "ignore" };
    case "2DPostProcessingPanelComponent":
      return { enabled: true, materialGuid: null };
    case "2DBackgroundBlurComponent":
      return { ...parseBackgroundBlurProperties({}), hitTest: "ignore" };
    case "2DPanelComponent":
      return {
        source: "texture",
        textureGuid: null,
        materialGuid: null,
        marginLeft: 0,
        marginRight: 0,
        marginTop: 0,
        marginBottom: 0,
        hitTest: "ignore",
      };
    case "2DTextComponent":
      return { ...createText2DComponent("text").properties };
    case "2DRichTextComponent":
      return { ...createRichText2DComponent("rich").properties };
    case "RigidBodyComponent": {
      // The axis locks stay unset (off) until the user turns one on.
      const { motionType, mass, linearDamping, angularDamping, gravityScale } = parseRigidBodyProperties({});
      return { motionType, mass, linearDamping, angularDamping, gravityScale };
    }
    case "ColliderComponent": {
      const { blocks, affectsNavigation, ...defaults } = parseColliderProperties({}, physicsWorld);
      // New colliders use the project's Default Collision Preset; a missing key (older documents) is Custom.
      // Blocks and Affects Navigation are 2D only.
      return { ...defaults, ...(physicsWorld === "2d" ? { blocks, affectsNavigation } : {}), collisionPreset: DEFAULT_COLLISION_PRESET_ID };
    }
    case "PhysicsConstraintComponent":
      return { ...parseConstraintProperties({}, physicsWorld) };
    case "RagdollComponent":
      return { ...parseRagdollProperties({}), collisionPreset: DEFAULT_COLLISION_PRESET_ID };
    default:
      return {};
  }
}

/**
 * What an engine component holds where the editor's defaults leave a property unset, and what it reports of itself before
 * its first tick: the values the engine itself takes for them.
 */
function unsetComponentValues(classId: string): Record<string, unknown> {
  switch (classId) {
    case "MeshComponent":
      return { castShadows: defaultCastShadows(classId), receiveShadows: true, materialGuid: null };
    case "LightComponent":
      return { shadowPriority: 0 };
    case "LayerComponent":
      return { ...parseLayerComponentProperties({}) };
    case "RigidBodyComponent":
      return { lockPositionX: false, lockPositionY: false, lockPositionZ: false, lockRotationX: false, lockRotationY: false, lockRotationZ: false };
    case "MovementComponent":
      return { velocity: { x: 0, y: 0, z: 0 }, speed: 0, isGrounded: false, isInAir: true, isMoving: false };
    case "RagdollComponent":
      return { status: "disabled" };
    // An optional size that is off reads as scripts turn one off: negative, or an aspect ratio of 0.
    case OVERLAY_SIZE_BOX_CLASS_ID:
      return Object.fromEntries([...OVERLAY_SIZE_BOX_KEYS.map((key) => [key, -1]), ...OVERLAY_SIZE_BOX_RATIO_KEYS.map((key) => [key, 0])]);
    case OVERLAY_WRAP_BOX_CLASS_ID:
      return { wrapSize: -1 };
    case "2DButtonComponent":
      return { hovered: false, pressed: false };
    default:
      return {};
  }
}

const variableDefaults = new Map<string, ReadonlyMap<string, unknown>>();

/** Every variable an engine component's Get nodes list (`engineScriptApiFor`), by property key, as a new component has it. */
function componentVariableDefaults(classId: string, world: PhysicsWorldKind, viewportMode: ViewportMode): ReadonlyMap<string, unknown> {
  const key = `${classId}|${world}|${viewportMode}`;
  let defaults = variableDefaults.get(key);
  if (!defaults) {
    const values: Record<string, unknown> = {
      ...(isFocusTargetClass(classId) ? { ...parseFocusTargetProperties({}), focused: false } : {}),
      ...(supportsOverlayOpacity(classId) ? { opacity: 1 } : {}),
      ...(supportsOverlayVisualStyle(classId) ? { tint: [1, 1, 1, 1] } : {}),
      ...unsetComponentValues(classId),
      ...defaultComponentAuthoringProperties(classId, world, viewportMode),
    };
    defaults = new Map((engineScriptApiFor(classId)?.variables ?? []).flatMap(({ propertyKey }) =>
      values[propertyKey] === undefined ? [] : [[propertyKey, values[propertyKey]] as const]));
    variableDefaults.set(key, defaults);
  }
  return defaults;
}

/**
 * The value a script reads of an engine component's variable that nothing has set: its class default, as the editor's Add
 * Component gives it. The component stores nothing, and the engine falls back to the same value. Undefined for a name its
 * Get nodes do not list. An array or vector is the reader's own.
 */
export function componentVariableDefault(classId: string, propertyKey: string, world: PhysicsWorldKind, viewportMode: ViewportMode = world): unknown {
  const value = componentVariableDefaults(classId, world, viewportMode).get(propertyKey);
  if (Array.isArray(value)) return [...value];
  return value !== null && typeof value === "object" ? { ...value } : value;
}
