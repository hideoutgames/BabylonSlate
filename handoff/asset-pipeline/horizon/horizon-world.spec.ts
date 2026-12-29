import { test } from "@playwright/test";
import { createFeatureTestProject, openFeatureTestScene, seedEngineSettings } from "../../../e2e/feature-test-project";
import { answerIdentity, outputFolder } from "../out";
const H = outputFolder("horizon");
test("world", async ({ page }) => {
  await answerIdentity(page);
  await seedEngineSettings(page);
  const t = Date.now(), log = (m: string) => console.log(m, Math.round((Date.now() - t) / 1000), "s");
  await createFeatureTestProject(page, 900_000);
  log("created");
  await openFeatureTestScene(page, "world", 900_000, { discardUnsaved: true });
  log("opened");
  await page.waitForTimeout(8000);
  const canvas = page.getByTestId("viewport-canvas");
  await canvas.screenshot({ path: `${H}/world-open.png` });
  // The scene's own camera stands at (-4, 52, -82) m and looks at (4, 0, 6): as it is, and raised to the horizon.
  const views: Record<string, [number[], number[], number]> = {
    camera: [[-4, 52, -82], [4, 0, 6], 1000],
    level: [[-4, 52, -82], [4, 46, 6], 1000],
    levelEditor: [[-4, 52, -82], [4, 46, 6], 10000],
    out: [[-4, 20, -82], [120, 12, -180], 1000],
    shore: [[-60, 4, -50], [-160, 3, -110], 1000],
  };
  for (const [name, [at, to, far]] of Object.entries(views)) for (const mode of ["", "A", "B"]) {
    await page.evaluate(({ at, to, far, mode }) => {
      (globalThis as any).__protoFar = far; (globalThis as any).__protoHorizon = mode;
      (globalThis as any).__hapticViewportTest.setShadowCaptureView(at.map((v) => v * 100), to.map((v) => v * 100), (45 * Math.PI) / 180);
    }, { at, to, far, mode });
    await page.waitForTimeout(4000);
    await canvas.screenshot({ path: `${H}/world-${name}-${mode || "0"}.png` });
  }
  log("shot");
});
