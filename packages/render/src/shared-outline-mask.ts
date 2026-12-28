import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Constants } from "@babylonjs/core/Engines/constants";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import type { DrawWrapper } from "@babylonjs/core/Materials/drawWrapper";
import type { Effect } from "@babylonjs/core/Materials/effect";
import { EffectFallbacks } from "@babylonjs/core/Materials/effectFallbacks";
import { Material } from "@babylonjs/core/Materials/material";
import type { MaterialDefines } from "@babylonjs/core/Materials/materialDefines";
import { BonesBlock } from "@babylonjs/core/Materials/Node/Blocks/Vertex/bonesBlock";
import { InstancesBlock } from "@babylonjs/core/Materials/Node/Blocks/Vertex/instancesBlock";
import { MorphTargetsBlock } from "@babylonjs/core/Materials/Node/Blocks/Vertex/morphTargetsBlock";
import { TransformBlock } from "@babylonjs/core/Materials/Node/Blocks/transformBlock";
import type { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import type { NodeMaterialBlock } from "@babylonjs/core/Materials/Node/nodeMaterialBlock";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import type { Matrix } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Geometry } from "@babylonjs/core/Meshes/geometry";
import type { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import type { SmartArray } from "@babylonjs/core/Misc/smartArray";
import type { ObjectRenderer } from "@babylonjs/core/Rendering/objectRenderer";
import { AddClipPlaneUniforms, BindClipPlane, PrepareStringDefinesForClipPlanes } from "@babylonjs/core/Materials/clipPlaneMaterialHelper";
import { BindBonesParameters, BindMorphTargetParameters, PrepareDefinesAndAttributesForMorphTargets, PushAttributesForInstances } from "@babylonjs/core/Materials/materialHelper.functions";
import { DrawBatchWorldBlock } from "./draw-batch-world-block";
import { readinessScanMeshes, requestCompilesAhead } from "./driver-compile";
import { LatticeDeformerBlock } from "./lattice-deformer-block";
import { retireOwnedEffect, type OwnedEffectRetirement } from "./owned-effect-retirement";
import { outsideReadinessProbeScope } from "./readiness-scope";
import { sceneReadinessRevision } from "./scene-readiness-signal";
import { SHARED_OUTLINE_ATTRIBUTE, type SharedOutlineGroup, type SharedOutlineView } from "./shared-outline";
import { SharedOutlineOutputBlock } from "./shared-outline-output-block";
import { SHARED_OUTLINE_MASK_SHADER } from "./shared-outline-shaders";
import type { EffectCompileFailure } from "./effect-compile-failure";
import { acquireAuthoredOutlineVariant, type AuthoredOutlineVariant } from "./material-compiler";
import { isBuiltInMirrorMaterial } from "./mirror-surface-state";
import { isBuiltInPortalMaterial } from "./portal-surface-state";
import { bindMeshLatticeDeformer, hasMeshLatticeDeformer } from "./lattice-deformer-binding";
import { LATTICE_SAMPLER, LATTICE_UNIFORMS } from "./lattice-deformer-shader";
import { drawsViewportWires } from "./viewport-shading-mode";

/** Built-in Materials whose coverage the mask reproduces from their textures; a compiled Surface Material has a variant. */
const BUILT_IN_COVERAGE = new Set(["StandardMaterial", "PBRMaterial", "PBRMetallicRoughnessMaterial", "PBRSpecularGlossinessMaterial", "BackgroundMaterial"]);
export function reproducesOutlineCoverage(source: Material): boolean {
  return isBuiltInMirrorMaterial(source) || isBuiltInPortalMaterial(source) || BUILT_IN_COVERAGE.has(source.getClassName());
}
const warnedGeometryCoverage = new WeakSet<Material>();
/**
 * A Material with no outline variant (a User Interface, Particle or other non-Surface Material) outlines its whole
 * geometry, a 2D visual's rectangle, since its own transparency is not followed. Said once per Material.
 */
function warnGeometryCoverage(source: Material): void {
  if (warnedGeometryCoverage.has(source)) return;
  warnedGeometryCoverage.add(source);
  console.warn(`[render] Shared outlines follow the geometry, not the coverage, of material "${source.name}".`);
}

type MaskProgram = {
  source: Material; wrapper?: DrawWrapper; variant?: AuthoredOutlineVariant;
  /** Render id and instancing mode of the last successful render-time validation. */
  readyRenderId?: number; readyHardware?: boolean;
  /** What the variant's last ready answer was read from; it stands while none of it changes (`keeps`). */
  kept?: KeptAnswer;
};
type KeptAnswer = {
  effect: Effect; buildId: number; readiness: number; hardware: boolean; thin: boolean; lattice: boolean;
  geometry: Geometry | null; cameraMode: number | undefined;
};

/**
 * Blocks whose defines read only what `keeps` compares or what Babylon marks the mesh's defines dirty for (its vertex
 * kinds, skeleton and influencers).
 */
const FOLLOWED_BLOCKS = new Set<unknown>([
  MorphTargetsBlock, InstancesBlock, DrawBatchWorldBlock, BonesBlock, TransformBlock, LatticeDeformerBlock, SharedOutlineOutputBlock,
]);
/** Per variant, for the build it was read from: whether every block that decides a mesh's program is followed. */
const followed = new WeakMap<NodeMaterial, { buildId: number; answer: boolean }>();
/**
 * Whether a variant's program for a mesh changes only with what `keeps` watches. One that samples a texture, moves
 * vertices or animates an input is asked every frame.
 */
function followsMesh(material: NodeMaterial): boolean {
  const known = followed.get(material);
  if (known?.buildId === material.buildId) return known.answer;
  const shared = Reflect.get(material, "_sharedData") as {
    blocksWithDefines: readonly NodeMaterialBlock[]; blockingBlocks: readonly NodeMaterialBlock[]; animatedInputs?: readonly unknown[];
  };
  const answer = !shared.blockingBlocks.length && !shared.animatedInputs?.length &&
    shared.blocksWithDefines.every((block) => FOLLOWED_BLOCKS.has(block.constructor));
  followed.set(material, { buildId: material.buildId, answer });
  return answer;
}

/** The polygon offset of a mask draw over a depth seeded from the scene's (`SharedOutlineMaskRenderer.overSceneDepth`). */
const SCENE_DEPTH_BIAS = { slope: 1, units: 4 } as const;

/** Native submesh submission with pass-owned programs; original materials never change. */
export class SharedOutlineMaskRenderer {
  private readonly programs = new Map<SubMesh, MaskProgram>();
  private readonly retirements: OwnedEffectRetirement[] = [];
  private disposed = false;
  private readonly renderer: ObjectRenderer;
  private readonly view: SharedOutlineView;
  private readonly group: SharedOutlineGroup;
  /** Instancing mode of the most recent instances() call. */
  private hardware = false;
  /**
   * The mask's depth was seeded from the scene's (`FrameGraphSharedOutlineTask`): an outlined mesh the colour pass
   * drew is in it already, at the depth this pass's program computes again, so each draw is biased toward the camera
   * by `SCENE_DEPTH_BIAS` and passes its own surface. The bias is a few of the depth format's smallest steps.
   */
  overSceneDepth = false;
  private currentEffect: Effect | undefined;
  /** Meshes probed ahead of the readiness scan since the mask was last ready (`requestCompilesAhead`). */
  private readonly requestedAhead = new Set<AbstractMesh>();
  // One callback for every submission; _processRendering invokes it synchronously.
  private readonly setInstanceWorld = (_instance: boolean, world: Matrix) => this.currentEffect!.setMatrix("world", world);
  private readonly compileFailure: EffectCompileFailure | undefined;
  constructor(renderer: ObjectRenderer, view: SharedOutlineView, group: SharedOutlineGroup, compileFailure?: EffectCompileFailure) {
    this.renderer = renderer; this.view = view; this.group = group; this.compileFailure = compileFailure;
    renderer.customIsReadyFunction = (mesh, _refreshRate, preWarm) => {
      if (this.disposed || mesh.isDisposed()) return false;
      if (outsideReadinessProbeScope(mesh)) return true;
      // The renderer performs LOD selection after this callback. Check both the
      // source here and the actual LOD again before submission. Readiness
      // probes (preWarm) always revalidate and never let a draw skip its check.
      if (preWarm) {
        const ready = this.probeMesh(mesh);
        // The scan stops here, so the meshes after this one start their programs now, not one per probe of the Scene.
        if (!ready) this.requestRest(mesh);
        return ready;
      }
      // An instance draws in its source's batch, whose sub-meshes answer once a pass for all its instances. One that
      // draws by itself (a mirrored transform) is asked for its own as it is submitted.
      const drawn = mesh.isAnInstance ? (mesh as InstancedMesh).sourceMesh : mesh;
      for (const subMesh of drawn.subMeshes ?? []) if (!this.answered(subMesh) && !this.ready(subMesh, true)) return false;
      return true;
    };
    renderer.customRenderFunction = (opaque, tested, transparent, depthOnly) => {
      const engine = view.scene.getEngine();
      const alpha = engine.getAlphaMode(), color = engine.getColorWrite();
      const depth = engine.getDepthBuffer(), write = engine.getDepthWrite();
      try {
        engine.setAlphaMode(Constants.ALPHA_DISABLE);
        engine.setDepthBuffer(true); engine.setDepthWrite(true);
        engine.setColorWrite(false);
        this.drawList(depthOnly);
        engine.setColorWrite(true);
        this.drawList(opaque); this.drawList(tested); this.drawList(transparent);
      } finally {
        engine.setAlphaMode(alpha); engine.setColorWrite(color);
        engine.setDepthBuffer(depth); engine.setDepthWrite(write);
      }
    };
  }
  /** Forget the meshes probed ahead, so the next scan probes them ahead again: once ready, or after an invalidation. */
  forgetCompilesAhead(): void { this.requestedAhead.clear(); }
  private probeMesh(mesh: AbstractMesh): boolean {
    return (mesh.subMeshes ?? []).every((subMesh) => this.ready(subMesh, false));
  }
  /**
   * What the scan leaves behind the unready `head`: every outline variant (`acquireAuthoredOutlineVariant`), which the
   * CPU builds asynchronously whatever the driver, and as many links as a parallel-compile driver takes ahead.
   */
  private requestRest(head: AbstractMesh): void {
    const scene = this.view.scene, meshes = readinessScanMeshes(this.renderer, scene);
    for (let index = meshes.indexOf(head); index < meshes.length; index++) {
      const mesh = meshes[index]!;
      if (mesh.isDisposed() || !mesh.isEnabled() || mesh.isBlocked || !mesh.isVisible || outsideReadinessProbeScope(mesh)) continue;
      for (const subMesh of mesh.subMeshes ?? []) {
        const source = this.source(subMesh);
        if (source) this.program(subMesh, source);
      }
    }
    requestCompilesAhead(scene.getEngine(), meshes, head, this.requestedAhead,
      (mesh) => outsideReadinessProbeScope(mesh) || this.probeMesh(mesh));
  }
  /**
   * Drop removed geometry without recompiling or rebuilding unchanged programs. A group that draws (`drawing`) finds a
   * replaced Material as it probes its meshes; one that does not would keep the retired one's variant, and with it the
   * whole retired Material, for as long as nothing is outlined.
   */
  prune(drawing = true): void {
    let variants: AuthoredOutlineVariant[] | undefined;
    for (const [subMesh, program] of this.programs)
      // Regular instances own cloned submeshes but borrow source geometry.
      // Testing source membership retires their live asynchronous programs on
      // every readiness probe, preventing native WebGL compilation from settling.
      if (subMesh.getMesh().isDisposed() || subMesh.getRenderingMesh().isDisposed() ||
        !subMesh.getMesh().subMeshes?.includes(subMesh) || !drawing && program.source !== this.source(subMesh)) {
        this.retireWrapper(subMesh, program); this.programs.delete(subMesh);
        if (program.variant) (variants ??= []).push(program.variant);
      }
    if (variants) this.releaseVariants(variants);
    for (let index = this.retirements.length - 1; index >= 0; index--)
      if (this.retirements[index]!.isReleased()) this.retirements.splice(index, 1);
  }
  private source(subMesh: SubMesh): Material | null {
    const mesh = subMesh.getRenderingMesh();
    // Ensure Babylon's default exists, but preserve deliberately null submaterials.
    if (!mesh.material) return this.view.scene.defaultMaterial;
    return subMesh.getMaterial();
  }
  private instances(subMesh: SubMesh) {
    const mesh = subMesh.getRenderingMesh();
    const replacement = !!subMesh.getReplacementMesh();
    const batch = mesh._getInstancesRenderList(subMesh._id, replacement);
    // Readiness precedes visibility dispatch and the first ID VBO. Registration
    // keeps async compilation on the same variant before and during drawing.
    // Mirrored replacement draws retain Babylon's noninstanced world transform.
    this.hardware = !replacement && (!!batch.hardwareInstancedRendering[subMesh._id] || mesh.hasThinInstances ||
      mesh.instancedBuffers?.[SHARED_OUTLINE_ATTRIBUTE] !== undefined);
    return batch;
  }
  /** Whether this pass validated the sub-mesh already. */
  private answered(subMesh: SubMesh): boolean {
    const program = this.programs.get(subMesh);
    return program?.readyRenderId === this.view.scene.getRenderId() && program.source === this.source(subMesh);
  }
  /** Whether a variant's last answer still holds (`KeptAnswer`), so its defines need no reading. */
  private keeps(program: MaskProgram, subMesh: SubMesh, mesh: Mesh, hardware: boolean): boolean {
    const kept = program.kept, wrapper = program.wrapper;
    return !!kept && wrapper?.effect === kept.effect && kept.effect.isReady() &&
      subMesh._getDrawWrapper(this.renderer.renderPassId) === wrapper && !(wrapper.defines as MaterialDefines).isDirty &&
      kept.buildId === program.variant!.compiled.material.buildId && kept.readiness === sceneReadinessRevision(this.view.scene) &&
      kept.hardware === hardware && kept.thin === mesh.hasThinInstances && kept.geometry === mesh.geometry &&
      kept.lattice === hasMeshLatticeDeformer(mesh) && !mesh.morphTargetManager && kept.cameraMode === this.view.scene.activeCamera?.mode;
  }
  /** The program record of `subMesh` drawing with `source`; a first one starts building the Material's outline variant. */
  private program(subMesh: SubMesh, source: Material): MaskProgram {
    let program = this.programs.get(subMesh);
    if (program && program.source !== source) {
      this.retire(subMesh, program); this.programs.delete(subMesh); program = undefined;
    }
    if (!program) {
      const variant = acquireAuthoredOutlineVariant(source);
      // The built-in mirror surface is opaque and draws its plain plane: the position-only mask reproduces it.
      if (!variant && !reproducesOutlineCoverage(source)) warnGeometryCoverage(source);
      program = { source, variant }; this.programs.set(subMesh, program);
    }
    return program;
  }
  /** `render` marks render-time validation, which the same pass's draw may reuse. */
  private ready(subMesh: SubMesh, render: boolean): boolean {
    const source = this.source(subMesh);
    if (!source) return true;
    const mesh = subMesh.getRenderingMesh();
    this.view.owner.prepareRenderSource(mesh);
    this.instances(subMesh);
    const hardware = this.hardware;
    const program = this.program(subMesh, source);
    if (render && this.keeps(program, subMesh, mesh, hardware)) {
      program.readyRenderId = this.view.scene.getRenderId(); program.readyHardware = hardware;
      return true;
    }
    // Any other validation, including a probe, invalidates the draw shortcut.
    program.readyRenderId = undefined;
    program.kept = undefined;
    if (program.variant) {
      const compiled = program.variant.compiled;
      if (compiled.buildState !== "ready") return false;
      const before = subMesh._getDrawWrapper(this.renderer.renderPassId)?.effect;
      const ready = compiled.material.isReadyForSubMesh(mesh, subMesh, hardware);
      const wrapper = subMesh._getDrawWrapper(this.renderer.renderPassId);
      // NodeMaterial can replace the Effect in an existing wrapper after a
      // texture/deformation define edit. That replaced reference is ours too.
      if (before && wrapper?.effect !== before) {
        this.releaseVertexArrays(mesh, before);
        this.retirements.push(retireOwnedEffect(before, () => before.dispose()));
      }
      program.wrapper = wrapper;
      if (ready && render) {
        program.readyRenderId = this.view.scene.getRenderId(); program.readyHardware = hardware;
        if (wrapper?.effect && followsMesh(compiled.material)) program.kept = {
          effect: wrapper.effect, buildId: compiled.material.buildId, readiness: sceneReadinessRevision(this.view.scene), hardware,
          thin: mesh.hasThinInstances, lattice: hasMeshLatticeDeformer(mesh), geometry: mesh.geometry, cameraMode: this.view.scene.activeCamera?.mode,
        };
      }
      return ready;
    }
    const coverage = source as Material & { opacityFresnelParameters?: { isEnabled: boolean }; useAlphaFresnel?: boolean; _useAlphaFresnel?: boolean };
    if (coverage.opacityFresnelParameters?.isEnabled || coverage.useAlphaFresnel || coverage._useAlphaFresnel)
      throw new Error(`Shared outlines require an authored coverage variant for Fresnel material "${source.name}".`);
    const texture = coverageTexture(source, mesh);
    const opacity = opacityTexture(source);
    const unsupported = texture && texture.coordinatesIndex > 1 ? texture : opacity && opacity.coordinatesIndex > 1 ? opacity : null;
    if (unsupported)
      throw new Error(`Shared outlines do not yet qualify alpha texture UV set ${unsupported.coordinatesIndex + 1} on "${source.name}".`);
    const attributes = [VertexBuffer.PositionKind];
    const defines = ["#define STORE_CAMERASPACE_Z"];
    if (hasMeshLatticeDeformer(subMesh.getEffectiveMesh())) defines.push("#define HAPTIC_LATTICE");
    const uv1 = (samplesUV1(texture) || samplesUV1(opacity)) && mesh.isVerticesDataPresent(VertexBuffer.UVKind);
    const uv2 = (samplesUV2(texture) || samplesUV2(opacity)) && mesh.isVerticesDataPresent(VertexBuffer.UV2Kind);
    if (texture || opacity) {
      defines.push("#define ALPHATEST");
      if (uv1) { attributes.push(VertexBuffer.UVKind); defines.push("#define UV1"); }
      if (uv2) { attributes.push(VertexBuffer.UV2Kind); defines.push("#define UV2"); }
      defineCoverageSampler(defines, texture, "HAPTIC_DIFFUSE", uv1, uv2);
      defineCoverageSampler(defines, opacity, "HAPTIC_OPACITY", uv1, uv2);
    }
    const vertexAlpha = mesh.hasVertexAlpha && mesh.useVertexColors && mesh.isVerticesDataPresent(VertexBuffer.ColorKind);
    const instanceAlpha = hardware && mesh.hasThinInstances && mesh.isVerticesDataPresent(VertexBuffer.ColorInstanceKind);
    if (vertexAlpha) { attributes.push(VertexBuffer.ColorKind); defines.push("#define VERTEXCOLOR", "#define VERTEXALPHA"); }
    if (instanceAlpha) { attributes.push(VertexBuffer.ColorInstanceKind); defines.push("#define INSTANCESCOLOR"); }
    if (vertexAlpha || instanceAlpha) defines.push("#define HAPTIC_VERTEX_ALPHA");
    let cpuSkinning = false;
    if (mesh.useBones && mesh.computeBonesUsingShaders) {
      attributes.push(VertexBuffer.MatricesIndicesKind, VertexBuffer.MatricesWeightsKind);
      if (mesh.numBoneInfluencers > 4) attributes.push(VertexBuffer.MatricesIndicesExtraKind, VertexBuffer.MatricesWeightsExtraKind);
      defines.push(`#define NUM_BONE_INFLUENCERS ${mesh.numBoneInfluencers}`);
      defines.push(mesh.skeleton?.isUsingTextureForMatrices ? "#define BONETEXTURE" : `#define BonesPerMesh ${(mesh.skeleton?.bones.length ?? 0) + 1}`);
      cpuSkinning = mesh.numBoneInfluencers > 0;
    } else defines.push("#define NUM_BONE_INFLUENCERS 0");
    // Color morphs are needed only when their alpha changes visible coverage.
    const morphs = mesh.morphTargetManager ? PrepareDefinesAndAttributesForMorphTargets(mesh.morphTargetManager,
      defines, attributes, mesh, true, false, false, uv1, uv2, vertexAlpha) : 0;
    if (hardware) {
      defines.push("#define INSTANCES"); PushAttributesForInstances(attributes);
      if (mesh.hasThinInstances) defines.push("#define THIN_INSTANCES");
      else attributes.push(SHARED_OUTLINE_ATTRIBUTE);
    }
    if (mesh.bakedVertexAnimationManager?.isEnabled) {
      defines.push("#define BAKED_VERTEX_ANIMATION_TEXTURE");
      if (hardware) attributes.push("bakedVertexAnimationSettingsInstanced");
    }
    PrepareStringDefinesForClipPlanes(source, this.view.scene, defines);
    const joined = defines.join("\n");
    let wrapper = subMesh._getDrawWrapper(this.renderer.renderPassId, true)!;
    if (wrapper.defines !== joined) {
      this.retireWrapper(subMesh, program);
      wrapper = subMesh._getDrawWrapper(this.renderer.renderPassId, true)!;
      const fallbacks = new EffectFallbacks();
      if (cpuSkinning) fallbacks.addCPUSkinningFallback(0, mesh);
      const uniforms = ["world", "viewProjection", "view", "selectionId", "tableSize", "discardNonmembers", "alphaCutoff", "coverageAlpha", "coverageMode", "coverageDiffuse", "diffuseMatrix", "opacityMatrix", "opacityOptions",
        "mBones", "boneTextureInfo", "morphTargetInfluences", "morphTargetCount", "morphTargetTextureInfo", "morphTargetTextureIndices",
        "bakedVertexAnimationSettings", "bakedVertexAnimationTextureSizeInverted", "bakedVertexAnimationTime"];
      uniforms.push(...LATTICE_UNIFORMS);
      AddClipPlaneUniforms(uniforms);
      wrapper.setEffect(this.view.scene.getEngine().createEffect(SHARED_OUTLINE_MASK_SHADER, {
        attributes, uniformsNames: uniforms, uniformBuffersNames: [],
        samplers: ["styleSampler", "diffuseSampler", "opacitySampler", "boneSampler", "morphTargets", "bakedVertexAnimationTexture", LATTICE_SAMPLER],
        defines: joined, fallbacks, onCompiled: null, onError: this.compileFailure?.for(`Shared Outline ${this.group} Mask`) ?? null,
        indexParameters: { maxSimultaneousMorphTargets: morphs },
        shaderLanguage: ShaderLanguage.GLSL,
      }, this.view.scene.getEngine()), joined);
    }
    program.wrapper = wrapper;
    const ready = (!texture || texture.isReady()) && (!opacity || opacity.isReady()) && !!wrapper.effect?.isReady();
    if (ready && render) { program.readyRenderId = this.view.scene.getRenderId(); program.readyHardware = hardware; }
    return ready;
  }
  private draw(subMesh: SubMesh): void {
    const original = this.source(subMesh);
    if (!original) return;
    const mesh = subMesh.getRenderingMesh(), effective = subMesh.getEffectiveMesh();
    effective._internalAbstractMeshDataInfo._isActiveIntermediate = false;
    // Keep this submission's mode; ready() refreshes the field after source admission.
    const batch = this.instances(subMesh), hardware = this.hardware;
    // Reuse this pass's render-time validation of the same submesh and mode.
    // LOD and instance-source submeshes are validated here on first submission.
    const prepared = this.programs.get(subMesh);
    const current = prepared?.source === original && prepared.readyRenderId === this.view.scene.getRenderId() &&
      prepared.readyHardware === hardware && !!prepared.wrapper?.effect;
    if (batch.mustReturn || !current && !this.ready(subMesh, true)) { this.renderer.resetRefreshCounter(); return; }
    const engine = this.view.scene.getEngine();
    let orientation = original._getEffectiveOrientation(mesh);
    if (effective._getWorldMatrixDeterminant() < 0)
      orientation = orientation === Material.ClockWiseSideOrientation ? Material.CounterClockWiseSideOrientation : Material.ClockWiseSideOrientation;
    // Negative is nearer; the Engine turns the offset round itself for a reversed depth buffer.
    const bias = this.overSceneDepth ? -1 : 0;
    engine.setState(original.backFaceCulling, original.zOffset + bias * SCENE_DEPTH_BIAS.slope, undefined, orientation === Material.ClockWiseSideOrientation,
      original.cullBackFaces, undefined, original.zOffsetUnits + bias * SCENE_DEPTH_BIAS.units);
    const program = this.programs.get(subMesh)!, wrapper = program.wrapper!, effect = wrapper.effect!;
    engine.enableEffect(wrapper);
    // The Wireframe viewport mode outlines the shape, not each wire.
    const fillMode = drawsViewportWires(original) ? Material.TriangleFillMode : original.fillMode;
    if (!hardware) mesh._bind(subMesh, effect, fillMode);
    if (program.variant) program.variant.compiled.material.bindForSubMesh(effective.getWorldMatrix(), mesh, subMesh);
    else {
      bindMeshLatticeDeformer(effect, effective);
      effect.setMatrix("world", effective.getWorldMatrix());
      effect.setMatrix("viewProjection", this.view.scene.getTransformMatrix());
      effect.setMatrix("view", this.view.scene.getViewMatrix());
      const texture = coverageTexture(original, mesh);
      if (texture) { effect.setTexture("diffuseSampler", texture); effect.setMatrix("diffuseMatrix", texture.getTextureMatrix()); }
      const opacity = opacityTexture(original);
      const pbr = original.getClassName().startsWith("PBR");
      if (opacity) {
        effect.setTexture("opacitySampler", opacity); effect.setMatrix("opacityMatrix", opacity.getTextureMatrix());
        effect.setFloat3("opacityOptions", opacity.level, opacity.getAlphaFromRGB ? 1 : 0, pbr ? 1 : 0);
      }
      const tested = original.needAlphaTestingForMesh(mesh);
      const after = pbr || original.transparencyMode !== null;
      effect.setFloat3("coverageMode", tested && !after ? 1 : 0, tested && after ? 1 : 0, original.needAlphaBlendingForMesh(mesh) ? 1 : 0);
      effect.setFloat("coverageDiffuse", (pbr && tested) || usesTextureAlpha(original) ? 1 : 0);
      effect.setFloat("alphaCutoff", alphaCutoff(original));
      BindBonesParameters(mesh, effect); BindMorphTargetParameters(mesh, effect);
      if (mesh.morphTargetManager?.isUsingTextureForTargets) mesh.morphTargetManager._bind(effect);
      mesh.bakedVertexAnimationManager?.bind(effect, hardware);
      BindClipPlane(effect, original, this.view.scene);
    }
    effect.setFloat("coverageAlpha", original.alpha * effective.visibility);
    effect.setFloat("selectionId", this.view.owner.identityFor(effective) || this.view.owner.identityFor(mesh));
    effect.setFloat("discardNonmembers", this.group === "strict" ? 0 : 1);
    effect.setFloat2("tableSize", this.view.tableWidth, this.view.tableHeight);
    effect.setTexture("styleSampler", this.view.styleTexture(this.group));
    this.currentEffect = effect;
    try { mesh._processRendering(effective, subMesh, effect, fillMode, batch, hardware, this.setInstanceWorld); }
    finally { this.view.owner.finishDraw(mesh); }
  }
  private drawList(list: SmartArray<SubMesh>): void {
    for (let i = 0; i < list.length; i++) this.draw(list.data[i]!);
  }
  /** Neither a geometry nor a batch lets go of the vertex arrays of an Effect that retires. */
  private releaseVertexArrays(mesh: Mesh, effect: Effect): void {
    mesh.geometry?._releaseVertexArrayObject(effect);
    this.view.owner.releaseEffectArrays(mesh, effect);
  }
  private retireWrapper(subMesh: SubMesh, program: MaskProgram): void {
    const wrapper = program.wrapper ?? subMesh._getDrawWrapper(this.renderer.renderPassId);
    if (!wrapper) return;
    if (subMesh._getDrawWrapper(this.renderer.renderPassId) === wrapper) subMesh._removeDrawWrapper(this.renderer.renderPassId, false);
    if (wrapper.effect) this.releaseVertexArrays(subMesh.getRenderingMesh(), wrapper.effect);
    this.retirements.push(retireOwnedEffect(wrapper.effect, () => wrapper.dispose(true)));
    program.wrapper = undefined;
  }
  private retire(subMesh: SubMesh, program: MaskProgram): void {
    this.retireWrapper(subMesh, program);
    if (program.variant) this.releaseVariants([program.variant]);
  }
  /** One retirement per batch: shared variants release in order, once each,
   * after every Effect retirement pending when the batch was retired. */
  private releaseVariants(variants: readonly AuthoredOutlineVariant[]): void {
    const pending = [...this.retirements];
    let released = false;
    const disposal = Promise.all(pending.map((entry) => entry.released))
      .then(async () => { for (const variant of variants) await variant.release(); }).then(() => { released = true; });
    const completion = Promise.all(pending.map((entry) => entry.completion)).then(() => disposal);
    void completion.catch(() => {});
    this.retirements.push({ completion, released: disposal, isReleased: () => released });
  }
  dispose(): void {
    if (this.disposed) return; this.disposed = true;
    this.requestedAhead.clear();
    const variants: AuthoredOutlineVariant[] = [];
    for (const [subMesh, program] of this.programs) {
      this.retireWrapper(subMesh, program);
      if (program.variant) variants.push(program.variant);
    }
    if (variants.length) this.releaseVariants(variants);
    this.programs.clear();
  }
  async whenDisposed(): Promise<void> { await Promise.all(this.retirements.map((entry) => entry.completion)); }
  async whenReleased(): Promise<void> { await Promise.all(this.retirements.map((entry) => entry.released)); }
}

function alphaCutoff(material: Material): number {
  const values = material as Material & { alphaCutOff?: number; _alphaCutOff?: number };
  return values.alphaCutOff ?? values._alphaCutOff ?? 0.4;
}
function opacityTexture(material: Material): BaseTexture | null {
  const values = material as Material & { opacityTexture?: BaseTexture | null; _opacityTexture?: BaseTexture | null };
  return values.opacityTexture ?? values._opacityTexture ?? null;
}
/** Coverage samplers read UV2 for coordinate index 1 and UV1 otherwise. */
function samplesUV1(texture: BaseTexture | null): boolean { return !!texture && texture.coordinatesIndex !== 1; }
function samplesUV2(texture: BaseTexture | null): boolean { return texture?.coordinatesIndex === 1; }
function defineCoverageSampler(defines: string[], sampled: BaseTexture | null, prefix: string, uv1: boolean, uv2: boolean): void {
  if (!sampled) return;
  defines.push(`#define ${prefix}`);
  if (sampled.coordinatesIndex === 1 && uv2) defines.push(`#define ${prefix}_UV2`);
  else if (sampled.coordinatesIndex !== 1 && uv1) defines.push(`#define ${prefix}_UV1`);
}
function usesTextureAlpha(material: Material): boolean {
  const flags = material as Material & { useAlphaFromDiffuseTexture?: boolean; _useAlphaFromAlbedoTexture?: boolean };
  return material.transparencyMode !== Material.MATERIAL_OPAQUE && !!(flags.useAlphaFromDiffuseTexture || flags._useAlphaFromAlbedoTexture);
}
function coverageTexture(material: Material, mesh: AbstractMesh) {
  const texture = material.getAlphaTestTexture();
  return material.needAlphaTestingForMesh(mesh) || material.needAlphaBlendingForMesh(mesh) && texture?.hasAlpha &&
    usesTextureAlpha(material) ? texture : null;
}
