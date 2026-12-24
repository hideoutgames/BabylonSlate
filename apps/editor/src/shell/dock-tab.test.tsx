import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import type { IDockviewPanelHeaderProps } from "dockview-react";
import { HapticDockTab } from "./dock-tab";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("scrolls the front tab into view as its title or its strip's room changes, and leaves the other tabs", () => {
  const observers: Array<{ notify: () => void; elements: Element[] }> = [];
  vi.stubGlobal("ResizeObserver", class {
    elements: Element[] = [];
    constructor(notify: () => void) { observers.push({ notify, elements: this.elements }); }
    observe(element: Element) { this.elements.push(element); }
    disconnect() { this.elements.length = 0; }
  });
  const scrolled: string[] = [];
  const tab = (id: string, isVisible: boolean) => {
    const api = { id, title: id, isVisible, close: () => {}, onDidTitleChange: () => ({ dispose() {} }) };
    const props = { api, containerApi: { messages: { closeTab: (title: string) => `Close ${title}` } } } as unknown as IDockviewPanelHeaderProps;
    return (
      <div className="dv-tab" ref={(element) => { if (element) element.scrollIntoView = () => { scrolled.push(id); }; }}>
        <HapticDockTab {...props} />
      </div>
    );
  };
  const { container } = render(<div data-testid="strip">{tab("event-graph", false)}{tab("function", true)}</div>);
  const strip = container.querySelector("[data-testid=strip]")!;
  expect(observers.map(({ elements }) => elements)).toEqual([...strip.children].map((element) => [element, strip]));
  for (const { notify } of observers) notify();
  expect(scrolled).toEqual(["function"]);
});
