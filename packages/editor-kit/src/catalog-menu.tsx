import { holdsSearchWords, searchWords } from "@haptic/core";
import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { ChevronRightIcon } from "lucide-react";
import { Button } from "@haptic/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@haptic/ui/components/dialog";
import { cn } from "@haptic/ui/lib/utils";
import { clampOverlayMenuPosition } from "./clamp-overlay-menu";
import { usePopupOutsideDismiss } from "./use-popup-outside-dismiss";
import { useSearchFocusOnOpen } from "./use-search-focus-on-open";
import { humanizePropertyLabel } from "./humanize-property-label";
import { useListRowHeight } from "./touch-ui";
import { SearchInput } from "./search-input";
import { WindowedList } from "./windowed-list";
import { ContextMenuOverlay } from "./context-menu-overlay";
import { useContextMenu } from "./use-context-menu";
import {
  documentationMenuItem,
  useCloseOnDocumentationOpened,
  useDocumentation,
  useDocumentationGesture,
  type DocumentationTarget,
} from "./documentation";
import "./styles/catalog-menu.css";

const POPUP_WIDTH = 360;
const POPUP_HEIGHT = 460;
const POPUP_MARGIN = 8;

export interface CatalogMenuItem {
  id: string;
  title: string;
  category: string;
  description?: string;
  /** Muted text after the title of a nested row, such as the category a grouped item came from. */
  detail?: string;
  /** Selecting keeps the menu open, as `SearchDialogItem.keepOpen` does: the host shows its next `step` or closes it. */
  keepOpen?: boolean;
}

export interface CatalogMenuProps<T extends CatalogMenuItem> {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  items: readonly T[];
  onSelect: (item: T) => void;
  /** Viewport point the popup opens from. Without one it is centered. */
  anchor?: { x: number; y: number } | null;
  /**
   * Which popup corner sits on `anchor`: `start` (default) the top-left, `end`
   * the top-right, so the popup extends left of the point. Ignored by `panel`.
   */
  anchorAlign?: "start" | "end";
  /**
   * `panel` fills `container` (an area of the host's own view, not the whole
   * window), ignores `anchor`, leaves the page around it visible, and adds a
   * category sidebar (hidden on phones) unless `flat`. It traps focus and closes
   * on Escape or a press outside it (`data-popup-picker` marks controls that
   * count as inside, such as the button that toggles it).
   */
  presentation?: "popup" | "panel";
  /** Where `panel` mounts; required for it. */
  container?: RefObject<HTMLElement | null>;
  /**
   * What the menu was opened for, such as a graph canvas: it takes the focus as the menu closes when nothing a Tab
   * reaches had it before. A press on a canvas leaves the focus on the dock panel around it, and a closing dialog
   * would hand that panel's first button the focus, tooltip included.
   */
  focusHost?: RefObject<HTMLElement | null>;
  /** Defaults to the items whose title, category, description and detail hold every typed word, in any order. */
  filterItems?: (items: readonly T[], query: string) => T[];
  /**
   * Treat the order `filterItems` returns as relevance while a query is typed:
   * categories list in the order of their best match (not A–Z) and the row
   * Enter adds is highlighted. Without a query the A–Z tree is unchanged.
   */
  rankedSearch?: boolean;
  /** Keep the given order as one flat list instead of a category tree. */
  flat?: boolean;
  /**
   * The step shown of a command with several (the graph's Connect to: a pin, then the pin to connect it to). A new
   * step empties the search and the highlight, as reopening does, and the menu and its focus stay.
   */
  step?: string;
  /** Escape goes back a step: it calls this in place of closing the menu. Unset, Escape closes it. */
  onBack?: () => void;
  /**
   * Highlights the row Enter takes from the start, not only while a ranked search is typed: a list where Enter acts
   * on something that exists (removes a link) shows what it will take before the key is pressed.
   */
  highlightFirst?: boolean;
  /**
   * A row that ends the list whatever is typed, under every category, such as a step to somewhere else (Add Node… in the
   * graph's Connect to). With nothing else listed it is the row Enter takes, and `renderNotice` says why it stands alone.
   */
  lastItem?: T;
  /** Visible category label; defaults to `humanizePropertyLabel` for camelCase ids. */
  formatCategory?: (category: string) => string;
  /** Categories listed after the A–Z categories, in the given order. */
  trailingCategories?: readonly string[];
  /** Categories listed before the A–Z categories, in the given order. */
  leadingCategories?: readonly string[];
  /** Categories that start collapsed on open and whenever the search is cleared; a search expands every category. */
  defaultCollapsedCategories?: readonly string[];
  renderLeading?: (item: T) => ReactNode;
  /**
   * The page a row documents. A row with one offers **Open Documentation** in its context menu (right-click, a
   * touch hold, or the Menu key or Shift+F10 on the highlighted row) and opens it with the Open Documentation
   * gesture (Alt+Click by default); either closes the menu.
   */
  itemDocumentation?: (item: T) => DocumentationTarget | null | undefined;
  /** Right side of the title row (Add Node's Context Sensitive checkbox). */
  headerAccessory?: ReactNode;
  /** What an empty list shows in place of "No matches"; undefined keeps it. `category` is the chosen sidebar category. */
  renderEmpty?: (args: { query: string; category: string | null; focusSearch: () => void }) => ReactNode;
  /** A line between the search and a list with rows, or undefined for none; same arguments as `renderEmpty`. */
  renderNotice?: (args: { query: string; category: string | null; focusSearch: () => void }) => ReactNode;
  searchLabel: string;
  searchPlaceholder: string;
  treeLabel: string;
  /** Extra identity for the windowed list, reset alongside search. */
  listKey?: string;
  /** Prefix for `-search`, `-body`, `-category-*`, and `-item-*` test ids. */
  "data-testid": string;
}

type MenuRow<T> =
  | { kind: "category"; key: string; category: string; count: number; expanded: boolean }
  | { kind: "item"; key: string; item: T; nested: boolean; flatCategory?: boolean };

function defaultFilter<T extends CatalogMenuItem>(
  items: readonly T[],
  query: string,
  formatCategory: (category: string) => string,
): T[] {
  const words = searchWords(query);
  if (words.length === 0) return [...items];
  return items.filter((item) =>
    holdsSearchWords(
      `${item.title} ${formatCategory(item.category)} ${item.description ?? ""} ${item.detail ?? ""}`.toLowerCase(),
      words,
    ),
  );
}

function rowId(listId: string, key: string): string {
  return `${listId}-${encodeURIComponent(key)}`;
}

function cssPixels(name: string): number {
  const value = Number.parseFloat(
    getComputedStyle(document.documentElement).getPropertyValue(name),
  );
  return Number.isFinite(value) ? value : 0;
}

/**
 * Viewport-clamped placement for anchored popup menus; centered without an
 * anchor. `align: "end"` puts the top-right corner (not the top-left) on the anchor.
 */
export function popupMenuFrame(
  anchor: { x: number; y: number } | null | undefined,
  size: { width: number; height: number } = { width: POPUP_WIDTH, height: POPUP_HEIGHT },
  align: "start" | "end" = "start",
) {
  const insets = {
    top: cssPixels("--safe-top"),
    right: cssPixels("--safe-right"),
    bottom: cssPixels("--safe-bottom"),
    left: cssPixels("--safe-left"),
  };
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const width = Math.min(size.width, vw - insets.left - insets.right - POPUP_MARGIN * 2);
  const height = Math.min(size.height, vh - insets.top - insets.bottom - POPUP_MARGIN * 2);
  const origin = anchor
    ? { x: align === "end" ? anchor.x - width : anchor.x, y: anchor.y }
    : { x: (vw - width) / 2, y: (vh - height) / 2 };
  const { x, y } = clampOverlayMenuPosition({
    ...origin,
    width,
    height,
    viewportWidth: vw,
    viewportHeight: vh,
    margin: POPUP_MARGIN,
    insets,
  });
  return { left: x, top: y, width, height };
}

/** `panel` fills its container: the dialog frame's window centring and size rules do not apply. */
const PANEL_FRAME: CSSProperties = {
  position: "absolute",
  inset: 0,
  width: "100%",
  height: "100%",
  maxWidth: "none",
  maxHeight: "none",
};

/**
 * Unreal-style searchable popup menu: a pointer-anchored (or panel) Dialog with
 * a search combobox, a collapsible A–Z category tree, and keyboard navigation.
 */
export function CatalogMenu<T extends CatalogMenuItem>({
  open,
  onOpenChange,
  title,
  items,
  onSelect,
  anchor,
  anchorAlign = "start",
  presentation = "popup",
  container,
  focusHost,
  filterItems,
  rankedSearch = false,
  flat = false,
  step = "",
  onBack,
  highlightFirst = false,
  lastItem,
  formatCategory = humanizePropertyLabel,
  trailingCategories,
  leadingCategories,
  defaultCollapsedCategories,
  renderLeading,
  itemDocumentation,
  headerAccessory,
  renderEmpty,
  renderNotice,
  searchLabel,
  searchPlaceholder,
  treeLabel,
  listKey = "",
  "data-testid": testId,
}: CatalogMenuProps<T>) {
  const panel = presentation === "panel";
  const [search, setSearch] = useState("");
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const initialCollapsed = () => new Set(defaultCollapsedCategories ?? []);
  const [collapsed, setCollapsed] = useState<Set<string>>(initialCollapsed);
  /** Sidebar filter in the panel; `null` lists every category. */
  const [sidebarCategory, setSidebarCategory] = useState<string | null>(null);
  const listId = useId();
  const searchRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const focusesSearch = useSearchFocusOnOpen();
  const rowHeight = useListRowHeight();

  // Reset the menu while rendering each time it opens, and at each new step while it stays open.
  const shown = open ? step : null;
  const [lastShown, setLastShown] = useState<string | null | undefined>(undefined);
  if (lastShown !== shown) {
    setLastShown(shown);
    if (open) {
      setSearch("");
      setActiveKey(null);
      setCollapsed(initialCollapsed());
      setSidebarCategory(null);
    }
  }

  const filtered = useMemo(
    () => (filterItems ? filterItems(items, search) : defaultFilter(items, search, formatCategory)),
    [filterItems, formatCategory, items, search],
  );

  const compareCategories = useMemo(() => {
    const trailing = trailingCategories ?? [];
    const leading = leadingCategories ?? [];
    // Leading categories rank below -1 in their order, A–Z ones -1, trailing ones from 0.
    const rank = (category: string) => {
      const lead = leading.indexOf(category);
      if (lead >= 0) return lead - leading.length - 1;
      const index = trailing.indexOf(category);
      return index < 0 ? -1 : index;
    };
    return (a: string, b: string) =>
      rank(a) - rank(b) || formatCategory(a).localeCompare(formatCategory(b));
  }, [formatCategory, leadingCategories, trailingCategories]);

  const sidebar = panel && !flat;
  const sidebarCategories = useMemo(() => {
    if (!sidebar) return [];
    const counts = new Map<string, number>();
    for (const item of items) counts.set(item.category, 0);
    for (const item of filtered) counts.set(item.category, (counts.get(item.category) ?? 0) + 1);
    return [...counts.entries()]
      .map(([category, count]) => ({ category, count }))
      .sort((a, b) => compareCategories(a.category, b.category));
  }, [compareCategories, filtered, items, sidebar]);

  const ranked = rankedSearch && search.trim() !== "";
  const listed = { query: search, category: sidebar ? sidebarCategory : null, focusSearch: () => searchRef.current?.focus() };

  const listedRows = useMemo((): MenuRow<T>[] => {
    if (flat) {
      return filtered.map((item) => ({ kind: "item", key: item.id, item, nested: false }));
    }
    if (sidebar && sidebarCategory !== null) {
      return filtered
        .filter((item) => item.category === sidebarCategory)
        .map((item) => ({ kind: "item", key: item.id, item, nested: false, flatCategory: true }));
    }
    const groups = new Map<string, T[]>();
    for (const item of filtered) {
      const list = groups.get(item.category) ?? [];
      list.push(item);
      groups.set(item.category, list);
    }
    // Groups are created in the order their best match appears in `filtered`.
    const sorted = ranked
      ? [...groups.entries()]
      : [...groups.entries()].sort(([a], [b]) => compareCategories(a, b));
    const result: MenuRow<T>[] = [];
    for (const [category, grouped] of sorted) {
      const expanded = !collapsed.has(category);
      result.push({
        kind: "category",
        key: `category:${category}`,
        category,
        count: grouped.length,
        expanded,
      });
      if (!expanded) continue;
      for (const item of grouped) {
        result.push({ kind: "item", key: item.id, item, nested: true });
      }
    }
    return result;
  }, [collapsed, compareCategories, filtered, flat, ranked, sidebar, sidebarCategory]);
  const rows = useMemo(
    (): MenuRow<T>[] => (lastItem ? [...listedRows, { kind: "item", key: lastItem.id, item: lastItem, nested: false, flatCategory: true }] : listedRows),
    [lastItem, listedRows],
  );

  const stripedRows = useMemo(() => {
    const striped = new Set<number>();
    let itemIndex = 0;
    rows.forEach((row, index) => {
      if (row.kind === "category") {
        itemIndex = 0;
        return;
      }
      if (itemIndex % 2 === 1) striped.add(index);
      itemIndex += 1;
    });
    return striped;
  }, [rows]);

  const activeIndex = rows.findIndex((row) => row.key === activeKey);
  const firstItemIndex = rows.findIndex((row) => row.kind === "item");
  // Enter adds the first item row; a ranked search, or a host that asks for it, highlights it up front.
  const enterIndex = ranked || highlightFirst ? firstItemIndex : -1;
  const highlightIndex = activeIndex >= 0 ? activeIndex : enterIndex;

  const close = () => onOpenChange(false);
  const docs = useDocumentation();
  const documented = Boolean(docs && itemDocumentation);
  const itemByKey = useMemo(
    () => new Map(rows.flatMap((row) => (row.kind === "item" ? [[row.key, row.item] as const] : []))),
    [rows],
  );
  const rowItemOf = (element: EventTarget | null): T | undefined => {
    if (!(element instanceof Element)) return undefined;
    const key = element.closest("[data-catalog-item]")?.getAttribute("data-catalog-item");
    return key == null ? undefined : itemByKey.get(key);
  };
  const docsTargetOf = (item: T | undefined) => (item && itemDocumentation ? itemDocumentation(item) : null);
  useDocumentationGesture(bodyRef, (element) => docsTargetOf(rowItemOf(element)), documented);
  // Opening documentation, from a row or anywhere else, closes the menu and leaves focus with the page.
  const closedForDocumentation = useCloseOnDocumentationOpened(open, close);
  const menuItemRef = useRef<T | undefined>(undefined);
  const hoveredItemRef = useRef<T | undefined>(undefined);
  // The row under the mouse is known again only once it moves: a menu that reopens, or rows a search replaced,
  // never keep an earlier one.
  useEffect(() => {
    hoveredItemRef.current = undefined;
  }, [open, rows]);
  const rowMenu = useContextMenu({
    enabled: documented,
    items: () => {
      const entry = documentationMenuItem(docs, docsTargetOf(menuItemRef.current));
      return entry ? [entry] : [];
    },
  });
  const openRowMenu = (row: MenuRow<T> | null) => {
    if (row?.kind !== "item") return;
    const rect = document.getElementById(rowId(listId, row.key))?.getBoundingClientRect();
    menuItemRef.current = row.item;
    rowMenu.openMenuAt(rect ? rect.left + 24 : 0, rect ? rect.bottom : 0);
  };
  const commit = (item: T) => {
    onSelect(item);
    if (!item.keepOpen) close();
  };
  const toggleCategory = (category: string) => {
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(category)) next.delete(category);
      else next.add(category);
      return next;
    });
  };
  const activate = (row: MenuRow<T>) => {
    if (row.kind === "item") commit(row.item);
    else toggleCategory(row.category);
  };

  const onSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || rows.length === 0) return;
    const active = activeIndex >= 0 ? rows[activeIndex]! : null;
    const from = highlightIndex;
    let next: number;
    switch (event.key) {
      case "ArrowDown":
        next = Math.min(rows.length - 1, from + 1);
        break;
      case "ArrowUp":
        next = from < 0 ? rows.length - 1 : Math.max(0, from - 1);
        break;
      case "Home":
        if (activeIndex < 0) return;
        next = 0;
        break;
      case "End":
        if (activeIndex < 0) return;
        next = rows.length - 1;
        break;
      case "ArrowRight":
        if (active?.kind !== "category" || active.expanded) return;
        event.preventDefault();
        toggleCategory(active.category);
        return;
      case "ArrowLeft":
        if (!active) return;
        event.preventDefault();
        if (active.kind === "category") {
          if (active.expanded) toggleCategory(active.category);
          return;
        }
        if (active.nested) {
          setActiveKey(`category:${active.item.category}`);
        }
        return;
      case "Enter": {
        event.preventDefault();
        const target = active ?? (firstItemIndex >= 0 ? rows[firstItemIndex]! : null);
        if (target) activate(target);
        return;
      }
      case "ContextMenu":
      case "F10":
        if (!documented || (event.key === "F10" && !event.shiftKey)) return;
        event.preventDefault();
        openRowMenu(highlightIndex >= 0 ? rows[highlightIndex]! : null);
        return;
      default: {
        // Open Documentation for Selection (F1 by default): the page of the row under the mouse, else the highlighted row.
        const options = documented ? docs?.selectionKey(event.nativeEvent) : null;
        if (!options) return;
        event.preventDefault();
        const row = highlightIndex >= 0 ? rows[highlightIndex]! : null;
        const target = docsTargetOf(hoveredItemRef.current ?? (row?.kind === "item" ? row.item : undefined));
        if (target && docs!.canOpen(target)) docs!.open(target, options);
        return;
      }
    }
    event.preventDefault();
    setActiveKey(rows[next]!.key);
  };

  const frame: CSSProperties = panel ? PANEL_FRAME : popupMenuFrame(anchor, undefined, anchorAlign);
  // Base UI's own outside press stays off: canvas and viewport handlers can consume the press.
  usePopupOutsideDismiss(open, () => onOpenChange(false));
  const activeDescendant = highlightIndex >= 0 ? rowId(listId, rows[highlightIndex]!.key) : undefined;

  const searchInput = (
          <SearchInput
            ref={searchRef}
            role="combobox"
            aria-label={searchLabel}
            aria-autocomplete="list"
            aria-expanded={rows.length > 0}
            aria-controls={rows.length > 0 ? listId : undefined}
            aria-activedescendant={activeDescendant}
            value={search}
            onChange={(value) => {
              setSearch(value);
              setActiveKey(null);
              setCollapsed(value.trim() ? new Set() : initialCollapsed());
            }}
            onKeyDown={onSearchKeyDown}
            placeholder={searchPlaceholder}
            className={cn("h-7 min-h-[var(--chrome-row,28px)]", panel && "min-w-0 flex-1")}
            data-testid={`${testId}-search`}
          />
  );

  const holdsFocus = () => bodyRef.current?.closest('[role="dialog"]')?.contains(document.activeElement) === true;
  // For a function the dialog moves the focus even when something else took it meanwhile, such as the name field of
  // the node just added, so that is checked here.
  const returnFocus = (): boolean => {
    if (closedForDocumentation) return false;
    if (document.activeElement && document.activeElement !== document.body && !holdsFocus()) return false;
    const opener = openerRef.current;
    if (opener?.isConnected && opener.tabIndex >= 0) return true;
    queueMicrotask(() => focusHost?.current?.focus({ preventScroll: true }));
    return false;
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next, details) => {
        if (!next && onBack && details.reason === "escape-key") {
          details.cancel();
          onBack();
          return;
        }
        onOpenChange(next);
      }}
      modal={panel ? "trap-focus" : true}
      disablePointerDismissal={panel}
    >
      <DialogContent
        data-testid={testId}
        data-presentation={presentation}
        data-popup-picker=""
        finalFocus={focusHost ? returnFocus : !closedForDocumentation}
        portalContainer={panel ? container : undefined}
        showOverlay={!panel}
        showCloseButton={false}
        overlayClassName="catalog-menu-overlay bg-transparent"
        initialFocus={(interaction) => {
          if (!holdsFocus()) openerRef.current = document.activeElement as HTMLElement | null;
          return focusesSearch(interaction) ? searchRef.current : bodyRef.current;
        }}
        className={cn(
          "catalog-menu max-w-none translate-x-0 translate-y-0 sm:max-w-none",
          panel ? "catalog-menu-panel pointer-events-auto rounded-[10px]" : "catalog-menu-popup rounded-lg",
        )}
        bodyClassName="flex flex-col gap-0 overflow-hidden p-0"
        style={frame}
      >
        {panel ? (
          <div className="flex shrink-0 items-center gap-3 border-b px-3 py-2.5">
            <DialogTitle className="sr-only">{title}</DialogTitle>
            {searchInput}
            {headerAccessory}
          </div>
        ) : (
          <>
            <div className="flex shrink-0 items-center justify-between gap-2 px-2 pt-2 pb-1.5">
              <DialogTitle className="text-sm">{title}</DialogTitle>
              {headerAccessory}
            </div>
            <div className="shrink-0 border-b px-2 pb-2">{searchInput}</div>
          </>
        )}
        {rows.length > 0 ? renderNotice?.(listed) : null}
        <div className="flex min-h-0 flex-1">
        {sidebar ? (
          <nav
            aria-label="Categories"
            className="catalog-sidebar flex w-48 shrink-0 flex-col gap-1 overflow-y-auto overscroll-y-contain border-r bg-sidebar p-2"
            data-testid={`${testId}-sidebar`}
          >
            {[{ category: null, count: filtered.length }, ...sidebarCategories].map(
              ({ category, count }) => {
                const active = sidebarCategory === category;
                return (
                  <Button
                    key={category ?? "__all__"}
                    type="button"
                    size="sm"
                    variant={active ? "secondary" : "ghost"}
                    className={cn(
                      "justify-between rounded-md",
                      count === 0 && !active && "text-muted-foreground/60",
                    )}
                    aria-current={active ? "true" : undefined}
                    data-testid={`${testId}-sidebar-${category ?? "all"}`}
                    onClick={() => {
                      setSidebarCategory(category);
                      setActiveKey(null);
                      if (bodyRef.current) bodyRef.current.scrollTop = 0;
                    }}
                  >
                    <span className="truncate">
                      {category === null ? "All Categories" : formatCategory(category)}
                    </span>
                    <span className="text-xs text-muted-foreground tabular-nums">{count}</span>
                  </Button>
                );
              },
            )}
          </nav>
        ) : null}
        <div
          ref={bodyRef}
          tabIndex={-1}
          className={cn(
            "min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-y-contain outline-none",
            panel ? "px-2 py-1" : "p-1",
          )}
          style={{ overflowY: "auto" }}
          data-testid={`${testId}-body`}
          {...(documented
            ? {
              onContextMenu: (event: React.MouseEvent) => {
                menuItemRef.current = rowItemOf(event.target);
                if (menuItemRef.current) rowMenu.bind.onContextMenu(event);
              },
              onPointerDown: (event: React.PointerEvent) => {
                menuItemRef.current = rowItemOf(event.target);
                if (menuItemRef.current) rowMenu.bind.onPointerDown(event);
              },
              onPointerMove: (event: React.PointerEvent) => {
                // A touch has no hover: its row stays the highlighted one.
                hoveredItemRef.current = event.pointerType === "touch" ? undefined : rowItemOf(event.target);
                rowMenu.bind.onPointerMove(event);
              },
              onPointerLeave: () => {
                hoveredItemRef.current = undefined;
              },
              onPointerUp: rowMenu.bind.onPointerUp,
              onPointerCancel: rowMenu.bind.onPointerCancel,
            }
            : undefined)}
        >
          {rows.length === 0 ? (
            renderEmpty?.(listed) ?? (
              <p className="px-2 py-3 text-sm text-muted-foreground">No matches</p>
            )
          ) : (
            <div role="tree" id={listId} aria-label={treeLabel}>
              <WindowedList
                key={`${step}:${search}:${listKey}:${sidebarCategory ?? ""}`}
                itemCount={rows.length}
                rowHeight={rowHeight}
                activeIndex={highlightIndex}
              >
                {(index) => {
                  const row = rows[index]!;
                  const active = index === highlightIndex;
                  const stripe = panel && stripedRows.has(index) ? "true" : undefined;
                  if (row.kind === "category") {
                    return (
                      <div
                        role="treeitem"
                        id={rowId(listId, row.key)}
                        aria-expanded={row.expanded}
                        aria-selected={active}
                        aria-level={1}
                        tabIndex={-1}
                        data-active={active ? "true" : undefined}
                        data-testid={`${testId}-category-${row.category}`}
                        className="catalog-menu-row catalog-menu-category"
                        onClick={() => {
                          setActiveKey(row.key);
                          toggleCategory(row.category);
                        }}
                      >
                        <ChevronRightIcon
                          aria-hidden="true"
                          className="catalog-menu-chevron"
                          data-expanded={row.expanded ? "true" : undefined}
                        />
                        <span className="min-w-0 flex-1 truncate">
                          {formatCategory(row.category)}
                        </span>
                        <span className="text-xs text-muted-foreground tabular-nums">
                          {row.count}
                        </span>
                      </div>
                    );
                  }
                  const item = row.item;
                  return (
                    <div
                      role="treeitem"
                      id={rowId(listId, row.key)}
                      aria-selected={active}
                      aria-level={row.nested ? 2 : 1}
                      aria-description={item.description}
                      title={item.description}
                      tabIndex={-1}
                      data-active={active ? "true" : undefined}
                      data-nested={row.nested ? "true" : undefined}
                      data-stripe={stripe}
                      data-testid={`${testId}-item-${item.id}`}
                      data-catalog-item={row.key}
                      className="catalog-menu-row catalog-menu-item"
                      onClick={() => commit(item)}
                      onFocus={() => setActiveKey(row.key)}
                    >
                      {renderLeading?.(item)}
                      {/* A name gives way only after its description: cut names of one family all read the same. */}
                      <span className={cn("flex-1 truncate", panel && item.description ? "min-w-[min(55%,13rem)]" : "min-w-0")}>{item.title}</span>
                      {panel && item.description ? (
                        <span className="min-w-0 flex-[2] truncate text-xs text-muted-foreground">
                          {item.description}
                        </span>
                      ) : null}
                      {row.nested && item.detail ? (
                        <span className="truncate text-xs text-muted-foreground" data-slot="catalog-menu-detail">
                          {item.detail}
                        </span>
                      ) : null}
                      {row.nested || row.flatCategory ? null : (
                        <span className="truncate text-xs text-muted-foreground">
                          {formatCategory(item.category)}
                        </span>
                      )}
                    </div>
                  );
                }}
              </WindowedList>
            </div>
          )}
        </div>
        </div>
        <ContextMenuOverlay menu={rowMenu.menu} onClose={rowMenu.closeMenu} contentTestId={`${testId}-row-menu`} />
      </DialogContent>
    </Dialog>
  );
}
