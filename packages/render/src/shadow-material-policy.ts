import { NodeMaterialModes } from "@babylonjs/core/Materials/Node/Enums/nodeMaterialModes";
import { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { PBRAnisotropicConfiguration } from "@babylonjs/core/Materials/PBR/pbrAnisotropicConfiguration";
import { PBRBRDFConfiguration } from "@babylonjs/core/Materials/PBR/pbrBRDFConfiguration";
import { PBRClearCoatConfiguration } from "@babylonjs/core/Materials/PBR/pbrClearCoatConfiguration";
import { PBRIridescenceConfiguration } from "@babylonjs/core/Materials/PBR/pbrIridescenceConfiguration";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { PBRSheenConfiguration } from "@babylonjs/core/Materials/PBR/pbrSheenConfiguration";
import { PBRSubSurfaceConfiguration } from "@babylonjs/core/Materials/PBR/pbrSubSurfaceConfiguration";
import { Material } from "@babylonjs/core/Materials/material";
import { DetailMapConfiguration } from "@babylonjs/core/Materials/material.detailMapConfiguration";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { isPerInstanceParameter, type MaterialBuildPlan, type MaterialOperand } from "@haptic/shader-graph";
import { AuthoredShadowDepthWrapper } from "./authored-shadow-depth-wrapper";
import { FoliageFadePlugin } from "./foliage-fade";
import { QualityTextureBlock, TextureQualityPlugin } from "./texture-quality";
import { LatticeDeformerPlugin } from "./lattice-deformer-native";
import { activeMeshLatticeBinding, isCageOnlyShadowWrapper } from "./lattice-deformer-binding";
import { sceneRenderingSettings } from "./render-settings";
import { isAssetCacheTexture } from "./resource-cache";
import { isParameterPlaceholderTexture, materialParameterRevision } from "./material-parameters";

const compiled = new WeakSet<NodeMaterial>();
const compiledShape = new WeakMap<
  NodeMaterial,
  {
    buildId: number;
    resolver: Material["customShaderNameResolve"];
    observers: readonly unknown[];
  }
>();

/** Compiler-only opt-in after a successful opaque, identity-WPO surface build. */
export function registerCacheableShadowMaterial(material: NodeMaterial): void {
  compiled.add(material);
  compiledShape.set(material, {
    buildId: material.buildId,
    resolver: material.customShaderNameResolve,
    observers: [...material.onBindObservable.observers],
  });
}

// Installed Babylon 9.40's native plugins, Haptic's mip bias, foliage fade and Standard fog change
// surface shading, not vertices. Alpha coverage is rejected separately below.
// Exact constructors reject derived/custom plugins even when they use a native name.
const nativePlugins = new Set<unknown>([
  DetailMapConfiguration,
  PBRAnisotropicConfiguration,
  PBRBRDFConfiguration,
  PBRClearCoatConfiguration,
  PBRIridescenceConfiguration,
  PBRSheenConfiguration,
  PBRSubSurfaceConfiguration,
  FoliageFadePlugin,
  TextureQualityPlugin,
  LatticeDeformerPlugin,
]);

function sameEntries(a: readonly unknown[], b: readonly unknown[]): boolean {
  for (let index = 0; index < a.length; index++) if (a[index] !== b[index]) return false;
  return true;
}

/**
 * True when nothing the material or its plugins do can move vertices off the mesh's geometry:
 * Babylon's stock PBR/Standard vertex stage with native or surface-only plugins, or a compiled
 * opaque surface whose World Position Offset is the identity and whose build is unchanged.
 * Custom, Cel, partly compiled and shader-authored materials are not.
 */
export function hasStockVertexStage(material: Material): boolean {
  const plugins = material.pluginManager?._plugins;
  if (plugins) for (let index = 0; index < plugins.length; index++) if (!nativePlugins.has(plugins[index]!.constructor)) return false;
  const constructor = material.constructor;
  if (constructor === NodeMaterial) {
    const node = material as NodeMaterial;
    const shape = compiledShape.get(node);
    return (
      compiled.has(node) &&
      node.mode === NodeMaterialModes.Material &&
      !!shape &&
      shape.buildId === node.buildId &&
      shape.resolver === node.customShaderNameResolve &&
      shape.observers.length === node.onBindObservable.observers.length &&
      sameEntries(shape.observers, node.onBindObservable.observers)
    );
  }
  return (
    (constructor === PBRMaterial || constructor === StandardMaterial) &&
    !material.customShaderNameResolve &&
    !material.onBindObservable.hasObservers()
  );
}

/**
 * `hasStockVertexStage`, or a compiled surface whose first build is still pending and whose plan has the stock vertex
 * stage (`plannedStockVertexStage`, set by the compiler before the build): grouping by it need not wait for the build.
 */
export function hasStockOrPlannedVertexStage(material: Material): boolean {
  if (hasStockVertexStage(material)) return true;
  if (!(material instanceof NodeMaterial) || compiled.has(material)) return false;
  if (material.pluginManager?._plugins.some((plugin) => !nativePlugins.has(plugin.constructor))) return false;
  return (material.metadata as { plannedStockVertexStage?: boolean } | null)?.plannedStockVertexStage === true;
}

/**
 * True when a mesh's thin instances keep their placements: static matrix and attribute buffers, which change only
 * through `thinInstanceSetBuffer` (a new buffer) or a per-instance setter, both of which the refresh scheduler tracks.
 */
export function hasStaticThinInstances(mesh: Mesh): boolean {
  if (mesh.thinInstanceAllowAutomaticStaticBufferRecreation) return false;
  const thin = mesh._thinInstanceDataStorage;
  if (thin.matrixBuffer?.isUpdatable() || thin.previousMatrixBuffer?.isUpdatable()) return false;
  for (const kind in mesh._userThinInstanceBuffersStorage?.vertexBuffers ?? {})
    if (mesh._userThinInstanceBuffersStorage.vertexBuffers[kind]?.isUpdatable()) return false;
  return true;
}

/** Conservative shape eligibility; the refresh scheduler tracks mutable depth/culling state. */
export function canCacheShadowMaterial(
  material: Material,
  mesh: AbstractMesh,
): boolean {
  // An instance draws its source's geometry, deformers and material at its own world matrix, which the refresh
  // scheduler tracks per caster: it caches as its source would (render hooks exist on the source only).
  const source = mesh instanceof InstancedMesh ? mesh.sourceMesh : mesh;
  return canCacheShadowMesh(mesh) && canCacheShadowMaterialFor(material, source.hasVertexAlpha);
}

/**
 * The mesh's part of `canCacheShadowMaterial`: a source `Mesh` without deformers, dynamic thin instances or render
 * hooks, fully visible. A lattice cage counts as no deformer when it widened the mesh's bounds to its hull
 * (`LatticeBinding.widens`) and an instance's source draws with the same cage: what it draws then follows the cage's
 * revision, the root's and the mesh's world matrices and the geometry, all of which the refresh scheduler tracks.
 */
export function canCacheShadowMesh(mesh: AbstractMesh): boolean {
  const source = mesh instanceof InstancedMesh ? mesh.sourceMesh : mesh;
  const cage = activeMeshLatticeBinding(mesh);
  if (cage && !cage.widens(mesh)) return false;
  if (source !== mesh && activeMeshLatticeBinding(source) !== cage) return false;
  return !(
    !(source instanceof Mesh) ||
    source.skeleton ||
    source.morphTargetManager ||
    source.bakedVertexAnimationManager ||
    (source.hasThinInstances && !hasStaticThinInstances(source)) ||
    source.onBeforeRenderObservable.hasObservers() ||
    source.onBeforeBindObservable.hasObservers() ||
    source.visibility !== 1
  );
}

/**
 * What `needAlphaBlendingForMesh` reads of a fully visible mesh: its visibility and whether it has vertex alpha; and,
 * for the unlit Material, its Scene and rendering group (`drawsInOverlayPaintOrder`): a stand-in in no Scene draws in
 * no Scene Layer paint order, as no shadow caster does.
 */
const fullyVisible = [false, true].map((hasVertexAlpha) => ({
  visibility: 1, hasVertexAlpha, renderingGroupId: -1, getScene: () => null,
})) as unknown as readonly [AbstractMesh, AbstractMesh];

/**
 * The Material's part of `canCacheShadowMaterial` for a mesh that passes `canCacheShadowMesh` (so fully visible), given
 * only whether it has vertex alpha: the same for every such mesh. The stock vertex stage is asked first: only Babylon
 * 9.40's exact PBR, Standard and Node Materials pass it, and their `needAlphaBlendingForMesh` and
 * `needAlphaTestingForMesh` (Material's own) read nothing else of the mesh. A registered static cutout
 * (`registerStaticShadowCutout`) passes instead through `canCacheCutoutShadowFor`; its inputs are what
 * `writeCutoutShadowState` reads.
 */
export function canCacheShadowMaterialFor(material: Material, hasVertexAlpha: boolean): boolean {
  const mesh = fullyVisible[hasVertexAlpha ? 1 : 0];
  if (cutouts.has(material)) return canCacheCutoutShadowFor(material, mesh);
  if (!hasStockVertexStage(material)) return false;
  const padding = Number(material.metadata?.boundsPadding ?? 0);
  if (!Number.isFinite(padding) || padding > 0) return false;
  if (
    material.alpha !== 1 ||
    // A wrapper only cages use draws a mesh without one as the stock depth program does, and a caged mesh by its cage,
    // which `canCacheShadowMesh` vouches for.
    (material.shadowDepthWrapper && !isCageOnlyShadowWrapper(material.shadowDepthWrapper)) ||
    (material.transparencyMode !== null &&
      material.transparencyMode !== Material.MATERIAL_OPAQUE) ||
    material.needAlphaBlendingForMesh(mesh) ||
    material.needAlphaTestingForMesh(mesh)
  )
    return false;
  return !hasClipPlane(material);
}

function hasClipPlane(material: Material): boolean {
  return !!(
    material.clipPlane ||
    material.clipPlane2 ||
    material.clipPlane3 ||
    material.clipPlane4 ||
    material.clipPlane5 ||
    material.clipPlane6
  );
}

/**
 * Plan nodes a static cutout may be built from: each a pure function of its operands, the mesh's own vertex
 * attributes (static once the caster's geometry is, which the refresh scheduler tracks), the number each object keeps for
 * its life (Per Instance Random) and the Material's parameters
 * and textures, which the scheduler observes (`writeCutoutShadowState`). Time (`input.time`, and Panner, which reads
 * the game's clock when its Time is unwired), world and view inputs (World Position, Object Position, Triplanar, camera
 * and screen nodes, scene buffers), water inputs, Global Parameters, shading nodes, Custom GLSL and any node not listed
 * are not: a mask built from them can change without a write the scheduler sees.
 */
const STATIC_CUTOUT_NODES = new Set([
  "param.float", "param.vec2", "param.vec3", "param.vec4", "param.color", "param.texture",
  "input.uv", "input.vertexPosition", "input.vertexNormal", "input.vertexColor", "input.perInstanceRandom",
  "texture.sample", "texture.sampleLod", "texture.sampleBias", "texture.sampleDerivatives", "texture.size", "texture.transformUv", "texture.rotator", "texture.flipbook",
  "logic.select", "derivative.ddx", "derivative.ddy", "derivative.fwidth",
]);
const STATIC_CUTOUT_FAMILIES = ["const.", "math.", "vector.", "color.", "noise."];

function staticCutoutNode(nodeType: string): boolean {
  return STATIC_CUTOUT_NODES.has(nodeType) || STATIC_CUTOUT_FAMILIES.some((family) => nodeType.startsWith(family));
}

/**
 * Whether a Masked Surface plan's shadow cutout can change only through what the refresh scheduler observes: the stock
 * vertex stage (identity World Position Offset, no Custom GLSL) and an Alpha Clip (or Opacity) built only from
 * `STATIC_CUTOUT_NODES`, none of them a Per Instance parameter (each mesh's own value, written without notice).
 */
export function hasStaticShadowCutout(plan: MaterialBuildPlan): boolean {
  if (!hasInPlaceShadowCutout(plan)) return false;
  const operations = new Map(plan.operations.map((operation) => [operation.id, operation]));
  const seen = new Set<string>();
  const pending: MaterialOperand[] = [];
  const mask = plan.outputs.alphaClip ?? plan.outputs.opacity;
  if (mask) pending.push(mask);
  while (pending.length) {
    const operand = pending.pop()!;
    if (operand.kind !== "operation" || seen.has(operand.operationId)) continue;
    seen.add(operand.operationId);
    const operation = operations.get(operand.operationId);
    if (!operation || !staticCutoutNode(operation.nodeType)) return false;
    if (operation.source.callPath.length === 0 && isPerInstanceParameter(operation.nodeType, operation.properties)) return false;
    for (const input of Object.values(operation.inputs)) pending.push(input);
  }
  return true;
}

/**
 * Whether a Masked Surface plan cuts the mesh's own shape, whatever its Alpha Clip reads (Time too): the stock vertex
 * stage (identity World Position Offset, no Custom GLSL), so its shadow never leaves the mesh's bounds.
 */
export function hasInPlaceShadowCutout(plan: MaterialBuildPlan): boolean {
  return plan.domain === "surface" && plan.blendMode === "masked" && plan.cost.customBlocks === 0 && plan.outputFlags.identityWorldPositionOffset;
}

/** Masked Materials whose plan passed `hasInPlaceShadowCutout`. */
const inPlaceCutouts = new WeakSet<Material>();

/** Compiler-only: a Masked Material whose plan `hasInPlaceShadowCutout` vouches for. */
export function registerInPlaceShadowCutout(material: NodeMaterial): void {
  inPlaceCutouts.add(material);
}

/**
 * Whether `mesh`'s shadow, though its cutout can change without notice, stays within the mesh's bounds: a registered
 * Masked Material drawn by its own authored shadow wrapper on geometry nothing deforms beyond them (`canCacheShadowMesh`).
 */
export function cutsShadowInPlace(material: Material, mesh: AbstractMesh): boolean {
  return inPlaceCutouts.has(material) && canCacheShadowMesh(mesh) && inPlaceDepthMaterial(material) !== null;
}

/** Masked Materials whose plan passed `hasStaticShadowCutout`. */
const cutouts = new WeakSet<Material>();

/** Compiler-only: a Masked Material whose cutout `hasStaticShadowCutout` vouches for, drawn by its authored shadow wrapper. */
export function registerStaticShadowCutout(material: NodeMaterial): void {
  cutouts.add(material);
}

/** Whether `material` is a registered static cutout (`registerStaticShadowCutout`), cacheable right now or not. */
export function isStaticShadowCutout(material: Material): boolean {
  return cutouts.has(material);
}

/** The Material a cutout's authored shadow wrapper draws its depth with, or null when it has none of its own. */
function cutoutDepthMaterial(material: Material): NodeMaterial | null {
  const wrapper = material.shadowDepthWrapper;
  if (!(wrapper instanceof AuthoredShadowDepthWrapper) || isCageOnlyShadowWrapper(wrapper)) return null;
  const depth = wrapper.baseMaterial;
  return depth.constructor === NodeMaterial ? (depth as NodeMaterial) : null;
}

/** `cutoutDepthMaterial`, while nothing on it or on the Material can move vertices off the mesh's bounds; else null. */
function inPlaceDepthMaterial(material: Material): NodeMaterial | null {
  const depth = cutoutDepthMaterial(material);
  // Babylon types the resolver as always set; it is unset until someone replaces the shader names.
  if (!depth || (depth.customShaderNameResolve as unknown) || depth.pluginManager?._plugins.some((plugin) => !nativePlugins.has(plugin.constructor)))
    return null;
  const padding = Number(material.metadata?.boundsPadding ?? 0);
  return Number.isFinite(padding) && padding <= 0 ? depth : null;
}

/**
 * Visits the texture of each attached block that holds one (`TextureBlock`, `ImageSourceBlock`); false once `visit` is.
 * A quality sample is visited by the texture it was given: the anisotropy variant its binding swaps in samples the
 * same texels, and follows the Scene's anisotropy, which `writeCutoutShadowState` reads.
 */
function everyBlockTexture(material: NodeMaterial, visit: (texture: unknown) => boolean): boolean {
  for (const block of material.attachedBlocks) {
    if (block instanceof QualityTextureBlock) {
      if (!visit(block.sourceTexture)) return false;
      continue;
    }
    if (!("texture" in block)) continue;
    if (!visit((block as { texture: unknown }).texture)) return false;
  }
  return true;
}

const cacheableCutoutTexture = (texture: unknown): boolean =>
  texture === null || texture === undefined || isParameterPlaceholderTexture(texture) ||
  (texture instanceof BaseTexture && isAssetCacheTexture(texture));

/**
 * The cutout part of `canCacheShadowMaterialFor`: a registered static cutout drawn by its own authored shadow wrapper,
 * opaque apart from its alpha test, whose depth Material samples only asset textures (a Render Target capture, a
 * video or any other texture whose texels can change in place is not one).
 */
function canCacheCutoutShadowFor(material: Material, mesh: AbstractMesh): boolean {
  const constructor: unknown = material.constructor;
  if (!cutouts.has(material) || constructor !== NodeMaterial) return false;
  const depth = inPlaceDepthMaterial(material);
  return (
    depth !== null &&
    material.alpha === 1 &&
    material.transparencyMode === Material.MATERIAL_ALPHATEST &&
    !material.needAlphaBlendingForMesh(mesh) &&
    !hasClipPlane(material) &&
    everyBlockTexture(depth, cacheableCutoutTexture)
  );
}

/**
 * Writes everything a static cutout's shadow silhouette depends on beyond what the scheduler reads of every Material
 * (its depth state and wrapper): its depth Material, that Material's build and parameter revision (every applied value
 * change, texture assignment and deferred texture load, `materialParameterRevision`; the compiler forwards each of the
 * Material's parameter writes to it), each texture it samples (the wrapper, its GPU texture, readiness, filtering and
 * texture transform) and the Scene's texture LOD bias and anisotropy. A change of any moves the Material's revision,
 * which redraws every map a caster using it reaches.
 */
export function writeCutoutShadowState(material: Material, out: { value(value: unknown): void }): void {
  if (!cutouts.has(material)) return;
  const depth = cutoutDepthMaterial(material);
  out.value(depth);
  if (!depth) return;
  out.value(depth.buildId);
  out.value(materialParameterRevision(depth));
  const settings = sceneRenderingSettings(depth.getScene());
  out.value(settings.textureLodBias);
  out.value(settings.textureAnisotropy);
  textureStateOut = out;
  try {
    everyBlockTexture(depth, writeTextureState);
  } finally {
    textureStateOut = null;
  }
}

/** Where `writeTextureState` writes (made once, so a walk's reads allocate no closure). */
let textureStateOut: { value(value: unknown): void } | null = null;
const writeTextureState = (texture: unknown): boolean => {
  const out = textureStateOut!;
  out.value(texture);
  if (!(texture instanceof BaseTexture)) return true;
  const internal = texture.getInternalTexture();
  out.value(internal);
  out.value(texture.isReady());
  out.value(internal?.samplingMode);
  out.value(texture.wrapU);
  out.value(texture.wrapV);
  out.value(texture.coordinatesIndex);
  if (texture instanceof Texture) {
    out.value(texture.uOffset); out.value(texture.vOffset); out.value(texture.uScale); out.value(texture.vScale);
    out.value(texture.uAng); out.value(texture.vAng); out.value(texture.wAng);
  }
  return true;
};
