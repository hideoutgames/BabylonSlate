import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { Constants } from "@babylonjs/core/Engines/constants";
import type { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import type { Effect } from "@babylonjs/core/Materials/effect";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import { Material } from "@babylonjs/core/Materials/material";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { ObjectRenderer } from "@babylonjs/core/Rendering/objectRenderer";
import type { Scene } from "@babylonjs/core/scene";
import { NodeMaterialBlock } from "@babylonjs/core/Materials/Node/nodeMaterialBlock";
import { NodeMaterialBlockConnectionPointTypes as Types } from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockConnectionPointTypes";
import { NodeMaterialBlockTargets as Targets } from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockTargets";
import type { NodeMaterialBuildState } from "@babylonjs/core/Materials/Node/nodeMaterialBuildState";
import { RegisterClass } from "@babylonjs/core/Misc/typeStore";
import { RegisterEnginesExtensionsEngineAlphaToCoverage } from "@babylonjs/core/Engines/Extensions/engine.alphaToCoverage.pure";

/**
 * Alpha-to-coverage for alpha-tested surfaces under MSAA. A colour draw of a registered Material
 * (`registerAlphaToCoverage`) into a multisampled target turns the engine's alpha-to-coverage on, and its shader writes a
 * coverage alpha instead of discarding at the cutoff: the clip value sharpened to about one pixel around the cutoff
 * (`(value − cutoff) / fwidth(value) + 0.5`), so each sample keeps the surface where it lies inside the cutoff and
 * edges are smoothed like geometric ones. Every other draw (any other Material, a single-sample target, a blended
 * draw, a full-screen pass after an objects pass) runs with it off and discards below the cutoff as before.
 *
 * The shader picks by the uniform `hapticAlphaCoverage` (1 under MSAA), so turning MSAA on or off compiles nothing.
 *
 * The coverage is no opacity: kept as a pixel's alpha, it would let what lies behind the canvas show through the smoothed
 * edges. So a view cleared opaque masks the alpha of these draws (the GPU takes the coverage from the shader's alpha
 * before the mask) and stays opaque; one cleared see-through would need the alpha and keeps it.
 */

/** Uniform the coverage clip reads: x 1 while the draw writes coverage. */
export const ALPHA_COVERAGE_UNIFORM = "hapticAlphaCoverage";

type CoverageEngine = AbstractEngine & {
  setAlphaToCoverage?(enable: boolean): void;
  getAlphaToCoverage?(): boolean;
  readonly currentSampleCount?: number;
  _gl?: WebGL2RenderingContext;
  _colorWrite: boolean;
  _colorWriteChanged: boolean;
  _applyColorWriteState(): void;
  /** Set by `guardAlphaToCoverage`, once per Engine. */
  hapticCoverageGuard?: true;
  /** A pass of a view cleared opaque draws now. */
  hapticOpaquePass?: boolean;
  /** Draws write their color and leave the target's alpha alone. */
  hapticKeepsAlpha?: boolean;
};

/** Registered Materials, each with which of its meshes alpha-test (every mesh when omitted). */
const coverageMaterials = new WeakMap<Material, ((mesh: AbstractMesh) => boolean) | null>();
let installed = false;

/**
 * Whether this draw, of `mesh` with `material` into the bound target, writes coverage: a registered Material, for a
 * mesh it alpha-tests, into a multisampled target.
 */
export function drawsAlphaCoverage(engine: AbstractEngine, material: Material | null | undefined, mesh?: AbstractMesh): boolean {
  if (!material) return false;
  const accepts = coverageMaterials.get(material);
  if (accepts === undefined || (accepts && (!mesh || !accepts(mesh)))) return false;
  return drawsMultisampled(engine);
}

/** Whether `engine` draws into a multisampled target now. */
function drawsMultisampled(engine: AbstractEngine): boolean {
  return ((engine as CoverageEngine).currentSampleCount ?? 1) > 1;
}

function install(): void {
  if (installed) return;
  installed = true;
  RegisterEnginesExtensionsEngineAlphaToCoverage();
  // Every Material's bind ends here, once per draw: each draw sets the state its own Material needs.
  type AfterBind = (this: Material, mesh?: AbstractMesh, effect?: Effect | null, subMesh?: unknown) => void;
  const prototype = Material.prototype as unknown as { _afterBind: AfterBind };
  const afterBind = prototype._afterBind;
  prototype._afterBind = function (this: Material, mesh, effect, subMesh) {
    const engine = this.getScene().getEngine();
    setCoverage(engine, drawsAlphaCoverage(engine, this, mesh));
    afterBind.call(this, mesh, effect, subMesh);
  };
}

/**
 * Whether `texture` is sampled nearest both ways (magnified and minified): its alpha steps at texel edges, so a coverage
 * clip has no edge to smooth. It would only write the transparent texels just outside each cutout edge, at about 0.1
 * coverage in their own colour (usually black), wherever a pixel's 2 × 2 neighbours sample an opaque texel; past a
 * quad's edge they extrapolate its UVs into an atlas's next cell. Draws of such a texture discard at the cutoff instead.
 */
export function samplesSteppedAlpha(texture: BaseTexture | null | undefined): boolean {
  const mode = texture?.samplingMode;
  return mode === Constants.TEXTURE_NEAREST_NEAREST || mode === Constants.TEXTURE_NEAREST_NEAREST_MIPNEAREST ||
    mode === Constants.TEXTURE_NEAREST_NEAREST_MIPLINEAR;
}

/**
 * Lets `material`'s colour draws use alpha-to-coverage under MSAA, for the meshes `accepts` (all when omitted); its
 * graph writes the coverage (`CoverageClipBlock`, or the unlit surface's own clip).
 */
export function registerAlphaToCoverage(material: Material, accepts?: (mesh: AbstractMesh) => boolean): void {
  install();
  coverageMaterials.set(material, accepts ?? null);
}

/**
 * The coverage clip: `value` against `cutoff`, writing the coverage alpha last while the uniform says so. While `soft`
 * (a GLSL condition) holds, it keeps the edge as the coverage clip does without writing coverage: the caller blends
 * with the returned coverage variable instead.
 */
export function coverageClip(state: NodeMaterialBuildState, value: string, cutoff: string, soft?: string): string {
  state._emitUniformFromString(ALPHA_COVERAGE_UNIFORM, Types.Float);
  const coverage = state._getFreeVariableName("hapticCoverage");
  // The derivative is taken first, outside the branches.
  state.compilationString += `${state._declareLocalVar(coverage, Types.Float)} = clamp((${value} - ${cutoff}) / max(fwidth(${value}), 0.0001) + 0.5, 0.0, 1.0);\n`
    + `if (${ALPHA_COVERAGE_UNIFORM} > 0.5${soft ? ` || ${soft}` : ""}) { if (${coverage} <= 0.0) { discard; } } else if (${value} < ${cutoff}) { discard; }\n`;
  // The geometry pass draws the Material too, into its own attachments (`PREPASS`), single-sample.
  state._injectAtEnd += `#ifndef PREPASS\nif (${ALPHA_COVERAGE_UNIFORM} > 0.5) { gl_FragColor.a = ${coverage}; }\n#endif\n`;
  return coverage;
}

/**
 * Lets the draws of `renderer`, an objects pass of a view of `scene`, write coverage, which ends with the pass. A view
 * cleared opaque keeps its alpha.
 */
export function drawAlphaCoverage(scene: Scene, renderer: ObjectRenderer): void {
  const engine = scene.getEngine() as CoverageEngine;
  guardAlphaToCoverage(engine);
  renderer.onBeforeRenderingManagerRenderObservable.add(() => { engine.hapticOpaquePass = scene.clearColor.a >= 1; });
  renderer.onFinishRenderingObservable.add(() => {
    engine.hapticOpaquePass = false;
    endAlphaToCoverage(engine);
  });
}

/**
 * Turns alpha-to-coverage off on `engine`: after an objects pass (full-screen passes bind no Material) and before a
 * blended draw that binds none (sprites, particles), which set their own alpha mode.
 */
export function endAlphaToCoverage(engine: AbstractEngine): void {
  setCoverage(engine, false);
}

/**
 * Sets `engine`'s alpha-to-coverage only when it changes. A context starts with it off, so draws that never write coverage
 * make no GL call at all (Babylon's own cache still issues the first `disable` on each context).
 */
function setCoverage(engine: AbstractEngine, enable: boolean): void {
  const coverage = engine as CoverageEngine;
  if ((coverage.getAlphaToCoverage?.() ?? false) !== enable) coverage.setAlphaToCoverage?.(enable);
  const keepsAlpha = enable && coverage.hapticOpaquePass === true;
  if ((coverage.hapticKeepsAlpha ?? false) === keepsAlpha) return;
  coverage.hapticKeepsAlpha = keepsAlpha;
  coverage._colorWriteChanged = true;
  coverage._applyColorWriteState();
}

/**
 * Ends alpha-to-coverage whenever `engine` starts blending: a blended draw never also writes coverage. And gives its color
 * mask the alpha of its own (`hapticKeepsAlpha`), which Babylon turns on and off with the color.
 */
function guardAlphaToCoverage(engine: CoverageEngine): void {
  if (engine.hapticCoverageGuard) return;
  engine.hapticCoverageGuard = true;
  engine._applyColorWriteState = function (this: CoverageEngine) {
    if (!this._colorWriteChanged) return;
    this._colorWriteChanged = false;
    const write = this._colorWrite;
    this._gl?.colorMask(write, write, write, write && !this.hapticKeepsAlpha);
  };
  const setAlphaMode = engine.setAlphaMode.bind(engine);
  // Its parameters by name: a rest list is made for every draw.
  engine.setAlphaMode = (mode, noDepthWriteChange, targetIndex) => {
    if (mode !== Constants.ALPHA_DISABLE) endAlphaToCoverage(engine);
    setAlphaMode(mode, noDepthWriteChange, targetIndex);
  };
}

/**
 * Fragment: an alpha clip. Below the cutoff it discards; in a colour variant (`coverage`) a draw that writes coverage
 * instead discards only outside the sharpened edge and writes the coverage alpha to the colour output last.
 */
export class CoverageClipBlock extends NodeMaterialBlock {
  /** Build-time: the colour variant, whose output alpha becomes the coverage. Pass variants only discard. */
  coverage = false;
  constructor(name: string) {
    super(name, Targets.Fragment, true);
    this.registerInput("value", Types.Float, true);
    this.registerInput("cutoff", Types.Float, true);
  }
  get value() { return this._inputs[0]!; }
  get cutoff() { return this._inputs[1]!; }
  override getClassName(): string { return "CoverageClipBlock"; }
  override bind(effect: Effect, nodeMaterial: NodeMaterial): void {
    if (this.coverage) effect.setFloat(ALPHA_COVERAGE_UNIFORM, drawsAlphaCoverage(nodeMaterial.getScene().getEngine(), nodeMaterial) ? 1 : 0);
  }
  protected override _buildBlock(state: NodeMaterialBuildState): this {
    super._buildBlock(state);
    state.sharedData.hints.needAlphaTesting = true;
    if (!this.cutoff.isConnected || !this.value.isConnected) return this;
    const value = this.value.associatedVariableName, cutoff = this.cutoff.associatedVariableName;
    if (!this.coverage) {
      state.compilationString += `if (${value} < ${cutoff}) { discard; }\n`;
      return this;
    }
    state.sharedData.forcedBindableBlocks.push(this);
    coverageClip(state, value, cutoff);
    return this;
  }
}
RegisterClass("BABYLON.CoverageClipBlock", CoverageClipBlock);
