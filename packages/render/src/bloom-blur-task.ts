import { Constants } from "@babylonjs/core/Engines/constants";
import type { Effect } from "@babylonjs/core/Materials/effect";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { ShaderStore } from "@babylonjs/core/Engines/shaderStore";
import { EffectWrapper } from "@babylonjs/core/Materials/effectRenderer";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { ToGammaSpace, ToLinearSpace } from "@babylonjs/core/Maths/math.constants";
import { Vector2 } from "@babylonjs/core/Maths/math.vector";
import { FrameGraphPostProcessTask } from "@babylonjs/core/FrameGraph/Tasks/PostProcesses/postProcessTask";
import "@babylonjs/core/Shaders/ShadersInclude/helperFunctions";
import "@babylonjs/core/Shaders/postprocess.vertex";
import type { FrameGraph } from "@babylonjs/core/FrameGraph/frameGraph";
import type { FrameGraphRenderContext } from "@babylonjs/core/FrameGraph/frameGraphRenderContext";
import { FrameGraphTask } from "@babylonjs/core/FrameGraph/frameGraphTask";
import type { FrameGraphTextureCreationOptions, FrameGraphTextureHandle } from "@babylonjs/core/FrameGraph/frameGraphTypes";
import { FrameGraphBlurTask } from "@babylonjs/core/FrameGraph/Tasks/PostProcesses/blurTask";
import { FrameGraphExtractHighlightsTask } from "@babylonjs/core/FrameGraph/Tasks/PostProcesses/extractHighlightsTask";
import { ThinBlurPostProcess } from "@babylonjs/core/PostProcesses/thinBlurPostProcess";
import { ThinExtractHighlightsPostProcess } from "@babylonjs/core/PostProcesses/thinExtractHighlightsPostProcess";
import { postProcessCover, type FullTargetTask } from "./full-target-clear";
import { readSceneColorGlsl } from "./scene-color-limit";

export interface BloomBlurSettings {
  /** Only a pixel brighter than this linear luminance adds bloom: white, at 1, adds none at a threshold of 1. */
  threshold: number;
  /** Blur kernel relative to the source size; the blurs run at `kernel · scale` texels of their own targets. */
  kernel: number;
  /** The blur targets' size as a fraction of the source's. */
  scale: number;
  /** Linear HDR input: the blur targets are packed 11-11-10-bit float (half-float, float, then bytes, where the device cannot render those). */
  hdr: boolean;
  /** Comparisons only (`gpudebug packedbloom off`): half-float targets where the packed format would do. */
  halfFloat?: boolean;
  /**
   * The volumetric march's result over the source, whose fog a later pass applies: the highlights are taken from the
   * fogged colour. `runs` false leaves `texture` unread (an idle march writes nothing).
   */
  fog?: { texture: FrameGraphTextureHandle; runs: () => boolean };
}

/** The highlight extract's source: infinity of either sign, or what is no number, would fill the whole blur. */
const READ_SOURCE = `gl_FragColor.rgb = ${readSceneColorGlsl("gl_FragColor.rgb")};`;
/** What is brighter than the threshold, chosen rather than multiplied by 0 or 1. */
const TAKE_HIGHLIGHT = "gl_FragColor.rgb = luma > threshold ? gl_FragColor.rgb : vec3(0.0);";
// Babylon's `extractHighlights.fragment`, strict at the threshold as the pinned patch makes it, over what `READ_SOURCE`
// lets through. Babylon stores its own only where the name is free.
ShaderStore.ShadersStore["extractHighlightsPixelShader"] = `#include<helperFunctions>
varying vec2 vUV;
uniform sampler2D textureSampler;
uniform float threshold;
uniform float exposure;
void main(void) {
  gl_FragColor = texture2D(textureSampler, vUV);
  ${READ_SOURCE}
  float luma = dot(LuminanceEncodeApprox, gl_FragColor.rgb * exposure);
  ${TAKE_HIGHLIGHT}
}
`;
const FOGGED_HIGHLIGHTS_SHADER = "hapticFoggedHighlights";
// Babylon's `extractHighlights.fragment` over the fogged colour, strict at the threshold as the pinned patch makes it. A
// plain filtered read of the fog, where the picture's own takes four depth-weighted taps: this is a reduced-size source
// that two blurs then spread.
ShaderStore.ShadersStore[`${FOGGED_HIGHLIGHTS_SHADER}PixelShader`] = `#include<helperFunctions>
varying vec2 vUV;
uniform sampler2D textureSampler;
uniform sampler2D fogSampler;
uniform float fogActive;
uniform float threshold;
void main(void) {
  gl_FragColor = texture2D(textureSampler, vUV);
  if (fogActive > 0.5) {
    vec4 fog = textureLod(fogSampler, vUV, 0.0);
    gl_FragColor.rgb = gl_FragColor.rgb * fog.a + fog.rgb;
  }
  ${READ_SOURCE}
  float luma = dot(LuminanceEncodeApprox, gl_FragColor.rgb);
  ${TAKE_HIGHLIGHT}
}
`;

class ThinFoggedHighlightsPostProcess extends EffectWrapper {
  private readonly threshold: number;
  private readonly runs: () => boolean;
  constructor(name: string, engine: AbstractEngine, threshold: number, runs: () => boolean) {
    super({
      name, engine, useShaderStore: true, useAsPostProcess: true, fragmentShader: FOGGED_HIGHLIGHTS_SHADER,
      shaderLanguage: ShaderLanguage.GLSL, uniforms: ["threshold", "fogActive"], samplers: ["fogSampler"],
    });
    this.threshold = threshold;
    this.runs = runs;
  }
  override bind(noDefaultBindings = false): void {
    super.bind(noDefaultBindings);
    // As `ThinExtractHighlightsPostProcess` binds it.
    this.effect.setFloat("threshold", Math.pow(this.threshold, ToGammaSpace));
    this.effect.setFloat("fogActive", this.runs() ? 1 : 0);
  }
}

/**
 * Bloom's highlights, blurred: the downscale (highlight extraction), blur X and blur Y stages of Babylon's
 * `FrameGraphBloomTask`, with its thin post processes, parameters and targets (`bloom.scale` of the source's size, of
 * one texture type for all three), but without its merge, and under fog from the fogged colour (`BloomBlurSettings.fog`). `outputTexture` holds the blurred highlights for the stage that
 * adds them to the image (`FrameGraphDisplayColorTask`), so the merge needs no full-size pass and target of its own.
 *
 * Each blur compiles once, at its final kernel: constructed at it rather than at Babylon's default kernel first.
 */
export class FrameGraphBloomBlurTask extends FrameGraphTask implements FullTargetTask {
  sourceTexture: FrameGraphTextureHandle | undefined;
  /** The blur Y target: the blurred highlights at `scale` of the source's size. */
  readonly outputTexture: FrameGraphTextureHandle;
  readonly scale: number;
  private readonly downscale: FrameGraphPostProcessTask;
  private readonly fog: BloomBlurSettings["fog"];
  private readonly blurX: FrameGraphBlurTask;
  private readonly blurY: FrameGraphBlurTask;
  private readonly textureType: number;
  private readonly textureFormat: number;

  constructor(name: string, frameGraph: FrameGraph, settings: BloomBlurSettings) {
    super(name, frameGraph);
    const engine = frameGraph.engine;
    this.scale = settings.scale;
    // The highlights are positive colour without alpha: the packed float format holds them in half a half-float
    // target's bytes. Then Babylon's bloom task's choice of its pipeline texture type.
    const caps = engine.getCaps();
    const packed = settings.hdr && !settings.halfFloat && caps.rg11b10ufColorRenderable === true;
    this.textureFormat = packed ? Constants.TEXTUREFORMAT_RGB : Constants.TEXTUREFORMAT_RGBA;
    this.textureType = !settings.hdr ? Constants.TEXTURETYPE_UNSIGNED_BYTE
      : packed ? Constants.TEXTURETYPE_UNSIGNED_INT_10F_11F_11F_REV : caps.textureHalfFloatRender ? Constants.TEXTURETYPE_HALF_FLOAT
        : caps.textureFloatRender ? Constants.TEXTURETYPE_FLOAT : Constants.TEXTURETYPE_UNSIGNED_BYTE;
    this.fog = settings.fog;
    const kernel = settings.kernel * settings.scale;
    // Both extracts encode the threshold as Display Space encodes its colour: a linear colour is compared with the number
    // itself.
    const threshold = settings.hdr ? Math.pow(settings.threshold, ToLinearSpace) : settings.threshold;
    if (settings.fog) {
      this.downscale = new FrameGraphPostProcessTask(`${name} Downscale`, frameGraph,
        new ThinFoggedHighlightsPostProcess(`${name}_downscale`, engine, threshold, settings.fog.runs));
    } else {
      const extract = new ThinExtractHighlightsPostProcess(`${name}_downscale`, engine);
      extract.threshold = threshold;
      this.downscale = new FrameGraphExtractHighlightsTask(`${name} Downscale`, frameGraph, extract);
    }
    this.blurX = new FrameGraphBlurTask(`${name} Blur X`, frameGraph,
      new ThinBlurPostProcess(`${name}_blurX`, engine, new Vector2(1, 0), kernel));
    this.blurY = new FrameGraphBlurTask(`${name} Blur Y`, frameGraph,
      new ThinBlurPostProcess(`${name}_blurY`, engine, new Vector2(0, 1), kernel));
    this.outputTexture = frameGraph.textureManager.createDanglingHandle();
  }

  /** The three stages, in draw order. */
  get stages(): readonly [FrameGraphPostProcessTask, FrameGraphBlurTask, FrameGraphBlurTask] {
    return [this.downscale, this.blurX, this.blurY];
  }

  /** The Effects the stages draw with. */
  get effects(): Array<Effect | null> {
    return this.stages.map((stage) => stage.drawWrapper.effect);
  }

  override isReady(): boolean {
    return this.stages.every((stage) => stage.isReady());
  }

  override getClassName(): string { return "FrameGraphBloomBlurTask"; }

  /** Each stage draws one full-screen pass into its own offscreen target. */
  coversOutput(context: FrameGraphRenderContext): boolean {
    return this.stages.every((stage) => postProcessCover(stage)(context));
  }

  override record(): void {
    if (this.sourceTexture === undefined) throw new Error(`FrameGraphBloomBlurTask "${this.name}": sourceTexture is required`);
    const textures = this._frameGraph.textureManager;
    const source = textures.getTextureDescription(this.sourceTexture);
    const options: FrameGraphTextureCreationOptions = {
      size: {
        width: Math.floor(source.size.width * this.scale) || 1,
        height: Math.floor(source.size.height * this.scale) || 1,
      },
      options: {
        createMipMaps: false,
        types: [this.textureType],
        formats: [this.textureFormat],
        samples: 1,
        useSRGBBuffers: [false],
        labels: [""],
      },
      sizeIsPercentage: false,
    };
    const downscaled = textures.createRenderTargetTexture(this.downscale.name, options);
    this.downscale.sourceTexture = this.sourceTexture;
    this.downscale.sourceSamplingMode = Constants.TEXTURE_BILINEAR_SAMPLINGMODE;
    this.downscale.targetTexture = downscaled;
    const fog = this.fog;
    const extracted = this.downscale.record(true,
      fog && ((context) => context.setTextureSamplingMode(fog.texture, Constants.TEXTURE_BILINEAR_SAMPLINGMODE)),
      fog && ((context) => context.bindTextureHandle(this.downscale.drawWrapper.effect!, "fogSampler", fog.texture)));
    if (fog) extracted.addDependencies(fog.texture);
    const blurredX = textures.createRenderTargetTexture(this.blurX.name, options);
    this.blurX.sourceTexture = downscaled;
    this.blurX.sourceSamplingMode = Constants.TEXTURE_BILINEAR_SAMPLINGMODE;
    this.blurX.targetTexture = blurredX;
    this.blurX.record(true);
    textures.resolveDanglingHandle(this.outputTexture, undefined, this.blurY.name, options);
    this.blurY.sourceTexture = blurredX;
    this.blurY.sourceSamplingMode = Constants.TEXTURE_BILINEAR_SAMPLINGMODE;
    this.blurY.targetTexture = this.outputTexture;
    this.blurY.record(true);
  }

  override dispose(): void {
    for (const stage of this.stages) stage.dispose();
    super.dispose();
  }
}
