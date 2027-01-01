import {
  overlayVisibilityFromVisible,
  storedOverlayVisibility,
  TIMELINE_CLIP_ASSET_CLIP_ID,
  advanceTimelinePlayback,
  timelineTravel,
  type TimelinePlaybackState,
  evaluateTimelineTrack,
  multiplyQuats,
  quatRotateVector,
  rotatorToQuat,
  timelineClipOfAsset,
  timelineEventKeysInSweeps,
  parseTimelineLoopMode,
  timelineStoredValue,
  type SerializedTimelineClip,
  type TimelineClipAssetCatalogEntry,
  type TimelineLoopMode,
  type TimelineSweep,
  type TimelinePropertyTrack,
} from "@haptic/core";
import {
  Actor,
  ActorComponent,
  TimelineClipInstance,
  TimelineClipObject,
  TimelineObject,
  timelineClipClassId,
  timelineProxyAccepts,
  timelineRefiredDispatcherName,
  writeObservedPosition,
  writeObservedRotation,
  writeObservedScale,
  type EngineObject,
  type TimelineProxyBinding,
  type TimelineRestore,
} from "@haptic/object-model";
import { defaultValueForMember, jsIdent } from "@haptic/scripting";
import { copyTransform } from "./actor-world-transform";
import { storedComponentWrite, unchangedComponentWrite } from "./runtime-property-writes";
import { applyTweenTransform } from "./tween-transforms";
import { hasLayerVisibility } from "./scene-layer-visibility";

/** The pose a track keys from: a top-level Scene Layer actor's design pose, as scripts read it. */
const scriptPose = (object: Actor | ActorComponent) => object instanceof Actor ? object.scriptTransform : object.transform;
/** A variable as scripts read it: a component's authored size where layout resized it (`scriptVariable`). */
const scriptValue = (object: Actor | ActorComponent, name: string) => object instanceof ActorComponent ? object.scriptVariable(name) : object.getVariable(name);

/** What Timeline playback needs from the running game. */
export interface TimelineRuntimeHost {
  /** The clips an owner's document authored (the main Scene's or a Scene Layer's), and that document's guid. */
  clipsFor(owner: EngineObject): { documentGuid: string; clips: readonly SerializedTimelineClip[] } | undefined;
  /** Registers a clip class (`TimelineClip:<document>:<clip>`, parent `TimelineClip`) before its object exists. */
  ensureClipClass(classId: string): void;
  /** Registers a Timeline Asset's class (`Timeline:<guid>`, parent `Timeline`) before its object exists. */
  ensureTimelineClass(classId: string): void;
  /** Runs the listeners bound to `owner`'s dispatcher `name` (its runtime identifier). */
  fireDispatcher(owner: EngineObject, name: string, values: readonly unknown[]): void;
  /** A clip or Timeline object ended: its bindings and latent work go. */
  release(object: EngineObject): void;
  /** The live actor an owner placed under an authored actor id, per Scene or Scene Layer copy. */
  ownedActor(owner: EngineObject, actorId: string): Actor | null;
  findActor(guid: string): Actor | null | undefined;
  component(actor: Actor, componentId: string): ActorComponent | null;
  teleportActor(actor: Actor): void;
  refreshComponent(component: ActorComponent, property: string): void;
  /** A 2D or 3D Timeline Clip asset the game packed, for Create. */
  clipAsset(guid: string): TimelineClipAssetCatalogEntry | undefined;
  /** Puts a clip asset instance under reference-based lifetime. */
  register(object: EngineObject): void;
  /** An Output Log warning. */
  warn(message: string): void;
}

/** What one object track writes to: an actor, or a Component proxy's component, and the proxy's binding. */
type TrackTarget = { object: Actor | ActorComponent; binding?: TimelineProxyBinding };
const NO_TARGETS: readonly TrackTarget[] = [];

/** A bound object that was destroyed, or a component whose actor was. */
const boundTargetGone = ({ target }: TimelineProxyBinding): boolean =>
  target.destroyed || (target instanceof ActorComponent && target.owner?.destroyed === true);

/** Whether two values a track can animate (plain data) are the same. */
function sameData(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null || Array.isArray(a) !== Array.isArray(b)) return false;
  const one = a as Record<string, unknown>, other = b as Record<string, unknown>;
  for (const key in one) if (!sameData(one[key], other[key])) return false;
  for (const key in other) if (!(key in one)) return false;
  return true;
}

/**
 * How far a pose may differ and still be the one a clip left: physics writes a Kinematic body's pose back after every
 * step in the single precision of its engine, and in 3D its rotation from a matrix, with either sign.
 */
const POSITION_SLOP = 0.05;
const POSITION_SLOP_SHARE = 1e-6;
const ROTATION_DOT_SLOP = 5e-7;

type Channel = { x: number; y: number; z: number; w?: number };
const sameLength = (a: number, b: number) => Math.abs(a - b) <= POSITION_SLOP + Math.abs(a) * POSITION_SLOP_SHARE;
function samePose(channel: "position" | "rotation" | "scale", a: Channel, b: Channel): boolean {
  if (channel === "position") return sameLength(a.x, b.x) && sameLength(a.y, b.y) && sameLength(a.z, b.z);
  if (channel === "rotation") return 1 - Math.abs(a.x * b.x + a.y * b.y + a.z * b.z + a.w! * b.w!) <= ROTATION_DOT_SLOP;
  return a.x === b.x && a.y === b.y && a.z === b.z;
}

const CHANNEL = { location: "position", rotation: "rotation", scale: "scale" } as const;

const leaveProperty = (restore: TimelineRestore): void => restore.leave();

/** The playback at another time, whose event keys have not fired. */
function at(playback: TimelinePlaybackState, time: number): TimelinePlaybackState {
  const moved = { ...playback, time };
  delete moved.keysFired;
  return moved;
}

/**
 * Plays the Timeline Clips of every loaded Scene and Scene Layer copy, and
 * the instances scripts create of 2D and 3D Timeline Clip assets. Each copy
 * gets its own Timeline Clip objects when it loads; they end with it. An
 * instance lives while a reference reaches it or while it plays. Playing
 * clips advance once per tick, before actors tick, and write their tracks'
 * values to the animated actors (an instance: to its proxies' bound objects)
 * through the same paths tweens use.
 */
export class TimelineRuntime {
  private readonly host: TimelineRuntimeHost;
  private readonly owners = new Map<EngineObject, Map<string, TimelineClipObject>>();
  /** One Timeline object per Timeline Asset for the session, made on first use. */
  private readonly timelines = new Map<string, TimelineObject>();
  /** Live clip asset instances, in creation order. */
  private readonly instances = new Set<TimelineClipInstance>();
  private instanceCount = 0;
  /** What created each instance: while the game is paused the instance plays on if that ticks on pause. */
  private readonly creators = new WeakMap<TimelineClipInstance, EngineObject>();
  /** Owners in `owners` with at least one clip: none means a tick has no clip to step. */
  private ownersWithClips = 0;
  /** `advance`'s snapshot of `owners` and `instances`, reused each tick and emptied after it. */
  private readonly tickOwners: EngineObject[] = [];
  private readonly tickClips: Map<string, TimelineClipObject>[] = [];
  private readonly tickInstances: TimelineClipInstance[] = [];

  constructor(host: TimelineRuntimeHost) {
    this.host = host;
  }

  /** Creates a Scene or Scene Layer copy's clip objects the first time they are needed. */
  private ensure(owner: EngineObject): Map<string, TimelineClipObject> | undefined {
    if (owner.destroyed) return undefined;
    let clips = this.owners.get(owner);
    if (!clips) {
      const document = this.host.clipsFor(owner);
      clips = new Map((document?.clips ?? []).map((clip) => {
        const classId = timelineClipClassId(document!.documentGuid, clip.id);
        this.host.ensureClipClass(classId);
        return [clip.id, new TimelineClipObject(clip, owner, classId)];
      }));
      this.owners.set(owner, clips);
      if (clips.size > 0) this.ownersWithClips += 1;
    }
    return clips;
  }

  /** Ends the clips of a copy that unloaded; references to them read as empty. */
  remove(owner: EngineObject): void {
    const clips = this.owners.get(owner);
    if (!clips) return;
    this.owners.delete(owner);
    if (clips.size > 0) this.ownersWithClips -= 1;
    for (const clip of clips.values()) {
      clip.destroyed = true;
      this.host.release(clip);
    }
  }

  /** Ends every clip, instance and Timeline object: Play stopped. */
  reset(): void {
    for (const owner of [...this.owners.keys()]) this.remove(owner);
    for (const instance of [...this.instances]) {
      instance.destroyed = true;
      this.host.release(instance);
    }
    this.instances.clear();
    for (const timeline of this.timelines.values()) {
      timeline.destroyed = true;
      this.host.release(timeline);
    }
    this.timelines.clear();
  }

  /** A Timeline Asset's Timeline object, made the first time a script asks for it. */
  timeline(assetGuid: unknown): TimelineObject | null {
    const guid = typeof assetGuid === "string" ? assetGuid.trim() : "";
    if (!guid) return null;
    let timeline = this.timelines.get(guid);
    if (!timeline) {
      timeline = new TimelineObject(guid);
      this.host.ensureTimelineClass(timeline.classId);
      this.timelines.set(guid, timeline);
    }
    return timeline;
  }

  /**
   * The asset's clips in the live `owners` (the main Scene, then Scene Layer
   * copies in creation order), optionally only one document's clip.
   */
  timelineClips(timeline: TimelineObject, owners: Iterable<EngineObject>, only?: { documentGuid: string; clipId: string }): TimelineClipObject[] {
    const found: TimelineClipObject[] = [];
    const classId = only ? timelineClipClassId(only.documentGuid, only.clipId) : undefined;
    for (const owner of owners) {
      for (const clip of this.ensure(owner)?.values() ?? []) {
        if (clip.destroyed || clip.clip.timelineAsset !== timeline.assetGuid) continue;
        if (classId && clip.classId !== classId) continue;
        found.push(clip);
        if (classId) return found;
      }
    }
    return found;
  }

  /**
   * A new instance of the clip asset `assetGuid` on its Timeline, with each
   * object in `inputs` (by proxy id) bound Relative. None when the asset is
   * not packed or belongs to another Timeline Asset.
   */
  createInstance(timeline: TimelineObject, assetGuid: string, inputs: Readonly<Record<string, unknown>> = {}, creator: EngineObject | null = null): TimelineClipInstance | null {
    if (timeline.destroyed) return null;
    const entry = this.host.clipAsset(assetGuid);
    if (!entry || entry.payload.timelineAsset !== timeline.assetGuid) return null;
    const classId = timelineClipClassId(entry.guid, TIMELINE_CLIP_ASSET_CLIP_ID);
    this.host.ensureClipClass(classId);
    const proxies = new Map(entry.payload.proxies.map((proxy) => [proxy.id, { name: proxy.name, represents: proxy.represents }]));
    this.instanceCount += 1;
    const instance = new TimelineClipInstance(timelineClipOfAsset(entry.payload, entry.name), timeline, classId, entry.guid, proxies,
      `${entry.guid}:timeline-clip-instance:${this.instanceCount}`);
    for (const [proxyId, object] of Object.entries(inputs)) {
      if (object !== null && object !== undefined) this.bind(instance, proxyId, object, false);
    }
    if (creator) this.creators.set(instance, creator);
    this.instances.add(instance);
    this.host.register(instance);
    return instance;
  }

  /**
   * Adds `object` to a proxy's bound objects; it must be a live actor for an
   * Actor proxy or a component for a Component proxy. Every bound object
   * plays the proxy's tracks, Relative keys offsetting the transform each had
   * when bound; the next tick applies it. Binding an object already bound
   * there takes the new Absolute Transform and base. False when it cannot
   * stand in.
   */
  bind(instance: TimelineClipInstance, proxyId: string, object: unknown, absolute: boolean): boolean {
    const proxy = instance.proxies.get(proxyId);
    if (instance.destroyed || !proxy || !timelineProxyAccepts(proxy.represents, object) || object.destroyed) return false;
    const binding = { target: object, absolute, base: copyTransform(scriptPose(object)) };
    const bound = instance.bindings.get(proxyId);
    const index = bound?.findIndex((entry) => entry.target === object) ?? -1;
    if (!bound) instance.bindings.set(proxyId, [binding]);
    else if (index >= 0) Object.assign(bound[index]!, binding);
    else bound.push(binding);
    return true;
  }

  /** Clears every object bound to a proxy: its tracks stop applying. */
  unbind(instance: TimelineClipInstance, proxyId: string): void {
    instance.bindings.delete(proxyId);
  }

  /** Clears every proxy of the instance. */
  unbindAll(instance: TimelineClipInstance): void {
    instance.bindings.clear();
  }

  /** The objects bound to a proxy, in bind order; destroyed ones are left out. */
  bound(instance: TimelineClipInstance, proxyId: string): Array<Actor | ActorComponent> {
    return (instance.bindings.get(proxyId) ?? []).filter((binding) => !boundTargetGone(binding)).map((binding) => binding.target);
  }

  /** Keeps playing instances alive: hands each to the collector's root visitor. */
  forEachPlayingInstance(visit: (instance: TimelineClipInstance) => void): void {
    for (const instance of this.instances) if (!instance.destroyed && instance.playback.playing) visit(instance);
  }

  /** An instance the collector destroyed: it stops advancing. */
  forget(object: EngineObject): void {
    if (object instanceof TimelineClipInstance) this.instances.delete(object);
  }

  clip(owner: EngineObject | null | undefined, clipId: string): TimelineClipObject | null {
    if (!owner) return null;
    const clip = this.ensure(owner)?.get(clipId);
    return clip && !clip.destroyed ? clip : null;
  }

  /** Every clip of every loaded copy. */
  clips(): TimelineClipObject[] {
    return [...this.owners.values()].flatMap((clips) => [...clips.values()]);
  }

  /**
   * One tick for the live `owners`: Auto Play starts, playing clips move on and
   * apply their values. Copies that ended are dropped. While the game is paused only the clips of what `ticksOnPause`
   * do: a Scene or Scene Layer copy's own, and the instances it or one of its actors created.
   */
  advance(dt: number, owners: Iterable<EngineObject>, canRun: (owner: EngineObject) => boolean, ticksOnPause?: (owner: EngineObject | null | undefined) => boolean): void {
    for (const owner of owners) this.ensure(owner);
    if (this.ownersWithClips === 0) {
      // No clip to step, so no script runs: only copies that ended are dropped.
      this.pruneEnded();
    } else {
      // Clip events run scripts, which may load or end copies: walk the owners present when the tick began.
      const tickOwners = this.tickOwners;
      const tickClips = this.tickClips;
      for (const owner of this.owners.keys()) tickOwners.push(owner);
      for (const clips of this.owners.values()) tickClips.push(clips);
      try {
        for (let index = 0; index < tickOwners.length; index++) {
          const owner = tickOwners[index]!;
          if (owner.destroyed) {
            this.remove(owner);
            continue;
          }
          if (!canRun(owner) || (ticksOnPause && !ticksOnPause(owner))) continue;
          for (const clip of tickClips[index]!.values()) {
            if (!clip.started && clip.clip.autoPlay) this.play(clip);
            this.step(clip, dt);
          }
        }
      } finally {
        tickOwners.length = 0;
        tickClips.length = 0;
      }
    }
    if (this.instances.size === 0) return;
    // Instances never Auto Play; one created this tick by an actor waits for the next.
    const tickInstances = this.tickInstances;
    for (const instance of this.instances) tickInstances.push(instance);
    try {
      for (const instance of tickInstances) {
        if (instance.destroyed) this.instances.delete(instance);
        else if (canRun(instance.owner) && (!ticksOnPause || ticksOnPause(this.creators.get(instance)))) this.step(instance, dt);
      }
    } finally {
      tickInstances.length = 0;
    }
  }

  private step(clip: TimelineClipObject, dt: number): void {
    if (!clip.playback.playing) return;
    const result = advanceTimelinePlayback(clip.playback, clip.clip.length, dt);
    clip.playback = result.state;
    this.apply(clip);
    this.fireStep(clip, result.sweeps, result.cycles, result.finished);
  }

  /**
   * Plays forwards, or in reverse, from where the clip is; a Once clip at the end it moves towards starts over. One that
   * has not played since it was made, or stopped, starts at the end it comes from.
   */
  play(clip: TimelineClipObject, reverse = false): void {
    if (clip.destroyed) return;
    clip.generation += 1;
    this.captureRestore(clip);
    clip.resting = false;
    clip.started = true;
    const playback = clip.playback;
    const direction = reverse ? -1 : 1;
    const length = clip.clip.length;
    const backwards = timelineTravel({ direction, rate: playback.rate }) < 0;
    const atEnd = backwards ? playback.time <= 0 : playback.time >= length;
    const startsOver = clip.rewound || (playback.loopMode === "once" && atEnd);
    clip.rewound = false;
    clip.playback = { ...(startsOver ? at(playback, backwards ? length : 0) : playback), direction, playing: true };
    this.apply(clip);
  }

  playFromStart(clip: TimelineClipObject): void {
    if (clip.destroyed) return;
    clip.rewound = true;
    this.play(clip);
  }

  /** Plays in reverse from the clip's end. */
  reverseFromEnd(clip: TimelineClipObject): void {
    if (clip.destroyed) return;
    clip.rewound = true;
    this.play(clip, true);
  }

  /** Holds the clip where it is; one that waits for its Auto Play stays there. */
  pause(clip: TimelineClipObject): void {
    clip.generation += 1;
    clip.started = true;
    clip.playback = { ...clip.playback, playing: false };
  }

  /** Stops and returns to the start, or to the end while playing backwards. */
  stop(clip: TimelineClipObject): void {
    if (clip.destroyed) return;
    // A Stop shows the clip's start even when it was not playing: what was there before is what a later end restores.
    if (!clip.playback.playing) this.captureRestore(clip);
    clip.generation += 1;
    clip.started = true;
    const time = clip.playback.playing && timelineTravel(clip.playback) < 0 ? clip.clip.length : 0;
    clip.playback = { ...at(clip.playback, time), playing: false };
    clip.resting = true;
    clip.rewound = true;
    this.apply(clip);
    this.leaveRestore(clip);
  }

  /**
   * Moves to `time` and applies the values there. With `fireEvents`, the event
   * keys passed over fire in that direction, both ends included, each once:
   * those where it was unless they have fired, and those there not again.
   */
  setPosition(clip: TimelineClipObject, time: number, fireEvents = false): void {
    if (clip.destroyed || !Number.isFinite(time)) return;
    if (!clip.playback.playing) this.captureRestore(clip);
    clip.generation += 1;
    clip.rewound = false;
    const { time: from, keysFired } = clip.playback;
    const to = Math.min(clip.clip.length, Math.max(0, time));
    const fired = fireEvents || (to === from && keysFired);
    clip.playback = { ...at(clip.playback, to), ...(fired ? { keysFired: true } : {}) };
    this.apply(clip);
    if (clip.resting) this.leaveRestore(clip);
    if (fireEvents && (to !== from || !keysFired)) this.fireStep(clip, [{ from, to, includeFrom: !keysFired, includeTo: true }], 0, false);
  }

  /** Below 0 a playing clip turns around; Reverse then plays it forwards. */
  setPlayRate(clip: TimelineClipObject, rate: number): void {
    if (Number.isFinite(rate)) clip.playback = { ...clip.playback, rate };
  }

  setLoopMode(clip: TimelineClipObject, loopMode: TimelineLoopMode): void {
    clip.playback = { ...clip.playback, loopMode };
  }

  /**
   * The step's event keys in playback order, then On Looped per wrap or turn,
   * then for a Once clip at its end When Finished and On Finished. A listener
   * that changes the clip's playback ends the rest of the step's firing.
   */
  private fireStep(clip: TimelineClipObject, sweeps: readonly TimelineSweep[], cycles: number, finished: boolean): void {
    const generation = clip.generation;
    const live = () => !clip.destroyed && clip.generation === generation;
    for (const { track, key } of timelineEventKeysInSweeps(clip.clip.eventTracks, sweeps)) {
      const values = track.inputs.map((input) =>
        Object.hasOwn(key.values, input.name) ? structuredClone(key.values[input.name]) : defaultValueForMember(input.typeId, input.typeClassId));
      if (!this.fire(clip, track.name, values, live)) return;
    }
    for (let cycle = 0; cycle < cycles; cycle += 1) {
      if (!this.fire(clip, "On Looped", [], live)) return;
    }
    if (!finished) return;
    if (clip.clip.whenFinished === "restore") this.restoreValues(clip);
    this.fire(clip, "On Finished", [], live);
  }

  /**
   * Fires a clip's dispatcher, then its Timeline's `<Event> (<Clip>)` with
   * the clip as the last input. A Timeline no script asked for has no
   * listeners. False once a listener changed the clip's playback.
   */
  private fire(clip: TimelineClipObject, event: string, values: readonly unknown[], live: () => boolean): boolean {
    this.host.fireDispatcher(clip, jsIdent(event), values);
    if (!live()) return false;
    const timeline = clip.clip.timelineAsset ? this.timelines.get(clip.clip.timelineAsset) : undefined;
    if (!timeline || timeline.destroyed) return true;
    // Its listeners get their own copies of the key's values.
    const refired = [...values.map((value) => structuredClone(value)), clip];
    this.host.fireDispatcher(timeline, jsIdent(timelineRefiredDispatcherName(event, clip.clip.name)), refired);
    return live();
  }

  /** Writes every unmuted track's value at the clip's time to its actor or bound objects, coalescing actor teleports. */
  apply(clip: TimelineClipObject): void {
    if (clip.destroyed) return;
    const instance = clip instanceof TimelineClipInstance;
    let teleported: Set<Actor> | null = null;
    for (const object of clip.clip.objects) {
      // A scene clip animates one placed actor: written directly, with no target list built per tick.
      const actor = instance ? null : this.host.ownedActor(clip.owner, object.actorId);
      const targets = instance ? this.trackTargets(clip, object.actorId, true) : NO_TARGETS;
      if (instance ? targets.length === 0 : !actor || actor.destroyed) continue;
      for (const track of object.tracks) {
        if (track.muted) continue;
        const value = evaluateTimelineTrack(track, clip.playback.time);
        if (value === undefined) continue;
        if (actor) {
          if (this.write(actor, undefined, object.actorId, track, value)) (teleported ??= new Set()).add(actor);
        } else {
          for (const target of targets) {
            if (this.write(target.object, target.binding, object.actorId, track, value) && target.object instanceof Actor) {
              (teleported ??= new Set()).add(target.object);
            }
          }
        }
      }
    }
    if (teleported) {
      for (const actor of teleported) this.host.teleportActor(actor);
    }
  }

  /** Drops the copies of owners that ended, without stepping any clip. */
  private pruneEnded(): void {
    for (const owner of this.owners.keys()) if (owner.destroyed) this.remove(owner);
  }

  /**
   * The objects an object track animates: a scene clip's placed actor, or an
   * instance's bound objects (destroyed ones unbind themselves; a proxy
   * nothing was bound to is reported once per Play when `report` is set).
   */
  private trackTargets(clip: TimelineClipObject, actorId: string, report: boolean): TrackTarget[] {
    if (!(clip instanceof TimelineClipInstance)) {
      const actor = this.host.ownedActor(clip.owner, actorId);
      return actor && !actor.destroyed ? [{ object: actor }] : [];
    }
    const bound = clip.bindings.get(actorId);
    if (bound?.some(boundTargetGone)) {
      const live = bound.filter((binding) => !boundTargetGone(binding));
      if (live.length > 0) clip.bindings.set(actorId, live);
      else {
        clip.bindings.delete(actorId);
        // It was bound, and its object ended: nothing to tell the author.
        clip.unboundWarned.add(actorId);
      }
    }
    const live = clip.bindings.get(actorId);
    if (live) return live.map((binding) => ({ object: binding.target, binding }));
    if (report && !clip.unboundWarned.has(actorId)) {
      clip.unboundWarned.add(actorId);
      const proxy = clip.proxies.get(actorId);
      if (proxy) this.host.warn(`${clip.clip.name}: the ${proxy.name} proxy is not bound.`);
    }
    return [];
  }

  private write(object: Actor | ActorComponent, binding: TimelineProxyBinding | undefined, actorId: string, track: TimelinePropertyTrack, value: unknown): boolean {
    const { target } = track;
    if (target.kind === "transform") {
      const channel = CHANNEL[target.property as keyof typeof CHANNEL];
      if (channel && this.writeTransform(object, channel, value, binding)) {
        if (object instanceof Actor) return true;
        this.host.refreshComponent(object, "transform");
      }
      return false;
    }
    if (target.kind === "visible") {
      // On a Scene Layer actor a Visible track drives its Visibility: Visible or Collapsed.
      if (hasLayerVisibility(object)) this.store(object, "visibility", storedOverlayVisibility(overlayVisibilityFromVisible(value === true)));
      else this.store(object, "visible", value === true);
      return false;
    }
    if (target.kind === "variable") {
      this.store(object, target.property, timelineStoredValue(track, value, scriptValue(object, target.property), object instanceof ActorComponent));
      return false;
    }
    const component = this.trackComponent(object, actorId, target.componentId);
    if (!component) return false;
    this.store(component, target.property, timelineStoredValue(track, value, component.scriptVariable(target.property), true));
    return false;
  }

  /** Stores a key's value; a component refreshes unless the property already held it (a held key sends nothing). */
  private store(object: Actor | ActorComponent, name: string, value: unknown): void {
    if (!(object instanceof ActorComponent)) {
      object.setVariable(name, value);
      return;
    }
    const stored = storedComponentWrite(object, name, value);
    // Over a size layout gave the component, a key writes the authored value.
    const sized = object.releaseLayoutSize(name);
    if (!sized && unchangedComponentWrite(object, name, object.getVariable(name), stored)) return;
    object.setVariable(name, stored);
    this.host.refreshComponent(object, name);
  }

  /** A component track's component: on an actor by its authored id, or a Component proxy's own (its id is the proxy's). */
  private trackComponent(object: Actor | ActorComponent, actorId: string, componentId: string | undefined): ActorComponent | null {
    if (!componentId) return null;
    if (object instanceof ActorComponent) return componentId === actorId ? object : null;
    return this.host.component(object, componentId);
  }

  /**
   * A transform key. Scene clips and Absolute bindings set it (an Absolute
   * actor in world space); a Relative binding offsets the transform it had
   * when bound: location turned by its rotation, rotation after it, scale
   * multiplied.
   */
  private writeTransform(object: Actor | ActorComponent, channel: (typeof CHANNEL)[keyof typeof CHANNEL], value: unknown, binding: TimelineProxyBinding | undefined): boolean {
    const findActor = (id: string) => this.host.findActor(id) ?? undefined;
    if (!binding || binding.absolute) {
      return applyTweenTransform(object, channel, value, binding && object instanceof Actor ? "world" : "local", findActor);
    }
    const base = binding.base;
    const next = copyTransform(scriptPose(object));
    const offset = value as Record<string, unknown>;
    if (channel === "position") {
      const turned = quatRotateVector(base.rotation, offset as { x: number; y: number; z: number });
      next.position = { x: base.position.x + turned.x, y: base.position.y + turned.y, z: base.position.z + turned.z };
    } else if (channel === "rotation") {
      next.rotation = multiplyQuats(base.rotation, rotatorToQuat(offset as { pitch: number; yaw: number; roll: number }));
    } else {
      const scale = offset as { x: number; y: number; z: number };
      next.scale = { x: base.scale.x * scale.x, y: base.scale.y * scale.y, z: base.scale.z * scale.z };
    }
    return applyTweenTransform(object, "transform", next, "local", findActor);
  }

  /**
   * The animated properties' values when Play starts, for When Finished: Restore State. Until a finish restores them,
   * a later start keeps what an object still bound had and captures the objects bound since, and what the game changed
   * while the clip lay at rest.
   */
  private captureRestore(clip: TimelineClipObject): void {
    if (clip.clip.whenFinished !== "restore") return;
    const restore = clip.restore ?? new Map<string, TimelineRestore>();
    const targets = clip.clip.objects.map((object) => this.trackTargets(clip, object.actorId, false));
    const bound = new Set(targets.flat().map(({ binding }) => binding));
    for (const [key, { binding }] of restore) if (binding && !bound.has(binding)) restore.delete(key);
    clip.clip.objects.forEach((object, index) => {
      for (const target of targets[index]!) this.captureRestoreOf(restore, target, object.actorId, object.tracks);
    });
    clip.restore = restore;
  }

  /** One animated object's values, keyed by the object and the property, so each bound object restores its own. */
  private captureRestoreOf(restore: Map<string, TimelineRestore>, { object: owner, binding }: TrackTarget, actorId: string, tracks: readonly TimelinePropertyTrack[]): void {
    for (const track of tracks) {
      const { target } = track;
      const key = `${owner.guid}:${actorId}:${target.kind}:${target.componentId ?? ""}:${target.property}`;
      const kept = restore.get(key);
      if (kept && !kept.changed()) continue;
      if (target.kind === "transform") {
        const channel = CHANNEL[target.property as keyof typeof CHANNEL];
        if (!channel) continue;
        const read = (): Channel => scriptPose(owner)[channel];
        const saved = structuredClone(read());
        // Its numbers alone are kept: a script may move a resting clip every tick.
        const left = { x: 0, y: 0, z: 0, w: 0 };
        let rests = false;
        restore.set(key, { binding, leave: () => {
          const now = read();
          left.x = now.x; left.y = now.y; left.z = now.z; left.w = now.w ?? 0;
          rests = true;
        }, changed: () => {
          const moved = rests && !samePose(channel, left, read());
          rests = false;
          return moved;
        }, apply: () => {
          if (owner.destroyed) return;
          if (owner instanceof Actor) owner.restoreLayoutDesign();
          if (channel === "position") {
            const v = saved as { x: number; y: number; z: number };
            writeObservedPosition(owner.transform, v.x, v.y, v.z);
          } else if (channel === "rotation") {
            const q = saved as { x: number; y: number; z: number; w: number };
            writeObservedRotation(owner.transform, q.x, q.y, q.z, q.w);
          } else {
            const s = saved as { x: number; y: number; z: number };
            writeObservedScale(owner.transform, s.x, s.y, s.z);
          }
          if (owner instanceof Actor) this.host.teleportActor(owner);
          else this.host.refreshComponent(owner, "transform");
        } });
        continue;
      }
      const component = target.kind === "component" ? this.trackComponent(owner, actorId, target.componentId) : owner;
      if (!component) continue;
      const name = target.kind === "visible" ? hasLayerVisibility(component) ? "visibility" : "visible" : target.property;
      // A size layout gave the component is captured and restored as its authored value.
      const read = () => scriptValue(component, name);
      const saved = structuredClone(read());
      let left: unknown, rests = false;
      restore.set(key, { binding, leave: () => {
        const now = read();
        if (typeof now !== "object") left = now;
        else if (!sameData(left, now)) left = structuredClone(now);
        rests = true;
      }, changed: () => {
        const set = rests && !sameData(left, read());
        rests = false;
        return set;
      }, apply: () => {
        if (component.destroyed) return;
        if (component instanceof ActorComponent) component.releaseLayoutSize(name);
        component.setVariable(name, structuredClone(saved));
        if (component instanceof ActorComponent) this.host.refreshComponent(component, name);
      } });
    }
  }

  /** The clip came to rest, or moved while it was: what it left its properties at tells what the game sets from here on. */
  private leaveRestore(clip: TimelineClipObject): void {
    clip.restore?.forEach(leaveProperty);
  }

  /** Puts the values from when Play started back; the next Play captures them again. */
  private restoreValues(clip: TimelineClipObject): void {
    for (const restore of clip.restore?.values() ?? []) restore.apply();
    clip.restore = null;
    clip.resting = true;
  }
}

/** Runs a Timeline Clip control node (`timelineClip.*`). */
export function timelineClipControl(
  timelines: TimelineRuntime,
  clip: TimelineClipObject,
  action: string,
  args: Record<string, unknown>,
): void {
  switch (action) {
    case "play": timelines.play(clip); return;
    case "playFromStart": timelines.playFromStart(clip); return;
    case "reverse": timelines.play(clip, true); return;
    case "reverseFromEnd": timelines.reverseFromEnd(clip); return;
    case "pause": timelines.pause(clip); return;
    case "stop": timelines.stop(clip); return;
    case "setPosition": timelines.setPosition(clip, Number(args.time), args.fireEvents === true); return;
    case "setPlayRate": timelines.setPlayRate(clip, Number(args.playRate)); return;
    case "setLoopMode": {
      const loopMode = parseTimelineLoopMode(args.loopMode);
      if (loopMode) timelines.setLoopMode(clip, loopMode);
      return;
    }
  }
}

/** A Timeline Clip read (`timelineClip.get*`, `timelineClip.is*`); a clip that ended with its owner reads as no clip does. */
export function timelineClipState(clip: TimelineClipObject, field: string): number | boolean {
  if (clip.destroyed) return field === "playing" || field === "reversed" ? false : 0;
  switch (field) {
    case "position": return clip.playback.time;
    case "length": return clip.clip.length;
    case "playRate": return clip.playback.rate;
    case "playing": return clip.playback.playing;
    case "reversed": return clip.playback.direction < 0;
    default: return 0;
  }
}

/** Runs a Timeline Proxy node (`timelineProxy.bind*`, `unbind`, `unbindAll`) on a clip asset instance. */
export function timelineProxyControl(
  timelines: TimelineRuntime,
  instance: TimelineClipInstance,
  action: string,
  proxyId: string,
  args: Record<string, unknown>,
): void {
  switch (action) {
    case "bind": timelines.bind(instance, proxyId, args.object, args.absolute === true); return;
    case "unbind": timelines.unbind(instance, proxyId); return;
    case "unbindAll": timelines.unbindAll(instance); return;
  }
}
