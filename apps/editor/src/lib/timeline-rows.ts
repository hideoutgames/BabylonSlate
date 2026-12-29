import { holdsSearchWords, searchWords } from "@haptic/core";
import type {
  CurveInterpolation,
  SerializedActor,
  SerializedScene,
  SerializedTimelineClip,
  TimelineEventTrack,
  TimelineObjectTrack,
  TimelinePropertyTrack,
  TimelineValueType,
} from "@haptic/core";
import { frameAt, keyRefId, type KeyRef, type KeyframeShape } from "@haptic/editor-kit";
import {
  authoredTimelineValue,
  timelineComponentLabel,
  timelinePropertyEntries,
  timelineTargetKey,
  timelineTrackProblem,
  type TimelinePropertyContext,
  type TimelineTrackProblem,
} from "./timeline-property-catalog";
import { INTERPOLATED_VALUE_TYPES, timelineKeyValueAt, type TrackKeyRef } from "./timeline-track-edits";
import { TIMELINE_EVENTS_ROW_ID, timelineEventKeyValue } from "./timeline-event-edits";

/**
 * What the Timeline window lists for a clip: a group row per animated actor
 * (its lane sums its tracks' keys) followed, when open, by a row per track.
 */

export interface TimelineRowKey {
  id: string;
  time: number;
  shape: KeyframeShape;
  label?: string;
}

export interface TimelineRowModel {
  /** The object id for groups, the track id for tracks. */
  id: string;
  kind: "group" | "track";
  objectId: string;
  actor: SerializedActor | undefined;
  track?: TimelinePropertyTrack;
  /** Rows under Events: the Custom Event Track. */
  eventTrack?: TimelineEventTrack;
  label: string;
  /** The value at the playhead, as text. */
  value?: string;
  keys: TimelineRowKey[];
  connect: boolean;
  gradient?: Array<{ time: number; color: string }>;
  muted: boolean;
  expanded?: boolean;
  /** A track (or an object's group) that cannot animate: drawn in red, reported in Compiler Results. */
  problem?: TimelineTrackProblem;
}

/** Constant steps (square), Linear (diamond), Auto and Custom (circle), easings (hourglass). */
export function timelineKeyShape(valueType: TimelineValueType, interpolation: CurveInterpolation): KeyframeShape {
  if (!INTERPOLATED_VALUE_TYPES.has(valueType) || interpolation === "constant") return "square";
  if (interpolation === "linear") return "diamond";
  if (interpolation === "auto" || interpolation === "custom") return "circle";
  return "hourglass";
}

const number = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);
/** Two decimals; a value that rounds to zero reads 0.00, never -0.00. */
const fixed = (value: unknown) => {
  const text = number(value).toFixed(2);
  return text === "-0.00" ? "0.00" : text;
};
const short = (value: unknown) => {
  const n = number(value);
  return Number.isInteger(n) ? String(n) : fixed(n);
};
const field = (value: unknown, name: string) => (value && typeof value === "object" ? (value as Record<string, unknown>)[name] : undefined);
const channel = (value: unknown) => Math.round(Math.min(1, Math.max(0, number(value))) * 255).toString(16).padStart(2, "0");

/** A key value as the track list shows it. */
export function formatTimelineValue(valueType: TimelineValueType, value: unknown, assetName?: (guid: string) => string | undefined): string {
  switch (valueType) {
    case "float": return fixed(value);
    case "int": return String(Math.round(number(value)));
    case "bool": return value === true ? "True" : "False";
    case "vec2": return `${short(field(value, "x"))}, ${short(field(value, "y"))}`;
    case "vec3": return `${short(field(value, "x"))}, ${short(field(value, "y"))}, ${short(field(value, "z"))}`;
    case "rotator": return `${short(field(value, "pitch"))}, ${short(field(value, "yaw"))}, ${short(field(value, "roll"))}`;
    case "color": return `#${channel(field(value, "x"))}${channel(field(value, "y"))}${channel(field(value, "z"))}`;
    case "asset": return typeof value === "string" && value ? assetName?.(value) ?? value : "None";
    default: return typeof value === "string" ? `"${value}"` : "";
  }
}

/** A colour key value as CSS, for the lane gradient. */
function timelineCssColor(value: unknown): string {
  const byte = (name: string) => Math.round(Math.min(1, Math.max(0, number(field(value, name)))) * 255);
  const alpha = field(value, "w");
  return `rgba(${byte("x")}, ${byte("y")}, ${byte("z")}, ${typeof alpha === "number" ? Math.min(1, Math.max(0, alpha)) : 1})`;
}

/** Property labels by `timelineTargetKey`, for one actor. */
export function timelinePropertyLabels(actor: SerializedActor | undefined, context: TimelinePropertyContext): Map<string, string> {
  return new Map([...timelinePropertyEntries(actor, context)].map(([key, entry]) => [key, entry.label]));
}

/** A track's label: the property, after the component's name for component tracks. */
export function timelineTrackLabel(actor: SerializedActor | undefined, track: TimelinePropertyTrack, labels: ReadonlyMap<string, string>): string {
  // A Class variable named by an id its Class no longer has: the variable was deleted.
  const property = labels.get(timelineTargetKey(track.target)) ?? (track.target.kind === "variable" ? "Unknown Variable" : track.target.property);
  if (track.target.kind !== "component") return property;
  const component = actor?.components.find((entry) => entry.id === track.target.componentId);
  return `${component ? timelineComponentLabel(component) : "Missing Component"} › ${property}`;
}

/** The summary key id a group row shows for every key on one frame. */
const summaryKeyId = (frame: number) => `f${frame}`;

export interface TimelineRowStructureOptions {
  scene: SerializedScene;
  clip: SerializedTimelineClip;
  /** Object ids whose tracks are hidden. */
  collapsed: ReadonlySet<string>;
  filter: string;
  actorName: (actor: SerializedActor) => string;
  context: TimelinePropertyContext;
  assetName?: (guid: string) => string | undefined;
}

export interface TimelineRowsOptions extends TimelineRowStructureOptions {
  time: number;
}

/** Each property track row's authored value, which its playhead value falls back to. */
const authoredValues = new WeakMap<TimelineRowModel, unknown>();
/** Each structure row's last row with a value (`timelineRowValues`). */
const valuedRows = new WeakMap<TimelineRowModel, TimelineRowModel>();

function trackRow(
  object: TimelineObjectTrack,
  actor: SerializedActor | undefined,
  track: TimelinePropertyTrack,
  label: string,
  problem: TimelineTrackProblem | undefined,
  options: TimelineRowStructureOptions,
): TimelineRowModel {
  const interpolates = INTERPOLATED_VALUE_TYPES.has(track.valueType);
  const row: TimelineRowModel = {
    id: track.id,
    kind: "track",
    objectId: object.id,
    actor,
    track,
    label,
    value: undefined,
    keys: track.keys.map((key) => ({ id: key.id, time: key.Time, shape: timelineKeyShape(track.valueType, key.Interpolation) })),
    connect: interpolates && track.keys.length > 1 && track.valueType !== "color",
    ...(track.valueType === "color" && track.keys.length > 0
      ? { gradient: track.keys.map((key) => ({ time: key.Time, color: timelineCssColor(key.Value) })) }
      : {}),
    muted: track.muted === true || !actor,
    ...(problem ? { problem } : {}),
  };
  authoredValues.set(row, actor ? authoredTimelineValue(actor, track.target, track.valueType, options.context) : undefined);
  return row;
}

/** A property track row's value at `time`, as text. */
function trackValueAt(row: TimelineRowModel, time: number, assetName?: (guid: string) => string | undefined): string | undefined {
  const value = timelineKeyValueAt(row.track!, time, authoredValues.get(row));
  return value === undefined ? undefined : formatTimelineValue(row.track!.valueType, value, assetName);
}

/**
 * The rows with each property track's value at `time`. A structure row whose
 * value is unchanged gives the same row as before, and `previous`, an earlier
 * result, is returned itself when every row is the same.
 */
export function timelineRowValues(
  structure: readonly TimelineRowModel[],
  time: number,
  assetName?: (guid: string) => string | undefined,
  previous?: readonly TimelineRowModel[],
): readonly TimelineRowModel[] {
  const rows = structure.map((row) => {
    if (row.kind !== "track" || !row.track) return row;
    const value = trackValueAt(row, time, assetName);
    const before = valuedRows.get(row);
    if (before && before.value === value) return before;
    const valued = { ...row, value };
    valuedRows.set(row, valued);
    return valued;
  });
  return previous?.length === rows.length && rows.every((row, index) => row === previous[index]) ? previous : rows;
}

/** Whether two rows of one id show the same; a track's keys and gradient follow from the track itself. */
function sameRow(a: TimelineRowModel, b: TimelineRowModel): boolean {
  return (["kind", "objectId", "actor", "track", "eventTrack", "label", "value", "connect", "muted", "expanded", "problem"] as const)
    .every((name) => a[name] === b[name]) &&
    a.keys.length === b.keys.length &&
    a.keys.every((key, index) => {
      const other = b.keys[index]!;
      return key.id === other.id && key.time === other.time && key.shape === other.shape && key.label === other.label;
    });
}

/** The rows the Timeline lists, with each track's value at `options.time`. */
export function timelineRows(options: TimelineRowsOptions): readonly TimelineRowModel[] {
  return timelineRowValues(timelineRowStructure(options), options.time, options.assetName);
}

/**
 * The rows the Timeline lists, without the playhead: labels, problems, keys,
 * gradients and connections. Property track values are left for
 * `timelineRowValues`, so a playhead move does not rebuild them. Rows that
 * show the same as in `previous`, an earlier result, keep their identity.
 */
export function timelineRowStructure(options: TimelineRowStructureOptions, previous: readonly TimelineRowModel[] = []): TimelineRowModel[] {
  const { scene, clip, collapsed, filter, actorName, context } = options;
  const words = searchWords(filter);
  const rows: TimelineRowModel[] = [];
  for (const object of clip.objects) {
    const actor = scene.actors.find((entry) => entry.id === object.actorId);
    const label = actor ? actorName(actor) : "Missing Actor";
    const groupMatches = holdsSearchWords(label.toLowerCase(), words);
    const entries = timelinePropertyEntries(actor, context);
    const labels = new Map([...entries].map(([key, entry]) => [key, entry.label]));
    const tracks = object.tracks
      .map((track) => ({ track, label: timelineTrackLabel(actor, track, labels), problem: timelineTrackProblem(actor, track, entries) }))
      .filter((entry) => groupMatches || holdsSearchWords(entry.label.toLowerCase(), words));
    if (!groupMatches && tracks.length === 0) continue;
    const frames = new Map<number, number>();
    for (const track of object.tracks) for (const key of track.keys) frames.set(frameAt(key.Time, clip.frameRate), key.Time);
    const expanded = !collapsed.has(object.id) || words.length > 0;
    rows.push({
      id: object.id,
      kind: "group",
      objectId: object.id,
      actor,
      label,
      ...(object.tracks.length > 0 ? {} : { value: "No Tracks" }),
      keys: [...frames].sort((a, b) => a[0] - b[0]).map(([frame, keyTime]) => ({ id: summaryKeyId(frame), time: keyTime, shape: "diamond" })),
      connect: false,
      muted: !actor,
      ...(object.tracks.length > 0 ? { expanded } : {}),
      ...(actor ? {} : { problem: "missing_target" as const }),
    });
    if (!expanded) continue;
    for (const entry of tracks) rows.push(trackRow(object, actor, entry.track, entry.label, entry.problem, options));
  }
  rows.push(...eventRows(options));
  if (previous.length === 0) return rows;
  const before = new Map(previous.map((row) => [row.id, row]));
  return rows.map((row) => {
    const old = before.get(row.id);
    if (!old || !sameRow(old, row)) return row;
    // A Class variable's default can change while the row's own actor and track stay.
    authoredValues.set(old, authoredValues.get(row));
    return old;
  });
}

/** An event key's label: its first input's value, or the event's name when it has no inputs. */
function eventKeyLabel(track: TimelineEventTrack, key: TimelineEventTrack["keys"][number], assetName?: (guid: string) => string | undefined): string {
  const input = track.inputs[0];
  if (!input) return track.name;
  const value = timelineEventKeyValue(key, input);
  return input.typeId === "string" ? String(value ?? "") || track.name : formatTimelineValue(input.typeId as TimelineValueType, value, assetName);
}

/** The Events group and, while it is open, a row per Custom Event Track. */
function eventRows(options: TimelineRowStructureOptions): TimelineRowModel[] {
  const { clip, collapsed, filter } = options;
  if (clip.eventTracks.length === 0) return [];
  const words = searchWords(filter);
  const groupMatches = holdsSearchWords("events", words);
  const tracks = clip.eventTracks.filter((track) => groupMatches || holdsSearchWords(track.name.toLowerCase(), words));
  if (!groupMatches && tracks.length === 0) return [];
  const frames = new Map<number, number>();
  for (const track of clip.eventTracks) for (const key of track.keys) frames.set(frameAt(key.time, clip.frameRate), key.time);
  const expanded = !collapsed.has(TIMELINE_EVENTS_ROW_ID) || words.length > 0;
  const rows: TimelineRowModel[] = [{
    id: TIMELINE_EVENTS_ROW_ID,
    kind: "group",
    objectId: TIMELINE_EVENTS_ROW_ID,
    actor: undefined,
    label: "Events",
    keys: [...frames].sort((a, b) => a[0] - b[0]).map(([frame, keyTime]) => ({ id: summaryKeyId(frame), time: keyTime, shape: "diamond" })),
    connect: false,
    muted: false,
    expanded,
  }];
  if (!expanded) return rows;
  for (const track of tracks) {
    rows.push({
      id: track.id,
      kind: "track",
      objectId: TIMELINE_EVENTS_ROW_ID,
      actor: undefined,
      eventTrack: track,
      label: track.name,
      value: track.inputs.length ? track.inputs.map((input) => input.name).join(", ") : undefined,
      keys: track.keys.map((key) => ({ id: key.id, time: key.time, shape: "diamond", label: eventKeyLabel(track, key, options.assetName) })),
      connect: false,
      muted: false,
    });
  }
  return rows;
}

/** The keys a summary key on `frame` of a group row (an object, or Events) stands for. */
function groupFrameKeys(clip: SerializedTimelineClip, rowId: string, frame: number): TrackKeyRef[] {
  if (rowId === TIMELINE_EVENTS_ROW_ID) {
    return clip.eventTracks.flatMap((track) => track.keys
      .filter((key) => frameAt(key.time, clip.frameRate) === frame)
      .map((key) => ({ trackId: track.id, keyId: key.id })));
  }
  const object = clip.objects.find((entry) => entry.id === rowId);
  return (object?.tracks ?? []).flatMap((track) => track.keys
    .filter((key) => frameAt(key.Time, clip.frameRate) === frame)
    .map((key) => ({ trackId: track.id, keyId: key.id })));
}

/**
 * Lane key refs (a group's summary keys included) as track key refs: a
 * summary key stands for every key of its object (or of Events) on that frame.
 */
export function trackKeyRefs(clip: SerializedTimelineClip, refs: readonly KeyRef[]): TrackKeyRef[] {
  const out: TrackKeyRef[] = [];
  const seen = new Set<string>();
  const push = (trackId: string, keyId: string) => {
    const id = `${trackId}\u0000${keyId}`;
    if (seen.has(id)) return;
    seen.add(id);
    out.push({ trackId, keyId });
  };
  for (const ref of refs) {
    const group = ref.rowId === TIMELINE_EVENTS_ROW_ID || clip.objects.some((entry) => entry.id === ref.rowId);
    if (!group) {
      push(ref.rowId, ref.keyId);
      continue;
    }
    for (const key of groupFrameKeys(clip, ref.rowId, Number(ref.keyId.slice(1)))) push(key.trackId, key.keyId);
  }
  return out;
}

/** The lanes' selection: the selected track keys, plus each summary key whose keys are all selected. */
export function laneSelection(clip: SerializedTimelineClip, selected: ReadonlySet<string>): ReadonlySet<string> {
  if (selected.size === 0) return selected;
  const shown = new Set(selected);
  for (const object of clip.objects) {
    const byFrame = new Map<number, boolean>();
    for (const track of object.tracks) {
      for (const key of track.keys) {
        const frame = frameAt(key.Time, clip.frameRate);
        const isSelected = selected.has(keyRefId({ rowId: track.id, keyId: key.id }));
        byFrame.set(frame, (byFrame.get(frame) ?? true) && isSelected);
      }
    }
    for (const [frame, all] of byFrame) if (all) shown.add(keyRefId({ rowId: object.id, keyId: summaryKeyId(frame) }));
  }
  const eventFrames = new Map<number, boolean>();
  for (const track of clip.eventTracks) {
    for (const key of track.keys) {
      const frame = frameAt(key.time, clip.frameRate);
      eventFrames.set(frame, (eventFrames.get(frame) ?? true) && selected.has(keyRefId({ rowId: track.id, keyId: key.id })));
    }
  }
  for (const [frame, all] of eventFrames) if (all) shown.add(keyRefId({ rowId: TIMELINE_EVENTS_ROW_ID, keyId: summaryKeyId(frame) }));
  return shown;
}
