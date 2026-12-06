import { expect, test, type Locator, type Page } from "@playwright/test";
import { createActor, createDefaultScene, createMeshComponent, MAIN_SCENE_FILE } from "../packages/core/src/index.ts";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { openMinimalTestProject } from "./minimal-project";
import { openMainScene, waitForSceneViewportReady } from "./open-test-project";
import { clickPlayAndWaitForOverlay, showOverlayButtons, waitForPlayLoaded } from "./play";

const SCENE_GUID = "00000000-0000-4000-8000-000000000001";

type LoadingObservation = { phases: string[]; loadIds: string[]; dialogShown: boolean; stopped: boolean; observer: MutationObserver };

/**
 * Record the load phases and ids Play publishes on its overlay root, and whether any loading dialog showed. With
 * `stop`, press Play's Stop as soon as the next load is preparing.
 */
async function trackLoading(page: Page, stop = false) {
  await page.evaluate((stop) => {
    const global = globalThis as unknown as { loadingObservation?: LoadingObservation };
    global.loadingObservation?.observer.disconnect();
    const observation: LoadingObservation = { phases: [], loadIds: [], dialogShown: false, stopped: false, observer: new MutationObserver((records) => {
      if (document.querySelector('[data-testid="scene-loading-dialog"]')) observation.dialogShown = true;
      // A phase can be replaced in the task that published it: the game acknowledges a Change Scene's paint at the
      // end of the frame that began it.
      for (const record of records) {
        if (record.attributeName === "data-scene-load-phase" && record.oldValue && !observation.phases.includes(record.oldValue)) observation.phases.push(record.oldValue);
      }
      const root = document.querySelector<HTMLElement>('[data-testid="play-overlay"]');
      if (root?.dataset.sceneLoading !== "true") return;
      const phase = root.dataset.sceneLoadPhase ?? "";
      if (phase && !observation.phases.includes(phase)) observation.phases.push(phase);
      const id = root.dataset.sceneLoadId;
      if (id && !observation.loadIds.includes(id)) observation.loadIds.push(id);
      if (stop && !observation.stopped && observation.phases.includes("Preparing Scene")) {
        const button = document.querySelector<HTMLButtonElement>('[data-testid="play-overlay-close"]');
        if (button) { observation.stopped = true; button.click(); }
      }
    }) };
    observation.observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeOldValue: true });
    global.loadingObservation = observation;
  }, stop);
}

async function observation(page: Page) {
  return page.evaluate(() => {
    const { phases, loadIds, dialogShown } = (globalThis as unknown as { loadingObservation: LoadingObservation }).loadingObservation;
    return { phases, loadIds, dialogShown };
  });
}

async function boxes(host: Locator) {
  return host.evaluate(() => {
    const global = globalThis as unknown as {
      __hapticPlayTest?: { visuals: () => Array<{ visible: boolean }> };
    };
    return global.__hapticPlayTest?.visuals().filter((visual) => visual.visible).length ?? 0;
  });
}

async function renderedPixels(canvas: Locator) {
  return canvas.evaluate((node: HTMLCanvasElement) => {
    const copy = document.createElement("canvas");
    copy.width = node.width;
    copy.height = node.height;
    const context = copy.getContext("2d")!;
    context.drawImage(node, 0, 0);
    const pixels = context.getImageData(0, 0, copy.width, copy.height).data;
    let count = 0;
    for (let i = 0; i < pixels.length; i += 4) if (pixels[i]! + pixels[i + 1]! + pixels[i + 2]! > 100) count++;
    return count;
  });
}

// Preview Build scene loading is not part of this CI journey.
for (const mode of ["Play"] as const) {
  test(`${mode} presents repeated Scene loads without a loading dialog and Stop cancels the next reload`, async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => { if (message.type() === "error" && /Scene loading failed|Unable to compile|CONTEXT_LOST/i.test(message.text())) errors.push(message.text()); });
    const files = await minimalProjectFiles();
    const scene = createDefaultScene();
    scene.settings.environmentSource = "none";
    scene.settings.environmentColor = [0, 0, 0];
    scene.settings.grid.showGrid = false;
    scene.settings.shadowOverrides = { enabled: false };
    scene.actors = scene.actors.filter((actor) => actor.id === scene.settings.defaultCameraActorId);
    scene.actors[0]!.transform.position = [0, 1.5, -10];
    scene.actors[0]!.transform.rotation = [0, 0, 0, 1];
    scene.actors.push(createActor("fill", "Fill", { components: [{ id: "fill-light", classId: "HemisphericFillLightComponent", properties: { intensity: 1, color: [1, 1, 1], groundColor: [1, 1, 1] } }] }));
    for (let i = 0; i < 48; i++) scene.actors.push(createActor(`box-${i}`, `Box ${i}`, {
      transform: { position: [(i % 8) * 0.6 - 2.1, Math.floor(i / 8) * 0.6, 0], rotation: [0, 0, 0, 1], scale: [0.4, 0.4, 0.4] },
      components: [createMeshComponent(`mesh-${i}`, "box")],
    }));
    files.set(MAIN_SCENE_FILE, await encodeAssetDocument({ guid: SCENE_GUID, type: "Scene", name: "Main", version: createDefaultMigrationRegistry().currentVersion("Scene"), payload: scene as unknown as Record<string, unknown> }));
    await openMinimalTestProject(page, files);
    await showOverlayButtons(page, ["console"]);
    await openMainScene(page);
    await waitForSceneViewportReady(page);
    await trackLoading(page);
    await clickPlayAndWaitForOverlay(page);
    const host = page.getByTestId("play-overlay");
    await waitForPlayLoaded(page, 30_000);
    // The first load published its phases on the overlay root and showed no loading dialog.
    expect(await observation(page)).toEqual(expect.objectContaining({ dialogShown: false, phases: expect.arrayContaining(["Presenting First Frame"]) }));
    const canvas = page.getByTestId("play-canvas");
    // The first presented frame after a load waits for the GPU's first draw on software GL.
    await expect.poll(() => renderedPixels(canvas), { timeout: 30_000 }).toBeGreaterThan(500);
    await expect.poll(() => boxes(host)).toBe(48);
    const meshCount = await host.evaluate(() => (globalThis as unknown as { __hapticPlayTest: { liveObjectCounts: () => { meshes: number } } }).__hapticPlayTest.liveObjectCounts().meshes);
    await page.getByTestId("play-console-open").click();
    for (let reload = 0; reload < 2; reload++) {
      await trackLoading(page);
      const before = Number(await host.getAttribute("data-scene-load-id"));
      await page.getByTestId("debug-console-input").fill(`changescene ${SCENE_GUID}`);
      await page.getByTestId("debug-console-submit").click();
      // The change runs on the game's next tick: on a slow software GPU its phases can take several seconds each.
      await expect.poll(async () => (await observation(page)).phases, { timeout: 30_000 }).toContain("Preparing Scene");
      await waitForPlayLoaded(page, 30_000);
      const reloaded = await observation(page);
      expect(reloaded.phases).toContain("Presenting First Frame");
      expect(reloaded.dialogShown).toBe(false);
      expect(Number(await host.getAttribute("data-scene-load-id"))).toBeGreaterThan(before);
      await expect.poll(() => boxes(host)).toBe(48);
      await expect.poll(() => renderedPixels(canvas), { timeout: 30_000 }).toBeGreaterThan(500);
      await expect.poll(() => host.evaluate(() => (globalThis as unknown as { __hapticPlayTest: { liveObjectCounts: () => { meshes: number } } }).__hapticPlayTest.liveObjectCounts().meshes)).toBe(meshCount);
    }
    await page.getByTestId("debug-console").getByRole("button", { name: "Close", exact: true }).click();
    await expect(page.getByTestId("debug-console")).toBeHidden();
    await canvas.screenshot({ path: testInfo.outputPath("scene-reloaded.png") });
    await page.getByTestId("play-console-open").click();
    await trackLoading(page, true);
    await page.getByTestId("debug-console-input").fill(`changescene ${SCENE_GUID}`);
    await page.getByTestId("debug-console-submit").click();
    // Play's Stop ends Play during the next reload.
    await expect(host).toHaveCount(0);
    await waitForSceneViewportReady(page);
    expect(errors).toEqual([]);
  });
}
