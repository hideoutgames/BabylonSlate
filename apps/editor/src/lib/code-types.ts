/**
 * The engine type of a Code field, parameter or return value, as a graph Class stores the same member: a type id
 * (`float`, `vec3`, `object`, …), its class, asset type, Enum or Structure (`typeClassId`), and for an Array or Map
 * its container and Map key. Read from a TypeScript annotation, else from a literal initialiser. Names resolve against
 * the engine's classes and asset types and the project's classes, Enums and Structures (`CodeTypeNames`); a name
 * none of them knows, and any shape graphs have no type for (a union, a nested Array), is a Wildcard. Pure.
 */
import { ASSET_TYPES, parseMapDefaultEntries } from "@haptic/core";
import { engineParentOf } from "@haptic/editor-kit";
import { CODE_ENGINE_CLASSES, ENGINE_CODE_BASE_CLASSES } from "@haptic/object-model";

/** A member's type in a graph Class's terms (`GraphClassMember` / `ScriptBundleEntry.variables`). */
export interface CodeValueType {
  typeId: string;
  typeClassId?: string;
  container?: "array" | "map";
  keyTypeId?: string;
  keyTypeClassId?: string;
}

/** The project's names an annotation may use, from the asset headers the compile already reads. */
export interface CodeTypeNames {
  /** Code classes by the name their source declares, with each one's class id (more than one: ambiguous). */
  codeClasses: ReadonlyMap<string, ReadonlyArray<{ classId: string }>>;
  /** Graph Class ids, which are their names. */
  graphClasses: ReadonlySet<string>;
  /** Enum and Structure assets by name, with each one's guid (more than one: ambiguous). */
  enums?: ReadonlyMap<string, readonly string[]>;
  structures?: ReadonlyMap<string, readonly string[]>;
}

const WILDCARD: CodeValueType = { typeId: "wildcard" };

/** Engine value types by their TypeScript names (`haptic.d.ts`). */
const VALUE_TYPES: Readonly<Record<string, string>> = {
  number: "float", boolean: "bool", string: "string",
  Vector: "vec3", Vector2: "vec2", Vector3: "vec3", Vector4: "vec4", Rotator: "rotator", Color: "color",
  PaletteColor: "paletteColor", Transform: "transform",
};

/** Splits `text` at top-level `separator`s (outside `<>`, `()`, `[]` and `{}`). */
function splitTopLevel(text: string, separator: string): string[] {
  const parts: string[] = [];
  let depth = 0, current = "";
  for (const char of text) {
    if ("<([{".includes(char)) depth++;
    else if (">)]}".includes(char)) depth--;
    if (char === separator && depth === 0) {
      parts.push(current);
      current = "";
    } else current += char;
  }
  parts.push(current);
  return parts.map((part) => part.trim());
}

/** `Name<A, B>` read as its name and arguments, or null for another shape. */
function generic(text: string): { name: string; args: string[] } | null {
  const match = /^([A-Za-z_$][\w$]*)\s*<([\s\S]*)>$/.exec(text);
  return match ? { name: match[1]!, args: splitTopLevel(match[2]!, ",") } : null;
}

function only<T>(list: readonly T[] | undefined): T | undefined {
  return list && list.length === 1 ? list[0] : undefined;
}

/** The type a single (non-container) annotation names, or null when it names none. */
function singleType(text: string, names: CodeTypeNames | undefined): CodeValueType | null {
  const value = VALUE_TYPES[text];
  if (value) return { typeId: value };
  // A class of one kind (`Class<Actor>`), as signatures write it: a class reference limited to that class.
  const limited = generic(text);
  if (limited?.name === "Class" && limited.args.length === 1) {
    const base = singleType(limited.args[0]!, names);
    return { typeId: "class", ...(base?.typeId === "object" && base.typeClassId ? { typeClassId: base.typeClassId } : {}) };
  }
  if (!/^[A-Za-z_$][\w$]*$/.test(text)) return null;
  // `Class` is a class reference (a Class or Code asset); the other asset types are references to one asset.
  if (text === "Class") return { typeId: "class" };
  if ((ASSET_TYPES as readonly string[]).includes(text)) return { typeId: "asset", typeClassId: text };
  // An engine class by its name in Code (`Slider2DComponent`).
  const engineClass = CODE_ENGINE_CLASSES.get(text);
  if (engineClass) return { typeId: "object", typeClassId: engineClass };
  if (ENGINE_CODE_BASE_CLASSES.includes(text) || engineParentOf(text) !== undefined || text === "Object") return { typeId: "object", typeClassId: text };
  const code = only(names?.codeClasses.get(text));
  if (code) return { typeId: "object", typeClassId: code.classId };
  if (names?.graphClasses.has(text)) return { typeId: "object", typeClassId: text };
  const enumGuid = only(names?.enums?.get(text));
  if (enumGuid) return { typeId: "enum", typeClassId: enumGuid };
  const structGuid = only(names?.structures?.get(text));
  if (structGuid) return { typeId: "struct", typeClassId: structGuid };
  return null;
}

/** The element type of an Array annotation (`T[]`, `readonly T[]`, `Array<T>`, `ReadonlyArray<T>`), or null. */
function arrayElement(text: string): string | null {
  const bare = text.replace(/^readonly\s+/, "");
  if (bare.endsWith("[]")) return bare.slice(0, -2).trim().replace(/^\((.*)\)$/, "$1");
  const parsed = generic(bare);
  return parsed && (parsed.name === "Array" || parsed.name === "ReadonlyArray") && parsed.args.length === 1 ? parsed.args[0]! : null;
}

/** An annotation without `| null` and `| undefined` (an object field that starts empty). */
function withoutEmpty(text: string): string {
  const parts = splitTopLevel(text, "|").filter((part) => part !== "null" && part !== "undefined");
  return parts.join(" | ");
}

/**
 * The type an annotation names: a single value, an Array of one, or a Map from one to another. Anything graphs have
 * no type for (an unknown name, a union, an Array of Arrays, a `Map` key that is not a single value) is a Wildcard.
 */
export function codeAnnotationValueType(annotation: string, names?: CodeTypeNames): CodeValueType {
  const text = withoutEmpty(annotation.trim().replace(/^Promise\s*<([\s\S]*)>$/, "$1").trim());
  if (!text) return WILDCARD;
  const element = arrayElement(text);
  if (element !== null) {
    const inner = singleType(withoutEmpty(element), names);
    return inner ? { ...inner, container: "array" } : WILDCARD;
  }
  const map = generic(text);
  if (map && (map.name === "Map" || map.name === "ReadonlyMap") && map.args.length === 2) {
    const key = singleType(withoutEmpty(map.args[0]!), names);
    const value = singleType(withoutEmpty(map.args[1]!), names);
    if (!key || !value) return WILDCARD;
    return {
      ...value, container: "map", keyTypeId: key.typeId,
      ...(key.typeClassId ? { keyTypeClassId: key.typeClassId } : {}),
    };
  }
  return singleType(text, names) ?? WILDCARD;
}

/** The single value type a literal is unambiguously of, or null. */
function literalSingle(value: unknown): CodeValueType | null {
  if (typeof value === "number") return { typeId: "float" };
  if (typeof value === "boolean") return { typeId: "bool" };
  if (typeof value === "string") return { typeId: "string" };
  if (value && typeof value === "object" && !Array.isArray(value) && !(value instanceof Map)) {
    const keys = Object.keys(value).sort().join(",");
    const numeric = Object.values(value).every((entry) => typeof entry === "number");
    if (numeric && keys === "x,y") return { typeId: "vec2" };
    if (numeric && keys === "x,y,z") return { typeId: "vec3" };
    if (numeric && keys === "w,x,y,z") return { typeId: "vec4" };
    if (numeric && keys === "pitch,roll,yaw") return { typeId: "rotator" };
  }
  return null;
}

/** The one type every value is of, or null when there are none or they differ. */
function commonType(values: readonly unknown[]): CodeValueType | null {
  const types = values.map(literalSingle);
  const first = types[0];
  if (!first || types.some((type) => !type || type.typeId !== first.typeId)) return null;
  return first;
}

/**
 * The type a literal initialiser is of: a single value, an Array whose elements are all of one type, a Map (`new
 * Map(…)`) whose keys and values are each of one type. An empty Array or Map says nothing of its elements, and graphs
 * have no Wildcard Array or Map variable, so it is a Wildcard, as a literal of no engine type is.
 */
export function codeLiteralValueType(literal: unknown): CodeValueType {
  if (Array.isArray(literal)) {
    const element = commonType(literal);
    return element ? { ...element, container: "array" } : WILDCARD;
  }
  if (literal instanceof Map) {
    const key = commonType([...literal.keys()]);
    const value = commonType([...literal.values()]);
    return key && value ? { ...value, container: "map", keyTypeId: key.typeId } : WILDCARD;
  }
  return literalSingle(literal) ?? WILDCARD;
}

/**
 * A Code field's type: its annotation's, else the type its `new Map<K, V>()` / `new Array<T>()` initialiser names,
 * else its literal initialiser's.
 */
export function codeFieldValueType(
  field: { annotation: string; initialiserType?: string; literal?: unknown },
  names?: CodeTypeNames,
): CodeValueType {
  if (field.annotation.trim()) return codeAnnotationValueType(field.annotation, names);
  if (field.initialiserType) return codeAnnotationValueType(field.initialiserType, names);
  return codeLiteralValueType(field.literal);
}

/**
 * A function pin's type: the annotation's, except a Map whose key is not a String, which a graph function's pin cannot
 * hold (its Map pins are always keyed by String), and so is a Wildcard.
 */
export function codePinValueType(annotation: string, names?: CodeTypeNames): CodeValueType {
  const type = codeAnnotationValueType(annotation, names);
  if (type.container !== "map") return type;
  if (type.keyTypeId !== "string" || type.keyTypeClassId) return WILDCARD;
  return { typeId: type.typeId, ...(type.typeClassId ? { typeClassId: type.typeClassId } : {}), container: "map" };
}

/** A field literal as a class default: a Map as the `{ key, value }` entries a graph Map variable's default is. */
export function codeDefaultValue(literal: unknown): unknown {
  return literal instanceof Map ? parseMapDefaultEntries(literal) : structuredClone(literal);
}
