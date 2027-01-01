import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { IDockviewPanelProps } from "dockview-react";
import type { SerializedGraph } from "@haptic/core";
import { AssetOpenProvider } from "@haptic/editor-kit";
import { assetRef, classRef, pin } from "@haptic/scripting";
import { InspectorPanel } from "./inspector-panel";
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
const fixture = vi.hoisted(() => ({ kind: "asset" as "asset" | "class" | "create" | "globalEvent" | "globalParameter" }));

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
    // A Class with a variable Create Object sets.
    ...(fixture.kind === "create" ? [{
      id: "graph:assets/Runner.class.hasset",
      ref: { kind: "graph", path: "assets/Runner.class.hasset", label: "Runner" },
      content: {
        nodes: [],
        edges: [],
        members: [{ id: "var-label", kind: "variable", name: "Label", typeId: "string", defaultValue: "none", exposeOnSpawn: true }],
      },
      layout: null,
      dirty: false,
    }] : []),
    {
      id: "graph:assets/Hero.class.hasset",
      ref: {
        kind: "graph",
        path: "assets/Hero.class.hasset",
        label: "Hero Class",
      },
      content: {
        nodes: [
          fixture.kind === "globalParameter" ? {
            id: "play-1",
            type: "globalParameters.getFloatParameter",
            position: { x: 80, y: 80 },
            data: {
              title: "Get Global Float Parameter",
              __nodeType: "globalParameters.getFloatParameter",
              __pins: [
                pin("collection", "Collection", "in", assetRef("GlobalParameterCollection")),
                pin("parameter", "Parameter", "in", { kind: "string" }),
              ],
              "default:collection": "weather",
              "default:parameter": "Rain",
            },
          } : fixture.kind === "globalEvent" ? {
            id: "play-1",
            type: "globalEvent.call",
            position: { x: 80, y: 80 },
            data: {
              title: "Call Global Score",
              __nodeType: "globalEvent.call",
              globalEventGuid: "event-1",
              globalEventName: "Score",
              // As placed, before the event had a field.
              pins: [],
              __pins: [{ id: "execIn", name: "Exec", kind: "exec", direction: "in", type: { kind: "exec" } }],
            },
          } : fixture.kind === "create" ? {
            id: "play-1",
            type: "object.create",
            position: { x: 80, y: 80 },
            data: {
              title: "Create Object",
              __nodeType: "object.create",
              // As Add Node placed it, before a Class was picked.
              __pins: [pin("class", "Class", "in", classRef("Object"))],
              "default:class": "Runner",
            },
          } : {
            id: "play-1",
            type: fixture.kind === "asset" ? "audio.playAttached" : "actor.getAllOfClass",
            position: { x: 80, y: 80 },
            data: fixture.kind === "asset" ? {
              title: "Play Sound Attached",
              __nodeType: "audio.playAttached",
              __pins: [
                pin("asset", "Sound", "in", assetRef("Audio")),
              ],
              "default:asset": "audio-1",
            } : {
              title: "Get All Actors of Class",
              __nodeType: "actor.getAllOfClass",
              __pins: [pin("classId", "Class", "in", classRef("Actor"))],
              "default:classId": "Pawn",
            },
          },
        ],
        edges: [],
        members: [],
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
        header: {
          guid: "audio-2",
          name: "Hit",
          type: "Audio",
          parentClass: null,
        },
        path: "assets/Hit.audio.hasset",
      },
      {
        header: {
          guid: "event-1",
          name: "Score",
          type: "GlobalEvent",
          parentClass: null,
          payload: { name: "Score", fields: [{ id: "field-amount", name: "Amount", typeId: "int" }] },
        },
        path: "assets/Score.globalevent.hasset",
      },
      {
        header: {
          guid: "weather",
          name: "Weather",
          type: "GlobalParameterCollection",
          parentClass: null,
          payload: { parameters: [{ id: "wind", name: "Wind", type: "float", value: 0 }, { id: "fog", name: "Fog", type: "color", value: [0, 0, 0, 1] }] },
        },
        path: "assets/Weather.globalparams.hasset",
      },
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

function renderPlaySoundInspector() {
  return render(
    <AssetOpenProvider
      value={{
        canOpen: (guid) => guid === "audio-1",
        openAsset: () => {},
      }}
    >
      <PrefabEditingProvider initialSelectedId={null}>
        <GraphEditingProvider initialSelectedNodeIds={["play-1"]}>
          <InspectorPanel {...({} as IDockviewPanelProps)} />
        </GraphEditingProvider>
      </PrefabEditingProvider>
    </AssetOpenProvider>,
  );
}

afterEach(() => {
  cleanup();
  applyGraphChange.mockClear();
  fixture.kind = "asset";
});

describe("Inspector node pin Defaults", () => {
  it("shows Open Asset on an assetRef Default when the guid can open", () => {
    renderPlaySoundInspector();
    expect(screen.getByTestId("inspector-pin-defaults")).toBeTruthy();
    expect(screen.getByTestId("property-asset")).toBeTruthy();
    expect(screen.getByTestId("property-asset-open")).toBeTruthy();
  });

  it("clears an existing asset default through the picker using the pin ID", async () => {
    renderPlaySoundInspector();
    fireEvent.click(screen.getByTestId("property-asset"));
    fireEvent.click(await screen.findByTestId("search-item-__none__"));
    await waitFor(() => expect(applyGraphChange).toHaveBeenCalled());
    const next = applyGraphChange.mock.calls.at(-1)![1];
    expect(next.nodes[0]!.data["default:asset"]).toBe("");
    expect(next.nodes[0]!.data).not.toHaveProperty("default:Asset");
  });

  it("replaces an asset default with a project asset from the picker", async () => {
    renderPlaySoundInspector();
    fireEvent.click(screen.getByTestId("property-asset"));
    fireEvent.click(await screen.findByTestId("search-item-audio-2"));
    await waitFor(() => expect(applyGraphChange).toHaveBeenCalled());
    const next = applyGraphChange.mock.calls.at(-1)![1];
    expect(next.nodes[0]!.data["default:asset"]).toBe("audio-2");
  });

  it("replaces an existing class default through the picker using the pin ID", async () => {
    fixture.kind = "class";
    renderPlaySoundInspector();
    fireEvent.click(screen.getByTestId("property-classId"));
    fireEvent.click(await screen.findByTestId("search-item-Actor"));
    await waitFor(() => expect(applyGraphChange).toHaveBeenCalled());
    const next = applyGraphChange.mock.calls.at(-1)![1];
    expect(next.nodes[0]!.data["default:classId"]).toBe("Actor");
    expect(next.nodes[0]!.data).not.toHaveProperty("default:Class");
  });

  it("lists a field its Global Event got after the node was placed", () => {
    fixture.kind = "globalEvent";
    renderPlaySoundInspector();
    expect(screen.getByTestId("property-field-amount")).toBeTruthy();
  });

  it("picks a Global Parameter's name from its Collection as the node does, marking one the Collection lacks", async () => {
    fixture.kind = "globalParameter";
    renderPlaySoundInspector();
    const picker = within(screen.getByTestId("property-row-parameter")).getByRole("combobox");
    expect(picker.textContent).toContain("Rain (Not in Collection)");
    fireEvent.click(picker);
    // Only the node's own type: Fog is a Color.
    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual(["Rain (Not in Collection)", "Wind"]);
    const wind = screen.getByRole("option", { name: "Wind" });
    fireEvent.pointerDown(wind);
    fireEvent.click(wind);
    await waitFor(() => expect(applyGraphChange).toHaveBeenCalled());
    expect(applyGraphChange.mock.calls.at(-1)![1].nodes[0]!.data["default:parameter"]).toBe("Wind");
  });

  it("lists the picked Class's Expose on Spawn variables on a node that still stores the pins it was added with", async () => {
    fixture.kind = "create";
    renderPlaySoundInspector();
    const row = screen.getByTestId("property-var-label");
    const field = (row.matches("input") ? row : row.querySelector("input")) as HTMLInputElement;
    expect(field.value).toBe("none");
    fireEvent.change(field, { target: { value: "Gate" } });
    fireEvent.blur(field);
    await waitFor(() => expect(applyGraphChange).toHaveBeenCalled());
    expect(applyGraphChange.mock.calls.at(-1)![1].nodes[0]!.data["default:var-label"]).toBe("Gate");
  });
});
