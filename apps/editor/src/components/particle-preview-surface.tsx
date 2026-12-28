import type { ReactNode } from "react";
import { PauseIcon, PlayIcon, RepeatIcon, RotateCcwIcon } from "lucide-react";
import type { ParticlePreviewStats } from "@haptic/render";
import { Button } from "@haptic/ui/components/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@haptic/ui/components/empty";
import { Separator } from "@haptic/ui/components/separator";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@haptic/ui/components/tooltip";
import { IconActionButton } from "./icon-action-button";

type PreviewAction = { label: string; onClick: () => void };

export type ParticlePreviewState =
  /** Nothing to preview; the canvas is not mounted. */
  | {
      status: "empty";
      title: string;
      description: string;
      action?: PreviewAction;
      /** Defaults to `particle-preview-empty`. */
      testId?: string;
    }
  /** First boot only; later edits keep the last frame with an Updating badge. */
  | { status: "loading" }
  /** Covers the mounted canvas, which the running preview keeps drawing into. */
  | {
      status: "error";
      /** Defaults to Preview Failed. */
      title?: string;
      description: string;
      action?: PreviewAction;
      onRetry?: () => void;
      /** Defaults to `particle-preview-failed`. */
      testId?: string;
    }
  /** `notice` names slots that were skipped while the others play. */
  | { status: "ready"; notice?: string; updating?: boolean };

export interface ParticlePreviewSurfaceProps {
  state: ParticlePreviewState;
  paused: boolean;
  onPausedChange: (paused: boolean) => void;
  onRestart: () => void;
  /** Loop Preview: a finished Once run replays after a short pause. */
  loop: boolean;
  onLoopChange: (loop: boolean) => void;
  /** Null hides the backend and count badges (no running systems). */
  stats: ParticlePreviewStats | null;
  /**
   * Backend badge tooltip. Defaults to the Basic CPU fallback note on CPU; hosts
   * previewing Particle Graphs explain that graphs always simulate on the CPU.
   */
  backendHint?: string;
  /** The preview `<canvas>`; not mounted while the state is empty. */
  children?: ReactNode;
  "data-testid"?: string;
}

function StateActions({ action, onRetry }: { action?: PreviewAction; onRetry?: () => void }) {
  if (!action && !onRetry) return null;
  return (
    <EmptyContent className="flex-row justify-center gap-2">
      {action ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={action.onClick}
          data-testid="particle-preview-action"
        >
          {action.label}
        </Button>
      ) : null}
      {onRetry ? (
        <Button type="button" variant="outline" size="sm" onClick={onRetry}>
          Retry
        </Button>
      ) : null}
    </EmptyContent>
  );
}

const BACKEND_LABEL: Record<Exclude<ParticlePreviewStats["backend"], "none">, string> = {
  gpu: "GPU",
  cpu: "CPU",
  mixed: "GPU + CPU",
};

const DEFAULT_BACKEND_HINT: Partial<Record<ParticlePreviewStats["backend"], string>> = {
  cpu: "GPU particles are unavailable on this device. Capacity is limited to 512.",
  // Only Particle Graphs run on the CPU next to GPU emitters.
  mixed: "Basic Particle Emitters run on the GPU. Particle Graphs simulate on the CPU.",
};

const count = (value: number) => value.toLocaleString("en-US");

/** A readout that explains itself: a Tab stop, so its hint is reached without a pointer, read as a note with its text. */
function BadgeHint({ hint, label, children }: { hint?: string; label: string; children: ReactNode }) {
  if (!hint) return <>{children}</>;
  return (
    <Tooltip>
      <TooltipTrigger render={<span tabIndex={0} role="note" aria-label={label} aria-description={hint} className="inline-flex rounded-md" />}>
        {children}
      </TooltipTrigger>
      <TooltipContent>{hint}</TooltipContent>
    </Tooltip>
  );
}

/**
 * Particle Preview chrome shared by the Basic Particle Emitter, Particle Graph and
 * Particle System previews: Restart, Loop Preview, Play/Pause, backend and active-count badges,
 * and the standard empty, loading and failure states over the canvas.
 */
export function ParticlePreviewSurface({
  state,
  paused,
  onPausedChange,
  onRestart,
  loop,
  onLoopChange,
  stats,
  backendHint,
  children,
  "data-testid": testId,
}: ParticlePreviewSurfaceProps) {
  if (state.status === "empty") {
    return (
      <div className="flex h-full min-h-0 w-full" data-testid={testId}>
        <Empty data-testid={state.testId ?? "particle-preview-empty"}>
          <EmptyHeader>
            <EmptyTitle>{state.title}</EmptyTitle>
            <EmptyDescription>{state.description}</EmptyDescription>
          </EmptyHeader>
          <StateActions action={state.action} />
        </Empty>
      </div>
    );
  }

  const shown = stats && stats.backend !== "none" ? { ...stats, backend: stats.backend } : null;
  const activeOf = shown ? `${count(shown.active)} of ${count(shown.capacity)}` : "";
  const activeLabel = `${shown?.approximate ? "About " : ""}${activeOf} particles active`;
  return (
    <div className="relative h-full min-h-0 w-full" data-testid={testId}>
      {children}
      {state.status === "ready" ? (
        <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex justify-center p-2">
          <div
            className="pointer-events-auto toolbar-island toolbar-island-touch"
            data-testid="particle-preview-controls"
          >
            <IconActionButton
              label="Restart"
              variant="ghost"
              onClick={onRestart}
              data-testid="particle-preview-restart"
            >
              <RotateCcwIcon />
            </IconActionButton>
            <IconActionButton
              label="Loop Preview"
              variant="ghost"
              className="toolbar-island-tool"
              aria-pressed={loop}
              onClick={() => onLoopChange(!loop)}
              data-testid="particle-preview-loop"
            >
              <RepeatIcon />
            </IconActionButton>
            <IconActionButton
              label={paused ? "Play" : "Pause"}
              variant="ghost"
              className="toolbar-island-tool"
              // Its name says what it does next, so the chip that marks a paused preview is drawn without a pressed state.
              data-on={paused || undefined}
              onClick={() => onPausedChange(!paused)}
              data-testid="particle-preview-play"
            >
              {paused ? <PlayIcon /> : <PauseIcon />}
            </IconActionButton>
            {shown ? (
              <>
                <Separator orientation="vertical" />
                <BadgeHint label={BACKEND_LABEL[shown.backend]} hint={backendHint ?? DEFAULT_BACKEND_HINT[shown.backend]}>
                  <span className="toolbar-island-readout" data-testid="particle-preview-backend">
                    {BACKEND_LABEL[shown.backend]}
                  </span>
                </BadgeHint>
                <BadgeHint
                  label={activeLabel}
                  hint={
                    shown.approximate
                      ? "GPU counts include particle slots waiting to respawn."
                      : undefined
                  }
                >
                  <span
                    className="toolbar-island-readout"
                    aria-label={activeLabel}
                    data-testid="particle-preview-count"
                  >
                    {`${shown.approximate ? "~" : ""}${count(shown.active)} / ${count(shown.capacity)}`}
                  </span>
                </BadgeHint>
              </>
            ) : null}
            {state.updating ? (
              <span className="toolbar-island-readout" data-testid="particle-preview-updating">
                Updating…
              </span>
            ) : null}
          </div>
        </div>
      ) : null}
      {state.status === "ready" && state.notice ? (
        <div
          role="status"
          className="absolute inset-x-0 bottom-0 bg-background/80 px-2 py-1 text-xs text-destructive"
          data-testid="particle-preview-notice"
        >
          {state.notice}
        </div>
      ) : null}
      {state.status === "loading" ? (
        <div className="absolute inset-0 flex bg-background">
          <Empty data-testid="particle-preview-loading">
            <EmptyHeader>
              <EmptyTitle>Loading Preview</EmptyTitle>
              <EmptyDescription>
                Starting the particle Preview on the shared Engine.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        </div>
      ) : null}
      {state.status === "error" ? (
        <div className="absolute inset-0 flex bg-background">
          <Empty role="status" data-testid={state.testId ?? "particle-preview-failed"}>
            <EmptyHeader>
              <EmptyTitle>{state.title ?? "Preview Failed"}</EmptyTitle>
              <EmptyDescription>{state.description}</EmptyDescription>
            </EmptyHeader>
            <StateActions action={state.action} onRetry={state.onRetry} />
          </Empty>
        </div>
      ) : null}
    </div>
  );
}
