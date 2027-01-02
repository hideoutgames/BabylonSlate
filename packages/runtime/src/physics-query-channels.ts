import type { LineTraceOptions, parseRigidBodyProperties } from "@haptic/physics";
import type { Actor } from "@haptic/object-model";
import { COLLISION_CHANNEL_MEMBERS } from "@haptic/scripting";

/** What `PhysicsQueryChannels` uses of `PhysicsWorldSync`. */
export interface QueryChannelHost {
  /** The bound World's `structuralRevision`; 0 before one is bound. */
  structuralRevision(): number;
  /** The motion type last applied to an actor's body; undefined without a body. */
  motionOf(actorId: string): ReturnType<typeof parseRigidBodyProperties>["motionType"] | undefined;
  /** Whether Movement moves the actor (`PhysicsBodyClassification.movementDrive`). */
  hasMovementDrive(actor: Actor): boolean;
  /** The actor each body was created for, by actor guid. */
  readonly bodyOwners: ReadonlyMap<string, Actor>;
  /** Hosts by hosted actor guid. Read at each use: every pass swaps the map. */
  hosts(): ReadonlyMap<string, Actor>;
  /** Actors whose ordinary body an active ragdoll replaced, by guid. */
  readonly ragdollActors: ReadonlyMap<string, Actor>;
  /** Actors whose collision a script switched off: every channel ignores them. */
  readonly collisionOff: ReadonlySet<string>;
}

type BodyChannel = "Static" | "Dynamic" | "Character";
const NO_IDS: ReadonlySet<string> = new Set();

/**
 * What the All, Static, Dynamic, Character, Solid and Triggers query channels
 * mean, and the cached ignore lists behind Static, Dynamic and Character.
 */
export class PhysicsQueryChannels {
  private readonly host: QueryChannelHost;
  /** Channel names already reported as unknown (`warnUnknownChannel`). */
  private readonly unknownChannels = new Set<string>();
  /**
   * Each Static, Dynamic or Character query's ignore list, kept until something it derives from changes:
   * `channelEpoch` for body creation and retirement, a motion change, hosting and ragdolls (`invalidate`), and
   * for Character the World's `structuralRevision`, which a Movement component joining or leaving bumps.
   */
  private readonly channelIgnores = new Map<string, { epoch: number; revision: number; ids: ReadonlySet<string> }>();
  private channelEpoch = 0;
  private channelRebuilds = 0;

  constructor(host: QueryChannelHost) {
    this.host = host;
  }

  /** How many times a channel's ignore list was built, so a test can tell a reused list from a rebuilt one. */
  get builds(): number {
    return this.channelRebuilds;
  }

  /** The bodies, hosting, motion types or ragdolls behind the channels' ignore lists changed. */
  invalidate(): void {
    this.channelEpoch++;
  }

  /** Drops the cached ignore lists (`PhysicsWorldSync.dispose`). */
  clearCache(): void {
    this.channelIgnores.clear();
  }

  /** The backend's options for a query on `options.channel`, whose meaning lives here and nowhere else. */
  options(options?: LineTraceOptions & { channel?: string }): LineTraceOptions | undefined {
    const channel = options?.channel;
    // Actors with collision switched off answer no query; the Static, Dynamic and Character lists already hold them.
    const off = this.host.collisionOff;
    const withOff = (query: LineTraceOptions | undefined) => off.size ? { ...query, ignoreActorSet: off } : query;
    if (!channel) return withOff(options);
    switch (channel) {
      case "All":
        return withOff(options);
      case "Solid":
        return withOff({ ...options, includeTriggers: false });
      case "Triggers":
        // Every backend filters trigger shapes itself, before the hit is chosen.
        return withOff({ ...options, onlyTriggers: true });
      case "Static":
      case "Dynamic":
      case "Character": {
        const ids = this.channelIgnoreList(channel);
        if (!ids.size) return options;
        // The kept set goes beside the caller's own ids, so a query neither copies nor re-hashes it.
        return { ...options, ignoreActorSet: ids };
      }
      default:
        this.warnUnknownChannel(channel);
        return withOff(options);
    }
  }

  /**
   * A name that is no channel (a graph saved before the channels were renamed) is answered as All. It is reported
   * once per name, so a query that runs every frame does not flood the console.
   */
  private warnUnknownChannel(channel: string): void {
    const name = String(channel);
    if (this.unknownChannels.has(name)) return;
    this.unknownChannels.add(name);
    console.warn(`[physics] Unknown collision channel "${name}": the query behaves as All. Use ${COLLISION_CHANNEL_MEMBERS.join(", ")}.`);
  }

  /**
   * The actors a Static, Dynamic or Character query ignores, from the bodies, hosting and ragdolls as they stand.
   * Built on the first query after any of them changed (`invalidate`, plus the World's structure for
   * Character, whose Movement component has no hook) and reused until then, so a query walks no bodies.
   */
  private channelIgnoreList(channel: BodyChannel): ReadonlySet<string> {
    const revision = channel === "Character" ? this.host.structuralRevision() : 0;
    const cached = this.channelIgnores.get(channel);
    if (cached && cached.epoch === this.channelEpoch && cached.revision === revision) return cached.ids;
    if (cached && this.stillIgnores(channel, cached.ids)) {
      cached.epoch = this.channelEpoch;
      cached.revision = revision;
      return cached.ids;
    }
    this.channelRebuilds++;
    const ignored = new Set<string>();
    const hosts = this.host.hosts();
    for (const [actorId, actor] of this.host.bodyOwners)
      if (!hosts.has(actorId) && !this.answers(channel, actor)) ignored.add(actorId);
    // Hosted shapes, and a hosted actor's own triggers, answer as their host.
    for (const [actorId, host] of hosts)
      if (!this.answers(channel, host)) ignored.add(actorId);
    // An active ragdoll's bones are dynamic and no Movement drives them: Dynamic (and All) keep them.
    if (channel !== "Dynamic") for (const actorId of this.host.ragdollActors.keys()) ignored.add(actorId);
    for (const actorId of this.host.collisionOff) ignored.add(actorId);
    this.channelIgnores.set(channel, { epoch: this.channelEpoch, revision, ids: ignored });
    return ignored;
  }

  /** Whether an actor's body is one that `channel` asks for. */
  private answers(channel: BodyChannel, actor: Actor): boolean {
    if (channel === "Character") return this.host.hasMovementDrive(actor);
    return ((this.host.motionOf(actor.guid) ?? "static") === "static") === (channel === "Static");
  }

  /**
   * Whether a kept list still holds whom the query ignores and no one else. A body that is made anew in every step, as
   * that of a trigger that follows its actor, changes the epoch and not the list, so it is held against what a new one
   * would hold before one is made.
   */
  private stillIgnores(channel: BodyChannel, ids: ReadonlySet<string>): boolean {
    this.held = ids;
    this.asked = channel;
    this.found = 0;
    this.same = true;
    this.host.bodyOwners.forEach(this.holdBody);
    if (this.same) this.host.hosts().forEach(this.holdHosted);
    if (this.same && channel !== "Dynamic") this.host.ragdollActors.forEach(this.holdRagdoll);
    if (this.same) this.host.collisionOff.forEach(this.holdOff);
    return this.same && this.found === ids.size;
  }

  private held: ReadonlySet<string> = NO_IDS;
  private asked: BodyChannel = "Static";
  private found = 0;
  private same = true;
  private readonly hold = (actorId: string): void => {
    if (this.held.has(actorId)) this.found += 1;
    else this.same = false;
  };
  private readonly holdBody = (actor: Actor, actorId: string): void => {
    if (!this.host.hosts().has(actorId) && !this.answers(this.asked, actor)) this.hold(actorId);
  };
  private readonly holdHosted = (host: Actor, actorId: string): void => {
    if (!this.answers(this.asked, host)) this.hold(actorId);
  };
  /** Each counts once, whatever else has it ignored. */
  private readonly holdRagdoll = (_actor: Actor, actorId: string): void => {
    if (!this.ignoredByBody(actorId)) this.hold(actorId);
  };
  private readonly holdOff = (actorId: string): void => {
    if (!this.ignoredByBody(actorId) && !(this.asked !== "Dynamic" && this.host.ragdollActors.has(actorId))) this.hold(actorId);
  };
  private ignoredByBody(actorId: string): boolean {
    const answering = this.host.hosts().get(actorId) ?? this.host.bodyOwners.get(actorId);
    return answering !== undefined && !this.answers(this.asked, answering);
  }
}
