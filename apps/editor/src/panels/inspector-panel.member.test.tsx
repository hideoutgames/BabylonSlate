import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { IDockviewPanelProps } from "dockview-react";
import { createMeshComponent, type SerializedGraph } from "@haptic/core";
import { AssetOpenProvider, DocumentationContext, type DocumentationHost } from "@haptic/editor-kit";
import docsIndex from "virtual:haptic-docs-index";
import { documentationHost } from "../lib/documentation-index";
import { InspectorPanel } from "./inspector-panel";
import { MyClassPanel } from "./my-class-panel";
import { GraphEditingProvider } from "../context/graph-editing-context";
import { PrefabEditingProvider } from "../context/prefab-editing-context";

if (
  typeof window !== "undefined" &&
  typeof window.PointerEvent === "undefined"
) {
  class PointerEventPolyfill extends MouseEvent {
    constructor(type: string, init?: MouseEventInit) {
      super(type, init);
    }
  }
  window.PointerEvent = PointerEventPolyfill as unknown as typeof PointerEvent;
}

const applyGraphChange = vi.hoisted(() =>
  vi.fn<(id: string, next: SerializedGraph) => Promise<boolean>>(
    async () => true,
  ),
);

const HEAL_PINS = vi.hoisted(() => [
  { name: "Amount", typeId: "float", direction: "in" as const },
  { name: "Healed", typeId: "bool", direction: "out" as const },
]);

/** The open Class's own asset, listed when it has a parent. */
const classAsset = vi.hoisted(() => ({ parentClass: null as string | null }));

vi.mock("../context/document-workspace-context", () => ({
  useDocumentWorkspace: () => ({
    documentId: "graph:assets/Hero.class.hasset",
  }),
}));

vi.mock("../context/document-context", async () => {
  const { createEmptyProject } = await import("@haptic/core");
  const projectDocument = createEmptyProject("Test");
  return (await import("../testing/document-context-mock")).documentContextMock(() => ({
  openDocuments: [
    {
      id: "graph:assets/Hero.class.hasset",
      ref: {
        kind: "graph",
        path: "assets/Hero.class.hasset",
        label: "Hero Class",
      },
      content: {
        nodes: [],
        edges: [],
        // The box New Asset authors on a new 3D Actor Class.
        components: [createMeshComponent("prefab-mesh", "box")],
        members: [
          { id: "var-1", kind: "variable", name: "Health", typeId: "bool" },
          {
            id: "var-obj",
            kind: "variable",
            name: "Target",
            typeId: "object",
            typeClassId: "Hero",
          },
          {
            id: "var-class",
            kind: "variable",
            name: "Kind",
            typeId: "class",
            typeClassId: "Actor",
            defaultValue: "Hero",
          },
          {
            id: "var-struct",
            kind: "variable",
            name: "Stats",
            typeId: "struct",
            typeClassId: "struct-stats",
          },
          {
            id: "var-loadout",
            kind: "variable",
            name: "Loadout",
            typeId: "struct",
            typeClassId: "struct-loadout",
            defaultValue: { Cue: "", Count: 3 },
          },
          {
            id: "var-enum",
            kind: "variable",
            name: "Team",
            typeId: "enum",
            typeClassId: "enum-colors",
          },
          {
            id: "var-actor",
            kind: "variable",
            name: "Pawn",
            typeId: "object",
            typeClassId: "Actor",
          },
          {
            id: "var-asset",
            kind: "variable",
            name: "Cue",
            typeId: "asset",
            typeClassId: "Audio",
            defaultValue: "audio-1",
          },
          {
            id: "var-asset-soft",
            kind: "variable",
            name: "Soft Cue",
            typeId: "asset",
            typeClassId: "Audio",
            loading: "soft",
            defaultValue: "audio-1",
          },
          {
            id: "var-asset-map",
            kind: "variable",
            name: "Cue Names",
            typeId: "string",
            container: "map",
            keyTypeId: "asset",
            keyTypeClassId: "Audio",
          },
          {
            id: "var-array",
            kind: "variable",
            name: "Hits",
            typeId: "rotator",
            container: "array",
          },
          {
            id: "var-array-filled",
            kind: "variable",
            name: "Filled Hits",
            typeId: "rotator",
            container: "array",
            defaultValue: [{ pitch: 1, yaw: 0, roll: 0 }],
          },
          {
            id: "var-array-bool",
            kind: "variable",
            name: "Flags",
            typeId: "bool",
            container: "array",
            defaultValue: [true],
          },
          {
            id: "var-array-float",
            kind: "variable",
            name: "Amounts",
            typeId: "float",
            container: "array",
            defaultValue: [1.5],
          },
          {
            id: "var-map",
            kind: "variable",
            name: "By Name",
            typeId: "float",
            container: "map",
            keyTypeId: "string",
          },
          {
            id: "var-map-filled",
            kind: "variable",
            name: "Scores",
            typeId: "float",
            container: "map",
            keyTypeId: "string",
            defaultValue: [{ key: "a", value: 1 }],
          },
          { id: "fn-1", kind: "function", name: "Jump", pins: [] },
          { id: "fn-heal", kind: "function", name: "Heal", pins: HEAL_PINS },
          { id: "fn-record", kind: "function", name: "Use Item", pins: [
            { name: "Item", typeId: "struct", direction: "in" },
            { name: "Result", typeId: "struct", direction: "out" },
          ] },
          {
            id: "loc-1",
            kind: "variable",
            name: "Temp",
            typeId: "float",
            functionId: "fn-1",
          },
          {
            id: "fn-override",
            kind: "function",
            name: "Describe",
            pins: [],
            overrides: { classId: "Base", memberId: "base-describe" },
          },
          {
            id: "fn-impl",
            kind: "function",
            name: "Apply Damage",
            pins: [],
            implementsInterface: {
              assetGuid: "iface-1",
              methodId: "Apply Damage",
            },
          },
          {
            id: "if-1",
            kind: "interface",
            name: "Damageable",
            assetGuid: "",
          },
        ],
        functionGraphs: {
          "fn-heal": {
            nodes: [
              { id: "fn-heal-input", type: "flow.function.input", position: { x: 0, y: 0 }, data: { title: "Input", pins: HEAL_PINS } },
              { id: "fn-heal-output", type: "flow.function.output", position: { x: 300, y: 0 }, data: { title: "Output", pins: HEAL_PINS } },
            ],
            edges: [],
          },
        },
      },
      layout: null,
      dirty: false,
    },
  ],
  applyGraphChange,
  projectDocument,
  assetRegistry: (() => {
    const assets = () => [
      {
        header: { guid: "item-definition", name: "Item", type: "DataDefinition", payload: { kind: "dataDefinition", fields: [
          { id: "price", name: "Price", typeId: "int", defaultValue: 12 },
        ] } },
        path: "assets/Item.datadefinition.hasset",
      },
      {
        header: { guid: "struct-loadout", name: "Loadout", type: "Structure", payload: { fields: [
          { id: "Cue", name: "Cue", typeId: "asset", typeClassId: "Audio" },
          { id: "Count", name: "Count", typeId: "int" },
        ] } },
        path: "assets/Loadout.structure.hasset",
      },
      {
        header: {
          guid: "audio-1",
          name: "Jump",
          type: "Audio",
          parentClass: null,
        },
        path: "assets/Jump.audio.hasset",
      },
      {
        header: {
          guid: "tex-1",
          name: "Atlas",
          type: "Texture",
          parentClass: null,
        },
        path: "assets/Atlas.texture.hasset",
      },
      ...(classAsset.parentClass ? [{
        header: { guid: "hero", name: "Hero", type: "Class", parentClass: classAsset.parentClass },
        path: "assets/Hero.class.hasset",
      }] : []),
    ];
    return { list: assets, getByPath: (path: string) => assets().find((asset) => asset.path === path) };
  })(),
}));
});

vi.mock("../context/validation-context", () => ({
  useValidation: () => ({
    focusDiagnostic: null,
    setFocusDiagnostic: vi.fn(),
  }),
}));

vi.mock("../context/play-context", () => ({
  usePlay: () => ({ focusedNodeId: null }),
  usePlayFocusedNodeId: () => null,
  usePlaySimulationDocumentId: () => null,
}));

function renderMemberInspector(memberId: string, includeClassPanel = false, documentation: DocumentationHost | null = null) {
  return render(
    <DocumentationContext.Provider value={documentation}>
      <AssetOpenProvider
        value={{
          canOpen: (guid) =>
            guid === "struct-stats" || guid === "enum-colors" || guid === "audio-1",
          openAsset: () => {},
        }}
      >
        <PrefabEditingProvider>
          <GraphEditingProvider initialSelectedMemberId={memberId}>
            {includeClassPanel ? (
              <MyClassPanel {...({} as IDockviewPanelProps)} />
            ) : null}
            <InspectorPanel {...({} as IDockviewPanelProps)} />
          </GraphEditingProvider>
        </PrefabEditingProvider>
      </AssetOpenProvider>
    </DocumentationContext.Provider>,
  );
}

/** The Heal function's tab with its Input or Output node selected. */
function renderFunctionNodeInspector(nodeId: string, documentation: DocumentationHost | null = null) {
  return render(
    <DocumentationContext.Provider value={documentation}>
      <PrefabEditingProvider initialSelectedId={null}>
        <GraphEditingProvider initialActiveFunctionId="fn-heal" initialSelectedNodeIds={[nodeId]}>
          <InspectorPanel {...({} as IDockviewPanelProps)} />
        </GraphEditingProvider>
      </PrefabEditingProvider>
    </DocumentationContext.Provider>,
  );
}

afterEach(() => {
  cleanup();
  applyGraphChange.mockClear();
});

function expectDocumentOrder(earlier: HTMLElement, later: HTMLElement) {
  expect(
    earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeGreaterThan(0);
}

describe("Inspector class member details", () => {
  it("opens a variable's and a function's settings at their guide's Settings section", () => {
    const openPage = vi.fn();
    const host = documentationHost(docsIndex, openPage);
    for (const [memberId, page] of [["var-1", "/scripting/variables#settings"], ["fn-1", "/scripting/functions#settings"]]) {
      renderMemberInspector(memberId, false, host);
      fireEvent.contextMenu(screen.getByTestId("property-name"));
      fireEvent.click(screen.getByTestId("open-documentation"));
      expect(openPage.mock.calls.at(-1)?.[0]).toBe(page);
      cleanup();
    }
  });

  it("changes a structure variable to TagContainer with an empty selection", async () => {
    renderMemberInspector("var-struct");
    fireEvent.click(screen.getByTestId("inspector-member-type"));
    fireEvent.click(await screen.findByTestId("search-item-tagContainer"));
    await waitFor(() => expect(applyGraphChange).toHaveBeenCalled());
    const member = applyGraphChange.mock.calls.at(-1)![1].members?.find((entry) => entry.id === "var-struct");
    expect(member).toMatchObject({
      typeId: "struct", typeClassId: "engine:TagContainer", defaultValue: { Tags: [] },
    });
  });

  it("shows PinTypePicker for a selected variable", () => {
    renderMemberInspector("var-1", true);
    expect(screen.getByTestId("class-var-type-var-1")).toBeTruthy();
    expect(screen.getByTestId("inspector-member-type")).toBeTruthy();
    expect(screen.getByTestId("inspector-member-variable")).toBeTruthy();
    expect(screen.getByTestId("property-default")).toBeTruthy();
    expect(screen.queryByTestId("property-default")?.getAttribute("type")).not.toBe(
      "text",
    );
    expectDocumentOrder(
      screen.getByTestId("property-name"),
      screen.getByTestId("inspector-member-type"),
    );
    expectDocumentOrder(
      screen.getByTestId("inspector-member-type"),
      screen.getByTestId("inspector-member-container"),
    );
    expectDocumentOrder(
      screen.getByTestId("inspector-member-container"),
      screen.getByTestId("property-default"),
    );
  });

  it("shows separate Inputs and Outputs editors for a selected function", () => {
    renderMemberInspector("fn-1");
    expect(screen.getByTestId("inspector-member-inputs")).toBeTruthy();
    expect(screen.getByTestId("inspector-member-outputs")).toBeTruthy();
    expect(screen.queryByTestId("inspector-member-pins")).toBeNull();
    expect(screen.getByTestId("class-fn-in-add")).toBeTruthy();
    expect(screen.getByTestId("class-fn-out-add")).toBeTruthy();
    expect(screen.getByTestId("property-overridable")).toBeTruthy();
  });

  it("offers no Overridable on a Function Library's function, which no child can replace", () => {
    classAsset.parentClass = "FunctionLibrary";
    try {
      renderMemberInspector("fn-1");
      expect(screen.getByTestId("property-pure")).toBeTruthy();
      expect(screen.queryByTestId("property-overridable")).toBeNull();
    } finally {
      classAsset.parentClass = null;
    }
  });

  it("makes a selected function Pure", () => {
    renderMemberInspector("fn-1");
    fireEvent.click(screen.getByTestId("property-pure"));
    const next = applyGraphChange.mock.calls.at(-1)?.[1];
    expect(next?.members?.find((member) => member.id === "fn-1")?.pure).toBe(true);
  });

  it("turns Expose on Spawn on for a Class variable, never offering it for a local", () => {
    renderMemberInspector("var-1");
    fireEvent.click(screen.getByTestId("property-exposeOnSpawn"));
    const exposed = applyGraphChange.mock.calls.at(-1)?.[1];
    expect(exposed?.members?.find((member) => member.id === "var-1")?.exposeOnSpawn).toBe(true);
    cleanup();
    renderMemberInspector("loc-1");
    expect(screen.queryByTestId("property-exposeOnSpawn")).toBeNull();
  });

  it.each([
    ["Input", "fn-heal-input", "in", "out"],
    ["Output", "fn-heal-output", "out", "in"],
  ] as const)("shows only the function's matching pin list for its selected %s node", (_title, nodeId, shown, hidden) => {
    renderFunctionNodeInspector(nodeId);
    expect(screen.getByTestId(`class-fn-${shown}-add`)).toBeTruthy();
    // A row's id is its pin's: these pins were saved without one, so their names.
    const rowOf = (direction: string) => (direction === "in" ? "Amount" : "Healed");
    expect(screen.getByTestId(`class-fn-${shown}-row-${rowOf(shown)}`)).toBeTruthy();
    expect(screen.queryByTestId(`class-fn-${hidden}-add`)).toBeNull();
    expect(screen.queryByTestId(`class-fn-${hidden}-row-${rowOf(hidden)}`)).toBeNull();
  });

  it("opens a function's Inputs at its Settings, and an Input node's at the Input node's Settings", () => {
    const openPage = vi.fn();
    const host = documentationHost(docsIndex, openPage);
    renderMemberInspector("fn-heal", false, host);
    fireEvent.contextMenu(screen.getByText("Inputs"));
    fireEvent.click(screen.getByTestId("open-documentation"));
    expect(openPage.mock.calls.at(-1)?.[0]).toBe("/scripting/functions#settings");
    cleanup();
    renderFunctionNodeInspector("fn-heal-input", host);
    fireEvent.contextMenu(screen.getByText("Inputs"));
    fireEvent.click(screen.getByTestId("open-documentation"));
    expect(openPage.mock.calls.at(-1)?.[0]).toBe("/scripting/class/input#settings");
  });

  it("adds a function input from its Input node onto the function and both endpoint nodes", async () => {
    renderFunctionNodeInspector("fn-heal-input");
    fireEvent.click(screen.getByTestId("class-fn-in-add"));
    fireEvent.click(await screen.findByTestId("search-item-int"));
    await waitFor(() => expect(applyGraphChange).toHaveBeenCalled());
    const next = applyGraphChange.mock.calls.at(-1)![1];
    // Each row stores its id, which its pins on every Call take: a pin saved without one keeps its name as its id.
    const pins = [
      { id: "Amount", name: "Amount", typeId: "float", direction: "in" },
      { id: expect.stringMatching(/^p_/), name: "NewInput", typeId: "int", direction: "in" },
      { id: "Healed", name: "Healed", typeId: "bool", direction: "out" },
    ];
    expect(next.members?.find((member) => member.id === "fn-heal")?.pins).toEqual(pins);
    expect(next.functionGraphs?.["fn-heal"]?.nodes.map((node) => node.data.pins)).toEqual([pins, pins]);
  });

  it("makes a function input Pass-By-Reference on the function and both endpoint nodes, and back", () => {
    renderFunctionNodeInspector("fn-heal-input");
    fireEvent.click(screen.getByTestId("class-fn-in-row-Amount"));
    fireEvent.click(screen.getByTestId("class-fn-in-Amount-by-reference"));
    const pins = [
      { id: "Amount", name: "Amount", typeId: "float", direction: "in", byReference: true },
      { id: "Healed", name: "Healed", typeId: "bool", direction: "out" },
    ];
    const next = applyGraphChange.mock.calls.at(-1)![1];
    expect(next.members?.find((member) => member.id === "fn-heal")?.pins).toEqual(pins);
    expect(next.functionGraphs?.["fn-heal"]?.nodes.map((node) => node.data.pins)).toEqual([pins, pins]);
  });

  it("removes a function output from its Output node and keeps its inputs", () => {
    renderFunctionNodeInspector("fn-heal-output");
    fireEvent.click(screen.getByTestId("class-fn-out-Healed-remove"));
    expect(applyGraphChange.mock.calls.at(-1)![1].members?.find((member) => member.id === "fn-heal")?.pins).toEqual([
      { id: "Amount", name: "Amount", typeId: "float", direction: "in" },
    ]);
  });

  it("commits a normalized Category for functions and variables", () => {
    renderMemberInspector("fn-1");
    const category = screen.getByTestId("property-category") as HTMLInputElement;
    expect(category.value).toBe("");
    fireEvent.change(category, { target: { value: " Combat | | AI " } });
    expect(applyGraphChange).not.toHaveBeenCalled();
    fireEvent.blur(category);
    const fn = applyGraphChange.mock.calls.at(-1)![1].members?.find((entry) => entry.id === "fn-1");
    expect(fn?.category).toBe("Combat|AI");

    cleanup();
    applyGraphChange.mockClear();
    renderMemberInspector("var-1");
    const variableCategory = screen.getByTestId("property-category");
    fireEvent.change(variableCategory, { target: { value: "Stats" } });
    fireEvent.blur(variableCategory);
    expect(
      applyGraphChange.mock.calls.at(-1)![1].members?.find((entry) => entry.id === "var-1"),
    ).toMatchObject({ category: "Stats" });
  });

  it("re-categorises a component object-ref variable", () => {
    renderMemberInspector("component:prefab-mesh");
    expect(screen.getByTestId("inspector-member-component")).toBeTruthy();
    const category = screen.getByTestId("property-category") as HTMLInputElement;
    expect(category.value).toBe("Components");
    fireEvent.change(category, { target: { value: " Visuals | Meshes " } });
    fireEvent.blur(category);
    expect(
      applyGraphChange.mock.calls.at(-1)![1].components?.find((entry) => entry.id === "prefab-mesh"),
    ).toMatchObject({ category: "Visuals|Meshes" });
  });

  it("locks Inputs and Outputs for an interface implementation", () => {
    renderMemberInspector("fn-impl");
    expect(screen.getByTestId("inspector-member-interface-impl")).toBeTruthy();
    expect(screen.queryByTestId("class-fn-in-add")).toBeNull();
    expect(screen.queryByTestId("property-overridable")).toBeNull();
    expect(screen.queryByTestId("property-pure")).toBeNull();
  });

  it.each([
    ["an interface implementation", "fn-impl"],
    ["an override", "fn-override"],
  ])("locks the Name of %s, which follows what it implements or overrides", (_label, memberId) => {
    renderMemberInspector(memberId);
    expect(screen.getByTestId("property-name")).toHaveProperty("disabled", true);
    expect(screen.queryByTestId("class-fn-in-add")).toBeNull();
    expect(screen.queryByTestId("property-pure")).toBeNull();
  });

  it("shows ScriptInterface AssetPicker for a selected interface", () => {
    renderMemberInspector("if-1");
    expect(screen.getByTestId("inspector-member-interface-pick")).toBeTruthy();
  });

  it("requires a Class Type for object variables and omits a Default", () => {
    renderMemberInspector("var-obj");
    const typeButton = screen.getByTestId("inspector-member-class-type");
    expect(typeButton.textContent).toContain("Hero");
    expect(typeButton.textContent).toContain("Class");
    expect(typeButton.querySelector("[data-type-family]")?.getAttribute("data-type-family")).toBe(
      "class",
    );
    expect(screen.queryByTestId("property-default")).toBeNull();
  });

  it("offers an asset variable the asset types nodes take", async () => {
    renderMemberInspector("var-asset");
    fireEvent.click(screen.getByTestId("inspector-member-asset-type"));
    for (const type of ["Texture", "Scene", "SceneLayer", "Tileset", "GlobalParameterCollection"]) {
      expect(await screen.findByTestId(`search-item-${type}`)).toBeTruthy();
    }
  });

  it("shows a Record Type AssetPicker for struct variables", () => {
    renderMemberInspector("var-struct");
    const typeAsset = screen.getByTestId("inspector-member-type-asset");
    expect(typeAsset).toHaveProperty("disabled", false);
    expect(typeAsset.textContent).toContain("struct-stats");
    expect(screen.getByText("Record Type")).toBeTruthy();
    expect(screen.getByTestId("inspector-member-type-asset-open")).toBeTruthy();
  });

  it("uses a Data Definition as a variable record type and copies its field defaults", async () => {
    renderMemberInspector("var-struct");
    fireEvent.click(screen.getByTestId("inspector-member-type-asset"));
    fireEvent.click(await screen.findByTestId("search-item-item-definition"));
    await waitFor(() => expect(applyGraphChange).toHaveBeenCalled());
    expect(applyGraphChange.mock.calls.at(-1)![1].members!.find((member) => member.id === "var-struct")).toMatchObject({
      typeId: "struct", typeClassId: "item-definition", defaultValue: { price: 12 },
    });
  });

  it.each(["in", "out"] as const)("uses a Data Definition on a function %s signature pin", async (direction) => {
    renderMemberInspector("fn-record");
    fireEvent.click(screen.getByTestId(`class-fn-${direction}-row-${direction === "in" ? "Item" : "Result"}`));
    fireEvent.click(screen.getByTestId(`class-fn-${direction}-${direction === "in" ? "Item" : "Result"}-type-asset`));
    fireEvent.click(await screen.findByTestId("search-item-item-definition"));
    await waitFor(() => expect(applyGraphChange).toHaveBeenCalled());
    expect(applyGraphChange.mock.calls.at(-1)![1].members!.find((member) => member.id === "fn-record")!.pins).toContainEqual({
      id: direction === "in" ? "Item" : "Result", name: direction === "in" ? "Item" : "Result", typeId: "struct", typeClassId: "item-definition", direction,
    });
  });

  it("shows an Enum Type AssetPicker for enum variables", () => {
    renderMemberInspector("var-enum");
    const typeAsset = screen.getByTestId("inspector-member-type-asset");
    expect(typeAsset.textContent).toContain("enum-colors");
    expect(screen.getByText("Enum Type")).toBeTruthy();
    expect(screen.getByTestId("inspector-member-type-asset-open")).toBeTruthy();
  });

  it("requires a Class Type for class variables", () => {
    renderMemberInspector("var-class");
    const typeButton = screen.getByTestId("inspector-member-class-type");
    expect(typeButton.textContent).toContain("Actor");
    expect(typeButton.textContent).toContain("Class");
  });

  it("writes Class Type onto typeClassId and defaultValue for class variables", async () => {
    renderMemberInspector("var-class");
    screen.getByTestId("inspector-member-class-type").click();
    await waitFor(() => {
      expect(screen.getByTestId("search-item-GameInstance")).toBeTruthy();
    });
    screen.getByTestId("search-item-GameInstance").click();
    expect(applyGraphChange).toHaveBeenCalled();
    const next = applyGraphChange.mock.calls[0]?.[1];
    expect(next?.members?.find((member) => member.id === "var-class")).toEqual(
      expect.objectContaining({
        typeClassId: "GameInstance",
        defaultValue: "GameInstance",
      }),
    );
  });

  it("shows Single/Array/Map container controls for class variables and locals", () => {
    renderMemberInspector("var-1");
    expect(screen.getByTestId("inspector-member-container")).toBeTruthy();
    expect(screen.getByTestId("inspector-member-container-single")).toBeTruthy();
    cleanup();
    renderMemberInspector("loc-1");
    expect(screen.getByTestId("inspector-member-variable")).toBeTruthy();
    expect(screen.getByTestId("inspector-member-container")).toBeTruthy();
  });

  it("commits Array container and resets the Default for a class variable", () => {
    // The scalar Default "audio-1" must not survive as an Array default.
    renderMemberInspector("var-asset");
    screen.getByTestId("inspector-member-container-array").click();
    expect(applyGraphChange).toHaveBeenCalled();
    const next = applyGraphChange.mock.calls[0]?.[1];
    expect(next?.members?.find((member) => member.id === "var-asset")).toEqual(
      expect.objectContaining({
        typeId: "asset",
        container: "array",
        defaultValue: [],
      }),
    );
  });

  it("commits Map container with an empty default entry list", () => {
    renderMemberInspector("var-1");
    screen.getByTestId("inspector-member-container-map").click();
    expect(applyGraphChange).toHaveBeenCalled();
    const next = applyGraphChange.mock.calls[0]?.[1];
    expect(next?.members?.find((member) => member.id === "var-1")).toEqual(
      expect.objectContaining({
        typeId: "bool",
        container: "map",
        defaultValue: [],
      }),
    );
  });

  it("adds Array default items from Inspector", () => {
    renderMemberInspector("var-array");
    expect(screen.getByTestId("inspector-member-container-array")).toBeTruthy();
    expect(screen.queryByTestId("property-default")).toBeNull();
    expect(screen.queryByTestId("inspector-member-defaults-0-remove")).toBeNull();
    screen.getByTestId("inspector-member-defaults-add").click();
    expect(applyGraphChange).toHaveBeenCalled();
    const added = applyGraphChange.mock.calls[0]?.[1];
    expect(added?.members?.find((member) => member.id === "var-array")).toEqual(
      expect.objectContaining({
        container: "array",
        defaultValue: [{ pitch: 0, yaw: 0, roll: 0 }],
      }),
    );
  });

  it("removes an Array default item", () => {
    renderMemberInspector("var-array-filled");
    expect(screen.getByTestId("inspector-member-defaults-0-remove")).toBeTruthy();
    expect(screen.queryByTestId("inspector-member-type")).toBeTruthy();
    screen.getByTestId("inspector-member-defaults-0-remove").click();
    const next = applyGraphChange.mock.calls[0]?.[1];
    expect(
      next?.members?.find((member) => member.id === "var-array-filled"),
    ).toEqual(
      expect.objectContaining({
        defaultValue: [],
      }),
    );
  });

  it("edits Array rotator items with vector fields and a hidden Item label", () => {
    renderMemberInspector("var-array-filled");
    const pitch = screen.getByTestId("property-item-0-pitch") as HTMLInputElement;
    expect(pitch.value).toBe("1");
    expect(screen.getByTestId("property-item-0-yaw")).toBeTruthy();
    expect(screen.getByTestId("property-item-0-roll")).toBeTruthy();
    const row = screen.getByTestId("property-row-item-0");
    expect(row.getAttribute("data-orientation")).toBe("horizontal");
    expect(
      row.querySelector('[data-slot="field-label"]')?.className,
    ).toMatch(/sr-only/);
    expect(row.className).not.toMatch(/px-2/);
  });

  it("edits Array bool items with a checkbox, not a text field", () => {
    renderMemberInspector("var-array-bool");
    const control = screen.getByTestId("property-item-0");
    expect(control.getAttribute("role")).toBe("checkbox");
    expect(control.getAttribute("aria-checked")).toBe("true");
    expect(control.tagName).not.toBe("INPUT");
  });

  it("edits Array float items with a numeric drag field", () => {
    renderMemberInspector("var-array-float");
    const control = screen.getByTestId("property-item-0") as HTMLInputElement;
    expect(control.value).toBe("1.5");
    expect(screen.getByTestId("property-item-0-scrub")).toBeTruthy();
  });

  it("edits Map key and value with type-specific fields", () => {
    renderMemberInspector("var-map-filled");
    const key = screen.getByTestId("property-key-0") as HTMLInputElement;
    expect(key.value).toBe("a");
    expect(screen.queryByTestId("property-key-0-scrub")).toBeNull();
    const value = screen.getByTestId("property-value-0") as HTMLInputElement;
    expect(value.value).toBe("1");
    expect(screen.getByTestId("property-value-0-scrub")).toBeTruthy();
    const keyRow = screen.getByTestId("property-row-key-0");
    expect(keyRow.getAttribute("data-orientation")).toBe("horizontal");
    expect(
      keyRow.querySelector('[data-slot="field-label"]')?.className,
    ).not.toMatch(/sr-only/);
    expect(keyRow.querySelector('[data-slot="field-label"]')?.textContent).toBe(
      "Key",
    );
    expect(
      screen
        .getByTestId("property-row-value-0")
        .querySelector('[data-slot="field-label"]')?.textContent,
    ).toBe("Value");
  });

  it("adds and removes Map default entries from Inspector", () => {
    renderMemberInspector("var-map");
    screen.getByTestId("inspector-member-defaults-add").click();
    const added = applyGraphChange.mock.calls[0]?.[1];
    expect(added?.members?.find((member) => member.id === "var-map")).toEqual(
      expect.objectContaining({
        container: "map",
        defaultValue: [{ key: "Key", value: 0 }],
      }),
    );
    cleanup();
    applyGraphChange.mockClear();
    renderMemberInspector("var-map-filled");
    screen.getByTestId("inspector-member-defaults-0-remove").click();
    const removed = applyGraphChange.mock.calls[0]?.[1];
    expect(
      removed?.members?.find((member) => member.id === "var-map-filled"),
    ).toEqual(expect.objectContaining({ defaultValue: [] }));
  });

  it("shows Class Type for Actor variables and Asset Type for Asset variables", async () => {
    renderMemberInspector("var-actor");
    const classType = screen.getByTestId("inspector-member-class-type");
    expect(classType.textContent).toContain("Actor");
    expect(screen.queryByTestId("property-default")).toBeNull();
    cleanup();
    renderMemberInspector("var-asset");
    const assetType = screen.getByTestId("inspector-member-asset-type");
    expect(assetType.textContent).toContain("Audio");
    expect(screen.getByTestId("property-default").textContent).toContain("Jump");
    expectDocumentOrder(
      screen.getByTestId("inspector-member-type"),
      assetType,
    );
    expectDocumentOrder(assetType, screen.getByTestId("property-default"));
    assetType.click();
    await waitFor(() => {
      expect(screen.getByTestId("search-item-Texture")).toBeTruthy();
    });
  });

  it("picks an Asset Default guid filtered to Asset Type", async () => {
    renderMemberInspector("var-asset");
    screen.getByTestId("property-default").click();
    await waitFor(() => {
      expect(screen.getByTestId("search-item-audio-1")).toBeTruthy();
    });
    expect(screen.queryByTestId("search-item-tex-1")).toBeNull();
    screen.getByTestId("search-item-audio-1").click();
    expect(applyGraphChange).toHaveBeenCalled();
    const next = applyGraphChange.mock.calls[0]?.[1];
    expect(next?.members?.find((member) => member.id === "var-asset")).toEqual(
      expect.objectContaining({
        typeId: "asset",
        typeClassId: "Audio",
        defaultValue: "audio-1",
      }),
    );
  });

  it("picks a Structure Default's asset field without replacing the other fields", async () => {
    renderMemberInspector("var-loadout");
    screen.getByTestId("property-:Cue").click();
    await waitFor(() => {
      expect(screen.getByTestId("search-item-audio-1")).toBeTruthy();
    });
    expect(screen.queryByTestId("search-item-tex-1")).toBeNull();
    screen.getByTestId("search-item-audio-1").click();
    const next = applyGraphChange.mock.calls.at(-1)?.[1];
    expect(next?.members?.find((member) => member.id === "var-loadout")?.defaultValue).toEqual({
      Cue: "audio-1",
      Count: 3,
    });
  });

  it("clears an incompatible Asset Default when Asset Type changes", async () => {
    renderMemberInspector("var-asset");
    screen.getByTestId("inspector-member-asset-type").click();
    await waitFor(() => {
      expect(screen.getByTestId("search-item-Texture")).toBeTruthy();
    });
    screen.getByTestId("search-item-Texture").click();
    expect(applyGraphChange).toHaveBeenCalled();
    const next = applyGraphChange.mock.calls[0]?.[1];
    expect(next?.members?.find((member) => member.id === "var-asset")).toEqual(
      expect.objectContaining({
        typeClassId: "Texture",
        defaultValue: "",
      }),
    );
  });

  describe("Loading", () => {
    const lastMember = (id: string) =>
      applyGraphChange.mock.calls.at(-1)![1].members!.find((member) => member.id === id)!;
    function choose(name: string) {
      fireEvent.click(screen.getByTestId("inspector-member-loading"));
      const option = screen.getByRole("option", { name });
      fireEvent.pointerDown(option);
      fireEvent.click(option);
    }

    it("follows the Asset Type and Class Type and applies only to asset and Class references", () => {
      renderMemberInspector("var-asset");
      expect(screen.getByTestId("inspector-member-loading").textContent).toContain("Hard (Load With Owner)");
      expectDocumentOrder(
        screen.getByTestId("inspector-member-asset-type"),
        screen.getByTestId("inspector-member-loading"),
      );
      expectDocumentOrder(
        screen.getByTestId("inspector-member-loading"),
        screen.getByTestId("property-default"),
      );
      cleanup();
      renderMemberInspector("var-class");
      expectDocumentOrder(
        screen.getByTestId("inspector-member-class-type"),
        screen.getByTestId("inspector-member-loading"),
      );
      cleanup();
      renderMemberInspector("var-asset-soft");
      expect(screen.getByTestId("inspector-member-loading").textContent).toContain("Soft (Load on Demand)");
      cleanup();
      renderMemberInspector("var-asset-map");
      expect(screen.getByTestId("inspector-member-loading")).toBeTruthy();
      for (const id of ["var-1", "var-obj", "var-struct", "var-actor", "loc-1"]) {
        cleanup();
        renderMemberInspector(id);
        expect(screen.queryByTestId("inspector-member-loading")).toBeNull();
      }
    });

    it("commits Soft as loading and removes the property again for Hard", () => {
      renderMemberInspector("var-asset");
      choose("Soft (Load on Demand)");
      expect(lastMember("var-asset")).toMatchObject({ typeId: "asset", typeClassId: "Audio", loading: "soft", defaultValue: "audio-1" });
      cleanup();
      applyGraphChange.mockClear();
      renderMemberInspector("var-asset-soft");
      choose("Hard (Load With Owner)");
      expect(lastMember("var-asset-soft")).not.toHaveProperty("loading");
    });

    it("forgets a Soft policy when the variable stops being a reference", async () => {
      renderMemberInspector("var-asset-soft");
      fireEvent.click(screen.getByTestId("inspector-member-type"));
      fireEvent.click(await screen.findByTestId("search-item-float"));
      await waitFor(() => expect(applyGraphChange).toHaveBeenCalled());
      expect(lastMember("var-asset-soft")).toMatchObject({ typeId: "float" });
      expect(lastMember("var-asset-soft")).not.toHaveProperty("loading");
    });
  });
});
