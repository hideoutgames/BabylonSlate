import { useEffect, useId, useRef, useState, type ComponentProps } from "react";
import {
  CheckIcon,
  CircleAlertIcon,
  LoaderCircleIcon,
  type LucideIcon,
} from "lucide-react";
import { Button } from "@haptic/ui/components/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@haptic/ui/components/tooltip";
import { cn } from "@haptic/ui/lib/utils";
import { ariaKeyShortcuts, ShortcutKeys } from "@haptic/editor-kit";
import type { ActionFeedback, ActionResult } from "../lib/action-feedback";
import type { EditorCommandId } from "../lib/editor-keybinds";
import { useKeybindChord, useKeybindCommand } from "../context/keybind-context";

const IDLE: ActionFeedback = { status: "idle" };

/** Key by document/project owner so a late result cannot update another tab's action. */
export function ActionFeedbackButton({
  label,
  hint,
  icon: Icon,
  onAction,
  feedback: controlledFeedback,
  iconOnly = false,
  showSuccessIcon = true,
  errorStands = true,
  command,
  commandEnabled,
  commandWaits = false,
  disabled,
  className,
  children,
  ...props
}: Omit<ComponentProps<typeof Button>, "onClick"> & {
  label: string;
  /** What its tooltip says under the label: an effect the label does not tell. */
  hint?: string;
  icon: LucideIcon;
  onAction: () => ActionResult | Promise<ActionResult>;
  feedback?: ActionFeedback;
  iconOnly?: boolean;
  showSuccessIcon?: boolean;
  /** Whether a failure still holds; once false, the button is plain again and stays so until its next run. */
  errorStands?: boolean;
  /** Editor command whose chord runs this action and appears in its tooltip. */
  command?: EditorCommandId;
  /**
   * Whether the command's chord runs the action; by default only while the button is enabled. Save All's chord also
   * runs while its button is disabled: text still being typed is not an unsaved change yet.
   */
  commandEnabled?: boolean;
  /**
   * The chord is kept, even under a modal, and runs the action once this is false: a dialog that closes by itself
   * covers the app, and a key pressed meanwhile must not be lost.
   */
  commandWaits?: boolean;
}) {
  const [localFeedback, setLocalFeedback] = useState<ActionFeedback>(IDLE);
  const pending = useRef(false);
  const mounted = useRef(true);
  const resetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const statusId = useId();
  const hintId = useId();
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (resetTimer.current !== null) clearTimeout(resetTimer.current);
    };
  }, []);
  const outlived = localFeedback.status === "error" && !errorStands;
  useEffect(() => {
    if (outlived) setLocalFeedback(IDLE);
  }, [outlived]);
  const feedback = controlledFeedback ?? (outlived ? IDLE : localFeedback);
  const busy = feedback.status === "pending";
  const message =
    feedback.message ??
    (busy
      ? `${label} in Progress`
      : feedback.status === "success"
        ? `${label} Complete`
        : feedback.status === "error"
          ? `${label} Failed`
          : "");
  const FeedbackIcon = busy
    ? LoaderCircleIcon
    : feedback.status === "success" && showSuccessIcon
      ? CheckIcon
      : feedback.status === "error"
        ? CircleAlertIcon
        : Icon;

  const chord = useKeybindChord(command);
  const chordEnabled = commandEnabled ?? !disabled;
  const run = async (fromChord = false) => {
    if (pending.current || busy || (fromChord ? !chordEnabled : disabled)) return;
    if (controlledFeedback) {
      onAction();
      return;
    }
    pending.current = true;
    if (resetTimer.current !== null) clearTimeout(resetTimer.current);
    setLocalFeedback({ status: "pending" });
    let next: ActionFeedback;
    try {
      const result = onAction();
      const completed = result instanceof Promise ? await result : result;
      // A cancelled save (for example a migration prompt) is not a successful save.
      next = completed === false ? IDLE : { status: "success" };
    } catch (error) {
      next = {
        status: "error",
        message: `${label} Failed: ${error instanceof Error ? error.message : String(error)}`,
      };
    } finally {
      pending.current = false;
    }
    if (!mounted.current) return;
    setLocalFeedback(next);
    if (next.status === "success") {
      resetTimer.current = setTimeout(() => setLocalFeedback(IDLE), 900);
    }
  };

  const kept = useRef(false);
  useKeybindCommand(command, () => {
    if (commandWaits) kept.current = true;
    else void run(true);
  }, { enabled: chordEnabled && !busy, allowInModal: commandWaits });
  useEffect(() => {
    if (commandWaits || !kept.current) return;
    kept.current = false;
    void run(true);
    // `run` is new each render; only the end of the wait runs the kept press.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [commandWaits]);

  return (
    <>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant="outline"
              size={iconOnly ? "icon-sm" : "sm"}
              {...props}
              className={cn("chrome-action-feedback", className)}
              aria-label={label}
              aria-keyshortcuts={chord ? ariaKeyShortcuts(chord) : undefined}
              aria-describedby={message ? statusId : hint ? hintId : undefined}
              aria-busy={busy}
              data-action-state={feedback.status}
              disabled={disabled || busy}
              onClick={() => void run()}
            />
          }
        >
          <FeedbackIcon
            data-icon={iconOnly ? undefined : "inline-start"}
            className={busy ? "motion-safe:animate-spin" : undefined}
          />
          {children}
        </TooltipTrigger>
        <TooltipContent className={hint && !message ? "flex-col items-start gap-1" : undefined}>
          {hint && !message ? <span className="flex items-center gap-2.5">{label}<ShortcutKeys chord={chord} decorative /></span> : message || label}
          {hint || message ? null : <ShortcutKeys chord={chord} decorative />}
          {hint && !message ? <span className="text-muted-foreground">{hint}</span> : null}
        </TooltipContent>
      </Tooltip>
      {hint ? <span id={hintId} className="sr-only">{hint}</span> : null}
      <span id={statusId} className="sr-only" role="status" aria-live="polite">
        {message}
      </span>
    </>
  );
}
