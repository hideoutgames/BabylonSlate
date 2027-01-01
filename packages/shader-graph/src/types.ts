/**
 * Material value types (engineplan §2.3).
 *
 * Colors are float vectors with a display hint on the pin, not separate types:
 * the Babylon boundary in `@haptic/render` picks Color3 / Color4 versus
 * Vector3 / Vector4 when it lowers a build plan. Booleans are floats so the
 * catalog stays inside the portable Babylon block set.
 */
import { fitVectorComponents } from "@haptic/core";

export type MaterialValueType =
  | "float"
  | "vec2"
  | "vec3"
  | "vec4"
  | MaterialTextureType
  /** A whole surface on one wire (`material-attributes.ts`). */
  | "attributes";

/** A picture, and the six pictures of a cube, which only cube nodes read. */
export type MaterialTextureType = "texture" | "textureCube";

export type MaterialNumericType = Exclude<MaterialValueType, MaterialTextureType | "attributes">;

const COMPONENTS: Record<MaterialValueType, number> = {
  float: 1,
  vec2: 2,
  vec3: 3,
  vec4: 4,
  texture: 0,
  textureCube: 0,
  attributes: 0,
};

const LABELS: Record<MaterialValueType, string> = {
  float: "Float",
  vec2: "Vector2",
  vec3: "Vector3",
  vec4: "Vector4",
  texture: "Texture",
  textureCube: "Cube Texture",
  attributes: "Material Attributes",
};

export function componentCount(type: MaterialValueType): number {
  return COMPONENTS[type];
}

export function isNumericType(type: string): type is MaterialNumericType {
  return type === "float" || type === "vec2" || type === "vec3" || type === "vec4";
}

export function isMaterialTextureType(type: string): type is MaterialTextureType {
  return type === "texture" || type === "textureCube";
}

export function materialTypeLabel(type: MaterialValueType): string {
  return LABELS[type];
}

/** One numeric input boundary. Keep these in order when inlining functions. */
export interface MaterialConversion {
  from: MaterialNumericType;
  to: MaterialNumericType;
}

/**
 * The engine's widening rule (`fitVectorComponents`): a Float fills every channel; a vector keeps its leading
 * channels, drops excess ones, and fills a missing x, y or z with 0 and a missing fourth channel with 1.
 */
export function convertMaterialValue(
  value: readonly number[],
  conversion: MaterialConversion,
): number[] {
  return fitVectorComponents(value.slice(0, componentCount(conversion.from)), componentCount(conversion.to));
}

/**
 * Numeric inputs accept every numeric width. Textures only connect to textures, cubes to cubes, and attributes to
 * attributes.
 */
export function typesAreAssignable(
  from: MaterialValueType,
  to: MaterialValueType,
): boolean {
  if (from === to) return true;
  return isNumericType(from) && isNumericType(to);
}

export function conversionFor(
  from: MaterialValueType,
  to: MaterialValueType,
): MaterialConversion | null {
  if (from === to) return null;
  if (!isNumericType(from) || !isNumericType(to)) return null;
  return { from, to };
}

export type GenericResolution =
  | { ok: true; type: MaterialValueType }
  | { ok: false; conflict: [MaterialValueType, MaterialValueType] };

/**
 * Resolve one generic pin group from the types actually wired into it.
 * The group takes the widest numeric input, independently of connection order. One that also takes `attributes` (a
 * switch's) takes them on every wired input or on none.
 */
export function resolveGenericType(
  connected: readonly MaterialValueType[],
  attributes = false,
): GenericResolution {
  if (attributes && connected.length && connected.every((type) => type === "attributes")) return { ok: true, type: "attributes" };
  let resolved: MaterialValueType = "float";
  for (const type of connected) {
    if (!isNumericType(type)) {
      return { ok: false, conflict: [resolved, type] };
    }
    if (componentCount(type) > componentCount(resolved)) {
      resolved = type;
    }
  }
  return { ok: true, type: resolved };
}
