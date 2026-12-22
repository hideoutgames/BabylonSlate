import {
  MIN_TIMELINE_CLIP_LENGTH,
  TIMELINE_FRAME_RATES,
  type SerializedActor,
  type SerializedTimelineClip,
  type TimelineFrameRate,
  type TimelineEventTrack,
  type TimelineKey,
  type TimelineLoopMode,
  type TimelineValueType,
  type TimelinePropertyTrack,
  type TimelineWhenFinished,
} from "@haptic/core";
import {
  PanelFrame,
  PinListEditor,
  DocumentationOwnerContext,
  PropertyGrid,
  frameAt,
  keyRefFromId,
  pinPickerLabel,
  snapToFrame,
  type PinListRow,
  type PropertyRow,
  type ScrollMemoryBinding,
} from "@haptic/editor-kit";
import { useRef, type Dispatch, type SetStateAction } from "react";
import { useRegistryState } from "../context/document-context";
import { useTimelineClip, useTimelinePropertyContext } from "../context/use-timeline-clip";
import { jsonEqual } from "../lib/component-overrides";
import { WORLD_LENGTH_ROW } from "../lib/component-property-row-helpers";
import { sceneActorDisplayNames } from "../lib/scene-actor-names";
import { timelineInterpolationOptions } from "../lib/timeline-interpolation";
import { useProjectCustomEasingCurves } from "../lib/use-custom-easing-curves";
import { GUIDE_OWNERS } from "../lib/documentation-targets";
import { formatTimelineValue, timelinePropertyLabels, timelineTrackLabel } from "../lib/timeline-rows";
import { renameClip } from "../lib/timeline-clip-edits";
import { useTimelinePlayheadTime, type TimelinePlayhead } from "../lib/timeline-playhead";
import { authoredTimelineValue, type TimelinePropertyContext } from "../lib/timeline-property-catalog";
import {
  INTERPOLATED_VALUE_TYPES,
  deleteTimelineKeys,
  findTimelineTrack,
  setTimelineKeyInterpolation,
  setTimelineKeyTime,
  setTimelineKeyValue,
  setTimelineKeys,
  setTimelineTrackMuted,
  timelineKeyAt,
  timelineKeyValueAt,
  withTimelineClip,
  type TrackKeyRef,
} from "../lib/timeline-track-edits";
import {
  TIMELINE_EVENT_INPUT_TYPES,
  findTimelineEventTrack,
  renameTimelineEventTrack,
  setTimelineEventKeyTime,
  setTimelineEventKeyValue,
  setTimelineEventTrackInputs,
  syncTimelineEventDispatcher,
  timelineEventKeyValue,
  type TimelineEventKey,
} from "../lib/timeline-event-edits";
import { memberPinRows, memberPinsFromRows } from "./inspector-member-rows";

const LOOP_MODES: ReadonlyArray<{ value: TimelineLoopMode; label: string }> = [
  { value: "once", label: "Once" },
  { value: "loop", label: "Loop" },
  { value: "pingPong", label: "Ping Pong" },
];
const WHEN_FINISHED: ReadonlyArray<{ value: TimelineWhenFinished; label: string }> = [
  { value: "keep", label: "Keep State" },
  { value: "restore", label: "Restore State" },
];

const num = (value: unknown, fallback = 0) => (typeof value === "number" && Number.isFinite(value) ? value : fallback);
const field = (value: unknown, name: string, fallback = 0) =>
  num(value && typeof value === "object" ? (value as Record<string, unknown>)[name] : undefined, fallback);

/** A value row by value type: a property key's Value, or an event key's input. */
function valueRow(
  valueType: TimelineValueType,
  id: string,
  label: string,
  value: unknown,
  onChange: (value: unknown) => void,
  assetName: (guid: string) => string | undefined,
): PropertyRow {
  switch (valueType) {
    case "float":
      return { kind: "number", id, label, value: num(value), precision: 3, onChange };
    case "int":
      return { kind: "number", id, label, value: Math.round(num(value)), precision: 0, onChange: (next) => onChange(Math.round(next)) };
    case "bool":
      return { kind: "boolean", id, label, value: value === true, onChange };
    case "vec2":
      return { kind: "vector3", id, label, axes: ["X", "Y"], value: [field(value, "x"), field(value, "y"), 0],
        onChange: (next) => onChange({ x: next[0], y: next[1] }) };
    case "vec3":
      return { kind: "vector3", id, label, value: [field(value, "x"), field(value, "y"), field(value, "z")],
        onChange: (next) => onChange({ x: next[0], y: next[1], z: next[2] }) };
    case "rotator":
      return { kind: "vector3", id, label, unit: "°", value: [field(value, "pitch"), field(value, "yaw"), field(value, "roll")],
        onChange: (next) => onChange({ pitch: next[0], yaw: next[1], roll: next[2] }) };
    case "color":
      return { kind: "color4", id, label, value: [field(value, "x", 1), field(value, "y", 1), field(value, "z", 1), field(value, "w", 1)],
        onChange: (next) => onChange({ x: next[0], y: next[1], z: next[2], w: next[3] }) };
    case "string":
      return { kind: "text", id, label, value: typeof value === "string" ? value : "", onChange };
    default:
      return { kind: "text", id, label, value: formatTimelineValue(valueType, value, assetName), disabled: true, onChange: () => {},
        status: "Set it on the property, then key it." };
  }
}

/** A property track's value row. A Location is in centimetres (a Scene Layer's in design pixels) and drags by one per pixel. */
function trackValueRow(
  track: TimelinePropertyTrack,
  id: string,
  label: string,
  value: unknown,
  onChange: (value: unknown) => void,
  assetName: (guid: string) => string | undefined,
): PropertyRow {
  const row = valueRow(track.valueType, id, label, value, onChange, assetName);
  return track.target.kind === "transform" && track.target.property === "location" ? { ...row, ...WORLD_LENGTH_ROW } : row;
}

function clipRows(clip: SerializedTimelineClip, commitClip: (clip: SerializedTimelineClip) => void, rename: (name: string) => void): PropertyRow[] {
  return [
    { kind: "text", id: "timeline-clip-name", label: "Name", value: clip.name, onChange: () => {}, onCommit: rename },
    { kind: "number", id: "timeline-clip-length", label: "Length", unit: "s", min: MIN_TIMELINE_CLIP_LENGTH, precision: 2, value: clip.length,
      onChange: (length) => commitClip({ ...clip, length: Math.max(MIN_TIMELINE_CLIP_LENGTH, length) }) },
    { kind: "enum", id: "timeline-clip-frame-rate", label: "Frame Rate", value: String(clip.frameRate),
      options: TIMELINE_FRAME_RATES.map((rate) => ({ value: String(rate), label: `${rate} fps` })),
      onChange: (rate) => commitClip({ ...clip, frameRate: Number(rate) as TimelineFrameRate }) },
    { kind: "number", id: "timeline-clip-play-rate", label: "Play Rate", min: 0, precision: 2, value: clip.playRate,
      onChange: (playRate) => commitClip({ ...clip, playRate: Math.max(0, playRate) }) },
    { kind: "enum", id: "timeline-clip-loop-mode", label: "Loop Mode", value: clip.loopMode, options: [...LOOP_MODES],
      onChange: (loopMode) => commitClip({ ...clip, loopMode: loopMode as TimelineLoopMode }) },
    { kind: "boolean", id: "timeline-clip-auto-play", label: "Auto Play", value: clip.autoPlay,
      onChange: (autoPlay) => commitClip({ ...clip, autoPlay }) },
    { kind: "enum", id: "timeline-clip-when-finished", label: "When Finished", value: clip.whenFinished, options: [...WHEN_FINISHED],
      onChange: (whenFinished) => commitClip({ ...clip, whenFinished: whenFinished as TimelineWhenFinished }) },
  ];
}

const newId = () => crypto.randomUUID();

interface TrackValuesProps {
  title: string;
  testId: string;
  entries: ReadonlyArray<{ id: string; label: string; track: TimelinePropertyTrack }>;
  actor: SerializedActor | undefined;
  context: TimelinePropertyContext;
  clip: SerializedTimelineClip;
  commitClip: (clip: SerializedTimelineClip) => void;
  assetName: (guid: string) => string | undefined;
  playhead: TimelinePlayhead;
  unkeyed: ReadonlyMap<string, unknown>;
  setUnkeyed: Dispatch<SetStateAction<ReadonlyMap<string, unknown>>>;
}

/**
 * Tracked properties' values at the playhead, in their own component so
 * playback re-renders only these rows. An edit keys the value there: it
 * changes the key on the playhead's frame, else adds one.
 */
function TimelineTrackValues({ title, testId, entries, actor, context, clip, commitClip, assetName, playhead, unkeyed, setUnkeyed }: TrackValuesProps) {
  const time = Math.min(clip.length, Math.max(0, useTimelinePlayheadTime(playhead)));
  // The key the edit going on added, and what its row showed before.
  const added = useRef<{ keyId: string; shown: unknown; unkeyed: ReadonlyMap<string, unknown> } | null>(null);
  const rows = entries.map(({ id, label, track }): PropertyRow => {
    // An unkeyed change is what the viewport shows, so it is the value shown here.
    const value = unkeyed.has(track.id) ? unkeyed.get(track.id)
      : timelineKeyValueAt(track, time, actor ? authoredTimelineValue(actor, track.target, track.valueType, context) : undefined);
    const row = trackValueRow(track, id, label, value, (next) => {
      commitClip(setTimelineKeys(clip, [{ trackId: track.id, time, value: next }], () => added.current?.keyId ?? newId()));
      setUnkeyed((current) => {
        if (!current.has(track.id)) return current;
        const rest = new Map(current);
        rest.delete(track.id);
        return rest;
      });
    }, assetName);
    if (row.kind !== "number" && row.kind !== "vector3" && row.kind !== "text") return row;
    const key = timelineKeyAt(track, time, clip.frameRate);
    const setKey = row.onChange as (next: unknown) => void;
    return {
      ...row,
      onChange: (next: unknown) => {
        const edit = key && added.current?.keyId === key.id ? added.current : null;
        // The value shown before the edit needs no key yet: Escape and a cancelled scrub send it too.
        if ((edit || !key) && jsonEqual(next, edit ? edit.shown : row.value)) {
          added.current = null;
          if (!edit) return;
          commitClip(deleteTimelineKeys(clip, [{ trackId: track.id, keyId: edit.keyId }]));
          setUnkeyed(edit.unkeyed);
          return;
        }
        if (!edit) added.current = key ? null : { keyId: newId(), shown: row.value, unkeyed };
        setKey(next);
      },
      onCommit: (value: unknown, source?: "drag" | "typed") => {
        // Typed and entered, that value is keyed as any other.
        if (!key && source !== "drag") setKey(value);
        added.current = null;
      },
    } as PropertyRow;
  });
  return <div className="flex flex-col gap-2">
    <PropertyGrid title={title} rows={rows} data-testid={testId} />
    <p className="px-2 text-xs text-muted-foreground">Editing a value sets a key at the playhead.</p>
  </div>;
}

/**
 * The Inspector in Timeline mode while a clip is selected: the selected key
 * (or keys, or track or actor, with the values at the playhead), then the
 * clip's settings.
 */
export function TimelineInspector({ scrollMemory }: { scrollMemory?: ScrollMemoryBinding }) {
  return <PanelFrame data-testid="scene-details-panel" scrollMemory={scrollMemory}>
    <TimelineInspectorContent />
  </PanelFrame>;
}

/**
 * The Timeline Inspector's grids. A clip asset's Inspector shows them without
 * the scene clip's settings (`showClip`), which it edits itself.
 */
export function TimelineInspectorContent({ showClip = true }: { showClip?: boolean }) {
  const { scene, clip, commitClip, commitScene, tools } = useTimelineClip();
  const property = useTimelinePropertyContext();
  const { assetRegistry } = useRegistryState();
  const customCurves = useProjectCustomEasingCurves();
  if (!scene || !clip) return null;
  const assetName = (guid: string) => assetRegistry?.getByGuid?.(guid)?.header.name;
  const actorNames = sceneActorDisplayNames(scene);
  const actorOf = (actorId: string): SerializedActor | undefined => scene.actors.find((actor) => actor.id === actorId);
  const trackTitle = (trackId: string) => {
    const found = findTimelineTrack(clip, trackId);
    if (!found) return "";
    const actor = actorOf(found.object.actorId);
    const labels = timelinePropertyLabels(actor, { graphs: property.graphs, parentOf: property.parentOf });
    const label = timelineTrackLabel(actor, found.track, labels);
    return `${actor ? actorNames.get(actor.id) ?? actor.name : "Missing Actor"} › ${label}`;
  };

  // Only keys the clip still has.
  const keys = [...tools.timelineKeySelection].map(keyRefFromId).flatMap((ref): Array<TrackKeyRef & { track: TimelinePropertyTrack; key: TimelineKey }> => {
    const track = findTimelineTrack(clip, ref.rowId)?.track;
    const key = track?.keys.find((entry) => entry.id === ref.keyId);
    return track && key ? [{ trackId: track.id, keyId: key.id, track, key }] : [];
  });

  const eventKeys = [...tools.timelineKeySelection].map(keyRefFromId).flatMap((ref): Array<TrackKeyRef & { track: TimelineEventTrack; key: TimelineEventKey }> => {
    const track = findTimelineEventTrack(clip, ref.rowId);
    const key = track?.keys.find((entry) => entry.id === ref.keyId);
    return track && key ? [{ trackId: track.id, keyId: key.id, track, key }] : [];
  });
  const selectedCount = keys.length + eventKeys.length;

  const contextFor = (actor: SerializedActor): TimelinePropertyContext => ({
    graphs: property.graphs, parentOf: property.parentOf, classLabel: property.classLabel(actor.classId),
  });
  const trackValues = (title: string, testId: string, actor: SerializedActor | undefined,
    entries: TrackValuesProps["entries"]) => entries.length === 0 ? null : <TimelineTrackValues
    title={title} testId={testId} entries={entries} actor={actor} context={actor ? contextFor(actor) : { graphs: property.graphs, parentOf: property.parentOf }}
    clip={clip} commitClip={commitClip} assetName={assetName}
    playhead={tools.timelinePlayhead} unkeyed={tools.timelineUnkeyed} setUnkeyed={tools.setTimelineUnkeyed} />;

  const grids: Array<{ title: string; rows: PropertyRow[]; testId: string; after?: React.ReactNode }> = [];
  if (selectedCount === 1 && eventKeys.length === 1) {
    const [{ track, key, trackId, keyId }] = eventKeys as [typeof eventKeys[number]];
    const ref = { trackId, keyId };
    grids.push({ title: "Event Key", testId: "timeline-inspector-event-key", rows: [
      { kind: "text", id: "timeline-event-key-track", label: "Track", value: track.name, disabled: true, onChange: () => {} },
      // A moved key replaces the one it lands on, so it lands once, where the edit ends.
      { kind: "number", id: "timeline-event-key-time", label: "Time", unit: "s", min: 0, max: clip.length, precision: 2, value: key.time, commitOnEnd: true,
        labelAccessory: <span className="font-mono text-[11px] text-muted-foreground tabular-nums">Frame {frameAt(key.time, clip.frameRate)}</span>,
        onChange: (time) => commitClip(setTimelineEventKeyTime(clip, ref, snapToFrame(time, clip.frameRate, clip.length))) },
      ...track.inputs.map((input, index) => valueRow(input.typeId as TimelineValueType, `timeline-event-key-value-${index}`, input.name,
        timelineEventKeyValue(key, input), (value) => commitClip(setTimelineEventKeyValue(clip, ref, input.name, value)), assetName)),
    ] });
  } else if (keys.length === 1 && selectedCount === 1) {
    const [{ track, key, trackId, keyId }] = keys as [typeof keys[number]];
    const ref = { trackId, keyId };
    const rows: PropertyRow[] = [
      { kind: "text", id: "timeline-key-track", label: "Track", value: trackTitle(trackId), disabled: true, onChange: () => {} },
      { kind: "number", id: "timeline-key-time", label: "Time", unit: "s", min: 0, max: clip.length, precision: 2, value: key.Time, commitOnEnd: true,
        labelAccessory: <span className="font-mono text-[11px] text-muted-foreground tabular-nums">Frame {frameAt(key.Time, clip.frameRate)}</span>,
        onChange: (time) => commitClip(setTimelineKeyTime(clip, ref, snapToFrame(time, clip.frameRate, clip.length))) },
      trackValueRow(track, "timeline-key-value", "Value", key.Value, (value) => commitClip(setTimelineKeyValue(clip, ref, value)), assetName),
    ];
    if (INTERPOLATED_VALUE_TYPES.has(track.valueType)) {
      const options = timelineInterpolationOptions(customCurves, key.Interpolation);
      rows.push({ kind: "enum", id: "timeline-key-interpolation", label: "Interpolation", value: key.Interpolation, options, verbatim: true,
        onChange: (value) => commitClip(setTimelineKeyInterpolation(clip, [ref], value as TimelineKey["Interpolation"])) });
    }
    grids.push({ title: "Key", rows, testId: "timeline-inspector-key" });
  } else if (selectedCount > 1) {
    const interpolated = keys.filter((entry) => INTERPOLATED_VALUE_TYPES.has(entry.track.valueType));
    const values = new Set(interpolated.map((entry) => entry.key.Interpolation));
    const rows: PropertyRow[] = interpolated.length ? [{
      kind: "enum", id: "timeline-keys-interpolation", label: "Interpolation",
      value: values.size === 1 ? [...values][0]! : "", mixed: values.size > 1, verbatim: true,
      options: timelineInterpolationOptions(customCurves, values.size === 1 ? [...values][0] : undefined),
      onChange: (value) => commitClip(setTimelineKeyInterpolation(clip, interpolated, value as TimelineKey["Interpolation"])),
    }] : [];
    grids.push({ title: `${selectedCount} Keys`, rows, testId: "timeline-inspector-keys" });
  } else if (tools.timelineRowId) {
    const found = findTimelineTrack(clip, tools.timelineRowId);
    const eventTrack = findTimelineEventTrack(clip, tools.timelineRowId);
    const object = clip.objects.find((entry) => entry.id === tools.timelineRowId);
    if (object) {
      // An actor's row: its name, then every track's value.
      const actor = actorOf(object.actorId);
      const labels = timelinePropertyLabels(actor, { graphs: property.graphs, parentOf: property.parentOf });
      grids.push({ title: "Actor", testId: "timeline-inspector-actor", rows: [
        { kind: "text", id: "timeline-actor-name", label: "Name", value: actor ? actorNames.get(actor.id) ?? actor.name : "Missing Actor",
          disabled: true, onChange: () => {} },
        { kind: "number", id: "timeline-actor-tracks", label: "Tracks", value: object.tracks.length, disabled: true, onChange: () => {} },
      ], after: trackValues("Values", "timeline-inspector-actor-values", actor, object.tracks.map((track) => ({
        id: `timeline-actor-value-${track.id}`, label: timelineTrackLabel(actor, track, labels), track }))) });
    }
    if (eventTrack) {
      // The scene's script follows: its Bind nodes on this dispatcher take the new name and inputs.
      const commitTrack = (next: SerializedTimelineClip) => {
        const track = findTimelineEventTrack(next, eventTrack.id);
        if (track) commitScene(syncTimelineEventDispatcher(withTimelineClip(scene, next), clip.id, eventTrack.name, track));
      };
      const commitInputs = (rows: PinListRow[]) =>
        // A track's inputs are a Timeline dispatcher's, which nodes name by name: its rows keep no ids.
        commitTrack(setTimelineEventTrackInputs(clip, eventTrack.id, memberPinsFromRows(rows, []).map((pin) => {
          const named = { ...pin };
          delete named.id;
          return named;
        })));
      grids.push({ title: "Custom Event Track", testId: "timeline-inspector-event-track", rows: [
        { kind: "text", id: "timeline-event-track-name", label: "Event Name", value: eventTrack.name, onChange: () => {},
          onCommit: (name) => commitTrack(renameTimelineEventTrack(clip, eventTrack.id, name)),
          description: "Scripts bind this Event Dispatcher of the clip." },
        { kind: "number", id: "timeline-event-track-keys", label: "Keys", value: eventTrack.keys.length, disabled: true, onChange: () => {} },
      ], after: <div className="px-2">
        <PinListEditor
          title="Inputs"
          rows={memberPinRows(eventTrack.inputs, eventTrack.id, "in")}
          types={TIMELINE_EVENT_INPUT_TYPES}
          itemLabel="Input"
          testIdPrefix="timeline-event-in"
          data-testid="timeline-event-track-inputs"
          showOptional={false}
          showDefault={false}
          onChange={commitInputs}
        />
      </div> });
    }
    if (found) {
      const actor = actorOf(found.object.actorId);
      const labels = timelinePropertyLabels(actor, { graphs: property.graphs, parentOf: property.parentOf });
      grids.push({ title: "Track", testId: "timeline-inspector-track", rows: [
        { kind: "text", id: "timeline-track-property", label: "Property", value: trackTitle(found.track.id), disabled: true, onChange: () => {} },
        { kind: "text", id: "timeline-track-type", label: "Type", value: pinPickerLabel(found.track.valueType), disabled: true, onChange: () => {} },
        { kind: "number", id: "timeline-track-keys", label: "Keys", value: found.track.keys.length, disabled: true, onChange: () => {} },
        { kind: "boolean", id: "timeline-track-muted", label: "Muted", value: found.track.muted === true,
          description: "A muted track keeps its keys but does not animate.",
          onChange: (muted) => commitClip(setTimelineTrackMuted(clip, found.track.id, muted)) },
      ], after: trackValues("Values", "timeline-inspector-track-values", actor, [
        { id: "timeline-track-value", label: timelineTrackLabel(actor, found.track, labels), track: found.track }]) });
    }
  }
  if (showClip) {
    grids.push({
      title: "Timeline Clip",
      testId: "timeline-inspector-clip",
      rows: clipRows(clip, commitClip, (name) => commitScene(renameClip(scene, clip.id, name))),
    });
  }

  return <DocumentationOwnerContext.Provider value={GUIDE_OWNERS.timeline}><div className="flex flex-col gap-3 pb-4" data-testid="timeline-inspector">
    {grids.map((grid) => <div key={grid.testId} className="flex flex-col gap-2">
      <PropertyGrid title={grid.title} rows={grid.rows} data-testid={grid.testId} />
      {grid.after}
    </div>)}
    {showClip && selectedCount === 0 && !tools.timelineRowId ? (
      <p className="px-2 text-xs text-muted-foreground">Select a key or track in the Timeline, or an actor in the Outliner or viewport, to edit it here.</p>
    ) : null}
  </div></DocumentationOwnerContext.Provider>;
}
