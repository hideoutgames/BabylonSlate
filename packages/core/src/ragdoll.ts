import type { ValueRange } from "./value-range";
import { UNITS_PER_METRE } from "./world-units";

/** Serializable skeletal pose shared by the render host and worker physics. */
export interface RagdollBonePose {
  name: string;
  parentName: string | null;
  position: { x: number; y: number; z: number };
  rotation: { x: number; y: number; z: number; w: number };
}

export interface RagdollProperties {
  enabled: boolean;
  /** Empty selects the complete skeleton; names otherwise select a connected subset. */
  boneNames: string[];
  totalMass: number;
  radius: number;
  angularLimit: number;
  linearDamping: number;
  angularDamping: number;
  friction: number;
  restitution: number;
  layer: number;
  mask: number;
  overlapMask: number;
}

/** What a Ragdoll's numbers are held to by the Inspector and by a write while the game runs. */
export const RAGDOLL_RANGES = {
  totalMass: { min: 0.001 },
  radius: { min: 0.001 * UNITS_PER_METRE },
  angularLimit: { min: 0, max: 180 },
  linearDamping: { min: 0 },
  angularDamping: { min: 0 },
  friction: { min: 0 },
  restitution: { min: 0, max: 1 },
} as const satisfies Record<string, ValueRange>;

export function parseRagdollProperties(properties: Record<string, unknown>): RagdollProperties {
  const number = (key: string, fallback: number, { min = 0, max = Number.MAX_VALUE }: ValueRange) => {
    const value = properties[key] ?? fallback;
    if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
      throw new Error(`Ragdoll ${key} must be between ${min} and ${max}.`);
    }
    return value;
  };
  const names = properties.boneNames ?? [];
  if (!Array.isArray(names) || names.some((name) => typeof name !== "string" || !name.trim())) {
    throw new Error("Ragdoll Bone Names must contain nonempty bone names.");
  }
  if (new Set(names).size !== names.length || names.length > 128) {
    throw new Error("Ragdoll Bone Names must be unique and contain at most 128 bones.");
  }
  const mask = (key: string, fallback: number) => {
    const value = number(key, fallback, { min: 0, max: 0xffffffff });
    if (!Number.isInteger(value)) throw new Error(`Ragdoll ${key} must be an integer bit mask.`);
    return value >>> 0;
  };
  return {
    enabled: properties.enabled === true,
    boneNames: [...names] as string[],
    totalMass: number("totalMass", 60, RAGDOLL_RANGES.totalMass),
    radius: number("radius", 0.08 * UNITS_PER_METRE, RAGDOLL_RANGES.radius),
    angularLimit: number("angularLimit", 45, RAGDOLL_RANGES.angularLimit),
    linearDamping: number("linearDamping", 0.05, RAGDOLL_RANGES.linearDamping),
    angularDamping: number("angularDamping", 0.3, RAGDOLL_RANGES.angularDamping),
    friction: number("friction", 0.5, RAGDOLL_RANGES.friction),
    restitution: number("restitution", 0, RAGDOLL_RANGES.restitution),
    layer: mask("layer", 1),
    mask: mask("mask", 0xffffffff),
    overlapMask: mask("overlapMask", 0),
  };
}
