import { expect, test, type Locator, type Page } from "@playwright/test";
import { enableTapToConnect, openContentBrowser, openTestProject, selectContentBrowserAssetsFolder } from "./open-test-project";

const DIALOGUE_TYPE = "extension.a1e00000-0000-4000-8000-000000000003.dialogue.graph";

async function addNode(page: Page, editor: Locator, search: string, rowId: string): Promise<void> {
  await editor.getByTestId("graph-add-node").click();
  await page.getByTestId("node-palette-search").fill(search);
  await page.getByTestId(`node-palette-item-${rowId}`).click();
  await expect(page.getByTestId("node-palette")).toHaveCount(0);
}

/** The canvas node whose title is exactly `title`. */
function nodeTitled(editor: Locator, title: string): Locator {
  return editor.locator(".react-flow__node").filter({ has: editor.page().locator("[data-node-title]", { hasText: new RegExp(`^${title}$`) }) });
}

/** Drags a node by its title bar, so nodes added at one spot no longer cover each other. */
async function moveNode(page: Page, node: Locator, dx: number, dy: number): Promise<void> {
  const box = (await node.locator("[data-node-title]").boundingBox())!;
  await page.mouse.move(box.x + 20, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 20 + dx, box.y + box.height / 2 + dy, { steps: 8 });
  await page.mouse.up();
}

/** Taps an output pin, then an input pin (Tap To Connect). A `sourcePin` ending in `.` takes the first pin with that prefix. */
async function connect(source: Locator, sourcePin: string, target: Locator, targetPin: string): Promise<void> {
  const match = sourcePin.endsWith(".") ? `^="${sourcePin}"` : `="${sourcePin}"`;
  await source.locator(`[data-handleid${match}][data-handlepos="right"]`).first().click({ force: true });
  await target.locator(`[data-handleid="${targetPin}"][data-handlepos="left"]`).click({ force: true });
}

test("a Dialogue made with New Asset takes engine node roles, custom bodies and a Choices editor that adds exec outputs", async ({ page }) => {
  test.setTimeout(180_000);
  await enableTapToConnect(page);
  await openTestProject(page);

  // Enable the bundled extension in Project Settings.
  await page.getByTestId("settings-menu").click();
  await page.getByTestId("project-settings").click();
  await page.getByTestId("settings-modal-category-extensions").click();
  const settings = page.getByTestId("settings-modal");
  const toggle = settings.getByRole("switch", { name: "Enable Dialogue", exact: true });
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await toggle.click();
  await page.getByRole("alertdialog", { name: "Enable Experimental Extension", exact: true })
    .getByRole("button", { name: "Enable", exact: true }).click();
  // The sample command is gone: Dialogues are made with New Asset.
  await expect(settings.getByRole("button", { name: "Create Sample Dialogue", exact: true })).toHaveCount(0);
  await settings.locator('[data-slot="dialog-close"]').click();

  // New Asset from empty Content Browser space, then Dialogue.
  await openContentBrowser(page);
  await selectContentBrowserAssetsFolder(page);
  const grid = page.getByTestId("content-browser-asset-grid");
  const gridBox = (await grid.boundingBox())!;
  await page.mouse.click(gridBox.x + gridBox.width - 40, gridBox.y + gridBox.height - 40, { button: "right" });
  await page.getByRole("menuitem", { name: "New Asset" }).click();
  await page.getByTestId("new-asset-type-menu-query").fill("Dialogue");
  await page.getByTestId(`search-item-${DIALOGUE_TYPE}`).click();
  await page.getByTestId("new-asset-name").fill("Quest");
  await page.getByTestId("content-browser-new-asset-create").click();

  const editor = page.getByTestId("extension-graph-editor");
  const start = nodeTitled(editor, "Start");
  await expect(start).toBeVisible({ timeout: 15_000 });
  await expect(editor.locator(".react-flow__node")).toHaveCount(1);

  await addNode(page, editor, "Say", "say");
  const say = nodeTitled(editor, "Say");
  await expect(say).toBeVisible();
  await moveNode(page, say, 420, -140);
  await addNode(page, editor, "Choice", "choice");
  const choice = nodeTitled(editor, "Choice");
  await moveNode(page, choice, 420, 160);
  await addNode(page, editor, "Trigger Event", "triggerEvent");
  const trigger = nodeTitled(editor, "Trigger Event");
  await moveNode(page, trigger, -60, 340);

  // Headers take engine roles, never a colour of their own: events, latent calls, flow control and calls.
  await expect(start.locator("[data-node-role]")).toHaveAttribute("data-node-role", "event");
  await expect(say.locator("[data-node-role]")).toHaveAttribute("data-node-role", "latent");
  await expect(choice.locator("[data-node-role]")).toHaveAttribute("data-node-role", "flow");
  await expect(trigger.locator("[data-node-role]")).toHaveAttribute("data-node-role", "function");
  await expect(editor.locator("[data-header-color]")).toHaveCount(0);

  await editor.getByRole("button", { name: "Size Graph To Fit", exact: true }).click();
  await connect(start, "then", say, "execIn");
  await connect(say, "then", choice, "execIn");
  await connect(choice, "choices.", trigger, "execIn");
  await expect(editor.locator(".react-flow__edge")).toHaveCount(3);

  // The bodies the extension registered: placeholders until the Inspector fills the fields.
  const sayBody = say.getByTestId("dialogue-say-body");
  await expect(sayBody).toContainText("No Speaker");
  await expect(sayBody).toContainText("No Text");
  const results = page.getByTestId("extension-graph-compiler-results-panel");
  await expect(results).toContainText("Text is required.");

  const details = page.getByTestId("extension-graph-details-panel");
  await say.locator("[data-node-title]").click();
  const text = details.getByRole("textbox", { name: "Text", exact: true });
  await text.fill("Hello there.");
  await text.blur();
  await expect(sayBody).toContainText("Hello there.");

  await trigger.locator("[data-node-title]").click();
  const eventName = details.getByRole("textbox", { name: "Event Name", exact: true });
  await eventName.fill("openGate");
  await eventName.blur();
  await details.getByRole("checkbox", { name: "Wait", exact: true }).click();
  const eventBody = trigger.getByTestId("dialogue-event-body");
  await expect(eventBody).toContainText("openGate");
  await expect(eventBody).toContainText("For Advance");
  await expect(results).toContainText("No Issues");

  // Selecting the Choice shows its choices in the extension's own editor; a new choice is a new exec output.
  await choice.locator("[data-node-title]").click();
  const choices = details.getByTestId("dialogue-choices-editor");
  await expect(choices.getByRole("textbox", { name: "Choice 2", exact: true })).toHaveValue("No");
  const execOutputs = choice.locator('[data-handleid^="choices."]');
  await expect(execOutputs).toHaveCount(2);
  await choices.getByRole("button", { name: "Add Choice", exact: true }).click();
  await expect(execOutputs).toHaveCount(3);
  await expect(choice).toContainText("Choice 3");
  await expect(results).toContainText("No Issues");
  await page.getByTestId("undo-document").click();
  await expect(execOutputs).toHaveCount(2);
  await expect(choices.getByRole("textbox", { name: "Choice 3", exact: true })).toHaveCount(0);
  await expect(editor.locator(".react-flow__edge")).toHaveCount(3);
  await expect(results).toContainText("No Issues");
});
