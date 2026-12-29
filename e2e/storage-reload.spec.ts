import { expect, test, type Page } from "@playwright/test";
import { decodeAssetDocument } from "../packages/assets/src/asset-document";
import { readHassetHeader } from "../packages/assets/src/hasset";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { isStagedWrite } from "../packages/vfs/src/staged-write";
import { openMinimalTestProject } from "./minimal-project";
import { opfsProjectDirectory } from "./opfs-project";
import { openContentBrowser, openListedTestProject, openMainScene, selectContentBrowserAssetsFolder } from "./open-test-project";

/** The files of the project's assets folder as the browser's storage has them, whatever the editor shows; the bytes of `.hasset` ones. */
async function storedFiles(page: Page, directory: string): Promise<Array<{ name: string; size: number; bytes: number[] | null }>> {
  return page.evaluate(async (project) => {
    const found: Array<{ name: string; size: number; bytes: number[] | null }> = [];
    const walk = async (folder: FileSystemDirectoryHandle) => {
      for await (const [name, handle] of (folder as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries()) {
        if (handle.kind === "directory") { await walk(handle as FileSystemDirectoryHandle); continue; }
        const file = await (handle as FileSystemFileHandle).getFile();
        found.push({ name, size: file.size, bytes: name.endsWith(".hasset") ? [...new Uint8Array(await file.arrayBuffer())] : null });
      }
    };
    await walk(await (await (await navigator.storage.getDirectory()).getDirectoryHandle(project)).getDirectoryHandle("assets"));
    return found;
  }, directory);
}

/** A WAV file of `bytes` samples, all `value`. */
function wav(bytes: number, value: number): Buffer {
  const file = Buffer.alloc(44 + bytes, value);
  file.write("RIFF", 0); file.writeUInt32LE(36 + bytes, 4); file.write("WAVEfmt ", 8);
  file.writeUInt32LE(16, 16); file.writeUInt16LE(1, 20); file.writeUInt16LE(1, 22);
  file.writeUInt32LE(8000, 24); file.writeUInt32LE(8000, 28); file.writeUInt16LE(1, 32); file.writeUInt16LE(8, 34);
  file.write("data", 36); file.writeUInt32LE(bytes, 40);
  return file;
}

test("a page that reloads during the first write of a file leaves no empty file and no unreadable asset", async ({ page }) => {
  test.setTimeout(150_000);
  await openMinimalTestProject(page);
  const directory = await opfsProjectDirectory(page, "opfs:TestProject");
  for (let attempt = 0; attempt < 4; attempt++) {
    await openContentBrowser(page);
    const reloaded = page.waitForEvent("load", { timeout: 30_000 });
    // As soon as the storage shows a file it did not have: the large one is written first, which takes a while.
    await page.evaluate(async (project) => {
      const assets = await (await (await navigator.storage.getDirectory()).getDirectoryHandle(project)).getDirectoryHandle("assets");
      const blobs = await assets.getDirectoryHandle(".blobs", { create: true });
      const names = async () => {
        const found: string[] = [];
        for await (const [name] of (blobs as unknown as { entries(): AsyncIterable<[string]> }).entries()) if (!name.endsWith(".crswap")) found.push(name);
        return found;
      };
      const before = new Set(await names());
      void (async () => {
        while ((await names()).every((name) => before.has(name))) await new Promise((resolve) => setTimeout(resolve, 1));
        location.reload();
      })();
    }, directory);
    await page.getByTestId("content-browser-import-input").setInputFiles({ name: `Tone${attempt}.wav`, mimeType: "audio/wav", buffer: wav(45_000_000, attempt + 1) });
    await reloaded;
    // What a write staged stays out of the project, and Clean Unused Project Storage removes it.
    const files = (await storedFiles(page, directory)).filter(({ name }) => !isStagedWrite(name));
    expect(files.filter(({ size }) => size === 0).map(({ name }) => name), `attempt ${attempt}`).toEqual([]);
    for (const { name, bytes } of files) if (bytes) expect(() => readHassetHeader(new Uint8Array(bytes)), name).not.toThrow();
    await openListedTestProject(page);
  }
});

test("a Class renamed in a page that reloads meanwhile is there once, and what names it follows, when the project opens again", async ({ page }) => {
  test.setTimeout(150_000);
  await openMinimalTestProject(page);
  const directory = await opfsProjectDirectory(page, "opfs:TestProject");
  for (const [from, to] of [["main", "Hero"], ["Hero", "Champion"]] as const) {
    await openContentBrowser(page);
    await selectContentBrowserAssetsFolder(page);
    await page.locator(`[data-asset-path="assets/${from}.class.hasset"]`).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Rename", exact: true }).click();
    const reloaded = page.waitForEvent("load", { timeout: 30_000 });
    // As soon as the file has its new name: the Scene that names the Class is written after it.
    await page.evaluate(async ({ project, name }) => {
      const assets = await (await (await navigator.storage.getDirectory()).getDirectoryHandle(project)).getDirectoryHandle("assets");
      void (async () => {
        while (!(await assets.getFileHandle(name).then(() => true, () => false))) await new Promise((resolve) => setTimeout(resolve, 0));
        location.reload();
      })();
    }, { project: directory, name: `${to}.class.hasset` });
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type(to);
    await page.keyboard.press("Enter");
    await reloaded;
    await openListedTestProject(page);
    const files = (await storedFiles(page, directory)).filter(({ name }) => !isStagedWrite(name));
    const classes = files.filter(({ name }) => name.endsWith(".class.hasset")).map(({ name }) => name.split(".")[0]!);
    expect(classes).toEqual([to]);
    const scene = await decodeAssetDocument(new Uint8Array(files.find(({ name }) => name === "main.scene.hasset")!.bytes!));
    expect((scene.payload as { actors: Array<{ classId?: string }> }).actors[0]?.classId).toBe(to);
  }
});

test("the Output Log, which mounts once the project is open, tells what opening it found", async ({ page }) => {
  const files = await minimalProjectFiles();
  files.set("assets/Broken.material.hasset", new Uint8Array());
  await openMinimalTestProject(page, files);
  await openMainScene(page);
  await page.getByText("Output Log", { exact: true }).first().click();
  const line = page.getByTestId("output-log-line").filter({ hasText: "assets/Broken.material.hasset is hidden: it cannot be read (the file is empty)." });
  await expect(line).toHaveCount(1);
  await expect(line).toBeVisible();
});
