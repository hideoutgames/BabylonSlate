import { extensionAssetType, extensionGeneratedGuid } from "@haptic/core";
import {
  EXTENSION_NODE_PIN_TYPES,
  type ExtensionAssetTypeContribution,
  type ExtensionContributions,
  type ExtensionEnumContribution,
  type ExtensionNodePin,
  type ExtensionNodePinType,
  type ExtensionPinType,
  type ExtensionPinValueType,
} from "./extension-fields";

/** What pins of one extension are checked against: its own enums and asset types. */
export interface ExtensionPinScope {
  enums: readonly ExtensionEnumContribution[];
  assetTypes: readonly ExtensionAssetTypeContribution[];
}

/**
 * A pin type as a Class member or variable type: `typeId` and `typeClassId`
 * as `GraphClassMember` stores them, with `container: "array"` for arrays. It
 * feeds `pinTypeForVariable` for node pins and spreads into members.
 */
export interface ExtensionPinTypeSpec {
  typeId: string;
  typeClassId?: string;
  container?: "array";
}

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;
const RESERVED_PIN_IDS = new Set(["execIn", "execOut"]);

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

function isPrimitive(type: unknown): type is ExtensionNodePinType {
  return typeof type === "string" && (EXTENSION_NODE_PIN_TYPES as readonly string[]).includes(type);
}

/** A normalised type (`{ kind, … }`, as a saved manifest holds it) in the flat manifest form. */
function flatForm(type: Record<string, unknown>): Record<string, unknown> {
  const { kind, ...rest } = type;
  return { ...rest, type: kind };
}

/**
 * The type of a pin, property or array item from its flat manifest keys
 * (`type`, and `class`, `assetType`, `enum` or `of`), or from the normalised
 * `type: { kind, … }` a saved manifest holds. `subject` starts every message
 * (`Node say pin text`, `Class DialoguePlayer property dialogue`).
 */
export function normalizeExtensionPinType(raw: Readonly<Record<string, unknown>>, subject: string, scope: ExtensionPinScope): ExtensionPinType {
  return pinType(raw, subject, scope, false);
}

function pinType(raw: Readonly<Record<string, unknown>>, subject: string, scope: ExtensionPinScope, inArray: boolean): ExtensionPinType {
  const declared = raw.type;
  if (declared && typeof declared === "object" && !Array.isArray(declared) && "kind" in declared) {
    return pinType(flatForm(declared as Record<string, unknown>), subject, scope, inArray);
  }
  if (isPrimitive(declared)) return declared;
  switch (declared) {
    case "object":
      return { kind: "object", class: required(raw.class, `${subject} needs a class.`) };
    case "asset": {
      const assetType = required(raw.assetType, `${subject} needs an assetType.`);
      if (scope.assetTypes.some((type) => type.id === assetType && type.editorOnly)) {
        throw new Error(`${subject} names the asset type ${assetType}, which is Editor Only and never reaches games.`);
      }
      return { kind: "asset", assetType };
    }
    case "enum": {
      const name = required(raw.enum, `${subject} needs an enum.`);
      // Anything else must already be an enum's guid: a project or engine enum.
      if (!scope.enums.some((entry) => entry.id === name) && !/[-:]/.test(name)) {
        throw new Error(`${subject} names an unknown enum: ${name}.`);
      }
      return { kind: "enum", enum: name };
    }
    case "array": {
      if (inArray) throw new Error(`${subject}: an array cannot hold arrays.`);
      const of = raw.of;
      if (of === undefined) throw new Error(`${subject} needs of: the type of the array's items.`);
      const item = typeof of === "string" ? { type: of }
        : of && typeof of === "object" && !Array.isArray(of) && "kind" in of ? { type: of } : of;
      const element = pinType(record(item, `${subject} of`), subject, scope, true);
      return { kind: "array", of: element as ExtensionPinValueType };
    }
    default:
      throw new Error(`${subject} has an unknown type: ${typeof declared === "string" ? declared : JSON.stringify(declared)}. `
        + "Use a built-in pin type, object, asset, enum or array.");
  }
}

function required(value: unknown, message: string): string {
  const name = optionalText(value);
  if (name === undefined) throw new Error(message);
  return name;
}

/** Whether `value` is a literal of a bool, int, float or string type. */
export function isExtensionPrimitiveDefault(type: ExtensionPinType, value: unknown): boolean {
  const expected = type === "bool" ? "boolean" : type === "string" ? "string" : type === "int" || type === "float" ? "number" : null;
  return expected !== null && typeof value === expected;
}

/**
 * One pin of a node, class function or class event (`where`: `Node say`,
 * `Class DialoguePlayer function advance`). Ids are JavaScript identifiers
 * other than execIn and execOut; only inputs of bool, int, float and string
 * type take a default.
 */
export function normalizeExtensionPin(
  value: unknown,
  where: string,
  direction: "input" | "output" | "event",
  scope: ExtensionPinScope,
): ExtensionNodePin {
  const raw = record(value, `${where} ${direction === "event" ? "pin" : direction}`);
  const id = text(raw.id, `${where} ${direction === "event" ? "pin" : direction} id`);
  if (!IDENTIFIER.test(id) || RESERVED_PIN_IDS.has(id)) throw new Error(`${where} pin id ${id} must be a JavaScript identifier other than execIn or execOut.`);
  const type = normalizeExtensionPinType(raw, `${where} pin ${id}`, scope);
  const fallback = raw.default;
  if (fallback !== undefined) {
    if (direction === "event") throw new Error(`${where} pin ${id} cannot have a default.`);
    if (direction === "output") throw new Error(`${where} output ${id} cannot have a default.`);
    if (!isExtensionPrimitiveDefault(type, fallback)) throw new Error(`${where} input ${id} has a default that does not match its type.`);
  }
  return { id, name: text(raw.name, `${where} pin ${id} name`), type, ...(fallback !== undefined ? { default: fallback as string | number | boolean } : {}) };
}

/** What a node and a class function share: the export they call, pure or latent, and their pins. */
export interface ExtensionCall {
  call: string;
  pure: boolean;
  latent: boolean;
  inputs: ExtensionNodePin[];
  outputs: ExtensionNodePin[];
}

/** The call, flags and pins of a node or class function (`where`: `Node say`, `Class DialoguePlayer function advance`). */
export function normalizeExtensionCall(raw: Readonly<Record<string, unknown>>, where: string, scope: ExtensionPinScope): ExtensionCall {
  const call = text(raw.call, `${where} call`);
  if (!IDENTIFIER.test(call)) throw new Error(`${where} call must name a game library export.`);
  const pure = raw.pure === true;
  const latent = raw.latent === true;
  if (pure && latent) throw new Error(`${where} cannot be both pure and latent.`);
  const inputs = Array.isArray(raw.inputs) ? raw.inputs.map((pin) => normalizeExtensionPin(pin, where, "input", scope)) : [];
  const outputs = Array.isArray(raw.outputs) ? raw.outputs.map((pin) => normalizeExtensionPin(pin, where, "output", scope)) : [];
  if (pure && outputs.length === 0) throw new Error(`${where} is pure, so it needs an output.`);
  const pinIds = [...inputs, ...outputs].map((pin) => pin.id);
  if (new Set(pinIds).size !== pinIds.length) throw new Error(`${where} has duplicate pin ids.`);
  return { call, pure, latent, inputs, outputs };
}

/**
 * The member type of an extension pin type. `class` is used verbatim (engine,
 * project and extension class ids share one namespace); an `assetType` naming
 * one of the extension's asset types becomes its header type, and an `enum`
 * naming one of its enums becomes the generated Enum asset's guid; anything
 * else is used verbatim.
 */
export function extensionPinTypeSpec(
  type: ExtensionPinType,
  extension: { extensionGuid: string; contributes: ExtensionContributions },
): ExtensionPinTypeSpec {
  if (typeof type === "string") return { typeId: type };
  switch (type.kind) {
    case "array":
      return { ...extensionPinTypeSpec(type.of, extension), container: "array" };
    case "object":
      return { typeId: "object", typeClassId: type.class };
    case "asset": {
      const own = extension.contributes.assetTypes?.find((entry) => entry.id === type.assetType);
      return { typeId: "asset", typeClassId: own ? extensionAssetType(extension.extensionGuid, own.id, Boolean(own.graph)) : type.assetType };
    }
    case "enum": {
      const own = extension.contributes.enums?.some((entry) => entry.id === type.enum);
      return { typeId: "enum", typeClassId: own ? extensionGeneratedGuid(extension.extensionGuid, "enum", type.enum) : type.enum };
    }
  }
}
