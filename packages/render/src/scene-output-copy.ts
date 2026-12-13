import { Constants } from "@babylonjs/core/Engines/constants";
import type { FrameGraph } from "@babylonjs/core/FrameGraph/frameGraph";
import type { FrameGraphRenderContext } from "@babylonjs/core/FrameGraph/frameGraphRenderContext";
import { FrameGraphCopyToBackbufferColorTask } from "@babylonjs/core/FrameGraph/Tasks/Texture/copyToBackbufferColorTask";
import { backbufferColorTextureHandle, type FrameGraphTextureHandle } from "@babylonjs/core/FrameGraph/frameGraphTypes";
import type { Scene } from "@babylonjs/core/scene";
import { sceneOutputNearest } from "./scene-output-scale";

/**
 * Copies the source over the whole backbuffer with Babylon's copy, sampling nearest-neighbour while the Scene's output
 * asks for it (`sceneOutputNearest`: Native Resolution Scene Layers enlarging the world by a whole multiple, so every
 * world pixel lands on the same square of backbuffer pixels, as CSS `image-rendering: pixelated` showed it). The source's
 * own sampling mode is put back after the copy, so any other reader of a pooled texture is unaffected. Otherwise it
 * is `FrameGraphCopyToBackbufferColorTask` exactly.
 */
export class SceneOutputCopyTask extends FrameGraphCopyToBackbufferColorTask {
  private readonly scene: Scene;

  constructor(name: string, frameGraph: FrameGraph, scene: Scene) {
    super(name, frameGraph);
    this.scene = scene;
  }

  override record(): void {
    if (this.sourceTexture === undefined) {
      throw new Error(`FrameGraphCopyToBackbufferColorTask "${this.name}": sourceTexture is required`);
    }
    const source = this.sourceTexture;
    const pass = this._frameGraph.addRenderPass(this.name);
    pass.addDependencies(source);
    pass.setRenderTarget(backbufferColorTextureHandle);
    pass.setExecuteFunc((context) => {
      if (context.isBackbuffer(source)) return;
      if (!sceneOutputNearest(this.scene)) {
        context.copyTexture(source);
        return;
      }
      copyNearest(context, source, this._frameGraph);
    });
    const passDisabled = this._frameGraph.addRenderPass(this.name + "_disabled", true);
    passDisabled.setRenderTarget(backbufferColorTextureHandle);
    passDisabled.setExecuteFunc(() => {});
  }
}

function copyNearest(context: FrameGraphRenderContext, source: FrameGraphTextureHandle, frameGraph: FrameGraph): void {
  const previous = frameGraph.textureManager.getTextureFromHandle(source)?.samplingMode;
  context.setTextureSamplingMode(source, Constants.TEXTURE_NEAREST_SAMPLINGMODE);
  try {
    context.copyTexture(source);
  } finally {
    if (previous !== undefined) context.setTextureSamplingMode(source, previous);
  }
}
