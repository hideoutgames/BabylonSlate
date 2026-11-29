/**
 * The node API Code classes call (`Engine.<Namespace>.<function>` and the engine additions on
 * `Math`), built once per editor session from the built-in node registry on first use: the first
 * Code compile that names it, or the first completion that lists it. Extension nodes are not in it:
 * the built-in registry has none, so the API is the same in every project.
 */
import { buildNodeApi, nodeApiMathFunctions, type NodeApi, type NodeApiFunction } from "@haptic/scripting";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";

let api: NodeApi | null = null;
let buildMs = 0;

/** The node API, built on the first call and kept for the session. */
export function codeNodeApi(): NodeApi {
  if (api) return api;
  const started = performance.now();
  api = buildNodeApi(createDefaultNodeRegistry());
  buildMs = performance.now() - started;
  return api;
}

/** How long building the node API took, in milliseconds (0 before it is built). */
export function codeNodeApiBuildMs(): number {
  return buildMs;
}

/** The members of JavaScript's `Math`, which Code's `Math` keeps unchanged. */
export const JS_MATH_MEMBERS: ReadonlySet<string> = new Set(Object.getOwnPropertyNames(globalThis.Math));

let math: Map<string, NodeApiFunction> | null = null;

/** The engine functions `Math` gains in Code, by member name. */
export function codeNodeApiMath(): ReadonlyMap<string, NodeApiFunction> {
  math ??= nodeApiMathFunctions(codeNodeApi(), JS_MATH_MEMBERS);
  return math;
}

/** `(a: Float, b: Float) => Float`; an async function's result is a `Promise`. */
export function codeNodeApiSignature(fn: Pick<NodeApiFunction, "params" | "returns" | "async">): string {
  const params = fn.params.map((param) => `${param.name}${param.optional ? "?" : ""}: ${param.type}`).join(", ");
  return `(${params}) => ${fn.async ? `Promise<${fn.returns}>` : fn.returns}`;
}
