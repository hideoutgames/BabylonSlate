import {
  Fragment,
  memo,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { PinIcon, XIcon } from "lucide-react";
import {
  AssetThumbnail,
  CatalogSectionHeading,
  POPUP_PICKER_ATTRIBUTE,
  SearchInput,
  TypeVisualIcon,
  popupMenuFrame,
  stopPlainKeyPropagation,
  useCloseOnDocumentationOpened,
  usePopupOutsideDismiss,
  useSearchFocusOnOpen,
  useTouchUi,
  type ThumbnailVersions,
  type TypeVisual,
} from "@haptic/editor-kit";
import { GraphDropHint, type GraphDropHintState } from "@haptic/graph-ui";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@haptic/ui/components/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@haptic/ui/components/empty";
import { Kbd } from "@haptic/ui/components/kbd";
import { ToggleGroup, ToggleGroupItem } from "@haptic/ui/components/toggle-group";
import { cn } from "@haptic/ui/lib/utils";
import { useEditorSessionState } from "../context/editor-session-state-context";
import { arrowTarget, isArrowKey, type ArrowKey } from "../lib/arrow-target";
import {
  placeActorsForHost,
  uiElementForPlaceItem,
  visualForPlaceActor,
  type PlaceActorItem,
  type PlaceActorsPage,
  type PlaceActorsView,
} from "../lib/place-actors";
import {
  placeActorColumns,
  placeAssetDetail,
  placeAssetFolders,
  placeAssetTypes,
  searchPlaceActors,
} from "../lib/place-actors-catalog";
import { useRecentlyUsedIds } from "../lib/ui-palette-recents";
import { useDragOutGestures } from "../lib/use-drag-out-gestures";
import { useThumbnailUrls, type LoadThumbnail } from "../lib/use-thumbnail-urls";
import { usePhoneLayout } from "../shell/use-platform-layout";
import { CatalogNoMatches } from "./catalog-no-matches";
import { IconActionButton } from "./icon-action-button";

/** Tall enough for every built-in entry of the host with a full Recently Used, so only a phone scrolls them. */
function popupSize(overlay: boolean, touch: boolean, phone: boolean): { width: number; height: number } {
  if (phone) return { width: 800, height: 640 };
  return { width: 800, height: (overlay ? 510 : 480) + (touch ? 50 : 0) };
}

const PAGE_LABELS: Record<PlaceActorsPage, string> = { elements: "Elements", actors: "Actors", project: "Project" };
const ALL_TYPES = "all";
/** How far an entry must be dragged to leave the popup; a shorter wobble places nothing. */
const DRAG_OUT_PX = 32;

/** An entry as listed: `key` tells a Recently Used one from the same entry in its group. */
interface Entry {
  key: string;
  item: PlaceActorItem;
}

export interface PlaceActorsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Places an entry at the view's center, or in `target`. The host closes the dialog unless `keepOpen`. */
  onPlace: (item: PlaceActorItem, options: { keepOpen: boolean }) => void;
  /** Places an entry where it was dragged to. The host closes the dialog unless `keepOpen`. */
  onDrop: (item: PlaceActorItem, clientX: number, clientY: number, options: { keepOpen: boolean }) => void;
  /** Whether an entry can be dropped at a point: the viewport. */
  canDropAt: (clientX: number, clientY: number) => boolean;
  projectItems: PlaceActorItem[];
  overlay?: boolean;
  /** The selected container a Scene Layer's entries go into, until the user turns it off. */
  target?: { name: string; visual: TypeVisual; onClear: () => void } | null;
  /** Viewport point the popup opens from; centered without one. */
  anchor?: { x: number; y: number } | null;
  loadThumbnail?: LoadThumbnail;
  thumbnailVersions?: ThumbnailVersions;
}

/**
 * Place Actors: a popup listing every built-in actor of a Scene, or every 2D element and actor of a Scene Layer, at
 * once in columns, with the project's assets on their own page. A press places an entry at the view's center; dragging
 * one out hides the popup and places it where it is dropped.
 */
export function PlaceActorsDialog({ open, onOpenChange, anchor, ...panel }: PlaceActorsDialogProps) {
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  // Each open starts a new panel, even while the last one still leaves.
  const [opens, setOpens] = useState(0);
  const [wasOpen, setWasOpen] = useState(false);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (open) setOpens(opens + 1);
  }
  const touch = useTouchUi();
  const phone = usePhoneLayout();
  usePopupOutsideDismiss(open, () => onOpenChange(false));
  const closedForDocumentation = useCloseOnDocumentationOpened(open, () => onOpenChange(false));
  const focusesSearch = useSearchFocusOnOpen();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-testid="place-actors-catalog"
        {...{ [POPUP_PICKER_ATTRIBUTE]: "" }}
        showCloseButton={false}
        overlayClassName="bg-transparent data-closed:animate-none"
        initialFocus={(interaction) => (focusesSearch(interaction) ? searchRef.current : listRef.current)}
        finalFocus={!closedForDocumentation}
        className={cn(
          "max-w-none translate-x-0 translate-y-0 rounded-lg sm:max-w-none data-closed:animate-none",
          dragging && "pointer-events-none opacity-0",
        )}
        bodyClassName="flex flex-col gap-0 overflow-hidden p-0"
        style={popupMenuFrame(anchor, popupSize(panel.overlay === true, touch, phone))}
      >
        <PlaceActorsPanel
          key={opens}
          {...panel}
          searchRef={searchRef}
          listRef={listRef}
          touch={touch}
          onDraggingChange={setDragging}
        />
      </DialogContent>
    </Dialog>
  );
}

function PlaceActorsPanel({
  onPlace,
  onDrop,
  canDropAt,
  projectItems,
  overlay = false,
  target = null,
  loadThumbnail,
  thumbnailVersions,
  searchRef,
  listRef,
  touch,
  onDraggingChange,
}: Omit<PlaceActorsDialogProps, "open" | "onOpenChange" | "anchor"> & {
  searchRef: RefObject<HTMLInputElement | null>;
  listRef: RefObject<HTMLDivElement | null>;
  touch: boolean;
  /** The popup steps aside while an entry is dragged, so the viewport under it is free. */
  onDraggingChange: (dragging: boolean) => void;
}) {
  // The page, type and Keep Open stay for the project session (memory only), apart for Scene Layers.
  const session = useEditorSessionState();
  const [view, setView] = useState<PlaceActorsView>(() =>
    session.loadPlaceActorsView(overlay) ?? { page: overlay ? "elements" : "actors", projectType: null, keepOpen: false });
  const change = (patch: Partial<PlaceActorsView>) => {
    const next = { ...view, ...patch };
    setView(next);
    session.savePlaceActorsView(overlay, next);
  };
  const [search, setSearch] = useState("");
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [hovered, setHovered] = useState<PlaceActorItem | null>(null);
  const [dropHint, setDropHint] = useState<GraphDropHintState | null>(null);
  const listId = useId();
  const searching = search.trim() !== "";

  const savedRecentIds = useRecentlyUsedIds(overlay ? "layerPlace" : "scenePlace");
  // As they were when the popup opened, so placing with Keep Open on never moves the rows under the pointer.
  const [recentIds] = useState(savedRecentIds);
  const builtIn = useMemo(() => placeActorsForHost({ overlay }), [overlay]);
  const items = useMemo(() => [...builtIn, ...projectItems], [builtIn, projectItems]);
  const pages: PlaceActorsPage[] = overlay ? ["elements", "actors", "project"] : ["actors", "project"];
  const firstPage = pages[0]!;
  const types = useMemo(() => placeAssetTypes(projectItems), [projectItems]);
  // A remembered type can disappear with its last asset.
  const projectType = types.some((entry) => entry.type === view.projectType) ? view.projectType : null;

  const columns = useMemo(() => {
    if (searching || view.page === "project") return [];
    const byId = new Map(items.map((item) => [item.id, item]));
    const recent = view.page === firstPage ? recentIds.flatMap((id) => byId.get(id) ?? []) : [];
    const listed = overlay && view.page === "actors" ? builtIn.filter((item) => !uiElementForPlaceItem(item)) : builtIn;
    return placeActorColumns(view.page, listed, recent);
  }, [builtIn, firstPage, items, overlay, recentIds, searching, view.page]);
  const folders = useMemo(
    () => (searching || view.page !== "project" ? [] : placeAssetFolders(projectItems, projectType)),
    [projectItems, projectType, searching, view.page],
  );
  const results = useMemo(() => searchPlaceActors(items, search), [items, search]);
  const entries = useMemo<Entry[]>(() => {
    if (searching) return results.map((item) => ({ key: item.id, item }));
    return [...columns.flat(), ...folders].flatMap((group) => group.items.map((item) => ({ key: entryKey(group.id, item), item })));
  }, [columns, folders, results, searching]);
  // While searching, the best match is ready for Enter.
  const active = entries.find((entry) => entry.key === activeKey) ?? (searching ? entries[0] : undefined);
  const thumbnails = useThumbnailUrls(
    useMemo(() => folders.flatMap((folder) => folder.items.flatMap((item) => (item.kind.type === "asset" ? [item.kind.guid] : []))), [folders]),
    loadThumbnail,
    thumbnailVersions,
    folders.length > 0,
  );

  const optionId = (key: string) => `${listId}-${key}`;
  const place = (item: PlaceActorItem) => onPlace(item, { keepOpen: view.keepOpen });
  const byKey = useMemo(() => new Map(entries.map((entry) => [entry.key, entry.item])), [entries]);
  const pressRef = useRef({ x: 0, y: 0, out: false });
  const gestures = useDragOutGestures(listRef, {
    dragEnabled: true,
    dragsAnyWay: () => listRef.current !== null && listRef.current.scrollHeight <= listRef.current.clientHeight,
    onDragMove: (key, clientX, clientY) => {
      const press = pressRef.current;
      press.out ||= Math.hypot(clientX - press.x, clientY - press.y) >= DRAG_OUT_PX;
      if (!press.out) return;
      onDraggingChange(true);
      setDropHint({ clientX, clientY, allowed: canDropAt(clientX, clientY), label: byKey.get(key)?.title });
    },
    onDrop: (key, clientX, clientY) => {
      const item = byKey.get(key);
      if (item && pressRef.current.out && canDropAt(clientX, clientY)) onDrop(item, clientX, clientY, { keepOpen: view.keepOpen });
    },
    onDragEnd: () => {
      setDropHint(null);
      onDraggingChange(false);
    },
  });

  const move = (key: ArrowKey) => {
    const boxes = entries.map((entry) => document.getElementById(optionId(entry.key))?.getBoundingClientRect() ?? new DOMRect());
    const next = entries[arrowTarget(boxes, active ? entries.indexOf(active) : -1, key)];
    if (!next) return;
    setActiveKey(next.key);
    document.getElementById(optionId(next.key))?.scrollIntoView?.({ block: "nearest" });
  };
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    // Escape closes the popup; Ctrl/Cmd chords such as Save All go on.
    if (event.key === "Escape" || event.nativeEvent.isComposing) return;
    stopPlainKeyPropagation(event);
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const inSearch = event.target === searchRef.current;
    const inList = listRef.current?.contains(event.target as Node) ?? false;
    if (!inSearch && !inList) return;
    // Left and Right move the caret while there is text to move it in.
    if (isArrowKey(event.key) && !(search && (event.key === "ArrowLeft" || event.key === "ArrowRight"))) {
      event.preventDefault();
      move(event.key);
    } else if (event.key === "Enter" && active) {
      event.preventDefault();
      place(active.item);
    } else if (inList && event.key.length === 1 && event.key !== " ") {
      // A hardware keyboard on a touch screen: typing goes to the search.
      searchRef.current?.focus();
    }
  };

  // Rows call the latest handlers through one stable object, so a hover or an arrow key renders only the rows it changes.
  const latest = useRef({ place, byKey, gestures });
  latest.current = { place, byKey, gestures };
  const handlers = useMemo<PlaceRowHandlers>(() => ({
    place: (key) => {
      const item = latest.current.byKey.get(key);
      if (item) latest.current.place(item);
    },
    press: (key, event) => {
      pressRef.current = { x: event.clientX, y: event.clientY, out: false };
      latest.current.gestures.pointerDown(key, event);
    },
    hover: (key, event) => {
      if (event.pointerType === "mouse") setHovered(latest.current.byKey.get(key) ?? null);
    },
  }), []);
  const optionProps = (key: string) => ({ id: optionId(key), rowKey: key, active: active?.key === key, handlers });
  const described = hovered ?? active?.item;
  const placed = touch ? "Tap" : "Click";
  const hint = target
    ? `${placed} to place in ${target.name}, or drag onto the layer.`
    : `${placed} to place at the center of the view, or drag into the viewport.`;

  let list;
  if (searching) {
    list = results.length === 0 ? (
      <CatalogNoMatches search={search} />
    ) : (
      <div role="group" aria-label="Search Results" className="flex flex-col">
        {results.map((item) => (
          <PlaceRow
            key={item.id}
            {...optionProps(item.id)}
            item={item}
            data-testid={`place-actors-item-${item.id}`}
            description={item.description}
            detail={item.kind.type === "asset" ? placeAssetDetail(item) : item.category}
          />
        ))}
      </div>
    );
  } else if (view.page === "project") {
    list = projectItems.length === 0 ? (
      <Empty className="py-12">
        <EmptyHeader>
          <EmptyTitle>Nothing to Place Yet</EmptyTitle>
          <EmptyDescription>
            {overlay
              ? "Scene Layer Actor Classes, Prefabs, Models and other assets you can place appear here."
              : "Actor Classes, Prefabs, Models and other assets you can place appear here."}
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    ) : (
      <div className="flex flex-col gap-3">
        {folders.map((folder) => {
          const name = folder.label.lastIndexOf("/") + 1;
          return (
            <section key={folder.id} role="group" aria-label={folder.label} data-testid={`place-actors-folder-${folder.id}`}>
              <CatalogSectionHeading className="px-2">
                {folder.label.slice(0, name)}
                <span className="text-foreground">{folder.label.slice(name)}</span>
              </CatalogSectionHeading>
              <div className="grid grid-cols-2 gap-x-2 @3xl:grid-cols-4">
                {folder.items.map((item) => (
                  <PlaceRow
                    key={item.id}
                    {...optionProps(entryKey(folder.id, item))}
                    item={item}
                    tile
                    thumbnailUrl={item.kind.type === "asset" ? thumbnails[item.kind.guid] : undefined}
                    data-testid={`place-actors-item-${item.id}`}
                  />
                ))}
              </div>
            </section>
          );
        })}
      </div>
    );
  } else {
    list = (
      // Four columns, each at least as wide as its longest title, or two flowing ones where those do not fit.
      <div className="columns-2 gap-x-2 @3xl:grid @3xl:grid-cols-[repeat(4,minmax(max-content,1fr))]">
        {columns.map((column) => (
          <div key={column[0]!.id} className="contents @3xl:flex @3xl:min-w-0 @3xl:flex-col @3xl:gap-3">
            {column.map((group) => (
              <section key={group.id} className="mb-3 break-inside-avoid @3xl:mb-0" role="group" aria-label={group.label} data-testid={`place-actors-section-${group.id}`}>
                <CatalogSectionHeading className="px-2">{group.label}</CatalogSectionHeading>
                {group.items.map((item) => {
                  const key = entryKey(group.id, item);
                  return (
                    <PlaceRow
                      key={key}
                      {...optionProps(key)}
                      item={item}
                      data-testid={`place-actors-${group.id === "recent" ? "recent" : "item"}-${item.id}`}
                    />
                  );
                })}
              </section>
            ))}
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col" onKeyDown={onKeyDown}>
      <DialogHeader className="min-h-0 shrink-0 flex-row items-center justify-start gap-1.5 px-3 pt-2 pb-2">
        <DialogTitle className="flex min-w-0 items-center gap-1.5 text-sm">
          {target ? (
            <>
              <span className="shrink-0">Place in</span>{" "}
              <span className="flex min-w-0 items-center gap-1.5 rounded-md bg-secondary px-1.5 py-1 leading-none">
                <TypeVisualIcon visual={target.visual} className="size-3.5" />
                <span className="truncate">{target.name}</span>
              </span>
            </>
          ) : "Place Actors"}
        </DialogTitle>
        {target ? (
          <IconActionButton label="Place on the Layer Instead" variant="ghost" size="icon-xs" className="text-muted-foreground"
            onClick={target.onClear} data-testid="place-actors-clear-target">
            <XIcon />
          </IconActionButton>
        ) : null}
        <ToggleGroup
          aria-label="Page"
          variant="outline"
          size="sm"
          spacing={0}
          className="ml-auto shrink-0"
          value={searching ? [] : [view.page]}
          onValueChange={(value) => {
            // Pressing the page a search started from goes back to it.
            const page = (value[0] as PlaceActorsPage | undefined) ?? view.page;
            setSearch("");
            setActiveKey(null);
            setHovered(null);
            change({ page });
            if (listRef.current) listRef.current.scrollTop = 0;
          }}
        >
          {pages.map((page) => (
            <ToggleGroupItem key={page} value={page} className="px-3" data-testid={`place-actors-page-${page}`}>
              {PAGE_LABELS[page]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <IconActionButton
          label="Keep Open"
          variant={view.keepOpen ? "secondary" : "ghost"}
          aria-pressed={view.keepOpen}
          className={cn("shrink-0", !view.keepOpen && "text-muted-foreground")}
          onClick={() => change({ keepOpen: !view.keepOpen })}
          data-testid="place-actors-keep-open"
        >
          <PinIcon className={view.keepOpen ? "fill-current" : undefined} />
        </IconActionButton>
      </DialogHeader>
      <div className="shrink-0 px-3 pb-2">
        <SearchInput
          ref={searchRef}
          role="combobox"
          aria-label="Search"
          aria-expanded
          aria-controls={listId}
          aria-activedescendant={active ? optionId(active.key) : undefined}
          value={search}
          onChange={(value) => {
            setSearch(value);
            setActiveKey(null);
            setHovered(null);
          }}
          placeholder={overlay ? "Search elements, actors and assets" : "Search actors and assets"}
          className="h-7"
          data-testid="place-actors-catalog-search"
        />
      </div>
      {!searching && view.page === "project" && types.length > 1 ? (
        <ToggleGroup
          aria-label="Asset Type"
          size="sm"
          spacing={1}
          // One scrolling line on a phone, else every type in view.
          className="w-full shrink-0 px-3 pb-2 max-md:overflow-x-auto md:flex-wrap"
          value={[projectType ?? ALL_TYPES]}
          onValueChange={(value) => change({ projectType: value[0] && value[0] !== ALL_TYPES ? String(value[0]) : null })}
          data-testid="place-actors-types"
        >
          {[{ type: ALL_TYPES, label: "All", count: projectItems.length }, ...types].map((entry) => (
            <ToggleGroupItem key={entry.type} value={entry.type} className="gap-1.5 text-xs aria-pressed:bg-secondary" data-testid={`place-actors-type-${entry.type}`}>
              {entry.label}
              <span className="text-muted-foreground tabular-nums">{entry.count}</span>
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      ) : null}
      <div
        ref={listRef}
        id={listId}
        role="listbox"
        aria-label={target ? `Place in ${target.name}` : "Place Actors"}
        tabIndex={-1}
        className="@container min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-y-contain px-1.5 pb-2 outline-none"
        onScroll={gestures.cancelPending}
        onPointerLeave={() => setHovered(null)}
        data-testid="place-actors-catalog-body"
      >
        {list}
      </div>
      <div className="flex h-7 shrink-0 items-center justify-between gap-3 border-t px-3 text-xs text-muted-foreground">
        <span className="min-w-0 truncate" data-testid="place-actors-description">
          {described ? described.description ?? placeAssetDetail(described) : hint}
        </span>
        {touch ? null : (
          <span className="flex shrink-0 items-center gap-1.5">
            <Kbd>Enter</Kbd>
            Place
            <Kbd>Esc</Kbd>
            Close
          </span>
        )}
      </div>
      {dropHint ? createPortal(<GraphDropHint hint={dropHint} testId="place-actors-drop-hint" />, document.body) : null}
    </div>
  );
}

const entryKey = (groupId: string, item: PlaceActorItem) => `${groupId}:${item.id}`;

/** What an entry is shown by. */
const labelOf = (item: PlaceActorItem) => item.label ?? item.title;

/** A 2D element's title steps back from the "2D" every one of them starts with; a phone's narrow columns wrap it. */
function PlaceTitle({ item }: { item: PlaceActorItem }) {
  const prefix = uiElementForPlaceItem(item) && item.title.startsWith("2D ") ? "2D " : "";
  return (
    <span className="min-w-0 truncate max-md:line-clamp-2 max-md:leading-4 max-md:whitespace-normal">
      {prefix ? <span className="text-muted-foreground">{prefix}</span> : null}
      {labelOf(item).slice(prefix.length)}
    </span>
  );
}

/** What an entry does on a press or a hover, by its key. */
interface PlaceRowHandlers {
  place: (key: string) => void;
  press: (key: string, event: ReactPointerEvent) => void;
  hover: (key: string, event: ReactPointerEvent) => void;
}

/**
 * One entry: its icon and title, and in search results what it is for and where it is listed. `tile`, for the
 * project's assets, has room for a thumbnail and a long name.
 */
const PlaceRow = memo(function PlaceRow({
  id,
  rowKey,
  item,
  active,
  description,
  detail,
  tile = false,
  thumbnailUrl,
  handlers,
  "data-testid": testId,
}: {
  id: string;
  rowKey: string;
  item: PlaceActorItem;
  active: boolean;
  description?: string;
  detail?: string;
  tile?: boolean;
  thumbnailUrl?: string;
  handlers: PlaceRowHandlers;
  "data-testid": string;
}) {
  const visual = visualForPlaceActor(item);
  return (
    <div
      id={id}
      role="option"
      aria-selected={active}
      className={cn(
        "flex min-w-0 cursor-pointer touch-pan-y items-center gap-2 rounded-md px-2 text-[13px] select-none",
        "hover:bg-accent/60 active:bg-accent aria-selected:bg-accent",
        tile ? "h-11" : "h-7 pointer-coarse:h-[var(--touch-control)]",
      )}
      title={labelOf(item)}
      onClick={() => handlers.place(rowKey)}
      onPointerDown={(event) => handlers.press(rowKey, event)}
      onPointerEnter={(event) => handlers.hover(rowKey, event)}
      data-testid={testId}
    >
      {!tile ? <TypeVisualIcon visual={visual} className="size-4 shrink-0" />
        : thumbnailUrl ? <AssetThumbnail url={thumbnailUrl} type={item.kind.type === "asset" ? item.kind.assetType : undefined} className="size-9 rounded-md" />
        : <span className="grid size-9 shrink-0 place-items-center rounded-md bg-secondary"><TypeVisualIcon visual={visual} className="size-4.5" /></span>}
      {tile ? (
        <span className="line-clamp-2 min-w-0 leading-4 wrap-anywhere">
          {/* A long asset name wraps between its words: `FT_AIGrounded` / `Decorator`. */}
          {labelOf(item).split(/(?<=[_.-])|(?<=[a-z0-9])(?=[A-Z])/).map((part, index) => <Fragment key={index}>{part}<wbr /></Fragment>)}
        </span>
      ) : detail === undefined ? <PlaceTitle item={item} /> : (
        <>
          <span className="flex w-52 min-w-0 shrink @max-md:flex-1"><PlaceTitle item={item} /></span>{" "}
          <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground @max-md:hidden">{description}</span>{" "}
          <span className="max-w-[45%] shrink-0 truncate text-xs text-muted-foreground">{detail}</span>
        </>
      )}
    </div>
  );
});
