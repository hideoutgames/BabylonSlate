import { expect, test, type Page } from "@playwright/test";
import { createActor, createDefaultScene, type SerializedScene } from "../packages/core/src/index.ts";
import { createContentBrowserAsset, openAssetFromBrowser, openContentBrowser, openMainScene, openTestProject, waitForEditorInteractive } from "./open-test-project";
import { findOpfsProjectDirectory } from "./opfs-project";
import { saveAllIfEnabled } from "./save-all";

type TestHost = {
  __hapticTest: {
    nudgeActiveGraphNode: () => Promise<boolean>;
    activeGraphNodePosition: () => { x: number; y: number } | null;
    cancelDebouncedSave: () => void;
    hasRecoveryJournal: () => Promise<boolean>;
    dirtyDocuments: () => { kind: string; id: string }[];
  };
};

async function recoverAfterReload(page: Page) {
  await page.reload();
  await expect(page.getByTestId("homepage")).toBeVisible();
  await page.getByTestId("open-listed-project-TestProject").click();
  await expect(page.getByTestId("recovery-prompt")).toBeVisible();
  await expect(page.getByTestId("recovery-prompt")).toContainText("Assets created but never saved are not restored");
  await expect(page.getByTestId("recovery-documents").getByRole("listitem")).not.toHaveCount(0);
  await page.getByTestId("recover-journal").click();
  await expect(page.getByTestId("recovery-prompt")).toHaveCount(0);
}

async function journalCommands(page: Page) {
  const directoryName = await findOpfsProjectDirectory(page, "opfs:__haptic_derived__");
  // The first poll may precede creation of the derived store.
  if (directoryName === null) return [];
  return page.evaluate(async (storageDirectory) => {
    type Command = { type: string; to?: unknown; commands?: Command[] };
    const commands: Command[] = [];
    const root = await navigator.storage.getDirectory();
    const storage = await root.getDirectoryHandle(storageDirectory);
    let derived: FileSystemDirectoryHandle;
    try {
      derived = await storage.getDirectoryHandle("derived");
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "NotFoundError")) throw error;
      // Journal writes are batched, so the first poll can precede the first
      // flush that creates the derived-data folders.
      return commands;
    }
    const append = (command: Command) => {
      if (command.type === "edit.batch") command.commands?.forEach(append);
      else commands.push(command);
    };
    type Listable = FileSystemDirectoryHandle & {
      values(): AsyncIterableIterator<FileSystemHandle>;
    };
    // A segment the editor replaces between getFile and text cannot be read any more: read what replaced it.
    const readText = async (file: FileSystemFileHandle, retries = 5): Promise<string> => {
      try {
        return await (await file.getFile()).text();
      } catch (error) {
        if (retries === 0 || !(error instanceof DOMException && error.name === "NotReadableError")) throw error;
        return readText(file, retries - 1);
      }
    };
    const readLines = async (file: FileSystemFileHandle) =>
      (await readText(file)).trim().split("\n").filter(Boolean)
        .forEach((line) => append(JSON.parse(line).command));
    for await (const directory of (derived as Listable).values()) {
      if (directory.kind !== "directory") continue;
      const project = directory as FileSystemDirectoryHandle;
      // The journal is a folder of ordered segments beside a `sealed.json` marker.
      try {
        const segments = await project.getDirectoryHandle("journal");
        const files: FileSystemFileHandle[] = [];
        for await (const entry of (segments as Listable).values()) {
          if (entry.kind === "file" && entry.name.endsWith(".jsonl")) files.push(entry as FileSystemFileHandle);
        }
        files.sort((a, b) => a.name.localeCompare(b.name));
        for (const file of files) await readLines(file);
      } catch (error) {
        if (!(error instanceof DOMException && error.name === "NotFoundError")) throw error;
      }
    }
    return commands;
  }, directoryName);
}

test("H6/M4: an undone edit leaves nothing to recover", async ({ page }) => {
  await openTestProject(page);
  await openAssetFromBrowser(page, "assets/Mannequin.class.hasset");
  await expect(
    page.getByTestId("graph-panel").locator(".react-flow__node").first(),
  ).toBeVisible();
  await saveAllIfEnabled(page);
  const before = await page.evaluate(() =>
    (globalThis as unknown as TestHost).__hapticTest.activeGraphNodePosition());
  await page.evaluate(async () => {
    const api = (globalThis as unknown as TestHost).__hapticTest;
    await api.nudgeActiveGraphNode();
    api.cancelDebouncedSave();
  });
  await page.getByTestId("undo-document").click();
  await expect.poll(() => page.evaluate(() =>
    (globalThis as unknown as TestHost).__hapticTest.activeGraphNodePosition())).toEqual(before);
  await page.evaluate(() => (globalThis as unknown as TestHost).__hapticTest.cancelDebouncedSave());
  // The edit was recorded, and its records are discarded with the Undo.
  await expect.poll(async () => (await journalCommands(page)).at(-1)?.type).toBe("document.discard");
  await page.reload();
  await page.getByTestId("open-listed-project-TestProject").click();
  await waitForEditorInteractive(page);
  await expect(page.getByTestId("recovery-prompt")).toHaveCount(0);
  await openAssetFromBrowser(page, "assets/Mannequin.class.hasset");
  await expect.poll(() => page.evaluate(() =>
    (globalThis as unknown as TestHost).__hapticTest.activeGraphNodePosition())).toEqual(before);
  expect(await page.evaluate(() =>
    (globalThis as unknown as TestHost).__hapticTest.dirtyDocuments())).toEqual([]);
  expect(await page.evaluate(() =>
    (globalThis as unknown as TestHost).__hapticTest.hasRecoveryJournal())).toBe(false);
});

test("Class rename recovery keeps unsaved instances bound to the renamed Class", async ({ page }) => {
  await openTestProject(page);
  await createContentBrowserAsset(page, "Class", "RecoverHero");
  await createContentBrowserAsset(page, "Scene", "RecoverScene");
  await openAssetFromBrowser(page, "assets/RecoverScene.scene.hasset");
  await saveAllIfEnabled(page);
  const scene: SerializedScene = { ...createDefaultScene(), actors: [createActor("unsaved-hero", "Unsaved Hero", { classId: "RecoverHero" })] };
  await page.evaluate(async (content) => {
    const api = (globalThis as unknown as { __hapticTest: TestHost["__hapticTest"] & {
      setActiveSceneContent: (scene: SerializedScene) => Promise<boolean>;
    } }).__hapticTest;
    await api.setActiveSceneContent(content);
    api.cancelDebouncedSave();
  }, scene);
  await openContentBrowser(page);
  await page.getByTestId("content-browser-search").fill("RecoverHero");
  await page.locator('[data-asset-path="assets/RecoverHero.class.hasset"]').click({ button: "right" });
  await page.getByTestId("context-menu-item-rename").click();
  const field = page.getByTestId("content-item-rename-assets/RecoverHero.class.hasset");
  await expect(field).toBeFocused();
  await field.fill("RecoveredHero");
  await field.press("Enter");
  // The tile keeps its old path until the rename lands and the registry refreshes.
  await expect(page.locator('[data-asset-path="assets/RecoverHero.class.hasset"]')).toHaveCount(0);
  await page.evaluate(() => (globalThis as unknown as TestHost).__hapticTest.cancelDebouncedSave());
  await recoverAfterReload(page);
  await openMainScene(page);
  await expect(page.getByTestId("tree-row-actor:unsaved-hero")).toBeVisible();
  expect(await page.evaluate(() => (globalThis as unknown as { __hapticTest: {
    activeSceneContent: () => SerializedScene | null;
  } }).__hapticTest.activeSceneContent()?.actors.find(actor => actor.id === "unsaved-hero")?.classId)).toBe("RecoveredHero");
  expect(await page.evaluate(() => (globalThis as unknown as TestHost).__hapticTest.dirtyDocuments().map(doc => doc.kind))).toContain("scene");
});
