import { EVENT_DELEGATE_BRAND } from "@haptic/core";
import { EngineObject } from "@haptic/object-model";
import type { ScriptContext } from "./script-context-types";

const NO_ARGS: Record<string, unknown> = Object.freeze(Object.create(null) as Record<string, unknown>);

/** What a Code function delegate runs: the function, as a call on its object with `ctx` (`CodeClassTable`), and its liveness. */
export interface CodeDelegateTarget {
  run(values: readonly unknown[], ctx: ScriptContext): unknown;
  live(): boolean;
}

/**
 * A delegate value: runs the custom event or function export `name` on
 * `object`. `params` are the target's parameter names, in signature order: an
 * Event Dispatcher passes its values by position and the delegate keys them by
 * these names, so a dispatcher input called Damage can reach a parameter
 * called Amount.
 */
export class EventDelegate {
  readonly [EVENT_DELEGATE_BRAND] = true;
  readonly object: EngineObject;
  readonly name: string;
  readonly kind: "event" | "function" | "code";
  readonly params: readonly string[];
  /**
   * A `code` delegate: a function Code passed for an Event (`CodeDelegates`), run with the event's values as a call on
   * `object`, and whether it may still run (false once the scripts it came from were replaced).
   */
  readonly code?: CodeDelegateTarget;

  constructor(object: EngineObject, name: string, kind: "event" | "function" | "code", params: readonly string[], code?: CodeDelegateTarget) {
    this.object = object;
    this.name = name;
    this.kind = kind;
    this.params = params;
    if (code) this.code = code;
    Object.freeze(this);
  }

  /** Whether it can still run: its object is alive and, for a Code function, its scripts were not replaced. */
  get live(): boolean {
    return !this.object.destroyed && this.code?.live() !== false;
  }

  /** Named arguments for one dispatcher Call. */
  argumentsFor(values: readonly unknown[]): Record<string, unknown> {
    const count = this.params.length;
    if (count === 0) return NO_ARGS;
    const args: Record<string, unknown> = {};
    for (let i = 0; i < count; i++) {
      args[this.params[i]!] = values[i];
    }
    return args;
  }
}

function isEventDelegate(value: unknown): value is EventDelegate {
  return value instanceof EventDelegate;
}

/**
 * How deep a dispatcher's Call may nest inside its own listeners. Deeper Calls
 * are skipped with an error, so two listeners re-calling each other cannot
 * overflow the worker's stack.
 */
export const DISPATCHER_MAX_DEPTH = 64;

type Binding = { readonly delegate: EventDelegate; removed: boolean };
type DispatcherList = { bindings: Binding[]; depth: number };

function sameTarget(a: EventDelegate, b: EventDelegate): boolean {
  return a.object === b.object && a.name === b.name && a.kind === b.kind;
}

/**
 * Event Dispatcher bindings of one script session. Bindings are runtime state
 * only: never saved, held weakly by the dispatcher's owner, and dropped with
 * the host when Play stops.
 */
export class DispatcherBindings {
  private readonly lists = new WeakMap<EngineObject, Map<string, DispatcherList>>();
  /** One delegate per object and member, so Unbind finds the one Bind added. */
  private readonly delegates = new WeakMap<EngineObject, Map<string, EventDelegate>>();
  /** The lists each listener is bound in, so its bindings go when it does, not at the next Call. */
  private readonly listened = new WeakMap<EngineObject, Set<DispatcherList>>();

  /** The delegate for `name` on `object`, or null when there is no object. */
  delegate(
    object: unknown,
    name: string,
    kind: "event" | "function",
    params: readonly string[],
  ): EventDelegate | null {
    if (!(object instanceof EngineObject) || typeof name !== "string" || !name) return null;
    let byMember = this.delegates.get(object);
    if (!byMember) {
      byMember = new Map();
      this.delegates.set(object, byMember);
    }
    const key = `${kind}:${name}`;
    const cached = byMember.get(key);
    if (cached) return cached;
    const created = new EventDelegate(object, name, kind, Array.isArray(params) ? [...params] : []);
    byMember.set(key, created);
    return created;
  }

  /** Adds `delegate` to `owner`'s dispatcher `name`; binding the same target twice keeps one binding. */
  bind(owner: unknown, name: string, delegate: unknown): void {
    if (!(owner instanceof EngineObject) || owner.destroyed || !isEventDelegate(delegate)) return;
    // A destroyed listener, or a Code function whose scripts were replaced, would never run.
    if (!delegate.live) return;
    const list = this.listFor(owner, name, true)!;
    if (list.bindings.some((binding) => !binding.removed && sameTarget(binding.delegate, delegate))) return;
    const added: Binding = { delegate, removed: false };
    // Copy-on-write while a broadcast is active so `call` iterates without cloning on the common path.
    if (list.depth > 0) list.bindings = [...list.bindings, added];
    else list.bindings.push(added);
    let lists = this.listened.get(delegate.object);
    if (!lists) this.listened.set(delegate.object, lists = new Set());
    lists.add(list);
  }

  unbind(owner: unknown, name: string, delegate: unknown): void {
    if (!(owner instanceof EngineObject) || !isEventDelegate(delegate)) return;
    const list = this.listFor(owner, name, false);
    if (list) this.drop(list, (binding) => sameTarget(binding.delegate, delegate));
  }

  unbindAll(owner: unknown, name: string): void {
    if (!(owner instanceof EngineObject)) return;
    const list = this.listFor(owner, name, false);
    if (list) this.drop(list, () => true);
  }

  /** Whether any dispatcher of `owner` was ever bound: engine-fired dispatchers check this before building values. */
  hasBindings(owner: EngineObject): boolean {
    return this.lists.has(owner);
  }

  /** Live bindings of `owner`'s dispatcher `name`, in bind order: not a destroyed listener's, nor a reloaded Code function's. */
  bound(owner: EngineObject, name: string): EventDelegate[] {
    return (this.listFor(owner, name, false)?.bindings ?? [])
      .filter((binding) => !binding.removed && binding.delegate.live)
      .map((binding) => binding.delegate);
  }

  /**
   * Runs every binding of `owner`'s dispatcher `name` in bind order. The Call
   * iterates a snapshot: a binding added meanwhile runs on the next Call, one
   * removed meanwhile is skipped. A destroyed listener, or a Code function whose scripts were replaced since it bound,
   * is skipped and removed. `invoke` gets the values keyed by the delegate's parameter names, and as passed.
   */
  call(
    owner: unknown,
    name: string,
    values: readonly unknown[],
    invoke: (delegate: EventDelegate, args: Record<string, unknown>, values: readonly unknown[]) => void,
    tooDeep: () => void,
  ): void {
    if (!(owner instanceof EngineObject)) return;
    const list = this.listFor(owner, name, false);
    if (!list || list.bindings.length === 0) return;
    if (list.depth >= DISPATCHER_MAX_DEPTH) {
      tooDeep();
      return;
    }
    // `bind` copies on write while `depth > 0`, and `unbind`/`unbindAll`/`forget` replace the array,
    // so iterating `list.bindings` directly preserves snapshot semantics with zero per-call allocation.
    const snapshot = list.bindings;
    list.depth += 1;
    try {
      for (let i = 0; i < snapshot.length; i++) {
        const binding = snapshot[i]!;
        if (binding.removed) continue;
        if (!binding.delegate.live) {
          this.drop(list, (entry) => entry === binding);
          continue;
        }
        invoke(binding.delegate, binding.delegate.argumentsFor(values), values);
      }
    } finally {
      list.depth -= 1;
    }
  }

  /**
   * Drops every dispatcher binding of `owner`, once it is destroyed: those of its own dispatchers,
   * and those that listen with it on other objects' dispatchers. Without the second, a dispatcher
   * that is seldom called would keep every destroyed listener alive until Play stops; without the
   * first, a listener that outlives many owners would keep a list, and what its delegates hold, for each.
   */
  forget(owner: EngineObject): void {
    for (const list of this.listened.get(owner) ?? []) this.drop(list, (binding) => binding.delegate.object === owner);
    this.listened.delete(owner);
    const lists = this.lists.get(owner);
    if (!lists) return;
    for (const list of lists.values()) this.drop(list, () => true);
    this.lists.delete(owner);
  }

  /**
   * Takes the bindings `leaves` picks out of `list`, and the list off each listener it no longer binds. The array is
   * replaced, never changed in place, so a Call in progress keeps its snapshot and skips them by `removed`.
   */
  private drop(list: DispatcherList, leaves: (binding: Binding) => boolean): void {
    const dropped = list.bindings.filter(leaves);
    if (dropped.length === 0) return;
    for (const binding of dropped) binding.removed = true;
    list.bindings = list.bindings.filter((binding) => !binding.removed);
    for (const { delegate: { object } } of dropped) {
      if (!list.bindings.some((binding) => binding.delegate.object === object)) this.listened.get(object)?.delete(list);
    }
  }

  private listFor(owner: EngineObject, name: string, create: boolean): DispatcherList | undefined {
    let lists = this.lists.get(owner);
    if (!lists) {
      if (!create) return undefined;
      lists = new Map();
      this.lists.set(owner, lists);
    }
    let list = lists.get(name);
    if (!list && create) {
      list = { bindings: [], depth: 0 };
      lists.set(name, list);
    }
    return list;
  }
}
