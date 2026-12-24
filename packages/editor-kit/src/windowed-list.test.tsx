import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { Profiler } from "react";
import { ScrollArea } from "@haptic/ui/components/scroll-area";
import { HIDDEN_VIEWPORT_HEIGHT, WINDOWED_SLICE_OVERSCAN } from "./windowed-slice";
import {
  WindowedList,
} from "./windowed-list";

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

function renderList(itemCount: number, rowHeight: number) {
  return render(
    <ScrollArea>
      <WindowedList itemCount={itemCount} rowHeight={rowHeight}>
        {(index) => (
          <div data-testid={`windowed-row-${index}`}>{index}</div>
        )}
      </WindowedList>
    </ScrollArea>,
  );
}

function stubNativeScrollerHeight(testId: string, height: number): () => void {
  const descriptor = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    "clientHeight",
  );
  Object.defineProperty(HTMLElement.prototype, "clientHeight", {
    configurable: true,
    get() {
      if ((this as HTMLElement).getAttribute?.("data-testid") === testId) {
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

describe("WindowedList", () => {
  afterEach(() => {
    cleanup();
  });

  it("lets row slots pan vertically instead of taking the default touch action", () => {
    const { getByTestId } = renderList(2, 28);
    expect(getByTestId("windowed-row-0").parentElement?.className).toMatch(
      /touch-pan-y/,
    );
  });

  it("mounts every row when the scroll viewport height is 0", () => {
    const { queryByTestId } = renderList(80, 28);
    expect(queryByTestId("windowed-row-0")).toBeTruthy();
    expect(queryByTestId("windowed-row-79")).toBeTruthy();
    expect(
      document.querySelectorAll('[data-testid^="windowed-row-"]').length,
    ).toBe(80);
  });

  it("positions rows by per-row heights", () => {
    const { getByTestId } = render(
      <ScrollArea>
        <WindowedList itemCount={3} rowHeight={(index) => (index === 0 ? 28 : 44)}>
          {(index) => <div data-testid={`windowed-row-${index}`}>{index}</div>}
        </WindowedList>
      </ScrollArea>,
    );
    const slot = (index: number) => getByTestId(`windowed-row-${index}`).parentElement!;
    expect(slot(0).style.height).toBe("28px");
    expect(slot(1).style.top).toBe("28px");
    expect(slot(2).style.top).toBe("72px");
    expect(slot(0).parentElement!.style.height).toBe("116px");
  });

  it("never renders rows past the first window before measuring a 500-row list", () => {
    const restore = stubScrollViewportHeight(280);
    const rendered = new Set<number>();
    try {
      render(
        <ScrollArea>
          <WindowedList itemCount={500} rowHeight={28}>
            {(index) => {
              rendered.add(index);
              return <div data-testid={`windowed-row-${index}`}>{index}</div>;
            }}
          </WindowedList>
        </ScrollArea>,
      );
      expect(Math.max(...rendered)).toBeLessThan(
        Math.ceil(HIDDEN_VIEWPORT_HEIGHT / 28) + WINDOWED_SLICE_OVERSCAN,
      );
    } finally {
      restore();
    }
  });

  it("mounts only viewport-near rows plus overscan for a 500-row list", () => {
    const restore = stubScrollViewportHeight(280);
    try {
      const { queryByTestId } = renderList(500, 28);
      const mounted = document.querySelectorAll(
        '[data-testid^="windowed-row-"]',
      );
      expect(mounted.length).toBeGreaterThan(0);
      expect(mounted.length).toBeLessThan(40);
      expect(mounted.length).toBeLessThanOrEqual(
        Math.ceil(280 / 28) + WINDOWED_SLICE_OVERSCAN * 2,
      );
      expect(queryByTestId("windowed-row-0")).toBeTruthy();
      expect(queryByTestId("windowed-row-499")).toBeNull();
    } finally {
      restore();
    }
  });

  it("windows against a native overflow-y-auto ancestor when ScrollArea is absent", () => {
    const restore = stubNativeScrollerHeight("native-scroller", 280);
    try {
      const { queryByTestId } = render(
        <div
          data-testid="native-scroller"
          style={{ overflowY: "auto", height: 280 }}
        >
          <WindowedList itemCount={500} rowHeight={28}>
            {(index) => (
              <div data-testid={`windowed-row-${index}`}>{index}</div>
            )}
          </WindowedList>
        </div>,
      );
      const mounted = document.querySelectorAll(
        '[data-testid^="windowed-row-"]',
      );
      expect(mounted.length).toBeGreaterThan(0);
      expect(mounted.length).toBeLessThan(40);
      expect(queryByTestId("windowed-row-0")).toBeTruthy();
      expect(queryByTestId("windowed-row-499")).toBeNull();
    } finally {
      restore();
    }
  });
});

describe("WindowedList scrolling", () => {
  afterEach(() => {
    cleanup();
  });

  function mountedRange(): [number, number] {
    const indices = [
      ...document.querySelectorAll('[data-testid^="windowed-row-"]'),
    ].map((row) => Number(row.textContent));
    return [Math.min(...indices), Math.max(...indices)];
  }

  it("mounts the rows around the scroll position, including overscan rows", () => {
    const restore = stubNativeScrollerHeight("native-scroller", 280);
    try {
      const { getByTestId } = render(
        <div data-testid="native-scroller" style={{ overflowY: "auto" }}>
          <WindowedList itemCount={500} rowHeight={28}>
            {(index) => (
              <div data-testid={`windowed-row-${index}`}>{index}</div>
            )}
          </WindowedList>
        </div>,
      );
      const scroller = getByTestId("native-scroller");
      const scrollTo = (top: number) => {
        scroller.scrollTop = top;
        fireEvent.scroll(scroller);
      };
      // Ten 28px rows fill the viewport, plus four overscan rows.
      expect(mountedRange()).toEqual([0, 13]);
      scrollTo(30);
      expect(mountedRange()).toEqual([0, 15]);
      scrollTo(50);
      expect(mountedRange()).toEqual([0, 15]);
      scrollTo(200);
      expect(mountedRange()).toEqual([3, 21]);
      scrollTo(0);
      expect(mountedRange()).toEqual([0, 13]);
    } finally {
      restore();
    }
  });

  it("windows from its own top when other content comes before it in the scroll region", () => {
    const restore = stubNativeScrollerHeight("native-scroller", 280);
    const rects = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      // A 300px header, then the 500 rows, scrolled inside a region at the page's top.
      const scroller = this.closest('[data-testid="native-scroller"]')!;
      return this === scroller ? new DOMRect(0, 0, 200, 280) : new DOMRect(0, 300 - scroller.scrollTop, 200, 14_000);
    });
    try {
      const { getByTestId } = render(
        <div data-testid="native-scroller" style={{ overflowY: "auto" }}>
          <p>Header</p>
          <WindowedList itemCount={500} rowHeight={28}>
            {(index) => <div data-testid={`windowed-row-${index}`}>{index}</div>}
          </WindowedList>
        </div>,
      );
      const scroller = getByTestId("native-scroller");
      const scrollTo = (top: number) => {
        scroller.scrollTop = top;
        fireEvent.scroll(scroller);
      };
      // At 300px the first row is at the region's top; ten fill it, plus four overscan rows.
      scrollTo(300);
      expect(mountedRange()).toEqual([0, 13]);
      scrollTo(300 + 20 * 28);
      expect(mountedRange()).toEqual([16, 33]);
    } finally {
      rects.mockRestore();
      restore();
    }
  });

  it("re-renders only for scrolls that change the mounted rows", () => {
    const restore = stubNativeScrollerHeight("native-scroller", 280);
    try {
      let commits = 0;
      const { getByTestId } = render(
        <Profiler id="list" onRender={() => { commits += 1; }}>
          <div data-testid="native-scroller" style={{ overflowY: "auto" }}>
            <WindowedList itemCount={500} rowHeight={28}>
              {(index) => (
                <div data-testid={`windowed-row-${index}`}>{index}</div>
              )}
            </WindowedList>
          </div>
        </Profiler>,
      );
      const scroller = getByTestId("native-scroller");
      const scrollTo = (top: number) => {
        scroller.scrollTop = top;
        fireEvent.scroll(scroller);
      };
      scrollTo(30);
      expect(mountedRange()).toEqual([0, 15]);
      // React may render once more after a commit to confirm an unchanged
      // state; later unchanged updates skip rendering.
      scrollTo(33);
      const settled = commits;
      // Scrolls inside the second row keep the same rows mounted.
      for (const top of [35, 40, 45, 50, 55]) scrollTo(top);
      expect(commits).toBe(settled);
      expect(mountedRange()).toEqual([0, 15]);
      scrollTo(200);
      expect(commits).toBe(settled + 1);
      expect(mountedRange()).toEqual([3, 21]);
    } finally {
      restore();
    }
  });
});
