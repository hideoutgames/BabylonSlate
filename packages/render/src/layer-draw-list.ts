import { FrameList, FrameMap } from "@haptic/core";
import type { Camera } from "@babylonjs/core/Cameras/camera";
import type { FrameGraph } from "@babylonjs/core/FrameGraph/frameGraph";
import type { Material } from "@babylonjs/core/Materials/material";
import type { Plane } from "@babylonjs/core/Maths/math.plane";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import type { ISmartArrayLike, SmartArray } from "@babylonjs/core/Misc/smartArray";
import type { Node } from "@babylonjs/core/node";
import type { ObjectRenderer } from "@babylonjs/core/Rendering/objectRenderer";
import type { RenderingGroup } from "@babylonjs/core/Rendering/renderingGroup";
import type { RenderingManager } from "@babylonjs/core/Rendering/renderingManager";
import type { Scene } from "@babylonjs/core/scene";
import { observeSortedPasses, sceneDrawBatcher, setPresortedPass } from "./draw-batching";
import { LAYER_FULL_CHECK_INTERVAL, layerDrawableMeshes, layerDrawableMeshRevision } from "./layer-drawable-meshes";
import { journalFollows, openRenderChangeReader, RenderChange, type RenderChangeReader } from "./render-change-journal";
import { compareOverlayPaintDraws, drawsInOverlayPaintOrder, overlayPaintRevision } from "./overlay-paint-order";
import { isRevealPending, revealPendingRevision } from "./reveal-pending";
import { onSceneReadinessScope, sceneUnscopedReadinessRevision } from "./scene-readiness-signal";
import { computeUnsettledPoses } from "./settled-poses";
import { blendedCompare, compareBlendedDraws, setTransparentBlendKeys } from "./transparent-depth-pre-pass";
import { isSorted2DVisual } from "./sprite-cover-order";
import { NodeTable } from "./node-table";
import { blendsWholePaintOrder } from "./unlit-material";

/**
 * A Scene Layer's retained draw list: what its objects pass draws, kept between frames, so that Babylon's per-frame
 * work for the layer (the mesh loop, the camera's cull, the objects pass's list preparation, dispatch and sorts) sees
 * only the meshes the layer's draw batcher actually draws (each batch's mesh and each draw made on its own), not every
 * visual. The visuals stay real meshes in `scene.meshes` for everything else (picking, bounds, parenting, probes).
 *
 * The list holds, for each rendering group, the opaque, alpha-tested and blended submeshes exactly as Babylon would hand
 * them to the batcher: its dispatch order (the drawable list's order, `layer-drawable-meshes.ts`, each mesh's submeshes
 * in order) sorted by the group's compare functions with Babylon's stable sort (the blended ones by `alphaIndex`, then
 * back to front as `TransparentDepthPrePass` sorts them). Each drawable mesh keeps what the cull and the objects pass
 * would answer for it: whether it draws (ready, enabled, visible, `visibility`, layer mask, frustum, not hidden until
 * ready, with submeshes) and in which list each of its submeshes goes.
 *
 * What changes is heard, not compared, except where nothing can hear it:
 * - World matrices: before the list is read, each drawable mesh's `computeWorldMatrix()` is called, as Babylon's mesh
 *   loop calls it, unless it would recompute nothing (`settled`, Babylon's own test: the mesh's and its ancestors' dirty
 *   flags and parent links, an ancestor's asked once for all it holds). So a write of any kind, by any writer, is caught,
 *   and exactly the moved meshes (and the descendants they move) are recomputed. Each recompute notes `Transform` in the
 *   render change journal.
 * - The render change journal (its default kinds): a mesh it names is read again. `Transform` and `BoundsReplaced` move
 *   its frustum answer and its distance to the camera; `Style` alone changes nothing here (a style that crosses full
 *   opacity marks the readiness revision of the meshes it makes blend differently); any other kind asks its readiness
 *   again too.
 * - The drawable list's rebuilds (members added, removed or reordered), the readiness revision, the reveal revision,
 *   the camera (view, projection, eye, layer mask) and the renderer's and groups' settings: each reads what it moves.
 * - Polled every frame, as no write point reaches them: each drawable mesh's `alphaIndex` and `alwaysSelectAsActiveMesh`,
 *   the sort keys `compareAlphaTestDraws` reads (sorting metadata and name) of one that draws alpha-tested or sorts by
 *   Sorting Layer, and each
 *   drawing mesh's submeshes, their Materials and which list each Material puts them in (blending, alpha testing, depth
 *   pre-pass), but for a mesh of the Scene's 2D paint order whose Material blends all of those (`blendsWholePaintOrder`,
 *   the unlit Material): only another rendering group or Material, or the paint order configured otherwise, changes
 *   that, and the journal hears each. A mesh the journal cannot hear (`journalFollows` false) and one that was not ready
 *   are read again every frame, as Babylon asks them every frame.
 *
 * A blended list whose members only moved keeps its order when each moved member still sits between its neighbours
 * (Babylon's compare, ties by dispatch order, which is what its stable sort keeps); any other change rebuilds the list
 * from dispatch order and sorts it with the group's compare, as Babylon does.
 *
 * Anything the list cannot represent exactly takes Babylon's full path for that frame, counted by reason
 * (`LayerDrawListWork.fallbacks`): the frame graph draws more than the objects pass from the cull (post-process
 * geometry, outlines, water, spatial effects, occlusion), no batcher, frozen active meshes, particle systems,
 * instances, LOD, skeletons, edges, depth pre-passes of opaque or alpha-tested draws, and renderer settings Babylon's
 * preparation reads otherwise (custom render functions or lists, bounding boxes, order-independent transparency).
 *
 * Every `LAYER_FULL_CHECK_INTERVAL`th frame, and every `VERIFY_INTERVAL`th while `verifyLayerDrawLists` is on, the frame takes
 * Babylon's full path and the sorted lists it hands the batcher are compared with the retained ones, list by list in
 * order: a difference is healed (the next frame reads everything anew) and counted in `heals`, or while verifying in
 * `mismatches`.
 */

/** While verifying, every this many layer frames are checked (the others draw from the retained lists). */
const VERIFY_INTERVAL = 4;
const MAX_MISMATCH_DETAILS = 4;

/** Why a frame took Babylon's full path. */
export type LayerDrawListFallback =
  | "graph" | "batcher" | "frozen" | "particles" | "renderer" | "camera"
  | "instances" | "lod" | "skeleton" | "edges" | "boundingBox" | "depthPrePass";

/**
 * How a layer's draw list was kept: frames drawn from it, frames on Babylon's full path (by reason) and checked frames;
 * full reads, meshes read again and lists rebuilt; and what the checks found (`heals`, `mismatches` while verifying,
 * with the first differences described).
 */
export interface LayerDrawListWork {
  retainedFrames: number;
  fallbackFrames: number;
  /** Frames drawn on Babylon's full path because `drawLayersFullPath` asked for it (proofs and parity checks). */
  fullPathFrames: number;
  fallbacks: Partial<Record<LayerDrawListFallback, number>>;
  checkedFrames: number;
  fullReads: number;
  rereads: number;
  /** Meshes only their pose or replaced bounds named, whose scaling and frustum tests alone were asked again. */
  reposes: number;
  /** What sent the list down a full read: never read, a lost journal, renderer settings, readiness or reveal revisions. */
  fullReadReasons: Partial<Record<"invalid" | "journal" | "settings" | "readiness" | "reveal", number>>;
  relists: number;
  /** Blended lists whose moved members all kept their places, so they were not sorted again. */
  keptOrders: number;
  heals: number;
  mismatches: number;
  mismatchDetails: string[];
}

let verifies = false;

/**
 * Debugging aid: every `VERIFY_INTERVAL`th frame of each Scene Layer takes Babylon's full path, and the lists it sorts
 * must equal the retained ones (`LayerDrawListWork.mismatches`).
 */
export function verifyLayerDrawLists(enabled: boolean): void {
  verifies = enabled;
}

let fullPath = false;

/**
 * Debugging aid: every Scene Layer frame takes Babylon's full path, uncounted, so its picture and picks can be compared
 * with the retained path's. The list is read anew once it is off.
 */
export function drawLayersFullPath(enabled: boolean): void {
  fullPath = enabled;
}

type SortCompare = (a: SubMesh, b: SubMesh) => number;
/** Babylon 9.40 internals the list reads and writes. */
type GroupInternals = {
  _opaqueSubMeshes: SmartArray<SubMesh>;
  _alphaTestSubMeshes: SmartArray<SubMesh>;
  _transparentSubMeshes: SmartArray<SubMesh>;
  _depthOnlySubMeshes: SmartArray<SubMesh>;
  _opaqueSortCompareFn: SortCompare | null;
  _alphaTestSortCompareFn: SortCompare | null;
  _transparentSortCompareFn: SortCompare | null;
  _empty: boolean;
  disableDepthPrePass: boolean;
};
type ManagerInternals = Pick<RenderingManager, "getRenderingGroup" | "reset" | "maintainStateBetweenFrames"> & {
  _renderingGroups: Array<RenderingGroup | undefined>;
};
type RendererInternals = {
  _renderingManager: ManagerInternals;
  _activeMeshes: SmartArray<AbstractMesh>;
  _activeBoundingBoxes: SmartArray<unknown>;
  _prepareRenderingManager: (passIndex?: number, winterIsComing?: boolean) => unknown;
};
type CameraInternals = Camera & { _updateFrustumPlanes(): void; _frustumPlanes: Plane[] };
type SortMetadata = { sortingGroupId?: unknown; sortingLayerKey?: unknown; tilemapLayer?: { ordinal?: unknown } } | null | undefined;

const OPAQUE = 0, ALPHA_TEST = 1, BLENDED = 2;
const KIND_NAMES = ["opaque", "alpha-tested", "blended"] as const;

/** A drawing mesh's submesh, in the list its Material puts it. */
interface Part {
  subMesh: SubMesh;
  material: Material;
  /** Its list: rendering group × 4 + kind. */
  key: number;
  /** What its Material answered: blends, alpha-tests, draws a depth pre-pass. */
  blends: boolean;
  tests: boolean;
  depth: boolean;
  /** Whether that answer holds until the mesh is read again (`blendsWholePaintOrder`): it is not polled. */
  fixed: boolean;
  /** Its place in its list's dispatch order and in its sorted list, as last listed. */
  seq: number;
  at: number;
}

interface Entry {
  mesh: AbstractMesh;
  ready: boolean;
  /** Whether the cull and the objects pass draw it now, and that answer but for the tests a pose moves (`inView`). */
  member: boolean;
  posed: boolean;
  /** Its submeshes as last read (whatever their Material), and the parts a member draws. */
  subMeshes: SubMesh[];
  parts: Part[];
  /** What the list cannot represent about it (as a member), or null. */
  blocker: LayerDrawListFallback | null;
  /** The part of `blocker` that is the mesh's own (`meshBlocker`), polled: no write point notes it. */
  own: LayerDrawListFallback | null;
  /** Read again every frame: the journal cannot hear its writes. */
  polled: boolean;
  /** Whether it draws alpha-tested, in the list its sorting metadata and name order. */
  sorted: boolean;
  alphaIndex: number;
  always: boolean;
  sortGroup: unknown;
  sortLayer: unknown;
  ordinal: unknown;
  name: string;
  /** The frame it was last found in the drawable list (`syncEntries`). */
  seen: number;
}

interface List {
  group: number;
  kind: number;
  parts: Part[];
  /** How many parts the relist under way has given it. */
  filled: number;
  subMeshes: SubMesh[];
  dirty: boolean;
}

const NO_CANDIDATES: AbstractMesh[] = [];
const scratchEye = new Float64Array(4);

/** Puts `from`'s number `index` into `key` at `at`; true when it was another. By its places: a number handed on may be an object made for it. */
function keepNumber(key: Float64Array, at: number, from: ArrayLike<number>, index: number): boolean {
  if (key[at] === from[index] || (Number.isNaN(key[at]) && Number.isNaN(from[index]))) return false;
  key[at] = from[index]!;
  return true;
}

/**
 * One Scene Layer's retained draw list (see the module comment). What walks every visual in every frame, here and in the
 * batcher, counts an index: `for...of` makes an object for each step wherever the JavaScript engine does not see through it.
 */
export class LayerDrawList {
  private readonly scene: Scene;
  private readonly reader: RenderChangeReader;
  private readonly stopReadiness: () => void;
  private readonly scopedReadiness = new Set<AbstractMesh>();
  private readonly restoreCandidates: () => void;
  private readonly drawableCandidates: () => ISmartArrayLike<AbstractMesh>;
  private readonly work: LayerDrawListWork = {
    retainedFrames: 0, fallbackFrames: 0, fullPathFrames: 0, fallbacks: {}, checkedFrames: 0, fullReads: 0, rereads: 0, reposes: 0, fullReadReasons: {}, relists: 0, keptOrders: 0,
    heals: 0, mismatches: 0, mismatchDetails: [],
  };
  /** The objects pass it fills, its graph and camera, and whether the graph's cull feeds nothing else. */
  private renderer: ObjectRenderer | null = null;
  private graph: FrameGraph | null = null;
  private camera: () => Camera | undefined = () => undefined;
  private objectsOnly = false;
  private readonly entries = new Map<AbstractMesh, Entry>();
  /** The same entries, for the walk each frame makes. */
  private readonly walked: Entry[] = [];
  private readonly lists = new Map<number, List>();
  /** The same lists in the order they were made, to walk. */
  private readonly made: List[] = [];
  private readonly named = new FrameMap<AbstractMesh, number>(new NodeTable<number>());
  private readonly notReady = new Set<Entry>();
  private readonly polled = new Set<Entry>();
  private readonly moved = new FrameList<Part>();
  /** Members the list cannot represent. */
  private blocked = 0;
  private valid = false;
  private drawableRevision = -1;
  private readinessRevision = -1;
  private revealRevision = -1;
  /** The Scene's 2D paint keys (`overlayPaintRevision`): a change re-sorts every list. */
  private paintRevision = -1;
  private readonly cameraKey = new Float64Array(36);
  private readonly settings: unknown[] = [];
  private planes: Plane[] | null = null;
  private eye: Vector3 = Vector3.Zero();
  private stamp = 0;
  private sinceCheck = 0;
  /** This render draws from the retained lists (`retaining`) or checks them against Babylon's (`checking`). */
  private retaining = false;
  private checking = false;
  /** The group arrays it filled this render, unmarked after the pass. */
  private readonly installed = new FrameList<object>();
  /** The meshes the batcher drew last frame: Babylon's mesh loop and the cull's output while retaining. */
  readonly outputMeshes: AbstractMesh[] = [];
  private readonly candidates: ISmartArrayLike<AbstractMesh> = { data: this.outputMeshes, length: 0 };
  private readonly expected = new Map<number, SubMesh[]>();
  private readonly captured = new Map<number, SubMesh[]>();
  private readonly arrayKeys = new Map<object, number>();

  constructor(scene: Scene) {
    this.scene = scene;
    this.reader = openRenderChangeReader(scene);
    this.stopReadiness = onSceneReadinessScope(scene, (scope) => {
      for (const mesh of scope) this.scopedReadiness.add(mesh);
    });
    const candidates = scene.getActiveMeshCandidates;
    this.drawableCandidates = () => candidates.call(scene);
    scene.getActiveMeshCandidates = () => this.meshLoopCandidates();
    this.restoreCandidates = () => { scene.getActiveMeshCandidates = candidates; };
    observeSortedPasses(scene, this.capture);
  }

  /** What the list did since it was made (`LayerDrawListWork`), as a copy. */
  get drawWork(): LayerDrawListWork {
    return { ...this.work, fallbacks: { ...this.work.fallbacks }, fullReadReasons: { ...this.work.fullReadReasons }, mismatchDetails: [...this.work.mismatchDetails] };
  }

  /** Whether the render in progress draws from the retained lists: the cull then reads no mesh. */
  retainsFrame(): boolean {
    return this.retaining && this.scene.frameGraph === this.graph;
  }

  /**
   * Fills `renderer` (the graph's objects pass) from now on; `objectsOnly` when nothing but it reads the graph's cull.
   * The objects pass's list preparation installs the retained lists on a frame that draws from them.
   */
  attach(graph: FrameGraph, renderer: ObjectRenderer, camera: () => Camera | undefined, objectsOnly: boolean): void {
    this.graph = graph;
    this.renderer = renderer;
    this.camera = camera;
    this.objectsOnly = objectsOnly;
    this.valid = false;
    const internals = renderer as unknown as RendererInternals;
    const prepare = internals._prepareRenderingManager;
    internals._prepareRenderingManager = (passIndex = 0, winterIsComing = false) => {
      this.unmarkInstalled();
      if (this.renderer === renderer && this.retaining) return this.install(renderer);
      const result = prepare.call(renderer, passIndex, winterIsComing);
      if (this.renderer === renderer && this.checking) this.keyArrays(renderer);
      return result;
    };
    renderer.onAfterRenderingManagerRenderObservable.add(() => {
      if (this.renderer !== renderer) return;
      this.unmarkInstalled();
      if (this.checking) this.compare();
    });
  }

  dispose(): void {
    this.stopReadiness();
    this.scopedReadiness.clear();
    this.reader.dispose();
    this.restoreCandidates();
    observeSortedPasses(this.scene, null);
    this.unmarkInstalled();
    this.renderer = null;
    this.graph = null;
    this.entries.clear();
    this.walked.length = 0;
    this.lists.clear();
    this.made.length = 0;
    this.notReady.clear();
    this.polled.clear();
    this.outputMeshes.length = 0;
  }

  /**
   * The mesh loop's candidates, asked once per render after the before-render observers: keeps the list up to date
   * and decides whether this render draws from it (the batcher's last outputs) or takes Babylon's full path (the
   * drawable meshes).
   */
  private meshLoopCandidates(): ISmartArrayLike<AbstractMesh> {
    this.retaining = false;
    this.checking = false;
    const renderer = this.renderer;
    if (!renderer || !this.graph || this.scene.frameGraph !== this.graph) return this.drawableCandidates();
    if (fullPath) {
      this.work.fullPathFrames += 1;
      this.valid = false;
      this.moved.clear();
      this.reader.drain(ignore);
      return this.drawableCandidates();
    }
    const blocker = this.passBlocker(renderer);
    if (blocker) {
      this.fallBack(blocker);
      // Nothing is kept meanwhile: the list is read anew once it may draw again.
      this.valid = false;
      this.moved.clear();
      this.reader.drain(ignore);
      return this.drawableCandidates();
    }
    const camera = this.camera() as CameraInternals;
    const meshes = layerDrawableMeshes(this.scene) ?? NO_CANDIDATES;
    // The moved meshes (and what they move) are recomputed, as Babylon's mesh loop would, and the journal hears them.
    computeUnsettledPoses(meshes, meshes.length);
    this.update(renderer, camera, meshes);
    const blocked = this.firstBlocker();
    if (blocked) {
      this.fallBack(blocked);
      // The entries stay up to date; their lists are sorted again once the list may draw.
      for (let index = 0; index < this.moved.length; index += 1) this.mark(this.moved.items[index]!.key);
      this.moved.clear();
      return this.drawableCandidates();
    }
    this.relist(renderer, meshes);
    this.sinceCheck += 1;
    if (this.sinceCheck >= (verifies ? VERIFY_INTERVAL : LAYER_FULL_CHECK_INTERVAL)) {
      this.sinceCheck = 0;
      this.checking = true;
      this.work.checkedFrames += 1;
      this.keepExpected();
      return this.drawableCandidates();
    }
    this.retaining = true;
    this.work.retainedFrames += 1;
    const outputs = sceneDrawBatcher(this.scene)!.outputs(), kept = this.outputMeshes;
    // By index: a renderer observing the list (the cull's output is its render list) hears no push.
    for (let index = 0; index < outputs.length; index += 1) kept[index] = outputs[index]!;
    kept.length = outputs.length;
    this.candidates.length = outputs.length;
    return this.candidates;
  }

  private fallBack(reason: LayerDrawListFallback): void {
    this.work.fallbackFrames += 1;
    this.work.fallbacks[reason] = (this.work.fallbacks[reason] ?? 0) + 1;
  }

  /** What makes the whole frame take Babylon's full path, whatever its meshes. */
  private passBlocker(renderer: ObjectRenderer): LayerDrawListFallback | null {
    const scene = this.scene;
    if (!this.objectsOnly) return "graph";
    if (!sceneDrawBatcher(scene) || scene._activeMeshesFrozenButKeepClipping) return "batcher";
    if (scene._activeMeshesFrozen) return "frozen";
    if (renderer.renderParticles && scene.particlesEnabled && scene.particleSystems.length > 0) return "particles";
    const manager = (renderer as unknown as RendererInternals)._renderingManager;
    // Babylon types these hooks as always set; they are unset until someone sets one.
    const hooks = renderer as unknown as { customRenderFunction?: unknown }, lod = scene as unknown as { customLODSelector?: unknown };
    if (hooks.customRenderFunction || !renderer.renderMeshes || renderer.getCustomRenderList ||
      (renderer.enableBoundingBoxRendering && scene.forceShowBoundingBoxes) ||
      renderer.options.numPasses !== 1 || manager.maintainStateBetweenFrames || scene.useOrderIndependentTransparency || lod.customLODSelector)
      return "renderer";
    if (!this.camera()) return "camera";
    return null;
  }

  private firstBlocker(): LayerDrawListFallback | null {
    if (this.blocked === 0) return null;
    for (const entry of this.entries.values()) if (entry.member && entry.blocker) return entry.blocker;
    return null;
  }

  /** Brings every entry up to date with what changed since the last render. */
  private update(renderer: ObjectRenderer, camera: CameraInternals, meshes: readonly AbstractMesh[]): void {
    const scene = this.scene;
    this.planes = null;
    this.eye = camera.globalPosition;
    const cameraMoved = this.readCamera(camera);
    const settingsChanged = this.readSettings(renderer);
    const readiness = sceneUnscopedReadinessRevision(scene), reveal = revealPendingRevision(scene), drawable = layerDrawableMeshRevision(scene);
    const named = this.named;
    named.clear();
    const heard = this.reader.drain(this.visit);
    const full = !this.valid || !heard || settingsChanged || readiness !== this.readinessRevision || reveal !== this.revealRevision;
    const previousReadiness = this.readinessRevision;
    this.readinessRevision = readiness;
    this.revealRevision = reveal;
    this.stamp += 1;
    if (full) {
      const reasons = this.work.fullReadReasons;
      const why = !this.valid ? "invalid" : !heard ? "journal" : settingsChanged ? "settings" : readiness !== previousReadiness ? "readiness" : "reveal";
      reasons[why] = (reasons[why] ?? 0) + 1;
      this.scopedReadiness.clear();
      this.readAll(renderer, meshes);
      this.drawableRevision = drawable;
      this.paintRevision = overlayPaintRevision(scene);
      this.valid = true;
      named.clear();
      return;
    }
    if (drawable !== this.drawableRevision) {
      this.drawableRevision = drawable;
      this.syncEntries(renderer, meshes);
    }
    if (this.scopedReadiness.size > 0) {
      for (const mesh of this.scopedReadiness) {
        const entry = this.entries.get(mesh);
        if (entry) this.reread(renderer, entry, true);
      }
      this.scopedReadiness.clear();
    }
    if (cameraMoved) {
      // The frustum and every distance to the camera: no readiness answer moves.
      for (let index = 0; index < this.walked.length; index += 1) this.reread(renderer, this.walked[index]!, false);
      this.markAll();
    } else {
      named.forEach(this.rereadNamed);
    }
    named.clear();
    // Babylon asks a mesh that was not ready every frame, and one the journal cannot hear changes unheard.
    if (this.notReady.size) for (const entry of [...this.notReady]) this.reread(renderer, entry, true);
    if (this.polled.size) for (const entry of this.polled) this.reread(renderer, entry, true);
    for (let index = 0; index < this.walked.length; index += 1) this.poll(renderer, this.walked[index]!);
    // Paint keys are read by name when a blended list is keyed: a new key set re-sorts the lists.
    const paint = overlayPaintRevision(scene);
    if (paint !== this.paintRevision) {
      this.paintRevision = paint;
      this.markAll();
    }
  }

  private readonly visit = (node: Node, kinds: number): void => {
    if (!(node instanceof AbstractMesh)) return;
    this.named.set(node, (this.named.get(node) ?? 0) | kinds);
  };

  /** Whether the camera's view, projection, eye or layer mask changed since the last render (the key is kept). */
  private readCamera(camera: Camera): boolean {
    const key = this.cameraKey, view = camera.getViewMatrix().m, projection = camera.getProjectionMatrix().m, eye = camera.globalPosition;
    scratchEye[0] = eye.x; scratchEye[1] = eye.y; scratchEye[2] = eye.z; scratchEye[3] = camera.layerMask;
    let changed = false;
    for (let index = 0; index < 16; index += 1) {
      changed = keepNumber(key, index, view, index) || changed;
      changed = keepNumber(key, 16 + index, projection, index) || changed;
    }
    for (let index = 0; index < 4; index += 1) changed = keepNumber(key, 32 + index, scratchEye, index) || changed;
    return changed;
  }

  /** What the journal named, read again by the pass's renderer: a kept function, as the walk is every frame's. */
  private readonly rereadNamed = (kinds: number, mesh: AbstractMesh): void => {
    const entry = this.entries.get(mesh), renderer = this.renderer;
    // Style alone moves neither membership nor list (where crossing full opacity does, it marks the readiness revision).
    if (!entry || !renderer || !(kinds & ~RenderChange.Style)) return;
    if (!(kinds & ~(RenderChange.Transform | RenderChange.BoundsReplaced | RenderChange.Style))) this.repose(renderer, entry);
    else this.reread(renderer, entry, true);
  };

  /** Whether the renderer's or its groups' settings the list reads changed since the last render. */
  private readSettings(renderer: ObjectRenderer): boolean {
    const groups = (renderer as unknown as RendererInternals)._renderingManager._renderingGroups;
    let changed = this.setting(0, this.scene.skipFrustumClipping);
    changed = this.setting(1, renderer.forceLayerMaskCheck) || changed;
    changed = this.setting(2, renderer.customIsReadyFunction) || changed;
    changed = this.setting(3, renderer.refreshRate) || changed;
    let at = 4;
    for (let index = 0; index < groups.length; index += 1, at += 5) {
      const group = groups[index] as unknown as GroupInternals | undefined;
      changed = this.setting(at, group) || changed;
      changed = this.setting(at + 1, group?._opaqueSortCompareFn) || changed;
      changed = this.setting(at + 2, group?._alphaTestSortCompareFn) || changed;
      changed = this.setting(at + 3, group?._transparentSortCompareFn) || changed;
      changed = this.setting(at + 4, group?.disableDepthPrePass) || changed;
    }
    if (this.settings.length !== at) { this.settings.length = at; changed = true; }
    return changed;
  }

  /** Keeps setting `at`; true when it was another. */
  private setting(at: number, value: unknown): boolean {
    const values = this.settings;
    if (at < values.length && values[at] === value) return false;
    values[at] = value;
    return true;
  }

  private frustum(): Plane[] {
    if (!this.planes) {
      const camera = this.camera() as CameraInternals;
      camera._updateFrustumPlanes();
      this.planes = camera._frustumPlanes;
    }
    return this.planes;
  }

  /** Reads every drawable mesh anew: a lost journal, a readiness or reveal change, or new renderer settings. */
  private readAll(renderer: ObjectRenderer, meshes: readonly AbstractMesh[]): void {
    this.entries.clear();
    this.notReady.clear();
    this.polled.clear();
    this.blocked = 0;
    for (let index = 0; index < meshes.length; index += 1) this.entries.set(meshes[index]!, this.create(renderer, meshes[index]!));
    this.walkEntries();
    this.markAll();
    this.work.fullReads += 1;
  }

  /** The drawable list changed: new meshes are read, gone ones dropped, and every list follows its new order. */
  private syncEntries(renderer: ObjectRenderer, meshes: readonly AbstractMesh[]): void {
    const stamp = this.stamp;
    for (let index = 0; index < meshes.length; index += 1) {
      const mesh = meshes[index]!, entry = this.entries.get(mesh);
      if (entry) entry.seen = stamp;
      else this.entries.set(mesh, this.create(renderer, mesh));
    }
    this.entries.forEach(this.dropUnseen);
    this.walkEntries();
    this.markAll();
  }

  private readonly dropUnseen = (entry: Entry, mesh: AbstractMesh): void => {
    if (entry.seen === this.stamp) return;
    this.forget(entry);
    this.entries.delete(mesh);
  };

  /** Written over and then cut: emptied first, the list would give up its room. */
  private walkEntries(): void {
    this.walkedCount = 0;
    this.entries.forEach(this.walkEntry);
    this.walked.length = this.walkedCount;
  }

  private walkedCount = 0;
  private readonly walkEntry = (entry: Entry): void => { this.walked[this.walkedCount++] = entry; };

  private create(renderer: ObjectRenderer, mesh: AbstractMesh): Entry {
    const entry: Entry = {
      mesh, ready: false, member: false, posed: false, subMeshes: [], parts: [], blocker: null, own: null, polled: !journalFollows(mesh),
      sorted: false, alphaIndex: 0, always: false, sortGroup: undefined, sortLayer: undefined, ordinal: undefined, name: "",
      seen: this.stamp,
    };
    if (entry.polled) this.polled.add(entry);
    this.read(renderer, entry, true);
    return entry;
  }

  private forget(entry: Entry): void {
    if (entry.member && entry.blocker) this.blocked -= 1;
    this.notReady.delete(entry);
    this.polled.delete(entry);
    entry.member = false;
  }

  /**
   * Reads `entry` again (its readiness too when `askReady`); its lists follow when what it draws changed, and a moved
   * blended member's distance is updated (`moved`) for the order check.
   */
  private reread(renderer: ObjectRenderer, entry: Entry, askReady: boolean): void {
    this.work.rereads += 1;
    const wasMember = entry.member, before = entry.parts;
    entry.parts = [];
    this.read(renderer, entry, askReady);
    if (wasMember !== entry.member || !sameParts(before, entry.parts)) {
      for (const part of before) this.mark(part.key);
      for (const part of entry.parts) this.mark(part.key);
      return;
    }
    // The same draws: the parts the lists hold stay, and a blended one whose sort keys moved is checked in its place.
    entry.parts = before;
    this.rekey(before);
  }

  /** The cull's tests a pose or other bounds move: scaling and frustum. */
  private inView(mesh: AbstractMesh): boolean {
    return !mesh.scaling.hasAZeroComponent && (this.scene.skipFrustumClipping || mesh.alwaysSelectAsActiveMesh || mesh.isInFrustum(this.frustum()));
  }

  /**
   * A mesh only its pose or its replaced bounds named: the cull's other tests keep their answers (a change of any of
   * their inputs is named or polled), so only its scaling and frustum tests are asked again, and a blended member's sort
   * keys set anew.
   */
  private repose(renderer: ObjectRenderer, entry: Entry): void {
    if ((entry.posed && this.inView(entry.mesh)) !== entry.member) {
      this.reread(renderer, entry, false);
      return;
    }
    this.work.reposes += 1;
    if (entry.member) this.rekey(entry.parts);
  }

  /** Sets blended parts' sort keys anew; one whose keys changed is checked in its place. */
  private rekey(parts: readonly Part[]): void {
    const camera = this.camera();
    for (let index = 0; index < parts.length; index += 1) {
      const part = parts[index]!;
      if ((part.key & 3) !== BLENDED) continue;
      const subMesh = part.subMesh, alphaIndex = subMesh._alphaIndex, distance = subMesh._distanceToCamera;
      setTransparentBlendKeys(subMesh, camera, this.eye);
      if (subMesh._alphaIndex !== alphaIndex || !Object.is(subMesh._distanceToCamera, distance)) this.moved.push(part);
    }
  }

  /** What the cull and the objects pass answer for `entry`'s mesh now (its readiness kept unless `askReady`). */
  private read(renderer: ObjectRenderer, entry: Entry, askReady: boolean): void {
    const mesh = entry.mesh;
    if (entry.member && entry.blocker) this.blocked -= 1;
    this.keepPolled(entry);
    if (askReady) {
      // The cull's test, then the objects pass's (`customIsReadyFunction` or `isReady(refreshRate === 0)`).
      entry.ready = mesh.isReady() && (renderer.customIsReadyFunction
        ? renderer.customIsReadyFunction(mesh, renderer.refreshRate, false)
        : renderer.refreshRate !== 0 || mesh.isReady(true));
      if (entry.ready) this.notReady.delete(entry);
      else this.notReady.add(entry);
    }
    const camera = this.camera()!;
    const subMeshes = mesh.subMeshes;
    const pieces = subMeshes?.length ?? 0;
    // Written over and then cut, as the lists below: emptied first, one would give up its room.
    for (let index = 0; index < pieces; index += 1) entry.subMeshes[index] = subMeshes[index]!;
    entry.subMeshes.length = pieces;
    // The cull's test (the objects pass repeats its layer mask, enabled and visible tests), then the hidden-mesh filter.
    entry.posed = entry.ready && !mesh.isBlocked && mesh.isEnabled() && mesh.isVisible && mesh.visibility > 0 &&
      (mesh.layerMask & camera.layerMask) !== 0 && !isRevealPending(mesh) && !!subMeshes;
    entry.member = entry.posed && this.inView(mesh);
    entry.parts.length = 0;
    entry.blocker = entry.own = null;
    entry.sorted = false;
    if (!entry.member) return;
    entry.blocker = entry.own = meshBlocker(mesh);
    const manager = (renderer as unknown as RendererInternals)._renderingManager;
    const ordered = drawsInOverlayPaintOrder(mesh);
    for (let index = 0; index < pieces; index += 1) {
      const subMesh = subMeshes[index]!, material = subMesh.getMaterial();
      if (!material) continue;
      const group = manager.getRenderingGroup(mesh.renderingGroupId) as unknown as GroupInternals;
      const fixed = ordered && blendsWholePaintOrder(material);
      const blends = fixed || material.needAlphaBlendingForMesh(mesh);
      const tests = !blends && material.needAlphaTestingForMesh(mesh);
      const depth = !blends && material.needDepthPrePass && !group.disableDepthPrePass;
      if (depth) entry.blocker ??= "depthPrePass";
      const kind = blends ? BLENDED : tests ? ALPHA_TEST : OPAQUE;
      if (kind === ALPHA_TEST || (kind === BLENDED && isSorted2DVisual(mesh))) entry.sorted = true;
      entry.parts.push({ subMesh, material, key: mesh.renderingGroupId * 4 + kind, blends, tests, depth: material.needDepthPrePass, fixed, seq: -1, at: -1 });
    }
    if (entry.blocker) this.blocked += 1;
  }

  /** Keeps what `poll` compares. */
  private keepPolled(entry: Entry): void {
    const mesh = entry.mesh, metadata = mesh.metadata as SortMetadata;
    entry.alphaIndex = mesh.alphaIndex;
    entry.always = mesh.alwaysSelectAsActiveMesh;
    entry.name = mesh.name;
    entry.sortGroup = metadata?.sortingGroupId;
    entry.sortLayer = metadata?.sortingLayerKey;
    entry.ordinal = metadata?.tilemapLayer?.ordinal;
  }

  /** Compares what no write point notes with what `entry` last read; a difference reads it again. */
  private poll(renderer: ObjectRenderer, entry: Entry): void {
    const mesh = entry.mesh;
    let changed = entry.always !== mesh.alwaysSelectAsActiveMesh, order = entry.alphaIndex !== mesh.alphaIndex;
    if (entry.sorted && !order) {
      const metadata = mesh.metadata as SortMetadata;
      order = entry.name !== mesh.name || entry.sortGroup !== metadata?.sortingGroupId || entry.sortLayer !== metadata?.sortingLayerKey ||
        entry.ordinal !== metadata?.tilemapLayer?.ordinal;
    }
    if (entry.member) {
      const subMeshes = mesh.subMeshes, kept = entry.subMeshes;
      // Instances, LOD levels, a skeleton, edges or a shown box: work Babylon's preparation does, set unheard.
      if (meshBlocker(mesh) !== entry.own) changed = true;
      if (!subMeshes || subMeshes.length !== kept.length) changed = true;
      else for (let index = 0; !changed && index < kept.length; index += 1) if (subMeshes[index] !== kept[index]) changed = true;
      // Which list each Material puts its submesh in: a Material's own state (alpha, transparency mode, its graph's
      // hints) changes unheard.
      for (let index = 0; !changed && index < entry.parts.length; index += 1) {
        const part = entry.parts[index]!, material = part.material;
        if (part.fixed) continue;
        if (material.needDepthPrePass !== part.depth) changed = true;
        else {
          const blends = material.needAlphaBlendingForMesh(mesh);
          if (blends !== part.blends || (!blends && material.needAlphaTestingForMesh(mesh) !== part.tests)) changed = true;
        }
      }
    }
    if (changed) {
      this.reread(renderer, entry, true);
      order = true;
    }
    if (!order) return;
    this.keepPolled(entry);
    for (let step = 0; step < entry.parts.length; step += 1) {
      const part = entry.parts[step]!;
      this.mark(part.key);
    }
  }

  private mark(key: number): void {
    let list = this.lists.get(key);
    if (!list) {
      this.lists.set(key, (list = { group: key >> 2, kind: key & 3, parts: [], filled: 0, subMeshes: [], dirty: true }));
      this.made.push(list);
    }
    list.dirty = true;
  }

  private markAll(): void {
    for (let index = 0; index < this.made.length; index += 1) this.made[index]!.dirty = true;
    for (let index = 0; index < this.walked.length; index += 1) {
      const { parts } = this.walked[index]!;
      for (let step = 0; step < parts.length; step += 1) this.mark(parts[step]!.key);
    }
  }

  /**
   * Rebuilds the lists that changed, from dispatch order, sorted as Babylon sorts them; a blended list whose members
   * only moved is kept when each moved member still sits between its neighbours.
   */
  private relist(renderer: ObjectRenderer, meshes: readonly AbstractMesh[]): void {
    const manager = (renderer as unknown as RendererInternals)._renderingManager;
    for (let index = 0; index < this.moved.length; index += 1) {
      const part = this.moved.items[index]!;
      const list = this.lists.get(part.key);
      if (!list || list.dirty) continue;
      const group = manager.getRenderingGroup(list.group) as unknown as GroupInternals;
      const compare = blendedCompare(group);
      if (!inPlace(list, part, compare)) list.dirty = true;
    }
    const kept = this.moved.length > 0;
    this.moved.clear();
    let dirty = false;
    for (let index = 0; index < this.made.length; index += 1) {
      const list = this.made[index]!;
      if (!list.dirty) continue;
      dirty = true;
      list.filled = 0;
    }
    if (!dirty) {
      if (kept) this.work.keptOrders += 1;
      return;
    }
    for (let step = 0; step < meshes.length; step += 1) {
      const mesh = meshes[step]!;
      const entry = this.entries.get(mesh);
      if (!entry?.member) continue;
      for (let index = 0; index < entry.parts.length; index += 1) {
        const part = entry.parts[index]!;
        const list = this.lists.get(part.key)!;
        if (!list.dirty) continue;
        part.seq = list.filled;
        list.parts[list.filled++] = part;
      }
    }
    for (let step = 0; step < this.made.length; step += 1) {
      const list = this.made[step]!;
      if (!list.dirty) continue;
      list.dirty = false;
      list.parts.length = list.filled;
      this.work.relists += 1;
      const group = manager.getRenderingGroup(list.group) as unknown as GroupInternals;
      const compare = list.kind === OPAQUE ? group._opaqueSortCompareFn : list.kind === ALPHA_TEST ? group._alphaTestSortCompareFn
        : blendedCompare(group);
      // As `TransparentDepthPrePass` keys a blended list before it sorts it.
      if (list.kind === BLENDED) {
        const activeCamera = this.camera();
        for (let index = 0; index < list.parts.length; index += 1) setTransparentBlendKeys(list.parts[index]!.subMesh, activeCamera, this.eye);
      }
      // Babylon's sort, on its input (dispatch order): the same comparisons give the same order.
      if (compare && list.parts.length > 1) list.parts.sort((a, b) => compare(a.subMesh, b.subMesh));
      list.subMeshes.length = list.parts.length;
      for (let index = 0; index < list.parts.length; index += 1) {
        list.parts[index]!.at = index;
        list.subMeshes[index] = list.parts[index]!.subMesh;
      }
      if (list.parts.length === 0) {
        this.lists.delete(list.group * 4 + list.kind);
        this.made.splice(step--, 1);
      }
    }
  }

  /** Puts the retained lists in the objects pass's rendering groups, in draw order, in place of its preparation. */
  private install(renderer: ObjectRenderer): readonly AbstractMesh[] {
    const internals = renderer as unknown as RendererInternals;
    const manager = internals._renderingManager;
    manager.reset();
    internals._activeMeshes.reset();
    internals._activeBoundingBoxes.reset();
    // As Babylon's preparation starts its frame (no member shows a box: one that does falls back).
    (this.scene as unknown as { getBoundingBoxRenderer?: () => { reset(): void } | undefined }).getBoundingBoxRenderer?.()?.reset();
    for (let step = 0; step < this.made.length; step += 1) {
      const list = this.made[step]!;
      if (list.subMeshes.length === 0) continue;
      const group = manager.getRenderingGroup(list.group) as unknown as GroupInternals;
      const array = list.kind === OPAQUE ? group._opaqueSubMeshes : list.kind === ALPHA_TEST ? group._alphaTestSubMeshes : group._transparentSubMeshes;
      const { subMeshes } = list;
      for (let index = 0; index < subMeshes.length; index += 1) array.push(subMeshes[index]!);
      group._empty = false;
      setPresortedPass(array, true);
      this.installed.push(array);
    }
    return this.outputMeshes;
  }

  private unmarkInstalled(): void {
    for (let index = 0; index < this.installed.length; index += 1) setPresortedPass(this.installed.items[index]!, false);
    this.installed.clear();
  }

  /** A check frame: the lists the retained path would hand the batcher, to compare with Babylon's. */
  private keepExpected(): void {
    this.expected.clear();
    this.captured.clear();
    for (const [key, list] of this.lists) if (list.subMeshes.length) this.expected.set(key, [...list.subMeshes]);
  }

  /** After Babylon's preparation on a check frame: which list each group array is. */
  private keyArrays(renderer: ObjectRenderer): void {
    this.arrayKeys.clear();
    const groups = (renderer as unknown as RendererInternals)._renderingManager._renderingGroups;
    for (let index = 0; index < groups.length; index += 1) {
      const group = groups[index] as unknown as GroupInternals | undefined;
      if (!group) continue;
      this.arrayKeys.set(group._opaqueSubMeshes, index * 4 + OPAQUE);
      this.arrayKeys.set(group._alphaTestSubMeshes, index * 4 + ALPHA_TEST);
      this.arrayKeys.set(group._transparentSubMeshes, index * 4 + BLENDED);
      // The depth-only list: a member drawing one makes the frame fall back, so any here is a difference.
      this.arrayKeys.set(group._depthOnlySubMeshes, index * 4 + 3);
    }
  }

  private readonly capture = (list: object, sorted: readonly SubMesh[], count: number): void => {
    if (!this.checking) return;
    const key = this.arrayKeys.get(list);
    if (key === undefined) return;
    this.captured.set(key, sorted.slice(0, count));
  };

  /** Compares Babylon's sorted lists of a check frame with the retained ones; a difference is healed and counted. */
  private compare(): void {
    this.checking = false;
    const keys = new Set([...this.expected.keys(), ...this.captured.keys()]);
    let differs = false;
    for (const key of keys) {
      const babylon = this.captured.get(key) ?? NO_SUBMESHES, kept = this.expected.get(key) ?? NO_SUBMESHES;
      let at = 0;
      while (at < babylon.length && at < kept.length && babylon[at] === kept[at]) at += 1;
      if (at === babylon.length && at === kept.length) continue;
      differs = true;
      const details = this.work.mismatchDetails;
      if (details.length < MAX_MISMATCH_DETAILS) {
        const kind = (key & 3) === 3 ? "depth-only" : KIND_NAMES[key & 3];
        details.push(`group ${key >> 2} ${kind}: Babylon ${babylon.length}, retained ${kept.length}, first difference at ${at} ` +
          `(${babylon[at]?.getMesh().name ?? "none"} / ${kept[at]?.getMesh().name ?? "none"})`);
      }
    }
    this.expected.clear();
    this.captured.clear();
    if (!differs) return;
    if (verifies) this.work.mismatches += 1;
    else this.work.heals += 1;
    this.valid = false;
  }
}

const NO_SUBMESHES: SubMesh[] = [];
const ignore = (): void => {};

/** What the list cannot represent about a drawing mesh: work Babylon's preparation does for it that the list skips. */
function meshBlocker(mesh: AbstractMesh): LayerDrawListFallback | null {
  // Live instances: a source whose instances are gone still says that it has some (it draws instanced), and draws itself alone.
  if (mesh.isAnInstance || (mesh instanceof Mesh && mesh.instances.length > 0) || mesh.hasThinInstances) return "instances";
  if (mesh instanceof Mesh && mesh.hasLODLevels) return "lod";
  if (mesh.skeleton) return "skeleton";
  if (mesh._edgesRenderer) return "edges";
  if (mesh.showBoundingBox) return "boundingBox";
  return null;
}

function sameParts(a: readonly Part[], b: readonly Part[]): boolean {
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) {
    const x = a[index]!, y = b[index]!;
    if (x.subMesh !== y.subMesh || x.key !== y.key || x.material !== y.material || x.tests !== y.tests || x.depth !== y.depth) return false;
  }
  return true;
}

/**
 * Whether `part`, whose sort keys moved, still sits in `list`'s order: before its next and after its previous by
 * `compare`, ties by dispatch order (what Babylon's stable sort keeps). Only the blended pass's own (`compareBlendedDraws`) and a
 * Scene Layer's 2D paint order (`compareOverlayPaintDraws`), consistent orders on finite distances, are trusted this way.
 */
function inPlace(list: List, part: Part, compare: SortCompare): boolean {
  if ((compare !== compareBlendedDraws && compare !== compareOverlayPaintDraws) || !Number.isFinite(part.subMesh._distanceToCamera)) return false;
  const parts = list.parts, at = part.at;
  if (parts[at] !== part) return false;
  const before = (a: Part, b: Part) => {
    const order = compare(a.subMesh, b.subMesh);
    return order < 0 || (order === 0 && a.seq < b.seq);
  };
  if (at > 0 && !before(parts[at - 1]!, part)) return false;
  if (at < parts.length - 1 && !before(part, parts[at + 1]!)) return false;
  return true;
}

const drawLists = new WeakMap<Scene, LayerDrawList>();

/**
 * Keeps `scene`'s retained draw list from now on, until the Scene is disposed. For Scene Layers, after their draw
 * batching and drawable mesh list (`setSceneDrawBatching`, `keepLayerDrawableMeshes`).
 */
export function keepLayerDrawList(scene: Scene): void {
  if (drawLists.has(scene)) return;
  const list = new LayerDrawList(scene);
  drawLists.set(scene, list);
  scene.onDisposeObservable.addOnce(() => {
    list.dispose();
    drawLists.delete(scene);
  });
}

/**
 * A forward graph's objects pass of `scene` draws from its retained draw list where it keeps one (null otherwise):
 * `objectsOnly` when nothing but that pass reads the graph's cull.
 */
export function attachLayerDrawList(
  scene: Scene, graph: FrameGraph, renderer: ObjectRenderer, camera: () => Camera | undefined, objectsOnly: boolean,
): LayerDrawList | null {
  const list = drawLists.get(scene);
  if (!list) return null;
  list.attach(graph, renderer, camera, objectsOnly);
  return list;
}

/** How `scene`'s draw list was kept (`LayerDrawListWork`), as a copy; null for a Scene that keeps none. */
export function layerDrawListWork(scene: Scene): LayerDrawListWork | null {
  return drawLists.get(scene)?.drawWork ?? null;
}
