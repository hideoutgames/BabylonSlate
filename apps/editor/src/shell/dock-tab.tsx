import { useContext, useEffect, useMemo, useRef, useState } from "react";
import type { DockviewPanelApi, IDockviewPanelHeaderProps } from "dockview-react";
import { RectangleHorizontalIcon, SquareFunctionIcon, XIcon } from "lucide-react";
import {
  ContextMenuOverlay,
  documentationMenuItem,
  useContextMenu,
  useDocumentation,
  useDocumentationGesture,
  type ContextMenuItem,
  type DocumentationTarget,
} from "@haptic/editor-kit";
import { DockAssetTypeContext } from "./dock-documentation";
import { openDrawer, type DrawerDock, type DrawerGroup } from "./results-drawer";
import { isAnimStateGraphPanelId, isFunctionGraphPanelId } from "./function-graph-panels";

/** Dockview's close glyph (`createCloseButton` in dockview-core). */
const CLOSE_GLYPH_PATH =
  "M2.1 27.3L0 25.2L11.55 13.65L0 2.1L2.1 0L13.65 11.55L25.2 0L27.3 2.1L15.75 13.65L27.3 25.2L25.2 27.3L13.65 15.75L2.1 27.3Z";

/** Scrolls only the strip `tab` is in, never the docks around it, as little as shows the whole tab (its start, when too wide). */
function revealInStrip(tab: Element): void {
  const strip = tab.parentElement!;
  const box = tab.getBoundingClientRect();
  const room = strip.getBoundingClientRect();
  const toStart = box.left - room.left;
  const toEnd = box.right - room.right;
  if (toStart < 0) strip.scrollLeft += toStart;
  else if (toEnd > 0) strip.scrollLeft += Math.min(toStart, toEnd);
}

function usePanelTitle(api: DockviewPanelApi): string | undefined {
  const [title, setTitle] = useState(api.title);
  useEffect(() => {
    setTitle(api.title);
    const subscription = api.onDidTitleChange((event) => setTitle(event.title));
    return () => subscription.dispose();
  }, [api]);
  return title;
}

/**
 * Every DockView tab. It mirrors dockview-core's own `DefaultTab` (markup,
 * a `role="button"` close action named "Close <title>" from the dock's message
 * catalog, close on click), led by a kind icon chosen from the panel id, so
 * restored tabs get it too: Class function graphs show the Function icon, as
 * in My Class, to stand apart from the Event Graph and windows, and Animation
 * Graph state graphs a state card's outline. Its context menu (and the Open Documentation click) opens the window's
 * page, or its asset type's when the window has none of its own.
 */
export function HapticDockTab({ api, containerApi }: IDockviewPanelHeaderProps) {
  const title = usePanelTitle(api);
  const messages = containerApi.messages;
  const docs = useDocumentation();
  const assetType = useContext(DockAssetTypeContext);
  const target = useMemo<DocumentationTarget>(
    () => ({ kind: "panel", id: api.id, ...(assetType ? { assetType } : {}) }),
    [api.id, assetType],
  );
  const tab = useRef<HTMLDivElement>(null);
  // Dockview scrolls a tab into view as it comes to the front: a new one before its title is drawn, and before the
  // overflow button takes its room in the strip. Either growth cuts the front tab off again.
  useEffect(() => {
    let watched: Element | null = null;
    const observer = new ResizeObserver(() => {
      watch();
      if (watched && api.isVisible) revealInStrip(watched);
    });
    // A tab moved to another group draws this in a new `.dv-tab`; the old one's removal resizes it, which is heard here.
    const watch = () => {
      const element = tab.current?.closest(".dv-tab") ?? null;
      if (element === watched) return;
      observer.disconnect();
      watched = element?.parentElement ? element : null;
      if (!watched) return;
      observer.observe(watched);
      observer.observe(watched.parentElement!);
    };
    watch();
    return () => observer.disconnect();
  }, [api]);
  useDocumentationGesture(tab, () => target);
  const menu = useContextMenu({
    items: (): ContextMenuItem[] => {
      const documentation = documentationMenuItem(docs, target);
      return [
        ...(documentation ? [documentation] : []),
        { id: "dock-tab-close", label: "Close", icon: <XIcon />, onSelect: () => api.close() },
      ];
    },
  });
  return (
    <div
      ref={tab}
      className="contents"
      {...menu.bind}
      // The front tab of a collapsed results window opens it; the close action has claimed its own click.
      onClick={(event) => {
        if (!event.defaultPrevented) openDrawer(containerApi as unknown as DrawerDock, api.group as unknown as DrawerGroup);
      }}
    >
      {isFunctionGraphPanelId(api.id) ? (
        <SquareFunctionIcon className="dock-tab-icon" aria-hidden="true" data-tab-icon="function" />
      ) : isAnimStateGraphPanelId(api.id) ? (
        <RectangleHorizontalIcon className="dock-tab-icon" aria-hidden="true" data-tab-icon="state" />
      ) : null}
      <div className="dv-default-tab">
        <div className="dv-default-tab-content">{title ?? ""}</div>
        <div
          className="dv-default-tab-action"
          role="button"
          tabIndex={-1}
          aria-label={title ? messages.closeTab(title) : messages.closeTabPlain()}
          onPointerDown={(event) => event.preventDefault()}
          onClick={(event) => {
            if (event.defaultPrevented) return;
            event.preventDefault();
            api.close();
          }}
        >
          <svg className="dv-svg" width="11" height="11" viewBox="0 0 28 28" aria-hidden="true" focusable="false">
            <path d={CLOSE_GLYPH_PATH} />
          </svg>
        </div>
      </div>
      {menu.menu ? <ContextMenuOverlay menu={menu.menu} onClose={menu.closeMenu} contentTestId="dock-tab-menu" /> : null}
    </div>
  );
}
