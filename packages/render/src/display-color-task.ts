import { Constants } from "@babylonjs/core/Engines/constants";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { ShaderStore } from "@babylonjs/core/Engines/shaderStore";
import type { FrameGraph } from "@babylonjs/core/FrameGraph/frameGraph";
import type { FrameGraphRenderContext } from "@babylonjs/core/FrameGraph/frameGraphRenderContext";
import type { FrameGraphTextureHandle } from "@babylonjs/core/FrameGraph/frameGraphTypes";
import type { FrameGraphRenderPass } from "@babylonjs/core/FrameGraph/Passes/renderPass";
import { FrameGraphPostProcessTask } from "@babylonjs/core/FrameGraph/Tasks/PostProcesses/postProcessTask";
import type { DrawWrapper } from "@babylonjs/core/Materials/drawWrapper";
import type { Effect } from "@babylonjs/core/Materials/effect";
import { EffectWrapper } from "@babylonjs/core/Materials/effectRenderer";
import { ImageProcessingConfiguration } from "@babylonjs/core/Materials/imageProcessingConfiguration";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import type { Observer } from "@babylonjs/core/Misc/observable";
import "@babylonjs/core/Shaders/ShadersInclude/helperFunctions";
import "@babylonjs/core/Shaders/ShadersInclude/imageProcessingDeclaration";
import "@babylonjs/core/Shaders/ShadersInclude/imageProcessingFunctions";
import "@babylonjs/core/Shaders/postprocess.vertex";
import { retireReplacedEffect, type OwnedEffectRetirement } from "./owned-effect-retirement";
import { EffectCompileFailure } from "./effect-compile-failure";
import { gpuDebugOff } from "./render-settings";
import { SCENE_COLOR_LIMIT } from "./scene-color-limit";
import type { FrameGraphSharedOutlineTask } from "./shared-outline-task";
import type { DisplaySpatialEffects } from "./spatial-effects-graph";
import { spatialTermsGlsl, type SpatialComposeTerms } from "./spatial-compose-shader";
import {
  SHARED_OUTLINE_STROKE_INCLUDE, SHARED_OUTLINE_STROKE_SAMPLERS, SHARED_OUTLINE_STROKE_UNIFORMS,
} from "./shared-outline-stroke";

export const DISPLAY_COLOR_SHADER = "hapticDisplayColor";

/**
 * One full-screen pass, its stages in the order the separate passes they replace ran, each behind its define:
 * - The spatial effects' terms (`spatialTermsGlsl`, for a view that has any: `SpatialEffectsGraph.display`): ambient
 *   occlusion, Real-Time Reflections and volumetric fog, as the compose applies them. They are code, not a define: what
 *   they are varies too much, so each combination is its own source (`displayColorShader`). Bloom's highlights were taken
 *   from the scene's colour before occlusion and reflections, with the fog applied (`BloomBlurSettings.fog`).
 * - `BLOOM`: Babylon's bloom merge (`bloomMerge.fragment`), the blurred highlights added at `bloomWeight`, then rounded
 *   as the merge pass's own target (of the source's type) stored it: clamped to [0, 1] and rounded half to even in 1/255
 *   steps for RGBA8 (`BLOOM_UNORM8`), to half floats for half-float (`BLOOM_HALF_FLOAT`). Later stages thus read what
 *   they read after a separate merge pass: a Display Space vignette still darkens bloom clipped at white, not above it.
 * - `DISPLAY_COLOR`: Babylon's image processing (`imageProcessing.fragment`) with its own includes and defines.
 * - `OUTLINE`: the shared outline stroke (`shared-outline-stroke.ts`), composited as the outline composition's own pass
 *   blended it onto this pass's target (`ALPHA_COMBINE`: colour `SRC_ALPHA, ONE_MINUS_SRC_ALPHA`, alpha `ONE, ONE`),
 *   after image processing's last step, so strokes are neither tone mapped, dithered nor clamped by it. Where a stroke
 *   lands, the pass first rounds its result as its target would have stored it (`OUTLINE_UNORM8`: clamped, 1/255 steps;
 *   `OUTLINE_HALF_FLOAT`: half floats), since the blend read that stored value, and the blended alpha is the stored
 *   alpha plus the stroke's coverage, which an RGBA8 target clamps to 1 as it stores it and a half-float one does not.
 *   Elsewhere the result is untouched. A frame where no stroke can show sets every group inactive (`activeGroups`), so
 *   the stage reads no texture and changes no pixel.
 * The result is written last, so a stage that follows image processing goes before that write.
 */
const source = (spatial: ReturnType<typeof spatialTermsGlsl> | null): string => `
varying vec2 vUV;
uniform sampler2D textureSampler;
#ifdef BLOOM
uniform sampler2D bloomBlur;
uniform float bloomWeight;
#endif
#ifdef DISPLAY_COLOR
#include<imageProcessingDeclaration>
#include<helperFunctions>
#include<imageProcessingFunctions>
#endif
${spatial ? `${spatial.declarations}\n` : ""}#ifdef OUTLINE
#include<${SHARED_OUTLINE_STROKE_INCLUDE}>
#endif
void main(void) {
  vec4 result = texture2D(textureSampler, vUV);
${spatial ? `{
vec3 color = result.rgb;
${spatial.reflectivity}
${spatial.body}
result.rgb = color;
}
` : ""}#ifdef BLOOM
  vec3 blurred = texture2D(bloomBlur, vUV).rgb;
  // A surface at the limit and its own glow pass it together, and are kept to half floats below.
  result.rgb = min(result.rgb + (blurred.rgb * bloomWeight), vec3(${SCENE_COLOR_LIMIT}.0));
#ifdef BLOOM_UNORM8
  result = roundEven(clamp(result, 0.0, 1.0) * 255.0) / 255.0;
#endif
#ifdef BLOOM_HALF_FLOAT
  result = vec4(unpackHalf2x16(packHalf2x16(result.rg)), unpackHalf2x16(packHalf2x16(result.ba)));
#endif
#endif
#ifdef DISPLAY_COLOR
  // Blended colors can add up past what the scene holds.
  result.rgb = clamp(result.rgb, 0.0, ${SCENE_COLOR_LIMIT}.0);
#ifdef IMAGEPROCESSING
#ifndef FROMLINEARSPACE
  result.rgb = toLinearSpace(result.rgb);
#endif
  result = applyImageProcessing(result);
#else
#ifdef FROMLINEARSPACE
  result = applyImageProcessing(result);
#endif
#endif
#endif
#ifdef OUTLINE
  vec4 stroke = ${SHARED_OUTLINE_STROKE_INCLUDE}(vUV);
  if (stroke.a > 0.0) {
#ifdef OUTLINE_UNORM8
    result = roundEven(clamp(result, 0.0, 1.0) * 255.0) / 255.0;
#endif
#ifdef OUTLINE_HALF_FLOAT
    result = vec4(unpackHalf2x16(packHalf2x16(result.rg)), unpackHalf2x16(packHalf2x16(result.ba)));
#endif
    result = vec4(mix(result.rgb, stroke.rgb, stroke.a), result.a + stroke.a);
  }
#endif
  gl_FragColor = result;
}
`;
ShaderStore.ShadersStore[`${DISPLAY_COLOR_SHADER}PixelShader`] = source(null);

/** The pass's fragment shader with `terms` applied, registered on its first use. */
function displayColorShader(terms: SpatialComposeTerms | undefined): string {
  if (!terms) return DISPLAY_COLOR_SHADER;
  const { ambientOcclusion, reflections, volumetricLighting, sharedUpsample, occlusionDepth } = terms;
  const key = `${DISPLAY_COLOR_SHADER}${ambientOcclusion ? `Occlusion${occlusionDepth ?? "geometry"}` : ""}` +
    `${reflections ? `Reflections${reflections.orthographic ? "Ortho" : ""}${reflections.rightHanded ? "Right" : ""}` : ""}` +
    `${volumetricLighting ? "Fog" : ""}${sharedUpsample ? "Shared" : ""}`;
  // Reflections need `helperFunctions`, which image processing's includes bring.
  ShaderStore.ShadersStore[`${key}PixelShader`] ??= source(spatialTermsGlsl({ ...terms, linear: true, geometryIdles: true }));
  return key;
}

/** The stages a Display Color pass runs; at least one of bloom and image processing. */
export interface DisplayColorStages {
  /** Bloom's merge, adding the task's `bloomTexture` at `weight`. */
  bloom: { weight: number } | null;
  /**
   * Babylon's image processing from a configuration the pass owns: it sets `applyByPostProcess` on it, and resets it
   * when disposed, as Babylon's image-processing post process does. `fromLinearSpace` is that post process's option.
   */
  imageProcessing: { configuration: ImageProcessingConfiguration; fromLinearSpace: boolean } | null;
  /** Composites the shared outline stroke last (`FrameGraphDisplayColorTask.outlines`). */
  outline?: boolean;
  /** Applies the view's spatial effects first, to the linear colour image processing takes; only with that stage. */
  spatial?: DisplaySpatialEffects;
}

/**
 * The effect of a Display Color pass. Its defines, uniforms and samplers for image processing are those of Babylon's
 * `ThinImageProcessingPostProcess` (the same define set, written the same way, prepared and bound by the configuration
 * itself), so the processing is that pass's. Unlike that post process, which compiles a default variant as it is built
 * and another for each option set after, it compiles once, as its task records (where the source's type is known), and
 * again only when a configuration change changes its defines; each Effect it replaces is retired, never orphaned.
 */
export class ThinDisplayColorPostProcess extends EffectWrapper {
  readonly bloom: DisplayColorStages["bloom"];
  readonly imageProcessing: DisplayColorStages["imageProcessing"];
  readonly outline: boolean;
  readonly spatial: DisplaySpatialEffects | undefined;
  /** Set once an Effect of this pass fails to compile. */
  readonly compileFailure: EffectCompileFailure;
  /** Effects replaced by a define change, each released once its compile settles. */
  readonly retirements: OwnedEffectRetirement[] = [];
  /** Babylon's image-processing define set, in its order. */
  private readonly imageDefines = {
    IMAGEPROCESSING: false, WHITEBALANCE: false, VIGNETTE: false, VIGNETTEBLENDMODEMULTIPLY: false,
    VIGNETTEBLENDMODEOPAQUE: false, TONEMAPPING: 0, CONTRAST: false, COLORCURVES: false, COLORGRADING: false,
    COLORGRADING3D: false, FROMLINEARSPACE: false, SAMPLER3DGREENDEPTH: false, SAMPLER3DBGRMAP: false, DITHER: false,
    IMAGEPROCESSINGPOSTPROCESS: false, EXPOSURE: false, SKIPFINALCOLORCLAMP: false,
  };
  private readonly configurationObserver: Observer<ImageProcessingConfiguration> | null = null;
  /** Unknown until the task first records. */
  private sourceType: number | undefined;
  private targetType: number | undefined;
  private compiledDefines: string | undefined;
  /** What they were written from (`sameInputs`). */
  private compiledSource: number | undefined;
  private compiledTarget: number | undefined;
  private readonly compiledImage: Record<string, unknown> = {};

  constructor(name: string, engine: AbstractEngine, stages: DisplayColorStages) {
    if (!stages.bloom && !stages.imageProcessing) throw new Error("A Display Color pass needs bloom or image processing.");
    if (stages.spatial && !stages.imageProcessing?.fromLinearSpace) throw new Error("A Display Color pass applies spatial effects to linear colour.");
    const compileFailure = new EffectCompileFailure();
    super({
      name, engine, useShaderStore: true, useAsPostProcess: true, fragmentShader: displayColorShader(stages.spatial?.terms),
      shaderLanguage: ShaderLanguage.GLSL,
      // Compiled by `compileFor` once the source is known.
      blockCompilation: true,
      onError: compileFailure.for(name),
    });
    this.compileFailure = compileFailure;
    this.bloom = stages.bloom;
    this.imageProcessing = stages.imageProcessing;
    this.outline = stages.outline ?? false;
    this.spatial = stages.spatial;
    const configuration = stages.imageProcessing?.configuration;
    if (configuration) {
      // Its defines are prepared for a post process only while it says it is applied by one.
      configuration.applyByPostProcess = true;
      this.configurationObserver = configuration.onUpdateParameters.add(() => this.compile());
    }
  }

  /**
   * Compiles for a source of `sourceType` drawn into a target of `targetType` (each a `TEXTURETYPE_*`), unless the
   * effect it holds already is.
   */
  compileFor(sourceType: number, targetType: number): void {
    this.sourceType = sourceType;
    this.targetType = targetType;
    this.compile();
  }

  private compile(): void {
    if (this.sourceType === undefined) return;
    // Given back: the pass that shares it goes first of two (`FrameGraphDisplayColorTask.plain`), and neither draws again.
    if (this.imageProcessing && !this.imageProcessing.configuration.applyByPostProcess) return;
    if (this.sameInputs()) return;
    let defines = "";
    const uniforms = ["scale"];
    const samplers = ["textureSampler"];
    if (this.spatial) {
      uniforms.push(...this.spatial.uniforms);
      samplers.push(...this.spatial.textures.map(({ name }) => name));
    }
    if (this.bloom) {
      defines += "#define BLOOM\n";
      if (this.sourceType === Constants.TEXTURETYPE_UNSIGNED_BYTE) defines += "#define BLOOM_UNORM8\n";
      else if (this.sourceType === Constants.TEXTURETYPE_HALF_FLOAT) defines += "#define BLOOM_HALF_FLOAT\n";
      uniforms.push("bloomWeight");
      samplers.push("bloomBlur");
    }
    const image = this.imageProcessing;
    if (image) {
      defines += "#define DISPLAY_COLOR\n";
      this.imageDefines.FROMLINEARSPACE = image.fromLinearSpace;
      image.configuration.prepareDefines(this.imageDefines, true);
      // Written as `ThinImageProcessingPostProcess._updateParameters` writes them.
      for (const [name, value] of Object.entries(this.imageDefines)) {
        if (typeof value === "number") defines += `#define ${name} ${value};\n`;
        else if (value) defines += `#define ${name};\n`;
      }
      ImageProcessingConfiguration.PrepareSamplers(samplers, this.imageDefines);
      ImageProcessingConfiguration.PrepareUniforms(uniforms, this.imageDefines);
    }
    if (this.outline) {
      defines += "#define OUTLINE\n";
      if (this.targetType === Constants.TEXTURETYPE_UNSIGNED_BYTE) defines += "#define OUTLINE_UNORM8\n";
      else if (this.targetType === Constants.TEXTURETYPE_HALF_FLOAT) defines += "#define OUTLINE_HALF_FLOAT\n";
      uniforms.push(...SHARED_OUTLINE_STROKE_UNIFORMS);
      samplers.push(...SHARED_OUTLINE_STROKE_SAMPLERS);
    }
    if (defines === this.compiledDefines) return;
    this.compiledDefines = defines;
    const retirement = retireReplacedEffect(() => this.effect, () => this.updateEffect(defines, uniforms, samplers));
    if (retirement) this.retirements.push(retirement);
  }

  /**
   * Whether `compile` would write the defines it last wrote: they follow from the source's and target's types and the
   * image processing's defines alone, the stages being the pass's own. Asked every frame, so nothing is written to tell.
   */
  private sameInputs(): boolean {
    let same = this.compiledSource === this.sourceType && this.compiledTarget === this.targetType;
    this.compiledSource = this.sourceType;
    this.compiledTarget = this.targetType;
    const image = this.imageProcessing;
    if (!image) return same;
    this.imageDefines.FROMLINEARSPACE = image.fromLinearSpace;
    image.configuration.prepareDefines(this.imageDefines, true);
    const defines = this.imageDefines as unknown as Record<string, unknown>, compiled = this.compiledImage;
    for (const name in defines) {
      if (compiled[name] === defines[name]) continue;
      compiled[name] = defines[name];
      same = false;
    }
    return same;
  }

  override bind(noDefaultBindings = false): void {
    super.bind(noDefaultBindings);
    const effect = this.effect;
    if (this.bloom) effect.setFloat("bloomWeight", this.bloom.weight);
    this.imageProcessing?.configuration.bind(effect);
  }

  override dispose(): void {
    super.dispose();
    const configuration = this.imageProcessing?.configuration;
    if (configuration) {
      configuration.onUpdateParameters.remove(this.configurationObserver);
      configuration.applyByPostProcess = false;
    }
  }
}

/**
 * The chain's Display Color stage as one full-resolution pass: bloom's merge of `bloomTexture` (a
 * `FrameGraphBloomBlurTask`'s output) into the source, then image processing, each when its stage is planned, then the
 * shared outline stroke with the outline stage. It writes what the separate merge, image-processing and outline
 * composition passes wrote, colour and alpha (the first two do not change alpha), into the target it is given, or into
 * its own (single-sample): RGBA8 with image processing, else of the source's type.
 */
export class FrameGraphDisplayColorTask extends FrameGraphPostProcessTask {
  /** The pass as this frame draws it: `full`, or `plain` in its place. */
  declare postProcess: ThinDisplayColorPostProcess;
  declare protected _postProcessDrawWrapper: DrawWrapper;
  private readonly stages: DisplayColorStages;
  /** The pass with every stage it was given. */
  private readonly full: ThinDisplayColorPostProcess;
  /**
   * The pass without its outline stage, made where nothing was outlined as the task first recorded: an editor viewport
   * that keeps its selection's targets (`SharedOutlineView.keepGroups`). It draws while nothing is, so the larger program
   * compiles only once something is outlined or a rehearsal asks for it, and the view's first frame never waits for it.
   */
  private plain: ThinDisplayColorPostProcess | undefined;
  private recorded = false;
  private sourceType: number = Constants.TEXTURETYPE_UNSIGNED_BYTE;
  private targetType: number = Constants.TEXTURETYPE_UNSIGNED_BYTE;
  /** The blurred highlights the bloom stage adds; required with that stage. */
  bloomTexture: FrameGraphTextureHandle | undefined;
  /**
   * The outline stage's masks, an outline task composed externally (`externalCompose`) that runs before this task, at
   * this pass's size; required with that stage.
   */
  outlines: FrameGraphSharedOutlineTask | undefined;

  constructor(name: string, frameGraph: FrameGraph, stages: DisplayColorStages) {
    const full = new ThinDisplayColorPostProcess(name, frameGraph.engine, stages);
    super(name, frameGraph, full);
    this.stages = stages;
    this.full = full;
  }

  /** Its programs compiled or compiling, by whether each composites the outline stroke. */
  get programs(): ReadonlyMap<boolean, Effect> {
    const programs = new Map<boolean, Effect>();
    for (const pass of [this.full, this.plain]) if (pass?.effect) programs.set(pass.outline, pass.effect);
    return programs;
  }

  /** Effects replaced by a define change, each released once its compile settles. */
  get retirements(): readonly OwnedEffectRetirement[] { return [...this.full.retirements, ...this.plain?.retirements ?? []]; }

  /** What one of its Effects failed to compile with. */
  get compileFailure(): string | undefined { return this.full.compileFailure.message ?? this.plain?.compileFailure.message; }

  override isReady(): boolean {
    return this.plain && !this.outlines!.composes ? this.plain.isReady() : this.fullReady();
  }

  /** Whether the pass with every stage has its program, which starts to compile on the first call. */
  private fullReady(): boolean {
    this.full.compileFor(this.sourceType, this.targetType);
    return this.full.isReady();
  }

  override dispose(): void {
    (this.postProcess === this.full ? this.plain : this.full)?.dispose();
    super.dispose();
  }

  override getClassName(): string { return "FrameGraphDisplayColorTask"; }

  override record(
    skipCreationOfDisabledPasses = false,
    additionalExecute?: (context: FrameGraphRenderContext) => void,
    additionalBindings?: (context: FrameGraphRenderContext) => void,
  ): FrameGraphRenderPass {
    if (this.sourceTexture === undefined) throw new Error(`FrameGraphDisplayColorTask "${this.name}": sourceTexture is required`);
    const { full } = this;
    const bloom = full.bloom ? this.bloomTexture : undefined;
    if (full.bloom && bloom === undefined)
      throw new Error(`FrameGraphDisplayColorTask "${this.name}": bloomTexture is required with bloom`);
    const outlines = full.outline ? this.outlines : undefined;
    if (full.outline && !outlines?.externalCompose)
      throw new Error(`FrameGraphDisplayColorTask "${this.name}": an externally composed outline task is required with the outline stage`);
    const spatial = full.spatial;
    const textures = this._frameGraph.textureManager;
    const type = (handle: FrameGraphTextureHandle) =>
      textures.getTextureCreationOptions(handle).options.types?.[0] ?? Constants.TEXTURETYPE_UNSIGNED_BYTE;
    // The target is the one given, or this pass's own: eight bits hold what image processing wrote, encoded for display,
    // clamped to [0, 1] and dithered, and all that reads it (FXAA, FSR, the outlines' blend, an output copy) takes such a
    // colour; bloom's merge alone keeps the source's type.
    const given = this.targetTexture;
    const image = full.imageProcessing;
    if (given === undefined && image && !gpuDebugOff(this._frameGraph.scene, "bytedisplay")) {
      const own = textures.getTextureCreationOptions(this.sourceTexture);
      own.options.types = [Constants.TEXTURETYPE_UNSIGNED_BYTE];
      own.options.samples = 1;
      this.targetTexture = textures.createRenderTargetTexture(this.name, own);
    }
    this.sourceType = type(this.sourceTexture);
    this.targetType = type(this.targetTexture ?? this.sourceTexture);
    if (outlines && !this.recorded && !outlines.composes) {
      this.plain = new ThinDisplayColorPostProcess(this.name, this._frameGraph.engine, { ...this.stages, outline: false });
      outlines.strokeProgram = { isReady: () => this.fullReady() };
    }
    this.recorded = true;
    (this.plain ?? full).compileFor(this.sourceType, this.targetType);
    const pass = super.record(skipCreationOfDisabledPasses, (context) => {
      this.postProcess = this.plain && !outlines!.composes ? this.plain : full;
      this._postProcessDrawWrapper = this.postProcess.drawWrapper;
      // Bilinear, as the blurs sample: a new graph target starts with nearest sampling, and the blur target may alias
      // another target whose last reader chose otherwise.
      if (bloom !== undefined) context.setTextureSamplingMode(bloom, Constants.TEXTURE_BILINEAR_SAMPLINGMODE);
      for (const { handle, bilinear } of spatial?.textures ?? [])
        context.setTextureSamplingMode(handle, bilinear ? Constants.TEXTURE_BILINEAR_SAMPLINGMODE : Constants.TEXTURE_NEAREST_SAMPLINGMODE);
      outlines?.setStrokeSampling(context);
      additionalExecute?.(context);
    }, (context) => {
      const effect = this._postProcessDrawWrapper.effect!;
      if (bloom !== undefined) context.bindTextureHandle(effect, "bloomBlur", bloom);
      for (const { name, handle } of spatial?.textures ?? []) context.bindTextureHandle(effect, name, handle);
      spatial?.bind(effect);
      if (this.postProcess.outline) outlines!.bindStroke(context, effect);
      additionalBindings?.(context);
    });
    // Each build creates it anew, at the size its source then has.
    this.targetTexture = given;
    if (bloom !== undefined) pass.addDependencies(bloom);
    if (spatial) pass.addDependencies(spatial.textures.map(({ handle }) => handle));
    if (outlines) {
      // The stroke reads its masks texel by texel at the size they were drawn at (`screenSize`): this pass's own.
      const masks = textures.getTextureDescription(outlines.targetTexture).size;
      if (masks.width !== this._outputWidth || masks.height !== this._outputHeight)
        throw new Error(`FrameGraphDisplayColorTask "${this.name}": the outline masks are not this pass's size`);
      pass.addDependencies([...outlines.strokeTextures]);
    }
    // The vignette and dithering read the output's size (`vInverseScreenSize`), as Babylon's image-processing task sets it.
    const configuration = image?.configuration;
    if (configuration) {
      configuration.outputTextureWidth = this._outputWidth;
      configuration.outputTextureHeight = this._outputHeight;
    }
    return pass;
  }
}
