import { Camera } from "@babylonjs/core/Cameras/camera";
import {
  NodeMaterialBlockConnectionPointTypes as Types,
} from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockConnectionPointTypes";
import { NodeMaterialBlockTargets } from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockTargets";
import { NodeMaterial, type NodeMaterialDefines } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { NodeMaterialBlock } from "@babylonjs/core/Materials/Node/nodeMaterialBlock";
import type { NodeMaterialConnectionPoint } from "@babylonjs/core/Materials/Node/nodeMaterialBlockConnectionPoint";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { ThinTexture } from "@babylonjs/core/Materials/Textures/thinTexture";
import type { Effect } from "@babylonjs/core/Materials/effect";
import type { Material } from "@babylonjs/core/Materials/material";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import type { Scene } from "@babylonjs/core/scene";
import type { NodeMaterialBuildState } from "@babylonjs/core/Materials/Node/nodeMaterialBuildState";
import { RegisterClass } from "@babylonjs/core/Misc/typeStore";
import { createDefaultWaterDefinition, UNITS_PER_METRE, WATER_BLEND_COLOR_PARTNERS, waterStyleDefinition, type WaterDefinition } from "@haptic/core";
import { drawnWaterStyling, sceneWaterQualityDeviceClamp } from "./render-settings";
import { octaveHelper, sparkleHelper, STYLE_UNIFORM } from "./water-style-source";
import type { WaterContactField } from "./water-contact-field";
import { WATER_FIELD_SHORE_RANGE as SHORE, WATER_FIELD_TERRAIN_ALPHA, type WaterField } from "./water-field";
import {
  aerialPerspectiveSource, causticsHelper, contactRange, FOAM_TILES, foamHelpers, fresnelSource, horizonHazeSource, horizonLiftSource, marchSource, meshVertexWaves, placeholderField, placeSource, planarLookupSource, reflectionKeepSource, REMOVAL_HELPER, sceneWaterBindingData,
  sceneWaterNodeLighting, selectWaterRemovals, shorelineSource, silhouetteFallbackSource, slopeVarianceSource, stripShaderComments, transmittanceSource, waterAbsorption, waterBlendCullSource,
  waterEdgeSource,
  sceneWaterBodyLight, WATER_BLEND_ATTRIBUTE_CONDITION, WATER_BLEND_DEFINE, WATER_CLOCK_UNIFORM, WATER_FAR_ROUGHNESS, WATER_GLINT_SLOPE_SHARE, WATER_GLOSS_FALLOFF, WATER_GPU_WAVES_DEFINE, WATER_LOST_SLOPE_SHARE,
  WATER_NODE_BLEND_DEFINE, WATER_ORIGIN_UNIFORM as ORIGIN_UNIFORM, WATER_REMOVAL_BOUNDS_UNIFORMS, WATER_REMOVAL_SHAPE_UNIFORMS, WATER_REMOVAL_SLOTS, WATER_REMOVAL_UNIFORMS, waterRemovalBounds, type WaterRemovalCandidate,
} from "./water-material";
import type { CompilesForEnvironment } from "./mesh-environment";
import { waterPlanarReflectionForCamera } from "./water-planar-reflection";
import { bindWaterPattern, declareWaterPattern, emitWaterPattern } from "./water-pattern";
import { waterRemovalShapeVector } from "./water-removal-mesh";
import {
  PLANAR_REACH, REFRACTION_DEPTH_CAP, REFRACTION_FAR, REFRACTION_SHIFT as BUILT_IN_REFRACTION_SHIFT, REFRACTION_SHIFT_PX as BUILT_IN_REFRACTION_SHIFT_PX,
  SSR_FRESNEL_FADE, UPM, WATER_DETAIL_DEFINE, WATER_DETAIL_LEVELS, WATER_EFFECTS_GEOMETRY_DEFINE, WATER_REFRACTION_SCALE, fm,
} from "./water-shader-defines";
import { geometryOutputWrite } from "./geometry-surface-output-block";
import { bindSceneFog, bindSceneFogColor, emitSceneFogFactor, emitSceneFogTint } from "./scene-fog-block";
import { isSpatialGeometryPass } from "./spatial-geometry-passes";
import { isSkyboxMesh, skyboxLightingCube } from "./skybox";
import { WATER_SCENE_COPY_SKY_DEPTH, isMainWaterPass, waterSceneCopyForPass } from "./water-scene-copy";
import {
  ownershipSource, VERTEX_SEAM_OVERLAP, WATER_OWNERSHIP_DECLARATION, WATER_OWNERSHIP_DEFINE, WATER_OWNERSHIP_UNIFORM, writeOwnershipView,
} from "./water-blend-ownership";
import {
  declareWaterAttributes, emitWaterSurfaceVaryings, isBlendingWaterSurface, isWaterSurfaceMesh, WATER_DATA_VARYING, WATER_DEPTH_PRE_PASS_DEFINE,
  WATER_FLOW_VARYING, WATER_SURFACE_DEFINE,
} from "./water-surface-block";
import { WATER_DEBUG_NO_FOAM_DEFINE, waterDebugOff } from "./water-debug";
import { unfittedCameraFar } from "./ortho-depth-fit";
import { bindUniformValues, uniformValues } from "./uniform-values";

/**
 * The water nodes' fragment blocks: Water Foam, Water Depth Fade, Water Scene Color and Water Reflection. Each reads
 * the water surface it draws through `meshWaterNodeSurface` (the asset, and the terrain and contact fields its water
 * mesh keeps for it) and the view's scene copy for the pass being drawn; on any other mesh (a material preview) every
 * output keeps a neutral value. Their per-pixel wave inputs (Wave Height, Crest Foam, Normal) come from the graph's
 * Water Waves block when the graph holds one.
 */

/** What a Custom Material's water nodes read for one water mesh; the water mesh owns it. */
export interface WaterNodeSurface {
  readonly water: WaterDefinition;
  /** Terrain under the surface. */
  field: WaterField | null;
  /** Objects crossing the surface. */
  contacts: WaterContactField | null;
  /** The neighbours whose colours it mixes toward while blending, by slot (null where a slot is empty). */
  partners: readonly (WaterDefinition | null)[];
  /** Level (not a river or a volume tilted out of level), so it can take the view's planar reflection. */
  flat: boolean;
  /**
   * While blending, the per-pixel ownership inputs when the surface qualifies (`blendOwnership`: the Water Cut then
   * evaluates its seam per pixel, `WATER_OWNERSHIP_DEFINE`), else null (the per-vertex margin).
   */
  ownership?: Float32Array | null;
}
const nodeSurfaces = new WeakMap<AbstractMesh, WaterNodeSurface>();
/** Registers (or with null removes) what `mesh`'s Custom Material water nodes read. */
export function setMeshWaterNodeSurface(mesh: AbstractMesh, surface: WaterNodeSurface | null): void {
  if (!surface) { nodeSurfaces.delete(mesh); return; }
  nodeSurfaces.set(mesh, surface);
  // The placeholder bound for an empty field exists before the first draw: a texture added mid-frame changes the
  // scene's membership, and the view holds that frame.
  placeholderField(mesh.getScene());
}
export function meshWaterNodeSurface(mesh: AbstractMesh | null | undefined): WaterNodeSurface | null {
  return (mesh && nodeSurfaces.get(mesh)) || null;
}

/** The pass drawn has the view's scene copy (Water Scene Color, Water Depth Fade and the reflection march sample it). */
const WATER_NODE_COPY_DEFINE = "HAPTIC_WATER_NODE_COPY";
/** Water Reflection marches the copy for scene objects; its value is the march's step count. */
const WATER_NODE_SSR_DEFINE = "HAPTIC_WATER_SSR_STEPS";
/** Water Reflection samples an environment or skybox cube (`waterSkyCube`); otherwise it reflects the analytic sky. */
export const WATER_NODE_ENV_DEFINE = "HAPTIC_WATER_NODE_ENV";
/** Water Reflection reads the view's planar mirror (Planar quality, a flat body, Object Reflections on). */
const WATER_NODE_PLANAR_DEFINE = "HAPTIC_WATER_NODE_PLANAR";
const WATER_NODE_SCENE_SAMPLER = "hapticWaterSceneSampler";
const PLANAR_SAMPLER = "hapticWaterNodePlanarSampler";
/** (1 for this body's mirror, 1 for a display-encoded mirror, `PLANAR_REACH`, 0) and the mirror's view-projection. */
const PLANAR_UNIFORM = "hapticWaterNodePlanar";
const PLANAR_MATRIX = "hapticWaterNodePlanarMatrix";
const WATER_NODE_ENV_SAMPLER = "hapticWaterNodeEnvSampler";
const FIELD_SAMPLER = "hapticWaterFieldSampler";
const CONTACT_SAMPLER = "hapticWaterContactSampler";
const FIELD_UNIFORMS = ["hapticWaterFieldBounds", "hapticWaterFieldInfo", "hapticWaterFieldStep", "hapticWaterContactBounds", "hapticWaterContactInfo"] as const;
/** (Foam Width, Contact Foam Width, contact and shore foam strength, Depth Color Distance). */
const FOAM_UNIFORM = "hapticWaterNodeFoamTerms";
/** (Surface Foam, how far the wind draws the foam into streaks by the Water Style, 0, 0). */
const LACE_UNIFORM = "hapticWaterNodeLace";
/** Metres of water below which no caustics are drawn: they have blurred out, and the water hides what is there. */
const CAUSTICS_DEPTH = 8;
/** (strength of the caustics, 0, 0, 0). */
const CAUSTICS_UNIFORM = "hapticWaterNodeCaustics";
/** Water Depth Fade's per-channel absorption and path cap (`waterAbsorption`). */
const ABSORB_UNIFORM = "hapticWaterNodeAbsorb";
/** (how much of the bed the light scattered in the shallows hides, 0, 0, 0), by the Water Style. */
const SCATTER_UNIFORM = "hapticWaterNodeScatter";
const absorbScratch = new Float64Array(4);
/** (Refraction, Roughness, Reflection Strength, 1 for an orthographic view). */
const LOOK_UNIFORM = "hapticWaterNodeLook";
/** (1 / output width, 1 / output height, projection [0][0], projection [1][1]). */
const SCREEN_UNIFORM = "hapticWaterNodeScreen";
/** The march's own screen terms (`marchSource`): (1 / width, 1 / height, Refraction, march distance). */
const MARCH_UNIFORM = "hapticWaterScreen";
const SKY_UNIFORMS = ["hapticWaterNodeSky", "hapticWaterNodeHorizon", "hapticWaterNodeSun", "hapticWaterNodeSunColor", "hapticWaterNodeSunShape"] as const;
/** The water's haze (`waterHazeConstants`). */
const HAZE_UNIFORM = "hapticWaterNodeHaze";
/** (max LOD, RGBD, gamma space, level × scene environment intensity) and (1, ±1 y, ±1 z, LOD offset). */
const ENV_UNIFORMS = ["hapticWaterNodeEnv", "hapticWaterNodeEnvFlip"] as const;
const ENV_MATRIX = "hapticWaterNodeEnvMatrix";
/** Longest reflected ray the march follows (world units: 500 m), shortened to the view's far plane; as built-in water. */
const MARCH_DISTANCE = 500 * UNITS_PER_METRE;
/** Refraction: screen offset per unit of view-space tilt, per metre of water behind the surface (over its view depth in perspective), as built-in water bends it. */
const REFRACTION_SHIFT = BUILT_IN_REFRACTION_SHIFT * WATER_REFRACTION_SCALE;
const REFRACTION_SHIFT_PX = BUILT_IN_REFRACTION_SHIFT_PX.map((px) => px * WATER_REFRACTION_SCALE);
/** Bound where the pass has no copy or the variant has no cube: Babylon's empty texture. */
const EMPTY_TEXTURE = new ThinTexture(null);

const f = (n: number) => n.toFixed(6);
/** The scene copy's sky depth in world units, as `swSceneTexel` and `swSceneDepth` read it (read at build: the copy module may load after this one). */
const copySky = () => WATER_SCENE_COPY_SKY_DEPTH * UNITS_PER_METRE;
/** Binds GLSL-shaped node code: GLSL names the `U.` uniforms without a prefix. */
export function bind(code: string): string {
  return `${stripShaderComments(code.replace(/\bU\./g, ""))}\n`;
}

function declareSampler(state: NodeMaterialBuildState, name: string, kind: "2d" | "cube", define: string): void {
  if (state.samplers.includes(name)) return;
  state.samplers.push(name);
  const declaration = `uniform highp ${kind === "cube" ? "samplerCube" : "sampler2D"} ${name};`;
  state._samplerDeclaration += `#ifdef ${define}\n${declaration}\n#endif\n`;
}

/**
 * Fragment locals every water node starts from: `swnData` and `swnFlow` (neutral off a water mesh: no bank, 1 m deep,
 * still) and `swnPos`, the absolute world position of `position` (a Vector4 expression).
 */
export function surfaceLocals(position: string): string {
  return bind(`
vec4 swnData = vec4(0.0, ${fm(10000)}, ${fm(1)}, 0.0);
vec3 swnFlow = vec3(0.0);
`) + `#ifdef ${WATER_SURFACE_DEFINE}\nswnData = ${WATER_DATA_VARYING};\nswnFlow = ${WATER_FLOW_VARYING};\n#endif\n`
    + bind(`vec3 swnPos = ${position}.xyz + U.${ORIGIN_UNIFORM}.xyz;\n`);
}

/**
 * The terrain and contact fields, shared by the Water Cut and the look nodes, each worked out by whichever node asks
 * first and kept for the others (every node asks at the pixel's own point and wave height): `swnField` gives (on, terrain
 * depth below the rest surface, shoreline distance, known terrain), `swnContact` the signed distance to the nearest object
 * at a wave height, and `swnEdges` (`edgeSource`) what meets the water there: (water below the surface, the edge and
 * open-water fades, distance from the shoreline, known terrain).
 */
export function emitFieldHelpers(state: NodeMaterialBuildState): void {
  for (const name of [...FIELD_UNIFORMS, ORIGIN_UNIFORM, FOAM_UNIFORM]) state._emitUniformFromString(name, Types.Vector4);
  declareSampler(state, FIELD_SAMPLER, "2d", WATER_SURFACE_DEFINE);
  declareSampler(state, CONTACT_SAMPLER, "2d", WATER_SURFACE_DEFINE);
  const taps = `
vec4 swnFieldTap(vec2 uv) { return textureLod(${FIELD_SAMPLER}, uv, 0.0); }
vec4 swnContactTap(vec2 uv) { return textureLod(${CONTACT_SAMPLER}, uv, 0.0); }
`;
  const code = `
vec4 swnFieldKept = vec4(0.0);
bool swnFieldKnown = false;
vec4 swnField(vec2 xz) {
  if (swnFieldKnown) { return swnFieldKept; }
  vec2 uv = (xz - U.hapticWaterFieldBounds.xy) * U.hapticWaterFieldBounds.zw;
  vec4 tap = swnFieldTap(uv);
  vec2 edge = min(uv, vec2(1.0) - uv) / max(U.hapticWaterFieldStep.xy * 3.0, vec2(0.000001));
  float on = U.hapticWaterFieldInfo.x * clamp(min(edge.x, edge.y), 0.0, 1.0);
  float span = U.hapticWaterFieldStep.z;
  float coarse = mix(U.hapticWaterFieldInfo.z, U.hapticWaterFieldInfo.w, tap.g);
  float fine = U.hapticWaterFieldInfo.y + tap.b * span;
  float top = U.hapticWaterFieldInfo.y + span;
  float depth = mix(fine, coarse, smoothstep(top - ${fm(0.8)}, top - ${fm(0.2)}, fine));
  swnFieldKept = vec4(on, depth, mix(${f(SHORE[0])}, ${f(SHORE[1])}, tap.r), tap.a * on);
  swnFieldKnown = true;
  return swnFieldKept;
}
float swnContactKept = 0.0;
bool swnContactKnown = false;
float swnContact(vec2 xz, float height) {
  if (swnContactKnown) { return swnContactKept; }
  vec2 uv = (xz - U.hapticWaterContactBounds.xy) * U.hapticWaterContactBounds.zw;
  float on = U.hapticWaterContactInfo.x * step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0);
  // Off the field (most of an open sea) the tap goes unused: skip it.
  vec4 tap = vec4(0.5);
  if (on > 0.0) { tap = swnContactTap(uv); }
  float layer = (clamp(height / max(${fm(0.001)}, U.hapticWaterContactInfo.z), -1.0, 1.0) * 0.5 + 0.5) * 3.0;
  vec4 weights = max(vec4(0.0), vec4(1.0) - abs(vec4(0.0, 1.0, 2.0, 3.0) - vec4(layer)));
  swnContactKept = mix(1.0, dot(tap, weights) * 2.0 - 1.0, on) * U.hapticWaterContactInfo.y;
  swnContactKnown = true;
  return swnContactKept;
}
vec4 swnEdgesKept = vec4(0.0);
bool swnEdgesKnown = false;
vec4 swnEdges(vec3 swnPos, vec4 swnData, float swnHeight) {
  if (swnEdgesKnown) { return swnEdgesKept; }${edgeSource("swnHeight")}
  swnEdgesKnown = true;
  return swnEdgesKept;
}
`;
  state._emitFunction("swnField", `#ifdef ${WATER_SURFACE_DEFINE}\n${taps}${bind(code)}#endif\n`, "");
}

/**
 * The scene copy's taps (`swSceneColor`, `swSceneDepth`, `swSceneTexel`, `swSceneTexelUv`), as built-in water's, and the
 * fragment's copy neighbourhood (`swCopyNear`, `swCopyBehind`): the depths of the four copy texels beside the fragment's
 * own (+x, −x, +y, −y), loaded once per fragment by whichever water node asks first and kept in private globals, so
 * Water Depth Fade (every fragment) and Water Scene Color (beside a silhouette) share one set of four loads. Every caller
 * passes the fragment's own, unbent copy uv. `swCopyBehind` picks the farthest of the four that lies behind the water
 * (beside an object, what lies beyond it rather than the object's own edge, which can lie just past the water): its
 * offset in copy texels and its depth, or no offset and the given depth when none does.
 */
function emitCopyHelpers(state: NodeMaterialBuildState): void {
  const s = WATER_NODE_SCENE_SAMPLER;
  state._emitUniformFromString(SCREEN_UNIFORM, Types.Vector4);
  state._emitUniformFromString(LOOK_UNIFORM, Types.Vector4);
  declareSampler(state, s, "2d", WATER_NODE_COPY_DEFINE);
  // Filtering blends the copy's depth (alpha) with its colour: a texel filtered far beyond its own depth took in open sky
  // beside it, whose colour water shows nothing of, so the texel's own colour stands there.
  const skyBlend = f(WATER_SCENE_COPY_SKY_DEPTH * 0.01);
  // The copy stores depth in metres (`WATER_SCENE_COPY_SKY_DEPTH`); `swSceneTexel` reads it back in world units.
  const behind = [["x", 1, 0], ["y", -1, 0], ["z", 0, 1], ["w", 0, -1]].map(([c, x, y]) =>
    `  if (swZ.${c} >= swBest) { swBest = swZ.${c}; swB = vec3(${f(x as number)}, ${f(y as number)}, swZ.${c}); }`).join("\n");
  const code = `
vec4 swSceneRaw(vec2 uv) {
  ivec2 swSize = textureSize(${s}, 0);
  return texelFetch(${s}, clamp(ivec2(uv * vec2(swSize)), ivec2(0), swSize - ivec2(1)), 0);
}
vec4 swSceneTexel(vec2 uv) {
  vec4 swRaw = swSceneRaw(uv);
  return vec4(swRaw.rgb, swRaw.a * ${UPM});
}
vec3 swSceneColor(vec2 uv) {
  vec4 swFiltered = textureLod(${s}, uv, 0.0);
  vec4 swOwn = swSceneRaw(uv);
  return swFiltered.a - swOwn.a > ${skyBlend} ? swOwn.rgb : swFiltered.rgb;
}
float swSceneDepth(vec2 uv) { return swSceneTexel(uv).a; }
vec2 swSceneTexelUv() { return 1.0 / vec2(textureSize(${s}, 0)); }
vec4 swCopyNearZ = vec4(0.0);
bool swCopyNearLoaded = false;
vec4 swCopyNear(vec2 uv) {
  if (!swCopyNearLoaded) {
    vec2 swT = swSceneTexelUv();
    swCopyNearZ = vec4(swSceneDepth(uv + vec2(swT.x, 0.0)), swSceneDepth(uv - vec2(swT.x, 0.0)), swSceneDepth(uv + vec2(0.0, swT.y)), swSceneDepth(uv - vec2(0.0, swT.y)));
    swCopyNearLoaded = true;
  }
  return swCopyNearZ;
}
vec3 swCopyBehind(vec2 uv, float waterZ, float z) {
  vec4 swZ = swCopyNear(uv);
  vec3 swB = vec3(0.0, 0.0, z);
  float swBest = waterZ;
${behind}
  return swB;
}
`;
  state._emitFunction("swSceneColor", `#ifdef ${WATER_NODE_COPY_DEFINE}\n${code}#endif\n`, "");
}

/**
 * The body of `swnEdges`: what meets the water at a pixel, as built-in water derives it: the shoreline under the waves
 * from four terrain taps (`shorelineSource`, where the asset has waves: `hapticWaterFieldStep.w`, above Medium Water
 * Shading Detail), and from it (`waterEdgeSource`) the water below this pixel's surface at `height` (the body's shelving
 * bank, the terrain where it is known), and the edge and open-water fades.
 */
function edgeSource(height: string): string {
  return `
vec4 swnGround = swnField(swnPos.xz);
float swnShore = swnGround.z;
float swnTerrainDepth = swnGround.y + ${height};${shorelineSource({
    tap: "swnFieldTap", uv: "((swnPos.xz - U.hapticWaterFieldBounds.xy) * U.hapticWaterFieldBounds.zw)",
    cond: `U.hapticWaterFieldStep.w > 0.0 && swnGround.w > ${f(WATER_FIELD_TERRAIN_ALPHA)}`, depth: "swnTerrainDepth", shore: "swnShore" })}${waterEdgeSource({
    known: "swnGround.w", on: "swnGround.x", shore: "swnShore", terrainDepth: "swnTerrainDepth", slope: "swShoreSlope", bank: "swnData.y", body: "swnData.z" })}
swnEdgesKept = vec4(swDepth, swEdgeFade * swOpenFade, swnShore, swnGround.w);
`;
}

/**
 * Defines every water node block sets: the surface data, the GPU wave path, the device-clamped Water Shading Detail
 * (`WATER_DETAIL_DEFINE`, which follows the Water quality revision as the other quality defines do) and the pass's
 * scene copy.
 */
export function prepareSurfaceDefines(defines: NodeMaterialDefines, material: NodeMaterial, mesh: AbstractMesh | undefined, copy: boolean): boolean {
  const surface = isWaterSurfaceMesh(mesh);
  defines.setValue(WATER_SURFACE_DEFINE, surface, true);
  defines.setValue(WATER_GPU_WAVES_DEFINE, surface && meshVertexWaves(mesh) !== null, true);
  const scene = material.getScene();
  defines.setValue(WATER_DETAIL_DEFINE, WATER_DETAIL_LEVELS[sceneWaterQualityDeviceClamp(scene).quality.shadingDetail], true);
  // An Opaque water Material draws there only for the scene's depth (Depth Fade): the copy may not be this frame's.
  const copied = copy && surface && isMainWaterPass(scene, scene.getEngine().currentRenderPassId) && material.needAlphaBlendingForMesh(mesh!);
  if (copy) defines.setValue(WATER_NODE_COPY_DEFINE, copied, true);
  return copied;
}

/** How strong the foam at shores and objects is, by Foam Amount: none at 0, and full from a tenth of it. */
function edgeFoamStrength(w: WaterDefinition): number {
  const smooth = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  return smooth(0, 0.1, w.foamAmount) * Math.max(w.foamAmount, 0.85);
}

/** Origin, look and foam terms and the terrain and contact fields of `mesh` (neutral placeholders off a water mesh). */
export function bindSurface(effect: Effect, scene: Scene, mesh: AbstractMesh | undefined): void {
  const surface = meshWaterNodeSurface(mesh), w = surface?.water, v = uniformValues;
  const origin = scene.floatingOriginMode ? scene.floatingOriginOffset : Vector3.ZeroReadOnly;
  v[0] = origin.x; v[1] = origin.y; v[2] = origin.z; v[3] = 0; bindUniformValues(effect, ORIGIN_UNIFORM);
  const ortho = scene.activeCamera?.mode === Camera.ORTHOGRAPHIC_CAMERA ? 1 : 0;
  v[0] = w?.refraction ?? 0; v[1] = w?.roughness ?? 0.1; v[2] = w?.reflectionStrength ?? 1; v[3] = ortho; bindUniformValues(effect, LOOK_UNIFORM);
  v[0] = w?.foamWidth ?? 0; v[1] = w?.contactFoamWidth ?? 0; v[2] = w ? edgeFoamStrength(w) : 0; v[3] = w?.depthColorDistance ?? 4 * UNITS_PER_METRE; bindUniformValues(effect, FOAM_UNIFORM);
  const field = surface?.field?.texture ? surface.field : null;
  effect.setTexture(FIELD_SAMPLER, field?.texture ?? placeholderField(scene));
  if (field) {
    const bounds = field.bounds, depth = field.depthRange, texel = field.texelSize;
    v[0] = bounds[0]!; v[1] = bounds[1]!; v[2] = bounds[2]!; v[3] = bounds[3]!; bindUniformValues(effect, "hapticWaterFieldBounds");
    v[0] = 1; v[1] = field.fineDepthMin; v[2] = depth[0]!; v[3] = depth[1]!; bindUniformValues(effect, "hapticWaterFieldInfo");
    // w: the asset has waves, which move the shoreline (`shorelineSource`).
    v[0] = texel[0]; v[1] = texel[1]; v[2] = field.fineDepthSpan; v[3] = (w?.waveHeight ?? 0) > 0 ? 1 : 0; bindUniformValues(effect, "hapticWaterFieldStep");
  } else {
    v[0] = 0; v[1] = 0; v[2] = 1; v[3] = 1; bindUniformValues(effect, "hapticWaterFieldBounds");
    v[0] = 0; v[1] = 0; v[2] = 0; v[3] = 1; bindUniformValues(effect, "hapticWaterFieldInfo");
    v[0] = 1; v[1] = 1; v[2] = 1; v[3] = 0; bindUniformValues(effect, "hapticWaterFieldStep");
  }
  const contacts = surface?.contacts?.texture ? surface.contacts : null;
  effect.setTexture(CONTACT_SAMPLER, contacts?.texture ?? placeholderField(scene));
  if (contacts) {
    const bounds = contacts.bounds;
    v[0] = bounds[0]!; v[1] = bounds[1]!; v[2] = bounds[2]!; v[3] = bounds[3]!; bindUniformValues(effect, "hapticWaterContactBounds");
    v[0] = 1; v[1] = contacts.range; v[2] = contacts.amplitude; v[3] = 0; bindUniformValues(effect, "hapticWaterContactInfo");
  } else {
    v[0] = 0; v[1] = 0; v[2] = 1; v[3] = 1; bindUniformValues(effect, "hapticWaterContactBounds");
    v[0] = 0; v[1] = w ? contactRange(w) : 8; v[2] = 1; v[3] = 0; bindUniformValues(effect, "hapticWaterContactInfo");
  }
}

/**
 * How strongly the waves of `water` focus sunlight: by its Caustics, for a sun that stands out against the sky and is not
 * low. Not in an orthographic view, whose rays the shader does not follow down.
 */
function causticsStrength(scene: Scene, water: WaterDefinition | undefined): number {
  const { sun, sunGlitter } = sceneWaterNodeLighting(scene);
  return sun[3]! > 0 && scene.activeCamera?.mode !== Camera.ORTHOGRAPHIC_CAMERA ? (water?.caustics ?? 0) * sunGlitter * Math.min(1, Math.max(0, (sun[1]! - 0.05) / 0.45)) : 0;
}

/** The pass's scene copy and the screen terms that read it (Babylon's empty texture where the pass has none). */
function bindCopy(effect: Effect, scene: Scene, mesh: AbstractMesh | undefined): void {
  const v = uniformValues;
  const copy = waterSceneCopyForPass(scene, scene.getEngine().currentRenderPassId);
  effect.setTexture(WATER_NODE_SCENE_SAMPLER, copy?.texture ?? EMPTY_TEXTURE);
  const projection = scene.getProjectionMatrix().m, camera = scene.activeCamera;
  const x = copy ? copy.invSize[0] : 0, y = copy ? copy.invSize[1] : 0;
  v[0] = x; v[1] = y; v[2] = projection[0]!; v[3] = projection[5]!; bindUniformValues(effect, SCREEN_UNIFORM);
  const far = camera ? unfittedCameraFar(camera) : 0;
  const distance = Math.min(far > 0 ? far : MARCH_DISTANCE, MARCH_DISTANCE);
  v[0] = x; v[1] = y; v[2] = meshWaterNodeSurface(mesh)?.water.refraction ?? 0; v[3] = distance; bindUniformValues(effect, MARCH_UNIFORM);
}

/** Whether the variant drawing `mesh` samples the copy for its reflection march (`WATER_NODE_SSR_DEFINE`): its step count, else 0. */
function marchSteps(scene: Scene, surface: WaterNodeSurface | null, copied: boolean): number {
  if (!copied || !surface?.water.objectReflections) return 0;
  const clamp = sceneWaterQualityDeviceClamp(scene), reflections = clamp.quality.reflections;
  const marches = reflections === "screenSpace" || (reflections === "planar" && clamp.screenSpaceFallback);
  return marches ? Math.max(1, Math.round(clamp.quality.reflectionSteps)) : 0;
}

const skyScans = new WeakMap<Scene, { count: number; stale: boolean; boxes: AbstractMesh[] }>();
/**
 * The cube Water Reflection samples: the scene's environment, else the visible skybox's reflection cube once it is
 * ready, else null (the analytic sky of `sceneWaterNodeLighting`). The mesh list is scanned only after it changed.
 */
export function waterSkyCube(scene: Scene): BaseTexture | null {
  const environment = scene.environmentTexture;
  if (environment) return environment.isCube ? environment : null;
  let scan = skyScans.get(scene);
  if (!scan) {
    const entry = { count: -1, stale: true, boxes: [] as AbstractMesh[] };
    scene.onMeshRemovedObservable.add(() => { entry.stale = true; });
    skyScans.set(scene, scan = entry);
  }
  if (scan.stale || scan.count !== scene.meshes.length) {
    scan.boxes = scene.meshes.filter(isSkyboxMesh);
    scan.count = scene.meshes.length;
    scan.stale = false;
  }
  const sky = scan.boxes.find((mesh) => !mesh.isDisposed() && mesh.isEnabled() && mesh.isVisible);
  return sky ? skyboxLightingCube(sky).cube : null;
}

/** Uniforms of the analytic sky and of the cube `texture` (when there is one). Allocation-free. */
export function bindSky(effect: Effect, scene: Scene, texture: BaseTexture | null): void {
  const v = uniformValues;
  const light = sceneWaterNodeLighting(scene);
  v[0] = light.sky[0]!; v[1] = light.sky[1]!; v[2] = light.sky[2]!; v[3] = 0; bindUniformValues(effect, "hapticWaterNodeSky");
  v[0] = light.horizon[0]!; v[1] = light.horizon[1]!; v[2] = light.horizon[2]!; v[3] = 0; bindUniformValues(effect, "hapticWaterNodeHorizon");
  v[0] = light.sun[0]!; v[1] = light.sun[1]!; v[2] = light.sun[2]!; v[3] = light.sun[3]!; bindUniformValues(effect, "hapticWaterNodeSun");
  v[0] = light.sunColor[0]!; v[1] = light.sunColor[1]!; v[2] = light.sunColor[2]!; v[3] = 0; bindUniformValues(effect, "hapticWaterNodeSunColor");
  v[0] = light.sunShape[0]!; v[1] = light.sunShape[1]!; v[2] = light.sunShape[2]!; v[3] = light.sunShape[3]!; bindUniformValues(effect, "hapticWaterNodeSunShape");
  const style = waterStyleDefinition(drawnWaterStyling(scene).style).light;
  v[0] = light.haze[0]! * style.haze; v[1] = light.haze[1]!; v[2] = light.haze[2]!; v[3] = light.haze[3]!; bindUniformValues(effect, HAZE_UNIFORM);
  v[0] = style.skyLift; v[1] = style.skyKeep; v[2] = style.glint; v[3] = style.sparkle; bindUniformValues(effect, STYLE_UNIFORM);
  bindSceneFog(effect, scene);
  effect.setTexture(WATER_NODE_ENV_SAMPLER, texture ?? EMPTY_TEXTURE);
  if (!texture) return;
  const size = texture.getSize().width, lods = Math.max(0, Math.log2(Math.max(size, 1)));
  v[0] = lods * texture.lodGenerationScale; v[1] = texture.isRGBD ? 1 : 0; v[2] = texture.gammaSpace ? 1 : 0; v[3] = texture.level * scene.environmentIntensity; bindUniformValues(effect, "hapticWaterNodeEnv");
  // Babylon's cube lookups: an inverted cubic map flips Y; Z flips with `invertZ`, and again for a right-handed skybox.
  const skybox = texture.coordinatesMode === Texture.SKYBOX_MODE;
  const flipZ = skybox && scene.useRightHandedSystem ? !texture.invertZ : texture.invertZ;
  v[0] = 1; v[1] = texture.coordinatesMode === Texture.INVCUBIC_MODE ? -1 : 1; v[2] = flipZ ? -1 : 1; v[3] = texture.lodGenerationOffset; bindUniformValues(effect, "hapticWaterNodeEnvFlip");
  effect.setMatrix(ENV_MATRIX, texture.getReflectionTextureMatrix());
}

/** Declares what `bindSky` binds and the cube's tap (`swnEnvTap`), once per graph. */
export function emitSky(state: NodeMaterialBuildState): void {
  for (const name of [...SKY_UNIFORMS, ...ENV_UNIFORMS, HAZE_UNIFORM, STYLE_UNIFORM]) state._emitUniformFromString(name, Types.Vector4);
  emitSceneFogFactor(state);
  state._emitUniformFromString(ENV_MATRIX, Types.Matrix);
  declareSampler(state, WATER_NODE_ENV_SAMPLER, "cube", WATER_NODE_ENV_DEFINE);
  state._emitFunction("swnEnvTap", `#ifdef ${WATER_NODE_ENV_DEFINE}\nvec4 swnEnvTap(vec3 dir, float lod) { return textureLod(${WATER_NODE_ENV_SAMPLER}, dir, lod); }\n#endif\n`, "");
}

/**
 * GLSL that turns `sky` (a vec3), the analytic sky, into the scene's own where it has a cube: its colour toward `dir` at mip `lod`
 * (an expression of the cube's mips), linear.
 */
export function skyCubeSource(dir: string, lod: string, sky: string): string {
  return `#ifdef ${WATER_NODE_ENV_DEFINE}\n` + bind(`
vec3 swnDir = (U.${ENV_MATRIX} * vec4(${dir}, 0.0)).xyz * U.hapticWaterNodeEnvFlip.xyz;
vec4 swnEnv = swnEnvTap(swnDir, ${lod} + U.hapticWaterNodeEnvFlip.w);
vec3 swnGamma = pow(max(swnEnv.rgb, vec3(0.0)), vec3(2.2));
vec3 swnLinear = mix(swnEnv.rgb, swnGamma, U.hapticWaterNodeEnv.z);
${sky} = mix(swnLinear, swnGamma / max(swnEnv.a, 0.0001), U.hapticWaterNodeEnv.y) * U.hapticWaterNodeEnv.w;
`) + "#endif\n";
}

/** The shared base: every water node block is fragment-only, has defines and binds per draw, for the body it draws. */
export abstract class WaterNodeBlock extends NodeMaterialBlock {
  constructor(name: string) {
    super(name, NodeMaterialBlockTargets.Fragment);
  }
  protected override _buildBlock(state: NodeMaterialBuildState): this {
    super._buildBlock(state);
    state.sharedData.blocksWithDefines.push(this);
    state.sharedData.forcedBindableBlocks.push(this);
    return this;
  }
  /** `point`'s variable, or `fallback` (an expression) where it is not connected. */
  protected value(point: NodeMaterialConnectionPoint, fallback: string): string {
    return point.isConnected ? point.associatedVariableName : fallback;
  }
  /** Declares `output` with `value` where something reads it. */
  protected declare(state: NodeMaterialBuildState, output: NodeMaterialConnectionPoint, value: string): string {
    return output.hasEndpoints ? `${state._declareOutput(output)} = ${value};\n` : "";
  }
}

/**
 * Water Foam: the foam built-in water draws, as masks. Crest Foam is the Water Waves block's whitecaps (0 without a
 * Water Waves node) with the lace Surface Foam leaves where waves broke; Shore Foam is where the water over known terrain
 * is shallow (Foam Width); Contact Foam is the band around objects crossing the surface (Contact Foam Width). Each covers
 * a share of the water, and one read of the pattern cut at that share draws it (`foamHelpers`); Foam is the pattern at the
 * largest of the shares. Foam Amount scales every mask. The pattern drifts with the waves and the current; where the
 * current runs, two reads of it take turns, each carried along for a while and started over unseen, so a bend never
 * stretches it. Water that nothing foams on reads no pattern. At Low Water Shading Detail there is no Contact Foam.
 */
export class WaterFoamBlock extends WaterNodeBlock {
  constructor(name: string) {
    super(name);
    this.registerInput("worldPosition", Types.Vector4);
    this.registerInput("waveHeight", Types.Float, true);
    this.registerInput("crestFoam", Types.Float, true);
    this.registerInput("edgeTurbulence", Types.Float, true);
    for (const output of ["foam", "crest", "shore", "contact"]) this.registerOutput(output, Types.Float);
  }
  get worldPosition() { return this._inputs[0]!; }
  /** The Water Waves block's per-pixel Wave Height (the compiler connects it). */
  get waveHeight() { return this._inputs[1]!; }
  /** The Water Waves block's Crest Foam (the compiler connects it). */
  get crestFoam() { return this._inputs[2]!; }
  /** The Water Waves block's turbulence, which Surface Foam's lace follows (the compiler connects it; calm without one). */
  get edgeTurbulence() { return this._inputs[3]!; }
  get foam() { return this._outputs[0]!; }
  get crest() { return this._outputs[1]!; }
  get shore() { return this._outputs[2]!; }
  get contact() { return this._outputs[3]!; }
  override getClassName(): string { return "WaterFoamBlock"; }
  override prepareDefines(defines: NodeMaterialDefines, material: NodeMaterial, mesh?: AbstractMesh): void {
    prepareSurfaceDefines(defines, material, mesh, false);
    // `waterdebug foam off`: none of this block's foam, to measure what it costs.
    defines.setValue(WATER_DEBUG_NO_FOAM_DEFINE, isWaterSurfaceMesh(mesh) && waterDebugOff(material.getScene(), "foam"), true);
  }
  override bind(effect: Effect, material: NodeMaterial, mesh?: Mesh): void {
    const scene = material.getScene(), water = meshWaterNodeSurface(mesh)?.water;
    bindSurface(effect, scene, mesh);
    bindWaterPattern(effect, scene);
    effect.setFloat4(LACE_UNIFORM, water && water.foamAmount > 0 ? water.surfaceFoam : 0, waterStyleDefinition(drawnWaterStyling(scene).style).light.streak, 0, 0);
  }
  protected override _buildBlock(state: NodeMaterialBuildState): this {
    super._buildBlock(state);
    emitWaterSurfaceVaryings(state);
    emitFieldHelpers(state);
    emitWaterPattern(state);
    state._emitUniformFromString(LACE_UNIFORM, Types.Vector4);
    state._emitUniformFromString(WATER_CLOCK_UNIFORM, Types.Vector4);
    state._emitFunction("swnFoamCover", `#ifdef ${WATER_SURFACE_DEFINE}\n${bind(foamHelpers())}#endif\n`, "");
    const shares = [[this.foam, "max(swnCrest, max(swnShore, swnObject))"], [this.crest, "swnCrest"], [this.shore, "swnShore"], [this.contact, "swnObject"]] as const;
    state.compilationString += shares.map(([output]) => this.declare(state, output, "0.0")).join("");
    const drawn = shares.filter(([output]) => output.hasEndpoints);
    if (drawn.length === 0) return this;
    // Without Water Waves the water counts as calm: as far below the crest threshold as still water with default Crest Foam.
    const turbulence = this.value(this.edgeTurbulence, "-0.35");
    state.compilationString += `{\n${surfaceLocals(this.worldPosition.associatedVariableName)}#ifdef ${WATER_SURFACE_DEFINE}\n#ifndef ${WATER_DEBUG_NO_FOAM_DEFINE}\n`
      + bind(`float swnHeight = swnData.x;\nfloat swnTime = swnData.w;\nvec2 swnDrift = vec2(0.0);\n`)
      + `#ifdef ${WATER_GPU_WAVES_DEFINE}\nswnHeight = ${this.value(this.waveHeight, "0.0")};\nswnTime = ${WATER_CLOCK_UNIFORM}.x;\nswnDrift = ${WATER_CLOCK_UNIFORM}.yz;\n#endif\n`
      + bind(`
vec4 swnTerms = U.${FOAM_UNIFORM};
vec4 swnEdge = swnEdges(swnPos, swnData, swnHeight);
vec2 swnMx = dFdx(swnPos.xz) / ${UPM};
vec2 swnMy = dFdy(swnPos.xz) / ${UPM};
// Whitecaps, and the thin foam left where waves broke a while ago (their turbulence has fallen below the crests').
float swnCrest = max(min(1.6 * ${this.value(this.crestFoam, "0.0")}, 1.0), U.${LACE_UNIFORM}.x * smoothstep(-0.3, 0.05, ${turbulence}));
// How far this water is from the shoreline (by its depth, or across the water where the ground is steep) and from the
// nearest object, in widths of their foam.
float swnShoreAt = min(swnEdge.x, swnEdge.z) / (swnTerms.x * 0.35 + ${fm(0.08)}) + ${f(1e6)} * step(swnTerms.z * swnEdge.w, 0.0);
float swnObjectAt = ${f(1e6)};
#if ${WATER_DETAIL_DEFINE} >= 1
swnObjectAt = abs(swnContact(swnPos.xz, swnHeight)) / max(${fm(0.05)}, swnTerms.y) + ${f(1e6)} * step(swnTerms.z * swnTerms.y, 0.0);
#endif
if (swnCrest > 0.004 || swnShoreAt < 2.5 || swnObjectAt < 1.3) {
  vec2 swnAt = (swnPos.xz - swnDrift * swnTime) / ${UPM};
  // Wind draws foam into streaks along it: the pattern is read that much more slowly that way.
  vec2 swnWind = swnDrift * (U.${LACE_UNIFORM}.y / max(dot(swnDrift, swnDrift), 0.0001));
  swnAt -= swnWind * dot(swnAt, swnDrift);
  swnMx -= swnWind * dot(swnMx, swnDrift);
  swnMy -= swnWind * dot(swnMy, swnDrift);
  vec2 swnCurrent = swnFlow.xz / ${UPM};
  vec4 swnWeb = vec4(0.0);
  if (dot(swnCurrent, swnCurrent) < 0.0001) {
    swnWeb = swnPattern(swnAt, swnMx, swnMy, ${f(FOAM_TILES)});
  } else {
    float swnPhase = fract(swnTime * 0.31);
    swnWeb = mix(swnPattern(swnAt - swnCurrent * ((swnPhase - 0.5) * 3.2), swnMx, swnMy, ${f(FOAM_TILES)}),
      swnPattern(swnAt - swnCurrent * ((fract(swnPhase + 0.5) - 0.5) * 3.2) + vec2(3.7, 5.1), swnMx, swnMy, ${f(FOAM_TILES)}), abs(2.0 * swnPhase - 1.0));
  }
  float swnHigh = clamp(swnHeight / max(U.hapticWaterContactInfo.z, ${fm(0.01)}), -1.0, 1.0) * 0.5 + 0.5;
  float swnShore = swnShoreFoam(swnShoreAt, swnTime, swnHigh) * swnTerms.z * swnEdge.w;
  // Contact Foam Width takes its own foam away toward 0, never the shore's.
  float swnObject = swnEdgeFoam(swnObjectAt, swnHigh) * swnTerms.z * smoothstep(0.0, ${fm(0.05)}, swnTerms.y);
`)
      + drawn.map(([output, share]) => `${output.associatedVariableName} = swnFoamCover(${share}, swnWeb.r);\n`).join("")
      + "}\n#endif\n#endif\n}\n";
    return this;
  }
}
RegisterClass("BABYLON.WaterFoamBlock", WaterFoamBlock);

/**
 * Water Depth Fade: world units of water below this pixel (Depth), a fade from 0 at the waterline toward 1 in deep water
 * over Distance world units (1 − e^(−Depth / Distance); Depth Color Distance where Distance is not connected), and the
 * Transmittance built-in water sees through that depth: per channel, how much of what lies below reaches the eye
 * (`transmittanceSource`, with the asset's absorption, at the Water Waves block's normal; none where the copy holds
 * nothing behind the water). Where the pass has the view's scene copy, Depth is what the copy holds behind the surface
 * (any geometry under the water), measured straight down and at most down to the terrain the water mesh knows; where it
 * holds nothing, and elsewhere, that terrain, else the body's shelving bank and Depth. Beside a silhouette of something in front of the water, the neighbouring copy texel behind
 * the water stands in, as for Water Scene Color (from the fragment's copy neighbourhood, which this block loads anyway).
 */
export class WaterDepthFadeBlock extends WaterNodeBlock {
  constructor(name: string) {
    super(name);
    this.registerInput("worldPosition", Types.Vector4);
    this.registerInput("cameraPosition", Types.Vector3);
    this.registerInput("view", Types.Matrix);
    this.registerInput("distance", Types.Float, true);
    this.registerInput("waveHeight", Types.Float, true);
    this.registerInput("waveNormal", Types.Vector3, true);
    this.registerOutput("depth", Types.Float);
    this.registerOutput("fade", Types.Float);
    this.registerOutput("transmittance", Types.Vector3);
    this.registerOutput("edgeFade", Types.Float);
    this.registerOutput("scatter", Types.Float);
  }
  get worldPosition() { return this._inputs[0]!; }
  get cameraPosition() { return this._inputs[1]!; }
  get view() { return this._inputs[2]!; }
  get distance() { return this._inputs[3]!; }
  get waveHeight() { return this._inputs[4]!; }
  /** The Water Waves block's Normal, which Transmittance sees the surface by (the compiler connects it). */
  get waveNormal() { return this._inputs[5]!; }
  get depth() { return this._outputs[0]!; }
  get fade() { return this._outputs[1]!; }
  get transmittance() { return this._outputs[2]!; }
  /** Built-in water's edge and open-water fades (`waterEdgeSource`), for Opacity. */
  get edgeFade() { return this._outputs[3]!; }
  /** How much of what lies below the light the water itself scatters hides, by the Water Style (none in most). */
  get scatter() { return this._outputs[4]!; }
  override getClassName(): string { return "WaterDepthFadeBlock"; }
  override prepareDefines(defines: NodeMaterialDefines, material: NodeMaterial, mesh?: AbstractMesh): void {
    prepareSurfaceDefines(defines, material, mesh, true);
  }
  override bind(effect: Effect, material: NodeMaterial, mesh?: Mesh): void {
    const scene = material.getScene();
    bindSurface(effect, scene, mesh);
    bindCopy(effect, scene, mesh);
    const absorb = waterAbsorption(meshWaterNodeSurface(mesh)?.water ?? PREVIEW_WATER, scene.getEngine().useExactSrgbConversions, absorbScratch);
    effect.setFloat4(ABSORB_UNIFORM, absorb[0]!, absorb[1]!, absorb[2]!, absorb[3]!);
    effect.setFloat4(SCATTER_UNIFORM, waterStyleDefinition(drawnWaterStyling(scene).style).light.scatter, 0, 0, 0);
  }
  protected override _buildBlock(state: NodeMaterialBuildState): this {
    super._buildBlock(state);
    emitWaterSurfaceVaryings(state);
    emitFieldHelpers(state);
    emitCopyHelpers(state);
    state._emitUniformFromString(ABSORB_UNIFORM, Types.Vector4);
    state._emitUniformFromString(SCATTER_UNIFORM, Types.Vector4);
    const [depth, fade, transmittance, edgeFade, scatter] = this._outputs.map((output) => output.associatedVariableName);
    state.compilationString += this.declare(state, this.depth, "1.0") + this.declare(state, this.fade, "1.0")
      + this.declare(state, this.transmittance, "vec3(0.0)") + this.declare(state, this.edgeFade, "1.0") + this.declare(state, this.scatter, "0.0");
    const position = this.worldPosition.associatedVariableName, eye = this.cameraPosition.associatedVariableName, view = this.view.associatedVariableName;
    const distance = this.value(this.distance, `${FOAM_UNIFORM}.w`);
    state.compilationString += `{\n${surfaceLocals(position)}#ifdef ${WATER_SURFACE_DEFINE}\n`
      + bind(`float swnHeight = swnData.x;\n`)
      + `#ifdef ${WATER_GPU_WAVES_DEFINE}\nswnHeight = ${this.value(this.waveHeight, "0.0")};\n#endif\n`
      + bind("vec4 swnEdge = swnEdges(swnPos, swnData, swnHeight);\nfloat swnDepth = swnEdge.x;\nfloat swnOpenSky = 0.0;\n")
      + `#ifdef ${WATER_NODE_COPY_DEFINE}\n`
      + bind(`
vec2 swnUv = gl_FragCoord.xy * U.${SCREEN_UNIFORM}.xy;
float swnWaterZ = abs((${view} * vec4(${position}.xyz, 1.0)).z);
float swnSceneZ = swSceneDepth(swnUv);
vec4 swnNear = swCopyNear(swnUv);
// Beside the silhouette of something in front of the water, the copy texel holds that object (a downsampled texel's
// nearest depth, a multisampled pixel's one sample): the neighbouring texel behind the water stands in, as for Water
// Scene Color, so the depth there is not the body's own estimate (an outline one copy texel wide).
if (swnSceneZ < swnWaterZ) { swnSceneZ = swCopyBehind(swnUv, swnWaterZ, swnSceneZ).z; }
float swnOrtho = U.${LOOK_UNIFORM}.w;
float swnDrop = mix(abs(${eye}.y - ${position}.y) / max(swnWaterZ, ${fm(0.001)}), abs(${view}[1][2]), swnOrtho);
// What is seen behind the water is measured, whatever the bank estimates there; terrain known under the water still
// caps it, where a flat view sees farther out over a falling bed. Over open sky nothing is measured.
float swnKnown = step(swnWaterZ, swnSceneZ) * step(swnSceneZ, ${f(copySky() * 0.9)});
float swnMeasured = max(swnSceneZ - swnWaterZ, 0.0) * swnDrop;
swnDepth = mix(swnDepth, mix(swnMeasured, min(swnMeasured, swnDepth), swnEdge.w), swnKnown);
// No geometry behind the water in the copy (its sky depth): open water lets nothing through, as built-in water. Nor
// beside it, one copy texel in: a silhouette there against open sky (an underwater landscape's border) has its colour
// blended with the background by the view's multisampled resolve, while its depth is one sample's, the surface's.
float swnNearSky = max(max(swnNear.x, swnNear.y), max(swnNear.z, swnNear.w));
swnOpenSky = step(${f(copySky() * 0.9)}, max(swnSceneZ, swnNearSky));
`)
      + "#else\n"
      // Nothing to measure by: open water far from its bank, over no known terrain, is as deep as its body.
      + bind(`swnDepth = max(swnDepth, swnData.z * smoothstep(${fm(3)}, ${fm(9)}, swnData.y) * (1.0 - swnEdge.w));\n`)
      + "#endif\n"
      + (this.depth.hasEndpoints ? `${depth} = swnDepth;\n` : "")
      + (this.edgeFade.hasEndpoints ? `${edgeFade} = swnEdge.y;\n` : "")
      // Half of it within a fifteenth of Depth Color Distance.
      + (this.scatter.hasEndpoints ? `${scatter} = ${SCATTER_UNIFORM}.x * (1.0 - exp(-swnDepth * 10.0 / max(${distance}, ${fm(0.001)})));\n` : "")
      + (this.fade.hasEndpoints ? `${fade} = 1.0 - exp(-swnDepth / max(${distance}, ${fm(0.001)}));\n` : "")
      + (this.transmittance.hasEndpoints ? bind(`
vec3 swnTN = normalize(${this.value(this.waveNormal, "vec3(0.0, 1.0, 0.0)")});
float swnTNdotV = clamp(dot(swnTN, normalize(${eye} - ${position}.xyz)), 0.0, 1.0);${transmittanceSource("swnDepth", "swnTNdotV", `max(${distance}, ${fm(0.001)})`, `U.${ABSORB_UNIFORM}.rgb`, `U.${ABSORB_UNIFORM}.w`, "swnT")}
${transmittance} = swnT * (1.0 - swnOpenSky);
`) : "")
      + "#endif\n}\n";
    return this;
  }
}
RegisterClass("BABYLON.WaterDepthFadeBlock", WaterDepthFadeBlock);

/**
 * Water Scene Color: the view's scene copy behind this pixel (linear colour) in the light the waves focus on it
 * (`causticsHelper`; not at Low Water Shading Detail), bent by the surface's tilt through the
 * water behind it as built-in Refraction bends it (Refraction where connected, else the asset's), never taking anything
 * in front of the water: beside a silhouette, a neighbouring copy texel behind the water stands in, as built-in water's
 * (`silhouetteFallbackSource`, at every Water Shading Detail). Available is 1 where the colour came from the copy, easing
 * to 0 just behind what is in front of the water as built-in water's refracted share does, and 0 where the pass has
 * none (a material preview, a capture, an opaque Material, Water Refraction off): Color is black there. The copy is
 * fogged already, so in the scene's fog Color comes with the Material's own fog undone (built-in water's pre-division,
 * by the Scene Fog block's factor and colour): mixed into the Material's colour by any share, the background keeps its
 * own fog only.
 */
export class WaterSceneColorBlock extends WaterNodeBlock {
  constructor(name: string) {
    super(name);
    this.registerInput("worldPosition", Types.Vector4);
    this.registerInput("view", Types.Matrix);
    this.registerInput("normal", Types.Vector3, true);
    this.registerInput("refraction", Types.Float, true);
    this.registerInput("waveNormal", Types.Vector3, true);
    this.registerInput("cameraPosition", Types.Vector3);
    this.registerOutput("color", Types.Color3);
    this.registerOutput("available", Types.Float);
  }
  get worldPosition() { return this._inputs[0]!; }
  get view() { return this._inputs[1]!; }
  get normal() { return this._inputs[2]!; }
  get refraction() { return this._inputs[3]!; }
  /** The Water Waves block's Normal, for an unconnected Normal (the compiler connects it). */
  get waveNormal() { return this._inputs[4]!; }
  get cameraPosition() { return this._inputs[5]!; }
  get color() { return this._outputs[0]!; }
  get available() { return this._outputs[1]!; }
  override getClassName(): string { return "WaterSceneColorBlock"; }
  override prepareDefines(defines: NodeMaterialDefines, material: NodeMaterial, mesh?: AbstractMesh): void {
    prepareSurfaceDefines(defines, material, mesh, true);
  }
  override bind(effect: Effect, material: NodeMaterial, mesh?: Mesh): void {
    const scene = material.getScene();
    bindSurface(effect, scene, mesh);
    bindCopy(effect, scene, mesh);
    bindSceneFog(effect, scene);
    bindSceneFogColor(effect, scene);
    bindWaterPattern(effect, scene);
    effect.setFloat4(CAUSTICS_UNIFORM, causticsStrength(scene, meshWaterNodeSurface(mesh)?.water), 0, 0, 0);
  }
  protected override _buildBlock(state: NodeMaterialBuildState): this {
    super._buildBlock(state);
    emitWaterSurfaceVaryings(state);
    emitFieldHelpers(state);
    emitCopyHelpers(state);
    emitWaterPattern(state);
    state._emitFunction("swnCaustics", `#ifdef ${WATER_SURFACE_DEFINE}\n${bind(causticsHelper())}#endif\n`, "");
    state._emitUniformFromString(CAUSTICS_UNIFORM, Types.Vector4);
    state._emitUniformFromString(WATER_CLOCK_UNIFORM, Types.Vector4);
    emitSceneFogFactor(state);
    emitSceneFogTint(state);
    const [color, available] = this._outputs.map((output) => output.associatedVariableName);
    state.compilationString += this.declare(state, this.color, "vec3(0.0)") + this.declare(state, this.available, "0.0");
    const position = this.worldPosition.associatedVariableName, view = this.view.associatedVariableName;
    const normal = this.value(this.normal, this.value(this.waveNormal, "vec3(0.0, 1.0, 0.0)"));
    const refraction = this.value(this.refraction, `${LOOK_UNIFORM}.x`);
    state.compilationString += `#ifdef ${WATER_NODE_COPY_DEFINE}\n{\n` + bind(`
vec2 swnUv = gl_FragCoord.xy * U.${SCREEN_UNIFORM}.xy;
float swnWaterZ = abs((${view} * vec4(${position}.xyz, 1.0)).z);
float swnZ0 = swSceneDepth(swnUv);
vec3 swnN = normalize(${normal});
vec2 swnSlope = swnN.xz / max(swnN.y, 0.1);
vec2 swnTilt = (${view} * vec4(swnSlope.x, 0.0, swnSlope.y, 0.0)).xy;
float swnThick = min(max(swnZ0 - swnWaterZ, 0.0), ${f(REFRACTION_DEPTH_CAP)});
vec2 swnShift = swnTilt * U.${SCREEN_UNIFORM}.zw * (${refraction} * ${f(REFRACTION_SHIFT)} * swnThick * mix(1.0 / max(swnWaterZ, ${fm(0.05)}), 1.0 / ${UPM}, U.${LOOK_UNIFORM}.w));
swnShift = swnShift * min(1.0, mix(${f(REFRACTION_SHIFT_PX[0])}, ${f(REFRACTION_SHIFT_PX[1])}, smoothstep(${f(REFRACTION_FAR[0])}, ${f(REFRACTION_FAR[1])}, swnWaterZ)) * U.${SCREEN_UNIFORM}.x / max(length(swnShift), 0.000001));
vec2 swnBent = swnUv + swnShift;
float swnZ1 = swSceneDepth(swnBent);
// Never what is in front of the water, nor open sky (the copy's sky depth: nothing behind the water) where something
// lies behind the unbent point: Water Depth Fade lets light through by the unbent point's depth, so past a submerged
// edge (an underwater landscape's) the bent lookup showed the empty background through it, dashes along the waves.
float swnLeak = max(step(swnZ1, swnWaterZ), step(${f(copySky() * 0.9)}, swnZ1) * step(swnZ0, ${f(copySky() * 0.9)}));
swnBent = mix(swnBent, swnUv, swnLeak);
float swnSceneZ = mix(swnZ1, swnZ0, swnLeak);
${silhouetteFallbackSource("swnBent", "swnUv", "swnSceneZ", "swnWaterZ")}
`)
      + (this.color.hasEndpoints ? `${color} = swSceneColor(swnBent);\n`
        // The copy is already fogged: undo the Material's own fog on it, which the Scene Fog block applies after (its
        // factor and linear fog colour), so the background keeps its fog once, whatever share of the output it takes.
        + `#ifdef FOG\n${bind(`vec3 swnFogAt = (${view} * vec4(${position}.xyz, 1.0)).xyz;
float swnFogKeep = max(sceneFogKeep(swnFogAt), 0.01);
${color} = (${color} - sceneFogTint(swnFogAt) * (1.0 - swnFogKeep)) / swnFogKeep;
`)}#endif\n#if ${WATER_DETAIL_DEFINE} >= 1\n${bind(`
// What lies behind the water on this pixel's view ray, unbent (the waves would tear the lines).
vec3 swnRay = (${position}.xyz - ${this.cameraPosition.associatedVariableName}) / max(swnWaterZ, ${fm(0.001)});
vec3 swnBelow = swnRay * (swnZ0 - swnWaterZ);
if (U.${CAUSTICS_UNIFORM}.x > 0.0 && swnZ0 > swnWaterZ && swnZ0 < ${f(copySky() * 0.9)} && swnBelow.y > ${fm(-CAUSTICS_DEPTH)}) {
  // On steep ground the lines would smear: how steep known terrain falls from its shoreline, as far as that is measured.
  // None in shade or on dark ground, where no sunlight falls.
  vec4 swnGround = swnField(${position}.xz + U.${ORIGIN_UNIFORM}.xz);
  float swnSteep = swnGround.w * smoothstep(0.5, 1.0, swnGround.y / max(swnGround.z, ${fm(0.01)})) * (1.0 - smoothstep(0.8, 1.0, swnGround.z / ${f(SHORE[1])}));
  float swnFocus = U.${CAUSTICS_UNIFORM}.x * smoothstep(0.06, 0.3, dot(${color}, vec3(0.3, 0.59, 0.11))) * (1.0 - swnSteep);
  float swnTime = ${WATER_DATA_VARYING}.w;
`)}#ifdef ${WATER_GPU_WAVES_DEFINE}\nswnTime = ${WATER_CLOCK_UNIFORM}.x;\n#endif\n${bind(`
  if (swnFocus > 0.0) {
    ${color} *= 1.0 + swnFocus * swnCaustics((${position}.xz + swnBelow.xz + U.${ORIGIN_UNIFORM}.xz) / ${UPM}, -swnBelow.y / ${UPM}, swnZ0 * 2.0 * U.${SCREEN_UNIFORM}.x / max(U.${SCREEN_UNIFORM}.z * ${UPM}, 0.000001), swnTime);
  }
}
`)}#endif\n` : "")
      + (this.available.hasEndpoints ? `${available} = smoothstep(${fm(-0.03)}, ${fm(0.03)} + swnWaterZ * 0.004, swnSceneZ - swnWaterZ);\n` : "")
      + "}\n#endif\n";
    return this;
  }
}
RegisterClass("BABYLON.WaterSceneColorBlock", WaterSceneColorBlock);

/**
 * Water Reflection: what the water mirrors along the reflected view ray (linear colour times Reflection Strength; the sky
 * dimmed where the ray leaves below the horizon, as built-in water dims it) and the Fresnel weight of that reflection (built-in
 * water's environment BRDF: water's 2% at normal incidence, less at grazing angles the rougher the water). The sky is the
 * scene's environment or skybox cube, else the analytic sky built-in water reflects, blurred by built-in water's
 * slope-variance roughness (`slopeVarianceSource`: Roughness where connected, else the asset's, rising with distance and
 * with the normal's variation across the pixel, less under the haze), which is also the Roughness output for the
 * Material's lighting, so far sun glints break up as built-in water's do; scene objects replace it where
 * the asset's Object Reflections is on: the view's planar mirror where this body is the view's dominant flat one (Planar
 * quality), else the march through the scene copy (Screen Space reflections, and Planar's fallback), shared with
 * built-in water (`planarLookupSource`, `marchSource`) and faded as it fades them. Normal defaults to the Water Waves
 * block's. Toward the horizon the far water becomes a level mirror of the horizon sky through the haze, as built-in
 * water's does (`aerialPerspectiveSource`, `horizonHazeSource`): the normal flattens toward straight up and the Fresnel
 * rises to 1. The reflected ray is lifted above the horizon with built-in water's smooth floor (`horizonLiftSource`),
 * so the water never mirrors more water, and the Normal output is the half vector toward the lifted ray, so the
 * Material's lighting (the sun's highlight) follows the reflection as built-in water's does.
 */
export class WaterReflectionBlock extends WaterNodeBlock implements CompilesForEnvironment {
  readonly compilesForEnvironment = true;
  constructor(name: string) {
    super(name);
    this.registerInput("worldPosition", Types.Vector4);
    this.registerInput("cameraPosition", Types.Vector3);
    this.registerInput("view", Types.Matrix);
    this.registerInput("viewProjection", Types.Matrix);
    this.registerInput("normal", Types.Vector3, true);
    this.registerInput("roughness", Types.Float, true);
    this.registerInput("waveNormal", Types.Vector3, true);
    this.registerInput("waveHeight", Types.Float, true);
    this.registerInput("slopeVariance", Types.Float, true);
    this.registerInput("mirrorNormal", Types.Vector3, true);
    this.registerOutput("color", Types.Color3);
    this.registerOutput("fresnel", Types.Float);
    this.registerOutput("shadingNormal", Types.Vector3);
    this.registerOutput("shadingRoughness", Types.Float);
    this.registerOutput("sparkle", Types.Float);
  }
  get worldPosition() { return this._inputs[0]!; }
  get cameraPosition() { return this._inputs[1]!; }
  get view() { return this._inputs[2]!; }
  get viewProjection() { return this._inputs[3]!; }
  get normal() { return this._inputs[4]!; }
  get roughness() { return this._inputs[5]!; }
  get waveNormal() { return this._inputs[6]!; }
  /** The Water Waves block's per-pixel Wave Height, for the planar lookup's contacts (the compiler connects it). */
  get waveHeight() { return this._inputs[7]!; }
  /** The Water Waves block's slope variance no pixel resolves (the compiler connects it). */
  get slopeVariance() { return this._inputs[8]!; }
  /** The Water Waves block's normal to look objects up by, for an unconnected Normal (the compiler connects it). */
  get mirrorNormal() { return this._inputs[9]!; }
  get color() { return this._outputs[0]!; }
  get fresnel() { return this._outputs[1]!; }
  /** The half vector toward the lifted reflected ray, for the Material's lighting (the Normal pin). */
  get shadingNormal() { return this._outputs[2]!; }
  /** The slope-variance roughness the reflection is blurred by, for the Material's lighting (the Roughness pin). */
  get shadingRoughness() { return this._outputs[3]!; }
  /**
   * The Water Style's sparkles in the sun's path (none in most): bright albedo for the Material's lighting (the Base Color
   * pin), so a shadow puts them out.
   */
  get sparkle() { return this._outputs[4]!; }
  override getClassName(): string { return "WaterReflectionBlock"; }
  override prepareDefines(defines: NodeMaterialDefines, material: NodeMaterial, mesh?: AbstractMesh): void {
    const scene = material.getScene(), surface = meshWaterNodeSurface(mesh);
    const copied = prepareSurfaceDefines(defines, material, mesh, true);
    defines.setValue(WATER_NODE_SSR_DEFINE, marchSteps(scene, surface, copied), true);
    defines.setValue(WATER_NODE_ENV_DEFINE, waterSkyCube(scene) !== null, true);
    const planar = isWaterSurfaceMesh(mesh) && surface !== null && surface.water.objectReflections && surface.flat &&
      sceneWaterQualityDeviceClamp(scene).quality.reflections === "planar";
    defines.setValue(WATER_NODE_PLANAR_DEFINE, planar, true);
  }
  override bind(effect: Effect, material: NodeMaterial, mesh?: Mesh, subMesh?: SubMesh): void {
    const scene = material.getScene();
    bindSurface(effect, scene, mesh);
    bindCopy(effect, scene, mesh);
    bindSky(effect, scene, waterSkyCube(scene));
    bindWaterPattern(effect, scene);
    // The lookup is also the mirror's demand, so only water drawing the planar variant keeps it alive. The planar
    // uniform also selects the march for water that is not the view's dominant body.
    const planar = subMesh?.materialDefines?.[WATER_NODE_PLANAR_DEFINE] ? waterPlanarReflectionForCamera(scene, scene.activeCamera) : null;
    const mine = planar && planar.mesh === mesh ? planar : null;
    effect.setFloat4(PLANAR_UNIFORM, mine ? 1 : 0, mine?.gammaSpace ? 1 : 0, PLANAR_REACH, 0);
    if (mine) effect.setMatrix(PLANAR_MATRIX, mine.viewProjection);
    effect.setTexture(PLANAR_SAMPLER, mine?.texture ?? EMPTY_TEXTURE);
  }
  protected override _buildBlock(state: NodeMaterialBuildState): this {
    super._buildBlock(state);
    emitCopyHelpers(state);
    state._emitUniformFromString(MARCH_UNIFORM, Types.Vector4);
    emitSky(state);
    emitWaterPattern(state);
    state._emitUniformFromString(WATER_CLOCK_UNIFORM, Types.Vector4);
    state._emitFunction("swnSparkle", `#ifdef ${WATER_SURFACE_DEFINE}\n${bind(octaveHelper() + sparkleHelper())}#endif\n`, "");
    state._emitFunction("swMarch", `#if defined(${WATER_NODE_COPY_DEFINE}) && ${WATER_NODE_SSR_DEFINE} > 0\n${nodeMarchSource()}\n#endif\n`, "");
    // The planar mirror, and the contacts its lookup reads.
    emitWaterSurfaceVaryings(state);
    emitFieldHelpers(state);
    state._emitUniformFromString(PLANAR_UNIFORM, Types.Vector4);
    state._emitUniformFromString(PLANAR_MATRIX, Types.Matrix);
    declareSampler(state, PLANAR_SAMPLER, "2d", WATER_NODE_PLANAR_DEFINE);
    state._emitFunction("swPlanarTexel", `#ifdef ${WATER_NODE_PLANAR_DEFINE}\nvec4 swPlanarTexel(vec2 uv) { return textureLod(${PLANAR_SAMPLER}, uv, 0.0); }\n#endif\n`, "");
    state._emitFunctionFromInclude("helperFunctions", "");
    const [color, fresnel, shadingNormal, shadingRoughness, sparkle] = this._outputs.map((output) => output.associatedVariableName);
    state.compilationString += this.declare(state, this.color, "vec3(0.0)") + this.declare(state, this.fresnel, "0.0")
      + this.declare(state, this.shadingNormal, "vec3(0.0, 1.0, 0.0)") + this.declare(state, this.shadingRoughness, "0.0") + this.declare(state, this.sparkle, "0.0");
    const position = this.worldPosition.associatedVariableName, eye = this.cameraPosition.associatedVariableName;
    const normal = this.value(this.normal, this.value(this.waveNormal, "vec3(0.0, 1.0, 0.0)"));
    const roughness = this.value(this.roughness, `${LOOK_UNIFORM}.y`);
    state.compilationString += "{\n" + bind(`
vec3 swnV = normalize(${eye} - ${position}.xyz);
vec3 swnN = normalize(${normal});
float swnEyeDist = length(${eye} - ${position}.xyz);
float swnAirKeep = 1.0;
`) + `#ifdef FOG\n${bind(`swnAirKeep = max(sceneFogKeep((${this.view.associatedVariableName} * vec4(${position}.xyz, 1.0)).xyz), 0.0);`)}#endif\n` + bind(`
${aerialPerspectiveSource("swnEyeDist", "swnAirKeep", `U.${LOOK_UNIFORM}.w`, `U.${HAZE_UNIFORM}`)}
${horizonHazeSource("(1.0 - clamp(swnV.y, 0.0, 1.0))")}
swnN = normalize(mix(swnN, vec3(0.0, 1.0, 0.0), swHaze * swHaze));
float swnNdotV = clamp(dot(swnN, swnV), 0.0, 1.0);
float swnRoughNear = clamp(${roughness}, 0.0, 1.0);
${this.slopeVariance.isConnected
      // What the pixel does not see of the waves tilts its facets both ways: a slope variance v adds v to GGX's alpha squared.
      ? `float swnGlint = ${this.slopeVariance.associatedVariableName} * ${f(WATER_GLINT_SLOPE_SHARE)} / U.${STYLE_UNIFORM}.z;\nfloat swnLost = ${this.slopeVariance.associatedVariableName} * ${f(WATER_LOST_SLOPE_SHARE)};\nfloat swnRough = sqrt(sqrt(min(swnRoughNear * swnRoughNear * swnRoughNear * swnRoughNear + swnLost, 1.0)));`
      : `float swnRough = mix(max(swnRoughNear, ${f(WATER_FAR_ROUGHNESS)}), swnRoughNear, 1.0 / (1.0 + swnEyeDist * ${f(WATER_GLOSS_FALLOFF)}));
float swnLost = max(swnRough * swnRough * swnRough * swnRough - swnRoughNear * swnRoughNear * swnRoughNear * swnRoughNear, 0.0);\nfloat swnGlint = swnLost;`}
${fresnelSource("swnRough", "swnNdotV", "swnFres")}
swnFres = mix(swnFres, 1.0, swHaze);
${slopeVarianceSource("swnN", "swnLost", "swnRoughNear", "swHaze", "swnShade")}
vec3 swnR = reflect(-swnV, swnN);
float swnRawY = swnR.y;
${reflectionKeepSource("swnR.y", "swnV.y", `U.${STYLE_UNIFORM}.y`, "swnKeep")}
${horizonLiftSource("swnR", "swnV.y")}
swnR = normalize(swnR);
// The lighting follows the lifted ray through the half vector toward it; the Fresnel stays the facet's.
vec3 swnH = normalize(swnV + swnR);
// The Water Style's lift: a rough sea at a grazing angle shows the eye the slopes that mirror the sky higher up.
vec3 swnSkyR = vec3(swnR.x, swnR.y + U.${STYLE_UNIFORM}.x * (1.0 - swnR.y) * (1.0 - swHaze) * step(0.0, swnV.y), swnR.z);
float swnSkyH = 1.0 - clamp(swnSkyR.y / length(swnSkyR), 0.0, 1.0);
swnSkyH = swnSkyH * swnSkyH * swnSkyH;
vec3 swnSky = mix(U.hapticWaterNodeSky.rgb, U.hapticWaterNodeHorizon.rgb, swnSkyH);
vec4 swnSun = U.hapticWaterNodeSun;
float swnAz = clamp(dot(swnR.xz / max(length(swnR.xz), 0.0001), U.hapticWaterNodeSunShape.xy), 0.0, 1.0);
float swnAura = max(dot(swnR, swnSun.xyz), 0.0);
swnAura = swnAura * swnAura;
swnAura = swnAura * swnAura;
swnAura = swnAura * swnAura;
swnSky += U.hapticWaterNodeSunColor.rgb * swnSun.w * (U.hapticWaterNodeSunColor.rgb * (swnSkyH * U.hapticWaterNodeSunShape.z * (0.25 + 0.35 * swnAz * swnAz)) + vec3(swnAura * 0.05));
swnSky = mix(swnSky, mix(U.hapticWaterNodeSky.rgb, U.hapticWaterNodeHorizon.rgb, 0.55), smoothstep(0.05, 0.35, sqrt(swnShadeVar)) * 0.5);
`) + skyCubeSource("swnSkyR", "swnShade * U.hapticWaterNodeEnv.x", "swnSky") + bind("swnSky = swnSky * swnKeep;")
      + this.objectReflection(position, eye)
      + (this.sparkle.hasEndpoints ? `#ifdef ${WATER_SURFACE_DEFINE}\n` + bind(`
if (U.${STYLE_UNIFORM}.w > 0.0 && swnSun.w > 0.0) {
  ${sparkle} = swnSparkle((${position}.xz + U.${ORIGIN_UNIFORM}.xz) / ${UPM}, swnEyeDist / ${UPM}, dot(swnR, swnSun.xyz), U.${WATER_CLOCK_UNIFORM}.x) * U.${STYLE_UNIFORM}.w * (1.0 - swHaze);
}
`) + "#endif\n" : "")
      + (this.color.hasEndpoints ? `${color} = swnSky * ${LOOK_UNIFORM}.z;\n` : "")
      + (this.fresnel.hasEndpoints ? `${fresnel} = swnFres;\n` : "")
      + (this.shadingNormal.hasEndpoints ? `${shadingNormal} = swnH;\n` : "")
      // Lights glint off more of the waves than the reflection is blurred by.
      + (this.shadingRoughness.hasEndpoints ? `${shadingRoughness} = sqrt(sqrt(min(swnShade * swnShade * swnShade * swnShade + (swnGlint - swnLost) * (1.0 - 0.97 * swHaze), 1.0)));\n` : "")
      + "}\n";
    return this;
  }
  /**
   * Scene objects over the sky: the planar mirror where it is
   * this body's, else the march; sharp hits fade as the water gets rough, where the reflected ray leaves below the
   * horizon, and where it turns faster across the screen than the view does (grazing ripples).
   */
  private objectReflection(position: string, eye: string): string {
    const march = `defined(${WATER_NODE_COPY_DEFINE}) && ${WATER_NODE_SSR_DEFINE} > 0`;
    const lookup = planarLookupSource(`${position}.xyz`, eye, "swnObjR", "swnObject", "U.hapticWaterContactInfo.y", `U.${PLANAR_UNIFORM}`, `U.${PLANAR_MATRIX}`, "swnObj");
    // Seen from below the ray is not lifted: objects are looked up above the horizon, as built-in water looks them up.
    // The fades that do not need the hit come first: where they leave nothing, the march does not run. Below High Water
    // Shading Detail they include the Fresnel, which weighs the reflection where the Material mixes it by its Fresnel
    // (the starter does): seen from above, water reflects too little to show the march's objects.
    return `#if defined(${WATER_NODE_PLANAR_DEFINE}) || (${march})\n${bind(`vec4 swnObj = vec4(0.0);
vec3 swnObjR = ${this.mirrorNormal.isConnected ? `reflect(-swnV, normalize(mix(${this.mirrorNormal.associatedVariableName}, vec3(0.0, 1.0, 0.0), swHaze * swHaze)))` : "swnR"};
swnObjR = normalize(vec3(swnObjR.x, max(swnObjR.y, 0.02), swnObjR.z));
// Where the reflected ray turns faster across the screen than the view (grazing ripples), and where the fog leaves
// almost nothing of the water: known before the march, which then does not run.
float swnObjFade = (1.0 - smoothstep(0.2, 0.45, swnShade)) * smoothstep(-0.01, 0.03, swnRawY)
  * (1.0 - smoothstep(12.0, 48.0, length(fwidth(swnObjR)) / max(length(fwidth(swnV)), 0.00001))) * step(0.001, swnAirKeep);
`)}#if ${WATER_DETAIL_DEFINE} < 2\n${bind(`swnObjFade = swnObjFade * smoothstep(${f(SSR_FRESNEL_FADE[0])}, ${f(SSR_FRESNEL_FADE[1])}, swnFres);\n`)}#endif\n`
      + `#ifdef ${WATER_NODE_PLANAR_DEFINE}\n{\n${surfaceLocals(position)}${bind("float swnHeight = swnData.x;\n")}`
      + `#ifdef ${WATER_GPU_WAVES_DEFINE}\nswnHeight = ${this.value(this.waveHeight, "0.0")};\n#endif\n`
      + bind(`float swnObject = abs(swnContact(swnPos.xz, swnHeight));\nif (U.${PLANAR_UNIFORM}.x > 0.5) {${lookup}\n}\n`)
        .replace(/\bSW_TO_LINEAR\(/g, "toLinearSpace(")
      + `}\n#endif\n#if ${march}\n`
      + bind(`if (U.${PLANAR_UNIFORM}.x < 0.5 && swnObjFade > 0.0) {
  swnObj = swMarch(${position}.xyz, swnObjR, ${this.viewProjection.associatedVariableName}, ${this.view.associatedVariableName}, ${eye});
}
`) + "#endif\n"
      + bind(`swnObj.a = swnObj.a * swnObjFade;
swnSky = mix(swnSky, swnObj.rgb, swnObj.a);
`) + "#endif\n";
  }
}
RegisterClass("BABYLON.WaterReflectionBlock", WaterReflectionBlock);

/** Water Colors' uniforms, apart from every other water uniform (the Water Waves node's foam terms are `hapticWaterNodeFoam`). */
const WATER_NODE_COLOR_UNIFORMS = ["hapticWaterNodeShallowColor", "hapticWaterNodeDeepColor", "hapticWaterNodeFoamColor"] as const;
const COLOR_UNIFORMS = WATER_NODE_COLOR_UNIFORMS;
/** Partner k's colours (`WaterNodeSurface.partners`), in `COLOR_UNIFORMS` order: `hapticWaterNodeShallowColor${k}` and so on. */
const PARTNER_COLOR_UNIFORMS = Array.from({ length: WATER_BLEND_COLOR_PARTNERS }, (_, k) => COLOR_UNIFORMS.map((name) => `${name}${k}`));
const BLEND_SHARES_VARYING = "vHapticWaterNodeShares";
/** How the water at a vertex differs from water elsewhere (`placeSource`). */
const PLACE_VARYING = "vHapticWaterNodePlace";
const COLOR_FIELDS = ["shallowColor", "deepColor", "foamColor"] as const;
/** The Realistic defaults a material preview shows. */
const PREVIEW_WATER = createDefaultWaterDefinition();
const colorScratch = new Color3(), linearScratch = new Color3();

/**
 * Binds one water's linear colours, for every water drawn, so without allocating. w: Opacity with Shallow Color, the
 * scene's `light` on the water with Deep Color, Color Variation with Foam Color.
 */
function bindColors(effect: Effect, names: readonly string[], water: WaterDefinition, light: number, exact: boolean): void {
  const v = uniformValues;
  for (let i = 0; i < names.length; i++) {
    const color = water[COLOR_FIELDS[i]!];
    colorScratch.set(color[0], color[1], color[2]).toLinearSpaceToRef(linearScratch, exact);
    v[0] = linearScratch.r; v[1] = linearScratch.g; v[2] = linearScratch.b; v[3] = i === 0 ? water.opacity : i === 1 ? light : water.colorVariation; bindUniformValues(effect, names[i]!);
  }
}

/**
 * Water Colors: the asset's Shallow, Deep and Foam Color (linear, as built-in water converts them) and its Opacity, so a
 * Custom Material follows the Water asset's Inspector. Where the water mesh blends with neighbours coloured unlike it,
 * the colours mix toward theirs by the same per-vertex shares built-in water uses, so a Custom Material body and its
 * neighbours meet in one colour. Deep Color varies from place to place over open water by Color Variation (`placeSource`,
 * a vertex's, fixed in the world, so neighbours agree on that too). Scene Light is how strongly the scene lights the water's own
 * colour, as built-in water scales it. Off a water mesh (a material preview) the default water's.
 */
export class WaterColorsBlock extends WaterNodeBlock {
  constructor(name: string) {
    super(name);
    this.registerInput("worldPosition", Types.Vector4);
    for (const output of ["shallowColor", "deepColor", "foamColor"]) this.registerOutput(output, Types.Color3);
    this.registerOutput("opacity", Types.Float);
    this.registerOutput("sceneLight", Types.Float);
  }
  get worldPosition() { return this._inputs[0]!; }
  get shallowColor() { return this._outputs[0]!; }
  get deepColor() { return this._outputs[1]!; }
  get foamColor() { return this._outputs[2]!; }
  get opacity() { return this._outputs[3]!; }
  /** How strongly the scene lights the water's own colour, as built-in water scales Deep Color (`sceneWaterBodyLight`). */
  get sceneLight() { return this._outputs[4]!; }
  override getClassName(): string { return "WaterColorsBlock"; }
  override prepareDefines(defines: NodeMaterialDefines, material: NodeMaterial, mesh?: AbstractMesh): void {
    prepareSurfaceDefines(defines, material, mesh, false);
    defines.setValue(WATER_NODE_BLEND_DEFINE, isWaterSurfaceMesh(mesh) && mesh!.isVerticesDataPresent("hapticWaterBlendColors"), true);
  }
  override bind(effect: Effect, material: NodeMaterial, mesh?: Mesh): void {
    const surface = meshWaterNodeSurface(mesh), w = surface?.water ?? PREVIEW_WATER, exact = material.getScene().getEngine().useExactSrgbConversions;
    const scene = material.getScene(), light = sceneWaterBodyLight(scene, w, waterSkyCube(scene) !== null);
    bindWaterPattern(effect, scene);
    bindColors(effect, COLOR_UNIFORMS, w, light, exact);
    // An empty slot repeats the asset's own colours, so a share toward it changes nothing.
    for (let k = 0; k < WATER_BLEND_COLOR_PARTNERS; k++) bindColors(effect, PARTNER_COLOR_UNIFORMS[k]!, surface?.partners[k] ?? w, light, exact);
  }
  protected override _buildBlock(state: NodeMaterialBuildState): this {
    super._buildBlock(state);
    for (const name of [...COLOR_UNIFORMS, ...PARTNER_COLOR_UNIFORMS.flat()]) state._emitUniformFromString(name, Types.Vector4);
    // The partners' shares: partner 0's in hapticWaterBlend's w, partners 1 and 2's in hapticWaterBlendColors.
    const vertex = state._vertexState;
    declareWaterAttributes(vertex, WATER_BLEND_ATTRIBUTE_CONDITION, [["hapticWaterBlend", 4]]);
    declareWaterAttributes(vertex, WATER_NODE_BLEND_DEFINE, [["hapticWaterBlendColors", 2]]);
    if (vertex._emitVaryingFromString(BLEND_SHARES_VARYING, Types.Vector3, WATER_NODE_BLEND_DEFINE)) {
      vertex.compilationString += `#ifdef ${WATER_NODE_BLEND_DEFINE}\n${BLEND_SHARES_VARYING} = vec3(hapticWaterBlend.w, hapticWaterBlendColors);\n#endif\n`;
    }
    state._emitVaryingFromString(BLEND_SHARES_VARYING, Types.Vector3, WATER_NODE_BLEND_DEFINE);
    const shares = BLEND_SHARES_VARYING;
    const color = (i: number, swizzle: string) => {
      const own = `${COLOR_UNIFORMS[i]}.${swizzle}`;
      const mixed = `${own} * (1.0 - ${shares}.x - ${shares}.y - ${shares}.z)`
        + PARTNER_COLOR_UNIFORMS.map((names, k) => ` + ${names[i]}.${swizzle} * ${shares}.${"xyz"[k]}`).join("");
      return { own, mixed };
    };
    const outputs = [...COLOR_UNIFORMS.map((_, i) => [this._outputs[i]!, color(i, "rgb")] as const), [this.opacity, color(0, "w")] as const];
    for (const [output, { own, mixed }] of outputs) {
      if (!output.hasEndpoints) continue;
      state.compilationString += `${state._declareOutput(output)} = ${own};\n#ifdef ${WATER_NODE_BLEND_DEFINE}\n${output.associatedVariableName} = ${mixed};\n#endif\n`;
    }
    if (this.deepColor.hasEndpoints) {
      const deep = this.deepColor.associatedVariableName, varied = color(2, "w"), shallow = color(0, "rgb");
      declareWaterPattern(vertex);
      declareWaterAttributes(vertex, WATER_SURFACE_DEFINE, [["hapticWaterData", 4]]);
      if (vertex._emitVaryingFromString(PLACE_VARYING, Types.Float, WATER_SURFACE_DEFINE)) {
        // The mesh's spacing is in its data only on the GPU path; CPU-displaced water is as fine as a pattern texel.
        vertex.compilationString += `#if defined(${WATER_SURFACE_DEFINE}) && !defined(${WATER_DEPTH_PRE_PASS_DEFINE})\n{\nfloat swvSpan = 0.0;\n#ifdef ${WATER_GPU_WAVES_DEFINE}\nswvSpan = hapticWaterData.x;\n#endif\n`
          + `${PLACE_VARYING} = ${placeSource(`((${this.worldPosition.connectedPoint!.associatedVariableName}.xz + ${ORIGIN_UNIFORM}.xz) / ${UPM})`, `swvSpan / ${UPM}`)};\n}\n#endif\n`;
      }
      state._emitVaryingFromString(PLACE_VARYING, Types.Float, WATER_SURFACE_DEFINE);
      state.compilationString += `#ifdef ${WATER_SURFACE_DEFINE}\n{\nfloat swnVaried = ${varied.own};\nvec3 swnTint = ${shallow.own};\n`
        + `#ifdef ${WATER_NODE_BLEND_DEFINE}\nswnVaried = ${varied.mixed};\nswnTint = ${shallow.mixed};\n#endif\n`
        + bind(`
float swnPlace = ${PLACE_VARYING} * swnVaried;
// Clearer, greener water in some places, darker in others.
${deep} = ${deep} * (1.0 + 1.1 * swnPlace) + swnTint * (0.05 * max(swnPlace, 0.0));
`) + "}\n#endif\n";
    }
    state.compilationString += this.declare(state, this.sceneLight, `${COLOR_UNIFORMS[1]}.w`);
    return this;
  }
}
RegisterClass("BABYLON.WaterColorsBlock", WaterColorsBlock);

/** A blending surface's ownership margin in world units (`hapticWaterBlend.z`), for the cut. */
const CUT_MARGIN_VARYING = "vHapticWaterNodeMargin";
const FULL_VIEWPORT = { x: 0, y: 0, width: 1, height: 1 };
const cutRemovals = new WeakMap<AbstractMesh, { frame: number; render: number; view: number; selected: WaterRemovalCandidate[]; gaps: Float64Array; bounds: Float64Array }>();
/** The removal volumes `mesh` cuts in this view (`selectWaterRemovals`) and the box around them, chosen at its first draw of it. */
function meshRemovals(scene: Scene, mesh: AbstractMesh): { readonly selected: readonly WaterRemovalCandidate[]; readonly bounds: Float64Array } {
  const data = sceneWaterBindingData(scene);
  let cache = cutRemovals.get(mesh);
  if (!cache) cutRemovals.set(mesh, cache = { frame: -1, render: -1, view: -1, selected: [], gaps: new Float64Array(WATER_REMOVAL_SLOTS + 1), bounds: new Float64Array(6) });
  const view = data.removals.length ? scene.getTransformMatrix().updateFlag : -1;
  if (cache.frame !== data.frame || cache.render !== data.render || cache.view !== view) {
    selectWaterRemovals(scene, data.removals, mesh, cache.selected, cache.gaps);
    waterRemovalBounds(cache.selected, cache.bounds);
    cache.frame = data.frame;
    cache.render = data.render;
    cache.view = view;
  }
  return cache;
}

/**
 * Water Cut: removes water for whatever Material a water mesh draws; the compiler adds one to every
 * Surface Material, and on any other mesh it compiles away. Removed water is inside one of the removal volumes nearest the eye
 * (`selectWaterRemovals`), over known terrain above the geometry's waterline (Wave Height: the Water Waves node's
 * vertex height on the GPU path, the displaced vertices' own otherwise), or, on a blending surface, water a neighbour
 * owns. The depth pre-pass (colour writes off, under its own render pass: `WATER_DEPTH_PRE_PASS_DEFINE`) discards it at
 * once and returns before the look, so the colour pass, which draws at the depth it left, shades none of it; it discards it at the very end, after every derivative of the look was
 * taken with the whole quad running. A blending GPU-path surface also culls vertices deep in water it never draws
 * (`waterBlendCullSource`). In the scene effects' geometry pass (`WATER_EFFECTS_GEOMETRY_DEFINE`) the water writes no
 * normal or reflectivity, as built-in water writes none, so ambient occlusion and Real-Time Reflections skip it.
 */
export class WaterCutBlock extends WaterNodeBlock {
  constructor(name: string) {
    super(name);
    this.registerInput("worldPosition", Types.Vector4);
    this.registerInput("waveHeight", Types.Float, true);
  }
  get worldPosition() { return this._inputs[0]!; }
  /** The geometry's wave height on the GPU path: the Water Waves node's vertex height (the compiler connects it). */
  get waveHeight() { return this._inputs[1]!; }
  override getClassName(): string { return "WaterCutBlock"; }
  override prepareDefines(defines: NodeMaterialDefines, material: NodeMaterial, mesh?: AbstractMesh): void {
    prepareSurfaceDefines(defines, material, mesh, false);
    const scene = material.getScene(), engine = scene.getEngine(), water = isWaterSurfaceMesh(mesh);
    const blending = isBlendingWaterSurface(mesh);
    defines.setValue(WATER_BLEND_DEFINE, blending, true);
    defines.setValue(WATER_OWNERSHIP_DEFINE, blending && (meshWaterNodeSurface(mesh)?.ownership ?? null) !== null, true);
    defines.setValue(WATER_DEPTH_PRE_PASS_DEFINE, water && !engine.getColorWrite(), true);
    // Registered with the pass's geometry task before its first readiness probe, so it never changes for the pass.
    defines.setValue(WATER_EFFECTS_GEOMETRY_DEFINE, water && isSpatialGeometryPass(scene, engine.currentRenderPassId), true);
  }
  override bind(effect: Effect, material: NodeMaterial, mesh?: Mesh): void {
    if (!isWaterSurfaceMesh(mesh)) return;
    const scene = material.getScene(), { selected, bounds } = meshRemovals(scene, mesh!);
    bindSurface(effect, scene, mesh);
    const ownership = meshWaterNodeSurface(mesh)?.ownership;
    if (ownership) {
      const engine = scene.getEngine();
      writeOwnershipView(ownership, scene.getViewMatrix().m, scene.getProjectionMatrix().m, engine.currentViewport ?? FULL_VIEWPORT,
        engine.getRenderWidth(), engine.getRenderHeight());
      effect.setFloatArray4(WATER_OWNERSHIP_UNIFORM, ownership);
    }
    for (let i = 0; i < 2; i++) effect.setFloat4(WATER_REMOVAL_BOUNDS_UNIFORMS[i]!, bounds[i * 3]!, bounds[i * 3 + 1]!, bounds[i * 3 + 2]!, 0);
    for (let i = 0; i < WATER_REMOVAL_SLOTS; i++) {
      const entry = selected[i];
      if (!entry) {
        effect.setFloat4(WATER_REMOVAL_SHAPE_UNIFORMS[i]!, 0, 0, 0, 0);
        effect.setMatrix(WATER_REMOVAL_UNIFORMS[i]!, Matrix.IdentityReadOnly);
        continue;
      }
      const shape = entry.shape ??= waterRemovalShapeVector(entry.volume);
      effect.setFloat4(WATER_REMOVAL_SHAPE_UNIFORMS[i]!, shape[0], shape[1], shape[2], shape[3]);
      effect.setMatrix(WATER_REMOVAL_UNIFORMS[i]!, entry.inverse ??= entry.mesh.getWorldMatrix().clone().invert());
    }
  }
  protected override _buildBlock(state: NodeMaterialBuildState): this {
    super._buildBlock(state);
    const vertex = state._vertexState;
    emitWaterSurfaceVaryings(state);
    emitFieldHelpers(state);
    for (const name of [...WATER_REMOVAL_BOUNDS_UNIFORMS, ...WATER_REMOVAL_SHAPE_UNIFORMS]) state._emitUniformFromString(name, Types.Vector4, WATER_SURFACE_DEFINE);
    for (const name of WATER_REMOVAL_UNIFORMS) state._emitUniformFromString(name, Types.Matrix, WATER_SURFACE_DEFINE);
    state._emitFunction("swRemoval", `#ifdef ${WATER_SURFACE_DEFINE}\n${bind(REMOVAL_HELPER)}#endif\n`, "");
    if (!state.uniforms.includes(WATER_OWNERSHIP_UNIFORM)) {
      state.uniforms.push(WATER_OWNERSHIP_UNIFORM);
      state._uniformDeclaration += `#ifdef ${WATER_OWNERSHIP_DEFINE}\n${WATER_OWNERSHIP_DECLARATION}\n#endif\n`;
    }
    state._emitFunction("swOwnership", `#ifdef ${WATER_OWNERSHIP_DEFINE}\n${bind(ownershipSource())}#endif\n`, "");
    // The ownership margin, and on the GPU path (only a graph with Water Waves has one) the blend cull, once the vertex
    // program has written its clip position.
    declareWaterAttributes(vertex, WATER_BLEND_ATTRIBUTE_CONDITION, [["hapticWaterBlend", 4]]);
    // The colour pass draws at its pre-pass's depth (`TransparentDepthPrePass`): both programs must place a vertex alike.
    vertex._emitFunction("hapticWaterInvariant", `#ifdef ${WATER_SURFACE_DEFINE}\ninvariant gl_Position;\n#endif\n`, "");
    const gpu = this.waveHeight.isConnected;
    if (vertex._emitVaryingFromString(CUT_MARGIN_VARYING, Types.Float, WATER_BLEND_DEFINE)) {
      vertex.compilationString += `#ifdef ${WATER_BLEND_DEFINE}\n${CUT_MARGIN_VARYING} = hapticWaterBlend.z;\n#endif\n`;
      if (gpu) vertex._injectAtEnd += waterBlendCullSource();
    }
    state._emitVaryingFromString(CUT_MARGIN_VARYING, Types.Float, WATER_BLEND_DEFINE);
    const removed = state._getFreeVariableName("swnRemoved");
    const cut = WATER_REMOVAL_UNIFORMS.map((name, i) => `swRemoval(U.${name}, U.${WATER_REMOVAL_SHAPE_UNIFORMS[i]}, swnPos)`).reduce((a, b) => `min(${a}, ${b})`);
    // Only real terrain removes water: cells extended past a landscape's edge (alpha ramp) never do.
    state.compilationString += `#ifdef ${WATER_SURFACE_DEFINE}\nbool ${removed} = false;\n{\n`
      + surfaceLocals(this.worldPosition.associatedVariableName)
      + bind("float swnHeight = swnData.x;\nfloat swnKeep = 1.0;\n")
      + (gpu ? `#ifdef ${WATER_GPU_WAVES_DEFINE}\nswnHeight = ${this.waveHeight.associatedVariableName};\n#endif\n` : "")
      // The seam per pixel where the surface's participants allow (`WATER_OWNERSHIP_DEFINE`), else the per-vertex margin.
      // There exactly one surface keeps each pixel; interpolated seams part a little, so each side keeps a little past its own.
      + `#ifdef ${WATER_BLEND_DEFINE}\n#ifdef ${WATER_OWNERSHIP_DEFINE}\n`
      + `float swnCell = 1000000.0;\n#ifdef ${WATER_GPU_WAVES_DEFINE}\nswnCell = swnData.x;\n#endif\n`
      + `swnKeep = min(swnData.y, swOwned(swnPos, ${CUT_MARGIN_VARYING}, swnCell));\n` + "#else\n"
      + `swnKeep = min(swnData.y, ${CUT_MARGIN_VARYING} + max(${f(VERTEX_SEAM_OVERLAP)}, fwidth(${CUT_MARGIN_VARYING})));\n#endif\n#endif\n`
      + bind(`vec4 swnGround = swnField(swnPos.xz);\nfloat swnCut = 1.0;
// Most water lies near none of the volumes.
if (all(lessThanEqual(abs(swnPos - U.${WATER_REMOVAL_BOUNDS_UNIFORMS[0]}.xyz), U.${WATER_REMOVAL_BOUNDS_UNIFORMS[1]}.xyz))) { swnCut = ${cut}; }
`)
      + `${removed} = swnCut < 0.0 || swnKeep < 0.0 || (swnGround.w > ${f(WATER_FIELD_TERRAIN_ALPHA)} && swnGround.y + swnHeight <= 0.0);\n}\n`
      + `#ifdef ${WATER_DEPTH_PRE_PASS_DEFINE}\nif (${removed}) { discard; }\nreturn;\n#endif\n#endif\n`;
    state._injectAtEnd += `#if defined(${WATER_SURFACE_DEFINE}) && !defined(${WATER_DEPTH_PRE_PASS_DEFINE})\nif (${removed}) { discard; }\n#endif\n`;
    // After the output's geometry writes: the encoded zero normal and zero reflectivity those effects skip.
    state._injectAtEnd += `#ifdef ${WATER_EFFECTS_GEOMETRY_DEFINE}\n${geometryOutputWrite("PREPASS_WORLD_NORMAL", "vec4(0.5, 0.5, 0.5, 1.0)")}`
      + `${geometryOutputWrite("PREPASS_REFLECTIVITY", "vec4(0.0, 0.0, 0.0, 1.0)")}#endif\n`;
    return this;
  }
}
RegisterClass("BABYLON.WaterCutBlock", WaterCutBlock);

/**
 * Water Coverage: built-in water's coverage raise (`beforeFogSource`) for a translucent Material a water mesh draws; the
 * compiler adds one before the fog, and on any other mesh it compiles away. In an 8-bit display target light brighter
 * than the display shows would clip to a dim, half-covered white: the coverage rises instead, by the brightest channel
 * (to at most 1), and the colour comes down as far, so the light added over the background is kept (glints and foam over
 * clear shallow water). Scene Linear (`IMAGEPROCESSINGPOSTPROCESS`, a half-float target) never clips, and keeps both.
 */
export class WaterCoverageBlock extends WaterNodeBlock {
  constructor(name: string) {
    super(name);
    this.registerInput("color", Types.Color3);
    this.registerInput("alpha", Types.Float);
    this.registerOutput("rgb", Types.Color3);
    this.registerOutput("a", Types.Float);
  }
  get color() { return this._inputs[0]!; }
  get alpha() { return this._inputs[1]!; }
  get rgb() { return this._outputs[0]!; }
  get a() { return this._outputs[1]!; }
  override getClassName(): string { return "WaterCoverageBlock"; }
  override prepareDefines(defines: NodeMaterialDefines, material: NodeMaterial, mesh?: AbstractMesh): void {
    prepareSurfaceDefines(defines, material, mesh, false);
  }
  protected override _buildBlock(state: NodeMaterialBuildState): this {
    super._buildBlock(state);
    const color = this.color.associatedVariableName, alpha = this.alpha.associatedVariableName;
    const rgb = this.rgb.associatedVariableName, a = this.a.associatedVariableName;
    state.compilationString += `${state._declareOutput(this.rgb)} = ${color};\n${state._declareOutput(this.a)} = ${alpha};\n`
      + `#if defined(${WATER_SURFACE_DEFINE}) && !defined(IMAGEPROCESSINGPOSTPROCESS)\n{\n`
      + bind(`float swnBright = max(max(${color}.r, ${color}.g), max(${color}.b, 1.0));
${a} = min(${alpha} * swnBright, 1.0);
${rgb} = ${color} * (${alpha} / max(${a}, 0.00001));
`) + "}\n#endif\n";
    return this;
  }
}
RegisterClass("BABYLON.WaterCoverageBlock", WaterCoverageBlock);

let nodeMarch: string | undefined;
/**
 * Built-in water's screen-space march (`marchSource`) with the view, view-projection and eye as parameters: the node's
 * own matrix inputs, which follow the floating origin as the graph's positions do.
 */
function nodeMarchSource(): string {
  nodeMarch ??= stripShaderComments(marchSource()
    .replace("vec4 swMarch(vec3 swOrigin, vec3 swRay) {", "vec4 swMarch(vec3 swOrigin, vec3 swRay, mat4 swVP, mat4 swV, vec3 swEyeP) {")
    .replace(/\bviewProjection\b/g, "swVP").replace(/\(view \*/g, "(swV *").replace(/\bvEyePosition\.xyz/g, "swEyeP"));
  return nodeMarch;
}

/** Water node blocks that sample the view's scene copy: (refraction-style reads, reflection marches). */
const COPY_BLOCKS = [WaterSceneColorBlock, WaterDepthFadeBlock];

/**
 * What a built material's graph reads from the view's scene copy: `refraction` for Water Scene Color and Water Depth
 * Fade, `reflection` for Water Reflection (which marches it for objects).
 */
export function materialSceneCopyUse(material: Material | null | undefined): { refraction: boolean; reflection: boolean } {
  const blocks = material instanceof NodeMaterial ? material.attachedBlocks : [];
  return {
    refraction: blocks.some((block) => COPY_BLOCKS.some((type) => block instanceof type)),
    reflection: blocks.some((block) => block instanceof WaterReflectionBlock),
  };
}
