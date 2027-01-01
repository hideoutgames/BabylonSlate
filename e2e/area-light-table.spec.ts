import { expect, test, type Page } from "@playwright/test";
import { loadPlayerDistFiles } from "../apps/editor/src/services/load-player-files";
import { createActor, identitySerializedTransform, normalizeRenderSettings } from "../packages/core/src/index";
import { exportGame } from "../packages/exporter/src/index";
import { serveExportFiles } from "./export-static-server";
import { openMainScene, openTestProject } from "./open-test-project";
import { clickPlayAndWaitForOverlay, waitForPreviewBuildBoot } from "./play";
import { setPreviewScene } from "./preview-parity";
import { previewPlacementScene } from "./preview-scene-fixture";
import { SOFTWARE_GL_ARGS } from "./software-gl";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });
const TABLE = /\/area-lights\/areaLightsLTC\.bin/;

/** Three shapes in the dark, and with `lit` a white rectangular light in front of them. */
function darkScene(lit: boolean) {
  const scene = previewPlacementScene();
  scene.actors = scene.actors.filter((actor) => !actor.components.some((component) => component.classId === "LightComponent"));
  scene.settings.environmentColor = [0, 0, 0];
  scene.settings.environmentLighting = { enabled: false };
  if (lit) scene.actors.push(createActor("panel", "Panel", {
    transform: { ...identitySerializedTransform(), position: [0, 100, -400] },
    components: [{ id: "panel-light", classId: "AreaRectLightComponent", parentId: null, properties: { width: 800, height: 400, intensity: 40, color: [1, 1, 1] } }],
  }));
  return scene;
}

/** The canvas as the page shows it, and how many of its pixels are lit. */
async function picture(page: Page) {
  const shot = (await page.getByTestId("player-canvas").screenshot({ style: "#player-hud { visibility: hidden !important; }" })).toString("base64");
  const lit = await page.evaluate(async (base64) => {
    const image = await createImageBitmap(new Blob([Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))], { type: "image/png" }));
    const canvas = new OffscreenCanvas(image.width, image.height), context = canvas.getContext("2d")!;
    context.drawImage(image, 0, 0);
    const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
    let count = 0;
    for (let index = 0; index < data.length; index += 4) if (data[index]! > 60) count++;
    return count;
  }, shot);
  return { shot, lit };
}

test("an exported game shows nothing of a Scene with a rectangular light before its table is there, and never asks for it without one", async ({ browser, baseURL }) => {
  test.setTimeout(120_000);
  const open = async (lit: boolean, held = false) => {
    const exported = await exportGame({
      platform: "web", bundleDebugger: true, startupSceneGuid: "scene", scripts: [],
      renderSettings: normalizeRenderSettings({ customResolution: true, width: 320, height: 180 }),
      assets: [{ guid: "scene", type: "Scene", sceneGuid: "scene", bytes: new TextEncoder().encode(JSON.stringify(darkScene(lit))) }],
      playerFiles: await loadPlayerDistFiles(new URL("/player/", baseURL).href),
    });
    if (!exported.ok) throw new Error(exported.error);
    const server = await serveExportFiles(exported.value.files, { honorRange: false });
    const context = await browser.newContext(), page = await context.newPage();
    let release!: () => void;
    const released = new Promise<void>((resolve) => { release = resolve; });
    let asked = false;
    await page.route(TABLE, async (route) => { asked = true; if (held) await released; await route.continue(); });
    await page.goto(server.url);
    const root = page.getByTestId("player-root");
    return {
      page, root, release, asked: () => asked, requests: () => server.requests.filter((request) => TABLE.test(`/${request.path}`)).map(({ status }) => status),
      shown: async () => { await expect(root).toHaveAttribute("data-scene-loading", "false", { timeout: 30_000 }); await expect.poll(async () => (await picture(page)).lit, { timeout: 30_000 }).toBeGreaterThan(lit ? 200 : -1); },
      close: async () => { await context.close(); await server.close(); },
    };
  };
  const plain = await open(false), prompt = await open(true);
  try {
    await plain.shown();
    await prompt.shown();
    expect([plain.asked(), prompt.requests()]).toEqual([false, [200]]);
    const expected = await picture(prompt.page);
    await prompt.close();
    const late = await open(true, true);
    try {
      await expect.poll(late.asked, { timeout: 30_000 }).toBe(true);
      // The page draws on, and its Scene is still loading: frames that would show it unlit are held.
      await late.page.evaluate(async () => { for (let frame = 0; frame < 20; frame++) await new Promise(requestAnimationFrame); });
      await expect(late.root).toHaveAttribute("data-scene-loading", "true");
      expect((await picture(late.page)).lit).toBe(0);
      late.release();
      await late.shown();
      expect((await picture(late.page)).shot).toBe(expected.shot);
    } finally { await late.close(); }
  } finally { await plain.close(); await prompt.close().catch(() => {}); }
});

test("the editor, Play and a Preview Build each load the table for a Scene with a rectangular light", async ({ page }) => {
  test.setTimeout(150_000);
  const asked: string[] = [], preview: number[] = [];
  page.on("response", (response) => {
    if (!TABLE.test(response.url())) return;
    if (response.frame() !== page.mainFrame()) preview.push(response.status());
    // Packing a Preview Build reads every file of the player, this one too: no view asks for those.
    else if (!new URL(response.url()).pathname.includes("/player/")) asked.push(`${new URL(response.url()).pathname} ${response.status()}`);
  });
  await openTestProject(page);
  await openMainScene(page);
  expect(asked).toEqual([]);
  await setPreviewScene(page, darkScene(true));
  await expect.poll(() => asked).toEqual(["/area-lights/areaLightsLTC.bin 200"]);
  await clickPlayAndWaitForOverlay(page);
  await page.getByTestId("play-overlay-close").click();
  // Play draws with the editor's Engine, so the page has it already; a Preview Build is a page of its own.
  expect(asked).toHaveLength(1);
  await page.getByTestId("debug-menu").click();
  await page.getByTestId("preview-build-toggle").click();
  await page.getByTestId("play-preview").click();
  await waitForPreviewBuildBoot(page);
  await expect.poll(() => preview).toEqual([200]);
  expect(asked).toHaveLength(1);
  await page.getByTestId("preview-build-close").click();
});
