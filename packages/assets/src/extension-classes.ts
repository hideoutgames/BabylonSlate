import { jsIdent } from "@haptic/core";
import type {
  ExtensionClassContribution,
  ExtensionClassEvent,
  ExtensionClassFunction,
  ExtensionClassProperty,
  ExtensionEnumContribution,
  ExtensionNodePin,
  ExtensionPinType,
} from "./extension-fields";
import {
  isExtensionPrimitiveDefault,
  normalizeExtensionCall,
  normalizeExtensionPin,
  normalizeExtensionPinType,
  type ExtensionPinScope,
} from "./extension-pin-types";

/** Enum ids: the field id rule. */
const ENUM_ID = /^[A-Za-z][A-Za-z0-9_-]*$/;
/** Class ids, which are also file stems and what class pickers show. */
const CLASS_ID = /^[A-Za-z_][A-Za-z0-9_]*$/;
const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;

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

function list(value: unknown, what: string): unknown[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error(`${what} must be a list.`);
  return value;
}

function normalizeEnum(value: unknown, index: number): ExtensionEnumContribution {
  const raw = record(value, `Extension enum ${index + 1}`);
  const id = text(raw.id, "Enum id");
  if (!ENUM_ID.test(id)) throw new Error(`Enum id ${id} must start with a letter and use letters, digits, _ or -.`);
  const displayName = text(raw.displayName, `Enum ${id} displayName`);
  if (!Array.isArray(raw.members) || raw.members.length === 0) throw new Error(`Enum ${id} needs at least one member.`);
  const members = raw.members.map((entry, memberIndex) => {
    const name = optionalText(record(entry, `Enum ${id} member ${memberIndex + 1}`).name);
    if (name === undefined) throw new Error(`Enum ${id} member names must be unique and not empty.`);
    return { name };
  });
  if (new Set(members.map((member) => member.name)).size !== members.length) throw new Error(`Enum ${id} member names must be unique and not empty.`);
  return { id, displayName, members };
}

/** Validates `contributes.enums`. */
export function normalizeExtensionEnums(value: unknown): ExtensionEnumContribution[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw new Error("Extension enums must be a list.");
  const enums = value.map(normalizeEnum);
  if (new Set(enums.map((entry) => entry.id)).size !== enums.length) throw new Error("Extension enum ids must be unique.");
  return enums;
}

/** A member's id: a JavaScript identifier, since game code addresses members by it. */
function memberId(raw: Record<string, unknown>, where: string): string {
  const id = text(raw.id, `${where} id`);
  if (!IDENTIFIER.test(id)) throw new Error(`${where} id ${id} must be a JavaScript identifier.`);
  return id;
}

/** Whether a property default is a value of `type`: bool, int, float, string, or one of an own enum's member names. */
function defaultMatches(type: ExtensionPinType, value: unknown, scope: ExtensionPinScope): boolean {
  if (typeof type === "object" && type.kind === "enum") {
    if (typeof value !== "string" || !value) return false;
    const own = scope.enums.find((entry) => entry.id === type.enum);
    return !own || own.members.some((member) => member.name === value);
  }
  return isExtensionPrimitiveDefault(type, value);
}

function normalizeProperty(value: unknown, classId: string, scope: ExtensionPinScope): ExtensionClassProperty {
  const raw = record(value, `Class ${classId} property`);
  const id = memberId(raw, `Class ${classId} property`);
  const where = `Class ${classId} property ${id}`;
  const type = normalizeExtensionPinType(raw, where, scope);
  const isRequired = raw.required === true;
  const fallback = raw.default;
  if (fallback !== undefined) {
    if (isRequired) throw new Error(`${where} cannot be both required and have a default.`);
    if (!defaultMatches(type, fallback, scope)) throw new Error(`${where} has a default that does not match its type.`);
  }
  return {
    id, displayName: text(raw.displayName, `${where} displayName`), type, required: isRequired,
    ...(fallback !== undefined ? { default: fallback as string | number | boolean } : {}),
  };
}

/** Generated function graphs wire Input and Output by pin name, so a member's pin names are unique. */
function uniquePinNames(pins: readonly ExtensionNodePin[], where: string): void {
  const names = new Set<string>();
  for (const pin of pins) {
    if (names.has(pin.name)) throw new Error(`${where} has two pins named ${pin.name}.`);
    names.add(pin.name);
  }
}

function normalizeEvent(value: unknown, classId: string, scope: ExtensionPinScope): ExtensionClassEvent {
  const raw = record(value, `Class ${classId} event`);
  const id = memberId(raw, `Class ${classId} event`);
  const where = `Class ${classId} event ${id}`;
  const pins = list(raw.pins, `${where} pins`).map((pin) => normalizeExtensionPin(pin, where, "event", scope));
  if (new Set(pins.map((pin) => pin.id)).size !== pins.length) throw new Error(`${where} has duplicate pin ids.`);
  uniquePinNames(pins, where);
  return { id, displayName: text(raw.displayName, `${where} displayName`), pins };
}

function normalizeFunction(value: unknown, classId: string, scope: ExtensionPinScope): ExtensionClassFunction {
  const raw = record(value, `Class ${classId} function`);
  const id = memberId(raw, `Class ${classId} function`);
  const where = `Class ${classId} function ${id}`;
  const { call, pure, latent, inputs, outputs } = normalizeExtensionCall(raw, where, scope);
  uniquePinNames([...inputs, ...outputs], where);
  // The generated function's own exec rows are the pins named exec and then.
  const reserved = [...inputs, ...outputs].find((pin) => pin.name === "exec" || pin.name === "then");
  if (reserved) throw new Error(`${where} pin ${reserved.id} cannot be named exec or then.`);
  return {
    id, displayName: text(raw.displayName, `${where} displayName`),
    ...(optionalText(raw.category) ? { category: optionalText(raw.category) } : {}),
    call, pure, latent, inputs, outputs,
  };
}

function normalizeClass(value: unknown, index: number, scope: ExtensionPinScope): ExtensionClassContribution {
  const raw = record(value, `Extension class ${index + 1}`);
  const id = text(raw.id, "Class id");
  if (!CLASS_ID.test(id)) throw new Error(`Class id ${id} must start with a letter or _ and use letters, digits and _.`);
  const displayName = text(raw.displayName, `Class ${id} displayName`);
  const properties = list(raw.properties, `Class ${id} properties`).map((entry) => normalizeProperty(entry, id, scope));
  const events = list(raw.events, `Class ${id} events`).map((entry) => normalizeEvent(entry, id, scope));
  const functions = list(raw.functions, `Class ${id} functions`).map((entry) => normalizeFunction(entry, id, scope));
  const members = [...properties, ...events, ...functions];
  if (new Set(members.map((member) => member.id)).size !== members.length) throw new Error(`Class ${id} has duplicate member ids.`);
  // Runtime keys (variables, dispatchers, functions) derive from display names.
  const keys = new Set<string>();
  for (const member of members) {
    const key = jsIdent(member.displayName);
    if (keys.has(key)) throw new Error(`Class ${id} has two members named ${member.displayName}.`);
    keys.add(key);
  }
  return { id, displayName, properties, events, functions };
}

/** Validates `contributes.classes`; pins may name the extension's own enums and asset types (`scope`). */
export function normalizeExtensionClasses(value: unknown, scope: ExtensionPinScope): ExtensionClassContribution[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw new Error("Extension classes must be a list.");
  const classes = value.map((entry, index) => normalizeClass(entry, index, scope));
  if (new Set(classes.map((entry) => entry.id)).size !== classes.length) throw new Error("Extension class ids must be unique.");
  return classes;
}
