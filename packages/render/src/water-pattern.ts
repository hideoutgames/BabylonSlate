/**
 * The pattern water's foam, caustics and tint are drawn with: one small tiling texture, made in code once per engine, in
 * place of noise worked out again for every pixel. Its mips fade each channel into its average with distance.
 *
 * - R, foam: lace around holes of two sizes, spread evenly over its range: the share of it above 1 − a is a.
 * - G, caustics: thin, bright, curved lines, as light focused by waves draws them.
 * - B and A, clouds: soft noise, broad and finer, to vary edges and open water.
 */
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { Constants } from "@babylonjs/core/Engines/constants";
// Registers the Engine's raw texture functions, which the pattern is created with.
import "@babylonjs/core/Engines/Extensions/engine.rawTexture";
import {
  NodeMaterialBlockConnectionPointTypes as Types,
} from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockConnectionPointTypes";
import type { NodeMaterialBuildState } from "@babylonjs/core/Materials/Node/nodeMaterialBuildState";
import { ThinTexture } from "@babylonjs/core/Materials/Textures/thinTexture";
import type { Effect } from "@babylonjs/core/Materials/effect";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Scene } from "@babylonjs/core/scene";
import { registerEngineSharedTextures } from "./engine-shared-textures";
import { patternHelpers, stripShaderComments, WATER_ORIGIN_UNIFORM, WATER_PATTERN_SAMPLER, WATER_PATTERN_TEXELS as SIZE } from "./water-material";
import { WATER_SURFACE_DEFINE } from "./water-surface-block";

/** A deterministic hash of a lattice cell. */
function cellHash(x: number, y: number, seed: number): number {
  let h = Math.imul(x + 1, 0x27d4eb2d) ^ Math.imul(y + 1, 0x165667b1) ^ Math.imul(seed + 1, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/**
 * Tiling clouds, mostly within 0 to 1 and about `cells` across the tile: 24 waves of every heading at random phases, so
 * nothing lines up with the tile's edges.
 */
function clouds(cells: number, seed: number): (x: number, y: number) => number {
  const size = SIZE, mask = size - 1, cosine = Float32Array.from({ length: size }, (_, i) => Math.cos(2 * Math.PI * i / size));
  const waves = Array.from({ length: 24 }, (_, i) => {
    const hash = cellHash(i, cells, seed), angle = Math.PI * (i + (hash & 0xfff) / 0x1000) / 24, length = cells * (0.5 + 1.7 * ((i * 0.618) % 1));
    const x = Math.round(Math.cos(angle) * length), y = Math.round(Math.sin(angle) * length);
    return { x, y, phase: hash >>> 24, height: 0.2 * cells / Math.max(1, Math.hypot(x, y)) / Math.sqrt(12) };
  });
  return (x, y) => waves.reduce((sum, wave) => sum + wave.height * cosine[(wave.x * x + wave.y * y + wave.phase) & mask]!, 0.5);
}

/**
 * Tiling cells, one point in each of `cells` squared, up to `spread` of a cell off its middle. `edge(u, v)`, in tiles, is
 * how much further the second nearest point is than the nearest, in cells: 0 on the line between two, growing away from it.
 */
class Cells {
  /** The points with the opposite edges' repeated around them, so a read near an edge wraps nothing. */
  private readonly points: Float32Array;
  private readonly cells: number;
  constructor(cells: number, seed: number, spread = 1) {
    this.cells = cells;
    const row = cells + 2;
    this.points = new Float32Array(row * row * 2);
    for (let y = 0; y < row; y++) for (let x = 0; x < row; x++) {
      const hash = cellHash((x - 1 + cells) % cells, (y - 1 + cells) % cells, seed), at = (y * row + x) * 2;
      this.points[at] = x - 0.5 + spread * ((hash & 0xffff) / 0x10000 - 0.5);
      this.points[at + 1] = y - 0.5 + spread * ((hash >>> 16) / 0x10000 - 0.5);
    }
  }
  edge(u: number, v: number): number {
    const { cells, points } = this, row = cells + 2, x = (u - Math.floor(u)) * cells, y = (v - Math.floor(v)) * cells;
    const corner = (Math.min(cells - 1, Math.floor(y)) * row + Math.min(cells - 1, Math.floor(x))) * 2;
    let first = Infinity, second = Infinity;
    for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) {
      const at = corner + (j * row + i) * 2, dx = points[at]! - x, dy = points[at + 1]! - y, square = dx * dx + dy * dy;
      if (square < first) { second = first; first = square; } else if (square < second) second = square;
    }
    return Math.sqrt(second) - Math.sqrt(first);
  }
}

/** Replaces each value by the share of values below it, so every value is about as common as any other. */
function spreadEvenly(values: Float32Array): void {
  let low = Infinity, high = -Infinity;
  for (const value of values) { low = Math.min(low, value); high = Math.max(high, value); }
  const bins = 4096, below = new Float32Array(bins + 1), bin = (value: number) => (value - low) / (high - low) * bins;
  for (const value of values) below[Math.min(bins, Math.floor(bin(value)) + 1)]! += 1 / values.length;
  for (let i = 1; i <= bins; i++) below[i]! += below[i - 1]!;
  for (let i = 0; i < values.length; i++) {
    const at = Math.min(bins - 1, Math.floor(bin(values[i]!)));
    values[i] = below[at]! + (below[at + 1]! - below[at]!) * (bin(values[i]!) - at);
  }
}

let pattern: Uint8Array | undefined;
/** The pattern's texels, RGBA8 (`WATER_PATTERN_TEXELS` squared); the same on every machine. */
export function waterPatternData(): Uint8Array {
  if (pattern) return pattern;
  const size = SIZE, foam = new Float32Array(size * size), data = new Uint8Array(size * size * 4);
  const byte = (value: number) => Math.round(255 * Math.max(0, Math.min(1, value)));
  const wide = new Cells(6, 3), narrow = new Cells(15, 5), focus = new Cells(6, 41, 0.86);
  const bendU = clouds(5, 11), bendV = clouds(5, 17), soft = clouds(4, 47), finer = clouds(11, 53);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = y * size + x, cloud = soft(x, y);
    // Drawn on ground that is bent, so every line curves.
    const u = (x + 0.5) / size + 0.11 * (bendU(x, y) - 0.5), v = (y + 0.5) / size + 0.11 * (bendV(x, y) - 0.5);
    foam[i] = Math.exp(-3 * wide.edge(u, v)) + 0.5 * Math.exp(-4 * narrow.edge(u, v)) + 0.6 * cloud;
    const line = focus.edge(u, v);
    // A bright core in a wide glow, brighter in some places than in others.
    data[i * 4 + 1] = byte((0.75 * Math.exp(-11 * line) + 0.4 * Math.exp(-3.5 * line)) * (0.35 + 1.2 * cloud));
    data[i * 4 + 2] = byte(cloud);
    data[i * 4 + 3] = byte(finer(x, y));
  }
  spreadEvenly(foam);
  for (let i = 0; i < foam.length; i++) data[i * 4] = byte(foam[i]!);
  return pattern = data;
}

const textures = new WeakMap<AbstractEngine, ThinTexture>();
/** The pattern as `engine`'s water samples it: repeating and mipmapped, shared, and disposed with the engine. */
export function waterPatternTexture(engine: AbstractEngine): ThinTexture {
  let texture = textures.get(engine);
  if (!texture) {
    texture = new ThinTexture(engine.createRawTexture(waterPatternData(), SIZE, SIZE, Constants.TEXTUREFORMAT_RGBA, true, false,
      Constants.TEXTURE_TRILINEAR_SAMPLINGMODE, null, Constants.TEXTURETYPE_UNSIGNED_BYTE));
    texture.wrapU = texture.wrapV = Constants.TEXTURE_WRAP_ADDRESSMODE;
    texture.anisotropicFilteringLevel = 2;
    textures.set(engine, texture);
    registerEngineSharedTextures(engine, () => [textures.get(engine)]);
    engine.onDisposeObservable.addOnce(() => { textures.get(engine)?.dispose(); textures.delete(engine); });
  }
  return texture;
}

/** Declares the pattern and the floating origin in one stage's program, once. */
export function declareWaterPattern(state: NodeMaterialBuildState): void {
  state._emitUniformFromString(WATER_ORIGIN_UNIFORM, Types.Vector4);
  if (state.samplers.includes(WATER_PATTERN_SAMPLER)) return;
  state.samplers.push(WATER_PATTERN_SAMPLER);
  state._samplerDeclaration += `#ifdef ${WATER_SURFACE_DEFINE}\nuniform highp sampler2D ${WATER_PATTERN_SAMPLER};\n#endif\n`;
}

/** Declares the pattern in a fragment program and the function that reads it (`patternHelpers`), once per graph. */
export function emitWaterPattern(state: NodeMaterialBuildState): void {
  declareWaterPattern(state);
  state._emitFunction("swnPattern", `#ifdef ${WATER_SURFACE_DEFINE}\n${stripShaderComments(patternHelpers())}\n#endif\n`, "");
}

/** Binds what `declareWaterPattern` declares. */
export function bindWaterPattern(effect: Effect, scene: Scene): void {
  const origin = scene.floatingOriginMode ? scene.floatingOriginOffset : Vector3.ZeroReadOnly;
  effect.setFloat4(WATER_ORIGIN_UNIFORM, origin.x, origin.y, origin.z, 0);
  effect.setTexture(WATER_PATTERN_SAMPLER, waterPatternTexture(scene.getEngine()));
}
