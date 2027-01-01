import type { CommandMessage, DebugNavAgent, DebugNavBlocker } from "@haptic/bridge";
import type { Collision2DGeometry } from "@haptic/assets";
import { createSeededRng, eulerDegreesToQuaternion, UNITS_PER_METRE, type Quat, type Rng, type CollisionTriangleMesh, type SerializedScene, type Transform } from "@haptic/core";
import { writeObservedPose, writeObservedPosition, type Actor, type ActorComponent, type World } from "@haptic/object-model";
import { parseRigidBodyProperties, type PhysicsWorldKind } from "@haptic/physics";
import type { BtResult } from "@haptic/behaviour-tree";
import type { MoveToResult } from "@haptic/scripting";
import {
  createNavigationBackend,
  facingYawFromVelocity,
  initNavigation,
  NAV_2D_WALL_HEIGHT,
  NAV_BLOCKER_UNIT_SIZE,
  navigationLoaded,
  parseNavAgentParams,
  parseNavMeshBlockerProperties,
  recastToWorld,
  rotatedBoxWorldAabb,
  worldToRecast,
  type NavigationBackend,
  type NavMeshBlockerProperties,
  type NavMeshPlane,
  type NavObstacleKind,
  type NavObstacleRefusal,
  type NavObstacleRefused,
  type NavPoint,
} from "@haptic/navigation";
import {
  actorChainWorldTransform,
  actorParentGuid,
  actorWorldTransforms,
  WorldTransformComposer,
  type ActorTransformMap,
} from "./actor-world-transform";
import type { GroundModels, NavigationGround } from "./navigation-ground";
import { ParsedComponentProperties } from "./parsed-component-properties";
import { actorLocalPhysicsTransform, type PhysicsWorldSync } from "./physics-sync";
import type { RuntimeSubsystem } from "./runtime-subsystems";
import { TickWait } from "./tick-wait";
import { componentOwners } from "./world-component-index";

interface RuntimeNavigationHost {
  world(): World;
  /** The main Scene's physics world kind: a 3D one steers dynamic bodies. The navmesh's plane comes from its bake. */
  worldKind(): PhysicsWorldKind;
  /** Main-Scene physics, which steers dynamic agents by velocity. */
  physics(): PhysicsWorldSync;
  streamActorReady(actor: Actor): boolean;
  /** The actor belongs to a streamed Scene instance. */
  isStreamActor(actor: Actor): boolean;
  actorName(actor: Actor): string;
  emit(command: CommandMessage): void;
  /** A Session Report warning about `actor`, grouped under the asset that holds it. */
  warnActor(actor: Actor, code: MoveFailure | ObstacleFailure, message: string): void;
  /** A Session Report warning about the Scene in play. */
  warnScene(code: ObstacleFailure | GroundFailure, message: string): void;
  /** The settings of `sceneGuid`'s NavMesh when its Type is Dynamic, which is built while the game runs; else null. */
  dynamicNavMesh(sceneGuid: string): Record<string, unknown> | null;
  /** The actor whose camera is the main Scene's view: the player, for what is built first. */
  viewActor(): Actor | null;
  /** The streamed Scene instance an actor belongs to; null for the main Scene. */
  streamOf(actor: Actor): object | null;
  /** What a Tilemap or Sprite Collision Collider blocks, in the component's own frame. */
  solidShapes2D(actor: Actor, component: ActorComponent): Collision2DGeometry[];
  /** As `viewActor`, for a Scene that is still loading: whose camera will be its view. */
  startViewActor(): Actor | null;
  /** A Session Report warning: Scene `sceneGuid`'s stored navmesh cannot be imported, so it plays without navigation. */
  navMeshUnreadable(sceneGuid: string, cause: unknown): void;
  /** The World clock's tick, so a move never finishes in the tick that started it. */
  tickIndex(): number;
  /** The session's random seed; Get Random Point in Radius draws from its own stream of it. */
  seed(): number;
}

/** A script write within this distance (1 mm) of the crowd's pose, which is single precision, only turned the agent. */
const PLACED_TOLERANCE = 0.1;

/** Salt of the seeded stream Get Random Point in Radius draws from, apart from the Random nodes' stream. */
const RANDOM_POINT_STREAM_SALT = 0x4e415650;

/** A graph Move to whose On Finished waits (`beginMove`): how it ended, once known, and who waits for that. */
interface MoveRequest {
  readonly actorGuid: string;
  /** The tick that started it: its On Finished runs in a later one. */
  readonly tick: number;
  result: Exclude<MoveToResult, "None"> | null;
  waits: Array<{ resolve: (result: MoveToResult) => void; waiter: string | null }>;
}

/** An actor's way to its projected destination (Recast space), which arrival is measured against. */
interface AgentWalk extends NavPoint {
  /**
   * Whether a route led there when it was last checked; without one the agent stops at the end of its partial path.
   * Null while nobody asked since the target moved on (`followedRoute`): it is asked for before the move can fail.
   */
  reachable: boolean | null;
  /** It waits for the ground at its destination or under its agent to be built; `x`, `y`, `z` are then as they were asked. */
  waits: boolean;
  /** The tick it was sent in. */
  since: number;
  /** The agent stopped short without a route. */
  stranded: boolean;
  /** The navmesh revision its route was last checked at. */
  revision: number;
  /** The agent has moved toward it, so a later stop is the end of its path. */
  moved: boolean;
  /** Ticks it has stood still in a row. */
  still: number;
  /** It arrived, or its tracked move Failed: the agent does not set out for it again. */
  ended: boolean;
  /** The Behaviour Tree task run that walks it (its memory's `__moveRequested`) and decides itself when it arrived; else 0. */
  task: number;
}

/** Why a Move to request produces no path; each is a `nav.*` Session Report warning code. */
export type MoveFailure =
  | "nav.no_agent"
  | "nav.no_navmesh"
  | "nav.destination_off_navmesh"
  | "nav.agent_off_navmesh"
  | "nav.too_many_agents"
  | "nav.unreachable";

const MOVE_FAILURE_MESSAGES: Record<MoveFailure, (name: string) => string> = {
  "nav.no_agent": (name) => `Move to: "${name}" has no Nav Agent component, so it does not move.`,
  "nav.no_navmesh": (name) => `Move to: "${name}" does not move because the scene has no baked NavMesh.`,
  "nav.destination_off_navmesh": (name) =>
    `Move to: "${name}" does not move because its destination is more than 400 units (4 m) from the NavMesh.`,
  "nav.agent_off_navmesh": (name) => `Move to: "${name}" does not move because it is not standing on the NavMesh.`,
  "nav.too_many_agents": (name) =>
    `Move to: "${name}" does not move because the scene already has 128 Nav Agents, the most that can walk at once.`,
  "nav.unreachable": (name) =>
    `Move to: "${name}" cannot reach its destination: no route on the NavMesh leads there, so it walks only as close as it can.`,
};

/** Why an obstacle cannot be carved in full, and so is not carved at all; each is a Session Report warning code. */
export type ObstacleFailure =
  | "nav.no_dynamic_obstacles"
  | "nav.too_many_obstacles"
  | "nav.obstacle_overlap"
  | "nav.obstacle_size"
  | "nav.blocker_on_agent";

/** Why a part of a Dynamic NavMesh has no ground; each is a Session Report warning code. */
export type GroundFailure = "nav.too_many_tiles" | "nav.tile_too_detailed" | "nav.tile_failed" | "nav.model_unavailable";

const GROUND_FAILURES: Record<"tiles" | "polygons" | "failed", { code: GroundFailure; message: (near: string, reason: string) => string }> = {
  tiles: {
    code: "nav.too_many_tiles",
    message: () => "The Dynamic NavMesh is larger than it can be, so only the ground around the agents and nearest to the player is there. Turn on its Bounds, or use a larger Cell Size.",
  },
  polygons: {
    code: "nav.tile_too_detailed",
    message: (near) => `The Dynamic NavMesh has too much detail near ${near}, so agents have no ground there. Use a larger Cell Size or Min Region Area.`,
  },
  failed: {
    code: "nav.tile_failed",
    message: (near, reason) => `The Dynamic NavMesh could not be built near ${near}, so agents have no ground there. ${reason}`,
  },
};

/** How far from the ground a destination may be and still find it, in every direction (the backend's query reach). */
const GROUND_REACH = 4 * UNITS_PER_METRE;

const BLOCKER_ON_AGENT = "it is on a Nav Agent, or attached below one, and would drive it away. Nav Agents already avoid each other.";

/** A bake without obstacles is reported for its Scene instead (`warnNoObstacles`). */
const OBSTACLE_FAILURES: Record<Exclude<NavObstacleRefusal, "no-tile-cache">, { code: ObstacleFailure; reason: string }> = {
  full: {
    code: "nav.too_many_obstacles",
    reason: "the NavMesh has no room left for all of it. Use fewer or smaller obstacles, or a larger Cell Size.",
  },
  layers: { code: "nav.obstacle_overlap", reason: "more than 8 floors or ramps pass each other at one height there." },
  size: { code: "nav.obstacle_size", reason: "its position and size must be finite numbers, and its size more than 0." },
};

/** The settings of a Scene's first NavMesh whose Type is Dynamic; null without one. */
export function dynamicNavMeshOf(scene: SerializedScene | undefined): Record<string, unknown> | null {
  for (const actor of scene?.actors ?? []) for (const { classId, properties } of actor.components) {
    if (classId === "NavMeshComponent" && properties.type === "dynamic") return properties;
  }
  return null;
}

export function navPointFromUnknown(value: unknown): NavPoint | null {
  if (!value || typeof value !== "object") return null;
  const row = value as { x?: unknown; y?: unknown; z?: unknown };
  if (typeof row.x !== "number" || !Number.isFinite(row.x)) return null;
  return {
    x: row.x,
    y: typeof row.y === "number" && Number.isFinite(row.y) ? row.y : 0,
    z: typeof row.z === "number" && Number.isFinite(row.z) ? row.z : 0,
  };
}

/** The smallest Accept Radius: an agent comes to rest up to about this far from its destination, never exactly on it. */
const MIN_ACCEPT_RADIUS = 2;

/**
 * Baked Scene navmeshes, the crowd and its agents, obstacles and cost volumes,
 * plus the pathfinding / nav-agent debug stream.
 */
export class RuntimeNavigation implements RuntimeSubsystem {
  private nav: NavigationBackend | null = null;
  private pointRng: Rng | null = null;
  private readonly drawPointValue = (): number =>
    (this.pointRng ??= createSeededRng((this.host.seed() ^ RANDOM_POINT_STREAM_SALT) >>> 0)).nextFloat();
  /** Each MoveTo task memory's last destination check (`moveDestinationOnNavMesh`). */
  private readonly moveProjections = new WeakMap<Record<string, unknown>, {
    nav: NavigationBackend; revision: number; x: number; y: number; z: number; projected: NavPoint | null;
  }>();
  private readonly sceneNavmeshBytes = new Map<string, Uint8Array>();
  private navSceneGuid: string | null = null;
  /** The ground of a Dynamic NavMesh, built tile by tile; null for a baked one. */
  private ground: NavigationGround | null = null;
  /** What builds it, loaded with the first Scene that has one (`initialize`). */
  private groundCode: typeof import("./navigation-ground") | null = null;
  /** The Models whose triangles are ground, which the page hands over. */
  private groundModels: GroundModels | null = null;
  /** Actors whose walk waits for ground (`AgentWalk.waits`), or did. */
  private readonly groundWaits = new Set<string>();
  private readonly navAgentByActor = new Map<string, string>();
  /** A Rotate to Face heading the next crowd tick applies to an idle agent. */
  private readonly navFacingRequests = new Map<string, number>();
  /** Every live Dynamic Unwalkable blocker by actor guid, carved or not, whatever brought it into the World (`syncObstacles`). */
  private readonly dynamicBlockers = new Map<string, DynamicBlocker>();
  private readonly dynamicBlockerActors: Actor[] = [];
  private blockerPass = 0;
  /** Blockers whose cost volume is applied, keyed like the volume by actor guid. */
  private readonly navCostVolumes = new Map<string, AppliedCostVolume>();
  /** NavMeshBlocker settings, re-parsed only when one of the component's variables is written. */
  private readonly blockerSettings = new ParsedComponentProperties(parseNavMeshBlockerProperties);
  /** Where each agent goes, or went last. */
  private readonly navTargetByActor = new Map<string, AgentWalk>();
  /** Scenes whose stored navmesh could not be imported, reported once a session. */
  private readonly unreadableNavMeshes = new Set<string>();
  /**
   * `actorGuid:code` of each failed Move to and uncarved blocker already reported this session, `sceneGuid:code` for a
   * bake without obstacles and `:code` for a script's obstacle.
   */
  private readonly warned = new Set<string>();
  /** Each actor's last route check (`checkRoute`): the destination, over which backend and navmesh revision, and when. */
  private readonly routeChecks = new Map<string, {
    nav: NavigationBackend; revision: number; x: number; y: number; z: number; reachable: boolean | null; tick: number; turn: number;
  }>();
  /** Deals out the ticks at which agents following a target ask for their routes (`followedRoute`). */
  private nextRouteTurn = 0;
  /** Graph Move to requests by handle, until their On Finished has its result. */
  private readonly moveRequests = new Map<number, MoveRequest>();
  /** Waits of actors that left, which end in the next tick (`settleMoves`): by then their graphs find their owner gone. */
  private readonly departedWaits: Array<(result: MoveToResult) => void> = [];
  /** The request each actor is still carrying out. */
  private readonly activeMoves = new Map<string, MoveRequest>();
  /** Numbers graph requests and Behaviour Tree walks alike. */
  private nextMoveHandle = 1;
  /** Walks numbered below it left with their crowd (`clearAgents`): their tasks ask again. */
  private firstLiveMove = 1;
  /** The backend and navmesh revision agents off the navmesh were last given a place at (`returnAgentsToGround`). */
  private groundChecked: { nav: NavigationBackend; revision: number } | null = null;
  /** Advances whenever an agent is added or removed. */
  private agentChanges = 0;
  /** When the last registration pass left no owner waiting: the structure, agent changes and backend it saw. */
  private agentsSettled: { revision: number; agents: number; nav: NavigationBackend } | null = null;
  private readonly navSteeredActors = new Set<string>();
  private readonly navPhysicalAgents = new Set<string>();
  private readonly navAgentActors: Actor[] = [];
  // Crowd-tick scratch, rewritten each tick; none of it outlives `tickCrowd`.
  private readonly navPosedActors: Actor[] = [];
  private readonly navPosedDepth = new Map<Actor, number>();
  private readonly navAgentPoint: NavPoint = { x: 0, y: 0, z: 0 };
  private readonly navAgentVelocity: NavPoint = { x: 0, y: 0, z: 0 };
  private readonly navParentWorld = new Map<string, Transform>();
  private readonly navAgentPoses = new WorldTransformComposer();
  private readonly navCostVolumePoses = new WorldTransformComposer();
  private readonly navObstaclePoses = new WorldTransformComposer();
  /** The crowd tick's frame index, which `navFrameLookup` resolves through. */
  private navFrameIndex: ReadonlyMap<string, Actor> = NO_ACTORS;
  private readonly navFrameLookup = (guid: string): Actor | undefined => this.navFrameActor(this.navFrameIndex, guid);
  /** Rigid Body → whether its `motionType` parses as dynamic; re-parsed only when that variable changes. */
  private readonly dynamicRigidBodies = new WeakMap<ActorComponent, { motionType: unknown; dynamic: boolean }>();
  /** Nav Agent → its parsed `height`; re-parsed only when that variable changes. */
  private readonly navAgentHeights = new WeakMap<ActorComponent, { height: unknown; value: number }>();
  private showNav = false;
  /** The Dynamic blockers the view last got, and when (`emitNavBlockers`). */
  private shownNavBlockers = "";
  private lastNavBlockersMs = -Infinity;
  private showPathfinding = false;
  private showNavAgent = false;
  private lastNavigationDebugMs = -Infinity;
  private readonly host: RuntimeNavigationHost;
  private readonly now: () => number;

  constructor(host: RuntimeNavigationHost, now: () => number) {
    this.host = host;
    this.now = now;
  }

  /** A navmesh is loaded for the current Scene. */
  get active(): boolean {
    return this.nav !== null;
  }

  /** The plane the loaded navmesh was baked on (`NavigationBackend.plane`), which every conversion here follows. */
  private get plane(): NavMeshPlane {
    return this.nav?.plane ?? "xz";
  }

  /** The plane `actorGuid` walks and turns on as a crowd agent, or null when it is none. */
  agentPlane(actorGuid: string): NavMeshPlane | null {
    return this.nav && this.navAgentByActor.has(actorGuid) ? this.nav.plane : null;
  }

  /** Replace the baked navmesh catalog (keyed by canonical Scene guid). */
  replaceSceneNavMeshes(bytes: Readonly<Record<string, Uint8Array>>): void {
    this.sceneNavmeshBytes.clear();
    for (const [guid, value] of Object.entries(bytes)) this.sceneNavmeshBytes.set(guid, value);
  }

  setSceneNavMesh(sceneGuid: string, bytes: Uint8Array): void {
    this.sceneNavmeshBytes.set(sceneGuid, bytes);
  }

  /** The baked navmesh catalogued for a Scene, if any. */
  sceneNavMesh(sceneGuid: string): Uint8Array | undefined {
    return this.sceneNavmeshBytes.get(sceneGuid);
  }

  /**
   * Recast wasm must load before this Scene's baked navmesh can import. It unloads whenever no navmesh holds it (a
   * Scene without one, a stopped session), so this asks whether it is loaded now.
   */
  needsInitialization(sceneGuid: string): boolean {
    if (this.host.dynamicNavMesh(sceneGuid)) return true;
    return this.sceneNavmeshBytes.has(sceneGuid) && !navigationLoaded();
  }

  /**
   * Loads what this Scene's navmesh needs: Recast, and for a Dynamic one the code that builds it and the triangles of the
   * Scene's Models, for which it waits until `deadline` expires: the first tiles are then whole before the Scene shows.
   */
  async initialize(sceneGuid: string, scene: SerializedScene | undefined, deadline: (expire: () => void) => () => void): Promise<void> {
    const dynamic = this.host.dynamicNavMesh(sceneGuid) !== null;
    const building = dynamic && !this.groundCode ? import("./navigation-ground") : null;
    await initNavigation();
    if (building) this.groundCode = await building;
    if (!dynamic || !scene) return;
    this.groundModels ??= new this.groundCode!.GroundModels(
      (assetGuid) => { this.host.emit({ type: "requestModelTriangles", assetGuid }); },
      (assetGuid) => {
        if (this.warnsFirst(`${assetGuid}:nav.model_unavailable`)) this.host.warnScene("nav.model_unavailable",
          `Model ${assetGuid} is no ground for the Dynamic NavMesh: its source is not loaded, it has no triangles, or its geometry cannot be read.`);
      });
    await new Promise<void>((resolve, reject) => {
      const end = deadline(resolve);
      this.groundModels!.load(scene).then(resolve, reject).finally(end);
    });
  }

  /** The page's answer to `requestModelTriangles`; null when it has none. */
  receiveModelTriangles(assetGuid: string, mesh: CollisionTriangleMesh | null): void {
    this.groundModels?.receive(assetGuid, mesh);
  }

  /** What a 2D Tilemap of `actor` blocks changed without its component's doing (Set Tile). */
  groundChanged(actor: Actor): void {
    this.ground?.touch(actor);
  }

  /** Import a navmesh for the current Scene into the existing (or a new) backend. */
  importNavMesh(sceneGuid: string, bytes: Uint8Array): void {
    // A Dynamic NavMesh has no use for a bake the Scene may still hold.
    if (this.host.dynamicNavMesh(sceneGuid)) return;
    const nav = this.nav ?? createNavigationBackend();
    if (!this.importInto(nav, sceneGuid, bytes)) return;
    this.nav = nav;
    this.navSceneGuid = sceneGuid;
    this.releaseSteering();
    this.clearAgents();
    this.forgetBlockers();
  }

  /**
   * Whether `nav` took a Scene's stored navmesh. Bytes that cannot be imported are reported and dropped, so the Scene
   * plays on as one without a bake; `nav` is then left as it was, or disposed when it is not the one in use.
   */
  private importInto(nav: NavigationBackend, sceneGuid: string, bytes: Uint8Array): boolean {
    try {
      nav.importNavMesh(bytes);
      return true;
    } catch (error) {
      if (nav !== this.nav) nav.dispose();
      this.sceneNavmeshBytes.delete(sceneGuid);
      if (!this.unreadableNavMeshes.has(sceneGuid)) this.host.navMeshUnreadable(sceneGuid, error);
      this.unreadableNavMeshes.add(sceneGuid);
      return false;
    }
  }

  /** Select the realizing Scene's baked navmesh, or none, before its actors spawn. */
  prepareScene(sceneGuid: string, refresh: boolean): void {
    // The view hides the navmesh when a Scene loads.
    this.showNav = false;
    const dynamic = this.host.dynamicNavMesh(sceneGuid);
    if (dynamic) {
      this.openGround(sceneGuid, dynamic);
      return;
    }
    this.closeGround();
    const bytes = this.sceneNavmeshBytes.get(sceneGuid);
    if (bytes && !refresh && this.navSceneGuid === sceneGuid) return;
    const next = bytes ? createNavigationBackend() : null;
    if (next && this.importInto(next, sceneGuid, bytes!)) {
      this.releaseSteering();
      this.clearAgents();
      this.forgetBlockers();
      this.nav?.dispose();
      this.nav = next;
      this.navSceneGuid = sceneGuid;
    } else {
      this.releaseSteering();
      this.clearAgents();
      this.forgetBlockers();
      this.nav?.dispose();
      this.nav = null;
      this.navSceneGuid = null;
    }
  }

  /** An empty Dynamic NavMesh for the Scene, whose ground comes once its actors are there (`startGround`). */
  private openGround(sceneGuid: string, properties: Record<string, unknown>): void {
    if (!this.groundCode || !this.groundModels) throw new Error("A Dynamic NavMesh's code must load before its Scene.");
    this.releaseSteering();
    this.clearAgents();
    this.forgetBlockers();
    this.closeGround();
    this.nav?.dispose();
    this.nav = createNavigationBackend();
    this.navSceneGuid = sceneGuid;
    this.ground = new this.groundCode.NavigationGround(this.nav, properties, this.groundModels, {
      world: () => this.host.world(),
      ready: (actor) => this.host.streamActorReady(actor),
      streamOf: (actor) => this.host.streamOf(actor),
      tickIndex: () => this.host.tickIndex(),
      solidShapes2D: (actor, component) => this.host.solidShapes2D(actor, component),
      carriedByAgent: (actor) => {
        const carried = this.carriedByAgent(actor);
        if (carried) this.warnBlocker(actor, "nav.blocker_on_agent", BLOCKER_ON_AGENT);
        return carried;
      },
      fault: (fault, place, reason) => {
        const { code, message } = GROUND_FAILURES[fault];
        // On either plane the second number is the one that is not up.
        const near = place ? `${this.plane === "xy" ? "X, Y" : "X, Z"} ${Math.round(place.x)}, ${Math.round(place.z)}` : "";
        if (this.warnsFirst(`${sceneGuid}:${code}`)) this.host.warnScene(code, message(near, reason ?? ""));
      },
    });
  }

  private closeGround(): void {
    this.ground?.dispose();
    this.ground = null;
    this.groundWaits.clear();
  }

  /**
   * Finds the ground of a Dynamic NavMesh's Scene and builds the tiles under and around its agents and the player, one
   * a step, before the Scene is shown. The rest follows while the game runs (`tickGround`).
   */
  *startGround(): Generator<void, void, unknown> {
    const { ground } = this;
    if (!ground) return;
    const { demand } = ground.mesh;
    demand.clear();
    for (const actor of componentOwners(this.host.world(), "NavAgentComponent")) {
      if (!hasLiveNavAgent(actor)) continue;
      const at = this.toNav(this.navActorWorldPosition(actor));
      demand.near.push(at.x, at.z);
    }
    if (this.placePlayer(ground, this.host.startViewActor())) demand.near.push(demand.playerX, demand.playerZ);
    for (const actors = ground.collect(); !actors.next().done;) yield;
    while (this.ground === ground && ground.mesh.buildNear()) yield;
  }

  /** Tells the tile order where the player is; without one it stays where it was. */
  private placePlayer(ground: NavigationGround, actor: Actor | null): boolean {
    if (!actor) return false;
    const at = this.toNav(this.navActorWorldPosition(actor));
    ground.mesh.demand.playerX = at.x;
    ground.mesh.demand.playerZ = at.z;
    return true;
  }

  /**
   * A tick of a Dynamic NavMesh. When nothing of the level changed it does nothing at all. Else it follows the change, and
   * while tiles wait builds the tick's share of them. It names the places that want ground first: where walks wait for it,
   * under the agents, on the way of agents nobody knows a route for. A walk that waited goes on or ends with the last tile
   * it needs, whether that could be built or not.
   */
  private tickGround(nav: NavigationBackend, ground: NavigationGround): void {
    if (ground.idle && this.groundWaits.size === 0) return;
    ground.update();
    const { mesh } = ground, { lookEveryTicks } = this.groundCode!.DYNAMIC_NAVMESH;
    // A level larger than the mesh has always more to build; who needs which part of it is asked now and then.
    const turn = this.host.tickIndex() % lookEveryTicks === 0;
    const built = mesh.building || (turn && !mesh.settled) ? this.buildGround(nav, ground) : 0;
    // In its turn too: a walk may have lost its patience with nothing built.
    if (this.groundWaits.size > 0 && (turn || built > 0 || !ground.gathering)) this.resumeWaits();
  }

  private buildGround(nav: NavigationBackend, { mesh }: NavigationGround): number {
    const { demand } = mesh, point = this.navAgentPoint;
    demand.clear();
    for (const actorGuid of this.groundWaits) {
      const walk = this.navTargetByActor.get(actorGuid), actor = this.navFrameLookup(actorGuid);
      if (!walk?.waits || !actor) {
        this.groundWaits.delete(actorGuid);
        continue;
      }
      const at = this.toNav(this.navActorWorldPosition(actor));
      demand.near.push(at.x, at.z, walk.x, walk.z);
    }
    for (const [actorGuid, agentId] of this.navAgentByActor) {
      if (!nav.agentPositionInto(agentId, point)) continue;
      demand.near.push(point.x, point.z);
      const walk = this.navTargetByActor.get(actorGuid);
      if (walk && !walk.ended && walk.reachable !== true) demand.ways.push(point.x, point.z, walk.x, walk.z);
    }
    this.placePlayer(this.ground!, this.host.viewActor());
    return mesh.build();
  }

  /**
   * Whether ground may still appear within reach of `at` (Recast's space): a tile there was never built, or there is none
   * and some of the level is not counted in yet.
   */
  private groundUnknown(at: NavPoint, reach: number): boolean {
    const { ground } = this;
    return ground !== null && (ground.mesh.unknownNear(at.x, at.z, reach) || (ground.gathering && !this.nav?.closestPoint(at)));
  }

  /** Whether a walk from the actor to `at` can start: the ground there is known, and under the actor unless it stands on some. */
  private walkMustWait(nav: NavigationBackend, actor: Actor, at: NavPoint): boolean {
    if (!this.ground || (this.ground.mesh.settled && !this.ground.gathering)) return false;
    if (this.groundUnknown(at, GROUND_REACH)) return true;
    const agentId = this.navAgentByActor.get(actor.guid);
    if (agentId && nav.agentOnNavMesh(agentId)) return false;
    return this.groundUnknown(this.toNav(this.navActorWorldPosition(actor)), GROUND_REACH);
  }

  /** The actor stands where it is until the ground its walk needs is built, and then sets out (`resumeWaits`). */
  private waitForGround(nav: NavigationBackend, actor: Actor, at: NavPoint): void {
    const agentId = this.navAgentByActor.get(actor.guid);
    if (agentId) nav.stopAgent(agentId);
    this.navTargetByActor.set(actor.guid, {
      x: at.x, y: at.y, z: at.z, waits: true, since: this.host.tickIndex(),
      reachable: null, stranded: false, revision: nav.navMeshRevision(), moved: false, still: 0, ended: false, task: 0,
    });
    this.groundWaits.add(actor.guid);
  }

  /** Walks whose ground is built now set out, or fail as they would have at once. */
  private resumeWaits(): void {
    // A copy, since one that still has to wait is added again.
    for (const actorGuid of [...this.groundWaits]) {
      const walk = this.navTargetByActor.get(actorGuid), actor = this.navFrameLookup(actorGuid), { nav } = this;
      if (!nav || !walk?.waits || !actor || actor.destroyed) continue;
      const patient = !this.outOfPatience(walk);
      if (patient && this.walkMustWait(nav, actor, walk)) continue;
      this.groundWaits.delete(actorGuid);
      if (this.sendAgent(actor, walk, patient)) {
        this.navTargetByActor.get(actorGuid)!.task = walk.task;
        continue;
      }
      this.endMove(actorGuid, "Failed");
      this.haltAgent(actorGuid);
    }
  }

  /** A walk has waited so long that what is still to come of the level no longer counts for it. */
  private outOfPatience(walk: AgentWalk): boolean {
    return this.host.tickIndex() - walk.since > this.groundCode!.DYNAMIC_NAVMESH.patienceTicks;
  }

  /** Departing Scene actors left: their crowd agents go with them. */
  resetForSceneLoad(): void {
    this.clearAgents();
  }

  dispose(): void {
    this.clearAgents();
    this.forgetBlockers();
    this.closeGround();
    this.groundModels = null;
    this.nav?.dispose();
    this.nav = null;
    this.sceneNavmeshBytes.clear();
    this.warned.clear();
    this.unreadableNavMeshes.clear();
    this.routeChecks.clear();
    this.moveRequests.clear();
    this.activeMoves.clear();
    if (this.showPathfinding || this.showNavAgent) {
      this.host.emit({ type: "debugNavigation", agents: [], plane: this.plane });
    }
  }

  setAgentTarget(actorGuid: string, target: NavPoint): boolean {
    const actor = this.host.world().findActor(actorGuid);
    if (!actor || actor.destroyed) return false;
    // A new destination, from a graph or a Behaviour Tree, supersedes the move the actor was carrying out.
    this.endMove(actorGuid, "Aborted");
    const started = this.sendAgent(actor, this.toNav(target));
    // One that cannot start leaves the actor where it is, not on its way to the last destination: a physical agent off
    // the mesh would set out for it once a place in the crowd frees.
    if (!started) this.haltAgent(actorGuid);
    return started;
  }

  /** Sends the actor's agent to `target` (Recast's space), or warns why it cannot go and answers false. `patient`, it may wait for ground. */
  private sendAgent(actor: Actor, target: NavPoint, patient = true): boolean {
    const actorGuid = actor.guid;
    const nav = this.nav;
    if (!nav || !this.hasNavAgent(actor)) {
      this.warnMoveBlocked(actor);
      return false;
    }
    if (patient && this.walkMustWait(nav, actor, target)) {
      this.waitForGround(nav, actor, target);
      return true;
    }
    const destination = nav.closestPoint(target);
    if (!destination) {
      this.warnMove(actor, "nav.destination_off_navmesh");
      return false;
    }
    if (!this.navAgentByActor.has(actorGuid)) {
      this.registerAgent(actor);
    }
    const dynamic = this.isDynamicNavActor(actor);
    if (!dynamic) this.returnToGround(nav, actor);
    const agentId = this.navAgentByActor.get(actorGuid);
    if (!agentId && nav.crowdFull()) {
      this.warnMove(actor, "nav.too_many_agents");
      return false;
    }
    if (!agentId && !dynamic) return false;
    // Detour places a crowd agent off the mesh as invalid, and an invalid agent never moves. A physical
    // agent's pose follows its body instead, which may still fall onto the mesh.
    if (agentId && !dynamic && !nav.agentOnNavMesh(agentId)) {
      this.warnMove(actor, "nav.agent_off_navmesh");
      return false;
    }
    if (agentId && !nav.setAgentTarget(agentId, destination)) return false;
    const reachable = !agentId || this.followedRoute(nav, actor, agentId, destination);
    // A falling actor may not be close enough to a polygon yet. Keep its
    // request until physics brings it within reach of the mesh.
    this.navTargetByActor.set(actorGuid, {
      x: destination.x, y: destination.y, z: destination.z, waits: false, since: this.host.tickIndex(),
      reachable, stranded: false, revision: nav.navMeshRevision(), moved: false, still: 0, ended: false, task: 0,
    });
    this.emitDebug(true);
    return true;
  }

  private hasNavAgent(actor: Actor): boolean {
    return actor.components.some(
      (component) => component.classId === "NavAgentComponent" && !component.destroyed,
    );
  }

  /** Move to without a Nav Agent or a loaded NavMesh is a no-op by design; this says why. */
  private warnMoveBlocked(actor: Actor): void {
    if (!this.hasNavAgent(actor)) this.warnMove(actor, "nav.no_agent");
    if (!this.nav) this.warnMove(actor, "nav.no_navmesh");
  }

  /**
   * A Move to that produces no path warns once per actor and reason per session, so a Move to
   * in a loop does not flood the Session Report.
   */
  private warnMove(actor: Actor, code: MoveFailure): void {
    if (this.warnsFirst(`${actor.guid}:${code}`)) this.host.warnActor(actor, code, MOVE_FAILURE_MESSAGES[code](this.host.actorName(actor)));
  }

  private warnsFirst(key: string): boolean {
    if (this.warned.has(key)) return false;
    this.warned.add(key);
    return true;
  }

  /**
   * `checkRoute` for a new destination. A target followed with a Move to each tick moves it in small steps, for which
   * the route is asked every `ROUTE_CHECK_TICKS` and is null in between; each agent has its own turn, so a crowd sent
   * together does not ask in one tick.
   */
  private followedRoute(nav: NavigationBackend, actor: Actor, agentId: string, destination: NavPoint): boolean | null {
    const last = this.routeChecks.get(actor.guid);
    const from = this.navTargetByActor.get(actor.guid);
    // A mesh that is being built is another one each tick: the turns hold then too, also for the same destination.
    const building = this.ground !== null && this.ground.mesh.building;
    if (last && from && last.nav === nav && (building || last.revision === nav.navMeshRevision()) &&
      (building || last.x !== destination.x || last.y !== destination.y || last.z !== destination.z) &&
      Math.hypot(destination.x - from.x, destination.y - from.y, destination.z - from.z) <= DEFAULT_MOVE_TO_ACCEPT_RADIUS) {
      const round = (tick: number) => Math.floor((tick + last.turn) / ROUTE_CHECK_TICKS);
      if (round(this.host.tickIndex()) === round(last.tick)) return null;
    }
    return this.checkRoute(nav, actor, agentId, destination);
  }

  /**
   * Whether a route leads from the agent to `destination`; warns once when none does (another
   * island of the NavMesh, or a blocker closed the way or the destination itself), and the crowd still walks it as
   * close as it can get. Asked once per
   * destination, backend and navmesh revision, so a Move to repeated every tick pays for one path query.
   * Null while none does but tiles of a Dynamic NavMesh near the straight way were never built: it may lead over one.
   */
  private checkRoute(nav: NavigationBackend, actor: Actor, agentId: string, destination: NavPoint): boolean | null {
    const revision = nav.navMeshRevision();
    const last = this.routeChecks.get(actor.guid);
    if (last && last.nav === nav && last.revision === revision &&
      last.x === destination.x && last.y === destination.y && last.z === destination.z) return last.reachable;
    const start = nav.agentPosition(agentId);
    if (!start) return true;
    // A route ends at the ground nearest to the destination, which may be too far from it to arrive.
    const end = nav.findPath(start, destination).at(-1);
    const arrives = !!end && Math.hypot(end.x - destination.x, end.z - destination.z) <= DEFAULT_MOVE_TO_ACCEPT_RADIUS;
    const reachable = !arrives && this.ground && (this.ground.gathering || this.ground.mesh.routeUnknown(start, destination)) ? null : arrives;
    this.routeChecks.set(actor.guid, {
      nav, revision, x: destination.x, y: destination.y, z: destination.z, reachable,
      tick: this.host.tickIndex(), turn: last?.turn ?? this.nextRouteTurn++ % ROUTE_CHECK_TICKS,
    });
    if (reachable === false) this.warnMove(actor, "nav.unreachable");
    return reachable;
  }

  /**
   * A graph Move to: sends the actor as `setAgentTarget` does and, when `track`ed (its On Finished
   * is wired), returns the handle `waitMove` finishes with the outcome; 0 otherwise. A move that
   * cannot start is Failed, reported in the next tick like every other outcome. `onceSpawned` keeps
   * the start of an actor that has yet to enter the world, and answers whether it did.
   */
  beginMove(actorGuid: string | null, destination: NavPoint, track: boolean, onceSpawned?: (start: () => void) => boolean): number {
    if (!track && !onceSpawned) {
      if (actorGuid !== null) this.setAgentTarget(actorGuid, destination);
      return 0;
    }
    const request: MoveRequest | null = track ? { actorGuid: actorGuid ?? "", tick: this.host.tickIndex(), result: null, waits: [] } : null;
    const to = { ...destination };
    const start = () => {
      const started = actorGuid !== null && this.setAgentTarget(actorGuid, to);
      if (!request) return;
      if (started && actorGuid) this.activeMoves.set(actorGuid, request);
      else request.result = "Failed";
    };
    if (!onceSpawned?.(start)) start();
    if (!request) return 0;
    const handle = this.nextMoveHandle++;
    this.moveRequests.set(handle, request);
    return handle;
  }

  /**
   * How move `handle` ended: its result once it was reported (`settleMoves`), else a wait that
   * settles in a later tick. A move whose actor left settles as None, for which On Finished does not run. The graph of an
   * actor that left (`waiter`: the actor that waits) ends there, and what waits for that graph goes on.
   */
  waitMove(handle: number, waiter: string | null = null): PromiseLike<MoveToResult> | MoveToResult {
    const request = this.moveRequests.get(handle);
    if (!request) return "Failed";
    return TickWait.start<MoveToResult>((resolve) => {
      request.waits.push({ resolve, waiter });
    });
  }

  /** The actor's current move, if one is tracked, ends with `result` (reported by the next `settleMoves`). */
  private endMove(actorGuid: string, result: Exclude<MoveToResult, "None">): void {
    const request = this.activeMoves.get(actorGuid);
    if (!request) return;
    this.activeMoves.delete(actorGuid);
    request.result = result;
  }

  /**
   * The actor left: its moves end without a result, so their On Finished never runs. Another actor's graph that waited
   * on one (a loop over the units it sends) goes on. What the actor's own graphs wait for ends too, whoever walks.
   */
  private dropMoves(actorGuid: string): void {
    this.activeMoves.delete(actorGuid);
    // A copy: a loop that goes on may send the departed actor again at once, which is a request for the next tick.
    for (const [handle, request] of [...this.moveRequests]) {
      const walked = request.actorGuid === actorGuid;
      if (walked) this.moveRequests.delete(handle);
      for (const wait of request.waits.splice(0)) {
        if (wait.waiter === actorGuid) this.departedWaits.push(wait.resolve);
        else if (walked) wait.resolve("None");
        else request.waits.push(wait);
      }
    }
  }

  /**
   * Once per tick, after the crowd step: a walk whose agent arrived within the accept radius succeeds, and one with no
   * route fails once its agent stops short, which its tracked move reports. Then every move that ended in an
   * earlier tick hands its result to its On Finished.
   */
  settleMoves(): void {
    for (const resolve of this.departedWaits.splice(0)) resolve("None");
    const { nav } = this;
    if (nav) for (const [actorGuid, walk] of this.navTargetByActor) {
      const outcome = walk.ended || walk.waits ? null : this.walkOutcome(nav, actorGuid, walk);
      if (!outcome) continue;
      // Without an On Finished to tell, a stranded agent goes on should a way open later.
      walk.ended = !walk.task && (outcome === "Success" || this.activeMoves.has(actorGuid));
      // The crowd keeps a target it cannot reach, and would take the agent there once the way opens.
      if (walk.ended && outcome === "Failed") nav.stopAgent(this.navAgentByActor.get(actorGuid)!);
      this.endMove(actorGuid, outcome);
    }
    if (this.moveRequests.size === 0) return;
    const tick = this.host.tickIndex();
    for (const [handle, request] of this.moveRequests) {
      if (request.result === null || request.tick >= tick) continue;
      this.moveRequests.delete(handle);
      const result = request.result;
      for (const { resolve } of request.waits.splice(0)) resolve(result);
    }
  }

  private walkOutcome(nav: NavigationBackend, actorGuid: string, walk: AgentWalk): "Success" | "Failed" | null {
    const agentId = this.navAgentByActor.get(actorGuid);
    const actor = this.host.world().findActor(actorGuid);
    const position = this.navAgentPoint;
    if (!agentId || !actor || !nav.agentPositionInto(agentId, position)) return null;
    if (Math.hypot(position.x - walk.x, position.z - walk.z) <= DEFAULT_MOVE_TO_ACCEPT_RADIUS) return "Success";
    if (!nav.agentOnNavMesh(agentId)) {
      // A blocker covers its ground. It goes on once that is free again (`returnToGround`).
      walk.still += 1;
      if (walk.still === MOVE_STILL_TICKS) this.warnMove(actor, "nav.agent_off_navmesh");
      return null;
    }
    // Detour lets the agent of a target it dropped walk on the way it was heading.
    if (!nav.agentHasTarget(agentId)) nav.stopAgent(agentId);
    const velocity = this.navAgentVelocity;
    if (nav.agentVelocityInto(agentId, velocity) && Math.hypot(velocity.x, velocity.z) > MOVE_STOPPED_SPEED) {
      walk.moved = true;
      walk.still = 0;
      return null;
    }
    walk.still += 1;
    // Without a route it has stopped at the end of its partial path, or was never able to leave. With one it waits its
    // turn in the crowd; that, and being stranded, only a change of the navmesh can end, so it is asked now and then.
    const revision = nav.navMeshRevision();
    if (walk.reachable || walk.stranded ? walk.still % MOVE_STILL_TICKS !== 0 || walk.revision === revision
      : !walk.moved && walk.still <= MOVE_STILL_TICKS) return null;
    // Each tile built is a new navmesh to ask about, so a walk that may yet get a route asks now and then, not every tick.
    if (walk.reachable === null && this.ground && this.ground.mesh.building && walk.still % MOVE_STILL_TICKS !== 0) return null;
    const kept = walk.reachable === null && walk.revision === revision;
    walk.revision = revision;
    walk.reachable = this.checkRoute(nav, actor, agentId, walk);
    if (walk.reachable === null && this.ground && this.outOfPatience(walk)) {
      walk.reachable = false;
      this.warnMove(actor, "nav.unreachable");
    }
    walk.stranded = walk.reachable === false;
    if (walk.stranded) return "Failed";
    if (kept) return null;
    // The crowd lets go of a destination that was covered meanwhile, or takes the ground beside it.
    nav.setAgentTarget(agentId, walk);
    return null;
  }

  /** The corners of the way between the points of the navmesh nearest to `from` and `to`; empty without one or the other. */
  findPath(from: NavPoint, to: NavPoint): NavPoint[] {
    const { nav } = this;
    // Detour keeps the height its ends are given.
    const start = nav?.closestPoint(this.toNav(from)), end = nav?.closestPoint(this.toNav(to));
    if (!nav || !start || !end) return [];
    return nav.findPath(start, end).map((point) => this.fromNav(point, from.z));
  }

  closestNavigablePoint(point: NavPoint): NavPoint | null {
    if (!this.nav) return null;
    const closest = this.nav.closestPoint(this.toNav(point));
    return closest ? this.fromNav(closest, point.z) : null;
  }

  randomPointInRadius(center: NavPoint, radius: number): NavPoint | null {
    if (!this.nav) return null;
    const point = this.nav.randomPointInRadius(this.toNav(center), radius, this.drawPointValue);
    return point ? this.fromNav(point, center.z) : null;
  }

  addObstacle(kind: NavObstacleKind, pose: NavPoint, size: NavPoint): string {
    if (!this.nav) return "";
    const at = this.toNavObstaclePose(pose), extent = this.toNavObstacleSize(size);
    if (this.ground) {
      const has = (value: number) => Number.isFinite(value) && value !== 0;
      if ([at.x, at.y, at.z].every(Number.isFinite) && has(extent.x) && has(extent.y) && has(extent.z)) {
        return this.ground.addObstacle(kind, at, { x: Math.abs(extent.x), y: Math.abs(extent.y), z: Math.abs(extent.z) });
      }
      const { code, reason } = OBSTACLE_FAILURES.size;
      if (this.warnsFirst(`:${code}`)) this.host.warnScene(code, `Add Obstacle blocks nothing: ${reason}`);
      return "";
    }
    return this.nav.addObstacle(kind, at, extent, 0, (refusal) => {
      if (refusal === "no-tile-cache") return this.warnNoObstacles();
      const { code, reason } = OBSTACLE_FAILURES[refusal];
      if (this.warnsFirst(`:${code}`)) this.host.warnScene(code, `Add Obstacle blocks nothing: ${reason}`);
    });
  }

  removeObstacle(id: string): void {
    if (this.ground) this.ground.removeObstacle(id);
    else this.nav?.removeObstacle(id);
  }

  /** Stop Movement, or a Behaviour Tree's own stop: the actor's tracked move ends Aborted. */
  stopAgent(actorGuid: string): void {
    this.endMove(actorGuid, "Aborted");
    this.haltAgent(actorGuid);
  }

  private haltAgent(actorGuid: string): void {
    this.navTargetByActor.delete(actorGuid);
    if (this.navSteeredActors.delete(actorGuid)) {
      this.host.physics().setActorLinearVelocity(actorGuid, { x: 0, z: 0 });
    }
    const agentId = this.navAgentByActor.get(actorGuid);
    if (!agentId || !this.nav) return;
    this.nav.stopAgent(agentId);
    this.emitDebug(true);
  }

  /**
   * A departing actor's agent and requests leave with it, so an actor that
   * later reuses its guid (a reloaded Scene or Save Game actor) starts fresh.
   */
  retireActor(actor: Actor): void {
    this.forgetDeparted(actor);
  }

  /** A script-destroyed actor's slot returns after the World removed it. */
  releaseSlot(_slotId: number, owner: Actor | undefined): void {
    if (owner) this.forgetDeparted(owner);
  }

  private forgetDeparted(actor: Actor): void {
    const live = this.host.world().findActor(actor.guid);
    if (!live || live === actor) this.removeActor(actor.guid);
  }

  /** A streamed actor left its instance: drop its agent and pending request. */
  removeActor(actorGuid: string): void {
    const agent = this.navAgentByActor.get(actorGuid);
    if (agent) this.nav?.removeAgent(agent);
    this.navAgentByActor.delete(actorGuid);
    this.agentChanges++;
    this.navTargetByActor.delete(actorGuid);
    this.routeChecks.delete(actorGuid);
    this.dropMoves(actorGuid);
    this.navFacingRequests.delete(actorGuid);
    this.navSteeredActors.delete(actorGuid);
    // A departed blocker stops carving and pricing the navmesh.
    this.dropBlocker(actorGuid);
    if (this.navCostVolumes.delete(actorGuid)) this.nav?.removeCostVolume(actorGuid);
  }

  /**
   * Rotate to Face on a crowd agent: an idle agent takes this heading (radians,
   * Rotate to Face's convention) on the next crowd tick; a moving one faces
   * its velocity instead.
   */
  faceYaw(actorGuid: string, yawRad: number): void {
    if (this.navAgentByActor.has(actorGuid)) {
      this.navFacingRequests.set(actorGuid, yawRad);
    }
  }

  private toNav(point: NavPoint): NavPoint {
    return this.plane === "xy" ? worldToRecast(point) : point;
  }

  /** The X/Y plane is flat, so a point on it takes the Z (`depth`, a Z-Order) of whoever asks. */
  private fromNav(point: NavPoint, depth = 0): NavPoint {
    return this.plane === "xy" ? { ...recastToWorld(point), z: depth } : point;
  }

  /** Recast obstacle pose: on the X/Y plane it sits on a `NAV_2D_WALL_HEIGHT`-tall volume standing on the walk plane. */
  private toNavObstaclePose(point: NavPoint): NavPoint {
    if (this.plane !== "xy") return point;
    const recast = worldToRecast(point);
    return { x: recast.x, y: NAV_2D_WALL_HEIGHT / 2, z: recast.z };
  }

  /** Recast obstacle size: on the X/Y plane (width, height) → Recast (X, up = `NAV_2D_WALL_HEIGHT`, Z). */
  private toNavObstacleSize(size: NavPoint): NavPoint {
    if (this.plane !== "xy") return size;
    return { x: Math.abs(size.x), y: NAV_2D_WALL_HEIGHT, z: Math.abs(size.y) };
  }

  private clearAgents(): void {
    if (this.nav) {
      for (const agentId of this.navAgentByActor.values()) {
        this.nav.removeAgent(agentId);
      }
    }
    this.navAgentByActor.clear();
    this.agentChanges++;
    this.navFacingRequests.clear();
    this.navTargetByActor.clear();
    this.routeChecks.clear();
    // Its actors left with the Scene, or the navmesh they walked was replaced: nothing reports their moves.
    this.activeMoves.clear();
    this.moveRequests.clear();
    this.firstLiveMove = this.nextMoveHandle;
    this.navSteeredActors.clear();
  }

  /** A replaced navmesh drops its crowd; stop the horizontal velocity it was steering. */
  private releaseSteering(): void {
    for (const actorGuid of this.navSteeredActors) {
      this.host.physics().setActorLinearVelocity(actorGuid, { x: 0, z: 0 });
    }
    this.navSteeredActors.clear();
  }

  /** Blocker obstacles and cost volumes belong to the navmesh they were added to. */
  private forgetBlockers(): void {
    this.dynamicBlockers.clear();
    this.navCostVolumes.clear();
  }

  /**
   * Physics steering covers bodies of a 3D main world walking an X/Z navmesh.
   * On an X/Y navmesh, in a 2D world, or in a Scene Layer (whose body lives in
   * the layer's own world), an agent follows the crowd pose like a kinematic one.
   */
  private isDynamicNavActor(actor: Actor): boolean {
    if (this.plane !== "xz" || this.host.worldKind() !== "3d" || actor.sceneLayerId) return false;
    const rigid = actor.components.find(
      (component) => component.classId === "RigidBodyComponent" && !component.destroyed,
    );
    if (!rigid) return false;
    // The parse reads only `motionType` for this answer; every agent asks every tick.
    const motionType = rigid.getVariable("motionType");
    let cached = this.dynamicRigidBodies.get(rigid);
    if (!cached || !Object.is(cached.motionType, motionType)) {
      cached = { motionType, dynamic: parseRigidBodyProperties({ motionType }).motionType === "dynamic" };
      this.dynamicRigidBodies.set(rigid, cached);
    }
    return cached.dynamic;
  }

  /** The Nav Agent's height, parsed as `parseNavAgentParams` does; Behaviour Tree Move to asks each tick. */
  private navAgentHeight(component: ActorComponent | undefined): number {
    if (!component) return parseNavAgentParams({}).height;
    const height = component.getVariable("height");
    let cached = this.navAgentHeights.get(component);
    if (!cached || !Object.is(cached.height, height)) {
      cached = { height, value: parseNavAgentParams({ height }).height };
      this.navAgentHeights.set(component, cached);
    }
    return cached.value;
  }

  /** Current pose through the actor's own chain of live parents. */
  private navActorWorldPosition(actor: Actor): NavPoint {
    const world = this.host.world();
    return actorChainWorldTransform(actor, (guid) => world.findActor(guid))?.position ?? actor.transform.position;
  }

  /**
   * Resolve an actor through the frame index of live actors by guid. An
   * indexed actor destroyed since the index was built falls back to the live
   * World's answer (`World.findActor`).
   */
  private navFrameActor(index: ReadonlyMap<string, Actor>, guid: string): Actor | undefined {
    const world = this.host.world();
    const indexed = index.get(guid);
    if (indexed && !indexed.destroyed && indexed.world === world) return indexed;
    return world.findActor(guid);
  }

  /**
   * Compose NavAgent actors and their ancestors through the crowd tick's
   * frame index, not the whole world. The poses belong to the composer and
   * change on the next tick.
   */
  private navAgentWorldTransforms(): ActorTransformMap {
    const agents = this.navAgentActors;
    agents.length = 0;
    for (const actor of componentOwners(this.host.world(), "NavAgentComponent")) {
      if (hasLiveNavAgent(actor)) agents.push(actor);
    }
    try {
      return this.navAgentPoses.compose(this.navFrameLookup, agents);
    } finally {
      agents.length = 0;
    }
  }

  registerAgents(
    transforms: ActorTransformMap = actorWorldTransforms(this.host.world().getActors()),
  ): void {
    if (!this.nav) return;
    const world = this.host.world();
    let pending = false;
    // Only a NavAgentComponent owner can register, and the index lists those in world order.
    for (const actor of componentOwners(world, "NavAgentComponent")) {
      if (this.registerAgent(actor, transforms)) pending = true;
    }
    // Nothing left to try: until the structure changes or an agent leaves, a crowd tick has none to register.
    this.agentsSettled = pending ? null : { revision: world.structuralRevision, agents: this.agentChanges, nav: this.nav };
  }

  /** The crowd tick's registration: skipped while every owner that can have an agent has one. */
  private registerPendingAgents(transforms: ActorTransformMap): void {
    const settled = this.agentsSettled;
    if (settled && settled.nav === this.nav && settled.revision === this.host.world().structuralRevision &&
      settled.agents === this.agentChanges) return;
    this.registerAgents(transforms);
  }

  /** Registers `actor`'s agent; true when it has none yet but may get one later (not ready, or no reachable point). */
  private registerAgent(
    actor: Actor,
    transforms?: ReadonlyMap<string, Transform>,
  ): boolean {
    if (!this.nav || actor.destroyed) return false;
    if (!this.host.streamActorReady(actor)) return true;
    if (this.navAgentByActor.has(actor.guid)) return false;
    // Agents are keyed by guid and belong to the live actor holding it.
    if (this.host.world().findActor(actor.guid) !== actor) return false;
    const component = actor.components.find(
      (entry) => entry.classId === "NavAgentComponent" && !entry.destroyed,
    );
    if (!component) return false;
    const params = parseNavAgentParams(
      Object.fromEntries(component.variables),
    );
    const world = this.toNav(transforms?.get(actor.guid)?.position ?? this.navActorWorldPosition(actor));
    const position = this.isDynamicNavActor(actor) ? this.nav.closestPoint(world) : world;
    if (!position) return true;
    const id = this.nav.addAgent(position, params);
    if (!id) return true;
    this.navAgentByActor.set(actor.guid, id);
    this.agentChanges++;
    // What is known of its route was asked from where it left the crowd.
    this.routeChecks.delete(actor.guid);
    const target = this.navTargetByActor.get(actor.guid);
    if (target && !target.ended && !target.waits) {
      target.reachable = null;
      target.stranded = false;
      target.still = 0;
      if (this.nav.setAgentTarget(id, target)) target.revision = this.nav.navMeshRevision();
    }
    return false;
  }

  /**
   * A script placed the actor (Set Actor Location, Teleport, Move Character): the crowd goes on from there toward the
   * same destination instead of putting it back. A turn alone leaves the agent.
   */
  placeAgent(actor: Actor): void {
    const nav = this.nav;
    const agentId = this.navAgentByActor.get(actor.guid);
    if (!nav || !agentId || this.host.world().findActor(actor.guid) !== actor) return;
    const placed = this.navActorWorldPosition(actor);
    const at = nav.agentPosition(agentId);
    if (at) {
      const { x, y, z } = this.fromNav(at);
      const depth = this.plane === "xy" ? 0 : z - placed.z;
      if (Math.hypot(x - placed.x, y - placed.y, depth) <= PLACED_TOLERANCE) return;
      if (nav.agentOnNavMesh(agentId) && this.keepsPlace(nav, actor, at, this.toNav(placed)) && nav.syncAgentPosition(agentId, this.toNav(placed))) {
        // Detour would take an agent whose move has ended back to where it ended.
        if (this.navTargetByActor.get(actor.guid)?.ended) nav.stopAgent(agentId);
        return;
      }
    }
    // Detour moves an agent only along its corridor, so a placed one joins the crowd anew.
    this.rejoinCrowd(nav, actor, agentId);
  }

  /** Takes the agent out of the crowd and adds it where its actor is, on its way to the same destination. */
  private rejoinCrowd(nav: NavigationBackend, actor: Actor, agentId: string): void {
    nav.removeAgent(agentId);
    this.navAgentByActor.delete(actor.guid);
    this.agentChanges++;
    this.registerAgent(actor);
    const walk = this.navTargetByActor.get(actor.guid);
    const joined = this.navAgentByActor.get(actor.guid);
    if (!walk || walk.ended || walk.waits || !joined) return;
    walk.reachable = this.checkRoute(nav, actor, joined, walk);
  }

  /**
   * Detour takes an agent whose ground was closed, with none in reach, out of the walk and never looks again. Once the
   * navmesh changed, each such agent with ground under it joins the crowd again.
   */
  private returnAgentsToGround(nav: NavigationBackend): void {
    const revision = nav.navMeshRevision();
    if (this.groundChecked?.nav === nav && this.groundChecked.revision === revision) return;
    this.groundChecked = { nav, revision };
    // Apart from the map, since an agent that joins again is a new entry of it.
    let lost: string[] | null = null;
    for (const [actorGuid, agentId] of this.navAgentByActor) if (!nav.agentOnNavMesh(agentId)) (lost ??= []).push(actorGuid);
    if (lost) for (const actorGuid of lost) {
      const actor = this.navFrameLookup(actorGuid);
      if (actor && !actor.destroyed && !this.isDynamicNavActor(actor)) this.returnToGround(nav, actor);
    }
  }

  private returnToGround(nav: NavigationBackend, actor: Actor): void {
    const agentId = this.navAgentByActor.get(actor.guid);
    const at = agentId && !nav.agentOnNavMesh(agentId) ? nav.agentPosition(agentId) : null;
    if (!agentId || !at) return;
    const component = actor.components.find((entry) => entry.classId === "NavAgentComponent" && !entry.destroyed);
    const params = parseNavAgentParams(Object.fromEntries(component?.variables ?? []));
    const { radius, height } = params;
    const ground = nav.agentGround(at, params);
    if (!ground) return;
    // Under it, not beside it or a storey below.
    if (Math.hypot(ground.x - at.x, ground.z - at.z) > radius || Math.abs(ground.y - at.y) > height) return;
    this.rejoinCrowd(nav, actor, agentId);
  }

  /**
   * Whether an agent at `at` put at `placed` is still in its place: the navmesh under it lies within its own radius,
   * straight over the mesh. It then keeps its speed and route, which joining the crowd anew resets, so a script may nudge
   * it or set its height every tick. A wall, a gap or another floor between the two makes it a teleport.
   */
  private keepsPlace(nav: NavigationBackend, actor: Actor, at: NavPoint, placed: NavPoint): boolean {
    const spot = nav.closestPoint(placed);
    const component = actor.components.find((entry) => entry.classId === "NavAgentComponent" && !entry.destroyed);
    const { radius } = parseNavAgentParams({ radius: component?.getVariable("radius") });
    if (!spot || Math.hypot(spot.x - at.x, spot.y - at.y, spot.z - at.z) > radius) return false;
    const corners = nav.findPath(at, spot).length;
    return corners === 1 || corners === 2;
  }

  updateAgentParams(actor: Actor): void {
    const agentId = this.navAgentByActor.get(actor.guid);
    if (!agentId || !this.nav) return;
    const component = actor.components.find(
      (entry) => entry.classId === "NavAgentComponent" && !entry.destroyed,
    );
    if (!component) return;
    this.nav.updateAgent(
      agentId,
      parseNavAgentParams(Object.fromEntries(component.variables)),
    );
  }

  /**
   * Applies every live blocker now: before the first crowd tick, and once a streamed Scene is ready. From then on each
   * tick carves and moves the Dynamic ones (`syncNavBlockers`); a static Cost blocker stays as it is here.
   */
  registerObstacles(): void {
    if (!this.nav) return;
    // A Dynamic NavMesh follows blockers as it does all ground; only a streamed Scene's actors have waited until now.
    if (this.ground) {
      this.ground.streamReady();
      return;
    }
    // Streamed instances keep the main Scene's navigation costs.
    this.applyCostVolumes((actor, props) => props.area === "cost" && !this.host.isStreamActor(actor));
    this.syncObstacles(this.nav);
  }

  /** Such a bake takes no obstacle at all, so one warning stands for all of a Scene's. */
  private warnNoObstacles(): void {
    if (!this.warnsFirst(`${this.navSceneGuid}:nav.no_dynamic_obstacles`)) return;
    this.host.warnScene("nav.no_dynamic_obstacles", "Dynamic NavMesh Blockers and Add Obstacle block nothing: the NavMesh was baked " +
      "as Static. Set its Type to Dynamic Obstacles and bake the NavMesh again.");
  }

  /** A blocker that cannot be carved warns once per actor and reason per session. */
  private warnBlocker(actor: Actor, code: ObstacleFailure, reason: string): void {
    if (!this.warnsFirst(`${actor.guid}:${code}`)) return;
    this.host.warnActor(actor, code, `NavMesh Blocker: "${this.host.actorName(actor)}" blocks nothing: ${reason}`);
  }

  private blockerProperties(actor: Actor): NavMeshBlockerProperties | null {
    const component = actor.components.find(
      (entry) => entry.classId === "NavMeshBlockerComponent" && !entry.destroyed,
    );
    return component ? this.blockerSettings.get(component) : null;
  }

  /**
   * Cost volumes price the world AABB of the blocker's volume. A blocker whose
   * kind, cost and pose (compared by value; transforms are mutated in place)
   * match what the backend last received skips rebuilding the volume.
   */
  private applyCostVolume(actor: Actor, props: NavMeshBlockerProperties, transform: Transform): void {
    const applied = this.navCostVolumes.get(actor.guid);
    if (applied && applied.kind === props.kind && applied.cost === props.cost && sameBlockerPose(applied.pose, transform)) {
      applied.actor = actor;
      return;
    }
    const aabb = rotatedBoxWorldAabb(
      [transform.position.x, transform.position.y, transform.position.z],
      [transform.rotation.x, transform.rotation.y, transform.rotation.z, transform.rotation.w],
      [transform.scale.x, transform.scale.y, transform.scale.z],
    );
    this.nav?.applyCostVolume({
      id: actor.guid,
      kind: props.kind,
      pose: this.toNavObstaclePose(aabb.center),
      size: this.toNavObstacleSize(aabb.size),
      cost: props.cost,
      baked: !props.dynamic,
    });
    // Recorded only once the backend accepted the volume; it throws when out of cost areas.
    const record = applied ?? { actor, kind: props.kind, cost: props.cost, pose: new Float64Array(BLOCKER_POSE_LENGTH) };
    Object.assign(record, { actor, kind: props.kind, cost: props.cost });
    storeBlockerPose(record.pose, transform);
    this.navCostVolumes.set(actor.guid, record);
  }

  /**
   * A tile-cache obstacle for a blocker's world volume. An upright volume
   * (turned only about the walk plane's normal) keeps its shape and yaw;
   * any tilt falls back to a box over its world AABB.
   */
  private blockerObstacle(
    kind: NavObstacleKind,
    transform: Transform,
  ): { kind: NavObstacleKind; pose: NavPoint; size: NavPoint; yaw: number } {
    const { x, y, z, w } = normalizedQuat(transform.rotation);
    const twoD = this.plane === "xy";
    if (Math.abs(x) < UPRIGHT_EPSILON && Math.abs(twoD ? y : z) < UPRIGHT_EPSILON) {
      const turn = 2 * Math.atan2(twoD ? z : y, w);
      return {
        kind,
        pose: this.toNavObstaclePose(transform.position),
        size: this.toNavObstacleSize({
          x: Math.abs(transform.scale.x) * NAV_BLOCKER_UNIT_SIZE,
          y: Math.abs(transform.scale.y) * NAV_BLOCKER_UNIT_SIZE,
          z: Math.abs(transform.scale.z) * NAV_BLOCKER_UNIT_SIZE,
        }),
        // Recast turns about +Y; a 2D turn about +Z maps onto it reversed.
        yaw: twoD ? -turn : turn,
      };
    }
    const aabb = rotatedBoxWorldAabb(
      [transform.position.x, transform.position.y, transform.position.z],
      [x, y, z, w],
      [transform.scale.x, transform.scale.y, transform.scale.z],
    );
    return {
      kind: "box",
      pose: this.toNavObstaclePose(aabb.center),
      size: this.toNavObstacleSize(aabb.size),
      yaw: 0,
    };
  }

  /** Applies every blocker as it is now: its pose, size, Kind, Area and Cost. */
  private syncNavBlockers(nav: NavigationBackend): void {
    this.syncObstacles(nav);
    for (const [actorGuid, { actor }] of this.navCostVolumes) {
      if (this.navFrameLookup(actorGuid) === actor && !actor.destroyed && this.blockerProperties(actor)?.area === "cost") continue;
      nav.removeCostVolume(actorGuid);
      this.navCostVolumes.delete(actorGuid);
    }
    this.applyCostVolumes((actor, props) => props.area === "cost" && props.dynamic && !this.host.isStreamActor(actor));
  }

  private applyCostVolumes(applies: (actor: Actor, props: NavMeshBlockerProperties) => boolean): void {
    const blockers: Array<{ actor: Actor; props: NavMeshBlockerProperties }> = [];
    for (const actor of componentOwners(this.host.world(), "NavMeshBlockerComponent")) {
      if (actor.destroyed || !this.host.streamActorReady(actor)) continue;
      const props = this.blockerProperties(actor);
      if (props && applies(actor, props)) blockers.push({ actor, props });
    }
    if (blockers.length === 0) return;
    const transforms = this.navCostVolumePoses.compose(this.navFrameLookup, blockers.map((entry) => entry.actor));
    for (const { actor, props } of blockers) {
      this.applyCostVolume(actor, props, transforms.get(actor.guid) ?? actor.transform);
    }
  }

  /**
   * The one place that knows the live Dynamic Unwalkable blockers, wherever they came from: the Scene, a streamed one or
   * a script. Each keeps an obstacle that goes along with it; one the navmesh refused is tried again when it changes or
   * enough places come free.
   */
  private syncObstacles(nav: NavigationBackend): void {
    const live = this.dynamicBlockerActors;
    live.length = 0;
    for (const actor of componentOwners(this.host.world(), "NavMeshBlockerComponent")) {
      if (actor.destroyed || !this.host.streamActorReady(actor) || this.navFrameLookup(actor.guid) !== actor) continue;
      const props = this.blockerProperties(actor);
      if (props?.dynamic && props.area === "unwalkable") live.push(actor);
    }
    this.blockerPass += 1;
    for (const actor of live) {
      const blocker = this.dynamicBlockers.get(actor.guid);
      if (blocker?.actor === actor) blocker.pass = this.blockerPass;
    }
    // The ones that left give their places back before the others ask for some.
    for (const [actorGuid, blocker] of this.dynamicBlockers) if (blocker.pass !== this.blockerPass) this.dropBlocker(actorGuid);
    if (live.length === 0) return;
    const transforms = this.navObstaclePoses.compose(this.navFrameLookup, live);
    for (const actor of live) this.carveBlocker(nav, actor, transforms.get(actor.guid) ?? actor.transform);
    live.length = 0;
  }

  private dropBlocker(actorGuid: string): void {
    const blocker = this.dynamicBlockers.get(actorGuid);
    if (blocker?.id) this.nav?.removeObstacle(blocker.id);
    this.dynamicBlockers.delete(actorGuid);
  }

  private carveBlocker(nav: NavigationBackend, actor: Actor, transform: Transform): void {
    const { kind } = this.blockerProperties(actor)!;
    const carried = this.carriedByAgent(actor);
    let blocker = this.dynamicBlockers.get(actor.guid);
    if (blocker && blocker.kind === kind && blocker.carried === carried && sameBlockerPose(blocker.pose, transform) &&
      (blocker.id || nav.freeObstaclePlaces() < blocker.needs)) return;
    if (!blocker) {
      blocker = { actor, id: "", kind, pose: new Float64Array(BLOCKER_POSE_LENGTH), carried, needs: Infinity, pass: this.blockerPass };
      this.dynamicBlockers.set(actor.guid, blocker);
    }
    const { id } = blocker;
    Object.assign(blocker, { id: "", kind, carried, needs: Infinity });
    storeBlockerPose(blocker.pose, transform);
    if (carried) {
      if (id) nav.removeObstacle(id);
      this.warnBlocker(actor, "nav.blocker_on_agent", BLOCKER_ON_AGENT);
      return;
    }
    const obstacle = this.blockerObstacle(kind, transform);
    const refused: NavObstacleRefused = (refusal, places) => {
      if (refusal === "full") blocker.needs = places;
      // One scaled to nothing blocks nothing by its author's wish.
      if (refusal === "size" && blocker.pose.every(Number.isFinite)) return;
      if (refusal === "no-tile-cache") return this.warnNoObstacles();
      const { code, reason } = OBSTACLE_FAILURES[refusal];
      this.warnBlocker(actor, code, reason);
    };
    if (!id) blocker.id = nav.addObstacle(obstacle.kind, obstacle.pose, obstacle.size, obstacle.yaw, refused);
    else if (nav.moveObstacle(id, obstacle.kind, obstacle.pose, obstacle.size, obstacle.yaw, refused)) blocker.id = id;
  }

  /** Whether `actor` or an actor it is attached to, however far up, has a Nav Agent. */
  private carriedByAgent(actor: Actor): boolean {
    if (hasLiveNavAgent(actor)) return true;
    const seen = new Set([actor.guid]);
    for (let guid = actorParentGuid(actor); guid && !seen.has(guid);) {
      seen.add(guid);
      const parent = this.navFrameLookup(guid);
      if (!parent) return false;
      if (hasLiveNavAgent(parent)) return true;
      guid = actorParentGuid(parent);
    }
    return false;
  }

  /** One crowd step; `dtSeconds` is the tick's captured step. */
  tickCrowd(actors: ReadonlyMap<string, Actor>, dtSeconds: number): void {
    if (!this.nav) return;
    this.navFrameIndex = actors;
    try {
      this.stepCrowd(this.nav, actors, dtSeconds);
    } finally {
      this.navFrameIndex = NO_ACTORS;
      this.navPosedActors.length = 0;
      this.navPosedDepth.clear();
      this.navParentWorld.clear();
    }
  }

  private stepCrowd(nav: NavigationBackend, actors: ReadonlyMap<string, Actor>, dtSeconds: number): void {
    if (this.ground) this.tickGround(nav, this.ground);
    else this.syncNavBlockers(nav);
    this.returnAgentsToGround(nav);
    const worldTransforms = this.navAgentWorldTransforms();
    this.registerPendingAgents(worldTransforms);
    const physicalAgents = this.navPhysicalAgents;
    physicalAgents.clear();
    let removed = false;
    for (const [actorGuid, agentId] of this.navAgentByActor) {
      const actor = this.navFrameActor(actors, actorGuid);
      if (!actor || actor.destroyed || !this.host.streamActorReady(actor) || !hasLiveNavAgent(actor)) {
        // A destroyed actor's move reports nothing; one that lost its Nav Agent fails.
        if (!actor || actor.destroyed) this.dropMoves(actorGuid);
        else this.endMove(actorGuid, "Failed");
        this.haltAgent(actorGuid);
        nav.removeAgent(agentId);
        this.navAgentByActor.delete(actorGuid);
        this.agentChanges++;
        this.navFacingRequests.delete(actorGuid);
        removed = true;
        continue;
      }
      if (!this.isDynamicNavActor(actor)) continue;
      const position = worldTransforms.get(actorGuid)?.position ?? actor.transform.position;
      if (nav.syncAgentPosition(agentId, position)) {
        physicalAgents.add(actorGuid);
      } else {
        // Physics may carry an actor away from the mesh (for example a jump).
        // Reattach with the pending target once its physical pose is reachable.
        nav.removeAgent(agentId);
        this.navAgentByActor.delete(actorGuid);
        this.agentChanges++;
        removed = true;
        if (this.navSteeredActors.delete(actorGuid)) {
          this.host.physics().setActorLinearVelocity(actorGuid, { x: 0, z: 0 });
        }
      }
    }
    nav.stepCrowd(dtSeconds);
    const posed = this.navPosedActors;
    const velocity = this.navAgentVelocity;
    let parented = false;
    for (const [actorGuid, agentId] of this.navAgentByActor) {
      const actor = this.navFrameActor(actors, actorGuid);
      if (!actor || actor.destroyed) continue;
      if (physicalAgents.has(actorGuid)) {
        if (this.navTargetByActor.has(actorGuid)) {
          if (!nav.agentVelocityInto(agentId, velocity)) setNavPoint(velocity, 0, 0, 0);
          this.host.physics().setActorLinearVelocity(actorGuid, { x: velocity.x, z: velocity.z });
          this.navSteeredActors.add(actorGuid);
        }
        continue;
      }
      posed.push(actor);
      if (actorParentGuid(actor)) parented = true;
    }
    const lookup = this.navFrameLookup;
    // Parents first, so a child agent resolves against its parent's new pose.
    // Root agents all have depth 0, and the sort is stable, so they keep their order unsorted.
    if (posed.length > 1 && parented) {
      const depth = this.navPosedDepth;
      for (const actor of posed) depth.set(actor, ancestorCount(actor, lookup));
      posed.sort((a, b) => depth.get(a)! - depth.get(b)!);
    }
    const point = this.navAgentPoint;
    for (const actor of posed) {
      const agentId = this.navAgentByActor.get(actor.guid)!;
      if (!nav.agentPositionInto(agentId, point)) continue;
      if (!nav.agentVelocityInto(agentId, velocity)) setNavPoint(velocity, 0, 0, 0);
      // Agents face their movement; an idle agent keeps its facing unless Rotate to Face asked.
      const heading = this.movementHeading(velocity) ?? this.navFacingRequests.get(actor.guid);
      this.navFacingRequests.delete(actor.guid);
      const parentId = actorParentGuid(actor);
      const parent = parentId ? lookup(parentId) : undefined;
      const parentWorld = parent ? actorChainWorldTransform(parent, lookup) : null;
      const rotation = heading !== undefined
        ? this.headingRotation(heading)
        : parentWorld
          ? actorChainWorldTransform(actor, lookup)?.rotation ?? actor.transform.rotation
          : actor.transform.rotation;
      let parentTransforms: ActorTransformMap = NO_TRANSFORMS;
      if (parentId && parentWorld) {
        this.navParentWorld.clear();
        parentTransforms = this.navParentWorld.set(parentId, parentWorld);
      }
      // On the X/Y plane the actor stays at its own depth (its Z-Order).
      const position = this.fromNav(point, (worldTransforms.get(actor.guid) ?? actor.transform).position.z);
      const local = actorLocalPhysicsTransform({ position, rotation }, actor, parentTransforms);
      if (heading !== undefined) writeObservedPose(actor.transform, local.position, local.rotation);
      else writeObservedPosition(actor.transform, local.position.x, local.position.y, local.position.z);
    }
    physicalAgents.clear();
    if (removed) this.emitDebug(true);
  }

  /**
   * Heading from crowd velocity, in Rotate to Face's convention: on X/Z it turns
   * about +Y with +Z forward, on X/Y about +Z with +X forward. None when idle.
   */
  private movementHeading(velocity: NavPoint): number | undefined {
    const heading = this.plane === "xy"
      // Recast Z is world Y: atan2(world y, world x).
      ? facingYawFromVelocity({ x: velocity.z, y: 0, z: velocity.x }, Number.NaN)
      : facingYawFromVelocity(velocity, Number.NaN);
    return Number.isNaN(heading) ? undefined : heading;
  }

  private headingRotation(heading: number): Quat {
    const degrees = (heading * 180) / Math.PI;
    const [x, y, z, w] = eulerDegreesToQuaternion(
      this.plane === "xy" ? [0, 0, degrees] : [0, degrees, 0],
    );
    return { x, y, z, w };
  }

  /**
   * `dest` projected onto the navmesh, or null when it does not reach it. The projection depends only on the point
   * and the navmesh, so a task asking about the same destination over the same backend and navmesh revision reuses
   * its last answer; reading the revision applies pending obstacle and cost changes exactly as the query would.
   */
  private moveDestinationOnNavMesh(memory: Record<string, unknown>, dest: NavPoint): NavPoint | null {
    const nav = this.nav;
    if (!nav) return null;
    const revision = nav.navMeshRevision();
    const last = this.moveProjections.get(memory);
    if (last && last.nav === nav && last.revision === revision &&
      last.x === dest.x && last.y === dest.y && last.z === dest.z) return last.projected;
    const projected = nav.closestPoint(this.toNav(dest));
    this.moveProjections.set(memory, { nav, revision, x: dest.x, y: dest.y, z: dest.z, projected });
    return projected;
  }

  /** Whether another Move to or Stop Movement ended the walk of the task run with this memory. */
  private taskReplaced(actorGuid: string, memory: Record<string, unknown>): boolean {
    const walk = memory.__moveRequested;
    return typeof walk === "number" && walk >= this.firstLiveMove && this.navTargetByActor.get(actorGuid)?.task !== walk;
  }

  /** A MoveTo task ends or is aborted: its actor stops, unless something else sent it on its way since. */
  stopTask(actorGuid: string, memory: Record<string, unknown>): void {
    if (!this.taskReplaced(actorGuid, memory)) this.stopAgent(actorGuid);
    delete memory.__moveRequested;
  }

  /** Behaviour Tree MoveTo / MoveToBlackboardKey task host. A task whose walk was replaced fails, as a graph's is Aborted. */
  tickMoveTo(
    actor: Actor,
    node: { properties?: Record<string, unknown> },
    memory: Record<string, unknown>,
    dest: NavPoint | null,
  ): BtResult {
    if (!dest) {
      this.stopTask(actor.guid, memory);
      return "failure";
    }
    // Ground that is not built yet may be the destination's, so the task waits for it instead of failing.
    const unknown = this.ground !== null && this.hasNavAgent(actor) && this.groundUnknown(this.toNav(dest), GROUND_REACH);
    const target = unknown ? this.toNav(dest) : this.moveDestinationOnNavMesh(memory, dest);
    if (!target) {
      if (this.nav && this.hasNavAgent(actor)) this.warnMove(actor, "nav.destination_off_navmesh");
      else this.warnMoveBlocked(actor);
      this.stopTask(actor.guid, memory);
      return "failure";
    }
    const replaced = this.taskReplaced(actor.guid, memory);
    const previous = navPointFromUnknown(memory.__moveDestination);
    if (!replaced && (!(Number(memory.__moveRequested) >= this.firstLiveMove) || !previous ||
      previous.x !== dest.x || previous.y !== dest.y || previous.z !== dest.z)) {
      if (!this.setAgentTarget(actor.guid, dest)) {
        this.stopTask(actor.guid, memory);
        return "failure";
      }
      memory.__moveRequested = this.navTargetByActor.get(actor.guid)!.task = this.nextMoveHandle++;
      memory.__moveDestination = { ...dest };
    }
    if (this.navTargetByActor.get(actor.guid)?.waits) return replaced ? "failure" : "running";
    const agentId = this.navAgentByActor.get(actor.guid);
    const dynamic = this.isDynamicNavActor(actor);
    const world = dynamic ? this.navActorWorldPosition(actor) : null;
    const position = world
      ? this.nav?.closestPoint(this.toNav(world))
      : agentId ? this.nav?.agentPosition(agentId) : null;
    const underway: BtResult = replaced ? "failure" : "running";
    if (!position) return !replaced && dynamic && this.navTargetByActor.has(actor.guid) ? "running" : "failure";
    const accept =
      typeof node.properties?.acceptRadius === "number" &&
      Number.isFinite(node.properties.acceptRadius)
        ? Math.max(MIN_ACCEPT_RADIUS, node.properties.acceptRadius)
        : DEFAULT_MOVE_TO_ACCEPT_RADIUS;
    if (world) {
      const navComponent = actor.components.find((component) =>
        component.classId === "NavAgentComponent" && !component.destroyed);
      const height = this.navAgentHeight(navComponent);
      // Root pivots can be at the feet or inside the collider. The crowd is
      // surface-based; do not report arrival for a distant airborne owner.
      if (Math.abs(world.y - position.y) > Math.max(height, accept)) return underway;
    }
    // A physical owner arrives by its own horizontal position, not the nearest
    // navmesh point, which can lie up to the query reach away.
    const horizontal = world ? this.toNav(world) : position;
    const distance = Math.hypot(
      horizontal.x - target.x,
      position.y - target.y,
      horizontal.z - target.z,
    );
    if (distance > accept) return underway;
    this.stopTask(actor.guid, memory);
    return "success";
  }

  /** The Play view draws the navmesh of the Scene in play, which only this side knows after a Change Scene. */
  setShowNav(enabled: boolean): void {
    // A Dynamic NavMesh has no bytes, and a bake the Scene still holds is not the mesh in use.
    const navmesh = enabled && !this.ground && this.navSceneGuid !== null ? this.sceneNavmeshBytes.get(this.navSceneGuid) : undefined;
    this.host.emit({ type: "setShowNav", enabled, navmesh: navmesh ?? null });
    this.showNav = enabled;
    this.shownNavBlockers = "";
    this.emitNavBlockers(true);
  }

  /** The Dynamic blockers where they are now, for `shownav`: at most every 200 ms unless forced, and only on a change. */
  private emitNavBlockers(force: boolean): void {
    if (!this.showNav) return;
    const now = this.now();
    if (!force && now - this.lastNavBlockersMs < 200) return;
    this.lastNavBlockersMs = now;
    const world = this.host.world();
    const actors = componentOwners(world, "NavMeshBlockerComponent").filter((actor) =>
      !actor.destroyed && this.host.streamActorReady(actor) && this.blockerProperties(actor)?.dynamic);
    const transforms = actorWorldTransforms(world.getActors(), actors);
    const blockers = actors.map((actor): DebugNavBlocker => {
      const { position, rotation, scale } = transforms.get(actor.guid) ?? actor.transform;
      return { actorGuid: actor.guid, kind: this.blockerProperties(actor)!.kind, position: { ...position }, rotation: { ...rotation }, scale: { ...scale } };
    });
    const shown = JSON.stringify(blockers);
    if (shown === this.shownNavBlockers) return;
    this.shownNavBlockers = shown;
    this.host.emit({ type: "debugNavBlockers", blockers });
  }

  setShowPathfinding(enabled: boolean): void {
    this.showPathfinding = enabled;
    this.host.emit({ type: "setShowPathfinding", enabled });
    this.emitDebug(true);
    if (!this.showPathfinding && !this.showNavAgent) {
      this.host.emit({ type: "debugNavigation", agents: [], plane: this.plane });
    }
  }

  setShowNavAgent(enabled: boolean): void {
    this.showNavAgent = enabled;
    this.host.emit({ type: "setShowNavAgent", enabled });
    this.emitDebug(true);
    if (!this.showPathfinding && !this.showNavAgent) {
      this.host.emit({ type: "debugNavigation", agents: [], plane: this.plane });
    }
  }

  /** Stream crowd state while a navigation debug view is on, at most every 200 ms unless forced. */
  emitDebug(force = false): void {
    this.emitNavBlockers(force);
    if (!this.showPathfinding && !this.showNavAgent) return;
    const now = this.now();
    if (!force && now - this.lastNavigationDebugMs < 200) return;
    this.lastNavigationDebugMs = now;
    const agents: DebugNavAgent[] = [];
    for (const [actorGuid, agentId] of this.navAgentByActor) {
      const actor = this.host.world().findActor(actorGuid);
      if (!actor || actor.destroyed) continue;
      const state = this.nav?.agentDebugState(agentId);
      if (!state) continue;
      const { z } = this.navActorWorldPosition(actor);
      agents.push({
        ...state,
        actorGuid,
        actorName: this.host.actorName(actor),
        position: this.fromNav(state.position, z),
        velocity: this.fromNav(state.velocity),
        target: state.target ? this.fromNav(state.target, z) : null,
        path: state.path.map((point) => this.fromNav(point, z)),
      });
    }
    this.host.emit({ type: "debugNavigation", agents, plane: this.plane });
  }
}

/** A behaviour tree Move to's acceptance radius when its node sets none (75 cm). */
const DEFAULT_MOVE_TO_ACCEPT_RADIUS = 0.75 * UNITS_PER_METRE;
/** Below this horizontal speed (world units per second) an agent on a partial path has stopped at its end. */
const MOVE_STOPPED_SPEED = 0.05 * UNITS_PER_METRE;
/** An agent with no route that has not started moving after this many ticks never will, and one that stands this long asks for its route again. */
const MOVE_STILL_TICKS = 30;
/** How often a Move to that follows a moving target asks whether a route still leads there. */
const ROUTE_CHECK_TICKS = 30;

const NO_TRANSFORMS: ReadonlyMap<string, Transform> = new Map();
const NO_ACTORS: ReadonlyMap<string, Actor> = new Map();

/** Whether the actor still has a live Nav Agent. */
function hasLiveNavAgent(actor: Actor): boolean {
  for (const component of actor.components) {
    if (component.classId === "NavAgentComponent" && !component.destroyed) return true;
  }
  return false;
}

function setNavPoint(point: NavPoint, x: number, y: number, z: number): void {
  point.x = x;
  point.y = y;
  point.z = z;
}
/** Quaternion components below this count as no tilt off the walk plane. */
const UPRIGHT_EPSILON = 1e-5;
/** Position (3), rotation (4) and scale (3). */
const BLOCKER_POSE_LENGTH = 10;

/** A live Dynamic Unwalkable blocker and what became of it. */
interface DynamicBlocker {
  readonly actor: Actor;
  /** Its obstacle; empty while the navmesh has none for it. */
  id: string;
  /** What the obstacle, or its refusal, was last made from. */
  kind: NavObstacleKind;
  readonly pose: Float64Array;
  carried: boolean;
  /** Free places that would let a refused one in; none would when it was refused for another reason. */
  needs: number;
  /** The last pass that found it live (`syncObstacles`). */
  pass: number;
}

/** What the backend's cost volume was last built from: the blocker's settings and world pose. */
interface AppliedCostVolume {
  actor: Actor;
  kind: NavObstacleKind;
  cost: number;
  pose: Float64Array;
}

/** Strict equality, so a NaN component never matches and the volume is rebuilt as before. */
function sameBlockerPose(pose: Float64Array, { position, rotation, scale }: Transform): boolean {
  return pose[0] === position.x && pose[1] === position.y && pose[2] === position.z &&
    pose[3] === rotation.x && pose[4] === rotation.y && pose[5] === rotation.z && pose[6] === rotation.w &&
    pose[7] === scale.x && pose[8] === scale.y && pose[9] === scale.z;
}

function storeBlockerPose(pose: Float64Array, { position, rotation, scale }: Transform): void {
  pose[0] = position.x; pose[1] = position.y; pose[2] = position.z;
  pose[3] = rotation.x; pose[4] = rotation.y; pose[5] = rotation.z; pose[6] = rotation.w;
  pose[7] = scale.x; pose[8] = scale.y; pose[9] = scale.z;
}

function normalizedQuat(rotation: Quat): Quat {
  const length = Math.hypot(rotation.x, rotation.y, rotation.z, rotation.w);
  if (!(length > 1e-8)) return { x: 0, y: 0, z: 0, w: 1 };
  return { x: rotation.x / length, y: rotation.y / length, z: rotation.z / length, w: rotation.w / length };
}

/** How many live ancestors an actor has, stopping at a parent cycle. */
function ancestorCount(actor: Actor, lookup: (guid: string) => Actor | undefined): number {
  let count = 0;
  const visited = new Set([actor.guid]);
  for (let parentId = actorParentGuid(actor); parentId && !visited.has(parentId);) {
    visited.add(parentId);
    const parent = lookup(parentId);
    if (!parent) break;
    count += 1;
    parentId = actorParentGuid(parent);
  }
  return count;
}
