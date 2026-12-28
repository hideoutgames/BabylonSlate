/**
 * The node API Code classes call (`Engine.<Namespace>.<function>` and the engine additions on
 * `Math`), built once per editor session from the built-in node registry. A project with Code assets
 * and a Code tab schedule the build in idle time (`scheduleCodeNodeApiBuild`), a few nodes per idle
 * slice; a compile or a completion that needs it first finishes the same build at once. Extension
 * nodes are not in it: the built-in registry has none, so the API is the same in every project.
 * Tags nodes compile the project's Tag table, so each Tag table gets its own compile of them
 * (`codeNodeApiTagSources`).
 */
import { ASSET_TYPES, fnv1a, type TagRegistry } from "@haptic/core";
import { buildNodeApi, nodeApiBuilder, nodeApiMathFunctions, type NodeApi, type NodeApiFunction, type NodeRegistry } from "@haptic/scripting";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { withClassGenerics } from "./code-api-class-generics";

let registry: NodeRegistry | null = null;

/** The built-in node registry the API is built from. */
export function codeNodeRegistry(): NodeRegistry {
  return registry ??= createDefaultNodeRegistry();
}

let api: NodeApi | null = null;
let builder: Generator<void, NodeApi, void> | null = null;
let buildMs = 0;
let scheduled: Promise<NodeApi> | null = null;
let resolveScheduled: ((value: NodeApi) => void) | null = null;

/** Runs the build until done, or until `more()` says to stop; returns the API once built. */
function advance(more: () => boolean): NodeApi | null {
  if (api) return api;
  builder ??= nodeApiBuilder(codeNodeRegistry());
  const started = performance.now();
  try {
    for (;;) {
      const step = builder.next();
      if (step.done) {
        // Functions taking a class are typed by the class passed (`spawnActor(Minion)` gives a Minion).
        api = withClassGenerics(step.value);
        builder = null;
        resolveScheduled?.(api);
        return api;
      }
      if (!more()) return null;
    }
  } finally {
    buildMs += performance.now() - started;
  }
}

/** The node API, finished now if it is not built yet (a compile or completion needs it), and kept for the session. */
export function codeNodeApi(): NodeApi {
  return advance(() => true)!;
}

/** Whether the node API is built, so reading it costs nothing. */
export function codeNodeApiReady(): boolean {
  return api !== null;
}

/** Main-thread time the build has taken so far, in milliseconds (0 before it starts). */
export function codeNodeApiBuildMs(): number {
  return buildMs;
}

type IdleDeadline = { timeRemaining(): number };
const idle = (run: (deadline: IdleDeadline) => void): void => {
  const host = globalThis as { requestIdleCallback?: (callback: (deadline: IdleDeadline) => void, options?: { timeout: number }) => number };
  if (host.requestIdleCallback) host.requestIdleCallback(run, { timeout: 2000 });
  else setTimeout(() => run({ timeRemaining: () => 8 }), 0);
};

/**
 * Builds the node API in idle time, a few nodes per idle slice, and returns the promise of it. Calling it again
 * returns the same promise; a `codeNodeApi()` meanwhile finishes the same build, which settles the promise too.
 */
export function scheduleCodeNodeApiBuild(): Promise<NodeApi> {
  if (api) return Promise.resolve(api);
  if (scheduled) return scheduled;
  scheduled = new Promise<NodeApi>((resolve) => {
    resolveScheduled = resolve;
  });
  const slice = (deadline: IdleDeadline) => {
    if (api) return;
    if (!advance(() => deadline.timeRemaining() > 2)) idle(slice);
  };
  idle(slice);
  return scheduled;
}

/** The members of JavaScript's `Math`, which Code's `Math` keeps unchanged. */
export const JS_MATH_MEMBERS: ReadonlySet<string> = new Set(Object.getOwnPropertyNames(globalThis.Math));

let math: Map<string, NodeApiFunction> | null = null;

/** The engine functions `Math` gains in Code, by member name. */
export function codeNodeApiMath(): ReadonlyMap<string, NodeApiFunction> {
  math ??= nodeApiMathFunctions(codeNodeApi(), JS_MATH_MEMBERS);
  return math;
}

const tagSources = new Map<string, ReadonlyMap<string, string>>();

/**
 * The Tags functions compiled against a project's Tag table, by node id: the second, per-project part of the
 * API. Kept per Tag table (a fingerprint of its tags), the last few only.
 */
export function codeNodeApiTagSources(tagRegistry: TagRegistry | undefined): ReadonlyMap<string, string> {
  // A short fingerprint of the table, never the table itself, as compile cache keys are.
  const key = fnv1a(JSON.stringify(tagRegistry?.tags ?? []));
  let sources = tagSources.get(key);
  if (!sources) {
    const tags = buildNodeApi(createDefaultNodeRegistry(), { tagRegistry, only: (def) => def.id.startsWith("tags.") });
    sources = new Map(tags.functions.map((fn) => [fn.id, fn.source]));
    if (tagSources.size >= 4) tagSources.delete(tagSources.keys().next().value!);
    tagSources.set(key, sources);
  }
  return sources;
}

/**
 * `(a: Float, b: Float) => Float`, as `haptic.d.ts` declares it: `?` where a call can leave a parameter out, `| undefined`
 * where it passes `undefined` for the default. An async function's result is a `Promise`.
 */
export function codeNodeApiSignature(fn: Pick<NodeApiFunction, "params" | "returns" | "async">): string {
  const params = fn.params.map((param) =>
    `${param.name}${param.optional ? "?" : ""}: ${param.type}${param.undefinedForDefault ? " | undefined" : ""}`).join(", ");
  return `(${params}) => ${fn.async ? `Promise<${fn.returns}>` : fn.returns}`;
}

/** The type names `Engine.Assets.loadAsset<T>` takes: every asset type, and `Class` for Class and Code assets. */
export const LOAD_ASSET_TYPES: ReadonlySet<string> = new Set([...ASSET_TYPES, "Class"]);
