import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { TooltipProvider } from "@haptic/ui/components/tooltip";
import { DocumentationContext, type DocumentationHost, type DocumentationTarget } from "@haptic/editor-kit";
import { GraphEditor, type GraphEditorProps } from "./graph-editor";
import { GraphInteractionSettingsContext } from "./graph-interaction-settings";
import type { GraphDocument, SerializedPin } from "./graph-types";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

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
const pinTips = () => [...document.querySelectorAll('[data-testid="graph-pin-hint"]')];

/** The open pin tooltip's lines: its type, then its description when it has one. */
function pinTipLines(): string[] | null {
  const tips = pinTips();
  expect(tips.length).toBeLessThanOrEqual(1);
  return tips[0] ? [...tips[0].children].map((line) => line.textContent ?? "") : null;
}

function tap(element: Element) {
  fireEvent.pointerDown(element, { pointerType: "touch" });
  fireEvent.click(element);
}

/** A mouse resting on `element` for the canvas's hint delay. */
function hover(element: Element) {
  fireEvent.pointerOver(element, { pointerType: "mouse" });
  act(() => {
    vi.advanceTimersByTime(1000);
  });
}

function handle(container: HTMLElement, nodeId: string, pinId: string): HTMLElement {
  return container.querySelector(`.react-flow__handle[data-nodeid="${nodeId}"][data-handleid="${pinId}"]`)!;
}

function label(container: HTMLElement, nodeId: string, name: string): HTMLElement {
  return container.querySelector(`[data-id="${nodeId}"] [data-pin-label="${name}"]`)!;
}

function renderGraph(props: Partial<GraphEditorProps> & { initialGraph: GraphDocument }, withDocs = true) {
  const editor = (
    <GraphInteractionSettingsContext.Provider
      value={{ assistantEnabled: true, assistantDistance: 48, shakeEnabled: true, tapToConnectEnabled: true }}
    >
      <TooltipProvider>
        <GraphEditor documentation={withDocs ? { graph: "script" } : undefined} {...props} />
      </TooltipProvider>
    </GraphInteractionSettingsContext.Provider>
  );
  return render(withDocs ? <DocumentationContext.Provider value={docs}>{editor}</DocumentationContext.Provider> : editor);
}

describe("graph node tooltips", () => {
  it("explain a node with the summary of the node's documentation page", () => {
    const { container } = renderGraph({ initialGraph: graph() });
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
  });

  it("opens a node's page on Alt+Click without selecting it, and leaves nodes without a page alone", () => {
    opened.length = 0;
    const { container } = renderGraph({ initialGraph: graph() });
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

describe("a node's error badge", () => {
  const errors = (count: number) => Array.from({ length: count }, (_, index) => ({ nodeId: "log", severity: "error", message: `Problem ${index + 1}` }));
  const tipLines = () => [...(openTip()?.children ?? [])].map((line) => line.textContent);
  const badge = (name: string) => screen.getByLabelText(name);
  const tapBadge = (name: string) => {
    fireEvent.pointerDown(badge(name), { pointerType: "touch" });
    fireEvent.click(badge(name), { detail: 1 });
  };

  it("lists the node's errors in order on hover, without warnings or other nodes' errors, until the mouse leaves", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    renderGraph({
      initialGraph: graph(),
      diagnostics: [
        { nodeId: "log", severity: "error", message: "Type mismatch" },
        { nodeId: "log", severity: "warning", message: "Never runs" },
        { nodeId: "other", severity: "error", message: "Not this node" },
        { nodeId: "log", severity: "error", message: "Missing target" },
      ],
    });
    const button = badge("2 Errors");
    expect(button.getAttribute("aria-description")).toBe("Type mismatch\nMissing target");
    expect(tipLines()).toEqual([]);
    fireEvent.pointerEnter(button, { pointerType: "mouse" });
    fireEvent.mouseEnter(button);
    fireEvent.mouseMove(button);
    act(() => {
      vi.advanceTimersByTime(50);
    });
    expect(tipLines()).toEqual(["Type mismatch", "Missing target"]);
    // A click goes to the results and leaves the list up.
    fireEvent.pointerDown(button, { pointerType: "mouse" });
    fireEvent.click(button);
    expect(tipLines()).toHaveLength(2);
    fireEvent.mouseLeave(button);
    act(() => {
      vi.advanceTimersByTime(50);
    });
    expect(tipLines()).toEqual([]);
  });

  it("lists six errors, then says how many more there are", () => {
    const six = ["Problem 1", "Problem 2", "Problem 3", "Problem 4", "Problem 5", "Problem 6"];
    const view = renderGraph({ initialGraph: graph(), diagnostics: errors(6) });
    tapBadge("6 Errors");
    expect(tipLines()).toEqual(six);
    view.unmount();
    renderGraph({ initialGraph: graph(), diagnostics: errors(9) });
    tapBadge("9 Errors");
    expect(tipLines()).toEqual([...six, "3 more errors"]);
  });

  it.each(["touch", "pen"])("toggles on a %s tap, which still navigates, and closes on a press elsewhere", (pointerType) => {
    const onNavigateRequest = vi.fn();
    const { container } = renderGraph({ initialGraph: graph(), diagnostics: errors(1), onNavigateRequest });
    const button = badge("1 Error");
    // As a browser taps: the focus comes before the click, and its made-up mouse leaves after it.
    const press = () => {
      fireEvent.pointerDown(button, { pointerType });
      fireEvent.mouseEnter(button);
      act(() => button.focus());
      fireEvent.click(button, { detail: 1 });
      fireEvent.mouseLeave(button);
    };
    press();
    expect(tipLines()).toEqual(["Problem 1"]);
    expect(onNavigateRequest).toHaveBeenCalledWith({ nodeId: "log" });
    press();
    expect(tipLines()).toEqual([]);
    press();
    expect(tipLines()).toEqual(["Problem 1"]);
    fireEvent.pointerDown(container.querySelector('[data-id="other"]')!, { pointerType });
    expect(tipLines()).toEqual([]);
  });

  it("opens on keyboard focus and closes on Escape or blur", async () => {
    renderGraph({ initialGraph: graph(), diagnostics: errors(1) });
    const button = badge("1 Error");
    act(() => button.focus());
    expect(tipLines()).toEqual(["Problem 1"]);
    fireEvent.keyDown(button, { key: "Escape" });
    expect(tipLines()).toEqual([]);
    act(() => button.blur());
    act(() => button.focus());
    expect(tipLines()).toEqual(["Problem 1"]);
    act(() => button.blur());
    await waitFor(() => expect(tipLines()).toEqual([]));
  });
});

describe("graph pin tooltips", () => {
  it("name every pin's type above its documentation page's description, and nothing below it without one", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { container } = renderGraph({ initialGraph: graph() });

    fireEvent.pointerOver(label(container, "log", "Message"), { pointerType: "mouse" });
    act(() => {
      vi.advanceTimersByTime(999);
    });
    // The canvas waits a second before a pin's tooltip.
    expect(pinTipLines()).toBeNull();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(pinTipLines()).toEqual(["String", "Text written to the Output Log."]);

    fireEvent.pointerOut(label(container, "log", "Message"), { pointerType: "mouse", relatedTarget: container });
    expect(pinTipLines()).toBeNull();

    hover(label(container, "log", "Severity"));
    expect(pinTipLines()).toEqual(["String"]);
  });

  it("draws a Soft pin as a dashed circle, says Soft (Load on Demand) under its type, and leaves Hard pins as they are", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const assetPins: SerializedPin[] = [
      { id: "soft", name: "Soft Cue", kind: "data", direction: "out", type: { kind: "assetRef", assetType: "Audio" }, soft: true },
      { id: "hard", name: "Hard Cue", kind: "data", direction: "out", type: { kind: "assetRef", assetType: "Audio" } },
    ];
    const { container } = renderGraph({ initialGraph: { nodes: [
      { id: "get", type: "demo.cues", position: { x: 0, y: 0 }, data: { title: "Cues", __nodeType: "demo.cues", __pins: assetPins } },
    ], edges: [] } }, false);
    const glyph = (pinId: string) => handle(container, "get", pinId).querySelector("[data-pin-shape]")!;
    expect(glyph("soft").getAttribute("data-pin-soft")).toBe("true");
    expect(glyph("soft").className).toContain("border-dashed");
    expect(glyph("hard").hasAttribute("data-pin-soft")).toBe(false);
    expect(glyph("hard").className).not.toContain("border-dashed");

    hover(label(container, "get", "Soft Cue"));
    const [type, loading, ...rest] = pinTipLines()!;
    expect(type).toBeTruthy();
    expect(loading).toBe("Soft (Load on Demand)");
    expect(rest).toEqual([]);
    fireEvent.pointerOut(label(container, "get", "Soft Cue"), { pointerType: "mouse", relatedTarget: container });
    hover(label(container, "get", "Hard Cue"));
    expect(pinTipLines()).toHaveLength(1);
  });

  it("draws no underline under any pin name", () => {
    const { container } = renderGraph({ initialGraph: graph() });
    const labels = [...container.querySelectorAll("[data-pin-label]")];
    expect(labels.length).toBeGreaterThan(0);
    for (const pinLabel of labels) {
      for (let element: Element | null = pinLabel; element && !element.classList.contains("react-flow__node"); element = element.parentElement) {
        expect(element.className).not.toMatch(/underline|decoration-dotted/);
      }
    }
  });

  it("names a pin's type on a graph without documentation", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { container } = renderGraph({ initialGraph: graph() }, false);
    hover(label(container, "log", "Message"));
    expect(pinTipLines()).toEqual(["String"]);
  });

  it("opens one tooltip per pin from its glyph or its name, and on a pin with no name", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const unnamed: SerializedPin = { id: "execIn", name: "", kind: "exec", direction: "in", type: { kind: "exec" } };
    const doc = graph();
    doc.nodes[1]!.data.__pins = [unnamed];
    const { container } = renderGraph({ initialGraph: doc });

    // A label-less exec pin: its glyph is the trigger.
    hover(handle(container, "other", "execIn"));
    expect(pinTipLines()).toEqual(["Exec"]);
    fireEvent.pointerOut(handle(container, "other", "execIn"), { pointerType: "mouse", relatedTarget: container });
    expect(pinTipLines()).toBeNull();

    // A named pin's glyph opens the same tooltip as its name, and moving between them keeps that one open.
    hover(handle(container, "log", "message"));
    expect(pinTipLines()).toEqual(["String", "Text written to the Output Log."]);
    fireEvent.pointerOut(handle(container, "log", "message"), { pointerType: "mouse", relatedTarget: label(container, "log", "Message") });
    fireEvent.pointerOver(label(container, "log", "Message"), { pointerType: "mouse" });
    expect(pinTipLines()).toEqual(["String", "Text written to the Output Log."]);

    // A press closes it, so a wire drag starts clear; a hover with a button held (a drag) opens none.
    fireEvent.pointerDown(label(container, "log", "Message"), { pointerType: "mouse" });
    expect(pinTipLines()).toBeNull();
    fireEvent.pointerOver(handle(container, "log", "severity"), { pointerType: "mouse", buttons: 1 });
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(pinTipLines()).toBeNull();
  });

  it("toggles on a touch tap on a pin's name, never on its glyph", () => {
    const { container } = renderGraph({ initialGraph: graph() });
    tap(label(container, "log", "Severity"));
    expect(pinTipLines()).toEqual(["String"]);
    tap(label(container, "log", "Severity"));
    expect(pinTipLines()).toBeNull();
    tap(handle(container, "log", "severity"));
    expect(pinTipLines()).toBeNull();
  });

  it("names the type a wildcard pin shows, as its menu header does, before and after a wire resolves it", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const doc: GraphDocument = {
      nodes: [
        { id: "source", type: "debug.log", position: { x: 0, y: 0 }, data: { __pins: [{ id: "out", name: "out", kind: "data", direction: "out", type: { kind: "enumRef", guid: "guid-team" } }] } },
        { id: "any", type: "util.any", position: { x: 300, y: 0 }, data: { __pins: [{ id: "value", name: "value", kind: "data", direction: "in", type: { kind: "resolvingWildcard" } }] } },
      ],
      edges: [],
    };
    const { container } = renderGraph({ initialGraph: doc, pinTypeNames: { "guid-team": "Team" } }, false);
    const menuHeader = () => {
      fireEvent.contextMenu(handle(container, "any", "value"));
      const text = screen.getByTestId("context-menu-item-pin-type").textContent;
      fireEvent.click(screen.getByTestId("context-menu-backdrop"));
      return text;
    };

    expect(menuHeader()).toBe("Wildcard");
    // The next press ends the menu's claim on its gesture, so the taps below connect.
    fireEvent.pointerDown(container.querySelector(".react-flow__pane")!, { pointerType: "mouse" });
    hover(label(container, "any", "value"));
    expect(pinTipLines()).toEqual(["Wildcard"]);

    // Tap-to-connect wires the enum into it while its tooltip stays open: the tooltip follows.
    fireEvent.click(handle(container, "source", "out"));
    fireEvent.click(handle(container, "any", "value"));
    expect(pinTipLines()).toEqual(["Enum (Team)"]);
    expect(menuHeader()).toBe("Enum (Team)");
  });
});
