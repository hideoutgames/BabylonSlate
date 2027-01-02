import { isSceneStreamSlotPending, registerSceneStreamParticle } from "./scene-stream-admission";
import type { GlobalParameterValueSource } from "./global-parameter-values";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import type { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import type { Effect } from "@babylonjs/core/Materials/effect";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { IParticleSystem } from "@babylonjs/core/Particles/IParticleSystem";
import type { ParticleInputBlock } from "@babylonjs/core/Particles/Node/Blocks/particleInputBlock";
import type { NodeParticleSystemSet } from "@babylonjs/core/Particles/Node/nodeParticleSystemSet";
import type { GPUParticleSystem } from "@babylonjs/core/Particles/gpuParticleSystem";
import type { ParticleSystem } from "@babylonjs/core/Particles/particleSystem";
import type { Scene } from "@babylonjs/core/scene";
import {
  applyBasicParameters,
  particleEmitterChangeTier,
  particleEmitterMaterialGuid,
  particleSlotConflicts,
  particleSlotParameterValues,
  particleSystemParameters,
  resolveBasicEmitterPlan,
  stableStringify,
  type BasicEmitterPlan,
  type ParticleEmitterChangeTier,
  type ParticleEmitterPayload,
  type ParticleLibrary,
  type ParticleLibraryEmitter,
  type ParticleSimBackend,
  type ParticleSystemPayload,
} from "@haptic/assets";
import type { CommandMessage } from "@haptic/bridge";
import { DEFAULT_SORTING_LAYERS, PARTICLE_GHOSTS_PER_COMPONENT, type ParticlePlaybackEndReason, type ParticleSpace } from "@haptic/core";
import {
  PARTICLE_SPAWN_LIMITS,
  lowerParticleGraphDocumentCached,
  particleGraphCompileKey,
  particleSpawnSettings,
  type ParticleSpawnSettings,
  type ParticleBuildPlan,
  type ParticleGraphDocument,
  type ParticleGraphLowerResult,
} from "@haptic/particle-graph";
import type { ResourceLease } from "./resource-cache";
import { BUILTIN_PARTICLE_NOISE, particleNoisePixelsFrom, type ParticleNoisePixels, type ParticleNoiseSource } from "./particle-noise";
import { PREVIEW_OWNER_MESH, meshGeometryRelativeTo, type ParticleMeshGeometry, type ParticleMeshShapeSource } from "./particle-mesh-shape";
import { createBasicEmissionDriver, createManualEmission, type BasicEmissionDriver, type ManualEmission } from "./particle-emission-driver";
import { realizeParticleGraph, type ParticleGraphCompileCode } from "./particle-graph-realize";
import { assetMessageLabel, reasonSuffix } from "./asset-message-label";
import { setParticleInputBlockValue } from "./particle-graph-blocks";
import type { ParticleSpawnSink } from "./particle-spawn";
import {
  installParticleGraphEffectScale,
  particleEffectScale,
  particleEffectScaleChanged,
  scaleBasicEmitterPlan,
  type ParticleGraphEffectScale,
} from "./particle-effect-scale";
import {
  applyBasicEmitterPlan,
  applyBasicParameterPlan,
  bindParticleMaterial,
  boundParticlePreparation,
  createBabylonParticleSystem,
  gpuParticlesSupported,
  particleLifetimeBound,
  particleSimBackend,
  particleSimulationDelta,
  prewarmParticleMaterial,
} from "./particle-system-factory";
import { markSceneReadinessDirty } from "./scene-perf";
import type { SceneLoadCount } from "./scene-resource-progress";
import { applySortingToParticleSystem, resolveSortingLayer, type SortingLayerResolution } from "./sorting";
import { drawWhateverTheView } from "./play-view-culling";
import { isEditorHelperMesh } from "./helper-mesh";
import { effectDrawnOn } from "./first-draw-stats";
import { FIRST_DRAWS_PER_FRAME } from "./variant-first-draws";
import { toleratedInSteadyFrames } from "./variant-swaps";

export type { ParticleLibrary, ParticleLibraryEmitter } from "@haptic/assets";
export type ParticleDiagnosticCode =
  | "particle.unknown_system"
  | "particle.unknown_emitter"
  | "particle.missing_material"
  | "particle.graph_invalid"
  | ParticleGraphCompileCode
  | "particle.apply_failed"
  | "particle.burst_not_playing"
  | "particle.noise_texture_unavailable"
  | "particle.mesh_missing"
  | "particle.parameter_type_conflict"
  | "particle.spawn_depth";
/**
 * Slot-level problems carry the emitter guid; bundle-level ones the Particle System guid.
 * Particle Graph problems also carry the graph node (and pin) they are anchored to.
 */
export type ParticleServiceDiagnostic = {
  code: ParticleDiagnosticCode;
  message: string;
  /** Debug-level notes (a burst on a component that is not playing); others are warnings. */
  severity?: "verbose";
  assetGuid?: string;
  nodeId?: string;
  pinId?: string;
};
export type ParticleStats = { systems: number; playing: number; gpu: boolean; gpuSystems: number; graphSystems: number };
/** `particleStats` as last read or written. */
const latestStats: ParticleStats = { systems: 0, playing: 0, gpu: false, gpuSystems: 0, graphSystems: 0 };
/** The stats of the global-scope service that changed last, when `latestStats` has not read them since. */
let changedStats: (() => ParticleStats) | null = null;
function readLatestStats(): ParticleStats {
  const read = changedStats;
  changedStats = null;
  if (read) Object.assign(latestStats, read());
  return latestStats;
}
/**
 * The stats of the global-scope (Play, player) service that changed last, for the test-mode hatch. They are computed
 * when read rather than on every change; own enumerable accessors keep the object serialisable and writable as data.
 */
export const particleStats = {} as ParticleStats;
for (const field of ["systems", "playing", "gpu", "gpuSystems", "graphSystems"] as const) {
  Object.defineProperty(particleStats, field, {
    enumerable: true,
    get: () => readLatestStats()[field],
    set: (value: unknown) => { (readLatestStats() as Record<string, unknown>)[field] = value; },
  });
}
/** GPU `active` is the claimed slot ring, not a live count, so it is marked approximate. */
export type ParticlePreviewStats = {
  active: number;
  capacity: number;
  backend: "gpu" | "cpu" | "mixed" | "none";
  approximate: boolean;
};
/** A system's Material. `fallback`, once it failed, leases what draws instead: null when the failure is not the Material's. */
export type ParticleMaterialLease = ResourceLease<NodeMaterial> & { fallback?: () => ParticleMaterialLease | null };

/**
 * Who leases a slot's Material. `instanceKey` is the service's one key: particle Material parameters are not driven per
 * system (no reader writes them), so every slot and spawn of the service shares the Material of a generation, and a
 * spawn after the first builds nothing (`acquireParticleMaterial` adds the generation to the key).
 */
export type ParticleMaterialOwner = { scene: Scene; instanceKey: string };
/** `particlePlaybackEnded` without its message type: one component stopped playing. */
export type ParticlePlaybackEndedReport = {
  actorGuid: string;
  componentId: string;
  generation: number;
  reason: ParticlePlaybackEndReason;
};
/** `ready-stopped` includes a released bundle (a finished Once System), which replays on its next Play. */
export type ParticlePlaybackState = "preparing" | "ready-stopped" | "playing" | "draining" | "failed";
type Assignment = Extract<CommandMessage, { type: "assignParticle" }>;
type PlaybackState = ParticlePlaybackState | "retired";
type SlotBase = {
  /** Position in the Particle System's emitter list. */
  index: number;
  emitterGuid: string;
  system: IParticleSystem;
  lease: ParticleMaterialLease;
  /** Leases `lease` replaced, one of which the system still draws with: released once it is bound (`bindLease`). */
  replaced: ParticleMaterialLease[];
  pending: number;
  /** Authored simulation speed; the live `updateSpeed` is this × the time scale, or 0 while halted. */
  updateSpeed: number;
  /** Native `start()` ran. Systems readied while paused start on resume, so prewarm runs at speed. */
  started: boolean;
  /** Native stop (a finished Once emitter) or drain; the emission driver is halted. */
  stopped: boolean;
  /** The emitter runs Once (a one-shot run that Overlap retriggers while it plays). */
  once: boolean;
  /** The effect scale (`particleEffectScale`) the slot's values were last written for; fixed for spawned emitters and ghosts. */
  effectScale: number;
  cancel: Array<() => void>;
};
/** One native system per prepared slot. */
type BasicSlot = SlotBase & {
  kind: "basic";
  gpu: boolean;
  backend: ParticleSimBackend;
  /** Source payload, diffed by `updateLibrary`. */
  payload: ParticleEmitterPayload;
  /** The payload's plan without parameters, and the plan last written with them and the effect scale. */
  basePlan: BasicEmitterPlan;
  appliedPlan: BasicEmitterPlan;
  driver: BasicEmissionDriver;
  /** GPU prewarm runs inside the first ready render and would consume a queued burst, so the driver waits for that draw. */
  prewarmPending: boolean;
  lifetime: number;
  /**
   * The driver's `lifetimeWrites` when `lifetime` last took in the system's lifetimes (GPU slots, each frame they may
   * have changed); -1 once a plan writes them.
   */
  lifetimeSeen: number;
  drainedTime: number;
  /** Simulated seconds its actor has been hidden: a GPU slot steps only when drawn, so its particles hold still meanwhile. */
  hiddenTime: number;
  /** Scene frame of the last counted step; -1 before the first. */
  lastFrame: number;
};
/** A Particle Graph slot: always a CPU `ParticleSystem` built from Node Particle blocks. */
type GraphSlot = SlotBase & {
  kind: "graph";
  gpu: false;
  system: ParticleSystem;
  /** Owns every block; disposing it disposes the system and its readiness texture. */
  set: NodeParticleSystemSet;
  /** Position-free plan hash; a change rebuilds only this slot. */
  compileKey: string;
  /** A change rebinds the Material on the running system. */
  materialGuid: string;
  /** Scripted bursts (`emitParticleBurst`) through Babylon's manual emission, queued after a rendered frame. */
  manual: ManualEmission;
  requestedBurst: number;
  /** The document the slot runs: its parameters name the blocks below (a rename stays live). */
  document: ParticleGraphDocument;
  /** Each parameter's input blocks by parameter id. */
  parameterBlocks: Map<string, ParticleInputBlock[]>;
  /** The effect scale particles are born with (`installParticleGraphEffectScale`). */
  bornScale: ParticleGraphEffectScale;
  /** Its Spawn Emitter nodes that can spawn, for as long as its particles live (an overlapped run's too): closed as it is disposed. */
  triggers: readonly SpawnTrigger[];
};
type SlotRecord = BasicSlot | GraphSlot;
/** A new native slot and, for graphs, Babylon's build promises. */
type CreatedSlot = { record: SlotRecord; buildReady?: Promise<void> };
/** What every slot of one preparation shares. */
type SlotContext = {
  host: Scene;
  node: Mesh;
  sorting: SortingLayerResolution;
  backend: ParticleSimBackend;
  space: ParticleSpace;
  generation: number;
};
/**
 * An overlapped run (Retrigger Overlap): a bundle whose emitters were stopped when a new Play
 * started, left to drain on its own emitter node and then disposed. It never reports.
 */
type Ghost = { records: SlotRecord[]; node: Mesh | null; cancel: Array<() => void> };
/** One Spawn Emitter node of a running graph slot; closed with its slot. */
type SpawnTrigger = {
  entry: LiveComponent;
  /** The firing slot's preparation: its Scene, sorting and simulation backend. */
  context: SlotContext;
  settings: ParticleSpawnSettings;
  emitterGuid: string;
  emitter: ParticleLibraryEmitter;
  /** Levels below the playing effect (0 for the component's own slots). */
  depth: number;
  /** The firing system's simulated seconds of the last accepted spawn. */
  lastFire: number;
  queued: Array<{ position: Vector3; velocity: Vector3 | null }>;
  flushing: boolean;
  /** Spawned emitters of this trigger still on screen. */
  live: number;
  closed: boolean;
  /** Holds the spawned emitter's Material while the slot plays, so a spawn has it prepared. */
  lease: ParticleMaterialLease | null;
};
/**
 * A spawned emitter: the asset a Spawn Emitter plays, on an emitter node of its own at the
 * particle's world position. It runs one Duration, drains and is disposed; it outlives its
 * parent's drain, never reports, and is cut with the component (retire, Restart).
 */
type Spawned = {
  trigger: SpawnTrigger;
  host: Scene;
  records: SlotRecord[];
  node: Mesh;
  /** Inherit Velocity: the node keeps moving at the particle's velocity. */
  velocity: Vector3 | null;
  /** Simulated seconds since it started, and its run (the emitter's Duration). */
  elapsed: number;
  run: number;
  stopped: boolean;
  pending: number;
  cancel: Array<() => void>;
  /** Left its entry's `spawned` list (`disposeSpawned`). */
  disposed: boolean;
};
/** The library entries a bundle was prepared from, including skipped slots. */
type BundleSource = {
  system: ParticleSystemPayload | null;
  emitters: Map<string, ParticleLibraryEmitter | undefined>;
  skipped: Set<string>;
};
type LiveComponent = {
  key: string;
  command: Assignment;
  desiredPlaying: boolean;
  /** The worker's generation of the latest Play, echoed in `onPlaybackEnded` (0 for previews). */
  playGeneration: number;
  /** Why the current drain began: a Once system finished, or Stop. */
  endReason?: "finished" | "stopped";
  /** The component's parameter values by name (assignment overrides and runtime sets); kept across preparations. */
  parameterValues: Map<string, number[]>;
  /** A value changed since the slots last applied them; applied once, before the next render. */
  parametersDirty: boolean;
  state: PlaybackState;
  generation: number;
  /** The Scene it was last prepared in, kept once its bundle is released: its ghosts and spawned emitters are there. */
  scene: Scene | null;
  node: Mesh | null;
  systems: SlotRecord[];
  /** Overlapped runs still draining, oldest first (at most `PARTICLE_GHOSTS_PER_COMPONENT`). */
  ghosts: Ghost[];
  /** Emitters its Spawn Emitter nodes started, at any depth. */
  spawned: Spawned[];
  source: BundleSource | null;
  /** Emit Bursts asked for while it prepared to play: they go off as it starts. */
  earlyBursts: Array<{ count: number; slot: number | null }>;
  cancel: Array<() => void>;
  building: boolean;
  /** Stops the bound on a preparation that waits for its Materials (`boundParticlePreparation`). */
  stopBound?: () => void;
  preparationCheck?: () => void;
  /** Native/resource failure, distinct from a bundle whose authored slots were skipped. */
  preparationFailed?: boolean;
  /** It or its actor is hidden (`setHidden`). */
  hidden?: boolean;
  /**
   * A library system no component plays, prepared unstarted for its programs' first draw only: by Play's load for its
   * starting-state draw (`prepareSpawnableSystems`), or by a latent preparation (`warmSpawnableSystems`, `latentWarm`).
   */
  warm?: boolean;
  /** A latent preparation's warm system: drawn in steady frames within the first-draw budget (`drawWarmSystems`). */
  latentWarm?: boolean;
};
/**
 * A system prepared for its programs' first draw without a component (`prepareSpawnableSystems`, `warmSpawnableSystems`),
 * and who holds it: Play's scene load (`SCENE_LOAD_WARM`) and the latent preparations whose sources brought it.
 */
type WarmSystem = {
  owners: Set<object>;
  /** Its unstarted bundle while it prepares and waits for its draw; null once retired. */
  entry: LiveComponent | null;
  /** Its programs, one reference each, kept compiled once its bundle retired, until its last owner lets go. */
  programs: Effect[];
  /** Settles once it has drawn, failed, or was let go, or its wait for a draw stalled. */
  settled: Promise<void>;
  settle: () => void;
  /** A latent one's stall bound (`boundParticlePreparation`): no frame that draws it, or programs that never link. */
  stopBound?: () => void;
};
/** A system drawing unstarted for one frame, and what the draw changed on it. */
type UnstartedDraw = { system: ParticleSystem | GPUParticleSystem; speed: number; paused: boolean; prewarm: number; emit: number };
/** Play's scene load as a holder of the systems it prepared for its starting-state draw. */
const SCENE_LOAD_WARM = {};
/** `refreshMaterials` as a holder of the systems it prepares for the programs of another quality level. */
const REFRESH_WARM = {};
/** Frames a latent warm system is drawn without its programs counting as drawn before it is taken as drawn anyway. */
const WARM_DRAW_ATTEMPTS = 3;
/** An edit's tier, and whether it needs the whole bundle prepared again. */
type LibraryChange = { tier: ParticleEmitterChangeTier; bundle: boolean };
let nextServiceId = 0;
const emptyLibrary = (): ParticleLibrary => ({ emitters: new Map(), systems: new Map() });
/**
 * Calls `visit` on every record of an entry, without collecting them: its bundle's, then its ghosts', then its spawned
 * emitters'. `visit` must not add or remove records.
 */
/** A new slot's effect scale: its emitter node was just made or parented, so its world matrix is computed first. */
function createdEffectScale(node: Mesh): number {
  node.computeWorldMatrix(true);
  return particleEffectScale(node);
}

function visitRecords<T>(entry: LiveComponent, state: T, visit: (record: SlotRecord, state: T) => void): void {
  for (const record of entry.systems) visit(record, state);
  for (const ghost of entry.ghosts) for (const record of ghost.records) visit(record, state);
  for (const spawned of entry.spawned) for (const record of spawned.records) visit(record, state);
}

type RecordTally = { systems: number; gpu: number; cpu: number; graph: number; active: number; capacity: number };
const tallyRecord = (record: SlotRecord, tally: RecordTally): void => {
  tally.systems += 1;
  if (record.gpu) tally.gpu += 1;
  if (record.kind === "graph") tally.graph += 1;
};
const tallyActive = (record: SlotRecord, tally: RecordTally): void => {
  tally.active += record.system.getActiveCount();
  tally.capacity += record.system.getCapacity();
  if (record.gpu) tally.gpu += 1;
  else tally.cpu += 1;
};
/**
 * Whether stopped slots have no particles left. A claimed GPU ring always reports its capacity,
 * so GPU slots wait the lifetime bound; CPU slots (the Basic fallback and every Particle Graph)
 * count live particles, and a graph's last ones may have asked for spawns this frame has yet to
 * create. A system stopped before it started (paused) never emitted.
 */
const slotsDrained = (records: readonly SlotRecord[]): boolean => records.every((record) => !record.started ||
  (record.kind === "basic" && record.gpu
    ? record.system.getActiveCount() === 0 || record.drainedTime > record.lifetime
    : record.system.getActiveCount() === 0 && !(record.kind === "graph" && record.triggers.some((trigger) => trigger.queued.length))));
/** The next frame of a running slot emits nothing: neither what is queued nor its rate. */
const muteRecord = (record: SlotRecord): void => {
  if (!record.stopped) record.system.manualEmitCount = 0;
};
/** A frame of a hidden effect: nothing new comes out, and a GPU slot's clocks run on without the draws that step it. */
const stepHidden = (record: SlotRecord): void => {
  muteRecord(record);
  if (record.kind !== "basic" || !record.gpu) return;
  const dt = particleSimulationDelta(record.system);
  record.hiddenTime += dt;
  if (record.stopped) record.drainedTime += dt;
};
/** Its actor shows again: emission resumes, without the GPU particles that would have died since it was hidden. */
const showRecord = (record: SlotRecord): void => {
  if (!record.stopped) record.system.manualEmitCount = -1;
  if (record.kind !== "basic" || !record.gpu) return;
  if (record.hiddenTime > record.lifetime) record.system.reset();
  record.hiddenTime = 0;
};
/** Ends a slot's Spawn Emitter nodes: nothing more spawns, and their Material leases go. */
function closeSpawnTriggers(triggers: readonly SpawnTrigger[]): void {
  for (const trigger of triggers) {
    trigger.closed = true;
    trigger.queued.length = 0;
    trigger.lease?.release();
    trigger.lease = null;
  }
}
const liveKey = (actorGuid: string, componentId: string): string => `${actorGuid}:${componentId}`;
const TIER_ORDER: readonly ParticleEmitterChangeTier[] = ["none", "live", "respawn", "rebuild"];
const maxTier = (a: ParticleEmitterChangeTier, b: ParticleEmitterChangeTier): ParticleEmitterChangeTier =>
  TIER_ORDER.indexOf(a) >= TIER_ORDER.indexOf(b) ? a : b;
const sameContent = (a: unknown, b: unknown): boolean => stableStringify(a ?? null) === stableStringify(b ?? null);
const NO_CHANGE: LibraryChange = { tier: "none", bundle: false };
/** The actor of the systems Play's load prepares for its starting-state draw (`prepareSpawnableSystems`). */
const WARM_ACTOR = "particle-service:spawnable";

/**
 * Whether every program `system` draws with (its render Effects, a GPU system's update Effect too) has drawn on
 * `engine`; true where draws are not tracked or the system holds none yet.
 */
function particleProgramsDrawn(engine: AbstractEngine, system: IParticleSystem): boolean {
  for (const effect of particlePrograms(system)) if (effectDrawnOn(engine, effect) === false) return false;
  return true;
}

/**
 * The programs `system` draws with: its render Effects (its Material's, which Babylon keeps per blend mode in its custom
 * wrappers, and any default one per pass and blend mode), and a GPU system's update Effect.
 */
function particlePrograms(system: IParticleSystem): Set<Effect> {
  const internals = system as unknown as {
    _drawWrappers?: ({ effect?: Effect | null } | undefined)[][];
    _customWrappers?: Record<number, { effect?: Effect | null } | undefined>;
    _platform?: { _updateEffect?: Effect };
  };
  const effects = new Set<Effect>();
  for (const wrapper of Object.values(internals._customWrappers ?? {})) if (wrapper?.effect) effects.add(wrapper.effect);
  for (const wrappers of internals._drawWrappers ?? []) for (const wrapper of wrappers ?? []) if (wrapper?.effect) effects.add(wrapper.effect);
  if (internals._platform?._updateEffect) effects.add(internals._platform._updateEffect);
  return effects;
}
const BUNDLE_REBUILD: LibraryChange = { tier: "rebuild", bundle: true };

/** Systems set up to draw unstarted in the frame being drawn (`ParticleService.beginUnstartedDraw`). */
const drawingUnstarted = new WeakSet<IParticleSystem>();

/** Puts a system that drew unstarted back as it was: unstarted, no particles, its speed, pause, prewarm and emission. */
function endUnstartedDraw({ system, speed, paused, prewarm, emit }: UnstartedDraw): void {
  drawingUnstarted.delete(system);
  system.reset();
  (system as unknown as { _started: boolean })._started = false;
  system.manualEmitCount = emit;
  system.updateSpeed = speed;
  system.paused = paused;
  system.preWarmCycles = prewarm;
}

/** `count` more particles from each running slot of a playing bundle (`slot` null: every one), at most its capacity. */
function burstSlots(entry: LiveComponent, count: number, slot: number | null): void {
  for (const record of entry.systems) {
    if (record.stopped || (slot !== null && record.index !== slot)) continue;
    const capped = Math.min(count, record.system.getCapacity());
    if (record.kind === "basic") record.driver.burst(capped);
    else record.requestedBurst += capped;
  }
}

/** Main-thread owner. Each component incarnation and preparation generation owns its callbacks and native bundle. */
export class ParticleService {
  private readonly ownerId = ++nextServiceId;
  private readonly scene: Scene;
  private readonly gpuRequested: boolean;
  private readonly globalParameters: GlobalParameterValueSource | undefined;
  private readonly statsScope: "global" | "local";
  private readonly acquireMaterial?: (guid: string, owner: ParticleMaterialOwner) => ParticleMaterialLease | null;
  private readonly acquireTexture?: (guid: string) => ResourceLease<BaseTexture> | null;
  private readonly acquireModelGeometry?: (guid: string) => Promise<ParticleMeshGeometry | null> | null;
  /** Mesh Shape Model geometry by guid, loaded once per service; null while it loads or when it failed. */
  private readonly modelGeometries = new Map<string, { geometry: ParticleMeshGeometry | null }>();
  /** Noise Texture pixels by guid, read back once per service; null while the read-back runs. */
  private readonly noiseTextures = new Map<string, { pixels: ParticleNoisePixels | null; fallback: boolean; cancel: () => void }>();
  private readonly resolveEmitter?: (slotId: number) => AbstractMesh | null;
  private sceneForSlot?: (slotId: number) => Scene | null;
  private readonly slotHidden?: (slotId: number) => boolean;
  private readonly slotPosed?: (slotId: number) => boolean;
  private readonly onDiagnostic?: (diagnostic: ParticleServiceDiagnostic) => void;
  private readonly assetName?: (guid: string) => string | undefined;
  private readonly onPlaybackEnded?: (report: ParticlePlaybackEndedReport) => void;
  private readonly sortingLayers?: () => readonly string[] | undefined;
  private library: ParticleLibrary = emptyLibrary();
  private readonly live = new Map<string, LiveComponent>();
  /** Assignments whose Particle System the library lacks, by live key: a later Play asks for it again. */
  private readonly unknown = new Map<string, Assignment>();
  private readonly slotMeshes = new Map<number, AbstractMesh | null>();
  private generation = 0;
  /**
   * The key every Material lease of this service takes (`ParticleMaterialOwner`): slots, spawns and Spawn Emitters of
   * every component share a generation's Material, which its last lease's release disposes.
   */
  private readonly materialKey = `particle:${this.ownerId}`;
  private paused = false;
  /** Simulation time scale (slomo, `setSimulationTimeScale`); 0 halts like pause without pausing. */
  private timeScale = 1;
  private disposed = false;
  private readonly cancelSceneDispose: () => void;
  /** Whether a system's programs have drawn on the Engine (`effectDrawnOn`; true where draws are not tracked). */
  private readonly programsDrawn: (system: IParticleSystem) => boolean;
  /** This frame's first-draw budget for systems whose programs never drew, and the entries waiting for one. */
  private firstDrawBudget: number = FIRST_DRAWS_PER_FRAME;
  private readonly waitingToStart = new Set<LiveComponent>();
  /** What `particleStats` reads for this service. */
  private readonly readStats = () => this.stats();
  /** Counts `stats` and `previewStats` add up in place. */
  private readonly tally: RecordTally = { systems: 0, gpu: 0, cpu: 0, graph: 0, active: 0, capacity: 0 };
  private static readonly applyRecordSpeed = (record: SlotRecord, service: ParticleService): void => service.applySpeed(record);
  /** Warm systems by Particle System guid (`prepareSpawnableSystems`, `warmSpawnableSystems`). */
  private readonly warmSystems = new Map<string, WarmSystem>();
  /** What `refreshMaterials` keeps built between a system's warm-up and its change: a lease of each new Material, by key. */
  private readonly refreshed = new Map<string, ParticleMaterialLease>();
  /** The slot ids of warm bundles, below every actor's. */
  private nextWarmSlot = -1;
  /** Systems drawn unstarted: by a starting-state draw (`drawingUnstartedSystems`) or a steady frame (`drawWarmSystems`). */
  private readonly drawnUnstarted = new WeakSet<IParticleSystem>();
  /** Latent warm systems drawing unstarted in the current frame (`drawWarmSystems`), restored after it. */
  private readonly warmDraws: UnstartedDraw[] = [];
  /** Steady frames each latent warm system drew in without its programs counting as drawn. */
  private readonly warmDrawAttempts = new WeakMap<IParticleSystem, number>();

  constructor(options: {
    scene: Scene;
    gpuSupported?: boolean;
    /** A null lease skips the slot with `particle.missing_material`. */
    acquireMaterial?: (guid: string, owner: ParticleMaterialOwner) => ParticleMaterialLease | null;
    resolveEmitter?: (slotId: number) => AbstractMesh | null;
    /** A null result means that the intended owner is not available yet. */
    sceneForSlot?: (slotId: number) => Scene | null;
    /** Whether the slot's actor is hidden, asked each frame: a hidden actor's effects draw and emit nothing. */
    slotHidden?: (slotId: number) => boolean;
    /** Whether the slot's actor has been placed: Pre Warm waits for it. Without it (previews) every emitter is in place. */
    slotPosed?: (slotId: number) => boolean;
    onDiagnostic?: (diagnostic: ParticleServiceDiagnostic) => void;
    /** An asset's name by guid, for messages that name it. */
    assetName?: (guid: string) => string | undefined;
    /**
     * A playing component stopped: its drain completed (a finished Once system or Stop) or its
     * bundle has no playable slot. Never for previews, Play's load warm-up, or retire/despawn.
     */
    onPlaybackEnded?: (report: ParticlePlaybackEndedReport) => void;
    /** The project's ordered sorting layers, read when a system is built; `DEFAULT_SORTING_LAYERS` when unset. */
    sortingLayers?: () => readonly string[] | undefined;
    /** "global" (Play, player) serves `particleStats`; "local" (previews) only serves `stats()`. */
    statsScope?: "global" | "local";
    /** Whether a system's programs have drawn on the Engine; defaults to the Engine's tracked draws. */
    programsDrawn?: (system: IParticleSystem) => boolean;
    /** A Noise node's Texture, read back once, so uploaded `readable`; without it (or for a missing Texture) Noise uses the built-in noise. */
    acquireTexture?: (guid: string) => ResourceLease<BaseTexture> | null;
    /** A Mesh Shape Model's triangles in model space (null: unavailable). */
    acquireModelGeometry?: (guid: string) => Promise<ParticleMeshGeometry | null> | null;
    /** What Global Parameter nodes read: a Play session's values; the editor's defaults when omitted. */
    globalParameters?: GlobalParameterValueSource;
  }) {
    this.scene = options.scene;
    this.globalParameters = options.globalParameters;
    this.gpuRequested = options.gpuSupported ?? true;
    this.statsScope = options.statsScope ?? "global";
    this.acquireMaterial = options.acquireMaterial;
    this.acquireTexture = options.acquireTexture;
    this.acquireModelGeometry = options.acquireModelGeometry;
    this.resolveEmitter = options.resolveEmitter;
    this.sceneForSlot = options.sceneForSlot;
    this.slotHidden = options.slotHidden;
    this.slotPosed = options.slotPosed;
    this.onDiagnostic = options.onDiagnostic;
    this.assetName = options.assetName;
    this.onPlaybackEnded = options.onPlaybackEnded;
    this.sortingLayers = options.sortingLayers;
    const engine = this.scene.getEngine();
    this.programsDrawn = options.programsDrawn ?? ((system) => particleProgramsDrawn(engine, system));
    const observer = this.scene.onDisposeObservable.addOnce(() => this.dispose());
    const frames = this.scene.onBeforeRenderObservable.add(() => {
      this.followHidden();
      this.startWaitingSystems();
      this.drawWarmSystems();
    });
    const drawn = this.scene.onAfterRenderObservable.add(() => this.settleWarmSystems());
    this.cancelSceneDispose = () => {
      this.scene.onDisposeObservable.remove(observer);
      this.scene.onBeforeRenderObservable.remove(frames);
      this.scene.onAfterRenderObservable.remove(drawn);
    };
    this.publishStats();
  }

  /** Play: replaces the library for later preparations and leaves running bundles alone. */
  setLibrary(library: ParticleLibrary): void { this.library = library; }
  setSceneForSlot(resolver: ((slotId: number) => Scene | null) | undefined): void {
    this.sceneForSlot = resolver;
    for (const entry of this.live.values()) this.refreshOwner(entry);
  }

  /**
   * Preview: hot-applies a changed library to prepared bundles. Value edits apply in
   * place and keep particles, define-changing edits restart GPU particles, and the rest
   * (or any change to a skipped slot's source) re-prepare the bundle with its play state.
   * A Particle Graph whose compile key changes rebuilds only its own slot; a Material
   * change rebinds its running system. Draining and released bundles pick the change up
   * on their next Play.
   */
  updateLibrary(library: ParticleLibrary): { tier: ParticleEmitterChangeTier } {
    this.library = library;
    let applied: ParticleEmitterChangeTier = "none";
    for (const entry of [...this.live.values()]) {
      if (this.disposed || this.live.get(entry.key) !== entry) continue;
      const change = this.changeTier(entry, library);
      if (change.tier === "none") continue;
      applied = maxTier(applied, change.tier);
      if (change.bundle) {
        this.releaseBundle(entry);
        this.prepare(entry);
      } else this.applyInPlace(entry);
    }
    this.publishStats();
    return { tier: applied };
  }

  /**
   * The tier `updateLibrary(library)` would apply now, without applying it. Only the
   * service knows skipped slots, so a value edit that re-prepares one reads `rebuild`.
   */
  libraryChangeTier(library: ParticleLibrary): ParticleEmitterChangeTier {
    let tier: ParticleEmitterChangeTier = "none";
    for (const entry of this.live.values()) tier = maxTier(tier, this.changeTier(entry, library).tier);
    return tier;
  }

  /** Null when the component has no entry (never assigned, cleared, or an unknown System). */
  playbackState(actorGuid: string, componentId: string): ParticlePlaybackState | null {
    const state = this.live.get(liveKey(actorGuid, componentId))?.state;
    return state && state !== "retired" ? state : null;
  }

  /** Instance-scoped loading readiness; other streams cannot hold this batch. */
  pendingSlotPreparation(slots: ReadonlySet<number>): string[] {
    const pending: string[] = [];
    for (const entry of this.live.values()) {
      if (!slots.has(entry.command.slotId)) continue;
      if (entry.preparationFailed)
        throw new Error(`Streamed particle component ${entry.key} failed to load.`);
      if (entry.state === "preparing" || entry.systems.some((record) => !record.system.isReady()))
        pending.push(`particle ${entry.key}`);
    }
    return pending;
  }

  startPreparedSlots(slots: readonly number[]): void {
    const ready = new Set(slots);
    for (const entry of this.live.values()) if (ready.has(entry.command.slotId) && entry.state === "playing") this.startSystems(entry);
  }

  bindSlot(slotId: number, mesh: AbstractMesh | null): void {
    this.slotMeshes.set(slotId, mesh);
    for (const entry of this.live.values()) {
      if (entry.command.slotId !== slotId) continue;
      this.refreshOwner(entry);
      if (entry.node) entry.node.parent = mesh?.getScene() === entry.scene ? mesh : null;
      for (const ghost of entry.ghosts) if (ghost.node) ghost.node.parent = mesh?.getScene() === ghost.node.getScene() ? mesh : null;
    }
  }

  retireSlots(matches: (slotId: number) => boolean): void {
    this.retireComponents(matches);
    for (const slot of this.slotMeshes.keys()) if (matches(slot)) this.slotMeshes.delete(slot);
  }

  /** The components in the slots `matches` accepts, without a look at every actor's slot: each spawn and despawn asks. */
  private retireComponents(matches: (slotId: number) => boolean): void {
    for (const entry of this.live.values()) if (matches(entry.command.slotId)) this.retire(entry);
    for (const [key, assignment] of this.unknown) if (matches(assignment.slotId)) this.unknown.delete(key);
    this.publishStats();
  }

  setPaused(paused: boolean): void {
    if (this.paused === paused) return;
    this.updateHalt(() => { this.paused = paused; });
  }

  /**
   * Slomo: every system simulates at its authored speed × `scale`, so emission clocks, burst
   * schedules, drain timers and graph Time / Delta Time follow. 0 holds the systems like pause,
   * but a later scale resumes them whatever the pause state was.
   */
  setTimeScale(scale: number): void {
    const next = Number.isFinite(scale) ? Math.max(0, scale) : 1;
    if (next === this.timeScale) return;
    this.updateHalt(() => { this.timeScale = next; });
  }

  /** Whether the effect's component or its actor is hidden. */
  private hiddenNow(entry: LiveComponent): boolean {
    return entry.command.hidden === true || this.slotHidden?.(entry.command.slotId) === true;
  }

  /** Hides or shows each effect with its component and its actor, before the frame draws. */
  private followHidden(): void {
    for (const entry of this.live.values()) {
      if (entry.warm) continue;
      const hidden = this.hiddenNow(entry);
      if (hidden !== (entry.hidden === true)) this.setHidden(entry, hidden);
      // Babylon steps a hidden CPU slot too, and would emit what the last frame queued, or a new run's first rate, unseen.
      if (hidden) visitRecords(entry, undefined, muteRecord);
    }
  }

  /**
   * A hidden effect draws nothing (the view's cull drops a hidden emitter) and emits nothing new
   * (`muteRecord`). Its run and the particles already out go on unseen, so one that finishes still reports.
   */
  private setHidden(entry: LiveComponent, hidden: boolean): void {
    entry.hidden = hidden;
    const nodes = [entry.node, ...entry.ghosts.map((ghost) => ghost.node), ...entry.spawned.map((spawned) => spawned.node)];
    for (const node of nodes) if (node) node.isVisible = !hidden;
    if (hidden) return;
    visitRecords(entry, undefined, showRecord);
    // What waited for it to show starts with this frame's others (`startSystems`).
    if (entry.state === "playing") this.waitingToStart.add(entry);
  }

  /** Paused, or time scale 0: systems hold still and wait to start. */
  private get halted(): boolean {
    return this.paused || this.timeScale === 0;
  }

  private updateHalt(change: () => void): void {
    const wasHalted = this.halted;
    change();
    for (const entry of this.live.values()) visitRecords(entry, this, ParticleService.applyRecordSpeed);
    if (this.halted || !wasHalted) return;
    // Speeds and the graph flag are restored first: CPU prewarm runs inside `start()`
    // (and skips a paused system), GPU prewarm on the first render.
    for (const entry of [...this.live.values()]) if (entry.state === "playing") this.startSystems(entry);
    this.publishStats();
  }

  /**
   * Writes the live speed: 0 while halted, else the authored speed × the time scale. A GPU
   * system keeps its authored speed until its prewarm render, so Pre Warm simulates its
   * authored seconds. Zero speed still consumes manual emissions and Node Update blocks, so
   * halted systems are also `paused` (CPU and repository-patched GPU owners skip their
   * simulation at that gate).
   */
  private applySpeed(record: SlotRecord): void {
    const halted = this.halted;
    const scale = record.kind === "basic" && record.prewarmPending ? 1 : this.timeScale;
    record.system.updateSpeed = halted ? 0 : record.updateSpeed * scale;
    (record.system as ParticleSystem | GPUParticleSystem).paused = halted;
  }

  handleCommand(command: CommandMessage): void {
    if (this.disposed) return;
    if (command.type === "despawn" || command.type === "spawn") {
      this.retireComponents((slot) => slot === command.slotId);
      this.slotMeshes.delete(command.slotId);
    }
    else if (command.type === "assignParticle") this.assign(command);
    else if (command.type === "setSimulationTimeScale") this.setTimeScale(command.scale);
    else if (command.type === "emitParticleBurst") this.burst(command);
    else if (command.type === "setParticleParameter") {
      const name = command.name.trim();
      for (const entry of this.live.values()) {
        if (entry.command.actorGuid !== command.actorGuid || (command.componentId && entry.command.componentId !== command.componentId)) continue;
        if (command.value) entry.parameterValues.set(name, [...command.value]);
        else entry.parameterValues.delete(name);
        entry.parametersDirty = true;
      }
    }
    else if (command.type === "setParticleHidden") {
      const key = liveKey(command.actorGuid, command.componentId);
      const entry = this.live.get(key), unknown = this.unknown.get(key);
      if (entry) entry.command = { ...entry.command, hidden: command.hidden };
      if (unknown) this.unknown.set(key, { ...unknown, hidden: command.hidden });
    }
    else if (command.type === "setParticlePlaying") {
      for (const entry of [...this.live.values()]) {
        if (entry.command.actorGuid !== command.actorGuid || (command.componentId && entry.command.componentId !== command.componentId)) continue;
        if (this.live.get(entry.key) !== entry) continue;
        // A Play on a playing entry is idempotent but still names the generation its end reports.
        if (command.playing && command.generation !== undefined) entry.playGeneration = command.generation;
        if (command.playing) this.play(entry, command.restart === true ? "restart" : entry.command.retrigger ?? "overlap", command.restart === true);
        else this.stop(entry);
      }
      if (command.playing) for (const assignment of [...this.unknown.values()]) {
        if (assignment.actorGuid !== command.actorGuid || (command.componentId && assignment.componentId !== command.componentId)) continue;
        this.assign({ ...assignment, play: true, generation: command.generation });
      }
      this.publishStats();
    }
  }

  /**
   * Emit Particle Burst: `count` more particles from each matching slot of a playing bundle
   * (every slot, or the one at `slot`), capped at the slot's running capacity and emitted one
   * frame late like an authored burst. One that is still preparing to play keeps it until it starts.
   * A component that is not playing ignores it with a debug-level note: bursts never start systems.
   */
  private burst(command: Extract<CommandMessage, { type: "emitParticleBurst" }>): void {
    const count = Math.floor(command.count);
    if (!(count > 0)) return;
    const slot = command.slot === undefined || command.slot < 0 ? null : Math.floor(command.slot);
    let playing = false;
    for (const entry of this.live.values()) {
      if (entry.warm || entry.command.actorGuid !== command.actorGuid || (command.componentId && entry.command.componentId !== command.componentId)) continue;
      if (entry.state === "preparing" && entry.desiredPlaying) entry.earlyBursts.push({ count, slot });
      else if (entry.state === "playing") burstSlots(entry, count, slot);
      else continue;
      playing = true;
    }
    if (!playing && this.statsScope === "global") {
      this.onDiagnostic?.({ code: "particle.burst_not_playing", severity: "verbose",
        message: "Emit Burst did nothing: the Particle component is not playing. Call Play first." });
    }
  }

  stats(): ParticleStats {
    const tally = this.tally;
    tally.systems = tally.gpu = tally.graph = 0;
    let playing = 0;
    for (const entry of this.live.values()) {
      if (entry.warm) continue;
      visitRecords(entry, tally, tallyRecord);
      if (entry.desiredPlaying && (entry.state === "preparing" || entry.state === "playing")) playing += 1;
    }
    const { systems, gpu: gpuSystems, graph: graphSystems } = tally;
    const gpu = gpuSystems > 0 || gpuParticlesSupported(this.scene.getEngine(), this.gpuRequested);
    return { systems, playing, gpu, gpuSystems, graphSystems };
  }

  /** Preview badges: CPU live counts (Basic fallback and every Particle Graph) plus GPU claimed rings (approximate). */
  previewStats(): ParticlePreviewStats {
    const tally = this.tally;
    tally.active = tally.capacity = tally.gpu = tally.cpu = 0;
    for (const entry of this.live.values()) visitRecords(entry, tally, tallyActive);
    const { active, capacity, gpu, cpu } = tally;
    const backend = gpu && cpu ? "mixed" : gpu ? "gpu" : cpu ? "cpu" : "none";
    return { active, capacity, backend, approximate: gpu > 0 };
  }

  /**
   * Preview: whether the Scene must keep rendering for this service. Systems only advance
   * inside a Scene render, so a bundle that is still preparing, emitting or draining needs
   * frames, while a paused service, a finished Once run (`ready-stopped`) and a failed
   * bundle hold a picture that no further render changes. The live particle count cannot
   * decide this: a freshly started or slow emitter reports zero until its next render.
   */
  needsFrames(): boolean {
    if (this.halted || this.disposed) return false;
    for (const entry of this.live.values()) {
      if (entry.state === "preparing" || entry.state === "playing" || entry.state === "draining" || entry.ghosts.length || entry.spawned.length) return true;
    }
    return false;
  }

  /** Play's load: whether a component is to play, so the starting-state draw has particle programs to draw. */
  holdsPlayingComponents(): boolean {
    for (const entry of this.live.values()) if (entry.desiredPlaying || entry.warm) return true;
    return false;
  }

  /**
   * Play's load: prepares each system of the library (the load's) that no component plays, the ones a spawn may, on
   * an emitter of its own, unstarted, so the starting-state draw draws its programs (`drawingUnstartedSystems`) and a
   * spawn first-draws none of them. Its diagnostics wait for a component that plays it. `releaseSpawnableSystems`
   * retires them once that draw is done. The previous load's systems go first, except those a latent preparation still
   * holds (`warmSpawnableSystems`), which this load holds too instead of preparing them again.
   */
  prepareSpawnableSystems(): void {
    this.releaseWarmOwner(SCENE_LOAD_WARM);
    const played = this.playedSystems();
    for (const guid of this.library.systems.keys()) {
      if (played.has(guid) && !this.warmSystems.has(guid)) continue;
      this.holdWarmSystem(guid, SCENE_LOAD_WARM, false);
    }
    this.publishStats();
  }

  /**
   * A latent preparation (Spawn Actor's preload, a Class load: `acquireSceneSources` with `warm`): prepares each system
   * of `guids` that the library gained with it (`added`) and no component plays, as Play's load prepares its spawnable
   * systems (unstarted, on an emitter of its own), and draws it in steady frames within the frame's first-draw budget
   * (`drawWarmSystems`), so its update and render programs link and first-draw before the preparation resolves, and are
   * kept compiled for its spawns. A system an earlier load or preparation holds is held by `owner` too, not prepared
   * again. Resolves once every system `owner` holds has drawn, failed or was let go; `releaseWarmSystems(owner)` lets go.
   */
  warmSpawnableSystems(owner: object, guids: Iterable<string>, added: ReadonlySet<string>, onProgress?: (count: SceneLoadCount) => void): Promise<void> {
    const waits: Promise<void>[] = [];
    const played = this.playedSystems();
    for (const guid of guids) {
      if (this.disposed || !this.library.systems.has(guid)) continue;
      const held = this.warmSystems.get(guid);
      if (held) {
        held.owners.add(owner);
        waits.push(held.settled);
      } else if (added.has(guid) && !played.has(guid)) waits.push(this.holdWarmSystem(guid, owner, true).settled);
    }
    this.publishStats();
    let done = 0;
    return Promise.all(waits.map((wait) => wait.then(() => { onProgress?.({ done: ++done, total: waits.length }); }))).then(() => {});
  }

  /**
   * `owner` (a latent preparation's sources) is released: each warm system nothing else holds is retired, unfinished
   * or not, and its kept programs are released.
   */
  releaseWarmSystems(owner: object): void {
    this.releaseWarmOwner(owner);
    this.publishStats();
  }

  /** The Particle System guids components play. */
  private playedSystems(): Set<string> {
    const played = new Set<string>();
    for (const entry of this.live.values()) if (!entry.warm && entry.command.particleSystemGuid) played.add(entry.command.particleSystemGuid);
    return played;
  }

  /** Holds `guid`'s warm system for `owner`, preparing it unless it is held already, under a `key` of its own if given. */
  private holdWarmSystem(guid: string, owner: object, latent: boolean, key = guid): WarmSystem {
    const existing = this.warmSystems.get(key);
    if (existing) {
      existing.owners.add(owner);
      return existing;
    }
    let settle!: () => void;
    const settled = new Promise<void>((resolve) => { settle = resolve; });
    const warm: WarmSystem = { owners: new Set([owner]), entry: null, programs: [], settled, settle };
    this.warmSystems.set(key, warm);
    const command: Assignment = { type: "assignParticle", slotId: this.nextWarmSlot--, actorGuid: WARM_ACTOR, componentId: key, particleSystemGuid: guid, play: true };
    const entry: LiveComponent = { key: liveKey(WARM_ACTOR, key), command, desiredPlaying: true, playGeneration: 0,
      parameterValues: new Map(), parametersDirty: false, state: "preparing", generation: 0,
      scene: null, node: null, systems: [], ghosts: [], spawned: [], source: null, earlyBursts: [], cancel: [], building: false, warm: true, latentWarm: latent };
    warm.entry = entry;
    this.live.set(entry.key, entry);
    this.prepare(entry);
    if (!latent) return warm;
    // No playable slot: nothing to draw.
    if (entry.state === "failed") this.retireWarm(warm, false);
    // A preparation never waits for good: without frames that draw the system (no world view drawing yet, a hidden
    // page) or with programs that never link, it resolves once the wait stalls, keeping what compiled.
    else warm.stopBound = boundParticlePreparation(this.scene.getEngine(), () => "Particle warm-up stalled.", () => this.retireWarm(warm, true));
    return warm;
  }

  /** Retires a warm system's bundle, keeping its programs compiled (`keepPrograms`), and settles its waiters. */
  private retireWarm(warm: WarmSystem, keepPrograms: boolean): void {
    warm.stopBound?.();
    warm.stopBound = undefined;
    const entry = warm.entry;
    warm.entry = null;
    if (entry) {
      // Its systems may be drawing in this frame: put every draw back first.
      if (this.warmDraws.length) this.endWarmDraws(false);
      if (keepPrograms) for (const record of entry.systems) for (const effect of particlePrograms(record.system)) {
        effect._refCount += 1;
        warm.programs.push(effect);
      }
      this.retire(entry);
    }
    warm.settle();
  }

  /** Lets go of `owner`'s warm systems: each nothing else holds is retired and its kept programs released. */
  private releaseWarmOwner(owner: object): void {
    for (const [guid, warm] of [...this.warmSystems]) {
      if (!warm.owners.delete(owner) || warm.owners.size) continue;
      this.warmSystems.delete(guid);
      this.retireWarm(warm, false);
      for (const effect of warm.programs.splice(0)) effect.dispose();
    }
  }

  /** Whether a system `prepareSpawnableSystems` prepared is still preparing. */
  spawnableSystemsPending(): boolean {
    for (const entry of this.live.values()) {
      if (!entry.warm || entry.state === "failed") continue;
      if (entry.state === "preparing" || entry.systems.some((record) => record.pending || !record.system.isReady())) return true;
    }
    return false;
  }

  /**
   * Whether a system `prepareSpawnableSystems` prepared is ready but no starting-state draw has drawn it: one that became
   * ready after its first draw, which only a further draw of it completes.
   */
  spawnableSystemsUndrawn(): boolean {
    for (const entry of this.live.values()) {
      if (!entry.warm || entry.state === "failed") continue;
      if (entry.systems.some((record) => !record.pending && record.system.isReady() && !this.drawnUnstarted.has(record.system))) return true;
    }
    return false;
  }

  /**
   * Retires the systems `prepareSpawnableSystems` prepared, keeping their programs compiled (one reference each) until
   * the next load's or the session's end, as the starting state's Effects are: a spawn then neither compiles nor
   * first-draws them. A latent preparation's systems finish in steady frames (`drawWarmSystems`).
   */
  releaseSpawnableSystems(): void {
    for (const warm of [...this.warmSystems.values()]) if (warm.entry && !warm.entry.latentWarm) this.retireWarm(warm, true);
  }

  /**
   * Play's starting-state draw (behind its loading screen): runs `draw` with every prepared system that has not
   * started drawing too, so each draws its programs (a GPU system's update and render, a CPU system's render) before
   * gameplay does. A program's first draw holds iPad WebKit WebGL2 (`first-draw-stats.ts`), and the systems start only
   * once the load ends, all in the same frame. Each draws at zero speed, emitting nothing (a CPU system one particle,
   * as it draws only live ones), and is reset afterwards, unstarted: gameplay starts, prewarms and emits as before.
   */
  drawingUnstartedSystems<T>(draw: () => T): T {
    const drawing: UnstartedDraw[] = [];
    for (const entry of this.live.values()) for (const record of entry.systems) {
      const unstarted = this.beginUnstartedDraw(record);
      if (!unstarted) continue;
      drawing.push(unstarted);
      this.drawnUnstarted.add(record.system);
    }
    try {
      return draw();
    } finally {
      for (const unstarted of drawing) endUnstartedDraw(unstarted);
    }
  }

  /** Sets a ready system that has not started up to draw in the next frame, unstarted (`drawingUnstartedSystems`). */
  private beginUnstartedDraw(record: SlotRecord): UnstartedDraw | null {
    const system = record.system as ParticleSystem | GPUParticleSystem;
    if (record.started || record.pending || system.isStarted() || !system.isReady()) return null;
    const unstarted: UnstartedDraw = { system, speed: system.updateSpeed, paused: system.paused, prewarm: system.preWarmCycles, emit: system.manualEmitCount };
    drawingUnstarted.add(system);
    system.updateSpeed = 0;
    system.paused = false;
    system.preWarmCycles = 0;
    (system as unknown as { _started: boolean })._started = true;
    if (!record.gpu) {
      system.manualEmitCount = 1;
      system.animate();
    }
    return unstarted;
  }

  /**
   * Before a frame: latent warm systems (`warmSpawnableSystems`) that are ready and whose programs never drew on the
   * Engine draw unstarted in it, within what the frame's first-draw budget left (`startWaitingSystems` spends it first),
   * at effect scale 0, so the frame shows nothing of them. One whose programs some draw already used needs no draw.
   */
  private drawWarmSystems(): void {
    if (this.warmDraws.length) this.endWarmDraws(false);
    for (const warm of this.warmSystems.values()) {
      const entry = warm.entry;
      if (!entry?.latentWarm || entry.state !== "playing") continue;
      for (const record of entry.systems) {
        if (this.drawnUnstarted.has(record.system) || record.pending || !record.system.isReady()) continue;
        if (this.programsDrawn(record.system)) {
          this.drawnUnstarted.add(record.system);
          continue;
        }
        if (this.firstDrawBudget <= 0) return;
        const unstarted = this.beginUnstartedDraw(record);
        if (!unstarted) continue;
        this.firstDrawBudget -= 1;
        this.warmDraws.push(unstarted);
      }
    }
  }

  /**
   * After a frame: puts back the systems `drawWarmSystems` drew, and retires each latent warm system that has drawn
   * whole (or failed), keeping its programs; its preparation then resolves.
   */
  private settleWarmSystems(): void {
    if (this.warmDraws.length) this.endWarmDraws(true);
    for (const warm of this.warmSystems.values()) {
      const entry = warm.entry;
      if (!entry?.latentWarm) continue;
      if (entry.state === "failed") this.retireWarm(warm, false);
      else if (entry.state === "playing" && entry.systems.every((record) => this.drawnUnstarted.has(record.system))) this.retireWarm(warm, true);
    }
  }

  /**
   * Puts back the systems drawing unstarted in this frame. After a frame that drew (`drawn`), each whose programs the
   * Engine now counts as drawn has drawn; one that drew `WARM_DRAW_ATTEMPTS` times without it is taken as drawn, so a
   * preparation never waits for a draw that cannot come.
   */
  private endWarmDraws(drawn: boolean): void {
    for (const unstarted of this.warmDraws.splice(0)) {
      endUnstartedDraw(unstarted);
      if (!drawn) continue;
      const attempts = (this.warmDrawAttempts.get(unstarted.system) ?? 0) + 1;
      this.warmDrawAttempts.set(unstarted.system, attempts);
      if (attempts >= WARM_DRAW_ATTEMPTS || this.programsDrawn(unstarted.system)) this.drawnUnstarted.add(unstarted.system);
    }
  }

  /** Ends every effect, at a change of Scene. The time scale stays: the worker keeps its own and sends only changes. */
  resetSession(): void {
    this.endRefresh();
    for (const entry of this.live.values()) this.retire(entry);
    for (const warm of this.warmSystems.values()) {
      this.retireWarm(warm, false);
      for (const effect of warm.programs.splice(0)) effect.dispose();
    }
    this.warmSystems.clear();
    this.unknown.clear();
    this.slotMeshes.clear();
    this.publishStats();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.cancelSceneDispose();
    this.resetSession();
    // `particleStats` keeps what the session ended with, read while its Engine is alive.
    if (changedStats === this.readStats) readLatestStats();
    this.library = emptyLibrary();
    for (const texture of this.noiseTextures.values()) texture.cancel();
    this.noiseTextures.clear();
    this.modelGeometries.clear();
  }

  /**
   * A Mesh Shape's geometry. Model: the Model's triangles, loaded once per service. Owner Mesh:
   * the owning actor's first mesh with vertices, found (at most once a frame) the first time it is
   * there and kept in the emitter's space; previews, which have no actor, use a unit sphere.
   * Without geometry particles spawn at the emitter; `particle.mesh_missing` reports a Model that
   * cannot load at once, and an owner without a mesh after two seconds of frames.
   */
  private meshShapeSource(entry: LiveComponent, context: SlotContext, properties: Readonly<Record<string, unknown>>): ParticleMeshShapeSource {
    if (properties.source === "model") {
      const guid = typeof properties.modelGuid === "string" && properties.modelGuid ? properties.modelGuid : null;
      if (!guid) return { geometry: () => null };
      let record = this.modelGeometries.get(guid);
      if (!record) {
        const created: { geometry: ParticleMeshGeometry | null } = { geometry: null };
        record = created;
        this.modelGeometries.set(guid, created);
        const missing = () => this.diagnose(entry, { code: "particle.mesh_missing", assetGuid: guid,
          message: `Mesh Shape's ${this.label("Model", guid, "Model")} has no geometry to spawn on, so particles spawn at the emitter. Choose another Model, or reimport it.` });
        const pending = this.acquireModelGeometry?.(guid) ?? null;
        if (!pending) missing();
        else void pending.then((geometry) => {
          if (geometry && geometry.indices.length >= 3) created.geometry = geometry;
          else missing();
        }, missing);
      }
      const loaded = record;
      return { geometry: () => loaded.geometry };
    }
    if (!this.resolveEmitter) return PREVIEW_OWNER_MESH;
    let geometry: ParticleMeshGeometry | null = null;
    let lastFrame = -1;
    let firstFrame = -1;
    let reported = false;
    return {
      geometry: () => {
        if (geometry) return geometry;
        const frame = context.host.getFrameId();
        if (frame === lastFrame) return null;
        lastFrame = frame;
        if (firstFrame < 0) firstFrame = frame;
        const root = this.resolveEmitter?.(entry.command.slotId) ?? null;
        // The first mesh that draws: hidden helpers and collider outlines are not the actor's mesh.
        const mesh = root ? [root, ...root.getChildMeshes(false)].find((candidate): candidate is Mesh | InstancedMesh =>
          (candidate instanceof Mesh || candidate instanceof InstancedMesh) && candidate !== context.node && !candidate.isDisposed() &&
          !isEditorHelperMesh(candidate) && candidate.getTotalVertices() > 0) : undefined;
        if (mesh) geometry = meshGeometryRelativeTo(mesh, context.node);
        if (!geometry && !reported && frame - firstFrame > 120) {
          reported = true;
          this.diagnose(entry, { code: "particle.mesh_missing", assetGuid: entry.command.particleSystemGuid ?? undefined,
            message: "Mesh Shape found no mesh on its actor, so particles spawn at the emitter. Give the actor a mesh, or set the Mesh Shape to a Model." });
        }
        return geometry;
      },
    };
  }

  /**
   * A Noise node's pixels: the built-in noise without a Texture; otherwise the Texture's pixels,
   * read back once and shared by every system of this service (none until then). A Texture that
   * cannot be acquired or read falls back to the built-in noise with `particle.noise_texture_unavailable`.
   */
  private noiseSource(entry: LiveComponent, textureGuid: string | null): ParticleNoiseSource {
    if (!textureGuid) return BUILTIN_PARTICLE_NOISE;
    let texture = this.noiseTextures.get(textureGuid);
    if (!texture) {
      const record: { pixels: ParticleNoisePixels | null; fallback: boolean; cancel: () => void } = { pixels: null, fallback: false, cancel: () => {} };
      texture = record;
      this.noiseTextures.set(textureGuid, record);
      const unavailable = (reason: string) => {
        record.fallback = true;
        this.diagnose(entry, { code: "particle.noise_texture_unavailable", assetGuid: textureGuid,
          message: `Noise's ${this.label("Texture", textureGuid, "Texture")} ${reason}, so the built-in noise is used. Choose another Texture, or reimport it.` });
      };
      const lease = this.acquireTexture?.(textureGuid) ?? null;
      if (!lease) unavailable("is not available");
      else {
        let released = false;
        const release = () => { if (!released) { released = true; lease.release(); } };
        record.cancel = release;
        void (lease.ready ?? Promise.resolve())
          .then(() => (released ? null : lease.resource.readPixels()))
          .then((view) => {
            if (released) return;
            const pixels = view ? particleNoisePixelsFrom(view, lease.resource.getSize()) : null;
            if (pixels) record.pixels = pixels;
            else unavailable("could not be read");
          }, () => { if (!released) unavailable("could not be read"); })
          .finally(release);
      }
    }
    const record = texture;
    return { pixels: () => (record.fallback ? BUILTIN_PARTICLE_NOISE.pixels() : record.pixels) };
  }

  /**
   * A Spawn Emitter's sink, or null when it spawns nothing (no Emitter, one the library lacks, or
   * a node more than `PARTICLE_SPAWN_LIMITS.depth` levels below the effect). The trigger joins
   * `triggers`, which its slot closes on dispose, and holds the emitter's Material meanwhile.
   */
  private spawnSink(entry: LiveComponent, context: SlotContext, properties: Readonly<Record<string, unknown>>, depth: number,
    triggers: SpawnTrigger[]): ParticleSpawnSink | null {
    const settings = particleSpawnSettings(properties);
    const emitterGuid = settings.emitterGuid;
    if (!emitterGuid || entry.warm) return null;
    if (depth >= PARTICLE_SPAWN_LIMITS.depth) {
      this.diagnose(entry, { code: "particle.spawn_depth", assetGuid: emitterGuid,
        message: `Spawn Emitter is more than ${PARTICLE_SPAWN_LIMITS.depth} levels below the effect, so it spawns nothing. Spawn fewer levels.` });
      return null;
    }
    const emitter = this.library.emitters.get(emitterGuid);
    if (!emitter) {
      this.diagnose(entry, { code: "particle.unknown_emitter", assetGuid: emitterGuid,
        message: "Spawn Emitter's Emitter is no longer in this project, so it spawns nothing. Choose another one on the Spawn Emitter node." });
      return null;
    }
    const materialGuid = particleEmitterMaterialGuid(emitter);
    const trigger: SpawnTrigger = { entry, context, settings, emitterGuid, emitter, depth, lastFire: Number.NEGATIVE_INFINITY,
      queued: [], flushing: false, live: 0, closed: false,
      lease: materialGuid ? this.acquireMaterial?.(materialGuid, { scene: context.host, instanceKey: this.materialKey }) ?? null : null };
    // A failed preparation surfaces on the spawn that uses it. Once the Material is built, each spawn binds it at once.
    void trigger.lease?.ready?.catch(() => {});
    if (trigger.lease) void prewarmParticleMaterial(trigger.lease.resource).catch(() => {});
    triggers.push(trigger);
    return { fire: (position, velocity, now) => this.requestSpawn(trigger, position, velocity, now) };
  }

  /** Accepts a spawn within Limit and Min Interval; it is created after the frame renders. */
  private requestSpawn(trigger: SpawnTrigger, position: Vector3, velocity: Vector3, now: number): void {
    if (trigger.closed || this.halted || trigger.entry.hidden) return;
    if (trigger.live + trigger.queued.length >= trigger.settings.limit) return;
    if (now - trigger.lastFire < trigger.settings.minInterval) return;
    trigger.lastFire = now;
    trigger.queued.push({ position: position.clone(), velocity: trigger.settings.inheritVelocity ? velocity.clone() : null });
    if (trigger.flushing) return;
    trigger.flushing = true;
    trigger.context.host.onAfterRenderObservable.addOnce(() => {
      trigger.flushing = false;
      for (const request of trigger.queued.splice(0)) this.spawn(trigger, request);
    });
  }

  private spawn(trigger: SpawnTrigger, request: { position: Vector3; velocity: Vector3 | null }): void {
    const { entry } = trigger;
    const host = trigger.context.host;
    if (trigger.closed || host.isDisposed || this.live.get(entry.key) !== entry) return;
    const node = new Mesh(`particleSpawn:${entry.key}:${trigger.emitterGuid}`, host);
    node.isPickable = false; drawWhateverTheView(node);
    node.position.copyFrom(request.position);
    // The spawning slot's world scale: Babylon scales the shape and Speed through it, and the effect scale follows.
    const scaling = trigger.context.node.absoluteScaling;
    node.scaling.copyFromFloats(Math.abs(scaling.x), Math.abs(scaling.y), Math.abs(scaling.z));
    const emitter = trigger.emitter;
    const run = emitter.kind === "graph" ? emitter.document.settings.duration : emitter.payload.emitter.duration;
    const spawned: Spawned = { trigger, host, records: [], node, velocity: request.velocity, elapsed: 0, run, stopped: false, pending: 0, cancel: [], disposed: false };
    // Spawned emitters simulate on the CPU in World space, at the node's position.
    const context: SlotContext = { ...trigger.context, node, backend: "cpu", space: "world" };
    const record = this.createSpawnedRecord(spawned, context);
    if (!record) {
      node.dispose();
      return;
    }
    spawned.records.push(record);
    trigger.live += 1;
    entry.spawned.push(spawned);
    const after = host.onAfterRenderObservable.add(() => this.advanceSpawned(entry, spawned));
    const disposing = host.onDisposeObservable.addOnce(() => this.disposeSpawned(entry, spawned));
    spawned.cancel.push(() => host.onAfterRenderObservable.remove(after), () => host.onDisposeObservable.remove(disposing));
    this.publishStats();
  }

  /** The spawned emitter's native system, through the same Material and build path as a slot. */
  private createSpawnedRecord(spawned: Spawned, context: SlotContext): SlotRecord | null {
    const { trigger } = spawned;
    const { entry, emitter, emitterGuid } = trigger;
    const materialGuid = particleEmitterMaterialGuid(emitter);
    let plan: ParticleBuildPlan | null = null;
    if (emitter.kind === "graph") {
      const lowered = this.planFor(emitter.document);
      if (!lowered.ok) {
        this.diagnose(entry, { code: "particle.graph_invalid", assetGuid: emitterGuid, message: `Spawn Emitter's ${this.label("Particle Graph", emitterGuid, "Particle Graph")} has errors, so it spawns nothing. Open it and fix its Compiler Results.` });
        return null;
      }
      plan = lowered.plan;
    }
    const lease = materialGuid ? this.acquireMaterial?.(materialGuid, { scene: context.host, instanceKey: this.materialKey }) ?? null : null;
    if (!lease) {
      this.diagnose(entry, { code: "particle.missing_material", assetGuid: emitterGuid,
        message: `Spawn Emitter's ${this.emitterLabel(emitterGuid, "Emitter")} has no particle Material, so it spawns nothing. Choose a Material whose Domain is Particle on it.` });
      return null;
    }
    let record: SlotRecord | null = null;
    try {
      const slot = { index: 0, guid: emitterGuid };
      const created = plan && emitter.kind === "graph"
        ? this.createGraphSlot(entry, context, slot, plan, lease, materialGuid!, emitter.document, trigger.depth + 1)
        : emitter.kind === "basic" ? this.createBasicSlot(entry, context, slot, emitter.payload, lease) : null;
      if (!created) {
        lease.release();
        return null;
      }
      record = created.record;
      // Graph blocks start at their defaults; a Basic emitter was created with its values.
      if (record.kind === "graph") this.applySlotParameters(entry, record);
      const ready = bindParticleMaterial(record.system, lease.resource);
      this.applySpeed(record);
      applySortingToParticleSystem(record.system, context.sorting);
      const wait = (promise: Promise<void>) => {
        spawned.pending += 1;
        void promise.then(() => { spawned.pending -= 1; }, (error: unknown) => {
          this.diagnose(entry, { code: "particle.apply_failed", assetGuid: emitterGuid, message: this.applyFailedMessage(emitterGuid, error) });
          this.disposeSpawned(entry, spawned);
        });
      };
      wait(ready);
      if (lease.ready) wait(lease.ready);
      if (created.buildReady) wait(created.buildReady);
      return record;
    } catch (error) {
      if (record) this.disposeSlots([record]);
      lease.release();
      this.diagnose(entry, { code: "particle.apply_failed", assetGuid: emitterGuid, message: this.applyFailedMessage(emitterGuid, error) });
      return null;
    }
  }

  /**
   * Each frame: starts a ready spawned emitter (not while halted), moves it with its inherited
   * velocity, advances Basic emission, stops emitting once its run and its last bursts are out and disposes it once drained.
   * Times are simulated seconds, so pause and time dilation hold it like any slot.
   */
  private advanceSpawned(entry: LiveComponent, spawned: Spawned): void {
    if (spawned.pending || this.halted || spawned.disposed) return;
    for (const record of spawned.records) {
      if (record.started) continue;
      record.started = true;
      record.system.start(0);
      this.applySpeed(record);
    }
    const ratio = spawned.host.getAnimationRatio() || 1;
    const dt = (spawned.records[0]?.system.updateSpeed ?? 0) * ratio;
    spawned.elapsed += dt;
    if (spawned.velocity) spawned.velocity.scaleAndAddToRef(dt, spawned.node.position);
    const ends = spawned.elapsed >= spawned.run;
    for (const record of spawned.records) {
      if (record.kind !== "basic" || record.stopped) continue;
      if (ends) record.driver.finish(dt);
      else record.driver.advance(dt);
    }
    if (entry.hidden) for (const record of spawned.records) stepHidden(record);
    // Its last bursts come out in the next frame.
    if (!spawned.stopped && ends && !spawned.records.some((record) => record.system.manualEmitCount > 0)) {
      spawned.stopped = true;
      for (const record of spawned.records) {
        if (record.kind === "basic") record.driver.halt();
        record.stopped = true;
        record.system.manualEmitCount = 0;
        record.system.stop();
      }
    }
    if (spawned.stopped && slotsDrained(spawned.records)) this.disposeSpawned(entry, spawned);
  }

  private disposeSpawned(entry: LiveComponent, spawned: Spawned): void {
    const index = entry.spawned.indexOf(spawned);
    if (index < 0) return;
    entry.spawned.splice(index, 1);
    spawned.disposed = true;
    spawned.trigger.live -= 1;
    for (const cancel of spawned.cancel.splice(0)) cancel();
    this.disposeRecords(spawned.records, spawned.node);
    this.publishStats();
  }

  private disposeAllSpawned(entry: LiveComponent): void {
    for (const spawned of [...entry.spawned]) this.disposeSpawned(entry, spawned);
  }

  private assign(command: Assignment): void {
    const key = liveKey(command.actorGuid, command.componentId);
    const previous = this.live.get(key);
    if (previous) this.retire(previous);
    this.unknown.delete(key);
    const guid = command.particleSystemGuid?.trim();
    if (!guid) { this.publishStats(); return; }
    if (!this.library.systems.has(guid)) {
      this.unknown.set(key, command);
      this.onDiagnostic?.({ code: "particle.unknown_system", message: "The Particle component's Particle System is no longer in this project, so nothing plays. Choose another Particle System on the component.", assetGuid: guid });
      this.publishStats();
      if (command.play !== false) this.report(command, command.generation ?? 0, "failed");
      return;
    }
    // Desired state is published before any native or material callback can run.
    const entry: LiveComponent = { key, command: { ...command, particleSystemGuid: guid }, desiredPlaying: command.play !== false,
      playGeneration: command.generation ?? 0,
      parameterValues: new Map(Object.entries(command.parameters ?? {}).map(([name, value]) => [name.trim(), [...value]])),
      parametersDirty: false, state: "preparing", generation: 0, scene: null, node: null, systems: [], ghosts: [], spawned: [],
      source: null, earlyBursts: [], cancel: [], building: false };
    this.live.set(key, entry);
    this.prepare(entry);
    this.publishStats();
  }

  private hostFor(entry: LiveComponent): Scene | null {
    if (entry.warm) return this.scene;
    return this.sceneForSlot ? this.sceneForSlot(entry.command.slotId) : this.scene;
  }

  /** A warm entry's problems are reported when a component plays its system, not at the load. */
  /** An asset as a message names it (`assetMessageLabel`). */
  private label(kind: string, guid: string | null | undefined, fallback: string): string {
    return assetMessageLabel(kind, guid, this.assetName, fallback);
  }

  /** An emitter asset as a message names it: a Particle Graph or a Particle Emitter, by the library's kind. */
  private emitterLabel(guid: string, fallback: string): string {
    return this.label(this.library.emitters.get(guid)?.kind === "graph" ? "Particle Graph" : "Particle Emitter", guid, fallback);
  }

  /** An emitter that could not start: its name, the engine's reason, and what to check. */
  private applyFailedMessage(guid: string, error: unknown): string {
    return `${this.emitterLabel(guid, "A particle emitter")} could not start${reasonSuffix(error)}. Check its Material, or reopen it.`;
  }

  private diagnose(entry: LiveComponent, diagnostic: ParticleServiceDiagnostic): void {
    if (!entry.warm) this.onDiagnostic?.(diagnostic);
  }

  private current(entry: LiveComponent, generation: number): boolean {
    return !this.disposed && this.live.get(entry.key) === entry && entry.generation === generation &&
      entry.state !== "retired" && !entry.scene?.isDisposed && this.hostFor(entry) === entry.scene;
  }

  private refreshOwner(entry: LiveComponent): void {
    const host = this.hostFor(entry);
    // Without a node it waits for its owner's Scene ("preparing"), or it stopped or failed and its next Play builds it.
    if (host === entry.scene && (entry.node || entry.state !== "preparing")) return;
    if (host !== entry.scene) { this.disposeGhosts(entry); this.disposeAllSpawned(entry); }
    // A run that was draining ends with the Scene it was in; one that has ended is built where its next Play finds it.
    if (entry.state === "draining") this.endDrain(entry);
    if (!entry.node && entry.state === "ready-stopped") return;
    this.releaseBundle(entry);
    this.prepare(entry);
  }

  private slotContext(entry: LiveComponent, host: Scene, node: Mesh, space: ParticleSpace): SlotContext {
    return {
      host, node, space, generation: entry.generation,
      sorting: resolveSortingLayer(this.sortingLayers?.() ?? DEFAULT_SORTING_LAYERS, entry.command.sortingLayer?.trim() || "Default", entry.command.orderInLayer ?? 0),
      // The owning engine decides, not the last-created one.
      backend: particleSimBackend(host.getEngine(), this.gpuRequested),
    };
  }

  private prepare(entry: LiveComponent): void {
    const host = this.hostFor(entry);
    entry.state = "preparing";
    entry.preparationFailed = false;
    if (!host || host.isDisposed) return;
    const payload = this.library.systems.get(entry.command.particleSystemGuid!) ?? null;
    const source: BundleSource = { system: payload, emitters: new Map(), skipped: new Set() };
    entry.source = source;
    if (!payload) { entry.preparationFailed = true; entry.state = "failed"; this.reportFailed(entry); return; }
    entry.scene = host;
    entry.generation = ++this.generation;
    entry.building = true;
    const generation = entry.generation;
    try {
      // A particle system draws only while its emitter survives FrameGraph culling, which drops
      // `visibility = 0` meshes. A geometry-less Mesh stays visible, is always ready and draws nothing;
      // `alwaysSelectAsActiveMesh` keeps it past the frustum test while only its particles are on screen.
      const node = new Mesh(`particleEmitter:${entry.key}`, host);
      entry.node = node;
      node.isPickable = false; drawWhateverTheView(node);
      node.isVisible = !entry.hidden;
      const parent = this.slotMeshes.get(entry.command.slotId) ?? this.resolveEmitter?.(entry.command.slotId);
      if (parent?.getScene() === host) node.parent = parent;
      const context = this.slotContext(entry, host, node, payload.space);
      for (const [index, guid] of payload.emitterGuids.entries()) {
        const emitter = this.library.emitters.get(guid);
        source.emitters.set(guid, emitter);
        if (!emitter) {
          this.diagnose(entry, { code: "particle.unknown_emitter", message: `${this.label("Particle System", entry.command.particleSystemGuid, "A Particle System")} lists an emitter that is no longer in this project, so that emitter does not play. Choose another one in its Emitters.`, assetGuid: guid });
          source.skipped.add(guid);
          continue;
        }
        const record = this.prepareSlot(entry, context, { index, guid, emitter });
        if (record) entry.systems.push(record);
        else source.skipped.add(guid);
      }
      for (const conflict of this.parameterConflicts(entry)) {
        this.diagnose(entry, { code: "particle.parameter_type_conflict", assetGuid: entry.command.particleSystemGuid ?? undefined,
          message: `Parameter "${conflict.name}" has another type in emitter ${conflict.slots.length === 1 ? "slot" : "slots"} ${conflict.slots.map((slot) => slot + 1).join(", ")} of ${this.label("Particle System", entry.command.particleSystemGuid, "the Particle System")}, so ${conflict.slots.length === 1 ? "that slot uses its" : "those slots use their"} own default. Give the parameter one type in every emitter.` });
      }
      // No playable slot: behave as an empty bundle without native systems.
      if (!entry.systems.length) { this.releaseBundle(entry); entry.state = "failed"; this.reportFailed(entry); return; }
      const disposing = host.onDisposeObservable.addOnce(() => this.retire(entry));
      const before = host.onBeforeRenderObservable.add(() => {
        if (!this.current(entry, generation)) return;
        // Before the scene's own pass: the node's world matrix for this frame (cached for that pass).
        node.computeWorldMatrix();
        this.refreshSlots(entry, node);
        try {
          for (const record of entry.systems) {
            // A GPU slot's lifetimes change only when a plan or its driver's Lifetime curve writes them.
            if (record.kind !== "basic" || !record.gpu || record.lifetimeSeen === record.driver.lifetimeWrites) continue;
            record.lifetime = Math.max(record.lifetime, particleLifetimeBound(record.system));
            record.lifetimeSeen = record.driver.lifetimeWrites;
          }
          if (entry.state === "playing" && !this.halted) this.finishOnceRuns(entry, host.getAnimationRatio() || 1);
        } catch (error) { this.fail(entry, generation, error); }
      });
      const after = host.onAfterRenderObservable.add(() => {
        if (!this.current(entry, generation)) return;
        if (entry.state === "playing" && !this.halted) {
          // The driver runs on the simulation clock, so pause (updateSpeed 0) holds it.
          const ratio = host.getAnimationRatio() || 1;
          for (const record of entry.systems) {
            // A slot that waits to become ready has not begun: neither its clock nor its schedule runs (`startSystems`).
            if (record.stopped || !record.started) continue;
            const dt = record.system.updateSpeed * ratio;
            if (record.kind === "basic") {
              if (!record.prewarmPending) record.driver.advance(dt);
              continue;
            }
            record.manual.restore();
            if (record.requestedBurst > 0 && dt > 0) {
              record.manual.queue(record.requestedBurst, dt);
              record.requestedBurst = 0;
            }
          }
        }
        if (entry.hidden) for (const record of entry.systems) stepHidden(record);
        this.finishDrain(entry, generation);
      });
      entry.cancel.push(() => host.onDisposeObservable.remove(disposing), () => host.onBeforeRenderObservable.remove(before), () => host.onAfterRenderObservable.remove(after));
      entry.building = false;
      if (entry.systems.some((record) => record.pending)) {
        // A load waits for it; a world view's steady frame does not: its systems draw nothing until they are ready.
        const readiness = toleratedInSteadyFrames({ isReady: () => isSceneStreamSlotPending(host, entry.command.slotId) });
        host.addIsReadyCheck(readiness);
        markSceneReadinessDirty(host, "particlePreparation", []);
        entry.preparationCheck = () => {
          host.removeIsReadyCheck(readiness);
          markSceneReadinessDirty(host, "particlePrepared", []);
        };
        entry.stopBound = boundParticlePreparation(host.getEngine(), () => {
          const waiting = entry.systems.filter((record) => record.pending).length;
          return `Particle preparation timed out (slots not ready: ${waiting} of ${entry.systems.length}).`;
        }, (error) => this.fail(entry, generation, error));
      }
      this.startIfReady(entry);
    } catch (error) { this.fail(entry, generation, error); }
  }

  /**
   * Before a frame: a Once emitter whose run ends in it emits every burst still due, and stops in the next frame when
   * there was one (`BasicEmissionDriver.finishing`). A hidden one emits none and stops in it.
   */
  private finishOnceRuns(entry: LiveComponent, ratio: number): void {
    for (const record of entry.systems) {
      if (record.kind !== "basic" || !record.once || !record.started || record.stopped) continue;
      const waits = !entry.hidden && record.driver.finishing(record.system.updateSpeed * ratio);
      record.system.targetStopDuration = waits ? Number.POSITIVE_INFINITY : record.appliedPlan.targetStopDuration;
    }
  }

  /** Brings an entry's slots to its emitter node's current scale and its written parameters. */
  private refreshSlots(entry: LiveComponent, node: Mesh): void {
    const effectScale = particleEffectScale(node);
    // A warm bundle keeps effect scale 0 (`slotEffectScale`).
    for (const record of entry.systems) {
      if (!entry.warm && particleEffectScaleChanged(record.effectScale, effectScale)) this.applyEffectScale(entry, record, effectScale);
    }
    if (!entry.parametersDirty) return;
    entry.parametersDirty = false;
    for (const record of entry.systems) this.applySlotParameters(entry, record);
  }

  /** Library documents are replaced, never mutated, so the document object keys its plan. */
  private planFor(document: ParticleGraphDocument): ParticleGraphLowerResult {
    return lowerParticleGraphDocumentCached(document);
  }

  private graphCompileKey(document: ParticleGraphDocument): string {
    const lowered = this.planFor(document);
    return lowered.ok ? lowered.plan.hash : particleGraphCompileKey(document);
  }

  /**
   * Every per-slot failure skips only that slot; the bundle keeps its other slots. The
   * caller adds the returned record to the bundle.
   */
  private prepareSlot(entry: LiveComponent, context: SlotContext, slot: {
    index: number; guid: string; emitter: ParticleLibraryEmitter;
  }): SlotRecord | null {
    const { host, generation } = context;
    const { guid, emitter } = slot;
    const label = emitter.kind === "graph" ? "Particle Graph" : "Particle Emitter";
    const materialGuid = particleEmitterMaterialGuid(emitter);
    if (!materialGuid) {
      this.diagnose(entry, { code: "particle.missing_material", assetGuid: guid, message: `${this.label(label, guid, `A ${label}`)} has no Material, so it does not play. Choose a particle Material on it.` });
      return null;
    }
    let plan: ParticleBuildPlan | null = null;
    if (emitter.kind === "graph") {
      const lowered = this.planFor(emitter.document);
      if (!lowered.ok) {
        const errors = lowered.diagnostics.filter((diagnostic) => diagnostic.severity === "error");
        const first = errors[0];
        this.diagnose(entry, { code: "particle.graph_invalid", assetGuid: guid,
          message: `${this.label("Particle Graph", guid, "A Particle Graph")} has ${errors.length} ${errors.length === 1 ? "error" : "errors"}, so it does not play. Open it and fix its Compiler Results.${first ? ` ${first.message}` : ""}`,
          ...(first?.nodeId ? { nodeId: first.nodeId } : {}), ...(first?.pinId ? { pinId: first.pinId } : {}) });
        return null;
      }
      plan = lowered.plan;
    }
    const lease = this.acquireMaterial?.(materialGuid, { scene: host, instanceKey: this.materialKey }) ?? null;
    if (!lease) {
      this.diagnose(entry, { code: "particle.missing_material", assetGuid: guid,
        message: `${this.label(label, guid, `A ${label}`)} has no particle Material (it is missing, or its Domain is not Particle), so it does not play. Choose a Material whose Domain is Particle on it.` });
      return null;
    }
    let record: SlotRecord | null = null;
    try {
      const created = plan && emitter.kind === "graph"
        ? this.createGraphSlot(entry, context, slot, plan, lease, materialGuid, emitter.document)
        : emitter.kind === "basic" ? this.createBasicSlot(entry, context, slot, emitter.payload, lease) : null;
      if (!created) {
        // Graph build diagnostics were reported by `createGraphSlot`.
        lease.release();
        return null;
      }
      record = created.record;
      const system = record.system;
      // Graph blocks start at their defaults; Basic slots were created with their values.
      if (record.kind === "graph") this.applySlotParameters(entry, record);
      registerSceneStreamParticle(system, entry.command.slotId);
      const ready = bindParticleMaterial(system, lease.resource);
      this.applySpeed(record);
      applySortingToParticleSystem(system, context.sorting);
      const owned = record;
      const stopped = system.onStoppedObservable.add(() => {
        // Babylon notifies before setting its own stopped flag; a drain marks records first.
        if (!this.current(entry, generation) || owned.stopped) return;
        owned.stopped = true;
        if (owned.kind === "basic") owned.driver.halt();
        if (entry.state === "playing" && entry.systems.every((other) => other.stopped)) this.beginDrain(entry, "finished");
      });
      record.cancel.push(() => system.onStoppedObservable.remove(stopped));
      if (record.kind === "basic" && record.gpu) {
        const basic = record;
        const draw = system.onBeforeDrawParticlesObservable.add(() => {
          if (!this.current(entry, generation)) return;
          // Babylon draws only after its prewarm, so bursts queued from now on are rendered.
          if (basic.prewarmPending) {
            basic.prewarmPending = false;
            this.applySpeed(basic);
          }
          // The system steps once per scene frame, on its first draw (MULTIPLYADD
          // draws twice, and Render Target Captures draw in the same frame).
          const frame = host.getFrameId();
          if (basic.lastFrame === frame) return;
          basic.lastFrame = frame;
          if (basic.stopped) basic.drainedTime += particleSimulationDelta(system);
        });
        record.cancel.push(() => system.onBeforeDrawParticlesObservable.remove(draw));
      }
      this.waitFor(entry, record, generation, ready, lease);
      if (lease.ready) this.waitFor(entry, record, generation, lease.ready, lease);
      if (created.buildReady) this.waitFor(entry, record, generation, created.buildReady);
      return record;
    } catch (error) {
      entry.preparationFailed = true;
      if (record) this.disposeSlots([record]);
      lease.release();
      this.diagnose(entry, { code: "particle.apply_failed", assetGuid: guid, message: this.applyFailedMessage(guid, error) });
      return null;
    }
  }

  private createBasicSlot(entry: LiveComponent, context: SlotContext, slot: { index: number; guid: string },
    payload: ParticleEmitterPayload, lease: ParticleMaterialLease): CreatedSlot {
    const basePlan = resolveBasicEmitterPlan(payload, { backend: context.backend, space: context.space });
    const effectScale = this.slotEffectScale(entry, context.node);
    const plan = scaleBasicEmitterPlan(this.basicParameterPlan(entry, slot.index, payload, basePlan), effectScale);
    const gpu = context.backend !== "cpu";
    const system = createBabylonParticleSystem(`particle:${entry.key}:${slot.index}`, context.host, plan.capacity, gpu);
    try {
      system.emitter = context.node;
      applyBasicEmitterPlan(system, plan, "create");
      return { record: { kind: "basic", index: slot.index, emitterGuid: slot.guid, system, lease, gpu, backend: context.backend,
        payload, basePlan, appliedPlan: plan, driver: createBasicEmissionDriver(system, plan.schedule), prewarmPending: gpu && plan.preWarmCycles > 0,
        replaced: [], pending: 0, updateSpeed: plan.updateSpeed, started: false, stopped: false, once: payload.emitter.loop === "once", effectScale,
        lifetime: plan.lifetimeBound, lifetimeSeen: -1, drainedTime: 0, hiddenTime: 0, lastFrame: -1, cancel: [] } };
    } catch (error) {
      system.dispose();
      throw error;
    }
  }

  /**
   * A new slot's effect scale: its emitter node's, or 0 for a warm bundle, which draws only to first-draw its programs,
   * in frames a player may see (`drawWarmSystems`): its particles have no size, so it shows nothing. (A node scaled to
   * 0 would not do: the view's cull leaves such an emitter, and so its particles, out.)
   */
  private slotEffectScale(entry: LiveComponent, node: Mesh): number {
    return entry.warm ? 0 : createdEffectScale(node);
  }

  /** Builds synchronously; build problems are reported per graph node and skip only this slot. */
  private createGraphSlot(entry: LiveComponent, context: SlotContext, slot: { index: number; guid: string },
    plan: ParticleBuildPlan, lease: ParticleMaterialLease, materialGuid: string, document: ParticleGraphDocument, depth = 0): CreatedSlot | null {
    const triggers: SpawnTrigger[] = [];
    const realized = realizeParticleGraph(plan, { scene: context.host, name: `particle:${entry.key}:${slot.index}`,
      emitter: context.node, space: context.space, noise: (textureGuid) => this.noiseSource(entry, textureGuid),
      meshShape: (properties) => this.meshShapeSource(entry, context, properties),
      spawn: (properties) => this.spawnSink(entry, context, properties, depth, triggers),
      ...(this.globalParameters ? { globalParameters: this.globalParameters } : {}) });
    if (realized.ok === false) {
      closeSpawnTriggers(triggers);
      for (const diagnostic of realized.diagnostics) this.diagnose(entry, { ...diagnostic, assetGuid: slot.guid });
      return null;
    }
    const system = realized.system;
    const effectScale = this.slotEffectScale(entry, context.node);
    const bornScale = installParticleGraphEffectScale(system, effectScale, realized.effectScaleBlocks);
    // Node-built systems compute their rate from the Emit Rate input each frame.
    const rate = (system as unknown as { _calculateEmitRate?: () => number })._calculateEmitRate;
    return {
      record: { kind: "graph", gpu: false, index: slot.index, emitterGuid: slot.guid, system, lease,
        set: realized.set, compileKey: plan.hash, materialGuid, document, parameterBlocks: realized.parameterBlocks,
        replaced: [], pending: 0, updateSpeed: system.updateSpeed, started: false, stopped: false, once: plan.settings.loop === "once", effectScale, bornScale, triggers, cancel: [],
        manual: createManualEmission(system, () => rate ? rate.call(system) : system.emitRate), requestedBurst: 0 },
      buildReady: realized.buildReady,
    };
  }

  /**
   * Counts one readiness promise on the slot. `lease` names the Material lease the
   * promise belongs to: once a rebind replaced that lease, releasing it cancels its
   * preparation, and that rejection only settles the wait instead of failing the slot.
   */
  private waitFor(entry: LiveComponent, record: SlotRecord, generation: number, ready: Promise<void>,
    lease?: ParticleMaterialLease): void {
    record.pending += 1;
    const settle = () => {
      if (!this.current(entry, generation) || !entry.systems.includes(record)) return;
      record.pending -= 1;
      // A slot rebuilt inside a playing bundle starts on its own.
      if (entry.state === "playing") this.startSystems(entry);
      else this.startIfReady(entry);
    };
    void ready.then(settle, (error: unknown) => {
      if (lease && record.lease !== lease) { settle(); return; }
      const fallback = this.current(entry, generation) && entry.systems.includes(record) ? lease?.fallback?.() : null;
      if (!lease || !fallback) { this.failSlot(entry, record, generation, error); return; }
      record.lease = fallback;
      lease.release();
      try {
        const bound = bindParticleMaterial(record.system, fallback.resource), release = () => this.releaseReplaced(record);
        void bound.then(release, release);
        this.waitFor(entry, record, generation, bound, fallback);
        settle();
      } catch (failure) { this.failSlot(entry, record, generation, failure); }
    });
  }

  private startIfReady(entry: LiveComponent): void {
    if (!this.current(entry, entry.generation) || entry.building || !entry.systems.length || entry.systems.some((record) => record.pending)) return;
    if (entry.state !== "preparing" && entry.state !== "ready-stopped") return;
    entry.stopBound?.(); entry.stopBound = undefined;
    entry.preparationCheck?.(); entry.preparationCheck = undefined;
    entry.state = entry.desiredPlaying ? "playing" : "ready-stopped";
    if (entry.desiredPlaying) {
      for (const { count, slot } of entry.earlyBursts.splice(0)) burstSlots(entry, count, slot);
      this.startSystems(entry);
    }
    this.publishStats();
  }

  /**
   * Starts a playing entry's ready systems. While paused they wait for `setPaused(false)`:
   * prewarm at `updateSpeed` 0 would simulate nothing and never run again. A CPU system with Pre Warm waits until its
   * effect shows, as a GPU one pre-warms in its first draw: hidden, it would emit nothing, or its particles would die unseen.
   */
  private startSystems(entry: LiveComponent): void {
    if (entry.warm || this.halted || entry.scene && isSceneStreamSlotPending(entry.scene, entry.command.slotId)) return;
    this.waitingToStart.delete(entry);
    let unready = false;
    const hidden = this.hiddenNow(entry);
    const prewarms = (record: SlotRecord) => (record.system as ParticleSystem | GPUParticleSystem).preWarmCycles > 0;
    const waitsToShow = (record: SlotRecord) => hidden && !record.gpu && prewarms(record);
    if (entry.systems.some((record) => !record.started && prewarms(record) && !waitsToShow(record))) {
      // Pre Warm simulates its seconds at once, where the emitter stands: a new actor's is at the origin until its first pose.
      if (this.slotPosed?.(entry.command.slotId) === false) {
        this.waitingToStart.add(entry);
        return;
      }
      if (entry.node) {
        entry.node.computeWorldMatrix(true);
        this.refreshSlots(entry, entry.node);
      }
    }
    for (const record of entry.systems) {
      // A start observer may Stop or replace the entry.
      if (!this.current(entry, entry.generation) || !entry.desiredPlaying || entry.state !== "playing") break;
      if (record.started || record.pending) continue;
      if (waitsToShow(record)) {
        // Showing it starts it (`setHidden`): no frame asks for it until then.
        if (!entry.hidden) this.setHidden(entry, true);
        continue;
      }
      // A system starts once it can draw. Until its programs and textures are ready Babylon draws nothing for it (a
      // steady frame does not wait for it), while its clock would run: a one-shot would spend its Duration, or end,
      // unseen. It waits, from frame to frame, within a stall bound.
      // One drawing unstarted in this frame (a starting-state draw's) starts in the next, once it is put back.
      if (!record.system.isReady() || drawingUnstarted.has(record.system)) {
        unready = true;
        this.waitingToStart.add(entry);
        break;
      }
      // A system whose programs no draw on the Engine has used (one Play's load did not know of) starts within the
      // frame's first-draw budget, so several spawned in one frame do not first-draw together.
      if (!this.programsDrawn(record.system)) {
        if (this.firstDrawBudget <= 0) {
          this.waitingToStart.add(entry);
          break;
        }
        this.firstDrawBudget -= 1;
      }
      record.started = true;
      // CPU Pre Warm runs inside `start()`: it simulates the authored seconds, not slowed ones.
      if (this.timeScale !== 1) record.system.updateSpeed = record.updateSpeed;
      record.system.start(0);
      this.applySpeed(record);
    }
    this.boundReadinessWait(entry, unready);
  }

  /**
   * A playing bundle whose systems wait to become ready (`startSystems`) is bounded like its preparation: a program
   * that never links fails it (`particle.apply_failed`, reported as `failed`) instead of leaving it waiting for good.
   */
  private boundReadinessWait(entry: LiveComponent, waiting: boolean): void {
    if (!waiting) {
      entry.stopBound?.();
      entry.stopBound = undefined;
      return;
    }
    const host = entry.scene;
    if (entry.stopBound || !host) return;
    const generation = entry.generation;
    entry.stopBound = boundParticlePreparation(host.getEngine(), () => {
      const waiting = entry.systems.filter((record) => !record.started && !record.system.isReady()).length;
      return `Particle preparation timed out (slots not ready to draw: ${waiting} of ${entry.systems.length}).`;
    }, (error) => this.fail(entry, generation, error));
  }

  /** Each frame admits `FIRST_DRAWS_PER_FRAME` new systems, then starts the entries that waited, in order. */
  private startWaitingSystems(): void {
    this.firstDrawBudget = FIRST_DRAWS_PER_FRAME;
    if (!this.waitingToStart.size) return;
    // A copy: starting an entry can take it out of the Set and put it back.
    for (const entry of [...this.waitingToStart]) {
      if (this.live.get(entry.key) !== entry) this.waitingToStart.delete(entry);
      else this.startSystems(entry);
      if (this.firstDrawBudget <= 0) break;
    }
  }

  /**
   * Play. Overlap leaves a draining run, or a playing one whose emitters are all Once, to drain
   * as a ghost while a new run starts; a looping run keeps playing. Restart (the Retrigger, or
   * `force` for Restart Particles) cuts what is on screen, ghosts included, and starts again.
   */
  private play(entry: LiveComponent, retrigger: "overlap" | "restart", force: boolean): void {
    const onScreen = entry.state === "playing" || entry.state === "draining";
    if (force || (retrigger === "restart" && onScreen)) {
      entry.earlyBursts.length = 0;
      this.disposeGhosts(entry);
      this.disposeAllSpawned(entry);
      entry.desiredPlaying = true;
      this.releaseBundle(entry);
      this.prepare(entry);
      return;
    }
    // A Play that failed is over: this one prepares the effect again, and reports again if that fails too.
    if (entry.desiredPlaying && entry.state !== "failed") {
      if (entry.state !== "playing" || !entry.systems.length || !entry.systems.every((record) => record.once)) return;
      this.beginDrain(entry, "stopped");
    }
    entry.desiredPlaying = true;
    if (entry.state === "draining") this.ghost(entry);
    if (!entry.node) this.prepare(entry);
    else this.startIfReady(entry);
  }

  /** Detaches the draining bundle as a ghost; the oldest ghost beyond the cap is cut. */
  private ghost(entry: LiveComponent): void {
    const host = entry.scene;
    const node = entry.node;
    const records = entry.systems.splice(0);
    entry.node = null;
    // Cancels the entry's per-bundle observers; nothing native is left in it to dispose.
    this.releaseBundle(entry);
    if (!host || host.isDisposed || !records.length) {
      this.disposeRecords(records, node);
      return;
    }
    const ghost: Ghost = { records, node, cancel: [] };
    for (const record of records) {
      // Observers bound to the bundle's generation are inert now; a GPU slot needs its drain clock.
      for (const cancel of record.cancel.splice(0)) cancel();
      if (record.kind !== "basic" || !record.gpu) continue;
      const basic = record;
      const draw = basic.system.onBeforeDrawParticlesObservable.add(() => {
        const frame = host.getFrameId();
        if (basic.lastFrame === frame) return;
        basic.lastFrame = frame;
        basic.drainedTime += particleSimulationDelta(basic.system);
      });
      basic.cancel.push(() => basic.system.onBeforeDrawParticlesObservable.remove(draw));
    }
    const after = host.onAfterRenderObservable.add(() => {
      if (entry.hidden) for (const record of records) stepHidden(record);
      if (slotsDrained(records)) this.disposeGhost(entry, ghost);
    });
    const disposing = host.onDisposeObservable.addOnce(() => this.disposeGhost(entry, ghost));
    ghost.cancel.push(() => host.onAfterRenderObservable.remove(after), () => host.onDisposeObservable.remove(disposing));
    entry.ghosts.push(ghost);
    while (entry.ghosts.length > PARTICLE_GHOSTS_PER_COMPONENT) this.disposeGhost(entry, entry.ghosts[0]!);
  }

  private disposeGhost(entry: LiveComponent, ghost: Ghost): void {
    const index = entry.ghosts.indexOf(ghost);
    if (index < 0) return;
    entry.ghosts.splice(index, 1);
    for (const cancel of ghost.cancel.splice(0)) cancel();
    this.disposeRecords(ghost.records, ghost.node);
    this.publishStats();
  }

  private disposeGhosts(entry: LiveComponent): void {
    for (const ghost of [...entry.ghosts]) this.disposeGhost(entry, ghost);
  }

  private stop(entry: LiveComponent): void {
    const wasPlaying = entry.desiredPlaying;
    entry.desiredPlaying = false;
    entry.earlyBursts.length = 0;
    if (entry.state === "preparing" || entry.state === "failed") {
      const failed = entry.state === "failed";
      this.releaseBundle(entry);
      entry.state = "ready-stopped";
      // Stopped before it drew anything: it ends now. A failed bundle already reported.
      if (wasPlaying && !failed) this.report(entry.command, entry.playGeneration, "stopped", entry);
    } else if (entry.state === "playing") this.beginDrain(entry, "stopped");
  }

  /** Stops every emitter that is still running; Once emitters that finished earlier keep their drain time. */
  private beginDrain(entry: LiveComponent, reason: "finished" | "stopped"): void {
    if (this.live.get(entry.key) !== entry || entry.state !== "playing") return;
    entry.desiredPlaying = false;
    entry.endReason = reason;
    entry.state = "draining";
    for (const record of entry.systems) {
      if (record.kind === "basic") record.lifetime = Math.max(record.lifetime, particleLifetimeBound(record.system));
      if (record.stopped) continue;
      if (record.kind === "basic") {
        // Halt first: the driver would otherwise restore rate emission over the mute.
        record.driver.halt();
        record.drainedTime = 0;
      }
      record.stopped = true;
      record.system.manualEmitCount = 0;
      record.system.stop();
    }
    this.publishStats();
  }

  private finishDrain(entry: LiveComponent, generation: number): void {
    if (!this.current(entry, generation) || entry.state !== "draining") return;
    if (slotsDrained(entry.systems)) this.endDrain(entry);
  }

  /** The run is over: its bundle goes, and it is reported. */
  private endDrain(entry: LiveComponent): void {
    this.releaseBundle(entry);
    entry.state = "ready-stopped";
    this.publishStats();
    this.report(entry.command, entry.playGeneration, entry.endReason ?? "finished", entry);
  }

  /** A bundle that was to play has no playable slot. */
  private reportFailed(entry: LiveComponent): void {
    if (entry.desiredPlaying) this.report(entry.command, entry.playGeneration, "failed", entry);
  }

  /** Previews and Play's load warm-up never report; retire and despawn never call this. */
  private report(command: Assignment, generation: number, reason: ParticlePlaybackEndReason, entry?: LiveComponent): void {
    if (this.statsScope === "local" || entry?.warm || this.disposed || !this.onPlaybackEnded) return;
    this.onPlaybackEnded({ actorGuid: command.actorGuid, componentId: command.componentId, generation, reason });
  }

  /** Bundle-level failure: preparation timeout or a native throw outside one slot. */
  private fail(entry: LiveComponent, generation: number, error: unknown): void {
    if (!this.current(entry, generation)) return;
    entry.preparationFailed = true;
    this.releaseBundle(entry);
    entry.state = "failed";
    this.diagnose(entry, { code: "particle.apply_failed", assetGuid: entry.command.particleSystemGuid ?? undefined,
      message: `${this.label("Particle System", entry.command.particleSystemGuid, "A Particle System")} could not start${reasonSuffix(error)}. Check its emitters and their Materials.` });
    this.publishStats();
    this.reportFailed(entry);
  }

  /** An async Material failure retires only its slot; the other slots may start. */
  private failSlot(entry: LiveComponent, record: SlotRecord, generation: number, error: unknown): void {
    if (!this.current(entry, generation) || !entry.systems.includes(record)) return;
    entry.preparationFailed = true;
    this.removeSlot(entry, record, { code: "particle.apply_failed", assetGuid: record.emitterGuid, message: this.applyFailedMessage(record.emitterGuid, error) });
    this.publishStats();
  }

  /** Disposes one slot of a live bundle and marks it skipped, so the next edit to its source prepares it again. */
  private removeSlot(entry: LiveComponent, record: SlotRecord, diagnostic?: ParticleServiceDiagnostic): void {
    const index = entry.systems.indexOf(record);
    if (index < 0) return;
    entry.systems.splice(index, 1);
    this.disposeSlots([record]);
    record.lease.release();
    if (diagnostic) this.diagnose(entry, diagnostic);
    this.afterSlotSkipped(entry, record.emitterGuid);
  }

  /** A bundle without its last slot fails; one whose remaining slots all stopped drains. */
  private afterSlotSkipped(entry: LiveComponent, guid: string): void {
    entry.source?.skipped.add(guid);
    if (!entry.systems.length) {
      this.releaseBundle(entry);
      entry.state = "failed";
      this.reportFailed(entry);
    } else if (entry.state === "playing" && entry.systems.every((other) => other.stopped)) this.beginDrain(entry, "finished");
    else this.startIfReady(entry);
  }

  /** Worst change tier between a prepared bundle's sources and `library`. */
  private changeTier(entry: LiveComponent, library: ParticleLibrary): LibraryChange {
    const source = entry.source;
    const failed = entry.state === "failed";
    // Released bundles and bundles waiting for their owner prepare from the new library.
    if (!source || (!entry.node && !failed) || entry.state === "draining" || entry.state === "retired") return NO_CHANGE;
    const nextSystem = library.systems.get(entry.command.particleSystemGuid!);
    // Parameter defaults are values the slots apply live; anything else re-prepares the bundle.
    const withoutDefaults = (system: ParticleSystemPayload | null | undefined) => system && { ...system, parameterDefaults: undefined };
    if (!sameContent(withoutDefaults(source.system), withoutDefaults(nextSystem))) return BUNDLE_REBUILD;
    let tier: ParticleEmitterChangeTier = sameContent(source.system?.parameterDefaults, nextSystem?.parameterDefaults) ? "none" : "live";
    for (const [guid, previous] of source.emitters) {
      const next = library.emitters.get(guid);
      if (!previous || !next || previous.kind !== next.kind) {
        if (!sameContent(previous, next)) return BUNDLE_REBUILD;
        continue;
      }
      const emitterTier = previous.kind === "basic" && next.kind === "basic"
        ? particleEmitterChangeTier(previous.payload, next.payload)
        : previous.kind === "graph" && next.kind === "graph" ? this.graphChangeTier(previous.document, next.document) : "rebuild";
      if (emitterTier === "none") continue;
      if (failed || source.skipped.has(guid)) return BUNDLE_REBUILD;
      // A Basic rebuild prepares the bundle again; a graph rebuild replaces only its slots.
      if (emitterTier === "rebuild" && previous.kind === "basic") return BUNDLE_REBUILD;
      tier = maxTier(tier, emitterTier);
    }
    return { tier, bundle: false };
  }

  /**
   * `rebuild` when the position-free compile key changes (settings, nodes, edges or
   * values); `live` when only the Material changes (rebound on the running system).
   * Moving a node or renaming the graph changes nothing.
   */
  private graphChangeTier(previous: ParticleGraphDocument, next: ParticleGraphDocument): ParticleEmitterChangeTier {
    if (previous === next) return "none";
    if (this.graphCompileKey(previous) !== this.graphCompileKey(next)) return "rebuild";
    if (previous.materialGuid !== next.materialGuid) return next.materialGuid ? "live" : "rebuild";
    // Parameter names and defaults stay out of the compile key: their blocks take the new values.
    return sameContent(previous.parameters, next.parameters) ? "none" : "live";
  }

  private applyInPlace(entry: LiveComponent): void {
    const source = entry.source!;
    const nextSystem = this.library.systems.get(entry.command.particleSystemGuid!);
    if (nextSystem) source.system = nextSystem;
    const space = source.system!.space;
    for (const record of [...entry.systems]) {
      // An earlier slot's failure may have released the bundle.
      if (!entry.systems.includes(record)) continue;
      const next = this.library.emitters.get(record.emitterGuid);
      if (record.kind === "graph") {
        if (next?.kind === "graph") this.applyGraphEdit(entry, record, next.document);
        continue;
      }
      if (next?.kind !== "basic") continue;
      const tier = particleEmitterChangeTier(record.payload, next.payload);
      if (tier === "none") {
        // A System default change: the slot's values may differ.
        this.applySlotParameters(entry, record);
        continue;
      }
      try {
        const basePlan = resolveBasicEmitterPlan(next.payload, { backend: record.backend, space });
        const plan = scaleBasicEmitterPlan(this.basicParameterPlan(entry, record.index, next.payload, basePlan), record.effectScale);
        record.lifetimeSeen = -1;
        applyBasicEmitterPlan(record.system, plan, tier === "respawn" ? "respawn" : "live");
        record.driver.setSchedule(plan.schedule);
        record.lifetime = Math.max(record.lifetime, plan.lifetimeBound);
        record.payload = next.payload;
        record.basePlan = basePlan;
        record.appliedPlan = plan;
      } catch (error) {
        this.failSlot(entry, record, entry.generation, error);
      }
    }
    for (const guid of source.emitters.keys()) source.emitters.set(guid, this.library.emitters.get(guid));
  }

  private applyGraphEdit(entry: LiveComponent, record: GraphSlot, document: ParticleGraphDocument): void {
    if (this.graphCompileKey(document) !== record.compileKey || !document.materialGuid) {
      this.rebuildGraphSlot(entry, record);
      return;
    }
    if (document.materialGuid !== record.materialGuid) this.rebindGraphMaterial(entry, record, document.materialGuid);
    record.document = document;
    this.applySlotParameters(entry, record);
  }

  /**
   * The System's parameter state for one slot: its defaults and the names this slot declares
   * with a type that conflicts with an earlier slot's (those keep the slot's own defaults).
   */
  private slotParameterOptions(entry: LiveComponent, index: number) {
    return {
      systemDefaults: entry.source?.system?.parameterDefaults ?? {},
      componentValues: entry.parameterValues,
      conflicting: particleSlotConflicts(this.parameterConflicts(entry), index),
    };
  }

  private parameterConflicts(entry: LiveComponent) {
    const system = entry.source?.system ?? null;
    if (!system) return [];
    const guid = entry.command.particleSystemGuid ?? "";
    const emitters = new Map<string, ParticleLibraryEmitter>();
    for (const [emitterGuid, emitter] of entry.source?.emitters ?? []) if (emitter) emitters.set(emitterGuid, emitter);
    return particleSystemParameters({ emitters, systems: new Map([[guid, system]]) }, guid).conflicts;
  }

  /** A Basic payload's plan with the slot's parameter values applied. */
  private basicParameterPlan(entry: LiveComponent, index: number, payload: ParticleEmitterPayload, basePlan: BasicEmitterPlan): BasicEmitterPlan {
    if (!payload.bindings.length) return basePlan;
    const values = particleSlotParameterValues({ kind: "basic", payload }, this.slotParameterOptions(entry, index));
    return applyBasicParameters(basePlan, payload.bindings, values, { gravityEnabled: payload.forces.gravity.enabled });
  }

  /** Writes a slot's current parameter values: graph input blocks, or the Basic targets they drive. */
  private applySlotParameters(entry: LiveComponent, record: SlotRecord): void {
    try {
      if (record.kind === "graph") {
        if (!record.parameterBlocks.size) return;
        const values = particleSlotParameterValues({ kind: "graph", document: record.document }, this.slotParameterOptions(entry, record.index));
        for (const parameter of record.document.parameters ?? []) {
          for (const block of record.parameterBlocks.get(parameter.id) ?? []) {
            setParticleInputBlockValue(block, parameter.type, values.get(parameter.name) ?? parameter.defaultValue);
          }
        }
        return;
      }
      if (!record.payload.bindings.length) return;
      this.writeBasicPlan(entry, record);
    } catch (error) {
      this.failSlot(entry, record, entry.generation, error);
    }
  }

  /**
   * The emitter node's world scale moved: particles born from now on use `scale`. Basic slots write their
   * scaled values (uniforms; a GPU gradient texture only when Speed Limit's keys changed); graph slots stamp
   * new particles. Live particles keep the scale they were born with.
   */
  private applyEffectScale(entry: LiveComponent, record: SlotRecord, scale: number): void {
    record.effectScale = scale;
    if (record.kind === "graph") {
      record.bornScale.set(scale);
      return;
    }
    try {
      this.writeBasicPlan(entry, record);
    } catch (error) {
      this.failSlot(entry, record, entry.generation, error);
    }
  }

  /** Writes a Basic slot's plan with its current parameter values and effect scale. */
  private writeBasicPlan(entry: LiveComponent, record: BasicSlot): void {
    const plan = scaleBasicEmitterPlan(this.basicParameterPlan(entry, record.index, record.payload, record.basePlan), record.effectScale);
    record.lifetimeSeen = -1;
    applyBasicParameterPlan(record.system, plan, record.appliedPlan);
    record.driver.setSchedule(plan.schedule);
    record.lifetime = Math.max(record.lifetime, plan.lifetimeBound);
    record.appliedPlan = plan;
  }

  /** Replaces one graph slot inside its bundle; the other slots keep their particles. */
  private rebuildGraphSlot(entry: LiveComponent, record: GraphSlot): void {
    const index = entry.systems.indexOf(record);
    const host = entry.scene;
    const node = entry.node;
    const payload = entry.source?.system;
    const emitter = this.library.emitters.get(record.emitterGuid);
    if (index < 0 || !host || !node || !payload || !emitter) return;
    entry.systems.splice(index, 1);
    this.disposeSlots([record]);
    record.lease.release();
    const next = this.prepareSlot(entry, this.slotContext(entry, host, node, payload.space),
      { index: record.index, guid: record.emitterGuid, emitter });
    if (!next) {
      // Reported by `prepareSlot`; an invalid or unbuildable graph leaves the slot skipped.
      this.afterSlotSkipped(entry, record.emitterGuid);
      return;
    }
    entry.systems.splice(index, 0, next);
    if (entry.state === "playing") this.startSystems(entry);
  }

  /**
   * Gives running systems the Materials their emitters ask for at quality `level` (a Quality Switch), one a call, and
   * returns whether any is left: call it again each frame until none is. A system without its programs draws nothing, so
   * each Particle System's are compiled and first drawn beside it first (`drawWarmSystems`), and until then its particles
   * keep the Material they have. One that has not started yet, as in a load, takes the new one at once. Particles that
   * spawn from then on lease the new one by themselves.
   */
  refreshMaterials(level: string): boolean {
    let left = false;
    for (const entry of [...this.live.values()]) {
      if (entry.warm || !entry.scene || entry.state === "failed") continue;
      for (const record of entry.systems) {
        const guid = record.kind === "graph" ? record.materialGuid : record.payload.render.materialGuid;
        const lease = guid ? this.acquireMaterial?.(guid, { scene: entry.scene, instanceKey: this.materialKey }) : null;
        if (!lease) continue;
        const system = entry.command.particleSystemGuid!;
        const same = lease.key === record.lease.key;
        if (!same && !record.started) {
          this.bindLease(entry, record, lease);
          continue;
        }
        if (!same && !this.holdWarmSystem(system, REFRESH_WARM, true, `${system}:${level}`).entry) {
          this.bindLease(entry, record, lease);
          return true;
        }
        if (same || this.refreshed.has(lease.key)) lease.release();
        else this.refreshed.set(lease.key, lease);
        left ||= !same;
      }
    }
    if (!left) this.endRefresh();
    return left;
  }

  private endRefresh(): void {
    for (const lease of this.refreshed.values()) lease.release();
    this.refreshed.clear();
    this.releaseWarmOwner(REFRESH_WARM);
  }

  /** Binds another Material to a running graph system. */
  private rebindGraphMaterial(entry: LiveComponent, record: GraphSlot, materialGuid: string): void {
    const host = entry.scene;
    if (!host) return;
    const lease = this.acquireMaterial?.(materialGuid, { scene: host,
      instanceKey: this.materialKey }) ?? null;
    if (!lease) {
      this.removeSlot(entry, record, { code: "particle.missing_material", assetGuid: record.emitterGuid,
        message: `${this.label("Particle Graph", record.emitterGuid, "A Particle Graph")} has no particle Material (it is missing, or its Domain is not Particle), so it does not play. Choose a Material whose Domain is Particle on it.` });
      return;
    }
    record.materialGuid = materialGuid;
    this.bindLease(entry, record, lease);
  }

  /**
   * Draws a running system with the Material `lease` holds. What it replaces is released once the new Material is bound
   * (or the slot goes), so the system never draws with a released one. A system that runs keeps the Material it has
   * until the Textures of the new one have loaded: a particle program waits for none, and one that loads draws black.
   */
  private bindLease(entry: LiveComponent, record: SlotRecord, lease: ParticleMaterialLease): void {
    const generation = entry.generation;
    record.replaced.push(record.lease);
    record.lease = lease;
    const bind = () => {
      const bound = bindParticleMaterial(record.system, lease.resource);
      const release = () => this.releaseReplaced(record);
      void bound.then(release, release);
      return bound;
    };
    if (record.started && lease.ready) {
      // Another one may have replaced it meanwhile, or the slot be gone.
      this.waitFor(entry, record, generation, lease.ready.then(() => this.current(entry, generation) && entry.systems.includes(record) && record.lease === lease ? bind() : undefined), lease);
      return;
    }
    let ready: Promise<void>;
    try {
      ready = bind();
    } catch (error) {
      this.failSlot(entry, record, generation, error);
      return;
    }
    this.waitFor(entry, record, generation, ready, lease);
    if (lease.ready) this.waitFor(entry, record, generation, lease.ready, lease);
  }

  private releaseReplaced(record: SlotRecord): void {
    for (const lease of record.replaced.splice(0)) lease.release();
  }

  private disposeSlots(records: SlotRecord[]): void {
    for (const record of records) {
      for (const cancel of record.cancel.splice(0)) cancel();
      if (record.kind === "basic") record.driver.halt();
      record.system.stop();
      // The default dispose also releases the system's own readiness texture. A graph set
      // disposes its blocks, and its SystemBlock disposes the system; the set never owns the emitter.
      if (record.kind === "graph") {
        closeSpawnTriggers(record.triggers);
        record.set.dispose();
      } else record.system.dispose();
      this.releaseReplaced(record);
    }
  }

  private releaseBundle(entry: LiveComponent): void {
    entry.generation = ++this.generation;
    entry.stopBound?.(); entry.stopBound = undefined;
    entry.preparationCheck?.(); entry.preparationCheck = undefined;
    for (const cancel of entry.cancel.splice(0)) cancel();
    const records = entry.systems.splice(0);
    const node = entry.node;
    entry.node = null;
    this.disposeRecords(records, node);
    entry.building = false;
  }

  /** Disposes native systems, then their emitter node, then releases their Material leases (newest first). */
  private disposeRecords(records: SlotRecord[], node: Mesh | null): void {
    this.disposeSlots(records);
    node?.dispose();
    for (const record of [...records].reverse()) record.lease.release();
  }

  private retire(entry: LiveComponent): void {
    if (this.live.get(entry.key) !== entry) return;
    this.live.delete(entry.key);
    this.waitingToStart.delete(entry);
    entry.desiredPlaying = false;
    entry.state = "retired";
    this.disposeGhosts(entry);
    this.disposeAllSpawned(entry);
    this.releaseBundle(entry);
    this.publishStats();
  }

  /** Makes this service the one `particleStats` reads next (global scope); the stats are computed then. */
  private publishStats(): void {
    if (this.statsScope === "global") changedStats = this.readStats;
  }
}
