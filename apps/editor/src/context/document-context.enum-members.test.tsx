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

/**
 * Enum Colors (Red, Blue, Green), Structure Loadout with a Colors field, and two
 * saved Classes whose defaults use Blue: Hero (open) and Villain (closed, an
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
  await act(() => actions.applyAssetDocumentChange(ids.colors, { ...content<object>(ids.colors), members: [{ name: "Red", value: 0 }, { name: "Blue", value: 1 }, { name: "Green", value: 2 }] }));
  await act(() => actions.openDocument(ref("structure", loadout.path)));
  await act(() => actions.applyAssetDocumentChange(ids.loadout, { ...content<object>(ids.loadout), fields: [{ id: "tint", name: "Tint", typeId: "enum", typeClassId: enumGuid }] }));
  expect(await act(() => actions.saveAll())).toBe("saved");
  const addVariable = async (id: string, path: string, member: Record<string, unknown>) => {
    await act(() => actions.openDocument(ref("graph", path)));
    const graph = content<SerializedGraph>(id);
    await act(() => actions.applyGraphChange(id, { ...graph, members: [...(graph.members ?? []), { kind: "variable", ...member } as never] }));
  };
  await addVariable(ids.hero, hero.path, { id: "tint", name: "Tint", typeId: "enum", typeClassId: enumGuid, defaultValue: "Blue" });
  await addVariable(ids.villain, villain.path, { id: "loadouts", name: "Loadouts", typeId: "struct", typeClassId: loadout.header.guid, container: "array",
    defaultValue: [{ Tint: "Red" }, { Tint: "Blue" }] });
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

describe("rewriteEnumMemberValues", () => {
  it("sets a deleted member's values to the first member in an open Class, keeping its unsaved edits, and in a closed Class on disk", async () => {
    const { actions, ids, enumGuid, paths } = await openProject();
    // Hero has an unsaved edit the rewrite must keep.
    const hero = content<SerializedGraph>(ids.hero);
    await act(() => actions.applyGraphChange(ids.hero, { ...hero, members: [...(hero.members ?? []), { id: "extra", kind: "variable", name: "Extra", typeId: "int" } as never] }));
    // The Enum tab removes Blue as its own edit, then the values follow.
    await act(() => actions.applyAssetDocumentChange(ids.colors, { ...content<object>(ids.colors), members: [{ name: "Red", value: 0 }, { name: "Green", value: 2 }] }));
    const outcome = await act(() => actions.rewriteEnumMemberValues({
      enumDocumentId: ids.colors, enumGuid, memberName: "Blue", change: { kind: "remove", replacement: "Red" },
    }));
    expect(outcome).toEqual({ assets: 2, keptMapKeys: 0 });

    expect(variable(content<SerializedGraph>(ids.hero), "tint")).toBe("Red");
    expect((content<SerializedGraph>(ids.hero).members as Variable[]).map((member) => member.id)).toEqual(["tint", "extra"]);
    expect(dirty(ids.hero)).toBe(true);
    const savedHero = await stored(paths.hero);
    expect(variable(savedHero, "tint")).toBe("Red");
    expect((savedHero.members as Variable[]).map((member) => member.id)).toEqual(["tint"]);
    const villain = await stored(paths.villain);
    expect(variable(villain, "loadouts")).toEqual([{ Tint: "Red" }, { Tint: "Red" }]);
    expect(await stored(paths.colors)).toMatchObject({ members: [{ name: "Red", value: 0 }, { name: "Green", value: 2 }] });

    // Not undoable in the rewritten tab; the delete stays the Enum tab's own Undo step.
    act(() => actions.setActiveDocument(ids.hero));
    expect(documents().canUndoActiveDocument).toBe(false);
    act(() => actions.setActiveDocument(ids.colors));
    expect(documents().canUndoActiveDocument).toBe(true);
    // The editor's own writes: coming back to the app finds nothing changed outside it.
    await foreground();
    expect(documents().externalChangePrompt).toBeNull();
  });

  it("has values follow a renamed member and clears the Enum tab's Undo", async () => {
    const { actions, ids, enumGuid, paths } = await openProject();
    await act(() => actions.applyAssetDocumentChange(ids.colors, { ...content<object>(ids.colors), members: [{ name: "Red", value: 0 }, { name: "Navy", value: 1 }, { name: "Green", value: 2 }] }));
    const outcome = await act(() => actions.rewriteEnumMemberValues({
      enumDocumentId: ids.colors, enumGuid, memberName: "Blue", change: { kind: "rename", name: "Navy" },
    }));
    expect(outcome).toEqual({ assets: 2, keptMapKeys: 0 });
    expect(variable(content<SerializedGraph>(ids.hero), "tint")).toBe("Navy");
    expect(dirty(ids.hero)).toBe(false);
    const villain = await stored(paths.villain);
    expect(variable(villain, "loadouts")).toEqual([{ Tint: "Red" }, { Tint: "Navy" }]);
    expect(await stored(paths.colors)).toMatchObject({ members: [{ name: "Red", value: 0 }, { name: "Navy", value: 1 }, { name: "Green", value: 2 }] });
    // Undoing the rename alone would leave the values naming no member.
    expect(documents().canUndoActiveDocument).toBe(false);
  });

  it("writes nothing when no stored value uses the member", async () => {
    const { actions, ids, enumGuid, paths } = await openProject();
    await act(() => actions.applyAssetDocumentChange(ids.colors, { ...content<object>(ids.colors), members: [{ name: "Red", value: 0 }, { name: "Blue", value: 1 }] }));
    const outcome = await act(() => actions.rewriteEnumMemberValues({
      enumDocumentId: ids.colors, enumGuid, memberName: "Green", change: { kind: "remove", replacement: "Red" },
    }));
    expect(outcome).toEqual({ assets: 0, keptMapKeys: 0 });
    // The delete is still only the Enum tab's unsaved, undoable edit.
    expect(await stored(paths.colors)).toMatchObject({ members: [{ name: "Red", value: 0 }, { name: "Blue", value: 1 }, { name: "Green", value: 2 }] });
    expect(documents().canUndoActiveDocument).toBe(true);
  });
});
