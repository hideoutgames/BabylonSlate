import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactElement } from "react";
import type { IDockviewPanelProps } from "dockview-react";
import { createActor, identitySerializedTransform, packFoliageTransforms, parseLandscapeProperties, type FoliageGroup, type SerializedScene } from "@haptic/core";
import { dispatchPointerEvent } from "@haptic/editor-kit/test-support/pointer-events";
import { FoliageGroupsPanel, FoliageOutlinerPanel, LandscapeOutlinerPanel, LandscapeSettingsPanel } from "./scene-environment-panels";
import { whatEdits } from "../testing/try-every-command";

if (typeof window !== "undefined" && typeof window.PointerEvent === "undefined") {
  class PointerEventPolyfill extends MouseEvent {}
  window.PointerEvent = PointerEventPolyfill as unknown as typeof PointerEvent;
}

const MODEL = "00000000-0000-4000-8000-000000000010";
const MOSS = "00000000-0000-4000-8000-000000000011";
const harness = vi.hoisted(() => ({
  groups: [] as FoliageGroup[],
  actors: [] as SerializedScene["actors"],
  tools: {} as Record<string, unknown>,
  applySceneChange: vi.fn<(id: string, scene: SerializedScene) => Promise<boolean>>(async () => true),
  selectedActorIds: [] as string[],
  selectActor: vi.fn(),
  frameActor: vi.fn(),
}));

function scene(): SerializedScene {
  return { actors: harness.actors, settings: { foliageGroups: harness.groups } } as unknown as SerializedScene;
}

vi.mock("../context/document-workspace-context", () => ({ useDocumentWorkspace: () => ({ documentId: "scene:main" }) }));
vi.mock("../context/document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => ({
  openDocuments: [{ id: "scene:main", ref: { kind: "scene" }, content: scene() }],
  applySceneChange: harness.applySceneChange,
  assetRegistry: { list: () => [
    { path: "assets/tree.hasset", header: { guid: MODEL, name: "Tree", type: "Model" } },
    { path: "assets/moss.hasset", header: { guid: MOSS, name: "Moss", type: "Material" } },
  ] },
})));
vi.mock("../context/scene-editing-context", () => ({ useSceneEditing: () => ({ selectedActorIds: harness.selectedActorIds, selectActor: harness.selectActor, frameActor: harness.frameActor }) }));
vi.mock("../context/scene-tools-context", () => ({ useSceneTools: () => harness.tools }));

const panel = {} as IDockviewPanelProps;

function setTools(overrides: Record<string, unknown>) {
  harness.tools = {
    landscapeTool: "navigate", landscapeBrush: { tool: "raise", radius: 4, strength: 0.25, falloff: 0.5, height: 0, layer: 0 }, landscapeSelection: null,
    foliageTool: "navigate", foliageBrush: { radius: 4, density: 0.25, spacing: 0.5, maxSlope: 60, alignToNormal: true, randomYaw: true },
    groupId: null, setGroupId: vi.fn(), setLandscapeBrush: vi.fn(), setFoliageBrush: vi.fn(), setLandscapeSelection: vi.fn(),
    ...overrides,
  };
}

afterEach(() => { cleanup(); harness.groups = []; harness.actors = []; harness.selectedActorIds = []; harness.applySceneChange.mockClear(); harness.selectActor.mockClear(); harness.frameActor.mockClear(); });

describe("Landscape Settings", () => {
  it.each([[null, true], [MOSS, false]])("says that paint needs a Landscape Material (material %s: %s)", (materialGuid, needed) => {
    setTools({ landscapeSelection: "hills/land", landscapeTool: "paint" });
    harness.actors = [createActor("hills", "Hills", { components: [{ id: "land", classId: "LandscapeComponent", properties: { width: 6400, depth: 6400, subdivisions: 64, materialGuid } }] })];
    render(<LandscapeSettingsPanel {...panel} />);
    expect(screen.queryByText("Needs a Landscape Material to show.") !== null).toBe(needed);
  });

  it("resamples the terrain once, for the finished Cells value", () => {
    setTools({ landscapeSelection: "hills/land" });
    harness.actors = [createActor("hills", "Hills", { components: [{ id: "land", classId: "LandscapeComponent", properties: { width: 6400, depth: 6400, subdivisions: 64 } }] })];
    render(<LandscapeSettingsPanel {...panel} />);
    const cells = screen.getByTestId("property-cells");
    // 12 cells on the way to 128 would lose the sculpted detail.
    for (const value of ["1", "12", "128"]) fireEvent.change(cells, { target: { value } });
    expect(harness.applySceneChange).not.toHaveBeenCalled();
    fireEvent.blur(cells);
    expect(harness.applySceneChange).toHaveBeenCalledTimes(1);
    const land = harness.applySceneChange.mock.calls[0]![1].actors[0]!.components[0]!;
    expect(parseLandscapeProperties(land.properties).subdivisions).toBe(128);
  });

  it("scrubs Size by a centimetre per pixel", () => {
    setTools({ landscapeSelection: "hills/land" });
    harness.actors = [createActor("hills", "Hills", { components: [{ id: "land", classId: "LandscapeComponent", properties: { width: 6400, depth: 6400, subdivisions: 64 } }] })];
    render(<LandscapeSettingsPanel {...panel} />);
    const handle = screen.getByTestId("property-size-w-scrub");
    act(() => dispatchPointerEvent(handle, "pointerdown", { clientX: 0 }));
    act(() => dispatchPointerEvent(handle, "pointermove", { clientX: 5 }));
    const land = harness.applySceneChange.mock.calls.at(-1)![1].actors[0]!.components[0]!;
    expect(parseLandscapeProperties(land.properties)).toMatchObject({ width: 6405, depth: 6400 });
  });
});

describe("Landscape Outliner", () => {
  it("selects a created landscape without moving the camera", async () => {
    setTools({});
    render(<LandscapeOutlinerPanel {...panel} />);
    fireEvent.click(screen.getByRole("button", { name: "Create Landscape" }));
    const actor = harness.applySceneChange.mock.calls.at(-1)![1].actors[0]!;
    expect(actor.components.map((component) => component.classId)).toEqual(["LandscapeComponent"]);
    await waitFor(() => expect(harness.selectActor).toHaveBeenCalledWith(actor.id));
    expect(harness.tools.setLandscapeSelection).toHaveBeenCalledWith(`${actor.id}/${actor.components[0]!.id}`);
    expect(harness.frameActor).not.toHaveBeenCalled();
  });

  it("tells an actor's landscapes apart by a muted id after its name", () => {
    setTools({});
    const landscape = (id: string) => ({ id, classId: "LandscapeComponent", properties: {} });
    harness.actors = [createActor("hills", "Hills", { components: [landscape("a"), landscape("b")] }), createActor("lake", "Lake", { components: [landscape("c")] })];
    render(<LandscapeOutlinerPanel {...panel} />);
    const labels = screen.getAllByRole("treeitem").map((row) => document.getElementById(`${row.id}-label`)!);
    expect(labels.map((label) => [label.textContent, label.querySelector(".text-muted-foreground")?.textContent])).toEqual([
      ["Hills (a)", "(a)"], ["Hills (b)", "(b)"], ["Lake", undefined],
    ]);
  });

  it("creates a landscape 64 m (6400 cm) across in 64 cells", () => {
    setTools({});
    render(<LandscapeOutlinerPanel {...panel} />);
    fireEvent.click(screen.getByRole("button", { name: "Create Landscape" }));
    const landscape = parseLandscapeProperties(harness.applySceneChange.mock.calls.at(-1)![1].actors[0]!.components[0]!.properties);
    expect({ width: landscape.width, depth: landscape.depth, subdivisions: landscape.subdivisions }).toEqual({ width: 6400, depth: 6400, subdivisions: 64 });
  });
});

describe("Foliage Groups", () => {
  it("keeps a Model's scale range ordered when Min passes Max", () => {
    harness.groups = [{ id: "g", name: "Trees", models: [{ modelGuid: MODEL, materialGuid: null, weight: 1, minScale: 0.8, maxScale: 1.2, cullDistance: 120, fadeRange: 15, shadowDistance: 45 }] }];
    setTools({ groupId: "g" });
    render(<FoliageGroupsPanel {...panel} />);
    expect(screen.getByTestId("foliage-model-0-name").textContent).toBe("Tree");
    fireEvent.change(screen.getByLabelText("Scale Range Min"), { target: { value: "2" } });
    const saved = harness.applySceneChange.mock.calls.at(-1)![1];
    expect(saved.settings.foliageGroups![0]!.models[0]).toMatchObject({ minScale: 2, maxScale: 2 });
  });

  it("keeps painted strokes following a Model after its Material changes, so a later distance edit reaches them", async () => {
    const model = { modelGuid: MODEL, materialGuid: null, weight: 1, minScale: 0.8, maxScale: 1.2, cullDistance: 120, fadeRange: 15, shadowDistance: 45 };
    harness.groups = [{ id: "g", name: "Trees", models: [model] }];
    harness.actors = [createActor("stroke", "Trees Stroke", { components: [{ id: "foliage", classId: "FoliageComponent", properties: {
      groupId: "g", batches: [{ modelGuid: MODEL, materialGuid: null, cullDistance: 120, fadeRange: 15, shadowDistance: 45, transforms: packFoliageTransforms([identitySerializedTransform()]) }],
    } }] })];
    setTools({ groupId: "g" });
    const view = render(<FoliageGroupsPanel {...panel} />);
    fireEvent.click(screen.getByTestId("property-material"));
    fireEvent.click(await screen.findByTestId(`search-item-${MOSS}`));
    await waitFor(() => expect(harness.applySceneChange).toHaveBeenCalledTimes(1));
    const batchOf = (next: SerializedScene) => (next.actors[0]!.components[0]!.properties.batches as Array<{ materialGuid: string | null; cullDistance: number }>)[0]!;
    const overridden = harness.applySceneChange.mock.calls[0]![1];
    expect(overridden.settings.foliageGroups![0]!.models[0]!.materialGuid).toBe(MOSS);
    expect(batchOf(overridden).materialGuid).toBe(MOSS);
    // The panel shows the committed document; its distance edit still finds the stroke's batch.
    harness.groups = overridden.settings.foliageGroups!;
    harness.actors = overridden.actors;
    view.rerender(<FoliageGroupsPanel {...panel} />);
    fireEvent.change(screen.getByLabelText("Cull Distance"), { target: { value: "60" } });
    const edited = harness.applySceneChange.mock.calls.at(-1)![1];
    expect(edited.settings.foliageGroups![0]!.models[0]!.cullDistance).toBe(60);
    expect(batchOf(edited)).toMatchObject({ materialGuid: MOSS, cullDistance: 60 });
  });

  it("duplicates the selected group's Models after it under a copy name, leaving painted strokes with the original", () => {
    const model = { modelGuid: MODEL, materialGuid: MOSS, weight: 3, minScale: 0.5, maxScale: 2, cullDistance: 80, fadeRange: 10, shadowDistance: 30 };
    harness.groups = [{ id: "g", name: "Trees", models: [model] }, { id: "h", name: "Rocks", models: [] }];
    harness.actors = [createActor("stroke", "Trees Stroke", { components: [{ id: "foliage", classId: "FoliageComponent", properties: { groupId: "g", batches: [] } }] })];
    setTools({});
    const view = render(<FoliageGroupsPanel {...panel} />);
    expect((screen.getByRole("button", { name: "Duplicate Group" }) as HTMLButtonElement).disabled).toBe(true);
    setTools({ groupId: "g" });
    view.rerender(<FoliageGroupsPanel {...panel} />);
    fireEvent.click(screen.getByRole("button", { name: "Duplicate Group" }));
    const saved = harness.applySceneChange.mock.calls.at(-1)![1];
    const groups = saved.settings.foliageGroups!;
    expect(groups.map((group) => group.name)).toEqual(["Trees", "Trees_1", "Rocks"]);
    expect(groups[1]).toEqual({ id: groups[1]!.id, name: "Trees_1", models: [model] });
    expect(groups[1]!.id).not.toBe("g");
    expect(groups[1]!.models[0]).not.toBe(model);
    expect(saved.actors).toBe(harness.actors);
    expect(harness.tools.setGroupId).toHaveBeenLastCalledWith(groups[1]!.id);
  });
});

it.each<[string, () => ReactElement, string[]]>([
  ["Landscape Outliner", () => <LandscapeOutlinerPanel {...panel} />, ["Create Landscape", "Delete Component"]],
  ["Landscape Settings", () => <LandscapeSettingsPanel {...panel} />, ["field: Name", "field: Size W", "field: Cells", "Landscape Collisions", "choice: NoneClear reference"]],
  ["Foliage Outliner", () => <FoliageOutlinerPanel {...panel} />, ["Delete Component"]],
  ["Foliage Groups", () => <FoliageGroupsPanel {...panel} />, ["field: Name", "field: Weight", "New Group", "Duplicate Group", "Delete Group", "choice: TreeModel, assets/tree.hasset", "Remove Model"]],
])("takes no edit of a read-only Scene in the %s", async (_name, window, expected) => {
  harness.groups = [{ id: "g", name: "Trees", models: [{ modelGuid: MODEL, materialGuid: null, weight: 1, minScale: 0.8, maxScale: 1.2, cullDistance: 120, fadeRange: 15, shadowDistance: 45 }] }];
  harness.actors = [
    createActor("hills", "Hills", { components: [{ id: "land", classId: "LandscapeComponent", properties: { width: 6400, depth: 6400, subdivisions: 64 } }] }),
    createActor("stroke", "Trees Stroke", { components: [{ id: "foliage", classId: "FoliageComponent", properties: { groupId: "g", batches: [] } }] }),
  ];
  harness.selectedActorIds = ["stroke"];
  setTools({ groupId: "g", landscapeSelection: "hills/land" });
  const { readOnly, unreached } = await whatEdits(window, () => harness.applySceneChange.mock.calls.length, expected);
  expect({ readOnly, unreached }).toEqual({ readOnly: [], unreached: [] });
});
