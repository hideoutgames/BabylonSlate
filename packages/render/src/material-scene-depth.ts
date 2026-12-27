import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { Constants } from "@babylonjs/core/Engines/constants";
import { ShaderStore } from "@babylonjs/core/Engines/shaderStore";
import type { FrameGraph } from "@babylonjs/core/FrameGraph/frameGraph";
import { FrameGraphTask } from "@babylonjs/core/FrameGraph/frameGraphTask";
import type { FrameGraphTextureHandle } from "@babylonjs/core/FrameGraph/frameGraphTypes";
import { EffectWrapper } from "@babylonjs/core/Materials/effectRenderer";
import type { Material } from "@babylonjs/core/Materials/material";
import { MultiMaterial } from "@babylonjs/core/Materials/multiMaterial";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { ThinTexture } from "@babylonjs/core/Materials/Textures/thinTexture";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import type { SmartArray } from "@babylonjs/core/Misc/smartArray";
import type { RenderingManager } from "@babylonjs/core/Rendering/renderingManager";
import type { Scene } from "@babylonjs/core/scene";
import "@babylonjs/core/Shaders/postprocess.vertex";
import type { ManagedShadowObjectRendererTask } from "./framegraph-managed-shadows";
import { fragmentDiscards } from "./full-target-clear";
import {
  availableManagedRenderBytes, beginManagedRenderAllocation, releaseManagedRenderLeaseAfterDisposal, type ManagedRenderLease,
} from "./managed-render-resources";
import { retireOwnedEffect, type OwnedEffectRetirement } from "./owned-effect-retirement";
import { managedRenderTextureResource, renderTargetAllocationBytes } from "./render-target-resource-cost";

/*
 * The scene's depth in Surface Materials (Scene Depth, Depth Fade).
 *
 * A view that holds such a Material draws it late, in its split's `Forward transparent` pass, after the solid scene's
 * depth is complete, and that pass alone has a depth to read (`sceneDepthForPass`): every other pass (shadow maps, the
 * geometry passes, captures at Fast quality, Mirrors, Reflection Probes) compiles the nodes' neutral values.
 *
 * An Opaque or Masked one keeps its own transparency mode, so it casts, receives, pools, caches and fills the geometry
 * pass as any solid surface does. Only the two object passes tell it apart: the objects pass takes its parts out of its
 * queues, and the late pass draws them, and only them, from its opaque and alpha-tested queues, before anything blended.
 */

/** What a pass's Materials read: the depth the view's solid scene left, one texel per pixel of the pass. */
export interface PassSceneDepth {
  /** Raw depth in red, NEAREST. Attached as the graph builds, before it ever draws. */
  readonly texture: ThinTexture;
}
const passes = new WeakMap<Scene, Map<number, { texture: ThinTexture }>>();

/** The scene depth `renderPassId` can read, or null in every pass but a view's late one. */
export function sceneDepthForPass(scene: Scene, renderPassId: number): PassSceneDepth | null {
  return passes.get(scene)?.get(renderPassId) ?? null;
}

const readers = new WeakSet<Material>();
const liveReaders = new WeakMap<Scene, number>();

/** Marks a Surface Material whose graph reads the scene's depth: views of its Scene draw it late while it lives. */
export function markSceneDepthMaterial(material: Material): void {
  if (readers.has(material)) return;
  readers.add(material);
  const scene = material.getScene();
  liveReaders.set(scene, (liveReaders.get(scene) ?? 0) + 1);
  material.onDisposeObservable.addOnce(() => liveReaders.set(scene, Math.max(0, (liveReaders.get(scene) ?? 0) - 1)));
}

/** Whether `scene` holds a live Material that reads its depth: its views then plan the late pass. */
export function sceneHasDepthMaterials(scene: Scene): boolean {
  return (liveReaders.get(scene) ?? 0) > 0;
}

/** Whether any part of `mesh` draws with a Material that reads the scene's depth. No allocation. */
export function meshReadsSceneDepth(mesh: AbstractMesh): boolean {
  const material = mesh.material;
  if (!(material instanceof MultiMaterial)) return material !== null && readers.has(material);
  const parts = material.subMaterials;
  for (let index = 0; index < parts.length; index += 1) if (parts[index] && readers.has(parts[index]!)) return true;
  return false;
}

/** Whether every part of `mesh` does: a view with a late pass draws nothing of it in its objects pass. */
function meshOnlyReadsSceneDepth(mesh: AbstractMesh): boolean {
  const material = mesh.material;
  if (!(material instanceof MultiMaterial)) return material !== null && readers.has(material);
  const parts = material.subMaterials;
  for (let index = 0; index < parts.length; index += 1) if (!parts[index] || !readers.has(parts[index]!)) return false;
  return parts.length > 0;
}

const SHADER = "hapticSceneDepthCopy";

/**
 * Copies a single-sample scene depth, which the late pass tests and writes and so cannot sample, into red. A disabled
 * copy runs an empty pass.
 */
class SceneDepthCopyTask extends FrameGraphTask {
  draws = 0;
  private readonly source: FrameGraphTextureHandle;
  private readonly output: FrameGraphTextureHandle;
  private readonly wrapper: EffectWrapper;
  private retirement: OwnedEffectRetirement | undefined;

  constructor(name: string, graph: FrameGraph, source: FrameGraphTextureHandle, output: FrameGraphTextureHandle) {
    super(name, graph);
    this.source = source;
    this.output = output;
    ShaderStore.ShadersStore[`${SHADER}PixelShader`] ??= `
uniform highp sampler2D sceneDepth;
void main(void) { gl_FragColor = vec4(texelFetch(sceneDepth, ivec2(gl_FragCoord.xy), 0).r, 0.0, 0.0, 1.0); }
`;
    this.wrapper = new EffectWrapper({
      name, engine: graph.engine, useShaderStore: true, fragmentShader: SHADER, samplerNames: ["sceneDepth"], shaderLanguage: ShaderLanguage.GLSL,
    });
  }

  override getClassName(): string { return "SceneDepthCopyTask"; }
  override isReady(): boolean { return this.wrapper.isReady(); }
  /** The copy writes every pixel of its target once its effect is ready (`full-target-clear.ts`). */
  coversOutput(): boolean { return this.wrapper.isReady() && !fragmentDiscards(this.wrapper.effect); }

  override record(): void {
    const pass = this._frameGraph.addRenderPass(this.name);
    pass.setRenderTarget(this.output);
    pass.addDependencies([this.source]);
    pass.setExecuteFunc((context) => {
      context.setTextureSamplingMode(this.source, Constants.TEXTURE_NEAREST_SAMPLINGMODE);
      const effect = this.wrapper.effect;
      const drawn = context.applyFullScreenEffect(this.wrapper.drawWrapper, () => {
        // FrameGraph binds the DrawWrapper directly; the postprocess vertex shader still needs its scale.
        effect.setFloat2("scale", 1, 1);
        context.bindTextureHandle(effect, "sceneDepth", this.source);
      });
      if (drawn) this.draws += 1;
    });
    const disabled = this._frameGraph.addRenderPass(`${this.name}_disabled`, true);
    disabled.setRenderTarget(this.output);
    disabled.setExecuteFunc(() => {});
  }

  override dispose(): void {
    this.retirement ??= retireOwnedEffect(this.wrapper.effect, () => this.wrapper.dispose());
    super.dispose();
  }
  whenReleased(): Promise<void> { return this.retirement?.released ?? Promise.resolve(); }
}

export interface LateSurfacesOptions {
  frameGraph: FrameGraph;
  /** The view's "Forward objects" task and the depth it draws, a texture. */
  objects: ManagedShadowObjectRendererTask;
  depth: FrameGraphTextureHandle;
  /** Samples of that depth. */
  samples: number;
  width: number;
  height: number;
}

type ActiveMesh = { _internalAbstractMeshDataInfo: { _isActiveIntermediate: boolean } };
type QueueGroup = { _opaqueSubMeshes: SmartArray<SubMesh>; _alphaTestSubMeshes: SmartArray<SubMesh> };

/**
 * One view's Materials that read the scene's depth: which meshes its late pass draws, and the depth that pass reads.
 *
 * Where the scene is multisampled, that is the scene depth's own resolve: the late pass draws into the samples, never
 * into the texture they resolve to, so it samples the texture as it is, at full size, and no copy is made. A
 * single-sample depth (Low's FXAA, Anti-Aliasing Off, captures) is the late pass's own attachment, which a program
 * cannot sample, so `Scene depth copy` copies it first.
 */
export class LateSurfaces {
  /** `Scene depth copy`, to run after the solid scene and before the late pass; undefined where the resolve serves. */
  readonly copy: SceneDepthCopyTask | undefined;
  private readonly scene: Scene;
  private readonly graph: FrameGraph;
  private readonly objects: ManagedShadowObjectRendererTask;
  private readonly source: FrameGraphTextureHandle;
  private readonly lease: ManagedRenderLease | undefined;
  private readonly entry = { texture: new ThinTexture(null) };
  private passId = -1;
  private late: ManagedShadowObjectRendererTask | undefined;
  /** Whether another reader of the view needs the objects pass's depth resolved every frame. */
  private readonly resolvesAnyway: boolean;
  private visible = false;
  /** Some visible one is solid: the late pass draws its opaque and alpha-tested queues. */
  private solid = false;
  private committed = false;
  private disposed = false;

  /** Undefined where the view cannot have a copy it needs: no float targets, or no room (`onRefused`). */
  static create(options: LateSurfacesOptions, onRefused?: (bytes: number, free: number) => void): LateSurfaces | undefined {
    if (options.samples > 1) return new LateSurfaces(options, undefined);
    const engine = options.frameGraph.engine;
    if (!engine.getCaps().textureFloatRender) return undefined;
    const bytes = renderTargetAllocationBytes({ width: options.width, height: options.height, format: Constants.TEXTUREFORMAT_R, type: Constants.TEXTURETYPE_FLOAT });
    const lease = beginManagedRenderAllocation(engine, bytes);
    if (!lease) {
      onRefused?.(bytes, availableManagedRenderBytes(engine));
      return undefined;
    }
    try {
      return new LateSurfaces(options, lease);
    } catch (error) {
      lease.release();
      throw error;
    }
  }

  private constructor(options: LateSurfacesOptions, lease: ManagedRenderLease | undefined) {
    const { frameGraph: graph, objects } = options;
    this.scene = graph.scene;
    this.graph = graph;
    this.objects = objects;
    this.lease = lease;
    this.resolvesAnyway = objects.resolveMSAADepth;
    this.source = options.depth;
    if (lease) {
      this.source = graph.textureManager.createRenderTargetTexture("Scene depth copy", {
        size: { width: options.width, height: options.height },
        sizeIsPercentage: false,
        options: { createMipMaps: false, samples: 1, types: [Constants.TEXTURETYPE_FLOAT], formats: [Constants.TEXTUREFORMAT_R], useSRGBBuffers: [false] },
      });
      this.copy = new SceneDepthCopyTask("Scene depth copy", graph, options.depth, this.source);
      this.copy.disabled = true;
    }
    objects.objectRenderer.onBeforeRenderingManagerRenderObservable.add(() => {
      if (this.solid) keepParts(objects, false);
    });
  }

  /** The split's later pass, before its first readiness probe: its Materials settle with the depth present. */
  attach(late: ManagedShadowObjectRendererTask): void {
    this.late = late;
    this.passId = late.objectRenderer.renderPassId;
    let registry = passes.get(this.scene);
    if (!registry) passes.set(this.scene, (registry = new Map()));
    registry.set(this.passId, this.entry);
    if (this.copy) late.setOwnedTextureDependencies("sceneDepth", [this.source]);
    late.objectRenderer.onBeforeRenderingManagerRenderObservable.add(() => {
      if (this.solid) keepParts(late, true);
    });
    // A comparison or linear filter another reader left would read nothing from a depth texture.
    late.onBeforeTaskExecute.add(() => {
      const texture = this.visible ? this.entry.texture.getInternalTexture() : null;
      if (texture) (this.graph.engine as AbstractEngine).updateTextureSamplingMode(Constants.TEXTURE_NEAREST_SAMPLINGMODE, texture);
    });
  }

  /** Whether the late pass lists `mesh` for its parts that read the depth, solid or blended. */
  draws(mesh: AbstractMesh): boolean {
    return meshReadsSceneDepth(mesh);
  }

  /** Whether the late pass alone draws `mesh`: the view's other probes compile no variant of it. */
  drawsWhole(mesh: AbstractMesh): boolean {
    return meshOnlyReadsSceneDepth(mesh);
  }

  /** After each cull: whether a mesh of `meshes` reads the depth, which switches the copy (or resolve) on. */
  prepare(meshes: readonly AbstractMesh[]): boolean {
    let visible = false, solid = false;
    for (let index = 0; index < meshes.length && !solid; index += 1) {
      const mesh = meshes[index]!;
      if (!meshReadsSceneDepth(mesh)) continue;
      visible = true;
      solid = drawsSolidReader(mesh);
    }
    this.solid = solid;
    if (this.visible === visible && this.late?.renderOpaqueMeshes === solid) return visible;
    this.visible = visible;
    if (this.copy) this.copy.disabled = !visible;
    else this.objects.resolveMSAADepth = visible || this.resolvesAnyway;
    if (this.late) this.late.renderOpaqueMeshes = this.late.renderAlphaTestMeshes = solid;
    return visible;
  }

  /** Attaches the built depth and commits the reservation; after each build. */
  reconcile(): void {
    const texture = this.graph.textureManager.getTextureFromHandle(this.source);
    if (!texture) throw new Error("Scene depth for Materials is not allocated.");
    if (this.entry.texture.getInternalTexture() !== texture) this.entry.texture = new ThinTexture(texture);
    if (!this.lease || this.committed) return;
    this.lease.commit([managedRenderTextureResource(texture, "depth", { samples: 1, allocatedMipLevels: 1 })]);
    this.committed = true;
  }

  /** For diagnostics, tests and proofs. */
  diagnostics(): { source: "resolve" | "copy"; renderPassId: number; visible: boolean; solid: boolean; copies: number } {
    return { source: this.copy ? "copy" : "resolve", renderPassId: this.passId, visible: this.visible, solid: this.solid, copies: this.copy?.draws ?? 0 };
  }

  disposeTasks(): void {
    if (this.disposed) return;
    this.disposed = true;
    const registry = passes.get(this.scene);
    if (registry?.get(this.passId) === this.entry) registry.delete(this.passId);
    // Never dispose the wrapper: it borrows the graph's texture.
    this.entry.texture = new ThinTexture(null);
    this.copy?.dispose();
  }

  /** The graph has freed the target: its room is the replacement's. */
  releaseTargets(): void {
    this.lease?.release();
  }

  async releaseAfterGraphDisposal(): Promise<void> {
    if (!this.lease) return;
    await this.copy!.whenReleased();
    await releaseManagedRenderLeaseAfterDisposal(this.graph.engine, this.lease);
  }
}

/** Whether a part of `mesh` that reads the depth draws unblended. */
function drawsSolidReader(mesh: AbstractMesh): boolean {
  const material = mesh.material;
  if (!(material instanceof MultiMaterial)) return material !== null && !material.needAlphaBlendingForMesh(mesh);
  return material.subMaterials.some((part) => part && readers.has(part) && !part.needAlphaBlendingForMesh(mesh));
}

/**
 * Leaves in `task`'s opaque and alpha-tested queues only the parts that read the scene's depth, or only the others. Babylon
 * queues an instanced source once until it draws, which ends its active flag: a part taken out ends it here, or the next
 * pass would never queue it.
 */
function keepParts(task: ManagedShadowObjectRendererTask, reading: boolean): void {
  const manager = (task.objectRenderer as unknown as { _renderingManager: RenderingManager })._renderingManager;
  for (const group of (manager as unknown as { _renderingGroups: (QueueGroup | undefined)[] })._renderingGroups) {
    if (!group) continue;
    keep(group._opaqueSubMeshes, reading);
    keep(group._alphaTestSubMeshes, reading);
  }
}

function keep(queue: SmartArray<SubMesh>, reading: boolean): void {
  const data = queue.data;
  let kept = 0;
  for (let index = 0; index < queue.length; index += 1) {
    const part = data[index]!, material = part.getMaterial();
    if ((material !== null && readers.has(material)) === reading) data[kept++] = part;
    else (part.getRenderingMesh() as unknown as ActiveMesh)._internalAbstractMeshDataInfo._isActiveIntermediate = false;
  }
  queue.length = kept;
}
