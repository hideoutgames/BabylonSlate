import { jsIdent } from "@haptic/core";
import type { GraphNode } from "./ir";
import type { ScriptEventName } from "./compile-types";

export { jsIdent };

/**
 * The event of every input event entry (Input Action and Axis, Any Key, touch, gamepad
 * connection). The runtime dispatches it on each tick, before Event Tick, to every class in an
 * object's lineage: input events add to a parent's, where a lifecycle event replaces it.
 */
export const INPUT_EVENT = "onInput";

/**
 * The event of Event Physics Tick. The runtime dispatches it before each fixed physics step, only to the objects
 * whose lineage implements it, with the step length as Delta Seconds.
 */
export const PHYSICS_TICK_EVENT = "onPhysicsTick";

/** The events whose Delta Seconds is the time of the run itself (`ctx.deltaSeconds`), not one of the event's arguments. */
export const TICK_EVENTS: ReadonlySet<string> = new Set(["onTick", PHYSICS_TICK_EVENT]);

/**
 * The event of every Animation Event node: an Animation Graph's Animation Object receives it once per event fired,
 * with the event's `name` and `phase` (`event`, `begin`, `end`), and each node runs only for its own name.
 */
export const ANIM_NOTIFY_EVENT = "onAnimNotify";

export const ANIM_NOTIFY_EVENT_TYPE = "anim.event.notify";

/** Catalog id of a Global Event's event node (`Global <Name>`), an entry point of every graph that receives it. */
export const GLOBAL_EVENT_EVENT_TYPE = "globalEvent.event";

/** Catalog id of a Global Event's call node (`Call Global <Name>`). */
export const GLOBAL_EVENT_CALL_TYPE = "globalEvent.call";

/** Prefix of every Global Event's entry event name. */
export const GLOBAL_EVENT_ENTRY_PREFIX = "onGlobalEvent_";

/**
 * The entry event (and export) a Global Event's event node compiles to, unique per asset guid: the
 * guid reaches generated code only through `jsIdent`, so it is a plain identifier whatever it holds.
 */
export function globalEventEntryName(guid: string): string {
  return `${GLOBAL_EVENT_ENTRY_PREFIX}${jsIdent(guid.trim())}`;
}

/** The Global Event asset guid a node names (`globalEventGuid`), trimmed; empty when unset. */
export function globalEventGuidOf(properties: Record<string, unknown>): string {
  const value = properties.globalEventGuid;
  return typeof value === "string" ? value.trim() : "";
}

export const EVENT_BY_TYPE_ID: Record<string, ScriptEventName> = {
  "flow.event.beginPlay": "onBeginPlay",
  "flow.event.scalabilityChanged": "onScalabilityChanged",
  "flow.event.gameLoaded": "onGameLoaded",
  "flow.event.saveMigration": "onSaveMigration",
  "flow.event.tick": "onTick",
  "flow.event.physicsTick": "onPhysicsTick",
  "flow.event.destroyed": "onDestroyed",
  "flow.event.stateRestored": "onStateRestored",
  "flow.event.init": "onInit",
  "flow.event.end": "onEnd",
  "flow.event.firstSceneLoaded": "onFirstSceneLoaded",
  "flow.event.sceneStartLoading": "onSceneStartLoading",
  "flow.event.sceneFinishLoading": "onSceneFinishLoading",
  "flow.event.sceneExit": "onSceneExit",
  "flow.event.sceneLoaded": "onSceneLoaded",
  "flow.event.streamedSceneLoaded": "onStreamedSceneLoaded",
  "flow.event.streamedSceneUnloaded": "onStreamedSceneUnloaded",
  "flow.event.sceneLayerAdded": "onSceneLayerAdded",
  "flow.event.sceneLayerRemoved": "onSceneLayerRemoved",
  "flow.event.sceneActorSpawned": "onSceneActorSpawned",
  "flow.event.sceneActorDestroyed": "onSceneActorDestroyed",
  "flow.event.hit": "onHit",
  "flow.event.beginOverlap": "onBeginOverlap",
  "flow.event.endOverlap": "onEndOverlap",
  "flow.event.commandRun": "onCommandRun",
  "flow.event.editorBeginPlay": "onEditorBeginPlay",
  "flow.event.editorStartup": "onEditorStartup",
  "flow.event.sceneOpen": "onSceneOpen",
  "flow.event.sceneSaved": "onSceneSaved",
  "flow.event.editorShutdown": "onEditorShutdown",
  "flow.event.onMouseEnter": "onMouseEnter",
  "flow.event.onMouseLeave": "onMouseLeave",
  "flow.event.onClick": "onClick",
  "flow.event.onPressStart": "onPressStart",
  "flow.event.onPressEnd": "onPressEnd",
  "flow.event.textChanged": "onTextChanged",
  "flow.event.richTextLetterAppear": "onLetterAppear",
  "flow.event.richTextUpdateLetters": "onUpdateLetters",
  "flow.event.richTextLetterShown": "onLetterShown",
  "flow.event.richTextAppearFinished": "onAppearFinished",
  "flow.event.richTextDisappearFinished": "onDisappearFinished",
  "flow.event.focusEnter": "onFocusEnter",
  "flow.event.focusLeave": "onFocusLeave",
  "flow.event.focusActivate": "onFocusActivate",
  "flow.event.uiValueChanged": "onUIValueChanged",
  "flow.event.uiRangeChanged": "onUIRangeChanged",
  "flow.event.uiCheckedChanged": "onUICheckedChanged",
  "flow.event.uiTextChanged": "onUITextChanged",
  "flow.event.uiTextSubmitted": "onUITextSubmitted",
  "flow.event.uiSelectionChanged": "onUISelectionChanged",
  "flow.event.sceneLayerActorSwitching": "onSceneLayerActorSwitching",
  "flow.event.sceneLayerActorSwitched": "onSceneLayerActorSwitched",
  "flow.event.sceneLayerActorSwitchedTo": "onSceneLayerActorSwitchedTo",
  "flow.event.sceneLayerActorSwitchedFrom": "onSceneLayerActorSwitchedFrom",
  "flow.event.audioFinished": "onAudioFinished",
  "flow.event.particlesFinished": "onParticlesFinished",
  "flow.event.movementStarted": "onMovementStarted",
  "flow.event.movementStopped": "onMovementStopped",
  "flow.event.movementJumped": "onMovementJumped",
  "flow.event.movementLeftGround": "onMovementLeftGround",
  "flow.event.movementLanded": "onMovementLanded",
  "flow.event.portalActorTraveled": "onPortalActorTraveled",
  "flow.event.portalTraveled": "onPortalTraveled",
  "flow.event.navigationGenerationFinished": "onNavigationGenerationFinished",
  "bt.event.activate": "onActivate",
  "bt.event.tick": "onBtTick",
  "bt.event.abort": "onAbort",
  "bt.event.evaluate": "onEvaluate",
  "anim.event.initialize": "onInitializeAnimation",
  "anim.event.update": "onUpdateAnimation",
  // Input event entries gate internally. They run with the tick but are their own
  // event, so a class's input events never replace a parent's Event Tick.
  [ANIM_NOTIFY_EVENT_TYPE]: ANIM_NOTIFY_EVENT,
  "input.actionEvent": INPUT_EVENT,
  "input.axisEvent": INPUT_EVENT,
  "input.onAnyKeyPressed": INPUT_EVENT,
  "input.onGamepadConnected": INPUT_EVENT,
  "input.onGamepadDisconnected": INPUT_EVENT,
  "input.onTouchBegan": INPUT_EVENT,
  "input.onTouchMoved": INPUT_EVENT,
  "input.onTouchEnded": INPUT_EVENT,
};

/** Touch event nodes and the `engine:TouchPhase` records each one runs for. */
export const TOUCH_EVENT_PHASES: Readonly<Record<string, readonly string[]>> = {
  "input.onTouchBegan": ["Began"],
  "input.onTouchMoved": ["Moved"],
  "input.onTouchEnded": ["Ended", "Cancelled"],
};

/** Event On Touch Began, Event On Touch Moved and Event On Touch Ended. */
export function isTouchEventNodeType(typeId: string): boolean {
  return Object.hasOwn(TOUCH_EVENT_PHASES, typeId);
}

/**
 * A node an event runs from: a custom event or a catalog event. Only an Event
 * Graph holds these; a function runs from its own entry node.
 */
export function isEventEntryNodeType(typeId: string): boolean {
  return typeId === "flow.event.custom" || typeId === GLOBAL_EVENT_EVENT_TYPE || Object.hasOwn(EVENT_BY_TYPE_ID, typeId);
}

/** Custom events use the member name; catalog events use EVENT_BY_TYPE_ID. */
export function eventNameForEntry(
  entry: Pick<GraphNode, "typeId" | "properties">,
): ScriptEventName | undefined {
  if (entry.typeId === "flow.event.custom") {
    const raw = entry.properties.name;
    return typeof raw === "string" && raw.length > 0 ? jsIdent(raw) : undefined;
  }
  if (entry.typeId === GLOBAL_EVENT_EVENT_TYPE) {
    const guid = globalEventGuidOf(entry.properties);
    return guid ? globalEventEntryName(guid) : undefined;
  }
  return EVENT_BY_TYPE_ID[entry.typeId];
}

/**
 * Function-local `let` name, prefixed so authored names cannot collide with `ctx`.
 * Not injective: `Move Speed` and `Move_Speed` share one, which validation reports.
 */
export function localVariableIdent(name: string): string {
  return `__lv_${jsIdent(name)}`;
}

/**
 * Input events whose chain runs only on ticks where the input fired; the
 * trace reports their visit inside the gate, not on every tick.
 */
export const GATED_EVENT_TYPE_IDS: ReadonlySet<string> = new Set([
  ANIM_NOTIFY_EVENT_TYPE,
  "input.actionEvent",
  "input.axisEvent",
  "input.onAnyKeyPressed",
  "input.onGamepadConnected",
  "input.onGamepadDisconnected",
  ...Object.keys(TOUCH_EVENT_PHASES),
]);
