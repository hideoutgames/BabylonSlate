import { ToolbarOverflowItem, TablerPointer2Icon, type NestedMenuItem } from "@haptic/editor-kit";
import { Button } from "@haptic/ui/components/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@haptic/ui/components/tooltip";
import { cn } from "@haptic/ui/lib/utils";
import {
  CircleAlertIcon,
  GamepadIcon,
  LocateFixedIcon,
  OctagonPauseIcon,
  PauseIcon,
  PlayIcon,
  SkipForwardIcon,
  SquareIcon,
  StepBackIcon,
  StepForwardIcon,
} from "lucide-react";
import { breakpointStopText, type BreakpointStop, type ErrorStop } from "../lib/breakpoint-stop";
import { TOOLBAR_OVERFLOW_PRIORITY } from "../lib/toolbar-overflow-priority";
import type { SimulationControls } from "../context/simulation-controls-context";
import type { GraphDebugStepPosition, GraphDebugStore } from "../services/graph-debug-store";
import { useGraphStepping, type GraphStepping, type SteppingControls } from "../lib/use-graph-stepping";
import { GraphSteppingBar, STEP_POSITION_CLASS, STEPPING_BAR_CLASS } from "./graph-stepping-bar";


/**
 * The debugging island left of the session controls while the game is paused: the asset a breakpoint
 * stopped in, named, or the text of the error it stopped on (choosing either opens the node again), the
 * stepping control over the followed object's recorded visits, and Next Frame, which runs one frame and
 * stays paused.
 */
export function DebugStepToolbarControls({
  controls,
  stopping,
  stop,
  onOpenStop,
  graphDebug,
  onFocusStep,
}: {
  controls: SimulationControls;
  stopping: boolean;
  /** Where a breakpoint stopped the session, or the error it stopped on; shown until the session resumes. */
  stop?: BreakpointStop | ErrorStop | null;
  onOpenStop?: () => void;
  /** The graph debugger, whose recorded visits the stepping control walks; absent without one. */
  graphDebug?: GraphDebugStore | null;
  /** Opens the node of the visit stepped to. */
  onFocusStep: (position: GraphDebugStepPosition) => void;
}) {
  const stepDisabled = controls.stepPending || controls.pausePending || stopping;
  return (
    <>
      {stop ? <SessionStopButton stop={stop} onOpenStop={onOpenStop} /> : null}
      {graphDebug ? <SteppingItem store={graphDebug} controls={controls} onFocus={onFocusStep} /> : null}
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              size="icon-sm"
              variant="outline"
              className="chrome-icon-button"
              aria-label="Next Frame"
              disabled={stepDisabled}
              onClick={() => controls.step()}
              data-testid="simulation-step"
            />
          }
        >
          <SkipForwardIcon />
        </TooltipTrigger>
        <TooltipContent>Run One Frame</TooltipContent>
      </Tooltip>
    </>
  );
}

const RESERVED_STEPPING_ITEMS = steppingMenuItems(
  { canStepBack: false, forwardInRecord: false, stepBack: () => {}, stepForward: () => {} },
  { stepPending: true },
);

/**
 * The room `DebugStepToolbarControls` takes once the running Simulation is paused, held empty until then, so that Pause
 * stays under the pointer that presses it. In a narrow bar the stepping part moves into More Actions as the real one
 * does, where its rows are disabled.
 */
export function DebugStepToolbarReserve({ stepping }: { stepping: boolean }) {
  const button = <Button size="icon-sm" variant="outline" className="chrome-icon-button" disabled><SkipForwardIcon /></Button>;
  return (
    <>
      {stepping ? (
        <ToolbarOverflowItem id="graph-stepping" priority={TOOLBAR_OVERFLOW_PRIORITY.stepping} items={RESERVED_STEPPING_ITEMS}>
          <div className={STEPPING_BAR_CLASS}>
            {button}
            <span className={STEP_POSITION_CLASS} />
            {button}
          </div>
        </ToolbarOverflowItem>
      ) : null}
      {button}
    </>
  );
}

/** The stepping control's rows in More Actions. */
function steppingMenuItems(
  stepping: Pick<GraphStepping, "canStepBack" | "forwardInRecord" | "stepBack" | "stepForward">,
  controls: Pick<SteppingControls, "stepPending">,
): NestedMenuItem[] {
  return [
    { id: "graph-step-back", label: "Step Back", icon: <StepBackIcon />, disabled: !stepping.canStepBack, onSelect: stepping.stepBack },
    {
      id: "graph-step-forward",
      label: stepping.forwardInRecord ? "Step Forward" : "Step Forward Into the Next Tick",
      icon: <StepForwardIcon />,
      disabled: controls.stepPending,
      onSelect: stepping.stepForward,
    },
  ];
}

/** The asset a breakpoint stopped in, or the error's text, cut short with an ellipsis; choosing it opens the node. */
function SessionStopButton({ stop, onOpenStop }: { stop: BreakpointStop | ErrorStop; onOpenStop?: () => void }) {
  const isError = "error" in stop;
  const text = isError ? stop.error : stop.className;
  const where = isError
    ? `Stopped on an error${stop.assetName ? ` in ${stop.assetName}` : ""}: ${stop.error}`
    : `Stopped at ${breakpointStopText(stop)}`;
  const Icon = isError ? CircleAlertIcon : OctagonPauseIcon;
  // An error that names no asset has nothing to open.
  const opens = onOpenStop !== undefined;
  return (
    <ToolbarOverflowItem
      id="breakpoint-stop"
      priority={TOOLBAR_OVERFLOW_PRIORITY.breakpointStop}
      items={[{
        id: "breakpoint-stop",
        label: isError ? text : `Open ${text}`,
        icon: <Icon />,
        disabled: !opens,
        onSelect: () => onOpenStop?.(),
      }]}
    >
      {isError ? <span role="status" className="sr-only">{where}</span> : null}
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              size="sm"
              variant="outline"
              className={cn("chrome-action-button min-w-0", isError ? "max-w-72" : "max-w-40")}
              aria-label={where}
              aria-disabled={!opens || undefined}
              onClick={() => onOpenStop?.()}
              data-testid={isError ? "simulation-error-stop" : "simulation-breakpoint-stop"}
            />
          }
        >
          <Icon data-icon="inline-start" className="text-destructive" />
          <span className="truncate">{text}</span>
        </TooltipTrigger>
        <TooltipContent>{where}</TooltipContent>
      </Tooltip>
    </ToolbarOverflowItem>
  );
}

function SteppingItem({ store, controls, onFocus }: {
  store: GraphDebugStore;
  controls: SimulationControls;
  onFocus: (position: GraphDebugStepPosition) => void;
}) {
  const stepping = useGraphStepping(store, controls, onFocus);
  return (
    <ToolbarOverflowItem
      id="graph-stepping"
      priority={TOOLBAR_OVERFLOW_PRIORITY.stepping}
      items={steppingMenuItems(stepping, controls)}
    >
      <GraphSteppingBar stepping={stepping} controls={controls} />
    </ToolbarOverflowItem>
  );
}

/**
 * Editor Play stopped at a breakpoint or an error, its view hidden behind the editor: Resume returns
 * to the game and carries on, Stop ends Play. Stepping sits in its own island beside them
 * (`DebugStepToolbarControls`).
 */
export function PlayBreakToolbarControls({
  controls,
  stopping,
  onStop,
}: {
  controls: SimulationControls;
  stopping: boolean;
  onStop: () => void;
}) {
  return (
    <>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              size="sm"
              variant="default"
              className="chrome-action-button chrome-play-button"
              aria-label="Resume"
              disabled={controls.pausePending || stopping}
              onClick={() => controls.togglePause()}
              data-testid="play-break-resume"
            />
          }
        >
          <PlayIcon data-icon="inline-start" fill="currentColor" />
          Resume
        </TooltipTrigger>
        <TooltipContent>Return to The Game</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              size="sm"
              variant="default"
              className="chrome-action-button chrome-stop-button"
              aria-label={stopping ? "Stopping Play" : "Stop Play"}
              disabled={stopping}
              onClick={onStop}
              data-testid="play-break-stop"
            />
          }
        >
          <SquareIcon data-icon="inline-start" fill="currentColor" />
          {stopping ? "Stopping…" : "Stop"}
        </TooltipTrigger>
        <TooltipContent>Stop Play</TooltipContent>
      </Tooltip>
    </>
  );
}

/**
 * The running Simulation in the global toolbar's Play island: Pause, a red Stop in
 * place of Simulate, a Game / Edit input toggle and, away from its Scene, Return to
 * Scene. Stepping while paused sits in its own island (`DebugStepToolbarControls`).
 */
export function SimulationToolbarControls({
  controls,
  stopping,
  phone,
  onStop,
  onReturnToScene,
}: {
  /** Null until the Simulation's overlay is ready. */
  controls: SimulationControls | null;
  stopping: boolean;
  phone: boolean;
  onStop: () => void;
  /** Set while another document is active. */
  onReturnToScene?: () => void;
}) {
  const paused = controls?.paused ?? false;
  const inputMode = controls?.inputMode ?? "game";
  const stopLabel = controls?.keepChanges
    ? "Stop Simulation and Keep Changes"
    : "Stop Simulation and Discard Changes";
  return (
    <>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              size="icon-sm"
              variant="outline"
              className="chrome-icon-button"
              aria-label={paused ? "Resume" : "Pause"}
              aria-pressed={paused}
              disabled={!controls || controls.pausePending || stopping}
              onClick={() => controls?.togglePause()}
              data-testid="simulation-pause"
            />
          }
        >
          {paused ? <PlayIcon fill="currentColor" /> : <PauseIcon fill="currentColor" />}
        </TooltipTrigger>
        <TooltipContent>{paused ? "Resume" : "Pause"}</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              size="sm"
              variant="default"
              className="chrome-action-button chrome-stop-button"
              aria-label={stopping ? "Stopping Simulation" : stopLabel}
              disabled={stopping}
              onClick={onStop}
              data-testid="simulation-session-stop"
            />
          }
        >
          <SquareIcon data-icon="inline-start" fill="currentColor" />
          {stopping ? "Stopping…" : "Stop"}
        </TooltipTrigger>
        <TooltipContent>{stopLabel}</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              size="sm"
              variant="outline"
              className="chrome-action-button chrome-simulation-input"
              aria-label={inputMode === "game" ? "Game Input" : "Edit Input"}
              data-input-mode={inputMode}
              disabled={!controls || controls.inputPending || stopping}
              onClick={() => controls?.setInputMode(inputMode === "game" ? "edit" : "game")}
              data-testid="simulation-input-mode"
            />
          }
        >
          {inputMode === "game" ? <GamepadIcon data-icon={phone ? undefined : "inline-start"} /> : <TablerPointer2Icon data-icon={phone ? undefined : "inline-start"} />}
          {phone ? null : inputMode === "game" ? "Game" : "Edit"}
        </TooltipTrigger>
        <TooltipContent>
          {inputMode === "game" ? "Switch to Edit" : "Switch to Game"}
        </TooltipContent>
      </Tooltip>
      {onReturnToScene ? (
        <ToolbarOverflowItem
          id="return-to-scene"
          priority={TOOLBAR_OVERFLOW_PRIORITY.returnToScene}
          items={[{
            id: "return-to-scene",
            label: "Return to Scene",
            icon: <LocateFixedIcon />,
            onSelect: onReturnToScene,
          }]}
        >
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                size="icon-sm"
                variant="outline"
                className="chrome-icon-button"
                aria-label="Return to Scene"
                onClick={onReturnToScene}
                data-testid="simulation-return-to-scene"
              />
            }
          >
            <LocateFixedIcon />
          </TooltipTrigger>
          <TooltipContent>Return to Scene</TooltipContent>
        </Tooltip>
        </ToolbarOverflowItem>
      ) : null}
    </>
  );
}
