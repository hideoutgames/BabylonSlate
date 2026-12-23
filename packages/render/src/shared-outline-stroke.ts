import { ShaderStore } from "@babylonjs/core/Engines/shaderStore";
import { SHARED_OUTLINE_GROUPS, SHARED_OUTLINE_MAX_WIDTH } from "./shared-outline";

/**
 * The shared outline stroke as one GLSL include, the only copy of its maths: the outline composition's own pass
 * (`hapticSharedOutlineCompose`) and the Display Color pass that composites the strokes itself (its `OUTLINE` stage)
 * both include it. `vec4 hapticSharedOutlineStroke(vec2 pixelUV)` returns the stroke over the pixel at `pixelUV`:
 * its style colour and coverage, or zero where no stroke lands, which the composition blends with `ALPHA_COMBINE`.
 * Every group whose `activeGroups` entry is zero, or whose `strokeAreas` rectangle the pixel lies outside, is skipped
 * before any texture is read, and one read of `strokeTiles` skips the rest where no silhouette is near, which is almost
 * everywhere.
 */
export const SHARED_OUTLINE_STROKE_INCLUDE = "hapticSharedOutlineStroke";

/**
 * Pixels a side of the blocks the tile pass (`SHARED_OUTLINE_TILES_SHADER`) marks where a group's mask changes within
 * them or `strokeTileReach` around them. A filtered read mixes the four blocks nearest a pixel, which hold every pixel up
 * to half a block away: all unmarked, the mask is one identity, or none, as far as a stroke is looked for.
 */
export const SHARED_OUTLINE_TILE = 8;
/** How far around its block a tile looks, for strokes up to `width` pixels: one pixel, to join its neighbours, and what a stroke is looked for beyond half a block. */
export const strokeTileReach = (width: number): number => 1 + Math.max(0, Math.max(1, Math.ceil(width)) + 1 - SHARED_OUTLINE_TILE / 2);

/** The uniforms the stroke reads, set each frame by `FrameGraphSharedOutlineTask.bindStroke`. */
export const SHARED_OUTLINE_STROKE_UNIFORMS: readonly string[] = [
  "screenSize", "tableSize", "maximumWidth", "maximumWidths", "reverseDepth", "activeGroups", "strokeAreas", "inverseProjection",
  "depthRange", "distanceFadeEnabled", "tilePixels",
];

/** The samplers the stroke reads: the strict mask's depth, the marked blocks, and each group's identity mask and style table. */
export const SHARED_OUTLINE_STROKE_SAMPLERS: readonly string[] = [
  "strictDepth", "strokeTiles", ...SHARED_OUTLINE_GROUPS.flatMap((group) => [`${group}Mask`, `${group}Style`]),
];

const offsets = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]];
/** How far along a silhouette each edge pixel looks for the ends of its step, in pixels. */
const OUTLINE_RUN = 10;
// Keep one candidate body instead of eight copies of the fade calculation.
// These nearest, non-mipmapped buffers need no implicit texture derivatives.
// Round group bounds up for lower-precision style sampling, retaining the
// original view-wide cap so rounding neither removes nor adds edge pixels.
const candidates = SHARED_OUTLINE_GROUPS.map((group, groupIndex) => {
  const mask = `${group}Mask`, strict = group === "strict";
  const width = (id: string, at: string, depth: string) => strict ? `outlineFadedWidth(${id}, ${at}, ${depth})` : "1.0";
  return `if (near[${groupIndex}] > 0.0) {
    vec3 own = outlineTexel(${mask}, pixel);
    float center = outlineDecode(own);
    // A silhouette lies up to a pixel out from the centre of its outermost pixel, and a stroke's edge covers part of the
    // pixel half a pixel past it. A stroke is at least a pixel wide.
    float reach = max(1.0, min(maximumWidth, ceil(maximumWidths[${groupIndex}]))) + 1.5;
    float best = 1e10;
    float chosen = 1e10;
    vec2 nearest = vec2(0.0);
    vec4 stroke = vec4(0.0);
    bool edge = false;
    // How many of the four pixels beside this one hold another shape than it does.
    int enclosing = 0;${strict ? `
    // This pixel's own depth, read at its first candidate: once per pixel, and not at all where no neighbour differs.
    float destinationDepth = 0.0;
    bool destinationRead = false;` : ""}
    for (int radius = 1; radius <= ${SHARED_OUTLINE_MAX_WIDTH + 1}; ++radius) {
      if (float(radius) >= reach) break;
      for (int direction = 0; direction < 8; ++direction) {
        vec2 delta = outlineOffsets[direction] * float(radius);
        // Almost every sample finds this pixel's own shape or none: told by its texel, before anything is decoded.
        vec3 texel = outlineTexel(${mask}, pixel + delta);
        if (texel == own) continue;
        if (radius == 1) { edge = true; if (direction < 4) enclosing++; }
        if (texel == vec3(0.0)) continue;
        float id = outlineDecode(texel);
        vec4 style = texture2DLodEXT(${group}Style, idUV(id), 0.0);
        float distance = length(delta);
        float width = max(style.a, 1.0);
        if (distance > width + 1.75) continue;${strict ? `
        float candidateDepth = outlineDepth(pixel + delta);
        if (!destinationRead) { destinationDepth = outlineDepth(pixel); destinationRead = true; }
        if (!outlineOver(pixel, delta, destinationDepth, candidateDepth, center == 0.0)) continue;` : ""}
        float kept = ${width("id", "pixel + delta", "candidateDepth")};
        float score = distance / max(style.a * kept, 1e-4);
        if (kept > 0.0 && (score < best || (score == best && id < chosen))) {
          stroke = vec4(style.rgb, width * kept); best = score; chosen = id; nearest = delta;
        }
      }
    }
    // One pixel enclosed by shapes is a hole no line can draw: mostly one a multisampled scene depth hid from the mask.
    if (center == 0.0 && enclosing == 4) { best = 1e10; stroke = vec4(0.0); }
    // The first pixel outside is covered whole, also where the silhouette passes through it: what shows there beside the
    // stroke is the background, not the shape.
    if (best < 1e9) stroke.a = outlineCoverage(max(outlineDistance(${mask}, pixel, chosen, nearest, reach, ${strict ? "true, destinationDepth, center == 0.0" : "false, 0.0, false"}), 0.5), stroke.a);
    // A silhouette that falls short of its own outermost pixels has its stroke run over them.
    if (edge && center > 0.0 && stroke.a < 0.5) {
      vec4 style = texture2DLodEXT(${group}Style, idUV(center), 0.0);${strict ? `
      if (!destinationRead) destinationDepth = outlineDepth(pixel);` : ""}
      float longest = 0.0;
      float inside = -1.0;
      for (int direction = 0; direction < 4; ++direction) {
        vec2 outward = outlineOffsets[direction];
        float beside = outlineId(${mask}, pixel + outward);
        if (beside == center) continue;${strict ? `
        if (!outlineOver(pixel + outward, -outward, outlineDepth(pixel + outward), destinationDepth, beside == 0.0)) continue;` : `
        if (beside > 0.0) continue;`}
        vec3 course = outlineCourse(${mask}, pixel + outward, -outward, center);
        if (course.z > longest) { longest = course.z; inside = -(0.5 + course.x) * course.y; }
      }
      float coverage = outlineCoverage(inside, max(style.a, 1.0) * ${width("center", "pixel", "destinationDepth")});
      if (coverage > stroke.a) stroke = vec4(style.rgb, coverage);
    }
    // Over the groups before it: a partly covered pixel keeps their stroke beneath.
    if (stroke.a > 0.0) {
      float beneath = result.a * (1.0 - stroke.a);
      result = vec4((stroke.rgb * stroke.a + result.rgb * beneath) / (stroke.a + beneath), stroke.a + beneath);
    }
  }`;
}).join("\n  ");

/**
 * The mask holds whole pixels, so a slanting silhouette is a staircase in it. Each edge pixel looks along its step for
 * the ends (`outlineCourse`) and takes the line through the middles of the steps there as the silhouette, as
 * morphological anti-aliasing does; the stroke then covers what share of the pixel lies within its width of that line.
 * An upright or level silhouette has no steps: its stroke stays whole pixels, as sharp as the mask.
 */
ShaderStore.IncludesShadersStore[SHARED_OUTLINE_STROKE_INCLUDE] = `
uniform vec2 screenSize;
uniform vec2 tableSize;
uniform float maximumWidth;
uniform vec3 maximumWidths;
uniform float distanceFadeEnabled;
uniform float reverseDepth;
uniform vec3 activeGroups;
// The pixels each group's strokes can be on: its members' bounds and the stroke around them (min x, min y, max x, max y).
uniform vec4 strokeAreas[${SHARED_OUTLINE_GROUPS.length}];
// Each group's blocks with a silhouette in or beside them, and the pixels all of them cover (\`SHARED_OUTLINE_TILE\`).
uniform sampler2D strokeTiles;
uniform vec2 tilePixels;
uniform mat4 inverseProjection;
uniform vec2 depthRange;
uniform sampler2D strictDepth;
${SHARED_OUTLINE_GROUPS.map((group) => `uniform sampler2D ${group}Mask; uniform sampler2D ${group}Style;`).join("\n")}
const vec2 outlineOffsets[8] = vec2[8](${offsets.map(([x, y]) => `vec2(${x}.0, ${y}.0)`).join(", ")});
bool outlineWithin(vec2 pixel, vec4 area) { return all(greaterThanEqual(pixel, area.xy)) && all(lessThanEqual(pixel, area.zw)); }
vec2 idUV(float id) { return (vec2(mod(id, tableSize.x), floor(id / tableSize.x)) + 0.5) / tableSize; }
// The identity a mask holds at a pixel (its centre, in pixels), as stored and as a number.
vec3 outlineTexel(sampler2D mask, vec2 pixel) { return texture2DLodEXT(mask, pixel / screenSize, 0.0).rgb; }
float outlineDecode(vec3 texel) { return dot(floor(texel * 255.0 + 0.5), vec3(1.0, 256.0, 65536.0)); }
float outlineId(sampler2D mask, vec2 pixel) { return outlineDecode(outlineTexel(mask, pixel)); }
// The strict mask's depth at a pixel, and whether \`depth\` lies no farther than \`other\`.
float outlineDepth(vec2 pixel) { return texture2DLodEXT(strictDepth, pixel / screenSize, 0.0).r; }
bool outlineInFront(float depth, float other) { return reverseDepth > 0.5 ? depth >= other : depth <= other; }
// Whether a shape met \`delta\` from \`pixel\`, at depth \`shape\`, lies in front of what the pixel shows at \`depth\`. With \`ground\`
// (the pixel shows no outlined shape) also where it stands on that: a floor's next pixel can be nearer than the foot of
// what stands there, which still rises in front of the floor's own course. Depths are linear over the screen on a plane.
bool outlineOver(vec2 pixel, vec2 delta, float depth, float shape, bool ground) {
  return outlineInFront(shape, depth) || (ground && outlineInFront(shape, 2.0 * depth - outlineDepth(pixel - delta)));
}
// The share of a strict outline's width left at a camera distance (its Outline Distance Fade).
float outlineFadedWidth(float id, vec2 pixel, float depth) {
  if (distanceFadeEnabled < 0.5) return 1.0;
  vec4 fade = texture2DLodEXT(strictStyle, idUV(id) + vec2(0.0, 0.5), 0.0);
  if (fade.x < 0.5) return 1.0;
  vec4 position = inverseProjection * vec4(pixel / screenSize * 2.0 - 1.0, depth * depthRange.x + depthRange.y, 1.0);
  return 1.0 - smoothstep(fade.y, fade.z, length(position.xyz) / max(abs(position.w), 1e-8));
}
// Where the silhouette of \`id\` runs between the pixel at \`at\`, just outside it, and the one \`inward\` of it: x how far
// out from the middle between them, up to half a pixel, y the cosine of its slope, z how many pixels it runs along them.
vec3 outlineCourse(sampler2D mask, vec2 at, vec2 inward, float id) {
  vec2 ends = vec2(${OUTLINE_RUN}.5);
  vec2 steps = vec2(0.0);
  for (int side = 0; side < 2; ++side) {
    vec2 along = side == 0 ? -inward.yx : inward.yx;
    for (int i = 1; i <= ${OUTLINE_RUN}; ++i) {
      vec2 beside = at + along * float(i);
      // The shape goes on beneath this row until it steps out into it, or in from the one beneath.
      bool raised = outlineId(mask, beside) == id;
      if (!raised && outlineId(mask, beside + inward) == id) continue;
      // By one pixel, the step of a slanting edge; by more, a corner, up to which the edge runs level.
      bool corner = (outlineId(mask, raised ? beside - inward : beside + 2.0 * inward) == id) == raised;
      float rise = corner ? 0.0 : raised ? 0.5 : -0.5;
      if (side == 0) { ends.x = float(i) - 0.5; steps.x = rise; } else { ends.y = float(i) - 0.5; steps.y = rise; }
      break;
    }
  }
  float run = ends.x + ends.y;
  float slope = abs(steps.y - steps.x) / run;
  float offset = mix(steps.x, steps.y, ends.x / run);
  // Steps the same way at both ends: a crest or a hollow, level in its middle.
  if (steps.x * steps.y > 0.0) { slope = 1.0 / run; offset = steps.x * (1.0 - 2.0 * min(ends.x, ends.y) / run); }
  return vec3(offset, inversesqrt(1.0 + slope * slope), run);
}
// How far \`pixel\` lies from the silhouette of \`id\`, met \`met\` away in one of the eight directions: across the axis its
// silhouette runs longest along, or from the corner of its nearest pixel where neither axis meets the shape. With
// \`ordered\`, only where the shape lies over what this pixel shows at \`depth\` (\`outlineOver\`).
float outlineDistance(sampler2D mask, vec2 pixel, float id, vec2 met, float reach, bool ordered, float depth, bool ground) {
  float distance = 0.0;
  float longest = 0.0;
  for (int direction = 0; direction < 4; ++direction) {
    vec2 inward = outlineOffsets[direction];
    // A slope at 45 degrees lies farther along an axis than across itself.
    for (int row = 1; row <= ${Math.ceil((SHARED_OUTLINE_MAX_WIDTH + 1.5) * Math.SQRT2)}; ++row) {
      if (float(row) >= reach * ${Math.SQRT2.toFixed(4)}) break;
      if (outlineId(mask, pixel + inward * float(row)) != id) continue;
      if (ordered && !outlineOver(pixel, inward * float(row), depth, outlineDepth(pixel + inward * float(row)), ground)) break;
      vec3 course = outlineCourse(mask, pixel + inward * float(row - 1), inward, id);
      float across = (float(row) - 0.5 - course.x) * course.y;
      if (course.z > longest || (course.z == longest && across < distance)) { longest = course.z; distance = across; }
      break;
    }
  }
  if (longest > 0.0) return distance;
  // Back from where the diagonal met the shape to its pixel nearest this one.
  vec2 back = sign(met);
  for (int i = 0; i < ${SHARED_OUTLINE_MAX_WIDTH * 2}; ++i) {
    if (abs(met.x) > 1.0 && outlineId(mask, pixel + met - vec2(back.x, 0.0)) == id) met.x -= back.x;
    else if (abs(met.y) > 1.0 && outlineId(mask, pixel + met - vec2(0.0, back.y)) == id) met.y -= back.y;
    else break;
  }
  return length(max(abs(met) - 0.5, vec2(0.0)));
}
// The share of a pixel that lies within \`width\` outside a silhouette \`distance\` from its centre.
float outlineCoverage(float distance, float width) {
  return max(min(distance + 0.5, width) - max(distance - 0.5, 0.0), 0.0);
}
vec4 ${SHARED_OUTLINE_STROKE_INCLUDE}(vec2 pixelUV) {
  vec4 result = vec4(0.0);
  vec2 pixel = pixelUV * screenSize;
  vec3 near = activeGroups * vec3(${SHARED_OUTLINE_GROUPS.map((_, index) => `outlineWithin(pixel, strokeAreas[${index}])`).join(", ")});
  if (near == vec3(0.0)) return result;
  near *= texture2DLodEXT(strokeTiles, pixel / tilePixels, 0.0).rgb;
  ${candidates}
  return result;
}
`;
