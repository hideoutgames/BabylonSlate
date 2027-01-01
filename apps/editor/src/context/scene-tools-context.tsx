import { createContext, useContext, useMemo, useEffect, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { UNITS_PER_METRE, type LandscapeBrush } from "@haptic/core";
import { SQUARE_METRE, type FoliageBrush } from "../lib/scene-brush-rows";
import { TimelinePlayhead } from "../lib/timeline-playhead";
import { useOptionalSceneEditing } from "./scene-editing-context";

/**
 * What Timeline mode's Inspector shows: the actor selection, or the clip's
 * selected key, track or row (else the clip). The last selection wins.
 */
export type TimelineInspectorSubject = "timeline" | "actors";

/**
 * The Timeline window while it shows a clip: the Outliner offers Add to
 * Timeline Clip, badges the clip's actors, and rows dropped on the window join
 * the clip.
 */
export interface TimelineDropTarget {
  containsClientPoint(clientX: number, clientY: number): boolean;
  clipName(): string;
  addActors(actorIds: readonly string[]): void;
}

const NO_KEYS: ReadonlySet<string> = new Set();
const NO_UNKEYED: ReadonlyMap<string, unknown> = new Map();

function useSceneToolsState() {
  const [landscapeTool, setLandscapeTool] = useState<LandscapeBrush["tool"] | "navigate">("navigate");
  const [landscapeBrush, setLandscapeBrush] = useState<LandscapeBrush>({ tool: "raise", radius: 4 * UNITS_PER_METRE, strength: 0.25, falloff: 0.5, height: 0, layer: 0 });
  const [landscapeSelection, setLandscapeSelection] = useState<string | null>(null);
  const [foliageTool, setFoliageTool] = useState<"navigate" | "paint" | "erase">("navigate");
  const [foliageBrush, setFoliageBrush] = useState<FoliageBrush>({
    radius: 4 * UNITS_PER_METRE, density: 0.25 / SQUARE_METRE, spacing: 0.5 * UNITS_PER_METRE, maxSlope: 60, alignToNormal: true, randomYaw: true,
  });
  const [groupId, setGroupId] = useState<string | null>(null);
  // Which selection Timeline mode's Inspector shows. Every clip, key or row
  // selection below takes it to the Timeline; an actor selection (Outliner,
  // viewport, or the Timeline's Select in Viewport and Outliner) takes it to the
  // actors. Pruning removed actors is not a selection, so Undo never flips it.
  const [timelineInspectorSubject, setTimelineInspectorSubject] = useState<TimelineInspectorSubject>("timeline");
  const actorSelectionVersion = useOptionalSceneEditing()?.actorSelectionVersion ?? 0;
  const [actorSelectionSeen, setActorSelectionSeen] = useState(actorSelectionVersion);
  if (actorSelectionSeen !== actorSelectionVersion) {
    setActorSelectionSeen(actorSelectionVersion);
    setTimelineInspectorSubject("actors");
  }
  // The clip the Timeline mode's Clips, Timeline and Inspector windows show.
  const [timelineClipId, setClipIdState] = useState<string | null>(null);
  const [timelinePlayhead] = useState(() => new TimelinePlayhead());
  // Selected keys (`keyRefId` of track id and key id) and the selected track list row.
  const [timelineKeySelection, setKeySelectionState] = useState<ReadonlySet<string>>(NO_KEYS);
  const [timelineRowId, setRowIdState] = useState<string | null>(null);
  const { setTimelineClipId, setTimelineKeySelection, setTimelineRowId } = useMemo(() => {
    const showTimeline = <T,>(set: Dispatch<SetStateAction<T>>) => (value: SetStateAction<T>) => {
      setTimelineInspectorSubject("timeline");
      set(value);
    };
    return {
      // A clip that is chosen, the one shown included, is the selection: no key or row chosen before stays selected.
      setTimelineClipId: (value: SetStateAction<string | null>) => {
        showTimeline(setClipIdState)(value);
        setKeySelectionState((current) => (current.size ? NO_KEYS : current));
        setRowIdState(null);
      },
      setTimelineKeySelection: showTimeline(setKeySelectionState),
      setTimelineRowId: showTimeline(setRowIdState),
    };
  }, []);
  const [timelineDropTarget, setTimelineDropTarget] = useState<TimelineDropTarget | null>(null);
  // Auto Key: a viewport edit of a tracked property keys it at the playhead.
  const [timelineAutoKey, setTimelineAutoKey] = useState(false);
  // Without Auto Key, such an edit is only previewed (track id to value) until it is keyed;
  // moving the playhead discards it.
  const [timelineUnkeyed, setTimelineUnkeyed] = useState<ReadonlyMap<string, unknown>>(NO_UNKEYED);
  useEffect(() => timelinePlayhead.subscribe(() => setTimelineUnkeyed((current) => (current.size ? NO_UNKEYED : current))), [timelinePlayhead]);
  return { landscapeTool, setLandscapeTool, landscapeBrush, setLandscapeBrush, landscapeSelection, setLandscapeSelection,
    foliageTool, setFoliageTool, foliageBrush, setFoliageBrush, groupId, setGroupId, timelineClipId, setTimelineClipId,
    timelinePlayhead, timelineKeySelection, setTimelineKeySelection, timelineRowId, setTimelineRowId, timelineDropTarget, setTimelineDropTarget,
    timelineAutoKey, setTimelineAutoKey, timelineUnkeyed, setTimelineUnkeyed, timelineInspectorSubject, setTimelineInspectorSubject };
}
const SceneToolsContext = createContext<ReturnType<typeof useSceneToolsState> | null>(null);
export function SceneToolsProvider({ children }: { children: ReactNode }) {
  return <SceneToolsContext.Provider value={useSceneToolsState()}>{children}</SceneToolsContext.Provider>;
}
// Context modules expose their provider and consumer together.
// eslint-disable-next-line react-refresh/only-export-components
export function useSceneTools() {
  const value = useContext(SceneToolsContext);
  if (!value) throw new Error("Scene tools require SceneToolsProvider");
  return value;
}
/** Scene tools, or null outside a Scene or Scene Layer tab. */
// eslint-disable-next-line react-refresh/only-export-components
export function useOptionalSceneTools() {
  return useContext(SceneToolsContext);
}
