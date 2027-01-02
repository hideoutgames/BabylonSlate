import type { InfiniteLoopCounter } from "@haptic/debugger";
import { CODE_COMPONENT_CLASS_ID, CODE_COMPONENT_CLASS_PROPERTY, classVariableKey } from "@haptic/core";
import { Actor, ActorComponent, codeBaseBeginsOnLoad, codeBaseMembersFor, codeBaseTicksOnPause, codeReferenceBasesOf, engineClassAncestry, engineScriptApiFor, hydrateClassVariableValue, EngineObject, type GameInstance } from "@haptic/object-model";
import { camelCaseName } from "@haptic/scripting";
import { deliverCodeResult, missingCodeResult, type CodeCall } from "./code-results";
import type { CompiledScript, LoadedScript, ScriptContext } from "./script-context-types";
import { advanceTickInterval, clearTickInterval, tickIntervalPhase, type TickIntervalSchedule } from "./tick-interval";
import { RuntimeContinuationCancelled } from "./simulation-waits";
import { isThenable, TickWait } from "./tick-wait";
import { createCodeApiScope, type CodeApiCall, type CodeApiScope } from "./code-api";
import { EventDelegate } from "./script-dispatchers";
import { NOT_A_MEMBER } from "./code-object-members";
import { copyValue, noteStored, ownValue } from "./code-values";
import { CodeDispatchers, type CodeDispatcherSpec, type CodeEventDispatcher } from "./code-dispatchers";

/**
 * The export of a compiled Code asset that defines its class: `__define(Parent)` returns the
 * class the asset's source declares, extending `Parent`.
 */
export const CODE_DEFINE_EXPORT = "__define";

/** An engine-declared dispatcher as Code reaches it: only the engine calls it. */
export function engineDispatcherSpec(declared: { name: string; pins: ReadonlyArray<{ name: string; typeId: string; typeClassId?: string; container?: string }> }): CodeDispatcherSpec {
  return {
    name: declared.name,
    engine: true,
    pins: declared.pins.map((pin) => ({
      name: pin.name, typeId: pin.typeId,
      ...(pin.typeClassId ? { typeClassId: pin.typeClassId } : {}),
      ...(pin.container === "array" || pin.container === "map" ? { container: pin.container } : {}),
    })),
  };
}

/** The engine event a ticking base's `tick` runs on. */
const CODE_TICK_EVENT_TYPE = "flow.event.tick";

const tickSettings = new WeakMap<object, { enabled: boolean; interval: number }>();

/** `tickEnabled` and `tickInterval` accessors, kept per instance; a wrong value reads as the default. */
function defineTickProperties(prototype: object): void {
  const settings = (instance: object) => {
    let entry = tickSettings.get(instance);
    if (!entry) tickSettings.set(instance, entry = { enabled: true, interval: 0 });
    return entry;
  };
  Object.defineProperty(prototype, "tickEnabled", {
    configurable: true,
    get(this: object) { return settings(this).enabled; },
    set(this: object, value: unknown) { settings(this).enabled = value !== false; },
  });
  Object.defineProperty(prototype, "tickInterval", {
    configurable: true,
    get(this: object) { return settings(this).interval; },
    set(this: object, value: unknown) { settings(this).interval = typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0; },
  });
}

/** `tickOnPause`: the object's own Tick on Pause, which a graph Class sets in its Class Defaults. */
function defineTickOnPause(prototype: object): void {
  type Instance = { self: Actor | GameInstance };
  Object.defineProperty(prototype, "tickOnPause", {
    configurable: true,
    get(this: Instance) { return this.self.tickOnPause; },
    set(this: Instance, value: unknown) { this.self.tickOnPause = value === true; },
  });
}

/** `beginPlayOnLoad`: the actor's own Begin Play on Load, which a graph Class sets in its Class Defaults. */
function defineBeginPlayOnLoad(prototype: object): void {
  type Instance = { self: Actor };
  Object.defineProperty(prototype, "beginPlayOnLoad", {
    configurable: true,
    get(this: Instance) { return this.self.beginPlayOnLoad; },
    set(this: Instance, value: unknown) { this.self.beginPlayOnLoad = value !== false; },
  });
}

export type { CodeCall } from "./code-results";

type CodeDefine = (parent: abstract new () => object, api: CodeApiScope) => unknown;
type CodeClass = new () => Record<string, unknown>;

type CodeEntry = {
  classId: string;
  parentClassId: string;
  className: string;
  define: CodeDefine;
  fields: ReadonlyArray<{ field: string; variable: string }>;
  /** Its public methods (not engine members), which other code reaches on its objects. */
  methods: ReadonlySet<string>;
  /** Each field's class default (the asset's, else a literal initialiser), for instances with no variable store. */
  defaults: ReadonlyMap<string, unknown>;
  /** Its Event Dispatcher fields, each the object's dispatcher of that spec. */
  dispatchers: ReadonlyArray<{ field: string; spec: CodeDispatcherSpec }>;
};

/** What the table reads from its `ScriptHost`. */
export interface CodeClassHost {
  /** `classId` and its ancestors, nearest first. */
  ancestry(classId: string): readonly string[];
  /** Registers a Code Global Event binding for `self` (`ScriptHost`); returns its unbind. */
  bindGlobalEvent?(self: EngineObject, guid: string, run: (args: Record<string, unknown>, ctx: ScriptContext) => unknown): () => void;
  /** Registers a Code input binding for `self` (`ScriptHost`): `run` each tick in its input phase; returns its unbind. */
  bindInput?(self: EngineObject, run: (ctx: ScriptContext) => unknown): () => void;
  /** Reports a Code method's failure as a script error (its stack names the Code asset and line). */
  reportError?(error: unknown, owner: EngineObject | null): void;
  /** Function Library `classId` as a value in Code (`CodeApiScope.library`). */
  library?(classId: string): unknown;
  /**
   * The public methods of Code class `codeClassId` (or a Code ancestor) that a graph Class between an object's class
   * `classId` and it overrides, by method name, each with what runs the nearest override on an object: a graph's Call
   * Function on it, with the method's arguments in order and its Return Value as the result.
   */
  graphOverrides?(classId: string, codeClassId: string): ReadonlyMap<string, (self: EngineObject, args: readonly unknown[]) => unknown>;
  /** The components a graph Class has, inherited ones included, as Code reads them (`ScriptBundleEntry.componentMembers`). */
  componentMembers?(classId: string): ReadonlyArray<{ name: string; componentId: string }>;
  /** The loop guard Code loops count on (`CodeApiScope.loop`): the host's counter and check, as graphs' `ctx.loopGuard`. */
  loopCounter?: InfiniteLoopCounter;
  checkInfiniteLoop?(): void;
}

/**
 * The per-object state of a Code instance: the instance and its Tick Interval schedule, and, for an object of a graph
 * Class that overrides some of its Code class's methods, that Code class (whose own methods the graph's Call Parent
 * runs) and the names its graph overrides replace.
 */
type CodeInstance = TickIntervalSchedule & {
  instance: Record<string, unknown>;
  className: string;
  /** Its public fields when it keeps them itself, with no variable store (`construct`): what they hold stays alive. */
  ownFields?: readonly string[];
  graphOverridden?: { codeClass: CodeClass; names: ReadonlySet<string> };
};

/** Whether two compiled scripts are the same data (a host may send an unchanged script again as a new message). */
function sameScript(a: CompiledScript, b: CompiledScript): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

/** A new instance's state, its Tick Interval schedule not started. */
function codeInstance(instance: Record<string, unknown>, className: string, graphOverridden?: CodeInstance["graphOverridden"]): CodeInstance {
  return { instance, tickIntervalElapsed: 0, tickIntervalRemaining: 0, tickIntervalScheduled: 0, className, ...(graphOverridden ? { graphOverridden } : {}) };
}

/** What the base constructor binds while the table makes an instance: its engine object, or none. */
type Constructing = { self: EngineObject | null; className: string };

/** An engine member of one object: a method bound to it, or a property's accessors, run on `receiver`. */
interface EngineMemberAccess {
  receiver: { self: EngineObject };
  method?: (...args: unknown[]) => unknown;
  get?: () => unknown;
  set?: (value: unknown) => void;
}

/**
 * The Code classes of one `ScriptHost`: each Code asset's `__define` by class id, the classes built
 * from them on first use (a Code parent first, so inheritance between Code assets is JavaScript
 * inheritance), the engine base classes they extend, and one instance per engine object.
 *
 * Instances do not hold a script context: contexts are pooled per call, so `this.ctx` reads the
 * context of the call in progress on the instance's object from a stack the generated entry points
 * push (`invoke`), or the dedicated context of an `async` method that still runs. Class fields are
 * backed by the object's variable store, so Inspector overrides, graph Get and Set Variable and
 * anything else that reads variables see the same values as `this.<field>`.
 */
export class CodeClassTable {
  private entries = new Map<string, CodeEntry>();
  private classes = new Map<string, CodeClass>();
  /**
   * Per graph Class whose nearest Code class is not its own: that Code class extended with one method per method its
   * graph Classes override, running the graph's override (`graphOverrides`), and its components (`componentMembers`), or
   * null when it has neither.
   */
  private graphChildClasses = new Map<string, { Class: CodeClass; codeClass: CodeClass; names: ReadonlySet<string> } | null>();
  private instances = new WeakMap<EngineObject, CodeInstance>();
  /**
   * Instances of a class for an object of another class (a Behaviour Tree node's, on the actor running its tree), and
   * a class's own instance for calls with no object (Debug Commands, Function Libraries, Editor Utility Objects).
   */
  private detached = new Map<EngineObject, Map<string, CodeInstance>>();
  private statics = new Map<string, CodeInstance>();
  private readonly bases = new Map<string, CodeClass>();
  /** The class id of each class Code names: a base it extends, or a class built from its source. */
  private readonly classIds = new WeakMap<object, string>();
  /** Every script of the loaded union (Code and graph) per class id, in load order: what `replace` compares the next one with. */
  private loaded = new Map<string, LoadedScript[]>();
  /** The scripts of the classes removed since the last reload: a class that comes back changed is a reload. */
  private readonly retired = new Map<string, readonly CompiledScript[]>();
  /** The calls in progress, innermost last, with the instance each runs on. */
  private readonly stack: Array<{ ctx: ScriptContext; instance: object }> = [];
  /** Contexts of `async` methods still running, per instance, newest last. */
  private asyncContexts = new WeakMap<object, ScriptContext[]>();
  /** The object an instance is being constructed for, which the base constructor binds. */
  private constructing: Constructing | null = null;
  /** What each instance's base constructor bound: its object (`this.self`) and its class's name. */
  private readonly bindings = new WeakMap<object, Constructing>();
  /** The delegate of each function code passed for an Event, per instance (`delegate`); dropped by a reload. */
  private delegates = new WeakMap<object, WeakMap<object, EventDelegate>>();
  /** Counts reloads: a delegate made before the last one no longer runs (`CodeDelegateTarget.live`). */
  private generation = 0;
  private nextDelegate = 1;
  private readonly host: CodeClassHost;
  /** The node API's view of the calls in progress (`code-api.ts`), passed to every `__define`. */
  private readonly api: CodeApiScope;

  /** Each object's Event Dispatcher handles (`this.died`, `other.died`). */
  private readonly dispatchers: CodeDispatchers;

  constructor(host: CodeClassHost) {
    this.host = host;
    this.api = createCodeApiScope({
      // Code loops count on the host's loop guard, as graph loops do.
      loopCounter: host.loopCounter,
      checkInfiniteLoop: host.checkInfiniteLoop,
      stack: this.stack,
      running: (call) => this.asyncContexts.get(call.instance)?.includes(call.ctx) === true,
      engineBase: (classId) => this.engineBase(classId),
      classIdOf: (value) => this.classIds.get(value),
      constructing: () => this.constructing !== null,
      library: (classId) => this.host.library?.(classId),
      // A handler bound by a call runs on that call's instance, as a call of its own.
      bindGlobalEvent: (call, guid, handler) => {
        const self = call.ctx.self;
        if (!self || !this.host.bindGlobalEvent) return null;
        return this.host.bindGlobalEvent(self, guid, (args, ctx) => this.run(ctx, call.instance, () => handler(args)));
      },
      delegate: (call, fn, label) => this.delegate(call, fn, label),
      bindInput: (call, listener) => {
        const self = call.ctx.self;
        if (!self || !this.host.bindInput) return null;
        // Bindings run in their object's tick: an object with no tick hook (an actor whose class runs no script, which a
        // Behaviour Tree node's `this.self` can be) would never run them.
        if (!self.hasTickHook) {
          const className = this.bindings.get(call.instance)?.className ?? "This class";
          throw new Error(`${className} binds input on an object whose class (${self.classId}) runs no script, so it never ticks and the binding would never run. Bind input in a class of that object.`);
        }
        return this.host.bindInput(self, (ctx) => this.run(ctx, call.instance, () => listener(ctx)));
      },
    });
    this.dispatchers = new CodeDispatchers(this.api);
  }

  /** `owner`'s handle of dispatcher `spec`, the same one its class's code reaches as `this.<field>`. */
  dispatcherHandle(owner: EngineObject, spec: CodeDispatcherSpec): CodeEventDispatcher {
    return this.dispatchers.handle(owner, spec);
  }

  /**
   * The Code classes of a loaded union; returns whether it was a reload. A union that only adds or removes whole
   * classes (a Class loaded on demand during Play, a released source) changes nothing an object already runs, so
   * built classes, instances, delegates and waiting `async` methods stay. Anything else is a reload: built classes
   * and instances are dropped, so every object makes a new instance of its new class on its next call; its fields
   * keep their values, which live in the object's variables.
   */
  replace(loaded: Iterable<LoadedScript>): boolean {
    const entries = new Map<string, CodeEntry>();
    const list = [...loaded];
    const previous = this.loaded;
    this.loaded = new Map();
    for (const entry of list) {
      const scripts = this.loaded.get(entry.script.classId);
      if (scripts) scripts.push(entry);
      else this.loaded.set(entry.script.classId, [entry]);
    }
    const removed = this.removedBy(previous, list);
    for (const { script, exports } of list) {
      const define = exports[CODE_DEFINE_EXPORT];
      if (!script.code || typeof define !== "function") continue;
      entries.set(script.classId, {
        classId: script.classId,
        parentClassId: script.parentClassId ?? "Object",
        className: script.className?.trim() || script.classId,
        define: define as CodeDefine,
        fields: script.code.fields,
        methods: new Set(script.code.methods ?? []),
        dispatchers: (script.code.dispatchers ?? []).flatMap(({ field, name }) => {
          const spec = script.dispatchers?.find((entry) => entry.name === name);
          return spec ? [{ field, spec }] : [];
        }),
        defaults: new Map(script.code.fields.flatMap(({ field, variable }) => {
          const declared = script.variables?.find((entry) => entry.name === variable);
          // As the object's variable starts: a Map variable's default entries make a Map.
          return declared && Object.hasOwn(declared, "defaultValue") ? [[field, hydrateClassVariableValue(declared)] as const] : [];
        })),
      });
    }
    this.entries = entries;
    this.codeClassByClass.clear();
    this.engineMemberNames = new Set(list.flatMap(({ script }) => script.code?.engineMembers ?? []));
    if (removed) {
      for (const classId of removed) {
        this.classes.delete(classId);
        this.graphChildClasses.delete(classId);
        this.statics.delete(classId);
      }
      return false;
    }
    // Functions passed as events belong to the classes this replaces: their timers end (`EventDelegate.live`).
    this.generation++;
    this.delegates = new WeakMap();
    this.dispatchers.clear();
    this.classes = new Map();
    this.graphChildClasses = new Map();
    this.instances = new WeakMap();
    this.detached = new Map();
    this.statics = new Map();
    this.asyncContexts = new WeakMap();
    this.engineReceivers = new WeakMap();
    this.retired.clear();
    return true;
  }

  /**
   * The class ids `list` no longer loads, when that and new classes are all it changes; null for a reload: a class
   * still loaded has other scripts, another module or other compiled data, or its parent's scripts are gone.
   */
  private removedBy(previous: ReadonlyMap<string, readonly LoadedScript[]>, list: readonly LoadedScript[]): ReadonlySet<string> | null {
    if (list.length === 0) return null;
    // `ScriptHost.replaceScripts` reuses the exports of an unchanged module.
    const same = (a: LoadedScript, b: LoadedScript) => a.exports === b.exports && sameScript(a.script, b.script);
    for (const [classId, scripts] of this.loaded) {
      const before = previous.get(classId);
      if (before) {
        if (before.length !== scripts.length || !scripts.every((entry, index) => same(before[index]!, entry))) return null;
        continue;
      }
      // A class that comes back after its removal may still have instances (a created object's, a Behaviour Tree
      // node's on its actor).
      const retired = this.retired.get(classId);
      if (retired && (retired.length !== scripts.length || !scripts.every((entry, index) => sameScript(retired[index]!, entry.script)))) return null;
    }
    const removed = new Set<string>();
    for (const classId of previous.keys()) if (!this.loaded.has(classId)) removed.add(classId);
    for (const entry of list) if (entry.script.parentClassId !== undefined && removed.has(entry.script.parentClassId)) return null;
    for (const classId of removed) this.retired.set(classId, previous.get(classId)!.map((entry) => entry.script));
    for (const classId of this.loaded.keys()) this.retired.delete(classId);
    return removed;
  }

  clear(): void {
    this.replace([]);
    this.stack.length = 0;
  }

  /**
   * The collector's root source for instances that keep their fields themselves: visits what each public field holds
   * and empties one that holds a destroyed object. Drops the instances of objects destroyed since.
   */
  visitOwnFields(visit: (value: unknown) => void): void {
    const visitFields = ({ instance, ownFields = [] }: CodeInstance) => {
      for (const field of ownFields) {
        const value = instance[field];
        if (value instanceof EngineObject && value.destroyed) instance[field] = null;
        else visit(value);
      }
    };
    this.statics.forEach(visitFields);
    for (const [self, byClass] of this.detached) {
      if (self.destroyed) this.detached.delete(self);
      else byClass.forEach(visitFields);
    }
  }

  /** Whether `script` is a compiled Code asset. */
  static isCode(script: Pick<CompiledScript, "code">): boolean {
    return script.code !== undefined;
  }

  /**
   * Runs `method` of the Code instance `call.classId` has for `ctx.self` with copies of `args` (`copyValue`), as the
   * call `ctx` belongs to, and hands the result to the engine as `call.result` says (`deliverCodeResult`).
   */
  invoke(ctx: ScriptContext, method: string, args: readonly unknown[] | null, call: CodeCall): unknown {
    const state = this.instanceForCall(ctx.self, call.classId);
    if (!state) return missingCodeResult(call.result);
    // An entry point runs the Code class's own method: a graph override that replaces it reaches it only through Call
    // Parent, which must not run the override again.
    const fn = state.graphOverridden?.names.has(method) ? state.graphOverridden.codeClass.prototype[method] : state.instance[method];
    if (typeof fn !== "function") return missingCodeResult(call.result);
    const self = ctx.self;
    const passed = args?.map((value) => copyValue(value)) ?? [];
    const result = this.run(ctx, state.instance, () => (fn as (...values: unknown[]) => unknown).apply(state.instance, passed));
    const delivered = deliverCodeResult(ctx, call.result, result);
    // A sync override of an `async` method is waited for too: a value that is not a thenable continues at once.
    if (!call.latent || !isThenable(delivered)) return delivered;
    // Attached now, so a failure is never an unhandled rejection, whoever waits.
    return TickWait.from(delivered).then(undefined, (error: unknown) => {
      // A wait that ended quietly (a destroyed owner, a retriggered Delay) ends the caller as it is.
      if (error instanceof RuntimeContinuationCancelled || (error instanceof Error && error.name === "AbortError")) throw error;
      this.host.reportError?.(error, self);
      throw new RuntimeContinuationCancelled("callFailed");
    });
  }

  /** The Code call running now: the innermost synchronous one, else an `async` method's resumed after an await; null in a constructor. */
  currentCall(): CodeApiCall | null {
    return this.api.save();
  }

  /** 2 while a Code call runs synchronously, 1 while an `async` one runs after an await, else 0 (`CodeMemberResolver`). */
  activity(): 0 | 1 | 2 {
    if (!this.api.save()) return 0;
    return this.stack.length > 0 ? 2 : 1;
  }

  /** The Code class `self` runs (`codeClassOf`), or null for an object of no Code class. */
  codeClassIdOf(self: EngineObject): string | null {
    return this.codeClassOf(self);
  }

  /**
   * Public member `name` of Code class `classId` or a Code ancestor, as other code reaches it on an object of the
   * class: a field (by the variable it is stored as) or a method; null for none (a private, static or engine member).
   */
  codeMember(classId: string, name: string): { kind: "field"; variable: string } | { kind: "method" } | { kind: "dispatcher"; spec: CodeDispatcherSpec } | null {
    for (let current: string | undefined = classId; current !== undefined;) {
      const entry = this.entries.get(current);
      if (!entry) break;
      const field = entry.fields.find((candidate) => candidate.field === name);
      if (field) return { kind: "field", variable: field.variable };
      const dispatcher = entry.dispatchers.find((candidate) => candidate.field === name);
      if (dispatcher) return { kind: "dispatcher", spec: dispatcher.spec };
      if (entry.methods.has(name)) return { kind: "method" };
      current = entry.parentClassId;
    }
    return null;
  }

  /** Makes `self`'s Code instance if it has none yet, as its first call would (field initialisers run). */
  ensureInstance(self: EngineObject): void {
    this.instanceFor(self);
  }

  /**
   * Runs `method` of `ctx.self`'s Code instance with `args` as a call on that object (`this.ctx` is `ctx`), and
   * returns what it returns: another object's Code calling it. Its error is the caller's, as in any JavaScript call.
   */
  callOn(ctx: ScriptContext, method: string, args: readonly unknown[]): unknown {
    const state = ctx.self ? this.instanceFor(ctx.self) : null;
    const fn = state?.instance[method];
    if (!state || typeof fn !== "function") return undefined;
    return this.run(ctx, state.instance, () => (fn as (...values: unknown[]) => unknown).apply(state.instance, args as unknown[]));
  }

  /** The engine members the loaded modules install on the bases. */
  private engineMemberNames = new Set<string>();

  /** `codeClassOf` per class id; every Code Component has its own answer, so it is not here. */
  private codeClassByClass = new Map<string, string | null>();

  /** Per object, its engine members found so far, each read, written and called with an object whose `self` is it. */
  private engineReceivers = new WeakMap<EngineObject, { receiver: { self: EngineObject }; members: Map<string, EngineMemberAccess> }>();

  /**
   * Engine member `name` of `target` (`getActorLocation`, a Movement's `jump`), as a Code class of its kind has it on
   * `this`: a method bound to `target`, or a property's value; `NOT_A_MEMBER` when no loaded Code module installed it on
   * a base `target` is.
   */
  engineMember(target: EngineObject, name: string): unknown {
    const found = this.engineMemberOf(target, name);
    if (!found) return NOT_A_MEMBER;
    return found.get ? found.get.call(found.receiver) : found.method;
  }

  /** Writes engine property `name` of `target`; false when `target` has no such engine member. */
  setEngineMember(target: EngineObject, name: string, value: unknown): boolean {
    const found = this.engineMemberOf(target, name);
    if (!found) return false;
    if (found.set) found.set.call(found.receiver, value);
    else throw new TypeError(`${name} is a method of ${target.classId}; it cannot be assigned.`);
    return true;
  }

  /** `target`'s engine member `name` when an earlier access found it: nothing of its Code or graph class has the name. */
  knownEngineMember(target: EngineObject, name: string): EngineMemberAccess | undefined {
    return this.engineReceivers.get(target)?.members.get(name);
  }

  private engineMemberOf(target: EngineObject, name: string): EngineMemberAccess | null {
    // Only what a module installs: the bases also hold the engine's overridable members (`beginPlay`), never reachable.
    if (!this.engineMemberNames.has(name)) return null;
    let bound = this.engineReceivers.get(target);
    const known = bound?.members.get(name);
    if (known) return known;
    for (const classId of this.host.ancestry(this.codeClassOf(target) ?? target.classId)) {
      const base = this.bases.get(classId);
      const descriptor = base && Object.getOwnPropertyDescriptor(base.prototype, name);
      if (!descriptor) continue;
      if (!bound) this.engineReceivers.set(target, bound = { receiver: { self: target }, members: new Map() });
      const { receiver } = bound;
      const call = descriptor.value as (...args: unknown[]) => unknown;
      const access: EngineMemberAccess = descriptor.get
        ? { receiver, get: descriptor.get, set: descriptor.set }
        : {
            receiver,
            // On a destroyed object the node reports the call; its empty result is no answer, so the call returns nothing.
            method: (...args: unknown[]) => {
              const result = call.apply(receiver, args);
              return target.stateReleased ? undefined : result;
            },
          };
      bound.members.set(name, access);
      return access;
    }
    return null;
  }

  /**
   * Event Tick of a Code instance, read live from it each frame: nothing while its `tickEnabled` is off; with a
   * `tickInterval` (seconds) above 0, the graph Class Tick Interval's schedule (`advanceTickInterval`): `tick` runs on
   * the first frame at or past each interval with the game time since the last one, an Actor's first tick spread by
   * its spawn order (`tickIntervalPhase`) as a graph Actor's is. Both are the engine base's properties
   * (`engineBase`), which the constructor or any method may change; a change applies from the next frame.
   */
  tick(ctx: ScriptContext): unknown {
    const self = ctx.self;
    if (!self) return undefined;
    const state = this.instanceFor(self);
    if (!state) return undefined;
    const { instance } = state;
    if (instance.tickEnabled === false) return undefined;
    const interval = typeof instance.tickInterval === "number" && instance.tickInterval > 0 ? instance.tickInterval : 0;
    let deltaSeconds = ctx.deltaSeconds;
    if (interval > 0) {
      deltaSeconds = advanceTickInterval(state, interval, self instanceof Actor ? tickIntervalPhase(self.spawnOrder) : 0, deltaSeconds);
      if (deltaSeconds < 0) return undefined;
    } else if (state.tickIntervalScheduled !== 0) {
      clearTickInterval(state);
    }
    const fn = instance.tick;
    if (typeof fn !== "function") return undefined;
    return this.run(ctx, instance, () => (fn as (delta: number) => unknown).call(instance, deltaSeconds));
  }

  /**
   * `CodeApiScope.delegate`: the delegate running `fn` later on `call`'s object, as a call on its instance (`this` that
   * instance, so a method passed as `this.fire` keeps it). One per function and instance, so the same function is the
   * same event (a timer set again for it restarts). A call with no object (a Debug Command, a Function Library) cannot
   * pass one.
   */
  private delegate(call: CodeApiCall, fn: (...values: unknown[]) => unknown, label: string): EventDelegate {
    const self = call.ctx.self;
    if (!self) {
      const className = this.bindings.get(call.instance)?.className ?? "this class";
      throw new Error(`${label}: only a class with an object can pass a function as an Event, and ${className} has none.`);
    }
    const instance = call.instance;
    let byFunction = this.delegates.get(instance);
    if (!byFunction) this.delegates.set(instance, byFunction = new WeakMap());
    const existing = byFunction.get(fn);
    if (existing && existing.object === self) return existing;
    const generation = this.generation;
    const created = new EventDelegate(self, `code:${this.nextDelegate++}`, "code", [], {
      run: (values, ctx) => this.run(ctx, instance, () => fn.apply(instance, values.map((value) => copyValue(value)))),
      live: () => this.generation === generation,
    });
    byFunction.set(fn, created);
    return created;
  }

  private run(ctx: ScriptContext, instance: object, call: () => unknown): unknown {
    this.stack.push({ ctx, instance });
    let result: unknown;
    try {
      result = call();
    } finally {
      this.stack.pop();
    }
    // The host keeps a context whose call returned a thenable for that call alone, so an `async`
    // method reads it through `this.ctx` until it settles.
    if (isThenable(result)) {
      const running = this.asyncContexts.get(instance) ?? [];
      running.push(ctx);
      this.asyncContexts.set(instance, running);
      const done = () => {
        const index = running.lastIndexOf(ctx);
        if (index >= 0) running.splice(index, 1);
      };
      result.then(done, done);
    }
    return result;
  }

  /** The context `this.ctx` reads for `instance`: the innermost call on it, else its newest `async` method's. */
  private contextFor(instance: object, className: string): ScriptContext {
    for (let index = this.stack.length - 1; index >= 0; index--) {
      const entry = this.stack[index]!;
      if (entry.instance === instance) return entry.ctx;
    }
    const running = this.asyncContexts.get(instance);
    if (running && running.length > 0) return running[running.length - 1]!;
    throw new Error(`${className}: this.ctx is only available while one of its methods runs (beginPlay, tick, a function a graph calls, …). Most often an async method was started without await, or a setTimeout or promise callback ran after the method returned: await or return the async call, and use Engine.Timers for later work.`);
  }

  /**
   * The instance a call of class `classId`'s entry point runs on: `self`'s own (its nearest Code class, so a child's
   * override runs) when `self` is of that class; else `classId`'s instance for `self` (a Behaviour Tree node on its
   * actor), or its one instance for calls with no object.
   */
  private instanceForCall(self: EngineObject | null, classId: string): CodeInstance | null {
    if (self) {
      const own = this.codeClassOf(self);
      if (own && (own === classId || this.host.ancestry(own).includes(classId))) return this.instanceFor(self);
    }
    if (!this.entries.has(classId)) return null;
    if (!self) {
      let state = this.statics.get(classId);
      if (!state) this.statics.set(classId, state = this.construct(null, classId));
      return state;
    }
    let byClass = this.detached.get(self);
    if (!byClass) this.detached.set(self, byClass = new Map());
    let state = byClass.get(classId);
    if (!state) byClass.set(classId, state = this.construct(self, classId));
    return state;
  }

  /**
   * A new instance of `classId` bound to `self` that keeps its fields itself (no variable store of its own class):
   * each declared field starts at its class default.
   */
  private construct(self: EngineObject | null, classId: string): CodeInstance {
    const Class = this.build(classId, new Set());
    const className = this.entries.get(classId)!.className;
    const previous = this.constructing;
    this.constructing = { self, className };
    let instance: Record<string, unknown>;
    try {
      instance = new Class();
    } finally {
      this.constructing = previous;
    }
    const ownFields: string[] = [];
    for (let current: string | undefined = classId; current !== undefined;) {
      const entry = this.entries.get(current);
      if (!entry) break;
      for (const { field } of entry.fields) ownFields.push(field);
      for (const [field, value] of entry.defaults) {
        if (!Object.hasOwn(instance, field)) continue;
        instance[field] = structuredClone(value);
      }
      current = entry.parentClassId;
    }
    if (self) this.installDispatchers(instance, self, classId);
    return { ...codeInstance(instance, className), ownFields };
  }

  /** The Code class `self` runs: a Code Component's bound class, else the nearest Code class in its lineage. */
  private codeClassOf(self: EngineObject): string | null {
    if (self.classId === CODE_COMPONENT_CLASS_ID) {
      const bound = self.getVariable(CODE_COMPONENT_CLASS_PROPERTY);
      return typeof bound === "string" && this.entries.has(bound) ? bound : null;
    }
    const known = this.codeClassByClass.get(self.classId);
    if (known !== undefined) return known;
    const nearest = this.host.ancestry(self.classId).find((classId) => this.entries.has(classId)) ?? null;
    this.codeClassByClass.set(self.classId, nearest);
    return nearest;
  }

  private instanceFor(self: EngineObject): CodeInstance | null {
    const existing = this.instances.get(self);
    if (existing) return existing;
    const classId = this.codeClassOf(self);
    if (!classId) return null;
    const graphChild = self.classId !== classId && self.classId !== CODE_COMPONENT_CLASS_ID ? this.graphChildClass(self.classId, classId) : null;
    const Class = graphChild?.Class ?? this.build(classId, new Set());
    const previous = this.constructing;
    this.constructing = { self, className: this.entries.get(classId)!.className };
    let instance: Record<string, unknown>;
    try {
      instance = new Class();
    } finally {
      this.constructing = previous;
    }
    this.backFields(instance, self, classId);
    this.installDispatchers(instance, self, classId);
    const state = codeInstance(instance, this.entries.get(classId)!.className, graphChild ? { codeClass: graphChild.codeClass, names: graphChild.names } : undefined);
    this.instances.set(self, state);
    return state;
  }

  /**
   * Replaces each declared field of the class and its Code ancestors with an accessor over `self`'s
   * variable of the same member. A value the object already holds (the asset's default, an
   * Inspector override, a value written before the reload) wins over the field's initialiser, which may give every
   * object one value (a constant of the module). An array, Map or plain object read is the variable's own (`ownValue`),
   * so changing it in place changes the variable and nothing else.
   */
  private backFields(instance: Record<string, unknown>, self: EngineObject, classId: string): void {
    for (let current: string | undefined = classId; current !== undefined;) {
      const entry = this.entries.get(current);
      if (!entry) break;
      for (const { field, variable } of entry.fields) {
        if (Object.getOwnPropertyDescriptor(instance, field)?.get) continue;
        const initialised = Object.prototype.hasOwnProperty.call(instance, field);
        const value = initialised ? instance[field] : undefined;
        if (initialised) delete instance[field];
        const key = classVariableKey(variable);
        const store = (next: unknown) => self.setVariable(key, next);
        const set = (next: unknown) => {
          if (next !== self.getVariable(key)) noteStored(self, next);
          store(next);
        };
        if (initialised && !self.variables.has(key)) store(value);
        Object.defineProperty(instance, field, {
          configurable: true,
          enumerable: true,
          get: () => ownValue(self, self.getVariable(key), store),
          set,
        });
      }
      current = entry.parentClassId;
    }
  }

  /**
   * Replaces each Event Dispatcher field of the class and its Code ancestors (`new EventDispatcher<[…]>()`, which made a
   * placeholder) with `self`'s handle of that dispatcher, read-only: a dispatcher is the object's, never a value to set.
   */
  private installDispatchers(instance: Record<string, unknown>, self: EngineObject, classId: string): void {
    for (let current: string | undefined = classId; current !== undefined;) {
      const entry = this.entries.get(current);
      if (!entry) break;
      for (const { field, spec } of entry.dispatchers) {
        if (Object.getOwnPropertyDescriptor(instance, field)?.get) continue;
        const handle = this.dispatchers.handle(self, spec);
        Object.defineProperty(instance, field, {
          configurable: true,
          enumerable: true,
          get: () => handle,
          set: () => { throw new TypeError(`${field} is an Event Dispatcher; it cannot be assigned.`); },
        });
      }
      current = entry.parentClassId;
    }
  }

  /**
   * The class an object of graph Class `classId` runs, whose nearest Code class is `codeClassId`: that Code class
   * extended with each method its graph Classes override (`graphOverrides`), so the Code's own `this.<method>()` and
   * other code's calls run the graph's override, as a JavaScript child's would, and with each component the Class has
   * whose name is no member of the Code class (`this.movement`); null when it has neither.
   */
  private graphChildClass(classId: string, codeClassId: string): { Class: CodeClass; codeClass: CodeClass; names: ReadonlySet<string> } | null {
    if (this.graphChildClasses.has(classId)) return this.graphChildClasses.get(classId)!;
    const overrides = this.host.graphOverrides?.(classId, codeClassId) ?? new Map<string, never>();
    const components = this.host.componentMembers?.(classId) ?? [];
    let built: { Class: CodeClass; codeClass: CodeClass; names: ReadonlySet<string> } | null = null;
    if (overrides.size > 0 || components.length > 0) {
      const codeClass = this.build(codeClassId, new Set());
      const Class = { [classId]: class extends codeClass {} }[classId] as unknown as CodeClass;
      for (const [name, run] of overrides) {
        const method = function (this: { self: EngineObject | null }, ...args: unknown[]): unknown {
          return run(this.self!, args);
        };
        Object.defineProperty(method, "name", { value: name });
        Object.defineProperty(Class.prototype, name, { value: method, writable: true, configurable: true });
      }
      for (const { name, componentId } of components) {
        if (name in Class.prototype) continue;
        Object.defineProperty(Class.prototype, name, {
          configurable: true,
          get(this: { self: EngineObject | null; ctx: ScriptContext }) { return this.ctx.getComponentById(this.self, componentId); },
          set() { throw new TypeError(`${name} is a component of ${classId}; it cannot be assigned.`); },
        });
      }
      built = { Class, codeClass, names: new Set(overrides.keys()) };
    }
    this.graphChildClasses.set(classId, built);
    return built;
  }

  /** The class of `classId`, its Code parent built first; engine parents are the table's base classes. */
  private build(classId: string, building: Set<string>): CodeClass {
    const built = this.classes.get(classId);
    if (built) return built;
    const entry = this.entries.get(classId)!;
    if (building.has(classId)) throw new Error(`${entry.className}: its Code parents extend each other in a cycle.`);
    building.add(classId);
    const parent = this.entries.has(entry.parentClassId)
      ? this.build(entry.parentClassId, building)
      : this.engineBase(entry.parentClassId);
    const Class = entry.define(parent, this.api);
    if (typeof Class !== "function" || !(Class.prototype instanceof parent)) {
      throw new Error(`${entry.className}: its default export is not a class that extends ${entry.parentClassId}.`);
    }
    this.classes.set(classId, Class as CodeClass);
    this.classIds.set(Class, classId);
    return Class as CodeClass;
  }

  /**
   * The base class a Code class of an engine parent extends: one method per member the engine base gives its
   * classes (`codeBaseMembersFor`), each doing what the engine does with no override (`fallback`: nothing, a
   * value, or an input passed through), so `super.<member>()` is always valid; and the root's `this.self`,
   * `this.owner`, `this.ctx` and conveniences. One per engine class id, made on first use.
   */
  engineBase(engineClassId: string): CodeClass {
    let base = this.bases.get(engineClassId);
    if (base) return base;
    const Root = this.root();
    base = { [engineClassId]: class extends Root {} }[engineClassId] as unknown as CodeClass;
    this.classIds.set(base, engineClassId);
    // An engine component's holds the members Code reaches on a reference; no Code class extends it, so nothing more.
    if (codeReferenceBasesOf([engineClassId]).length > 0) {
      this.bases.set(engineClassId, base);
      return base;
    }
    const members = codeBaseMembersFor(engineClassId).members;
    // A base that ticks has `tickEnabled` (on) and `tickInterval` (seconds; 0: every frame), read by `tick` each frame.
    if (members.some((member) => member.eventType === CODE_TICK_EVENT_TYPE)) defineTickProperties(base.prototype);
    if (codeBaseTicksOnPause(engineClassId)) defineTickOnPause(base.prototype);
    if (codeBaseBeginsOnLoad(engineClassId)) defineBeginPlayOnLoad(base.prototype);
    for (const member of members) {
      const fallback = member.fallback;
      const method = fallback === undefined
        ? function (): void {}
        : "input" in fallback
          ? function (...args: unknown[]): unknown { return args[fallback.input]; }
          : function (): unknown { return structuredClone(fallback.value); };
      Object.defineProperty(method, "name", { value: member.name });
      Object.defineProperty(base.prototype, member.name, { value: method, writable: true, configurable: true });
    }
    // The dispatchers the engine declares on the base (a default actor's forwarded component events): `this.<name>`.
    const dispatchers = this.dispatchers;
    for (const classId of engineClassAncestry(engineClassId)) {
      for (const declared of engineScriptApiFor(classId)?.dispatchers ?? []) {
        const name = camelCaseName(declared.name);
        if (name in base.prototype) continue;
        const spec = engineDispatcherSpec(declared);
        Object.defineProperty(base.prototype, name, {
          configurable: true,
          get(this: { self: EngineObject | null }) { return this.self ? dispatchers.handle(this.self, spec) : undefined; },
        });
      }
    }
    this.bases.set(engineClassId, base);
    return base;
  }

  private rootClass: CodeClass | null = null;

  private root(): CodeClass {
    if (this.rootClass) return this.rootClass;
    // What the base class reads from this table; arrows keep the table's own `this`.
    const table = {
      constructing: () => this.constructing,
      contextFor: (instance: object, className: string) => this.contextFor(instance, className),
    };
    const instances = this.bindings;
    class HapticCodeObject {
      constructor() {
        const binding = table.constructing();
        if (!binding) throw new Error("A Code class is created by Haptic for its object; it cannot be constructed with new.");
        instances.set(this, binding);
      }
      /** The engine object this instance runs on: the actor, component, Game Instance or object; null for a class called with none. */
      get self(): EngineObject | null {
        return instances.get(this)!.self;
      }
      /** A component's actor; null for any other object. */
      get owner(): Actor | null {
        const self = instances.get(this)!.self;
        return self instanceof ActorComponent ? self.owner : null;
      }
      /** The script API of the call in progress. */
      get ctx(): ScriptContext {
        return table.contextFor(this, instances.get(this)!.className);
      }
      /** Seconds the current tick covers. */
      get deltaSeconds(): number {
        return this.ctx.deltaSeconds;
      }
      /** Writes the values to the Output Log, as Log does. */
      log(...values: unknown[]): void {
        const ctx = this.ctx;
        ctx.log("log", "Code", values.map((value) => typeof value === "string" ? value : ctx.formatValue(value)).join(" "));
      }
      /** Shows the value on screen for `duration` seconds, as Print does. */
      print(value: unknown, duration = 2): void {
        const ctx = this.ctx;
        ctx.print(typeof value === "string" ? value : ctx.formatValue(value), "", Number(duration) || 0, { x: 0.3, y: 0.7, z: 1, w: 1 });
      }
      /** Destroys the actor: `this.self`, or a component's owner. */
      destroy(): void {
        const self = instances.get(this)!.self;
        this.ctx.destroyActor(self instanceof ActorComponent ? self.owner : self);
      }
    }
    this.rootClass = HapticCodeObject as unknown as CodeClass;
    return this.rootClass;
  }
}
