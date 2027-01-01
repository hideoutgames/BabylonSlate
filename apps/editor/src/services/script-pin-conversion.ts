/**
 * Script graph conversions: a wire from an Actor or component reference into a Vector3, Rotator, Transform or
 * String input inserts the getter that reads that value, a number, Bool, vector, Rotator, Color, Tag or Enum into a
 * String input inserts its To String node, a Vector2 into a Vector3 input and back inserts Vector2 to Vector3 / Vector3
 * To Vector2, a Palette Color into a Color input inserts Get Palette Color, and a Texture into a Sprite input
 * inserts Convert to Sprite (`GraphEditor.pinConversion`). The inserted node is an ordinary catalog node; the
 * type system never converts implicitly. Keep `docs/scripting/pin-types.md` "Conversions" in step.
 */
import { TRANSFORMLESS_COMPONENT_CLASS_IDS } from "@haptic/core";
import { pinTypeDisplayName, type PaletteNode, type PinConversion, type SerializedPin } from "@haptic/graph-ui";
import type { ClassHierarchy } from "@haptic/scripting";

type ConvertedKind = "vec3" | "rotator" | "transform" | "string";
type Converter = { nodeType: string; inPinId: string; outPinId: string };

const ACTOR_CONVERTERS: Record<ConvertedKind, Converter> = {
  vec3: { nodeType: "transform.getLocation", inPinId: "target", outPinId: "out" },
  rotator: { nodeType: "transform.getRotation", inPinId: "target", outPinId: "out" },
  transform: { nodeType: "transform.get", inPinId: "target", outPinId: "out" },
  string: { nodeType: "actor.getName", inPinId: "target", outPinId: "out" },
};

const COMPONENT_CONVERTERS: Record<ConvertedKind, Converter> = {
  vec3: { nodeType: "transform.getComponentWorldLocation", inPinId: "target", outPinId: "out" },
  rotator: { nodeType: "transform.getComponentWorldRotation", inPinId: "target", outPinId: "out" },
  transform: { nodeType: "transform.getComponentWorldTransform", inPinId: "target", outPinId: "out" },
  string: { nodeType: "object.getDisplayName", inPinId: "object", outPinId: "name" },
};

/** A Palette Color resolves to its swatch's color. */
const PALETTE_COLOR_CONVERTER: Converter = { nodeType: "colorPalettes.getColor", inPinId: "value", outPinId: "color" };

/** A Texture shows whole as a texture-backed Sprite. */
const TEXTURE_TO_SPRITE_CONVERTER: Converter = { nodeType: "render.convertToSprite", inPinId: "texture", outPinId: "sprite" };

/** A Tag reads as its full path. */
const TAG_TO_STRING_CONVERTER: Converter = { nodeType: "tags.toString", inPinId: "value", outPinId: "out" };

/** A value into a String input: its To String node. */
const TO_STRING_NODE_TYPES: Readonly<Record<string, string>> = {
  int: "literal.toStringInt",
  float: "literal.toStringFloat",
  bool: "literal.toStringBool",
  vec2: "literal.toStringVec2",
  vec3: "literal.toStringVec3",
  vec4: "literal.toStringVec4",
  rotator: "literal.toStringRotator",
  color: "literal.toStringColor",
};

/** A vector into an input of the other size, keyed `<source kind>-><target kind>`. */
const VECTOR_NODE_TYPES: Readonly<Record<string, string>> = {
  "vec2->vec3": "vector.vec2ToVec3",
  "vec3->vec2": "vector.vec3ToVec2",
};

/** The `in` to `out` value converter for a source and target kind, if there is one. */
function valueConverterType(sourceKind: string, targetKind: string): string | undefined {
  if (targetKind === "string") return Object.hasOwn(TO_STRING_NODE_TYPES, sourceKind) ? TO_STRING_NODE_TYPES[sourceKind] : undefined;
  const key = `${sourceKind}->${targetKind}`;
  return Object.hasOwn(VECTOR_NODE_TYPES, key) ? VECTOR_NODE_TYPES[key] : undefined;
}

const TRANSFORMLESS_BASES = [...TRANSFORMLESS_COMPONENT_CLASS_IDS];

function isConvertedKind(kind: string): kind is ConvertedKind {
  return kind === "vec3" || kind === "rotator" || kind === "transform" || kind === "string";
}

export type ScriptPinConversionOptions = {
  hierarchy: ClassHierarchy;
  /** The Add Node row of a catalog node type, as the palette builds it. Asked once per type. */
  paletteNodeFor: (nodeType: string) => PaletteNode | undefined;
  /** To String (Enum) for the Enum `enumGuid`; undefined for one the project does not have. */
  enumToStringFor?: (enumGuid: string) => PaletteNode | undefined;
};

/** The Script graph host's `GraphEditor.pinConversion`. Each converter's row is built once and then reused. */
export function scriptPinConversion({
  hierarchy,
  paletteNodeFor,
  enumToStringFor,
}: ScriptPinConversionOptions): (source: SerializedPin, target: SerializedPin) => PinConversion | null {
  const rows = new Map<string, PaletteNode | undefined>();
  const rowFor = (nodeType: string) => {
    if (!rows.has(nodeType)) rows.set(nodeType, paletteNodeFor(nodeType));
    return rows.get(nodeType);
  };
  const isA = (classId: string, base: string) => classId === base || hierarchy.isSubclassOf(classId, base);
  // A user subclass of a transform-less engine component has no transform either.
  const hasTransform = (classId: string) => !TRANSFORMLESS_BASES.some((base) => isA(classId, base));
  return (source, target) => {
    const targetKind = target.type.kind;
    if (source.type.kind === "paletteColor" && targetKind === "color") {
      const paletteNode = rowFor(PALETTE_COLOR_CONVERTER.nodeType);
      if (!paletteNode) return null;
      return { label: "Convert to Color", paletteNode, inPinId: PALETTE_COLOR_CONVERTER.inPinId, outPinId: PALETTE_COLOR_CONVERTER.outPinId };
    }
    // Only a Texture: a Render Target Texture is no image a Sprite can show.
    if (source.type.kind === "assetRef" && source.type.assetType === "Texture" && targetKind === "assetRef" && target.type.assetType === "Sprite") {
      const paletteNode = rowFor(TEXTURE_TO_SPRITE_CONVERTER.nodeType);
      if (!paletteNode) return null;
      return { label: "Convert to Sprite", paletteNode, inPinId: TEXTURE_TO_SPRITE_CONVERTER.inPinId, outPinId: TEXTURE_TO_SPRITE_CONVERTER.outPinId };
    }
    if (source.type.kind === "enumRef" && targetKind === "string") {
      const paletteNode = typeof source.type.guid === "string" ? enumToStringFor?.(source.type.guid) : undefined;
      return paletteNode ? { label: "Convert to String", paletteNode, inPinId: "in", outPinId: "out" } : null;
    }
    if (source.type.kind === "tag" && targetKind === "string") {
      const paletteNode = rowFor(TAG_TO_STRING_CONVERTER.nodeType);
      if (!paletteNode) return null;
      return { label: "Convert to String", paletteNode, inPinId: TAG_TO_STRING_CONVERTER.inPinId, outPinId: TAG_TO_STRING_CONVERTER.outPinId };
    }
    const valueConverter = valueConverterType(source.type.kind, targetKind);
    if (valueConverter) {
      const paletteNode = rowFor(valueConverter);
      if (!paletteNode) return null;
      return { label: `Convert to ${pinTypeDisplayName(target.type)}`, paletteNode, inPinId: "in", outPinId: "out" };
    }
    if (source.type.kind !== "objectRef" || !isConvertedKind(targetKind)) return null;
    const classId = typeof source.type.classId === "string" ? source.type.classId : "";
    if (!classId) return null;
    let converter: Converter | undefined;
    if (isA(classId, "Actor")) {
      converter = ACTOR_CONVERTERS[targetKind];
    } else if (isA(classId, "ActorComponent")) {
      if (targetKind !== "string" && !hasTransform(classId)) return null;
      converter = COMPONENT_CONVERTERS[targetKind];
    }
    if (!converter) return null;
    const paletteNode = rowFor(converter.nodeType);
    if (!paletteNode) return null;
    return {
      label: `Convert to ${pinTypeDisplayName(target.type)}`,
      paletteNode,
      inPinId: converter.inPinId,
      outPinId: converter.outPinId,
    };
  };
}
