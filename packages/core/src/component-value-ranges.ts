import { AREA_RECT_LIGHT_CLASS_ID, AREA_RECT_LIGHT_RANGES } from "./area-rect-light";
import { MIRROR_CLASS_ID, MIRROR_RANGES } from "./mirror";
import { PORTAL_CLASS_ID, PORTAL_RANGES } from "./portal";
import { CABLE_RANGES } from "./cable-component";
import { componentPropertyTable } from "./component-property-table";
import { DECAL_CLASS_ID, DECAL_RANGES } from "./decal";
import { DEFORMER_COMPONENT_CLASS_ID, DEFORMER_RANGES } from "./deformer-component";
import { FOG_VOLUME_RANGES } from "./fog-volume";
import { LAYER_COMPONENT_CLASS_ID, LAYER_COMPONENT_RANGES } from "./layer-component";
import { LIGHT_2D_CLASS_ID, LIGHT_2D_RANGES } from "./light-2d";
import { OUTLINE_RANGES } from "./outline-component";
import { CAMERA_FIELD_OF_VIEW_RANGE, CAMERA_LENS_RANGES } from "./project";
import { REFLECTION_PROBE_CLASS_ID, REFLECTION_PROBE_RANGES } from "./reflection-probe";
import { RENDER_TARGET_CAPTURE_RANGES } from "./render-target";
import { SCENE_STREAMING_RANGES } from "./scene-streaming";
import { SKYBOX_RANGES } from "./skybox";
import { SPRING_ARM_COMPONENT_CLASS_ID, SPRING_ARM_RANGES } from "./spring-arm-component";
import { TEXT_3D_RANGES } from "./text3d";
import { WATER_BODY_RANGES, WATER_BUOYANCY_RANGES } from "./water";
import { WATER_REMOVAL_RANGES } from "./water-removal";
import { UNITS_PER_METRE } from "./world-units";
import { MOVEMENT_RANGES } from "./movement";
import { RAGDOLL_RANGES } from "./ragdoll";
import { BACKGROUND_BLUR_RANGES } from "./background-blur";
import { JOYSTICK_2D_RANGES } from "./joystick2d";
import { OVERLAY_CONTAINER_RANGES } from "./overlay-containers";
import { OVERLAY_LAYOUT_CLASSES, OVERLAY_LAYOUT_RANGES } from "./overlay-layout";
import { OVERLAY_PANEL_BOX_RANGES } from "./overlay-panel-boxes";
import { OVERLAY_OPACITY_RANGE, supportsOverlayOpacity, supportsOverlayVisualStyle, TINT_RANGE } from "./overlay-visual-style";
import { PAINTER_2D_RANGES } from "./painter2d";
import { OVERLAY_PANEL_MARGIN_RANGES } from "./scene-layer";
import { TEXT_2D_RANGES } from "./text2d";
import { TEXT_2D_APPEAR_RANGES } from "./text2d-appear";
import { UI_CONTROL_2D_CLASS_IDS, UI_CONTROL_2D_RANGES } from "./ui-controls2d";
import type { ValueRange } from "./value-range";

/** A Light's numbers, which the renderer reads. It draws no light at an Intensity of 0 or less, any above, and none at a Range of 0. */
export const LIGHT_RANGES = {
  intensity: { min: 0 },
  range: { min: 0.01 * UNITS_PER_METRE },
  innerAngle: { min: 0, max: 179 },
  outerAngle: { min: 1, max: 179 },
} as const satisfies Record<string, ValueRange>;
/** An Audio component's numbers, which the audio engine reads. */
export const AUDIO_COMPONENT_RANGES = { volume: { min: 0, max: 1 } } as const satisfies Record<string, ValueRange>;
/** The numbers of the navigation components. */
export const NAV_AGENT_RANGES = {
  radius: { min: 0.05 * UNITS_PER_METRE },
  height: { min: 0.1 * UNITS_PER_METRE },
  maxSpeed: { min: 0 },
  maxAcceleration: { min: 0 },
} as const satisfies Record<string, ValueRange>;
export const NAV_MESH_BLOCKER_RANGES = { cost: { min: 1.01 } } as const satisfies Record<string, ValueRange>;

/** The numbers of the components another package simulates. Physics draws a Friction or Restitution above 1, any Gravity Scale and any damping from 0 up. */
export const RIGID_BODY_RANGES = {
  mass: { min: 0.001 },
  linearDamping: { min: 0 },
  angularDamping: { min: 0 },
} as const satisfies Record<string, ValueRange>;
export const COLLIDER_RANGES = {
  friction: { min: 0 },
  restitution: { min: 0 },
} as const satisfies Record<string, ValueRange>;
export const PHYSICS_CONSTRAINT_RANGES = {
  minAngle: { min: -180, max: 180 },
  maxAngle: { min: -180, max: 180 },
  distance: { min: 0 },
} as const satisfies Record<string, ValueRange>;

const COMPONENT_VALUE_RANGES = componentPropertyTable<ValueRange>([
  ["CameraComponent", { fieldOfView: CAMERA_FIELD_OF_VIEW_RANGE, ...CAMERA_LENS_RANGES }],
  [PORTAL_CLASS_ID, PORTAL_RANGES],
  ["SceneStreamingComponent", SCENE_STREAMING_RANGES],
  [MIRROR_CLASS_ID, MIRROR_RANGES],
  [AREA_RECT_LIGHT_CLASS_ID, AREA_RECT_LIGHT_RANGES],
  ["RenderTargetCaptureComponent", RENDER_TARGET_CAPTURE_RANGES],
  [SPRING_ARM_COMPONENT_CLASS_ID, SPRING_ARM_RANGES],
  ["CableComponent", CABLE_RANGES],
  ["LightComponent", LIGHT_RANGES],
  ["HemisphericFillLightComponent", { intensity: LIGHT_RANGES.intensity }],
  [LIGHT_2D_CLASS_ID, LIGHT_2D_RANGES],
  ["FogVolumeComponent", FOG_VOLUME_RANGES],
  [DECAL_CLASS_ID, DECAL_RANGES],
  [REFLECTION_PROBE_CLASS_ID, REFLECTION_PROBE_RANGES],
  ["OutlineComponent", OUTLINE_RANGES],
  [DEFORMER_COMPONENT_CLASS_ID, DEFORMER_RANGES],
  ["SkyboxComponent", SKYBOX_RANGES],
  ["Text3DComponent", TEXT_3D_RANGES],
  [LAYER_COMPONENT_CLASS_ID, LAYER_COMPONENT_RANGES],
  ...["GlobalWaterVolumeComponent", "WaterOceanComponent", "WaterLakeComponent", "WaterRiverComponent", "WaterPuddleComponent"].map((classId) => [classId, WATER_BODY_RANGES] as const),
  ["WaterRemovalVolumeComponent", WATER_REMOVAL_RANGES],
  ["WaterBuoyancyComponent", WATER_BUOYANCY_RANGES],
  ["AudioComponent", AUDIO_COMPONENT_RANGES],
  ["NavAgentComponent", NAV_AGENT_RANGES],
  ["NavMeshBlockerComponent", NAV_MESH_BLOCKER_RANGES],
  ["RigidBodyComponent", RIGID_BODY_RANGES],
  ["ColliderComponent", COLLIDER_RANGES],
  ["PhysicsConstraintComponent", PHYSICS_CONSTRAINT_RANGES],
  ["RagdollComponent", RAGDOLL_RANGES],
  ["MovementComponent", MOVEMENT_RANGES],
  ...OVERLAY_LAYOUT_CLASSES.map((classId) => [classId, { ...OVERLAY_LAYOUT_RANGES, ...OVERLAY_CONTAINER_RANGES, ...OVERLAY_PANEL_BOX_RANGES }] as const),
  ...UI_CONTROL_2D_CLASS_IDS.map((classId) => [classId, UI_CONTROL_2D_RANGES] as const),
  ["2DTextComponent", TEXT_2D_RANGES],
  ["2DRichTextComponent", { ...TEXT_2D_RANGES, ...TEXT_2D_APPEAR_RANGES }],
  ["2DPanelComponent", OVERLAY_PANEL_MARGIN_RANGES],
  ["2DPainterComponent", PAINTER_2D_RANGES],
  ["2DJoystickComponent", JOYSTICK_2D_RANGES],
  ["2DBackgroundBlurComponent", BACKGROUND_BLUR_RANGES],
]);

/** The range a write to a component's property is held to while the game runs, on each axis of a size, if it has one. */
export function componentValueRange(classId: string, propertyKey: string): ValueRange | undefined {
  if (propertyKey === "opacity" && supportsOverlayOpacity(classId)) return OVERLAY_OPACITY_RANGE;
  if (propertyKey === "tint" && (classId === "SpriteComponent" || supportsOverlayVisualStyle(classId))) return TINT_RANGE;
  return COMPONENT_VALUE_RANGES.get(classId)?.get(propertyKey);
}
