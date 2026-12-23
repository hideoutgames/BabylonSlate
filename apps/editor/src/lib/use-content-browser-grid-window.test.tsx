import { useLayoutEffect, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useContentBrowserGridWindow } from "./use-content-browser-grid-window";
import {
  CONTENT_BROWSER_GRID_GAP_PX,
  CONTENT_BROWSER_GRID_PAD_PX,
  CONTENT_BROWSER_TILE_HEIGHT_PX,
  CONTENT_BROWSER_TILE_WIDTH_PX,
} from "./content-browser-grid";

afterEach(() => {
  cleanup();
});

const clientWidthDescriptor = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  "clientWidth",
);
const clientHeightDescriptor = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  "clientHeight",
);

function stubGridSize(width: number, height: number) {
  Object.defineProperty(HTMLElement.prototype, "clientWidth", {
    configurable: true,
    get() {
      if (
        (this as HTMLElement).getAttribute?.("data-testid") ===
        "content-browser-asset-grid"
      ) {
        return width;
      }
      return clientWidthDescriptor?.get?.call(this) ?? 0;
    },
  });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", {
    configurable: true,
    get() {
      if (
        (this as HTMLElement).getAttribute?.("data-testid") ===
        "content-browser-asset-grid"
      ) {
        return height;
      }
      return clientHeightDescriptor?.get?.call(this) ?? 0;
    },
  });
}

afterEach(() => {
  if (clientWidthDescriptor) {
    Object.defineProperty(HTMLElement.prototype, "clientWidth", clientWidthDescriptor);
  }
  if (clientHeightDescriptor) {
    Object.defineProperty(
      HTMLElement.prototype,
      "clientHeight",
      clientHeightDescriptor,
    );
  }
});

function GridHarness({
  count,
  hidden = false,
  layout = "docked",
  view = "assets",
}: {
  count: number;
  /** The folder, search and filters the grid shows. */
  view?: string;
  hidden?: boolean;
  /** Keys the scroller, as the Content Browser keys its panes by layout. */
  layout?: "docked" | "phone";
}) {
  const { attachScroller, slice } = useContentBrowserGridWindow(count, hidden, view);
  const [mounted, setMounted] = useState(0);
  useLayoutEffect(() => {
    setMounted(slice.lastIndex - slice.firstIndex);
  }, [slice.firstIndex, slice.lastIndex]);
  return (
    <div key={layout} ref={attachScroller} data-testid="content-browser-asset-grid">
      <span data-testid="mounted-count">{mounted}</span>
      {Array.from({ length: slice.lastIndex - slice.firstIndex }, (_, offset) => {
        const index = slice.firstIndex + offset;
        return (
          <div key={index} data-testid={`content-item-assets/tex-${index}.hasset`} />
        );
      })}
    </div>
  );
}

describe("useContentBrowserGridWindow", () => {
  it("mounts every tile when the grid viewport is 0", () => {
    render(<GridHarness count={80} />);
    expect(
      document.querySelectorAll('[data-testid^="content-item-"]').length,
    ).toBe(80);
  });

  it("mounts only viewport-near tiles for a large folder", () => {
    stubGridSize(
      CONTENT_BROWSER_GRID_PAD_PX * 2 +
        CONTENT_BROWSER_TILE_WIDTH_PX * 4 +
        CONTENT_BROWSER_GRID_GAP_PX * 3,
      CONTENT_BROWSER_GRID_PAD_PX * 2 +
        CONTENT_BROWSER_TILE_HEIGHT_PX * 2 +
        CONTENT_BROWSER_GRID_GAP_PX,
    );
    render(<GridHarness count={300} />);
    const mounted = document.querySelectorAll(
      '[data-testid^="content-item-"]',
    ).length;
    expect(mounted).toBeGreaterThan(0);
    expect(mounted).toBeLessThan(80);
    expect(
      document.querySelector('[data-testid="content-item-assets/tex-0.hasset"]'),
    ).toBeTruthy();
    expect(
      document.querySelector(
        '[data-testid="content-item-assets/tex-299.hasset"]',
      ),
    ).toBeNull();
  });

  // Four columns and two rows visible.
  const FOUR_COLUMNS_WIDE =
    CONTENT_BROWSER_GRID_PAD_PX * 2 +
    CONTENT_BROWSER_TILE_WIDTH_PX * 4 +
    CONTENT_BROWSER_GRID_GAP_PX * 3;
  const TWO_ROWS_HIGH =
    CONTENT_BROWSER_GRID_PAD_PX * 2 +
    CONTENT_BROWSER_TILE_HEIGHT_PX * 2 +
    CONTENT_BROWSER_GRID_GAP_PX;

  /** Scroll offset of this many rows, gaps included. */
  const rows = (count: number) =>
    Math.round(count * (CONTENT_BROWSER_TILE_HEIGHT_PX + CONTENT_BROWSER_GRID_GAP_PX));

  function mountedRange(): [number, number] {
    const indices = Array.from(
      document.querySelectorAll('[data-testid^="content-item-"]'),
      (tile) =>
        Number(/tex-(\d+)\./.exec(tile.getAttribute("data-testid") ?? "")![1]),
    );
    return [Math.min(...indices), Math.max(...indices)];
  }

  function scrollGridTo(scrollTop: number) {
    const grid = screen.getByTestId("content-browser-asset-grid");
    grid.scrollTop = scrollTop;
    fireEvent.scroll(grid);
  }

  it("mounts the tiles around the scroll position, including overscan rows", () => {
    stubGridSize(FOUR_COLUMNS_WIDE, TWO_ROWS_HIGH);
    render(<GridHarness count={300} />);
    // Rows 0-2 are in view plus four overscan rows below.
    expect(mountedRange()).toEqual([0, 27]);

    scrollGridTo(rows(0.7));
    expect(mountedRange()).toEqual([0, 27]);

    // The viewport bottom enters the fourth row.
    scrollGridTo(rows(0.98));
    expect(mountedRange()).toEqual([0, 31]);

    // Row 5 is at the top: one overscan row above leaves row 0 behind.
    scrollGridTo(rows(5.4));
    expect(mountedRange()).toEqual([4, 47]);

    scrollGridTo(0);
    expect(mountedRange()).toEqual([0, 27]);
  });

  it("starts another folder or search at its first tile, also when it changed while hidden", () => {
    stubGridSize(FOUR_COLUMNS_WIDE, TWO_ROWS_HIGH);
    const { rerender } = render(<GridHarness count={300} view="assets" />);
    const scrollTop = () => screen.getByTestId("content-browser-asset-grid").scrollTop;
    scrollGridTo(rows(5.4));
    // More items in the same view keep its place.
    rerender(<GridHarness count={301} view="assets" />);
    expect(mountedRange()).toEqual([4, 47]);
    rerender(<GridHarness count={301} view="assets/Characters" />);
    expect([scrollTop(), mountedRange()]).toEqual([0, [0, 27]]);

    scrollGridTo(rows(5.4));
    rerender(<GridHarness count={301} view="assets/Characters" hidden />);
    rerender(<GridHarness count={301} view="assets/Props" hidden />);
    rerender(<GridHarness count={301} view="assets/Props" />);
    expect([scrollTop(), mountedRange()]).toEqual([0, [0, 27]]);
  });

  it("windows the new scroller after a layout switch replaces it", () => {
    const observed = new Map<Element, () => void>();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        private readonly elements = new Set<Element>();
        private readonly callback: () => void;
        constructor(callback: () => void) {
          this.callback = callback;
        }
        observe(element: Element) {
          this.elements.add(element);
          observed.set(element, this.callback);
        }
        disconnect() {
          for (const element of this.elements) observed.delete(element);
        }
      },
    );
    try {
      stubGridSize(FOUR_COLUMNS_WIDE, TWO_ROWS_HIGH);
      const view = render(<GridHarness count={300} />);
      const docked = screen.getByTestId("content-browser-asset-grid");
      view.rerender(<GridHarness count={300} layout="phone" />);
      const phone = screen.getByTestId("content-browser-asset-grid");
      expect(phone).not.toBe(docked);

      // A browser reports the element that left the page once more, at 0 x 0.
      Object.defineProperties(docked, { clientWidth: { value: 0 }, clientHeight: { value: 0 } });
      act(() => { for (const notify of [...observed.values()]) notify(); });
      expect(mountedRange()).toEqual([0, 27]);
      scrollGridTo(rows(5.4));
      expect(mountedRange()).toEqual([4, 47]);
      expect([...observed.keys()]).toEqual([phone]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("re-windows as soon as a resize changes the column count", () => {
    let notifyResize = () => {};
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          notifyResize = callback;
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    try {
      stubGridSize(FOUR_COLUMNS_WIDE, TWO_ROWS_HIGH);
      render(<GridHarness count={300} />);
      expect(mountedRange()).toEqual([0, 27]);

      stubGridSize(
        CONTENT_BROWSER_GRID_PAD_PX * 2 +
          CONTENT_BROWSER_TILE_WIDTH_PX * 2 +
          CONTENT_BROWSER_GRID_GAP_PX,
        TWO_ROWS_HIGH,
      );
      act(() => notifyResize());
      expect(mountedRange()).toEqual([0, 13]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
