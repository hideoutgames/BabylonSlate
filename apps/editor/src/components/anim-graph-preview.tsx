import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import type { IDockviewPanelProps } from "dockview-react";
import {
  blendSpaceNodeData,
  isBlendSpacePlayerType,
  isPoseClipNodeType,
  type AnimGraphDocument,
  type AnimGraphVariable,
} from "@haptic/anim-graph";
import { PanelFrame, PropertyGrid, ToolbarStrip, type PropertyRow } from "@haptic/editor-kit";
import { Button } from "@haptic/ui/components/button";
import { PauseIcon, PlayIcon, RotateCcwIcon, StepForwardIcon } from "lucide-react";
import { useDocumentActions } from "../context/document-context";
import { useFollowedAnimVariables } from "../context/graph-debug-context";
import { watchReadingText } from "../lib/watch-readings";
import { useAnimGraphPreview } from "../context/anim-graph-preview-context";
import { usePreviewLoopActive } from "../lib/preview-loop";
import { useAnimPreviewModel } from "../lib/use-anim-preview-model";
import { lacksEnum } from "../lib/anim-graph-variables";
import { variableDefaultPropertyRows, type EnumMemberChoices } from "../lib/graph-inspector";
import { useDataCatalog } from "../lib/use-data-catalog";
import { useAnimGraphDocument } from "./anim-graph-editor";
import { AnimPreview3DView, AnimPreviewModelControls } from "./anim-preview-model-controls";
import { AnimSpriteFrameView } from "./anim-sprite-frame-view";
import { AnimEventFlashes } from "./anim-event-flashes";
import { useFiredEventFlashes } from "../lib/anim-event-flashes";
import { IconActionButton } from "./icon-action-button";
import { PlaybackSpeedSelect } from "./playback-controls";

/** Waits this long after an edit before compiling the graph's rules again. */
const RECOMPILE_DELAY_MS = 300;

/**
 * The Animation (3D) or Sprite Animation (2D) assets the graph's state graphs play (players, Sequence Evaluators and
 * Blend Space samples), in first-use order.
 */
function graphAnimationGuids(doc: AnimGraphDocument): string[] {
  const guids = new Set<string>();
  for (const state of doc.stateMachine.states) {
    for (const node of state.stateGraph.nodes) {
      if (isBlendSpacePlayerType(node.type)) {
        for (const sample of blendSpaceNodeData(node).samples) guids.add(sample.animationGuid);
        continue;
      }
      const guid = node.data.assetGuid;
      if (isPoseClipNodeType(node.type) && typeof guid === "string" && guid) guids.add(guid);
    }
  }
  return [...guids];
}

/**
 * Runs the open Animation Graph in the editor while the Preview window shows: keeps the session on the current
 * document, compiles its rules again shortly after each edit, and feeds it real time.
 */
function usePreviewClock(api: IDockviewPanelProps["api"]) {
  const { doc, graphGuid } = useAnimGraphDocument();
  const session = useAnimGraphPreview();
  const { collectPlayPreviewScripts } = useDocumentActions();
  const shown = usePreviewLoopActive(api);
  // Kept by content: the rules compile with the Enums' current member names, so a rename in an Enum's tab compiles again.
  const catalogEnums = useDataCatalog().schemas.enums;
  const enumsKey = useMemo(() => JSON.stringify(catalogEnums), [catalogEnums]);
  const enums = useMemo(() => JSON.parse(enumsKey) as typeof catalogEnums, [enumsKey]);

  useEffect(() => {
    if (!graphGuid) return;
    session.setDocument(doc, graphGuid, enums);
    if (!session.getSnapshot().state) session.tick(0);
  }, [doc, enums, graphGuid, session]);

  useEffect(() => {
    if (!graphGuid) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void collectPlayPreviewScripts(new Set([graphGuid]))
        .then(async ({ bundles }) => {
          if (cancelled) return;
          await session.loadScripts(bundles);
        })
        .catch(() => {});
    }, RECOMPILE_DELAY_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [collectPlayPreviewScripts, doc, enums, graphGuid, session]);

  useEffect(() => {
    session.setActive(shown);
    if (!shown) return;
    let last = performance.now();
    let id = 0;
    const frame = (now: number) => {
      session.advanceRealTime((now - last) / 1000);
      last = now;
      id = window.requestAnimationFrame(frame);
    };
    id = window.requestAnimationFrame(frame);
    return () => {
      window.cancelAnimationFrame(id);
      session.setActive(false);
    };
  }, [session, shown]);
}

function PreviewTransport({ extra }: { extra?: ReactNode }) {
  const { doc } = useAnimGraphDocument();
  const session = useAnimGraphPreview();
  const snapshot = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const state = snapshot.state;
  const stateName = state ? doc.stateMachine.states.find((row) => row.id === state.stateId)?.name ?? state.stateId : "";
  return (
    <ToolbarStrip className="shrink-0 flex-wrap gap-1 py-1" data-testid="anim-preview-transport">
      <Button
        type="button"
        size="sm"
        variant={snapshot.playing ? "secondary" : "default"}
        data-testid={snapshot.playing ? "anim-preview-pause" : "anim-preview-play"}
        onClick={() => session.setPlaying(!snapshot.playing)}
      >
        {snapshot.playing ? <PauseIcon fill="currentColor" /> : <PlayIcon fill="currentColor" />}
        {snapshot.playing ? "Pause" : "Play"}
      </Button>
      <IconActionButton label="Step" variant="ghost" data-testid="anim-preview-step" onClick={() => session.step()}>
        <StepForwardIcon />
      </IconActionButton>
      <IconActionButton label="Restart" variant="ghost" data-testid="anim-preview-restart" onClick={() => session.restart()}>
        <RotateCcwIcon />
      </IconActionButton>
      <PlaybackSpeedSelect value={snapshot.speed} onChange={(speed) => session.setSpeed(speed)} data-testid="anim-preview-speed" />
      {extra}
      {/* Its width never follows its text: a name that made the toolbar wrap would resize the Preview at each transition. */}
      <span className="min-w-24 flex-1 basis-0 truncate px-1 text-right text-xs text-muted-foreground tabular-nums" data-testid="anim-preview-state">
        {state ? `${stateName}, ${state.facts.elapsedSeconds.toFixed(2)} s` : ""}
      </span>
    </ToolbarStrip>
  );
}

function Preview3D({ api }: { api: IDockviewPanelProps["api"] }) {
  const { doc, commit } = useAnimGraphDocument();
  const session = useAnimGraphPreview();
  const animationGuids = useMemo(() => graphAnimationGuids(doc), [doc]);
  const preview = useAnimPreviewModel({ skeletonGuid: doc.skeletonGuid, animationGuids, previewModelGuid: doc.previewModelGuid });
  const [showBones, setShowBones] = useState(false);
  const getState = useCallback(() => session.getSnapshot().state, [session]);
  const firedEvents = useCallback(() => session.getSnapshot().state?.events, [session]);
  const flashes = useFiredEventFlashes(session.subscribe, firedEvents);
  const active = usePreviewLoopActive(api);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PreviewTransport
        extra={
          <AnimPreviewModelControls
            preview={preview}
            onModelChange={(previewModelGuid) => commit({ ...doc, previewModelGuid })}
            showBones={showBones}
            onShowBonesChange={setShowBones}
            testIdPrefix="anim-preview"
          />
        }
      />
      <div className="relative flex min-h-0 flex-1 flex-col">
        <AnimPreview3DView
          preview={preview}
          showBones={showBones}
          getState={getState}
          subscribe={session.subscribe}
          changes={() => session.changes}
          emptyText={doc.skeletonGuid ? "No Model is on the graph's Skeleton." : "Set the graph's Skeleton to preview it."}
          active={active}
          data-testid="anim-preview-3d"
        />
        <AnimEventFlashes flashes={flashes} data-testid="anim-preview-events" />
      </div>
      <PreviewClock api={api} />
    </div>
  );
}

function Preview2D({ api }: { api: IDockviewPanelProps["api"] }) {
  const { doc } = useAnimGraphDocument();
  const session = useAnimGraphPreview();
  const snapshot = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const spriteAnimationGuids = useMemo(() => graphAnimationGuids(doc), [doc]);
  const firedEvents = useCallback(() => session.getSnapshot().state?.events, [session]);
  const flashes = useFiredEventFlashes(session.subscribe, firedEvents);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PreviewTransport />
      <div className="relative flex min-h-0 flex-1 flex-col">
        <AnimSpriteFrameView state={snapshot.state} spriteAnimationGuids={spriteAnimationGuids} data-testid="anim-preview-2d" />
        <AnimEventFlashes flashes={flashes} data-testid="anim-preview-events" />
      </div>
      <PreviewClock api={api} />
    </div>
  );
}

/** Runs the session while the window shows; renders nothing. */
function PreviewClock({ api }: { api: IDockviewPanelProps["api"] }) {
  usePreviewClock(api);
  return null;
}

/**
 * The Animation Graph's Preview window: the graph running on a Model on its Skeleton (3D) or as frames (2D), with
 * Play, Pause, Step, Restart and Speed, and the active state and its time.
 */
export function AnimGraphPreviewPanel(props: IDockviewPanelProps) {
  const { dimension } = useAnimGraphDocument();
  return (
    <PanelFrame data-testid="anim-preview-panel">
      {dimension === "3d" ? <Preview3D api={props.api} /> : <Preview2D api={props.api} />}
    </PanelFrame>
  );
}

function previewValueRow(variable: AnimGraphVariable, value: unknown, onChange: (value: unknown) => void, enumMembers: EnumMemberChoices): PropertyRow[] {
  switch (variable.typeId) {
    case "bool":
      return [{ id: variable.id, kind: "boolean", label: variable.name, value: value === true, onChange }];
    case "int":
      return [{ id: variable.id, kind: "number", label: variable.name, value: typeof value === "number" ? value : 0, precision: 0, onChange: (next) => onChange(Math.round(next)) }];
    case "float":
      return [{ id: variable.id, kind: "number", label: variable.name, value: typeof value === "number" ? value : 0, onChange }];
    case "string":
      return [{ id: variable.id, kind: "text", label: variable.name, value: typeof value === "string" ? value : "", onChange }];
    case "enum":
    case "tag":
    case "vec3":
    case "rotator":
    case "struct":
      return variableDefaultPropertyRows(variable.typeId, value, onChange, { typeClassId: variable.typeClassId, pinId: variable.id, enumMembers })
        .map((row) => ({ ...row, label: variable.name }));
  }
}

/**
 * Preview Values: each variable's value while the Preview runs, standing in for what the Animation Object sets. While the
 * debugger follows an object running the graph, the values are that object's, to read.
 */
export function AnimGraphPreviewValuesPanel(_props: IDockviewPanelProps) {
  void _props;
  const { doc, graphGuid } = useAnimGraphDocument();
  const followed = useFollowedAnimVariables(graphGuid, doc.variables.map((variable) => variable.name));
  const { enumMembers } = useDataCatalog();
  const session = useAnimGraphPreview();
  const snapshot = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const rows = doc.variables.filter((variable) => !lacksEnum(variable)).flatMap((variable): PropertyRow[] => followed
    ? [{ id: variable.id, kind: "info", label: variable.name, value: followed.get(variable.name) ?? watchReadingText({ kind: "noValue" }) }]
    : previewValueRow(variable, snapshot.values[variable.name], (value) => session.setValue(variable.name, value), enumMembers));
  return (
    <PanelFrame data-testid="anim-preview-values">
      {rows.length > 0 ? (
        <>
          <PropertyGrid rows={rows} />
          {followed ? null : (
            <div className="flex px-2 py-1.5">
              <Button type="button" variant="outline" size="sm" data-testid="anim-preview-values-reset" onClick={() => session.resetValues()}>
                Reset Values
              </Button>
            </div>
          )}
        </>
      ) : (
        <p className="px-3 py-2 text-sm text-muted-foreground">Add a Variable to set its value here while the Preview runs.</p>
      )}
    </PanelFrame>
  );
}
