import type { NoiseFunction, noiseSettings, VectorNoiseFunction, vectorNoiseSettings } from "@haptic/shader-graph";
import type { FormulaHelper } from "./formula-block";

/**
 * The GLSL of Noise and Vector Noise. Every function draws from a grid whose cells get their random numbers from whole
 * numbers (`hapticNoiseHash`), so a pattern is the same on every device, repeats nowhere by itself, and tiles exactly:
 * a tiling grid takes its cells modulo the tile. A `tile` of 0 is none.
 */

/**
 * pcg3d (Jarzynski and Olano, "Hash Functions for GPU Rendering", 2020): three 16-bit numbers for a cell. Cells are whole
 * numbers, so half of one more changes no quotient that is right; where a GPU divides by a constant through its rounded
 * reciprocal, it keeps a multiple of the tile from falling one short, which would be a seam.
 */
const HASH: FormulaHelper = {
  name: "hapticNoiseHash",
  source: `highp uvec3 hapticNoiseHash(vec3 cell, float tile) {
  if (tile > 0.0) cell -= tile * floor((cell + 0.5) / tile);
  highp uvec3 mixed = uvec3(ivec3(cell)) * 1664525u + 1013904223u;
  mixed.x += mixed.y * mixed.z; mixed.y += mixed.z * mixed.x; mixed.z += mixed.x * mixed.y;
  mixed ^= mixed >> 16u;
  mixed.x += mixed.y * mixed.z; mixed.y += mixed.z * mixed.x; mixed.z += mixed.x * mixed.y;
  return mixed >> 16u;
}`,
};

/** One of the twelve directions from the middle of a cube to its edges, which bound what the corners of a cell give together. */
const EDGE: FormulaHelper = {
  name: "hapticNoiseEdge",
  source: `vec3 hapticNoiseEdge(highp uint random) {
  highp uint edge = (random * 12u) >> 16u;
  vec2 side = vec2(float(edge & 1u), float((edge >> 1u) & 1u)) * 2.0 - 1.0;
  return edge < 4u ? vec3(side, 0.0) : edge < 8u ? vec3(side.x, 0.0, side.y) : vec3(0.0, side);
}`,
};

/** What the eight corners of a cell give, each by its share of the place: `corner` is GLSL over `random` and `arm`. */
const cornered = (name: string, corner: string, scale = ""): FormulaHelper => ({
  name,
  source: `float ${name}(vec3 place, float tile) {
  vec3 cell = floor(place), within = place - cell;
  vec3 far = within * within * within * (within * (within * 6.0 - 15.0) + 10.0);
  float sum = 0.0;
  for (int index = 0; index < 8; index++) {
    vec3 at = vec3(float(index & 1), float((index >> 1) & 1), float(index >> 2));
    vec3 share = mix(1.0 - far, far, at);
    highp uvec3 random = hapticNoiseHash(cell + at, tile);
    vec3 arm = within - at;
    sum += share.x * share.y * share.z * (${corner});
  }
  return sum${scale};
}`,
});
// The most that eight corners can give together is 1.0363.
const GRADIENT = cornered("hapticGradientNoise", "dot(hapticNoiseEdge(random.x), arm)", " * 0.9649");
const VALUE = cornered("hapticValueNoise", "float(random.x) / 32767.5 - 1.0");

/** The nearest of the points that each cell holds, one a cell: where it is, and how far. */
const VORONOI: FormulaHelper = {
  name: "hapticVoronoiNoise",
  source: `vec4 hapticVoronoiNoise(vec3 place, float tile) {
  vec3 cell = floor(place), within = place - cell;
  vec4 nearest = vec4(0.0, 0.0, 0.0, 16.0);
  for (int z = -1; z <= 1; z++) for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec3 at = vec3(float(x), float(y), float(z));
    vec3 point = at + vec3(hapticNoiseHash(cell + at, tile)) / 65536.0;
    vec3 arm = point - within;
    float far = dot(arm, arm);
    if (far < nearest.w) nearest = vec4(point, far);
  }
  return vec4(cell + nearest.xyz, sqrt(nearest.w));
}`,
};

/**
 * Simplex noise, one or three of them from the same corners: of each the slope and, last, the value. A place lies among
 * four corners of a lattice of tetrahedra, each of which gives (0.5 - d²)⁴ times the rise along its direction. 76.8 brings
 * the most that four corners can give together, 1 / 76.88, to just under 1. The corners are hashed by where they stand,
 * in sixths, which is whole numbers, so that the lattice tiles along X, Y and Z wherever the tile is a multiple of three.
 */
const simplex = (channels: readonly string[], type: string, name: string): FormulaHelper => ({
  name,
  source: `${type} ${name}(vec3 place, float tile) {
  vec3 cell = floor(place + dot(place, vec3(1.0 / 3.0)));
  vec3 first = place - cell + dot(cell, vec3(1.0 / 6.0));
  // Of equal parts the earlier counts as the larger, and never all three in a circle: a place on a cell's diagonal, as one
  // number for all axes gives, would take its first and last corner twice.
  vec3 larger = vec3(step(first.yz, first.xy), 1.0 - step(first.z, first.x)), smaller = 1.0 - larger;
  vec3 second = min(larger, smaller.zxy), third = max(larger, smaller.zxy);
  ${type} noise = ${type}(0.0);
  for (int index = 0; index < 4; index++) {
    vec3 at = index == 0 ? vec3(0.0) : index == 1 ? second : index == 2 ? third : vec3(1.0);
    vec3 arm = first - at + dot(at, vec3(1.0 / 6.0)), corner = cell + at, edge;
    float near = max(0.5 - dot(arm, arm), 0.0), cube = near * near * near, rise;
    highp uvec3 random = hapticNoiseHash(corner * 6.0 - dot(corner, vec3(1.0)), tile * 6.0);
${channels.map((channel, index) => `    edge = hapticNoiseEdge(random.${"xyz"[index]}); rise = dot(edge, arm);
    noise${channel} += cube * vec4(near * edge - 8.0 * rise * arm, near * rise);`).join("\n")}
  }
  return noise * 76.8;
}`,
});
const SIMPLEX = simplex([""], "vec4", "hapticSimplexNoise");
const SIMPLEX_3 = simplex(["[0]", "[1]", "[2]"], "mat3x4", "hapticSimplexNoise3");

const LEVELS: Readonly<Record<NoiseFunction, { helpers: readonly FormulaHelper[]; value: string }>> = {
  simplex: { helpers: [HASH, EDGE, SIMPLEX], value: "hapticSimplexNoise(place, cells).w" },
  gradient: { helpers: [HASH, EDGE, GRADIENT], value: "hapticGradientNoise(place, cells)" },
  value: { helpers: [HASH, VALUE], value: "hapticValueNoise(place, cells)" },
  // A distance, which is 0 or more, brought to where the others lie. Past 1 only in about one place in a thousand.
  voronoi: { helpers: [HASH, VORONOI], value: "min(hapticVoronoiNoise(place, cells).w, 1.0) * 2.0 - 1.0" },
};
/** GLSL for how many cells a tile of `size` cells really has: on a simplex lattice the nearest multiple of three. */
const tiled = (threes: boolean, size: number) => `${threes ? Math.max(Math.round(size / 3), 1) * 3 : size}.0`;

/** The functions a Noise node of these settings calls; the last is its own, over `NOISE_PINS`. */
export function noiseHelpers({ function: kind, levels, turbulence, tiling, repeatSize }: ReturnType<typeof noiseSettings>): FormulaHelper[] {
  const { helpers, value } = LEVELS[kind];
  const name = `hapticNoise_${kind}${levels}${turbulence ? "_turbulent" : ""}${tiling ? `_${repeatSize}` : ""}`;
  return [...helpers, {
    name,
    source: `float ${name}(vec3 position, float scale, float levelScale, float outputMin, float outputMax, float filterWidth) {
  vec3 place = position * scale;
  float finer = max(levelScale, 1.0), width = filterWidth * scale, share = 1.0, sum = 0.0;
  // Rounded once: a level of its own rounding would repeat at a distance of its own, and the sum of them nowhere.
  float cells = ${tiling ? tiled(kind === "simplex", repeatSize) : "0.0"};
  for (int level = 0; level < ${levels}; level++) {
    share *= clamp(1.0 - width, 0.0, 1.0);
    sum += ${turbulence ? `abs(${value})` : `(${value})`} * share;
    place *= finer; width *= finer; share /= finer;${tiling ? " cells *= finer;" : ""}
  }
  return mix(outputMin, outputMax, ${turbulence ? "sum" : "sum * 0.5 + 0.5"});
}`,
  }];
}
export const NOISE_PINS = { position: "vec3", scale: "float", levelScale: "float", outputMin: "float", outputMax: "float", filterWidth: "float" } as const;

/** GLSL for a Vector Noise's XYZ and W, over the place and the cells of its tile; 1 in W where the function has no value for it. */
const VECTORS: Readonly<Record<VectorNoiseFunction, { helpers: readonly FormulaHelper[]; threes?: true; body: string }>> = {
  cell: { helpers: [HASH], body: "return vec4(vec3(hapticNoiseHash(floor(place), cells)) / 65535.0, 1.0);" },
  perlin: { helpers: [HASH, EDGE, SIMPLEX_3], threes: true, body: "mat3x4 noise = hapticSimplexNoise3(place, cells); return vec4(noise[0].w, noise[1].w, noise[2].w, 1.0);" },
  gradient: { helpers: [HASH, EDGE, SIMPLEX], threes: true, body: "return hapticSimplexNoise(place, cells);" },
  curl: {
    helpers: [HASH, EDGE, SIMPLEX_3], threes: true,
    body: "mat3x4 noise = hapticSimplexNoise3(place, cells); return vec4(noise[2].y - noise[1].z, noise[0].z - noise[2].x, noise[1].x - noise[0].y, 1.0);",
  },
  voronoi: { helpers: [HASH, VORONOI], body: "return hapticVoronoiNoise(place, cells);" },
};
export function vectorNoiseHelpers({ function: kind, tiling, tileSize }: ReturnType<typeof vectorNoiseSettings>): FormulaHelper[] {
  const { helpers, threes, body } = VECTORS[kind], name = `hapticVectorNoise_${kind}${tiling ? `_${tileSize}` : ""}`;
  return [...helpers, { name, source: `vec4 ${name}(vec3 place) {\n  float cells = ${tiling ? tiled(threes === true, tileSize) : "0.0"};\n  ${body}\n}` }];
}
