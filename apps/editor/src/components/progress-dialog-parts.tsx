import { useRef, type ComponentProps, type ReactNode } from "react";
import { LoaderCircleIcon, TriangleAlertIcon } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@haptic/ui/components/dialog";
import { Progress, ProgressLabel } from "@haptic/ui/components/progress";
import { cn } from "@haptic/ui/lib/utils";

/**
 * Root of a blocking progress or failure dialog. It never closes from an
 * outside press; Escape closes it only while `onClose` is set, which a dialog
 * passes exactly while it shows a Close button (the same action), so a failure
 * closes on Escape and a running job cannot be dismissed.
 */
export function ProgressDialog({ open = true, onClose, children }: {
  open?: boolean;
  onClose?: () => void;
  children: ReactNode;
}) {
  return (
    <Dialog
      open={open}
      disablePointerDismissal
      onOpenChange={(next) => { if (!next) onClose?.(); }}
    >
      {children}
    </Dialog>
  );
}

export type ProgressDialogContentProps = Omit<ComponentProps<typeof DialogContent>, "overlayClassName"> & {
  failed?: boolean;
};

/**
 * Compact, uncloseable dialog shell. The popup and backdrop reveal after a short
 * delay so loads that finish quickly never flash on screen. Once closed, both
 * let input through while they fade: the job ended and what they cover is ready.
 * A failure's popup keeps blocking: its Close was pressed there, and the second
 * press of a double-click must not reach what is underneath.
 */
export function ProgressDialogContent({
  failed = false,
  className,
  bodyClassName,
  ...props
}: ProgressDialogContentProps) {
  const popupRef = useRef<HTMLDivElement>(null);
  return (
    <DialogContent
      ref={popupRef}
      initialFocus={failed ? true : popupRef}
      showCloseButton={false}
      overlayClassName="bg-popover/30 data-open:duration-250 data-open:delay-300 data-open:fill-mode-both data-closed:pointer-events-none data-closed:duration-150"
      // One column no wider than the dialog: long text truncates instead of widening every row (and clipping the count).
      bodyClassName={cn("grid-cols-[minmax(0,1fr)] gap-3 p-4", bodyClassName)}
      className={cn(
        "data-open:duration-250 data-open:delay-300 data-open:fill-mode-both data-closed:duration-150 data-open:zoom-in-[0.98]",
        failed ? "sm:max-w-sm" : "data-closed:pointer-events-none sm:max-w-xs",
        className,
      )}
      {...props}
    />
  );
}

export type ProgressDialogStatusProps = {
  title: ReactNode;
  /** Running phase; also the progress label read by assistive technology. */
  phase: ReactNode;
  /** Percent complete, or `null` for indeterminate work. */
  value: number | null;
  /** Quiet trailing summary beside the title, such as `42%` or `2 / 5`. */
  valueLabel?: ReactNode;
  valueLabelProps?: ComponentProps<"span"> & { [data: `data-${string}`]: string };
  /** Compact action on the phase row, such as Stop or Cancel. */
  action?: ReactNode;
  /** Secondary line under the phase row. */
  detail?: ReactNode;
  progressProps?: Omit<ComponentProps<typeof Progress>, "value" | "children"> & {
    [data: `data-${string}`]: string;
  };
};

export function ProgressDialogStatus({
  title,
  phase,
  value,
  valueLabel,
  valueLabelProps,
  action,
  detail,
  progressProps,
}: ProgressDialogStatusProps) {
  return (
    <>
      <DialogHeader className="min-h-0 flex-row items-baseline gap-3">
        <DialogTitle className="min-w-0 flex-1 truncate text-sm leading-5">
          {title}
        </DialogTitle>
        {valueLabel != null ? (
          <span
            {...valueLabelProps}
            className={cn("shrink-0 text-xs text-muted-foreground tabular-nums", valueLabelProps?.className)}
          >
            {valueLabel}
          </span>
        ) : null}
      </DialogHeader>
      <Progress
        value={value}
        {...progressProps}
        // No wrap: a wrapping column sizes its rows to their text, so the phase never truncated.
        className={cn(
          "flex-col flex-nowrap gap-2 [&>[data-slot=progress-track]]:-order-1",
          progressProps?.className,
        )}
      >
        <div className="flex min-h-6 items-center gap-2">
          <LoaderCircleIcon
            aria-hidden
            className="size-3.5 shrink-0 text-muted-foreground motion-safe:animate-spin"
          />
          <ProgressLabel
            aria-current="step"
            className="min-w-0 flex-1 truncate text-xs font-normal text-muted-foreground"
          >
            {/* Updates in place: frequent phase changes (shader counts) must not flash. */}
            {phase}
          </ProgressLabel>
          {action}
        </div>
      </Progress>
      {detail}
    </>
  );
}

export type ProgressDialogFailureProps = {
  title: ReactNode;
  description: ReactNode;
  children?: ReactNode;
  actions: ReactNode;
};

export function ProgressDialogFailure({
  title,
  description,
  children,
  actions,
}: ProgressDialogFailureProps) {
  return (
    <>
      <DialogHeader className="min-h-0 flex-row items-start gap-2.5">
        <TriangleAlertIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-destructive" />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <DialogTitle className="text-sm leading-5">{title}</DialogTitle>
          <DialogDescription className="text-xs">{description}</DialogDescription>
        </div>
      </DialogHeader>
      {children}
      <div className="flex justify-end gap-2">{actions}</div>
    </>
  );
}
