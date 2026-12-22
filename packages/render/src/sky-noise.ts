import { Constants } from "@babylonjs/core/Engines/constants";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";

const SIZE = 256;

/** A repeatable value in 0 to 1 for a lattice point: the same clouds on every device and in every run. */
function lattice(x: number, y: number, seed: number): number {
  let hash = Math.imul(x + 374761393, 668265263) ^ Math.imul(y + 1103515245, 2246822519) ^ Math.imul(seed + 1, 3266489917);
  hash = Math.imul(hash ^ (hash >>> 15), 2246822519);
  hash = Math.imul(hash ^ (hash >>> 13), 3266489917);
  return ((hash ^ (hash >>> 16)) >>> 0) / 4294967295;
}

const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);

/** Gradient noise over a grid of `period` cells that repeats at the texture's edges, added to `into`. */
function addGradientOctave(into: Float32Array, period: number, amplitude: number, seed: number): void {
  const slopes = new Float32Array(period * period * 2);
  for (let index = 0; index < period * period; index++) {
    const angle = lattice(index % period, Math.floor(index / period), seed) * 2 * Math.PI;
    slopes[index * 2] = Math.cos(angle);
    slopes[index * 2 + 1] = Math.sin(angle);
  }
  const scale = period / SIZE;
  for (let y = 0; y < SIZE; y++) {
    const row = y * scale, y0 = Math.floor(row), fy = row - y0, v = fade(fy), y1 = (y0 + 1) % period;
    for (let x = 0; x < SIZE; x++) {
      const column = x * scale, x0 = Math.floor(column), fx = column - x0, u = fade(fx), x1 = (x0 + 1) % period;
      const a = (y0 * period + x0) * 2, b = (y0 * period + x1) * 2, c = (y1 * period + x0) * 2, d = (y1 * period + x1) * 2;
      const near = (slopes[a]! * fx + slopes[a + 1]! * fy) * (1 - u) + (slopes[b]! * (fx - 1) + slopes[b + 1]! * fy) * u;
      const far = (slopes[c]! * fx + slopes[c + 1]! * (fy - 1)) * (1 - u) + (slopes[d]! * (fx - 1) + slopes[d + 1]! * (fy - 1)) * u;
      into[y * SIZE + x]! += amplitude * (near * (1 - v) + far * v);
    }
  }
}

/** Round puffs: 1 at scattered points, falling with the distance to the nearest, over a repeating grid of `period` cells. */
function addPuffOctave(into: Float32Array, period: number, amplitude: number, seed: number): void {
  const points = new Float32Array(period * period * 2);
  for (let index = 0; index < period * period; index++) {
    points[index * 2] = lattice(index % period, Math.floor(index / period), seed);
    points[index * 2 + 1] = lattice(index % period, Math.floor(index / period), seed + 101);
  }
  const scale = period / SIZE;
  for (let y = 0; y < SIZE; y++) {
    const row = y * scale, y0 = Math.floor(row), fy = row - y0;
    for (let x = 0; x < SIZE; x++) {
      const column = x * scale, x0 = Math.floor(column), fx = column - x0;
      let nearest = 9;
      for (let j = -1; j <= 1; j++) {
        const cellRow = ((y0 + j + period) % period) * period;
        for (let i = -1; i <= 1; i++) {
          const at = (cellRow + ((x0 + i + period) % period)) * 2;
          const dx = i + points[at]! - fx, dy = j + points[at + 1]! - fy;
          const distance = dx * dx + dy * dy;
          if (distance < nearest) nearest = distance;
        }
      }
      into[y * SIZE + x]! += amplitude * (1 - Math.min(1, Math.sqrt(nearest)));
    }
  }
}

function layer(add: typeof addPuffOctave, octaves: number, firstPeriod: number, seed: number): Uint8Array {
  const sum = new Float32Array(SIZE * SIZE);
  for (let octave = 0; octave < octaves; octave++) add(sum, firstPeriod << octave, 0.5 ** octave, seed + octave);
  let low = Infinity, high = -Infinity;
  for (const value of sum) {
    if (value < low) low = value;
    if (value > high) high = value;
  }
  return Uint8Array.from(sum, (value) => Math.round((255 * (value - low)) / (high - low)));
}

/**
 * The noise's pixels: R broad shapes, G round puffs that billow a cloud's edge, B finer breaks. Each channel's finest
 * cells span several texels, so a sky that magnifies the texture never shows its grid.
 */
export function skyNoisePixels(): Uint8Array {
  const channels = [layer(addGradientOctave, 3, 4, 11), layer(addPuffOctave, 3, 6, 47), layer(addGradientOctave, 3, 10, 83)];
  const data = new Uint8Array(SIZE * SIZE * 4).fill(255);
  channels.forEach((channel, offset) => channel.forEach((value, index) => { data[index * 4 + offset] = value; }));
  return data;
}

const shared = new WeakMap<AbstractEngine, { texture: RawTexture; references: number }>();

/** The repeating noise the sky's clouds are shaped from (`skyNoisePixels`), computed once and shared by an Engine's skies. */
export function skyNoiseTexture(engine: AbstractEngine): { texture: RawTexture; release(): void } {
  let entry = shared.get(engine);
  if (!entry) {
    const texture = new RawTexture(skyNoisePixels(), SIZE, SIZE, Constants.TEXTUREFORMAT_RGBA, engine, true, false, Constants.TEXTURE_TRILINEAR_SAMPLINGMODE);
    texture.name = "Atmosphere sky noise";
    texture.wrapU = texture.wrapV = Constants.TEXTURE_WRAP_ADDRESSMODE;
    entry = { texture, references: 0 };
    shared.set(engine, entry);
  }
  entry.references++;
  const held = entry;
  let released = false;
  return {
    texture: held.texture,
    release: () => {
      if (released) return;
      released = true;
      if (--held.references > 0) return;
      if (shared.get(engine) === held) shared.delete(engine);
      held.texture.dispose();
    },
  };
}
