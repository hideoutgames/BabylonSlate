import { useSyncExternalStore, type ComponentProps, type ReactNode } from "react";
import { ActivityIcon, BugIcon, PauseIcon, PlayIcon, SkipForwardIcon, SquareIcon } from "lucide-react";
import { Button } from "@haptic/ui/components/button";
import { Separator } from "@haptic/ui/components/separator";
import { useDiagnosticResultsStore } from "../context/diagnostic-results-context";
import { playPanelHeight, usePlayTools, type PlayTool } from "../lib/play-tools";
import { PLAY_TOOL_ICONS, PLAY_TOOL_LABELS } from "../lib/play-tool-visuals";
import { useRecordingElapsed } from "../lib/use-recording-elapsed";
import type { DiagnosticResultsSnapshot } from "../services/diagnostic-results-store";
import { IconActionButton } from "./icon-action-button";
import { RecordingClock } from "./recording-clock";

export type PlayOverlayChromeProps = {
  paused: boolean;
  statsOpen: boolean;
  /** The tool the panel shows, or null while it is closed. */
  tool: PlayTool | null;
  onPauseToggle: () => void;
  pausePending?: boolean;
  /** Simulation keeps Pause, input mode and Stop in the global toolbar. */
  simulating?: boolean;
  /** Off, Play hides its toolbar while the game runs. A paused game keeps it: nothing else resumes it. */
  toolbar?: boolean;
  onStatsToggle: () => void;
  onToolsToggle: () => void;
  onStep?: () => void;
  onClose: () => void;
  stats: ReactNode;
  extras?: ReactNode;
  /** What to do for sound while the browser holds the game's back, or null. */
  audioHint?: string | null;
};

/** Play's own controls over the game: Stats at the left, the toolbar at the right. */
export function PlayOverlayChrome({
  paused,
  statsOpen,
  tool,
  onPauseToggle,
  pausePending = false,
  simulating = false,
  toolbar = true,
  onStatsToggle,
  onToolsToggle,
  onStep,
  onClose,
  stats,
  extras,
  audioHint = null,
}: PlayOverlayChromeProps) {
  const { tools, fullScreen, height } = usePlayTools();
  return (
    <div
      className="@container/play-bar pointer-events-none absolute inset-0 z-10"
      // Over the whole view, Stats and the messages under it end above the open panel.
      style={tool && !simulating && !fullScreen ? { bottom: playPanelHeight({ fullScreen, height }) } : undefined}
    >
      {/* A phone held upright has no room beside the toolbar: Stats goes under it. */}
      <div className="safe-overlay-chrome flex h-full items-start justify-between gap-2 @max-md/play-bar:flex-col-reverse">
        <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col gap-2 @max-md/play-bar:w-full">
          <div hidden={!statsOpen || (tool !== null && fullScreen)} className="min-h-0 shrink">
            {stats}
          </div>
          {extras}
        </div>
        {toolbar || paused || simulating ? (
          <PlayToolbar
            aria-label="Play Controls"
            tools={tools}
            tool={tool}
            onToolsToggle={onToolsToggle}
            statsOpen={statsOpen}
            onStatsToggle={onStatsToggle}
            leading={simulating ? null : <>
              {/* First: the bar grows to the left, so Resume stands where Pause was pressed. */}
              {paused && onStep ? (
                <PlayBarButton label="Step One Tick" data-testid="play-overlay-step" onClick={() => onStep()}>
                  <SkipForwardIcon />
                </PlayBarButton>
              ) : null}
              {paused ? (
                <PlayBarButton label="Resume" data-testid="play-overlay-pause" className="play-resume" disabled={pausePending} aria-pressed onClick={onPauseToggle}>
                  <PlayIcon fill="currentColor" />
                </PlayBarButton>
              ) : (
                <PlayBarButton label="Pause" data-testid="play-overlay-pause" disabled={pausePending} aria-pressed={false} onClick={onPauseToggle}>
                  <PauseIcon fill="currentColor" />
                </PlayBarButton>
              )}
            </>}
            {...(simulating ? {} : { onStop: onClose })}
          />
        ) : null}
      </div>
      {audioHint ? (
        // Over any game: its own plate, not the editor's colors. A click on it reaches the game, which starts the sound.
        <div className="safe-overlay-chrome absolute inset-x-0 bottom-0 flex justify-center">
          <p role="status" data-testid="play-audio-unlock-hint"
            className="mb-3 rounded-lg border border-white/20 bg-[rgba(17,17,17,0.86)] px-3 py-1.5 text-center text-sm font-medium text-white">
            {audioHint}
          </p>
        </div>
      ) : null}
    </div>
  );
}

/**
 * The toolbar of Play, Simulate and Preview Build, kept small so the game stays in view: what controls the session,
 * Stats, one button for the debug tools, whose panel has their tabs, and Stop. A session with a single tool shows
 * that tool's own button.
 */
export function PlayToolbar({ tools, tool, onToolsToggle, statsOpen, onStatsToggle, statsDisabled = false, toolsDisabled = false, leading, onStop, stopDisabled = false, testIdPrefix = "play", stopTestId = "play-overlay-close", ...props }: {
  "aria-label": string;
  tools: readonly PlayTool[];
  tool: PlayTool | null;
  onToolsToggle: () => void;
  statsOpen: boolean;
  onStatsToggle: () => void;
  statsDisabled?: boolean;
  toolsDisabled?: boolean;
  /** Step and Pause. */
  leading?: ReactNode;
  /** Absent where another toolbar stops the session. */
  onStop?: () => void;
  stopDisabled?: boolean;
  testIdPrefix?: string;
  stopTestId?: string;
}) {
  const only = tools.length === 1 ? tools[0]! : null;
  const ToolsIcon = only ? PLAY_TOOL_ICONS[only] : BugIcon;
  return (
    <div className="toolbar-island toolbar-island-play pointer-events-auto shrink-0 @max-md/play-bar:self-end" role="toolbar" {...props}>
      {leading}
      {/* Read while playing: a press leaves the keyboard with the game. */}
      <PlayBarButton label="Stats" data-testid={`${testIdPrefix}-stats-toggle`} aria-pressed={statsOpen} disabled={statsDisabled} onMouseDown={(event) => event.preventDefault()} onClick={onStatsToggle}>
        <ActivityIcon />
      </PlayBarButton>
      {tools.length ? (
        <PlayBarButton label={only ? PLAY_TOOL_LABELS[only] : "Debug Tools"} data-testid={`${testIdPrefix}-tools-open`} aria-pressed={tool !== null} disabled={toolsDisabled} onClick={onToolsToggle}>
          <ToolsIcon />
        </PlayBarButton>
      ) : null}
      {/* The open Profiler shows the recording itself. */}
      {tool === "profiler" ? null : <RunningRecording testId={`${testIdPrefix}-profiler-recording`} />}
      {onStop ? <>
        <Separator orientation="vertical" />
        <PlayBarButton label="Stop" data-testid={stopTestId} className="play-stop" disabled={stopDisabled} onClick={onStop}>
          <SquareIcon fill="currentColor" />
        </PlayBarButton>
      </> : null}
    </div>
  );
}

function PlayBarButton(props: Omit<ComponentProps<typeof IconActionButton>, "variant" | "size">) {
  return <IconActionButton {...props} variant="outline" size="icon-sm" />;
}

const unsubscribed = () => () => {};
const notRecording = (): DiagnosticResultsSnapshot | null => null;

/** While a performance recording or a trace runs, whoever started it: how long. A press stops it and opens what it recorded. */
function RunningRecording({ testId }: { testId: string }) {
  const store = useDiagnosticResultsStore();
  const state = useSyncExternalStore(store?.subscribe ?? unsubscribed, store?.getSnapshot ?? notRecording, store?.getSnapshot ?? notRecording);
  if (!store || !state || (state.active !== "profile" && !state.tracing)) return null;
  const stop = state.tracing ? "Stop Trace" : "Stop Recording";
  const running = state.tracing ? { startedAt: state.tracing.startedAt, durationMs: null } : state.recording;
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="play-recording gap-1.5 px-2 text-xs"
      aria-label={stop}
      title={stop}
      data-testid={testId}
      disabled={state.busy}
      onClick={() => {
        store.open(state.tracing ? "traces" : "summary");
        void (state.tracing ? store.stopTrace() : store.stopProfile());
      }}
    >
      <SquareIcon className="size-3" fill="currentColor" />
      {running ? <RecordingTime recording={running} /> : null}
    </Button>
  );
}

function RecordingTime({ recording }: { recording: { startedAt: number; durationMs: number | null } }) {
  return <RecordingClock elapsed={useRecordingElapsed(recording)} durationMs={null} />;
}
