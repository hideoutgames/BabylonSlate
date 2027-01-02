import { overlayContainerScriptVariables } from "./overlay-container-api";
import { overlayPanelBoxScriptVariables } from "./overlay-panel-box-api";
import { ENGINE_DEFAULT_ACTOR_CLASSES, type GraphClassMemberPin } from "@haptic/core";
import { ENGINE_PARTICLES_FINISHED_REASON_ENUM_ID, OVERLAY_LAYOUT_CLASSES, supportsOverlayOpacity, ENGINE_TEXT2D_APPEAR_MODE_ENUM_ID, ENGINE_TEXT2D_APPEAR_TRANSITION_ENUM_ID, ENGINE_TEXT2D_APPEAR_START_ENUM_ID, ENGINE_TEXT2D_APPEAR_SOUND_PLAY_ENUM_ID } from "@haptic/core";
import { UI_CONTROL_2D_SCRIPT_APIS } from "./ui-controls2d-api";
import {
  SCALABILITY_CHANGED_EVENT,
  SCENE_LAYER_ACTOR_SCRIPT_API,
  SCENE_LAYER_SCRIPT_API,
  SCENE_LAYER_SWITCHER_SCRIPT_API,
} from "./scene-layer-switcher-api";
import { TIMELINE_CLIP_SCRIPT_API } from "./timeline-clip-api";
import { LAYER_COMPONENT_SCRIPT_API } from "./layer-component-api";
import {
  CUSTOM_EASING_CURVE_CLASS_ID, RICH_TEXT_2D_APPEAR_MODE_CLASS_ID, RICH_TEXT_2D_DECORATOR_CLASS_ID, RICH_TEXT_2D_LETTER_EFFECT_CLASS_ID,
  RICH_TEXT_2D_LETTER_CLASS_ID,
} from "./ids";
import { LAYER_CAMERA_SCRIPT_API, SCENE_CAMERA_MANAGER_SCRIPT_API } from "./camera-script-api";

export type EngineScriptPin = {
  name: string;
  typeId: string;
  direction: "in" | "out";
  typeClassId?: string;
  container?: "single" | "array" | "map";
  /** Literal a new Call starts with on this input; scalar inputs otherwise start at zero / false. */
  defaultValue?: number | boolean | string;
  /** None is a value to pass on this input, so leaving it unconnected reports nothing (`GraphPin.emptyIsValue`). */
  emptyIsValue?: boolean;
};

export type EngineScriptVariable = {
  name: string;
  typeId: string;
  typeClassId?: string;
  container?: "single" | "array" | "map";
  propertyKey: string;
  /** When true, the palette injects Get only (no Set). */
  getOnly?: boolean;
};

export type EngineScriptFunction = {
  name: string;
  description?: string;
  /** Extra Add Node search terms for the Call row. */
  searchAliases?: readonly string[];
  pins: EngineScriptPin[];
  runtime: string;
};

/** An Event Dispatcher an engine class declares; only the engine fires it, so scripts Bind but never Call. */
export type EngineScriptDispatcher = {
  name: string;
  description?: string;
  /** Inputs, `direction: "in"`. */
  pins: EngineScriptPin[];
};

export type EngineScriptEvent = {
  name: string;
  eventType: string;
  exportName: string;
  /**
   * The values the engine passes with the event, by the key it reads them from (`ctx.args.<name>`; Tick's
   * `deltaSeconds` is the call's own). The event node's data outputs are these pins; a Code class's method takes
   * them as parameters in this order.
   */
  params?: readonly EngineScriptPin[];
};

/**
 * A function an engine base declares for its Classes to override; the engine calls the override by name and reads its
 * outputs (`pins` in the Class member shape, exec rows included). Never Pure, so a new override starts from an Input
 * wired to its Output.
 */
export type EngineOverridableFunction = {
  name: string;
  description?: string;
  pins: readonly GraphClassMemberPin[];
  /**
   * What the engine uses when no Class overrides it: an input passed through (`input`, a pin name) or a value.
   * A Code class's `super` call returns it.
   */
  fallback?: { input: string } | { value: unknown };
};

export type EngineClassScriptApi = {
  classId: string;
  variables?: readonly EngineScriptVariable[];
  functions?: readonly EngineScriptFunction[];
  dispatchers?: readonly EngineScriptDispatcher[];
  /** Component-bound events (Add Event on an attached component). */
  events?: readonly EngineScriptEvent[];
  /**
   * Lifecycle events a class of this lineage handles on Self. Never
   * component-bound, so they stay out of `engineEventTypeClassIds()`.
   */
  nativeEvents?: readonly EngineScriptEvent[];
  /** Functions Classes of this lineage override and the engine calls (`EngineOverridableFunction`). */
  overridableFunctions?: readonly EngineOverridableFunction[];
  /**
   * A default actor class's generated wrappers (`ENGINE_DEFAULT_ACTOR_CLASSES`): every member here is its component's,
   * and graphs and Code reach it on the actor, which forwards to its first component of this class.
   */
  forwardComponentClassId?: string;
};

const EXEC_IN: EngineScriptPin = {
  name: "exec",
  typeId: "exec",
  direction: "in",
};
const EXEC_OUT: EngineScriptPin = {
  name: "then",
  typeId: "exec",
  direction: "out",
};

const SET_TEXT: EngineScriptFunction = {
  name: "Set Text",
  runtime: "setText",
  description: "Replace the text this component shows and run Event On Text Changed.",
  searchAliases: ["label", "caption", "text"],
  pins: [EXEC_IN, EXEC_OUT, { name: "text", typeId: "string", direction: "in" }],
};

function painterFunction(name: string, operation: string, inputs: Array<[string, string, "array"?]> = []): EngineScriptFunction {
  return { name, runtime: `painter${operation}`, pins: [EXEC_IN, EXEC_OUT,
    ...inputs.map(([pinName, typeId, container]) => ({ name: pinName, typeId, direction: "in" as const, ...(container ? { container } : {}) })),
    { name: "success", typeId: "bool", direction: "out" }] };
}

const HIT_TEST: EngineScriptVariable = {
  name: "Hit Test",
  typeId: "string",
  propertyKey: "hitTest",
};

const SORTING_VARIABLES: readonly EngineScriptVariable[] = [
  { name: "Sorting Layer", typeId: "string", propertyKey: "sortingLayer" },
  { name: "Order in Layer", typeId: "int", propertyKey: "orderInLayer" },
];

const TEXT_VARIABLES: readonly EngineScriptVariable[] = [
  { name: "Text", typeId: "string", propertyKey: "text" },
  { name: "Size", typeId: "float", propertyKey: "size" },
  { name: "Color", typeId: "color", propertyKey: "color" },
  { name: "Font", typeId: "asset", typeClassId: "Font", propertyKey: "fontAssetGuid" },
];

const TEXT2D_VARIABLES: readonly EngineScriptVariable[] = [
  ...TEXT_VARIABLES,
  { name: "Opacity", typeId: "float", propertyKey: "opacity" },
  { name: "Tint", typeId: "color", propertyKey: "tint" },
  { name: "Text Material", typeId: "asset", typeClassId: "Material", propertyKey: "materialGuid" },
  { name: "Material UV", typeId: "string", propertyKey: "materialUv" },
  HIT_TEST,
  { name: "Renderer", typeId: "string", propertyKey: "renderer" },
  { name: "Outline", typeId: "float", propertyKey: "outline" },
  { name: "Outline Color", typeId: "color", propertyKey: "outlineColor" },
  { name: "Alignment", typeId: "string", propertyKey: "alignment" },
  { name: "Vertical Alignment", typeId: "string", propertyKey: "verticalAlignment" },
  { name: "Bold", typeId: "bool", propertyKey: "bold" },
  { name: "Italic", typeId: "bool", propertyKey: "italic" },
  { name: "Underline", typeId: "bool", propertyKey: "underline" },
  { name: "Wrap Width", typeId: "float", propertyKey: "wrapWidth" },
  { name: "Wrap Height", typeId: "float", propertyKey: "wrapHeight" },
  { name: "Auto Wrap Text", typeId: "bool", propertyKey: "autoWrap" },
  { name: "Overflow Policy", typeId: "string", propertyKey: "overflowPolicy" },
  { name: "Min Desired Width", typeId: "float", propertyKey: "minDesiredWidth" },
];

/** Runs on a Rich Text 2D Appear Mode for each letter whenever the reveal moves. */
export const RICH_TEXT_LETTER_APPEAR_EVENT: EngineScriptEvent = {
  name: "On Letter Appear", eventType: "flow.event.richTextLetterAppear", exportName: "onLetterAppear",
  params: [{ name: "letter", typeId: "object", direction: "out", typeClassId: "RichText2DLetter" }, { name: "alpha", typeId: "float", direction: "out" }],
};
/** Runs on a Rich Text 2D Letter Effect every tick with the letters inside its tag. */
export const RICH_TEXT_UPDATE_LETTERS_EVENT: EngineScriptEvent = {
  name: "On Update Letters", eventType: "flow.event.richTextUpdateLetters", exportName: "onUpdateLetters",
  params: [{ name: "letters", typeId: "object", direction: "out", typeClassId: "RichText2DLetter", container: "array" }, { name: "deltaSeconds", typeId: "float", direction: "out" }, { name: "strength", typeId: "float", direction: "out" }],
};

/** Runs on the owner of a 2D Rich Text as each letter starts appearing on a forward reveal. */
export const RICH_TEXT_LETTER_SHOWN_EVENT: EngineScriptEvent = {
  name: "On Letter Shown", eventType: "flow.event.richTextLetterShown", exportName: "onLetterShown",
  params: [{ name: "index", typeId: "int", direction: "out" }, { name: "character", typeId: "string", direction: "out" }],
};
/** Runs on the owner of a 2D Rich Text when a forward reveal finishes. */
export const RICH_TEXT_APPEAR_FINISHED_EVENT: EngineScriptEvent = {
  name: "On Appear Finished", eventType: "flow.event.richTextAppearFinished", exportName: "onAppearFinished",
};
/** Runs on the owner of a 2D Rich Text when Play Reverse has hidden every letter. */
export const RICH_TEXT_DISAPPEAR_FINISHED_EVENT: EngineScriptEvent = {
  name: "On Disappear Finished", eventType: "flow.event.richTextDisappearFinished", exportName: "onDisappearFinished",
};

/** The Get Keys a Rich Text 2D Letter Effect overrides: the tag keywords whose values Get Tag Value reads. */
export const RICH_TEXT_GET_KEYS_FUNCTION: EngineOverridableFunction = {
  name: "Get Keys",
  description: "The tag keywords this effect reads with Get Tag Value.",
  pins: [
    { name: "exec", typeId: "exec", direction: "in" },
    { name: "then", typeId: "exec", direction: "out" },
    { name: "Keys", typeId: "string", direction: "out", container: "array" },
  ],
  fallback: { value: [] },
};

/** The Get Tag a Rich Text 2D Decorator overrides: the name of the tag it handles, called when scripts load. */
export const RICH_TEXT_GET_TAG_FUNCTION: EngineOverridableFunction = {
  name: "Get Tag",
  description: "The name of the tag this Decorator handles, such as item. Read once when scripts load.",
  pins: [
    { name: "exec", typeId: "exec", direction: "in" },
    { name: "then", typeId: "exec", direction: "out" },
    { name: "Tag", typeId: "string", direction: "out" },
  ],
  fallback: { value: "" },
};

/**
 * The Decorate a Rich Text 2D Decorator overrides: the markup its tag turns into, from the tag's Value, the raw
 * Content up to its closing tag, and the 2D Rich Text being built.
 */
export const RICH_TEXT_DECORATE_FUNCTION: EngineOverridableFunction = {
  name: "Decorate",
  description: "The markup that replaces this Decorator's tag, from the tag's Value and Content.",
  pins: [
    { name: "exec", typeId: "exec", direction: "in" },
    { name: "then", typeId: "exec", direction: "out" },
    { name: "Value", typeId: "string", direction: "in" },
    { name: "Content", typeId: "string", direction: "in" },
    { name: "Component", typeId: "object", typeClassId: "2DRichTextComponent", direction: "in" },
    { name: "Markup", typeId: "string", direction: "out" },
  ],
  // No Markup leaves the tag as written.
  fallback: { value: null },
};

/**
 * The Evaluate a Custom Easing Curve overrides: Value at Alpha 0 to 1. The engine samples it when scripts load and
 * eases from that table, so it never runs while the curve is in use.
 */
export const CUSTOM_EASING_CURVE_EVALUATE_FUNCTION: EngineOverridableFunction = {
  name: "Evaluate",
  description: "The curve's Value at Alpha 0 to 1. Sampled once when scripts load.",
  pins: [
    { name: "exec", typeId: "exec", direction: "in" },
    { name: "then", typeId: "exec", direction: "out" },
    { name: "Alpha", typeId: "float", direction: "in" },
    { name: "Value", typeId: "float", direction: "out" },
  ],
  // Linear, as a curve with no Evaluate bakes.
  fallback: { input: "Alpha" },
};

const TEXT_CHANGED: EngineScriptEvent = {
  name: "On Text Changed",
  eventType: "flow.event.textChanged",
  exportName: "onTextChanged",
  params: [{ name: "text", typeId: "string", direction: "out" }],
};

const AUDIO_FINISHED: EngineScriptEvent = {
  name: "On Audio Finished",
  eventType: "flow.event.audioFinished",
  exportName: "onAudioFinished",
};

const PARTICLES_FINISHED: EngineScriptEvent = {
  name: "On Particles Finished",
  eventType: "flow.event.particlesFinished",
  exportName: "onParticlesFinished",
  params: [{ name: "reason", typeId: "enum", typeClassId: ENGINE_PARTICLES_FINISHED_REASON_ENUM_ID, direction: "out" }],
};

const BUTTON_MOUSE_EVENTS: readonly EngineScriptEvent[] = [
  {
    name: "On Mouse Enter",
    eventType: "flow.event.onMouseEnter",
    exportName: "onMouseEnter",
  },
  {
    name: "On Mouse Leave",
    eventType: "flow.event.onMouseLeave",
    exportName: "onMouseLeave",
  },
  {
    name: "On Click",
    eventType: "flow.event.onClick",
    exportName: "onClick",
  },
  {
    name: "On Press Start",
    eventType: "flow.event.onPressStart",
    exportName: "onPressStart",
  },
  {
    name: "On Press End",
    eventType: "flow.event.onPressEnd",
    exportName: "onPressEnd",
  },
];

const FOCUS_EVENTS: readonly EngineScriptEvent[] = [
  { name: "On Focus Enter", eventType: "flow.event.focusEnter", exportName: "onFocusEnter" },
  { name: "On Focus Leave", eventType: "flow.event.focusLeave", exportName: "onFocusLeave" },
  { name: "On Focus Activate", eventType: "flow.event.focusActivate", exportName: "onFocusActivate" },
];
const FOCUS_VARIABLES: readonly EngineScriptVariable[] = [
  { name: "Focus Enabled", typeId: "bool", propertyKey: "focusEnabled" },
  { name: "Initial Focus", typeId: "bool", propertyKey: "focusInitial" },
  { name: "Focused", typeId: "bool", propertyKey: "focused", getOnly: true },
  ...["Up", "Down", "Left", "Right"].map((direction) => ({ name: `Focus ${direction}`, typeId: "string", propertyKey: `focus${direction}` })),
];
const FOCUS_FUNCTIONS: readonly EngineScriptFunction[] = [
  { name: "Set Focus", runtime: "setFocusTarget", pins: [EXEC_IN, EXEC_OUT, { name: "success", typeId: "bool", direction: "out" }] },
  { name: "Clear Focus", runtime: "clearFocusTarget", pins: [EXEC_IN, EXEC_OUT] },
];

/** The scripting package's `ENGINE_HIT_RESULT_STRUCT_ID`, which this package cannot import. */
const HIT_RESULT_STRUCT_ID = "engine:HitResult";
const OVERLAP_ARGS: readonly EngineScriptPin[] = [{ name: "instigator", typeId: "object", typeClassId: "Actor", direction: "out" }];
const COLLIDER_EVENTS: readonly EngineScriptEvent[] = [
  { name: "On Hit", eventType: "flow.event.hit", exportName: "onHit", params: [
    { name: "hitResult", typeId: "struct", typeClassId: HIT_RESULT_STRUCT_ID, direction: "out" },
    { name: "otherActor", typeId: "object", typeClassId: "Actor", direction: "out" },
    { name: "location", typeId: "vec3", direction: "out" },
    { name: "normal", typeId: "vec3", direction: "out" },
  ] },
  {
    name: "On Begin Overlap",
    eventType: "flow.event.beginOverlap",
    exportName: "onBeginOverlap",
    params: OVERLAP_ARGS,
  },
  {
    name: "On End Overlap",
    eventType: "flow.event.endOverlap",
    exportName: "onEndOverlap",
    params: OVERLAP_ARGS,
  },
];

const MOVEMENT_ARGS: readonly EngineScriptPin[] = [
  { name: "velocity", typeId: "vec3", direction: "out" },
  { name: "speed", typeId: "float", direction: "out" },
];
const MOVEMENT_EVENTS: readonly EngineScriptEvent[] = [
  { name: "On Movement Started", eventType: "flow.event.movementStarted", exportName: "onMovementStarted", params: MOVEMENT_ARGS },
  { name: "On Movement Stopped", eventType: "flow.event.movementStopped", exportName: "onMovementStopped", params: MOVEMENT_ARGS },
  { name: "On Movement Jumped", eventType: "flow.event.movementJumped", exportName: "onMovementJumped", params: MOVEMENT_ARGS },
  { name: "On Movement Left Ground", eventType: "flow.event.movementLeftGround", exportName: "onMovementLeftGround", params: MOVEMENT_ARGS },
  { name: "On Movement Landed", eventType: "flow.event.movementLanded", exportName: "onMovementLanded", params: MOVEMENT_ARGS },
];

/** Yaw Change is what a script that keeps its own heading adds to it; the actor itself has turned already. */
const PORTAL_EXIT_ARGS: readonly EngineScriptPin[] = [
  { name: "exitPortal", typeId: "object", typeClassId: "PortalComponent", direction: "out" },
  { name: "yawChange", typeId: "float", direction: "out" },
];
const PORTAL_EVENTS: readonly EngineScriptEvent[] = [
  {
    name: "On Actor Traveled",
    eventType: "flow.event.portalActorTraveled",
    exportName: "onPortalActorTraveled",
    params: [{ name: "actor", typeId: "object", typeClassId: "Actor", direction: "out" }, ...PORTAL_EXIT_ARGS],
  },
];
/** A streamed Scene with Persistent State has its kept state back. Its actors and its Scene Script hear it. */
const STATE_RESTORED_EVENT: EngineScriptEvent = { name: "On State Restored", eventType: "flow.event.stateRestored", exportName: "onStateRestored" };

/** A Dynamic NavMesh came to rest: everyone that lives in a running Scene, and the Game Instance, hears it. */
const NAVIGATION_FINISHED_EVENT: EngineScriptEvent = {
  name: "On Navigation Generation Finished",
  eventType: "flow.event.navigationGenerationFinished",
  exportName: "onNavigationGenerationFinished",
};
const ACTOR_EVENTS: readonly EngineScriptEvent[] = [
  STATE_RESTORED_EVENT,
  NAVIGATION_FINISHED_EVENT,
  // What the actor that went through a portal hears, whatever moves it.
  {
    name: "On Portal Traveled",
    eventType: "flow.event.portalTraveled",
    exportName: "onPortalTraveled",
    params: [{ name: "portal", typeId: "object", typeClassId: "PortalComponent", direction: "out" }, ...PORTAL_EXIT_ARGS],
  },
];

const SCENE_NAME_ARG: EngineScriptPin = { name: "sceneName", typeId: "string", direction: "out" };
const STREAMED_SCENE_ARGS: readonly EngineScriptPin[] = [
  { name: "streamingActor", typeId: "object", typeClassId: "SceneStreamingActor", direction: "out" },
  { name: "scene", typeId: "object", typeClassId: "Scene", direction: "out" },
];
const SCENE_LAYER_ARGS: readonly EngineScriptPin[] = [{ name: "sceneLayer", typeId: "object", typeClassId: "SceneLayer", direction: "out" }];
const SCENE_ACTOR_ARGS: readonly EngineScriptPin[] = [{ name: "actor", typeId: "object", typeClassId: "Actor", direction: "out" }];

export const INIT_EVENT: EngineScriptEvent = {
  name: "On Init",
  eventType: "flow.event.init",
  exportName: "onInit",
};
export const TICK_EVENT: EngineScriptEvent = {
  name: "Tick",
  eventType: "flow.event.tick",
  exportName: "onTick",
  params: [{ name: "deltaSeconds", typeId: "float", direction: "out" }],
};
export const END_EVENT: EngineScriptEvent = {
  name: "On End",
  eventType: "flow.event.end",
  exportName: "onEnd",
};

/**
 * Game Instance lifecycle; GameSubsystem shares it for parity. On Game Loaded
 * runs only on these two; Scalability Changed also on Scene Layers and Scene
 * Layer Actors.
 */
const GAME_INSTANCE_EVENTS: readonly EngineScriptEvent[] = [
  { name: "On Game Loaded", eventType: "flow.event.gameLoaded", exportName: "onGameLoaded" },
  SCALABILITY_CHANGED_EVENT,
  INIT_EVENT,
  TICK_EVENT,
  END_EVENT,
  {
    name: "On First Scene Loaded",
    eventType: "flow.event.firstSceneLoaded",
    exportName: "onFirstSceneLoaded",
    params: [SCENE_NAME_ARG],
  },
  {
    name: "On Scene Start Loading",
    eventType: "flow.event.sceneStartLoading",
    exportName: "onSceneStartLoading",
    params: [SCENE_NAME_ARG],
  },
  {
    name: "On Scene Finish Loading",
    eventType: "flow.event.sceneFinishLoading",
    exportName: "onSceneFinishLoading",
    params: [SCENE_NAME_ARG],
  },
  {
    name: "On Scene Exit",
    eventType: "flow.event.sceneExit",
    exportName: "onSceneExit",
    params: [SCENE_NAME_ARG],
  },
  NAVIGATION_FINISHED_EVENT,
];

const SCENE_SUBSYSTEM_EVENTS: readonly EngineScriptEvent[] = [
  INIT_EVENT,
  TICK_EVENT,
  END_EVENT,
  {
    name: "On Scene Loaded",
    eventType: "flow.event.sceneLoaded",
    exportName: "onSceneLoaded",
    params: [SCENE_NAME_ARG],
  },
  {
    name: "On Streamed Scene Loaded",
    eventType: "flow.event.streamedSceneLoaded",
    exportName: "onStreamedSceneLoaded",
    params: STREAMED_SCENE_ARGS,
  },
  {
    name: "On Streamed Scene Unloaded",
    eventType: "flow.event.streamedSceneUnloaded",
    exportName: "onStreamedSceneUnloaded",
    params: STREAMED_SCENE_ARGS,
  },
  {
    name: "On Scene Layer Added",
    eventType: "flow.event.sceneLayerAdded",
    exportName: "onSceneLayerAdded",
    params: SCENE_LAYER_ARGS,
  },
  {
    name: "On Scene Layer Removed",
    eventType: "flow.event.sceneLayerRemoved",
    exportName: "onSceneLayerRemoved",
    params: SCENE_LAYER_ARGS,
  },
  {
    name: "On Scene Actor Spawned",
    eventType: "flow.event.sceneActorSpawned",
    exportName: "onSceneActorSpawned",
    params: SCENE_ACTOR_ARGS,
  },
  {
    name: "On Scene Actor Destroyed",
    eventType: "flow.event.sceneActorDestroyed",
    exportName: "onSceneActorDestroyed",
    params: SCENE_ACTOR_ARGS,
  },
  NAVIGATION_FINISHED_EVENT,
];

const GET_SCENE_LOADING_PROGRESS: EngineScriptFunction = {
  name: "Get Scene Loading Progress",
  runtime: "getSceneLoadingProgress",
  pins: [{ name: "progress", typeId: "float", direction: "out" }],
};

const GET_SCENE_REFERENCE: EngineScriptFunction = {
  name: "Get Scene Reference",
  runtime: "getSceneReference",
  pins: [
    {
      name: "scene",
      typeId: "object",
      typeClassId: "Scene",
      direction: "out",
    },
  ],
};

/** ParticleComponent parameter functions: the component's own runtime values, as the particle parameter nodes set them. */
const PARTICLE_PARAMETER_NAME: EngineScriptPin = { name: "name", typeId: "string", direction: "in", defaultValue: "" };
const PARTICLE_PARAMETER_FUNCTIONS: EngineScriptFunction[] = [
  ...([["Float", "float"], ["Vector2", "vec2"], ["Vector3", "vec3"], ["Color", "color"]] as const).flatMap(
    ([kind, typeId]): EngineScriptFunction[] => [
      {
        name: `Set ${kind} Parameter`,
        runtime: `setParticle${kind}Parameter`,
        description: "Sets a parameter of this component's Particle System while it runs. Not saved; a name the System does not declare is ignored.",
        pins: [EXEC_IN, EXEC_OUT, PARTICLE_PARAMETER_NAME, { name: "value", typeId, direction: "in", ...(typeId === "float" ? { defaultValue: 1 } : {}) }],
      },
      {
        name: `Get ${kind} Parameter`,
        runtime: `getParticle${kind}Parameter`,
        description: "The parameter's value set at runtime, else the component's override, else the default. Found is false when the System does not declare it.",
        pins: [PARTICLE_PARAMETER_NAME, { name: "value", typeId, direction: "out" }, { name: "found", typeId: "bool", direction: "out" }],
      },
    ],
  ),
  {
    name: "Reset Parameter",
    runtime: "resetParticleParameter",
    description: "Drops the runtime value, back to the component's override or the default.",
    pins: [EXEC_IN, EXEC_OUT, PARTICLE_PARAMETER_NAME, { name: "success", typeId: "bool", direction: "out" }],
  },
];

const AUTHORED_CLASS_SCRIPT_APIS: readonly EngineClassScriptApi[] = [
  { classId: "Actor", nativeEvents: ACTOR_EVENTS },
  ...UI_CONTROL_2D_SCRIPT_APIS,
  SCENE_LAYER_SCRIPT_API,
  SCENE_LAYER_ACTOR_SCRIPT_API,
  SCENE_LAYER_SWITCHER_SCRIPT_API,
  LAYER_COMPONENT_SCRIPT_API,
  TIMELINE_CLIP_SCRIPT_API,
  LAYER_CAMERA_SCRIPT_API,
  {
    classId: RICH_TEXT_2D_LETTER_CLASS_ID,
    variables: [
      { name: "Index", typeId: "int", propertyKey: "index", getOnly: true },
      { name: "Character", typeId: "string", propertyKey: "character", getOnly: true },
      { name: "Offset", typeId: "vec2", propertyKey: "offset" },
      { name: "Scale", typeId: "vec2", propertyKey: "scale" },
      { name: "Rotation", typeId: "float", propertyKey: "rotation" },
      { name: "Opacity", typeId: "float", propertyKey: "opacity" },
      { name: "Tint", typeId: "color", propertyKey: "tint" },
    ],
  },
  { classId: RICH_TEXT_2D_APPEAR_MODE_CLASS_ID, nativeEvents: [RICH_TEXT_LETTER_APPEAR_EVENT] },
  {
    classId: RICH_TEXT_2D_LETTER_EFFECT_CLASS_ID,
    nativeEvents: [RICH_TEXT_UPDATE_LETTERS_EVENT],
    overridableFunctions: [RICH_TEXT_GET_KEYS_FUNCTION],
  },
  { classId: RICH_TEXT_2D_DECORATOR_CLASS_ID, overridableFunctions: [RICH_TEXT_GET_TAG_FUNCTION, RICH_TEXT_DECORATE_FUNCTION] },
  { classId: CUSTOM_EASING_CURVE_CLASS_ID, overridableFunctions: [CUSTOM_EASING_CURVE_EVALUATE_FUNCTION] },
  SCENE_CAMERA_MANAGER_SCRIPT_API,
  ...OVERLAY_LAYOUT_CLASSES.map((classId): EngineClassScriptApi => ({ classId, variables: overlayPanelBoxScriptVariables(classId) ?? overlayContainerScriptVariables(classId) })),
  {
    classId: "2DPainterComponent",
    variables: [
      { name: "Opacity", typeId: "float", propertyKey: "opacity" },
      { name: "Tint", typeId: "color", propertyKey: "tint" },
      { name: "Width", typeId: "float", propertyKey: "width" },
      { name: "Height", typeId: "float", propertyKey: "height" },
      { name: "Pixels per Unit", typeId: "float", propertyKey: "pixelsPerUnit" },
      { name: "Clear Each Frame", typeId: "bool", propertyKey: "clearEachFrame" },
      { name: "Fill", typeId: "bool", propertyKey: "fill" },
      { name: "Stroke", typeId: "bool", propertyKey: "stroke" },
      { name: "Fill Color", typeId: "color", propertyKey: "fillColor" },
      { name: "Stroke Color", typeId: "color", propertyKey: "strokeColor" },
      { name: "Stroke Width", typeId: "float", propertyKey: "strokeWidth" },
      { name: "Line Cap", typeId: "string", propertyKey: "lineCap" },
      { name: "Line Join", typeId: "string", propertyKey: "lineJoin" },
      { name: "Fill Rule", typeId: "string", propertyKey: "fillRule" }, HIT_TEST,
    ],
    functions: [
      painterFunction("Clear", "Clear"),
      painterFunction("Draw Line", "DrawLine", [["start", "vec2"], ["end", "vec2"]]),
      painterFunction("Draw Polyline", "DrawPolyline", [["points", "vec2", "array"]]),
      painterFunction("Draw Polygon", "DrawPolygon", [["points", "vec2", "array"]]),
      painterFunction("Draw Rectangle", "DrawRectangle", [["center", "vec2"], ["size", "vec2"]]),
      painterFunction("Draw Circle", "DrawCircle", [["center", "vec2"], ["radius", "float"]]),
      painterFunction("Draw Ellipse", "DrawEllipse", [["center", "vec2"], ["radius", "vec2"]]),
      painterFunction("Begin Path", "BeginPath"),
      painterFunction("Move to", "MoveTo", [["point", "vec2"]]),
      painterFunction("Line to", "LineTo", [["point", "vec2"]]),
      painterFunction("Quadratic Curve to", "QuadraticTo", [["control", "vec2"], ["point", "vec2"]]),
      painterFunction("Bezier Curve to", "BezierTo", [["control1", "vec2"], ["control2", "vec2"], ["point", "vec2"]]),
      painterFunction("Arc", "Arc", [["center", "vec2"], ["radius", "vec2"], ["rotation", "float"], ["startAngle", "float"], ["endAngle", "float"], ["clockwise", "bool"]]),
      painterFunction("Close Path", "ClosePath"),
      painterFunction("Fill Path", "FillPath"),
      painterFunction("Stroke Path", "StrokePath"),
      painterFunction("Push Mask", "PushMask"),
      painterFunction("Pop Mask", "PopMask"),
      painterFunction("Cut Out Path", "CutOutPath"),
    ],
  },
  {
    classId: "DynamicRuntimeMeshComponent",
    variables: [
      { name: "Material", typeId: "asset", typeClassId: "Material", propertyKey: "materialGuid" },
      { name: "Material Object", typeId: "object", typeClassId: "MaterialObject", propertyKey: "materialObject", getOnly: true },
      { name: "Enable Collision", typeId: "bool", propertyKey: "enableCollision" },
      { name: "Layer", typeId: "int", propertyKey: "layer" },
      { name: "Mask", typeId: "int", propertyKey: "mask" },
      { name: "Overlap Mask", typeId: "int", propertyKey: "overlapMask" },
      { name: "Cast Shadows", typeId: "bool", propertyKey: "castShadows" },
      { name: "Receive Shadows", typeId: "bool", propertyKey: "receiveShadows" },
    ],
    functions: [
      {
        name: "Set Geometry", runtime: "setDynamicMeshGeometry",
        pins: [EXEC_IN, EXEC_OUT,
          { name: "positions", typeId: "float", container: "array", direction: "in" },
          { name: "indices", typeId: "int", container: "array", direction: "in" },
          { name: "normals", typeId: "float", container: "array", direction: "in" },
          { name: "uvs", typeId: "float", container: "array", direction: "in" },
          { name: "success", typeId: "bool", direction: "out" }],
      },
      {
        name: "Update Vertices", runtime: "updateDynamicMeshVertices",
        pins: [EXEC_IN, EXEC_OUT,
          { name: "firstVertex", typeId: "int", direction: "in" },
          { name: "positions", typeId: "float", container: "array", direction: "in" },
          { name: "normals", typeId: "float", container: "array", direction: "in" },
          { name: "uvs", typeId: "float", container: "array", direction: "in" },
          { name: "success", typeId: "bool", direction: "out" }],
      },
      { name: "Clear Geometry", runtime: "clearDynamicMeshGeometry", pins: [EXEC_IN, EXEC_OUT] },
      { name: "Recalculate Normals", runtime: "recalculateDynamicMeshNormals", pins: [EXEC_IN, EXEC_OUT] },
      { name: "Recalculate Bounds", runtime: "recalculateDynamicMeshBounds", pins: [EXEC_IN, EXEC_OUT] },
    ],
  },
  {
    classId: "RenderTargetCaptureComponent",
    variables: [
      { name: "Render Target", typeId: "asset", typeClassId: "RenderTarget", propertyKey: "renderTargetGuid" },
      { name: "Enabled", typeId: "bool", propertyKey: "enabled" },
      { name: "Capture Every Frame", typeId: "bool", propertyKey: "captureEveryFrame" },
      { name: "Update Rate", typeId: "string", propertyKey: "updateRate" },
      { name: "Capture Only Actors", typeId: "bool", propertyKey: "captureOnlyActors" },
      { name: "Capture Actors", typeId: "object", typeClassId: "Actor", container: "array", propertyKey: "actorIds" },
      { name: "Field of View", typeId: "float", propertyKey: "fieldOfView" },
      { name: "Near Clip", typeId: "float", propertyKey: "nearClip" },
      { name: "Far Clip", typeId: "float", propertyKey: "farClip" },
    ],
  },
  ...["GlobalWaterVolumeComponent", "WaterOceanComponent", "WaterLakeComponent", "WaterRiverComponent", "WaterPuddleComponent"].map((classId): EngineClassScriptApi => ({
    classId,
    variables: [
      { name: "Water", typeId: "asset", typeClassId: "Water", propertyKey: "assetGuid" },
      { name: "Enabled", typeId: "bool", propertyKey: "enabled" },
      // A Global Water Volume has no size, and a River's points give its length and the way it flows.
      ...[...(classId === "GlobalWaterVolumeComponent" ? [] : [["Width", "width"]]),
        ...(classId === "GlobalWaterVolumeComponent" || classId === "WaterRiverComponent" ? [] : [["Length", "length"]]),
        ["Depth", "depth"], ["Wave Scale", "waveScale"], ["Flow Speed", "flowSpeed"],
        ...(classId === "WaterRiverComponent" ? [] : [["Flow Direction", "flowDirection"]])].map(([name, propertyKey]) => ({ name: name!, propertyKey: propertyKey!, typeId: "float" })),
    ],
  })),
  { classId: "WaterRemovalVolumeComponent", variables: [
    { name: "Enabled", typeId: "bool", propertyKey: "enabled" },
    ...[["Width", "width"], ["Height", "height"], ["Length", "length"]].map(([name, propertyKey]) => ({ name: name!, propertyKey: propertyKey!, typeId: "float" })),
  ] },
  // Baked in the editor: readable in Play, never re-baked from a graph.
  { classId: "NavMeshComponent", variables: [
    { name: "Type", typeId: "string", propertyKey: "type", getOnly: true },
    ...[["Cell Size", "cellSize"], ["Cell Height", "cellHeight"], ["Walkable Slope Angle", "walkableSlopeAngle"],
      ["Walkable Height", "walkableHeight"], ["Walkable Climb", "walkableClimb"], ["Walkable Radius", "walkableRadius"]]
      .map(([name, propertyKey]) => ({ name: name!, propertyKey: propertyKey!, typeId: "float", getOnly: true })),
  ] },
  // Kind, Area and Cost apply in Play to Dynamic blockers, which the runtime re-reads every tick.
  { classId: "NavMeshBlockerComponent", variables: [
    { name: "Dynamic", typeId: "bool", propertyKey: "dynamic", getOnly: true },
    { name: "Kind", typeId: "string", propertyKey: "kind" },
    { name: "Area", typeId: "string", propertyKey: "area" },
    { name: "Cost", typeId: "float", propertyKey: "cost" },
  ] },
  // The Scene a Load Scene node streams next; a load already running keeps its Scene.
  { classId: "SceneStreamingComponent", variables: [
    { name: "Target Scene", typeId: "asset", typeClassId: "Scene", propertyKey: "sceneGuid" },
    { name: "Persistent State", typeId: "bool", propertyKey: "persistentState" },
    { name: "Auto Load", typeId: "bool", propertyKey: "autoLoad" },
    { name: "Bounds Center", typeId: "vec3", propertyKey: "boundsCenter" },
    { name: "Bounds Size", typeId: "vec3", propertyKey: "boundsSize" },
    { name: "Load Distance", typeId: "float", propertyKey: "loadDistance" },
    { name: "Unload Distance", typeId: "float", propertyKey: "unloadDistance" },
    { name: "Unload Delay", typeId: "float", propertyKey: "unloadDelay" },
  ] },
  { classId: "WaterBuoyancyComponent", variables: [
    { name: "Enabled", typeId: "bool", propertyKey: "enabled" },
    ...[["Volume", "volume"], ["Width", "width"], ["Length", "length"], ["Height", "height"], ["Drag", "drag"], ["Angular Drag", "angularDrag"]].map(([name, propertyKey]) => ({ name: name!, propertyKey: propertyKey!, typeId: "float" })),
    { name: "Offset", typeId: "vec3", propertyKey: "offset" },
  ] },
  {
    classId: "GameInstance",
    functions: [GET_SCENE_LOADING_PROGRESS, GET_SCENE_REFERENCE],
    nativeEvents: GAME_INSTANCE_EVENTS,
  },
  // Subsystems reach Get Scene Loading Progress / Get Scene Reference through
  // the lineage-gated `gameInstance.*` nodes; catalog `functions` would add
  // Call rows to every host.
  {
    classId: "GameSubsystem",
    nativeEvents: GAME_INSTANCE_EVENTS,
  },
  {
    classId: "SceneSubsystem",
    nativeEvents: SCENE_SUBSYSTEM_EVENTS,
  },
  {
    classId: "Scene",
    nativeEvents: [STATE_RESTORED_EVENT],
    variables: [
      {
        name: "Scene Name",
        typeId: "string",
        propertyKey: "sceneName",
        getOnly: true,
      },
      {
        name: "Asset Guid",
        typeId: "string",
        propertyKey: "assetGuid",
        getOnly: true,
      },
      {
        name: "Gravity",
        typeId: "vec3",
        propertyKey: "gravity",
      },
    ],
  },
  {
    classId: "Text3DComponent",
    variables: [
      ...TEXT_VARIABLES,
      { name: "Alignment", typeId: "string", propertyKey: "alignment" },
    ],
    functions: [SET_TEXT],
    events: [TEXT_CHANGED],
  },
  {
    classId: "2DTextComponent",
    variables: TEXT2D_VARIABLES,
    functions: [SET_TEXT],
    events: [TEXT_CHANGED],
  },
  {
    classId: "2DRichTextComponent",
    variables: [
      ...TEXT2D_VARIABLES,
      { name: "Appear Modes", typeId: "enum", typeClassId: ENGINE_TEXT2D_APPEAR_MODE_ENUM_ID, container: "array", propertyKey: "appearModes" },
      { name: "Appear Transition", typeId: "enum", typeClassId: ENGINE_TEXT2D_APPEAR_TRANSITION_ENUM_ID, propertyKey: "appearTransition" },
      { name: "Appear Interval", typeId: "float", propertyKey: "appearInterval" },
      { name: "Appear Duration", typeId: "float", propertyKey: "appearDuration" },
      { name: "Appear Start", typeId: "enum", typeClassId: ENGINE_TEXT2D_APPEAR_START_ENUM_ID, propertyKey: "appearStart" },
      { name: "Appear Size to Revealed", typeId: "bool", propertyKey: "appearSizeToRevealed" },
      { name: "Appear Sound", typeId: "bool", propertyKey: "appearSound" },
      { name: "Appear Sound Asset", typeId: "asset", typeClassId: "Audio", propertyKey: "appearSoundAssetGuid" },
      { name: "Appear Sound Play", typeId: "enum", typeClassId: ENGINE_TEXT2D_APPEAR_SOUND_PLAY_ENUM_ID, propertyKey: "appearSoundPlay" },
      { name: "Appear Sound Offset", typeId: "float", propertyKey: "appearSoundOffset" },
      { name: "Appear Progress", typeId: "float", propertyKey: "appearProgress", getOnly: true },
      { name: "Is Revealed", typeId: "bool", propertyKey: "isRevealed", getOnly: true },
    ],
    functions: [SET_TEXT,
      {
        name: "Play", runtime: "play", pins: [EXEC_IN, EXEC_OUT],
        description: "Reveals the text from its current progress toward fully revealed.",
      },
      {
        name: "Play From Start", runtime: "playFromStart", pins: [EXEC_IN, EXEC_OUT],
        description: "Restarts the reveal from fully hidden.",
      },
      {
        name: "Play Reverse", runtime: "playReverse", pins: [EXEC_IN, EXEC_OUT],
        description: "Hides the text from its current progress toward fully hidden.",
      },
      {
        name: "Set Appear Hidden", runtime: "setAppearHidden", pins: [EXEC_IN, EXEC_OUT],
        description: "Hides every letter at once and stops the reveal.",
      },
      {
        name: "Set Appear Revealed", runtime: "setAppearRevealed", pins: [EXEC_IN, EXEC_OUT],
        description: "Shows every letter at once and stops the reveal.",
      },
      {
        name: "Refresh Text", runtime: "refreshText", pins: [EXEC_IN, EXEC_OUT],
        description: "Runs the Rich Text Decorators of this text's custom tags again, so they show current values.",
      },
    ],
    events: [TEXT_CHANGED, RICH_TEXT_LETTER_SHOWN_EVENT, RICH_TEXT_APPEAR_FINISHED_EVENT, RICH_TEXT_DISAPPEAR_FINISHED_EVENT],
  },
  {
    classId: "MeshComponent",
    variables: [
      { name: "Mesh Kind", typeId: "string", propertyKey: "meshKind" },
      { name: "Cast Shadows", typeId: "bool", propertyKey: "castShadows" },
      { name: "Receive Shadows", typeId: "bool", propertyKey: "receiveShadows" },
      {
        name: "Mesh",
        typeId: "asset",
        typeClassId: "Model",
        propertyKey: "assetGuid",
      },
      {
        name: "Material",
        typeId: "asset",
        typeClassId: "Material",
        propertyKey: "materialGuid",
      },
      {
        name: "Material Object",
        typeId: "object",
        typeClassId: "MaterialObject",
        propertyKey: "materialObject",
        getOnly: true,
      },
      { name: "Collision Mode", typeId: "string", propertyKey: "collisionMode" },
      { name: "Layer", typeId: "int", propertyKey: "layer" },
      { name: "Mask", typeId: "int", propertyKey: "mask" },
      { name: "Overlap Mask", typeId: "int", propertyKey: "overlapMask" },
      // Measured by the renderer on demand (`InsideFrustumWatches` in the runtime), never stored on the component.
      { name: "Inside Frustum", typeId: "bool", propertyKey: "insideFrustum", getOnly: true },
    ],
  },
  {
    classId: "SpriteComponent",
    variables: [
      {
        name: "Sprite",
        typeId: "asset",
        typeClassId: "Sprite",
        propertyKey: "assetGuid",
      },
      ...SORTING_VARIABLES,
      { name: "Shading Mode", typeId: "string", propertyKey: "shadingMode" },
      { name: "Tint", typeId: "color", propertyKey: "tint" },
      { name: "Flip X", typeId: "bool", propertyKey: "flipX" },
      { name: "Flip Y", typeId: "bool", propertyKey: "flipY" },
    ],
  },
  {
    classId: "TilemapComponent",
    variables: [
      {
        name: "Tilemap",
        typeId: "asset",
        typeClassId: "Tilemap",
        propertyKey: "assetGuid",
      },
      ...SORTING_VARIABLES,
      { name: "Shading Mode", typeId: "string", propertyKey: "shadingMode" },
    ],
  },
  {
    classId: "SkyboxComponent",
    variables: [
      { name: "Haze", typeId: "float", propertyKey: "haze" },
      { name: "Clouds", typeId: "float", propertyKey: "clouds" },
      { name: "Ground Color", typeId: "color", propertyKey: "groundColor" },
      { name: "Size", typeId: "float", propertyKey: "size" },
    ],
  },
  {
    classId: "CameraComponent",
    variables: [
      { name: "Field of View", typeId: "float", propertyKey: "fieldOfView" },
      {
        name: "Orthographic Size",
        typeId: "float",
        propertyKey: "orthographicSize",
      },
      { name: "Projection Mode", typeId: "string", propertyKey: "projectionMode" },
      { name: "Near Clip", typeId: "float", propertyKey: "nearClip" },
      { name: "Far Clip", typeId: "float", propertyKey: "farClip" },
    ],
    functions: [
      { name: "Possess", runtime: "possessCamera", pins: [EXEC_IN, EXEC_OUT] },
    ],
  },
  {
    classId: "LightComponent",
    variables: [
      { name: "Enabled", typeId: "bool", propertyKey: "enabled" },
      { name: "Color", typeId: "color", propertyKey: "color" },
      { name: "Intensity", typeId: "float", propertyKey: "intensity" },
      { name: "Kind", typeId: "string", propertyKey: "lightKind" },
      { name: "Range", typeId: "float", propertyKey: "range" },
      { name: "Inner Angle", typeId: "float", propertyKey: "innerAngle" },
      { name: "Outer Angle", typeId: "float", propertyKey: "outerAngle" },
      { name: "Cast Shadows", typeId: "bool", propertyKey: "castShadows" },
      { name: "Shadow Priority", typeId: "float", propertyKey: "shadowPriority" },
    ],
  },
  {
    classId: "HemisphericFillLightComponent",
    variables: [
      { name: "Enabled", typeId: "bool", propertyKey: "enabled" },
      { name: "Color", typeId: "color", propertyKey: "color" },
      { name: "Ground Color", typeId: "color", propertyKey: "groundColor" },
      { name: "Intensity", typeId: "float", propertyKey: "intensity" },
    ],
  },
  {
    classId: "Light2DComponent",
    variables: [
      { name: "Enabled", typeId: "bool", propertyKey: "enabled" },
      { name: "Kind", typeId: "string", propertyKey: "lightKind" },
      { name: "Color", typeId: "color", propertyKey: "color" },
      { name: "Intensity", typeId: "float", propertyKey: "intensity" },
      { name: "Radius", typeId: "float", propertyKey: "radius" },
      { name: "Inner Radius", typeId: "float", propertyKey: "innerRadius" },
      { name: "Outer Angle", typeId: "float", propertyKey: "outerAngle" },
      { name: "Inner Angle", typeId: "float", propertyKey: "innerAngle" },
      { name: "Cast Shadows", typeId: "bool", propertyKey: "castShadows" },
    ],
  },
  {
    classId: "OutlineComponent",
    variables: [
      { name: "Enabled", typeId: "bool", propertyKey: "enabled" },
      { name: "Color", typeId: "color", propertyKey: "color" },
      { name: "Width", typeId: "float", propertyKey: "width" },
      { name: "Render Through Meshes", typeId: "bool", propertyKey: "throughMeshes" },
    ],
  },
  {
    classId: "DeformerComponent",
    variables: [
      { name: "Enabled", typeId: "bool", propertyKey: "enabled" },
      { name: "Target Mesh Component ID", typeId: "string", propertyKey: "targetMeshComponentId" },
      { name: "Strength", typeId: "float", propertyKey: "strength" },
      { name: "Resolution", typeId: "vec3", propertyKey: "resolution" },
      { name: "Control Point Offsets", typeId: "float", container: "array", propertyKey: "offsets" },
      { name: "Fit to Mesh", typeId: "bool", propertyKey: "fitToMesh" },
      { name: "Bounds Min", typeId: "vec3", propertyKey: "boundsMin" },
      { name: "Bounds Max", typeId: "vec3", propertyKey: "boundsMax" },
    ],
    functions: [
      { name: "Set Control Point Offset", runtime: "setDeformerControlPointOffset",
        description: "Set one lattice control offset in target-local units. Index is X + Resolution X * (Y + Resolution Y * Z). Tick edits are batched; this changes visual geometry only.",
        pins: [EXEC_IN, EXEC_OUT, { name: "index", typeId: "int", direction: "in" },
          { name: "offset", typeId: "vec3", direction: "in" }, { name: "success", typeId: "bool", direction: "out" }] },
      { name: "Reset Control Points", runtime: "resetDeformerControlPoints", pins: [EXEC_IN, EXEC_OUT] },
      { name: "Set Target Mesh", runtime: "setDeformerTargetMesh", searchAliases: ["deform", "lattice", "mesh"],
        description: "Set the Mesh component of the Deformer's own actor that it deforms. Nothing connected deforms none.",
        pins: [EXEC_IN, EXEC_OUT, { name: "mesh", typeId: "object", typeClassId: "MeshComponent", direction: "in", emptyIsValue: true }] },
      { name: "Get Target Mesh", runtime: "getDeformerTargetMesh", searchAliases: ["deform", "lattice", "mesh"],
        description: "The Mesh component that the Deformer deforms while it is enabled, or none.",
        pins: [EXEC_IN, EXEC_OUT, { name: "mesh", typeId: "object", typeClassId: "MeshComponent", direction: "out" }] },
    ],
  },
  {
    classId: "SplineComponent",
    variables: [
      { name: "Closed Loop", typeId: "bool", propertyKey: "closed", getOnly: true },
      { name: "Curvature", typeId: "float", propertyKey: "curvature", getOnly: true },
    ],
    functions: [
      { name: "Get Spline Length", runtime: "getSplineLength",
        description: "Length of the path in world units, following its curve and the actor's and component's transforms.",
        searchAliases: ["path", "curve", "length"],
        pins: [EXEC_IN, EXEC_OUT, { name: "length", typeId: "float", direction: "out" }] },
      { name: "Get Location at Distance Along Spline", runtime: "getSplineLocationAtDistance",
        description: "World location and travel direction this far along the path from its first point. A Closed Loop wraps around; an open path stops at its ends.",
        searchAliases: ["path", "curve", "follow", "travel", "direction", "tangent"],
        pins: [EXEC_IN, EXEC_OUT, { name: "distance", typeId: "float", direction: "in" },
          { name: "location", typeId: "vec3", direction: "out" }, { name: "direction", typeId: "vec3", direction: "out" }] },
    ],
  },
  {
    classId: "CableComponent",
    variables: [
      { name: "Enabled", typeId: "bool", propertyKey: "enabled" },
      { name: "Cable Length", typeId: "float", propertyKey: "cableLength" },
      { name: "Segments", typeId: "int", propertyKey: "numSegments" },
      { name: "Cable Width", typeId: "float", propertyKey: "cableWidth" },
      { name: "Sides", typeId: "int", propertyKey: "numSides" },
      { name: "Tile Material", typeId: "float", propertyKey: "tileMaterial" },
      { name: "Material", typeId: "asset", typeClassId: "Material", propertyKey: "materialGuid" },
      { name: "Attach Start", typeId: "bool", propertyKey: "attachStart" },
      { name: "Attach End", typeId: "bool", propertyKey: "attachEnd" },
      { name: "End Position", typeId: "vec3", propertyKey: "endPosition" },
      { name: "Target Actor ID", typeId: "string", propertyKey: "targetActorId" },
      { name: "Target Component ID", typeId: "string", propertyKey: "targetComponentId" },
      { name: "Solver Iterations", typeId: "int", propertyKey: "solverIterations" },
      { name: "Enable Stiffness", typeId: "bool", propertyKey: "enableStiffness" },
      { name: "Gravity Scale", typeId: "float", propertyKey: "gravityScale" },
      { name: "Cable Force", typeId: "vec3", propertyKey: "cableForce" },
      { name: "Damping", typeId: "float", propertyKey: "damping" },
      { name: "Substep Time", typeId: "float", propertyKey: "substepTime" },
      { name: "Max Substeps", typeId: "int", propertyKey: "maxSubsteps" },
      { name: "Enable Collision", typeId: "bool", propertyKey: "enableCollision" },
      { name: "Collision Friction", typeId: "float", propertyKey: "collisionFriction" },
      { name: "Sleep Threshold", typeId: "float", propertyKey: "sleepThreshold" },
      { name: "Sleep Delay", typeId: "float", propertyKey: "sleepDelay" },
    ],
    functions: [
      { name: "Set Attach End to", runtime: "setCableAttachEndTo", searchAliases: ["rope", "attach", "detach", "target", "grapple", "hook"],
        description: "Attach the cable's end to an actor, or to a component of one, with End Position as the offset from it. With neither, the end lets go and hangs.",
        pins: [EXEC_IN, EXEC_OUT, { name: "actor", typeId: "object", typeClassId: "Actor", direction: "in", emptyIsValue: true },
          { name: "component", typeId: "object", typeClassId: "ActorComponent", direction: "in", emptyIsValue: true },
          { name: "endPosition", typeId: "vec3", direction: "in" }] },
      { name: "Get Attached Actor", runtime: "getCableAttachedActor", searchAliases: ["rope", "attach", "target"],
        description: "The actor that the cable's end is attached to. None while the end hangs, or is pinned to a place of the cable's own.",
        pins: [EXEC_IN, EXEC_OUT, { name: "actor", typeId: "object", typeClassId: "Actor", direction: "out" }] },
      { name: "Get Attached Component", runtime: "getCableAttachedComponent", searchAliases: ["rope", "attach", "target"],
        description: "The component that the cable's end is attached to. None when it is attached to an actor as a whole, or to nothing.",
        pins: [EXEC_IN, EXEC_OUT, { name: "component", typeId: "object", typeClassId: "ActorComponent", direction: "out" }] },
    ],
  },
  {
    classId: "SpringArmComponent",
    variables: [
      { name: "Arm Length", typeId: "float", propertyKey: "armLength" },
      { name: "Enable Location Lag", typeId: "bool", propertyKey: "enableLocationLag" },
      { name: "Location Lag Speed", typeId: "float", propertyKey: "locationLagSpeed" },
      { name: "Max Location Lag Distance", typeId: "float", propertyKey: "maxLocationLagDistance" },
      { name: "Enable Rotation Lag", typeId: "bool", propertyKey: "enableRotationLag" },
      { name: "Rotation Lag Speed", typeId: "float", propertyKey: "rotationLagSpeed" },
      { name: "Draw Debug Lag", typeId: "bool", propertyKey: "drawDebugLag" },
      { name: "Camera Probe", typeId: "bool", propertyKey: "cameraProbe" },
      { name: "Probe Size", typeId: "float", propertyKey: "probeSize" },
      { name: "Probe Channel", typeId: "string", propertyKey: "probeChannel" },
      { name: "Probe Return Speed", typeId: "float", propertyKey: "probeReturnSpeed" },
    ],
  },
  {
    classId: "FogVolumeComponent",
    variables: [
      { name: "Enabled", typeId: "bool", propertyKey: "enabled" },
      { name: "Shape", typeId: "string", propertyKey: "shape" },
      { name: "Size", typeId: "vec3", propertyKey: "size" },
      { name: "Density", typeId: "float", propertyKey: "density" },
      { name: "Edge Falloff", typeId: "float", propertyKey: "edgeFalloff" },
    ],
  },
  {
    classId: "DecalComponent",
    variables: [
      { name: "Enabled", typeId: "bool", propertyKey: "enabled" },
      { name: "Material", typeId: "asset", typeClassId: "Material", propertyKey: "materialGuid" },
      { name: "Tint", typeId: "color", propertyKey: "tint" },
      { name: "Opacity", typeId: "float", propertyKey: "opacity" },
      { name: "Size", typeId: "vec3", propertyKey: "size" },
      { name: "Fade Angle", typeId: "float", propertyKey: "fadeAngle" },
      { name: "Sort Order", typeId: "int", propertyKey: "sortOrder" },
      { name: "Cull Distance", typeId: "float", propertyKey: "cullDistance" },
    ],
  },
  {
    classId: "MirrorComponent",
    variables: [
      { name: "Enabled", typeId: "bool", propertyKey: "enabled" },
      { name: "Reflects", typeId: "string", propertyKey: "reflects" },
      { name: "Width", typeId: "float", propertyKey: "width" },
      { name: "Height", typeId: "float", propertyKey: "height" },
      { name: "Resolution Scale", typeId: "float", propertyKey: "resolutionScale" },
      { name: "Update Rate", typeId: "string", propertyKey: "updateRate" },
      { name: "Tint", typeId: "color", propertyKey: "tint" },
      { name: "Material", typeId: "asset", typeClassId: "Material", propertyKey: "materialGuid" },
    ],
  },
  {
    classId: "PortalComponent",
    variables: [
      { name: "Enabled", typeId: "bool", propertyKey: "enabled" },
      { name: "Link to", typeId: "object", typeClassId: "PortalComponent", propertyKey: "linkTo" },
      { name: "Width", typeId: "float", propertyKey: "width" },
      { name: "Height", typeId: "float", propertyKey: "height" },
      { name: "Material", typeId: "asset", typeClassId: "Material", propertyKey: "materialGuid" },
      { name: "Teleport Enabled", typeId: "bool", propertyKey: "teleportEnabled" },
      { name: "Max Recursion", typeId: "int", propertyKey: "maxRecursion" },
      { name: "Max View Distance", typeId: "float", propertyKey: "maxViewDistance" },
      { name: "Resolution Scale", typeId: "float", propertyKey: "resolutionScale" },
    ],
    functions: [
      { name: "Enable Portal", runtime: "enablePortal", searchAliases: ["open", "turn on"], description: "Show and lead through this portal again.", pins: [EXEC_IN, EXEC_OUT] },
      { name: "Disable Portal", runtime: "disablePortal", searchAliases: ["close", "turn off"], description: "Hide this portal: it draws no view and nothing goes through.", pins: [EXEC_IN, EXEC_OUT] },
      { name: "Enable Teleport", runtime: "enablePortalTeleport", searchAliases: ["portal", "travel"], description: "Let actors through this portal again.", pins: [EXEC_IN, EXEC_OUT] },
      { name: "Disable Teleport", runtime: "disablePortalTeleport", searchAliases: ["portal", "travel", "window"], description: "Keep actors from going through; the portal still shows its view.", pins: [EXEC_IN, EXEC_OUT] },
      {
        name: "Link Portal", runtime: "linkPortal", searchAliases: ["connect", "link to", "unlink"],
        description: "Set the portal this one shows and leads to. Nothing connected unlinks it; its own portal makes it turn back.",
        pins: [EXEC_IN, EXEC_OUT, { name: "linkTo", typeId: "object", typeClassId: "PortalComponent", direction: "in", emptyIsValue: true }, { name: "success", typeId: "bool", direction: "out" }],
      },
    ],
    events: PORTAL_EVENTS,
  },
  {
    classId: "ReflectionProbeComponent",
    variables: [
      { name: "Enabled", typeId: "bool", propertyKey: "enabled" },
      { name: "Size", typeId: "vec3", propertyKey: "size" },
      { name: "Resolution", typeId: "int", propertyKey: "resolution" },
    ],
  },
  {
    classId: "AreaRectLightComponent",
    variables: [
      { name: "Enabled", typeId: "bool", propertyKey: "enabled" },
      { name: "Width", typeId: "float", propertyKey: "width" },
      { name: "Height", typeId: "float", propertyKey: "height" },
      { name: "Color", typeId: "color", propertyKey: "color" },
      { name: "Intensity", typeId: "float", propertyKey: "intensity" },
      { name: "Emission Texture", typeId: "asset", typeClassId: "Texture", propertyKey: "textureGuid" },
    ],
  },
  {
    classId: "AudioComponent",
    variables: [
      { name: "Volume", typeId: "float", propertyKey: "volume" },
      { name: "Loop", typeId: "bool", propertyKey: "loop" },
      {
        name: "Audio",
        typeId: "asset",
        typeClassId: "Audio",
        propertyKey: "audioAssetGuid",
      },
    ],
    functions: [
      { name: "Play", runtime: "playAudio", pins: [EXEC_IN, EXEC_OUT] },
      { name: "Stop", runtime: "stopAudio", pins: [EXEC_IN, EXEC_OUT] },
    ],
    events: [AUDIO_FINISHED],
  },
  {
    classId: "ParticleComponent",
    variables: [
      {
        name: "Particle System",
        typeId: "asset",
        typeClassId: "ParticleSystem",
        propertyKey: "particleSystemGuid",
      },
      { name: "Retrigger", typeId: "string", propertyKey: "retrigger" },
      ...SORTING_VARIABLES,
    ],
    functions: [
      { name: "Play", runtime: "playParticles", pins: [EXEC_IN, EXEC_OUT] },
      {
        name: "Restart",
        runtime: "restartParticles",
        description: "Cuts the particles on screen and plays from the start, whatever Retrigger says; looping systems too.",
        pins: [EXEC_IN, EXEC_OUT],
      },
      { name: "Stop", runtime: "stopParticles", pins: [EXEC_IN, EXEC_OUT] },
      {
        name: "Is Playing",
        runtime: "isParticlesPlaying",
        description: "True from Play until a Once system finishes, Stop is called, or the system cannot play.",
        pins: [{ name: "playing", typeId: "bool", direction: "out" }],
      },
      {
        name: "Emit Burst",
        runtime: "emitParticleBurst",
        description: "Emits Count extra particles from every emitter slot, or only the one at Slot. Does nothing unless the component is playing.",
        searchAliases: ["burst", "emit particles"],
        pins: [
          EXEC_IN,
          EXEC_OUT,
          { name: "count", typeId: "int", direction: "in", defaultValue: 10 },
          { name: "slot", typeId: "int", direction: "in", defaultValue: -1 },
        ],
      },
      ...PARTICLE_PARAMETER_FUNCTIONS,
    ],
    events: [PARTICLES_FINISHED],
  },
  {
    classId: "ColliderComponent",
    variables: [
      { name: "Is Trigger", typeId: "bool", propertyKey: "isTrigger" },
      { name: "Friction", typeId: "float", propertyKey: "friction" },
      { name: "Restitution", typeId: "float", propertyKey: "restitution" },
      { name: "Layer", typeId: "int", propertyKey: "layer" },
      { name: "Mask", typeId: "int", propertyKey: "mask" },
      { name: "Overlap Mask", typeId: "int", propertyKey: "overlapMask" },
      { name: "Render in Game", typeId: "bool", propertyKey: "renderInGame" },
    ],
    events: COLLIDER_EVENTS,
  },
  {
    classId: "RigidBodyComponent",
    variables: [
      { name: "Mass", typeId: "float", propertyKey: "mass" },
      { name: "Gravity Scale", typeId: "float", propertyKey: "gravityScale" },
      { name: "Motion Type", typeId: "string", propertyKey: "motionType" },
      { name: "Linear Damping", typeId: "float", propertyKey: "linearDamping" },
      { name: "Angular Damping", typeId: "float", propertyKey: "angularDamping" },
      { name: "Lock Position X", typeId: "bool", propertyKey: "lockPositionX" },
      { name: "Lock Position Y", typeId: "bool", propertyKey: "lockPositionY" },
      { name: "Lock Position Z", typeId: "bool", propertyKey: "lockPositionZ" },
      { name: "Lock Rotation X", typeId: "bool", propertyKey: "lockRotationX" },
      { name: "Lock Rotation Y", typeId: "bool", propertyKey: "lockRotationY" },
      { name: "Lock Rotation Z", typeId: "bool", propertyKey: "lockRotationZ" },
    ],
    functions: [
      {
        name: "Add Impulse",
        runtime: "addImpulse",
        pins: [
          EXEC_IN,
          EXEC_OUT,
          { name: "impulse", typeId: "vec3", direction: "in" },
          { name: "strength", typeId: "float", direction: "in", defaultValue: 1 },
        ],
      },
    ],
  },
  {
    classId: "PhysicsConstraintComponent",
    variables: [
      { name: "Enabled", typeId: "bool", propertyKey: "enabled" },
      { name: "Kind", typeId: "string", propertyKey: "kind" },
      { name: "Target Actor ID", typeId: "string", propertyKey: "targetActorId" },
      { name: "Collide Connected", typeId: "bool", propertyKey: "collideConnected" },
      { name: "Anchor A", typeId: "vec3", propertyKey: "anchorA" },
      { name: "Anchor B", typeId: "vec3", propertyKey: "anchorB" },
      { name: "Axis A", typeId: "vec3", propertyKey: "axisA" },
      { name: "Axis B", typeId: "vec3", propertyKey: "axisB" },
      { name: "Reference Axis A", typeId: "vec3", propertyKey: "referenceAxisA" },
      { name: "Reference Axis B", typeId: "vec3", propertyKey: "referenceAxisB" },
      { name: "Frame A", typeId: "quat", propertyKey: "frameA" },
      { name: "Frame B", typeId: "quat", propertyKey: "frameB" },
      { name: "Limits Enabled", typeId: "bool", propertyKey: "limitsEnabled" },
      { name: "Minimum Angle", typeId: "float", propertyKey: "minAngle" },
      { name: "Maximum Angle", typeId: "float", propertyKey: "maxAngle" },
      { name: "Distance", typeId: "float", propertyKey: "distance" },
    ],
    functions: [{
      name: "Set Connected Actor",
      runtime: "setConstraintTarget",
      pins: [EXEC_IN, EXEC_OUT, { name: "actor", typeId: "object", typeClassId: "Actor", direction: "in" }],
    }],
  },
  {
    classId: "RagdollComponent",
    variables: [
      { name: "Enabled", typeId: "bool", propertyKey: "enabled" },
      { name: "Status", typeId: "string", propertyKey: "status", getOnly: true },
      { name: "Total Mass", typeId: "float", propertyKey: "totalMass" },
      { name: "Radius", typeId: "float", propertyKey: "radius" },
      { name: "Angular Limit", typeId: "float", propertyKey: "angularLimit" },
      { name: "Linear Damping", typeId: "float", propertyKey: "linearDamping" },
      { name: "Angular Damping", typeId: "float", propertyKey: "angularDamping" },
      { name: "Friction", typeId: "float", propertyKey: "friction" },
      { name: "Restitution", typeId: "float", propertyKey: "restitution" },
      { name: "Layer", typeId: "int", propertyKey: "layer" },
      { name: "Mask", typeId: "int", propertyKey: "mask" },
      { name: "Overlap Mask", typeId: "int", propertyKey: "overlapMask" },
    ],
    functions: [{
      name: "Add Impulse", runtime: "addImpulse",
      pins: [EXEC_IN, EXEC_OUT, { name: "impulse", typeId: "vec3", direction: "in" },
        { name: "strength", typeId: "float", direction: "in", defaultValue: 1 }],
    }],
  },
  {
    classId: "MovementComponent",
    variables: [
      { name: "Enabled", typeId: "bool", propertyKey: "enabled" },
      { name: "Input Space", typeId: "string", propertyKey: "inputSpace" },
      { name: "Input Yaw", typeId: "float", propertyKey: "inputYaw" },
      { name: "Input Scale", typeId: "float", propertyKey: "inputScale" },
      { name: "Dead Zone", typeId: "float", propertyKey: "deadZone" },
      { name: "Max Speed", typeId: "float", propertyKey: "maxSpeed" },
      { name: "Acceleration", typeId: "float", propertyKey: "acceleration" },
      { name: "Braking", typeId: "float", propertyKey: "braking" },
      { name: "Air Control", typeId: "float", propertyKey: "airControl" },
      { name: "Gravity Scale", typeId: "float", propertyKey: "gravityScale" },
      { name: "Jump Speed", typeId: "float", propertyKey: "jumpSpeed" },
      { name: "Max Fall Speed", typeId: "float", propertyKey: "maxFallSpeed" },
      { name: "Radius", typeId: "float", propertyKey: "radius" },
      { name: "Height", typeId: "float", propertyKey: "height" },
      { name: "Max Slope Angle", typeId: "float", propertyKey: "maxSlopeAngle" },
      { name: "Ground Snap Distance", typeId: "float", propertyKey: "groundSnapDistance" },
      { name: "Coyote Time", typeId: "float", propertyKey: "coyoteTime" },
      { name: "Jump Buffer Time", typeId: "float", propertyKey: "jumpBufferTime" },
      { name: "Velocity", typeId: "vec3", propertyKey: "velocity", getOnly: true },
      { name: "Speed", typeId: "float", propertyKey: "speed", getOnly: true },
      { name: "Is Grounded", typeId: "bool", propertyKey: "isGrounded", getOnly: true },
      { name: "Is in Air", typeId: "bool", propertyKey: "isInAir", getOnly: true },
      { name: "Is Moving", typeId: "bool", propertyKey: "isMoving", getOnly: true },
    ],
    functions: [
      {
        name: "Convert Input", runtime: "convertMovementInput",
        description: "Convert a Vec2 to a world direction using Dead Zone and Input Scale. 3D maps X/Y to X/Z with Input Space and yaw in degrees; 2D uses X only, or X and Y without gravity.",
        pins: [EXEC_IN, EXEC_OUT, { name: "input", typeId: "vec2", direction: "in" }, { name: "yaw", typeId: "float", direction: "in" }, { name: "direction", typeId: "vec3", direction: "out" }],
      },
      {
        name: "Set Movement Input", runtime: "setMovementInput",
        description: "Keep this world direction until replaced. Connect Input Axis Held through Convert Input, then send a zero direction on Released to stop accelerating.",
        pins: [EXEC_IN, EXEC_OUT, { name: "direction", typeId: "vec3", direction: "in" }],
      },
      {
        name: "Add Movement Input", runtime: "addMovementInput",
        description: "Add a world direction for the next physics tick only. Call again each tick while held; contributions combine with Set Movement Input and are limited to full strength.",
        pins: [EXEC_IN, EXEC_OUT, { name: "direction", typeId: "vec3", direction: "in" }],
      },
      {
        name: "Set Velocity", runtime: "setMovementVelocity",
        description: "Replace world velocity in units per second. Movement input, braking, gravity and collisions continue to affect it.",
        pins: [EXEC_IN, EXEC_OUT, { name: "velocity", typeId: "vec3", direction: "in" }],
      },
      {
        name: "Add Velocity", runtime: "addMovementVelocity",
        description: "Add a world velocity change in units per second, such as knockback or a launch. Movement and gravity continue afterward.",
        pins: [EXEC_IN, EXEC_OUT, { name: "velocity", typeId: "vec3", direction: "in" }],
      },
      { name: "Jump", runtime: "jumpMovement", description: "Request a jump using Jump Speed, Coyote Time and Jump Buffer Time; nothing happens without gravity. Connect an Input Action Started pin; holding the call can request another jump after landing.", pins: [EXEC_IN, EXEC_OUT] },
      { name: "Stop Immediately", runtime: "stopMovementImmediately", description: "Clear velocity, persistent input and any buffered jump. Future input and gravity can move the actor again.", pins: [EXEC_IN, EXEC_OUT] },
    ],
    events: MOVEMENT_EVENTS,
  },
  {
    classId: "NavAgentComponent",
    variables: [
      { name: "Radius", typeId: "float", propertyKey: "radius" },
      { name: "Height", typeId: "float", propertyKey: "height" },
      { name: "Max Speed", typeId: "float", propertyKey: "maxSpeed" },
      { name: "Max Acceleration", typeId: "float", propertyKey: "maxAcceleration" },
    ],
    functions: [
      {
        name: "Move to",
        runtime: "moveTo",
        pins: [
          EXEC_IN,
          EXEC_OUT,
          { name: "destination", typeId: "vec3", direction: "in" },
        ],
      },
      {
        name: "Stop Movement",
        runtime: "stopMovement",
        pins: [EXEC_IN, EXEC_OUT],
      },
    ],
  },
  {
    classId: "2DJoystickComponent",
    variables: [
      { name: "Opacity", typeId: "float", propertyKey: "opacity" },
      { name: "Tint", typeId: "color", propertyKey: "tint" },
      { name: "Enabled", typeId: "bool", propertyKey: "enabled" },
      { name: "Background Material", typeId: "asset", typeClassId: "Material", propertyKey: "backgroundMaterialGuid" },
      { name: "Joystick Material", typeId: "asset", typeClassId: "Material", propertyKey: "joystickMaterialGuid" },
      { name: "Background Radius", typeId: "float", propertyKey: "radius" },
      { name: "Joystick Radius", typeId: "float", propertyKey: "joystickRadius" },
      { name: "Dead Zone", typeId: "float", propertyKey: "deadZone" },
      { name: "Horizontal Axis", typeId: "string", propertyKey: "horizontalControl" },
      { name: "Vertical Axis", typeId: "string", propertyKey: "verticalControl" },
      { name: "Movement Vector 2D", typeId: "vec2", propertyKey: "movementVector2D", getOnly: true },
    ],
  },
  {
    classId: "2DButtonComponent",
    variables: [
      HIT_TEST,
      { name: "Is Enabled", typeId: "bool", propertyKey: "enabled" },
      { name: "Hovered", typeId: "bool", propertyKey: "hovered", getOnly: true },
      { name: "Pressed", typeId: "bool", propertyKey: "pressed", getOnly: true },
      { name: "Normal Material", typeId: "asset", typeClassId: "Material", propertyKey: "normalMaterialGuid" },
      { name: "Hovered Material", typeId: "asset", typeClassId: "Material", propertyKey: "hoveredMaterialGuid" },
      { name: "Pressed Material", typeId: "asset", typeClassId: "Material", propertyKey: "pressedMaterialGuid" },
      { name: "Disabled Material", typeId: "asset", typeClassId: "Material", propertyKey: "disabledMaterialGuid" },
      { name: "Focused Material", typeId: "asset", typeClassId: "Material", propertyKey: "focusedMaterialGuid" },
      ...FOCUS_VARIABLES,
    ],
    events: [...BUTTON_MOUSE_EVENTS, ...FOCUS_EVENTS],
    functions: FOCUS_FUNCTIONS,
  },
  {
    classId: "2DFocusTargetComponent",
    variables: FOCUS_VARIABLES,
    events: FOCUS_EVENTS,
    functions: FOCUS_FUNCTIONS,
  },
  {
    classId: "2DTextureComponent",
    variables: [
      { name: "Opacity", typeId: "float", propertyKey: "opacity" },
      { name: "Tint", typeId: "color", propertyKey: "tint" },
      {
        name: "Texture",
        typeId: "asset",
        typeClassId: "Texture",
        propertyKey: "textureGuid",
      },
      HIT_TEST,
    ],
  },
  {
    classId: "2DMaterialComponent",
    variables: [
      { name: "Opacity", typeId: "float", propertyKey: "opacity" },
      { name: "Tint", typeId: "color", propertyKey: "tint" },
      {
        name: "Material",
        typeId: "asset",
        typeClassId: "Material",
        propertyKey: "materialGuid",
      },
      HIT_TEST,
    ],
  },
  {
    classId: "2DPanelComponent",
    variables: [
      { name: "Opacity", typeId: "float", propertyKey: "opacity" },
      { name: "Tint", typeId: "color", propertyKey: "tint" },
      { name: "Source", typeId: "string", propertyKey: "source" },
      {
        name: "Texture",
        typeId: "asset",
        typeClassId: "Texture",
        propertyKey: "textureGuid",
      },
      {
        name: "Material",
        typeId: "asset",
        typeClassId: "Material",
        propertyKey: "materialGuid",
      },
      { name: "Margin Left", typeId: "float", propertyKey: "marginLeft" },
      { name: "Margin Right", typeId: "float", propertyKey: "marginRight" },
      { name: "Margin Top", typeId: "float", propertyKey: "marginTop" },
      { name: "Margin Bottom", typeId: "float", propertyKey: "marginBottom" },
      HIT_TEST,
    ],
  },
  {
    classId: "2DBackgroundBlurComponent",
    variables: [
      { name: "Blur Strength", typeId: "float", propertyKey: "blurStrength" },
      { name: "Corner Radius", typeId: "float", propertyKey: "cornerRadius" },
      { name: "Opacity", typeId: "float", propertyKey: "opacity" },
      { name: "Tint", typeId: "color", propertyKey: "tint" },
      HIT_TEST,
    ],
  },
  {
    classId: "2DPostProcessingPanelComponent",
    variables: [
      { name: "Enabled", typeId: "bool", propertyKey: "enabled" },
      { name: "Material", typeId: "asset", typeClassId: "Material", propertyKey: "materialGuid" },
      // Its pass's live parameters, written with the Material Parameter nodes.
      { name: "Material Object", typeId: "object", typeClassId: "MaterialObject", propertyKey: "materialObject", getOnly: true },
    ],
  },
];

const OPACITY_VARIABLE: EngineScriptVariable = { name: "Opacity", typeId: "float", propertyKey: "opacity" };
/**
 * Every 2D class with an Opacity (`supportsOverlayOpacity`) has the Opacity variable: the element's own value, which
 * multiplies everything under it as it draws (its inherited multiplier is never read or written here).
 */
const COMPONENT_CLASS_SCRIPT_APIS: readonly EngineClassScriptApi[] = AUTHORED_CLASS_SCRIPT_APIS.map((api) =>
  supportsOverlayOpacity(api.classId) && !api.variables?.some((variable) => variable.propertyKey === "opacity")
    ? { ...api, variables: [OPACITY_VARIABLE, ...api.variables ?? []] } : api);

const AUTHORED_BY_CLASS_ID = new Map(COMPONENT_CLASS_SCRIPT_APIS.map((api) => [api.classId, api]));

/** A component event as the dispatcher its default actor declares: the event's values become the inputs. */
function eventDispatcher(event: EngineScriptEvent): EngineScriptDispatcher {
  return { name: event.name, pins: (event.params ?? []).map((pin) => ({ ...pin, direction: "in" as const })) };
}

/**
 * The names a default actor class's wrappers may not take, because its parent declares a catalog member of that name
 * (a 2D element's Scene Layer Actor variables): the actor's own member wins.
 */
function parentMemberNames(parent: string): ReadonlySet<string> {
  const api = AUTHORED_BY_CLASS_ID.get(parent);
  return new Set([
    ...(api?.variables ?? []).map((entry) => entry.name),
    ...(api?.functions ?? []).map((entry) => entry.name),
    ...(api?.dispatchers ?? []).map((entry) => entry.name),
  ]);
}

/**
 * Per default actor class, the component members left out because the actor's parent has a member of the same name
 * (kept as the parent's). Recorded so a new collision is a decision, not an accident (`engine-script-api.test.ts`).
 */
export const DEFAULT_ACTOR_WRAPPER_COLLISIONS: Readonly<Record<string, readonly string[]>> = Object.fromEntries(
  ENGINE_DEFAULT_ACTOR_CLASSES.flatMap((entry) => {
    const component = AUTHORED_BY_CLASS_ID.get(entry.componentClassId);
    const taken = parentMemberNames(entry.parent);
    const names = [
      ...(component?.variables ?? []).map((member) => member.name),
      ...(component?.functions ?? []).map((member) => member.name),
      ...(component?.events ?? []).map((member) => member.name),
      ...(component?.dispatchers ?? []).map((member) => member.name),
    ].filter((name) => taken.has(name));
    return names.length > 0 ? [[entry.classId, names]] : [];
  }),
);

/**
 * The generated wrappers of each default actor class: its component's variables and functions, and its component
 * events as Event Dispatchers the engine fires on the actor (scripts Bind to them on an actor reference). A member
 * whose name the actor's parent already declares is left out. RenderTargetCapture and SceneStreamingActor keep
 * their hand-written nodes besides.
 */
const DEFAULT_ACTOR_CLASS_SCRIPT_APIS: readonly EngineClassScriptApi[] = ENGINE_DEFAULT_ACTOR_CLASSES.flatMap((entry) => {
  const component = AUTHORED_BY_CLASS_ID.get(entry.componentClassId);
  if (!component) return [];
  const taken = parentMemberNames(entry.parent);
  const free = <T extends { name: string }>(members: readonly T[] | undefined) => (members ?? []).filter((member) => !taken.has(member.name));
  const variables = free(component.variables);
  const functions = free(component.functions);
  const dispatchers = free([...(component.dispatchers ?? []), ...(component.events ?? []).map(eventDispatcher)]);
  if (variables.length === 0 && functions.length === 0 && dispatchers.length === 0) return [];
  return [{
    classId: entry.classId,
    forwardComponentClassId: entry.componentClassId,
    ...(variables.length > 0 ? { variables } : {}),
    ...(functions.length > 0 ? { functions } : {}),
    ...(dispatchers.length > 0 ? { dispatchers } : {}),
  }];
});

export const ENGINE_CLASS_SCRIPT_APIS: readonly EngineClassScriptApi[] = [...COMPONENT_CLASS_SCRIPT_APIS, ...DEFAULT_ACTOR_CLASS_SCRIPT_APIS];

const BY_CLASS_ID = new Map(
  ENGINE_CLASS_SCRIPT_APIS.map((api) => [api.classId, api]),
);

/** Event node type ids → class ids that expose them (e.g. onClick → 2DButton). */
export function engineEventTypeClassIds(): Readonly<
  Record<string, readonly string[]>
> {
  const map = new Map<string, string[]>();
  for (const api of ENGINE_CLASS_SCRIPT_APIS) {
    for (const event of api.events ?? []) {
      const list = map.get(event.eventType) ?? [];
      list.push(api.classId);
      map.set(event.eventType, list);
    }
  }
  return Object.fromEntries(map);
}

export function engineScriptApiFor(
  classId: string,
): EngineClassScriptApi | undefined {
  return BY_CLASS_ID.get(classId);
}

export function engineScriptEventsFor(
  classId: string,
): readonly EngineScriptEvent[] {
  return engineScriptApiFor(classId)?.events ?? [];
}

const OVERRIDABLE_APIS = ENGINE_CLASS_SCRIPT_APIS.filter((api) => (api.overridableFunctions?.length ?? 0) > 0);

/** Engine bases that declare functions for their Classes to override, in catalog order. */
export function engineOverridableFunctionApis(): readonly EngineClassScriptApi[] {
  return OVERRIDABLE_APIS;
}

/**
 * Native lifecycle events for a class, from the nearest engine class in its
 * ancestry (class first, root last) that declares them.
 */
export function engineNativeEventsFor(
  ancestry: readonly string[],
): readonly EngineScriptEvent[] {
  for (const classId of ancestry) {
    const events = engineScriptApiFor(classId)?.nativeEvents;
    if (events) return events;
  }
  return [];
}
