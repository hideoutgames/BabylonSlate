import type { CommandMessage } from "@haptic/bridge";
import {
  DEFAULT_PIXELS_PER_UNIT,
  findCollisionPreset,
  normalizeWaterBlendDistance,
  normalizeWaterDefinition,
  resolveWaterStyling,
  type CollisionPreset,
  type CollisionTriangleMesh,
  type SceneLayerSettings,
  type SerializedActor,
  type SerializedScene,
  type WaterDefinition,
  type WaterStyling,
} from "@haptic/core";
import type { ModelPayload, SpriteAnimationPayload, SpritePayload, TilemapPayload, TilesetPayload } from "@haptic/assets";
import type { Actor, ActorComponent, World } from "@haptic/object-model";
import {
  createPhysicsBackend,
  createSoftwarePhysicsBackend,
  loadRapier2DBackendFactory,
  type Occluder2DShape,
  preloadPhysicsEngine,
  SoftwarePhysicsBackend,
  type PhysicsBackend,
  type PhysicsContactEvent,
  type PhysicsWorldKind,
  type Vec3,
} from "@haptic/physics";
import type { RuntimeDiagnostic } from "./diagnostics";
import { componentIdFromColliderPhysicsId } from "./physics-collider-id";
import { unjoinedConstraintMessage, type UnjoinedConstraint } from "./physics-constraint-sync";
import { PhysicsWorldSync, type PhysicsPoseTracker } from "./physics-sync";
import type { RuntimeSubsystem } from "./runtime-subsystems";
import { sceneRealizationCancelled } from "./scene-realization-work";
import type { ScriptHost } from "./script-host";
import { sceneLayerActors } from "./world-layer-index";

type Vec3Tuple = [number, number, number];

interface RuntimePhysicsWorldsHost {
  world(): World;
  stopped(): boolean;
  /** Advances on Stop; a native load begun earlier is discarded. */
  lifecycleId(): number;
  /** Main-Scene physics simulates root actors whose streamed Scene, if any, is ready. */
  mainActorReady(actor: Actor): boolean;
  /** Optional monotonic revision advancing whenever `mainActorReady` can flip for any actor. */
  mainEligibilityRevision?(): number;
  /** Scene Layer physics simulates layer actors their layer admits early. */
  overlayActorReady(actor: Actor): boolean;
  /** Optional monotonic revision advancing whenever `overlayActorReady` can flip for any actor. */
  overlayEligibilityRevision?(): number;
  /** Some loaded Scene Layer document enables physics; otherwise no layer world can exist. */
  hasPhysicsSceneLayers(): boolean;
  canTickActor(actor: Actor): boolean;
  scripts(): Pick<ScriptHost, "invokeEvent" | "scriptsFor" | "componentsReceive">;
  frameId(): number;
  recordDiagnostic(diagnostic: RuntimeDiagnostic): void;
  emit(command: CommandMessage): void;
  /** A main-Scene body's 2D collider set changed or retired: its 2D light shadow casters follow (`occluders2D`). */
  occludersChanged?(actor: Actor): void;
  /** A Session Report warning about `actor`, grouped under the asset that holds it. */
  warnActor(actor: Actor, code: string, message: string): void;
  actorName(actor: Actor): string;
}

interface RuntimePhysicsWorldsOptions {
  kind: PhysicsWorldKind;
  gravity: Vec3Tuple;
  havokWasmUrl: string | undefined;
  /** The fixed physics step (1 / Physics Rate) native backends start with. */
  fixedStepSeconds: number;
  preferSoftware: boolean;
  pixelsPerUnit?: number;
  tilemaps: Map<string, TilemapPayload>;
  tilesets: Map<string, TilesetPayload>;
  /** Project Water Blend Distance (`RenderProjectSettings.water.blendDistance`); default when absent. */
  waterBlendDistance?: number;
  /** How water is styled as the session starts (`setWaterStyling`): the project's and Scene's; the defaults when absent. */
  waterStyling?: WaterStyling;
  /** Project Collision Presets (`PhysicsProjectSettings.collisionPresets`); every world resolves preset colliders with them. */
  collisionPresets?: readonly Pick<CollisionPreset, "id" | "layer" | "mask" | "overlapMask">[];
  /** Display interpolation every world reports its dynamic and Movement poses to. */
  interpolation?: PhysicsPoseTracker;
}

const vec3 = (value: readonly number[]) => ({ x: value[0], y: value[1], z: value[2] });
const NO_GRAVITY: Vec3Tuple = [0, 0, 0];
/** The script events a contact can invoke (`dispatchContacts`). */
const CONTACT_EVENTS = new Set(["onHit", "onBeginOverlap", "onEndOverlap"]);
/** Key of an overlap's pair, which its End names as its Begin did. */
const overlapPair = ({ actorAId, colliderAId, actorBId, colliderBId }: PhysicsContactEvent) =>
  `${actorAId}\t${colliderAId ?? ""}\t${actorBId}\t${colliderBId ?? ""}`;
/** One component's overlap with another actor: its first collider inside begins it, its last one out ends it. */
interface OverlapSide {
  /** How many pairs of their colliders overlap. */
  count: number;
  /** The last one left in the poll under way, which still begins another: the overlap goes on, unless that one is dropped. */
  passing: boolean;
}

/** An overlap whose Begin was dispatched: its two actors, and the side of each. */
interface OpenOverlap {
  readonly actors: readonly [Actor, Actor];
  readonly sides: readonly [OverlapSide, OverlapSide];
  /** One of them was seen destroyed: the next poll is the last that can end it. */
  left?: boolean;
}

/** A value of each component of an actor for each other actor; it goes with either actor. */
class ActorPairMap<T> {
  private readonly actors = new WeakMap<Actor, Map<string, WeakMap<Actor, T>>>();

  get(self: Actor, componentId: string | undefined, other: Actor): T | undefined {
    return this.actors.get(self)?.get(componentId ?? "")?.get(other);
  }

  set(self: Actor, componentId: string | undefined, other: Actor, value: T): void {
    let components = this.actors.get(self);
    if (!components) this.actors.set(self, (components = new Map()));
    let others = components.get(componentId ?? "");
    if (!others) components.set(componentId ?? "", (others = new WeakMap()));
    others.set(other, value);
  }
}
/** Explicit physics components that need their layer's Enable Physics. */
const LAYER_PHYSICS_COMPONENTS = new Set(["RigidBodyComponent", "ColliderComponent", "BlockingVolumeComponent"]);

/** A physics-enabled Scene Layer instance: its gravity, and its world once first needed. */
interface LayerPhysicsWorld {
  readonly gravity: Vec3Tuple;
  sync: PhysicsWorldSync | null;
}

/**
 * The session's physics worlds: the main Scene world (3D or 2D, replaced when
 * the native backend loads or a Scene changes its world kind) and one 2D world
 * per Scene Layer instance that enables physics, with that layer's gravity.
 * A layer world is created on first need, steps natively only while it is not
 * idle (`PhysicsBackend.idle`) and is disposed with its layer; a layer without Enable Physics has
 * none. Owns backend selection and swaps, gravity, the tile/sprite/model/water
 * content the worlds collide with, complex-collision mesh requests, contact
 * dispatch to scripts and the collision debug view. The driver keeps the
 * step's place in the tick and reads `main` lazily, since it is replaced.
 */
export class RuntimePhysicsWorlds implements RuntimeSubsystem {
  private mainSync: PhysicsWorldSync;
  /** Physics-enabled layer instances in creation order (the step and dispatch order). */
  private readonly layerWorlds = new Map<string, LayerPhysicsWorld>();
  /** Native 2D worlds for layers, once `load` initialized Rapier. */
  private nativeLayerBackend: ((gravity: Vec3) => PhysicsBackend) | null = null;
  /** Native engines `preload` started loading, by world kind. */
  private readonly enginePreloads = new Map<PhysicsWorldKind, Promise<void>>();
  /** Layer assets already warned for physics components without Enable Physics. */
  private readonly warnedLayerAssets = new Set<string>();
  private worldKind: PhysicsWorldKind;
  private generation = 0;
  private currentGravity: Vec3Tuple;
  private readonly havokWasmUrl: string | undefined;
  private readonly fixedStepSeconds: number;
  private readonly preferSoftwarePhysics: boolean;
  private showCollision = false;
  /** Layer worlds whose last collision-view emission was empty. */
  private readonly emptyDebugLayers = new Set<string>();
  private waters = new Map<string, WaterDefinition>();
  /** Project Water Blend Distance, applied to every world's water. */
  private readonly waterBlendDistance: number;
  private waterStyling: WaterStyling;
  private tilemaps: Map<string, TilemapPayload>;
  private tilesets: Map<string, TilesetPayload>;
  private sprites = new Map<string, SpritePayload>();
  private textureSizes: Readonly<Record<string, { width: number; height: number }>> | ReadonlyMap<string, { width: number; height: number }> = {};
  private spriteAnimations = new Map<string, SpriteAnimationPayload>();
  private models = new Map<string, ModelPayload>();
  private _pixelsPerUnit = DEFAULT_PIXELS_PER_UNIT;
  private readonly collisionPresets: readonly Pick<CollisionPreset, "id" | "layer" | "mask" | "overlapMask">[] | undefined;
  private readonly interpolation: PhysicsPoseTracker | undefined;
  /** Installed union: on-demand answers overlaid by the latest `loadModels` meshes. */
  private complexMeshes = new Map<string, CollisionTriangleMesh>();
  private lastProvidedComplexMeshes: ReadonlyMap<string, CollisionTriangleMesh> = new Map();
  private demandComplexMeshes = new Map<string, CollisionTriangleMesh>();
  private pendingComplexMeshes = new Set<string>();
  private unavailableComplexMeshes = new Set<string>();
  private warnedComplexMeshes = new Set<string>();
  /** Physics found a Complex Collision Model without a mesh: ask the host once to cook it. */
  private readonly missingComplexMesh = (assetGuid: string): void => {
    if (this.complexMeshes.has(assetGuid) || this.pendingComplexMeshes.has(assetGuid) ||
      this.unavailableComplexMeshes.has(assetGuid)) return;
    this.pendingComplexMeshes.add(assetGuid);
    this.host.emit({ type: "requestComplexCollision", assetGuid });
  };
  /** Per class id: whether a loaded script on it or an ancestor handles Hit or Overlap events. */
  private readonly contactHandlers = new Map<string, boolean>();
  private contactHandlersRevision = 0;
  private readonly getContactHandlersRevision = (): number => this.contactHandlersRevision;
  /**
   * Whether a contact event naming `actor` could reach a script. Only scripts consume contacts, and
   * `invokeEvent` runs the nearest handler up the actor's class lineage; ancestors are all counted here,
   * which can only over-report. A component of the actor that hears its actor's components (a Code Component
   * with a collider event method) counts too; it is asked per actor, since components differ between actors of a class.
   * Native backends skip contact events for actors where this is false.
   */
  private readonly observesContacts = (actor: Actor): boolean => {
    let handled = this.contactHandlers.get(actor.classId);
    if (handled === undefined) {
      handled = this.classHandlesContacts(actor.classId);
      // A class the registry does not know yet has no lineage to cache.
      if (this.host.world().classRegistry.has(actor.classId)) this.contactHandlers.set(actor.classId, handled);
    }
    if (handled) return true;
    const scripts = this.host.scripts();
    for (const event of CONTACT_EVENTS) if (scripts.componentsReceive(actor, event)) return true;
    return false;
  };
  private readonly host: RuntimePhysicsWorldsHost;
  /** An enabled Physics Constraint joins nothing: a Session Report warning on its actor. */
  private readonly constraintUnjoined = (owner: Actor, problem: UnjoinedConstraint): void =>
    this.host.warnActor(owner, "physics.constraint_unjoined", unjoinedConstraintMessage(owner, problem, (actor) => this.host.actorName(actor)));

  /**
   * A Session Report warning on the actor of a collision component that its parent components skew, which takes the nearest
   * pose, or of a Collider that is left out because only the other Physics World has its shape (`otherWorld` says so).
   */
  private readonly colliderFault = (owner: Actor, component: ActorComponent, otherWorld?: string): void => {
    if (this.faultyColliders.has(component)) return;
    this.faultyColliders.add(component);
    if (otherWorld) this.host.warnActor(owner, "physics.collider_other_world", `The Collider on "${this.host.actorName(owner)}" does nothing: ${otherWorld}`);
    else this.host.warnActor(owner, "physics.collider_skewed", skewedColliderMessage(this.host.actorName(owner), component.classId));
  };
  /** Components told of: the native world that replaces the one of the boot finds them again. */
  private readonly faultyColliders = new WeakSet<ActorComponent>();

  /** Only a 2D world's shapes cast 2D light shadows. */
  private readonly occludersChanged = (actor: Actor): void => {
    if (this.worldKind === "2d") this.host.occludersChanged?.(actor);
  };

  /** Bodies of every world, and those the last step moved. */
  bodyCounts(): { bodies: number; moved: number } {
    let { bodies, moved } = this.mainSync.bodyCounts;
    for (const { sync } of this.layerWorlds.values()) {
      if (!sync) continue;
      bodies += sync.bodyCounts.bodies;
      moved += sync.bodyCounts.moved;
    }
    return { bodies, moved };
  }

  constructor(host: RuntimePhysicsWorldsHost, options: RuntimePhysicsWorldsOptions) {
    this.host = host;
    this.worldKind = options.kind;
    this.currentGravity = options.gravity;
    this.havokWasmUrl = options.havokWasmUrl;
    this.fixedStepSeconds = options.fixedStepSeconds;
    this.preferSoftwarePhysics = options.preferSoftware;
    if (options.pixelsPerUnit && options.pixelsPerUnit > 0) this._pixelsPerUnit = options.pixelsPerUnit;
    this.tilemaps = options.tilemaps;
    this.tilesets = options.tilesets;
    this.waterBlendDistance = normalizeWaterBlendDistance(options.waterBlendDistance);
    this.waterStyling = resolveWaterStyling(options.waterStyling);
    this.collisionPresets = options.collisionPresets;
    this.interpolation = options.interpolation;
    this.mainSync = new PhysicsWorldSync(
      createSoftwarePhysicsBackend(this.worldKind, vec3(this.currentGravity)),
      {
        actorFilter: (actor) => actor.sceneLayerId == null && this.host.mainActorReady(actor),
        eligibilityRevision: this.host.mainEligibilityRevision,
        sceneLayerId: null,
        observesContacts: this.observesContacts,
        contactReportingRevision: this.getContactHandlersRevision,
        collisionPresets: this.collisionPresets,
        interpolation: this.interpolation,
        onCollidersPublished: this.occludersChanged,
        onConstraintUnjoined: this.constraintUnjoined,
        onColliderFault: this.colliderFault,
        deferUnsupportedConstraints: !this.preferSoftwarePhysics,
      },
    );
    this.mainSync.setMissingComplexMeshHandler(this.missingComplexMesh);
    this.mainSync.water.setBlendDistance(this.waterBlendDistance);
    this.mainSync.water.setStyling(this.waterStyling);
  }

  /**
   * The outlines a main-Scene actor casts 2D light shadows with, in its own frame before its world scale
   * (`PhysicsWorldSync.lightOutlines`): its Colliders' (2D world only), its Sprite's and its Tilemap's light shapes;
   * and, in its body's frame, its Movement capsule and Blocking Volume (`bodyLightOutlines`).
   */
  occluders2D(actor: Actor): { shapes: Occluder2DShape[]; bodyShapes: Occluder2DShape[] } {
    return { shapes: this.mainSync.lightOutlines(actor), bodyShapes: this.mainSync.bodyLightOutlines(actor) };
  }

  /** A token that changes when the actor's shown sprite frame, and so its sprite light casters, may change. */
  spriteLightKey(actor: Actor): unknown {
    return this.mainSync.spriteLightKey(actor);
  }

  /** Main-Scene physics; replaced by `load`, `installScene` and `prepareScene`. */
  get main(): PhysicsWorldSync { return this.mainSync; }
  /** The main Scene's world kind. */
  get kind(): PhysicsWorldKind { return this.worldKind; }
  /** The main Scene's gravity (replaced, never mutated). */
  get gravity(): Vec3Tuple { return this.currentGravity; }
  get preferSoftware(): boolean { return this.preferSoftwarePhysics; }
  get pixelsPerUnit(): number { return this._pixelsPerUnit; }
  /** The installed Tilemap and Tileset payloads (`registerTileContent`), by asset guid. */
  get installedTilemaps(): ReadonlyMap<string, TilemapPayload> { return this.tilemaps; }
  get installedTilesets(): ReadonlyMap<string, TilesetPayload> { return this.tilesets; }

  /** The project Collision Preset with this id, if any. */
  collisionPreset(id: unknown): Pick<CollisionPreset, "id" | "layer" | "mask" | "overlapMask"> | undefined {
    return findCollisionPreset(this.collisionPresets, id);
  }

  /**
   * The world that simulates this actor: its Scene Layer's own world, or null
   * when that layer did not enable physics. Other actors use the main world.
   */
  forActor(actor: Actor): PhysicsWorldSync | null {
    return actor.sceneLayerId ? this.layer(actor.sceneLayerId) : this.mainSync;
  }

  /** Some Scene Layer has a physics world of its own. */
  get hasLayerWorlds(): boolean {
    return this.layerWorlds.size > 0;
  }

  /** A Scene Layer instance's world, created on first need; null without Enable Physics. */
  layer(layerGuid: string): PhysicsWorldSync | null {
    const entry = this.layerWorlds.get(layerGuid);
    if (!entry) return null;
    return entry.sync ??= this.createLayerSync(layerGuid, entry.gravity);
  }

  /** Current gravity of the world that simulates this actor; Movement reads it each step. */
  gravityFor(actor: Actor): Vec3Tuple {
    if (!actor.sceneLayerId) return this.currentGravity;
    return this.layerWorlds.get(actor.sceneLayerId)?.gravity ?? NO_GRAVITY;
  }

  /**
   * A Scene Layer instance was created. With Enable Physics it gets its own
   * world with its gravity (created on first need); without, it gets none and
   * physics components in its actors are reported once per asset.
   */
  addLayer(
    layerGuid: string,
    assetGuid: string,
    settings: Pick<SceneLayerSettings, "gravity" | "physicsEnabled">,
    actors: readonly SerializedActor[],
  ): void {
    if (settings.physicsEnabled) {
      this.layerWorlds.set(layerGuid, { gravity: [settings.gravity[0], settings.gravity[1], settings.gravity[2]], sync: null });
      return;
    }
    if (this.warnedLayerAssets.has(assetGuid) ||
      !actors.some((actor) => actor.components?.some((component) => LAYER_PHYSICS_COMPONENTS.has(component.classId)))) return;
    this.warnedLayerAssets.add(assetGuid);
    const frameId = this.host.frameId();
    const diag: RuntimeDiagnostic = {
      code: "physics.scene_layer_physics_disabled",
      message: `Scene Layer ${assetGuid} has Rigid Body, Collider or Blocking Volume components, but Enable Physics is off. Its actors do not simulate or collide and fire no Hit or Overlap events; turn on Enable Physics in the Scene Layer's Inspector.`,
      severity: "warning",
      assetGuid,
      frameId,
      tickIndex: this.host.world().clock.tickIndex,
    };
    this.host.recordDiagnostic(diag);
    this.host.emit({ type: "diagnostic", code: diag.code, message: diag.message, assetGuid, frameId, severity: "warning" });
  }

  /** A Scene Layer instance left the session: release its world. */
  removeLayer(layerGuid: string): void {
    this.layerWorlds.get(layerGuid)?.sync?.dispose();
    this.layerWorlds.delete(layerGuid);
    this.emptyDebugLayers.delete(layerGuid);
  }

  /** Stop, phase 2: release every world. */
  dispose(): void {
    this.mainSync.dispose();
    for (const entry of this.layerWorlds.values()) entry.sync?.dispose();
    this.layerWorlds.clear();
    this.emptyDebugLayers.clear();
    this.openOverlaps.clear();
    this.overlapSides = new ActorPairMap();
  }

  /**
   * Start loading the native engines `load` will need (the main world's, and
   * Rapier when a Scene Layer may enable physics), so their download and compile
   * overlap Play boot's script, navigation and Scene work. `load` awaits them.
   */
  preload(): void {
    if (this.preferSoftwarePhysics || !(this.mainSync.getBackend() instanceof SoftwarePhysicsBackend)) return;
    const kinds: PhysicsWorldKind[] = [this.worldKind];
    if (this.worldKind === "3d" && this.host.hasPhysicsSceneLayers()) kinds.push("2d");
    for (const kind of kinds) {
      if (this.enginePreloads.has(kind)) continue;
      const preload = preloadPhysicsEngine(kind, { havokWasmUrl: this.havokWasmUrl });
      // `load` reports the failure when it needs this engine.
      preload.catch(() => undefined);
      this.enginePreloads.set(kind, preload);
    }
  }

  /** Upgrade both software worlds to Havok/Rapier and re-sync spawned bodies. */
  async load(): Promise<void> {
    if (this.host.stopped()) throw sceneRealizationCancelled();
    const lifecycleId = this.host.lifecycleId();
    const generation = this.generation;
    const current = () => !this.host.stopped() && lifecycleId === this.host.lifecycleId() && generation === this.generation;
    if (this.preferSoftwarePhysics) return;
    if (!(this.mainSync.getBackend() instanceof SoftwarePhysicsBackend)) {
      return;
    }
    // A preload in flight is the same download: wait for it rather than starting another.
    const preload = this.enginePreloads.get(this.worldKind);
    if (preload) {
      await preload;
      if (!current()) throw sceneRealizationCancelled();
    }
    const backend = await createPhysicsBackend({
      kind: this.worldKind,
      gravity: vec3(this.currentGravity),
      havokWasmUrl: this.havokWasmUrl,
      fixedStepSeconds: this.fixedStepSeconds,
    });
    if (!current()) {
      backend.dispose();
      throw sceneRealizationCancelled();
    }
    let layerBackend: ((gravity: Vec3) => PhysicsBackend) | null = null;
    try {
      // Only physics-enabled layers need Rapier; other sessions never load it for layers.
      if (this.layerWorlds.size > 0 || this.host.hasPhysicsSceneLayers()) {
        const layerPreload = this.enginePreloads.get("2d");
        if (layerPreload) await layerPreload;
        layerBackend = await loadRapier2DBackendFactory();
      }
    } catch (error) {
      backend.dispose();
      throw error;
    }

    if (!current()) {
      backend.dispose();
      throw sceneRealizationCancelled();
    }
    backend.setGravity(vec3(this.currentGravity));
    const world = this.host.world();
    const physicsSync = new PhysicsWorldSync(backend, {
      actorFilter: (actor) => actor.sceneLayerId == null && this.host.mainActorReady(actor),
      eligibilityRevision: this.host.mainEligibilityRevision,
      sceneLayerId: null,
      observesContacts: this.observesContacts,
      contactReportingRevision: this.getContactHandlersRevision,
      collisionPresets: this.collisionPresets,
      interpolation: this.interpolation,
      onCollidersPublished: this.occludersChanged,
      onConstraintUnjoined: this.constraintUnjoined,
      onColliderFault: this.colliderFault,
    });
    this.nativeLayerBackend = layerBackend;
    // Layer worlds already created move to native worlds with their own gravity.
    const layerSyncs: Array<[LayerPhysicsWorld, PhysicsWorldSync]> = [];
    try {
      this.bindContent(physicsSync);
      physicsSync.syncFromWorld(world);
      for (const [layerGuid, entry] of this.layerWorlds) {
        if (!entry.sync) continue;
        const sync = this.createLayerSync(layerGuid, entry.gravity);
        layerSyncs.push([entry, sync]);
        sync.syncFromWorld(world);
      }
    } catch (error) {
      this.nativeLayerBackend = null;
      physicsSync.dispose();
      for (const [, sync] of layerSyncs) sync.dispose();
      throw error;
    }
    this.mainSync.dispose();
    this.mainSync = physicsSync;
    for (const [entry, sync] of layerSyncs) {
      entry.sync?.dispose();
      entry.sync = sync;
    }
  }

  /** A Scene of this kind must replace the loaded native main world. */
  replacesNative(kind: PhysicsWorldKind): boolean {
    return kind !== this.worldKind && !(this.mainSync.getBackend() instanceof SoftwarePhysicsBackend);
  }

  /** Native backend for a Scene's main world; `installScene` adopts it. */
  acquireNative(kind: PhysicsWorldKind, gravity: readonly number[]): Promise<PhysicsBackend> {
    return createPhysicsBackend({ kind, gravity: vec3(gravity), havokWasmUrl: this.havokWasmUrl, fixedStepSeconds: this.fixedStepSeconds });
  }

  /**
   * Replace the main world with one on `backend`, bound to the current content
   * and synced from the World. `check` throws when the Scene load is no longer
   * current; the new world (or backend) is then released.
   */
  installScene(backend: PhysicsBackend, check: () => void): void {
    let sync: PhysicsWorldSync | undefined;
    try {
      check();
      sync = new PhysicsWorldSync(backend, {
        actorFilter: (actor) => actor.sceneLayerId == null && this.host.mainActorReady(actor),
        eligibilityRevision: this.host.mainEligibilityRevision,
        sceneLayerId: null,
        observesContacts: this.observesContacts,
        contactReportingRevision: this.getContactHandlersRevision,
        collisionPresets: this.collisionPresets,
        interpolation: this.interpolation,
        onCollidersPublished: this.occludersChanged,
        onConstraintUnjoined: this.constraintUnjoined,
        onColliderFault: this.colliderFault,
        deferUnsupportedConstraints: !this.preferSoftwarePhysics && backend instanceof SoftwarePhysicsBackend,
      });
      this.bindContent(sync);
      sync.syncFromWorld(this.host.world());
    } catch (error) {
      if (sync) sync.dispose(); else backend.dispose();
      throw error;
    }
    this.mainSync.dispose();
    this.mainSync = sync;
    this.worldKind = backend.kind;
    this.generation++;
  }

  /** A Scene of another world kind gets a software main world (a native one was installed earlier). */
  prepareScene(settings: SerializedScene["settings"] | undefined, check: () => void): void {
    const kind = settings?.physicsWorld ?? this.worldKind;
    if (kind !== this.worldKind) {
      const gravity = settings?.gravity ?? this.currentGravity;
      this.installScene(createSoftwarePhysicsBackend(kind, vec3(gravity)), check);
    }
  }

  /** Main-Scene gravity; non-finite components become 0. Returns the stored value. */
  setGravity(gravity: { x: number; y: number; z: number }): Vec3Tuple {
    const next: Vec3Tuple = [
      Number.isFinite(gravity.x) ? gravity.x : 0,
      Number.isFinite(gravity.y) ? gravity.y : 0,
      Number.isFinite(gravity.z) ? gravity.z : 0,
    ];
    this.currentGravity = next;
    this.mainSync.getBackend().setGravity(vec3(next));
    return next;
  }

  /** Game time passes in a frame, with steps or without. */
  passTime(seconds: number): void { this.mainSync.passTime(seconds); }

  /** A frame runs `steps` fixed steps of `stepSeconds` now: what its scripts moved until here shares them (`PhysicsWorldSync.beginSteps`). */
  beginSteps(steps: number, stepSeconds: number): void {
    this.mainSync.beginSteps(steps, stepSeconds);
    for (const { sync } of this.layerWorlds.values()) sync?.beginSteps(steps, stepSeconds);
  }

  /** One fixed main-Scene step, the water evaluated at physics water time `waterTime`; Movement motors run inside it. */
  stepMain(dt: number, waterTime: number, beforeStep: (sync: PhysicsWorldSync) => unknown): void {
    this.mainSync.step(dt, this.host.world(), waterTime, -this.currentGravity[1], () => beforeStep(this.mainSync));
  }

  /**
   * The frame's water time, sent once per frame whether or not it ran a physics step, paired with the snapshot frame
   * it publishes, so Play rendering moves the water exactly as it moves poses. A 2D world's step evaluates no water,
   * yet Play draws its water at this time too: without it, the water stays at its first frame.
   */
  emitWaterTime(seconds: number): void {
    const world = this.host.world();
    const water = this.mainSync.water;
    if (water.hasSurfaces(world)) this.host.emit({ type: "waterTime", seconds, frameId: this.host.frameId() + 1 });
  }

  /** One fixed step of each Scene Layer world in creation order, at the same water time; an idle world skips its native step. */
  stepLayers(dt: number, waterTime: number, beforeStep: (sync: PhysicsWorldSync) => unknown): void {
    if (this.layerWorlds.size === 0) return;
    const world = this.host.world();
    for (const layerGuid of this.layerWorlds.keys()) {
      const sync = this.layer(layerGuid);
      sync?.step(dt, world, waterTime, undefined, () => beforeStep(sync));
    }
  }

  /** Reconcile every Scene Layer world's bodies with the World. */
  syncLayers(): void {
    const world = this.host.world();
    for (const layerGuid of this.layerWorlds.keys()) this.layer(layerGuid)?.syncFromWorld(world);
  }

  /**
   * A Scene Layer's layout moved `actors`: each body among them and under them is placed where its actor now is, keeping
   * its velocity. Actors without a body get theirs there at the next step.
   */
  followLayout(actors: readonly Actor[]): void {
    const world = this.host.world(), placed = new Set<Actor>();
    const place = (sync: PhysicsWorldSync, actor: Actor): void => {
      if (placed.has(actor) || actor.destroyed) return;
      placed.add(actor);
      if (sync.bodyMotionType(actor.guid) !== null) sync.teleportActor(actor, world, { velocity: "preserve" });
      for (const child of world.getChildren(actor.guid) ?? []) place(sync, child);
    };
    for (const actor of actors) {
      const sync = actor.sceneLayerId === null ? null : this.layerWorlds.get(actor.sceneLayerId)?.sync;
      if (sync) place(sync, actor);
    }
  }

  /** Bind the current content to every world. */
  bindAll(): void {
    this.bindContent(this.mainSync);
    for (const sync of this.layerSyncs()) this.bindContent(sync);
  }

  /** The Water Style in effect (the Scene's, the project's or the session's): its waves carry floating objects (`WaterWorld.setStyling`). */
  setWaterStyling(styling: WaterStyling, at?: number): void {
    this.waterStyling = styling;
    this.mainSync.water.setStyling(styling, at);
    for (const sync of this.layerSyncs()) sync.water.setStyling(styling, at);
  }

  registerWaterContent(content: ReadonlyMap<string, WaterDefinition> | Readonly<Record<string, WaterDefinition>>): void {
    this.waters = new Map(Array.from(content instanceof Map ? content.entries() : Object.entries(content), ([guid, value]) => [guid, normalizeWaterDefinition(value)]));
    this.mainSync.water.setContent(this.waters);
    for (const sync of this.layerSyncs()) sync.water.setContent(this.waters);
  }

  registerTileContent(tilemaps: Map<string, TilemapPayload>, tilesets: Map<string, TilesetPayload>, pixelsPerUnit?: number): void {
    this.tilemaps = tilemaps;
    this.tilesets = tilesets;
    if (pixelsPerUnit && pixelsPerUnit > 0) {
      this._pixelsPerUnit = pixelsPerUnit;
    }
    this.mainSync.setTileContent({
      tilemaps: this.tilemaps,
      tilesets: this.tilesets,
      pixelsPerUnit: this._pixelsPerUnit,
    });
    for (const sync of this.layerSyncs()) {
      sync.setTileContent({
        tilemaps: this.tilemaps,
        tilesets: this.tilesets,
        pixelsPerUnit: this._pixelsPerUnit,
      });
    }
  }

  registerSpriteContent(options: {
    sprites: Readonly<Record<string, SpritePayload>> | ReadonlyMap<string, SpritePayload>;
    spriteAnimations:
      | Readonly<Record<string, SpriteAnimationPayload>>
      | ReadonlyMap<string, SpriteAnimationPayload>;
    /** Texture pixel sizes, for texture-backed Sprites (`resolveSpritePayload`). */
    textureSizes?: Readonly<Record<string, { width: number; height: number }>> | ReadonlyMap<string, { width: number; height: number }>;
    pixelsPerUnit?: number;
  }): void {
    if (options.textureSizes) this.textureSizes = options.textureSizes;
    this.sprites =
      options.sprites instanceof Map
        ? new Map(options.sprites)
        : new Map(Object.entries(options.sprites));
    this.spriteAnimations =
      options.spriteAnimations instanceof Map
        ? new Map(options.spriteAnimations)
        : new Map(Object.entries(options.spriteAnimations));
    if (options.pixelsPerUnit && options.pixelsPerUnit > 0) {
      this._pixelsPerUnit = options.pixelsPerUnit;
    }
    this.mainSync.setSpriteContent({
      sprites: this.sprites,
      spriteAnimations: this.spriteAnimations,
      textureSizes: this.textureSizes,
      pixelsPerUnit: this._pixelsPerUnit,
    });
    for (const sync of this.layerSyncs()) {
      sync.setSpriteContent({
        sprites: this.sprites,
        spriteAnimations: this.spriteAnimations,
        textureSizes: this.textureSizes,
        pixelsPerUnit: this._pixelsPerUnit,
      });
    }
  }

  registerModelContent(options: {
    models: Readonly<Record<string, ModelPayload>> | ReadonlyMap<string, ModelPayload>;
    complexMeshes?:
      | Readonly<Record<string, CollisionTriangleMesh>>
      | ReadonlyMap<string, CollisionTriangleMesh>;
  }): void {
    this.models =
      options.models instanceof Map
        ? new Map(options.models)
        : new Map(Object.entries(options.models));
    const provided = options.complexMeshes
      ? options.complexMeshes instanceof Map
        ? options.complexMeshes
        : new Map(Object.entries(options.complexMeshes))
      : new Map<string, CollisionTriangleMesh>();
    // A new source union may now hold a Model the host could not cook before.
    this.unavailableComplexMeshes.clear();
    this.installComplexMeshes(provided);
  }

  registerComplexCollisionMeshes(meshes: ReadonlyMap<string, CollisionTriangleMesh>, unavailable: readonly string[] = []): void {
    for (const [guid, mesh] of meshes) {
      this.pendingComplexMeshes.delete(guid);
      this.demandComplexMeshes.set(guid, mesh);
    }
    for (const guid of unavailable) {
      this.pendingComplexMeshes.delete(guid);
      this.unavailableComplexMeshes.add(guid);
      if (this.warnedComplexMeshes.has(guid)) continue;
      this.warnedComplexMeshes.add(guid);
      const frameId = this.host.frameId();
      const diag: RuntimeDiagnostic = {
        code: "physics.complex_collision_unavailable",
        message: `Model ${guid} uses Use Complex Collision, but its collision mesh could not be cooked: its source is not loaded, it has no triangles, or its geometry is Draco-compressed or malformed. The Mesh has no collider; preload the Model, import it without Draco compression, or use Use Simple Collision.`,
        severity: "warning",
        assetGuid: guid,
        frameId,
        tickIndex: this.host.world().clock.tickIndex,
      };
      this.host.recordDiagnostic(diag);
      this.host.emit({ type: "diagnostic", code: diag.code, message: diag.message, assetGuid: guid, frameId, severity: "warning" });
    }
    if (meshes.size > 0) this.installComplexMeshes(this.lastProvidedComplexMeshes);
  }

  /**
   * Scripts or the class registry were loaded or replaced: which classes handle contact events is asked again,
   * and the next step brings every body's contact reporting in line with the new answer.
   */
  scriptsChanged(): void {
    this.contactHandlers.clear();
    this.contactHandlersRevision++;
  }

  private classHandlesContacts(classId: string): boolean {
    const scripts = this.host.scripts();
    for (const id of this.host.world().classRegistry.ancestry(classId)) {
      for (const script of scripts.scriptsFor(id)) {
        for (const point of script.entryPoints) if (point.event && CONTACT_EVENTS.has(point.event)) return true;
      }
    }
    return false;
  }

  /** Contacts from the main world, then each Scene Layer world in creation order, as Hit / Begin / End Overlap script events. */
  dispatchCollisionEvents(): void {
    this.dispatchContacts(this.mainSync);
    if (this.layerWorlds.size > 0) {
      for (const entry of this.layerWorlds.values()) if (entry.sync) this.dispatchContacts(entry.sync);
    }
    // A destroyed actor's overlaps end in its world's first poll after its body retired, which is the next one for an
    // actor that left during this one; after that they are forgotten.
    if (this.openOverlaps.size > 0) {
      for (const [pair, open] of this.openOverlaps) {
        if (!open.actors[0].destroyed && !open.actors[1].destroyed) continue;
        if (!open.left) {
          open.left = true;
          continue;
        }
        this.openOverlaps.delete(pair);
        for (const side of open.sides) side.count--;
      }
    }
  }

  /** Console `showcollision`; turning it off clears the main world's and every layer's debug meshes. */
  setShowCollision(enabled: unknown): void {
    this.showCollision = Boolean(enabled);
    this.emptyDebugLayers.clear();
    this.host.emit({
      type: "setShowCollision",
      enabled: this.showCollision,
    });
    if (this.showCollision) this.emitDebugColliders();
    else this.host.emit({ type: "debugColliders", colliders: [] });
  }

  /**
   * While the collision view is on: the main world's colliders, then each
   * created Scene Layer world's, tagged with its layer so they draw in that
   * layer's own scene. A layer world stays silent while it remains empty.
   */
  emitDebugColliders(): void {
    if (!this.showCollision) return;
    this.host.emit({
      type: "debugColliders",
      colliders: this.mainSync.getBackend().listDebugColliders(),
    });
    for (const [layerId, entry] of this.layerWorlds) {
      if (!entry.sync) continue;
      const colliders = entry.sync.getBackend().listDebugColliders();
      if (colliders.length === 0 && this.emptyDebugLayers.has(layerId)) continue;
      if (colliders.length === 0) this.emptyDebugLayers.add(layerId);
      else this.emptyDebugLayers.delete(layerId);
      this.host.emit({ type: "debugColliders", layerId, colliders });
    }
  }

  /** Created layer worlds, in creation order. */
  private *layerSyncs(): Generator<PhysicsWorldSync> {
    for (const entry of this.layerWorlds.values()) if (entry.sync) yield entry.sync;
  }

  /**
   * One layer instance's 2D world: native once `load` initialized Rapier, else software. It simulates in layer units
   * (design pixels), which are world units.
   */
  private createLayerSync(layerGuid: string, gravity: Vec3Tuple): PhysicsWorldSync {
    const backend = this.nativeLayerBackend?.(vec3(gravity)) ?? createSoftwarePhysicsBackend("2d", vec3(gravity));
    const sync = new PhysicsWorldSync(backend, {
      actorFilter: (actor) => actor.sceneLayerId === layerGuid && this.host.overlayActorReady(actor),
      eligibilityRevision: this.host.overlayEligibilityRevision,
      sceneLayerId: layerGuid,
      actorsOf: (world) => sceneLayerActors(world, layerGuid),
      observesContacts: this.observesContacts,
      contactReportingRevision: this.getContactHandlersRevision,
      collisionPresets: this.collisionPresets,
      interpolation: this.interpolation,
      deferUnsupportedConstraints: !this.preferSoftwarePhysics && backend instanceof SoftwarePhysicsBackend,
      onConstraintUnjoined: this.constraintUnjoined,
      onColliderFault: this.colliderFault,
    });
    this.bindContent(sync);
    return sync;
  }

  private bindContent(sync: PhysicsWorldSync): void {
    sync.water.setContent(this.waters);
    sync.water.setBlendDistance(this.waterBlendDistance);
    sync.water.setStyling(this.waterStyling);
    sync.setTileContent({
      tilemaps: this.tilemaps,
      tilesets: this.tilesets,
      pixelsPerUnit: this._pixelsPerUnit,
    });
    sync.setSpriteContent({
      sprites: this.sprites,
      spriteAnimations: this.spriteAnimations,
      textureSizes: this.textureSizes,
      pixelsPerUnit: this._pixelsPerUnit,
    });
    sync.setModelContent({
      models: this.models,
      complexMeshes: this.complexMeshes,
    });
    sync.setMissingComplexMeshHandler(this.missingComplexMesh);
  }

  /** `loadModels` meshes win; on-demand answers fill the rest for the whole session. */
  private installComplexMeshes(provided: ReadonlyMap<string, CollisionTriangleMesh>): void {
    // Own the index: an in-process host may clear its map when it releases sources.
    this.lastProvidedComplexMeshes = new Map(provided);
    this.complexMeshes = new Map([...this.demandComplexMeshes, ...provided]);
    this.mainSync.setModelContent({
      models: this.models,
      complexMeshes: this.complexMeshes,
    });
    for (const sync of this.layerSyncs()) {
      sync.setModelContent({
        models: this.models,
        complexMeshes: this.complexMeshes,
      });
    }
  }

  /** Every overlap whose Begin was dispatched, by pair of colliders: only those End, whatever became of a side since. */
  private readonly openOverlaps = new Map<string, OpenOverlap>();
  private overlapSides = new ActorPairMap<OverlapSide>();
  /** The poll in which each component last heard of each other actor's touch: one with several shapes hits once a step. */
  private readonly hitPolls = new ActorPairMap<number>();
  private poll = 0;
  /** The component of each collider ID of an actor, which is JSON (`componentIdFromColliderPhysicsId`). */
  private readonly colliderComponents = new WeakMap<Actor, Map<string, string | undefined>>();

  private componentOf(actor: Actor, colliderId: string | undefined): string | undefined {
    if (colliderId === undefined) return undefined;
    let components = this.colliderComponents.get(actor);
    if (!components) this.colliderComponents.set(actor, (components = new Map()));
    if (!components.has(colliderId)) components.set(colliderId, componentIdFromColliderPhysicsId(colliderId));
    return components.get(colliderId);
  }

  private overlapSide(self: Actor, colliderId: string | undefined, other: Actor): OverlapSide {
    const componentId = this.componentOf(self, colliderId);
    let side = this.overlapSides.get(self, componentId, other);
    if (!side) this.overlapSides.set(self, componentId, other, (side = { count: 0, passing: false }));
    return side;
  }

  private dispatchContacts(sync: PhysicsWorldSync): void {
    const events = sync.getBackend().pollContacts();
    const world = this.host.world();
    this.poll++;
    let begun: ReadonlySet<OverlapSide> | undefined;
    const passing: (() => void)[] = [];
    for (const event of events) {
      if (event.kind === "overlapEnd") {
        begun ??= this.newlyBegun(events);
        this.dispatchOverlapEnd(event, begun, passing);
        continue;
      }
      const actorA = world.findActor(event.actorAId);
      const actorB = world.findActor(event.actorBId);
      if (!actorA || !actorB || actorA.destroyed || actorB.destroyed) continue;
      if (!this.host.canTickActor(actorA) || !this.host.canTickActor(actorB)) continue;
      if (event.kind === "hit") {
        this.dispatchHit(actorA, actorB, event.location, event.normal, event.colliderAId, 1);
        this.dispatchHit(actorB, actorA, event.location, event.normal, event.colliderBId, -1);
      } else {
        const sides = [this.overlapSide(actorA, event.colliderAId, actorB), this.overlapSide(actorB, event.colliderBId, actorA)] as const;
        this.openOverlaps.set(overlapPair(event), { actors: [actorA, actorB], sides });
        if (beginsSide(sides[0])) this.dispatchOverlap(actorA, actorB, "onBeginOverlap", event.colliderAId);
        if (beginsSide(sides[1])) this.dispatchOverlap(actorB, actorA, "onBeginOverlap", event.colliderBId);
      }
    }
    // What was to go on with a later Begin that was dropped, such as one of an actor destroyed meanwhile, ends after all.
    for (const end of passing) end();
  }

  /**
   * The sides that an overlap of `events` begins which none of them ends: a body that passes from one shape of an actor
   * to the next stays with it. The same colliders beginning again are another overlap, as after a change of their
   * collision settings, which ends and begins for both sides however many Colliders they have.
   */
  private newlyBegun(events: readonly PhysicsContactEvent[]): ReadonlySet<OverlapSide> {
    const world = this.host.world(), ended = new Set<string>(), sides = new Set<OverlapSide>();
    for (const event of events) if (event.kind === "overlapEnd") ended.add(overlapPair(event));
    for (const event of events) {
      if (event.kind !== "overlapBegin" || ended.has(overlapPair(event))) continue;
      const actorA = world.findActor(event.actorAId), actorB = world.findActor(event.actorBId);
      if (!actorA || !actorB) continue;
      sides.add(this.overlapSide(actorA, event.colliderAId, actorB)).add(this.overlapSide(actorB, event.colliderBId, actorA));
    }
    return sides;
  }

  /**
   * End Overlap reaches every side that stays; one that left while overlapping, destroyed or still unloading with its
   * streamed Scene (whose bodies retire first), is the other's Instigator, so Begin and End stay paired. A side that
   * goes on with one of `begun` waits in `passing` for that one.
   */
  private dispatchOverlapEnd(event: PhysicsContactEvent, begun: ReadonlySet<OverlapSide>, passing: (() => void)[]): void {
    const pair = overlapPair(event);
    const open = this.openOverlaps.get(pair);
    if (!open) return;
    this.openOverlaps.delete(pair);
    const end = (side: OverlapSide, self: Actor, other: Actor, colliderId: string | undefined) => {
      if (--side.count > 0) return;
      const dispatch = () => {
        if (!self.destroyed && this.host.canTickActor(self)) this.dispatchOverlap(self, other, "onEndOverlap", colliderId);
      };
      if (!begun.has(side)) return dispatch();
      side.passing = true;
      passing.push(() => {
        if (!side.passing) return;
        side.passing = false;
        dispatch();
      });
    };
    const [actorA, actorB] = open.actors;
    end(open.sides[0], actorA, actorB, event.colliderAId);
    end(open.sides[1], actorB, actorA, event.colliderBId);
  }

  /** `sign` turns the contact's normal away from `self`. */
  private dispatchHit(
    self: Actor,
    other: Actor,
    location: { x: number; y: number; z: number },
    contactNormal: { x: number; y: number; z: number },
    colliderId: string | undefined,
    sign: 1 | -1,
  ): void {
    if (!self.generateHitEvents) return;
    const componentId = this.componentOf(self, colliderId);
    if (this.hitPolls.get(self, componentId, other) === this.poll) return;
    this.hitPolls.set(self, componentId, other, this.poll);
    const normal = sign > 0 ? contactNormal : { x: -contactNormal.x, y: -contactNormal.y, z: -contactNormal.z };
    this.host.scripts().invokeEvent(
      self.classId,
      "onHit",
      self,
      {
        hitResult: {
          Hit: true,
          Location: location,
          Normal: normal,
          Actor: other,
          Distance: 0,
        },
        otherActor: other,
        location: location,
        normal: normal,
      },
      componentId,
    );
  }

  private dispatchOverlap(
    self: Actor,
    other: Actor,
    event: "onBeginOverlap" | "onEndOverlap",
    colliderId?: string,
  ): void {
    if (!self.generateOverlapEvents) return;
    this.host.scripts().invokeEvent(
      self.classId,
      event,
      self,
      {
        instigator: other,
      },
      this.componentOf(self, colliderId),
    );
  }
}

/** Counts a pair of colliders that begins; whether the component's overlap with the other actor begins with it. */
function beginsSide(side: OverlapSide): boolean {
  const begins = side.count++ === 0 && !side.passing;
  side.passing = false;
  return begins;
}

/** What the Session Report says about a collision component of `classId` on the actor `name` that its parent components skew. */
export function skewedColliderMessage(name: string, classId: string): string {
  const kind = classId.replace(/Component$/, "").replace(/([a-z])([A-Z])/g, "$1 $2");
  return `The collision of a ${kind} on "${name}" is skewed: it is under turned components, and the actor's scale is not the same on every axis. ` +
    "It collides as the nearest shape without the skew. Give the actor one scale for every axis, or turn those components by quarter turns only.";
}
