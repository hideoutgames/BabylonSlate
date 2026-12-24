import { expect, test, type Page } from "@playwright/test";
import { createDefaultScene } from "../packages/core/src/index";
import { openMinimalTestProject } from "./minimal-project";
import { openMainScene } from "./open-test-project";
import { setPreviewScene } from "./preview-parity";

/** The selected actor's position, as the Inspector shows it. */
const position = (page: Page) =>
  Promise.all(["x", "y", "z"].map(async (axis) => Number(await page.getByTestId(`property-actor-position-${axis}`).inputValue())));

test("a Box placed or dropped where a Scene has no floor stands on the grid", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openMinimalTestProject(page);
  await openMainScene(page);
  const scene = createDefaultScene();
  scene.actors = scene.actors.filter((actor) => !actor.components.some(({ type }) => type === "mesh"));
  await setPreviewScene(page, scene);

  // Dropped at the lower middle of the view, where the grid is about 7 m from the camera.
  await page.getByTestId("outliner-add-actor").click();
  const entry = (await page.getByTestId("place-actors-item-shape-box").first().boundingBox())!;
  const canvas = (await page.getByTestId("viewport-canvas").boundingBox())!;
  await page.mouse.move(entry.x + 30, entry.y + entry.height / 2);
  await page.mouse.down();
  await page.mouse.move(canvas.x + canvas.width / 2, canvas.y + canvas.height * 0.75, { steps: 12 });
  await page.mouse.up();
  // The 1 m Box rests its bottom on the grid, in the Undo step that placed it.
  await expect.poll(async () => (await position(page))[1]).toBeCloseTo(50, 1);
  const [x, , z] = await position(page);
  expect(Math.abs(x!)).toBeLessThan(5);
  // In front of the origin, not 25 m from the camera behind the grid.
  expect(z!).toBeLessThan(-300);
  await page.getByTestId("undo-document").click();
  await expect(page.locator('[data-testid^="tree-row-actor:"]').filter({ hasText: /^box$/i })).toHaveCount(0);

  await page.getByTestId("outliner-add-actor").click();
  await page.getByTestId("place-actors-item-shape-box").first().click();
  await expect.poll(async () => (await position(page))[1]).toBeCloseTo(50, 1);
});
