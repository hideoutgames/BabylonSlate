import { Constants } from "@babylonjs/core/Engines/constants";
import type { FrameGraph } from "@babylonjs/core/FrameGraph/frameGraph";
import type { FrameGraphRenderContext } from "@babylonjs/core/FrameGraph/frameGraphRenderContext";
import { FrameGraphCopyToBackbufferColorTask } from "@babylonjs/core/FrameGraph/Tasks/Texture/copyToBackbufferColorTask";
import { backbufferColorTextureHandle, type FrameGraphTextureHandle } from "@babylonjs/core/FrameGraph/frameGraphTypes";
import { ShaderStore } from "@babylonjs/core/Engines/shaderStore";
import { EffectWrapper } from "@babylonjs/core/Materials/effectRenderer";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import type { Scene } from "@babylonjs/core/scene";
import "@babylonjs/core/Shaders/postprocess.vertex";
import { sceneOutputNearest, sceneOutputScale } from "./scene-output-scale";

const ENLARGE_SHADER = "hapticEnlarge";

/**
 * A Catmull-Rom enlargement in five bilinear reads (the four corners, whose weights are tiny, left out and the rest
 * scaled to one): edges a bilinear copy blurs stay crisp, for one pass at the screen's size.
 */
ShaderStore.ShadersStore[`${ENLARGE_SHADER}PixelShader`] = `
varying vec2 vUV;
uniform sampler2D textureSampler;
void main(void) {
  vec2 size = vec2(textureSize(textureSampler, 0));
  vec2 at = vUV * size;
  vec2 middle = floor(at - 0.5) + 0.5;
  vec2 f = at - middle;
  vec2 before = f * (f * (1.0 - 0.5 * f) - 0.5);
  vec2 after = f * f * (0.5 * f - 0.5);
  vec2 second = f * (0.5 + f * (2.0 - 1.5 * f));
  vec2 inner = 1.0 - before - after;
  vec2 centre = (middle + second / inner) / size;
  vec2 low = (middle - 1.0) / size;
  vec2 high = (middle + 2.0) / size;
  vec4 weights = vec4(inner.x * before.y, before.x * inner.y, after.x * inner.y, inner.x * after.y);
  vec4 sum = texture2D(textureSampler, centre) * (inner.x * inner.y)
    + texture2D(textureSampler, vec2(centre.x, low.y)) * weights.x
    + texture2D(textureSampler, vec2(low.x, centre.y)) * weights.y
    + texture2D(textureSampler, vec2(high.x, centre.y)) * weights.z
    + texture2D(textureSampler, vec2(centre.x, high.y)) * weights.w;
  gl_FragColor = clamp(sum / (inner.x * inner.y + dot(weights, vec4(1.0))), 0.0, 1.0);
}
`;

/**
 * Copies the source over the whole backbuffer. A world drawn below its size is enlarged with `ENLARGE_SHADER`, or
 * nearest-neighbour while the Scene's output asks for it (`sceneOutputNearest`: Native Resolution Scene Layers enlarging
 * the world by a whole multiple, so every world pixel lands on the same square of backbuffer pixels, as CSS
 * `image-rendering: pixelated` showed it). The source's own sampling mode is put back after the copy, so any other reader
 * of a pooled texture is unaffected. At the backbuffer's own size it is `FrameGraphCopyToBackbufferColorTask` exactly.
 */
export class SceneOutputCopyTask extends FrameGraphCopyToBackbufferColorTask {
  private readonly scene: Scene;
  private enlarge: EffectWrapper | null = null;

  constructor(name: string, frameGraph: FrameGraph, scene: Scene) {
    super(name, frameGraph);
    this.scene = scene;
  }

  private enlarges(): boolean {
    return sceneOutputScale(this.scene) < 1 && !sceneOutputNearest(this.scene);
  }

  private enlargement(): EffectWrapper {
    return this.enlarge ??= new EffectWrapper({
      name: ENLARGE_SHADER, engine: this.scene.getEngine(), useShaderStore: true, useAsPostProcess: true,
      fragmentShader: ENLARGE_SHADER, shaderLanguage: ShaderLanguage.GLSL, uniforms: ["scale"], samplers: ["textureSampler"],
    });
  }

  override isReady(): boolean {
    return super.isReady() && (!this.enlarges() || this.enlargement().isReady());
  }

  override dispose(): void {
    this.enlarge?.dispose();
    this.enlarge = null;
    super.dispose();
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
      if (sceneOutputNearest(this.scene)) {
        copySampled(context, source, this._frameGraph, Constants.TEXTURE_NEAREST_SAMPLINGMODE, () => context.copyTexture(source));
        return;
      }
      const enlarge = this.enlarges() ? this.enlargement() : null;
      if (!enlarge?.isReady()) {
        context.copyTexture(source);
        return;
      }
      copySampled(context, source, this._frameGraph, Constants.TEXTURE_BILINEAR_SAMPLINGMODE, () => context.applyFullScreenEffect(enlarge.drawWrapper, () => {
        context.bindTextureHandle(enlarge.effect, "textureSampler", source);
        enlarge.bind();
      }));
    });
    const passDisabled = this._frameGraph.addRenderPass(this.name + "_disabled", true);
    passDisabled.setRenderTarget(backbufferColorTextureHandle);
    passDisabled.setExecuteFunc(() => {});
  }
}

function copySampled(context: FrameGraphRenderContext, source: FrameGraphTextureHandle, frameGraph: FrameGraph, sampling: number, draw: () => void): void {
  const previous = frameGraph.textureManager.getTextureFromHandle(source)?.samplingMode;
  context.setTextureSamplingMode(source, sampling);
  try {
    draw();
  } finally {
    if (previous !== undefined) context.setTextureSamplingMode(source, previous);
  }
}
