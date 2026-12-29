import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useRef, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useGridTabStop } from "./use-grid-tab-stop";

const KEYS = Array.from({ length: 30 }, (_, index) => `t${index}`);
const COLUMNS = 3;

/** Thirty tiles, three across, of which a window of four rows is mounted; Home and End move the window as scrolling does. */
function Grid({ selected }: { selected?: string }) {
  const scroller = useRef<HTMLDivElement>(null);
  const [first, setFirst] = useState(0);
  const mounted = KEYS.slice(first, first + 12);
  const grid = useGridTabStop(scroller, KEYS, mounted, (key) => key === selected);
  return (
    <div
      ref={(element) => {
        scroller.current = element;
        if (element) Object.defineProperty(element, "scrollTop", { configurable: true, get: () => 0, set: (top: number) => setFirst(top > 0 ? 18 : 0) });
        if (element) Object.defineProperty(element, "scrollHeight", { configurable: true, get: () => 1000 });
      }}
      data-testid="grid" tabIndex={-1} onFocus={grid.onFocus} onKeyDown={grid.onKeyDown}
    >
      {mounted.map((key) => <button key={key} data-grid-key={key} tabIndex={grid.stop === key ? 0 : -1}>{key}</button>)}
    </div>
  );
}

const stops = () => screen.getAllByRole("button").filter((tile) => tile.tabIndex === 0).map((tile) => tile.textContent);
const focused = () => document.activeElement?.textContent;
const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key });

describe("useGridTabStop", () => {
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const index = KEYS.indexOf(this.dataset.gridKey ?? "");
      return new DOMRect((index % COLUMNS) * 100, Math.floor(index / COLUMNS) * 100, 90, 90);
    });
  });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });

  it("has one Tab stop: the first tile, a selected one, then the one last focused", () => {
    const { rerender } = render(<Grid />);
    expect(stops()).toEqual(["t0"]);
    rerender(<Grid selected="t4" />);
    expect(stops()).toEqual(["t4"]);
    act(() => screen.getByText("t7").focus());
    expect(stops()).toEqual(["t7"]);
  });

  it("moves along and across rows, and stays at the ends", () => {
    render(<Grid />);
    act(() => screen.getByText("t0").focus());
    press("ArrowLeft");
    press("ArrowUp");
    expect(focused()).toBe("t0");
    press("ArrowRight");
    press("ArrowDown");
    expect(focused()).toBe("t4");
    press("ArrowUp");
    expect(focused()).toBe("t1");
    expect(stops()).toEqual(["t1"]);
    fireEvent.keyDown(document.activeElement!, { key: "ArrowRight", altKey: true });
    expect(focused()).toBe("t1");
  });

  it("reaches the last tile with End though it was not mounted, and the first again with Home", async () => {
    render(<Grid />);
    act(() => screen.getByText("t0").focus());
    press("End");
    await vi.waitFor(() => expect(focused()).toBe("t29"));
    press("Home");
    await vi.waitFor(() => expect(focused()).toBe("t0"));
  });

  it("goes from the grid itself, which a rename leaves focused, to its tile", () => {
    render(<Grid selected="t4" />);
    act(() => screen.getByTestId("grid").focus());
    press("ArrowDown");
    expect(focused()).toBe("t4");
  });
});
