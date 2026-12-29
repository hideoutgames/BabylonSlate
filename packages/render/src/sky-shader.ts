import { ShaderStore } from "@babylonjs/core/Engines/shaderStore";
import "@babylonjs/core/Shaders/ShadersInclude/helperFunctions";
import { SKY_HAZE_ANISOTROPY, SKY_TABLE_HEIGHT, SKY_TABLE_WIDTH } from "@haptic/core";
import { FOG_GLOW_SHARE, fogGlowSource } from "./sky-fog";

/** Towards the sun painted into the engine's sky pictures (`engine-content/skybox`): the Atmosphere shows its own. */
const PAINTED_SUN = "vec3(-0.3665, 0.7664, -0.5275)";

/** The visible sky: a box around the eye, drawn at the far plane. */
export const SKY_SHADER = "hapticSky";
/** The same sky drawn into one face of the cube that lights the Scene. */
export const SKY_CAPTURE_SHADER = "hapticSkyCapture";

export const SKY_UNIFORMS = ["skyLight", "skySun", "skyDisc", "skyClouds"] as const;
/** The visible sky's own: the fog it fades into at the horizon (`skyHaze`; a how much of it, `skyHazeAmount`) and that fog's glow. */
export const SKY_HAZE_UNIFORMS = ["skyFog", "skyFogGlow"] as const;
export const SKY_SAMPLERS = ["skyTable", "skyPictures"] as const;

/**
 * How high the haze over the drawn sky reaches (the sine of the elevation): this far away from the sun, further towards
 * it by what its glow brightens the fog (`_GLOW`, for black to white), so that a low sun's bright fog leaves the sky
 * without an edge; and nowhere above `_MAX`, which keeps a sunset's sky clear. Its height follows the glow alone: one
 * that followed how far fog and sky differ dips where they happen to be alike, a notch beside the sun.
 */
const HAZE_TOP = 0.12;
const HAZE_TOP_GLOW = 0.3;
const HAZE_TOP_MAX = 0.26;

const g = SKY_HAZE_ANISOTROPY;
const float = (value: number) => (Number.isInteger(value) ? `${value}.0` : `${value}`);

/**
 * The Atmosphere's radiance along a direction, from the table `computeSkyTable` fills (`skyTable`: what the air and the
 * ground show in its lower half, the haze's glow before its phase in its upper), with the clouds of the engine's sky
 * pictures (`skyPictures`) and the sun's disc.
 *
 * Uniforms: `skyLight` (rgb the sun light's colour times its intensity, a 1 for linear output),
 * `skySun` (xyz towards the sun, w the disc's radius as a chord), `skyDisc` (the disc's radiance), `skyClouds` (rgb a
 * white cloud's radiance, a how much of the clouds shows).
 */
const SKY_FUNCTIONS = `
uniform sampler2D skyTable;
uniform samplerCube skyPictures;
uniform vec4 skyLight;
uniform vec4 skySun;
uniform vec3 skyDisc;
uniform vec4 skyClouds;
#define SKY_PI 3.1415926535897932

// Cornette-Shanks, as \`skyHazePhase\`.
float skyHazePhase(float cosine) {
  float shape = ${float(1 + g * g)} - ${float(2 * g)} * cosine;
  return ${float((3 / (8 * Math.PI)) * ((1 - g * g) / (2 + g * g)))} * (1.0 + cosine * cosine) / (shape * sqrt(shape));
}

// The table's light at an elevation (radians) and azimuth from the sun (0 to 1): it has more rows near the horizon
// (\`skyTableElevation\`).
vec3 skyTableLight(float elevation, float azimuth, float phase) {
  float v = 0.5 + 0.5 * sign(elevation) * sqrt(abs(elevation) / (0.5 * SKY_PI));
  const vec2 size = vec2(${SKY_TABLE_WIDTH}.0, ${SKY_TABLE_HEIGHT}.0);
  vec2 at = (vec2(azimuth, v) * (size - 1.0) + 0.5) / vec2(size.x, size.y * 2.0);
  return texture2D(skyTable, at).rgb + texture2D(skyTable, at + vec2(0.0, 0.5)).rgb * phase;
}

// The air's light along \`d\`, the sky being symmetric about the sun. Below the horizon the ground rises out of the
// horizon's own haze, so the two meet without a line.
vec3 skyAir(vec3 d, float cosine) {
  float lengths = length(d.xz) * length(skySun.xz);
  float azimuth = lengths > 1e-5 ? acos(clamp(dot(d.xz, skySun.xz) / lengths, -1.0, 1.0)) / SKY_PI : 0.5;
  float phase = skyHazePhase(cosine);
  float elevation = asin(clamp(d.y, -1.0, 1.0));
  vec3 light = skyTableLight(elevation, azimuth, phase);
  if (d.y >= 0.0) return light;
  float haze = 1.0 - smoothstep(0.0, 0.32, -d.y);
  return mix(light, skyTableLight(0.004, azimuth, phase), haze * haze);
}

// The pictures' clouds over \`color\`: what is white in a picture whose sky is blue, paler towards the horizon. The sun
// lights them, so they redden and darken with the sky.
vec3 skyClouded(vec3 d, vec3 color, out float cover) {
  cover = 0.0;
  if (skyClouds.a <= 0.0) return color;
  vec3 picture = pow(textureCube(skyPictures, d).rgb, vec3(2.2));
  float white = min(picture.r, min(picture.g, picture.b)) / max(max(picture.r, max(picture.g, picture.b)), 1e-4);
  float height = smoothstep(0.0, 0.6, d.y);
  cover = smoothstep(mix(0.46, 0.34, height), mix(0.9, 0.74, height), white) * smoothstep(0.02, 0.16, d.y) *
    (1.0 - smoothstep(0.985, 0.9945, dot(d, ${PAINTED_SUN}))) * skyClouds.a;
  // A thin veil nearly clears: the pictures end theirs at a hard edge.
  cover *= cover;
  // Where a cloud thins, its picture is mostly the blue behind it: that is no shade of the cloud's, so a veil whitens
  // the sky and only a cloud thick enough to hide it shows its own shaded side.
  return mix(color, skyClouds.rgb * mix(0.92, dot(picture, vec3(1.0 / 3.0)), cover), cover);
}

// \`front\`: how much of what the haze lies behind shows (\`skyHazed\`), the clouds and the sun's disc.
vec3 skyRadiance(vec3 d, bool disc, out float front) {
  float cover;
  vec3 color = skyClouded(d, skyAir(d, dot(d, skySun.xyz)) * skyLight.rgb, cover);
  front = cover;
  if (disc) {
    // The chord to the sun keeps its precision where a cosine near 1 loses it. The disc dims towards its edge.
    float from = length(d - skySun.xyz) / skySun.w;
    float inside = (1.0 - smoothstep(0.86, 1.0, from)) * smoothstep(-0.004, 0.004, d.y) * (1.0 - cover);
    color += skyDisc * inside * (0.55 + 0.45 * sqrt(max(0.0, 1.0 - from * from)));
    front += inside;
  }
  return color;
}
`;

/**
 * The Neutral tone curve (Khronos PBR Neutral, as Babylon's image processing has it), for a sky in a view that has none
 * after it (CEL, Display Space): the sky then looks as it does in a Scene Linear view. `skyNeutral` is the same on the CPU.
 */
const SKY_NEUTRAL_GLSL = `vec3 skyNeutral(vec3 color) {
  float low = min(color.r, min(color.g, color.b));
  color -= low < 0.08 ? low - 6.25 * low * low : 0.04;
  float peak = max(color.r, max(color.g, color.b));
  if (peak < 0.76) return color;
  float shown = 1.0 - 0.0576 / (peak - 0.52);
  return mix(vec3(shown), color * (shown / peak), 1.0 / (0.15 * (peak - shown) + 1.0));
}
`;

export function skyNeutral(color: readonly [number, number, number]): [number, number, number] {
  const low = Math.min(...color), offset = low < 0.08 ? low - 6.25 * low * low : 0.04;
  const shifted = color.map((value) => value - offset) as [number, number, number];
  const peak = Math.max(...shifted);
  if (peak < 0.76) return shifted;
  const shown = 1 - 0.0576 / (peak - 0.52), kept = 1 / (0.15 * (peak - shown) + 1);
  return shifted.map((value) => shown + (value * (shown / peak) - shown) * kept) as [number, number, number];
}

/**
 * The haze over the drawn sky: at the horizon and below the scene's fog takes of the sky what it takes of a surface where
 * the view ends, in linear light as there, towards the fog's colour along each direction; nothing at the top. Between
 * them sky and haze are mixed as they look (after the Neutral curve), or a bright fog would hold on to the top and end
 * there at an edge. It thins fast at first and slowly towards its top. The clouds and the sun's disc stand before it, or
 * the bright fog of a low sun would wash them out.
 */
const SKY_HAZE_GLSL = `
#include<helperFunctions>
uniform vec4 skyFog;
uniform vec3 skyFogGlow;

vec3 skyFogTint(vec3 d) {
${fogGlowSource("dot(d, skySun.xyz)")}  return skyFog.rgb + skyFogGlow * ${FOG_GLOW_SHARE};
}

// The curve of a Scene Linear view and back. Without one after it the fog's colour is as shown already, in the
// conversion surfaces show it with.
vec3 skyShown(vec3 color) { return pow(max(skyNeutral(color), 0.0), vec3(1.0 / 2.2)); }
vec3 skyFogShown(vec3 fog) { return skyLight.a < 0.5 ? toGammaSpace(fog) : skyShown(fog); }
vec3 skyUnshown(vec3 color) {
  color = pow(color, vec3(2.2));
  float shown = min(max(color.r, max(color.g, color.b)), 0.9999);
  if (shown >= 0.76) {
    float peak = 0.0576 / (1.0 - shown) + 0.52, kept = 1.0 / (0.15 * (peak - shown) + 1.0);
    color = max(color - shown * (1.0 - kept), 0.0) / kept * (peak / shown);
  }
  float low = min(color.r, min(color.g, color.b));
  return color + (low < 0.04 ? 0.4 * sqrt(max(low, 0.0)) - low : 0.04);
}

// \`color\` is the sky along \`d\`, as this view shows it (\`skyLight.a\`).
vec3 skyHazed(vec3 d, vec3 color, float front) {
  if (skyFog.a <= 0.0 || d.y >= ${HAZE_TOP_MAX}) return color;
  bool linear = skyLight.a >= 0.5;
  float weight = 1.0;
  if (d.y > 0.0) {
    vec3 glow = skyFogShown(skyFogTint(normalize(vec3(d.x, 0.0, d.z)))) - skyFogShown(skyFog.rgb);
    weight -= smoothstep(0.0, min(${HAZE_TOP} + ${HAZE_TOP_GLOW} * max(glow.r, max(glow.g, glow.b)), ${HAZE_TOP_MAX}), d.y);
    weight *= weight;
  }
  weight *= 1.0 - front;
  if (weight <= 0.0) return color;
  vec3 fog = skyFogTint(d);
  if (!linear) return mix(color, toGammaSpace(mix(toLinearSpace(color), fog, skyFog.a)), weight);
  fog = mix(color, fog, skyFog.a);
  return weight >= 1.0 ? fog : skyUnshown(mix(skyShown(color), skyShown(fog), weight));
}
`;

const store = ShaderStore.ShadersStore;

store[`${SKY_SHADER}VertexShader`] = `
attribute vec3 position;
uniform mat4 view;
uniform mat4 projection;
varying vec3 vDirection;
void main(void) {
  // An orthographic view looks one way at every pixel: its sky is one colour.
  if (projection[3][3] > 0.5) {
    vDirection = vec3(view[0][2], view[1][2], view[2][2]);
    gl_Position = vec4(position.xy * 4.0, 1.0, 1.0);
    return;
  }
  // Around the eye, not at a place in the world: moving never brings the sky nearer.
  vDirection = position;
  gl_Position = (projection * vec4(mat3(view) * position, 1.0)).xyww;
}
`;

store[`${SKY_SHADER}FragmentShader`] = store[`${SKY_SHADER}PixelShader`] = `
precision highp float;
varying vec3 vDirection;
${SKY_FUNCTIONS}
${SKY_NEUTRAL_GLSL}
${SKY_HAZE_GLSL}
void main(void) {
  vec3 d = normalize(vDirection);
  float front;
  vec3 color = skyRadiance(d, true, front);
  // A display-space view has no tone curve after it.
  if (skyLight.a < 0.5) color = pow(skyNeutral(color), vec3(1.0 / 2.2));
  gl_FragColor = vec4(skyHazed(d, color, front), 1.0);
}
`;

store[`${SKY_CAPTURE_SHADER}VertexShader`] = `
attribute vec2 position;
varying vec2 vUV;
void main(void) {
  vUV = position * 0.5 + 0.5;
  gl_Position = vec4(position, 0.0, 1.0);
}
`;

store[`${SKY_CAPTURE_SHADER}FragmentShader`] = store[`${SKY_CAPTURE_SHADER}PixelShader`] = `
precision highp float;
varying vec2 vUV;
uniform vec3 axisX, axisY, axisZ;
${SKY_FUNCTIONS}
void main(void) {
  // Without the disc: the sun's light reaches surfaces from its Directional Light. Nor the haze the fog lays over the
  // drawn sky: the light comes from the sky behind it.
  float front;
  gl_FragColor = vec4(skyRadiance(normalize(axisZ + axisX * (vUV.x * 2.0 - 1.0) + axisY * (vUV.y * 2.0 - 1.0)), false, front), 1.0);
}
`;
