import { isCustomEasingCurveRef } from "./easing";
import { LAYER_COMPONENT_BLEND_MODES, LAYER_COMPONENT_CLASS_ID, LAYER_COMPONENT_SPACES } from "./layer-component";
import { LIGHT_2D_CLASS_ID } from "./light-2d";
import { MIRROR_CLASS_ID, MIRROR_REFLECTS } from "./mirror";
import { isVirtualizedOverlayClass } from "./overlay-containers";
import { OVERLAY_LAYOUT_CLASSES } from "./overlay-layout";
import { OVERLAY_SCALE_BOX_STRETCH_DIRECTIONS, OVERLAY_SCALE_BOX_STRETCHES, OVERLAY_WRAP_BOX_ORIENTATIONS } from "./overlay-panel-boxes";
import { PARTICLE_RETRIGGER_MODES } from "./particle-settings";
import { SCENE_LAYER_HIT_TESTS, SCENE_LAYER_PANEL_SOURCES } from "./scene-layer";
import { RENDER_TARGET_CAPTURE_QUALITIES } from "./render-target";
import { SKYBOX_KINDS } from "./skybox";
import { SPRING_ARM_COMPONENT_CLASS_ID, SPRING_ARM_PROBE_CHANNELS } from "./spring-arm-component";
import { TEXT2D_ALIGNMENTS, TEXT2D_OVERFLOW_POLICIES, TEXT2D_RENDERERS, TEXT2D_VERTICAL_ALIGNMENTS } from "./text2d";
import { TEXT2D_APPEAR_SOUND_PLAYS, TEXT2D_APPEAR_STARTS, TEXT2D_APPEAR_TRANSITIONS } from "./text2d-appear";
import { TEXT3D_ALIGNMENTS } from "./text3d";
import { UI_CONTROL_2D_CLASS_IDS, UI_TEXT_INPUT_TYPES } from "./ui-controls2d";
import { UPDATE_RATES } from "./update-rate";

type Options = Readonly<Record<string, readonly string[]>>;

const HIT_TEST: Options = { hitTest: SCENE_LAYER_HIT_TESTS };
const SHADING: Options = { shadingMode: ["2d", "3d", "unlit"] };
const TEXT_2D: Options = {
  ...HIT_TEST, renderer: TEXT2D_RENDERERS, materialUv: ["text", "glyph"], alignment: TEXT2D_ALIGNMENTS,
  verticalAlignment: TEXT2D_VERTICAL_ALIGNMENTS, overflowPolicy: TEXT2D_OVERFLOW_POLICIES,
};

const COMPONENT_VALUE_OPTIONS: ReadonlyMap<string, Options> = new Map<string, Options>([
  ["MeshComponent", { meshKind: ["box", "sphere", "cylinder", "plane", "ground"], collisionMode: ["simple", "complex", "none"] }],
  ["SpriteComponent", SHADING],
  ["TilemapComponent", SHADING],
  ["CameraComponent", { projectionMode: ["perspective", "orthographic"] }],
  ["RenderTargetCaptureComponent", { quality: RENDER_TARGET_CAPTURE_QUALITIES, updateRate: UPDATE_RATES }],
  [SPRING_ARM_COMPONENT_CLASS_ID, { probeChannel: SPRING_ARM_PROBE_CHANNELS }],
  ["LightComponent", { lightKind: ["point", "spot", "directional"] }],
  [LIGHT_2D_CLASS_ID, { lightKind: ["point", "global"] }],
  ["FogVolumeComponent", { shape: ["box", "sphere"] }],
  [MIRROR_CLASS_ID, { reflects: MIRROR_REFLECTS, updateRate: UPDATE_RATES }],
  ["SkyboxComponent", { sky: SKYBOX_KINDS }],
  ["Text3DComponent", { alignment: TEXT3D_ALIGNMENTS }],
  [LAYER_COMPONENT_CLASS_ID, { space: LAYER_COMPONENT_SPACES, blendMode: LAYER_COMPONENT_BLEND_MODES, updateRate: UPDATE_RATES }],
  ["ParticleComponent", { retrigger: PARTICLE_RETRIGGER_MODES }],
  ["RigidBodyComponent", { motionType: ["static", "kinematic", "dynamic"] }],
  ["MovementComponent", { inputSpace: ["world", "actor"] }],
  ["PhysicsConstraintComponent", { kind: ["fixed", "ballSocket", "hinge", "distance"] }],
  ["NavMeshBlockerComponent", { kind: ["box", "cylinder"], area: ["unwalkable", "cost"] }],
  ...OVERLAY_LAYOUT_CLASSES.map((classId) => [classId, {
    widthMode: ["fixed", "content"], heightMode: ["fixed", "content"], orientation: OVERLAY_WRAP_BOX_ORIENTATIONS,
    scrollAxis: classId === "2DVirtualizedGridComponent" ? ["vertical"] : isVirtualizedOverlayClass(classId) ? ["vertical", "horizontal"] : ["vertical", "horizontal", "both"],
    stretch: OVERLAY_SCALE_BOX_STRETCHES, stretchDirection: OVERLAY_SCALE_BOX_STRETCH_DIRECTIONS,
  }] as const),
  ...UI_CONTROL_2D_CLASS_IDS.map((classId) => [classId, { orientation: ["horizontal", "vertical"], inputType: UI_TEXT_INPUT_TYPES }] as const),
  ["2DPainterComponent", { ...HIT_TEST, lineCap: ["butt", "round", "square"], lineJoin: ["miter", "round", "bevel"], fillRule: ["nonzero", "evenodd"] }],
  ["2DButtonComponent", HIT_TEST],
  ["2DMaterialComponent", HIT_TEST],
  ["2DTextureComponent", HIT_TEST],
  ["2DBackgroundBlurComponent", HIT_TEST],
  ["2DPanelComponent", { ...HIT_TEST, source: SCENE_LAYER_PANEL_SOURCES }],
  ["2DTextComponent", TEXT_2D],
  ["2DRichTextComponent", {
    ...TEXT_2D, appearStart: TEXT2D_APPEAR_STARTS, appearTransition: TEXT2D_APPEAR_TRANSITIONS, appearSoundPlay: TEXT2D_APPEAR_SOUND_PLAYS,
  }],
]);

/** The values a component's list property takes, in the order its Inspector row lists them; undefined for any other property. */
export function componentValueOptions(classId: string, propertyKey: string): readonly string[] | undefined {
  const options = COMPONENT_VALUE_OPTIONS.get(classId);
  return options && Object.hasOwn(options, propertyKey) ? options[propertyKey] : undefined;
}

/** Whether a list property takes `value`: one of its options, for an Appear Transition a project's own easing curve, and an Input Space in any case. */
export function isComponentValueOption(options: readonly string[], propertyKey: string, value: unknown): boolean {
  return options.includes(value as string) || (propertyKey === "appearTransition" && isCustomEasingCurveRef(value)) ||
    (propertyKey === "inputSpace" && typeof value === "string" && options.includes(value.trim().toLowerCase()));
}
