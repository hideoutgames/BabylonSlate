/**
 * The engine members a Code class gets on `this` from its engine base (`this.getActorLocation()`): every node function
 * whose Self parameter works on the base or one of its engine ancestors (the node's `targetClasses`, else the pin's
 * class: `selfParam.classIds`), with that parameter bound to the object, and the
 * engine class catalog's variables (accessor properties) and functions (methods) of the base and its ancestors, each
 * compiled as the graph's Get, Set and Call nodes are. One name everywhere: a node function's name under `Engine.*`,
 * and the catalog's display names in the same camelCase. They are installed on the engine bases' shared prototypes
 * (`nodeApiModule`), never on a Code class, so a name used in any Code class reaches the objects of every class of
 * that base.
 */
import { ENGINE_CLASS_SCRIPT_APIS, codeBaseMembersFor, engineClassAncestry, type EngineScriptPin } from "@haptic/object-model";
import { camelCaseName, nodeApiCompiler, type NodeApiCompiledMember, type NodeApiFunction } from "@haptic/scripting";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { ENGINE_BASE_CLASSES } from "./class-asset-lookup";
import { codeNodeApi, codeNodeApiSignature } from "./code-api";
import { CODE_API_MEMBER_COLLISIONS } from "./code-api-member-collisions";
import { CODE_RESERVED_MEMBERS } from "./code-source";

/** One engine member, with the bases it is on. */
export interface CodeApiMember {
  name: string;
  /** The engine classes it acts on (the node function's `selfParam.classIds`, or the catalog's class). */
  ownerClasses: readonly string[];
  /** The engine bases a Code class can extend whose objects have it (one of `ownerClasses` or a descendant). */
  bases: readonly string[];
  kind: "method" | "property";
  /** `(location: Vector3) => void` for a method, the type for a property. */
  detail: string;
  description: string;
  async: boolean;
  /** A property with no setter. */
  readOnly?: boolean;
  fn?: NodeApiFunction;
  get?: NodeApiCompiledMember;
  set?: NodeApiCompiledMember;
  call?: NodeApiCompiledMember;
}

/** Engine bases whose calls have no object, so no member could act on one: they get none. */
const OBJECTLESS_BASES: ReadonlySet<string> = new Set(["FunctionLibrary", "EditorFunctionLibrary", "DebugCommand"]);

/** The names every Code class's base API already has, which an engine member never replaces. */
export function codeBaseApiNames(base: string): ReadonlySet<string> {
  return new Set([
    ...CODE_RESERVED_MEMBERS, "tickEnabled", "tickInterval", "constructor",
    ...codeBaseMembersFor(base).members.map((member) => member.name),
  ]);
}

function basesOf(ownerClasses: readonly string[]): string[] {
  return ENGINE_BASE_CLASSES.filter((base) => !OBJECTLESS_BASES.has(base) && engineClassAncestry(base).some((id) => ownerClasses.includes(id)));
}

/** The class of `member.ownerClasses` that base `base` is (or descends from), as messages name the member's owner. */
export function codeApiMemberOwner(member: Pick<CodeApiMember, "ownerClasses">, base: string): string {
  const ancestry = engineClassAncestry(base);
  return member.ownerClasses.find((id) => ancestry.includes(id)) ?? member.ownerClasses[0]!;
}

function pinRow(pin: EngineScriptPin) {
  return {
    name: pin.name, typeId: pin.typeId, direction: pin.direction,
    ...(pin.typeClassId ? { typeClassId: pin.typeClassId } : {}),
    ...(pin.container ? { container: pin.container } : {}),
  };
}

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
  const add = (member: CodeApiMember) => {
    const bases = member.bases.filter((base) => {
      if (codeBaseApiNames(base).has(member.name)) {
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
      name: fn.name, ownerClasses: fn.selfParam.classIds, bases: basesOf(fn.selfParam.classIds), kind: "method",
      detail: codeNodeApiSignature({ ...fn, params: fn.params.filter((_, index) => index !== fn.selfParam!.index) }),
      description: fn.description || fn.title, async: fn.async, fn,
    });
  }
  const compile = nodeApiCompiler(createDefaultNodeRegistry());
  for (const api of ENGINE_CLASS_SCRIPT_APIS) {
    const ownerClasses = [api.classId];
    const bases = basesOf(ownerClasses);
    if (bases.length === 0) continue;
    for (const variable of api.variables ?? []) {
      const properties = {
        variableName: variable.name, typeId: variable.typeId, classId: api.classId, implicitSelf: false, scope: "member",
        propertyKey: variable.propertyKey,
        ...(variable.typeClassId ? { typeClassId: variable.typeClassId } : {}),
        ...(variable.container ? { container: variable.container } : {}),
        ...(variable.getOnly ? { getOnly: true } : {}),
      };
      const label = `${api.classId}.${variable.name}`;
      add({
        name: camelCaseName(variable.name), ownerClasses, bases, kind: "property",
        detail: variable.container ? `${variable.typeId} ${variable.container}` : variable.typeId,
        description: `${api.classId}'s ${variable.name}${variable.getOnly ? " (read-only)" : ""}.`, async: false,
        ...(variable.getOnly ? { readOnly: true } : {}),
        get: compile("variables.get", properties, label),
        ...(variable.getOnly ? {} : { set: compile("variables.set", properties, label) }),
      });
    }
    for (const fn of api.functions ?? []) {
      const properties = { functionName: fn.name, classId: api.classId, runtime: fn.runtime, implicitSelf: false, pins: fn.pins.map(pinRow) };
      const call = compile("functions.call", properties, `${api.classId}.${fn.name}`);
      const inputs = fn.pins.filter((pin) => pin.direction === "in" && pin.typeId !== "exec");
      const outputs = fn.pins.filter((pin) => pin.direction === "out" && pin.typeId !== "exec");
      add({
        name: camelCaseName(fn.name), ownerClasses, bases, kind: "method",
        detail: `(${inputs.map((pin) => `${camelCaseName(pin.name)}: ${pin.typeId}`).join(", ")}) => ${outputs.length === 0 ? "void" : outputs.length === 1 ? outputs[0]!.typeId : `{ ${outputs.map((pin) => camelCaseName(pin.name)).join(", ")} }`}`,
        description: fn.description ?? fn.name, async: call.async, call,
      });
    }
  }
  members = { all, collisions };
  return members;
}

/** The members a Code class of engine base `base` has, in API order. */
export function codeApiMembersOf(base: string): readonly CodeApiMember[] {
  return codeApiMembers().all.filter((member) => member.bases.includes(base));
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
