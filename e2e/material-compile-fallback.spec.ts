import { expect, test, type Locator } from "@playwright/test";
import { createActor, createDefaultScene, createMeshComponent, MAIN_SCENE_FILE } from "../packages/core/src/index.ts";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultMigrationRegistry, MATERIAL_PAYLOAD_VERSION } from "../packages/assets/src/migration";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { createDefaultMaterialDocument } from "../packages/shader-graph/src/document";
import { openMinimalTestProject } from "./minimal-project";
import { openMainScene } from "./open-test-project";
import { clickPlayAndWaitForOverlay, waitForPlayLoaded, waitForPreviewBuildBoot } from "./play";

const ROCK_GUID = "00000000-0000-4000-8000-000000000181";

/** A Scene whose box draws "Rock", a Material whose Custom GLSL names a symbol that does not exist. */
async function brokenMaterialProject(): Promise<Map<string, Uint8Array>> {
  const files = await minimalProjectFiles();
  const rock = createDefaultMaterialDocument("Rock");
  rock.nodes.push({ id: "glsl", type: "custom.glsl", position: { x: 0, y: 200 },
    properties: { inputs: [], outputs: [{ id: "out", name: "Out", type: "vec3" }], body: "return Missing;" } });
  rock.edges = [{ id: "glsl-output", sourceNodeId: "glsl", sourcePinId: "out", targetNodeId: "output", targetPinId: "baseColor" }];
  files.set("assets/Rock.material.hasset", await encodeAssetDocument({
    guid: ROCK_GUID, type: "Material", name: "Rock", version: MATERIAL_PAYLOAD_VERSION, payload: rock as unknown as Record<string, unknown>,
  }));
  const scene = createDefaultScene();
  const boxes = [-200, 0, 200].map((x, index) => {
    const mesh = createMeshComponent(`mesh-${index}`, "box");
    mesh.properties.materialGuid = ROCK_GUID;
    const box = createActor(`box-${index}`, `Box ${index}`, { components: [mesh] });
    box.transform.position = [x, 0, 0];
    return box;
  });
  scene.actors.push(...boxes);
  files.set(MAIN_SCENE_FILE, await encodeAssetDocument({
    guid: "00000000-0000-4000-8000-000000000001", type: "Scene", name: "Main",
    version: createDefaultMigrationRegistry().currentVersion("Scene"), payload: scene as unknown as Record<string, unknown>,
  }, { dependencies: [ROCK_GUID] }));
  return files;
}

/** The checkerboard's two colors, as shares of the canvas. */
function checkerboard(canvas: Locator): Promise<{ pink: number; black: number }> {
  return canvas.evaluate((node) => {
    const source = node as HTMLCanvasElement;
    const copy = document.createElement("canvas");
    copy.width = source.width;
    copy.height = source.height;
    const context = copy.getContext("2d")!;
    context.drawImage(source, 0, 0);
    const { data } = context.getImageData(0, 0, copy.width, copy.height);
    let pink = 0;
    let black = 0;
    for (let at = 0; at < data.length; at += 4) {
      const [r, g, b] = [data[at]!, data[at + 1]!, data[at + 2]!];
      if (r > 150 && b > 150 && g < 90) pink += 1;
      else if (r < 12 && g < 12 && b < 12) black += 1;
    }
    return { pink: pink / (data.length / 4), black: black / (data.length / 4) };
  });
}

async function expectCheckerboard(canvas: Locator): Promise<void> {
  await expect.poll(async () => {
    const { pink, black } = await checkerboard(canvas);
    return pink > 0.004 && black > 0.004;
  }, { timeout: 60_000 }).toBe(true);
}

test("a Material that does not compile draws a checkerboard in the Viewport, Play and Preview Build, which keep running", async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  await openMinimalTestProject(page, await brokenMaterialProject());
  await openMainScene(page);
  await expectCheckerboard(page.getByTestId("viewport-canvas"));
  await page.screenshot({ path: testInfo.outputPath("viewport.png") });

  await clickPlayAndWaitForOverlay(page);
  await waitForPlayLoaded(page);
  await expectCheckerboard(page.getByTestId("play-canvas"));
  const tick = () => page.evaluate(() => (globalThis as unknown as { __hapticPlayTest: { tickIndex(): number } }).__hapticPlayTest.tickIndex());
  const before = await tick();
  await expect.poll(tick, { timeout: 30_000 }).toBeGreaterThan(before + 30);
  await page.screenshot({ path: testInfo.outputPath("play.png") });
  await page.getByTestId("play-overlay-close").click();
  // Three boxes draw it; the report has the one shader error, naming the Material and its node.
  const report = page.getByTestId("preview-session-report");
  await expect(report).toBeVisible();
  for (const toggle of await report.getByTestId("session-report-group-toggle").all()) await toggle.click();
  await expect(report.getByTestId("session-report-row")).toHaveCount(1);
  await expect(report.getByTestId("session-report-row")).toContainText('Material "Rock", node "Custom GLSL": ');
  await page.keyboard.press("Escape");

  // The packaged player, as an exported game runs it.
  await page.getByTestId("debug-menu").click();
  await page.getByTestId("preview-build-toggle").click();
  await page.getByTestId("play-preview").click();
  await waitForPreviewBuildBoot(page);
  const canvas = page.frameLocator('[data-testid="preview-build-iframe"]').getByTestId("player-canvas");
  await expectCheckerboard(canvas);
  await page.screenshot({ path: testInfo.outputPath("preview-build.png") });
});
