import { ShaderStore } from "@babylonjs/core/Engines/shaderStore";
import "@babylonjs/core/Shaders/postprocess.vertex";

/** A game pixel of a Pixel Art picture from the block of world samples it covers (`FrameGraphPixelArtResolveTask`). */
export const PIXEL_ART_RESOLVE_SHADER = "hapticPixelArtResolve";
/** Hard outlines in whole game pixels over the resolved picture (`FrameGraphPixelArtOutlineTask`). */
export const PIXEL_ART_OUTLINE_SHADER = "hapticPixelArtOutline";
/** The picture enlarged by a whole number onto the view's output (`FrameGraphPixelArtPresentTask`). */
export const PIXEL_ART_PRESENT_SHADER = "hapticPixelArtPresent";

/**
 * How the resolve chooses, for its measurements (`pixel-art-shimmer-proof.ts`): the picture a game draws is `final`.
 * - `oneSample`: the sample at the block's centre, as a picture drawn at the game's size would hold.
 * - `average`: the mean of the block, steady and soft.
 * - `voteOnly`: the color most of the block's samples hold, whatever surface they lie on, with no memory.
 * - `sample<n>`: the block's nth sample, row by row from its first, to read every sample a pixel was chosen from.
 */
export type PixelArtResolveMode = "final" | "oneSample" | "average" | "voteOnly" | `sample${number}`;

/** The defines of a resolve at `samples` a side of a game pixel, for a picture fixed to the world or to the screen. */
export function pixelArtResolveDefines(samples: number, mode: PixelArtResolveMode = "final", world = false): string {
  const centre = (samples >> 1) * samples + (samples >> 1);
  const one = mode === "oneSample" ? centre : mode.startsWith("sample") ? Math.min(samples * samples - 1, Math.max(0, Number(mode.slice(6)) || 0)) : -1;
  const choice = one >= 0 ? `#define PIXEL_ART_ONE_SAMPLE ${one}\n` : mode === "average" ? "#define PIXEL_ART_AVERAGE\n"
    : mode === "voteOnly" ? "#define PIXEL_ART_VOTE_ONLY\n" : "";
  return `#define PIXEL_ART_SAMPLES ${samples}\n${choice}${world ? "#define PIXEL_ART_WORLD\n" : ""}`;
}

/** The widest line the outline looks for, in game pixels (`PIXEL_ART_LIMITS.outlineWidth`). */
export const PIXEL_ART_OUTLINE_REACH = 4;

/**
 * The 25 samples within a game pixel of a block's middle, for a surface the block itself does not show
 * (`PIXEL_ART_WORLD`). Alpha names one as `AROUND` and its place among them, past every sample of a block.
 */
const AROUND = `
#ifdef PIXEL_ART_WORLD
const int AROUND = 16;
ivec2 pixelArtAround(vec2 middle, int index) {
  return ivec2(floor(middle + 0.25)) + (ivec2(index - (index / 5) * 5, index / 5) - 2) * ((PIXEL_ART_SAMPLES + 1) / 2);
}
#endif
`;

/**
 * The resolve. A block of N by N samples becomes one game pixel:
 *
 * 1. Surface. Depth-buffer values are linear over the screen for a plane, so each sample has a plane of its own (its
 *    depth and the slope to its neighbours) and counts the samples that lie on it, within a slope's worth of slack and
 *    a share of the distance. The plane with the most samples is the block's surface; what lies behind a plane counts
 *    for it by `memory.w`, so of two surfaces that cover about as much the nearer one shows.
 * 2. Color. Only the surface's samples vote. A sample's group is every sample of its plane with its color, with a soft
 *    edge (`vote.xy`), and the group's color is their weighted mean: a gradient gives one calm color and a flat color
 *    stays exactly itself. The largest group wins.
 * 3. No majority. Where a surface's largest group holds less than `vote.w` of it, every group of that surface fades
 *    towards the surface's mean, reaching it at `vote.z`: a distant texture, where every sample is another texel, is
 *    drawn as its average instead of boiling. The fade is the surface's, not a group's, so two colors that share a
 *    block about evenly both stay themselves.
 * 4. Memory. The last picture's color for this game pixel wins against the largest group where a group that nearly
 *    ties (`memory.yz`) could draw that color now: it lies within `memory.x` of the line from the group's mean to its
 *    surface's, on which everything the group draws lies. What is drawn is always this frame's group, never the
 *    remembered color, so nothing ghosts and a cut needs no reset. Each frame's choice is the largest of the groups
 *    that match the last picture, which include the last choice: an unchanged view can only move to a larger group
 *    and stops within a few frames, after which every frame repeats the last one exactly.
 *
 * Alpha holds which sample of the block stood for the choice (`index / 255`), for the outline to read its object from.
 *
 * Fixed to the world (`PIXEL_ART_WORLD`), a pixel's block is the one around its anchor (`pixel-art-world-shaders.ts`),
 * the anchor's surface is the block's, and what it remembers is the pixel that showed the same point in the last
 * picture. That memory is of one thing, so it may hold longer.
 * An anchor often lies exactly between two samples or two screen pixels (a character the camera follows stands in the
 * middle of the picture), so every place read or drawn from one is rounded a quarter off the tie.
 */
const RESOLVE = `
varying vec2 vUV;
uniform sampler2D textureSampler;
uniform sampler2D depthSampler;
uniform sampler2D historySampler;
// x: 1 where a nearer surface has the larger depth, y: tolerance as a share of the distance, z: as a depth, w: in slopes.
uniform vec4 depthTolerance;
// x, y: color distances a group's weight falls from 1 to 0 between; z, w: shares of a surface a group fades to the mean between.
uniform vec4 vote;
// x: color distance the last picture matches within, y: samples a surface may trail by, z: share of a surface a group may trail by, w: weight of what lies behind a surface.
uniform vec4 memory;
#ifdef PIXEL_ART_WORLD
uniform sampler2D anchorSampler;
#endif
${AROUND}
#define N PIXEL_ART_SAMPLES
const int COUNT = N * N;
const int WINDOW = N + 2;
const int CENTRE = (N / 2) * N + N / 2;

float pixelArtDepth(ivec2 at, ivec2 limit) { return texelFetch(depthSampler, clamp(at, ivec2(0), limit), 0).r; }
// The slope on the side of a sample that changes least: the side that does not cross a step.
float pixelArtSlope(float before, float here, float after) {
  float low = here - before, high = after - here;
  return abs(low) < abs(high) ? low : high;
}
float pixelArtWeight(vec3 a, vec3 b) {
  vec3 off = a - b;
  return 1.0 - smoothstep(vote.x * vote.x, vote.y * vote.y, dot(off, off));
}

void main(void) {
#ifdef PIXEL_ART_WORLD
  vec4 anchor = texelFetch(anchorSampler, ivec2(gl_FragCoord.xy), 0);
  vec2 middle = (floor(gl_FragCoord.xy) + 0.5 + anchor.xy) * float(N);
  ivec2 first = clamp(ivec2(floor(middle - float(N) * 0.5 + 0.75)), ivec2(0), textureSize(depthSampler, 0) - N);
#else
  ivec2 first = ivec2(gl_FragCoord.xy) * N;
#endif
  vec3 color[COUNT];
  for (int y = 0; y < N; ++y) for (int x = 0; x < N; ++x) color[y * N + x] = texelFetch(textureSampler, first + ivec2(x, y), 0).rgb;
#if defined(PIXEL_ART_ONE_SAMPLE)
  gl_FragColor = vec4(color[PIXEL_ART_ONE_SAMPLE], float(PIXEL_ART_ONE_SAMPLE) / 255.0);
#elif defined(PIXEL_ART_AVERAGE)
  vec3 sum = vec3(0.0);
  for (int i = 0; i < COUNT; ++i) sum += color[i];
  gl_FragColor = vec4(sum / float(COUNT), float(CENTRE) / 255.0);
#elif defined(PIXEL_ART_VOTE_ONLY)
  int most = 0;
  int chosen = 0;
  for (int i = 0; i < COUNT; ++i) {
    int like = 0;
    for (int j = 0; j < COUNT; ++j) { vec3 off = color[j] - color[i]; if (dot(off, off) < 0.003) like++; }
    if (like > most) { most = like; chosen = i; }
  }
  gl_FragColor = vec4(color[chosen], float(chosen) / 255.0);
#else
  ivec2 limit = textureSize(depthSampler, 0) - 1;
  float window[WINDOW * WINDOW];
  for (int y = 0; y < WINDOW; ++y) for (int x = 0; x < WINDOW; ++x) window[y * WINDOW + x] = pixelArtDepth(first + ivec2(x - 1, y - 1), limit);
  float depth[COUNT];
  vec2 slope[COUNT];
  float slack[COUNT];
  for (int y = 0; y < N; ++y) for (int x = 0; x < N; ++x) {
    int i = y * N + x, at = (y + 1) * WINDOW + x + 1;
    depth[i] = window[at];
    slope[i] = vec2(pixelArtSlope(window[at - 1], window[at], window[at + 1]), pixelArtSlope(window[at - WINDOW], window[at], window[at + WINDOW]));
    slack[i] = depthTolerance.w * (abs(slope[i].x) + abs(slope[i].y))
      + depthTolerance.y * (depthTolerance.x > 0.5 ? depth[i] : 1.0 - depth[i]) + depthTolerance.z;
  }
  // One surface of one color, as most of a picture is: nothing to choose between.
  bool plain = true;
  vec3 total = color[0];
  for (int j = 1; j < COUNT; ++j) {
    vec3 off = color[j] - color[0];
    vec2 step = vec2(float(j - (j / N) * N), float(j / N));
    plain = plain && dot(off, off) <= vote.x * vote.x && abs(depth[j] - depth[0] - dot(slope[0], step)) <= slack[0];
    total += color[j];
  }
#ifdef PIXEL_ART_WORLD
  // Unless it is not the anchor's.
  plain = plain && abs(anchor.z - depth[CENTRE]) <= 4.0 * slack[CENTRE];
#endif
  if (plain) {
    gl_FragColor = vec4(total / float(COUNT), float(CENTRE) / 255.0);
    return;
  }
  float nearer = depthTolerance.x > 0.5 ? -1.0 : 1.0;
  float support[COUNT];
  float score[COUNT];
  float alike[COUNT];
  vec3 mean[COUNT];
  vec3 whole[COUNT];
  int members[COUNT];
  for (int i = 0; i < COUNT; ++i) {
    vec2 here = vec2(float(i - (i / N) * N), float(i / N));
    float on = 0.0, behind = 0.0, like = 0.0;
    vec3 surface = vec3(0.0), group = vec3(0.0);
    int mask = 0;
    for (int j = 0; j < COUNT; ++j) {
      vec2 step = vec2(float(j - (j / N) * N), float(j / N)) - here;
      float off = depth[j] - depth[i] - dot(slope[i], step);
      if (abs(off) <= slack[i]) {
        float weight = pixelArtWeight(color[i], color[j]);
        mask |= 1 << j;
        on += 1.0;
        surface += color[j];
        like += weight;
        group += weight * color[j];
      } else if (off * nearer > 0.0) behind += 1.0;
    }
    support[i] = on;
    score[i] = on + memory.w * behind;
    alike[i] = like;
    members[i] = mask;
    mean[i] = group / like;
    whole[i] = surface / on;
  }
#ifdef PIXEL_ART_WORLD
  // The surface the anchor lies on shows, however little of the block it covers.
  int own = 0;
  float closest = 1e9;
  for (int i = 0; i < COUNT; ++i) {
    // By depth alone: a plane through a sample on an edge can pass anywhere.
    float off = abs(anchor.z - depth[i]);
    if (off < closest) { closest = off; own = i; }
  }
  if (closest > 4.0 * slack[own]) {
    // The nearer surface hides the whole block, as it can where the two have grids of their own, but not all of this
    // pixel's square: it shows the anchor's surface as the closest sample around the block does.
    int at = 12;
    for (int i = 0; i < 25; ++i) {
      float off = abs(anchor.z - pixelArtDepth(pixelArtAround(middle, i), limit));
      if (off < closest) { closest = off; at = i; }
    }
    gl_FragColor = vec4(texelFetch(textureSampler, clamp(pixelArtAround(middle, at), ivec2(0), limit), 0).rgb, float(AROUND + at) / 255.0);
    return;
  }
  for (int i = 0; i < COUNT; ++i) if (i == own || (members[own] & (1 << i)) != 0) score[i] += float(COUNT);
#endif
  // The largest group on each sample's surface: by its share the surface's colors stay themselves or fade to its mean.
  float largest[COUNT];
  for (int i = 0; i < COUNT; ++i) {
    float most = alike[i];
    for (int j = 0; j < COUNT; ++j) if ((members[i] & (1 << j)) != 0) most = max(most, alike[j]);
    largest[i] = most;
  }
  int seed = 0;
  for (int i = 1; i < COUNT; ++i) if (score[i] > score[seed]) seed = i;
  int chosen = seed;
  for (int j = 0; j < COUNT; ++j) if ((members[seed] & (1 << j)) != 0 && alike[j] > alike[chosen]) chosen = j;
  // The last picture's color, where a group that nearly ties could draw it now: the largest such group.
#ifdef PIXEL_ART_WORLD
  float row = floor(anchor.w / 4096.0);
  vec3 last = anchor.w < 0.0 ? vec3(-9.0) : texelFetch(historySampler, ivec2(anchor.w - row * 4096.0, row), 0).rgb;
#else
  vec3 last = texelFetch(historySampler, ivec2(gl_FragCoord.xy), 0).rgb;
#endif
  int kept = -1;
  for (int i = 0; i < COUNT; ++i) {
    vec3 span = mean[i] - whole[i];
    vec3 off = last - whole[i] - span * clamp(dot(last - whole[i], span) / max(dot(span, span), 1e-8), 0.0, 1.0);
    if (dot(off, off) > memory.x * memory.x || (kept >= 0 && alike[i] <= alike[kept])) continue;
    if (i != chosen && (score[i] < score[seed] - memory.y || alike[i] < largest[i] - memory.z * support[i])) continue;
    kept = i;
  }
  if (kept >= 0) chosen = kept;
  vec3 drawn = mix(whole[chosen], mean[chosen], smoothstep(vote.z, vote.w, largest[chosen] / support[chosen]));
  gl_FragColor = vec4(drawn, float(chosen) / 255.0);
#endif
}
`;

/**
 * The outline. Each game pixel knows its object from the sample its color came from (the resolve's alpha): the masks
 * and the scene's depth are read at that sample, so a line sits on the silhouette the picture shows. A pixel takes the
 * line of the nearest other object within that object's width, counted in whole game pixels along rows and columns
 * (a diamond, which leaves a slanting line one pixel thin), where that object lies in front of what the pixel shows
 * or stands on it, or, for an object outlined through meshes, wherever it is. A line is whole pixels of its color: a style's surface
 * tint mixes in the color of the outlined pixel beside it, and a distance fade lowers its strength, never its width.
 * Fixed to the world, a pixel's samples are its anchor's, and a line's pixel names the outlined pixel it belongs to in its
 * alpha (1 + column + 9 * row of the offset, from -4): it is shown on that object's grid, so the line stays against it.
 */
const OUTLINE = `
varying vec2 vUV;
uniform sampler2D textureSampler;
uniform sampler2D depthSampler;
uniform sampler2D strictMask;
uniform sampler2D strictStyle;
uniform sampler2D throughMask;
uniform sampler2D throughStyle;
uniform vec2 tableSize;
// The widest line any object of the view draws, in game pixels: no pixel looks farther for one.
uniform float maximumWidth;
// As the outline masks' task binds them (\`FrameGraphSharedOutlineTask.bindStroke\`). x: the strict group draws, y: the through group.
uniform vec3 activeGroups;
uniform float reverseDepth;
uniform float distanceFadeEnabled;
uniform mat4 inverseProjection;
// The depth buffer's value as the clip depth \`inverseProjection\` takes, as the shared stroke reads it.
uniform vec2 depthRange;
#ifdef PIXEL_ART_WORLD
uniform sampler2D anchorSampler;
#endif
${AROUND}
#define N PIXEL_ART_SAMPLES
const int REACH = ${PIXEL_ART_OUTLINE_REACH};

ivec2 pixelArtSample(ivec2 pixel, ivec2 size, out vec3 color) {
  vec4 texel = texelFetch(textureSampler, clamp(pixel, ivec2(0), size - 1), 0);
  int index = int(texel.a * 255.0 + 0.5);
  color = texel.rgb;
#ifdef PIXEL_ART_WORLD
  ivec2 k = clamp(pixel, ivec2(0), size - 1);
  vec2 middle = (vec2(k) + 0.5 + texelFetch(anchorSampler, k, 0).xy) * float(N);
  if (index >= AROUND) return clamp(pixelArtAround(middle, index - AROUND), ivec2(0), textureSize(depthSampler, 0) - 1);
  return clamp(ivec2(floor(middle - float(N) * 0.5 + 0.75)), ivec2(0), textureSize(depthSampler, 0) - N) + ivec2(index - (index / N) * N, index / N);
#else
  return clamp(pixel, ivec2(0), size - 1) * N + ivec2(index - (index / N) * N, index / N);
#endif
}
float pixelArtIdentity(sampler2D mask, ivec2 at) { return dot(floor(texelFetch(mask, at, 0).rgb * 255.0 + 0.5), vec3(1.0, 256.0, 65536.0)); }
vec2 pixelArtStyleUV(float id) { return (vec2(mod(id, tableSize.x), floor(id / tableSize.x)) + 0.5) / tableSize; }
bool pixelArtInFront(float depth, float other) { return reverseDepth > 0.5 ? depth >= other : depth <= other; }
// The share of a line's strength left at its surface's camera distance.
float pixelArtFade(float id, ivec2 at, ivec2 fineSize, float depth) {
  if (distanceFadeEnabled < 0.5) return 1.0;
  vec4 fade = texture2DLodEXT(strictStyle, pixelArtStyleUV(id) + vec2(0.0, 0.5), 0.0);
  if (fade.x < 0.5) return 1.0;
  vec4 position = inverseProjection * vec4((vec2(at) + 0.5) / vec2(fineSize) * 2.0 - 1.0, depth * depthRange.x + depthRange.y, 1.0);
  return 1.0 - smoothstep(fade.y, fade.z, length(position.xyz) / max(abs(position.w), 1e-8));
}

void main(void) {
  ivec2 size = textureSize(textureSampler, 0);
  ivec2 fineSize = textureSize(depthSampler, 0);
  ivec2 pixel = ivec2(gl_FragCoord.xy);
  vec3 picture;
  ivec2 own = pixelArtSample(pixel, size, picture);
  float ownStrict = activeGroups.x > 0.5 ? pixelArtIdentity(strictMask, own) : 0.0;
  float ownThrough = activeGroups.y > 0.5 ? pixelArtIdentity(throughMask, own) : 0.0;
  float ownDepth = texelFetch(depthSampler, own, 0).r;
  // The nearest line of each group: its distance in pixels, then the lower identity.
  float strictDistance = 1e4, strictId = 0.0, strictStrength = 0.0, throughDistance = 1e4, throughId = 0.0;
  vec3 strictLine = vec3(0.0), throughLine = vec3(0.0);
#ifdef PIXEL_ART_WORLD
  ivec2 strictFrom = ivec2(0), throughFrom = ivec2(0);
#endif
  // The diamond of pixels within the view's widest line: 4 beside the pixel for lines one pixel wide, 40 for the widest.
  int reach = int(clamp(floor(maximumWidth + 0.5), 1.0, float(REACH)));
  for (int y = -reach; y <= reach; ++y) for (int x = abs(y) - reach; x <= reach - abs(y); ++x) {
    float distance = float(abs(x) + abs(y));
    if (distance < 0.5) continue;
    ivec2 beside = pixel + ivec2(x, y);
    if (any(lessThan(beside, ivec2(0))) || any(greaterThanEqual(beside, size))) continue;
    vec3 surface;
    ivec2 at = pixelArtSample(beside, size, surface);
    if (activeGroups.x > 0.5) {
      float id = pixelArtIdentity(strictMask, at);
      if (id != ownStrict && id > 0.0 && (distance < strictDistance || (distance == strictDistance && id < strictId))) {
        vec4 style = texture2DLodEXT(strictStyle, pixelArtStyleUV(id), 0.0);
        float depth = texelFetch(depthSampler, at, 0).r;
        // In front of what this pixel shows; or, where this pixel shows no outlined object, of where its surface
        // would be there: a floor's next pixel is nearer than the foot of what stands on it. The surface is followed
        // from the pixel on this pixel's other side, and two game pixels past the object's, which is as far as the
        // samples that stand for the three pixels can lie from their middles: where an object meets the surface it
        // stands on the two depths are equal, and its line would be drawn or not by their rounding.
        bool over = pixelArtInFront(depth, ownDepth);
        if (!over && ownStrict == 0.0) {
          vec3 unused;
          float slope = (ownDepth - texelFetch(depthSampler, pixelArtSample(pixel - ivec2(x, y), size, unused), 0).r) / distance;
          over = pixelArtInFront(depth, ownDepth + (distance + 2.0) * slope);
        }
        if (style.a > 0.0 && distance <= clamp(floor(style.a + 0.5), 1.0, float(REACH)) && over) {
          strictDistance = distance;
          strictId = id;
#ifdef PIXEL_ART_WORLD
          strictFrom = ivec2(x, y);
#endif
          // The second row of an identity's style holds its fade and, last, how much of its surface's color its line takes.
          strictLine = mix(style.rgb, surface, texture2DLodEXT(strictStyle, pixelArtStyleUV(id) + vec2(0.0, 0.5), 0.0).a);
          strictStrength = pixelArtFade(id, at, fineSize, depth);
        }
      }
    }
    if (activeGroups.y > 0.5) {
      float id = pixelArtIdentity(throughMask, at);
      if (id != ownThrough && id > 0.0 && (distance < throughDistance || (distance == throughDistance && id < throughId))) {
        vec4 style = texture2DLodEXT(throughStyle, pixelArtStyleUV(id), 0.0);
        if (style.a > 0.0 && distance <= clamp(floor(style.a + 0.5), 1.0, float(REACH))) {
          throughDistance = distance;
          throughId = id;
#ifdef PIXEL_ART_WORLD
          throughFrom = ivec2(x, y);
#endif
          throughLine = style.rgb;
        }
      }
    }
  }
  if (strictId > 0.0) picture = mix(picture, strictLine, strictStrength);
  if (throughId > 0.0) picture = throughLine;
#ifdef PIXEL_ART_WORLD
  ivec2 from = throughId > 0.0 ? throughFrom : strictId > 0.0 && strictStrength > 0.0 ? strictFrom : ivec2(0);
  gl_FragColor = vec4(picture, from == ivec2(0) ? 0.0 : float(1 + from.x + 4 + 9 * (from.y + 4)) / 255.0);
#else
  gl_FragColor = vec4(picture, 1.0);
#endif
}
`;

/**
 * The enlargement: every output pixel takes the game pixel it lies in, the picture's top left corner on the output's.
 * `grid` is the picture's size in game pixels, the output pixels a side of one, and the output's height.
 */
const PRESENT = `
varying vec2 vUV;
uniform sampler2D textureSampler;
uniform vec4 grid;
void main(void) {
  // Rows count from the top: the picture's last row is the one that may be cut off.
  vec2 fromTopLeft = vec2(gl_FragCoord.x, grid.w - gl_FragCoord.y);
  ivec2 cell = ivec2(floor(fromTopLeft / grid.z));
  gl_FragColor = vec4(texelFetch(textureSampler, ivec2(cell.x, int(grid.y) - 1 - cell.y), 0).rgb, 1.0);
}
`;

let registered = false;

/** Registers the Pixel Art shaders, at the first task that draws with them: a project without the mode registers none. */
export function registerPixelArtShaders(): void {
  if (registered) return;
  registered = true;
  ShaderStore.ShadersStore[`${PIXEL_ART_RESOLVE_SHADER}PixelShader`] = RESOLVE;
  ShaderStore.ShadersStore[`${PIXEL_ART_OUTLINE_SHADER}PixelShader`] = OUTLINE;
  ShaderStore.ShadersStore[`${PIXEL_ART_PRESENT_SHADER}PixelShader`] = PRESENT;
}
