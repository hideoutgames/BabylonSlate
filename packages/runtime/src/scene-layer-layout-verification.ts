/**
 * Whole-tree checks of Scene Layer layouts made in part. `SceneLayerLayout` lays out again only what a write changes of
 * a tree (`KeptOverlayLayout.update`). While verification is on, each such update is followed by a whole layout of its
 * tree, which must leave every entry and laid-out actor equal. Nothing laid out changes.
 */

/** What the checks found: updates checked, those that differed and the first differences. */
export type LayoutUpdateVerification = { checks: number; mismatches: number; samples: string[] };

/** Differences kept; later ones are only counted. */
const SAMPLES = 8;

let verifying = false;
const totals: LayoutUpdateVerification = { checks: 0, mismatches: 0, samples: [] };

/** Debugging aid: every Scene Layer layout made in part from now on is compared with a whole one. */
export function verifyLayoutUpdates(enabled: boolean): void {
  verifying = enabled;
}

export function verifyingLayoutUpdates(): boolean {
  return verifying;
}

/** Counts one check: what differed, or null. */
export function noteLayoutUpdateCheck(difference: string | null): void {
  totals.checks += 1;
  if (difference === null) return;
  totals.mismatches += 1;
  if (totals.samples.length < SAMPLES) totals.samples.push(difference);
}

/** Checks since the last reset (test teardown asserts no mismatch). */
export function layoutUpdateVerification(): Readonly<LayoutUpdateVerification> {
  return totals;
}

export function resetLayoutUpdateVerification(): void {
  totals.checks = 0;
  totals.mismatches = 0;
  totals.samples.length = 0;
}
