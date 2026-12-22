import type { CommandMessage, DebugNavAgent } from "@haptic/bridge";
import { createSeededRng, eulerDegreesToQuaternion, UNITS_PER_METRE, type Quat, type Rng, type Transform } from "@haptic/core";
import { writeObservedPose, writeObservedPosition, type Actor, type ActorComponent, type World } from "@haptic/object-model";
import { parseRigidBodyProperties, type PhysicsWorldKind } from "@haptic/physics";
import type { BtResult } from "@haptic/behaviour-tree";
import type { MoveToResult } from "@haptic/scripting";
import {
  createNavigationBackend,
  facingYawFromVelocity,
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
  type NavPoint,
} from "@haptic/navigation";
import {
  actorChainWorldTransform,
  actorParentGuid,
  actorWorldTransforms,
  WorldTransformComposer,
  type ActorTransformMap,
} from "./actor-world-transform";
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
  warnScene(code: ObstacleFailure, message: string): void;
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
  /** The projected destination (Recast space) arrival is measured against. */
  readonly target: NavPoint | null;
  /** No route reaches the destination: the move fails once the agent stops at the end of its partial path. */
  unreachable: boolean;
  result: Exclude<MoveToResult, "None"> | null;
  /** The agent has moved since the request, so a later stop is the end of its path. */
  moved: boolean;
  waits: Array<{ resolve: (result: MoveToResult) => void; waiter: string | null }>;
}

/** Why a Move to request produces no path; each is a `nav.*` Session Report warning code. */
export type MoveFailure =
  | "nav.no_agent"
  | "nav.no_navmesh"
  | "nav.destination_off_navmesh"
  | "nav.agent_off_navmesh"
  | "nav.unreachable";

const MOVE_FAILURE_MESSAGES: Record<MoveFailure, (name: string) => string> = {
  "nav.no_agent": (name) => `Move to: "${name}" has no Nav Agent component, so it does not move.`,
  "nav.no_navmesh": (name) => `Move to: "${name}" does not move because the scene has no baked NavMesh.`,
  "nav.destination_off_navmesh": (name) =>
    `Move to: "${name}" does not move because its destination is more than 400 units (4 m) from the NavMesh.`,
  "nav.agent_off_navmesh": (name) => `Move to: "${name}" does not move because it is not standing on the NavMesh.`,
  "nav.unreachable": (name) =>
    `Move to: "${name}" cannot reach its destination: no route on the NavMesh leads there, so it walks only as close as it can.`,
};

/** Why an obstacle cannot be carved in full, and so is not carved at all; each is a Session Report warning code. */
export type ObstacleFailure = "nav.no_dynamic_obstacles" | "nav.too_many_obstacles" | "nav.obstacle_overlap";

const OBSTACLE_FAILURES: Record<NavObstacleRefusal, { code: ObstacleFailure; reason: string }> = {
  "no-tile-cache": {
    code: "nav.no_dynamic_obstacles",
    reason: "the NavMesh was baked without Support Dynamic Obstacles. Turn it on and bake the NavMesh again.",
  },
  full: {
    code: "nav.too_many_obstacles",
    reason: "the NavMesh has no room left for all of it. Use fewer or smaller obstacles, or a larger Cell Size.",
  },
  layers: { code: "nav.obstacle_overlap", reason: "more than 8 floors or ramps pass each other at one height there." },
};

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
  private readonly navAgentByActor = new Map<string, string>();
  /** A Rotate to Face heading the next crowd tick applies to an idle agent. */
  private readonly navFacingRequests = new Map<string, number>();
  /** Dynamic unwalkable blocker obstacles, removed when their blocker no longer applies. */
  private readonly navObstacleByActor = new Map<string, { actor: Actor; id: string; kind: NavObstacleKind; pose: Float64Array }>();
  /** Blockers whose cost volume is applied, keyed like the volume by actor guid. */
  private readonly navCostVolumes = new Map<string, AppliedCostVolume>();
  /** NavMeshBlocker settings, re-parsed only when one of the component's variables is written. */
  private readonly blockerSettings = new ParsedComponentProperties(parseNavMeshBlockerProperties);
  private readonly navTargetByActor = new Map<string, NavPoint>();
  /** Scenes whose stored navmesh could not be imported, reported once a session. */
  private readonly unreadableNavMeshes = new Set<string>();
  /** `actorGuid:code` of each failed Move to and uncarved blocker already reported this session, `:code` for a script's obstacle. */
  private readonly warned = new Set<string>();
  /** Each actor's last route check (`checkRoute`): the destination, over which backend and navmesh revision. */
  private readonly routeChecks = new Map<string, {
    nav: NavigationBackend; revision: number; x: number; y: number; z: number; reachable: boolean;
  }>();
  /** Graph Move to requests by handle, until their On Finished has its result. */
  private readonly moveRequests = new Map<number, MoveRequest>();
  /** The request each actor is still carrying out. */
  private readonly activeMoves = new Map<string, MoveRequest>();
  private nextMoveHandle = 1;
  /** Whether the last `setAgentTarget` found no route to its destination (`checkRoute`). */
  private lastTargetUnreachable = false;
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
    return this.sceneNavmeshBytes.has(sceneGuid) && !navigationLoaded();
  }

  /** Import a navmesh for the current Scene into the existing (or a new) backend. */
  importNavMesh(sceneGuid: string, bytes: Uint8Array): void {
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

  /** Departing Scene actors left: their crowd agents go with them. */
  resetForSceneLoad(): void {
    this.clearAgents();
  }

  dispose(): void {
    this.clearAgents();
    this.forgetBlockers();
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
    this.lastTargetUnreachable = false;
    const actor = this.host.world().findActor(actorGuid);
    if (!actor || actor.destroyed) return false;
    // A new destination, from a graph or a Behaviour Tree, supersedes the move the actor was carrying out.
    this.endMove(actorGuid, "Aborted");
    const nav = this.nav;
    if (!nav || !this.hasNavAgent(actor)) {
      this.warnMoveBlocked(actor);
      return false;
    }
    const destination = nav.closestPoint(this.toNav(target));
    if (!destination) {
      this.warnMove(actor, "nav.destination_off_navmesh");
      return false;
    }
    if (!this.navAgentByActor.has(actorGuid)) {
      this.registerAgent(actor);
    }
    const agentId = this.navAgentByActor.get(actorGuid);
    const dynamic = this.isDynamicNavActor(actor);
    if (!agentId && !dynamic) return false;
    // Detour places a crowd agent off the mesh as invalid, and an invalid agent never moves. A physical
    // agent's pose follows its body instead, which may still fall onto the mesh.
    if (agentId && !dynamic && !nav.agentOnNavMesh(agentId)) {
      this.warnMove(actor, "nav.agent_off_navmesh");
      return false;
    }
    if (agentId && !nav.setAgentTarget(agentId, destination)) return false;
    if (agentId) this.lastTargetUnreachable = !this.checkRoute(nav, actor, agentId, destination);
    // A falling actor may not be close enough to a polygon yet. Keep its
    // request until physics brings it within reach of the mesh.
    this.navTargetByActor.set(actorGuid, { ...destination });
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
   * Whether a route leads from the agent to `destination`; warns once when none does (another
   * island of the NavMesh), and the crowd still walks it as close as it can get. Asked once per
   * destination, backend and navmesh revision, so a Move to repeated every tick pays for one path query.
   */
  private checkRoute(nav: NavigationBackend, actor: Actor, agentId: string, destination: NavPoint): boolean {
    const revision = nav.navMeshRevision();
    const last = this.routeChecks.get(actor.guid);
    if (last && last.nav === nav && last.revision === revision &&
      last.x === destination.x && last.y === destination.y && last.z === destination.z) return last.reachable;
    const start = nav.agentPosition(agentId);
    if (!start) return true;
    const reachable = nav.findPath(start, destination).length > 0;
    this.routeChecks.set(actor.guid, { nav, revision, x: destination.x, y: destination.y, z: destination.z, reachable });
    if (!reachable) this.warnMove(actor, "nav.unreachable");
    return reachable;
  }

  /**
   * A graph Move to: sends the actor as `setAgentTarget` does and, when `track`ed (its On Finished
   * is wired), returns the handle `waitMove` finishes with the outcome; 0 otherwise. A move that
   * cannot start is Failed, reported in the next tick like every other outcome.
   */
  beginMove(actorGuid: string | null, destination: NavPoint, track: boolean): number {
    const started = actorGuid !== null && this.setAgentTarget(actorGuid, destination);
    if (!track) return 0;
    const target = started && actorGuid ? this.navTargetByActor.get(actorGuid) : undefined;
    const request: MoveRequest = {
      actorGuid: actorGuid ?? "",
      tick: this.host.tickIndex(),
      target: target ? { ...target } : null,
      unreachable: started && this.lastTargetUnreachable,
      result: started ? null : "Failed",
      moved: false,
      waits: [],
    };
    const handle = this.nextMoveHandle++;
    this.moveRequests.set(handle, request);
    if (started && actorGuid) this.activeMoves.set(actorGuid, request);
    return handle;
  }

  /**
   * How move `handle` ended: its result once it was reported (`settleMoves`), else a wait that
   * settles in a later tick. A move whose actor left settles as None, for which On Finished does not run, and never for
   * that actor's own graph (`waiter`: the actor that waits).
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
   * on one (a loop over the units it sends) goes on.
   */
  private dropMoves(actorGuid: string): void {
    this.activeMoves.delete(actorGuid);
    for (const [handle, request] of this.moveRequests) {
      if (request.actorGuid !== actorGuid) continue;
      this.moveRequests.delete(handle);
      for (const { resolve, waiter } of request.waits.splice(0)) if (waiter !== actorGuid) resolve("None");
    }
  }

  /**
   * Once per tick, after the crowd step: a tracked move whose agent arrived within the accept radius
   * succeeds, and one with no route fails once its agent stops short. Then every move that ended in an
   * earlier tick hands its result to its On Finished.
   */
  settleMoves(): void {
    if (this.moveRequests.size === 0) return;
    const tick = this.host.tickIndex();
    for (const [actorGuid, request] of this.activeMoves) {
      const outcome = this.moveOutcome(actorGuid, request, tick);
      if (outcome) this.endMove(actorGuid, outcome);
    }
    for (const [handle, request] of this.moveRequests) {
      if (request.result === null || request.tick >= tick) continue;
      this.moveRequests.delete(handle);
      const result = request.result;
      for (const { resolve } of request.waits.splice(0)) resolve(result);
    }
  }

  private moveOutcome(actorGuid: string, request: MoveRequest, tick: number): "Success" | "Failed" | null {
    const nav = this.nav;
    const agentId = this.navAgentByActor.get(actorGuid);
    if (!nav || !agentId || !request.target) return null;
    const position = nav.agentPosition(agentId);
    if (!position) return null;
    const distance = Math.hypot(position.x - request.target.x, position.z - request.target.z);
    if (distance <= DEFAULT_MOVE_TO_ACCEPT_RADIUS) return "Success";
    if (!request.unreachable) return null;
    const velocity = nav.agentVelocity(agentId);
    const speed = velocity ? Math.hypot(velocity.x, velocity.z) : 0;
    if (speed > MOVE_STOPPED_SPEED) {
      request.moved = true;
      return null;
    }
    // Stopped at the end of its partial path, or never able to leave where it stands.
    return request.moved || tick - request.tick > MOVE_START_TICKS ? "Failed" : null;
  }

  findPath(from: NavPoint, to: NavPoint): NavPoint[] {
    if (!this.nav) return [];
    return this.nav.findPath(this.toNav(from), this.toNav(to)).map((point) =>
      this.fromNav(point, from.z),
    );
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
    return this.nav.addObstacle(kind, this.toNavObstaclePose(pose), this.toNavObstacleSize(size), 0, (refusal) => {
      const { code, reason } = OBSTACLE_FAILURES[refusal];
      if (this.warnsFirst(`:${code}`)) this.host.warnScene(code, `Add Obstacle blocks nothing: ${reason}`);
    });
  }

  removeObstacle(id: string): void {
    this.nav?.removeObstacle(id);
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
    const obstacle = this.navObstacleByActor.get(actorGuid);
    if (obstacle) this.nav?.removeObstacle(obstacle.id);
    this.navObstacleByActor.delete(actorGuid);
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
    return {
      x: Math.abs(size.x) || 1,
      y: NAV_2D_WALL_HEIGHT,
      z: Math.abs(size.y) || 1,
    };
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
    this.navObstacleByActor.clear();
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
    const target = this.navTargetByActor.get(actor.guid);
    if (target) this.nav.setAgentTarget(id, target);
    return false;
  }

  /**
   * A script placed the actor (Set Actor Location, Teleport, Move Character): the crowd goes on from there toward the
   * same destination instead of putting it back. A turn alone leaves the agent, and physics places a dynamic one.
   */
  placeAgent(actor: Actor): void {
    const nav = this.nav;
    const agentId = this.navAgentByActor.get(actor.guid);
    if (!nav || !agentId || this.isDynamicNavActor(actor) || this.host.world().findActor(actor.guid) !== actor) return;
    const placed = this.navActorWorldPosition(actor);
    const at = nav.agentPosition(agentId);
    if (at) {
      const { x, y, z } = this.fromNav(at);
      const depth = this.plane === "xy" ? 0 : z - placed.z;
      if (Math.hypot(x - placed.x, y - placed.y, depth) <= PLACED_TOLERANCE) return;
    }
    // Detour moves an agent only along its corridor, so a placed one joins the crowd anew.
    nav.removeAgent(agentId);
    this.navAgentByActor.delete(actor.guid);
    this.agentChanges++;
    this.registerAgent(actor);
    const move = this.activeMoves.get(actor.guid);
    const joined = this.navAgentByActor.get(actor.guid);
    if (!move?.target || !joined) return;
    this.routeChecks.delete(actor.guid);
    move.unreachable = !this.checkRoute(nav, actor, joined, move.target);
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

  registerObstacles(actors: readonly Actor[] = this.host.world().getActors(), acquired?: string[]): void {
    if (!this.nav) return;
    const transforms = actorWorldTransforms(this.host.world().getActors(), actors);
    for (const actor of actors) {
      if (actor.destroyed || !this.host.streamActorReady(actor)) continue;
      const props = this.blockerProperties(actor);
      if (!props) continue;
      const transform = transforms.get(actor.guid) ?? actor.transform;
      if (props.area === "cost") {
        // Streamed instances keep the main Scene's navigation costs.
        if (this.host.isStreamActor(actor)) continue;
        this.applyCostVolume(actor, props, transform);
        continue;
      }
      if (!props.dynamic || this.navObstacleByActor.get(actor.guid)?.actor === actor) continue;
      const obstacle = this.blockerObstacle(props.kind, transform);
      const id = this.nav.addObstacle(obstacle.kind, obstacle.pose, obstacle.size, obstacle.yaw, this.warnBlocker(actor));
      if (!id) continue;
      const pose = new Float64Array(BLOCKER_POSE_LENGTH);
      storeBlockerPose(pose, transform);
      this.navObstacleByActor.set(actor.guid, { actor, id, kind: props.kind, pose });
      acquired?.push(id);
    }
  }

  /** A blocker that cannot be carved warns once per actor and reason per session. */
  private warnBlocker(actor: Actor): (refusal: NavObstacleRefusal) => void {
    return (refusal) => {
      const { code, reason } = OBSTACLE_FAILURES[refusal];
      if (!this.warnsFirst(`${actor.guid}:${code}`)) return;
      this.host.warnActor(actor, code, `NavMesh Blocker: "${this.host.actorName(actor)}" blocks nothing: ${reason}`);
    };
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

  /**
   * Drop obstacles and cost volumes whose blocker left, lost its component, or changed area; an obstacle whose blocker
   * moved or changed its Kind goes with it.
   */
  private syncNavBlockers(index: ReadonlyMap<string, Actor>): void {
    if (!this.nav) return;
    const applies = (actor: Actor, area: "cost" | "unwalkable") => {
      if (actor.destroyed || this.navFrameActor(index, actor.guid) !== actor) return false;
      const props = this.blockerProperties(actor);
      return !!props && props.area === area && (area === "cost" || props.dynamic);
    };
    const changed: Actor[] = [];
    const transforms = this.navObstacleByActor.size === 0 ? NO_TRANSFORMS :
      this.navObstaclePoses.compose(this.navFrameLookup, Array.from(this.navObstacleByActor.values(), ({ actor }) => actor));
    for (const [actorGuid, obstacle] of this.navObstacleByActor) {
      const { actor, id, pose } = obstacle;
      if (!applies(actor, "unwalkable")) {
        this.nav.removeObstacle(id);
        this.navObstacleByActor.delete(actorGuid);
        changed.push(actor);
        continue;
      }
      const kind = this.blockerProperties(actor)!.kind;
      const transform = transforms.get(actorGuid) ?? actor.transform;
      if (kind === obstacle.kind && sameBlockerPose(pose, transform)) continue;
      const next = this.blockerObstacle(kind, transform);
      obstacle.kind = kind;
      storeBlockerPose(pose, transform);
      if (!this.nav.moveObstacle(id, next.kind, next.pose, next.size, next.yaw, this.warnBlocker(actor))) {
        this.navObstacleByActor.delete(actorGuid);
      }
    }
    for (const [actorGuid, applied] of this.navCostVolumes) {
      if (applies(applied.actor, "cost")) continue;
      this.nav.removeCostVolume(actorGuid);
      this.navCostVolumes.delete(actorGuid);
      changed.push(applied.actor);
    }
    // One switched to Unwalkable carves as it is now.
    if (changed.length > 0) this.registerObstacles(changed);
  }

  /** Moving dynamic cost blockers restamp from their current world pose. */
  private syncNavCostVolumes(): void {
    if (!this.nav) return;
    const moving: Array<{ actor: Actor; props: NavMeshBlockerProperties }> = [];
    for (const actor of componentOwners(this.host.world(), "NavMeshBlockerComponent")) {
      if (actor.destroyed || this.host.isStreamActor(actor)) continue;
      const props = this.blockerProperties(actor);
      if (props?.area === "cost" && props.dynamic) moving.push({ actor, props });
    }
    if (moving.length === 0) return;
    const transforms = this.navCostVolumePoses.compose(this.navFrameLookup, moving.map((entry) => entry.actor));
    for (const { actor, props } of moving) {
      this.applyCostVolume(actor, props, transforms.get(actor.guid) ?? actor.transform);
    }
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
    this.syncNavBlockers(actors);
    this.syncNavCostVolumes();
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

  /** Behaviour Tree MoveTo / MoveToBlackboardKey task host. */
  tickMoveTo(
    actor: Actor,
    node: { properties?: Record<string, unknown> },
    memory: Record<string, unknown>,
    dest: NavPoint | null,
  ): BtResult {
    if (!dest) {
      this.stopAgent(actor.guid);
      return "failure";
    }
    const target = this.moveDestinationOnNavMesh(memory, dest);
    if (!target) {
      if (this.nav && this.hasNavAgent(actor)) this.warnMove(actor, "nav.destination_off_navmesh");
      else this.warnMoveBlocked(actor);
      this.stopAgent(actor.guid);
      return "failure";
    }
    const previous = navPointFromUnknown(memory.__moveDestination);
    if (memory.__moveRequested !== true || !previous ||
      previous.x !== dest.x || previous.y !== dest.y || previous.z !== dest.z) {
      if (!this.setAgentTarget(actor.guid, dest)) {
        this.stopAgent(actor.guid);
        return "failure";
      }
      memory.__moveRequested = true;
      memory.__moveDestination = { ...dest };
    }
    const agentId = this.navAgentByActor.get(actor.guid);
    const dynamic = this.isDynamicNavActor(actor);
    const world = dynamic ? this.navActorWorldPosition(actor) : null;
    const position = world
      ? this.nav?.closestPoint(this.toNav(world))
      : agentId ? this.nav?.agentPosition(agentId) : null;
    if (!position) return dynamic && this.navTargetByActor.has(actor.guid) ? "running" : "failure";
    const accept =
      typeof node.properties?.acceptRadius === "number" &&
      Number.isFinite(node.properties.acceptRadius)
        ? Math.max(0, node.properties.acceptRadius)
        : DEFAULT_MOVE_TO_ACCEPT_RADIUS;
    if (world) {
      const navComponent = actor.components.find((component) =>
        component.classId === "NavAgentComponent" && !component.destroyed);
      const height = this.navAgentHeight(navComponent);
      // Root pivots can be at the feet or inside the collider. The crowd is
      // surface-based; do not report arrival for a distant airborne owner.
      if (Math.abs(world.y - position.y) > Math.max(height, accept)) return "running";
    }
    // A physical owner arrives by its own horizontal position, not the nearest
    // navmesh point, which can lie up to the query reach away.
    const horizontal = world ? this.toNav(world) : position;
    const distance = Math.hypot(
      horizontal.x - target.x,
      position.y - target.y,
      horizontal.z - target.z,
    );
    if (distance > accept) return "running";
    this.stopAgent(actor.guid);
    return "success";
  }

  /** The Play view draws the navmesh of the Scene in play, which only this side knows after a Change Scene. */
  setShowNav(enabled: boolean): void {
    const navmesh = enabled && this.navSceneGuid !== null ? this.sceneNavmeshBytes.get(this.navSceneGuid) : undefined;
    this.host.emit({ type: "setShowNav", enabled, navmesh: navmesh ?? null });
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
/** An agent with no route that has not started moving after this many ticks never will. */
const MOVE_START_TICKS = 30;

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
