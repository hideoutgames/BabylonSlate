import { Camera } from "@babylonjs/core/Cameras/camera";
import { Constants } from "@babylonjs/core/Engines/constants";
import type { RenderTargetWrapper } from "@babylonjs/core/Engines/renderTargetWrapper";
import type { FrameGraph } from "@babylonjs/core/FrameGraph/frameGraph";
import type { FrameGraphRenderContext } from "@babylonjs/core/FrameGraph/frameGraphRenderContext";
import type { FrameGraphTextureHandle } from "@babylonjs/core/FrameGraph/frameGraphTypes";
import type { FrameGraphRenderPass } from "@babylonjs/core/FrameGraph/Passes/renderPass";
import { FrameGraphPostProcessTask } from "@babylonjs/core/FrameGraph/Tasks/PostProcesses/postProcessTask";
import { EffectWrapper } from "@babylonjs/core/Materials/effectRenderer";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import type { PixelArtGrid } from "@haptic/core";
import { EffectCompileFailure } from "./effect-compile-failure";
import { beginManagedRenderAllocation, releaseManagedRenderLeaseAfterDisposal, type ManagedRenderLease } from "./managed-render-resources";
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

/** A game-sized RGBA8 target the tasks own outside the graph's pool: the graph reuses a pooled texture between frames. */
type OwnedTarget = { wrapper: RenderTargetWrapper; lease: ManagedRenderLease };

function ownedTarget(graph: FrameGraph, label: string, width: number, height: number): OwnedTarget {
  const engine = graph.engine;
  const bytes = renderTargetAllocationBytes({ width, height, format: Constants.TEXTUREFORMAT_RGBA, type: Constants.TEXTURETYPE_UNSIGNED_BYTE });
  const lease = beginManagedRenderAllocation(engine, bytes);
  if (!lease) throw new Error("Pixel Art targets exceed the shared rendering budget.");
  let wrapper: RenderTargetWrapper | undefined;
  try {
    wrapper = engine.createRenderTargetTexture({ width, height }, {
      type: Constants.TEXTURETYPE_UNSIGNED_BYTE, format: Constants.TEXTUREFORMAT_RGBA, samplingMode: Constants.TEXTURE_NEAREST_SAMPLINGMODE,
      generateMipMaps: false, generateDepthBuffer: false, generateStencilBuffer: false, label,
    });
    lease.commit([{ handle: wrapper.texture!, bytes, category: "postprocess" }]);
    return { wrapper, lease };
  } catch (error) {
    wrapper?.dispose();
    lease.release();
    throw error;
  }
}

function releaseOwnedTarget(graph: FrameGraph, target: OwnedTarget | undefined): void {
  if (!target) return;
  target.wrapper.dispose();
  void releaseManagedRenderLeaseAfterDisposal(graph.engine, target.lease);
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
  private readonly grid: PixelArtGrid;
  private readonly mode: PixelArtResolveMode;
  private picture: OwnedTarget | undefined;
  private history: OwnedTarget | undefined;

  constructor(name: string, frameGraph: FrameGraph, grid: PixelArtGrid, failure: EffectCompileFailure, mode: PixelArtResolveMode = "final") {
    super(name, frameGraph, passWrapper(frameGraph, name, failure, PIXEL_ART_RESOLVE_SHADER,
      ["depthTolerance", "vote", "memory"], ["depthSampler", "historySampler"], pixelArtResolveDefines(grid.samples, mode)));
    this.grid = grid;
    this.mode = mode;
    this.sourceSamplingMode = Constants.TEXTURE_NEAREST_SAMPLINGMODE;
    this.depthTest = false;
  }

  override getClassName(): string { return "FrameGraphPixelArtResolveTask"; }

  override record(): FrameGraphRenderPass {
    if (this.sourceTexture === undefined || this.depthTexture === undefined || !this.camera)
      throw new Error(`FrameGraphPixelArtResolveTask "${this.name}": sourceTexture, depthTexture and camera are required`);
    const graph = this._frameGraph, textures = graph.textureManager;
    const { width, height } = this.grid;
    this.picture ??= ownedTarget(graph, "Pixel Art Picture", width, height);
    const voted = this.mode === "final";
    if (voted) this.history ??= ownedTarget(graph, "Pixel Art Memory", width, height);
    this.targetTexture = textures.importTexture(`${this.name} Picture`, this.picture.wrapper.texture!);
    const history = this.history ? textures.importTexture(`${this.name} Memory`, this.history.wrapper.texture!) : undefined;
    if (this.history) settlesBetweenFrames(this.history.wrapper.texture!);
    const depth = this.depthTexture;
    const pass = super.record(true, (context) => {
      context.setTextureSamplingMode(depth, Constants.TEXTURE_NEAREST_SAMPLINGMODE);
      if (history !== undefined) context.setTextureSamplingMode(history, Constants.TEXTURE_NEAREST_SAMPLINGMODE);
    }, (context) => {
      const effect = this._postProcessDrawWrapper.effect!;
      context.bindTextureHandle(effect, "depthSampler", depth);
      if (history !== undefined) context.bindTextureHandle(effect, "historySampler", history);
      this.bindTuning();
    });
    pass.addDependencies(history === undefined ? [depth] : [depth, history]);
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
    const effect = this._postProcessDrawWrapper.effect!, camera = this.camera, tuning = PIXEL_ART_RESOLVE_TUNING;
    const reverse = this._frameGraph.engine.useReverseDepthBuffer;
    // A game pixel's size in depth: a share of the distance through a perspective lens, a share of the range through
    // an orthographic one, whose depth is linear.
    if (camera.mode === Camera.ORTHOGRAPHIC_CAMERA) {
      const tall = (camera.orthoTop ?? 1) - (camera.orthoBottom ?? -1);
      const range = Math.max(1e-6, camera.maxZ - camera.minZ);
      effect.setFloat4("depthTolerance", reverse ? 1 : 0, 0, tuning.surfaceDepth * Math.abs(tall) / this.grid.height / range, tuning.surfaceSlope);
    } else {
      effect.setFloat4("depthTolerance", reverse ? 1 : 0, tuning.surfaceDepth * 2 * Math.tan(camera.fov / 2) / this.grid.height, 1e-7, tuning.surfaceSlope);
    }
    effect.setFloat4("vote", tuning.colorNear, tuning.colorFar, tuning.majorityLow, tuning.majorityHigh);
    const block = this.grid.samples * this.grid.samples;
    effect.setFloat4("memory", tuning.memoryColor, tuning.memorySurface * block, tuning.memoryGroup, tuning.nearer);
  }

  override dispose(): void {
    releaseOwnedTarget(this._frameGraph, this.picture);
    releaseOwnedTarget(this._frameGraph, this.history);
    this.picture = this.history = undefined;
    super.dispose();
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
  private readonly grid: PixelArtGrid;
  private lined: OwnedTarget | undefined;
  private readonly inverseProjection = Matrix.Identity();

  constructor(name: string, frameGraph: FrameGraph, grid: PixelArtGrid, failure: EffectCompileFailure, masks: FrameGraphSharedOutlineTask) {
    super(name, frameGraph, passWrapper(frameGraph, name, failure, PIXEL_ART_OUTLINE_SHADER,
      ["tableSize", "activeGroups", "reverseDepth", "distanceFadeEnabled", "inverseProjection"],
      ["depthSampler", "strictMask", "strictStyle", "throughMask", "throughStyle"], `#define PIXEL_ART_SAMPLES ${grid.samples}\n`));
    this.grid = grid;
    this.masks = masks;
    this.sourceSamplingMode = Constants.TEXTURE_NEAREST_SAMPLINGMODE;
    this.depthTest = false;
  }

  override getClassName(): string { return "FrameGraphPixelArtOutlineTask"; }

  override record(): FrameGraphRenderPass {
    if (this.sourceTexture === undefined || this.depthTexture === undefined || !this.camera)
      throw new Error(`FrameGraphPixelArtOutlineTask "${this.name}": sourceTexture, depthTexture and camera are required`);
    const graph = this._frameGraph;
    this.lined ??= ownedTarget(graph, "Pixel Art Outlined", this.grid.width, this.grid.height);
    this.targetTexture = graph.textureManager.importTexture(`${this.name} Picture`, this.lined.wrapper.texture!);
    const depth = this.depthTexture;
    const pass = super.record(true, (context) => {
      context.setTextureSamplingMode(depth, Constants.TEXTURE_NEAREST_SAMPLINGMODE);
      this.masks.setStrokeSampling(context);
    }, (context: FrameGraphRenderContext) => {
      const effect = this._postProcessDrawWrapper.effect!;
      // The masks' task binds each group's mask and style table, which groups draw this frame and the table's size.
      this.masks.bindStroke(context, effect);
      context.bindTextureHandle(effect, "depthSampler", depth);
      // As the world's passes projected it this frame: the masks and the depth are theirs.
      this.camera.getProjectionMatrix().invertToRef(this.inverseProjection);
      effect.setMatrix("inverseProjection", this.inverseProjection);
    });
    pass.addDependencies([depth, ...this.masks.strokeTextures]);
    return pass;
  }

  override dispose(): void {
    releaseOwnedTarget(this._frameGraph, this.lined);
    this.lined = undefined;
    super.dispose();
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
