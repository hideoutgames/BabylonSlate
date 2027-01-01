import { assetTypeLabel, humanizePropertyLabel } from "@haptic/core";

const PIN_TYPE_LABEL: Record<string, string> = {
  exec: "Exec",
  bool: "Bool",
  int: "Int",
  float: "Float",
  string: "String",
  tag: "Tag",
  vec2: "Vector2",
  vec3: "Vector3",
  vec4: "Vector4",
  rotator: "Rotator",
  quat: "Quaternion",
  color: "Color",
  paletteColor: "Palette Color",
  transform: "Transform",
  objectRef: "Object",
  classRef: "Class",
  assetRef: "Asset",
  structRef: "Structure",
  enumRef: "Enum",
  delegate: "Delegate",
  boxedWildcard: "Wildcard",
  pose: "Pose",
  frame: "Frame",
  resolvingWildcard: "Wildcard",
  wildcard: "Wildcard",
  textureCube: "Cube Texture",
  attributes: "Material Attributes",
};

type PinTypeLike = { kind: string; [key: string]: unknown };

function pinTypeText(value: unknown): string {
  return typeof value === "string" ? value.trim().replace(/^engine:/, "") : "";
}

/**
 * The type as a player of the editor reads it: `Float`, `Vector3`, `Door`, `Class (Door)`. Struct and enum guids resolve to names through `names` (guid to name); Class ids and asset types
 * show without their `engine:` prefix.
 */
export function pinTypeDisplayName(
  type: PinTypeLike,
  names?: Readonly<Record<string, string>>,
): string {
  switch (type.kind) {
    case "array":
      return `${pinTypeDisplayName(type.element as PinTypeLike, names)} Array`;
    case "map":
      return `${pinTypeDisplayName(type.key as PinTypeLike, names)} to ${pinTypeDisplayName(type.value as PinTypeLike, names)} Map`;
    case "objectRef":
      return pinTypeText(type.classId) || PIN_TYPE_LABEL.objectRef!;
    case "classRef": {
      const classId = pinTypeText(type.classId);
      return classId ? `${PIN_TYPE_LABEL[type.kind]} (${classId})` : PIN_TYPE_LABEL[type.kind]!;
    }
    case "assetRef": {
      const assetType = pinTypeText(type.assetType);
      return assetType ? assetTypeLabel(assetType, names?.[assetType]) : PIN_TYPE_LABEL.assetRef!;
    }
    case "structRef":
    case "enumRef": {
      const guid = typeof type.guid === "string" ? type.guid.trim() : "";
      return names?.[guid] ?? (pinTypeText(guid) || PIN_TYPE_LABEL[type.kind]!);
    }
    case "delegate": {
      // A delegate is told apart by what it takes: `Delegate (Float, Actor)`.
      const inputs = Array.isArray(type.inputs) ? (type.inputs as PinTypeLike[]) : [];
      return inputs.length === 0
        ? `${PIN_TYPE_LABEL.delegate} (No Inputs)`
        : `${PIN_TYPE_LABEL.delegate} (${inputs.map((input) => pinTypeDisplayName(input, names)).join(", ")})`;
    }
    default:
      return PIN_TYPE_LABEL[type.kind] ?? humanizePropertyLabel(type.kind);
  }
}

