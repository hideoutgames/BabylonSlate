import type { DataBuffer } from "@babylonjs/core/Buffers/dataBuffer";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { WORLD_DEBUG_NO_LOCAL_LIGHTS_DEFINE, WORLD_DEBUG_NO_SHADOW_TAPS_DEFINE, worldDebugOff } from "./world-debug";
import { isTileBasedGpu } from "./device-profile";
import { Constants } from "@babylonjs/core/Engines/constants";
import { ShaderStore } from "@babylonjs/core/Engines/shaderStore";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { ThinEngine } from "@babylonjs/core/Engines/thinEngine";
import {
  NodeMaterialBlockConnectionPointTypes,
} from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockConnectionPointTypes";
import { NodeMaterialBlockTargets } from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockTargets";
import type { NodeMaterial, NodeMaterialDefines } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { NodeMaterialBlock } from "@babylonjs/core/Materials/Node/nodeMaterialBlock";
import { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import type { CubeTexture } from "@babylonjs/core/Materials/Textures/cubeTexture";
import type { InternalTexture } from "@babylonjs/core/Materials/Textures/internalTexture";
import type { Effect } from "@babylonjs/core/Materials/effect";
import { Material } from "@babylonjs/core/Materials/material";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { GetEnvironmentBRDFTexture } from "@babylonjs/core/Misc/brdfTextureTools";
import type { Scene } from "@babylonjs/core/scene";
import type { NodeMaterialBuildState } from "@babylonjs/core/Materials/Node/nodeMaterialBuildState";
import { SphericalHarmonics, type SphericalPolynomial } from "@babylonjs/core/Maths/sphericalPolynomial";
import { RegisterClass } from "@babylonjs/core/Misc/typeStore";
import { EMIT_LIGHT_MATERIAL_TEXTURES } from "@haptic/shader-graph";
import { areaEmissionTexture } from "./area-emission-array";
import { bindEmissiveLight } from "./emissive-light";
import { EMISSIVE_LIGHT_DEFINE, EMISSIVE_LIGHT_INCLUDE } from "./emissive-light-define";
import { areaLightLtcTexture, awaitsAreaLightTable } from "./area-light-resources";
import { CEL_UNIFORMS, bindCelSettings, celFunctions } from "./cel-shader";
import { onContextRestored } from "./context-restore";
import { HAPTIC_CLUSTERS_GLSL, HAPTIC_LIGHTS_GLSL, bindHapticClusters, bindHapticLights } from "./haptic-lights";
import { HAPTIC_LIGHT_UNIFORM_BLOCKS } from "./material-record";
import {
  HAPTIC_ENVIRONMENT_BLOCK,
  HAPTIC_ENVIRONMENT_FLOATS,
  HAPTIC_ENVIRONMENT_GLSL,
  HAPTIC_IRRADIANCE_KEYS,
  HAPTIC_SHADOW_ATLAS,
  HAPTIC_SHADOW_ATLAS_DEPTH,
  HAPTIC_LIGHTING_FUNCTIONS_GLSL,
  hapticLightingGlsl,
  SHADOW_PLAIN_READ,
} from "./haptic-lighting-shader";
import { sceneReadsScreenShadows, sceneRenderingSettings } from "./render-settings";
import { sceneShadowsNarrow } from "./shadow-filter";
import { screenShadowsForPass, screenShadowsPlaceholder } from "./screen-shadows";
import { spatialEffectsUnsupported } from "./spatial-effects";
import { isWaterSurfaceMesh } from "./water-surface-block";
import { waterDebugOff } from "./water-debug";
import { shadowAtlasTexture } from "./shadow-atlas";
import { surfaceFrontFacing } from "./surface-facing";
import { GEOMETRY_PASS_WITHOUT_COLOR, isGeometryPassWithoutColor } from "./geometry-surface-output-block";

interface EnvironmentUboEntry {
  data: Float32Array;
  buffer: DataBuffer;
}

interface SceneEnvironmentUbos {
  disabled: EnvironmentUboEntry;
  active: Map<BaseTexture, EnvironmentUboEntry>;
}

const sceneEnvironmentUbos = new WeakMap<Scene, SceneEnvironmentUbos>();

// The making of each is apart, since a function with callbacks over its arguments allocates their shared scope at every call.
function environmentUbosFor(scene: Scene): SceneEnvironmentUbos {
  return sceneEnvironmentUbos.get(scene) ?? createEnvironmentUbos(scene);
}

function createEnvironmentUbos(scene: Scene): SceneEnvironmentUbos {
  const engine = scene.getEngine();
  const disabledData = new Float32Array(HAPTIC_ENVIRONMENT_FLOATS);
  // `hapticEnvironment = vec4(1, 0, 0, 0)`: scale zero, read before sampling.
  disabledData[16] = 1;
  const disabled = { data: disabledData, buffer: engine.createUniformBuffer(disabledData, HAPTIC_ENVIRONMENT_BLOCK) };
  const made: SceneEnvironmentUbos = { disabled, active: new Map() };
  sceneEnvironmentUbos.set(scene, made);
  // A restored context keeps none of these buffers, and Babylon rebuilds only `UniformBuffer` wrappers: each is
  // made again from the bytes it held.
  const restored = engine.onContextRestoredObservable.add(() => {
    for (const entry of [made.disabled, ...made.active.values()]) entry.buffer = engine.createUniformBuffer(entry.data, HAPTIC_ENVIRONMENT_BLOCK);
  });
  scene.onDisposeObservable.addOnce(() => {
    engine.onContextRestoredObservable.remove(restored);
    const current = sceneEnvironmentUbos.get(scene);
    if (!current) return;
    sceneEnvironmentUbos.delete(scene);
    engine._releaseBuffer(current.disabled.buffer);
    for (const entry of current.active.values()) engine._releaseBuffer(entry.buffer);
    current.active.clear();
  });
  return made;
}

function writeEnvironmentFloat(data: Float32Array, index: number, value: number): boolean {
  const f = Math.fround(value);
  if (data[index] === f) return false;
  data[index] = f;
  return true;
}

function createEnvironmentUbo(scene: Scene, state: SceneEnvironmentUbos, environment: BaseTexture): EnvironmentUboEntry {
  const engine = scene.getEngine(), data = new Float32Array(HAPTIC_ENVIRONMENT_FLOATS);
  const entry = { data, buffer: engine.createUniformBuffer(data, HAPTIC_ENVIRONMENT_BLOCK) };
  state.active.set(environment, entry);
  environment.onDisposeObservable.addOnce(() => {
    const removed = state.active.get(environment);
    if (!removed) return;
    state.active.delete(environment);
    engine._releaseBuffer(removed.buffer);
  });
  return entry;
}

/**
 * Binds the `HapticEnvironment` uniform block for `environment` (or the 272-byte zero/disabled block when null).
 * Uploads only when a field actually changes; consecutive draws sharing an environment hit Babylon's UBO binding cache.
 */
function bindHapticEnvironment(scene: Scene, effect: Effect, environment: BaseTexture | null): void {
  const state = environmentUbosFor(scene);
  if (!environment) {
    effect.bindUniformBuffer(state.disabled.buffer, HAPTIC_ENVIRONMENT_BLOCK);
    return;
  }
  let entry = state.active.get(environment);
  const created = !entry;
  entry ??= createEnvironmentUbo(scene, state, environment);
  const data = entry.data;
  let dirty = created;
  const matrix = environment.getReflectionTextureMatrix().m;
  for (let i = 0; i < 16; i++) if (writeEnvironmentFloat(data, i, matrix[i]!)) dirty = true;
  if (writeEnvironmentFloat(data, 16, environment.getSize().width)) dirty = true;
  if (writeEnvironmentFloat(data, 17, environment.lodGenerationScale)) dirty = true;
  if (writeEnvironmentFloat(data, 18, environment.lodGenerationOffset)) dirty = true;
  if (writeEnvironmentFloat(data, 19, scene.iblIntensity * environment.level)) dirty = true;
  const box = environment as CubeTexture;
  const hasBox = !!box.boundingBoxSize;
  if (writeEnvironmentFloat(data, 20, hasBox ? 1 : 0)) dirty = true;
  if (writeEnvironmentFloat(data, 21, environment.coordinatesMode === Constants.TEXTURE_INVCUBIC_MODE ? -1 : 1)) dirty = true;
  if (writeEnvironmentFloat(data, 22, (scene.useRightHandedSystem ? !environment.invertZ : environment.invertZ) ? -1 : 1)) dirty = true;
  if (writeEnvironmentFloat(data, 23, environment.isRGBD ? 2 : environment.gammaSpace ? 1 : 0)) dirty = true;
  if (hasBox) {
    const origin = scene.floatingOriginOffset;
    if (writeEnvironmentFloat(data, 24, box.boundingBoxPosition.x - origin.x)) dirty = true;
    if (writeEnvironmentFloat(data, 25, box.boundingBoxPosition.y - origin.y)) dirty = true;
    if (writeEnvironmentFloat(data, 26, box.boundingBoxPosition.z - origin.z)) dirty = true;
    if (writeEnvironmentFloat(data, 27, 0)) dirty = true;
    if (writeEnvironmentFloat(data, 28, box.boundingBoxSize.x)) dirty = true;
    if (writeEnvironmentFloat(data, 29, box.boundingBoxSize.y)) dirty = true;
    if (writeEnvironmentFloat(data, 30, box.boundingBoxSize.z)) dirty = true;
    if (writeEnvironmentFloat(data, 31, 0)) dirty = true;
  }
  const harmonics = renderingHarmonics(environment.sphericalPolynomial);
  for (let index = 0; index < HAPTIC_IRRADIANCE_KEYS.length; index++) {
    const value = harmonics?.[HAPTIC_IRRADIANCE_KEYS[index]!];
    const base = 32 + index * 4;
    if (writeEnvironmentFloat(data, base, value?.x ?? 0)) dirty = true;
    if (writeEnvironmentFloat(data, base + 1, value?.y ?? 0)) dirty = true;
    if (writeEnvironmentFloat(data, base + 2, value?.z ?? 0)) dirty = true;
    if (writeEnvironmentFloat(data, base + 3, 0)) dirty = true;
  }
  if (dirty) scene.getEngine().updateUniformBuffer(entry.buffer, data);
  effect.bindUniformBuffer(entry.buffer, HAPTIC_ENVIRONMENT_BLOCK);
}

const harmonicsByPolynomial = new WeakMap<SphericalPolynomial, SphericalHarmonics>();

/** Engines that bind the plain depth read's sampler object (`plainDepthSampler`). */
const plainDepthEngines = new WeakSet<AbstractEngine>();

/**
 * WebGL2: the shadow atlas read without compare beside its compare sampler (`HAPTIC_SHADOW_ATLAS_DEPTH`, the same depth
 * texture on another unit): Babylon's patched engine binds that uniform's unit a sampler object without compare,
 * nearest-filtered (a float depth texture filters only through compare), and every other unit none
 * (`_samplerObjectFor`). Made again after a lost context; deleted when the Engine is disposed.
 *
 * A lost context still returns objects from `createSampler`, and they never become valid: a frame drawn while the
 * context is lost would cache one past the restore, and every later bind of it fails (`GL_INVALID_OPERATION`, which
 * fails the presentation check). So none is made while the context is lost (the unit binds none; the lost context
 * discards the draw), and the restore drops a cached sampler that is no longer valid.
 */
function plainDepthSampler(engine: AbstractEngine): void {
  if (plainDepthEngines.has(engine) || !(engine instanceof ThinEngine) || engine.webGLVersion < 2) return;
  const gl = engine._gl as WebGL2RenderingContext;
  if (typeof gl?.createSampler !== "function") return;
  plainDepthEngines.add(engine);
  let sampler: WebGLSampler | null = null;
  const lost = engine.onContextLostObservable.add(() => { sampler = null; });
  const restored = engine.onContextRestoredObservable.add(() => {
    if (sampler && !gl.isSampler(sampler)) sampler = null;
  });
  // The context can outlive the Engine (a canvas a new Engine takes over): delete the sampler with the Engine.
  engine.onDisposeObservable.addOnce(() => {
    engine.onContextLostObservable.remove(lost);
    engine.onContextRestoredObservable.remove(restored);
    if (sampler && gl.isSampler(sampler)) gl.deleteSampler(sampler);
    sampler = null;
  });
  engine._samplerObjectFor = (name) => {
    if (name !== HAPTIC_SHADOW_ATLAS_DEPTH) return null;
    if (!sampler) {
      if (gl.isContextLost()) return null;
      sampler = gl.createSampler();
      gl.samplerParameteri(sampler, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.samplerParameteri(sampler, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.samplerParameteri(sampler, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.samplerParameteri(sampler, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.samplerParameteri(sampler, gl.TEXTURE_COMPARE_MODE, gl.NONE);
    }
    return sampler;
  };
}

/** The harmonics Babylon's PBR lights with: converted from the cube's polynomial and pre-scaled, once per polynomial. */
function renderingHarmonics(polynomial: SphericalPolynomial | null): SphericalHarmonics | null {
  if (!polynomial) return null;
  let harmonics = harmonicsByPolynomial.get(polynomial);
  if (!harmonics) {
    harmonics = SphericalHarmonics.FromPolynomial(polynomial);
    harmonics.preScaleForRendering();
    harmonicsByPolynomial.set(polynomial, harmonics);
  }
  return harmonics;
}

function celMode(scene: Scene): boolean {
  return sceneRenderingSettings(scene).mode === "cel";
}

/**
 * Whether `material` can read Screen-Space Shadows on `mesh` (`HAPTIC_SCREEN_SHADOWS`): in a world view's PBR Scene with spatial effects whose
 * device draws the spatial geometry pass, for an opaque or masked lit surface (the compiler's transparency mode) that is
 * not water: a blended or water surface is not what the depth holds. Not whether the plan carries them now: a pass
 * without them binds the placeholder with the read off (`bindReceiver`), so a quality tier or a setting that turns them
 * on or off links no lit program again. The render mode or the device's support flips it, never a light change.
 */
function screenShadows(scene: Scene, material: NodeMaterial, mesh: AbstractMesh, unlit: boolean): boolean {
  const state = sceneRenderingSettings(scene);
  return state.mode === "pbr" && sceneReadsScreenShadows(scene) && !spatialEffectsUnsupported(scene) &&
    !unlit && material.transparencyMode !== Material.MATERIAL_ALPHABLEND &&
    material.transparencyMode !== Material.MATERIAL_ALPHATESTANDBLEND && !isWaterSurfaceMesh(mesh);
}

const screenShadowEffects = new WeakMap<Effect, boolean>();

/** Whether `effect` reads the screen shadows; as `celEffect`, a draw binds for its own Effect. */
function screenShadowEffect(effect: Effect): boolean {
  let reads = screenShadowEffects.get(effect);
  if (reads === undefined) {
    reads = /^#define HAPTIC_SCREEN_SHADOWS$/m.test(effect.defines);
    screenShadowEffects.set(effect, reads);
  }
  return reads;
}

const unlitGeometryEffects = new WeakMap<Effect, boolean>();

/**
 * Whether `effect` is a geometry pass program without a colour output (`GEOMETRY_PASS_WITHOUT_COLOR`): it compiles no
 * lighting, so it reads nothing the block binds. Decided once per Effect.
 */
function unlitGeometryEffect(effect: Effect): boolean {
  let unlit = unlitGeometryEffects.get(effect);
  if (unlit === undefined) {
    unlit = isGeometryPassWithoutColor(effect.defines);
    unlitGeometryEffects.set(effect, unlit);
  }
  return unlit;
}

const celEffects = new WeakMap<Effect, boolean>();

/** Whether `effect` is a CEL program. A draw binds for its own Effect, which can be the previous mode's until the new one compiles. */
function celEffect(effect: Effect): boolean {
  let cel = celEffects.get(effect);
  if (cel === undefined) {
    cel = /^#define HAPTIC_CEL$/m.test(effect.defines);
    celEffects.set(effect, cel);
  }
  return cel;
}

const emissiveLightEffects = new WeakMap<Effect, boolean>();

/** Whether `effect` reads the light volume of glowing Materials (`emissive-light.ts`). */
function emissiveLightEffect(effect: Effect): boolean {
  let reads = emissiveLightEffects.get(effect);
  if (reads === undefined) {
    reads = new RegExp(`^#define ${EMISSIVE_LIGHT_DEFINE}$`, "m").test(effect.defines);
    emissiveLightEffects.set(effect, reads);
  }
  return reads;
}

/** Its GLSL's place in every lit program's source, where no program without the define keeps anything of it. */
ShaderStore.IncludesShadersStore[EMISSIVE_LIGHT_INCLUDE] ??= "// Emissive light";

/**
 * How many textures `material`'s graph reads past what a lit program has room for beside the light volume, or 0. Such a
 * Material draws without the light of glowing Materials: with it, it would not link.
 */
export function texturesPastEmissiveLight(material: Material): number {
  // The block reads the shadow atlas, the screen shadows, the environment and its table, the area lights' table and
  // emission, and the volume: seven of the sixteen. Contact Hardening reads the atlas once more.
  const room = EMIT_LIGHT_MATERIAL_TEXTURES - (sceneUsesContactHardeningShadows(material.getScene()) ? 1 : 0);
  return Math.max(0, Number(material.metadata?.textureUnits ?? 0) - room);
}

const contactHardeningEffects = new WeakMap<Effect, boolean>();

/** Whether `effect` compiled Contact Hardening (PCSS) and declares `hapticShadowAtlasDepth`. */
function contactHardeningEffect(effect: Effect): boolean {
  let enabled = contactHardeningEffects.get(effect);
  if (enabled === undefined) {
    enabled = /^#define HAPTIC_SHADOW_CONTACT_HARDENING$/m.test(effect.defines);
    contactHardeningEffects.set(effect, enabled);
  }
  return enabled;
}

/** Whether `scene` requires Contact Hardening (PCSS) in its lit surface programs. */
export function sceneUsesContactHardeningShadows(scene: Scene): boolean {
  if (sceneRenderingSettings(scene).shadows.filter === "pcss") return true;
  for (const light of scene.lights) {
    const shadow = light.getShadowGenerator() as { useContactHardeningShadow?: boolean } | null | undefined;
    if (shadow?.useContactHardeningShadow) return true;
  }
  return false;
}

/** The Scene's environment cube as it lights `scene`'s current mesh (a reflection probe's, `mesh-environment.ts`). */
/** The cube that lights the mesh being bound (its Reflection Probe's, or the Scene's), once it can be sampled. */
export function environmentCube(scene: Scene): BaseTexture | null {
  const texture = scene.environmentTexture;
  return texture && texture.isCube && texture.isReadyOrNotBlocking() ? texture : null;
}

/**
 * The 1 × 1 cube behind `environmentPlaceholder`: the Engine's own empty cube, made from raw data. A lit draw's bind may
 * be the first to ask for it, in the middle of a pass, and creating a render target there unbinds the pass's
 * framebuffer on WebGL2, so the draws that follow would land on the canvas. A headless Engine (tests, tools) cannot
 * make a raw cube and has no framebuffer to lose: it takes a render target's, which `release` disposes.
 */
export function environmentPlaceholderCube(engine: AbstractEngine): { texture: InternalTexture; release: (() => void) | null } {
  if (!(engine instanceof NullEngine)) return { texture: engine.emptyCubeTexture, release: null };
  const target = engine.createRenderTargetCubeTexture(1, {
    generateMipMaps: false, generateDepthBuffer: false, generateStencilBuffer: false, type: Constants.TEXTURETYPE_UNSIGNED_BYTE,
    format: Constants.TEXTUREFORMAT_RGBA, samplingMode: Constants.TEXTURE_NEAREST_SAMPLINGMODE,
  });
  return { texture: target.texture!, release: () => target.dispose() };
}

const environmentPlaceholders = new WeakMap<Scene, BaseTexture>();
/**
 * A 1 × 1 cube a lit program binds where no environment lights its mesh: every such program declares the cube (WebGL2
 * warns of a sampled unit with none), and none samples it at a scale of zero.
 */
export function environmentPlaceholder(scene: Scene): BaseTexture {
  let texture = environmentPlaceholders.get(scene);
  if (!texture) {
    const engine = scene.getEngine();
    const source = environmentPlaceholderCube(engine);
    // Engine-owned, so it stays out of the Scene's texture list.
    const cube = texture = new BaseTexture(engine, source.texture);
    cube.name = "haptic:environmentPlaceholder";
    environmentPlaceholders.set(scene, cube);
    // The Engine forgets its empty cube over a context restore and makes another.
    const stopRestores = source.release ? null : onContextRestored(scene, () => { cube._texture = engine.emptyCubeTexture; });
    scene.onDisposeObservable.addOnce(() => {
      environmentPlaceholders.delete(scene);
      stopRestores?.();
      // The cube is its Engine's or its render target's, never this view of it's.
      cube._texture = null;
      source.release?.();
    });
  }
  return texture;
}

const lightLoopProofScenes = new WeakSet<Scene>();

/**
 * Test proofs only: the Scene's lit graph Materials draw, instead of their lighting, how many point and spot lights the
 * loops visited (red) and how many of those were in range (green), 4/255 apart in display space
 * (`HAPTIC_LIGHT_LOOP_PROOF`). Set before the Materials prepare.
 */
export function setHapticLightLoopProof(scene: Scene): void {
  lightLoopProofScenes.add(scene);
}

/**
 * Lit surface shading for graph Materials: every light from the `HapticLights` block and the
 * Scene's environment cube, through one lighting function (`haptic-lighting-shader.ts`). No Babylon light block
 * is involved, so a Material drawing with it compiles no light defines and no light change recompiles it. CEL is
 * the `HAPTIC_CEL` define, set from the Scene's render mode: a mode change recompiles, as a settings change may.
 */
export class HapticLightingBlock extends NodeMaterialBlock {
  /** Draws Base Color as it is, with no light (the editor's Unlit viewport mode, `HAPTIC_UNLIT`); set before a re-prepare. */
  unlit = false;
  /**
   * The Material's Environment Influence is a constant 0 (built-in water's): the environment's light is compiled out
   * (no `HAPTIC_ENVIRONMENT`), a property of the Material and not of the Scene's environment. Set by the compiler
   * before the first prepare.
   */
  noEnvironment = false;

  constructor(name: string) {
    super(name, NodeMaterialBlockTargets.Fragment);
    this.registerInput("worldPosition", NodeMaterialBlockConnectionPointTypes.Vector4, false, NodeMaterialBlockTargets.Fragment);
    this.registerInput("worldNormal", NodeMaterialBlockConnectionPointTypes.Vector4, false, NodeMaterialBlockTargets.Fragment);
    this.registerInput("cameraPosition", NodeMaterialBlockConnectionPointTypes.Vector3, false, NodeMaterialBlockTargets.Fragment);
    this.registerInput("baseColor", NodeMaterialBlockConnectionPointTypes.Color3, false, NodeMaterialBlockTargets.Fragment);
    this.registerInput("metallic", NodeMaterialBlockConnectionPointTypes.Float, false, NodeMaterialBlockTargets.Fragment);
    this.registerInput("roughness", NodeMaterialBlockConnectionPointTypes.Float, false, NodeMaterialBlockTargets.Fragment);
    // A world-space shading normal (a normal map's); the interpolated world normal otherwise.
    this.registerInput("normal", NodeMaterialBlockConnectionPointTypes.Vector3, true, NodeMaterialBlockTargets.Fragment);
    this.registerInput("environmentInfluence", NodeMaterialBlockConnectionPointTypes.Float, true, NodeMaterialBlockTargets.Fragment);
    // A non-metal's reflectance, F0 = 0.08 x Specular; 0.5 (F0 0.04) unconnected.
    this.registerInput("specular", NodeMaterialBlockConnectionPointTypes.Float, true, NodeMaterialBlockTargets.Fragment);
    // The unit view vector toward the viewer (`ViewVectorBlock`, or the decal projection's): the one the graph reads.
    this.registerInput("viewDirection", NodeMaterialBlockConnectionPointTypes.Vector3, false, NodeMaterialBlockTargets.Fragment);
    // How much of the light from all around reaches the surface (`HAPTIC_MATERIAL_OCCLUSION`); all of it unconnected.
    this.registerInput("ambientOcclusion", NodeMaterialBlockConnectionPointTypes.Float, true, NodeMaterialBlockTargets.Fragment);
    for (const name of ["diffuseDirect", "specularDirect", "diffuseIndirect", "specularIndirect"])
      this.registerOutput(name, NodeMaterialBlockConnectionPointTypes.Color3, NodeMaterialBlockTargets.Fragment);
  }

  override getClassName(): string {
    return "HapticLightingBlock";
  }

  get worldPosition() { return this._inputs[0]!; }
  get worldNormal() { return this._inputs[1]!; }
  get cameraPosition() { return this._inputs[2]!; }
  get baseColor() { return this._inputs[3]!; }
  get metallic() { return this._inputs[4]!; }
  get roughness() { return this._inputs[5]!; }
  get normal() { return this._inputs[6]!; }
  get environmentInfluence() { return this._inputs[7]!; }
  get specular() { return this._inputs[8]!; }
  get viewDirection() { return this._inputs[9]!; }
  get ambientOcclusion() { return this._inputs[10]!; }
  get diffuseDirect() { return this._outputs[0]!; }
  get specularDirect() { return this._outputs[1]!; }
  get diffuseIndirect() { return this._outputs[2]!; }
  get specularIndirect() { return this._outputs[3]!; }

  override prepareDefines(defines: NodeMaterialDefines, nodeMaterial: NodeMaterial, mesh?: AbstractMesh): void {
    if (!mesh) return;
    const scene = mesh.getScene();
    const cel = celMode(scene);
    defines.setValue("HAPTIC_CEL", cel, true);
    // `waterdebug lighting off` draws water unlit, to measure what its lighting costs.
    // `worlddebug lighting off` draws every lit surface unlit, to measure what lighting costs the world. `shading off`
    // (one constant colour) compiles no lighting either: a compiler that keeps the unused light loop (WebKit's) would
    // otherwise still pay for it, and the step would not be the shading's floor.
    defines.setValue("HAPTIC_UNLIT",
      this.unlit || (isWaterSurfaceMesh(mesh) && waterDebugOff(scene, "lighting")) || worldDebugOff(scene, "lighting") || worldDebugOff(scene, "shading"), true);
    // `worlddebug shadowtaps off` and `locallights off`: shadow lookups return lit, and no local light is visited.
    defines.setValue(WORLD_DEBUG_NO_SHADOW_TAPS_DEFINE, worldDebugOff(scene, "shadowtaps"), true);
    defines.setValue(WORLD_DEBUG_NO_LOCAL_LIGHTS_DEFINE, worldDebugOff(scene, "locallights"), true);
    // Water and CEL draw shadows through low quality's four taps, without Contact Hardening: on moving water or CEL's
    // sharpened edge a wider penumbra buys nothing. Contact Hardening (PCSS) is gated on `HAPTIC_SHADOW_CONTACT_HARDENING`
    // so default PCF programs omit PCSS and its Poisson tables without recompiling across quality tiers.
    const narrow = sceneShadowsNarrow(scene) || isWaterSurfaceMesh(mesh);
    const contactHardening = !narrow && sceneUsesContactHardeningShadows(scene);
    defines.setValue("HAPTIC_SHADOW_NARROW", narrow, true);
    // Not on water: its waves turn no low-poly face from the light, and it covers the whole view.
    defines.setValue("HAPTIC_SMOOTH_SURFACE_SHADOWS", !isWaterSurfaceMesh(mesh), true);
    defines.setValue("HAPTIC_SHADOW_CONTACT_HARDENING", contactHardening, true);
    // The environment's light is part of every lit program, whatever environment lights the mesh: its presence, a
    // reflection probe's box, its handedness and its encoding are bound values (`bind`), so an environment that
    // appears, a probe's volume the mesh enters or a cube of another encoding compiles nothing, as no light does. CEL
    // lights with the cube's irradiance polynomial alone (`bindCelSettings`), so its programs have no cube.
    defines.setValue("HAPTIC_ENVIRONMENT", !cel && !this.noEnvironment, true);
    // CEL reads no split-sum table.
    defines.setValue("HAPTIC_BRDF_RGBD", !cel && !!GetEnvironmentBRDFTexture(scene)?.isRGBD, true);
    defines.setValue("HAPTIC_EXACT_SRGB", scene.getEngine().useExactSrgbConversions, true);
    defines.setValue("HAPTIC_MATERIAL_OCCLUSION", this.ambientOcclusion.isConnected, true);
    defines.setValue("HAPTIC_TWO_SIDED", !nodeMaterial.backFaceCulling, true);
    const settings = sceneRenderingSettings(scene);
    defines.setValue(EMISSIVE_LIGHT_DEFINE, settings.emissiveLight && settings.emissiveLightLoaded && !this.unlit && texturesPastEmissiveLight(nodeMaterial) === 0, true);
    defines.setValue("HAPTIC_LIGHT_LOOP_PROOF", lightLoopProofScenes.has(scene), true);
    defines.setValue("HAPTIC_SCREEN_SHADOWS", screenShadows(scene, nodeMaterial, mesh, this.unlit), true);
  }

  override isReady(mesh: AbstractMesh): boolean {
    const scene = mesh.getScene();
    if (awaitsAreaLightTable(scene)) return false;
    // CEL reads neither the split-sum table nor the cube; a Material without environment light ignores the cube.
    if (celMode(scene)) return true;
    const brdf = GetEnvironmentBRDFTexture(scene);
    return (!brdf || brdf.isReady()) && (this.noEnvironment || (scene.environmentTexture?.isReadyOrNotBlocking() ?? true));
  }

  override updateUniformsAndSamples(state: NodeMaterialBuildState, material: NodeMaterial, defines: NodeMaterialDefines, uniformBuffers: string[]): void {
    super.updateUniformsAndSamples(state, material, defines, uniformBuffers);
    // A program's binding points are the positions in this list: the light blocks are 0 and 1 in every program that
    // lists them, whatever else it binds (`material-record.ts` lists them ahead of its own block).
    for (const name of HAPTIC_LIGHT_UNIFORM_BLOCKS) if (!uniformBuffers.includes(name)) uniformBuffers.push(name);
  }

  /**
   * What every draw binds for itself. Babylon skips a frozen Material's bindings for a draw that shares the previous
   * draw's Material and Effect, so the compiler also calls this for every draw of a frozen Material
   * (`material-compiler.ts`).
   * - The drawn mesh's own terms: whether it receives shadows (the atlas's and the screen shadows'); otherwise one
   *   mesh's Receive Shadows leaks to the next.
   * - The Scene's light and cluster blocks, whose binding points other programs reuse. Every program binds them, one
   *   that compiles no lighting too: a `std140` block stays active in a program that never reads it, and a draw with
   *   another, smaller buffer at its binding point fails (ANGLE: "a uniform buffer that is too small").
   */
  bindReceiver(effect: Effect, mesh: AbstractMesh): void {
    const scene = mesh.getScene();
    bindHapticLights(scene, effect);
    bindHapticClusters(scene, effect);
    if (!this.readsBindings(effect)) {
      bindHapticEnvironment(scene, effect, null);
      return;
    }
    const cel = celEffect(effect);
    bindHapticEnvironment(scene, effect, cel || this.noEnvironment ? null : environmentCube(scene));
    // `waterdebug shadows off`: water receives none, to measure what they cost on it.
    const receives = mesh.receiveShadows && !(isWaterSurfaceMesh(mesh) && waterDebugOff(scene, "shadows"));
    effect.setFloat("hapticShadowReceiver", receives ? 1 : 0);
    if (emissiveLightEffect(effect)) bindEmissiveLight(scene, effect);
    if (screenShadowEffect(effect)) {
      // This pass's screen shadows (a planned view's objects pass), else the placeholder and the read off.
      const screen = screenShadowsForPass(scene, scene.getEngine().currentRenderPassId);
      effect.setTexture("hapticScreenShadowSampler", screen ?? screenShadowsPlaceholder(scene));
      effect.setFloat4("hapticScreenShadowTerms", screen && receives ? 1 : 0, 0, 0, 0);
    }
  }

  /**
   * Whether `effect` reads the block's textures and uniforms. A geometry pass program without a colour output compiles
   * no lighting (`unlitGeometryEffect`): its draws bind only the light, cluster and environment blocks (`bindReceiver`).
   */
  readsBindings(effect: Effect): boolean {
    return !unlitGeometryEffect(effect);
  }

  override bind(effect: Effect, _nodeMaterial: NodeMaterial, mesh?: Mesh): void {
    if (!mesh) return;
    if (!this.readsBindings(effect)) {
      this.bindReceiver(effect, mesh);
      return;
    }
    const scene = mesh.getScene();
    // A CEL program omits the split-sum table; only a Contact Hardening program declares the atlas's plain depth read.
    const cel = celEffect(effect);
    effect.setTexture("hapticAreaLtcSampler", areaLightLtcTexture(scene));
    effect.setTexture("hapticAreaEmissionSampler", areaEmissionTexture(scene));
    effect.setDepthStencilTexture(HAPTIC_SHADOW_ATLAS, shadowAtlasTexture(scene));
    if (contactHardeningEffect(effect)) {
      plainDepthSampler(scene.getEngine());
      effect.setDepthStencilTexture(HAPTIC_SHADOW_ATLAS_DEPTH, shadowAtlasTexture(scene));
    }
    this.bindReceiver(effect, mesh);
    if (cel) {
      bindCelSettings(effect, scene);
      return;
    }
    // Every declared texture is bound: the table always, the cube where a program declares it.
    effect.setTexture("hapticEnvironmentBrdfSampler", GetEnvironmentBRDFTexture(scene));
    if (this.noEnvironment) return;
    const environment = environmentCube(scene);
    effect.setTexture("hapticEnvironmentSampler", environment ?? environmentPlaceholder(scene));
  }

  protected override _buildBlock(state: NodeMaterialBuildState): this {
    super._buildBlock(state);
    if (state.target !== NodeMaterialBlockTargets.Fragment) return this;
    // As Babylon's PBR block: defines, readiness and the light block's name for the Effect, and a bind on every
    // draw, since the environment cube is per mesh and other programs reuse the light block's binding point.
    state.sharedData.blocksWithDefines.push(this);
    state.sharedData.blockingBlocks.push(this);
    state.sharedData.dynamicUniformBlocks.push(this);
    state.sharedData.forcedBindableBlocks.push(this);
    for (const uniform of CEL_UNIFORMS) state._emitUniformFromString(uniform, NodeMaterialBlockConnectionPointTypes.Vector4, "HAPTIC_CEL");
    state._emitUniformFromString("hapticShadowReceiver", NodeMaterialBlockConnectionPointTypes.Float);
    state._emitUniformFromString("hapticScreenShadowTerms", NodeMaterialBlockConnectionPointTypes.Vector4, "HAPTIC_SCREEN_SHADOWS");
    state._emit2DSampler("hapticScreenShadowSampler", "defined(HAPTIC_SCREEN_SHADOWS)");
    state._emitCubeSampler("hapticEnvironmentSampler", "defined(HAPTIC_ENVIRONMENT)");
    state._emit2DSampler("hapticEnvironmentBrdfSampler", "!defined(HAPTIC_CEL)");
    state._emitUniformFromString("hapticEmissiveVolume", NodeMaterialBlockConnectionPointTypes.Vector4, EMISSIVE_LIGHT_DEFINE);
    state._emitUniformFromString("hapticEmissivePlace", NodeMaterialBlockConnectionPointTypes.Vector3, EMISSIVE_LIGHT_DEFINE);
    if (!state.samplers.includes("hapticEmissiveSampler")) {
      state._samplerDeclaration += `#ifdef ${EMISSIVE_LIGHT_DEFINE}\nuniform highp sampler3D hapticEmissiveSampler;\n#endif\n`;
      state.samplers.push("hapticEmissiveSampler");
    }
    state._emit2DSampler("hapticAreaLtcSampler");
    state._emit2DArraySampler("hapticAreaEmissionSampler");
    // The shadow atlas, a depth texture array of pages, compares as it samples (`shadow-atlas.ts`); the build state has
    // no helper for a compare sampler. Only Contact Hardening programs read it plainly for PCSS blocker search.
    if (!state.samplers.includes(HAPTIC_SHADOW_ATLAS)) {
      state._samplerDeclaration += `${isTileBasedGpu(state.sharedData.scene.getEngine()) ? `#define ${SHADOW_PLAIN_READ}\n` : ""}uniform highp sampler2DArrayShadow ${HAPTIC_SHADOW_ATLAS};\n#ifdef HAPTIC_SHADOW_CONTACT_HARDENING\nuniform highp sampler2DArray ${HAPTIC_SHADOW_ATLAS_DEPTH};\n#endif\n`;
      state.samplers.push(HAPTIC_SHADOW_ATLAS);
      state.samplers.push(HAPTIC_SHADOW_ATLAS_DEPTH);
    }
    state._emitFunction("hapticLights", HAPTIC_LIGHTS_GLSL, "// HapticLights");
    state._emitFunction("hapticClusters", HAPTIC_CLUSTERS_GLSL, "// HapticClusters");
    state._emitFunction("hapticEnvironment", HAPTIC_ENVIRONMENT_GLSL, "// HapticEnvironment");
    state._emitFunction("hapticCelFunctions", `#ifdef HAPTIC_CEL\n${celFunctions()}\n#endif\n`, "// CEL");
    state._emitFunction("hapticLightingFunctions", HAPTIC_LIGHTING_FUNCTIONS_GLSL, "// Haptic lighting");
    for (const output of this._outputs) state.compilationString += `${state._declareOutput(output)} = vec3(0.0);\n`;
    // A geometry pass without a colour output overwrites the colour (`GeometrySurfaceOutputBlock`): the lighting, with
    // its light loop, shadow lookups and environment, is left out of its program.
    state.compilationString += `#ifdef HAPTIC_UNLIT\n${this.diffuseDirect.associatedVariableName} = ${this.baseColor.associatedVariableName};\n#elif ${GEOMETRY_PASS_WITHOUT_COLOR}\n#else\n`;
    state.compilationString += hapticLightingGlsl({
      worldPosition: this.worldPosition.associatedVariableName,
      worldNormal: this.worldNormal.associatedVariableName,
      normal: this.normal.isConnected ? this.normal.associatedVariableName : `${this.worldNormal.associatedVariableName}.xyz`,
      cameraPosition: this.cameraPosition.associatedVariableName,
      viewDirection: this.viewDirection.associatedVariableName,
      baseColor: this.baseColor.associatedVariableName,
      metallic: this.metallic.associatedVariableName,
      specular: this.specular.isConnected ? this.specular.associatedVariableName : "0.5",
      roughness: this.roughness.associatedVariableName,
      environmentInfluence: this.environmentInfluence.isConnected ? this.environmentInfluence.associatedVariableName : "1.0",
      ambientOcclusion: this.ambientOcclusion.isConnected ? this.ambientOcclusion.associatedVariableName : "1.0",
      frontFacing: surfaceFrontFacing(state),
    }, {
      diffuseDirect: this.diffuseDirect.associatedVariableName,
      specularDirect: this.specularDirect.associatedVariableName,
      diffuseIndirect: this.diffuseIndirect.associatedVariableName,
      specularIndirect: this.specularIndirect.associatedVariableName,
    });
    state.compilationString += "\n#endif\n";
    return this;
  }
}
RegisterClass("BABYLON.HapticLightingBlock", HapticLightingBlock);

/**
 * A settings change that flips the block's scene-level defines (`HAPTIC_CEL`, `HAPTIC_SCREEN_SHADOWS`) re-prepares
 * `material`'s defines on its next draw, frozen or not.
 */
export function followLightingDefines(material: NodeMaterial): void {
  const listeners = sceneRenderingSettings(material.getScene()).listeners;
  const listener = () => material.markDirty(true);
  listeners.add(listener);
  material.onDisposeObservable.addOnce(() => listeners.delete(listener));
}
