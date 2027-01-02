/**
 * The events and overridable functions each engine base gives the classes that extend it, and how the engine calls
 * each one. One table: the graph editor's native events for a base (`engineClassEvents`) and a Code class's members
 * (`codeBaseMembersFor`: New Asset's template, validation, completion, the compiled entry points and the runtime's
 * base classes) all read it.
 */
import { ENGINE_COMPONENT_CLASS_IDS, ENGINE_DEFAULT_ACTOR_CLASS_IDS } from "@haptic/core";
import { ClassRegistry } from "./class-registry";
import { isCreatableObjectChain, receivesEngineTick } from "./creatable-objects";
import {
  CUSTOM_EASING_CURVE_CLASS_ID, GAME_SUBSYSTEM_CLASS_ID, RICH_TEXT_2D_APPEAR_MODE_CLASS_ID, RICH_TEXT_2D_DECORATOR_CLASS_ID,
  RICH_TEXT_2D_LETTER_EFFECT_CLASS_ID, SCENE_SUBSYSTEM_CLASS_ID,
} from "./ids";
import {
  ENGINE_CLASS_SCRIPT_APIS, END_EVENT, INIT_EVENT, TICK_EVENT, engineNativeEventsFor, engineScriptApiFor,
  type EngineOverridableFunction, type EngineScriptEvent, type EngineScriptPin,
} from "./engine-script-api";

/** Engine base classes a new Class or Code asset can extend (the New Asset parent picker's engine bases). */
export const ENGINE_BASE_CLASSES = [
  "Object",
  "Actor",
  "RenderTargetCapture",
  "SceneLayerActor",
  "SceneLayerActorSwitcher",
  "SceneStreamingActor",
  // Every default actor class (`ENGINE_DEFAULT_ACTOR_CLASSES`), as RenderTargetCapture and SceneStreamingActor above.
  ...ENGINE_DEFAULT_ACTOR_CLASS_IDS.filter((id) => id !== "RenderTargetCapture" && id !== "SceneStreamingActor"),
  "ActorComponent",
  "GameInstance",
  GAME_SUBSYSTEM_CLASS_ID,
  SCENE_SUBSYSTEM_CLASS_ID,
  "FunctionLibrary",
  "DebugCommand",
  "EditorUtilityObject",
  "EditorFunctionLibrary",
  "BTTask",
  "BTDecorator",
  "BTService",
  RICH_TEXT_2D_APPEAR_MODE_CLASS_ID,
  RICH_TEXT_2D_LETTER_EFFECT_CLASS_ID,
  RICH_TEXT_2D_DECORATOR_CLASS_ID,
  CUSTOM_EASING_CURVE_CLASS_ID,
] as const;

/**
 * The engine bases a Code asset can extend: those whose id is a JavaScript identifier, as `extends <Base>` names it.
 * The 2D default actor classes (`2DTextActor`, …) start with a digit, so only Class assets extend them.
 */
export const ENGINE_CODE_BASE_CLASSES: readonly string[] = ENGINE_BASE_CLASSES.filter((id) => /^[A-Za-z_$][\w$]*$/.test(id));

/** Engine bases whose calls have no object (`this.self` is null), so no engine member could act on one. */
const OBJECTLESS_BASES: ReadonlySet<string> = new Set(["FunctionLibrary", "EditorFunctionLibrary", "DebugCommand"]);

/** Whether a Code class of engine base `base` runs on an object (its `this.self`), which other code can hold a reference to. */
export function codeBaseHasObjects(base: string): boolean {
  return !OBJECTLESS_BASES.has(base);
}

/** Behaviour Tree node bases: a node's Code instance runs on the actor whose tree runs it and is no object of its own. */
const BEHAVIOUR_TREE_NODE_BASES: readonly string[] = ["BTTask", "BTDecorator", "BTService"];

/**
 * Whether a Code class of engine base `base` is the class of the object other code holds a reference to (an Actor, a
 * component, the Game Instance, a subsystem, an Object), so its public members are reached on that reference. False
 * for a base with no object and for a Behaviour Tree node, whose `this.self` is the actor of another class.
 */
export function codeBaseIsReferencedObject(base: string): boolean {
  return codeBaseHasObjects(base) && !engineClassAncestry(base).some((id) => BEHAVIOUR_TREE_NODE_BASES.includes(id));
}

/**
 * The engine bases a Code asset can extend whose objects are one of `classIds` (or descend from one): the bases
 * whose Code classes have a member acting on those classes on `this`. One rule for the editor's member table and the
 * node API manifest's `memberOf`. Empty for classes no Code class can be, such as a Light Component.
 */
export function codeMemberBasesOf(classIds: readonly string[]): string[] {
  return ENGINE_CODE_BASE_CLASSES.filter((base) => !OBJECTLESS_BASES.has(base) && engineClassAncestry(base).some((id) => classIds.includes(id)));
}

/** The engine classes with members of their own that no Code class extends: Code reaches their objects on a reference only. */
const CODE_REFERENCE_CLASSES: readonly string[] = [...new Set<string>([
  ...ENGINE_COMPONENT_CLASS_IDS,
  // A 2D default actor, whose id no `extends` can name, a Layer Camera, a Scene, a Rich Text 2D letter, …
  ...ENGINE_CLASS_SCRIPT_APIS.filter((api) => (api.variables?.length ?? 0) + (api.functions?.length ?? 0) > 0).map((api) => api.classId),
])].filter((id) => !ENGINE_CODE_BASE_CLASSES.includes(id));

/** Every class of `codeReferenceBasesOf`: the engine components, then the others. */
export function codeReferenceClasses(): readonly string[] {
  return CODE_REFERENCE_CLASSES;
}

/**
 * Those of `classIds` whose objects Code reaches on a reference only (`Engine.Component.getComponent(…)`). Their members
 * are installed on a shared base of that class id, as a Code base's are.
 */
export function codeReferenceBasesOf(classIds: readonly string[]): string[] {
  return CODE_REFERENCE_CLASSES.filter((id) => classIds.includes(id));
}

/**
 * An engine class's name in Code: its id, except that a leading `2D`, with which no JavaScript name starts, goes before
 * `Component` or `Actor`, where engine classes such as `RichText2DLetter` and `Light2DActor` have it
 * (`2DSliderComponent` is `Slider2DComponent`).
 */
export function codeEngineClassName(classId: string): string {
  return classId.replace(/^2D(\w+)(Component|Actor)$/, (_, name: string, kind: string) => `${name}2D${kind}`);
}

const byCodeName = (classIds: readonly string[]): ReadonlyMap<string, string> => new Map(classIds.map((id) => [codeEngineClassName(id), id]));

/** Actor Component and every engine component class, by its name in Code (`codeEngineClassName`). */
export const CODE_COMPONENT_CLASSES = byCodeName(["ActorComponent", ...ENGINE_COMPONENT_CLASS_IDS]);

/**
 * The engine classes that are values in Code, by name: the bases a Class can extend, the 2D default actors included, and
 * the components. `Object` is JavaScript's own.
 */
export const CODE_ENGINE_CLASSES = byCodeName([...ENGINE_BASE_CLASSES.filter((id) => id !== "Object"), ...ENGINE_COMPONENT_CLASS_IDS]);

/** Whether a Code class of engine base `base` has `tickOnPause`: an actor or the Game Instance, which Tick on Pause is a setting of. */
export function codeBaseTicksOnPause(base: string): boolean {
  return engineClassAncestry(base).some((id) => id === "Actor" || id === "GameInstance");
}

/** Whether a Code class of engine base `base` has `beginPlayOnLoad`: an actor that a save can hold. */
export function codeBaseBeginsOnLoad(base: string): boolean {
  const ancestry = engineClassAncestry(base);
  return ancestry.includes("Actor") && !ancestry.includes("SceneLayerActor");
}

const DELTA_SECONDS: EngineScriptPin = { name: "deltaSeconds", typeId: "float", direction: "out" };

/**
 * Event Physics Tick: opt-in (never in a template), before each fixed physics step with the step length as its
 * delta. Only the owners of the bodies a step simulates get it: Actors, components and Scene and Scene Layer scripts.
 */
const PHYSICS_TICK_EVENT: EngineScriptEvent = {
  name: "Physics Tick",
  eventType: "flow.event.physicsTick",
  exportName: "onPhysicsTick",
  params: [DELTA_SECONDS],
};

/** Begin Play, Tick, Physics Tick and Destroyed: every Actor and component (and Scene and Scene Layer scripts). */
export const ACTOR_LIFECYCLE_EVENTS: readonly EngineScriptEvent[] = [
  { name: "Begin Play", eventType: "flow.event.beginPlay", exportName: "onBeginPlay" },
  TICK_EVENT,
  PHYSICS_TICK_EVENT,
  { name: "Destroyed", eventType: "flow.event.destroyed", exportName: "onDestroyed" },
];

/** Events whose delta is the call's own (`ctx.deltaSeconds`), not an argument: a tick's frame or a physics step. */
const CALL_DELTA_EVENT_TYPES: ReadonlySet<string> = new Set([TICK_EVENT.eventType, PHYSICS_TICK_EVENT.eventType, "bt.event.tick"]);

/** A Behaviour Tree task's events: the engine reads its result from Finish Execute (a Code method's return). */
export const BT_TASK_EVENTS: readonly EngineScriptEvent[] = [
  { name: "On Activate", eventType: "bt.event.activate", exportName: "onActivate" },
  { name: "On Tick", eventType: "bt.event.tick", exportName: "onBtTick", params: [DELTA_SECONDS] },
  { name: "On Abort", eventType: "bt.event.abort", exportName: "onAbort" },
];
/** A Behaviour Tree decorator's condition: Return Condition (a Code method's return). */
export const BT_DECORATOR_EVENTS: readonly EngineScriptEvent[] = [
  { name: "On Evaluate", eventType: "bt.event.evaluate", exportName: "onEvaluate" },
];
/** A Behaviour Tree service's tick while its node is active. */
export const BT_SERVICE_EVENTS: readonly EngineScriptEvent[] = [BT_TASK_EVENTS[1]!];

/** An Editor Utility Object's events, which the editor's utility host fires. */
export const EDITOR_UTILITY_EVENTS: readonly EngineScriptEvent[] = [
  { name: "On Editor Begin Play", eventType: "flow.event.editorBeginPlay", exportName: "onEditorBeginPlay" },
  { name: "On Editor Startup", eventType: "flow.event.editorStartup", exportName: "onEditorStartup" },
  { name: "On Scene Open", eventType: "flow.event.sceneOpen", exportName: "onSceneOpen" },
  { name: "On Scene Saved", eventType: "flow.event.sceneSaved", exportName: "onSceneSaved" },
  { name: "On Editor Shutdown", eventType: "flow.event.editorShutdown", exportName: "onEditorShutdown" },
];

/** A Debug Command's run, with the command's arguments (its parameters are the class's own). */
export const COMMAND_RUN_EVENT: EngineScriptEvent = { name: "On Command Run", eventType: "flow.event.commandRun", exportName: "onCommandRun" };

/**
 * The native events of a class whose ancestry (class first) is `chain`, before what a graph adds (Scene and Scene
 * Layer scripts, the Tickable Object interface): editor utility, Behaviour Tree and library bases have only their
 * own; Actors and components Begin Play, Tick, Physics Tick and Destroyed; then the events the engine catalog declares for the
 * lineage (`engineNativeEventsFor`), On Init for an Object `Create Object` makes, and a Debug Command's run.
 */
export function engineClassEvents(chain: readonly string[]): readonly EngineScriptEvent[] {
  if (chain.includes("EditorUtilityObject")) return EDITOR_UTILITY_EVENTS;
  if (chain.includes("BTTask")) return BT_TASK_EVENTS;
  if (chain.includes("BTDecorator")) return BT_DECORATOR_EVENTS;
  if (chain.includes("BTService")) return BT_SERVICE_EVENTS;
  if (chain.includes("FunctionLibrary") || chain.includes("EditorFunctionLibrary")) return [];
  const events: EngineScriptEvent[] = [];
  if (chain.includes("Actor") || chain.includes("ActorComponent")) events.push(...ACTOR_LIFECYCLE_EVENTS);
  for (const event of engineNativeEventsFor(chain)) {
    if (!events.some((entry) => entry.eventType === event.eventType)) events.push(event);
  }
  if (isCreatableObjectChain(chain) && !events.some((entry) => entry.eventType === INIT_EVENT.eventType)) events.push(INIT_EVENT);
  if (chain.includes("DebugCommand")) events.push(COMMAND_RUN_EVENT);
  return events;
}

/** The functions the nearest engine base in `chain` that declares any lets its Classes override. */
export function engineClassOverridableFunctions(chain: readonly string[]): readonly EngineOverridableFunction[] {
  for (const classId of chain) {
    const functions = engineScriptApiFor(classId)?.overridableFunctions;
    if (functions?.length) return functions;
  }
  return [];
}

/**
 * How a Code method's parameter gets its value: `ctx.args[key]`, the call's delta seconds, or the component that sent
 * a component event (`ctx.eventComponent`).
 */
export type CodeBaseMemberArg = { kind: "arg"; key: string } | { kind: "deltaSeconds" } | { kind: "component" };

export interface CodeBaseMemberParam {
  /** The parameter's name in the generated method. */
  name: string;
  /** Its TypeScript annotation (types are stripped, never checked). */
  type: string;
  source: CodeBaseMemberArg;
}

/**
 * What the runtime does with the method's result: `output` returns `{ [output]: result }` (an overridable
 * function's output pin); `btStatus` finishes a Behaviour Tree task with `"success"` or `"failure"`; `btCondition`
 * sets a decorator's condition; `commandOutput` reports a string as the Debug Command's output.
 */
export type CodeBaseMemberResult = { kind: "output"; output: string } | { kind: "btStatus" } | { kind: "btCondition" } | { kind: "commandOutput" };

export interface CodeBaseMember {
  /** The method name a Code class defines it as (`beginPlay`, `evaluate`, `getKeys`). */
  name: string;
  kind: "event" | "function";
  /** The member's name as the editor shows it (`Begin Play`, `Get Keys`). */
  title: string;
  params: readonly CodeBaseMemberParam[];
  /** The TypeScript return annotation, when the engine reads a result. */
  returns?: string;
  result?: CodeBaseMemberResult;
  /** The export the runtime calls (an event's `exportName`, a function's Class export name). */
  entry: string;
  /** The event node type, for events. */
  eventType?: string;
  /** The base class's implementation: what `super.<name>()` returns (the engine's behaviour with no override). */
  fallback?: { input: number } | { value: unknown };
  description?: string;
  /** Whether New Asset's template writes it: a base's lifecycle where it has one, else every member. */
  template: boolean;
  /**
   * A component event (`COMPONENT_EVENTS`): it runs for any component of the actor that sends it, which is its last
   * parameter. Only Actor and Actor Component bases have these members.
   */
  componentEvent?: true;
  /**
   * A component event the engine also sends the actor itself, with no component (`UNBOUND_COMPONENT_EVENT_TYPES`): its
   * method runs then too, with `component` null, so the parameter is typed `ActorComponent | null`.
   */
  unboundToo?: true;
}

/** One engine base's members, as every Code reader takes them. */
export interface CodeBaseMembers {
  classId: string;
  members: readonly CodeBaseMember[];
}

/** Events a Code class writes under another name than the event's export (`onBtTick` → `tick`, `onCommandRun` → `run`). */
const METHOD_NAMES: Readonly<Record<string, string>> = {
  "bt.event.tick": "tick",
  "flow.event.commandRun": "run",
};

/** The lifecycle events: where a base has any, its template holds just these. */
const LIFECYCLE_EVENT_TYPES: ReadonlySet<string> = new Set([
  "flow.event.beginPlay", INIT_EVENT.eventType, TICK_EVENT.eventType, "flow.event.destroyed", END_EVENT.eventType,
]);

const BT_STATUS = `"success" | "failure" | "running"`;

/** Results the engine reads from an event (Finish Execute, Return Condition, a command's output), by event type. */
const EVENT_RESULTS: Readonly<Record<string, Pick<CodeBaseMember, "returns" | "result" | "fallback">>> = {
  "bt.event.activate": { returns: BT_STATUS, result: { kind: "btStatus" }, fallback: { value: "running" } },
  "bt.event.tick": { returns: BT_STATUS, result: { kind: "btStatus" }, fallback: { value: "running" } },
  "bt.event.evaluate": { returns: "boolean", result: { kind: "btCondition" }, fallback: { value: true } },
  "flow.event.commandRun": { result: { kind: "commandOutput" } },
};

const TS_SCALARS: Readonly<Record<string, string>> = {
  float: "number", int: "number", bool: "boolean", string: "string", name: "string",
  vec2: "Vector2", vec3: "Vector3", vec4: "Vector4", color: "Color", rotator: "Rotator", transform: "Transform",
};

/** The TypeScript annotation a Code method writes for a pin. */
export function codeTypeForPin(pin: Pick<EngineScriptPin, "typeId" | "typeClassId" | "container">): string {
  let type = TS_SCALARS[pin.typeId];
  if (!type) {
    const named = (pin.typeClassId ?? "").replace(/^engine:/, "");
    if (/^[A-Za-z_$][\w$]*$/.test(named)) type = named;
    else if (pin.typeId === "object") type = named.endsWith("Component") ? "ActorComponent" : "object";
    else type = "unknown";
  }
  return pin.container === "array" ? `${type}[]` : type;
}

/** An event's method name: its export without `on`, camelCased with a leading acronym lowered (`onUIValueChanged` → `uiValueChanged`). */
function eventMethodName(exportName: string): string {
  const name = exportName.replace(/^on(?=[A-Z])/, "");
  const acronym = /^[A-Z]+(?=[A-Z][a-z])/.exec(name)?.[0];
  return acronym && acronym.length > 1 ? acronym.toLowerCase() + name.slice(acronym.length) : camelName(name);
}

/** `Get Keys` → `getKeys`, `Alpha` → `alpha`. */
function camelName(name: string): string {
  const words = name.split(/[^A-Za-z0-9]+/).filter(Boolean);
  return words.map((word, index) => index === 0 ? word.charAt(0).toLowerCase() + word.slice(1) : word.charAt(0).toUpperCase() + word.slice(1)).join("");
}

/** A Class function's export name (`jsIdent` of its name), as compiled graphs and the engine call it. */
function functionExportName(name: string): string {
  const cleaned = name.replace(/[^A-Za-z0-9_$]/g, "_");
  return /^[A-Za-z_$]/.test(cleaned) ? cleaned : `_${cleaned}`;
}

function eventMember(event: EngineScriptEvent, template: boolean, chain: readonly string[]): CodeBaseMember {
  const name = METHOD_NAMES[event.eventType] ?? eventMethodName(event.exportName);
  return {
    name,
    kind: "event",
    title: event.name,
    params: (event.params ?? []).map((pin) => ({
      name: pin.name,
      type: codeTypeForPin(pin),
      source: pin.name === DELTA_SECONDS.name && CALL_DELTA_EVENT_TYPES.has(event.eventType)
        ? { kind: "deltaSeconds" as const }
        : { kind: "arg" as const, key: pin.name },
    })),
    entry: event.exportName,
    eventType: event.eventType,
    // A service's tick shares a task's event; only a task's finishes anything.
    ...(event.eventType === "bt.event.tick" && !chain.includes("BTTask") ? {} : EVENT_RESULTS[event.eventType]),
    template,
  };
}

/**
 * Event On Save Migration: a staged older save's step, run while Load Game migrates it, on the object that registered
 * the step (Register Save Migration). Opt-in (never in a template), on the bases whose objects run their own class:
 * Actors, components, the Game Instance, subsystems, Scene scripts and created Objects.
 */
const SAVE_MIGRATION_EVENT: EngineScriptEvent = {
  name: "On Save Migration",
  eventType: "flow.event.saveMigration",
  exportName: "onSaveMigration",
  params: [{ name: "fromVersion", typeId: "int", direction: "out" }],
};

/** Whether a class of `chain` can own a save migration step: its object runs its own class's events. */
function ownsSaveMigrations(chain: readonly string[]): boolean {
  return receivesEngineTick(chain) || isCreatableObjectChain(chain);
}

/** The sending component, the last parameter of every component event's method. */
const COMPONENT_PARAM: CodeBaseMemberParam = { name: "component", type: "ActorComponent", source: { kind: "component" } };

/**
 * The component events the engine also sends an actor with no component: a Scene Layer actor's pointer events when the
 * pointer names none of its 2D Buttons (`SceneLayerOverlay.pointer`), which a graph's unbound event node receives.
 * Every other component event always names its sender.
 */
export const UNBOUND_COMPONENT_EVENT_TYPES: ReadonlySet<string> = new Set([
  "flow.event.onMouseEnter", "flow.event.onMouseLeave", "flow.event.onClick", "flow.event.onPressStart", "flow.event.onPressEnd",
]);

/**
 * Every component-bound event of the engine catalog (`ENGINE_CLASS_SCRIPT_APIS[].events`), once per event type, in
 * catalog order: what an actor's components send it (Hit, Begin Overlap, On Click, On Text Changed, …).
 */
export const COMPONENT_EVENTS: readonly EngineScriptEvent[] = (() => {
  const byType = new Map<string, EngineScriptEvent>();
  for (const api of ENGINE_CLASS_SCRIPT_APIS) for (const event of api.events ?? []) if (!byType.has(event.eventType)) byType.set(event.eventType, event);
  return [...byType.values()];
})();

/** A component event's member: the event's values in catalog order, then the sending component; never in a template. */
function componentEventMember(event: EngineScriptEvent, chain: readonly string[]): CodeBaseMember {
  const member = eventMember(event, false, chain);
  if (!UNBOUND_COMPONENT_EVENT_TYPES.has(event.eventType)) return { ...member, params: [...member.params, COMPONENT_PARAM], componentEvent: true };
  return { ...member, params: [...member.params, { ...COMPONENT_PARAM, type: "ActorComponent | null" }], componentEvent: true, unboundToo: true };
}

function functionMember(fn: EngineOverridableFunction): CodeBaseMember {
  const inputs = fn.pins.filter((pin) => pin.direction === "in" && pin.typeId !== "exec");
  const output = fn.pins.find((pin) => pin.direction === "out" && pin.typeId !== "exec");
  const fallback = fn.fallback && "input" in fn.fallback ? { input: inputs.findIndex((pin) => pin.name === (fn.fallback as { input: string }).input) } : fn.fallback;
  return {
    name: camelName(fn.name),
    kind: "function",
    title: fn.name,
    params: inputs.map((pin) => ({ name: camelName(pin.name), type: codeTypeForPin(pin), source: { kind: "arg" as const, key: pin.name } })),
    ...(output ? { returns: codeTypeForPin(output), result: { kind: "output" as const, output: output.name } } : {}),
    entry: functionExportName(fn.name),
    ...(fallback ? { fallback } : {}),
    ...(fn.description ? { description: fn.description } : {}),
    template: true,
  };
}

let engineClasses: ClassRegistry | null = null;

/** An engine class's ancestry, class first (`BTTask`, `Object`), from the engine's own class registry. */
export function engineClassAncestry(classId: string): string[] {
  engineClasses ??= new ClassRegistry();
  return engineClasses.ancestry(classId);
}

const membersByClass = new Map<string, CodeBaseMembers>();

/**
 * The members a class gets from engine base `classId` (its nearest engine ancestor, intermediate bases included):
 * one per native event, then `saveMigration` where its objects can own a save migration step, then on an Actor or Actor Component base one per component event (`COMPONENT_EVENTS`: an
 * actor hears its components', a component its owner's components'), then one per overridable function. Empty for a
 * base with none (Function Libraries, Behaviour Tree composites).
 */
export function codeBaseMembersFor(classId: string): CodeBaseMembers {
  const cached = membersByClass.get(classId);
  if (cached) return cached;
  const chain = engineClassAncestry(classId);
  const events = engineClassEvents(chain);
  const hasLifecycle = events.some((event) => LIFECYCLE_EVENT_TYPES.has(event.eventType));
  const receivesComponentEvents = chain.includes("Actor") || chain.includes("ActorComponent");
  const members = [
    ...events.map((event) => eventMember(event, !hasLifecycle || LIFECYCLE_EVENT_TYPES.has(event.eventType), chain)),
    ...ownsSaveMigrations(chain) ? [eventMember(SAVE_MIGRATION_EVENT, false, chain)] : [],
    ...receivesComponentEvents ? COMPONENT_EVENTS.map((event) => componentEventMember(event, chain)) : [],
    ...engineClassOverridableFunctions(chain).map(functionMember),
  ];
  const entry: CodeBaseMembers = { classId, members };
  membersByClass.set(classId, entry);
  return entry;
}
