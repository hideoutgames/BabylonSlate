import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { IDockviewPanelProps } from "dockview-react";
import { TREE_ROW_HEIGHT, WINDOWED_SLICE_OVERSCAN } from "@haptic/editor-kit";
import { OutputLogPanel } from "./output-log-panel";

const log = vi.hoisted(() => ({ lines: Array.from({ length: 500 }, (_, i) => `log line ${i}`), clear: vi.fn() }));

vi.mock("../context/play-context", () => ({
  useOutputLog: () => ({ lines: log.lines, clear: log.clear }),
  useOutputLogWindow: () => {},
}));
vi.mock("../lib/use-dock-panel-shown", () => ({ useDockPanelShown: () => true }));

const VIEWPORT = '[data-slot="scroll-area-viewport"]';

function stubScrollViewportHeight(height: number): () => void {
  const descriptor = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    "clientHeight",
  );
  Object.defineProperty(HTMLElement.prototype, "clientHeight", {
    configurable: true,
    get() {
      if ((this as HTMLElement).matches?.(VIEWPORT)) {
        return height;
      }
      return descriptor?.get?.call(this) ?? 0;
    },
  });
  return () => {
    if (descriptor) {
      Object.defineProperty(HTMLElement.prototype, "clientHeight", descriptor);
    }
  };
}

describe("OutputLogPanel", () => {
  it("opens a readable selected log message without expanding every row", () => {
    render(<OutputLogPanel {...({} as IDockviewPanelProps)} />);
    fireEvent.click(screen.getAllByTestId("output-log-line")[0]!);
    const details = within(screen.getByRole("region", { name: "Log Details" }));
    expect(details.getByText("log line 0")).toBeTruthy();
    expect(details.getByRole("button", { name: "Copy" })).toBeTruthy();
  });
  afterEach(() => {
    cleanup();
  });

  it("opens on the newest line, and its rows scroll in their own area above the details", () => {
    const restore = stubScrollViewportHeight(280);
    const height = Object.getOwnPropertyDescriptor(Element.prototype, "scrollHeight")!;
    Object.defineProperty(Element.prototype, "scrollHeight", {
      configurable: true, get(this: Element) { return this.matches(VIEWPORT) ? log.lines.length * TREE_ROW_HEIGHT : 0; },
    });
    try {
      const panel = () => <OutputLogPanel {...({} as IDockviewPanelProps)} />;
      const view = render(panel());
      const viewport = document.querySelector<HTMLElement>(VIEWPORT)!;
      expect(viewport.scrollTop).toBe(500 * TREE_ROW_HEIGHT);
      fireEvent.scroll(viewport);
      expect(screen.queryByText("log line 499")).toBeTruthy();
      expect(screen.queryByText("log line 0")).toBeNull();
      // A new error is in view as it arrives.
      log.lines = [...log.lines, "Error: boom"];
      view.rerender(panel());
      expect(viewport.scrollTop).toBe(501 * TREE_ROW_HEIGHT);
      // Without a bounded height of its own the area would grow with the log and mount every row.
      expect(viewport.closest('[data-slot="scroll-area"]')!.parentElement!.className).toContain("flex h-full");
    } finally {
      log.lines = log.lines.slice(0, 500);
      Object.defineProperty(Element.prototype, "scrollHeight", height);
      restore();
    }
  });

  it("empties the log from Clear, and the message that was open does not open again when it recurs", () => {
    const lines = log.lines;
    const panel = () => <OutputLogPanel {...({} as IDockviewPanelProps)} />;
    try {
      const view = render(panel());
      fireEvent.click(screen.getAllByTestId("output-log-line")[0]!);
      log.clear.mockImplementation(() => { log.lines = []; });
      fireEvent.click(screen.getByRole("button", { name: "Clear" }));
      expect(log.clear).toHaveBeenCalledTimes(1);
      view.rerender(panel());
      expect(screen.getByText("No Log Output")).toBeTruthy();
      expect((screen.getByRole("button", { name: "Clear" }) as HTMLButtonElement).disabled).toBe(true);
      log.lines = ["log line 0"];
      view.rerender(panel());
      expect(screen.getAllByTestId("output-log-line")).toHaveLength(1);
      expect(screen.queryByRole("region", { name: "Log Details" })).toBeNull();
    } finally {
      log.lines = lines;
      log.clear.mockReset();
    }
  });

  it("windows 500 log lines to the viewport plus overscan", () => {
    const restore = stubScrollViewportHeight(280);
    try {
      render(<OutputLogPanel {...({} as IDockviewPanelProps)} />);
      const mounted = screen.getAllByTestId("output-log-line");
      expect(mounted.length).toBeGreaterThan(0);
      expect(mounted.length).toBeLessThan(40);
      expect(mounted.length).toBeLessThanOrEqual(
        Math.ceil(280 / TREE_ROW_HEIGHT) + WINDOWED_SLICE_OVERSCAN * 2,
      );
      expect(screen.queryByText("log line 0")).toBeTruthy();
      expect(screen.queryByText("log line 499")).toBeNull();
    } finally {
      restore();
    }
  });
});
