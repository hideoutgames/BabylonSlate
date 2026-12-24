import { act, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONTENT_BROWSER_ID, documentId, normalizeCodeAsset, type CodeAssetPayload, type DocumentRef } from "@haptic/core";
import { decodeAssetDocument } from "@haptic/assets";
import { OpfsStorageAdapter } from "@haptic/vfs";
import { createProjectAsset } from "../lib/create-project-asset";
import { installMemoryOpfs, unmountDocumentProvider } from "../testing/real-document-provider";
import { useDocumentStateProbe, type DocumentStateProbe } from "../testing/document-state-probe";
import { ProjectService } from "../services/project-service";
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

const ASSET = "assets/Mover.code.hasset";
const SOURCE = "assets/Mover.ts";
const CODE_ID = documentId({ kind: "code", path: ASSET });
const CODE_REF: DocumentRef = { kind: "code", path: ASSET, label: "Mover" };
const decoder = new TextDecoder();

/** A project with a saved Code asset `Mover`, its tab open. */
async function openCodeProject(): Promise<DocumentActions> {
  render(<DocumentProvider><Probe /></DocumentProvider>);
  await waitFor(() => expect(documents().homepageReady).toBe(true));
  const actions = seen.actions!;
  await act(() => actions.createEmptyProject("Code", { kind: "2d" }));
  await act(() => createProjectAsset({ registry: documents().assetRegistry!, rootId: "project", folderRelative: "", type: "Code", name: "Mover", parentClass: "Actor" }));
  act(() => actions.noteAssetsCreated());
  // As after New Asset and Save All: the change snapshot holds the new files.
  await act(() => actions.saveAll());
  await act(() => actions.openDocument(CODE_REF));
  return actions;
}

function openCode(): CodeAssetPayload {
  const doc = documents().openDocuments.find((entry) => entry.id === CODE_ID);
  if (!doc?.content) throw new Error("The Code tab is not open.");
  return normalizeCodeAsset(doc.content);
}

function codeDirty(): boolean {
  return documents().openDocuments.find((entry) => entry.id === CODE_ID)!.dirty;
}

/** The project folder as another app (an IDE) sees it. */
async function outside(): Promise<OpfsStorageAdapter> {
  const storage = new OpfsStorageAdapter();
  await storage.openDocumentsProject("Code");
  return storage;
}

/** An external editor saves the `.ts`, a moment after anything the editor wrote. */
async function editOutside(text: string): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 5));
  await (await outside()).writeText(SOURCE, text);
}

/** Coming back to the app: the foreground rescan. */
async function foreground(): Promise<void> {
  const registry = documents().assetRegistry;
  act(() => { window.dispatchEvent(new CustomEvent("haptic:appstate", { detail: { isActive: false } })); });
  act(() => { window.dispatchEvent(new CustomEvent("haptic:appstate", { detail: { isActive: true } })); });
  await waitFor(() => expect(documents().assetRegistry).not.toBe(registry));
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}

/** Asset folder writes (`assets/…`) made while `work` runs. */
async function assetWrites(work: () => Promise<unknown>): Promise<string[]> {
  const binary = vi.spyOn(OpfsStorageAdapter.prototype, "writeBinary");
  const text = vi.spyOn(OpfsStorageAdapter.prototype, "writeText");
  try {
    await work();
    return [...binary.mock.calls, ...text.mock.calls].map(([path]) => path)
      .filter((path) => path.startsWith("assets/") && !path.startsWith("assets/.blobs/"));
  } finally {
    binary.mockRestore();
    text.mockRestore();
  }
}

beforeEach(installMemoryOpfs);

afterEach(async () => {
  await unmountDocumentProvider(seen.documents, seen.actions);
  seen.actions = null;
  seen.documents = null;
});

describe("Code documents and their .ts file", () => {
  it("opens from the .ts, and a source edit saves the .ts alone", async () => {
    const actions = await openCodeProject();
    const disk = await outside();
    expect(openCode().source).toBe(await disk.readText(SOURCE));
    expect((await decodeAssetDocument(await disk.readBinary(ASSET))).payload).toEqual({});

    // The first save stamps the members New Asset left out of the header; a body edit then writes the .ts alone.
    await act(() => actions.applyAssetDocumentChange(CODE_ID, { ...openCode(), source: `${openCode().source}// first\n` }));
    await act(() => actions.saveAll());
    const edited = openCode().source.replace("super.tick(deltaSeconds);", "super.tick(deltaSeconds);\n    this.log(deltaSeconds);");
    await act(() => actions.applyAssetDocumentChange(CODE_ID, { ...openCode(), source: edited }));
    expect(await assetWrites(() => act(() => actions.saveAll()))).toEqual([SOURCE]);
    expect(await disk.readText(SOURCE)).toBe(edited);
  });

  it("rewrites the .code.hasset only when its header changes: a new parent writes the .ts, then the header", async () => {
    const actions = await openCodeProject();
    await act(() => actions.applyAssetDocumentChange(CODE_ID, { source: `${openCode().source}// first\n` }));
    await act(() => actions.saveAll());
    await act(() => actions.applyAssetDocumentChange(CODE_ID, { source: openCode().source.replace("extends Actor", "extends GameInstance") }));
    expect(await assetWrites(() => act(() => actions.saveAll()))).toEqual([SOURCE, ASSET]);
    expect(documents().assetRegistry!.getByPath(ASSET)!.header.parentClass).toBe("GameInstance");
  });

  it("takes an outside edit into a clean tab without asking, and never takes its own save for one", async () => {
    const actions = await openCodeProject();
    await act(() => actions.applyAssetDocumentChange(CODE_ID, { ...openCode(), source: `${openCode().source}// saved here\n` }));
    await act(() => actions.saveAll());
    await foreground();
    expect(documents().externalChangePrompt).toBeNull();
    expect(openCode().source.endsWith("// saved here\n")).toBe(true);

    await editOutside("export default class Mover extends Actor {\n  beginPlay() {}\n}\n");
    await foreground();
    await waitFor(() => expect(openCode().source).toBe("export default class Mover extends Actor {\n  beginPlay() {}\n}\n"));
    expect(codeDirty()).toBe(false);
    expect(documents().externalChangePrompt).toBeNull();
  });

  it("keeps unsaved edits when the .ts changed outside: nothing overwrites the file until Keep Edits", async () => {
    const actions = await openCodeProject();
    const mine = `${openCode().source}// mine\n`;
    await act(() => actions.applyAssetDocumentChange(CODE_ID, { ...openCode(), source: mine }));
    await editOutside("export default class Mover extends Actor {} // theirs\n");

    // A save before any rescan noticed (Auto-Save) leaves the file and the edit alone, says it did not save, and asks.
    expect(await act(() => actions.saveAll())).toBe("source-changed");
    expect(await (await outside()).readText(SOURCE)).toBe("export default class Mover extends Actor {} // theirs\n");
    expect(codeDirty()).toBe(true);
    await waitFor(() => expect(documents().externalChangePrompt).toMatchObject({ kind: "dirty-disk", dirtyChangedPaths: [ASSET] }));

    await act(async () => { actions.dismissExternalChange(); await new Promise((resolve) => setTimeout(resolve, 0)); });
    await act(() => actions.saveAll());
    expect(await (await outside()).readText(SOURCE)).toBe(mine);
    expect(codeDirty()).toBe(false);
  });

  it("never overwrites a .ts an external editor saves while the editor writes it, and saves the other documents", async () => {
    const actions = await openCodeProject();
    await act(() => createProjectAsset({ registry: documents().assetRegistry!, rootId: "project", folderRelative: "", type: "Code", name: "Walker", parentClass: "Actor" }));
    act(() => actions.noteAssetsCreated());
    await act(() => actions.saveAll());
    const walkerRef: DocumentRef = { kind: "code", path: "assets/Walker.code.hasset", label: "Walker" };
    await act(() => actions.openDocument(walkerRef));
    const walker = () => documents().openDocuments.find((entry) => entry.id === documentId(walkerRef))!;
    const mine = `${openCode().source}// mine\n`;
    await act(() => actions.applyAssetDocumentChange(CODE_ID, { ...openCode(), source: mine }));
    await act(() => actions.applyAssetDocumentChange(documentId(walkerRef), { source: `${normalizeCodeAsset(walker().content).source}// walks\n` }));

    // The IDE saves Mover.ts after the editor checked the file and before its write reaches the disk.
    const write = OpfsStorageAdapter.prototype.writeBinary;
    let raced = false;
    const spy = vi.spyOn(OpfsStorageAdapter.prototype, "writeBinary").mockImplementation(async function (this: OpfsStorageAdapter, path, data, options) {
      if (path === SOURCE && !raced) {
        raced = true;
        await editOutside("export default class Mover extends Actor {} // theirs\n");
      }
      return write.call(this, path, data, options);
    });
    try {
      await act(() => actions.saveAll());
    } finally {
      spy.mockRestore();
    }
    expect(raced).toBe(true);
    expect(await (await outside()).readText(SOURCE)).toBe("export default class Mover extends Actor {} // theirs\n");
    expect(codeDirty()).toBe(true);
    expect(openCode().source).toBe(mine);
    await waitFor(() => expect(documents().externalChangePrompt).toMatchObject({ kind: "dirty-disk", dirtyChangedPaths: [ASSET] }));
    // The other Code document saved.
    expect(walker().dirty).toBe(false);
    expect((await (await outside()).readText("assets/Walker.ts")).endsWith("// walks\n")).toBe(true);
  });

  it("takes a rescan's report of its own write for no change: no prompt, no reload", async () => {
    const actions = await openCodeProject();
    await new Promise((resolve) => setTimeout(resolve, 5));
    await (await outside()).remove(SOURCE);
    await foreground();
    await waitFor(() => expect(openCode().sourceMissing).toBe(true));
    // Create From Template writes the file at once, as a save does, without a Save All to retake the change snapshot.
    await act(() => actions.restoreCodeSource(CODE_ID, "export default class Mover extends Actor {}\n"));
    const mine = "export default class Mover extends Actor {} // mine\n";
    await act(() => actions.applyAssetDocumentChange(CODE_ID, { ...openCode(), source: mine }));

    // What the desktop folder watch starts when it sees the write.
    await foreground();
    expect(documents().externalChangePrompt).toBeNull();
    expect(openCode().source).toBe(mine);
    expect(codeDirty()).toBe(true);
  });

  it.each([
    { reader: "a Class delete that only reads it", parent: "Actor" },
    { reader: "a Class delete that saves it with its new Parent", parent: "Gone" },
  ])("still asks about an outside edit of the .ts after $reader", async ({ parent }) => {
    const actions = await openCodeProject();
    const create = (name: string) => act(() => createProjectAsset({ registry: documents().assetRegistry!, rootId: "project", folderRelative: "", type: "Class", name, parentClass: "Actor" }));
    const [gone, kept] = [await create("Gone"), await create("Kept")];
    act(() => actions.noteAssetsCreated());
    await act(() => actions.applyAssetDocumentChange(CODE_ID, { ...openCode(), source: openCode().source.replace("extends Actor", `extends ${parent}`) }));
    expect(await act(() => actions.saveAll())).toBe("saved");
    expect(documents().assetRegistry!.getByPath(ASSET)!.header.parentClass).toBe(parent);
    const mine = `${openCode().source}// mine\n`;
    await act(() => actions.applyAssetDocumentChange(CODE_ID, { ...openCode(), source: mine }));
    const theirs = `export default class Mover extends ${parent} {} // theirs\n`;
    await editOutside(theirs);

    // It reads every asset of the project for references to the Class, the open Code asset included.
    await act(() => actions.replaceClassReferencesBeforeDelete([{ guid: gone.header.guid, classId: "Gone", replacement: { guid: kept.header.guid, classId: "Kept" } }], new Set([gone.header.guid])));

    expect(await act(() => actions.saveAll())).toBe("source-changed");
    // The delete wrote its replacement into the file's text, over the outside edit it read, and into the tab's own text.
    const followed = (source: string) => source.replace("extends Gone", "extends Kept");
    expect(await (await outside()).readText(SOURCE)).toBe(followed(theirs));
    expect(openCode().source).toBe(followed(mine));
    expect(codeDirty()).toBe(true);
    await waitFor(() => expect(documents().externalChangePrompt).toMatchObject({ kind: "dirty-disk", dirtyChangedPaths: [ASSET] }));
  });

  it.each(["open with unsaved edits", "closed"])("renames a Class in a .ts edited outside, with its tab %s", async (tab) => {
    const actions = await openCodeProject();
    const hero = await act(() => createProjectAsset({ registry: documents().assetRegistry!, rootId: "project", folderRelative: "", type: "Class", name: "Hero", parentClass: "Actor" }));
    act(() => actions.noteAssetsCreated());
    await act(() => actions.applyAssetDocumentChange(CODE_ID, { ...openCode(), source: openCode().source.replace("extends Actor", "extends Hero") }));
    expect(await act(() => actions.saveAll())).toBe("saved");
    const open = tab !== "closed";
    const mine = `${openCode().source}// mine\n`;
    if (open) await act(() => actions.applyAssetDocumentChange(CODE_ID, { ...openCode(), source: mine }));
    else act(() => actions.closeDocument(CODE_ID));
    await editOutside("export default class Mover extends Hero {} // theirs\n");

    await act(() => actions.renameAsset(hero.header.guid, "Champion"));

    // The file keeps the outside edit, never the tab's text, and only its Class name follows.
    const theirs = "export default class Mover extends Champion {} // theirs\n";
    expect(await (await outside()).readText(SOURCE)).toBe(theirs);
    if (!open) {
      await act(() => actions.openDocument(CODE_REF));
      expect(openCode().source).toBe(theirs);
      return;
    }
    expect(await act(() => actions.saveAll())).toBe("source-changed");
    expect(await (await outside()).readText(SOURCE)).toBe(theirs);
    expect(openCode().source).toBe(mine.replace("extends Hero", "extends Champion"));
    expect(codeDirty()).toBe(true);
    await waitFor(() => expect(documents().externalChangePrompt).toMatchObject({ kind: "dirty-disk", dirtyChangedPaths: [ASSET] }));
  });

  it.each(["renamed", "deleted"])("shows an outside edit in a clean tab once the Class its .ts names is %s", async (change) => {
    const actions = await openCodeProject();
    const create = (name: string) => act(() => createProjectAsset({ registry: documents().assetRegistry!, rootId: "project", folderRelative: "", type: "Class", name, parentClass: "Actor" }));
    const [hero, kept] = [await create("Hero"), await create("Kept")];
    act(() => actions.noteAssetsCreated());
    await act(() => actions.applyAssetDocumentChange(CODE_ID, { ...openCode(), source: openCode().source.replace("extends Actor", "extends Hero") }));
    expect(await act(() => actions.saveAll())).toBe("saved");
    await editOutside("export default class Mover extends Hero {} // theirs\n");

    if (change === "renamed") await act(() => actions.renameAsset(hero.header.guid, "Champion"));
    else await act(() => actions.replaceClassReferencesBeforeDelete([{ guid: hero.header.guid, classId: "Hero", replacement: { guid: kept.header.guid, classId: "Kept" } }], new Set([hero.header.guid])));

    // The operation wrote the file, so no rescan reports the outside edit any more.
    const theirs = `export default class Mover extends ${change === "renamed" ? "Champion" : "Kept"} {} // theirs\n`;
    expect(await (await outside()).readText(SOURCE)).toBe(theirs);
    expect(openCode().source).toBe(theirs);
    expect(codeDirty()).toBe(false);
    expect(documents().externalChangePrompt).toBeNull();
  });

  describe("an outside edit of a .ts whose Class is being renamed", () => {
    const theirs = (parent: string) => `export default class Mover extends ${parent} {} // theirs\n`;

    /** Mover extends Hero, saved, its tab clean; `whileReading` runs after the rename has read the file again for the tab. */
    async function renameHero(whileReading: (actions: DocumentActions) => void): Promise<DocumentActions> {
      const actions = await openCodeProject();
      const hero = await act(() => createProjectAsset({ registry: documents().assetRegistry!, rootId: "project", folderRelative: "", type: "Class", name: "Hero", parentClass: "Actor" }));
      act(() => actions.noteAssetsCreated());
      await act(() => actions.applyAssetDocumentChange(CODE_ID, { ...openCode(), source: openCode().source.replace("extends Actor", "extends Hero") }));
      expect(await act(() => actions.saveAll())).toBe("saved");
      await editOutside(theirs("Hero"));
      const read = ProjectService.prototype.readCodeDocument;
      const spy = vi.spyOn(ProjectService.prototype, "readCodeDocument").mockImplementation(async function (this: ProjectService, path) {
        const document = await read.call(this, path);
        whileReading(actions);
        return document;
      });
      try {
        await act(() => actions.renameAsset(hero.header.guid, "Champion"));
        expect(spy).toHaveBeenCalledOnce();
      } finally {
        spy.mockRestore();
      }
      return actions;
    }

    it("never takes the place of text typed meanwhile, whose save then asks", async () => {
      let mine = "";
      const actions = await renameHero((current) => {
        mine = `${openCode().source}// mine\n`;
        void current.applyAssetDocumentChange(CODE_ID, { ...openCode(), source: mine });
      });
      expect(openCode().source).toBe(mine);
      expect(codeDirty()).toBe(true);
      expect(await act(() => actions.saveAll())).toBe("source-changed");
      expect(await (await outside()).readText(SOURCE)).toBe(theirs("Champion"));
    });

    it("is asked about when documents have become read-only, and no later save writes over it", async () => {
      let unlock = () => {};
      const actions = await renameHero((current) => { unlock = current.lockAuthoring("Read-only at a breakpoint"); });
      const mine = openCode().source;
      expect(mine).not.toBe(theirs("Champion"));
      expect(documents().externalChangePrompt).toMatchObject({ kind: "reload-clean", cleanChangedPaths: [ASSET] });
      act(() => unlock());
      await act(() => actions.applyAssetDocumentChange(CODE_ID, { ...openCode(), source: `${mine}// mine\n` }));
      expect(await act(() => actions.saveAll())).toBe("source-changed");
      expect(await (await outside()).readText(SOURCE)).toBe(theirs("Champion"));
    });
  });

  it("shows an outside edit in the clean tab of a Code asset that is itself renamed", async () => {
    const actions = await openCodeProject();
    await editOutside("export default class Mover extends Actor {} // theirs\n");
    const guid = documents().assetRegistry!.getByPath(ASSET)!.header.guid;
    const renamed = await act(() => actions.renameAsset(guid, "Glider"));
    await act(async () => { actions.repathDocument("code", ASSET, renamed.path); });
    const source = () => normalizeCodeAsset(documents().openDocuments.find((doc) => doc.ref.path === renamed.path)!.content).source;
    await waitFor(() => expect(source()).toContain("// theirs"));
    expect(source()).toBe(await (await outside()).readText(renamed.path.replace(".code.hasset", ".ts")));
  });

  it("leaves a restored Code tab that is not loaded yet unread by a rename, so its recovery stays", async () => {
    const actions = await openCodeProject();
    const hero = await act(() => createProjectAsset({ registry: documents().assetRegistry!, rootId: "project", folderRelative: "", type: "Class", name: "Hero", parentClass: "Actor" }));
    act(() => actions.noteAssetsCreated());
    act(() => actions.setActiveDocument(CONTENT_BROWSER_ID));
    await act(() => actions.saveAll());
    const listed = documents().listedProjects.find((project) => project.label === "Code")!;
    await act(() => actions.forceCloseProject());
    await act(() => actions.openListedProject(listed));
    const content = () => documents().openDocuments.find((entry) => entry.id === CODE_ID)!.content;
    expect(content()).toBeNull();
    const read = vi.spyOn(ProjectService.prototype, "readCodeDocument");
    try {
      await act(() => seen.actions!.renameAsset(hero.header.guid, "Champion"));
      expect(read).not.toHaveBeenCalled();
    } finally {
      read.mockRestore();
    }
    expect(content()).toBeNull();
  });

  it("Reload From Disk takes the file's text over unsaved edits", async () => {
    const actions = await openCodeProject();
    await act(() => actions.applyAssetDocumentChange(CODE_ID, { ...openCode(), source: `${openCode().source}// mine\n` }));
    await editOutside("export default class Mover extends Actor {} // theirs\n");
    await foreground();
    await waitFor(() => expect(documents().externalChangePrompt).toMatchObject({ kind: "dirty-disk", dirtyChangedPaths: [ASSET] }));

    await act(() => actions.confirmExternalChangeReloadDocs([ASSET]));
    expect(openCode().source).toBe("export default class Mover extends Actor {} // theirs\n");
    expect(codeDirty()).toBe(false);
    expect(decoder.decode(await (await outside()).readBinary(SOURCE))).toBe("export default class Mover extends Actor {} // theirs\n");
  });

  it("asks about a Code document a save refused even when the rescan finds no changed file", async () => {
    const actions = await openCodeProject();
    await act(() => actions.applyAssetDocumentChange(CODE_ID, { ...openCode(), source: `${openCode().source}// mine\n` }));
    // The refusal with nothing for the rescan to report: the change snapshot already holds the file's time.
    const refuse = vi.spyOn(ProjectService.prototype, "saveDocumentUnlessSourceChanged").mockResolvedValueOnce(false);
    try {
      expect(await act(() => actions.saveAll())).toBe("source-changed");
      await waitFor(() => expect(documents().externalChangePrompt).toEqual({ kind: "dirty-disk", changedPaths: [ASSET], dirtyChangedPaths: [ASSET], cleanChangedPaths: [] }));
      expect(codeDirty()).toBe(true);
      // Keep Edits: the next save writes the tab's text.
      await act(async () => { actions.dismissExternalChange(); await new Promise((resolve) => setTimeout(resolve, 0)); });
      expect(await act(() => actions.saveAll())).toBe("saved");
      expect(codeDirty()).toBe(false);
    } finally {
      refuse.mockRestore();
    }
  });

  it("Auto-Save leaves the file alone too when the .ts changed outside a dirty tab", async () => {
    const actions = await openCodeProject();
    await act(() => actions.applyAssetDocumentChange(CODE_ID, { ...openCode(), source: `${openCode().source}// mine\n` }));
    await editOutside("export default class Mover extends Actor {} // theirs\n");
    // The edit's interval restarts under fake timers.
    act(() => actions.setAutoSavePaused(true));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      act(() => actions.setAutoSavePaused(false));
      await act(() => vi.advanceTimersByTimeAsync(120_000));
      for (let i = 0; i < 1_000 && !documents().externalChangePrompt; i++) {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(100);
          await new Promise((resolve) => setImmediate(resolve));
        });
      }
    } finally {
      vi.useRealTimers();
    }
    // Not "saved": the tab's edits are still unsaved, and the prompt says why.
    expect(documents().autoSaveStatus).toBeNull();
    expect(await (await outside()).readText(SOURCE)).toBe("export default class Mover extends Actor {} // theirs\n");
    expect(codeDirty()).toBe(true);
    await waitFor(() => expect(documents().externalChangePrompt).toMatchObject({ kind: "dirty-disk", dirtyChangedPaths: [ASSET] }));
  });

  it("Create From Template writes a missing .ts at once, with no Undo step or unsaved mark", async () => {
    const actions = await openCodeProject();
    await new Promise((resolve) => setTimeout(resolve, 5));
    await (await outside()).remove(SOURCE);
    await foreground();
    await waitFor(() => expect(openCode().sourceMissing).toBe(true));

    await act(() => actions.restoreCodeSource(CODE_ID, "export default class Mover extends Actor {}\n"));
    expect(await (await outside()).readText(SOURCE)).toBe("export default class Mover extends Actor {}\n");
    expect(openCode()).toEqual({ source: "export default class Mover extends Actor {}\n" });
    expect(codeDirty()).toBe(false);
    await act(() => actions.setActiveDocument(CODE_ID));
    expect(documents().canUndoActiveDocument).toBe(false);
    expect(documents().assetRegistry!.isCodeSourceMissing(ASSET)).toBe(false);
  });

  it("stamps the parent its source extends, by a Code class's declared name, in the header on save", async () => {
    const actions = await openCodeProject();
    await act(() => createProjectAsset({ registry: documents().assetRegistry!, rootId: "project", folderRelative: "", type: "Code", name: "Walker", parentClass: "Actor" }));
    act(() => actions.noteAssetsCreated());
    const walkerRef: DocumentRef = { kind: "code", path: "assets/Walker.code.hasset", label: "Walker" };
    const walkerId = documentId(walkerRef);
    await act(() => actions.openDocument(walkerRef));
    const walker = () => normalizeCodeAsset(documents().openDocuments.find((entry) => entry.id === walkerId)!.content);
    const header = (path: string) => documents().assetRegistry!.getByPath(path)!.header;

    // Mover's source declares GlideClass; Walker extends it by that name.
    await act(() => actions.applyAssetDocumentChange(CODE_ID, { source: openCode().source.replace("class Mover extends", "class GlideClass extends") }));
    await act(() => actions.saveAll());
    expect(header(ASSET).payload.codeClassName).toBe("GlideClass");
    await act(() => actions.applyAssetDocumentChange(walkerId, { source: walker().source.replace("extends Actor", "extends GlideClass") }));
    await act(() => actions.saveAll());
    expect(header("assets/Walker.code.hasset").parentClass).toBe("Mover");
    // Editing extends back reparents it again.
    await act(() => actions.applyAssetDocumentChange(walkerId, { source: walker().source.replace("extends GlideClass", "extends GameInstance") }));
    await act(() => actions.saveAll());
    expect(header("assets/Walker.code.hasset").parentClass).toBe("GameInstance");
  });
});

