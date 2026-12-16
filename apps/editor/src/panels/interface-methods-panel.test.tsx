import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { IDockviewPanelProps } from "dockview-react";
import { InterfaceMethodsPanel } from "./interface-methods-panel";
import { InterfacePreviewPanel } from "./interface-preview-panel";
import { TypeAssetEditingProvider } from "../context/type-asset-editing-context";

if (typeof window !== "undefined" && typeof window.PointerEvent === "undefined") {
  class PointerEventPolyfill extends MouseEvent {
    constructor(type: string, init?: MouseEventInit) {
      super(type, init);
    }
  }
  window.PointerEvent = PointerEventPolyfill as unknown as typeof PointerEvent;
}

const applyAssetDocumentChange = vi.hoisted(() => vi.fn(async () => true));
const harness = vi.hoisted(() => ({
  content: {
    kind: "scriptInterface",
    guid: "i1",
    name: "IHit",
    methods: [
      {
        name: "OnHit",
        pins: [{ name: "amount", typeId: "float", direction: "in" }],
      },
    ],
  } as Record<string, unknown>,
}));

vi.mock("../context/document-workspace-context", () => ({
  useDocumentWorkspace: () => ({
    documentId: "script-interface:assets/IHit.hasset",
  }),
}));

vi.mock("../context/document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => ({
  openDocuments: [
    {
      id: "script-interface:assets/IHit.hasset",
      ref: {
        kind: "script-interface",
        path: "assets/IHit.hasset",
        label: "IHit Script Interface",
      },
      content: harness.content,
      layout: null,
      dirty: false,
    },
    {
      id: "graph:assets/Door.class.hasset",
      ref: { kind: "graph", path: "assets/Door.class.hasset", label: "Door" },
      content: {
        members: [{ id: "fn-hit", kind: "function", name: "OnHit", implementsInterface: { assetGuid: "i1", methodName: "OnHit" } }],
        nodes: [{ id: "call", type: "interface.call", position: { x: 0, y: 0 }, data: { interfaceGuid: "i1", method: "OnHit" } }],
        edges: [],
      },
      layout: null,
      dirty: false,
    },
  ],
  applyAssetDocumentChange,
})));

afterEach(() => {
  cleanup();
  applyAssetDocumentChange.mockClear();
});

describe("ScriptInterface methods and preview", () => {
  it("selects a method and shows a read-only function preview", async () => {
    render(
      <TypeAssetEditingProvider>
        <InterfaceMethodsPanel {...({} as IDockviewPanelProps)} />
        <InterfacePreviewPanel {...({} as IDockviewPanelProps)} />
      </TypeAssetEditingProvider>,
    );
    fireEvent.click(screen.getByTestId("interface-method-0"));
    expect(screen.getByTestId("interface-preview-panel")).toBeTruthy();
    const editor = await screen.findByTestId("graph-editor");
    expect(editor.getAttribute("data-readonly")).toBe("true");
  });

  it("duplicates the selected method and its pins right after it, then selects the copy", () => {
    const panel = () => (
      <TypeAssetEditingProvider>
        <InterfaceMethodsPanel {...({} as IDockviewPanelProps)} />
      </TypeAssetEditingProvider>
    );
    const { rerender } = render(panel());
    const original = harness.content;
    expect((screen.getByTestId("interface-duplicate-method") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByTestId("interface-method-0"));
    fireEvent.click(screen.getByTestId("interface-duplicate-method"));
    expect(applyAssetDocumentChange).toHaveBeenCalledTimes(1);
    expect(applyAssetDocumentChange).toHaveBeenCalledWith(
      "script-interface:assets/IHit.hasset",
      expect.objectContaining({
        methods: [
          { name: "OnHit", pins: [{ name: "amount", typeId: "float", direction: "in" }] },
          { name: "OnHit_1", pins: [{ name: "amount", typeId: "float", direction: "in" }] },
        ],
      }),
    );
    harness.content = (applyAssetDocumentChange.mock.calls[0] as unknown as [string, Record<string, unknown>])[1];
    rerender(panel());
    expect(screen.getByTestId("interface-method-1").className).toContain("bg-accent");
    harness.content = original;
  });

  it("asks before removing a method that is called and implemented, then removes it", () => {
    render(
      <TypeAssetEditingProvider>
        <InterfaceMethodsPanel {...({} as IDockviewPanelProps)} />
      </TypeAssetEditingProvider>,
    );
    fireEvent.click(screen.getByTestId("interface-method-0"));
    fireEvent.click(screen.getByTestId("interface-remove-method"));
    expect(screen.getByRole("heading", { name: "Delete OnHit?" })).toBeTruthy();
    expect(screen.getByTestId("delete-references-list").textContent).toBe("Door2");
    expect(applyAssetDocumentChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("delete-references-confirm"));
    expect(applyAssetDocumentChange).toHaveBeenCalledWith(
      "script-interface:assets/IHit.hasset",
      expect.objectContaining({ methods: [] }),
    );
  });
});
