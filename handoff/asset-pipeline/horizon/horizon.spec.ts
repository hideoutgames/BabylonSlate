import { expect, test } from "@playwright/test";
import { createActor, createDefaultScene, lookAtRotation } from "../../../packages/core/src/index.ts";
import { openMinimalTestProject } from "../../../e2e/minimal-project";
import { openMainScene } from "../../../e2e/open-test-project";
import { setPreviewScene } from "../../../e2e/preview-parity";

import { answerIdentity, outputFolder, renderer } from "../out";
import { CASES, type Case } from "./cases";

const H = outputFolder("horizon");

test("horizon", async ({ page }) => {
  const cases: Case[] = CASES;
  await answerIdentity(page);
  page.on("pageerror", (error) => console.log("PAGEERROR", error.message));
  await openMinimalTestProject(page);
  await openMainScene(page);
  console.log(await renderer(page));
  const M = 100;
  let last = "";
  for (const c of cases) {
    const key = JSON.stringify([c.sky, c.sun, c.water, c.fog, c.matches, c.density, c.ground]);
    if (key !== last) {
      last = key;
      const scene = createDefaultScene();
      scene.settings.grid.showGrid = false;
      const rad = (c.sun * Math.PI) / 180, at: [number, number, number] = [0, Math.sin(rad) * 1000, -Math.cos(rad) * 1000];
      const lit = scene.actors.find((a) => a.components.some((x) => x.classId === "LightComponent"))!;
      lit.transform = { ...lit.transform, position: at, rotation: lookAtRotation(at, [0, 0, 0]) };
      scene.actors = scene.actors.filter((a) => a.components.length > 0);
      scene.settings.fogEnabled = c.fog !== false;
      scene.settings.fogMatchesSky = c.matches !== false;
      if (c.density !== undefined) scene.settings.fogDensity = c.density / M;
      if (c.sky) for (const a of scene.actors) for (const x of a.components) if (x.classId === "SkyboxComponent") x.properties = { ...x.properties, sky: c.sky };
      if (c.water) scene.actors.push(createActor("sea", "Sea", { transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, components: [{ id: "sea-water", classId: "GlobalWaterVolumeComponent", properties: { depth: 3000 } }] }));
      if (c.ground) scene.actors.push(createActor("floor", "Floor", { transform: { position: [0, -50, 0], rotation: [0, 0, 0, 1], scale: [30000, 1, 30000] }, components: [{ id: "floor-mesh", classId: "MeshComponent", properties: { primitive: "box", size: 100 } }] }));
      await setPreviewScene(page, scene);
      await expect(page.getByTestId("viewport-panel")).toHaveAttribute("aria-busy", "false", { timeout: 300_000 });
      await page.waitForTimeout(3000);
    }
    // The sun stands at azimuth 0 (towards -z): a view at `az` looks that far away from it.
    await page.evaluate(({ c }) => {
      const a = (c.az * Math.PI) / 180, eye = c.eye * 100, d = 100000, p = ((c.pitch ?? 0) * Math.PI) / 180;
      (globalThis as any).__protoFar = c.far;
      (globalThis as any).__protoHorizon = c.mode ?? "";
      (globalThis as any).__hapticViewportTest.setShadowCaptureView([0, eye, 0], [Math.sin(a) * d, eye + Math.tan(p) * d, -Math.cos(a) * d], ((c.fov ?? 40) * Math.PI) / 180);
    }, { c });
    await page.waitForTimeout(1500);
    const canvas = page.getByTestId("viewport-canvas");
    await canvas.screenshot({ path: `${H}/${c.name}.png` });
  }
});
