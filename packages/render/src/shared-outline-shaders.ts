import { ShaderStore } from "@babylonjs/core/Engines/shaderStore";
import { EngineStore } from "@babylonjs/core/Engines/engineStore";
import { selectionVertexShader } from "@babylonjs/core/Shaders/selection.vertex";
import "@babylonjs/core/Shaders/selection.fragment";
import "@babylonjs/core/Shaders/postprocess.vertex";
import { SHARED_OUTLINE_ATTRIBUTE, SHARED_OUTLINE_GROUPS } from "./shared-outline";
import { SHARED_OUTLINE_STROKE_INCLUDE, SHARED_OUTLINE_TILE } from "./shared-outline-stroke";
import { checkedShader } from "./checked-shader";
import { latticeShaderDeclarations, latticeShaderFunctions, LATTICE_WORLD_POSITION_PATTERN, latticeWorldPositionCode } from "./lattice-deformer-shader";

export const SHARED_OUTLINE_MASK_SHADER = "hapticSharedOutlineMask";
export const SHARED_OUTLINE_COMPOSE_SHADER = "hapticSharedOutlineCompose";
/** Marks the blocks of pixels a silhouette runs through or beside (`SHARED_OUTLINE_TILE`), one channel a group. */
export const SHARED_OUTLINE_TILES_SHADER = "hapticSharedOutlineTiles";
/**
 * Copies the scene's depth into the strict mask's own, so its pass draws no occluder that depth holds. A multisampled
 * scene leaves each pixel one sample's depth, up to half a pixel off its centre, where the mask's draws are: beside every
 * step in depth some pixels hold the surface on its other side, which would hide what the mask draws there and dot its
 * seams and silhouettes. The farthest of a pixel and its neighbours (`sampleSpread`) hides nothing the pixel shows.
 */
export const SHARED_OUTLINE_DEPTH_SEED_SHADER = "hapticSharedOutlineDepthSeed";

function maskVertex(source: string): string {
  const scene = EngineStore.LastCreatedScene;
  if (!scene) throw new Error("Outline shaders require a Scene.");
  source = checkedShader(source, "outline lattice stage")
    .replace("#define CUSTOM_VERTEX_DEFINITIONS", latticeShaderDeclarations() + latticeShaderFunctions(scene))
    .replace(new RegExp(LATTICE_WORLD_POSITION_PATTERN), "$1" + latticeWorldPositionCode()).value;
  const declarations = `
#ifdef VERTEXALPHA
attribute vec4 color;
#endif
#ifdef HAPTIC_VERTEX_ALPHA
varying float vOutlineAlpha;
#endif
#ifdef HAPTIC_OPACITY
uniform mat4 opacityMatrix;
varying vec2 vOutlineOpacityUV;
#endif
`;
  return declarations + source.replaceAll("instanceSelectionId", SHARED_OUTLINE_ATTRIBUTE)
    .replaceAll("#ifdef INSTANCES", "#if defined(INSTANCES) && !defined(THIN_INSTANCES)")
    .replace("#ifdef UV1\nvUV=", "#ifdef HAPTIC_DIFFUSE_UV1\nvUV=")
    .replace("#ifdef UV2\nvUV=", "#ifdef HAPTIC_DIFFUSE_UV2\nvUV=")
    .replace("#include<morphTargetsVertexGlobal>", "#ifdef VERTEXALPHA\nvec4 colorUpdated=color;\n#endif\n#include<morphTargetsVertexGlobal>")
    // World materials use zero for a missing requested UV set. Stock selection
    // instead substitutes UV2, which can invent cutout holes in the mask.
    .replace("#include<clipPlaneVertex>", `#if defined(ALPHATEST) && !defined(HAPTIC_DIFFUSE_UV1) && !defined(HAPTIC_DIFFUSE_UV2)\nvUV=vec2(diffuseMatrix*vec4(0.0,0.0,1.0,0.0));
#endif
#ifdef HAPTIC_OPACITY
#ifdef HAPTIC_OPACITY_UV1
vOutlineOpacityUV=(opacityMatrix*vec4(uvUpdated,1.0,0.0)).xy;
#elif defined(HAPTIC_OPACITY_UV2)
vOutlineOpacityUV=(opacityMatrix*vec4(uv2Updated,1.0,0.0)).xy;
#else
vOutlineOpacityUV=(opacityMatrix*vec4(vec2(0.0),1.0,0.0)).xy;
#endif
#endif
#ifdef HAPTIC_VERTEX_ALPHA
vOutlineAlpha=1.0;
#ifdef VERTEXALPHA
vOutlineAlpha*=colorUpdated.a;
#endif
#ifdef INSTANCESCOLOR
vOutlineAlpha*=instanceColor.a;
#endif
#endif
#include<clipPlaneVertex>`);
}

/** Native deformation with owned regular-instance IDs and whole-actor thin IDs. */
export function registerSharedOutlineShaders(): void {
  ShaderStore.ShadersStore[`${SHARED_OUTLINE_DEPTH_SEED_SHADER}PixelShader`] = `
varying vec2 vUV;
uniform sampler2D sceneDepth;
// A texel's size where the scene is multisampled, else zero, and whether its depth is reversed.
uniform vec3 sampleSpread;
float sceneDepthAt(vec2 offset) { return texture2DLodEXT(sceneDepth, vUV + offset * sampleSpread.xy, 0.0).r; }
void main(void) {
  gl_FragColor = vec4(0.0);
  float depth = sceneDepthAt(vec2(0.0));
  if (sampleSpread.x > 0.0) {
    vec4 beside = vec4(sceneDepthAt(vec2(-1.0, 0.0)), sceneDepthAt(vec2(1.0, 0.0)), sceneDepthAt(vec2(0.0, -1.0)), sceneDepthAt(vec2(0.0, 1.0)));
    depth = sampleSpread.z > 0.5 ? min(depth, min(min(beside.x, beside.y), min(beside.z, beside.w)))
      : max(depth, max(max(beside.x, beside.y), max(beside.z, beside.w)));
  }
  gl_FragDepth = depth;
}`;
  ShaderStore.ShadersStore[`${SHARED_OUTLINE_TILES_SHADER}PixelShader`] = `
uniform vec2 screenSize;
uniform vec3 activeGroups;
// How far around its block a tile looks for each group (\`strokeTileReach\`).
uniform vec3 tileReach;
uniform vec4 strokeAreas[${SHARED_OUTLINE_GROUPS.length}];
${SHARED_OUTLINE_GROUPS.map((group) => `uniform sampler2D ${group}Mask;`).join("\n")}
vec3 outlineTexelOff(sampler2D mask, ivec2 at, vec3 own) { return abs(texelFetch(mask, clamp(at, ivec2(0), ivec2(screenSize) - 1), 0).rgb - own); }
// Whether the mask holds more than one identity, or one and none, in the block at \`first\` and \`reach\` around it. The
// reads of a row stand written out and are judged together: a read that a loop or a test waits for alone holds the GPU
// for its whole latency, and a block inside one shape needs every read.
float outlineTileMark(sampler2D mask, ivec2 first, int reach) {
  vec3 own = texelFetch(mask, clamp(first, ivec2(0), ivec2(screenSize) - 1), 0).rgb;
  for (int y = -reach; y < ${SHARED_OUTLINE_TILE} + reach; ++y) {
    vec3 off = ${Array.from({ length: SHARED_OUTLINE_TILE + 2 }, (_, column) => `outlineTexelOff(mask, first + ivec2(${column - 1}, y), own)`).join("\n      + ")};
    for (int x = 2; x <= reach; ++x)
      off += outlineTexelOff(mask, first + ivec2(-x, y), own) + outlineTexelOff(mask, first + ivec2(${SHARED_OUTLINE_TILE - 1} + x, y), own);
    if (off != vec3(0.0)) return 1.0;
  }
  return 0.0;
}
void main(void) {
  ivec2 first = ivec2(gl_FragCoord.xy) * ${SHARED_OUTLINE_TILE};
  vec2 from = vec2(first), to = from + ${SHARED_OUTLINE_TILE}.0;
  vec3 marks = vec3(0.0);
  ${SHARED_OUTLINE_GROUPS.map((group, index) => `if (activeGroups[${index}] > 0.5 && all(lessThanEqual(from, strokeAreas[${index}].zw)) && all(greaterThanEqual(to, strokeAreas[${index}].xy)))
    marks[${index}] = outlineTileMark(${group}Mask, first, int(tileReach[${index}]));`).join("\n  ")}
  gl_FragColor = vec4(marks, 1.0);
}`;
  ShaderStore.ShadersStore[`${SHARED_OUTLINE_MASK_SHADER}VertexShader`] =
    maskVertex(selectionVertexShader.shader);
  ShaderStore.ShadersStore[`${SHARED_OUTLINE_MASK_SHADER}PixelShader`] = `
#if defined(INSTANCES) && !defined(THIN_INSTANCES)
flat varying float vSelectionId;
#else
uniform float selectionId;
#endif
uniform sampler2D styleSampler;
uniform vec2 tableSize;
uniform float discardNonmembers;
uniform float alphaCutoff;
uniform float coverageAlpha;
uniform vec3 coverageMode;
uniform float coverageDiffuse;
#ifdef HAPTIC_DIFFUSE
varying vec2 vUV;
uniform sampler2D diffuseSampler;
#endif
#ifdef HAPTIC_OPACITY
varying vec2 vOutlineOpacityUV;
uniform sampler2D opacitySampler;
uniform vec3 opacityOptions;
#endif
#ifdef HAPTIC_VERTEX_ALPHA
varying float vOutlineAlpha;
#endif
#include<clipPlaneFragmentDeclaration>
void main(void) {
  #include<clipPlaneFragment>
  float coverage = coverageAlpha;
  #ifdef HAPTIC_DIFFUSE
  float diffuseAlpha = texture2D(diffuseSampler, vUV).a;
  if (coverageMode.x > 0.5 && diffuseAlpha < alphaCutoff) discard;
  if (coverageDiffuse > 0.5) coverage *= diffuseAlpha;
  #endif
  #ifdef HAPTIC_OPACITY
  vec4 opacityMap = texture2D(opacitySampler, vOutlineOpacityUV);
  if (opacityOptions.y > 0.5) {
    if (opacityOptions.z > 0.5) coverage = clamp(dot(opacityMap.rgb, vec3(0.2126,0.7152,0.0722)),0.0,1.0);
    else coverage *= dot(opacityMap.rgb, vec3(0.3,0.59,0.11));
  } else coverage *= opacityMap.a;
  coverage *= opacityOptions.x;
  #endif
  #ifdef HAPTIC_VERTEX_ALPHA
  coverage *= vOutlineAlpha;
  #endif
  if ((coverageMode.z > 0.5 && coverage <= 0.0) || (coverageMode.y > 0.5 && coverage < alphaCutoff)) discard;
  #if defined(INSTANCES) && !defined(THIN_INSTANCES)
  float id = vSelectionId;
  #else
  float id = selectionId;
  #endif
  vec2 tableUV = (vec2(mod(id, tableSize.x), floor(id / tableSize.x)) + 0.5) / tableSize;
  if (texture2D(styleSampler, tableUV).a <= 0.0) {
    if (discardNonmembers > 0.5) discard;
    id = 0.0;
  }
  gl_FragColor = vec4(mod(id, 256.0), mod(floor(id / 256.0), 256.0), floor(id / 65536.0), 255.0) / 255.0;
}`;
  // The stroke's one copy (`shared-outline-stroke.ts`), which a Display Color pass that composites it includes too.
  ShaderStore.ShadersStore[`${SHARED_OUTLINE_COMPOSE_SHADER}PixelShader`] = `
varying vec2 vUV;
#include<${SHARED_OUTLINE_STROKE_INCLUDE}>
void main(void) { gl_FragColor = ${SHARED_OUTLINE_STROKE_INCLUDE}(vUV); }
`;
}
