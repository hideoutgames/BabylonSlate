import { act, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { documentId, type DocumentRef, type SerializedGraph } from "@haptic/core";
import { createProjectAsset } from "../lib/create-project-asset";
import { installMemoryOpfs, unmountDocumentProvider } from "../testing/real-document-provider";
import { useDocumentStateProbe, type DocumentStateProbe } from "../testing/document-state-probe";
import { DocumentProvider, useDocumentActions, type DocumentActions } from "./document-context";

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

const seen: { actions: DocumentActions | null; documents: DocumentStateProbe | null } = { actions: null, documents: null };

function Probe() {
  seen.actions = useDocumentActions();
  seen.documents = useDocumentStateProbe();
  return null;
}

function documents(): DocumentStateProbe {
  if (!seen.documents) throw new Error("DocumentProvider has not rendered.");
  return seen.documents;
}

const ref = (kind: DocumentRef["kind"], path: string): DocumentRef => ({ kind, path, label: path.split("/").pop() ?? path });

function content<T>(id: string): T {
  const doc = documents().openDocuments.find((entry) => entry.id === id);
  if (!doc?.content) throw new Error(`${id} is not open.`);
  return doc.content as T;
}

/** A file's stored payload, not an open tab's content. */
async function stored(path: string): Promise<SerializedGraph & { members: unknown[] }> {
  const registry = documents().assetRegistry!;
  return (await registry.readAssetDocument(registry.getByPath(path)!.header.guid)).payload as never;
}

const dirty = (id: string) => documents().openDocuments.find((entry) => entry.id === id)?.dirty;

/** Coming back to the app: the foreground rescan that finds files changed outside the editor. */
async function foreground(): Promise<void> {
  const registry = documents().assetRegistry;
  act(() => { window.dispatchEvent(new CustomEvent("haptic:appstate", { detail: { isActive: false } })); });
  act(() => { window.dispatchEvent(new CustomEvent("haptic:appstate", { detail: { isActive: true } })); });
  await waitFor(() => expect(documents().assetRegistry).not.toBe(registry));
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}

type Variable = { id: string; name: string; defaultValue?: unknown };
const variable = (graph: SerializedGraph, id: string) => (graph.members as Variable[] | undefined)?.find((member) => member.id === id)?.defaultValue;

const RED = { id: "m-red", name: "Red", value: 0 };
const BLUE = { id: "m-blue", name: "Blue", value: 1 };
const GREEN = { id: "m-green", name: "Green", value: 2 };

/**
 * Enum Colors (Red, Blue, Green; ids m-red, m-blue, m-green), Structure Loadout with a Colors field, and two
 * saved Classes whose defaults use Blue by its id: Hero (open) and Villain (closed, an
 * Array of Loadouts). The Colors tab is open.
 */
async function openProject() {
  render(<DocumentProvider><Probe /></DocumentProvider>);
  await waitFor(() => expect(documents().homepageReady).toBe(true));
  const actions = seen.actions!;
  await act(() => actions.createEmptyProject("Enums", { kind: "2d" }));
  const registry = documents().assetRegistry!;
  const create = (type: "Enum" | "Structure" | "Class", name: string) =>
    act(() => createProjectAsset({ registry, rootId: "project", folderRelative: "", type, name, ...(type === "Class" ? { parentClass: "Actor" } : {}) }));
  const colors = await create("Enum", "Colors");
  const loadout = await create("Structure", "Loadout");
  const hero = await create("Class", "Hero");
  const villain = await create("Class", "Villain");
  act(() => actions.noteAssetsCreated());
  const ids = {
    colors: documentId({ kind: "enum", path: colors.path }),
    loadout: documentId({ kind: "structure", path: loadout.path }),
    hero: documentId({ kind: "graph", path: hero.path }),
    villain: documentId({ kind: "graph", path: villain.path }),
  };
  const enumGuid = colors.header.guid;
  await act(() => actions.openDocument(ref("enum", colors.path)));
  await act(() => actions.applyAssetDocumentChange(ids.colors, { ...content<object>(ids.colors), members: [RED, BLUE, GREEN] }));
  await act(() => actions.openDocument(ref("structure", loadout.path)));
  await act(() => actions.applyAssetDocumentChange(ids.loadout, { ...content<object>(ids.loadout), fields: [{ id: "tint", name: "Tint", typeId: "enum", typeClassId: enumGuid }] }));
  expect(await act(() => actions.saveAll())).toBe("saved");
  const addVariable = async (id: string, path: string, member: Record<string, unknown>) => {
    await act(() => actions.openDocument(ref("graph", path)));
    const graph = content<SerializedGraph>(id);
    await act(() => actions.applyGraphChange(id, { ...graph, members: [...(graph.members ?? []), { kind: "variable", ...member } as never] }));
  };
  await addVariable(ids.hero, hero.path, { id: "tint", name: "Tint", typeId: "enum", typeClassId: enumGuid, defaultValue: BLUE.id });
  await addVariable(ids.villain, villain.path, { id: "loadouts", name: "Loadouts", typeId: "struct", typeClassId: loadout.header.guid, container: "array",
    defaultValue: [{ tint: RED.id }, { tint: BLUE.id }] });
  expect(await act(() => actions.saveAll())).toBe("saved");
  act(() => actions.closeDocument(ids.villain));
  act(() => actions.setActiveDocument(ids.colors));
  return { actions, ids, enumGuid, paths: { colors: colors.path, hero: hero.path, villain: villain.path } };
}

beforeEach(installMemoryOpfs);

afterEach(async () => {
  await unmountDocumentProvider(seen.documents, seen.actions);
  seen.actions = null;
  seen.documents = null;
});

describe("rewriteTypeMemberValues", () => {
  it("sets a deleted member's values to the first member in an open Class, keeping its unsaved edits, and in a closed Class on disk", async () => {
    const { actions, ids, enumGuid, paths } = await openProject();
    // Hero has an unsaved edit the rewrite must keep.
    const hero = content<SerializedGraph>(ids.hero);
    await act(() => actions.applyGraphChange(ids.hero, { ...hero, members: [...(hero.members ?? []), { id: "extra", kind: "variable", name: "Extra", typeId: "int" } as never] }));
    // The Enum tab removes Blue as its own edit, then the values follow.
    await act(() => actions.applyAssetDocumentChange(ids.colors, { ...content<object>(ids.colors), members: [RED, GREEN] }));
    const outcome = await act(() => actions.rewriteTypeMemberValues({
      typeDocumentId: ids.colors, typeGuid: enumGuid, memberName: "Blue", change: { kind: "removeEnumMember", memberId: BLUE.id, replacement: RED.id },
    }));
    expect(outcome).toEqual({ assets: 2, keptMapKeys: 0 });

    expect(variable(content<SerializedGraph>(ids.hero), "tint")).toBe(RED.id);
    expect((content<SerializedGraph>(ids.hero).members as Variable[]).map((member) => member.id)).toEqual(["tint", "extra"]);
    expect(dirty(ids.hero)).toBe(true);
    const savedHero = await stored(paths.hero);
    expect(variable(savedHero, "tint")).toBe(RED.id);
    expect((savedHero.members as Variable[]).map((member) => member.id)).toEqual(["tint"]);
    const villain = await stored(paths.villain);
    expect(variable(villain, "loadouts")).toEqual([{ tint: RED.id }, { tint: RED.id }]);
    expect(await stored(paths.colors)).toMatchObject({ members: [RED, GREEN] });

    // Not undoable in the rewritten tab, nor in the Enum's: Undo would bring the member back without its values.
    act(() => actions.setActiveDocument(ids.hero));
    expect(documents().canUndoActiveDocument).toBe(false);
    act(() => actions.setActiveDocument(ids.colors));
    expect(documents().canUndoActiveDocument).toBe(false);
    // The editor's own writes: coming back to the app finds nothing changed outside it.
    await foreground();
    expect(documents().externalChangePrompt).toBeNull();
    // Its file lost the member at once, so the tab is saved with the delete.
    expect(dirty(ids.colors)).toBe(false);
    act(() => actions.undoActiveDocument());
    expect(content<{ members: unknown[] }>(ids.colors).members).toEqual([RED, GREEN]);
    expect(dirty(ids.colors)).toBe(false);
    // Edits after it are undone as usual, back to the delete.
    await act(() => actions.applyAssetDocumentChange(ids.colors, { ...content<object>(ids.colors), members: [GREEN, RED] }));
    act(() => actions.undoActiveDocument());
    expect(content<{ members: unknown[] }>(ids.colors).members).toEqual([RED, GREEN]);
    expect(documents().canUndoActiveDocument).toBe(false);
  });

  it("resets the value a Behaviour Tree holds of a closed Blackboard's key", async () => {
    const { actions, ids, enumGuid } = await openProject();
    const registry = documents().assetRegistry!;
    const create = (type: "Blackboard" | "BehaviourTree", name: string) => act(() => createProjectAsset({ registry, rootId: "project", folderRelative: "", type, name }));
    const board = await create("Blackboard", "Board"), hunt = await create("BehaviourTree", "Hunt");
    act(() => actions.noteAssetsCreated());
    const edit = async (kind: "blackboard" | "behaviour-tree", path: string, patch: object) => {
      const id = documentId({ kind, path });
      await act(() => actions.openDocument(ref(kind, path)));
      await act(() => actions.applyAssetDocumentChange(id, { ...content<object>(id), ...patch }));
      expect(await act(() => actions.saveAll())).toBe("saved");
      act(() => actions.closeDocument(id));
    };
    await edit("blackboard", board.path, { keys: [{ name: "Side", type: { kind: "enumRef", guid: enumGuid }, defaultValue: RED.id }] });
    await edit("behaviour-tree", hunt.path, { blackboardGuid: board.header.guid, nodes: [
      { id: "set", kind: "task", classId: "bt.task.setBlackboard", properties: { key: "Side", value: BLUE.id }, children: [], decorators: [], services: [] },
    ] });
    await act(() => actions.applyAssetDocumentChange(ids.colors, { ...content<object>(ids.colors), members: [RED, GREEN] }));
    await act(() => actions.rewriteTypeMemberValues({
      typeDocumentId: ids.colors, typeGuid: enumGuid, memberName: "Blue", change: { kind: "removeEnumMember", memberId: BLUE.id, replacement: RED.id },
    }));
    expect(await stored(hunt.path)).toMatchObject({ nodes: [{ properties: { key: "Side", value: RED.id } }] });
  });

  it("refuses while documents are read-only, before any file or tab changes, and rewrites once they are not", async () => {
    const { actions, ids, enumGuid, paths } = await openProject();
    const removeBlue = () => actions.rewriteTypeMemberValues({
      typeDocumentId: ids.colors, typeGuid: enumGuid, memberName: "Blue", change: { kind: "removeEnumMember", memberId: BLUE.id, replacement: RED.id },
    });
    // Play stopped at a breakpoint: the Enum tab refuses the removal, and its values must not follow it.
    let unlock!: () => void;
    act(() => { unlock = actions.lockAuthoring("Read-only while Play is stopped"); });
    try {
      expect(await act(() => actions.applyAssetDocumentChange(ids.colors, { ...content<object>(ids.colors), members: [RED, GREEN] }))).toBe(false);
      await act(() => expect(removeBlue()).rejects.toThrow("Read-only while Play is stopped"));
    } finally {
      act(() => unlock());
    }
    expect(await stored(paths.colors)).toMatchObject({ members: [RED, BLUE, GREEN] });
    // A refused rewrite changed nothing, so the Enum tab keeps its Undo history.
    act(() => actions.setActiveDocument(ids.colors));
    expect(documents().canUndoActiveDocument).toBe(true);
    expect(variable(await stored(paths.hero), "tint")).toBe(BLUE.id);
    expect(variable(await stored(paths.villain), "loadouts")).toEqual([{ tint: RED.id }, { tint: BLUE.id }]);
    expect(variable(content<SerializedGraph>(ids.hero), "tint")).toBe(BLUE.id);

    await act(() => actions.applyAssetDocumentChange(ids.colors, { ...content<object>(ids.colors), members: [RED, GREEN] }));
    expect(await act(removeBlue)).toEqual({ assets: 2, keptMapKeys: 0 });
    expect(variable(await stored(paths.hero), "tint")).toBe(RED.id);
    expect(await stored(paths.colors)).toMatchObject({ members: [RED, GREEN] });
  });

  it("writes nothing when no stored value uses the member, and leaves no Undo step that would bring it back", async () => {
    const { actions, ids, enumGuid, paths } = await openProject();
    // Hero held Green once: a step still does, though no document.
    const members = () => content<SerializedGraph>(ids.hero).members as Variable[];
    const edit = (next: unknown[]) => act(() => actions.applyGraphChange(ids.hero, { ...content<SerializedGraph>(ids.hero), members: next as never }));
    const tinted = (defaultValue: string) => members().map((member) => member.id === "tint" ? { ...member, defaultValue } : member);
    await edit(tinted(GREEN.id));
    await edit([...members(), { id: "extra", kind: "variable", name: "Extra", typeId: "int" }]);
    await edit(tinted(BLUE.id));
    expect(await act(() => actions.saveAll())).toBe("saved");
    act(() => actions.setActiveDocument(ids.hero));
    expect(documents().canUndoActiveDocument).toBe(true);
    act(() => actions.setActiveDocument(ids.colors));
    await act(() => actions.applyAssetDocumentChange(ids.colors, { ...content<object>(ids.colors), members: [RED, BLUE] }));
    const outcome = await act(() => actions.rewriteTypeMemberValues({
      typeDocumentId: ids.colors, typeGuid: enumGuid, memberName: "Green", change: { kind: "removeEnumMember", memberId: GREEN.id, replacement: RED.id },
    }));
    expect(outcome).toEqual({ assets: 0, keptMapKeys: 0 });
    // The delete is still only the Enum tab's unsaved edit, and cannot be undone, as the dialog that asked said.
    expect(await stored(paths.colors)).toMatchObject({ members: [RED, BLUE, GREEN] });
    expect(dirty(ids.colors)).toBe(true);
    expect(documents().canUndoActiveDocument).toBe(false);
    act(() => actions.setActiveDocument(ids.hero));
    expect(documents().canUndoActiveDocument).toBe(false);
  });
});
