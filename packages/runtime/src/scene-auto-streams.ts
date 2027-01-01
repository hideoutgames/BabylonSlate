import { normalizeSceneStreamingProperties, sceneStreamingDistance, sceneStreamingKeepDistance, type SceneStreamingProperties, type Vec3 } from "@haptic/core";
import { Actor, type ActorComponent, type World } from "@haptic/object-model";
import { ParsedComponentProperties } from "./parsed-component-properties";
import type { RuntimeSubsystem } from "./runtime-subsystems";
import type { SceneStreams } from "./scene-streams";
import { componentWorldTransform } from "./tween-transforms";
import { componentOwners } from "./world-component-index";

const settingsOf = new ParsedComponentProperties<SceneStreamingProperties>(normalizeSceneStreamingProperties);

interface SceneAutoStreamsHost {
  world(): World;
  stopped(): boolean;
  streams(): Pick<SceneStreams, "load" | "unload" | "state" | "loadIdOf" | "actorReady" | "actorInstance" | "streamingComponent">;
  /** The player: the actor the game looks through and the one that carries it. */
  playerActors(): readonly Actor[];
  worldPosition(actor: Actor): Vec3 | null;
  /** Where the player is when no actor holds the view; null for nowhere. */
  viewPoint(): Vec3 | null;
  /** The world has no depth (2D). */
  flat(): boolean;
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
}

/** A Scene Streaming actor with Auto Load on, as the frame finds it. */
interface Candidate {
  actor: Actor;
  settings: SceneStreamingProperties;
  distance: number;
  loaded: boolean;
}

/**
 * Auto Load: loads the Scene of each Scene Streaming actor that asks for it while the player is within Load Distance of
 * its bounds, and unloads it once the player has been farther than Unload Distance for Unload Delay. One Scene loads at
 * a time, the nearest first, and the game runs on. There is no limit on how many are loaded.
 *
 * A loaded Scene is kept whatever the distance while a script's Load Scene holds it, while a Scene with Auto Load that
 * it streams itself is wanted, and while the player belongs to it: unloading it would take the player away. Load Scene
 * and Unload Scene of scripts go through here, so the script always wins.
 */
export class SceneAutoStreams implements RuntimeSubsystem {
  private readonly entries = new Map<Actor, AutoStream>();
  /** The actor whose Scene Auto Load is loading. */
  private current: Actor | null = null;
  private readonly host: SceneAutoStreamsHost;

  constructor(host: SceneAutoStreamsHost) { this.host = host; }

  /** A script's Load Scene: it holds the Scene until a script unloads it. */
  load(target: unknown, blocking: boolean): Promise<void> {
    const streams = this.host.streams(), operation = streams.load(target, blocking);
    const loadId = target instanceof Actor && streams.state(target) !== "Unloading" ? streams.loadIdOf(target) : undefined;
    if (loadId !== undefined) Object.assign(this.entry(target as Actor), { heldLoad: loadId, waits: false });
    return operation;
  }

  /** A script's Unload Scene: Auto Load leaves the Scene alone until the player has been out of reach. */
  unload(target: unknown, blocking: boolean): Promise<void> {
    if (target instanceof Actor && !target.destroyed) Object.assign(this.entry(target), { heldLoad: null, waits: true });
    return this.host.streams().unload(target, blocking);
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
      void streams.unload(actor).catch((error: unknown) => this.report(error));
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

  retireActor(actor: Actor): void {
    this.entries.delete(actor);
    if (this.current === actor) this.current = null;
  }

  resetForSceneLoad(): void {
    this.entries.clear();
    this.current = null;
  }

  dispose(): void { this.resetForSceneLoad(); }

  private entry(actor: Actor): AutoStream {
    let entry = this.entries.get(actor);
    if (!entry) this.entries.set(actor, entry = { idle: 0, heldLoad: null, waits: false });
    return entry;
  }

  /** Every actor with Auto Load on whose own Scene runs, and how far the player is from its bounds. */
  private survey(): Candidate[] {
    const world = this.host.world(), owners = componentOwners(world, "SceneStreamingComponent");
    if (!owners.length) return [];
    const streams = this.host.streams(), found: Candidate[] = [];
    let points: readonly Vec3[] | undefined;
    for (const actor of owners) {
      const component = streams.streamingComponent(actor);
      if (!component || actor.destroyed || actor.sceneLayerId) continue;
      const settings = settingsOf.get(component);
      const entry = this.entries.get(actor);
      if (!settings.autoLoad || !settings.sceneGuid) { if (entry) entry.waits = false; continue; }
      const state = streams.state(actor);
      if (state === "Unloading" || !streams.actorReady(actor)) continue;
      const distance = this.distance(component, settings, points ??= this.playerPoints());
      if (entry?.waits && distance > settings.loadDistance) entry.waits = false;
      found.push({ actor, settings, distance, loaded: state !== "Unloaded" });
    }
    return found;
  }

  private distance(component: ActorComponent, settings: SceneStreamingProperties, points: readonly Vec3[]): number {
    const origin = points.length ? componentWorldTransform(component, (guid) => this.host.world().findActor(guid)) : null;
    return origin ? Math.min(...points.map((point) => sceneStreamingDistance(origin, settings, point, this.host.flat()))) : Infinity;
  }

  private playerPoints(): Vec3[] {
    const points = this.host.playerActors().flatMap((actor) => this.host.worldPosition(actor) ?? []);
    const view = points.length ? null : this.host.viewPoint();
    return view ? [view] : points;
  }

  /** The actors whose Scenes stay: near enough, held by a script, or around a wanted Scene or the player. */
  private kept(candidates: readonly Candidate[]): Set<Actor> {
    const streams = this.host.streams(), kept = new Set<Actor>();
    const keepAround = (actor: Actor): void => {
      for (let around = streams.actorInstance(actor)?.actor; around && !kept.has(around); around = streams.actorInstance(around)?.actor) kept.add(around);
    };
    for (const actor of this.host.playerActors()) keepAround(actor);
    for (const { actor, settings, distance, loaded } of candidates) {
      const entry = this.entries.get(actor);
      const wanted = loaded ? distance <= sceneStreamingKeepDistance(settings) || (entry?.heldLoad ?? null) === streams.loadIdOf(actor)
        : distance <= settings.loadDistance && !entry?.waits;
      if (!wanted) continue;
      if (loaded) kept.add(actor);
      keepAround(actor);
    }
    return kept;
  }

  /** The nearest Scene to load, the first in the world's order of those equally near. */
  private next(candidates: readonly Candidate[]): Actor | null {
    let nearest: Candidate | null = null;
    for (const candidate of candidates) {
      if (candidate.loaded || candidate.distance > candidate.settings.loadDistance || this.entries.get(candidate.actor)?.waits) continue;
      if (!nearest || candidate.distance < nearest.distance) nearest = candidate;
    }
    return nearest?.actor ?? null;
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
