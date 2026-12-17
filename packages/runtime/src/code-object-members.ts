import { EngineObject, isEngineObjectMemberName } from "@haptic/object-model";

/**
 * While Code runs, an engine object's reference answers to the members other code may reach on it: its Code class's
 * public methods and fields, its graph Class's functions and variables, and the engine members Code has on `this`.
 * The reference stays the engine object itself; nothing is defined per object. One accessor per member name sits on
 * `EngineObject.prototype` (non-enumerable, configurable), installed while a live script host needs the name, and asks
 * the hosts whose Code is running. With no Code running, or for an object without the member, it reads as a missing
 * property does (`undefined`), and a write defines the object's own property, as a plain assignment would.
 *
 * Never installed for a name an engine object already has (`isEngineObjectMemberName`: own properties, members of
 * every object-model class, duck-typed names such as `then` and `toJSON`), nor for a name already on the prototype.
 */

/** A host's answer for a name its objects do not have. */
export const NOT_A_MEMBER: unique symbol = Symbol("haptic.notACodeMember");

/** What one script host answers through the accessors (`ScriptHost`). */
export interface CodeMemberResolver {
  /** 2: a Code call runs synchronously; 1: an `async` Code method resumed after an await; 0: no Code runs. */
  activity(): 0 | 1 | 2;
  /** `target`'s member `name`, or `NOT_A_MEMBER`. */
  get(target: EngineObject, name: string): unknown;
  /** Writes `target`'s member `name`; false when it has no such member. */
  set(target: EngineObject, name: string, value: unknown): boolean;
}

const needs = new Map<string, Set<CodeMemberResolver>>();
const installed = new Map<string, PropertyDescriptor>();
const resolvers = new Set<CodeMemberResolver>();
const namesOf = new Map<CodeMemberResolver, ReadonlySet<string>>();

/** The resolvers whose Code runs, a synchronous call's first. */
function running(): CodeMemberResolver[] {
  let resumed: CodeMemberResolver[] | null = null;
  const sync: CodeMemberResolver[] = [];
  for (const resolver of resolvers) {
    const activity = resolver.activity();
    if (activity === 2) sync.push(resolver);
    else if (activity === 1) (resumed ??= []).push(resolver);
  }
  return resumed ? [...sync, ...resumed] : sync;
}

function accessor(name: string): PropertyDescriptor {
  return {
    configurable: true,
    enumerable: false,
    get(this: EngineObject): unknown {
      for (const resolver of running()) {
        if (!namesOf.get(resolver)?.has(name)) continue;
        const value = resolver.get(this, name);
        if (value !== NOT_A_MEMBER) return value;
      }
      return undefined;
    },
    set(this: EngineObject, value: unknown): void {
      for (const resolver of running()) {
        if (namesOf.get(resolver)?.has(name) && resolver.set(this, name, value)) return;
      }
      // What the assignment does without the accessor: the object's own property.
      Object.defineProperty(this, name, { value, writable: true, enumerable: true, configurable: true });
    },
  };
}

/** Whether the accessor for `name` may be installed: an identifier no engine object has, nor anything else defines. */
function installable(name: string): boolean {
  if (!/^[A-Za-z_$][\w$]*$/.test(name) || isEngineObjectMemberName(name)) return false;
  const existing = Object.getOwnPropertyDescriptor(EngineObject.prototype, name);
  return existing === undefined || (existing.get !== undefined && existing.get === installed.get(name)?.get);
}

/**
 * Sets the member names `resolver` answers to (none removes it). An accessor is installed for a name the first live
 * resolver needs and removed when the last one that needed it lets it go.
 */
export function setCodeMemberNames(resolver: CodeMemberResolver, names: Iterable<string>): void {
  const next = new Set<string>();
  for (const name of names) if (installable(name)) next.add(name);
  const previous = namesOf.get(resolver) ?? new Set<string>();
  for (const name of previous) {
    if (next.has(name)) continue;
    const users = needs.get(name);
    users?.delete(resolver);
    if (users && users.size > 0) continue;
    needs.delete(name);
    const descriptor = installed.get(name);
    if (descriptor && Object.getOwnPropertyDescriptor(EngineObject.prototype, name)?.get === descriptor.get) {
      delete (EngineObject.prototype as unknown as Record<string, unknown>)[name];
    }
    installed.delete(name);
  }
  for (const name of next) {
    let users = needs.get(name);
    if (!users) needs.set(name, users = new Set());
    users.add(resolver);
    if (installed.has(name)) continue;
    const descriptor = accessor(name);
    Object.defineProperty(EngineObject.prototype, name, descriptor);
    installed.set(name, descriptor);
  }
  if (next.size === 0) {
    namesOf.delete(resolver);
    resolvers.delete(resolver);
  } else {
    namesOf.set(resolver, next);
    resolvers.add(resolver);
  }
}
