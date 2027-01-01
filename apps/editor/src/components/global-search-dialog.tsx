import {
  useDeferredValue,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { Loader2Icon, SearchIcon } from "lucide-react";
import type { SearchEntry } from "@haptic/assets";
import { Button } from "@haptic/ui/components/button";
import { Badge } from "@haptic/ui/components/badge";
import { Kbd } from "@haptic/ui/components/kbd";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@haptic/ui/components/dialog";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@haptic/ui/components/empty";
import { SearchInput, classListLabels, classTooltip, TypeVisualIcon, stopPlainKeyPropagation, useTouchUi } from "@haptic/editor-kit";
import { Separator } from "@haptic/ui/components/separator";
import { folderPathLabel } from "../lib/content-browser-tree";
import { useProjectSearch } from "../context/project-search-context";
import { DocumentOpenErrorDialog } from "./document-open-error-dialog";
import {
  groupSearchEntries,
  visualForSearchEntry,
} from "../lib/search-navigation";

export function GlobalSearchDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const {
    query,
    openSearchResult,
    searchStatus,
    beginSearchRebuild,
    cancelSearchRebuild,
  } = useProjectSearch();
  const [needle, setNeedle] = useState("");
  const [activeId, setActiveId] = useState<string | null>(null);
  /** Why the chosen result's asset could not be opened. */
  const [openError, setOpenError] = useState<string | null>(null);
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  // The field focuses itself as it mounts, before the dialog notes what had focus: noted here, for its close.
  const [opener, setOpener] = useState<Element | null>(null);
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setOpener(document.activeElement);
  }
  /** A chosen result takes the user to its document, not back to what opened the search. */
  const openedResultRef = useRef(false);
  const activeResultRef = useRef<HTMLButtonElement>(null);
  const pending = searchStatus === "pending";
  const touchUi = useTouchUi();

  useEffect(() => {
    if (open) {
      openedResultRef.current = false;
      beginSearchRebuild();
      return;
    }
    cancelSearchRebuild();
    setNeedle("");
    setActiveId(null);
  }, [beginSearchRebuild, cancelSearchRebuild, open]);

  // The field updates at once; the result list follows at low priority.
  const shownNeedle = useDeferredValue(needle);
  const grouped = useMemo(
    () => groupSearchEntries(query(shownNeedle)),
    [shownNeedle, query],
  );
  const hasQuery = shownNeedle.trim().length > 0;
  const hasHits = grouped.length > 0;
  const entries = useMemo(
    () => grouped.flatMap((group) => group.entries),
    [grouped],
  );
  /** The label and tooltip of each Class that shares its name with another result: its folder follows the name. */
  const sharedNames = useMemo(() => {
    const classes = entries.flatMap(({ id, label: name, target }) => target.kind === "class" && target.path ? [{ id, name, classId: target.classId, path: folderPathLabel(target.path) }] : []);
    const labels = classListLabels(classes);
    return new Map(classes.flatMap(({ id, name, classId }, index) => {
      const label = labels[index]!;
      return label === name ? [] : [[id, { label, tooltip: classTooltip(name, classId, label) }] as const];
    }));
  }, [entries]);
  const activeIn = (list: readonly SearchEntry[], text: string) =>
    pending || !text.trim()
      ? undefined
      : (list.find((entry) => entry.id === activeId) ?? list[0]);
  const activeEntry = activeIn(entries, shownNeedle);
  const openResult = (entry: SearchEntry) => {
    // A built-in class is listed for reference: it has no asset to open.
    if (entry.target.kind === "class" && !entry.target.path) return;
    // A Scene that fails to load says so in its own dialog; any other asset's failure is said here.
    openSearchResult(entry).catch((error: unknown) => {
      // Closed, or its asset deleted, while it loaded.
      if ((error as { name?: unknown } | null)?.name === "AbortError") return;
      console.error("[editor] failed to open a search result", error);
      setOpenError(error instanceof Error ? error.message : String(error));
    });
    openedResultRef.current = true;
    onOpenChange(false);
  };
  const optionId = (id: string) => `${listId}-${encodeURIComponent(id)}`;

  useEffect(() => {
    activeResultRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [activeEntry?.id]);

  return (
    <>
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        initialFocus={inputRef}
        finalFocus={() => !openedResultRef.current && opener instanceof HTMLElement ? opener : false}
        className="h-[min(90svh,52rem)] w-full sm:max-w-2xl"
        bodyClassName="flex flex-col gap-0 overflow-hidden p-0"
        data-testid="global-search-dialog"
      >
        <DialogHeader className="min-h-[calc(var(--touch-control)+0.5rem)] shrink-0 px-4 pt-3 pb-1 pr-(--dialog-close-inset)">
          <DialogTitle>Search Project</DialogTitle>
          <DialogDescription>
            Find assets, actors, components, functions, variables, graph nodes and classes.
          </DialogDescription>
        </DialogHeader>
        <div className="shrink-0 border-b px-4 pt-1 pb-3">
          <SearchInput
            ref={inputRef}
            autoFocus
            className="min-h-[var(--touch-control)]"
            aria-label="Search Project"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={!pending && hasHits}
            aria-controls={!pending && hasHits ? listId : undefined}
            aria-activedescendant={
              activeEntry ? optionId(activeEntry.id) : undefined
            }
            placeholder="Search assets, actors, nodes…"
            value={needle}
            onChange={(value) => {
              setNeedle(value);
              setActiveId(null);
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape") return;
              stopPlainKeyPropagation(event);
              if (event.nativeEvent.isComposing || pending) return;
              const arrow =
                event.key === "ArrowDown" || event.key === "ArrowUp";
              if (!arrow && event.key !== "Enter") return;
              // Act on what was typed, even before the list has caught up.
              const current =
                needle === shownNeedle
                  ? entries
                  : groupSearchEntries(query(needle)).flatMap(
                      (group) => group.entries,
                    );
              const active = activeIn(current, needle);
              if (!active) return;
              event.preventDefault();
              if (arrow) {
                const index = current.findIndex(
                  (entry) => entry.id === active.id,
                );
                const next = Math.max(
                  0,
                  Math.min(
                    current.length - 1,
                    index + (event.key === "ArrowDown" ? 1 : -1),
                  ),
                );
                setActiveId(current[next]!.id);
              } else {
                openResult(active);
              }
            }}
            data-testid="global-search-query"
          />
        </div>
        <div
          className="min-h-0 flex-1 overflow-y-auto"
          data-testid="global-search-results"
        >
          {pending ? (
            <Empty
              className="border-0 py-8"
              data-testid="global-search-pending"
            >
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Loader2Icon className="animate-spin" />
                </EmptyMedia>
                <EmptyTitle>Indexing Project</EmptyTitle>
                <EmptyDescription>
                  Results appear in a moment.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : !hasQuery ? (
            <Empty className="border-0 py-8" data-testid="global-search-empty">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <SearchIcon />
                </EmptyMedia>
                <EmptyTitle>Type to Search</EmptyTitle>
                <EmptyDescription>
                  Names, class ids and short text settings.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : !hasHits ? (
            <Empty
              className="border-0 py-8"
              data-testid="global-search-no-matches"
            >
              <EmptyHeader>
                <EmptyTitle>No Matches</EmptyTitle>
                <EmptyDescription>
                  No asset, actor, component, function, variable, graph node or class matches “{shownNeedle.trim()}”.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <div
              id={listId}
              role="listbox"
              aria-label="Search Results"
              className="flex flex-col gap-3 p-2"
            >
              {grouped.map((group, index) => (
                <div
                  key={group.kind}
                  role="group"
                  aria-label={group.label}
                  className="flex flex-col gap-1"
                  data-testid={`global-search-group-${group.kind}`}
                >
                  {index > 0 ? <Separator /> : null}
                  <p className="px-1 text-xs font-medium text-muted-foreground">
                    {group.label}
                  </p>
                  {group.entries.map((entry) => (
                    <Button
                      key={entry.id}
                      id={optionId(entry.id)}
                      ref={
                        entry.id === activeEntry?.id
                          ? activeResultRef
                          : undefined
                      }
                      role="option"
                      aria-selected={entry.id === activeEntry?.id}
                      aria-disabled={entry.target.kind === "class" && !entry.target.path ? true : undefined}
                      tabIndex={-1}
                      variant="ghost"
                      className="global-search-result min-h-[var(--touch-control)] w-full justify-between gap-2 text-left"
                      onClick={() => {
                        openResult(entry);
                      }}
                      title={entry.tooltip ?? sharedNames.get(entry.id)?.tooltip}
                      data-testid={`global-search-item-${entry.id}`}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <TypeVisualIcon visual={visualForSearchEntry(entry)} />
                        <span className="flex min-w-0 flex-col">
                          <span className="truncate">{sharedNames.get(entry.id)?.label ?? entry.label}</span>
                          {entry.description ? (
                            <span className="truncate text-xs text-muted-foreground">
                              {entry.description}
                            </span>
                          ) : null}
                        </span>
                      </span>
                      <Badge variant="outline">{group.label}</Badge>
                    </Button>
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="flex shrink-0 items-center justify-between gap-2 border-t bg-panel-header px-4 py-2 text-xs text-muted-foreground">
          <span aria-live="polite">
            {pending ? "Indexing…" : hasQuery && entries.length === 1 ? "1 Result" : `${hasQuery ? entries.length : 0} Results`}
          </span>
          {touchUi ? null : (
            <span className="flex items-center gap-3">
              <span className="flex items-center gap-1">
                <Kbd>↑</Kbd>
                <Kbd>↓</Kbd>
                Navigate
              </span>
              <span className="flex items-center gap-1">
                <Kbd>Enter</Kbd>
                Open
              </span>
              <span className="flex items-center gap-1">
                <Kbd>Esc</Kbd>
                Close
              </span>
            </span>
          )}
        </div>
      </DialogContent>
    </Dialog>
    <DocumentOpenErrorDialog
      error={openError}
      onClose={() => setOpenError(null)}
      testId="global-search-open-error"
      dismissTestId="global-search-open-error-dismiss"
    />
    </>
  );
}
