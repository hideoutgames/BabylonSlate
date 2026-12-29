import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { IDockviewPanelProps } from "dockview-react";
import type { SerializedGraph } from "@haptic/core";
import { InspectorPanel } from "./inspector-panel";
import { GraphEditingProvider } from "../context/graph-editing-context";
import { PrefabEditingProvider } from "../context/prefab-editing-context";

const state = vi.hoisted(() => ({ graph: { nodes: [{ id: "js", type: "debug.executeScript", position: { x: 0, y: 0 }, data: {} }], edges: [], members: [] } as SerializedGraph }));
vi.mock("../context/document-workspace-context", () => ({ useDocumentWorkspace: () => ({ documentId: "graph:assets/Test.class.hasset" }) }));
vi.mock("../context/document-context", async () => {
  const { createEmptyProject } = await import("@haptic/core");
  const projectDocument = createEmptyProject("Test");
  return (await import("../testing/document-context-mock")).documentContextMock(() => ({
    openDocuments: [{ id: "graph:assets/Test.class.hasset", ref: { kind: "graph", path: "assets/Test.class.hasset", label: "Test" }, content: state.graph, layout: null, dirty: false }],
    applyGraphChange: async (_id: string, graph: SerializedGraph) => { state.graph = graph; return true; },
    projectDocument,
    assetRegistry: { list: () => [], getByPath: () => undefined },
  }));
});
vi.mock("../context/validation-context", () => ({ useValidation: () => ({ focusDiagnostic: null, setFocusDiagnostic: vi.fn() }) }));
vi.mock("../context/play-context", () => ({ usePlay: () => ({ focusedNodeId: null }),
  usePlayFocusedNodeId: () => null,
  usePlaySimulationDocumentId: () => null }));
afterEach(cleanup);

describe("Execute Script Inspector", () => {
  it("adds inputs and outputs and persists object, array and map types", async () => {
    const host = () => <PrefabEditingProvider initialSelectedId={null}><GraphEditingProvider initialSelectedNodeIds={["js"]}><InspectorPanel {...({} as IDockviewPanelProps)} /></GraphEditingProvider></PrefabEditingProvider>;
    const view = render(host());
    fireEvent.click(screen.getByTestId("js-input-add"));
    fireEvent.click(await screen.findByTestId("search-item-object"));
    view.rerender(host());
    const inputs = () => state.graph.nodes[0]!.data.inputs as Array<{ id: string; name: string; type: unknown }>;
    const id = inputs()[0]!.id;
    const rename = screen.getByRole("textbox", { name: "Input 1 name" });
    fireEvent.change(rename, { target: { value: "items" } });
    fireEvent.keyDown(rename, { key: "Enter" });
    view.rerender(host());
    fireEvent.click(screen.getByTestId(`js-input-row-${id}`));
    fireEvent.click(screen.getByRole("button", { name: "Array" }));
    expect(inputs()[0]).toMatchObject({ name: "items", type: { kind: "array", element: { kind: "objectRef", classId: "Object" } } });
    view.rerender(host());
    fireEvent.click(screen.getByRole("button", { name: "Map" }));
    expect(inputs()[0]).toMatchObject({ name: "items", type: { kind: "map", key: { kind: "string" }, value: { kind: "objectRef", classId: "Object" } } });
    view.rerender(host());
    fireEvent.click(screen.getByTestId("js-output-add"));
    fireEvent.click(await screen.findByTestId("search-item-float"));
    expect(state.graph.nodes[0]!.data.outputs).toEqual([expect.objectContaining({ name: "NewOutput", type: { kind: "float" } })]);
  }, 30_000);

  it("reports a name repeated across inputs and outputs", () => {
    const pin = { name: "value", type: { kind: "float" } };
    state.graph = {
      nodes: [{ id: "js", type: "debug.executeScript", position: { x: 0, y: 0 }, data: { inputs: [{ id: "a", ...pin }], outputs: [{ id: "b", ...pin }] } }],
      edges: [], members: [],
    } as SerializedGraph;
    render(<PrefabEditingProvider initialSelectedId={null}><GraphEditingProvider initialSelectedNodeIds={["js"]}><InspectorPanel {...({} as IDockviewPanelProps)} /></GraphEditingProvider></PrefabEditingProvider>);
    expect(screen.getByTestId("script-name-error").textContent).toBe("Duplicate pin name: value");
  });

  it("edits the function graph node, not an Event Graph node with the same id", async () => {
    const eventNode = { id: "js", type: "debug.executeScript", position: { x: 0, y: 0 }, data: {} };
    state.graph = {
      nodes: [eventNode], edges: [], members: [{ id: "fn", kind: "function", name: "Run" }],
      functionGraphs: { fn: { nodes: [{ ...eventNode, data: {} }], edges: [] } },
    } as SerializedGraph;
    render(<PrefabEditingProvider initialSelectedId={null}><GraphEditingProvider initialSelectedNodeIds={["js"]} initialActiveFunctionId="fn"><InspectorPanel {...({} as IDockviewPanelProps)} /></GraphEditingProvider></PrefabEditingProvider>);
    fireEvent.click(screen.getByTestId("js-input-add"));
    fireEvent.click(await screen.findByTestId("search-item-object"));
    expect(state.graph.functionGraphs?.fn?.nodes[0]!.data.inputs).toEqual([expect.objectContaining({ type: expect.objectContaining({ kind: "objectRef" }) })]);
    expect(state.graph.nodes[0]!.data).toEqual({});
  });
});

describe("Switch Inspector", () => {
  it.each([
    ["flow.switchInt", [0, 1, 2], ["2", "1o", " "], "7", [0, 7, 2]],
    ["flow.switchString", ["idle", "run", "jump"], ["jump", " "], "walk", ["idle", "walk", "jump"]],
  ] as const)("keeps every case of %s when one is given a value the node cannot take", (type, cases, refused, name, renamed) => {
    state.graph = { nodes: [{ id: "switch", type, position: { x: 0, y: 0 }, data: { cases: [...cases] } }], edges: [], members: [] } as SerializedGraph;
    const host = () => <PrefabEditingProvider initialSelectedId={null}><GraphEditingProvider initialSelectedNodeIds={["switch"]}><InspectorPanel {...({} as IDockviewPanelProps)} /></GraphEditingProvider></PrefabEditingProvider>;
    const view = render(host());
    const second = () => screen.getByTestId<HTMLInputElement>("inspector-flow-switch-cases-1-value");
    const enter = (value: string) => {
      fireEvent.change(second(), { target: { value } });
      fireEvent.blur(second());
      view.rerender(host());
    };
    for (const value of refused) {
      enter(value);
      expect([state.graph.nodes[0]!.data.cases, second().value]).toEqual([cases, String(cases[1])]);
    }
    enter(name);
    expect(state.graph.nodes[0]!.data.cases).toEqual(renamed);
  });
});
