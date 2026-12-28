import {
  NodeMaterialBlockConnectionPointTypes as Types,
} from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockConnectionPointTypes";
import { NodeMaterialBlockTargets } from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockTargets";
import { NodeMaterial, type NodeMaterialDefines } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { NodeMaterialBlock } from "@babylonjs/core/Materials/Node/nodeMaterialBlock";
import type { Effect } from "@babylonjs/core/Materials/effect";
import type { Material } from "@babylonjs/core/Materials/material";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { NodeMaterialBuildState } from "@babylonjs/core/Materials/Node/nodeMaterialBuildState";
import { RegisterClass } from "@babylonjs/core/Misc/typeStore";
import {
  meshVertexWaves, WATER_BLEND_ATTRIBUTE_CONDITION, WATER_BLEND_DEFINE, WATER_CLOCK_UNIFORM, WATER_EYE_UNIFORM, WATER_FFT_DEFINE, WATER_FFT_SAMPLER, WATER_FOLLOW_HANDOFF, WATER_GPU_WAVES_DEFINE,
  WATER_HOST_FOAM_UNIFORM, WATER_HOST_HANDOFF, WATER_HOST_SAMPLER, WATER_HOST_VARYING, WATER_HOST_WAVES_DEFINE, HOST_FFT_UNIFORMS,
  WATER_NODE_FOAM_UNIFORM, WATER_NODE_SUN_UNIFORM, WATER_NODE_VARYING, WATER_SURFACE_SAMPLER, WATER_VERTEX_WAVE_UNIFORMS, WATER_WAVES_HANDOFF, waterWaveBlockSource, waterWaveNodeSources,
} from "./water-material";
import { declareWaterAttributes, isBlendingWaterSurface, isWaterSurfaceMesh, WATER_DEPTH_PRE_PASS_DEFINE, WATER_SURFACE_DEFINE } from "./water-surface-block";
import { WATER_DEBUG_NO_WAVES_DEFINE, waterDebugOff } from "./water-debug";

/** Varyings of the rest point (without the grid's recentring) and world normal the fragment stage samples the spectrum at. */
const WATER_NODE_REST_VARYING = "vHapticWaterRest";
const WATER_NODE_NORMAL_VARYING = "vHapticWaterRestNormal";
/** Varying of the vertex stage's Offset, for a graph that also reads it per pixel. */
const WATER_NODE_OFFSET_VARYING = "vHapticWaterOffset";

/** Declares a 2D-array sampler once per stage, under `HAPTIC_WATER_GPU_WAVES` (high precision: GLSL ES has no default). */
function declareArraySampler(state: NodeMaterialBuildState, name: string, define = WATER_GPU_WAVES_DEFINE): void {
  if (state.samplers.includes(name)) return;
  state.samplers.push(name);
  state._samplerDeclaration += `#ifdef ${define}\nuniform highp sampler2DArray ${name};\n#endif\n`;
}

/**
 * The FFT ocean for Custom Material water on the GPU, the counterpart of built-in shading's waves: a water mesh whose
 * material holds this block keeps a static rest grid and uploads no vertex data per frame. Its vertex stage displaces
 * the rest point with the same source as built-in shading (`waterWaveBlockSource`) from the same uniforms
 * (`WaterVertexWaves.bind`): Offset feeds World Position Offset, so every pass that compiles the graph (depth pre-pass,
 * shadows, outlines, captures) displaces identically. Its fragment stage samples every cascade per pixel as built-in
 * water does (`waterWaveNodeSources`): Normal (the displaced surface's, from the spectrum's slopes over the mesh's base
 * normal), Wave Height, Crest Foam (FFT-Ocean's whitecaps from the persistent turbulence, with the asset's Crest
 * Foam and Foam Amount) and Subsurface (FFT-Ocean's light through the crests, with the asset's Subsurface). A vertex
 * consumer of Normal or Wave Height reads the vertex's values instead. Meshes that are not such a water surface (a material preview, a mesh without the water vertex data) get no displacement, Height,
 * Crest Foam, Subsurface and Simulation Time 0, and the world normal they came with.
 */
export class WaterWavesBlock extends NodeMaterialBlock {
  constructor(name: string) {
    super(name, NodeMaterialBlockTargets.VertexAndFragment);
    this.registerInput("worldPosition", Types.Vector4);
    this.registerInput("worldNormal", Types.Vector3, true);
    this.registerInput("localPosition", Types.Vector3);
    this.registerInput("world", Types.Matrix);
    this.registerOutput("position", Types.Vector4, NodeMaterialBlockTargets.Vertex);
    this.registerOutput("offset", Types.Vector3, NodeMaterialBlockTargets.Vertex);
    this.registerOutput("height", Types.Float);
    this.registerOutput("normal", Types.Vector3);
    this.registerOutput("time", Types.Float);
    this.registerOutput("crestFoam", Types.Float, NodeMaterialBlockTargets.Fragment);
    this.registerOutput("subsurface", Types.Float, NodeMaterialBlockTargets.Fragment);
    this.registerOutput("edgeTurbulence", Types.Float, NodeMaterialBlockTargets.Fragment);
    this.registerOutput("slopeVariance", Types.Float, NodeMaterialBlockTargets.Fragment);
    this.registerOutput("mirrorNormal", Types.Vector3, NodeMaterialBlockTargets.Fragment);
  }
  /** The undisplaced world position of the vertex (the rest point), Vector4. */
  get worldPosition() { return this._inputs[0]!; }
  /** The world normal passed through where the mesh is not water displaced by this block; Up when unconnected. */
  get worldNormal() { return this._inputs[1]!; }
  /** The vertex's local position as uploaded and the matrix that took it to the world: which grid lines it is on. */
  get localPosition() { return this._inputs[2]!; }
  get world() { return this._inputs[3]!; }
  /** The displaced world position. */
  get position() { return this._outputs[0]!; }
  /** The displaced position less the rest position: the grid's recentring, what its lines follow the camera by and the waves, for World Position Offset. */
  get offset() { return this._outputs[1]!; }
  /** Vertical displacement in world units. */
  get height() { return this._outputs[2]!; }
  /** World normal of the displaced surface. */
  get normal() { return this._outputs[3]!; }
  /** Simulation time in seconds. */
  get time() { return this._outputs[4]!; }
  /** Whitecap coverage (0-1). */
  get crestFoam() { return this._outputs[5]!; }
  /** Light scattered through the crests toward a viewer facing the sun, times the asset's Subsurface (built-in water adds Shallow Color times it). */
  get subsurface() { return this._outputs[6]!; }
  /**
   * How far the turbulence lies past the Crest Foam threshold (positive on whitecaps), which the Water Foam node leaves
   * Surface Foam by; the compiler connects it, it is no graph pin.
   */
  get edgeTurbulence() { return this._outputs[7]!; }
  /**
   * Mean squared slope of the waves a pixel does not resolve, which Water Reflection turns into roughness; the compiler
   * connects it, it is no graph pin.
   */
  get slopeVariance() { return this._outputs[8]!; }
  /**
   * The Normal with little of the smallest waves, which Water Reflection looks objects up by; the compiler connects it, it
   * is no graph pin.
   */
  get mirrorNormal() { return this._outputs[9]!; }
  override getClassName(): string { return "WaterWavesBlock"; }
  override prepareDefines(defines: NodeMaterialDefines, _material: NodeMaterial, mesh?: AbstractMesh): void {
    // The water mesh uploads its base normals with the data and flow it is recognised by, and only it registers waves.
    const surface = isWaterSurfaceMesh(mesh), waves = surface ? meshVertexWaves(mesh) : null;
    defines.setValue(WATER_SURFACE_DEFINE, surface, true);
    defines.setValue(WATER_GPU_WAVES_DEFINE, waves !== null, true);
    defines.setValue(WATER_BLEND_DEFINE, isBlendingWaterSurface(mesh), true);
    defines.setValue(WATER_HOST_WAVES_DEFINE, waves?.host != null && isBlendingWaterSurface(mesh), true);
    defines.setValue(WATER_FFT_DEFINE, waves ? waves.cascades(mesh!.getScene()) : 1, true);
    // `waterdebug waves off`: the fragment samples no spectrum (the vertex displacement stays).
    defines.setValue(WATER_DEBUG_NO_WAVES_DEFINE, surface && waterDebugOff(mesh!.getScene(), "waves"), true);
  }
  /** Binds the waves, the spectrum and the clock of the mesh being drawn, every draw: surfaces sharing a material have their own. */
  override bind(effect: Effect, material: NodeMaterial, mesh?: Mesh): void {
    meshVertexWaves(mesh)?.bind(effect, material.getScene(), mesh!);
  }
  protected override _buildBlock(state: NodeMaterialBuildState): this {
    super._buildBlock(state);
    state.sharedData.blocksWithDefines.push(this);
    // Built once for each stage; one bind sets both stages' values.
    if (!state.sharedData.forcedBindableBlocks.includes(this)) state.sharedData.forcedBindableBlocks.push(this);
    if (state.target === NodeMaterialBlockTargets.Fragment) this.buildFragment(state);
    else this.buildVertex(state);
    return this;
  }
  /** The displacement and the vertex's own height, normal and time. */
  private buildVertex(state: NodeMaterialBuildState): void {
    this.declareVertexInputs(state);
    const rest = this.worldPosition.associatedVariableName, normal = this.worldNormal.isConnected ? this.worldNormal.associatedVariableName : "vec3(0.0, 1.0, 0.0)";
    const [position, offset, height, outNormal, time] = this._outputs.map((output) => output.associatedVariableName) as [string, string, string, string, string];
    state.compilationString += [
      `${state._declareOutput(this.position)} = ${rest};`,
      `${state._declareOutput(this.offset)} = vec3(0.0);`,
      `${state._declareOutput(this.height)} = 0.0;`,
      `${state._declareOutput(this.normal)} = ${normal};`,
      `${state._declareOutput(this.time)} = 0.0;`,
      `vec4 ${WATER_WAVES_HANDOFF} = vec4(1.0, 1.0, 0.0, 0.0);`,
      `#ifdef ${WATER_HOST_WAVES_DEFINE}\nvec2 ${WATER_HOST_HANDOFF} = vec2(0.0);\n#endif`,
      `vec3 ${WATER_FOLLOW_HANDOFF} = vec3(0.0);`,
      `#ifdef ${WATER_GPU_WAVES_DEFINE}`,
      "{",
      // The waves' own `worldPos`: the rest point in, the displaced point out.
      `vec4 worldPos = ${rest};`,
      `vec2 swvLocal = ${this.localPosition.associatedVariableName}.xz;`,
      `mat4 swvWorld = ${this.world.associatedVariableName};`,
      waterWaveBlockSource(),
      `${position} = worldPos;`,
      `${offset} = worldPos.xyz - ${rest}.xyz;`,
      `${height} = swvH;`,
      `${outNormal} = swvNormal;`,
      `${time} = ${WATER_CLOCK_UNIFORM}.x;`,
      "}",
      "#endif",
      "",
    ].join("\n");
  }
  /** Attributes, uniforms and the spectrum's sampler of the vertex stage (the displacement and the fragment's varying). */
  private declareVertexInputs(state: NodeMaterialBuildState): void {
    declareWaterAttributes(state, WATER_SURFACE_DEFINE, [["hapticWaterData", 4], ["hapticWaterBaseNormal", 3]]);
    declareWaterAttributes(state, WATER_BLEND_ATTRIBUTE_CONDITION, [["hapticWaterBlend", 4]]);
    declareWaterAttributes(state, WATER_BLEND_DEFINE, [["hapticWaterBlendWaves", 2]]);
    for (const name of [...WATER_VERTEX_WAVE_UNIFORMS, WATER_CLOCK_UNIFORM, WATER_EYE_UNIFORM]) state._emitUniformFromString(name, Types.Vector4);
    declareArraySampler(state, WATER_FFT_SAMPLER);
    // Read only where a graph takes the vertex's Normal: a program that does not leaves the sampler out.
    declareArraySampler(state, WATER_SURFACE_SAMPLER);
    state._emitFunction("swFftTapLod", waterWaveNodeSources().vertexHelpers, "");
  }
  /**
   * The fragment's per-pixel normal, crest foam, subsurface light and unresolved slope variance. The vertex stage hands
   * over the bank gain, the blend shares and the heights it displaced by through `WATER_NODE_VARYING`; the rest point and
   * the base normal arrive as the inputs' own varyings. The depth pre-pass, which returns
   * after the Water Cut block, samples none of it.
   */
  private buildFragment(state: NodeMaterialBuildState): void {
    const sources = waterWaveNodeSources();
    const vertex = state._vertexState;
    this.declareVertexInputs(vertex);
    if (vertex._emitVaryingFromString(WATER_NODE_VARYING, Types.Vector4, WATER_GPU_WAVES_DEFINE)) {
      // Babylon builds this block in the vertex stage first, whichever outputs the graph takes.
      vertex.compilationString += `#ifdef ${WATER_GPU_WAVES_DEFINE}\n${WATER_NODE_VARYING} = ${WATER_WAVES_HANDOFF};\n#endif\n`;
    }
    state._emitVaryingFromString(WATER_NODE_VARYING, Types.Vector4, WATER_GPU_WAVES_DEFINE);
    if (vertex._emitVaryingFromString(WATER_HOST_VARYING, Types.Vector2, WATER_HOST_WAVES_DEFINE)) {
      vertex.compilationString += `#ifdef ${WATER_HOST_WAVES_DEFINE}\n${WATER_HOST_VARYING} = ${WATER_HOST_HANDOFF};\n#endif\n`;
    }
    state._emitVaryingFromString(WATER_HOST_VARYING, Types.Vector2, WATER_HOST_WAVES_DEFINE);
    for (const name of [...HOST_FFT_UNIFORMS, WATER_HOST_FOAM_UNIFORM]) state._emitUniformFromString(name, Types.Vector4, WATER_HOST_WAVES_DEFINE);
    declareArraySampler(state, WATER_HOST_SAMPLER, WATER_HOST_WAVES_DEFINE);
    for (const name of [...WATER_VERTEX_WAVE_UNIFORMS, WATER_CLOCK_UNIFORM, WATER_EYE_UNIFORM, WATER_NODE_FOAM_UNIFORM, WATER_NODE_SUN_UNIFORM]) state._emitUniformFromString(name, Types.Vector4);
    declareArraySampler(state, WATER_SURFACE_SAMPLER);
    state._emitFunction("swSurfaceTap", sources.fragmentHelpers, "");
    // Babylon adds no varying for a vertex-and-fragment block's inputs: the vertex stage hands over the rest point and the
    // world normal itself (its inputs are vertex values, in scope at the end of the vertex program).
    if (vertex._emitVaryingFromString(WATER_NODE_REST_VARYING, Types.Vector4)) {
      vertex.compilationString += `${WATER_NODE_REST_VARYING} = ${this.worldPosition.associatedVariableName} + vec4(${WATER_FOLLOW_HANDOFF}, 0.0);\n`;
    }
    state._emitVaryingFromString(WATER_NODE_REST_VARYING, Types.Vector4);
    const rest = WATER_NODE_REST_VARYING;
    let worldNormal = "vec3(0.0, 1.0, 0.0)";
    if (this.worldNormal.isConnected) {
      if (vertex._emitVaryingFromString(WATER_NODE_NORMAL_VARYING, Types.Vector3)) {
        vertex.compilationString += `${WATER_NODE_NORMAL_VARYING} = ${this.worldNormal.associatedVariableName};\n`;
      }
      state._emitVaryingFromString(WATER_NODE_NORMAL_VARYING, Types.Vector3);
      worldNormal = WATER_NODE_NORMAL_VARYING;
    }
    const base = this.worldNormal.isConnected ? `normalize(${worldNormal})` : worldNormal;
    const declare = (output: (typeof this._outputs)[number], value: string) => output.hasEndpoints ? `${state._declareOutput(output)} = ${value};\n` : "";
    const local = (name: string, type: string, value: string) => `${type} ${name} = ${value};\n`;
    state.compilationString += local("swnNormal", "vec3", worldNormal) + local("swnMirrorNormal", "vec3", worldNormal)
      + local("swnHeight", "float", "0.0") + local("swnFoam", "float", "0.0") + local("swnSubsurface", "float", "0.0")
      + local("swnEdgeTurbulence", "float", "0.0") + local("swnSpread", "float", "0.0")
      + `#ifndef ${WATER_DEPTH_PRE_PASS_DEFINE}\n#ifndef ${WATER_DEBUG_NO_WAVES_DEFINE}\n${sources.fragment(rest, base, WATER_NODE_VARYING)}\n#endif\n#endif\n`
      + declare(this.height, "swnHeight") + declare(this.normal, "swnNormal") + declare(this.crestFoam, "swnFoam") + declare(this.subsurface, "swnSubsurface") + declare(this.edgeTurbulence, "swnEdgeTurbulence") + declare(this.slopeVariance, "swnSpread") + declare(this.mirrorNormal, "swnMirrorNormal")
      + declare(this.time, `${WATER_CLOCK_UNIFORM}.x`);
    if (this.offset.isConnectedInFragmentShader) {
      if (vertex._emitVaryingFromString(WATER_NODE_OFFSET_VARYING, Types.Vector3)) {
        vertex.compilationString += `${WATER_NODE_OFFSET_VARYING} = ${this.offset.associatedVariableName};\n`;
      }
      state._emitVaryingFromString(WATER_NODE_OFFSET_VARYING, Types.Vector3);
      state.compilationString += `${state._declareOutput(this.offset)} = ${WATER_NODE_OFFSET_VARYING};\n`;
    }
  }
}
RegisterClass("BABYLON.WaterWavesBlock", WaterWavesBlock);

/**
 * Whether a material's compiled graph holds a Water Waves node, which puts its water mesh on the GPU path. Only a built
 * material says so: its blocks are attached when it builds.
 */
export function materialHasWaterWaves(material: Material | null | undefined): boolean {
  return material instanceof NodeMaterial && material.attachedBlocks.some((block) => block instanceof WaterWavesBlock);
}
