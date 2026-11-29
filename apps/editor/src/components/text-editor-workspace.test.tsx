import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DocumentRef, SerializedGraph } from "@haptic/core";
import type { OpenDocument } from "../services/document-service";
import type { TextBinding } from "../services/text-editor-bindings";
import {
  clearTextEditorSessions,
  getTextEditorSession,
  upsertTextEditorSession,
  type TextEditorSession,
} from "../services/text-editor-sessions";
import { TextEditorWorkspace } from "./text-editor-workspace";

const SOURCE = "graph:assets/A.class.hasset";
const ID = `${SOURCE}#node:mx:formula`;

type Documents = OpenDocument[];
const harness = vi.hoisted(() => ({
  setDocuments: null as ((update: (current: OpenDocument[]) => OpenDocument[]) => void) | null,
  applyGraphChange: vi.fn(),
  openDocument: vi.fn(),
  initial: [] as OpenDocument[],
}));
vi.mock("../context/document-context", async () => {
  const mock = await import("../testing/document-context-mock");
  const documents = mock.sharedMockState<OpenDocument[]>(() => harness.initial);
  return mock.documentContextMock(() => {
    const [openDocuments, setDocuments] = documents.use();
    harness.setDocuments = setDocuments;
    return { openDocuments, applyGraphChange: harness.applyGraphChange, openDocument: harness.openDocument };
  });
});

const mathNode = (formula: string) => ({ id: "mx", type: "math.expression", position: { x: 0, y: 0 }, data: { formula } });
const classDocument = (nodes: SerializedGraph["nodes"]): OpenDocument => ({
  id: SOURCE,
  ref: { kind: "graph", path: "assets/A.class.hasset", label: "A Class" },
  content: { nodes, edges: [] },
  layout: null,
  dirty: false,
});
const BINDING: TextBinding = {
  source: { kind: "graph", path: "assets/A.class.hasset" },
  field: { kind: "graph-node", property: "formula", location: { graph: "logic" }, functionId: null, nodeId: "mx" },
};

function session(overrides: Partial<TextEditorSession> = {}): TextEditorSession {
  return {
    id: ID, sourceDocumentId: SOURCE, title: "Formula", mode: "formula", binding: BINDING,
    value: "y = 1", readOnly: false, names: [], error: null, fieldMounted: false, ...overrides,
  };
}

function setDocuments(update: (current: Documents) => Documents) {
  act(() => harness.setDocuments!(update));
}

/** The formula of the node in the open document, or null when the document is not open. */
function storedFormula(): unknown {
  const [, graph] = harness.applyGraphChange.mock.calls.at(-1) ?? [];
  return (graph as SerializedGraph | undefined)?.nodes.find((node) => node.id === "mx")?.data.formula ?? null;
}

const editor = (name = "Formula") => screen.getByRole("textbox", { name }) as HTMLTextAreaElement;

beforeEach(() => {
  harness.initial = [classDocument([mathNode("y = 1")])];
  // Like the provider: the change lands in the open document, which is then unsaved.
  harness.applyGraphChange.mockImplementation(async (id: string, graph: SerializedGraph) => {
    harness.setDocuments!((current) => current.map((doc) => doc.id === id ? { ...doc, content: graph, dirty: true } : doc));
    return true;
  });
  harness.openDocument.mockImplementation(async (ref: DocumentRef) => {
    harness.setDocuments!((current) => [...current, { ...classDocument([mathNode("y = 1")]), ref: { ...ref, label: "A Class" } }]);
  });
});

afterEach(() => {
  cleanup();
  clearTextEditorSessions();
  harness.applyGraphChange.mockReset();
  harness.openDocument.mockReset();
  vi.unstubAllGlobals();
});

describe("TextEditorWorkspace", () => {
  it("commits the draft to the node once, when focus leaves the editor", () => {
    upsertTextEditorSession(session());
    render(<TextEditorWorkspace sessionId={ID} active />);
    expect(editor().value).toBe("y = 1");
    fireEvent.change(editor(), { target: { value: "y = 2" } });
    expect(harness.applyGraphChange).not.toHaveBeenCalled();
    fireEvent.blur(editor(), { relatedTarget: document.body });
    fireEvent.blur(editor(), { relatedTarget: document.body });
    expect(harness.applyGraphChange).toHaveBeenCalledTimes(1);
    expect(harness.applyGraphChange.mock.calls[0]![0]).toBe(SOURCE);
    expect(storedFormula()).toBe("y = 2");
  });

  it("commits when the tab stops being the active document and on close", () => {
    upsertTextEditorSession(session());
    const view = render(<TextEditorWorkspace sessionId={ID} active />);
    fireEvent.change(editor(), { target: { value: "y = 2" } });
    view.rerender(<TextEditorWorkspace sessionId={ID} active={false} />);
    expect(storedFormula()).toBe("y = 2");
    view.rerender(<TextEditorWorkspace sessionId={ID} active />);
    fireEvent.change(editor(), { target: { value: "y = 3" } });
    view.unmount();
    expect(harness.applyGraphChange).toHaveBeenCalledTimes(2);
    expect(storedFormula()).toBe("y = 3");
  });

  it("follows a change made elsewhere and, without its field, shows the node's error", () => {
    upsertTextEditorSession(session());
    render(<TextEditorWorkspace sessionId={ID} active />);
    setDocuments(() => [classDocument([mathNode("y = (a")])]);
    expect(editor().value).toBe("y = (a");
    expect(screen.getByRole("alert").textContent).toBe("Line 1, column 7: Expected ')' but found the end of the formula");
    expect(harness.applyGraphChange).not.toHaveBeenCalled();
  });

  it("shows a mounted field's error instead of its own", () => {
    upsertTextEditorSession(session({ fieldMounted: true, error: "From The Field" }));
    render(<TextEditorWorkspace sessionId={ID} active />);
    expect(screen.getByRole("alert").textContent).toBe("From The Field");
  });

  it("shows a read-only session's text without committing edits", () => {
    upsertTextEditorSession(session({ readOnly: true }));
    render(<TextEditorWorkspace sessionId={ID} active />);
    expect(editor().readOnly).toBe(true);
    fireEvent.change(editor(), { target: { value: "changed" } });
    fireEvent.blur(editor(), { relatedTarget: document.body });
    expect(harness.applyGraphChange).not.toHaveBeenCalled();
  });

  it("offers the markup tag list for a 2D Rich Text session", () => {
    upsertTextEditorSession(session({
      mode: "markup", title: "Text", value: "",
      binding: { source: BINDING.source, field: { kind: "prefab-component", componentId: "rich" } },
    }));
    render(<TextEditorWorkspace sessionId={ID} active />);
    expect(screen.getByRole("listbox")).toBeTruthy();
    expect(screen.getByTestId("search-item-tag:b")).toBeTruthy();
  });

  it("keeps the text read-only with a state line while its node is gone, and edits again once it returns", () => {
    upsertTextEditorSession(session());
    render(<TextEditorWorkspace sessionId={ID} active />);
    fireEvent.change(editor(), { target: { value: "y = 9" } });
    setDocuments(() => [classDocument([])]);
    expect(screen.getByTestId("text-editor-workspace-state").textContent).toBe("The source of this text no longer exists.");
    // The text stays for copying, and leaving the editor writes nothing.
    expect(editor().value).toBe("y = 9");
    expect(editor().readOnly).toBe(true);
    fireEvent.blur(editor(), { relatedTarget: document.body });
    expect(harness.applyGraphChange).not.toHaveBeenCalled();

    // Undo brings the node back.
    setDocuments(() => [classDocument([mathNode("y = 1")])]);
    expect(screen.queryByTestId("text-editor-workspace-state")).toBeNull();
    expect(editor().readOnly).toBe(false);
  });

  it("shows the last text while its document is closed and reopens the document behind the tab to commit", async () => {
    harness.initial = [];
    upsertTextEditorSession(session({ value: "y = 4" }));
    render(<TextEditorWorkspace sessionId={ID} active />);
    expect(editor().value).toBe("y = 4");
    expect(editor().readOnly).toBe(false);
    fireEvent.change(editor(), { target: { value: "y = 5" } });
    await act(async () => {
      fireEvent.blur(editor(), { relatedTarget: document.body });
    });
    expect(harness.openDocument.mock.calls).toEqual([[{ kind: "graph", path: "assets/A.class.hasset", label: "" }, { activate: false }]]);
    expect(storedFormula()).toBe("y = 5");
    expect(editor().value).toBe("y = 5");
    expect(getTextEditorSession(ID)?.value).toBe("y = 5");
  });

  it("does not open a closed Scene to commit: it asks for it instead", () => {
    harness.initial = [];
    upsertTextEditorSession(session({
      sourceDocumentId: "scene:scenes/Main.scene.hasset",
      binding: { source: { kind: "scene", path: "scenes/Main.scene.hasset" }, field: BINDING.field },
    }));
    render(<TextEditorWorkspace sessionId={ID} active />);
    expect(screen.getByTestId("text-editor-workspace-state").textContent).toBe("Open the Scene to edit this text.");
    expect(editor().readOnly).toBe(true);
  });
});

describe("TextEditorWorkspace with the on-screen keyboard", () => {
  it("ends its editor column, key bar included, at the keyboard's top edge", async () => {
    const viewport = Object.assign(new EventTarget(), { height: 844, offsetTop: 0, scale: 1 });
    vi.stubGlobal("visualViewport", viewport);
    vi.stubGlobal("innerHeight", 844);
    upsertTextEditorSession(session({
      id: `${SOURCE}#node:js:body`, mode: "javascript", title: "Function Body", value: "return 1;",
      binding: { source: BINDING.source, field: { kind: "graph-node", property: "body", location: { graph: "logic" }, functionId: null, nodeId: "js" } },
    }));
    render(<TextEditorWorkspace sessionId={`${SOURCE}#node:js:body`} active />);
    const bar = await screen.findByTestId("js-accessory-bar");
    const page = screen.getByTestId("text-editor-workspace");
    // The tab's page sits under the app bars and above the status bar: y 100 to 800.
    page.getBoundingClientRect = () => DOMRect.fromRect({ x: 0, y: 100, width: 390, height: 700 });
    expect(page.style.paddingBottom).toBe("");

    // The keyboard's top edge is at 508: 292px of the page are under it.
    viewport.height = 508;
    act(() => {
      viewport.dispatchEvent(new Event("resize"));
    });
    expect(page.style.paddingBottom).toBe("292px");
    expect(page.hasAttribute("data-keyboard-open")).toBe(true);
    // The key bar stays an ordinary item of the shortened column, never fixed to the screen.
    expect(page.contains(bar)).toBe(true);
    expect(getComputedStyle(bar).position).not.toBe("fixed");

    // A page that already ends above the keyboard is not shortened again.
    page.getBoundingClientRect = () => DOMRect.fromRect({ x: 0, y: 100, width: 390, height: 300 });
    viewport.height = 500;
    act(() => {
      viewport.dispatchEvent(new Event("resize"));
    });
    expect(page.style.paddingBottom).toBe("");

    viewport.height = 844;
    act(() => {
      viewport.dispatchEvent(new Event("resize"));
    });
    expect(page.style.paddingBottom).toBe("");
    expect(page.hasAttribute("data-keyboard-open")).toBe(false);
  });
});
