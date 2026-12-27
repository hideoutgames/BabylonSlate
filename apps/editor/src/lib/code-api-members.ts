/**
 * The engine members a Code class gets on `this` from its engine base (`this.getActorLocation()`), and those a reference
 * to another engine object, such as a component, has (`movement.jump()`): every node function whose Self parameter works on the base or one of
 * its engine ancestors (the node's `targetClasses`, else the pin's class: `selfParam.classIds`), with that parameter
 * bound to the object, and the engine class catalog's variables (accessor properties) and functions (methods) of the
 * base and its ancestors, each compiled as the graph's Get, Set and Call nodes are. One name everywhere: a node
 * function's name under `Engine.*`, and the catalog's display names in the same camelCase. They are installed on the
 * engine classes' shared prototypes (`nodeApiModule`), never on a Code class, so a name used in any Code class reaches
 * the objects of every class of that base. The equal members of component classes (`enabled`, `opacity`) are one member, so a
 * module that names one carries its code once.
 */
import { ENGINE_CLASS_SCRIPT_APIS, codeBaseMembersFor, codeMemberBasesOf, codeReferenceBasesOf, engineClassAncestry, type EngineScriptPin } from "@haptic/object-model";
import { camelCaseName, nodeApiCompiler, nodeApiParamsWithout, type NodeApiCompiledMember, type NodeApiFunction, type NodeApiParam } from "@haptic/scripting";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { codeNodeApi, codeNodeApiSignature } from "./code-api";
import { CODE_API_MEMBER_COLLISIONS } from "./code-api-member-collisions";
import { CODE_RESERVED_MEMBERS } from "./code-source";

/** One engine member, with the bases it is on. */
export interface CodeApiMember {
  name: string;
  /** The engine classes it acts on (the node function's `selfParam.classIds`, or the catalog's class). */
  ownerClasses: readonly string[];
  /**
   * The engine classes whose objects have it: the bases a Code class can extend (`codeMemberBasesOf(ownerClasses)`; the
   * manifest's `memberOf`), then those reached on a reference only (`codeReferenceBasesOf`): the engine
   * components, the 2D default actors, a Layer Camera, …
   */
  bases: readonly string[];
  kind: "method" | "property";
  /** `(location: Vector3) => void` for a method, the type for a property. */
  detail: string;
  /** A property's type and a catalog function's parameters and result, as the node API writes signatures. */
  type?: string;
  signature?: { params: readonly NodeApiParam[]; returns: string };
  /** Its name in graphs: the catalog variable's or function's, else the node's title. */
  title: string;
  description: string;
  async: boolean;
  /** A property with no setter. */
  readOnly?: boolean;
  fn?: NodeApiFunction;
  get?: NodeApiCompiledMember;
  set?: NodeApiCompiledMember;
  call?: NodeApiCompiledMember;
}

/** The names every Code class's base API already has, which an engine member never replaces. */
export function codeBaseApiNames(base: string): ReadonlySet<string> {
  return new Set([
    ...CODE_RESERVED_MEMBERS, "tickEnabled", "tickInterval", "constructor",
    ...codeBaseMembersFor(base).members.map((member) => member.name),
  ]);
}

function pinRow(pin: EngineScriptPin) {
  return {
    name: pin.name, typeId: pin.typeId, direction: pin.direction,
    ...(pin.typeClassId ? { typeClassId: pin.typeClassId } : {}),
    ...(pin.container ? { container: pin.container } : {}),
  };
}

const basesOf = (classIds: readonly string[]) => [...codeMemberBasesOf(classIds), ...codeReferenceBasesOf(classIds)];

let members: { all: CodeApiMember[]; collisions: Map<string, string> } | null = null;

/**
 * Every engine member, and every name a member would have taken but did not (its base API already has it, or two
 * engine members share it): those stay reachable under `Engine.*` only. Built with the node API, once a session.
 */
export function codeApiMembers(): { all: readonly CodeApiMember[]; collisions: ReadonlyMap<string, string> } {
  if (members) return members;
  const all: CodeApiMember[] = [];
  const collisions = new Map<string, string>();
  const taken = new Map<string, Set<string>>();
  const baseNames = new Map<string, ReadonlySet<string>>();
  // A reference has no base API of its own, only what every component's has.
  const namesOfBase = (base: string) => {
    let names = baseNames.get(base);
    if (!names) baseNames.set(base, names = codeReferenceBasesOf([base]).length > 0 ? new Set() : codeBaseApiNames(base));
    return names;
  };
  const add = (member: CodeApiMember) => {
    const bases = member.bases.filter((base) => {
      if (namesOfBase(base).has(member.name)) {
        collisions.set(member.name, `the base API of ${base}`);
        return false;
      }
      const names = taken.get(base) ?? new Set<string>();
      taken.set(base, names);
      if (names.has(member.name)) {
        collisions.set(member.name, `another engine member of ${base}`);
        return false;
      }
      names.add(member.name);
      return true;
    });
    if (bases.length > 0) all.push({ ...member, bases });
  };
  for (const fn of codeNodeApi().functions) {
    if (!fn.selfParam) continue;
    add({
      name: fn.name, title: fn.title, ownerClasses: fn.selfParam.classIds, bases: basesOf(fn.selfParam.classIds), kind: "method",
      detail: codeNodeApiSignature({ ...fn, params: nodeApiParamsWithout(fn.params, fn.selfParam.index) }),
      description: fn.description || fn.title, async: fn.async, fn,
    });
  }
  const compile = nodeApiCompiler(createDefaultNodeRegistry());
  // Each distinct catalog member of the classes only references have, with the classes that share it, in catalog order.
  const shared = new Map<string, { classIds: string[]; add: (classIds: readonly string[]) => void }>();
  for (const api of ENGINE_CLASS_SCRIPT_APIS) {
    if (basesOf([api.classId]).length === 0) continue;
    const referenceOnly = codeReferenceBasesOf([api.classId]).length > 0;
    const each = (member: object, addFor: (classIds: readonly string[]) => void) => {
      if (!referenceOnly) return addFor([api.classId]);
      const key = JSON.stringify([member, api.forwardComponentClassId]);
      const same = shared.get(key);
      if (same) same.classIds.push(api.classId);
      else shared.set(key, { classIds: [api.classId], add: addFor });
    };
    // A default actor's wrapper reads, writes and calls its component.
    const forward = api.forwardComponentClassId ? { forwardComponentClassId: api.forwardComponentClassId } : {};
    for (const variable of api.variables ?? []) {
      const { name, typeId, typeClassId, container, propertyKey, getOnly } = variable;
      each({ name, typeId, typeClassId, container, propertyKey, getOnly }, (classIds) => {
        const properties = {
          variableName: variable.name, typeId: variable.typeId, classId: classIds[0]!, implicitSelf: false, scope: "member",
          propertyKey: variable.propertyKey,
          ...(variable.typeClassId ? { typeClassId: variable.typeClassId } : {}),
          ...(variable.container ? { container: variable.container } : {}),
          ...(variable.getOnly ? { getOnly: true } : {}),
          ...forward,
        };
        const label = `${classIds[0]!}.${variable.name}`;
        const get = compile("variables.get", properties, label);
        add({
          name: camelCaseName(variable.name), title: variable.name, ownerClasses: classIds, bases: basesOf(classIds), kind: "property",
          detail: get.signature.returns, type: get.signature.returns,
          description: `${classIds.length === 1 ? `${classIds[0]!}'s ` : ""}${variable.name}${variable.getOnly ? " (read-only)" : ""}.`, async: false,
          ...(variable.getOnly ? { readOnly: true } : {}),
          get,
          ...(variable.getOnly ? {} : { set: compile("variables.set", properties, label) }),
        });
      });
    }
    for (const fn of api.functions ?? []) {
      each({ name: fn.name, runtime: fn.runtime, pins: fn.pins }, (classIds) => {
        const properties = {
          functionName: fn.name, classId: classIds[0]!, runtime: fn.runtime, implicitSelf: false, pins: fn.pins.map(pinRow), ...forward,
        };
        const call = compile("functions.call", properties, `${classIds[0]!}.${fn.name}`);
        add({
          name: camelCaseName(fn.name), title: fn.name, ownerClasses: classIds, bases: basesOf(classIds), kind: "method",
          detail: codeNodeApiSignature({ ...call.signature, params: [...call.signature.params], async: call.async }),
          signature: call.signature,
          description: fn.description ?? fn.name, async: call.async, call,
        });
      });
    }
  }
  for (const entry of shared.values()) entry.add(entry.classIds);
  members = { all, collisions };
  return members;
}

/** The members a Code class of engine base `base` has, in API order. */
export function codeApiMembersOf(base: string): readonly CodeApiMember[] {
  return codeApiMembers().all.filter((member) => member.bases.includes(base));
}

/**
 * The members a reference to an object of engine class `classId` has: its own, then its engine parents' (every
 * component's `setVisibility`), nearest first and in API order.
 */
export function codeObjectMembersOf(classId: string): readonly CodeApiMember[] {
  const byName = new Map<string, CodeApiMember>();
  for (const id of engineClassAncestry(classId)) {
    for (const member of codeApiMembersOf(id)) if (!byName.has(member.name)) byName.set(member.name, member);
  }
  return [...byName.values()];
}

/** Collisions the committed table does not list, or lists but no longer happen: both are decisions to make. */
export function uncommittedMemberCollisions(): { added: string[]; removed: string[] } {
  const actual = codeApiMembers().collisions;
  return {
    added: [...actual.keys()].filter((name) => !(name in CODE_API_MEMBER_COLLISIONS)).sort(),
    removed: Object.keys(CODE_API_MEMBER_COLLISIONS).filter((name) => !actual.has(name)).sort(),
  };
}

let memberNames: Set<string> | null = null;

/** Every engine member's name, for a quick check of whether a source may use one. */
export function codeApiMemberNames(): ReadonlySet<string> {
  memberNames ??= new Set(codeApiMembers().all.map((member) => member.name));
  return memberNames;
}
