import { act, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { documentId, type DocumentRef, type SerializedGraph } from "@haptic/core";
import { createProjectAsset } from "../lib/create-project-asset";
import { installMemoryOpfs, unmountDocumentProvider } from "../testing/real-document-provider";
import { useDocumentStateProbe, type DocumentStateProbe } from "../testing/document-state-probe";
import { SourceControlService } from "../services/source-control-service";
import { enumSwitchCasePinId } from "@haptic/scripting";
import { selectOptionPinId } from "@haptic/scripting-nodes";
import { DocumentProvider, useDocumentActions, useEditorShellState, type DocumentActions } from "./document-context";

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

const seen: { actions: DocumentActions | null; documents: DocumentStateProbe | null; notice: unknown } = { actions: null, documents: null, notice: null };

function Probe() {
  seen.actions = useDocumentActions();
  seen.documents = useDocumentStateProbe();
  seen.notice = useEditorShellState().undoHistoryNotice;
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

const members = (id: string) => content<{ members: unknown[] }>(id).members;

/** Undo of a delete that changed other files: it runs after their writes. */
async function undo(settled: () => void): Promise<void> {
  act(() => seen.actions!.undoActiveDocument());
  await waitFor(settled);
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}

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
  const removeBlue = () => actions.deleteTypeMember({
    typeDocumentId: ids.colors, typeGuid: enumGuid, memberName: "Blue", change: { kind: "removeEnumMember", memberId: BLUE.id, replacement: RED.id },
  });
  return { actions, ids, enumGuid, removeBlue, paths: { colors: colors.path, loadout: loadout.path, hero: hero.path, villain: villain.path } };
}

beforeEach(installMemoryOpfs);

afterEach(async () => {
  await unmountDocumentProvider(seen.documents, seen.actions);
  seen.actions = null;
  seen.documents = null;
});

describe("deleteTypeMember", () => {
  it("sets a deleted member's values to the first member in an open Class, keeping its unsaved edits, and in a closed Class on disk", async () => {
    const { actions, ids, enumGuid, paths } = await openProject();
    // Hero has an unsaved edit the rewrite must keep.
    const hero = content<SerializedGraph>(ids.hero);
    await act(() => actions.applyGraphChange(ids.hero, { ...hero, members: [...(hero.members ?? []), { id: "extra", kind: "variable", name: "Extra", typeId: "int" } as never] }));
    const outcome = await act(() => actions.deleteTypeMember({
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

    // The editor's own writes: coming back to the app finds nothing changed outside it. Its file lost the member at
    // once, so the Enum tab is saved with the delete.
    await foreground();
    expect(documents().externalChangePrompt).toBeNull();
    expect(dirty(ids.colors)).toBe(false);
    // The rewritten tab starts a new history: an old step would bring the value back alone.
    act(() => actions.setActiveDocument(ids.hero));
    expect(documents().canUndoActiveDocument).toBe(false);
  });

  it("undoes and redoes the delete with every value it changed, as one step of the Enum's tab, keeping edits made around it", async () => {
    const { actions, ids, paths, removeBlue } = await openProject();
    const hero = content<SerializedGraph>(ids.hero);
    await act(() => actions.applyGraphChange(ids.hero, { ...hero, members: [...(hero.members ?? []), { id: "extra", kind: "variable", name: "Extra", typeId: "int" } as never] }));
    await act(removeBlue);
    act(() => actions.setActiveDocument(ids.colors));
    for (let round = 0; round < 2; round += 1) {
      await undo(() => expect(members(ids.colors)).toEqual([RED, BLUE, GREEN]));
      expect(variable(content<SerializedGraph>(ids.hero), "tint")).toBe(BLUE.id);
      expect((content<SerializedGraph>(ids.hero).members as Variable[]).map((member) => member.id)).toEqual(["tint", "extra"]);
      // On disk too, the closed Class's list and the Enum's own file with them, and no unsaved edit went along.
      const savedHero = await stored(paths.hero);
      expect([variable(savedHero, "tint"), savedHero.members.length]).toEqual([BLUE.id, 1]);
      expect(variable(await stored(paths.villain), "loadouts")).toEqual([{ tint: RED.id }, { tint: BLUE.id }]);
      expect(await stored(paths.colors)).toMatchObject({ members: [RED, BLUE, GREEN] });
      expect([dirty(ids.colors), dirty(ids.hero)]).toEqual([false, true]);

      act(() => actions.redoActiveDocument());
      await waitFor(() => expect(members(ids.colors)).toEqual([RED, GREEN]));
      expect(variable(content<SerializedGraph>(ids.hero), "tint")).toBe(RED.id);
      expect(variable(await stored(paths.villain), "loadouts")).toEqual([{ tint: RED.id }, { tint: RED.id }]);
      expect(await stored(paths.colors)).toMatchObject({ members: [RED, GREEN] });
    }
    await foreground();
    expect(documents().externalChangePrompt).toBeNull();
    // The step before the delete is still there, after it.
    await undo(() => expect(members(ids.colors)).toEqual([RED, BLUE, GREEN]));
    act(() => actions.undoActiveDocument());
    expect(members(ids.colors)).toEqual([expect.objectContaining({ name: "None" })]);
  });

  it("keeps a value that was changed after the delete, and deletes it again with one set after the Undo", async () => {
    const { actions, ids, paths, removeBlue } = await openProject();
    await act(removeBlue);
    const setTint = async (defaultValue: string) => {
      await act(() => actions.applyGraphChange(ids.hero, { ...content<SerializedGraph>(ids.hero),
        members: (content<SerializedGraph>(ids.hero).members as Variable[]).map((member) => ({ ...member, defaultValue })) as never }));
      expect(await act(() => actions.saveAll())).toBe("saved");
    };
    await setTint(GREEN.id);
    act(() => actions.setActiveDocument(ids.colors));
    await undo(() => expect(members(ids.colors)).toEqual([RED, BLUE, GREEN]));
    expect(variable(await stored(paths.hero), "tint")).toBe(GREEN.id);
    expect(variable(await stored(paths.villain), "loadouts")).toEqual([{ tint: RED.id }, { tint: BLUE.id }]);
    await setTint(BLUE.id);
    act(() => actions.redoActiveDocument());
    await waitFor(() => expect(members(ids.colors)).toEqual([RED, GREEN]));
    expect(variable(await stored(paths.hero), "tint")).toBe(RED.id);
  });

  it.each([
    { what: "the tab had the replacement unsaved", file: BLUE.id, tab: RED.id, dirtyAfter: true },
    { what: "the tab had the member unsaved", file: GREEN.id, tab: BLUE.id, dirtyAfter: true },
    { what: "the tab had the member unsaved over the replacement", file: RED.id, tab: BLUE.id, dirtyAfter: true },
    { what: "the tab was saved after the delete", file: BLUE.id, tab: RED.id, saved: true, dirtyAfter: false },
    { what: "the tab with the member was saved after the delete", file: RED.id, tab: BLUE.id, saved: true, dirtyAfter: false },
    { what: "the tab's edits were discarded after the delete", file: BLUE.id, tab: GREEN.id, reopened: true, dirtyAfter: false },
  ])("gives the tab and its file each its own value back when $what", async ({ file, tab, saved = false, reopened = false, dirtyAfter }) => {
    const { actions, ids, paths, removeBlue } = await openProject();
    const tinted = (defaultValue: string) => act(() => actions.applyGraphChange(ids.hero, { ...content<SerializedGraph>(ids.hero),
      members: (content<SerializedGraph>(ids.hero).members as Variable[]).map((member) => ({ ...member, defaultValue })) as never }));
    await tinted(file);
    expect(await act(() => actions.saveAll())).toBe("saved");
    await tinted(tab);
    await act(removeBlue);
    // The delete left the tab as its file is, so only another edit makes Save write the tab.
    if (saved) {
      const graph = content<SerializedGraph>(ids.hero);
      await act(() => actions.applyGraphChange(ids.hero, { ...graph, members: [...(graph.members ?? []), { id: "extra", kind: "variable", name: "Extra", typeId: "int" } as never] }));
      expect(await act(() => actions.saveAll())).toBe("saved");
    }
    if (reopened) {
      act(() => actions.closeDocument(ids.hero));
      await act(() => actions.openDocument(ref("graph", paths.hero)));
    }
    act(() => actions.setActiveDocument(ids.colors));
    await undo(() => expect(members(ids.colors)).toEqual([RED, BLUE, GREEN]));
    expect({ tab: variable(content<SerializedGraph>(ids.hero), "tint"), file: variable(await stored(paths.hero), "tint") })
      .toEqual({ tab: reopened ? file : tab, file: saved ? tab : file });
    expect(dirty(ids.hero)).toBe(dirtyAfter);
  });

  it("restores a value beside an edit in the same list, and deletes one set while nothing used the member", async () => {
    const { actions, ids, enumGuid, removeBlue } = await openProject();
    const registry = documents().assetRegistry!;
    const board = await act(() => createProjectAsset({ registry, rootId: "project", folderRelative: "", type: "Blackboard", name: "Board" }));
    act(() => actions.noteAssetsCreated());
    const id = documentId({ kind: "blackboard", path: board.path });
    await act(() => actions.openDocument(ref("blackboard", board.path)));
    const setKeys = (side: string, ammo: number) => act(() => actions.applyAssetDocumentChange(id, { ...content<object>(id), keys: [
      { name: "Side", type: { kind: "enumRef", guid: enumGuid }, defaultValue: side }, { name: "Ammo", type: { kind: "int" }, defaultValue: ammo },
    ] }));
    const values = () => content<{ keys: Array<{ defaultValue: unknown }> }>(id).keys.map((key) => key.defaultValue);
    await setKeys(BLUE.id, 1);
    expect(await act(() => actions.saveAll())).toBe("saved");
    await act(removeBlue);
    await setKeys(RED.id, 2);
    act(() => actions.setActiveDocument(ids.colors));
    await undo(() => expect(members(ids.colors)).toEqual([RED, BLUE, GREEN]));
    expect(values()).toEqual([BLUE.id, 2]);

    // With every use gone, Redo writes nothing; Undo and Redo still follow a value set after that.
    const setAll = async (color: string) => {
      await setKeys(color, 2);
      for (const [hero, value] of [[ids.hero, color], [ids.villain, [{ tint: color }]]] as const) {
        if (hero === ids.villain) await act(() => actions.openDocument(ref("graph", documents().assetRegistry!.list().find((asset) => asset.header.name === "Villain")!.path)));
        await act(() => actions.applyGraphChange(hero, { ...content<SerializedGraph>(hero),
          members: (content<SerializedGraph>(hero).members as Variable[]).map((member) => ({ ...member, defaultValue: value })) as never }));
      }
      expect(await act(() => actions.saveAll())).toBe("saved");
      act(() => actions.setActiveDocument(ids.colors));
    };
    const redo = async () => {
      act(() => actions.redoActiveDocument());
      await waitFor(() => expect(members(ids.colors)).toEqual([RED, GREEN]));
    };
    await setAll(GREEN.id);
    await redo();
    await undo(() => expect(members(ids.colors)).toEqual([RED, BLUE, GREEN]));
    await setAll(BLUE.id);
    await redo();
    expect(variable(content<SerializedGraph>(ids.hero), "tint")).toBe(RED.id);
    expect(values()).toEqual([RED.id, 2]);
  });

  it("puts back the wires of the member's pins, where they were", async () => {
    const { actions, ids, enumGuid, paths, removeBlue } = await openProject();
    const node = (id: string, type: string, data: object = {}) => ({ id, type, position: { x: 0, y: 0 }, data });
    const wire = (id: string, source: string, sourceHandle: string, target: string, targetHandle: string) => ({ id, source, sourceHandle, target, targetHandle });
    const run = wire("run", "switch", enumSwitchCasePinId(BLUE.id), "log", "execIn");
    const pick = wire("pick", "value", "out", "select", selectOptionPinId(BLUE.id));
    const keep = wire("keep", "switch", enumSwitchCasePinId(RED.id), "log", "execIn");
    await act(() => actions.applyGraphChange(ids.hero, { ...content<SerializedGraph>(ids.hero), nodes: [
      node("switch", "enum.switch", { enumGuid, members: [RED, BLUE, GREEN] }), node("select", "enum.select", { enumGuid, members: [RED, BLUE, GREEN] }),
      node("value", "math.add"), node("log", "debug.log"),
    ] as never, edges: [run, pick, keep] }));
    expect(await act(() => actions.saveAll())).toBe("saved");
    const wires = (graph: SerializedGraph) => graph.edges.map((edge) => edge.id);
    await act(removeBlue);
    expect(wires(content<SerializedGraph>(ids.hero))).toEqual(["keep"]);
    act(() => actions.setActiveDocument(ids.colors));
    await undo(() => expect(members(ids.colors)).toEqual([RED, BLUE, GREEN]));
    expect(wires(content<SerializedGraph>(ids.hero))).toEqual(["run", "pick", "keep"]);
    expect(wires(await stored(paths.hero))).toEqual(["run", "pick", "keep"]);
  });

  it("changes nothing when an asset it would put back is locked, says so, and undoes once it is not", async () => {
    const { actions, ids, paths, removeBlue } = await openProject();
    await act(removeBlue);
    act(() => actions.setActiveDocument(ids.colors));
    const refuse = vi.spyOn(SourceControlService.prototype, "refuseIfTheirs").mockImplementation((path) => path === paths.villain ? "Locked by Ada" : null);
    try {
      act(() => actions.undoActiveDocument());
      await waitFor(() => expect(seen.notice).toMatchObject({ documentId: ids.colors, refused: { direction: "undo", reason: `${paths.villain}: Locked by Ada` } }));
    } finally {
      refuse.mockRestore();
    }
    expect(members(ids.colors)).toEqual([RED, GREEN]);
    expect(variable(content<SerializedGraph>(ids.hero), "tint")).toBe(RED.id);
    expect(variable(await stored(paths.hero), "tint")).toBe(RED.id);
    await undo(() => expect(members(ids.colors)).toEqual([RED, BLUE, GREEN]));
    expect(variable(await stored(paths.hero), "tint")).toBe(BLUE.id);
  });

  it("does not put a wire back onto an input wired since, or to a node that is gone", async () => {
    const { actions, ids, paths } = await openProject();
    const structGuid = documents().assetRegistry!.getByPath(paths.loadout)!.header.guid;
    const node = (id: string, type: string, data: object = {}) => ({ id, type, position: { x: 0, y: 0 }, data });
    const wire = (id: string, source: string, target: string, targetHandle: string) => ({ id, source, sourceHandle: source === "break" ? "tint" : "out", target, targetHandle });
    const nodes = [node("break", "struct.break", { structGuid }), node("other", "math.add"), node("free", "math.add"), node("taken", "math.add"), node("gone", "math.add")];
    const graph = (next: object[], edges: object[]) => act(() => actions.applyGraphChange(ids.hero, { ...content<SerializedGraph>(ids.hero), nodes: next as never, edges: edges as never }));
    await graph(nodes, [wire("w1", "break", "free", "a"), wire("w2", "break", "taken", "a"), wire("w3", "break", "gone", "a")]);
    expect(await act(() => actions.saveAll())).toBe("saved");
    act(() => actions.setActiveDocument(ids.loadout));
    await act(() => actions.deleteTypeMember({ typeDocumentId: ids.loadout, typeGuid: structGuid, memberName: "Tint", change: { kind: "removeStructField", fieldId: "tint" } }));
    expect(content<SerializedGraph>(ids.hero).edges).toEqual([]);
    await graph(nodes.slice(0, 4), [wire("new", "other", "taken", "a")]);
    await undo(() => expect(content<{ fields: unknown[] }>(ids.loadout).fields).toHaveLength(1));
    expect(content<SerializedGraph>(ids.hero).edges.map((edge) => edge.id)).toEqual(["w1", "new"]);
  });

  it("undoes the delete after the Enum's tab was closed and opened again", async () => {
    const { actions, ids, paths, removeBlue } = await openProject();
    await act(removeBlue);
    act(() => actions.closeDocument(ids.colors));
    await act(() => actions.openDocument(ref("enum", paths.colors)));
    await undo(() => expect(members(ids.colors)).toEqual([RED, BLUE, GREEN]));
    expect(variable(await stored(paths.villain), "loadouts")).toEqual([{ tint: RED.id }, { tint: BLUE.id }]);
  });

  it("deletes a Structure's field from every stored value, and Undo brings the field back with each value it had", async () => {
    const { actions, ids, paths } = await openProject();
    act(() => actions.setActiveDocument(ids.loadout));
    const fields = () => content<{ fields: Array<{ id: string }> }>(ids.loadout).fields.map((field) => field.id);
    const structGuid = documents().assetRegistry!.getByPath(paths.loadout)!.header.guid;
    await act(() => actions.deleteTypeMember({ typeDocumentId: ids.loadout, typeGuid: structGuid, memberName: "Tint", change: { kind: "removeStructField", fieldId: "tint" } }));
    expect(fields()).toEqual([]);
    expect(variable(await stored(paths.villain), "loadouts")).toEqual([{}, {}]);
    await undo(() => expect(fields()).toEqual(["tint"]));
    expect(variable(await stored(paths.villain), "loadouts")).toEqual([{ tint: RED.id }, { tint: BLUE.id }]);
    expect(await stored(paths.loadout)).toMatchObject({ fields: [{ id: "tint" }] });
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
    await act(() => actions.deleteTypeMember({
      typeDocumentId: ids.colors, typeGuid: enumGuid, memberName: "Blue", change: { kind: "removeEnumMember", memberId: BLUE.id, replacement: RED.id },
    }));
    expect(await stored(hunt.path)).toMatchObject({ nodes: [{ properties: { key: "Side", value: RED.id } }] });
  });

  it("refuses while documents are read-only, before any file or tab changes, and rewrites once they are not", async () => {
    const { actions, ids, paths, removeBlue } = await openProject();
    // Play stopped at a breakpoint.
    let unlock!: () => void;
    act(() => { unlock = actions.lockAuthoring("Read-only while Play is stopped"); });
    try {
      await act(() => expect(removeBlue()).rejects.toThrow("Read-only while Play is stopped"));
    } finally {
      act(() => unlock());
    }
    expect(await stored(paths.colors)).toMatchObject({ members: [RED, BLUE, GREEN] });
    expect(members(ids.colors)).toEqual([RED, BLUE, GREEN]);
    act(() => actions.setActiveDocument(ids.colors));
    expect(documents().canUndoActiveDocument).toBe(true);
    expect(variable(await stored(paths.hero), "tint")).toBe(BLUE.id);
    expect(variable(await stored(paths.villain), "loadouts")).toEqual([{ tint: RED.id }, { tint: BLUE.id }]);
    expect(variable(content<SerializedGraph>(ids.hero), "tint")).toBe(BLUE.id);

    expect(await act(removeBlue)).toEqual({ assets: 2, keptMapKeys: 0 });
    expect(variable(await stored(paths.hero), "tint")).toBe(RED.id);
    expect(await stored(paths.colors)).toMatchObject({ members: [RED, GREEN] });
  });

  it("writes nothing when no stored value uses the member, and leaves no other tab a step that would bring it back", async () => {
    const { actions, ids, enumGuid, paths } = await openProject();
    // Hero held Green once: a step still does, though no document.
    const heroMembers = () => content<SerializedGraph>(ids.hero).members as Variable[];
    const edit = (next: unknown[]) => act(() => actions.applyGraphChange(ids.hero, { ...content<SerializedGraph>(ids.hero), members: next as never }));
    const tinted = (defaultValue: string) => heroMembers().map((member) => member.id === "tint" ? { ...member, defaultValue } : member);
    await edit(tinted(GREEN.id));
    await edit([...heroMembers(), { id: "extra", kind: "variable", name: "Extra", typeId: "int" }]);
    await edit(tinted(BLUE.id));
    expect(await act(() => actions.saveAll())).toBe("saved");
    act(() => actions.setActiveDocument(ids.hero));
    expect(documents().canUndoActiveDocument).toBe(true);
    act(() => actions.setActiveDocument(ids.colors));
    const outcome = await act(() => actions.deleteTypeMember({
      typeDocumentId: ids.colors, typeGuid: enumGuid, memberName: "Green", change: { kind: "removeEnumMember", memberId: GREEN.id, replacement: RED.id },
    }));
    expect(outcome).toEqual({ assets: 0, keptMapKeys: 0 });
    // The delete is only the Enum tab's unsaved edit, undone as any other.
    expect(members(ids.colors)).toEqual([RED, BLUE]);
    expect(await stored(paths.colors)).toMatchObject({ members: [RED, BLUE, GREEN] });
    expect(dirty(ids.colors)).toBe(true);
    await undo(() => expect(members(ids.colors)).toEqual([RED, BLUE, GREEN]));
    expect(dirty(ids.colors)).toBe(false);
    act(() => actions.setActiveDocument(ids.hero));
    expect(documents().canUndoActiveDocument).toBe(false);
  });
});
