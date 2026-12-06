import { expect, test } from "@playwright/test";
import { openAssetFromBrowser, openTestProject } from "./open-test-project";

test("the bundled Dialogue extension creates a sample graph whose Choices editor adds exec outputs", async ({ page }) => {
  test.setTimeout(120_000);
  await openTestProject(page);

  // Enable the bundled extension and run its sample command from its Project Extensions row.
  await page.getByTestId("settings-menu").click();
  await page.getByTestId("project-settings").click();
  await page.getByTestId("settings-modal-category-extensions").click();
  const settings = page.getByTestId("settings-modal");
  const toggle = settings.getByRole("switch", { name: "Enable Dialogue", exact: true });
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await toggle.click();
  await page.getByRole("alertdialog", { name: "Enable Experimental Extension", exact: true })
    .getByRole("button", { name: "Enable", exact: true }).click();
  await settings.getByRole("button", { name: "Create Sample Dialogue", exact: true }).click();
  const command = page.getByRole("dialog", { name: "Create Sample Dialogue", exact: true });
  await command.getByRole("button", { name: "Run", exact: true }).click();
  await expect(command.getByText("Created the Speaker Guide and the Dialogue Sample Dialogue in assets.", { exact: true })).toBeVisible();
  await command.locator('[data-slot="dialog-close"]').click();
  await settings.locator('[data-slot="dialog-close"]').click();

  await openAssetFromBrowser(page, "assets/Sample Dialogue.hasset");
  const editor = page.getByTestId("extension-graph-editor");
  const node = (id: string) => editor.locator(`.react-flow__node[data-id="${id}"]`);
  await expect(node("greet")).toBeVisible({ timeout: 15_000 });
  await expect(editor.locator(".react-flow__node")).toHaveCount(6);
  // The Say body the extension registered shows the line and, once read, its Speaker's name.
  const body = page.getByTestId("extension-graph-node-body-greet");
  await expect(body).toContainText("Hello! Could you help me find my lantern?");
  await expect(body).toContainText("Guide");
  // Header colour and title come from the manifest: Say's colour, and the Choice's Prompt as its title.
  await expect(node("greet").locator("[data-header-color]")).toHaveCSS("background-color", "rgb(37, 99, 235)");
  await expect(node("ask")).toContainText("Will you help?");
  const results = page.getByTestId("extension-graph-compiler-results-panel");
  await expect(results).toContainText("No Issues");

  // Selecting the Choice shows its fields in the Inspector, the choices in the extension's own editor.
  await node("ask").getByText("Will you help?").click();
  const choices = page.getByTestId("extension-graph-details-panel").getByTestId("dialogue-choices-editor");
  await expect(choices.getByRole("textbox", { name: "Choice 2", exact: true })).toHaveValue("Not now");
  const execOutputs = node("ask").locator('[data-handleid^="choices."]');
  await expect(execOutputs).toHaveCount(2);

  // A new choice is a new exec output, named by its text; undo removes it again.
  await choices.getByRole("button", { name: "Add Choice", exact: true }).click();
  await expect(execOutputs).toHaveCount(3);
  await expect(node("ask").locator('[data-handleid="choices.item-1"]')).toHaveCount(1);
  await expect(node("ask")).toContainText("Choice 3");
  await expect(results).toContainText("No Issues");
  await page.getByTestId("undo-document").click();
  await expect(execOutputs).toHaveCount(2);
  await expect(choices.getByRole("textbox", { name: "Choice 3", exact: true })).toHaveCount(0);
  await expect(results).toContainText("No Issues");
});
