import { useEffect } from "react";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { act, cleanup, render, renderHook, screen } from "@testing-library/react";
import { createDockview, DockviewReact, type DockviewApi, type IDockviewPanelProps } from "dockview-react";
import { createDefaultScene } from "@haptic/core";
import { engineSettingsSchema, type createAppSettingsStore } from "@haptic/vfs";
import { DocumentService } from "../services/document-service";
import type { ProjectService } from "../services/project-service";
import { useDocumentDockLayouts } from "./use-document-dock-layouts";
import { createDefaultLayoutForKind } from "../shell/default-layout";
import { listDockWindows } from "../shell/window-catalog";

// Focus closes the windows it does not keep and leaving it restores the layout from before. The Viewport is open in
// both layouts: its React content owns the scene's canvas and engine, so remounting it reloads the scene and drops a
// running Simulation's view. Leaving Focus must keep it mounted.

const project = {
  loadDocument: async () => createDefaultScene(),
  registry: null,
  registryGeneration: 0,
} as unknown as ProjectService;

const settingsStore = {
  load: async () => engineSettingsSchema.parse({ focusKeepPanels: { scene: ["viewport"] } }),
} as unknown as ReturnType<typeof createAppSettingsStore>;

afterEach(cleanup);

async function mountSceneDock(size: [number, number] = [1200, 800]) {
  const documentService = new DocumentService();
  const id = await documentService.openDocument(project, { kind: "scene", path: "assets/Main.scene.hasset", label: "Main" });
  const lifecycle: string[] = [];
  function Window({ api }: IDockviewPanelProps) {
    const panelId = api.id;
    useEffect(() => {
      lifecycle.push(`mount ${panelId}`);
      return () => { lifecycle.push(`unmount ${panelId}`); };
    }, [panelId]);
    return <div data-testid={`window:${panelId}`} />;
  }
  let layouts!: ReturnType<typeof useDocumentDockLayouts>;
  let dock!: DockviewApi;
  function Harness() {
    layouts = useDocumentDockLayouts({ documentService, projectService: project, settingsStore, bump: () => {} });
    return (
      <DockviewReact
        components={{ window: Window, ...Object.fromEntries(listDockWindows("scene").map((def) => [def.component, Window])) }}
        onReady={({ api }) => {
          dock = api;
          api.layout(...size);
          api.addPanel({ id: "viewport", component: "window", title: "Viewport" });
          api.addPanel({ id: "scene-outliner", component: "window", title: "Outliner", position: { referencePanel: "viewport", direction: "left" } });
          api.addPanel({ id: "scene-details", component: "window", title: "Details", position: { referencePanel: "viewport", direction: "right" } });
          layouts.registerDockviewApi(id, api, "design");
        }}
      />
    );
  }
  render(<Harness />);
  return { lifecycle, toggleFocus: () => act(() => layouts.toggleLayoutFocus()), dock: () => dock, documentService, id, layouts: () => layouts };
}

describe("Focus layout", () => {
  it("keeps the Viewport mounted when Focus is entered and left", async () => {
    const { lifecycle, toggleFocus, dock } = await mountSceneDock();
    const viewportElement = screen.getByTestId("window:viewport");
    const viewportPanel = dock().getPanel("viewport");
    lifecycle.length = 0;

    await toggleFocus();
    expect(dock().panels.map((panel) => panel.id)).toEqual(["viewport"]);
    expect(lifecycle).toEqual(["unmount scene-outliner", "unmount scene-details"]);

    lifecycle.length = 0;
    await toggleFocus();
    expect(dock().panels.map((panel) => panel.id).sort()).toEqual(["scene-details", "scene-outliner", "viewport"]);
    expect(lifecycle.sort()).toEqual(["mount scene-details", "mount scene-outliner"]);
    expect(dock().getPanel("viewport")).toBe(viewportPanel);
    expect(screen.getByTestId("window:viewport")).toBe(viewportElement);
  });
});

describe("an arrangement that layout.json has not got yet", () => {
  it("is reported as it changes, and is a window's size, place, and tab in front, but not which window has the focus", async () => {
    const { dock, documentService, layouts } = await mountSceneDock(), activity: string[] = [];
    const written = () => { layouts().captureAllLayouts(); documentService.markLayoutWritten(documentService.buildLayouts()); };
    const unwritten = () => { layouts().captureAllLayouts(); return documentService.layoutUnwritten(); };
    written();
    expect(unwritten()).toBe(false);
    onTestFinished(documentService.onLayoutActivity((change) => activity.push(change)));
    act(() => dock().getPanel("scene-outliner")!.group.api.setSize({ width: 333 }));
    await vi.waitFor(() => expect(activity).toContain("changed"));
    expect(unwritten()).toBe(true);
    written();
    act(() => dock().getPanel("scene-details")!.api.setActive());
    act(() => dock().getPanel("viewport")!.api.setActive());
    expect(unwritten()).toBe(false);
    act(() => { dock().addPanel({ id: "output-log", component: "window", title: "Output Log", position: { referencePanel: "viewport", direction: "within" } }); });
    expect(unwritten()).toBe(true);
    written();
    act(() => dock().getPanel("viewport")!.api.setActive());
    expect(unwritten()).toBe(true);
    written();
    act(() => dock().getPanel("output-log")!.api.close());
    expect(unwritten()).toBe(true);
  });
});

describe("Focus of a tab mounted again", () => {
  /** A Class tab's dock, mounted from the document's saved layout as its workspace mounts it; `unmount` as the working set does. */
  async function classTab() {
    const documentService = new DocumentService();
    const id = await documentService.openDocument(project, { kind: "graph", path: "assets/Hero.class.hasset", label: "Hero" });
    const focusSettings = { load: async () => engineSettingsSchema.parse({ focusKeepPanels: { graph: ["graph"] } }) } as unknown as typeof settingsStore;
    const { result } = renderHook(() => useDocumentDockLayouts({ documentService, projectService: project, settingsStore: focusSettings, bump: () => {} }));
    const mount = () => {
      const host = document.createElement("div");
      document.body.append(host);
      const api = createDockview(host, { createComponent: () => ({ element: document.createElement("div"), init() {} }) });
      api.layout(1200, 800);
      const saved = documentService.getDocument(id)?.layout;
      if (saved) api.fromJSON(saved as never);
      else {
        api.addPanel({ id: "graph", component: "graph", title: "Graph" });
        api.addPanel({ id: "inspector", component: "inspector", title: "Inspector", position: { referencePanel: "graph", direction: "right" } });
      }
      act(() => result.current.registerDockviewApi(id, api));
      const unmount = () => {
        act(() => { result.current.captureLayoutForId(id); result.current.unregisterDockviewApi(id); });
        api.dispose();
        host.remove();
      };
      onTestFinished(() => { host.remove(); });
      return { windows: () => api.panels.map((panel) => panel.id).sort(), unmount };
    };
    return { mount, layouts: () => result.current, saved: () => documentService.getDocument(id)?.layout as { panels: object } | null, id };
  }

  it("returns to the focused window, and leaving Focus brings the others back", async () => {
    const { mount, layouts, saved, id } = await classTab();
    const first = mount();
    await act(() => layouts().toggleLayoutFocus());
    expect(first.windows()).toEqual(["graph"]);
    first.unmount();
    // The project still saves the layout from before Focus.
    expect(Object.keys(saved()!.panels).sort()).toEqual(["graph", "inspector"]);

    const again = mount();
    expect(layouts().focusedLayoutIds.has(id)).toBe(true);
    expect(again.windows()).toEqual(["graph"]);
    await act(() => layouts().toggleLayoutFocus());
    expect(layouts().focusedLayoutIds.has(id)).toBe(false);
    expect(again.windows()).toEqual(["graph", "inspector"]);
  });
});

describe("Showing a window by name", () => {
  it("opens a closed window where it was, and brings an open one to the front", async () => {
    const { dock, layouts } = await mountSceneDock();
    act(() => layouts().toggleDockWindow("scene-outliner"));
    expect(dock().getPanel("scene-outliner")).toBeUndefined();
    act(() => layouts().activateDockPanel("scene-outliner"));
    expect(dock().getPanel("scene-outliner")).toBeTruthy();
    expect(dock().activePanel?.id).toBe("scene-outliner");
    act(() => layouts().activateDockPanel("viewport"));
    expect(dock().activePanel?.id).toBe("viewport");
    // Not a window of this document: nothing opens.
    act(() => layouts().activateDockPanel("data-tree-values"));
    expect(dock().panels).toHaveLength(3);
  });
});

describe("Saving a dock layout", () => {
  const stored = { grid: { root: { type: "branch", data: [] }, width: 1200, height: 800, orientation: "HORIZONTAL" }, panels: {} };

  it("saves a dock laid out at a real size", async () => {
    const { documentService, id, layouts, dock } = await mountSceneDock();
    documentService.setLayout(id, { sceneMode: "design", design: stored });
    act(() => layouts().captureLayoutForId(id));
    expect(documentService.getDocument(id)?.layout?.design).toEqual(dock().toJSON());
  });

  it("keeps the saved layout of a dock laid out at 0 × 0, whose windows sit at their minimum sizes", async () => {
    const { documentService, id, layouts } = await mountSceneDock([0, 0]);
    documentService.setLayout(id, { sceneMode: "design", design: stored });
    act(() => layouts().captureLayoutForId(id));
    expect(documentService.getDocument(id)?.layout?.design).toEqual(stored);
  });
});

describe("Reset Layout", () => {
  /** A Scene layout a tester saved after showing the Outliner again: a column of its own, the Inspector 97 px wide. */
  const squeezed = {
    grid: {
      root: {
        type: "branch",
        data: [
          { type: "leaf", data: { views: ["scene-assets"], activeView: "scene-assets", id: "9" }, size: 243 },
          {
            type: "branch",
            data: [
              {
                type: "branch",
                data: [
                  { type: "leaf", data: { views: ["scene-outliner"], activeView: "scene-outliner", id: "21" }, size: 237.66666666666669 },
                  { type: "leaf", data: { views: ["viewport"], activeView: "viewport", id: "1" }, size: 970.0000000000001 },
                  { type: "leaf", data: { views: ["scene-details"], activeView: "scene-details", id: "10" }, size: 97.33333333333333 },
                ],
                size: 489,
              },
              { type: "leaf", data: { views: ["output-log", "compiler-results"], activeView: "compiler-results", id: "5" }, size: 153 },
            ],
            size: 1313,
          },
        ],
        size: 646,
      },
      width: 1560,
      height: 646,
      orientation: "HORIZONTAL",
    },
    panels: Object.fromEntries(
      ["scene-assets", "viewport", "scene-details", "output-log", "compiler-results", "scene-outliner"].map((id) => [id, { id, contentComponent: id, title: id }]),
    ),
  };

  type Shape = { type: string; size: number; views?: string[]; data?: Shape[] };
  /** A grid's splits, windows and sizes, without the group ids Dockview numbers as it goes. */
  function shape(node: { type: string; size: number; data: unknown }): Shape {
    return node.type === "leaf"
      ? { type: "leaf", size: Math.round(node.size), views: (node.data as { views: string[] }).views }
      : { type: "branch", size: Math.round(node.size), data: (node.data as Array<{ type: string; size: number; data: unknown }>).map(shape) };
  }

  /** The grid a new Scene document gets at `width` × `height`. */
  function defaultSceneGrid(width: number, height: number): Shape {
    const host = document.createElement("div");
    document.body.append(host);
    const api = createDockview(host, { createComponent: () => ({ element: document.createElement("div"), init() {} }) });
    try {
      api.layout(width, height);
      createDefaultLayoutForKind(api, "scene", { sceneMode: "design" });
      return shape(api.toJSON().grid.root as never);
    } finally {
      api.dispose();
      host.remove();
    }
  }

  it("lays the active Scene's dock out as a new Scene's, keeping the Viewport mounted, and forgets where its hidden windows were", async () => {
    const { dock, layouts, documentService, id, lifecycle } = await mountSceneDock([1560, 646]);
    act(() => dock().fromJSON(squeezed as never, { reuseExistingPanels: true }));
    const viewportPanel = dock().getPanel("viewport");
    documentService.setPanelPlacement(id, "design:breakpoints", { referencePanelId: "scene-outliner", direction: "left" });
    documentService.setPanelPlacement(id, "landscape:landscape-outliner", { referencePanelId: "viewport", direction: "left" });
    lifecycle.length = 0;

    act(() => layouts().resetDockLayout());

    expect(shape(dock().toJSON().grid.root as never)).toEqual(defaultSceneGrid(1560, 646));
    expect(dock().getPanel("viewport")).toBe(viewportPanel);
    expect(lifecycle).not.toContain("unmount viewport");
    expect(Object.keys(documentService.getPanelPlacements(id))).not.toContain("design:breakpoints");
    expect(documentService.getPanelPlacements(id)["landscape:landscape-outliner"]).toEqual({ referencePanelId: "viewport", direction: "left" });
  });

  it("leaves another open document's dock as it is", async () => {
    const { dock, layouts, documentService, id } = await mountSceneDock([1560, 646]);
    // One Scene is open at a time: the other document is a Class.
    const otherId = await documentService.openDocument(project, { kind: "graph", path: "assets/Hero.class.hasset", label: "Hero" });
    const host = document.createElement("div");
    document.body.append(host);
    const other = createDockview(host, { createComponent: () => ({ element: document.createElement("div"), init() {} }) });
    other.layout(1560, 646);
    other.fromJSON(squeezed as never);
    act(() => layouts().registerDockviewApi(otherId, other));
    const before = JSON.stringify(other.toJSON());
    // The first document is active again; its dock resets, the other's keeps the squeezed layout.
    documentService.setActiveDocument(id);
    act(() => layouts().resetDockLayout());
    expect(JSON.parse(JSON.stringify(other.toJSON()))).toEqual(JSON.parse(before));
    expect(shape(dock().toJSON().grid.root as never)).toEqual(defaultSceneGrid(1560, 646));
    other.dispose();
    host.remove();
  });
});
