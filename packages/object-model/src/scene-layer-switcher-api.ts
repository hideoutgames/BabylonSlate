import { LAYER_CAMERA_VARIABLE } from "./camera-script-api";
import type { EngineClassScriptApi, EngineScriptEvent, EngineScriptPin } from "./engine-script-api";

const EXEC_IN: EngineScriptPin = { name: "exec", typeId: "exec", direction: "in" };
const EXEC_OUT: EngineScriptPin = { name: "then", typeId: "exec", direction: "out" };
const ACTOR_OUT: EngineScriptPin = { name: "actor", typeId: "object", typeClassId: "SceneLayerActor", direction: "out" };

/** What the switching events pass: the actors and indices before and after. */
const SWITCH_ARGS: readonly EngineScriptPin[] = [
  { name: "previousActor", typeId: "object", typeClassId: "SceneLayerActor", direction: "out" },
  { name: "currentActor", typeId: "object", typeClassId: "SceneLayerActor", direction: "out" },
  { name: "previousIndex", typeId: "int", direction: "out" },
  { name: "index", typeId: "int", direction: "out" },
];
/** What Switched To and Switched From pass to the Scene Layer Actor. */
const SWITCHED_TO_FROM_ARGS: readonly EngineScriptPin[] = [
  { name: "switcher", typeId: "object", typeClassId: "SceneLayerActorSwitcher", direction: "out" },
  { name: "index", typeId: "int", direction: "out" },
];

/** Runs on the Game Instance, Game Subsystems, Scene Layers and Scene Layer Actors, never on components. */
export const SCALABILITY_CHANGED_EVENT: EngineScriptEvent = {
  name: "Scalability Changed",
  eventType: "flow.event.scalabilityChanged",
  exportName: "onScalabilityChanged",
  params: [{ name: "settings", typeId: "struct", typeClassId: "engine:ScalabilitySnapshot", direction: "out" }],
};

/** A Scene Layer's own script (`SceneLayer:<guid>`). */
export const SCENE_LAYER_SCRIPT_API: EngineClassScriptApi = {
  classId: "SceneLayer",
  variables: [LAYER_CAMERA_VARIABLE],
  nativeEvents: [SCALABILITY_CHANGED_EVENT],
};

export const SCENE_LAYER_ACTOR_SCRIPT_API: EngineClassScriptApi = {
  classId: "SceneLayerActor",
  variables: [
    { name: "Item Index", typeId: "int", propertyKey: "itemIndex", getOnly: true },
    LAYER_CAMERA_VARIABLE,
  ],
  nativeEvents: [
    SCALABILITY_CHANGED_EVENT,
    { name: "On Scene Layer Actor Switched To", eventType: "flow.event.sceneLayerActorSwitchedTo", exportName: "onSceneLayerActorSwitchedTo", params: SWITCHED_TO_FROM_ARGS },
    { name: "On Scene Layer Actor Switched From", eventType: "flow.event.sceneLayerActorSwitchedFrom", exportName: "onSceneLayerActorSwitchedFrom", params: SWITCHED_TO_FROM_ARGS },
  ],
};

export const SCENE_LAYER_SWITCHER_SCRIPT_API: EngineClassScriptApi = {
  classId: "SceneLayerActorSwitcher",
  variables: [
    { name: "Scene Layer Actors", typeId: "class", typeClassId: "SceneLayerActor", container: "array", propertyKey: "sceneLayerActors" },
    { name: "Initial Index", typeId: "int", propertyKey: "initialIndex" },
    { name: "Current Index", typeId: "int", propertyKey: "currentIndex", getOnly: true },
    { name: "Current Actor", typeId: "object", typeClassId: "SceneLayerActor", propertyKey: "currentActor", getOnly: true },
  ],
  functions: [
    { name: "Switch Scene Layer Actor", runtime: "switchSceneLayerActor", pins: [EXEC_IN, EXEC_OUT, { name: "index", typeId: "int", direction: "in" }, ACTOR_OUT] },
    { name: "Get Current Scene Layer Actor", runtime: "getCurrentSceneLayerActor", pins: [ACTOR_OUT] },
  ],
  nativeEvents: [
    ...(SCENE_LAYER_ACTOR_SCRIPT_API.nativeEvents ?? []),
    { name: "On Scene Layer Actor Switching", eventType: "flow.event.sceneLayerActorSwitching", exportName: "onSceneLayerActorSwitching", params: SWITCH_ARGS },
    { name: "On Scene Layer Actor Switched", eventType: "flow.event.sceneLayerActorSwitched", exportName: "onSceneLayerActorSwitched", params: SWITCH_ARGS },
  ],
};
