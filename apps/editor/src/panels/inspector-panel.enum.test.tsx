import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { IDockviewPanelProps } from "dockview-react";
import type { SerializedGraph } from "@haptic/core";
import { InspectorPanel } from "./inspector-panel";
import { GraphEditingProvider } from "../context/graph-editing-context";
import { PrefabEditingProvider } from "../context/prefab-editing-context";

const state = vi.hoisted(() => ({ graph: { nodes: [], edges: [] } as SerializedGraph, assets: [] as unknown[], tabs: [] as unknown[] }));
const applyGraphChange = vi.hoisted(() => vi.fn<(id: string, next: SerializedGraph) => Promise<boolean>>(async () => true));
vi.mock("../context/document-workspace-context", () => ({ useDocumentWorkspace: () => ({ documentId: "graph:assets/Test.class.hasset" }) }));
vi.mock("../context/document-context", async () => {
  const { createEmptyProject } = await import("@haptic/core");
  const projectDocument = createEmptyProject("Test");
  return (await import("../testing/document-context-mock")).documentContextMock(() => ({
    openDocuments: [{ id: "graph:assets/Test.class.hasset", ref: { kind: "graph", path: "assets/Test.class.hasset", label: "Test" }, content: state.graph, layout: null, dirty: false }, ...state.tabs] as never,
    projectDocument,
    applyGraphChange,
    assetRegistry: { list: () => state.assets, getByPath: () => undefined },
  }));
});
vi.mock("../context/validation-context", () => ({ useValidation: () => ({ focusDiagnostic: null, setFocusDiagnostic: vi.fn() }) }));
vi.mock("../context/play-context", () => ({ usePlay: () => ({ focusedNodeId: null }),
  usePlayFocusedNodeId: () => null,
  usePlaySimulationDocumentId: () => null }));
afterEach(cleanup);

describe("Enum node Inspector", () => {
  it("locks Enum Type from the wire in the open function graph, not the Event Graph", () => {
    const make = { id: "make", type: "enum.make", position: { x: 0, y: 0 }, data: { enumGuid: "enum-team" } };
    const sw = { id: "sw", type: "enum.switch", position: { x: 200, y: 0 }, data: {} };
    state.graph = {
      nodes: [sw], edges: [], members: [{ id: "fn", kind: "function", name: "Run" }],
      functionGraphs: {
        fn: {
          nodes: [make, sw],
          edges: [{ id: "e", source: "make", sourceHandle: "out", target: "sw", targetHandle: "value" }],
        },
      },
    } as SerializedGraph;
    const host = (functionId?: string) => (
      <PrefabEditingProvider initialSelectedId={null}>
        <GraphEditingProvider initialSelectedNodeIds={["sw"]} initialActiveFunctionId={functionId}>
          <InspectorPanel {...({} as IDockviewPanelProps)} />
        </GraphEditingProvider>
      </PrefabEditingProvider>
    );
    render(host("fn"));
    expect(screen.getByTestId("property-enumGuid")).toHaveProperty("disabled", true);
    cleanup();
    render(host());
    expect(screen.getByTestId("property-enumGuid")).toHaveProperty("disabled", false);
  });

  it("stores a member chosen on Set Anim Graph Variable with the Enum of the variable it names", async () => {
    state.assets = [
      { path: "assets/Stance.hasset", header: { guid: "stance", name: "Stance", type: "Enum", payload: { kind: "enum", members: [{ id: "m-1", name: "Standing", value: 0 }, { id: "m-2", name: "Crouched", value: 1 }] } } },
      { path: "assets/Loco.anim3d.hasset", header: { guid: "loco", name: "Loco", type: "AnimationGraph3D", payload: { variables: [{ name: "Stance", typeId: "enum", typeClassId: "stance" }] } } },
    ];
    const position = { x: 0, y: 0 };
    state.graph = {
      nodes: [
        { id: "anim", type: "variables.get", position, data: { componentId: "graph", variableId: "component:graph", variableName: "Animation Graph", typeId: "object", typeClassId: "AnimationGraphComponent", implicitSelf: true } },
        { id: "set", type: "anim.actor.setVariable", position, data: { "default:name": "Stance" } },
      ],
      edges: [{ id: "e", source: "anim", sourceHandle: "value", target: "set", targetHandle: "target" }],
      components: [{ id: "graph", classId: "AnimationGraphComponent", properties: { graphGuid: "loco" } }],
    } as unknown as SerializedGraph;
    render(
      <PrefabEditingProvider initialSelectedId={null}>
        <GraphEditingProvider initialSelectedNodeIds={["set"]}>
          <InspectorPanel {...({} as IDockviewPanelProps)} />
        </GraphEditingProvider>
      </PrefabEditingProvider>,
    );
    fireEvent.click(screen.getByTestId("property-value"));
    const crouched = await screen.findByRole("option", { name: "Crouched" });
    fireEvent.pointerDown(crouched);
    fireEvent.click(crouched);
    const stored = applyGraphChange.mock.lastCall?.[1].nodes.find((node) => node.id === "set");
    expect(stored?.data).toMatchObject({ "default:value": "m-2", variableEnumGuid: "stance" });
    cleanup();

    // The graph's open tab, its variable retyped and not saved, decides over the saved header.
    const tab = (variables: unknown[]) => ({ id: "anim-graph:assets/Loco.anim3d.hasset", layout: null, dirty: true,
      ref: { kind: "anim-graph-3d", path: "assets/Loco.anim3d.hasset", label: "Loco" }, content: { variables } });
    state.tabs = [tab([{ name: "Stance", typeId: "enum", typeClassId: "weapon" }])];
    state.assets.push({ path: "assets/Weapon.hasset", header: { guid: "weapon", name: "Weapon", type: "Enum", payload: { kind: "enum", members: [{ id: "w-1", name: "Sword", value: 0 }] } } });
    render(
      <PrefabEditingProvider initialSelectedId={null}>
        <GraphEditingProvider initialSelectedNodeIds={["set"]}>
          <InspectorPanel {...({} as IDockviewPanelProps)} />
        </GraphEditingProvider>
      </PrefabEditingProvider>,
    );
    fireEvent.click(screen.getByTestId("property-value"));
    expect(await screen.findByRole("option", { name: "Sword" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: "Crouched" })).toBeNull();
  });
});
