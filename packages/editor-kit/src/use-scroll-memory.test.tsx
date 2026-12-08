import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { PanelFrame } from "./panel-frame";
import { ScrollMemory, sessionScrollMemory } from "./use-scroll-memory";

/**
 * jsdom has no layout, so the scroller's geometry is emulated: the PanelFrame body is `CLIENT` px tall, its content
 * is `heights[view]` px tall, and `scrollTop` clamps to that range as a browser does.
 */
const CLIENT = 200;
let heights: Record<string, number> = {};
let shown = true;
const offsets = new WeakMap<Element, number>();
const resizeCallbacks = new Set<() => void>();
const originals = new Map<string, PropertyDescriptor | undefined>();

function viewOf(element: Element): string | undefined {
  return (element.firstElementChild as HTMLElement | null)?.dataset.view;
}
function scrollRange(element: Element): number {
  const view = viewOf(element);
  if (view === undefined || !shown) return 0;
  return Math.max(0, (heights[view] ?? 0) - CLIENT);
}
function patch(name: string, descriptor: PropertyDescriptor) {
  originals.set(name, Object.getOwnPropertyDescriptor(Element.prototype, name));
  Object.defineProperty(Element.prototype, name, { configurable: true, ...descriptor });
}

beforeEach(() => {
  heights = {};
  shown = true;
  patch("clientHeight", { get(this: Element) { return viewOf(this) !== undefined && shown ? CLIENT : 0; } });
  patch("scrollHeight", { get(this: Element) { const view = viewOf(this); return view === undefined || !shown ? 0 : heights[view] ?? 0; } });
  patch("scrollTop", {
    get(this: Element) { return Math.min(offsets.get(this) ?? 0, scrollRange(this)); },
    set(this: Element, value: number) { offsets.set(this, Math.max(0, Math.min(value, scrollRange(this)))); },
  });
  vi.stubGlobal("ResizeObserver", class {
    private readonly callback: () => void;
    constructor(callback: () => void) { this.callback = callback; resizeCallbacks.add(this.callback); }
    observe() {}
    unobserve() {}
    disconnect() { resizeCallbacks.delete(this.callback); }
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resizeCallbacks.clear();
  for (const [name, descriptor] of originals) {
    if (descriptor) Object.defineProperty(Element.prototype, name, descriptor);
    else delete (Element.prototype as unknown as Record<string, unknown>)[name];
  }
  originals.clear();
});

function Frame({ memory, view, label = "" }: { memory: ScrollMemory; view: string; label?: string }) {
  return (
    <PanelFrame data-testid="frame" scrollMemory={{ memory, key: view }}>
      <div data-view={view}>{label}</div>
    </PanelFrame>
  );
}

function scroller(container: HTMLElement): HTMLElement {
  return container.querySelector("[data-view]")!.parentElement!;
}

/** The person scrolls: the offset changes and the browser reports it. */
function userScroll(element: HTMLElement, top: number) {
  fireEvent.wheel(element);
  element.scrollTop = top;
  fireEvent.scroll(element);
}

function relayout() {
  act(() => {
    for (const callback of resizeCallbacks) callback();
  });
}

it("restores each view's own offset when the view changes, and a never-seen view starts at the top", () => {
  heights = { a: 1000, b: 800 };
  const memory = new ScrollMemory();
  const { container, rerender } = render(<Frame memory={memory} view="a" />);
  const element = scroller(container);
  userScroll(element, 300);

  rerender(<Frame memory={memory} view="b" />);
  expect(element.scrollTop).toBe(0);
  userScroll(element, 120);

  rerender(<Frame memory={memory} view="a" />);
  expect(element.scrollTop).toBe(300);
  rerender(<Frame memory={memory} view="b" />);
  expect(element.scrollTop).toBe(120);
});

it("never moves the scroll when the same view re-renders with changed content", () => {
  heights = { a: 1000 };
  const memory = new ScrollMemory();
  const { container, rerender } = render(<Frame memory={memory} view="a" label="first" />);
  const element = scroller(container);
  userScroll(element, 250);
  memory.set("a", 0);

  rerender(<Frame memory={memory} view="a" label="edited" />);
  relayout();
  expect(element.scrollTop).toBe(250);
});

it("clamps a saved offset to the content and reaches it once late content is tall enough", () => {
  heights = { a: 1200, b: 400 };
  const memory = new ScrollMemory();
  const { container, rerender } = render(<Frame memory={memory} view="a" />);
  const element = scroller(container);
  userScroll(element, 900);
  rerender(<Frame memory={memory} view="b" />);

  // A's rows have not mounted yet: the restore goes as far as the content allows.
  heights.a = 500;
  rerender(<Frame memory={memory} view="a" />);
  expect(element.scrollTop).toBe(300);
  // The clamped step is not the person's offset: it is not saved over A's.
  fireEvent.scroll(element);

  heights.a = 1200;
  relayout();
  expect(element.scrollTop).toBe(900);
  // Reached: later growth leaves the scroll alone.
  heights.a = 3000;
  relayout();
  expect(element.scrollTop).toBe(900);
});

it("stops restoring once the person scrolls, and saves where they scrolled to", () => {
  heights = { a: 1200, b: 400 };
  const memory = new ScrollMemory();
  const { container, rerender } = render(<Frame memory={memory} view="a" />);
  const element = scroller(container);
  userScroll(element, 900);
  rerender(<Frame memory={memory} view="b" />);
  heights.a = 500;
  rerender(<Frame memory={memory} view="a" />);

  userScroll(element, 40);
  heights.a = 1200;
  relayout();
  expect(element.scrollTop).toBe(40);
  expect(memory.get("a")).toBe(40);
});

it("gives up waiting for late content after the restore window", () => {
  const now = vi.spyOn(performance, "now").mockReturnValue(1000);
  heights = { a: 1200, b: 400 };
  const memory = new ScrollMemory();
  const { container, rerender } = render(<Frame memory={memory} view="a" />);
  const element = scroller(container);
  userScroll(element, 900);
  rerender(<Frame memory={memory} view="b" />);
  heights.a = 500;
  rerender(<Frame memory={memory} view="a" />);

  now.mockReturnValue(10_000);
  heights.a = 1200;
  relayout();
  expect(element.scrollTop).toBe(300);
});

it("restores the view's offset when a hidden scroller is shown again", () => {
  heights = { a: 1000 };
  const memory = new ScrollMemory();
  const { container } = render(<Frame memory={memory} view="a" />);
  const element = scroller(container);
  userScroll(element, 400);

  // Hidden behind another tab: the browser drops the offset; the zero it reports is not saved.
  shown = false;
  relayout();
  offsets.set(element, 0);
  fireEvent.scroll(element);
  shown = true;
  relayout();
  expect(element.scrollTop).toBe(400);
});

it("keeps the most recently used keys and forgets the oldest", () => {
  const memory = new ScrollMemory(2);
  memory.set("a", 10);
  memory.set("b", 20);
  expect(memory.get("a")).toBe(10);
  memory.set("c", 30);
  expect(memory.get("b")).toBeUndefined();
  expect(memory.get("a")).toBe(10);
  expect(memory.get("c")).toBe(30);
});

it("keeps one session memory per scope, so two Inspectors never share offsets", () => {
  const first = sessionScrollMemory("doc-1#inspector");
  first.set("component:mesh", 120);
  expect(sessionScrollMemory("doc-1#inspector")).toBe(first);
  expect(sessionScrollMemory("doc-2#inspector").get("component:mesh")).toBeUndefined();
});
