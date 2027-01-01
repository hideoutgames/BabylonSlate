/**
 * Noise and Vector Noise worked out apart from the shaders, from what their pages say: the numbers drawn are held to
 * these. Each function takes its cells modulo `tile`, or does not repeat at 0. A tile is the distance after which the
 * pattern really repeats: nothing here rounds it, so a caller says what the node must make of its setting.
 */
type Vec = [number, number, number];
const AXES = [0, 1, 2] as const;
const map = (f: (axis: 0 | 1 | 2) => number): Vec => [f(0), f(1), f(2)];
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** pcg3d, whose upper sixteen bits are a cell's three random numbers. */
function random(cell: Vec, tile: number): Vec {
  const v = cell.map((value) => (Math.imul((tile ? ((value % tile) + tile) % tile : value) | 0, 1664525) + 1013904223) >>> 0) as Vec;
  const stir = () => {
    v[0] = (v[0] + Math.imul(v[1], v[2])) >>> 0;
    v[1] = (v[1] + Math.imul(v[2], v[0])) >>> 0;
    v[2] = (v[2] + Math.imul(v[0], v[1])) >>> 0;
  };
  stir();
  for (const axis of AXES) v[axis] = (v[axis] ^ (v[axis] >>> 16)) >>> 0;
  stir();
  return map((axis) => v[axis] >>> 16);
}
const EDGES: Vec[] = [0, 1, 2].flatMap((missing) => [-1, 1].flatMap((second) => [-1, 1].map((first): Vec => {
  const sides = [first, second];
  return map((axis) => (axis === 2 - missing ? 0 : sides.shift()!));
})));
const edgeOf = (number: number) => EDGES[Math.floor(number * 12 / 65536)]!;

const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
function cornered(place: Vec, give: (numbers: Vec, arm: Vec) => number, tile: number): number {
  const cell = map((axis) => Math.floor(place[axis]));
  let sum = 0;
  for (const x of [0, 1]) for (const y of [0, 1]) for (const z of [0, 1]) {
    const at: Vec = [x, y, z], arm = map((axis) => place[axis] - cell[axis] - at[axis]);
    const share = AXES.reduce<number>((product, axis) => product * (at[axis] ? fade(place[axis] - cell[axis]) : 1 - fade(place[axis] - cell[axis])), 1);
    sum += share * give(random(map((axis) => cell[axis] + at[axis]), tile), arm);
  }
  return sum;
}
/** 1.0363 is the most that eight corners can give together. */
export const gradientNoise = (place: Vec, tile = 0) => 0.9649 * cornered(place, (numbers, arm) => dot(edgeOf(numbers[0]), arm), tile);
export const valueNoise = (place: Vec, tile = 0) => cornered(place, (numbers) => numbers[0] / 32767.5 - 1, tile);

export function voronoiNoise(place: Vec, tile = 0): { point: Vec; distance: number } {
  const cell = map((axis) => Math.floor(place[axis]));
  let nearest = { point: place, distance: Infinity };
  for (const x of [-1, 0, 1]) for (const y of [-1, 0, 1]) for (const z of [-1, 0, 1]) {
    const at = map((axis) => cell[axis] + [x, y, z][axis]!), numbers = random(at, tile);
    const point = map((axis) => at[axis] + numbers[axis] / 65536), distance = Math.hypot(...map((axis) => point[axis] - place[axis]));
    if (distance < nearest.distance) nearest = { point, distance };
  }
  return nearest;
}

/** Three simplex noises at once: every lattice corner within reach gives to them, found by trying all those around. */
export function simplexNoise(place: Vec, tile = 0): Vec {
  const around = map((axis) => Math.floor(place[axis] + (place[0] + place[1] + place[2]) / 3)), sum: Vec = [0, 0, 0];
  for (let x = -1; x <= 2; x++) for (let y = -1; y <= 2; y++) for (let z = -1; z <= 2; z++) {
    const corner = map((axis) => around[axis] + [x, y, z][axis]!), lean = (corner[0] + corner[1] + corner[2]) / 6;
    const arm = map((axis) => place[axis] - corner[axis] + lean), reach = 0.5 - dot(arm, arm);
    if (reach <= 0) continue;
    const numbers = random(map((axis) => Math.round((corner[axis] - lean) * 6)), tile * 6);
    for (const axis of AXES) sum[axis] += 76.8 * reach ** 4 * dot(edgeOf(numbers[axis]), arm);
  }
  return sum;
}
/** How a simplex noise rises along each axis, by a small step to either side. */
const slopes = (place: Vec, tile = 0): Vec[] => AXES.map((along) => {
  const beside = (by: number) => simplexNoise(map((axis) => place[axis] + (axis === along ? by : 0)), tile);
  const after = beside(1e-4), before = beside(-1e-4);
  return map((axis) => (after[axis] - before[axis]) / 2e-4);
});
export const simplexGradient = (place: Vec, tile = 0): Vec => slopes(place, tile).map((slope) => slope[0]) as Vec;
export function simplexCurl(place: Vec, tile = 0): Vec {
  const [byX, byY, byZ] = slopes(place, tile) as [Vec, Vec, Vec];
  return [byY[2] - byZ[1], byZ[0] - byX[2], byX[1] - byY[0]];
}
export const cellNoise = (place: Vec, tile = 0): Vec => map((axis) => random(map((entry) => Math.floor(place[entry])), tile)[axis] / 65535);

const LEVEL = {
  simplex: (place: Vec, tile: number) => simplexNoise(place, tile)[0], gradient: gradientNoise, value: valueNoise,
  voronoi: (place: Vec, tile: number) => Math.min(voronoiNoise(place, tile).distance, 1) * 2 - 1,
};
/** What Noise gives: its levels, each finer and weaker than the one before. */
export function noise(kind: keyof typeof LEVEL, place: Vec, options: { levels?: number; turbulence?: boolean; tile?: number; scale?: number; levelScale?: number; outputMin?: number; outputMax?: number; filterWidth?: number } = {}): number {
  const { levels = 6, turbulence = true, tile = 0, scale = 1, levelScale = 2, outputMin = -1, outputMax = 1, filterWidth = 0 } = options;
  let sum = 0, share = 1;
  for (let level = 0; level < levels; level++) {
    const finer = levelScale ** level;
    share *= Math.min(1, Math.max(0, 1 - filterWidth * scale * finer));
    const value = LEVEL[kind](map((axis) => place[axis] * scale * finer), tile * finer);
    sum += (turbulence ? Math.abs(value) : value) * share / finer;
  }
  return outputMin + (outputMax - outputMin) * (turbulence ? sum : sum / 2 + 0.5);
}
