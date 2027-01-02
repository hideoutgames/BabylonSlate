import type { Camera } from "@babylonjs/core/Cameras/camera";
import type { ThinEngine } from "@babylonjs/core/Engines/thinEngine";
import type { Material } from "@babylonjs/core/Materials/material";
import type { MultiMaterial } from "@babylonjs/core/Materials/multiMaterial";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import type { Effect } from "@babylonjs/core/Materials/effect";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Node } from "@babylonjs/core/node";
import type { Scene } from "@babylonjs/core/scene";
import { emittedLightColor } from "@haptic/shader-graph/emit-light";
import type { EmissiveLightHost } from "./emissive-light";

/*
 * The light that Materials with Emit Light give off: every glowing object's light is summed into a small 3D texture
 * around the camera, which each lit pixel reads twice, whatever the number of objects. A game loads this file only when
 * a Material of its Scene has the option on, so it imports no value of the player's own file (`apps/player/vite.config.ts`).
 */

/** Cells along x, y and z, one metre each. x and y wrap in the sampler; z wraps by hand, with a copied layer at each end, so the light's color and its direction share one texture. */
export const EMISSIVE_CELLS = [64, 32, 64] as const;
const [GX, GY, GZ] = EMISSIVE_CELLS;
/** World units (centimetres). */
export const EMISSIVE_CELL_SIZE = 100;
const LAYERS = GZ + 2;
export const EMISSIVE_TEXTURE_DEPTH = LAYERS * 2;
/** Floats an accumulated cell holds: the light's RGB and its luminance-weighted direction. */
const SUMS = 6;
/** How many cells the window lags behind the camera: a camera that sways about a border moves nothing. */
const LAG = 1;
/** How far ahead of the camera the window's middle lies: a player looks there. */
const AHEAD = 8 * EMISSIVE_CELL_SIZE;
/** A light is never sharper than its cells can hold: a small lamp that moves would flicker between them. */
const SOFTNESS = (EMISSIVE_CELL_SIZE / 2) ** 2;
/** An object that moved less than this (world units), or changed its light by less than this share, is left as it is. */
const MOVED = EMISSIVE_CELL_SIZE / 20, CHANGED = 0.01;
/**
 * What a frame may spend on following the camera and on lights that moved or changed: one unit is a cell written, and a
 * cell one light reaches counts `REACHED` more. Work, not time: WebKit's clock has steps of a millisecond. A unit took
 * about 6 ns in Node on a fast desktop, so a full share 0.1 ms there; a tablet is some times slower.
 */
export const EMISSIVE_FRAME_WORK = 15_000;
const REACHED = 1;
/** What reading one object that moved or changed counts, and the share of a frame's work that goes to reading them. */
const READ = 40, READ_SHARE = 0.5;
/** What looking at one waiting light counts, for the nearest to be picked. */
const LOOKED = 0.5;
/** How far from `EmissiveLightVolume.centre` the light reaches, in world units: to the window's sides, less its lag and the half cell the sampler blends over. */
export const EMISSIVE_REACH = EMISSIVE_CELLS.map((count) => (count / 2 - LAG - 0.5) * EMISSIVE_CELL_SIZE) as [number, number, number];
/** Over the last of it the light fades out. */
export const EMISSIVE_FADE = 4 * EMISSIVE_CELL_SIZE;
/** Frames in which the light comes up after a jump of the camera had it built anew. */
const RISE_FRAMES = 15;

/** A glowing object's light: its box (middle, three unit axes, half sizes along them), linear RGB at its surface, and range. */
export interface EmissiveSource {
  /** 15 numbers: the middle, the three axes, the half sizes. World units. */
  box: readonly number[];
  color: readonly [number, number, number];
  range: number;
}
type Held = EmissiveSource & { radius: number; luminance: number; low: readonly number[]; high: readonly number[] };
type Emitter = { now: Held | null; next: Held | null; waited: number };
type Box = { at: [number, number, number]; size: [number, number, number] };
type Job = Box & { done: number; whole: boolean };
type Point = { x: number; y: number; z: number };

/** A 32-bit float, given by its bits, as a half float; too small a one is 0. */
function half(held: number): number {
  const sign = (held >> 16) & 0x8000, exponent = ((held >> 23) & 255) - 112;
  return exponent <= 0 ? sign : exponent >= 31 ? sign | 0x7bff : sign | (exponent << 10) | ((held & 0x7fffff) >> 13);
}
const wrap = (value: number, count: number) => ((value % count) + count) % count;
const GRID = EMISSIVE_CELLS;

/** An emitter as the volume holds it: with the cells it reaches and the radius of a ball of its surface. */
function hold(source: EmissiveSource): Held {
  const { box, range } = source, low: number[] = [], high: number[] = [];
  const [hx, hy, hz] = [box[12]!, box[13]!, box[14]!];
  for (let axis = 0; axis < 3; axis++) {
    const reach = range + Math.abs(box[3 + axis]!) * hx + Math.abs(box[6 + axis]!) * hy + Math.abs(box[9 + axis]!) * hz;
    low.push(Math.floor((box[axis]! - reach) / EMISSIVE_CELL_SIZE));
    high.push(Math.ceil((box[axis]! + reach) / EMISSIVE_CELL_SIZE));
  }
  const [r, g, b] = source.color;
  return { ...source, low, high, radius: Math.sqrt((hx * hy + hy * hz + hx * hz) * 2 / Math.PI), luminance: r * 0.2126 + g * 0.7152 + b * 0.0722 };
}

function differs(a: Held | null, b: Held | null): boolean {
  if (!a || !b) return a !== b;
  if (Math.abs(a.range - b.range) > MOVED || a.box.some((value, index) => Math.abs(value - b.box[index]!) > (index >= 3 && index < 12 ? CHANGED : MOVED))) return true;
  const most = Math.max(...a.color, ...b.color);
  return a.color.some((value, index) => Math.abs(value - b.color[index]!) > most * CHANGED);
}

/**
 * The summed light in cells fixed to the world, of which a window follows the camera: a step fills only the slab of
 * cells that came in, and a light that moved only the cells it reached and reaches. `upload` is told each box of texels
 * that changed in `data`.
 */
export class EmissiveLightVolume {
  /** The texels, in half floats. */
  readonly data = new Uint16Array(GX * GY * EMISSIVE_TEXTURE_DEPTH * 4);
  private readonly sums = new Float32Array(GX * GY * GZ * SUMS);
  /** The same numbers by their bits, as a half float is made from them. */
  private readonly bits = new Int32Array(this.sums.buffer);
  private readonly emitters = new Map<unknown, Emitter>();
  private readonly pending = new Set<Emitter>();
  /** Lights that are gone, with their keys: dropped once the volume no longer holds them. */
  private readonly leaving = new Map<Emitter, unknown>();
  private job: Job | null = null;
  /** The window's first cell. */
  private readonly origin: [number, number, number] = [0, 0, 0];
  /** What the fade is about: the place ahead of the camera, in cells, never further from the window's middle than the lag. */
  private readonly seen: [number, number, number] = [0, 0, 0];
  private built = false;
  private covered = false;
  private risen = 0;
  private readonly upload: (x: number, y: number, z: number, w: number, h: number, d: number) => void;
  /** Work done so far, in the units of `EMISSIVE_FRAME_WORK`. */
  work = 0;
  /** Goes up with every change of what it lights: texels sent, or its strength. */
  revision = 0;

  constructor(upload: (x: number, y: number, z: number, w: number, h: number, d: number) => void) { this.upload = upload; }

  /** How much of the light shows: 0 while it is built anew after a jump, then rising to 1. */
  get strength(): number { return Math.min(1, this.risen / RISE_FRAMES); }
  /** The window's middle, in world units. */
  middle(axis: 0 | 1 | 2): number { return (this.origin[axis] + GRID[axis] / 2) * EMISSIVE_CELL_SIZE; }
  /** The middle of the light that shows, in world units: it goes with the camera, not in the window's steps. */
  centre(axis: 0 | 1 | 2): number { return this.seen[axis] * EMISSIVE_CELL_SIZE; }
  /** Whether a loading screen covers what is built, so nothing is spread over frames. */
  get hidden(): boolean { return this.covered || !this.built; }
  /** Lights the volume holds or is about to. */
  get lights(): number { return this.emitters.size; }
  /** Lights whose change is not drawn yet. */
  get waiting(): number { return this.pending.size; }

  set(key: unknown, source: EmissiveSource | null): void {
    let emitter = this.emitters.get(key);
    const lit = source && source.range > 0 && Math.max(...source.color) > 0 ? hold(source) : null;
    if (!emitter) {
      if (!lit) return;
      this.emitters.set(key, emitter = { now: null, next: null, waited: 0 });
    }
    // Nothing of it in the window, before or now: no cell waits for it.
    if (!this.reaches(emitter.now) && !this.reaches(lit)) {
      this.pending.delete(emitter);
      this.leaving.delete(emitter);
      emitter.now = emitter.next = lit;
      if (!lit) this.emitters.delete(key);
      return;
    }
    if (!differs(emitter.now, lit)) { emitter.next = emitter.now; this.pending.delete(emitter); }
    else if (!this.pending.has(emitter) || differs(emitter.next, lit)) { emitter.next = lit; this.pending.add(emitter); }
    if (!lit && !this.pending.has(emitter)) this.emitters.delete(key);
    else if (!lit) this.leaving.set(emitter, key);
    else this.leaving.delete(emitter);
  }
  /** Has the next update build everything at once, and until `settle` every later jump and change as well: a loading screen covers it. */
  restart(): void { this.rebuild(); this.covered = true; }
  /** Has the next update build and send everything once: the texture came back empty. */
  rebuild(): void { this.built = false; this.job = null; }
  /** The Scene shows: from now on a frame's share of the work is all a change gets. */
  settle(): void { this.covered = false; }

  /** Brings the volume to a frame seen from `eye` along `forward`, of whose share `used` is spent. Nothing to do costs a few comparisons. */
  update(eye: Point, forward: Point, used = 0): void {
    const { seen } = this;
    seen[0] = (eye.x + forward.x * AHEAD) / EMISSIVE_CELL_SIZE;
    seen[1] = (eye.y + forward.y * AHEAD) / EMISSIVE_CELL_SIZE;
    seen[2] = (eye.z + forward.z * AHEAD) / EMISSIVE_CELL_SIZE;
    if (!this.built) {
      for (let axis = 0; axis < 3; axis++) this.origin[axis] = Math.round(seen[axis]!) - GRID[axis]! / 2;
      this.startWhole();
      this.run(Infinity);
      this.built = true;
      this.risen = RISE_FRAMES;
      this.revision++;
      return;
    }
    const start = this.work - used, share = this.covered ? Infinity : EMISSIVE_FRAME_WORK;
    this.follow(start + share);
    if (this.covered) this.risen = RISE_FRAMES;
    for (const emitter of this.pending) emitter.waited++;
    if (this.job || this.pending.size) this.run(start + share - this.work, eye);
    if (this.risen < RISE_FRAMES && !this.job?.whole) { this.risen++; this.revision++; }
  }

  private reaches(source: Held | null): boolean {
    const { origin } = this;
    return source !== null && source.low[0]! < origin[0] + GX && source.high[0]! > origin[0] && source.low[1]! < origin[1] + GY && source.high[1]! > origin[1] &&
      source.low[2]! < origin[2] + GZ && source.high[2]! > origin[2];
  }

  /** How many cells the camera is past the window's lag along `axis`. */
  private behind(axis: number): number {
    const off = this.seen[axis]! - this.origin[axis]! - GRID[axis]! / 2;
    return off > LAG ? off - LAG : off < -LAG ? off + LAG : 0;
  }

  /** Moves the window after the camera, a layer of cells at a time, until the work done reaches `until`; a faster camera is caught up with in the next frames. */
  private follow(until: number): void {
    const { origin, seen } = this;
    for (let axis = 0; axis < 3; axis++) {
      if (Math.abs(this.behind(axis)) <= GRID[axis]! / 2) continue;
      // A jump: dark until the new place is built, over some frames.
      for (let each = 0; each < 3; each++) origin[each] = Math.round(seen[each]!) - GRID[each]! / 2;
      this.risen = 0;
      this.revision++;
      this.startWhole();
      return;
    }
    while (this.work < until) {
      let axis = 0;
      for (let other = 1; other < 3; other++) if (Math.abs(this.behind(other)) > Math.abs(this.behind(axis))) axis = other;
      const behind = this.behind(axis);
      if (behind === 0) break;
      origin[axis]! += behind > 0 ? 1 : -1;
      const at: Box["at"] = [...origin], size: Box["size"] = [...GRID];
      if (behind > 0) at[axis] = origin[axis]! + GRID[axis]! - 1;
      size[axis] = 1;
      this.fill(at, size, 0, size[2]);
      this.send({ at, size });
    }
    // The light that shows ends inside the window, also while the window is still on its way.
    for (let axis = 0; axis < 3; axis++) seen[axis]! -= this.behind(axis);
  }

  private startWhole(): void {
    for (const emitter of this.pending) this.take(emitter);
    this.pending.clear();
    this.job = { at: [...this.origin], size: [...GRID], done: 0, whole: true };
  }

  private take(emitter: Emitter): void {
    emitter.now = emitter.next;
    emitter.waited = 0;
    if (emitter.now || !this.leaving.has(emitter)) return;
    this.emitters.delete(this.leaving.get(emitter));
    this.leaving.delete(emitter);
  }

  private run(budget: number, eye?: { x: number; y: number; z: number }): void {
    while (budget > 0) {
      const job = this.job ??= this.nextJob(eye);
      if (!job) return;
      const from = this.work;
      // Whole layers of it until the frame's share is spent; its texels go up once all are worked out.
      do this.fill(job.at, job.size, job.done, ++job.done);
      while (job.done < job.size[2] && this.work - from < budget);
      budget -= this.work - from;
      if (job.done < job.size[2]) return;
      this.send(job);
      this.job = null;
    }
  }

  /** The cells of the changed light to draw next: the nearest one, the longer one waited the sooner. */
  private nextJob(eye: { x: number; y: number; z: number } | undefined): Job | null {
    for (;;) {
      let next: Emitter | null = null, rank = Infinity;
      for (const emitter of this.pending) {
        const { box } = (emitter.next ?? emitter.now)!;
        // The window may have left it behind since it changed.
        if (!this.reaches(emitter.now) && !this.reaches(emitter.next)) { this.pending.delete(emitter); this.take(emitter); continue; }
        const away = eye ? (box[0]! - eye.x) ** 2 + (box[1]! - eye.y) ** 2 + (box[2]! - eye.z) ** 2 : 0;
        const own = away / (1 + emitter.waited) ** 2;
        if (own < rank) { rank = own; next = emitter; }
      }
      this.work += this.pending.size * LOOKED;
      if (!next) return null;
      const at: number[] = [], size: number[] = [];
      for (let axis = 0; axis < 3; axis++) {
        const low = Math.min(next.now?.low[axis] ?? Infinity, next.next?.low[axis] ?? Infinity), high = Math.max(next.now?.high[axis] ?? -Infinity, next.next?.high[axis] ?? -Infinity);
        at.push(Math.max(low, this.origin[axis]!));
        size.push(Math.min(high, this.origin[axis]! + GRID[axis]!) - at[axis]!);
      }
      this.pending.delete(next);
      this.take(next);
      if (size.every((count) => count > 0)) return { at: at as Box["at"], size: size as Box["size"], done: 0, whole: false };
    }
  }

  /** Works out the layers `from` to `to` of a box of cells from every light, as far as the window still holds them. */
  private fill(at: Box["at"], size: Box["size"], from: number, to: number): void {
    const low = [0, 0, 0], high = [0, 0, 0];
    for (let axis = 0; axis < 3; axis++) {
      low[axis] = Math.max(at[axis]! + (axis === 2 ? from : 0), this.origin[axis]!);
      high[axis] = Math.min(axis === 2 ? at[2] + to : at[axis]! + size[axis]!, this.origin[axis]! + GRID[axis]!);
      if (high[axis]! <= low[axis]!) { this.work++; return; }
    }
    const [x0, y0, z0] = low as Box["at"], w = high[0]! - x0, h = high[1]! - y0, d = high[2]! - z0;
    this.sums.fill(0, 0, w * h * d * SUMS);
    this.work += w * h * d;
    for (const { now } of this.emitters.values()) if (now) this.add(now, x0, y0, z0, w, h, d);
    this.write(x0, y0, z0, w, h, d);
  }

  private add({ box, color, range, radius, luminance, low, high }: Held, x0: number, y0: number, z0: number, w: number, h: number, d: number): void {
    const ax = Math.max(x0, low[0]!), bx = Math.min(x0 + w, high[0]!), ay = Math.max(y0, low[1]!), by = Math.min(y0 + h, high[1]!);
    const az = Math.max(z0, low[2]!), bz = Math.min(z0 + d, high[2]!);
    if (ax >= bx || ay >= by || az >= bz) return;
    const { sums } = this, [red, green, blue] = color, own = radius * radius, least = Math.min(box[12]!, box[13]!, box[14]!);
    this.work += (bx - ax) * (by - ay) * (bz - az) * REACHED;
    const px = box[0]!, py = box[1]!, pz = box[2]!, ux = box[3]!, uy = box[4]!, uz = box[5]!, vx = box[6]!, vy = box[7]!, vz = box[8]!, wx = box[9]!, wy = box[10]!, wz = box[11]!;
    const hu = box[12]!, hv = box[13]!, hw = box[14]!, iu = hu - least, iv = hv - least, iw = hw - least, reach = range * range, step = EMISSIVE_CELL_SIZE;
    for (let z = az; z < bz; z++) for (let y = ay; y < by; y++) {
      let index = (((z - z0) * h + (y - y0)) * w + (ax - x0)) * SUMS;
      const dy = (y + 0.5) * step - py, dz = (z + 0.5) * step - pz;
      for (let x = ax; x < bx; x++, index += SUMS) {
        // How far the box is, and where its light comes from: the nearest point of its core, which is the middle of a cube
        // and the line through a tube. So the floor a lamp stands on is lit from above, and beside a tube all along it.
        const dx = (x + 0.5) * step - px, u = dx * ux + dy * uy + dz * uz, v = dx * vx + dy * vy + dz * vz, t = dx * wx + dy * wy + dz * wz;
        const pu = u > hu ? u - hu : u < -hu ? u + hu : 0, pv = v > hv ? v - hv : v < -hv ? v + hv : 0, pw = t > hw ? t - hw : t < -hw ? t + hw : 0;
        const squared = pu * pu + pv * pv + pw * pw;
        if (squared >= reach) continue;
        const cu = u > iu ? u - iu : u < -iu ? u + iu : 0, cv = v > iv ? v - iv : v < -iv ? v + iv : 0, cw = t > iw ? t - iw : t < -iw ? t + iw : 0;
        const share = squared / reach, window = 1 - share * share, from = radius + Math.sqrt(squared);
        const strength = window * window * own / (from * from + SOFTNESS), toward = -strength * luminance / (Math.sqrt(cu * cu + cv * cv + cw * cw) + 1);
        sums[index]! += red * strength; sums[index + 1]! += green * strength; sums[index + 2]! += blue * strength;
        sums[index + 3]! += (cu * ux + cv * vx + cw * wx) * toward;
        sums[index + 4]! += (cu * uy + cv * vy + cw * wy) * toward;
        sums[index + 5]! += (cu * uz + cv * vz + cw * wz) * toward;
      }
    }
  }

  private write(x0: number, y0: number, z0: number, w: number, h: number, d: number): void {
    const { bits, data } = this, directions = LAYERS * GY * GX * 4, first = wrap(x0, GX);
    let index = 0;
    for (let z = 0; z < d; z++) {
      const layer = wrap(z0 + z, GZ), copy = layer === 0 ? LAYERS - 1 : layer === GZ - 1 ? 0 : -1;
      for (let y = 0; y < h; y++) {
        const row = ((layer + 1) * GY + wrap(y0 + y, GY)) * GX, copied = copy < 0 ? -1 : (copy * GY + wrap(y0 + y, GY)) * GX;
        for (let x = 0, column = first; x < w; x++, index += SUMS, column = column + 1 === GX ? 0 : column + 1) {
          const texel = (row + column) * 4, toward = texel + directions;
          data[texel] = half(bits[index]!); data[texel + 1] = half(bits[index + 1]!); data[texel + 2] = half(bits[index + 2]!);
          data[toward] = half(bits[index + 3]!); data[toward + 1] = half(bits[index + 4]!); data[toward + 2] = half(bits[index + 5]!);
          if (copied < 0) continue;
          const other = (copied + column) * 4;
          for (let part = 0; part < 3; part++) { data[other + part] = data[texel + part]!; data[other + directions + part] = data[toward + part]!; }
        }
      }
    }
  }

  /** Names a box's texels: in up to two parts along each axis, where it wraps, with the layers copied beyond the ends. */
  private send({ at, size }: Box): void {
    this.revision++;
    const parts = (from: number, count: number, whole: number): [number, number][] => {
      const first = wrap(from, whole);
      return count >= whole ? [[0, whole]] : first + count <= whole ? [[first, count]] : [[first, whole - first], [0, first + count - whole]];
    };
    if (size[0] === GX && size[1] === GY && size[2] === GZ) return this.upload(0, 0, 0, GX, GY, EMISSIVE_TEXTURE_DEPTH);
    for (const [pz, cz] of parts(at[2], size[2], GZ)) {
      // A part at an end reaches into the copied layer beyond it; the copy at the other end is a part of its own.
      const layers: [number, number][] = [[pz + 1, cz]];
      if (pz === 0) layers.push([LAYERS - 1, 1]);
      if (pz + cz === GZ) layers.push([0, 1]);
      for (const [layer, count] of layers) for (const [py, cy] of parts(at[1], size[1], GY)) for (const [px, cx] of parts(at[0], size[0], GX)) {
        this.upload(px, py, layer, cx, cy, count);
        this.upload(px, py, layer + LAYERS, cx, cy, count);
      }
    }
  }
}

/** The GLSL behind `HAPTIC_EMISSIVE_LIGHT`: the light that reaches P and how much of it a surface facing N takes. */
export const EMISSIVE_LIGHT_GLSL = `vec4 hapticEmissiveLight(vec3 P, vec3 N) {
  // About the camera's own place, which moves smoothly: out before the last cells the window may not have reached yet.
  vec3 left = vec3(${EMISSIVE_REACH.map((reach) => `${reach}.0`).join(", ")}) - abs(P - hapticEmissiveVolume.xyz);
  float fade = clamp(min(left.x, min(left.y, left.z)) / ${EMISSIVE_FADE}.0, 0.0, 1.0) * hapticEmissiveVolume.w;
  if (fade == 0.0) return vec4(0.0);
  vec3 at = (P + hapticEmissivePlace) / ${EMISSIVE_CELL_SIZE}.0;
  vec3 uvw = vec3(at.x / ${GX}.0, at.y / ${GY}.0, (fract(at.z / ${GZ}.0) * ${GZ}.0 + 1.0) / ${EMISSIVE_TEXTURE_DEPTH}.0);
  vec3 light = textureLod(hapticEmissiveSampler, uvw, 0.0).rgb;
  vec3 toward = textureLod(hapticEmissiveSampler, uvw + vec3(0.0, 0.0, 0.5), 0.0).xyz / max(dot(light, vec3(0.2126, 0.7152, 0.0722)), 0.00001);
  // Light from one side falls as its direction does; light from all around, whatever way the surface faces.
  return vec4(light * fade, max(dot(N, toward), 0.0) + 0.25 * max(1.0 - dot(toward, toward), 0.0));
}`;

/** Follows a Scene's glowing meshes and draws their light for it. */
export function createEmissiveLight(host: EmissiveLightHost): EmissiveLight { return new EmissiveLight(host); }

export class EmissiveLight {
  readonly volume: EmissiveLightVolume;
  private readonly host: EmissiveLightHost;
  private readonly scene: Scene;
  private readonly reader: ReturnType<EmissiveLightHost["openReader"]>;
  private readonly touched = new Set<AbstractMesh>();
  /** Each glowing mesh with how many lights it has: one a part that glows. */
  private readonly lit = new Map<AbstractMesh, number>();
  private readonly keys = new WeakMap<AbstractMesh, object[]>();
  private readonly stop: (() => void)[] = [];
  private readonly eye: Point = { x: 0, y: 0, z: 0 };
  private readonly forward: Point = { x: 0, y: 0, z: 0 };
  /** A moved mesh counts while it glows; any other change can be what makes one glow. */
  private readonly note = (node: Node, changes: number): void => {
    if (this.host.isMesh(node) && (changes & ~this.host.kinds.Transform || this.lit.has(node))) this.touched.add(node);
  };

  constructor(host: EmissiveLightHost) {
    this.host = host;
    const scene = this.scene = host.scene, { texture } = host;
    this.volume = new EmissiveLightVolume((x, y, z, w, h, d) => {
      const engine = scene.getEngine() as ThinEngine, gl = engine._gl as WebGL2RenderingContext | undefined, internal = texture.getInternalTexture();
      if (!internal || !gl?.texSubImage3D) return;
      engine._bindTextureDirectly(gl.TEXTURE_3D, internal, true);
      engine._unpackFlipY(false);
      gl.pixelStorei(gl.UNPACK_ROW_LENGTH, GX);
      gl.pixelStorei(gl.UNPACK_IMAGE_HEIGHT, GY);
      gl.texSubImage3D(gl.TEXTURE_3D, 0, x, y, z, w, h, d, gl.RGBA, gl.HALF_FLOAT, this.volume.data, ((z * GY + y) * GX + x) * 4);
      gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
      gl.pixelStorei(gl.UNPACK_IMAGE_HEIGHT, 0);
      engine._bindTextureDirectly(gl.TEXTURE_3D, null);
    });
    this.reader = host.openReader();
    for (const mesh of scene.meshes) this.touched.add(mesh);
    const added = scene.onNewMeshAddedObservable.add((mesh) => { this.touched.add(mesh); });
    const removed = scene.onMeshRemovedObservable.add((mesh) => { this.touched.delete(mesh); this.drop(mesh); });
    const frame = scene.onBeforeRenderObservable.add(() => { if (scene.activeCamera && host.active()) this.update(scene.activeCamera); });
    this.stop.push(() => scene.onNewMeshAddedObservable.remove(added), () => scene.onMeshRemovedObservable.remove(removed), () => scene.onBeforeRenderObservable.remove(frame));
  }

  get revision(): number { return this.volume.revision; }

  /** A Material's light changed: its color, by a parameter. */
  materialChanged(material: Material): void {
    for (const mesh of this.lit.keys()) if (this.materials(mesh).includes(material)) this.touched.add(mesh);
  }

  /** The next frame builds the whole volume at once, for a Scene that loads. */
  restart(): void { this.volume.restart(); }
  settle(): void { this.volume.settle(); }
  /** The graphics context was restored, its texture empty. */
  rebuild(): void { this.volume.rebuild(); }

  update(camera: Camera): void {
    const { touched, volume, eye, forward } = this, before = volume.work;
    if (!this.reader.drain(this.note)) for (const mesh of this.scene.meshes) touched.add(mesh);
    if (touched.size) {
      // Each in its turn: one that moves every frame goes to the end of the list.
      const until = volume.hidden ? Infinity : before + EMISSIVE_FRAME_WORK * READ_SHARE;
      for (const mesh of touched) {
        if (volume.work >= until) break;
        touched.delete(mesh);
        this.read(mesh);
        volume.work += READ;
      }
    }
    const { m } = camera.getWorldMatrix(), { x, y, z } = camera.globalPosition;
    const scale = (this.scene.useRightHandedSystem ? -1 : 1) / (Math.hypot(m[8]!, m[9]!, m[10]!) || 1);
    eye.x = x; eye.y = y; eye.z = z;
    forward.x = m[8]! * scale; forward.y = m[9]! * scale; forward.z = m[10]! * scale;
    volume.update(eye, forward, volume.work - before);
  }

  bind(effect: Effect): void {
    const { volume } = this, offset = this.scene.floatingOriginOffset, size = EMISSIVE_CELL_SIZE;
    effect.setTexture("hapticEmissiveSampler", this.host.texture as BaseTexture);
    effect.setFloat4("hapticEmissiveVolume", volume.centre(0) - offset.x, volume.centre(1) - offset.y, volume.centre(2) - offset.z, volume.strength);
    // Where the drawing eye's origin lies in the repeating texture, small enough for the shader's 32 bits.
    effect.setFloat3("hapticEmissivePlace", wrap(offset.x, GX * size), wrap(offset.y, GY * size), wrap(offset.z, GZ * size));
  }

  stats(): { lights: number; waiting: number; work: number } {
    return { lights: this.volume.lights, waiting: this.volume.waiting + this.touched.size, work: this.volume.work };
  }

  dispose(): void {
    for (const stop of this.stop) stop();
    this.reader.dispose();
  }

  private materials(mesh: AbstractMesh): (Material | null)[] {
    const material = mesh.material as MultiMaterial | null;
    return material?.subMaterials ?? [material];
  }

  private drop(mesh: AbstractMesh): void {
    const count = this.lit.get(mesh);
    if (!count) return;
    for (const key of this.keys.get(mesh)!) this.volume.set(key, null);
    this.lit.delete(mesh);
  }

  private read(mesh: AbstractMesh): void {
    const { host } = this, material = mesh.material as MultiMaterial | null;
    const glows = material && !mesh.isDisposed() && this.materials(mesh).some((own) => own && host.sourceOf(own));
    if (!glows || !host.draws(mesh)) return this.drop(mesh);
    let keys = this.keys.get(mesh);
    if (!keys) this.keys.set(mesh, keys = []);
    const parts = material.subMaterials ? mesh.subMeshes : [null];
    for (let index = 0; index < Math.max(parts.length, keys.length); index++) {
      const part = parts[index], own = part === undefined ? null : part ? part.getMaterial() : material, source = own && host.sourceOf(own);
      this.volume.set(keys[index] ??= {}, source ? { box: boxOf(mesh, (part ?? mesh).getBoundingInfo().boundingBox), ...lightOf(source) } : null);
    }
    this.lit.set(mesh, keys.length);
  }
}

/** A local box as the mesh places it: the middle, three unit axes and the half sizes along them. */
function boxOf(mesh: AbstractMesh, { center, extendSize }: { center: { x: number; y: number; z: number }; extendSize: { x: number; y: number; z: number } }): number[] {
  const { m } = mesh.getWorldMatrix(), half = [extendSize.x, extendSize.y, extendSize.z], axes: number[] = [], sizes: number[] = [];
  for (let axis = 0; axis < 3; axis++) {
    const x = m[axis * 4]!, y = m[axis * 4 + 1]!, z = m[axis * 4 + 2]!, length = Math.hypot(x, y, z) || 1;
    axes.push(x / length, y / length, z / length);
    sizes.push(half[axis]! * length);
  }
  const middle = [0, 1, 2].map((axis) => center.x * m[axis]! + center.y * m[4 + axis]! + center.z * m[8 + axis]! + m[12 + axis]!);
  return [...middle, ...axes, ...sizes];
}

/** What a Material gives off now. An Emissive that only the GPU works out gives no light: the Inspector asks for a Custom color. */
function lightOf({ plan, read }: NonNullable<ReturnType<EmissiveLightHost["sourceOf"]>>): Pick<EmissiveSource, "color" | "range"> {
  const { source, color, intensity, range } = plan.emitLight!;
  const custom = source === "custom" ? emittedLightColor({ shadingModel: "pbr", operations: [], outputs: { emissive: { kind: "constant", type: "vec3", value: color } } }) : null;
  const from = custom ?? emittedLightColor(plan, read) ?? [0, 0, 0];
  return { color: from.map((value) => value * intensity) as [number, number, number], range };
}
