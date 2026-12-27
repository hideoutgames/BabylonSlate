import { expect, test, type Locator } from "@playwright/test";
import { createActor, createDefaultScene } from "../packages/core/src/index.ts";
import { openMinimalTestProject } from "./minimal-project";
import { openMainScene } from "./open-test-project";
import { clickPlayAndWaitForOverlay, runConsoleCommand, waitForPlayLoaded } from "./play";
import { setPreviewScene } from "./preview-parity";

/** The mean colour of the lower third of what a canvas shows. */
const lowerThird = (canvas: Locator) => canvas.evaluate((node: HTMLCanvasElement) => {
  const copy = document.createElement("canvas"), top = Math.floor(node.height * 2 / 3);
  copy.width = 32;
  copy.height = 12;
  const context = copy.getContext("2d")!;
  context.drawImage(node, 0, top, node.width, node.height - top, 0, 0, copy.width, copy.height);
  const data = context.getImageData(0, 0, copy.width, copy.height).data, sum = [0, 0, 0];
  for (let i = 0; i < data.length; i += 4) for (const c of [0, 1, 2]) sum[c]! += data[i + c]!;
  return sum.map((value) => Math.round(value / (data.length / 4)));
});
/** The largest difference of a channel. Waves alone move it by 1 or 2; two styles differ by 8 even in dim light. */
const apart = (a: number[], b: number[]) => Math.max(...a.map((value, channel) => Math.abs(value - b[channel]!)));

test("Project Settings chooses the Water Style, a Scene overrides it, and Play draws the Scene's until a command changes it", async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  await openMinimalTestProject(page);
  const scene = createDefaultScene();
  scene.settings.grid.showGrid = false;
  scene.actors = [
    createActor("sea", "Sea", {
      transform: { position: [0, -100, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
      components: [{ id: "sea-water", classId: "GlobalWaterVolumeComponent", properties: { depth: 3000 } }],
    }),
    createActor("sun", "Sun", {
      transform: { position: [0, 500, 0], rotation: [0.42, 0, 0, 0.91], scale: [1, 1, 1] },
      components: [{ id: "sun-light", classId: "LightComponent", properties: { lightKind: "directional", color: [1, 1, 1], intensity: 3 } }],
    }),
  ];
  await openMainScene(page);
  await setPreviewScene(page, scene);
  const viewport = page.getByTestId("viewport-canvas"), idle = () => expect(page.getByTestId("viewport-panel")).toHaveAttribute("aria-busy", "false", { timeout: 120_000 });
  await idle();
  const shown = async (style: string) => {
    await viewport.screenshot({ path: testInfo.outputPath(`${style}.png`) });
    return lowerThird(viewport);
  };
  const brightDay = await shown("bright-day");

  await page.getByTestId("settings-menu").click();
  await page.getByTestId("project-settings").click();
  await page.getByTestId("settings-modal-category-rendering").click();
  const settings = page.getByTestId("settings-modal"), water = settings.getByRole("button", { name: "Water", exact: true });
  if ((await water.getAttribute("aria-expanded")) !== "true") await water.click();
  const style = page.getByTestId("setting-water-style");
  await expect(style).toHaveText(/Bright Day/);
  await style.click();
  await page.getByTestId("water-style-tropical").click();
  await expect(style).toHaveText(/Tropical/);
  await settings.getByRole("button", { name: "Done", exact: true }).click();
  await idle();
  await expect.poll(async () => apart(await lowerThird(viewport), brightDay), { timeout: 60_000 }).toBeGreaterThan(6);
  const tropical = await shown("tropical");

  const overrides = page.getByTestId("scene-water-settings");
  if (!(await overrides.isVisible())) await page.getByRole("button", { name: "Water", exact: true }).first().click();
  const override = overrides.getByRole("combobox", { name: "Water Style" });
  await expect(override).toHaveText(/Tropical/);
  await override.click();
  await page.getByRole("option", { name: "Storm", exact: true }).click();
  await expect.poll(async () => apart(await lowerThird(viewport), tropical), { timeout: 60_000 }).toBeGreaterThan(6);

  await clickPlayAndWaitForOverlay(page);
  await waitForPlayLoaded(page, 180_000);
  const played = () => page.evaluate(() => (globalThis as unknown as {
    __hapticPlayTest: { scalability(): { effective: { render: { water?: { style: string } } } } | null };
  }).__hapticPlayTest.scalability()?.effective.render.water?.style);
  await expect.poll(played, { timeout: 60_000 }).toBe("storm");
  // Confirmed once the water draws it.
  await runConsoleCommand(page, "waterstyle sunny");
  await expect.poll(played, { timeout: 60_000 }).toBe("sunny");
});
