import {
  isValidElement,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from "react";
import { CheckIcon, ChevronRightIcon } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@haptic/ui/components/dropdown-menu";
import { Separator } from "@haptic/ui/components/separator";
import { cn } from "@haptic/ui/lib/utils";
import { ariaKeyShortcuts, type KeyChord } from "./keybinds";
import { ShortcutKeys } from "./shortcut-keys";
import {
  clampOverlayMenuPosition,
  overlaySubmenuOrigin,
  type OverlaySafeAreaInsets,
} from "./clamp-overlay-menu";

export type NestedMenuItem =
  | {
      type?: "item";
      id: string;
      label: string;
      onSelect: () => void;
      disabled?: boolean;
      variant?: "default" | "destructive";
      /** Greyed like a disabled item but still chosen: the action is already done and picking it goes there. */
      muted?: boolean;
      /** Keyboard chord shown right-aligned, e.g. `Mod+D` or `Delete`. */
      shortcut?: KeyChord;
      /** Leading 16px glyph, usually a Lucide icon. */
      icon?: ReactNode;
      testId?: string;
    }
  | {
      type: "submenu";
      id: string;
      label: string;
      items: NestedMenuItem[];
      icon?: ReactNode;
      disabled?: boolean;
      testId?: string;
      contentTestId?: string;
    }
  | {
      type: "checkbox";
      id: string;
      label: string;
      checked: boolean;
      shortcut?: KeyChord;
      onCheckedChange: (next: boolean) => void;
      closeOnClick?: boolean;
      disabled?: boolean;
      testId?: string;
    }
  | {
      type: "radio-group";
      id: string;
      value: string;
      onValueChange: (value: string) => void;
      closeOnClick?: boolean;
      disabled?: boolean;
      items: Array<{
        id: string;
        label: string;
        value: string;
        disabled?: boolean;
        testId?: string;
        shortcut?: KeyChord;
      }>;
    }
  | {
      /** A submenu whose flyout holds a small form instead of items (Grid Settings). */
      type: "panel";
      id: string;
      label: string;
      content: ReactNode;
      icon?: ReactNode;
      disabled?: boolean;
      testId?: string;
      contentTestId?: string;
    }
  | {
      /** A line of text that is no action (who holds a lock); focus and taps pass over it. */
      type: "label";
      id: string;
      label: string;
      icon?: ReactNode;
      testId?: string;
    }
  | { type: "separator"; id: string };

export interface NestedMenuProps {
  items: NestedMenuItem[];
  trigger?: ReactNode;
  children?: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  anchor?: { x: number; y: number };
  size?: "chrome" | "touch";
  align?: "start" | "center" | "end";
  contentTestId?: string;
  /** Accessible name of a pointer-anchored menu; a triggered one is named by its trigger. */
  label?: string;
  contentClassName?: string;
}

function itemTestId(item: { id: string; testId?: string }): string {
  return item.testId ?? `context-menu-item-${item.id}`;
}

/** A submenu with nothing to choose (only separators and labels) shows disabled instead of opening empty. */
function itemDisabled(item: NestedMenuItem): boolean | undefined {
  if (item.type === "separator" || item.type === "label") return undefined;
  if (item.type === "submenu")
    return item.disabled || !item.items.some((child) => child.type !== "separator" && child.type !== "label");
  return item.disabled;
}

function NestedMenuItems({
  items,
  size,
}: {
  items: NestedMenuItem[];
  size: "chrome" | "touch";
}) {
  const itemClass =
    size === "touch" ? "min-h-[var(--touch-control)]" : undefined;

  return (
    <DropdownMenuGroup>
      {items.map((item) => {
        if (item.type === "separator") {
          return <DropdownMenuSeparator key={item.id} />;
        }
        if (item.type === "label") {
          return (
            <DropdownMenuLabel
              key={item.id}
              className="flex items-center gap-1.5"
              data-testid={itemTestId(item)}
            >
              {item.icon}
              {item.label}
            </DropdownMenuLabel>
          );
        }
        if (item.type === "checkbox") {
          return (
            <DropdownMenuCheckboxItem
              key={item.id}
              checked={item.checked}
              disabled={item.disabled}
              closeOnClick={item.closeOnClick}
              className={itemClass}
              data-testid={itemTestId(item)}
              aria-keyshortcuts={item.shortcut ? ariaKeyShortcuts(item.shortcut) : undefined}
              onCheckedChange={(checked) => item.onCheckedChange(checked)}
            >
              {item.label}
              {item.shortcut ? (
                <DropdownMenuShortcut className="pl-4 tracking-normal pointer-coarse:hidden">
                  <ShortcutKeys chord={item.shortcut} decorative />
                </DropdownMenuShortcut>
              ) : null}
            </DropdownMenuCheckboxItem>
          );
        }
        if (item.type === "radio-group") {
          return (
            <DropdownMenuRadioGroup
              key={item.id}
              value={item.value}
              disabled={item.disabled}
              onValueChange={(value) => item.onValueChange(String(value))}
            >
              {item.items.map((option) => (
                <DropdownMenuRadioItem
                  key={option.id}
                  value={option.value}
                  disabled={option.disabled}
                  closeOnClick={item.closeOnClick}
                  className={itemClass}
                  data-testid={itemTestId(option)}
                  aria-keyshortcuts={option.shortcut ? ariaKeyShortcuts(option.shortcut) : undefined}
                >
                  {option.label}
                  {option.shortcut ? (
                    <DropdownMenuShortcut className="pl-4 tracking-normal pointer-coarse:hidden">
                      <ShortcutKeys chord={option.shortcut} decorative />
                    </DropdownMenuShortcut>
                  ) : null}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          );
        }
        if (item.type === "panel") {
          return (
            <DropdownMenuSub key={item.id} disabled={item.disabled}>
              <DropdownMenuSubTrigger
                disabled={item.disabled}
                openOnHover={false}
                className={itemClass}
                data-testid={itemTestId(item)}
              >
                {item.icon}
                {item.label}
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent
                className="w-max min-w-48 px-2.5 py-2"
                aria-label={item.label}
                data-testid={item.contentTestId ?? `context-menu-sub-${item.id}`}
              >
                {item.content}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          );
        }
        if (item.type === "submenu") {
          return (
            <DropdownMenuSub key={item.id} disabled={itemDisabled(item)}>
              <DropdownMenuSubTrigger
                disabled={itemDisabled(item)}
                openOnHover={false}
                className={itemClass}
                data-testid={itemTestId(item)}
              >
                {item.icon}
                {item.label}
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent
                className={
                  size === "touch"
                    ? "w-auto min-w-48"
                    : "w-max min-w-56 whitespace-nowrap"
                }
                data-testid={
                  item.contentTestId ?? `context-menu-sub-${item.id}`
                }
              >
                <NestedMenuItems items={item.items} size={size} />
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          );
        }
        return (
          <DropdownMenuItem
            key={item.id}
            disabled={item.disabled}
            variant={item.variant}
            className={cn(itemClass, item.muted && "text-muted-foreground")}
            data-muted={item.muted ? "" : undefined}
            data-testid={itemTestId(item)}
            aria-keyshortcuts={
              item.shortcut ? ariaKeyShortcuts(item.shortcut) : undefined
            }
            onClick={() => item.onSelect()}
          >
            {item.icon}
            {item.label}
            {item.shortcut ? (
              <DropdownMenuShortcut className="pl-4 tracking-normal pointer-coarse:hidden">
                <ShortcutKeys chord={item.shortcut} decorative />
              </DropdownMenuShortcut>
            ) : null}
          </DropdownMenuItem>
        );
      })}
    </DropdownMenuGroup>
  );
}

function OverlayItemContent({
  leading,
  label,
  shortcut,
  submenu = false,
  showLeading,
}: {
  leading?: ReactNode;
  label: string;
  shortcut?: KeyChord;
  submenu?: boolean;
  showLeading: boolean;
}) {
  return (
    <>
      {showLeading ? (
        <span className="context-menu-item-leading" aria-hidden="true">
          {leading}
        </span>
      ) : null}
      <span className="context-menu-item-label">{label}</span>
      {shortcut ? (
        <ShortcutKeys
          chord={shortcut}
          decorative
          className="context-menu-item-shortcut"
        />
      ) : null}
      {submenu ? (
        <ChevronRightIcon className="context-menu-item-chevron" aria-hidden="true" />
      ) : null}
    </>
  );
}

function OverlayMenuItems({
  items,
  openSubmenuId,
  onOpenSubmenu,
  onClose,
  onBeforeSelect,
}: {
  items: NestedMenuItem[];
  openSubmenuId: string | null;
  onOpenSubmenu: (id: string | null) => void;
  onClose: () => void;
  onBeforeSelect: () => void;
}) {
  // One leading column for the whole panel keeps labels aligned.
  const showLeading = items.some(
    (item) =>
      item.type === "checkbox" ||
      item.type === "radio-group" ||
      ("icon" in item && Boolean(item.icon)),
  );
  return (
    <>
      {items.map((item) => {
        if (item.type === "separator") {
          return (
            <Separator key={item.id} className="context-menu-separator" />
          );
        }
        if (item.type === "label") {
          // A dimmed item to assistive tech, never a button: the arrow keys and focus skip it.
          return (
            <div
              key={item.id}
              role="menuitem"
              aria-disabled="true"
              className="context-menu-label"
              data-testid={itemTestId(item)}
            >
              <OverlayItemContent showLeading={showLeading} leading={item.icon} label={item.label} />
            </div>
          );
        }
        if (item.type === "checkbox") {
          return (
            <button
              key={item.id}
              type="button"
              role="menuitemcheckbox"
              aria-checked={item.checked}
              aria-keyshortcuts={item.shortcut ? ariaKeyShortcuts(item.shortcut) : undefined}
              disabled={item.disabled}
              className="context-menu-item"
              data-testid={itemTestId(item)}
              onClick={() => {
                if (item.disabled) return;
                if (item.closeOnClick) onBeforeSelect();
                item.onCheckedChange(!item.checked);
                if (item.closeOnClick) onClose();
              }}
            >
              <OverlayItemContent
                showLeading={showLeading}
                leading={item.checked ? <CheckIcon /> : null}
                label={item.label}
                shortcut={item.shortcut}
              />
            </button>
          );
        }
        if (item.type === "radio-group") {
          return (
            <div key={item.id} role="group">
              {item.items.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={item.value === option.value}
                  aria-keyshortcuts={option.shortcut ? ariaKeyShortcuts(option.shortcut) : undefined}
                  disabled={item.disabled || option.disabled}
                  className="context-menu-item"
                  data-testid={itemTestId(option)}
                  onClick={() => {
                    if (item.disabled || option.disabled) return;
                    if (item.closeOnClick) onBeforeSelect();
                    item.onValueChange(option.value);
                    if (item.closeOnClick) onClose();
                  }}
                >
                  <OverlayItemContent
                    showLeading={showLeading}
                    leading={
                      item.value === option.value ? (
                        <span className="context-menu-item-radio" />
                      ) : null
                    }
                    label={option.label}
                    shortcut={option.shortcut}
                  />
                </button>
              ))}
            </div>
          );
        }
        if (item.type === "submenu" || item.type === "panel") {
          return (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              disabled={itemDisabled(item)}
              aria-haspopup="menu"
              aria-expanded={openSubmenuId === item.id}
              className="context-menu-item"
              data-testid={itemTestId(item)}
              onClick={() => {
                if (itemDisabled(item)) return;
                onOpenSubmenu(openSubmenuId === item.id ? null : item.id);
              }}
            >
              <OverlayItemContent
                showLeading={showLeading}
                leading={item.icon}
                label={item.label}
                submenu
              />
            </button>
          );
        }
        return (
          <button
            key={item.id}
            type="button"
            role="menuitem"
            disabled={item.disabled}
            className="context-menu-item"
            data-variant={item.variant === "destructive" ? "destructive" : undefined}
            data-muted={item.muted ? "" : undefined}
            data-testid={itemTestId(item)}
            aria-keyshortcuts={
              item.shortcut ? ariaKeyShortcuts(item.shortcut) : undefined
            }
            onClick={() => {
              if (item.disabled) return;
              onBeforeSelect();
              item.onSelect();
              onClose();
            }}
          >
            <OverlayItemContent
              showLeading={showLeading}
              leading={item.icon}
              label={item.label}
              shortcut={item.shortcut}
            />
          </button>
        );
      })}
    </>
  );
}

function OverlayMenu({
  items,
  x,
  y,
  contentTestId,
  label,
  onClose,
  besideWidth,
  parentPanels,
  onBack,
  beforeSelect,
  content,
}: {
  items: NestedMenuItem[];
  x: number;
  y: number;
  contentTestId?: string;
  label?: string;
  onClose: () => void;
  /**
   * Submenus: (`x`, `y`) is the parent panel's corner and this its width. The
   * panel opens to the right, or to the left when its own width does not fit.
   */
  besideWidth?: number;
  parentPanels?: RefObject<Set<HTMLElement>>;
  onBack?: () => void;
  beforeSelect?: () => void;
  /** A panel item's form, shown in place of items. */
  content?: ReactNode;
}) {
  const [openSubmenuId, setOpenSubmenuId] = useState<string | null>(null);
  const [position, setPosition] = useState({ x, y, width: 0 });
  const panelRef = useRef<HTMLDivElement>(null);
  const ownedPanels = useRef(new Set<HTMLElement>());
  const returnFocus = useRef<Element | null>(null);
  // Every panel in one menu tree registers in the root's set.
  const focusPanelsRef = parentPanels ?? ownedPanels;
  const openSubmenu = items.find(
    (item) => (item.type === "submenu" || item.type === "panel") && item.id === openSubmenuId,
  );
  const [viewport, setViewport] = useState(readOverlayViewport);
  const prepareSelection =
    beforeSelect ??
    (() => {
      const invoker = returnFocus.current;
      // Dialogs opened by an action must capture the durable invoker, not a menu
      // item that disappears in the same render.
      if (invoker instanceof HTMLElement && invoker.isConnected)
        invoker.focus({ preventScroll: true });
    });

  useLayoutEffect(() => {
    const panel = panelRef.current;
    const focusPanels = focusPanelsRef.current;
    if (!panel) return;
    const previousFocus = returnFocus.current ?? document.activeElement;
    returnFocus.current = previousFocus;
    focusPanels.add(panel);
    (enabledOverlayItems(panel)[0] ?? panel).focus({ preventScroll: true });
    return () => {
      const activeAtClose = document.activeElement;
      const ownedFocus = [...focusPanels].some((element) =>
        element.contains(activeAtClose),
      );
      focusPanels.delete(panel);
      if (
        parentPanels ||
        !(previousFocus instanceof HTMLElement) ||
        (!ownedFocus && activeAtClose !== document.body)
      )
        return;
      // A selected action may have opened a dialog or deliberately moved focus.
      // Let that destination win after the old menu nodes leave the document.
      queueMicrotask(() => {
        if (
          !focusPanels.has(panel) &&
          previousFocus.isConnected &&
          (document.activeElement === document.body ||
            document.activeElement === activeAtClose)
        ) {
          previousFocus.focus({ preventScroll: true });
        }
      });
    };
  }, [focusPanelsRef, parentPanels]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (
      target.closest("input, textarea, select, [contenteditable=true]") ||
      target.closest('[role="menu"]') !== event.currentTarget
    )
      return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key === "Tab") {
      onClose();
      return;
    }
    if (
      event.key === "ArrowRight" &&
      target.getAttribute("aria-haspopup") === "menu"
    ) {
      event.preventDefault();
      event.stopPropagation();
      if (target.getAttribute("aria-expanded") !== "true") target.click();
      return;
    }
    if (event.key === "ArrowLeft" && onBack) {
      event.preventDefault();
      event.stopPropagation();
      onBack();
      return;
    }
    const items = enabledOverlayItems(event.currentTarget);
    if (!items.length) return;
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    let next: number;
    switch (event.key) {
      case "ArrowDown":
        next = (index + 1) % items.length;
        break;
      case "ArrowUp":
        next = (index - 1 + items.length) % items.length;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = items.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    event.stopPropagation();
    items[next]?.focus({ preventScroll: true });
  };

  useEffect(() => {
    const refreshViewport = () => {
      const nextViewport = readOverlayViewport();
      setViewport((currentViewport) =>
        sameViewport(currentViewport, nextViewport)
          ? currentViewport
          : nextViewport,
      );
    };
    window.addEventListener("resize", refreshViewport);
    window.addEventListener("orientationchange", refreshViewport);
    window.visualViewport?.addEventListener("resize", refreshViewport);
    return () => {
      window.removeEventListener("resize", refreshViewport);
      window.removeEventListener("orientationchange", refreshViewport);
      window.visualViewport?.removeEventListener("resize", refreshViewport);
    };
  }, []);

  useLayoutEffect(() => {
    const panel = panelRef.current;
    // Layout size, not the rect: the open animation starts scaled down.
    const width = panel?.offsetWidth ?? 0;
    const height = panel?.offsetHeight ?? 0;
    const origin =
      besideWidth === undefined
        ? { x, y }
        : overlaySubmenuOrigin({
            parentX: x,
            parentY: y,
            parentWidth: besideWidth,
            submenuWidth: width,
            viewportWidth: viewport.width,
            margin: 8,
            insets: viewport.insets,
          });
    setPosition({
      ...clampOverlayMenuPosition({
        x: origin.x,
        y: origin.y,
        width,
        height,
        viewportWidth: viewport.width,
        viewportHeight: viewport.height,
        margin: 8,
        insets: viewport.insets,
      }),
      width,
    });
  }, [x, y, besideWidth, items, viewport]);

  return (
    <>
      <div
        ref={panelRef}
        className="context-menu-panel"
        data-testid={contentTestId}
        style={{ left: position.x, top: position.y }}
        role="menu"
        aria-label={label}
        tabIndex={-1}
        onKeyDown={onKeyDown}
      >
        {content !== undefined ? (
          <div className="px-2.5 py-2">{content}</div>
        ) : (
          <OverlayMenuItems
            items={items}
            openSubmenuId={openSubmenuId}
            onOpenSubmenu={setOpenSubmenuId}
            onClose={onClose}
            onBeforeSelect={prepareSelection}
          />
        )}
      </div>
      {openSubmenu && (openSubmenu.type === "submenu" || openSubmenu.type === "panel") ? (
        <OverlayMenu
          items={openSubmenu.type === "submenu" ? openSubmenu.items : []}
          content={openSubmenu.type === "panel" ? openSubmenu.content : undefined}
          x={position.x}
          y={position.y}
          besideWidth={position.width}
          parentPanels={focusPanelsRef}
          beforeSelect={prepareSelection}
          onBack={() => {
            setOpenSubmenuId(null);
            panelRef.current
              ?.querySelector<HTMLButtonElement>('[aria-expanded="true"]')
              ?.focus({ preventScroll: true });
          }}
          contentTestId={
            openSubmenu.contentTestId ?? `context-menu-sub-${openSubmenu.id}`
          }
          onClose={onClose}
        />
      ) : null}
    </>
  );
}

function enabledOverlayItems(panel: HTMLElement): HTMLButtonElement[] {
  return Array.from(
    panel.querySelectorAll<HTMLButtonElement>('button[role^="menuitem"]'),
  ).filter((item) => !item.disabled);
}

function parseCssPixelToken(name: string): number {
  if (typeof document === "undefined") return 0;
  const value = window
    .getComputedStyle(document.documentElement)
    .getPropertyValue(name)
    .trim();
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function readSafeAreaInsets(): OverlaySafeAreaInsets {
  return {
    top: parseCssPixelToken("--safe-top"),
    right: parseCssPixelToken("--safe-right"),
    bottom: parseCssPixelToken("--safe-bottom"),
    left: parseCssPixelToken("--safe-left"),
  };
}

type OverlayViewport = {
  width: number;
  height: number;
  insets: OverlaySafeAreaInsets;
};

function readOverlayViewport(): OverlayViewport {
  return {
    width: window.innerWidth,
    height: window.innerHeight,
    insets: readSafeAreaInsets(),
  };
}

function sameInsets(
  first: OverlaySafeAreaInsets,
  second: OverlaySafeAreaInsets,
): boolean {
  return (
    first.top === second.top &&
    first.right === second.right &&
    first.bottom === second.bottom &&
    first.left === second.left
  );
}

function sameViewport(
  first: OverlayViewport,
  second: OverlayViewport,
): boolean {
  return (
    first.width === second.width &&
    first.height === second.height &&
    sameInsets(first.insets, second.insets)
  );
}

export function NestedMenu({
  items,
  trigger,
  children,
  open,
  onOpenChange,
  anchor,
  size = "chrome",
  align = "start",
  contentTestId,
  label,
  contentClassName,
}: NestedMenuProps) {
  if (anchor) {
    if (open === false) return null;
    return (
      <OverlayMenu
        items={items}
        x={anchor.x}
        y={anchor.y}
        contentTestId={contentTestId}
        label={label}
        onClose={() => onOpenChange?.(false)}
      />
    );
  }

  return (
    <DropdownMenu
      open={open}
      onOpenChange={(nextOpen) => onOpenChange?.(nextOpen)}
    >
      {isValidElement(trigger) ? (
        <DropdownMenuTrigger render={trigger as ReactElement}>
          {children}
        </DropdownMenuTrigger>
      ) : (
        <DropdownMenuTrigger>{trigger ?? children}</DropdownMenuTrigger>
      )}
      <DropdownMenuContent
        align={align}
        className={cn(
          size === "touch" ? "w-auto min-w-48" : "w-max min-w-40 whitespace-nowrap",
          contentClassName,
        )}
        data-testid={contentTestId}
      >
        <NestedMenuItems items={items} size={size} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
