import { describe, expect, it, vi } from "vitest";
import type { SessionReportEntry } from "@haptic/runtime";
import type { Diagnostic } from "@haptic/scripting";
import type { SessionReportAsset } from "../lib/session-report-locations";
import {
  navigateToSessionReportEntry,
  sessionReportNavigation,
  type SessionReportNavigationHost,
} from "./diagnostic-navigation";

const ASSETS: SessionReportAsset[] = [
  { guid: "hero-guid", path: "assets/Hero.class.hasset", name: "Hero", type: "Class" },
  { guid: "patrol-guid", path: "assets/Patrol.bt.hasset", name: "Patrol", type: "BehaviourTree" },
  { guid: "locomotion-guid", path: "assets/Locomotion.animgraph.hasset", name: "Locomotion", type: "AnimationGraph3D" },
  { guid: "arena-guid", path: "assets/Arena.scene.hasset", name: "Arena", type: "Scene" },
  { guid: "hud-guid", path: "assets/Hud.scenelayer.hasset", name: "Hud", type: "SceneLayer" },
  { guid: "rock-guid", path: "assets/Rock.model.hasset", name: "Rock", type: "Model" },
  { guid: "legacy-guid", path: "assets/Legacy.hasset", name: "Legacy", type: "RetiredPreset" },
];

/** Class scripts report their path, trees and physics their guid. */
function findAsset(ref: string): SessionReportAsset | undefined {
  return ASSETS.find((asset) => asset.guid === ref || asset.path === ref);
}

function entry(overrides: Partial<SessionReportEntry>): SessionReportEntry {
  return {
    code: "runtime.uncaught",
    message: "Boom",
    severity: "error",
    frameId: 1,
    count: 1,
    firstFrameId: 1,
    lastFrameId: 1,
    ...overrides,
  };
}

describe("sessionReportNavigation", () => {
  it("opens the behaviour tree asset and focuses btNodeId", () => {
    const nav = sessionReportNavigation(
      { assetGuid: "patrol-guid", btNodeId: "wait", nodeId: "throw-node" },
      findAsset,
    );
    expect(nav.focusedNodeId).toBe("wait");
    expect(nav.document).toEqual({
      kind: "behaviour-tree",
      path: "assets/Patrol.bt.hasset",
      label: "Patrol",
    });
  });

  it("opens the class asset and passes bodyLine for CodeMirror focus", () => {
    const nav = sessionReportNavigation(
      { nodeId: "js", bodyLine: 3, assetGuid: "hero-guid" },
      findAsset,
    );
    expect(nav.focusedNodeId).toBe("js");
    expect(nav.bodyLine).toBe(3);
    expect(nav.document).toEqual({
      kind: "graph",
      path: "assets/Hero.class.hasset",
      label: "Hero",
    });
  });

  // Every source the runtime can name for an entry opens its owning document.
  it.each([
    ["a Class event graph node, reported by path", { assetGuid: "assets/Hero.class.hasset", nodeId: "print" }, "graph"],
    ["a Class function graph node, reported by path", { assetGuid: "assets/Hero.class.hasset", nodeId: "fn-node", graphId: "jump" }, "graph"],
    ["an Execute Script body line", { assetGuid: "assets/Hero.class.hasset", nodeId: "js", bodyLine: 4 }, "graph"],
    ["a Class node in an exported build, reported by guid", { assetGuid: "hero-guid", nodeId: "print" }, "graph"],
    ["a Behaviour Tree node", { assetGuid: "patrol-guid", btNodeId: "task" }, "behaviour-tree"],
    ["an Animation Graph object", { assetGuid: "assets/Locomotion.animgraph.hasset", nodeId: "n", graphId: "animation-object" }, "anim-graph-3d"],
    ["a Scene that failed to load", { assetGuid: "arena-guid", code: "scene.loading.failed" }, "scene"],
    ["a Scene Layer with physics off", { assetGuid: "hud-guid", code: "physics.scene_layer_physics_disabled", severity: "warning" }, "scene-layer"],
    ["a Model without a collision mesh", { assetGuid: "rock-guid", code: "physics.complex_collision_unavailable", severity: "warning" }, "model"],
  ] as const)("opens %s", (_name, fields, kind) => {
    const nav = sessionReportNavigation(entry(fields), findAsset);
    expect(nav.document?.kind).toBe(kind);
    expect(nav.unavailable).toBeUndefined();
  });

  it.each([
    ["names no asset", entry({ code: "bt.missing_tree" })],
    ["names an asset the project no longer has", entry({ assetGuid: "deleted-guid" })],
    ["names an asset type with no editor", entry({ assetGuid: "legacy-guid" })],
  ])("has no source when the entry %s", (_name, noSource) => {
    const nav = sessionReportNavigation(noSource, findAsset);
    expect(nav.document).toBeUndefined();
    expect(nav.unavailable).toBeTruthy();
  });

  it("names an asset with no editor by its name and its type's display name", () => {
    expect(sessionReportNavigation(entry({ assetGuid: "legacy-guid" }), findAsset).unavailable)
      .toBe("Legacy is a Retired Preset asset, which has no editor to open.");
  });

  it("has no source when resolving the asset throws", () => {
    const nav = sessionReportNavigation(entry({ assetGuid: "hero-guid" }), () => {
      throw new Error("registry closed");
    });
    expect(nav.document).toBeUndefined();
  });
});

function fakeHost(overrides: Partial<SessionReportNavigationHost> = {}) {
  const open = new Set<string>();
  let focus: Diagnostic | null = null;
  const calls: string[] = [];
  const focusedNodes: Array<string | null> = [];
  const host: SessionReportNavigationHost = {
    openCount: { current: 0 },
    findAsset,
    currentFocus: () => focus,
    setFocusDiagnostic: (next, scope) => {
      focus = next;
      calls.push(next ? `focus ${next.nodeId} in ${scope}` : "clear focus");
    },
    setFocusedNodeId: (id) => { focusedNodes.push(id); },
    openDocument: async (ref) => {
      calls.push(`open ${ref.kind}:${ref.path}`);
      open.add(`${ref.kind}:${ref.path}`);
    },
    isDocumentOpen: (id) => open.has(id),
    setActiveDocument: (id) => { calls.push(`activate ${id}`); },
    setSceneMode: (id, mode) => { calls.push(`scene mode ${id} ${mode}`); },
    requestDocumentFocus: (id) => { calls.push(`keyboard ${id}`); },
    log: (line) => { calls.push(`log ${line}`); },
    ...overrides,
  };
  return { host, calls, focusedNodes, open };
}

describe("navigateToSessionReportEntry", () => {
  it("opens the source, focuses the node and moves the keyboard into the document", async () => {
    const { host, calls, focusedNodes } = fakeHost();
    const result = await navigateToSessionReportEntry(
      entry({ assetGuid: "assets/Hero.class.hasset", nodeId: "print" }),
      host,
    );
    expect(result).toEqual({ opened: true });
    expect(focusedNodes).toEqual(["print"]);
    // The focus is set for the destination before the tab exists, so it survives the switch.
    expect(calls.slice(0, 5)).toEqual([
      "focus print in graph:assets/Hero.class.hasset",
      "open graph:assets/Hero.class.hasset",
      "activate graph:assets/Hero.class.hasset",
      "keyboard graph:assets/Hero.class.hasset",
      "log Navigate to node print",
    ]);
  });

  it("focuses a runtime error's line and column, where the Code tab puts the caret", async () => {
    const { host } = fakeHost();
    let focus: Diagnostic | null = null;
    host.setFocusDiagnostic = (next) => { focus = next; };
    await navigateToSessionReportEntry(entry({ assetGuid: "assets/Hero.class.hasset", nodeId: "source", bodyLine: 4, bodyColumn: 37 }), host);
    expect(focus).toMatchObject({ bodyLine: 4, bodyColumn: 37 });
  });

  it("opens the Class a destroyed-object access came from and focuses the node that made it", async () => {
    const { host, calls, focusedNodes } = fakeHost();
    const result = await navigateToSessionReportEntry(entry({
      code: "runtime.destroyedAccess", message: 'Tried to read "Health" of a destroyed Enemy, so nothing happened. Check the object with Is Valid before using it.',
      assetGuid: "hero-guid", graphId: "event-graph", nodeId: "read-health",
    }), host);
    expect(result).toEqual({ opened: true });
    expect(focusedNodes).toEqual(["read-health"]);
    expect(calls).toContain("open graph:assets/Hero.class.hasset");
  });

  it("says why when the document cannot be opened, and leaves nothing focused", async () => {
    const { host, calls } = fakeHost({
      openDocument: async () => {
        throw new Error("Read-only during Simulation Play");
      },
    });
    const result = await navigateToSessionReportEntry(
      entry({ assetGuid: "arena-guid", code: "scene.loading.failed" }),
      host,
    );
    expect(result).toEqual({
      opened: false,
      message: "Could not open Arena: Read-only during Simulation Play",
    });
    expect(calls).toContain("clear focus");
    expect(calls.some((call) => call.startsWith("activate") || call.startsWith("keyboard"))).toBe(false);
  });

  it("says so when the open ended without a document, as when a Scene prompt is cancelled", async () => {
    const { host } = fakeHost({ openDocument: async () => undefined });
    expect(
      await navigateToSessionReportEntry(entry({ assetGuid: "arena-guid" }), host),
    ).toEqual({ opened: false, message: "Arena was not opened." });
  });

  it("leaves the focus, the tab and the log to the last of several nodes that failed in one tick", async () => {
    const { host, calls } = fakeHost();
    // Opening a Scene Layer cancels the open before it, which then ends without its document.
    const opens: Array<() => void> = [];
    const { openDocument } = host;
    host.openDocument = (ref) => new Promise<void>((resolve) => {
      const cancelled = opens.length < 2;
      opens.push(() => resolve(cancelled ? undefined : openDocument(ref)));
    });
    const nodes = ["score", "title", "timer"];
    const results: Array<ReturnType<typeof navigateToSessionReportEntry>> = [];
    for (const nodeId of nodes) {
      results.push(navigateToSessionReportEntry(entry({ assetGuid: "hud-guid", nodeId }), host));
      await vi.waitFor(() => expect(opens).toHaveLength(results.length));
    }
    for (const [index, finish] of opens.entries()) {
      finish();
      expect((await results[index]!).opened).toBe(index === 2);
    }
    expect(host.currentFocus()?.nodeId).toBe("timer");
    expect(calls.filter((call) => call.startsWith("log") || call === "clear focus")).toEqual(["log Navigate to node timer"]);
    // Also when the first of them is the node focused already, which it focuses again a task later.
    host.openDocument = openDocument;
    calls.length = 0;
    const again = navigateToSessionReportEntry(entry({ assetGuid: "hud-guid", nodeId: "timer" }), host);
    await navigateToSessionReportEntry(entry({ assetGuid: "hero-guid", nodeId: "print" }), host);
    expect((await again).opened).toBe(false);
    expect(host.currentFocus()?.nodeId).toBe("print");
    expect(calls.filter((call) => call.startsWith("open"))).toEqual(["open graph:assets/Hero.class.hasset"]);
    // A tab that opened late leaves the newer one in front too, and an entry without a source takes nothing over.
    const late = fakeHost();
    let finishClass = () => {};
    const openNow = late.host.openDocument;
    late.host.openDocument = async (ref) => {
      if (ref.kind === "graph") await new Promise<void>((resolve) => { finishClass = resolve; });
      await openNow(ref);
    };
    const first = navigateToSessionReportEntry(entry({ assetGuid: "hero-guid", nodeId: "print" }), late.host);
    await navigateToSessionReportEntry(entry({ assetGuid: "patrol-guid", btNodeId: "wait" }), late.host);
    await navigateToSessionReportEntry(entry({}), late.host);
    finishClass();
    await first;
    expect(late.calls.filter((call) => call.startsWith("activate"))).toEqual(["activate behaviour-tree:assets/Patrol.bt.hasset"]);
  });

  it("opens nothing for an entry without a source and says why", async () => {
    const { host, calls, focusedNodes } = fakeHost();
    const result = await navigateToSessionReportEntry(
      entry({ code: "bt.missing_tree", nodeId: "throw-node" }),
      host,
    );
    expect(result.opened).toBe(false);
    expect(calls.some((call) => call.startsWith("open") || call.startsWith("activate"))).toBe(false);
    // The node is still marked as the focused one, for graphs that are showing it.
    expect(focusedNodes).toEqual(["throw-node"]);
  });

  it("frames the node again when the same row is chosen after the view moved", async () => {
    const { host, calls } = fakeHost();
    const target = entry({ assetGuid: "hero-guid", nodeId: "print" });
    await navigateToSessionReportEntry(target, host);
    calls.length = 0;
    await navigateToSessionReportEntry(target, host);
    expect(calls.slice(0, 2)).toEqual([
      "clear focus",
      "focus print in graph:assets/Hero.class.hasset",
    ]);
  });

  it("opens an Animation Graph and focuses the node of its Animation Object or State Machine, whose panel comes forward", async () => {
    for (const graphId of ["animation-object", "state-machine:locomotion"]) {
      const { host, calls } = fakeHost();
      await navigateToSessionReportEntry(entry({ assetGuid: "assets/Locomotion.animgraph.hasset", nodeId: "n", graphId }), host);
      expect(calls).toContain("activate anim-graph-3d:assets/Locomotion.animgraph.hasset");
      expect(calls).toContain("focus n in anim-graph-3d:assets/Locomotion.animgraph.hasset");
    }
  });

  it("shows a Scene's script for one of its nodes or a variable it declares, and leaves an Actor's Scene in its mode", async () => {
    const { host, calls } = fakeHost();
    await navigateToSessionReportEntry(entry({ assetGuid: "arena-guid", nodeId: "spawn" }), host);
    expect(calls).toContain("scene mode scene:assets/Arena.scene.hasset script");
    const declared = fakeHost();
    await navigateToSessionReportEntry({ ...entry({ assetGuid: "arena-guid" }), memberId: "stats" }, declared.host);
    expect(declared.calls).toContain("scene mode scene:assets/Arena.scene.hasset script");
    const actor = fakeHost();
    await navigateToSessionReportEntry({ ...entry({ assetGuid: "arena-guid" }), actorId: "guard", componentId: "rich" }, actor.host);
    expect(actor.calls.some((call) => call.startsWith("scene mode"))).toBe(false);
    // The opened Scene selects the Actor a Play preparation row names.
    expect(actor.host.currentFocus()).toMatchObject({ actorId: "guard", componentId: "rich", nodeId: undefined });
  });
});
