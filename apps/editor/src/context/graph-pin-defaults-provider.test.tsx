import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { AssetCreateProvider } from "@haptic/editor-kit";
import type { PinType } from "@haptic/scripting";
import { GraphEditor, PinDefaultEditorContext, type PinDefaultEditorRequest } from "@haptic/graph-ui";
import type { SerializedGraph } from "@haptic/core";
import { GraphPinDefaultEditor, GraphPinDefaultsProvider, type GraphPinDefaultCatalogs } from "./graph-pin-defaults-provider";
import { useDataEntryPaths } from "./data-tree-catalog-context";
import { classParentLookup } from "../lib/content-browser-helpers";
import { subclassClassEntries } from "../lib/component-property-rows";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { hydrateSerializedGraphForEditor } from "../services/graph-validation";
import { commitLogicGraph } from "../lib/logic-graph-document";

afterEach(cleanup);

const assets = [
  { path: "assets/Hero.class.hasset", header: { guid: "hero", type: "Class", name: "Hero", parentClass: "Actor" } },
  { path: "assets/Service.class.hasset", header: { guid: "service", type: "Class", name: "Service", parentClass: "Object" } },
  { path: "assets/Brick.texture.hasset", header: { guid: "brick", type: "Texture", name: "Brick" } },
  { path: "assets/BrickSound.audio.hasset", header: { guid: "sound", type: "Audio", name: "Brick Sound" } },
  { path: "assets/Tool.class.hasset", header: { guid: "tool", type: "Class", name: "Tool", parentClass: "EditorUtilityObject" } },
  { path: "assets/Items.hasset", header: { guid: "items", type: "DataTree", name: "Items", payload: {
    defaultDefinitionGuid: "weapon", entries: [{ id: "stable-sword", parentId: null, name: "Sword", values: {} }],
  } } },
];
const documents = {
  assetRegistry: { list: () => assets },
  openDocuments: [] as { ref: { kind: "data-tree"; path: string }; content: unknown }[],
};
vi.mock("./document-context", async () =>
  (await import("../testing/document-context-mock")).documentContextMock(() => documents),
);
beforeEach(() => { documents.openDocuments = []; });
const catalogs: GraphPinDefaultCatalogs = {
  assets,
  pickerAssets: assets.map((asset) => ({ guid: asset.header.guid, name: asset.header.name, type: asset.header.type, path: asset.path })),
  assetEntries: assets.map((asset) => ({ id: asset.header.guid, name: asset.header.name, type: asset.header.type })),
  classEntries: subclassClassEntries("Object", assets),
  parentOf: classParentLookup(assets),
  enumMembers: { mood: [{ id: "m-ready", name: "Ready" }, { id: "m-moving", name: "inMotion" }] },
  materialDocuments: [],
  dataTrees: [],
};

function request(type: PinType, value: unknown, extra: Partial<PinDefaultEditorRequest> = {}): PinDefaultEditorRequest {
  return {
    nodeId: "node", nodeType: "test.literal", nodeData: {},
    pin: { id: "value", name: "Value", direction: "in", kind: "data", type },
    value, preview: { kind: "string", text: "Display Text Is Not The Stored Value" },
    disabled: false, onChange: vi.fn(), ...extra,
  };
}

describe("project-backed inline pin defaults", () => {
  it("switches entry-path defaults between live tree paths and free text without following entry IDs", async () => {
    const onChange = vi.fn();
    const graph: SerializedGraph = {
      nodes: [
        { id: "source", type: "variables.get", position: { x: 0, y: 200 }, data: {
          __pins: [{ id: "value", name: "Value", direction: "out", kind: "data", type: { kind: "assetRef", assetType: "DataTree" } }],
        } },
        { id: "read", type: "data.readEntry", position: { x: 0, y: 0 }, data: {
          __nodeType: "data.readEntry", "default:tree": "items", "default:entryPath": "Sword",
          __pins: [
            { id: "tree", name: "Tree", direction: "in", kind: "data", type: { kind: "assetRef", assetType: "DataTree" } },
            { id: "entryPath", name: "Entry Path", direction: "in", kind: "data", type: { kind: "string" } },
          ],
        } },
      ], edges: [],
    };
    const show = (value: SerializedGraph) => <GraphPinDefaultsProvider><GraphEditor initialGraph={value} onChange={onChange} /></GraphPinDefaultsProvider>;
    const view = render(show(graph));
    const picker = () => screen.getByTestId("property-read:entryPath");
    expect(picker().getAttribute("role")).toBe("combobox");
    expect(picker().textContent).toContain("Sword");

    documents.openDocuments = [{ ref: { kind: "data-tree", path: "assets/Items.hasset" }, content: {
      defaultDefinitionGuid: "weapon", entries: [{ id: "stable-sword", parentId: null, name: "Longsword", values: {} }],
    } }];
    view.rerender(show(graph));
    expect(picker().textContent).toContain("Missing Entry (Sword)");
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(picker());
    const option = await screen.findByTestId("search-item-Longsword");
    fireEvent.pointerDown(option, { pointerType: "mouse" });
    fireEvent.click(option);
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    const edited = onChange.mock.lastCall![0] as SerializedGraph;
    expect(edited.nodes.find((node) => node.id === "read")?.data["default:entryPath"]).toBe("Longsword");
    expect(edited.nodes.find((node) => node.id === "read")?.data["default:entryId"]).toBeUndefined();

    const cleared = { ...edited, nodes: edited.nodes.map((node) => node.id === "read"
      ? { ...node, data: { ...node.data, "default:tree": "" } } : node) };
    view.rerender(show(cleared));
    const textbox = await screen.findByTestId("pin-default-read-entryPath");
    expect(textbox.tagName).toBe("INPUT");
    expect((textbox as HTMLInputElement).value).toBe("Longsword");
    fireEvent.change(textbox, { target: { value: "Dynamic Name" } });
    fireEvent.blur(textbox);
    await waitFor(() => expect((onChange.mock.lastCall![0] as SerializedGraph).nodes.find((node) => node.id === "read")?.data["default:entryPath"]).toBe("Dynamic Name"));

    view.rerender(show({ ...edited, edges: [{ id: "sheet-input", source: "source", sourceHandle: "value", target: "read", targetHandle: "tree" }] }));
    await waitFor(() => {
      expect(screen.queryByTestId("property-read:entryPath")).toBeNull();
      expect((screen.getByTestId("pin-default-read-entryPath") as HTMLInputElement).value).toBe("Longsword");
    });
    view.rerender(show(edited));
    await waitFor(() => expect(picker().textContent).toContain("Longsword"));
  });

  it("selects an enum member by its label and stores the member's id", async () => {
    const input = request({ kind: "enumRef", guid: "mood" }, "m-ready");
    render(<GraphPinDefaultEditor request={input} catalogs={catalogs} />);
    fireEvent.click(screen.getByRole("combobox", { name: "Value" }));
    const option = await screen.findByRole("option", { name: "inMotion" });
    fireEvent.pointerDown(option, { pointerType: "mouse" });
    fireEvent.click(option);
    expect(input.onChange).toHaveBeenCalledWith("m-moving");
  });

  it("limits class choices to the pin's ancestry constraint and writes the selected class ID", () => {
    const input = request({ kind: "classRef", classId: "Actor" }, "Actor");
    render(<GraphPinDefaultEditor request={input} catalogs={catalogs} />);
    fireEvent.click(screen.getByRole("button", { name: "Value" }));
    expect(screen.queryByTestId("search-item-Service")).toBeNull();
    fireEvent.click(screen.getByTestId("search-item-Hero"));
    expect(input.onChange).toHaveBeenCalledWith("Hero");
  });

  it("shows an unset Class pin as a muted None, not its base class, and still filters the picker by it", () => {
    const input = request({ kind: "classRef", classId: "Actor" }, "");
    render(<GraphPinDefaultEditor request={input} catalogs={catalogs} />);
    const button = screen.getByRole("button", { name: "Value" });
    expect(button.textContent).toBe("None");
    expect(within(button).getByText("None").className).toContain("text-muted-foreground");
    fireEvent.click(button);
    expect(screen.queryByTestId("search-item-Service")).toBeNull();
    expect(screen.getByTestId("search-item-Hero")).toBeTruthy();
  });

  it("filters asset choices by pin type and stores the guid rather than its display name", () => {
    const input = request({ kind: "assetRef", assetType: "Texture" }, "");
    render(<GraphPinDefaultEditor request={input} catalogs={catalogs} />);
    fireEvent.click(screen.getByRole("button", { name: "Value" }));
    expect(screen.queryByTestId("search-item-sound")).toBeNull();
    fireEvent.click(screen.getByTestId("search-item-brick"));
    expect(input.onChange).toHaveBeenCalledWith("brick");
  });

  it.each([
    ["data.readEntry", "tree", "DataTree"],
    ["editorData.updateEntry", "tree", "DataTree"],
  ])("creates a typed %s reference from its inline %s picker", async (nodeType, pinId, assetType) => {
    const createAsset = vi.fn(async () => "created-data");
    const input = request({ kind: "assetRef", assetType }, "", {
      nodeType, nodeData: { definitionGuid: "weapon" },
      pin: { id: pinId, name: "Value", direction: "in", kind: "data", type: { kind: "assetRef", assetType } },
    });
    render(<AssetCreateProvider value={{ canCreate: (type) => type === assetType, typeLabel: (type) => type, createAsset }}>
      <GraphPinDefaultEditor request={input} catalogs={catalogs} />
    </AssetCreateProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Value" }));
    fireEvent.change(screen.getByTestId("graph-pin-asset-picker-query"), { target: { value: "New Weapon" } });
    fireEvent.click(screen.getByTestId(`search-item-__create__${assetType}`));
    await waitFor(() => expect(input.onChange).toHaveBeenCalledWith("created-data"));
    expect(createAsset).toHaveBeenCalledWith({ type: assetType, name: "New Weapon", defaultDefinitionGuid: "weapon" });
  });

  it("uses the owning editor graph's class access for a general Class pin", () => {
    const input = request({ kind: "classRef", classId: "Object" }, "Object");
    render(<GraphPinDefaultEditor request={input} catalogs={catalogs} editorGraph />);
    fireEvent.click(screen.getByRole("button", { name: "Value" }));
    fireEvent.click(screen.getByTestId("search-item-Tool"));
    expect(input.onChange).toHaveBeenCalledWith("Tool");
  });

  it("closes an asset picker when its pin constraint changes and uses the new constraint when reopened", () => {
    const input = request({ kind: "assetRef", assetType: "Texture" }, "");
    const view = render(<GraphPinDefaultEditor request={input} catalogs={catalogs} />);
    fireEvent.click(screen.getByRole("button", { name: "Value" }));
    expect(screen.getByTestId("search-item-brick")).toBeTruthy();
    const next = { ...input, pin: { ...input.pin, type: { kind: "assetRef", assetType: "Audio" } } };
    view.rerender(<GraphPinDefaultEditor request={next} catalogs={catalogs} />);
    fireEvent.click(screen.getByRole("button", { name: "Value" }));
    expect(screen.queryByTestId("search-item-brick")).toBeNull();
    fireEvent.click(screen.getByTestId("search-item-sound"));
    expect(input.onChange).toHaveBeenCalledOnce();
    expect(input.onChange).toHaveBeenCalledWith("sound");
  });

  it("disables reference controls while retaining the selected asset's display name", () => {
    const input = request({ kind: "assetRef", assetType: "Texture" }, "brick", { disabled: true });
    const view = render(<GraphPinDefaultEditor request={input} catalogs={catalogs} />);
    const control = screen.getByRole("button", { name: "Value" });
    expect((control as HTMLButtonElement).disabled).toBe(true);
    expect(within(view.container).getByText("Brick")).toBeTruthy();
    fireEvent.click(control);
    expect(screen.queryByTestId("search-item-brick")).toBeNull();
    expect(input.onChange).not.toHaveBeenCalled();
  });

  it("picks an Event Input Axis's Input Axis on its pin, keeping the binding's other fields, and retitles the node", async () => {
    const registry = createDefaultNodeRegistry();
    const inputAssets = [
      { guid: "jump", name: "Jump", type: "InputAction", valueType: "button" },
      { guid: "move", name: "Move", type: "InputAxis", valueType: "2d" },
    ];
    const added = inputAssets.map((asset) => ({ path: `assets/${asset.name}.hasset`, header: { guid: asset.guid, type: asset.type, name: asset.name } }));
    assets.push(...added);
    try {
      const onChange = vi.fn();
      const graph: SerializedGraph = { nodes: [{ id: "event", type: "input.axisEvent", position: { x: 0, y: 0 }, data: {
        __nodeType: "input.axisEvent", valueType: "1d", "default:binding": { Key: "KeyW" },
        __pins: registry.get("input.axisEvent")!.pins({}),
      } }], edges: [] };
      render(<GraphPinDefaultsProvider><GraphEditor initialGraph={graph} onChange={onChange} /></GraphPinDefaultsProvider>);
      // The canvas hides its nodes from the accessibility tree until React Flow measures them.
      const dropdown = screen.getByTestId("property-event:binding:Input Axis:input");
      expect(dropdown.textContent).toMatch(/^None/);
      fireEvent.click(dropdown);
      const listbox = await screen.findByRole("listbox");
      expect(within(listbox).getAllByRole("option").map((option) => option.textContent)).toEqual(["None", "Move Axis"]);
      const option = within(listbox).getByRole("option", { name: "Move Axis" });
      fireEvent.pointerDown(option, { pointerType: "mouse" });
      fireEvent.click(option);
      await waitFor(() => expect(onChange).toHaveBeenCalledOnce());
      const edited = onChange.mock.lastCall![0] as SerializedGraph;
      expect(edited.nodes[0]!.data["default:binding"]).toEqual({ Key: "KeyW", Input: { Name: "Move", Asset: "move" } });
      // Committing that one change stores the new title, for every reader of the stored graph.
      const committed = commitLogicGraph("class", {}, edited);
      expect(committed.kind === "graph" && committed.graph.nodes[0]!.data.title).toBe("Event Move");
      // The host's hydration of that one change retitles the node and makes its Value a Vector 2D.
      const hydrated = hydrateSerializedGraphForEditor(edited, registry, { inputAssets }).nodes[0]!.data;
      expect(hydrated.title).toBe("Event Move");
      expect(hydrated.valueType).toBe("2d");
      expect((hydrated.__pins as Array<{ id: string; type: PinType }>).find((pin) => pin.id === "value")?.type.kind).toBe("vec2");
    } finally {
      assets.splice(assets.length - added.length, added.length);
    }
  });

  it("lists only the Input assets an Input pin's node takes, and marks a missing one", async () => {
    const inputCatalogs: GraphPinDefaultCatalogs = { ...catalogs, assetEntries: [
      { id: "jump", name: "Jump", type: "InputAction" },
      { id: "move", name: "Move", type: "InputAxis" },
    ] };
    const type: PinType = { kind: "structRef", guid: "engine:InputType" };
    const optionsFor = async (nodeType: string, value: unknown) => {
      const input = request(type, value, { nodeType, pin: { id: "input", name: "Input", direction: "in", kind: "data", type } });
      const view = render(<GraphPinDefaultEditor request={input} catalogs={inputCatalogs} />);
      const trigger = screen.getByRole("combobox", { name: "Input" }).textContent;
      fireEvent.click(screen.getByRole("combobox", { name: "Input" }));
      const labels = within(await screen.findByRole("listbox")).getAllByRole("option").map((option) => option.textContent);
      view.unmount();
      return { labels, input, trigger };
    };
    const unset = await optionsFor("input.addActionBinding", {});
    expect(unset.trigger).toMatch(/^None/);
    expect(unset.labels).toEqual(["None", "Jump Action"]);
    expect((await optionsFor("input.removeAxisBinding", {})).labels).toEqual(["None", "Move Axis"]);
    expect((await optionsFor("input.resetInput", { Name: "Gone", Asset: "gone" })).labels)
      .toEqual(["None", "Jump Action", "Move Axis", "Missing Input Asset"]);
  });

  it("tells same-named Input assets apart by their folder, as typed, and picks the one chosen", async () => {
    const inputCatalogs: GraphPinDefaultCatalogs = { ...catalogs, assetEntries: [
      { id: "player-jump", name: "Jump", type: "InputAction", path: "assets/player/Jump.hasset" },
      { id: "vehicle-jump", name: "Jump", type: "InputAction", path: "assets/vehicle/Jump.hasset" },
      { id: "jump-axis", name: "Jump", type: "InputAxis", path: "assets/player/JumpAxis.hasset" },
    ] };
    const type: PinType = { kind: "structRef", guid: "engine:InputType" };
    const input = request(type, {}, { nodeType: "input.resetInput", pin: { id: "input", name: "Input", direction: "in", kind: "data", type } });
    render(<GraphPinDefaultEditor request={input} catalogs={inputCatalogs} />);
    fireEvent.click(screen.getByRole("combobox", { name: "Input" }));
    const listbox = await screen.findByRole("listbox");
    // The Axis's name is unique among Axes, so it keeps its plain label.
    expect(within(listbox).getAllByRole("option").map((option) => option.textContent))
      .toEqual(["None", "Jump Action (assets/player)", "Jump Action (assets/vehicle)", "Jump Axis"]);
    const option = within(listbox).getByRole("option", { name: "Jump Action (assets/vehicle)" });
    fireEvent.pointerDown(option, { pointerType: "mouse" });
    fireEvent.click(option);
    expect(input.onChange).toHaveBeenCalledWith({ Name: "Jump", Asset: "vehicle-jump" });
  });
});

it("draws the Tree and Entry pickers on a Data Tree Entry pin, and stores the picked entry with its id", async () => {
  const onChange = vi.fn();
  const graph: SerializedGraph = { nodes: [{ id: "break", type: "struct.break", position: { x: 0, y: 0 }, data: {
    __nodeType: "struct.break", structGuid: "engine:DataTreeEntry", "default:in": { Tree: "items", Entry: "" },
    __pins: [{ id: "in", name: "In", direction: "in", kind: "data", type: { kind: "structRef", guid: "engine:DataTreeEntry" } }],
  } }], edges: [] };
  render(<GraphPinDefaultsProvider><GraphEditor initialGraph={graph} onChange={onChange} /></GraphPinDefaultsProvider>);
  expect(screen.getByTestId("property-break:in:break:in:Tree").textContent).toContain("Items");
  fireEvent.click(screen.getByTestId("property-break:in:Entry"));
  fireEvent.click(await screen.findByTestId("search-item-Sword"));
  await waitFor(() => expect((onChange.mock.lastCall?.[0] as SerializedGraph | undefined)?.nodes[0]?.data["default:in"])
    .toEqual({ Tree: "items", Entry: "Sword", EntryId: "stable-sword" }));
});

it("draws the entry picker on the Entry pin of Make Data Tree Entry, which stores a plain path", async () => {
  const onChange = vi.fn();
  const graph: SerializedGraph = { nodes: [{ id: "make", type: "struct.make", position: { x: 0, y: 0 }, data: {
    __nodeType: "struct.make", structGuid: "engine:DataTreeEntry", "default:Tree": "items",
    __pins: [
      { id: "Tree", name: "Tree", direction: "in", kind: "data", type: { kind: "assetRef", assetType: "DataTree" } },
      { id: "Entry", name: "Entry", direction: "in", kind: "data", type: { kind: "string" } },
    ],
  } }], edges: [] };
  render(<GraphPinDefaultsProvider><GraphEditor initialGraph={graph} onChange={onChange} /></GraphPinDefaultsProvider>);
  fireEvent.click(screen.getByTestId("property-make:Entry"));
  fireEvent.click(await screen.findByTestId("search-item-Sword"));
  await waitFor(() => expect((onChange.mock.lastCall?.[0] as SerializedGraph | undefined)?.nodes[0]?.data["default:Entry"]).toBe("Sword"));
});

it("draws a Data Tree Entry pin's preview, where no picker is drawn, by the entry's current path", () => {
  const graph: SerializedGraph = { nodes: [{ id: "break", type: "struct.break", position: { x: 0, y: 0 }, data: {
    __nodeType: "struct.break", structGuid: "engine:DataTreeEntry", "default:in": { Tree: "items", Entry: "Old Sword", EntryId: "stable-sword" },
    __pins: [{ id: "in", name: "In", direction: "in", kind: "data", type: { kind: "structRef", guid: "engine:DataTreeEntry" } }],
  } }], edges: [] };
  render(<GraphPinDefaultsProvider><PinDefaultEditorContext.Provider value={undefined}><GraphEditor initialGraph={graph} onChange={vi.fn()} /></PinDefaultEditorContext.Provider></GraphPinDefaultsProvider>);
  expect(screen.getByText("Sword")).toBeTruthy();
});

it("hands its readers the same entry paths while only values change, without writing any out", () => {
  const seen: unknown[] = [];
  const Reader = () => { seen.push(useDataEntryPaths()); return null; };
  const show = () => <GraphPinDefaultsProvider><Reader /></GraphPinDefaultsProvider>;
  const edit = (name: string, x: number) => {
    documents.openDocuments = [{ ref: { kind: "data-tree", path: "assets/Items.hasset" }, content: { kind: "dataTree", defaultDefinitionGuid: null, entries: [{ id: "stable-sword", parentId: null, name, values: { x } }] } }];
  };
  edit("Sword", 1);
  const view = render(show());
  const stringify = vi.spyOn(JSON, "stringify");
  edit("Sword", 2);
  view.rerender(show());
  expect(seen.at(-1)).toBe(seen[0]);
  edit("Blade", 2);
  view.rerender(show());
  expect(seen.at(-1)).toEqual({ items: { name: "Items", paths: { "stable-sword": "Blade" } } });
  const written = stringify.mock.calls.filter(([value]) => seen.includes(value));
  stringify.mockRestore();
  expect(written).toEqual([]);
});
