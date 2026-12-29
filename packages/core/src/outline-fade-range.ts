/**
 * Moves the end of `settings`' outline fade past its start, in place, and returns `settings`. Cel Shading and Pixel Art
 * run it after a Scene's settings are laid over the project's, so the pair is valid without a key in the sparse overrides.
 */
export function resolveOutlineFadeRange<T extends { outlineFadeStart: number; outlineFadeEnd: number }>(settings: T): T {
  // At large distances a 0.01 range can collapse to equal float32 shader endpoints.
  // Keep at least one representable step, including at the cap.
  const step = 2 ** (Math.floor(Math.log2(Math.max(1, Math.fround(settings.outlineFadeStart)))) - 23);
  settings.outlineFadeEnd = Math.max(settings.outlineFadeEnd, settings.outlineFadeStart + Math.max(0.01, step));
  return settings;
}
