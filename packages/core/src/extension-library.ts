import { fnv1a } from "./fnv1a";

/** One linked extension module: CommonJS JavaScript plus its resolved relative imports. */
export interface ExtensionModule {
  /** Package-relative source path. */
  path: string;
  /** CommonJS JavaScript (the editor transpiles TypeScript before linking). */
  code: string;
  /** Import specifier, as written, to the package-relative path it names, or to a host module (`haptic:extension`). */
  imports: Record<string, string>;
}

/** The host module game code imports for its own extension's data. */
export const EXTENSION_HOST_MODULE = "haptic:extension";
/** The host module editor code imports for React and the editor's UI components. */
export const EXTENSION_UI_HOST_MODULE = "haptic:editor-ui";
/** The automatic JSX runtime of `haptic:editor-ui`. */
export const EXTENSION_UI_JSX_RUNTIME_MODULE = "haptic:editor-ui/jsx-runtime";
/** Payload key of a graph asset's graph; never a field id. */
export const EXTENSION_GRAPH_PAYLOAD_KEY = "graph";

/** Any JSON value: what extension settings, asset fields and graph node fields store. */
export type ExtensionJsonValue =
  | string
  | number
  | boolean
  | null
  | ExtensionJsonValue[]
  | { [key: string]: ExtensionJsonValue };

/** Every module an entry reaches, linked in the editor; plain data, so it crosses workers and ships in game.json. */
export interface ExtensionModuleBundle {
  entry: string;
  modules: ExtensionModule[];
}

/** A graph asset compiled to script in the editor; only this ships, never the graph itself. */
export interface ExtensionCompiledGraph {
  /** The graph type's id in the manifest. */
  graphType: string;
  /** Function body; `new Function(source)()` returns `{ nodes, run }`. */
  source: string;
  /** Entry node type id -> state index. */
  entries: Readonly<Record<string, number>>;
}

/** One asset of a gameplay asset type its extension declares, with values resolved when linked. */
export interface ExtensionLibraryAsset {
  guid: string;
  name: string;
  /** The asset type's id in the manifest (`weatherPreset`). */
  type: string;
  values: Readonly<Record<string, ExtensionJsonValue>>;
  /** The compiled graph, for an asset whose type declares a graph type. */
  graph?: ExtensionCompiledGraph;
}

/** The single argument of a graph node's game function. */
export interface ExtensionGraphNodeCall {
  fields: Readonly<Record<string, ExtensionJsonValue>>;
  inputs: Readonly<Record<string, unknown>>;
  context: unknown;
  node: { id: string; type: string };
  asset: { guid: string; name: string };
  execOutputs: readonly string[];
}

/** Options of `graphs.run`. */
export interface ExtensionGraphRunOptions {
  /** Entry node type id; the first entry in manifest order when omitted. */
  entry?: string;
  /** Passed to every node function as `context`. */
  context?: unknown;
  /** Once `aborted` is true, the run stops at its next step and resolves `undefined`. */
  signal?: { readonly aborted: boolean };
}

/** A class the extension declares in `contributes.classes`, as game code addresses it; built at link time, plain data. */
export interface ExtensionLibraryClass {
  /** The manifest id, which is the class id. */
  id: string;
  displayName: string;
  /** `variable`: the runtime variable name (the property's display name). `required`: Create Object must set it. */
  properties: { id: string; variable: string; displayName: string; required: boolean }[];
  /** `dispatcher`: the runtime dispatcher key (`jsIdent` of the display name). `pins`: pin ids in declared order. */
  events: { id: string; dispatcher: string; pins: string[] }[];
}

/** What the script host lends game code to reach the objects of extension classes; absent outside a running game. */
export interface ExtensionObjectRuntime {
  isA(object: unknown, classId: string): boolean;
  getVariable(object: unknown, name: string): unknown;
  setVariable(object: unknown, name: string, value: unknown): void;
  fireDispatcher(object: unknown, dispatcher: string, values: readonly unknown[]): void;
}

/**
 * Deterministic, UUID-shaped guid of an asset generated from an extension's
 * manifest (`contributes.classes` / `contributes.enums`), stable across sessions
 * and machines for the same extension, kind and id.
 */
export function extensionGeneratedGuid(extensionGuid: string, kind: "class" | "enum", id: string): string {
  const h = [0, 1, 2, 3].map((index) => fnv1a(`${index}:${extensionGuid}:${kind}:${id}`)).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** What game code reads from `haptic:extension`: its own extension's settings, gameplay assets and graphs. */
export interface ExtensionHostModule {
  readonly settings: Readonly<Record<string, ExtensionJsonValue>>;
  readonly assets: {
    /** Every asset, or those of one asset type id. */
    list(type?: string): readonly ExtensionLibraryAsset[];
    get(guid: string): ExtensionLibraryAsset | null;
  };
  readonly graphs: {
    has(asset: string | ExtensionLibraryAsset, entry?: string): boolean;
    run(asset: string | ExtensionLibraryAsset, options?: ExtensionGraphRunOptions): Promise<unknown>;
  };
  /** The objects of classes the extension declares: fire their events and read or write their properties, by manifest id. */
  readonly objects: {
    fire(instance: unknown, event: string, values?: Readonly<Record<string, unknown>>): void;
    get(instance: unknown, property: string): unknown;
    set(instance: unknown, property: string, value: unknown): void;
    /** `get` that throws when the value is null, undefined or "". */
    require(instance: unknown, property: string): unknown;
  };
}

/** The game module of an enabled gameplay (not Editor Only) extension. */
export interface ExtensionGameLibrary {
  extensionGuid: string;
  /** Key under `extensions` in game code. */
  libraryName: string;
  /** Display name, used in errors and source URLs. */
  label: string;
  /** The extension's Project Settings values, resolved against its fields when linked. */
  settings: Readonly<Record<string, ExtensionJsonValue>>;
  /** The project's assets of the extension's gameplay asset types, in path order. */
  assets: readonly ExtensionLibraryAsset[];
  /** The classes the extension declares, in manifest order. */
  classes: readonly ExtensionLibraryClass[];
  bundle: ExtensionModuleBundle;
}

/** Exec steps a graph run takes between yields to a macrotask, so a cycle of non-waiting nodes cannot freeze the page. */
const GRAPH_STEPS_PER_YIELD = 10_000;

/** One entry of a compiled graph's `nodes` table (see `compileExtensionGraph` in `@haptic/assets`). */
interface CompiledGraphNode {
  readonly id: string;
  readonly type: string;
  /** The node type's display name, for errors. */
  readonly title: string;
  readonly call: string | null;
  readonly pure: boolean;
  readonly fields: Readonly<Record<string, ExtensionJsonValue>>;
  readonly exec: readonly string[];
  readonly outputs: readonly string[];
}

/** What a compiled graph's generated code calls back into: `rt`. */
interface CompiledGraphRuntime {
  /** Calls node `index`'s library function with its inputs. */
  call(index: number, inputs: Record<string, unknown>): unknown;
  /** The state the exec output node `index` chose leads to; -1 when that output is not wired. */
  next(index: number, result: unknown, targets: readonly number[]): number;
  /** Data output `id` of node `index` from its call's result. */
  out(index: number, result: unknown, id: string): unknown;
}

interface CompiledGraphProgram {
  nodes: readonly CompiledGraphNode[];
  run(rt: CompiledGraphRuntime, state: number): Promise<unknown>;
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const item of Object.values(value)) deepFreeze(item);
  }
  return value;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

function describeValue(value: unknown): string {
  if (typeof value === "string") return JSON.stringify(value);
  if (Array.isArray(value)) return "an array";
  if (typeof value === "function") return "a function";
  if (isObject(value)) return "an object";
  return String(value);
}

/**
 * The frozen `haptic:extension` module one library's game code imports.
 * `exports` reads the library's own exports lazily (graph nodes call them);
 * `libraryName` names the library in graph errors. `runtime` reaches the
 * objects of the library's `classes` while a game runs.
 */
export function extensionHostModule(
  library: Pick<ExtensionGameLibrary, "settings" | "assets"> & Partial<Pick<ExtensionGameLibrary, "libraryName" | "classes">>,
  exports: () => Readonly<Record<string, unknown>>,
  runtime?: ExtensionObjectRuntime,
): ExtensionHostModule {
  // Copies, so freezing never reaches the caller's data.
  const assets = library.assets.map((asset) => deepFreeze({
    ...asset, values: structuredClone(asset.values),
    ...(asset.graph ? { graph: structuredClone(asset.graph) } : {}),
  }));
  const byGuid = new Map(assets.map((asset) => [asset.guid, asset]));
  const libraryName = library.libraryName ?? "extension";
  // Each graph's source is evaluated once, on its first run.
  const programs = new WeakMap<ExtensionCompiledGraph, CompiledGraphProgram>();

  const resolve = (asset: string | ExtensionLibraryAsset | null | undefined): ExtensionLibraryAsset | null => {
    if (typeof asset === "string") return byGuid.get(asset) ?? null;
    if (isObject(asset) && typeof asset.guid === "string") return byGuid.get(asset.guid) ?? asset;
    return null;
  };
  const program = (graph: ExtensionCompiledGraph): CompiledGraphProgram => {
    let loaded = programs.get(graph);
    if (!loaded) {
      // Generated from data only by compileExtensionGraph: project text appears in it as JSON string literals.
      loaded = new Function(graph.source)() as CompiledGraphProgram;
      deepFreeze(loaded.nodes);
      programs.set(graph, loaded);
    }
    return loaded;
  };

  const run = async (target: string | ExtensionLibraryAsset, options: ExtensionGraphRunOptions = {}): Promise<unknown> => {
    const asset = resolve(target);
    if (!asset) {
      throw new Error(typeof target === "string"
        ? `Extension library ${libraryName} has no asset ${target}.`
        : `Extension library ${libraryName}: graphs.run needs one of the library's assets or its guid.`);
    }
    const graph = asset.graph;
    if (!graph) throw new Error(`Extension library ${libraryName}: asset ${asset.name} is not a graph.`);
    const entry = options.entry ?? Object.keys(graph.entries)[0];
    if (entry === undefined || !Object.hasOwn(graph.entries, entry)) {
      throw new Error(options.entry === undefined
        ? `Extension library ${libraryName}: graph ${asset.name} has no entry node.`
        : `Extension library ${libraryName}: graph ${asset.name} has no entry node ${options.entry}.`);
    }
    const { nodes, run: start } = program(graph);
    const where = (node: CompiledGraphNode) => `node ${node.title} in ${asset.name}`;
    const owner = Object.freeze({ guid: asset.guid, name: asset.name });
    const signal = options.signal;
    let steps = 0;
    const invoke = (node: CompiledGraphNode, inputs: Record<string, unknown>): unknown => {
      // A stopped run calls no further node: the sentinel unwinds the generated code to `run`.
      if (signal?.aborted) throw GRAPH_RUN_ABORTED;
      const exported = exports();
      const fn = node.call !== null && Object.hasOwn(exported, node.call) ? exported[node.call] : undefined;
      if (typeof fn !== "function") throw new Error(`Extension library ${libraryName} has no function ${String(node.call)} (${where(node)}).`);
      const call: ExtensionGraphNodeCall = Object.freeze({
        fields: node.fields, inputs: Object.freeze(inputs), context: options.context,
        node: Object.freeze({ id: node.id, type: node.type }), asset: owner, execOutputs: node.exec,
      });
      return (fn as (call: ExtensionGraphNodeCall) => unknown)(call);
    };
    const rt: CompiledGraphRuntime = {
      call(index, inputs) {
        const node = nodes[index]!;
        if (node.pure || ++steps % GRAPH_STEPS_PER_YIELD !== 0) return invoke(node, inputs);
        return new Promise((resume) => { setTimeout(resume, 0); }).then(() => invoke(node, inputs));
      },
      next(index, result, targets) {
        if (signal?.aborted) throw GRAPH_RUN_ABORTED;
        const node = nodes[index]!;
        let exec: unknown;
        if (typeof result === "string") exec = result;
        else if (isObject(result)) exec = result.exec;
        else if (result !== undefined && result !== null) {
          throw new Error(`Extension library ${libraryName}: ${where(node)} returned ${describeValue(result)}; `
            + "a graph node returns nothing, an exec output id, or an object with exec and outputs.");
        }
        if (exec === undefined) return targets[0] ?? -1;
        const position = typeof exec === "string" ? node.exec.indexOf(exec) : -1;
        if (position < 0) {
          throw new Error(`Extension library ${libraryName}: ${where(node)} chose the exec output ${describeValue(exec)}, which it does not have; `
            + `its exec outputs are ${node.exec.join(", ")}.`);
        }
        return targets[position] ?? -1;
      },
      out(index, result, id) {
        const node = nodes[index]!;
        if (node.pure) {
          if (node.outputs.length === 1) return result;
          return isObject(result) && Object.hasOwn(result, id) ? result[id] : undefined;
        }
        const outputs = isObject(result) ? result.outputs : undefined;
        return isObject(outputs) && Object.hasOwn(outputs, id) ? outputs[id] : undefined;
      },
    };
    if (signal?.aborted) return undefined;
    try {
      const result = await start(rt, graph.entries[entry]!);
      return signal?.aborted ? undefined : result;
    } catch (error) {
      if (error === GRAPH_RUN_ABORTED) return undefined;
      throw error;
    }
  };

  return Object.freeze({
    settings: Object.freeze({ ...library.settings }),
    assets: Object.freeze({
      list: (type?: string) => Object.freeze(assets.filter((asset) => type === undefined || asset.type === type)),
      get: (guid: string) => byGuid.get(guid) ?? null,
    }),
    graphs: Object.freeze({
      has: (target: string | ExtensionLibraryAsset, entry?: string) => {
        const graph = resolve(target)?.graph;
        if (!graph) return false;
        return entry === undefined ? Object.keys(graph.entries).length > 0 : Object.hasOwn(graph.entries, entry);
      },
      run,
    }),
    objects: extensionObjects(libraryName, library.classes ?? [], runtime),
  });
}

/** Thrown inside a graph run whose `signal` was aborted; `run` resolves `undefined` on it. */
const GRAPH_RUN_ABORTED: unique symbol = Symbol("extension graph run aborted");

/**
 * `objects` of one library: properties and events addressed by manifest id on
 * an instance of one of the library's classes (or a subclass of one), mapped
 * to the runtime names the class compiles to.
 */
function extensionObjects(
  libraryName: string,
  classes: readonly ExtensionLibraryClass[],
  runtime: ExtensionObjectRuntime | undefined,
): ExtensionHostModule["objects"] {
  const prefix = `Extension library ${libraryName}: `;
  const runtimeOrThrow = (): ExtensionObjectRuntime => {
    if (!runtime) throw new Error(`${prefix}objects is available only while a game runs.`);
    return runtime;
  };
  /** The library class `instance` is, preferring one that declares `member`; throws when it is none of them. */
  const classOf = (lent: ExtensionObjectRuntime, instance: unknown, declares: (owner: ExtensionLibraryClass) => boolean): ExtensionLibraryClass => {
    const owners = classes.filter((owner) => lent.isA(instance, owner.id));
    const owner = owners.find(declares) ?? owners[0];
    if (!owner) throw new Error(`${prefix}that value is not an object of a class this extension declares.`);
    return owner;
  };
  const propertyOf = (lent: ExtensionObjectRuntime, instance: unknown, id: string) => {
    const owner = classOf(lent, instance, (entry) => entry.properties.some((property) => property.id === id));
    const property = owner.properties.find((entry) => entry.id === id);
    if (!property) throw new Error(`${prefix}class ${owner.displayName} declares no property ${id}.`);
    return { owner, property };
  };
  const get = (instance: unknown, id: string): unknown => {
    const lent = runtimeOrThrow();
    return lent.getVariable(instance, propertyOf(lent, instance, id).property.variable);
  };
  return Object.freeze({
    fire(instance: unknown, id: string, values: Readonly<Record<string, unknown>> = {}): void {
      const lent = runtimeOrThrow();
      const owner = classOf(lent, instance, (entry) => entry.events.some((event) => event.id === id));
      const event = owner.events.find((entry) => entry.id === id);
      if (!event) throw new Error(`${prefix}class ${owner.displayName} declares no event ${id}.`);
      const positional = event.pins.map((pin) => (isObject(values) && Object.hasOwn(values, pin) ? values[pin] : undefined));
      lent.fireDispatcher(instance, event.dispatcher, positional);
    },
    get,
    set(instance: unknown, id: string, value: unknown): void {
      const lent = runtimeOrThrow();
      lent.setVariable(instance, propertyOf(lent, instance, id).property.variable, value);
    },
    require(instance: unknown, id: string): unknown {
      const lent = runtimeOrThrow();
      const { owner, property } = propertyOf(lent, instance, id);
      const value = lent.getVariable(instance, property.variable);
      if (value === null || value === undefined || value === "") {
        throw new Error(`${owner.displayName}: ${property.displayName} is not set. `
          + `Set it on the Create Object node, or with Set ${property.displayName}, before this call.`);
      }
      return value;
    },
  });
}

/** `extensions.<libraryName>` → that library's exports. */
export type ExtensionLibraries = Readonly<Record<string, Readonly<Record<string, unknown>>>>;

/** Free names every extension module sees beside `exports`, `module` and `require`. */
export type ExtensionModuleScope = Readonly<Record<string, unknown>>;

/**
 * Evaluates a linked bundle with CommonJS semantics (one instance per module,
 * cycles see partial exports) and returns the entry's exports. Extensions are
 * trusted code, not a sandbox.
 */
export function evaluateExtensionBundle(
  bundle: ExtensionModuleBundle,
  label: string,
  scope: ExtensionModuleScope = {},
  hostModules: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> {
  const modules = new Map(bundle.modules.map((module) => [module.path, module]));
  const instances = new Map<string, { exports: Record<string, unknown> }>();
  const names = Object.keys(scope);
  const values = names.map((name) => scope[name]);
  const load = (path: string): Record<string, unknown> => {
    const existing = instances.get(path);
    if (existing) return existing.exports;
    const module = modules.get(path);
    if (!module) throw new Error(`Extension module is missing: ${path}`);
    const instance = { exports: {} as Record<string, unknown> };
    instances.set(path, instance);
    const require = (specifier: unknown) => {
      if (typeof specifier !== "string" || !Object.hasOwn(module.imports, specifier)) {
        throw new Error(`Extension module ${path} cannot import ${String(specifier)}.`);
      }
      const target = module.imports[specifier]!;
      if (target.startsWith("haptic:")) {
        if (!Object.hasOwn(hostModules, target)) {
          if (target === EXTENSION_UI_HOST_MODULE || target.startsWith(`${EXTENSION_UI_HOST_MODULE}/`)) {
            throw new Error(`${EXTENSION_UI_HOST_MODULE} is available in editor code only.`);
          }
          throw new Error(`${target} is available in game code only. Editor code reads its settings with api.settings.`);
        }
        return hostModules[target];
      }
      return load(target);
    };
    const evaluate = new Function("exports", "module", "require", ...names,
      `${module.code}\n//# sourceURL=haptic-extension:///${encodeURIComponent(label)}/${module.path}`);
    evaluate(instance.exports, instance, require, ...values);
    return instance.exports;
  };
  return load(bundle.entry);
}

/**
 * Evaluates game libraries in the given order (dependencies first). Each module
 * sees the libraries loaded before it as `extensions`: a frozen snapshot, so a
 * library can neither add, replace nor remove another's entry. Each library's
 * exports are frozen once it has loaded, so no later code changes them; the
 * result is frozen too. A library that fails is passed to `onError` and left
 * out (without `onError` it throws), so independent libraries still load.
 * `runtime` lets each library reach the objects of its classes.
 */
export function loadExtensionGameLibraries(
  libraries: readonly ExtensionGameLibrary[],
  onError?: (error: Error) => void,
  runtime?: ExtensionObjectRuntime,
): ExtensionLibraries {
  const extensions = Object.create(null) as Record<string, Readonly<Record<string, unknown>>>;
  for (const library of libraries) {
    try {
      if (Object.hasOwn(extensions, library.libraryName)) {
        throw new Error(`Library Name ${library.libraryName} is already used.`);
      }
      const loaded = Object.freeze(Object.assign(Object.create(null) as Record<string, Readonly<Record<string, unknown>>>, extensions));
      extensions[library.libraryName] = Object.freeze(evaluateExtensionBundle(library.bundle, library.label, { extensions: loaded },
        { [EXTENSION_HOST_MODULE]: extensionHostModule(library, () => extensions[library.libraryName] ?? {}, runtime) }));
    } catch (cause) {
      const error = new Error(`Extension ${library.label} failed to load: ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
      if (!onError) throw error;
      onError(error);
    }
  }
  return Object.freeze(extensions);
}
