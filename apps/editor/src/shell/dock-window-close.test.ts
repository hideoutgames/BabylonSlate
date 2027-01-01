import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDockview, themeAbyss, type DockviewApi } from "dockview-react";
import { DOCK_WINDOW_MINIMUM_WIDTH, keepDockWindowMinimums } from "./dock-grid-placement";
import { toggleDockWindow } from "./dock-window-ops";
import { drawerCollapsed, openDrawer, useResultsDrawer } from "./results-drawer";
import { listDockWindows, type DockWindowDefinition } from "./window-catalog";

// Closing a docked window gives its space to the window that shared its sash; every other window keeps its size.
// The patched dockview-core (`patches/dockview-core@8.11.1.patch`) does this for every close path, since all of them
// remove the empty group through dockview.

type Node =
  | { type: "leaf"; id: string; size: number }
  | { type: "branch"; size: number; children: Node[] };

const leaf = (id: string, size: number): Node => ({ type: "leaf", id, size });

/**
 * One row, 1200×600: L | M1 over M2 | C | N1 over N2 over N3 | R.
 * Widths 150, 300, 250, 250, 250; M heights 250, 350; N heights 100, 150, 350.
 */
const layout: Node = {
  type: "branch",
  size: 600,
  children: [
    leaf("L", 150),
    { type: "branch", size: 300, children: [leaf("M1", 250), leaf("M2", 350)] },
    leaf("C", 250),
    { type: "branch", size: 250, children: [leaf("N1", 100), leaf("N2", 150), leaf("N3", 350)] },
    leaf("R", 250),
  ],
};

function serialize(node: Node): unknown {
  if (node.type === "leaf") {
    return { type: "leaf", size: node.size, data: { id: `group-${node.id}`, views: [node.id], activeView: node.id } };
  }
  return { type: "branch", size: node.size, data: node.children.map(serialize) };
}

function leafIds(node: Node): string[] {
  return node.type === "leaf" ? [node.id] : node.children.flatMap(leafIds);
}

let disposeDock: (() => void) | undefined;
afterEach(() => disposeDock?.());

function mountDock(): DockviewApi {
  const host = document.createElement("div");
  document.body.append(host);
  const api = createDockview(host, {
    createComponent: () => ({ element: document.createElement("div"), init() {} }),
  });
  disposeDock = () => {
    api.dispose();
    host.remove();
  };
  api.layout(1200, 600);
  api.fromJSON({
    grid: { root: serialize(layout), width: 1200, height: 600, orientation: "HORIZONTAL" },
    panels: Object.fromEntries(leafIds(layout).map((id) => [id, { id, contentComponent: "window", title: id }])),
  } as never);
  return api;
}

/** Each open window's group size as `width×height`. */
function sizes(api: DockviewApi): Record<string, string> {
  const result: Record<string, string> = {};
  for (const panel of api.panels) result[panel.id] = `${panel.group.api.width}×${panel.group.api.height}`;
  return result;
}

const initial = {
  L: "150×600",
  M1: "300×250",
  M2: "300×350",
  C: "250×600",
  N1: "250×100",
  N2: "250×150",
  N3: "250×350",
  R: "250×600",
};

describe("closing a docked window", () => {
  it("loads the layout with the sizes the tests start from", () => {
    expect(sizes(mountDock())).toEqual(initial);
  });

  it("gives the last column's width to the column before it", () => {
    const api = mountDock();
    api.getPanel("R")!.api.close();
    expect(sizes(api)).toEqual({ ...initial, N1: "500×100", N2: "500×150", N3: "500×350", R: undefined });
  });

  it("gives the first column's width to the column after it", () => {
    const api = mountDock();
    api.getPanel("L")!.api.close();
    expect(sizes(api)).toEqual({ ...initial, L: undefined, M1: "450×250", M2: "450×350" });
  });

  it("gives a middle column's width to the column before it", () => {
    const api = mountDock();
    api.getPanel("C")!.api.close();
    expect(sizes(api)).toEqual({ ...initial, C: undefined, M1: "550×250", M2: "550×350" });
  });

  it("passes width the neighbour cannot take to the next nearest column", () => {
    const api = mountDock();
    for (const id of ["M1", "M2"]) api.getPanel(id)!.group.api.setConstraints({ maximumWidth: 350 });
    api.getPanel("C")!.api.close();
    expect(sizes(api)).toEqual({
      ...initial, C: undefined, M1: "350×250", M2: "350×350", N1: "450×100", N2: "450×150", N3: "450×350",
    });
  });

  it("gives a stacked window's height to the window above it", () => {
    const api = mountDock();
    api.getPanel("N2")!.api.close();
    expect(sizes(api)).toEqual({ ...initial, N1: "250×250", N2: undefined });
  });

  it("gives the top stacked window's height to the window below it", () => {
    const api = mountDock();
    api.getPanel("N1")!.api.close();
    expect(sizes(api)).toEqual({ ...initial, N1: undefined, N2: "250×250" });
  });

  it("keeps the other column's sizes when a two-window column folds into one", () => {
    const api = mountDock();
    api.getPanel("M2")!.api.close();
    expect(sizes(api)).toEqual({ ...initial, M1: "300×600", M2: undefined });
  });

  it("keeps the untouched windows' sizes when a window moves under another", () => {
    const api = mountDock();
    const target = api.getPanel("C")!.group;
    api.getPanel("R")!.api.moveTo({ group: target, position: "bottom" });
    const after = sizes(api);
    expect(after).toMatchObject({ L: "150×600", M1: "300×250", M2: "300×350", N1: "500×100", N2: "500×150", N3: "500×350" });
    expect(after.C).toBe("250×300");
    expect(after.R).toBe("250×300");
  });
});

// Showing a hidden window again (Windows menu): it returns where it was and takes its space back from the window that
// absorbed it, every other window keeping its size.

/** The default Scene layout at 1200×600: Outliner over Assets | Viewport over Output Log | Inspector. */
const scene: Node = {
  type: "branch",
  size: 600,
  children: [
    { type: "branch", size: 260, children: [leaf("scene-outliner", 280), leaf("scene-assets", 320)] },
    { type: "branch", size: 640, children: [leaf("viewport", 440), leaf("output-log", 160)] },
    leaf("scene-details", 300),
  ],
};

const sceneInitial = {
  "scene-outliner": "260×280",
  "scene-assets": "260×320",
  viewport: "640×440",
  "output-log": "640×160",
  "scene-details": "300×600",
};

/** `gap`: the space between windows, which the editor's desktop docks have. */
function mountLayout(root: Node, extra?: (api: DockviewApi) => void, gap = 0): DockviewApi {
  const host = document.createElement("div");
  document.body.append(host);
  const api = createDockview(host, {
    createComponent: () => ({ element: document.createElement("div"), init() {} }),
    theme: { ...themeAbyss, gap },
  });
  disposeDock = () => {
    api.dispose();
    host.remove();
  };
  extra?.(api);
  api.layout(1200, 600);
  api.fromJSON({
    grid: { root: serialize(root), width: 1200, height: 600, orientation: "HORIZONTAL" },
    panels: Object.fromEntries(leafIds(root).map((id) => [id, { id, contentComponent: id, title: id }])),
  } as never);
  return api;
}

const windowDef = (id: string): DockWindowDefinition =>
  listDockWindows("scene").find((entry) => entry.id === id) ?? { id, component: id, title: id };

/** Hides window `id` from the Windows menu and shows it again with the placement remembered on hiding. */
function hideAndShow(api: DockviewApi, id: string, between?: () => void): void {
  const hidden = toggleDockWindow(api as never, windowDef(id));
  expect(hidden.open).toBe(false);
  between?.();
  toggleDockWindow(api as never, windowDef(id), structuredClone(hidden.placement));
}

/** Each group's windows, top-left first. */
function groupsOf(api: DockviewApi): string[][] {
  return api.groups.map((group) => group.panels.map((panel) => panel.id));
}

describe("showing a hidden docked window again", () => {
  it("returns the Outliner above Assets in its column, every window at its size", () => {
    const api = mountLayout(scene);
    expect(sizes(api)).toEqual(sceneInitial);
    hideAndShow(api, "scene-outliner");
    expect(sizes(api)).toEqual(sceneInitial);
  });

  it.each([
    ["Assets, the bottom of a column", "scene-assets"],
    ["the Output Log, below the Viewport", "output-log"],
    ["the Inspector, beside a split column", "scene-details"],
    ["the Viewport, between two split columns", "viewport"],
  ])("returns %s to where it was", (_name, id) => {
    const api = mountLayout(scene);
    hideAndShow(api, id);
    expect(sizes(api)).toEqual(sceneInitial);
  });

  it("returns a middle column of a row, and a window of a three-high column, to their places", () => {
    for (const id of ["C", "M1", "N2", "R"]) {
      const api = mountDock();
      hideAndShow(api, id);
      expect(sizes(api)).toEqual(initial);
      disposeDock?.();
      disposeDock = undefined;
    }
  });

  it.each(["scene-outliner", "scene-assets", "output-log", "scene-details", "viewport"])("returns %s at its size however often, with a gap between the windows", (id) => {
    const api = mountLayout(scene, undefined, 5), before = sizes(api);
    for (let times = 0; times < 4; times += 1) hideAndShow(api, id);
    expect(sizes(api)).toEqual(before);
  });

  it("returns beside the only window left at its size, with a gap between them", () => {
    const api = mountLayout({ type: "branch", size: 600, children: [leaf("viewport", 900), leaf("scene-details", 300)] }, undefined, 5), before = sizes(api);
    for (let times = 0; times < 4; times += 1) hideAndShow(api, "scene-details");
    expect(sizes(api)).toEqual(before);
  });

  it("returns a tab to its group at its tab position", () => {
    const tabbed: Node = {
      type: "branch",
      size: 600,
      children: [leaf("viewport", 900), leaf("scene-details", 300)],
    };
    const api = mountLayout(tabbed);
    const viewportGroup = api.getPanel("viewport")!.group;
    api.addPanel({ id: "output-log", component: "output-log", position: { referenceGroup: viewportGroup, direction: "within" } });
    api.addPanel({ id: "compiler-results", component: "compiler-results", position: { referenceGroup: viewportGroup, direction: "within" } });
    hideAndShow(api, "output-log");
    expect(groupsOf(api)).toContainEqual(["viewport", "output-log", "compiler-results"]);
  });

  it("returns beside the column's other window when the window it shared a divider with was hidden too", () => {
    const api = mountLayout(scene);
    hideAndShow(api, "scene-outliner", () => {
      toggleDockWindow(api as never, windowDef("scene-assets"));
    });
    // The Outliner returns to the left of the Viewport's column, as a new Scene lays it out; the Inspector keeps its width.
    expect(sizes(api)["scene-details"]).toBe("300×600");
    expect(sizes(api)["scene-outliner"]).toBe("260×600");
  });

  it("shows a window hidden before the project was reopened where it was", () => {
    const api = mountLayout(scene);
    const hidden = toggleDockWindow(api as never, windowDef("scene-outliner"));
    const saved = JSON.parse(JSON.stringify({ layout: api.toJSON(), placement: hidden.placement }));
    disposeDock?.();
    const reopened = mountLayout(scene);
    reopened.fromJSON(saved.layout);
    toggleDockWindow(reopened as never, windowDef("scene-outliner"), saved.placement);
    expect(sizes(reopened)).toEqual(sceneInitial);
  });
});

describe("dock window minimum sizes", () => {
  /** The squeezed Scene layout a tester saved (Inspector 97 px wide), as `layout.json` holds it. */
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
    activeGroup: "1",
  };

  it("widens a window a saved layout squeezed below the minimum when the layout loads", () => {
    const host = document.createElement("div");
    document.body.append(host);
    const api = createDockview(host, { createComponent: () => ({ element: document.createElement("div"), init() {} }) });
    disposeDock = () => {
      api.dispose();
      host.remove();
    };
    keepDockWindowMinimums(api);
    api.layout(1560, 646);
    api.fromJSON(squeezed as never);
    expect(api.getPanel("scene-details")!.group.api.width).toBeGreaterThanOrEqual(DOCK_WINDOW_MINIMUM_WIDTH);
  });

  it("keeps a window at the minimum when a divider is dragged past it", () => {
    const api = mountLayout(scene, (dock) => keepDockWindowMinimums(dock));
    api.getPanel("scene-details")!.group.api.setSize({ width: 40 });
    expect(api.getPanel("scene-details")!.group.api.width).toBe(DOCK_WINDOW_MINIMUM_WIDTH);
  });
});

it("keeps a results window collapsed to its tabs while another window is hidden and shown again", () => {
  // jsdom lays nothing out: a tab strip is 28 px tall, and a group as tall as the dock made it.
  const heights = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (this: HTMLElement) {
    return this.classList.contains("dv-tabs-and-actions-container") ? 28 : Number.parseFloat(this.closest<HTMLElement>(".dv-view")?.style.height ?? "") || 0;
  });
  const api = mountLayout(scene), results = api.getPanel("output-log")!;
  const hook = renderHook(() => useResultsDrawer({ api: results.api, containerApi: api } as never, true));
  try {
    const viewport = () => api.getPanel("viewport")!.api.height;
    expect([drawerCollapsed(results.group), results.api.height, viewport()]).toEqual([true, 28, 572]);
    hideAndShow(api, "scene-outliner");
    expect([drawerCollapsed(results.group), results.api.height, viewport()]).toEqual([true, 28, 572]);
    // Opened by hand, it stays as tall as it was.
    openDrawer(api as never, results.group as never);
    results.group.api.setSize({ height: 200 });
    hideAndShow(api, "scene-details");
    expect([drawerCollapsed(results.group), results.api.height]).toEqual([false, 200]);
  } finally {
    hook.unmount();
    heights.mockRestore();
  }
});
