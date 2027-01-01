import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import type { SerializedGraph } from "@haptic/core";
import { SceneLayerSwitcherFields } from "./scene-layer-switcher-fields";

const documents = vi.hoisted(() => {
  const assets = [
    { path: "assets/Base.class.hasset", header: { guid: "base", name: "Base", type: "Class", parentClass: "SceneLayerActor" } },
    { path: "assets/Screen.class.hasset", header: { guid: "screen", name: "Screen", type: "Class", parentClass: "Base" } },
    { path: "assets/WorldActor.class.hasset", header: { guid: "world", name: "WorldActor", type: "Class", parentClass: "Actor" } },
    { path: "assets/Menu.class.hasset", header: { guid: "menu", name: "Menu", type: "Class", parentClass: "SceneLayerActorSwitcher" } },
  ];
  return { assets, assetRegistry: { list: () => assets }, registryEpoch: 0, openDocuments: [], loadGraphDocument: vi.fn(async (path: string): Promise<SerializedGraph> => ({
    nodes: [], edges: [],
    members: path.endsWith("Base.class.hasset") ? [
      { id: "title", kind: "variable", name: "Title", typeId: "string", defaultValue: "Inherited Title" },
      { id: "drift", kind: "variable", name: "Drift", typeId: "vec3", defaultValue: { x: 1, y: 2, z: 3 } },
    ] : [],
    ...(path.endsWith("Menu.class.hasset") ? { actorDefaults: { properties: { initialIndex: 0, sceneLayerActors: [{ classId: "Screen", defaults: {} }] } } } : {}),
  })) };
});
vi.mock("../context/document-context", async () =>
  (await import("../testing/document-context-mock")).documentContextMock(() => documents),
);
afterEach(cleanup);

describe("SceneLayerSwitcherFields", () => {
  it("keeps class-only entries and edits inherited defaults without losing other entries", async () => {
    let latest: Record<string, unknown> = {};
    function Controlled() {
      const [properties, setProperties] = useState<Record<string, unknown>>({ initialIndex: 0, sceneLayerActors: ["Screen", { classId: "SceneLayerActor", defaults: {} }] });
      return <SceneLayerSwitcherFields properties={properties} onChange={value => { latest = value; setProperties(value); }} />;
    }
    render(<Controlled />);
    expect(screen.getAllByRole("button", { name: "Defaults" })).toHaveLength(2);
    fireEvent.click(screen.getAllByRole("button", { name: "Defaults" })[0]!);
    const title = await screen.findByRole("textbox", { name: "Title" });
    expect(title).toHaveProperty("value", "Inherited Title");
    fireEvent.change(title, { target: { value: "Inventory" } });
    fireEvent.blur(title);
    // The value is stored by the variable's member id, so a rename of Title keeps it.
    await waitFor(() => expect(latest.sceneLayerActors).toEqual([{ classId: "Screen", defaults: {}, variables: { title: "Inventory" } }, { classId: "SceneLayerActor", defaults: {} }]));
    // Its Class's value again is no value of the entry's own.
    fireEvent.click(screen.getByRole("button", { name: "Reset Title" }));
    await waitFor(() => expect(latest.sceneLayerActors).toEqual([{ classId: "Screen", defaults: {} }, { classId: "SceneLayerActor", defaults: {} }]));
    // A Vector follows and resets by its axes.
    const drift = () => screen.getByTestId("property-row-0-drift");
    expect(drift().hasAttribute("data-inherited")).toBe(true);
    const x = within(drift()).getAllByRole("textbox")[0]!;
    fireEvent.change(x, { target: { value: "9" } });
    fireEvent.blur(x);
    await waitFor(() => expect(latest.sceneLayerActors).toEqual([{ classId: "Screen", defaults: {}, variables: { drift: { x: 9, y: 2, z: 3 } } }, { classId: "SceneLayerActor", defaults: {} }]));
    fireEvent.click(screen.getByRole("button", { name: "Reset Drift" }));
    await waitFor(() => expect(latest.sceneLayerActors).toEqual([{ classId: "Screen", defaults: {} }, { classId: "SceneLayerActor", defaults: {} }]));
    fireEvent.click(screen.getByRole("button", { name: "Add Scene Layer Actor" }));
    expect(await screen.findByRole("option", { name: /Screen/ })).toBeTruthy();
    expect(screen.queryByRole("option", { name: /WorldActor/ })).toBeNull();
  }, 30_000);

  it("shows a deleted variable's value as Unknown Variable with Remove Value, and flags a value its retyped variable no longer takes", async () => {
    let latest: Record<string, unknown> = {};
    function Controlled() {
      const [properties, setProperties] = useState<Record<string, unknown>>({ sceneLayerActors: [{ classId: "Screen", defaults: { name: "Inv" }, variables: { gone: 3, title: 5 } }] });
      return <SceneLayerSwitcherFields properties={properties} onChange={value => { latest = value; setProperties(value); }} />;
    }
    render(<Controlled />);
    fireEvent.click(screen.getByRole("button", { name: "Defaults" }));
    // Title is a String now: the stored 5 is not shown as its value, and is flagged.
    expect(await screen.findByRole("textbox", { name: "Title" })).toHaveProperty("value", "Inherited Title");
    expect(screen.getByText(/Title value 5 is not a String any more/)).toBeTruthy();
    expect(screen.getByText("Unknown Variable")).toBeTruthy();
    // The row shows the value Remove Value discards.
    expect(screen.getByTestId("class-variable-dangling-value-gone").textContent).toBe("3");
    fireEvent.click(screen.getByTestId("class-variable-remove-gone"));
    await waitFor(() => expect(latest.sceneLayerActors).toEqual([{ classId: "Screen", defaults: { name: "Inv" }, variables: { title: 5 } }]));
  });

  it("shows the folder of each entry's Class whose name another entry's has", () => {
    const twin = { path: "assets/Forest/Screen_2.class.hasset", header: { guid: "screen-2", name: "Screen", type: "Class", parentClass: "Base" } };
    documents.assets.push(twin);
    try {
      render(<SceneLayerSwitcherFields properties={{ sceneLayerActors: ["Screen", "Screen_2", "Screen", "Base"] }} onChange={() => {}} />);
      expect([0, 1, 2, 3].map((index) => screen.getByTestId(`property-row-switcher-class-${index}`).textContent)).toEqual([
        expect.stringContaining("Screen (Content)"), expect.stringContaining("Screen (Content/Forest)"), expect.stringContaining("Screen (Content)"), expect.not.stringContaining("("),
      ]);
    } finally {
      documents.assets.splice(documents.assets.indexOf(twin), 1);
    }
  });

  it("stores only the edited field over inherited Class defaults, and follows them again after Reset", async () => {
    const onChange = vi.fn();
    const fields = (properties: Record<string, unknown>, ownDefaults = false) => <SceneLayerSwitcherFields classId="Menu" ownDefaults={ownDefaults} properties={properties} onChange={onChange} />;
    const view = render(fields({ name: "Pause Menu" }));
    await waitFor(() => expect(screen.getAllByRole("button", { name: "Defaults" })).toHaveLength(1));
    const initialIndex = screen.getByTestId("property-switcher-initial-index");
    fireEvent.change(initialIndex, { target: { value: "-1" } });
    fireEvent.blur(initialIndex);
    expect(onChange).toHaveBeenLastCalledWith({ name: "Pause Menu", initialIndex: -1 });
    const follows = () => [
      screen.getByTestId("property-row-switcher-initial-index").hasAttribute("data-inherited"),
      screen.getByTestId("switcher-entries").hasAttribute("data-inherited-editor"),
    ];
    expect(follows()).toEqual([true, true]);
    view.rerender(fields({ initialIndex: -1, sceneLayerActors: [] }));
    expect(follows()).toEqual([false, false]);
    fireEvent.click(screen.getByRole("button", { name: "Reset Scene Layer Actors" }));
    expect(onChange).toHaveBeenLastCalledWith({ initialIndex: -1 });
    fireEvent.click(screen.getByRole("button", { name: "Reset Initial Index" }));
    expect(onChange).toHaveBeenLastCalledWith({ sceneLayerActors: [] });
    // The Class window: Menu's own defaults follow its parent, not Menu itself.
    view.rerender(fields({}, true));
    expect(screen.queryAllByRole("button", { name: "Defaults" })).toHaveLength(0);
  });
});
