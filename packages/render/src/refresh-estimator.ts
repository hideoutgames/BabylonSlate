/** Common display refresh rates, 30 to 240 Hz: the interval is always one of these, since a cap paced a little off one needs a refresh more a frame. */
const KNOWN_INTERVALS_MS = [30, 48, 50, 59.94, 60, 72, 75, 85, 90, 96, 100, 119.88, 120, 144, 165, 180, 240].map((hz) => 1000 / hz);
/** Gaps kept: about a second of a 30 frame cap. */
const GAPS = 32;
/** Gaps before the first estimate, and before one is challenged. */
const FIRST_GAPS = 8;
const CHALLENGE_GAPS = 24;
/** Challenged by this many gaps in a row, an interval is replaced. */
const CHALLENGE_STREAK = 12;
/** A gap longer than this is a stall and says nothing of the display. */
const STALL_MS = 60;
/** The share of the gaps that must be whole multiples of an interval for it to be the display's, and below which one no longer is. */
const FITS = 0.85;
const NO_LONGER_FITS = 0.5;
/** Gaps mostly shorter than this share of the interval prove it too long: no gap is a part of a refresh. */
const PART_OF_A_REFRESH = 0.75;
/**
 * The display's refresh interval from the gaps between a Play view's animation frames, however unevenly they come: a gap
 * may span several refreshes, never a part of one, so the interval is the largest one that nearly every gap is a whole
 * multiple of. A mean is no measure of it: WebKit on an iPad gives gaps of one and three refreshes in turn, whose mean
 * is two. Once there is an interval it stays until another fits and it does not, for many gaps in a row; there is never
 * none again. Stalls are left out. Allocates nothing per gap.
 *
 * WebKit may also stamp frames up to some 10 ms late, so that no interval fits. The first estimate is then the known rate
 * nearest the gaps' mean over the refreshes they span, once two windows of gaps agree on it: until then the view asks for
 * every animation frame, whose gaps are mostly one refresh. Under a timer such gaps could no longer tell two rates apart,
 * so they do not challenge it.
 */
export class RefreshEstimator {
  private readonly gaps = new Float64Array(GAPS);
  private readonly sorted = new Float64Array(GAPS);
  private count = 0;
  private next = 0;
  private streak = 0;
  private challenger = 0;
  private interval = 0;
  /** How often an interval was replaced by another. */
  replaced = 0;

  /** The interval in milliseconds; 0 until the first estimate. */
  get intervalMs(): number {
    return this.interval;
  }

  /** A gap between two animation frames; whether the interval is now another. */
  note(gapMs: number): boolean {
    if (!(gapMs > 0) || gapMs > STALL_MS) return false;
    this.gaps[this.next] = gapMs;
    this.next = (this.next + 1) % GAPS;
    this.count = Math.min(GAPS, this.count + 1);
    if (this.interval === 0) {
      if (this.count >= FIRST_GAPS) this.interval = this.fitting();
      if (this.interval > 0) return true;
      if (this.count < GAPS) return false;
      const mean = this.nearMean(this.medianGap());
      if (mean === this.challenger) this.interval = mean;
      this.challenger = mean;
      this.count = this.next = 0;
      return this.interval > 0;
    }
    let better = 0;
    if (this.count >= CHALLENGE_GAPS && this.share(this.interval) < NO_LONGER_FITS) {
      better = this.fitting();
      if (better === 0) {
        const median = this.medianGap();
        if (median < this.interval * PART_OF_A_REFRESH) better = this.nearMean(median);
      }
    }
    if (better === 0 || better === this.interval) {
      this.streak = 0;
      return false;
    }
    this.streak = better === this.challenger ? this.streak + 1 : 1;
    this.challenger = better;
    if (this.streak < CHALLENGE_STREAK) return false;
    this.interval = better;
    this.replaced += 1;
    this.count = this.next = this.streak = 0;
    return true;
  }

  /** The share of the gaps that are a whole number of `interval`s, to within a timestamp's rounding. */
  private share(interval: number): number {
    const tolerance = Math.min(1.5, interval * 0.15);
    let fits = 0;
    for (let index = 0; index < this.count; index++) {
      const gap = this.gaps[index]!, spans = Math.round(gap / interval);
      if (spans >= 1 && Math.abs(gap - spans * interval) <= tolerance) fits += 1;
    }
    return fits / this.count;
  }

  private mean(interval: number): number {
    let sum = 0, spans = 0;
    for (let index = 0; index < this.count; index++) {
      sum += this.gaps[index]!;
      spans += Math.max(1, Math.round(this.gaps[index]! / interval));
    }
    return sum / spans;
  }

  /** The largest known interval the gaps fit, or 0; of neighbours that both fit through rounding, the one nearest their mean. */
  private fitting(): number {
    let largest = 0, best = 0, bestOff = Number.POSITIVE_INFINITY;
    for (const known of KNOWN_INTERVALS_MS) {
      if (largest > 0 && known < largest * 0.85) break;
      if (this.share(known) < FITS) continue;
      if (largest === 0) largest = known;
      const off = Math.abs(this.mean(known) - known) / known;
      if (off < bestOff - 1e-9) { best = known; bestOff = off; }
    }
    return best;
  }

  /** The known interval nearest the gaps' mean over the refreshes they span at about `interval`. */
  private nearMean(interval: number): number {
    const mean = this.mean(interval);
    let nearest = KNOWN_INTERVALS_MS[0]!;
    for (const known of KNOWN_INTERVALS_MS) if (Math.abs(known - mean) < Math.abs(nearest - mean)) nearest = known;
    return nearest;
  }

  private medianGap(): number {
    this.sorted.fill(Number.POSITIVE_INFINITY);
    for (let index = 0; index < this.count; index++) this.sorted[index] = this.gaps[index]!;
    this.sorted.sort();
    return this.sorted[this.count >> 1]!;
  }
}
