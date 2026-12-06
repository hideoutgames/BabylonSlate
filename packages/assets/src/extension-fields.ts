import { EXTENSION_GRAPH_PAYLOAD_KEY, isExtensionJsonValue, type ExtensionJsonValue } from "@haptic/core";
import { normalizeExtensionClasses, normalizeExtensionEnums } from "./extension-classes";
import { normalizeExtensionGraphTypes, type ExtensionGraphTypeContribution } from "./extension-graph-types";
import { normalizeExtensionCall, type ExtensionPinScope } from "./extension-pin-types";

/**
 * The declarative field schema extensions use for Project Settings categories
 * and command dialogs. The editor renders fields with its own components;
 * values are plain data, so they persist in project.json and reach games.
 */
export type ExtensionFieldValue = ExtensionJsonValue;
export type ExtensionFieldValues = Record<string, ExtensionJsonValue>;

interface ExtensionFieldBase {
  /** Value key, unique within its form. */
  id: string;
  label: string;
  /** One short sentence, shown as the label's tooltip. */
  hint?: string;
  /** Text fields only: an empty value blocks the command. */
  required?: boolean;
}

export type ExtensionField =
  | (ExtensionFieldBase & { type: "text" | "multiline"; default: string })
  | (ExtensionFieldBase & { type: "code"; language: "javascript" | "glsl"; default: string })
  | (ExtensionFieldBase & { type: "number"; default: number; min?: number; max?: number; integer: boolean; unit?: string })
  | (ExtensionFieldBase & { type: "toggle"; default: boolean })
  | (ExtensionFieldBase & { type: "choice"; default: string; options: { value: string; label: string }[] })
  /** A guid of an asset whose header type is one of `assetTypes`, or null. */
  | (ExtensionFieldBase & { type: "asset"; assetTypes: string[]; default: string | null })
  | (ExtensionFieldBase & { type: "vector2"; default: [number, number]; unit?: string })
  | (ExtensionFieldBase & { type: "vector3"; default: [number, number, number]; unit?: string })
  /** RGBA, each 0..1. */
  | (ExtensionFieldBase & { type: "color"; default: [number, number, number, number] })
  /** `editor`: a property editor the extension registers shows the list in place of the built-in list editor. */
  | (ExtensionFieldBase & {
    type: "list"; of: ExtensionListItems; default: ExtensionJsonValue[]; minItems?: number; maxItems?: number; editor?: string;
  })
  /** Rendered by the property editor the extension registers as `editor`. */
  | (ExtensionFieldBase & { type: "custom"; editor: string; default: ExtensionJsonValue });

/**
 * What a list field holds: single values of one field (manifest `item`), or
 * objects of several fields (manifest `fields`) carrying a reserved, stable `id`.
 */
export type ExtensionListItems =
  | { kind: "value"; field: ExtensionField }
  | { kind: "struct"; fields: ExtensionField[]; labelField?: string };

export type ExtensionFieldType = ExtensionField["type"];

export interface ExtensionSettingsSection {
  id: string;
  title: string;
  fields: ExtensionField[];
}

/** A Project Settings category an extension adds while it is enabled. */
export interface ExtensionSettingsContribution {
  /** Category name in Project Settings, chosen by the extension. */
  title: string;
  sections: ExtensionSettingsSection[];
}

/** Built-in pin types an extension node may declare; each maps to the graph pin type of the same name. */
export const EXTENSION_NODE_PIN_TYPES = ["bool", "int", "float", "string", "vec2", "vec3", "vec4", "rotator", "quat", "transform", "color"] as const;
export type ExtensionNodePinType = (typeof EXTENSION_NODE_PIN_TYPES)[number];

/**
 * One value's type: a built-in pin type, or an object of a class, an asset of a
 * Content Browser type, or a member of an enum. `class`, `assetType` and `enum`
 * are as the manifest names them; `extensionPinTypeSpec` resolves the
 * extension's own asset types and enums.
 */
export type ExtensionPinValueType =
  | ExtensionNodePinType
  | { kind: "object"; class: string }
  | { kind: "asset"; assetType: string }
  | { kind: "enum"; enum: string };

/** A pin's type: one value, or an array of values (never an array of arrays). */
export type ExtensionPinType = ExtensionPinValueType | { kind: "array"; of: ExtensionPinValueType };

export interface ExtensionNodePin {
  /** Argument or result key; a JavaScript identifier, unique across the node's pins. */
  id: string;
  name: string;
  type: ExtensionPinType;
  /** Inputs of bool, int, float and string type only: the literal used while the pin is not wired. */
  default?: string | number | boolean;
}

/** An enum the extension declares; it becomes an Enum asset. Values are member names at run time. */
export interface ExtensionEnumContribution {
  /** Unique within the extension; pins name the enum by it. */
  id: string;
  displayName: string;
  members: { name: string }[];
}

/** A variable of an extension class. */
export interface ExtensionClassProperty {
  /** Unique across the class's members; game code addresses the property by it. */
  id: string;
  displayName: string;
  type: ExtensionPinType;
  /** The object's creator must set it: Create Object shows it as an input that must be set. Never with `default`. */
  required: boolean;
  /** bool, int, float, string and enum (a member name) only. */
  default?: string | number | boolean;
}

/** An event of an extension class: an Event Dispatcher game code fires and graphs bind to. */
export interface ExtensionClassEvent {
  /** Unique across the class's members; game code fires the event by it. */
  id: string;
  displayName: string;
  /** The values it passes; no defaults. */
  pins: ExtensionNodePin[];
}

/** A function of an extension class: calls the game library export `call` with the object first, then its inputs. */
export interface ExtensionClassFunction {
  /** Unique across the class's members. */
  id: string;
  displayName: string;
  /** Class tree and Add Node category. */
  category?: string;
  /** The game library export it calls. */
  call: string;
  /** No exec pins; evaluated where its outputs are read. */
  pure: boolean;
  /** Exec only: awaits the promise the export returns. */
  latent: boolean;
  inputs: ExtensionNodePin[];
  outputs: ExtensionNodePin[];
}

/** A class the extension declares; it becomes a Class asset whose parent is Object. */
export interface ExtensionClassContribution {
  /** The class id: unique within the extension, letters, digits and _. */
  id: string;
  displayName: string;
  properties: ExtensionClassProperty[];
  events: ExtensionClassEvent[];
  functions: ExtensionClassFunction[];
}

/**
 * A Class graph node that calls an export of the extension's game library:
 * inputs are its arguments in order; one output takes the return value, several
 * read the returned object's keys.
 */
export interface ExtensionNodeContribution {
  id: string;
  title: string;
  /** Add Node category; the extension's display name when omitted. */
  category?: string;
  /** One sentence shown as the node title's tooltip. */
  description?: string;
  /** The game library export it calls. */
  call: string;
  /** No exec pins; evaluated where its outputs are read. */
  pure: boolean;
  /** Exec only: awaits the promise the export returns. */
  latent: boolean;
  /** Class ids whose graphs (and subclasses') offer the node; empty means every Class. */
  hosts: string[];
  inputs: ExtensionNodePin[];
  outputs: ExtensionNodePin[];
}

/**
 * Editor menus an extension can add entries to. Each passes the command a
 * context describing what the menu was opened on (see the docs' menu table).
 */
export const EXTENSION_MENU_IDS = [
  "settings",
  "debug",
  "contentBrowser.asset",
  "contentBrowser.folder",
  "contentBrowser.empty",
  "outliner.actor",
  "outliner.folder",
  "viewport",
  "graph.node",
] as const;
export type ExtensionMenuId = (typeof EXTENSION_MENU_IDS)[number];

/** A menu entry that runs one of the extension's registered commands. */
export interface ExtensionMenuContribution {
  menu: ExtensionMenuId;
  /** Id of a command the extension registers with `api.registerCommand`. */
  command: string;
  /** Entry label; the command's title when omitted. */
  title?: string;
}

/**
 * An asset type the extension adds: New Asset creates it, its Details window
 * shows `sections`, and the fields' values are the asset's payload.
 */
export interface ExtensionAssetTypeContribution {
  /** Unique within the extension; the header type is `extension.<extensionGuid>.<id>`. */
  id: string;
  title: string;
  /** New Asset category; the extension's display name when omitted. */
  category?: string;
  /** One sentence shown in New Asset. */
  description?: string;
  /** Icon key; the extension's icon when omitted. */
  iconKey?: string;
  /** On (default): assets stay in the editor. Off: they reach the extension's game library. */
  editorOnly: boolean;
  sections: ExtensionSettingsSection[];
  /** Id of a graph type this extension declares: the asset is a graph of that type. */
  graph?: string;
}

export interface ExtensionContributions {
  settings?: ExtensionSettingsContribution;
  nodes?: ExtensionNodeContribution[];
  menus?: ExtensionMenuContribution[];
  assetTypes?: ExtensionAssetTypeContribution[];
  graphTypes?: ExtensionGraphTypeContribution[];
  enums?: ExtensionEnumContribution[];
  classes?: ExtensionClassContribution[];
}

const FIELD_ID = /^[A-Za-z][A-Za-z0-9_-]*$/;
const FIELD_TYPES: readonly ExtensionFieldType[] = [
  "text", "multiline", "code", "number", "toggle", "choice", "asset", "vector2", "vector3", "color", "list", "custom",
];
/** Key every struct list item keeps its stable id under; never a sub-field id. */
export const EXTENSION_LIST_ITEM_ID = "id";
const LIST_ITEM_ID_PREFIX = "item-";

function record(value: unknown, what: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${what} must be an object.`);
  return value as Record<string, unknown>;
}

function text(value: unknown, what: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(`${what} is required.`);
  return value.trim();
}

function optionalText(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function finite(value: unknown, what: string): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`${what} must be a number.`);
  return value;
}

function finiteVector(value: unknown, length: number): number[] | null {
  return Array.isArray(value) && value.length === length && value.every((entry) => typeof entry === "number" && Number.isFinite(entry))
    ? [...value as number[]] : null;
}

function itemCount(value: unknown, what: string): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) throw new Error(`${what} must be a whole number of 0 or more.`);
  return value;
}

/** Validates one field, filling the type's default where none is given. */
export function normalizeExtensionField(value: unknown): ExtensionField {
  return normalizeField(value, false);
}

/**
 * `inList`: the field is a list's item or one of its item fields, so it cannot
 * be a list itself. A value list's `item` may leave out its id and label.
 */
function normalizeField(value: unknown, inList: boolean, item?: { id: string; label: string }): ExtensionField {
  const raw = record(value, "An extension field");
  const id = raw.id === undefined && item ? item.id : text(raw.id, "Field id");
  if (!FIELD_ID.test(id)) throw new Error(`Field id ${id} must start with a letter and use letters, digits, _ or -.`);
  const type = raw.type as ExtensionFieldType;
  if (!FIELD_TYPES.includes(type)) throw new Error(`Field ${id} has an unknown type: ${String(raw.type)}`);
  const base: ExtensionFieldBase = {
    id,
    label: raw.label === undefined && item ? item.label : text(raw.label, `Field ${id} label`),
    ...(optionalText(raw.hint) ? { hint: optionalText(raw.hint) } : {}),
    ...(raw.required === true ? { required: true } : {}),
  };
  const fallback = raw.default;
  const wrongDefault = () => new Error(`Field ${id} has a default that does not match its type.`);
  const unit = optionalText(raw.unit) ? { unit: optionalText(raw.unit)! } : {};
  switch (type) {
    case "text":
    case "multiline":
    case "code": {
      if (fallback !== undefined && typeof fallback !== "string") throw wrongDefault();
      const defaultValue = (fallback as string | undefined) ?? "";
      if (type !== "code") return { ...base, type, default: defaultValue };
      const language = raw.language ?? "javascript";
      if (language !== "javascript" && language !== "glsl") throw new Error(`Field ${id} language must be javascript or glsl.`);
      return { ...base, type, language, default: defaultValue };
    }
    case "number": {
      const min = finite(raw.min, `Field ${id} min`);
      const max = finite(raw.max, `Field ${id} max`);
      if (min !== undefined && max !== undefined && min > max) throw new Error(`Field ${id} min is above its max.`);
      const integer = raw.integer === true;
      if (fallback !== undefined && (typeof fallback !== "number" || !Number.isFinite(fallback))) throw wrongDefault();
      const defaultValue = clampNumber((fallback as number | undefined) ?? min ?? 0, min, max, integer);
      return { ...base, type, default: defaultValue, integer,
        ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}), ...unit };
    }
    case "toggle":
      if (fallback !== undefined && typeof fallback !== "boolean") throw wrongDefault();
      return { ...base, type, default: (fallback as boolean | undefined) ?? false };
    case "choice": {
      if (!Array.isArray(raw.options) || raw.options.length === 0) throw new Error(`Field ${id} needs options.`);
      const options = raw.options.map((option, index) => {
        const entry = record(option, `Field ${id} option ${index + 1}`);
        return { value: text(entry.value, `Field ${id} option value`), label: text(entry.label, `Field ${id} option label`) };
      });
      if (new Set(options.map((option) => option.value)).size !== options.length) throw new Error(`Field ${id} has duplicate option values.`);
      if (fallback !== undefined && !options.some((option) => option.value === fallback)) throw wrongDefault();
      return { ...base, type, options, default: (fallback as string | undefined) ?? options[0]!.value };
    }
    case "asset": {
      if (raw.assetTypes !== undefined && !Array.isArray(raw.assetTypes)) throw new Error(`Field ${id} assetTypes must be a list of asset type names.`);
      const assetTypes = ((raw.assetTypes as unknown[] | undefined) ?? []).map((entry) => text(entry, `Field ${id} asset type`));
      if (fallback !== undefined && fallback !== null && (typeof fallback !== "string" || !fallback.trim())) throw wrongDefault();
      return { ...base, type, assetTypes: [...new Set(assetTypes)], default: (fallback as string | null | undefined) ?? null };
    }
    case "vector2":
    case "vector3": {
      const vector = fallback === undefined ? new Array<number>(type === "vector2" ? 2 : 3).fill(0) : finiteVector(fallback, type === "vector2" ? 2 : 3);
      if (!vector) throw wrongDefault();
      return type === "vector2"
        ? { ...base, type, default: vector as [number, number], ...unit }
        : { ...base, type, default: vector as [number, number, number], ...unit };
    }
    case "color": {
      const color = fallback === undefined ? [1, 1, 1, 1] : finiteVector(fallback, 4);
      if (!color || color.some((channel) => channel < 0 || channel > 1)) throw wrongDefault();
      return { ...base, type, default: color as [number, number, number, number] };
    }
    case "list": {
      if (inList) throw new Error(`Field ${id} is a list inside a list. Lists cannot contain lists.`);
      const minItems = itemCount(raw.minItems, `Field ${id} minItems`);
      const maxItems = itemCount(raw.maxItems, `Field ${id} maxItems`);
      if (minItems !== undefined && maxItems !== undefined && minItems > maxItems) throw new Error(`Field ${id} minItems is above its maxItems.`);
      const of = normalizeListItems(raw, id);
      if (fallback !== undefined && !Array.isArray(fallback)) throw wrongDefault();
      const items = (fallback as unknown[] | undefined) ?? [];
      if (!items.every((entry) => listItemMatches(of, entry))) throw wrongDefault();
      // Without a default, the list starts with `minItems` items of defaults.
      if (fallback !== undefined && (items.length < (minItems ?? 0) || items.length > (maxItems ?? Infinity))) {
        throw new Error(`Field ${id} has a default of ${items.length} items, outside its minItems and maxItems.`);
      }
      if (raw.editor !== undefined && optionalText(raw.editor) === undefined) throw new Error(`Field ${id} editor must be the id of a property editor.`);
      const editor = optionalText(raw.editor);
      const field: Extract<ExtensionField, { type: "list" }> = { ...base, type, of, default: [],
        ...(minItems !== undefined ? { minItems } : {}), ...(maxItems !== undefined ? { maxItems } : {}),
        ...(editor !== undefined ? { editor } : {}) };
      return { ...field, default: resolveList(field, items) };
    }
    case "custom": {
      const editor = text(raw.editor, `Field ${id} editor`);
      if (fallback !== undefined && !isExtensionJsonValue(fallback)) throw wrongDefault();
      return { ...base, type, editor, default: (fallback as ExtensionJsonValue | undefined) ?? null };
    }
  }
}

/**
 * A list's `item` (one value per item) or `fields` (an object per item, with a
 * stable `id`). The normalized `of` is read too, so a saved manifest, which
 * holds normalized contributions, reads back unchanged.
 */
function normalizeListItems(raw: Record<string, unknown>, id: string): ExtensionListItems {
  if (raw.of !== undefined && raw.item === undefined && raw.fields === undefined) {
    const of = record(raw.of, `Field ${id} of`);
    if (of.kind === "value") return normalizeListItems({ item: of.field }, id);
    if (of.kind === "struct") return normalizeListItems({ fields: of.fields, labelField: of.labelField }, id);
    throw new Error(`Field ${id} of.kind must be value or struct.`);
  }
  if ((raw.item === undefined) === (raw.fields === undefined)) throw new Error(`Field ${id} needs either item or fields.`);
  if (raw.item !== undefined) return { kind: "value", field: normalizeField(raw.item, true, { id: "value", label: "Item" }) };
  if (!Array.isArray(raw.fields) || raw.fields.length === 0) throw new Error(`Field ${id} fields must be a list of at least one field.`);
  const fields = raw.fields.map((entry) => normalizeField(entry, true));
  const ids = new Set<string>();
  for (const field of fields) {
    if (field.id === EXTENSION_LIST_ITEM_ID) throw new Error(`Field ${id} cannot have an item field with id ${EXTENSION_LIST_ITEM_ID}: each item keeps its own id there.`);
    if (ids.has(field.id)) throw new Error(`Field ${id} has duplicate item field id: ${field.id}`);
    ids.add(field.id);
  }
  const labelField = optionalText(raw.labelField);
  if (labelField !== undefined && !ids.has(labelField)) throw new Error(`Field ${id} labelField names no item field: ${labelField}`);
  return { kind: "struct", fields, ...(labelField !== undefined ? { labelField } : {}) };
}

/** Whether a manifest default is a value of `field` as written, not merely one it resolves. */
function valueMatches(field: ExtensionField, value: unknown): boolean {
  switch (field.type) {
    case "text":
    case "multiline":
    case "code":
      return typeof value === "string";
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "toggle":
      return typeof value === "boolean";
    case "choice":
      return field.options.some((option) => option.value === value);
    case "asset":
      return value === null || (typeof value === "string" && value.trim() !== "");
    case "vector2":
      return finiteVector(value, 2) !== null;
    case "vector3":
      return finiteVector(value, 3) !== null;
    case "color":
      return finiteVector(value, 4)?.every((channel) => channel >= 0 && channel <= 1) ?? false;
    case "list":
      return Array.isArray(value) && value.every((item) => listItemMatches(field.of, item));
    case "custom":
      return isExtensionJsonValue(value);
  }
}

function listItemMatches(of: ExtensionListItems, item: unknown): boolean {
  if (of.kind === "value") return valueMatches(of.field, item);
  if (!item || typeof item !== "object" || Array.isArray(item)) return false;
  const entry = item as Record<string, unknown>;
  const id = entry[EXTENSION_LIST_ITEM_ID];
  if (id !== undefined && (typeof id !== "string" || !id)) return false;
  return of.fields.every((field) => entry[field.id] === undefined || valueMatches(field, entry[field.id]));
}

/** Validates a form's fields; ids must be unique across it. */
export function normalizeExtensionFields(value: unknown): ExtensionField[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error("Extension fields must be a list.");
  const fields = value.map(normalizeExtensionField);
  const seen = new Set<string>();
  for (const field of fields) {
    if (seen.has(field.id)) throw new Error(`Duplicate field id: ${field.id}`);
    seen.add(field.id);
  }
  return fields;
}

function normalizeNode(value: unknown, scope: ExtensionPinScope): ExtensionNodeContribution {
  const raw = record(value, "An extension node");
  const id = text(raw.id, "Node id");
  if (!FIELD_ID.test(id)) throw new Error(`Node id ${id} must start with a letter and use letters, digits, _ or -.`);
  const { call, pure, latent, inputs, outputs } = normalizeExtensionCall(raw, `Node ${id}`, scope);
  const hosts = Array.isArray(raw.hosts) ? raw.hosts.map((host) => text(host, `Node ${id} host`)) : [];
  return {
    id, title: text(raw.title, `Node ${id} title`), call, pure, latent, hosts, inputs, outputs,
    ...(optionalText(raw.category) ? { category: optionalText(raw.category) } : {}),
    ...(optionalText(raw.description) ? { description: optionalText(raw.description) } : {}),
  };
}

function normalizeNodes(value: unknown, scope: ExtensionPinScope): ExtensionNodeContribution[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw new Error("Extension nodes must be a list.");
  const nodes = value.map((entry) => normalizeNode(entry, scope));
  const ids = nodes.map((node) => node.id);
  if (new Set(ids).size !== ids.length) throw new Error("Extension node ids must be unique.");
  return nodes;
}

function normalizeMenus(value: unknown): ExtensionMenuContribution[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw new Error("Extension menus must be a list.");
  const menus = value.map((entry, index): ExtensionMenuContribution => {
    const raw = record(entry, `Extension menu entry ${index + 1}`);
    const menu = raw.menu as ExtensionMenuId;
    if (!EXTENSION_MENU_IDS.includes(menu)) throw new Error(`Unknown extension menu: ${String(raw.menu)}`);
    return { menu, command: text(raw.command, `Menu entry ${index + 1} command`), ...(optionalText(raw.title) ? { title: optionalText(raw.title) } : {}) };
  });
  const keys = menus.map((entry) => `${entry.menu}\u0000${entry.command}`);
  if (new Set(keys).size !== keys.length) throw new Error("A command appears twice in one extension menu.");
  return menus;
}

/** Sections of one form (`what`: "Extension settings", "Asset type x"); field ids are unique across all of them. */
function normalizeSections(value: unknown, what: string): ExtensionSettingsSection[] {
  if (!Array.isArray(value) || value.length === 0) throw new Error(`${what} needs at least one section.`);
  const sectionIds = new Set<string>();
  const sections = value.map((entry, index): ExtensionSettingsSection => {
    const section = record(entry, `${what} section ${index + 1}`);
    const id = text(section.id, `${what} section id`);
    if (!FIELD_ID.test(id) || sectionIds.has(id)) throw new Error(`${what}: invalid or duplicate section id: ${id}`);
    sectionIds.add(id);
    const fields = normalizeExtensionFields(section.fields);
    if (fields.length === 0) throw new Error(`${what} section ${id} needs at least one field.`);
    return { id, title: text(section.title, `${what} section ${id} title`), fields };
  });
  // One value per field id across the whole form.
  normalizeExtensionFields(sections.flatMap((section) => section.fields));
  return sections;
}

function normalizeAssetTypes(value: unknown): ExtensionAssetTypeContribution[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw new Error("Extension asset types must be a list.");
  const types = value.map((entry, index): ExtensionAssetTypeContribution => {
    const raw = record(entry, `Extension asset type ${index + 1}`);
    const id = text(raw.id, "Asset type id");
    if (!FIELD_ID.test(id)) throw new Error(`Asset type id ${id} must start with a letter and use letters, digits, _ or -.`);
    if (raw.editorOnly !== undefined && typeof raw.editorOnly !== "boolean") throw new Error(`Asset type ${id} editorOnly must be true or false.`);
    // Graph assets: `graph` is their payload key and the header type suffix, and they always reach games.
    if (id === EXTENSION_GRAPH_PAYLOAD_KEY) throw new Error(`Asset type id ${EXTENSION_GRAPH_PAYLOAD_KEY} is reserved.`);
    const graph = optionalText(raw.graph);
    if (graph && raw.editorOnly === true) throw new Error(`Asset type ${id} declares a graph, which reaches games, so it cannot be Editor Only.`);
    // A graph asset may have no fields: no sections, or the empty list its normalized form holds.
    const noSections = raw.sections === undefined || (Array.isArray(raw.sections) && raw.sections.length === 0);
    const sections = graph && noSections ? [] : normalizeSections(raw.sections, `Asset type ${id}`);
    if (graph && extensionSectionFields(sections).some((field) => field.id === EXTENSION_GRAPH_PAYLOAD_KEY)) {
      throw new Error(`Asset type ${id} declares a graph, so no field may use the id ${EXTENSION_GRAPH_PAYLOAD_KEY}.`);
    }
    return {
      id,
      title: text(raw.title, `Asset type ${id} title`),
      ...(optionalText(raw.category) ? { category: optionalText(raw.category) } : {}),
      ...(optionalText(raw.description) ? { description: optionalText(raw.description) } : {}),
      ...(optionalText(raw.iconKey) ? { iconKey: optionalText(raw.iconKey) } : {}),
      editorOnly: !graph && raw.editorOnly !== false,
      sections,
      ...(graph ? { graph } : {}),
    };
  });
  const ids = types.map((type) => type.id);
  if (new Set(ids).size !== ids.length) throw new Error("Extension asset type ids must be unique.");
  return types;
}

export function normalizeExtensionContributions(value: unknown): ExtensionContributions {
  if (value === undefined) return {};
  const raw = record(value, "Extension contributes");
  const menus = normalizeMenus(raw.menus);
  const assetTypes = normalizeAssetTypes(raw.assetTypes);
  const graphTypes = normalizeExtensionGraphTypes(raw.graphTypes);
  const graphTypeIds = new Set(graphTypes?.map((graphType) => graphType.id));
  for (const type of assetTypes ?? []) {
    if (type.graph !== undefined && !graphTypeIds.has(type.graph)) throw new Error(`Asset type ${type.id} names an unknown graph type: ${type.graph}`);
  }
  const enums = normalizeExtensionEnums(raw.enums);
  // Node and class pins may name the extension's own enums and asset types.
  const scope: ExtensionPinScope = { enums: enums ?? [], assetTypes: assetTypes ?? [] };
  const nodes = normalizeNodes(raw.nodes, scope);
  const classes = normalizeExtensionClasses(raw.classes, scope);
  const contributions: ExtensionContributions = {
    ...(nodes?.length ? { nodes } : {}), ...(menus?.length ? { menus } : {}), ...(assetTypes?.length ? { assetTypes } : {}),
    ...(graphTypes?.length ? { graphTypes } : {}), ...(enums?.length ? { enums } : {}), ...(classes?.length ? { classes } : {}),
  };
  if (raw.settings === undefined) return contributions;
  const settings = record(raw.settings, "Extension settings");
  return { ...contributions, settings: { title: text(settings.title, "Extension settings title"), sections: normalizeSections(settings.sections, "Extension settings") } };
}

export function extensionSettingsFields(contributions: ExtensionContributions): ExtensionField[] {
  return contributions.settings?.sections.flatMap((section) => section.fields) ?? [];
}

/** Every field of a sectioned form, in order. */
export function extensionSectionFields(sections: readonly ExtensionSettingsSection[]): ExtensionField[] {
  return sections.flatMap((section) => section.fields);
}

function clampNumber(value: number, min: number | undefined, max: number | undefined, integer: boolean): number {
  let next = integer ? Math.round(value) : value;
  if (min !== undefined) next = Math.max(min, next);
  if (max !== undefined) next = Math.min(max, next);
  return next;
}

/** A stored value of the field's type (numbers clamped, choices checked), else its default. */
export function resolveExtensionFieldValue(field: ExtensionField, value: unknown): ExtensionFieldValue {
  switch (field.type) {
    case "text":
    case "multiline":
    case "code":
      return typeof value === "string" ? value : field.default;
    case "number":
      return typeof value === "number" && Number.isFinite(value)
        ? clampNumber(value, field.min, field.max, field.integer) : field.default;
    case "toggle":
      return typeof value === "boolean" ? value : field.default;
    case "choice":
      return typeof value === "string" && field.options.some((option) => option.value === value) ? value : field.default;
    case "asset":
      return value === null || (typeof value === "string" && value.trim() !== "") ? value : field.default;
    case "vector2":
    case "vector3":
      return finiteVector(value, field.type === "vector2" ? 2 : 3) ?? [...field.default];
    case "color": {
      const color = finiteVector(value, 4);
      return color ? color.map((channel) => Math.min(1, Math.max(0, channel))) : [...field.default];
    }
    case "list":
      return Array.isArray(value) ? resolveList(field, value) : structuredClone(field.default);
    case "custom":
      return value !== undefined && isExtensionJsonValue(value) ? structuredClone(value) : structuredClone(field.default);
  }
}

/**
 * A list's items resolved by its item field (struct items field by field,
 * unknown keys dropped), cut to `maxItems` and filled to `minItems` with
 * defaults. Struct items keep a unique string `id`; a missing or repeated one
 * gets the smallest unused `item-<n>`.
 */
function resolveList(field: Extract<ExtensionField, { type: "list" }>, value: readonly unknown[]): ExtensionJsonValue[] {
  const items = value.slice(0, field.maxItems ?? value.length);
  while (items.length < (field.minItems ?? 0)) items.push(undefined);
  const { of } = field;
  if (of.kind === "value") return items.map((item) => resolveExtensionFieldValue(of.field, item));
  const records = items.map((item) => item && typeof item === "object" && !Array.isArray(item) ? item as Record<string, unknown> : {});
  const used = new Set<string>();
  const kept = records.map((item) => {
    const id = item[EXTENSION_LIST_ITEM_ID];
    if (typeof id !== "string" || !id || used.has(id)) return null;
    used.add(id);
    return id;
  });
  let next = 1;
  return records.map((item, index) => {
    let id = kept[index];
    if (id === null) {
      while (used.has(`${LIST_ITEM_ID_PREFIX}${next}`)) next += 1;
      id = `${LIST_ITEM_ID_PREFIX}${next}`;
      used.add(id);
    }
    return { [EXTENSION_LIST_ITEM_ID]: id!, ...resolveExtensionFieldValues(of.fields, item) };
  });
}

/** Every field's value, from `values` where valid, else the field default. Unknown keys are dropped. */
export function resolveExtensionFieldValues(fields: readonly ExtensionField[], values: Readonly<Record<string, unknown>> = {}): ExtensionFieldValues {
  return Object.fromEntries(fields.map((field) => [field.id, resolveExtensionFieldValue(field, values[field.id])]));
}

/**
 * Guids the values' `asset` fields name, list items included, in field order
 * without repeats: what saving writes to the asset's `header.dependencies`.
 */
export function extensionFieldAssetReferences(fields: readonly ExtensionField[], values: Readonly<Record<string, unknown>>): string[] {
  const found = new Set<string>();
  const visit = (field: ExtensionField, value: unknown): void => {
    if (field.type === "asset") {
      if (typeof value === "string" && value) found.add(value);
      return;
    }
    if (field.type !== "list" || !Array.isArray(value)) return;
    for (const item of value) {
      if (field.of.kind === "value") visit(field.of.field, item);
      else if (item && typeof item === "object" && !Array.isArray(item)) {
        for (const member of field.of.fields) visit(member, (item as Record<string, unknown>)[member.id]);
      }
    }
  };
  for (const field of fields) visit(field, values[field.id]);
  return [...found];
}
