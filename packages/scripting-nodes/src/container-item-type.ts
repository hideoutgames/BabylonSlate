import type { PinType } from "@haptic/scripting";

/** Make Array's stored item type: its item pins and Out follow it instead of their wires. */
export const MAKE_ARRAY_ITEM_TYPE = "itemType";
/** Make Map's stored key type: its key pins and Out's key follow it instead of their wires. */
export const MAKE_MAP_KEY_TYPE = "keyType";
/** Make Map's stored value type: its value pins and Out's value follow it instead of their wires. */
export const MAKE_MAP_VALUE_TYPE = "valueType";

function text(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/**
 * A Make Array item type or Make Map key or value type stored on the node, read back as a fresh
 * pin type: a value type, an enum, a structure, or an object, class or asset reference. Anything
 * else (a malformed value, exec, a wildcard, a container, a delegate, a pose or frame) reads as
 * undefined, and the node's side stays a wildcard that follows its wires.
 */
export function readContainerItemType(value: unknown): PinType | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  switch (record.kind) {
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
    case "transform":
    case "color":
    case "paletteColor":
      return { kind: record.kind };
    case "objectRef":
    case "classRef": {
      const classId = text(record.classId);
      return classId === undefined ? undefined : { kind: record.kind, classId };
    }
    case "assetRef": {
      const assetType = text(record.assetType);
      return assetType === undefined ? undefined : { kind: "assetRef", assetType };
    }
    case "structRef":
    case "enumRef": {
      const guid = text(record.guid)?.trim();
      return guid ? { kind: record.kind, guid } : undefined;
    }
    default:
      return undefined;
  }
}
