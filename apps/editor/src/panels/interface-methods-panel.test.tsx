import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { IDockviewPanelProps } from "dockview-react";
import { InterfaceMethodsPanel } from "./interface-methods-panel";
import { InterfacePreviewPanel } from "./interface-preview-panel";
import { InterfaceDetailsPanel } from "./interface-details-panel";
import { KeybindProvider } from "../context/keybind-context";
import { TypeAssetEditingProvider } from "../context/type-asset-editing-context";
import { ReadOnlyEditor, tryEveryCommand } from "../testing/try-every-command";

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
        members: [{ id: "fn-hit", kind: "function", name: "OnHit", implementsInterface: { assetGuid: "i1", methodId: "OnHit" } }],
        nodes: [{ id: "call", type: "interface.call", position: { x: 0, y: 0 }, data: { interfaceGuid: "i1", methodId: "OnHit", method: "OnHit" } }],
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
          // A method saved without an id takes its name; its copy gets an id of its own.
          { id: "OnHit", name: "OnHit", pins: [{ name: "amount", typeId: "float", direction: "in" }] },
          { id: expect.not.stringMatching(/^OnHit$/), name: "OnHit_1", pins: [{ name: "amount", typeId: "float", direction: "in" }] },
        ],
      }),
    );
    harness.content = (applyAssetDocumentChange.mock.calls[0] as unknown as [string, Record<string, unknown>])[1];
    rerender(panel());
    expect(screen.getByTestId("interface-method-1").className).toContain("bg-accent");
    harness.content = original;
  });

  it("asks before removing a method that is called and implemented, then removes it from the Interface as edited meanwhile", async () => {
    const original = harness.content;
    const panel = () => (
      <KeybindProvider>
        <TypeAssetEditingProvider>
          <InterfaceMethodsPanel {...({} as IDockviewPanelProps)} />
        </TypeAssetEditingProvider>
      </KeybindProvider>
    );
    const { rerender } = render(panel());
    const row = screen.getByTestId("interface-method-0");
    fireEvent.click(row);
    // Delete on the chosen row asks what the trash button asks; anywhere else it is left alone.
    fireEvent.keyDown(document.body, { key: "Delete", code: "Delete" });
    expect(screen.queryByRole("alertdialog")).toBeNull();
    act(() => row.focus());
    fireEvent.keyDown(row, { key: "Delete", code: "Delete" });
    expect(screen.getByRole("heading", { name: "Delete OnHit?" })).toBeTruthy();
    fireEvent.click(screen.getByTestId("delete-references-cancel"));
    await waitFor(() => expect(screen.queryByTestId("delete-references-dialog")).toBeNull());
    fireEvent.click(screen.getByTestId("interface-remove-method"));
    expect(screen.getByRole("heading", { name: "Delete OnHit?" })).toBeTruthy();
    expect(screen.getByTestId("delete-references-list").textContent).toBe("Door2");
    expect(applyAssetDocumentChange).not.toHaveBeenCalled();
    const added = { id: "m-heal", name: "OnHeal", pins: [] };
    harness.content = { ...original, methods: [added, ...original.methods as object[]] };
    rerender(panel());
    fireEvent.click(screen.getByTestId("delete-references-confirm"));
    expect(applyAssetDocumentChange).toHaveBeenCalledWith(
      "script-interface:assets/IHit.hasset",
      expect.objectContaining({ methods: [added] }),
    );
    harness.content = original;
  });

  describe("names", () => {
    const original = harness.content;
    afterEach(() => { harness.content = original; });
    function renderSelected() {
      harness.content = { kind: "scriptInterface", guid: "i1", name: "IHit", methods: [
        { name: "OnHit", pins: [{ name: "amount", typeId: "float", direction: "in" }, { name: "force", typeId: "float", direction: "in" }] },
        { name: "Hit_Me", pins: [] },
      ] };
      render(
        <TypeAssetEditingProvider>
          <InterfaceMethodsPanel {...({} as IDockviewPanelProps)} />
          <InterfaceDetailsPanel {...({} as IDockviewPanelProps)} />
        </TypeAssetEditingProvider>,
      );
      fireEvent.click(screen.getByTestId("interface-method-0"));
    }
    function typeName(name: string) {
      const field = screen.getByTestId("property-method-name");
      fireEvent.focus(field);
      fireEvent.change(field, { target: { value: name } });
      fireEvent.blur(field);
    }

    it.each([
      ["Hit_Me", 'A method named "Hit_Me" already exists.'],
      // Implementing functions export under the name with other characters as `_`, so this collides too.
      ["Hit/Me", '"Hit/Me" and "Hit_Me" are both Hit_Me in scripts. Use a different name.'],
      ["", "Enter a method name."],
    ])("refuses the method name %j with its reason", (name, reason) => {
      renderSelected();
      typeName(name);
      expect(applyAssetDocumentChange).not.toHaveBeenCalled();
      expect(screen.getByTestId("property-row-method-name").textContent).toContain(reason);
    });

    it("renames a method to a free name with any characters when the edit ends", () => {
      renderSelected();
      typeName("Hit:Me:now");
      expect(applyAssetDocumentChange).toHaveBeenCalledTimes(1);
      expect(applyAssetDocumentChange).toHaveBeenCalledWith("script-interface:assets/IHit.hasset", expect.objectContaining({
        methods: [expect.objectContaining({ name: "Hit:Me:now" }), expect.objectContaining({ name: "Hit_Me" })],
      }));
    });

    it("refuses a pin name another pin of the method has", () => {
      renderSelected();
      fireEvent.doubleClick(screen.getByTestId("pin-pin:0:1-name"));
      const input = screen.getByTestId("pin-pin:0:1-name");
      fireEvent.change(input, { target: { value: "amount" } });
      fireEvent.keyDown(input, { key: "Enter" });
      expect(screen.getByRole("alert").textContent).toBe('A pin named "amount" already exists.');
      expect(applyAssetDocumentChange).not.toHaveBeenCalled();
    });

    it("adds methods under names no other method has", () => {
      harness.content = { kind: "scriptInterface", guid: "i1", name: "IHit", methods: [{ name: "NewMethod", pins: [] }] };
      render(
        <TypeAssetEditingProvider>
          <InterfaceMethodsPanel {...({} as IDockviewPanelProps)} />
        </TypeAssetEditingProvider>,
      );
      fireEvent.click(screen.getByTestId("interface-add-method"));
      expect(applyAssetDocumentChange).toHaveBeenCalledWith("script-interface:assets/IHit.hasset", expect.objectContaining({
        methods: [{ id: "NewMethod", name: "NewMethod", pins: [] }, { id: expect.any(String), name: "NewMethod_1", pins: [] }],
      }));
    });
  });
});

it("takes no edit of a read-only Script Interface", async () => {
  render(
    <ReadOnlyEditor>
      <TypeAssetEditingProvider>
        <InterfaceMethodsPanel {...({} as IDockviewPanelProps)} />
      </TypeAssetEditingProvider>
    </ReadOnlyEditor>,
  );
  await tryEveryCommand();
  expect(applyAssetDocumentChange).not.toHaveBeenCalled();
}, 15_000);
