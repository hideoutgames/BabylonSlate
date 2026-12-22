import { useEffect, type ReactNode } from "react";
import { FileDiffIcon, HistoryIcon } from "lucide-react";
import type { DockviewPanelApi } from "dockview-react";
import type { DiffCounts, DiffStatus } from "@haptic/assets/asset-diff";
import { PanelFrame } from "@haptic/editor-kit";
import { Badge } from "@haptic/ui/components/badge";
import { Button } from "@haptic/ui/components/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@haptic/ui/components/empty";
import { useSourceControlActions, useSourceControlDiff } from "../components/source-control-actions";
import { PhoneDiffPickers } from "../components/source-control-diff-pickers";
import { useDockPanelShown } from "../lib/use-dock-panel-shown";
import type { DiffState } from "../services/source-control-diff";
import { STATUS_LABEL } from "./diff-status";

/**
 * Whether this window is on screen (its dock tab shown and the Source
 * Control tab in front). The open diff loads while it is; hidden, a save only
 * marks the diff stale and a graph canvas unmounts. Without a dock API
 * (tests) the window counts as shown.
 */
// The windows' shared hook lives with their shared parts.
// eslint-disable-next-line react-refresh/only-export-components
export function useDiffWindowShown(api: DockviewPanelApi | undefined): boolean {
  const diff = useSourceControlDiff();
  const shown = useDockPanelShown(api);
  useEffect(() => (shown ? diff.watch() : undefined), [diff, shown]);
  return shown;
}

const STATUS_BADGE = { added: "success", removed: "destructive", changed: "warning" } as const;

/** `Added`, `Removed` or `Changed`, tinted. */
export function StatusBadge({ status }: { status: DiffStatus }) {
  if (status === "unchanged") return null;
  return <Badge variant={STATUS_BADGE[status]}>{STATUS_LABEL[status]}</Badge>;
}

/** `1 Added`, `2 Changed`: only what there is, and nothing where nothing changed. */
export function DiffCountBadges({ counts }: { counts: DiffCounts }) {
  const shown = (["added", "removed", "changed"] as const).filter((status) => counts[status] > 0);
  if (shown.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-1" data-testid="diff-counts">
      {shown.map((status) => <Badge key={status} variant={STATUS_BADGE[status]}>{counts[status]} {STATUS_LABEL[status]}</Badge>)}
    </div>
  );
}

/**
 * What the Diff window shows before there is a result: that nothing changed,
 * that the versions are being read, or why they could not be compared. Its
 * list, Items, stays empty meanwhile, so the reason is said once.
 */
export function DiffPlaceholder({ state }: { state: DiffState }): ReactNode {
  const { openHistory } = useSourceControlActions();
  const [title, description] = !state.target
    ? ["No Changes to Compare", "Save a change to see it beside the last commit, or look at what a commit changed."]
    : state.phase === "error"
      ? [`Could Not Compare ${state.target.name}`, state.error ?? ""]
      : [`Reading ${state.target.name}…`, ""];
  return (
    <PanelFrame data-testid="diff-panel">
      <div className="flex h-full min-h-0 flex-col">
        <PhoneDiffPickers />
        <Empty data-testid="diff-panel-placeholder">
          <EmptyHeader>
            {state.phase === "loading" ? null : <EmptyMedia variant="icon"><FileDiffIcon aria-hidden="true" /></EmptyMedia>}
            <EmptyTitle>{title}</EmptyTitle>
            {description ? <EmptyDescription>{description}</EmptyDescription> : null}
          </EmptyHeader>
          {state.target ? null : (
            <EmptyContent>
              <Button variant="outline" size="sm" data-testid="diff-open-history" onClick={() => openHistory()}>
                <HistoryIcon data-icon="inline-start" />
                Open History
              </Button>
            </EmptyContent>
          )}
        </Empty>
      </div>
    </PanelFrame>
  );
}
