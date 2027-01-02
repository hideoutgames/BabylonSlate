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
 * What a frame may spend on following the camera and on lights that moved or changed: one unit is a cell written. A cell
 * one light reaches counts `WORKED_OUT` more where its falloff is worked out there, and `KEPT` where it is still held from
 * the last time. Work, not time: WebKit's clock has steps of a millisecond. A full share took about 0.3 ms in a
 * browser on a fast desktop, its upload with it; a tablet is some times slower.
 */
export const EMISSIVE_FRAME_WORK = 15_000;
const WORKED_OUT = 1, KEPT = 0.3;
/** What finding one light's cells in one row counts. */
const SPANNED = 1;
/** How many frames' shares one pass over the cells of several changed lights may take, before a further light waits for the next pass. */
const PASS_SHARES = 8;
/** The most numbers of falloffs (`Falloff`) that are kept, 4 bytes each: 12 MB, about 70 lights of a range of 10 m. Past it the one no pass used for the longest goes, and is worked out again when it is needed. */
const KEPT_NUMBERS = 3_000_000;
/** What reading one object that moved or changed counts, what finding out its Material's light again, and the share of a frame's work that goes to both. */
const READ = 70, GIVEN = 150, READ_SHARE = 0.5;
/** What looking at one light counts, to pick the nearest or to see whether it reaches a layer. */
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
/**
 * How much of a light reaches each cell of the box `low` to `high`, and from where: four numbers a cell, filled row by row
 * as they are needed. Kept for a light that stands still while it, or one beside it, changes its color.
 */
type Falloff = { numbers: Float32Array; rows: Uint8Array };
type Held = EmissiveSource & {
  radius: number; luminance: number; low: readonly number[]; high: readonly number[];
  /** The radius of a ball around the box and its range. */
  reach: number;
  /** In how many passes it took part where it stands. */
  passes: number;
  /** The pass that is about it now (`Job.changed`), and whether it is only what the light was before. */
  pass: Held[] | null;
  /** The last pass that added it up. */
  used: Held[] | null;
  gone: boolean;
  falloff: Falloff | null;
};
type Emitter = { now: Held | null; next: Held | null; waited: number };
type Box = { at: [number, number, number]; size: [number, number, number] };
/** `changed`: what the lights of this pass were and are, whose cells alone are worked out; null for every cell of the box. */
type Job = Box & { done: number; whole: boolean; changed: Held[] | null };
type Point = { x: number; y: number; z: number };

/** `Float16Array`, which TypeScript's library for this target does not know. */
const HalfFloats = (globalThis as { Float16Array?: new (buffer: ArrayBufferLike) => { [index: number]: number } }).Float16Array;
/** The most a half float holds. */
const MOST = 65_504;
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
  return { ...source, low, high, radius: Math.sqrt((hx * hy + hy * hz + hx * hz) * 2 / Math.PI), luminance: r * 0.2126 + g * 0.7152 + b * 0.0722,
    reach: range + Math.hypot(hx, hy, hz), passes: 0, pass: null, used: null, gone: false, falloff: null };
}

function differs(a: Held | null, b: Held | null): boolean {
  if (!a || !b) return a !== b;
  if (Math.abs(a.range - b.range) > MOVED || a.box.some((value, index) => Math.abs(value - b.box[index]!) > (index >= 3 && index < 12 ? CHANGED : MOVED))) return true;
  const most = Math.max(...a.color, ...b.color);
  return a.color.some((value, index) => Math.abs(value - b.color[index]!) > most * CHANGED);
}

/** About how many cells a light reaches. */
const cellsOf = ({ reach }: Held): number => 4.2 * (reach / EMISSIVE_CELL_SIZE) ** 3;
/** Whether the cells of two lights may overlap. */
const touches = (a: Held, b: Held): boolean =>
  (a.box[0]! - b.box[0]!) ** 2 + (a.box[1]! - b.box[1]!) ** 2 + (a.box[2]! - b.box[2]!) ** 2 < (a.reach + b.reach) ** 2;
/** Whether both stand in the same place with the same range, so that one's falloff is the other's. */
function sameFalloff(a: Held, b: Held): boolean {
  if (a.range !== b.range) return false;
  for (let index = 0; index < 15; index++) if (a.box[index] !== b.box[index]) return false;
  return true;
}

/**
 * The summed light in cells fixed to the world, of which a window follows the camera: a step fills only the slab of
 * cells that came in, and a light that moved only the cells it reached and reaches. `upload` is told each box of texels
 * that changed in `data`.
 */
export class EmissiveLightVolume {
  /** The texels, in half floats. */
  readonly data = new Uint16Array(GX * GY * EMISSIVE_TEXTURE_DEPTH * 4);
  /** The same texels as numbers, where the engine makes half floats itself, which is several times faster (every current browser; Node from 24 on). */
  private readonly halves = HalfFloats ? new HalfFloats(this.data.buffer) : null;
  /** One row of cells, as it is summed up, and the same in 32 bits. */
  private readonly sums = new Float64Array(GX * SUMS);
  private readonly rounded = new Float32Array(GX * SUMS);
  /** The same numbers by their bits, as a half float is made from them. */
  private readonly bits = new Int32Array(this.rounded.buffer);
  /** One light's falloff along a row, where it is not kept. */
  private readonly row = new Float32Array(GX * 4);
  private kept = 0;
  /** The lights with a kept falloff, the one a pass used last at the end. */
  private readonly keepers = new Set<Held>();
  /** The lights of the layer being worked out: what those of a pass were, then every light there is. */
  private readonly near: Held[] = [];
  /** For each of them the first cell of the row it reaches, and the one after the last (`span`). */
  private spans = new Int32Array(64);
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
  /** What a frame may spend. */
  share = EMISSIVE_FRAME_WORK;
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
  /** Bytes of the falloffs it keeps. */
  get keptBytes(): number { return this.kept * 4; }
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
      if (emitter.now) this.release(emitter.now, null);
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
    const start = this.work - used, share = this.covered ? Infinity : this.share;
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
      this.leave();
      return;
    }
    let moved = false;
    while (this.work < until) {
      let axis = 0;
      for (let other = 1; other < 3; other++) if (Math.abs(this.behind(other)) > Math.abs(this.behind(axis))) axis = other;
      const behind = this.behind(axis);
      if (behind === 0) break;
      moved = true;
      origin[axis]! += behind > 0 ? 1 : -1;
      const at: Box["at"] = [...origin], size: Box["size"] = [...GRID];
      if (behind > 0) at[axis] = origin[axis]! + GRID[axis]! - 1;
      size[axis] = 1;
      this.fill({ at, size, changed: null }, 0, size[2]);
      this.send({ at, size });
    }
    if (moved) this.leave();
    // The light that shows ends inside the window, also while the window is still on its way.
    for (let axis = 0; axis < 3; axis++) seen[axis]! -= this.behind(axis);
  }

  private startWhole(): void {
    for (const emitter of this.pending) this.take(emitter);
    this.pending.clear();
    this.job = { at: [...this.origin], size: [...GRID], done: 0, whole: true, changed: null };
  }

  private take(emitter: Emitter): void {
    if (emitter.now && emitter.now !== emitter.next) this.release(emitter.now, emitter.next);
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
      do this.fill(job, job.done, ++job.done);
      while (job.done < job.size[2] && this.work - from < budget);
      budget -= this.work - from;
      if (job.done < job.size[2]) return;
      this.send(job);
      this.job = null;
    }
  }

  /** Hands what is kept for `held` to `next` where that stands in the same place, and lets go of it otherwise. */
  private release(held: Held, next: Held | null): void {
    const { falloff } = held;
    if (falloff) { this.keepers.delete(held); held.falloff = null; }
    if (next && sameFalloff(held, next)) {
      next.passes = held.passes;
      next.falloff = falloff;
      if (falloff) this.keepers.add(next);
    } else if (falloff) this.kept -= falloff.numbers.length;
  }

  /**
   * One pass for the changed light that is nearest, the longer it waited the sooner, and for those waiting whose cells
   * touch its own or one another's: lights that overlap are worked out together, once for all of them.
   */
  private nextJob(eye: Point | undefined): Job | null {
    const { pending, origin } = this;
    let first: Emitter | null = null, rank = Infinity;
    for (const emitter of pending) {
      const { box } = (emitter.next ?? emitter.now)!;
      // The window may have left it behind since it changed.
      if (!this.reaches(emitter.now) && !this.reaches(emitter.next)) { pending.delete(emitter); this.take(emitter); continue; }
      const away = eye ? (box[0]! - eye.x) ** 2 + (box[1]! - eye.y) ** 2 + (box[2]! - eye.z) ** 2 : 0;
      const own = away / (1 + emitter.waited) ** 2;
      if (own < rank) { rank = own; first = emitter; }
    }
    if (!first) return null;
    const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity], changed: Held[] = [];
    let cost = 0;
    const join = (emitter: Emitter): void => {
      pending.delete(emitter);
      for (const held of [emitter.now, emitter.next]) {
        if (!held || (held === emitter.now && emitter.next && sameFalloff(held, emitter.next))) continue;
        changed.push(held);
        held.pass = changed;
        held.gone = held !== emitter.next;
        cost += cellsOf(held) * (1 + ((held.falloff ?? emitter.now?.falloff) ? KEPT : WORKED_OUT));
        for (let axis = 0; axis < 3; axis++) { low[axis] = Math.min(low[axis]!, held.low[axis]!); high[axis] = Math.max(high[axis]!, held.high[axis]!); }
      }
      this.take(emitter);
    };
    join(first);
    // Whatever touches a light of the pass joins it, until none does or the pass is long enough.
    for (let index = 0; index < changed.length && pending.size && cost < PASS_SHARES * this.share; index++) {
      const other = changed[index]!;
      this.work += pending.size * LOOKED;
      for (const emitter of pending) {
        if (cost >= PASS_SHARES * this.share) break;
        if (touches((emitter.next ?? emitter.now)!, other)) join(emitter);
      }
    }
    const at = low.map((value, axis) => Math.max(value, origin[axis]!)) as Box["at"];
    const size = high.map((value, axis) => Math.min(value, origin[axis]! + GRID[axis]!) - at[axis]!) as Box["size"];
    return { at, size, done: 0, whole: false, changed };
  }

  /** Works out the layers `from` to `to` of a pass from every light, as far as the window still holds them. */
  private fill({ at, size, changed }: Pick<Job, "at" | "size" | "changed">, from: number, to: number): void {
    const { origin, near, sums, rounded } = this;
    const x0 = Math.max(at[0], origin[0]), x1 = Math.min(at[0] + size[0], origin[0] + GX), y0 = Math.max(at[1], origin[1]), y1 = Math.min(at[1] + size[1], origin[1] + GY);
    this.work++;
    if (x0 >= x1 || y0 >= y1) return;
    if (changed && from === 0) this.work += this.emitters.size * LOOKED;
    if (changed && from === 0) for (const { now } of this.emitters.values()) if (now && changed.some((other) => touches(now, other))) this.keep(now, changed);
    const meets = (held: Held, z: number) => held.low[2]! <= z && held.high[2]! > z && held.low[0]! < x1 && held.high[0]! > x0 && held.low[1]! < y1 && held.high[1]! > y0;
    for (let z = Math.max(at[2] + from, origin[2]); z < Math.min(at[2] + to, origin[2] + GZ); z++) {
      near.length = 0;
      this.work += this.emitters.size * LOOKED;
      // What a light was decides which cells are worked out, and adds nothing to them. The others always in one order, so that
      // the same lights give the same bits.
      if (changed) for (const held of changed) if (held.gone && meets(held, z)) near.push(held);
      for (const { now } of this.emitters.values()) if (now && meets(now, z)) near.push(now);
      if (this.spans.length < near.length * 2) this.spans = new Int32Array(near.length * 4);
      const { spans } = this, count = near.length;
      for (let y = y0; y < y1; y++) {
        let first = changed ? x1 : x0, last = changed ? x0 : x1;
        for (let index = 0; index < count; index++) {
          this.span(near[index]!, y, z, index * 2);
          // From the first to the last cell of the row that a changed light reached or reaches.
          if (changed && near[index]!.pass === changed && spans[index * 2]! < spans[index * 2 + 1]!) { if (spans[index * 2]! < first) first = spans[index * 2]!; if (spans[index * 2 + 1]! > last) last = spans[index * 2 + 1]!; }
        }
        this.work += count * SPANNED;
        if (first < x0) first = x0;
        if (last > x1) last = x1;
        if (first >= last) continue;
        const cells = last - first;
        sums.fill(0, 0, cells * SUMS);
        for (let index = 0; index < count; index++) {
          const a = spans[index * 2]!, b = spans[index * 2 + 1]!, held = near[index]!;
          if (!held.gone) this.add(held, y, z, a > first ? a : first, b < last ? b : last, first, a, b);
        }
        if (!this.halves) for (let index = 0; index < cells * SUMS; index++) rounded[index] = sums[index]!;
        this.write(first, y, z, cells);
        this.work += cells;
      }
    }
  }

  /** Lets go of what is kept for lights the window has left. */
  private leave(): void {
    for (const held of this.keepers) if (!this.reaches(held)) this.release(held, null);
  }

  /** Keeps the falloff of a light that a second pass finds where it was, in place of those not used for the longest where room is short; never of one that `pass` uses too. */
  private keep(held: Held, pass: Held[]): void {
    held.passes++;
    held.used = pass;
    if (held.falloff) { this.keepers.delete(held); this.keepers.add(held); return; }
    if (held.passes < 2) return;
    const [w, h, d] = [0, 1, 2].map((axis) => held.high[axis]! - held.low[axis]!) as [number, number, number], count = w * h * d * 4;
    if (count > KEPT_NUMBERS) return;
    for (const oldest of this.keepers) {
      if (this.kept + count <= KEPT_NUMBERS) break;
      if (oldest.used === pass) return;
      this.release(oldest, null);
    }
    if (this.kept + count > KEPT_NUMBERS) return;
    this.kept += count;
    this.keepers.add(held);
    held.falloff = { numbers: new Float32Array(count), rows: new Uint8Array(h * d) };
  }

  /** Finds the cells of a row within the ball around a light and its range, into `spans` at `slot`; none where the first is not below the last. */
  private span({ box, reach, low, high }: Held, y: number, z: number, slot: number): void {
    const { spans } = this, dy = (y + 0.5) * EMISSIVE_CELL_SIZE - box[1]!, dz = (z + 0.5) * EMISSIVE_CELL_SIZE - box[2]!, left = reach * reach - dy * dy - dz * dz;
    spans[slot] = spans[slot + 1] = 0;
    if (left <= 0 || y < low[1]! || y >= high[1]!) return;
    const half = Math.sqrt(left) / EMISSIVE_CELL_SIZE, middle = box[0]! / EMISSIVE_CELL_SIZE - 0.5;
    spans[slot] = Math.max(low[0]!, Math.ceil(middle - half));
    spans[slot + 1] = Math.min(high[0]!, Math.floor(middle + half) + 1);
  }

  /** Adds a light to the cells `x0` to `x1` of a row whose sums begin at cell `first`; it reaches the cells `a` to `b` of the row. */
  private add(held: Held, y: number, z: number, x0: number, x1: number, first: number, a: number, b: number): void {
    if (x0 >= x1) return;
    const { sums } = this, { falloff, low, high, luminance } = held, red = held.color[0], green = held.color[1], blue = held.color[2];
    let numbers: Float32Array = this.row, at = 0;
    if (falloff) {
      const w = high[0]! - low[0]!, line = (z - low[2]!) * (high[1]! - low[1]!) + y - low[1]!, start = line * w * 4;
      numbers = falloff.numbers;
      // The whole row at once: another pass may ask for other cells of it.
      if (falloff.rows[line]) this.work += (x1 - x0) * KEPT;
      else { this.workOut(held, y, z, a, b, numbers, start + (a - low[0]!) * 4); falloff.rows[line] = 1; }
      at = start + (x0 - low[0]!) * 4;
    } else this.workOut(held, y, z, x0, x1, numbers, 0);
    for (let index = (x0 - first) * SUMS, end = (x1 - first) * SUMS; index < end; index += SUMS, at += 4) {
      const strength = numbers[at]!;
      if (strength === 0) continue;
      sums[index] = sums[index]! + red * strength; sums[index + 1] = sums[index + 1]! + green * strength; sums[index + 2] = sums[index + 2]! + blue * strength;
      sums[index + 3] = sums[index + 3]! + numbers[at + 1]! * luminance; sums[index + 4] = sums[index + 4]! + numbers[at + 2]! * luminance; sums[index + 5] = sums[index + 5]! + numbers[at + 3]! * luminance;
    }
  }

  /** How much of a light reaches the cells `x0` to `x1` of a row, and from where, into `numbers` from `at` on. */
  private workOut({ box, range, radius }: Held, y: number, z: number, x0: number, x1: number, numbers: Float32Array, at: number): void {
    this.work += (x1 - x0) * WORKED_OUT;
    const own = radius * radius, px = box[0]!, ux = box[3]!, uy = box[4]!, uz = box[5]!, vx = box[6]!, vy = box[7]!, vz = box[8]!, wx = box[9]!, wy = box[10]!, wz = box[11]!;
    const hu = box[12]!, hv = box[13]!, hw = box[14]!, least = Math.min(hu, hv, hw), iu = hu - least, iv = hv - least, iw = hw - least, reach = range * range, step = EMISSIVE_CELL_SIZE;
    const dy = (y + 0.5) * step - box[1]!, dz = (z + 0.5) * step - box[2]!;
    for (let x = x0; x < x1; x++, at += 4) {
      // How far the box is, and where its light comes from: the nearest point of its core, which is the middle of a cube
      // and the line through a tube. So the floor a lamp stands on is lit from above, and beside a tube all along it.
      const dx = (x + 0.5) * step - px, u = dx * ux + dy * uy + dz * uz, v = dx * vx + dy * vy + dz * vz, t = dx * wx + dy * wy + dz * wz;
      const pu = u > hu ? u - hu : u < -hu ? u + hu : 0, pv = v > hv ? v - hv : v < -hv ? v + hv : 0, pw = t > hw ? t - hw : t < -hw ? t + hw : 0;
      const squared = pu * pu + pv * pv + pw * pw;
      if (squared >= reach) { numbers[at] = 0; continue; }
      const cu = u > iu ? u - iu : u < -iu ? u + iu : 0, cv = v > iv ? v - iv : v < -iv ? v + iv : 0, cw = t > iw ? t - iw : t < -iw ? t + iw : 0;
      const share = squared / reach, window = 1 - share * share, from = radius + Math.sqrt(squared);
      const strength = window * window * own / (from * from + SOFTNESS), toward = -strength / (Math.sqrt(cu * cu + cv * cv + cw * cw) + 1);
      numbers[at] = strength;
      numbers[at + 1] = (cu * ux + cv * vx + cw * wx) * toward;
      numbers[at + 2] = (cu * uy + cv * vy + cw * wy) * toward;
      numbers[at + 3] = (cu * uz + cv * vz + cw * wz) * toward;
    }
  }

  /** The row's sums as texels, with its copy beyond an end of the texture. */
  private write(x0: number, y: number, z: number, w: number): void {
    const { bits, data, halves, sums } = this, directions = LAYERS * GY * GX * 4;
    const layer = wrap(z, GZ), copy = layer === 0 ? LAYERS - 1 : layer === GZ - 1 ? 0 : -1, line = wrap(y, GY);
    const row = ((layer + 1) * GY + line) * GX, copied = copy < 0 ? -1 : (copy * GY + line) * GX;
    for (let x = 0, index = 0, column = wrap(x0, GX); x < w; x++, index += SUMS, column = column + 1 === GX ? 0 : column + 1) {
      const texel = (row + column) * 4, toward = texel + directions;
      if (halves) {
        const red = sums[index]!, green = sums[index + 1]!, blue = sums[index + 2]!;
        halves[texel] = red < MOST ? red : MOST; halves[texel + 1] = green < MOST ? green : MOST; halves[texel + 2] = blue < MOST ? blue : MOST;
        halves[toward] = sums[index + 3]!; halves[toward + 1] = sums[index + 4]!; halves[toward + 2] = sums[index + 5]!;
      } else {
        data[texel] = half(bits[index]!); data[texel + 1] = half(bits[index + 1]!); data[texel + 2] = half(bits[index + 2]!);
        data[toward] = half(bits[index + 3]!); data[toward + 1] = half(bits[index + 4]!); data[toward + 2] = half(bits[index + 5]!);
      }
      if (copied < 0) continue;
      const other = (copied + column) * 4;
      for (let part = 0; part < 3; part++) { data[other + part] = data[texel + part]!; data[other + directions + part] = data[toward + part]!; }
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
  /** Materials with a parameter written since the last frame, however often. */
  private readonly changed = new Set<Material>();
  /** What each Material gives off, until one of its parameters is written. */
  private readonly given = new WeakMap<Material, Pick<EmissiveSource, "color" | "range">>();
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
    this.changed.add(material);
    this.given.delete(material);
  }

  /** The next frame builds the whole volume at once, for a Scene that loads. */
  restart(): void { this.volume.restart(); }
  settle(): void { this.volume.settle(); }
  /** The graphics context was restored, its texture empty. */
  rebuild(): void { this.volume.rebuild(); }

  update(camera: Camera): void {
    const { touched, volume, eye, forward } = this, before = volume.work;
    if (!this.reader.drain(this.note)) for (const mesh of this.scene.meshes) touched.add(mesh);
    if (this.changed.size) {
      for (const mesh of this.lit.keys()) if (this.wears(mesh.material)) touched.add(mesh);
      volume.work += this.lit.size * LOOKED;
      this.changed.clear();
    }
    if (touched.size) {
      // Each in its turn: one that moves every frame goes to the end of the list.
      const until = volume.hidden ? Infinity : before + volume.share * READ_SHARE;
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

  private lightOf(material: Material, source: NonNullable<ReturnType<EmissiveLightHost["sourceOf"]>>): Pick<EmissiveSource, "color" | "range"> {
    let light = this.given.get(material);
    if (!light) {
      this.given.set(material, light = lightOf(source));
      this.volume.work += GIVEN;
    }
    return light;
  }

  /** Whether `material`, or a part of it, was written to. */
  private wears(material: Material | null): boolean {
    if (!material) return false;
    if (this.changed.has(material)) return true;
    const parts = (material as MultiMaterial).subMaterials;
    if (parts) for (const part of parts) if (part && this.changed.has(part)) return true;
    return false;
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
      this.volume.set(keys[index] ??= {}, source ? { box: boxOf(mesh, (part ?? mesh).getBoundingInfo().boundingBox), ...this.lightOf(own!, source) } : null);
    }
    this.lit.set(mesh, keys.length);
  }
}

/** A local box as the mesh places it: the middle, three unit axes and the half sizes along them. */
function boxOf(mesh: AbstractMesh, { center: { x, y, z }, extendSize }: { center: { x: number; y: number; z: number }; extendSize: { x: number; y: number; z: number } }): number[] {
  const { m } = mesh.getWorldMatrix(), box = new Array<number>(15);
  for (let axis = 0; axis < 3; axis++) {
    const at = axis * 4, along = axis * 3 + 3, length = Math.hypot(m[at]!, m[at + 1]!, m[at + 2]!) || 1;
    box[axis] = x * m[axis]! + y * m[4 + axis]! + z * m[8 + axis]! + m[12 + axis]!;
    box[along] = m[at]! / length; box[along + 1] = m[at + 1]! / length; box[along + 2] = m[at + 2]! / length;
    box[12 + axis] = (axis === 0 ? extendSize.x : axis === 1 ? extendSize.y : extendSize.z) * length;
  }
  return box;
}

/** What a Material gives off now. An Emissive that only the GPU works out gives no light: the Inspector asks for a Custom color. */
function lightOf({ plan, read }: NonNullable<ReturnType<EmissiveLightHost["sourceOf"]>>): Pick<EmissiveSource, "color" | "range"> {
  const { source, color, intensity, range } = plan.emitLight!;
  const custom = source === "custom" ? emittedLightColor({ shadingModel: "pbr", operations: [], outputs: { emissive: { kind: "constant", type: "vec3", value: color } } }) : null;
  const from = custom ?? emittedLightColor(plan, read) ?? [0, 0, 0];
  return { color: from.map((value) => value * intensity) as [number, number, number], range };
}
