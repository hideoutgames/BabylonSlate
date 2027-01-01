import type { Node } from "@babylonjs/core/node";
import { FragmentOutputBlock } from "@babylonjs/core/Materials/Node/Blocks/Fragment/fragmentOutputBlock";
import {
  NodeMaterialBlockConnectionPointTypes as Types,
} from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockConnectionPointTypes";
import { NodeMaterialBlockTargets as Targets } from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockTargets";
import type { NodeMaterial, NodeMaterialDefines } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { NodeMaterialBlock } from "@babylonjs/core/Materials/Node/nodeMaterialBlock";
import type { NodeMaterialConnectionPoint } from "@babylonjs/core/Materials/Node/nodeMaterialBlockConnectionPoint";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import { Constants } from "@babylonjs/core/Engines/constants";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import type { Effect } from "@babylonjs/core/Materials/effect";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { NodeMaterialBuildState } from "@babylonjs/core/Materials/Node/nodeMaterialBuildState";
import { RegisterClass } from "@babylonjs/core/Misc/typeStore";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { ALPHA_COVERAGE_UNIFORM, coverageClip, drawsAlphaCoverage, samplesSteppedAlpha } from "./alpha-to-coverage";
import { emitSceneColorLimit } from "./scene-color-limit";
import { drawsInOverlayPaintOrder, overlayHardCutouts } from "./overlay-paint-order";
import { declareNormalizedViewDepth, geometryOutputWrite } from "./geometry-surface-output-block";
import { geometryViewDepthGlsl } from "./geometry-view-depth";
import {
  bindDrawBatchTextures, DRAW_BATCH_ALPHA_KIND, DRAW_BATCH_COLOR_KIND, DRAW_BATCH_MSDF_KINDS, DRAW_BATCH_TEXEL_KIND, DRAW_BATCH_TINT_KIND, drawBatchSampled, drawBatchTextures, drawBatchValue,
} from "./draw-batch-world-block";
import { spriteTintOf } from "./sprite-tint";
import { surfaceFrontFacing } from "./surface-facing";
import { SPRITE_BATCH_FINISH_KIND, SPRITE_BATCH_TEXEL_KIND, spriteBatchValue, spriteBatchVarying } from "./sprite-batch-block";
import { overlayVisualStyle } from "./overlay-visual-style";
import { noteRenderChange } from "./render-change-journal";
import { TEXT2D_MSDF_DEFAULT_DISTANCE_RANGE as MSDF_DEFAULT_RANGE } from "@haptic/core";
import { whiteTexelView } from "./engine-shared-textures";
import { ObjectTable } from "./object-table";

/**
 * What one mesh draws with the unlit Material (`unlit-material.ts`). Bound per draw, so meshes with different textures,
 * colours and alpha share one program. Read-only: a change goes through `setUnlitBinding` or `updateUnlitBinding`,
 * which tell the Scene's render change journal about every mesh drawing it.
 */
export type UnlitBinding = Readonly<{
  /** The texture the colour multiplies, or none (`UnlitMaterialKey.textured` instances read it). */
  texture: BaseTexture | null;
  /** Display-space colour, clamped to [0, 1] (Standard's clamped emissive). */
  color: readonly [number, number, number];
  alpha: number;
  /** Fragments whose alpha is below this are discarded; 0 discards none. */
  cutoff: number;
  /** Blended whatever the alpha (Standard's `MATERIAL_ALPHABLEND`). */
  blend: boolean;
  /** The texture's alpha multiplies the surface's (Standard's `useAlphaFromDiffuseTexture` with a texture that has alpha). */
  textureAlpha: boolean;
  /**
   * An MSDF glyph's field (`UnlitMaterialKey.msdf`, `msdfFieldOf`): its outline colour and width, the atlas's distance
   * range in texels, and the bold weight that moves its edge out. Width and weight are in field units (0: none).
   */
  msdf?: Readonly<{ strokeColor: readonly [number, number, number]; strokeWidth: number; distanceRange: number; weight: number }>;
}>;

const bindings = new ObjectTable<AbstractMesh, UnlitBinding>();
const DEFAULT_BINDING: UnlitBinding = {
  texture: null, color: [1, 1, 1], alpha: 1, cutoff: 0, blend: false, textureAlpha: true,
};

const materialBindings = new WeakMap<object, UnlitBinding>();
/** Who draws each binding: the meshes holding it as their own, and the Materials holding it for all their meshes. */
const meshHolders = new WeakMap<UnlitBinding, Set<AbstractMesh>>();
const materialHolders = new WeakMap<UnlitBinding, Set<object>>();

/** Notes `mesh` in its Scene's render change journal, with its child meshes that draw its binding (`unlitBinding`). */
function noteDrawers(mesh: AbstractMesh): void {
  noteRenderChange(mesh);
  // Most have none, and a list of them is made for each call.
  if (!(mesh as unknown as { _children?: Node[] | null })._children?.length) return;
  for (const child of mesh.getChildMeshes(true)) if (!bindings.has(child)) noteRenderChange(child);
}

/** Notes every mesh drawing a Material that holds a binding of its own. */
function noteMaterialDrawers(material: object): void {
  const meshes = (material as { getBindedMeshes?: () => AbstractMesh[] }).getBindedMeshes?.() ?? [];
  for (const mesh of meshes) noteRenderChange(mesh);
}

export function setUnlitBinding(mesh: AbstractMesh, binding: UnlitBinding): void {
  const previous = bindings.get(mesh);
  if (previous === binding) return;
  if (previous) meshHolders.get(previous)?.delete(mesh);
  else mesh.onDisposeObservable.addOnce(() => { const held = bindings.get(mesh); if (held) meshHolders.get(held)?.delete(mesh); });
  bindings.set(mesh, binding);
  let holders = meshHolders.get(binding);
  if (!holders) meshHolders.set(binding, (holders = new Set()));
  holders.add(mesh);
  noteDrawers(mesh);
}
/** Every mesh drawing `material` draws `binding` (`ownedUnlitMaterial`). */
export function setMaterialUnlitBinding(material: object, binding: UnlitBinding): void {
  const previous = materialBindings.get(material);
  if (previous === binding) return;
  if (previous) materialHolders.get(previous)?.delete(material);
  materialBindings.set(material, binding);
  let holders = materialHolders.get(binding);
  if (!holders) materialHolders.set(binding, (holders = new Set()));
  holders.add(material);
  noteMaterialDrawers(material);
}

/**
 * Changes `binding` in place: every mesh drawing it (holding it, a child falling back to it, or drawing a Material that
 * holds it) draws the new values from its next draw, and its Scene's render change journal hears of each.
 */
export function updateUnlitBinding(binding: UnlitBinding, changes: Partial<UnlitBinding>): void {
  Object.assign(binding as { -readonly [K in keyof UnlitBinding]: UnlitBinding[K] }, changes);
  // Neither a visit nor an empty list: a batch's copy changes its texture as a crowd moves.
  meshHolders.get(binding)?.forEach(noteDrawers);
  materialHolders.get(binding)?.forEach(noteMaterialDrawers);
}
/**
 * The binding `mesh` draws: its material's own (`ownedUnlitMaterial`), its own, or, for a pooled visual's leaf
 * replaced by a mesh of its own under the visual (`setActorMeshMaterial`), the visual's.
 */
export function unlitBinding(mesh: AbstractMesh | undefined): UnlitBinding {
  if (!mesh) return DEFAULT_BINDING;
  return (mesh.material && materialBindings.get(mesh.material)) ?? bindings.get(mesh) ?? bindings.get(mesh.parent as AbstractMesh) ?? DEFAULT_BINDING;
}
export function hasUnlitBinding(mesh: AbstractMesh): boolean {
  return bindings.has(mesh);
}

const perMeshMaterials = new WeakSet<object>();
/** Marks an unlit Material: each mesh binds its own values, which pooled instances (drawn as their source) cannot. */
export function markPerMeshBindingMaterial(material: object): void {
  perMeshMaterials.add(material);
}
export function hasPerMeshBindings(material: object): boolean {
  return perMeshMaterials.has(material);
}

/** Uniform names: one graph per instance, so fixed names keep every instance's code byte-identical. */
const U = {
  sampler: "unlitTextureSampler",
  matrix: "unlitTextureMatrix",
  color: "unlitColor",
  alpha: "unlitAlpha",
  finish: "unlitFinish",
  tint: "unlitTint",
  geometryCutout: "unlitGeometryCutout",
  msdf: "unlitMsdf",
  msdfField: "unlitMsdfField",
  texel: "unlitTexel",
} as const;

/**
 * Whether lookups of `texture` are taken on its texel grid, into `out` at `offset`, for each axis: 0 when the sampler
 * takes them as they are, else 1 where the texture clamps along the axis and -1 where it repeats.
 *
 * A texture sampled nearest has a grid: the unlit graph finds the texel a UV falls in itself and samples that texel's
 * centre (`UnlitSurfaceBlock`), in place of leaving a UV that falls on the line between two texels to the sampler's
 * rounding. A draw of the image's own texture and a batch that samples the image from a shared page
 * (`layer-image-atlas.ts`) then find the same texel by the same arithmetic on the same UV, whatever the device. A
 * filtered texture, and one that mirrors, has none.
 *
 * The grid's size is the GPU texture's own, which the graph asks the sampler for: the size a texture object records is
 * not always its storage's (Babylon leaves a mip-mapped KTX2 it decoded to plain colour at its last level's).
 */
export function unlitTexelGrid(texture: BaseTexture | null, out: number[] | Float32Array, offset = 0): void {
  out[offset] = out[offset + 1] = 0;
  if (!texture || texture.samplingMode !== Constants.TEXTURE_NEAREST_NEAREST) return;
  const wrapU = texture.wrapU, wrapV = texture.wrapV;
  if ((wrapU !== Constants.TEXTURE_WRAP_ADDRESSMODE && wrapU !== Constants.TEXTURE_CLAMP_ADDRESSMODE) ||
    (wrapV !== Constants.TEXTURE_WRAP_ADDRESSMODE && wrapV !== Constants.TEXTURE_CLAMP_ADDRESSMODE)) return;
  out[offset] = wrapU === Constants.TEXTURE_WRAP_ADDRESSMODE ? -1 : 1;
  out[offset + 1] = wrapV === Constants.TEXTURE_WRAP_ADDRESSMODE ? -1 : 1;
}

/** The last two values of a grid whose image is the whole of the texture a draw samples (no cell of a page). */
export const UNLIT_TEXEL_WHOLE = -1;

const scratchGrid = [0, 0];

/** Whether the mesh's vertex colours carry alpha (Standard's `VERTEXALPHA`). */
function vertexAlpha(mesh: AbstractMesh): boolean {
  return mesh.hasVertexAlpha && mesh.useVertexColors;
}

/**
 * Standard's alpha rules, per mesh: an unlit instance draws opaque, alpha-tested and blended meshes alike, and Babylon
 * reads these for each draw.
 */
export function unlitNeedsBlending(mesh: AbstractMesh): boolean {
  const binding = unlitBinding(mesh);
  const style = overlayVisualStyle(mesh);
  if (style.opacity * style.tint[3] * spriteTintOf(mesh)[3] < 1) return true;
  // Standard's alpha test blends only while the mesh fades (its alpha test and blend); alpha and vertex alpha it ignores.
  if (binding.cutoff > 0 && !binding.blend) return mesh.visibility > 0 && mesh.visibility < 1;
  return binding.blend || binding.alpha < 1 || mesh.visibility < 1 || drawsVertexAlpha(mesh);
}

/** Whether the mesh's vertex colours carry alpha (Standard's `VERTEXALPHA`). */
function drawsVertexAlpha(mesh: AbstractMesh): boolean {
  return mesh.hasVertexAlpha && mesh.useVertexColors && mesh.isVerticesDataPresent(VertexBuffer.ColorKind);
}

/**
 * What the colour draw does with the surface's alpha (`U.alpha.y`): 1 keeps it (the mesh blends by its own rules); 0
 * writes 1 where an alpha-tested surface passes its cutoff. A mesh that blends only because it draws in a Scene Layer's
 * paint order (`drawsInOverlayPaintOrder`) draws as it would unblended: -1 writes 1 (passed cutoff included).
 *
 * A filtered cutout there (Bitmap 2D Text) draws its edge smoothed over one pixel, -2: the coverage alpha-to-coverage
 * writes under MSAA, at any magnification, or keeps it hard (-1) where the Scene says so (`setOverlayHardCutouts`).
 * Either way at any Opacity: the style's fade multiplies it after, so an edge never changes as a fade ends.
 */
export function unlitAlphaUse(mesh: AbstractMesh, binding: UnlitBinding): number {
  const ordered = drawsInOverlayPaintOrder(mesh);
  if (ordered && binding.cutoff > 0 && !binding.blend && !samplesSteppedAlpha(binding.texture))
    return overlayHardCutouts(mesh.getScene()) ? -1 : -2;
  if (unlitNeedsBlending(mesh)) return 1;
  return ordered ? -1 : 0;
}

/**
 * Writes what `mesh`'s unlit draw does with alpha into `out` at `offset` (`U.alpha`): its cutoff, its use of the alpha
 * (`unlitAlphaUse`), and whether the texture's and the vertex colours' alpha count.
 */
export function unlitAlphaRule(mesh: AbstractMesh, binding: UnlitBinding, out: number[] | Float32Array, offset = 0): void {
  out[offset] = binding.cutoff;
  out[offset + 1] = unlitAlphaUse(mesh, binding);
  out[offset + 2] = binding.textureAlpha && binding.texture?.hasAlpha ? 1 : 0;
  out[offset + 3] = vertexAlpha(mesh) ? 1 : 0;
}

/**
 * Writes the field `binding`'s MSDF glyph draws with into `out` at `offset` (`U.msdf`, then `U.msdfField`): its outline's
 * colour and width, then its atlas's distance range and bold weight, and two zeros.
 */
export function unlitMsdfField(binding: UnlitBinding, out: number[] | Float32Array, offset = 0): void {
  const field = binding.msdf;
  out[offset] = field?.strokeColor[0] ?? 0; out[offset + 1] = field?.strokeColor[1] ?? 0; out[offset + 2] = field?.strokeColor[2] ?? 0;
  out[offset + 3] = Math.max(0, field?.strokeWidth ?? 0);
  out[offset + 4] = Math.max(1e-3, field?.distanceRange ?? MSDF_DEFAULT_RANGE);
  out[offset + 5] = Math.max(0, field?.weight ?? 0);
  out[offset + 6] = out[offset + 7] = 0;
}

const scratchRule = [0, 0, 0, 0];
const scratchField = [0, 0, 0, 0, 0, 0, 0, 0];

/** Every per-mesh uniform, bound by the surface block (and again by the frozen-material rebind hook). */
function bindUnlitUniforms(effect: Effect, mesh: AbstractMesh, fallback: BaseTexture | null, textured: boolean, msdf: boolean, mixes: boolean): void {
  const binding = unlitBinding(mesh);
  if (textured) {
    const texture = binding.texture ?? fallback;
    const batch = mixes ? drawBatchTextures(mesh) : undefined;
    if (batch) bindDrawBatchTextures(effect, U.sampler, batch, texture, fallback);
    else effect.setTexture(U.sampler, texture);
    // A batch of several textures carries each member's UVs as its own texture's matrix leaves them.
    if (texture) effect.setMatrix(U.matrix, batch && batch.length > 0 ? Matrix.IdentityReadOnly : texture.getTextureMatrix());
    // The mesh's own grid, over the whole of its texture; a batch carries each member's per vertex.
    unlitTexelGrid(binding.texture, scratchGrid);
    effect.setFloat4(U.texel, scratchGrid[0]!, scratchGrid[1]!, UNLIT_TEXEL_WHOLE, UNLIT_TEXEL_WHOLE);
  }
  effect.setFloat4(U.color, binding.color[0], binding.color[1], binding.color[2], binding.alpha);
  if (msdf) {
    unlitMsdfField(binding, scratchField);
    const [red, green, blue, width, range, weight] = scratchField;
    effect.setFloat4(U.msdf, red!, green!, blue!, width!);
    effect.setFloat4(U.msdfField, range!, weight!, 0, 0);
  }
  unlitAlphaRule(mesh, binding, scratchRule);
  effect.setFloat4(U.alpha, scratchRule[0]!, scratchRule[1]!, textured ? scratchRule[2]! : 0, scratchRule[3]!);
  effect.setFloat4(U.finish, mesh.visibility, 0, 0, 0);
  const { opacity, tint } = overlayVisualStyle(mesh);
  const sprite = spriteTintOf(mesh);
  effect.setFloat4(U.tint, tint[0] * sprite[0], tint[1] * sprite[1], tint[2] * sprite[2], tint[3] * opacity * sprite[3]);
  effect.setFloat(U.geometryCutout, binding.cutoff > 0 && !binding.blend ? 1 : 0);
}

/**
 * Emits an MSDF glyph's coverage from its atlas `sample` at `uv` (Text2D's unlit glyph and the Text Material block share
 * it): the median distance, moved out by `weight` (bold), antialiased over one screen pixel. The field changes by 1 over
 * `range` atlas texels, so one screen pixel spans `range` / (atlas texels per screen pixel) of it, the UV's derivatives
 * giving the texels; that span is held at 1 or more, so a glyph drawn smaller than its field keeps a soft, legible edge
 * instead of thinning to nothing. `alpha` is the outline's coverage (the fill's without one, `stroke` 0) and `fillShare`
 * the fill's part of it, so the colour mixes outline into fill as straight colour: an edge never darkens towards the
 * outline colour where nothing but the fill draws. The derivative sits outside any branch.
 */
export function msdfCoverage(
  state: NodeMaterialBuildState, sample: string, uv: string, sampler: string, range: string, weight: string, stroke: string,
): { alpha: string; fillShare: string } {
  const distance = state._getFreeVariableName("msdfDistance"), texels = state._getFreeVariableName("msdfTexels");
  const screen = state._getFreeVariableName("msdfScreenRange"), fill = state._getFreeVariableName("msdfFill");
  const outline = state._getFreeVariableName("msdfOutline"), share = state._getFreeVariableName("msdfFillShare");
  const vec2 = state._getShaderType(Types.Vector2);
  state.compilationString += `${state._declareLocalVar(distance, Types.Float)} = max(min(${sample}.r, ${sample}.g), min(max(${sample}.r, ${sample}.g), ${sample}.b)) + ${weight};\n`
    + `${state._declareLocalVar(texels, Types.Vector2)} = max(fwidth(${uv}) * ${vec2}(textureSize(${sampler}, 0)), ${vec2}(1e-6));\n`
    + `${state._declareLocalVar(screen, Types.Float)} = max(0.5 * ${range} * (1.0 / ${texels}.x + 1.0 / ${texels}.y), 1.0);\n`
    + `${state._declareLocalVar(fill, Types.Float)} = clamp(${screen} * (${distance} - 0.5) + 0.5, 0.0, 1.0);\n`
    + `${state._declareLocalVar(outline, Types.Float)} = max(${fill}, clamp(${screen} * (${distance} - 0.5 + ${stroke}) + 0.5, 0.0, 1.0));\n`
    + `${state._declareLocalVar(share, Types.Float)} = ${outline} > 0.0 ? ${fill} / ${outline} : 1.0;\n`;
  return { alpha: outline, fillShare: share };
}

/** Vertex: the bound texture's UV transform, as Standard's `diffuseMatrix` (an identity is exact). */
export class UnlitUvBlock extends NodeMaterialBlock {
  constructor(name: string) {
    super(name, Targets.Vertex);
    this.registerInput("uv", Types.Vector2);
    this.registerOutput("output", Types.Vector2);
  }
  get uv() { return this._inputs[0]!; }
  get output() { return this._outputs[0]!; }
  override getClassName(): string { return "UnlitUvBlock"; }
  protected override _buildBlock(state: NodeMaterialBuildState): this {
    super._buildBlock(state);
    state._emitUniformFromString(U.matrix, Types.Matrix);
    state.compilationString += `${state._declareOutput(this.output)} = (${U.matrix} * vec4(${this.uv.associatedVariableName}, 1.0, 0.0)).xy;\n`;
    return this;
  }
}
RegisterClass("BABYLON.UnlitUvBlock", UnlitUvBlock);

/**
 * Interpolates the varying `input` reads at the centroid of a pixel's covered samples instead of the pixel's centre.
 * Under MSAA a pixel on a triangle's edge is shaded once, at its centre, which can lie outside the triangle: its UV is
 * then extrapolated past the triangle's, and a sprite, tile or grid quad samples the texel beyond its frame (an atlas
 * neighbour, or a transparent texel's colour), a faint line along its bounding box.
 */
function interpolateAtCentroid(state: NodeMaterialBuildState, input: NodeMaterialConnectionPoint): void {
  const name = input.associatedVariableName;
  if (!/^v_\w+$/.test(name)) return;
  // The declaration is `varying vec2 v_uv;`, which Babylon's processor turns into `centroid in/out`.
  const declaration = new RegExp(`(^|\\n)varying (\\w+ ${name};)`, "g");
  const shared = state.sharedData;
  shared.varyingDeclaration = shared.varyingDeclaration.replace(declaration, "$1centroid varying $2");
  shared.varyingDeclarationFragment = shared.varyingDeclarationFragment.replace(declaration, "$1centroid varying $2");
}

/**
 * Fragment: Standard's unlit colour and alpha. rgb = colour · [texture rgb] · [vertex rgb], alpha = alpha · [texture a] ·
 * [vertex a], discarded below the cutoff, and 1 where an alpha-tested surface does not blend; also the geometry pass's
 * face normal, from derivatives taken before any discard. Binds every per-mesh uniform of the unlit graph.
 */
export class UnlitSurfaceBlock extends NodeMaterialBlock {
  /** Build-time: the instance samples the bound texture. */
  textured = false;
  /** Build-time: the bound texture is an MSDF atlas (`UnlitMaterialKey.msdf`). */
  msdf = false;
  /** Build-time: the bound texture holds its colour times its alpha (`UnlitMaterialKey.premultiplied`). */
  premultiplied = false;
  /** Build-time: a draw batch samples its members' own textures, up to `DRAW_BATCH_TEXTURES` (not an MSDF atlas). */
  mixes = false;
  /** Build-time: the colour graph, which writes alpha-to-coverage for an alpha-tested mesh under MSAA. */
  coverage = false;
  private fallback: BaseTexture | null = null;

  constructor(name: string) {
    super(name, Targets.Fragment);
    this.registerInput("uv", Types.Vector2, true);
    this.registerInput("vertexColor", Types.Color4, true);
    this.registerInput("worldPosition", Types.Vector4);
    this.registerOutput("rgb", Types.Color3);
    this.registerOutput("a", Types.Float);
    this.registerOutput("faceNormal", Types.Vector3);
  }
  get uv() { return this._inputs[0]!; }
  get vertexColor() { return this._inputs[1]!; }
  get worldPosition() { return this._inputs[2]!; }
  get rgb() { return this._outputs[0]!; }
  get a() { return this._outputs[1]!; }
  get faceNormal() { return this._outputs[2]!; }
  override getClassName(): string { return "UnlitSurfaceBlock"; }

  override isReady(mesh: AbstractMesh): boolean {
    if (!this.textured) return true;
    if (!(unlitBinding(mesh).texture?.isReady() ?? true)) return false;
    return !this.mixes || (drawBatchTextures(mesh)?.every((texture) => texture?.isReady() ?? true) ?? true);
  }

  override bind(effect: Effect, material: NodeMaterial, mesh?: Mesh): void {
    if (!mesh) return;
    bindUnlitUniforms(effect, mesh, this.fallback, this.textured, this.msdf, this.mixes);
    if (this.coverage) effect.setFloat(ALPHA_COVERAGE_UNIFORM, drawsAlphaCoverage(material.getScene().getEngine(), material, mesh) ? 1 : 0);
  }

  protected override _buildBlock(state: NodeMaterialBuildState): this {
    super._buildBlock(state);
    if (this.textured && !this.fallback) {
      this.fallback = whiteTexelView(state.sharedData.nodeMaterial.getScene(), "haptic:unlitFallback");
    }
    // Per-mesh values: the compiler's frozen-material hook rebinds them when Babylon skips frozen forced bindings.
    state.sharedData.forcedBindableBlocks.push(this);
    state.sharedData.blockingBlocks.push(this);
    const vec3 = state._getShaderType(Types.Vector3), vec4 = state._getShaderType(Types.Vector4);
    if (this.textured) state._emit2DSampler(U.sampler);
    state._emitUniformFromString(U.color, Types.Vector4);
    state._emitUniformFromString(U.alpha, Types.Vector4);
    // The mesh's colour and alpha: bound, or a draw batch's own per vertex.
    const meshColor = drawBatchValue(state, DRAW_BATCH_COLOR_KIND, U.color);
    // And its alpha rule.
    const rule = drawBatchValue(state, DRAW_BATCH_ALPHA_KIND, U.alpha);
    state._emitExtension("derivatives", "#extension GL_OES_standard_derivatives : enable");
    const sample = state._getFreeVariableName("unlitSample");
    const position = this.worldPosition.associatedVariableName;
    // The face's side the camera sees, from the drawn position, so a mesh needs no normals; outside any branch, as
    // derivatives need. `UnlitOutputBlock` makes it the outside's.
    state.compilationString += `${state._declareOutput(this.faceNormal)} = normalize(cross(dFdy(${position}.xyz), dFdx(${position}.xyz)));\n`;
    if (this.textured && this.uv.isConnected) interpolateAtCentroid(state, this.uv);
    const vec2 = state._getShaderType(Types.Vector2);
    let uv = this.uv.isConnected ? this.uv.associatedVariableName : `${vec2}(0.0)`;
    const meshUv = uv;
    if (this.textured) {
      // A texture sampled nearest: the texel the UV falls in, found here, and its centre sampled (`unlitTexelGrid`).
      // The grid is the mesh's own, bound or a draw batch's per vertex. Its first two values say how each axis leaves
      // the image (0: no grid; 1 clamps, -1 repeats), scaled by the image's size where the image is a cell of the
      // sampled texture (a page), whose origin the last two then are; they are negative where the image is the whole
      // texture, whose size is the sampler's.
      state._emitUniformFromString(U.texel, Types.Vector4);
      const grid = drawBatchValue(
        state,
        DRAW_BATCH_TEXEL_KIND,
        U.texel,
        this.msdf ? undefined : { define: "HAPTIC_SPRITE_BATCH", varying: spriteBatchVarying(state, SPRITE_BATCH_TEXEL_KIND) },
      );
      const sampled = state._getFreeVariableName("unlitSampledSize"), size = state._getFreeVariableName("unlitGridSize");
      const texel = state._getFreeVariableName("unlitTexelIndex"), lookup = state._getFreeVariableName("unlitLookup");
      const dimensions = (sampler: string) => `vec2(textureSize(${sampler}, 0))`;
      const whole = `${grid}.z < 0.0`;
      const centre = `(max(${grid}.zw, ${vec2}(0.0)) + ${texel} + ${vec2}(0.5)) / ${sampled}`;
      state.compilationString += `${state._declareLocalVar(sampled, Types.Vector2)} = ${dimensions(U.sampler)};\n`;
      if (this.mixes) drawBatchSampled(state, U.sampler, Types.Vector2, sampled, dimensions);
      state.compilationString += `${state._declareLocalVar(size, Types.Vector2)} = ${whole} ? ${sampled} : abs(${grid}.xy);\n`
        + `${state._declareLocalVar(texel, Types.Vector2)} = floor(${uv} * ${size});\n`
        // Outside the image, as the texture's own sampler takes it: to the edge, or around where it repeats.
        + `${texel} = mix(clamp(${texel}, ${vec2}(0.0), ${size} - ${vec2}(1.0)), `
        + `${texel} - ${size} * floor(${texel} / ${size}), step(${grid}.xy, ${vec2}(-0.5)));\n`
        + `${state._declareLocalVar(lookup, Types.Vector2)} = ${grid}.x != 0.0 ? ${centre} : ${uv};\n`;
      uv = lookup;
    }
    state.compilationString += `${state._declareLocalVar(sample, Types.Vector4)} = ${this.textured
      ? `texture2D(${U.sampler}, ${uv})`
      : `${vec4}(1.0)`};\n`;
    if (this.mixes) drawBatchSampled(state, U.sampler, Types.Vector4, sample, (sampler) => `texture2D(${sampler}, ${uv})`);
    if (this.premultiplied) state.compilationString += `${sample}.rgb /= max(${sample}.a, 1.0 / 255.0);\n`;
    const rgb = this.rgb.associatedVariableName, a = this.a.associatedVariableName;
    if (this.msdf) {
      // Text2D's MSDF glyph (`msdfCoverage`): the fill in the colour, over the outline in the outline colour.
      state._emitUniformFromString(U.msdf, Types.Vector4);
      state._emitUniformFromString(U.msdfField, Types.Vector4);
      // The glyph's field: bound, or a draw batch's own per vertex.
      const [outlineKind, fieldKind] = DRAW_BATCH_MSDF_KINDS;
      const outline = drawBatchValue(state, outlineKind, U.msdf), field = drawBatchValue(state, fieldKind, U.msdfField);
      const coverage = msdfCoverage(state, sample, meshUv, U.sampler, `${field}.x`, `${field}.y`, `${outline}.w`);
      state.compilationString += `${state._declareOutput(this.rgb)} = mix(${outline}.rgb, ${meshColor}.rgb, ${coverage.fillShare});\n`;
      state.compilationString += `${state._declareOutput(this.a)} = ${meshColor}.a * ${coverage.alpha};\n`;
    } else {
      state.compilationString += `${state._declareOutput(this.rgb)} = ${meshColor}.rgb * ${sample}.rgb;\n`;
      state.compilationString += `${state._declareOutput(this.a)} = ${meshColor}.a * mix(1.0, ${sample}.a, ${rule}.z);\n`;
    }
    if (this.vertexColor.isConnected) {
      const color = this.vertexColor.associatedVariableName;
      state.compilationString += `#ifdef VERTEXCOLOR_NME\n${rgb} *= ${color}.rgb;\n${a} *= mix(1.0, ${color}.a, ${rule}.w);\n#endif\n`;
    }
    // A mesh blended only for its paint order (`unlitAlphaUse` -2) keeps a cutout's edge as its coverage.
    const coverage = this.coverage ? coverageClip(state, a, `${rule}.x`, `${rule}.y < -1.5`) : null;
    if (!coverage) state.compilationString += `if (${a} < ${rule}.x) { discard; }\n`;
    state.compilationString += `if (${rule}.y < -0.5) { ${a} = ${coverage ? `${rule}.y < -1.5 ? ${coverage} : 1.0` : "1.0"}; }\n`
      + `else if (${rule}.x > 0.0 && ${rule}.y < 0.5) { ${a} = 1.0; }\n`;
    state.compilationString += `${rgb} = max(${rgb}, ${vec3}(0.0));\n`;
    return this;
  }

  override dispose(): void {
    this.fallback?.dispose();
    this.fallback = null;
    super.dispose();
  }
}
RegisterClass("BABYLON.UnlitSurfaceBlock", UnlitSurfaceBlock);

/** Fragment, after image processing: Standard's `alpha *= visibility`, then the overlay style's tint. */
export class UnlitFinishBlock extends NodeMaterialBlock {
  constructor(name: string) {
    super(name, Targets.Fragment);
    this.registerInput("input", Types.Color4);
    this.registerOutput("output", Types.Color4);
  }
  get input() { return this._inputs[0]!; }
  get output() { return this._outputs[0]!; }
  override getClassName(): string { return "UnlitFinishBlock"; }
  protected override _buildBlock(state: NodeMaterialBuildState): this {
    super._buildBlock(state);
    state._emitUniformFromString(U.finish, Types.Vector4);
    state._emitUniformFromString(U.tint, Types.Vector4);
    // The overlay style's tint: bound, or a draw batch's own per vertex.
    const tint = drawBatchValue(state, DRAW_BATCH_TINT_KIND, U.tint);
    const finish = spriteBatchValue(state, SPRITE_BATCH_FINISH_KIND, U.finish);
    const output = this.output.associatedVariableName;
    state.compilationString += `${state._declareOutput(this.output)} = ${this.input.associatedVariableName};\n`;
    // A world sprite batch's finish carries each sprite's Tint: its alpha in x, and in yzw what it takes from the colour.
    state.compilationString += `${output}.a *= ${finish}.x;\n#ifdef HAPTIC_SPRITE_BATCH\n${output}.rgb *= vec3(1.0) - ${finish}.yzw;\n#endif\n${output} *= ${tint};\n`;
    return this;
  }
}
RegisterClass("BABYLON.UnlitFinishBlock", UnlitFinishBlock);

/**
 * The colour output with Standard's unlit geometry encodings (`default.fragment`): view depth, normalized view depth,
 * the derivative face normal, no reflectivity and object ID, each scaled by Standard's `writeGeometryInfo` (1 for an
 * alpha-tested surface, else alpha above 0.4). The normal is the one of the side the camera sees, turned round on a back
 * face as Standard's two-sided lighting does: the face's outside, from behind too, as a lit Material writes, so Scene
 * Normal does not change between an unlit surface and a lit one that face the same way. A mirrored view (a Scene's
 * `_mirroredCameraPosition`) needs no factor of its own, as Standard has: it turns the derivatives' normal away from the
 * camera, and also makes `gl_FrontFacing` false on the outside, since Babylon then swaps the culled side and leaves the
 * front one, so the turn on a back face puts it right.
 */
export class UnlitOutputBlock extends FragmentOutputBlock {
  /** Lit by the Scene's lights, which can be brighter than a scene color holds. Set before the build. */
  lit = false;
  constructor(name: string) {
    super(name);
    /** View-space position, transformed per vertex as Standard's `vViewPos` is. */
    this.registerInput("geometryViewPosition", Types.Vector4);
    this.registerInput("geometryNormal", Types.Vector3);
    this.registerInput("geometryCamera", Types.Vector4);
  }
  get geometryViewPosition() { return this.getInputByName("geometryViewPosition")!; }
  get geometryNormal() { return this.getInputByName("geometryNormal")!; }
  get geometryCamera() { return this.getInputByName("geometryCamera")!; }
  override getClassName(): string { return "UnlitOutputBlock"; }
  override prepareDefines(defines: NodeMaterialDefines, nodeMaterial: NodeMaterial): void {
    super.prepareDefines(defines, nodeMaterial);
    declareNormalizedViewDepth(defines);
  }

  protected override _buildBlock(state: NodeMaterialBuildState): this {
    super._buildBlock(state);
    if (this.lit) emitSceneColorLimit(state);
    state._emitUniformFromString(U.geometryCutout, Types.Float);
    const vec4 = state._getShaderType(Types.Vector4);
    const color = this.rgba.isConnected ? this.rgba.associatedVariableName : "";
    const info = state._getFreeVariableName("unlitGeometryInfo");
    const normal = state._getFreeVariableName("unlitGeometryNormal");
    const viewPosition = this.geometryViewPosition.associatedVariableName;
    const camera = this.geometryCamera.associatedVariableName;
    state.compilationString += `#ifdef PREPASS\n`
      + `${state._declareLocalVar(info, Types.Float)} = ${color}.a > 0.4 ? 1.0 : 0.0;\n`
      + `if (${U.geometryCutout} > 0.5) { ${info} = 1.0; }\n`
      + `${state._declareLocalVar(normal, Types.Vector3)} = ${this.geometryNormal.associatedVariableName};\n`
      + `if (!${surfaceFrontFacing(state)}) { ${normal} = -${normal}; }\n#endif\n`;
    for (const [define, value] of [
      ["PREPASS_OBJECT_ID", `encodeObjectId(objectId) * ${info}`],
      ["PREPASS_DEPTH", `${vec4}(${geometryViewDepthGlsl(state.sharedData.scene.getEngine().getCaps(), `${viewPosition}.z`)}, 0.0, 0.0, ${info})`],
      ["PREPASS_NORMALIZED_VIEW_DEPTH", `${vec4}((${viewPosition}.z - ${camera}.y) / (${camera}.z - ${camera}.y), 0.0, 0.0, ${info})`],
      ["PREPASS_WORLD_NORMAL", `${vec4}(${normal} * 0.5 + 0.5, ${info})`],
      ["PREPASS_REFLECTIVITY", `${vec4}(0.0, 0.0, 0.0, 1.0) * ${info}`],
    ]) state.compilationString += geometryOutputWrite(define!, value!);
    return this;
  }
}
RegisterClass("BABYLON.UnlitOutputBlock", UnlitOutputBlock);
