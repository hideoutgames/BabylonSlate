// The reflection term's includes, which Babylon's own combiner draws from the shader store.
import "@babylonjs/core/Shaders/ShadersInclude/helperFunctions";
import "@babylonjs/core/Shaders/ShadersInclude/pbrBRDFFunctions";
import "@babylonjs/core/Shaders/ShadersInclude/screenSpaceRayTrace";
import { OCCLUSION_VISIBLE, occlusionDepthGlsl, type OcclusionDepth } from "./ambient-occlusion-shader";

/** What one scene effects compose applies: the effects of the plan composed onto the scene colour. */
export interface SpatialComposeTerms {
  ambientOcclusion: boolean;
  /** Real-Time Reflections, with the camera's projection kind and the scene's handedness. */
  reflections: { orthographic: boolean; rightHanded: boolean } | null;
  volumetricLighting: boolean;
  /** Scene Linear colour; Display Space decodes and encodes it with the 2.2 power. */
  linear: boolean;
  /**
   * Occlusion and volumetric lighting at the same resolution: their upsamples tap the same depth texels, which the fog's
   * takes from the occlusion's reads instead of fetching them again (the same values, so the same image).
   */
  sharedUpsample?: boolean;
  /**
   * Where the occlusion's depth comes from: the scene's own is read as `sceneDepthSampler`, the geometry pass's staying
   * `depthSampler`.
   */
  occlusionDepth?: OcclusionDepth;
  /** The geometry pass may not have drawn while no effect needs it: `reflectionActive` 0 leaves its buffers unread. */
  geometryIdles?: boolean;
}

/** A depth-weighted four-tap upsample of `sampler` (at `texel`) around the full-resolution pixel of depth `depth`. */
function upsampleTaps(texel: string, read: (at: string) => string, tapDepth: (at: string, index: number) => string, add: string): string {
  return [[0, 0], [1, 0], [0, 1], [1, 1]].map(([x, y], index) => `{
  vec2 tap = start + vec2(${x}.0, ${y}.0) * ${texel};
  ${tapDepth("tap", index)}
  float weight = ${x ? "fraction.x" : "(1.0-fraction.x)"} * ${y ? "fraction.y" : "(1.0-fraction.y)"} / (1.0 + 100.0 * abs(tapDepth - depth) / max(depth, 0.1));
  ${add.replace("$value", read("tap"))}
  total += weight;
}`).join("\n");
}

/**
 * Declares `occluded`: linear colour under ambient occlusion. Occlusion hides the light that comes from all around, not
 * the sun's or a lamp's, which shadows already hide: a surface as bright as one in direct light keeps most of it, so a
 * sunlit floor stays clean beside a wall and the shade beneath it still darkens.
 */
const OCCLUDED_GLSL = `vec3 occluded(vec3 color, float visibility) {
  return color * mix(visibility, 1.0, 0.7 * smoothstep(0.12, 0.6, dot(color, vec3(0.2126, 0.7152, 0.0722))));
}
`;

/**
 * Declares `occlusionVisibility`: occlusion's depth-weighted four-tap upsample at a full-resolution pixel, from the
 * reduced-resolution result (`aoSampler`, `aoTexelSize`) and the depth it was made from (`depthSampler`); and
 * `occluded`, which applies it.
 */
export function occlusionUpsampleGlsl(from: OcclusionDepth, depthSampler = "depthSampler"): string {
  return `uniform sampler2D ${depthSampler};
uniform sampler2D aoSampler;
uniform vec2 aoTexelSize;
${OCCLUDED_GLSL}${occlusionDepthGlsl(from, depthSampler)}float occlusionVisibility(vec2 uv) {
  // The filtered read covers the four texels the upsample taps.
  if (textureLod(aoSampler, uv, 0.0).r > ${OCCLUSION_VISIBLE}) return 1.0;
  float depth = aoDistance(uv);
  if (depth < 0.000001 || depth > 1e8) return 1.0;
  vec2 grid = uv / aoTexelSize - vec2(0.5);
  vec2 fraction = fract(grid);
  vec2 start = (floor(grid) + vec2(0.5)) * aoTexelSize;
  float visibility = 0.0;
  float total = 0.0;
${upsampleTaps("aoTexelSize", (at) => `textureLod(aoSampler, ${at}, 0.0).r`, (at) => `float tapDepth = aoDistance(${at});`, "visibility += $value * weight;")}
  return visibility / max(total, 0.000001);
}
`;
}

/**
 * The full-resolution pass, where no Display Color pass applies them (`spatialTermsGlsl`), composing ambient occlusion, Real-Time Reflections and volumetric lighting onto the
 * scene colour (`textureSampler`), in that order, in linear colour: occlusion darkens it, the reflection blends
 * over it by Fresnel where the surface reflects, and the fog attenuates and adds. Each term is the one its own pass
 * applied before the passes merged: the occlusion's and fog's depth-weighted four-tap upsamples of their
 * reduced-resolution results (`aoSampler`, `fogSampler`) and Babylon's reflection combiner (`reflectionSampler`, its
 * blurred trace of the scene colour before occlusion). Only the colour between them no longer passes through a
 * half-float target, nor, in Display Space, through the 2.2 power between each term.
 *
 * Uniforms: `aoTexelSize`; `reflectionTerms` (strength, specular falloff exponent, reflectivity threshold),
 * `projection`, `invProjectionMatrix`, `view`, `reflectionActive`; `fogTexelSize`, `cameraFar`, `fogActive` (0 while the march idles: its
 * target then holds nothing to read).
 */
export function spatialComposeShader(terms: SpatialComposeTerms): string {
  const { ambientOcclusion: ao, reflections, volumetricLighting: fog, linear } = terms;
  // Display Space reflections alone leave a pixel that does not reflect as it was, unconverted (Babylon's combiner).
  const reflectionsAlone = !!reflections && !ao && !fog;
  const { declarations, reflectivity, body } = spatialTermsGlsl(terms);
  const decoded = linear ? "base.rgb" : reflectionsAlone ? "pow(base.rgb, vec3(2.2))" : "pow(max(base.rgb, vec3(0.0)), vec3(2.2))";
  const encoded = linear ? "color" : fog ? "pow(max(color, vec3(0.0)), vec3(1.0 / 2.2))" : "pow(color, vec3(1.0 / 2.2))";
  return `${reflections ? "#include<helperFunctions>\n" : ""}varying vec2 vUV;
uniform sampler2D textureSampler;
${declarations}
void main() {
vec4 base = texture2D(textureSampler, vUV);
${reflectivity}
${reflectionsAlone ? "if (!reflects) { gl_FragColor = base; return; }" : ""}
vec3 color = ${decoded};
${body}
gl_FragColor = vec4(${encoded}, base.a);
}
`;
}

/**
 * The compose's terms for any pass that applies them, over a linear `vec3 color` at `vUV`: `declarations` (outside
 * `main`; with reflections they need Babylon's `helperFunctions` before them), then in `main` `reflectivity`, which
 * declares `reflects`, and `body`, which changes `color`.
 */
export function spatialTermsGlsl(terms: SpatialComposeTerms): { declarations: string; reflectivity: string; body: string } {
  const { ambientOcclusion: ao, reflections, volumetricLighting: fog } = terms;
  const sceneDepth = ao && terms.occlusionDepth === "scene";
  const declarations = reflections || fog || (ao && !sceneDepth) ? ["uniform sampler2D depthSampler;"] : [];
  if (sceneDepth) declarations.push(occlusionUpsampleGlsl("scene", "sceneDepthSampler"));
  else if (ao) declarations.push("uniform sampler2D aoSampler;", "uniform vec2 aoTexelSize;", OCCLUDED_GLSL);
  if (fog) declarations.push("uniform sampler2D fogSampler;", "uniform vec2 fogTexelSize;", "uniform float cameraFar;", "uniform float fogActive;");
  if (reflections) {
    if (terms.geometryIdles) declarations.push("uniform float reflectionActive;");
    if (reflections.orthographic) declarations.unshift("#define ORTHOGRAPHIC_CAMERA");
    if (reflections.rightHanded) declarations.unshift("#define SSRAYTRACE_RIGHT_HANDED_SCENE");
    declarations.push(
      "uniform sampler2D reflectionSampler;", "uniform sampler2D normalSampler;", "uniform sampler2D reflectivitySampler;",
      "uniform vec4 reflectionTerms;", "uniform mat4 projection;", "uniform mat4 invProjectionMatrix;", "uniform mat4 view;",
      "#include<pbrBRDFFunctions>", "#include<screenSpaceRayTrace>",
    );
  }
  const reflectivity = reflections ? `vec4 reflectivity = texture2D(reflectivitySampler, vUV);
bool reflects = ${terms.geometryIdles ? "reflectionActive > 0.5 && " : ""}max(reflectivity.r, max(reflectivity.g, reflectivity.b)) > reflectionTerms.z;` : "";
  const body: string[] = [];
  // The occlusion's depth reads, kept for the fog's upsample at the same resolution.
  const shared = !!terms.sharedUpsample && ao && fog && !sceneDepth;
  if (shared) body.push("float sharedDepth = abs(texture2D(depthSampler, vUV).r);\nfloat sharedTapDepth0 = 0.0;\nfloat sharedTapDepth1 = 0.0;\nfloat sharedTapDepth2 = 0.0;\nfloat sharedTapDepth3 = 0.0;");
  if (sceneDepth) body.push("color = occluded(color, occlusionVisibility(vUV));");
  else if (ao)
    body.push(`// The filtered read covers the four texels the upsample taps.
if (textureLod(aoSampler, vUV, 0.0).r <= ${OCCLUSION_VISIBLE}${shared ? " || fogActive > 0.5" : ""}) {
float depth = ${shared ? "sharedDepth" : "abs(textureLod(depthSampler, vUV, 0.0).r)"};
vec2 grid = vUV / aoTexelSize - vec2(0.5);
vec2 fraction = fract(grid);
vec2 start = (floor(grid) + vec2(0.5)) * aoTexelSize;
float visibility = 0.0;
float total = 0.0;
${upsampleTaps("aoTexelSize", (at) => `textureLod(aoSampler, ${at}, 0.0).r`, (at, index) => `float tapDepth = abs(textureLod(depthSampler, ${at}, 0.0).r);${shared ? ` sharedTapDepth${index} = tapDepth;` : ""}`, "visibility += $value * weight;")}
visibility = visibility / max(total, 0.000001);
if (depth < 0.000001) { visibility = 1.0; }
color = occluded(color, visibility);
}`);
  if (reflections)
    body.push(`if (reflects) {
vec3 SSR = texture2D(reflectionSampler, vUV).rgb;
vec2 texSize = vec2(textureSize(depthSampler, 0));
vec3 csNormal = texelFetch(normalSampler, ivec2(vUV * texSize), 0).xyz;
csNormal = csNormal * 2.0 - 1.0;
csNormal = (view * vec4(csNormal, 0.0)).xyz;
float depth = texelFetch(depthSampler, ivec2(vUV * texSize), 0).r;
vec3 csPosition = computeViewPosFromUVDepth(vUV, depth, projection, invProjectionMatrix);
// An orthographic camera's view rays are parallel, as its trace takes them.
vec3 csViewDirection = ${reflections.orthographic ? "normalize(vec3(0.0, 0.0, csPosition.z))" : "normalize(csPosition)"};
vec3 F0 = reflectivity.rgb;
vec3 fresnel = fresnelSchlickGGX(max(dot(csNormal, -csViewDirection), 0.0), F0, vec3(1.0));
vec3 reflectionMultiplier = clamp(pow(fresnel * reflectionTerms.x, vec3(reflectionTerms.y)), 0.0, 1.0);
color = color * (1.0 - reflectionMultiplier) + SSR * reflectionMultiplier;
}`);
  if (fog)
    body.push(`if (fogActive > 0.5) {
float depth = min(${shared ? "sharedDepth" : "abs(textureLod(depthSampler, vUV, 0.0).r)"}, 65000.0);
if (depth < 0.000001) { depth = cameraFar; }
vec2 grid = vUV / fogTexelSize - vec2(0.5);
vec2 fraction = fract(grid);
vec2 start = (floor(grid) + vec2(0.5)) * fogTexelSize;
vec4 fog = vec4(0.0);
float total = 0.0;
${upsampleTaps("fogTexelSize", (at) => `textureLod(fogSampler, ${at}, 0.0)`, (at, index) => `float tapDepth = min(${shared ? `sharedTapDepth${index}` : `abs(textureLod(depthSampler, ${at}, 0.0).r)`}, 65000.0);
  if (tapDepth < 0.000001) { tapDepth = cameraFar; }`, "fog += $value * weight;")}
fog /= max(total, 0.000001);
color = color * fog.a + fog.rgb;
}`);
  return { declarations: declarations.join("\n"), reflectivity, body: body.join("\n") };
}
