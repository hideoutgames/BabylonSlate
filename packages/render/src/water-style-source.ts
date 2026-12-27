/**
 * GLSL-shaped source of the water styles: the realistic styles' sparkles. Every shape is cut from the one water pattern (`water-pattern.ts`) or worked out in place.
 */
/** The realistic Water Style's terms (`WaterStyleLight`): (sky lift, sky kept below the horizon, glint, sparkle). */
export const STYLE_UNIFORM = "hapticWaterNodeStyle";

/**
 * `swnOctave(m, mx, my, tiles, away, soft)`: the pattern at a tile size that doubles with the eye's distance (`away`,
 * metres), so its shapes keep about one size on screen instead of shrinking into noise: one read, or two faded over between
 * sizes. It is read no finer than `soft` of a tile: a line thinner than a texel would break into beads.
 */
export function octaveHelper(): string {
  return `
vec4 swnOctave(vec2 m, vec2 mx, vec2 my, float tiles, float away, float soft) {
  float level = max(log2(max(away, 0.01) * 0.09), 0.0);
  float at = tiles * exp2(-floor(level));
  mx.x += soft / at;
  my.y += soft / at;
  float next = smoothstep(0.35, 0.65, fract(level));
  if (next <= 0.0) { return swnPattern(m, mx, my, at); }
  vec4 far = swnPattern(m, mx, my, at * 0.5);
  if (next >= 1.0) { return far; }
  return mix(swnPattern(m, mx, my, at), far, next);
}
`;
}

/**
 * Sparkles of the sun on water: `swnSparkle(m, away, toSun, t)` at `m` metres, `toSun` the cosine between the reflected ray
 * and the sun: bright points where two drifting reads of the pattern both peak, in a wide path under the sun. Nothing is
 * read outside the path.
 */
export function sparkleHelper(): string {
  return `
float swnSparkle(vec2 m, float away, float toSun, float t) {
  float path = smoothstep(0.62, 0.97, toSun);
  vec2 mx = dFdx(m), my = dFdy(m);
  if (path <= 0.0) { return 0.0; }
  float a = swnOctave(m + vec2(0.11, 0.07) * t, mx, my, 1.3, away, 0.0).r;
  float b = swnOctave(vec2(m.y, -m.x) + vec2(-0.09, 0.13) * t, vec2(mx.y, -mx.x), vec2(my.y, -my.x), 1.9, away, 0.0).r;
  float cut = mix(0.88, 0.6, path);
  return smoothstep(cut, cut + 0.1, a * b) * path * 5.0;
}
`;
}
