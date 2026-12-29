import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { CascadedShadowGenerator } from "@babylonjs/core/Lights/Shadows/cascadedShadowGenerator";
import type { ShadowGenerator } from "@babylonjs/core/Lights/Shadows/shadowGenerator";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import type { IShadowLight } from "@babylonjs/core/Lights/shadowLight";
import { SpotLight } from "@babylonjs/core/Lights/spotLight";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import type { Material } from "@babylonjs/core/Materials/material";
import { Matrix, type Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Geometry } from "@babylonjs/core/Meshes/geometry";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Scene } from "@babylonjs/core/scene";
import { AtlasCascadedShadowGenerator, AtlasShadowGenerator, shadowTileSize, type CascadeArea } from "./shadow-atlas";
import { isShadowDistanceCulled } from "./shadow-caster-list";
import { cascadeReach, noteCascadeView } from "./shadow-caster-reach";
import { castsIntoCascade } from "./shadow-caster-size";
import {
  canCacheShadowMaterial, canCacheShadowMaterialFor, canCacheShadowMesh, cutsShadowInPlace, isStaticShadowCutout, writeCutoutShadowState,
} from "./shadow-material-policy";
import { hasRevisionTrackedCableGeometry } from "./cable-mesh";
import { hasRevisionTrackedDynamicMesh } from "./dynamic-runtime-mesh";
import { hasRevisionTrackedLandscapeGeometry } from "./landscape-mesh";
import { geometryRevision, hasOwnerNotifiedGeometry, unwatchGeometry, watchGeometry } from "./geometry-revision";
import { activeMeshLatticeBinding, type LatticeBinding } from "./lattice-deformer-binding";
import { isAutoLodMaster, peekAutoLodLevel } from "./model-lod";
import { geometryBufferLayout, journalFollows, openRenderChangeReader, RenderChange, verifiesRenderChangeJournal, type RenderChangeReader } from "./render-change-journal";
import { framePoses, heldWorldMatrix, type FramePoses } from "./settled-poses";
import { shadowMapChanges, type ShadowChangeRegion } from "./shadow-change-journal";
import { ShadowTileChanges } from "./shadow-tile-changes";
import { WORLD_BOUNDS_LENGTH } from "./world-bounds";
import {
  boundsWithinShadowRange, casterWithinShadowRange, deformsWithinBounds, hasDeformingShadowBounds, posesWithinBounds, spotShadowCone, type ShadowCone,
} from "./shadow-mesh-policy";

/** Reused scalar/object snapshot; unchanged frames allocate no signature arrays. */
class Snapshot {
  private readonly values: unknown[] = [];
  private cursor = 0;
  changed = false;
  /** The index of the first value that changed, or -1. */
  first = -1;
  begin(): void {
    this.cursor = 0;
    this.changed = false;
    this.first = -1;
  }
  value(value: unknown): void {
    if (!Object.is(this.values[this.cursor], value) && !this.changed) {
      this.changed = true;
      this.first = this.cursor;
    }
    this.values[this.cursor++] = value;
  }
  /** Replaces one value of the last read, as a read that found only it changed would have left it. */
  rewrite(index: number, value: unknown): void {
    this.values[index] = value;
  }
  end(): void {
    if (this.values.length !== this.cursor && !this.changed) {
      this.changed = true;
      this.first = Math.min(this.values.length, this.cursor);
    }
    this.values.length = this.cursor;
  }
}

/** What each value of a caster's own snapshot is (`ShadowMapRefresh.walkCaster`), to name what a journal walk missed. */
const CASTER_VALUES = [
  "transform", "enabled", "isVisible", "visibility", "shadowDistance", "source", "material", "materialState", "safeMaterial", "safeMesh",
  "cage", "cageRevision",
];

/**
 * After each journal walk, one caster in this many is walked in full, in turn: a change the journal missed is found
 * within that many frames and counted (`ShadowJournalDiagnostics.heals`), never kept for good. The first one found has
 * the whole full walk follow at once. (Every caster in one frame in this many, as before, was a stutter twice a second
 * in a Scene of thousands: the walk, and each stage reading every caster again behind it.)
 */
export const FULL_WALK_INTERVAL = 32;

/** At most this many names of missed kinds are kept (`ShadowJournalDiagnostics.missedKinds`). */
const MAX_MISSED_KINDS = 8;

/** Entries the change log keeps; a stage further behind reads every caster. */
const MAX_CHANGE_LOG = 1 << 14;

/** Every cascade's bit: a cascaded map has at most four. */
const ALL_CASCADES = 0xf;

/** How the caster walks went, counted since the refresh was made (`ShadowMapRefresh.journalDiagnostics`). */
export interface ShadowJournalDiagnostics {
  /** Journal walks: one per caster walk. */
  walks: number;
  /** Casters those walks held, summed: what the full scan would have walked. */
  casters: number;
  /** Casters those walks walked in full (`walkCaster`), summed. */
  visited: number;
  /** Casters whose only change those walks found was their world matrix, which they read alone (`moveCaster`), summed. */
  moved: number;
  /** Source meshes and Materials those walks polled (once each per walk), summed. */
  polledSources: number;
  polledMaterials: number;
  /** Source polls that found a change (their casters walked in full), summed. */
  sourceChanges: number;
  /** Reads of a Material's part of `canCacheShadowMaterial` (at most two per Material and walk), summed. */
  cacheChecks: number;
  /** Reads of which of a geometry's buffers are updatable (only after its buffers were replaced), summed. */
  bufferChecks: number;
  /** Casters a local map's refresh visited from the changed set (`applyLocal`), and full scans of all casters it ran. */
  localVisited: number;
  localScans: number;
  /** Cascaded map refreshes whose view or settings had changed: their caster bookkeeping was left out (`trackCascades`). */
  cascadeSkips: number;
  /** Casters `ShadowCasterList.prepare` read again from the changed set, and its full reads of all casters. */
  prepared: number;
  prepareScans: number;
  /** Full walks run after a journal walk: every `FULL_WALK_INTERVAL`th one, or each while verifying. */
  fullWalks: number;
  /** Casters a periodic full walk found changed after the journal walk: a missed change, healed. */
  heals: number;
  /** The same, found while verifying (`verifyRenderChangeJournal`): every frame is checked. */
  mismatches: number;
  /** The first distinct kinds of state missed (a caster snapshot value, `flags` or `lodLevel`). */
  missedKinds: string[];
}

/** Cascade transform matrices (4 x 16) of a cascaded map's last actual pass. */
type DrawnFit = { matrices: Float64Array; valid: boolean };

type Caster = {
  readonly mesh: AbstractMesh;
  /**
   * The mesh whose geometry, parts and Material it draws, as its last walk found it: itself, or an instance's source
   * (which an instance pool can reassign).
   */
  source: AbstractMesh;
  readonly instance: boolean;
  /**
   * Whether the change journal hears its visibility, enabled and Material writes (`journalFollows`): one whose class
   * redefines them is walked every frame.
   */
  readonly followed: boolean;
  snapshot: Snapshot;
  /** What its last walk read of what it shares, and of what a journal walk polls for it each frame. */
  sourceShared: SourceState | null;
  materialShared: MaterialState | null;
  billboard: number;
  infinite: boolean;
  autoLod: boolean;
  /**
   * An instance's own active lattice cage and its revision (`LatticeBinding.revision`), as its last walk found them:
   * compared every walk. A mesh's own cage is its source's, which the source's poll follows (`SourceState.cage`).
   */
  cage: LatticeBinding | null;
  cageRevision: number;
  /** Visible with automatic levels of detail: the level the camera draws is read every walk (`level`). */
  lod: boolean;
  /** The level it drew when last read (`readLevel`): 0 is its full detail. */
  level: number;
  /**
   * The walk that found it among the casters, the walk that must walk it, and the walk that found only its world
   * matrix changed (`moveCaster`).
   */
  seen: number;
  dirty: number;
  moved: number;
  /** The change epoch it was last listed in (`logChange`), and whether it left the casters. */
  logged: number;
  removed: boolean;
  /** The local refresh that last read it (`applyLocal`). */
  visit: number;
  geometry: Geometry | null;
  world: Matrix | null;
  pendingWorld: Matrix | null;
  worldFlag: number;
  worldValue: Matrix;
  transformRevision: number;
  /** Bumped whenever this caster's shadow-relevant state changes. */
  revision: number;
  /** Its revision when anything but its world matrix last changed: what it draws, wherever it stands. */
  drawRevision: number;
  /** Its mesh and Material draw what its static geometry holds, so a tracked state change is the only way its shadow changes. */
  safe: boolean;
  /**
   * Its Material is a static cutout (`isStaticShadowCutout`): when `safe`, its shadow is still cut by its Material's
   * own depth variant, never the plain depth of its geometry (`RetainedShadowCasters` leaves it to Babylon's path).
   */
  cutout: boolean;
  /** Visible content whose shadow can change without a tracked state change: shown, and not `safe`. */
  unsafe: boolean;
  /** Its geometry draws within its bounds (twice its radius when it deforms): `safeMesh`, its thin instances aside. */
  bounded: boolean;
  /** As the walk found it: enabled and visible, so a map layer may list it (`ShadowCasterList.prepare`). */
  shown: boolean;
  /** It is `safe`, and its bounding info holds what it draws as it is (`hasDeformingShadowBounds` is false): `bounds` may stand for it. */
  rigid: boolean;
  /** Its world bounds as `ShadowCasterList.prepare` last read them (`worldBounds`); null where the mesh is to be asked. */
  bounds: Float64Array | null;
};

/**
 * What casters share, read once per walk however many of them share it: a revision that moves with any value the walk
 * follows there (never one another record held), and the walk that last read it.
 */
type Shared = {
  snapshot: Snapshot; revision: number; walk: number;
  /** The walk whose poll found it changed (its casters are walked then), and the last walk a caster used it. */
  changed: number; used: number;
};

/** A source mesh's part of its casters' state: its own, and each instance's. */
type SourceState = {
  /** As `Shared`: a revision no other record held, moved by any change of what its read compares. */
  revision: number; walk: number; changed: number; used: number;
  /** Whether it was read yet: the first read is a change. */
  read: boolean;
  /** What its last read found, compared field by field (`ShadowMapRefresh.sourceState`). */
  geometry: Geometry | null;
  watchRevision: number | undefined;
  sideOrientation: number | undefined;
  /** Its active lattice cage and the cage's revision (`LatticeBinding.revision`): its deformation, beside its own matrix. */
  cage: LatticeBinding | undefined;
  cageRevision: number;
  skeleton: unknown;
  morphTargetManager: unknown;
  /** Its thin-instance count, or -1 without thin instances; then its buffers and its user buffers in key order. */
  thinCount: number;
  thinMatrix: unknown;
  thinPrevious: unknown;
  readonly thinUser: unknown[];
  parts: unknown;
  /** Each part, and its five ranges and Material index. */
  readonly partObjects: unknown[];
  readonly partNumbers: number[];
  /** Its geometry is static and it has no render hook: a caster's `safeMesh`, what the caster itself decides aside. */
  rigid: boolean;
  levels: boolean;
  thin: boolean;
  /** `canCacheShadowMaterial(material, source)`. */
  material: Material;
  safeMaterial: boolean;
};

/** A Material's record: its depth and culling read, and its part of `canCacheShadowMaterial` for the walk. */
type MaterialState = Shared & {
  /** The walk `opaque` and `vertexAlpha` were found in: `canCacheShadowMaterialFor`, without and with vertex alpha. */
  gateWalk: number;
  opaque: boolean | undefined;
  vertexAlpha: boolean | undefined;
};

/** Which of a geometry's buffers can be rewritten in place, as found at its buffer layout `layout`. */
type GeometryState = { layout: number; indices: boolean; vertices: boolean; verticesBesidesPose: boolean };

/**
 * A local map's caster: the revision and drawn level the map last saw of it (`ShadowMapRefresh.applyLocal`), and the
 * read of every caster that last found it in range (`scanLocal`). Updated in place: a frame allocates none.
 */
type LocalMember = { revision: number; level: number | undefined; scan: number };

/**
 * A local map's kept casters (`ShadowMapRefresh.applyLocal`): those in its range, those of them read every frame
 * (`live`: unsafe, or with automatic levels of detail), the change log position read up to, and whether they follow
 * the map (false until a read of every caster, and after a refresh that was not a local one).
 */
type LocalRange = { cursor: number; members: Map<Caster, LocalMember>; live: Set<Caster>; valid: boolean };

/** A caster as a map last saw it: what it drew and where (`ShadowMapRefresh.note`), plus cached cascade reach mask. */
type SeenCaster = { revision: number; level: number | undefined; stamp: number; bounded: boolean; exact: boolean; reach: number; readonly box: Float64Array };

/**
 * Whether a world sphere may touch the light-space rectangle of one cascade (its transform matrix, with the world
 * scales of its x and y axes at `2 * cascade` of `scales`). The sphere is where `worldBounds` keeps it, at 6 to 9: every
 * caster is asked for every cascade, and numbers passed one by one would each be allocated. Depth is ignored: casters toward the light are clamped
 * into the map.
 */
function reachesCascadeRectangle(
  m: ArrayLike<number>,
  scales: Float64Array,
  cascade: number,
  sphere: ArrayLike<number>,
): boolean {
  const centerX = sphere[6]!, centerY = sphere[7]!, centerZ = sphere[8]!, radius = sphere[9]!;
  const x = centerX * m[0]! + centerY * m[4]! + centerZ * m[8]! + m[12]!;
  const y = centerX * m[1]! + centerY * m[5]! + centerZ * m[9]! + m[13]!;
  // Negated so a non-finite value stays inside, never wrongly outside.
  return !(Math.abs(x) > 1 + radius * scales[2 * cascade]! || Math.abs(y) > 1 + radius * scales[2 * cascade + 1]!);
}

/**
 * Whether a world sphere may touch the light-space rectangle of any cascade
 * (given as transform matrices with the world scale of their x and y axes).
 */
function reachesCascade(
  matrices: readonly ArrayLike<number>[],
  scales: Float64Array,
  sphere: ArrayLike<number>,
): boolean {
  for (let cascade = 0; cascade < matrices.length; cascade++)
    if (reachesCascadeRectangle(matrices[cascade]!, scales, cascade, sphere)) return true;
  return false;
}

/**
 * The cascades (a bit each) a caster's bounding sphere reaches and that draw it: the first whatever its size, a later
 * one when it is not too small for its texels (`castsIntoCascade`, the caster list's own test). Run per caster and
 * cascade each frame, so it allocates nothing.
 */
function cascadesDrawnInto(
  matrices: readonly ArrayLike<number>[],
  scales: Float64Array,
  sphere: ArrayLike<number>,
  sizes: readonly number[],
  minTexels: number,
): number {
  const radius = sphere[9]!;
  let reached = 0;
  for (let cascade = 0; cascade < matrices.length; cascade++)
    if (reachesCascadeRectangle(matrices[cascade]!, scales, cascade, sphere) &&
      // The cascade's axis scales are those `castsIntoCascade` takes the larger of (`cascadeTexelScale`).
      (!minTexels || cascade === 0 || castsIntoCascade(Math.max(scales[2 * cascade]!, scales[2 * cascade + 1]!), radius, sizes[cascade]!, minTexels)))
      reached |= 1 << cascade;
  return reached;
}

/** Whether two caster boxes (`ShadowMapRefresh.casterBox`) hold the same six values. */
function sameBox(a: Float64Array, b: Float64Array): boolean {
  for (let index = 0; index < 6; index++) if (a[index] !== b[index]) return false;
  return true;
}

/** The level of detail the camera draws of a caster with automatic ones, as the last walk read it; undefined for any other. */
const drawnLevel = (record: Caster): number | undefined => record.lod ? record.level : undefined;

/** What the walk found of a caster beside its snapshot, as bits. */
const casterFlags = (record: Caster): number =>
  +record.shown | (+record.safe << 1) | (+record.unsafe << 2) | (+record.bounded << 3) | (+record.rigid << 4);

/** Seen-caster entries kept for reuse (`ShadowMapRefresh.releaseSeen`); more are left to the collector. */
const MAX_SPARE_SEEN = 4096;

/**
 * Per-map invalidation for shadow maps with static opaque content. A local map
 * tracks only casters within its light's range: elsewhere a caster cannot
 * reach the map, whose depth range ends at that range. A cascaded sun map
 * tracks the camera, the light and its own cascade settings, and only the
 * casters that can reach a cascade's light-space rectangle. A single-map sun
 * (custom projection) is always drawn.
 */
export class ShadowMapRefresh {
  private readonly casters = new Map<AbstractMesh, Caster>();
  /** Per source mesh, Material and geometry a caster of the last walk used (`Shared`). */
  private readonly sources = new Map<AbstractMesh, SourceState>();
  private readonly materials = new Map<Material, MaterialState>();
  private readonly geometries = new WeakMap<Geometry, GeometryState>();
  private walk = 0;
  /** The casters of the walk running, in the order the controller lists them. */
  private readonly order: Caster[] = [];
  /** The Scene's change journal, as this refresh reads it (`render-change-journal.ts`). */
  private reader: RenderChangeReader | null = null;
  private readerScene: Scene | null = null;
  /** The Scene's default Material the last walk gave a caster without one; a replacement walks every caster. */
  private defaultMaterial: Material | null = null;
  /** Whose turn it is to be walked in full (`checkShare`), and whether a stage asked for the whole full walk (`noteStale`). */
  private turn = 0;
  private stale = false;
  /** A full walk is running: kept answers (which buffers are updatable) are read again and compared. */
  private uncached = false;
  /** Kept answers a full walk found stale. */
  private staleCaches = 0;
  /** The change epoch: one per journal walk (`logChange`). */
  private epoch = 0;
  /**
   * Each caster a walk found changed, moved, new or removed, once per epoch, oldest first: what the later stages read
   * instead of every caster (`forEachChangeSince`). `logBase` is the absolute position of its first entry.
   */
  private readonly changeLog: Caster[] = [];
  private logBase = 0;
  /** Whether this frame's walk ran the full path too, and so the stages check what they keep (`stageCheck`). */
  private check: "verify" | "heal" | null = null;
  /** Per local map, its casters as kept (`applyLocal`). */
  private readonly localRanges = new WeakMap<RenderTargetTexture, LocalRange>();
  /** Scratch for `applyLocal`: the casters it reads, marked with `localVisit`. */
  private readonly localVisits: Caster[] = [];
  private localVisitCount = 0;
  private localVisit = 0;
  private readonly checkBox = new Float64Array(6);
  /** Where the cascades' tests read a caster's bounds that no record holds, laid out as `worldBounds` gives them: numbers passed one by one would each be allocated. */
  private readonly askedBounds = new Float64Array(WORLD_BOUNDS_LENGTH);
  /** Per cascaded map whose last refresh skipped its casters, the change log's end then (`trackCascades`). */
  private readonly cascadeSkipped = new WeakMap<RenderTargetTexture, number>();
  /** The cascaded refresh running found nothing changed since the frames it skipped. */
  private cascadeQuiet = false;
  /**
   * The cascades (a bit each) the cascaded refresh running must redraw: those whose casters changed, entered or left,
   * or change on their own, and every one when the camera, fit, light or settings changed (`trackCascades`).
   */
  private cascadeChanges = ALL_CASCADES;
  /**
   * The cascades (a bit each) in which nothing changed but casters that change on their own without leaving their
   * bounds (`cutsShadowInPlace`): a redraw of one keeps to them.
   */
  private cascadesInPlace = 0;
  /** What changed before the casters of the cascaded refresh running (its view, light or settings), so everywhere. */
  private cascadesEverywhere = true;
  /** Which part of each tile of the map being refreshed its changed casters cover. */
  private readonly tileChanges = new ShadowTileChanges();
  /** Per tile to redraw of that map, the part to redraw, null for all of it. */
  private readonly tileAreas: (CascadeArea | null)[] = [];
  /** Per cascaded map, each cascade's casters as it last read them (`trackCascades`). */
  private readonly cascadeCasters = new WeakMap<RenderTargetTexture, Snapshot[]>();
  private readonly stats: ShadowJournalDiagnostics = {
    walks: 0, casters: 0, visited: 0, moved: 0, polledSources: 0, polledMaterials: 0, sourceChanges: 0, cacheChecks: 0,
    bufferChecks: 0, localVisited: 0, localScans: 0, cascadeSkips: 0, prepared: 0, prepareScans: 0, fullWalks: 0, heals: 0,
    mismatches: 0, missedKinds: [],
  };
  private sharedRevision = 0;
  /**
   * The last revision given to a caster. One count for them all, so a caster that left and came back (a translucent
   * Material for a while) never has a revision its earlier record had: `RetainedShadowCasters` keeps draws by it.
   */
  private casterRevision = 0;
  /** Scratch for the cascaded map being applied: transform matrices, then x/y axis scales per cascade. */
  private readonly cascadeMatrices: ArrayLike<number>[] = [];
  private readonly cascadeScales = new Float64Array(8);
  /** Scratch for the cascaded map being applied: each cascade's tile edge in texels. */
  private readonly cascadeSizes: number[] = [];
  private readonly drawnFits = new WeakMap<RenderTargetTexture, DrawnFit>();
  private readonly maps = new WeakMap<ShadowGenerator, Snapshot>();
  /** Per map, its casters as last applied, for the change journal's regions (`shadowMapChanges`). */
  private readonly seen = new WeakMap<RenderTargetTexture, Map<AbstractMesh, SeenCaster>>();
  private stamp = 0;
  private readonly box = new Float64Array(6);
  private readonly sceneState = new Snapshot();
  private revision = 0;
  private continuous = false;
  /**
   * The casters in the order of `casters`, listed again only after one was added or removed (`listCasters`): the
   * per-frame reads of every caster iterate it without allocating an iterator entry each.
   */
  private readonly casterList: Caster[] = [];
  private casterListValid = false;
  /** Seen-caster entries the maps dropped, reused by `note` (`releaseSeen`). */
  private readonly spareSeen: SeenCaster[] = [];
  /** The read of every caster `scanLocal` runs: the members it did not find in range leave. */
  private localScan = 0;
  /**
   * From the frame's `ShadowCasterList.prepare` (`boundsRead`) to the end of that Scene render: each `rigid` caster's
   * `bounds` are its bounding info's world values, which the maps' refreshes then read instead.
   */
  private boundsCurrent = false;
  /** Whether the reader `readerFor` returned was opened by that call. */
  private readerFresh = false;
  /**
   * Per-call state of the callbacks below, which are made once so that the frame's walk, refreshes and sweeps allocate
   * no closure: the Scene of the walk's source polls, `collect`'s mode and count, the map `apply` refreshes, what
   * `applyLocal` found of its live casters, and the region a sweep adds to.
   */
  private pollScene: Scene | null = null;
  /** While `collect` lists the casters: what the frame's mesh loop left of their world matrices (`framePoses`). */
  private posed: FramePoses | null = null;
  private collectWalk = 0;
  private collectEverything = false;
  private collectKept = 0;
  private collected = 0;
  private refreshTarget: RenderTargetTexture | null = null;
  private refreshState: Snapshot | null = null;
  private refreshRateWanted = 0;
  private refreshContinuous = false;
  private liveUnsafe = false;
  private sweepRegion: ShadowChangeRegion | null = null;
  private readonly pollMaterial = (shared: MaterialState, material: Material): void => {
    const revision = shared.revision;
    this.materialState(material, this.walk);
    if (shared.revision !== revision) shared.changed = this.walk;
  };
  private readonly pollSourceEntry = (shared: SourceState, source: AbstractMesh): void => {
    this.pollSource(this.pollScene!, source, shared, this.walk);
  };
  private readonly markDirty = (node: unknown): void => {
    const record = this.casters.get(node as AbstractMesh);
    if (record) record.dirty = this.walk;
  };
  private readonly collectMesh = (mesh: AbstractMesh): void => {
    if (this.collectOne(mesh, this.collectWalk, this.collectEverything)) this.collectKept++;
  };
  private readonly refreshMap = (): void => {
    const map = this.refreshTarget!;
    const rate = this.refreshRateWanted;
    if (map.refreshRate !== rate) map.refreshRate = rate;
    else if (!this.refreshContinuous && this.refreshState!.changed) map.resetRefreshCounter();
  };
  private readonly queueVisit = (record: Caster): void => {
    if (record.visit === this.localVisit) return;
    record.visit = this.localVisit;
    this.localVisits[this.localVisitCount++] = record;
  };
  private readonly noteLiveUnsafe = (record: Caster): void => {
    if (record.unsafe) this.liveUnsafe = true;
  };
  private readonly sweepEntry = (entry: SeenCaster, mesh: AbstractMesh, seen: Map<AbstractMesh, SeenCaster>): void => {
    if (entry.stamp === this.stamp) return;
    this.addSeen(entry, this.sweepRegion!);
    seen.delete(mesh);
    this.releaseSeen(entry);
  };
  private readonly releaseSeen = (entry: SeenCaster): void => {
    if (this.spareSeen.length < MAX_SPARE_SEEN) this.spareSeen.push(entry);
  };
  private readonly dropStaleMember = (member: LocalMember, record: Caster, members: Map<Caster, LocalMember>): void => {
    if (member.scan !== this.localScan) members.delete(record);
  };

  private readonly casterChanged: ((mesh: AbstractMesh) => void) | undefined;

  /** `casterChanged` hears of each caster whose shadow-relevant state a walk found changed. */
  constructor(casterChanged?: (mesh: AbstractMesh) => void) {
    this.casterChanged = casterChanged;
  }

  /**
   * What the last walk found of a caster: a revision that moves with anything its shadow depends on, and whether its
   * mesh and Material draw what its static geometry holds (`safe`), shown or hidden. Undefined before its first walk.
   */
  casterState(mesh: AbstractMesh): {
    readonly revision: number; readonly drawRevision: number; readonly safe: boolean; readonly cutout: boolean; readonly shown: boolean;
    readonly world: Matrix | null; readonly rigid: boolean; readonly level: number; bounds: Float64Array | null;
  } | undefined {
    return this.casters.get(mesh);
  }

  /** Whether each caster's `bounds` are its bounding info's now: set once the caster list has read them, until the Scene's render ends. */
  boundsRead(current: boolean): void {
    this.boundsCurrent = current;
  }

  /**
   * The part of a walk that cannot wait for a map: it releases removed casters
   * so they are not retained. Snapshots of the others stay, so a later walk
   * reports only what changed in between.
   */
  dropRemovedCasters(meshes: ReadonlySet<AbstractMesh>, walks = false): void {
    // Its removals list again even for a caster this epoch listed already: a stage may have read past that entry.
    this.epoch++;
    // Removed casters leave each map's in-range list, which refreshes that map.
    for (const [mesh, record] of this.casters) {
      if (meshes.has(mesh)) continue;
      if (record.geometry) unwatchGeometry(record.geometry);
      this.casters.delete(mesh);
      this.casterListValid = false;
      record.removed = true;
      this.logChange(record);
    }
    if (walks) return;
    // A walk drops the sources and Materials its casters left; without one, a disposed source or a Material no caster
    // holds is not kept.
    for (const source of this.sources.keys()) if (source.isDisposed()) this.sources.delete(source);
    // Only walks add Materials, so the first call after one sweeps them.
    if (!this.reader) return;
    const held = new Set<MaterialState>();
    for (const record of this.casters.values()) if (record.materialShared) held.add(record.materialShared);
    for (const [material, shared] of this.materials) if (!held.has(shared)) this.materials.delete(material);
    // Nothing drains the journal until a walk: it stops recording, and the next walk reads every caster.
    this.reader.dispose();
    this.reader = this.readerScene = null;
  }

  private logChange(record: Caster): void {
    if (record.logged === this.epoch) return;
    record.logged = this.epoch;
    const log = this.changeLog;
    log.push(record);
    if (log.length > MAX_CHANGE_LOG) {
      const drop = log.length - (MAX_CHANGE_LOG >> 1);
      log.splice(0, drop);
      this.logBase += drop;
    }
  }

  /** The change log's end: pass it to `forEachChangeSince` to read what changes after it. */
  changeCursor(): number {
    return this.logBase + this.changeLog.length;
  }

  /**
   * Visits each caster a walk found changed, moved, new or removed since `cursor` (a `changeCursor` reading), possibly
   * more than once, with what the walk holds of it (undefined once it left). False, visiting none, when the log no longer
   * holds them all: the caller reads every caster.
   */
  forEachChangeSince(cursor: number, visit: (mesh: AbstractMesh, removed: boolean, state: Caster | undefined) => void): boolean {
    if (cursor < this.logBase) return false;
    const log = this.changeLog;
    for (let at = cursor - this.logBase; at < log.length; at++) {
      const record = log[at]!;
      visit(record.mesh, record.removed, record.removed ? undefined : record);
    }
    return true;
  }

  private forEachChangedRecordSince(cursor: number, visit: (record: Caster) => void): boolean {
    if (cursor < this.logBase) return false;
    const log = this.changeLog;
    for (let at = cursor - this.logBase; at < log.length; at++) visit(log[at]!);
    return true;
  }

  /**
   * Whether this frame's caster walk also ran the full path: then each later stage reads every caster as well, and
   * counts what it kept that the full read disagrees with (`noteStageMiss`); "verify" while verifying, "heal" once a
   * rotating check found a change nothing named. Null otherwise.
   */
  stageCheck(): "verify" | "heal" | null {
    return this.check;
  }

  /** Counts a stage's kept answers the full read disagreed with (`stageCheck`), under `kind`. */
  noteStageMiss(kind: string, count = 1): void {
    if (!count || !this.check) return;
    if (this.check === "verify") this.stats.mismatches += count;
    else this.stats.heals += count;
    this.noteMissed(kind);
  }

  /**
   * Counts answers a stage's own rotating check found changed with nothing having named them, under `kind`: the next
   * walk is followed by the full one, and each stage reads every caster again.
   */
  noteStale(kind: string, count: number): void {
    if (!count) return;
    this.stale = true;
    this.stats.heals += count;
    this.noteMissed(kind);
  }

  /** Counts a stage's work (`ShadowJournalDiagnostics`). */
  noteStage(counter: "localVisited" | "localScans" | "cascadeSkips" | "prepared" | "prepareScans", count = 1): void {
    this.stats[counter] += count;
  }

  /** How the caster walks went (`ShadowJournalDiagnostics`); a copy. */
  journalDiagnostics(): ShadowJournalDiagnostics {
    return { ...this.stats, missedKinds: [...this.stats.missedKinds] };
  }

  /**
   * The frame's caster walk. It walks (`walkCaster`, the one reading of what a caster's shadow depends on) only the
   * casters something may have changed since their last walk, as the Scene's change journal and a few polls tell:
   * - its world matrix: every caster is asked for it (`computeWorldMatrix`), because Babylon recomputes a child of a
   *   moved ancestor only when asked (a frame's mesh loop has just asked the shown ones, `framePoses`), and its matrix object or `updateFlag` is compared (a frozen matrix an owner
   *   rewrites in place has no other write point);
   * - enabled, visibility and Material writes, its own or an ancestor's: the journal (`render-change-journal.ts`);
   * - billboard mode, infinite distance, an instance's lattice cage and the automatic-LOD masters: read per caster,
   *   each one field or lookup, none with a write point;
   * - what it shares: each distinct source mesh and Material in use is polled once (`sourceState`, `materialState`),
   *   since parts, thin-instance buffers, levels of detail, render observers, buffer updatability and Material depth,
   *   culling and transparency state have no write point; a change walks every caster using it;
   * - a new caster, a replaced default Material, or a journal this reader fell behind on: every caster.
   * A rotating share of the casters is then walked in full (`checkShare`). Where that, or a stage's own check, found a
   * change nothing named, and after each walk while verifying (`verifyRenderChangeJournal`), the full walk follows and
   * counts what it still found changed (`journalDiagnostics`).
   */
  syncCasters(scene: Scene, meshes: ReadonlySet<AbstractMesh>): void {
    this.boundsCurrent = false;
    this.epoch++;
    this.walkCasters(scene, meshes, true);
    const verifying = verifiesRenderChangeJournal();
    this.check = null;
    const found = verifying ? 0 : this.checkShare(scene);
    this.stats.heals += found;
    if (verifying || found || this.stale) {
      this.check = verifying ? "verify" : "heal";
      this.stale = false;
      this.stats.fullWalks++;
      const missed = this.walkCasters(scene, meshes, false);
      if (verifying) this.stats.mismatches += missed;
      else this.stats.heals += missed;
    }
    this.syncScene(scene);
  }

  /**
   * Walks the casters whose turn it is in full; how many were changed with nothing having named them. Its reads are not
   * the walk's, so the walk's counts leave them out.
   */
  private checkShare(scene: Scene): number {
    const order = this.order, turn = this.turn = (this.turn + 1) % FULL_WALK_INTERVAL;
    // The journal walk just before walked every caster.
    if (turn >= order.length || this.readerFresh) return 0;
    const { cacheChecks, bufferChecks } = this.stats;
    const walk = ++this.walk, stale = this.staleCaches;
    let missed = 0;
    this.uncached = true;
    for (let index = turn; index < order.length; index += FULL_WALK_INTERVAL) if (this.misses(scene, order[index]!, walk)) missed++;
    this.uncached = false;
    this.stats.cacheChecks = cacheChecks;
    this.stats.bufferChecks = bufferChecks;
    return missed + this.staleCaches - stale;
  }

  /** Walks a caster the journal walk left as it was, or just walked, in full: whether that found a change, which it names and logs. */
  private misses(scene: Scene, record: Caster, walk: number): boolean {
    const revision = record.revision, level = drawnLevel(record);
    const flags = casterFlags(record);
    const first = this.walkCaster(scene, record, walk);
    let kind: string | null = null;
    if (record.revision !== revision) kind = CASTER_VALUES[first] ?? "transform";
    else if (flags !== casterFlags(record)) kind = "flags";
    else if (level !== drawnLevel(record)) kind = "lodLevel";
    if (!kind) return false;
    this.noteMissed(kind);
    this.logChange(record);
    return true;
  }

  /** The Scene's change journal reader; `readerFresh` says whether this call opened it. */
  private readerFor(scene: Scene): RenderChangeReader {
    this.readerFresh = false;
    if (this.reader && this.readerScene === scene) return this.reader;
    this.readerFresh = true;
    this.reader?.dispose();
    // Not transforms or geometry: asking every caster for its world matrix, and polling each source, already finds them.
    this.reader = openRenderChangeReader(scene, RenderChange.Visibility | RenderChange.Enabled | RenderChange.Material | RenderChange.Other | RenderChange.Style);
    this.readerScene = scene;
    return this.reader;
  }

  private noteMissed(kind: string): void {
    const kinds = this.stats.missedKinds;
    if (kinds.length < MAX_MISSED_KINDS && !kinds.includes(kind)) kinds.push(kind);
  }

  /**
   * One walk over `meshes`: a journal walk (`journal`) walks the casters something may have changed, a full walk every
   * caster. A full walk returns how many casters it found changed: after a journal walk of the same frame, each is one
   * that walk missed.
   */
  private walkCasters(scene: Scene, meshes: ReadonlySet<AbstractMesh>, journal: boolean): number {
    const walk = ++this.walk;
    this.uncached = !journal;
    const stale = this.staleCaches;
    const stats = this.stats;
    let everything = !journal;
    if (journal) {
      const reader = this.readerFor(scene);
      if (this.readerFresh) everything = true;
      // Walks that give a caster the new default note it again.
      if (this.defaultMaterial && (scene as unknown as { _defaultMaterial: Material | null })._defaultMaterial !== this.defaultMaterial) {
        this.defaultMaterial = null;
        everything = true;
      }
      if (!everything) {
        // Materials first: a source's poll reads its Material for this walk (`materialGate`), after which a read here
        // would find nothing new.
        this.materials.forEach(this.pollMaterial);
        this.pollScene = scene;
        this.sources.forEach(this.pollSourceEntry);
        this.pollScene = null;
        stats.polledSources += this.sources.size;
        stats.polledMaterials += this.materials.size;
      }
      stats.walks++;
      stats.casters += meshes.size;
      // Asking every caster for its world matrix below notes recomputed ones; the drain after it reads those too.
      this.collect(scene, meshes, walk, everything);
      if (!reader.drain(this.markDirty)) everything = true;
    } else this.collect(scene, meshes, walk, true);
    let visited = 0, moved = 0, missed = 0;
    const order = this.order;
    for (let index = 0; index < order.length; index++) {
      const record = order[index]!;
      if (!everything && record.dirty !== walk) {
        if (record.moved === walk) {
          this.moveCaster(record);
          this.logChange(record);
          moved++;
        }
        if (record.lod) this.readLevel(scene, record);
        continue;
      }
      visited++;
      if (journal) {
        this.walkCaster(scene, record, walk);
        this.logChange(record);
        continue;
      }
      if (this.misses(scene, record, walk)) missed++;
    }
    if (journal) {
      stats.visited += visited;
      stats.moved += moved;
    }
    // Sources and Materials no caster uses any more.
    if (this.sources.size > meshes.size || walk % 64 === 0)
      for (const [source, shared] of this.sources) if (shared.used !== walk) this.sources.delete(source);
    if (this.materials.size > meshes.size || walk % 64 === 0)
      for (const [material, shared] of this.materials) if (shared.used !== walk) this.materials.delete(material);
    this.uncached = false;
    return missed + this.staleCaches - stale;
  }

  /**
   * Lists the walk's casters in order (new ones made) and asks each for its world matrix, marking the casters a poll
   * finds changed (`syncCasters`); drops the casters `meshes` no longer holds.
   */
  private collect(scene: Scene, meshes: ReadonlySet<AbstractMesh>, walk: number, everything: boolean): void {
    const before = this.casters.size;
    this.collectWalk = walk;
    this.collectEverything = everything;
    this.collectKept = 0;
    this.collected = 0;
    // `forEach` visits each mesh without an iterator result each. The order is written over in place, and shortened
    // after: emptied first, its storage would be made again as it grew.
    this.posed = framePoses(scene);
    meshes.forEach(this.collectMesh);
    this.posed = null;
    this.order.length = this.collected;
    if (this.collectKept === before) return;
    // Removed casters leave each map's in-range list, which refreshes that map.
    for (const [mesh, record] of this.casters) {
      if (record.seen === walk) continue;
      if (record.geometry) unwatchGeometry(record.geometry);
      this.casters.delete(mesh);
      this.casterListValid = false;
      record.removed = true;
      this.logChange(record);
    }
  }

  /** `collect` for one mesh: lists its caster (made when new) and marks what a poll finds; true when it was kept. */
  private collectOne(mesh: AbstractMesh, walk: number, everything: boolean): boolean {
    let record = this.casters.get(mesh);
    const kept = record !== undefined;
    if (!record) {
      const instance = mesh instanceof InstancedMesh;
      record = {
        mesh,
        source: instance ? mesh.sourceMesh : mesh,
        instance,
        followed: journalFollows(mesh),
        snapshot: new Snapshot(),
        sourceShared: null,
        materialShared: null,
        billboard: 0,
        infinite: false,
        autoLod: false,
        cage: null,
        cageRevision: 0,
        lod: false,
        level: 0,
        seen: 0,
        dirty: walk,
        moved: 0,
        logged: -1,
        removed: false,
        visit: 0,
        geometry: null,
        world: null,
        pendingWorld: null,
        worldFlag: -1,
        worldValue: Matrix.Identity(),
        transformRevision: 0,
        revision: 0,
        drawRevision: 0,
        safe: false,
        cutout: false,
        unsafe: false,
        bounded: false,
        shown: false,
        rigid: false,
        bounds: null,
      };
      this.casters.set(mesh, record);
      this.casterListValid = false;
    }
    record.seen = walk;
    this.order[this.collected++] = record;
    // The frame's mesh loop has computed every shown caster's matrix that changed; a hidden one is asked, as outside a frame.
    const world = kept && record.shown && this.posed && !this.posed.restless.has(mesh) ? heldWorldMatrix(mesh) : mesh.computeWorldMatrix();
    record.pendingWorld = world;
    if (record.sourceShared) record.sourceShared.used = walk;
    if (record.materialShared) record.materialShared.used = walk;
    if (everything || record.dirty === walk) return kept;
    if (
      !record.followed ||
      record.sourceShared!.changed === walk ||
      record.materialShared!.changed === walk ||
      mesh.billboardMode !== record.billboard ||
      mesh.infiniteDistance !== record.infinite ||
      isAutoLodMaster(mesh) !== record.autoLod ||
      (record.instance &&
        ((mesh as InstancedMesh).sourceMesh !== record.source || (activeMeshLatticeBinding(mesh) ?? null) !== record.cage)) ||
      (record.cage !== null && record.cage.revision() !== record.cageRevision)
    )
      record.dirty = walk;
    // Only its world matrix: unless the journal, drained next, names it too, it reads that alone (`moveCaster`).
    else if (world !== record.world || world.updateFlag !== record.worldFlag) record.moved = walk;
    return kept;
  }

  /**
   * Polls a source mesh a caster used (`sourceState`): a change of its read, or of what it derives, walks every caster
   * drawing it. A source that has another geometry is left to those casters' walks, which watch it first.
   */
  private pollSource(scene: Scene, source: AbstractMesh, shared: SourceState, walk: number): void {
    const geometry = source instanceof Mesh ? source.geometry : null;
    if (geometry !== shared.geometry) {
      shared.changed = walk;
      return;
    }
    const { revision, rigid, levels, thin, material, safeMaterial } = shared;
    this.sourceState(source, geometry, source.material ?? scene.defaultMaterial, walk);
    if (
      shared.revision !== revision || shared.rigid !== rigid || shared.levels !== levels || shared.thin !== thin ||
      shared.material !== material || shared.safeMaterial !== safeMaterial
    ) {
      shared.changed = walk;
      this.stats.sourceChanges++;
    }
  }

  /**
   * `walkCaster` for a caster whose only observed change is its world matrix (`collect`): everything else the full read
   * would find is vouched for this walk. Its enabled state, `isVisible`, `visibility`, Material and shadow distance cull
   * (`setShadowDistanceCulled`) have no write the journal did not hear (`followed`); its source's and Material's records were polled this walk and found unchanged
   * (else `collect` marked it), so its shared revisions, `safeMaterial`, `safeMesh` and `bounded` are what its last read
   * found; billboard mode, infinite distance, lattice cage, LOD mastery and an instance's source were compared in
   * `collect`. A move changes only its transform revision, the snapshot's first value: the result is the full read's.
   */
  private moveCaster(record: Caster): void {
    const world = record.pendingWorld ?? record.mesh.computeWorldMatrix();
    const src = world.m;
    const dst = record.worldValue.m as unknown as Float32Array;
    let moved = false;
    for (let index = 0; index < 16; index += 1) {
      const value = src[index]!;
      if (dst[index] !== value) {
        dst[index] = value;
        moved = true;
      }
    }
    record.world = world;
    record.worldFlag = world.updateFlag;
    if (!moved) return;
    record.worldValue.markAsUpdated();
    record.snapshot.rewrite(0, ++record.transformRevision);
    record.revision = ++this.casterRevision;
    this.casterChanged?.(record.mesh);
  }

  /**
   * Reads everything a caster's shadow depends on into its snapshot: a change bumps its revision. Returns the index of
   * the first value that changed (`CASTER_VALUES`), or -1.
   */
  private walkCaster(scene: Scene, record: Caster, walk: number): number {
    const mesh = record.mesh;
    // An instance draws its source's geometry, sub-meshes and material at its own world matrix: its shadow content is
    // its source's, posed and shown by the instance itself.
    const source = record.instance ? (mesh as InstancedMesh).sourceMesh : mesh;
    record.source = source;
    const geometry = source instanceof Mesh ? source.geometry : null;
    if (record.geometry !== geometry) {
      if (record.geometry) unwatchGeometry(record.geometry);
      record.geometry = geometry;
      if (geometry) watchGeometry(geometry);
    }
    const ownMaterial = mesh.material;
    const material = ownMaterial ?? scene.defaultMaterial;
    if (!ownMaterial) this.defaultMaterial = material;
    // What the caster shares with others is read once per walk: its source's part and its Material's.
    const shared = this.sourceState(source, geometry, material, walk);
    const materialShared = this.materialState(material, walk);
    shared.used = materialShared.used = walk;
    record.sourceShared = shared;
    record.materialShared = materialShared;
    const state = record.snapshot;
    state.begin();
    // freezeWorldMatrix(matrix), used by bone attachments, can replace/update
    // a frozen matrix without firing onAfterWorldMatrixUpdateObservable.
    const world = mesh.computeWorldMatrix();
    if (world !== record.world || world.updateFlag !== record.worldFlag) {
      if (!world.equals(record.worldValue)) record.transformRevision++;
      record.worldValue.copyFrom(world);
      record.world = world;
      record.worldFlag = world.updateFlag;
    }
    state.value(record.transformRevision);
    const enabled = mesh.isEnabled();
    state.value(enabled);
    state.value(mesh.isVisible);
    state.value(mesh.visibility);
    const distanceCulled = isShadowDistanceCulled(mesh);
    state.value(distanceCulled);
    state.value(shared.revision);
    state.value(material);
    state.value(materialShared.revision);
    // An instance caches as its source does (`canCacheShadowMaterial`), while its own cage is its source's and widened
    // its bounds. A mesh's own cage is its source's, in the source's record.
    const cage = record.instance ? activeMeshLatticeBinding(mesh) ?? null : null;
    const cageRevision = cage ? cage.revision() : 0;
    const safeMaterial = shared.material !== material
      ? canCacheShadowMaterial(material, mesh)
      : shared.safeMaterial && (!record.instance || (cage === (shared.cage ?? null) && (!cage || cage.widens(mesh))));
    state.value(safeMaterial);
    // Automatic LOD levels are immutable index buffers that mirror this
    // mesh's material. Only maps that can see this caster track its level.
    const autoLod = isAutoLodMaster(mesh);
    // A pool member's is its own, tracked as a master's is; an instance of a mesh with any other levels keeps refreshing.
    const safeMesh =
      shared.rigid &&
      !mesh.infiniteDistance &&
      mesh.billboardMode === Mesh.BILLBOARDMODE_NONE &&
      (autoLod || !shared.levels);
    state.value(safeMesh);
    state.value(cage);
    state.value(cageRevision);
    state.end();
    if (state.changed) {
      record.revision = record.drawRevision = ++this.casterRevision;
      this.casterChanged?.(mesh);
    }
    record.shown = enabled && mesh.isVisible && !distanceCulled;
    const visible = record.shown && mesh.visibility > 0;
    record.safe = safeMesh && safeMaterial;
    // Its cage, skeleton, morphs and Material's padding are followed above: nothing makes it deform without a walk.
    record.rigid = record.safe && !hasDeformingShadowBounds(mesh);
    // Fixed for a Material (registered when it compiled), so the snapshot's Material value covers it.
    record.cutout = isStaticShadowCutout(material);
    record.unsafe = visible && !record.safe;
    // Babylon's bounds leave thin instances out unless refreshed for them.
    record.bounded = safeMesh && !shared.thin;
    record.billboard = mesh.billboardMode;
    record.infinite = mesh.infiniteDistance;
    record.autoLod = autoLod;
    record.cage = cage;
    record.cageRevision = cageRevision;
    record.lod = visible && autoLod;
    if (record.lod) this.readLevel(scene, record);
    return state.first;
  }

  /** Reads the level of detail the camera draws of `record`; a change of it is one of what the caster draws. */
  private readLevel(scene: Scene, record: Caster): void {
    const level = peekAutoLodLevel(record.mesh, scene.activeCamera) ?? 0;
    if (level === record.level) return;
    record.level = level;
    this.logChange(record);
  }

  /** The Scene's own part of every map's state. */
  private syncScene(scene: Scene): void {
    const state = this.sceneState;
    state.begin();
    // Not the floating origin: a shadow pass offsets the casters and the light's view alike, so the depth it draws is
    // the same, and the light block applies the current origin to the views it samples with each frame.
    state.value(scene.activeCamera);
    state.value(scene.forceWireframe);
    state.value(scene.forcePointsCloud);
    state.value(scene.useRightHandedSystem);
    state.end();
    this.continuous = !!(
      scene.clipPlane ||
      scene.clipPlane2 ||
      scene.clipPlane3 ||
      scene.clipPlane4 ||
      scene.clipPlane5 ||
      scene.clipPlane6
    );
    if (state.changed) this.revision++;
  }

  /** Ends a shared record's read: a change gives it a revision no record held before. */
  private read(shared: Shared, walk: number): void {
    shared.snapshot.end();
    if (shared.snapshot.changed) shared.revision = ++this.sharedRevision;
    shared.walk = walk;
  }

  /** The depth and culling state of a Material, the same for every caster that draws with it. */
  private materialState(material: Material, walk: number): MaterialState {
    let shared = this.materials.get(material);
    if (!shared) {
      shared = { snapshot: new Snapshot(), revision: 0, walk: 0, changed: 0, used: 0, gateWalk: 0, opaque: undefined, vertexAlpha: undefined };
      this.materials.set(material, shared);
    }
    if (shared.walk === walk) return shared;
    const state = shared.snapshot;
    state.begin();
    state.value(material.alpha);
    state.value(material.fillMode);
    state.value(material.backFaceCulling);
    state.value(material.cullBackFaces);
    state.value(material.sideOrientation);
    state.value(material.zOffset);
    state.value(material.zOffsetUnits);
    state.value(material.depthFunction);
    state.value(material.disableDepthWrite);
    state.value(material.forceDepthWrite);
    state.value(material.useLogarithmicDepth);
    state.value(material.needDepthPrePass);
    state.value(material.pointSize);
    state.value(material.shadowDepthWrapper);
    state.value(material.metadata?.boundsPadding);
    // A static cutout's silhouette: its parameters, depth Material and the textures that cut it.
    writeCutoutShadowState(material, state);
    this.read(shared, walk);
    return shared;
  }

  /**
   * Which of a geometry's buffers are updatable, read again only after its buffers were replaced or removed
   * (`geometryBufferLayout`, Babylon's write points for them): a buffer's updatability is fixed when it is made.
   */
  private geometryState(geometry: Geometry): GeometryState {
    const layout = geometryBufferLayout(geometry);
    let shared = this.geometries.get(geometry);
    // A full walk reads it again whatever the layout says, and counts a kept answer that was stale.
    if (shared?.layout === layout && !this.uncached) return shared;
    const kept = shared?.layout === layout ? shared : null;
    const was = kept ? +kept.indices | (+kept.vertices << 1) | (+kept.verticesBesidesPose << 2) : 0;
    if (!shared) this.geometries.set(geometry, (shared = { layout, indices: true, vertices: false, verticesBesidesPose: false }));
    shared.layout = layout;
    if (!kept) this.stats.bufferChecks++;
    this.readBuffers(geometry, shared);
    if (kept && was !== (+shared.indices | (+shared.vertices << 1) | (+shared.verticesBesidesPose << 2))) {
      this.staleCaches++;
      this.noteMissed("bufferLayout");
    }
    return shared;
  }

  private readBuffers(geometry: Geometry, shared: GeometryState): void {
    // Babylon 9.40 has no public index-mutability getter. updateIndices skips
    // onGeometryUpdated for an existing dynamic buffer, including GPU-only
    // updates, so only the known immutable state is eligible for caching.
    shared.indices = Reflect.get(geometry, "_indexBufferIsUpdatable") !== false;
    shared.vertices = shared.verticesBesidesPose = false;
    const buffers = geometry.getVertexBuffers();
    if (buffers)
      for (const kind in buffers) {
        if (!buffers[kind]?.isUpdatable()) continue;
        shared.vertices = true;
        if (kind !== VertexBuffer.PositionKind && kind !== VertexBuffer.NormalKind) shared.verticesBesidesPose = true;
      }
  }

  /**
   * The part of a caster's state that is its source mesh's (the caster itself, or the mesh an instance draws): its
   * geometry, parts, deformers and thin instances, and whether `material` caches for it.
   */
  private sourceState(source: AbstractMesh, geometry: Geometry | null, material: Material, walk: number): SourceState {
    let shared = this.sources.get(source);
    if (!shared) {
      shared = {
        revision: 0, walk: 0, changed: 0, used: 0, read: false, geometry,
        watchRevision: undefined, sideOrientation: undefined, cage: undefined, cageRevision: 0, skeleton: null, morphTargetManager: null,
        thinCount: -1, thinMatrix: null, thinPrevious: null, thinUser: [], parts: undefined, partObjects: [], partNumbers: [],
        rigid: false, levels: false, thin: false, material, safeMaterial: false,
      };
      this.sources.set(source, shared);
    }
    if (shared.walk === walk) return shared;
    shared.walk = walk;
    // Each value is compared with the last read's in place, then kept: no list is built per read.
    let changed = !shared.read;
    shared.read = true;
    if (shared.geometry !== geometry) changed = true;
    shared.geometry = geometry;
    // Null once another owner replaced the shared update hook: updates are no longer counted.
    const geometryWatch = geometry ? geometryRevision(geometry) : null;
    const watchRevision = geometryWatch?.revision;
    if (shared.watchRevision !== watchRevision) changed = true;
    shared.watchRevision = watchRevision;
    const mesh = source instanceof Mesh ? source : null;
    const sideOrientation = mesh ? mesh.sideOrientation : undefined;
    if (shared.sideOrientation !== sideOrientation) changed = true;
    shared.sideOrientation = sideOrientation;
    // Its cage's deformation (controls, parts, root matrix) is part of what it draws; its own matrix is each caster's.
    const cage = activeMeshLatticeBinding(source);
    const cageRevision = cage ? cage.revision() : 0;
    if (shared.cage !== cage || shared.cageRevision !== cageRevision) changed = true;
    shared.cage = cage;
    shared.cageRevision = cageRevision;
    if (shared.skeleton !== source.skeleton) changed = true;
    shared.skeleton = source.skeleton;
    if (shared.morphTargetManager !== source.morphTargetManager) changed = true;
    shared.morphTargetManager = source.morphTargetManager;
    // Static thin instances (`hasStaticThinInstances`) change only by a new buffer or count.
    shared.thin = !!mesh && mesh.hasThinInstances;
    if (mesh && shared.thin) {
      const thin = mesh._thinInstanceDataStorage;
      if (shared.thinCount !== thin.instancesCount || shared.thinMatrix !== thin.matrixBuffer || shared.thinPrevious !== thin.previousMatrixBuffer)
        changed = true;
      shared.thinCount = thin.instancesCount;
      shared.thinMatrix = thin.matrixBuffer;
      shared.thinPrevious = thin.previousMatrixBuffer;
      // Rare: only meshes with their own per-instance attributes have any.
      const user = mesh._userThinInstanceBuffersStorage?.vertexBuffers;
      const held = shared.thinUser;
      let count = 0;
      if (user)
        for (const kind in user) {
          if (held[count] !== user[kind]) changed = true;
          held[count++] = user[kind];
        }
      if (held.length !== count) changed = true;
      held.length = count;
    } else {
      if (shared.thinCount !== -1) changed = true;
      shared.thinCount = -1;
      shared.thinMatrix = shared.thinPrevious = null;
      shared.thinUser.length = 0;
    }
    // An instance draws its source's parts, not its own copies of them. Babylon leaves them unset on empty model and
    // tilemap roots until geometry creates their first SubMesh; the later populated list is followed.
    const parts = source.subMeshes;
    if (shared.parts !== parts) changed = true;
    shared.parts = parts;
    const objects = shared.partObjects, numbers = shared.partNumbers;
    const count = parts ? parts.length : 0;
    if (objects.length !== count) {
      changed = true;
      objects.length = count;
      numbers.length = 5 * count;
    }
    for (let index = 0; index < count; index++) {
      const part = parts![index]!, at = 5 * index;
      if (
        objects[index] !== part || numbers[at] !== part.indexStart || numbers[at + 1] !== part.indexCount ||
        numbers[at + 2] !== part.verticesStart || numbers[at + 3] !== part.verticesCount || numbers[at + 4] !== part.materialIndex
      ) {
        changed = true;
        objects[index] = part;
        numbers[at] = part.indexStart;
        numbers[at + 1] = part.indexCount;
        numbers[at + 2] = part.verticesStart;
        numbers[at + 3] = part.verticesCount;
        numbers[at + 4] = part.materialIndex;
      }
    }
    const trackedDynamic = !!mesh && this.tracksGeometryWrites(mesh);
    const trackedCable = !!mesh && hasRevisionTrackedCableGeometry(mesh);
    const buffers = geometry ? this.geometryState(geometry) : null;
    // A mesh with neither geometry nor parts (an empty root or volume) draws nothing; parts without geometry stay unknown.
    const dynamicGeometry = !trackedDynamic &&
      (buffers ? buffers.indices || (trackedCable ? buffers.verticesBesidesPose : buffers.vertices) : !!parts?.length);
    shared.levels = !!mesh && mesh.getLODLevels().length > 0;
    shared.rigid =
      !!mesh &&
      !dynamicGeometry &&
      !mesh.onBeforeRenderObservable.hasObservers() &&
      !mesh.onBeforeDrawObservable.hasObservers() &&
      (!geometry || geometryWatch !== null);
    shared.material = material;
    // `canCacheShadowMaterial(material, source)`, its Material's part read once per walk for every source drawing it.
    shared.safeMaterial = canCacheShadowMesh(source) && this.materialGate(material, source.hasVertexAlpha, walk);
    if (changed) shared.revision = ++this.sharedRevision;
    return shared;
  }

  /**
   * Whether every write to `mesh`'s updatable buffers is a notified one, so its geometry revision follows its shadow:
   * a dynamic runtime mesh's owned buffers, a landscape chunk's vertex updates (never its indices), and a mesh whose
   * owner routes every write through notified updates (`markOwnerNotifiedGeometry`: a sprite quad's resizes and frames,
   * an animated tilemap chunk's UVs).
   */
  private tracksGeometryWrites(mesh: Mesh): boolean {
    return hasRevisionTrackedDynamicMesh(mesh) || hasRevisionTrackedLandscapeGeometry(mesh) || hasOwnerNotifiedGeometry(mesh);
  }

  /** `canCacheShadowMaterialFor(material, hasVertexAlpha)`, read at most once per walk for each value of `hasVertexAlpha`. */
  private materialGate(material: Material, hasVertexAlpha: boolean, walk: number): boolean {
    const shared = this.materialState(material, walk);
    if (shared.gateWalk !== walk) {
      shared.gateWalk = walk;
      shared.opaque = shared.vertexAlpha = undefined;
    }
    let gate = hasVertexAlpha ? shared.vertexAlpha : shared.opaque;
    if (gate === undefined) {
      gate = canCacheShadowMaterialFor(material, hasVertexAlpha);
      this.stats.cacheChecks++;
      if (hasVertexAlpha) shared.vertexAlpha = gate;
      else shared.opaque = gate;
    }
    return gate;
  }

  /**
   * `walked` false for a map drawn before the frame's caster walk (a reflection's): a caster that moved or appeared this
   * frame is then drawn where no walk has seen it, so each cascade that changed is redrawn whole.
   */
  apply(generator: ShadowGenerator, walked = true): void {
    const map = generator.getShadowMap();
    if (!map) return;
    const light = generator.getLight();
    const scene = light.getScene();
    let state = this.maps.get(generator);
    if (!state) {
      state = new Snapshot();
      this.maps.set(generator, state);
    }
    state.begin();
    state.value(map);
    state.value(this.revision);
    light.parent?.computeWorldMatrix(true);
    const transformed = light.computeTransformedInformation();
    const position = transformed ? light.transformedPosition! : light.position;
    // Cube face axes are fixed; PointLight.getShadowDirection allocates a vector.
    const direction = light.needCube() ? null : light.getShadowDirection(0);
    state.value(position.x);
    state.value(position.y);
    state.value(position.z);
    state.value(direction?.x);
    state.value(direction?.y);
    state.value(direction?.z);
    state.value(light.getDepthMinZ(scene.activeCamera));
    state.value(light.getDepthMaxZ(scene.activeCamera));
    // Scalar projection/filter changes retain the allocation but change its texels.
    state.value(light.range);
    state.value("angle" in light ? light.angle : undefined);
    state.value(
      "shadowAngleScale" in light ? light.shadowAngleScale : undefined,
    );
    state.value("shadowAngle" in light ? light.shadowAngle : undefined);
    state.value(generator.bias);
    state.value(generator.normalBias);
    state.value(generator.filter);
    state.value(generator.filteringQuality);
    state.value(generator.contactHardeningLightSizeUVRatio);
    state.value(generator.forceBackFacesOnly);
    state.value(generator.transparencyShadow);
    state.value(generator.enableSoftTransparentShadow);
    state.value(generator.useOpacityTextureForTransparentShadow);
    const cascadedSun = generator instanceof CascadedShadowGenerator ? generator : null;
    // What changed where, until the map's next real pass: everywhere for its view, settings or an unbounded caster;
    // else where the casters that changed, entered, left or keep changing on their own were and are.
    const changes = shadowMapChanges(map);
    changes.described = true;
    const region = changes.region;
    // A change no pass has drawn yet is still in the region.
    const pending = region.all || region.count > 0;
    const tiles = this.tileChanges;
    tiles.begin();
    const seen = this.seenCasters(map);
    this.stamp++;
    let continuous: boolean =
      this.continuous ||
      (light instanceof DirectionalLight && !cascadedSun) ||
      !!light.customProjectionMatrixBuilder ||
      !!generator.customShaderOptions;
    const localMap = !continuous && !cascadedSun;
    this.cascadeQuiet = false;
    // Every cascade, unless `trackCascades` finds which changed.
    this.cascadeChanges = ALL_CASCADES;
    this.cascadesEverywhere = true;
    if (continuous) {
      region.addAll();
    } else if (cascadedSun) {
      continuous = this.trackCascades(cascadedSun, map, state, seen, region);
    } else {
      if (state.changed) region.addAll();
      // A local map re-renders once when a caster within its range (and a spot light's cone) changes,
      // enters or leaves, or changes the level the camera draws; unrelated
      // casters elsewhere in the scene do not touch it.
      const range = "range" in light && Number.isFinite(light.range) ? light.range : Infinity;
      // Its casters are kept, and updated from the walk's changes (`applyLocal`): the snapshot holds the light alone.
      state.end();
      const lightChanged = state.changed;
      if (generator instanceof AtlasShadowGenerator)
        for (let face = 0; face < generator.tiles.length; face++) tiles.addTile(generator.drawnViews[face]!.m, generator.tiles[face]!.size);
      if (lightChanged) tiles.addWhole();
      if (this.applyLocal(map, lightChanged, position, range, this.shadowCone(light, direction), seen, region)) state.changed = true;
      continuous = this.liveUnsafe;
    }
    if (!localMap) {
      this.sweepSeen(seen, region);
      state.end();
      // Its snapshot lacked the caster values only because skipped frames left them out (`trackCascades`).
      if (this.cascadeQuiet) state.changed = false;
      // Its kept casters no longer follow the map's: a later local refresh reads every caster again.
      const kept = this.localRanges.get(map);
      if (kept) kept.valid = false;
    }
    const rate = continuous
      ? RenderTargetTexture.REFRESHRATE_RENDER_ONEVERYFRAME
      : RenderTargetTexture.REFRESHRATE_RENDER_ONCE;
    this.refreshTarget = map;
    this.refreshState = state;
    this.refreshRateWanted = rate;
    this.refreshContinuous = continuous;
    // An atlas sun map redraws only the cascades this refresh found changed (`trackCascades`); the others keep their
    // tiles. Any other reset of its counter redraws every cascade.
    if (cascadedSun instanceof AtlasCascadedShadowGenerator) {
      const cascades = continuous || state.changed ? this.changedCascades(cascadedSun, walked) : 0;
      if (!cascades) this.keepMap(region, pending);
      cascadedSun.refreshCascades(cascades, this.refreshMap, this.tileAreas);
    } else if (localMap && generator instanceof AtlasShadowGenerator) {
      const faces = continuous || state.changed ? this.changedFaces(generator) : 0;
      if (!faces) this.keepMap(region, pending);
      generator.refreshFaces(faces, this.refreshMap, this.tileAreas);
    } else this.refreshMap();
    this.refreshTarget = this.refreshState = null;
    // No completion observer: readiness probes also emit onAfterUnbind without
    // drawing. Babylon consumes the refresh only at its real target-render gate,
    // and retries automatically when a caster's shader is not ready.
  }

  /** Nothing in the map being refreshed changed: what it holds is what a redraw would draw. `pending` changes stay due. */
  private keepMap(region: ShadowChangeRegion, pending: boolean): void {
    this.refreshState!.changed = false;
    if (!pending) region.clear();
  }

  /**
   * The faces of a point light's map, or a spot light's one, its changed casters reach (a bit each), with the part of
   * each in `tileAreas`; every face whole where the light changed or a caster can draw past its bounds.
   */
  private changedFaces(generator: AtlasShadowGenerator): number {
    const tiles = this.tileChanges, areas = this.tileAreas;
    let faces = 0;
    for (let face = 0; face < generator.tiles.length; face++) {
      const changed = tiles.changed(face);
      if (changed) faces |= 1 << face;
      areas[face] = changed ? tiles.part(face) : null;
    }
    return faces;
  }

  /**
   * The cascades of `cascadeChanges` its changed casters reach, with the part of each to redraw in `tileAreas`: all of
   * it where a tile-based GPU would load the tile's page to draw a part (`redrawsPart`), so that a page whose every tile
   * is redrawn is cleared whole instead. A cascade where casters only change in place (`cascadesInPlace`) keeps to them always.
   * Before the frame's walk (`walked` false, `apply`), every one of `cascadeChanges`, whole.
   */
  private changedCascades(generator: AtlasCascadedShadowGenerator, walked: boolean): number {
    const tiles = this.tileChanges, areas = this.tileAreas;
    areas.fill(null);
    if (this.cascadesEverywhere) return ALL_CASCADES;
    if (!walked) return this.cascadeChanges;
    const count = generator.numCascades;
    let cascades = this.cascadeChanges;
    for (let cascade = 0; cascade < count; cascade++) if (!tiles.changed(cascade)) cascades &= ~(1 << cascade);
    const whole = cascades & ~this.cascadesInPlace;
    for (let cascade = 0; cascade < count; cascade++) {
      const bit = 1 << cascade;
      areas[cascade] = cascades & bit && (this.cascadesInPlace & bit || generator.redrawsPart(cascade, whole)) ? tiles.part(cascade) : null;
    }
    return cascades;
  }

  /**
   * Records what a cascaded sun map is fitted and drawn from, and reports
   * whether content that changes without a tracked state change reaches it.
   *
   * Babylon refits the cascades whenever the map binds, a readiness probe
   * (possibly another camera's) included, and the receivers then use that fit.
   * So the snapshot holds what a fresh fit depends on and a render must follow:
   * the camera's view and projection, the cascade settings and, from the
   * caller, the light direction. Separately, the fit the generator holds must be
   * the one of the pass that drew the retained depth: a probe that refit it
   * differently marks the snapshot changed. The casters follow the local-map
   * rule: one that cannot reach any cascade's light-space rectangle is not drawn
   * into the map. Deforming geometry is drawn whatever its bounds, so it
   * reaches within the shadow distance of the camera as well.
   *
   * Per cascade, it also reads the casters that cascade draws, and sets
   * `cascadeChanges` to the cascades whose casters changed, entered or left,
   * or change on their own (a deforming one counting in every cascade), or to
   * all of them when anything before the casters changed: an atlas map redraws
   * only those (`AtlasCascadedShadowGenerator.refreshCascades`). A cascade
   * left out keeps a tile drawn with the same fit, camera, light, settings
   * and casters, which is the depth a redraw would draw.
   */
  private trackCascades(
    generator: CascadedShadowGenerator, map: RenderTargetTexture, state: Snapshot, seen: Map<AbstractMesh, SeenCaster>, region: ShadowChangeRegion,
  ): boolean {
    const camera: Camera | null = generator.camera ?? generator.getLight().getScene().activeCamera;
    const view = camera?.getViewMatrix().m;
    const projection = camera?.getProjectionMatrix().m;
    for (let index = 0; index < 16; index++) {
      state.value(view?.[index]);
      state.value(projection?.[index]);
    }
    state.value(generator.numCascades);
    state.value(generator.lambda);
    state.value(generator.shadowMaxZ);
    state.value(generator.stabilizeCascades);
    state.value(generator.depthClamp);
    const minTexels = generator instanceof AtlasCascadedShadowGenerator ? generator.farCasterMinTexels : 0;
    state.value(minTexels);
    const scene = generator.getLight().getScene();
    if (generator instanceof AtlasCascadedShadowGenerator) state.value(noteCascadeView(generator, scene, camera));
    const sizes = this.cascadeSizes;
    for (let cascade = 0; cascade < generator.numCascades; cascade++) sizes[cascade] = shadowTileSize(generator, cascade);
    // The held fit places each cascade for the reach test. It is stale only
    // after a camera or light change, which renders the map this frame anyway.
    const drawn = this.drawnFit(generator, map);
    let refit = !drawn.valid;
    const matrices = this.cascadeMatrices;
    matrices.length = 0;
    for (let cascade = 0; cascade < generator.numCascades; cascade++) {
      const m = generator.getCascadeTransformMatrix(cascade)?.m;
      if (!m) {
        // No fit to test against: every caster may reach.
        matrices.length = 0;
        refit = true;
        break;
      }
      for (let index = 0; index < 16; index++) if (drawn.matrices[16 * cascade + index] !== m[index]) refit = true;
      this.cascadeScales[2 * cascade] = Math.hypot(m[0]!, m[4]!, m[8]!);
      this.cascadeScales[2 * cascade + 1] = Math.hypot(m[1]!, m[5]!, m[9]!);
      matrices.push(m);
    }
    if (refit) state.changed = true;
    // A changed fit, camera, light or setting redraws every cascade differently.
    if (state.changed) region.addAll();
    // Then the map redraws everywhere this frame whatever its casters did (`apply` resets a render-once map), so what
    // each caster would add is moot: it is left out, with what the map saw of them. The next frame's snapshot then
    // differs from this one's in length, so the frame the view stops redraws once more, with the same depth, and is
    // exact again from there. A frame whose walk also ran the full path (`stageCheck`) reads the casters as ever.
    if (state.changed && !this.check) {
      if (seen.size) {
        seen.forEach(this.releaseSeen);
        seen.clear();
      }
      this.cascadeSkipped.set(map, this.changeCursor());
      this.stats.cascadeSkips++;
      return false;
    }
    // The first frame after skipped ones reads the casters again. Its snapshot lacks their values, so it would count
    // as changed; it is not when no caster changed since the last skipped frame drew everything (that frame's camera
    // and fit are this one's, so are the levels): then what the map saw is noted without adding where.
    const skipped = this.cascadeSkipped.get(map);
    let quiet = false;
    if (skipped !== undefined) {
      this.cascadeSkipped.delete(map);
      quiet = !state.changed && this.changeCursor() === skipped;
      // What the map saw is gone, so where a caster that left since stood, and in which cascades, is not known.
      if (!quiet) {
        state.changed = true;
        region.addAll();
      }
    }
    this.cascadeQuiet = quiet;
    // What changed before the casters (the camera, a setting, the light, the fit) redraws every cascade.
    let everywhere = state.changed;
    const count = generator.numCascades;
    const all = (1 << count) - 1;
    const cascades = this.cascadeSnapshots(map, count);
    for (let cascade = 0; cascade < cascades.length; cascade++) cascades[cascade]!.begin();
    // The cascades reached by a caster that changes on its own, and those where one can change anywhere in them.
    let live = 0;
    let liveAnywhere = matrices.length ? 0 : all;
    // Whether bounds that follow a pose unheard (`deformsWithinBounds`) moved while frames were skipped, maybe: what the
    // last one drew of it may stand in a cascade that this pose does not reach, so every cascade is redrawn, once.
    let poseLost = false;
    for (let cascade = 0; cascade < matrices.length; cascade++) this.tileChanges.addTile(matrices[cascade]!, sizes[cascade]!);
    let continuous = false;
    const eye = camera?.globalPosition;
    const orthographic = camera?.mode === Camera.ORTHOGRAPHIC_CAMERA;
    // Where a caster's shadow cannot show, the caster list leaves it out, so its changes redraw nothing there.
    const shows = matrices.length && generator instanceof AtlasCascadedShadowGenerator ? cascadeReach(generator, scene) : null;
    const canReuseReach = !everywhere && !this.check && matrices.length > 0 && !quiet;
    const casters = this.listCasters();
    for (let index = 0; index < casters.length; index++) {
      const record = casters[index]!;
      const mesh = record.mesh;
      const level = drawnLevel(record);
      const existingSeen = seen.get(mesh);
      if (quiet && record.unsafe && deformsWithinBounds(mesh)) poseLost = true;
      let reach: number;
      if (
        canReuseReach &&
        !record.unsafe &&
        existingSeen &&
        existingSeen.reach > 0 &&
        existingSeen.revision === record.revision &&
        existingSeen.level === level
      ) {
        reach = existingSeen.reach;
        existingSeen.stamp = this.stamp;
      } else {
        reach = all;
        const bounds = matrices.length ? this.heldBounds(record) : null;
        if (bounds) {
          reach = cascadesDrawnInto(matrices, this.cascadeScales, bounds, sizes, minTexels);
          // As below: it is safe and rigid, so out of reach it is not drawn, and only its thin instances leave its bounds.
          if (!reach) continue;
          if (record.sourceShared?.thin) reach = all;
          else if (shows && !(reach = shows.mask(reach, bounds))) continue;
        } else if (matrices.length) {
          const sphere = mesh.getBoundingInfo().boundingSphere;
          const center = sphere.centerWorld;
          const radius = sphere.radiusWorld;
          const asked = this.askedBounds;
          asked[6] = center.x; asked[7] = center.y; asked[8] = center.z; asked[9] = radius;
          reach = cascadesDrawnInto(matrices, this.cascadeScales, asked, sizes, minTexels);
          if (!reach) {
            // Deforming geometry is drawn into the cascades whatever its bounds: no
            // plane culls it, and its skin can leave its bind-pose bounds anywhere.
            // So a visible one within the shadow distance of the camera (or near a
            // rectangle) reaches; any other caster out of reach is not drawn.
            if (!record.unsafe || !hasDeformingShadowBounds(mesh)) continue;
            asked[9] = 2 * radius;
            if (!reachesCascade(matrices, this.cascadeScales, asked) && eye && !orthographic) {
              const limit = generator.shadowMaxZ + 2 * radius;
              const dx = center.x - eye.x;
              const dy = center.y - eye.y;
              const dz = center.z - eye.z;
              // Not negated: a non-finite distance reaches.
              if (dx * dx + dy * dy + dz * dz > limit * limit) continue;
            }
            reach = all;
          } else if (record.sourceShared?.thin || (record.unsafe && hasDeformingShadowBounds(mesh) && !deformsWithinBounds(mesh))) {
            // Its own bounds are not what the caster lists cull it by: thin instances are culled as a batch, by bounds
            // that hold every instance, and deforming geometry is drawn into every cascade (it changes on its own, so is
            // unsafe whenever it is shown). Each cascade counts it.
            reach = all;
          } else if (shows) {
            const { minimumWorld: min, maximumWorld: max } = mesh.getBoundingInfo().boundingBox;
            asked[0] = min.x; asked[1] = min.y; asked[2] = min.z; asked[3] = max.x; asked[4] = max.y; asked[5] = max.z;
            if (!(reach = shows.mask(reach, asked))) continue;
          }
        }
        this.note(seen, mesh, record, level, quiet && !record.unsafe ? null : region, everywhere ? -1 : reach);
      }
      if (record.unsafe) {
        continuous = true;
        live |= reach;
        if (!record.bounded || !cutsShadowInPlace(mesh.material ?? mesh.getScene().defaultMaterial, mesh)) liveAnywhere |= reach;
      }
      state.value(mesh);
      state.value(record.revision);
      if (level !== undefined) state.value(level);
      for (let cascade = 0; cascade < count; cascade++) {
        if (!(reach & (1 << cascade))) continue;
        const snapshot = cascades[cascade]!;
        snapshot.value(mesh);
        snapshot.value(record.revision);
        if (level !== undefined) snapshot.value(level);
      }
    }
    if (poseLost) {
      this.cascadeQuiet = false;
      state.changed = everywhere = true;
      region.addAll();
    }
    let changes = live;
    let inPlace = all & ~liveAnywhere;
    for (let cascade = 0; cascade < count; cascade++) {
      const snapshot = cascades[cascade]!;
      snapshot.end();
      if (!snapshot.changed) continue;
      changes |= 1 << cascade;
      inPlace &= ~(1 << cascade);
    }
    this.cascadesInPlace = inPlace;
    this.cascadeChanges = everywhere ? ALL_CASCADES : changes;
    this.cascadesEverywhere = everywhere;
    return continuous;
  }

  /** A cascaded map's per-cascade caster snapshots (`trackCascades`), made afresh when its cascade count changes. */
  private cascadeSnapshots(map: RenderTargetTexture, count: number): Snapshot[] {
    let snapshots = this.cascadeCasters.get(map);
    if (snapshots?.length !== count) this.cascadeCasters.set(map, (snapshots = Array.from({ length: count }, () => new Snapshot())));
    return snapshots;
  }

  /**
   * A local map's casters: those within its light's range, each with the revision and drawn level the map last saw.
   * Kept from frame to frame and updated from the casters the walks changed since (`forEachChangeSince`), and from
   * the casters that change on their own (unsafe) or with the camera (automatic levels of detail), read every frame.
   * A change of the light (`lightChanged`), a log this map fell behind, or a refresh that was not a local one before
   * reads every caster again, as does a frame whose walk ran the full path (`stageCheck`), which then counts each kept
   * answer the full read disagrees with. Notes each caster read (`note`) and drops those that left. Returns whether its
   * casters changed (what the snapshot's caster values were), and leaves in `liveUnsafe` whether the map draws
   * continuously.
   */
  private applyLocal(
    map: RenderTargetTexture, lightChanged: boolean, position: Vector3, range: number, cone: ShadowCone | null,
    seen: Map<AbstractMesh, SeenCaster>, region: ShadowChangeRegion,
  ): boolean {
    let kept = this.localRanges.get(map);
    if (!kept) this.localRanges.set(map, (kept = { cursor: 0, members: new Map(), live: new Set(), valid: false }));
    // The last refresh was not a local one (a clipping plane's draws every frame): what it drew may not be what this draws.
    const wasLocal = kept.valid;
    if (!wasLocal) {
      region.addAll();
      this.tileChanges.addWhole();
    }
    const cursor = kept.cursor;
    kept.cursor = this.changeCursor();
    let changed = !wasLocal;
    // The visits are written over in place (`queueVisit`), and shortened after: emptied first, the list's storage would
    // be made again as it grew.
    const visits = this.localVisits;
    this.localVisitCount = 0;
    const visit = ++this.localVisit;
    const incremental = kept.valid && !lightChanged && this.forEachChangedRecordSince(cursor, this.queueVisit);
    if (incremental) kept.live.forEach(this.queueVisit);
    visits.length = this.localVisitCount;
    if (incremental) {
      this.stats.localVisited += visits.length;
      for (let index = 0; index < visits.length; index++)
        if (this.readLocal(kept, visits[index]!, position, range, cone, seen, region)) changed = true;
    }
    if (!incremental || this.check) {
      const misses = incremental ? this.checkLocal(kept, visit, position, range, cone, seen) : 0;
      if (incremental) this.noteStageMiss("localCasters", misses);
      if (!incremental || misses) {
        // Read every caster: a heal also redraws everywhere, where a stale answer may have left a change out.
        if (misses) {
          region.addAll();
          this.tileChanges.addWhole();
        }
        if (this.scanLocal(kept, position, range, cone, seen, region) || misses) changed = true;
        this.stats.localScans++;
      }
    }
    this.liveUnsafe = false;
    kept.live.forEach(this.noteLiveUnsafe);
    return changed;
  }

  /**
   * The cone a spot light's map can hold anything in (`spotShadowCone`, from its shadow direction and field of view):
   * its casters are tested against it as well as against its range. Null for any other light.
   */
  private shadowCone(light: IShadowLight, direction: Vector3 | null): ShadowCone | null {
    return light instanceof SpotLight && direction ? spotShadowCone(direction, light.angle * (light.shadowAngleScale || 1)) : null;
  }

  /** `record.bounds` where they stand for its mesh's bounding info now; a frame whose walk ran the full path reads the mesh. */
  private heldBounds(record: Caster): Float64Array | null {
    return this.boundsCurrent && record.rigid && !this.check ? record.bounds : null;
  }

  /** `casterWithinShadowRange`, from the caster's `bounds` where they stand for it: a rigid one is in range only within its own radius. */
  private withinRange(record: Caster, position: Vector3, range: number, cone: ShadowCone | null): boolean {
    const bounds = this.heldBounds(record);
    if (!bounds) return casterWithinShadowRange(record.mesh, position, range, cone);
    return boundsWithinShadowRange(bounds, position, range, cone);
  }

  /** Reads one caster for a local map's kept casters (`applyLocal`); true when they changed. */
  private readLocal(
    kept: LocalRange, record: Caster, position: Vector3, range: number, cone: ShadowCone | null, seen: Map<AbstractMesh, SeenCaster>,
    region: ShadowChangeRegion,
  ): boolean {
    const mesh = record.mesh;
    const current = !record.removed && this.casters.get(mesh) === record;
    const member = kept.members.get(record);
    if (!current || !this.withinRange(record, position, range, cone)) {
      if (!member) return false;
      kept.members.delete(record);
      kept.live.delete(record);
      // Where it was: unless the mesh came back as another caster, which owns its entry now.
      const entry = seen.get(mesh);
      if (entry && (current || !this.casters.has(mesh))) {
        this.addSeen(entry, region);
        seen.delete(mesh);
        this.releaseSeen(entry);
      }
      return true;
    }
    const level = drawnLevel(record);
    this.note(seen, mesh, record, level, region);
    if (record.unsafe || level !== undefined) kept.live.add(record);
    else kept.live.delete(record);
    if (member && member.revision === record.revision && member.level === level) return false;
    if (member) {
      member.revision = record.revision;
      member.level = level;
    } else kept.members.set(record, { revision: record.revision, level, scan: 0 });
    return true;
  }

  /**
   * Reads every caster for a local map's kept casters, replacing them; true when they changed. The members are updated
   * in place, and those it did not find in range leave, so a light that moves every frame allocates nothing here.
   */
  private scanLocal(
    kept: LocalRange, position: Vector3, range: number, cone: ShadowCone | null, seen: Map<AbstractMesh, SeenCaster>, region: ShadowChangeRegion,
  ): boolean {
    const members = kept.members;
    const scan = ++this.localScan;
    let changed = false;
    let inRange = 0;
    if (kept.live.size) kept.live.clear();
    const casters = this.listCasters();
    for (let index = 0; index < casters.length; index++) {
      const record = casters[index]!;
      const mesh = record.mesh;
      if (!this.withinRange(record, position, range, cone)) continue;
      inRange++;
      const level = drawnLevel(record);
      this.note(seen, mesh, record, level, region);
      if (record.unsafe || level !== undefined) kept.live.add(record);
      const member = members.get(record);
      if (!member) {
        changed = true;
        members.set(record, { revision: record.revision, level, scan });
        continue;
      }
      if (member.revision !== record.revision || member.level !== level) changed = true;
      member.revision = record.revision;
      member.level = level;
      member.scan = scan;
    }
    // Members this read did not find in range left.
    if (members.size !== inRange) {
      changed = true;
      members.forEach(this.dropStaleMember);
    }
    kept.valid = true;
    this.sweepSeen(seen, region);
    return changed;
  }

  /**
   * Compares a local map's kept casters, just updated, with a read of every caster, without changing either: the
   * casters in range, their revisions and levels, and for those not read this frame (`visit`) the box and bounds the
   * map holds of them. Returns how many disagree.
   */
  private checkLocal(
    kept: LocalRange, visit: number, position: Vector3, range: number, cone: ShadowCone | null, seen: Map<AbstractMesh, SeenCaster>,
  ): number {
    let misses = 0, members = 0;
    const box = this.checkBox;
    const casters = this.listCasters();
    for (let index = 0; index < casters.length; index++) {
      const record = casters[index]!;
      const mesh = record.mesh;
      if (!casterWithinShadowRange(mesh, position, range, cone)) continue;
      members++;
      const member = kept.members.get(record);
      if (!member || member.revision !== record.revision || member.level !== drawnLevel(record)) {
        misses++;
        continue;
      }
      if (record.visit === visit) continue;
      const entry = seen.get(mesh);
      const bounded = this.casterBox(mesh, record, box, this.posesInBounds(mesh, record));
      if (!entry || entry.bounded !== bounded || (bounded && !sameBox(box, entry.box))) misses++;
    }
    return misses + Math.abs(members - kept.members.size);
  }

  /** The casters in the order of `casters`, listed again after one was added or removed. */
  private listCasters(): readonly Caster[] {
    const list = this.casterList;
    if (this.casterListValid) return list;
    list.length = 0;
    for (const record of this.casters.values()) list.push(record);
    this.casterListValid = true;
    return list;
  }

  private seenCasters(map: RenderTargetTexture): Map<AbstractMesh, SeenCaster> {
    let seen = this.seen.get(map);
    if (!seen) this.seen.set(map, (seen = new Map()));
    return seen;
  }

  /**
   * Where `mesh` draws into a map, into `box`; false when that cannot be bounded. A deforming caster can leave its
   * bind-pose bounds, so it gets twice its bounding radius (as `casterWithinShadowRange`).
   */
  private casterBox(mesh: AbstractMesh, record: Caster, box: Float64Array, posed: boolean): boolean {
    if (!record.bounded) return false;
    const info = mesh.getBoundingInfo();
    if (!posed && hasDeformingShadowBounds(mesh)) {
      const center = info.boundingSphere.centerWorld, radius = 2 * info.boundingSphere.radiusWorld;
      box[0] = center.x - radius; box[1] = center.y - radius; box[2] = center.z - radius;
      box[3] = center.x + radius; box[4] = center.y + radius; box[5] = center.z + radius;
    } else {
      const min = info.boundingBox.minimumWorld, max = info.boundingBox.maximumWorld;
      box[0] = min.x; box[1] = min.y; box[2] = min.z;
      box[3] = max.x; box[4] = max.y; box[5] = max.z;
    }
    return true;
  }

  /** Whether only its skeleton poses `mesh`, whose bounds follow it, so that they hold what it draws. */
  private posesInBounds(mesh: AbstractMesh, record: Caster): boolean {
    return record.bounded && posesWithinBounds(mesh);
  }

  /**
   * Whether `mesh` draws nothing outside the box `casterBox` gave: a caster the refresh vouches for (`record.safe`), one
   * only its skeleton poses, or one cut in place, whose Material moves no vertex. A redraw may then keep to the box.
   */
  private drawsInsideBox(mesh: AbstractMesh, record: Caster, posed: boolean): boolean {
    if (record.safe) return !hasDeformingShadowBounds(mesh) || deformsWithinBounds(mesh);
    const material = mesh.material ?? mesh.getScene().defaultMaterial;
    if (!posed) return cutsShadowInPlace(material, mesh);
    const source = mesh instanceof InstancedMesh ? mesh.sourceMesh : mesh;
    return canCacheShadowMaterialFor(material, source.hasVertexAlpha);
  }

  /**
   * Notes a caster a map draws: when it entered, changed or changes on its own, the map changed where it was and where
   * it is now (everywhere for an unbounded one).
   */
  private note(
    seen: Map<AbstractMesh, SeenCaster>, mesh: AbstractMesh, record: Caster, level: number | undefined, region: ShadowChangeRegion | null, reach = -1,
  ): void {
    let entry = seen.get(mesh);
    if (!this.check && entry && !record.unsafe && entry.revision === record.revision && entry.level === level) {
      entry.stamp = this.stamp;
      entry.reach = reach;
      return;
    }
    // A rigid caster draws inside its box, which the caster list read; any other is asked.
    const held = this.heldBounds(record);
    const box = held ?? this.box;
    const posed = !held && this.posesInBounds(mesh, record);
    const bounded = held ? record.bounded : this.casterBox(mesh, record, box, posed);
    const exact = bounded && (!!held || this.drawsInsideBox(mesh, record, posed));
    // Without a region, what the map saw is only noted (a quiet frame after skipped ones, `trackCascades`).
    if (region && (!entry || record.unsafe || entry.revision !== record.revision || entry.level !== level)) {
      if (entry) this.addSeen(entry, region);
      // It may have changed since the skipped frame that drew it, which counts as no change: where it was is gone.
      else if (this.cascadeQuiet && record.unsafe && !(bounded && cutsShadowInPlace(mesh.material ?? mesh.getScene().defaultMaterial, mesh)))
        this.addChange(region, box, false, false, reach);
      this.addChange(region, box, bounded, exact, reach);
    }
    // Every field is written below, so an entry another map or caster dropped serves as a new one.
    if (!entry) seen.set(mesh, (entry = this.spareSeen.pop() ?? { revision: 0, level: undefined, stamp: 0, bounded: false, exact: false, reach: -1, box: new Float64Array(6) }));
    entry.revision = record.revision;
    entry.level = level;
    entry.stamp = this.stamp;
    entry.bounded = bounded;
    entry.exact = exact;
    entry.reach = reach;
    for (let index = 0; index < 6; index++) entry.box[index] = box[index]!;
  }

  /** The map changed where `entry`'s caster was when it last saw it. */
  private addSeen(entry: SeenCaster, region: ShadowChangeRegion): void {
    this.addChange(region, entry.box, entry.bounded, entry.exact, entry.reach);
  }

  /**
   * The map changed where a caster stands: in `box` (everywhere unless `bounded`), and in the tiles of `reach` (a bit
   * each) only there if the caster is `exact` about it.
   */
  private addChange(region: ShadowChangeRegion, box: Float64Array, bounded: boolean, exact: boolean, reach: number): void {
    if (bounded) region.addBox(box[0]!, box[1]!, box[2]!, box[3]!, box[4]!, box[5]!);
    else region.addAll();
    if (exact) this.tileChanges.addBox(box, reach);
    else this.tileChanges.addWhole(reach);
  }

  /** Casters the map no longer draws (removed, out of range or reach) changed it where they were. */
  private sweepSeen(seen: Map<AbstractMesh, SeenCaster>, region: ShadowChangeRegion): void {
    this.sweepRegion = region;
    seen.forEach(this.sweepEntry);
    this.sweepRegion = null;
  }

  /** The cascade matrices of the map's last actual pass, kept by a clear observer. */
  private drawnFit(generator: CascadedShadowGenerator, map: RenderTargetTexture): DrawnFit {
    const existing = this.drawnFits.get(map);
    if (existing) return existing;
    const fit: DrawnFit = { matrices: new Float64Array(16 * 4), valid: false };
    this.drawnFits.set(map, fit);
    // Only an actual pass clears (probes emit the other render events), and the
    // map refit its cascades for that pass before it did.
    map.onClearObservable.add(() => {
      for (let cascade = 0; cascade < generator.numCascades; cascade++) {
        const m = generator.getCascadeTransformMatrix(cascade)?.m;
        if (m) for (let index = 0; index < 16; index++) fit.matrices[16 * cascade + index] = m[index]!;
      }
      fit.valid = true;
    });
    return fit;
  }

  dispose(): void {
    for (const record of this.casters.values())
      if (record.geometry) unwatchGeometry(record.geometry);
    this.casters.clear();
    this.casterList.length = 0;
    this.casterListValid = false;
    this.spareSeen.length = 0;
    this.sources.clear();
    this.materials.clear();
    this.reader?.dispose();
    this.reader = this.readerScene = null;
  }
}
