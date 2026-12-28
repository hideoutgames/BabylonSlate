/**
 * The water mesh's per-surface model, shared by its modules: the built grid's inputs (`LAYOUT_STATE`), `Surface`, the
 * per-vertex arrays a blend write fills (`RestBuffers`) and a surface's blending with its neighbours (`SurfaceBlend`).
 * It also holds the water surface flag (`isWaterSurfaceMesh`), which modules outside water read; the file has type
 * imports only, so they import no water module at run time.
 */
import type { Material } from "@babylonjs/core/Materials/material";
import type { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import type { WaterBodyProperties, WaterDefinition } from "@haptic/core";
import type { AuthoredMaterialVariant } from "./material-compiler";
import type { WaterContactField } from "./water-contact-field";
import type { WaterField } from "./water-field";
import type { WaterVertexWaves } from "./water-material";
import type { BlendRebuild } from "./water-mesh-blend";
import type { WaterNodeSurface } from "./water-node-blocks";

/** Flags `mesh` as a water surface (`createWaterMesh`). */
export function markWaterSurfaceMesh(mesh: AbstractMesh): void {
  mesh.metadata = { ...(mesh.metadata ?? {}), hapticWater: true };
}

/** Whether `mesh` is a water surface (`markWaterSurfaceMesh`), built-in or drawn by a Custom Material. */
export function isWaterSurfaceMesh(mesh: AbstractMesh): boolean {
  return (mesh.metadata as { hapticWater?: unknown } | null)?.hapticWater === true;
}

/**
 * Inputs of a built grid, compared each frame without building strings: the world rotation/scale (0-11), then the
 * surface version, grid step, Global cell budget, Global centre and Global extent.
 */
export const LAYOUT_STATE = 18;
export const L_VERSION = 12, L_STEP = 13, L_BUDGET = 14, L_CX = 15, L_CZ = 16, L_EXTENT = 17;

export type Surface = {
  mesh: Mesh; body: WaterBodyProperties;
  /** What the surface draws, one object for its life: its asset under the scene's Water Style (`styledWaterDefinition`). */
  water: WaterDefinition;
  /** Its asset's own values. */
  asset: WaterDefinition;
  field: WaterField | null; contacts: WaterContactField | null;
  world: Matrix; inverse: Matrix;
  /**
   * A Material whose graph holds a Water Waves node displaces the static rest grid in its vertex shader (`waves`,
   * `syncCustomMaterial`); other water uploads CPU-displaced vertices every simulation step.
   */
  gpu: boolean;
  /** Water on the GPU path: the swell its Water Waves node binds for this mesh (`setMeshVertexWaves`); null on the CPU path. */
  waves: WaterVertexWaves | null;
  /** The Material the path was last chosen for. */
  material: Material | null;
  /** The water variant the mesh draws, held while it does (`holdWaterVariant`). */
  variant: AuthoredMaterialVariant | null;
  /** Inputs of the current grid (`LAYOUT_STATE`); NaN until built. */
  layoutState: Float64Array;
  /**
   * Global Water's grid lines relative to its snapped centre, in local units: a recentre adds the new centre to these
   * instead of building the grid again.
   */
  gridX: Float64Array; gridZ: Float64Array;
  /** Local extents of the rest grid, kept with it so bounds never rescan the vertices. */
  restMin: Vector3; restMax: Vector3;
  /** Local X/Z by which the last recentre moved the grid (shifts sub-mesh bounds). */
  shift: Float64Array;
  /**
   * Local X/Z the vertex shader adds to the uploaded `positions` (`hapticWaterGridOffset`): a Global grid on the GPU path
   * uploads its lines relative to the snapped centre and this is the centre, so a recentre uploads no vertex data. Zero
   * for every other surface, whose `positions` are the rest points themselves.
   */
  gridOffset: Float64Array;
  /**
   * Global Water's outer lines follow the camera between recentres (`gridFollow`): the camera's local X/Z past the
   * snapped centre, at most half a dense cell either way; the dense cells' local half extent in X and Z; the cube root of
   * the first outer gap in X and Z; and the local Z between which rows may hold vertices with blend data (first > last
   * when none, `syncGlobalIndices`). Zero for
   * every other surface. No rest array holds the shift: the vertex shader and the CPU path add it as they displace.
   */
  follow: Float64Array;
  /** World matrix the per-vertex rest data was computed for; NaN forces a recompute. */
  placed: Float64Array;
  time: number | null; version: number;
  /** Project Water quality the grid was built for: the revision checked each frame, and its mesh density. */
  qualityRevision: number; density: number;
  /** Drawn by any pass since the last water update (the main view, a capture or another view's camera). */
  drawn: boolean;
  /**
   * Rest grid (local) and its world rest points. Every other per-vertex rest input (spacing, normals, current, bank
   * distance, depth) depends only on the volume's rotation and scale; `worldBase` is the CPU path's input and goes stale
   * on the GPU path while the volume only translates. `base` always holds the local rest points (the CPU path, bounds and
   * blend rows read it) of the grid at its snapped centre, without `follow`; `positions` is what is uploaded: `base`, or on a GPU Global grid `base` minus the
   * snapped centre (`gridOffset`), which a recentre leaves unchanged (`writeRestPositions`).
   */
  base: Float32Array; worldBase: Float32Array; positions: Float32Array; normals: Float32Array;
  baseNormals: Float32Array; data: Float32Array; flow: Float32Array; spacing: Float32Array;
  /** World X/Z direction in which each vertex's bank distance grows; the bank fade's gradient follows it. */
  bankGradient: Float32Array;
  /** Cells per row of the current grid. */
  layoutColumns: number;
  /** Sub-meshes whose culling bounds were last padded (shadow partitioning may replace them later). */
  boundedSubMeshes: number; boundedFirst: SubMesh | null;
  /** The culling bounds' padding is stale (a wave or blend change): `updateBounds` re-pads at the next placement. */
  boundsDirty: boolean;
  /**
   * What `copyIntents` counts for this surface (`COPY_REFRACTS`, `COPY_REFLECTS`): its scene-copy use while it is enabled,
   * itself and through its ancestors; 0 otherwise.
   */
  copyCounted: number;
  /**
   * Custom Material water: what its graph's water nodes read (`setMeshWaterNodeSurface`), and its scene-copy use
   * (`materialSceneCopyUse`, by its graph alone). Null and 0 for built-in water.
   */
  nodes: WaterNodeSurface | null;
  nodeCopyUse: number;
  /** The scene-copy use of the Material a style switch moves it to; 0 outside one. */
  nextCopyUse: number;
  /** Whether the mesh was enabled (with its ancestors) when the water update last saw it; null before the first update. */
  seenEnabled: boolean | null;
  /** Process-unique id: blending orders and identifies surfaces by it. */
  uid: number;
  /** When the water update first found the surface disabled (performance.now), or -1 while it is enabled. */
  disabledSince: number;
  /** Its terrain and contact textures were released after it stayed disabled (`WATER_RELEASE_DISABLED_MS`). */
  released: boolean;
  /** Blending with neighbours (`syncSceneBlend`), or null while it blends with nothing. */
  blend: SurfaceBlend | null;
  /**
   * Per vertex while blending: (swell height scale, Gerstner offset scale, ownership margin, colour share of partner 0)
   * as the `hapticWaterBlend` attribute, the colour shares of partners 1 and 2 (`hapticWaterBlendColors`), how much of its
   * own waves and of its host's the surface shows (`hapticWaterBlendWaves`), and the
   * blended union bank distance, depth, current (x, y, z) and world rest height.
   */
  blendData: Float32Array; blendColors: Float32Array; blendWaves: Float32Array; blendRest: Float32Array;
  /** Bumped by in-place body and asset edits: neighbours rebuild their blend data. */
  blendRevision: number;
  /** World matrix and enabled state the blend pass last saw. */
  blendMatrix: Float64Array; blendEnabled: boolean;
  /** Bumped whenever `blendMatrix` changes: neighbours' blend data keys compare it instead of the matrix. */
  blendStamp: number;
  /**
   * Global Water only: the first and last grid rows (inclusive) whose blend data the last write placed within a
   * neighbour's reach; empty (first > last) when none. Rows outside it hold open water's uniform rest data.
   */
  blendRows: Int32Array;
  /**
   * Global Water only: the grid lines (first and last, inclusive; empty when first > last) its index buffer keeps every
   * column of (`syncGlobalIndices`), the rows its blend data vary over.
   */
  indexRows: Int32Array;
  /** The budgeted blend refresh (`BlendRebuild`), created with the first one and kept while the surface blends. */
  stage: BlendRebuild | null;
};
/** Per-vertex arrays (and rest extents) of a blend write: the surface's own, or a budgeted rebuild's staging copies. */
export type RestBuffers = Pick<Surface, "base" | "worldBase" | "normals" | "baseNormals" | "data" | "flow" | "bankGradient" | "blendData" | "blendColors" | "blendWaves" | "blendRest" | "restMin" | "restMax">;
export type SurfaceBlend = {
  /** This surface's body in the scene's `WaterBlendIndex`. */
  self: number;
  /** World units the rest grid extends past the footprint toward finite neighbours, or past a per-pixel seam (half the distance), else 0. */
  reach: number;
  /** A river's: what its grid's rows were widened by, per centreline sample (local units); null for no widening. */
  widening: number[] | null;
  /**
   * Identity of everything this surface's blend data depends on (rebuilt only when it changes): the distance, the grid
   * extension, this surface's stamp and revision, then each neighbour's uid, stamp and revision.
   */
  key: number[];
  /** When the blend data was last rebuilt (performance.now). */
  built: number;
  /** Blending tilts the rest height somewhere on this surface. */
  restVaries: boolean;
  /** The largest swell height scale over the grid (a calmer body takes a rougher neighbour's waves near the seam). */
  heightScale: number;
  /** The definitions of the colour partners, by slot (`WATER_BLEND_COLOR_PARTNERS`; null where a slot is empty). */
  partners: (WaterDefinition | null)[];
};
/** No colour partners: a surface that blends with nothing coloured unlike it. */
export const NO_PARTNERS: readonly (WaterDefinition | null)[] = Object.freeze([null, null, null]);
