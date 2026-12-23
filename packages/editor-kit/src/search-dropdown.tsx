import { useCallback, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactElement } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@haptic/ui/components/dropdown-menu";
import { stopPlainKeyPropagation } from "./field-keys";
import { SearchInput } from "./search-input";
import {
  bestSearchItem,
  filterSearchItems,
  groupSearchItems,
  type SearchDialogItem,
} from "./search-dialog";
import { PickerIdentity } from "./picker-identity";
import { useSearchFocusOnOpen } from "./use-search-focus-on-open";
import { cn } from "@haptic/ui/lib/utils";

export interface SearchDropdownProps {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  title: string;
  description?: string;
  items: SearchDialogItem[];
  onSelect: (id: string) => void;
  placeholder?: string;
  emptyLabel?: string;
  children: ReactElement;
  /** When true, outside clicks are captured so chrome behind the menu is not hit. Default false so canvas pickers do not paint an iPad WKWebView black overlay. */
  modal?: boolean;
  /** Viewport point to open at instead of the trigger (a double-tap on empty space). */
  anchor?: { x: number; y: number } | null;
  "data-testid"?: string;
}

const MENU_KEYS = new Set(["Escape", "ArrowDown", "ArrowUp"]);

function pointAnchor(x: number, y: number) {
  const rect = { x, y, left: x, top: y, right: x, bottom: y, width: 0, height: 0 };
  return { getBoundingClientRect: () => ({ ...rect, toJSON: () => rect }) };
}

/** Rows fade out over this many pixels under the search field while more are above. */
const FADE_ABOVE_PX = 12;
/** And over this many at the bottom while more are below. */
const FADE_BELOW_PX = 32;

/** A mask that fades the scroller's own edges where rows continue past them; none when everything shows. */
function edgeFadeMask(above: boolean, below: boolean): CSSProperties | undefined {
  if (!above && !below) return undefined;
  const stops = [
    above ? `transparent 0, #000 ${FADE_ABOVE_PX}px` : "#000 0",
    below ? `#000 calc(100% - ${FADE_BELOW_PX}px), transparent 100%` : "#000 100%",
  ].join(", ");
  const image = `linear-gradient(to bottom, ${stops})`;
  return { maskImage: image, WebkitMaskImage: image };
}

/** Searchable dropdown anchored to a trigger. Use for pick lists with a nearby button. */
export function SearchDropdown({
  open,
  onOpenChange,
  title,
  description,
  items,
  onSelect,
  placeholder = "Search",
  emptyLabel = "No matches",
  children,
  modal = false,
  anchor,
  "data-testid": testId,
}: SearchDropdownProps) {
  const [query, setQuery] = useState("");
  const filtered = useMemo(
    () => filterSearchItems(items, query),
    [items, query],
  );
  const grouped = useMemo(() => groupSearchItems(filtered), [filtered]);
  const listId = useId();
  const optionId = (id: string) => `${listId}-${encodeURIComponent(id)}`;
  const queryRef = useRef<HTMLInputElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const focusesSearch = useSearchFocusOnOpen();
  // Enter in the search takes this row; once the arrows or the pointer move into the list, the row they are on.
  const [searching, setSearching] = useState(false);
  const enterId = searching ? bestSearchItem(filtered, query)?.id : undefined;
  const enterRowRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (enterId !== undefined) enterRowRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [enterId]);
  const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
  const [overflow, setOverflow] = useState({ above: false, below: false });
  const overflowRef = useRef(overflow);
  const measureOverflow = useCallback(() => {
    if (!scrollEl) return;
    // One pixel of slack absorbs fractional scroll positions at either end.
    const above = scrollEl.scrollTop > 1;
    const below = scrollEl.scrollTop + scrollEl.clientHeight < scrollEl.scrollHeight - 1;
    if (above === overflowRef.current.above && below === overflowRef.current.below) return;
    overflowRef.current = { above, below };
    setOverflow(overflowRef.current);
  }, [scrollEl]);
  useLayoutEffect(() => {
    measureOverflow();
  }, [measureOverflow, filtered]);
  useLayoutEffect(() => {
    if (!scrollEl || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measureOverflow);
    observer.observe(scrollEl);
    return () => observer.disconnect();
  }, [measureOverflow, scrollEl]);
  const anchorX = anchor?.x;
  const anchorY = anchor?.y;
  const virtualAnchor = useMemo(
    () => (anchorX === undefined || anchorY === undefined ? undefined : pointAnchor(anchorX, anchorY)),
    [anchorX, anchorY],
  );

  return (
    <DropdownMenu
      modal={modal}
      open={open}
      onOpenChange={(next) => {
        if (!next) setQuery("");
        onOpenChange?.(next);
      }}
    >
      <DropdownMenuTrigger render={children} />
      <DropdownMenuContent
        ref={popupRef}
        initialFocus={(openType) => (focusesSearch(openType) ? queryRef.current : popupRef.current)}
        align="start"
        anchor={virtualAnchor}
        // The popup does not scroll: a fixed header over its own results
        // scroller, so no row can slide behind or above the search field.
        // Its height is the smaller of 24rem and the room the positioner
        // reports, so near a window edge the results scroller shrinks instead
        // of the popup running off screen with its last rows out of reach. (A
        // plain `max-h-96` would replace the menu's own available-height clamp.)
        className={cn(
          "flex flex-col overflow-hidden p-0",
          "max-h-[min(24rem,var(--available-height))] w-max min-w-52 max-w-sm",
        )}
        data-testid={testId}
      >
        <div className="shrink-0 px-1 pt-1">
          <DropdownMenuGroup>
            <DropdownMenuLabel>{title}</DropdownMenuLabel>
          </DropdownMenuGroup>
          {description ? (
            <p className="px-1.5 pb-1 text-xs text-muted-foreground">
              {description}
            </p>
          ) : null}
          <div
            className="px-1 pb-1"
            onKeyDown={(event) => {
              // Escape closes and the arrows move into the results; other keys
              // stay in the field instead of driving menu typeahead. Ctrl and
              // Cmd chords, which typeahead ignores, reach editor shortcuts.
              if (MENU_KEYS.has(event.key)) {
                // The arrows go on from the row Enter would take; at either end, and with none, the menu's own do.
                const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
                if (step === 0 || !enterRowRef.current || enterId === undefined) return;
                const rows = [...(popupRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
                const next = rows[rows.indexOf(enterRowRef.current) + step];
                if (!next) return;
                event.preventDefault();
                event.stopPropagation();
                next.focus();
                return;
              }
              stopPlainKeyPropagation(event);
              if (event.key !== "Enter" || event.nativeEvent.isComposing || enterId === undefined) return;
              event.preventDefault();
              enterRowRef.current?.click();
            }}
            onClick={(event) => event.stopPropagation()}
          >
            <SearchInput
              ref={queryRef}
              aria-activedescendant={enterId === undefined ? undefined : optionId(enterId)}
              onFocus={() => setSearching(true)}
              onBlur={() => setSearching(false)}
              className="h-7 pointer-coarse:h-[var(--touch-control)]"
              aria-label={placeholder}
              placeholder={placeholder}
              value={query}
              onChange={setQuery}
              data-testid={testId ? `${testId}-query` : undefined}
            />
          </div>
        </div>
        <div className="relative flex min-h-0 flex-1 flex-col">
          <div
            ref={setScrollEl}
            onScroll={measureOverflow}
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1 pt-0"
            // The fade is a mask on the scroller itself, so it starts exactly at
            // the edge that clips the rows: no band of unfaded pixels under the
            // search field, whatever the device pixel rounding or compositing.
            style={edgeFadeMask(overflow.above, overflow.below)}
            data-fade-above={overflow.above || undefined}
            data-fade-below={overflow.below || undefined}
            data-testid={testId ? `${testId}-results` : undefined}
          >
            {grouped.map((section, index) => (
              <DropdownMenuGroup key={section.items[0]?.id ?? index}>
                {section.group ? (
                  <DropdownMenuLabel>{section.group}</DropdownMenuLabel>
                ) : null}
                {section.items.map((item) => (
                  <DropdownMenuItem
                    key={item.id}
                    id={optionId(item.id)}
                    ref={item.id === enterId ? enterRowRef : undefined}
                    data-enter={item.id === enterId || undefined}
                    className="min-h-7 pointer-coarse:min-h-[var(--touch-control)] data-enter:bg-accent data-enter:text-accent-foreground"
                    onClick={() => {
                      onSelect(item.id);
                      onOpenChange?.(false);
                    }}
                    data-testid={`search-item-${item.id}`}
                  >
                    <PickerIdentity
                      label={item.label}
                      description={item.description}
                      leading={item.leading}
                    />
                    {item.trailing}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuGroup>
            ))}
            {filtered.length === 0 ? (
              <DropdownMenuGroup>
                <p className="p-3 text-sm text-muted-foreground">{emptyLabel}</p>
              </DropdownMenuGroup>
            ) : null}
          </div>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
