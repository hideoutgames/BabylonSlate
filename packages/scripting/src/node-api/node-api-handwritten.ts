/**
 * Functions of the node API that no node compiles to: written here, in the same shape as a compiled
 * node function (`function (ctx, …)` over `ctx` members only), and listed with the rest.
 */
import { COW_HELPERS } from "../cow-helpers";
import type { NodeApiFunction } from "./node-api-build";
import { NODE_API_INPUT } from "./node-api-input";

/** The callee of `loadAsset`, as code writes it. */
export const LOAD_ASSET_CALL = "Engine.Assets.loadAsset";
/** The callees of the Global Event functions, as code writes them. */
export const GLOBAL_EVENT_CALL = "Engine.GlobalEvents.call";
export const GLOBAL_EVENT_BIND = "Engine.GlobalEvents.bind";

/**
 * What a Global Event function knows of the events it may name, written by the compiler as its hidden argument (a
 * JSON literal): one event, for a literal reference, or every event of the project, for a reference built at runtime.
 * `kind` is what a value must be (`number`, `string`, `boolean`, `vector`, `object`, `reference`, `array`, `map`,
 * `any`); `type` names it in messages.
 */
export interface GlobalEventTable {
  guid: string;
  name: string;
  fields: Array<{ id: string; name: string; kind: string; type: string }>;
}

/**
 * `Engine.Assets.loadAsset(reference, type?)`: the value an asset or class pin holds for the asset an Asset
 * Reference (`<path>#<guid>`, or a bare guid) names: a Class or Code asset's class id, any other asset's guid. Play
 * and exported games load a Code class's dependencies with it, so this resolves and never waits. `type` (an asset
 * type, or `Class`) checks the asset's type. The compiler passes the type argument written at the call
 * (`loadAsset<Texture>(…)`) as `type` and where the call is as a third, hidden argument, for the error messages.
 */
const LOAD_ASSET_SOURCE = `(() => {
  const fail = (message, where) => { throw new Error("Engine.Assets.loadAsset: " + message + (where ? " (" + where + ")" : "") + "."); };
  return function (ctx, reference, type, where) {
    const text = typeof reference === "string" ? reference.trim() : "";
    const hash = text.lastIndexOf("#");
    const guid = (hash >= 0 ? text.slice(hash + 1) : text).trim();
    if (!guid || /[\\s#]/.test(guid)) fail(JSON.stringify(String(reference)) + " is not an Asset Reference", where);
    const label = (hash >= 0 ? text.slice(0, hash).trim() : "") || guid;
    const data = ctx.assetRegistry.getAssetData(guid);
    if (!data.Asset) fail("the asset " + label + " is not in this game", where);
    const actual = data.Type === "Class" || data.Type === "Code" ? "Class" : data.Type;
    if (type !== undefined && type !== null && type !== "" && type !== actual) fail("expected " + type + ", but " + label + " is " + actual, where);
    return actual === "Class" ? data.Class : guid;
  };
})()`;

/**
 * The shared part of the Global Event functions: the event a reference names in the compiler's table (one event, or a
 * list), the kind of a value, and the error each problem throws (with where the call is).
 */
const GLOBAL_EVENT_PRELUDE = `
  const fail = (fn, message, where) => { throw new Error("Engine.GlobalEvents." + fn + ": " + message + (where ? " (" + where + ")" : "") + "."); };
  const eventOf = (fn, reference, table, where) => {
    const text = typeof reference === "string" ? reference.trim() : "";
    const hash = text.lastIndexOf("#");
    const guid = (hash >= 0 ? text.slice(hash + 1) : text).trim();
    const label = (hash >= 0 ? text.slice(0, hash).trim() : "") || guid || JSON.stringify(String(reference));
    const events = Array.isArray(table) ? table : table ? [table] : [];
    const event = guid ? events.find((entry) => entry.guid === guid) : undefined;
    if (!event) fail(fn, label + " is not a Global Event", where);
    return event;
  };
  const kindOf = (value) => {
    if (value === null || value === undefined) return "null";
    if (Array.isArray(value)) return "array";
    if (value instanceof Map) return "map";
    if (typeof value !== "object") return typeof value;
    if (typeof value.classId === "string" && value.variables instanceof Map) return "reference";
    return typeof value.x === "number" || typeof value.pitch === "number" ? "vector" : "object";
  };
  const fits = (kind, value) => {
    const actual = kindOf(value);
    if (kind === "any") return true;
    if (kind === "reference") return actual === "reference" || actual === "null";
    if (kind === "object") return actual === "object" || actual === "vector";
    return actual === kind;
  };
  ${COW_HELPERS}
  const handOver = (value, toCode) => Array.isArray(value) || value instanceof Map ? __cowShare(value, toCode) : __cowCode.copy(value);`;

/**
 * `Engine.GlobalEvents.call(reference, fields?, table, where)`: Call Global <Name> from code. `fields` is keyed by
 * field name; every field of the event's current fields must be there with a value of its kind, and no other key, or
 * the call throws and nothing is delivered. The arguments then go by field id, containers shared, as the Call node's,
 * and vectors and Structures copied.
 */
const GLOBAL_EVENT_CALL_SOURCE = `(() => {${GLOBAL_EVENT_PRELUDE}
  return function (ctx, reference, fields, table, where) {
    const event = eventOf("call", reference, table, where);
    const given = fields === undefined || fields === null ? {} : fields;
    if (typeof given !== "object" || Array.isArray(given)) fail("call", "Global " + event.name + " takes its fields as an object keyed by field name", where);
    const names = new Set(event.fields.map((field) => field.name));
    for (const key of Object.keys(given)) if (!names.has(key)) fail("call", "Global " + event.name + " has no field " + key, where);
    const args = {};
    for (const field of event.fields) {
      if (!Object.prototype.hasOwnProperty.call(given, field.name)) fail("call", "Global " + event.name + " expects " + field.name + " (" + field.type + ")", where);
      const value = given[field.name];
      if (!fits(field.kind, value)) fail("call", "Global " + event.name + " expects " + field.name + " (" + field.type + "), not " + kindOf(value), where);
      args[field.id] = handOver(value);
    }
    ctx.callGlobalEvent(event.guid, args);
  };
})()`;

/**
 * `Engine.GlobalEvents.bind(reference, handler, table, where, scope)`: `handler` receives Global Event calls as a call
 * on the object running the code, with the fields keyed by name; returns the function that unbinds it. Binding one
 * handler twice for one event and object binds it once.
 */
const GLOBAL_EVENT_BIND_SOURCE = `(() => {${GLOBAL_EVENT_PRELUDE}
  const bound = new WeakMap();
  return function (ctx, reference, handler, table, where, scope) {
    const event = eventOf("bind", reference, table, where);
    if (typeof handler !== "function") fail("bind", "the handler of Global " + event.name + " is not a function", where);
    const self = ctx.self;
    let entries = bound.get(handler);
    if (!entries) bound.set(handler, entries = []);
    const existing = entries.find((entry) => entry.guid === event.guid && entry.self === self && entry.live);
    if (existing) return existing.unbind;
    const unbind = scope.bindGlobalEvent(event.guid, (args) => {
      const named = {};
      for (const field of event.fields) named[field.name] = handOver(args[field.id], true);
      return handler(named);
    });
    if (!unbind) fail("bind", "only a class with an object can receive Global " + event.name, where);
    const entry = { guid: event.guid, self, live: true, unbind: () => { entry.live = false; unbind(); } };
    entries.push(entry);
    return entry.unbind;
  };
})()`;

/**
 * What an interface's name is in Code (the compiler's `codeInterfaceValueSource`): its asset guid, and each function by
 * its camelCase name with its name, its inputs' names in order and its outputs (camelCase field, pin name, default).
 */
const INTERFACE_PRELUDE = `
  const fail = (fn, message) => { throw new Error("Engine.Interfaces." + fn + ": " + message + "."); };
  const interfaceOf = (fn, iface) => {
    if (!iface || typeof iface !== "object" || typeof iface.guid !== "string" || !iface.methods) fail(fn, "the second argument is not a Script Interface; write its name, such as Interactable");
    return iface;
  };`;

/**
 * `Engine.Interfaces.call(target, iface, method, ...args)`: Call Interface <Function> on `target`, as the node does:
 * the arguments are the function's inputs in order; a target that does not implement it (or none) runs nothing and its
 * outputs read their defaults. Returns nothing, the one output's value, or an object of the outputs by camelCase name;
 * for an implementation that waits a Promise of that, which Code that does not await it hears nothing of when it is cancelled.
 * What goes in and comes out is copied, as when Code calls the function itself (`ScriptHost.callGraphFunction`).
 */
const INTERFACE_CALL_SOURCE = `(() => {${INTERFACE_PRELUDE}
  ${COW_HELPERS}
  return function (ctx, target, iface, method, ...args) {
    const known = interfaceOf("call", iface);
    const fn = typeof method === "string" && Object.prototype.hasOwnProperty.call(known.methods, method) ? known.methods[method] : undefined;
    if (!fn) fail("call", known.name + " has no function " + String(method));
    const inputs = {};
    fn.inputs.forEach((name, index) => { inputs[name] = __cowCode.copy(args[index]); });
    const resultOf = (outputs) => {
      const read = (output) => outputs[output.output] === undefined ? output.fallback() : __cowCode.copy(outputs[output.output]);
      if (fn.outputs.length === 0) return undefined;
      if (fn.outputs.length === 1) return read(fn.outputs[0]);
      const result = {};
      for (const output of fn.outputs) result[output.field] = read(output);
      return result;
    };
    const outputs = ctx.callInterface(target ?? null, known.guid, fn.name, inputs, true) ?? {};
    if (typeof outputs.then !== "function") return resultOf(outputs);
    const later = new Promise((resolve, reject) => { outputs.then((late) => resolve(resultOf(late)), reject); });
    later.catch(() => undefined);
    return later;
  };
})()`;

/**
 * `Engine.Interfaces.implements(target, iface)`: whether `target`'s class implements the interface (its own or a parent's
 * Interfaces, or a Code class's `implements`); false for none and for a destroyed object, as Cast to fails on one.
 */
const INTERFACE_IMPLEMENTS_SOURCE = `(() => {${INTERFACE_PRELUDE}
  return function (ctx, target, iface) {
    const known = interfaceOf("implements", iface);
    if (!target || typeof target !== "object" || target.destroyed === true) return false;
    return Array.isArray(target.implementedInterfaces) && target.implementedInterfaces.includes(known.guid);
  };
})()`;

/**
 * `Engine.Subsystems.get(classValue)`: Get <Subsystem> for the class passed (a class value or a class pin's value), as
 * the node: the live Game or Scene Subsystem of that class or a subclass, or null.
 */
const SUBSYSTEM_GET_SOURCE = "function (ctx, classValue) { return ctx.getSubsystem(classValue); }";

/** A class value: a project class by name (its constructor's type) or any class pin value (`code-api-class-generics`). */
const CLASS_GENERIC = "C extends Class | (abstract new (...args: any) => any) = Class";
const INSTANCE_OF = "(C extends abstract new (...args: any) => infer I ? I : any)";

/**
 * The Save Game field functions: the field named `field` in the default Save Game (as its Get and Set Save nodes are
 * set up for it: permanent id, type and container), else `field` taken as a permanent id (a field the Save Game no
 * longer has, inside a migration), passed to the context member the node calls, so values are checked, converted and
 * refused (`Unknown save field: …`) as the node's are. A write stores a copy, and a read gives one.
 */
const SAVE_FIELD_PRELUDE = `
  ${COW_HELPERS}
  const fieldOf = (ctx, field) => ctx.saveGameFieldNamed(field) ?? { id: String(field), type: "string", container: "single" };`;

const GET_SAVE_FIELD_SOURCE = `(() => {${SAVE_FIELD_PRELUDE}
  return function (ctx, field) {
    const found = fieldOf(ctx, field);
    return __cowCode.copy(ctx.getSaveField(found.id, found.type, found.container));
  };
})()`;

const SET_SAVE_FIELD_SOURCE = `(() => {${SAVE_FIELD_PRELUDE}
  return function (ctx, field, value) {
    const found = fieldOf(ctx, field);
    ctx.setSaveField(found.id, value, found.type, found.container);
  };
})()`;

const GET_MIGRATION_FIELD_SOURCE = `(() => {${SAVE_FIELD_PRELUDE}
  return function (ctx, field) {
    const found = fieldOf(ctx, field);
    return __cowCode.copy(ctx.getSaveMigrationField(found.id, found.type, found.container));
  };
})()`;

const SET_MIGRATION_FIELD_SOURCE = `(() => {${SAVE_FIELD_PRELUDE}
  return function (ctx, field, value) {
    const found = fieldOf(ctx, field);
    ctx.setSaveMigrationField(found.id, value, found.type, found.container);
  };
})()`;

/**
 * `Engine.Array.findArrayItemByField(array, field, value)`: Find Array Item by Field in code, the field named rather
 * than picked: the first item whose field `field` equals `value`, with its index; `{ item: null, index: -1, found:
 * false }` when none does. Values compare as the node compares them: Vectors, Rotators, Colors, Transforms and
 * Structures (plain objects, Arrays and Maps inside them included) by value, object references and the rest by `===`.
 */
const FIND_ARRAY_ITEM_BY_FIELD_SOURCE = `(() => {
  const has = Object.prototype.hasOwnProperty;
  const isReference = (v) => typeof v.classId === "string" && v.variables instanceof Map;
  const same = (a, b) => {
    if (a === b) return true;
    if (a === null || b === null || typeof a !== "object" || typeof b !== "object" || isReference(a) || isReference(b)) return false;
    if (a instanceof Map || b instanceof Map) {
      if (!(a instanceof Map && b instanceof Map) || a.size !== b.size) return false;
      for (const [key, entry] of a) if (!b.has(key) || !same(entry, b.get(key))) return false;
      return true;
    }
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    const keys = Object.keys(a);
    if (keys.length !== Object.keys(b).length) return false;
    for (const key of keys) if (!has.call(b, key) || !same(a[key], b[key])) return false;
    return true;
  };
  return function (ctx, array, field, value) {
    const name = String(field);
    if (Array.isArray(array)) {
      for (let index = 0; index < array.length; index++) {
        const item = array[index];
        if (item !== null && typeof item === "object" && (same(item[name], value) || (value !== value && item[name] !== item[name]))) return { item, index, found: true };
      }
    }
    return { item: null, index: -1, found: false };
  };
})()`;

/**
 * `Engine.Random.shuffleArray(array)`: Shuffle Array in code, on the array itself rather than a variable passed by
 * reference: its items put in a random order in place, from the global seed, with the node's draw (`randomDraw`), so a
 * graph and a Code class given the same seed and the same calls get the same order. Anything but an array is left alone.
 */
const SHUFFLE_ARRAY_SOURCE = `function (ctx, array) {
  if (!Array.isArray(array)) return;
  const shuffled = ctx.randomDraw("shuffle", array);
  for (let index = 0; index < shuffled.length; index++) array[index] = shuffled[index];
}`;

/** The hand-written function a node set up in its properties is replaced by, by node id: what its exclusion names. */
export const NODE_API_HANDWRITTEN_FOR: Readonly<Record<string, string>> = {
  "saveGame.isLoading": "Engine.SaveGame.isLoading",
  "saveGame.getField": "Engine.SaveGame.getSaveField",
  "saveGame.setField": "Engine.SaveGame.setSaveField",
  "saveGame.migrationGetField": "Engine.SaveGame.getMigrationField",
  "saveGame.migrationSetField": "Engine.SaveGame.setMigrationField",
  "array.findByField": "Engine.Array.findArrayItemByField",
};

/** A Save Game field function, by its node's title. */
function saveFieldFunction(name: string, title: string, write: boolean, source: string, description: string): NodeApiFunction {
  const graphNodes = Object.entries(NODE_API_HANDWRITTEN_FOR).flatMap(([node, call]) => call === `Engine.SaveGame.${name}` ? [node] : []);
  return {
    id: `handwritten:Engine.SaveGame.${name}`,
    title,
    namespace: "SaveGame",
    name,
    params: [
      { name: "field", type: "String", optional: false },
      ...(write ? [{ name: "value", type: "any", optional: false }] : []),
    ],
    returns: write ? "void" : "T",
    fields: [],
    description,
    async: false,
    source,
    usesContext: true,
    handWritten: true,
    graphNodes,
    declaration: write ? `${name}(field: string, value: unknown): void;` : `${name}<T = unknown>(field: string): T;`,
  };
}

export const NODE_API_HANDWRITTEN: readonly NodeApiFunction[] = [
  {
    id: "handwritten:Engine.SaveGame.isLoading",
    title: "Is Loading",
    namespace: "SaveGame",
    name: "isLoading",
    params: [],
    returns: "Bool",
    fields: [],
    description: "Whether the game loads a save or a streamed Scene restores its kept state right now, as the Is Loading node tells.",
    async: false,
    source: "function (ctx) { return ctx.isLoading(); }",
    usesContext: true,
    handWritten: true,
    graphNodes: ["saveGame.isLoading"],
    declaration: "isLoading(): boolean;",
  },
  saveFieldFunction("getSaveField", "Get Save Field", false, GET_SAVE_FIELD_SOURCE,
    "The value of the default Save Game's field with this name, as its Get Save node reads it."),
  saveFieldFunction("setSaveField", "Set Save Field", true, SET_SAVE_FIELD_SOURCE,
    "Sets the default Save Game's field with this name, as its Set Save node does."),
  saveFieldFunction("getMigrationField", "Get Migration Field", false, GET_MIGRATION_FIELD_SOURCE,
    "Inside saveMigration: the staged save's field with this name, or with this permanent ID for a removed field."),
  saveFieldFunction("setMigrationField", "Set Migration Field", true, SET_MIGRATION_FIELD_SOURCE,
    "Inside saveMigration: sets the staged save's field with this name, or with this permanent ID."),
  {
    id: "handwritten:Engine.Array.findArrayItemByField",
    title: "Find Array Item by Field",
    namespace: "Array",
    name: "findArrayItemByField",
    params: [
      { name: "array", type: "any[]", optional: false },
      { name: "field", type: "String", optional: false },
      { name: "value", type: "any", optional: false },
    ],
    returns: "{ item: any, index: Int, found: Bool }",
    fields: ["item", "index", "found"],
    description: "The first item whose field with this name equals the value, with its index, as Find Array Item by Field finds it.",
    async: false,
    source: FIND_ARRAY_ITEM_BY_FIELD_SOURCE,
    usesContext: false,
    handWritten: true,
    graphNodes: ["array.findByField"],
    declaration: "findArrayItemByField<T = any>(array: readonly T[], field: string, value: unknown): { item: T | null; index: number; found: boolean };",
  },
  {
    id: "handwritten:Engine.Random.shuffleArray",
    title: "Shuffle Array",
    namespace: "Random",
    name: "shuffleArray",
    params: [{ name: "array", type: "any[]", optional: false }],
    returns: "void",
    fields: [],
    description: "Puts the items of the array in a random order, in place, as Shuffle Array does to its variable.",
    async: false,
    source: SHUFFLE_ARRAY_SOURCE,
    usesContext: true,
    handWritten: true,
    graphNodes: ["random.shuffleArray"],
    declaration: "shuffleArray(array: unknown[]): void;",
  },
  {
    id: "handwritten:Engine.Assets.loadAsset",
    title: "Load Asset",
    namespace: "Assets",
    name: "loadAsset",
    params: [
      { name: "reference", type: "String", optional: false },
      { name: "type", type: "String", optional: true },
    ],
    returns: "T",
    fields: [],
    description: "The asset an Asset Reference names, as asset and class pins take it; with a type, checks the asset is of it.",
    async: false,
    source: LOAD_ASSET_SOURCE,
    usesContext: true,
    handWritten: true,
    hiddenParams: 1,
    declaration: "loadAsset<T = unknown>(reference: string, type?: string): T;",
  },
  {
    id: "handwritten:Engine.GlobalEvents.call",
    title: "Call Global Event",
    namespace: "GlobalEvents",
    name: "call",
    params: [
      { name: "reference", type: "String", optional: false },
      { name: "fields", type: "any", optional: true },
    ],
    returns: "void",
    fields: [],
    description: "Calls a Global Event, as Call Global does, with its fields keyed by name.",
    async: false,
    source: GLOBAL_EVENT_CALL_SOURCE,
    usesContext: true,
    handWritten: true,
    graphNodes: ["globalEvent.call"],
    hiddenParams: 2,
    declaration: "call<TFields = Record<string, unknown>>(reference: string, fields?: TFields): void;",
  },
  {
    id: "handwritten:Engine.GlobalEvents.bind",
    title: "Bind Global Event",
    namespace: "GlobalEvents",
    name: "bind",
    params: [
      { name: "reference", type: "String", optional: false },
      { name: "handler", type: "any", optional: false },
    ],
    returns: "() => void",
    fields: [],
    description: "Receives a Global Event on this object, its fields keyed by name; returns the function that unbinds it.",
    async: false,
    source: GLOBAL_EVENT_BIND_SOURCE,
    usesContext: true,
    handWritten: true,
    graphNodes: ["globalEvent.event"],
    hiddenParams: 2,
    passesScope: true,
    declaration: "bind<TFields = Record<string, unknown>>(reference: string, handler: (fields: TFields) => void): () => void;",
  },
  {
    id: "handwritten:Engine.Interfaces.call",
    title: "Call Interface",
    namespace: "Interfaces",
    name: "call",
    params: [
      { name: "target", type: "Object", optional: false },
      { name: "iface", type: "any", optional: false },
      { name: "method", type: "String", optional: false },
      { name: "...args", type: "any", optional: false },
    ],
    returns: "any",
    fields: [],
    description: "Calls a Script Interface's function on an object, as Call Interface does; an object that does not implement it returns the outputs' defaults. Gives a Promise when the function waits: use `await`.",
    async: false,
    source: INTERFACE_CALL_SOURCE,
    usesContext: true,
    handWritten: true,
    graphNodes: ["interface.call"],
    rest: true,
    declaration: "call<I, K extends keyof I & string>(target: any, iface: HapticInterface<I>, method: K, ...args: I[K] extends (...args: infer A) => any ? A : never): I[K] extends (...args: any) => infer R ? R : never;",
  },
  {
    id: "handwritten:Engine.Interfaces.implements",
    title: "Implements Interface",
    namespace: "Interfaces",
    name: "implements",
    params: [
      { name: "target", type: "Object", optional: false },
      { name: "iface", type: "any", optional: false },
    ],
    returns: "Bool",
    fields: [],
    description: "Whether an object's class implements a Script Interface.",
    async: false,
    source: INTERFACE_IMPLEMENTS_SOURCE,
    usesContext: false,
    handWritten: true,
    declaration: "implements<I>(target: any, iface: HapticInterface<I>): boolean;",
  },
  {
    id: "handwritten:Engine.Subsystems.get",
    title: "Get Subsystem",
    namespace: "Subsystems",
    name: "get",
    params: [{ name: "classValue", type: "Class", optional: false }],
    returns: "Object",
    fields: [],
    description: "The Game or Scene Subsystem of a class, as Get <Subsystem> gives it, or null.",
    async: false,
    source: SUBSYSTEM_GET_SOURCE,
    usesContext: true,
    handWritten: true,
    graphNodes: ["subsystem.get"],
    declaration: `get<${CLASS_GENERIC}>(classValue: C): ${INSTANCE_OF} | null;`,
  },
  ...NODE_API_INPUT,
];
