import type { IDockviewPanelProps } from "dockview-react";
import { memo, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Columns2Icon, CopyIcon, HistoryIcon, Undo2Icon } from "lucide-react";
import type { CommitInfo, FileChange } from "@haptic/source-control";
import {
  PanelFrame,
  SelectableText,
  WindowedList,
  useListRowHeight,
} from "@haptic/editor-kit";
import { Button } from "@haptic/ui/components/button";
import { ScrollArea } from "@haptic/ui/components/scroll-area";
import { ToggleGroup, ToggleGroupItem } from "@haptic/ui/components/toggle-group";
import { cn } from "@haptic/ui/lib/utils";
import { useIntegratedSync, useIntegratedSyncState, useRegistryState } from "../context/document-context";
import { useSourceControlActions } from "../components/source-control-actions";
import { IconActionButton } from "../components/icon-action-button";
import { StatusMarker } from "../components/source-control-markers";
import { groupChanges, hasVersionHistory, registryChangeLookup, type ChangeLookup, type ChangeRow } from "../lib/source-control-changes";
import { agoLabel, branchLabel } from "../lib/source-control-labels";
import { shortId, WORKING_COPY } from "../services/source-control-diff";
import { ListedFileIcon, ListHeading, useAssetVisuals } from "./source-control-list";

/** Two lines (the subject, then author and time) at the compact density. */
const HISTORY_ROW_HEIGHT = 40;
const WORKING = "working";

type Scope = "asset" | "all";

function subjectOf(commit: CommitInfo): string {
  return commit.message.split("\n")[0]!.trim();
}

/** A path as the Changes window names it: an asset by its registry name, any other file by its own; null for a blob. */
function describe(path: string, lookup: ChangeLookup): ChangeRow | null {
  return groupChanges([{ path, kind: "modified" }], lookup).rows[0] ?? null;
}

/** One commit (or the uncommitted changes) on the history's line; primitive props, so another page or selection re-renders only rows that change. */
const HistoryRow = memo(function HistoryRow({ id, subject, detail, hash, first, last, selected, onSelect }: {
  id: string;
  subject: string;
  detail: string;
  hash: string | null;
  /** The line starts at this row's mark, or ends at it. */
  first: boolean;
  last: boolean;
  selected: boolean;
  onSelect: (id: string) => void;
}) {
  return (
    <Button
      variant="ghost"
      className={cn("h-full w-full justify-start gap-2 rounded-md px-2 font-normal", selected && "bg-accent")}
      aria-pressed={selected}
      data-testid={`history-row-${id}`}
      onClick={() => onSelect(id)}
    >
      <span className="relative flex w-2.5 shrink-0 items-center self-stretch" aria-hidden="true">
        <span className={cn("absolute left-1/2 w-px -translate-x-1/2 bg-input", first ? "top-1/2" : "top-0", last ? "bottom-1/2" : "bottom-0")} />
        <span className={cn("relative size-2.5 rounded-full border-2 bg-sidebar", id === WORKING ? "border-(--warning)" : selected ? "border-foreground" : "border-muted-foreground")} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col items-start">
        <span className="w-full truncate text-left text-sm">{subject}</span>
        <span className="w-full truncate text-left text-xs text-muted-foreground">{detail}</span>
      </span>
      {hash ? <span className="shrink-0 font-mono text-xs text-muted-foreground">{hash}</span> : null}
    </Button>
  );
});

/** The files of the selected commit (or the uncommitted changes), windowed: a first commit lists the whole project. Each opens its diff, when there is a version to compare it with. */
function AssetList({ label, rows, onOpen }: { label: string; rows: readonly ChangeRow[]; onOpen: ((row: ChangeRow) => void) | null }) {
  const visualOf = useAssetVisuals();
  const rowHeight = useListRowHeight();
  return (
    <div role="list" aria-label={label} data-testid="history-assets">
      <WindowedList itemCount={rows.length} rowHeight={rowHeight}>
        {(index) => {
          const row = rows[index]!;
          return (
            <div role="listitem" className="h-full">
              <Button variant="ghost" size="sm" className="h-full w-full justify-start gap-2 px-2 font-normal" disabled={!onOpen} data-testid={`history-asset-${row.id}`} onClick={() => onOpen?.(row)}>
                <ListedFileIcon path={row.id} type={row.type} visualOf={visualOf} />
                <span className="truncate">{row.name}</span>
                <span className="min-w-0 flex-1 truncate text-left text-xs text-muted-foreground">{row.folder}</span>
                <StatusMarker status={row.kind} />
              </Button>
            </div>
          );
        }}
      </WindowedList>
    </div>
  );
}

/** The selected commit: its message, author, time and id, the actions on the History asset, and the assets it changed. */
function CommitDetails({ commit, asset, lookup, now }: { commit: CommitInfo; asset: ChangeRow | null; lookup: ChangeLookup; now: number }) {
  const sync = useIntegratedSync();
  const { openDiff, requestRevert } = useSourceControlActions();
  const [changes, setChanges] = useState<{ id: string; files: readonly FileChange[] | null; error: string | null } | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    sync.commitChanges(commit.id).then((files) => {
      if (alive) setChanges({ id: commit.id, files, error: null });
    }, (error: unknown) => {
      if (alive) setChanges({ id: commit.id, files: null, error: error instanceof Error ? error.message : String(error) });
    });
    return () => {
      alive = false;
    };
  }, [commit.id, sync]);

  const current = changes?.id === commit.id ? changes : null;
  const rows = useMemo(() => (current?.files ? groupChanges(current.files, lookup).rows : []), [current, lookup]);
  const body = commit.message.split("\n").slice(1).join("\n").trim();
  const parent = commit.parents[0] ?? null;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(commit.id);
      setCopied(commit.id);
    } catch {
      setCopied(null);
    }
  };

  return (
    <div className="flex flex-col gap-2 py-2" data-testid="history-details">
      <div className="flex flex-col gap-1 px-2">
        <SelectableText className="text-sm font-semibold">{subjectOf(commit)}</SelectableText>
        {body ? <SelectableText className="whitespace-pre-wrap text-xs text-muted-foreground">{body}</SelectableText> : null}
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span className="truncate" title={new Date(commit.timestamp * 1000).toLocaleString()}>
            {commit.author.name}, {agoLabel(commit.timestamp * 1000, now)}
          </span>
          <SelectableText className="font-mono">{shortId(commit.id)}</SelectableText>
          <IconActionButton label={copied === commit.id ? "Copied" : "Copy Commit Id"} size="icon-xs" variant="ghost" data-testid="history-copy-id" onClick={() => void copy()}>
            <CopyIcon />
          </IconActionButton>
        </div>
      </div>
      {asset ? (
        <div className="flex flex-wrap gap-1 px-2 *:flex-1">
          <Button
            variant="outline"
            size="sm"
            data-testid="history-compare"
            onClick={() => openDiff({ path: asset.id, name: asset.name, type: asset.type, base: { kind: "commit", id: commit.id }, compare: WORKING_COPY })}
          >
            <Columns2Icon data-icon="inline-start" />
            Compare With Working Copy
          </Button>
          <Button
            variant="outline"
            size="sm"
            data-testid="history-revert"
            onClick={() => requestRevert({ path: asset.id, name: asset.name, ref: { kind: "commit", id: commit.id } })}
          >
            <Undo2Icon data-icon="inline-start" />
            Revert to This Version
          </Button>
        </div>
      ) : null}
      <section className="flex flex-col" aria-label="Assets in This Commit">
        <ListHeading {...(current?.files ? { count: rows.length } : {})}><h3>Assets in This Commit</h3></ListHeading>
        {!current ? <p className="px-2 py-1 text-sm text-muted-foreground">Reading Changes…</p> : null}
        {current?.error ? <p className="px-2 py-1 text-sm text-destructive">{current.error}</p> : null}
        {current && !current.error && current.files === null ? (
          <p className="px-2 py-1 text-sm text-muted-foreground" data-testid="history-assets-shallow">Load Older History to see what this commit changed.</p>
        ) : null}
        {current?.files && rows.length === 0 ? <p className="px-2 py-1 text-sm text-muted-foreground">No Asset Changes.</p> : null}
        {rows.length > 0 ? (
          <AssetList
            label="Assets in This Commit"
            rows={rows}
            // What the commit did to it: its parent's version against the commit's (a first commit has none).
            onOpen={parent ? (open) => openDiff({ path: open.id, name: open.name, type: open.type, base: { kind: "commit", id: parent }, compare: { kind: "commit", id: commit.id } }) : null}
          />
        ) : null}
      </section>
    </div>
  );
}

/** The uncommitted changes (of the History asset, or all): each opens its diff against HEAD. */
function WorkingDetails({ rows }: { rows: readonly ChangeRow[] }) {
  const { openDiff } = useSourceControlActions();
  return (
    <div className="flex flex-col py-2" data-testid="history-details">
      <section className="flex flex-col" aria-label="Uncommitted Changes">
        <ListHeading count={rows.length}><h3>Uncommitted Changes</h3></ListHeading>
        <AssetList label="Uncommitted Changes" rows={rows} onOpen={(open) => openDiff({ path: open.id, name: open.name, type: open.type })} />
      </section>
    </div>
  );
}

/**
 * The Source Control tab's History window (Integrated mode): the commits of
 * the History asset (**This Asset**, the asset a diff or **Open History**
 * last showed) or of the branch (**All Assets**), newest first, uncommitted
 * changes first. Pages of `HISTORY_PAGE` commits come from the log (windowed
 * rows) through the list the Diff's version pickers share
 * (`CommitHistory`); **Load Older History** reads the next page, downloading
 * older history at the end of a shallow clone. The selected commit shows its
 * message, author, time and id, **Compare With Working Copy** and **Revert
 * To This Version** for the History asset, and the assets it changed.
 */
export function HistoryPanelContents() {
  const sync = useIntegratedSync();
  const snapshot = useIntegratedSyncState();
  const { historyPath } = useSourceControlActions();
  const { assetRegistry } = useRegistryState();
  const [scope, setScope] = useState<Scope>("asset");
  const [selected, setSelected] = useState<string | null>(null);
  const rowHeight = Math.max(useListRowHeight(), HISTORY_ROW_HEIGHT);
  const visualOf = useAssetVisuals();
  const lookup = useMemo(() => registryChangeLookup(assetRegistry), [assetRegistry]);
  // Compare and Revert act on an asset's `.hasset` or on Project Settings, never on a folder marker.
  const asset = useMemo(() => (historyPath && hasVersionHistory(historyPath) ? describe(historyPath, lookup) : null), [historyPath, lookup]);
  const path = scope === "asset" && asset ? historyPath : null;
  const { active, branch, head } = snapshot;
  // The list the Diff's version pickers share; a commit, pull or switch moves the branch or its commit, and it is read again.
  const history = sync.commitHistory;
  const list = useSyncExternalStore(history.subscribe, () => history.list(path));

  // Also once the list is gone: other assets' reads may have pushed it out of the few kept.
  const missing = list === null;
  useEffect(() => {
    if (active && missing) history.load(path);
  }, [active, branch, head, history, missing, path]);

  const pages = list?.ready ? list : null;
  const working = useMemo(() => (path ? snapshot.rows.filter((row) => row.id === path) : snapshot.rows), [path, snapshot.rows]);
  const ids = useMemo(() => [...(working.length > 0 ? [WORKING] : []), ...(pages?.commits.map((commit) => commit.id) ?? [])], [pages, working.length]);
  // The choice stays while its row is listed; otherwise the first row is shown.
  const shown = selected !== null && ids.includes(selected) ? selected : ids[0] ?? null;
  const commit = shown && shown !== WORKING ? pages?.commits.find((entry) => entry.id === shown) ?? null : null;
  const now = Date.now();

  if (!active) {
    return (
      <PanelFrame data-testid="history-panel">
        <p className="p-2 text-sm text-muted-foreground">{snapshot.blocked ? "Source control is not running in this folder." : "Opening the Repository…"}</p>
      </PanelFrame>
    );
  }

  return (
    <PanelFrame data-testid="history-panel">
      <div className="@container/history flex h-full min-h-0 flex-col">
        {/* The narrow column puts the choice under the name, which would otherwise be cut to a few letters. */}
        <div className="flex shrink-0 flex-col gap-1.5 border-b border-border p-2 @md/history:flex-row @md/history:items-center">
          <div className="flex min-h-[var(--chrome-row,28px)] min-w-0 flex-1 items-center gap-2">
            {scope === "asset" && asset ? <ListedFileIcon path={asset.id} type={asset.type} visualOf={visualOf} /> : <HistoryIcon className="size-4 shrink-0" aria-hidden="true" />}
            <span className="truncate text-sm font-semibold" data-testid="history-title">{scope === "asset" && asset ? asset.name : "All Assets"}</span>
            <span className="shrink-0 text-xs text-muted-foreground">{branch ? `on ${branch}` : branchLabel(branch)}</span>
          </div>
          <ToggleGroup
            variant="outline"
            size="sm"
            spacing={0}
            className="w-full shrink-0 *:flex-1 @md/history:w-auto"
            aria-label="Show"
            value={[asset ? scope : "all"]}
            onValueChange={(value) => {
              if (value[0]) setScope(value[0] as Scope);
            }}
          >
            <ToggleGroupItem value="asset" disabled={!asset} data-testid="history-scope-asset">This Asset</ToggleGroupItem>
            <ToggleGroupItem value="all" data-testid="history-scope-all">All Assets</ToggleGroupItem>
          </ToggleGroup>
        </div>
        {/* Side by side where the window is wide; the details under the list where it is narrow. */}
        <div className="flex min-h-0 flex-1">
          <div className="flex min-h-0 flex-1 flex-col @2xl/history:flex-row">
            <div className="flex min-h-[calc(4*var(--chrome-row,28px))] flex-1 flex-col border-border @2xl/history:max-w-[50%] @2xl/history:border-r">
              <ScrollArea className="min-h-0 flex-1">
                <div className="p-1">
                  {!pages ? <p className="p-1 text-sm text-muted-foreground">Reading History…</p> : null}
                  {pages && ids.length === 0 && !pages.error ? <p className="p-1 text-sm text-muted-foreground" data-testid="history-empty">No Commits Yet.</p> : null}
                  {ids.length > 0 ? (
                    <div role="list" aria-label="History" data-testid="history-list">
                      <WindowedList itemCount={ids.length} rowHeight={rowHeight}>
                        {(index) => {
                          const id = ids[index]!;
                          const first = index === 0;
                          const last = index === ids.length - 1 && !pages?.hasMore;
                          if (id === WORKING) {
                            return <HistoryRow id={WORKING} subject="Uncommitted Changes" detail="Working Copy" hash={null} first={first} last={last} selected={shown === WORKING} onSelect={setSelected} />;
                          }
                          const entry = pages!.commits[working.length > 0 ? index - 1 : index]!;
                          return (
                            <HistoryRow
                              id={entry.id}
                              subject={subjectOf(entry)}
                              detail={`${entry.author.name}, ${agoLabel(entry.timestamp * 1000, now)}`}
                              hash={shortId(entry.id)}
                              first={first}
                              last={last}
                              selected={shown === entry.id}
                              onSelect={setSelected}
                            />
                          );
                        }}
                      </WindowedList>
                    </div>
                  ) : null}
                </div>
              </ScrollArea>
              {pages?.error ? <p role="alert" className="shrink-0 px-2 py-1 text-xs text-destructive" data-testid="history-error">{pages.error}</p> : null}
              {pages?.hasMore ? (
                <div className="flex shrink-0 items-center gap-2 border-t border-border p-2">
                  <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                    {pages.shallow ? "Older history is not downloaded yet." : null}
                  </span>
                  <Button variant="outline" size="sm" disabled={pages.loadingOlder} data-testid="history-load-older" onClick={() => void history.loadOlder(path)}>
                    Load Older History
                  </Button>
                </div>
              ) : null}
            </div>
            <ScrollArea className="min-h-0 flex-1 border-t border-border @2xl/history:border-t-0">
              {shown === WORKING ? <WorkingDetails rows={working} /> : null}
              {/* Compare and Revert act on the asset the window names, so only This Asset offers them. */}
              {commit ? <CommitDetails commit={commit} asset={scope === "asset" ? asset : null} lookup={lookup} now={now} /> : null}
            </ScrollArea>
          </div>
        </div>
      </div>
    </PanelFrame>
  );
}

export function HistoryPanel(_props: IDockviewPanelProps) {
  void _props;
  return <HistoryPanelContents />;
}
