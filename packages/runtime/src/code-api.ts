import type { InfiniteLoopCounter } from "@haptic/debugger";
import type { ScriptContext } from "./script-context-types";
import { CodeEventDispatcherDeclaration } from "./code-dispatchers";
import { LatentCallAborted } from "./simulation-waits";

/**
 * What a compiled Code asset's node API functions (`Engine.<Namespace>.<function>`, the engine
 * additions on `Math`) reach the call in progress through. The module receives it as the second
 * argument of `__define` and binds each function to it; generated code only calls these members.
 */
export interface CodeApiScope {
  /** The context of the Code call in progress; throws outside one. */
  ctx(): ScriptContext;
  /** Before an `await` in Code: the call the code runs in, or null. */
  save(): CodeApiCall | null;
  /**
   * Last thing before an `await` suspends (after its operand): the code lets go of its call. `waits` counts the
   * `await`s this run of the function reached before: at the first (0) the code that called the function goes on next,
   * in the same call, so it keeps it. Returns `value`.
   */
  leave<T>(value: T, waits: number): T;
  /** First thing after an `await` resumes: the code runs in `saved` again until it returns or waits. */
  resume<T>(saved: CodeApiCall | null, value: T): T;
  /** A latent node function's wait as a Promise, so code can `await` it or chain on it. */
  wait(thenable: PromiseLike<unknown>): Promise<unknown>;
  /**
   * `wait` for a node function that can end without its node running an exec output (`NodeApiFunction.mayNotComplete`:
   * a tween whose own object is gone): its function settles with `true` when the node ran one. Otherwise the Promise rejects
   * with `LatentCallAborted`, so the code awaiting it stops there, quietly, as the graph stops at the node.
   */
  waitCompleted(thenable: PromiseLike<unknown>): Promise<void>;
  /**
   * First thing in every iteration of every loop in a Code module (`while`, `do`, `for`, `for…in`, `for…of`): the
   * infinite-loop guard a graph's loop runs (`loopCheck` in the graph compiler), on the same per-tick counter. One
   * increment and compare; past Loop Count the host's check throws `InfiniteLoopError`, reported where the stack
   * shows (the Code asset and line).
   */
  loop(): void;
  /**
   * `Engine.GlobalEvents.bind`: `handler` receives Global Event `guid` (its arguments keyed by field id) as a call on
   * the object of the call in progress. Returns the unbind, or null when that call has no object.
   */
  bindGlobalEvent(guid: string, handler: (args: Record<string, unknown>) => unknown): (() => void) | null;
  /**
   * A function code passes where a node takes an Event (`label` names the engine function, for errors): the delegate
   * that runs it later as a call on the object of the call in progress, `this` that call's instance, with the event's
   * values as its arguments. One delegate per function and instance, so passing the same function again is the same
   * event. `null` and `undefined` pass through (the node reports them as it reports an unwired Event); anything else
   * that is not a function, or a call with no object, throws.
   */
  delegate(value: unknown, label: string): unknown;
  /**
   * The `Engine.Input` bindings: `listener` runs every tick for the object of the call in progress, in its input phase
   * (where a graph Class's input events run), as a call on that object with the tick's context. Returns the unbind, or
   * null when that call has no object.
   */
  bindInput(listener: (ctx: ScriptContext) => unknown): (() => void) | null;
  /** The shared base class of engine base `classId`, whose prototype holds the engine members Code calls on `this`. */
  engineBase(classId: string): abstract new () => object;
  /**
   * A class code passes to an engine function: the class id a class pin holds, also for a JavaScript class (the name of
   * the code's own class or its Parent), and for each of an array's. Anything else is as it is.
   */
  classValue(value: unknown): unknown;
  /** Function Library `classId` as a value in Code: an object of its functions by camelCase name (`ScriptHost`). */
  library(classId: string): unknown;
  /**
   * What `new EventDispatcher<[…]>()` makes in a field initialiser: a placeholder the class table replaces with the
   * object's dispatcher (`CodeClassTable`), so the module binds `EventDispatcher` to it.
   */
  readonly EventDispatcher: typeof CodeEventDispatcherDeclaration;
}

/** A Code call: its context and the instance it runs on. */
export interface CodeApiCall {
  ctx: ScriptContext;
  instance: object;
}

/** What the scope reads from the Code class table that owns it. */
export interface CodeApiCalls {
  /** The Code calls running synchronously, innermost last. */
  readonly stack: readonly CodeApiCall[];
  /** Whether `call` is an `async` Code call that has not finished (the host keeps its context). */
  running(call: CodeApiCall): boolean;
  /** Binds `handler` for `call`'s object; null when it has none. */
  bindGlobalEvent?(call: CodeApiCall, guid: string, handler: (args: Record<string, unknown>) => unknown): (() => void) | null;
  /** The delegate running `fn` on `call`'s instance (`CodeApiScope.delegate`); throws when the call has no object. */
  delegate?(call: CodeApiCall, fn: (...values: unknown[]) => unknown, label: string): unknown;
  /** Binds `listener` to `call`'s object's input phase; null when it has none. */
  bindInput?(call: CodeApiCall, listener: (ctx: ScriptContext) => unknown): (() => void) | null;
  /** The table's base class for an engine class (`CodeClassTable.engineBase`). */
  engineBase?(classId: string): abstract new () => object;
  /** The class id of a class the table built or gives as a base; undefined for any other function. */
  classIdOf?(value: object): string | undefined;
  /** Function Library `classId`'s functions (`CodeApiScope.library`). */
  library?(classId: string): unknown;
  /**
   * Whether a Code instance is being constructed. A constructor runs before its object's first call, so it has no
   * call of its own even when another object's call is on the stack (a spawn that makes the instance).
   */
  constructing?(): boolean;
  /** The host's loop-guard counter (`ScriptHostServices.loopGuard`), read once; none in a host without the guard. */
  readonly loopCounter?: InfiniteLoopCounter;
  /** The host's loop-guard check (`ScriptHostServices.checkInfiniteLoop`): counts once more and throws past the limit. */
  readonly checkInfiniteLoop?: () => void;
}

export const CODE_API_OUTSIDE_CALL =
  "Engine functions are only available while a Code method runs (beginPlay, tick, a function a graph calls, …), and after an await in one.";

/**
 * The scope of one `CodeClassTable`. A synchronous call is the innermost one on the table's stack,
 * as for `this.ctx`. An `async` method has none once it awaits, and its object is unknown to a
 * function called as `Engine.Actor.…`, so the compiler rewrites each `await x` in a Code module into
 * `resume(save(), await leave(x, waits))`: the call the code ran in before it waited is the one it continues in, for as long as that call is still running (its context is kept until it
 * settles), also past the calls it makes to functions that wait. The restored call ends at the code's next `await` (`leave`) or, after its last one, at the
 * end of the microtask it resumed in, so a promise callback has none and calling the API from it throws,
 * as `this.ctx` does; only a callback the engine runs right after a method's last part, in that same
 * microtask turn, still sees that call.
 */
export function createCodeApiScope(calls: CodeApiCalls): CodeApiScope {
  // As a graph's inline guard reads `ctx.loopGuard` and calls `ctx.checkInfiniteLoop` (`loopCheck`).
  const counter = calls.loopCounter;
  const checkInfiniteLoop = calls.checkInfiniteLoop;
  let resumed: CodeApiCall | null = null;
  let clearQueued = false;
  const clear = () => {
    resumed = null;
    clearQueued = false;
  };
  const current = (): CodeApiCall | null => {
    if (calls.constructing?.()) return null;
    const innermost = calls.stack[calls.stack.length - 1];
    if (innermost) return innermost;
    return resumed && calls.running(resumed) ? resumed : null;
  };
  return {
    ctx() {
      const call = current();
      if (!call) throw new Error(CODE_API_OUTSIDE_CALL);
      return call.ctx;
    },
    save: current,
    leave(value, waits) {
      if (waits > 0) resumed = null;
      return value;
    },
    resume(saved, value) {
      resumed = saved;
      if (!clearQueued) {
        clearQueued = true;
        queueMicrotask(clear);
      }
      return value;
    },
    bindGlobalEvent(guid, handler) {
      const call = current();
      if (!call) throw new Error(CODE_API_OUTSIDE_CALL);
      return calls.bindGlobalEvent?.(call, guid, handler) ?? null;
    },
    delegate(value, label) {
      if (value === null || value === undefined) return null;
      if (typeof value !== "function") throw new TypeError(`${label}: its event is a function, not ${typeof value}.`);
      const call = current();
      if (!call) throw new Error(CODE_API_OUTSIDE_CALL);
      if (!calls.delegate) throw new Error("This script host cannot run functions passed as events.");
      return calls.delegate(call, value as (...values: unknown[]) => unknown, label);
    },
    bindInput(listener) {
      const call = current();
      if (!call) throw new Error(CODE_API_OUTSIDE_CALL);
      return calls.bindInput?.(call, listener) ?? null;
    },
    engineBase(classId) {
      if (!calls.engineBase) throw new Error("This script host has no engine base classes.");
      return calls.engineBase(classId);
    },
    classValue(value) {
      if (typeof value === "function") return calls.classIdOf?.(value) ?? value;
      return Array.isArray(value) && value.some((entry) => typeof entry === "function") ? value.map((entry) => this.classValue(entry)) : value;
    },
    library(classId) {
      if (!calls.library) throw new Error("This script host has no Function Libraries.");
      return calls.library(classId);
    },
    EventDispatcher: CodeEventDispatcherDeclaration,
    wait(thenable) {
      return new Promise((resolve, reject) => {
        thenable.then(resolve, reject);
      });
    },
    waitCompleted(thenable) {
      const completed = new Promise<void>((resolve, reject) => {
        thenable.then((ran) => {
          if (ran === true) resolve();
          else reject(new LatentCallAborted("The engine function was cancelled before it completed."));
        }, reject);
      });
      // A cancel is no failure: code that awaits it stops there (the host ends an aborted call quietly), and one that
      // never awaits it (a tween started and left to run) hears nothing.
      void completed.catch(() => undefined);
      return completed;
    },
    loop() {
      if (counter === undefined || ++counter.n > counter.max) checkInfiniteLoop?.();
    },
  };
}
