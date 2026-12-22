import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GraphEditor } from "./graph-editor";
import type { GraphDocument } from "./graph-types";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const graph: GraphDocument = {
  nodes: [
    { id: "a", type: "test.a", position: { x: 0, y: 0 }, data: { title: "A", __pins: [] } },
    { id: "b", type: "test.b", position: { x: 400, y: 0 }, data: { title: "B", __pins: [] } },
  ],
  edges: [],
};

/** React Flow's drags (d3-drag) follow the press's window. */
function mouse(target: EventTarget, type: string, clientX: number, clientY: number): void {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX, clientY });
  Object.defineProperty(event, "view", { value: window });
  target.dispatchEvent(event);
}

describe("clicks after a drag on the graph", () => {
  it("takes the click that ends a node drag and none of the next press, however late the page's timers run", async () => {
    const { container } = render(<GraphEditor initialGraph={graph} onChange={() => undefined} />);
    const node = await waitFor(() => {
      const found = container.querySelector<HTMLElement>('.react-flow__node[data-id="a"]');
      expect(found?.classList.contains("draggable")).toBe(true);
      return found!;
    });
    const other = container.querySelector<HTMLElement>('.react-flow__node[data-id="b"]')!;
    const clicked: EventTarget[] = [];
    const record = (event: Event) => clicked.push(event.target!);
    document.addEventListener("click", record, true);
    // The page is busy: no timer runs between the drag's end and the next click.
    vi.useFakeTimers();
    try {
      act(() => {
        mouse(node, "mousedown", 10, 10);
        mouse(window, "mousemove", 60, 40);
        mouse(window, "mousemove", 90, 70);
        mouse(window, "mouseup", 90, 70);
        mouse(node, "click", 90, 70);
      });
      expect(clicked).toEqual([]);
      act(() => {
        other.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 410, clientY: 10 }));
        mouse(other, "mousedown", 410, 10);
        mouse(window, "mouseup", 410, 10);
        mouse(other, "click", 410, 10);
      });
      expect(clicked).toEqual([other]);
    } finally {
      document.removeEventListener("click", record, true);
    }
  });
});
