/**
 * Per-pixel blend ownership (`WATER_OWNERSHIP_DEFINE`): which of a blending water surface's participants owns a pixel,
 * evaluated in the Water Cut from the participants' footprints, so the seam is exact at any grid cell size.
 *
 * The per-vertex ownership margin (`hapticWaterBlend.z`) is interpolated linearly across the surface's triangles. Global
 * Water and spectrum Oceans grade their grids around the camera, and a river's strip meets a lake's grid at any angle, so
 * two surfaces interpolate two different seams: where they part, neither draws (a gap) or both do (blended water, drawn
 * twice, is a dark line). For level bodies (turned about the vertical only; rivers included) and few, the cut evaluates
 * `evaluateWaterBlend`'s ownership per pixel instead: each participant's bank distance, coverage φ = smoothstep(−R/2,
 * R/2, distance) × its vertical fade, shares φ × Π(1 − φ of each higher class) normalised, and the margin own share − the
 * strongest other's. Which surfaces qualify depends only on the bodies and their neighbourhoods (kinds, count, levelness,
 * a river's course), never on the camera, so moving it or regrading a grid writes uniforms and compiles nothing. Every
 * other surface keeps the per-vertex margin.
 *
 * Two meshes put the same pixel at slightly different points, so near the seam (`OWNERSHIP_SEAM`) both take the point
 * where the pixel's ray, from the view alone, meets the rest height they share: the same point for both, so exactly one of
 * them draws the pixel. The participants are packed in the index's order whichever surface draws, so both also add up
 * the same numbers.
 */
import { UNITS_PER_METRE, waterBlendVerticalTolerance, waterRiverCentreline, type PreparedWaterBlendBody, type WaterBlendIndex } from "@haptic/core";

export const WATER_OWNERSHIP_DEFINE = "HAPTIC_WATER_OWNERSHIP";
/** Participants the per-pixel ownership evaluates: the surface itself and up to three neighbours. */
export const WATER_OWNERSHIP_PARTICIPANTS = 4;
/** Rivers among them, and the points of its course each one's footprint keeps. */
export const WATER_OWNERSHIP_RIVERS = 2;
export const WATER_OWNERSHIP_RIVER_POINTS = 8;
/** First vector of the participants (three each) and of the rivers' points in the uniform. */
export const OWNERSHIP_BODIES = 6;
export const OWNERSHIP_POINTS = OWNERSHIP_BODIES + 3 * WATER_OWNERSHIP_PARTICIPANTS;
const WATER_OWNERSHIP_VECTORS = OWNERSHIP_POINTS + WATER_OWNERSHIP_RIVERS * WATER_OWNERSHIP_RIVER_POINTS;
/**
 * The ownership inputs, an array of vec4: 0 (half the Blend Distance, the vertical tolerance, participants, the surface's
 * own slot); 1 to 5 the view's rays, written per draw (`writeOwnershipView`): the eye and 1 for an orthographic view, its
 * right, up and forward directions, the first two per unit of its screen and with that screen's offset, and the viewport
 * (its corner in pixels, 2 / its size); per participant k
 * from `OWNERSHIP_BODIES` + 3k, A (world X, Z; scale X, Z; a river: the middle and half size of the box its points matter
 * in), B (cosine and sine of its turn, blend class, 0) and C (footprint: 0 open water, 1 box, 2 ellipse; half width; half
 * length; rest height; a river: 3, its first and last point, 0); then the rivers' points (X, Z, half width, rest height).
 */
export const WATER_OWNERSHIP_UNIFORM = "hapticWaterOwn";
export const WATER_OWNERSHIP_DECLARATION = `uniform vec4 ${WATER_OWNERSHIP_UNIFORM}[${WATER_OWNERSHIP_VECTORS}];`;
/** Margin (share less the strongest other's) up to which a pixel takes the shared point: about a twelfth of the Blend Distance. */
export const OWNERSHIP_SEAM = 0.25;

/**
 * A pixel that spans this share of half the Blend Distance on the water (3 m of 4) is far off or skims it: there the two
 * grids' waves can lie farther apart than the seam is wide, so both surfaces keep it.
 */
const OWNERSHIP_FAR_PIXEL = 0.75;
/**
 * Most water lies clear of every seam, and there the interpolated margin alone says so: more than two cells and this share
 * of half the Blend Distance (2.5 m of 4) inside, on cells narrow enough (under three halves: 12 m) that no neighbour's
 * reach fits between their corners.
 */
const OWNERSHIP_CLEAR = 0.625, OWNERSHIP_FINE_CELL = 3;
/** Pixels both surfaces keep past the shared seam, for programs that round it differently. */
const OWNERSHIP_ROUNDING = 0.0005;

const footprintCode = (kind: string) => kind === "global" ? 0 : kind === "ocean" ? 1 : kind === "river" ? 3 : 2;
/** GLSL's smoothstep on the CPU: 0 at or below `edge0`, 1 at or above `edge1`, a cubic ease between. */
export const smoothstep = (edge0: number, edge1: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

/** Whether a body is turned about the vertical only: local up stays world up (the rotated Y axis has no X or Z part). */
function level({ rotation: q }: PreparedWaterBlendBody["transform"]): boolean {
  return Math.abs(2 * (q.x * q.y - q.w * q.z)) <= 1e-6 && Math.abs(2 * (q.y * q.z + q.w * q.x)) <= 1e-6;
}

/** A river's course may stray this share of the Blend Distance from the points kept of it. */
const RIVER_COURSE_TOLERANCE = 1 / 16;
const kept: number[] = [];

/**
 * River `self`'s footprint where a neighbour can share its water, in world units: at most `WATER_OWNERSHIP_RIVER_POINTS`
 * points of its course into `data` from vector `at` (X, Z, half width, rest height), added where the course strays
 * farthest until it follows them within `RIVER_COURSE_TOLERANCE`. It depends on the river and its own neighbours alone, so
 * every surface that meets the river packs the same points. Returns their count: 0 when no neighbour comes near, −1 when
 * the course winds too much for them or the river is stretched.
 */
function riverPoints(index: WaterBlendIndex, self: number, data: Float32Array, at: number): number {
  const { body, transform } = index.bodies[self]!, { position, rotation: q, scale } = transform, distance = index.distance;
  const stretch = Math.abs(scale.x) || 1e-6;
  if (Math.abs(stretch - Math.abs(scale.z)) > 1e-3 * stretch) return -1;
  const line = waterRiverCentreline(body), cos = 1 - 2 * (q.y * q.y + q.z * q.z), sin = 2 * (q.x * q.z - q.w * q.y);
  const x = (i: number) => position.x + line[i]!.x * scale.x * cos - line[i]!.z * scale.z * sin;
  const z = (i: number) => position.z + line[i]!.x * scale.x * sin + line[i]!.z * scale.z * cos;
  const y = (i: number) => position.y + line[i]!.y * scale.y, half = (i: number) => line[i]!.halfWidth * stretch;
  const vertical = 2 * waterBlendVerticalTolerance(distance);
  let first = -1, last = -1;
  for (let i = 0; i < line.length; i++) {
    const px = x(i), pz = z(i), py = y(i);
    for (const j of index.neighbours(self)) {
      const b = index.bodies[j]!.bounds;
      const gap = Math.hypot(Math.max(0, b[0]! - px, px - b[1]!), Math.max(0, b[4]! - pz, pz - b[5]!));
      if (gap > half(i) + distance || py < b[2]! - vertical || py > b[3]! + vertical) continue;
      if (first < 0) first = i;
      last = i;
      break;
    }
  }
  if (first < 0) return 0;
  first = Math.max(0, first - 1); last = Math.min(line.length - 1, last + 1);
  kept.length = 0;
  kept.push(first);
  if (last > first) kept.push(last);
  for (;;) {
    let worst = distance * RIVER_COURSE_TOLERANCE / 8, where = -1, slot = 0;
    for (let k = 1; k < kept.length; k++) {
      const a = kept[k - 1]!, b = kept[k]!, vx = x(b) - x(a), vz = z(b) - z(a), length = Math.max(vx * vx + vz * vz, 1e-6);
      for (let i = a + 1; i < b; i++) {
        const t = Math.max(0, Math.min(1, ((x(i) - x(a)) * vx + (z(i) - z(a)) * vz) / length));
        const stray = Math.max(Math.hypot(x(i) - x(a) - t * vx, z(i) - z(a) - t * vz), Math.abs(half(i) - half(a) - t * (half(b) - half(a))),
          Math.abs(y(i) - y(a) - t * (y(b) - y(a))));
        if (stray > worst) { worst = stray; where = i; slot = k; }
      }
    }
    if (where < 0) break;
    if (kept.length === WATER_OWNERSHIP_RIVER_POINTS) {
      if (worst > distance * RIVER_COURSE_TOLERANCE) return -1;
      break;
    }
    kept.splice(slot, 0, where);
  }
  // One point is a segment of no length.
  if (kept.length === 1) kept.push(first);
  for (let k = 0; k < kept.length; k++) {
    const o = (at + k) * 4, i = kept[k]!;
    data[o] = x(i); data[o + 1] = z(i); data[o + 2] = half(i); data[o + 3] = y(i);
  }
  return kept.length;
}

/**
 * Writes the view's rays into `data`: from the view matrix `view` and projection `projection` a pass draws with, the part
 * of its target it draws to (`viewport`: corner and size, as fractions) and that target's `width` and `height` in pixels.
 */
export function writeOwnershipView(
  data: Float32Array, view: ArrayLike<number>, projection: ArrayLike<number>, viewport: { x: number; y: number; width: number; height: number },
  width: number, height: number,
): void {
  const ortho = projection[15] === 1, across = 1 / projection[0]!, along = 1 / projection[5]!;
  for (let axis = 0; axis < 3; axis++) {
    const right = view[axis * 4]!, up = view[axis * 4 + 1]!, forward = view[axis * 4 + 2]!;
    data[4 + axis] = -(view[12]! * right + view[13]! * up + view[14]! * forward);
    data[8 + axis] = right * across; data[12 + axis] = up * along; data[16 + axis] = forward;
  }
  data[7] = ortho ? 1 : 0; data[11] = projection[ortho ? 12 : 8]!; data[15] = projection[ortho ? 13 : 9]!; data[19] = 0;
  data[20] = viewport.x * width; data[21] = viewport.y * height;
  data[22] = 2 / Math.max(1, viewport.width * width); data[23] = 2 / Math.max(1, viewport.height * height);
}

const participants: number[] = [];

/**
 * The per-pixel ownership inputs of body `self` in `index` into `out`, or null when it does not qualify: a body turned
 * out of level, a river the kept points cannot follow, or more neighbours or rivers than there is room for. Neighbours are
 * the index's (within the Blend Distance and the vertical tolerance), so the answer changes only when bodies are added,
 * removed, moved or edited, never with the camera.
 */
export function blendOwnership(index: WaterBlendIndex, self: number, out: Float32Array | null): Float32Array | null {
  const neighbours = index.neighbours(self);
  if (!neighbours.length || neighbours.length + 1 > WATER_OWNERSHIP_PARTICIPANTS || index.distance <= 0) return null;
  participants.length = 0;
  participants.push(self, ...neighbours);
  participants.sort((a, b) => a - b);
  let rivers = 0;
  for (const i of participants) {
    if (!level(index.bodies[i]!.transform)) return null;
    if (index.bodies[i]!.body.kind === "river" && ++rivers > WATER_OWNERSHIP_RIVERS) return null;
  }
  const data = out ?? new Float32Array(WATER_OWNERSHIP_VECTORS * 4);
  data.fill(0);
  data[0] = index.distance / 2; data[1] = waterBlendVerticalTolerance(index.distance);
  data[2] = participants.length; data[3] = participants.indexOf(self);
  let point = OWNERSHIP_POINTS;
  for (let k = 0; k < participants.length; k++) {
    const { transform: { position, rotation: q, scale }, body, blendClass } = index.bodies[participants[k]!]!;
    const o = (OWNERSHIP_BODIES + 3 * k) * 4;
    data[o + 6] = blendClass; data[o + 8] = footprintCode(body.kind);
    if (body.kind === "river") {
      const count = riverPoints(index, participants[k]!, data, point);
      if (count < 0) return null;
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (let i = point; i < point + count; i++) {
        const reach = data[i * 4 + 2]! + index.distance;
        minX = Math.min(minX, data[i * 4]! - reach); maxX = Math.max(maxX, data[i * 4]! + reach);
        minZ = Math.min(minZ, data[i * 4 + 1]! - reach); maxZ = Math.max(maxZ, data[i * 4 + 1]! + reach);
      }
      if (count) { data[o] = (minX + maxX) / 2; data[o + 1] = (minZ + maxZ) / 2; data[o + 2] = (maxX - minX) / 2; data[o + 3] = (maxZ - minZ) / 2; }
      else data[o + 2] = data[o + 3] = -1;
      data[o + 9] = point; data[o + 10] = point + Math.max(0, count - 1);
      point += count;
      continue;
    }
    data[o] = position.x; data[o + 1] = position.z; data[o + 2] = Math.abs(scale.x) || 1e-6; data[o + 3] = Math.abs(scale.z) || 1e-6;
    // The world X/Z direction of local X (a turn about the vertical); local Z's is a quarter turn from it.
    data[o + 4] = 1 - 2 * (q.y * q.y + q.z * q.z); data[o + 5] = 2 * (q.x * q.z - q.w * q.y);
    data[o + 9] = body.width / 2; data[o + 10] = body.length / 2; data[o + 11] = position.y;
  }
  return data;
}

/**
 * The cut's ownership functions. `swOwnership(p)` gives, at world X/Z `p`, the margin own share − the strongest other's (−1
 * where nobody has water) and the rest height halfway between the two. `swOwned(at, margin, cell)` is what the cut keeps of the
 * pixel at world point `at`, given the interpolated margin and the grid's cell size there (negative: another surface draws it): the margin there, or near the seam the margin where the
 * pixel's ray meets that shared height. A ray that meets it far from the point, or a pixel too wide for the seam
 * (`OWNERSHIP_FAR_PIXEL`), keeps a pixel past the seam instead.
 */
export function ownershipSource(): string {
  const own = WATER_OWNERSHIP_UNIFORM, n = WATER_OWNERSHIP_PARTICIPANTS;
  return `
vec2 swOwnReach(int k, vec2 p) {
  vec4 a = ${own}[${OWNERSHIP_BODIES} + 3 * k];
  vec4 b = ${own}[${OWNERSHIP_BODIES + 1} + 3 * k];
  vec4 c = ${own}[${OWNERSHIP_BODIES + 2} + 3 * k];
  if (c.x < 0.5) { return vec2(1000000.0, c.w); }
  vec2 d = p - a.xy;
  if (c.x > 2.5) {
    vec2 best = vec2(-1000000.0, 0.0);
    if (abs(d.x) > a.z || abs(d.y) > a.w) { return best; }
    for (int i = int(c.y); i < int(c.z); i++) {
      vec4 s = ${own}[i];
      vec4 v = ${own}[i + 1] - s;
      vec4 q = s + v * clamp(dot(p - s.xy, v.xy) / max(dot(v.xy, v.xy), 0.000001), 0.0, 1.0);
      float e = q.z - distance(p, q.xy);
      if (e > best.x) { best = vec2(e, q.w); }
    }
    return best;
  }
  vec2 l = vec2(dot(d, b.xy), dot(d, vec2(-b.y, b.x))) / a.zw;
  if (c.x < 1.5) {
    vec2 e = c.yz - abs(l);
    return vec2(e.x < e.y ? e.x * a.z : e.y * a.w, c.w);
  }
  float r = length(l / c.yz);
  vec2 g = l / (c.yz * c.yz);
  float gl = length(g);
  if (gl <= 0.000001) { return vec2(min(c.y, c.z) * a.z, c.w); }
  return vec2((1.0 - r) * r / gl / length(g / gl / a.zw), c.w);
}
vec2 swOwnership(vec2 p) {
  int count = int(${own}[0].z);
  int self = int(${own}[0].w);
  vec2 mine = swOwnReach(self, p);
  bool river = ${own}[${OWNERSHIP_BODIES + 2} + 3 * self].x > 2.5;
  // No neighbour comes near a river past the points kept of it: its shoreline alone decides.
  if (river && mine.x < -100000.0) { return vec2(1.0, mine.y); }
  float phi[${n}];
  float high[${n}];
  for (int k = 0; k < count; k++) {
    vec2 it = k == self ? mine : swOwnReach(k, p);
    phi[k] = smoothstep(-${own}[0].x, ${own}[0].x, it.x) * (1.0 - smoothstep(${own}[0].y, 2.0 * ${own}[0].y, abs(it.y - mine.y)));
    high[k] = it.y;
  }
  float total = 0.0;
  float own = 0.0;
  float other = -1.0;
  float level = mine.y;
  for (int k = 0; k < count; k++) {
    float raw = phi[k];
    float rank = ${own}[${OWNERSHIP_BODIES + 1} + 3 * k].z + 0.5;
    for (int i = 0; i < count; i++) { if (${own}[${OWNERSHIP_BODIES + 1} + 3 * i].z > rank) { raw *= 1.0 - phi[i]; } }
    total += raw;
    // Equal shares go to the first.
    raw -= float(k) * 0.0000002;
    if (k == self) { own = raw; }
    else if (raw > other) { other = raw; level = 0.5 * (mine.y + high[k]); }
  }
  if (total <= 0.0) { return vec2(river ? 1.0 : -1.0, mine.y); }
  return vec2((own - other) / total, level);
}
float swOwned(vec3 at, float margin, float cell) {
  if (cell < ${own}[0].x * ${OWNERSHIP_FINE_CELL.toFixed(6)} && margin > 2.0 * cell + ${own}[0].x * ${OWNERSHIP_CLEAR.toFixed(6)}) { return 1.0; }
  vec2 here = swOwnership(at.xz);
  float pixel = fwidth(here.x);
  vec2 wide = fwidth(at.xz);
  // Wider past the seam than before it, so a surface takes every pixel its neighbour gives up.
  if (here.x >= pixel + ${OWNERSHIP_SEAM.toFixed(6)} || here.x <= -2.0 * (pixel + ${OWNERSHIP_SEAM.toFixed(6)})) { return here.x; }
  vec2 screen = (gl_FragCoord.xy - ${own}[5].xy) * ${own}[5].zw - vec2(1.0 + ${own}[2].w, 1.0 + ${own}[3].w);
  vec3 side = ${own}[2].xyz * screen.x + ${own}[3].xyz * screen.y;
  vec3 from = ${own}[1].xyz + side * ${own}[1].w;
  vec3 ray = ${own}[4].xyz + side * (1.0 - ${own}[1].w);
  vec2 meet = from.xz + ray.xz * ((here.y - from.y) / (abs(ray.y) > 0.000001 ? ray.y : 0.000001));
  vec2 off = meet - at.xz;
  if (!(dot(off, off) < ${own}[0].x * ${own}[0].x) || max(wide.x, wide.y) > ${own}[0].x * ${OWNERSHIP_FAR_PIXEL.toFixed(6)}) { return here.x + pixel; }
  return swOwnership(meet).x + pixel * ${OWNERSHIP_ROUNDING.toFixed(6)};
}
`;
}

/** World units (1.5 cm) a surface without per-pixel ownership keeps past its interpolated seam, or a pixel where that is more. */
export const VERTEX_SEAM_OVERLAP = 0.015 * UNITS_PER_METRE;
