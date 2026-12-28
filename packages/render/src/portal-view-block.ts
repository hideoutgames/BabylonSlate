import {
  NodeMaterialBlockConnectionPointTypes as Types,
} from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockConnectionPointTypes";
import { NodeMaterialBlockTargets } from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockTargets";
import type { NodeMaterial, NodeMaterialDefines } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { NodeMaterialBlock } from "@babylonjs/core/Materials/Node/nodeMaterialBlock";
import type { NodeMaterialBuildState } from "@babylonjs/core/Materials/Node/nodeMaterialBuildState";
import type { Effect } from "@babylonjs/core/Materials/effect";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { RegisterClass } from "@babylonjs/core/Misc/typeStore";
import "@babylonjs/core/Shaders/ShadersInclude/helperFunctions";
import type { MaterialPlumbing } from "./material-block-registry";
import { existingPortalFallbackTexture, portalSurfaceBinding, portalViewer } from "./portal-surface-state";

const scratchOffset = new Matrix();
const scratchMatrix = new Matrix();

/**
 * The opening's own UV, point and front normal under a pixel, whatever geometry covers it: where the view ray meets the
 * opening's plane. The normal is written where something reads it.
 */
export class PortalOpeningBlock extends NodeMaterialBlock {
  private define = "";
  private readonly names: Record<"eye" | "center" | "normal" | "across" | "up", string> = { eye: "", center: "", normal: "", across: "", up: "" };

  constructor(name: string) {
    super(name, NodeMaterialBlockTargets.Fragment);
    this.registerInput("worldPosition", Types.Vector4);
    this.registerInput("meshUv", Types.Vector2);
    this.registerInput("meshNormal", Types.Vector3, true);
    this.registerOutput("uv", Types.Vector2);
    this.registerOutput("point", Types.Vector3);
    this.registerOutput("normal", Types.Vector3);
  }

  get worldPosition() { return this._inputs[0]!; }
  get meshUv() { return this._inputs[1]!; }
  /** The mesh's world normal, which one that is no Portal's (a preview) keeps. Wired when `normal` is read. */
  get meshNormal() { return this._inputs[2]!; }
  /** V is 0 at the opening's top, as on a Plane mesh. */
  get uv() { return this._outputs[0]!; }
  /** The point of the opening, relative to the pass's floating origin. */
  get point() { return this._outputs[1]!; }
  /** The opening's front in the world: what stands in for it nearer the eye faces the eye instead. */
  get normal() { return this._outputs[2]!; }

  override getClassName(): string { return "PortalOpeningBlock"; }

  override prepareDefines(defines: NodeMaterialDefines, _material: NodeMaterial, mesh?: AbstractMesh): void {
    defines.setValue(this.define, !!portalSurfaceBinding(mesh), true);
  }

  override bind(effect: Effect, material: NodeMaterial, mesh?: AbstractMesh): void {
    const binding = portalSurfaceBinding(mesh);
    if (!binding) return;
    const scene = material.getScene();
    // Positions arrive relative to the pass's floating origin: so do the eye and the opening.
    const origin = scene.floatingOriginOffset, eye = scene.activeCamera?.globalPosition ?? origin;
    const { center, normal, halfWidth: across, halfHeight: up } = binding;
    effect.setFloat3(this.names.eye, eye.x - origin.x, eye.y - origin.y, eye.z - origin.z);
    effect.setFloat3(this.names.center, center.x - origin.x, center.y - origin.y, center.z - origin.z);
    effect.setFloat3(this.names.normal, normal.x, normal.y, normal.z);
    const width = across.lengthSquared() || 1, height = up.lengthSquared() || 1;
    effect.setFloat3(this.names.across, across.x / width, across.y / width, across.z / width);
    effect.setFloat3(this.names.up, up.x / height, up.y / height, up.z / height);
  }

  protected override _buildBlock(state: NodeMaterialBuildState): this {
    super._buildBlock(state);
    this.define = state._getFreeDefineName("HAPTIC_PORTAL_OPENING");
    state.sharedData.blocksWithDefines.push(this);
    state.sharedData.bindableBlocks.push(this);
    const n = this.names;
    for (const key of Object.keys(n) as (keyof typeof n)[]) {
      n[key] = state._getFreeVariableName(`hapticPortal${key[0]!.toUpperCase()}${key.slice(1)}`);
      state._emitUniformFromString(n[key], Types.Vector3);
    }
    const position = `${this.worldPosition.associatedVariableName}.xyz`;
    const uv = this.uv.associatedVariableName, point = this.point.associatedVariableName;
    const ray = state._getFreeVariableName("hapticPortalRay"), along = state._getFreeVariableName("hapticPortalAlong");
    state.compilationString += `${state._declareOutput(this.uv)} = ${this.meshUv.associatedVariableName};\n`
      + `${state._declareOutput(this.point)} = ${position};\n`
      + `#ifdef ${this.define}\n`
      + `vec3 ${ray} = ${position} - ${n.eye};\n`
      + `float ${along} = dot(${ray}, ${n.normal});\n`
      // A point of the opening itself keeps its place; only what stands in for it nearer the eye is carried on.
      + `if (${along} < -1e-6) ${point} = ${n.eye} + ${ray} * (dot(${n.center} - ${n.eye}, ${n.normal}) / ${along});\n`
      + `${uv} = vec2(0.5 + 0.5 * dot(${point} - ${n.center}, ${n.across}), 0.5 - 0.5 * dot(${point} - ${n.center}, ${n.up}));\n`
      + "#endif\n";
    if (this.meshNormal.isConnected) {
      const normal = state._declareOutput(this.normal);
      state.compilationString += `#ifdef ${this.define}\n${normal} = ${n.normal};\n#else\n${normal} = ${this.meshNormal.associatedVariableName};\n#endif\n`;
    }
    return this;
  }
}
RegisterClass("BABYLON.PortalOpeningBlock", PortalOpeningBlock);

/** Adds the opening's own UV and the point under each pixel to `plumbing`'s surface geometry. */
export function createPortalOpening(name: string, created: NodeMaterialBlock[], plumbing: MaterialPlumbing): PortalOpeningBlock {
  const opening = new PortalOpeningBlock(`${name}_portalOpening`);
  plumbing.worldPosition!.connectTo(opening.worldPosition);
  plumbing.uv!.connectTo(opening.meshUv);
  created.push(opening);
  return opening;
}

/** How far, in pixels, to move inward from the rim that `at` (0 to 1 across the opening) nears: `reach` pixels in at least. */
const RIM_GLSL = `vec2 hapticPortalRim(float at, float reach) {
  vec2 across = vec2(dFdx(at), dFdy(at));
  float rate = length(across);
  if (rate < 1e-9) return vec2(0.0);
  float low = at / rate, high = (1.0 - at) / rate, middle = 0.5 * (low + high);
  float inward = low < high ? clamp(reach - low, 0.0, max(middle - low, 0.0)) : -clamp(reach - high, 0.0, max(middle - high, 0.0));
  return across / rate * inward;
}
`;

/**
 * What lies through the portal, in the colour of the pass that draws the surface: its picture's texel at this pixel,
 * bit for bit, plus Emissive. In the picture the far portal's plane cuts the ground where the surface meets it, so a
 * pixel on that edge mixes in what lies beyond: at the opening's rim the next whole pixel inward is taken instead. A viewer the portal drew no picture for finds its place in the last one drawn. Without
 * any, the surface is black; on a mesh that is no Portal's (a preview) it is a plain grey,
 * or Emissive alone.
 */
export class PortalViewBlock extends NodeMaterialBlock {
  private define = "";
  private sampler = "";
  private matrix = "";
  private parameters = "";
  private pixel = "";
  private bounds = "";

  constructor(name: string) {
    super(name, NodeMaterialBlockTargets.Fragment);
    this.registerInput("point", Types.Vector3);
    this.registerInput("uv", Types.Vector2);
    this.registerInput("offset", Types.Vector2, true);
    this.registerInput("emissive", Types.Color3, true);
    this.registerOutput("color", Types.Color3);
  }

  get point() { return this._inputs[0]!; }
  get uv() { return this._inputs[1]!; }
  get offset() { return this._inputs[2]!; }
  get emissive() { return this._inputs[3]!; }
  get color() { return this._outputs[0]!; }

  override getClassName(): string { return "PortalViewBlock"; }

  override prepareDefines(defines: NodeMaterialDefines, _material: NodeMaterial, mesh?: AbstractMesh): void {
    defines.setValue(this.define, !!portalSurfaceBinding(mesh), true);
  }

  override bind(effect: Effect, material: NodeMaterial, mesh?: AbstractMesh): void {
    const scene = material.getScene();
    const linear = scene.imageProcessingConfiguration.applyByPostProcess;
    const binding = portalSurfaceBinding(mesh);
    if (!binding) {
      effect.setFloat4(this.parameters, 0, linear ? 0 : 1, 0, 0);
      return;
    }
    const own = binding.pictures.get(portalViewer(scene));
    const picture = own ?? binding.last;
    if (!picture?.texture.getInternalTexture()) {
      const fallback = existingPortalFallbackTexture(scene);
      if (fallback) effect.setTexture(this.sampler, fallback);
      effect.setFloat4(this.parameters, 0, linear ? 0 : 1, 0, 0);
      return;
    }
    effect.setTexture(this.sampler, picture.texture);
    // The pass's colour may have changed since a kept picture drew (Scene Linear switched): it is decoded or encoded.
    effect.setFloat4(this.parameters, own ? 1 : 2, linear ? 0 : 1, picture.gammaSpace ? 1 : 0, picture.rim);
    const { bounds } = picture;
    effect.setFloat4(this.bounds, bounds[0], bounds[1], bounds[2], bounds[3]);
    if (own) {
      effect.setFloat2(this.pixel, 1 / own.viewWidth, 1 / own.viewHeight);
      return;
    }
    const offset = scene.floatingOriginOffset, origin = picture.origin;
    Matrix.TranslationToRef(offset.x - origin.x, offset.y - origin.y, offset.z - origin.z, scratchOffset);
    scratchOffset.multiplyToRef(picture.viewProjection, scratchMatrix);
    effect.setMatrix(this.matrix, scratchMatrix);
  }

  protected override _buildBlock(state: NodeMaterialBuildState): this {
    super._buildBlock(state);
    this.define = state._getFreeDefineName("HAPTIC_PORTAL_VIEW");
    this.sampler = state._getFreeVariableName("hapticPortalSampler");
    this.matrix = state._getFreeVariableName("hapticPortalViewProjection");
    this.parameters = state._getFreeVariableName("hapticPortalParameters");
    this.pixel = state._getFreeVariableName("hapticPortalPixel");
    this.bounds = state._getFreeVariableName("hapticPortalBounds");
    state.sharedData.blocksWithDefines.push(this);
    state.sharedData.bindableBlocks.push(this);
    state._emit2DSampler(this.sampler, this.define);
    state._emitUniformFromString(this.matrix, Types.Matrix);
    state._emitUniformFromString(this.parameters, Types.Vector4);
    state._emitUniformFromString(this.pixel, Types.Vector2);
    state._emitUniformFromString(this.bounds, Types.Vector4);
    state._emitFunction("hapticPortalRim", RIM_GLSL, "Portal rim");
    state._emitFunctionFromInclude("helperFunctions", "Portal view colour");
    const clip = state._getFreeVariableName("hapticPortalClip"), uv = state._getFreeVariableName("hapticPortalUv");
    const output = this.color.associatedVariableName, p = this.parameters;
    // The stand-in is black under a glow, which then shows as it is.
    let code = `${state._declareOutput(this.color)} = vec3(${this.emissive.isConnected ? "0.0" : "0.18"});\n`
      + `if (${p}.y > 0.5) ${output} = toGammaSpace(${output});\n`
      + `#ifdef ${this.define}\n${output} = vec3(0.0);\nif (${p}.x > 0.5) {\n`
      + `vec2 ${uv} = (gl_FragCoord.xy + hapticPortalRim(${this.uv.associatedVariableName}.x, ${p}.w) + hapticPortalRim(${this.uv.associatedVariableName}.y, ${p}.w)) * ${this.pixel};\n`
      + `if (${p}.x > 1.5) { vec4 ${clip} = ${this.matrix} * vec4(${this.point.associatedVariableName}, 1.0); ${uv} = vec2(0.5) + 0.5 * ${clip}.xy / max(${clip}.w, 1e-6); }\n`
      // Past what was drawn for this opening the picture holds nothing of it.
      + (this.offset.isConnected ? `${uv} = clamp(${uv} + ${this.offset.associatedVariableName}, ${this.bounds}.xy, ${this.bounds}.zw);\n` : "")
      + `${output} = textureLod(${this.sampler}, ${uv}, 0.0).rgb;\n`
      + `if (${p}.z != ${p}.y) ${output} = ${p}.z > 0.5 ? toLinearSpace(${output}) : toGammaSpace(${output});\n}\n#endif\n`;
    if (this.emissive.isConnected) {
      // Added as light; where there is none the picture stays bit for bit.
      const emissive = this.emissive.associatedVariableName;
      code += `if (any(greaterThan(${emissive}, vec3(0.0)))) ${output} = ${p}.y > 0.5 ? toGammaSpace(toLinearSpace(${output}) + ${emissive}) : ${output} + ${emissive};\n`;
    }
    state.compilationString += code;
    return this;
  }
}
RegisterClass("BABYLON.PortalViewBlock", PortalViewBlock);
