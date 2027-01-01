import { defineGreenTurn, noGreenTurn, withGreenTurned } from "./green-channel";
import { acquireTextureVariant, type ResourceLease } from "./resource-cache";
import type { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { ImageSourceBlock } from "@babylonjs/core/Materials/Node/Blocks/Dual/imageSourceBlock";
import { TextureBlock } from "@babylonjs/core/Materials/Node/Blocks/Dual/textureBlock";
import {
  NodeMaterialBlockConnectionPointTypes,
} from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockConnectionPointTypes";
import { NodeMaterialBlockTargets } from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockTargets";
import { NodeMaterialModes } from "@babylonjs/core/Materials/Node/Enums/nodeMaterialModes";
import type { NodeMaterial, NodeMaterialDefines } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { PBRBaseMaterial } from "@babylonjs/core/Materials/PBR/pbrBaseMaterial";
import type { Effect } from "@babylonjs/core/Materials/effect";
import type { Material } from "@babylonjs/core/Materials/material";
import { MaterialPluginBase } from "@babylonjs/core/Materials/materialPluginBase";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import type { UniformBuffer } from "@babylonjs/core/Materials/uniformBuffer";
import type { Scene } from "@babylonjs/core/scene";
import type { NodeMaterialBuildState } from "@babylonjs/core/Materials/Node/nodeMaterialBuildState";
import { RegisterClass } from "@babylonjs/core/Misc/typeStore";
import { registerPersistentMaterialPlugin } from "./material-plugin-registration";
import { applyMaterialTextureAnisotropy, sceneRenderingSettings, sceneTextureLodBias } from "./render-settings";

/** Implicit material samples may bias mip choice; explicit LOD and shadow samples remain authored. */
function textureLodSamplePattern(
  samplers: string,
): string {
  return `texture2D\\((` + samplers + `),\\s*([^()]+)\\)`;
}

/**
 * The image source of a Material's texture samples. It binds the shared source's texture, over which each connected
 * sample then bound its Scene's anisotropy variant: two wrappers of one GL texture at two anisotropies, so every draw of
 * a textured Material bound its texture four times and set its anisotropy twice. It binds the variant itself instead,
 * once a sample has resolved it.
 */
export class QualityImageSourceBlock extends ImageSourceBlock {
  private variant: { of: Texture; resource: Texture } | null = null;
  /** The variant of `source` the samples draw with from now on; null to bind the source. Whether that changed. */
  sampleAs(source: Texture, resource: Texture | null): boolean {
    const current = this.variant?.of === source ? this.variant.resource : null;
    if (current === resource) return false;
    this.variant = resource ? { of: source, resource } : null;
    return true;
  }
  override bind(effect: Effect, material: NodeMaterial): void {
    const variant = this.variant;
    if (variant && variant.of === this.texture) effect.setTexture(this.samplerName, variant.resource);
    else super.bind(effect, material);
  }
}

/** The mip levels a sample of `material` that leaves its level to the GPU is biased by. The passes of an effect are not. */
export function materialTextureLodBias(material: NodeMaterial): number {
  return material.mode === NodeMaterialModes.Material ? sceneTextureLodBias(material.getScene()) : 0;
}

/**
 * How a sample picks its mip level: as the GPU does from how far its UV moves between two pixels, so many levels further,
 * at the level it is given, or from the steps it is given for the UV's own.
 */
export type TextureMips = "automatic" | "level" | "bias" | "derivatives";
/** The inputs a sample has for that. */
export const TEXTURE_MIP_PINS: Readonly<Record<TextureMips, readonly string[]>> = { automatic: [], level: ["lod"], bias: ["bias"], derivatives: ["ddx", "ddy"] };

export class QualityTextureBlock extends TextureBlock {
  private qualityLease?: ResourceLease<Texture>;
  private qualitySource?: Texture;
  private qualityAnisotropy?: number;
  /** Set while the texture's first row is its image's bottom (`turnedOver`). */
  private turnedDefine = "";
  private readonly greenTurn = noGreenTurn();
  private readonly mips: TextureMips;
  constructor(name: string, fragmentOnly = false, mips: TextureMips = "automatic") {
    super(name, fragmentOnly);
    this.mips = mips;
    if (mips === "bias") this.registerInput("bias", NodeMaterialBlockConnectionPointTypes.Float);
    if (mips === "derivatives") for (const pin of TEXTURE_MIP_PINS.derivatives) this.registerInput(pin, NodeMaterialBlockConnectionPointTypes.Vector2);
  }
  override get texture(): Texture | null {
    return this.qualityLease?.resource ?? super.texture;
  }
  /**
   * The texture the block was given (or its connected image source's), before the binding swaps in this Scene's
   * anisotropy variant of it, which samples the same texels (`texture` returns that variant once bound).
   */
  get sourceTexture(): Texture | null {
    return super.texture;
  }
  override set texture(texture: Texture | null) {
    if (super.texture !== texture) {
      this.qualityLease?.release();
      this.qualityLease = undefined;
      this.qualitySource = undefined;
    }
    super.texture = texture;
  }
  /** The connected image source, when it can bind this block's variant itself. */
  private get imageSource(): QualityImageSourceBlock | null {
    const owner = this.source.connectedPoint?.ownerBlock;
    return owner instanceof QualityImageSourceBlock ? owner : null;
  }
  override dispose(): void {
    // The lease goes, and with it the image source's right to bind what it holds.
    if (this.qualitySource) this.imageSource?.sampleAs(this.qualitySource, null);
    this.qualityLease?.release(); this.qualityLease = undefined;
    super.dispose();
  }
  override getClassName(): string {
    return "QualityTextureBlock";
  }
  /**
   * Whether the texture reads upright only with V turned over (a Render Target Capture's). Babylon applies a texture's
   * matrix in the vertex stage, which a fragment-only sample has none of, so the sample turns V itself.
   */
  private turnedOver(): boolean {
    const source = super.texture;
    return this.target === NodeMaterialBlockTargets.Fragment && source?.vScale === -1 && source.vOffset === 1;
  }
  override prepareDefines(defines: NodeMaterialDefines): void {
    super.prepareDefines(defines);
    if (this.turnedDefine && defines._areTexturesDirty) defines.setValue(this.turnedDefine, this.turnedOver(), true);
    defineGreenTurn(this.greenTurn, defines, super.texture, super.texture?._texture?.getEngine() ?? undefined);
  }
  override bind(effect: Effect, material?: NodeMaterial): void {
    const source = super.texture;
    const settings = material ? sceneRenderingSettings(material.getScene()) : undefined;
    if (settings && source) {
      const anisotropy = settings.textureAnisotropy;
      if (this.qualitySource !== source || this.qualityAnisotropy !== anisotropy) {
        let next: ResourceLease<Texture> | null = null;
        let failed = false;
        try {
          next = source.anisotropicFilteringLevel === anisotropy ? null
            : acquireTextureVariant(source, { anisotropicFilteringLevel: anisotropy });
        } catch (error) {
          // Binding runs every frame. Record the attempt and keep sampling the
          // shared source unchanged, because other views sample it too.
          failed = true;
          console.warn(`[render] Texture sample "${this.name}" keeps its source sampling: ${String(error)}`);
        }
        this.qualityLease?.release(); this.qualityLease = next ?? undefined;
        this.qualitySource = source; this.qualityAnisotropy = anisotropy;
        // Imported, individually owned wrappers retain their existing behavior.
        if (!next && !failed && source.anisotropicFilteringLevel !== anisotropy) applyMaterialTextureAnisotropy(source, anisotropy);
      }
    }
    super.bind(effect);
    // The image source has bound what it was last told to; from its next bind on it binds this scene's variant itself.
    const imageSource = source ? this.imageSource : null;
    if (imageSource) {
      const variant = this.qualityLease?.resource ?? null;
      if (imageSource.sampleAs(source!, variant)) effect.setTexture(this.samplerName, variant ?? source!);
    } else if (this.hasImageSource && this.qualityLease) effect.setTexture(this.samplerName, this.qualityLease.resource);
    effect.setFloat("hapticTextureLodBias", material ? materialTextureLodBias(material) : 0);
  }
  protected override _buildBlock(
    state: NodeMaterialBuildState,
  ): this | undefined {
    const start = state.compilationString.length;
    const result = super._buildBlock(state);
    state.compilationString = state.compilationString.slice(0, start) + withGreenTurned(this, this.greenTurn, state, state.compilationString.slice(start));
    const given = (pin: string) => this.getInputByName(pin)!.associatedVariableName;
    if (state.target !== NodeMaterialBlockTargets.Fragment) {
      // A vertex has no neighbouring pixels to pick a mip level by: it reads the LOD wired in, else the full-resolution
      // image, as Unreal does. Babylon writes the fragment stage's calls here too, one of which WebGL 2 has no name for.
      state.compilationString = state.compilationString.slice(0, start) + state.compilationString.slice(start)
        .replace(new RegExp(`texture2DLodEXT\\(${this.samplerName},`, "g"), `textureLod(${this.samplerName},`)
        .replace(new RegExp(`texture2D\\((${this.samplerName},\\s*\\w+)\\)`, "g"), this.mips === "derivatives" ? `textureGrad($1, ${given("ddx")}, ${given("ddy")})` : "textureLod($1, 0.0)");
      return result;
    }
    state._emitUniformFromString(
      "hapticTextureLodBias",
      NodeMaterialBlockConnectionPointTypes.Float,
    );
    this.turnedDefine = state._getFreeDefineName("TEXTURE_TURNED_OVER");
    const turnedUv = state._getFreeVariableName("hapticTextureUv");
    state._emitFunction(turnedUv, `vec2 ${turnedUv}(vec2 uv) {\n#ifdef ${this.turnedDefine}\nuv.y = 1.0 - uv.y;\n#endif\nreturn uv;\n}\n`, "");
    // The steps turn with the UV they are of, and a bias of the levels is so much longer a step.
    const step = (pin: string) => `(${turnedUv}(${given(pin)}) - ${turnedUv}(vec2(0.0))) * exp2(hapticTextureLodBias)`;
    const generated = state.compilationString
      .slice(start)
      .replace(
        new RegExp(textureLodSamplePattern(this.samplerName), "g"),
        this.mips === "derivatives" ? `textureGrad($1,$2, ${step("ddx")}, ${step("ddy")})`
          : `texture2D($1,$2,${this.mips === "bias" ? ` ${given("bias")} + ` : ""}hapticTextureLodBias)`,
      )
      .replace(new RegExp(`(\\w+\\(${this.samplerName},\\s*)([^(),]+)`, "g"), `$1${turnedUv}($2)`);
    if (new RegExp(`\\w+\\(${this.samplerName},(?!\\s*${turnedUv}\\()`).test(generated))
      throw new Error("Babylon's texture sample no longer takes its UV as a plain name, as this block turns it.");
    state.compilationString =
      state.compilationString.slice(0, start) + generated;
    return result;
  }
}
RegisterClass("BABYLON.QualityTextureBlock", QualityTextureBlock);

const MATERIAL_SAMPLERS =
  "(?:albedo|diffuse|ambient|opacity|emissive|specular|reflectivity|metallicReflectance|reflectance|microSurface|bump|lightmap)Sampler";
export class TextureQualityPlugin extends MaterialPluginBase {
  constructor(material: Material) {
    super(material, "HapticTextureQuality", 210, {}, true, false);
    this.registerForExtraEvents = true;
    this._enable(true);
  }
  override isCompatible(): boolean {
    return true;
  }
  override hardBindForSubMesh(buffer: UniformBuffer, scene: Scene): void {
    buffer.updateFloat(
      "hapticTextureLodBias",
      sceneTextureLodBias(scene),
    );
  }
  override getUniforms() {
    return { ubo: [{ name: "hapticTextureLodBias", size: 1, type: "float" }] };
  }
  override getCustomCode(type: string) {
    if (type !== "fragment") return null;
    return {
      ["!" + textureLodSamplePattern(MATERIAL_SAMPLERS)]: "texture2D($1,$2,hapticTextureLodBias)",
    };
  }
}
registerPersistentMaterialPlugin("HapticTextureQuality", (material) =>
  material instanceof PBRBaseMaterial || material instanceof StandardMaterial
    ? new TextureQualityPlugin(material)
    : null,
);
