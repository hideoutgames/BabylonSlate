import { compileGraph } from "./compile";
import { readFileSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { createActor, createDefaultScene, MAIN_SCENE_FILE, PROJECT_FILE } from "../packages/core/src/index";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultMigrationRegistry, EXTENSION_ASSET_FORMAT_VERSION } from "../packages/assets/src/migration";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { openMinimalTestProject } from "./minimal-project";
import {
  enableTapToConnect, expectNewAssetOpened, openContentBrowser, openMainScene, openTestProject,
  selectContentBrowserAssetsFolder,
} from "./open-test-project";
import { waitForPlayLoaded, waitForPlayOverlay } from "./play";
import { trustProject } from "./project-trust";
import { acceptUnsavedPlayPrompts } from "./unsaved-play";

const DIALOGUE_EXTENSION = "a1e00000-0000-4000-8000-000000000003";
const DIALOGUE_TYPE = `extension.${DIALOGUE_EXTENSION}.dialogue.graph`;

/** Enables the bundled Dialogue extension in Project Settings, as a person does. */
async function enableDialogue(page: Page): Promise<Locator> {
  await page.getByTestId("settings-menu").click();
  await page.getByTestId("project-settings").click();
  await page.getByTestId("settings-modal-category-extensions").click();
  const settings = page.getByTestId("settings-modal");
  const toggle = settings.getByRole("switch", { name: "Enable Dialogue", exact: true });
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await toggle.click();
  await page.getByRole("alertdialog", { name: "Enable Experimental Extension", exact: true })
    .getByRole("button", { name: "Enable", exact: true }).click();
  return settings;
}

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

/** Taps an output pin, then an input pin (Tap to Connect). A `sourcePin` ending in `.` takes the first pin with that prefix. */
async function connect(source: Locator, sourcePin: string, target: Locator, targetPin: string): Promise<void> {
  const match = sourcePin.endsWith(".") ? `^="${sourcePin}"` : `="${sourcePin}"`;
  await source.locator(`[data-handleid${match}][data-handlepos="right"]`).first().click({ force: true });
  await target.locator(`[data-handleid="${targetPin}"][data-handlepos="left"]`).click({ force: true });
}

test("a Dialogue made with New Asset takes engine node roles, custom bodies and a Choices editor that adds exec outputs", async ({ page }) => {
  test.setTimeout(180_000);
  await enableTapToConnect(page);
  await openTestProject(page);

  const settings = await enableDialogue(page);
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

  await editor.getByRole("button", { name: "Size Graph to Fit", exact: true }).click();
  await connect(start, "then", say, "execIn");
  await connect(say, "then", choice, "execIn");
  await connect(choice, "choices.", trigger, "execIn");
  await expect(editor.locator(".react-flow__edge")).toHaveCount(3);

  // The bodies the extension registered: placeholders until the Inspector fills the fields.
  const sayBody = say.getByTestId("dialogue-say-body");
  await expect(sayBody).toContainText("No Speaker");
  await expect(sayBody).toContainText("No Text");
  const results = page.getByTestId("extension-graph-compiler-results-panel");
  await compileGraph(page);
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
  await compileGraph(page);
  await expect(results).toContainText("No Issues");
  await page.getByTestId("undo-document").click();
  await expect(execOutputs).toHaveCount(2);
  await expect(choices.getByRole("textbox", { name: "Choice 3", exact: true })).toHaveCount(0);
  await expect(editor.locator(".react-flow__edge")).toHaveCount(3);
  await compileGraph(page);
  await expect(results).toContainText("No Issues");
});

/** The Add Node row titled exactly `title` while the search holds `title`. */
function paletteRow(page: Page, title: string): Locator {
  return page.locator('[data-testid^="node-palette-item-"]').filter({ has: page.getByText(title, { exact: true }) });
}

test("a Class with parent Dialogue Player offers its events, functions and Dialogue, Create Object requires Dialogue, and Dialogue State is a variable type", async ({ page }) => {
  test.setTimeout(180_000);
  await enableTapToConnect(page);
  await openTestProject(page);
  const settings = await enableDialogue(page);
  await settings.locator('[data-slot="dialog-close"]').click();

  // New Asset > Class lists the generated Dialogue Player as a parent.
  await openContentBrowser(page);
  await selectContentBrowserAssetsFolder(page);
  await page.getByTestId("content-browser-new-asset").click();
  await page.getByTestId("new-asset-type-menu-query").fill("Class");
  await page.getByTestId("search-item-Class").click();
  await page.getByTestId("new-asset-name").fill("Innkeeper");
  const parents = page.getByRole("tree", { name: "Parent Class" });
  await page.getByPlaceholder("Search Classes").fill("Dialogue");
  await parents.getByTestId("tree-row-DialoguePlayer").click();
  await page.getByTestId("content-browser-new-asset-create").click();
  await expectNewAssetOpened(page, "Innkeeper");
  const editor = page.getByTestId("document-workspace-graph");
  await expect(page.getByTestId("my-class-panel")).toContainText("Start Dialogue");

  // Its own graph binds the player's events, calls its functions and reads its Dialogue, all on Self.
  await editor.getByTestId("graph-add-node").click();
  const search = page.getByTestId("node-palette-search");
  for (const title of ["Bind Event to On Line", "Bind Event to On Choice", "Start Dialogue", "Advance", "Get Current Options", "Get Dialogue", "Set Dialogue"]) {
    await search.fill(title);
    await expect(paletteRow(page, title)).toHaveCount(1);
  }
  // Game code fires the events: graphs bind them but never call them.
  await search.fill("Call On Line");
  await expect(paletteRow(page, "Call On Line")).toHaveCount(0);
  await page.keyboard.press("Escape");

  // Create Object with Dialogue Player picked has a Dialogue input; left empty, it is a compile error.
  await addNode(page, editor, "Event On Init", "flow.event.init");
  const init = nodeTitled(editor, "Event On Init");
  await addNode(page, editor, "Create Object", "object.create");
  const create = nodeTitled(editor, "Create Object");
  await moveNode(page, create, 360, 0);
  await create.locator('[data-pin-default="classRef"]').getByRole("button").first().click();
  const picker = page.getByTestId("graph-pin-class-picker");
  await picker.getByTestId("search-item-DialoguePlayer").click();
  await expect(create.locator('[data-pin-label="Dialogue"]')).toBeVisible();
  await connect(init, "execOut", create, "execIn");
  await page.getByTestId("compile-graph").click();
  await expect(page.getByTestId("compiler-results")).toContainText('"Dialogue" on Create Object is a required property of the Class it creates and has no asset chosen');

  // The generated Dialogue State enum is offered as a variable's Enum Type.
  await page.getByTestId("class-add-variables").click();
  await page.getByTestId("class-add-variables-menu").getByTestId("search-item-enum").click();
  await page.keyboard.press("Enter");
  const inspector = page.getByTestId("inspector-panel").filter({ visible: true });
  await inspector.getByTestId("inspector-member-type-asset").click();
  const enumPicker = page.getByRole("dialog", { name: "Pick Enum Type" });
  await enumPicker.getByRole("combobox", { name: "Search Assets" }).fill("Dialogue");
  await enumPicker.getByRole("option", { name: /^Dialogue State/ }).click();
  await expect(inspector.getByTestId("inspector-member-type-asset")).toContainText("Dialogue State");
});

/** A Dialogue graph node with no values set on its inputs. */
const dialogueNode = (id: string, type: string, x: number, fields: Record<string, unknown> = {}) =>
  ({ id, type, position: { x, y: 0 }, fields, inputs: {} });
const dialogueWire = (from: string, to: string) =>
  ({ id: `${from}-${to}`, sourceNodeId: from, sourcePinId: "then", targetNodeId: to, targetPinId: "execIn" });

/**
 * A project with Dialogue enabled, a Dialogue of two lines, and a placed Narrator whose Begin Play creates a Dialogue
 * Player with that Dialogue, binds Heard Line to its On Line and starts it; Heard Line logs the line's Text and
 * calls Advance. The Narrator's graph is the one Add Node builds (`fixtures/dialogue-narrator.graph.json`).
 */
async function narratorProject(): Promise<Map<string, Uint8Array>> {
  const files = await minimalProjectFiles();
  const versions = createDefaultMigrationRegistry();
  const project = JSON.parse(new TextDecoder().decode(files.get(PROJECT_FILE)!));
  project.settings.extensionOverrides = { [DIALOGUE_EXTENSION]: { enabled: true } };
  files.set(PROJECT_FILE, new TextEncoder().encode(JSON.stringify(project)));
  const lantern = "5a7e0000-0000-4000-8000-0000000000d1";
  files.set("assets/Lantern.hasset", await encodeAssetDocument({
    guid: lantern, type: DIALOGUE_TYPE, name: "Lantern", version: EXTENSION_ASSET_FORMAT_VERSION,
    payload: { graph: {
      nodes: [
        dialogueNode("start", "start", 0), dialogueNode("hello", "say", 300, { text: "Hello from the lantern keeper." }),
        dialogueNode("bye", "say", 700, { text: "Safe travels." }), dialogueNode("end", "end", 1100),
      ],
      edges: [dialogueWire("start", "hello"), dialogueWire("hello", "bye"), dialogueWire("bye", "end")],
    } },
  }));
  const graph = readFileSync(new URL("./fixtures/dialogue-narrator.graph.json", import.meta.url), "utf8").replaceAll("DIALOGUE_GUID", lantern);
  files.set("assets/Narrator.class.hasset", await encodeAssetDocument({
    guid: "5a7e0000-0000-4000-8000-0000000000d2", type: "Class", name: "Narrator", version: versions.currentVersion("Class"),
    payload: JSON.parse(graph),
  }, { parentClass: "Actor" }));
  const scene = createDefaultScene();
  scene.actors = [...scene.actors.filter((actor) => actor.id === scene.settings.defaultCameraActorId), createActor("narrator", "Narrator", { classId: "Narrator" })];
  files.set(MAIN_SCENE_FILE, await encodeAssetDocument({
    guid: "00000000-0000-4000-8000-000000000001", type: "Scene", name: "Main", version: versions.currentVersion("Scene"),
    payload: scene as unknown as Record<string, unknown>,
  }));
  return files;
}

test("Play runs a Dialogue through a Dialogue Player a Class creates, logging each line it binds On Line to", async ({ page }) => {
  test.setTimeout(180_000);
  await openMinimalTestProject(page, await narratorProject());
  await openMainScene(page);
  await page.getByRole("tab", { name: "Output Log", exact: true }).click();

  // Extension nodes run only in a trusted project: the first Play is refused until the project is trusted.
  await acceptUnsavedPlayPrompts(page);
  await page.getByTestId("play-preview").click();
  const banner = page.getByTestId("project-trust-banner");
  await expect(banner).toContainText("Extension node Start Dialogue", { timeout: 60_000 });
  await expect(page.getByTestId("play-overlay")).toHaveCount(0);
  const failed = page.getByTestId("play-failed-dialog");
  if (await failed.isVisible()) await failed.getByRole("button", { name: "Close" }).click();
  await trustProject(page);
  await acceptUnsavedPlayPrompts(page);
  await page.getByTestId("play-preview").click();
  await waitForPlayOverlay(page);
  await waitForPlayLoaded(page);
  const tick = () => page.evaluate(() => (globalThis as unknown as { __hapticPlayTest: { tickIndex(): number } }).__hapticPlayTest.tickIndex());
  await expect.poll(tick, { timeout: 30_000 }).toBeGreaterThan(30);
  await page.getByTestId("play-overlay-close").click();
  await expect(page.getByTestId("play-overlay")).toHaveCount(0, { timeout: 30_000 });
  // Each line logged once: Heard Line's Advance moved on to the next, and End finished the run.
  const lines = page.getByTestId("output-log-line");
  await expect(lines.filter({ hasText: "Hello from the lantern keeper." })).toHaveCount(1);
  await expect(lines.filter({ hasText: "Safe travels." })).toHaveCount(1);
});
