import {
  NodeMaterialBlockConnectionPointTypes as Types,
} from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockConnectionPointTypes";
import { NodeMaterialBlockTargets } from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockTargets";
import type { NodeMaterial, NodeMaterialDefines } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { NodeMaterialBlock } from "@babylonjs/core/Materials/Node/nodeMaterialBlock";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { NodeMaterialBuildState } from "@babylonjs/core/Materials/Node/nodeMaterialBuildState";
import { RegisterClass } from "@babylonjs/core/Misc/typeStore";
import { meshVertexWaves, WATER_GPU_WAVES_DEFINE } from "./water-material";

/** Set for a mesh that carries the water vertex data: Water Surface and Water Waves read it. */
export const WATER_SURFACE_DEFINE = "HAPTIC_WATER_SURFACE";

/**
 * Babylon's depth pre-pass define (`DEPTHPREPASS`, as built-in water reads it), which the Water Cut block sets for a
 * water mesh's draw with colour writes off: the graph discards removed water there and returns before the look.
 */
export const WATER_DEPTH_PRE_PASS_DEFINE = "DEPTHPREPASS";

/**
 * Set by the Water Cut block for a colour draw at its depth pre-pass's own depth (`waterCutByDepth`): the pre-pass has cut
 * the removal volumes and the terrain, so the colour draw tests neither. Both programs compute the same position
 * (`invariant gl_Position`).
 */
export const WATER_CUT_BY_DEPTH_DEFINE = "HAPTIC_WATER_CUT_BY_DEPTH";

/** Whether `mesh` is a water surface carrying the per-vertex data the water nodes read. */
export function isWaterSurfaceMesh(mesh?: AbstractMesh): boolean {
  return mesh?.isVerticesDataPresent("hapticWaterData") === true && mesh.isVerticesDataPresent("hapticWaterFlow");
}

/** Whether `mesh` is a water surface blending with its neighbours (`WATER_BLEND_DEFINE`: it carries `hapticWaterBlend`). */
export function isBlendingWaterSurface(mesh?: AbstractMesh): boolean {
  return isWaterSurfaceMesh(mesh) && mesh!.isVerticesDataPresent("hapticWaterBlend");
}

/**
 * Declares water vertex attributes, together under `define`, that this shader has not declared yet: the water nodes of one
 * graph share them.
 */
export function declareWaterAttributes(state: NodeMaterialBuildState, define: string, attributes: ReadonlyArray<readonly [name: string, components: 2 | 3 | 4]>): void {
  const fresh = attributes.filter(([name]) => !state.attributes.includes(name));
  if (!fresh.length) return;
  for (const [name] of fresh) state.attributes.push(name);
  // A define name, or a condition (`defined(A) || defined(B)`) where blocks under different defines read one attribute.
  const guard = define.includes("(") ? `#if ${define}` : `#ifdef ${define}`;
  state._attributeDeclaration += `${guard}\n${fresh.map(([name, components]) => `attribute vec${components} ${name};`).join("\n")}\n#endif\n`;
}

/** The water mesh's per-vertex data in a fragment program: (mesh spacing or CPU wave height, bank distance, body depth, CPU clock). */
export const WATER_DATA_VARYING = "vHapticWaterNodeData";
/** The body's current in a fragment program (world units a second). */
export const WATER_FLOW_VARYING = "vHapticWaterNodeFlow";
/** Hands the fragment program `WATER_DATA_VARYING` and `WATER_FLOW_VARYING`, written into the vertex program from its build. */
export function emitWaterSurfaceVaryings(state: NodeMaterialBuildState): void {
  const vertex = state._vertexState;
  declareWaterAttributes(vertex, WATER_SURFACE_DEFINE, [["hapticWaterData", 4], ["hapticWaterFlow", 3]]);
  if (vertex._emitVaryingFromString(WATER_DATA_VARYING, Types.Vector4, WATER_SURFACE_DEFINE)) {
    vertex.compilationString += `#ifdef ${WATER_SURFACE_DEFINE}\n${WATER_DATA_VARYING} = hapticWaterData;\n#endif\n`;
  }
  if (vertex._emitVaryingFromString(WATER_FLOW_VARYING, Types.Vector3, WATER_SURFACE_DEFINE)) {
    vertex.compilationString += `#ifdef ${WATER_SURFACE_DEFINE}\n${WATER_FLOW_VARYING} = hapticWaterFlow;\n#endif\n`;
  }
  state._emitVaryingFromString(WATER_DATA_VARYING, Types.Vector4, WATER_SURFACE_DEFINE);
  state._emitVaryingFromString(WATER_FLOW_VARYING, Types.Vector3, WATER_SURFACE_DEFINE);
}

/**
 * Per-vertex water data, with defined zero values on ordinary preview meshes.
 *
 * Wave Height and Simulation Time come from the vertex data only where the surface mesh uploads displaced vertices (a
 * Custom Material without a Water Waves node). With a Water Waves node in the graph the mesh keeps a static rest grid
 * and the vertex stage displaces it, so those two follow that node's Wave Height and Simulation Time (the compiler
 * connects them); Bank Distance, Water Depth and Local Flow are the same either way.
 */
export class WaterSurfaceBlock extends NodeMaterialBlock {
  constructor(name: string) {
    super(name, NodeMaterialBlockTargets.Vertex);
    this.registerInput("gpuWaveHeight", Types.Float, true);
    this.registerInput("gpuTime", Types.Float, true);
    for (const name of ["waveHeight", "bankDistance", "waterDepth", "time"]) this.registerOutput(name, Types.Float);
    this.registerOutput("flow", Types.Vector3);
  }
  /** The Water Waves node's Wave Height, for a surface whose vertex stage displaces its rest grid. */
  get gpuWaveHeight() { return this._inputs[0]!; }
  /** The Water Waves node's Simulation Time, likewise. */
  get gpuTime() { return this._inputs[1]!; }
  /** The vertex's wave height: the displaced vertices' own, or the connected Water Waves node's. */
  get waveHeight() { return this._outputs[0]!; }
  override getClassName(): string { return "WaterSurfaceBlock"; }
  override prepareDefines(defines: NodeMaterialDefines, _material: NodeMaterial, mesh?: AbstractMesh): void {
    defines.setValue(WATER_SURFACE_DEFINE, isWaterSurfaceMesh(mesh), true);
    // Only graphs with a Water Waves node connect them: the others compile exactly as they did.
    if (this.gpuWaveHeight.isConnected || this.gpuTime.isConnected) defines.setValue(WATER_GPU_WAVES_DEFINE, isWaterSurfaceMesh(mesh) && meshVertexWaves(mesh) !== null, true);
  }
  protected override _buildBlock(state: NodeMaterialBuildState): this {
    super._buildBlock(state);
    state.sharedData.blocksWithDefines.push(this);
    declareWaterAttributes(state, WATER_SURFACE_DEFINE, [["hapticWaterData", 4], ["hapticWaterFlow", 3]]);
    for (const [index, output] of this._outputs.entries()) {
      if (!output.hasEndpoints) continue;
      const zero = index === 4 ? "vec3(0.0)" : "0.0";
      const source = index === 4 ? "hapticWaterFlow" : `hapticWaterData.${"xyzw"[index]}`;
      state.compilationString += `${state._declareOutput(output)} = ${zero};\n#ifdef ${WATER_SURFACE_DEFINE}\n${output.associatedVariableName} = ${source};\n#endif\n`;
      const gpu = index === 0 ? this.gpuWaveHeight : index === 3 ? this.gpuTime : null;
      if (gpu?.isConnected) state.compilationString += `#ifdef ${WATER_GPU_WAVES_DEFINE}\n${output.associatedVariableName} = ${gpu.associatedVariableName};\n#endif\n`;
    }
    return this;
  }
}
RegisterClass("BABYLON.WaterSurfaceBlock", WaterSurfaceBlock);
