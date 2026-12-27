/**
 * The part of a compiled Code module that holds the node API functions its source uses: one
 * constant per function, and `__hapticCodeApi(scope)`, which builds the `Engine` namespaces and the
 * extended `Math` bound to the runtime's `CodeApiScope` (packages/runtime/src/code-api.ts). Only
 * the functions the source names are included; a source that uses `Engine` or `Math` as a value
 * gets them all. Text from the node registry only: no asset data reaches it.
 */
import type { TrustGatedNode } from "@haptic/core";
import type { NodeApi, NodeApiFunction } from "./node-api-build";

/** The namespaces whose functions are also members of `Math` in Code (except where JavaScript's own win). */
export const NODE_API_MATH_NAMESPACES: readonly string[] = ["Math", "Vector", "Rotator", "Quaternion"];

/** What a source uses: `all`, or the functions it names (`Actor.setActorLocation`, Math member names). */
export interface NodeApiUse {
  engine: "all" | ReadonlySet<string>;
  math: "all" | ReadonlySet<string>;
}

export interface NodeApiModule {
  /** Lines that go before the module's first line. */
  lines: string[];
  /** The declarations `__define` makes first, from `scope` (its second parameter). */
  declare(scope: string): string;
  /** The functions included, in module order. */
  functions: NodeApiFunction[];
  /** One entry per trust-gated function included, for the entry's `trustGatedNodes`. */
  trustGatedNodes: TrustGatedNode[];
}

/**
 * The engine functions `Math` gains in Code: those of `NODE_API_MATH_NAMESPACES` whose name is not
 * already a member of JavaScript's `Math` (`jsMembers`): JavaScript's own always win, so `Math.min`,
 * `Math.sqrt` and the rest behave as in any JavaScript.
 */
export function nodeApiMathFunctions(api: NodeApi, jsMembers: ReadonlySet<string>): Map<string, NodeApiFunction> {
  const math = new Map<string, NodeApiFunction>();
  for (const namespace of NODE_API_MATH_NAMESPACES) {
    for (const fn of api.functions) {
      if (fn.namespace !== namespace || jsMembers.has(fn.name)) continue;
      if (math.has(fn.name)) throw new Error(`Math.${fn.name} is both ${math.get(fn.name)!.id} and ${fn.id}.`);
      math.set(fn.name, fn);
    }
  }
  return math;
}

/** How the module's functions are compiled for this build. */
export interface NodeApiModuleOptions {
  /** A release export: Development Only nodes' functions take their stripped form, as the graph compile strips them. */
  stripDevelopmentOnly?: boolean;
  /** The project's own compile of each function that holds its Tag table (`NodeApiFunction.projectTags`), by node id. */
  projectTagSources?: ReadonlyMap<string, string>;
  /** Engine members to install on the engine bases' prototypes (`this.getActorLocation()`), each on its `bases`. */
  members?: readonly NodeApiMemberUse[];
}

/** A member compiled on its own (an engine class's catalog variable or function), as a node function is. */
export interface NodeApiCompiledMember {
  source: string;
  async: boolean;
  usesContext: boolean;
  /** Its parameters, the object first. */
  params: number;
  /** A function's outputs (camelCase): none, one (its value), or several (an object). */
  outputs?: readonly string[];
}

/** One engine member a Code module installs, by name, on every engine base class it belongs to. */
export interface NodeApiMemberUse {
  name: string;
  /** Engine base class ids whose prototypes get it (`CodeApiScope.engineBase`). */
  bases: readonly string[];
  /** A method that is a node function with its Self parameter (`selfIndex`) bound to the object. */
  fn?: NodeApiFunction;
  /** A catalog variable: its type as signatures write it, its getter, and its setter (none: get-only). */
  type?: string;
  get?: NodeApiCompiledMember;
  set?: NodeApiCompiledMember;
  /** A catalog function: a method of its other parameters. */
  call?: NodeApiCompiledMember;
}

/** Whether a parameter takes an Event: code passes a function (`Event`, or `Event<Float, …>` with the event's inputs). */
export function isNodeApiEventType(type: string): boolean {
  return type === "Event" || type.startsWith("Event<");
}

/** Whether a signature type is a class (`Class<Actor>`) or an array of them, which code may pass by a JavaScript class. */
function isClassType(type: string | undefined): boolean {
  return /^Class\b/.test(type ?? "");
}

/**
 * The value a function passes on for its `index`th parameter `name`: a function passed for an Event becomes the
 * runtime's delegate for it (`CodeApiScope.delegate`), owned by the object of the call in progress, and a class its id
 * (`CodeApiScope.classValue`).
 */
function passedArgument(fn: NodeApiFunction, index: number, name: string): string {
  const param = fn.params[index];
  if (isClassType(param?.type)) return `scope.classValue(${name})`;
  return param && isNodeApiEventType(param.type) ? `scope.delegate(${name}, ${JSON.stringify(`Engine.${fn.namespace}.${fn.name}`)})` : name;
}

/** How code waits for an async function: until it settles, or, when its node may not complete, until it completes. */
function waitOf(fn: Pick<NodeApiFunction, "mayNotComplete">): string {
  return fn.mayNotComplete ? "scope.waitCompleted" : "scope.wait";
}

/** The functions of `use` (null when it names none), Engine's in API order, then Math's own. */
export function nodeApiModule(
  api: NodeApi,
  use: NodeApiUse,
  jsMathMembers: ReadonlySet<string>,
  options: NodeApiModuleOptions = {},
): NodeApiModule | null {
  const math = nodeApiMathFunctions(api, jsMathMembers);
  const engineFns = use.engine === "all"
    ? api.functions
    : api.functions.filter((fn) => (use.engine as ReadonlySet<string>).has(`${fn.namespace}.${fn.name}`));
  const mathFns = use.math === "all" ? [...math.values()] : [...math.entries()].filter(([name]) => (use.math as ReadonlySet<string>).has(name)).map(([, fn]) => fn);
  const wantsEngine = use.engine === "all" || use.engine.size > 0;
  const wantsMath = use.math === "all" || mathFns.length > 0;
  const members = options.members ?? [];
  if (!wantsEngine && !wantsMath && members.length === 0) return null;
  const functions = [...new Set([...engineFns, ...mathFns, ...members.flatMap((member) => (member.fn ? [member.fn] : []))])];
  const constant = new Map(functions.map((fn, index) => [fn, `__hapticFn${index}`]));
  const call = (fn: NodeApiFunction) => {
    const names = Array.from({ length: fn.params.length + (fn.hiddenParams ?? 0) }, (_, index) => `a${index}`);
    // A function with a rest parameter takes every argument code passes after its listed ones.
    if (fn.rest) names[names.length - 1] = `...${names[names.length - 1]}`;
    const params = names.join(", ");
    // A function that never reads the context (pure math) works outside a call too.
    const args = [fn.usesContext ? "scope.ctx()" : "null", ...names.map((name, index) => passedArgument(fn, index, name)), ...(fn.passesScope ? ["scope"] : [])].join(", ");
    const body = `${constant.get(fn)}(${args})`;
    return `(${params}) => ${fn.async ? `${waitOf(fn)}(${body})` : body}`;
  };
  const lines: string[] = [];
  if (functions.some((fn) => fn.async)) lines.push(api.latentDriver);
  for (const fn of functions) {
    const source = options.stripDevelopmentOnly && fn.strippedSource !== undefined
      ? fn.strippedSource
      : fn.projectTags ? options.projectTagSources?.get(fn.id) ?? fn.source : fn.source;
    lines.push(`/* Engine.${fn.namespace}.${fn.name} */`, `const ${constant.get(fn)} = ${source};`);
  }
  if (members.length > 0) lines.push(...memberLines(members, constant));
  if (wantsEngine || wantsMath) lines.push("function __hapticCodeApi(scope) {");
  if (wantsEngine) {
    const namespaces = new Map<string, NodeApiFunction[]>();
    for (const fn of engineFns) namespaces.set(fn.namespace, [...(namespaces.get(fn.namespace) ?? []), fn]);
    lines.push("  const Engine = Object.freeze({");
    for (const [namespace, fns] of namespaces) {
      lines.push(`    ${namespace}: Object.freeze({`, ...fns.map((fn) => `      ${fn.name}: ${call(fn)},`), "    }),");
    }
    lines.push("  });");
  }
  if (wantsMath) {
    // JavaScript's Math stays the prototype, so every one of its members (non-enumerable) is still there.
    lines.push(
      "  const Math = Object.freeze(Object.assign(Object.create(globalThis.Math), {",
      ...[...math.entries()].filter(([, fn]) => mathFns.includes(fn)).map(([name, fn]) => `    ${name}: ${call(fn)},`),
      "  }));",
    );
  }
  if (wantsEngine || wantsMath) lines.push(`  return { ${[wantsEngine ? "Engine" : "", wantsMath ? "Math" : ""].filter(Boolean).join(", ")} };`, "}");
  const names = [wantsEngine ? "Engine" : "", wantsMath ? "Math" : ""].filter(Boolean).join(", ");
  return {
    lines,
    declare: (scope) => [
      wantsEngine || wantsMath ? `const { ${names} } = __hapticCodeApi(${scope});` : "",
      members.length > 0 ? `__hapticCodeMembers(${scope});` : "",
    ].filter(Boolean).join(" "),
    functions,
    trustGatedNodes: functions.flatMap((fn) => fn.trust
      ? [{ nodeId: `Engine.${fn.namespace}.${fn.name}`, kind: fn.trust, title: fn.title }]
      : []),
  };
}

/** The fields of the values graphs also read from the array some components store them as (a 2D Text's Color). */
const STORED_AS_ARRAY: Readonly<Record<string, readonly string[]>> = {
  Vector2: ["x", "y"], Vector3: ["x", "y", "z"], Vector4: ["x", "y", "z", "w"], Quaternion: ["x", "y", "z", "w"],
  Color: ["x", "y", "z", "w"], Rotator: ["pitch", "yaw", "roll"],
};

/** `__hapticFields(value, names)`: a value stored as an array, as the object Code has it as; a color without alpha is opaque. */
const FIELDS_OF_ARRAY = "const __hapticFields = (value, names) => Array.isArray(value) ? Object.fromEntries(names.map((name, index) => [name, value[index] ?? (name === \"w\" ? 1 : 0)])) : value;";

/**
 * `__hapticCodeMembers(scope)`: installs each member on its engine bases' prototypes, once per base (a member another
 * module installed stays), so it is shared by every Code class of that base and reachable on any of their objects.
 * Each calls with `this.self` as the object, inside the call in progress.
 */
function memberLines(members: readonly NodeApiMemberUse[], constant: ReadonlyMap<NodeApiFunction, string>): string[] {
  const lines: string[] = [];
  const compiled: string[] = [];
  const own = (member: NodeApiCompiledMember): string => {
    const name = `__hapticMember${compiled.length}`;
    compiled.push(`const ${name} = ${member.source};`);
    return name;
  };
  const invoke = (fn: string, usesContext: boolean, args: readonly string[], async: boolean, wait = "scope.wait") => {
    const body = `${fn}(${[usesContext ? "scope.ctx()" : "null", ...args].join(", ")})`;
    return async ? `${wait}(${body})` : body;
  };
  const installs: string[] = [];
  for (const member of members) {
    let descriptor: string;
    if (member.fn) {
      const fn = member.fn;
      const self = fn.selfParam!.index;
      const names = Array.from({ length: fn.params.length - 1 + (fn.hiddenParams ?? 0) }, (_, index) => `a${index}`);
      const args = [...names.slice(0, self), "this.self", ...names.slice(self)].map((name, index) => index === self ? name : passedArgument(fn, index, name));
      descriptor = `{ value: function (${names.join(", ")}) { return ${invoke(constant.get(fn)!, fn.usesContext, args, fn.async, waitOf(fn))}; }, writable: true }`;
    } else if (member.call) {
      const names = Array.from({ length: member.call.params - 1 }, (_, index) => `a${index}`);
      descriptor = `{ value: function (${names.join(", ")}) { return ${invoke(own(member.call), member.call.usesContext, ["this.self", ...names], member.call.async)}; }, writable: true }`;
    } else {
      const get = member.get!;
      const fields = STORED_AS_ARRAY[member.type ?? ""];
      const read = invoke(own(get), get.usesContext, ["this.self"], false);
      const getter = `get: function () { return ${fields ? `__hapticFields(${read}, ${JSON.stringify(fields)})` : read}; }`;
      const setter = member.set
        ? `set: function (value) { ${invoke(own(member.set), member.set.usesContext, ["this.self", isClassType(member.type) ? "scope.classValue(value)" : "value"], false)}; }`
        : `set: function () { throw new TypeError(${JSON.stringify(`${member.name} is read-only.`)}); }`;
      descriptor = `{ ${getter}, ${setter} }`;
    }
    installs.push(`  install(${JSON.stringify(member.bases)}, ${JSON.stringify(member.name)}, ${descriptor});`);
  }
  if (installs.some((line) => line.includes("__hapticFields("))) lines.push(FIELDS_OF_ARRAY);
  lines.push(...compiled, "function __hapticCodeMembers(scope) {",
    "  const install = (bases, name, descriptor) => {",
    "    for (const base of bases) {",
    "      const prototype = scope.engineBase(base).prototype;",
    "      if (!Object.prototype.hasOwnProperty.call(prototype, name)) Object.defineProperty(prototype, name, { configurable: true, ...descriptor });",
    "    }",
    "  };",
    ...installs,
    "}");
  return lines;
}
