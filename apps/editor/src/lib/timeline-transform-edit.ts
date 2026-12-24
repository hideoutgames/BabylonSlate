import {
  evaluateTimelineTrack,
  type QuaternionTuple,
  type SerializedActor,
  type SerializedScene,
  type SerializedTimelineClip,
  type TimelinePropertyTrack,
} from "@haptic/core";
import { applyLiveGizmoToActor, type LiveGizmoTransform } from "./gizmo-drag-commit";
import { anglesNear, enteredAngles } from "./rotation-angles";
import { authoredTimelineValue, type TimelinePropertyContext } from "./timeline-property-catalog";
import { setTimelineKeys, withTimelineClip, type NewId } from "./timeline-track-edits";

/**
 * A viewport gizmo edit while the viewport previews a Timeline Clip. Channels
 * (Location, Rotation, Scale) the clip animates take keys at the playhead with
 * Auto Key, or become unkeyed values without it; every other change edits the
 * document as in Design mode, so the animation is never baked into the actor.
 */
export interface TimelineTransformEdit {
  /** The scene to commit, or the same object when only unkeyed values changed. */
  scene: SerializedScene;
  /** Track id to the value the preview shows until it is keyed. */
  unkeyed: Map<string, unknown>;
}

type Channel = "location" | "rotation" | "scale";
const CHANNELS: readonly Channel[] = ["location", "rotation", "scale"];
const EPSILON = 1e-4;

const vec = (value: readonly number[]) => ({ x: value[0]!, y: value[1]!, z: value[2]! });
const num = (value: unknown, name: string) => {
  const field = value && typeof value === "object" ? (value as Record<string, unknown>)[name] : undefined;
  return typeof field === "number" && Number.isFinite(field) ? field : 0;
};

/** The rotator typed in the Inspector, or the one of `quaternion` nearest `previous`, so a turn past 180° keys as 190, not -170. */
function rotatorOf(quaternion: QuaternionTuple, previous: unknown) {
  const [pitch, yaw, roll] = enteredAngles(quaternion) ?? anglesNear(quaternion, [num(previous, "pitch"), num(previous, "yaw"), num(previous, "roll")]);
  return { pitch, yaw, roll };
}

function sameValue(a: unknown, b: unknown): boolean {
  const names = ["x", "y", "z", "pitch", "yaw", "roll"];
  return names.every((name) => Math.abs(num(a, name) - num(b, name)) < EPSILON);
}

function liveChannelValue(channel: Channel, live: LiveGizmoTransform, previous: unknown): unknown {
  if (channel === "location") return vec(live.position);
  if (channel === "scale") return vec(live.scale);
  return rotatorOf(live.rotation, previous);
}

export function timelineTransformEdit(
  scene: SerializedScene,
  clip: SerializedTimelineClip,
  time: number,
  lives: readonly LiveGizmoTransform[],
  options: {
    autoKey: boolean;
    unkeyed: ReadonlyMap<string, unknown>;
    newId: NewId;
    /** A track without keys leaves its channel to edit the actor (the clip asset Viewport's proxies). */
    keyedTracksOnly?: boolean;
  },
): TimelineTransformEdit {
  const unkeyed = new Map<string, unknown>();
  const keys: Array<{ trackId: string; time: number; value: unknown }> = [];
  const byId = new Map(lives.map((live) => [live.actorId, live]));
  const actors = scene.actors.map((actor): SerializedActor => {
    const live = byId.get(actor.id);
    if (!live) return actor;
    const tracks = new Map<Channel, TimelinePropertyTrack>();
    let sizeAnimated = false;
    for (const track of clip.objects.find((object) => object.actorId === actor.id)?.tracks ?? []) {
      if (options.keyedTracksOnly && track.keys.length === 0) continue;
      if (!track.muted && track.target.kind === "transform" && CHANNELS.includes(track.target.property as Channel)) {
        tracks.set(track.target.property as Channel, track);
      }
      if (!track.muted && track.target.componentId && ["width", "height"].includes(track.target.property)) sizeAnimated = true;
    }
    // A resize the clip's Scale takes, or one of a size the clip animates, stays a scale: the element's own Width and Height keep their authored value.
    const edited = applyLiveGizmoToActor(actor, live, { keepOwnSize: tracks.has("scale") || sizeAnimated });
    if (tracks.size === 0) return edited;
    const transform = { ...edited.transform };
    for (const [channel, track] of tracks) {
      // The animated channel keeps its authored value in the document.
      if (channel === "location") transform.position = actor.transform.position;
      else if (channel === "rotation") transform.rotation = actor.transform.rotation;
      else transform.scale = actor.transform.scale;
      const shown = options.unkeyed.has(track.id) ? options.unkeyed.get(track.id) : evaluateTimelineTrack(track, time);
      const value = liveChannelValue(channel, live, shown);
      if (shown !== undefined && sameValue(value, shown)) continue;
      if (options.autoKey) keys.push({ trackId: track.id, time, value });
      else unkeyed.set(track.id, value);
    }
    return { ...edited, transform };
  });
  const changedActors = actors.some((actor, index) => actor !== scene.actors[index]
    && JSON.stringify(actor) !== JSON.stringify(scene.actors[index]));
  let next = changedActors ? { ...scene, actors } : scene;
  if (keys.length) next = withTimelineClip(next, setTimelineKeys(clip, keys, options.newId));
  return { scene: next, unkeyed };
}

/** What a track's target stores on an actor, for telling whether an edit changed it. */
function storedTarget(actor: SerializedActor, track: TimelinePropertyTrack): unknown {
  const { target } = track;
  switch (target.kind) {
    case "transform":
      return target.property === "location" ? actor.transform.position
        : target.property === "rotation" ? actor.transform.rotation
        : target.property === "scale" ? actor.transform.scale : undefined;
    case "visible": return [actor.visible, actor.visibility];
    // A Class variable's value is stored by member id, which the track names.
    case "variable": return actor.variables?.[target.property];
    default: return actor.components.find((entry) => entry.id === target.componentId)?.properties[target.property];
  }
}

/** `actor` with what `track` drives taken from `from`: the authored value an edit must not overwrite. */
function withStoredTarget(actor: SerializedActor, from: SerializedActor, track: TimelinePropertyTrack): SerializedActor {
  const { target } = track;
  switch (target.kind) {
    case "transform": {
      const transform = { ...actor.transform };
      if (target.property === "location") transform.position = from.transform.position;
      else if (target.property === "rotation") transform.rotation = from.transform.rotation;
      else if (target.property === "scale") transform.scale = from.transform.scale;
      return { ...actor, transform };
    }
    case "visible": {
      const next = { ...actor, visible: from.visible };
      if (from.visibility === undefined) delete next.visibility; else next.visibility = from.visibility;
      return next;
    }
    case "variable": {
      const variables = { ...actor.variables };
      if (from.variables && Object.hasOwn(from.variables, target.property)) variables[target.property] = from.variables[target.property];
      else delete variables[target.property];
      if (Object.keys(variables).length > 0) return { ...actor, variables };
      const { variables: _dropped, ...rest } = actor;
      void _dropped;
      return rest;
    }
    default: {
      const source = from.components.find((entry) => entry.id === target.componentId);
      return { ...actor, components: actor.components.map((component) => {
        if (component.id !== target.componentId) return component;
        const properties = { ...component.properties };
        if (source && Object.hasOwn(source.properties, target.property)) properties[target.property] = source.properties[target.property];
        else delete properties[target.property];
        return { ...component, properties };
      }) };
    }
  }
}

/**
 * An actor Inspector edit in Timeline mode. The Inspector shows `shown` (the
 * clip at the playhead with the unkeyed values) and `edited` is that scene with
 * the edit. Properties the clip does not animate edit `authored` as in Design
 * mode. Animated Location, Rotation and Scale go through `timelineTransformEdit`
 * as a gizmo move to the edited transform does (a key with Auto Key, else an
 * unkeyed value); other animated properties (Visible, Class variables and
 * component properties) set a key at the playhead, as the Timeline
 * Inspector's values do, and drop that track's unkeyed value.
 */
export function timelineInspectorEdit(
  authored: SerializedScene,
  shown: SerializedScene,
  edited: SerializedScene,
  clip: SerializedTimelineClip,
  time: number,
  options: {
    autoKey: boolean;
    unkeyed: ReadonlyMap<string, unknown>;
    newId: NewId;
    context: TimelinePropertyContext;
  },
): TimelineTransformEdit & { keyed: ReadonlySet<string> } {
  const authoredById = new Map(authored.actors.map((actor) => [actor.id, actor]));
  const shownById = new Map(shown.actors.map((actor) => [actor.id, actor]));
  const tracksOf = new Map(clip.objects.map((object) => [object.actorId, object.tracks.filter((track) => !track.muted)]));
  const keys: Array<{ trackId: string; time: number; value: unknown }> = [];
  const lives: LiveGizmoTransform[] = [];
  const actors = edited.actors.map((actor) => {
    const tracks = tracksOf.get(actor.id);
    const before = authoredById.get(actor.id);
    const seen = shownById.get(actor.id);
    if (!tracks?.length || !before || !seen) return actor;
    let next = actor;
    let moved = false;
    for (const track of tracks) {
      const changed = JSON.stringify(storedTarget(actor, track)) !== JSON.stringify(storedTarget(seen, track));
      next = withStoredTarget(next, before, track);
      if (!changed) continue;
      if (track.target.kind === "transform") moved = true;
      else keys.push({ trackId: track.id, time, value: authoredTimelineValue(actor, track.target, track.valueType, options.context) });
    }
    if (moved) lives.push({ actorId: actor.id, position: actor.transform.position, rotation: actor.transform.rotation, scale: actor.transform.scale });
    return next;
  });
  let scene: SerializedScene = { ...edited, actors };
  let keyedClip = clip;
  if (keys.length) {
    keyedClip = setTimelineKeys(clip, keys, options.newId);
    scene = withTimelineClip(scene, keyedClip);
  }
  const keyed = new Set(keys.map((entry) => entry.trackId));
  const unkeyed = new Map([...options.unkeyed].filter(([trackId]) => !keyed.has(trackId)));
  const moved = lives.length ? timelineTransformEdit(scene, keyedClip, time, lives, { ...options, unkeyed }) : { scene, unkeyed: new Map<string, unknown>() };
  return { scene: sameDocument(moved.scene, authored) ? authored : moved.scene, unkeyed: moved.unkeyed, keyed };
}

/** Whether an edit left the document as it was: only unkeyed values changed. */
function sameDocument(next: SerializedScene, authored: SerializedScene): boolean {
  if (next === authored) return true;
  const { actors, timelineClips, ...rest } = next;
  const { actors: authoredActors, timelineClips: authoredClips, ...authoredRest } = authored;
  return actors.length === authoredActors.length
    && actors.every((actor, index) => actor === authoredActors[index] || JSON.stringify(actor) === JSON.stringify(authoredActors[index]))
    && (timelineClips === authoredClips || JSON.stringify(timelineClips) === JSON.stringify(authoredClips))
    && Object.keys(rest).length === Object.keys(authoredRest).length
    && Object.entries(rest).every(([name, value]) => value === (authoredRest as Record<string, unknown>)[name]);
}
