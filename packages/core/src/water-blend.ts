import { UNITS_PER_METRE } from "./world-units";
import type { Transform, Vec3 } from "./math-rng";
import { inverseQuat, quatRotateVector, quatRotateVectorInto, type QuatObject } from "./euler";
import {
  clearWaterSample, createWaterRestBase, createWaterWaveOutput, emptyWaterSample, invertWaterWaves, sampleWaterSurface, waterBankDistance, waterBankFadeLength, waterBankGain,
  waterEulerianGradient, waterMovesSideways, waterRestBase, waterRiverCentreline,
  type WaterBodyProperties, type WaterDefinition, type WaterKind, type WaterSample, type WaterWaveGain,
} from "./water";
import { waterHorizontalEnvelopeOf } from "./water-envelope";
import { waterSpectrum } from "./water-spectrum";

/**
 * Rest-height difference (world units) up to which neighbours blend fully, at least 25 cm; they stop blending at twice
 * it, so a river above a waterfall never pulls toward the lake below.
 */
export const waterBlendVerticalTolerance = (distance: number) => Math.max(0.25 * UNITS_PER_METRE, distance / 4);

/**
 * Bodies lie over the classes below them: Global Water Volume 0, Ocean 1, Lake 2, River 3, Puddle 4. Inside a higher
 * body the lower one gives way, so a river keeps its current into a lake and a lake keeps its colour inside an ocean.
 */
function waterBlendClass(kind: WaterKind): number {
  switch (kind) {
    case "global": return 0;
    case "ocean": return 1;
    case "lake": return 2;
    case "river": return 3;
    default: return 4;
  }
}

/** Whether two definitions make the same waves (physics and the vertex waves): every field of their spectrum matches. */
function sameWaterWaves(a: WaterDefinition, b: WaterDefinition): boolean {
  return a === b || (a.waveHeight === b.waveHeight && a.waveLength === b.waveLength && a.waveSpeed === b.waveSpeed
    && a.waveDirection === b.waveDirection && a.waveSpread === b.waveSpread && a.swellHeight === b.swellHeight
    && a.swellLength === b.swellLength && a.swellDirection === b.swellDirection && a.steepness === b.steepness
    && a.peakSharpness === b.peakSharpness && a.waveSeed === b.waveSeed && a.detailWaves === b.detailWaves);
}

/** Whether two definitions colour water alike (Shallow, Deep and Foam Color and Opacity). */
export function sameWaterColors(a: WaterDefinition, b: WaterDefinition): boolean {
  const same = (x: readonly number[], y: readonly number[]) => x[0] === y[0] && x[1] === y[1] && x[2] === y[2];
  return a === b || (same(a.shallowColor, b.shallowColor) && same(a.deepColor, b.deepColor) && same(a.foamColor, b.foamColor) && a.opacity === b.opacity);
}

/** One enabled water body as blending sees it. `revision` changes whenever the caller edits `body` or `definition` in place. */
export interface WaterBlendBody {
  definition: WaterDefinition;
  body: WaterBodyProperties;
  transform: Transform;
  revision?: number;
}

/** A body's blending inputs, derived once per `WaterBlendIndex.update` that changes anything. */
export interface PreparedWaterBlendBody {
  readonly definition: WaterDefinition;
  readonly body: WaterBodyProperties;
  readonly transform: Transform;
  readonly inverse: QuatObject;
  /** World up in scaled local coordinates; null for a degenerate or edge-on volume (it never blends). */
  readonly ray: Vec3 | null;
  readonly blendClass: number;
  /** World bounds of the rest surface: min X, max X, min Y, max Y, min Z, max Z (infinite for open water). */
  readonly bounds: Float64Array;
  /**
   * Wave Scale the body's own waves are evaluated at when blending: its Wave Scale, or 1 when that is 0, so a calm
   * body can still take a neighbour's waves (`heightScale` and `offsetScale` are relative to it).
   */
  readonly referenceScale: number;
  /** Wave Scale and the Gerstner factor times it, q(s)·s: what blending averages across bodies with the same swell. */
  readonly scale: number;
  readonly offsetAmount: number;
  /** q·s at `referenceScale`; 0 without Gerstner. */
  readonly referenceOffset: number;
  /** Bank fade length at `referenceScale` (0 for Global Water Volume, which has no banks). */
  readonly fadeLength: number;
  /** World Depth (Depth × |scale.y|). */
  readonly depth: number;
}

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * World units beyond its own footprint a body takes part in the blend at Blend Distance `distance`: its share ends at
 * half the distance, and over the outer half it fades out of the union shoreline, where its pull on the shoreline is
 * already small, so the shoreline bends smoothly instead of stepping where it stops.
 */
export const waterBlendReach = (distance: number) => distance;

/**
 * Colour partners a rendered blending surface mixes toward: its neighbours coloured unlike it (alike-coloured ones
 * sharing one), each by its per-vertex colour share (`WaterBlendSample.participants`). Past these, further colours keep
 * the surface's own.
 */
export const WATER_BLEND_COLOR_PARTNERS = 3;

/** Smooth maximum with blend radius `k`: max(a, b) plus up to k/4 where a and b are within k of each other. */
function waterSmoothMax(a: number, b: number, k: number): number {
  if (a === Infinity || b === Infinity) return Infinity;
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.max(a, b) + h * h * k / 4;
}

function prepare(source: WaterBlendBody): PreparedWaterBlendBody {
  const { definition, body, transform } = source;
  const { x: sx, y: sy, z: sz } = transform.scale;
  const inverse = inverseQuat(transform.rotation);
  let ray: Vec3 | null = null;
  if (Math.min(Math.abs(sx), Math.abs(sy), Math.abs(sz)) >= 1e-6) {
    const up = quatRotateVector(inverse, { x: 0, y: 1, z: 0 });
    if (Math.abs(up.y / sy) >= 1e-6) ray = { x: up.x / sx, y: up.y / sy, z: up.z / sz };
  }
  const choppiness = waterSpectrum(definition).choppiness, scale = body.waveScale, referenceScale = Math.abs(scale) > 1e-6 ? scale : 1;
  return {
    definition, body, transform, inverse, ray, blendClass: waterBlendClass(body.kind), bounds: blendBounds(body, transform),
    referenceScale, scale, offsetAmount: choppiness * scale, referenceOffset: choppiness * referenceScale,
    fadeLength: body.kind === "global" ? 0 : waterBankFadeLength(definition, referenceScale),
    depth: body.depth * Math.abs(sy),
  };
}

/** World bounds of a body's rest surface (`PreparedWaterBlendBody.bounds`). */
function blendBounds(body: WaterBodyProperties, transform: Transform): Float64Array {
  const out = new Float64Array([Infinity, -Infinity, Infinity, -Infinity, Infinity, -Infinity]);
  const { position, rotation, scale } = transform;
  const corner = (x: number, y: number, z: number) => {
    const p = quatRotateVector(rotation, { x: x * scale.x, y: y * scale.y, z: z * scale.z });
    out[0] = Math.min(out[0]!, position.x + p.x); out[1] = Math.max(out[1]!, position.x + p.x);
    out[2] = Math.min(out[2]!, position.y + p.y); out[3] = Math.max(out[3]!, position.y + p.y);
    out[4] = Math.min(out[4]!, position.z + p.z); out[5] = Math.max(out[5]!, position.z + p.z);
  };
  if (body.kind === "global") {
    // The plane is level only while the volume is: then it has one height, otherwise any.
    const up = quatRotateVector(rotation, { x: 0, y: 1, z: 0 }), level = Math.abs(up.x) < 1e-9 && Math.abs(up.z) < 1e-9;
    out.set([-Infinity, Infinity, level ? position.y : -Infinity, level ? position.y : Infinity, -Infinity, Infinity]);
    return out;
  }
  let minX = -body.width / 2, maxX = body.width / 2, minZ = -body.length / 2, maxZ = body.length / 2, minY = 0, maxY = 0;
  if (body.kind === "river") {
    minX = minZ = minY = Infinity; maxX = maxZ = maxY = -Infinity;
    for (const p of waterRiverCentreline(body)) {
      minX = Math.min(minX, p.x - p.halfWidth); maxX = Math.max(maxX, p.x + p.halfWidth);
      minZ = Math.min(minZ, p.z - p.halfWidth); maxZ = Math.max(maxZ, p.z + p.halfWidth);
      minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
    }
  }
  for (const x of [minX, maxX]) for (const y of [minY, maxY]) for (const z of [minZ, maxZ]) corner(x, y, z);
  return out;
}

/** Horizontal gap between two bounds (0 when they overlap in X/Z). */
function boundsGap(a: Float64Array, b: Float64Array): number {
  const gx = Math.max(0, a[0]! - b[1]!, b[0]! - a[1]!), gz = Math.max(0, a[4]! - b[5]!, b[4]! - a[5]!);
  return Math.hypot(gx, gz);
}

/**
 * The bodies of one world and, per body, the others it blends with: those whose rest surfaces come within the Water
 * Blend Distance horizontally and within twice the vertical tolerance in height. `update` compares its inputs (body and
 * definition identity, each caller revision and transform value, the distance) and rebuilds only when one changed, so
 * per-tick callers pay a comparison, never discovery. Discovery sweeps the bounds sorted along X: open water (infinite
 * bounds) pairs with every vertically compatible body.
 */
export class WaterBlendIndex {
  distance = 0;
  /** Increments with every rebuild. */
  revision = 0;
  bodies: PreparedWaterBlendBody[] = [];
  private lists: number[][] = [];
  /** The previous rebuild's lists (reused as scratch), so a rebuild can tell whether any neighbourhood changed. */
  private spareLists: number[][] = [];
  private keys: unknown[] = [];
  private scratchKeys: unknown[] = [];
  /** Per body: same swell and same colours as each of its neighbours, aligned with `neighbours`. */
  private sameWaves: boolean[][] = [];
  private sameColors: boolean[][] = [];
  /** Per body: the neighbour whose waves run on into it (`host`), or -1. */
  private hosts = new Int32Array(0);
  /** Per body, aligned with `neighbours`: `WAVES_OWN`, `WAVES_HOST` and `WAVES_HOSTED` bits. */
  private waveLinks: number[][] = [];
  /** Per-participant scratch for `evaluateWaterBlend`, sized to the largest neighbour list plus one. */
  scratch = createParticipants(1);

  /**
   * Rebuilds when anything changed; returns whether it did. When only poses changed (the same bodies, definitions,
   * revisions and distance: a body moving every tick), only the moved bodies are prepared again, the neighbour lists
   * are rediscovered in place and the per-neighbour swell and colour matches are recomputed only where a list changed,
   * so a moving body allocates nothing beyond its own prepared inputs.
   */
  update(sources: readonly WaterBlendBody[], distance: number): boolean {
    const keys = this.scratchKeys, previous = this.keys;
    keys.length = 0;
    keys.push(distance, sources.length);
    for (const s of sources) {
      const t = s.transform;
      keys.push(s.body, s.definition, s.revision ?? 0, t.position.x, t.position.y, t.position.z, t.rotation.x, t.rotation.y, t.rotation.z, t.rotation.w, t.scale.x, t.scale.y, t.scale.z);
    }
    if (keys.length === previous.length && keys.every((key, i) => Object.is(key, previous[i]))) return false;
    // Only poses moved: every per-body identity (body, definition, revision; slots 0-2 of each 13) matches.
    let posesOnly = keys.length === previous.length && Object.is(keys[0], previous[0]);
    for (let i = 0; posesOnly && i < sources.length; i++) {
      const o = 2 + i * 13;
      posesOnly = keys[o] === previous[o] && keys[o + 1] === previous[o + 1] && keys[o + 2] === previous[o + 2];
    }
    this.keys = keys; this.scratchKeys = previous;
    this.distance = distance;
    this.revision++;
    if (posesOnly) {
      for (let i = 0; i < sources.length; i++) {
        const o = 2 + i * 13;
        for (let k = 3; k < 13; k++) if (!Object.is(keys[o + k], previous[o + k])) { this.bodies[i] = prepare(sources[i]!); break; }
      }
    } else {
      this.bodies = sources.map(prepare);
    }
    // Rediscover into the spare lists, then keep the old matches wherever a neighbourhood stayed the same.
    const old = this.lists, lists = this.spareLists;
    lists.length = this.bodies.length;
    for (let i = 0; i < lists.length; i++) { const list = lists[i]; if (list) list.length = 0; else lists[i] = []; }
    this.lists = lists; this.spareLists = old;
    if (distance > 0) this.discover();
    if (!posesOnly) { this.sameWaves = []; this.sameColors = []; }
    let largest = 1, relinked = !posesOnly;
    for (let i = 0; i < lists.length; i++) {
      const list = lists[i]!, before = posesOnly ? old[i] : undefined;
      largest = Math.max(largest, list.length + 1);
      if (before && before.length === list.length && before.every((j, n) => j === list[n])) continue;
      relinked = true;
      this.sameWaves[i] = list.map((j) => sameWaterWaves(this.bodies[i]!.definition, this.bodies[j]!.definition));
      this.sameColors[i] = list.map((j) => sameWaterColors(this.bodies[i]!.definition, this.bodies[j]!.definition));
    }
    if (relinked) this.linkWaves();
    if (this.scratch.index.length < largest) this.scratch = createParticipants(largest);
    return true;
  }

  /**
   * Which body's waves run on into which (`host`), over bodies in rank order (class, then index): a body with neighbours of
   * other waves takes the lowest of them below it that takes nobody's itself. One level, so what a surface draws near a
   * seam is its own waves and one other body's.
   */
  private linkWaves(): void {
    const { bodies, lists } = this, order = bodies.map((_, i) => i).sort((a, b) => outranks(bodies, a, b) ? 1 : -1);
    const rank = new Int32Array(bodies.length);
    order.forEach((i, at) => { rank[i] = at; });
    this.hosts = new Int32Array(bodies.length).fill(-1);
    for (const i of order) {
      let host = -1;
      lists[i]!.forEach((j, n) => {
        if (!this.sameWaves[i]![n] && rank[j]! < rank[i]! && this.hosts[j]! < 0 && (host < 0 || rank[j]! < rank[host]!)) host = j;
      });
      this.hosts[i] = host;
    }
    const same = (i: number, j: number) => i === j || sameWaterWaves(bodies[i]!.definition, bodies[j]!.definition);
    this.waveLinks = lists.map((list, i) => list.map((j) => {
      const host = this.hosts[i]!, theirs = this.hosts[j]!;
      return (same(i, j) || (theirs >= 0 && same(i, theirs)) ? WAVES_OWN : 0)
        | (host >= 0 && (same(host, j) || (theirs >= 0 && same(host, theirs))) ? WAVES_HOST : 0)
        | (host >= 0 && same(host, j) ? WAVES_HOSTED : 0);
    }));
  }

  private readonly openScratch: number[] = [];
  private readonly finiteScratch: number[] = [];

  /** Indices of the bodies `index` blends with, ascending. */
  neighbours(index: number): readonly number[] { return this.lists[index] ?? []; }
  /** Whether `index`'s n-th neighbour has the same swell / the same colours. */
  wavesMatch(index: number, n: number): boolean { return this.sameWaves[index]?.[n] ?? false; }
  colorsMatch(index: number, n: number): boolean { return this.sameColors[index]?.[n] ?? false; }
  /** The neighbour with other waves that `index`'s surface shows running on into it near their seam, or -1. */
  host(index: number): number { return this.hosts[index] ?? -1; }
  /** What `index`'s n-th neighbour shows of the waves around it: `WAVES_OWN`, `WAVES_HOST` and `WAVES_HOSTED` bits. */
  waveLink(index: number, n: number): number { return this.waveLinks[index]?.[n] ?? 0; }

  private discover(): void {
    const { bodies, lists, distance } = this;
    const open = this.openScratch, finite = this.finiteScratch;
    open.length = finite.length = 0;
    const vertical = 2 * waterBlendVerticalTolerance(distance);
    const pair = (i: number, j: number) => {
      const a = bodies[i]!, b = bodies[j]!;
      if (!a.ray || !b.ray) return;
      if (boundsGap(a.bounds, b.bounds) > distance) return;
      if (Math.max(a.bounds[2]! - b.bounds[3]!, b.bounds[2]! - a.bounds[3]!) > vertical) return;
      lists[i]!.push(j); lists[j]!.push(i);
    };
    for (let i = 0; i < bodies.length; i++) (Number.isFinite(bodies[i]!.bounds[0]!) ? finite : open).push(i);
    // Open water pairs with everything (its bounds are infinite).
    for (let a = 0; a < open.length; a++) {
      for (let b = a + 1; b < open.length; b++) pair(open[a]!, open[b]!);
      for (const j of finite) pair(open[a]!, j);
    }
    finite.sort(this.byMinX);
    for (let a = 0; a < finite.length; a++) {
      const i = finite[a]!, reach = bodies[i]!.bounds[1]! + distance;
      for (let b = a + 1; b < finite.length && bodies[finite[b]!]!.bounds[0]! <= reach; b++) pair(i, finite[b]!);
    }
    for (const list of lists) list.sort(ascending);
  }

  private readonly byMinX = (a: number, b: number) => this.bodies[a]!.bounds[0]! - this.bodies[b]!.bounds[0]!;
}

const ascending = (a: number, b: number) => a - b;

/** `WaterBlendIndex.waveLink` bits: the neighbour shows this body's own waves, or its host's, or its own are the host's. */
const WAVES_OWN = 1, WAVES_HOST = 2, WAVES_HOSTED = 4;

/**
 * Per-participant scratch: body index, signed edge distance, rest height, weight terms, current, and the colour coverage
 * and colour share (`colorWeight`, which `evaluateWaterBlend` leaves for its caller: see `WaterBlendSample.participants`).
 */
function createParticipants(size: number) {
  return {
    index: new Int32Array(size), edge: new Float64Array(size), height: new Float64Array(size), phi: new Float64Array(size),
    vertical: new Float64Array(size), weight: new Float64Array(size), flowX: new Float64Array(size), flowY: new Float64Array(size),
    flowZ: new Float64Array(size), waves: new Uint8Array(size), colors: new Uint8Array(size), links: new Uint8Array(size),
    colorPhi: new Float64Array(size), colorWeight: new Float64Array(size),
  };
}

/** The blended surface at one rest point, as one body evaluates it (`evaluateWaterBlend`). */
export interface WaterBlendSample {
  /** The body has water here: its base is found and it lies within the blend reach of its own footprint. */
  found: boolean;
  /**
   * World units inside the blended shoreline (negative outside): the smooth union of every participant's bank
   * distance, so edges that face another body are no shore, and gaps narrower than half the Blend Distance fill.
   */
  union: number;
  /** This body's share of the blended surface (shares sum to 1). */
  weight: number;
  /** This body's share less the largest other share: positive where this body draws and answers queries. */
  margin: number;
  /** World rest heights: the blended surface's and this body's own. */
  restHeight: number;
  ownRestHeight: number;
  /** Swell height and Gerstner offset relative to this body's waves at its `referenceScale`. */
  heightScale: number;
  offsetScale: number;
  /**
   * How much of this body's waves the surface shows (its normals, foam and glitter; relative to its `referenceScale`), and
   * of its host's (`WaterBlendIndex.host`; relative to the host's). Displacement calms toward a seam between different
   * waves (`heightScale`), where two grids could not meet otherwise; what the surface shows never does: the host's waves
   * run on over the seam and this body's own take over inside it.
   */
  shownWaves: number;
  hostWaves: number;
  /** Colour share of participants coloured differently from this body, and the strongest of them (-1 when none). */
  foreign: number;
  partner: number;
  /**
   * Participants (this body first): until the next evaluation with the same index, `index.scratch` holds each one's body
   * (`index`), whether it is coloured like this body (`colors`) and its colour share (`colorWeight`, summing to 1).
   */
  participants: number;
  /** Blended current (world units per second). */
  flowX: number;
  flowY: number;
  flowZ: number;
  /** Blended world Depth. */
  depth: number;
  /** Other bodies with a share here. */
  others: number;
}

export const createWaterBlendSample = (): WaterBlendSample => ({
  found: false, union: 0, weight: 1, margin: 1, restHeight: 0, ownRestHeight: 0, heightScale: 1, offsetScale: 1, shownWaves: 1, hostWaves: 0, foreign: 0,
  partner: -1, participants: 0, flowX: 0, flowY: 0, flowZ: 0, depth: 0, others: 0,
});

const flowVector: Vec3 = { x: 0, y: 0, z: 0 };

/** World current of a body at a footprint, as `sampleWaterSurface` reports it. */
function bodyFlow(p: PreparedWaterBlendBody, flowX: number, flowY: number, flowZ: number, out: Float64Array): void {
  const { scale, rotation } = p.transform, speed = p.body.flowSpeed;
  const v = quatRotateVectorInto(rotation, flowX * speed * scale.x, flowY * speed * scale.y, flowZ * speed * scale.z, flowVector);
  const length = Math.hypot(v.x, v.z), k = length > 1e-6 ? Math.abs(speed) / length : 1;
  out[0] = v.x * k; out[1] = v.y * k; out[2] = v.z * k;
}

const flowScratch = new Float64Array(3), gradientScratch = new Float64Array(2);
/** `evaluateWaterBlend`'s rest bases: the evaluating body's own and the neighbour's being added. */
const ownBase = createWaterRestBase(), otherBase = createWaterRestBase();

/** Records one participant of `evaluateWaterBlend` in the index's scratch; returns the new count. */
function addParticipant(
  index: WaterBlendIndex, count: number, i: number, edge: number, height: number, vertical: number,
  footprint: { flowX: number; flowY: number; flowZ: number }, waves: boolean, colors: boolean, links: number,
): number {
  const p = index.scratch, reach = index.distance / 2;
  p.index[count] = i; p.edge[count] = edge; p.height[count] = height; p.vertical[count] = vertical;
  p.phi[count] = index.distance > 0 ? smoothstep(-reach, reach, edge) * vertical : edge >= 0 ? 1 : 0;
  // Colours fade over twice the distance, all of it within the participant's reach, so a change of water colour is
  // gradual where the surface itself already meets.
  p.colorPhi[count] = index.distance > 0 ? smoothstep(-reach, 3 * reach, edge) * vertical : edge >= 0 ? 1 : 0;
  bodyFlow(index.bodies[i]!, footprint.flowX, footprint.flowY, footprint.flowZ, flowScratch);
  p.flowX[count] = flowScratch[0]!; p.flowY[count] = flowScratch[1]!; p.flowZ[count] = flowScratch[2]!;
  p.waves[count] = waves ? 1 : 0; p.colors[count] = colors ? 1 : 0; p.links[count] = links;
  return count + 1;
}

/**
 * The blended water surface at world X/Z (`x`, `z`; `y` starts the rest-base search of tilted volumes) as body `index`
 * evaluates it. Every body within the Blend Distance R of the point (and within the vertical tolerance V of this body's
 * rest height) takes part:
 * - Coverage φ = smoothstep(−R/2, R/2, bank distance) × the vertical fade (1 → 0 between V and 2V), so a body's share
 *   reaches R/2 beyond its footprint and blends over R across its edge. It takes part out to R (`waterBlendReach`).
 * - Shares: φ times (1 − φ) of every participant of a higher class (`waterBlendClass`), normalised to sum to 1.
 * - The union shoreline is the smooth maximum (radius R, in ascending body order) of the bank distances; a body leaving
 *   the blend (vertically, or over the outer half of its reach, R/2 to R outside it) fades out of it, so the shoreline
 *   never steps. The smooth maximum adds up to R/4 where the edges meet and nothing once they are R apart, so rounded
 *   corners and filled gaps (narrower than R/2) end well short of where a body fades: a fade reaching them would cut
 *   them off straight.
 * - Colours use the same shares over a wider coverage, smoothstep(−R/2, 3R/2, bank distance) × the vertical fade, so
 *   they change over twice the distance but only where the participant takes part.
 * - Rest height, current and Depth average by share. The swell averages Wave Scale and q·s over the participants with
 *   the same swell; where other swells hold a share, both sides calm toward the seam (smoothstep(0.5, 1, same share)),
 *   so differing assets meet flat and continuous. What the surface shows of the waves (`shownWaves`, `hostWaves`) stays:
 *   one side's run on over the seam and the other's take over inside its own water, at equal power.
 * Writes `out` and returns `out.found`. Past this body's reach it has no water and is not found, unless `outside` asks
 * for the blended surface there anyway (a rendered grid's outer vertices, which interpolate toward it): the body is then
 * found with no share, so another owns the point. Allocation-free.
 */
export function evaluateWaterBlend(
  index: WaterBlendIndex, self: number, x: number, y: number, z: number, out: WaterBlendSample, outside = false,
): boolean {
  const bodies = index.bodies, me = bodies[self]!, distance = index.distance;
  out.found = false;
  if (!me.ray) return false;
  const hit = waterRestBase(me.body, me.transform, me.inverse, me.ray, x, y, z, ownBase);
  if (!hit) return false;
  const p = index.scratch, reach = waterBlendReach(distance), tolerance = waterBlendVerticalTolerance(distance);
  const ownEdge = me.body.kind === "global" ? Infinity : waterBankDistance(hit.footprint, me.transform, gradientScratch);
  const ownHeight = y + hit.distance;
  let count = addParticipant(index, 0, self, ownEdge, ownHeight, 1, hit.footprint, true, true, WAVES_OWN | WAVES_HOST);
  // A body has no water beyond its reach: nothing to blend there, unless asked for the neighbours' surface.
  if (!(p.phi[0]! > 0)) {
    if (!outside) return false;
    p.phi[0] = 0; p.colorPhi[0] = 0;
  }
  const list = index.neighbours(self);
  for (let n = 0; n < list.length; n++) {
    const j = list[n]!, other = bodies[j]!, b = other.bounds;
    if (x < b[0]! - reach || x > b[1]! + reach || z < b[4]! - reach || z > b[5]! + reach || !other.ray) continue;
    const base = waterRestBase(other.body, other.transform, other.inverse, other.ray, x, y, z, otherBase);
    if (!base) continue;
    const edge = other.body.kind === "global" ? Infinity : waterBankDistance(base.footprint, other.transform, gradientScratch);
    if (edge <= -reach) continue;
    const height = y + base.distance, vertical = 1 - smoothstep(tolerance, 2 * tolerance, Math.abs(height - ownHeight));
    if (vertical <= 0) continue;
    count = addParticipant(index, count, j, edge, height, vertical, base.footprint, index.wavesMatch(self, n), index.colorsMatch(self, n), index.waveLink(self, n));
  }
  // Shares: each participant's coverage under every participant of a higher class.
  let total = 0;
  for (let a = 0; a < count; a++) {
    let raw = p.phi[a]!;
    const cls = bodies[p.index[a]!]!.blendClass;
    for (let b = 0; b < count; b++) if (bodies[p.index[b]!]!.blendClass > cls) raw *= 1 - p.phi[b]!;
    p.weight[a] = raw; total += raw;
  }
  if (!(total > 0)) return false;
  // Colour shares, the same way over the wider colour coverage.
  let colorTotal = 0;
  for (let a = 0; a < count; a++) {
    let raw = p.colorPhi[a]!;
    const cls = bodies[p.index[a]!]!.blendClass;
    for (let b = 0; b < count; b++) if (bodies[p.index[b]!]!.blendClass > cls) raw *= 1 - p.colorPhi[b]!;
    p.colorWeight[a] = raw; colorTotal += raw;
  }
  // Coverages this wide can all vanish only where the shares cannot: fall back to them.
  for (let a = 0; a < count; a++) p.colorWeight[a] = colorTotal > 0 ? p.colorWeight[a]! / colorTotal : p.weight[a]! / total;
  let union = -Infinity, restHeight = 0, flowX = 0, flowY = 0, flowZ = 0, depth = 0, foreign = 0, partner = -1, partnerWeight = 0;
  let sameShare = 0, scale = 0, offset = 0, strongest = 0, strongestIndex = -1, others = 0;
  let ownIn = 0, ownOut = 0, hostIn = 0, hostOut = 0, hostShare = 0, hostScale = 0;
  // The union in ascending body order, so every participant computes the same value.
  let previous = -1;
  for (let step = 0; step < count; step++) {
    let next = -1;
    for (let a = 0; a < count; a++) if (p.index[a]! > previous && (next < 0 || p.index[a]! < p.index[next]!)) next = a;
    previous = p.index[next]!;
    // A body leaving the blend (vertically, or over the outer half of its reach) counts as ever farther from the
    // shoreline it would otherwise share, so the union never steps where it stops taking part.
    const fade = p.vertical[next]! * smoothstep(-distance, -distance / 2, p.edge[next]!);
    const edge = p.edge[next]! - (1 - fade) * 4 * distance;
    union = step === 0 ? edge : waterSmoothMax(union, edge, Math.max(distance, 1e-6));
  }
  for (let a = 0; a < count; a++) {
    const w = p.weight[a]! / total, prepared = bodies[p.index[a]!]!;
    p.weight[a] = w;
    restHeight += w * p.height[a]!; depth += w * prepared.depth;
    flowX += w * p.flowX[a]!; flowY += w * p.flowY[a]!; flowZ += w * p.flowZ[a]!;
    if (p.waves[a]) { sameShare += w; scale += w * prepared.scale; offset += w * prepared.offsetAmount; }
    const links = p.links[a]!;
    if (links & WAVES_OWN) ownIn = Math.max(ownIn, w); else ownOut = Math.max(ownOut, w);
    if (links & WAVES_HOST) hostIn = Math.max(hostIn, w); else hostOut = Math.max(hostOut, w);
    if (links & WAVES_HOSTED) { hostShare += w; hostScale += w * prepared.scale; }
    const c = p.colorWeight[a]!;
    if (!p.colors[a]) { foreign += c; if (c > partnerWeight) { partnerWeight = c; partner = p.index[a]!; } }
    if (a > 0) {
      if (w > 0) others++;
      // Ties go to the higher class, then to the lower index.
      const better = w > strongest || (w === strongest && strongestIndex >= 0 && outranks(bodies, p.index[a]!, strongestIndex));
      if (strongestIndex < 0 || better) { strongest = w; strongestIndex = p.index[a]!; }
    }
  }
  const own = p.weight[0]!;
  let margin = strongestIndex < 0 ? 1 : own - strongest;
  if (margin === 0) margin = outranks(bodies, self, strongestIndex) ? 1e-9 : -1e-9;
  const calm = sameShare >= 1 - 1e-12 ? 1 : smoothstep(0.5, 1, sameShare);
  const meanScale = sameShare > 0 ? scale / sameShare : 0, meanOffset = sameShare > 0 ? offset / sameShare : 0;
  // Waves show in full where every surface that meets here can show them, and fade toward a seam with one that cannot.
  const host = index.host(self), shown = shownShare(ownIn, ownOut);
  out.shownWaves = (host < 0 ? shown : Math.sin(shown * Math.PI / 2)) * (sameShare > 0 ? meanScale : me.scale) / me.referenceScale;
  out.hostWaves = host < 0 ? 0 : Math.cos(shown * Math.PI / 2) * shownShare(hostIn, hostOut)
    * (hostShare > 0 ? hostScale / hostShare : bodies[host]!.scale) / bodies[host]!.referenceScale;
  out.found = true;
  out.union = union; out.weight = own; out.margin = margin;
  out.restHeight = restHeight; out.ownRestHeight = ownHeight;
  out.heightScale = calm * meanScale / me.referenceScale;
  out.offsetScale = me.referenceOffset > 0 ? calm * meanOffset / me.referenceOffset : 0;
  out.foreign = foreign; out.partner = partner; out.participants = count;
  out.flowX = flowX; out.flowY = flowY; out.flowZ = flowZ; out.depth = depth; out.others = others;
  return true;
}

/**
 * Share of waves shown: the strongest body that can show them against the strongest that cannot, 0 where those are equal and
 * up to `SHOWN_FROM` past it (about 80 cm of an 8 m blend), so a grid cell across the seam interpolates to 0 on it too.
 */
const SHOWN_FROM = 0.3;
const shownShare = (can: number, cannot: number) => can > cannot ? smoothstep(SHOWN_FROM, 1, (can - cannot) / (can + cannot)) : 0;

function outranks(bodies: readonly PreparedWaterBlendBody[], a: number, b: number): boolean {
  const ca = bodies[a]!.blendClass, cb = bodies[b]!.blendClass;
  return ca !== cb ? ca > cb : a < b;
}

/** Rest-space step (5 cm) of the central differences blended queries take for slopes and the offset gain. */
const BLEND_DERIVATIVE_STEP = 0.05 * UNITS_PER_METRE;

/** The most stencils (`BlendStencil`) one blended query builds: its rest point is solved against each in turn. */
const BLEND_MAX_STENCILS = 2;
/** A rest point that moved more than this (2 mm) from the point its stencil was built at is solved against a fresh stencil. */
const BLEND_RESTENCIL_DISTANCE = 2e-3 * UNITS_PER_METRE;
/** A rest point that moved more than this (0.1 mm) from its stencil's centre has the kernel read there afresh. */
const BLEND_REEVALUATE_DISTANCE = 1e-4 * UNITS_PER_METRE;

/**
 * How far below zero a body's `margin` must be, at the rest point its first stencil is built at, for another body to
 * own the point beyond doubt: the rest point settles within about a centimetre of it and a share changes by at most a
 * few times 1/R per metre, so only the hairline either side of a hand-over still takes the full evaluation.
 */
const blendOwnerSlack = (distance: number) =>
  0.05 * UNITS_PER_METRE + 0.1 * UNITS_PER_METRE * UNITS_PER_METRE / Math.max(distance, 0.5 * UNITS_PER_METRE);

/**
 * The kernel (`evaluateWaterBlend`) at a rest point and at its four neighbours ±`BLEND_DERIVATIVE_STEP` along X and Z:
 * everything a blended query reads from the blend besides the point itself. Slot 0 is the centre, then +X, −X, +Z, −Z.
 * The Gerstner offset's gain (the bank fade of the union shoreline over the blended fade length, times `offsetScale`)
 * and the slopes of the rest height and swell scale all come from these five evaluations, so a query evaluates the
 * kernel a handful of times instead of at every inversion step.
 */
class BlendStencil {
  /** Whether the last `evaluate` found water at the centre (and so evaluated the four neighbours too). */
  valid = false;
  /** Whether it stopped at the centre because another body clearly owns the point. */
  declined = false;
  readonly found = new Uint8Array(5);
  readonly gain = new Float64Array(5);
  readonly rest = new Float64Array(5);
  readonly scale = new Float64Array(5);
  private readonly side = createWaterBlendSample();
  private readonly fade = new Float64Array(2);

  /** The gain of the blended surface at one evaluated point. */
  gainOf(me: PreparedWaterBlendBody, s: WaterBlendSample): number {
    waterBankGain(s.union, me.fadeLength * s.offsetScale, this.fade);
    return this.fade[0]! * s.offsetScale;
  }

  private record(k: number, found: boolean, me: PreparedWaterBlendBody, s: WaterBlendSample): void {
    this.found[k] = found ? 1 : 0;
    this.gain[k] = found ? this.gainOf(me, s) : 0;
    this.rest[k] = found ? s.restHeight : 0;
    this.scale[k] = found ? s.heightScale : 0;
  }

  /**
   * Evaluates the stencil around (x0, z0); `s` receives the centre's sample. Returns whether the centre has water. A
   * centre whose `margin` is below `declineBelow` ends the evaluation there (`declined`), without the neighbours.
   */
  evaluate(
    index: WaterBlendIndex, self: number, x0: number, y: number, z0: number, s: WaterBlendSample, declineBelow = -Infinity,
  ): boolean {
    const me = index.bodies[self]!, h = BLEND_DERIVATIVE_STEP, side = this.side;
    this.valid = false;
    const found = evaluateWaterBlend(index, self, x0, y, z0, s);
    this.record(0, found, me, s);
    this.declined = found && s.margin < declineBelow;
    if (!found || this.declined) return false;
    for (let k = 1; k <= 4; k++) {
      const dx = k === 1 ? h : k === 2 ? -h : 0, dz = k === 3 ? h : k === 4 ? -h : 0;
      this.record(k, evaluateWaterBlend(index, self, x0 + dx, y, z0 + dz, side), me, side);
    }
    this.valid = true;
    return true;
  }

  /**
   * Central difference of the gain along X (`axis` 0) or Z (1). A neighbour without water gives way to the centre, with
   * the span shortened to match, so the edge of a body's reach never reads as a cliff.
   */
  private difference(values: Float64Array, axis: 0 | 1): number {
    const hi = axis === 0 ? 1 : 3, lo = hi + 1, h = BLEND_DERIVATIVE_STEP;
    const high = this.found[hi] ? hi : 0, low = this.found[lo] ? lo : 0;
    const span = (this.found[hi] ? h : 0) + (this.found[lo] ? h : 0);
    return span > 0 ? (values[high]! - values[low]!) / span : 0;
  }

  /** Rest-space gradient of the gain: x to out[0], z to out[1]. */
  gainGradient(out: Float64Array): void {
    out[0] = this.difference(this.gain, 0);
    out[1] = this.difference(this.gain, 1);
  }

  /** Slopes of the rest height and swell scale along X (`axis` 0) or Z (1), into `out[at]`, `out[at + 1]`. */
  slope(axis: 0 | 1, out: Float64Array, at: number): void {
    out[at] = this.difference(this.rest, axis);
    out[at + 1] = this.difference(this.scale, axis);
  }
}

/** The gain as a plane through a stencil's centre: what the inversion iterates against, with no kernel call per step. */
class PlanarGain implements WaterWaveGain {
  private cx = 0;
  private cz = 0;
  private value = 0;
  private gx = 0;
  private gz = 0;
  constant(value: number): void { this.cx = 0; this.cz = 0; this.value = value; this.gx = 0; this.gz = 0; }
  plane(centre: number, cx: number, cz: number, gx: number, gz: number): void {
    this.cx = cx; this.cz = cz; this.value = centre; this.gx = gx; this.gz = gz;
  }
  sample(x0: number, z0: number, out: Float64Array): void {
    const v = this.value + this.gx * (x0 - this.cx) + this.gz * (z0 - this.cz);
    // A bank fade never reverses the offset (it is 0 at and beyond the shore), so neither does its plane.
    if (v > 0) { out[0] = v; out[1] = this.gx; out[2] = this.gz; } else { out[0] = 0; out[1] = 0; out[2] = 0; }
  }
}

const blendStencil = new BlendStencil(), planarGain = new PlanarGain(), blendSample = createWaterBlendSample(), restStart = { x: 0, z: 0 };
const waveScratch = createWaterWaveOutput(), gradientOut = new Float64Array(2), slopeScratch = new Float64Array(2);

const restSlope = new Float64Array(4);

/**
 * `sampleWaterSurface` on the blended surface (`evaluateWaterBlend`) for body `self` of `index`. A body with no
 * neighbours, or a point beyond every neighbour's reach (plus the horizontal wave envelope), takes the unblended path
 * unchanged, so blending costs nothing there. Otherwise world X/Z inverts to its rest point under the blended Gerstner
 * offset, and height, slope and velocity follow the blended rest height, current and wave scales (slopes of the blended
 * rest height and swell scale by central differences). With `owned`, only the body with the largest share answers
 * (`margin` ≥ 0), so the world finds exactly one surface at a seam; a query filtered to one water actor passes false.
 * `edgeDistance` is the union shoreline distance. Writes `out` and returns it, as `sampleWaterSurface` does.
 *
 * The blend changes over metres while the inversion moves the rest point by at most the horizontal wave envelope, so
 * the kernel is not evaluated per inversion step. The first rest point comes from the gain at the query point held
 * constant; the kernel is then evaluated at a `BlendStencil` there, and the inversion solves against the gain's plane
 * through it, which is exact for the surface to second order. A rest point that lands more than
 * `BLEND_RESTENCIL_DISTANCE` from its stencil is solved again against a fresh one, and the kernel is read once more
 * at a rest point that moved more than `BLEND_REEVALUATE_DISTANCE`. With `owned`, a body whose share is clearly below
 * another's at the first stencil's centre (`blendOwnerSlack`) answers nothing without evaluating the rest of it. A
 * query takes six or seven kernel evaluations (two when it gives up) where inverting against the kernel at every step
 * took about fifteen, and agrees with that to better than 0.02 mm in height.
 */
export function sampleWaterBlend(
  index: WaterBlendIndex, self: number, position: Vec3, time: number, owned = true, out: WaterSample = emptyWaterSample(),
): WaterSample {
  const me = index.bodies[self]!;
  const list = index.neighbours(self);
  if (!list.length || !me.ray || !(Number.isFinite(time) && Number.isFinite(position.x) && Number.isFinite(position.y) && Number.isFinite(position.z)) || !me.body.enabled) {
    return sampleWaterSurface(me.definition, me.body, position, time, me.transform, me, out);
  }
  const spectrum = waterSpectrum(me.definition), scale = me.referenceScale;
  const reach = waterBlendReach(index.distance) + waterHorizontalEnvelopeOf(spectrum, scale) + BLEND_DERIVATIVE_STEP;
  let near = false;
  for (const j of list) {
    const b = index.bodies[j]!.bounds;
    if (position.x >= b[0]! - reach && position.x <= b[1]! + reach && position.z >= b[4]! - reach && position.z <= b[5]! + reach) { near = true; break; }
  }
  if (!near) return sampleWaterSurface(me.definition, me.body, position, time, me.transform, me, out);
  const gerstner = waterMovesSideways(spectrum, scale), wave = waveScratch;
  const stencil = blendStencil, s = blendSample, y = position.y;
  let found: boolean;
  if (gerstner) {
    planarGain.constant(evaluateWaterBlend(index, self, position.x, y, position.z, s) ? stencil.gainOf(me, s) : 0);
    restStart.x = position.x; restStart.z = position.z;
    invertWaterWaves(spectrum, position.x, position.z, time, wave, scale, planarGain, restStart);
    let moved = Infinity;
    const decline = owned ? -blendOwnerSlack(index.distance) : -Infinity;
    for (let pass = 0; pass < BLEND_MAX_STENCILS && moved > BLEND_RESTENCIL_DISTANCE; pass++) {
      const centreX = wave[11]!, centreZ = wave[12]!;
      if (stencil.evaluate(index, self, centreX, y, centreZ, s, decline)) {
        stencil.gainGradient(gradientOut);
        planarGain.plane(stencil.gain[0]!, centreX, centreZ, gradientOut[0]!, gradientOut[1]!);
      } else if (stencil.declined) {
        return clearWaterSample(out);
      } else {
        planarGain.constant(0);
      }
      restStart.x = centreX; restStart.z = centreZ;
      invertWaterWaves(spectrum, position.x, position.z, time, wave, scale, planarGain, restStart);
      moved = Math.hypot(wave[11]! - centreX, wave[12]! - centreZ);
    }
    // The inversion ends at the plane's rest point; the kernel there is read afresh unless it hardly moved.
    found = stencil.valid ? moved <= BLEND_REEVALUATE_DISTANCE || evaluateWaterBlend(index, self, wave[11]!, y, wave[12]!, s)
      : stencil.evaluate(index, self, wave[11]!, y, wave[12]!, s);
  } else {
    invertWaterWaves(spectrum, position.x, position.z, time, wave, scale);
    found = stencil.evaluate(index, self, position.x, y, position.z, s);
  }
  if (!found || s.union < 0 || (owned && s.margin < 0)) return clearWaterSample(out);
  // Rest-space slopes of the blended rest height and swell scale (central differences into `restSlope`: x, z pairs).
  stencil.slope(0, restSlope, 0);
  stencil.slope(1, restSlope, 2);
  const restX = restSlope[0]!, scaleX = restSlope[1]!, restZ = restSlope[2]!, scaleZ = restSlope[3]!;
  const height = wave[0]!;
  const gx = restX + s.heightScale * wave[3]! + height * scaleX, gz = restZ + s.heightScale * wave[4]! + height * scaleZ;
  let ex = gx, ez = gz;
  if (gerstner) { waterEulerianGradient(wave, gx, gz, slopeScratch); ex = slopeScratch[0]!; ez = slopeScratch[1]!; }
  const surface = s.restHeight + s.heightScale * height;
  const velocity = out.velocity;
  velocity.x = s.flowX; velocity.y = s.flowY; velocity.z = s.flowZ;
  if (gerstner) {
    velocity.x += wave[9]!; velocity.z += wave[10]!;
    velocity.y += s.heightScale * wave[8]! - (ex * wave[9]! + ez * wave[10]!);
  } else {
    velocity.y += s.heightScale * wave[8]!;
  }
  const magnitude = Math.hypot(ex, 1, ez);
  out.found = true; out.height = surface; out.depth = surface - position.y; out.edgeDistance = s.union;
  out.normal.x = -ex / magnitude; out.normal.y = 1 / magnitude; out.normal.z = -ez / magnitude;
  return out;
}
