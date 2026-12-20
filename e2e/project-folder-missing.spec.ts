import { expect, test, type Page } from "@playwright/test";
import { openMinimalTestProject } from "./minimal-project";
import { openMainScene } from "./open-test-project";
import { IPAD_TEST_TAG } from "./ipad-tag";

const SCREENS = process.env.HAPTIC_E2E_SHOT_DIR;

test.use({ deviceScaleFactor: 2 });

type TestHost = typeof globalThis & {
  __hapticTest: {
    nudgeActiveSceneActor: () => Promise<boolean>;
    dirtyDocuments: () => { kind: string; id: string }[];
  };
};

/**
 * Moves the test project's OPFS folder away (copied aside, then removed), as moving or deleting a project folder on a
 * disk does, or puts it back. Only the browser's own storage is touched; the editor finds out by itself.
 */
async function moveProjectFolder(page: Page, direction: "away" | "back") {
  await page.evaluate(async (direction) => {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify("opfs:TestProject")));
    const name = `project-v2-${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
    const aside = "moved-aside-test-project";
    const root = await navigator.storage.getDirectory();
    const copy = async (from: FileSystemDirectoryHandle, to: FileSystemDirectoryHandle) => {
      for await (const [entryName, entry] of (from as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries()) {
        if (entry.kind === "directory") {
          await copy(entry as FileSystemDirectoryHandle, await to.getDirectoryHandle(entryName, { create: true }));
        } else {
          const file = await (entry as FileSystemFileHandle).getFile();
          const writer = await (await to.getFileHandle(entryName, { create: true })).createWritable();
          await writer.write(await file.arrayBuffer());
          await writer.close();
        }
      }
    };
    const [from, to] = direction === "away" ? [name, aside] : [aside, name];
    await copy(await root.getDirectoryHandle(from), await root.getDirectoryHandle(to, { create: true }));
    await root.removeEntry(from, { recursive: true });
  }, direction);
}

test("a project folder that goes missing shows one banner, pauses Auto-Save and saves the waiting edits once it is back", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await openMinimalTestProject(page);
  await openMainScene(page);
  const host = () => page.evaluate(() => (globalThis as TestHost).__hapticTest.nudgeActiveSceneActor());

  await moveProjectFolder(page, "away");
  // An edit while the folder is gone stays in memory; the window coming back to the front checks the folder.
  expect(await host()).toBe(true);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  const banner = page.getByTestId("project-folder-missing");
  await expect(banner).toBeVisible();
  await expect(page.getByTestId("project-folder-missing-message")).toHaveText('The project folder "TestProject" cannot be found. Auto-Save is paused. Your changes stay open in the editor.');
  // A bar in the shell's flow under the toolbar: it pushes the workspace down and covers no panel.
  const bar = await banner.boundingBox();
  const toolbar = await page.getByTestId("editor-global-toolbar").boundingBox();
  const workspace = await page.locator("main").boundingBox();
  expect(bar!.y).toBeGreaterThanOrEqual(toolbar!.y + toolbar!.height - 1);
  expect(workspace!.y).toBeGreaterThanOrEqual(bar!.y + bar!.height - 1);
  expect(bar!.height).toBeLessThanOrEqual(48);
  // The browser's own storage cannot pick a new location: only Try Again.
  await expect(page.getByTestId("project-folder-missing-choose")).toHaveCount(0);
  if (SCREENS) await page.screenshot({ path: `${SCREENS}/project-folder-missing.png` });

  // Save All writes nothing and says nothing new: still one banner, the edit still unsaved and editable.
  await page.getByTestId("save-all-project").click();
  await expect(banner).toHaveCount(1);
  expect(await page.evaluate(() => (globalThis as TestHost).__hapticTest.dirtyDocuments().map((doc) => doc.kind))).toContain("scene");
  expect(await host()).toBe(true);

  // Try Again while it is still gone says so under the banner.
  await page.getByTestId("project-folder-missing-retry").click();
  // Still gone: the result replaces the message in the same bar.
  await expect(page.getByTestId("project-folder-missing-message")).toHaveText("The folder is still missing. Put it back where it was, or choose its new location.");
  await expect(banner).toHaveCount(1);
  if (SCREENS) await page.screenshot({ path: `${SCREENS}/project-folder-still-missing.png` });

  // Back: the banner goes and the waiting edits save.
  await moveProjectFolder(page, "back");
  await page.getByTestId("project-folder-missing-retry").click();
  await expect(banner).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => (globalThis as TestHost).__hapticTest.dirtyDocuments().length), { timeout: 30_000 }).toBe(0);
  await expect(page.getByTestId("save-all-dirty")).toHaveCount(0);
});

test(`the missing project folder bar wraps at a phone width instead of overflowing, touch layout included ${IPAD_TEST_TAG}`, async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await openMinimalTestProject(page);
  await moveProjectFolder(page, "away");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  const banner = page.getByTestId("project-folder-missing");
  await expect(banner).toBeVisible();
  const box = await banner.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  expect(await banner.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  const retry = await page.getByTestId("project-folder-missing-retry").boundingBox();
  expect(retry!.x + retry!.width).toBeLessThanOrEqual(390);
  if (SCREENS) await page.screenshot({ path: `${SCREENS}/project-folder-missing-phone-${test.info().project.name}.png` });
  await moveProjectFolder(page, "back");
});
