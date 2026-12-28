import {
  ArrowDownToLineIcon,
  ArrowUpFromLineIcon,
  CheckIcon,
  ChevronDownIcon,
  CircleAlertIcon,
  GitBranchIcon,
  GitCommitHorizontalIcon,
  HistoryIcon,
  LoaderCircleIcon,
  PanelRightOpenIcon,
  PlusIcon,
  RefreshCwIcon,
} from "lucide-react";
import { Button } from "@haptic/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@haptic/ui/components/dropdown-menu";
import { Progress } from "@haptic/ui/components/progress";
import { useIntegratedSync, useIntegratedSyncState, useProjectState, useSaveState } from "../context/document-context";
import { getBuildLabel } from "../lib/build-identity";
import { useOpenErrors } from "../lib/open-errors";
import { branchLabel, changesLabel, commitsLabel, transferLabel } from "../lib/source-control-labels";
import { useTransferBytes } from "../lib/transfer-bytes";
import type { SyncSnapshot } from "../services/source-control-sync";
import { usePhoneLayout } from "../shell/use-platform-layout";
import { useOpenHistory, useSourceControlActions } from "./source-control-actions";
import { BranchMenuItems } from "./source-control-branch-menu";

const plural = (count: number, one: string, many: string) => `${count} Unsaved ${count === 1 ? one : many}`;

/** `assets`: never-saved new assets without a dirty document of their own. */
function saveStateLabel(unsaved: number, assets: number, projectDirty: boolean, unrecovered: boolean): string {
  if (unsaved > 0)
    return `${plural(unsaved, "Document", "Documents")}${assets > 0 ? `, ${plural(assets, "Asset", "Assets")}` : ""}`;
  if (assets > 0) return plural(assets, "Asset", "Assets");
  if (projectDirty) return "Unsaved Project Changes";
  return unrecovered ? "Unrecovered Edits" : "All Changes Saved";
}

/** Crash recovery stopped recording edits; a Save All that leaves nothing unsaved restarts it. */
const JOURNAL_PAUSED_LABEL = "Crash Recovery Paused — Use Save All";
const JOURNAL_PAUSED_DETAIL = "Storage is full, so edits are no longer recorded for crash recovery. Free some space and choose Save All.";

/** The save state, or null when everything is saved (Integrated mode then shows a small Saved). */
function saveProblemLabel(
  autoSave: ReturnType<typeof useSaveState>["autoSaveStatus"],
  unsaved: number,
  assets: number,
  projectDirty: boolean,
  unrecovered: boolean,
  journalPaused: boolean,
): string | null {
  if (autoSave?.state === "saving") return "Auto-Saving…";
  if (autoSave?.state === "error") return "Auto-Save Failed — Use Save All";
  if (journalPaused) return JOURNAL_PAUSED_LABEL;
  if (unsaved > 0 || assets > 0 || projectDirty || unrecovered) return saveStateLabel(unsaved, assets, projectDirty, unrecovered);
  return null;
}

/** The running pull, push or publish with its bytes; the only part of the bar that re-renders as they grow. */
function TransferProgress({ snapshot }: { snapshot: SyncSnapshot }) {
  const transfer = transferLabel(snapshot, useTransferBytes(useIntegratedSync().transfer));
  return (
    <span role="status" className="editor-status-transfer" data-testid="status-source-control-transfer">
      <LoaderCircleIcon className="animate-spin" aria-hidden="true" />
      {transfer}
      <Progress value={null} aria-label={transfer ?? undefined} className="editor-status-progress" />
    </span>
  );
}

/** Integrated mode leads the status bar: the branch menu, the change count, and Pull and Push (or the running transfer). */
/** How much a menu action has to work on, at its end; nothing where there is nothing to do. */
function MenuCount({ count, label }: { count: number; label: (count: number) => string }) {
  return count > 0 ? <DropdownMenuShortcut className="tracking-normal">{label(count)}</DropdownMenuShortcut> : null;
}

function SourceControlStatus({ snapshot }: { snapshot: SyncSnapshot }) {
  const actions = useSourceControlActions();
  const openHistory = useOpenHistory();
  const count = snapshot.rows.length;
  const transferring = snapshot.operation !== null && snapshot.operation.kind !== "fetch" && snapshot.operation.kind !== "commit";
  const busy = snapshot.operation !== null && snapshot.operation.kind !== "fetch";
  // The repository did not open (a detached HEAD): nothing to commit to or pull into.
  const unopened = snapshot.branch === "";
  return (
    <div className="editor-status-source-control" data-testid="status-source-control">
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="xs"
              className="editor-status-button"
              aria-label={`Source Control Menu: ${unopened ? branchLabel(snapshot.branch) : `Branch ${snapshot.branch}`}`}
              data-testid="status-source-control-menu"
            />
          }
        >
          <GitBranchIcon data-icon="inline-start" />
          {branchLabel(snapshot.branch)}
          <ChevronDownIcon data-icon="inline-end" />
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="start" className="min-w-52">
          <DropdownMenuGroup>
            <DropdownMenuItem data-testid="status-source-control-commit" disabled={busy || unopened} onClick={actions.requestCommit}>
              <GitCommitHorizontalIcon />
              Commit…
              <MenuCount count={count} label={changesLabel} />
            </DropdownMenuItem>
            <DropdownMenuItem data-testid="status-source-control-pull" disabled={busy || unopened} onClick={actions.requestPull}>
              <ArrowDownToLineIcon />
              Pull
              <MenuCount count={snapshot.behind} label={commitsLabel} />
            </DropdownMenuItem>
            <DropdownMenuItem data-testid="status-source-control-push" disabled={busy || snapshot.ahead === 0} onClick={() => void actions.push()}>
              <ArrowUpFromLineIcon />
              Push
              <MenuCount count={snapshot.ahead} label={commitsLabel} />
            </DropdownMenuItem>
            <DropdownMenuItem data-testid="status-source-control-refresh" disabled={snapshot.operation !== null} onClick={() => void actions.refresh()}>
              <RefreshCwIcon />
              Refresh
            </DropdownMenuItem>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger data-testid="status-source-control-switch-branch" disabled={busy}>
                <GitBranchIcon />
                Switch Branch
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="min-w-48">
                <BranchMenuItems testId="status-source-control" />
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <DropdownMenuItem data-testid="status-source-control-new-branch" disabled={busy || snapshot.head === null} onClick={actions.requestNewBranch}>
              <PlusIcon />
              New Branch…
            </DropdownMenuItem>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem data-testid="status-source-control-open" onClick={actions.openSourceControl}>
              <PanelRightOpenIcon />
              Open Source Control
            </DropdownMenuItem>
            <DropdownMenuItem data-testid="status-source-control-history" onClick={openHistory}>
              <HistoryIcon />
              Open History
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <span className="editor-status-separator" aria-hidden="true" />
      <Button variant="ghost" size="xs" className="editor-status-button" data-testid="status-source-control-changes" onClick={actions.openSourceControl}>
        {count > 0 ? <span className="editor-status-dot" aria-hidden="true" /> : null}
        {changesLabel(count)}
      </Button>
      {transferring ? (
        <TransferProgress snapshot={snapshot} />
      ) : (
        <>
          {snapshot.behind > 0 ? (
            <Button variant="ghost" size="xs" className="editor-status-button" data-testid="status-source-control-pull-button" disabled={busy} onClick={actions.requestPull}>
              <ArrowDownToLineIcon data-icon="inline-start" />
              Pull {snapshot.behind}
            </Button>
          ) : null}
          {snapshot.ahead > 0 ? (
            <Button variant="ghost" size="xs" className="editor-status-button" data-testid="status-source-control-push-button" disabled={busy} onClick={() => void actions.push()}>
              <ArrowUpFromLineIcon data-icon="inline-start" />
              Push {snapshot.ahead}
            </Button>
          ) : null}
        </>
      )}
      {snapshot.problem && !transferring ? (
        // What failed (a refused push names the lock holders in Changes), wherever it was started.
        <Button variant="ghost" size="xs" className="editor-status-button" title={snapshot.problem.message} data-testid="status-source-control-problem" onClick={actions.openSourceControl}>
          <CircleAlertIcon data-icon="inline-start" className="text-destructive" />
          {snapshot.problem.title}
        </Button>
      ) : null}
    </div>
  );
}

export function EditorStatusBar() {
  const { dirtyDocuments, unsavedAssets, projectDirty, autoSaveStatus, recoveryAvailable, journalPaused } = useSaveState();
  const { projectName } = useProjectState();
  const openErrors = useOpenErrors();
  const sync = useIntegratedSyncState();
  const phone = usePhoneLayout();
  if (phone) return null;
  const project = projectName ? (
    <span className="editor-status-project" data-testid="project-name" title={projectName}>{projectName}</span>
  ) : null;
  const dirtyPaths = new Set(dirtyDocuments.map((doc) => doc.ref.path));
  const assets = unsavedAssets.filter((asset) => !dirtyPaths.has(asset.path)).length;
  const errors = openErrors.count > 0 ? (
    <Button variant="ghost" size="xs" className="editor-status-button editor-status-errors" title={openErrors.summary ?? undefined}
      data-testid="editor-status-errors" onClick={() => void openErrors.openFirst()}>
      <CircleAlertIcon data-icon="inline-start" />
      {openErrors.count} {openErrors.count === 1 ? "Error" : "Errors"}
    </Button>
  ) : null;
  if (sync.active) {
    const problem = saveProblemLabel(autoSaveStatus, dirtyDocuments.length, assets, projectDirty, recoveryAvailable, journalPaused);
    return (
      <footer className="editor-statusbar" data-testid="editor-status-bar" data-source-control="integrated">
        <SourceControlStatus snapshot={sync} />
        <p className="editor-status-summary">
          {errors}
          {problem ? (
            <span role="status" title={problem === JOURNAL_PAUSED_LABEL ? JOURNAL_PAUSED_DETAIL : autoSaveStatus?.message}>
              {problem}
              {autoSaveStatus?.state === "error" ? <span className="sr-only">: {autoSaveStatus.message}</span> : null}
            </span>
          ) : (
            <span role="status" className="editor-status-saved" title="All Changes Saved">
              <CheckIcon aria-hidden="true" />
              Saved
            </span>
          )}
          {project}
          <span className="editor-status-version">{getBuildLabel()}</span>
        </p>
      </footer>
    );
  }
  return (
    <footer className="editor-statusbar" data-testid="editor-status-bar">
      <p className="editor-status-summary">
        <span role="status" title={journalPaused && autoSaveStatus?.state !== "saving" && autoSaveStatus?.state !== "error" ? JOURNAL_PAUSED_DETAIL : autoSaveStatus?.message}>
          {autoSaveStatus?.state === "saving"
            ? "Auto-Saving…"
            : autoSaveStatus?.state === "error"
              ? "Auto-Save Failed — Use Save All"
              : journalPaused
                ? JOURNAL_PAUSED_LABEL
                : saveStateLabel(dirtyDocuments.length, assets, projectDirty, recoveryAvailable)}
          {autoSaveStatus?.state === "error" ? <span className="sr-only">: {autoSaveStatus.message}</span> : null}
        </span>
        {errors}
      </p>
      {project}
      <span className="editor-status-version">{getBuildLabel()}</span>
    </footer>
  );
}
