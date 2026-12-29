import { expect, test } from "@playwright/test";
import { createActor, createDefaultScene, lookAtRotation } from "../../../packages/core/src/index.ts";
import { openMinimalTestProject } from "../../../e2e/minimal-project";
import { openMainScene } from "../../../e2e/open-test-project";
import { setPreviewScene } from "../../../e2e/preview-parity";
import { answerIdentity, renderer } from "../out";
test("cost", async ({ page }) => {
  await answerIdentity(page);
  await openMinimalTestProject(page);
  await openMainScene(page);
  console.log(await renderer(page));
  const scene = createDefaultScene();
  scene.settings.grid.showGrid = false;
  const at: [number, number, number] = [0, 342, -940], lit = scene.actors.find((a) => a.components.some((x) => x.classId === "LightComponent"))!;
  lit.transform = { ...lit.transform, position: at, rotation: lookAtRotation(at, [0, 0, 0]) };
  scene.actors = scene.actors.filter((a) => a.components.length > 0);
  scene.actors.push(createActor("sea", "Sea", { transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, components: [{ id: "sea-water", classId: "GlobalWaterVolumeComponent", properties: { depth: 3000 } }] }));
  await setPreviewScene(page, scene);
  await expect(page.getByTestId("viewport-panel")).toHaveAttribute("aria-busy", "false", { timeout: 300_000 });
  for (const [view, pitch] of [["sea", -0.35], ["sky", 0.35]] as const) for (let round = 0; round < 3; round++) for (const mode of ["", "A", "B"]) {
    const r = await page.evaluate(async ({ mode, pitch }) => {
      (globalThis as any).__protoFar = 1000; (globalThis as any).__protoHorizon = mode;
      const host = (globalThis as any).__hapticViewportTest;
      host.setShadowCaptureView([0, 5200, 0], [100000, 5200 + pitch * 100000, 17000], 0.7);
      await new Promise((done) => setTimeout(done, 1500));
      return host.measureFramePacing(4500);
    }, { mode, pitch });
    console.log(view, mode || "0", r.drawnAt.length, "frames", Math.round((r.drawnAt.at(-1) - r.drawnAt[0]) / (r.drawnAt.length - 1) * 10) / 10, "ms");
  }
});
