import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { createDefaultBlackboard } from "@haptic/behaviour-tree";
import { BlackboardInspector, BlackboardKeys } from "./blackboard-editor";

vi.mock("../context/document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => ({
  // A Behaviour Tree on the AI Blackboard whose Move To task reads `alert`.
  openDocuments: [{
    id: "behaviour-tree:assets/Patrol.hasset",
    ref: { kind: "behaviour-tree", path: "assets/Patrol.hasset", label: "Patrol" },
    content: { name: "Patrol", rootId: "move", blackboardGuid: "bb-ai", nodes: [
      { id: "move", kind: "task", classId: "bt.task.moveToBlackboardKey", children: [], decorators: [], services: [], properties: { key: "alert" } },
    ] },
    layout: null,
    dirty: false,
  }],
  assetRegistry: { getByPath: (path: string) => path === "assets/AI.blackboard.hasset"
    ? { path, header: { type: "Blackboard", guid: "bb-ai", name: "AI" } } : undefined, list: () => [{ path: "assets/Item.datadefinition.hasset", header: {
    type: "DataDefinition", guid: "item", name: "Item", payload: { kind: "dataDefinition", fields: [
      { id: "price", name: "Price", typeId: "int", defaultValue: 12 },
    ] },
  } }, { path: "assets/Loadout.structure.hasset", header: {
    type: "Structure", guid: "struct-loadout", name: "Loadout", payload: { fields: [
      { id: "Cue", name: "Cue", typeId: "asset", typeClassId: "Audio" },
      { id: "Count", name: "Count", typeId: "int" },
    ] },
  } }, { path: "assets/Jump.audio.hasset", header: { type: "Audio", guid: "audio-1", name: "Jump", payload: {} } }] },
})));

if (typeof window !== "undefined") {
  class PointerEventPolyfill extends MouseEvent {
    constructor(type: string, init?: MouseEventInit) {
      super(type, init);
    }
  }
  Object.defineProperty(window, "PointerEvent", {
    configurable: true,
    writable: true,
    value: PointerEventPolyfill,
  });
}

afterEach(() => {
  cleanup();
});

/** Keys and Inspector side by side, sharing the selection as the docked panels do. */
function BlackboardEditor({ payload, onChange }: { payload: Record<string, unknown>; onChange: (next: Record<string, unknown>, mergeKey?: string) => void }) {
  const [selected, select] = useState<number | null>(0);
  return (
    <>
      <BlackboardKeys payload={payload} onChange={onChange} selected={selected} onSelect={select} />
      <BlackboardInspector payload={payload} onChange={onChange} selected={selected} onSelect={select} />
    </>
  );
}

describe("BlackboardEditor", () => {
  it("adds a typed key", () => {
    const onChange = vi.fn();
    render(
      <BlackboardEditor
        payload={createDefaultBlackboard("AI") as unknown as Record<string, unknown>}
        onChange={onChange}
      />,
    );
    expect(screen.getByTestId("tree-row-key:0").textContent).toContain("alert");
    fireEvent.click(screen.getByTestId("blackboard-add-key"));
    const next = onChange.mock.calls.at(-1)?.[0] as {
      keys: Array<{ name: string }>;
    };
    expect(next.keys.some((key) => key.name === "key")).toBe(true);
  });

  it("renames a key on double-tap instead of an always-open name field", async () => {
    const onChange = vi.fn();
    render(
      <BlackboardEditor
        payload={createDefaultBlackboard("AI") as unknown as Record<string, unknown>}
        onChange={onChange}
      />,
    );
    expect(screen.queryByRole("textbox", { name: /^Rename/ })).toBeNull();
    const label = within(screen.getByTestId("tree-row-key:0")).getByText("alert");
    for (let tap = 0; tap < 2; tap++) {
      act(() => {
        for (const type of ["pointerdown", "pointerup"]) {
          const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 10, clientY: 10 });
          Object.defineProperty(event, "pointerId", { value: 1 });
          Object.defineProperty(event, "pointerType", { value: "mouse" });
          label.dispatchEvent(event);
        }
      });
    }
    const input = await screen.findByRole("textbox", { name: "Rename alert" });
    fireEvent.change(input, { target: { value: "threat" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onChange.mock.calls.at(-1)?.[0]).toMatchObject({ keys: [{ name: "threat" }] });
  });

  it("deletes the selected key", () => {
    const onChange = vi.fn();
    render(
      <BlackboardEditor
        payload={createDefaultBlackboard("AI") as unknown as Record<string, unknown>}
        onChange={onChange}
      />,
    );
    fireEvent.click(screen.getByTestId("blackboard-delete-key"));
    const next = onChange.mock.calls.at(-1)?.[0] as {
      keys: Array<{ name: string }>;
    };
    expect(next.keys).toEqual([]);
  });

  it("duplicates the selected key after it under a copy name and selects the copy", () => {
    const onChange = vi.fn();
    const onSelect = vi.fn();
    const payload = { name: "AI", keys: [
      { name: "target", type: { kind: "vec3" }, defaultValue: [1, 2, 3] },
      { name: "alert", type: { kind: "bool" }, defaultValue: true },
    ] };
    const { rerender } = render(<BlackboardKeys payload={payload} onChange={onChange} selected={null} onSelect={onSelect} />);
    expect((screen.getByTestId("blackboard-duplicate-key") as HTMLButtonElement).disabled).toBe(true);
    rerender(<BlackboardKeys payload={payload} onChange={onChange} selected={0} onSelect={onSelect} />);
    fireEvent.click(screen.getByTestId("blackboard-duplicate-key"));
    const next = onChange.mock.calls.at(-1)?.[0] as { keys: Array<{ name: string; defaultValue: unknown }> };
    expect(next.keys.map((key) => key.name)).toEqual(["target", "target_1", "alert"]);
    expect(next.keys[1]).toEqual({ ...payload.keys[0], name: "target_1" });
    expect(next.keys[1]!.defaultValue).not.toBe(payload.keys[0]!.defaultValue);
    expect(onSelect).toHaveBeenLastCalledWith(1);
  });

  it("asks before deleting a key a Behaviour Tree reads, then deletes it", () => {
    const onChange = vi.fn();
    render(
      <BlackboardKeys
        payload={createDefaultBlackboard("AI") as unknown as Record<string, unknown>}
        documentPath="assets/AI.blackboard.hasset"
        onChange={onChange}
        selected={0}
        onSelect={() => {}}
      />,
    );
    fireEvent.click(screen.getByTestId("blackboard-delete-key"));
    expect(screen.getByRole("heading", { name: "Delete alert?" })).toBeTruthy();
    expect(screen.getByTestId("delete-references-list").textContent).toBe("Patrol1");
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("delete-references-confirm"));
    expect((onChange.mock.calls.at(-1)?.[0] as { keys: unknown[] }).keys).toEqual([]);
  });

  it("picks an Asset Default guid for an asset key", async () => {
    const onChange = vi.fn();
    render(
      <BlackboardEditor
        payload={{
          name: "AI",
          keys: [
            {
              name: "cue",
              type: { kind: "assetRef", assetType: "Audio" },
              defaultValue: "",
            },
          ],
        }}
        onChange={onChange}
      />,
    );
    expect(screen.getByTestId("property-default")).toBeTruthy();
    fireEvent.click(screen.getByTestId("property-default"));
    expect(
      await screen.findByTestId("blackboard-key-default-asset-picker"),
    ).toBeTruthy();
  });

  it("picks a Structure Default's asset field without replacing the other fields", async () => {
    const onChange = vi.fn();
    render(
      <BlackboardEditor
        payload={{
          name: "AI",
          keys: [{ name: "loadout", type: { kind: "structRef", guid: "struct-loadout" }, defaultValue: { Cue: "", Count: 3 } }],
        }}
        onChange={onChange}
      />,
    );
    fireEvent.click(screen.getByTestId("property-:Cue"));
    fireEvent.click(await screen.findByTestId("search-item-audio-1"));
    expect(onChange.mock.calls.at(-1)?.[0]).toMatchObject({
      keys: [{ name: "loadout", defaultValue: { Cue: "audio-1", Count: 3 } }],
    });
  });

  it("edits a bool default as a checkbox", () => {
    const onChange = vi.fn();
    render(
      <BlackboardEditor
        payload={createDefaultBlackboard("AI") as unknown as Record<string, unknown>}
        onChange={onChange}
      />,
    );
    fireEvent.click(screen.getByTestId("property-default"));
    const next = onChange.mock.calls.at(-1)?.[0] as {
      keys: Array<{ defaultValue?: unknown }>;
    };
    expect(next.keys[0]?.defaultValue).toBe(true);
    expect(
      screen.getByTestId("blackboard-key-type").compareDocumentPosition(
        screen.getByTestId("property-default"),
      ) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeGreaterThan(0);
  });

  it("writes enumRef when the type picker selects Enum", async () => {
    const onChange = vi.fn();
    render(
      <BlackboardEditor
        payload={createDefaultBlackboard("AI") as unknown as Record<string, unknown>}
        onChange={onChange}
      />,
    );
    fireEvent.click(screen.getByTestId("blackboard-key-type"));
    const enumItem = await screen.findByTestId("search-item-enum");
    fireEvent.click(enumItem);
    const next = onChange.mock.calls.at(-1)?.[0] as {
      keys: Array<{ type: { kind: string } }>;
    };
    expect(next.keys[0]?.type).toEqual({ kind: "enumRef", guid: "" });
  });

  it("selects a Data Definition as a record key and initializes its defaults", async () => {
    const onChange = vi.fn();
    render(<BlackboardEditor payload={{ name: "AI", keys: [{ name: "Item", type: { kind: "structRef", guid: "" } }] }} onChange={onChange} />);
    fireEvent.click(screen.getByTestId("property-type-asset"));
    fireEvent.click(await screen.findByTestId("search-item-item"));
    expect(onChange.mock.calls.at(-1)?.[0]).toMatchObject({ keys: [{ name: "Item", type: { kind: "structRef", guid: "item" }, defaultValue: { Price: 12 } }] });
  });
});
