import { StepBackIcon, StepForwardIcon } from "lucide-react";
import { Badge } from "@haptic/ui/components/badge";
import type { GraphStepping, SteppingControls } from "../lib/use-graph-stepping";
import { IconActionButton } from "./icon-action-button";

export const STEPPING_BAR_CLASS = "flex items-center gap-1.5";
/** Wide enough for any usual position, so the buttons stay put while stepping. */
export const STEP_POSITION_CLASS = "min-w-36 px-1 text-center text-xs whitespace-nowrap tabular-nums";

/**
 * The stepping control in the global toolbar's debugging island while the game is paused: Step Back, the
 * visit shown, Step Forward. Its buttons act without first releasing game input.
 */
export function GraphSteppingBar({ stepping, controls }: {
  stepping: GraphStepping;
  controls: SteppingControls;
}) {
  const { position, canStepBack, forwardInRecord, label, cutShort } = stepping;
  return (
    <div role="group" aria-label="Stepping" className={STEPPING_BAR_CLASS} data-testid="graph-stepping-bar">
      <IconActionButton
        label="Step Back"
        variant="outline"
        className="chrome-icon-button"
        disabled={!canStepBack}
        onClick={stepping.stepBack}
        data-testid="graph-step-back"
      >
        <StepBackIcon />
      </IconActionButton>
      <span className={STEP_POSITION_CLASS} data-testid="graph-step-position">{label}</span>
      {position && !position.newest ? <Badge variant="secondary" data-testid="graph-step-past">Past</Badge> : null}
      {cutShort ? <span className="px-1 text-xs whitespace-nowrap text-muted-foreground">Later Steps Not Recorded</span> : null}
      <IconActionButton
        label={forwardInRecord ? "Step Forward" : "Step Forward Into the Next Tick"}
        variant="outline"
        className="chrome-icon-button"
        disabled={controls.stepPending}
        onClick={stepping.stepForward}
        data-testid="graph-step-forward"
      >
        <StepForwardIcon />
      </IconActionButton>
    </div>
  );
}
