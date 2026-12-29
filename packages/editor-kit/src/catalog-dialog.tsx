import { holdsSearchWords, searchWords } from "@haptic/core";
import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import { Button } from "@haptic/ui/components/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@haptic/ui/components/dialog";
import { lastInputWasKeyboard } from "./keyboard-focus";
import { useCloseOnDocumentationOpened } from "./documentation";
import { stopPlainKeyPropagation } from "./field-keys";
import { useSearchFocusOnOpen } from "./use-search-focus-on-open";
import { SearchInput } from "./search-input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@haptic/ui/components/select";
import { cn } from "@haptic/ui/lib/utils";

export interface CatalogCategory {
  id: string;
  label: string;
  /** Optional badge count shown beside the category label. */
  count?: number;
}

export interface CatalogCategoryGroup {
  label: string;
  ids: string[];
}

export interface CatalogDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  categories: CatalogCategory[];
  groups?: CatalogCategoryGroup[];
  activeCategoryId: string;
  onCategoryChange: (id: string) => void;
  search: string;
  onSearchChange: (value: string) => void;
  searchPlaceholder?: string;
  children: ReactNode;
  footer?: ReactNode;
  /**
   * `medium` suits pick lists and leaves the editor visible; `large` suits
   * settings: full screen, the title, search and categories on the frame beside
   * one sheet that holds the open category, its heading and **Done**.
   */
  size?: "large" | "medium";
  /** A list to add from: opening it focuses the search as Add Node does (`useSearchFocusOnOpen`), not only from the keyboard. */
  focusSearch?: boolean;
  /** `large` only: the sheet's heading row, before Done; the open category's name by default. */
  heading?: ReactNode;
  /** Receives the scrolling body while the dialog is mounted, for a host that reads or sets its scroll offset. Pass a stable function. */
  bodyRef?: (body: HTMLDivElement | null) => void;
  "data-testid"?: string;
  className?: string;
}

function categorySections(
  categories: CatalogCategory[],
  groups?: CatalogCategoryGroup[],
): Array<{ label: string | null; items: CatalogCategory[] }> {
  if (!groups?.length) {
    return [{ label: null, items: categories }];
  }
  const byId = new Map(categories.map((category) => [category.id, category]));
  const used = new Set<string>();
  const sections: Array<{ label: string | null; items: CatalogCategory[] }> =
    [];
  for (const group of groups) {
    const items = group.ids.flatMap((id) => {
      const category = byId.get(id);
      return category ? [category] : [];
    });
    if (items.length === 0) continue;
    sections.push({ label: group.label, items });
    for (const item of items) used.add(item.id);
  }
  const rest = categories.filter((category) => !used.has(category.id));
  if (rest.length > 0) {
    sections.push({ label: null, items: rest });
  }
  return sections;
}

/** Category sidebar on tablets and desktop; category picker on phones. */
export function CatalogDialog({
  open,
  onOpenChange,
  title,
  description,
  categories,
  groups,
  activeCategoryId,
  onCategoryChange,
  search,
  onSearchChange,
  searchPlaceholder = "Search",
  children,
  footer,
  heading,
  size = "large",
  focusSearch = false,
  bodyRef: hostBodyRef,
  "data-testid": testId,
  className,
}: CatalogDialogProps) {
  const sections = useMemo(
    () => categorySections(categories, groups),
    [categories, groups],
  );
  const sheet = size === "large";
  const focusesSearch = useSearchFocusOnOpen();
  const searchRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const attachBody = useCallback((element: HTMLDivElement | null) => {
    bodyRef.current = element;
    hostBodyRef?.(element);
  }, [hostBodyRef]);
  const pickCategory = (id: string) => {
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
    onCategoryChange(id);
  };
  // Opening documentation, such as from a settings heading, closes the dialog and leaves focus with the page.
  const closedForDocumentation = useCloseOnDocumentationOpened(open, () => onOpenChange(false));

  const header = (
    <DialogHeader
      className={cn(
        "shrink-0",
        sheet ? "min-h-11 px-2.5 pt-1" : "min-h-14 px-4 py-3 pr-14",
      )}
    >
      <DialogTitle>{title}</DialogTitle>
      {description ? (
        <DialogDescription>{description}</DialogDescription>
      ) : null}
    </DialogHeader>
  );
  const categoryPicker = (
    <div
      className={cn(
        "catalog-category-picker shrink-0 pb-2",
        sheet ? "px-2.5" : "px-4",
      )}
    >
      <Select
        items={categories.map((category) => ({
          value: category.id,
          label: category.label,
        }))}
        value={activeCategoryId}
        onValueChange={(id) => {
          if (id !== null) pickCategory(id);
        }}
      >
        <SelectTrigger
          aria-label="Category"
          className="min-h-[var(--touch-control)] w-full"
          data-testid={testId ? `${testId}-category-picker` : undefined}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent align="start">
          {sections.map((section, index) => (
            <SelectGroup key={section.label ?? `ungrouped-${index}`}>
              {section.label ? (
                <SelectLabel>{section.label}</SelectLabel>
              ) : null}
              {section.items.map((category) => (
                <SelectItem key={category.id} value={category.id}>
                  <span className="min-w-0 flex-1 truncate">
                    {category.label}
                  </span>
                  {typeof category.count === "number" ? (
                    <span className="text-muted-foreground">
                      {category.count}
                    </span>
                  ) : null}
                </SelectItem>
              ))}
            </SelectGroup>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
  const searchRow = (
    <div
      className={cn(
        "flex shrink-0 items-center gap-2",
        sheet ? "px-2.5 pb-2" : "px-4 pb-3",
      )}
      onKeyDown={(event) => {
        // Keep Escape free so the CatalogDialog can dismiss; block other
        // keystrokes from leaking into the graph behind the modal. Ctrl/Cmd
        // chords go on, so Save All's keeps the browser's Save Page closed.
        if (event.key === "Escape") return;
        stopPlainKeyPropagation(event);
      }}
      onKeyUp={(event) => {
        if (event.key === "Escape") return;
        event.stopPropagation();
      }}
    >
      <SearchInput
        ref={searchRef}
        aria-label={searchPlaceholder}
        value={search}
        onChange={onSearchChange}
        placeholder={searchPlaceholder}
        className="min-h-[var(--chrome-row,28px)]"
        data-testid={testId ? `${testId}-search` : undefined}
      />
    </div>
  );
  const categoryNav = (
    <nav
      aria-label="Categories"
      className={cn(
        "catalog-sidebar flex flex-col overflow-y-auto overscroll-y-contain",
        sheet ? "min-h-0 flex-1 gap-3 px-2.5" : "w-44 shrink-0 gap-2 px-2 pb-2",
      )}
      data-testid={testId ? `${testId}-categories` : undefined}
    >
      {sections.map((section, index) => (
        <div
          key={section.label ?? `ungrouped-${index}`}
          className={cn("flex flex-col", !sheet && "gap-0.5")}
        >
          {section.label ? (
            <p className={cn("px-2.5 pb-1 text-[11px] font-medium text-muted-foreground", index > 0 && !sheet ? "pt-2.5" : "pt-1")}>
              {section.label}
            </p>
          ) : null}
          {section.items.map((category) => {
            const active = activeCategoryId === category.id;
            return (
              <Button
                key={category.id}
                type="button"
                size="sm"
                variant={active ? "secondary" : "ghost"}
                className={cn(
                  "justify-start rounded-md px-2.5",
                  // The settings list reads like the editor's trees: plain 13px rows, one after the other.
                  sheet ? "text-[13px] font-normal" : "text-xs",
                  !active && "text-foreground/80",
                  category.count === 0 && !active && "text-muted-foreground/60",
                )}
                onClick={() => pickCategory(category.id)}
                aria-current={active ? "true" : undefined}
                data-testid={
                  testId ? `${testId}-category-${category.id}` : undefined
                }
              >
                <span className="min-w-0 flex-1 truncate text-left">{category.label}</span>
                {typeof category.count === "number" ? (
                  <span className="text-xs text-muted-foreground">
                    {category.count}
                  </span>
                ) : null}
              </Button>
            );
          })}
        </div>
      ))}
    </nav>
  );
  const body = (
    <div
      ref={attachBody}
      tabIndex={-1}
      className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-y-contain outline-none"
      style={{ overflowY: "auto" }}
      data-testid={testId ? `${testId}-body` : undefined}
    >
      <div className={sheet ? "catalog-dialog-content" : "p-4 pt-1"}>{children}</div>
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-testid={testId}
        showCloseButton={!sheet}
        initialFocus={(interaction) => {
          if (!(focusSearch ? focusesSearch(interaction) : interaction === "keyboard" || lastInputWasKeyboard())) return bodyRef.current;
          // Typing replaces a search the host kept from the last time.
          searchRef.current?.select();
          return searchRef.current;
        }}
        finalFocus={!closedForDocumentation}
        className={cn(
          "catalog-dialog max-w-none sm:max-w-none",
          "editor-dialog-large",
          sheet ? "catalog-dialog-sheet" : "catalog-dialog-medium",
          className,
        )}
        bodyClassName="flex flex-col gap-0 overflow-hidden p-0"
      >
        {sheet ? (
          <div className="catalog-dialog-frame flex min-h-0 flex-1">
            <div className="catalog-dialog-side flex shrink-0 flex-col">
              {header}
              {categoryPicker}
              {searchRow}
              {categoryNav}
            </div>
            <div className="catalog-dialog-page flex min-h-0 min-w-0 flex-1 flex-col">
              <div className="catalog-dialog-heading flex shrink-0 items-center gap-2">
                <div className="min-w-0 flex-1">
                  {heading ?? (
                    <h3 className="truncate text-lg font-semibold tracking-tight">
                      {categories.find((category) => category.id === activeCategoryId)?.label}
                    </h3>
                  )}
                </div>
                <DialogClose render={<Button size="sm" className="catalog-dialog-done" />}>Done</DialogClose>
              </div>
              {body}
              {footer ? <div className="catalog-dialog-footer shrink-0 border-t">{footer}</div> : null}
            </div>
          </div>
        ) : (
          <>
            {header}
            {categoryPicker}
            {searchRow}
            <div className="flex min-h-0 flex-1">
              {categoryNav}
              {body}
            </div>
            {footer ? <div className="shrink-0 border-t px-4 py-3">{footer}</div> : null}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** The items whose text holds every typed word, in any order. `getText` keeps its identity between renders. */
export function useCatalogFilter<T>(
  items: T[],
  query: string,
  getText: (item: T) => string,
): T[] {
  return useMemo(() => {
    const words = searchWords(query);
    return words.length === 0 ? items : items.filter((item) => holdsSearchWords(getText(item).toLowerCase(), words));
  }, [items, query, getText]);
}

export function useCatalogSearchState(initial = "") {
  const [search, setSearch] = useState(initial);
  return { search, setSearch };
}

/** Compact outline row used by Behaviour Tree Add Service / Add Decorator. */
export function CatalogItemButton({
  children,
  onClick,
  "data-testid": testId,
}: {
  children: ReactNode;
  onClick: () => void;
  "data-testid"?: string;
}) {
  return (
    <Button
      type="button"
      variant="outline"
      className="h-auto min-h-[var(--chrome-row,28px)] w-full justify-start gap-2 even:bg-list-stripe touch-manipulation"
      data-testid={testId}
      onClick={onClick}
    >
      {children}
    </Button>
  );
}
