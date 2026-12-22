import { ShaderStore } from "@babylonjs/core/Engines/shaderStore";
import { SKY_HAZE_ANISOTROPY, SKY_TABLE_HEIGHT, SKY_TABLE_WIDTH } from "@haptic/core";

/** The visible sky: a box around the eye, drawn at the far plane. */
export const SKY_SHADER = "hapticSky";
/** The same sky drawn into one face of the cube that lights the Scene. */
export const SKY_CAPTURE_SHADER = "hapticSkyCapture";

export const SKY_UNIFORMS = ["skyLight", "skySun", "skyDisc", "skyClouds"] as const;
export const SKY_SAMPLERS = ["skyTable", "skyNoise"] as const;

const g = SKY_HAZE_ANISOTROPY;
const float = (value: number) => (Number.isInteger(value) ? `${value}.0` : `${value}`);

/**
 * The Atmosphere's radiance along a direction, from the table `computeSkyTable` fills (`skyTable`: what the air and the
 * ground show in its lower half, the haze's glow before its phase in its upper), with clouds and the sun's disc.
 *
 * Uniforms: `skyLight` (rgb the sun light's colour times its intensity and the sky's brightness, a 1 for linear output),
 * `skySun` (xyz towards the sun, w the disc's radius as a chord), `skyDisc` (rgb the disc's radiance, a the light the
 * whole sky gives level ground, for the clouds' shaded sides), `skyClouds` (coverage, the thickness that hides most of the sky, drift x and z).
 */
const SKY_FUNCTIONS = `
uniform sampler2D skyTable;
uniform sampler2D skyNoise;
uniform vec4 skyLight;
uniform vec4 skySun;
uniform vec4 skyDisc;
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
  float haze = 1.0 - smoothstep(0.0, 0.16, -d.y);
  return mix(light, skyTableLight(0.004, azimuth, phase), haze * haze);
}

// How thick the cloud at a point of the layer is, 0 for none to about 1. Broad shapes, bent by their own noise, set
// where clouds are; puffs and finer breaks then eat into their thin edges and leave the middles whole.
float skyCloudThickness(vec2 p) {
  vec2 bend = texture2D(skyNoise, p * 0.017 + 0.21).rb - 0.5;
  vec2 q = p + bend * 3.4 + skyClouds.zw;
  float broad = texture2D(skyNoise, q * 0.031).r;
  float puffs = texture2D(skyNoise, q * 0.083 + 0.37).g;
  float breaks = texture2D(skyNoise, q * 0.29 + 0.71).b;
  float body = broad - (0.8 - 0.52 * skyClouds.x);
  return max(0.0, body * 2.4 - (1.0 - puffs) * 0.42 - (1.0 - breaks) * 0.2 + 0.2);
}

// A high layer of cloud over \`base\`, lit by the sun through itself; \`cover\` is how much of the sky behind it hides.
vec3 skyCloudLayer(vec3 d, vec3 base, float cosine, out float cover) {
  cover = 0.0;
  float high = smoothstep(0.02, 0.22, d.y);
  if (skyClouds.x <= 0.0 || high <= 0.0) return base;
  // The layer curves with the ground, so it never runs to infinity at the horizon.
  vec2 p = d.xz * (10.0 / (d.y + sqrt(d.y * d.y + 0.03)));
  float cloud = skyCloudThickness(p);
  if (cloud <= 0.0) return base;
  cover = (1.0 - exp(-cloud / skyClouds.y)) * high * 0.96;
  // What the light crossed on its way: cloud nearer the sun shades this point, and thick cloud its own underside.
  float between = skyCloudThickness(p + normalize(skySun.xz + 1e-4) * 0.8);
  float shade = exp(-1.9 * between - 1.2 * cloud);
  // Thin edges towards the sun glow.
  float silver = 1.0 + 1.4 * pow(max(cosine, 0.0), 10.0) * exp(-6.0 * cloud);
  vec3 sunlit = skyLight.rgb * skySunColor() * (0.44 * shade * silver * smoothstep(-0.06, 0.12, skySun.y));
  return mix(base, sunlit + base * 0.5 + vec3(skyDisc.a * 0.17), cover);
}

vec3 skyRadiance(vec3 d, bool disc) {
  float cosine = dot(d, skySun.xyz);
  float cover;
  vec3 color = skyCloudLayer(d, skyAir(d, cosine) * skyLight.rgb, cosine, cover);
  if (disc) {
    // The chord to the sun keeps its precision where a cosine near 1 loses it. The disc dims towards its edge.
    float from = length(d - skySun.xyz) / skySun.w;
    float inside = (1.0 - smoothstep(0.86, 1.0, from)) * smoothstep(-0.004, 0.004, d.y) * (1.0 - cover);
    color += skyDisc.rgb * inside * (0.55 + 0.45 * sqrt(max(0.0, 1.0 - from * from)));
  }
  return color;
}
`;

const withSunColor = (source: string) => source.replace("float skyHazePhase(", "// The sunlight's colour as the air leaves it, from the disc.\nvec3 skySunColor() { return skyDisc.rgb / max(max(skyDisc.r, max(skyDisc.g, skyDisc.b)), 1e-4); }\nfloat skyHazePhase(");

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
${withSunColor(SKY_FUNCTIONS)}
void main(void) {
  vec3 color = skyRadiance(normalize(vDirection), true);
  if (skyLight.a < 0.5) {
    // A display-space view has no tone curve after it: roll the brightest off, then encode.
    vec3 over = max(color - 0.7, 0.0);
    color = pow(min(color, 0.7) + 0.3 * over / (over + 0.3), vec3(1.0 / 2.2));
  }
  gl_FragColor = vec4(color, 1.0);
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
${withSunColor(SKY_FUNCTIONS)}
void main(void) {
  // Without the disc: the sun's light reaches surfaces from its Directional Light.
  gl_FragColor = vec4(skyRadiance(normalize(axisZ + axisX * (vUV.x * 2.0 - 1.0) + axisY * (vUV.y * 2.0 - 1.0)), false), 1.0);
}
`;
