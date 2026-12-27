import { Camera } from "@babylonjs/core/Cameras/camera";
import { Constants } from "@babylonjs/core/Engines/constants";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import type { RenderTargetWrapper } from "@babylonjs/core/Engines/renderTargetWrapper";
import type { FrameGraph } from "@babylonjs/core/FrameGraph/frameGraph";
import type { FrameGraphRenderContext } from "@babylonjs/core/FrameGraph/frameGraphRenderContext";
import type { FrameGraphTextureHandle } from "@babylonjs/core/FrameGraph/frameGraphTypes";
import type { FrameGraphRenderPass } from "@babylonjs/core/FrameGraph/Passes/renderPass";
import { FrameGraphPostProcessTask } from "@babylonjs/core/FrameGraph/Tasks/PostProcesses/postProcessTask";
import { EffectWrapper } from "@babylonjs/core/Materials/effectRenderer";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import type { InternalTexture } from "@babylonjs/core/Materials/Textures/internalTexture";
import type { Effect } from "@babylonjs/core/Materials/effect";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import type { PixelArtGrid } from "@haptic/core";
import { EffectCompileFailure } from "./effect-compile-failure";
import { availableManagedRenderBytes, beginManagedRenderAllocation, releaseManagedRenderLeaseAfterDisposal, type ManagedRenderLease } from "./managed-render-resources";
import {
  PIXEL_ART_OUTLINE_SHADER, PIXEL_ART_PRESENT_SHADER, PIXEL_ART_RESOLVE_SHADER, pixelArtResolveDefines, registerPixelArtShaders,
  type PixelArtResolveMode,
} from "./pixel-art-shaders";
import { settlesBetweenFrames } from "./repeated-frames";
import { renderTargetAllocationBytes } from "./render-target-resource-cost";
import type { FrameGraphSharedOutlineTask } from "./shared-outline-task";

/**
 * How the resolve tells surfaces and colors apart (`pixel-art-shaders.ts`), measured with the shimmer proof
 * (`pixel-art-shimmer-proof.ts`).
 */
const RESOLVE_TUNING = {
  /** Two samples lie on one surface within this many game pixels of depth, however the surface slopes. */
  surfaceDepth: 1.5,
  /** And within this many samples' worth of the surface's own slope, which a curved surface needs. */
  surfaceSlope: 1,
  /** A group's weight falls from 1 to 0 between these color distances (RGB, 0 to 1 a channel). */
  colorNear: 0.04,
  colorFar: 0.1,
  /** A surface's groups fade to its mean while its largest holds between these shares of it. */
  majorityLow: 0.3,
  majorityHigh: 0.55,
  /** The last picture's color counts as one a group could draw within this color distance. */
  memoryColor: 0.03,
  /** A remembered surface may trail the largest by this share of the block. */
  memorySurface: 0.15,
  /** A remembered group may trail its surface's largest by this share of the surface. */
  memoryGroup: 0.2,
  /** The same for a picture fixed to the world, whose memory is of the point a pixel shows. */
  worldMemoryGroup: 0.45,
  /** Each sample behind a surface counts this much for it: the nearer of two surfaces that cover about as much shows. */
  nearer: 1 / 3,
};
export type PixelArtResolveTuning = typeof RESOLVE_TUNING;
/** The resolve's constants as every view binds them. */
export const PIXEL_ART_RESOLVE_TUNING: Readonly<PixelArtResolveTuning> = RESOLVE_TUNING;
const SHIPPED_TUNING: Readonly<PixelArtResolveTuning> = { ...RESOLVE_TUNING };

/** Measurements only (`pixel-art-shimmer-proof.ts`): other constants for every resolve from its next frame, or the shipped ones again. */
export function setPixelArtResolveTuning(tuning: Partial<PixelArtResolveTuning> | null): void {
  Object.assign(RESOLVE_TUNING, SHIPPED_TUNING, tuning ?? {});
}

/**
 * A view's own Pixel Art targets, game-sized RGBA8 outside the graph's pool (the graph reuses a pooled texture between
 * frames, and the memory must keep the last picture): the picture, its memory where the resolve remembers, and the
 * outlined picture where the view draws lines. Reserved as one in the Engine's ledger, before the chain builds a stage:
 * a view without room for them draws its samples as they are (`SceneEffectsGraph.pixelArtShortfall`).
 */
export class PixelArtTargets {
  readonly picture: RenderTargetWrapper;
  readonly memory: RenderTargetWrapper | undefined;
  readonly outlined: RenderTargetWrapper | undefined;
  /**
   * A picture fixed to the world: this frame's anchors and the last one's, and what object each game pixel shows, 32-bit
   * float, since an anchor holds a depth and a place a fraction of a pixel wide.
   */
  readonly world: { readonly anchors: RenderTargetWrapper; readonly lastAnchors: RenderTargetWrapper; readonly objects: RenderTargetWrapper } | undefined;
  private readonly engine: AbstractEngine;
  private readonly lease: ManagedRenderLease;

  private constructor(engine: AbstractEngine, lease: ManagedRenderLease, picture: RenderTargetWrapper, memory?: RenderTargetWrapper, outlined?: RenderTargetWrapper, world?: PixelArtTargets["world"]) {
    this.engine = engine;
    this.lease = lease;
    this.picture = picture;
    this.memory = memory;
    this.outlined = outlined;
    this.world = world;
  }

  /** The targets of a picture of `grid`, or what the ledger refused and the room it had. */
  static reserve(engine: AbstractEngine, grid: PixelArtGrid, memory: boolean, outlined: boolean, world = false): PixelArtTargets | { bytes: number; free: number } {
    const { width, height } = grid;
    const each = renderTargetAllocationBytes({ width, height, format: Constants.TEXTUREFORMAT_RGBA, type: Constants.TEXTURETYPE_UNSIGNED_BYTE });
    const anchorBytes = world ? renderTargetAllocationBytes({ width, height, format: Constants.TEXTUREFORMAT_RGBA, type: Constants.TEXTURETYPE_FLOAT }) : 0;
    const bytes = each * (1 + (memory ? 1 : 0) + (outlined ? 1 : 0)) + 3 * anchorBytes;
    const lease = beginManagedRenderAllocation(engine, bytes);
    if (!lease) return { bytes, free: availableManagedRenderBytes(engine) };
    const made: RenderTargetWrapper[] = [];
    try {
      const make = (label: string, type: number = Constants.TEXTURETYPE_UNSIGNED_BYTE) => {
        const wrapper = engine.createRenderTargetTexture({ width, height }, {
          type, format: Constants.TEXTUREFORMAT_RGBA, samplingMode: Constants.TEXTURE_NEAREST_SAMPLINGMODE,
          generateMipMaps: false, generateDepthBuffer: false, generateStencilBuffer: false, label,
        });
        made.push(wrapper);
        return wrapper;
      };
      const picture = make("Pixel Art Picture");
      const remembered = memory ? make("Pixel Art Memory") : undefined, lined = outlined ? make("Pixel Art Outlined") : undefined;
      const small = made.length, float = Constants.TEXTURETYPE_FLOAT;
      const anchored = world ? { anchors: make("Pixel Art Anchors", float), lastAnchors: make("Pixel Art Last Anchors", float), objects: make("Pixel Art Objects", float) } : undefined;
      lease.commit(made.map((wrapper, index) => ({ handle: wrapper.texture!, bytes: index < small ? each : anchorBytes, category: "postprocess" as const })));
      return new PixelArtTargets(engine, lease, picture, remembered, lined, anchored);
    } catch (error) {
      for (const wrapper of made) wrapper.dispose();
      lease.release();
      throw error;
    }
  }

  /** Every target of the view, whichever it draws. */
  private wrappers(): RenderTargetWrapper[] {
    return [this.picture, this.memory, this.outlined, this.world?.anchors, this.world?.lastAnchors, this.world?.objects].filter((wrapper) => wrapper !== undefined);
  }

  textures(): InternalTexture[] {
    return this.wrappers().map((wrapper) => wrapper.texture!);
  }

  dispose(): void {
    for (const wrapper of this.wrappers()) wrapper.dispose();
    void releaseManagedRenderLeaseAfterDisposal(this.engine, this.lease);
  }
}

/** The first compile failure of a view's Pixel Art passes, for its readiness wait to report (`SceneEffectsGraph.compileFailure`). */
export type PixelArtCompileFailure = EffectCompileFailure;

function passWrapper(graph: FrameGraph, name: string, failure: EffectCompileFailure, fragmentShader: string, uniforms: string[], samplers: string[], defines?: string): EffectWrapper {
  registerPixelArtShaders();
  return new EffectWrapper({
    name, engine: graph.engine, useShaderStore: true, useAsPostProcess: true, fragmentShader, shaderLanguage: ShaderLanguage.GLSL,
    uniforms, samplers, defines, onError: failure.for(name),
  });
}

/**
 * The world's samples to game pixels (`PIXEL_ART_RESOLVE_SHADER`): a block of `grid.samples` by `grid.samples` of the
 * source becomes one pixel of the picture. It reads the scene's depth, which it names as a dependency so nothing
 * discards it first, and its own last picture, kept in a target of its own by a copy after the pass: one target read
 * then written with the same calls every frame, which a view that repeats its frames can still hold
 * (`settlesBetweenFrames`).
 */
export class FrameGraphPixelArtResolveTask extends FrameGraphPostProcessTask {
  /** The scene's depth at the source's size. */
  depthTexture!: FrameGraphTextureHandle;
  camera!: Camera;
  /** The anchors of a picture fixed to the world (`FrameGraphPixelArtAnchorTask`). */
  anchorTexture: FrameGraphTextureHandle | undefined;
  private readonly grid: PixelArtGrid;
  private readonly targets: PixelArtTargets;

  constructor(name: string, frameGraph: FrameGraph, grid: PixelArtGrid, failure: EffectCompileFailure, targets: PixelArtTargets, mode: PixelArtResolveMode = "final") {
    super(name, frameGraph, passWrapper(frameGraph, name, failure, PIXEL_ART_RESOLVE_SHADER,
      ["depthTolerance", "vote", "memory"], ["depthSampler", "historySampler", ...(targets.world ? ["anchorSampler"] : [])], pixelArtResolveDefines(grid.samples, mode, targets.world !== undefined)));
    this.grid = grid;
    this.targets = targets;
    this.sourceSamplingMode = Constants.TEXTURE_NEAREST_SAMPLINGMODE;
    this.depthTest = false;
  }

  override getClassName(): string { return "FrameGraphPixelArtResolveTask"; }

  override record(): FrameGraphRenderPass {
    if (this.sourceTexture === undefined || this.depthTexture === undefined || !this.camera)
      throw new Error(`FrameGraphPixelArtResolveTask "${this.name}": sourceTexture, depthTexture and camera are required`);
    const graph = this._frameGraph, textures = graph.textureManager;
    const { picture, memory } = this.targets;
    this.targetTexture = textures.importTexture(`${this.name} Picture`, picture.texture!);
    const history = memory ? textures.importTexture(`${this.name} Memory`, memory.texture!) : undefined;
    if (memory) settlesBetweenFrames(memory.texture!);
    const depth = this.depthTexture;
    const pass = super.record(true, (context) => {
      context.setTextureSamplingMode(depth, Constants.TEXTURE_NEAREST_SAMPLINGMODE);
      if (history !== undefined) context.setTextureSamplingMode(history, Constants.TEXTURE_NEAREST_SAMPLINGMODE);
    }, (context) => {
      const effect = this._postProcessDrawWrapper.effect!;
      context.bindTextureHandle(effect, "depthSampler", depth);
      if (history !== undefined) context.bindTextureHandle(effect, "historySampler", history);
      if (this.anchorTexture !== undefined) context.bindTextureHandle(effect, "anchorSampler", this.anchorTexture);
      this.bindTuning();
    });
    pass.addDependencies(history === undefined ? [depth] : [depth, history]);
    if (this.anchorTexture !== undefined) pass.addDependencies(this.anchorTexture);
    if (history !== undefined) {
      // The picture as this frame drew it, for the next frame's resolve to remember.
      const keep = graph.addRenderPass(`${this.name} Memory`);
      keep.addDependencies(this.outputTexture);
      keep.setRenderTarget(history);
      keep.setExecuteFunc((context) => {
        context.setTextureSamplingMode(this.outputTexture, Constants.TEXTURE_NEAREST_SAMPLINGMODE);
        context.copyTexture(this.outputTexture);
      });
    }
    return pass;
  }

  private bindTuning(): void {
    const effect = this._postProcessDrawWrapper.effect!, tuning = PIXEL_ART_RESOLVE_TUNING;
    bindPixelArtDepthTolerance(effect, this.camera, this.grid, this._frameGraph.engine.useReverseDepthBuffer);
    effect.setFloat4("vote", tuning.colorNear, tuning.colorFar, tuning.majorityLow, tuning.majorityHigh);
    const block = this.grid.samples * this.grid.samples;
    effect.setFloat4("memory", tuning.memoryColor, tuning.memorySurface * block, this.anchorTexture === undefined ? tuning.memoryGroup : tuning.worldMemoryGroup, tuning.nearer);
  }

}

/** How far apart in depth two samples of one surface may lie, for the passes that tell surfaces apart. */
export function bindPixelArtDepthTolerance(effect: Effect, camera: Camera, grid: PixelArtGrid, reverse: boolean): void {
  const tuning = PIXEL_ART_RESOLVE_TUNING;
  // A game pixel's size in depth: a share of the distance through a perspective lens, a share of the range through
  // an orthographic one, whose depth is linear.
  if (camera.mode === Camera.ORTHOGRAPHIC_CAMERA) {
    const tall = (camera.orthoTop ?? 1) - (camera.orthoBottom ?? -1);
    const range = Math.max(1e-6, camera.maxZ - camera.minZ);
    effect.setFloat4("depthTolerance", reverse ? 1 : 0, 0, tuning.surfaceDepth * Math.abs(tall) / grid.height / range, tuning.surfaceSlope);
  } else {
    effect.setFloat4("depthTolerance", reverse ? 1 : 0, tuning.surfaceDepth * 2 * Math.tan(camera.fov / 2) / grid.height, 1e-7, tuning.surfaceSlope);
  }
}

/**
 * Hard outlines over the resolved picture (`PIXEL_ART_OUTLINE_SHADER`). The objects come from the view's outline
 * masks, drawn at the world's sample size by `masks` (its strict and through groups; it composes nothing itself), read
 * at the sample each game pixel's color came from.
 */
export class FrameGraphPixelArtOutlineTask extends FrameGraphPostProcessTask {
  depthTexture!: FrameGraphTextureHandle;
  camera!: Camera;
  readonly masks: FrameGraphSharedOutlineTask;
  /** As the resolve's. */
  anchorTexture: FrameGraphTextureHandle | undefined;
  private readonly targets: PixelArtTargets;
  private readonly inverseProjection = Matrix.Identity();

  constructor(name: string, frameGraph: FrameGraph, grid: PixelArtGrid, failure: EffectCompileFailure, targets: PixelArtTargets, masks: FrameGraphSharedOutlineTask) {
    super(name, frameGraph, passWrapper(frameGraph, name, failure, PIXEL_ART_OUTLINE_SHADER,
      ["tableSize", "maximumWidth", "activeGroups", "reverseDepth", "distanceFadeEnabled", "inverseProjection", "depthRange"],
      ["depthSampler", "strictMask", "strictStyle", "throughMask", "throughStyle", ...(targets.world ? ["anchorSampler"] : [])],
      `#define PIXEL_ART_SAMPLES ${grid.samples}\n${targets.world ? "#define PIXEL_ART_WORLD\n" : ""}`));
    this.targets = targets;
    this.masks = masks;
    this.sourceSamplingMode = Constants.TEXTURE_NEAREST_SAMPLINGMODE;
    this.depthTest = false;
  }

  override getClassName(): string { return "FrameGraphPixelArtOutlineTask"; }

  override record(): FrameGraphRenderPass {
    if (this.sourceTexture === undefined || this.depthTexture === undefined || !this.camera)
      throw new Error(`FrameGraphPixelArtOutlineTask "${this.name}": sourceTexture, depthTexture and camera are required`);
    const lined = this.targets.outlined;
    if (!lined) throw new Error(`FrameGraphPixelArtOutlineTask "${this.name}": the view's targets hold no outlined picture`);
    this.targetTexture = this._frameGraph.textureManager.importTexture(`${this.name} Picture`, lined.texture!);
    const depth = this.depthTexture;
    const pass = super.record(true, (context) => {
      context.setTextureSamplingMode(depth, Constants.TEXTURE_NEAREST_SAMPLINGMODE);
      this.masks.setStrokeSampling(context);
    }, (context: FrameGraphRenderContext) => {
      const effect = this._postProcessDrawWrapper.effect!;
      // The masks' task binds each group's mask and style table, which groups draw this frame and the table's size.
      this.masks.bindStroke(context, effect);
      context.bindTextureHandle(effect, "depthSampler", depth);
      if (this.anchorTexture !== undefined) context.bindTextureHandle(effect, "anchorSampler", this.anchorTexture);
      // As the world's passes projected it this frame: the masks and the depth are theirs.
      this.camera.getProjectionMatrix().invertToRef(this.inverseProjection);
      effect.setMatrix("inverseProjection", this.inverseProjection);
    });
    pass.addDependencies([depth, ...this.masks.strokeTextures]);
    if (this.anchorTexture !== undefined) pass.addDependencies(this.anchorTexture);
    return pass;
  }
}

/**
 * The picture onto the view's output (`PIXEL_ART_PRESENT_SHADER`): every game pixel as `grid.pixel` by `grid.pixel`
 * output pixels, from the output's top left corner. It writes every pixel of its target, alpha 1.
 */
export class FrameGraphPixelArtPresentTask extends FrameGraphPostProcessTask {
  private readonly grid: PixelArtGrid;

  constructor(name: string, frameGraph: FrameGraph, grid: PixelArtGrid, failure: EffectCompileFailure) {
    super(name, frameGraph, passWrapper(frameGraph, name, failure, PIXEL_ART_PRESENT_SHADER, ["grid"], []));
    this.grid = grid;
    this.sourceSamplingMode = Constants.TEXTURE_NEAREST_SAMPLINGMODE;
    // The output may hold depth another pass left: the picture covers every pixel of it.
    this.depthTest = false;
  }

  override getClassName(): string { return "FrameGraphPixelArtPresentTask"; }

  override record(): FrameGraphRenderPass {
    return super.record(true, undefined, () => {
      this._postProcessDrawWrapper.effect!.setFloat4("grid", this.grid.width, this.grid.height, this.grid.pixel, this._outputHeight);
    });
  }
}
