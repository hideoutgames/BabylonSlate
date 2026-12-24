import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { IDockviewPanelProps } from "dockview-react";
import { GlobalEventDetailsPanel, GlobalEventGraphPanel } from "./global-event-panels";
import { globalEventPreviewGraph } from "../lib/global-event-editing";

if (typeof window !== "undefined" && typeof window.PointerEvent === "undefined") {
  class PointerEventPolyfill extends MouseEvent {
    constructor(type: string, init?: MouseEventInit) {
      super(type, init);
    }
  }
  window.PointerEvent = PointerEventPolyfill as unknown as typeof PointerEvent;
}

const DOCUMENT_ID = "global-event:assets/Score.globalevent.hasset";
const applyAssetDocumentChange = vi.hoisted(() => vi.fn(async () => true));
const harness = vi.hoisted(() => ({
  content: {
    name: "Score Changed",
    fields: [
      { id: "f-points", name: "Points", typeId: "int" },
      { id: "f-tags", name: "Tags", typeId: "string", container: "array" },
    ],
  } as Record<string, unknown>,
}));

vi.mock("../context/document-workspace-context", () => ({
  useDocumentWorkspace: () => ({ documentId: DOCUMENT_ID }),
}));

const registry = vi.hoisted(() => ({
  getByPath: (path: string) => path === "assets/Score.globalevent.hasset"
    ? { path, header: { guid: "ge-score", type: "GlobalEvent", name: "Score" } }
    : undefined,
  list: () => [],
}));

vi.mock("../context/document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => ({
  assetRegistry: registry,
  openDocuments: [{
    id: DOCUMENT_ID,
    ref: { kind: "global-event", path: "assets/Score.globalevent.hasset", label: "Score Changed Global Event" },
    content: harness.content,
    layout: null,
    dirty: false,
  }, {
    id: "graph:assets/Door.class.hasset",
    ref: { kind: "graph", path: "assets/Door.class.hasset", label: "Door" },
    content: {
      nodes: [{ id: "call", type: "globalEvent.call", position: { x: 0, y: 0 }, data: { globalEventGuid: "ge-score", "default:f-tags": ["a"] } }],
      edges: [],
    },
    layout: null,
    dirty: false,
  }],
  applyAssetDocumentChange,
})));

afterEach(() => {
  cleanup();
  applyAssetDocumentChange.mockClear();
});

const committed = () => (applyAssetDocumentChange.mock.calls.at(-1) as unknown[] | undefined)?.[1];

describe("Global Event tab", () => {
  it("draws the event node read-only, titled Global <Name>, with one output pin per field", async () => {
    render(<GlobalEventGraphPanel {...({} as IDockviewPanelProps)} />);
    const editor = await screen.findByTestId("graph-editor");
    expect(editor.getAttribute("data-readonly")).toBe("true");
    const graph = globalEventPreviewGraph("ge-score", { name: "Score Changed", fields: harness.content.fields as never });
    expect(graph.nodes.map((node) => node.data.title)).toEqual(["Global Score Changed"]);
    expect((graph.nodes[0]!.data.__pins as Array<{ name: string; direction: string; type: { kind: string } }>)
      .map((pin) => [pin.name, pin.direction, pin.type.kind])).toEqual([
      ["then", "out", "exec"],
      ["Points", "out", "int"],
      ["Tags", "out", "array"],
    ]);
    expect(graph.edges).toEqual([]);
  });

  it("edits the Name and Fields as document changes: rename, reorder and remove", () => {
    render(<GlobalEventDetailsPanel {...({} as IDockviewPanelProps)} />);
    const name = within(screen.getByTestId("global-event-details-panel")).getByDisplayValue("Score Changed");
    fireEvent.change(name, { target: { value: "Score Updated" } });
    fireEvent.blur(name);
    expect(committed()).toEqual({ ...harness.content, name: "Score Updated" });

    fireEvent.click(screen.getByTestId("global-event-field-f-tags-move-up"));
    expect(committed()).toEqual({ name: "Score Changed", fields: [
      { id: "f-tags", name: "Tags", typeId: "string", container: "array" },
      { id: "f-points", name: "Points", typeId: "int" },
    ] });

    fireEvent.click(screen.getByTestId("global-event-field-f-points-remove"));
    expect(committed()).toEqual({ name: "Score Changed", fields: [{ id: "f-tags", name: "Tags", typeId: "string", container: "array" }] });
  });

  it("asks before removing a field a graph uses, as removing a Structure field does, then removes it from the event as edited meanwhile", () => {
    const original = harness.content;
    const { rerender } = render(<GlobalEventDetailsPanel {...({} as IDockviewPanelProps)} />);
    fireEvent.click(screen.getByTestId("global-event-field-f-tags-remove"));
    expect(screen.getByRole("heading", { name: "Delete Tags?" })).toBeTruthy();
    expect(screen.getByTestId("delete-references-list").textContent).toBe("Door1");
    expect(applyAssetDocumentChange).not.toHaveBeenCalled();
    harness.content = { ...original, name: "Score Updated", fields: [...original.fields as object[], { id: "f-combo", name: "Combo", typeId: "int" }] };
    rerender(<GlobalEventDetailsPanel {...({} as IDockviewPanelProps)} />);
    fireEvent.click(screen.getByTestId("delete-references-confirm"));
    expect(committed()).toEqual({ name: "Score Updated", fields: [
      { id: "f-points", name: "Points", typeId: "int" },
      { id: "f-combo", name: "Combo", typeId: "int" },
    ] });
    harness.content = original;
  });
});
