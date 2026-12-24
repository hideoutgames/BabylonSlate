/** Clip-space w below which a point counts as behind a view's eye. */
const MIN_W = 1e-6;

/**
 * Writes into `rect` (min x, min y, max x, max y) the NDC bounds of the world box `box` (six numbers from `at`) in the
 * view-projection `m`: empty when the whole box is behind the view's eye (it neither draws into nor samples the view),
 * unbounded when only part of it is.
 */
export function projectBox(m: ArrayLike<number>, box: ArrayLike<number>, at: number, rect: Float64Array): void {
  rect[0] = rect[1] = Infinity;
  rect[2] = rect[3] = -Infinity;
  let behind = 0;
  for (let corner = 0; corner < 8; corner++) {
    const x = box[at + (corner & 1 ? 3 : 0)]!, y = box[at + (corner & 2 ? 4 : 1)]!, z = box[at + (corner & 4 ? 5 : 2)]!;
    const w = x * m[3]! + y * m[7]! + z * m[11]! + m[15]!;
    if (w <= MIN_W) { behind++; continue; }
    const nx = (x * m[0]! + y * m[4]! + z * m[8]! + m[12]!) / w, ny = (x * m[1]! + y * m[5]! + z * m[9]! + m[13]!) / w;
    // Negated so a non-finite projection (or w) is unbounded.
    if (!(Number.isFinite(nx) && Number.isFinite(ny))) { behind = -1; break; }
    if (nx < rect[0]!) rect[0] = nx;
    if (ny < rect[1]!) rect[1] = ny;
    if (nx > rect[2]!) rect[2] = nx;
    if (ny > rect[3]!) rect[3] = ny;
  }
  if (behind === 8) {
    rect[0] = rect[1] = Infinity;
    rect[2] = rect[3] = -Infinity;
  } else if (behind !== 0) {
    rect[0] = rect[1] = -Infinity;
    rect[2] = rect[3] = Infinity;
  }
}

/**
 * Whether the world box `box` (six numbers from `at`) lies wholly outside one side of the view-projection `m`'s
 * frustum, by the half-spaces of its clip space: also right for a box that reaches behind the eye, whose NDC bounds
 * (`projectBox`) say nothing. A corner that is not finite counts as inside.
 */
export function boxMissesView(m: ArrayLike<number>, box: ArrayLike<number>, at: number): boolean {
  let left = 0, right = 0, below = 0, above = 0;
  for (let corner = 0; corner < 8; corner++) {
    const px = box[at + (corner & 1 ? 3 : 0)]!, py = box[at + (corner & 2 ? 4 : 1)]!, pz = box[at + (corner & 4 ? 5 : 2)]!;
    const x = px * m[0]! + py * m[4]! + pz * m[8]! + m[12]!, y = px * m[1]! + py * m[5]! + pz * m[9]! + m[13]!;
    const w = px * m[3]! + py * m[7]! + pz * m[11]! + m[15]!;
    if (x < -w) left++;
    if (x > w) right++;
    if (y < -w) below++;
    if (y > w) above++;
  }
  return left === 8 || right === 8 || below === 8 || above === 8;
}
