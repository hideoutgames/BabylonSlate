import { numberInRange, type ValueRange } from "./value-range";
import { UNITS_PER_METRE } from "./world-units";
export interface CableProperties {
  enabled: boolean;
  materialGuid: string | null;
  /** Rest length in world units; attached endpoints may stretch a shorter cable. */
  cableLength: number;
  numSegments: number;
  /** Tube diameter in world units. */
  cableWidth: number;
  numSides: number;
  tileMaterial: number;
  attachStart: boolean;
  attachEnd: boolean;
  /** End offset in the target component's space, or this component's space. */
  endPosition: [number, number, number];
  targetActorId: string | null;
  targetComponentId: string | null;
  solverIterations: number;
  enableStiffness: boolean;
  gravityScale: number;
  /** Additional world-space acceleration. */
  cableForce: [number, number, number];
  /** Fraction of velocity removed per 1/60 second. */
  damping: number;
  substepTime: number;
  maxSubsteps: number;
  enableCollision: boolean;
  collisionFriction: number;
  /** Maximum particle speed in world units/second before sleep. Zero disables sleep. */
  sleepThreshold: number;
  sleepDelay: number;
}

export const DEFAULT_CABLE_PROPERTIES: Readonly<CableProperties> = {
  enabled: true,
  materialGuid: null,
  cableLength: 4 * UNITS_PER_METRE,
  numSegments: 16,
  cableWidth: 0.05 * UNITS_PER_METRE,
  numSides: 6,
  tileMaterial: 1,
  attachStart: true,
  attachEnd: true,
  endPosition: [3 * UNITS_PER_METRE, 0, 0],
  targetActorId: null,
  targetComponentId: null,
  solverIterations: 6,
  enableStiffness: false,
  gravityScale: 1,
  cableForce: [0, 0, 0],
  damping: 0.03,
  substepTime: 1 / 60,
  maxSubsteps: 4,
  enableCollision: false,
  collisionFriction: 0.2,
  sleepThreshold: 0.01 * UNITS_PER_METRE,
  sleepDelay: 0.5,
};

export function cablePropertiesEqual(a: CableProperties, b: CableProperties): boolean {
  return a.enabled === b.enabled &&
    a.materialGuid === b.materialGuid &&
    a.cableLength === b.cableLength &&
    a.numSegments === b.numSegments &&
    a.cableWidth === b.cableWidth &&
    a.numSides === b.numSides &&
    a.tileMaterial === b.tileMaterial &&
    a.attachStart === b.attachStart &&
    a.attachEnd === b.attachEnd &&
    a.endPosition[0] === b.endPosition[0] &&
    a.endPosition[1] === b.endPosition[1] &&
    a.endPosition[2] === b.endPosition[2] &&
    a.targetActorId === b.targetActorId &&
    a.targetComponentId === b.targetComponentId &&
    a.solverIterations === b.solverIterations &&
    a.enableStiffness === b.enableStiffness &&
    a.gravityScale === b.gravityScale &&
    a.cableForce[0] === b.cableForce[0] &&
    a.cableForce[1] === b.cableForce[1] &&
    a.cableForce[2] === b.cableForce[2] &&
    a.damping === b.damping &&
    a.substepTime === b.substepTime &&
    a.maxSubsteps === b.maxSubsteps &&
    a.enableCollision === b.enableCollision &&
    a.collisionFriction === b.collisionFriction &&
    a.sleepThreshold === b.sleepThreshold &&
    a.sleepDelay === b.sleepDelay;
}

/** What a Cable's numbers are held to by the Inspector and by a write while the game runs. */
export const CABLE_RANGES = {
  cableLength: { min: 0.01 * UNITS_PER_METRE, max: 10000 * UNITS_PER_METRE },
  numSegments: { min: 1, max: 64, whole: true },
  cableWidth: { min: 0.001 * UNITS_PER_METRE, max: 10 * UNITS_PER_METRE },
  numSides: { min: 3, max: 12, whole: true },
  tileMaterial: { min: 0.01, max: 1000 },
  solverIterations: { min: 1, max: 16, whole: true },
  gravityScale: { min: -100, max: 100 },
  damping: { min: 0, max: 1 },
  substepTime: { min: 1 / 120, max: 1 / 15 },
  maxSubsteps: { min: 1, max: 8, whole: true },
  collisionFriction: { min: 0, max: 1 },
  sleepThreshold: { min: 0, max: UNITS_PER_METRE },
  sleepDelay: { min: 0, max: 10 },
} as const satisfies Record<string, ValueRange>;

/** The largest authored coordinate or acceleration component (10,000 km or km/s²), within a useful float-buffer range. */
const MAX_CABLE_VECTOR = 1e6 * UNITS_PER_METRE;

function vector(value: unknown, fallback: readonly number[]): [number, number, number] {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const coordinates = value as Record<string, unknown>;
    value = [coordinates.x, coordinates.y, coordinates.z];
  }
  if (!Array.isArray(value) || value.length !== 3 ||
    !value.every((coordinate) => typeof coordinate === "number" && Number.isFinite(coordinate))) {
    return [fallback[0], fallback[1], fallback[2]];
  }
  // Keep authored coordinates/accelerations within a useful float-buffer range.
  return value.map((coordinate: number) => Math.min(MAX_CABLE_VECTOR, Math.max(-MAX_CABLE_VECTOR, coordinate))) as [number, number, number];
}

function reference(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/** Sanitize serialized/editor values before allocating simulation or mesh buffers. */
export function parseCableProperties(value: unknown): CableProperties {
  const source = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const defaults = DEFAULT_CABLE_PROPERTIES;
  return {
    enabled: source.enabled !== false,
    materialGuid: reference(source.materialGuid),
    cableLength: numberInRange(source.cableLength, defaults.cableLength, CABLE_RANGES.cableLength),
    numSegments: numberInRange(source.numSegments, defaults.numSegments, CABLE_RANGES.numSegments),
    cableWidth: numberInRange(source.cableWidth, defaults.cableWidth, CABLE_RANGES.cableWidth),
    numSides: numberInRange(source.numSides, defaults.numSides, CABLE_RANGES.numSides),
    tileMaterial: numberInRange(source.tileMaterial, defaults.tileMaterial, CABLE_RANGES.tileMaterial),
    attachStart: source.attachStart !== false,
    attachEnd: source.attachEnd !== false,
    endPosition: vector(source.endPosition, defaults.endPosition),
    targetActorId: reference(source.targetActorId),
    targetComponentId: reference(source.targetComponentId),
    solverIterations: numberInRange(source.solverIterations, defaults.solverIterations, CABLE_RANGES.solverIterations),
    enableStiffness: source.enableStiffness === true,
    gravityScale: numberInRange(source.gravityScale, defaults.gravityScale, CABLE_RANGES.gravityScale),
    cableForce: vector(source.cableForce, defaults.cableForce),
    damping: numberInRange(source.damping, defaults.damping, CABLE_RANGES.damping),
    substepTime: numberInRange(source.substepTime, defaults.substepTime, CABLE_RANGES.substepTime),
    maxSubsteps: numberInRange(source.maxSubsteps, defaults.maxSubsteps, CABLE_RANGES.maxSubsteps),
    enableCollision: source.enableCollision === true,
    collisionFriction: numberInRange(source.collisionFriction, defaults.collisionFriction, CABLE_RANGES.collisionFriction),
    sleepThreshold: numberInRange(source.sleepThreshold, defaults.sleepThreshold, CABLE_RANGES.sleepThreshold),
    sleepDelay: numberInRange(source.sleepDelay, defaults.sleepDelay, CABLE_RANGES.sleepDelay),
  };
}
