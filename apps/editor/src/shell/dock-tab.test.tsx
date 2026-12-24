import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import type { IDockviewPanelHeaderProps } from "dockview-react";
import { HapticDockTab } from "./dock-tab";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** `element` at `left` to `right` of the window. */
function place(element: Element, left: number, right: number) {
  element.getBoundingClientRect = () => new DOMRect(left, 0, right - left, 24);
}

it("scrolls its strip to show the whole front tab as its title or the strip's room changes, also in a group it moved to", () => {
  const observers: Array<{ notify: () => void; elements: Element[] }> = [];
  vi.stubGlobal("ResizeObserver", class {
    elements: Element[] = [];
    constructor(notify: () => void) { observers.push({ notify, elements: this.elements }); }
    observe(element: Element) { this.elements.push(element); }
    disconnect() { this.elements.length = 0; }
  });
  const api = { id: "function", title: "Function", isVisible: true, close: () => {}, onDidTitleChange: () => ({ dispose() {} }) };
  const props = { api, containerApi: { messages: { closeTab: (title: string) => `Close ${title}` } } } as unknown as IDockviewPanelHeaderProps;
  const { container } = render(<><div data-testid="strip"><div className="dv-tab"><HapticDockTab {...props} /></div></div><div data-testid="other" /></>);
  const strip = container.querySelector("[data-testid=strip]")!;
  const tab = strip.firstElementChild!;
  const [observer] = observers;
  expect(observer!.elements).toEqual([tab, strip]);
  place(strip, 100, 300);
  // Its title is drawn, past the strip's end.
  place(tab, 240, 340);
  observer!.notify();
  expect(strip.scrollLeft).toBe(40);
  // Before the strip's start, and wider than it: its start shows.
  place(tab, 70, 170);
  observer!.notify();
  expect(strip.scrollLeft).toBe(10);
  place(tab, 120, 400);
  observer!.notify();
  expect(strip.scrollLeft).toBe(30);
  api.isVisible = false;
  observer!.notify();
  expect(strip.scrollLeft).toBe(30);

  // Dockview draws a moved panel's tab in a new element; the old one's removal is its last resize.
  api.isVisible = true;
  const other = container.querySelector("[data-testid=other]")!;
  const moved = document.createElement("div");
  moved.className = "dv-tab";
  moved.append(...tab.childNodes);
  other.append(moved);
  place(other, 400, 500);
  place(moved, 450, 520);
  observer!.notify();
  expect(observer!.elements).toEqual([moved, other]);
  expect(other.scrollLeft).toBe(20);
  tab.append(...moved.childNodes);
});
