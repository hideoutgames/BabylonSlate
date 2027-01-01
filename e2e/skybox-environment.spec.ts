import { expect, test, type Locator } from "@playwright/test";
import {
  createActor,
  createDefaultScene,
  createMeshComponent,
  createSkyboxComponent,
  identitySerializedTransform,
  type EnvironmentSource,
} from "../packages/core/src/index.ts";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { MATERIAL_PAYLOAD_VERSION } from "../packages/assets/src/migration";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { createDefaultMaterialDocument } from "../packages/shader-graph/src/document";
import { openMinimalTestProject } from "./minimal-project";
import { openMainScene } from "./open-test-project";
import { setPreviewScene } from "./preview-parity";
import { clickPlayAndWaitForOverlay } from "./play";

/** Mean brightness of the canvas centre, where the sphere fills the view. */
function centreBrightness(canvas: Locator): Promise<number> {
  return canvas.evaluate((node: HTMLCanvasElement) => {
    if (!node.width || !node.height) return 0;
    const copy = document.createElement("canvas");
    copy.width = copy.height = 16;
    const context = copy.getContext("2d")!;
    const side = Math.min(node.width, node.height) * 0.2;
    context.drawImage(node, (node.width - side) / 2, (node.height - side) / 2, side, side, 0, 0, 16, 16);
    const pixels = context.getImageData(0, 0, 16, 16).data;
    let sum = 0;
    for (let i = 0; i < pixels.length; i += 4) sum += (pixels[i]! + pixels[i + 1]! + pixels[i + 2]!) / 3;
    return sum / (pixels.length / 4);
  });
}

/** A rough metal: it has no colour of its own and shows the sky blurred, which the lighting cube's smaller mips hold. */
const METAL_GUID = "00000000-0000-4000-8000-000000000181";
async function roughMetalFile(): Promise<Uint8Array> {
  const material = createDefaultMaterialDocument("Rough Metal");
  const output = material.nodes.find((node) => node.id === "output")!;
  output.properties = { ...output.properties, "default:metallic": [1], "default:roughness": [0.6] };
  return encodeAssetDocument({
    guid: METAL_GUID, type: "Material", name: "Rough Metal", version: MATERIAL_PAYLOAD_VERSION, payload: material as unknown as Record<string, unknown>,
  });
}

// A lightless sphere in front of the default sky: only image-based lighting can brighten it.
function skyLitScene(environmentSource: EnvironmentSource, materialGuid: string | null = null) {
  const scene = createDefaultScene();
  scene.settings.environmentColor = [0, 0, 0];
  scene.settings.environmentSource = environmentSource;
  scene.settings.grid.showGrid = false;
  scene.settings.shadowOverrides = { enabled: false };
  const camera = scene.actors.find((actor) => actor.id === scene.settings.defaultCameraActorId)!;
  camera.transform = { ...identitySerializedTransform(), position: [0, 0, -400] };
  const mesh = createMeshComponent("ball-mesh", "sphere");
  mesh.properties.materialGuid = materialGuid;
  scene.actors = [
    camera,
    createActor("sky", "Skybox", { components: [createSkyboxComponent("sky-component")] }),
    createActor("ball", "Ball", { transform: { ...identitySerializedTransform(), scale: [3, 3, 3] }, components: [mesh] }),
  ];
  return scene;
}

test("a Skybox environment source lights surfaces from the sky in the editor and Play", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  // The sky is GGX-filtered on the GPU; a failure would silently fall back to the raw sky.
  const filterErrors: string[] = [];
  page.on("console", (message) => {
    if (["warning", "error"].includes(message.type()) && /environment (filtering|lighting) failed|GL_INVALID|WebGL: INVALID_/i.test(message.text())) filterErrors.push(message.text());
  });
  const files = await minimalProjectFiles();
  files.set("assets/Rough Metal.material.hasset", await roughMetalFile());
  await openMinimalTestProject(page, files);
  await openMainScene(page);
  const viewport = page.getByTestId("viewport-canvas");
  const ready = () => expect(page.getByTestId("viewport-panel")).toHaveAttribute("data-scene-ready", "true", { timeout: 30_000 });

  await setPreviewScene(page, skyLitScene("none"));
  await ready();
  await page.waitForTimeout(500);
  const dark = await centreBrightness(viewport);
  await viewport.screenshot({ path: testInfo.outputPath("source-none.png") });

  await setPreviewScene(page, skyLitScene("skybox"));
  await ready();
  await expect.poll(() => centreBrightness(viewport), { timeout: 20_000 }).toBeGreaterThan(dark + 25);
  await viewport.screenshot({ path: testInfo.outputPath("source-skybox.png") });

  await setPreviewScene(page, skyLitScene("skybox", METAL_GUID));
  await ready();
  await expect.poll(() => centreBrightness(viewport), { message: "a rough metal shows the sky", timeout: 20_000 }).toBeGreaterThan(dark + 60);
  await viewport.screenshot({ path: testInfo.outputPath("source-skybox-metal.png") });

  await clickPlayAndWaitForOverlay(page);
  const play = page.getByTestId("play-canvas");
  await expect.poll(() => centreBrightness(play), { timeout: 30_000 }).toBeGreaterThan(dark + 25);
  await play.screenshot({ path: testInfo.outputPath("play-skybox.png") });
  expect(filterErrors).toEqual([]);
});

test("Image-Based Lighting off darkens what a Cubemap sky lights, not the sky's own picture", async ({ page }) => {
  test.setTimeout(120_000);
  await openMinimalTestProject(page, await minimalProjectFiles());
  await openMainScene(page);
  const viewport = page.getByTestId("viewport-canvas");
  /** The ball at the centre, which only the sky lights, and the sky over it, from one picture. */
  const brightness = () => viewport.evaluate((node: HTMLCanvasElement) => {
    if (!node.width || !node.height) return { ball: 0, sky: 0 };
    const copy = document.createElement("canvas");
    copy.width = copy.height = 16;
    const context = copy.getContext("2d")!;
    const side = Math.min(node.width, node.height) * 0.1;
    const mean = (top: number) => {
      context.drawImage(node, (node.width - side) / 2, top, side, side, 0, 0, 16, 16);
      const pixels = context.getImageData(0, 0, 16, 16).data;
      return pixels.reduce((sum, value, index) => index % 4 === 3 ? sum : sum + value, 0) / (pixels.length / 4 * 3);
    };
    return { ball: mean((node.height - side) / 2), sky: mean(0) };
  });
  const scene = skyLitScene("skybox");
  Object.assign(scene.actors.find((actor) => actor.id === "sky")!.components[0]!.properties, { sky: "cubemap" });
  scene.settings.environmentLighting = { intensity: 1 };
  await setPreviewScene(page, scene);
  await expect(page.getByTestId("viewport-panel")).toHaveAttribute("data-scene-ready", "true", { timeout: 30_000 });
  await expect.poll(async () => (await brightness()).ball, { timeout: 20_000 }).toBeGreaterThan(40);
  const lit = await brightness();
  expect(lit.sky).toBeGreaterThan(40);

  scene.settings.environmentLighting = { enabled: false };
  await setPreviewScene(page, scene);
  await expect.poll(async () => (await brightness()).ball, { timeout: 20_000 }).toBeLessThan(10);
  const unlit = await brightness();
  console.log(`cubemap sky: ${JSON.stringify({ lit, unlit })}`);
  expect(Math.abs(unlit.sky - lit.sky)).toBeLessThan(2);
});
