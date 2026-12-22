import type { IDockviewPanelProps } from "dockview-react";
import { memo, useCallback, useEffect, useMemo, useState } from "react";
import { LockOpenIcon, RefreshCwIcon } from "lucide-react";
import { PanelFrame, SelectableText } from "@haptic/editor-kit";
import { Badge } from "@haptic/ui/components/badge";
import { Button } from "@haptic/ui/components/button";
import { Alert, AlertDescription, AlertTitle } from "@haptic/ui/components/alert";
import { ScrollArea } from "@haptic/ui/components/scroll-area";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@haptic/ui/components/alert-dialog";
import type { FileLock } from "@haptic/source-control";
import { useRegistryState, useSourceControl } from "../context/document-context";
import { ForceUnlockDialog } from "../components/source-control-force-unlock-dialog";
import { groupChanges, registryChangeLookup, type ChangeLookup } from "../lib/source-control-changes";
import { agoLabel } from "../lib/source-control-labels";
import {
  formatLockAge,
  type SourceControlService,
} from "../services/source-control-service";
import { ListedFileIcon, ListHeading, useAssetVisuals, type AssetVisualLookup } from "./source-control-list";

/** One lock, named as Changes names the asset; props are primitives and stable callbacks, so a refresh re-renders only rows that changed. */
const LockRow = memo(function LockRow({
  lock,
  name,
  folder,
  type,
  visualOf,
  age,
  pushed,
  pending,
  onRelease,
  onForceUnlock,
}: {
  lock: FileLock;
  name: string;
  folder: string;
  type: string | null;
  visualOf: AssetVisualLookup | undefined;
  /** Formatted by the panel on each render, so it ages while the row's lock is unchanged. */
  age: string;
  /** Own locks only, once a pushed check has run. */
  pushed: boolean | null;
  pending: boolean;
  onRelease: (id: string) => void;
  onForceUnlock: (lock: FileLock) => void;
}) {
  // An own lock of a branch the working copy moved off names that branch.
  const key = lock.branch ? `${lock.branch}:${lock.path}` : lock.path;
  return (
    <li
      className="flex min-h-[var(--chrome-row,28px)] items-center gap-2 px-2 py-1 text-sm"
      data-testid={`locks-row-${key}`}
      data-lock-ours={lock.ours ? "true" : "false"}
      title={lock.path}
    >
      <ListedFileIcon path={lock.path} type={type} {...(visualOf ? { visualOf } : {})} />
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-baseline gap-2">
          <SelectableText className="truncate">{name}</SelectableText>
          <span className="truncate text-xs text-muted-foreground">{folder}</span>
        </span>
        <span className="truncate text-xs text-muted-foreground">
          {lock.ownerName} · {age}{lock.branch ? ` · On ${lock.branch}` : ""}
        </span>
      </div>
      {pushed !== null ? (
        <Badge variant={pushed ? "success" : "warning"} data-testid={`locks-pushed-${key}`}>
          {pushed ? "Pushed" : "Not Pushed"}
        </Badge>
      ) : null}
      {lock.ours ? (
        <Button
          variant="outline"
          size="sm"
          data-testid={`locks-release-${key}`}
          disabled={pending}
          onClick={() => onRelease(lock.id)}
        >
          Release
        </Button>
      ) : (
        <Button
          variant="outline"
          size="sm"
          data-testid={`locks-force-unlock-${key}`}
          disabled={pending}
          onClick={() => onForceUnlock(lock)}
        >
          Force Unlock
        </Button>
      )}
    </li>
  );
});

function emptyLabel(sourceControl: SourceControlService): string {
  if (!sourceControl.active) return "Source Control Is Off.";
  if (sourceControl.signIn) return "Sign In to Use File Locking.";
  if (!sourceControl.enabled) return "Set Up Source Control in Project Settings.";
  const status = sourceControl.refreshState.status;
  if (status === "ready") return "No Locks.";
  if (status === "refreshing") return "Checking Locks…";
  if (status === "error") return "Lock Status Unavailable.";
  return "Refresh to Check Locks.";
}

const NO_ASSETS: ChangeLookup = () => null;

/**
 * The Locks window: this device's locks, then everyone else's, each named as
 * Changes names the asset, with its owner and age and **Release** or **Force
 * Unlock**. What releases several is offered while this device holds any.
 */
export function LocksPanelContents({
  sourceControl,
  lookup = NO_ASSETS,
  visualOf,
}: {
  sourceControl: SourceControlService;
  /** Names the assets the locks are on. */
  lookup?: ChangeLookup;
  visualOf?: AssetVisualLookup;
}) {
  const [confirmReleaseAll, setConfirmReleaseAll] = useState(false);
  const [confirmForceUnlock, setConfirmForceUnlock] = useState<FileLock | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const locks = sourceControl.locks;
  const heldCount = sourceControl.heldCount;
  const refresh = sourceControl.refreshState;
  const unsupported = sourceControl.lockingUnsupported;
  const canReleasePushed = sourceControl.canReleasePushed;
  const pushedCheck = sourceControl.pushedCheck;
  const actionError = error ?? sourceControl.operationError;
  const now = Date.now();
  const groups = [
    { title: "Your Locks", locks: locks.filter((lock) => lock.ours) },
    { title: "Locked by Others", locks: locks.filter((lock) => !lock.ours) },
  ].filter((group) => group.locks.length > 0);
  const ownPaths = locks.filter((lock) => lock.ours).map((lock) => lock.path).sort().join("\n");
  // Only what the action releases: a document with unsaved edits keeps its lock.
  const pushedCount = canReleasePushed && pushedCheck.status === "ready"
    ? locks.filter((lock) => lock.ours && pushedCheck.pushed.has(lock.path) && !sourceControl.hasUnsavedEdits(lock.path)).length
    : 0;

  // One remote tree read whenever the set of our locks changes, not on every poll.
  useEffect(() => {
    if (canReleasePushed) void sourceControl.checkPushed();
  }, [canReleasePushed, ownPaths, sourceControl]);

  const run = useCallback(async (action: () => Promise<unknown>) => {
    setPending(true);
    setError(null);
    try {
      await action();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setPending(false);
    }
  }, []);
  const release = useCallback((id: string) => void run(() => sourceControl.release(id)), [run, sourceControl]);
  const forceUnlock = useCallback((lock: FileLock) => setConfirmForceUnlock(lock), []);

  if (unsupported) {
    return (
      <PanelFrame data-testid="locks-panel">
        <p className="p-2 text-sm text-muted-foreground" data-testid="locks-unsupported">
          This Host Does Not Support File Locking.
        </p>
      </PanelFrame>
    );
  }

  return (
    <PanelFrame data-testid="locks-panel">
      <div className="flex h-full min-h-0 flex-col">
        <div className="flex shrink-0 flex-col gap-1.5 p-2">
          <div className="flex items-center gap-2">
            <p role="status" className="min-w-0 flex-1 truncate text-xs text-muted-foreground" data-testid="locks-status">
              {refresh.status === "refreshing" ? "Checking locks…" : refresh.lastSuccessAt ? `Checked ${agoLabel(refresh.lastSuccessAt, now)}.` : "Not checked yet."}
            </p>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Refresh"
              title="Refresh"
              data-testid="locks-refresh"
              disabled={!sourceControl.enabled || refresh.status === "refreshing"}
              onClick={() => {
                sourceControl.requestRefresh();
                if (canReleasePushed) void sourceControl.checkPushed();
              }}
            >
              <RefreshCwIcon />
            </Button>
          </div>
          {heldCount > 0 ? (
            <div className="flex flex-wrap gap-1">
              {canReleasePushed ? (
                <Button
                  variant="outline"
                  size="sm"
                  data-testid="locks-release-pushed"
                  disabled={pending || pushedCheck.status === "checking" || pushedCount === 0}
                  onClick={() => void run(() => sourceControl.releasePushedMine())}
                >
                  <LockOpenIcon data-icon="inline-start" />
                  Release Pushed Locks ({pushedCount})
                </Button>
              ) : null}
              <Button
                variant="outline"
                size="sm"
                data-testid="locks-release-all"
                disabled={pending}
                onClick={() => setConfirmReleaseAll(true)}
              >
                <LockOpenIcon data-icon="inline-start" />
                Release All My Locks ({heldCount})
              </Button>
            </div>
          ) : null}
        </div>
        {refresh.error ? (
          <Alert variant="destructive" className="mx-2 mb-2 w-auto shrink-0">
            <AlertTitle>Could Not Refresh Locks</AlertTitle>
            <AlertDescription>
              {refresh.error} {refresh.lastSuccessAt ? "Showing the last known locks. Refresh to try again." : "Lock status is unavailable. Check Source Control in Engine Settings, then refresh."}
            </AlertDescription>
          </Alert>
        ) : null}
        {pushedCheck.error ? (
          <Alert variant="destructive" className="mx-2 mb-2 w-auto shrink-0" data-testid="locks-pushed-error">
            <AlertTitle>Could Not Check Pushed Files</AlertTitle>
            <AlertDescription>{pushedCheck.error}</AlertDescription>
          </Alert>
        ) : null}
        {actionError ? <Alert variant="destructive" className="mx-2 mb-2 w-auto shrink-0"><AlertTitle>Lock Action Failed</AlertTitle><AlertDescription>{actionError}</AlertDescription></Alert> : null}
        <ScrollArea className="min-h-0 flex-1">
          {/* One block, so a short list keeps to the top. */}
          <div>
            {locks.length === 0 ? <p className="px-2 text-sm text-muted-foreground">{emptyLabel(sourceControl)}</p> : null}
            {groups.map((group) => (
              <section key={group.title} aria-label={group.title} className="pb-2">
                <ListHeading count={group.locks.length}><h3>{group.title}</h3></ListHeading>
                <ul className="flex flex-col">
                  {group.locks.map((lock) => {
                    const asset = groupChanges([{ path: lock.path, kind: "modified" }], lookup).rows[0];
                    return (
                      <LockRow
                        key={lock.id}
                        lock={lock}
                        name={asset?.name ?? lock.path}
                        folder={asset?.folder ?? ""}
                        type={asset?.type ?? null}
                      visualOf={visualOf}
                        age={formatLockAge(lock.lockedAt, now)}
                        pushed={lock.ours && canReleasePushed && pushedCheck.status === "ready" ? pushedCheck.pushed.has(lock.path) : null}
                        pending={pending}
                        onRelease={release}
                        onForceUnlock={forceUnlock}
                      />
                    );
                  })}
                </ul>
              </section>
            ))}
          </div>
        </ScrollArea>
      </div>
      <AlertDialog open={confirmReleaseAll} onOpenChange={setConfirmReleaseAll}>
        <AlertDialogContent data-testid="locks-release-all-confirm">
          <AlertDialogHeader>
            <AlertDialogTitle>Release All My Locks</AlertDialogTitle>
            <AlertDialogDescription>
              Unpushed work becomes editable by others.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="locks-release-all-cancel">Cancel</AlertDialogCancel>
            <AlertDialogAction
              data-testid="locks-release-all-confirm-action"
              onClick={() => {
                void run(() => sourceControl.releaseAllMine());
                setConfirmReleaseAll(false);
              }}
            >
              Release All My Locks
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <ForceUnlockDialog
        lock={confirmForceUnlock}
        onCancel={() => setConfirmForceUnlock(null)}
        onConfirm={(lock) => {
          setConfirmForceUnlock(null);
          void run(() => sourceControl.forceUnlock(lock.id));
        }}
      />
    </PanelFrame>
  );
}

export function LocksPanel(_props: IDockviewPanelProps) {
  void _props;
  const { sourceControl } = useSourceControl();
  const { assetRegistry } = useRegistryState();
  const lookup = useMemo(() => registryChangeLookup(assetRegistry), [assetRegistry]);
  const visualOf = useAssetVisuals();
  return <LocksPanelContents sourceControl={sourceControl} lookup={lookup} visualOf={visualOf} />;
}
