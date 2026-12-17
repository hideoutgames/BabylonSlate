/**
 * Functions of the node API that no node compiles to: written here, in the same shape as a compiled
 * node function (`function (ctx, …)` over `ctx` members only), and listed with the rest.
 */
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
  const cowUnique = (globalThis[Symbol.for("haptic.cow.unique")] ??= new WeakSet());
  const share = (value) => { if (value !== null && typeof value === "object") cowUnique.delete(value); return value; };`;

/**
 * `Engine.GlobalEvents.call(reference, fields?, table, where)`: Call Global <Name> from code. `fields` is keyed by
 * field name; every field of the event's current fields must be there with a value of its kind, and no other key, or
 * the call throws and nothing is delivered. The arguments then go by field id, containers shared, as the Call node's.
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
      args[field.id] = share(value);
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
      for (const field of event.fields) named[field.name] = args[field.id];
      return handler(named);
    });
    if (!unbind) fail("bind", "only a class with an object can receive Global " + event.name, where);
    const entry = { guid: event.guid, self, live: true, unbind: () => { entry.live = false; unbind(); } };
    entries.push(entry);
    return entry.unbind;
  };
})()`;

/**
 * The Save Game field functions: the field named `field` in the default Save Game (as its Get and Set Save nodes are
 * set up for it: permanent id, type and container), else `field` taken as a permanent id (a field the Save Game no
 * longer has, inside a migration), passed to the context member the node calls, so values are checked, converted and
 * refused (`Unknown save field: …`) as the node's are.
 */
const SAVE_FIELD_PRELUDE = `
  const fieldOf = (ctx, field) => ctx.saveGameFieldNamed(field) ?? { id: String(field), type: "string", container: "single" };`;

const GET_SAVE_FIELD_SOURCE = `(() => {${SAVE_FIELD_PRELUDE}
  return function (ctx, field) {
    const found = fieldOf(ctx, field);
    return ctx.getSaveField(found.id, found.type, found.container);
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
    return ctx.getSaveMigrationField(found.id, found.type, found.container);
  };
})()`;

const SET_MIGRATION_FIELD_SOURCE = `(() => {${SAVE_FIELD_PRELUDE}
  return function (ctx, field, value) {
    const found = fieldOf(ctx, field);
    ctx.setSaveMigrationField(found.id, value, found.type, found.container);
  };
})()`;

/** The hand-written function a node set up in its properties is replaced by, by node id: what its exclusion names. */
export const NODE_API_HANDWRITTEN_FOR: Readonly<Record<string, string>> = {
  "saveGame.getField": "Engine.SaveGame.getSaveField",
  "saveGame.setField": "Engine.SaveGame.setSaveField",
  "saveGame.migrationGetField": "Engine.SaveGame.getMigrationField",
  "saveGame.migrationSetField": "Engine.SaveGame.setMigrationField",
};

/** A Save Game field function, by its node's title. */
function saveFieldFunction(name: string, title: string, write: boolean, source: string, description: string): NodeApiFunction {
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
    declaration: write ? `${name}(field: string, value: unknown): void;` : `${name}<T = unknown>(field: string): T;`,
  };
}

export const NODE_API_HANDWRITTEN: readonly NodeApiFunction[] = [
  saveFieldFunction("getSaveField", "Get Save Field", false, GET_SAVE_FIELD_SOURCE,
    "The value of the default Save Game's field with this name, as its Get Save node reads it."),
  saveFieldFunction("setSaveField", "Set Save Field", true, SET_SAVE_FIELD_SOURCE,
    "Sets the default Save Game's field with this name, as its Set Save node does."),
  saveFieldFunction("getMigrationField", "Get Migration Field", false, GET_MIGRATION_FIELD_SOURCE,
    "Inside saveMigration: the staged save's field with this name, or with this permanent ID for a removed field."),
  saveFieldFunction("setMigrationField", "Set Migration Field", true, SET_MIGRATION_FIELD_SOURCE,
    "Inside saveMigration: sets the staged save's field with this name, or with this permanent ID."),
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
    hiddenParams: 2,
    passesScope: true,
    declaration: "bind<TFields = Record<string, unknown>>(reference: string, handler: (fields: TFields) => void): () => void;",
  },
  ...NODE_API_INPUT,
];
