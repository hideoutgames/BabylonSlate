import type { Collision2DGeometry } from "@haptic/assets";
import { WaterWorld } from "./water-world";
import { colliderOwner, componentColliderPhysicsId } from "./physics-collider-id";
import { multiplyQuatsRaw, rotateVectorRawInto, FrameMap, FrameSet, namePlaces, KeptRotation, KeptVector, STANDARD_GRAVITY, UNITS_PER_METRE, type CollisionFilter, type CollisionPreset, type MovementProperties, type Transform } from "@haptic/core";
import {
  normalizePhysicsPoseInto,
  parseRigidBodyProperties,
  quatToPlanarAngle,
  rotateQuatVec,
  TELEPORT_EPS,
  type CharacterMovementResult,
  type CharacterRide,
  type ColliderDesc,
  type BodyPlacement,
  type Occluder2DShape,
  colliderShapeOutline2D,
  transformOutlines2D,
  type LineTraceOptions,
  type MotionType,
  type MovementCapsule,
  type PhysicsBackend,
  type PhysicsTransform,
  type Vec3,
  type TeleportOptions,
  otherWorldShape,
} from "@haptic/physics";
import { writeObservedPosition, type Actor, type ActorComponent, type World, type WorldChangeObserver } from "@haptic/object-model";
import {
  PhysicsChainComposer,
  PhysicsCompositionScratch,
  hasParticipantComponent,
  sameDescriptor,
  physicsChainTransforms,
  physicsParticipantActors,
  physicsWorldTransforms,
} from "./physics-preparation";
import { PhysicsConstraintSync, type UnjoinedConstraint } from "./physics-constraint-sync";
import { componentActorTransform } from "./component-actor-transform";
import { addWay, atRest, goOn, turnAbout, type BaseMotion, type MovementBase } from "./movement-base";
import { actorChainWorldTransform, actorParentGuid, composeParentChildTransform, copyTransformInto, type ActorTransformMap } from "./actor-world-transform";
import { dynamicRuntimeGeometry } from "./dynamic-runtime-mesh";
import {
  MOVEMENT_BODY_PROPERTIES,
  PhysicsBodyClassifier,
  STATIC_BODY_PROPERTIES,
  hasTriggerCollider,
  type MovementDrive,
} from "./physics-body-classification";
import { COLLIDER_REFRESH_CLASSES, PhysicsColliderSets } from "./physics-collider-sets";
import { PhysicsHosting, unitQuaternion, type BodyMotion } from "./physics-hosting";
import type { ModelContent } from "./physics-mesh-colliders";
import { PhysicsQueryChannels } from "./physics-query-channels";
import { PhysicsReadback, actorLocalPhysicsTransform } from "./physics-readback";
import { standingPlace, type StandingShape } from "./standing-place";
import { componentOwners } from "./world-component-index";
import { KeptPlacement, KeptPool, KeptPose } from "./kept-poses";
import type { PhysicsInterpolation } from "./physics-interpolation";
import type { SpriteClipPlayback, SpriteContent, TileContent } from "./physics-sprite-tile-colliders";

/** What a physics world tells display interpolation. */
export type PhysicsPoseTracker = Pick<PhysicsInterpolation, "track" | "copyTruePose"> & Partial<Pick<PhysicsInterpolation, "ride">>;

export { actorLocalPhysicsTransform } from "./physics-readback";

/**
 * How fast a step takes a kinematic body to where a script moved it, and turns it there: beyond either it is put there.
 * Both are within what Havok allows a body (`HAVOK_MAX_LINEAR_SPEED`, `HAVOK_MAX_ANGULAR_SPEED`); the Physics page names them.
 */
const KINEMATIC_MAX_SPEED = 200 * UNITS_PER_METRE;
const KINEMATIC_MAX_TURN = 15 * 2 * Math.PI;
/** What the limits forgive, so a body at just that speed is not put there for the rounding of its pose. */
const LIMIT_SLACK = 1 + 1e-4;
const NOTHING_MOVED: ReadonlyMap<Actor, PhysicsTransform> = new Map();

/** Squares and roots here, not `Math.hypot`, which allocates: this runs for every moved body in every step. */
const distanceSquared = (p: Vec3, q: Vec3): number => (q.x - p.x) ** 2 + (q.y - p.y) ** 2 + (q.z - p.z) ** 2;

/** Whether two poses are one, but for what reading a pose back from the backend rounds off. */
function samePose({ position: p, rotation: r }: PhysicsTransform, { position: q, rotation: t }: PhysicsTransform): boolean {
  return distanceSquared(p, q) < 0.01 ** 2 && Math.abs(r.x * t.x + r.y * t.y + r.z * t.z + r.w * t.w) > 1 - 1e-8;
}

/** A move that the steps of a slow frame share (`PhysicsWorldSync.kinematicGoals`), in its actor's own place under its parent. */
class KinematicMove {
  bodyId = "";
  /** Where the coming share starts. */
  readonly from = new KeptPose();
  /** Where the last step left the actor, and where it is now unless a script wrote it. */
  readonly at = new KeptPose();
  readonly goal = new KeptPose();
  /** Where it stood as the frame began. */
  readonly start = new KeptPose();
}

/** The capsule Move Character moves an actor as, and what it follows from. */
interface CharacterShape {
  named: ActorComponent | null;
  scale: Vec3;
  /** The actor's solid capsule Colliders. */
  capsules: readonly ActorComponent[];
  /** The one of them it is, and null for the default capsule. */
  taken: ActorComponent | null;
  capsule: MovementCapsule | null;
  descriptor: readonly unknown[];
}

/** A kinematic body that this step's pass sent on its way, from `standing`. */
class SentBody {
  actorId = "";
  bodyId = "";
  readonly standing = new KeptPose();
}

/** How near a moved body looks ahead for a character beyond what its speed says: a step up, a push. */
const WALKER_MARGIN = UNITS_PER_METRE;

/** How far a kinematic body at `from` goes to its target. */
const wayOf = (from: Vec3, to: { px: number; py: number; pz: number }, kind: PhysicsBackend["kind"]): number =>
  Math.sqrt((to.px - from.x) ** 2 + (to.py - from.y) ** 2 + (kind === "2d" ? 0 : to.pz - from.z) ** 2);

/** What a world place written back as an actor's own rounds off. */
const WRITE_SLOP = 1e-6;
const AXES = ["x", "y", "z"] as const;

/** A scripted move whose native body has yet to follow (`PhysicsWorldSync.deferPlacement`). */
interface PendingPlacement extends BodyPlacement {
  actorId: string;
  /** Not a static body that every move so far left where it stands: one moved away and back still wakes what rests on it. */
  moved: boolean;
  /** The actor's `transformRevision` as of the move: unchanged, its transform is still the pose. */
  revision: number;
  /** A Teleport is among the moves: the body is put there. Any other move of a kinematic body is one the next step carries out. */
  jump: boolean;
}

/** What the id of an actor's body begins with, before the actor's own. */
const BODY_ID = "body:";

/** The ground under a steered Rigid Body: its normal, the body it is, and where that is touched. */
type GroundUnder = Vec3 & { bodyId: string | null; at: Vec3 };

/** How far the single precision of a body may have an actor from where its last step put it (a tenth of a millimetre). */
const PUT_SLOP = 1e-4 * UNITS_PER_METRE;

/** More parents than this above an actor are a cycle. */
const MAX_CHAIN = 256;

/**
 * Keeps `@haptic/physics` bodies in sync with World actors that carry
 * RigidBodyComponent / ColliderComponent, MeshComponent collision, tilemap
 * collision, enabled Landscapes, or a Blocking Volume.
 */
export class PhysicsWorldSync {
  readonly water = new WaterWorld((actors) => actors === this.actors ? this.world : null);
  private readonly backend: PhysicsBackend;
  private readonly actorFilter: (actor: Actor) => boolean;
  private readonly hasCustomFilter: boolean;
  private readonly eligibilityRevision: (() => number) | undefined;
  private readonly contactReportingRevision: (() => number) | undefined;
  private readonly observedLayerId: string | null | undefined;
  private readonly actorsOf: ((world: World) => readonly Actor[]) | undefined;
  private readonly observesContacts: ((actor: Actor) => boolean) | undefined;
  /** Contact reporting last asked of the backend per actor guid; absent means the default, reporting. */
  private readonly contactReporting = new Map<string, boolean>();
  private readonly constraints: PhysicsConstraintSync;
  private readonly suppressedActors = new WeakSet<Actor>();
  /**
   * Actors whose ordinary body an active ragdoll replaced, by guid. The bones are dynamic bodies the ragdoll
   * created under the actor's id, so they appear in no body map; channel queries classify them from here.
   */
  private readonly ragdollActors = new Map<string, Actor>();
  private readonly bodyByActor = new Map<string, string>();
  /** Subset of `bodyByActor` with dynamic or kinematic motion (what `PhysicsReadback` iterates). */
  private readonly simulatedBodyByActor = new Map<string, string>();
  /** Subset of `simulatedBodyByActor` whose current body is dynamic (eligible for sleep/unchanged skip). */
  private readonly dynamicBodyActors = new Set<string>();
  /** Subset of `simulatedBodyByActor` whose current body is kinematic (targets refreshed while moving + 1 settle tick). */
  private readonly kinematicBodyActors = new Map<string, Actor>();
  /** Last written target pose per kinematic actor guid, with `settleTicks` remaining before skipping stationary updates. */
  private readonly kinematicTargets = new Map<
    string,
    { px: number; py: number; pz: number; rx: number; ry: number; rz: number; rw: number; settleTicks: number }
  >();
  /** Reused linear velocity scratch for `movementBody`. */
  private readonly linearVelocityScratch: Vec3 = new KeptVector();
  private readonly characterByActor = new Map<string, string>();
  /** The controllers of `characterByActor` that Move Character made: the gap each keeps, and the capsule it moves. */
  private readonly scriptedCharacters = new Map<string, { skin: number; shape: CharacterShape | null }>();
  /** What Move Character moved each actor as, until a component of it changes (`characterShape`). */
  private readonly characterShapes = new WeakMap<Actor, CharacterShape>();
  private readonly movementControllerDescriptors = new Map<string, readonly unknown[]>();
  private readonly bodyOwnerByActor = new Map<string, Actor>();
  private readonly appliedBodyProperties = new Map<
    string,
    {
      component: ActorComponent | null;
      value: ReturnType<typeof parseRigidBodyProperties>;
      /** Movement steers this dynamic body, so it stays upright. */
      lockRotation: boolean;
    }
  >();
  private readonly staticPoses = new Map<string, readonly unknown[]>();
  // Incremental dirty tracking (owned per sync so multi-world sessions drain independently).
  private unsubscribeWorld: (() => void) | null = null;
  private needsFullSync = true;
  private readonly dirtyStructure = new FrameSet<Actor>();
  private readonly dirtyTransforms = new FrameSet<Actor>();
  private readonly dirtyProperties = new FrameSet<Actor>();
  private readonly destroyedActors = new FrameSet<Actor>();
  private readonly walkVisited = new Set<Actor>();
  /**
   * Actors whose descendants this sync cycle already marked in `dirtyTransforms` (a later write to them or any
   * actor under them adds no walk). Structure changes mark the descendants they add, so the set never has to
   * follow the hierarchy; it empties with the dirty sets.
   */
  private readonly walkedTransformRoots = new FrameSet<Actor>();
  /** Reused by every descendant walk; no walk runs inside another. */
  private readonly walkStack: Actor[] = [];
  private readonly dirtyAffected = new FrameSet<Actor>();
  private readonly orderedAffected: Actor[] = [];
  /** Affected actors that take part in physics, validated and composed before any native change (`syncDirty`). */
  private readonly validationTargets: Actor[] = [];
  /** Body owners a dirty pass found without a body source, retired after the pass reconciles the rest. */
  private readonly retireGuids: string[] = [];
  /** One actor for a single-chain composition inside a pass. */
  private readonly singleActor: Actor[] = [];
  /**
   * Dynamic bodies whose actor or an ancestor changed since the last step, by actor guid: readback reads them even
   * when they did not move, so a resting body keeps its world pose while its parent chain moves (a script, Timeline
   * or teleport moving a body-less or static parent). Emptied by each step.
   */
  private readonly forcedReadback = new Set<string>();
  /** Tracked DynamicRuntimeMeshComponents with collision enabled, for external `collisionRevision` polling. */
  private readonly dynamicMeshRevisions = new Map<ActorComponent, { actor: Actor; revision: number | undefined }>();
  private lastEligibilityRevision = Number.NaN;
  private lastContactReportingRevision = Number.NaN;
  /** Last observed verdict of a custom `actorFilter` per candidate: a pass reconciles those it changed for. */
  private readonly lastEligibility = new Map<Actor, boolean>();
  // Per-tick scratch. Descriptors are compared in place and copied only when
  // they change, so a stored descriptor is never a scratch array.
  private readonly passSources = new FrameMap<Actor, ActorComponent | null>();
  private readonly liveActors = new FrameSet<string>(namePlaces());
  private readonly poseScratch: unknown[] = [];
  /** The kinematic target each sync writes; backends copy a target, never keep it. */
  private readonly targetScratch: PhysicsTransform = { position: new KeptVector(), rotation: new KeptRotation() };
  private readonly standingScratch = new KeptPose();
  private readonly partScratch = new KeptPose();
  /** Reused by every pre-step composition; readback recomposes into its own. */
  private readonly composition = new PhysicsCompositionScratch();
  /** Reused by every dirty pass's chain composition; its poses are copied into `composition`. */
  private readonly chains: PhysicsChainComposer;
  private actors: readonly Actor[] = [];
  /** The live world whose `findActor` answers call-time parent lookups. */
  private world: World | null = null;
  /**
   * The last pre-step composition. Only that pass, its constraint sync and the
   * Movement step hook (until `passStale`) and readback that follow it in
   * `step` read this map; call-time writes and queries resolve their own chains.
   */
  private worldTransforms: Map<string, Transform> = new Map();
  /**
   * Set when a script pose write (`teleportActor`, `moveCharacter`) ran since
   * the last pre-step composition. Movement motors that run after such a write
   * in a transition event's script resolve their chains instead of the pass.
   */
  private passStale = false;
  /** The Water Buoyancy owner list `buoyantActors` last read, and its set. */
  private buoyantOwners: readonly Actor[] | null = null;
  private buoyantOwnerSet: ReadonlySet<Actor> = new Set();
  /**
   * Moves scripts made of kinematic and static bodies that no query or step has asked about yet, in the order the actors
   * first moved: a body several nodes move in one tick, or one nothing looks at before the step, is placed natively
   * once (`flushPlacements`). Everything that reads or writes the backend flushes them first.
   */
  private readonly placements = new FrameMap<Actor, PendingPlacement>();
  private readonly placementPool: PendingPlacement[] = [];
  /**
   * Where the last step left each kinematic body that a query, or a write that cannot wait, has since put where a script
   * moved it: the next step takes it there from here, pushing what is in its way (`moveKinematics`).
   */
  private readonly kinematicOrigins = new FrameMap<Actor, KeptPlacement>();
  /** What `kinematicOrigins` holds and what a step places; free again whenever the origins are used up. */
  private readonly keptPlacements = new KeptPool(() => new KeptPlacement());
  private readonly backScratch: BodyPlacement[] = [];
  private readonly onScratch: BodyPlacement[] = [];
  /**
   * Kinematic bodies that the running frame's steps still take to where a script moved them, each in its actor's own
   * transform under its parent, so whatever moves the parent meanwhile takes them along.
   */
  private readonly kinematicGoals = new FrameMap<Actor, KinematicMove>();
  private readonly keptMoves = new KeptPool(() => new KinematicMove());
  /** `beginSteps`: where each moved body stands before the first step. */
  private readonly startPoses = new FrameMap<Actor, KeptPose>();
  private readonly keptStarts = new KeptPool(() => new KeptPose());
  /** Kinematic bodies attached to an actor that was put at a new place (`teleportActor` with options): the coming pass puts them there too. */
  private readonly putBodies = new Set<string>();
  /** The bodies this step's pass sent on their way (`syncKinematicTarget`), the first `sentCount`. */
  private readonly sentBodies: SentBody[] = [];
  private sentCount = 0;
  /** The characters Movement is about to move: where each stands, and how far from there it may meet something. */
  private walkers = new Float64Array(32);
  private walkerCount = 0;
  /** The running frame's steps still to come (`beginSteps`), and how long each is. */
  private stepsLeft = 0;
  /** The game time of the frames since the last one with steps, and that of the one that runs them: what its bodies go was made in it. */
  private passed = 0;
  private waySeconds = 0;
  /** What placed each static body that a script moved since the last frame with steps, before that. */
  private readonly staticStarts = new Map<string, readonly unknown[]>();
  private stepSeconds = 1 / 60;
  private readonly baseScratch = new KeptPose();
  private readonly nextScratch = new KeptPose();
  private readonly wayScratch = new KeptVector();
  private readonly rideScratch: CharacterRide & { x: number; y: number; z: number } = { x: 0, y: 0, z: 0, bodyId: "", ahead: null };
  private readonly placementBatch: PendingPlacement[] = [];
  private readonly aheadBatch: PendingPlacement[] = [];
  /** Actors a flush placed since the last pass, by the transform revision placed: that pass has nothing left to do for them. */
  private readonly placed = new FrameMap<Actor, number>();
  private readonly placementCheck: PhysicsTransform = { position: new KeptVector(), rotation: new KeptRotation() };
  /** The world scale each actor's colliders were last published at, by actor guid. */
  private readonly publishedScales = new Map<string, Vec3>();
  // Built once in the constructor, after the options their hosts read.
  private readonly colliders: PhysicsColliderSets;
  private readonly classifier: PhysicsBodyClassifier;
  private readonly hosting: PhysicsHosting;
  private readonly readback: PhysicsReadback;
  private readonly channels: PhysicsQueryChannels;
  /** Actors whose collision a script switched off (`setActorCollisionEnabled`), by guid. */
  private readonly collisionOff = new Set<string>();
  /** Told when an actor's 2D light casters may have changed (its published set, or its Enable Collision). */
  private readonly collidersPublished: ((actor: Actor) => void) | undefined;
  /** Display interpolation: told before physics writes a dynamic body's or a Movement character's pose. */
  private readonly interpolation: PhysicsPoseTracker | undefined;
  private readonly beforePoseWrite = (actor: Actor, actorId: string): void => {
    // Kinematic bodies other than Movement's capsule follow their actor's per-frame value and are not blended.
    if (this.dynamicBodyActors.has(actorId) || this.movementControllerDescriptors.has(actorId)) this.interpolation?.track(actor);
  };

  private readonly worldObserver: WorldChangeObserver = {
    onActorSpawned: (actor) => {
      if (this.observedLayerId !== undefined && actor.sceneLayerId !== this.observedLayerId) return;
      this.dirtyStructure.add(actor);
      this.markDescendantsDirty(actor.guid, this.dirtyStructure);
    },
    onActorDestroyed: (actor) => {
      if (
        this.observedLayerId !== undefined &&
        actor.sceneLayerId !== this.observedLayerId &&
        this.bodyOwnerByActor.get(actor.guid) !== actor &&
        !this.hosting.isHosted(actor.guid) &&
        // A chain ancestor from another layer still releases its composed pose.
        !this.worldTransforms.has(actor.guid)
      ) return;
      // Its body stands where its last move put it until the next pass retires it.
      this.flushPlacements();
      this.placed.delete(actor);
      // A restarted Scene's actors have the same guids, and their collision is on.
      if (this.collisionOff.delete(actor.guid)) this.invalidateChannels();
      this.destroyedActors.add(actor);
      this.dirtyStructure.delete(actor);
      this.dirtyTransforms.delete(actor);
      this.dirtyProperties.delete(actor);
      this.walkedTransformRoots.delete(actor);
      this.markDescendantsDirty(actor.guid, this.dirtyStructure);
    },
    onActorParentChanged: (actor, previousParentGuid) => {
      if (
        this.observedLayerId !== undefined &&
        actor.sceneLayerId !== this.observedLayerId &&
        this.bodyOwnerByActor.get(actor.guid) !== actor &&
        !this.hosting.isHosted(actor.guid)
      ) return;
      // Its goal was a place under the parent it had.
      this.kinematicGoals.delete(actor);
      this.dirtyStructure.add(actor);
      this.markDescendantsDirty(actor.guid, this.dirtyStructure);
      if (previousParentGuid !== null) {
        const prevHost = this.hosting.hostOf(actor.guid);
        if (prevHost) this.dirtyStructure.add(prevHost);
      }
    },
    onActorTransformChanged: (actor, source) => {
      if (this.observedLayerId !== undefined && actor.sceneLayerId !== this.observedLayerId) return;
      // Physics readback already updated this actor's own body and cached world pose; only descendants
      // (e.g. static children under a moving body) need recomposing. An actor that takes no part in physics
      // (a camera, a prop without collision) is never queued: a participant it gains later marks structure.
      if (
        source === "script" &&
        !this.dirtyTransforms.has(actor) &&
        this.participates(actor)
      ) {
        this.dirtyTransforms.add(actor);
      }
      this.markTransformDescendantsDirty(actor);
    },
    variableKeys: new Set(["generateHitEvents", "generateOverlapEvents"]),
    onActorVariableChanged: (actor, name) => {
      if (name !== null && name !== "generateHitEvents" && name !== "generateOverlapEvents") return;
      if (this.observedLayerId !== undefined && actor.sceneLayerId !== this.observedLayerId) return;
      this.dirtyProperties.add(actor);
    },
    onActorComponentChanged: (actor, component, kind) => {
      this.characterShapes.delete(actor);
      if (
        this.observedLayerId !== undefined &&
        actor.sceneLayerId !== this.observedLayerId &&
        this.bodyOwnerByActor.get(actor.guid) !== actor
      ) return;
      if (kind === "destroyed") {
        this.dynamicMeshRevisions.delete(component);
        this.dirtyStructure.add(actor);
        this.markDescendantsDirty(actor.guid, this.dirtyStructure);
      } else if (kind === "attached") {
        this.dirtyStructure.add(actor);
        this.markDescendantsDirty(actor.guid, this.dirtyStructure);
      } else if (kind === "meta") {
        this.dirtyStructure.add(actor);
      } else if (kind === "transform") {
        // A component pose moves only the actor's own colliders, never a descendant actor.
        this.dirtyProperties.add(actor);
      } else {
        this.dirtyProperties.add(actor);
        if (
          component.classId === "RigidBodyComponent" ||
          component.classId === "MovementComponent" ||
          component.classId === "NavAgentComponent" ||
          component.classId === "WaterBuoyancyComponent" ||
          component.classId === "RagdollComponent" ||
          component.classId === "LandscapeComponent" ||
          component.classId === "DynamicRuntimeMeshComponent"
        ) {
          this.dirtyStructure.add(actor);
          this.markDescendantsDirty(actor.guid, this.dirtyStructure);
        }
      }
    },
    onActorLayerChanged: (actor, previousLayerId, nextLayerId) => {
      if (
        this.observedLayerId !== undefined &&
        previousLayerId !== this.observedLayerId &&
        nextLayerId !== this.observedLayerId
      ) return;
      this.dirtyStructure.add(actor);
      this.markDescendantsDirty(actor.guid, this.dirtyStructure);
    },
  };

  get bodyCounts(): { bodies: number; moved: number } {
    return { bodies: this.bodyByActor.size, moved: this.readback.lastReadCount };
  }

  constructor(
    backend: PhysicsBackend,
    options?: {
      actorFilter?: (actor: Actor) => boolean;
      /**
       * Optional monotonic revision guarding `actorFilter`. When supplied, candidate eligibility is
       * re-evaluated only when the revision advances; when omitted with a custom `actorFilter`,
       * candidates are checked for eligibility transitions each tick.
       */
      eligibilityRevision?: () => number;
      /**
       * Optional monotonic revision guarding `observesContacts`. When supplied, contact reporting
       * across untouched bodies is refreshed only when the revision advances.
       */
      contactReportingRevision?: () => number;
      /**
       * Optional layer partition (`null` for main scene, layer guid for a Scene Layer world) so the
       * WorldChangeObserver ignores mutations on actors in other layers in O(1).
       */
      sceneLayerId?: string | null;
      /** Runtime boot only: authored constraints wait for the native replacement. */
      deferUnsupportedConstraints?: boolean;
      /**
       * The actors this world can simulate, in World order, read afresh at each use. Omitted: the World's actors
       * that own a physics component class. `actorFilter` still decides eligibility; this only spares a world that
       * admits few actors (a Scene Layer's) from walking the rest of the World each tick.
       */
      actorsOf?: (world: World) => readonly Actor[];
      /**
       * Whether a hit or overlap event naming `actor` could be observed (a script handler on its class). Bodies of
       * actors that cannot observe any, and host no shape of one that can, are not asked for native contact
       * events (`PhysicsBackend.setContactReporting`). Omitted: every actor is observed.
       */
      observesContacts?: (actor: Actor) => boolean;
      /**
       * The project Collision Presets (`PhysicsProjectSettings.collisionPresets`). A collider whose `collisionPreset`
       * names one takes its layer and mask. Omitted: every collider keeps its own.
       */
      collisionPresets?: readonly Pick<CollisionPreset, "id" | "layer" | "mask" | "overlapMask">[];
      /** Told when an actor's published collider set changes or its body retires (`publishedColliders`). */
      onCollidersPublished?: (actor: Actor) => void;
      /** Told once per Physics Constraint and problem when an enabled constraint joins nothing (`UnjoinedConstraint`). */
      onConstraintUnjoined?: (owner: Actor, problem: UnjoinedConstraint) => void;
      /**
       * Told once per collision component that its parent components skew (turned parents on an actor whose scale is
       * not uniform), so that its shapes take the nearest pose (`PhysicsColliderSets.bakePlaced`).
       */
      onColliderFault?: (owner: Actor, component: ActorComponent, otherWorld?: string) => void;
      /**
       * Display interpolation (`PhysicsInterpolation`): told just before a step writes the pose of a dynamic body or
       * a Movement character to its actor. Omitted: poses show as each step leaves them.
       */
      interpolation?: PhysicsPoseTracker;
    },
  ) {
    this.backend = backend;
    this.observesContacts = options?.observesContacts;
    this.actorsOf = options?.actorsOf;
    this.hasCustomFilter = options?.actorFilter !== undefined;
    this.actorFilter = options?.actorFilter ?? (() => true);
    this.eligibilityRevision = options?.eligibilityRevision;
    this.contactReportingRevision = options?.contactReportingRevision;
    this.observedLayerId = options?.sceneLayerId;
    this.colliders = new PhysicsColliderSets(backend, options?.collisionPresets, options?.onCollidersPublished, this.collisionOff, options?.onColliderFault);
    this.collidersPublished = options?.onCollidersPublished;
    this.interpolation = options?.interpolation;
    this.classifier = new PhysicsBodyClassifier(backend.kind, this.colliders.meshes);
    // Hosts read reassigned state (`actors`, `world`, `worldTransforms`, the
    // hosting map) through closures, never as captured values.
    this.hosting = new PhysicsHosting({
      findLiveActor: this.findLiveActor,
      actorCount: () => this.actors.length,
      isStaticSource: (source) => this.classifier.isStaticSource(source),
      hasSolidCollision: (actor) => this.classifier.hasSolidCollision(actor),
    });
    this.readback = new PhysicsReadback({
      backend,
      simulatedBodies: this.simulatedBodyByActor,
      dynamicBodyActors: this.dynamicBodyActors,
      forcedReadback: this.forcedReadback,
      bodyOwners: this.bodyOwnerByActor,
      eligible: this.actorFilter,
      findLiveActor: this.findLiveActor,
      candidateActors: () => this.candidateActors(),
      passTransforms: () => this.worldTransforms,
      updatePassBodyPose: this.updatePassBodyPose,
      beforePoseWrite: this.beforePoseWrite,
    });
    this.channels = new PhysicsQueryChannels({
      structuralRevision: () => this.world?.structuralRevision ?? 0,
      motionOf: (actorId) => this.appliedBodyProperties.get(actorId)?.value.motionType,
      movementDrive: (actor) => this.classifier.movementDrive(actor),
      bodyOwners: this.bodyOwnerByActor,
      hosts: () => this.hosting.hosts,
      ragdollActors: this.ragdollActors,
      collisionOff: this.collisionOff,
    });
    this.constraints = new PhysicsConstraintSync(backend, options?.deferUnsupportedConstraints, options?.onConstraintUnjoined);
    this.chains = new PhysicsChainComposer(this.findLiveActor, backend.kind);
  }

  getBackend(): PhysicsBackend {
    this.flushPlacements();
    return this.backend;
  }

  /** A collider's layer and responses in this world: its Collision Preset's, or its own when Custom. */
  collisionFilter(own: CollisionFilter, presetRef: unknown): CollisionFilter {
    return this.colliders.collisionFilter(own, presetRef);
  }

  /** Capture native center-of-mass motion before replacing the actor's body. */
  getActorVelocity(actor: Actor) {
    this.flushPlacements();
    if (this.bodyOwnerByActor.get(actor.guid) !== actor) return null;
    const bodyId = this.bodyByActor.get(actor.guid);
    return bodyId ? this.backend.getBodyVelocity(bodyId) : null;
  }

  /**
   * Whether native contact events should be requested for `actor`'s bodies: an observer exists for the actor or
   * for a static child whose solid shapes this actor's compound hosts, since the host's body raises their contacts.
   */
  private wantsContacts(actor: Actor): boolean {
    const observes = this.observesContacts;
    if (!observes || observes(actor)) return true;
    const hosted = this.hosting.hostedChildren(actor.guid);
    if (hosted) for (const child of hosted) if (observes(child)) return true;
    return false;
  }

  /** `wantsContacts`, recorded as what is being asked of the backend for the bodies the caller is about to create. */
  claimContactReporting(actor: Actor): boolean {
    const wants = this.wantsContacts(actor);
    if (wants) this.contactReporting.delete(actor.guid);
    else this.contactReporting.set(actor.guid, false);
    return wants;
  }

  /** Bring the backend's contact reporting for `actor` in line with `wantsContacts`; cheap when unchanged. */
  refreshContactReporting(actor: Actor): void {
    if (!this.observesContacts || !this.backend.setContactReporting) return;
    const wants = this.wantsContacts(actor);
    if ((this.contactReporting.get(actor.guid) ?? true) === wants) return;
    this.contactReporting.set(actor.guid, wants);
    this.backend.setContactReporting(actor.guid, wants);
  }

  /** What a Tilemap or a Sprite Collision Collider blocks, in the component's own frame (`SpriteTileColliders.solidShapes`). */
  solidShapes2D(actor: Actor, component: ActorComponent): Collision2DGeometry[] {
    return this.colliders.tiles.solidShapes(actor, component);
  }

  /**
   * The actor's 2D light shadow casters in its own frame before its world scale (`SpriteTileColliders.lightOutlines`):
   * they need no body, and while its collision is switched off only Light Only shapes cast.
   */
  lightOutlines(actor: Actor): Occluder2DShape[] {
    return this.colliders.tiles.lightOutlines(actor, !this.collisionOff.has(actor.guid), this.backend.kind === "2d");
  }

  /**
   * The 2D light casters only the actor's body has, in its body's frame with sizes already scaled (as the body's
   * colliders are): Movement's capsule and a Blocking Volume's box. 2D only; none while its collision is off.
   */
  bodyLightOutlines(actor: Actor): Occluder2DShape[] {
    const colliders = this.backend.kind === "2d" && !this.collisionOff.has(actor.guid) ? this.colliders.publishedColliders(actor) : undefined;
    if (!colliders) return [];
    const outlines: Occluder2DShape[] = [];
    for (const component of actor.components) {
      if (component.destroyed || component.owner !== actor) continue;
      if (component.classId !== "MovementComponent" && component.classId !== "BlockingVolumeComponent") continue;
      const collider = colliders.get(componentColliderPhysicsId(actor.guid, component.guid));
      if (!collider || collider.isTrigger) continue;
      const outline = colliderShapeOutline2D(collider.shape);
      if (!outline) continue;
      outlines.push(...transformOutlines2D([outline], {
        position: collider.translation ?? { x: 0, y: 0, z: 0 },
        rotation: collider.rotation ?? { x: 0, y: 0, z: 0, w: 1 },
        scale: { x: 1, y: 1, z: 1 },
      }));
    }
    return outlines;
  }

  /** A token that changes when the actor's shown sprite frame, and so its sprite light casters, may change. */
  spriteLightKey(actor: Actor): unknown {
    return this.colliders.tiles.spriteLightKey(actor);
  }

  /** The collider set last published for `actor`'s body, or undefined while it has none. */
  publishedColliders(actor: Actor): ReadonlyMap<string, ColliderDesc> | undefined {
    return this.colliders.publishedColliders(actor);
  }

  /** An articulated ragdoll replaces the actor's ordinary body and colliders. */
  suppressActorBody(actor: Actor, suppressed: boolean): void {
    this.flushPlacements();
    this.invalidateChannels();
    this.dirtyStructure.add(actor);
    this.markDescendantsDirty(actor.guid, this.dirtyStructure);
    if (suppressed) {
      this.suppressedActors.add(actor);
      this.ragdollActors.set(actor.guid, actor);
      if (this.bodyOwnerByActor.get(actor.guid) === actor) this.retireActor(actor.guid);
    } else {
      this.suppressedActors.delete(actor);
      if (this.ragdollActors.get(actor.guid) === actor) this.ragdollActors.delete(actor.guid);
      this.contactReporting.delete(actor.guid);
    }
  }

  /** Whether an articulated ragdoll stands in for the actor's body now, so Movement leaves the actor to it. */
  isActorBodySuppressed(actor: Actor): boolean {
    return this.suppressedActors.has(actor);
  }

  /**
   * A ragdoll let go of an actor that Movement moves: stands it upright, with the facing it has, where `body` (the
   * ragdoll's root bone) lies (`standingPlace`), at rest. An actor without a Movement that can move it stays as it is.
   */
  standActor(actor: Actor, world: World, body: Readonly<Vec3>): void {
    if (actor.destroyed || !this.actorFilter(actor) || this.suppressedActors.has(actor) || !this.classifier.movementDrive(actor)) return;
    // Its body, whose shapes are those it stands on: Movement's capsule, or its own Colliders beside a Rigid Body.
    this.teleportActor(actor, world, { velocity: "reset" });
    const colliders = this.colliders.publishedColliders(actor);
    const transforms = this.liveTransforms(actor);
    const pose = transforms.get(actor.guid);
    if (!colliders || !pose) return;
    const shapes: StandingShape[] = [];
    for (const collider of colliders.values()) {
      if (collider.isTrigger || collider.shape.kind === "inside") continue;
      shapes.push({
        shape: collider.shape,
        offset: collider.translation ? rotateQuatVec(pose.rotation, collider.translation) : { x: 0, y: 0, z: 0 },
        rotation: collider.rotation ? multiplyQuatsRaw(pose.rotation, collider.rotation) : { ...pose.rotation },
      });
    }
    const ignore = [actor.guid, ...(this.hosting.hostedChildren(actor.guid)?.map((child) => child.guid) ?? [])];
    const local = actorLocalPhysicsTransform(
      { position: standingPlace(this.backend, shapes, body, pose.position.y, ignore), rotation: pose.rotation }, actor, transforms);
    // As a script's write: shown there at once, with no blend from where the body lay.
    writeObservedPosition(actor.transform, local.position.x, local.position.y, local.position.z);
    this.teleportActor(actor, world, { velocity: "reset" });
  }

  setTileContent(options: TileContent): void {
    // A Scene Layer's world is in design pixels: its tiles and sprites collide at one unit per texel whatever the
    // project's or the Sprite's Pixels per Unit.
    this.colliders.tiles.setTileContent(typeof this.observedLayerId === "string" ? { ...options, layerSpace: true } : options);
    if (this.world) this.markActorsDirty(componentOwners(this.world, "TilemapComponent"));
  }

  setSpriteContent(options: SpriteContent): void {
    this.colliders.tiles.setSpriteContent(typeof this.observedLayerId === "string" ? { ...options, layerSpace: true } : options);
    if (this.world) this.markActorsDirty(componentOwners(this.world, "SpriteComponent"));
  }

  setModelContent(options: ModelContent): void {
    this.colliders.meshes.setModelContent(options);
    if (this.world) this.markActorsDirty(componentOwners(this.world, "MeshComponent"));
  }

  /**
   * Called (once per resolution) when a Complex Collision MeshComponent names a
   * Model with no installed mesh, so the host can cook it on demand. The
   * component contributes no collider until the mesh is installed; the next
   * sync then rebuilds the actor's body.
   */
  setMissingComplexMeshHandler(handler: ((assetGuid: string) => void) | null): void {
    this.colliders.meshes.setMissingComplexMeshHandler(handler);
  }

  setActorSpriteClip(actor: Actor, clip: SpriteClipPlayback | null): void {
    if (this.colliders.tiles.setActorSpriteClip(actor, clip)) this.dirtyProperties.add(actor);
  }

  /** Mark actors dirty for the next sync pass (e.g. after async asset content installation). */
  markActorsDirty(actors: Iterable<Actor>): void {
    for (const actor of actors) {
      if (this.observedLayerId !== undefined && actor.sceneLayerId !== this.observedLayerId) continue;
      this.dirtyProperties.add(actor);
      this.dirtyStructure.add(actor);
    }
  }

  dispose(): void {
    this.unsubscribeWorld?.();
    this.unsubscribeWorld = null;
    this.placements.clear();
    this.placed.clear();
    this.publishedScales.clear();
    this.constraints.dispose();
    this.backend.dispose();
    this.bodyByActor.clear();
    this.simulatedBodyByActor.clear();
    this.dynamicBodyActors.clear();
    this.kinematicBodyActors.clear();
    this.kinematicOrigins.clear();
    this.kinematicGoals.clear();
    this.sentCount = 0;
    this.putBodies.clear();
    this.kinematicTargets.clear();
    this.characterByActor.clear();
    this.scriptedCharacters.clear();
    this.movementControllerDescriptors.clear();
    this.bodyOwnerByActor.clear();
    this.collisionOff.clear();
    this.ragdollActors.clear();
    this.invalidateChannels();
    this.channels.clearCache();
    this.contactReporting.clear();
    this.staticPoses.clear();
    this.hosting.clear();
    this.passSources.clear();
    this.liveActors.clear();
    this.dirtyStructure.clear();
    this.dirtyTransforms.clear();
    this.dirtyProperties.clear();
    this.destroyedActors.clear();
    this.walkVisited.clear();
    this.walkedTransformRoots.clear();
    this.walkStack.length = 0;
    this.forcedReadback.clear();
    this.dirtyAffected.clear();
    this.orderedAffected.length = 0;
    this.validationTargets.length = 0;
    this.retireGuids.length = 0;
    this.dynamicMeshRevisions.clear();
    this.lastEligibility.clear();
    this.lastEligibilityRevision = Number.NaN;
    this.lastContactReportingRevision = Number.NaN;
    this.needsFullSync = true;
    this.readback.clear();
    this.appliedBodyProperties.clear();
    this.colliders.clear();
    this.actors = [];
    this.world = null;
    this.worldTransforms = new Map();
    this.passStale = false;
    this.buoyantOwners = null;
    this.buoyantOwnerSet = new Set();
  }

  /** Ensure every physics-bearing actor has backend bodies (idempotent). */
  syncFromWorld(world: World): void {
    this.flushPlacements();
    this.bindWorld(world);
    if (this.needsFullSync) {
      this.runFullSync();
      return;
    }
    this.syncDirty(world);
  }

  /**
   * Queue a script's move of `actor`'s kinematic or static body instead of placing it natively at once, or false where
   * placing it may change more than its pose: an actor under a parent (its chain is composed as of the write), one whose
   * colliders, scale or membership changed since they were published, the host of other actors' shapes (their own moves
   * are published with it), a Movement or scripted character, a dynamic body. The pose is the one the write left,
   * whatever moves the actor before the flush; an invalid one throws here, in the script that wrote it.
   */
  private deferPlacement(actor: Actor, jump: boolean): boolean {
    const actorId = actor.guid;
    if (this.needsFullSync || this.bodyOwnerByActor.get(actorId) !== actor) return false;
    const motion = this.appliedBodyProperties.get(actorId)?.value.motionType;
    if (motion !== "kinematic" && motion !== "static") return false;
    const { transform } = actor, { scale } = transform, published = this.publishedScales.get(actorId);
    if (
      !published || published.x !== scale.x || published.y !== scale.y || published.z !== scale.z ||
      actorParentGuid(actor) !== null || this.dirtyStructure.has(actor) || this.dirtyProperties.has(actor) ||
      this.hosting.isHosted(actorId) || this.hosting.hostedChildren(actorId) !== undefined ||
      this.suppressedActors.has(actor) || this.hasNewDynamicMesh(actor) ||
      this.movementControllerDescriptors.has(actorId) || this.characterByActor.has(actorId) ||
      // Display interpolation still shows it between two steps: its transform is not where physics has it.
      this.interpolation?.copyTruePose(actor, this.truePose)
    ) return false;
    normalizePhysicsPoseInto(transform, this.placementCheck);
    // A backend that takes moves one by one tells a body moved away and back from one that never moved.
    if (!this.backend.placeBodies && this.placements.has(actor)) this.flushPlacements();
    let placement = this.placements.get(actor);
    if (!placement) {
      placement = this.placementPool.pop() ??
        { actorId, bodyId: "", revision: 0, moved: false, jump: false, transform: { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } } };
      placement.actorId = actorId;
      placement.moved = motion === "kinematic";
      placement.jump = false;
      this.placements.set(actor, placement);
    }
    placement.bodyId = this.bodyByActor.get(actorId)!;
    placement.moved ||= !this.standsAt(actorId, transform);
    placement.revision = actor.transformRevision;
    placement.jump ||= jump;
    physicsPoseInto(transform, placement.transform);
    return true;
  }

  /** `actor`'s kinematic body is about to be put where a script moved it: keeps where the last step left it, which a Teleport forgets. */
  private noteKinematicOrigin(actor: Actor, bodyId: string, jump: boolean, standing?: PhysicsTransform): void {
    if (jump) { this.kinematicOrigins.delete(actor); return; }
    if (this.kinematicOrigins.has(actor) || this.movementControllerDescriptors.has(actor.guid) || this.characterByActor.has(actor.guid) ||
      this.appliedBodyProperties.get(actor.guid)?.value.motionType !== "kinematic") return;
    const origin = this.keptPlacements.take();
    origin.bodyId = bodyId;
    if (standing) origin.transform.copy(standing);
    else if (!this.backend.readBodyTransform(bodyId, origin.transform)) return;
    this.kinematicOrigins.set(actor, origin);
  }

  /**
   * A frame's `steps` begin. The kinematic bodies its scripts moved until now go there over all of them: the first step
   * alone would hurl what a body carries, and the others leave it hanging. A body that Event Physics Tick or a contact
   * moves between them goes the whole way in the step that follows, and one too far to reach in them is put there by it.
   */
  beginSteps(steps: number, stepSeconds: number): void {
    this.stepsLeft = steps;
    this.waySeconds = this.passed;
    this.passed = 0;
    this.stepSeconds = stepSeconds;
    if (steps <= 1) return;
    // A frame that was cut short leaves goals behind, and those hold on to theirs.
    if (this.kinematicGoals.size === 0) this.keptMoves.release();
    const starts = this.startPoses;
    for (const actor of this.placements) {
      const { actorId, bodyId, jump } = this.placements.get(actor)!;
      if (jump || this.isStaticBody(actorId) || this.kinematicOrigins.has(actor)) continue;
      const pose = this.keptStarts.take();
      if (this.backend.readBodyTransform(bodyId, pose)) starts.set(actor, pose);
    }
    for (const actor of this.kinematicOrigins) starts.set(actor, this.keptStarts.take().copy(this.kinematicOrigins.get(actor)!.transform));
    if (this.backend.kind === "2d") for (const actor of starts) starts.get(actor)!.takePlaneOf(this.standingWorld(actor, NOTHING_MOVED));
    for (const actor of starts) {
      const pose = starts.get(actor)!, parent = this.parentOf(actor), move = this.keptMoves.take();
      move.bodyId = this.bodyByActor.get(actor.guid)!;
      move.at.copy(actor.transform);
      move.goal.copy(actor.transform);
      move.from.copy(parent ? actorLocalPhysicsTransform(pose, actor, new Map([[parent.guid, this.standingWorld(parent, starts)]])) : pose);
      move.start.copy(move.from);
      if (samePose(move.from, move.goal) || this.outrunsStep(pose, this.partScratch.copy(pose).approach(this.standingWorld(actor, NOTHING_MOVED), 1 / steps))) continue;
      this.kinematicGoals.set(actor, move);
    }
    starts.clear();
    this.keptStarts.release();
  }

  /** A script moved `actor` while its frame was still taking it somewhere: what it wrote holds at once, and the rest goes on. */
  private rewriteMove(actor: Actor, { from, at, goal }: KinematicMove): void {
    const { position, rotation: r } = actor.transform, { rotation: t } = at;
    for (const axis of AXES) {
      if (Math.abs(position[axis] - at.position[axis]) > WRITE_SLOP) from.position[axis] = at.position[axis] = goal.position[axis] = position[axis];
    }
    if (1 - Math.abs(r.x * t.x + r.y * t.y + r.z * t.z + r.w * t.w) > 1e-12) for (const { rotation } of [from, at, goal]) { rotation.x = r.x; rotation.y = r.y; rotation.z = r.z; rotation.w = r.w; }
  }

  /**
   * Whether a body would have to go or turn faster than a kinematic one may to get from `from` to `to` in one step. A 2D
   * world has no depth and turns in its plane only, so neither an actor's Z-Order nor its yaw counts there.
   */
  private outrunsStep({ position: p, rotation: r }: PhysicsTransform, { position: q, rotation: t }: PhysicsTransform): boolean {
    const { stepSeconds } = this, flat = this.backend.kind === "2d";
    if ((q.x - p.x) ** 2 + (q.y - p.y) ** 2 + (flat ? 0 : (q.z - p.z) ** 2) > (KINEMATIC_MAX_SPEED * stepSeconds * LIMIT_SLACK) ** 2) return true;
    const halfTurn = Math.min(KINEMATIC_MAX_TURN * stepSeconds * LIMIT_SLACK, Math.PI) / 2;
    if (flat) return Math.abs(Math.cos((quatToPlanarAngle(t) - quatToPlanarAngle(r)) / 2)) < Math.cos(halfTurn);
    return Math.abs(r.x * t.x + r.y * t.y + r.z * t.z + r.w * t.w) < Math.cos(halfTurn);
  }

  /** Puts a kinematic body at `pose`, at rest there. */
  private placeKinematic(bodyId: string, pose: PhysicsTransform): void {
    if (this.backend.placeBodies) { this.backend.placeBodies([{ bodyId, transform: pose }]); return; }
    this.backend.teleportBody(bodyId, pose, { velocity: "reset" });
    this.backend.setBodyTargetTransform(bodyId, pose);
  }

  private parentOf(actor: Actor): Actor | undefined {
    const guid = actorParentGuid(actor);
    return guid === null ? undefined : this.findLiveActor(guid);
  }

  /** The world transform of `actor` with each body of `starts` that it is or hangs from still standing there. */
  private standingWorld(actor: Actor, starts: Pick<ReadonlyMap<Actor, PhysicsTransform>, "get">): Transform {
    const { transform } = actor, parent = this.parentOf(actor);
    const world = parent ? composeParentChildTransform(this.standingWorld(parent, starts), transform) : transform;
    const start = starts.get(actor);
    return start ? { ...start, scale: world.scale } : world;
  }

  /**
   * Before a step: a kinematic body that a script moved since the last one goes there in this step, at the speed that
   * takes, so a lift carries what stands on it and a door pushes what is in its way. The pass that follows sends the
   * target, as it does for the child of a moved parent. A body already put there goes back to where the last step left it.
   */
  private moveKinematics(): void {
    for (const actor of this.placements) {
      const placement = this.placements.get(actor)!;
      // One about to be let go (its Rigid Body turned Dynamic in the same event) is put there, and falls from there.
      if (placement.jump || this.isStaticBody(placement.actorId) || !this.staysKinematic(actor)) continue;
      this.placements.delete(actor);
      this.placementPool.push(placement);
      this.dirtyTransforms.add(actor);
    }
    if (this.kinematicOrigins.size === 0) return;
    const back = this.backScratch;
    back.length = 0;
    for (const actor of this.kinematicOrigins) {
      const origin = this.kinematicOrigins.get(actor)!;
      if (this.bodyByActor.get(actor.guid) !== origin.bodyId || this.bodyOwnerByActor.get(actor.guid) !== actor || !this.staysKinematic(actor)) continue;
      back.push(origin);
      this.kinematicTargets.delete(actor.guid);
      this.placed.delete(actor);
      this.dirtyTransforms.add(actor);
    }
    this.kinematicOrigins.clear();
    this.standBack(back);
    this.keptPlacements.release();
  }

  /** Puts bodies at their poses, each with the velocity its last step gave it where the backend keeps one. */
  private placeAll(placements: readonly BodyPlacement[]): void {
    if (placements.length === 0) return;
    if (this.backend.placeBodies) this.backend.placeBodies(placements);
    else for (const { bodyId, transform } of placements) this.backend.teleportBody(bodyId, transform);
  }

  /** Puts bodies of `kinematicOrigins` where queries and reads are to find them until the next step sets out from there. */
  private standAhead(placements: readonly BodyPlacement[]): void {
    if (placements.length === 0) return;
    if (this.backend.standAhead) this.backend.standAhead(placements);
    else this.placeAll(placements);
  }

  private standBack(placements: readonly BodyPlacement[]): void {
    if (placements.length === 0) return;
    if (this.backend.standBack) this.backend.standBack(placements);
    else this.placeAll(placements);
  }

  /** Before `lookAhead`: `movement` walks its `actor` in this step, at most `way` by itself. */
  expectWalker(actor: Actor, movement: ActorComponent, way: number): void {
    const { position: p, scale } = this.passWorldTransform(actor), at = this.walkerCount++ * 4;
    const { radius, height, center } = this.colliders.movementCapsule(actor, movement, scale);
    if (at === this.walkers.length) {
      const grown = new Float64Array(at * 2);
      grown.set(this.walkers);
      this.walkers = grown;
    }
    this.walkers[at] = p.x; this.walkers[at + 1] = p.y; this.walkers[at + 2] = p.z;
    // After a script of this hook moved something, the pass no longer tells where it is.
    this.walkers[at + 3] = this.passStale ? Infinity : way + Math.hypot(center.x, center.y, center.z) + Math.max(radius, height / 2) + WALKER_MARGIN;
  }

  /** Whether one of `walkers` may meet something that reaches `reach` around `p` in this step. */
  private nearWalker(p: Vec3, reach: number): boolean {
    const { walkers } = this, flat = this.backend.kind === "2d";
    for (let at = 0; at < this.walkerCount * 4; at += 4) {
      const near = reach + walkers[at + 3]!, x = walkers[at]! - p.x, y = walkers[at + 1]! - p.y, z = flat ? 0 : walkers[at + 2]! - p.z;
      if (x * x + y * y + z * z <= near * near) return true;
    }
    return false;
  }

  /**
   * Movement's character controllers (`expectWalker`) are about to solve: each solid kinematic body on its way that one
   * of them may meet stands where this step will leave it, so a character is on a lift where that will be and not where
   * it was. A steered Rigid Body is carried by the step itself, and looks for its ground before. `launchKinematics`
   * puts them back.
   */
  lookAhead(): void {
    if (this.sentCount === 0 || this.walkerCount === 0) return;
    const { sentBodies, sentCount, backend: { kind } } = this, ahead = this.onScratch;
    ahead.length = 0;
    // What a body carries goes with it, and may meet another there.
    let furthest = 0;
    for (let n = 0; n < sentCount; n++) {
      const { actorId, standing } = sentBodies[n]!, to = this.kinematicTargets.get(actorId);
      if (to) furthest = Math.max(furthest, wayOf(standing.position, to, kind));
    }
    for (let n = 0; n < sentCount; n++) {
      const { actorId, bodyId, standing } = sentBodies[n]!, actor = this.bodyOwnerByActor.get(actorId), to = this.kinematicTargets.get(actorId);
      if (!actor || !to || this.bodyByActor.get(actorId) !== bodyId) continue;
      const reach = (this.backend.bodyReach?.(bodyId) ?? Infinity) + wayOf(standing.position, to, kind) + furthest;
      if (!this.nearWalker(standing.position, reach) || !this.isSolid(actor)) continue;
      this.noteKinematicOrigin(actor, bodyId, false, standing);
      if (!this.kinematicOrigins.has(actor)) continue;
      const placement = this.keptPlacements.take(), { position, rotation } = placement.transform;
      placement.bodyId = bodyId;
      position.x = to.px; position.y = to.py; position.z = to.pz;
      rotation.x = to.rx; rotation.y = to.ry; rotation.z = to.rz; rotation.w = to.rw;
      ahead.push(placement);
    }
    this.sentCount = 0;
    this.standAhead(ahead);
  }

  /** Whether `actor`'s body has a shape that stops a character. */
  private isSolid(actor: Actor): boolean {
    const colliders = this.colliders.publishedColliders(actor);
    if (colliders) for (const collider of colliders.values()) if (!collider.isTrigger) return true;
    return false;
  }

  /** After the pre-step hook: a body that Movement looked ahead at, or a script of the hook moved, sets out from where the last step left it. */
  private launchKinematics(): void {
    this.sentCount = 0;
    this.walkerCount = 0;
    if (this.kinematicOrigins.size > 0) {
      const back = this.backScratch, on = this.onScratch;
      back.length = on.length = 0;
      for (const actor of this.kinematicOrigins) {
        const origin = this.kinematicOrigins.get(actor)!, { bodyId } = origin;
        if (this.bodyByActor.get(actor.guid) !== bodyId || this.bodyOwnerByActor.get(actor.guid) !== actor) continue;
        const to = this.keptPlacements.take();
        to.bodyId = bodyId;
        if (!this.backend.readBodyTransform(bodyId, to.transform)) continue;
        if (this.outrunsStep(origin.transform, to.transform)) { this.placeKinematic(bodyId, to.transform); continue; }
        back.push(origin);
        on.push(to);
        // The flush that put it there left the next pass nothing to do, but now it arrives with a speed to be stopped.
        const target = this.kinematicTargets.get(actor.guid);
        if (target) target.settleTicks = 1;
      }
      this.kinematicOrigins.clear();
      this.standBack(back);
      for (const { bodyId, transform } of on) this.backend.setBodyTargetTransform(bodyId, transform);
    }
    this.keptPlacements.release();
  }

  /**
   * Before a step's pass: each of `kinematicGoals` is taken its share of what is left. The share is written to its actor
   * as physics' write, so that the pass composes everything under it from there and sends the body itself.
   */
  private shareKinematicMoves(): void {
    const { stepsLeft } = this;
    for (const actor of this.kinematicGoals) {
      const move = this.kinematicGoals.get(actor)!;
      if (this.bodyByActor.get(actor.guid) !== move.bodyId || this.bodyOwnerByActor.get(actor.guid) !== actor || !this.staysKinematic(actor)) {
        this.kinematicGoals.delete(actor);
        continue;
      }
      const { position, rotation } = stepsLeft > 1 ? move.at.copy(move.from.approach(move.goal, 1 / stepsLeft)) : move.goal;
      actor.writeTransformPoseFromPhysics(position, rotation);
      this.dirtyTransforms.add(actor);
    }
    if (stepsLeft <= 1) this.kinematicGoals.clear();
  }

  /** Whether the coming pass leaves `actor`'s body Kinematic. */
  private staysKinematic(actor: Actor): boolean {
    const rigid = this.classifier.rigidComponent(actor);
    return rigid !== undefined && this.classifier.rigidProps(rigid).motionType === "kinematic";
  }

  /** Whether a runtime mesh of `actor` that collides got new geometry since its colliders were published. */
  private hasNewDynamicMesh(actor: Actor): boolean {
    if (this.dynamicMeshRevisions.size === 0) return false;
    for (const component of actor.components) {
      const tracked = this.dynamicMeshRevisions.get(component);
      if (tracked && dynamicRuntimeGeometry(component)?.collisionRevision !== tracked.revision) return true;
    }
    return false;
  }

  /** Place every queued move's native body (`placements`), leaving each as `teleportActor` would have. */
  private flushPlacements(): void {
    if (this.placements.size === 0) return;
    const { backend, placementBatch: batch, aheadBatch: ahead } = this;
    batch.length = ahead.length = 0;
    for (const actor of this.placements) {
      const placement = this.placements.get(actor)!, { actorId } = placement;
      if (placement.moved && this.bodyByActor.get(actorId) === placement.bodyId) this.noteKinematicOrigin(actor, placement.bodyId, placement.jump);
      // A static body written where it stood would only refresh native membership and trigger pairs.
      if (!placement.moved || this.bodyByActor.get(actorId) !== placement.bodyId) { this.placementPool.push(placement); continue; }
      (backend.standAhead && !placement.jump && this.kinematicOrigins.has(actor) ? ahead : batch).push(placement);
      if (this.isStaticBody(actorId)) { this.noteStaticStart(actorId); this.staticPoses.set(actorId, physicsPoseDescriptor(placement.transform)); }
      else this.recordKinematicTargetWritten(actorId, placement.transform);
      // Together with the placement comes what the next pass does for a move: nothing is left for it here.
      if (!backend.placeBodies) continue;
      this.placed.set(actor, placement.revision);
      const target = this.kinematicTargets.get(actorId);
      if (target) target.settleTicks = 0;
    }
    try {
      this.standAhead(ahead);
      if (backend.placeBodies) backend.placeBodies(batch);
      else {
        for (const { actorId, bodyId, transform } of batch) {
          backend.teleportBody(bodyId, transform);
          if (!this.isStaticBody(actorId)) backend.setBodyTargetTransform(bodyId, transform);
        }
      }
    } catch (error) {
      // Whichever were not placed, the next pass writes them again.
      for (const actor of this.placements) {
        const { actorId } = this.placements.get(actor)!;
        this.placed.delete(actor);
        this.staticPoses.delete(actorId);
        this.kinematicTargets.delete(actorId);
      }
      throw error;
    } finally {
      this.placements.clear();
      for (const placed of [ahead, batch]) {
        for (const placement of placed) this.placementPool.push(placement);
        placed.length = 0;
      }
    }
  }

  /** A pass has nothing to do for an actor its last flush placed where it still is, its colliders and membership untouched. */
  private readonly standsPlaced = (actor: Actor): boolean =>
    this.placed.get(actor) === actor.transformRevision && !this.dirtyStructure.has(actor) && !this.dirtyProperties.has(actor) &&
    this.hosting.hostedChildren(actor.guid) === undefined;

  private runFullSync(): void {
    const candidates = this.candidateActors();
    this.worldTransforms = physicsWorldTransforms(
      candidates,
      this.findLiveActor,
      this.backend.kind,
      this.actorFilter,
      undefined,
      this.composition,
    );
    this.passStale = false;
    const sources = this.passSources;
    if (sources.size) sources.clear();
    this.dynamicMeshRevisions.clear();
    if (this.hasCustomFilter) this.lastEligibility.clear();
    const live = this.liveActors;
    if (live.size) live.clear();
    try {
      for (const actor of candidates) {
        if (actor.destroyed) continue;
        const eligible = this.actorFilter(actor);
        if (this.hasCustomFilter) this.lastEligibility.set(actor, eligible);
        this.trackDynamicMeshActor(actor);
        if (!eligible || this.suppressedActors.has(actor)) continue;
        const source = this.classifier.classify(actor);
        if (source !== false) sources.set(actor, source);
      }
      // Hosts are known before any body changes, so a compound and the bodies
      // its children leave or regain are reconciled in the same pass.
      if (this.hosting.assign(sources)) this.invalidateChannels();
      sources.forEach(this.reconcileSource);
      // Hosted IDs are host-qualified, so retiring bodies last cannot collide
      // with shapes that moved onto or off a compound in this pass.
      for (const actorId of this.bodyByActor.keys()) {
        if (!live.has(actorId)) this.retireActor(actorId);
      }
      this.syncConstraints(this.passWorldScale);
    } finally {
      live.clear();
      sources.clear();
    }
    // Whatever moved since the last step is unknown here: the next readback reads every dynamic body.
    for (const actorId of this.dynamicBodyActors) this.forcedReadback.add(actorId);
    if (this.eligibilityRevision) this.lastEligibilityRevision = this.eligibilityRevision();
    if (this.contactReportingRevision) this.lastContactReportingRevision = this.contactReportingRevision();
    this.clearDirty();
    this.needsFullSync = false;
  }

  private clearDirty(): void {
    this.placed.clear();
    this.dirtyStructure.clear();
    this.dirtyTransforms.clear();
    this.dirtyProperties.clear();
    this.destroyedActors.clear();
    this.walkedTransformRoots.clear();
  }

  private syncDirty(world: World): void {
    // A streamed Scene that became ready or leaves changes the verdict for its own actors only, in a level of any size.
    const eligibilityRevision = this.eligibilityRevision?.();
    if (this.hasCustomFilter && (eligibilityRevision === undefined || eligibilityRevision !== this.lastEligibilityRevision)) {
      for (const actor of this.candidateActors()) {
        if (actor.destroyed || this.lastEligibility.get(actor) === this.actorFilter(actor)) continue;
        this.dirtyStructure.add(actor);
        // Its body may host what its descendants collide with.
        this.markDescendantsDirty(actor.guid, this.dirtyStructure);
      }
      if (eligibilityRevision !== undefined) this.lastEligibilityRevision = eligibilityRevision;
    }

    if (this.dynamicMeshRevisions.size > 0) {
      for (const [component, entry] of this.dynamicMeshRevisions) {
        if (component.destroyed || component.owner !== entry.actor || entry.actor.destroyed) {
          this.dynamicMeshRevisions.delete(component);
          continue;
        }
        const rev = dynamicRuntimeGeometry(component)?.collisionRevision;
        if (rev !== entry.revision) {
          entry.revision = rev;
          this.dirtyProperties.add(entry.actor);
          this.dirtyStructure.add(entry.actor);
        }
      }
    }

    let refreshAllReporting = false;
    if (this.observesContacts) {
      if (this.contactReportingRevision) {
        if (this.contactReportingRevision() !== this.lastContactReportingRevision) {
          refreshAllReporting = true;
        }
      } else {
        refreshAllReporting = true;
      }
    }

    // O(0) steady-state fast path: nothing spawned, destroyed, reparented, moved, or edited.
    if (
      this.dirtyStructure.size === 0 &&
      this.dirtyTransforms.size === 0 &&
      this.dirtyProperties.size === 0 &&
      this.destroyedActors.size === 0
    ) {
      this.kinematicBodyActors.forEach(this.keepOnTarget);
      if (refreshAllReporting) {
        for (const actor of this.bodyOwnerByActor.values()) this.refreshContactReporting(actor);
        if (this.contactReportingRevision) this.lastContactReportingRevision = this.contactReportingRevision();
      }
      this.syncConstraints(this.passWorldScale);
      this.passStale = false;
      if (this.placed.size > 0) this.placed.clear();
      return;
    }

    const affected = this.dirtyAffected;
    affected.clear();
    const ordered = this.orderedAffected;
    ordered.length = 0;
    const sources = this.passSources;
    if (sources.size) sources.clear();
    const reconciledGuids = this.liveActors;
    if (reconciledGuids.size) reconciledGuids.clear();

    try {
      this.dirtyStructure.forEach(this.considerDirty);
      this.dirtyTransforms.forEach(this.considerMoved);
      this.dirtyProperties.forEach(this.considerDirty);

      for (const destroyed of this.destroyedActors) {
        const prevHost = this.hosting.hostOf(destroyed.guid);
        if (prevHost && !prevHost.destroyed && world.findActor(prevHost.guid) === prevHost) {
          affected.add(prevHost);
        }
        const hosted = this.hosting.hostedChildren(destroyed.guid);
        if (hosted) {
          for (const child of hosted) {
            if (!child.destroyed && world.findActor(child.guid) === child) affected.add(child);
          }
        }
      }

      // Include current hosts (so compound colliders rebuild) and hosted children of structurally-dirty hosts.
      for (const actor of affected) ordered.push(actor);
      for (let i = 0; i < ordered.length; i++) {
        const actor = ordered[i]!;
        const host = this.hosting.hostOf(actor.guid);
        if (host && !host.destroyed && world.findActor(host.guid) === host) {
          affected.add(host);
        }
        if (this.dirtyStructure.has(actor)) {
          const hosted = this.hosting.hostedChildren(actor.guid);
          if (hosted) {
            for (const child of hosted) {
              if (!child.destroyed && world.findActor(child.guid) === child) affected.add(child);
            }
          }
        }
      }

      // Pre-mutation validation & composition boundary: parent cycles and oblique shear
      // throw here before any native body, collider, or hosting state is mutated.
      const validationTargets = this.validationTargets;
      validationTargets.length = 0;
      for (const actor of affected) {
        if (!actor.destroyed && this.actorFilter(actor) && hasParticipantComponent(actor, this.backend.kind)) {
          validationTargets.push(actor);
        }
      }
      if (validationTargets.length > 0) {
        const composed = this.chains.compose(validationTargets);
        validationTargets.length = 0;
        composed.forEach(this.storePassPose);
      }
      for (const destroyed of this.destroyedActors) {
        if (world.findActor(destroyed.guid)) continue;
        this.worldTransforms.delete(destroyed.guid);
        this.composition.release(destroyed.guid);
      }

      ordered.length = 0;
      for (const actor of affected) ordered.push(actor);
      if (ordered.length > 1) ordered.sort(compareSpawnIndex);

      for (let i = 0; i < ordered.length; i++) {
        const actor = ordered[i]!;
        const eligible = this.actorFilter(actor);
        if (this.hasCustomFilter) this.lastEligibility.set(actor, eligible);
        this.trackDynamicMeshActor(actor);
        const source = !eligible || this.suppressedActors.has(actor) ? false : this.classifier.classify(actor);
        if (source !== false) sources.set(actor, source);
      }

      for (const destroyed of this.destroyedActors) {
        const prevHost = this.hosting.hostOf(destroyed.guid);
        if (prevHost) {
          this.hosting.move(destroyed, prevHost, null);
          this.invalidateChannels();
        }
      }

      const initialCount = ordered.length;
      for (let i = 0; i < initialCount; i++) {
        const actor = ordered[i]!;
        const source = sources.get(actor);
        const nextHost =
          source !== undefined && this.classifier.isStaticSource(source) && this.classifier.hasSolidCollision(actor)
            ? this.hosting.simulatedAncestor(actor, this.liveMotion, this.findLiveActor)
            : null;
        const prevHost = this.hosting.hostOf(actor.guid);
        if (prevHost !== nextHost) {
          this.hosting.move(actor, prevHost, nextHost);
          this.invalidateChannels();
          this.admitHost(prevHost, world);
          this.admitHost(nextHost, world);
        }
      }

      if (ordered.length > initialCount) ordered.sort(compareSpawnIndex);

      const retireGuids = this.retireGuids;
      retireGuids.length = 0;
      for (let i = 0; i < ordered.length; i++) {
        const actor = ordered[i]!;
        const source = sources.get(actor);
        if (source === undefined || (this.hosting.isHosted(actor.guid) && !hasTriggerCollider(actor))) {
          if (this.bodyOwnerByActor.get(actor.guid) === actor) retireGuids.push(actor.guid);
          continue;
        }
        reconciledGuids.add(actor.guid);
        this.reconcileActor(actor, source, this.passWorldTransform);
        if (this.bodyByActor.has(actor.guid)) this.refreshContactReporting(actor);
        // A dynamic body's own or inherited pose may have changed: readback writes it back even while it rests.
        if (this.dynamicBodyActors.has(actor.guid) && this.bodyOwnerByActor.get(actor.guid) === actor)
          this.forcedReadback.add(actor.guid);
      }

      for (let i = 0; i < retireGuids.length; i++) {
        const guid = retireGuids[i]!;
        if (!reconciledGuids.has(guid)) this.retireActor(guid);
      }
      retireGuids.length = 0;
      for (const destroyed of this.destroyedActors) {
        if (this.bodyOwnerByActor.get(destroyed.guid) === destroyed) this.retireActor(destroyed.guid);
        if (this.hasCustomFilter) this.lastEligibility.delete(destroyed);
      }

      this.kinematicBodyActors.forEach(this.keepOnTarget);

      if (refreshAllReporting) {
        for (const actor of this.bodyOwnerByActor.values()) this.refreshContactReporting(actor);
        if (this.contactReportingRevision) this.lastContactReportingRevision = this.contactReportingRevision();
      }

      this.syncConstraints(this.passWorldScale);
      this.passStale = false;
    } finally {
      reconciledGuids.clear();
      sources.clear();
      affected.clear();
      ordered.length = 0;
      this.validationTargets.length = 0;
      this.retireGuids.length = 0;
    }

    this.clearDirty();
  }

  /**
   * Queue an actor a dirty pass found: live in the bound World and either tracked (a body owner, hosted, or a
   * host) or a participant of this world. Made once and handed to `forEach`.
   */
  private readonly considerDirty = (actor: Actor): void => {
    if (actor.destroyed || this.world?.findActor(actor.guid) !== actor || !this.participates(actor)) return;
    this.dirtyAffected.add(actor);
  };

  /** A kinematic body the running pass has not reconciled (`liveActors`) goes where its actor is. Made once, as those are. */
  private readonly keepOnTarget = (actor: Actor, actorId: string): void => {
    if (actor.destroyed || this.liveActors.has(actorId)) return;
    const bodyId = this.bodyByActor.get(actorId);
    if (bodyId) this.syncKinematicTarget(actorId, bodyId, this.passWorldTransform(actor));
  };

  private readonly considerMoved = (actor: Actor): void => {
    if (this.placed.size > 0 && !actor.destroyed && this.standsPlaced(actor)) {
      // Unparented, so its transform is its world pose.
      this.storePassPose(actor.transform, actor.guid);
      return;
    }
    this.considerDirty(actor);
  };

  /** Whether `actor` owns, hosts or is hosted by a body here, or owns a live physics component of this world. */
  private participates(actor: Actor): boolean {
    return (
      this.bodyOwnerByActor.get(actor.guid) === actor ||
      this.hosting.isHosted(actor.guid) ||
      this.hosting.hostedChildren(actor.guid) !== undefined ||
      ((this.observedLayerId === undefined || actor.sceneLayerId === this.observedLayerId) &&
        hasParticipantComponent(actor, this.backend.kind))
    );
  }

  /** Keep one composed chain pose as this pass's world pose, in the reused slot for its guid. */
  private readonly storePassPose = (transform: Transform, guid: string): void => {
    const slot = this.composition.pose(guid);
    copyTransformInto(transform, slot);
    this.worldTransforms.set(guid, slot);
  };

  /** A dirty pass adds a host whose hosted shapes changed, with its composed chain and classified source. */
  private admitHost(host: Actor | null | undefined, world: World): void {
    const affected = this.dirtyAffected;
    if (!host || host.destroyed || world.findActor(host.guid) !== host || affected.has(host)) return;
    affected.add(host);
    this.orderedAffected.push(host);
    if (!this.worldTransforms.has(host.guid)) {
      const single = this.singleActor;
      single[0] = host;
      try {
        this.chains.compose(single).forEach(this.storePassPose);
      } finally {
        single.length = 0;
      }
    }
    const eligible = this.actorFilter(host);
    if (this.hasCustomFilter) this.lastEligibility.set(host, eligible);
    this.trackDynamicMeshActor(host);
    const source = !eligible || this.suppressedActors.has(host) ? false : this.classifier.classify(host);
    if (source !== false) this.passSources.set(host, source);
  }

  /**
   * Reconcile one actor at call time as the per-tick pass would: create, retire
   * or update its body policy, pose and colliders from its current ancestor
   * chain. Joints are reconciled only when its body was created. Other actors,
   * including ones whose ragdolls changed meanwhile, wait for the next step.
   */
  syncActor(actor: Actor, world: World): void {
    this.flushPlacements();
    this.bindWorld(world);
    if (world.findActor(actor.guid) !== actor) return;
    const source =
      actor.destroyed || !this.actorFilter(actor) || this.suppressedActors.has(actor)
        ? false
        : this.classifier.classify(actor);
    const host = this.refreshLiveHost(actor, source);
    if (source === false) {
      // Retiring a body already releases the joints attached to it.
      if (this.bodyByActor.has(actor.guid)) this.retireActor(actor.guid);
      return;
    }
    if (host && this.applyHostedActor(actor, host)) return;
    let transforms: Map<string, Transform> | undefined;
    const created = this.reconcileActor(actor, source, (target) =>
      (transforms ??= this.liveTransforms(target)).get(target.guid)!,
    );
    if (created) this.syncLiveConstraints();
  }

  /**
   * Before an actor's Begin Play: its body is created now (`syncActor`) when no pass has made it yet, so its own
   * Begin Play and the rest of the event that spawned it can drive and query it. An actor with a body, a hosted
   * actor or one with no physics component is left to the per-step pass.
   */
  prepareForCreation(actor: Actor, world: World): void {
    if (this.bodyByActor.has(actor.guid) || this.hosting.isHosted(actor.guid) || !hasParticipantComponent(actor, this.backend.kind)) return;
    this.syncActor(actor, world);
  }

  /**
   * Body membership, policy, pose and colliders for one live actor whose body
   * `source` was classified by the caller. `world` resolves its current world
   * pose; it is read only when the actor owns or creates a body. Returns true
   * when this call created the body.
   */
  private reconcileActor(
    actor: Actor,
    source: ActorComponent | null,
    world: (actor: Actor) => Transform,
  ): boolean {
    // A Movement source is a kinematic capsule or a dynamic Rigid Body Movement steers; buoyancy and Nav Agent never coexist with it.
    const movement = source?.classId === "MovementComponent" ? source : null;
    const drive = movement ? this.classifier.movementDrive(actor) : undefined;
    const steered = drive?.dynamic === true;
    const rigid = movement ? (steered ? this.classifier.rigidComponent(actor) ?? null : null) : source;
    if (
      this.bodyOwnerByActor.has(actor.guid) &&
      this.bodyOwnerByActor.get(actor.guid) !== actor
    )
      this.retireActor(actor.guid);
    let created = false;
    if (!this.bodyByActor.has(actor.guid)) {
      this.createForActor(actor, world);
      created = this.bodyByActor.has(actor.guid);
    } else {
      const bodyId = this.bodyByActor.get(actor.guid)!;
      const pose = world(actor);
      if (movement && !steered) {
        this.applyBodyPolicy(actor.guid, bodyId, movement, MOVEMENT_BODY_PROPERTIES);
        this.syncKinematicTarget(actor.guid, bodyId, pose);
      } else if (rigid) {
        const props = this.classifier.rigidProps(rigid);
        this.applyBodyPolicy(actor.guid, bodyId, rigid, props, steered);
        if (props.motionType === "kinematic") {
          this.syncKinematicTarget(actor.guid, bodyId, pose);
        } else if (props.motionType === "static") {
          this.syncStaticPose(actor, bodyId, pose);
        }
      } else {
        this.applyBodyPolicy(
          actor.guid,
          bodyId,
          null,
          STATIC_BODY_PROPERTIES,
        );
        this.syncStaticPose(actor, bodyId, pose);
      }
      this.applyActorColliders(actor, bodyId, pose, drive ?? null);
    }
    if ((!movement || steered) && this.movementControllerDescriptors.has(actor.guid)) {
      this.backend.destroyCharacterController(actor.guid);
      this.characterByActor.delete(actor.guid);
      this.movementControllerDescriptors.delete(actor.guid);
    }
    return created;
  }

  /**
   * Call-time hosting of one actor from its current chain. Leaving a host
   * rebuilds that host's compound now; callers rebuild the new host.
   */
  private refreshLiveHost(actor: Actor, source: ActorComponent | null | false): Actor | null {
    const host =
      source !== false && this.classifier.isStaticSource(source) && this.classifier.hasSolidCollision(actor)
        ? this.hosting.simulatedAncestor(actor, this.liveMotion, this.findLiveActor)
        : null;
    const previous = this.hosting.hostOf(actor.guid);
    if (previous === host) return host;
    this.invalidateChannels();
    this.hosting.move(actor, previous, host);
    if (previous) this.applyHostColliders(previous);
    return host;
  }

  /**
   * Call-time update of a hosted actor: its solid shapes move on the host's
   * compound, resolved from its own current chain. Returns true when it then
   * needs no body of its own, because it has no trigger colliders.
   */
  private applyHostedActor(actor: Actor, host: Actor): boolean {
    this.applyHostColliders(host, this.liveTransforms(actor));
    if (hasTriggerCollider(actor)) return false;
    if (this.bodyByActor.has(actor.guid)) this.retireActor(actor.guid);
    return true;
  }

  /** Rebuild a live host's compound; `transforms` must include its chain. */
  private applyHostColliders(host: Actor, transforms?: ReadonlyMap<string, Transform>): void {
    if (this.bodyOwnerByActor.get(host.guid) !== host) return;
    const bodyId = this.bodyByActor.get(host.guid);
    if (!bodyId) return;
    const pose = transforms?.get(host.guid) ?? this.liveTransforms(host).get(host.guid)!;
    this.applyActorColliders(host, bodyId, pose);
  }

  /** Call-time motion of a possible host, with the per-tick pass's eligibility. */
  private readonly liveMotion = (actor: Actor): BodyMotion => {
    if (actor.destroyed || !this.actorFilter(actor) || this.suppressedActors.has(actor) ||
      this.findLiveActor(actor.guid) !== actor) return "none";
    const source = this.classifier.classify(actor);
    return source === false ? "none" : this.classifier.isStaticSource(source) ? "static" : "simulated";
  };

  private bindWorld(world: World): void {
    // A different World counts structure revisions of its own.
    if (this.world !== world) {
      this.unsubscribeWorld?.();
      this.unsubscribeWorld = world.addChangeObserver(this.worldObserver);
      this.invalidateChannels();
      this.needsFullSync = true;
      this.clearDirty();
      this.dynamicMeshRevisions.clear();
      this.lastEligibility.clear();
      this.lastEligibilityRevision = Number.NaN;
      this.lastContactReportingRevision = Number.NaN;
    }
    this.world = world;
    this.actors = world.getActors();
  }

  /**
   * Propagate dirtiness from `parentGuid` down the live `World.getChildren` tree.
   * Uses `walkVisited` to remain cycle-safe if a script has formed a temporary parent cycle.
   */
  private markDescendantsDirty(parentGuid: string, target: FrameSet<Actor>): void {
    const world = this.world;
    if (!world) return;
    const direct = world.getChildren(parentGuid);
    if (!direct || direct.size === 0) return;
    const visited = this.walkVisited;
    visited.clear();
    const stack = this.walkStack;
    stack.length = 0;
    for (const child of direct) {
      if (!child.destroyed && !visited.has(child)) {
        visited.add(child);
        stack.push(child);
      }
    }
    while (stack.length > 0) {
      const current = stack.pop()!;
      target.add(current);
      const next = world.getChildren(current.guid);
      if (!next) continue;
      for (const child of next) {
        if (!child.destroyed && !visited.has(child)) {
          visited.add(child);
          stack.push(child);
        }
      }
    }
    visited.clear();
  }

  /**
   * Queue the physics participants under `root` in `dirtyTransforms`, once per sync cycle for any actor whose
   * subtree a walk already covered (`walkedTransformRoots`; a parent cycle ends there too). An already walked
   * actor met again is queued itself but not descended into.
   */
  private markTransformDescendantsDirty(root: Actor): void {
    const walked = this.walkedTransformRoots;
    const world = this.world;
    if (!world || walked.has(root)) return;
    walked.add(root);
    const direct = world.getChildren(root.guid);
    if (!direct || direct.size === 0) return;
    const stack = this.walkStack;
    stack.length = 0;
    for (const child of direct) this.visitTransformChild(child, stack);
    while (stack.length > 0) {
      const current = stack.pop()!;
      if (this.participates(current)) this.dirtyTransforms.add(current);
      const next = world.getChildren(current.guid);
      if (next) for (const child of next) this.visitTransformChild(child, stack);
    }
  }

  private visitTransformChild(child: Actor, stack: Actor[]): void {
    if (child.destroyed) return;
    if (!this.walkedTransformRoots.has(child)) {
      this.walkedTransformRoots.add(child);
      stack.push(child);
    } else if (this.participates(child)) {
      this.dirtyTransforms.add(child);
    }
  }

  private trackDynamicMeshActor(actor: Actor): void {
    if (this.backend.kind !== "3d") return;
    for (const component of actor.components) {
      if (component.classId !== "DynamicRuntimeMeshComponent") continue;
      if (!component.destroyed && component.owner === actor && component.getVariable("enableCollision") === true) {
        const rev = dynamicRuntimeGeometry(component)?.collisionRevision;
        const existing = this.dynamicMeshRevisions.get(component);
        if (existing) {
          existing.actor = actor;
          existing.revision = rev;
        } else {
          this.dynamicMeshRevisions.set(component, { actor, revision: rev });
        }
      } else {
        this.dynamicMeshRevisions.delete(component);
      }
    }
  }

  private recordBodyMotion(actor: Actor, bodyId: string, motionType: MotionType): void {
    const actorId = actor.guid;
    if (motionType === "static") {
      this.simulatedBodyByActor.delete(actorId);
      this.dynamicBodyActors.delete(actorId);
      this.kinematicBodyActors.delete(actorId);
      this.kinematicTargets.delete(actorId);
    } else if (motionType === "dynamic") {
      this.simulatedBodyByActor.set(actorId, bodyId);
      this.dynamicBodyActors.add(actorId);
      this.kinematicBodyActors.delete(actorId);
      this.kinematicTargets.delete(actorId);
    } else {
      this.simulatedBodyByActor.set(actorId, bodyId);
      this.dynamicBodyActors.delete(actorId);
      this.kinematicBodyActors.set(actorId, actor);
    }
  }

  private readonly updatePassBodyPose = (actorId: string, pose: PhysicsTransform): void => {
    const cached = this.worldTransforms.get(actorId);
    if (!cached) return;
    cached.position.x = pose.position.x;
    cached.position.y = pose.position.y;
    cached.position.z = pose.position.z;
    cached.rotation.x = pose.rotation.x;
    cached.rotation.y = pose.rotation.y;
    cached.rotation.z = pose.rotation.z;
    cached.rotation.w = pose.rotation.w;
  };

  /**
   * The actors a pass walks to find bodies, in World order: those `actorsOf` names, else the World's actors that
   * own a physics component class. Parent walks and water keep `actors`, the whole World, since a chain may leave
   * the subset.
   */
  private candidateActors(): readonly Actor[] {
    if (!this.world) return this.actors;
    return this.actorsOf ? this.actorsOf(this.world) : physicsParticipantActors(this.world);
  }

  /**
   * The live actor holding `guid`: the World's own registry, which lists exactly the actors `World.getActors()`
   * does (a spawn or destroy updates both together). None before a world is bound.
   */
  private readonly findLiveActor = (guid: string): Actor | undefined => this.world?.findActor(guid);

  private readonly hasBodySource = (actor: Actor): boolean => this.classifier.classify(actor) !== false;

  /**
   * Current world poses of `actor` and its own ancestor chain only, with the
   * pre-step pass's lookup, cycle and shear rules. Call-time writes and
   * queries use this: the pre-step composition predates this tick's script
   * writes, physics readback and navigation moves. An actor shown at a display
   * blend composes from its true pose, so a script's write of its rotation or
   * scale leaves its body where the latest step put it.
   */
  private liveTransforms(actor: Actor): Map<string, Transform> {
    return physicsChainTransforms([actor], this.findLiveActor, this.backend.kind, this.interpolation && this.trueLocalTransform);
  }

  private readonly truePose: Transform = { position: new KeptVector(), rotation: new KeptRotation(), scale: new KeptVector(1, 1, 1) };

  /** The actor's local transform at its latest step's pose while display interpolation shows it at a blend. */
  private readonly trueLocalTransform = (actor: Actor): Transform | undefined => {
    const pose = this.truePose;
    if (!this.interpolation!.copyTruePose(actor, pose)) return undefined;
    pose.scale = actor.transform.scale;
    return pose;
  };

  /** An actor's pose in the last pre-step composition. */
  private readonly passWorldTransform = (actor: Actor): Transform =>
    this.worldTransforms.get(actor.guid) ?? actor.transform;

  private readonly passWorldScale = (actor: Actor): Vec3 => this.passWorldTransform(actor).scale;

  /**
   * `syncFromWorld`'s step for each classified source, made once and handed to `forEach`: a `for...of` over the
   * sources would make a pair array per actor every tick.
   */
  private readonly reconcileSource = (source: ActorComponent | null, actor: Actor): void => {
    // A hosted actor keeps a body of its own only for its trigger colliders.
    if (this.hosting.isHosted(actor.guid) && !hasTriggerCollider(actor)) return;
    this.liveActors.add(actor.guid);
    this.reconcileActor(actor, source, this.passWorldTransform);
    // After hosting settled, so a host reports the contacts of the children it hosts.
    if (this.bodyByActor.has(actor.guid)) this.refreshContactReporting(actor);
  };

  private syncConstraints(worldScale: (actor: Actor) => Vec3, settled = true): void {
    this.constraints.sync({
      settled,
      world: this.world,
      findActor: this.findLiveActor,
      worldScale,
      bodies: this.bodyByActor,
      bodyOwners: this.bodyOwnerByActor,
      eligible: this.actorFilter,
      hasBodySource: this.hasBodySource,
      // A hosted actor's joints attach where its shapes are: on its host's body.
      hosting: {
        hostOf: (actor) => this.hosting.hostOf(actor.guid),
        frame: (actor, host) => {
          const relative = this.hosting.relativeTransform(host, worldScale(host), actor);
          return relative && { ...relative, rotation: unitQuaternion(relative.rotation) };
        },
      },
    });
  }

  /**
   * Call-time joint reconciliation. Targets are found through a guid index of
   * the world and owners through the component owner index, and only connected
   * endpoints compose their own ancestor chains for anchor scale, instead of
   * every physics participant.
   */
  private syncLiveConstraints(): void {
    const resolved = new Map<string, Transform>();
    this.syncConstraints((actor) => {
      let transform = resolved.get(actor.guid);
      if (!transform) {
        for (const [guid, entry] of this.liveTransforms(actor)) resolved.set(guid, entry);
        transform = resolved.get(actor.guid)!;
      }
      return transform.scale;
    }, false);
  }

  private applyBodyPolicy(
    actorId: string,
    bodyId: string,
    component: ActorComponent | null,
    value: ReturnType<typeof parseRigidBodyProperties>,
    lockRotation = false,
  ): void {
    const applied = this.appliedBodyProperties.get(actorId);
    if (applied?.component === component && applied.value === value && applied.lockRotation === lockRotation) return;
    // Static and Dynamic follow the motion type; other tuning does not reach a channel.
    if (applied?.value.motionType !== value.motionType) this.invalidateChannels();
    // The lock is sent only when it changes (creation set the initial one).
    this.backend.updateBody(bodyId, lockRotation === (applied?.lockRotation ?? false) ? value : { ...value, lockRotation });
    this.appliedBodyProperties.set(actorId, { component, value, lockRotation });
    const owner = this.bodyOwnerByActor.get(actorId);
    if (owner) {
      this.recordBodyMotion(owner, bodyId, value.motionType);
      // No longer Kinematic, it is let go where the script last put it: no step takes it back or further.
      if (value.motionType !== "kinematic") {
        this.kinematicOrigins.delete(owner);
        this.kinematicGoals.delete(owner);
      }
    }
    this.staticPoses.delete(actorId);
  }

  /**
   * Static bodies follow their actor one way: readback never writes them, so
   * an unchanged composed pose stays bit-identical and is never re-teleported.
   * A pose moved by the actor or any ancestor is teleported once per change.
   */
  private syncStaticPose(actor: Actor, bodyId: string, world: Transform): void {
    if (this.standsAt(actor.guid, world)) return;
    this.backend.teleportBody(bodyId, physicsPose(world));
    this.noteStaticStart(actor.guid);
    this.staticPoses.set(actor.guid, this.poseScratch.slice());
  }

  /** Whether a static body was last placed at `world`, whose descriptor `poseScratch` then holds. */
  private standsAt(actorId: string, world: Transform): boolean {
    // Same layout as `physicsPoseDescriptor`, which creation stores.
    const descriptor = this.poseScratch;
    descriptor[0] = world.position.x;
    descriptor[1] = world.position.y;
    descriptor[2] = world.position.z;
    descriptor[3] = world.rotation.x;
    descriptor[4] = world.rotation.y;
    descriptor[5] = world.rotation.z;
    descriptor[6] = world.rotation.w;
    return sameDescriptor(this.staticPoses.get(actorId), descriptor);
  }

  /**
   * Sends a kinematic target when the actor moved or is completing its 1-tick settle
   * (zeroing Havok's internal kinematic velocity), then skips stationary ticks. One too far to reach is put there.
   */
  private syncKinematicTarget(actorId: string, bodyId: string, world: Transform): void {
    const p = world.position;
    const r = world.rotation;
    const prev = this.kinematicTargets.get(actorId);
    const pose = physicsPoseInto(world, this.targetScratch);
    if (
      prev &&
      Object.is(prev.px, p.x) && Object.is(prev.py, p.y) && Object.is(prev.pz, p.z) &&
      Object.is(prev.rx, r.x) && Object.is(prev.ry, r.y) && Object.is(prev.rz, r.z) && Object.is(prev.rw, r.w)
    ) {
      if (prev.settleTicks <= 0) return;
      prev.settleTicks--;
      this.backend.setBodyTargetTransform(bodyId, pose);
      return;
    } else if (this.putBodies.has(actorId) || (this.backend.readBodyTransform(bodyId, this.standingScratch) && this.outrunsStep(this.standingScratch, pose))) {
      this.placeKinematic(bodyId, pose);
      this.recordKinematicTargetWritten(actorId, pose);
      return;
    } else if (prev) {
      prev.px = p.x; prev.py = p.y; prev.pz = p.z;
      prev.rx = r.x; prev.ry = r.y; prev.rz = r.z; prev.rw = r.w;
      prev.settleTicks = 1;
    } else {
      this.kinematicTargets.set(actorId, {
        px: p.x, py: p.y, pz: p.z, rx: r.x, ry: r.y, rz: r.z, rw: r.w, settleTicks: 1,
      });
    }
    const sent = (this.sentBodies[this.sentCount++] ??= new SentBody());
    sent.actorId = actorId;
    sent.bodyId = bodyId;
    sent.standing.copy(this.standingScratch);
    this.backend.setBodyTargetTransform(bodyId, pose);
  }

  private recordKinematicTargetWritten(actorId: string, pose: PhysicsTransform): void {
    const p = pose.position;
    const r = pose.rotation;
    const prev = this.kinematicTargets.get(actorId);
    if (prev) {
      const moved =
        !Object.is(prev.px, p.x) || !Object.is(prev.py, p.y) || !Object.is(prev.pz, p.z) ||
        !Object.is(prev.rx, r.x) || !Object.is(prev.ry, r.y) || !Object.is(prev.rz, r.z) || !Object.is(prev.rw, r.w);
      prev.px = p.x; prev.py = p.y; prev.pz = p.z;
      prev.rx = r.x; prev.ry = r.y; prev.rz = r.z; prev.rw = r.w;
      prev.settleTicks = moved ? 1 : Math.max(0, prev.settleTicks - 1);
    } else {
      this.kinematicTargets.set(actorId, {
        px: p.x, py: p.y, pz: p.z, rx: r.x, ry: r.y, rz: r.z, rw: r.w, settleTicks: 1,
      });
    }
  }

  private retireActor(actorId: string): void {
    this.invalidateChannels();
    const bodyId = this.bodyByActor.get(actorId);
    if (bodyId) {
      this.constraints.retireBody(bodyId);
      this.backend.destroyBody(bodyId);
    }
    this.bodyByActor.delete(actorId);
    this.simulatedBodyByActor.delete(actorId);
    this.dynamicBodyActors.delete(actorId);
    this.forcedReadback.delete(actorId);
    this.kinematicBodyActors.delete(actorId);
    this.kinematicTargets.delete(actorId);
    const owner = this.bodyOwnerByActor.get(actorId);
    this.bodyOwnerByActor.delete(actorId);
    this.contactReporting.delete(actorId);
    this.staticPoses.delete(actorId);
    this.publishedScales.delete(actorId);
    this.appliedBodyProperties.delete(actorId);
    this.characterByActor.delete(actorId);
    this.scriptedCharacters.delete(actorId);
    this.movementControllerDescriptors.delete(actorId);
    this.colliders.forgetActor(actorId, owner);
  }

  /**
   * One fixed step. `time` is the water time the step evaluates water and buoyancy at (the runtime's physics water
   * clock); a world without water ignores it. `beforeStep` runs after this step's composition and before simulation. A
   * hook may run scripts that change poses, parents or physics membership, so
   * readback then recomposes and revalidates the whole world. Only a hook that
   * returns `false` promises it ran no scripts and moved only its own bodies
   * (Movement motors), which keeps the chain-only readback. While the backend is `idle` (no body of any user,
   * ragdoll bones included, and none created or destroyed since its last step) water, the native step and readback
   * are skipped: they would change nothing.
   */
  step(dt: number, world: World, time = 0, gravity = STANDARD_GRAVITY, beforeStep?: () => unknown): void {
    this.stepSeconds = dt;
    this.moveKinematics();
    if (this.kinematicGoals.size > 0) this.shareKinematicMoves();
    this.syncFromWorld(world);
    if (this.putBodies.size > 0) this.putBodies.clear();
    if (this.stepsLeft > 0) this.stepsLeft--;
    const recompose = beforeStep !== undefined && beforeStep() !== false;
    if (this.stepsLeft === 0 && this.staticStarts.size > 0) this.staticStarts.clear();
    this.flushPlacements();
    this.launchKinematics();
    if (this.backend.idle) {
      if (this.forcedReadback.size) this.forcedReadback.clear();
      return;
    }
    if (this.backend.kind === "3d") {
      this.water.update(this.actors, time);
      const floating = this.water.hasBodies ? this.buoyantActors(world) : undefined;
      if (floating?.size) {
        // Iterate only buoyant actors (`WaterBuoyancyComponent` owners) rather than every static body.
        for (const actor of floating) {
          const actorId = actor.guid;
          if (this.bodyOwnerByActor.get(actorId) !== actor) continue;
          const bodyId = this.bodyByActor.get(actorId);
          if (!bodyId) continue;
          const tuning = this.appliedBodyProperties.get(actorId)?.value;
          if (tuning?.motionType === "dynamic")
            this.water.applyBuoyancy(actor, bodyId, this.backend, tuning.mass, gravity, tuning.gravityScale, dt);
        }
      }
    }
    this.backend.step(dt);
    try {
      this.readback.readBack(recompose);
      // A write before the next step is told from what physics, in single precision and in a 2D world without a yaw, made of it.
      for (const actor of this.kinematicGoals) this.kinematicGoals.get(actor)!.at.copy(actor.transform);
    } finally {
      if (this.forcedReadback.size) this.forcedReadback.clear();
    }
  }

  /** The World's actors owning a Water Buoyancy component, as a set rebuilt only when that owner list changes. */
  private buoyantActors(world: World): ReadonlySet<Actor> {
    const owners = componentOwners(world, "WaterBuoyancyComponent");
    if (owners !== this.buoyantOwners) {
      this.buoyantOwners = owners;
      this.buoyantOwnerSet = new Set(owners);
    }
    return this.buoyantOwnerSet;
  }

  /** The bodies, hosting, motion types or ragdolls behind the channels' ignore lists changed. */
  private invalidateChannels(): void {
    this.channels.invalidate();
  }

  /** How many times a channel's ignore list was built, so a test can tell a reused list from a rebuilt one. */
  get channelListBuilds(): number {
    return this.channels.builds;
  }

  lineTrace(start: Vec3, end: Vec3, options?: LineTraceOptions & { channel?: string }) {
    this.flushPlacements();
    return this.backend.lineTrace(start, end, this.channels.options(options));
  }

  sphereOverlap(center: Vec3, radius: number, options?: LineTraceOptions & { channel?: string }) {
    this.flushPlacements();
    return this.backend.sphereOverlap(center, radius, this.channels.options(options));
  }

  shapeSweep(
    shape: Parameters<PhysicsBackend["shapeSweep"]>[0],
    start: PhysicsTransform,
    end: PhysicsTransform,
    options?: LineTraceOptions & { channel?: string },
  ) {
    this.flushPlacements();
    return this.backend.shapeSweep(shape, start, end, this.channels.options(options));
  }

  addImpulse(actorId: string, impulse: Vec3, strength?: number): void {
    this.flushPlacements();
    const bodyId = this.bodyByActor.get(actorId);
    // Dropped like an impulse at a point, so a non-finite input cannot corrupt the body's velocity and pose.
    // A 2D impulse may omit z.
    const vector = { x: impulse?.x, y: impulse?.y, z: impulse?.z ?? 0 };
    if (!bodyId || ![vector.x, vector.y, vector.z, strength ?? 1].every(Number.isFinite)) return;
    this.backend.addImpulse(bodyId, vector as Vec3, strength);
  }

  /**
   * Set Actor Enable Collision: while off, the actor's shapes (on its own body or hosted on an ancestor's) block and
   * overlap nothing and no query finds them; its body keeps simulating. Republished at once.
   */
  setActorCollisionEnabled(actor: Actor, enabled: boolean): void {
    this.flushPlacements();
    if (enabled ? !this.collisionOff.delete(actor.guid) : this.collisionOff.has(actor.guid)) return;
    if (!enabled) this.collisionOff.add(actor.guid);
    this.invalidateChannels();
    this.dirtyProperties.add(actor);
    const host = this.hosting.hostOf(actor.guid);
    for (const owner of host ? [actor, host] : [actor]) {
      this.colliders.invalidate(owner.guid);
      if (owner.destroyed || this.findLiveActor(owner.guid) !== owner) continue;
      if (owner === host) this.applyHostColliders(host);
      else if (this.bodyOwnerByActor.get(owner.guid) === owner && this.bodyByActor.has(owner.guid))
        this.applyActorColliders(owner, this.bodyByActor.get(owner.guid)!, this.liveTransforms(owner).get(owner.guid)!);
    }
    // Its Physics and Light shapes stop or start casting, body or not.
    this.collidersPublished?.(actor);
  }

  /** False while a script has switched the actor's collision off. */
  isActorCollisionEnabled(actor: Actor): boolean {
    return !this.collisionOff.has(actor.guid);
  }

  /** World-space velocity at the actor's body's center of mass (angular in radians/second); null without a body. */
  actorBodyVelocity(actorId: string) {
    this.flushPlacements();
    const bodyId = this.bodyByActor.get(actorId);
    return bodyId ? this.backend.getBodyVelocity(bodyId) : null;
  }

  /** Replace a dynamic body's world angular velocity, in radians/second. */
  setActorAngularVelocity(actorId: string, velocity: Vec3): void {
    this.flushPlacements();
    const bodyId = this.bodyByActor.get(actorId);
    if (bodyId && [velocity.x, velocity.y, velocity.z].every(Number.isFinite)) this.backend.setBodyAngularVelocity(bodyId, velocity);
  }

  /** A world impulse at a world point; dropped unless every component is finite. */
  addImpulseAtPoint(actorId: string, impulse: Vec3, point: Vec3): void {
    this.flushPlacements();
    const bodyId = this.bodyByActor.get(actorId);
    if (!bodyId || ![impulse.x, impulse.y, impulse.z, point.x, point.y, point.z].every(Number.isFinite)) return;
    this.backend.addImpulseAtPoint(bodyId, impulse, point);
  }

  /** Steering updates velocity through physics without replacing its pose. */
  setActorLinearVelocity(actorId: string, velocity: Partial<Vec3>): void {
    this.flushPlacements();
    const bodyId = this.bodyByActor.get(actorId);
    if (bodyId) this.backend.setBodyLinearVelocity(bodyId, velocity);
  }

  /**
   * Explicit authored pose writes are visible to the next synchronous query: at once, or for a body that only moves
   * (`deferPlacement`) when something first asks the backend.
   * Scripts and inspector writes may run before the next fixed tick and can
   * also change a parent, so the pose is resolved now, from the actor's own
   * ancestor chain only. An actor that neither owns nor can create a body
   * (a light, camera or prop without collision) returns before any composition.
   *
   * With `options` the actor is put there: a Teleport, a layout, a loaded save. Without them it is moved there, and the
   * next step carries a kinematic body the way, pushing what is in it (`moveKinematics`), unless that outruns the step.
   *
   * Returns false when that left the actor's body where it stood, turned or not.
   */
  teleportActor(actor: Actor, world: World, options?: TeleportOptions): boolean {
    // Even a body-less write moves its descendants, including Movement actors.
    this.passStale = true;
    if (actor.destroyed || !this.actorFilter(actor)) return true;
    this.bindWorld(world);
    if (world.findActor(actor.guid) !== actor) return true;
    const jump = options !== undefined;
    const move = this.kinematicGoals.get(actor);
    if (jump) {
      this.kinematicGoals.delete(actor);
      this.putAttached(actor, world);
    } else if (move) this.rewriteMove(actor, move);
    if (options?.velocity !== "reset" && this.deferPlacement(actor, jump)) return true;
    // Most of what a script or a tween moves has no part in physics: nothing to host, make or place.
    if (!this.bodyOwnerByActor.has(actor.guid) && !this.participates(actor)) return true;
    this.flushPlacements();
    if (
      this.bodyOwnerByActor.has(actor.guid) &&
      this.bodyOwnerByActor.get(actor.guid) !== actor
    )
      this.retireActor(actor.guid);
    // A hosted actor's write moves its shapes on its host's compound.
    const host = this.refreshLiveHost(actor, this.suppressedActors.has(actor) ? false : this.classifier.classify(actor));
    if (host && this.applyHostedActor(actor, host)) return true;
    let transforms: Map<string, Transform> | undefined;
    const current = (target: Actor) =>
      (transforms ??= this.liveTransforms(target)).get(target.guid)!;
    if (!this.bodyByActor.has(actor.guid)) this.createForActor(actor, current);
    const bodyId = this.bodyByActor.get(actor.guid);
    if (!bodyId) return true;
    const pose = current(actor);
    this.applyActorColliders(actor, bodyId, pose);
    // A static body has no velocity to preserve or reset. Rewriting its
    // unchanged pose would only refresh native membership and trigger pairs.
    if (this.isStaticBody(actor.guid)) {
      this.syncStaticPose(actor, bodyId, pose);
      return true;
    }
    const { position: p } = pose, { position: from } = this.standingScratch;
    const elsewhere = !this.backend.readBodyTransform(bodyId, this.standingScratch) ||
      Math.hypot(p.x - from.x, p.y - from.y, this.backend.kind === "2d" ? 0 : p.z - from.z) > TELEPORT_EPS;
    this.noteKinematicOrigin(actor, bodyId, jump);
    if (this.backend.standAhead && this.kinematicOrigins.has(actor)) {
      const transform = physicsPose(pose);
      this.backend.standAhead([{ bodyId, transform }]);
      this.recordKinematicTargetWritten(actor.guid, transform);
      return elsewhere;
    }
    this.backend.teleportBody(bodyId, physicsPose(pose), options);
    // A kinematic body (including Movement) may hold this tick's pre-step
    // target, which the next step would otherwise move it back to.
    if (this.appliedBodyProperties.get(actor.guid)?.value.motionType === "kinematic") {
      const target = physicsPose(pose);
      this.backend.setBodyTargetTransform(bodyId, target);
      this.recordKinematicTargetWritten(actor.guid, target);
    }
    return elsewhere;
  }

  /** `actor` is put at a new place: the Kinematic bodies attached to it, at any depth, are not swept there either. */
  private putAttached(actor: Actor, world: World): void {
    if (this.kinematicBodyActors.size === 0) return;
    for (const child of world.getChildren(actor.guid) ?? []) {
      if (this.kinematicBodyActors.get(child.guid) === child && !this.characterByActor.has(child.guid)) {
        this.putBodies.add(child.guid);
        this.kinematicGoals.delete(child);
      }
      this.putAttached(child, world);
    }
  }

  /**
   * The middle of the actor's collision in its own axes at its world `scale` (its origin without any): Movement's
   * capsule, else its Colliders, without one that is left out of this world.
   */
  actorMiddle(actor: Actor, scale: Vec3 = actor.transform.scale): Vec3 {
    const drive = this.classifier.movementDrive(actor);
    if (drive && !drive.dynamic) return this.colliders.movementCapsule(actor, drive.component, scale).center;
    let count = 0, x = 0, y = 0, z = 0;
    for (const component of actor.components) {
      if (component.classId !== "ColliderComponent" || component.destroyed || component.getVariable("isTrigger") === true ||
        otherWorldShape(component.getVariable("shape"), this.backend.kind)) continue;
      const { position } = componentActorTransform(component);
      count++; x += position.x; y += position.y; z += position.z;
    }
    return count ? { x: x / count * scale.x, y: y / count * scale.y, z: z / count * scale.z } : { x: 0, y: 0, z: 0 };
  }

  /** The motion type of the actor's own body here (Static for a body made of colliders alone); null without one. */
  bodyMotionType(actorId: string): MotionType | null {
    return this.bodyByActor.has(actorId) ? this.appliedBodyProperties.get(actorId)?.value.motionType ?? null : null;
  }

  private isStaticBody(actorId: string): boolean {
    return this.appliedBodyProperties.get(actorId)?.value.motionType === "static";
  }

  /** Apply mid-Play RigidBody / Collider inspector knobs to the live backend. */
  applyComponent(component: ActorComponent): void {
    this.flushPlacements();
    const owner = component.owner;
    if (!owner || owner.destroyed || component.destroyed) return;
    if (!owner.components.includes(component) || !this.actorFilter(owner)) return;
    // A hosted actor's collision lives on its host's compound. Changes to its
    // motion type, or a collider becoming a trigger, re-host at the next step.
    const host = this.hosting.hostOf(owner.guid);
    if (host && COLLIDER_REFRESH_CLASSES.has(component.classId) && this.findLiveActor(owner.guid) === owner)
      this.applyHostColliders(host, this.liveTransforms(owner));
    if (this.bodyOwnerByActor.get(owner.guid) !== owner) return;
    if (component.classId === "PhysicsConstraintComponent") {
      this.syncLiveConstraints();
      return;
    }
    const bodyId = this.bodyByActor.get(owner.guid);
    if (!bodyId) return;
    if (component.classId === "RigidBodyComponent") {
      const drive = this.classifier.movementDrive(owner);
      // Movement's kinematic capsule ignores these knobs; the next step reconciles a changed Motion Type.
      if (drive && !drive.dynamic) return;
      const props = this.classifier.rigidProps(component);
      this.applyBodyPolicy(owner.guid, bodyId, component, props, drive?.dynamic === true);
      return;
    }
    if (COLLIDER_REFRESH_CLASSES.has(component.classId) || component.classId === "MovementComponent") {
      // Collider scale and Movement capsule tilt follow the owner's current chain.
      this.applyActorColliders(owner, bodyId, this.liveTransforms(owner).get(owner.guid)!);
    }
  }

  /**
   * Lazy character controller keyed by actor guid. Applies the resolved
   * transform to the actor immediately so the next kinematic sync keeps it.
   * The solve starts from the actor's composed pose at call time, as Movement's
   * does, and converts back against the parent's pose at call time: scripts,
   * readback and navigation may have moved either since the last pre-step pass.
   * In 3D the actor moves as `collider`, a solid capsule Collider of its own, else as the only one it has, else as the
   * default capsule about its origin; in 2D as the body's own shape.
   */
  moveCharacter(
    actor: Actor,
    translation: Vec3,
    dt: number,
    offset?: number,
    collider: ActorComponent | null = null,
  ): void {
    this.passStale = true;
    this.flushPlacements();
    if (actor.destroyed || !this.actorFilter(actor)) return;
    const owner = this.bodyOwnerByActor.get(actor.guid);
    if (owner && owner !== actor) return;
    let transforms: Map<string, Transform> | undefined;
    const current = () => (transforms ??= this.liveTransforms(actor));
    if (!this.bodyByActor.has(actor.guid)) {
      this.createForActor(actor, (target) => current().get(target.guid)!);
    }
    const bodyId = this.bodyByActor.get(actor.guid);
    if (!bodyId) return;
    // Movement's controller, where the actor has one, stays Movement's.
    const scripted = this.scriptedCharacters.get(actor.guid);
    if (scripted || !this.characterByActor.has(actor.guid)) {
      const shape = this.backend.kind === "3d" ? this.characterShape(actor, collider, current().get(actor.guid)!.scale) : null, { taken = null, capsule = null } = shape ?? {};
      if (!scripted || (scripted.shape !== shape && !sameDescriptor(scripted.shape?.descriptor, shape?.descriptor ?? []))) {
        const skin = scripted?.skin ?? (offset != null && offset > 0 ? offset : CHARACTER_SKIN);
        this.backend.createCharacterController({
          id: actor.guid,
          bodyId,
          offset: skin,
          groundSnapDistance: CHARACTER_GROUND_SNAP,
          ...(taken && capsule ? { ...capsule, filterColliderId: componentColliderPhysicsId(actor.guid, taken.guid) } : {}),
        });
        this.scriptedCharacters.set(actor.guid, { skin, shape });
        this.characterByActor.set(actor.guid, actor.guid);
      }
    }
    const startPose = physicsPose(current().get(actor.guid)!);
    const moved = this.solveCharacterMove(actor, translation, dt, startPose);
    if (!moved) return;
    // The controller also moves a static body natively: republish it next sync.
    this.staticPoses.delete(actor.guid);
    const localTransform = actorLocalPhysicsTransform(
      moved,
      actor,
      current(),
    );
    actor.transform.position.x = localTransform.position.x;
    actor.transform.position.y = localTransform.position.y;
    actor.transform.position.z = localTransform.position.z;
    actor.transform.rotation.x = localTransform.rotation.x;
    actor.transform.rotation.y = localTransform.rotation.y;
    actor.transform.rotation.z = localTransform.rotation.z;
    actor.transform.rotation.w = localTransform.rotation.w;
    actor.notePhysicsPose();
  }

  /** Whether Move Character can move `actor` as `collider`: in 3D a solid capsule of its own. In 2D its body's shape moves anyway. */
  movesAsCollider(actor: Actor, collider: ActorComponent): boolean {
    return this.backend.kind === "2d" || this.characterShape(actor, collider, this.characterShapes.get(actor)?.scale ?? actor.transform.scale).capsules.includes(collider);
  }

  /** What Move Character moves `actor`, of world scale `scale`, as in 3D, with `named` on its Collider pin. */
  private characterShape(actor: Actor, named: ActorComponent | null, scale: Vec3): CharacterShape {
    const known = this.characterShapes.get(actor), sameScale = known && known.scale.x === scale.x && known.scale.y === scale.y && known.scale.z === scale.z;
    if (known && sameScale && known.named === named) return known;
    const capsules = known?.capsules ?? this.colliders.capsuleColliders(actor);
    const taken = named && capsules.includes(named) ? named : capsules.length === 1 ? capsules[0]! : null;
    const capsule = taken && this.colliders.colliderCapsule(taken, scale);
    const shape = { named, scale: { ...scale }, capsules, taken, capsule,
      descriptor: taken && capsule ? [taken.guid, capsule.radius, capsule.height, capsule.center.x, capsule.center.y, capsule.center.z] : [] };
    this.characterShapes.set(actor, shape);
    return shape;
  }

  /** The backend's character solve from `startPose`, whose depth (an actor's Z-Order) a 2D world's result keeps. */
  private solveCharacterMove(actor: Actor, translation: Vec3, dt: number, startPose: PhysicsTransform, ride?: CharacterRide | null): CharacterMovementResult | null {
    const moved = this.backend.moveCharacter(actor.guid, translation, dt, startPose, ride);
    if (moved && this.backend.kind === "2d") moved.position.z = startPose.position.z;
    return moved;
  }

  /**
   * Move the component-owned upright capsule; all returned values are world-space. `free`: free movement (no
   * gravity), whose controller slides along every surface and never snaps to ground.
   */
  moveMovement(
    actor: Actor,
    translation: Vec3,
    dt: number,
    props: MovementProperties,
    free = false,
    riding: BaseMotion | null = null,
    baseBody = "",
  ): { position: Vec3; velocity: Vec3; grounded: boolean; climb: number; lift: number; supportBody: string | null; rideHeld: boolean } | null {
    if (actor.destroyed || !this.actorFilter(actor) || this.suppressedActors.has(actor) || !Number.isFinite(dt) || dt <= 0) return null;
    const drive = this.classifier.movementDrive(actor);
    if (drive?.dynamic !== false) return null;
    this.flushPlacements();
    const owner = this.bodyOwnerByActor.get(actor.guid);
    if (owner && owner !== actor) return null;
    // Motors run as `step`'s hook after its pre-step composition and reuse that
    // pass. Once a transition event's script has written a pose through
    // `teleportActor` or `moveCharacter`, later motors resolve their own chain
    // instead, so the write is neither undone nor applied under a stale parent.
    let live: Map<string, Transform> | undefined;
    const transforms = (): ActorTransformMap =>
      this.passStale ? (live ??= this.liveTransforms(actor)) : this.worldTransforms;
    const world = (target: Actor): Transform => transforms().get(target.guid) ?? target.transform;
    if (!this.bodyByActor.has(actor.guid)) this.createForActor(actor, world);
    const bodyId = this.bodyByActor.get(actor.guid);
    if (!bodyId) return null;
    const { radius, height, center } = this.colliders.movementCapsule(actor, drive.component, world(actor).scale);
    const descriptor = [radius, height, center.x, center.y, center.z, props.maxSlopeAngle, props.groundSnapDistance, free];
    if (!sameDescriptor(this.movementControllerDescriptors.get(actor.guid), descriptor)) {
      this.backend.createCharacterController({
        id: actor.guid, bodyId, offset: Math.min(CHARACTER_SKIN, radius * 0.1),
        radius, height, center: { ...center },
        maxSlopeAngle: props.maxSlopeAngle, groundSnapDistance: free ? 0 : props.groundSnapDistance, free,
      });
      this.characterByActor.set(actor.guid, actor.guid);
      this.scriptedCharacters.delete(actor.guid);
      this.movementControllerDescriptors.set(actor.guid, descriptor);
    }
    // Parent transforms are authored repositioning, separate from the motor's
    // displacement and velocity. Native kinematic targets have not stepped yet.
    // The backend keeps the authored facing and replaces the pre-movement
    // target captured at the start of this physics tick.
    const startPose = physicsPose(world(actor));
    if (riding !== null && riding.yaw !== 0 && props.turnWithBase) turnAbout(startPose.rotation, riding.yaw);
    const ride = riding && this.rideScratch;
    if (ride) {
      const { way, ahead, goesAhead } = riding!;
      ride.x = way.x; ride.y = way.y; ride.z = way.z;
      ride.bodyId = baseBody;
      ride.ahead = goesAhead ? ahead : null;
    }
    const moved = this.solveCharacterMove(actor, translation, dt, startPose, ride);
    if (!moved) return null;
    this.recordKinematicTargetWritten(actor.guid, moved);
    const cachedWorld = this.worldTransforms.get(actor.guid);
    if (cachedWorld) {
      cachedWorld.position.x = moved.position.x;
      cachedWorld.position.y = moved.position.y;
      cachedWorld.position.z = moved.position.z;
      cachedWorld.rotation.x = moved.rotation.x;
      cachedWorld.rotation.y = moved.rotation.y;
      cachedWorld.rotation.z = moved.rotation.z;
      cachedWorld.rotation.w = moved.rotation.w;
    }
    const local = actorLocalPhysicsTransform(moved, actor, transforms());
    // A motor's move is physics' write: it does not re-dirty the actor's own body, and it is blended for display.
    this.interpolation?.track(actor);
    this.interpolation?.ride?.(actor, null);
    actor.writeTransformPoseFromPhysics(local.position, local.rotation);
    return { position: moved.position, velocity: moved.velocity, grounded: moved.grounded, climb: moved.climb, lift: moved.lift, supportBody: moved.supportBody, rideHeld: moved.rideHeld };
  }

  /**
   * Where the body that a Movement actor stands on has gone since its last step, and its actor's feet with it, in
   * `out`: false for one that stayed, which a static one shows at a glance, and "left" for one that is gone or was put
   * elsewhere, which carries nothing there. A Kinematic one is where this step takes it (`lookAhead`), a Dynamic one
   * where the last left it.
   */
  baseMotion(actor: Actor, base: MovementBase, dt: number, out: BaseMotion): boolean | "left" {
    const { actorId, bodyId } = base;
    if (this.bodyByActor.get(actorId) !== bodyId) return "left";
    if (this.isStaticBody(actorId) && this.staticPoses.get(actorId) === base.placed) return false;
    const pose = this.baseScratch;
    if (!this.backend.readBodyTransform(bodyId, pose)) return "left";
    this.noteStep(base);
    const dynamic = this.dynamicBodyActors.has(actorId);
    if (!dynamic && !base.hasPut && atRest(base.pose, pose) && !base.sweep.moves) return false;
    if (this.outrunsStep(base.pose, pose)) return "left";
    // What it stands on holds its feet. A turn turns it about them.
    const world = this.passStale ? this.liveTransforms(actor).get(actor.guid) : this.worldTransforms.get(actor.guid);
    const now = world ?? actor.transform, { height, center } = this.colliders.movementCapsule(actor, base.motor, now.scale);
    const local = actor.transform.position, { putLocal: put, feet } = base;
    const taken = base.hasPut && Math.hypot(local.x - put.x, local.y - put.y, local.z - put.z) < PUT_SLOP;
    const { position, rotation } = taken ? base.putWorld : now, flat = this.backend.kind === "2d";
    rotateVectorRawInto(rotation, center.x, center.y, center.z, feet);
    feet.x += position.x; feet.y += position.y - height / 2; feet.z += position.z;
    out.clear();
    out.yaw = addWay(base.pose, pose, feet, flat, out.way);
    const velocity = dynamic ? this.backend.getBodyVelocity(bodyId) : null;
    if (velocity) {
      // A Dynamic body is on its way through this step, which the actor goes along with: it would be in that way else.
      const next = this.nextScratch.copy(pose), { way, ahead } = out;
      goOn(next, velocity, dt);
      feet.x += way.x; feet.y += way.y; feet.z += way.z;
      ahead.x = ahead.y = ahead.z = 0;
      out.yaw += addWay(pose, next, feet, flat, ahead);
      out.goesAhead = true;
      feet.x -= way.x; feet.y -= way.y; feet.z -= way.z;
    }
    if (taken) {
      // Its parent has taken it along already.
      const by = this.wayScratch;
      by.x = by.y = by.z = 0;
      out.yaw -= addWay(base.putWorld, now, base.putWorld.position, flat, by);
      out.way.x -= by.x; out.way.y -= by.y; out.way.z -= by.z;
    }
    const { way, ahead } = out;
    return way.x !== 0 || way.y !== 0 || way.z !== 0 || out.yaw !== 0 || (out.goesAhead && (ahead.x !== 0 || ahead.y !== 0 || ahead.z !== 0));
  }

  /**
   * How fast the base goes where the actor stands on it, in units a second of game time: what the actor keeps of it. By
   * the way of a whole frame for one that is moved once a frame, else by `motion`, the way of this step.
   */
  baseSpeed(base: MovementBase, motion: BaseMotion, dt: number, out: Vec3): void {
    if (base.sweep.known) { base.sweep.speedAt(base.feet, this.backend.kind === "2d", out); return; }
    const way = motion.goesAhead ? motion.ahead : motion.way;
    out.x = way.x / dt; out.y = way.y / dt; out.z = way.z / dt;
  }

  /** A frame of `dt` seconds of game time begins: its scripts have moved what they move (`BaseSweep.frame`). */
  noteFrame(base: MovementBase, dt: number): void {
    const { mover } = base;
    if (mover === null || mover.destroyed || !(dt > 0)) return;
    const pose = this.moverPose(base, mover);
    base.sweep.frame(pose, dt);
  }

  /** That frame is over, with every script of it (`BaseSweep.frameEnd`). */
  noteFrameEnd(base: MovementBase, dt: number): void {
    const { mover } = base;
    if (mover === null || mover.destroyed || !(dt > 0)) return;
    base.sweep.frameEnd(this.moverPose(base, mover), dt);
  }

  /** `seconds` of game time pass in a frame, with steps or without. */
  passTime(seconds: number): void { this.passed += seconds; }

  private noteStaticStart(actorId: string): void {
    const at = this.staticPoses.get(actorId);
    if (at && !this.staticStarts.has(actorId)) this.staticStarts.set(actorId, at);
  }

  /** In a frame's last step a body that its scripts moved is where they put it, and one that Event Physics Tick moves is not. */
  private noteStep(base: MovementBase): void {
    const { mover } = base;
    if (mover === null || mover.destroyed || this.stepsLeft > 0) return;
    const pose = this.moverPose(base, mover);
    if (pose !== null) base.sweep.step(pose);
  }

  /** Where a script has the base's actor in the world; null for one that has not been written since this was asked. */
  private moverPose(base: MovementBase, mover: Actor): PhysicsTransform | null {
    if (actorParentGuid(mover) !== null) return actorChainWorldTransform(mover, this.findLiveActor);
    if (mover.transformRevision === base.seen) return null;
    base.seen = mover.transformRevision;
    return mover.transform;
  }

  /** Whether only scripts, tweens and the like move `actor`: nothing that physics or a motor moves, nor what hangs from it. */
  private movedByFrames(actor: Actor | undefined): boolean {
    for (let at = actor, depth = 0; at; at = this.parentOf(at)) {
      if (this.dynamicBodyActors.has(at.guid) || this.classifier.movementDrive(at) || ++depth > MAX_CHAIN) return false;
    }
    return actor !== undefined;
  }

  /**
   * Notes in `base` that the actor stands on `bodyId` as of this step; false when that is gone. A base it stood on
   * `before` too goes on. One that is `held` back by something else is not drawn on it.
   */
  movementBase(actor: Actor, bodyId: string, base: MovementBase, before: boolean, moves: boolean, turns: boolean, held: boolean, dt: number): boolean {
    if (!this.standOn(bodyId, base, before)) return false;
    const child = actorParentGuid(actor) !== null;
    if (this.dynamicBodyActors.has(base.actorId)) {
      const velocity = this.backend.getBodyVelocity(bodyId);
      if (velocity) goOn(base.pose, velocity, dt);
    } else if (!held && !child && base.hasBefore && (moves || base.placed === null)) this.showOn(actor, base, turns);
    if (!child) return true;
    const { putLocal: put } = base, { position: at } = actor.transform;
    put.x = at.x; put.y = at.y; put.z = at.z;
    base.putWorld.copy(this.worldTransforms.get(actor.guid) ?? actor.transform);
    base.hasPut = true;
    return true;
  }

  /**
   * How the ground under a steered Rigid Body goes through the coming step at `at`, where that stands on it, in `out`,
   * and notes in `base` what to remember of it: false for ground that stays, "left" for none to remember. The body is
   * steered before `lookAhead`, so a Kinematic one still stands where the last step left it.
   */
  groundMotion(bodyId: string, at: Vec3, base: MovementBase, before: boolean, dt: number, out: BaseMotion): boolean | "left" {
    const actorId = bodyId.slice(BODY_ID.length), flat = this.backend.kind === "2d", same = before && base.bodyId === bodyId, { feet } = base;
    if (same && base.placed !== null && this.isStaticBody(actorId) && this.staticPoses.get(actorId) === base.placed) return false;
    const pose = this.baseScratch, next = this.nextScratch;
    if (!this.backend.readBodyTransform(bodyId, pose)) return "left";
    out.clear();
    feet.x = at.x; feet.y = at.y; feet.z = at.z;
    if (this.isStaticBody(actorId)) {
      if (!same) return this.standOn(bodyId, base, false) ? false : "left";
      this.noteStep(base);
      const gone = this.outrunsStep(base.pose, pose);
      if (!gone) out.yaw = addWay(base.pose, pose, at, flat, out.way);
      base.placed = this.staticPoses.get(actorId) ?? null;
      base.pose.copy(pose);
      return !gone;
    }
    if (!same) this.standOn(bodyId, base, false);
    this.noteStep(base);
    if (this.dynamicBodyActors.has(actorId)) {
      const velocity = this.backend.getBodyVelocity(bodyId);
      if (!velocity) return false;
      goOn(next.copy(pose), velocity, dt);
    } else {
      const to = this.kinematicTargets.get(actorId);
      if (!to) return false;
      const { position: p, rotation: r } = next;
      p.x = to.px; p.y = to.py; p.z = to.pz;
      r.x = to.rx; r.y = to.ry; r.z = to.rz; r.w = to.rw;
      if (this.outrunsStep(pose, next)) return "left";
    }
    if (atRest(pose, next) && !base.sweep.moves) return false;
    out.yaw = addWay(pose, next, at, flat, out.way);
    return true;
  }

  /** The actor jumps: its next move does not hold on to the ground, even where that sinks faster than the jump goes up. */
  leaveGround(actor: Actor): void { this.backend.leaveGround(actor.guid); }

  /** The actor and the component whose shape `actor` stands on, of the body `bodyId`; that may hold the shapes of more than one actor. */
  baseOwner(actor: Actor, bodyId: string): { actor: Actor; component: ActorComponent | null } | null {
    const host = this.bodyOwnerByActor.get(bodyId.slice(BODY_ID.length));
    if (!host || host.destroyed) return null;
    // A steered Rigid Body has no controller that tells the shape: one that is the only one is it.
    const shapes = this.colliders.publishedColliders(host);
    const support = this.backend.characterSupport(actor.guid);
    const colliderId = support?.bodyId === bodyId ? support.colliderId : shapes?.size === 1 ? [...shapes.keys()][0]! : null;
    const part = colliderId === null ? null : colliderOwner(colliderId);
    const owner = part && [host, ...(this.hosting.hostedChildren(host.guid) ?? [])].find((entry) => entry.guid === part.actorId);
    return { actor: owner ?? host, component: owner?.components.find((entry) => entry.guid === part!.componentId && !entry.destroyed) ?? null };
  }

  /** Turns the body of a steered actor about the vertical; what moves it goes on. */
  turnBody(actor: Actor, yaw: number): void {
    const bodyId = this.bodyByActor.get(actor.guid), pose = this.nextScratch;
    if (bodyId === undefined || !this.backend.readBodyTransform(bodyId, pose)) return;
    turnAbout(pose.rotation, yaw);
    this.backend.teleportBody(bodyId, pose, { velocity: "preserve" });
  }

  /** Draws the actor on its base, which is drawn where a script, a Timeline or an animation has it and not between two steps. */
  private showOn(actor: Actor, { actorId, motor, rider }: MovementBase, turns: boolean): void {
    const base = this.bodyOwnerByActor.get(actorId), now = this.worldTransforms.get(actor.guid);
    if (!this.interpolation?.ride || !base || !now) return;
    const { height, center } = this.colliders.movementCapsule(actor, motor, now.scale), { feet } = rider;
    rotateVectorRawInto(now.rotation, center.x, center.y, center.z, feet);
    feet.y -= height / 2;
    rider.base = base;
    rider.turns = turns;
    rider.flat = this.backend.kind === "2d";
    this.interpolation.ride(actor, rider);
  }

  /** How the base came in this frame to where the actor lands on it: a jump may take off before the next one tells. */
  private noteCame(owner: Actor, base: MovementBase): void {
    const move = this.kinematicGoals.get(owner), from = this.staticStarts.get(owner.guid);
    if (move) base.sweep.cameAlong(move.start, move.goal, this.waySeconds);
    else if (from) base.sweep.cameAlong(poseOfDescriptor(from, this.nextScratch), owner.transform, this.waySeconds);
  }

  private standOn(bodyId: string, base: MovementBase, before: boolean): boolean {
    if (before && base.bodyId === bodyId) {
      const now = base.placed !== null || this.isStaticBody(base.actorId) ? this.staticPoses.get(base.actorId) ?? null : null;
      // A static body that no one moved is where it was.
      if (now !== null && now === base.placed) return true;
      base.placed = now;
      base.before.copy(base.pose);
      base.hasBefore = true;
      return this.backend.readBodyTransform(bodyId, base.pose);
    }
    const actorId = bodyId.slice(BODY_ID.length), owner = this.bodyOwnerByActor.get(actorId);
    base.reset(bodyId, actorId);
    base.placed = this.isStaticBody(actorId) ? this.staticPoses.get(actorId) ?? null : null;
    if (owner && this.movedByFrames(owner)) {
      base.mover = owner;
      base.sweep.start(this.moverPose(base, owner) ?? owner.transform);
      if (actorParentGuid(owner) === null) this.noteCame(owner, base);
    }
    return this.backend.readBodyTransform(bodyId, base.pose);
  }

  /**
   * Physics-driven Movement: the steered body's linear velocity and the normal
   * of the walkable ground under it (null in the air), as the last step left
   * them. Null when Movement cannot steer this actor. A body not created yet
   * reads as still and airborne. Without `probeGround` (free movement) the
   * ground is not looked for and reads as null.
   */
  movementBody(actor: Actor, props: MovementProperties, probeGround = true): { velocity: Vec3; ground: GroundUnder | null } | null {
    if (actor.destroyed || !this.actorFilter(actor) || this.suppressedActors.has(actor) ||
      this.classifier.movementDrive(actor)?.dynamic !== true) return null;
    this.flushPlacements();
    const bodyId = this.bodyByActor.get(actor.guid);
    if (!bodyId || this.bodyOwnerByActor.get(actor.guid) !== actor) return { velocity: { x: 0, y: 0, z: 0 }, ground: null };
    if (this.backend.readBodyLinearVelocity) {
      if (!this.backend.readBodyLinearVelocity(bodyId, this.linearVelocityScratch)) return null;
      return {
        velocity: { x: this.linearVelocityScratch.x, y: this.linearVelocityScratch.y, z: this.linearVelocityScratch.z },
        ground: probeGround ? this.groundUnder(actor, bodyId, props) : null,
      };
    }
    const velocity = this.backend.getBodyVelocity(bodyId);
    return velocity && { velocity: velocity.linear, ground: probeGround ? this.groundUnder(actor, bodyId, props) : null };
  }

  /** Whether there is ground to walk on within Ground Snap Distance below `actor`'s body, where that now is. */
  standsOnGround(actor: Actor, props: MovementProperties): boolean {
    this.flushPlacements();
    const bodyId = this.bodyByActor.get(actor.guid);
    return bodyId !== undefined && this.bodyOwnerByActor.get(actor.guid) === actor && this.groundUnder(actor, bodyId, props) !== null;
  }

  /**
   * The normal of the ground within Ground Snap Distance below the body: its
   * own solid shapes swept down, starting a little above their pose so a body
   * resting in contact is not an initial overlap. Hosted shapes, triggers and
   * surfaces steeper than Max Slope Angle never count, and a wall the body
   * presses into does not hide the ground beside it.
   */
  private groundUnder(actor: Actor, bodyId: string, props: MovementProperties): GroundUnder | null {
    const colliders = this.colliders.publishedColliders(actor);
    const pose = this.backend.getBodyTransform(bodyId);
    if (!colliders || !pose) return null;
    const walkable = Math.cos((props.maxSlopeAngle * Math.PI) / 180);
    let ignore: string[] | undefined;
    for (const collider of colliders.values()) {
      if (collider.isTrigger || (collider.actorId ?? actor.guid) !== actor.guid ||
        collider.shape.kind === "mesh" || collider.shape.kind === "chain" || collider.shape.kind === "inside") continue;
      const offset = collider.translation ? rotateQuatVec(pose.rotation, collider.translation) : undefined;
      const rotation = collider.rotation ? multiplyQuatsRaw(pose.rotation, collider.rotation) : pose.rotation;
      const x = pose.position.x + (offset?.x ?? 0), y = pose.position.y + (offset?.y ?? 0), z = pose.position.z + (offset?.z ?? 0);
      ignore ??= [actor.guid, ...(this.hosting.hostedChildren(actor.guid)?.map((child) => child.guid) ?? [])];
      let dx = 0, dz = 0;
      for (let attempt = 0; attempt < GROUND_PROBE_ATTEMPTS; attempt++) {
        const hit = this.backend.shapeSweep(collider.shape,
          { position: { x: x + dx, y: y + GROUND_PROBE_LIFT, z: z + dz }, rotation },
          { position: { x: x + dx, y: y - props.groundSnapDistance - GROUND_PROBE_MARGIN, z: z + dz }, rotation },
          { ignoreActorIds: ignore, includeTriggers: false, outlinesOnly: true });
        if (!hit.hit || !hit.normal) break;
        if (hit.normal.y >= walkable) return { ...hit.normal, bodyId: hit.bodyId, at: hit.location ?? { x, y, z } };
        // A wall the body presses into stops the sweep before it is under the body, and hides the floor: look again from beside it.
        const across = Math.hypot(hit.normal.x, hit.normal.z);
        if (hit.distance > GROUND_PROBE_LIFT + GROUND_PROBE_MARGIN || across < 1e-6) break;
        dx += (hit.normal.x / across) * GROUND_PROBE_STEP_ASIDE; dz += (hit.normal.z / across) * GROUND_PROBE_STEP_ASIDE;
      }
    }
    return null;
  }

  /**
   * How Movement moves the actor, as `PhysicsBodyClassifier.classify` resolves
   * it; undefined when there is no Movement or another motion owner (Nav Agent,
   * Water Buoyancy, a second Movement or a static Rigid Body) stops it.
   */
  movementDrive(actor: Actor): MovementDrive | undefined {
    return this.classifier.movementDrive(actor);
  }

  /**
   * `world` resolves the actor's current world pose; it runs only after the
   * actor is known to have a body source, so body-less actors compose nothing.
   */
  private createForActor(actor: Actor, world: (actor: Actor) => Transform): void {
    if (this.suppressedActors.has(actor)) return;
    const rigid = this.classifier.rigidComponent(actor);
    const drive = this.classifier.movementDrive(actor);
    const tilemap = actor.components.find(
      (c) =>
        c.classId === "TilemapComponent" && !c.destroyed && c.owner === actor,
    );
    const blocking = actor.components.find(
      (c) =>
        c.classId === "BlockingVolumeComponent" &&
        !c.destroyed &&
        c.owner === actor,
    );
    if (
      !rigid &&
      !drive &&
      !tilemap &&
      !blocking &&
      this.colliders.meshes.meshPhysicsComponents(actor).length === 0 &&
      this.colliders.meshes.landscapePhysicsComponents(actor).length === 0 &&
      this.colliders.meshes.dynamicMeshPhysicsComponents(actor).length === 0
    )
      return;
    // A hosted actor's solid shapes live on its host; only triggers need a body.
    if (this.hosting.isHosted(actor.guid) && !hasTriggerCollider(actor)) return;
    const bodyId = `${BODY_ID}${actor.guid}`;
    const kinematicCapsule = drive !== undefined && !drive.dynamic;
    const lockRotation = drive?.dynamic === true;
    const props = kinematicCapsule ? MOVEMENT_BODY_PROPERTIES : rigid
      ? this.classifier.rigidProps(rigid)
      : parseRigidBodyProperties({
          motionType: "static",
          mass: 0,
          gravityScale: 0,
        });
    const resolved = world(actor);
    const pose = physicsPose(resolved);
    this.backend.createBody({
      id: bodyId,
      actorId: actor.guid,
      motionType: props.motionType,
      mass: props.mass,
      linearDamping: props.linearDamping,
      angularDamping: props.angularDamping,
      gravityScale: props.gravityScale,
      lockRotation,
      axisLocks: props.axisLocks,
      transform: pose,
      reportContacts: this.claimContactReporting(actor),
    });
    try {
      this.applyActorColliders(actor, bodyId, resolved, drive ?? null);
      this.bodyByActor.set(actor.guid, bodyId);
      this.bodyOwnerByActor.set(actor.guid, actor);
      this.recordBodyMotion(actor, bodyId, props.motionType);
      this.appliedBodyProperties.set(actor.guid, {
        component: kinematicCapsule ? drive.component : rigid ?? null,
        value: kinematicCapsule || rigid ? props : STATIC_BODY_PROPERTIES,
        lockRotation,
      });
      this.invalidateChannels();
      // Creation already installed this pose; caching it keeps later syncs
      // from teleporting an unchanged static body or waking a stationary kinematic body.
      if (props.motionType === "static") this.staticPoses.set(actor.guid, physicsPoseDescriptor(pose));
      else if (props.motionType === "kinematic") {
        this.kinematicTargets.set(actor.guid, {
          px: pose.position.x, py: pose.position.y, pz: pose.position.z,
          rx: pose.rotation.x, ry: pose.rotation.y, rz: pose.rotation.z, rw: pose.rotation.w,
          settleTicks: 0,
        });
      }
    } catch (error) {
      this.backend.destroyBody(bodyId);
      this.colliders.forgetFailedBody(actor.guid);
      throw error;
    }
  }

  /**
   * Publish the actor's collider set, with the shapes it hosts, as one native
   * batch (`PhysicsColliderSets.publish`). `world` is the actor's resolved
   * world pose: the pre-step pass for per-tick callers, its own current chain
   * for call-time callers. Per-tick callers pass the Movement drive they
   * already resolved.
   */
  private applyActorColliders(
    actor: Actor,
    bodyId: string,
    world: Transform,
    drive: MovementDrive | null = this.classifier.movementDrive(actor) ?? null,
  ): void {
    const hosted = this.hosting.shapes(actor, world.scale);
    // A hosted actor's own body keeps only its triggers.
    const triggersOnly = this.hosting.isHosted(actor.guid);
    this.colliders.publish(actor, bodyId, world, drive, hosted, triggersOnly);
    const { scale } = world, published = this.publishedScales.get(actor.guid);
    if (published) { published.x = scale.x; published.y = scale.y; published.z = scale.z; }
    else this.publishedScales.set(actor.guid, { x: scale.x, y: scale.y, z: scale.z });
  }
}

function compareSpawnIndex(a: Actor, b: Actor): number {
  return a.spawnIndex - b.spawnIndex;
}

/** A resolved world pose as a native body pose; scale stays with colliders. */
function physicsPose(world: Transform): PhysicsTransform {
  return {
    position: { ...world.position },
    rotation: { ...world.rotation },
  };
}

/** `physicsPose` written into `out`. */
function physicsPoseInto(world: Transform, out: PhysicsTransform): PhysicsTransform {
  out.position.x = world.position.x;
  out.position.y = world.position.y;
  out.position.z = world.position.z;
  out.rotation.x = world.rotation.x;
  out.rotation.y = world.rotation.y;
  out.rotation.z = world.rotation.z;
  out.rotation.w = world.rotation.w;
  return out;
}

/** Ground probe: shapes start this far above their pose and reach Ground Snap Distance plus the margin below it. */
const GROUND_PROBE_LIFT = 0.05 * UNITS_PER_METRE;
const GROUND_PROBE_MARGIN = 0.02 * UNITS_PER_METRE;
/** A probe that a wall stops beside the body steps this far away from it and looks again, for up to two walls. */
const GROUND_PROBE_STEP_ASIDE = 0.05 * UNITS_PER_METRE;
const GROUND_PROBE_ATTEMPTS = 3;
/** A character controller's skin (1 cm) and a scripted character's ground snap (10 cm), in world units. */
const CHARACTER_SKIN = 0.01 * UNITS_PER_METRE;
const CHARACTER_GROUND_SNAP = 0.1 * UNITS_PER_METRE;

/** `physicsPoseDescriptor` back into `out`. */
function poseOfDescriptor(at: readonly unknown[], out: KeptPose): KeptPose {
  const [x, y, z, rx, ry, rz, rw] = at as readonly number[], { position: p, rotation: r } = out;
  p.x = x!; p.y = y!; p.z = z!;
  r.x = rx!; r.y = ry!; r.z = rz!; r.w = rw!;
  return out;
}

function physicsPoseDescriptor(pose: PhysicsTransform): readonly number[] {
  return [pose.position.x, pose.position.y, pose.position.z,
    pose.rotation.x, pose.rotation.y, pose.rotation.z, pose.rotation.w];
}
