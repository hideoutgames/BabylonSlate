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
      { name: "Points", typeId: "int" },
      { name: "Tags", typeId: "string", container: "array" },
    ],
  } as Record<string, unknown>,
}));

vi.mock("../context/document-workspace-context", () => ({
  useDocumentWorkspace: () => ({ documentId: DOCUMENT_ID }),
}));

vi.mock("../context/document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => ({
  openDocuments: [{
    id: DOCUMENT_ID,
    ref: { kind: "global-event", path: "assets/Score.globalevent.hasset", label: "Score Changed Global Event" },
    content: harness.content,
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

    fireEvent.click(screen.getByTestId("global-event-field-field-1-move-up"));
    expect(committed()).toEqual({ name: "Score Changed", fields: [
      { name: "Tags", typeId: "string", container: "array" },
      { name: "Points", typeId: "int" },
    ] });

    fireEvent.click(screen.getByTestId("global-event-field-field-0-remove"));
    expect(committed()).toEqual({ name: "Score Changed", fields: [{ name: "Tags", typeId: "string", container: "array" }] });
  });
});
