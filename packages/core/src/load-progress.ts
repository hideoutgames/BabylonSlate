/**
 * Reports a load's progress (0 to 1) only as it rises, and at most once per percent. A count whose total grows while it
 * runs (Fonts a document names, shaders a pass asks for) would otherwise step back, and each file or shader would cross
 * to the game as a message of its own.
 */
export function risingProgress(report: (progress: number) => void): (progress: number) => void {
  let reported = 0;
  return (progress) => {
    const next = Math.min(1, progress);
    // Sums of hundredths fall just short of the next one. A NaN fails the comparison.
    if (!(next - reported >= 0.01 - 1e-9)) return;
    reported = next;
    report(next);
  };
}

/** The part of a source load its files take (read from storage or the network); preparing them for drawing takes the rest. */
const SOURCE_FILES_PART = 0.7;

/** A source load's progress while its files arrive. */
export function sourceFilesProgress(fraction: number): number {
  return SOURCE_FILES_PART * Math.min(1, Math.max(0, fraction));
}

/** A source load's progress while its files, all here, are prepared (textures uploaded, Materials built, Models read). It is 1 only once the load completes. */
export function sourcePreparationProgress(fraction: number): number {
  return Math.min(0.99, SOURCE_FILES_PART + (1 - SOURCE_FILES_PART) * Math.min(1, Math.max(0, fraction)));
}
