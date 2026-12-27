import { ShaderStore } from "@babylonjs/core/Engines/shaderStore";
import "@babylonjs/core/Shaders/postprocess.vertex";

/** The objects of a view, each as its box, onto the game pixels that show it (`FrameGraphPixelArtAnchorTask`). */
export const PIXEL_ART_OBJECTS_SHADER = "hapticPixelArtObjects";
/** The point of the world each game pixel stands for (`FrameGraphPixelArtAnchorTask`). */
export const PIXEL_ART_ANCHOR_SHADER = "hapticPixelArtAnchor";
/** The enlargement with every square where its anchor is (`FrameGraphPixelArtSlideTask`). */
export const PIXEL_ART_SLIDE_SHADER = "hapticPixelArtSlide";

/** An object that stands still has a grid of its own up to this many game pixels across; a larger one is a surface of cubes. */
const OWN_GRID_PIXELS = 128;
/** About how many game pixels large the cubes are. */
export const PIXEL_ART_CUBE_PIXELS = 32;

/** What the passes read of the samples' depth. */
const DEPTH = `
#define N PIXEL_ART_SAMPLES
const float NF = float(N);
uniform sampler2D depthSampler;
uniform vec2 gridSize;
// As the resolve's: x: 1 where a nearer surface has the larger depth, y: tolerance as a share of the distance, z: as a depth, w: in slopes.
uniform vec4 depthTolerance;

float pixelArtFine(vec2 p) { return texelFetch(depthSampler, clamp(ivec2(floor(p * NF)), ivec2(0), textureSize(depthSampler, 0) - 1), 0).r; }
bool pixelArtNearer(float a, float b) { return depthTolerance.x > 0.5 ? a > b : a < b; }
float pixelArtShallow(float a, float b) { return abs(a) < abs(b) ? a : b; }
// Depth and its slope to the next sample each way, on the side that does not cross a step.
vec3 pixelArtSurface(vec2 p) {
  float here = pixelArtFine(p), e = 1.0 / NF;
  return vec3(here, pixelArtShallow(here - pixelArtFine(p - vec2(e, 0.0)), pixelArtFine(p + vec2(e, 0.0)) - here),
    pixelArtShallow(here - pixelArtFine(p - vec2(0.0, e)), pixelArtFine(p + vec2(0.0, e)) - here));
}
float pixelArtSlack(vec3 s) {
  return depthTolerance.w * (abs(s.y) + abs(s.z)) + depthTolerance.y * (depthTolerance.x > 0.5 ? s.x : 1.0 - s.x) + depthTolerance.z;
}
vec4 pixelArtClip(vec3 p) { return vec4(p.xy / gridSize * 2.0 - 1.0, p.z * 2.0 - 1.0, 1.0); }
// The nearest and the farthest sample a game pixel's block can hold wherever its anchor lies in it, as game pixels and depth.
void pixelArtSpan(vec2 centre, out vec3 front, out vec3 rear) {
  front = rear = vec3(centre, pixelArtFine(centre));
  for (int y = -2; y <= 2; ++y) for (int x = -2; x <= 2; ++x) {
    vec2 p = centre + vec2(x, y) * 0.48;
    float d = pixelArtFine(p);
    if (pixelArtNearer(d, front.z)) front = vec3(p, d);
    if (pixelArtNearer(rear.z, d)) rear = vec3(p, d);
  }
}
`;

/**
 * The objects' boxes. Only the sides that face away are drawn, so the camera may stand in a box, and each game pixel
 * whose nearest surface lies in it takes the object's grid: x holds where in a game pixel the object's point shows
 * (2048 steps each way), y and z how far that point moved over the picture since the last frame, w the surface's depth.
 * Of boxes that overlap, the one the surface lies deepest in is kept, by depth.
 */
const OBJECTS_VERTEX = `
precision highp float;
attribute vec4 objectX;
attribute vec4 objectY;
attribute vec4 objectZ;
attribute vec4 objectPoint;
attribute vec4 objectLast;
uniform mat4 fromBase;
uniform mat4 fromBaseLast;
uniform vec2 gridSize;
// The camera from the rows' base; w: a game pixel's size at distance 1.
uniform vec4 eye;
uniform float orthographic;
flat varying vec3 vToX;
flat varying vec3 vToY;
flat varying vec3 vToZ;
flat varying vec4 vMiddle;
flat varying vec4 vPlace;
vec2 onPicture(vec4 h) { return (h.xy / h.w * 0.5 + 0.5) * gridSize; }
void main(void) {
  vec3 X = objectX.xyz, Y = objectY.xyz, Z = objectZ.xyz, middle = vec3(objectX.w, objectY.w, objectZ.w), off = middle - eye.xyz;
  float across = 2.0 * sqrt(dot(X, X) + dot(Y, Y) + dot(Z, Z));
  float pixel = eye.w * (orthographic > 0.5 ? 1.0 : max(length(off), 1e-3));
  vec4 now = fromBase * vec4(objectPoint.xyz, 1.0), last = fromBaseLast * vec4(objectLast.xyz, 1.0);
  float volume = dot(X, cross(Y, Z));
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  // One too large to share a grid, unless it moves; one too small to tell apart; one whose point is behind the camera.
  if (volume == 0.0 || now.w <= 0.0 || last.w <= 0.0 || across < 3.0 * pixel || (objectPoint.w < 0.5 && across > ${OWN_GRID_PIXELS}.0 * pixel)) return;
  vToX = cross(Y, Z) / volume;
  vToY = cross(Z, X) / volume;
  vToZ = cross(X, Y) / volume;
  vMiddle = vec4(middle, pixel);
  vPlace = vec4(onPicture(now), onPicture(last));
  int side = gl_VertexID / 6, corner = gl_VertexID - side * 6, axis = side / 2;
  float way = float(side - axis * 2) * 2.0 - 1.0;
  vec3 A = axis == 0 ? X : axis == 1 ? Y : Z, B = axis == 0 ? Y : axis == 1 ? Z : X, C = axis == 0 ? Z : axis == 1 ? X : Y;
  // Out of the box through this side, whichever way the axes are mirrored.
  vec3 outward = cross(B, C) * way * sign(volume);
  if (orthographic < 0.5 && dot(outward, middle + A * way - eye.xyz) < 0.0) return;
  vec2 at = vec2(corner == 1 || corner == 2 || corner == 4 ? 1.0 : -1.0, corner == 2 || corner == 4 || corner == 5 ? 1.0 : -1.0);
  // Two game pixels more each way: a pixel's nearest sample may lie beside its centre.
  float more = 2.0 * pixel;
  vec3 p = middle + A * way * (1.0 + more / length(A)) + B * at.x * (1.0 + more / length(B)) + C * at.y * (1.0 + more / length(C));
  gl_Position = fromBase * vec4(p, 1.0);
  gl_Position.z = 0.0;
}
`;
const OBJECTS = `
precision highp float;
${DEPTH}
uniform mat4 toBase;
flat varying vec3 vToX;
flat varying vec3 vToY;
flat varying vec3 vToZ;
flat varying vec4 vMiddle;
flat varying vec4 vPlace;
void main(void) {
  vec3 front, rear;
  pixelArtSpan(floor(gl_FragCoord.xy) + 0.5, front, rear);
  vec4 h = toBase * pixelArtClip(front);
  vec3 off = h.xyz / h.w - vMiddle.xyz;
  vec3 within = abs(vec3(dot(vToX, off), dot(vToY, off), dot(vToZ, off))) / (1.0 + vMiddle.w * vec3(length(vToX), length(vToY), length(vToZ)));
  float deepest = max(within.x, max(within.y, within.z));
  if (deepest > 1.0) discard;
  vec2 step = floor(fract(vPlace.xy) * 2048.0);
  gl_FragColor = vec4(step.x + 2048.0 * step.y, vPlace.xy - vPlace.zw, front.z);
  // The clear and the test follow the depth buffer's direction.
  gl_FragDepth = depthTolerance.x > 0.5 ? 1.0 - deepest * 0.5 : deepest * 0.5;
}
`;

/**
 * One anchor a game pixel: the point of the picture it stands for, as an offset from the pixel's centre (x, y, in game
 * pixels, within half of one) and the depth buffer's value there (z). w is the pixel of the last picture that showed
 * the same point (column + 4096 * row), or -1.
 *
 * Everything that goes together shares one even grid of anchors, which moves over the picture as one point of it does:
 * an object the point of its row (\`OBJECTS\`), and any other surface the middle of the cube of the world it lies in.
 * Cubes are about \`patchSize.y\` game pixels large where they are seen. Where two surfaces share a block, the nearer
 * has the pixel while it covers enough of the block around its anchor.
 */
const ANCHOR = `
precision highp float;
varying vec2 vUV;
uniform sampler2D textureSampler;
uniform sampler2D objectSampler;
${DEPTH}
uniform mat4 toPrevious;
uniform mat4 toWorld;
uniform mat4 fromWorld;
// The camera within the cubes' period.
uniform vec3 eye;
// x: a game pixel's size at distance 1, y: about how many game pixels large a cube is, z: 1 through an orthographic lens.
uniform vec3 patchSize;
// x: the last anchors hold a frame of this view, y: the camera has not changed since, z: some object has a row.
uniform vec3 history;
// The share of a block a nearer surface keeps a pixel with, and the share it takes one with.
uniform vec2 hold;

vec4 pixelOf(vec4 h) { vec3 n = h.xyz / h.w; return vec4((n.xy * 0.5 + 0.5) * gridSize, n.z * 0.5 + 0.5, h.w); }
// Where in a game pixel the grid of the surface at a point lies (from its centre), and how far that grid moved since the last frame.
vec4 cube(vec3 p) {
  // From the camera, so that a point far from the world's origin loses nothing.
  vec4 h = toWorld * pixelArtClip(p);
  vec3 seen = h.xyz / h.w;
  float reach = patchSize.x * patchSize.y;
  float size = exp2(ceil(log2(reach * (patchSize.z > 0.5 ? 1.0 : max(length(seen), 1.0))))) * 8.0;
  vec3 middle;
  // A cube splits into eight by how far its own middle is, so all of it splits at once: a split by each point's own
  // distance would run through things as a line that moves with the camera.
  for (int i = 0; i < 6; ++i) {
    middle = (floor((seen + eye) / size) + 0.5) * size - eye;
    if (size <= reach * (patchSize.z > 0.5 ? 1.0 : length(middle)) * 1.4) break;
    size *= 0.5;
  }
  vec4 now = fromWorld * vec4(middle, 1.0);
  if (now.w <= 0.0) return vec4(0.0);
  vec2 at = pixelOf(now).xy;
  return vec4(fract(at) - 0.5, history.y > 0.5 ? vec2(0.0) : at - pixelOf(toPrevious * vec4(now.xyz / now.w, 1.0)).xy);
}
vec4 object(vec4 record) {
  float row = floor(record.x / 2048.0);
  return vec4((vec2(record.x - row * 2048.0, row) + 0.5) / 2048.0 - 0.5, record.yz);
}
// The pixel of the last picture whose anchor was at a place, or -1. A place on the border of two pixels, as a followed
// object's grid often has, lay in either: the one whose anchor was there.
vec2 pixelBefore(vec2 place) {
  if (history.x < 0.5 || any(lessThan(place, vec2(0.0))) || any(greaterThanEqual(place, gridSize))) return vec2(-1.0);
  vec2 low = floor(place - 0.02), high = floor(place + 0.02), best = floor(place);
  if (low == high) return best;
  float closest = 1e9;
  for (int i = 0; i < 4; ++i) {
    vec2 k = clamp(vec2((i & 1) == 0 ? low.x : high.x, i < 2 ? low.y : high.y), vec2(0.0), gridSize - 1.0);
    vec2 off = k + 0.5 + texelFetch(textureSampler, ivec2(k), 0).xy - place;
    if (dot(off, off) < closest) { closest = dot(off, off); best = k; }
  }
  return best;
}
void main(void) {
  vec2 centre = floor(gl_FragCoord.xy) + 0.5;
  ivec2 cell = ivec2(gl_FragCoord.xy);
  vec3 front, rear;
  pixelArtSpan(centre, front, rear);
  vec3 a = pixelArtSurface(front.xy), b = pixelArtSurface(rear.xy);
  vec2 apart = (rear.xy - front.xy) * NF;
  bool one = abs(rear.z - front.z - dot(a.yz, apart)) <= pixelArtSlack(a) * 2.0 || abs(rear.z - front.z - dot(b.yz, apart)) <= pixelArtSlack(b) * 2.0;
  float split = (front.z + rear.z) * 0.5, depth = pixelArtFine(centre);
  vec4 record = history.z > 0.5 ? texelFetch(objectSampler, cell, 0) : vec4(-1.0);
  vec4 grid = record.w >= 0.0 ? object(record) : cube(one ? vec3(centre, depth) : front);
  vec2 before = pixelBefore(centre + grid.xy - grid.zw);
  if (!one) {
    float on = 0.0;
    vec2 first = floor((centre + grid.xy) * NF - NF * 0.5 + 0.75);
    for (int y = 0; y < N; ++y) for (int x = 0; x < N; ++x) if (pixelArtNearer(pixelArtFine((first + vec2(x, y) + 0.5) / NF), split)) on += 1.0;
    bool shown = before.x >= 0.0;
    float last = shown ? texelFetch(textureSampler, ivec2(before), 0).z : 0.0;
    // What this pixel of the grid showed stays until little of it is left, and the other takes over where it covers half:
    // the samples of a still edge move over it with the camera, by up to a sample's width.
    bool kept = shown && abs(last - front.z) < abs(last - rear.z);
    depth = front.z;
    if (on < (!shown ? 0.4 : kept ? hold.x : hold.y) * NF * NF) {
      depth = rear.z;
      // The farther surface's object is the one a pixel beside this shows it with.
      vec4 other = vec4(-1.0);
      float closest = abs(rear.z - split);
      if (history.z > 0.5) for (int y = -1; y <= 1; ++y) for (int x = -1; x <= 1; ++x) {
        vec4 beside = texelFetch(objectSampler, clamp(cell + ivec2(x, y), ivec2(0), ivec2(gridSize) - 1), 0);
        float off = abs(beside.w - rear.z);
        if (beside.w >= 0.0 && off < closest) { closest = off; other = beside; }
      }
      grid = other.w >= 0.0 ? object(other) : cube(rear);
      before = pixelBefore(centre + grid.xy - grid.zw);
    }
  }
  vec3 here = pixelArtSurface(centre + grid.xy + 0.25 / NF);
  // The depth at the anchor itself, unless the other surface shows there: a pixel that kept the other's depth would
  // count as the other's in the next frame.
  if (one || pixelArtNearer(here.x, split) == pixelArtNearer(depth, split)) depth = here.x;
  gl_FragColor = vec4(grid.xy, depth, before.x < 0.0 ? -1.0 : before.x + 4096.0 * before.y);
}
`;

/**
 * The enlargement with every square where its anchor is, on whole output pixels: a square slides with what it shows.
 * Where two overlap the nearer shows; the gap that opens beside a nearer surface (under a game pixel) takes the
 * farther. Squares are rounded a quarter off the tie between two screen pixels, where a followed object often stands. A
 * pixel of an outline goes with the object it outlines, which the outlined picture's alpha names.
 */
const SLIDE = `
varying vec2 vUV;
uniform sampler2D textureSampler;
uniform sampler2D anchorSampler;
uniform vec4 grid;
uniform float reverseDepth;
void main(void) {
  vec2 at = vec2(gl_FragCoord.x, grid.y * grid.z - (grid.w - gl_FragCoord.y));
  ivec2 first = ivec2(floor((at - 0.25) / grid.z + 0.5)) - 1, limit = ivec2(grid.xy) - 1;
  float shown = -1.0, open = 2.0;
  vec3 color = vec3(0.0), filler = vec3(0.0);
  for (int y = 0; y < 2; ++y) for (int x = 0; x < 2; ++x) {
    ivec2 k = clamp(first + ivec2(x, y), ivec2(0), limit), from = k;
    vec4 square = texelFetch(textureSampler, k, 0);
#ifdef PIXEL_ART_LINES
    int code = int(square.a * 255.0 + 0.5) - 1;
    if (code >= 0) from = clamp(k + ivec2(code - (code / 9) * 9 - 4, code / 9 - 4), ivec2(0), limit);
#endif
    vec4 anchor = texelFetch(anchorSampler, from, 0);
    float near = reverseDepth > 0.5 ? anchor.z : 1.0 - anchor.z;
    vec2 off = at - (vec2(k) * grid.z + floor(anchor.xy * grid.z + 0.75));
    if (all(greaterThanEqual(off, vec2(0.0))) && all(lessThan(off, vec2(grid.z))) && near > shown) { shown = near; color = square.rgb; }
    if (near < open) { open = near; filler = square.rgb; }
  }
  gl_FragColor = vec4(shown < 0.0 ? filler : color, 1.0);
}
`;

let registered = false;

/** Registers the shaders of the style fixed to the world, at the first view that draws it: any other registers none. */
export function registerPixelArtWorldShaders(): void {
  if (registered) return;
  registered = true;
  ShaderStore.ShadersStore[`${PIXEL_ART_OBJECTS_SHADER}VertexShader`] = OBJECTS_VERTEX;
  ShaderStore.ShadersStore[`${PIXEL_ART_OBJECTS_SHADER}PixelShader`] = OBJECTS;
  ShaderStore.ShadersStore[`${PIXEL_ART_ANCHOR_SHADER}PixelShader`] = ANCHOR;
  ShaderStore.ShadersStore[`${PIXEL_ART_SLIDE_SHADER}PixelShader`] = SLIDE;
}
