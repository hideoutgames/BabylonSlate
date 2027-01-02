import { CODE_COMPONENT_CLASS_ID, CODE_COMPONENT_CLASS_PROPERTY, CODE_COMPONENT_CODE_PROPERTY, formatMemberName, loadExtensionGameLibraries, RandomStream, sourceUrlLabel, SaveGameError, type ExtensionLibraries, type ExtensionObjectRuntime, type SaveGameMigrationData, type SaveGameService, classVariableKey } from "@haptic/core";
import {
  interfaceHandlerKey,
  isCreatableObjectChain,
  isLockedEngineClassId,
  SUBSYSTEM_CLASS_ID,
  Actor,
  ActorComponent,
  SceneSubsystem,
  EngineObject,
  ENGINE_CLASS_SCRIPT_APIS,
  engineScriptApiFor,
  type LifecycleHooks,
  type TickContext,
  type InterfaceHandler,
} from "@haptic/object-model";
import type { AnimTransitionDecision } from "@haptic/anim-graph";
import { camelCaseName, GLOBAL_EVENT_ENTRY_PREFIX, globalEventEntryName, INPUT_EVENT, jsIdent, PHYSICS_TICK_EVENT } from "@haptic/scripting";
import { isInfiniteLoopError } from "@haptic/debugger";
import { CodeClassTable, engineDispatcherSpec } from "./code-classes";
import type { CodeDispatcherSpec } from "./code-dispatchers";
import { NOT_A_MEMBER, setCodeMemberNames, type CodeMemberResolver } from "./code-object-members";
import { copyValue, noteStored, ownValue } from "./code-values";
import { isReleasedObject, LOST_WRITE_DIAGNOSTIC_CODE, reportCodeMistake, reportDestroyedTarget } from "./destroyed-access";
import { objectClassDisplayName } from "./script-component-functions";
import { loadCompiledModule } from "./module-loader";
import { canOwnPhysicsTick, PhysicsTickOwners } from "./physics-tick-owners";
import { advanceTickInterval, clearTickInterval, tickIntervalPhase } from "./tick-interval";
import type { ScriptBreakpoints } from "./script-breakpoints";
import { createScriptContextClass, type PooledScriptContext, type ScriptContextConstructor, type ScriptContextHost } from "./script-context-factory";
import type {
  BtScriptExtras,
  VariableStore,
  CallerFrame,
  CompiledScript,
  HostContextMembers,
  LoadedScript,
  ScriptContext,
  ScriptExtras,
} from "./script-context-types";
import type { ScriptCostMeter } from "./script-cost-meter";
import type { ScriptDebugTrace } from "./script-debug";
import { entryMatchesComponentInvoke, findComponentById, isTextComponent } from "./script-host-helpers";
import { createHostMembers } from "./script-host-members";
import { DispatcherBindings, type EventDelegate } from "./script-dispatchers";
import { forwardedComponentEvent } from "./default-actor-forwarding";
import { GLOBAL_EVENT_MAX_DEPTH, GlobalEventReceivers, type GlobalEventReceiverSpec } from "./script-global-events";
import type { ScriptNodeLocation, ScriptHostServices } from "./script-host-services";
import { ScriptMaterialOwnership } from "./script-material-ownership";
import { RuntimeAssetLoadError } from "./asset-preloads";
import { ScriptAssetLoads } from "./script-asset-loads";
import { storedComponentWrite, unchangedComponentWrite } from "./runtime-property-writes";
import { endsCaller, RuntimeContinuationCancelled } from "./simulation-waits";
import { callOnceSpawned } from "./spawn-calls";
import { isThenable, TickWait } from "./tick-wait";

export type {
  AnimGraphControl, ScriptAssetLoadResult, ScriptColor, ScriptHostServices, SlotClipLoad, SlotClipLoader, SpawnActorOptions,
} from "./script-host-services";

/** What a graph function or a Code method returned, as its outputs by name. */
const outputRecord = (value: unknown): Record<string, unknown> =>
  (value && typeof value === "object" && !Array.isArray(value) ? value : {}) as Record<string, unknown>;

const DECISION_TT: AnimTransitionDecision = Object.freeze({ enter: true, exit: true });
const DECISION_TF: AnimTransitionDecision = Object.freeze({ enter: true, exit: false });
const DECISION_FT: AnimTransitionDecision = Object.freeze({ enter: false, exit: true });
const DECISION_FF: AnimTransitionDecision = Object.freeze({ enter: false, exit: false });
export type {
  CompiledScript,
  HostContextKey,
  ScreenProjection,
  ScriptContext,
  ScriptExtras,
  VariableStore,
} from "./script-context-types";
import { LatentFrameRoots } from "./latent-frame-roots";

/** An AnimationGraph asset may own several independently compiled Class modules. */
export function compiledScriptKey(script: Pick<CompiledScript, "assetGuid" | "classId">): string {
  return JSON.stringify([script.assetGuid, script.classId]);
}

export function compiledScriptSourceLabel(script: Pick<CompiledScript, "assetGuid" | "classId">): string {
  return `${sourceUrlLabel(script.assetGuid)}~${encodeURIComponent(script.classId)}`;
}

/** A module that does not parse, or throws as it loads, fails every script with it: the error names its Class and asset. */
function moduleLoadError(script: CompiledScript, error: unknown): RuntimeAssetLoadError {
  const cause = error instanceof Error ? error : new Error(String(error));
  const message = `${script.className?.trim() || script.classId} could not be loaded: ${cause.message}`;
  const named = new RuntimeAssetLoadError(message, [{ code: "runtime.uncaught", message, assetGuid: script.assetGuid, graphId: "" }]);
  if (cause.stack) named.stack = cause.stack;
  return named;
}

/** A loaded module is reused only when its source and export list are both unchanged. */
function sameModule(a: Pick<CompiledScript, "source" | "entryPoints">, b: Pick<CompiledScript, "source" | "entryPoints">): boolean {
  return a.source === b.source && a.entryPoints.length === b.entryPoints.length &&
    a.entryPoints.every((point, index) => point.name === b.entryPoints[index]!.name);
}

/** An entry point `dispatchEvent` can run, with its export. */
type IndexedEntryPoint = {
  point: CompiledScript["entryPoints"][number];
  fn: (ctx: ScriptContext) => unknown;
};

const NO_ENTRY_POINTS: readonly IndexedEntryPoint[] = [];

/** A member other Code reaches on an object (`CodeMemberResolver`), found once per class and name. */
type ObjectMember =
  | { kind: "codeField"; key: string }
  | { kind: "codeMethod"; codeClassId: string; method: string; exportName: string; title: string }
  | { kind: "graphVariable"; key: string }
  | { kind: "graphFunction"; exportName: string; title: string; inputs: readonly string[]; outputs: readonly string[] }
  | { kind: "graphEvent"; event: string; inputs: readonly string[] }
  /** An Event Dispatcher the object's Code class, graph Class or engine class declares: its handle. */
  | { kind: "dispatcher"; spec: CodeDispatcherSpec }
  /** A component a graph Class's Prefab has, read as its Get node reads it. */
  | { kind: "component"; componentId: string }
  | { kind: "engine" };

/** Whether `entry` exports a function `exportName`: a custom event may share a parent's function's name, and is never it. */
function exportsFunction({ exports, script }: LoadedScript, exportName: string): boolean {
  return typeof exports[exportName] === "function" && !script.entryPoints.some((point) => point.name === exportName && point.event !== undefined);
}

/** The outputs of a graph function's call as Code receives them: none, the one value, or an object by camelCase name. */
function graphFunctionResult(outputs: readonly string[], record: unknown): unknown {
  const values = record && typeof record === "object" ? record as Record<string, unknown> : {};
  if (outputs.length === 0) return undefined;
  if (outputs.length === 1) return values[outputs[0]!];
  return Object.fromEntries(outputs.map((name) => [camelCaseName(name), values[name]]));
}

/**
 * The live component `componentId` names on the actor a component event runs on: `self`, or a Code Component's owner;
 * null when it is gone.
 */
function sendingComponent(self: EngineObject | null, componentId: string | undefined): ActorComponent | null {
  if (!componentId) return null;
  const actor = self instanceof Actor ? self : self instanceof ActorComponent ? self.owner : null;
  return findComponentById(actor, componentId);
}

/**
 * The class whose scripts run for `component`: a Code Component's Code class (bound at its creation, else its asset's,
 * as physics may ask before it is created), else its own.
 */
function componentScriptClassId(component: ActorComponent, codeClassIdForAsset: (assetGuid: string) => string | null): string {
  if (component.classId !== CODE_COMPONENT_CLASS_ID) return component.classId;
  const bound = component.getVariable(CODE_COMPONENT_CLASS_PROPERTY);
  if (typeof bound === "string" && bound) return bound;
  return codeClassIdForAsset(String(component.getVariable(CODE_COMPONENT_CODE_PROPERTY) ?? "")) ?? component.classId;
}

/** The class whose Event Physics Tick runs for `owner`: a Code Component's bound Code class (as its other hooks), else its own. */
function physicsTickClassId(owner: EngineObject): string {
  if (owner.classId !== CODE_COMPONENT_CLASS_ID) return owner.classId;
  const bound = owner.getVariable(CODE_COMPONENT_CLASS_PROPERTY);
  return typeof bound === "string" && bound ? bound : owner.classId;
}

/**
 * Loads compiled graph modules and binds their entry points to actor
 * lifecycle hooks. One host per runtime session.
 */
export class ScriptHost {
  private readonly boundInterfaceKeys = new WeakMap<EngineObject, Set<string>>();
  /** Each save service's visual migration steps and the object whose event runs them. */
  private readonly saveMigrationOwners = new WeakMap<SaveGameService, Map<number, { owner: EngineObject; event: string }>>();
  /** Text components whose On Text Changed handlers are running now. */
  private readonly textChangeDispatches = new Set<ActorComponent>();
  private readonly byClassId = new Map<string, LoadedScript[]>();
  private sourceGeneration = 0;
  /**
   * `scriptLineage` per class id. `hooksFor` resolves it on every tick for
   * every component and actor, so it is cached; `load` clears it, and the
   * runtime only changes the ClassRegistry immediately before a `load`.
   */
  private readonly lineageByClassId = new Map<string, readonly LoadedScript[][]>();
  /** `hooksFor` results per class id; cleared with the lineage they derive from. */
  private readonly hooksByClassId = new Map<string, LifecycleHooks<EngineObject>>();
  /** `classTicks` results per class id; cleared with the lineage they derive from. */
  private readonly tickingByClassId = new Map<string, boolean>();
  /** `functionScriptsFor` results per class id and export name; cleared with the lineage they derive from. */
  private readonly functionScriptsByClassId = new Map<string, Map<string, LoadedScript[] | null>>();
  /**
   * `eventScriptsFor` results of the lifecycle events a hook dispatches each
   * tick, per class id and event. They depend only on the lineage, so they are
   * cleared with it. Held hooks look them up here, never in their closures, so
   * a reload reaches actors that captured their hooks at creation.
   */
  private readonly lifecycleScriptsByClassId = new Map<string, Map<string, LoadedScript[] | null>>();
  /** `inputScriptsFor` per class; cleared with the other lineage caches. */
  private readonly inputScriptsByClassId = new Map<string, readonly LoadedScript[][]>();
  private readonly interfaceTargetByClass = new Map<string, Map<string, LoadedScript | null>>();
  /**
   * Each loaded module's dispatchable entry points by event, in declaration
   * order, built on its first dispatch. A reload loads new `LoadedScript`s.
   */
  private readonly entryPointsByEvent = new WeakMap<LoadedScript, Map<string, readonly IndexedEntryPoint[]>>();
  private readonly flowStates = new WeakMap<
    EngineObject,
    Map<string, Record<string, unknown>>
  >();
  private readonly orphanFlowStates = new Map<
    string,
    Record<string, unknown>
  >();
  private readonly services: ScriptHostServices;
  /** The instance the editor's graph debugger follows, and where its scripts report. */
  private debugObject: EngineObject | null = null;
  private debugSink: ScriptDebugTrace | null = null;
  private frameTraces: ((store: unknown) => ScriptDebugTrace | null) | null = null;
  private breakpoints: ScriptBreakpoints | null = null;
  private costMeter: ScriptCostMeter | null = null;
  private invokingOwner: EngineObject | null = null;
  private finalizingOwner: EngineObject | null = null;
  /** The `ctx.callInterface` caller whose frame its interface handler runs in. */
  private interfaceCaller: CallerFrame | null = null;
  /**
   * The Delta Seconds of the Tick Interval Event Tick or the Event Physics Tick running now, or 0 in a Begin Play or
   * On Init that runs between frames, which Get Delta Seconds reads; null outside one, where it reads the frame's.
   */
  private eventDeltaSeconds: number | null = null;
  /** The global seed: Set Global Randomization Seed moves it; traces replay it from the session seed. */
  private readonly rng: RandomStream;
  /** Host-lifetime members every context inherits; built once in the constructor. */
  private readonly hostMembers: HostContextMembers;
  /** Material replacement versions and the preloads they hold, per owner and scope. */
  private readonly materials: ScriptMaterialOwnership;
  /** Script writes and spawns waiting for assets their owner did not load. */
  private readonly assetLoads: ScriptAssetLoads;
  /** Event Dispatcher bindings of this session. */
  private readonly dispatchers = new DispatcherBindings();
  /** Global Event receivers of this session, in the order their scripts became active. */
  private readonly globalEvents = new GlobalEventReceivers((receiver, event) => this.handlesGlobalEvent(receiver, event));
  /** What `createScriptContextClass` reads from this host; built once in the constructor. */
  private readonly contextHost: ScriptContextHost;
  /** The class of this host's contexts; built once in the constructor. */
  private readonly Context: ScriptContextConstructor;
  /** Reentrant stack of pooled synchronous contexts so hot event ticks allocate zero Contexts. */
  private readonly contextPool: PooledScriptContext[] = [];
  /** Locals of latent frames that are waiting: roots for object lifetime. */
  readonly latentFrames = new LatentFrameRoots();
  /** The loaded Code assets' classes and their instances. */
  readonly code: CodeClassTable;
  /** Created objects whose Class implements Event Physics Tick: the only ones a physics step visits. */
  private readonly physicsTickOwners = new PhysicsTickOwners();
  /** `dispatchPhysicsTicks`'s step and gate, read by its prebuilt visitor so a step allocates nothing. */
  private physicsTickStepSeconds = 0;
  private physicsTickIndex = 0;
  private physicsTickAdmit: ((owner: EngineObject) => boolean) | null = null;
  private readonly physicsTickVisitor = (owner: EngineObject): void => this.dispatchPhysicsTick(owner);
  /** What this host answers through the engine objects' Code member accessors (`code-object-members.ts`). */
  private readonly memberResolver: CodeMemberResolver = {
    activity: () => this.code.activity(),
    get: (target, name) => this.objectMemberValue(target, name),
    set: (target, name, value) => this.setObjectMember(target, name, value),
    lostWrite: (target, name) => this.reportLostWrite(target, name),
  };
  /** `objectMemberOf` results per class (and a Code Component's bound class) and name; cleared with the lineage. */
  private readonly objectMembers = new Map<string, Map<string, ObjectMember | null>>();
  /** What scripts reach by name on each Class's objects (`variableKeyNamed`), kept as they ask; cleared with the lineage. */
  private readonly keysByName = new Map<string, ReadonlyMap<string, string>>();
  private readonly propertiesByName = new Map<string, ReadonlyMap<string, string>>();
  /** Names scripts asked for that are no variable of the object's Class, each reported once for a Class. */
  private readonly unknownVariables = new Set<string>();
  /** Each object's callable members, so reading one twice gives the same function. */
  private objectCallables = new WeakMap<EngineObject, Map<string, (...args: unknown[]) => unknown>>();
  /** Each Function Library as a value in Code (`libraryValue`); cleared with the lineage. */
  private readonly libraries = new Map<string, Readonly<Record<string, (...args: unknown[]) => unknown>>>();

  constructor(services: ScriptHostServices) {
    this.services = services;
    this.rng = new RandomStream(String(services.seed ?? 1));
    const canInvokeOwner = (owner: EngineObject) => this.canInvokeOwner(owner);
    this.materials = new ScriptMaterialOwnership({ services, canInvokeOwner });
    this.assetLoads = new ScriptAssetLoads({ services, canInvokeOwner });
    // The context modules reach this host's private state only through these wrappers.
    const shared = {
      services,
      rng: this.rng,
      materials: this.materials,
      assetLoads: this.assetLoads,
      dispatchers: this.dispatchers,
      canInvokeOwner,
      classDisplayName: (classId: string) => this.classDisplayName(classId),
      applyComponentVariable: (component: ActorComponent, name: string, value: unknown) =>
        this.applyComponentVariable(component, name, value),
      writeComponentVariable: (component: ActorComponent, name: string, value: unknown) =>
        this.writeComponentVariable(component, name, value),
    };
    this.code = new CodeClassTable({
      ancestry: (classId) => this.services.classRegistry?.ancestry(classId) ?? [classId],
      bindGlobalEvent: (self, guid, run) => this.bindGlobalEvent(self, guid, run),
      bindInput: (self, run) => this.bindCodeInput(self, run),
      reportError: (error, owner) => this.reportLatentError(error, owner),
      library: (classId) => this.libraryValue(classId),
      graphOverrides: (classId, codeClassId) => this.graphOverridesOfCode(classId, codeClassId),
      componentMembers: (classId) => this.scriptLineage(classId).flat().find(({ script }) => script.componentMembers)?.script.componentMembers ?? [],
      loopCounter: services.loopGuard,
      checkInfiniteLoop: services.checkInfiniteLoop,
    });
    this.hostMembers = createHostMembers({
      ...shared, frames: this.latentFrames, breakpoints: () => this.breakpoints, code: this.code,
      eventDeltaSeconds: () => this.eventDeltaSeconds, variablesByKey: (classId, values) => this.variablesByKey(classId, values),
    });
    this.contextHost = {
      ...shared,
      hostMembers: this.hostMembers,
      debugTraceFor: (store) => this.debugTraceFor(store),
      flowStateFor: (owner, nodeId, namespace) => this.flowStateFor(owner, nodeId, namespace),
      withInterfaceCaller: <T>(frame: CallerFrame, run: () => T): T => this.withInterfaceCaller(frame, run),
      registerSaveMigration: (service, fromVersion, owner, event) => this.registerSaveMigration(service, fromVersion, owner, event),
      eventScriptsFor: (classId, event, self, componentId) => this.eventScriptsFor(classId, event, self, componentId),
      functionScriptsFor: (classId, exportName) => this.functionScriptsFor(classId, exportName),
      dispatchEvent: (loaded, event, self, deltaSeconds, tickIndex, commandArgs, extras, componentId) =>
        this.dispatchEvent(loaded, event, self, deltaSeconds, tickIndex, commandArgs, extras, componentId),
      invokeEntry: (owner, script, exportName, fn, ctx) => this.invokeEntry(owner, script, exportName, fn, ctx),
      reportLatentError: (error, owner) => this.reportLatentError(error, owner),
      acquireContext: (self, deltaSeconds, tickIndex, commandArgs, extras, flowNamespace, callerOwner) =>
        this.acquireContext(self, deltaSeconds, tickIndex, commandArgs, extras, flowNamespace, callerOwner),
      releaseContext: (ctx) => this.releaseContext(ctx),
      variableKeyNamed: (object, name) => this.variableKeyNamed(object, name),
      variablesByKey: (classId, values) => this.variablesByKey(classId, values),
      dispatchGlobalEvent: (guid, args, deltaSeconds, tickIndex) => this.dispatchGlobalEvent(guid, args, deltaSeconds, tickIndex),
      invokeCodeDelegate: (delegate, values, deltaSeconds, tickIndex) => this.invokeCodeDelegate(delegate, values, deltaSeconds, tickIndex),
    };
    this.Context = createScriptContextClass(this.contextHost);
  }

  /** Routes `ctx.debugTrace` to `sink` for scripts that run on `object` (both null stops). */
  setDebugTrace(object: EngineObject | null, sink: ScriptDebugTrace | null): void {
    this.debugObject = object;
    this.debugSink = sink;
  }

  /** The recorder of runs on objects the debugger does not follow, while breakpoints are set (`BreakpointFrameRecorder`). */
  setFrameTraces(frames: ((store: unknown) => ScriptDebugTrace | null) | null): void {
    this.frameTraces = frames;
  }

  /** The breakpoints every run checks; null, or an empty set, checks none. */
  setBreakpoints(breakpoints: ScriptBreakpoints | null): void {
    this.breakpoints = breakpoints;
  }

  /** Times every entry point call while a profile records; null times none. */
  setCostMeter(meter: ScriptCostMeter | null): void {
    this.costMeter = meter;
  }

  /** The driver installs persistence before authored Init/Begin Play hooks run. */
  setSaveGameService(service: SaveGameService | undefined): void {
    this.services.saveGame = service;
  }

  /**
   * Registers `owner`'s migration event for one schema step. The service holds one handler per
   * step for the session, so the handler looks its owner up here: an owner that registers again,
   * or a new one after the first was destroyed (a level actor respawned by a Scene change),
   * takes the step over. A second live owner is refused.
   */
  registerSaveMigration(service: SaveGameService, fromVersion: number, owner: EngineObject, event: string): void {
    let steps = this.saveMigrationOwners.get(service);
    if (!steps) this.saveMigrationOwners.set(service, steps = new Map());
    const current = steps.get(fromVersion);
    if (current && current.owner !== owner && !current.owner.destroyed) {
      throw new SaveGameError("invalid", `A migration from version ${fromVersion} is already registered.`);
    }
    if (!current) {
      service.registerMigration(fromVersion, (snapshot) => {
        const step = steps.get(fromVersion)!;
        return this.invokeSaveMigration(step.owner, step.event, snapshot);
      });
    }
    steps.set(fromVersion, { owner, event });
  }

  /** Migration exceptions must propagate to the transaction, unlike ordinary events. */
  private async invokeSaveMigration(self: EngineObject, event: string, snapshot: SaveGameMigrationData): Promise<void> {
    if (self.destroyed) throw new SaveGameError("incompatible", "The registered save migration owner no longer exists.");
    const loaded = this.eventScriptsFor(self.classId, event, self);
    if (!loaded) throw new SaveGameError("incompatible", `Save migration event “${event}” is missing.`);
    for (const entry of loaded) {
      for (const point of entry.script.entryPoints) {
        if (point.event !== event) continue;
        const handler = entry.exports[point.name];
        if (typeof handler !== "function") continue;
        // From Version is the step's own: a Code class's `saveMigration(fromVersion)` reads it from the arguments.
        const context = this.createContext(self, 0, 0, { saveMigrationData: snapshot, fromVersion: snapshot.schemaVersion }, { saveMigrationData: snapshot }, entry.script.assetGuid);
        await this.invokeOwned(self, () => (handler as (ctx: ScriptContext) => unknown)(context));
      }
    }
  }

  async load(script: CompiledScript): Promise<void> {
    const scripts = [...this.byClassId.values()].flatMap((entries) => entries.map((entry) => entry.script));
    await this.replaceScripts([...scripts.filter((entry) => compiledScriptKey(entry) !== compiledScriptKey(script)), script]);
  }

  /**
   * Gameplay Extension libraries, evaluated once, before the first module that
   * can call them; a library that fails is reported and left out.
   */
  private extensions: ExtensionLibraries | null = null;
  /** Ends the `ExtensionObjectRuntime` the loaded libraries hold, so their later `objects.fire` does nothing. */
  private endExtensionObjects: (() => void) | null = null;
  private extensionLibraries(): ExtensionLibraries {
    if (!this.extensions) {
      const objects = this.extensionObjectRuntime();
      this.endExtensionObjects = objects.end;
      this.extensions = loadExtensionGameLibraries(this.services.extensionLibraries ?? [], (error) => this.services.reportError(error), objects.runtime);
    }
    return this.extensions;
  }

  /**
   * What `haptic:extension` `objects` reaches: class checks through the class registry, variables as a graph's
   * Get and Set on another object read and write them, and dispatchers as Call does. Once `end` has run (the host
   * was disposed) firing does nothing, since a library's promise can settle after Play stopped.
   */
  private extensionObjectRuntime(): { runtime: ExtensionObjectRuntime; end: () => void } {
    let live = true;
    const withContext = <T>(run: (ctx: PooledScriptContext) => T): T => {
      const ctx = this.acquireContext(null, 0, 0);
      try {
        return run(ctx);
      } finally {
        this.releaseContext(ctx);
      }
    };
    const runtime: ExtensionObjectRuntime = {
      isA: (object, classId) => object instanceof EngineObject &&
        (this.services.classRegistry?.isA(object.classId, classId) ?? object.classId === classId),
      getVariable: (object, name) => (object instanceof EngineObject ? withContext((ctx) => ctx.$getVariableFrom(object, classVariableKey(name))) : undefined),
      setVariable: (object, name, value) => {
        if (object instanceof EngineObject) withContext((ctx) => ctx.$setVariableOn(object, classVariableKey(name), value));
      },
      fireDispatcher: (object, dispatcher, values) => {
        if (live && object instanceof EngineObject) this.fireDispatcher(object, dispatcher, values);
      },
    };
    return { runtime, end: () => { live = false; } };
  }

  /** Prepare a complete owned union, retaining the previous valid modules on failure. */
  async replaceScripts(scripts: readonly CompiledScript[]): Promise<void> {
    const generation = ++this.sourceGeneration;
    const extensions = this.extensionLibraries();
    const existing = new Map([...this.byClassId.values()].flat().map((entry) => [compiledScriptKey(entry.script), entry]));
    const prepared = new Map<string, LoadedScript[]>();
    for (const script of scripts) {
      const previous = existing.get(compiledScriptKey(script));
      const exports = previous && sameModule(previous.script, script)
        ? previous.exports
        : await loadCompiledModule(script, compiledScriptSourceLabel(script), extensions).catch((error: unknown) => { throw moduleLoadError(script, error); });
      if (generation !== this.sourceGeneration) throw new Error("Script preparation was superseded or disposed.");
      const entries = prepared.get(script.classId) ?? [];
      entries.push({ script, exports });
      prepared.set(script.classId, entries);
    }
    if (generation !== this.sourceGeneration) throw new Error("Script preparation was superseded or disposed.");
    this.byClassId.clear();
    for (const [classId, entries] of prepared) this.byClassId.set(classId, entries);
    const reloaded = this.code.replace([...prepared.values()].flat());
    setCodeMemberNames(this.memberResolver, this.objectMemberNames());
    // A reload drops Code bindings: their handlers belong to the classes it replaced. A union that only adds or
    // removes classes (a Class loaded on demand) leaves running Code as it is.
    if (reloaded) {
      for (const key of this.codeGlobalEventBindings) this.globalEvents.forget(key);
      this.codeGlobalEventBindings.clear();
      this.dropCodeInputBindings();
    }
    this.clearLineageCaches();
    const retained = new Set(scripts.map((script) => script.assetGuid));
    for (const key of this.orphanFlowStates.keys()) if (!retained.has(key.split("\0", 1)[0]!)) this.orphanFlowStates.delete(key);
  }

  dispose(): void {
    ++this.sourceGeneration;
    // Libraries load again, with a new objects runtime, if this host is used again.
    this.endExtensionObjects?.();
    this.endExtensionObjects = null;
    this.extensions = null;
    this.byClassId.clear();
    this.code.clear();
    this.dropCodeInputBindings();
    setCodeMemberNames(this.memberResolver, []);
    this.clearLineageCaches();
    this.orphanFlowStates.clear();
    this.textChangeDispatches.clear();
    this.materials.releaseAllPostProcessPreloads();
    this.debugObject = null;
    this.debugSink = null;
    this.frameTraces = null;
    this.invokingOwner = null;
    this.finalizingOwner = null;
    this.interfaceCaller = null;
    this.contextPool.length = 0;
    this.physicsTickOwners.clear();
  }

  /** Releases the preloads of post-process Material Objects whose pass is gone (`ScriptMaterialOwnership`). */
  releaseRetiredPostProcessPreloads(): void {
    this.materials.releaseRetiredPostProcessPreloads();
  }

  private clearLineageCaches(): void {
    this.lineageByClassId.clear();
    this.componentReceiverEventSet = null;
    this.hooksByClassId.clear();
    this.tickingByClassId.clear();
    this.functionScriptsByClassId.clear();
    this.lifecycleScriptsByClassId.clear();
    this.inputScriptsByClassId.clear();
    this.interfaceTargetByClass.clear();
    this.objectMembers.clear();
    this.keysByName.clear();
    this.propertiesByName.clear();
    this.objectCallables = new WeakMap();
    this.libraries.clear();
    // The loaded events changed: each Global Event's receivers are found again, in registration order.
    this.globalEvents.invalidate();
  }

  classIds(): string[] {
    return [...this.byClassId.keys()];
  }

  scriptsFor(classId: string): CompiledScript[] {
    return (this.byClassId.get(classId) ?? []).map((entry) => entry.script);
  }

  /**
   * Loaded scripts of `classId`, then of each user-class ancestor, nearest
   * first. Scripts keyed by a locked engine id answer only for that exact id
   * and are never inherited.
   */
  /** The name a loaded Class or Prefab script gives its class, as the editor shows it. */
  classDisplayName(classId: string): string | undefined {
    for (const loaded of this.byClassId.get(classId) ?? []) {
      const name = loaded.script.className?.trim();
      if (name) return name;
    }
    return undefined;
  }

  private scriptLineage(classId: string): readonly LoadedScript[][] {
    const cached = this.lineageByClassId.get(classId);
    if (cached) return cached;
    const lineage: LoadedScript[][] = [];
    const own = this.byClassId.get(classId);
    if (own && own.length > 0) lineage.push(own);
    const ancestry = this.services.classRegistry?.ancestry(classId) ?? [];
    for (const ancestorId of ancestry.slice(1)) {
      const loaded = this.byClassId.get(ancestorId);
      if (!loaded || loaded.length === 0) continue;
      // Engine bases only have engine ancestors.
      if (isLockedEngineClassId(ancestorId)) break;
      lineage.push(loaded);
    }
    this.lineageByClassId.set(classId, lineage);
    return lineage;
  }

  /**
   * The nearest class in `classId`'s lineage that implements `event`. A class
   * that implements an event replaces its ancestors' implementation; Call
   * Parent (`ctx.invokeEvent`) reaches an ancestor explicitly.
   */
  private eventScriptsFor(
    classId: string,
    event: string,
    self: EngineObject | null,
    componentId?: string,
  ): LoadedScript[] | undefined {
    // Called for every custom event and Call Parent, so it reads the entry point index and allocates nothing.
    const lineage = this.scriptLineage(classId);
    for (let depth = 0; depth < lineage.length; depth++) {
      const loaded = lineage[depth]!;
      for (let index = 0; index < loaded.length; index++) {
        const points = this.entryPointsFor(loaded[index]!, event);
        for (let p = 0; p < points.length; p++) {
          if (entryMatchesComponentInvoke(points[p]!.point, componentId, self)) return loaded;
        }
      }
    }
    return undefined;
  }

  /** The nearest class in `classId`'s lineage that exports function `exportName`. */
  private functionScriptsFor(
    classId: string,
    exportName: string,
  ): LoadedScript[] | undefined {
    let byName = this.functionScriptsByClassId.get(classId);
    if (!byName) this.functionScriptsByClassId.set(classId, byName = new Map());
    const cached = byName.get(exportName);
    if (cached !== undefined) return cached ?? undefined;
    const loaded = this.scriptLineage(classId).find((scripts) => scripts.some((entry) => exportsFunction(entry, exportName)));
    byName.set(exportName, loaded ?? null);
    return loaded;
  }

  /**
   * `eventScriptsFor` for a lifecycle event the host invokes without a
   * component id. That result ignores `self`, so it is cached per class.
   */
  private lifecycleScriptsFor(classId: string, event: string): LoadedScript[] | undefined {
    let byEvent = this.lifecycleScriptsByClassId.get(classId);
    if (!byEvent) this.lifecycleScriptsByClassId.set(classId, byEvent = new Map());
    const cached = byEvent.get(event);
    if (cached !== undefined) return cached ?? undefined;
    const loaded = this.eventScriptsFor(classId, event, null);
    byEvent.set(event, loaded ?? null);
    return loaded;
  }

  /**
   * The classes in `classId`'s lineage that have input events, farthest ancestor first. Every one
   * of them runs: an input event has no Call Parent, so a child's must not silence its parent's,
   * nor the parent's Event Tick, which a shared event would do.
   */
  private inputScriptsFor(classId: string): readonly LoadedScript[][] {
    let scripts = this.inputScriptsByClassId.get(classId);
    if (!scripts) {
      scripts = this.scriptLineage(classId)
        .filter((loaded) => loaded.some((entry) => this.entryPointsFor(entry, INPUT_EVENT).length > 0))
        .reverse();
      this.inputScriptsByClassId.set(classId, scripts);
    }
    return scripts;
  }

  /**
   * Whether `self`'s tick has anything to run: its class ticks (`classTicks`), or its Code bound input
   * (`Engine.Input`), which runs in the tick's input phase.
   */
  objectTicks(self: EngineObject, classId: string): boolean {
    return this.classTicks(classId) || this.codeInputBindings.has(self);
  }

  /**
   * Whether a tick has anything to run for `classId`: an Event Tick or an input event somewhere in
   * its lineage. Objects of a Class without either skip tick admission (`LifecycleHooks.ticks`).
   */
  classTicks(classId: string): boolean {
    let ticks = this.tickingByClassId.get(classId);
    if (ticks === undefined) {
      ticks = this.lifecycleScriptsFor(classId, "onTick") !== undefined || this.inputScriptsFor(classId).length > 0;
      this.tickingByClassId.set(classId, ticks);
    }
    return ticks;
  }

  /**
   * Lifecycle hooks for `classId`. Each event runs the nearest implementation
   * in the class lineage, so a child inherits its parent's events. Creation is
   * On Init for the Game Instance, subsystems and Create Object classes, Begin
   * Play for the rest. The hooks carry no per-object state, so one object
   * serves every instance.
   */
  hooksFor(classId: string): LifecycleHooks<EngineObject> | undefined {
    const cached = this.hooksByClassId.get(classId);
    if (cached) return cached;
    if (this.scriptLineage(classId).length === 0) return undefined;
    const ancestry = this.services.classRegistry?.ancestry(classId) ?? [classId];
    const creationEvent =
      ancestry.includes("GameInstance") || ancestry.includes(SUBSYSTEM_CLASS_ID) || isCreatableObjectChain(ancestry)
        ? "onInit"
        : "onBeginPlay";
    const hooks: LifecycleHooks<EngineObject> = {
      onCreation: (self) => {
        const loaded = this.lifecycleScriptsFor(classId, creationEvent);
        if (!loaded) return;
        // Between frames, as when a Scene starts, no frame has a length to read: the last one's depends on the load.
        const previous = this.eventDeltaSeconds;
        if (this.services.frameRunning?.() === false) this.eventDeltaSeconds = 0;
        try {
          this.dispatchEvent(loaded, creationEvent, self, 0, 0);
        } finally {
          this.eventDeltaSeconds = previous;
        }
      },
      onTick: (self, ctx: TickContext) => {
        // Input first, as the frame's Event Tick may act on it. Input runs every frame, whatever the Tick Interval.
        for (const loaded of this.inputScriptsFor(classId)) {
          // No arguments: the context reads the shared frozen empty record.
          this.dispatchEvent(loaded, INPUT_EVENT, self, ctx.dt, ctx.tickIndex);
          if (self.destroyed) return;
        }
        // Then the input Code bound on this object, in the order it bound it.
        if (this.codeInputBindings.has(self)) {
          this.dispatchCodeInput(self, ctx);
          if (self.destroyed) return;
        }
        if (ctx.inputOnly) return;
        const loaded = this.lifecycleScriptsFor(classId, "onTick");
        if (!loaded) return;
        if (self instanceof Actor) {
          if (self.tickInterval > 0) {
            this.dispatchIntervalTick(loaded, self, ctx);
            return;
          }
          // Back to every frame: a later interval starts afresh from the actor's phase.
          if (self.tickIntervalScheduled !== 0) clearTickInterval(self);
        }
        this.dispatchEvent(loaded, "onTick", self, ctx.dt, ctx.tickIndex);
      },
      onDestroyed: (self) => {
        const loaded = this.lifecycleScriptsFor(classId, "onDestroyed");
        if (loaded) this.dispatchFinalEvent(loaded, "onDestroyed", self);
        // After its last event, which still reads its Gates, Do Once and Flip Flop as Play left them.
        this.clearFlowState(self);
        // After its last event, which may still Call its dispatchers and Global Events.
        this.dispatchers.forget(self);
        this.forgetGlobalEvents(self);
        this.codeInputBindings.delete(self);
      },
    };
    this.hooksByClassId.set(classId, hooks);
    return hooks;
  }

  /**
   * Event Tick for an actor with a Tick Interval (seconds of game time). Every frame the hook runs adds that
   * frame's delta to the actor's schedule; Event Tick runs on the first frame at or past each due time, whose
   * phase comes from `spawnOrder` (`tickIntervalPhase`), so actors of one Class spread over the interval and keep
   * their phase when others are destroyed, and it receives the game time since the actor's last Event Tick. Get
   * Delta Seconds reads the same delta while the event runs.
   */
  private dispatchIntervalTick(loaded: LoadedScript[], self: Actor, ctx: TickContext): void {
    const deltaSeconds = advanceTickInterval(self, self.tickInterval, tickIntervalPhase(self.spawnOrder), ctx.dt);
    if (deltaSeconds < 0) return;
    const previous = this.eventDeltaSeconds;
    this.eventDeltaSeconds = deltaSeconds;
    try {
      this.dispatchEvent(loaded, "onTick", self, deltaSeconds, ctx.tickIndex);
    } finally {
      this.eventDeltaSeconds = previous;
    }
  }

  /**
   * Runs the listeners bound to an engine-declared dispatcher (`name` is its
   * runtime identifier), as Call does: a Timeline Clip's event keys, On
   * Looped and On Finished. Nothing runs for a destroyed owner.
   */
  fireDispatcher(owner: EngineObject, name: string, values: readonly unknown[]): void {
    if (owner.destroyed) return;
    const ctx = this.acquireContext(null, 0, 0);
    try {
      ctx.callDispatcher(owner, name, values as unknown[]);
    } finally {
      this.releaseContext(ctx);
    }
  }

  /**
   * A collected object: its latent work ends and its dispatcher bindings go,
   * and no script event runs, so nothing can reach it again.
   */
  releaseObject(self: EngineObject): void {
    this.clearFlowState(self);
    this.dispatchers.forget(self);
    this.forgetGlobalEvents(self);
    this.codeInputBindings.delete(self);
    this.physicsTickOwners.remove(self);
  }

  /**
   * Whether `classId`'s lineage implements Event Physics Tick (the nearest implementation runs, as for Event Tick).
   * Cached with the lineage.
   */
  handlesPhysicsTick(classId: string): boolean {
    return this.lifecycleScriptsFor(classId, PHYSICS_TICK_EVENT) !== undefined;
  }

  /**
   * An owner whose creation event (Begin Play, or a checkpoint restore) has run: registered for Event Physics Tick
   * when it is an Actor, an Actor Component or a Scene or Scene Layer script whose Class implements the event.
   */
  notePhysicsTickOwner(owner: EngineObject): void {
    if (!owner.destroyed && canOwnPhysicsTick(owner) && this.handlesPhysicsTick(physicsTickClassId(owner))) this.physicsTickOwners.add(owner);
  }

  /** After a script load or replacement: registers again, from the created live owners, those whose Class now implements the event. */
  refreshPhysicsTickOwners(owners: readonly EngineObject[]): void {
    this.physicsTickOwners.clear();
    for (const owner of owners) this.notePhysicsTickOwner(owner);
  }

  /** Objects registered for Event Physics Tick. */
  get physicsTickOwnerCount(): number {
    return this.physicsTickOwners.size;
  }

  /**
   * Event Physics Tick, once per fixed physics step, before the step: every registered owner that `admit` lets run,
   * in `PhysicsTickOwners` order, with Delta Seconds (and Get Delta Seconds) equal to `stepSeconds`, the step length
   * the step simulates. An error is reported and the other owners still run; an infinite loop ends the frame's
   * physics phase as it ends Event Tick's.
   */
  dispatchPhysicsTicks(stepSeconds: number, tickIndex: number, admit: (owner: EngineObject) => boolean): void {
    if (this.physicsTickOwners.size === 0) return;
    this.physicsTickStepSeconds = stepSeconds;
    this.physicsTickIndex = tickIndex;
    this.physicsTickAdmit = admit;
    try {
      this.physicsTickOwners.forEach(this.physicsTickVisitor);
    } finally {
      this.physicsTickAdmit = null;
    }
  }

  private dispatchPhysicsTick(owner: EngineObject): void {
    if (this.physicsTickAdmit?.(owner) !== true) return;
    const loaded = this.lifecycleScriptsFor(physicsTickClassId(owner), PHYSICS_TICK_EVENT);
    if (!loaded) return;
    const previous = this.eventDeltaSeconds;
    this.eventDeltaSeconds = this.physicsTickStepSeconds;
    try {
      this.dispatchEvent(loaded, PHYSICS_TICK_EVENT, owner, this.physicsTickStepSeconds, this.physicsTickIndex);
    } finally {
      this.eventDeltaSeconds = previous;
    }
  }

  /** Runs the constructor of `object`'s Code class now, if it has one that did not run yet. Its first call reports an error in it. */
  construct(object: EngineObject): void {
    try { this.code.ensureInstance(object); } catch { /* Begin Play makes it again and reports why it cannot. */ }
  }

  /**
   * `object`'s script became active (its Begin Play or On Init is about to run, or a checkpoint restored it): from
   * now until it is released it receives every Global Event its class lineage has an event node for, in the order
   * objects became active. Registering twice keeps the first registration.
   */
  activateGlobalEvents(object: EngineObject): void {
    this.globalEvents.register({ key: object, classId: object.classId, self: object });
  }

  /**
   * A receiver whose class runs as another object (an Animation Graph's Animation Object with its actor, a Behaviour
   * Tree Task with its AI actor), keyed by the object that holds its state; it ends with `forgetGlobalEventReceiver`,
   * `releaseObject(key)` or when `alive` turns false.
   */
  registerGlobalEventReceiver(spec: GlobalEventReceiverSpec): void {
    this.globalEvents.register(spec);
  }

  forgetGlobalEventReceiver(key: object): void {
    this.globalEvents.forget(key);
  }

  /** The live Global Event registrations, in delivery order. */
  globalEventReceivers(): readonly GlobalEventReceiverSpec[] {
    return this.globalEvents.registered();
  }

  /**
   * A function Code passed for an Event (`EventDelegate` of kind `code`), fired by a timer: it runs with `values` as a
   * call on its object, in the caller's frame, as a custom event's delegate would. Nothing runs once the object is gone
   * or may not run now, or the scripts that passed it were replaced; an error is reported as the Code's.
   */
  invokeCodeDelegate(delegate: EventDelegate, values: readonly unknown[], deltaSeconds: number, tickIndex: number): void {
    const self = delegate.object;
    if (!delegate.code || !delegate.live || self.stateReleased || !this.canInvokeOwner(self)) return;
    const ctx = this.acquireContext(self, deltaSeconds, tickIndex);
    let keepContext = false;
    try {
      const result = delegate.code.run(values, ctx);
      if (isThenable(result)) {
        // An `async` function keeps its context until it settles, as an `async` method does.
        keepContext = true;
        result.then(undefined, (error) => this.reportLatentError(error, self));
      }
    } catch (error) {
      this.services.reportError(error);
      if (isInfiniteLoopError(error)) throw error;
    } finally {
      if (!keepContext) this.releaseContext(ctx);
    }
  }

  /**
   * Code input bindings (`Engine.Input.bind…`) by object, in the order they bound: each runs every tick in its object's
   * input phase. A reload replaces the map, which drops them all, and a binding whose object ends goes with it.
   */
  private codeInputBindings = new Map<EngineObject, Array<{ run: (ctx: ScriptContext) => unknown; live: boolean }>>();

  private dropCodeInputBindings(): void {
    for (const bindings of this.codeInputBindings.values()) for (const binding of bindings) binding.live = false;
    this.codeInputBindings = new Map();
  }

  /** `Engine.Input.bind…`: `run` runs every tick in `self`'s input phase until the returned function unbinds it. */
  private bindCodeInput(self: EngineObject, run: (ctx: ScriptContext) => unknown): () => void {
    const bindings = this.codeInputBindings;
    let list = bindings.get(self);
    if (!list) bindings.set(self, list = []);
    const binding = { run, live: true };
    list.push(binding);
    return () => {
      if (!binding.live) return;
      binding.live = false;
      const current = bindings.get(self);
      const index = current?.indexOf(binding) ?? -1;
      if (index >= 0) current!.splice(index, 1);
      if (current && current.length === 0) bindings.delete(self);
    };
  }

  /**
   * Runs `self`'s Code input bindings for this tick, after its Class's input events: each as a call on its object, with
   * the tick's delta and index, as those events run. One bound or unbound by a handler counts from the next tick; an
   * `async` handler keeps its context until it settles.
   */
  private dispatchCodeInput(self: EngineObject, tick: TickContext): void {
    const bindings = this.codeInputBindings.get(self);
    if (!bindings) return;
    for (const binding of bindings.slice()) {
      if (!binding.live) continue;
      if (self.destroyed) return;
      const ctx = this.acquireContext(self, tick.dt, tick.tickIndex);
      let keepContext = false;
      try {
        const result = binding.run(ctx);
        if (isThenable(result)) {
          keepContext = true;
          result.then(undefined, (error) => this.reportLatentError(error, self));
        }
      } catch (error) {
        this.services.reportError(error);
        if (isInfiniteLoopError(error)) throw error;
      } finally {
        if (!keepContext) this.releaseContext(ctx);
      }
    }
  }

  /** The receiver keys of this session's Code bindings (`Engine.GlobalEvents.bind`), dropped by a script reload. */
  private readonly codeGlobalEventBindings = new Set<object>();
  /** The same keys by the object that bound them, which they go with. */
  private readonly codeGlobalEventKeys = new WeakMap<EngineObject, Set<object>>();

  /**
   * `Engine.GlobalEvents.bind`: `run` receives Global Event `guid` for `self`, after the receivers registered before
   * it, until the returned function unbinds it, `self` is destroyed or released, or scripts reload.
   */
  private bindGlobalEvent(self: EngineObject, guid: string, run: (args: Record<string, unknown>, ctx: ScriptContext) => unknown): () => void {
    const key = {};
    this.codeGlobalEventBindings.add(key);
    let keys = this.codeGlobalEventKeys.get(self);
    if (!keys) this.codeGlobalEventKeys.set(self, keys = new Set());
    keys.add(key);
    this.globalEvents.register({
      key, classId: self.classId, self, exact: true,
      handler: { event: globalEventEntryName(guid), run: run as (args: Record<string, unknown>, ctx: unknown) => unknown },
    });
    return () => this.forgetCodeGlobalEvent(self, key);
  }

  private forgetCodeGlobalEvent(self: EngineObject, key: object): void {
    this.codeGlobalEventBindings.delete(key);
    this.codeGlobalEventKeys.get(self)?.delete(key);
    this.globalEvents.forget(key);
  }

  /** `self` was destroyed or released: its own receiver and every one its Code bound go with it. */
  private forgetGlobalEvents(self: EngineObject): void {
    this.globalEvents.forget(self);
    for (const key of this.codeGlobalEventKeys.get(self) ?? []) this.forgetCodeGlobalEvent(self, key);
  }

  private handlesGlobalEvent(receiver: GlobalEventReceiverSpec, event: string): boolean {
    if (receiver.handler) return receiver.handler.event === event;
    if (!receiver.exact) return this.lifecycleScriptsFor(receiver.classId, event) !== undefined;
    const loaded = this.byClassId.get(receiver.classId);
    return !!loaded && loaded.some((entry) => this.entryPointsFor(entry, event).length > 0);
  }

  /**
   * Call Global <Name>: runs the Global Event `guid` on every receiver, in registration order, inside the caller's
   * frame (delta and tick index follow it), each with the same `args`. A receiver that may not run now (a paused
   * Scene Layer, an owner still loading) is skipped for this Call; a destroyed one is dropped. Latent work in a
   * receiver continues on its own and does not hold the caller.
   */
  private dispatchGlobalEvent(guid: unknown, args: Record<string, unknown>, deltaSeconds: number, tickIndex: number): void {
    if (typeof guid !== "string" || !guid.trim()) return;
    const event = globalEventEntryName(guid);
    this.globalEvents.dispatch(
      event,
      (receiver) => {
        const self = receiver.self;
        if (self && (self.destroyed || self.stateReleased || (self instanceof SceneSubsystem && self.ended))) return false;
        return receiver.alive?.() !== false;
      },
      (receiver) => {
        const self = receiver.self;
        if (self && !this.canInvokeOwner(self)) return;
        if (receiver.handler) {
          // A Code binding runs its handler as a call on its object: the class table makes it the call in progress.
          const ctx = this.acquireContext(self, deltaSeconds, tickIndex, args);
          let keepContext = false;
          try {
            const result = receiver.handler.run(args, ctx);
            if (isThenable(result)) {
              keepContext = true;
              result.then(undefined, (error) => this.reportLatentError(error, self));
            }
          } catch (error) {
            this.services.reportError(error);
            if (isInfiniteLoopError(error)) throw error;
          } finally {
            if (!keepContext) this.releaseContext(ctx);
          }
          return;
        }
        const loaded = receiver.exact ? this.byClassId.get(receiver.classId) : this.eventScriptsFor(receiver.classId, event, self);
        if (!loaded || loaded.length === 0) return;
        this.dispatchEvent(loaded, event, self, deltaSeconds, tickIndex, args, receiver.extras?.());
      },
      () => this.services.log(
        "error",
        "Script",
        `A Global Event was called inside its own receivers more than ${GLOBAL_EVENT_MAX_DEPTH} times; the deeper Calls were skipped.`,
      ),
    );
  }

  invokeCommand(
    classId: string,
    args: Record<string, unknown>,
  ): { success: boolean; output: string } {
    const loaded = this.byClassId.get(classId);
    if (!loaded || loaded.length === 0) {
      return { success: false, output: `unknown command class ${classId}` };
    }
    // Each run owns its result, so a nested command cannot replace it.
    const result = { success: true, output: "" };
    const failure = this.dispatchEvent(loaded, "onCommandRun", null, 0, 0, args, { commandResult: result });
    if (failure) return { success: false, output: failure.error instanceof Error ? failure.error.message : String(failure.error) };
    return result;
  }

  async invokeCommandAsync(classId: string, args: Record<string, unknown>, signal: AbortSignal): Promise<{ success: boolean; output: string }> {
    const loaded = this.byClassId.get(classId);
    if (!loaded?.length) return { success: false, output: `Unknown command class ${classId}` };
    const result = { success: true, output: "" };
    for (const entry of loaded) for (const point of entry.script.entryPoints) {
      if (point.event !== "onCommandRun") continue;
      const fn = entry.exports[point.name];
      if (typeof fn !== "function") continue;
      signal.throwIfAborted();
      const ctx = this.createContext(null, 0, 0, args, { commandResult: result }, entry.script.assetGuid);
      await new Promise<void>((resolve, reject) => {
        const abort = () => reject(signal.reason ?? new Error("Console command cancelled"));
        signal.addEventListener("abort", abort, { once: true });
        Promise.resolve().then(() => {
          signal.throwIfAborted();
          return this.invokeOwned(null, () => (fn as (ctx: ScriptContext) => unknown)(ctx));
        }).then(() => resolve(), reject).finally(() => signal.removeEventListener("abort", abort));
      });
    }
    return result;
  }

  /**
   * Final-lifecycle dispatch: the driver calls this only for the Game
   * Instance's shutdown events and a subsystem's On End. Only the dying
   * object's synchronous calls into itself bypass owner admission.
   */
  invokeGameShutdownEvent(classId: string, event: "onEnd" | "onSceneExit", self: EngineObject, args: Record<string, unknown> = {}): void {
    const loaded = this.eventScriptsFor(classId, event, self);
    if (loaded) this.dispatchFinalEvent(loaded, event, self, args);
  }

  private dispatchFinalEvent(loaded: readonly LoadedScript[], event: string, self: EngineObject, args: Record<string, unknown> = {}): void {
    const previous = this.finalizingOwner;
    this.finalizingOwner = self;
    try {
      this.dispatchEvent(loaded, event, self, 0, 0, args);
    } finally {
      this.finalizingOwner = previous;
    }
  }

  private canInvokeOwner(owner: EngineObject): boolean {
    // Only synchronous calls from the finalizing object itself inherit its final
    // lifecycle. Calling through another object must reapply normal admission.
    if (owner === this.finalizingOwner && owner === this.invokingOwner) return true;
    return !owner.destroyed && this.services.canRunOwner?.(owner) !== false;
  }

  /**
   * Report a latent script failure. A continuation cancelled because `owner`
   * was destroyed (a counting Delay, or one Pause or a blocking load held)
   * ends that owner's graph quietly, like a cancelled tween, and so does one
   * a later call of its Retriggerable Delay replaced.
   */
  private reportLatentError(error: unknown, owner: EngineObject | null): void {
    if (error instanceof RuntimeContinuationCancelled) {
      // The Code method's own error was reported when it failed (`CodeClassTable.invoke`), a chain's too (`$chainFailed`).
      if (error.reason === "retriggered" || error.reason === "callFailed" || error.reason === "chainFailed") return;
      if (owner?.destroyed && error.reason === "ownerDestroyed") return;
    } else if (error instanceof Error && error.name === "AbortError") {
      // A latent call that a later one replaced, that was cancelled (an unloaded Scene, a removed
      // Scene Layer), or whose caller went away, ends its graph quietly: nothing went wrong.
      return;
    }
    this.services.reportError(error);
  }

  private invokeOwned<T>(owner: EngineObject | null, invoke: () => T): T {
    const previous = this.invokingOwner;
    this.invokingOwner = owner;
    try {
      return invoke();
    } finally {
      this.invokingOwner = previous;
    }
  }

  /**
   * Runs a compiled entry point as `owner`, which the cost meter times while a profile records. It
   * takes the function and its context, not a closure over them: it runs for every script call.
   */
  private invokeEntry(owner: EngineObject | null, script: CompiledScript, exportName: string, fn: (ctx: ScriptContext) => unknown, ctx: ScriptContext): unknown {
    const meter = this.costMeter;
    const previous = this.invokingOwner;
    this.invokingOwner = owner;
    if (meter === null) {
      try {
        return fn(ctx);
      } finally {
        this.invokingOwner = previous;
      }
    }
    meter.enter(script, exportName);
    try {
      return fn(ctx);
    } finally {
      this.invokingOwner = previous;
      meter.exit();
    }
  }

  /** Fire a compiled entry point (Begin Play, Tick, or a custom event name). */
  invokeEvent(
    classId: string,
    event: string,
    self: EngineObject | null = null,
    args: Record<string, unknown> = {},
    componentId?: string,
  ): void {
    if (self && !this.canInvokeOwner(self)) return;
    const loaded = this.eventScriptsFor(classId, event, self, componentId);
    if (loaded) this.dispatchEvent(loaded, event, self, 0, 0, args, undefined, componentId);
    // Then the actor's Code Components (and other components of a Code class) that handle it, in component order.
    if (componentId !== undefined && self instanceof Actor && !self.destroyed && this.componentReceiverEvents().has(event)) {
      this.dispatchComponentReceivers(self, event, args, componentId);
    }
    // A default actor's component event also fires its generated dispatcher, which scripts Bind on the actor.
    if (componentId !== undefined && self instanceof Actor && !self.destroyed && this.dispatchers.hasBindings(self)) {
      const forwarded = forwardedComponentEvent(this.services.classRegistry, self, componentId, event, args);
      if (forwarded) this.fireDispatcher(self, forwarded.name, forwarded.values);
    }
  }

  /**
   * Whether `component`'s owner has a handler for component event `event` bound to that component (the lookup
   * `fireComponentEvent` dispatches through), so an engine system can skip work nothing would hear.
   */
  handlesComponentEvent(component: ActorComponent, event: string): boolean {
    const owner = component.owner;
    if (!owner) return false;
    if (this.eventScriptsFor(owner.classId, event, owner, component.guid) !== undefined) return true;
    if (this.componentsReceive(owner, event, component.guid)) return true;
    const forwarded = owner instanceof Actor && this.dispatchers.hasBindings(owner)
      ? forwardedComponentEvent(this.services.classRegistry, owner, component.guid, event, {}) : null;
    return forwarded !== null && this.dispatchers.bound(owner, forwarded.name).length > 0;
  }

  /**
   * Whether a component of `actor` handles component event `event` of its actor's components: a Code Component, or a
   * component of a Code class (`anyComponent` entries), so a sender's event reaches it (`invokeEvent`). Near free
   * while no loaded component class handles `event`.
   */
  componentsReceive(actor: Actor, event: string, componentId?: string): boolean {
    if (!this.componentReceiverEvents().has(event)) return false;
    for (const component of actor.components) {
      // With no sender named, any of the actor's components stands for it: these entries run for every one.
      if (!component.destroyed && this.componentReceiverScripts(component, event, componentId ?? component.guid) !== undefined) return true;
    }
    return false;
  }

  /**
   * Events that a loaded component class's `anyComponent` entry handles (a Code Component's or an Actor Component
   * Code class's component event methods), found once per load: only they make `invokeEvent` visit an actor's
   * components.
   */
  private componentReceiverEventSet: ReadonlySet<string> | null = null;

  private componentReceiverEvents(): ReadonlySet<string> {
    if (this.componentReceiverEventSet) return this.componentReceiverEventSet;
    const events = new Set<string>();
    for (const [classId, loaded] of this.byClassId) {
      if (!(this.services.classRegistry?.isA(classId, "ActorComponent") ?? false)) continue;
      for (const entry of loaded) {
        for (const point of entry.script.entryPoints) if (point.anyComponent === true && point.event) events.add(point.event);
      }
    }
    this.componentReceiverEventSet = events;
    return events;
  }

  /** The scripts of `component`'s class (a Code Component's bound Code class) that run component event `event`. */
  private componentReceiverScripts(component: ActorComponent, event: string, componentId: string): LoadedScript[] | undefined {
    const classId = componentScriptClassId(component, (assetGuid) => this.codeClassIdForAsset(assetGuid));
    if (isLockedEngineClassId(classId)) return undefined;
    return this.eventScriptsFor(classId, event, component, componentId);
  }

  /** `event` of `actor`'s component `componentId` on each component of `actor` whose class handles it, as a call on that component. */
  private dispatchComponentReceivers(actor: Actor, event: string, args: Record<string, unknown>, componentId: string): void {
    const components = actor.components;
    for (let index = 0; index < components.length; index++) {
      const component = components[index]!;
      if (component.destroyed || !this.canInvokeOwner(component)) continue;
      const loaded = this.componentReceiverScripts(component, event, componentId);
      if (loaded) this.dispatchEvent(loaded, event, component, 0, 0, args, undefined, componentId);
      if (actor.destroyed) return;
    }
  }

  /** Runs component event `event` on `component`'s owner, as that component's event. */
  fireComponentEvent(component: ActorComponent, event: string, args: Record<string, unknown>): void {
    this.fireComponentOwnerEvent(component, event, args);
  }

  /**
   * The member names Code reaches on this host's objects: each Code class's public methods and fields, each graph
   * Class's functions, custom events and variables by the camelCase of their names, and the engine members the Code modules install.
   */
  private objectMemberNames(): Set<string> {
    const names = new Set<string>();
    let hasCode = false;
    for (const entries of this.byClassId.values()) {
      for (const { script } of entries) {
        if (script.code) {
          hasCode = true;
          for (const { field } of script.code.fields) names.add(field);
          for (const method of script.code.methods ?? []) names.add(method);
          for (const member of script.code.engineMembers ?? []) names.add(member);
          for (const { field } of script.code.dispatchers ?? []) names.add(field);
          // What it assigns on other objects: one without the property reports the write (`lostWrite`).
          for (const name of script.code.assigned ?? []) names.add(name);
          continue;
        }
        for (const point of script.entryPoints) {
          if (point.event === undefined && point.title) names.add(camelCaseName(point.title));
          else if (point.customEvent) names.add(camelCaseName(point.customEvent));
        }
        for (const variable of script.variables ?? []) names.add(camelCaseName(variable.name));
        for (const dispatcher of script.dispatchers ?? []) names.add(camelCaseName(dispatcher.name));
        for (const component of script.componentMembers ?? []) names.add(component.name);
      }
    }
    // The dispatchers the engine declares (a default actor's forwarded component events), which Code binds on any actor.
    if (hasCode) for (const api of ENGINE_CLASS_SCRIPT_APIS) for (const dispatcher of api.dispatchers ?? []) names.add(camelCaseName(dispatcher.name));
    return names;
  }

  /**
   * `target`'s member `name` as other Code reaches it: its Code class's (the nearest first), else its graph Class
   * lineage's function, variable, dispatcher, custom event or component (in that order within a Class), else an engine
   * member; null for none.
   */
  private objectMemberOf(target: EngineObject, name: string): ObjectMember | null {
    const codeClassId = this.code.codeClassIdOf(target);
    const key = codeClassId === null || codeClassId === target.classId ? target.classId : `${target.classId}\0${codeClassId}`;
    let byName = this.objectMembers.get(key);
    if (!byName) this.objectMembers.set(key, byName = new Map());
    if (byName.has(name)) return byName.get(name)!;
    let member: ObjectMember | null = null;
    const code = codeClassId === null ? null : this.code.codeMember(codeClassId, name);
    if (code?.kind === "field") member = { kind: "codeField", key: classVariableKey(code.variable) };
    else if (code?.kind === "dispatcher") member = { kind: "dispatcher", spec: code.spec };
    else if (code?.kind === "method") {
      const title = formatMemberName(name);
      member = { kind: "codeMethod", codeClassId: codeClassId!, method: name, exportName: jsIdent(title), title };
    }
    for (const loaded of member ? [] : this.scriptLineage(target.classId)) {
      for (const { script } of loaded) {
        if (script.code) continue;
        const point = script.entryPoints.find((entry) => entry.event === undefined && entry.title && camelCaseName(entry.title) === name);
        if (point) {
          member = { kind: "graphFunction", exportName: point.name, title: point.title!, inputs: point.inputs ?? [], outputs: point.outputs ?? [] };
          break;
        }
        const variable = script.variables?.find((entry) => camelCaseName(entry.name) === name);
        if (variable) {
          member = { kind: "graphVariable", key: classVariableKey(variable.name) };
          break;
        }
        const dispatcher = script.dispatchers?.find((entry) => camelCaseName(entry.name) === name);
        if (dispatcher) {
          member = { kind: "dispatcher", spec: dispatcher };
          break;
        }
        const event = script.entryPoints.find((entry) => entry.event !== undefined && entry.customEvent && camelCaseName(entry.customEvent) === name);
        if (event) {
          member = { kind: "graphEvent", event: event.event!, inputs: event.inputs ?? [] };
          break;
        }
        const component = script.componentMembers?.find((entry) => entry.name === name);
        if (component) {
          member = { kind: "component", componentId: component.componentId };
          break;
        }
      }
      if (member) break;
    }
    // A dispatcher the engine declares on the object's class (a default actor's forwarded component event).
    for (const classId of member ? [] : this.services.classRegistry?.ancestry(target.classId) ?? [target.classId]) {
      const declared = engineScriptApiFor(classId)?.dispatchers?.find((entry) => camelCaseName(entry.name) === name);
      if (declared) {
        member = { kind: "dispatcher", spec: engineDispatcherSpec(declared) };
        break;
      }
    }
    // `engine` says where to look: the members are installed as Code classes are first built, and looked up on each read.
    member ??= { kind: "engine" };
    byName.set(name, member);
    return member;
  }

  /** `CodeMemberResolver.get`: the value, or `NOT_A_MEMBER` when no Code runs here or `target` has no such member. */
  private objectMemberValue(target: EngineObject, name: string): unknown {
    // The accessor asks only while Code runs, so an engine member found before needs nothing more.
    const known = this.code.knownEngineMember(target, name);
    if (known) return known.get ? known.get.call(known.receiver) : known.method;
    const call = this.code.currentCall();
    if (!call) return NOT_A_MEMBER;
    const member = this.objectMemberOf(target, name);
    switch (member?.kind) {
      case "codeField":
        // A Code object's first access makes its instance, so its computed initialisers have run, as a call would.
        if (!target.destroyed) this.code.ensureInstance(target);
        return this.variableForCode(call.ctx, target, member.key);
      case "graphVariable":
        return this.variableForCode(call.ctx, target, member.key);
      case "codeMethod":
      case "graphFunction":
      case "graphEvent":
        return this.objectCallable(target, name, member);
      case "dispatcher":
        return this.code.dispatcherHandle(target, member.spec);
      case "component":
        return call.ctx.getComponentById(target, member.componentId);
      default:
        return this.code.engineMember(target, name);
    }
  }

  /** The variables Class `classId` and its parents declare, by name, a Code class's public fields by the names graphs show them, and the key each is kept under. */
  private variableKeys(classId: string): ReadonlyMap<string, string> {
    let keys = this.keysByName.get(classId);
    if (!keys) this.keysByName.set(classId, keys = new Map(this.scriptLineage(classId).flat().flatMap(({ script }) => (script.variables ?? []).map(({ name }) => [name, classVariableKey(name)] as const))));
    return keys;
  }

  /** A component's properties, by the names their Get nodes show and by their keys. Empty for an object that is no component. */
  private componentPropertyKeys(classId: string): ReadonlyMap<string, string> {
    let keys = this.propertiesByName.get(classId);
    if (!keys) {
      const ancestry = this.services.classRegistry?.ancestry(classId) ?? [classId], known = new Map<string, string>();
      // Nearest Class last, so its own property of a name counts.
      const properties = ancestry.flatMap((ancestor) => engineScriptApiFor(ancestor)?.variables ?? []).reverse();
      for (const { propertyKey } of properties) known.set(propertyKey, propertyKey);
      for (const { name, propertyKey } of properties) known.set(name, propertyKey);
      this.propertiesByName.set(classId, keys = known);
    }
    return keys;
  }

  /**
   * The key of what a script calls `name` on `object`: a variable of its Class, of the Code class a Code Component runs
   * or of its Animation Graph, and only then a property of the component, so a variable always wins over one of its name.
   */
  private variableKeyNamed(object: VariableStore, name: string): string | null {
    // The Animation Graph preview keeps its variables in a store of its own, by these keys.
    if (!(object instanceof EngineObject)) return classVariableKey(String(name));
    const codeClassId = this.code.codeClassIdOf(object), component = object instanceof ActorComponent ? object : null;
    const key = this.variableKeys(object.classId).get(name) ?? (codeClassId === null ? undefined : this.variableKeys(codeClassId).get(name))
      ?? (component && this.services.animGraphs?.variableNames?.(component)?.names.includes(name) ? classVariableKey(name) : undefined)
      ?? (component ? this.componentPropertyKeys(object.classId).get(name) : undefined);
    if (key !== undefined) return key;
    this.reportUnknownVariable(objectClassDisplayName(object, (classId) => this.classDisplayName(classId)), object.classId, name, component !== null);
    return null;
  }

  /**
   * `values`, by variable names, by key. A Class that is not loaded yet keeps every name, since a stray value reaches
   * nothing: `checkLater` then reports the wrong ones, at the script that gave them, once the spawn has loaded it.
   */
  private variablesByKey(classId: string, values: Readonly<Record<string, unknown>>, location?: ScriptNodeLocation | null): { values: Record<string, unknown>; checkLater?: () => void } {
    const keys = this.byClassId.has(classId) ? this.variableKeys(classId) : null;
    const byKey: Record<string, unknown> = {};
    for (const [name, value] of Object.entries(values)) {
      const key = keys === null ? classVariableKey(name) : keys.get(name);
      if (key !== undefined) byKey[key] = value;
      else this.reportUnknownVariable(this.classDisplayName(classId) ?? classId, classId, name, false, location);
    }
    if (keys !== null || location !== undefined) return { values: byKey };
    const caller = this.services.locateScriptNode?.() ?? null;
    return { values: byKey, checkLater: () => { this.variablesByKey(classId, values, caller); } };
  }

  private reportUnknownVariable(className: string, classId: string, name: string, component = false, known?: ScriptNodeLocation | null): void {
    // Once for each Class and name, asked first: finding the calling node takes a stack trace.
    const key = `${classId}|${name}`;
    if (this.unknownVariables.has(key)) return;
    this.unknownVariables.add(key);
    const location = known !== undefined ? known : this.services.locateScriptNode?.() ?? null;
    const message = component
      ? `${className} has no variable or property called "${name}", so the call read or set nothing. A script reaches a component's properties by the names their Get nodes show.`
      : `${className} has no variable called "${name}", so the call read or set nothing. A script reaches the variables a Class declares by their names; the engine's own values of an object have functions of their own.`;
    if (this.services.reportScriptDiagnostic) this.services.reportScriptDiagnostic({ severity: "warning", code: "script.unknown_variable", category: "Script", message, location });
    else this.services.log("warning", "Script", message);
  }

  /** `target`'s variable as another object's Code reads it: as its own class's Code does (`ownValue`), to change in place. */
  private variableForCode(ctx: ScriptContext, target: EngineObject, key: string): unknown {
    const held = target.getVariable(key);
    const reference = held !== null && typeof held === "object" ? ctx.$variableReference(target, key) : null;
    return reference?.peek ? ownValue(target, reference.peek(), (own) => { reference.set(own); }) : ctx.$getVariableFrom(target, key);
  }

  /** Sets `target`'s variable from another object's Code, as its own class's Code does. */
  private setVariableForCode(ctx: ScriptContext, target: EngineObject, key: string, value: unknown): void {
    if (value !== target.getVariable(key)) noteStored(target, value);
    ctx.$setVariableOn(target, key, value);
  }

  /** `CodeMemberResolver.set`: false when no Code runs here or `target` has no such member. */
  private setObjectMember(target: EngineObject, name: string, value: unknown): boolean {
    const call = this.code.currentCall();
    if (!call) return false;
    const member = this.objectMemberOf(target, name);
    switch (member?.kind) {
      case "codeField":
        if (!target.destroyed) this.code.ensureInstance(target);
        this.setVariableForCode(call.ctx, target, member.key, value);
        return true;
      case "graphVariable":
        this.setVariableForCode(call.ctx, target, member.key, value);
        return true;
      case "codeMethod":
      case "graphFunction":
        throw new TypeError(`${name} is a function of ${this.classDisplayName(target.classId) ?? target.classId}; it cannot be assigned.`);
      case "graphEvent":
        throw new TypeError(`${name} is a custom event of ${this.classDisplayName(target.classId) ?? target.classId}; it cannot be assigned.`);
      case "dispatcher":
        throw new TypeError(`${name} is an Event Dispatcher of ${this.classDisplayName(target.classId) ?? target.classId}; it cannot be assigned.`);
      case "component":
        throw new TypeError(`${name} is a component of ${this.classDisplayName(target.classId) ?? target.classId}; it cannot be assigned.`);
      default:
        return this.code.setEngineMember(target, name, value);
    }
  }

  /** `CodeMemberResolver.lostWrite`: once per line of code and property, with a count, as other script mistakes are. */
  private reportLostWrite(target: EngineObject, name: string): void {
    const className = objectClassDisplayName(target, (classId) => this.classDisplayName(classId));
    reportCodeMistake(this.services, {
      severity: "warning", code: LOST_WRITE_DIAGNOSTIC_CODE,
      message: this.code.currentCall()
        ? `${className} has no ${name}, so nothing was set.`
        : `Tried to set ${name} on ${className} while none of the class's methods runs, so nothing was set.`,
    });
  }

  private objectCallable(
    target: EngineObject,
    name: string,
    member: Extract<ObjectMember, { kind: "codeMethod" | "graphFunction" | "graphEvent" }>,
  ): (...args: unknown[]) => unknown {
    let byName = this.objectCallables.get(target);
    if (!byName) this.objectCallables.set(target, byName = new Map());
    let callable = byName.get(name);
    if (!callable) {
      callable = member.kind === "codeMethod"
        ? (...args: unknown[]) => this.callCodeMethod(target, member, args)
        : member.kind === "graphEvent"
          ? (...args: unknown[]) => this.callGraphEvent(target, member, args)
          : (...args: unknown[]) => this.callGraphFunction(target, member, args);
      byName.set(name, callable);
    }
    return callable;
  }

  /**
   * Another object's Code method, called from Code: as a graph's Call Function on that target (a destroyed object is
   * reported and the call returns undefined; one that may not run now, or is being destroyed, returns undefined, and one
   * spawned during this tick phase runs it right after its Begin Play), but
   * with the method's own arguments and result, and its error thrown to the caller, which reports it unless it catches
   * it. The method runs as a call on `target`: its own context (`this.ctx`, `Engine.*` act on it), timed by the cost
   * meter under the target class's function as a graph's call is.
   */
  private callCodeMethod(
    target: EngineObject, member: Extract<ObjectMember, { kind: "codeMethod" }>, args: readonly unknown[],
    caller: CallerFrame | undefined = this.code.currentCall()?.ctx,
  ): unknown {
    if (isReleasedObject(target)) {
      reportDestroyedTarget(this.services, (classId) => this.classDisplayName(classId), "call", member.title, target);
      return undefined;
    }
    const deltaSeconds = caller?.deltaSeconds ?? 0, tickIndex = caller?.tickIndex ?? 0;
    const script = this.functionScriptsFor(member.codeClassId, member.exportName)?.find((entry) => typeof entry.exports[member.exportName] === "function")?.script;
    if (!this.canInvokeOwner(target)) {
      const outputs = script?.entryPoints.find((point) => point.name === member.exportName)?.outputs;
      callOnceSpawned(this.services, (classId) => this.classDisplayName(classId), target, member.title, !!outputs?.length, () => {
        const result = this.callCodeMethod(target, member, args, { deltaSeconds, tickIndex });
        if (isThenable(result)) result.then(undefined, (error) => this.reportLatentError(error, target));
      });
      return undefined;
    }
    const ctx = this.acquireContext(target, deltaSeconds, tickIndex, undefined, undefined, script?.assetGuid ?? "");
    let keepContext = false;
    try {
      const run = (context: ScriptContext) => this.code.callOn(context, member.method, args);
      const result = script ? this.invokeEntry(target, script, member.exportName, run, ctx) : run(ctx);
      // An `async` method keeps its context until it settles, as an entry point's does.
      keepContext = isThenable(result);
      return result;
    } finally {
      if (!keepContext) this.releaseContext(ctx);
    }
  }

  /**
   * Function Library `classId` as a value in Code (`MathLib.double(2)`): one function per function of the library and its
   * parents (the nearest first), by camelCase name, a Code library's by its method's name. Each is exactly a graph's
   * static Call of that function, in the caller's call (`callGraphFunction` with the class id as its target): its
   * inputs in order, its one output, its outputs by camelCase name or nothing, a Promise of that when it waits; a Code
   * method runs on the library's one instance, whose fields every call shares.
   */
  private libraryValue(classId: string): Readonly<Record<string, (...args: unknown[]) => unknown>> {
    const cached = this.libraries.get(classId);
    if (cached) return cached;
    const functions: Record<string, (...args: unknown[]) => unknown> = {};
    for (const loaded of this.scriptLineage(classId)) {
      for (const { script } of loaded) {
        const points = script.entryPoints.filter((point) => point.event === undefined && point.title);
        const named = script.code
          // A Code method's export is titled as graphs show it, or, implementing an interface function, as that function.
          ? (script.code.methods ?? []).flatMap((method) => {
            const point = points.find((entry) => entry.title === formatMemberName(method) || camelCaseName(entry.title!) === method);
            return point ? [[method, point] as const] : [];
          })
          : points.map((point) => [camelCaseName(point.title!), point] as const);
        for (const [name, point] of named) {
          if (Object.hasOwn(functions, name)) continue;
          const member = { kind: "graphFunction" as const, exportName: point.name, title: point.title!, inputs: point.inputs ?? [], outputs: point.outputs ?? [] };
          functions[name] = (...args: unknown[]) => this.callGraphFunction(classId, member, args);
        }
      }
    }
    const library = Object.freeze(functions);
    this.libraries.set(classId, library);
    return library;
  }

  /**
   * Another object's graph function, called from Code with positional arguments (its inputs in order): exactly a
   * graph's Call Function on that target, in the caller's call. It returns its one output, an object of its outputs by
   * camelCase name, or nothing; a latent function returns a Promise of that. Its errors are reported as a graph's are.
   * What goes in and comes out is copied, as between graphs (`copyValue`).
   */
  private callGraphFunction(target: EngineObject | string, member: Extract<ObjectMember, { kind: "graphFunction" }>, args: readonly unknown[]): unknown {
    const fnArgs: Record<string, unknown> = {};
    member.inputs.forEach((input, index) => { fnArgs[input] = copyValue(args[index]); });
    const caller = this.code.currentCall()?.ctx;
    const ctx = caller ?? this.acquireContext(null, 0, 0);
    try {
      const result = ctx.invokeFunction(target, member.exportName, fnArgs);
      if (!isThenable(result)) return graphFunctionResult(member.outputs, copyValue(result));
      // It rejects as a wait in the function was replaced or cancelled, which ends Code that awaits it, and which hosts say
      // nothing of when none does (`tellsRejection`); or with an endless loop, which nobody has reported yet. The
      // function's other errors were reported where they happened.
      return new Promise((resolve, reject) => {
        result.then((settled) => resolve(graphFunctionResult(member.outputs, copyValue(settled))), reject);
      });
    } finally {
      if (!caller) this.releaseContext(ctx as PooledScriptContext);
    }
  }

  /**
   * Another object's custom event, called from Code with positional arguments (its inputs in order): exactly a graph's
   * Call Custom Event on that target, in the caller's call. It returns nothing, as the node has no outputs.
   */
  private callGraphEvent(target: EngineObject, member: Extract<ObjectMember, { kind: "graphEvent" }>, args: readonly unknown[]): void {
    const eventArgs: Record<string, unknown> = {};
    member.inputs.forEach((input, index) => { eventArgs[input] = copyValue(args[index]); });
    const caller = this.code.currentCall()?.ctx;
    const ctx = caller ?? this.acquireContext(null, 0, 0);
    try {
      ctx.invokeCustomEvent(target, member.event, eventArgs);
    } finally {
      if (!caller) this.releaseContext(ctx as PooledScriptContext);
    }
  }

  /**
   * `CodeClassHost.graphOverrides`: the public methods of the Code classes in `classId`'s lineage from `codeClassId` up
   * that a graph Class below them overrides, a function of the same name (`codeFunctionExportName`, the export a
   * graph's Call reaches), each run as a graph's Call Function on the object, which runs the nearest override.
   */
  private graphOverridesOfCode(classId: string, codeClassId: string): ReadonlyMap<string, (self: EngineObject, args: readonly unknown[]) => unknown> {
    const graphFunctions = new Map<string, Extract<ObjectMember, { kind: "graphFunction" }>>();
    const overrides = new Map<string, (self: EngineObject, args: readonly unknown[]) => unknown>();
    let reachedCode = false;
    for (const loaded of this.scriptLineage(classId)) {
      for (const { script } of loaded) {
        if (!script.code) {
          if (reachedCode) continue;
          for (const point of script.entryPoints) {
            if (point.event !== undefined || !point.title || graphFunctions.has(point.name)) continue;
            graphFunctions.set(point.name, { kind: "graphFunction", exportName: point.name, title: point.title, inputs: point.inputs ?? [], outputs: point.outputs ?? [] });
          }
          continue;
        }
        if (!reachedCode && script.classId !== codeClassId) continue;
        reachedCode = true;
        for (const method of script.code.methods ?? []) {
          const member = graphFunctions.get(jsIdent(formatMemberName(method)));
          if (!member || overrides.has(method)) continue;
          overrides.set(method, (self, args) => this.callGraphFunction(self, member, args));
        }
      }
    }
    return overrides;
  }

  /** The class id of the loaded Code asset `assetGuid` (a Code Component's asset), or null. */
  codeClassIdForAsset(assetGuid: string): string | null {
    if (!assetGuid) return null;
    for (const [classId, loaded] of this.byClassId) {
      if (loaded.some((entry) => entry.script.code !== undefined && entry.script.assetGuid === assetGuid)) return classId;
    }
    return null;
  }

  hasClass(classId: string): boolean {
    return (this.byClassId.get(classId)?.length ?? 0) > 0;
  }

  /** Tracks whether the most recent `dispatchEvent` call retained a latent continuation (saved per call via local flag). */
  private lastDispatchLatent = false;

  /** Whether a Behaviour Tree task class has an event that could finish it, its own or inherited: On Activate, On Tick or a Global Event. */
  btTaskCanFinish(classId: string): boolean {
    return this.lifecycleScriptsFor(classId, "onActivate") !== undefined || this.lifecycleScriptsFor(classId, "onBtTick") !== undefined ||
      this.scriptLineage(classId).some((loaded) => loaded.some(({ script }) => script.entryPoints.some(({ event }) => event?.startsWith(GLOBAL_EVENT_ENTRY_PREFIX))));
  }

  /** Runs a Behaviour Tree class's `event`: its own, or the one of the nearest class it is based on. */
  invokeBtEvent(
    classId: string,
    event: string,
    self: Actor | null,
    deltaSeconds: number,
    extras: BtScriptExtras,
  ): boolean {
    const loaded = this.lifecycleScriptsFor(classId, event);
    if (!loaded) return false;
    this.dispatchEvent(loaded, event, self, deltaSeconds, 0, undefined, extras);
    return this.lastDispatchLatent;
  }

  /**
   * Push an engine task's pose write (Behaviour Tree Rotate to Face) to the
   * actor's physics body through the same binding script transform writes use.
   */
  teleportActor(actor: Actor): void {
    this.services.teleportActor?.(actor);
  }

  /** True when `classId` has at least one compiled entry point for `event`. */
  hasAnimEvent(classId: string, event: string): boolean {
    const loaded = this.byClassId.get(classId);
    if (!loaded || loaded.length === 0) return false;
    for (let i = 0; i < loaded.length; i++) {
      if (this.entryPointsFor(loaded[i]!, event).length > 0) return true;
    }
    return false;
  }

  /** Runs an Animation Graph script's event; `args` reaches its nodes (an Animation Event's name and phase). */
  invokeAnimEvent(
    classId: string,
    event: string,
    self: Actor | null,
    deltaSeconds: number,
    extras?: ScriptExtras,
    args?: Record<string, unknown>,
  ): void {
    const loaded = this.byClassId.get(classId);
    if (!loaded || loaded.length === 0) return;
    this.dispatchEvent(loaded, event, self, deltaSeconds, 0, args, extras);
  }

  invokeAnimRule(
    classId: string,
    self: Actor | null,
    extras?: ScriptExtras,
  ): AnimTransitionDecision | undefined {
    const loaded = this.byClassId.get(classId);
    if (!loaded || loaded.length === 0) return undefined;
    const evaluate = loaded[0]?.exports.evaluate;
    if (typeof evaluate !== "function") return undefined;
    const ctx = this.acquireContext(
      self, 0, 0, undefined, extras, loaded[0]!.script.assetGuid,
    );
    try {
      const result = this.invokeEntry(self, loaded[0]!.script, "evaluate", evaluate as (context: ScriptContext) => unknown, ctx);
      if (!result || typeof result !== "object") return undefined;
      const row = result as { enter?: unknown; exit?: unknown };
      const enter = row.enter !== false;
      const exit = row.exit !== false;
      return enter ? (exit ? DECISION_TT : DECISION_TF) : (exit ? DECISION_FT : DECISION_FF);
    } catch (error) {
      this.services.reportError(error);
      if (isInfiniteLoopError(error)) throw error;
      return undefined;
    } finally {
      this.releaseContext(ctx);
    }
  }

  /**
   * A pose graph's compiled data module (`AnimPose:{guid}:{graphKey}`): the wired data inputs of its pose nodes, by
   * node id and pin name. Undefined when the module is missing or throws; the graph then uses stored values.
   */
  invokeAnimPose(
    classId: string,
    self: Actor | null,
    extras?: ScriptExtras,
  ): Record<string, Record<string, unknown>> | undefined {
    const loaded = this.byClassId.get(classId);
    if (!loaded || loaded.length === 0) return undefined;
    const evaluate = loaded[0]?.exports.evaluate;
    if (typeof evaluate !== "function") return undefined;
    const ctx = this.acquireContext(
      self, 0, 0, undefined, extras, loaded[0]!.script.assetGuid,
    );
    try {
      const result = this.invokeEntry(self, loaded[0]!.script, "evaluate", evaluate as (context: ScriptContext) => unknown, ctx);
      return result && typeof result === "object" ? result as Record<string, Record<string, unknown>> : undefined;
    } catch (error) {
      this.services.reportError(error);
      if (isInfiniteLoopError(error)) throw error;
      return undefined;
    } finally {
      this.releaseContext(ctx);
    }
  }

  /**
   * Runs function `exportName` of the nearest Class in `self`'s lineage that exports it, with `args` as its inputs, and
   * returns its outputs by output pin name. The engine calls it while scripts load (custom easing curves are baked
   * there), which may be while Play is paused, so `self`'s own admission is not asked; calls it makes are. Null when
   * no Class exports it, it throws (reported) or it waits (a latent function: its outputs come too late to read).
   */
  invokeEngineFunction(self: EngineObject, exportName: string, args: Record<string, unknown>): Record<string, unknown> | null {
    const loaded = this.functionScriptsFor(self.classId, exportName);
    if (!loaded) return null;
    let result: Record<string, unknown> | null = null;
    for (const entry of loaded) {
      const fn = entry.exports[exportName];
      if (typeof fn !== "function") continue;
      const ctx = this.acquireContext(self, 0, 0, args, undefined, entry.script.assetGuid);
      let keepContext = false;
      try {
        const value = this.invokeEntry(self, entry.script, exportName, fn as (context: ScriptContext) => unknown, ctx);
        if (isThenable(value)) {
          keepContext = true;
          value.then(undefined, (error) => this.reportLatentError(error, self));
          return null;
        }
        result = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
      } catch (error) {
        this.services.reportError(error);
        return null;
      } finally {
        if (!keepContext) this.releaseContext(ctx);
      }
    }
    return result;
  }

  /**
   * Register compiled function implementations as interface handlers on `object`.
   * Keys match `interfaceHandlerKey` (`guid:method`). Implementations declared by
   * user ancestors are inherited; the nearest declaring class wins.
   */
  bindInterfaceHandlers(object: EngineObject): void {
    for (const key of this.boundInterfaceKeys.get(object) ?? []) object.interfaceHandlers?.delete(key);
    const owned = new Set<string>();
    this.boundInterfaceKeys.set(object, owned);
    const lineage = this.scriptLineage(object.classId);
    if (lineage.length === 0) return;
    for (const iface of object.implementedInterfaces) {
      // Farthest ancestor first so nearer declarations replace its handlers.
      for (const loaded of [...lineage].reverse()) {
        for (const entry of loaded) {
          for (const impl of entry.script.interfaceImplementations ?? []) {
            if (impl.interfaceGuid !== iface) continue;
            const exportName = impl.exportName;
            const key = interfaceHandlerKey(iface, impl.method);
            owned.add(key);
            (object.interfaceHandlers ??= new Map()).set(key, this.boundInterfaceHandler(object, entry.script.assetGuid, entry.script.classId, exportName));
          }
        }
      }
    }
  }

  private boundInterfaceHandler(object: EngineObject, assetGuid: string, classId: string, exportName: string): InterfaceHandler {
    // Keep only identities in the live object's callback; a revised module
    // must not stay rooted through an older interface binding.
    const cacheKey = `${assetGuid}\0${classId}\0${exportName}`;
    return (args) => {
      const entry = this.resolveInterfaceTarget(object.classId, assetGuid, classId, exportName, cacheKey);
      return entry !== null ? this.invokeInterfaceHandler(object, entry, exportName, args) : {};
    };
  }

  /**
   * Resolves (and caches per receiver class) the `LoadedScript` that handles an
   * interface implementation: the nearest subclass exporting `exportName` ahead
   * of the declaring script, or the declaring script itself. Cleared on reload.
   */
  private resolveInterfaceTarget(
    receiverClassId: string,
    declaringAssetGuid: string,
    declaringClassId: string,
    exportName: string,
    cacheKey: string,
  ): LoadedScript | null {
    let byKey = this.interfaceTargetByClass.get(receiverClassId);
    if (byKey !== undefined) {
      const cached = byKey.get(cacheKey);
      if (cached !== undefined) return cached;
    } else {
      byKey = new Map();
      this.interfaceTargetByClass.set(receiverClassId, byKey);
    }
    const lineage = this.scriptLineage(receiverClassId);
    let declaringIndex = -1;
    let declaringEntry: LoadedScript | null = null;
    for (let i = 0; i < lineage.length; i++) {
      const loaded = lineage[i]!;
      for (let j = 0; j < loaded.length; j++) {
        const candidate = loaded[j]!;
        if (candidate.script.assetGuid === declaringAssetGuid && candidate.script.classId === declaringClassId) {
          declaringIndex = i;
          declaringEntry = candidate;
          break;
        }
      }
      if (declaringEntry !== null) break;
    }
    if (declaringEntry === null) {
      byKey.set(cacheKey, null);
      return null;
    }
    let target = declaringEntry;
    for (let i = 0; i < declaringIndex; i++) {
      const loaded = lineage[i]!;
      for (let j = 0; j < loaded.length; j++) {
        const candidate = loaded[j]!;
        if (exportsFunction(candidate, exportName)) {
          target = candidate;
          break;
        }
      }
      if (target !== declaringEntry) break;
    }
    byKey.set(cacheKey, target);
    return target;
  }

  /**
   * Run an interface implementation on `object`. To a caller that waits (`CallerFrame.waits`), one that waits gives its
   * wait, as a Call of the function does: a failure is reported and the call then reads the defaults, while a wait that
   * was replaced, or that Stop ended, ends the caller. Any other caller reads the defaults while it runs on.
   */
  private invokeInterfaceHandler(
    object: EngineObject,
    entry: LoadedScript,
    exportName: string,
    args: Record<string, unknown>,
  ): Record<string, unknown> | PromiseLike<Record<string, unknown>> {
    if (!this.canInvokeOwner(object)) return {};
    const fn = entry.exports[exportName];
    if (typeof fn !== "function") return {};
    // The handler runs inside its caller's frame, so input and delta reads match the caller.
    const frame = this.interfaceCaller;
    const ctx = this.acquireContext(
      object, frame?.deltaSeconds ?? 0, frame?.tickIndex ?? 0, args, undefined, entry.script.assetGuid,
    );
    let keepContext = false;
    try {
      const result = this.invokeEntry(object, entry.script, exportName, fn as (ctx: ScriptContext) => unknown, ctx);
      if (isThenable(result)) {
        keepContext = true;
        if (frame?.waits) {
          return TickWait.from(result).then(outputRecord, (error: unknown) => {
            if (endsCaller(error)) throw error;
            this.reportLatentError(error, object);
            return {};
          });
        }
        result.then(undefined, (error) => this.reportLatentError(error, object));
        return {};
      }
      return outputRecord(result);
    } catch (error) {
      // The calling script's dispatcher reports the loop abort once.
      if (isInfiniteLoopError(error)) throw error;
      this.services.reportError(error);
      return {};
    } finally {
      if (!keepContext) this.releaseContext(ctx);
    }
  }

  /**
   * Runs every matching entry. A synchronous throw is reported and the
   * remaining entries still run; the first such throw is returned, and an
   * infinite-loop error is rethrown to abort the tick.
   */
  private dispatchEvent(
    loaded: readonly LoadedScript[],
    event: string,
    self: EngineObject | null,
    deltaSeconds: number,
    tickIndex: number,
    commandArgs?: Record<string, unknown>,
    extras?: ScriptExtras,
    componentId?: string,
  ): { error: unknown } | null {
    let failure: { error: unknown } | null = null;
    let anyLatent = false;
    // A Code component event method's extras name the sending component; made once, for the first such entry.
    let componentExtras: ScriptExtras | undefined;
    for (const entry of loaded) {
      for (const { point, fn } of this.entryPointsFor(entry, event)) {
        if (!entryMatchesComponentInvoke(point, componentId, self)) {
          continue;
        }
        const callExtras = point.anyComponent === true
          ? componentExtras ??= { ...extras, eventComponent: sendingComponent(self, componentId) }
          : extras;
        // Every call runs, also while an earlier run of a latent entry still waits: each waits on its own.
        const ctx = this.acquireContext(
          self, deltaSeconds, tickIndex, commandArgs, callExtras, entry.script.assetGuid,
        );
        let keepContext = false;
        try {
          const result = this.invokeEntry(self, entry.script, point.name, fn, ctx);
          // A latent entry returns its wait: a Promise from hand-written code, else the compiled
          // module's own thenable, which settles inside the tick its last wait ended in.
          if (isThenable(result)) {
            keepContext = true;
            anyLatent = true;
            result.then(undefined, (error) => this.reportLatentError(error, self));
          }
        } catch (error) {
          this.services.reportError(error);
          if (isInfiniteLoopError(error)) throw error;
          failure ??= { error };
        } finally {
          if (!keepContext) this.releaseContext(ctx);
        }
      }
    }
    this.lastDispatchLatent = anyLatent;
    return failure;
  }

  /** `entry`'s entry points for `event` whose export is a function. */
  private entryPointsFor(entry: LoadedScript, event: string): readonly IndexedEntryPoint[] {
    let byEvent = this.entryPointsByEvent.get(entry);
    if (!byEvent) {
      const index = new Map<string, IndexedEntryPoint[]>();
      for (const point of entry.script.entryPoints) {
        const fn = entry.exports[point.name];
        if (point.event === undefined || typeof fn !== "function") continue;
        const points = index.get(point.event) ?? [];
        points.push({ point, fn: fn as (ctx: ScriptContext) => unknown });
        index.set(point.event, points);
      }
      this.entryPointsByEvent.set(entry, byEvent = index);
    }
    return byEvent.get(event) ?? NO_ENTRY_POINTS;
  }

  private clearFlowState(self: EngineObject | null | undefined): void {
    if (self) this.flowStates.delete(self);
  }

  private flowStateFor(
    self: EngineObject | null,
    nodeId: string,
    namespace = "",
  ): Record<string, unknown> {
    const key = namespace ? `${namespace}\0${nodeId}` : nodeId;
    if (!self) {
      let row = this.orphanFlowStates.get(key);
      if (!row) {
        row = {};
        this.orphanFlowStates.set(key, row);
      }
      return row;
    }
    let byNode = this.flowStates.get(self);
    if (!byNode) {
      byNode = new Map();
      this.flowStates.set(self, byNode);
    }
    let row = byNode.get(key);
    if (!row) {
      row = {};
      byNode.set(key, row);
    }
    return row;
  }

  /**
   * The trace `ctx.debugTrace` reads: the debugger's sink for the instance it follows, else, while breakpoints
   * are set, the stop frame recorder's, else null.
   */
  private debugTraceFor(store: unknown): ScriptDebugTrace | null {
    if (this.debugObject !== null && store === this.debugObject) return this.debugSink;
    return this.frameTraces === null ? null : this.frameTraces(store);
  }

  /** Runs `run` with `frame` as the `ctx.callInterface` caller, restoring the previous caller after. */
  private withInterfaceCaller<T>(frame: CallerFrame, run: () => T): T {
    const previous = this.interfaceCaller;
    this.interfaceCaller = frame;
    try {
      return run();
    } finally {
      this.interfaceCaller = previous;
    }
  }

  /**
   * A context for one script call: one object holding what depends on the call (self, tick, arguments,
   * extras), whose members are methods every context of this host shares, so building it creates no
   * function. A member that reads the call must be called on its context (`ctx.$getVariable(key)`).
   * Adding a `ScriptContext` member that is not a `HostContextKey` means adding it to
   * `createScriptContextClass`, which fails to compile until you do.
   */
  createContext(
    self: EngineObject | null,
    deltaSeconds: number,
    tickIndex: number,
    commandArgs?: Record<string, unknown>,
    extras?: ScriptExtras,
    flowNamespace = "",
  ): ScriptContext {
    return new this.Context(self, deltaSeconds, tickIndex, commandArgs, extras, flowNamespace);
  }

  private acquireContext(
    self: EngineObject | null,
    deltaSeconds: number,
    tickIndex: number,
    commandArgs?: Record<string, unknown>,
    extras?: ScriptExtras,
    flowNamespace = "",
    callerOwner?: EngineObject | null,
  ): PooledScriptContext {
    const pooled = this.contextPool.pop();
    if (pooled) {
      pooled.reset(self, deltaSeconds, tickIndex, commandArgs, extras, flowNamespace, callerOwner);
      return pooled;
    }
    return new this.Context(self, deltaSeconds, tickIndex, commandArgs, extras, flowNamespace, callerOwner);
  }

  private releaseContext(ctx: PooledScriptContext): void {
    ctx.release();
    if (this.contextPool.length < 32) this.contextPool.push(ctx);
  }

  /**
   * Set Variable on a component and Set Text: a write of the value the property already has changes
   * nothing and sends nothing, as Set Visibility and the light setters do, so a graph that writes
   * every tick costs nothing while the value holds.
   */
  private writeComponentVariable(component: ActorComponent, name: string, given: unknown): void {
    const value = storedComponentWrite(component, name, given);
    // A write over a size layout gave the component sets the authored value, even when it equals the laid-out one.
    const sized = component.releaseLayoutSize(name);
    const previous = component.getVariable(name);
    if (!sized && unchangedComponentWrite(component, name, previous, value)) return;
    component.setVariable(name, value);
    this.applyComponentVariable(component, name, value, previous);
  }

  private applyComponentVariable(
    component: ActorComponent,
    name: string,
    value: unknown,
    previous?: unknown,
  ): void {
    this.services.refreshComponent?.(component, name);
    // On Text Changed fires only on a change, and a text write from inside
    // that component's own handler applies without firing it again, so a
    // handler that rewrites the text cannot recurse.
    if (name !== "text" || !isTextComponent(component) || value === previous || this.textChangeDispatches.has(component)) return;
    const notify = (): void => {
      this.textChangeDispatches.add(component);
      try {
        this.fireComponentOwnerEvent(component, "onTextChanged", {
          text: value,
        });
      } finally {
        this.textChangeDispatches.delete(component);
      }
    };
    // An actor spawned in this tick phase hears of it right after its Begin Play, as of what else it was told.
    if (!this.services.runOnceSpawned?.(component, notify)) notify();
  }

  private fireComponentOwnerEvent(
    component: ActorComponent,
    event: string,
    args: Record<string, unknown>,
  ): void {
    const owner = component.owner;
    if (!owner) return;
    this.invokeEvent(owner.classId, event, owner, args, component.guid);
  }
}
