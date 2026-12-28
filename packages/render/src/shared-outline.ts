import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import type { Camera } from "@babylonjs/core/Cameras/camera";
import { Constants } from "@babylonjs/core/Engines/constants";
import type { Engine } from "@babylonjs/core/Engines/engine";
import type { Effect } from "@babylonjs/core/Materials/effect";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Scene } from "@babylonjs/core/scene";
import {
  beginManagedRenderAllocation, releaseManagedRenderLeaseAfterDisposal,
  type ManagedRenderLease,
} from "./managed-render-resources";
import {
  cullOutlineMembers, cullPartitionedStrictOccluders, partitionStrictCandidates, wholeStrokeArea, writesSceneDepth,
  type StrictCandidates, type StrokeArea,
} from "./shared-outline-occluders";

/** Identities of departed actors are kept up to this many, and up to as many as live actors have. */
const MIN_COMPACTED_IDENTITIES = 32;
export const SHARED_OUTLINE_ATTRIBUTE = "hapticOutlineIdentity";
const SHARED_OUTLINE_MAX_ID = 65_535;
export const SHARED_OUTLINE_MAX_WIDTH = 8;
export type SharedOutlineGroup = "strict" | "through" | "selection";
export const SHARED_OUTLINE_GROUPS: readonly SharedOutlineGroup[] = ["strict", "through", "selection"];
export interface SharedOutlineTarget {
  /** Stable authored actor/group key, shared by every consumer of this target. */
  key: string;
  meshes: readonly AbstractMesh[];
}
export interface SharedOutlineContribution {
  kind: "global" | "component" | "selection";
  targets: readonly SharedOutlineTarget[];
  color: readonly [number, number, number];
  /** Actual output pixels; independent of DPR and resolution-scale requests. */
  width: number;
  throughMeshes?: boolean;
  /** Global only. Camera-to-surface distances, evaluated per mask sample. */
  distanceFade?: { start: number; end: number };
  /**
   * Global only, and read by Pixel Art's outline alone: the share of the outlined surface's own color its line takes
   * (0 to 1; none when omitted). Stored last in the identity's second style row, after the fade.
   */
  surfaceTint?: number;
}
/** A source's vertex array objects by Effect key, as Babylon keeps them: each names the buffers it was recorded with. */
type VertexArrays = Record<string, WebGLVertexArrayObject>;
/** One mask pass's identities for a source's batch, and the vertex arrays recorded with them. */
type BufferRecord = { buffer: VertexBuffer; data: Float32Array; length: number; lease: ManagedRenderLease; arrays: VertexArrays };
type SourceRecord = {
  original: Mesh["_processInstancedBuffers"];
  wrapper: Mesh["_processInstancedBuffers"];
  buffers: Map<number, BufferRecord>;
  /**
   * The source's own vertex arrays, which every other pass binds, as its last instanced draw found them: Babylon puts
   * another object in their place when any buffer of the source goes, and the passes' arrays then go too.
   */
  own: VertexArrays | undefined;
  /** The source's own vertex arrays while a mask's draw has its pass's in their place (`finishDraw`). */
  replaced: VertexArrays | undefined;
};
type StyleRecord = { texture: RawTexture; data: Float32Array; lease: ManagedRenderLease };
const owners = new WeakMap<Scene, SharedOutlineOwner>();

/** Strict culls between two checks of a view's kept candidate split against one made afresh (`strictOccludersFor`). */
export const STRICT_SPLIT_CHECK_INTERVAL = 240;

let verifyingCulls = false;

/**
 * Debugging aid: each strict cull a view draws from its kept candidate split also culls the way it did before, splitting
 * the candidates afresh and walking every occluder, and counts each list that differs; a cull that found no stroke to
 * show counts when the full one lists a member that strokes (`SharedOutlineView.cullDiagnostics`, `mismatches`).
 */
export function verifySharedOutlineCulls(enabled: boolean): void {
  verifyingCulls = enabled;
}

/** Scene identity ownership is deliberately separate from per-view styles. */
export class SharedOutlineOwner {
  static forScene(scene: Scene): SharedOutlineOwner {
    let owner = owners.get(scene);
    if (!owner) { owner = new SharedOutlineOwner(scene); owners.set(scene, owner); }
    return owner;
  }
  readonly scene: Scene;
  private readonly views = new Set<SharedOutlineView>();
  private readonly identities = new Map<string, number>();
  /** The keys the views' contributions named at the last `reconcile`; the other identities are of departed actors. */
  private liveKeys: ReadonlySet<string> = new Set();
  private readonly meshIdentity = new Map<AbstractMesh, number>();
  private readonly sources = new Map<Mesh, SourceRecord>();
  /** Sources admitted by a mask draw rather than a requested target. */
  private readonly lateSources = new Set<Mesh>();
  private readonly renderPasses = new Set<number>();
  private readonly releases = new Set<Promise<void>>();
  private uploads = 0;
  private bufferBytes = 0;
  private disposed = false;
  meshRevision = 0;
  /** Bumps whenever `reconcile` gives the meshes their identities again. */
  identityRevision = 0;
  /** Bumps whenever an instance source gains or loses its identity stream, which dirties that source's attributes. */
  sourceRevision = 0;
  private readonly stopWatching: () => void;

  private constructor(scene: Scene) {
    this.scene = scene;
    const added = scene.onNewMeshAddedObservable.add(() => { this.meshRevision++; });
    const removed = scene.onMeshRemovedObservable.add((mesh) => {
      this.meshRevision++;
      const record = this.sources.get(mesh as Mesh);
      if (record) this.releaseSource(mesh as Mesh, record);
    });
    // The passes' buffers are this owner's alone, so no rebuild after a lost context reaches them, and unchanged
    // identities would never upload again: every pass makes its buffer anew.
    const engine = scene.getEngine();
    const restored = engine.onContextRestoredObservable.add(() => {
      for (const record of this.sources.values()) {
        for (const buffer of record.buffers.values()) this.releaseBuffer(buffer);
        record.buffers.clear();
      }
    });
    this.stopWatching = () => {
      scene.onNewMeshAddedObservable.remove(added); scene.onMeshRemovedObservable.remove(removed);
      engine.onContextRestoredObservable.remove(restored);
    };
    scene.onDisposeObservable.addOnce(() => this.dispose());
  }
  createView(key: string): SharedOutlineView {
    if (this.disposed || [...this.views].some((view) => view.key === key))
      throw new Error("Shared outline view requires a unique live view key.");
    const view = new SharedOutlineView(this, key);
    this.views.add(view);
    return view;
  }
  identityFor(mesh: AbstractMesh): number {
    return this.meshIdentity.get(mesh) ??
      (mesh._masterMesh ? this.meshIdentity.get(mesh._masterMesh) : undefined) ?? 0;
  }
  identityForKey(key: string): number { return this.identities.get(key) ?? 0; }
  get maximumIdentity(): number { return this.identities.size; }
  /** How many more actor keys the Scene can identify. */
  get identityRoom(): number { return SHARED_OUTLINE_MAX_ID - this.identities.size; }
  /**
   * Gives each key without an identity the next one, in order, and returns the keys it identified. Separate publishes
   * identify one new key each, in call order, while one publish identifies its new keys sorted: a batched publish
   * identifies its calls' keys first, so outline ties, which the lower identity wins, resolve as they would have.
   */
  identify(keys: Iterable<string>): string[] {
    const fresh: string[] = [];
    for (const key of keys) if (!this.identities.has(key)) fresh.push(key);
    if (fresh.length > this.identityRoom)
      throw new Error("Shared outline identity capacity (65,535 actor keys) exceeded.");
    for (const key of fresh) this.identities.set(key, this.identities.size + 1);
    return fresh;
  }
  /** Undoes `identify` for keys no later identity followed, newest first, when the publish they were for is refused. */
  forget(keys: readonly string[]): void {
    for (let index = keys.length - 1; index >= 0; index--) {
      const key = keys[index]!;
      if (this.identities.get(key) === this.identities.size) this.identities.delete(key);
    }
  }

  /**
   * Numbers the live keys anew, in their order (the lower identity wins an outline tie), once departed ones hold most
   * identities, so the style tables follow the actors alive. A mask is read only by the execution of its own task that
   * drew it, so only a task about to draw its masks calls this: no mask holding an old number is ever read again, and
   * every other view writes its table again before its own next masks.
   */
  releaseDepartedIdentities(): void {
    if (this.identities.size <= 2 * Math.max(MIN_COMPACTED_IDENTITIES, this.liveKeys.size)) return;
    const renumbered = new Map<number, number>();
    const live = [...this.identities].filter(([key]) => this.liveKeys.has(key));
    this.identities.clear();
    for (const [key, id] of live) {
      this.identities.set(key, this.identities.size + 1);
      renumbered.set(id, this.identities.size);
    }
    for (const [mesh, id] of this.meshIdentity) this.meshIdentity.set(mesh, renumbered.get(id)!);
    this.publishIdentities(this.sources.keys());
    for (const view of this.views) view.rewriteStyles();
  }
  /** Validate the complete replacement before mutating live source registrations. */
  reconcile(): void {
    const requested = new Map<AbstractMesh, string>();
    const keys = new Set<string>();
    for (const view of this.views) for (const contribution of view.contributions.values())
      for (const target of contribution.targets) {
        keys.add(target.key);
        for (const mesh of target.meshes) {
          if (mesh.isDisposed() || mesh.getScene() !== this.scene) continue;
          const old = requested.get(mesh);
          if (old !== undefined && old !== target.key)
            throw new Error("Shared outline consumers must use the same actor key for the same mesh.");
          requested.set(mesh, target.key);
        }
      }
    const newKeys = [...keys].filter((key) => !this.identities.has(key));
    if (newKeys.length > this.identityRoom)
      throw new Error("Shared outline identity capacity (65,535 actor keys) exceeded.");
    const requiredSources = new Set<Mesh>();
    for (const mesh of requested.keys()) {
      if (!mesh.hasThinInstances && (mesh.isAnInstance || mesh.hasInstances)) {
        const source = mesh.isAnInstance ? (mesh as InstancedMesh).sourceMesh : mesh as Mesh;
        requiredSources.add(source);
        for (const lod of source.getLODLevels()) if (lod.mesh) requiredSources.add(lod.mesh);
      }
    }
    for (const source of requiredSources) if (!this.sources.has(source) && source.instancedBuffers?.[SHARED_OUTLINE_ATTRIBUTE] !== undefined)
      throw new Error("Shared outline identity registration already belongs to another owner.");
    const acquired: Mesh[] = [];
    try {
      for (const source of requiredSources) if (!this.sources.has(source)) { this.acquireSource(source); acquired.push(source); }
    } catch (error) {
      for (const source of acquired) this.releaseSource(source, this.sources.get(source)!);
      throw error;
    }
    for (const key of newKeys.sort()) this.identities.set(key, this.identities.size + 1);
    // A source admitted by a mask draw (an occluder's, or a LOD level's) is not
    // a requested target. Releasing it here would register it again on the next
    // draw and dirty its attributes, so a membership change would churn them.
    // It stays while any outline is active; every other source follows the targets, but none goes while a view keeps
    // a group: an editor's selection comes and goes, and each source it dropped and took back would have the whole
    // Scene probed.
    const views = [...this.views], retainAll = views.some((view) => view.keepsGroups), retainLate = retainAll || views.some((view) => view.active);
    const kept = new Set(requiredSources);
    for (const [source, record] of this.sources) {
      if (requiredSources.has(source)) continue;
      if (retainAll) this.lateSources.add(source);
      if (retainLate && this.lateSources.has(source)) kept.add(source);
      else this.releaseSource(source, record);
    }
    this.meshIdentity.clear();
    for (const [mesh, key] of requested) this.meshIdentity.set(mesh, this.identities.get(key)!);
    this.liveKeys = keys;
    this.publishIdentities(kept);
  }
  private publishIdentities(sources: Iterable<Mesh>): void {
    this.identityRevision++;
    for (const source of sources) {
      source.instancedBuffers[SHARED_OUTLINE_ATTRIBUTE] = this.identityFor(source);
      for (const instance of source.instances)
        instance.instancedBuffers[SHARED_OUTLINE_ATTRIBUTE] = this.identityFor(instance);
    }
  }
  /** Admit a late instance source/LOD only when its actual mask draw needs it, or ahead of it (`SelectionWarmUp`). */
  prepareRenderSource(source: Mesh): void {
    if (source.hasThinInstances || this.sources.has(source)) return;
    const master = source._masterMesh;
    if (!source.hasInstances && !master?.hasInstances) return;
    this.acquireSource(source);
    this.lateSources.add(source);
    source.instancedBuffers[SHARED_OUTLINE_ATTRIBUTE] = this.identityFor(source);
    for (const instance of source.instances)
      instance.instancedBuffers[SHARED_OUTLINE_ATTRIBUTE] = this.identityFor(instance);
  }
  private acquireSource(source: Mesh): void {
    if (this.sources.has(source)) return;
    if (source.instancedBuffers?.[SHARED_OUTLINE_ATTRIBUTE] !== undefined)
      throw new Error("Shared outline identity registration already belongs to another owner.");
    // The public registration also initializes existing instances and invalidates
    // native attribute caches. Replace only our stream, never another user's data.
    source.registerInstancedBuffer(SHARED_OUTLINE_ATTRIBUTE, 1);
    this.sourceRevision++;
    const storage = source._userInstancedBuffersStorage!;
    storage.vertexBuffers[SHARED_OUTLINE_ATTRIBUTE]?.dispose();
    delete storage.vertexBuffers[SHARED_OUTLINE_ATTRIBUTE];
    const original = source._processInstancedBuffers;
    const record: SourceRecord = { original, wrapper: original, buffers: new Map(), own: storage.vertexArrayObjects, replaced: undefined };
    record.wrapper = (visibleInstances, renderSelf) => {
      const value = source.instancedBuffers[SHARED_OUTLINE_ATTRIBUTE];
      delete source.instancedBuffers[SHARED_OUTLINE_ATTRIBUTE];
      try { original.call(source, visibleInstances, renderSelf); }
      finally { source.instancedBuffers[SHARED_OUTLINE_ATTRIBUTE] = value; }
      if (storage.vertexArrayObjects !== record.own) {
        // Another buffer of the source was replaced: the passes' arrays name the old one too.
        for (const buffer of record.buffers.values()) this.releaseArrays(buffer);
        record.own = storage.vertexArrayObjects;
      }
      if (this.renderPasses.has(this.scene.getEngine().currentRenderPassId))
        this.updateInstanceBuffer(source, record, visibleInstances, renderSelf);
    };
    source._processInstancedBuffers = record.wrapper;
    this.sources.set(source, record);
  }
  private updateInstanceBuffer(source: Mesh, record: SourceRecord,
    instances: InstancedMesh[] | null, renderSelf: boolean): void {
    const engine = this.scene.getEngine();
    const pass = engine.currentRenderPassId;
    const length = (instances?.length ?? 0) + Number(renderSelf);
    let state = record.buffers.get(pass);
    const capacity = 2 ** Math.ceil(Math.log2(Math.max(32, length)));
    let replacement = false;
    if (!state || state.data.length < capacity) {
      const lease = beginManagedRenderAllocation(engine, capacity * 4);
      if (!lease) throw new Error("Shared outline instance buffer exceeds the Engine resource reservation.");
      const data = new Float32Array(capacity);
      try {
        const buffer = new VertexBuffer(engine, data, SHARED_OUTLINE_ATTRIBUTE, true, false, 1, true);
        lease.commit([{ handle: buffer.getBuffer()!, bytes: capacity * 4, category: "geometry" }]);
        if (state) this.retireBuffer(state);
        state = { buffer, data, length: 0, lease, arrays: {} };
        record.buffers.set(pass, state);
        this.bufferBytes += capacity * 4;
        replacement = true;
      } catch (error) { lease.release(); throw error; }
    }
    const data = state.data;
    let first = capacity, last = -1, offset = 0;
    if (renderSelf) {
      const id = this.identityFor(source);
      if (data[0] !== id || replacement) { data[0] = id; first = 0; last = 0; }
      offset = 1;
    }
    if (instances) for (let index = 0; index < instances.length; index++, offset++) {
      const id = this.identityFor(instances[index]!);
      if (data[offset] !== id || replacement) { data[offset] = id; if (offset < first) first = offset; last = offset; }
    }
    if (last >= first) {
      state.buffer.updateDirectly(state.data.subarray(first, last + 1), first);
      this.uploads++;
    }
    state.length = length;
    const storage = source._userInstancedBuffersStorage!;
    storage.data[SHARED_OUTLINE_ATTRIBUTE] = state.data;
    storage.sizes[SHARED_OUTLINE_ATTRIBUTE] = capacity;
    storage.vertexBuffers[SHARED_OUTLINE_ATTRIBUTE] = state.buffer;
    if (replacement) this.rebindNext(source, [pass]);
    // A vertex array captures the buffer's handle, not just its layout, and passes that draw different lists keep a
    // buffer each: this one's draw binds arrays of its own, until `finishDraw`.
    if (storage.vertexArrayObjects) {
      record.replaced = storage.vertexArrayObjects;
      storage.vertexArrayObjects = state.arrays;
    }
  }
  /**
   * After a mask's draw of `source`: the other passes bind the source's own vertex arrays again. A draw that was not
   * instanced (a mirrored instance's) replaced none.
   */
  finishDraw(source: Mesh): void {
    const record = this.sources.get(source);
    if (!record?.replaced) return;
    source._userInstancedBuffersStorage!.vertexArrayObjects = record.replaced;
    record.replaced = undefined;
  }
  /** Releases the arrays the mask draws of `source` recorded for an Effect that retires: the passes', and the source's own of a draw by itself. */
  releaseEffectArrays(source: Mesh, effect: Effect): void {
    const engine = this.scene.getEngine() as Engine;
    const kept = [source._userInstancedBuffersStorage?.vertexArrayObjects];
    for (const buffer of this.sources.get(source)?.buffers.values() ?? []) kept.push(buffer.arrays);
    for (const arrays of kept) {
      const array = arrays?.[effect.key];
      if (!array) continue;
      engine.releaseVertexArrayObject(array);
      delete arrays[effect.key];
    }
  }
  private releaseArrays(record: BufferRecord): void {
    const engine = this.scene.getEngine() as Engine;
    for (const array of Object.values(record.arrays)) engine.releaseVertexArrayObject(array);
    record.arrays = {};
  }
  private retireBuffer(record: BufferRecord): void {
    this.releaseArrays(record);
    record.buffer.dispose();
    this.releaseBuffer(record);
  }
  /** Gives up a buffer's reservation: its handle is disposed, or belonged to a lost context (which deletes nothing). */
  private releaseBuffer(record: BufferRecord): void {
    this.bufferBytes -= record.data.byteLength;
    this.trackRelease(releaseManagedRenderLeaseAfterDisposal(this.scene.getEngine(), record.lease));
  }
  private releaseSource(source: Mesh, record: SourceRecord): void {
    if (source._processInstancedBuffers === record.wrapper) source._processInstancedBuffers = record.original;
    for (const buffer of record.buffers.values()) this.retireBuffer(buffer);
    const storage = source._userInstancedBuffersStorage;
    if (storage) {
      for (const buffers of Object.values(storage.renderPasses ?? {})) delete buffers[SHARED_OUTLINE_ATTRIBUTE];
      delete storage.vertexBuffers[SHARED_OUTLINE_ATTRIBUTE];
      delete storage.data[SHARED_OUTLINE_ATTRIBUTE];
      delete storage.strides[SHARED_OUTLINE_ATTRIBUTE];
      delete storage.sizes[SHARED_OUTLINE_ATTRIBUTE];
    }
    if (source.instancedBuffers) delete source.instancedBuffers[SHARED_OUTLINE_ATTRIBUTE];
    for (const instance of source.instances) if (instance.instancedBuffers) delete instance.instancedBuffers[SHARED_OUTLINE_ATTRIBUTE];
    this.invalidateBindings(source);
    this.sources.delete(source);
    this.lateSources.delete(source);
    this.sourceRevision++;
  }
  trackRelease(release: Promise<void>): void {
    this.releases.add(release);
    void release.then(() => this.releases.delete(release), () => {});
  }
  /** Graph replacement must not leave source-owned buffers for dead pass IDs. */
  registerRenderPass(pass: number): void { this.renderPasses.add(pass); }
  retireRenderPass(pass: number): void {
    this.renderPasses.delete(pass);
    for (const [source, record] of this.sources) {
      const buffer = record.buffers.get(pass);
      if (!buffer) continue;
      this.retireBuffer(buffer); record.buffers.delete(pass);
      const storage = source._userInstancedBuffersStorage;
      if (storage?.renderPasses?.[pass]) delete storage.renderPasses[pass][SHARED_OUTLINE_ATTRIBUTE];
      if (storage?.vertexBuffers[SHARED_OUTLINE_ATTRIBUTE] === buffer.buffer) delete storage.vertexBuffers[SHARED_OUTLINE_ATTRIBUTE];
      this.invalidateBindings(source, pass);
    }
  }
  private invalidateBindings(source: Mesh, pass?: number): void {
    source._invalidateInstanceVertexArrayObject();
    this.rebindNext(source, pass === undefined ? this.renderPasses : [pass]);
  }
  private rebindNext(source: Mesh, passes: Iterable<number>): void {
    // A new VBO invalidates captured vertex handles, not compiled shaders.
    // resetDrawCache() disposes owned Effects and races task retirement.
    for (const subMesh of source.subMeshes ?? []) {
      for (const id of passes) {
        const wrapper = subMesh._getDrawWrapper(id);
        // This can run after material binding inside a native mesh draw. A
        // full reset would erase this frame's uniform bindings.
        if (wrapper) wrapper._forceRebindOnNextCall = true;
      }
    }
  }
  removeView(view: SharedOutlineView): void { this.views.delete(view); this.reconcile(); }
  diagnostics() {
    return { identityCount: this.identities.size, sourceCount: this.sources.size,
      instanceBufferBytes: this.bufferBytes, instanceUploadCount: this.uploads };
  }
  async whenReleased(): Promise<void> { await Promise.all(this.releases); }
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopWatching();
    for (const view of [...this.views]) view.dispose();
    for (const [source, record] of this.sources) this.releaseSource(source, record);
    this.meshIdentity.clear(); owners.delete(this.scene);
  }
}

/** How far a view's outline task goes with nothing outlined (`SharedOutlineView.rehearsePasses`). */
export type OutlineRehearsal = "compile" | "draw";

/** One camera/view's styles; gameplay and editor memberships cannot cross views. */
export class SharedOutlineView {
  readonly contributions = new Map<string, SharedOutlineContribution>();
  readonly scene: Scene;
  readonly key: string;
  readonly owner: SharedOutlineOwner;
  revision = 0;
  isDisposed = false;
  private preparedRevision = -1;
  private readonly styles = new Map<SharedOutlineGroup, StyleRecord>();
  private readonly maximumWidths = new Map<SharedOutlineGroup, number>();
  private occluders: readonly AbstractMesh[] | null = null;
  private readonly meshLists = new Map<SharedOutlineGroup | "strictOverSceneDepth", { revision: number; sceneRevision: number; meshes: AbstractMesh[] }>();
  /** The strict occluder list Babylon observes; rewritten only when the culled occluders change. */
  private readonly strictOccluders: AbstractMesh[] = [];
  /** This view's working list for the cull; see `cullStrictOccluders`. */
  private readonly strictOccluderScratch: AbstractMesh[] = [];
  /**
   * The strict candidates split by membership, and what that split read: the candidate list, this view's styles
   * (`revision`), the owner's identities and identity streams. Membership changes only with those, so a frame's cull
   * walks members and occluders apart without asking each candidate again; every `STRICT_SPLIT_CHECK_INTERVAL` culls
   * the split is made afresh and replaces the kept one where they differ (`healedSplits`).
   */
  private strictSplit: { candidates: readonly AbstractMesh[]; revision: number; identities: number; sources: number;
    members: AbstractMesh[]; others: AbstractMesh[] } | undefined;
  private strictCullsSinceCheck = 0;
  /** Where on the screen each group's strokes can be, as its last cull found (`strokeArea`). */
  private readonly areas: Record<SharedOutlineGroup, StrokeArea> = {
    strict: { minX: -1, maxX: 1, minY: -1, maxY: 1 }, through: { minX: -1, maxX: 1, minY: -1, maxY: 1 }, selection: { minX: -1, maxX: 1, minY: -1, maxY: 1 },
  };
  /** The last strict cull's `cullPartitionedStrictOccluders` outcome: whether a member that can show strokes, and where. */
  private readonly strictOutcome = { strokes: true, area: this.areas.strict };
  private readonly cullWork = { splitChecks: 0, healedSplits: 0, checks: 0, mismatches: 0 };
  /** Whether the last narrowed strict cull (`strictOccludersFor`) kept a member that strokes; true before the first. */
  get strictStrokesShow(): boolean { return this.strictOutcome.strokes; }
  /** A through or selection group's members in view: the list Babylon observes and the cull's working list. */
  private readonly membersInView = new Map<SharedOutlineGroup, { out: AbstractMesh[]; scratch: AbstractMesh[] }>();
  private styleUploads = 0;
  tableWidth = 1;
  tableHeight = 1;
  maximumWidth = 0;
  distanceFadeEnabled = false;
  constructor(owner: SharedOutlineOwner, key: string) { this.owner = owner; this.scene = owner.scene; this.key = key; }
  /** Whether an instance source gained or lost its identity stream; unlike membership alone, that alters the scene's own draw state. */
  get sourceRevision(): number { return this.owner.sourceRevision; }
  get active(): boolean {
    if (this.isDisposed) return false;
    for (const entry of this.contributions.values()) if (entry.targets.length > 0) return true;
    return false;
  }
  private kept: ReadonlySet<SharedOutlineGroup> = new Set();
  /**
   * The groups whose targets a graph of this view holds while nothing of them is outlined. An editor viewport keeps the
   * selection's: a graph built without them is built again, scene targets and all, by the first selection and again by
   * each one that follows an empty one. Their passes stay disabled while the group is inactive.
   */
  keepGroups(groups: readonly SharedOutlineGroup[]): void {
    if (this.isDisposed || (groups.length === this.kept.size && groups.every((group) => this.kept.has(group)))) return;
    this.kept = new Set(groups);
    this.revision++;
    if (!this.planned) this.releaseStyles();
    if (groups.length === 0) this.owner.reconcile();
  }
  get keepsGroups(): boolean { return this.kept.size > 0; }
  keepsGroup(group: SharedOutlineGroup): boolean { return this.kept.has(group); }
  /** What the outline task of each graph rehearses, and whether the current one still has to (`rehearsePasses`). */
  private rehearses: OutlineRehearsal | null = null;
  private rehearsal = false;
  private rehearsed = false;
  /**
   * Has the view's outline task compile the programs its kept groups compose with and draw them once although nothing is
   * outlined, one a frame, every group reading inactive so that nothing shows: the first selection's frame then waits
   * for neither. `compile` leaves the draws, which can hold the thread, until `draw` is asked too. So does the task of
   * each graph built after, until null.
   */
  rehearsePasses(rehearse: OutlineRehearsal | null): void {
    if (rehearse === null || this.isDisposed) { this.rehearses = null; this.rehearsal = false; return; }
    if (this.rehearses === null) this.rehearsal = true;
    if (this.rehearses !== "draw") this.rehearses = rehearse;
  }
  /** Whether a rehearsal is still to be drawn. */
  get rehearsalAsked(): boolean { return this.rehearsal && this.kept.size > 0; }
  /** Whether it may draw, and not only compile. */
  get rehearsalDraws(): boolean { return this.rehearses === "draw"; }
  /** A graph has a new outline task, whose programs draw for the first time again. */
  rehearseAgain(): void { this.rehearsal = this.rehearses !== null; }
  /** The task drew a program for a rehearsal this frame. */
  noteRehearsalDraw(): void { this.rehearsed = true; }
  /** Whether a frame drew for a rehearsal since this was last asked. */
  takeRehearsalDraw(): boolean { const { rehearsed } = this; this.rehearsed = false; return rehearsed; }
  /** The asked rehearsal was drawn, or what it stands for. */
  endRehearsal(): void { this.rehearsal = false; }
  /** Whether a graph of this view holds `group`'s targets: something of it is outlined, or the view keeps it. */
  plansGroup(group: SharedOutlineGroup): boolean { return this.planned && (this.kept.has(group) || this.groupActive(group)); }
  /** Whether a graph of this view has an outline task: something is outlined, or the view keeps a group. */
  get planned(): boolean { return !this.isDisposed && (this.kept.size > 0 || this.active); }
  /** Publish a complete host snapshot or retain the previous accepted snapshot. */
  replaceContributions(entries: ReadonlyMap<string, SharedOutlineContribution>, occluders: readonly AbstractMesh[] | null): void {
    if (this.isDisposed) throw new Error("Shared outline view is disposed.");
    // An unchanged snapshot, the common case, validates and normalizes nothing.
    const next = this.matchesContributions(entries) ? null
      : new Map([...entries].map(([key, entry]) => [key, normalizedContribution(key, entry, this.contributions.get(key))]));
    const nextOccluders = occluders ? [...new Set(occluders)] : null;
    const contributionsChanged = !!next && (next.size !== this.contributions.size || [...next].some(([key, value]) => {
      const previous = this.contributions.get(key); return !previous || !sameContribution(previous, value);
    }));
    const occludersChanged = nextOccluders === null ? this.occluders !== null : this.occluders === null ||
      !sameMeshes(nextOccluders, this.occluders);
    if (!contributionsChanged && !occludersChanged) return;
    if (next && contributionsChanged) {
      const previous = new Map(this.contributions);
      const membershipChanged = previous.size !== next.size || [...next].some(([key, value]) => {
        const before = previous.get(key); return !before || !sameTargets(before, value);
      });
      this.contributions.clear();
      for (const [key, value] of next) this.contributions.set(key, value);
      try { if (membershipChanged) this.owner.reconcile(); }
      catch (error) {
        this.contributions.clear();
        for (const [key, value] of previous) this.contributions.set(key, value);
        throw error;
      }
    }
    this.occluders = nextOccluders;
    this.revision++;
    if (!this.planned) this.releaseStyles();
  }
  /**
   * True when every entry already equals its stored, validated contribution, so normalizing the snapshot would
   * change nothing and cannot throw. False only means "not provably equal": the caller normalizes and compares.
   */
  private matchesContributions(entries: ReadonlyMap<string, SharedOutlineContribution>): boolean {
    if (entries.size !== this.contributions.size) return false;
    for (const [key, entry] of entries) {
      const stored = this.contributions.get(key);
      if (!stored || !matchesStored(stored, entry)) return false;
    }
    return true;
  }
  /** The next `prepare` writes the tables again: the identities they are indexed by changed. */
  rewriteStyles(): void { this.preparedRevision = -1; }
  /** Style data changes are independent of graph/material topology. */
  prepare(): void {
    // Only a planned prepare records its revision; every change of what is planned bumps it.
    if (this.preparedRevision === this.revision) return;
    if (!this.planned) { this.releaseStyles(); return; }
    const count = 2 ** Math.ceil(Math.log2(Math.max(16, this.owner.maximumIdentity + 1)));
    const maxSize = this.scene.getEngine().getCaps().maxTextureSize;
    // Second half stores fade metadata in the same sampler. Keeping this layout
    // fixed makes toggling fade a table update, without reallocations or defines.
    const width = Math.min(256, count, maxSize), height = 2 * Math.ceil(count / width);
    const metadataOffset = width * height * 2;
    if (height > maxSize) throw new Error("Shared outline style table exceeds texture capacity.");
    const arrays = new Map(SHARED_OUTLINE_GROUPS.map((group) => [group, new Float32Array(width * height * 4)]));
    const priority = { global: 0, component: 1, selection: 2 };
    let maximumWidth = 0;
    for (const [, entry] of [...this.contributions].sort((a, b) => priority[a[1].kind] - priority[b[1].kind] || a[0].localeCompare(b[0]))) {
      const group: SharedOutlineGroup = entry.kind === "selection" ? "selection" : entry.throughMeshes && entry.kind === "component" ? "through" : "strict";
      for (const target of entry.targets) {
        const offset = this.owner.identityForKey(target.key) * 4;
        if (entry.kind === "component") {
          arrays.get("strict")!.fill(0, offset, offset + 4);
          arrays.get("strict")!.fill(0, metadataOffset + offset, metadataOffset + offset + 4);
          arrays.get("through")!.fill(0, offset, offset + 4);
        }
        arrays.get(group)!.set([...entry.color, entry.width], offset);
        arrays.get(group)!.set(entry.distanceFade ? [1, entry.distanceFade.start, entry.distanceFade.end, entry.surfaceTint ?? 0]
          : [0, 0, 0, entry.surfaceTint ?? 0], metadataOffset + offset);
      }
      maximumWidth = Math.max(maximumWidth, entry.width);
    }
    const replacements = new Map<SharedOutlineGroup, StyleRecord>();
    try {
      // Build all replacement tables before retiring any valid prior table.
      for (const group of SHARED_OUTLINE_GROUPS) {
        const data = arrays.get(group)!;
        const record = this.styles.get(group);
        if (!record || record.data.length !== data.length) {
          const engine = this.scene.getEngine();
          const lease = beginManagedRenderAllocation(engine, data.byteLength);
          if (!lease) throw new Error("Shared outline styles exceed the Engine resource reservation.");
          let texture: RawTexture | undefined;
          try {
            texture = new RawTexture(data, width, height, Constants.TEXTUREFORMAT_RGBA, this.scene,
              false, false, Texture.NEAREST_SAMPLINGMODE, Constants.TEXTURETYPE_FLOAT);
            texture.wrapU = texture.wrapV = Texture.CLAMP_ADDRESSMODE;
            lease.commit([{ handle: texture.getInternalTexture()!, bytes: data.byteLength, category: "postprocess" }]);
            replacements.set(group, { texture, data, lease });
          } catch (error) {
            texture?.dispose();
            this.owner.trackRelease(releaseManagedRenderLeaseAfterDisposal(engine, lease));
            throw error;
          }
        }
      }
    } catch (error) {
      for (const record of replacements.values()) this.retireStyle(record);
      throw error;
    }
    for (const group of SHARED_OUTLINE_GROUPS) {
      const replacement = replacements.get(group), previous = this.styles.get(group);
      if (replacement) {
        if (previous) this.retireStyle(previous);
        this.styles.set(group, replacement); this.styleUploads++;
      } else if (previous) {
        const data = arrays.get(group)!;
        if (!sameValues(data, previous.data)) {
          previous.texture.update(data); previous.data = data; this.styleUploads++;
        }
      }
    }
    this.maximumWidth = maximumWidth;
    this.distanceFadeEnabled = false;
    const strict = arrays.get("strict")!;
    for (let offset = 0; offset < metadataOffset; offset += 4) {
      if (strict[offset + 3]! > 0 && strict[metadataOffset + offset]! > 0) {
        this.distanceFadeEnabled = true; break;
      }
    }
    this.maximumWidths.clear();
    for (const group of SHARED_OUTLINE_GROUPS) {
      const data = arrays.get(group)!;
      // Bound each group's search by its final styles, after component overrides.
      // Fade metadata occupies the second half and is not a stroke width.
      let maximumWidth = 0;
      for (let index = 3; index < metadataOffset; index += 4)
        maximumWidth = Math.max(maximumWidth, data[index]!);
      this.maximumWidths.set(group, maximumWidth);
    }
    this.tableWidth = width; this.tableHeight = height; this.preparedRevision = this.revision;
  }
  styleTexture(group: SharedOutlineGroup): RawTexture { this.prepare(); return this.styles.get(group)!.texture; }
  groupActive(group: SharedOutlineGroup): boolean {
    return this.maximumWidthForGroup(group) > 0;
  }
  maximumWidthForGroup(group: SharedOutlineGroup): number {
    this.prepare(); return this.maximumWidths.get(group) ?? 0;
  }
  /**
   * The meshes a group's mask pass draws and probes. `overSceneDepth` (the strict group only): the mask is seeded from
   * the scene's depth, which holds every occluder the colour pass wrote, so the list is the members and the occluders
   * that depth lacks (`writesSceneDepth`) as they are when the list is built; the frame's cull asks again.
   */
  meshesForGroup(group: SharedOutlineGroup, overSceneDepth = false): AbstractMesh[] {
    this.prepare();
    const key = group === "strict" && overSceneDepth ? "strictOverSceneDepth" : group;
    const previous = this.meshLists.get(key);
    if (previous?.revision === this.revision && previous.sceneRevision === this.owner.meshRevision) return previous.meshes;
    const data = this.styles.get(group)?.data;
    const fresh = key === "strictOverSceneDepth"
      ? this.meshesForGroup("strict").filter((mesh) => this.isStrictMember(mesh) || !writesSceneDepth(mesh))
      : group === "strict" ? (this.occluders ?? this.scene.meshes).filter((mesh) => !mesh.isDisposed()) :
        this.scene.meshes.filter((mesh) => !mesh.isDisposed() && (data?.[this.owner.identityFor(mesh) * 4 + 3] ?? 0) > 0);
    // Another group's or a style change leaves this membership alone. Keeping the
    // array lets readiness skip a group whose members were already probed.
    const meshes = previous && sameMeshes(previous.meshes, fresh) ? previous.meshes : fresh;
    this.meshLists.set(key, { revision: this.revision, sceneRevision: this.owner.meshRevision, meshes });
    return meshes;
  }
  /** Whether the strict group outlines `mesh`. Per-instance identities live in an instanced buffer: such sources are members. */
  private isStrictMember(mesh: AbstractMesh): boolean {
    return (this.styles.get("strict")?.data[this.owner.identityFor(mesh) * 4 + 3] ?? 0) > 0 ||
      mesh.instancedBuffers?.[SHARED_OUTLINE_ATTRIBUTE] !== undefined;
  }
  /**
   * The strict group's occluders that can affect this frame's mask for
   * `camera`; readiness keeps using the full `meshesForGroup("strict")` list.
   * `overSceneDepth`: of the occluders, only those the scene's depth lacks now.
   */
  strictOccludersFor(camera: Camera, widthPx: number, heightPx: number, overSceneDepth = false): AbstractMesh[] {
    const split = this.strictCandidates();
    const padding = Math.ceil(this.maximumWidthForGroup("strict")) + 2;
    const occludes = overSceneDepth ? lacksSceneDepth : undefined;
    const list = cullPartitionedStrictOccluders(split, camera, widthPx, heightPx, padding, this.strictOccluders,
      this.strictOccluderScratch, occludes, this.strokesStrict, this.strictOutcome);
    if (verifyingCulls) this.verifyStrictCull(list, camera, widthPx, heightPx, padding, occludes);
    return list;
  }
  private readonly isMemberStrict = (mesh: AbstractMesh) => this.isStrictMember(mesh);
  /** Whether `mesh` draws a strict identity the composition strokes from: its own style, not only an identity stream. */
  private readonly strokesStrict = (mesh: AbstractMesh) =>
    (this.styles.get("strict")?.data[this.owner.identityFor(mesh) * 4 + 3] ?? 0) > 0;
  /** The strict candidates split by membership: kept while what it read holds, checked afresh at an interval. */
  private strictCandidates(): StrictCandidates {
    const candidates = this.meshesForGroup("strict");
    const kept = this.strictSplit;
    if (kept && kept.candidates === candidates && kept.revision === this.revision &&
      kept.identities === this.owner.identityRevision && kept.sources === this.owner.sourceRevision) {
      if (++this.strictCullsSinceCheck < STRICT_SPLIT_CHECK_INTERVAL) return kept;
      this.strictCullsSinceCheck = 0;
      this.cullWork.splitChecks++;
      const fresh = partitionStrictCandidates(candidates, this.isMemberStrict);
      if (sameOrder(fresh.members, kept.members) && sameOrder(fresh.others, kept.others)) return kept;
      this.cullWork.healedSplits++;
      kept.members = fresh.members as AbstractMesh[]; kept.others = fresh.others as AbstractMesh[];
      return kept;
    }
    const fresh = partitionStrictCandidates(candidates, this.isMemberStrict, kept?.members, kept?.others);
    this.strictCullsSinceCheck = 0;
    this.strictSplit = { candidates, revision: this.revision, identities: this.owner.identityRevision,
      sources: this.owner.sourceRevision, members: fresh.members as AbstractMesh[], others: fresh.others as AbstractMesh[] };
    return this.strictSplit;
  }
  /** `verifySharedOutlineCulls`: the strict cull made the way it was before the kept split and the stroke shortcut. */
  private verifyStrictCull(list: readonly AbstractMesh[], camera: Camera, widthPx: number, heightPx: number, padding: number,
    occludes: ((mesh: AbstractMesh) => boolean) | undefined): void {
    const full = cullPartitionedStrictOccluders(partitionStrictCandidates(this.meshesForGroup("strict"), this.isMemberStrict),
      camera, widthPx, heightPx, padding, [], [], occludes);
    this.cullWork.checks++;
    const differs = this.strictOutcome.strokes ? !sameOrder(full, list) : full.some(this.strokesStrict);
    if (differs) this.cullWork.mismatches++;
  }
  /**
   * The strict cull's work: checks of the kept candidate split against a fresh one and those that replaced it
   * (`splitChecks`, `healedSplits`), and while `verifySharedOutlineCulls` is on, culls also made the full way
   * (`checks`) and those that disagreed (`mismatches`, which must stay 0).
   */
  cullDiagnostics(): { splitChecks: number; healedSplits: number; checks: number; mismatches: number } { return { ...this.cullWork }; }
  /**
   * A through or selection group's members that can show in `camera`'s view this frame, strokes included; readiness
   * keeps using the full `meshesForGroup` list.
   */
  membersFor(group: Exclude<SharedOutlineGroup, "strict">, camera: Camera, widthPx: number, heightPx: number): AbstractMesh[] {
    let lists = this.membersInView.get(group);
    if (!lists) this.membersInView.set(group, lists = { out: [], scratch: [] });
    return cullOutlineMembers(this.meshesForGroup(group), camera, widthPx, heightPx,
      Math.ceil(this.maximumWidthForGroup(group)) + 2, lists.out, lists.scratch, this.areas[group]);
  }
  /** Where on the screen (NDC) a group's strokes can be this frame: what its last cull found, or everywhere after a frame drawn without one. */
  strokeArea(group: SharedOutlineGroup): Readonly<StrokeArea> { return this.areas[group]; }
  /** A frame drawn without a cull looks for every group's strokes everywhere. */
  strokesAnywhere(): void { for (const group of SHARED_OUTLINE_GROUPS) wholeStrokeArea(this.areas[group]); }
  diagnostics() {
    return { revision: this.revision, consumerCount: this.contributions.size,
      targetCount: new Set([...this.contributions.values()].flatMap((entry) => entry.targets.map((target) => target.key))).size,
      activeGroups: this.active ? SHARED_OUTLINE_GROUPS.filter((group) => this.groupActive(group)) : [], styleUploadCount: this.styleUploads };
  }
  private retireStyle(record: StyleRecord): void {
    record.texture.dispose();
    this.owner.trackRelease(releaseManagedRenderLeaseAfterDisposal(this.scene.getEngine(), record.lease));
  }
  private releaseStyles(): void { for (const record of this.styles.values()) this.retireStyle(record); this.styles.clear(); this.maximumWidths.clear(); this.maximumWidth = 0; this.distanceFadeEnabled = false; this.preparedRevision = -1; }
  dispose(): void {
    if (this.isDisposed) return; this.isDisposed = true;
    this.contributions.clear(); this.meshLists.clear(); this.releaseStyles(); this.owner.removeView(this); this.revision++;
    // Neither list may keep the last frame's occluders, disposed ones included, reachable.
    this.strictOccluders.length = 0; this.strictOccluderScratch.length = 0; this.strictSplit = undefined;
    this.membersInView.clear();
  }
}
/** Equal lengths are the caller's; a plain loop, since these tables hold thousands of values. */
function sameValues(a: Float32Array, b: Float32Array): boolean {
  for (let index = 0; index < a.length; index++) if (a[index] !== b[index]) return false;
  return true;
}
const lacksSceneDepth = (mesh: AbstractMesh) => !writesSceneDepth(mesh);
function sameContribution(a: SharedOutlineContribution, b: SharedOutlineContribution): boolean {
  return a.kind === b.kind && a.width === b.width && !!a.throughMeshes === !!b.throughMeshes &&
    (a.surfaceTint ?? 0) === (b.surfaceTint ?? 0) &&
    a.distanceFade?.start === b.distanceFade?.start && a.distanceFade?.end === b.distanceFade?.end &&
    a.color.every((value, index) => value === b.color[index]) && sameTargets(a, b);
}
/** For each normalized (sorted) target, the index it had in the input, so an input in the same order can be compared in place. */
const inputOrders = new WeakMap<SharedOutlineContribution, readonly number[]>();
/**
 * Whether `input` equals `stored` in every field normalization validates and compares, with targets in the order
 * they arrived when `stored` was built. Same key sequence, same sort: the normalized form would match `stored`.
 */
function matchesStored(stored: SharedOutlineContribution, input: SharedOutlineContribution): boolean {
  const order = inputOrders.get(stored);
  if (!order || input.kind !== stored.kind || input.width !== stored.width || !!input.throughMeshes !== !!stored.throughMeshes ||
    !!input.distanceFade !== !!stored.distanceFade || (input.surfaceTint ?? 0) !== (stored.surfaceTint ?? 0) ||
    input.targets.length !== order.length || input.color.length !== stored.color.length) return false;
  if (input.distanceFade && (input.distanceFade.start !== stored.distanceFade!.start || input.distanceFade.end !== stored.distanceFade!.end)) return false;
  for (let index = 0; index < stored.color.length; index++) if (input.color[index] !== stored.color[index]) return false;
  for (let index = 0; index < order.length; index++) {
    const target = input.targets[order[index]!]!, before = stored.targets[index]!;
    if (target.key !== before.key || !sameMeshes(before.meshes, target.meshes)) return false;
  }
  return true;
}
/**
 * `copies` in the order `previous` (the last publish's sorted targets) has them, then the rest in input order: a
 * snapshot that gained or lost a few targets is then one sorted run and a short tail, which sorts in linear time.
 */
function likePrevious<T extends { target: SharedOutlineTarget }>(copies: readonly T[], previous: readonly SharedOutlineTarget[]): T[] {
  const places = new Map(previous.map((target, index) => [target.key, index]));
  const kept: (T | undefined)[] = new Array(previous.length).fill(undefined), rest: T[] = [];
  for (const copy of copies) {
    const place = places.get(copy.target.key);
    if (place === undefined || kept[place]) rest.push(copy);
    else kept[place] = copy;
  }
  return [...kept.filter((copy) => copy !== undefined), ...rest];
}
function normalizedContribution(key: string, input: SharedOutlineContribution, previous?: SharedOutlineContribution): SharedOutlineContribution {
  if (!key || !["global", "component", "selection"].includes(input.kind) ||
    !Number.isFinite(input.width) || input.width < 0.25 || input.width > SHARED_OUTLINE_MAX_WIDTH ||
    input.color.length !== 3 || input.color.some((value) => !Number.isFinite(value) || value < 0 || value > 1) ||
    input.targets.some((target) => !target.key))
    throw new Error("Shared outline contribution has invalid identity, color, or width (0.25–8 pixels).");
  if (input.distanceFade && (input.kind !== "global" || input.throughMeshes ||
    !Number.isFinite(input.distanceFade.start) || !Number.isFinite(input.distanceFade.end) ||
    input.distanceFade.start < 0 || !Number.isFinite(Math.fround(input.distanceFade.end)) ||
    Math.fround(input.distanceFade.end) <= Math.fround(input.distanceFade.start)))
    throw new Error("Only global outlines accept a finite increasing distance fade range.");
  if (input.surfaceTint !== undefined && (input.kind !== "global" || !(input.surfaceTint >= 0 && input.surfaceTint <= 1)))
    throw new Error("Only global outlines accept a surface tint, from 0 to 1.");
  const unsorted = input.targets.map((target, index) => ({ target: { key: target.key, meshes: [...target.meshes] }, index }));
  const copies = previous ? likePrevious(unsorted, previous.targets) : unsorted;
  copies.sort((a, b) => a.target.key.localeCompare(b.target.key));
  const normalized: SharedOutlineContribution = { ...input, distanceFade: input.distanceFade ? { ...input.distanceFade } : undefined,
    color: [...input.color], targets: copies.map((copy) => copy.target) };
  inputOrders.set(normalized, copies.map((copy) => copy.index));
  return normalized;
}
function sameTargets(a: SharedOutlineContribution, b: SharedOutlineContribution): boolean {
  return a.targets.length === b.targets.length &&
    a.targets.every((target, index) => target.key === b.targets[index]!.key && sameMeshes(target.meshes, b.targets[index]!.meshes));
}
/** The same meshes in the same order. */
function sameOrder(a: readonly AbstractMesh[], b: readonly AbstractMesh[]): boolean {
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index++) if (a[index] !== b[index]) return false;
  return true;
}
/** Equal length and membership: in the same order, the common case, without a Set, which keeps any other order linear. */
function sameMeshes(a: readonly AbstractMesh[], b: readonly AbstractMesh[]): boolean {
  if (a.length !== b.length) return false;
  if (sameOrder(a, b)) return true;
  const members = new Set(b);
  return a.every((mesh) => members.has(mesh));
}
