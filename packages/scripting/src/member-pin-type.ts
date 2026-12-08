import {
  BOOL,
  BOXED_WILDCARD,
  COLOR,
  EXEC,
  FLOAT,
  INT,
  PALETTE_COLOR,
  QUAT,
  ROTATOR,
  STRING,
  TAG,
  TRANSFORM,
  VEC2,
  VEC3,
  VEC4,
  arrayOf,
  assetRef,
  classRef,
  delegateOf,
  enumRef,
  mapOf,
  objectRef,
  structRef,
  type PinType,
} from "./types";

function trimmedOrEmpty(value?: string): string {
  return value?.trim() ?? "";
}

function constraintClassId(typeClassId?: string): string {
  const trimmed = trimmedOrEmpty(typeClassId);
  return trimmed ? trimmed : "Object";
}

export type VariableContainer = "single" | "array" | "map";

export function normalizeVariableContainer(value: unknown): VariableContainer {
  return value === "array" || value === "map" ? value : "single";
}

export type VariableTypeSpec = {
  typeId?: string;
  typeClassId?: string;
  container?: VariableContainer | string;
  keyTypeId?: string;
  keyTypeClassId?: string;
  /** Delegate types only: the input types of the delegate's signature. */
  signature?: readonly VariableTypeSpec[];
};

/**
 * `typeClassId` of a Delegate type: the Event Dispatcher whose inputs are its
 * signature (`<classId>::<dispatcher name>`). The signature itself is copied
 * onto the row (`signature`), so pins never need a lookup.
 */
export function delegateSignatureSource(classId: string, dispatcherName: string): string {
  return `${classId}::${dispatcherName}`;
}

/** Class id and dispatcher name of a Delegate type's `typeClassId`, if it names one. */
export function parseDelegateSignatureSource(
  typeClassId: string | undefined,
): { classId: string; name: string } | undefined {
  const value = typeClassId?.trim() ?? "";
  const split = value.indexOf("::");
  if (split <= 0 || split + 2 >= value.length) return undefined;
  return { classId: value.slice(0, split), name: value.slice(split + 2) };
}

/** Picker ids `pinTypeForMember` maps; it reads any other id as Float. */
const MEMBER_TYPE_IDS = new Set([
  "exec", "bool", "int", "tag", "float", "string", "vec2", "vec3", "vec4",
  "rotator", "quat", "color", "paletteColor", "transform", "object", "class",
  "asset", "struct", "enum", "wildcard", "delegate",
]);

export function isMemberTypeId(typeId: string): boolean {
  return MEMBER_TYPE_IDS.has(typeId);
}

/**
 * Convert a Class/function picker id plus optional typeClassId into a pin type.
 * A missing id is Float, the default variable type; validation reports an
 * unknown id as `member.unknown_type`.
 */
export function pinTypeForMember(
  typeId: string | undefined,
  typeClassId?: string,
  signature?: readonly VariableTypeSpec[],
): PinType {
  switch (typeId) {
    case "exec":
      return EXEC;
    case "bool":
      return BOOL;
    case "int":
      return INT;
    case "tag":
      return TAG;
    case "float":
      return FLOAT;
    case "string":
      return STRING;
    case "vec2":
      return VEC2;
    case "vec3":
      return VEC3;
    case "vec4":
      return VEC4;
    case "rotator":
      return ROTATOR;
    case "quat":
      return QUAT;
    case "color":
      return COLOR;
    case "paletteColor":
      return PALETTE_COLOR;
    case "transform":
      return TRANSFORM;
    case "object":
      return objectRef(constraintClassId(typeClassId));
    case "class":
      return classRef(constraintClassId(typeClassId));
    case "asset":
      return assetRef(trimmedOrEmpty(typeClassId));
    case "struct":
      return structRef(trimmedOrEmpty(typeClassId));
    case "enum":
      return enumRef(trimmedOrEmpty(typeClassId));
    case "wildcard":
      return BOXED_WILDCARD;
    case "delegate":
      return delegateOf((signature ?? []).map(pinTypeForVariable));
    default:
      return FLOAT;
  }
}

/** Wrap a member value type with Single / Array / Map. */
export function pinTypeForVariable(spec: VariableTypeSpec): PinType {
  const inner = pinTypeForMember(spec.typeId, spec.typeClassId, spec.signature);
  const container = normalizeVariableContainer(spec.container);
  if (container === "array") return arrayOf(inner);
  if (container === "map") {
    return mapOf(
      pinTypeForMember(spec.keyTypeId ?? "string", spec.keyTypeClassId),
      inner,
    );
  }
  return inner;
}

export function keepsTypeClassId(typeId: string | undefined): boolean {
  return (
    typeId === "object" ||
    typeId === "class" ||
    typeId === "asset" ||
    typeId === "struct" ||
    typeId === "enum"
  );
}

export function isStructOrEnumTypeId(typeId: string | undefined): boolean {
  return typeId === "struct" || typeId === "enum";
}

export function isClassConstraintTypeId(typeId: string | undefined): boolean {
  return typeId === "object" || typeId === "class";
}

/** Map a live pin type back to a PinTypePicker id (unwraps one Array/Map level). */
export function typeIdFromPinType(type: PinType): string {
  switch (type.kind) {
    case "array":
      return typeIdFromPinType(type.element);
    case "map":
      return typeIdFromPinType(type.value);
    case "exec":
      return "exec";
    case "bool":
    case "int":
    case "tag":
    case "float":
    case "string":
    case "vec2":
    case "vec3":
    case "vec4":
    case "rotator":
    case "quat":
    case "color":
    case "paletteColor":
    case "transform":
      return type.kind;
    case "objectRef":
      return "object";
    case "classRef":
      return "class";
    case "assetRef":
      return "asset";
    case "structRef":
      return "struct";
    case "enumRef":
      return "enum";
    case "boxedWildcard":
      return "wildcard";
    case "delegate":
      return "delegate";
    default:
      return "float";
  }
}

/** Class constraint, Structure/Enum guid, or Content Browser asset type. */
export function typeClassIdFromPinType(type: PinType): string | undefined {
  switch (type.kind) {
    case "array":
      return typeClassIdFromPinType(type.element);
    case "map":
      return typeClassIdFromPinType(type.value);
    case "objectRef":
    case "classRef":
      return type.classId || undefined;
    case "assetRef":
      return type.assetType.trim() || undefined;
    case "structRef":
    case "enumRef":
      return type.guid.trim() || undefined;
    default:
      return undefined;
  }
}

export type VariableTypeFromPin = {
  typeId: string;
  typeClassId?: string;
  container: VariableContainer;
  keyTypeId?: string;
  keyTypeClassId?: string;
  signature?: VariableTypeFromPin[];
};

export function variableTypeFromPinType(type: PinType): VariableTypeFromPin {
  if (type.kind === "array") {
    const inner = variableTypeFromPinType(type.element);
    return {
      typeId: inner.typeId,
      ...(inner.typeClassId ? { typeClassId: inner.typeClassId } : {}),
      container: "array",
    };
  }
  if (type.kind === "map") {
    const value = variableTypeFromPinType(type.value);
    const key = variableTypeFromPinType(type.key);
    return {
      typeId: value.typeId,
      ...(value.typeClassId ? { typeClassId: value.typeClassId } : {}),
      container: "map",
      keyTypeId: key.typeId,
      ...(key.typeClassId ? { keyTypeClassId: key.typeClassId } : {}),
    };
  }
  if (type.kind === "delegate") {
    return {
      typeId: "delegate",
      container: "single",
      signature: type.inputs.map(variableTypeFromPinType),
    };
  }
  const typeId = typeIdFromPinType(type);
  const typeClassId = typeClassIdFromPinType(type);
  return {
    typeId,
    ...(typeClassId ? { typeClassId } : {}),
    container: "single",
  };
}
