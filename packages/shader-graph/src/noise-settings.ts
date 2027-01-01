import type { MaterialGraphNode } from "./document";

export const NOISE_TYPE = "noise.levels";
export const VECTOR_NOISE_TYPE = "noise.vector";

export const NOISE_FUNCTIONS = ["simplex", "gradient", "value", "voronoi"] as const;
export type NoiseFunction = (typeof NOISE_FUNCTIONS)[number];
export const NOISE_FUNCTION_LABELS: Readonly<Record<NoiseFunction, string>> = { simplex: "Simplex", gradient: "Gradient", value: "Value", voronoi: "Voronoi" };

export const VECTOR_NOISE_FUNCTIONS = ["cell", "perlin", "gradient", "curl", "voronoi"] as const;
export type VectorNoiseFunction = (typeof VECTOR_NOISE_FUNCTIONS)[number];
export const VECTOR_NOISE_FUNCTION_LABELS: Readonly<Record<VectorNoiseFunction, string>> = {
  cell: "Cellnoise", perlin: "Perlin 3D Noise", gradient: "Perlin Gradient", curl: "Perlin Curl", voronoi: "Voronoi",
};

export const NOISE_MAX_LEVELS = 10;
export const NOISE_MAX_REPEAT = 65_536;

type Settings = Pick<MaterialGraphNode, "properties">;
const whole = (value: unknown, initial: number, most: number) =>
  typeof value === "number" && Number.isFinite(value) ? Math.min(most, Math.max(1, Math.round(value))) : initial;

/** A Noise node's settings, as it starts where one is unset or not one of its own. */
export function noiseSettings({ properties }: Settings) {
  return {
    function: NOISE_FUNCTIONS.find((entry) => entry === properties.function) ?? "simplex" as NoiseFunction,
    levels: whole(properties.levels, 6, NOISE_MAX_LEVELS),
    turbulence: properties.turbulence !== false,
    tiling: properties.tiling === true,
    /** After how many cells of the first level a tiling noise repeats. */
    repeatSize: whole(properties.repeatSize, 512, NOISE_MAX_REPEAT),
  };
}

/** A Vector Noise node's settings. */
export function vectorNoiseSettings({ properties }: Settings) {
  return {
    function: VECTOR_NOISE_FUNCTIONS.find((entry) => entry === properties.function) ?? "cell" as VectorNoiseFunction,
    tiling: properties.tiling === true,
    tileSize: whole(properties.tileSize, 300, NOISE_MAX_REPEAT),
  };
}

/** The catalog's relative cost of one evaluation of each function, by GPU time; Perlin Noise, one simplex noise, is 32. */
const LEVEL_COSTS: Readonly<Record<NoiseFunction, number>> = { simplex: 32, gradient: 64, value: 18, voronoi: 105 };
/** The same where it tiles: each cell then finds its place in the tile, which Value spends the largest share of its time on. */
const TILING_COSTS: Readonly<Record<NoiseFunction, number>> = { simplex: 41, gradient: 82, value: 64, voronoi: 140 };
const VECTOR_COSTS: Readonly<Record<VectorNoiseFunction, number>> = { cell: 4, perlin: 60, gradient: 40, curl: 70, voronoi: 100 };

/** What a noise node costs with its settings, or null for another node, whose cost is the catalog's. */
export function noiseCost(node: Pick<MaterialGraphNode, "properties"> & { nodeType: string }): number | null {
  if (node.nodeType === NOISE_TYPE) {
    const settings = noiseSettings(node);
    return settings.levels * (settings.tiling ? TILING_COSTS : LEVEL_COSTS)[settings.function];
  }
  return node.nodeType === VECTOR_NOISE_TYPE ? VECTOR_COSTS[vectorNoiseSettings(node).function] : null;
}
