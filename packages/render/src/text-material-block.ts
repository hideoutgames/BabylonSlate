import {
  NodeMaterialBlockConnectionPointTypes as Types,
} from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockConnectionPointTypes";
import { NodeMaterialBlockTargets as Targets } from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockTargets";
import type { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { NodeMaterialBlock } from "@babylonjs/core/Materials/Node/nodeMaterialBlock";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import type { Effect } from "@babylonjs/core/Materials/effect";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { NodeMaterialBuildState } from "@babylonjs/core/Materials/Node/nodeMaterialBuildState";
import { RegisterClass } from "@babylonjs/core/Misc/typeStore";
import { bindDrawBatchTextures, DRAW_BATCH_TEXT_KINDS, drawBatchSampled, drawBatchTextures, drawBatchValue } from "./draw-batch-world-block";
import { noteRenderChange } from "./render-change-journal";
import { msdfCoverage } from "./unlit-material-blocks";
import { whiteTexelView } from "./engine-shared-textures";

/** Read-only: a glyph's values change through `bindTextMaterialGlyph`, which tells the render change journal. */
export type TextMaterialBinding = Readonly<{
  atlas: BaseTexture | null;
  mode: "solid" | "bitmap" | "msdf";
  color: readonly [number, number, number];
  outlineColor: readonly [number, number, number];
  /** An MSDF glyph's outline width and bold weight in field units, and its atlas's distance range in texels (`msdfFieldOf`); 0 otherwise. */
  stroke: number;
  weight: number;
  distanceRange: number;
  /** Lower-left and size, independent of the atlas packing. */
  atlasRect: readonly [number, number, number, number];
  materialRect: readonly [number, number, number, number];
}>;

const bindings = new WeakMap<AbstractMesh, TextMaterialBinding>();
export function bindTextMaterialGlyph(mesh: Mesh, binding: TextMaterialBinding): void {
  if (bindings.get(mesh) === binding) return;
  bindings.set(mesh, binding);
  noteRenderChange(mesh);
}
/** The glyph binding `bindTextMaterialGlyph` set on `mesh`: what a draw batch of glyphs carries or shares. */
export function textMaterialGlyphBinding(mesh: Mesh): TextMaterialBinding | undefined {
  return bindings.get(mesh);
}

/** Text owns coverage and span tint; the authored graph owns the fill effect. */
export class TextMaterialBlock extends NodeMaterialBlock {
  /** Build-time: a draw batch samples its glyphs' own atlas pages, up to `DRAW_BATCH_TEXTURES`. */
  mixes = false;
  private fallback: BaseTexture | null = null;
  private sampler = "";
  private parameters = "";
  private tint = "";
  private stroke = "";
  private atlasRect = "";
  private materialRect = "";
  private opacity = "";

  constructor(name: string) {
    super(name, Targets.Fragment);
    this.registerInput("glyphUV", Types.Vector2);
    this.registerOutput("uv", Types.Vector2);
    this.registerOutput("color", Types.Color4);
  }
  get glyphUV() { return this._inputs[0]!; }
  get uv() { return this._outputs[0]!; }
  get color() { return this._outputs[1]!; }
  override getClassName(): string { return "TextMaterialBlock"; }

  override isReady(mesh: AbstractMesh): boolean {
    if (!(bindings.get(mesh)?.atlas?.isReady() ?? true)) return false;
    return !this.mixes || (drawBatchTextures(mesh)?.every((texture) => texture?.isReady() ?? true) ?? true);
  }

  override bind(effect: Effect, _material: NodeMaterial, mesh?: Mesh): void {
    const binding = mesh ? bindings.get(mesh) : undefined;
    const atlas = binding?.atlas ?? this.fallback, batch = this.mixes && mesh ? drawBatchTextures(mesh) : undefined;
    if (batch) bindDrawBatchTextures(effect, this.sampler, batch, atlas, this.fallback);
    else effect.setTexture(this.sampler, atlas);
    effect.setFloat4(this.parameters, binding?.mode === "msdf" ? 2 : binding?.mode === "bitmap" ? 1 : 0, Math.max(0, binding?.stroke ?? 0),
      Math.max(1e-3, binding?.distanceRange || 1), Math.max(0, binding?.weight ?? 0));
    effect.setFloat3(this.tint, ...(binding?.color ?? [1, 1, 1] as const));
    effect.setFloat3(this.stroke, ...(binding?.outlineColor ?? [0, 0, 0] as const));
    effect.setFloat4(this.atlasRect, ...(binding?.atlasRect ?? [0, 0, 1, 1] as const));
    effect.setFloat4(this.materialRect, ...(binding?.materialRect ?? [0, 0, 1, 1] as const));
    effect.setFloat(this.opacity, mesh?.visibility ?? 1);
  }

  protected override _buildBlock(state: NodeMaterialBuildState): this {
    super._buildBlock(state);
    if (!this.fallback) {
      this.fallback = whiteTexelView(state.sharedData.nodeMaterial.getScene(), "haptic:textFallback");
    }
    this.sampler = state._getFreeVariableName("textGlyphAtlas");
    this.parameters = state._getFreeVariableName("textGlyphParameters");
    this.tint = state._getFreeVariableName("textGlyphTint");
    this.stroke = state._getFreeVariableName("textGlyphStroke");
    this.atlasRect = state._getFreeVariableName("textAtlasRect");
    this.materialRect = state._getFreeVariableName("textMaterialRect");
    this.opacity = state._getFreeVariableName("textGlyphOpacity");
    // Each glyph binds its own atlas; the compiler also rebinds these values
    // through onBindObservable when Babylon skips frozen forced bindings.
    state.sharedData.forcedBindableBlocks.push(this);
    state.sharedData.blockingBlocks.push(this);
    state._emit2DSampler(this.sampler);
    state._emitUniformFromString(this.parameters, Types.Vector4);
    state._emitUniformFromString(this.tint, Types.Vector3);
    state._emitUniformFromString(this.stroke, Types.Vector3);
    state._emitUniformFromString(this.atlasRect, Types.Vector4);
    state._emitUniformFromString(this.materialRect, Types.Vector4);
    state._emitUniformFromString(this.opacity, Types.Float);
    const params = this.parameters, stroke = this.stroke;
    const vec4 = state._getShaderType(Types.Vector4);
    // What each glyph binds for itself: bound, or a draw batch's own per vertex. The span colour goes with the opacity.
    const [atlasKind, rectKind, tintKind] = DRAW_BATCH_TEXT_KINDS;
    const atlasRect = drawBatchValue(state, atlasKind, this.atlasRect);
    const rect = drawBatchValue(state, rectKind, this.materialRect);
    const tinted = drawBatchValue(state, tintKind, `${vec4}(${this.tint}, ${this.opacity})`);
    const tint = `${tinted}.rgb`;
    const sampled = state._getFreeVariableName("textGlyphSample");
    const uv = this.glyphUV.associatedVariableName;
    const sample = (sampler: string) => `texture2D(${sampler}, ${uv})`;
    state._emitExtension("derivatives", "#extension GL_OES_standard_derivatives : enable");
    // The glyph's place in its rect counts up from its bottom (the atlas's V); the Material reads V = 0 at the top, as
    // on every surface, so it is turned over once here.
    state.compilationString += `${state._declareOutput(this.uv)} = ((${uv} - ${atlasRect}.xy) / ${atlasRect}.zw) * ${rect}.zw + ${rect}.xy;\n`;
    state.compilationString += `${this.uv.associatedVariableName}.y = 1.0 - ${this.uv.associatedVariableName}.y;\n`;
    state.compilationString += `${state._declareLocalVar(sampled, Types.Vector4)} = ${sample(this.sampler)};\n`;
    if (this.mixes) drawBatchSampled(state, this.sampler, Types.Vector4, sampled, sample);
    state.compilationString += `${state._declareOutput(this.color)} = ${vec4}(${tint}, 1.0);\n`;
    state.compilationString += `if (${params}.x > 0.5) { ${this.color.associatedVariableName} = ${sampled}; }\n`;
    // The coverage (its derivative) is evaluated for every glyph, outside the per-glyph mode branch.
    const coverage = msdfCoverage(state, sampled, uv, this.sampler, `${params}.z`, `${params}.w`, `${params}.y`);
    state.compilationString += `if (${params}.x > 1.5) { ${this.color.associatedVariableName} = ${vec4}(mix(${stroke}, ${tint}, ${coverage.fillShare}), ${coverage.alpha}); }\n`;
    state.compilationString += `${this.color.associatedVariableName}.a *= ${tinted}.a;\n`;
    return this;
  }

  override dispose(): void {
    this.fallback?.dispose();
    this.fallback = null;
    super.dispose();
  }
}
RegisterClass("BABYLON.TextMaterialBlock", TextMaterialBlock);
