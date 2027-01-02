import {
  syncDirectionalLightPolicy,
  isDirectionalLightExcluded,
  isForwardLightExcluded,
  lightsInCreationOrder,
} from "./light-policy";
import type { Camera } from "@babylonjs/core/Cameras/camera";
import { CascadedShadowGenerator } from "@babylonjs/core/Lights/Shadows/cascadedShadowGenerator";
import { ShadowGenerator } from "@babylonjs/core/Lights/Shadows/shadowGenerator";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import type { Light } from "@babylonjs/core/Lights/light";
import { PointLight } from "@babylonjs/core/Lights/pointLight";
import { SpotLight } from "@babylonjs/core/Lights/spotLight";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { Material } from "@babylonjs/core/Materials/material";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Scene } from "@babylonjs/core/scene";
import "@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent";
import { noteShadowReceiver, readSunReceivers } from "./shadow-caster-reach";
import { setMeshShadowFlags } from "./instance-pool";
import { TimingTools } from "@babylonjs/core/Misc/timingTools";
import {
  componentCastsShadows,
  effectiveShadowSettings,
  SHADOW_HALF_TILE_CASCADES,
  type SerializedComponent,
  type ShadowDebugPart,
  type ShadowSettings,
} from "@haptic/core";
import { sceneRenderingSettings } from "./render-settings";
import { markSceneReadinessDirty } from "./scene-readiness-signal";
import { flushSceneLatticeDeformers } from "./lattice-deformer";
import {
  exchangeShadowReceivers,
  invalidateShadowReceiverHandoffs,
} from "./shadow-receiver-handoff";
import {
  authoredShadowParticipation,
  casterWithinShadowRange,
  castsNoShadowDepth,
  neverCastsShadows,
  participatesInShadows,
  spotShadowCone,
  type ShadowParticipation,
} from "./shadow-mesh-policy";
import { ShadowCasterClasses } from "./shadow-caster-classes";
import { ShadowCasterList } from "./shadow-caster-list";
import { partitionShadowGeometry } from "./shadow-geometry-partitions";
import { ShadowMapRefresh, type ShadowJournalDiagnostics } from "./shadow-map-refresh";
import { RetainedShadowCasters, type RetainedShadowDiagnostics } from "./shadow-retained-casters";
import { writeSceneShadowDebug } from "./shadow-debug";
import { awaitsFirstDraw, setAwaitingFirstDraw } from "./shadow-first-draw";
import { onMeshRevealed } from "./reveal-pending";
import {
  availableSceneShadowBytes,
  reserveSceneShadows,
  type ShadowCost,
} from "./shadow-admission";
import {
  allocationKey,
  allocationRequestKey,
  generatorPasses,
  matchesAllocationKey,
  shadowSettingsKey,
  type EffectiveShadowBias,
  type LocalShadowLight,
  type ShadowEntry as Entry,
} from "./shadow-entry";
import {
  applyShadowAdmission,
  cameraDistanceSquared,
  planShadowAdmission,
  readShadowAdmissionBudget,
  type ShadowAdmissionBudget,
  shadowAdmissionScratch,
  type ShadowAdmissionPlan,
} from "./shadow-admission-plan";
import {
  NEUTRAL_DARKNESS,
  applyShadowSettings,
  createShadowGenerator,
  fitLocalShadowDepth,
  neutralUntilRendered,
  shadowAllocationCheckpoint,
  type ShadowDrawCounters,
  type ShadowMapContext,
  type ShadowMapSlot,
} from "./shadow-map-factory";
import { ShadowViewMaps, type ViewMap, type ViewShadows } from "./shadow-view-maps";
import {
  AtlasCascadedShadowGenerator, AtlasShadowGenerator, discardParkedShadowAtlas, liveShadowAtlasEdge, parkEmptyShadowAtlas, parkedShadowAtlasEdge,
  releaseEmptyShadowAtlas, SHADOW_ATLAS_BYTES_PER_TEXEL, shadowAtlasBytes, shadowAtlasRenderTarget,
} from "./shadow-atlas";
import { shadowViewFetches, type ShadowReadBand } from "./shadow-filter";
import { ShadowCasterVariants } from "./shadow-caster-variants";
import { shadowMapChanges } from "./shadow-change-journal";
import { drawBorrowedTarget, type BorrowedDrawPolicy } from "./framegraph-borrowed-draw";
import { withSceneReadinessState } from "./scene-readiness-signal";
import { ObjectTable } from "./object-table";

export type { EffectiveShadowBias, ShadowLightStatus } from "./shadow-entry";
export type { ViewShadows } from "./shadow-view-maps";

const controllers = new WeakMap<Scene, SceneShadowController>();
/** The controller that has queued each mesh once (`SceneShadowController.knows`): a mesh has one Scene, and that one controller. */
const queuedBy = new ObjectTable<AbstractMesh, SceneShadowController>();

/** A failed caster draw propagates as-is unless restoration also fails. */
const VIEW_MAP_DRAW: BorrowedDrawPolicy = {
  restoreAlpha: false,
  wrapDrawFailure: false,
  message: "View shadow draw state restoration failed.",
};

/** Whether `map`'s next render-target gate passes: it draws on a schedule, or its refresh counter was reset. */
function refreshDue(map: RenderTargetTexture): boolean {
  return map.refreshRate !== RenderTargetTexture.REFRESHRATE_RENDER_ONCE ||
    (map as unknown as { _objectRenderer: { _currentRefreshId: number } })._objectRenderer._currentRefreshId === -1;
}

/** Illumination state and shadow allocation of one light; no entry is "unsupported". */
function shadowLightRow(light: Light, entry?: Entry) {
  const generator = entry?.standby ? null : entry?.generator;
  return {
    name: light.name,
    illumination: isDirectionalLightExcluded(light)
      ? "directional-limit"
      : isForwardLightExcluded(light)
        ? "forward-limit"
      : !light.isEnabled() || light.intensity <= 0
        ? "disabled"
        : "active",
    status: entry?.status ?? "unsupported",
    reason: entry?.reason ?? null,
    allocationError: entry?.recovery?.error ?? null,
    refreshMode: generator
      ? generator.getShadowMap()?.refreshRate === RenderTargetTexture.REFRESHRATE_RENDER_ONCE
        ? "on-change"
        : "continuous"
      : null,
    effectiveFilter: !generator
      ? null
      : generator.useContactHardeningShadow
        ? "pcss"
        : "pcf",
    passes: generator ? generatorPasses(generator) : 0,
    // The map size its tiles are sized from: a sun's first cascade tile may be larger (`cascadeTileSizes`).
    mapSize: generator?.mapSize ?? 0,
    cascades: generator instanceof AtlasCascadedShadowGenerator ? cascadeReport(generator) : [],
  };
}

/** Per cascade as last drawn: where it ends, its texels per metre, a lit pixel's reads by view depth and from where its filter widens (null: nowhere). */
function cascadeReport(generator: AtlasCascadedShadowGenerator): { end: number; texelsPerMetre: number; bands: ShadowReadBand[]; widensAt: number | null }[] {
  const fetches = shadowViewFetches(generator);
  return generator.cascadeDensity.map((cascade, index) => ({ ...cascade, ...fetches[index]! }));
}

/** One lifecycle owner for authored lights in every world host. */
export class SceneShadowController {
  private readonly entries = new Map<Light, Entry>();
  private readonly meshes = new Set<AbstractMesh>();
  /**
   * The casters that may draw into a map: every caster but those that draw nothing now (`castsNoShadowDepth`: an
   * actor's root, or a caster whose every part blends), which count only in the cascades' caster bounds. The walk and
   * every map layer's list read only these; `classifyCasters` brings it up to date before each walk (without a light,
   * which has none, it holds each caster's answer from when it joined).
   */
  private readonly drawing = new Set<AbstractMesh>();
  private readonly classes: ShadowCasterClasses;
  private readonly pending = new Set<AbstractMesh>();
  /**
   * Meshes the Scene has announced as removed since they were last seen listed.
   * Removal notifies synchronously, so any other mesh we have heard of since
   * this controller began listening is still in scene.meshes without searching
   * that list.
   */
  private readonly departed = new WeakSet<AbstractMesh>();
  /**
   * Babylon queues each add notice on one ordered task queue, so the Scene can
   * still owe notices for meshes added before this controller listened, and one
   * that left the Scene in that time is not in `departed`. A marker queued at
   * construction runs after those notices and before any later one: from then
   * on a notice can only follow a removal this controller saw.
   */
  private earlierAddsNotified = false;
  /** scene.meshes.length at the last scan, and synchronous removals since. */
  private knownMeshCount = 0;
  private removedSinceScan = 0;
  private readonly spatial = new ShadowCasterList();
  private selectionCamera: Camera | null = null;
  /** The effective settings the last sync admitted by. */
  private planSettings: ShadowSettings | null = null;
  /**
   * What `planSettings` were derived from (`effectiveSettings`): the requested settings, which a change replaces, the
   * Engine's cascade support and the render mode. The same inputs keep the same settings object.
   */
  private effectiveFrom: { requested: ShadowSettings; cascades: boolean; mode: string } | null = null;
  /** The lists and decisions of each sync's admission plan, reused from one plan to the next. */
  private readonly planned = shadowAdmissionScratch();
  /** The registered lights' entries in the order they registered, as `entries` has them: what each frame walks. */
  private readonly entryList: Entry[] = [];
  /**
   * The Engine frame (`engine.frameId`) in which a sync released the atlas for one of another edge, or -1: no map is
   * built until a later frame, so the old and the resized atlas never live in the same frame.
   */
  private atlasReleasedFrame = -1;
  /** Why the shadows are smaller than the quality level's, or off (`noteRoom`); undefined with room for them. */
  roomLimit: string | undefined;
  /** `resetAllocations` was called: the next sync releases every map and the atlas. */
  private resetRequested = false;
  /** Per-map closures read their current owner; a local map can move between lights. */
  private readonly slots = new WeakMap<ShadowGenerator, ShadowMapSlot>();
  private readonly refresh = new ShadowMapRefresh();
  private readonly casterWalked = (mesh: AbstractMesh) => this.refresh.casterState(mesh);
  private readonly counters: ShadowDrawCounters = { drawCalls: 0, triangles: 0 };
  shadowDrawCalls(): number {
    return this.counters.drawCalls;
  }
  shadowTriangles(): number {
    return this.counters.triangles;
  }
  /** How the caster walks went (`ShadowMapRefresh.journalDiagnostics`). */
  journalDiagnostics(): ShadowJournalDiagnostics {
    return this.refresh.journalDiagnostics();
  }
  /** The casters the maps draw from the shared buffer (`RetainedShadowCasters`); null where none can be. */
  retainedCasters(): RetainedShadowDiagnostics | null {
    return this.maps.retained?.diagnostics() ?? null;
  }
  private readonly scene: Scene;
  /** What every map this controller builds reads and reports to: its scene, casters, slots and draw counters. */
  private readonly maps: ShadowMapContext;
  /** Views with their own sun maps. */
  private readonly views: ShadowViewMaps;
  /** The light block's path: maps of each atlas kind that hold their casters' depth variants (`warmCasterVariants`). */
  private readonly casterVariants: ShadowCasterVariants;
  constructor(scene: Scene) {
    this.scene = scene;
    this.classes = new ShadowCasterClasses(scene, (mesh) => this.spatial.touch(mesh));
    this.maps = {
      scene, spatial: this.spatial, casters: this.meshes, slots: this.slots, counters: this.counters,
      retained: RetainedShadowCasters.create(scene, (mesh) => this.refresh.casterState(mesh)),
      blendedDraws: () => this.blendedDraws,
      listCheck: {
        due: () => this.refresh.stageCheck(),
        miss: (count) => {
          this.refresh.noteStageMiss("casterLists", count);
          // Heal what the lists keep: each caster's flag from the frame's classification.
          for (const mesh of this.meshes) this.spatial.setDraws(mesh, this.drawing.has(mesh));
        },
      },
    };
    this.views = new ShadowViewMaps(this.entries, this.entryList, this.maps);
    this.casterVariants = new ShadowCasterVariants(this.maps);
    const engine = scene.getEngine();
    const restored = engine.onContextRestoredObservable.add(() => {
      this.casterVariants.dispose();
      for (const entry of this.entryList) {
        entry.failedKey = "";
        entry.recovery = null;
        entry.resetAllocation = true;
        // The atlas is empty again: a map its casters leave alone would never draw into it.
        if (entry.generator) neutralUntilRendered(entry.generator);
      }
      this.views.awaitDraws();
    });
    // What the frame's walk prepared of the casters holds until the Scene's render ends (the Scene drops the observer).
    scene.onAfterRenderObservable.add(() => {
      this.spatial.release();
      this.refresh.boundsRead(false);
    });
    this.queueUnknownMeshes();
    TimingTools.SetImmediate(() => {
      this.earlierAddsNotified = true;
    });
    scene.onNewMeshAddedObservable.add((mesh) => {
      // Babylon defers this notification. RTT-only proxies can already have
      // left the Scene before it arrives; removal must win over a stale add.
      // sync() may already have queued the mesh through the count check.
      if (
        !mesh.isDisposed() &&
        !this.knows(mesh) &&
        // Until the notices queued before construction have run, only the list
        // can tell a mesh that left before this controller listened.
        (this.earlierAddsNotified ? this.listed(mesh) : scene.meshes.includes(mesh))
      ) {
        this.departed.delete(mesh);
        queuedBy.set(mesh, this);
        this.pending.add(mesh);
      }
    });
    scene.onMeshRemovedObservable.add((mesh) => {
      this.removedSinceScan++;
      this.departed.add(mesh);
      if (this.knows(mesh)) queuedBy.delete(mesh);
      this.pending.delete(mesh);
      noteShadowReceiver(scene, mesh, false);
      // Only casters own a spatial leaf or generator render-list membership.
      if (!this.meshes.delete(mesh)) return;
      this.drawing.delete(mesh);
      this.classes.remove(mesh);
      this.spatial.remove(mesh);
      this.maps.retained?.release(mesh);
      this.forEachGenerator((generator) => generator.removeShadowCaster(mesh, false));
    });
    scene.onBeforeRenderObservable.add(() => {
      this.counters.drawCalls = 0;
      this.counters.triangles = 0;
      // Admission only: the caster walk runs from ManagedShadowsTask, before any map renders. None where it would change
      // nothing (a Scene Layer without lights): its walk over every visual feeds no map.
      if (this.admitsNothing()) this.classes.pause();
      else this.sync("admission");
    });
    // A hidden mesh casts into no map; revealed, it joins the caster lists of the maps it can reach, which draw again
    // with it: a local light's only when the mesh is within its range, a sun's always.
    const unwatchReveals = onMeshRevealed(scene, (mesh) => {
      if (!this.meshes.has(mesh)) return;
      this.forEachGenerator((generator) => {
        if (reaches(generator, mesh)) generator.getShadowMap()?.resetRefreshCounter();
      });
    });
    scene.onDisposeObservable.addOnce(() => {
      engine.onContextRestoredObservable.remove(restored);
      unwatchReveals();
      this.views.releaseAll();
      for (const entry of this.entryList) entry.generator?.dispose();
      this.casterVariants.dispose();
      this.entries.clear();
      this.entryList.length = 0;
      this.meshes.clear();
      this.drawing.clear();
      this.classes.dispose();
      this.pending.clear();
      this.refresh.dispose();
      this.spatial.dispose();
      this.maps.retained?.dispose();
      reserveSceneShadows(scene, { bytes: 0, passes: 0 });
      controllers.delete(scene);
    });
  }
  register(light: Light, requested: boolean, priority = 0): void {
    if (!(
      light instanceof DirectionalLight ||
      light instanceof PointLight ||
      light instanceof SpotLight
    ))
      return;
    let entry = this.entries.get(light);
    if (!entry) {
      entry = {
        light,
        requested,
        priority,
        generator: null,
        key: null,
        settings: null,
        mapSize: 0,
        reason: null,
        failedKey: "",
        recovery: null,
        resetAllocation: false,
        status: "disabled",
        standby: false,
        admittedAt: -Infinity,
        distanceSquared: 0,
        effectiveBias: [],
      };
      this.entries.set(light, entry);
      this.entryList.push(entry);
      light.onDisposeObservable.addOnce(() => {
        const held = this.entries.get(light);
        if (held) {
          held.generator?.dispose();
          this.entries.delete(light);
          this.entryList.splice(this.entryList.indexOf(held), 1);
        }
        this.views.forgetLight(light);
        markSceneReadinessDirty(this.scene, "shadowMap");
      });
    }
    entry.requested = requested;
    entry.priority = Number.isFinite(priority) ? priority : 0;
  }
  setParticipation(mesh: AbstractMesh, value: ShadowParticipation): void {
    const previous = mesh.metadata?.hapticShadowParticipation as
      ShadowParticipation | undefined;
    if (
      previous?.castShadows === value.castShadows &&
      previous?.receiveShadows === value.receiveShadows
    )
      return;
    mesh.metadata = {
      ...mesh.metadata,
      hapticShadowParticipation: {
        castShadows: value.castShadows,
        receiveShadows: value.receiveShadows,
      },
    };
    this.pending.add(mesh);
    for (const child of mesh.getChildMeshes()) this.pending.add(child);
  }
  /** The admitted map; standby maps are neither rendered nor admitted. */
  generator(light: Light): ShadowGenerator | null {
    const entry = this.entries.get(light);
    return entry?.standby ? null : (entry?.generator ?? null);
  }
  /**
   * Asks every caster for its depth variant of each kind of atlas map (the sun's cascades; a local light's, which a
   * spot light's tile and a point light's faces share) ahead of that kind's first shadow start, which then compiles none
   * (`ShadowCasterVariants`; Play's world presentation, in its loading frames, as its starting state poses the casters).
   * New shadow settings ask again.
   */
  warmCasterVariants(): void {
    if (!this.planSettings) this.sync();
    const settings = this.planSettings;
    if (settings?.enabled) this.casterVariants.warm(settings);
    else this.casterVariants.dispose();
  }
  /** Admitted or standby map still attached to the light, which receivers bind. */
  boundGenerator(light: Light): ShadowGenerator | null {
    return this.entries.get(light)?.generator ?? null;
  }

  /**
   * Gives `camera` (a High or Full Quality capture's, or a planar reflection's) its own sun maps: each admitted
   * sun map is mirrored with the same kind, size, cascades (at most `cascades`) and settings, keyed
   * to the camera, so materials drawn for it bind a map fitted to it as a scene
   * view there would fit one. Point and spot maps do not depend on the view and
   * stay shared. The maps follow every sync until the claim is released; each
   * takes cascade tiles of the atlas and redraws, in a pass the view draws, only when it changed (a capture's:
   * `applyViewRefresh`; a reflection's: `drawViewMaps`).
   */
  attachView(camera: Camera, cascades?: number): ViewShadows {
    if (this.scene.isDisposed) return { release: () => Promise.resolve() };
    return this.views.attach(camera, () => this.spatial.bounds(), cascades);
  }
  /**
   * The map a pass drawn for `camera` binds for `light`: the view's own sun
   * map, or else the scene view's map, which receivers drawn for `camera`
   * fall back to binding (a sun map the atlas had no room for samples
   * the scene view's; toggling the light's shadows off for the view instead
   * would rebuild every material's light defines twice a frame).
   */
  viewBoundGenerator(light: Light, camera: Camera): ShadowGenerator | null {
    if (light instanceof DirectionalLight)
      return this.views.generator(light, camera) ?? this.boundGenerator(light);
    return this.boundGenerator(light);
  }
  /** Whether `camera` holds sun maps of its own (`attachView`): none while no sun map is admitted or the atlas refuses them. */
  viewHoldsMaps(camera: Camera): boolean {
    return this.views.holdsMaps(camera);
  }
  /**
   * Whether this Engine frame is the one a sync freed the atlas in for one of another edge: every planned map waits
   * `budget-limited` for `shadow atlas resizing`, and none exists until a later frame builds the new atlas.
   */
  atlasResizing(): boolean {
    return this.atlasReleasedFrame === this.scene.getEngine().frameId;
  }
  /**
   * Applies the scene view's refresh policy to `camera`'s own sun maps (a planar reflection's, drawn by `drawViewMaps`
   * outside any frame graph): each draws again only when its fit, its light, its settings or a caster it draws changed,
   * and its passes describe where, as the scene view's maps' do, so they change no other reflection's image elsewhere.
   * Run with the camera placed, and projecting, as its maps fit to it. True when one has not drawn yet or would draw
   * differently from its last pass: what the camera's pass drew with them is out of date.
   */
  viewMapsDue(camera: Camera): boolean {
    let due = false;
    this.views.forEachMapOf(camera, ({ generator }) => {
      const map = generator.getShadowMap();
      if (!map) return;
      this.refresh.apply(generator, false);
      if (awaitsFirstDraw(generator) || refreshDue(map) || !shadowMapChanges(map).region.empty) due = true;
    });
    return due;
  }
  /**
   * Applies the scene view's refresh policy to a High or Full Quality capture's own sun map (`attachView`), from its
   * shadows task, with the capture's camera projecting as the map fits to it: the map's gate then passes only when it
   * has not drawn or would draw differently from its last pass, as the scene view's maps' does.
   */
  applyViewRefresh(generator: ShadowGenerator): void {
    this.refresh.apply(generator);
  }
  /**
   * Draws `camera`'s own sun maps that are due (`viewMapsDue`) now, outside any frame graph, before the pass that
   * samples them (a planar reflection's), with the scene view's camera active, and restores the view's render state.
   * A map's first draw waits for its casters' depth variants: until then it samples neutrally. Run as `viewMapsDue`.
   */
  drawViewMaps(camera: Camera): void {
    const scene = this.scene;
    if (scene.isDisposed || !scene.shadowsEnabled || !scene.renderTargetsEnabled) return;
    this.views.forEachMapOf(camera, ({ generator }) => {
      const map = generator.getShadowMap();
      const light = generator.getLight();
      if (!map || !light.isEnabled() || !light.shadowEnabled) return;
      this.refresh.apply(generator, false);
      if (awaitsFirstDraw(generator) && !withSceneReadinessState(scene, () => map.isReadyForRendering())) return;
      if (!map._shouldRender()) return;
      drawBorrowedTarget(scene, map, () => withSceneReadinessState(scene, () => {
        const engine = scene.getEngine();
        engine.setDepthBuffer(true);
        engine.setDepthWrite(true);
        // As a view's shadows task draws its maps (`FrameGraphContext.renderUnmanaged`).
        scene.incrementRenderId();
        scene.resetCachedMaterial();
        scene._intermediateRendering = true;
        map.render();
      }), VIEW_MAP_DRAW);
    });
  }
  /** Last completed map pass, bounded to the admitted faces/cascades. */
  effectiveBias(light: Light): readonly EffectiveShadowBias[] {
    return this.entries.get(light)?.effectiveBias ?? [];
  }
  /**
   * Refreshes admitted maps after the owning renderer updates caster transforms.
   * This is the one caster walk of a rendered frame: it runs immediately before
   * Babylon's render-once gate consumes each map, so no later change is missed.
   */
  refreshShadowMaps(): void {
    if (!this.holdsGenerator()) return;
    // A caged caster's bounds must hold its cage's deformation where the walk and the maps read them: a root moved by
    // an observer after the cages' own before-render one would otherwise leave them a frame behind.
    flushSceneLatticeDeformers(this.scene);
    this.classifyCasters();
    this.refresh.syncCasters(this.scene, this.drawing);
    this.maps.retained?.beginFrame(this.refresh);
    // From the walk to the end of this Scene render no caster moves, shows or hides: the layers' lists read them once.
    this.spatial.prepare(this.casterWalked, this.refresh);
    this.refresh.boundsRead(true);
    // A sync("admission") skips the walk, so frozen cascade caster bounds follow it here.
    let casterBounds: ReturnType<ShadowCasterList["bounds"]>;
    if (this.holdsSun()) {
      casterBounds = this.spatial.bounds();
      readSunReceivers(this.scene, casterBounds?.min.y, this.views.fallsBack());
    }
    for (let index = 0; index < this.entryList.length; index += 1) {
      const entry = this.entryList[index]!;
      if (!entry.generator || entry.standby) continue;
      if (entry.generator instanceof CascadedShadowGenerator) {
        casterBounds ??= this.spatial.bounds();
        if (casterBounds)
          entry.generator.shadowCastersBoundingInfo.reConstruct(
            casterBounds.min,
            casterBounds.max,
          );
      }
      fitLocalShadowDepth(entry.generator.getLight(), this.scene.activeCamera);
      this.refresh.apply(entry.generator);
    }
    // A view's maps draw later in this frame, from its own pass, when their refresh policy finds them changed.
    this.viewBounds = casterBounds;
    this.views.forEachMap(this.boundViewMap);
    this.viewBounds = undefined;
  }
  /** The casters' bounds the view maps under way take, read once for all of them. */
  private viewBounds: ReturnType<ShadowCasterList["bounds"]>;
  private readonly boundViewMap = ({ generator }: ViewMap): void => {
    if (!(generator instanceof CascadedShadowGenerator)) return;
    const bounds = this.viewBounds ??= this.spatial.bounds();
    if (bounds) generator.shadowCastersBoundingInfo.reConstruct(bounds.min, bounds.max);
  };
  /** Whether a sun map is drawn, the scene view's or a view's own. */
  private holdsSun(): boolean {
    for (let index = 0; index < this.entryList.length; index += 1) {
      const entry = this.entryList[index]!;
      if (entry.generator instanceof CascadedShadowGenerator && !entry.standby) return true;
    }
    return false;
  }
  /**
   * Reads whether each caster may draw (`castsNoShadowDepth`), before a walk: geometry applied or released, a level of
   * detail added, or its parts coming to blend or to stop blending moves it in or out of `drawing` in the frame it
   * happens (`ShadowCasterClasses`).
   */
  private classifyCasters(): void {
    this.blends = false;
    this.forEachGenerator(this.noteBlending);
    const blended = this.blendedDraws = this.blends;
    const misses = this.classes.misses;
    this.classes.classify(blended, this.casterDraws);
    this.refresh.noteStale("casterClasses", this.classes.misses - misses);
  }
  /**
   * Whether some map draws blended parts (`transparencyShadow`, which no Haptic map sets): then a caster whose every
   * part blends may draw. Read by `classifyCasters`, and by the maps' full list check (`ShadowMapContext.blendedDraws`).
   */
  private blendedDraws = false;
  /** As `blendedDraws`, while `classifyCasters` reads the maps. */
  private blends = false;
  private readonly noteBlending = (generator: ShadowGenerator): void => {
    if (generator.transparencyShadow) this.blends = true;
  };
  private readonly casterDraws = (mesh: AbstractMesh, noDepth: boolean): void => {
    const draws = !noDepth;
    if (draws === this.drawing.has(mesh)) return;
    if (draws) this.drawing.add(mesh);
    else this.drawing.delete(mesh);
    this.spatial.setDraws(mesh, draws);
  };
  /** Authored request, independent of admission, visibility and global shadow enablement. */
  requestsShadow(light: Light): boolean {
    return this.entries.get(light)?.requested ?? false;
  }
  /** The authored Shadow Priority admission ranks `light` by (`register`); 0 for a light never registered. */
  shadowPriority(light: Light): number {
    return this.entries.get(light)?.priority ?? 0;
  }
  /** Whether a mesh waits for a sync to apply its shadow participation (`setParticipation`, or a mesh just added). */
  hasPendingParticipation(): boolean {
    return this.pending.size > 0;
  }
  /** A sync was asked for (`requestSync`) and none has run since. */
  private syncRequested = false;
  /**
   * Asks for one admission sync once the current task's work is done (a microtask), so a shadow input changed outside a
   * sync (a light's request, priority, enabled state or range; a mesh's participation) is admitted before the next
   * frame's readiness probe and render. Requests coalesce and any sync meets them: a batch of commands costs at most one
   * sync, and none when a sync ran after the last request. The caster walk stays the frame's (`refreshShadowMaps`).
   */
  requestSync(): void {
    if (this.syncRequested) return;
    this.syncRequested = true;
    queueMicrotask(() => {
      if (this.syncRequested) this.sync("admission");
    });
  }
  limits(): string[] {
    const limits = new Set<string>(this.roomLimit ? [this.roomLimit] : []);
    for (const entry of this.entryList)
      if (entry.reason) limits.add(entry.reason);
    return [...limits];
  }
  /** What the shared ledger's room made of the shadows the lights ask for; warns once as it changes. */
  private noteRoom(budget: ShadowAdmissionBudget, plan: ShadowAdmissionPlan): void {
    const { levelEdge } = budget;
    const asked = levelEdge !== undefined && plan.decisions.some(({ status }) => status === "active" || status === "budget-limited");
    const limit = !asked ? undefined : budget.passes === 0
      ? "Shadows are off for lack of render memory."
      : `Shadow maps are smaller for lack of render memory: a ${budget.atlasEdge} atlas instead of ${levelEdge}.`;
    if (limit && limit !== this.roomLimit) console.warn(`[render] ${limit}`);
    this.roomLimit = limit;
  }
  /** Faces drawn and bytes held: the scene view's maps and every view's own. */
  metrics(): { passes: number; bytes: number } {
    let passes = 0;
    this.views.forEachMap((map) => {
      passes += map.passes;
    });
    for (const { generator, standby } of this.entryList)
      if (generator && !standby) passes += generatorPasses(generator);
    // The atlas whole; its tiles hold none of their own.
    return { passes, bytes: shadowAtlasBytes(this.scene) };
  }
  /**
   * The effective settings for these inputs (`effectiveShadowSettings`): the last sync's object while they are the
   * last sync's, so a sync's comparisons of settings find the same object and serialise nothing.
   */
  private effectiveSettings(requested: ShadowSettings, cascades: boolean, mode: "pbr" | "cel"): ShadowSettings {
    const from = this.effectiveFrom;
    if (this.planSettings && from && from.requested === requested && from.cascades === cascades && from.mode === mode)
      return this.planSettings;
    this.effectiveFrom = { requested, cascades, mode };
    return effectiveShadowSettings(requested, cascades, mode).settings;
  }
  /**
   * Whether a `sync("admission")` would change nothing now (a Scene Layer's, whose visuals register no light): no light
   * registered or in the Scene, no mesh waiting to be classified or unseen, no map (a view's, the caster warm-up's or
   * the atlas), and the camera and settings the last sync planned with. Such a sync plans nothing, releases nothing and
   * writes the same empty reservation again; without a light no sync classifies the casters (`classifyCasters`), and the
   * first one with a light does before it plans.
   */
  admitsNothing(): boolean {
    const scene = this.scene;
    if (this.entries.size || this.pending.size || scene.lights.length) return false;
    if (scene.meshes.length !== this.knownMeshCount - this.removedSinceScan) return false;
    if (!this.planSettings || this.selectionCamera !== scene.activeCamera) return false;
    if (this.casterVariants.isBuilt() || liveShadowAtlasEdge(scene) !== 0) return false;
    // The inputs `effectiveSettings` would find unchanged, read without recording them.
    const state = sceneRenderingSettings(scene), from = this.effectiveFrom;
    if (!from || from.requested !== state.shadows || from.cascades !== scene.getEngine()._features.supportCSM || from.mode !== state.mode)
      return false;
    return this.views.idleWith(this.planSettings);
  }
  /** Whether the Scene lists the mesh; only a mesh that has left needs the search. */
  private listed(mesh: AbstractMesh): boolean {
    return !this.departed.has(mesh) || this.scene.meshes.includes(mesh);
  }
  /** Whether the Scene's mesh was already queued once; a removal forgets it, so one added again is queued again. */
  private knows(mesh: AbstractMesh): boolean {
    return queuedBy.get(mesh) === this;
  }
  private queueUnknownMeshes(): void {
    for (const mesh of this.scene.meshes) {
      if (this.knows(mesh)) continue;
      this.departed.delete(mesh);
      queuedBy.set(mesh, this);
      this.pending.add(mesh);
    }
    this.knownMeshCount = this.scene.meshes.length;
    this.removedSinceScan = 0;
  }
  diagnostics(lights: readonly Light[] = lightsInCreationOrder(this.scene.lights)) {
    return lights.map((light) => shadowLightRow(light, this.entries.get(light)));
  }
  /**
   * "full" also walks every caster and re-applies each map's refresh policy.
   * "admission" leaves both to refreshShadowMaps(), which runs before every map
   * render; it still walks when it must read caster state itself (a new map or
   * a changed directional distance).
   *
   * Returns whether the sync changed shadow allocation or caster participation: a map built, released, moved, put on
   * or taken off standby, a view's map built or dropped, caster flags or membership applied, or receiver defines
   * dirtied. False means the lights, their maps and the receivers' defines are as the sync found them.
   */
  sync(mode: "full" | "admission" = "full"): boolean {
    const scene = this.scene;
    this.syncRequested = false;
    if (scene.isDisposed) return false;
    syncDirectionalLightPolicy(scene);
    // Babylon pushes a mesh synchronously but notifies it on a later task, and
    // a frame can render first. Removals notify synchronously, so a length
    // that is not the last scan minus those removals means an unnotified add.
    if (scene.meshes.length !== this.knownMeshCount - this.removedSinceScan)
      this.queueUnknownMeshes();
    const hadPending = this.pending.size > 0;
    if (hadPending) this.applyPending();
    const pass: SyncPass = { changed: hadPending, castersCurrent: false, casterBounds: undefined };
    // Without a map nothing reads caster state, so the walk waits for the first
    // allocation; kept snapshots make the late walk report only real changes.
    const holding = this.holdsGenerator();
    pass.castersCurrent = holding && mode === "full";
    // Nor does anything read which casters draw while no light could ask for a map (a Scene Layer's, each time a visual
    // joins): the first sync with a light asks them all.
    if (!holding && this.entries.size === 0 && scene.lights.length === 0 && !this.casterVariants.isBuilt()) this.classes.pause();
    else if (pass.castersCurrent || !holding) this.classifyCasters();
    if (pass.castersCurrent) this.refresh.syncCasters(scene, this.drawing);
    else if (!holding) this.refresh.dropRemovedCasters(this.drawing);
    if (pass.castersCurrent) pass.casterBounds = this.spatial.bounds();
    const state = sceneRenderingSettings(scene);
    const requested = state.shadows;
    const engineSupportsCascades = scene.getEngine()._features.supportCSM;
    const settings = this.effectiveSettings(requested, engineSupportsCascades, state.mode);
    this.planSettings = settings;
    if (settings.enabled) this.casterVariants.follow(settings);
    else this.casterVariants.dispose();
    const camera = scene.activeCamera;
    camera?.getViewMatrix();
    const previousCamera = this.selectionCamera;
    this.selectionCamera = camera;
    const selectionTime = performance.now();
    const budget = readShadowAdmissionBudget(scene, settings);
    const plan = planShadowAdmission({
      entries: this.entryList,
      settings,
      camera,
      previousCamera,
      at: selectionTime,
      budget,
      measure: cameraDistanceSquared,
    }, this.planned);
    // Read before the plan is applied, which clears each active entry's own flag.
    const resetAll = this.resetRequested;
    this.resetRequested = false;
    applyShadowAdmission(plan);
    const { planned, admitted, atlasEdge } = plan;
    this.noteRoom(budget, plan);
    // Release incompatible and retired maps before reserving/constructing their
    // replacements; old and new sets must never overlap outside this envelope.
    // A local map that only lost camera admission stays allocated for reuse,
    // unless it is in an atlas of another edge: it serves no planned map there and would keep that atlas alive.
    const engine = scene.getEngine();
    if (resetAll) {
      // `renderreset shadows`: every map goes, the views' own included, and the empty atlas with them. The planned maps
      // wait `shadow atlas resizing` until a later Engine frame makes the atlas again, as for an atlas of another edge.
      const held = liveShadowAtlasEdge(scene) !== 0;
      for (const entry of this.entryList) this.release(entry, pass);
      if (this.views.yieldAtlasTiles()) pass.changed = true;
      releaseEmptyShadowAtlas(scene);
      if (held && liveShadowAtlasEdge(scene) === 0) this.atlasReleasedFrame = engine.frameId;
    }
    const heldEdge = liveShadowAtlasEdge(scene);
    // The atlas a disposed Scene parked on the Engine (`discardParkedShadowAtlas`) waits for a Scene that asks for shadows:
    // one that asks for none frees it at once, and one that holds no atlas frees one of another edge a frame before it
    // makes its own, as for its own atlas below.
    if (parkedShadowAtlasEdge(engine) !== 0) {
      let asks = false;
      for (const entry of this.entryList) if (entry.requested) asks = true;
      if (!settings.enabled || !asks) discardParkedShadowAtlas(engine);
      else if (heldEdge === 0 && discardParkedShadowAtlas(engine, atlasEdge)) this.atlasReleasedFrame = engine.frameId;
    }
    // Mostly none: a light whose map another one may take over, or that keeps it on standby.
    let donors: Entry[] | null = null;
    for (let index = 0; index < this.entryList.length; index += 1) {
      const entry = this.entryList[index]!;
      if (entry.status === "active" && entry.generator &&
        matchesAllocationKey(entry.key, entry.mapSize, entry.light, settings.cascades, atlasEdge, SHADOW_HALF_TILE_CASCADES[settings.profile],
          settings.firstCascadeScale)) {
        if (entry.standby) {
          entry.standby = false;
          entry.admittedAt = selectionTime;
          neutralUntilRendered(entry.generator);
          pass.changed = true;
        }
        continue;
      }
      if (entry.status !== "active" && entry.generator instanceof AtlasShadowGenerator &&
        !entry.resetAllocation && entry.key?.atlasEdge === atlasEdge)
        (donors ??= []).push(entry);
      else this.release(entry, pass);
    }
    // The views' atlas mirrors of maps released above go too, before a replacement could need their tiles.
    if (this.views.prune()) pass.changed = true;
    // An atlas of another edge (another quality level's, or a sun's growth coming or going) is empty now and goes in
    // this frame; the maps planned into the new one wait `budget-limited` until a later Engine frame builds it, so the
    // two never live in the same frame. A GPU process that frees storage once the frame's commands finish would
    // otherwise hold both.
    if (heldEdge !== 0 && heldEdge !== atlasEdge) {
      releaseEmptyShadowAtlas(scene);
      // An atlas a tile still holds stays, and the first new map's allocation fails on it, rather than every map
      // waiting for it.
      if (liveShadowAtlasEdge(scene) === 0) this.atlasReleasedFrame = engine.frameId;
    }
    const atlasResizing = this.atlasResizing();
    if (donors) this.reuseMaps(donors, plan, budget, settings, selectionTime, pass);
    reserveSceneShadows(this.scene, admitted);
    // An atlas grown for the sun's tiles (`sunShadowAtlasEdge`) that its first map could not allocate: the device
    // cannot hold it, whatever its texture limit says. The sun asks for half its map from the next sync, which plans a
    // smaller atlas, and no other map is built in this one.
    const grown = atlasEdge > budget.atlasEdge;
    let atlasRefused = false;
    // One scene-wide light invalidation covers every retained generator's defines.
    let materialsDirty = false;
    for (let index = 0; index < this.entryList.length; index += 1) {
      const entry = this.entryList[index]!;
      if (entry.status !== "active") continue;
      const directionalLight = entry.light instanceof DirectionalLight;
      let mapSize = entry.mapSize;
      const previousSettings = entry.settings;
      entry.settings = settings;
      if (entry.generator) {
        applyShadowSettings(entry.generator, settings);
        // Fade and automatic bias reach Haptic's Materials as HapticLights uniform values, read at every draw, so no
        // define changes. The light-dirty mark only serves a Babylon light block, which no engine Material has.
        if (!materialsDirty && ((entry.generator instanceof CascadedShadowGenerator &&
            previousSettings?.fadeFraction !== settings.fadeFraction) ||
            (directionalLight && previousSettings?.autoBias !== settings.autoBias))) {
          materialsDirty = true;
          pass.changed = true;
          scene.markAllMaterialsAsDirty(Material.LightDirtyFlag);
          markSceneReadinessDirty(scene, "shadowMap");
          invalidateShadowReceiverHandoffs(scene);
        }
        // CSM freezes caster bounds; retained owners refresh them every sync.
        if (entry.generator instanceof CascadedShadowGenerator) {
          entry.generator.shadowMaxZ = settings.distance;
          const { casterBounds } = pass;
          if (casterBounds) entry.generator.shadowCastersBoundingInfo.reConstruct(casterBounds.min, casterBounds.max);
        }
        continue;
      }
      if (atlasRefused || atlasResizing) {
        entry.status = "budget-limited";
        entry.reason = atlasResizing ? "shadow atlas resizing" : "shadow atlas space";
        continue;
      }
      // A map is built here, or its allocation fails and its status says so.
      pass.changed = true;
      // The first map reads caster state, bounds and spatial queries from here on.
      this.currentCasters(pass);
      // Halving is bounded by the normalized 8192 maximum and 256 floor. Failed
      // attempts are fully released before smaller maps reuse the reservation.
      while (mapSize >= 256) {
        const cleanup = shadowAllocationCheckpoint(scene);
        const makesAtlas = !shadowAtlasRenderTarget(scene);
        try {
          const generator = createShadowGenerator(this.maps, entry, mapSize, settings, null, pass.casterBounds, atlasEdge);
          entry.generator = generator;
          // Receivers may bind the new map before its first draw (a view keeps drawing while its casters compile).
          neutralUntilRendered(generator);
          markSceneReadinessDirty(scene, "shadowMap");
          invalidateShadowReceiverHandoffs(scene);
          entry.admittedAt = selectionTime;
          entry.mapSize = mapSize;
          entry.key = allocationKey(mapSize, entry.light, settings.cascades, atlasEdge, SHADOW_HALF_TILE_CASCADES[settings.profile],
          settings.firstCascadeScale);
          entry.failedKey = "";
          if (entry.recovery)
            entry.reason = "shadow map reduced after allocation failure";
          break;
        } catch (error) {
          const requestKey = allocationRequestKey(entry.light, settings);
          const reason = entry.reason;
          entry.failedKey = requestKey;
          entry.status = "allocation-failed";
          entry.reason =
            "shadow allocation failed at minimum size; awaiting settings change or context recovery";
          const failures: unknown[] = [error];
          try {
            cleanup(entry.light.getShadowGenerator());
          } catch (cleanupError) {
            failures.push(cleanupError);
          }
          if (failures.length > 1) {
            entry.reason = "shadow allocation cleanup failed";
            throw new AggregateError(
              failures,
              "Shadow allocation and resource cleanup failed",
              { cause: error },
            );
          }
          // Standby maps are optional reuse; free them before reducing an admitted map. The views' maps give way too.
          let reclaimed = false;
          for (const other of this.entryList) {
            if (!other.standby) continue;
            this.release(other, pass);
            reclaimed = true;
          }
          if (this.views.yieldAtlasTiles()) reclaimed = true;
          if (reclaimed) {
            entry.failedKey = "";
            entry.status = "active";
            entry.reason = reason;
            continue;
          }
          if (grown && makesAtlas) {
            const sun = planned.find((other) => other.light instanceof DirectionalLight)!;
            sun.recovery = {
              requestKey: allocationRequestKey(sun.light, settings),
              mapSize: sun.mapSize / 2,
              error: error instanceof Error ? error.message : String(error),
            };
            entry.failedKey = "";
            entry.status = "budget-limited";
            entry.reason = "shadow atlas space";
            atlasRefused = true;
            break;
          }
          mapSize /= 2;
          entry.recovery = {
            requestKey,
            mapSize,
            error: error instanceof Error ? error.message : String(error),
          };
        }
      }
      if (entry.generator) entry.status = "active";
    }
    // Failed constructors own no allocation. The atlas is counted whole, once, while it holds a map.
    releaseEmptyShadowAtlas(scene);
    const atlasBytes = shadowAtlasBytes(scene);
    const live: ShadowCost = {
      bytes: atlasBytes, passes: 0, exempt: atlasBytes - Math.min(atlasBytes, budget.atlasEdge ** 2 * SHADOW_ATLAS_BYTES_PER_TEXEL),
    };
    for (let index = 0; index < this.entryList.length; index += 1) {
      const entry = this.entryList[index]!;
      if (entry.generator && !entry.standby) live.passes += generatorPasses(entry.generator);
    }
    // An atlas that waits for the next frame keeps its room meanwhile: a view's graph built now must not take it.
    reserveSceneShadows(scene, atlasResizing ? { ...admitted, passes: live.passes } : live);
    for (let index = 0; index < this.entryList.length; index += 1) {
      const entry = this.entryList[index]!;
      if (!entry.generator || entry.standby) continue;
      fitLocalShadowDepth(entry.generator.getLight(), scene.activeCamera);
      // Without a walk this sync, apply() would compare stale caster state.
      if (pass.castersCurrent) this.refresh.apply(entry.generator);
    }
    // Views mirror the maps admitted above, after their releases and replacements.
    this.viewPass = pass;
    try {
      if (this.views.sync(settings, this.passBounds, atlasEdge)) pass.changed = true;
    } finally {
      this.viewPass = null;
    }
    return pass.changed;
  }
  /** The sync whose view maps are under way, for `passBounds`. */
  private viewPass: SyncPass | null = null;
  /** The casters' bounds as the sync under way reads them: only a view that builds a map asks. */
  private readonly passBounds = (): ReturnType<ShadowCasterList["bounds"]> => {
    const pass = this.viewPass!;
    this.currentCasters(pass);
    return pass.casterBounds;
  };
  /** Walks the casters for a sync that has not, before it reads their state. */
  private currentCasters(pass: SyncPass): void {
    if (pass.castersCurrent) return;
    pass.castersCurrent = true;
    this.classifyCasters();
    this.refresh.syncCasters(this.scene, this.drawing);
    pass.casterBounds = this.spatial.bounds();
  }
  /** Gives an entry's map up, in a sync. */
  private release(entry: Entry, pass: SyncPass): void {
    if (entry.generator) {
      entry.generator.dispose();
      markSceneReadinessDirty(this.scene, "shadowMap");
      invalidateShadowReceiverHandoffs(this.scene);
      pass.changed = true;
    }
    entry.generator = null;
    entry.standby = false;
    entry.effectiveBias.length = 0;
    entry.key = null;
  }
  /**
   * Applies the shadow participation of every mesh that waits for it (`setParticipation`, or a mesh just added). Its own
   * function: what its closures hold is made at every call, and most syncs have none waiting.
   */
  private applyPending(): void {
    const scene = this.scene;
    // Whether a pending mesh came out receiving differently, or joined or left the casters: what changes a Material
    // variant or a map's list. A pool member that changes moves to another group, which marks readiness itself.
    const applied: AbstractMesh[] = [];
    const leaveCasters = (mesh: AbstractMesh) => {
      if (!this.meshes.delete(mesh)) return;
      this.drawing.delete(mesh);
      this.classes.remove(mesh);
      applied.push(mesh);
      this.spatial.remove(mesh);
      this.maps.retained?.release(mesh);
      this.forEachGenerator((generator) => generator.removeShadowCaster(mesh, false));
    };
    const setFlags = (mesh: AbstractMesh, receives: boolean, casts: boolean) => {
      const received = mesh.receiveShadows;
      setMeshShadowFlags(mesh, receives, casts);
      if (mesh.receiveShadows !== received) applied.push(mesh);
    };
    for (const mesh of this.pending) {
      if (mesh.isDisposed() || !this.listed(mesh)) continue;
      // Shadow maps draw the selected level through its master caster, and a
      // level mirrors its master's receiveShadows.
      if (mesh.isBlocked) {
        noteShadowReceiver(scene, mesh, false);
        leaveCasters(mesh);
        continue;
      }
      if (!participatesInShadows(mesh)) {
        setFlags(mesh, false, false);
        noteShadowReceiver(scene, mesh, false);
        leaveCasters(mesh);
        continue;
      }
      const participation = authoredShadowParticipation(mesh);
      const casts = participation.castShadows !== false && !neverCastsShadows(mesh);
      // A pool member receives and casts as its group does: it moves to the group that matches.
      setFlags(mesh, participation.receiveShadows !== false, casts || participation.spawnStandIn === true);
      noteShadowReceiver(scene, mesh, !casts && participation.receiveShadows !== false);
      if (!casts) {
        leaveCasters(mesh);
        continue;
      }
      if (!this.meshes.has(mesh)) applied.push(mesh);
      this.meshes.add(mesh);
      this.spatial.add(mesh);
      this.classes.add(mesh);
      this.casterDraws(mesh, castsNoShadowDepth(mesh, this.blendedDraws));
      this.spatial.setDraws(mesh, this.drawing.has(mesh));
      partitionShadowGeometry(mesh);
      this.forEachGenerator((generator) => generator.addShadowCaster(mesh, false));
    }
    this.pending.clear();
    // Caster participation and receiveShadows changed material defines or map
    // membership; cached strict readiness no longer applies. A pending mesh that came out as it was (one that neither
    // casts nor receives, one queued twice) changed neither. Only those meshes' variants and their maps' lists changed.
    if (applied.length) markSceneReadinessDirty(scene, "shadowCasters", applied);
  }
  /**
   * Hands maps whose lights lost them (`donors`) to the planned lights without one, and keeps the rest on standby while
   * the pool and the budgets have room for them.
   */
  private reuseMaps(
    donors: Entry[], { planned, admitted, atlasEdge }: ShadowAdmissionPlan, budget: ShadowAdmissionBudget, settings: ShadowSettings,
    selectionTime: number, pass: SyncPass,
  ): void {
    const scene = this.scene;
    // Only map moves and standby retention compare serialized settings, by value: a level label (Custom, then the
    // level again) keeps every standby map.
    const settingsKey = shadowSettingsKey(settings);
    // Hand a retained map to a same-kind winner instead of constructing one.
    // Farther donors are least likely to return.
    donors.sort((a, b) => b.distanceSquared - a.distanceSquared);
    for (const entry of planned) {
      if (entry.status !== "active" || entry.generator || entry.light instanceof DirectionalLight)
        continue;
      const index = donors.findIndex((donor) =>
        matchesAllocationKey(donor.key, entry.mapSize, entry.light, settings.cascades, atlasEdge, SHADOW_HALF_TILE_CASCADES[settings.profile],
          settings.firstCascadeScale) &&
        (donor.generator as AtlasShadowGenerator).canMoveTo(entry.light as LocalShadowLight));
      if (index < 0) continue;
      const [donor] = donors.splice(index, 1) as [Entry];
      const generator = donor.generator as AtlasShadowGenerator;
      generator.moveTo(entry.light as LocalShadowLight);
      pass.changed = true;
      // Same-kind lights exchange shader light indices, so receivers keep their
      // defines and effects. Otherwise dirty them as construction/disposal would.
      if (shadowSettingsKey(donor.settings) !== settingsKey ||
        !exchangeShadowReceivers(scene, donor.light, entry.light)) {
        invalidateShadowReceiverHandoffs(scene);
        donor.light._markMeshesAsLightDirty();
        entry.light._markMeshesAsLightDirty();
        markSceneReadinessDirty(scene, "shadowMap");
      }
      entry.generator = generator;
      entry.key = donor.key;
      // The retained-owner path compares against the settings this map last applied.
      entry.settings = donor.settings;
      entry.standby = false;
      entry.failedKey = "";
      entry.admittedAt = selectionTime;
      entry.effectiveBias.length = 0;
      donor.generator = null;
      donor.standby = false;
      donor.key = null;
      donor.effectiveBias.length = 0;
      this.slots.get(generator)!.entry = entry;
      neutralUntilRendered(generator);
    }
    // Remaining donors keep their receiver defines on standby while the pool,
    // memory budgets allow; authored, eligibility and settings
    // changes still release immediately.
    let pooled = 0;
    for (const entry of this.entryList)
      if (entry.status === "active" && !(entry.light instanceof DirectionalLight)) pooled++;
    // Standby maps are optional reuse within the scene's room.
    const standbyBudget = Math.max(0, Math.min(budget.bytes, availableSceneShadowBytes(scene)));
    for (const entry of donors.reverse()) {
      const generator = entry.generator!;
      // The light block's selection dropped this light for camera distance: it is
      // camera-rejected like a budget-limited one. Releasing its map would
      // dispose the generator, and readmission would rebuild every caster's
      // depth effect. Its "disabled" status hides a withdrawn request, so
      // check what the candidate filter would have said.
      const forwardLimited =
        entry.status === "disabled" &&
        entry.requested &&
        settings.enabled &&
        isForwardLightExcluded(entry.light);
      if (
        (entry.status !== "outside-relevant-area" &&
          entry.status !== "budget-limited" &&
          !forwardLimited) ||
        shadowSettingsKey(entry.settings) !== settingsKey ||
        pooled >= settings.maxLocalLights ||
        admitted.bytes - (admitted.exempt ?? 0) > standbyBudget
      ) {
        this.release(entry, pass);
        continue;
      }
      pooled++;
      if (entry.standby) continue;
      entry.standby = true;
      pass.changed = true;
      entry.effectiveBias.length = 0;
      generator.setDarkness(NEUTRAL_DARKNESS);
      setAwaitingFirstDraw(generator, false);
      // A continuous caster would otherwise keep redrawing the neutral map.
      const map = generator.getShadowMap();
      if (map && map.refreshRate !== RenderTargetTexture.REFRESHRATE_RENDER_ONCE)
        map.refreshRate = RenderTargetTexture.REFRESHRATE_RENDER_ONCE;
    }
  }
  /**
   * Debug (`renderreset shadows`): the next admission releases every map, the views' own included, and the atlas with
   * them; a later Engine frame makes the atlas and the maps again (`shadowAtlasGeneration` grows by one).
   */
  resetAllocations(): void {
    this.resetRequested = true;
    for (const entry of this.entryList) entry.resetAllocation = true;
    markSceneReadinessDirty(this.scene, "shadowMap");
  }
  /**
   * Releases every map now, the views' own included, and parks the emptied atlas on the Engine (`parkEmptyShadowAtlas`)
   * for the next Scene that builds one of its edge: a view paused under Play holds no shadow memory, and Play's Scene
   * takes its atlas instead of allocating a second. The view's next sync builds its maps again, taking the atlas back.
   * Call only while nothing draws the Scene. Whether anything was released.
   */
  releaseMaps(): boolean {
    let released = false;
    for (const entry of this.entryList) {
      if (entry.generator) {
        entry.generator.dispose();
        released = true;
      }
      entry.generator = null;
      entry.standby = false;
      entry.effectiveBias.length = 0;
      entry.key = null;
    }
    if (this.views.yieldAtlasTiles()) released = true;
    if (liveShadowAtlasEdge(this.scene) !== 0) {
      parkEmptyShadowAtlas(this.scene);
      released = true;
    }
    // Play's Scene admits lights against what the Engine's other Scenes hold: a paused view holds none.
    reserveSceneShadows(this.scene, { bytes: 0, passes: 0 });
    if (released) {
      markSceneReadinessDirty(this.scene, "shadowMap");
      invalidateShadowReceiverHandoffs(this.scene);
    }
    return released;
  }
  /**
   * The maps held now, standby ones left out and the views' own included, and how many of them redraw every frame
   * (the `gpuprobe` shadow counters).
   */
  refreshCensus(): { maps: number; continuous: number } {
    const census = { maps: 0, continuous: 0 };
    const count = (generator: ShadowGenerator) => {
      const map = generator.getShadowMap();
      if (!map) return;
      census.maps += 1;
      if (map.refreshRate !== RenderTargetTexture.REFRESHRATE_RENDER_ONCE) census.continuous += 1;
    };
    for (const entry of this.entryList) if (entry.generator && !entry.standby) count(entry.generator);
    this.views.forEachMap(({ generator }) => count(generator));
    return census;
  }
  /**
   * Switches one part of shadow drawing off or back on (`shadowdebug`); true when that changed it. Every map then
   * draws again, so a map that draws once shows the switch too.
   */
  setDebug(part: ShadowDebugPart, enabled: boolean): boolean {
    if (!writeSceneShadowDebug(this.scene, part, enabled)) return false;
    // `fulltiles`: the next admission builds every map again at its new size in the same atlas; a map kept at a size
    // smaller than it asks for would otherwise stay at the half size once the full tiles are back.
    if (part === "fulltiles") for (const entry of this.entryList) entry.resetAllocation = true;
    this.forEachGenerator((generator) => generator.getShadowMap()?.resetRefreshCounter());
    return true;
  }
  /** Every allocated map: the scene view's (admitted or standby) and every view's own. */
  private forEachGenerator(action: (generator: ShadowGenerator) => void): void {
    for (let index = 0; index < this.entryList.length; index += 1) {
      const { generator } = this.entryList[index]!;
      if (generator) action(generator);
    }
    this.views.forEachGenerator(action);
  }
  /** Caster state only drives allocated maps (admitted or standby) and their spatial queries. */
  private holdsGenerator(): boolean {
    for (let index = 0; index < this.entryList.length; index += 1) if (this.entryList[index]!.generator) return true;
    return false;
  }
}

/**
 * Whether a caster at `mesh` can draw into `generator`'s map: a local light's within its range (and a spot light's
 * shadow cone, `spotShadowCone`), a sun's always.
 */
function reaches(generator: ShadowGenerator, mesh: AbstractMesh): boolean {
  const light = generator.getLight();
  if (light instanceof DirectionalLight || !("range" in light) || !Number.isFinite(light.range)) return true;
  const cone = light instanceof SpotLight ? spotShadowCone(light.getShadowDirection(0), light.angle * (light.shadowAngleScale || 1)) : null;
  return casterWithinShadowRange(mesh, (light as LocalShadowLight).getAbsolutePosition(), light.range as number, cone);
}

/** What one sync finds on its way: whether it changed a map or a caster, and the casters once it has walked them. */
type SyncPass = { changed: boolean; castersCurrent: boolean; casterBounds: ReturnType<ShadowCasterList["bounds"]> };

/** Internal renderer lookup; observing a scene never installs a second owner. */
export function findSceneShadowController(scene: Scene): SceneShadowController | undefined {
  return controllers.get(scene);
}

/**
 * The caster walks (`ShadowMapRefresh.syncCasters`) `scene`'s shadow controller has run, and the casters they held,
 * summed; zero without a controller, and none is made. Test tooling reads it around Engine frames to tell the frame's
 * own walk from walks outside it.
 */
export function shadowCasterWalks(scene: Scene): { walks: number; casters: number } {
  const journal = controllers.get(scene)?.journalDiagnostics();
  return { walks: journal?.walks ?? 0, casters: journal?.casters ?? 0 };
}

/** Per-light rows for a read path; a Scene without an owner lists every light unsupported. */
export function shadowLightDiagnostics(
  scene: Scene,
  controller?: SceneShadowController,
) {
  return (
    controller?.diagnostics() ??
    lightsInCreationOrder(scene.lights).map((light) => shadowLightRow(light))
  );
}

export function sceneShadowController(scene: Scene): SceneShadowController {
  let controller = controllers.get(scene);
  if (!controller) {
    controller = new SceneShadowController(scene);
    controllers.set(scene, controller);
  }
  return controller;
}

/**
 * Gives `mesh` the shadow participation its component authors: its Receive Shadows, and its Cast Shadows or, when that
 * is unset, its class default (unlit visuals cast none, `componentCastsShadows`).
 */
export function applyComponentShadowParticipation(mesh: AbstractMesh, component: Pick<SerializedComponent, "classId" | "properties">): void {
  sceneShadowController(mesh.getScene()).setParticipation(mesh, {
    castShadows: componentCastsShadows(component.classId, component.properties.castShadows),
    receiveShadows: component.properties.receiveShadows === undefined ? undefined : component.properties.receiveShadows !== false,
  });
}
