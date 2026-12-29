import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { attachGraphTabOrder, focusGraphNode } from "./graph-tab-order";

/**
 * React Flow keeps the nodes in the order they were added (c, a, b); a reader meets them as a, b, c. Node b holds
 * two controls and node c one.
 */
const MARKUP = `
  <button id="before">Before</button>
  <div class="react-flow__nodes">
    <div class="react-flow__node" data-id="c" tabindex="0"><input id="c-field" /></div>
    <div class="react-flow__node" data-id="a" tabindex="0"><span tabindex="-1" id="a-label">A</span></div>
    <div class="react-flow__node" data-id="b" tabindex="0"><input id="b-field" /><button id="b-button">B</button><button disabled>Off</button></div>
  </div>
  <button id="after">After</button>`;

let root: HTMLElement;
let detach: () => void;
const reveal = vi.fn();
const order = vi.fn(() => ["a", "b", "c"]);
const byId = (id: string) => document.getElementById(id)!;
const nodeOf = (id: string) => root.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`)!;
const nextTask = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** Presses Tab on the focused element; true when the browser was left to move the focus. */
function tab(back = false): boolean {
  return document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey: back, bubbles: true, cancelable: true }));
}
const stopsAmongNodes = () =>
  [...root.querySelectorAll<HTMLElement>(".react-flow__nodes *")]
    .filter((element) => element.tabIndex >= 0 && !element.matches(":disabled"))
    .map((element) => element.id || element.dataset.id);

beforeEach(() => {
  root = document.createElement("div");
  root.innerHTML = MARKUP;
  document.body.append(root);
  reveal.mockClear();
  order.mockClear();
  detach = attachGraphTabOrder(root, { order, reveal });
});
afterEach(() => {
  detach();
  root.remove();
});

describe("Tab among graph nodes", () => {
  it("moves from a node to the next one a reader meets, not the next one in the document", () => {
    nodeOf("a").focus();
    expect(tab()).toBe(false);
    expect(document.activeElement).toBe(nodeOf("b"));
  });

  it("leaves the browser to walk a node's own controls, and moves on from the last of them", () => {
    nodeOf("b").focus();
    expect(tab()).toBe(true);
    byId("b-field").focus();
    expect(tab()).toBe(true);
    // The disabled button after it is no stop.
    byId("b-button").focus();
    expect(tab()).toBe(false);
    expect(document.activeElement).toBe(nodeOf("c"));
  });

  it("goes back to the last control of the node before, and from a control to its own node by the browser", () => {
    nodeOf("c").focus();
    expect(tab(true)).toBe(false);
    expect(document.activeElement).toBe(byId("b-button"));
    expect(tab(true)).toBe(true);
    nodeOf("b").focus();
    expect(tab(true)).toBe(false);
    expect(document.activeElement).toBe(nodeOf("a"));
  });

  it.each([
    ["forward from the last node's last control", "c-field", false],
    ["back from the first node", "a", true],
  ])("leaves the canvas %s by the browser's own move, past every stop among the nodes", async (_name, from, back) => {
    (from === "a" ? nodeOf("a") : byId(from)).focus();
    expect(tab(back)).toBe(true);
    // No node or control among the nodes is a stop while the browser picks where the focus goes.
    expect(stopsAmongNodes()).toEqual([]);
    await nextTask();
    expect(stopsAmongNodes()).toEqual(["c", "c-field", "a", "b", "b-field", "b-button"]);
    expect(byId("c-field").hasAttribute("tabindex")).toBe(false);
    expect(nodeOf("a").getAttribute("tabindex")).toBe("0");
  });

  it("enters at the first node a reader meets, and from behind at the last node's last control", async () => {
    byId("before").focus();
    expect(tab()).toBe(true);
    // Where the browser lands: the first node in the document.
    nodeOf("c").focus();
    expect(document.activeElement).toBe(nodeOf("a"));
    await nextTask();

    byId("after").focus();
    expect(tab(true)).toBe(true);
    byId("b-button").focus();
    expect(document.activeElement).toBe(byId("c-field"));
  });

  it("keeps the focus where a pointer or a script put it", async () => {
    byId("before").focus();
    nodeOf("c").focus();
    expect(document.activeElement).toBe(nodeOf("c"));
    // A Tab pressed earlier has had its move: a focus that comes later is not an entry.
    byId("before").focus();
    expect(tab()).toBe(true);
    await nextTask();
    nodeOf("c").focus();
    expect(document.activeElement).toBe(nodeOf("c"));
  });

  it("asks the host for a node that is next but not on the canvas, and focuses it once it is", () => {
    order.mockReturnValueOnce(["a", "b", "c", "far"]);
    byId("c-field").focus();
    expect(tab()).toBe(false);
    expect(reveal.mock.calls).toEqual([["far", "first"]]);
    expect(document.activeElement).toBe(byId("c-field"));

    expect(focusGraphNode(root, "far", "first")).toBe(false);
    root.querySelector(".react-flow__nodes")!.insertAdjacentHTML("beforeend", '<div class="react-flow__node" data-id="far" tabindex="0"><input id="far-field" /></div>');
    expect(focusGraphNode(root, "far", "last")).toBe(true);
    expect(document.activeElement).toBe(byId("far-field"));
  });

  it("leaves Tab alone with a command modifier, from a control that is no stop, and once detached", () => {
    nodeOf("a").focus();
    expect(document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", ctrlKey: true, bubbles: true, cancelable: true }))).toBe(true);
    byId("a-label").focus();
    expect(tab()).toBe(true);
    detach();
    nodeOf("a").focus();
    expect(tab()).toBe(true);
    expect(document.activeElement).toBe(nodeOf("a"));
  });
});
