import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import type { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import type { ObjectRenderer } from "@babylonjs/core/Rendering/objectRenderer";
import { gpuDebugOff } from "./render-settings";

type WebGlEngine = AbstractEngine & { _gl?: WebGL2RenderingContext };

/**
 * Has `renderer`, the one that draws `texture`, discard the target's depth buffer once its draws end, while the target
 * is still bound, so a tile-based GPU never stores it: only for a depth buffer nothing samples and every draw clears
 * first, as a Mirror's, planar water's and a Fast capture's.
 */
export function discardDepthAfterDraws(renderer: ObjectRenderer, texture: RenderTargetTexture): void {
  renderer.onAfterRenderingManagerRenderObservable.add(() => {
    const target = texture.renderTarget, scene = texture.getScene(), engine = scene?.getEngine() as WebGlEngine | undefined, gl = engine?._gl;
    if (!target?._generateDepthBuffer || engine?._currentRenderTarget !== target || typeof gl?.invalidateFramebuffer !== "function") return;
    if (gpuDebugOff(scene!, "targetdepth")) return;
    gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.DEPTH_ATTACHMENT]);
  });
}
