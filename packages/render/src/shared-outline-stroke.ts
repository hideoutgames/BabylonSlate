import { ShaderStore } from "@babylonjs/core/Engines/shaderStore";
import { SHARED_OUTLINE_GROUPS, SHARED_OUTLINE_MAX_WIDTH } from "./shared-outline";

/**
 * The shared outline stroke as one GLSL include, the only copy of its maths: the outline composition's own pass
 * (`hapticSharedOutlineCompose`) and the Display Color pass that composites the strokes itself (its `OUTLINE` stage)
 * both include it. `vec4 hapticSharedOutlineStroke(vec2 pixelUV)` returns the stroke over the pixel at `pixelUV`:
 * its style colour and coverage, or zero where no stroke lands, which the composition blends with `ALPHA_COMBINE`.
 * Every group whose `activeGroups` entry is zero is skipped before any of its textures is read.
 */
export const SHARED_OUTLINE_STROKE_INCLUDE = "hapticSharedOutlineStroke";

/** The uniforms the stroke reads, set each frame by `FrameGraphSharedOutlineTask.bindStroke`. */
export const SHARED_OUTLINE_STROKE_UNIFORMS: readonly string[] = [
  "screenSize", "tableSize", "maximumWidth", "maximumWidths", "reverseDepth", "activeGroups", "inverseProjection",
  "depthRange", "distanceFadeEnabled",
];

/** The samplers the stroke reads: the strict mask's depth, and each group's identity mask and style table. */
export const SHARED_OUTLINE_STROKE_SAMPLERS: readonly string[] = [
  "strictDepth", ...SHARED_OUTLINE_GROUPS.flatMap((group) => [`${group}Mask`, `${group}Style`]),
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
  return `if (activeGroups[${groupIndex}] > 0.5) {
    float center = outlineId(${mask}, pixel);
    // A silhouette lies up to a pixel out from the centre of its outermost pixel, and a stroke's edge covers part of the
    // pixel half a pixel past it. A stroke is at least a pixel wide.
    float reach = max(1.0, min(maximumWidth, ceil(maximumWidths[${groupIndex}]))) + 1.5;
    float best = 1e10;
    float chosen = 1e10;
    vec2 nearest = vec2(0.0);
    vec4 stroke = vec4(0.0);
    bool edge = false;${strict ? `
    // This pixel's own depth, read at its first candidate: once per pixel, and not at all where no neighbour differs.
    float destinationDepth = 0.0;
    bool destinationRead = false;` : ""}
    for (int radius = 1; radius <= ${SHARED_OUTLINE_MAX_WIDTH + 1}; ++radius) {
      if (float(radius) >= reach) break;
      for (int direction = 0; direction < 8; ++direction) {
        vec2 delta = outlineOffsets[direction] * float(radius);
        float id = outlineId(${mask}, pixel + delta);
        if (radius == 1 && id != center) edge = true;
        if (id > 0.0 && id != center) {
          vec4 style = texture2DLodEXT(${group}Style, idUV(id), 0.0);
          float distance = length(delta);
          float width = max(style.a, 1.0);
          if (distance > width + 1.75) continue;${strict ? `
          float candidateDepth = texture2DLodEXT(strictDepth, (pixel + delta) / screenSize, 0.0).r;
          if (!destinationRead) { destinationDepth = texture2DLodEXT(strictDepth, pixelUV, 0.0).r; destinationRead = true; }
          if (reverseDepth > 0.5 ? candidateDepth < destinationDepth : candidateDepth > destinationDepth) continue;` : ""}
          float kept = ${width("id", "pixel + delta", "candidateDepth")};
          float score = distance / max(style.a * kept, 1e-4);
          if (kept > 0.0 && (score < best || (score == best && id < chosen))) {
            stroke = vec4(style.rgb, width * kept); best = score; chosen = id; nearest = delta;
          }
        }
      }
    }
    if (best < 1e9) stroke.a = outlineCoverage(outlineDistance(${mask}, pixel, chosen, nearest, reach), stroke.a);
    // A silhouette that falls short of its own outermost pixels has its stroke run over them.
    if (edge && center > 0.0 && stroke.a < 0.5) {
      vec4 style = texture2DLodEXT(${group}Style, idUV(center), 0.0);${strict ? `
      if (!destinationRead) destinationDepth = texture2DLodEXT(strictDepth, pixelUV, 0.0).r;` : ""}
      float straightest = 0.0;
      float inside = -1.0;
      for (int direction = 0; direction < 4; ++direction) {
        vec2 outward = outlineOffsets[direction];
        float beside = outlineId(${mask}, pixel + outward);
        if (beside == center) continue;${strict ? `
        float besideDepth = texture2DLodEXT(strictDepth, (pixel + outward) / screenSize, 0.0).r;
        if (reverseDepth > 0.5 ? besideDepth >= destinationDepth : besideDepth <= destinationDepth) continue;` : `
        if (beside > 0.0) continue;`}
        vec2 course = outlineCourse(${mask}, pixel + outward, -outward, center);
        if (course.y > straightest) { straightest = course.y; inside = -(0.5 + course.x) * course.y; }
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
uniform mat4 inverseProjection;
uniform vec2 depthRange;
uniform sampler2D strictDepth;
${SHARED_OUTLINE_GROUPS.map((group) => `uniform sampler2D ${group}Mask; uniform sampler2D ${group}Style;`).join("\n")}
const vec2 outlineOffsets[8] = vec2[8](${offsets.map(([x, y]) => `vec2(${x}.0, ${y}.0)`).join(", ")});
vec2 idUV(float id) { return (vec2(mod(id, tableSize.x), floor(id / tableSize.x)) + 0.5) / tableSize; }
// The identity a mask holds at a pixel (its centre, in pixels).
float outlineId(sampler2D mask, vec2 pixel) {
  return dot(floor(texture2DLodEXT(mask, pixel / screenSize, 0.0).rgb * 255.0 + 0.5), vec3(1.0, 256.0, 65536.0));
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
// out from the middle between them, up to half a pixel, y the cosine of its slope.
vec2 outlineCourse(sampler2D mask, vec2 at, vec2 inward, float id) {
  vec2 ends = vec2(${OUTLINE_RUN}.5);
  vec2 steps = vec2(0.0);
  for (int side = 0; side < 2; ++side) {
    vec2 along = side == 0 ? -inward.yx : inward.yx;
    for (int i = 1; i <= ${OUTLINE_RUN}; ++i) {
      vec2 beside = at + along * float(i);
      // The shape steps out into this row, or in from the one beneath it.
      float rise = outlineId(mask, beside) == id ? 0.5 : outlineId(mask, beside + inward) != id ? -0.5 : 0.0;
      if (rise == 0.0) continue;
      if (side == 0) { ends.x = float(i) - 0.5; steps.x = rise; } else { ends.y = float(i) - 0.5; steps.y = rise; }
      break;
    }
  }
  float run = ends.x + ends.y;
  float slope = abs(steps.y - steps.x) / run;
  float offset = mix(steps.x, steps.y, ends.x / run);
  // Steps the same way at both ends: a crest or a hollow, level in its middle.
  if (steps.x * steps.y > 0.0) { slope = 1.0 / run; offset = steps.x * (1.0 - 2.0 * min(ends.x, ends.y) / run); }
  return vec2(offset, inversesqrt(1.0 + slope * slope));
}
// How far \`pixel\` lies from the silhouette of \`id\`, whose nearest pixel is \`nearest\` away: along the axis its silhouette
// runs straightest across, or from the corner of that pixel where neither axis meets the shape.
float outlineDistance(sampler2D mask, vec2 pixel, float id, vec2 nearest, float reach) {
  float distance = length(max(abs(nearest) - 0.5, vec2(0.0)));
  float straightest = 0.0;
  for (int direction = 0; direction < 4; ++direction) {
    vec2 inward = outlineOffsets[direction];
    for (int row = 1; row <= ${SHARED_OUTLINE_MAX_WIDTH + 1}; ++row) {
      if (float(row) >= reach) break;
      if (outlineId(mask, pixel + inward * float(row)) != id) continue;
      vec2 course = outlineCourse(mask, pixel + inward * float(row - 1), inward, id);
      float across = (float(row) - 0.5 - course.x) * course.y;
      if (course.y > straightest + 0.01 || (course.y > straightest - 0.01 && across < distance)) {
        straightest = max(straightest, course.y);
        distance = across;
      }
      break;
    }
  }
  return distance;
}
// The share of a pixel that lies within \`width\` outside a silhouette \`distance\` from its centre.
float outlineCoverage(float distance, float width) {
  return clamp(distance + 0.5, 0.0, 1.0) * clamp(width - distance + 0.5, 0.0, 1.0);
}
vec4 ${SHARED_OUTLINE_STROKE_INCLUDE}(vec2 pixelUV) {
  vec4 result = vec4(0.0);
  vec2 pixel = pixelUV * screenSize;
  ${candidates}
  return result;
}
`;
