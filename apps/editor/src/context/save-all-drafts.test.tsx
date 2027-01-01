import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InlineRenameInput, PropertyGrid } from "@haptic/editor-kit";
import { documentId, type SerializedGraph } from "@haptic/core";
import { installMemoryOpfs, unmountDocumentProvider } from "../testing/real-document-provider";
import { useDocumentStateProbe, type DocumentStateProbe } from "../testing/document-state-probe";
import { tabCloseRequest } from "../lib/tab-close-request";
import { DocumentProvider, useDocumentActions, useOpenDocument, type DocumentActions } from "./document-context";
import { KeybindProvider, useKeybindCommand } from "./keybind-context";
import { BASIC_2D_CLASS_FILE } from "../services/project-scaffold";

/*
 * Save All with text still being typed, on the real DocumentProvider: a field
 * that keeps a draft until blur commits it when Save All (Ctrl/Cmd+S with the
 * caret still in the field), a tab close or Close Project asks what is unsaved,
 * so the save writes it and the next click (Play) finds nothing unsaved.
 */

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

const seen: { actions: DocumentActions | null; documents: DocumentStateProbe | null; save: Promise<unknown> | null } =
  { actions: null, documents: null, save: null };

function Probe() {
  seen.actions = useDocumentActions();
  seen.documents = useDocumentStateProbe();
  return null;
}

/** The editor chrome's Save All shortcut: its handler is the document context's saveAll. */
function SaveAllShortcut() {
  const { saveAll } = useDocumentActions();
  useKeybindCommand("editor.saveAll", () => { seen.save = saveAll(); });
  return null;
}

const CLASS_ID = documentId({ kind: "graph", path: BASIC_2D_CLASS_FILE });

function useHealth() {
  const { applyGraphChange } = useDocumentActions();
  const graph = useOpenDocument(CLASS_ID)?.content as SerializedGraph | undefined;
  const member = graph?.members?.find((entry) => entry.id === "health");
  const update = (change: { name?: string; category?: string }) => {
    void applyGraphChange(CLASS_ID, { ...graph!, members: graph!.members!.map((entry) => entry.id === "health" ? { ...entry, ...change } : entry) });
  };
  return { member, update };
}

/** A Class variable's Category row in the Inspector: its edit applies only when the field commits. */
function CategoryRow() {
  const { member, update } = useHealth();
  if (!member) return null;
  return <PropertyGrid rows={[{
    id: "category", kind: "text", label: "Category", value: member.category ?? "",
    onChange: () => {},
    onCommit: (category: string) => { if (category !== (member.category ?? "")) update({ category }); },
  }]} />;
}

/** The variable's name being renamed in place in the Class's member list. */
function NameRename() {
  const { member, update } = useHealth();
  if (!member) return null;
  return <InlineRenameInput value={member.name} aria-label="Rename Variable"
    validate={(name) => name === "Speed" ? "A variable named Speed already exists." : null}
    onDone={(name) => { if (name) update({ name }); }} />;
}

beforeEach(installMemoryOpfs);
afterEach(async () => {
  await unmountDocumentProvider(seen.documents, seen.actions);
  seen.actions = null;
  seen.documents = null;
  seen.save = null;
});

const ctrlS = { key: "s", code: "KeyS", ctrlKey: true };

async function openProjectWithHealth(field: "category" | "rename") {
  render(
    <KeybindProvider>
      <DocumentProvider>
        <Probe />
        <SaveAllShortcut />
        {field === "category" ? <CategoryRow /> : <NameRename />}
      </DocumentProvider>
    </KeybindProvider>,
  );
  await waitFor(() => expect(seen.documents!.homepageReady).toBe(true));
  const actions = seen.actions!;
  await act(() => actions.createEmptyProject("Drafts", { kind: "2d" }));
  await act(() => actions.openDocument({ kind: "graph", path: BASIC_2D_CLASS_FILE, label: "Main" }));
  const graph = actions.getOpenDocuments().find((doc) => doc.id === CLASS_ID)!.content as SerializedGraph;
  await act(() => actions.applyGraphChange(CLASS_ID, { ...graph, members: [
    ...(graph.members ?? []), { id: "health", kind: "variable", name: "Health", typeId: "float", defaultValue: 100 },
  ] }));
  expect(await act(() => actions.saveAll())).toBe("saved");
  expect(seen.documents!.dirtyDocuments).toEqual([]);
  return actions;
}

async function storedHealth(actions: DocumentActions) {
  const stored = await actions.loadAssetDocument("graph", BASIC_2D_CLASS_FILE) as SerializedGraph;
  return stored.members?.find((entry) => entry.id === "health");
}

describe("Save All with text still being typed (real DocumentProvider)", () => {
  it.each([
    ["an Inspector text row (a variable's Category)", "category", () => screen.getByTestId("property-category"), "Combat", { category: "Combat" }],
    ["an inline rename (a variable's name)", "rename", () => screen.getByRole("textbox", { name: "Rename Variable" }), "Hit Points", { name: "Hit Points" }],
  ] as const)("saves %s typed when Ctrl/Cmd+S is pressed in the field, and leaves nothing unsaved after it", async (_kind, kind, input, typed, saved) => {
    const actions = await openProjectWithHealth(kind);
    const field = await waitFor(input);
    act(() => field.focus());
    fireEvent.change(field, { target: { value: typed } });
    // Mod+S in the field runs Save All and keeps the browser's Save Page closed.
    expect(fireEvent.keyDown(field, ctrlS)).toBe(false);
    expect(seen.save).not.toBeNull();
    expect(await act(() => seen.save!)).toBe("saved");
    expect(seen.documents!.dirtyDocuments).toEqual([]);
    expect(await storedHealth(actions)).toMatchObject(saved);
    // Clicking Play next moves focus out of the field: nothing is unsaved.
    act(() => field.blur());
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(seen.documents!.dirtyDocuments).toEqual([]);
  });

  it("saves without a refused rename and leaves it open with its reason", async () => {
    const actions = await openProjectWithHealth("rename");
    const field = await waitFor(() => screen.getByRole("textbox", { name: "Rename Variable" }) as HTMLInputElement);
    fireEvent.change(field, { target: { value: "Speed" } });
    fireEvent.keyDown(field, ctrlS);
    expect(await act(() => seen.save!)).toBe("saved");
    expect(seen.documents!.dirtyDocuments).toEqual([]);
    expect((await storedHealth(actions))?.name).toBe("Health");
    expect(field.value).toBe("Speed");
    expect(screen.getByText("A variable named Speed already exists.")).toBeTruthy();
  });

  it("asks about a draft still being typed when its tab closes", async () => {
    const actions = await openProjectWithHealth("category");
    const field = await waitFor(() => screen.getByTestId("property-category"));
    act(() => field.focus());
    fireEvent.change(field, { target: { value: "Combat" } });
    let request: ReturnType<typeof tabCloseRequest> = null;
    act(() => { request = tabCloseRequest([CLASS_ID], actions.getOpenDocuments); });
    expect(request).toEqual({ decision: "prompt", ids: [CLASS_ID] });
  });

  it("lists a draft still being typed as unsaved when the project closes", async () => {
    const actions = await openProjectWithHealth("category");
    const field = await waitFor(() => screen.getByTestId("property-category"));
    act(() => field.focus());
    fireEvent.change(field, { target: { value: "Combat" } });
    const result = await act(() => actions.closeProject());
    expect(result.outcome).toBe("unsaved");
    expect(result.outcome === "unsaved" ? result.dirty.map((doc) => doc.id) : []).toEqual([CLASS_ID]);
  });
});
