import { FrameGraphTask } from "@babylonjs/core/FrameGraph/frameGraphTask";
import type { FrameGraph } from "@babylonjs/core/FrameGraph/frameGraph";
import { backbufferColorTextureHandle, type FrameGraphTextureHandle } from "@babylonjs/core/FrameGraph/frameGraphTypes";
import type { FrameGraphObjectRendererTask } from "@babylonjs/core/FrameGraph/Tasks/Rendering/objectRendererTask";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import type { RenderTargetWrapper } from "@babylonjs/core/Engines/renderTargetWrapper";
import type { SceneEffectsPlan } from "./scene-effects";
import type { TargetArea } from "./planar-mirror";

/**
 * A view whose picture stands in for part of the view that shows it, pixel for pixel (what a Portal shows). It draws at
 * that view's size and samples, in the same colour, and leaves to it every stage that must run once over the whole
 * picture. One prepared graph draws any number of such views in a frame, each with the camera, objects, area and target
 * its owner sets before it.
 */
export interface SeamlessView {
  /** The target the next draw's picture goes into, of the view's size and colour type. */
  target(): RenderTargetWrapper | null;
  /** The part of the picture anything reads, in pixels: nothing else is shaded or stored. Null for all of it. */
  area(): TargetArea | null;
  /**
   * The camera's near plane is the far portal's: its sun maps fit by the ordinary projection (`true`, around their
   * draws), as the showing view's own would once it is there.
   */
  fitsShadows(fitting: boolean): void;
}

/**
 * The effects a seamless view draws: those of the place it shows (ambient occlusion, reflections, volumetrics,
 * Screen-Space Shadows), in the scene's own colour. The showing view encodes for display, glows, grades, antialiases
 * and upscales once, over everything. Null when nothing is left.
 */
export function planForSeamlessView(plan: SceneEffectsPlan | null): SceneEffectsPlan | null {
  if (!plan) return null;
  const next: SceneEffectsPlan = { ...plan, bloom: null, imageProcessing: null, fxaa: false, upscale: null };
  delete next.pixelArt;
  return next.ambientOcclusion || next.reflections || next.volumetricLighting || next.screenShadows ? next : null;
}

type GlEngine = AbstractEngine & { _gl?: WebGL2RenderingContext; _currentFramebuffer?: WebGLFramebuffer | null };
type GlTarget = RenderTargetWrapper & { _framebuffer?: WebGLFramebuffer | null };

/** Shades only `view`'s area in `task`'s draws, and resolves only it: from after the pass's clear to its end. */
export function drawOnlySeamlessArea(task: FrameGraphObjectRendererTask, view: SeamlessView, engine: AbstractEngine): void {
  let cut = false;
  task.objectRenderer.onBeforeRenderingManagerRenderObservable.add(() => {
    const area = view.area();
    if (!area) return;
    cut = true;
    engine.enableScissor(area.x, area.y, area.width, area.height);
  });
  task.onAfterTaskExecute.add(() => {
    if (cut) engine.disableScissor();
    cut = false;
  });
}

/** Stores a seamless view's picture in its target: the area alone, copied texel for texel. */
export class SeamlessOutputTask extends FrameGraphTask {
  sourceTexture: FrameGraphTextureHandle | undefined;
  private readonly view: SeamlessView;
  private framebuffer: WebGLFramebuffer | null = null;
  private attached: unknown = null;

  constructor(name: string, frameGraph: FrameGraph, view: SeamlessView) {
    super(name, frameGraph);
    this.view = view;
  }

  override getClassName(): string {
    return "HapticSeamlessOutputTask";
  }

  override record(): void {
    if (this.sourceTexture === undefined) throw new Error(`${this.name}: sourceTexture is required`);
    const source = this.sourceTexture;
    // A render pass, so the source stays alive until it; nothing is drawn into the target it names.
    const pass = this._frameGraph.addRenderPass(this.name);
    pass.addDependencies(source);
    pass.setRenderTarget(backbufferColorTextureHandle);
    pass.setExecuteFunc(() => this.store(source));
    const disabled = this._frameGraph.addRenderPass(`${this.name}_disabled`, true);
    disabled.setRenderTarget(backbufferColorTextureHandle);
    disabled.setExecuteFunc(() => {});
  }

  private store(source: FrameGraphTextureHandle): void {
    const engine = this._frameGraph.engine as GlEngine;
    const gl = engine._gl;
    const texture = this._frameGraph.textureManager.getTextureFromHandle(source);
    const target = this.view.target() as GlTarget | null;
    const native = texture?._hardwareTexture?.underlyingResource as WebGLTexture | null | undefined;
    if (!gl || !texture || !native || !target?._framebuffer) return;
    this.framebuffer ??= gl.createFramebuffer();
    const { x, y, width, height } = this.view.area() ?? { x: 0, y: 0, width: texture.width, height: texture.height };
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.framebuffer);
    if (this.attached !== native) {
      this.attached = native;
      gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, native, 0);
    }
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, target._framebuffer);
    gl.blitFramebuffer(x, y, x + width, y + height, x, y, x + width, y + height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    // Babylon tracks the bound framebuffer itself: put back what it believes is bound.
    gl.bindFramebuffer(gl.FRAMEBUFFER, engine._currentFramebuffer ?? null);
  }

  override dispose(): void {
    const gl = (this._frameGraph.engine as GlEngine)._gl;
    if (gl && this.framebuffer) gl.deleteFramebuffer(this.framebuffer);
    this.framebuffer = null;
    this.attached = null;
    super.dispose();
  }
}
