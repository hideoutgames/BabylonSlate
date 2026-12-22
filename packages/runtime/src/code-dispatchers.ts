import type { ScriptBundleDispatcher } from "@haptic/bridge";
import { defaultJsValue, jsIdent, pinTypeForVariable } from "@haptic/scripting";
import { EngineObject } from "@haptic/object-model";
import type { CodeApiScope } from "./code-api";
import { copyValue } from "./code-values";

/**
 * An Event Dispatcher as Code reaches it: `this.died` on a Code class that declares `died = new EventDispatcher<[…]>()`,
 * and on another object `other.died` (a Code class's), `other.bossDied` (a graph Class's Boss Died) or
 * `actor.onTextChanged` (an engine-declared one). One handle per object and dispatcher and script host; every method acts
 * through the call in progress, exactly as the Event Dispatcher nodes do on the same dispatcher (`DispatcherBindings`),
 * so graph and Code listeners share one list in bind order.
 */
export interface CodeDispatcherSpec extends ScriptBundleDispatcher {
  /** Declared by the engine (a default actor's forwarded component event, a Timeline Clip's): only the engine calls it. */
  engine?: boolean;
}

/** What `new EventDispatcher()` makes before the class table replaces the field with the object's handle. */
const DECLARATION_ONLY = "An Event Dispatcher is declared as a field of the class, name = new EventDispatcher<[…]>(); it cannot be made here.";

/**
 * The `EventDispatcher` a Code module's fields name: constructing it marks the field, which `CodeClassTable` then
 * replaces with the object's handle. Anywhere else the value does nothing but say so.
 */
export class CodeEventDispatcherDeclaration {
  call(): never { throw new Error(DECLARATION_ONLY); }
  bind(): never { throw new Error(DECLARATION_ONLY); }
  unbind(): never { throw new Error(DECLARATION_ONLY); }
  unbindAll(): never { throw new Error(DECLARATION_ONLY); }
}

/** The value a dispatcher's input reads when a call leaves it out: its type's default, as a Call pin with nothing connected. */
function pinDefault(pin: ScriptBundleDispatcher["pins"][number]): unknown {
  const type = pinTypeForVariable(pin);
  return type.kind === "map" ? new Map() : defaultJsValue(type);
}

/** The handle of one object's dispatcher (`CodeDispatchers.handle`). */
export class CodeEventDispatcher {
  readonly #owner: EngineObject;
  readonly #spec: CodeDispatcherSpec;
  readonly #ident: string;
  readonly #scope: CodeApiScope;

  constructor(owner: EngineObject, spec: CodeDispatcherSpec, scope: CodeApiScope) {
    this.#owner = owner;
    this.#spec = spec;
    this.#ident = jsIdent(spec.name);
    this.#scope = scope;
    Object.freeze(this);
  }

  /** Runs every listener bound to it, graph and Code, in bind order, with `values` in its inputs' order, as Call does. */
  call(...values: unknown[]): void {
    if (this.#spec.engine) throw new TypeError(`${this.#spec.name} is fired by the engine: bind it, but never call it.`);
    const ctx = this.#scope.ctx();
    const pins = this.#spec.pins;
    // A value left out (or undefined) is its input's default; values past the inputs are not passed.
    const passed = pins.map((pin, index) => values[index] === undefined ? pinDefault(pin) : copyValue(values[index]));
    ctx.callDispatcher(this.#owner, this.#ident, passed);
  }

  /** Binds `handler` (a method or an arrow function) as a call on the object whose method binds it; the same function binds once. */
  bind(handler: (...values: never[]) => unknown): void {
    const delegate = this.#scope.delegate(handler, `${this.#spec.name}.bind`);
    this.#scope.ctx().bindDispatcher(this.#owner, this.#ident, delegate);
  }

  /** Unbinds `handler`, which the object whose method runs bound. */
  unbind(handler: (...values: never[]) => unknown): void {
    const delegate = this.#scope.delegate(handler, `${this.#spec.name}.unbind`);
    this.#scope.ctx().unbindDispatcher(this.#owner, this.#ident, delegate);
  }

  /** Unbinds every listener, graph and Code. */
  unbindAll(): void {
    this.#scope.ctx().unbindAllDispatcher(this.#owner, this.#ident);
  }

  toString(): string {
    return `EventDispatcher(${this.#spec.name})`;
  }
}

/** The handles of one script host's objects, made on first use and kept while their object lives. */
export class CodeDispatchers {
  private handles = new WeakMap<EngineObject, Map<string, CodeEventDispatcher>>();
  private readonly scope: CodeApiScope;

  constructor(scope: CodeApiScope) {
    this.scope = scope;
  }

  /** `owner`'s handle of `spec`; the same handle every time until the scripts reload. */
  handle(owner: EngineObject, spec: CodeDispatcherSpec): CodeEventDispatcher {
    if (!(owner instanceof EngineObject)) throw new TypeError(`${spec.name} belongs to an object, and there is none.`);
    let byName = this.handles.get(owner);
    if (!byName) this.handles.set(owner, byName = new Map());
    let handle = byName.get(spec.name);
    if (!handle) byName.set(spec.name, handle = new CodeEventDispatcher(owner, spec, this.scope));
    return handle;
  }

  /** Forgets every handle: a reload's dispatchers may have other inputs. */
  clear(): void {
    this.handles = new WeakMap();
  }
}
