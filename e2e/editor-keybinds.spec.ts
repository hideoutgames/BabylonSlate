import { expect, test } from "@playwright/test";
import { createActor, createDefaultScene, type SerializedScene } from "../packages/core/src/index";
import { openMinimalTestProject } from "./minimal-project";
import { openMainScene, openTestProject } from "./open-test-project";
import { saveAllIfEnabled } from "./save-all";

type TestHost = typeof globalThis & {
  __hapticTest: { setActiveSceneContent(scene: SerializedScene): Promise<boolean> };
};

test("viewport shortcuts match menu hints and closing preserves the dirty document prompt", async ({ page }, testInfo) => {
  await openMinimalTestProject(page);
  await openMainScene(page);
  await page.getByTestId("gizmo-snap-toggle").focus();
  const before = await page.getByTestId("gizmo-snap-toggle").getAttribute("aria-pressed");
  await page.keyboard.press("g");
  await expect(page.getByTestId("gizmo-snap-toggle")).toHaveAttribute("aria-pressed", before === "true" ? "false" : "true");
  await page.getByTestId("viewport-view").click();
  const grid = page.getByTestId("viewport-show-grid-toggle");
  await expect(grid).toHaveAttribute("aria-keyshortcuts", "Shift+G");
  await expect(grid.locator("kbd").last()).toBeVisible();
  const gridBefore = await grid.getAttribute("aria-checked");
  await page.screenshot({ path: testInfo.outputPath("viewport-shortcut-hints.png"), animations: "disabled" });
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("viewport-view-menu")).toBeHidden();
  await expect(page.getByTestId("viewport-view")).toBeFocused();
  await page.keyboard.press("Shift+g");
  await page.getByTestId("viewport-view").click();
  await expect(grid).toHaveAttribute("aria-checked", gridBefore === "true" ? "false" : "true");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("viewport-view-menu")).toBeHidden();
  await expect(page.getByTestId("viewport-view")).toBeFocused();
  await page.keyboard.press("Alt+w");
  await expect(page.getByTestId("dirty-close-dialog")).toBeVisible();
  await page.getByTestId("dirty-cancel").click();
  await expect(page.getByTestId("dirty-close-dialog")).toHaveCount(0);
  await expect(page.getByTestId("viewport-canvas")).toBeVisible();
  await page.keyboard.press("Alt+b");
  await expect(page.getByTestId("content-browser-workspace")).toBeVisible();
  await page.keyboard.press("Alt+PageDown");
  await expect(page.getByTestId("viewport-canvas")).toBeVisible();
  await page.getByTestId("outliner-add-folder").focus();
  await page.keyboard.press("ControlOrMeta+f");
  await expect(page.getByTestId("outliner-search")).toBeFocused();
  await page.getByTestId("outliner-add-actor").focus();
  await page.keyboard.press("Alt+a");
  await expect(page.getByTestId("place-actors-catalog")).toBeVisible();
  await page.getByTestId("place-actors-item-shape-box").click();
  await expect(page.getByTestId("place-actors-catalog")).toHaveCount(0);
  await expect(page.getByTestId("scene-outliner-panel").getByRole("treeitem", { name: "Box", exact: true })).toBeVisible();
});

test("Undo and Redo with nothing left never reach the browser's own text history", async ({ page }) => {
  await openTestProject(page);
  await openMainScene(page);
  const scene = createDefaultScene();
  scene.actors = [createActor("mars", "Mars"), createActor("saturn", "Saturn"), createActor("earth", "Earth")];
  expect(await page.evaluate((next) => (globalThis as TestHost).__hapticTest.setActiveSceneContent(next), scene)).toBe(true);
  // Saved and opened again, the Scene starts with nothing to undo.
  await saveAllIfEnabled(page);
  await page.reload();
  await openTestProject(page);
  await openMainScene(page);
  const name = page.getByTestId("property-actor-name");
  const x = page.getByTestId("property-actor-position-x");
  const undo = page.getByTestId("undo-document");
  const redo = page.getByTestId("redo-document");
  const earth = page.getByTestId("tree-row-actor:earth");

  await page.getByTestId("tree-row-actor:mars").click();
  await x.fill("4");
  await x.press("Enter");
  await page.getByTestId("tree-row-actor:saturn").click();
  await expect(name).toHaveValue("Saturn");
  // Clearing the field leaves an entry in the browser's own text history for it.
  await name.click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Delete");
  await page.keyboard.press("Tab");
  await earth.click();
  await expect(name).toHaveValue("Earth");

  // Both edits are undone; the third press has nothing to undo.
  await expect(undo).toBeEnabled();
  await page.keyboard.press("ControlOrMeta+z");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(undo).toBeDisabled();
  await expect(redo).toBeEnabled();
  await earth.click();
  await expect(name).toHaveValue("Earth");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(name).toHaveValue("Earth");
  await expect(undo).toBeDisabled();
  await expect(redo).toBeEnabled();

  // The same holds for Redo once everything is redone.
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(redo).toBeDisabled();
  await earth.click();
  await expect(name).toHaveValue("Earth");
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await page.keyboard.press("ControlOrMeta+y");
  await expect(name).toHaveValue("Earth");
  await expect(redo).toBeDisabled();

  // A focused text field keeps the browser's own undo for its typing.
  await name.click();
  // The click selects the whole name; ArrowRight puts the caret at its end on every system, while End moves none on a Mac.
  await name.press("ArrowRight");
  await page.keyboard.type("ling");
  await expect(name).toHaveValue("Earthling");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(name).not.toHaveValue("Earthling");
});

test("Keybinds shows Reset only beside a shortcut that was changed, with nothing else moving", async ({ page }) => {
  await openMinimalTestProject(page);
  await page.getByTestId("settings-menu").click();
  await page.getByTestId("engine-settings").click();
  await page.getByTestId("engine-settings-modal-category-keybinds").click();
  const reset = page.getByTestId("keybind-reset-editor.undo");
  const clear = page.getByTestId("keybind-clear-editor.undo");
  await expect(clear).toBeVisible();
  await expect(reset).toBeHidden();
  const left = (await clear.boundingBox())!.x;
  await clear.click();
  await expect(reset).toBeVisible();
  expect((await clear.boundingBox())!.x).toBe(left);
  await reset.click();
  await expect(reset).toBeHidden();
  await expect(page.getByTestId("keybind-record-editor.undo").locator("kbd").first()).toBeVisible();
});
