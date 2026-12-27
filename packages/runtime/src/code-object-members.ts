import { ActorComponent, EngineObject, isComponentOnlyMemberName, isEngineObjectMemberName } from "@haptic/object-model";

/**
 * While Code runs, an engine object's reference answers to the members other code may reach on it: its Code class's
 * public methods and fields, its graph Class's functions, variables and components, the engine members Code has on
 * `this`, and an engine component's own variables and functions.
 * The reference stays the engine object itself; nothing is defined per object. One accessor per member name sits on
 * `EngineObject.prototype` (non-enumerable, configurable), installed while a live script host needs the name, and asks
 * the hosts whose Code is running. With no Code running, or for an object without the member, it reads as a missing
 * property does (`undefined`), and a write defines the object's own property, as a plain assignment would, except on a
 * component: a property it does not have, or one set while no Code runs, is reported and nothing is set.
 *
 * Never installed for a name an engine object already has (`isEngineObjectMemberName`: own properties, members of
 * every object-model class, duck-typed names such as `then` and `toJSON`), nor for a name already on the prototype. A
 * name only other classes have (`isComponentOnlyMemberName`: a Light's `kind`) sits on `ActorComponent.prototype`.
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
  /** Reports a write to component `target` that set nothing: it has no member `name`, or no Code call runs. */
  lostWrite(target: ActorComponent, name: string): void;
}

/** The resolvers that answer to each name: the array its accessor reads, changed in place. */
const needs = new Map<string, CodeMemberResolver[]>();
const installed = new Map<string, PropertyDescriptor>();
const namesOf = new Map<CodeMemberResolver, ReadonlySet<string>>();

/** The object-model class whose prototype holds the accessor for `name`. */
function prototypeFor(name: string): object {
  return isComponentOnlyMemberName(name) ? ActorComponent.prototype : EngineObject.prototype;
}

/** The accessor for `name`. Among `resolvers`, those whose Code runs synchronously answer first, then resumed ones. */
function accessor(name: string, resolvers: readonly CodeMemberResolver[]): PropertyDescriptor {
  return {
    configurable: true,
    enumerable: false,
    get(this: EngineObject): unknown {
      for (let wanted = 2; wanted > 0; wanted--) {
        for (let index = 0; index < resolvers.length; index++) {
          const resolver = resolvers[index]!;
          if (resolver.activity() !== wanted) continue;
          const value = resolver.get(this, name);
          if (value !== NOT_A_MEMBER) return value;
        }
      }
      return undefined;
    },
    set(this: EngineObject, value: unknown): void {
      for (let wanted = 2; wanted > 0; wanted--) {
        for (const resolver of resolvers) if (resolver.activity() === wanted && resolver.set(this, name, value)) return;
      }
      if (this instanceof ActorComponent) {
        const running = resolvers.find((resolver) => resolver.activity() > 0);
        (running ?? resolvers[0])?.lostWrite(this, name);
        return;
      }
      // What the assignment does without the accessor: the object's own property.
      Object.defineProperty(this, name, { value, writable: true, enumerable: true, configurable: true });
    },
  };
}

/** Whether the accessor for `name` may be installed: an identifier no object it would sit on has, nor anything else defines. */
function installable(name: string): boolean {
  if (!/^[A-Za-z_$][\w$]*$/.test(name) || (isEngineObjectMemberName(name) && !isComponentOnlyMemberName(name))) return false;
  const existing = Object.getOwnPropertyDescriptor(prototypeFor(name), name);
  return existing === undefined || (existing.get !== undefined && existing.get === installed.get(name)?.get);
}

/**
 * Sets the member names `resolver` answers to (none removes it). An accessor is installed for a name the first live
 * resolver needs and removed when the last one that needed it lets it go.
 */
export function setCodeMemberNames(resolver: CodeMemberResolver, names: Iterable<string>): void {
  const next = new Set<string>();
  for (const name of names) if (installable(name)) next.add(name);
  for (const name of namesOf.get(resolver) ?? []) {
    if (next.has(name)) continue;
    const users = needs.get(name);
    if (users?.includes(resolver)) users.splice(users.indexOf(resolver), 1);
    if (users && users.length > 0) continue;
    needs.delete(name);
    const descriptor = installed.get(name);
    const prototype = prototypeFor(name);
    if (descriptor && Object.getOwnPropertyDescriptor(prototype, name)?.get === descriptor.get) {
      delete (prototype as Record<string, unknown>)[name];
    }
    installed.delete(name);
  }
  for (const name of next) {
    let users = needs.get(name);
    if (!users) needs.set(name, users = []);
    if (!users.includes(resolver)) users.push(resolver);
    if (installed.has(name)) continue;
    const descriptor = accessor(name, users);
    Object.defineProperty(prototypeFor(name), name, descriptor);
    installed.set(name, descriptor);
  }
  if (next.size === 0) namesOf.delete(resolver);
  else namesOf.set(resolver, next);
}
