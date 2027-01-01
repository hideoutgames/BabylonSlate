import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { IDockviewPanelProps } from "dockview-react";
import type { RuntimeInspectorResult, RuntimeObjectIdentity } from "@haptic/bridge";
import { identitySerializedTransform } from "@haptic/core";
import { DocumentationContext } from "@haptic/editor-kit";
import docsIndex from "virtual:haptic-docs-index";
import { documentationHost } from "../lib/documentation-index";
import { DocumentWorkspaceProvider } from "../context/document-workspace-context";
import { SimulationInspectionStore } from "../services/simulation-inspection-store";
import { SimulationInspector } from "./simulation-inspector";
import { SimulationOutliner } from "./simulation-outliner";

const documents = vi.hoisted(() => ({ value: { activeDocumentId: "scene", assetRegistry: null as unknown } }));
vi.mock("../context/document-context", async () =>
  (await import("../testing/document-context-mock")).documentContextMock(() => documents.value as never));
vi.mock("../context/scene-editing-context", () => ({ useOptionalSceneEditing: () => ({ viewportMode: "3d" }) }));
const target: RuntimeObjectIdentity = { sceneInstanceId: "root", actorGuid: "actor", actorToken: 1 };
const reply = (payload: RuntimeInspectorResult["payload"], commandRevision = 0): RuntimeInspectorResult => ({
  sessionGeneration: 1, requestId: 1, success: true, tickIndex: 1, frameId: 1, identityRevision: 1, commandRevision, payload,
});
afterEach(() => vi.useRealTimers());

it("keeps a focused text draft while runtime polls update and commits through the runtime transport", async () => {
  vi.useFakeTimers();
  let name = "Initial";
  const writes: unknown[] = [];
  const store = new SimulationInspectionStore();
  store.attach(async action => {
    if (action.kind === "identities") return reply({ kind: "identities", unchanged: true, rows: [] });
    if (action.kind === "setProperty") {
      writes.push(action); name = String(action.value);
      return reply({ kind: "mutation", target, sequence: 1, effectiveValue: name }, 1);
    }
    return reply({ kind: "selection", target, classId: "Actor", transform: identitySerializedTransform(), transformCapability: "live",
      properties: [{ key: "name", name: "Name", typeId: "string", capability: "live", value: name }] });
  });
  store.select(target);
  const view = render(<DocumentWorkspaceProvider documentId="scene"><SimulationInspector store={store} panel={{} as IDockviewPanelProps} /></DocumentWorkspaceProvider>);
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  const input = screen.getByDisplayValue("Initial");
  act(() => { input.focus(); });
  fireEvent.change(input, { target: { value: "My Draft" } });
  name = "Changed by Gameplay";
  await act(async () => { await vi.advanceTimersByTimeAsync(200); });
  expect(screen.getByDisplayValue("My Draft")).toBe(input);
  expect(writes).toHaveLength(0);
  await act(async () => { input.blur(); });
  expect(writes).toEqual([{ kind: "setProperty", target, property: "name", value: "My Draft" }]);
  expect(screen.getByDisplayValue("My Draft")).toBe(input);
  view.unmount();
  const before = store.getSnapshot();
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(store.getSnapshot()).toBe(before);
});

it("finds a runtime object in the Outliner and its property in the Inspector by words in another order", async () => {
  vi.useFakeTimers();
  const row = (guid: string, name: string) => ({ identity: { ...target, actorGuid: guid }, name, classId: "Actor", kind: "actor" as const, parent: null });
  const store = new SimulationInspectionStore();
  store.attach(async action => action.kind === "identities"
    ? reply({ kind: "identities", unchanged: false, rows: [row("actor", "Front Door"), row("back", "Back Door")] })
    : reply({ kind: "selection", target, classId: "Actor", transform: identitySerializedTransform(), transformCapability: "live", properties: [
      { key: "open", name: "Open Speed", typeId: "string", capability: "live", value: "fast" },
      { key: "close", name: "Close Speed", typeId: "string", capability: "live", value: "slow" },
    ] }));
  store.select(target);
  const view = render(<DocumentWorkspaceProvider documentId="scene">
    <SimulationOutliner store={store} panel={{} as IDockviewPanelProps} /><SimulationInspector store={store} panel={{} as IDockviewPanelProps} />
  </DocumentWorkspaceProvider>);
  try {
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    fireEvent.change(screen.getByPlaceholderText("Search Runtime Objects"), { target: { value: "door front" } });
    expect(screen.getAllByRole("treeitem").map(item => item.textContent)).toEqual(["Front Door"]);
    fireEvent.change(screen.getByPlaceholderText("Search Runtime Properties"), { target: { value: "speed open" } });
    expect(screen.getByDisplayValue("fast")).toBeTruthy();
    expect(screen.queryByDisplayValue("slow")).toBeNull();
  } finally {
    view.unmount();
  }
});

it("names the class of a referenced object, and the asset a Scene Layer comes from", async () => {
  vi.useFakeTimers();
  documents.value = { ...documents.value, assetRegistry: { list: () => [{ path: "assets/Hud.scenelayer.hasset", header: { guid: "hud", name: "Hud", type: "SceneLayer" } }] } };
  const store = new SimulationInspectionStore();
  store.attach(async action => action.kind === "identities" ? reply({ kind: "identities", unchanged: true, rows: [] })
    : reply({ kind: "selection", target, classId: "Actor", transform: identitySerializedTransform(), transformCapability: "live", properties: [
      { key: "layer", name: "Layer", typeId: "object", capability: "readOnly", value: { $runtime: "object", classId: "SceneLayer:hud" } },
      { key: "quest", name: "Quest", typeId: "object", capability: "readOnly", value: { $runtime: "object", classId: "Quest" } },
      { key: "game", name: "Game", typeId: "object", capability: "readOnly", value: { $runtime: "object", classId: "GameInstance" } },
    ] }));
  store.select(target);
  const view = render(<DocumentWorkspaceProvider documentId="scene"><SimulationInspector store={store} panel={{} as IDockviewPanelProps} /></DocumentWorkspaceProvider>);
  try {
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    expect(screen.getByDisplayValue("Reference to Hud")).toBeTruthy();
    expect(screen.getByDisplayValue("Reference to Quest")).toBeTruthy();
    expect(screen.getByDisplayValue("Reference to Game Instance")).toBeTruthy();
  } finally {
    view.unmount();
    documents.value = { ...documents.value, assetRegistry: null };
  }
});

it("shows a component's choices, assets and empty values as its authoring Inspector names them", async () => {
  vi.useFakeTimers();
  documents.value = { ...documents.value, assetRegistry: { list: () => [{ path: "assets/Crate.hasset", header: { guid: "crate", name: "Crate", type: "Model" } }] } };
  const component = { ...target, componentGuid: "mesh", componentToken: 2 };
  const unset = Object.assign(Object.create(null) as object, { $runtime: "undefined" as const });
  const store = new SimulationInspectionStore();
  store.attach(async action => action.kind === "identities" ? reply({ kind: "identities", unchanged: true, rows: [] })
    : reply({ kind: "selection", target: component, classId: "MeshComponent", transform: identitySerializedTransform(), transformCapability: "live", properties: [
      { key: "collisionMode", name: "Collision Mode", typeId: "string", capability: "restart", value: "simple" },
      { key: "assetGuid", name: "Mesh", typeId: "asset", capability: "restart", value: "crate" },
      // Settings the actor left alone, as the bridge brings them: objects without a prototype, which cannot be printed.
      { key: "occluder", name: "Occluder", typeId: "string", capability: "restart", value: unset },
      { key: "castShadows", name: "Cast Shadows", typeId: "bool", capability: "live", value: unset },
      { key: "insideFrustum", name: "Inside Frustum", typeId: "bool", capability: "readOnly", value: unset },
      { key: "materialObject", name: "Material Object", typeId: "object", capability: "readOnly", value: null },
    ] }));
  store.select(component);
  const view = render(<DocumentWorkspaceProvider documentId="scene"><SimulationInspector store={store} panel={{} as IDockviewPanelProps} /></DocumentWorkspaceProvider>);
  try {
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    expect(screen.getAllByRole("combobox").map(box => box.textContent)).toEqual([expect.stringContaining("Use Simple Collision"), expect.stringContaining("Auto")]);
    expect(screen.getByRole("checkbox").getAttribute("aria-checked")).toBe("true");
    expect(screen.getByDisplayValue("Crate")).toBeTruthy();
    expect(screen.getByDisplayValue("None")).toBeTruthy();
  } finally {
    view.unmount();
    documents.value = { ...documents.value, assetRegistry: null };
  }
});

it("offers the first property page only after leaving it", async () => {
  vi.useFakeTimers();
  const store = new SimulationInspectionStore();
  store.attach(async action => {
    if (action.kind === "identities") return reply({ kind: "identities", unchanged: true, rows: [] });
    const second = action.kind === "selection" && action.offset === 1;
    return reply({ kind: "selection", target, classId: "Actor", transform: identitySerializedTransform(), transformCapability: "live",
      properties: [{ key: second ? "b" : "a", name: second ? "Beta" : "Alpha", typeId: "string", capability: "live", value: "" }], ...(second ? {} : { nextOffset: 1 }) });
  });
  store.select(target);
  const view = render(<DocumentWorkspaceProvider documentId="scene"><SimulationInspector store={store} panel={{} as IDockviewPanelProps} /></DocumentWorkspaceProvider>);
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  expect(screen.queryByText("First Property Page")).toBeNull();
  fireEvent.click(screen.getByText("Next Property Page"));
  await act(async () => { await vi.advanceTimersByTimeAsync(200); });
  expect(screen.queryByText("Next Property Page")).toBeNull();
  fireEvent.click(screen.getByText("First Property Page"));
  await act(async () => { await vi.advanceTimersByTimeAsync(200); });
  expect(screen.queryByText("First Property Page")).toBeNull();
  expect(screen.getByText("Next Property Page")).toBeTruthy();
  view.unmount();
});

it("edits particle parameters as a number, a vector and a color through the runtime transport", async () => {
  vi.useFakeTimers();
  const writes: unknown[] = [];
  const component: RuntimeObjectIdentity = { ...target, componentGuid: "sparks", componentToken: 2 };
  const store = new SimulationInspectionStore();
  store.attach(async action => {
    if (action.kind === "identities") return reply({ kind: "identities", unchanged: true, rows: [] });
    if (action.kind === "setProperty") {
      writes.push(action);
      return reply({ kind: "mutation", target: component, sequence: 1, effectiveValue: action.value }, 1);
    }
    return reply({ kind: "selection", target: component, classId: "ParticleComponent", transform: identitySerializedTransform(), transformCapability: "live",
      properties: [
        { key: "particle:Heat", name: "Heat", typeId: "particle:float", capability: "live", value: 2 },
        { key: "particle:Wind", name: "Wind", typeId: "particle:vec2", capability: "live", value: { x: 1, y: 2 } },
        { key: "particle:Tint", name: "Tint", typeId: "particle:color", capability: "live", value: { x: 1, y: 1, z: 1, w: 1 } },
      ] });
  });
  store.select(component);
  const view = render(<DocumentWorkspaceProvider documentId="scene"><SimulationInspector store={store} panel={{} as IDockviewPanelProps} /></DocumentWorkspaceProvider>);
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  const heat = screen.getByTestId("property-simulation-particle:Heat") as HTMLInputElement;
  expect(heat.value).toBe("2");
  fireEvent.change(heat, { target: { value: "5" } });
  await act(async () => { heat.blur(); await vi.advanceTimersByTimeAsync(0); });
  expect(writes).toContainEqual({ kind: "setProperty", target: component, property: "particle:Heat", value: 5 });
  // Wind shows X and Y only; Tint is a color row.
  expect(screen.getByTestId("property-simulation-particle:Wind-y")).toBeTruthy();
  expect(screen.queryByTestId("property-simulation-particle:Wind-z")).toBeNull();
  expect(screen.getByTestId("property-simulation-particle:Tint")).toBeTruthy();
  view.unmount();
});

it("edits a running object's vectors and colors in place, and shows a list of them read-only", async () => {
  vi.useFakeTimers();
  const writes: Array<{ property: string; value: unknown }> = [];
  const store = new SimulationInspectionStore();
  store.attach(async action => {
    if (action.kind === "identities") return reply({ kind: "identities", unchanged: true, rows: [] });
    if (action.kind === "setProperty") {
      writes.push({ property: action.property, value: action.value });
      return reply({ kind: "mutation", target, sequence: 1, effectiveValue: action.value }, 1);
    }
    return reply({ kind: "selection", target, classId: "Hero", transform: identitySerializedTransform(), transformCapability: "live",
      properties: [
        { key: "spawn", name: "Spawn", typeId: "vec3", capability: "live", value: { x: 1, y: 2, z: 3 } },
        { key: "aim", name: "Aim", typeId: "vec2", capability: "live", value: { x: 5, y: 6 } },
        { key: "facing", name: "Facing", typeId: "quat", capability: "live", value: { x: 0, y: 0, z: 0, w: 1 } },
        { key: "glow", name: "Glow", typeId: "color", capability: "live", value: { x: 0, y: 0, z: 1, w: 1 } },
        { key: "color", name: "Color", typeId: "color", capability: "live", value: { x: 1, y: 1, z: 1 } },
        { key: "path", name: "Path", typeId: "vec3", container: "array", capability: "live", value: { $runtime: "array", length: 2 } },
        { key: "stock", name: "Stock", typeId: "int", container: "map", capability: "live", value: { $runtime: "map", length: 1 } },
      ] });
  });
  store.select(target);
  const view = render(<DocumentWorkspaceProvider documentId="scene"><SimulationInspector store={store} panel={{} as IDockviewPanelProps} /></DocumentWorkspaceProvider>);
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  const type = async (testId: string, value: string) => {
    const field = screen.getByTestId(testId) as HTMLInputElement;
    fireEvent.change(field, { target: { value } });
    await act(async () => { fireEvent.blur(field); await vi.advanceTimersByTimeAsync(200); });
  };
  await type("property-simulation-spawn-y", "9");
  expect(writes.at(-1)).toEqual({ property: "spawn", value: { x: 1, y: 9, z: 3 } });
  await type("property-simulation-aim-x", "7");
  expect(writes.at(-1)).toEqual({ property: "aim", value: { x: 7, y: 6 } });
  expect(screen.queryByTestId("property-simulation-aim-z")).toBeNull();
  expect(screen.getByTestId("property-simulation-facing-w")).toBeTruthy();
  // A color with alpha keeps it; a Light's has none to edit.
  await type("property-simulation-glow-hex", "#ff0000");
  expect(writes.at(-1)).toEqual({ property: "glow", value: { x: 1, y: 0, z: 0, w: 1 } });
  await type("property-simulation-color-hex", "#00ff00");
  expect(writes.at(-1)).toEqual({ property: "color", value: { x: 0, y: 1, z: 0 } });
  expect([screen.queryByTestId("property-simulation-glow-alpha"), screen.queryByTestId("property-simulation-color-alpha")].map(Boolean)).toEqual([true, false]);
  expect(screen.queryByTestId("property-simulation-path-x")).toBeNull();
  expect(screen.getByDisplayValue("Array of 2 Items")).toBeTruthy();
  expect(screen.getByDisplayValue("Map of 1 Item")).toBeTruthy();
  // What pausing changes is the Location label's tooltip, not a line under the rows.
  expect(screen.getByText(/^Pause to place a moving actor/).closest("[role=status]")).toBeNull();
  view.unmount();
});

// As every Inspector Material field: a running component's Material lists, pastes and accepts only its domain's
// Materials, an Instance by its root's domain and a Material with no recorded domain on Surface fields alone.
it.each([
  { classId: "MeshComponent", held: "ui-mat", listed: ["surface-mat", "legacy-mat", "surface-inst"],
    error: "Needs a Surface Material; this is a User Interface Material." },
  { classId: "2DMaterialComponent", held: "surface-mat", listed: ["ui-mat", "ui-inst"],
    error: "Needs a User Interface Material; this is a Surface Material." },
])("lists and accepts only the Materials a $classId draws", async ({ classId, held, listed, error }) => {
  const material = (guid: string, type: string, payload: Record<string, unknown>) =>
    ({ path: `assets/${guid}.hasset`, header: { guid, name: guid, type, parentClass: null, payload } });
  const assets = [
    material("surface-mat", "Material", { domain: "surface" }),
    material("ui-mat", "Material", { domain: "ui" }),
    // Saved before the editor recorded domains: it loads as Surface.
    material("legacy-mat", "Material", {}),
    material("surface-inst", "MaterialInstance", { parentGuid: "surface-mat" }),
    // Its cached domain is stale: its root decides.
    material("ui-inst", "MaterialInstance", { parentGuid: "ui-mat", domain: "surface" }),
  ];
  documents.value = { activeDocumentId: "scene", assetRegistry: { list: () => assets } };
  const writes: unknown[] = [];
  const component: RuntimeObjectIdentity = { ...target, componentGuid: "visual", componentToken: 2 };
  const store = new SimulationInspectionStore();
  store.attach(async action => {
    if (action.kind === "identities") return reply({ kind: "identities", unchanged: true, rows: [] });
    if (action.kind === "setProperty") {
      writes.push(action);
      return reply({ kind: "mutation", target: component, sequence: 1, effectiveValue: action.value }, 1);
    }
    return reply({ kind: "selection", target: component, classId, transform: identitySerializedTransform(), transformCapability: "live",
      materialGuid: held, properties: [{ key: "materialGuid", name: "Material", typeId: "asset", capability: "live", value: held }] });
  });
  store.select(component);
  const view = render(<DocumentWorkspaceProvider documentId="scene"><SimulationInspector store={store} panel={{} as IDockviewPanelProps} /></DocumentWorkspaceProvider>);
  try {
    fireEvent.click(await screen.findByTestId("property-simulation-materialGuid"));
    expect(screen.getByText(error)).toBeTruthy();
    await screen.findByTestId(`search-item-${listed[0]}`);
    for (const asset of assets) {
      const shown = screen.queryByTestId(`search-item-${asset.header.guid}`) !== null;
      expect([asset.header.guid, shown]).toEqual([asset.header.guid, listed.includes(asset.header.guid)]);
    }
    fireEvent.click(screen.getByTestId(`search-item-${listed[0]}`));
    await waitFor(() => expect(writes).toEqual([{ kind: "setProperty", target: component, property: "materialGuid", value: listed[0] }]));
  } finally {
    view.unmount();
    documents.value = { activeDocumentId: "scene", assetRegistry: null };
  }
});

it.each([["material:textureCube", "Pick Cube Texture", "night"], ["material:texture", "Pick Texture", "wood"]])("lists the Textures that a parameter of the type %s takes", async (typeId, title, fits) => {
  const texture = (guid: string, type: string, payload: Record<string, unknown>) => ({ path: `assets/${guid}.hasset`, header: { guid, name: guid, type, parentClass: null, payload } });
  const assets = [texture("night", "Texture", { dimension: "cube", container: "dds" }), texture("wood", "Texture", {})];
  documents.value = { activeDocumentId: "scene", assetRegistry: { list: () => assets } };
  const writes: unknown[] = [];
  const component: RuntimeObjectIdentity = { ...target, componentGuid: "visual", componentToken: 2 };
  const store = new SimulationInspectionStore();
  store.attach(async action => {
    if (action.kind === "identities") return reply({ kind: "identities", unchanged: true, rows: [] });
    if (action.kind === "setMaterialParameter") {
      writes.push(action.value);
      return reply({ kind: "mutation", target: component, sequence: 1, effectiveValue: action.value }, 1);
    }
    return reply({ kind: "selection", target: component, classId: "MeshComponent", transform: identitySerializedTransform(), transformCapability: "live",
      materialGuid: "glass", properties: [{ key: "material:Sky", name: "Sky", typeId, capability: "live", value: { kind: "texture", textureAssetGuid: null } }] });
  });
  store.select(component);
  const view = render(<DocumentWorkspaceProvider documentId="scene"><SimulationInspector store={store} panel={{} as IDockviewPanelProps} /></DocumentWorkspaceProvider>);
  try {
    fireEvent.click(await screen.findByTestId("property-simulation-material:Sky"));
    expect(await screen.findByText(title)).toBeTruthy();
    const item = await screen.findByTestId(`search-item-${fits}`);
    expect(assets.filter(({ header }) => screen.queryByTestId(`search-item-${header.guid}`)).map(({ header }) => header.guid)).toEqual([fits]);
    fireEvent.click(item);
    await waitFor(() => expect(writes).toEqual([{ kind: "texture", textureAssetGuid: fits }]));
  } finally {
    view.unmount();
    documents.value = { activeDocumentId: "scene", assetRegistry: null };
  }
});

it("opens a component's properties at its page's settings, and an actor's and the Local Transform at the Simulation Inspector", async () => {
  const openPage = vi.fn();
  const component: RuntimeObjectIdentity = { ...target, componentGuid: "lamp", componentToken: 2 };
  const show = async (selected: RuntimeObjectIdentity, classId: string, property: { key: string; name: string }) => {
    const store = new SimulationInspectionStore();
    store.attach(async action => action.kind === "identities"
      ? reply({ kind: "identities", unchanged: true, rows: [] })
      : reply({ kind: "selection", target: selected, classId, transform: identitySerializedTransform(), transformCapability: "live",
        properties: [{ ...property, typeId: "float", capability: "live", value: 1 }] }));
    store.select(selected);
    const view = render(
      <DocumentationContext.Provider value={documentationHost(docsIndex, openPage)}>
        <DocumentWorkspaceProvider documentId="scene"><SimulationInspector store={store} panel={{} as IDockviewPanelProps} /></DocumentWorkspaceProvider>
      </DocumentationContext.Provider>,
    );
    await waitFor(() => expect(document.querySelector(`[data-property-row-id="simulation-${property.key}"]`)).toBeTruthy());
    const opened = (rowId: string) => {
      fireEvent.contextMenu(document.querySelector(`[data-property-row-id="${rowId}"]`)!);
      fireEvent.click(screen.getByTestId("open-documentation"));
      return openPage.mock.calls.at(-1)?.[0];
    };
    const pages = { property: opened(`simulation-${property.key}`), transform: opened("simulation-transform-position") };
    view.unmount();
    return pages;
  };
  expect(await show(component, "LightComponent", { key: "intensity", name: "Intensity" }))
    .toEqual({ property: "/components/light#settings", transform: "/debugging/#simulation-inspector" });
  expect(await show(target, "Actor", { key: "tickInterval", name: "Tick Interval" }))
    .toEqual({ property: "/debugging/#simulation-inspector", transform: "/debugging/#simulation-inspector" });
});
