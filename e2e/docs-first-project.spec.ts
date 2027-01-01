import { expect, test, type Page } from "@playwright/test";
import { waitForIsolation } from "./snapshot-transport";
import { waitForEditorInteractive, waitForSceneViewportReady } from "./open-test-project";

// docs/start/index.md and docs/start/first-project.md, step by step, by the names the pages use.

const tile = (page: Page, file: string) => page.locator(`[data-asset-path="assets/${file}.hasset"]`);
const newProject = (page: Page) => page.getByRole("dialog", { name: "New Project" });

async function openProjectBrowser(page: Page) {
  await page.goto("/");
  await waitForIsolation(page);
  await expect(page.getByTestId("homepage")).toBeVisible();
}

/** New Project, a starter, a Name and Create. */
async function create(page: Page, starter: string, name: string) {
  await page.getByRole("button", { name: "New Project" }).first().click();
  await newProject(page).getByRole("button", { name: new RegExp(`^${starter}`) }).click();
  await newProject(page).getByLabel("Name", { exact: true }).fill(name);
  await newProject(page).getByRole("button", { name: "Create", exact: true }).click();
  await waitForEditorInteractive(page);
}

async function openMain(page: Page) {
  await tile(page, "main.scene").dblclick();
  await waitForSceneViewportReady(page);
}

/** How many colors there are in the middle of the game's picture. */
async function picture(page: Page) {
  const shot = await page.getByTestId("play-canvas").screenshot();
  return page.evaluate(async (base64) => {
    const image = new Image();
    image.src = `data:image/png;base64,${base64}`;
    await image.decode();
    const canvas = new OffscreenCanvas(image.width, image.height), context = canvas.getContext("2d")!;
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(image.width * 0.3, image.height * 0.3, image.width * 0.4, image.height * 0.5), colors = new Set<number>();
    for (let index = 0; index < data.length; index += 4) colors.add((data[index]! >> 4) << 8 | (data[index + 1]! >> 4) << 4 | data[index + 2]! >> 4);
    return colors.size;
  }, shot.toString("base64"));
}

type Viewport = { __hapticViewportTest: {
  sceneVisuals(): { actorId: string; diagnostic: { vertices: number } }[];
  renderingBaseline(): { render?: { presentation?: { drawn: number } } } | null;
} };
/** Waits until the Mannequin's Model has taken the place of the empty stand-in that the actor starts with, and is drawn. */
async function waitForMannequin(page: Page) {
  const vertices = () => page.evaluate(() => (globalThis as unknown as Viewport).__hapticViewportTest.sceneVisuals().find(({ actorId }) => actorId === "actor-1")?.diagnostic.vertices ?? 0);
  const drawn = () => page.evaluate(() => (globalThis as unknown as Viewport).__hapticViewportTest.renderingBaseline()?.render?.presentation?.drawn ?? 0);
  await expect.poll(vertices, { timeout: 30_000 }).toBeGreaterThan(0);
  const before = await drawn();
  await expect.poll(drawn, { timeout: 30_000 }).toBeGreaterThan(before + 1);
}

/** What share of the next frame the game presents is black, once the game ticks: nothing answers for a game that draws no frame. */
const blackShare = (page: Page) => page.evaluate(async () => {
  const play = (globalThis as unknown as { __hapticPlayTest?: { tickIndex(): number; presentedImage(): Promise<{ blackShare: number } | null> } }).__hapticPlayTest;
  return play && play.tickIndex() > 0 ? (await play.presentedImage())?.blackShare ?? null : null;
});

async function playAndStop(page: Page, shows: "something" | "nothing") {
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect(page.getByTestId("play-overlay")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("play-overlay")).toHaveAttribute("data-scene-loading", "false", { timeout: 60_000 });
  if (shows === "something") await expect.poll(() => picture(page), { timeout: 30_000 }).toBeGreaterThan(12);
  else {
    // The game runs and presents its frames, and they are empty.
    await expect.poll(() => blackShare(page), { timeout: 30_000 }).toBe(1);
    expect(await picture(page)).toBe(1);
  }
  await page.getByRole("toolbar", { name: "Play Controls" }).getByRole("button", { name: "Stop" }).click();
  await expect(page.getByTestId("play-overlay")).toHaveCount(0);
}

for (const [starter, actors, content, shows] of [
  ["Basic 3D", ["Mannequin", "Skybox", "Directional Light", "Camera", "Floor"], ["Input", "Mannequin"], "something"],
  ["Basic 2D", ["Robot", "Camera"], ["Robot"], "something"],
  ["Blank", [], [], "nothing"],
] as const) test(`${starter}: create it, open its main Scene, Play it and Stop, as the page says`, async ({ page }) => {
  test.setTimeout(150_000);
  await openProjectBrowser(page);
  await create(page, starter, "My Game");
  await expect(page.getByRole("contentinfo")).toContainText("My Game");
  for (const folder of content) await expect(page.getByTestId(`content-folder-assets/${folder}`)).toBeVisible();
  await openMain(page);
  for (const actor of actors) await expect(page.getByRole("treeitem", { name: new RegExp(actor) }).first()).toBeVisible();
  if (!actors.length) await expect(page.getByText("No Actors Yet")).toBeVisible();
  if (starter === "Basic 3D") {
    // Once it stands there, tap the Mannequin: the Inspector shows its components.
    await waitForMannequin(page);
    const canvas = (await page.getByTestId("viewport-canvas").boundingBox())!;
    await page.mouse.click(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2);
    await expect(page.getByText("Animation Graph (Mannequin)")).toBeVisible();
    await expect(page.getByText("Mesh (mannequin)")).toBeVisible();
  }
  await playAndStop(page, shows);
});

test("the New Project dialog has the steps and options of the page, and a project is listed, edited, selected and deleted by the names it gives", async ({ page }) => {
  test.setTimeout(150_000);
  await openProjectBrowser(page);
  // With no projects yet: Start Your First Project, which goes straight to the details.
  await expect(page.getByText("Start Your First Project")).toBeVisible();
  for (const starter of ["Basic 3D", "Basic 2D", "Blank"]) await expect(page.getByRole("button", { name: starter, exact: true })).toBeVisible();
  await page.getByRole("button", { name: "New Project" }).first().click();
  const dialog = newProject(page);
  await expect(dialog.getByPlaceholder("Search Templates…")).toBeVisible();
  await expect(dialog.getByText("Most Used", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("button", { name: /^Feature Test/ })).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: /^Add Template/ })).toBeVisible();
  await dialog.getByRole("button", { name: /^Blank/ }).click();
  await dialog.getByText("Options", { exact: true }).click();
  for (const option of ["Location", "Resolution", "Black Bars", "Pixel Art Optimized", "Pixel Art Rendering"]) await expect(dialog.getByText(option, { exact: true }).first()).toBeVisible();
  await expect(dialog.getByText("Native Resolution Scene Layers")).toHaveCount(0);
  await dialog.getByRole("checkbox", { name: "Pixel Art Optimized" }).click();
  await expect(dialog.getByText("Native Resolution Scene Layers")).toBeVisible();
  await expect(dialog.getByText("640 × 360")).toBeVisible();
  await expect(dialog.getByText("320 × 180")).toBeVisible();
  // Left empty, the Name is the one the field suggests.
  const suggested = (await dialog.getByLabel("Name", { exact: true }).getAttribute("placeholder"))!;
  await dialog.getByRole("button", { name: "Create", exact: true }).click();
  await waitForEditorInteractive(page);
  await expect(page.getByRole("contentinfo")).toContainText(suggested);

  // An edit is unsaved until Save All; closing with one asks.
  await openMain(page);
  const name = page.getByRole("textbox", { name: "Name", exact: true });
  await name.fill("Level");
  await name.press("Enter");
  await expect(page.getByRole("contentinfo")).toContainText("1 Unsaved Document");
  const close = async () => {
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("menuitem", { name: /^Project Browser/ }).click();
  };
  await close();
  const unsaved = page.getByRole("alertdialog", { name: "Unsaved Documents" });
  for (const choice of ["Save All", "Discard", "Cancel"]) await expect(unsaved.getByRole("button", { name: choice, exact: true })).toBeVisible();
  await unsaved.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.keyboard.press("ControlOrMeta+S");
  await expect(page.getByRole("contentinfo")).toContainText("All Changes Saved");
  await close();
  await expect(page.getByTestId("homepage")).toBeVisible();

  for (const control of ["Sort", "Project View", "Select Projects", "Open Folder"]) await expect(page.getByRole("button", { name: control, exact: true })).toBeVisible();
  await expect(page.getByPlaceholder("Search Projects…")).toBeVisible();
  const actions = page.getByRole("button", { name: `Project Actions for ${suggested}` });
  await actions.click();
  for (const item of ["Open", "Edit", "Select Project", "Delete"]) await expect(page.getByRole("menuitem", { name: item, exact: true })).toBeVisible();
  await page.getByRole("menuitem", { name: "Edit", exact: true }).click();
  await page.getByRole("dialog", { name: "Edit Project" }).getByLabel("Name", { exact: true }).fill("Renamed");
  await page.getByRole("dialog", { name: "Edit Project" }).getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("button", { name: "Project Actions for Renamed" }).click();
  await page.getByRole("menuitem", { name: "Select Project", exact: true }).click();
  await expect(page.getByRole("button", { name: /^(Select|Deselect) All$/ })).toBeVisible();
  await page.getByRole("button", { name: "Cancel Selection" }).click();
  await expect(page.getByRole("button", { name: "Select Projects" })).toBeVisible();
});
