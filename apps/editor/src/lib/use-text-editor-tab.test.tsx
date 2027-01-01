import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MultilineTextField } from "@haptic/editor-kit";
import { documentId, type SerializedGraph } from "@haptic/core";
import { TextEditorWorkspace } from "../components/text-editor-workspace";
import {
  DocumentProvider,
  useDocumentActions,
  useOpenDocument,
  type DocumentActions,
} from "../context/document-context";
import { DocumentWorkspaceProvider } from "../context/document-workspace-context";
import { installMemoryOpfs, unmountDocumentProvider } from "../testing/real-document-provider";
import { useDocumentStateProbe, type DocumentStateProbe } from "../testing/document-state-probe";
import { getTextEditorSession, listTextEditorSessions } from "../services/text-editor-sessions";
import { LOGIC_GRAPH_LOCATION } from "./graph-location";
import { useTextEditorTab } from "./use-text-editor-tab";
import { tabCloseRequest } from "./tab-close-request";
import { BASIC_2D_CLASS_FILE } from "../services/project-scaffold";

// Stand-ins shared by real-provider tests: see ../testing/real-document-provider.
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

const CLASS_REF = { kind: "graph" as const, path: BASIC_2D_CLASS_FILE, label: "Main" };
const CLASS_ID = documentId(CLASS_REF);
const SESSION = `${CLASS_ID}#node:mx:formula`;
const TAB = `text-editor:${SESSION}`;

const seen: {
  actions: DocumentActions | null;
  documents: DocumentStateProbe | null;
  field: ReturnType<typeof useTextEditorTab> | null;
} = { actions: null, documents: null, field: null };

function Probe() {
  seen.actions = useDocumentActions();
  seen.documents = useDocumentStateProbe();
  return null;
}

/** The Math Expression Formula field as the Class Inspector shows it. */
function FormulaField() {
  const doc = useOpenDocument(CLASS_ID);
  const node = (doc?.content as SerializedGraph | null | undefined)?.nodes.find((entry) => entry.id === "mx");
  const value = typeof node?.data.formula === "string" ? node.data.formula : "";
  seen.field = useTextEditorTab({
    field: { kind: "graph-node", property: "formula", location: LOGIC_GRAPH_LOCATION, functionId: null, nodeId: "mx" },
    title: "Formula",
    mode: "formula",
    value,
  });
  return <MultilineTextField label="Formula" value={value} onChange={seen.field.commit} onOpenInTab={seen.field.openInTab} data-testid="formula" />;
}

/** The Class's Inspector field (while selected) and the Text Editor tab's page (while open). */
function App({ field, tab }: { field: boolean; tab: boolean }) {
  return (
    <DocumentProvider>
      <Probe />
      {field ? <DocumentWorkspaceProvider documentId={CLASS_ID}><FormulaField /></DocumentWorkspaceProvider> : null}
      {tab ? <TextEditorWorkspace sessionId={SESSION} active /> : null}
    </DocumentProvider>
  );
}

function classGraph(): SerializedGraph | null {
  return (seen.actions!.getOpenDocuments().find((doc) => doc.id === CLASS_ID)?.content as SerializedGraph | null) ?? null;
}
const formula = () => classGraph()?.nodes.find((node) => node.id === "mx")?.data.formula;
const tabOpen = () => seen.actions!.getOpenDocuments().some((doc) => doc.id === TAB);

/** A new project whose Main Class holds a Math Expression, saved, with its Formula field shown. */
async function openClassWithFormula() {
  const view = render(<App field={false} tab={false} />);
  await waitFor(() => expect(seen.documents?.homepageReady).toBe(true));
  await act(() => seen.actions!.createEmptyProject("Text Tabs", { kind: "2d" }));
  act(() => seen.actions!.updateProjectSettings({ compileOnSave: false }));
  await act(() => seen.actions!.openDocument(CLASS_REF));
  const graph = classGraph()!;
  await act(() => seen.actions!.applyGraphChange(CLASS_ID, {
    ...graph,
    nodes: [...graph.nodes, { id: "mx", type: "math.expression", position: { x: 0, y: 0 }, data: { formula: "y = a * 2" } }],
  }));
  await act(() => seen.actions!.saveAll());
  view.rerender(<App field tab={false} />);
  return view;
}

function typeInTab(value: string) {
  const editor = screen.getByRole("textbox", { name: "Formula" }) as HTMLTextAreaElement;
  fireEvent.change(editor, { target: { value } });
  fireEvent.blur(editor, { relatedTarget: document.body });
}

beforeEach(installMemoryOpfs);

afterEach(async () => {
  await unmountDocumentProvider(seen.documents, seen.actions);
  seen.actions = null;
  seen.documents = null;
  seen.field = null;
});

describe("useTextEditorTab", () => {
  it("opens one Text Editor tab for the field, named after it and its document, and reopening activates it", async () => {
    await openClassWithFormula();
    act(() => seen.field!.openInTab());
    const tab = seen.actions!.getOpenDocuments().find((doc) => doc.id === TAB);
    expect(tab?.ref.label).toBe(`Formula: ${seen.actions!.getOpenDocuments().find((doc) => doc.id === CLASS_ID)!.ref.label}`);
    expect(seen.documents!.activeDocumentId).toBe(TAB);
    expect(getTextEditorSession(SESSION)).toMatchObject({ sourceDocumentId: CLASS_ID, mode: "formula", value: "y = a * 2", fieldMounted: true });

    act(() => seen.actions!.setActiveDocument(CLASS_ID));
    act(() => seen.field!.openInTab());
    expect(seen.documents!.activeDocumentId).toBe(TAB);
    expect(seen.actions!.getOpenDocuments().filter((doc) => doc.ref.kind === "text-editor")).toHaveLength(1);
    expect(listTextEditorSessions()).toHaveLength(1);
  });

  it("commits text typed inline but not yet committed before opening the tab", async () => {
    await openClassWithFormula();
    fireEvent.change(screen.getByTestId("formula-editor"), { target: { value: "y = b * 2" } });
    fireEvent.click(screen.getByTestId("formula-open-tab"));
    expect(formula()).toBe("y = b * 2");
    expect(getTextEditorSession(SESSION)?.value).toBe("y = b * 2");
  });

  it("keeps the tab after its field unmounts, and a later commit from it edits the Class as one change", async () => {
    const view = await openClassWithFormula();
    act(() => seen.field!.openInTab());
    // Selecting another node unmounts the field.
    view.rerender(<App field={false} tab />);
    expect(tabOpen()).toBe(true);
    expect(getTextEditorSession(SESSION)?.fieldMounted).toBe(false);
    expect((screen.getByRole("textbox", { name: "Formula" }) as HTMLTextAreaElement).value).toBe("y = a * 2");

    typeInTab("y = speed * 3");
    expect(formula()).toBe("y = speed * 3");
    expect(seen.documents!.dirtyDocuments.map((doc) => doc.id)).toEqual([CLASS_ID]);
    act(() => seen.actions!.setActiveDocument(CLASS_ID));
    act(() => seen.actions!.undoActiveDocument());
    expect(formula()).toBe("y = a * 2");
  });

  it("keeps the tab when the Class tab closes, and a commit reopens the Class behind it, unsaved, with the new text", async () => {
    const view = await openClassWithFormula();
    act(() => seen.field!.openInTab());
    view.rerender(<App field={false} tab />);
    act(() => seen.actions!.closeDocument(CLASS_ID));
    expect(classGraph()).toBeNull();
    expect(tabOpen()).toBe(true);
    expect((screen.getByRole("textbox", { name: "Formula" }) as HTMLTextAreaElement).value).toBe("y = a * 2");

    typeInTab("y = a * 5");
    await waitFor(() => expect(formula()).toBe("y = a * 5"));
    expect(seen.documents!.dirtyDocuments.map((doc) => doc.id)).toEqual([CLASS_ID]);
    // Opened behind the Text Editor tab, which stays active.
    expect(seen.documents!.activeDocumentId).toBe(TAB);
    expect(seen.documents!.tabOrder).toContain(CLASS_ID);
  });

  it("follows Undo in the Class while the tab has no draft", async () => {
    const view = await openClassWithFormula();
    act(() => seen.field!.openInTab());
    view.rerender(<App field={false} tab />);
    typeInTab("y = a * 7");
    act(() => seen.actions!.setActiveDocument(CLASS_ID));
    act(() => seen.actions!.undoActiveDocument());
    expect((screen.getByRole("textbox", { name: "Formula" }) as HTMLTextAreaElement).value).toBe("y = a * 2");
  });
});

describe("closing tabs with a Text Editor draft", () => {
  /** The Text Editor tab open on the Class's Formula, with `draft` typed but not committed. */
  async function draftInTab(draft: string) {
    const view = await openClassWithFormula();
    act(() => seen.field!.openInTab());
    view.rerender(<App field={false} tab />);
    fireEvent.change(screen.getByRole("textbox", { name: "Formula" }), { target: { value: draft } });
    expect(formula()).toBe("y = a * 2");
    expect(seen.documents!.dirtyDocuments).toEqual([]);
  }

  it("commits the draft into the asset before deciding, so closing its tab asks about the unsaved text", async () => {
    await draftInTab("y = a * 4");
    let request: ReturnType<typeof tabCloseRequest> = null;
    act(() => {
      request = tabCloseRequest([CLASS_ID], seen.actions!.getOpenDocuments);
    });
    expect(request).toEqual({ decision: "prompt", ids: [CLASS_ID] });
    expect(formula()).toBe("y = a * 4");
  });

  it("does the same for Close All", async () => {
    await draftInTab("y = a * 6");
    const ids = seen.actions!.getOpenDocuments().filter((doc) => doc.ref.kind !== "content-browser").map((doc) => doc.id);
    let request: ReturnType<typeof tabCloseRequest> = null;
    act(() => {
      request = tabCloseRequest(ids, seen.actions!.getOpenDocuments);
    });
    expect(request).toEqual({ decision: "prompt", ids: expect.arrayContaining([CLASS_ID, TAB]) });
    expect(formula()).toBe("y = a * 6");
  });
});
