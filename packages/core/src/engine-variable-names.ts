import { ACTOR_TAGS_PROPERTY } from "./project";

/**
 * The names an engine class keeps values of its own under in the variable store its objects share with their Class
 * (`EngineObject.variables`): a Class variable of the same name would be the same value, so an actor's `visible` would
 * hide it and its `name` would read the actor's. The compiler reports such a variable (`member.name_used_by_engine`).
 * Each class's are its subclasses' too. Names an engine class also lists as variables of its script API (`propertyKey`)
 * are read from there.
 */
export const ENGINE_VARIABLE_NAMES: Readonly<Record<string, readonly string[]>> = {
  Actor: ["name", "visible", "locked", "parentId", ACTOR_TAGS_PROPERTY],
  SceneLayerActor: [
    "enabled", "visibility", "layoutSlot", "layoutContainer", "layoutSize", "canvasSlot", "renderTransform", "itemIndex", "virtualizedContainerId",
  ],
};
