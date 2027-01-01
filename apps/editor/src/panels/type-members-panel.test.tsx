import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { IDockviewPanelProps } from "dockview-react";
import { TypeMembersPanel } from "./type-members-panel";
import { TypeDetailsPanel } from "./type-details-panel";
import { TypeAssetEditingProvider } from "../context/type-asset-editing-context";
import { KeybindProvider } from "../context/keybind-context";
import { EditorReadOnlyContext } from "@haptic/editor-kit";
import { tryEveryCommand } from "../testing/try-every-command";

if (typeof window !== "undefined" && typeof window.PointerEvent === "undefined") {
  class PointerEventPolyfill extends MouseEvent {
    constructor(type: string, init?: MouseEventInit) {
      super(type, init);
    }
  }
  window.PointerEvent = PointerEventPolyfill as unknown as typeof PointerEvent;
}

function dispatchPointer(target: Element, type: "pointerdown" | "pointerup"): void {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 10, clientY: 10 });
  Object.defineProperty(event, "pointerId", { value: 1 });
  Object.defineProperty(event, "pointerType", { value: "mouse" });
  target.dispatchEvent(event);
}

function selectRow(id: string): void {
  const row = screen.getByTestId(`tree-row-${id}`);
  act(() => {
    dispatchPointer(row, "pointerdown");
    dispatchPointer(row, "pointerup");
  });
}

const applyAssetDocumentChange = vi.hoisted(() => vi.fn(async () => true));
const deleteTypeMember = vi.hoisted(() => vi.fn(async () => ({ assets: 1, keptMapKeys: 0 })));
const harness = vi.hoisted(() => ({
  kind: "enum" as "enum" | "structure",
  content: {
    kind: "enum",
    guid: "e1",
    name: "Colors",
    members: [{ name: "None", value: 0 }],
    fields: [{ name: "Health", typeId: "float" }],
  } as Record<string, unknown>,
  /** A Class tab whose graph uses the type. */
  user: null as Record<string, unknown> | null,
  /** Saved Structure headers in the registry, besides the Item Data Definition. */
  structures: [] as Array<{ guid: string; fields: object[] }>,
  /** Other saved assets in the registry (an Enum, say). */
  assets: [] as Array<{ path: string; header: Record<string, unknown> }>,
}));

vi.mock("../context/document-workspace-context", () => ({
  useDocumentWorkspace: () => ({ documentId: "enum:assets/Colors.hasset" }),
}));

vi.mock("../context/document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => ({
  openDocuments: [
    {
      id: "enum:assets/Colors.hasset",
      ref: {
        kind: harness.kind,
        path: "assets/Colors.hasset",
        label: "Colors Enum",
      },
      content: harness.content,
      layout: null,
      dirty: false,
    },
    ...(harness.user ? [{
      id: "graph:assets/Hero.class.hasset",
      ref: { kind: "graph" as const, path: "assets/Hero.class.hasset", label: "Hero" },
      content: harness.user,
      layout: null,
      dirty: false,
    }] : []),
  ],
  applyAssetDocumentChange,
  deleteTypeMember,
  assetRegistry: { list: () => [{ path: "assets/Item.datadefinition.hasset", header: {
    type: "DataDefinition", guid: "item", name: "Item", payload: { kind: "dataDefinition", fields: [
      { id: "price", name: "Price", typeId: "int", defaultValue: 12 },
    ] },
  } }, ...harness.structures.map(({ guid, fields }) => ({ path: `assets/${guid}.structure.hasset`, header: {
    type: "Structure", guid, name: guid, payload: { kind: "structure", fields },
  } })), ...harness.assets] },
})));

afterEach(() => {
  cleanup();
  applyAssetDocumentChange.mockClear();
  deleteTypeMember.mockClear();
  harness.user = null;
  harness.structures = [];
  harness.assets = [];
  harness.kind = "enum";
  harness.content = {
    kind: "enum",
    guid: "e1",
    name: "Colors",
    members: [{ name: "None", value: 0 }],
    fields: [{ id: "Health", name: "Health", typeId: "float" }],
  };
});

describe("type asset member table", () => {
  it.each(["enum", "structure"] as const)("takes no edit of a read-only %s, whose members can still be selected", async (kind) => {
    harness.kind = kind;
    harness.content = {
      kind, guid: "e1", name: "Colors",
      members: [{ id: "a", name: "None", value: 0 }, { id: "b", name: "Red", value: 1 }],
      fields: [{ id: "a", name: "Health", typeId: "float" }, { id: "b", name: "Armor", typeId: "int" }],
    };
    const windows = (readOnly: boolean) => (
      <KeybindProvider>
        <EditorReadOnlyContext.Provider value={readOnly}>
          <TypeAssetEditingProvider>
            <TypeMembersPanel {...({} as IDockviewPanelProps)} />
            <TypeDetailsPanel {...({} as IDockviewPanelProps)} />
          </TypeAssetEditingProvider>
        </EditorReadOnlyContext.Provider>
      </KeybindProvider>
    );
    const { unmount } = render(windows(true));
    await tryEveryCommand();
    expect(applyAssetDocumentChange).not.toHaveBeenCalled();
    expect(screen.queryByRole("textbox", { name: /Rename/ })).toBeNull();
    expect(screen.getAllByRole("treeitem").some((row) => row.getAttribute("aria-selected") === "true")).toBe(true);
    unmount();
    // The same presses edit it once it can be edited.
    render(windows(false));
    await tryEveryCommand();
    expect(applyAssetDocumentChange).toHaveBeenCalled();
  }, 15_000);

  it("adds an enum member in the table", () => {
    render(
      <TypeAssetEditingProvider>
        <TypeMembersPanel {...({} as IDockviewPanelProps)} />
      </TypeAssetEditingProvider>,
    );
    expect(screen.getByTestId("tree-row-member:0")).toBeTruthy();
    fireEvent.click(screen.getByTestId("enum-add-member"));
    expect(applyAssetDocumentChange).toHaveBeenCalledWith(
      "enum:assets/Colors.hasset",
      expect.objectContaining({
        members: expect.arrayContaining([
          expect.objectContaining({ name: "NewMember" }),
        ]),
      }),
    );
  });

  it.each(["enum", "structure"] as const)("renames a %s member from a double-tap on its name", async (kind) => {
    harness.kind = kind;
    harness.content = kind === "enum"
      ? { kind, guid: "e1", name: "Colors", members: [{ name: "None", value: 0 }] }
      : { kind, guid: "s1", name: "Stats", fields: [{ id: "health", name: "Health", typeId: "float" }] };
    render(
      <TypeAssetEditingProvider>
        <TypeMembersPanel {...({} as IDockviewPanelProps)} />
      </TypeAssetEditingProvider>,
    );
    // Names are plain row labels, so a tap selects the row instead of focusing an input.
    expect(screen.queryByRole("textbox", { name: /^Rename/ })).toBeNull();
    const original = kind === "enum" ? "None" : "Health";
    const label = screen.getByText(original);
    for (let tap = 0; tap < 2; tap++) {
      dispatchPointer(label, "pointerdown");
      dispatchPointer(label, "pointerup");
    }
    const input = await screen.findByRole("textbox", { name: `Rename ${original}` });
    fireEvent.change(input, { target: { value: "Renamed" } });
    fireEvent.keyDown(input, { key: "Enter" });
    const [, saved] = applyAssetDocumentChange.mock.calls.at(-1) as unknown as [string, Record<string, Array<{ name: string }>>];
    expect(saved[kind === "enum" ? "members" : "fields"]![0]!.name).toBe("Renamed");
    // Stored values hold the member's or field's id: a rename rewrites nothing else.
    expect(deleteTypeMember).not.toHaveBeenCalled();
  });

  it.each([
    ["enum", "Blue", 'A member named "Blue" already exists.'],
    ["enum", " ", "Enter a member name."],
    ["structure", "Blue", 'A field named "Blue" already exists.'],
    ["structure", "", "Enter a field name."],
  ] as const)("refuses renaming a %s row to %j in the table and in Details, and follows nothing", async (kind, name, reason) => {
    harness.kind = kind;
    harness.content = kind === "enum"
      ? { kind, guid: "e1", name: "Colors", members: [{ name: "Red", value: 0 }, { name: "Blue", value: 1 }] }
      : { kind, guid: "s1", name: "Stats", fields: [{ id: "red", name: "Red", typeId: "float" }, { id: "blue", name: "Blue", typeId: "float" }] };
    render(
      <TypeAssetEditingProvider>
        <TypeMembersPanel {...({} as IDockviewPanelProps)} />
        <TypeDetailsPanel {...({} as IDockviewPanelProps)} />
      </TypeAssetEditingProvider>,
    );
    const label = screen.getByText("Red");
    for (let tap = 0; tap < 2; tap++) {
      dispatchPointer(label, "pointerdown");
      dispatchPointer(label, "pointerup");
    }
    const input = await screen.findByRole("textbox", { name: "Rename Red" });
    fireEvent.change(input, { target: { value: name } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByRole("alert").textContent).toBe(reason);
    fireEvent.keyDown(input, { key: "Escape" });

    const details = screen.getByTestId("property-name");
    fireEvent.focus(details);
    fireEvent.change(details, { target: { value: name } });
    fireEvent.blur(details);
    expect(screen.getByTestId("property-row-name").textContent).toContain(reason);
    expect(applyAssetDocumentChange).not.toHaveBeenCalled();
    expect(deleteTypeMember).not.toHaveBeenCalled();
  });

  it("renames an enum member from Details when the edit ends, and rewrites no stored value", () => {
    harness.content = { kind: "enum", guid: "e1", name: "Colors", members: [{ name: "Red", value: 0 }, { name: "Blue", value: 1 }] };
    render(
      <TypeAssetEditingProvider>
        <TypeMembersPanel {...({} as IDockviewPanelProps)} />
        <TypeDetailsPanel {...({} as IDockviewPanelProps)} />
      </TypeAssetEditingProvider>,
    );
    selectRow("member:0");
    const details = screen.getByTestId("property-name");
    fireEvent.focus(details);
    fireEvent.change(details, { target: { value: "Hit/Me:now" } });
    expect(applyAssetDocumentChange).not.toHaveBeenCalled();
    fireEvent.blur(details);
    const [, saved] = applyAssetDocumentChange.mock.calls.at(-1) as unknown as [string, { members: Array<{ name: string }> }];
    expect(saved.members.map((member) => member.name)).toEqual(["Hit/Me:now", "Blue"]);
    expect(deleteTypeMember).not.toHaveBeenCalled();
  });

  it("keeps enum values whole numbers", () => {
    render(
      <TypeAssetEditingProvider>
        <TypeMembersPanel {...({} as IDockviewPanelProps)} />
      </TypeAssetEditingProvider>,
    );
    const value = screen.getByRole("textbox", { name: "None value" });
    fireEvent.change(value, { target: { value: "2.6" } });
    fireEvent.blur(value);
    const [, saved] = applyAssetDocumentChange.mock.calls.at(-1) as unknown as [string, { members: Array<{ value: number }> }];
    expect(saved.members[0]!.value).toBe(3);
  });

  it.each(["enum", "structure"] as const)("keeps a moved %s row selected in Details", (kind) => {
    harness.kind = kind;
    harness.content = kind === "enum"
      ? { kind, guid: "e1", name: "Colors", members: [{ name: "Red", value: 0 }, { name: "Blue", value: 1 }] }
      : { kind, guid: "s1", name: "Stats", fields: [
        { id: "red", name: "Red", typeId: "float" },
        { id: "blue", name: "Blue", typeId: "float" },
      ] };
    const panels = () => (
      <TypeAssetEditingProvider>
        <TypeMembersPanel {...({} as IDockviewPanelProps)} />
        <TypeDetailsPanel {...({} as IDockviewPanelProps)} />
      </TypeAssetEditingProvider>
    );
    const { rerender } = render(panels());
    selectRow("member:0");
    fireEvent.click(screen.getByRole("button", { name: "Move Red down" }));
    const [, saved] = applyAssetDocumentChange.mock.calls.at(-1) as unknown as [string, Record<string, unknown>];
    harness.content = saved;
    rerender(panels());
    expect((screen.getByTestId("property-name") as HTMLInputElement).value).toBe("Red");
  });

  it.each(["enum", "structure"] as const)("duplicates the selected %s row after it, with Mod+D too, and selects the copy", (kind) => {
    harness.kind = kind;
    harness.content = kind === "enum"
      ? { kind, guid: "e1", name: "Colors", members: [{ name: "Red", value: 0 }, { name: "Blue", value: 4 }] }
      : { kind, guid: "s1", name: "Stats", fields: [
        { id: "red", name: "Red", typeId: "float", defaultValue: 2, unit: "s" },
        { id: "blue", name: "Blue", typeId: "float" },
      ] };
    const panels = () => (
      <KeybindProvider>
        <TypeAssetEditingProvider>
          <TypeMembersPanel {...({} as IDockviewPanelProps)} />
          <TypeDetailsPanel {...({} as IDockviewPanelProps)} />
        </TypeAssetEditingProvider>
      </KeybindProvider>
    );
    const { rerender } = render(panels());
    const button = screen.getByTestId(kind === "enum" ? "enum-duplicate-member" : "structure-duplicate-field") as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    selectRow("member:0");
    fireEvent.click(button);
    expect(applyAssetDocumentChange).toHaveBeenCalledTimes(1);
    const [, saved] = applyAssetDocumentChange.mock.calls.at(-1) as unknown as [string, Record<string, unknown>];
    if (kind === "enum") {
      // The copy takes the value Add would give: after the largest.
      // The copy is a member of its own, with an id of its own.
      expect(saved.members).toEqual([{ name: "Red", value: 0 }, { id: expect.any(String), name: "Red_1", value: 5 }, { name: "Blue", value: 4 }]);
    } else {
      const fields = saved.fields as Array<Record<string, unknown>>;
      expect(fields.map((field) => field.name)).toEqual(["Red", "Red_1", "Blue"]);
      expect(fields[1]).toEqual({ id: expect.any(String), name: "Red_1", typeId: "float", defaultValue: 2, unit: "s" });
      expect(fields[1]!.id).not.toBe("red");
    }
    harness.content = saved;
    rerender(panels());
    expect((screen.getByTestId("property-name") as HTMLInputElement).value).toBe("Red_1");

    const tree = screen.getByRole("tree");
    tree.focus();
    fireEvent.keyDown(tree, { key: "d", code: "KeyD", ctrlKey: true });
    expect(applyAssetDocumentChange).toHaveBeenCalledTimes(2);
    const [, again] = applyAssetDocumentChange.mock.calls.at(-1) as unknown as [string, Record<string, Array<{ name: string }>>];
    expect(again[kind === "enum" ? "members" : "fields"]!.map((row) => row.name)).toEqual(["Red", "Red_1", "Red_2", "Blue"]);
  });

  it.each(["enum", "structure"] as const)("removes the selected %s row with Delete as its trash button does, but never while a field has the focus", (kind) => {
    harness.kind = kind;
    harness.content = kind === "enum"
      ? { kind, guid: "e1", name: "Colors", members: [{ id: "red", name: "Red", value: 0 }, { id: "blue", name: "Blue", value: 4 }] }
      : { kind, guid: "s1", name: "Stats", fields: [{ id: "red", name: "Red", typeId: "float" }, { id: "blue", name: "Blue", typeId: "float" }] };
    const panels = () => (
      <KeybindProvider>
        <TypeAssetEditingProvider>
          <TypeMembersPanel {...({} as IDockviewPanelProps)} />
          <TypeDetailsPanel {...({} as IDockviewPanelProps)} />
        </TypeAssetEditingProvider>
      </KeybindProvider>
    );
    const { rerender } = render(panels());
    const tree = screen.getByRole("tree");
    const press = (target: HTMLElement) => {
      act(() => target.focus());
      fireEvent.keyDown(target, { key: "Delete", code: "Delete" });
    };
    // Nothing chosen, then a field of the row, its name being typed and a field of the Inspector.
    press(tree);
    selectRow("member:0");
    if (kind === "enum") press(screen.getByRole("textbox", { name: "Red value" }));
    press(screen.getByTestId("property-name"));
    act(() => tree.focus());
    fireEvent.keyDown(tree, { key: "F2", code: "F2" });
    press(screen.getByTestId("tree-rename-member:0"));
    fireEvent.keyDown(screen.getByTestId("tree-rename-member:0"), { key: "Escape", code: "Escape" });
    expect(applyAssetDocumentChange).not.toHaveBeenCalled();
    press(tree);
    expect(applyAssetDocumentChange).toHaveBeenCalledTimes(1);
    const [, saved] = applyAssetDocumentChange.mock.calls.at(-1) as unknown as [string, Record<string, Array<{ name: string }>>];
    const list = kind === "enum" ? "members" : "fields";
    expect(saved[list]!.map((row) => row.name)).toEqual(["Blue"]);
    // The selection went with the row: another press takes nothing.
    harness.content = saved;
    rerender(panels());
    press(screen.getByRole("tree"));
    expect(applyAssetDocumentChange).toHaveBeenCalledTimes(1);
  });

  it("shows a PinTypePicker for the selected structure field", () => {
    harness.kind = "structure";
    harness.content = {
      kind: "structure",
      guid: "s1",
      name: "Stats",
      fields: [{ id: "Health", name: "Health", typeId: "float" }],
    };
    render(
      <TypeAssetEditingProvider>
        <TypeMembersPanel {...({} as IDockviewPanelProps)} />
        <TypeDetailsPanel {...({} as IDockviewPanelProps)} />
      </TypeAssetEditingProvider>,
    );
    selectRow("member:0");
    expect(screen.getByTestId("structure-field-type")).toBeTruthy();
    expect(
      screen.getByTestId("structure-field-type").compareDocumentPosition(
        screen.getByTestId("property-default"),
      ) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeGreaterThan(0);
    expect(
      screen.getByTestId("property-name").compareDocumentPosition(
        screen.getByTestId("structure-field-type"),
      ) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeGreaterThan(0);
  });

  it("shows the Missing Member issue on a Structure field's default naming a deleted Enum member", () => {
      harness.kind = "structure";
      harness.assets = [{ path: "assets/Team.enum.hasset", header: { type: "Enum", guid: "team", name: "Team",
        payload: { kind: "enum", members: [{ id: "m-red", name: "Red", value: 0 }] } } }];
      harness.content = { kind: "structure", guid: "s1", name: "Kit",
        fields: [{ id: "side", name: "Side", typeId: "enum", typeClassId: "team", defaultValue: "m-gone" }] };
      render(<TypeAssetEditingProvider>
        <TypeMembersPanel {...({} as IDockviewPanelProps)} />
        <TypeDetailsPanel {...({} as IDockviewPanelProps)} />
      </TypeAssetEditingProvider>);
      selectRow("member:0");
      expect(screen.getByText("Team no longer has the member this value was for. Choose another member")).toBeTruthy();
    });

  it("uses a Data Definition for a nested Structure field", async () => {
    harness.kind = "structure";
    harness.content = { kind: "structure", guid: "s1", name: "Container", fields: [{ id: "item-field", name: "Item", typeId: "struct" }] };
    render(<TypeAssetEditingProvider>
      <TypeMembersPanel {...({} as IDockviewPanelProps)} />
      <TypeDetailsPanel {...({} as IDockviewPanelProps)} />
    </TypeAssetEditingProvider>);
    selectRow("member:0");
    fireEvent.click(screen.getByTestId("structure-field-type-asset"));
    fireEvent.click(await screen.findByTestId("search-item-item"));
    expect(applyAssetDocumentChange).toHaveBeenCalledWith("enum:assets/Colors.hasset", expect.objectContaining({ fields: [{
      id: "item-field", name: "Item", typeId: "struct", typeClassId: "item", defaultValue: { price: 12 },
    }] }));
  });

  it("makes a Structure field an Array or a Map and edits the collection's default", () => {
    harness.kind = "structure";
    harness.content = { kind: "structure", guid: "s1", name: "Stats", fields: [
      { id: "scores", name: "Scores", typeId: "int", defaultValue: 3 },
      { id: "tags", name: "Tags", typeId: "int", container: "array", defaultValue: [4] },
    ] };
    render(<TypeAssetEditingProvider>
      <TypeMembersPanel {...({} as IDockviewPanelProps)} />
      <TypeDetailsPanel {...({} as IDockviewPanelProps)} />
    </TypeAssetEditingProvider>);
    selectRow("member:0");
    // A collection starts empty: the single default cannot be an item list.
    fireEvent.click(screen.getByTestId("inspector-member-container-array"));
    expect(applyAssetDocumentChange).toHaveBeenLastCalledWith("enum:assets/Colors.hasset", expect.objectContaining({ fields: [
      { id: "scores", name: "Scores", typeId: "int", container: "array", defaultValue: [] },
      expect.objectContaining({ id: "tags" }),
    ] }));
    fireEvent.click(screen.getByTestId("inspector-member-container-map"));
    expect(applyAssetDocumentChange).toHaveBeenLastCalledWith("enum:assets/Colors.hasset", expect.objectContaining({ fields: [
      { id: "scores", name: "Scores", typeId: "int", container: "map", keyTypeId: "string", defaultValue: [] },
      expect.objectContaining({ id: "tags" }),
    ] }));
    // An Array field edits its items in place of the single Default row.
    selectRow("member:1");
    expect(screen.queryByTestId("property-default")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Add Item" }));
    expect(applyAssetDocumentChange).toHaveBeenLastCalledWith("enum:assets/Colors.hasset", expect.objectContaining({ fields: [
      expect.objectContaining({ id: "scores" }),
      { id: "tags", name: "Tags", typeId: "int", container: "array", defaultValue: [4, 0] },
    ] }), expect.any(String));
    // Back to Single, the field takes its type's default again.
    fireEvent.click(screen.getByTestId("inspector-member-container-single"));
    expect(applyAssetDocumentChange).toHaveBeenLastCalledWith("enum:assets/Colors.hasset", expect.objectContaining({ fields: [
      expect.objectContaining({ id: "scores" }),
      { id: "tags", name: "Tags", typeId: "int", defaultValue: 0 },
    ] }));
  });

  it("edits the Loading of an asset field and offers none for other field types", () => {
    harness.kind = "structure";
    harness.content = { kind: "structure", guid: "s1", name: "Kit", fields: [
      { id: "mesh", name: "Mesh", typeId: "asset", typeClassId: "Model", defaultValue: "", loading: "soft" },
      { id: "health", name: "Health", typeId: "float" },
    ] };
    render(<TypeAssetEditingProvider>
      <TypeMembersPanel {...({} as IDockviewPanelProps)} />
      <TypeDetailsPanel {...({} as IDockviewPanelProps)} />
    </TypeAssetEditingProvider>);
    selectRow("member:1");
    expect(screen.queryByTestId("structure-field-loading")).toBeNull();
    selectRow("member:0");
    const loading = screen.getByTestId("structure-field-loading");
    expect(loading.textContent).toContain("Soft (Load on Demand)");
    fireEvent.click(loading);
    const hard = screen.getByRole("option", { name: "Hard (Load With Owner)" });
    fireEvent.pointerDown(hard);
    fireEvent.click(hard);
    const saved = applyAssetDocumentChange.mock.calls.at(-1) as unknown as [string, { fields: object[] }];
    expect(saved[1].fields).toEqual([
      { id: "mesh", name: "Mesh", typeId: "asset", typeClassId: "Model", defaultValue: "" },
      { id: "health", name: "Health", typeId: "float" },
    ]);
  });

  it("picks a Class field's default, and names a TagContainer field's type", () => {
    harness.kind = "structure";
    harness.content = { kind: "structure", guid: "s1", name: "Kit", fields: [
      { id: "spawn", name: "Spawn", typeId: "class", typeClassId: "Actor" },
      { id: "tags", name: "Labels", typeId: "struct", typeClassId: "engine:TagContainer" },
    ] };
    render(<TypeAssetEditingProvider>
      <TypeMembersPanel {...({} as IDockviewPanelProps)} />
      <TypeDetailsPanel {...({} as IDockviewPanelProps)} />
    </TypeAssetEditingProvider>);
    expect(screen.getByTestId("tree-row-member:1").textContent).toContain("TagContainer");
    selectRow("member:0");
    fireEvent.click(screen.getByTestId("property-default"));
    fireEvent.click(screen.getByTestId("search-item-LightActor"));
    const saved = applyAssetDocumentChange.mock.calls.at(-1) as unknown as [string, { fields: Array<{ defaultValue?: unknown }> }];
    expect(saved[1].fields[0]!.defaultValue).toBe("LightActor");
  });

  it.each([
    {
      kind: "enum" as const,
      content: { kind: "enum", guid: "e1", name: "Colors", members: [{ name: "Red", value: 0 }, { name: "Blue", value: 1 }] },
      user: { nodes: [{ id: "make", type: "enum.make", position: { x: 0, y: 0 }, data: { enumGuid: "e1", "default:value": "Red" } }], edges: [] },
      remove: "enum-remove-member",
      title: "Delete Red?",
      rewrite: { typeDocumentId: "enum:assets/Colors.hasset", typeGuid: "e1", memberName: "Red",
        change: { kind: "removeEnumMember", memberId: "Red", replacement: "Blue" } },
    },
    {
      kind: "structure" as const,
      content: { kind: "structure", guid: "s1", name: "Stats", fields: [{ id: "health", name: "Health", typeId: "float" }] },
      user: {
        nodes: [
          { id: "make", type: "struct.make", position: { x: 0, y: 0 }, data: { structGuid: "s1" } },
          { id: "value", type: "literal.float", position: { x: 0, y: 0 }, data: {} },
        ],
        // Make Structure pins are field ids.
        edges: [{ id: "e", source: "value", target: "make", sourceHandle: "out", targetHandle: "health" }],
      },
      remove: "structure-remove-field",
      title: "Delete Health?",
      rewrite: { typeDocumentId: "enum:assets/Colors.hasset", typeGuid: "s1", memberName: "Health",
        change: { kind: "removeStructField", fieldId: "health" } },
    },
  ])("asks before removing a $kind member a graph uses, then deletes it with what uses it as one operation", async ({ kind, content, user, remove, title, rewrite }) => {
    harness.kind = kind;
    harness.content = content;
    harness.user = user;
    render(<KeybindProvider><TypeAssetEditingProvider><TypeMembersPanel {...({} as IDockviewPanelProps)} /></TypeAssetEditingProvider></KeybindProvider>);
    selectRow("member:0");
    // The key asks what the trash button asks.
    const tree = screen.getByRole("tree");
    act(() => tree.focus());
    fireEvent.keyDown(tree, { key: "Delete", code: "Delete" });
    expect(screen.getByRole("heading", { name: title })).toBeTruthy();
    fireEvent.click(screen.getByTestId("delete-references-cancel"));
    await waitFor(() => expect(screen.queryByTestId("delete-references-dialog")).toBeNull());
    fireEvent.click(screen.getByTestId(remove));
    expect(screen.getByRole("heading", { name: title })).toBeTruthy();
    expect(screen.getByTestId("delete-references-list").textContent).toBe("Hero1");
    expect(applyAssetDocumentChange).not.toHaveBeenCalled();
    expect(deleteTypeMember).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("delete-references-confirm"));
    // One operation deletes it with what uses it: the tab makes no edit of its own.
    expect(applyAssetDocumentChange).not.toHaveBeenCalled();
    expect(deleteTypeMember).toHaveBeenCalledWith(rewrite);
  });

  it("asks before removing an enum member held inside an Array of Structures in a Class variable's default", () => {
    harness.content = { kind: "enum", guid: "e1", name: "Colors", members: [{ name: "Red", value: 0 }, { name: "Blue", value: 1 }] };
    harness.structures = [{ guid: "loadout", fields: [{ id: "tint", name: "Tint", typeId: "enum", typeClassId: "e1" }] }];
    harness.user = {
      members: [{ id: "loadouts", kind: "variable", name: "Loadouts", typeId: "struct", typeClassId: "loadout", container: "array",
        defaultValue: [{ tint: "Red" }, { tint: "Blue" }] }],
      nodes: [],
      edges: [],
    };
    render(<TypeAssetEditingProvider><TypeMembersPanel {...({} as IDockviewPanelProps)} /></TypeAssetEditingProvider>);
    selectRow("member:1");
    fireEvent.click(screen.getByTestId("enum-remove-member"));
    expect(screen.getByRole("heading", { name: "Delete Blue?" })).toBeTruthy();
    expect(screen.getByTestId("delete-references-list").textContent).toBe("Hero1");
    expect(applyAssetDocumentChange).not.toHaveBeenCalled();
  });

  it.each([
    {
      label: "sets the values to the first member (by id) and rewrites them on Delete",
      members: [{ id: "m-red", name: "Red", value: 0 }, { id: "m-blue", name: "Blue", value: 1 }],
      row: "member:1",
      description: "Blue is used 1 time in 1 asset. Values using Blue are set to Red. Undo in this tab sets them back.",
      rewrite: { typeDocumentId: "enum:assets/Colors.hasset", typeGuid: "e1", memberName: "Blue", change: { kind: "removeEnumMember", memberId: "m-blue", replacement: "m-red" } },
    },
    {
      label: "sets the values to the new first member when the first is deleted",
      members: [{ id: "m-blue", name: "Blue", value: 1 }, { id: "m-red", name: "Red", value: 0 }],
      row: "member:0",
      description: "Blue is used 1 time in 1 asset. Values using Blue are set to Red. Undo in this tab sets them back.",
      rewrite: { typeDocumentId: "enum:assets/Colors.hasset", typeGuid: "e1", memberName: "Blue", change: { kind: "removeEnumMember", memberId: "m-blue", replacement: "m-red" } },
    },
    {
      label: "says nothing about values and rewrites nothing for the last member",
      members: [{ id: "m-blue", name: "Blue", value: 1 }],
      row: "member:0",
      description: "Blue is referenced 1 time in 1 asset. Deleting it leaves those references broken.",
      rewrite: null,
    },
  ])("for an enum member a stored value uses, $label", ({ members, row, description, rewrite }) => {
    harness.content = { kind: "enum", guid: "e1", name: "Colors", members };
    harness.user = {
      members: [{ id: "tint", kind: "variable", name: "Tint", typeId: "enum", typeClassId: "e1", defaultValue: "m-blue" }],
      nodes: [],
      edges: [],
    };
    render(<TypeAssetEditingProvider><TypeMembersPanel {...({} as IDockviewPanelProps)} /></TypeAssetEditingProvider>);
    selectRow(row);
    fireEvent.click(screen.getByTestId("enum-remove-member"));
    expect(screen.getByTestId("delete-references-description").textContent).toBe(description);
    fireEvent.click(screen.getByTestId("delete-references-confirm"));
    if (rewrite) {
      expect(deleteTypeMember).toHaveBeenCalledWith(rewrite);
      expect(applyAssetDocumentChange).not.toHaveBeenCalled();
      return;
    }
    expect(deleteTypeMember).not.toHaveBeenCalled();
    expect(applyAssetDocumentChange).toHaveBeenCalledWith("enum:assets/Colors.hasset", expect.objectContaining({ members: [] }));
  });

  it("says why a member could not be deleted", async () => {
    harness.content = { kind: "enum", guid: "e1", name: "Colors", members: [{ id: "m-red", name: "Red", value: 0 }, { id: "m-blue", name: "Blue", value: 1 }] };
    harness.user = { members: [{ id: "tint", kind: "variable", name: "Tint", typeId: "enum", typeClassId: "e1", defaultValue: "m-blue" }], nodes: [], edges: [] };
    deleteTypeMember.mockRejectedValueOnce(new Error("assets/Hero.class.hasset: Locked by Ada"));
    render(<TypeAssetEditingProvider><TypeMembersPanel {...({} as IDockviewPanelProps)} /></TypeAssetEditingProvider>);
    selectRow("member:1");
    fireEvent.click(screen.getByTestId("enum-remove-member"));
    fireEvent.click(screen.getByTestId("delete-references-confirm"));
    expect((await screen.findByTestId("enum-delete-error")).textContent).toBe("Blue could not be deleted: assets/Hero.class.hasset: Locked by Ada");
  });

  it("says how many Map entries keep the deleted member as their key", () => {
    harness.content = { kind: "enum", guid: "e1", name: "Colors", members: [{ name: "Red", value: 0 }, { name: "Blue", value: 1 }] };
    harness.user = {
      members: [{ id: "costs", kind: "variable", name: "Costs", typeId: "int", container: "map", keyTypeId: "enum", keyTypeClassId: "e1",
        defaultValue: [{ key: "Red", value: 1 }, { key: "Blue", value: 2 }] }],
      nodes: [],
      edges: [],
    };
    render(<TypeAssetEditingProvider><TypeMembersPanel {...({} as IDockviewPanelProps)} /></TypeAssetEditingProvider>);
    selectRow("member:1");
    fireEvent.click(screen.getByTestId("enum-remove-member"));
    expect(screen.getByTestId("delete-references-kept-keys").textContent)
      .toBe("1 Map entry keeps Blue as its key, because its Map already has Red.");
  });

  it("removes an enum member nothing uses without asking", () => {
    harness.user = { nodes: [{ id: "make", type: "enum.make", position: { x: 0, y: 0 }, data: { enumGuid: "e1", "default:value": "Other" } }], edges: [] };
    render(<TypeAssetEditingProvider><TypeMembersPanel {...({} as IDockviewPanelProps)} /></TypeAssetEditingProvider>);
    selectRow("member:0");
    fireEvent.click(screen.getByTestId("enum-remove-member"));
    expect(screen.queryByTestId("delete-references-dialog")).toBeNull();
    expect(applyAssetDocumentChange).toHaveBeenCalledWith("enum:assets/Colors.hasset", expect.objectContaining({ members: [] }));
  });
});
