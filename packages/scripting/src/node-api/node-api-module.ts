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
  if (!wantsEngine && !wantsMath) return null;
  const functions = [...new Set([...engineFns, ...mathFns])];
  const constant = new Map(functions.map((fn, index) => [fn, `__hapticFn${index}`]));
  const call = (fn: NodeApiFunction) => {
    const names = Array.from({ length: fn.params.length + (fn.hiddenParams ?? 0) }, (_, index) => `a${index}`);
    const params = names.join(", ");
    // A function that never reads the context (pure math) works outside a call too.
    const args = [fn.usesContext ? "scope.ctx()" : "null", ...names, ...(fn.passesScope ? ["scope"] : [])].join(", ");
    const body = `${constant.get(fn)}(${args})`;
    return `(${params}) => ${fn.async ? `scope.wait(${body})` : body}`;
  };
  const lines: string[] = [];
  if (functions.some((fn) => fn.async)) lines.push(api.latentDriver);
  for (const fn of functions) {
    const source = options.stripDevelopmentOnly && fn.strippedSource !== undefined
      ? fn.strippedSource
      : fn.projectTags ? options.projectTagSources?.get(fn.id) ?? fn.source : fn.source;
    lines.push(`/* Engine.${fn.namespace}.${fn.name} */`, `const ${constant.get(fn)} = ${source};`);
  }
  lines.push("function __hapticCodeApi(scope) {");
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
  lines.push(`  return { ${[wantsEngine ? "Engine" : "", wantsMath ? "Math" : ""].filter(Boolean).join(", ")} };`, "}");
  const names = [wantsEngine ? "Engine" : "", wantsMath ? "Math" : ""].filter(Boolean).join(", ");
  return {
    lines,
    declare: (scope) => `const { ${names} } = __hapticCodeApi(${scope});`,
    functions,
    trustGatedNodes: functions.flatMap((fn) => fn.trust
      ? [{ nodeId: `Engine.${fn.namespace}.${fn.name}`, kind: fn.trust, title: fn.title }]
      : []),
  };
}
