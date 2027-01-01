import { normalizeSceneStreamingProperties, portalOpeningDistance, sceneStreamingDistance, sceneStreamingKeepDistance, UNITS_PER_METRE, type SceneStreamingProperties, type Transform, type Vec3 } from "@haptic/core";
import { Actor, type ActorComponent, type World } from "@haptic/object-model";
import { ParsedComponentProperties } from "./parsed-component-properties";
import { livePortals, type PortalScenes } from "./portal-links";
import type { RuntimeSubsystem } from "./runtime-subsystems";
import { sceneRealizationCancelled } from "./scene-realization-work";
import type { SceneStreams } from "./scene-streams";
import { componentWorldTransform } from "./tween-transforms";
import { componentOwners } from "./world-component-index";

const settingsOf = new ParsedComponentProperties<SceneStreamingProperties>(normalizeSceneStreamingProperties);

/** An exit this close to a Scene's bounds stands in them: a doorway on the outside of its wall (10 cm). */
const EXIT_REACH = 0.1 * UNITS_PER_METRE;

interface SceneAutoStreamsHost {
  world(): World;
  stopped(): boolean;
  streams(): Pick<SceneStreams, "load" | "unload" | "state" | "loadIdOf" | "actorReady" | "actorInstance" | "streamingComponent">;
  /** The player: the actor the game looks through and the one that carries it. */
  playerActors(): readonly Actor[];
  worldPosition(actor: Actor): Vec3 | null;
  /** Where the game looks from when no actor has held its view yet; null for nowhere. */
  viewPoint(): Vec3 | null;
  /** The world has no depth (2D). */
  flat(): boolean;
  /** Holds the simulation until `operation` settles (`SimulationBlocks.hold`). */
  hold(operation: Promise<void>): Promise<void>;
  reportError(error: unknown): void;
}

/** What Auto Load remembers of a Scene Streaming actor. */
interface AutoStream {
  /** Seconds nothing wanted its Scene while that was loaded. */
  idle: number;
  /** The load a script asked for: it stays until a script unloads it. */
  heldLoad: number | null;
  /** A script unloaded the Scene, or it failed to load: not again before it was out of reach once. */
  waits: boolean;
  /** Auto Load's own unload, while it runs. */
  unloading: Promise<void> | null;
  /** A script's load that follows that unload. */
  reload: Promise<void> | null;
}

/** A Scene Streaming actor with Auto Load on, as the frame finds it. */
interface Candidate {
  actor: Actor;
  settings: SceneStreamingProperties;
  /** From the player to its bounds or to the nearest Portal that leads into it. */
  distance: number;
  /** How large the largest such Portal in view is; 0 for none. */
  sight: number;
  loaded: boolean;
}

/**
 * Auto Load: loads the Scene of each Scene Streaming actor that asks for it while the player is within Load Distance of
 * its bounds or of a Portal that leads into it, or sees such a Portal, and unloads it once the player has been farther
 * than Unload Distance, with none in view, for Unload Delay. One Scene loads at a time: the near ones first, then those
 * in view, the largest first; the game runs on. There is no limit on how many are loaded.
 *
 * Only the view knows what it sees (`seePortals`): `ScenePortals.plan`, which draws at most so many views and looks no
 * deeper than Max Recursion, so a chain of Scenes grows by what each new one shows. A Portal into a Scene that is not
 * there is closed (`portalScenes`).
 *
 * A loaded Scene is kept whatever the distance while a script's Load Scene holds it or a Scene it streams itself, while
 * one with Auto Load that it streams is wanted, and while the player belongs to it: unloading it would take those away.
 * While no player is known (the actor is gone before a respawn), nothing changes. Load Scene and Unload Scene of scripts
 * go through here, so the script always wins: a load asked for while Auto Load unloads the Scene follows that unload.
 */
export class SceneAutoStreams implements RuntimeSubsystem {
  private readonly entries = new Map<Actor, AutoStream>();
  /** The actor whose Scene Auto Load is loading. */
  private current: Actor | null = null;
  /** An actor has held this Scene's view: without one, the player is gone and not at the Layer Camera. */
  private hadPlayer = false;
  private inView: ReadonlyMap<string, number> = new Map();
  private readonly host: SceneAutoStreamsHost;

  constructor(host: SceneAutoStreamsHost) { this.host = host; }

  /** A script's Load Scene: it holds the Scene until a script unloads it. */
  load(target: unknown, blocking: boolean): Promise<void> {
    const streams = this.host.streams(), leaving = target instanceof Actor ? this.entries.get(target) : undefined;
    if (leaving?.unloading) {
      const following = leaving.reload ??= this.loadAfter(target as Actor, leaving.unloading);
      return blocking ? this.host.hold(following) : following;
    }
    const operation = streams.load(target, blocking);
    const loadId = target instanceof Actor && streams.state(target) !== "Unloading" ? streams.loadIdOf(target) : undefined;
    if (loadId !== undefined) Object.assign(this.entry(target as Actor), { heldLoad: loadId, waits: false });
    return operation;
  }

  /** A script's Unload Scene: Auto Load leaves the Scene alone until the player has been out of reach. */
  unload(target: unknown, blocking: boolean): Promise<void> {
    if (target instanceof Actor && !target.destroyed) Object.assign(this.entry(target), { heldLoad: null, waits: true, unloading: null, reload: null });
    return this.host.streams().unload(target, blocking);
  }

  private async loadAfter(actor: Actor, unloading: Promise<void>): Promise<void> {
    // An unload that failed has retired the stream all the same.
    await unloading.catch(() => {});
    // A script's Unload Scene meanwhile took its place.
    if (!this.entries.get(actor)?.reload) throw sceneRealizationCancelled();
    this.entry(actor).reload = null;
    await this.load(actor, false);
  }

  /** Once per frame of game time, with every actor where the frame leaves it. */
  step(dt: number): void {
    const candidates = this.survey();
    if (!candidates.length) return;
    const streams = this.host.streams(), kept = this.kept(candidates);
    for (const { actor, settings, loaded } of candidates) {
      if (!loaded) continue;
      const entry = this.entry(actor);
      entry.idle = kept.has(actor) ? 0 : entry.idle + dt;
      if (entry.idle < settings.unloadDelay || kept.has(actor)) continue;
      entry.idle = 0;
      const unloading = streams.unload(actor).finally(() => { if (entry.unloading === unloading) entry.unloading = null; });
      entry.unloading = unloading;
      void unloading.catch((error: unknown) => this.report(error));
    }
    if (this.current && streams.state(this.current) === "Loading") return;
    const next = this.next(candidates);
    this.current = next;
    if (next) void this.begin(next);
  }

  /**
   * As a Scene is about to begin: loads what is near its start camera, one Scene after the other, while the loading
   * screen still shows. Null when nothing is. `active` turns false when another Scene takes over.
   */
  loadForStart(active: () => boolean): Promise<void> | null {
    if (!this.next(this.survey())) return null;
    return (async () => {
      while (active() && !this.host.stopped()) {
        const next = this.next(this.survey());
        if (!next) return;
        await this.begin(next);
      }
    })();
  }

  /** The view's report: which Portals that lead into these Scenes it sees, and how large (`portalsInView`). */
  seePortals(portals: readonly (readonly [key: string, size: number])[]): void {
    this.inView = new Map(portals);
  }

  /** Where Portals lead into these Scenes, loaded or not; null without an actor that has Auto Load on. */
  portalScenes(): PortalScenes | null {
    const world = this.host.world(), streams = this.host.streams(), findActor = (guid: string) => world.findActor(guid);
    const placed: { actor: Actor; settings: SceneStreamingProperties; origin: Transform }[] = [];
    for (const actor of componentOwners(world, "SceneStreamingComponent")) {
      const component = streams.streamingComponent(actor), settings = component && settingsOf.get(component);
      if (!settings?.autoLoad || !settings.sceneGuid || actor.destroyed || actor.sceneLayerId || !streams.actorReady(actor)) continue;
      const origin = componentWorldTransform(component!, findActor);
      if (origin) placed.push({ actor, settings, origin });
    }
    if (!placed.length) return null;
    return {
      around: (exit, position) => placed.filter(({ actor, settings, origin }) => {
        for (let held = exit.owner && streams.actorInstance(exit.owner)?.actor; held; held = streams.actorInstance(held)?.actor) if (held === actor) return true;
        return sceneStreamingDistance(origin, settings, position) <= EXIT_REACH;
      }).map(({ actor }) => actor),
      ready: (actor) => streams.state(actor) === "Loaded" && streams.actorReady(actor),
    };
  }

  retireActor(actor: Actor): void {
    this.entries.delete(actor);
    if (this.current === actor) this.current = null;
  }

  resetForSceneLoad(): void {
    this.entries.clear();
    this.current = null;
    this.hadPlayer = false;
    this.inView = new Map();
  }

  dispose(): void { this.resetForSceneLoad(); }

  private entry(actor: Actor): AutoStream {
    let entry = this.entries.get(actor);
    if (!entry) this.entries.set(actor, entry = { idle: 0, heldLoad: null, waits: false, unloading: null, reload: null });
    return entry;
  }

  /** Every actor with Auto Load on whose own Scene runs, and how far the player is from its bounds; none while no player is known. */
  private survey(): Candidate[] {
    const world = this.host.world(), owners = componentOwners(world, "SceneStreamingComponent");
    if (!owners.length) return [];
    const streams = this.host.streams(), found: Candidate[] = [];
    let points: readonly Vec3[] | undefined;
    const portals = this.portalsInto();
    for (const actor of owners) {
      const component = streams.streamingComponent(actor);
      if (!component || actor.destroyed || actor.sceneLayerId) continue;
      const settings = settingsOf.get(component);
      const entry = this.entries.get(actor);
      if (!settings.autoLoad || !settings.sceneGuid) { if (entry) entry.waits = false; continue; }
      const state = streams.state(actor);
      if (state === "Unloading" || !streams.actorReady(actor)) continue;
      points ??= this.playerPoints();
      if (!points.length) return [];
      let distance = this.distance(component, settings, points), sight = 0;
      for (const { key, frame, into } of portals()) if (into.includes(actor)) {
        distance = Math.min(distance, ...points.map((point) => portalOpeningDistance(frame, point)));
        sight = Math.max(sight, this.inView.get(key) ?? 0);
      }
      if (entry?.waits && distance > settings.loadDistance && !sight) entry.waits = false;
      found.push({ actor, settings, distance, sight, loaded: state !== "Unloaded" });
    }
    return found;
  }

  /** The Portals that lead into these Scenes, looked up once a survey and only when it has such a Scene. */
  private portalsInto(): () => ReturnType<typeof livePortals> {
    let found: ReturnType<typeof livePortals> | undefined;
    return () => found ??= livePortals(this.host.world(), (actor) => this.host.streams().actorReady(actor), this.portalScenes()).filter(({ into }) => into.length);
  }

  private distance(component: ActorComponent, settings: SceneStreamingProperties, points: readonly Vec3[]): number {
    const origin = componentWorldTransform(component, (guid) => this.host.world().findActor(guid));
    return origin ? Math.min(...points.map((point) => sceneStreamingDistance(origin, settings, point, this.host.flat()))) : Infinity;
  }

  private playerPoints(): Vec3[] {
    const points = this.host.playerActors().flatMap((actor) => this.host.worldPosition(actor) ?? []);
    if (points.length) this.hadPlayer = true;
    const view = this.hadPlayer ? null : this.host.viewPoint();
    return view ? [view] : points;
  }

  /** The actors whose Scenes stay: near enough, held by a script, or around a wanted Scene or the player. */
  private kept(candidates: readonly Candidate[]): Set<Actor> {
    const streams = this.host.streams(), kept = new Set<Actor>();
    const keepAround = (actor: Actor): void => {
      for (let around = streams.actorInstance(actor)?.actor; around && !kept.has(around); around = streams.actorInstance(around)?.actor) kept.add(around);
    };
    for (const actor of this.host.playerActors()) keepAround(actor);
    // With Auto Load on or off: what a script holds would go with the Scene around it.
    for (const [actor, { heldLoad }] of this.entries) if (heldLoad !== null && heldLoad === streams.loadIdOf(actor)) { kept.add(actor); keepAround(actor); }
    for (const candidate of candidates) {
      const { actor, settings, distance, sight, loaded } = candidate;
      if (loaded ? distance > sceneStreamingKeepDistance(settings) && !sight : !this.wanted(candidate)) continue;
      if (loaded) kept.add(actor);
      keepAround(actor);
    }
    return kept;
  }

  /** Whether a Scene that is not loaded is to load. */
  private wanted({ actor, settings, distance, sight }: Candidate): boolean {
    return (distance <= settings.loadDistance || sight > 0) && !this.entries.get(actor)?.waits;
  }

  /** The next Scene to load: the nearest of the near ones, else the one largest in view; the first in the world's order of equals. */
  private next(candidates: readonly Candidate[]): Actor | null {
    let first: Candidate | null = null;
    const near = ({ distance, settings }: Candidate) => distance <= settings.loadDistance;
    for (const candidate of candidates) {
      if (candidate.loaded || !this.wanted(candidate)) continue;
      if (!first || (near(candidate) !== near(first) ? near(candidate) : near(first) ? candidate.distance < first.distance : candidate.sight > first.sight)) first = candidate;
    }
    return first?.actor ?? null;
  }

  private async begin(actor: Actor): Promise<void> {
    const entry = this.entry(actor);
    entry.idle = 0;
    try {
      await this.host.streams().load(actor);
    } catch (error) {
      // One that fails is tried again when the player comes near the next time.
      entry.waits = true;
      this.report(error);
    }
  }

  private report(error: unknown): void {
    if (!this.host.stopped() && (error as { name?: string } | null)?.name !== "AbortError") this.host.reportError(error);
  }
}
