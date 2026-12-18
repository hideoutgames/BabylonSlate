import { describe, expect, it } from "vitest";
import {
  isDockviewDocumentKind,
  listDockWindows,
  primaryDockPanel,
  resolveDockInitialWidth,
} from "./window-catalog";
import { canFocusLayout } from "./layout-ops";

describe("resolveDockInitialWidth", () => {
  it("converts a width ratio against the DockView host", () => {
    expect(
      resolveDockInitialWidth(
        {
          referencePanelId: "sprite-animation-preview",
          direction: "right",
          initialWidthRatio: 0.75,
        },
        800,
      ),
    ).toBe(600);
  });

  it("keeps pixel widths when no ratio is set", () => {
    expect(
      resolveDockInitialWidth(
        {
          referencePanelId: "sprite-preview",
          direction: "right",
          initialWidth: 280,
        },
        800,
      ),
    ).toBe(280);
  });

  it("omits a ratio width when the host is unmeasured", () => {
    expect(
      resolveDockInitialWidth(
        {
          referencePanelId: "sprite-animation-preview",
          direction: "right",
          initialWidthRatio: 0.75,
        },
        0,
      ),
    ).toBeUndefined();
  });
});

describe("listDockWindows", () => {
  it("omits Prefab and Components for non-Actor class documents", () => {
    const windows = listDockWindows("graph", { actorPrefab: false });
    expect(windows.map((entry) => entry.id)).toEqual([
      "graph",
      "my-class",
      "inspector",
      "compiler-results",
      "breakpoints",
      "watches",
    ]);
    const classPanel = windows.find((entry) => entry.id === "my-class");
    expect(classPanel?.defaultPosition).toEqual({
      referencePanelId: "graph",
      direction: "left",
      initialWidth: 260,
    });
  });

  it("opens Prefab assets with only Prefab, Components and Inspector", () => {
    const windows = listDockWindows("prefab");
    expect(windows.map((entry) => [entry.id, entry.title])).toEqual([
      ["prefab-viewport", "Prefab"],
      ["actor-prefab", "Components"],
      ["inspector", "Inspector"],
    ]);
    expect(primaryDockPanel("prefab")).toBe("prefab-viewport");
  });

  it("docks Assets below the Outliner in Scene and Scene Layer Design mode only", () => {
    for (const kind of ["scene", "scene-layer"] as const) {
      const assets = listDockWindows(kind, { sceneMode: "design" }).find((entry) => entry.id === "scene-assets");
      expect(assets).toMatchObject({
        component: "scene-assets",
        title: "Assets",
        defaultPosition: { referencePanelId: "scene-outliner", direction: "below" },
      });
      for (const sceneMode of ["script", "timeline"] as const) {
        expect(listDockWindows(kind, { sceneMode }).map((entry) => entry.id)).not.toContain("scene-assets");
      }
    }
    for (const sceneMode of ["landscape", "foliage"] as const) {
      expect(listDockWindows("scene", { sceneMode }).map((entry) => entry.id)).not.toContain("scene-assets");
    }
  });

  it("opens a Tileset on its Preview with Autotiles as a tab beside it and the Inspector on the right", () => {
    const windows = listDockWindows("tileset");
    expect(windows.map((entry) => [entry.id, entry.component, entry.title])).toEqual([
      ["tileset-preview", "tileset-preview", "Preview"],
      ["tileset-autotiles", "tileset-autotiles", "Autotiles"],
      ["tileset-details", "tileset-details", "Inspector"],
    ]);
    expect(windows.find((entry) => entry.id === "tileset-autotiles")).toMatchObject({
      defaultPosition: { referencePanelId: "tileset-preview", direction: "within" },
    });
    expect(windows.every((entry) => entry.openByDefault !== false)).toBe(true);
    expect(primaryDockPanel("tileset")).toBe("tileset-preview");
  });

  it("opens a Camera Shake on its Preview with the Inspector beside it", () => {
    const windows = listDockWindows("camera-shake");
    expect(windows.map((entry) => [entry.id, entry.component, entry.title])).toEqual([
      ["camera-shake-preview", "camera-shake-preview", "Preview"],
      ["camera-shake-details", "camera-shake-details", "Inspector"],
    ]);
    expect(windows[1]).toMatchObject({ defaultPosition: { referencePanelId: "camera-shake-preview", direction: "right" } });
    expect(primaryDockPanel("camera-shake")).toBe("camera-shake-preview");
  });

  // A Code tab is its code editor: no windows, so no Windows menu entries, Focus or saved dock layout.
  it("gives a Code asset no DockView windows", () => {
    expect(isDockviewDocumentKind("code")).toBe(false);
    expect(canFocusLayout("code")).toBe(false);
  });

  it("opens a Global Event on its read-only Graph with the Inspector beside it", () => {
    const windows = listDockWindows("global-event");
    expect(windows.map((entry) => [entry.id, entry.component, entry.title])).toEqual([
      ["global-event-graph", "global-event-graph", "Graph"],
      ["global-event-details", "global-event-details", "Inspector"],
    ]);
    expect(windows[1]).toMatchObject({ defaultPosition: { referencePanelId: "global-event-graph", direction: "right", initialWidth: 320 } });
    expect(primaryDockPanel("global-event")).toBe("global-event-graph");
    expect(isDockviewDocumentKind("global-event")).toBe(true);
  });

  it("opens a Blend Space on its Grid, with Animations on the left and Preview above the Inspector on the right", () => {
    const windows = listDockWindows("blend-space");
    expect(windows.map((entry) => [entry.id, entry.title])).toEqual([
      ["blend-space-grid", "Grid"],
      ["blend-space-animations", "Animations"],
      ["blend-space-details", "Inspector"],
      ["blend-space-preview", "Preview"],
    ]);
    expect(windows[1]).toMatchObject({ defaultPosition: { referencePanelId: "blend-space-grid", direction: "left" } });
    expect(windows[2]).toMatchObject({ defaultPosition: { referencePanelId: "blend-space-grid", direction: "right" } });
    expect(windows[3]).toMatchObject({ defaultPosition: { referencePanelId: "blend-space-details", direction: "above" } });
    expect(primaryDockPanel("blend-space")).toBe("blend-space-grid");
    // A Sprite Blend Space opens in the same windows.
    expect(listDockWindows("sprite-blend-space").map((entry) => entry.id)).toEqual(windows.map((entry) => entry.id));
    expect(primaryDockPanel("sprite-blend-space")).toBe("blend-space-grid");
  });

  // Locks lives only in the pinned Source Control document; no asset document lists it, whatever its options.
  it("lists Locks in no asset document", () => {
    const kinds = [
      "scene", "scene-layer", "graph", "prefab", "enum", "structure", "data-definition", "data-tree", "float-curve",
      "global-parameter-collection", "timeline", "timeline-clip-2d", "script-interface", "global-event", "sprite", "sprite-animation",
      "tileset", "tilemap", "material", "material-function", "material-instance", "plugin-settings", "anim-graph-3d",
      "anim-graph-2d", "blend-space", "behaviour-tree", "audio", "save-game", "input-action", "audio-mixer",
      "audio-channel", "sound-attenuation", "camera-shake", "particle-emitter", "particle-graph", "particle-system",
      "water", "render-target", "model", "skeleton", "animation", "skybox-creator", "trace", "texture", "font",
      "blackboard", "extension-asset", "extension-graph",
    ] as const;
    for (const kind of kinds) {
      for (const options of [{}, { actorPrefab: false }, { sceneMode: "script" as const }, { sceneMode: "timeline" as const }]) {
        expect(listDockWindows(kind, options).filter((entry) => entry.component === "locks")).toEqual([]);
      }
    }
  });

  it("holds only the Locks window in the pinned Source Control document in Manual mode", () => {
    expect(isDockviewDocumentKind("source-control")).toBe(true);
    expect(listDockWindows("source-control")).toEqual([{ id: "locks", component: "locks", title: "Locks" }]);
    expect(primaryDockPanel("source-control")).toBe("locks");
  });

  it("opens Integrated mode's Source Control document on Changes, with History and Locks tabbed beside it and Actors and Diff to its right", () => {
    const options = { sourceControlIntegrated: true };
    expect(listDockWindows("source-control", options).map((entry) => [entry.id, entry.title, entry.defaultPosition?.referencePanelId ?? null, entry.defaultPosition?.direction ?? null])).toEqual([
      ["changes", "Changes", null, null],
      ["history", "History", "changes", "within"],
      ["locks", "Locks", "changes", "within"],
      ["diff-actors", "Actors", "changes", "right"],
      ["diff", "Diff", "diff-actors", "right"],
    ]);
    expect(primaryDockPanel("source-control", options)).toBe("changes");
  });
});

describe("material dock catalog", () => {
  it("swaps Preview for Interface on a Material Function", () => {
    const ids = listDockWindows("material-function").map((entry) => entry.id);
    expect(ids).toContain("material-function-interface");
    expect(ids).not.toContain("material-preview");
  });

  it("focuses the graph as the primary panel for both material kinds", () => {
    expect(primaryDockPanel("material")).toBe("material-graph");
    expect(primaryDockPanel("material-function")).toBe(
      "material-function-graph",
    );
  });

  it("opens a Material Instance on its Preview with the Inspector beside it and Compiler Results below", () => {
    expect(listDockWindows("material-instance").map((entry) => entry.title)).toEqual(["Preview", "Inspector", "Compiler Results"]);
    expect(primaryDockPanel("material-instance")).toBe("material-instance-preview");
  });

  it("opens a Timeline Asset in DockView on its Timeline Clips with Events beside it", () => {
    expect(isDockviewDocumentKind("timeline")).toBe(true);
    expect(listDockWindows("timeline").map((entry) => [entry.id, entry.title])).toEqual([
      ["timeline-asset-clips", "Timeline Clips"],
      ["timeline-asset-events", "Events"],
    ]);
    expect(primaryDockPanel("timeline")).toBe("timeline-asset-clips");
    for (const kind of ["timeline-clip-2d", "timeline-clip-3d"] as const) {
      expect(isDockviewDocumentKind(kind)).toBe(true);
      expect(listDockWindows(kind).map((entry) => [entry.id, entry.title])).toEqual([
        ["timeline-clip-viewport", "Viewport"],
        ["timeline-clip-inspector", "Inspector"],
        ["timeline-clip-proxies", "Proxies"],
        ["timeline-clip-timeline", "Timeline"],
        ["compiler-results", "Compiler Results"],
      ]);
      // Compiler Results opens from the Windows menu.
      expect(listDockWindows(kind).filter((entry) => entry.openByDefault !== false).map((entry) => entry.id)).not.toContain("compiler-results");
      expect(primaryDockPanel(kind)).toBe("timeline-clip-viewport");
    }
  });

  it("opens every curve asset on its Curve Editor with the Inspector beside it", () => {
    for (const kind of ["float-curve", "vector-curve", "color-curve"] as const) {
      expect(listDockWindows(kind).map((entry) => entry.title)).toEqual(["Curve Editor", "Inspector"]);
    }
  });

  it("opens a Blackboard in DockView on its Keys with the Inspector beside it", () => {
    expect(isDockviewDocumentKind("blackboard")).toBe(true);
    expect(listDockWindows("blackboard").map((entry) => entry.title)).toEqual(["Keys", "Inspector"]);
    expect(primaryDockPanel("blackboard")).toBe("blackboard-keys");
  });

  it("opens a Font in DockView on its Preview with the Inspector beside it", () => {
    expect(isDockviewDocumentKind("font")).toBe(true);
    expect(listDockWindows("font").map((entry) => entry.title)).toEqual(["Preview", "Inspector"]);
    expect(primaryDockPanel("font")).toBe("font-preview");
  });

  it("opens an extension asset in DockView on its Inspector alone", () => {
    expect(isDockviewDocumentKind("extension-asset")).toBe(true);
    expect(listDockWindows("extension-asset").map((entry) => entry.id)).toEqual(["extension-asset-details"]);
    expect(primaryDockPanel("extension-asset")).toBe("extension-asset-details");
  });

  it("opens an extension graph in DockView with its Graph primary, Inspector and Compiler Results", () => {
    expect(isDockviewDocumentKind("extension-graph")).toBe(true);
    expect(listDockWindows("extension-graph").map((entry) => [entry.id, entry.title])).toEqual([
      ["extension-graph-canvas", "Graph"],
      ["extension-graph-details", "Inspector"],
      ["extension-graph-compiler-results", "Compiler Results"],
    ]);
    expect(primaryDockPanel("extension-graph")).toBe("extension-graph-canvas");
  });

});


describe("animation graph and behaviour tree dock catalogs", () => {
  it("puts the Animation Object canvas in a window tabbed beside the Graph", () => {
    expect(listDockWindows("anim-graph-3d").map((entry) => entry.id)).toEqual([
      "anim-graph-graph",
      "anim-object-graph",
      "anim-graph-variables",
      "anim-graph-details",
      "anim-graph-compiler-results",
      "anim-graph-preview",
      "anim-graph-preview-values",
    ]);
    expect(listDockWindows("anim-graph-3d").find((entry) => entry.id === "anim-object-graph")).toMatchObject({
      title: "Animation Object",
      defaultPosition: { referencePanelId: "anim-graph-graph", direction: "within" },
    });
  });

  it("anchors Animation Graph side docks to the graph, the Preview above the Inspector and Preview Values under Variables, in both graph types", () => {
    const sideColumns: Record<string, string> = {
      "anim-graph-preview": "anim-graph-details",
      "anim-graph-preview-values": "anim-graph-variables",
    };
    for (const kind of ["anim-graph-3d", "anim-graph-2d"] as const) {
      for (const entry of listDockWindows(kind)) {
        if (!entry.defaultPosition) continue;
        expect(entry.defaultPosition.referencePanelId).toBe(sideColumns[entry.id] ?? "anim-graph-graph");
      }
      expect(listDockWindows(kind).find((entry) => entry.id === "anim-graph-preview")).toMatchObject({
        title: "Preview",
        defaultPosition: { direction: "above" },
      });
      expect(listDockWindows(kind).find((entry) => entry.id === "anim-graph-preview-values")).toMatchObject({
        title: "Preview Values",
        defaultPosition: { direction: "below" },
      });
    }
  });

  it("focuses the graph as the primary panel", () => {
    expect(primaryDockPanel("anim-graph-3d")).toBe("anim-graph-graph");
    expect(primaryDockPanel("behaviour-tree")).toBe("behaviour-tree-graph");
  });
});

