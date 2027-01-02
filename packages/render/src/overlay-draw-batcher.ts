import { Buffer, VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import type { Effect } from "@babylonjs/core/Materials/effect";
import { Material } from "@babylonjs/core/Materials/material";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import type { InternalTexture } from "@babylonjs/core/Materials/Textures/internalTexture";
import type { Matrix } from "@babylonjs/core/Maths/math.vector";
import { Viewport } from "@babylonjs/core/Maths/math.viewport";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import type { Node } from "@babylonjs/core/node";
import type { Scene } from "@babylonjs/core/scene";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import type { DataBuffer } from "@babylonjs/core/Buffers/dataBuffer";
import type { FloatArray, IndicesArray, Nullable } from "@babylonjs/core/types";
import { FrameList, sameOverlayClip, type OverlayLayoutRect } from "@haptic/core";
import {
  DRAW_BATCH_ALPHA_KIND, DRAW_BATCH_CLIP_KIND, DRAW_BATCH_COLOR_KIND, DRAW_BATCH_MSDF_KINDS, DRAW_BATCH_TEXEL_KIND, DRAW_BATCH_TEXT_KINDS, DRAW_BATCH_TINT_KIND, DRAW_BATCH_WORLD_KINDS, isBoundedMaterial, isDrawBatchMaterial,
  DRAW_BATCH_TEXTURES, drawBatchDefined, drawBatchShared, drawnProgram, isDrawBatchTextMaterial, markDrawBatchMesh, mixesBatchTextures, requestBatchProgram, standForDrawBatchMember, withoutBatchDefines,
} from "./draw-batch-world-block";
import { onContextRestored, rebuildUnlistedMesh } from "./context-restore";
import { endDrawClip } from "./draw-area";
import { compileAheadBudget } from "./driver-compile";
import { sceneDrawBatcher, setSceneDrawBatcher, type SceneDrawBatcher } from "./draw-batching";
import { hasMeshLatticeDeformer, latticeMarksRevision } from "./lattice-deformer-binding";
import { LAYER_FULL_CHECK_INTERVAL, verifyLayerDrawableMeshes } from "./layer-drawable-meshes";
import { LayerImageAtlas, type LayerImageCell } from "./layer-image-atlas";
import { enableOverlayClipScissor, overlayDrawClip, PassClipPixels } from "./overlay-layout-render";
import { backgroundBlurReach } from "./overlay-background-blur";
import { DrawSchedule, overlaps, type DrawBounds as Bounds } from "./overlay-draw-schedule";
import { drawsInOverlayPaintOrder } from "./overlay-paint-order";
import { overlayVisualStyle, shareOverlayVisualStyle } from "./overlay-visual-style";
import { journalFollows, openRenderChangeReader, RenderChange, type RenderChangeReader } from "./render-change-journal";
import { spriteTintOf } from "./sprite-tint";
import { onSceneReadinessScope, sceneUnscopedReadinessRevision } from "./scene-readiness-signal";
import { hasStockOrPlannedVertexStage } from "./shadow-material-policy";
import { bindTextMaterialGlyph, textMaterialGlyphBinding, type TextMaterialBinding } from "./text-material-block";
import { isMsdfUnlitMaterial, isUnlitMaterial } from "./unlit-material";
import { setUnlitBinding, UNLIT_TEXEL_WHOLE, unlitAlphaRule, unlitAlphaUse, unlitBinding, unlitMsdfField, unlitTexelGrid, type UnlitBinding } from "./unlit-material-blocks";
import { beginLayerBatch, endLayerBatch } from "./layer-frame-stats";

/**
 * Draw batching for a Scene's sorted passes (Scene Layers): consecutive-in-effect draws of the unlit Material, or of an
 * authored Scene Layer Material the compiler marked (`markDrawBatchMaterial`), that bind the same values draw as one,
 * with output identical to drawing them one by one.
 *
 * - **Order.** A pass's list is drawn in Babylon's sorted order, except that a draw may join an earlier batch when it
 *   overlaps no draw between that batch and itself. Draws that cover no common pixel blend and depth-test the same in
 *   either order, so only non-overlapping draws move. What a draw covers is the pixels whose centres its projected
 *   bounds may hold (`PIXEL_SLACK` for the rasterizer's rounding), less those its clip cuts away, so rows that meet at
 *   an edge do not overlap; where that is not known (`measurePass`, `bound`), its bounds with a margin of two pixels. A
 *   draw whose bounds cannot be trusted (skinning, morphs, a lattice, instances, a vertex stage that moves vertices)
 *   overlaps everything.
 * - **Values.** A batch's members draw the same Material and Effect and bind the same values: the unlit binding's
 *   alpha rules, visibility and side orientation, which the batch mesh binds as its first member. Each
 *   member's own colour, alpha and overlay tint, and an MSDF glyph's outline and weight, go with its vertices
 *   (`drawBatchValue`), so members that differ in those alone still share a draw. An authored Material's members share
 *   Receive Shadows, the one other value its lighting binds per mesh, and what it reads of the object it draws
 *   (`drawBatchShared`: Object Position reads where its middle is from its origin); the batch carries their normals,
 *   tangents and second UVs too.
 * - **Clips.** What a member's clip leaves goes with its vertices too, as the rectangle of the target's pixels its own
 *   draw scissors to, and the batch's program drops the pixels outside it last (`DrawBatchClipBlock`): the same pixels
 *   go. Every batch's program has the test, also for members no clip cuts: a program of its own for clipped batches
 *   would be one more to link for each Material, in the frame a list first scrolls out of its box. Where the pass is not
 *   measured in its target's pixels (`measurePass`) a batch's members share one clip, which it scissors to.
 * - **Textures.** A batch samples one texture, its members' own or the shared page. With `layerdebug mixtextures on` one
 *   of the unlit Material or a text's samples up to `DRAW_BATCH_TEXTURES` (`mixes` says which may): each vertex carries the number of its member's, and the program, one for each number of textures a batch
 *   has, reads every one at the member's UV, as the member's own draw reads it, and takes that one (`drawBatchSampled`). A pass's textures are in sets of as many, one
 *   Material's each (`seatTextures`), and draws share a batch only within a set, so the order holds as it does between any
 *   two kinds of draw.
 * - **Images.** Members whose small images sit on the Scene's shared page (`layer-image-atlas.ts`) sample the page in
 *   place of their own textures, so they share a draw however many their images. Each vertex carries its member's texel
 *   grid (`unlitTexelGrid`, with the size of its image's cell and where the cell starts on the page): the unlit graph
 *   finds the texel a member's own UV falls in and samples that texel's centre, on the page as on the image's own
 *   texture, so both read the same texel of the same values.
 * - **Vertices.** A batch holds its members' own vertices and, for each vertex, the rows of its member's world
 *   matrix as the member's draw uploads them (the floating origin's translation minus the eye, then 32-bit). The
 *   Material's vertex stage builds the world matrix from those for a batch's mesh (`DrawBatchWorldBlock`), so every
 *   vertex is transformed by the same expression on the same values as in its member's draw, whatever its pose. A
 *   mirrored member, whose faces Babylon draws the other way round, draws on its own.
 * - **Readiness.** A batch draws only when every member's own draw would draw now (Babylon's readiness gate) and its
 *   mesh is ready with their program's batch variant (the same defines and a batch's); otherwise its members draw
 *   one by one, each through its own gate. The gate's yes is kept while nothing named the draw since (`Entry.ready`;
 *   for a batch mesh, `Slot.askedAt`) and given to `Mesh.render` in place of asking again (`answerGate`).
 * - **Retention.** Each pass of an Engine frame (by its place among the frame's passes) keeps its members' readings,
 *   its batches and the batch meshes they filled. What changed is heard, not compared: the Scene's render change
 *   journal (`render-change-journal.ts`, with the notes Haptic's own writers add) names the members to read again, and
 *   the rest cost nothing but the list compare. Pass-wide inputs (the list, the transform, the margins, the eye, the
 *   image page's, lattice and readiness revisions) and each distinct Material and texture are polled once a pass or
 *   frame. The full path is worked out beside it for a share of its batches each pass, so for all of them in
 *   `LAYER_FULL_CHECK_INTERVAL` passes (each pass while verifying), and a difference is healed and counted
 *   (`OverlayBatchWork`).
 *
 * Batch meshes stay out of `scene.meshes` (never culled, picked, probed or counted) and keep their buffers between
 * frames. Each is used at most once per Engine frame and uploads only the buffers whose contents changed.
 */

/** Babylon 9.40 per-mesh render state `Mesh.render` resets for a drawn mesh. */
type ActiveFlags = { _isActiveIntermediate: boolean; _isActive: boolean };
type MeshInternals = {
  _internalAbstractMeshDataInfo: ActiveFlags;
  _userInstancedBuffersStorage?: unknown;
  _occlusionDataStorage?: { occlusionType: number } | null;
  renderOutline?: boolean;
  renderOverlay?: boolean;
};

type Eye = { x: number; y: number; z: number };
type ClassifiedReason = Exclude<OverlayAloneReason, "single" | "unmatched">;

/** A member's own vertices, as its vertex buffer holds them, and its world matrix as its draw uploads it. */
interface Bake {
  copy: Float32Array;
  /** Storage for `world`. */
  rows: Float32Array;
  /** The world matrix's first three rows as the member's draw uploads them; null when it mirrors or is not affine. */
  world: Float32Array | null;
  /** Bounds of `copy`, in the member's own space. */
  min: [number, number, number];
  max: [number, number, number];
}

/** A draw of the pass: what its last reading found, its projected bounds, and where it stands with the journal. */
interface Entry {
  subMesh: SubMesh;
  /** The record whose list holds it; null for the verifier's own entries. */
  record: PassRecord | null;
  /** The mesh the journal names it by (`subMesh.getMesh()`). */
  node: AbstractMesh | null;
  /** Set when the draw may join a batch. */
  mesh: Mesh | null;
  material: Material | null;
  binding: UnlitBinding | null;
  /** Where the binding's image is on the Scene's shared page, when a batch may sample it there. */
  cell: LayerImageCell | null;
  /** The texture it samples (`sampled`) where its batch may sample others beside it (`mixes`); null where its batch samples its texture alone. */
  mixed: BaseTexture | null;
  /** Whether `mixed`'s matrix turns the V of its UVs over (`flipsUvs`), which the batch writes with its vertices. */
  flips: boolean;
  /** The textures it shares a batch with, as last grouped, and which of them is its own; none and 0 without `mixed`. */
  set: TextureSet | null;
  at: number;
  /** A text Material's glyph: what it binds for itself. */
  text: TextMaterialBinding | null;
  /** What its authored Material binds of the object, which its batch's members share (`drawBatchShared`). */
  shared: number[];
  clip: OverlayLayoutRect | null;
  /** `clip` where the pass is not measured in the target's pixels: what its batch scissors to. */
  scissor: OverlayLayoutRect | null;
  /** Where it is, what its clip leaves (`DRAW_BATCH_CLIP_KIND`), as last bounded: `UNCUT` where the clip cuts no pixel the draw covers. */
  cut: [number, number, number, number];
  /** `ownBake` while the draw may batch. */
  bake: Bake | null;
  ownBake: Bake;
  /** The member's vertex data of each of `EXTRA_KINDS` the batch carries, and which those are, as bits. */
  extras: Array<FloatArray | null>;
  layout: number;
  indices: IndicesArray | null;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  /** Its place in its record's list, as last grouped. */
  index: number;
  /** Its batch's place in its record's batches; -1 before grouping, and for a draw left out because it covers nothing. */
  batch: number;
  /** Where its vertices and indices start in its batch's arrays and how many it has there, and whether it was read again since. */
  vertexAt: number;
  indexAt: number;
  filledVertices: number;
  filledIndices: number;
  unfilled: boolean;
  /** Whether `cut` or `at` changed since its vertices were last written: a slot that holds them otherwise still needs them. */
  restyled: boolean;
  /** Why the draw goes on its own, as last read; null when it may batch. */
  alone: ClassifiedReason | null;
  /** What `sameDraw` and `drawKey` compare, as last read (`stampDraw`): a re-read that changes it regroups. */
  drawStamp: Stamp;
  /** Babylon's readiness gate's last answer for it (`drawsNow`), whether that answer is still good, and when it came. */
  ready: boolean;
  readyKnown: boolean;
  askedAt: number;
  /** Whether it waits in its record's re-read list (`markDirty`). */
  queued: boolean;
  /** The kinds of change (`RenderChange` bits) that named it since it was last read: what the re-read must ask again. */
  changes: number;
  /** Whether the journal cannot hear its writes (`journalFollows`): read again every pass. */
  polled: boolean;
  /** The Material and texture it is polled through (`track`). */
  trackedMaterial: object | null;
  trackedTexture: object | null;
  /** What the member's own draw binds that a batch carries per vertex: colour with alpha, tint, texel grid, alpha rule and clip (`styleOf`). */
  style: Float32Array;
  /** A glyph's own values a batch carries per vertex (`styleOf`, `glyphKinds`). */
  glyph: Float32Array;
  /** Whether it draws in its Scene's 2D paint order, where every draw blends: its alpha rule then goes with its vertices. */
  ordered: boolean;
}

/** A texture as the GPU samples it: Babylon keeps how it wraps and filters with the GPU's texture, whichever object draws it. */
interface Sampling { internal: InternalTexture; wrapU: number; wrapV: number; anisotropy: number }

/** Textures the draws of one Material may share a batch across, by their number in it (null: free). */
interface TextureSet { material: Material; textures: Array<Sampling | null>; used: number }

/** A pass's batch: its draws in order and a rectangle around what they cover. */
interface Batch {
  entries: Entry[];
  /** How many of them the grouping under way has given it. */
  seated: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  /** The slot it last drew from. */
  slot: Slot | null;
  /** The fill its slot holds for it, but for the members in `unfilled`; -1 when its pass was grouped anew. */
  serial: number;
  /** The members read again since its slot was filled. */
  unfilled: FrameList<Entry>;
}

/** A pass's work kept between frames, and what it was made from pass-wide. */
interface PassRecord {
  transparent: boolean;
  sorted: SubMesh[];
  entries: Entry[];
  batches: Batch[];
  batchCount: number;
  /** Whether its entries' readings and batches hold (false: the full path). */
  grouped: boolean;
  /** Whether its list changed since its batches were made: it groups again. */
  listChanged: boolean;
  /** Whether a member moved since: fewer batches may do now. */
  loose: boolean;
  /** The passes it has drawn so: after `LAYER_FULL_CHECK_INTERVAL` of them it is grouped again if fewer do (`tighten`). */
  loosePasses: number;
  /** Where the order check of a pass whose draws are piled over each other goes on. */
  orderAt: number;
  /** The textures its draws sample, in sets a batch holds (`seatTextures`), kept from grouping to grouping. */
  sets: TextureSet[];
  /** Members that cover nothing, and are in no batch. */
  uncovered: FrameList<Entry>;
  /** Members the journal named since the pass last drew. */
  dirty: FrameList<Entry>;
  /** Members the journal cannot hear (`Entry.polled`). */
  polled: Entry[];
  /** Its members by why they draw on their own, and those that may batch. */
  tally: Record<ClassifiedReason, number>;
  transform: Float64Array;
  marginX: number;
  marginY: number;
  /** The target's size where bounds are in its pixels (`measurePass`); 0 where they are not. */
  gridWidth: number;
  gridHeight: number;
  eyeX: number;
  eyeY: number;
  eyeZ: number;
  atlas: LayerImageAtlas | null;
  atlasRevision: number;
  mixing: boolean;
  latticeRevision: number;
  readinessRevision: number;
  renderPassId: number;
  /** The next member to check against the full path (`check`): its batch (after the last, the uncovered) and place there; and how many its passes left unchecked. */
  checkAt: number;
  checkMember: number;
  checkDue: number;
}

/** Values compared with those kept from the last time, each kept as it is put (`!==`: full precision, NaN differs). */
class Stamp {
  private readonly values: unknown[] = [];
  private at = 0;
  private changed = false;

  begin(): void {
    this.at = 0;
    this.changed = false;
  }

  put(value: unknown): void {
    const at = this.at++;
    if (at < this.values.length && this.values[at] === value) return;
    this.values[at] = value;
    this.changed = true;
  }

  /** Whether any value differed from the last time (or there were another number of them). */
  end(): boolean {
    if (this.values.length !== this.at) {
      this.values.length = this.at;
      this.changed = true;
    }
    return this.changed;
  }

  /** Whether `other` holds the same values. */
  equals(other: Stamp): boolean {
    const a = this.values, b = other.values;
    if (a.length !== b.length) return false;
    for (let index = 0; index < a.length; index += 1) if (a[index] !== b[index]) return false;
    return true;
  }
}

/**
 * How a Scene's batcher drew its passes since it was made. Members of passes that reached its retained work were
 * skipped outright (`skippedMembers`: nothing read) or read again because the journal or a poll named them
 * (`rereadMembers`); members of passes on the full path (a new list, a lost journal, a heal) count in `fullMembers`.
 * Passes kept their batches (`retainedPasses`), grouped again (`regroupedPasses`) or took the full path
 * (`fullPasses`); some of the first were grouped again because fewer batches would do since members moved
 * (`tightenedPasses`). The retained passes check their members against the full path a share at a time, and count each time
 * they have been through all of them (`checkedPasses`: once in `LAYER_FULL_CHECK_INTERVAL` passes, and each pass while
 * `verifyRetainedOverlayBatches` is on); a difference is healed and counted in `heals`, or while verifying in
 * `mismatches`, with the kinds of input missed (`missedKinds`) and the first few differences described.
 */
export interface OverlayBatchWork {
  skippedMembers: number;
  rereadMembers: number;
  fullMembers: number;
  retainedPasses: number;
  regroupedPasses: number;
  tightenedPasses: number;
  fullPasses: number;
  checkedPasses: number;
  heals: number;
  mismatches: number;
  missedKinds: string[];
  mismatchDetails: string[];
  /**
   * How a blended pass's list differed from the one it kept: the same meshes in the same order with other submeshes (a
   * redraw that rebuilt them), the same meshes in another order (the back-to-front sort), or other meshes.
   */
  transparentListChanges: { subMeshes: number; order: number; members: number };
}

/** Draws whose order a check round compares with all others where the draws are piled over each other. */
const ORDER_CHECKS = 8;
/** Steps a draw, on average, that finding whether moved draws keep the batches' order may take before the pass is grouped anew. */
const ORDER_STEPS_PER_DRAW = 128;
/** Differences `OverlayBatchWork.mismatchDetails` describes, and kinds `missedKinds` names. */
const MAX_MISMATCH_DETAILS = 4;
const MAX_MISSED_KINDS = 8;

let verifies = false;

/**
 * Debugging aid: every retained pass of every frame is checked against the full path, worked out on the verifier's
 * own entries and vertex copies, before it draws: classification, readings, bounds, batches in order, readiness, and
 * what each batch mesh it would draw from without refilling holds (`OverlayBatchWork.mismatches`, healed as found).
 * Each layer's drawable mesh list is compared with a full filter every frame too (`verifyLayerDrawableMeshes`).
 */
export function verifyRetainedOverlayBatches(enabled: boolean): void {
  verifies = enabled;
  verifyLayerDrawableMeshes(enabled);
}

/** A batch mesh kept between frames, with what its buffers hold. */
interface Slot {
  mesh: Mesh;
  /** Which of `EXTRA_KINDS` its buffers hold, as bits. */
  layout: number;
  vertexCapacity: number;
  indexCapacity: number;
  /** What the buffers hold (`vertexCount` and `indexCount` of them in use). */
  positions: Float32Array;
  extras: Array<Float32Array | null>;
  /** Each vertex's world matrix, three rows of four floats, in `worldBuffer` (the `DRAW_BATCH_WORLD_KINDS` attributes). */
  worlds: Float32Array;
  worldBuffer: Buffer | null;
  /** Each vertex's colour with alpha, its tint, its texel grid, its alpha rule, then its clip: twenty floats, in `styleBuffer` (the five style attributes). */
  styles: Float32Array;
  styleBuffer: Buffer | null;
  /** A batch of glyphs: each vertex's atlas rectangle, Material rectangle, and colour with visibility, or an MSDF glyph's field (`glyphKinds`, in `textBuffer`). */
  texts: Float32Array;
  textBuffer: Buffer | null;
  indices: Uint16Array | Uint32Array;
  vertexCount: number;
  indexCount: number;
  /** The members' Effect and the batch's last found to differ by the batch's define alone. */
  memberEffect: Effect | null;
  batchEffect: Effect | null;
  /** What its members sample, by the number their vertices carry; empty while they share the one texture its first member binds. */
  textures: Array<BaseTexture | null>;
  /** The binding a batch that samples the shared page draws: its first member's, with the page for its texture. */
  pageBinding: { -readonly [K in keyof UnlitBinding]: UnlitBinding[K] } | null;
  /** The batch whose fill (`serial`) the buffers hold; null while they hold no batch's whole fill. */
  owner: Batch | null;
  serial: number;
  /** The Engine frame that last drew from it: it draws once per Engine frame. */
  usedFrame: number;
  /**
   * When Babylon's readiness gate last said yes to the batch mesh as it now stands (0: not since something the gate
   * reads was written), for the batch of which first member, and in which render pass. The answer is kept while each
   * member's own is older: what makes a member ask again makes the batch mesh ask too.
   */
  askedAt: number;
  askedFor: Entry | null;
  askedPass: number;
}

/** The arrays a batch's values are written to: a slot's, or the verifier's. */
interface BatchArrays {
  positions: Float32Array;
  extras: Array<Float32Array | null>;
  worlds: Float32Array;
  styles: Float32Array;
  texts: Float32Array;
  indices: Uint16Array | Uint32Array | Float64Array;
}

/** A batch's arrays, by number (`Spans`): an extra kind's is `EXTRAS + kind`. */
const POSITIONS = 0, WORLDS = 1, STYLES = 2, TEXTS = 3, INDICES = 4, EXTRAS = 5;

/** Which stretch of each of a batch's arrays writes changed: from its first changed value to its last. */
class Spans {
  readonly from: number[] = [];
  readonly to: number[] = [];

  clear(): void {
    for (let array = 0; array < EXTRAS + EXTRA_KINDS.length; array += 1) { this.from[array] = Infinity; this.to[array] = 0; }
  }

  add(array: number, from: number, to: number): void {
    if (from < this.from[array]!) this.from[array] = from;
    if (to > this.to[array]!) this.to[array] = to;
  }

  has(array: number): boolean {
    return this.to[array]! > this.from[array]!;
  }
}

/**
 * Why a draw goes on its own: it is its pass's only draw, what it draws with or how it is posed cannot join a batch, or
 * no other draw of its pass draws the same or can go with it.
 */
export type OverlayAloneReason = "single" | "material" | "transform" | "vertexColor" | "other" | "unmatched";
/**
 * Batched passes counted (`countOverlayBatches`): the draws asked for (`visuals`), the draws made, the batches among
 * them with the visuals they drew, and the visuals drawn on their own by reason: a pass's only draw, a Material no
 * batch draws (a 3D-lit sprite, an authored one the compiler did not mark), a mirrored pose (or one that is not affine), vertex
 * colours, anything else a batch cannot reproduce, and batchable visuals no other draw matched (or whose batch could
 * not draw as one then). Batchable visuals that cover no pixel (scrolled out of their box, off the target) are left
 * out (`uncovered`). `visuals` is `batched` plus `uncovered` plus every `alone` count.
 */
export interface OverlayBatchStats {
  visuals: number;
  draws: number;
  batches: number;
  batched: number;
  uncovered: number;
  alone: Record<OverlayAloneReason, number>;
}

export function emptyOverlayBatchStats(): OverlayBatchStats {
  return { visuals: 0, draws: 0, batches: 0, batched: 0, uncovered: 0, alone: { single: 0, material: 0, transform: 0, vertexColor: 0, other: 0, unmatched: 0 } };
}

/** Copies `from`'s counts into `to` (a new one when not given) and returns it. */
export function copyOverlayBatchStats(from: OverlayBatchStats, to: OverlayBatchStats = emptyOverlayBatchStats()): OverlayBatchStats {
  to.visuals = from.visuals; to.draws = from.draws; to.batches = from.batches; to.batched = from.batched; to.uncovered = from.uncovered;
  Object.assign(to.alone, from.alone);
  return to;
}

/** The counts being added to, and where passes drawn while nothing counts go (never read). */
let counting: OverlayBatchStats | undefined;
const uncounted = emptyOverlayBatchStats();

/**
 * Adds the batched passes drawn while `draw` runs to `stats`: a view counts its frame's Scene Layers this way
 * (`RenderDiagnostics.layerBatches`). Passes drawn outside any such call are not counted.
 */
export function countOverlayBatches<T>(stats: OverlayBatchStats, draw: () => T): T {
  const previous = counting;
  counting = stats;
  try {
    return draw();
  } finally {
    counting = previous;
  }
}

const CLASSIFIED_REASONS: readonly ClassifiedReason[] = ["material", "transform", "vertexColor", "other"];

function emptyTally(): Record<ClassifiedReason, number> {
  return { material: 0, transform: 0, vertexColor: 0, other: 0 };
}

/** The float data of a tightly packed 32-bit float vertex buffer of `size` components, or null. */
function packedFloats(mesh: Mesh, kind: string, size: number): FloatArray | null {
  const buffer = mesh.getVertexBuffer(kind);
  if (!buffer || buffer.type !== VertexBuffer.FLOAT || buffer.normalized || buffer.getSize() !== size) return null;
  if (buffer.byteOffset !== 0 || buffer.byteStride !== size * 4 || buffer.getIsInstanced()) return null;
  const data = buffer.getData();
  return data instanceof Float32Array || Array.isArray(data) ? data : null;
}

/**
 * Reads the member's vertices and world matrix as its own draw gives them to the vertex stage into `bake`: the
 * positions its vertex buffer holds, in 32 bits, and the world matrix the floating origin uploads (translation minus the
 * eye, then 32-bit); false when it has no such positions.
 */
function bakeInto(bake: Bake, mesh: Mesh, eye: Eye): boolean {
  const source = packedFloats(mesh, VertexBuffer.PositionKind, 3);
  if (!source) return false;
  if (bake.copy.length !== source.length) bake.copy = new Float32Array(source.length);
  bake.copy.set(source);
  const { copy, min, max } = bake;
  min[0] = min[1] = min[2] = Number.POSITIVE_INFINITY;
  max[0] = max[1] = max[2] = Number.NEGATIVE_INFINITY;
  for (let index = 0; index + 2 < copy.length; index += 3) {
    const x = copy[index]!, y = copy[index + 1]!, z = copy[index + 2]!;
    if (x < min[0]) min[0] = x; if (x > max[0]) max[0] = x;
    if (y < min[1]) min[1] = y; if (y > max[1]) max[1] = y;
    if (z < min[2]) min[2] = z; if (z > max[2]) max[2] = z;
  }
  bake.world = worldRows(mesh.getWorldMatrix(), eye, bake.rows);
  return true;
}

/**
 * Reads the pose alone of a draw that may batch, which is all that moved: what else was read of it holds. False for one
 * that draws on its own, before or from now on (a pose that mirrors).
 */
function reposed(entry: Entry, eye: Eye): boolean {
  const { mesh, bake } = entry;
  if (!mesh || !bake) return false;
  const world = worldRows(mesh.getWorldMatrix(), eye, bake.rows);
  if (!world) return false;
  bake.world = world;
  return true;
}

/** Floats of a world matrix a batch carries per vertex: three rows. */
const WORLD_FLOATS = 12;
/** Floats of a member's own values a batch carries per vertex: its colour with alpha, its tint, its texel grid, its alpha rule, then its clip. */
const STYLE_FLOATS = 20;
const STYLE_KINDS = [DRAW_BATCH_COLOR_KIND, DRAW_BATCH_TINT_KIND, DRAW_BATCH_TEXEL_KIND, DRAW_BATCH_ALPHA_KIND, DRAW_BATCH_CLIP_KIND] as const;
/** What a member no clip cuts carries for one: more pixels than any target has. */
const UNCUT = [0, 0, 2 ** 20, 2 ** 20] as const;
/**
 * The vertex data a batch carries besides positions, where its members have it: UVs for any Material, and for an
 * authored one, whose graph may read them, normals, tangents and second UVs.
 */
const EXTRA_KINDS = [VertexBuffer.UVKind, VertexBuffer.NormalKind, VertexBuffer.TangentKind, VertexBuffer.UV2Kind] as const;
const EXTRA_SIZES = [2, 3, 4, 2] as const;
/** The layout bit of a batch of a text Material's glyphs, which carries `DRAW_BATCH_TEXT_KINDS` too. */
const TEXT_LAYOUT = 1 << EXTRA_KINDS.length;
/** The layout bit of a batch of the unlit Material's MSDF glyphs, which carries `DRAW_BATCH_MSDF_KINDS` too. */
const MSDF_LAYOUT = TEXT_LAYOUT << 1;
/** Floats of a glyph's own values a batch carries per vertex, of either kind: an MSDF glyph's leave the last four unread. */
const TEXT_FLOATS = DRAW_BATCH_TEXT_KINDS.length * 4;

const NO_KINDS: readonly string[] = [];

/** The vertex attributes a batch of `layout` carries its glyphs' own values in; none where it draws no glyphs. */
function glyphKinds(layout: number): readonly string[] {
  return layout & TEXT_LAYOUT ? DRAW_BATCH_TEXT_KINDS : layout & MSDF_LAYOUT ? DRAW_BATCH_MSDF_KINDS : NO_KINDS;
}

/**
 * The first three rows of `world` as a draw uploads it (`OffsetWorldToRef`, then 32 bits), into `rows`; null for a
 * matrix that is not affine or that mirrors: Babylon draws a mesh of negative determinant with its faces the other
 * way round.
 */
function worldRows(world: Matrix, eye: Eye, rows: Float32Array): Float32Array | null {
  const m = world.asArray();
  if (m[3] !== 0 || m[7] !== 0 || m[11] !== 0 || m[15] !== 1 || world.determinant() < 0) return null;
  for (let row = 0; row < 3; row += 1) {
    rows[row * 4] = m[row]!;
    rows[row * 4 + 1] = m[row + 4]!;
    rows[row * 4 + 2] = m[row + 8]!;
  }
  rows[3] = m[12]! - eye.x;
  rows[7] = m[13]! - eye.y;
  rows[11] = m[14]! - eye.z;
  return rows;
}

function sameColor(a: readonly number[], b: readonly number[]): boolean {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
}

/** The texture a batch samples for `entry`: the shared page its image is on, else its binding's own, or its glyph's atlas. */
function sampled(entry: Entry): BaseTexture | null {
  return entry.cell?.page ?? (entry.text ? entry.text.atlas : entry.binding?.texture ?? null);
}

/** Whether one batch can sample for both draws: their textures are in one set, or are the same. */
function sampleTogether(a: Entry, b: Entry): boolean {
  return a.set || b.set ? a.set === b.set : sampled(a) === sampled(b);
}

function samplingOf(texture: BaseTexture): Sampling {
  return { internal: texture.getInternalTexture()!, wrapU: texture.wrapU, wrapV: texture.wrapV, anisotropy: texture.anisotropicFilteringLevel };
}

/** Whether the GPU samples `texture` as `sampling`. */
function samplesAs(texture: BaseTexture | null | undefined, sampling: Sampling | null | undefined): boolean {
  return !!texture && !!sampling && texture.getInternalTexture() === sampling.internal && texture.wrapU === sampling.wrapU && texture.wrapV === sampling.wrapV &&
    texture.anisotropicFilteringLevel === sampling.anisotropy;
}

/** Whether the GPU samples `a` as it does `b`. */
function samplesAlike(a: BaseTexture, b: BaseTexture): boolean {
  return a === b || (a.getInternalTexture() === b.getInternalTexture() && a.wrapU === b.wrapU && a.wrapV === b.wrapV && a.anisotropicFilteringLevel === b.anisotropicFilteringLevel);
}

/** Where `sampling` can go in `set`: its first free place, or -1. One GPU texture cannot be sampled two ways in a draw. */
function freePlace(set: TextureSet, sampling: Sampling): number {
  return set.textures.some((held) => held?.internal === sampling.internal) ? -1 : set.textures.indexOf(null);
}

/** Gives `entry` its place among the textures of its batches. */
function seat(entry: Entry, set: TextureSet | null, at: number): void {
  entry.set = set;
  if (set) set.used |= 1 << at;
  if (entry.at === at) return;
  entry.at = at;
  entry.restyled = true;
}

/**
 * Whether two unlit draws bind the same values (`bindUnlitUniforms`) but for those a batch carries per vertex: the colour
 * and alpha, an MSDF glyph's field and, where every draw blends (a Scene Layer's paint order), the alpha rule.
 */
function sameBinding(entryA: Entry, entryB: Entry): boolean {
  const a = entryA.binding!, b = entryB.binding!;
  if (entryA.ordered !== entryB.ordered) return false;
  if (!entryA.ordered && (a.cutoff !== b.cutoff || a.blend !== b.blend || a.textureAlpha !== b.textureAlpha || unlitAlphaUse(entryA.mesh!, a) !== unlitAlphaUse(entryB.mesh!, b)))
    return false;
  return sampleTogether(entryA, entryB);
}

/** `binding` with `page` for its texture, in the slot's own object. */
function pageBinding(slot: Slot, binding: UnlitBinding, page: BaseTexture): UnlitBinding {
  const own = (slot.pageBinding ??= { ...binding });
  own.texture = page; own.color = binding.color; own.alpha = binding.alpha; own.cutoff = binding.cutoff; own.blend = binding.blend;
  own.textureAlpha = binding.textureAlpha; own.msdf = binding.msdf;
  return own;
}

/**
 * Whether `texture`'s matrix gives the unlit graph the UVs it was given (`UnlitUvBlock`): a `Texture`'s unmoved one,
 * which Babylon builds with its translation in the third row, or the identity of any other texture.
 */
function keepsUvs(texture: BaseTexture): boolean {
  const matrix = texture.getTextureMatrix();
  return matrix.isIdentityAs3x2() || matrix.isIdentity();
}

/**
 * Whether `texture`'s matrix turns the V of the UVs over and does nothing else: a compressed texture's, whose rows are
 * stored from the top (`resource-cache.ts`).
 */
function flipsUvs(texture: BaseTexture): boolean {
  const { m } = texture.getTextureMatrix();
  return m[0] === 1 && m[1] === 0 && m[4] === 0 && m[5] === -1 && m[8] === 0 && m[9] === 1;
}

/** Whether `a` and `b` (both batchable) bind and draw the same: one draw can draw both. */
function sameDraw(a: Entry, b: Entry): boolean {
  if (a.material !== b.material || !sameOverlayClip(a.scissor, b.scissor) || a.layout !== b.layout) return false;
  const meshA = a.mesh!, meshB = b.mesh!;
  if (meshA.sideOrientation !== meshB.sideOrientation) return false;
  // A glyph's visibility goes with its vertices; what its text binds once for a draw is its atlas, mode and field.
  if (a.text && b.text) {
    if (!sampleTogether(a, b) || a.text.mode !== b.text.mode || a.text.stroke !== b.text.stroke ||
      a.text.weight !== b.text.weight || a.text.distanceRange !== b.text.distanceRange ||
      !sameColor(a.text.outlineColor, b.text.outlineColor)) return false;
  } else if (meshA.visibility !== meshB.visibility) return false;
  // What else a draw binds per mesh: the unlit binding, or an authored Material's lighting term, Receive Shadows.
  if (a.binding && b.binding) return sameBinding(a, b);
  for (let index = 0; index < a.shared.length; index += 1) if (a.shared[index] !== b.shared[index]) return false;
  return meshA.receiveShadows === meshB.receiveShadows && a.shared.length === b.shared.length;
}

/** Whether `mesh`'s bounding box contains what it draws: no skinning, morphs, lattice, instances or moving vertex stage. */
function boundsHold(mesh: AbstractMesh, material: Material | null): boolean {
  if (!(mesh instanceof Mesh) || mesh.hasInstances || mesh.hasThinInstances || mesh.skeleton || mesh.morphTargetManager) return false;
  if (mesh.doNotSyncBoundingInfo || hasMeshLatticeDeformer(mesh)) return false;
  return !material || isBoundedMaterial(material) || hasStockOrPlannedVertexStage(material);
}

/**
 * How far (pixels) the rasterizer may place an edge from where it projects: it rounds vertices to a grid of at least 1/16
 * of a pixel (OpenGL ES's fewest subpixel bits), and each of two draws that meet may be rounded its own way.
 */
const PIXEL_SLACK = 1 / 8;
/** A draw's place is worked out in 32 bits: a few roundings of the largest of its terms. */
const FLOAT_SLACK = 2 ** -21;

function sameBounds(a: Bounds, b: Bounds): boolean {
  return a.minX === b.minX && a.minY === b.minY && a.maxX === b.maxX && a.maxY === b.maxY;
}

/** What batches of one draw share, to find them quickly: the textures they sample or, untextured, their Material. */
function drawKey(entry: Entry): object {
  return entry.set ?? sampled(entry) ?? entry.material!;
}

function createBake(): Bake {
  return { copy: new Float32Array(0), rows: new Float32Array(WORLD_FLOATS), world: null, min: [0, 0, 0], max: [0, 0, 0] };
}

function createEntry(subMesh: SubMesh, record: PassRecord | null): Entry {
  return {
    subMesh, record, node: null, mesh: null, material: null, binding: null, cell: null, mixed: null, flips: false, set: null, at: 0, text: null, shared: [], clip: null, scissor: null, cut: [...UNCUT], bake: null, ownBake: createBake(),
    extras: EXTRA_KINDS.map(() => null), layout: 0, indices: null, minX: 0, minY: 0, maxX: 0, maxY: 0, index: -1, batch: -1,
    vertexAt: 0, indexAt: 0, filledVertices: 0, filledIndices: 0, unfilled: false, restyled: false, ordered: false, alone: null, drawStamp: new Stamp(),
    ready: false, readyKnown: false, askedAt: 0, queued: false, changes: 0, polled: false, trackedMaterial: null, trackedTexture: null,
    style: new Float32Array(STYLE_FLOATS), glyph: new Float32Array(TEXT_FLOATS),
  };
}

function createBatch(): Batch {
  return { entries: [], seated: 0, minX: 0, minY: 0, maxX: 0, maxY: 0, slot: null, serial: -1, unfilled: new FrameList() };
}

function createRecord(): PassRecord {
  return {
    transparent: false, sorted: [], entries: [], batches: [], batchCount: 0, grouped: false, listChanged: false, loose: false, loosePasses: 0, orderAt: 0, sets: [], uncovered: new FrameList(), dirty: new FrameList(), polled: [], tally: emptyTally(),
    transform: new Float64Array(16), marginX: 0, marginY: 0, gridWidth: 0, gridHeight: 0, eyeX: 0, eyeY: 0, eyeZ: 0, atlas: null, atlasRevision: -1, mixing: false, latticeRevision: -1,
    readinessRevision: -1, renderPassId: -1, checkAt: 0, checkMember: 0, checkDue: 0,
  };
}

/** Whether `kept` lists the first `count` of `sorted`, in order. */
function sameList(kept: readonly SubMesh[], sorted: readonly SubMesh[], count: number): boolean {
  if (kept.length !== count) return false;
  for (let index = 0; index < count; index += 1) if (kept[index] !== sorted[index]) return false;
  return true;
}

/**
 * Puts what grouping compares for `entry` into its draw stamp and says whether any of it changed since its last reading:
 * whether it may batch, and what `sameDraw` and `drawKey` compare (at full precision) but for its scissor, which its
 * bounds give (`bound`), and with the texture it samples for the set that texture is in, which grouping gives
 * (`seatTextures`).
 */
function stampDraw(entry: Entry): boolean {
  const stamp = entry.drawStamp;
  stamp.begin();
  const mesh = entry.mesh;
  stamp.put(mesh);
  if (mesh) {
    stamp.put(entry.material);
    stamp.put(entry.layout);
    stamp.put(mesh.sideOrientation);
    const text = entry.text;
    // By how the GPU samples it, where another texture object that samples the same changes nothing.
    const texture = entry.mixed;
    stamp.put(texture !== null);
    if (texture) { stamp.put(texture.getInternalTexture()); stamp.put(texture.wrapU); stamp.put(texture.wrapV); stamp.put(texture.anisotropicFilteringLevel); }
    else stamp.put(sampled(entry));
    stamp.put(text !== null);
    if (text) {
      stamp.put(text.mode); stamp.put(text.stroke); stamp.put(text.weight); stamp.put(text.distanceRange);
      stamp.put(text.outlineColor[0]); stamp.put(text.outlineColor[1]); stamp.put(text.outlineColor[2]);
    } else {
      stamp.put(mesh.visibility);
    }
    const binding = entry.binding;
    stamp.put(binding !== null);
    if (binding) {
      stamp.put(entry.ordered);
      if (!entry.ordered) { stamp.put(binding.cutoff); stamp.put(binding.blend); stamp.put(binding.textureAlpha); stamp.put(unlitAlphaUse(mesh, binding)); }
    } else {
      stamp.put(mesh.receiveShadows);
      for (let index = 0; index < entry.shared.length; index += 1) stamp.put(entry.shared[index]);
    }
  }
  return stamp.end();
}

/**
 * Writes what the member's own draw binds and a batch carries per vertex (`bindUnlitUniforms`, `TextMaterialBlock.bind`),
 * rounded to 32 bits as an upload rounds it, into `entry.style` and, for a glyph, `entry.glyph`.
 *
 * The member's own draw reads these objects as it draws; a batch keeps what it read until the render change journal names
 * the member. So whoever writes one has to note its mesh (`noteRenderChange`), or the batch shows the old value until a
 * check finds it, up to `LAYER_FULL_CHECK_INTERVAL` frames later. Those that do:
 * - the unlit binding, its MSDF field among it: `setUnlitBinding` and what else notes it in `unlit-material-blocks.ts`.
 *   Give it a new field; none of its writers changes one in place;
 * - a glyph's binding: `bindTextMaterialGlyph`;
 * - the clip `entry.cut` came from: `OverlayLayoutRenderer` and `applyEditorLayoutClips` through the refresh of the
 *   Scene's clips, which compares a mesh's rectangle with the object it saw last. A rectangle written in place is equal
 *   to itself there: a changed clip has to be a new object. A camera or target that moves it is the pass's own to see
 *   (`measurePass`);
 * - the overlay style and tint, the Sprite Tint, the visibility and the world matrix, each at its setter.
 */
function styleOf(entry: Entry): void {
  const style = entry.style;
  // An authored Material reads the tint alone.
  const binding = entry.binding, { opacity, tint } = overlayVisualStyle(entry.mesh!);
  style[0] = binding?.color[0] ?? 1; style[1] = binding?.color[1] ?? 1; style[2] = binding?.color[2] ?? 1; style[3] = binding?.alpha ?? 1;
  // A Sprite's own Tint multiplies the overlay's (`bindUnlitUniforms`).
  const sprite = spriteTintOf(entry.mesh!);
  style[4] = tint[0] * sprite[0]; style[5] = tint[1] * sprite[1]; style[6] = tint[2] * sprite[2]; style[7] = tint[3] * opacity * sprite[3];
  // The texel grid the member's own draw binds: over the whole of the texture, or over its image's cell where this
  // batch samples the page.
  unlitTexelGrid(binding?.texture ?? null, style, 8);
  const cell = entry.cell;
  if (cell) { style[8]! *= cell.width; style[9]! *= cell.height; }
  style[10] = cell?.x ?? UNLIT_TEXEL_WHOLE; style[11] = cell?.y ?? UNLIT_TEXEL_WHOLE;
  // The unlit graph alone has one.
  if (binding) unlitAlphaRule(entry.mesh!, binding, style, 12);
  else style.fill(0, 12, 16);
  // No member has the vertex colours the last of the rule is for: a batch reads which texture is the member's there.
  style[15] = entry.at;
  style.set(entry.cut, 16);
  if (entry.text) {
    const glyph = entry.glyph;
    glyph.set(entry.text.atlasRect, 0);
    glyph.set(entry.text.materialRect, 4);
    glyph.set(entry.text.color, 8);
    glyph[11] = entry.mesh!.visibility;
  } else if (entry.layout & MSDF_LAYOUT) {
    unlitMsdfField(binding!, entry.glyph);
    entry.glyph.fill(0, 8);
  }
}

/** Writes `count` values into `target` from `at`, those of `source` over and over, and notes what changed in `spans`. */
function write(target: Float32Array, at: number, source: ArrayLike<number>, count: number, spans: Spans, array: number): void {
  const length = source.length;
  let first = -1, last = -1;
  for (let offset = 0, from = 0; offset < count; offset += 1) {
    const value = Math.fround(source[from]!);
    if (target[at + offset] !== value) {
      target[at + offset] = value;
      if (first < 0) first = at + offset;
      last = at + offset;
    }
    from = from + 1 === length ? 0 : from + 1;
  }
  if (first >= 0) spans.add(array, first, last + 1);
}

/** `write` for UVs whose V their texture's matrix turns over (`flipsUvs`): as it does in the member's own draw, in 32 bits. */
function writeFlipped(target: Float32Array, at: number, source: ArrayLike<number>, count: number, spans: Spans, array: number): void {
  let first = -1, last = -1;
  for (let offset = 0; offset < count; offset += 1) {
    const own = Math.fround(source[offset]!), value = offset % 2 === 0 ? own : Math.fround(1 - own);
    if (target[at + offset] === value) continue;
    target[at + offset] = value;
    if (first < 0) first = at + offset;
    last = at + offset;
  }
  if (first >= 0) spans.add(array, first, last + 1);
}

/**
 * Writes one member's vertices, world matrix, style, glyph values, extra kinds and indices into `into` as its batch holds
 * them (`styleOf` written first): from vertex `vertex` and index `index` on, its indices counting from vertex `base`.
 */
function writeMember(into: BatchArrays, entry: Entry, vertex: number, index: number, base: number, spans: Spans): void {
  const own = entry.bake!.copy, vertices = own.length / 3;
  write(into.positions, vertex * 3, own, own.length, spans, POSITIONS);
  write(into.worlds, vertex * WORLD_FLOATS, entry.bake!.world!, vertices * WORLD_FLOATS, spans, WORLDS);
  write(into.styles, vertex * STYLE_FLOATS, entry.style, vertices * STYLE_FLOATS, spans, STYLES);
  if (glyphKinds(entry.layout).length > 0) write(into.texts, vertex * TEXT_FLOATS, entry.glyph, vertices * TEXT_FLOATS, spans, TEXTS);
  for (let kind = 0; kind < EXTRA_KINDS.length; kind += 1) {
    const target = into.extras[kind], size = EXTRA_SIZES[kind]!;
    if (!target) continue;
    const values = entry.extras[kind]!, from = vertex * size;
    if (!entry.flips || kind > 0) { write(target, from, values, vertices * size, spans, EXTRAS + kind); continue; }
    writeFlipped(target, from, values, vertices * size, spans, EXTRAS + kind);
  }
  const source = entry.indices!, { indices } = into;
  for (let offset = 0, at = index; offset < source.length; offset += 1, at += 1) {
    const value = source[offset]! + base;
    if (indices[at] !== value) { indices[at] = value; spans.add(INDICES, at, at + 1); }
  }
}

/** Whether `batch` may draw from `slot` in `frame`: not drawn from yet, and holding its fill or no kept batch's. */
function slotFree(slot: Slot, batch: Batch, frame: number): boolean {
  if (slot.usedFrame === frame) return false;
  const owner = slot.owner;
  return owner === batch || !owner || owner.slot !== slot || owner.serial !== slot.serial;
}

/** A batch's vertex and index counts. */
function batchCounts(members: readonly Entry[]): { vertices: number; indices: number } {
  let vertices = 0, indices = 0;
  for (let step = 0; step < members.length; step += 1) {
    const entry = members[step]!;
    vertices += entry.bake!.copy.length / 3;
    indices += entry.indices!.length;
  }
  return { vertices, indices };
}

/** A Material or texture the batcher polls once a frame: the members reading it, and what it read of it last. */
interface Poll {
  texture: boolean;
  stamp: Stamp;
  users: Set<Entry>;
}

/** Puts what the batcher reads of a Material or texture that has no write point the journal hears. */
function pollValues(stamp: Stamp, object: object, texture: boolean): boolean {
  stamp.begin();
  if (texture) {
    const value = object as BaseTexture;
    const internal = value.getInternalTexture();
    stamp.put(value.samplingMode); stamp.put(value.wrapU); stamp.put(value.wrapV); stamp.put(value.hasAlpha);
    stamp.put(internal); stamp.put(internal?.isReady ?? false); stamp.put(keepsUvs(value)); stamp.put(flipsUvs(value)); stamp.put(value.anisotropicFilteringLevel);
  } else {
    const material = object as Material;
    stamp.put(material.needDepthPrePass); stamp.put(material.separateCullingPass); stamp.put(isUnlitMaterial(material));
    stamp.put(isDrawBatchMaterial(material)); stamp.put(isDrawBatchTextMaterial(material)); stamp.put(isBoundedMaterial(material));
    stamp.put(hasStockOrPlannedVertexStage(material)); stamp.put(material.fillMode);
  }
  return stamp.end();
}

/**
 * Draws a Scene's sorted passes in batches (see the module comment). One per Scene, from `setSceneDrawBatching`.
 */
class OverlayDrawBatcher implements SceneDrawBatcher {
  private readonly scene: Scene;
  private readonly stopReadiness: () => void;
  private readonly stopRestores: () => void;
  /** Each pass of an Engine frame's kept work, by the pass's place among the frame's passes. */
  private readonly records: PassRecord[] = [];
  /** The Engine frame whose passes took the first `passCount` records. */
  private passFrame = -1;
  private passCount = 0;
  private fillSerial = 0;
  /** Counts the questions asked of Babylon's readiness gate, to tell which answers came first. */
  private questions = 0;
  /** Puts the pass's draws into batches, with the draws it was given last, the kind of each and each kind's first. */
  private readonly schedule = new DrawSchedule();
  private readonly scheduled = new FrameList<Entry>();
  /** Draws whose texture is in no set yet (`seatTextures`). */
  private readonly unseated: Entry[] = [];
  private readonly kinds: number[] = [];
  private readonly firsts = new FrameList<Entry>();
  /** Per draw key, the kinds of draws that have it (empty between `plan` calls). */
  private readonly kindsOfKey = new Map<object, number[]>();
  private readonly spans = new Spans();
  private readonly slots: Slot[] = [];
  private disposed = false;
  /** The Scene's render changes, and the kept entries by the mesh the journal names them by. */
  private reader: RenderChangeReader | null;
  private readonly entriesByNode = new Map<AbstractMesh, Entry[]>();
  /** A record's entries by submesh while its list changes (`setList`). */
  private readonly heldEntries = new Map<SubMesh, Entry>();
  /** Materials and textures read by kept entries, polled once an Engine frame (`pollShared`). */
  private readonly polls = new Map<object, Poll>();
  private pollFrame = -1;
  /** The pass's Scene transform, two of its viewport's pixels in NDC and its target's size where bounds are in pixels (`measurePass`). */
  private transform: Matrix | null = null;
  private marginX = 0;
  private marginY = 0;
  private gridWidth = 0;
  private gridHeight = 0;
  /** The pixels each clip of the pass leaves, as asked since it was measured. */
  private readonly clipPixels = new PassClipPixels();
  private readonly work: OverlayBatchWork = {
    skippedMembers: 0, rereadMembers: 0, fullMembers: 0, retainedPasses: 0, regroupedPasses: 0, tightenedPasses: 0, fullPasses: 0, checkedPasses: 0, heals: 0,
    mismatches: 0, missedKinds: [], mismatchDetails: [], transparentListChanges: { subMeshes: 0, order: 0, members: 0 },
  };
  private readonly scratchMeshes = new Map<AbstractMesh, number>();
  /** Before a regroup, each batch whose slot holds its fill, by its first member (`regroup`). */
  private readonly keptFills = new Map<Entry, { members: Entry[]; slot: Slot; serial: number; unfilled: Entry[] }>();
  /** The full check's own entry and arrays: it never reads or writes the retained path's. */
  private checkEntry: Entry | null = null;
  private checkArrays: BatchArrays = {
    positions: new Float32Array(0), extras: EXTRA_KINDS.map(() => null), worlds: new Float32Array(0), styles: new Float32Array(0), texts: new Float32Array(0),
    indices: new Float64Array(0),
  };
  private readonly scratchBounds: Bounds = { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  /** Members whose bounds a pass found changed. */
  private readonly boundsChanged = new FrameList<Entry>();
  /** Steps `outOfOrder` may still take for the pass at hand. */
  private orderSteps = 0;
  private readonly scratchCorner = { x: 0, y: 0, z: 0 };
  private readonly scratchGrid = [0, 0];
  private readonly scratchViewport = new Viewport(0, 0, 1, 1);
  /** The Scene's shared page of small images, which its batches sample; null while they sample their own textures. */
  private atlas: LayerImageAtlas | null;
  /** The batch programs asked for ahead (`warmPrograms`), by their Material, from one texture up, with the program of the draw they were taken from. */
  private readonly warmed = new Map<Material, { own: Effect; effects: Effect[] }>();
  /** Whether `warmPrograms` left some to ask for, as the driver had no room for them: it goes on with the next Engine frame. */
  private warming = false;
  /** The meshes drawn in the Engine frame `drawnFrame` (`drawn`) and in the frame that drew before it (`drawnBefore`). */
  private drawn = new FrameList<AbstractMesh>();
  private drawnBefore = new FrameList<AbstractMesh>();
  private drawnFrame = -1;

  constructor(scene: Scene) {
    this.scene = scene;
    this.atlas = new LayerImageAtlas(scene);
    this.reader = openRenderChangeReader(scene);
    this.stopReadiness = onSceneReadinessScope(scene, (scope) => {
      for (const mesh of scope) {
        const entries = this.entriesByNode.get(mesh);
        if (entries) for (const entry of entries) entry.readyKnown = false;
      }
    });
    // The Scene lists no batch mesh; each fill writes whole arrays, which the buffers keep.
    this.stopRestores = onContextRestored(scene, () => { for (const slot of this.slots) rebuildUnlistedMesh(slot.mesh); });
  }

  /** Whether batches sample the Scene's shared page of small images (they do unless turned off, as a proof does). */
  setImagePages(enabled: boolean): void {
    if (enabled === !!this.atlas || this.disposed) return;
    this.atlas?.dispose();
    this.atlas = enabled ? new LayerImageAtlas(this.scene) : null;
  }

  /**
   * Debug (`layerdebug mixtextures`): whether a batch may sample several textures. Off, the default, draws share a batch
   * only on one texture or the shared page, and no program of more than one is ever asked for.
   */
  mixing = false;

  /** Copies the images the shared page was asked for into their cells now (`LayerImageAtlas.flush`). */
  flushImagePages(): void {
    this.atlas?.flush();
  }

  /**
   * Asks for the programs that batches of what the Scene shows now can draw with, so that the first of them does not
   * compile one: for each Material with two draws or more, a batch's of one texture and up to as many as its draws
   * sample. Nothing waits for them; a batch whose program is not ready leaves its members to their own draws. So they go
   * behind what a view does wait for: no more at once than the Engine compiles ahead (`compileAheadBudget`), and none
   * where a request links inside the call, which leaves each to the first draw that needs it.
   */
  warmPrograms(): void {
    const engine = this.scene.getEngine();
    let room = compileAheadBudget(engine);
    this.warming = room <= 0 && !!engine.getCaps().parallelShaderCompile;
    if (room <= 0) return;
    const drawn = new Map<Material, { subMesh: SubMesh; draws: number; textures: Set<BaseTexture> }>();
    for (const mesh of this.scene.meshes) {
      const subMesh = mesh.isEnabled() && mesh.isVisible && mesh.subMeshes?.length === 1 ? mesh.subMeshes[0]! : null, material = subMesh?.getMaterial();
      if (!subMesh || !material || !(isUnlitMaterial(material) || isDrawBatchMaterial(material))) continue;
      let held = drawn.get(material);
      if (!held) drawn.set(material, held = { subMesh, draws: 0, textures: new Set() });
      else if (!drawnProgram(held.subMesh)) held.subMesh = subMesh;
      held.draws += 1;
      const texture = this.mixing && mixesBatchTextures(material) ? ((mesh instanceof Mesh ? textMaterialGlyphBinding(mesh)?.atlas : null) ?? unlitBinding(mesh).texture) : null;
      if (texture) held.textures.add(texture);
    }
    for (const [material, { subMesh, draws, textures }] of drawn) {
      if (draws < 2) continue;
      const own = drawnProgram(subMesh)?.effect;
      if (!own) continue;
      let warmed = this.warmed.get(material);
      if (warmed?.own !== own) {
        warmed?.effects.forEach((effect) => effect.dispose());
        if (!warmed) material.onDisposeObservable.addOnce(() => { this.cool(material); });
        this.warmed.set(material, warmed = { own, effects: [] });
      }
      for (let count = warmed.effects.length + 1; count <= Math.min(DRAW_BATCH_TEXTURES, Math.max(1, textures.size)); count += 1) {
        if (room <= 0) {
          this.warming = true;
          return;
        }
        const effect = requestBatchProgram(subMesh, count);
        if (!effect) break;
        warmed.effects.push(effect);
        if (!effect.isReady()) room -= 1;
      }
    }
  }

  private cool(material: Material): void {
    this.warmed.get(material)?.effects.forEach((effect) => effect.dispose());
    this.warmed.delete(material);
  }

  /** The shared page's images and those drawn there. */
  get imagePages(): { images: number; drawn: number } {
    return this.atlas?.counts ?? { images: 0, drawn: 0 };
  }

  /** What the batcher has done since it was made (`OverlayBatchWork`), as a copy. */
  get batchWork(): OverlayBatchWork {
    return {
      ...this.work, missedKinds: [...this.work.missedKinds], mismatchDetails: [...this.work.mismatchDetails],
      transparentListChanges: { ...this.work.transparentListChanges },
    };
  }

  draw(sorted: readonly SubMesh[], count: number, transparent: boolean, drawOne: (subMesh: SubMesh) => void): void {
    // The layer pass's batched time (`LayerFrameStats.batchMs`): upkeep and dispatch, apart from the Scene's own work.
    const started = beginLayerBatch();
    try {
      this.drawPass(sorted, count, transparent, drawOne);
    } finally {
      endLayerBatch(started);
    }
  }

  private drawPass(sorted: readonly SubMesh[], count: number, transparent: boolean, drawOne: (subMesh: SubMesh) => void): void {
    const scene = this.scene;
    this.startOutputs();
    if (this.disposed || scene.prePassRenderer) {
      for (let index = 0; index < count; index += 1) this.drawAlone(sorted[index]!, drawOne);
      return;
    }
    const stats = counting ?? uncounted;
    stats.visuals += count;
    if (count < 2) {
      stats.alone.single += count;
      stats.draws += count;
      for (let index = 0; index < count; index += 1) this.drawAlone(sorted[index]!, drawOne);
      return;
    }
    this.readChanges();
    const record = this.passRecord();
    if (record.transparent !== transparent || !sameList(record.sorted, sorted, count)) this.setList(record, sorted, count, transparent);
    const eye = scene.floatingOriginOffset;
    this.measurePass();
    try {
      if (!record.grouped) this.fullPath(record, eye);
      else {
        this.retainedPath(record, eye);
        this.check(record, eye);
      }
      for (let index = 0; index < CLASSIFIED_REASONS.length; index += 1) stats.alone[CLASSIFIED_REASONS[index]!] += record.tally[CLASSIFIED_REASONS[index]!];
      this.drawBatches(record, transparent, drawOne, stats);
    } catch (error) {
      record.grouped = false;
      // A fill it cut short may not have uploaded what its arrays say: each buffer is made anew.
      for (const slot of this.slots) { slot.owner = null; slot.vertexCapacity = 0; }
      throw error;
    }
  }

  outputs(): readonly AbstractMesh[] {
    return (this.drawnFrame === this.scene.getEngine().frameId ? this.drawnBefore : this.drawn).array();
  }

  /** The first pass of an Engine frame starts its list of drawn meshes (the last frame's is kept for `outputs`), and asks for programs still to be asked for. */
  private startOutputs(): void {
    const frame = this.scene.getEngine().frameId;
    if (frame === this.drawnFrame) return;
    const before = this.drawnBefore;
    this.drawnBefore = this.drawn;
    this.drawn = before;
    before.clear();
    this.drawnFrame = frame;
    if (this.warming) this.warmPrograms();
  }

  /** Draws `subMesh` on its own, as `drawOne` draws it, and notes its mesh among the frame's drawn meshes. */
  private drawAlone(subMesh: SubMesh, drawOne: (subMesh: SubMesh) => void): void {
    this.drawn.push(subMesh.getMesh());
    drawOne(subMesh);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopReadiness();
    this.stopRestores();
    for (const slot of this.slots) {
      slot.mesh.dispose(false, false);
      slot.worldBuffer?.dispose();
      slot.styleBuffer?.dispose();
      slot.textBuffer?.dispose();
    }
    this.slots.length = 0;
    for (const record of this.records) this.dropRecord(record);
    this.records.length = 0;
    this.entriesByNode.clear();
    this.polls.clear();
    this.reader?.dispose();
    this.reader = null;
    this.checkEntry = null;
    this.scheduled.clear();
    this.firsts.clear();
    this.atlas?.dispose();
    this.atlas = null;
    this.warming = false;
    for (const material of [...this.warmed.keys()]) this.cool(material);
    this.drawn.clear();
    this.drawnBefore.clear();
  }

  /**
   * Reads the Scene's render changes since the last pass into the re-read lists of the records whose lists hold the
   * meshes named (a journal this reader fell behind on sends every record down the full path), and polls the Materials
   * and textures in use once an Engine frame.
   */
  private readChanges(): void {
    if (this.reader && !this.reader.drain(this.visitChange)) for (const record of this.records) record.grouped = false;
    const frame = this.scene.getEngine().frameId;
    if (frame === this.pollFrame) return;
    this.pollFrame = frame;
    // Not by iterator, which would make a pair of each.
    this.polls.forEach(this.pollOne);
  }

  private readonly pollOne = (poll: Poll, object: object): void => {
    if (pollValues(poll.stamp, object, poll.texture)) for (const entry of poll.users) markDirty(entry);
  };

  private readonly visitChange = (node: Node, kinds: number): void => {
    const entries = this.entriesByNode.get(node as AbstractMesh);
    if (entries) for (let index = 0; index < entries.length; index += 1) markDirty(entries[index]!, kinds);
  };

  /**
   * The kept work of the frame's next pass. A new Engine frame starts from the first record, and records the last frame
   * drew no pass with let their members go.
   */
  private passRecord(): PassRecord {
    const frame = this.scene.getEngine().frameId;
    if (frame !== this.passFrame) {
      for (let index = this.passCount; index < this.records.length; index += 1) this.dropRecord(this.records[index]!);
      this.records.length = Math.min(this.records.length, this.passCount);
      this.passFrame = frame;
      this.passCount = 0;
    }
    const index = this.passCount++;
    return (this.records[index] ??= createRecord());
  }

  /**
   * Gives `record` another list. Members it already held keep their entries and readings (the journal kept following
   * them); new members get entries read at the pass, and the pass groups again. Another blend mode starts over.
   */
  private setList(record: PassRecord, sorted: readonly SubMesh[], count: number, transparent: boolean): void {
    if (transparent && record.transparent && record.sorted.length > 0) this.countListChange(record.sorted, sorted, count);
    const held = this.heldEntries;
    if (record.transparent === transparent) for (const entry of record.entries) held.set(entry.subMesh, entry);
    else {
      for (const entry of record.entries) this.forget(entry);
      record.grouped = false;
    }
    record.transparent = transparent;
    record.sorted.length = count;
    record.entries.length = count;
    record.polled.length = 0;
    for (let index = 0; index < count; index += 1) {
      const subMesh = sorted[index]!;
      record.sorted[index] = subMesh;
      let entry = held.get(subMesh);
      if (entry) held.delete(subMesh);
      else {
        entry = createEntry(subMesh, record);
        const node = (entry.node = subMesh.getMesh());
        let list = this.entriesByNode.get(node);
        if (!list) this.entriesByNode.set(node, (list = []));
        list.push(entry);
        entry.polled = !journalFollows(node);
        markDirty(entry);
      }
      record.entries[index] = entry;
      if (entry.polled) record.polled.push(entry);
    }
    // Members the list no longer holds.
    for (const entry of held.values()) {
      if (entry.alone) record.tally[entry.alone] -= 1;
      this.forget(entry);
    }
    held.clear();
    record.listChanged = true;
  }

  /** Counts how a blended pass's new list differs from the one it kept (`OverlayBatchWork.transparentListChanges`). */
  private countListChange(kept: readonly SubMesh[], sorted: readonly SubMesh[], count: number): void {
    const changes = this.work.transparentListChanges;
    let inOrder = kept.length === count;
    for (let index = 0; inOrder && index < count; index += 1) if (kept[index]!.getMesh() !== sorted[index]!.getMesh()) inOrder = false;
    if (inOrder) {
      changes.subMeshes += 1;
      return;
    }
    // The same meshes, each as many times, in another order?
    const tally = this.scratchMeshes;
    tally.clear();
    for (const subMesh of kept) tally.set(subMesh.getMesh(), (tally.get(subMesh.getMesh()) ?? 0) + 1);
    let same = kept.length === count;
    for (let index = 0; same && index < count; index += 1) {
      const mesh = sorted[index]!.getMesh(), left = tally.get(mesh) ?? 0;
      if (left === 0) same = false;
      else tally.set(mesh, left - 1);
    }
    tally.clear();
    if (same) changes.order += 1;
    else changes.members += 1;
  }

  /** Takes `entry` out of the journal's index and the polls. */
  private forget(entry: Entry): void {
    const node = entry.node;
    if (node) {
      const list = this.entriesByNode.get(node);
      const at = list ? list.indexOf(entry) : -1;
      if (at >= 0) {
        list!.splice(at, 1);
        if (list!.length === 0) this.entriesByNode.delete(node);
      }
    }
    this.track(entry, null, null);
    entry.node = null;
    entry.record = null;
  }

  private dropRecord(record: PassRecord): void {
    for (const batch of record.batches) {
      if (batch.slot?.owner === batch) batch.slot.owner = null;
      batch.slot = null;
      batch.entries.length = 0;
      batch.unfilled.clear();
    }
    for (const entry of record.entries) this.forget(entry);
    record.batches.length = 0;
    record.batchCount = 0;
    record.sets.length = 0;
    record.uncovered.clear();
    record.entries.length = 0;
    record.sorted.length = 0;
    record.dirty.clear();
    record.polled.length = 0;
    record.grouped = false;
  }

  /** Polls `material` and `texture` for `entry` from now on, in place of what it was polled through. */
  private track(entry: Entry, material: object | null, texture: object | null): void {
    if (entry.trackedMaterial !== material) {
      this.untrack(entry, entry.trackedMaterial);
      entry.trackedMaterial = material;
      this.trackOne(entry, material, false);
    }
    if (entry.trackedTexture !== texture) {
      this.untrack(entry, entry.trackedTexture);
      entry.trackedTexture = texture;
      this.trackOne(entry, texture, true);
    }
  }

  private trackOne(entry: Entry, object: object | null, texture: boolean): void {
    if (!object) return;
    let poll = this.polls.get(object);
    if (!poll) {
      poll = { texture, stamp: new Stamp(), users: new Set() };
      pollValues(poll.stamp, object, texture);
      this.polls.set(object, poll);
    }
    poll.users.add(entry);
  }

  private untrack(entry: Entry, object: object | null): void {
    if (!object) return;
    const poll = this.polls.get(object);
    if (!poll) return;
    poll.users.delete(entry);
    if (poll.users.size === 0) this.polls.delete(object);
  }

  private release(entry: Entry): void {
    entry.mesh = null; entry.material = null; entry.binding = null; entry.cell = null; entry.mixed = null; entry.text = null; entry.clip = null; entry.scissor = null; entry.bake = null; entry.indices = null;
    entry.extras.fill(null);
    entry.shared.length = 0;
    entry.layout = 0;
  }

  /**
   * The pass's Scene transform and margins: two of the camera viewport's pixels in NDC (`toGlobalToRef` fills the ref
   * but returns the camera's normalised viewport). Bounds are in the target's own pixels when the viewport is all of it
   * and each pixel has one sample, at its centre, as Play's Scene Layers draw.
   */
  private measurePass(): void {
    const scene = this.scene, engine = scene.getEngine();
    this.transform = scene.getTransformMatrix();
    const width = engine.getRenderWidth(), height = engine.getRenderHeight();
    const viewport = this.scratchViewport;
    if (scene.activeCamera) scene.activeCamera.viewport.toGlobalToRef(width, height, viewport);
    else { viewport.width = width; viewport.height = height; }
    // NDC spans 2 across the camera's viewport: two of its pixels.
    this.marginX = 4 / Math.max(1, viewport.width);
    this.marginY = 4 / Math.max(1, viewport.height);
    const samples = (engine as unknown as { _currentRenderTarget: { samples: number } | null })._currentRenderTarget?.samples ?? 1;
    const whole = samples <= 1 && viewport.x === 0 && viewport.y === 0 && viewport.width === width && viewport.height === height;
    this.gridWidth = whole ? width : 0;
    this.gridHeight = whole ? height : 0;
    this.clipPixels.begin();
  }

  /**
   * Reads `entry` anew for the record (classification, polls) and keeps its tally. Its readiness is asked again unless
   * `named` and only changes that keep the gate's answer (`KEEPS_READINESS`) named it since its last reading. One that
   * moved alone, as a HUD's animated visuals do in every frame, has its pose read and nothing else.
   */
  private reread(record: PassRecord, entry: Entry, eye: Eye, named = false): void {
    if (named && (entry.changes & ~RenderChange.Transform) === 0 && reposed(entry, eye)) {
      entry.changes = 0;
      return;
    }
    const was = entry.alone;
    const alone = (entry.alone = this.classify(entry, eye));
    if (was) record.tally[was] -= 1;
    if (alone) record.tally[alone] += 1;
    this.track(entry, entry.subMesh.getMaterial(), entry.binding?.texture ?? entry.text?.atlas ?? null);
    if (!named || (entry.changes & ~KEEPS_READINESS) !== 0) entry.readyKnown = false;
    entry.changes = 0;
  }

  /** Reads every member anew and groups the pass: what a new list, a lost journal or a heal takes. */
  private fullPath(record: PassRecord, eye: Eye): void {
    const entries = record.entries, count = entries.length;
    record.tally = emptyTally();
    for (const entry of entries) {
      entry.alone = null;
      this.reread(record, entry, eye);
      stampDraw(entry);
      entry.queued = false;
    }
    record.dirty.clear();
    record.listChanged = false;
    for (const batch of record.batches) batch.unfilled.clear();
    this.group(record, true);
    for (const batch of record.batches) batch.serial = -1;
    this.keepPassInputs(record, eye);
    record.grouped = true;
    record.checkAt = record.checkMember = record.checkDue = 0;
    this.work.fullPasses += 1;
    this.work.fullMembers += count;
  }

  /** What the pass's grouping and readings were made from pass-wide, kept to tell a change. */
  private keepPassInputs(record: PassRecord, eye: Eye): void {
    record.transform.set(this.transform!.asArray());
    record.marginX = this.marginX; record.marginY = this.marginY;
    record.gridWidth = this.gridWidth; record.gridHeight = this.gridHeight;
    record.eyeX = eye.x; record.eyeY = eye.y; record.eyeZ = eye.z;
    record.atlas = this.atlas;
    record.mixing = this.mixing;
    record.atlasRevision = this.atlas?.revision ?? -1;
    record.latticeRevision = latticeMarksRevision();
    record.readinessRevision = sceneUnscopedReadinessRevision(this.scene);
    record.renderPassId = this.scene.getEngine().currentRenderPassId;
  }

  /**
   * The retained path: members nothing named keep everything they had. A pass-wide change reads what it touches for
   * every member (the eye or the image page's or lattice state: every reading; the transform or margins: every bound;
   * the readiness revision: every readiness answer). Each member the journal or a poll named is read anew. A change in
   * what grouping compares groups the pass again, and so does one in its bounds that puts it on the wrong side of a draw
   * of another batch (`outOfOrder`); anything else rewrites its own part of its batch's arrays alone.
   */
  private retainedPath(record: PassRecord, eye: Eye): void {
    const entries = record.entries, count = entries.length, batches = record.batches;
    const transform = this.transform!.asArray();
    let moved = this.marginX !== record.marginX || this.marginY !== record.marginY || this.gridWidth !== record.gridWidth || this.gridHeight !== record.gridHeight;
    for (let index = 0; !moved && index < 16; index += 1) if (transform[index] !== record.transform[index]) moved = true;
    const all = eye.x !== record.eyeX || eye.y !== record.eyeY || eye.z !== record.eyeZ || this.atlas !== record.atlas || this.mixing !== record.mixing ||
      (this.atlas?.revision ?? -1) !== record.atlasRevision || latticeMarksRevision() !== record.latticeRevision;
    // A readiness answer, and the Effect it leaves on the submesh, is the render pass's own.
    if (sceneUnscopedReadinessRevision(this.scene) !== record.readinessRevision || this.scene.getEngine().currentRenderPassId !== record.renderPassId)
      for (const entry of entries) entry.readyKnown = false;
    for (let index = 0; index < record.polled.length; index += 1) markDirty(record.polled[index]!);
    // The list grows while it is read where a reading names another.
    const reread = all ? entries : record.dirty.items;
    let regroup = moved || record.listChanged;
    record.listChanged = false;
    let rereadCount = 0;
    const boundsChanged = this.boundsChanged;
    boundsChanged.clear();
    for (let step = 0; step < (all ? count : record.dirty.length); step += 1) {
      const entry = reread[step]!;
      entry.queued = false;
      // One the list let go of since it was named.
      if (entry.record !== record) continue;
      rereadCount += 1;
      // Its batch's slot no longer holds what a fill would write for it.
      if (entry.batch >= 0 && entry.batch < record.batchCount && !entry.unfilled) {
        entry.unfilled = true;
        batches[entry.batch]!.unfilled.push(entry);
      }
      const scissor = entry.scissor;
      this.reread(record, entry, eye, !all);
      if (stampDraw(entry)) regroup = true;
      if (!moved) {
        const before = this.scratchBounds;
        before.minX = entry.minX; before.minY = entry.minY; before.maxX = entry.maxX; before.maxY = entry.maxY;
        this.bound(entry);
        // It scissors to another rectangle: it draws with others.
        if (!sameOverlayClip(scissor, entry.scissor)) regroup = true;
        if (!sameBounds(before, entry)) {
          const batch = entry.batch >= 0 && entry.batch < record.batchCount ? batches[entry.batch]! : null;
          // One that covered nothing is in no batch.
          if (!batch) regroup = true;
          else if (!regroup) {
            if (entry.minX < batch.minX) batch.minX = entry.minX;
            if (entry.minY < batch.minY) batch.minY = entry.minY;
            if (entry.maxX > batch.maxX) batch.maxX = entry.maxX;
            if (entry.maxY > batch.maxY) batch.maxY = entry.maxY;
            boundsChanged.push(entry);
          }
        }
      }
    }
    this.orderSteps = ORDER_STEPS_PER_DRAW * count;
    for (let index = 0; !regroup && index < boundsChanged.length; index += 1) if (this.orderSteps < 0 || this.outOfOrder(record, boundsChanged.items[index]!)) regroup = true;
    if (boundsChanged.length > 0) record.loose = true;
    boundsChanged.clear();
    if (all) for (const entry of entries) entry.queued = false;
    record.dirty.clear();
    if (regroup) this.regroup(record, moved);
    this.keepPassInputs(record, eye);
    this.work.rereadMembers += rereadCount;
    this.work.skippedMembers += count - rereadCount;
    if (regroup) this.work.regroupedPasses += 1;
    else this.work.retainedPasses += 1;
  }

  /** Whether `entry`, where it is now, would draw before a draw of an earlier place in the list that it overlaps, or after one of a later. */
  private outOfOrder(record: PassRecord, entry: Entry): boolean {
    this.orderSteps -= record.batchCount;
    for (let index = 0; index < record.batchCount; index += 1) {
      const batch = record.batches[index]!;
      if (index === entry.batch || !overlaps(entry, batch)) continue;
      this.orderSteps -= batch.entries.length;
      // By index: this runs for each batch a moved draw reaches, and an iterator is an object each time.
      for (let step = 0; step < batch.entries.length; step += 1) {
        const other = batch.entries[step]!;
        if ((other.index < entry.index) !== (index < entry.batch) && overlaps(entry, other)) return true;
      }
    }
    return false;
  }

  /**
   * Groups the record's pass anew (with every bound anew when `bound`, else with the bounds its members have, which
   * re-read members have just had made). A new batch of exactly a kept batch's members, in order, takes over the slot that
   * holds their fill, where only members whose clip now leaves other pixels are written again: what a slot holds is a
   * function of its members' values in order alone.
   */
  private regroup(record: PassRecord, bound: boolean): void {
    const kept = this.keptFills;
    const batches = record.batches;
    for (let index = 0; index < record.batchCount; index += 1) {
      const batch = batches[index]!, slot = batch.slot;
      if (slot && batch.serial >= 0 && slot.owner === batch && slot.serial === batch.serial)
        kept.set(batch.entries[0]!, { members: [...batch.entries], slot, serial: batch.serial, unfilled: batch.unfilled.items.slice(0, batch.unfilled.length) });
      batch.unfilled.clear();
    }
    try {
      this.group(record, bound);
      for (const batch of batches) batch.serial = -1;
      for (let index = 0; kept.size > 0 && index < record.batchCount; index += 1) {
        const batch = batches[index]!, members = batch.entries;
        const fill = kept.get(members[0]!);
        if (!fill || fill.members.length !== members.length || fill.members.some((entry, at) => entry !== members[at])) continue;
        batch.slot = fill.slot;
        batch.serial = fill.serial;
        for (const entry of fill.unfilled) batch.unfilled.push(entry);
        // The camera or the output's size moved what their clips leave, or their textures have other numbers.
        for (const entry of members) if (entry.restyled && !entry.unfilled) { entry.unfilled = true; batch.unfilled.push(entry); }
        fill.slot.owner = batch;
      }
    } finally {
      kept.clear();
    }
  }

  /** Fills `entry` for a draw that may batch and returns null; otherwise why it draws on its own. */
  private classify(entry: Entry, eye: Eye): ClassifiedReason | null {
    const subMesh = entry.subMesh;
    const mesh = subMesh.getMesh();
    const material = subMesh.getMaterial();
    // What the last reading found goes: a draw that goes on its own carries none of it.
    this.release(entry);
    if (!(mesh instanceof Mesh) || subMesh.getRenderingMesh() !== mesh) return "other";
    // The unlit Material, or an authored one a batch draws as each of its members would (`markDrawBatchMaterial`).
    const unlit = isUnlitMaterial(material);
    if (!material || !(unlit || isDrawBatchMaterial(material))) return "material";
    if (material.needDepthPrePass || material.separateCullingPass) return "other";
    if (mesh.subMeshes.length !== 1 || !boundsHold(mesh, material)) return "other";
    const internals = mesh as unknown as MeshInternals;
    if (internals._userInstancedBuffersStorage || internals._occlusionDataStorage?.occlusionType || internals.renderOutline || internals.renderOverlay)
      return "other";
    if (mesh.ignoreCameraMaxZ || mesh.overrideRenderingFillMode !== null || mesh._instanceDataStorage.isFrozen) return "other";
    if (mesh.isVerticesDataPresent(VertexBuffer.ColorKind)) return "vertexColor";
    // Draw hooks: none but a clip's scissor, which the batch sets itself.
    const clip = overlayDrawClip(mesh);
    const hooks = clip === undefined ? 0 : 1;
    if (mesh.onBeforeRenderObservable.hasObservers() || mesh.onBeforeDrawObservable.hasObservers() ||
      observerCount(mesh.onBeforeBindObservable) !== hooks || observerCount(mesh.onAfterRenderObservable) !== hooks) return "other";
    const indices = mesh.getIndices(false, false);
    const vertices = mesh.getTotalVertices();
    if (!indices || subMesh.indexStart !== 0 || subMesh.indexCount !== indices.length || subMesh.verticesStart !== 0 || subMesh.verticesCount !== vertices)
      return "other";
    let layout = 0;
    for (let kind = 0; kind < EXTRA_KINDS.length; kind += 1) {
      // The unlit graph reads UVs alone.
      if ((unlit && kind > 0) || !mesh.isVerticesDataPresent(EXTRA_KINDS[kind]!)) continue;
      const data = packedFloats(mesh, EXTRA_KINDS[kind]!, EXTRA_SIZES[kind]!);
      if (!data || data.length < vertices * EXTRA_SIZES[kind]!) return "other";
      entry.extras[kind] = data;
      layout |= 1 << kind;
    }
    // A text Material draws glyphs, each with a binding of its own, which a batch of them carries.
    const text = !unlit && isDrawBatchTextMaterial(material) ? textMaterialGlyphBinding(mesh) ?? null : null;
    if (!unlit && !text && isDrawBatchTextMaterial(material)) return "other";
    if (text) layout |= TEXT_LAYOUT;
    else if (unlit && isMsdfUnlitMaterial(material)) layout |= MSDF_LAYOUT;
    const bake = entry.ownBake;
    if (!bakeInto(bake, mesh, eye)) return "other";
    // A pose that mirrors, or is not affine.
    if (!bake.world) return "transform";
    if (bake.copy.length !== vertices * 3) return "other";
    entry.mesh = mesh;
    entry.material = material;
    entry.binding = unlit ? unlitBinding(mesh) : null;
    entry.cell = this.cellOf(entry.binding?.texture);
    entry.text = text;
    if (!unlit) readShared(entry, material, mesh);
    entry.clip = clip ?? null;
    entry.bake = bake;
    entry.layout = layout;
    entry.indices = indices;
    entry.ordered = drawsInOverlayPaintOrder(mesh);
    const texture = sampled(entry);
    entry.mixed = texture && this.mixes(entry, texture) ? texture : null;
    entry.flips = entry.mixed !== null && !text && flipsUvs(entry.mixed);
    return null;
  }

  /**
   * Whether a batch may sample `texture` for `entry` beside others for its other members. What a draw binds with its
   * texture has to go with the vertices or be the same: its texel grid and whether its alpha counts go with them; its
   * matrix must leave the UVs as they are, or turn their V over, which the batch then writes; how it wraps and filters is the GPU texture's own (`Sampling`). A draw
   * outside the paint order binds alpha-to-coverage by its texture's filtering, and an MSDF glyph's coverage
   * reads the size of its one atlas, so those keep to one texture. So does a texture still loading, which would hold up the whole batch.
   */
  private mixes(entry: Entry, texture: BaseTexture): boolean {
    if (!this.mixing || !mixesBatchTextures(entry.material!) || (entry.text ? entry.text.mode === "msdf" : !entry.ordered)) return false;
    const internal = texture.getInternalTexture();
    return !!internal?.isReady && !internal.isCube && !internal.is3D && !internal.is2DArray && (entry.text !== null || keepsUvs(texture) || flipsUvs(texture));
  }

  /**
   * Gives every draw's texture its place in a set of at most `DRAW_BATCH_TEXTURES` of one Material, which a batch can
   * sample together: the set is part of what kind of draw it is. A texture keeps its place while any draw samples it, so
   * a new one (a text on another glyph page) leaves every batch it does not join as it was; new ones take the first free
   * places in the order their draws have in the list. Where the last set's textures fit in the places others left free,
   * they move there.
   */
  private seatTextures(record: PassRecord): void {
    const { sets, entries } = record, unseated = this.unseated;
    unseated.length = 0;
    for (const set of sets) set.used = 0;
    for (let step = 0; step < entries.length; step += 1) {
      const entry = entries[step]!;
      if (!entry.mixed) seat(entry, null, 0);
      else if (!this.seatInSets(entry, sets)) unseated.push(entry);
    }
    for (const set of sets) for (let at = 0; at < set.textures.length; at += 1) if (!(set.used & (1 << at))) set.textures[at] = null;
    for (const entry of unseated) {
      if (this.seatInSets(entry, sets)) continue;
      const sampling = samplingOf(entry.mixed!), material = entry.material!;
      let set = sets.find((held) => held.material === material && freePlace(held, sampling) >= 0);
      if (!set) sets.push(set = { material, textures: new Array<Sampling | null>(DRAW_BATCH_TEXTURES).fill(null), used: 0 });
      const at = freePlace(set, sampling);
      set.textures[at] = sampling;
      seat(entry, set, at);
    }
    unseated.length = 0;
    let moved = false;
    for (let index = sets.length - 1; index >= 0; index -= 1) {
      const set = sets[index]!;
      if (this.moveTextures(set, sets, index)) moved = true;
      else if (set.textures.some((sampling) => sampling !== null)) continue;
      sets.splice(index, 1);
    }
    if (moved) for (const entry of entries) if (entry.mixed) this.seatInSets(entry, sets);
  }

  /** Seats `entry` where its texture is in one of `sets`; false when it is in none. */
  private seatInSets(entry: Entry, sets: readonly TextureSet[]): boolean {
    const { set: held, at, mixed, material } = entry;
    if (held && held.material === material && sets.includes(held) && samplesAs(mixed, held.textures[at])) {
      seat(entry, held, at);
      return true;
    }
    for (const set of sets) {
      if (set.material !== material) continue;
      const found = set.textures.findIndex((sampling) => samplesAs(mixed, sampling));
      if (found < 0) continue;
      seat(entry, set, found);
      return true;
    }
    return false;
  }

  /** Moves the textures of `set` into the free places of the sets of its Material before place `index` of `sets`; false, nothing moved, when they do not all fit (or there are none). */
  private moveTextures(set: TextureSet, sets: readonly TextureSet[], index: number): boolean {
    const moves: Array<{ into: TextureSet; at: number }> = [];
    for (const sampling of set.textures) {
      if (!sampling) continue;
      const into = sets.find((held, place) => place < index && held.material === set.material && freePlace(held, sampling) >= 0);
      if (!into) {
        for (const move of moves) move.into.textures[move.at] = null;
        return false;
      }
      const at = freePlace(into, sampling);
      into.textures[at] = sampling;
      moves.push({ into, at });
    }
    return moves.length > 0;
  }

  /**
   * Where a draw's image is on the shared page, when a batch may sample it there in place of `texture`: the texture's
   * matrix leaves the UVs as they are (the page's does; a compressed texture's never does, and the page, which holds 8-bit
   * colour, could not promise the values it decodes to), its lookups are taken on its texel grid (so a texel's centre
   * is all a lookup reads, on either texture), and the page holds it.
   */
  private cellOf(texture: BaseTexture | null | undefined): LayerImageCell | null {
    if (!texture || !this.atlas || !keepsUvs(texture)) return null;
    unlitTexelGrid(texture, this.scratchGrid);
    return this.scratchGrid[0] !== 0 ? this.atlas.cell(texture) : null;
  }

  /**
   * What `entry` covers: a rectangle of the target's pixels, its clip's cut off, where the pass is measured in them, else
   * its projected bounds, two of the viewport's pixels wider on each side; everything when not known. With it, how a
   * batch clips the draw: by the pixels each vertex carries (`Entry.cut`) where the pass is measured in them, else by a
   * scissor its members share.
   */
  private bound(entry: Entry): void {
    this.project(entry);
    const measured = this.gridWidth > 0;
    entry.scissor = measured ? null : entry.clip;
    if (!entry.clip || !measured) {
      uncut(entry);
      return;
    }
    const { x, y, width, height } = this.clipPixels.of(this.scene, entry.clip, this.gridWidth, this.gridHeight), right = x + width - 1, top = y + height - 1;
    // One that cuts nothing need not be written again as it moves.
    if (entry.minX >= x && entry.maxX <= right && entry.minY >= y && entry.maxY <= top) uncut(entry);
    else cutTo(entry, x, y, x + width, y + height);
    if (entry.minX === Number.NEGATIVE_INFINITY) return;
    // What the clip cuts away is not covered.
    if (entry.minX < x) entry.minX = x;
    if (entry.maxX > right) entry.maxX = right;
    if (entry.minY < y) entry.minY = y;
    if (entry.maxY > top) entry.maxY = top;
    if (entry.minX > entry.maxX || entry.minY > entry.maxY) coversNothing(entry);
  }

  private project(entry: Entry): void {
    const transform = this.transform!, marginX = this.marginX, marginY = this.marginY;
    entry.minX = entry.minY = Number.POSITIVE_INFINITY;
    entry.maxX = entry.maxY = Number.NEGATIVE_INFINITY;
    const mesh = entry.subMesh.getMesh();
    let min: readonly number[], max: readonly number[];
    // A batchable draw's own box, posed: tighter than its world box when it is turned.
    let world: ArrayLike<number> | null = null;
    // A Background Blur touches what it reads too: draws that would change that stay on their side of it.
    const reads = entry.bake || this.gridWidth === 0 ? null : backgroundBlurReach(mesh, this.gridWidth, this.gridHeight);
    if (entry.bake) {
      ({ min, max } = entry.bake);
      world = mesh.getWorldMatrix().asArray();
    } else if (reads !== null || boundsHold(mesh, entry.subMesh.getMaterial())) {
      const box = entry.subMesh.getBoundingInfo().boundingBox;
      min = box.minimumWorld.asArray(); max = box.maximumWorld.asArray();
    } else {
      unbounded(entry);
      return;
    }
    const m = transform.asArray();
    const corner = this.scratchCorner;
    /** The largest of the terms that make up a corner's place on the target: 32 bits of it are what a draw's place is exact to. */
    let reachX = 0, reachY = 0;
    for (let index = 0; index < 8; index += 1) {
      const x = index & 1 ? max[0]! : min[0]!, y = index & 2 ? max[1]! : min[1]!, z = index & 4 ? max[2]! : min[2]!;
      if (world) {
        corner.x = x * world[0]! + y * world[4]! + z * world[8]! + world[12]!;
        corner.y = x * world[1]! + y * world[5]! + z * world[9]! + world[13]!;
        corner.z = x * world[2]! + y * world[6]! + z * world[10]! + world[14]!;
      } else {
        corner.x = x; corner.y = y; corner.z = z;
      }
      const w = corner.x * m[3]! + corner.y * m[7]! + corner.z * m[11]! + m[15]!;
      if (!(w > 0)) {
        unbounded(entry);
        return;
      }
      const projectedX = (corner.x * m[0]! + corner.y * m[4]! + corner.z * m[8]! + m[12]!) / w;
      const projectedY = (corner.x * m[1]! + corner.y * m[5]! + corner.z * m[9]! + m[13]!) / w;
      reachX = Math.max(reachX, (Math.abs(corner.x * m[0]!) + Math.abs(corner.y * m[4]!) + Math.abs(corner.z * m[8]!) + Math.abs(m[12]!)) / w);
      reachY = Math.max(reachY, (Math.abs(corner.x * m[1]!) + Math.abs(corner.y * m[5]!) + Math.abs(corner.z * m[9]!) + Math.abs(m[13]!)) / w);
      if (projectedX < entry.minX) entry.minX = projectedX;
      if (projectedX > entry.maxX) entry.maxX = projectedX;
      if (projectedY < entry.minY) entry.minY = projectedY;
      if (projectedY > entry.maxY) entry.maxY = projectedY;
    }
    // A non-finite corner (or none) leaves bounds that would overlap nothing.
    if (!(entry.minX <= entry.maxX && entry.minY <= entry.maxY)) {
      unbounded(entry);
      return;
    }
    const { gridWidth, gridHeight } = this;
    if (gridWidth === 0) {
      entry.minX -= marginX; entry.maxX += marginX;
      entry.minY -= marginY; entry.maxY += marginY;
      return;
    }
    // From NDC to the target's pixels. A filled draw covers those whose centres (at a half) it holds; anything else,
    // as lines, reaches a little further.
    const halfX = gridWidth / 2, halfY = gridHeight / 2;
    const filled = entry.bake !== null && entry.material!.fillMode === Material.TriangleFillMode;
    const slack = filled ? PIXEL_SLACK : 2 + (reads ?? 0);
    const slackX = slack + reachX * halfX * FLOAT_SLACK, slackY = slack + reachY * halfY * FLOAT_SLACK;
    entry.minX = Math.ceil((entry.minX + 1) * halfX - 0.5 - slackX); entry.maxX = Math.floor((entry.maxX + 1) * halfX - 0.5 + slackX);
    entry.minY = Math.ceil((entry.minY + 1) * halfY - 0.5 - slackY); entry.maxY = Math.floor((entry.maxY + 1) * halfY - 0.5 + slackY);
    // The target ends there.
    if (entry.minX < 0) entry.minX = 0;
    if (entry.minY < 0) entry.minY = 0;
    if (entry.maxX > gridWidth - 1) entry.maxX = gridWidth - 1;
    if (entry.maxY > gridHeight - 1) entry.maxY = gridHeight - 1;
    if (entry.minX > entry.maxX || entry.minY > entry.maxY) coversNothing(entry);
  }

  /**
   * Schedules the draws of `entries` that cover anything into batches (`DrawSchedule`, on their bounds and what `sameDraw`
   * compares); returns how many. `scheduled` holds those draws, `schedule.seats` the batch of each.
   */
  private plan(entries: readonly Entry[]): number {
    const { scheduled, kinds, firsts, kindsOfKey } = this;
    scheduled.clear();
    firsts.clear();
    for (let step = 0; step < entries.length; step += 1) {
      const entry = entries[step]!;
      if (!entry.mesh || coversAny(entry)) {
        kinds[scheduled.length] = this.kindOf(entry);
        scheduled.push(entry);
      }
    }
    kindsOfKey.clear();
    return this.schedule.schedule(scheduled.items, scheduled.length, (index) => kinds[index]!, firsts.length);
  }

  /** The number of the draws that can share one with `entry`, among those `plan` has seen; one that cannot batch has its own. */
  private kindOf(entry: Entry): number {
    const { firsts, kindsOfKey } = this;
    const kind = firsts.length;
    if (entry.mesh) {
      const key = drawKey(entry), known = kindsOfKey.get(key);
      if (known) {
        for (let index = 0; index < known.length; index += 1) if (sameDraw(firsts.items[known[index]!]!, entry)) return known[index]!;
        known.push(kind);
      } else kindsOfKey.set(key, [kind]);
    }
    firsts.push(entry);
    return kind;
  }

  /** Puts the record's draws into batches as `plan` schedules them, after bounding every draw when `bound`. */
  private group(record: PassRecord, bound: boolean): void {
    const { entries, batches, uncovered } = record;
    for (let index = 0; index < entries.length; index += 1) {
      const entry = entries[index]!;
      entry.index = index;
      entry.batch = -1;
      if (bound) this.bound(entry);
    }
    this.seatTextures(record);
    record.batchCount = this.plan(entries);
    record.loose = false;
    record.loosePasses = 0;
    while (batches.length < record.batchCount) batches.push(createBatch());
    for (let step = 0; step < batches.length; step += 1) {
      const batch = batches[step]!;
      batch.seated = 0;
      batch.minX = batch.minY = Number.POSITIVE_INFINITY;
      batch.maxX = batch.maxY = Number.NEGATIVE_INFINITY;
    }
    const { scheduled, schedule: { seats } } = this;
    for (let index = 0; index < scheduled.length; index += 1) {
      const entry = scheduled.items[index]!, batch = batches[seats[index]!]!;
      entry.batch = seats[index]!;
      batch.entries[batch.seated++] = entry;
      if (entry.minX < batch.minX) batch.minX = entry.minX;
      if (entry.minY < batch.minY) batch.minY = entry.minY;
      if (entry.maxX > batch.maxX) batch.maxX = entry.maxX;
      if (entry.maxY > batch.maxY) batch.maxY = entry.maxY;
    }
    // Cut to length after they are filled: emptied first, they would give up their room.
    for (let step = 0; step < batches.length; step += 1) batches[step]!.entries.length = batches[step]!.seated;
    uncovered.clear();
    for (let step = 0; step < entries.length; step += 1) {
      const entry = entries[step]!;
      if (entry.batch < 0) uncovered.push(entry);
    }
    scheduled.clear();
    this.firsts.clear();
  }

  /** Babylon's readiness gate's answer for `entry`, kept while nothing named it and the readiness revision stands. */
  private ready(entry: Entry): boolean {
    if (!entry.readyKnown || !entry.ready) {
      entry.ready = drawsNow(entry);
      entry.readyKnown = true;
      entry.askedAt = ++this.questions;
    }
    return entry.ready;
  }

  private drawBatches(record: PassRecord, transparent: boolean, drawOne: (subMesh: SubMesh) => void, stats: OverlayBatchStats): void {
    for (let index = 0; index < record.batchCount; index += 1) {
      const batch = record.batches[index]!;
      const members = batch.entries;
      // A member whose own draw would not draw now (Babylon's readiness gate) leaves its batch's members to their own.
      if (members.length > 1 && this.allReady(members) && this.drawBatch(batch, transparent)) {
        this.drawn.push(batch.slot!.mesh);
        stats.draws += 1;
        stats.batches += 1;
        stats.batched += members.length;
        continue;
      }
      stats.draws += members.length;
      for (let step = 0; step < members.length; step += 1) {
        const entry = members[step]!;
        // A candidate nothing matched, or whose batch could not draw as one now; the others were counted as classified.
        if (entry.mesh) {
          stats.alone.unmatched += 1;
          if (this.ready(entry)) answerGate(entry.subMesh);
        }
        this.drawAlone(entry.subMesh, drawOne);
      }
    }
    // Nothing of these would show. Their programs are asked for all the same, for when something does.
    for (let index = 0; index < record.uncovered.length; index += 1) {
      const entry = record.uncovered.items[index]!;
      stats.uncovered += 1;
      this.ready(entry);
      rendered(entry.mesh!);
    }
  }

  private allReady(members: readonly Entry[]): boolean {
    for (let index = 0; index < members.length; index += 1) if (!this.ready(members[index]!)) return false;
    return true;
  }

  /**
   * Whether the gate's last yes to `slot`'s batch mesh still stands for `members`: nothing the gate reads of the mesh
   * was written since, each member's own answer is older, and both still have the Effects compared then.
   */
  private gateHolds(slot: Slot, members: readonly Entry[]): boolean {
    if (slot.askedAt === 0 || slot.askedFor !== members[0] || slot.askedPass !== this.scene.getEngine().currentRenderPassId) return false;
    const effect = slot.mesh.subMeshes[0]!.effect;
    if (!effect || effect !== slot.batchEffect || !effect.isReady()) return false;
    for (let step = 0; step < members.length; step += 1) {
      const entry = members[step]!;
      if (entry.askedAt > slot.askedAt || entry.subMesh.effect !== slot.memberEffect) return false;
    }
    return true;
  }

  /** Draws `batch` as one; false (nothing drawn) when its mesh is not ready with its members' program's batch variant. */
  private drawBatch(batch: Batch, transparent: boolean): boolean {
    const scene = this.scene;
    const members = batch.entries;
    const first = members[0]!;
    const member = first.mesh!;
    const slot = this.slotFor(batch, first.layout);
    batch.slot = slot;
    const mesh = slot.mesh;
    // Set only where they differ: the batch mesh's own writes note it in the Scene's journal. All of it is the first
    // member's, so a batch that starts with another one has its mesh asked again (`gateHolds`).
    if (mesh.material !== first.material) mesh.material = first.material;
    if (first.binding) {
      const binding = first.cell ? pageBinding(slot, first.binding, first.cell.page) : first.binding;
      if (unlitBinding(mesh) !== binding) setUnlitBinding(mesh, binding);
    } else {
      if (first.text && textMaterialGlyphBinding(mesh) !== first.text) bindTextMaterialGlyph(mesh, first.text);
      if (mesh.receiveShadows !== member.receiveShadows) mesh.receiveShadows = member.receiveShadows;
      if (first.shared.length) standForDrawBatchMember(mesh, member);
    }
    shareOverlayVisualStyle(mesh, member);
    if (mesh.visibility !== member.visibility) mesh.visibility = member.visibility;
    if (mesh.sideOrientation !== member.sideOrientation) mesh.sideOrientation = member.sideOrientation;
    // Its group decides whether it draws in its Scene's paint order, as its members do (`unlitAlphaUse`).
    if (mesh.renderingGroupId !== member.renderingGroupId) mesh.renderingGroupId = member.renderingGroupId;
    if (!(slot.owner === batch && slot.serial === batch.serial && refillable(batch.unfilled))) {
      // Owned by no batch until the fill is whole.
      slot.owner = null;
      this.fill(slot, batch);
      slot.owner = batch;
      slot.serial = batch.serial = ++this.fillSerial;
    } else if (batch.unfilled.length > 0) this.refill(slot, batch);
    const subMesh = mesh.subMeshes[0]!;
    if (this.gateHolds(slot, members)) answerGate(subMesh);
    else {
      slot.askedAt = 0;
      if (subMesh.effect && !samplesEnough(slot, subMesh.effect)) askAnew(subMesh);
      if (!first.material!.isReadyForSubMesh(mesh, subMesh, false)) return false;
      const effect = subMesh.effect;
      if (!effect || !sameProgram(slot, effect, members)) return false;
      slot.askedAt = ++this.questions;
      slot.askedFor = first;
      slot.askedPass = scene.getEngine().currentRenderPassId;
    }
    const engine = scene.getEngine();
    const scissored = first.scissor !== null && enableOverlayClipScissor(scene, first.scissor);
    try {
      mesh.render(subMesh, transparent, mesh);
    } finally {
      if (scissored) endDrawClip(engine);
    }
    for (let index = 0; index < members.length; index += 1) {
      const entry = members[index]!;
      rendered(entry.mesh!);
    }
    return true;
  }

  /**
   * A batch mesh for `batch` not yet drawn from in this Engine frame: the one it drew from last, else one that holds no
   * kept batch's fill, else a new one (out of the Scene's lists), so the pool grows to the batches kept. A batch mesh
   * draws once per Engine frame, so each fill of its buffers belongs to one draw.
   */
  private slotFor(batch: Batch, layout: number): Slot {
    const frame = this.scene.getEngine().frameId;
    let slot = batch.slot;
    if (!slot || !slotFree(slot, batch, frame)) {
      slot = null;
      for (const candidate of this.slots) {
        if (slotFree(candidate, batch, frame)) {
          slot = candidate;
          break;
        }
      }
    }
    if (!slot) {
      const scene = this.scene;
      const blocked = scene._blockEntityCollection;
      scene._blockEntityCollection = true;
      let mesh: Mesh;
      try {
        mesh = new Mesh(`drawBatch:${this.slots.length}`, scene);
      } finally {
        scene._blockEntityCollection = blocked;
      }
      mesh.isPickable = false;
      mesh.isVisible = false;
      mesh.doNotSyncBoundingInfo = true;
      // At the identity for good: every vertex carries its member's world matrix.
      mesh.freezeWorldMatrix();
      const textures: Array<BaseTexture | null> = [];
      markDrawBatchMesh(mesh, textures);
      slot = {
        mesh, textures, layout, vertexCapacity: 0, indexCapacity: 0, positions: new Float32Array(0), extras: EXTRA_KINDS.map(() => null), worlds: new Float32Array(0),
        worldBuffer: null, styles: new Float32Array(0), styleBuffer: null, texts: new Float32Array(0), textBuffer: null, indices: new Uint16Array(0), vertexCount: 0, indexCount: 0, memberEffect: null, batchEffect: null,
        pageBinding: null, owner: null, serial: -1, usedFrame: -1, askedAt: 0, askedFor: null, askedPass: -1,
      };
      this.slots.push(slot);
    }
    slot.usedFrame = frame;
    if (slot.layout !== layout) {
      // Rebuilt with this layout's vertex data at the next fill.
      slot.layout = layout;
      slot.vertexCapacity = 0;
      slot.owner = null;
      slot.askedAt = 0;
    }
    return slot;
  }

  /**
   * Writes the members' vertices, world matrices, styles, UVs and indices into the slot's arrays, uploading only the
   * stretch of each that changed: a member that moves uploads its world matrices alone, a tint its styles.
   */
  private fill(slot: Slot, batch: Batch): void {
    const members = batch.entries;
    const { vertices: vertexCount, indices: indexCount } = batchCounts(members);
    const mesh = slot.mesh;
    const grow = vertexCount > slot.vertexCapacity || indexCount > slot.indexCapacity;
    if (grow) {
      slot.vertexCapacity = Math.max(64, 2 ** Math.ceil(Math.log2(vertexCount)));
      slot.indexCapacity = Math.max(96, 2 ** Math.ceil(Math.log2(indexCount)));
      slot.positions = new Float32Array(slot.vertexCapacity * 3);
      for (let kind = 0; kind < EXTRA_KINDS.length; kind += 1)
        slot.extras[kind] = slot.layout & (1 << kind) ? new Float32Array(slot.vertexCapacity * EXTRA_SIZES[kind]!) : null;
      slot.worlds = new Float32Array(slot.vertexCapacity * WORLD_FLOATS);
      slot.styles = new Float32Array(slot.vertexCapacity * STYLE_FLOATS);
      slot.texts = new Float32Array(glyphKinds(slot.layout).length > 0 ? slot.vertexCapacity * TEXT_FLOATS : 0);
      slot.indices = slot.vertexCapacity > 65536 ? new Uint32Array(slot.indexCapacity) : new Uint16Array(slot.indexCapacity);
    }
    const { positions, extras, worlds, styles, texts, indices } = slot;
    const { spans } = this;
    spans.clear();
    let vertex = 0, index = 0;
    for (const entry of members) {
      entry.vertexAt = vertex;
      entry.indexAt = index;
      entry.filledVertices = entry.bake!.copy.length / 3;
      entry.filledIndices = entry.indices!.length;
      entry.unfilled = entry.restyled = false;
      styleOf(entry);
      writeMember(slot, entry, vertex, index, vertex, spans);
      vertex += entry.filledVertices;
      index += entry.filledIndices;
    }
    batch.unfilled.clear();
    sampleFor(slot, members);
    slot.vertexCount = vertexCount;
    slot.indexCount = indexCount;
    if (grow) {
      slot.askedAt = 0;
      const blocked = mesh.getScene()._blockEntityCollection;
      mesh.getScene()._blockEntityCollection = true;
      try {
        mesh.setVerticesData(VertexBuffer.PositionKind, positions, true);
        for (let kind = 0; kind < EXTRA_KINDS.length; kind += 1) {
          const data = extras[kind];
          if (data) mesh.setVerticesData(EXTRA_KINDS[kind]!, data, true);
          else if (mesh.isVerticesDataPresent(EXTRA_KINDS[kind]!)) mesh.removeVerticesData(EXTRA_KINDS[kind]!);
        }
        // One buffer for the world rows, one for the styles and, for glyphs, one for theirs; their views do
        // not own them.
        const previous = [slot.worldBuffer, slot.styleBuffer, slot.textBuffer];
        const world = slot.worldBuffer = new Buffer(mesh.getEngine(), worlds, true, WORLD_FLOATS);
        DRAW_BATCH_WORLD_KINDS.forEach((kind, row) => mesh.setVerticesBuffer(world.createVertexBuffer(kind, row * 4, 4)));
        const styled = slot.styleBuffer = new Buffer(mesh.getEngine(), styles, true, STYLE_FLOATS);
        STYLE_KINDS.forEach((kind, part) => mesh.setVerticesBuffer(styled.createVertexBuffer(kind, part * 4, 4)));
        slot.textBuffer = null;
        const kinds = glyphKinds(slot.layout);
        for (const kind of [...DRAW_BATCH_TEXT_KINDS, ...DRAW_BATCH_MSDF_KINDS]) if (!kinds.includes(kind) && mesh.isVerticesDataPresent(kind)) mesh.removeVerticesData(kind);
        if (kinds.length > 0) {
          const glyphs = slot.textBuffer = new Buffer(mesh.getEngine(), texts, true, TEXT_FLOATS);
          kinds.forEach((kind, part) => mesh.setVerticesBuffer(glyphs.createVertexBuffer(kind, part * 4, 4)));
        }
        for (const buffer of previous) buffer?.dispose();
        mesh.setIndices(indices, slot.vertexCapacity, true);
      } finally {
        mesh.getScene()._blockEntityCollection = blocked;
      }
    } else this.upload(slot);
    const subMesh = mesh.subMeshes[0]!;
    subMesh.verticesStart = 0;
    subMesh.verticesCount = vertexCount;
    subMesh.indexStart = 0;
    subMesh.indexCount = indexCount;
  }

  /** Writes the members read again since the slot was filled, each over its own part of the slot's arrays. */
  private refill(slot: Slot, batch: Batch): void {
    this.spans.clear();
    for (let index = 0; index < batch.unfilled.length; index += 1) {
      const entry = batch.unfilled.items[index]!;
      entry.unfilled = entry.restyled = false;
      styleOf(entry);
      writeMember(slot, entry, entry.vertexAt, entry.indexAt, entry.vertexAt, this.spans);
    }
    batch.unfilled.clear();
    sampleFor(slot, batch.entries);
    this.upload(slot);
  }

  /** Uploads the stretches of the slot's arrays in `spans`, in place: the buffers, which hold the arrays for a rebuild, stay. */
  private upload(slot: Slot): void {
    const { mesh } = slot, { spans } = this, engine = mesh.getEngine();
    send(engine, spans, POSITIONS, mesh.getVertexBuffer(VertexBuffer.PositionKind), slot.positions);
    for (let kind = 0; kind < EXTRA_KINDS.length; kind += 1) if (slot.extras[kind]) send(engine, spans, EXTRAS + kind, mesh.getVertexBuffer(EXTRA_KINDS[kind]!), slot.extras[kind]!);
    send(engine, spans, WORLDS, slot.worldBuffer, slot.worlds);
    send(engine, spans, STYLES, slot.styleBuffer, slot.styles);
    send(engine, spans, TEXTS, slot.textBuffer, slot.texts);
    if (spans.has(INDICES)) mesh.updateIndices(slot.indices, 0, true);
  }

  /**
   * Works the full path out beside the retained pass about to draw, on the check's own entry and arrays, for the next
   * members of the pass (all while verifying): the same classification and readings, bounds, readiness answers, and what
   * a slot holds that its batch would draw from without refilling; then, once through all of them, whether the batches
   * still draw what the list does. A difference is counted (in `mismatches` while verifying, else in `heals`) with the kind of input missed, and
   * healed: the pass takes the full path before it draws.
   */
  private check(record: PassRecord, eye: Eye): void {
    const work = this.work;
    if (verifies) record.checkAt = record.checkMember = 0;
    // So many members a pass that a round takes `LAYER_FULL_CHECK_INTERVAL` of them.
    record.checkDue += record.entries.length / LAYER_FULL_CHECK_INTERVAL;
    let missed: Miss | null = null;
    while (!missed && record.checkAt <= record.batchCount && (verifies || record.checkDue >= 1)) {
      const batch = record.checkAt < record.batchCount ? record.batches[record.checkAt]! : null;
      const members = batch ? batch.entries : record.uncovered.array(), at = record.checkMember++;
      if (at >= members.length) {
        record.checkAt += 1;
        record.checkMember = 0;
        continue;
      }
      record.checkDue -= 1;
      if (at === 0 && batch) missed = this.checkBatch(batch, record.checkAt);
      missed ??= this.checkMember(members[at]!, batch, record.checkAt, eye);
    }
    // The uncovered, checked last, end a round, also where there are none.
    if (record.checkAt === record.batchCount && record.checkMember >= record.uncovered.length) record.checkAt += 1;
    if (missed || record.checkAt > record.batchCount) {
      missed ??= this.checkBatches(record);
      record.checkAt = record.checkMember = record.checkDue = 0;
      work.checkedPasses += 1;
    }
    if (!missed) {
      if (record.loose && (verifies || ++record.loosePasses >= LAYER_FULL_CHECK_INTERVAL)) this.tighten(record);
      return;
    }
    if (verifies) work.mismatches += 1;
    else work.heals += 1;
    if (!work.missedKinds.includes(missed.kind) && work.missedKinds.length < MAX_MISSED_KINDS) work.missedKinds.push(missed.kind);
    if (work.mismatchDetails.length < MAX_MISMATCH_DETAILS) work.mismatchDetails.push(`${missed.where}: ${missed.kind}`);
    this.fullPath(record, eye);
  }

  /** What of `kept` differs from the full path's readings of it, the gate's answer or what its batch's slot holds for it. */
  private checkMember(kept: Entry, batch: Batch | null, index: number, eye: Eye): Miss | null {
    const entry = (this.checkEntry ??= createEntry(kept.subMesh, null));
    try {
      entry.subMesh = kept.subMesh;
      entry.alone = this.classify(entry, eye);
      const found = differs(kept, entry);
      if (found) return missedMember(found, kept);
      // Its texture's place in a set is grouping's to give: the one it has must hold that texture.
      entry.at = kept.at;
      if (kept.mesh && (entry.mixed ? !samplesAs(entry.mixed, kept.set?.textures[kept.at]) : kept.set !== null || kept.at !== 0)) return missedMember("textureSet", kept);
      this.bound(entry);
      if (!sameBounds(kept, entry) || !sameOverlayClip(kept.scissor, entry.scissor)) return missedMember("bounds", kept);
      if (!sameValues(kept.cut, entry.cut)) return missedMember("clipPixels", kept);
      // Asking the gate rewrites the submesh's Effect: an answer that changes, or an Effect that does, was missed.
      // A draw found not ready is asked again every pass anyway.
      if (kept.mesh && kept.readyKnown && kept.ready) {
        const effect = kept.subMesh.effect;
        if (!drawsNow(kept) || kept.subMesh.effect !== effect) return missedMember("readiness", kept);
      }
      const slot = batch?.slot;
      if (!slot || batch.entries.length < 2 || batch.serial < 0 || slot.owner !== batch || slot.serial !== batch.serial || kept.unfilled) return null;
      const held = this.compareSlot(slot, kept, entry);
      return held ? { kind: held, where: `batch ${index}` } : null;
    } finally {
      this.release(entry);
    }
  }

  /** What of batch `index` as a whole differs: its members' places in its slot, or its mesh's answer from the gate. */
  private checkBatch(batch: Batch, index: number): Miss | null {
    const members = batch.entries, slot = batch.slot;
    if (!slot || members.length < 2) return null;
    if (batch.serial >= 0 && slot.owner === batch && slot.serial === batch.serial && refillable(batch.unfilled)) {
      const { vertices, indices } = batchCounts(members), subMesh = slot.mesh.subMeshes[0];
      let vertex = 0, at = 0, placed = true;
      for (let step = 0; step < members.length; step += 1) {
        const entry = members[step]!;
        if (entry.vertexAt !== vertex || entry.indexAt !== at) placed = false;
        vertex += entry.filledVertices;
        at += entry.filledIndices;
      }
      if (!placed || slot.layout !== members[0]!.layout || slot.vertexCount !== vertices || slot.indexCount !== indices || subMesh?.verticesCount !== vertices || subMesh.indexCount !== indices)
        return { kind: "counts", where: `batch ${index}` };
    }
    if (this.gateHolds(slot, members) && slot.mesh.material === members[0]!.material) {
      const subMesh = slot.mesh.subMeshes[0]!;
      if (!members[0]!.material!.isReadyForSubMesh(slot.mesh, subMesh, false) || subMesh.effect !== slot.batchEffect) {
        slot.askedAt = 0;
        return { kind: "batchReadiness", where: `batch ${index}` };
      }
    }
    return null;
  }

  /**
   * Whether the kept batches would not draw as the list does: each member once, in the list's order and with draws of its
   * own kind, and every two that overlap in the list's order.
   */
  private checkBatches(record: PassRecord): Miss | null {
    const { entries, batches, batchCount, uncovered } = record;
    let seated = uncovered.length, other = uncovered.array().findIndex((entry) => entry.batch >= 0 || !entry.mesh || coversAny(entry)) >= 0 ? "uncovered" : "";
    for (let index = 0; index < batchCount; index += 1) {
      const members = batches[index]!.entries;
      seated += members.length;
      members.forEach((entry, at) => {
        if (entry.batch !== index || (at > 0 && (members[at - 1]!.index >= entry.index || !entry.mesh || !members[0]!.mesh || !sameDraw(members[0]!, entry)))) other ||= `batch ${index}, other members`;
      });
    }
    if (seated !== entries.length || entries.some((entry, index) => entry.index !== index)) other ||= `${seated} members, not ${entries.length}`;
    const compared = this.schedule.eachOverlap(entries, entries.length, (earlier, later) => {
      if (entries[earlier]!.batch > entries[later]!.batch) other ||= `batch ${entries[later]!.batch}, out of order`;
    });
    // Piled over each other, too many to compare every two at once: some against all in this round, the next in the next.
    for (let left = compared ? 0 : verifies ? entries.length : Math.min(entries.length, ORDER_CHECKS); left > 0 && !other; left -= 1) {
      record.orderAt = (record.orderAt + 1) % entries.length;
      const entry = entries[record.orderAt]!;
      if (entry.batch >= 0 && this.outOfOrder(record, entry)) other = `batch ${entry.batch}, out of order`;
    }
    if (other) return { kind: "batches", where: other };
    return null;
  }

  /** Groups a pass whose members moved since it was grouped again, if fewer batches do now. */
  private tighten(record: PassRecord): void {
    record.loose = false;
    record.loosePasses = 0;
    if (this.plan(record.entries) < record.batchCount) {
      this.regroup(record, false);
      this.work.tightenedPasses += 1;
    }
    this.scheduled.clear();
    this.firsts.clear();
  }

  /** Which of `slot`'s arrays differ from what a fill would write now for `kept`, read afresh as `entry`; null when it holds just that. */
  private compareSlot(slot: Slot, kept: Entry, entry: Entry): string | null {
    const vertices = kept.filledVertices, count = kept.filledIndices;
    if (entry.bake!.copy.length !== vertices * 3 || entry.indices!.length !== count) return "counts";
    const arrays = this.checkArrays;
    arrays.positions = grown(arrays.positions, vertices * 3);
    arrays.worlds = grown(arrays.worlds, vertices * WORLD_FLOATS);
    arrays.styles = grown(arrays.styles, vertices * STYLE_FLOATS);
    arrays.texts = grown(arrays.texts, glyphKinds(entry.layout).length > 0 ? vertices * TEXT_FLOATS : 0);
    for (let kind = 0; kind < EXTRA_KINDS.length; kind += 1)
      arrays.extras[kind] = entry.layout & (1 << kind) ? grown(arrays.extras[kind] ?? new Float32Array(0), vertices * EXTRA_SIZES[kind]!) : null;
    if (arrays.indices.length < count) arrays.indices = new Float64Array(count);
    styleOf(entry);
    this.spans.clear();
    writeMember(arrays, entry, 0, 0, kept.vertexAt, this.spans);
    const from = kept.vertexAt;
    if (differ(slot.positions, from * 3, arrays.positions, vertices * 3)) return "positions";
    if (differ(slot.worlds, from * WORLD_FLOATS, arrays.worlds, vertices * WORLD_FLOATS)) return "world";
    if (differ(slot.styles, from * STYLE_FLOATS, arrays.styles, vertices * STYLE_FLOATS)) return "style";
    if (differ(slot.indices, kept.indexAt, arrays.indices, count)) return "indices";
    const bound = slot.textures[slot.textures.length === 1 ? 0 : kept.at];
    if (entry.mixed ? !bound || !samplesAlike(entry.mixed, bound) : slot.textures.length > 0) return "textures";
    if (glyphKinds(entry.layout).length > 0 && differ(slot.texts, from * TEXT_FLOATS, arrays.texts, vertices * TEXT_FLOATS)) return "glyph";
    for (let kind = 0; kind < EXTRA_KINDS.length; kind += 1)
      if (arrays.extras[kind] && differ(slot.extras[kind]!, from * EXTRA_SIZES[kind]!, arrays.extras[kind]!, vertices * EXTRA_SIZES[kind]!)) return EXTRA_KINDS[kind]!;
    return null;
  }
}

/** Uploads the stretch of `data` that `spans` holds for `array` into `buffer`. */
function send(engine: AbstractEngine, spans: Spans, array: number, buffer: { getBuffer(): Nullable<DataBuffer> } | null, data: Float32Array | null): void {
  const target = data && spans.has(array) ? buffer?.getBuffer() : null;
  if (target) engine.updateDynamicVertexBuffer(target, data!.subarray(spans.from[array]!, spans.to[array]!), spans.from[array]! * 4);
}

/** A difference `check` found: the kind of input missed, and which draw or batch it was missed for. */
type Miss = { kind: string; where: string };

/** A miss of member `kept`, named only now: most checks find none. */
const missedMember = (kind: string, kept: Entry): Miss => ({ kind, where: `member ${kept.subMesh.getMesh().name}` });

/** Every kind of change: what a poll, a new member or a pass-wide change stands for. */
const ANY_CHANGE = -1;

/**
 * Changes after which Babylon's readiness gate answers as before, so a member they alone named keeps its answer: a
 * world matrix (the gate reads no pose; a mirrored pose draws on its own, through its own gate), replaced bounds (which
 * only say where a draw that joins no batch may reach, `project`) and an overlay style (one that blends differently
 * because its style crosses full opacity has its readiness marked: `markBlendChange`).
 */
const KEEPS_READINESS = RenderChange.Transform | RenderChange.BoundsReplaced | RenderChange.Style;

/** What an authored Material reads beyond its Material and vertices, for which each reading of a visual asks: through one kept function. */
function readShared(entry: Entry, material: Material, mesh: Mesh): void {
  sharedValues = entry.shared;
  drawBatchShared(material)?.(mesh, keepShared);
}
let sharedValues: number[] = [];
const keepShared = (value: number): void => { sharedValues.push(value); };

/** Marks `entry` to be read again at its record's next pass, for changes of `kinds`. */
function markDirty(entry: Entry, kinds: number = ANY_CHANGE): void {
  const record = entry.record;
  if (!record) return;
  entry.changes |= kinds;
  if (entry.queued) return;
  entry.queued = true;
  record.dirty.push(entry);
}

/** Whether two lists hold the same: the check walks some members' in every frame, so without a function or a boxed number for each. */
function sameValues<T>(a: ArrayLike<T>, b: ArrayLike<T>): boolean {
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) if (a[index] !== b[index]) return false;
  return true;
}

/** `array`, or a larger one where it has less room than `length`. */
function grown(array: Float32Array, length: number): Float32Array {
  return array.length >= length ? array : new Float32Array(length);
}

/** Whether `held`, from `at` on, holds other than the first `length` of `expected`. */
function differ(held: ArrayLike<number>, at: number, expected: ArrayLike<number>, length: number): boolean {
  for (let index = 0; index < length; index += 1) if (held[at + index] !== expected[index]) return true;
  return false;
}

/** Which reading of a kept member differs from the full path's (`fresh`), or null when none does. */
function differs(kept: Entry, fresh: Entry): string | null {
  if (kept.alone !== fresh.alone || kept.mesh !== fresh.mesh) return "classification";
  if (!fresh.mesh) return null;
  if (kept.material !== fresh.material) return "material";
  if (kept.binding !== fresh.binding) return "binding";
  if (kept.cell !== fresh.cell) return "cell";
  if (kept.mixed !== fresh.mixed || kept.flips !== fresh.flips) return "texture";
  if (kept.text !== fresh.text) return "glyphBinding";
  if (!sameOverlayClip(kept.clip, fresh.clip)) return "clip";
  if (kept.layout !== fresh.layout || kept.indices !== fresh.indices || !sameValues(kept.extras, fresh.extras)) return "vertexData";
  const a = kept.bake!, b = fresh.bake!;
  if (a.copy.length !== b.copy.length || differ(a.copy, 0, b.copy, b.copy.length)) return "positions";
  for (let index = 0; index < WORLD_FLOATS; index += 1) if (a.world![index] !== b.world![index]) return "transform";
  // What `sameDraw` compares now, against what the kept grouping compared.
  stampDraw(fresh);
  if (!kept.drawStamp.equals(fresh.drawStamp)) return "drawValues";
  return null;
}

/**
 * Has `slot`'s mesh sample the textures of `members`, by the number each carries, up to the last; the one all of them
 * sample first, whatever its number; or as its first member does, where they are in no set. Another number of textures
 * is another program, so the mesh is asked again.
 */
function sampleFor(slot: Slot, members: readonly Entry[]): void {
  const { textures } = slot, before = textures.length, first = members[0]!;
  let last = -1, shared = true;
  if (first.set) for (const entry of members) {
    if (entry.at > last) last = entry.at;
    if (entry.at !== first.at) shared = false;
  }
  if (last >= 0 && shared) {
    textures.length = 1;
    textures[0] = first.mixed;
  } else {
    textures.length = last + 1;
    textures.fill(null);
    if (last >= 0) for (const entry of members) textures[entry.at] ??= entry.mixed;
  }
  if (textures.length !== before) slot.askedAt = 0;
}

/** Whether `effect` is a batch's that samples as many textures as `slot` does now. */
function samplesEnough(slot: Slot, effect: Effect): boolean {
  return drawBatchDefined(effect.defines) === Math.max(1, slot.textures.length);
}

/** Has Babylon's gate work `subMesh`'s program out again: a frozen Material answers for the one it drew with last. */
function askAnew(subMesh: SubMesh): void {
  subMesh._drawWrapper._wasPreviouslyReady = false;
  const defines = subMesh.materialDefines as unknown as { _renderId: number } | null;
  if (defines) defines._renderId = -1;
}

/**
 * Whether the batch's `effect` is its members' program but for the batch's own defines: every member draws with one
 * Effect, and the batch mesh, set up as its first member, compiled with the same defines and a batch's for as many
 * textures as it samples now: while the program of another number compiles, Babylon keeps the one before.
 */
function sameProgram(slot: Slot, effect: Effect, members: readonly Entry[]): boolean {
  const memberEffect = members[0]!.subMesh.effect;
  if (!memberEffect) return false;
  for (const entry of members) if (entry.subMesh.effect !== memberEffect) return false;
  if (!samplesEnough(slot, effect)) return false;
  if (slot.batchEffect === effect && slot.memberEffect === memberEffect) return true;
  if (withoutBatchDefines(effect.defines) !== memberEffect.defines) return false;
  slot.batchEffect = effect;
  slot.memberEffect = memberEffect;
  return true;
}

/** Whether `bounds` hold anything (`coversNothing`). */
function coversAny(bounds: Bounds): boolean {
  return bounds.minX <= bounds.maxX && bounds.minY <= bounds.maxY;
}

/** Whether each of a filled batch's `unfilled` members still has as many vertices and indices as it was filled with. */
function refillable(unfilled: FrameList<Entry>): boolean {
  for (let index = 0; index < unfilled.length; index += 1) {
    const entry = unfilled.items[index]!;
    if (entry.bake?.copy.length !== entry.filledVertices * 3 || entry.indices?.length !== entry.filledIndices) return false;
  }
  return true;
}

/** How many observers `observable` calls: Babylon lists one that was removed until a timer runs, and calls it no more. */
function observerCount(observable: { readonly observers: ReadonlyArray<{ _willBeUnregistered: boolean }> }): number {
  let count = 0;
  const { observers } = observable;
  for (let index = 0; index < observers.length; index += 1) if (!observers[index]!._willBeUnregistered) count += 1;
  return count;
}

/** Leaves `mesh`'s flags as its own render would have. */
function rendered(mesh: Mesh): void {
  const flags = (mesh as unknown as MeshInternals)._internalAbstractMeshDataInfo;
  if (flags._isActiveIntermediate) flags._isActiveIntermediate = false;
  else flags._isActive = false;
}

/** Has a batch cut `entry` to the pixels from (`left`, `bottom`) up to (`right`, `top`). */
function cutTo(entry: Entry, left: number, bottom: number, right: number, top: number): void {
  const cut = entry.cut;
  if (cut[0] === left && cut[1] === bottom && cut[2] === right && cut[3] === top) return;
  cut[0] = left; cut[1] = bottom; cut[2] = right; cut[3] = top;
  entry.restyled = true;
}

/** Has a batch cut nothing off `entry` (`UNCUT`). */
function uncut(entry: Entry): void {
  cutTo(entry, UNCUT[0], UNCUT[1], UNCUT[2], UNCUT[3]);
}

/** Bounds that overlap nothing, for a draw that covers no pixel. */
function coversNothing(entry: Bounds): void {
  entry.minX = entry.minY = Number.POSITIVE_INFINITY;
  entry.maxX = entry.maxY = Number.NEGATIVE_INFINITY;
}

function unbounded(entry: Bounds): void {
  entry.minX = entry.minY = Number.NEGATIVE_INFINITY;
  entry.maxX = entry.maxY = Number.POSITIVE_INFINITY;
}

/** Babylon's gate in `Mesh.render` for a regular mesh: it draws itself now, with its Material ready for the submesh. */
function drawsNow(entry: Entry): boolean {
  const mesh = entry.mesh!;
  const instances = mesh._getInstancesRenderList(entry.subMesh._id, false);
  if (instances.mustReturn || !instances.renderSelf[entry.subMesh._id] || instances.hardwareInstancedRendering[entry.subMesh._id]) return false;
  return entry.material!.isReadyForSubMesh(mesh, entry.subMesh, false);
}

/**
 * Answers Babylon's readiness gate for `subMesh` in the render under way with the yes it is known to have, as the gate
 * notes its own: `Mesh.render` then draws without working its defines out again.
 */
function answerGate(subMesh: SubMesh): void {
  const defines = subMesh.materialDefines as unknown as { _renderId: number } | null;
  if (defines) defines._renderId = subMesh.getMesh().getScene().getRenderId();
}

/**
 * Whether `scene`'s batches sample its shared page of small images (`layer-image-atlas.ts`); on with batching. A proof
 * turns it off to draw each batch from its members' own textures.
 */
export function setSceneImagePages(scene: Scene, enabled: boolean): void {
  const batcher = sceneDrawBatcher(scene);
  if (batcher instanceof OverlayDrawBatcher) batcher.setImagePages(enabled);
}

/**
 * Copies the images `scene`'s shared page was asked for into their cells: what the Scene's before-render work does,
 * called early by a Scene Layer's work before the world draws (`SceneLayerCompositor.beforeWorld`).
 */
export function flushSceneImagePages(scene: Scene): void {
  const batcher = sceneDrawBatcher(scene);
  if (batcher instanceof OverlayDrawBatcher) batcher.flushImagePages();
}

/** Debug (`layerdebug mixtextures`): whether one of `scene`'s batches may sample several textures. */
export function setSceneTextureMixing(scene: Scene, enabled: boolean): void {
  const batcher = sceneDrawBatcher(scene);
  if (batcher instanceof OverlayDrawBatcher) batcher.mixing = enabled;
}

/** Asks for the programs `scene`'s batches can draw with (`OverlayDrawBatcher.warmPrograms`): once it is ready, before it shows. */
export function warmSceneDrawBatches(scene: Scene): void {
  const batcher = sceneDrawBatcher(scene);
  if (batcher instanceof OverlayDrawBatcher) batcher.warmPrograms();
}

/** The images on `scene`'s shared page and those drawn there; zeros for a Scene that does not batch. */
export function sceneImagePages(scene: Scene): { images: number; drawn: number } {
  const batcher = sceneDrawBatcher(scene);
  return batcher instanceof OverlayDrawBatcher ? batcher.imagePages : { images: 0, drawn: 0 };
}

/** What `scene`'s batcher has done since it was made (`OverlayBatchWork`); null for a Scene that does not batch. */
export function sceneDrawBatchWork(scene: Scene): OverlayBatchWork | null {
  const batcher = sceneDrawBatcher(scene);
  return batcher instanceof OverlayDrawBatcher ? batcher.batchWork : null;
}

/**
 * Turns draw batching on or off for `scene`'s sorted passes (Scene Layers turn it on). The batcher and its batch
 * meshes are disposed with the Scene.
 */
export function setSceneDrawBatching(scene: Scene, enabled: boolean): void {
  if (!enabled) {
    setSceneDrawBatcher(scene, null);
    return;
  }
  if (sceneDrawBatcher(scene)) return;
  setSceneDrawBatcher(scene, new OverlayDrawBatcher(scene));
  scene.onDisposeObservable.addOnce(() => setSceneDrawBatcher(scene, null));
}
