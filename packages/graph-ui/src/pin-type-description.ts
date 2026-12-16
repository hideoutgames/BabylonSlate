import { assetTypeLabel } from "@haptic/core";
import { humanizePropertyLabel } from "@haptic/editor-kit";
import { pinTypeDisplayName } from "./graph-connect";
import type { SerializedPin } from "./graph-types";
import type { PinTypeNames } from "./pin-default-preview";

type PinTypeLike = { kind: string; [key: string]: unknown };

/** Script pin type kinds `describePinType` words itself; any other kind belongs to a typed graph host. */
const SCRIPT_PIN_KINDS: ReadonlySet<string> = new Set([
  "exec", "bool", "int", "float", "string", "tag", "vec2", "vec3", "vec4", "rotator", "quat", "transform", "color", "paletteColor",
  "objectRef", "classRef", "assetRef", "structRef", "enumRef", "array", "map", "delegate",
  "resolvingWildcard", "boxedWildcard", "wildcard",
]);

function typeText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** A Class id as pin UI shows it: its name from `names` (a Scene's), else the id without `engine:`. */
function className(classId: unknown, names?: PinTypeNames): string {
  const id = typeText(classId);
  return names?.[id] ?? id.replace(/^engine:/, "");
}

/**
 * A pin type in words, as the pin menu's header shows it: `Float`, `Object Reference (Door)`,
 * `Class Reference (Door)`, `Asset Reference (Texture)`, `Structure (Hit Result)`, `Enum (Team)`,
 * `Array of Object Reference (Actor)`, `Map of String to Float`, `Delegate (Float)`, `Wildcard`.
 * Struct, enum and Class names come from `names` (guid or Class id → name) as `pinTypeDisplayName`
 * reads them; leaf names (`Float`, `Vector3`) are `pinTypeDisplayName`'s.
 */
export function describePinType(type: PinTypeLike, names?: PinTypeNames): string {
  switch (type.kind) {
    case "array":
      return `Array of ${describePinType(type.element as PinTypeLike, names)}`;
    case "map":
      return `Map of ${describePinType(type.key as PinTypeLike, names)} to ${describePinType(type.value as PinTypeLike, names)}`;
    case "objectRef": {
      const name = className(type.classId, names);
      return name ? `Object Reference (${name})` : "Object Reference";
    }
    case "classRef": {
      const name = className(type.classId, names);
      return name ? `Class Reference (${name})` : "Class Reference";
    }
    case "assetRef": {
      const assetType = typeText(type.assetType).replace(/^engine:/, "");
      return assetType ? `Asset Reference (${assetTypeLabel(assetType, names?.[assetType])})` : "Asset Reference";
    }
    case "structRef":
    case "enumRef": {
      const label = type.kind === "structRef" ? "Structure" : "Enum";
      return typeText(type.guid) ? `${label} (${pinTypeDisplayName(type, names)})` : label;
    }
    default:
      return pinTypeDisplayName(type, names);
  }
}

/**
 * The header of a pin's menu: its shown type in words. `displayType` is the type the canvas draws
 * (a resolved wildcard's); a kind no script pin has (a Material Numeric or Texture, a Particle) reads
 * as the pin's own `typeLabel`, else its humanised kind.
 */
export function describePin(
  pin: Pick<SerializedPin, "type" | "typeLabel">,
  displayType?: PinTypeLike,
  names?: PinTypeNames,
): string {
  const type = displayType ?? pin.type;
  if (SCRIPT_PIN_KINDS.has(type.kind)) return describePinType(type, names);
  return pin.typeLabel?.trim() || humanizePropertyLabel(type.kind);
}
