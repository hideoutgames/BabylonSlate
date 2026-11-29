import { CODE_COMPONENT_CLASS_ID, CODE_COMPONENT_CLASS_PROPERTY } from "@haptic/core";
import { ActorComponent, type Actor, type EngineObject } from "@haptic/object-model";
import type { CompiledScript, LoadedScript, ScriptContext } from "./script-context-types";
import { advanceTickInterval, type TickIntervalSchedule } from "./tick-interval";
import { isThenable } from "./tick-wait";

/**
 * The export of a compiled Code asset that defines its class: `__define(Parent)` returns the
 * class the asset's source declares, extending `Parent`.
 */
export const CODE_DEFINE_EXPORT = "__define";

/** The Return Value key of a Code method called from a graph. */
export const CODE_RETURN_VALUE = "Return Value";

type CodeDefine = (parent: abstract new () => object) => unknown;
type CodeClass = new () => Record<string, unknown>;

type CodeEntry = {
  classId: string;
  parentClassId: string;
  className: string;
  define: CodeDefine;
  fields: ReadonlyArray<{ field: string; variable: string }>;
};

/** What the table reads from its `ScriptHost`. */
export interface CodeClassHost {
  /** `classId` and its ancestors, nearest first. */
  ancestry(classId: string): readonly string[];
}

/** The per-object state of a Code instance: the instance and its Tick Interval schedule. */
type CodeInstance = TickIntervalSchedule & { instance: Record<string, unknown>; className: string };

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
  private instances = new WeakMap<EngineObject, CodeInstance>();
  private readonly bases = new Map<string, CodeClass>();
  private readonly stack: ScriptContext[] = [];
  /** Contexts of `async` methods still running, per object, newest last. */
  private asyncContexts = new WeakMap<EngineObject, ScriptContext[]>();
  /** The object an instance is being constructed for, which the base constructor binds. */
  private constructing: EngineObject | null = null;
  private readonly host: CodeClassHost;

  constructor(host: CodeClassHost) {
    this.host = host;
  }

  /**
   * The Code classes of a loaded union. Built classes and instances are dropped, so after a reload
   * every object makes a new instance of its new class on its next call; its fields keep their
   * values, which live in the object's variables.
   */
  replace(loaded: Iterable<LoadedScript>): void {
    const entries = new Map<string, CodeEntry>();
    for (const { script, exports } of loaded) {
      const define = exports[CODE_DEFINE_EXPORT];
      if (!script.code || typeof define !== "function") continue;
      entries.set(script.classId, {
        classId: script.classId,
        parentClassId: script.parentClassId ?? "Object",
        className: script.className?.trim() || script.classId,
        define: define as CodeDefine,
        fields: script.code.fields,
      });
    }
    this.entries = entries;
    this.classes = new Map();
    this.instances = new WeakMap();
    this.asyncContexts = new WeakMap();
  }

  clear(): void {
    this.replace([]);
    this.stack.length = 0;
  }

  /** Whether `script` is a compiled Code asset. */
  static isCode(script: Pick<CompiledScript, "code">): boolean {
    return script.code !== undefined;
  }

  /**
   * Runs `method` of `ctx.self`'s Code instance with `args`, as the call `ctx` belongs to. With
   * `returnKey` (a method a graph calls) the result is `{ [returnKey]: value }`, or a thenable of it.
   */
  invoke(ctx: ScriptContext, method: string, args: readonly unknown[] | null, returnKey?: string): unknown {
    const self = ctx.self;
    if (!self) return returnKey ? {} : undefined;
    const state = this.instanceFor(self);
    if (!state) return returnKey ? {} : undefined;
    const fn = state.instance[method];
    if (typeof fn !== "function") return returnKey ? {} : undefined;
    const result = this.run(ctx, self, () => (fn as (...values: unknown[]) => unknown).apply(state.instance, args ? [...args] : []));
    if (!returnKey) return result;
    return isThenable(result)
      ? { then: (resolve: (value: unknown) => unknown, reject?: (error: unknown) => unknown) =>
          result.then((value) => resolve({ [returnKey]: value }), reject) }
      : { [returnKey]: result };
  }

  /**
   * Event Tick of a Code instance. `interval` > 0 (Tick Interval on a class that is not an Actor,
   * whose interval the host already applies) runs `tick` on the first frame at or past each interval
   * (`advanceTickInterval`) with the game time since the last one.
   */
  tick(ctx: ScriptContext, interval: number): unknown {
    const self = ctx.self;
    if (!self) return undefined;
    const state = this.instanceFor(self);
    if (!state) return undefined;
    let deltaSeconds = ctx.deltaSeconds;
    if (interval > 0) {
      // Phase 0: the first tick comes once one whole interval has passed.
      deltaSeconds = advanceTickInterval(state, interval, 0, deltaSeconds);
      if (deltaSeconds < 0) return undefined;
    }
    const fn = state.instance.tick;
    if (typeof fn !== "function") return undefined;
    return this.run(ctx, self, () => (fn as (delta: number) => unknown).call(state.instance, deltaSeconds));
  }

  private run(ctx: ScriptContext, self: EngineObject, call: () => unknown): unknown {
    this.stack.push(ctx);
    let result: unknown;
    try {
      result = call();
    } finally {
      this.stack.pop();
    }
    // The host keeps a context whose call returned a thenable for that call alone, so an `async`
    // method reads it through `this.ctx` until it settles.
    if (isThenable(result)) {
      const running = this.asyncContexts.get(self) ?? [];
      running.push(ctx);
      this.asyncContexts.set(self, running);
      const done = () => {
        const index = running.lastIndexOf(ctx);
        if (index >= 0) running.splice(index, 1);
      };
      result.then(done, done);
    }
    return result;
  }

  /** The context `this.ctx` reads for `self`: the innermost call on it, else its newest `async` method's. */
  private contextFor(self: EngineObject, className: string): ScriptContext {
    for (let index = this.stack.length - 1; index >= 0; index--) {
      const ctx = this.stack[index]!;
      if (ctx.self === self) return ctx;
    }
    const running = this.asyncContexts.get(self);
    if (running && running.length > 0) return running[running.length - 1]!;
    throw new Error(`${className}: this.ctx is only available while one of its methods runs (beginPlay, tick, a function a graph calls, …).`);
  }

  /** The Code class `self` runs: a Code Component's bound class, else the nearest Code class in its lineage. */
  private codeClassOf(self: EngineObject): string | null {
    if (self.classId === CODE_COMPONENT_CLASS_ID) {
      const bound = self.getVariable(CODE_COMPONENT_CLASS_PROPERTY);
      return typeof bound === "string" && this.entries.has(bound) ? bound : null;
    }
    for (const classId of this.host.ancestry(self.classId)) {
      if (this.entries.has(classId)) return classId;
    }
    return null;
  }

  private instanceFor(self: EngineObject): CodeInstance | null {
    const existing = this.instances.get(self);
    if (existing) return existing;
    const classId = this.codeClassOf(self);
    if (!classId) return null;
    const Class = this.build(classId, new Set());
    const previous = this.constructing;
    this.constructing = self;
    let instance: Record<string, unknown>;
    try {
      instance = new Class();
    } finally {
      this.constructing = previous;
    }
    this.backFields(instance, self, classId);
    const state: CodeInstance = { instance, tickIntervalElapsed: 0, tickIntervalRemaining: 0, tickIntervalScheduled: 0, className: this.entries.get(classId)!.className };
    this.instances.set(self, state);
    return state;
  }

  /**
   * Replaces each declared field of the class and its Code ancestors with an accessor over `self`'s
   * variable of the same member. A value the object already holds (the asset's default, an
   * Inspector override, a value written before the reload) wins over the field's initialiser.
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
        if (initialised && !self.variables.has(variable)) self.setVariable(variable, value);
        Object.defineProperty(instance, field, {
          configurable: true,
          enumerable: true,
          get: () => self.getVariable(variable),
          set: (next: unknown) => self.setVariable(variable, next),
        });
      }
      current = entry.parentClassId;
    }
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
    const Class = entry.define(parent);
    if (typeof Class !== "function" || !(Class.prototype instanceof parent)) {
      throw new Error(`${entry.className}: its default export is not a class that extends ${entry.parentClassId}.`);
    }
    this.classes.set(classId, Class as CodeClass);
    return Class as CodeClass;
  }

  /**
   * The base class a Code class of an engine parent extends: no-op lifecycle methods, so
   * `super.beginPlay()` is always valid, `this.self`, `this.owner`, `this.ctx` and a few
   * conveniences, each one call on the context. One per engine class id, made on first use.
   */
  engineBase(engineClassId: string): CodeClass {
    let base = this.bases.get(engineClassId);
    if (base) return base;
    const Root = this.root();
    base = { [engineClassId]: class extends Root {} }[engineClassId] as unknown as CodeClass;
    this.bases.set(engineClassId, base);
    return base;
  }

  private rootClass: CodeClass | null = null;

  private root(): CodeClass {
    if (this.rootClass) return this.rootClass;
    // What the base class reads from this table; arrows keep the table's own `this`.
    const table = {
      constructing: () => this.constructing,
      className: (self: EngineObject) => this.codeClassNameFor(self),
      contextFor: (self: EngineObject, className: string) => this.contextFor(self, className),
    };
    const instances = new WeakMap<object, { self: EngineObject; className: string }>();
    class HapticCodeObject {
      constructor() {
        const self = table.constructing();
        if (!self) throw new Error("A Code class is created by Haptic for its object; it cannot be constructed with new.");
        instances.set(this, { self, className: table.className(self) });
      }
      /** The engine object this instance runs on: the actor, component, Game Instance or object. */
      get self(): EngineObject {
        return instances.get(this)!.self;
      }
      /** A component's actor; null for any other object. */
      get owner(): Actor | null {
        const self = instances.get(this)!.self;
        return self instanceof ActorComponent ? self.owner : null;
      }
      /** The script API of the call in progress. */
      get ctx(): ScriptContext {
        const state = instances.get(this)!;
        return table.contextFor(state.self, state.className);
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
      beginPlay(): void {}
      tick(deltaSeconds: number): void {
        void deltaSeconds;
      }
      destroyed(): void {}
      init(): void {}
      end(): void {}
    }
    this.rootClass = HapticCodeObject as unknown as CodeClass;
    return this.rootClass;
  }

  private codeClassNameFor(self: EngineObject): string {
    const classId = this.codeClassOf(self);
    return (classId ? this.entries.get(classId)?.className : undefined) ?? self.classId;
  }
}
