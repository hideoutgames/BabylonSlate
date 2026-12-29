import { writeFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { encodeHasset } from "../../../packages/assets/src/hasset";
import { minimalProjectFiles } from "../../../packages/assets/src/test-support/minimal-project";
import { openMinimalTestProject } from "../../../e2e/minimal-project";
import { opfsProjectDirectory } from "../../../e2e/opfs-project";
import { openContentBrowser, openListedTestProject, openMainScene, selectContentBrowserAssetsFolder } from "../../../e2e/open-test-project";
import { answerIdentity, outputFolder } from "../out";

const OUT = outputFolder("moves");
const asset = (guid: string, name: string) => encodeHasset({
  header: { dependencyMetadataVersion: 1, requiredDependencies: [], guid, type: "Enum", name, engineVersion: "0.0.0", version: 1, mode: "thin", dependencies: [], parentClass: null, payload: { values: [] } }, chunks: [] });

/** What the page is doing when it reloads: a folder's rename while it copies, or while it removes; a selection's move. */
const CASES = {
  "a folder's rename, copying": { count: 300, to: "Images", present: true, folder: "Images", file: "M150.hasset" },
  "a folder's rename, removing": { count: 300, to: "Images", present: false, folder: "Pictures", file: "M0.hasset" },
  "a selection's move": { count: 120, to: "Shelf", present: true, folder: "Shelf", file: "M50.hasset" },
} as const;

for (const [name, { count, to, present, folder, file }] of Object.entries(CASES)) test(name, async ({ page }) => {
  await answerIdentity(page);
  const files = await minimalProjectFiles();
  for (let i = 0; i < count; i++) files.set(`assets/Pictures/M${i}.hasset`, await asset(`m${i}`, `M${i}`));
  if (to === "Shelf") files.set("assets/Shelf/Kept.hasset", await asset("kept", "Kept"));
  await openMinimalTestProject(page, files);
  const directory = await opfsProjectDirectory(page, "opfs:TestProject");
  await openContentBrowser(page);
  await selectContentBrowserAssetsFolder(page);
  if (to === "Shelf") {
    await page.getByTestId("content-folder-assets/Pictures").dblclick();
    await page.locator('[data-asset-path="assets/Pictures/M0.hasset"]').click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.locator('[data-asset-path="assets/Pictures/M0.hasset"]').click({ button: "right" });
    await page.getByRole("menuitem", { name: "Move…" }).click();
    await page.getByTestId("content-browser-move-dialog").getByTestId("tree-row-assets/Shelf").click();
  } else {
    await page.getByTestId("content-folder-assets/Pictures").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Rename", exact: true }).click();
    await page.getByTestId("content-folder-rename-assets/Pictures").fill(to);
  }
  const counts = () => page.evaluate(async ({ project, to }) => {
    const assets = await (await (await navigator.storage.getDirectory()).getDirectoryHandle(project)).getDirectoryHandle("assets");
    const n = async (name: string) => { try { let c = 0; for await (const [f] of ((await assets.getDirectoryHandle(name)) as any).entries()) if (/^M\d+\.hasset$/.test(f)) c++; return c; } catch { return 0; } };
    return { old: await n("Pictures"), new: await n(to) };
  }, { project: directory, to });
  const reloaded = page.waitForEvent("load", { timeout: 120_000 });
  // The page watches its own storage and goes once the operation is that far.
  await page.evaluate(async ({ project, present, folder, file }) => {
    const assets = await (await (await navigator.storage.getDirectory()).getDirectoryHandle(project)).getDirectoryHandle("assets");
    const there = async () => { try { await (await assets.getDirectoryHandle(folder)).getFileHandle(file); return true; } catch { return false; } };
    void (async () => { while ((await there()) !== present) await new Promise((r) => setTimeout(r, 0)); location.reload(); })();
  }, { project: directory, present, folder, file });
  if (to === "Shelf") await page.getByTestId("content-browser-move-confirm").click();
  else await page.getByTestId("content-folder-rename-assets/Pictures").press("Enter");
  await reloaded;
  const left = await counts();
  await openListedTestProject(page);
  await openMainScene(page);
  await page.getByText("Output Log", { exact: true }).first().click();
  await page.waitForTimeout(1500);
  const after = await counts(), lines = await page.getByTestId("output-log-line").allInnerTexts();
  console.log(JSON.stringify({ name, left, after, lines }, null, 1));
  writeFileSync(`${OUT}/${name.replace(/\W+/g, "-")}.json`, JSON.stringify({ name, left, after, lines }, null, 1));
  // Every asset once: a folder is whole in one place, a selection is settled asset by asset.
  expect(after.old + after.new).toBe(count);
  if (to === "Images") expect(Math.min(after.old, after.new)).toBe(0);
});
