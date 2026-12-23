import { describe, expect, it, vi } from "vitest";
import { defaultEngineSettings } from "@haptic/vfs";
import {
  applyFocusLayout,
  canFocusLayout,
  focusKeepCandidates,
  focusKeepPanelIds,
  resolveFocusKeepPanelIds,
} from "./layout-ops";
import { listDockWindows } from "./window-catalog";

function fakeApi(ids: string[]) {
  const panelMap = new Map(
    ids.map((id) => [
      id,
      {
        id,
        api: {
          close: vi.fn(),
          addPanel: vi.fn(),
        },
      },
    ]),
  );
  return {
    getPanel: (id: string) => panelMap.get(id),
    panels: ids.map((id) => panelMap.get(id)!),
    addPanel: vi.fn(),
  };
}

describe("canFocusLayout", () => {
  it("is enabled for DockView document kinds including Material", () => {
    expect(canFocusLayout("scene")).toBe(true);
    expect(canFocusLayout("graph")).toBe(true);
    expect(canFocusLayout("material")).toBe(true);
    expect(canFocusLayout("material-function")).toBe(true);
    expect(canFocusLayout("script-interface")).toBe(true);
    expect(canFocusLayout("enum")).toBe(true);
    expect(canFocusLayout("sprite")).toBe(true);
    expect(canFocusLayout("audio")).toBe(true);
    expect(canFocusLayout("sprite-animation")).toBe(true);
    expect(canFocusLayout("anim-graph-3d")).toBe(true);
    expect(canFocusLayout("behaviour-tree")).toBe(true);
    expect(canFocusLayout("model")).toBe(true);
    expect(canFocusLayout("skeleton")).toBe(true);
    expect(canFocusLayout("animation")).toBe(true);
  });

  it("is disabled on Content Browser and tabs without DockView windows", () => {
    expect(canFocusLayout("content-browser")).toBe(false);
    expect(canFocusLayout(undefined)).toBe(false);
  });

  it("is enabled on Font and Blackboard documents, which have DockView windows", () => {
    expect(canFocusLayout("font")).toBe(true);
    expect(canFocusLayout("blackboard")).toBe(true);
  });
});

describe("focusKeepPanelIds", () => {
  it("keeps an Animation Graph's Graph and Animation Object canvases", () => {
    expect(focusKeepPanelIds(defaultEngineSettings(), "anim-graph-3d")).toEqual(["anim-graph-graph", "anim-object-graph"]);
  });
});

describe("focusKeepCandidates", () => {
  it("omits Prefab and Components from Focus keep lists for non-Actor classes", () => {
    expect(
      focusKeepCandidates("graph", { actorPrefab: false }).map((panel) => panel.id),
    ).toEqual(
      listDockWindows("graph", { actorPrefab: false }).map((entry) => entry.id),
    );
  });

  it("lists every Animation Graph dock, the Animation Object included", () => {
    expect(
      focusKeepCandidates("anim-graph-3d").map((panel) => panel.id),
    ).toEqual(listDockWindows("anim-graph-3d").map((entry) => entry.id));
    expect(focusKeepCandidates("anim-graph-3d").map((panel) => panel.id)).toContain("anim-object-graph");
  });
});

describe("resolveFocusKeepPanelIds", () => {
  it("uses the primary surface when the keep list is empty", () => {
    expect(resolveFocusKeepPanelIds("scene", [])).toEqual(["viewport"]);
    expect(resolveFocusKeepPanelIds("scene-layer", [])).toEqual(["viewport"]);
    expect(resolveFocusKeepPanelIds("graph", undefined)).toEqual(["graph"]);
    expect(resolveFocusKeepPanelIds("enum", [])).toEqual(["enum-members"]);
    expect(resolveFocusKeepPanelIds("script-interface", undefined)).toEqual([
      "script-interface-preview",
    ]);
    expect(resolveFocusKeepPanelIds("sprite", [])).toEqual(["sprite-preview"]);
    expect(resolveFocusKeepPanelIds("sprite-animation", [])).toEqual([
      "sprite-animation-preview",
    ]);
    expect(resolveFocusKeepPanelIds("tileset", [])).toEqual(["tileset-preview"]);
    expect(resolveFocusKeepPanelIds("tilemap", [])).toEqual(["tilemap-paint"]);
    expect(resolveFocusKeepPanelIds("plugin-settings", [])).toEqual([
      "plugin-settings-details",
    ]);
    expect(resolveFocusKeepPanelIds("anim-graph-3d", [])).toEqual([
      "anim-graph-graph",
    ]);
    expect(resolveFocusKeepPanelIds("behaviour-tree", [])).toEqual([
      "behaviour-tree-graph",
    ]);
    expect(resolveFocusKeepPanelIds("audio", [])).toEqual(["audio-preview"]);
    expect(resolveFocusKeepPanelIds("audio-mixer", [])).toEqual([
      "audio-mixer",
    ]);
    expect(resolveFocusKeepPanelIds("audio-channel", [])).toEqual([
      "audio-channel-routing",
    ]);
    expect(resolveFocusKeepPanelIds("sound-attenuation", [])).toEqual([
      "sound-attenuation-falloff",
    ]);
    expect(resolveFocusKeepPanelIds("particle-emitter", [])).toEqual([
      "particle-emitter-preview",
    ]);
    expect(resolveFocusKeepPanelIds("particle-system", [])).toEqual([
      "particle-system-preview",
    ]);
    expect(resolveFocusKeepPanelIds("particle-graph", [])).toEqual([
      "particle-graph-canvas",
    ]);
    expect(resolveFocusKeepPanelIds("model", [])).toEqual(["model-preview"]);
    expect(resolveFocusKeepPanelIds("skeleton", [])).toEqual(["skeleton-preview"]);
    expect(resolveFocusKeepPanelIds("animation", [])).toEqual([
      "animation-preview",
    ]);
    expect(resolveFocusKeepPanelIds("skybox-creator", [])).toEqual([
      "skybox-creator-preview",
    ]);
  });

  it("keeps an explicit list as-is", () => {
    expect(
      resolveFocusKeepPanelIds("graph", ["graph", "inspector"]),
    ).toEqual(["graph", "inspector"]);
  });
});

describe("applyFocusLayout", () => {
  it("closes Material Preview and Details, keeping Graph", () => {
    const api = fakeApi([
      "material-graph",
      "material-preview",
      "material-details",
      "material-compiler-results",
    ]);
    applyFocusLayout("material", api, ["material-graph"]);
    expect(api.getPanel("material-graph")!.api.close).not.toHaveBeenCalled();
    expect(api.getPanel("material-preview")!.api.close).toHaveBeenCalled();
    expect(api.getPanel("material-details")!.api.close).toHaveBeenCalled();
    expect(api.getPanel("material-compiler-results")!.api.close).toHaveBeenCalled();
  });

  it("closes every open class panel except Graph when keep is graph only", () => {
    const api = fakeApi([
      "graph",
      "inspector",
      "my-class",
      "actor-prefab",
      "prefab-viewport",
      "compiler-results",
    ]);
    applyFocusLayout("graph", api, ["graph"]);
    expect(api.getPanel("graph")!.api.close).not.toHaveBeenCalled();
    expect(api.getPanel("inspector")!.api.close).toHaveBeenCalled();
    expect(api.getPanel("my-class")!.api.close).toHaveBeenCalled();
    expect(api.getPanel("actor-prefab")!.api.close).toHaveBeenCalled();
    expect(api.getPanel("prefab-viewport")!.api.close).toHaveBeenCalled();
    expect(api.getPanel("compiler-results")!.api.close).toHaveBeenCalled();
    expect(api.addPanel).not.toHaveBeenCalled();
  });

  it("does not open a keep-listed panel that is not already in the dock", () => {
    const api = fakeApi(["graph", "my-class"]);
    applyFocusLayout("graph", api, ["graph", "inspector"]);
    expect(api.getPanel("graph")!.api.close).not.toHaveBeenCalled();
    expect(api.getPanel("my-class")!.api.close).toHaveBeenCalled();
    expect(api.getPanel("inspector")).toBeUndefined();
    expect(api.addPanel).not.toHaveBeenCalled();
  });

  it("keeps already-open scene panels that are on the keep list", () => {
    const api = fakeApi([
      "viewport",
      "scene-outliner",
      "scene-details",
      "output-log",
    ]);
    applyFocusLayout("scene", api, ["viewport", "scene-outliner"]);
    expect(api.getPanel("viewport")!.api.close).not.toHaveBeenCalled();
    expect(api.getPanel("scene-outliner")!.api.close).not.toHaveBeenCalled();
    expect(api.getPanel("scene-details")!.api.close).toHaveBeenCalled();
    expect(api.getPanel("output-log")!.api.close).toHaveBeenCalled();
  });

  it("keeps the tab in front of the document's main window, and the open graph tabs beside a kept graph", () => {
    const centre = { activePanel: { id: "prefab-viewport" } };
    const open = fakeApi(["graph", "function-graph:sing", "prefab-viewport", "inspector", "my-class"]);
    const api = {
      ...open,
      getPanel: (id: string) => {
        const panel = open.getPanel(id);
        return panel && ["graph", "function-graph:sing", "prefab-viewport"].includes(id) ? { ...panel, group: centre } : panel;
      },
    };
    const closed = () => api.panels.filter((panel) => panel.api.close.mock.calls.length > 0).map((panel) => panel.id);
    applyFocusLayout("graph", api, ["graph"]);
    expect(closed()).toEqual(["inspector", "my-class"]);

    // A Prefab tab behind the function's is not in use.
    for (const panel of api.panels) panel.api.close.mockClear();
    centre.activePanel = { id: "function-graph:sing" };
    applyFocusLayout("graph", api, ["graph"]);
    expect(closed()).toEqual(["prefab-viewport", "inspector", "my-class"]);
  });

  it.each(["function-graph:fn", "prefab-viewport"])("keeps the tab in front of the main window (%s) and the main window behind it", (front) => {
    const api = fakeApi(["graph", "function-graph:fn", "prefab-viewport", "my-class", "inspector"]);
    const group = { activePanel: { id: front } };
    for (const id of ["graph", "function-graph:fn", "prefab-viewport"]) Object.assign(api.getPanel(id)!, { group });
    Object.assign(api.getPanel("inspector")!, { group: { activePanel: { id: "my-class" } } });
    applyFocusLayout("graph", api, ["graph", "inspector"]);
    const kept = api.panels.filter((panel) => panel.api.close.mock.calls.length === 0).map((panel) => panel.id);
    expect(kept).toEqual(["graph", "function-graph:fn", "prefab-viewport", "my-class", "inspector"].filter((id) => ["graph", "function-graph:fn", front, "inspector"].includes(id)));
  });

  it("never empties the dock when no keep-listed panel is open", () => {
    // The keep-listed Inspector is closed.
    const withPrimary = fakeApi(["prefab-viewport", "actor-prefab"]);
    applyFocusLayout("prefab", withPrimary, ["inspector"]);
    expect(withPrimary.getPanel("prefab-viewport")!.api.close).not.toHaveBeenCalled();
    expect(withPrimary.getPanel("actor-prefab")!.api.close).toHaveBeenCalled();

    const withoutPrimary = {
      ...fakeApi(["water-details", "locks"]),
      activePanel: { id: "locks" },
    };
    applyFocusLayout("water", withoutPrimary, undefined);
    expect(withoutPrimary.getPanel("locks")!.api.close).not.toHaveBeenCalled();
    expect(withoutPrimary.getPanel("water-details")!.api.close).toHaveBeenCalled();
  });
});
