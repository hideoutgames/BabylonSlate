import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useEffect, useState } from "react";
import type { IDockviewPanelProps } from "dockview-react";
import {
  createExtensionSettings, normalizeExtensionContributions,
  type ExtensionDescriptor, type ExtensionGraphDocument,
} from "@haptic/assets";
import { extensionAssetTypes } from "../lib/extension-asset-types";
import { ValidationProvider, useValidation } from "../context/validation-context";
import { compileOpenGraphs } from "../testing/compile-open-graphs";
import type { ExtensionNodeBodyProps } from "../lib/editor-extension-host";
import { ExtensionGraphEditingProvider, useExtensionGraphEditing } from "../context/extension-graph-editing-context";
import {
  ExtensionGraphCanvasPanel, ExtensionGraphCompilerResultsPanel, ExtensionGraphDetailsPanel,
} from "./extension-graph-panels";

const DOC_ID = "extension-graph:assets/Intro.hasset";
const dialogue: ExtensionDescriptor = {
  extensionGuid: "dialogue", folderName: "dialogue", folderPath: "extensions/dialogue", settingsPath: "extensions/dialogue/extension.json",
  contentPath: "extensions/dialogue/assets", source: "project", readOnly: false,
  settings: { ...createExtensionSettings("Dialogue", "dialogue"), contributes: normalizeExtensionContributions({
    assetTypes: [{
      id: "conversation", title: "Conversation", graph: "dialogue",
      sections: [{ id: "playback", title: "Playback", fields: [{ id: "autoplay", label: "Autoplay", type: "toggle" }] }],
    }],
    graphTypes: [{
      id: "dialogue", displayName: "Dialogue",
      nodes: [
        { id: "start", displayName: "Start", entry: true },
        {
          id: "say", displayName: "Say", call: "say", color: "#2563eb", body: "say", titleField: "speaker",
          fields: [{ id: "speaker", label: "Speaker", type: "text" }, { id: "skippable", label: "Skippable", type: "toggle" }],
        },
        { id: "hear", displayName: "Hear", call: "hear", body: "hear", fields: [{ id: "voice", label: "Voice", type: "asset" }] },
      ],
    }],
  }) },
};
const graph: ExtensionGraphDocument = {
  nodes: [
    { id: "n1", type: "start", position: { x: 0, y: 0 }, fields: {}, inputs: {} },
    { id: "n2", type: "say", position: { x: 300, y: 0 }, fields: { speaker: "Ada", skippable: false }, inputs: {} },
  ],
  edges: [{ id: "e1", sourceNodeId: "n1", sourcePinId: "then", targetNodeId: "n2", targetPinId: "execIn" }],
};

const harness = vi.hoisted(() => ({
  content: {} as Record<string, unknown>,
  applyAssetDocumentChange: vi.fn(async () => true),
  snapshot: { entries: [], commands: [], assetTypes: [] as unknown[], graphTypes: [], uiRevision: 0, diagnostics: [] },
  nodeBody: vi.fn((): unknown => undefined),
  listeners: new Set<() => void>(),
  // The assets nodes name; a saved one is a new entry, and any save raises the registry's epoch.
  assets: {} as Record<string, { header: { guid: string; name: string } }>,
  raiseRegistryEpoch: () => {},
}));

vi.mock("../context/document-context", async () => {
  const { documentContextMock, sharedMockState } = await import("../testing/document-context-mock");
  const registryEpoch = sharedMockState(() => 0);
  return documentContextMock(() => {
    const [epoch, setEpoch] = registryEpoch.use();
    harness.raiseRegistryEpoch = () => setEpoch((current) => current + 1);
    return {
      activeDocumentId: "extension-graph:assets/Intro.hasset",
      openDocuments: [{ id: "extension-graph:assets/Intro.hasset", ref: { kind: "extension-graph", path: "assets/Intro.hasset", label: "Intro" }, content: harness.content }],
      applyAssetDocumentChange: harness.applyAssetDocumentChange,
      assetRegistry: {
        getByPath: () => ({ header: { guid: "intro-guid", name: "Intro", type: "extension.dialogue.conversation.graph" } }),
        getByGuid: (guid: string) => harness.assets[guid],
      } as never,
      registryEpoch: epoch,
      extensionService: {
        subscribe: (listener: () => void) => {
          harness.listeners.add(listener);
          return () => harness.listeners.delete(listener);
        },
        getSnapshot: () => harness.snapshot,
        nodeBody: harness.nodeBody,
      } as never,
    };
  });
});

const panel = {} as IDockviewPanelProps;

function SelectNode({ nodeId }: { nodeId: string }) {
  const { setSelectedNodeIds } = useExtensionGraphEditing();
  return <button type="button" onClick={() => setSelectedNodeIds([nodeId])}>{`Select ${nodeId}`}</button>;
}

function renderPanels(...panels: Array<"canvas" | "details" | "results">) {
  const tree = () => (
    <ValidationProvider scopeKey={DOC_ID}>
    <ValidationProbe />
    <ExtensionGraphEditingProvider documentId={DOC_ID}>
      <SelectNode nodeId="n2" />
      {panels.includes("canvas") ? <ExtensionGraphCanvasPanel {...panel} /> : null}
      {panels.includes("details") ? <ExtensionGraphDetailsPanel {...panel} /> : null}
      {panels.includes("results") ? <ExtensionGraphCompilerResultsPanel {...panel} /> : null}
    </ExtensionGraphEditingProvider>
    </ValidationProvider>
  );
  const view = render(tree());
  return { ...view, refresh: () => view.rerender(tree()) };
}

let validation!: ReturnType<typeof useValidation>;
function ValidationProbe() {
  validation = useValidation();
  return null;
}

/** Compiles the open graph as the toolbar does. */
const compile = () => compileOpenGraphs(validation, [{ id: DOC_ID, ref: { kind: "extension-graph", path: "assets/Intro.hasset" }, content: harness.content }], {
  registry: { list: () => [], getByPath: () => ({ header: { guid: "intro-guid", name: "Intro", type: "extension.dialogue.conversation.graph" } }) },
  extensions: { getSnapshot: () => harness.snapshot },
});

const lastCall = () => harness.applyAssetDocumentChange.mock.calls.at(-1) as unknown as [string, Record<string, unknown>, string | undefined];

// Base UI checkboxes dispatch PointerEvent, which jsdom lacks.
beforeEach(() => {
  vi.stubGlobal("PointerEvent", MouseEvent);
  harness.content = { autoplay: true, graph };
  harness.snapshot = { ...harness.snapshot, assetTypes: extensionAssetTypes([dialogue]), uiRevision: 0 };
  harness.nodeBody.mockReset();
  harness.listeners.clear();
  harness.assets = {};
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  harness.applyAssetDocumentChange.mockClear();
  vi.restoreAllMocks();
});

it("finds the same rows in a compile as in the editor's live check", async () => {
  harness.content = { autoplay: true, graph: { ...graph, nodes: [...graph.nodes, { id: "lost", type: "gone", position: { x: 0, y: 300 }, fields: {}, inputs: {} }] } };
  const tree = (editor: boolean) => (
    <ValidationProvider scopeKey={DOC_ID}>
      <ValidationProbe />
      {editor ? <ExtensionGraphEditingProvider documentId={DOC_ID}>{null}</ExtensionGraphEditingProvider> : null}
    </ValidationProvider>
  );
  const view = render(tree(false));
  await compile();
  const compiled = validation.diagnosticsOf(DOC_ID);
  expect(compiled.length).toBeGreaterThan(0);
  view.rerender(tree(true));
  expect(validation.diagnosticsOf(DOC_ID)).toEqual(compiled);
  expect(validation.compileCheckOf(DOC_ID)?.unseen).toBe(false);
});

describe("Extension graph Inspector", () => {
  it("edits the selected node's field as one undo entry per node field, keeping the asset's own fields", () => {
    renderPanels("details");
    fireEvent.click(screen.getByRole("button", { name: "Select n2" }));
    const details = screen.getByTestId("extension-graph-node-details");
    expect(within(details).getByRole("heading").textContent).toBe("Ada");
    fireEvent.click(within(details).getByRole("checkbox", { name: "Skippable" }));

    const [documentId, payload, mergeKey] = lastCall();
    expect(documentId).toBe(DOC_ID);
    expect(mergeKey).toBe("extension-graph-node:n2:skippable");
    expect(payload.autoplay).toBe(true);
    expect((payload.graph as ExtensionGraphDocument).nodes[1]!.fields).toEqual({ speaker: "Ada", skippable: true });
    expect((payload.graph as ExtensionGraphDocument).edges).toEqual(graph.edges);
  });

  it("edits the asset's own fields with no node selected, keeping the graph", () => {
    renderPanels("details");
    fireEvent.click(screen.getByRole("checkbox", { name: "Autoplay" }));
    expect(harness.applyAssetDocumentChange).toHaveBeenCalledExactlyOnceWith(DOC_ID, { autoplay: false, graph }, "extension-asset:autoplay");
  });
});

describe("Extension graph canvas", () => {
  it("renders the node body the extension registered, with the node's fields", () => {
    const body = vi.fn(({ nodeId, type, fields }: ExtensionNodeBodyProps) =>
      <p>{`${nodeId} ${type} says ${String(fields.speaker)}`}</p>);
    harness.nodeBody.mockImplementation(() => body);
    renderPanels("canvas");

    expect(harness.nodeBody).toHaveBeenCalledWith("dialogue", "say");
    expect(screen.getByTestId("extension-graph-node-body-n2").textContent).toBe("n2 say says Ada");
    // Start declares no body.
    expect(screen.queryByTestId("extension-graph-node-body-n1")).toBeNull();
  });

  it("starts a node body again when an asset its node names is saved, and only then", () => {
    harness.content = { autoplay: true, graph: { ...graph, nodes: [graph.nodes[0]!, { ...graph.nodes[1]!, type: "hear", fields: { voice: "ada" } }] } };
    const save = (guid: string, name: string) => {
      harness.assets = { ...harness.assets, [guid]: { header: { guid, name } } };
      act(() => harness.raiseRegistryEpoch());
    };
    save("ada", "Ada Quiet");
    let starts = 0;
    // As Dialogue's Say body: it reads the asset once, when it starts.
    const body = function Voice({ fields }: ExtensionNodeBodyProps) {
      const [name, setName] = useState("");
      useEffect(() => {
        starts += 1;
        setName(harness.assets[String(fields.voice)]!.header.name);
      }, [fields.voice]);
      return <p>{name}</p>;
    };
    harness.nodeBody.mockImplementation(() => body);
    renderPanels("canvas");
    const shown = () => screen.getByTestId("extension-graph-node-body-n2").textContent;
    expect(shown()).toBe("Ada Quiet");
    const first = starts;

    save("other", "Unrelated");
    expect(starts).toBe(first);

    save("ada", "Ada Loud");
    expect(shown()).toBe("Ada Loud");
  });

  it("shows an error in the node, not a broken canvas, when the body throws", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    harness.nodeBody.mockImplementation(() => function Broken(): never {
      throw new Error("boom");
    });
    renderPanels("canvas");

    expect(screen.getByTestId("extension-graph-node-body-n2").textContent).toBe("Node body say is not available.");
    expect(screen.getByTestId("extension-graph-editor").querySelectorAll(".react-flow__node")).toHaveLength(2);

    // The extension registers a working body again (a reload): the node shows it without reopening the graph.
    const fixed = ({ fields }: ExtensionNodeBodyProps) => <p>{`Fixed ${String(fields.speaker)}`}</p>;
    harness.nodeBody.mockImplementation(() => fixed);
    act(() => {
      harness.snapshot = { ...harness.snapshot, uiRevision: 1 };
      for (const listener of harness.listeners) listener();
    });
    expect(screen.getByTestId("extension-graph-node-body-n2").textContent).toBe("Fixed Ada");
  });
});

describe("Extension graph Compiler Results", () => {
  it("shows a broken node after a compile, clears it once fixed, and holds it back when it breaks again", async () => {
    const broken = { autoplay: true, graph: { ...graph, edges: [{ id: "e1", sourceNodeId: "n1", sourcePinId: "gone", targetNodeId: "n2", targetPinId: "execIn" }] } };
    harness.content = broken;
    const { container, refresh } = renderPanels("canvas", "results");
    const shown = () => [screen.queryAllByTestId(/^extension-graph-diagnostic-/).length > 0, container.querySelector('button[aria-label$="Error"], [data-error="true"]') !== null];
    expect(shown()).toEqual([false, false]);
    await compile();
    expect(shown()).toEqual([true, true]);
    harness.content = { autoplay: true, graph };
    refresh();
    expect(shown()).toEqual([false, false]);
    harness.content = { ...broken };
    refresh();
    expect(shown()).toEqual([false, false]);
  });

  it("lists the graph's problems and focuses a row's node in the Inspector", async () => {
    harness.content = { autoplay: true, graph: { ...graph, edges: [] } };
    renderPanels("details", "results");
    await compile();

    // The location names the asset and the node as its header does, never the node's id.
    expect(screen.getByTestId("extension-graph-diagnostic-graph.unreachable").textContent).toMatch(/graph\.unreachable Intro › Ada$/);
    fireEvent.click(screen.getByTestId("extension-graph-diagnostic-graph.unreachable"));
    expect(within(screen.getByTestId("extension-graph-node-details")).getByRole("heading").textContent).toBe("Ada");
  });

  it("shows No Issues for a graph that compiles", () => {
    renderPanels("results");
    expect(screen.getByTestId("extension-graph-compiler-results-panel").textContent).toContain("No Issues");
    expect(screen.queryByTestId(/^extension-graph-diagnostic-/)).toBeNull();
  });
});

describe("Extension graph without its extension", () => {
  it("shows Extension Unavailable in every window and leaves the asset untouched", () => {
    harness.snapshot = { ...harness.snapshot, assetTypes: [] };
    renderPanels("canvas", "details", "results");

    expect(screen.getAllByTestId("extension-graph-unavailable").map((state) => state.textContent))
      .toEqual(Array(3).fill(expect.stringContaining("Extension Unavailable")));
    expect(screen.queryByTestId("extension-graph-editor")).toBeNull();
    expect(harness.applyAssetDocumentChange).not.toHaveBeenCalled();
  });
});
