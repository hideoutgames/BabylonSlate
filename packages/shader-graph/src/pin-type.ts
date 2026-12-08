import type { MaterialNumericType } from "./types";

/**
 * A generic input's own type: what its unwired default holds, Float unless the node stores
 * `pinType:<pinId>` (Vector2, Vector3 or Vector4; Float is stored by removing the key). It widens its
 * node's generic group while the pin is unwired and is ignored while a wire feeds it.
 */
export function materialPinTypePropertyKey(pinId: string): string {
  return `pinType:${pinId}`;
}

/** The own type `properties` give a generic input: Float when unset or not a vector type. */
export function readMaterialPinType(properties: Record<string, unknown>, pinId: string): MaterialNumericType {
  return storedMaterialPinType(properties[materialPinTypePropertyKey(pinId)]) ?? "float";
}

/** A stored `pinType:` value, or null for anything but Vector2, Vector3 and Vector4. */
export function storedMaterialPinType(value: unknown): Exclude<MaterialNumericType, "float"> | null {
  return value === "vec2" || value === "vec3" || value === "vec4" ? value : null;
}
