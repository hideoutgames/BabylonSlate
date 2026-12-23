import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { GraphEditor } from "./graph-editor";
import type { GraphDocument } from "./graph-types";

afterEach(cleanup);

const graph: GraphDocument = {
  nodes: [{ id: "a", type: "test.a", position: { x: 0, y: 0 }, data: { title: "A", __pins: [] } }],
  edges: [],
};

async function renderNode() {
  const onChange = vi.fn();
  const { container } = render(<GraphEditor initialGraph={graph} onChange={onChange} />);
  const node = await waitFor(() => {
    const found = container.querySelector<HTMLElement>('.react-flow__node[data-id="a"]');
    expect(found?.classList.contains("draggable")).toBe(true);
    return found!;
  });
  const clicks: EventTarget[] = [];
  node.addEventListener("click", (event) => clicks.push(event.target!));
  const position = () => (onChange.mock.calls.at(-1)?.[0] as GraphDocument | undefined)?.nodes[0]!.position ?? graph.nodes[0]!.position;
  return { node, clicks, position };
}

/** React Flow's drags (d3-drag) follow the press's window. */
function mouse(target: EventTarget, type: string, clientX: number, clientY: number): void {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX, clientY });
  Object.defineProperty(event, "view", { value: window });
  target.dispatchEvent(event);
}

function touch(target: Element, type: string, clientX: number, clientY: number): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const finger = { identifier: 1, target, clientX, clientY };
  Object.assign(event, { touches: type === "touchend" ? [] : [finger], changedTouches: [finger] });
  target.dispatchEvent(event);
  return event;
}

it("takes a press that slips a few pixels as a click on the node, and a longer move as its drag", async () => {
  const { node, clicks, position } = await renderNode();
  act(() => {
    mouse(node, "mousedown", 10, 10);
    mouse(window, "mousemove", 13, 12);
    mouse(window, "mouseup", 13, 12);
    mouse(node, "click", 13, 12);
  });
  expect(position()).toEqual({ x: 0, y: 0 });
  expect(clicks).toEqual([node]);
  act(() => {
    mouse(node, "mousedown", 10, 10);
    mouse(window, "mousemove", 20, 10);
    mouse(window, "mousemove", 60, 40);
    mouse(window, "mouseup", 60, 40);
  });
  expect(position().x).toBeGreaterThan(0);
});

it("keeps a finger's roll during a tap from React Flow, which would drag the node and cancel the touch", async () => {
  const { node, position } = await renderNode();
  let rolled!: Event;
  act(() => {
    touch(node, "touchstart", 10, 10);
    rolled = touch(node, "touchmove", 15, 14);
    touch(node, "touchend", 15, 14);
  });
  expect(rolled.defaultPrevented).toBe(false);
  expect(position()).toEqual({ x: 0, y: 0 });
  act(() => {
    touch(node, "touchstart", 10, 10);
    touch(node, "touchmove", 15, 14);
    touch(node, "touchmove", 40, 10);
    touch(node, "touchmove", 60, 30);
    touch(node, "touchend", 60, 30);
  });
  expect(position().x).toBeGreaterThan(0);
});
