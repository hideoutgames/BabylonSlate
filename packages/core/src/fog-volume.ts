import { identitySerializedTransform, type SerializedComponent, type SerializedTransform } from "./scene";
import { numberInRange, type ValueRange } from "./value-range";
import { UNITS_PER_METRE } from "./world-units";

export const FOG_VOLUME_CLASS_ID = "FogVolumeComponent";
/** A Fog Volume's default extent on each axis (10 m). */
const DEFAULT_FOG_VOLUME_SIZE = 10 * UNITS_PER_METRE;
/** Default extinction per world unit (0.1 per metre). */
const DEFAULT_FOG_VOLUME_DENSITY = 0.1 / UNITS_PER_METRE;

export type FogVolumeProperties = {
  enabled: boolean;
  shape: "box" | "sphere";
  /** Full local extents; sphere diameters can differ to form an ellipsoid. */
  size: [number, number, number];
  density: number;
  /** Fraction of each half-extent over which density fades to zero at the edge. */
  edgeFalloff: number;
};

/** What a Fog Volume's numbers are held to by the Inspector and by a write while the game runs. */
export const FOG_VOLUME_RANGES = {
  size: { min: 0.01 },
  density: { min: 0 },
  edgeFalloff: { min: 0, max: 1 },
} as const satisfies Record<string, ValueRange>;

export function parseFogVolumeProperties(value: unknown): FogVolumeProperties {
  const source = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const finite = (entry: unknown, fallback: number): number =>
    typeof entry === "number" && Number.isFinite(entry) ? entry : fallback;
  const size = Array.isArray(source.size) ? source.size : [];
  const dimension = (entry: unknown): number => {
    const value = finite(entry, DEFAULT_FOG_VOLUME_SIZE);
    return value > 0 ? value : DEFAULT_FOG_VOLUME_SIZE;
  };
  return {
    enabled: source.enabled !== false,
    shape: source.shape === "sphere" ? "sphere" : "box",
    size: [dimension(size[0]), dimension(size[1]), dimension(size[2])],
    density: numberInRange(source.density, DEFAULT_FOG_VOLUME_DENSITY, FOG_VOLUME_RANGES.density),
    edgeFalloff: numberInRange(source.edgeFalloff, 0.2, FOG_VOLUME_RANGES.edgeFalloff),
  };
}

export type FogVolumeBinding = {
  id: string;
  properties: FogVolumeProperties;
  /** Component-local transforms from volume to actor origin; actor world is separate. */
  transforms: SerializedTransform[];
  error?: string;
};

/** Preserve attachments through non-rendering components without applying actor world twice. */
export function fogVolumeBindings(components: readonly SerializedComponent[]): FogVolumeBinding[] {
  const volumes = components.filter((component) => component.classId === FOG_VOLUME_CLASS_ID);
  if (!volumes.length) return [];
  const byId = new Map(components.map((component) => [component.id, component]));
  return volumes.map((component) => {
    const binding: FogVolumeBinding = {
      id: component.id,
      properties: parseFogVolumeProperties(component.properties),
      transforms: [],
    };
    const visited = new Set<string>();
    let current: SerializedComponent | undefined = component;
    while (current) {
      if (visited.has(current.id)) {
        binding.error = "Fog Volume has a cyclic component attachment.";
        break;
      }
      visited.add(current.id);
      binding.transforms.push(current.transform ?? identitySerializedTransform());
      if (current.parentId && !byId.has(current.parentId)) {
        binding.error = "Fog Volume has a missing component attachment.";
        break;
      }
      current = current.parentId ? byId.get(current.parentId) : undefined;
    }
    return binding;
  });
}
