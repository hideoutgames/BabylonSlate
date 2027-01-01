import { act, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { documentId, type SerializedGraph } from "@haptic/core";
import type { GraphCheck } from "../services/open-graph-checks";
import { useDocumentStateProbe, type DocumentStateProbe } from "../testing/document-state-probe";
import { installMemoryOpfs, unmountDocumentProvider } from "../testing/real-document-provider";
import { DocumentProvider, useDocumentActions, type DocumentActions } from "./document-context";
import { BASIC_2D_CLASS_FILE } from "../services/project-scaffold";

/* Compile on Save shows the open graphs' problems, on the real DocumentProvider; off, a save shows nothing. */

const provider = vi.hoisted(() => () => import("../testing/real-document-provider"));
vi.mock("../lib/engine-plugins", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/engine-plugins")>()),
  ensureEnginePluginStorage: (await provider()).emptyEngineStorage,
}));
vi.mock("../lib/engine-plugin-library", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/engine-plugin-library")>()),
  ensureEnginePluginLibrary: (await provider()).emptyEngineLibrary,
}));
vi.mock("../lib/engine-extensions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/engine-extensions")>()),
  ensureEngineExtensionStorage: (await provider()).emptyEngineStorage,
}));
vi.mock("../lib/engine-extension-library", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/engine-extension-library")>()),
  ensureEngineExtensionLibrary: (await provider()).emptyEngineLibrary,
}));
vi.mock("@haptic/render/scene-load-readiness", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@haptic/render/scene-load-readiness")>()),
  waitForSceneLoadingPaint: async () => {},
}));

const seen: { actions: DocumentActions | null; documents: DocumentStateProbe | null } = { actions: null, documents: null };

function Probe() {
  seen.actions = useDocumentActions();
  seen.documents = useDocumentStateProbe();
  return null;
}

const CLASS_ID = documentId({ kind: "graph", path: BASIC_2D_CLASS_FILE });

beforeEach(installMemoryOpfs);
afterEach(async () => {
  await unmountDocumentProvider(seen.documents, seen.actions);
  seen.actions = seen.documents = null;
});

it("hands over what a save finds on every open graph while Compile on Save is on, and nothing while it is off", async () => {
  render(<DocumentProvider><Probe /></DocumentProvider>);
  await waitFor(() => expect(seen.documents?.homepageReady).toBe(true));
  const actions = seen.actions!;
  await act(() => actions.createEmptyProject("Compile on Save", { kind: "2d" }));
  await act(() => actions.openDocument({ kind: "graph", path: BASIC_2D_CLASS_FILE, label: "Main" }));
  const shown: GraphCheck[][] = [];
  const stop = actions.subscribeGraphChecks((checks) => { shown.push([...checks]); });
  /** A Create Scene Layer without its Asset. */
  const breakGraph = (x: number) => act(() => {
    const graph = seen.documents!.openDocuments.find((doc) => doc.id === CLASS_ID)!.content as SerializedGraph;
    return actions.applyGraphChange(CLASS_ID, {
      ...graph,
      nodes: [
        { id: "begin", type: "flow.event.beginPlay", position: { x: 0, y: 0 }, data: {} },
        { id: "create", type: "scene-layer.create", position: { x, y: 0 }, data: {} },
      ],
      edges: [{ id: "w1", source: "begin", sourceHandle: "execOut", target: "create", targetHandle: "execIn" }],
    });
  });
  act(() => actions.updateProjectSettings({ compileOnSave: false }));
  await breakGraph(300);
  expect(await act(() => actions.saveAll())).toBe("saved");
  expect(shown).toEqual([]);

  act(() => actions.updateProjectSettings({ compileOnSave: true }));
  await breakGraph(400);
  expect(await act(() => actions.saveAll())).toBe("saved");
  expect(shown).toHaveLength(1);
  expect(shown[0]!.find((check) => check.documentId === CLASS_ID)!.rows).toEqual([
    expect.objectContaining({ code: "pin.missing_input", nodeId: "create", assetGuid: BASIC_2D_CLASS_FILE, graphId: CLASS_ID }),
  ]);
  stop();
});
