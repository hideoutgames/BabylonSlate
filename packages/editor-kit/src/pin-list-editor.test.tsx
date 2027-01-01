import { afterEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { PinListEditor, type PinListEditorProps, type PinListRow } from "./pin-list-editor";
import { AssetOpenProvider } from "./asset-picker-control";
import { strayReferences } from "./test-support/stray-references";

if (typeof window.PointerEvent === "undefined") {
  class PointerEventPolyfill extends MouseEvent {
    constructor(type: string, init?: MouseEventInit) {
      super(type, init);
    }
  }
  Object.defineProperty(window, "PointerEvent", {
    value: PointerEventPolyfill,
  });
}

function StatefulPinList(props: Omit<PinListEditorProps, "rows" | "onChange"> & { initial: PinListRow[] }) {
  const { initial, ...rest } = props;
  const [current, setCurrent] = useState(initial);
  return <PinListEditor {...rest} rows={current} onChange={setCurrent} />;
}

async function pickAddType(trigger: string, type: string) {
  fireEvent.click(screen.getByTestId(trigger));
  fireEvent.click(await screen.findByTestId(`search-item-${type}`));
  // The menu unmounts once its close animation ends, an animation frame later in real time: wait for it,
  // or whether its search box is still there depends on how fast the machine ran the steps after this.
  await waitFor(() => expect(screen.queryByTestId(`search-item-${type}`)).toBeNull());
}

const rows: PinListRow[] = [
  { id: "a", name: "amount", type: "float", direction: "in" },
  { id: "b", name: "result", type: "bool", direction: "out" },
];

describe("PinListEditor", () => {
  afterEach(() => {
    cleanup();
  });

  it("names execution rows as the canvas draws their pins, keeping their stored names", () => {
    const onChange = vi.fn();
    render(<PinListEditor rows={[
      { id: "exec", name: "exec", type: "exec", direction: "in" },
      { id: "then", name: "then", type: "exec", direction: "out" },
      { id: "a", name: "amount", type: "float", direction: "in" },
    ]} onChange={onChange} />);
    expect(screen.getByTestId("pin-exec-name").textContent).toBe("Exec");
    expect(screen.getByTestId("pin-then-name").textContent).toBe("Then");
    // A typed name stays exactly as typed.
    expect(screen.getByTestId("pin-a-name").textContent).toBe("amount");
    expect(screen.getByRole("button", { name: "Remove Then" })).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("moves and removes rows", () => {
    const onChange = vi.fn();
    render(<PinListEditor rows={rows} onChange={onChange} />);
    screen.getByTestId("pin-a-move-down").click();
    expect(onChange.mock.calls[0]![0].map((row: PinListRow) => row.id)).toEqual(
      ["b", "a"],
    );
    onChange.mockClear();
    screen.getByRole("button", { name: "Remove amount" }).click();
    expect(onChange).toHaveBeenCalledWith([rows[1]]);
    expect(screen.queryAllByText("Remove")).toEqual([]);
  });

  it("duplicates the selected row with its settings, a new id and a free name, right after it, and selects the copy", () => {
    const onChange = vi.fn();
    const onSelect = vi.fn();
    const source: PinListRow[] = [
      { id: "a", name: "amount", type: "float", direction: "in", optional: true, defaultValue: "2", unit: "s" },
      { id: "b", name: "amount_1", type: "bool", direction: "in" },
    ];
    render(<PinListEditor rows={source} onChange={onChange} onSelect={onSelect} />);
    expect((screen.getByTestId("pin-duplicate") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByTestId("pin-row-a"));
    fireEvent.click(screen.getByRole("button", { name: "Duplicate" }));
    expect(onChange).toHaveBeenCalledTimes(1);
    const next = onChange.mock.calls[0]![0] as PinListRow[];
    expect(next.map((row) => row.name)).toEqual(["amount", "amount_2", "amount_1"]);
    expect(next[1]).toEqual({ ...source[0], id: expect.stringMatching(/^p_/), name: "amount_2" });
    expect(onSelect).toHaveBeenLastCalledWith(next[1]!.id);
  });

  it("hands a duplicate to onDuplicate instead of onChange when the host takes it", () => {
    const onChange = vi.fn();
    const onDuplicate = vi.fn();
    render(<PinListEditor rows={rows} onChange={onChange} onDuplicate={onDuplicate} selectedId="b" />);
    fireEvent.click(screen.getByTestId("pin-duplicate"));
    expect(onChange).not.toHaveBeenCalled();
    expect(onDuplicate).toHaveBeenCalledWith("b", [rows[0], rows[1], expect.objectContaining({ name: "result_1", type: "bool" })]);
  });

  it.each([
    ["object", "Hero"],
    ["struct", "engine:TagContainer"],
  ] as const)("edits a %s pin's container without losing its type constraint", (type, typeClassId) => {
    const onChange = vi.fn();
    const row = { id: "items", name: "Items", type, typeClassId };
    const view = render(<PinListEditor rows={[row]} selectedId="items" showContainer showOptional={false} showDefault={false} onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Array" }));
    expect(onChange).toHaveBeenLastCalledWith([expect.objectContaining({ type, typeClassId, container: "array" })]);
    view.rerender(<PinListEditor rows={[{ ...row, container: "array" }]} selectedId="items" showContainer showOptional={false} showDefault={false} onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Map" }));
    expect(onChange).toHaveBeenLastCalledWith([expect.objectContaining({ type, typeClassId, container: "map", keyTypeId: "string" })]);
  });

  it("keeps typeClassId on object pins and exposes a Class Type picker", async () => {
    const onChange = vi.fn();
    render(
      <PinListEditor
        rows={[
          {
            id: "a",
            name: "target",
            type: "object",
            direction: "in",
            typeClassId: "Hero",
          },
        ]}
        selectedId="a"
        classEntries={[{ id: "Hero", name: "Hero" }, { id: "Actor", name: "Actor" }]}
        onChange={onChange}
      />,
    );
    expect(screen.getByTestId("pin-a-class-type")).toBeTruthy();
    expect(screen.getByTestId("pin-a-class-type").textContent).toContain("Hero");
    expect(screen.getByTestId("pin-a-class-type").textContent).toContain("Class");
    expect(
      screen
        .getByTestId("pin-a-class-type")
        .querySelector("[data-type-family]")
        ?.getAttribute("data-type-family"),
    ).toBe("class");
    screen.getByTestId("pin-a-class-type").click();
    await waitFor(() => {
      expect(screen.getByTestId("search-item-Actor")).toBeTruthy();
    });
    screen.getByTestId("search-item-Actor").click();
    expect(onChange).toHaveBeenCalledWith([
      expect.objectContaining({ id: "a", typeClassId: "Actor" }),
    ]);
  });

  it("shows a Structure AssetPicker when typeAssets is passed even if empty", () => {
    render(
      <PinListEditor
        rows={[
          {
            id: "a",
            name: "stats",
            type: "struct",
            direction: "in",
          },
        ]}
        selectedId="a"
        typeAssets={[]}
        onChange={() => {}}
      />,
    );
    expect(screen.getByTestId("pin-a-type-asset")).toBeTruthy();
  });

  it("selects nested Data Definitions without offering Structure assets in field editors", async () => {
    const onChange = vi.fn();
    render(<PinListEditor rows={[{ id: "field", name: "Stats", type: "struct" }]}
      selectedId="field" itemLabel="Field" structAssetType="DataDefinition"
      typeAssets={[{ guid: "stats", name: "Stats", type: "DataDefinition" }, { guid: "structure", name: "LegacyShape", type: "Structure" }]}
      onChange={onChange} />);
    fireEvent.click(screen.getByTestId("pin-field-type-asset"));
    await waitFor(() => expect(screen.getByTestId("search-item-stats")).toBeTruthy());
    expect(screen.queryByTestId("search-item-structure")).toBeNull();
    fireEvent.click(screen.getByTestId("search-item-stats"));
    expect(onChange).toHaveBeenCalledWith([expect.objectContaining({ id: "field", type: "struct", typeClassId: "stats" })]);
  });

  it("selects function pin Definitions alongside Structures when row selection is uncontrolled", async () => {
    const onChange = vi.fn();
    render(<PinListEditor rows={[{ id: "input", name: "Item", type: "struct", direction: "in" }]}
      typeAssets={[{ guid: "item", name: "Item", type: "DataDefinition" }, { guid: "shape", name: "Shape", type: "Structure" }]}
      onChange={onChange} />);
    expect(screen.queryByTestId("pin-input-type-asset")).toBeNull();
    fireEvent.focus(screen.getByTestId("pin-row-input"));
    fireEvent.click(screen.getByTestId("pin-input-type-asset"));
    expect(await screen.findByTestId("search-item-item")).toBeTruthy();
    expect(screen.getByTestId("search-item-shape")).toBeTruthy();
    fireEvent.click(screen.getByTestId("search-item-item"));
    expect(onChange).toHaveBeenCalledWith([{ id: "input", name: "Item", type: "struct", direction: "in", typeClassId: "item" }]);
  });

  it("keeps typeClassId when switching to struct or enum and shows an asset picker", async () => {
    const onChange = vi.fn();
    render(
      <PinListEditor
        rows={[
          {
            id: "a",
            name: "stats",
            type: "struct",
            direction: "in",
            typeClassId: "struct-stats",
          },
        ]}
        selectedId="a"
        typeAssets={[
          { guid: "struct-stats", name: "Stats", type: "Structure" },
          { guid: "enum-team", name: "Team", type: "Enum" },
        ]}
        onChange={onChange}
      />,
    );
    expect(screen.getByTestId("pin-a-type-asset")).toBeTruthy();
    expect(screen.getByTestId("pin-a-type-asset").textContent).toContain("Stats");
    screen.getByTestId("pin-a-type-asset").click();
    await waitFor(() => {
      expect(screen.getByTestId("search-item-struct-stats")).toBeTruthy();
    });
  });

  it("shows Open Asset beside a Structure type picker", () => {
    const openAsset = vi.fn();
    render(
      <AssetOpenProvider
        value={{
          canOpen: (guid) => guid === "struct-stats",
          openAsset,
        }}
      >
        <PinListEditor
          rows={[
            {
              id: "a",
              name: "stats",
              type: "struct",
              direction: "in",
              typeClassId: "struct-stats",
            },
          ]}
          selectedId="a"
          typeAssets={[
            { guid: "struct-stats", name: "Stats", type: "Structure" },
          ]}
          onChange={() => {}}
        />
      </AssetOpenProvider>,
    );
    screen.getByTestId("pin-a-type-asset-open").click();
    expect(openAsset).toHaveBeenCalledWith("struct-stats");
  });

  it("clears an Object class constraint when switching the pin type to enum", async () => {
    const onChange = vi.fn();
    render(
      <PinListEditor
        rows={[
          {
            id: "a",
            name: "team",
            type: "object",
            direction: "in",
            typeClassId: "Hero",
          },
        ]}
        selectedId="a"
        classEntries={[{ id: "Hero", name: "Hero" }]}
        typeAssets={[{ guid: "enum-team", name: "Team", type: "Enum" }]}
        onChange={onChange}
      />,
    );
    screen.getByTestId("pin-a-type").click();
    await waitFor(() => {
      expect(screen.getByTestId("search-item-enum")).toBeTruthy();
    });
    screen.getByTestId("search-item-enum").click();
    expect(onChange).toHaveBeenCalledWith([
      { id: "a", name: "team", type: "enum", direction: "in" },
    ]);
  });

  it("shows the folder of a picked Class whose name another one has, and only the name of the others", () => {
    const pin = (id: string) => ({ id, name: id, type: "object" as const, direction: "in" as const, typeClassId: id });
    const shown = (id: string) => {
      render(
        <PinListEditor
          rows={["Enemy_2", "Hero", "Gone"].map(pin)}
          selectedId={id}
          classEntries={[
            { id: "Enemy", name: "Enemy", path: "Content/Enemy.class.hasset" },
            { id: "Enemy_2", name: "Enemy", classId: "Enemy_2", path: "Content/Forest/Enemy_2.class.hasset" },
            { id: "Hero", name: "Hero", path: "Content/Hero.class.hasset" },
          ]}
          onChange={() => {}}
        />,
      );
      const button = screen.getByTestId(`pin-${id}-class-type`);
      const seen = [button.textContent, button.querySelector("[title]")?.getAttribute("title")];
      cleanup();
      return seen;
    };
    expect(["Enemy_2", "Hero", "Gone"].map(shown)).toEqual([
      ["Enemy (Content/Forest)Class", "Enemy (Enemy_2)"], ["HeroClass", undefined], ["GoneClass", undefined],
    ]);
  });

  it("keeps a class constraint when switching an Object pin to Class", async () => {
    const onChange = vi.fn();
    render(
      <PinListEditor
        rows={[{ id: "a", name: "target", type: "object", direction: "in", typeClassId: "Hero" }]}
        selectedId="a"
        classEntries={[{ id: "Hero", name: "Hero" }]}
        onChange={onChange}
      />,
    );
    screen.getByTestId("pin-a-type").click();
    await waitFor(() => {
      expect(screen.getByTestId("search-item-class")).toBeTruthy();
    });
    screen.getByTestId("search-item-class").click();
    expect(onChange).toHaveBeenCalledWith([
      expect.objectContaining({ id: "a", type: "class", typeClassId: "Hero" }),
    ]);
  });

  it("shows Class Type for Object pins constrained to Actor", async () => {
    const onChange = vi.fn();
    render(
      <PinListEditor
        rows={[
          {
            id: "a",
            name: "pawn",
            type: "object",
            direction: "in",
            typeClassId: "Actor",
          },
        ]}
        selectedId="a"
        classEntries={[
          { id: "Actor", name: "Actor" },
          { id: "Hero", name: "Hero" },
        ]}
        onChange={onChange}
      />,
    );
    expect(screen.getByTestId("pin-a-class-type")).toBeTruthy();
    expect(screen.getByTestId("pin-a-class-type").textContent).toContain("Actor");
    screen.getByTestId("pin-a-class-type").click();
    await waitFor(() => {
      expect(screen.getByTestId("search-item-Hero")).toBeTruthy();
    });
    screen.getByTestId("search-item-Hero").click();
    expect(onChange).toHaveBeenCalledWith([
      expect.objectContaining({ id: "a", typeClassId: "Hero" }),
    ]);
  });

  it.each(["Texture", "RenderTarget", "RenderTargetTexture"])("selects %s as an asset pin constraint", async (assetType) => {
    const onChange = vi.fn();
    render(
      <PinListEditor
        rows={[
          {
            id: "a",
            name: "cue",
            type: "asset",
            direction: "in",
            typeClassId: "Audio",
          },
        ]}
        selectedId="a"
        onChange={onChange}
      />,
    );
    expect(screen.getByTestId("pin-a-asset-type").textContent).toContain("Audio");
    screen.getByTestId("pin-a-asset-type").click();
    await waitFor(() => {
      expect(screen.getByTestId(`search-item-${assetType}`)).toBeTruthy();
    });
    screen.getByTestId(`search-item-${assetType}`).click();
    expect(onChange).toHaveBeenCalledWith([
      expect.objectContaining({ id: "a", typeClassId: assetType }),
    ]);
  });

  it("keeps compact host-managed field details separate while adding above the list", async () => {
    const onChange = vi.fn();
    const onSelect = vi.fn();
    render(<PinListEditor rows={[{ id: "stats", name: "Stats", type: "struct" }]}
      selectedId="stats" itemLabel="Field" addPosition="top" showDetails={false}
      showContainer typeAssets={[]} onSelect={onSelect} onChange={onChange} />);
    expect(screen.queryByTestId("pin-stats-type-asset")).toBeNull();
    expect(screen.queryByRole("button", { name: "Array" })).toBeNull();
    fireEvent.click(screen.getByTestId("pin-stats-name"));
    expect(onSelect).toHaveBeenCalledWith("stats");
    const add = screen.getByRole("button", { name: "Add Field" });
    expect(add.compareDocumentPosition(screen.getByTestId("pin-row-stats")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await pickAddType("pin-add", "int");
    expect(onChange).toHaveBeenCalledWith([
      { id: "stats", name: "Stats", type: "struct" },
      expect.objectContaining({ name: "NewField", type: "int" }),
    ]);
  });

  it("gives a Delegate row the Signature of a picked Event Dispatcher", async () => {
    const onRows = vi.fn();
    function Probe() {
      const [current, setCurrent] = useState<PinListRow[]>([{ id: "cb", name: "Callback", type: "float" }]);
      return (
        <PinListEditor
          rows={current}
          selectedId="cb"
          showOptional={false}
          showDefault={false}
          types={["float", "delegate"]}
          delegateSignatures={[{
            id: "Enemy::On Damaged", label: "On Damaged", description: "Enemy",
            signature: [{ typeId: "float" }, { typeId: "object", typeClassId: "Actor" }],
          }]}
          onChange={(next) => { setCurrent(next); onRows(next); }}
        />
      );
    }
    render(<Probe />);

    fireEvent.click(screen.getByTestId("pin-cb-type"));
    fireEvent.click(await screen.findByTestId("search-item-delegate"));
    expect(onRows).toHaveBeenLastCalledWith([expect.objectContaining({ type: "delegate", signature: [] })]);
    expect(screen.getByTestId("pin-cb-signature").textContent).toBe("No Inputs");

    fireEvent.click(screen.getByTestId("pin-cb-signature"));
    fireEvent.click(await screen.findByTestId("search-item-Enemy::On Damaged"));
    expect(onRows).toHaveBeenLastCalledWith([expect.objectContaining({
      type: "delegate",
      typeClassId: "Enemy::On Damaged",
      signature: [{ typeId: "float" }, { typeId: "object", typeClassId: "Actor" }],
    })]);
    expect(screen.getByTestId("pin-cb-signature").textContent).toBe("On Damaged (Enemy)");
  });

  it("drops a Delegate row's signature and its dispatcher when the type changes", async () => {
    const onChange = vi.fn();
    render(
      <PinListEditor
        rows={[{ id: "cb", name: "Callback", type: "delegate", typeClassId: "Enemy::On Damaged", signature: [{ typeId: "float" }] }]}
        types={["float", "delegate"]}
        onChange={onChange}
      />,
    );

    await pickAddType("pin-cb-type", "float");

    const row = onChange.mock.calls.at(-1)![0][0] as PinListRow;
    expect(row.type).toBe("float");
    expect(row).not.toHaveProperty("signature");
    expect(row).not.toHaveProperty("typeClassId");
  });

  it("adds an output pin of the picked type", async () => {
    const onChange = vi.fn();
    render(
      <PinListEditor rows={[]} onChange={onChange} showDirection />,
    );
    await pickAddType("pin-add-output", "bool");
    expect(onChange).toHaveBeenCalledWith([
      expect.objectContaining({
        name: "NewPin",
        type: "bool",
        direction: "out",
      }),
    ]);
  });

  it("names a new row after creation and renames on double-click", async () => {
    render(<StatefulPinList initial={[{ id: "f", name: "NewField", type: "float" }]} itemLabel="Field" showOptional={false} showDefault={false} />);
    await pickAddType("pin-add", "string");
    const input = screen.getByRole("textbox", { name: "Field 2 name" }) as HTMLInputElement;
    expect(input.value).toBe("NewField_1");
    await waitFor(() => expect(document.activeElement).toBe(input));
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, "NewField_1".length]);
    fireEvent.change(input, { target: { value: "Label" } });
    const now = performance.now();
    const clock = vi.spyOn(performance, "now").mockReturnValue(now + 1000);
    fireEvent.blur(input);
    clock.mockRestore();
    expect(screen.queryByRole("textbox")).toBeNull();
    const name = screen.getByText("Label");
    fireEvent.doubleClick(name);
    const again = screen.getByRole("textbox", { name: "Field 2 name" }) as HTMLInputElement;
    expect(again.value).toBe("Label");
    fireEvent.change(again, { target: { value: "Ignored" } });
    fireEvent.keyDown(again, { key: "Escape" });
    expect(screen.getByText("Label")).toBeTruthy();
    expect(screen.queryByText("Ignored")).toBeNull();
  });

  it("shows optional and default on the selected row", () => {
    const onChange = vi.fn();
    render(
      <PinListEditor
        rows={rows.slice(0, 1)}
        selectedId="a"
        onChange={onChange}
      />,
    );
    fireEvent.click(screen.getByTestId("pin-a-optional"));
    expect(onChange).toHaveBeenCalledWith([
      expect.objectContaining({ id: "a", optional: true }),
    ]);
    expect(screen.getByTestId("pin-a-default")).toBeTruthy();
  });

  it("offers Pass-By-Reference on function inputs only", () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <PinListEditor rows={rows.slice(0, 1)} selectedId="a" onChange={onChange}
        showOptional={false} showDefault={false} showPassByReference />,
    );
    fireEvent.click(screen.getByTestId("pin-a-by-reference"));
    expect(onChange).toHaveBeenCalledWith([expect.objectContaining({ id: "a", byReference: true })]);
    rerender(<PinListEditor rows={rows.slice(0, 1)} selectedId="a" onChange={onChange} showOptional={false} showDefault={false} />);
    expect(screen.queryByTestId("pin-a-by-reference")).toBeNull();
  });

  it("hides optional and default when those extras are disabled", () => {
    render(
      <PinListEditor
        rows={rows.slice(0, 1)}
        selectedId="a"
        onChange={() => {}}
        showOptional={false}
        showDefault={false}
      />,
    );
    expect(screen.queryByTestId("pin-a-optional")).toBeNull();
    expect(screen.queryByTestId("pin-a-default")).toBeNull();
  });

  it("keeps Class Type when optional and default extras are disabled", () => {
    render(
      <PinListEditor
        rows={[
          {
            id: "a",
            name: "target",
            type: "object",
            direction: "in",
            typeClassId: "Hero",
          },
        ]}
        selectedId="a"
        classEntries={[{ id: "Hero", name: "Hero" }]}
        onChange={() => {}}
        showOptional={false}
        showDefault={false}
      />,
    );
    expect(screen.queryByTestId("pin-a-optional")).toBeNull();
    expect(screen.queryByTestId("pin-a-default")).toBeNull();
    expect(screen.getByTestId("pin-a-class-type")).toBeTruthy();
  });

  it("adds an input pin with direction", async () => {
    const onChange = vi.fn();
    render(
      <PinListEditor rows={rows} onChange={onChange} showDirection />,
    );
    await pickAddType("pin-add-input", "int");
    expect(onChange).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ name: "NewPin", type: "int", direction: "in" }),
      ]),
    );
  });

  it("hides add, move and duplicate controls when readOnly", () => {
    render(<PinListEditor rows={rows} onChange={() => {}} readOnly />);
    expect(screen.queryByTestId("pin-add")).toBeNull();
    expect(screen.queryByTestId("pin-a-move-up")).toBeNull();
    expect(screen.queryByTestId("pin-duplicate")).toBeNull();
    fireEvent.doubleClick(screen.getByTestId("pin-a-name"));
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});

describe("two lists with the same pins", () => {
  afterEach(cleanup);

  it("labels the fields of its own list while another list with the same pins is mounted", () => {
    const initial: PinListRow[] = [
      { id: "a", name: "A", type: "float", defaultValue: "1" },
      { id: "b", name: "B", type: "class", typeClassId: "Actor" },
      { id: "c", name: "C", type: "enum" },
      { id: "d", name: "D", type: "delegate" },
    ];
    const list = <StatefulPinList initial={initial} showUnit showPassByReference typeAssets={[]} />;
    render(<><div>{list}</div><div data-testid="shown">{list}</div></>);
    const shown = screen.getByTestId("shown");
    // A list shows the fields of its selected pin.
    for (const { id } of initial) {
      for (const row of screen.getAllByTestId(`pin-row-${id}`)) fireEvent.click(row);
      expect(shown.querySelector("label[for]"), id).toBeTruthy();
      expect(strayReferences(shown), id).toEqual([]);
    }
    for (const row of screen.getAllByTestId("pin-row-a")) fireEvent.click(row);
    fireEvent.click(within(shown).getByText("Optional"));
    expect(within(shown).getByTestId("pin-a-optional").getAttribute("aria-checked")).toBe("true");
    expect(screen.getAllByTestId("pin-a-optional")[0]!.getAttribute("aria-checked")).toBe("false");
  });
});
