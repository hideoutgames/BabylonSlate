import { useId, type ReactNode } from "react";
import { useEditorReadOnly } from "./editor-read-only";
import { LabelHint } from "./label-hint";
import { ChevronDownIcon } from "lucide-react";
import { Button } from "@haptic/ui/components/button";
import { Switch } from "@haptic/ui/components/switch";
import { cn } from "@haptic/ui/lib/utils";

export interface ModuleStackProps {
  children: ReactNode;
  "data-testid"?: string;
}

/** Vertical list of ModuleStages (Basic Particle Emitter Details). */
export function ModuleStack({ children, "data-testid": testId }: ModuleStackProps) {
  return (
    <div className="flex flex-col gap-3 pb-2" data-testid={testId}>
      {children}
    </div>
  );
}

export interface ModuleStageProps {
  id: string;
  /** Title Case stage name, e.g. "Over Life". */
  title: string;
  /** What the stage is for, as the title's tooltip (`LabelHint`); never visible text. */
  hint?: string;
  /** ModuleCards. */
  children: ReactNode;
}

/** Stage section with a sticky, quiet header over its modules. */
export function ModuleStage({ id, title, hint, children }: ModuleStageProps) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} data-testid={`module-stage-${id}`}>
      {/* z-20 keeps expanded curve keys (z-10 inside an isolated plot) under the header. */}
      <h3
        id={headingId}
        className="sticky top-0 z-20 flex min-h-[var(--chrome-row,28px)] items-center bg-sidebar px-2 text-xs font-medium text-muted-foreground"
      >
        {hint ? <LabelHint hint={hint}><span>{title}</span></LabelHint> : title}
      </h3>
      <div className="flex flex-col divide-y divide-border/60 border-y border-border/60">{children}</div>
    </section>
  );
}

export interface ModuleCardProps {
  id: string;
  /** Title Case module name, e.g. "Spawn Rate". */
  title: string;
  /** UI state, host-owned like DisclosureSection. */
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Omit both for always-on modules: no switch is rendered. */
  enabled?: boolean;
  onEnabledChange?: (enabled: boolean) => void;
  /** Muted trailing text while collapsed, e.g. "30 /s". */
  summary?: string;
  summaryTone?: "muted" | "destructive";
  /** Usually a PropertyGrid. */
  children: ReactNode;
  /** Defaults to `module-card-<id>`. */
  "data-testid"?: string;
}

/**
 * Collapsible module, headed like an Inspector section and set off by hairlines, with an optional enable Switch.
 * Disabled modules collapse and render no body; hosts keep their data so re-enabling restores it.
 */
export function ModuleCard({
  id,
  title,
  open,
  onOpenChange,
  enabled,
  onEnabledChange,
  summary,
  summaryTone = "muted",
  children,
  "data-testid": testId,
}: ModuleCardProps) {
  const rootId = testId ?? `module-card-${id}`;
  const bodyId = useId();
  const readOnly = useEditorReadOnly();
  const toggleable = enabled !== undefined;
  const off = enabled === false;
  const expanded = open && !off;

  return (
    <div
      data-enabled={toggleable ? String(!off) : undefined}
      data-testid={rootId}
    >
      <div className="flex min-h-[var(--chrome-row,28px)] items-center gap-1 px-1 py-0.5 pointer-coarse:min-h-[var(--touch-control)]">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="min-w-0 flex-1 justify-start gap-1.5 px-1 text-sm font-semibold hover:bg-transparent disabled:opacity-100 aria-expanded:bg-transparent aria-expanded:hover:bg-transparent pointer-coarse:min-h-[var(--touch-control)]"
          aria-expanded={expanded}
          aria-controls={expanded ? bodyId : undefined}
          disabled={off}
          onClick={() => onOpenChange(!open)}
          data-testid={`${rootId}-toggle`}
        >
          <ChevronDownIcon
            data-icon="inline-start"
            aria-hidden="true"
            className={cn("text-muted-foreground", !expanded && "-rotate-90")}
          />
          <span className={cn("truncate", off && "text-muted-foreground")}>{title}</span>
        </Button>
        {!expanded && !off && summary ? (
          <span
            className={cn(
              "min-w-0 max-w-[45%] truncate text-xs tabular-nums",
              summaryTone === "destructive" ? "text-destructive" : "text-muted-foreground",
            )}
            data-testid={`${rootId}-summary`}
          >
            {summary}
          </span>
        ) : null}
        {toggleable ? (
          <Switch
            size="sm"
            className="mr-1 pointer-coarse:after:-inset-y-[15px]"
            checked={!off}
            disabled={readOnly}
            aria-label={`${title} Enabled`}
            onCheckedChange={(checked) => onEnabledChange?.(checked)}
            data-testid={`${rootId}-enabled`}
          />
        ) : null}
      </div>
      {expanded ? (
        <div id={bodyId} className="pb-2" data-testid={`${rootId}-body`}>
          {children}
        </div>
      ) : null}
    </div>
  );
}
