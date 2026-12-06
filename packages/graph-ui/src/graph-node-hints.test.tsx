import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { TooltipProvider } from "@haptic/ui/components/tooltip";
import { DocumentationContext, type DocumentationHost, type DocumentationTarget } from "@haptic/editor-kit";
import { GraphEditor } from "./graph-editor";
import type { GraphDocument, SerializedPin } from "./graph-types";

afterEach(() => cleanup());

// jsdom has no PointerEvent: without one a pointer event carries no modifier keys.
if (typeof window !== "undefined" && typeof window.PointerEvent === "undefined") {
  window.PointerEvent = class extends MouseEvent {
    readonly pointerType: string;
    constructor(type: string, init?: PointerEventInit) {
      super(type, init);
      this.pointerType = init?.pointerType ?? "";
    }
  } as unknown as typeof PointerEvent;
}

const pins: SerializedPin[] = [
  { id: "execIn", name: "exec", kind: "exec", direction: "in", type: { kind: "exec" } },
  { id: "message", name: "Message", kind: "data", direction: "in", type: { kind: "string" } },
  { id: "severity", name: "Severity", kind: "data", direction: "in", type: { kind: "string" } },
  { id: "execOut", name: "then", kind: "exec", direction: "out", type: { kind: "exec" } },
];

function graph(): GraphDocument {
  return {
    nodes: [
      { id: "log", type: "debug.log", position: { x: 0, y: 0 }, data: { title: "Log", __nodeType: "debug.log", __pins: pins } },
      { id: "other", type: "flow.branch", position: { x: 400, y: 0 }, data: { title: "Branch", __nodeType: "flow.branch", __pins: pins.slice(0, 1) } },
    ],
    edges: [],
  };
}

const opened: DocumentationTarget[] = [];
const docs: DocumentationHost = {
  canOpen: (target) => target.kind === "node" && target.nodeId === "debug.log",
  open: (target) => opened.push(target),
  gesture: (event) => (event.altKey && event.button === 0 ? { newTab: event.shiftKey } : null),
  selectionKey: (event) => (event.key === "F1" ? { newTab: event.shiftKey } : null),
  nodeSummary: (graph, nodeId) => (graph === "script" && nodeId === "debug.log" ? "Writes a message to the Output Log." : undefined),
  pinDescription: (graph, nodeId, direction, label) =>
    graph === "script" && nodeId === "debug.log" && direction === "in" && label === "Message" ? "Text written to the Output Log." : undefined,
};
const openTip = () => document.querySelector('[data-slot="tooltip-content"][data-open]');

function tap(element: Element) {
  fireEvent.pointerDown(element, { pointerType: "touch" });
  fireEvent.click(element);
}

describe("graph node and pin tooltips", () => {
  it("explain a node and a pin with the descriptions of the node's documentation page", () => {
    const { container } = render(
      <DocumentationContext.Provider value={docs}>
        <TooltipProvider>
          <GraphEditor initialGraph={graph()} documentation={{ graph: "script" }} />
        </TooltipProvider>
      </DocumentationContext.Provider>,
    );
    const title = container.querySelector('[data-id="log"] [data-node-title-hint]')!;
    expect(title.closest("[data-label-hint]")).toBeTruthy();
    // A node title carries no underline; its tooltip is expected.
    expect(title.closest("[data-label-hint]")!.className).not.toContain("decoration-dotted");
    tap(title);
    expect(openTip()?.textContent).toBe("Writes a message to the Output Log.");
    tap(title);
    expect(openTip()).toBeNull();

    // A node without a description keeps a plain title.
    expect(container.querySelector('[data-id="other"] [data-node-title-hint]')).toBeNull();

    const message = container.querySelector('[data-id="log"] [data-pin-label="Message"]')!;
    expect(message.closest("[data-label-hint]")).toBeTruthy();
    tap(message);
    expect(openTip()?.textContent).toBe("Text written to the Output Log.");
    expect(container.querySelector('[data-id="log"] [data-pin-label="Severity"]')!.closest("[data-label-hint]")).toBeNull();
  });

  it("opens a node's page on Alt+Click without selecting it, and leaves nodes without a page alone", () => {
    opened.length = 0;
    const { container } = render(
      <DocumentationContext.Provider value={docs}>
        <TooltipProvider>
          <GraphEditor initialGraph={graph()} documentation={{ graph: "script" }} />
        </TooltipProvider>
      </DocumentationContext.Provider>,
    );
    const log = container.querySelector('[data-id="log"]')!;
    fireEvent.pointerDown(log, { altKey: true, button: 0, pointerType: "mouse", clientX: 5, clientY: 5 });
    fireEvent.click(log, { altKey: true, button: 0, clientX: 5, clientY: 5 });
    expect(opened).toEqual([{ kind: "node", graph: "script", nodeId: "debug.log" }]);
    expect(log.classList.contains("selected")).toBe(false);

    const other = container.querySelector('[data-id="other"]')!;
    fireEvent.pointerDown(other, { altKey: true, button: 0, pointerType: "mouse" });
    fireEvent.click(other, { altKey: true, button: 0 });
    expect(opened).toHaveLength(1);
  });
});
