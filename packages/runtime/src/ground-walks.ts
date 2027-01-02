import type { NavigationBackend, NavPoint } from "@haptic/navigation";
import { DYNAMIC_NAVMESH } from "@haptic/navigation/dynamic";
import type { NavigationGround } from "./navigation-ground";

/** What an actor's walk is to the ground (`AgentWalk`). */
interface GroundWalk extends Readonly<NavPoint> {
  readonly reachable: boolean | null;
  readonly waits: boolean;
  readonly since: number;
  readonly still: number;
  readonly waited: number;
  readonly ended: boolean;
}

export interface GroundWalksHost {
  nav: NavigationBackend;
  ground: NavigationGround;
  /** Where each agent goes, or went last, by its actor. */
  walks: ReadonlyMap<string, GroundWalk>;
  /** Crowd agents by actor. */
  agents: ReadonlyMap<string, string>;
  /** A live actor's place in Recast's space; null when it is gone. */
  placeOf(actorGuid: string): NavPoint | null;
  /** The place of the actor whose camera is the view: the player, for what is built first. */
  player(): NavPoint | null;
  tickIndex(): number;
  /** The walk goes on over the ground that is there now, or ends; `patient`, it may wait again. */
  resume(actorGuid: string, patient: boolean): void;
}

/** How far from the ground a destination may be and still find it, in every direction (the backend's query reach). */
const GROUND_REACH = 400;

/**
 * Walks over a Dynamic NavMesh that is still being built, and what they make of its order. A walk whose ends have no
 * ground yet waits; one that no route serves goes on asking until no tile to come can give it one. Each tick in which
 * something changed has the level's changes followed and its share of tiles built.
 */
export class GroundWalks {
  private readonly host: GroundWalksHost;
  /** Actors whose walk waits for ground, or did. */
  private readonly waits = new Set<string>();
  /** The corners of the routes that are walked, x and z each: a full mesh keeps the ground along them. */
  private readonly routes = new Map<string, number[]>();
  private readonly point: NavPoint = { x: 0, y: 0, z: 0 };
  /** Ground was being built, or is still to be counted or told of, in the last tick. */
  private busy = true;
  /** What tiles may still cost, as of tick `creditAt`: the next one is built when it is more than 0 (`DYNAMIC_NAVMESH.costPerTick`). */
  private credit: number = DYNAMIC_NAVMESH.costPerTick;
  private creditAt = 0;
  /** Tiles built when it last came to rest. */
  private restedBuilt = 0;
  /** Building came to rest in this tick. */
  private finished = false;
  /** The level's changes (`DynamicNavMesh.changes`) when it last did. */
  private restedAt = -1;

  constructor(host: GroundWalksHost) {
    this.host = host;
  }

  /** Tiles wait to be built, or for the triangles of a Model that is on its way. */
  get building(): boolean {
    const { expectsModels, mesh } = this.host.ground;
    // In a level larger than the mesh tiles also come and go as the player moves, which is no news of the level.
    return expectsModels || (mesh.building && mesh.changes !== this.restedAt);
  }

  /** Whether building came to rest since this was last asked. */
  takeFinished(): boolean {
    const { finished } = this;
    this.finished = false;
    return finished;
  }

  /** Names the places to build before the Scene is shown: under and around `agents` and the player. */
  *start(agents: Iterable<NavPoint>, player: NavPoint | null): Generator<void, void, unknown> {
    const { ground } = this.host, { demand } = ground.mesh;
    demand.clear();
    for (const { x, z } of agents) demand.near.push(x, z);
    if (player) demand.near.push(demand.playerX = player.x, demand.playerZ = player.z);
    for (const actors = ground.collect(); !actors.next().done;) yield;
    while (ground.mesh.buildNear()) yield;
  }

  /** When nothing of the level changed this does nothing at all. */
  tick(): void {
    const { ground } = this.host, { mesh } = ground;
    if (!this.busy && ground.idle && this.waits.size === 0 && !mesh.ways.active) return;
    const { costPerTick, lookEveryTicks } = DYNAMIC_NAVMESH, now = this.host.tickIndex();
    this.credit = Math.min(costPerTick, this.credit + (now - this.creditAt) * costPerTick);
    this.creditAt = now;
    ground.update();
    // A level larger than the mesh has always more to build; who needs which part of it is asked now and then.
    const turn = now % lookEveryTicks === 0, wanted = mesh.building || mesh.ways.active || this.waits.size > 0 || (turn && !mesh.settled);
    const cost = mesh.cost, built = wanted && this.credit > 0 ? this.build() : 0;
    // Looking for a way has a limit of its own, and goes on while a dear tile is paid off.
    if (wanted && built === 0 && mesh.ways.active) mesh.ways.work();
    this.credit -= mesh.cost - cost;
    // In its turn too: a walk may have lost its patience with nothing built.
    if (this.waits.size > 0 && (turn || built > 0 || !ground.gathering)) this.resume();
    // A change that one tile holds is built in the tick that counts it. What was looked at and found as it was is no news,
    // and while more is being counted there is more to come.
    const { building } = this, news = mesh.built !== this.restedBuilt && mesh.changes !== this.restedAt;
    this.busy = building || (news && ground.gathering);
    if (this.busy || !news) return;
    this.finished = true;
    this.restedBuilt = mesh.built;
    this.restedAt = mesh.changes;
  }

  /** Builds the tick's share of tiles, for the places that want ground first. */
  private build(): number {
    const { nav, ground, walks, agents } = this.host, { mesh } = ground, { demand } = mesh, { point } = this;
    demand.clear();
    for (const actorGuid of this.waits) {
      const walk = walks.get(actorGuid), at = this.host.placeOf(actorGuid);
      if (walk?.waits && at) demand.near.push(at.x, at.z, walk.x, walk.z);
      else this.waits.delete(actorGuid);
    }
    let searching = false;
    for (const [actorGuid, agentId] of agents) {
      if (!nav.agentPositionInto(agentId, point)) continue;
      demand.near.push(point.x, point.z);
      const walk = walks.get(actorGuid);
      if (!walk || walk.ended) continue;
      if (walk.reachable === null) searching = true;
      if (walk.reachable !== true) demand.ways.push(point.x, point.z, walk.x, walk.z);
      else if (mesh.full) this.keepRoute(actorGuid);
    }
    if (searching) mesh.ways.work();
    else mesh.ways.clear();
    const player = this.host.player();
    if (player) {
      demand.playerX = player.x;
      demand.playerZ = player.z;
    }
    return mesh.build();
  }

  private keepRoute(actorGuid: string): void {
    const route = this.routes.get(actorGuid), { routes } = this.host.ground.mesh.demand;
    if (route) for (let corner = 0; corner + 3 < route.length; corner += 2) routes.push(route[corner]!, route[corner + 1]!, route[corner + 2]!, route[corner + 3]!);
  }

  /** The actor walks this route from now on. */
  walked(actorGuid: string, route: readonly NavPoint[]): void {
    for (const known of this.routes.keys()) if (!this.host.walks.has(known)) this.routes.delete(known);
    this.routes.set(actorGuid, route.flatMap(({ x, z }) => [x, z]));
  }

  /** Whether a way from `from` to `to`, which no route joins now, may still appear. */
  mayJoin(from: NavPoint, to: NavPoint): boolean {
    const { ground } = this.host;
    return ground.gathering || (!ground.mesh.settled && ground.mesh.ways.mayJoin(from, to));
  }

  /**
   * Whether ground may still appear within reach of `at`: a tile there was never built, or there is none and some of the
   * level is not counted in yet.
   */
  unknown(at: NavPoint): boolean {
    const { nav, ground } = this.host;
    return ground.mesh.unknownNear(at.x, at.z, GROUND_REACH) || (ground.gathering && !nav.closestPoint(at));
  }

  /** Whether the actor's walk to `to` cannot start yet: nobody knows the ground there, or under it unless it stands on some. */
  mustWait(actorGuid: string, to: NavPoint): boolean {
    const { nav, ground, agents } = this.host;
    if (ground.mesh.settled && !ground.gathering) return false;
    if (this.unknown(to)) return true;
    const agentId = agents.get(actorGuid);
    if (agentId && nav.agentOnNavMesh(agentId)) return false;
    const at = this.host.placeOf(actorGuid);
    return at !== null && this.unknown(at);
  }

  wait(actorGuid: string): void {
    this.waits.add(actorGuid);
  }

  /** Ticks a walk has stood waiting in all. */
  waited({ waits, waited, since, still }: GroundWalk): number {
    return waited + (waits ? this.host.tickIndex() - since : still);
  }

  /** A walk has waited so long that what is still to come of the level no longer counts for it. */
  outOfPatience(walk: GroundWalk): boolean {
    return this.waited(walk) > DYNAMIC_NAVMESH.patienceTicks;
  }

  /** Walks whose ground is built now set out, or fail as they would have at once. */
  private resume(): void {
    // A copy, since one that still has to wait is added again.
    for (const actorGuid of [...this.waits]) {
      const walk = this.host.walks.get(actorGuid);
      if (!walk?.waits) continue;
      const patient = !this.outOfPatience(walk);
      if (patient && this.mustWait(actorGuid, walk)) continue;
      this.waits.delete(actorGuid);
      this.host.resume(actorGuid, patient);
    }
  }
}
