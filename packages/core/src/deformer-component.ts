import { UNITS_PER_METRE } from "./world-units";
import type { SerializedComponent } from "./scene";
import { holdToRange, numberInRange, type ValueRange } from "./value-range";

export const DEFORMER_COMPONENT_CLASS_ID = "DeformerComponent";
/** Match dynamic geometry's finite world-coordinate envelope before Float32 upload. */
export const DEFORMER_MAX_COORDINATE = 1e10;
/** Half the default lattice box (unused while Fit to Mesh is on): a metre cube about the mesh origin, in centimetres. */
const DEFORMER_HALF_EXTENT = 0.5 * UNITS_PER_METRE;
/** What a Deformer's Strength, and its Resolution on each axis, are held to by the Inspector and by a write while the game runs. */
export const DEFORMER_RANGES = {
  strength: { min: 0, max: 1 },
  resolution: { min: 2, max: 4, whole: true },
} as const satisfies Record<string, ValueRange>;
export const DEFORMER_PROPERTY_KEYS = ["targetMeshComponentId", "enabled", "strength", "resolution", "offsets", "fitToMesh", "boundsMin", "boundsMax"] as const;

export interface DeformerProperties {
  targetMeshComponentId: string;
  enabled: boolean;
  strength: number;
  resolution: [number, number, number];
  /** XYZ offsets in target-local units; index = x + resolutionX * (y + resolutionY * z). */
  offsets: number[];
  fitToMesh: boolean;
  boundsMin: [number, number, number];
  boundsMax: [number, number, number];
}

/** A bounded control snapshot; never contains mesh vertices. */
export interface DeformerBinding extends DeformerProperties { id: string }

function tuple(value: unknown, fallback: [number, number, number]): [number, number, number] {
  const source = Array.isArray(value) ? value : value && typeof value === "object"
    ? [(value as Record<string, unknown>).x, (value as Record<string, unknown>).y, (value as Record<string, unknown>).z] : [];
  return [0, 1, 2].map((i) => typeof source[i] === "number" && Number.isFinite(source[i]) ? coordinate(source[i]) : fallback[i]) as [number, number, number];
}

function coordinate(value: number): number { return Math.max(-DEFORMER_MAX_COORDINATE, Math.min(DEFORMER_MAX_COORDINATE, value)); }

export function parseDeformerProperties(value: unknown): DeformerProperties {
  const source = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const resolution = tuple(source.resolution, [2, 2, 2]).map((axis) => holdToRange(axis, DEFORMER_RANGES.resolution)) as [number, number, number];
  const offsets = Array.isArray(source.offsets) ? source.offsets : [];
  return {
    targetMeshComponentId: typeof source.targetMeshComponentId === "string" ? source.targetMeshComponentId.trim() : "",
    enabled: source.enabled === true,
    strength: numberInRange(source.strength, 1, DEFORMER_RANGES.strength),
    resolution,
    offsets: Array.from({ length: resolution[0] * resolution[1] * resolution[2] * 3 }, (_, i) =>
      typeof offsets[i] === "number" && Number.isFinite(offsets[i]) ? coordinate(offsets[i]) : 0),
    fitToMesh: source.fitToMesh !== false,
    boundsMin: tuple(source.boundsMin, [-DEFORMER_HALF_EXTENT, -DEFORMER_HALF_EXTENT, -DEFORMER_HALF_EXTENT]),
    boundsMax: tuple(source.boundsMax, [DEFORMER_HALF_EXTENT, DEFORMER_HALF_EXTENT, DEFORMER_HALF_EXTENT]),
  };
}

/**
 * `properties` with a cage that holds something: an axis whose Max is not above its Min takes the default bounds. Only for
 * use, never for storing: a cage moved one bound after the other is such a cage in between.
 */
export function withUsableCage<T extends Pick<DeformerProperties, "boundsMin" | "boundsMax">>(properties: T): T {
  const boundsMin = [...properties.boundsMin] as T["boundsMin"], boundsMax = [...properties.boundsMax] as T["boundsMax"];
  for (const axis of [0, 1, 2] as const) {
    if (boundsMax[axis] - boundsMin[axis] >= 0.0001) continue;
    boundsMin[axis] = -DEFORMER_HALF_EXTENT;
    boundsMax[axis] = DEFORMER_HALF_EXTENT;
  }
  return { ...properties, boundsMin, boundsMax };
}

/** Changing cage topology resets offsets rather than reinterpreting old point indices. */
export function updateDeformerProperties(properties: unknown, key: string, value: unknown): DeformerProperties {
  const current = parseDeformerProperties(properties);
  const next = parseDeformerProperties({ ...current, [key]: value });
  if (key === "resolution" && next.resolution.some((axis, i) => axis !== current.resolution[i])) next.offsets.fill(0);
  return next;
}

/** Same-owner Mesh reference: an exact ID wins over an inherited source ID. */
export function deformerTargetMesh(components: readonly SerializedComponent[], targetMeshComponentId: string): SerializedComponent | undefined {
  const meshes = components.filter((component) => component.classId === "MeshComponent");
  return meshes.find((mesh) => mesh.id === targetMeshComponentId)
    ?? meshes.find((mesh) => mesh.sourceId === targetMeshComponentId);
}

/** Same-owner references only. Exact IDs win over inherited source IDs. One enabled cage per mesh. */
export function deformerBindings(_actorId: string, components: readonly SerializedComponent[]): DeformerBinding[] {
  const claimed = new Set<string>();
  const bindings: DeformerBinding[] = [];
  for (const component of components) {
    if (component.classId !== DEFORMER_COMPONENT_CLASS_ID) continue;
    const properties = withUsableCage(parseDeformerProperties(component.properties));
    if (!properties.enabled) continue;
    const target = deformerTargetMesh(components, properties.targetMeshComponentId);
    if (!target || claimed.has(target.id)) continue;
    claimed.add(target.id);
    bindings.push({ id: component.id, ...properties, targetMeshComponentId: target.id });
  }
  return bindings;
}
