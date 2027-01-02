import { isReleasedObject, reportDestroyedTarget } from "./destroyed-access";
import { componentValueOptions, isComponentValueOption,
  cloneSaveGameValue,
  DEFORMER_PROPERTY_KEYS,
  depthFromZOrder,
  emptyWaterSample,
  EULER_SCRATCH,
  eulerToQuatScratch,
  humanizePropertyLabel,
  idleDeviceMotion,
  isSceneLayerDeniedComponent,
  lookAtRotator,
  rotatorToQuat,
  SaveGameError,
  updateDeformerProperties,
  UNITS_PER_METRE,
  zOrderFromDepth,
  type DynamicDecalSpawnRequest,
  type RenderTargetCaptureProperty,
  type RandomStream,
  type SaveGameMigrationData,
  type SaveGameService,
  type SaveGameValue,
  type InputKey,
  type TouchInput,
  cloneTweenValue,
  formatValue,
  normalizeQuat,
  type TweenValueType,
  classVariableNameOf,
} from "@haptic/core";
import {
  Actor,
  ActorComponent,
  EngineObject,
  LayerCamera,
  MaterialObject,
  Scene,
  SceneCameraManager,
  SceneLayer,
  dispatchInterface,
  engineScriptApiFor,
  isSceneLayerExclusiveComponent,
  writeObservedPose,
  writeObservedPosition,
  writeObservedRotation,
  writeObservedScale,
  writeObservedTransform,
  TimelineObject,
  type InterfaceDispatchTarget,
} from "@haptic/object-model";
import { animExitTimeReached } from "@haptic/anim-graph";
import { isInfiniteLoopError } from "@haptic/debugger";
import { createUnavailableEditorDataApi, TICK_EVENTS } from "@haptic/scripting";
import { actorChainWorldTransform, actorLocalPoseForWorld, actorParentGuid } from "./actor-world-transform";
import { scriptValue, shareValue } from "./code-values";
import { RuntimeDataCatalog } from "./data-catalog";
import { JOYSTICK_2D_VECTOR_KEY } from "./joystick2d-runtime";
import { copyPlainData } from "./plain-data";
import { captureActorReferences, setCaptureProperty } from "./render-targets";
import { callNativeComponentFunction, objectClassDisplayName, type ComponentFunctionHost } from "./script-component-functions";
import type {
  CallerFrame,
  CompiledScript,
  HostContextKey,
  HostContextMembers,
  LoadedScript,
  ScreenProjection,
  ScriptContext,
  ScriptExtras,
  VariableStore,
} from "./script-context-types";
import type { ScriptDebugTrace } from "./script-debug";
import { EventDelegate, DISPATCHER_MAX_DEPTH, type DispatcherBindings } from "./script-dispatchers";
import {
  asActor,
  asActorComponent,
  asScriptVec3,
  finiteQuat,
  finiteRotator,
  finiteVector,
  findComponentById,
  findComponentByIdFromTarget,
  ownedSceneActor,
  refuseParentCycle,
  requireSaveGameService,
  saveGameUnavailable,
  resolveLiveActor,
  resolveLiveActors,
  moveBody,
  transformTarget,
  writeParentId,
  saveFieldReference,
} from "./script-host-helpers";
import type { ScriptHostServices } from "./script-host-services";
import type { ScriptMaterialOwnership } from "./script-material-ownership";
import type { ScriptAssetLoads } from "./script-asset-loads";
import { callOnceSpawned } from "./spawn-calls";
import type { SoundAttachment } from "./runtime-attached-sounds";
import type { ParticleEffectRequest } from "./runtime-particle-effects";
import { endsCaller, LatentCallAborted, RuntimeContinuationCancelled, scriptRuns, startedWithin } from "./simulation-waits";
import { isThenable, TickWait } from "./tick-wait";
import { tweenOwnerAlive } from "./tween-runtime";
import { isReadOnlyTweenProperty, propertyTweenReference, tweenStorageValue, unsupportedTweenTargetMessage } from "./tween-targets";

const EMPTY_DATA = new RuntimeDataCatalog();
const UNAVAILABLE_EDITOR_DATA = createUnavailableEditorDataApi();
/** Behaviour Tree hooks of a context without a Behaviour Tree run: they do nothing and read nothing. */
const NO_BT_HOOK = (): undefined => undefined;
/** The arguments of a call that passes none: shared, so nothing may write to it. */
const NO_ARGS: Record<string, unknown> = Object.freeze(Object.create(null) as Record<string, unknown>);
const NO_GAMEPAD_CONNECTIONS: NonNullable<ScriptContext["gamepadConnections"]> = Object.freeze([]);
/** Device reads with nothing to report. */
const NO_PRESSED_KEYS: readonly InputKey[] = Object.freeze([]);
const NO_TOUCHES: readonly TouchInput[] = Object.freeze([]);
const IDLE_CURSOR = Object.freeze({ x: 0, y: 0, pressed: false });
const EMPTY_IGNORE_IDS: string[] = Object.freeze([]) as unknown as string[];
const EMPTY_TRACE_OPTIONS = Object.freeze({ ignoreActorIds: EMPTY_IGNORE_IDS });

const ASSET_LOADING_UNAVAILABLE = "Asset loading is unavailable in this host";

/** Handlers of a missing receiver: none, so interface calls read the pin defaults. */
const NO_INTERFACE_RECEIVER: InterfaceDispatchTarget = { guid: "", classId: "", implementedInterfaces: [] };

/**
 * What `createScriptContextClass` reads from its `ScriptHost`: the host builds it once from wrappers over its
 * private state, which contexts reach only through these members.
 */
export interface ScriptContextHost extends ComponentFunctionHost {
  readonly rng: RandomStream;
  readonly dispatchers: DispatcherBindings;
  readonly materials: ScriptMaterialOwnership;
  readonly assetLoads: ScriptAssetLoads;
  /** The prototype of every context. */
  readonly hostMembers: HostContextMembers;
  /** `ctx.debugTrace` of a context whose instance (variable store) is `store`. */
  debugTraceFor(store: unknown): ScriptDebugTrace | null;
  flowStateFor(owner: EngineObject | null, nodeId: string, namespace: string): Record<string, unknown>;
  /** Runs `run` with `frame` as the `ctx.callInterface` caller, whose frame its interface handler runs in. */
  withInterfaceCaller<T>(frame: CallerFrame, run: () => T): T;
  registerSaveMigration(service: SaveGameService, fromVersion: number, owner: EngineObject, event: string): void;
  eventScriptsFor(classId: string, event: string, self: EngineObject | null, componentId?: string): LoadedScript[] | undefined;
  functionScriptsFor(classId: string, exportName: string): LoadedScript[] | undefined;
  dispatchEvent(
    loaded: readonly LoadedScript[],
    event: string,
    self: EngineObject | null,
    deltaSeconds: number,
    tickIndex: number,
    commandArgs?: Record<string, unknown>,
    extras?: ScriptExtras,
    componentId?: string,
  ): { error: unknown } | null;
  invokeEntry(owner: EngineObject | null, script: CompiledScript, exportName: string, fn: (ctx: ScriptContext) => unknown, ctx: ScriptContext): unknown;
  reportLatentError(error: unknown, owner: EngineObject | null): void;
  acquireContext(
    self: EngineObject | null,
    deltaSeconds: number,
    tickIndex: number,
    commandArgs?: Record<string, unknown>,
    extras?: ScriptExtras,
    flowNamespace?: string,
    callerOwner?: EngineObject | null,
  ): PooledScriptContext;
  releaseContext(ctx: PooledScriptContext): void;
  /**
   * The key of the variable called `name` that `object`'s Class, or a parent, declares, or the Animation Graph of an
   * Animation Graph component; null, reported once where the script runs, for a name that is none.
   */
  variableKeyNamed(object: VariableStore, name: string): string | null;
  /** `values`, by the names of Class `classId`'s variables, by their keys; a name that is none is left out, and reported once when the Class is loaded. */
  variablesByKey(classId: string, values: Readonly<Record<string, unknown>>): { values: Record<string, unknown>; checkLater?: () => void };
  /** Call Global <Name> (`ScriptHost.dispatchGlobalEvent`): every receiver of Global Event `guid`, in the caller's frame. */
  dispatchGlobalEvent(guid: unknown, args: Record<string, unknown>, deltaSeconds: number, tickIndex: number): void;
  /** A function Code passed for an Event (`ScriptHost.invokeCodeDelegate`): runs with `values` as a call on its object. */
  invokeCodeDelegate(delegate: EventDelegate, values: readonly unknown[], deltaSeconds: number, tickIndex: number): void;
}

/** A `ScriptContext` that `ScriptHost` can reset and reuse across synchronous calls. */
export interface PooledScriptContext extends ScriptContext {
  reset(
    self: EngineObject | null,
    deltaSeconds: number,
    tickIndex: number,
    commandArgs?: Record<string, unknown>,
    extras?: ScriptExtras,
    flowNamespace?: string,
    callerOwner?: EngineObject | null,
  ): void;
  release(): void;
}

/** Builds a context for one script call; see `ScriptHost.createContext`. */
export type ScriptContextConstructor = new (
  self: EngineObject | null,
  deltaSeconds: number,
  tickIndex: number,
  commandArgs?: Record<string, unknown>,
  extras?: ScriptExtras,
  flowNamespace?: string,
  callerOwner?: EngineObject | null,
) => PooledScriptContext;

/** The members a context holds as its own values, set when it is built. */
type CallValueKey =
  | "data" | "editorData" | "self" | "deltaSeconds" | "tickIndex" | "debugTrace" | "commandArgs" | "args" | "animFacts" | "eventComponent"
  | "inputBindings" | "gamepadConnections" | "btFinish" | "btEvaluate" | "getBlackboard" | "setBlackboard";
/** The members that act on a call's state: methods every context of a host shares. */
type CallMethods = Omit<ScriptContext, HostContextKey | CallValueKey | "random">;

/** The extras that follow a call onto another object: the staged migration and the command result, not the caller's instance state. */
function chainExtras(extras: ScriptExtras | undefined): ScriptExtras | undefined {
  if (!extras?.saveMigrationData && !extras?.commandResult) return undefined;
  return { saveMigrationData: extras.saveMigrationData, commandResult: extras.commandResult };
}

function migrationData(extras: ScriptExtras | undefined, commandArgs: Record<string, unknown>): SaveGameMigrationData {
  const data = extras?.saveMigrationData ?? commandArgs.saveMigrationData as SaveGameMigrationData | undefined;
  if (!data) throw new SaveGameError("invalid", "Migration fields are available only inside Event On Save Migration.");
  return data;
}

/** The variable types whose values are numbers (`refusesNumber`). */
const NUMERIC_VARIABLE_TYPES: ReadonlySet<string> = new Set(["int", "float", "vec2", "vec3", "vec4", "quat", "rotator", "color"]);

/**
 * The class of a host's contexts, built once per host. A context is one small object per script call: its own
 * values, and the call's state in private fields. Everything that acts on that state is a method on the class's
 * prototype, shared by every context of the host, and the prototype inherits the host-lifetime members
 * (`host.hostMembers`). Building a context therefore allocates no function, however many members a context has.
 *
 * A method reads the call from `this`, so it must be called on its context (`ctx.$getVariable(key)`), as compiled
 * graphs do; taken off the context and called bare, it throws. `CallMethods` and `CallValueKey` together must cover
 * every `ScriptContext` member that is not a `HostContextKey`: a member missing from both fails to compile here.
 */
export function createScriptContextClass(host: ScriptContextHost): ScriptContextConstructor {
  const services = host.services;
  const input = services.input;
  const deviceInput = services.deviceInput;
  /**
   * A host operation awaited for one caller: its graph continues only while the simulation runs and
   * the caller lives. The operation itself is never cancelled.
   */
  const forCaller = async <T>(owner: EngineObject | null, work: Promise<T>): Promise<T> => {
    const result = await work;
    await services.waitForSimulation?.(owner);
    if (owner?.destroyed) throw new LatentCallAborted("The caller was destroyed");
    return result;
  };
  /** Objects each tween node or Code line already reported as a target it cannot tween, by location and property. */
  const unsupportedTweenReports = new WeakMap<object, Set<string>>();
  /**
   * A property tween got a live object it cannot tween: a warning where the script ran, once per location, object and
   * property. An empty or destroyed Target never gets here: the null and destroyed access reports cover it.
   */
  const reportUnsupportedTweenTarget = (target: unknown, property: string): void => {
    if (!(target instanceof EngineObject) || target.destroyed) return;
    const location = services.locateScriptNode?.() ?? null;
    const key = `${location ? `${location.assetGuid}|${location.graphId}|${location.nodeId}|${location.bodyLine ?? ""}` : ""}|${property}`;
    let reported = unsupportedTweenReports.get(target);
    if (!reported) unsupportedTweenReports.set(target, reported = new Set());
    if (reported.has(key)) return;
    reported.add(key);
    const message = unsupportedTweenTargetMessage(target, property);
    if (services.reportScriptDiagnostic) {
      services.reportScriptDiagnostic({ severity: "warning", code: "tween.unsupported_target", category: "Script", message, location });
    } else services.log("warning", "Script", message);
  };
  /** Values already reported as ones the call cannot use, by code and location. */
  const badValueReports = new Set<string>();
  /** A warning where the script ran, once per location and code. */
  const reportBadValue = (code: string, message: string): void => {
    const location = services.locateScriptNode?.() ?? null;
    const key = `${code}|${location ? `${location.assetGuid}|${location.graphId}|${location.nodeId}|${location.bodyLine ?? ""}` : ""}`;
    if (badValueReports.has(key)) return;
    badValueReports.add(key);
    if (services.reportScriptDiagnostic) {
      services.reportScriptDiagnostic({ severity: "warning", code, category: "Script", message, location });
    } else services.log("warning", "Script", message);
  };
  /** Reports the value that keeps a tween from starting: a Duration that is no number, else an A or B it cannot tween. */
  const reportTweenValues = (type: TweenValueType, a: unknown, b: unknown, duration: unknown): void => {
    if (!Number.isFinite(duration)) {
      reportBadValue("tween.invalid_value", `Tween not started: its Duration is ${String(duration)}, not a number of seconds.`);
      return;
    }
    for (const [name, value] of [["A", a], ["B", b]] as const) {
      if (cloneTweenValue(type, value) !== null) continue;
      reportBadValue("tween.invalid_value", `Tween not started: its ${name} is ${formatValue(value)}, which it cannot tween.`);
      return;
    }
  };
  /**
   * Whether `written` puts a number that is not finite into a number, vector, rotator or color variable of an engine
   * component, which then keeps its value: a warning where the script ran. No such variable takes Infinity; the ones
   * with no limit say so with 0. Lists of numbers are not looked through.
   */
  const refusesNumber = (object: EngineObject | null | undefined, name: string, written: unknown): boolean => {
    // Every Set of a component's variable passes here, so a value with nothing wrong in it leaves before any lookup.
    if (typeof written === "number" ? Number.isFinite(written)
      : !written || typeof written !== "object" || Array.isArray(written) || written instanceof EngineObject) return false;
    if (!(object instanceof ActorComponent)) return false;
    if (typeof written === "object") {
      let finite = true;
      for (const key in written) {
        const entry = (written as Record<string, unknown>)[key];
        if (typeof entry === "number" && !Number.isFinite(entry)) { finite = false; break; }
      }
      if (finite) return false;
    }
    const variable = engineScriptApiFor(object.classId)?.variables?.find((entry) => entry.propertyKey === name);
    if (!variable || (variable.container && variable.container !== "single") || !NUMERIC_VARIABLE_TYPES.has(variable.typeId)) return false;
    reportBadValue("script.invalid_number", `Set ${variable.name} got ${formatValue(written)}, which is not a finite number, so the ${
      objectClassDisplayName(object, host.classDisplayName)} component keeps its value.`);
    return true;
  };
  /** List properties already reported as given something that is none of their options, by component. */
  const optionReports = new WeakMap<ActorComponent, Set<string>>();
  /** Whether `written` is none of the options of an engine component's list property, which then keeps its value: a warning once per component and property. */
  const refusesOption = (object: EngineObject | null | undefined, name: string, written: unknown): boolean => {
    if (!(object instanceof ActorComponent)) return false;
    const options = componentValueOptions(object.classId, name);
    if (!options || isComponentValueOption(options, name, written)) return false;
    let reported = optionReports.get(object);
    if (!reported) optionReports.set(object, reported = new Set());
    if (reported.has(name)) return true;
    reported.add(name);
    const variable = engineScriptApiFor(object.classId)?.variables?.find((entry) => entry.propertyKey === name);
    const message = `Set ${variable?.name ?? name} got ${formatValue(written)}, which is not one of its options, so the ${
      objectClassDisplayName(object, host.classDisplayName)} component keeps its value. It takes: ${options.join(", ")}.`;
    if (services.reportScriptDiagnostic) {
      services.reportScriptDiagnostic({ severity: "warning", code: "script.invalid_option", category: "Script", message, location: services.locateScriptNode?.() ?? null });
    } else services.log("warning", "Script", message);
    return true;
  };
  /** A spawn's actor: at once when its Class was prepared, else once it is, ending the graph if the caller died meanwhile. */
  const spawned = (owner: EngineObject | null, actor: Actor | null | Promise<Actor | null>): Actor | null | Promise<Actor | null> => {
    if (!(actor instanceof Promise)) return actor;
    return actor.then((result) => {
      if (owner?.destroyed) throw new LatentCallAborted("The spawn caller was destroyed");
      return result;
    });
  };
  /** Whether a script's copy of a shared default goes into what is kept under `key`: a Class variable, no property of the engine. */
  const storedCopies = (key: string): boolean => classVariableNameOf(key) !== null;
  /** Spawns with `values` by variable names; names a Class only has to prove once it is loaded are checked after the spawn. */
  const spawnedByName = <T>(classId: string, values: Readonly<Record<string, unknown>> | undefined, spawn: (byKey?: Record<string, unknown>) => T | Promise<T>): T | Promise<T> => {
    if (!values) return spawn();
    const named = host.variablesByKey(String(classId), values), actor = spawn(named.values);
    if (!named.checkLater) return actor;
    if (actor instanceof Promise) return actor.then((result) => { named.checkLater!(); return result; });
    named.checkLater();
    return actor;
  };
  const screenProjection = (hit: ReturnType<NonNullable<ScriptHostServices["projectCursorToScene"]>> | undefined): ScreenProjection => ({
    hit: hit?.hit === true,
    location: hit?.location ?? null,
    normal: hit?.normal ?? null,
    distance: hit?.distance ?? 0,
    actor: resolveLiveActor(services, hit?.actorId ?? null),
    worldOrigin: hit?.worldOrigin ?? { x: 0, y: 0, z: 0 },
    worldDirection: hit?.worldDirection ?? { x: 0, y: 0, z: 0 },
  });

  const ignoreActorIdsOf = (actorsToIgnore: readonly (Actor | null)[] | undefined): string[] => {
    if (!Array.isArray(actorsToIgnore) || actorsToIgnore.length === 0) return EMPTY_IGNORE_IDS;
    const ids: string[] = [];
    let seen: Set<string> | undefined;
    for (let i = 0; i < actorsToIgnore.length; i++) {
      const actor = actorsToIgnore[i];
      if (!(actor instanceof Actor) || actor.destroyed) continue;
      if (ids.length === 0) {
        ids.push(actor.guid);
      } else {
        if (!seen) seen = new Set(ids);
        if (!seen.has(actor.guid)) {
          seen.add(actor.guid);
          ids.push(actor.guid);
        }
      }
    }
    return ids.length > 0 ? ids : EMPTY_IGNORE_IDS;
  };

  /** Each actor's one-entry ignore list for Ignore Self, made once (the backends never write to it). */
  const selfIgnoreIds = new WeakMap<Actor, string[]>();
  /**
   * The actor a trace's Ignore Self leaves out: the calling actor, or a calling component's actor. A caller that is
   * no actor (a Scene Layer, a Game Instance, a subsystem) has none, so Ignore Self changes nothing there.
   */
  const selfActorOf = (owner: EngineObject | null): Actor | null => {
    const actor = owner instanceof Actor ? owner : owner instanceof ActorComponent ? owner.owner : null;
    return actor && !actor.destroyed ? actor : null;
  };

  /** Ignore Self is on unless the node says false, so a node saved before the pin existed ignores its caller too. */
  const queryOptions = (
    channel: string | undefined,
    actorsToIgnore: readonly (Actor | null)[] | undefined,
    ignoreSelf: unknown = false,
    owner: EngineObject | null = null,
  ) => {
    let ignoreActorIds = ignoreActorIdsOf(actorsToIgnore);
    const self = ignoreSelf !== false ? selfActorOf(owner) : null;
    if (self && !ignoreActorIds.includes(self.guid)) {
      if (ignoreActorIds === EMPTY_IGNORE_IDS) {
        let own = selfIgnoreIds.get(self);
        if (!own) selfIgnoreIds.set(self, own = Object.freeze([self.guid]) as unknown as string[]);
        ignoreActorIds = own;
      } else {
        ignoreActorIds.push(self.guid);
      }
    }
    if (!channel && ignoreActorIds === EMPTY_IGNORE_IDS) return EMPTY_TRACE_OPTIONS;
    return channel ? { ignoreActorIds, channel } : { ignoreActorIds };
  };

  const functionRecord = (value: unknown): Record<string, unknown> =>
    (value && typeof value === "object" && !Array.isArray(value) ? value : NO_ARGS) as Record<string, unknown>;

  const handleFunctionError = (
    error: unknown,
    receiver: EngineObject | null,
    extras: ScriptExtras | undefined,
  ): void => {
    try {
      if (extras?.saveMigrationData || isInfiniteLoopError(error)) throw error;
      host.reportLatentError(error, receiver);
    } catch {
      // Reporting takes call stack too: where endless calls left none, a caller further out reports the same error.
      throw error;
    }
  };

  const runFunctionChain = (
    scripts: readonly LoadedScript[],
    start: number,
    initialResult: unknown,
    receiver: EngineObject | null,
    functionName: string,
    fnArgs: Record<string, unknown>,
    deltaSeconds: number,
    tickIndex: number,
    nestedExtras: ScriptExtras | undefined,
    nestedCallerOwner: EngineObject | null,
    contextOwner: EngineObject | null,
    callerExtras: ScriptExtras | undefined,
  ): Record<string, unknown> | PromiseLike<Record<string, unknown>> => {
    if (start > 0 && receiver && !host.canInvokeOwner(receiver)) return functionRecord(initialResult);
    let result = initialResult;
    for (let index = start; index < scripts.length; index++) {
      const entry = scripts[index]!;
      const fn = entry.exports[functionName];
      if (typeof fn !== "function") continue;
      const nested = host.acquireContext(
        receiver, deltaSeconds, tickIndex, fnArgs, nestedExtras, entry.script.assetGuid, nestedCallerOwner,
      );
      let keepNested = false;
      try {
        const value = host.invokeEntry(receiver, entry.script, functionName, fn as (ctx: ScriptContext) => unknown, nested);
        if (isThenable(value)) {
          keepNested = true;
          const previous = result;
          // A `TickWait` chain: the caller resumes in the tick the function finished in.
          return TickWait.from(value).then(
            (resolved) => {
              if (contextOwner?.destroyed) throw new RuntimeContinuationCancelled("ownerDestroyed");
              return runFunctionChain(
                scripts, index + 1, resolved, receiver, functionName, fnArgs,
                deltaSeconds, tickIndex, nestedExtras, nestedCallerOwner, contextOwner, callerExtras,
              );
            },
            (error) => {
              if (endsCaller(error)) throw error;
              if (contextOwner?.destroyed) throw new RuntimeContinuationCancelled("ownerDestroyed");
              handleFunctionError(error, receiver, callerExtras);
              return runFunctionChain(
                scripts, index + 1, previous, receiver, functionName, fnArgs,
                deltaSeconds, tickIndex, nestedExtras, nestedCallerOwner, contextOwner, callerExtras,
              );
            },
          );
        }
        result = value;
      } catch (error) {
        handleFunctionError(error, receiver, callerExtras);
      } finally {
        if (!keepNested) host.releaseContext(nested);
      }
    }
    return functionRecord(result);
  };

  /**
   * Custom event `eventName` on `receiver`, and a component's also on the actor that owns it, as that component's event.
   * It runs inside the caller's frame: delta, tick index and input follow it. Caller extras (Behaviour Tree, Animation
   * Graph) belong to the calling script and stay behind.
   */
  const runCustomEvent = (
    receiver: EngineObject, eventName: string, eventArgs: Record<string, unknown> | undefined, deltaSeconds: number, tickIndex: number,
  ): void => {
    const loaded = host.eventScriptsFor(receiver.classId, eventName, receiver);
    if (loaded) host.dispatchEvent(loaded, eventName, receiver, deltaSeconds, tickIndex, eventArgs);
    const owner = receiver instanceof ActorComponent ? receiver.owner : null;
    if (!owner) return;
    const owned = host.eventScriptsFor(owner.classId, eventName, owner, receiver.guid);
    if (owned && host.canInvokeOwner(owner)) host.dispatchEvent(owned, eventName, owner, deltaSeconds, tickIndex, eventArgs, undefined, receiver.guid);
  };

  /** Waits until `object`, spawned during this tick phase, has begun play; false at once for any other owner that may not run. */
  const begunPlay = (object: EngineObject): Promise<boolean> => new Promise((resolve) => {
    if (!services.runOnceSpawned?.(object, () => resolve(true))) resolve(false);
  });

  /** A wait that came to nothing goes on here, never in the step that ended it. */
  const nextTick = (owner: EngineObject | null): PromiseLike<void> => services.delayOneTick?.(owner) ?? Promise.resolve();

  // The handle's Id is the number in the voice id (`script:<Id>`); 0 when no host names voices.
  const writeOnceSpawned = (object: ActorComponent, name: string, value: unknown): void => {
    const given = copyPlainData(value);
    services.runOnceSpawned?.(object, () => writeVariable(object, name, given));
  };
  /** Set Variable on an object, once any asset it needs is loaded: the property's own write path, then its refresh. */
  const writeVariable = (object: EngineObject | null | undefined, name: string, value: unknown): void => {
    if (object instanceof ActorComponent && object.classId === "DeformerComponent" &&
      (DEFORMER_PROPERTY_KEYS as readonly string[]).includes(name)) {
      if (!host.canInvokeOwner(object)) { writeOnceSpawned(object, name, value); return; }
      const next = updateDeformerProperties(Object.fromEntries(DEFORMER_PROPERTY_KEYS.map((key) => [key, object.getVariable(key)])), name, value);
      for (const key of DEFORMER_PROPERTY_KEYS) object.setVariable(key, next[key]);
      host.applyComponentVariable(object, name, next[name as keyof typeof next]);
      return;
    }
    if (object instanceof ActorComponent && object.classId === "RenderTargetCaptureComponent") {
      if (!host.canInvokeOwner(object)) writeOnceSpawned(object, name, value);
      else if (setCaptureProperty(object, name as RenderTargetCaptureProperty, value, (id) => services.findActor?.(id))) {
        host.applyComponentVariable(object, name, value);
      }
      return;
    }
    if (object instanceof LayerCamera && (name === "location" || name === "rotation" || name === "zoom")) {
      const vector = value as { x?: unknown; y?: unknown } | null | undefined;
      services.setLayerCamera?.(object, name === "location" ? { x: vector?.x, y: vector?.y } : { [name]: value });
      return;
    }
    if (object instanceof Scene && String(name ?? "") === "gravity") {
      const gravity = asScriptVec3(value);
      if (!gravity) return;
      object.setVariable("gravity", gravity);
      services.setWorldGravity?.(gravity);
      return;
    }
    if (object instanceof Actor && name === "parentId") {
      writeParentId(services, object, value);
      return;
    }
    if (object instanceof ActorComponent) {
      host.writeComponentVariable(object, String(name ?? ""), value);
      return;
    }
    object?.setVariable(name, value);
  };
  /**
   * Spawn Particles: a Particle System its owner did not load starts loading, and the effect actor (returned at
   * once) plays it once loaded; a failed load ends the effect.
   */
  const spawnParticles = (self: EngineObject | null, request: ParticleEffectRequest): Actor | null => {
    const deferred = host.assetLoads.needsLoad(request.systemGuid);
    const actor = services.spawnParticleEffect?.({ ...request, deferSystem: deferred }, self) ?? null;
    const component = deferred ? actor?.components.find((entry) => entry.classId === "ParticleComponent") : undefined;
    if (actor && component) {
      const apply = () => host.writeComponentVariable(component, "particleSystemGuid", request.systemGuid);
      if (!host.assetLoads.deferComponentWrite(component, "particleSystemGuid", request.systemGuid, self, apply,
        () => services.destroyActor(actor))) apply();
    }
    return actor;
  };
  const pitchMultiplier = (pitch: unknown) => {
    const multiplier = Number(pitch ?? 1);
    return Number.isFinite(multiplier) ? multiplier : 1;
  };
  /** Its emitter, which owns the sound, is the actor it is attached to, or else the one that runs the graph. */
  const playScriptSound = (owner: EngineObject | null, asset: unknown, volume: unknown, extra: { location?: { x: number; y: number; z: number }; nonSpatial?: true; attach?: SoundAttachment; pitch: number }) => {
    const sound = String(asset ?? "").trim();
    // No Sound plays nothing: the audio host never sees it, and the Handle (Id 0) names no voice.
    if (!sound) return { Id: 0 };
    const voiceId = services.scriptVoiceId?.();
    const from = extra.attach?.target ?? owner;
    const emitter = from instanceof ActorComponent ? from.owner : from;
    services.playSound?.(sound, Number(volume ?? 1), {
      emitterActorGuid: emitter?.guid ?? null,
      // Its owner still decides whether the game pause holds it.
      ...(emitter && !(emitter instanceof Actor) ? { unplaced: true } : {}),
      ...(voiceId ? { voiceId } : {}),
      ...extra,
    });
    return { Id: voiceId ? Number(voiceId.slice("script:".length)) || 0 : 0 };
  };
  // One generator for every context of the host; each context draws from the host RNG, in call order.
  const random: ScriptContext["random"] = {
    float: () => host.rng.nextFloat(),
    bool: () => host.rng.nextFloat() < 0.5,
  };

  class Context implements Pick<ScriptContext, CallValueKey> {
    // A context is pooled across synchronous script calls; `reset` rebinds its
    // per-call fields and `release` clears object references before pooling.
    self: ScriptContext["self"] = null;
    deltaSeconds = 0;
    tickIndex = 0;
    commandArgs: ScriptContext["commandArgs"] = NO_ARGS;
    /** The instance whose variables the call reads: `self`, or an Animation Graph's component. */
    #store: NonNullable<ScriptExtras["variableStore"]> | EngineObject | null = null;
    /** Direct `Map` backing `#store` when it does not override `EngineObject.prototype.getVariable` / `setVariable`. */
    #directGetVars: Map<string, unknown> | null = null;
    #directSetVars: Map<string, unknown> | null = null;
    /** Also the Scene query caller: queries answer from this object's world, so a static Function Library call keeps its caller's. */
    #owner: EngineObject | null = null;
    #extras: ScriptExtras | undefined = undefined;
    #flowNamespace = "";

    constructor(
      self: EngineObject | null,
      deltaSeconds: number,
      tickIndex: number,
      commandArgs: Record<string, unknown> = NO_ARGS,
      extras?: ScriptExtras,
      flowNamespace = "",
      callerOwner?: EngineObject | null,
    ) {
      this.reset(self, deltaSeconds, tickIndex, commandArgs, extras, flowNamespace, callerOwner);
    }

    reset(
      self: EngineObject | null,
      deltaSeconds: number,
      tickIndex: number,
      commandArgs: Record<string, unknown> = NO_ARGS,
      extras?: ScriptExtras,
      flowNamespace = "",
      callerOwner?: EngineObject | null,
    ): void {
      const store = extras?.variableStore ?? self;
      this.self = self;
      this.deltaSeconds = deltaSeconds;
      this.tickIndex = tickIndex;
      this.commandArgs = commandArgs;
      this.#store = store;
      if (store instanceof EngineObject) {
        this.#directGetVars = store.getVariable === EngineObject.prototype.getVariable ? store.variables : null;
        this.#directSetVars = store.setVariable === EngineObject.prototype.setVariable ? store.variables : null;
      } else {
        this.#directGetVars = null;
        this.#directSetVars = null;
      }
      this.#owner = self ?? callerOwner ?? extras?.callerOwner ?? null;
      this.#extras = extras;
      this.#flowNamespace = flowNamespace;
    }

    /**
     * Read anew by a run that waited. The instance is `self`, except for an Animation Graph's scripts, which run on the
     * actor while the graph's instance is its component (the variable store).
     */
    get debugTrace(): ScriptContext["debugTrace"] {
      return this.#store === null ? null : host.debugTraceFor(this.#store);
    }

    release(): void {
      this.self = null;
      this.deltaSeconds = 0;
      this.tickIndex = 0;
      this.commandArgs = NO_ARGS;
      this.#store = null;
      this.#directGetVars = null;
      this.#directSetVars = null;
      this.#owner = null;
      this.#extras = undefined;
      this.#flowNamespace = "";
    }

    get args(): ScriptContext["args"] { return this.commandArgs; }
    get data(): ScriptContext["data"] { return services.data ?? EMPTY_DATA; }
    get editorData(): ScriptContext["editorData"] { return services.editorData ?? UNAVAILABLE_EDITOR_DATA; }
    get inputBindings(): ScriptContext["inputBindings"] { return services.inputBindings; }
    get gamepadConnections(): ScriptContext["gamepadConnections"] {
      const connections = input?.gamepadConnections ?? NO_GAMEPAD_CONNECTIONS;
      return deviceInput ? deviceInput.gamepadConnections(this.#owner, connections) : connections;
    }
    get animFacts(): ScriptContext["animFacts"] { return this.#extras?.animFacts; }
    get eventComponent(): ScriptContext["eventComponent"] { return this.#extras?.eventComponent ?? null; }
    get btFinish(): ScriptContext["btFinish"] { return this.#extras?.btFinish ?? NO_BT_HOOK; }
    get btEvaluate(): ScriptContext["btEvaluate"] { return this.#extras?.btEvaluate ?? NO_BT_HOOK; }
    get getBlackboard(): ScriptContext["getBlackboard"] { return this.#extras?.getBlackboard ?? NO_BT_HOOK; }
    get setBlackboard(): ScriptContext["setBlackboard"] { return this.#extras?.setBlackboard ?? NO_BT_HOOK; }

    static {
      /** The value a variable holds, as Get reads it, still owned by the variable alone (see `readVariableFrom`). */
      const readStoredVariable = (object: EngineObject | null | undefined, name: string): unknown => {
        if (isReleasedObject(object)) {
          reportDestroyedTarget(services, host.classDisplayName, "access", classVariableNameOf(name) ?? name, object);
          return null;
        }
        // A size Scene Layer layout gave the component (a Fill slot, the cell clamp, a stretch anchor) reads authored.
        if (object instanceof ActorComponent && object.hasLayoutSizes) {
          const held = object.layoutAuthored(name);
          if (held.found) return held.authored;
        }
        if (object instanceof ActorComponent && object.classId === "2DRichTextComponent" &&
          (name === "appearProgress" || name === "isRevealed")) {
          const progress = services.text2DAppearProgress?.(object) ?? 1;
          return name === "isRevealed" ? progress === 1 : progress;
        }
        if (name === "insideFrustum" && object instanceof ActorComponent && object.classId === "MeshComponent") {
          return services.insideFrustum?.(object) ?? false;
        }
        // What the box holds may have shrunk since the scroll was set: it reads where the box stands.
        if (object instanceof ActorComponent && (name === "scrollX" || name === "scrollY")) {
          const scroll = services.sceneLayerScrollOffset?.(object);
          if (scroll) return name === "scrollX" ? scroll.x : scroll.y;
        }
        // Published from the joystick's first tick; a Begin Play before it reads the released stick.
        if (object instanceof ActorComponent && object.classId === "2DJoystickComponent" && name === JOYSTICK_2D_VECTOR_KEY &&
          object.getVariable(name) === undefined) return { x: 0, y: 0 };
        if (object instanceof ActorComponent && object.classId === "RenderTargetCaptureComponent" && name === "actorIds") {
          return host.canInvokeOwner(object) ? captureActorReferences(object, (id) => services.findActor?.(id)) : [];
        }
        if (object instanceof SceneCameraManager) {
          if (name === "layerCamera") return services.getMainSceneCamera?.() ?? null;
          if (name === "cameraActor") return services.getCameraActor?.() ?? null;
          if (name === "cameraComponent") return services.getCameraComponent?.() ?? null;
        }
        if (name === "layerCamera") {
          // A Scene Layer's own camera, or the camera of the layer a Scene Layer Actor belongs to.
          if (object instanceof SceneLayer) return object.camera;
          if (object instanceof Actor) return services.getOwningSceneLayer?.(object)?.camera ?? null;
        }
        // A Set Variable whose asset is still loading reads back as set; the component shows its earlier value.
        if (object instanceof ActorComponent) {
          const pending = host.assetLoads.pendingValue(object, name);
          if (pending) return pending.value;
          // A collider on a preset keeps what the preset had when it was set to it; physics takes what it has now.
          const layers = name === "layer" || name === "mask" || name === "overlapMask";
          const value = (layers ? services.collisionPresetOf?.(object)?.[name] : undefined) ?? object.getVariable(name);
          // Never set, it reads its class default; what a script wrote reads back as written.
          const held = value === undefined && !object.variables.has(name) ? services.componentVariableDefault?.(object, name) : value;
          // Layer bits read as the bitwise nodes give them: every layer is -1, not the unsigned number that is stored.
          return layers && typeof held === "number" ? held | 0 : held;
        }
        return object?.getVariable(name);
      };
      // The reader becomes a second owner of an array or Map, so neither may change it in place.
      const readVariableFrom = (object: EngineObject | null | undefined, name: string): unknown => shareValue(readStoredVariable(object, name));
      const writeVariableOnFor = (callerSelf: EngineObject | null, object: EngineObject | null | undefined, name: string, written: unknown): void => {
        if (isReleasedObject(object)) {
          reportDestroyedTarget(services, host.classDisplayName, "set", classVariableNameOf(name) ?? name, object);
          return;
        }
        if (refusesNumber(object, name, written) || refusesOption(object, name, written)) return;
        // A graph colour is `{x, y, z, w}`; a native property stored as an array keeps that storage (2D Text Color).
        const value = object ? tweenStorageValue(object, name, written) : written;
        // An asset its owner did not load: the component keeps its value until the asset loads (`ScriptAssetLoads`).
        if (object instanceof ActorComponent && host.assetLoads.deferComponentWrite(object, name, value, callerSelf,
          () => writeVariable(object, name, value))) return;
        writeVariable(object, name, value);
      };
      // The class as scripts see it: its methods and the host members are on the prototype, which the class type omits.
      const methods: CallMethods & ThisType<Context & ScriptContext> = {
        registerSaveMigration(fromVersion, migrate) {
          const { self } = this;
          const service = requireSaveGameService(services);
          if (typeof migrate === "function") service.registerMigration(fromVersion, migrate);
          else {
            if (!self) throw new SaveGameError("invalid", "Visual save migrations require an owning object.");
            host.registerSaveMigration(service, fromVersion, self, migrate);
          }
        },
        // Actor identities remain IDs here: staged actors do not exist yet. Map fields read as a Map, as in gameplay.
        getSaveMigrationField(id, _type, container) {
          const { commandArgs } = this;
          const extras = this.#extras;
          const value = migrationData(extras, commandArgs).fields[id] ?? null;
          return container === "map" && Array.isArray(value)
            ? new Map(value.map((entry) => [(entry as { key: SaveGameValue }).key, (entry as { value: SaveGameValue }).value]))
            : value;
        },
        setSaveMigrationField(id, value, type, container) {
          const { commandArgs } = this;
          const extras = this.#extras;
          const stored = container === "map" && value instanceof Map ? [...value].map(([key, entry]) => ({ key, value: saveFieldReference(entry, type) }))
            : container === "array" && Array.isArray(value) ? value.map((entry) => saveFieldReference(entry, type)) : saveFieldReference(value, type);
          const fields = cloneSaveGameValue({ [id]: stored }) as Record<string, SaveGameValue>;
          Object.assign(migrationData(extras, commandArgs).fields, fields);
        },
        newGame() {
          return forCaller(this.#owner, services.saveGame?.newGame() ?? saveGameUnavailable());
        },
        saveGame(options) {
          return forCaller(this.#owner, services.saveGame?.saveGame(options) ?? saveGameUnavailable());
        },
        loadGame(options) {
          return forCaller(this.#owner, services.saveGame?.loadGame(options) ?? saveGameUnavailable());
        },
        listSaves(options) {
          return forCaller(this.#owner, services.saveGame?.listSaves(options) ?? saveGameUnavailable());
        },
        deleteSave(options) {
          return forCaller(this.#owner, services.saveGame?.deleteSave(options) ?? saveGameUnavailable());
        },
        getThirdPartyNotices() {
          const read = async () => {
            if (!services.getThirdPartyNotices) return { success: false, text: "", errorMessage: "Third-party notices are not available here." };
            try {
              return { success: true, text: await services.getThirdPartyNotices(), errorMessage: "" };
            } catch (error) {
              return { success: false, text: "", errorMessage: error instanceof Error ? error.message : String(error) };
            }
          };
          return forCaller(this.#owner, read());
        },
        async readDataEntryAsync(tree, path, definitionGuid) {
          const { self } = this;
          // No Data Tree fails the same way on every host, before any load.
          if (!String(tree ?? "").trim()) throw new Error("No Data Tree was chosen, so nothing was read.");
          if (services.prepareAssets) await services.prepareAssets([tree, ...(definitionGuid ? [definitionGuid] : [])], self);
          else if (!services.data?.hasTree(tree)) throw new Error(`Data Tree ${tree} is not prepared; this host cannot load cold data.`);
          if (self?.destroyed) throw new LatentCallAborted("The data reader was destroyed");
          return services.data?.readEntry(tree, path, definitionGuid) ?? null;
        },
        animExitTimeReached(exitTime) {
          const extras = this.#extras;
          return extras?.animFacts ? animExitTimeReached(extras.animFacts, Number(exitTime)) : false;
        },
        flowState(nodeId: string) {
          const contextOwner = this.#owner, flowNamespace = this.#flowNamespace;
          return host.flowStateFor(contextOwner, String(nodeId), flowNamespace);
        },
        reportCommand(success, output) {
          const extras = this.#extras;
          if (extras?.commandResult) Object.assign(extras.commandResult, { success: Boolean(success), output: String(output) });
        },
        getVariable(name) {
          const key = this.#store ? host.variableKeyNamed(this.#store, name) : null;
          if (key === null) return undefined;
          return scriptValue(this.$getVariable(key), () => storedCopies(key) ? { set: (own) => { this.$setVariable(key, own); } } : null);
        },
        setVariable(name, value) {
          const key = this.#store ? host.variableKeyNamed(this.#store, name) : null;
          if (key !== null) this.$setVariable(key, value);
        },
        getVariableFrom(object, name) {
          const key = object ? host.variableKeyNamed(object, name) : null;
          if (!object || key === null) return undefined;
          return scriptValue(this.$getVariableFrom(object, key), () => storedCopies(key) ? { set: (own) => { object.setVariable(key, own); } } : null);
        },
        setVariableOn(object, name, value) {
          const key = object ? host.variableKeyNamed(object, name) : null;
          if (key !== null) this.$setVariableOn(object, key, value);
        },
        variableReference(target, name, implicitSelf = false) {
          const object = implicitSelf ? this.#store : target;
          const key = object ? host.variableKeyNamed(object, name) : null;
          return key === null ? null : this.$variableReference(target, key, implicitSelf);
        },
        spawnActorAsync(classId, transform, values) {
          return spawnedByName(classId, values, (byKey) => this.$spawnActorAsync(classId, transform, byKey));
        },
        beginDeferredSpawnActorAsync(classId, transform, values) {
          return spawnedByName(classId, values, (byKey) => this.$beginDeferredSpawnActorAsync(classId, transform, byKey));
        },
        // Get Layer Camera on Self (a Scene Layer or Scene Layer Actor) is read live, unless the class declares its own.
        $getVariable(name) {
          if (name !== "layerCamera") {
            const direct = this.#directGetVars;
            if (direct !== null) return direct.get(name);
            const store = this.#store;
            return store instanceof ActorComponent ? store.scriptVariable(name) : store?.getVariable(name);
          }
          const store = this.#store;
          return store instanceof EngineObject && !store.variables.has(name)
            ? readVariableFrom(store, name) : store?.getVariable(name);
        },
        $runs: scriptRuns,
        $chainEndsAlone(error, run) {
          if (!(error instanceof LatentCallAborted || (error instanceof RuntimeContinuationCancelled && error.reason === "retriggered"))) return false;
          return (error instanceof LatentCallAborted || startedWithin(error.replacedBy ?? null, run)) && !this.#owner?.destroyed && services.isTweenSessionActive?.() !== false;
        },
        $chainFailed(error) {
          host.reportLatentError(error, this.self);
          return error instanceof Error && error.name === "AbortError" ? error : new RuntimeContinuationCancelled("chainFailed");
        },
        $keepVariable(name) {
          const value = this.$getVariable(name);
          return (this.#store as { heldByCode?: boolean } | null)?.heldByCode ? shareValue(value) : value;
        },
        $variableReference(target, name, implicitSelf = false) {
          const store = this.#store, contextOwner = this.#owner, callerSelf = this.self;
          const object = implicitSelf ? store : target;
          if (!object || typeof name !== "string" || !name ||
            (object instanceof EngineObject && (object.destroyed || isReadOnlyTweenProperty(object, name)))) return null;
          return {
            identity: object, property: `variable:${name}`,
            owner: object instanceof EngineObject ? object : contextOwner ?? undefined,
            // The reader becomes a second owner of an array or Map, as through `readVariableFrom`.
            get: () => object instanceof EngineObject ? readVariableFrom(object, name) : shareValue(object.getVariable(name)),
            // A container node changes the value and stores it back through `set`: it takes no second ownership.
            peek: () => object instanceof EngineObject ? readStoredVariable(object, name) : object.getVariable(name),
            set: (value) => {
              if (object instanceof EngineObject) writeVariableOnFor(callerSelf, object, name, value);
              else object.setVariable(name, value);
            },
          };
        },
        tweenValue(reference, type, a, b, duration, curve) {
          const contextOwner = this.#owner;
          if (reference) reportTweenValues(type, a, b, duration);
          if (!services.tween) return Promise.reject(new Error("Tween actions are unavailable in this script host."));
          return services.tween({ reference, type, a, b, duration, curve, owner: contextOwner }).then(completed =>
            completed && tweenOwnerAlive(contextOwner) && services.isTweenSessionActive?.() !== false);
        },
        tweenProperty(target, property, type, a, b, duration, curve, space) {
          const reference = propertyTweenReference(target, property, type, space, services);
          if (!reference) reportUnsupportedTweenTarget(target, property);
          return this.tweenValue(reference, type, a, b, duration, curve);
        },
        $setVariable(name, value) {
          if (name !== "parentId") {
            const direct = this.#directSetVars;
            if (direct !== null) {
              direct.set(name, value);
              return;
            }
            this.#store?.setVariable(name, value);
            return;
          }
          const store = this.#store;
          if (store instanceof Actor) {
            writeParentId(services, store, value);
            return;
          }
          store?.setVariable(name, value);
        },
        $getVariableFrom(object, name, keeps = true) {
          return keeps ? readVariableFrom(object, name) : readStoredVariable(object, name);
        },
        $setVariableOn(object, name, value) {
          writeVariableOnFor(this.self, object, name, value);
        },
        async setMeshMaterialAsync(component, materialGuid) {
          const { self } = this;
          const target = asActorComponent(component);
          if (!target || (target.classId !== "MeshComponent" && target.classId !== "DynamicRuntimeMeshComponent") ||
            (!host.canInvokeOwner(target) && !(await begunPlay(target)))) return null;
          const replacement = host.materials.beginMaterialReplacement(target, "material");
          const guid = typeof materialGuid === "string" ? materialGuid.trim() : "";
          let preload: string | null = "";
          try {
            if (guid && services.prepareAssets) preload = await host.materials.prepareReplacement(replacement, guid, target, () => host.canInvokeOwner(target), (error) => host.reportLatentError(error, self));
            if (self?.destroyed) throw new LatentCallAborted("The caller was destroyed while the material loaded");
            if (preload === null) {
              // Replaced, it goes on once the newer one is set, with what the mesh has then: what follows works on that.
              if (replacement.next) await host.materials.latestSettled(replacement);
              await nextTick(self);
              return host.canInvokeOwner(target) ? (target.getVariable("materialObject") as MaterialObject | null) ?? null : null;
            }
            const material = this.setMeshMaterial(target, guid);
            host.materials.retainMaterialPreload(target, "material", { id: preload, guid });
            preload = "";
            return material;
          } finally {
            if (preload) services.releaseAcquiredAssets?.(preload);
            host.materials.settleReplacement(replacement);
          }
        },
        async setMaterialTextureParameterAsync(material, name, value) {
          const { self } = this;
          if (material instanceof MaterialObject && !host.canInvokeOwner(material)) await begunPlay(material);
          if (!host.materials.materialAvailable(material) || typeof name !== "string" || !name.trim()) return;
          const key = `texture:${name.trim()}`;
          const replacement = host.materials.beginMaterialReplacement(material, key);
          const guid = typeof value === "string" ? value.trim() : "";
          let preload: string | null = "";
          try {
            if (guid && services.prepareAssets) preload = await host.materials.prepareReplacement(replacement, guid, material instanceof MaterialObject ? material.component : self,
              () => host.materials.materialAvailable(material), (error) => host.reportLatentError(error, self));
            if (self?.destroyed) throw new LatentCallAborted("The caller was destroyed while the texture loaded");
            if (preload === null) { await nextTick(self); return; }
            this.setMaterialTextureParameter(material, name, guid || null);
            host.materials.retainMaterialPreload(material, key, { id: preload, guid });
            preload = "";
          } finally {
            if (preload) services.releaseAcquiredAssets?.(preload);
            host.materials.settleReplacement(replacement);
          }
        },
        destroyActor(actor) {
          const target = asActor(actor);
          if (target) services.destroyActor(target);
        },
        setActorLocation(actor, location, teleport) {
          const target = transformTarget(actor);
          const position = finiteVector(location, 0);
          if (!target || !position) return;
          writeObservedPosition(target.transform, position.x, position.y, position.z);
          moveBody(services, target, teleport);
        },
        getActorZOrder(actor) {
          const target = asActor(actor);
          return target && !target.destroyed ? zOrderFromDepth(target.scriptTransform.position.z) : 0;
        },
        setActorZOrder(actor, zOrder) {
          const target = transformTarget(actor);
          const order = Math.trunc(Number(zOrder));
          if (!target || !Number.isFinite(order)) return;
          const position = target.transform.position;
          if (!writeObservedPosition(target.transform, position.x, position.y, depthFromZOrder(order))) return;
          services.teleportActor?.(target);
        },
        setActorLocationXYZ(actor, x, y, z, teleport) {
          const target = transformTarget(actor);
          if (!target || !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return;
          writeObservedPosition(target.transform, x, y, z);
          moveBody(services, target, teleport);
        },
        addActorWorldOffset(actor, offset, teleport) {
          const delta = finiteVector(offset, 0);
          if (delta) this.addActorWorldOffsetXYZ(actor, delta.x, delta.y, delta.z, teleport);
        },
        // In world space: an attached actor moves along the world's axes, written back in its parent's space.
        addActorWorldOffsetXYZ(actor, dx, dy, dz, teleport) {
          const target = transformTarget(actor);
          if (!target || !Number.isFinite(dx) || !Number.isFinite(dy) || !Number.isFinite(dz)) return;
          let { x, y, z } = target.transform.position;
          if (actorParentGuid(target) !== null) {
            const findActor = (guid: string) => services.findActor?.(guid);
            const world = actorChainWorldTransform(target, findActor);
            if (!world) return;
            world.position = { x: world.position.x + dx, y: world.position.y + dy, z: world.position.z + dz };
            const local = actorLocalPoseForWorld(target, world, findActor);
            if (!local) return;
            ({ x, y, z } = local.position);
          } else {
            x += dx;
            y += dy;
            z += dz;
          }
          if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return;
          writeObservedPosition(target.transform, x, y, z);
          moveBody(services, target, teleport);
        },
        setActorRotation(actor, rotation, teleport) {
          const target = transformTarget(actor);
          const rotator = finiteRotator(rotation);
          if (!target || !rotator) return;
          eulerToQuatScratch(rotator.pitch, rotator.yaw, rotator.roll);
          writeObservedRotation(target.transform, EULER_SCRATCH.x, EULER_SCRATCH.y, EULER_SCRATCH.z, EULER_SCRATCH.w);
          moveBody(services, target, teleport);
        },
        setActorRotationPYR(actor, pitch, yaw, roll, teleport) {
          const target = transformTarget(actor);
          if (!target || !Number.isFinite(pitch) || !Number.isFinite(yaw) || !Number.isFinite(roll)) return;
          eulerToQuatScratch(pitch, yaw, roll);
          writeObservedRotation(target.transform, EULER_SCRATCH.x, EULER_SCRATCH.y, EULER_SCRATCH.z, EULER_SCRATCH.w);
          moveBody(services, target, teleport);
        },
        setActorScale(actor, scale) {
          const target = transformTarget(actor);
          const next = finiteVector(scale, 1);
          if (!target || !next) return;
          writeObservedScale(target.transform, next.x, next.y, next.z);
          services.teleportActor?.(target);
        },
        setActorScaleXYZ(actor, x, y, z) {
          const target = transformTarget(actor);
          if (!target || !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return;
          writeObservedScale(target.transform, x, y, z);
          services.teleportActor?.(target);
        },
        setActorTransform(actor, transform, teleport) {
          const target = transformTarget(actor);
          if (!target || !transform) return;
          // Every supplied part is checked first, so a non-finite part changes nothing.
          const position = transform.position ? finiteVector(transform.position, 0) : undefined;
          let rotation = transform.rotation ? finiteQuat(transform.rotation) : undefined;
          const scale = transform.scale ? finiteVector(transform.scale, 1) : undefined;
          if (position === null || rotation === null || scale === null) return;
          // Make Transform gives a rotation of length 1; Code can hand over any length.
          if (rotation) {
            const length = Math.hypot(rotation.x, rotation.y, rotation.z, rotation.w);
            if (length === 0) reportBadValue("script.zero_rotation", "Set Actor Transform got a quaternion of length 0, which is no rotation, so it used (0, 0, 0, 1).");
            if (Math.abs(length - 1) > 1e-9) rotation = normalizeQuat(rotation);
          }
          if (position && rotation && scale) {
            writeObservedTransform(target.transform, { position, rotation, scale });
          } else if (position && rotation) {
            writeObservedPose(target.transform, position, rotation);
          } else {
            if (position) writeObservedPosition(target.transform, position.x, position.y, position.z);
            if (rotation) writeObservedRotation(target.transform, rotation.x, rotation.y, rotation.z, rotation.w);
            if (scale) writeObservedScale(target.transform, scale.x, scale.y, scale.z);
          }
          moveBody(services, target, teleport);
        },
        attachToBone(actor, target, boneName) {
          const child = asActor(actor);
          const parent = asActor(target);
          if (!child || child.destroyed || !parent || parent.destroyed ||
            typeof boneName !== "string" || !boneName.trim()) return;
          if (refuseParentCycle(services, child, parent, "Attach to Bone")) return;
          // Without a renderer attachment the child would sit at the parent's
          // origin, so a refused attachment keeps its parent link and pose.
          if (!services.attachToBone?.(child, parent, boneName)) return;
          child.setVariable("parentId", parent.guid);
          child.transform.position = { x: 0, y: 0, z: 0 };
          child.transform.rotation = { x: 0, y: 0, z: 0, w: 1 };
        },
        async executeConsoleCommandAsync(command) {
          const { self } = this;
          const result = await (services.executeConsoleCommandAsync?.(String(command ?? "")) ?? services.executeConsoleCommand(String(command ?? "")));
          if (self?.destroyed) throw new LatentCallAborted("The console command caller was destroyed");
          return result;
        },
        // Waits and timers belong to the object running the graph, which in a Function Library
        // call is the caller: they end with it, pause with it, and each object has its own.
        delay(seconds) {
          return services.delay(seconds, this.#owner);
        },
        waitSlotAnimation(handle, phase) {
          return services.waitSlotAnimation?.(handle, phase, this.#owner) ?? false;
        },
        delayOneTick() {
          if (!services.delayOneTick) throw new Error("This host cannot delay by one tick");
          return services.delayOneTick(this.#owner);
        },
        // Keyed like `flowState`: one wait per node of this script for each object.
        retriggerableDelay(nodeId, seconds) {
          const flowNamespace = this.#flowNamespace;
          if (!services.retriggerableDelay) throw new Error("This host cannot run a Retriggerable Delay");
          const key = flowNamespace ? `${flowNamespace}\0${String(nodeId)}` : String(nodeId);
          return services.retriggerableDelay(key, seconds, this.#owner);
        },
        setTimer(delegate, time, looping, firstDelay) {
          return ({
          Id: delegate instanceof EventDelegate ? services.timers?.set(this.#owner, delegate, time, looping, firstDelay) ?? 0 : 0,
        });
        },
        callInterface(target, interfaceGuid, method, args, waits = false) {
          const { deltaSeconds, tickIndex } = this;
          const contextOwner = this.#owner;
          const registry = services.interfaceRegistry;
          if (!registry) return NO_ARGS;
          const callArgs = args ?? NO_ARGS;
          if (isReleasedObject(target)) {
            // No handler runs: the call reads the pin defaults, as for no receiver.
            reportDestroyedTarget(services, host.classDisplayName, "call", method, target);
            return dispatchInterface(registry, NO_INTERFACE_RECEIVER, String(interfaceGuid), String(method), callArgs);
          }
          const receiver = target as InterfaceDispatchTarget | null | undefined;
          // A missing or unadmitted receiver runs no handler and reads the pin defaults.
          const dispatchTarget: InterfaceDispatchTarget = !receiver ? NO_INTERFACE_RECEIVER
            : !(receiver instanceof EngineObject) || host.canInvokeOwner(receiver) ? receiver
              : { guid: receiver.guid, classId: receiver.classId, implementedInterfaces: receiver.implementedInterfaces };
          if (receiver instanceof EngineObject && dispatchTarget !== receiver && receiver.implementedInterfaces.includes(String(interfaceGuid))) {
            const outputs = registry.get(String(interfaceGuid))?.methods.find((entry) => entry.name === String(method))?.outputs ?? {};
            const given = copyPlainData(callArgs);
            callOnceSpawned(services, host.classDisplayName, receiver, String(method), Object.keys(outputs).length > 0, () => {
              host.withInterfaceCaller({ deltaSeconds, tickIndex }, () => dispatchInterface(registry, receiver, String(interfaceGuid), String(method), given));
            });
          }
          const outputs = host.withInterfaceCaller({ deltaSeconds, tickIndex, waits }, () =>
            dispatchInterface(registry, dispatchTarget, String(interfaceGuid), String(method), callArgs));
          if (!waits || !isThenable(outputs)) return outputs;
          return outputs.then((late) => {
            if (contextOwner?.destroyed) throw new RuntimeContinuationCancelled("ownerDestroyed");
            return late;
          });
        },
        getComponent(actor, classId) {
          const target = String(classId ?? "");
          if (!target) return null;
          // A subclass matches, as in Get First Component of Type.
          return asActor(actor)?.components.find((c) => !c.destroyed &&
            (c.classId === target || (services.classRegistry?.isA(c.classId, target) ?? false))) ?? null;
        },
        getComponentById(actor, componentId) {
          const target = actor ?? null;
          // Spawned prefabs resolve their own sourceId before an authored scene
          // component with the same id can claim the stream-wide translation.
          const local = findComponentById(asActor(target), componentId);
          if (local) return local;
          return findComponentByIdFromTarget(
            target,
            services.resolveInstanceId?.(target, componentId) ?? componentId,
            services.getActors?.(),
            services.getSceneReference?.(target) ?? null,
            services.getWorld?.(),
          );
        },
        getOwnedActor(actorId) {
          const { self } = this;
          return ownedActor(services, self, String(actorId ?? ""));
        },
        getOwnedTimelineClip(clipId) {
          const { self } = this;
          return services.timelineClip?.(self, String(clipId ?? "")) ?? null;
        },
        getOwnedComponent(actorId, componentId) {
          const { self } = this;
          return findComponentById(ownedActor(services, self, String(actorId ?? "")), String(componentId ?? ""));
        },
        callComponentFunction(target, name, args) {
          if (isReleasedObject(target)) {
            reportDestroyedTarget(services, host.classDisplayName, "call", name, target);
            return NO_ARGS;
          }
          return callNativeComponentFunction(host, target, String(name ?? ""), args ?? NO_ARGS);
        },
        addComponent(actor, classId, transform) {
          const target = asActor(actor);
          if (!target) return null;
          const id = String(classId ?? "").trim();
          const layer = Boolean(target.sceneLayerId);
          if (!target.destroyed && (layer ? isSceneLayerDeniedComponent(id) : isSceneLayerExclusiveComponent(id))) {
            const name = target.getVariable("name");
            const component = humanizePropertyLabel(id.replace(/Component$/, ""));
            const message = `Add Component cannot add a ${component} to "${typeof name === "string" && name.trim() ? name : target.classId}": ${
              layer ? "a Scene Layer actor cannot hold it." : "it works only on Scene Layer actors."}`;
            if (services.reportScriptDiagnostic) {
              services.reportScriptDiagnostic({ severity: "warning", code: "script.component_context", category: "Script", message,
                location: services.locateScriptNode?.() ?? null });
            } else services.log("warning", "Script", message);
            return null;
          }
          return services.addComponent?.(target, id, transform) ?? null;
        },
        removeComponent(component) {
          // The subject guard reports an empty or destroyed reference before this runs.
          if (component instanceof ActorComponent) {
            services.removeComponent?.(component);
            return;
          }
          if (!(component instanceof EngineObject) || component.destroyed) return;
          const name = component.getVariable("name");
          const message = `Remove Component has no effect on "${typeof name === "string" && name.trim() ? name : component.classId}": it is not a component.`;
          if (services.reportScriptDiagnostic) {
            services.reportScriptDiagnostic({ severity: "warning", code: "script.missing_component", category: "Script", message,
              location: services.locateScriptNode?.() ?? null });
          } else services.log("warning", "Script", message);
        },
        spawnActor(classId, transform) {
          const { self } = this;
          return services.spawnActor?.(String(classId), transform, self) ?? null;
        },
        $spawnActorAsync(classId, transform, values) {
          const { self } = this;
          if (!services.spawnActorAsync) throw new Error("This host cannot prepare a cold actor; use a runtime with asset loading");
          return spawned(self, services.spawnActorAsync(String(classId), transform, self, values ? { values } : undefined));
        },
        $beginDeferredSpawnActorAsync(classId, transform, values) {
          const { self } = this;
          if (!services.beginDeferredSpawnAsync) throw new Error("This host cannot defer an actor spawn");
          return spawned(self, services.beginDeferredSpawnAsync(String(classId), transform, self, values ? { values } : undefined));
        },
        finishDeferredSpawnActor(actor) {
          const target = asActor(actor);
          if (!target) return null;
          if (!services.finishDeferredSpawn) throw new Error("This host cannot defer an actor spawn");
          return services.finishDeferredSpawn(target);
        },
        // A destroyed owner's handle would never be released, so it gets none. A host
        // without load handles hands out "" too and fails every wait and state read.
        requestAssetLoad(assets, options) {
          const { self } = this;
          return self?.destroyed ? "" : services.requestAssetLoad?.(Array.isArray(assets) ? assets : [], self, options) ?? "";
        },
        requestClassLoad(classId, options) {
          const { self } = this;
          return self?.destroyed ? "" : services.requestClassLoad?.(String(classId ?? ""), self, options) ?? "";
        },
        async waitForAssetLoad(handle, options) {
          const { self } = this;
          const result = await services.waitForAssetLoad?.(handle, self, options?.blocking === true) ?? {
            success: false, errorMessage: ASSET_LOADING_UNAVAILABLE,
          };
          if (self?.destroyed) throw new LatentCallAborted("The asset load caller was destroyed");
          return result;
        },
        unloadAsset(asset, options) {
          const { self } = this;
          return services.unloadAsset?.(String(asset ?? ""), self, options);
        },
        async loadSceneBlocking(target) {
          const { self } = this;
          await services.loadScene?.(target, true);
          await services.waitForSimulation?.(self);
          if (self?.destroyed) throw new LatentCallAborted("The streaming caller was destroyed.");
        },
        async unloadSceneBlocking(target) {
          const { self } = this;
          await services.unloadScene?.(target, true);
          await services.waitForSimulation?.(self);
          if (self?.destroyed) throw new LatentCallAborted("The streaming caller was destroyed.");
        },
        getSceneReference() {
          const { self } = this;
          const scene = services.getSceneReference?.(self) ?? null;
          return scene && !scene.destroyed ? scene : null;
        },
        getRichTextTagValue(key) {
          return typeof key === "string" && key ? services.richTextTagValue?.(this.self, key) ?? "" : "";
        },
        invokeCustomEvent(target, eventName, eventArgs) {
          const { deltaSeconds, tickIndex } = this;
          if (isReleasedObject(target)) {
            reportDestroyedTarget(services, host.classDisplayName, "call", eventName, target);
            return;
          }
          const receiver = target as EngineObject | null | undefined;
          if (!receiver || typeof eventName !== "string" || !eventName) return;
          if (host.canInvokeOwner(receiver)) {
            runCustomEvent(receiver, eventName, eventArgs ?? undefined, deltaSeconds, tickIndex);
            return;
          }
          const given = copyPlainData(eventArgs ?? undefined);
          services.runOnceSpawned?.(receiver, () => runCustomEvent(receiver, eventName, given, deltaSeconds, tickIndex));
        },
        callGlobalEvent(guid, eventArgs) {
          host.dispatchGlobalEvent(guid, eventArgs && typeof eventArgs === "object" ? eventArgs : NO_ARGS, this.deltaSeconds, this.tickIndex);
        },
        callDispatcher(owner, name, values) {
          host.dispatchers.call(
            owner,
            name,
            Array.isArray(values) ? values : [],
            (delegate, args, passed) => {
              // A listener whose object's destruction finished is gone, not a script's mistake: it runs nothing and reports nothing.
              if (delegate.object.stateReleased) return;
              // A Code function takes the values by position, as its parameters, on the object that bound it.
              if (delegate.kind === "code") host.invokeCodeDelegate(delegate, passed, this.deltaSeconds, this.tickIndex);
              else if (delegate.kind === "function") void this.invokeFunction(delegate.object, delegate.name, args);
              else this.invokeCustomEvent(delegate.object, delegate.name, args);
            },
            () => services.log(
              "error",
              "Script",
              `Event Dispatcher "${name}" was called inside its own listeners more than ${DISPATCHER_MAX_DEPTH} times; the deeper Calls were skipped.`,
            ),
          );
        },
        invokeEvent(classId, eventName, eventArgs) {
          const { self, deltaSeconds, tickIndex } = this;
          const extras = this.#extras;
          if (self && !host.canInvokeOwner(self)) return;
          if (typeof classId !== "string" || !classId.trim()) return;
          if (typeof eventName !== "string" || !eventName) return;
          // Call Parent passes the parent class; resolve from there, never from self.
          const loaded = host.eventScriptsFor(classId.trim(), eventName, self);
          if (!loaded) return;
          // A tick's Delta Seconds is the run's own, not one of the event's arguments: one connected to Call Parent goes with it.
          const replaced = TICK_EVENTS.has(eventName) ? eventArgs?.deltaSeconds : undefined;
          host.dispatchEvent(
            loaded, eventName, self, typeof replaced === "number" ? replaced : deltaSeconds, tickIndex, eventArgs ?? NO_ARGS, extras,
          );
        },
        invokeParentFunction(parentClassId, functionName, fnArgs) {
          const { self, deltaSeconds, tickIndex } = this;
          const contextOwner = this.#owner, extras = this.#extras;
          if (self && !host.canInvokeOwner(self)) return NO_ARGS;
          if (typeof parentClassId !== "string" || !parentClassId.trim()) return NO_ARGS;
          if (typeof functionName !== "string" || !functionName) return NO_ARGS;
          // Resolved from the owning Class's parent, never from self's class: an override calling up skips itself.
          const loaded = host.functionScriptsFor(parentClassId.trim(), functionName);
          if (!loaded) return NO_ARGS;
          return runFunctionChain(
            loaded, 0, NO_ARGS, self, functionName, fnArgs ?? NO_ARGS,
            deltaSeconds, tickIndex, extras, null, contextOwner, extras,
          );
        },
        invokeFunction(target, functionName, fnArgs) {
          const { deltaSeconds, tickIndex } = this;
          const contextOwner = this.#owner, extras = this.#extras;
          if (typeof functionName !== "string" || !functionName) {
            if (extras?.saveMigrationData) throw new SaveGameError("incompatible", "A save migration called an invalid function.");
            return NO_ARGS;
          }
          let loaded: LoadedScript[] | undefined;
          let receiver: EngineObject | null = null;
          if (typeof target === "string") {
            loaded = host.functionScriptsFor(target, functionName);
          } else {
            const object = target as EngineObject | null | undefined;
            if (isReleasedObject(object) && !extras?.saveMigrationData) {
              reportDestroyedTarget(services, host.classDisplayName, "call", functionName, object);
              return NO_ARGS;
            }
            if (!object || !host.canInvokeOwner(object)) {
              if (extras?.saveMigrationData) throw new SaveGameError("incompatible", "A save migration function's owner is unavailable.");
              const waiting = object && host.functionScriptsFor(object.classId, functionName);
              if (!object || !waiting) return NO_ARGS;
              const point = waiting.flatMap(({ script }) => script.entryPoints).find((entry) => entry.name === functionName);
              const given = copyPlainData(fnArgs ?? NO_ARGS), callExtras = chainExtras(extras);
              callOnceSpawned(services, host.classDisplayName, object, point?.title ?? functionName, !!point?.outputs?.length, () => {
                void runFunctionChain(waiting, 0, NO_ARGS, object, functionName, given, deltaSeconds, tickIndex, callExtras, null, null, undefined);
              });
              return NO_ARGS;
            }
            receiver = object;
            loaded = host.functionScriptsFor(object.classId, functionName);
          }
          if (!loaded) {
            if (extras?.saveMigrationData) throw new SaveGameError("incompatible", `Save migration function “${functionName}” is missing.`);
            return NO_ARGS;
          }
          // A function on the caller keeps the call's extras; a static library call also gets its caller as
          // owner without allocating a spread object. Another object's function runs on that object's own
          // variables, so only what follows the whole call chain goes with it.
          const nestedExtras = !receiver ? extras : receiver === this.self ? extras : chainExtras(extras);
          const nestedCallerOwner = !receiver ? contextOwner : null;
          return runFunctionChain(
            loaded, 0, NO_ARGS, receiver, functionName, fnArgs ?? NO_ARGS,
            deltaSeconds, tickIndex, nestedExtras, nestedCallerOwner, contextOwner, extras,
          );
        },
        // The input mode gives each side of the game (the Scene's, the Scene Layers') the device or nothing.
        getInputState(inputType) {
          return services.getInputState?.(inputType, this.#owner) ?? null;
        },
        getPressedKeys() {
          const keys = input?.getPressedKeys?.() ?? NO_PRESSED_KEYS;
          return deviceInput ? deviceInput.pressedKeys(this.#owner, keys) : keys;
        },
        isKeyDown(key) {
          const down = input?.isKeyDown?.(key) ?? false;
          return deviceInput ? deviceInput.keyDown(this.#owner, key, down) : down;
        },
        getCursorPosition() {
          const cursor = input?.getCursorPosition?.() ?? IDLE_CURSOR;
          return deviceInput ? deviceInput.cursor(this.#owner, cursor) : cursor;
        },
        getTouches() {
          const touches = input?.getTouches?.() ?? NO_TOUCHES;
          return deviceInput ? deviceInput.touches(this.#owner, touches) : touches;
        },
        getTouchEvents() {
          const events = input?.getTouchEvents?.() ?? NO_TOUCHES;
          return deviceInput ? deviceInput.touchEvents(this.#owner, events) : events;
        },
        getDeviceMotion() {
          const motion = input?.getDeviceMotion?.() ?? idleDeviceMotion();
          return deviceInput ? deviceInput.motion(this.#owner, motion) : motion;
        },
        calibrateTilt() {
          return input?.calibrateTilt?.();
        },
        setCursorVisible(visible) {
          if (services.setCursorVisible) {
            services.setCursorVisible(visible === true);
          } else {
            input?.setCursorVisible?.(visible === true);
          }
        },
        setGamepadRumble(gamepadIndex, intensity, durationMs) {
          input?.setGamepadRumble?.(gamepadIndex, intensity, durationMs);
        },
        vibrateDevice(durationMs) {
          return input?.vibrateDevice?.(durationMs);
        },
        sampleWater(position, waterActor) {
          const contextOwner = this.#owner;
          if (waterActor?.destroyed) return { ...emptyWaterSample(), waterDepth: 0, actor: null };
          const sample = services.sampleWater?.(position, waterActor?.guid ?? null, contextOwner);
          return sample ? { ...sample, actor: resolveLiveActor(services, sample.actorId) } : { ...emptyWaterSample(), waterDepth: 0, actor: null };
        },
        lineTrace(start, end, channel, options) {
          const contextOwner = this.#owner;
          const hit = services.lineTrace?.(start, end, queryOptions(channel, options?.actorsToIgnore, options?.ignoreSelf, contextOwner), contextOwner) ?? {
            hit: false,
            location: null,
            actorId: null,
            normal: null,
            distance: 0,
            bodyId: null,
          };
          if (services.traceDebugDraw !== false && options?.drawDebug === true) {
            const location = hit.hit === true ? hit.location : null;
            services.drawDebug?.({
              kind: "line",
              start,
              end: location ?? end,
              thickness: 1,
              color: location
                ? { x: 0, y: 1, z: 0, w: 1 }
                : { x: 1, y: 0, z: 0, w: 1 },
              duration: 0,
            });
            if (location) {
              services.drawDebug?.({
                kind: "circle",
                center: location,
                radius: 0.08 * UNITS_PER_METRE,
                rotation: lookAtRotator({ x: 0, y: 0, z: 0 }, hit.normal),
                color: { x: 1, y: 0, z: 0, w: 1 },
                duration: 0,
              });
            }
          }
          return {
            hit: hit.hit === true,
            location: hit.location ?? null,
            normal: hit.normal ?? null,
            distance: hit.distance ?? 0,
            actor: resolveLiveActor(services, hit.actorId),
          };
        },
        projectCursorToScene(channel, options) {
          const contextOwner = this.#owner;
          if (deviceInput?.receives(contextOwner) === false) return screenProjection(undefined);
          return screenProjection(services.projectCursorToScene?.(channel, options, contextOwner));
        },
        projectTouchToScene(finger, channel, options) {
          const contextOwner = this.#owner;
          if (deviceInput?.receives(contextOwner) === false) return screenProjection(undefined);
          return screenProjection(services.projectTouchToScene?.(finger, channel, options, contextOwner));
        },
        projectWorldToScreen(worldLocation) {
          return services.projectWorldToScreen?.(worldLocation) ?? { screenPosition: { x: 0, y: 0 }, behindCamera: true };
        },
        deprojectScreenToWorld(screenPosition) {
          return services.deprojectScreenToWorld?.(screenPosition) ?? {
            worldOrigin: { x: 0, y: 0, z: 0 }, worldDirection: { x: 0, y: 0, z: 1 }, worldLocation: { x: 0, y: 0, z: 0 },
          };
        },
        // The state the tick's input events ran with (`emitInputEventEntry`), for an owner that gets them.
        isInputActionHeld(input) {
          if (!input || services.receivesInput?.(this.#owner) === false) return false;
          const state = services.getInputState?.(input, this.#owner) ?? null;
          return state?.valueType === "button" && state.held === true;
        },
        getInputAxisValue(input, valueType) {
          const state = !input || services.receivesInput?.(this.#owner) === false ? null : services.getInputState?.(input, this.#owner) ?? null;
          const type = valueType ?? (state?.valueType === "2d" ? "2d" : "1d");
          const value = state?.valueType === type ? state.value : undefined;
          if (type === "2d") {
            const pair = value as { x?: number; y?: number } | undefined;
            return { x: pair?.x ?? 0, y: pair?.y ?? 0 };
          }
          return typeof value === "number" ? value : 0;
        },
        sphereOverlap(center, radius, channel) {
          const contextOwner = this.#owner;
          const overlap = services.sphereOverlap?.(center, radius, channel, contextOwner) ?? {
            actorIds: [],
            bodyIds: [],
          };
          return {
            actorIds: overlap.actorIds,
            bodyIds: overlap.bodyIds,
            actors: resolveLiveActors(services, overlap.actorIds),
          };
        },
        shapeSweep(shape, start, end, channel, actorsToIgnore, ignoreSelf) {
          const contextOwner = this.#owner;
          const hit = services.shapeSweep?.(shape, start, end, queryOptions(channel, actorsToIgnore, ignoreSelf, contextOwner), contextOwner) ?? {
            hit: false,
            location: null,
            normal: null,
            distance: 0,
            actorId: null,
            bodyId: null,
          };
          return {
            hit: hit.hit === true,
            location: hit.location ?? null,
            normal: hit.normal ?? null,
            distance: hit.distance ?? 0,
            actor: resolveLiveActor(services, hit.actorId),
          };
        },
        multiTrace(shape, start, end, channel, actorsToIgnore, ignoreSelf) {
          const contextOwner = this.#owner;
          return (services.multiTrace?.(shape, start, end, queryOptions(channel, actorsToIgnore, ignoreSelf, contextOwner), contextOwner) ?? [])
            .map((hit) => ({ ...hit, actor: resolveLiveActor(services, hit.actorId) }))
            // An actor destroyed by an earlier handler this tick is no hit.
            .filter((hit) => hit.actor !== null)
            .map((hit) => ({
              Hit: true,
              Location: hit.location ?? { x: 0, y: 0, z: 0 },
              Normal: hit.normal ?? { x: 0, y: 0, z: 0 },
              Actor: hit.actor,
              Distance: hit.distance ?? 0,
            }));
        },
        shapeOverlap(shape, pose, channel) {
          const contextOwner = this.#owner;
          return resolveLiveActors(services, services.shapeOverlap?.(shape, pose, queryOptions(channel, undefined), contextOwner)?.actorIds ?? []);
        },
        addImpulse(actor, impulse, strength) {
          const target = asActor(actor);
          if (!target) return;
          const given = target.world ? impulse : copyPlainData(impulse);
          const push = () => services.addImpulse?.(target, given, strength, "Add Impulse");
          if (!services.runOnceSpawned?.(target, push)) push();
        },
        moveCharacter(actor, translation, offset, collider) {
          const { deltaSeconds } = this;
          const target = asActor(actor);
          if (!target) return;
          services.moveCharacter?.(
            target,
            translation,
            deltaSeconds,
            offset,
            asActorComponent(collider),
          );
        },
        playSoundAttached(asset, attachTo, bone, location, rotation, locationType, stopWithTarget, volume, pitch) {
          const owner = this.#owner;
          const target = attachTo == null ? asActor(owner) ?? asActorComponent(owner)?.owner ?? null : asActorComponent(attachTo) ?? asActor(attachTo);
          const actor = target instanceof ActorComponent ? target.owner : target;
          // Attached to what is gone, it has no place to play.
          if (attachTo != null && (!actor || actor.destroyed || target?.destroyed)) return { Id: 0 };
          return playScriptSound(owner, asset, volume, {
            ...(target ? { attach: {
              target, bone: typeof bone === "string" ? bone.trim() : "", location: finiteVector(location as never, 0) ?? { x: 0, y: 0, z: 0 },
              rotation: rotatorToQuat(finiteRotator(rotation as never)), locationType, stopWithTarget: stopWithTarget === true,
            } } : {}),
            pitch: pitchMultiplier(pitch),
          });
        },
        playSound2D(asset, volume, pitch) {
          return playScriptSound(this.#owner, asset, volume, { nonSpatial: true, pitch: pitchMultiplier(pitch) });
        },
        playSoundAtLocation(asset, location, volume, pitch) {
          const position = finiteVector(location as never, 0);
          return playScriptSound(this.#owner, asset, volume, { ...(position ? { location: position } : {}), pitch: pitchMultiplier(pitch) });
        },
        createTimelineClip(target, assetGuid, inputs) {
          return target instanceof TimelineObject && !target.destroyed
            ? services.createTimelineClip?.(target, String(assetGuid), inputs ?? {}, this.#owner) ?? null : null;
        },
        spawnParticlesAtLocation(system, location, rotation, scale, autoDestroy = true) {
          const { self } = this;
          return spawnParticles(self, { systemGuid: String(system ?? "").trim(), location, rotation, scale, autoDestroy: autoDestroy !== false });
        },
        spawnParticlesAttached(system, attachTo, bone, locationOffset, rotationOffset, autoDestroy = true) {
          const { self } = this;
          return spawnParticles(self, { systemGuid: String(system ?? "").trim(), attachTo: attachTo ?? null, bone: String(bone ?? ""),
            location: locationOffset, rotation: rotationOffset, autoDestroy: autoDestroy !== false });
        },
        spawnDecal(material, location, rotation, size, lifetime = 0, fadeOutDuration = 0, tint, opacity = 1) {
          const { self } = this;
          const guid = typeof material === "string" ? material.trim() : "";
          if (!guid) return;
          const pos = finiteVector(location as never, 0) ?? { x: 0, y: 0, z: 0 };
          const rot = rotatorToQuat(finiteRotator(rotation as never));
          // A metre on each side unless sized.
          const ext = finiteVector(size as never, UNITS_PER_METRE) ?? { x: UNITS_PER_METRE, y: UNITS_PER_METRE, z: UNITS_PER_METRE };
          const life = Number(lifetime);
          const fade = Number(fadeOutDuration);
          const color = finiteVector(tint as never, 1) ?? { x: 1, y: 1, z: 1 };
          const alpha = Number(opacity);
          const decal: DynamicDecalSpawnRequest = {
            materialGuid: guid,
            tint: [color.x, color.y, color.z].map((channel) => Math.min(1, Math.max(0, channel))) as [number, number, number],
            opacity: Number.isFinite(alpha) ? Math.min(1, Math.max(0, alpha)) : 1,
            position: [pos.x, pos.y, pos.z],
            rotation: [rot.x, rot.y, rot.z, rot.w],
            size: [ext.x > 0 ? ext.x : UNITS_PER_METRE, ext.y > 0 ? ext.y : UNITS_PER_METRE, ext.z > 0 ? ext.z : UNITS_PER_METRE],
            lifetime: Number.isFinite(life) && life > 0 ? life : 0,
            fadeOutDuration: Number.isFinite(fade) && fade > 0 ? fade : 0,
          };
          // A Material its owner did not load: the decal spawns, with its full Lifetime, once the Material loads.
          host.assetLoads.whenLoaded(guid, { type: "Material", consumer: "Spawn Decal", onLoad: "the decal spawns when it is loaded" },
            self, () => services.spawnDecal?.(decal));
        },
        async createSceneLayerAsync(assetGuid, zOrder) {
          const { self } = this;
          if (!services.createSceneLayerAsync) throw new Error("This host cannot prepare a cold SceneLayer");
          const layer = await services.createSceneLayerAsync(String(assetGuid ?? ""), Number(zOrder) || 0, self);
          if (self?.destroyed) throw new LatentCallAborted("The SceneLayer caller was destroyed");
          return layer;
        },
        moveTo(actor, destination, track) {
          const given = asActor(actor), target = given?.destroyed ? null : given;
          // An empty or destroyed Target moves nothing; a tracked Move to still finishes, Failed.
          if (!target && !track) return 0;
          return services.moveTo?.(target, destination, track) ?? 0;
        },
        waitMoveTo(handle) {
          return services.waitMoveTo?.(handle, this.#owner) ?? "Failed";
        },
        stopMovement(actor) {
          const target = asActor(actor);
          if (!target) return;
          services.stopMovement?.(target);
        },
      };
      Object.assign(Context.prototype, methods, { random });
      Object.setPrototypeOf(Context.prototype, host.hostMembers);
    }
  }
  return Context as unknown as ScriptContextConstructor;
}


function ownedActor(services: ScriptHostServices, owner: EngineObject | null, actorId: string): Actor | null {
  return ownedSceneActor(owner, actorId, (guid) => services.findActor?.(guid), (scene, id) => services.resolveInstanceId?.(scene, id) ?? id);
}
