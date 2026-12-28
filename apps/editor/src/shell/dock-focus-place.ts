import type { DockviewApi } from "dockview-react";

/** Where the keyboard focus was: an element, and the dock window that held it. */
export interface DockFocusPlace {
  element: HTMLElement;
  panelId: string | null;
}

/** Frames a window put back into the layout has to mount what takes the focus. */
const MOUNT_FRAMES = 60;
/** What a window's own shortcuts work from: its canvas, tree or list, else its first Tab stop. */
const PANEL_FOCUS = ['canvas[tabindex]', '[role="tree"]', '[tabindex="0"], button:not(:disabled), input:not(:disabled)'];

type DockApi = Pick<DockviewApi, "panels" | "activePanel" | "getPanel">;

const contentOf = (api: DockApi, panelId: string | undefined): HTMLElement | undefined =>
  panelId === undefined ? undefined : api.getPanel(panelId)?.view.content.element;
const shown = (element: HTMLElement) => element.isConnected && element.checkVisibility();

/** Where the focus is now; null when nothing has it. */
export function dockFocusPlace(api: DockApi): DockFocusPlace | null {
  const element = document.activeElement;
  if (!(element instanceof HTMLElement) || element === document.body) return null;
  return { element, panelId: api.panels.find((panel) => panel.view.content.element.contains(element))?.id ?? null };
}

/**
 * Puts the focus back after the layout changed around it, which drops it: on the same element, else in the same
 * window once it has mounted again, else in the window in front. A focus moved elsewhere meanwhile stays there.
 * `onFocus` reports the element that took it.
 */
export function returnDockFocus(api: DockApi, place: DockFocusPlace, onFocus?: (element: HTMLElement) => void): void {
  let frames = 0;
  const attempt = () => {
    const now = document.activeElement;
    if (now && now !== document.body) return;
    let target: HTMLElement | null | undefined = shown(place.element) ? place.element : undefined;
    if (!target) {
      const content = contentOf(api, place.panelId ?? undefined) ?? contentOf(api, api.activePanel?.id);
      for (const selector of PANEL_FOCUS) {
        target = [...content?.querySelectorAll<HTMLElement>(selector) ?? []].find(shown);
        if (target) break;
      }
    }
    if (target) {
      target.focus({ preventScroll: true });
      onFocus?.(target);
    } else if ((frames += 1) < MOUNT_FRAMES) requestAnimationFrame(attempt);
  };
  requestAnimationFrame(attempt);
}
