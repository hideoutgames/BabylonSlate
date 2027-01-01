import { expect, test, type Page } from "@playwright/test";
import type { SerializedScene } from "../packages/core/src/scene";
import { parseLandscapeProperties } from "../packages/core/src/landscape";
import { createDefaultScene, MAIN_SCENE_FILE } from "../packages/core/src/project";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { decodeAssetDocument, encodeAssetDocument } from "../packages/assets/src/asset-document";
import { normalizeModelPayload } from "../packages/assets/src/model-payload";
import { encodeUvSphereGlb } from "../packages/render/src/glb-test-fixtures";
import { openMinimalTestProject } from "./minimal-project";
import { openMainScene, waitForSceneViewportReady, waitForEditorInteractive } from "./open-test-project";
import { closeProjectViaSettings } from "./close-project";
import { saveAllIfEnabled } from "./save-all";
import { IPAD_TEST_TAG } from "./ipad-tag";
import { waitForPlayLoaded } from "./play";
import { acceptUnsavedPlayPrompts } from "./unsaved-play";

async function selectMode(page: Page, label: string) {
  await page.getByTestId("scene-mode-select").click();
  await page.getByRole("option", { name: label, exact: true }).click();
  await expect(page.getByTestId("scene-mode-select")).toContainText(label);
  await waitForSceneViewportReady(page);
}
async function content(page: Page): Promise<SerializedScene> {
  return page.evaluate(() => (globalThis as unknown as { __hapticTest: { activeSceneContent(): SerializedScene } }).__hapticTest.activeSceneContent());
}
async function landscapeProjectFiles() {
  const files = await minimalProjectFiles();
  const document = await decodeAssetDocument(files.get(MAIN_SCENE_FILE)!);
  const scene = document.payload as unknown as SerializedScene;
  scene.actors.push(...createDefaultScene().actors.filter((actor) => actor.components.some((component) => component.classId === "LightComponent")));
  files.set(MAIN_SCENE_FILE, await encodeAssetDocument(document, { dependencies: ["00000000-0000-4000-8000-000000000002"] }));
  return files;
}
async function terrainPixelFraction(page: Page) {
  return page.getByTestId("viewport-canvas").evaluate((node: HTMLCanvasElement) => {
    const copy = document.createElement("canvas");
    copy.width = node.width; copy.height = node.height;
    const context = copy.getContext("2d")!;
    context.drawImage(node, 0, 0);
    const pixels = context.getImageData(0, 0, copy.width, copy.height).data;
    let terrain = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      const channels = [pixels[i]!, pixels[i + 1]!, pixels[i + 2]!];
      if (pixels[i + 3]! > 0 && Math.max(...channels) - Math.min(...channels) < 15) terrain++;
    }
    return terrain / (copy.width * copy.height);
  });
}
async function stroke(page: Page, touch: boolean) {
  const box = await page.getByTestId("viewport-canvas").boundingBox();
  expect(box).not.toBeNull();
  const x = box!.x + box!.width / 2; const y = box!.y + box!.height / 2;
  if (touch) {
    const session = await page.context().newCDPSession(page);
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + 24, y }] });
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await session.detach();
  } else {
    await page.mouse.move(x, y); await page.mouse.down();
    await page.mouse.move(x + 24, y, { steps: 4 }); await page.mouse.up();
  }
}
async function toggleWindow(page: Page, id: string) {
  await page.getByTestId("windows-menu").click();
  await page.getByTestId(`windows-menu-${id}`).click();
  await page.keyboard.press("Escape");
}

test.describe("Scene modes", () => {
  test("sculpts terrain and restores independent mode layouts, Focus, and saved content", { tag: IPAD_TEST_TAG }, async ({ page, isMobile }, testInfo) => {
    test.setTimeout(150_000);
    await openMinimalTestProject(page, await landscapeProjectFiles()); await openMainScene(page);
    await expect(page.getByTestId("scene-mode-select")).toContainText("Design");
    const designIslandHeight = (await page.getByTestId("viewport-toolbar-view").boundingBox())!.height;
    await selectMode(page, "Landscape");
    expect((await page.getByTestId("viewport-toolbar-view").boundingBox())!.height).toBe(designIslandHeight);
    // The brush target and fields keep the compact island height; brush modes have no Game Camera.
    expect((await page.getByTestId("viewport-toolbar-start").boundingBox())!.height).toBe(designIslandHeight);
    await expect(page.getByTestId("viewport-game-camera-toggle")).toHaveCount(0);
    await page.getByRole("button", { name: "Create Landscape", exact: true }).click();
    await expect(page.getByRole("treeitem", { name: /Landscape 1/ })).toBeVisible();
    const collisions = page.getByRole("checkbox", { name: "Landscape Collisions", exact: true });
    await expect(collisions).not.toBeChecked();
    if (isMobile) await collisions.tap();
    else await collisions.check();
    await page.getByTestId("undo-document").click();
    await expect(collisions).not.toBeChecked();
    await page.getByTestId("redo-document").click();
    await expect(collisions).toBeChecked();
    await page.getByRole("button", { name: "Frame", exact: true }).click();
    await expect.poll(() => terrainPixelFraction(page)).toBeGreaterThan(0.02);
    await page.getByRole("button", { name: "Raise", exact: true }).click();
    const heightSum = async () => (await content(page)).actors.flatMap((actor) => actor.components).filter((c) => c.classId === "LandscapeComponent").flatMap((c) => Array.from(parseLandscapeProperties(c.properties).heights)).reduce((sum, value) => sum + value, 0);
    await stroke(page, isMobile);
    await expect.poll(heightSum).toBeGreaterThan(0);
    await page.getByTestId("undo-document").click();
    await expect.poll(heightSum).toBe(0);
    await page.getByTestId("redo-document").click();
    await expect.poll(heightSum).toBeGreaterThan(0);
    if (isMobile) expect((await page.getByRole("button", { name: "Create Landscape", exact: true }).boundingBox())!.height).toBeGreaterThanOrEqual(32);
    const row = page.getByRole("treeitem", { name: /Landscape 1/ });
    await expect(row).toBeInViewport();
    const rowBox = (await row.boundingBox())!;
    const treeBox = (await page.getByRole("tree", { name: "Landscape Components" }).boundingBox())!;
    expect(rowBox.y).toBeGreaterThanOrEqual(treeBox.y);
    expect(rowBox.y + rowBox.height).toBeLessThanOrEqual(treeBox.y + treeBox.height);
    // A tablet's rows are the desktop's, as in the Outliner; only phones use 44px ones.
    expect(rowBox.height).toBe(28);
    await page.screenshot({ path: testInfo.outputPath("landscape.png") });
    await toggleWindow(page, "landscape-outliner");
    await selectMode(page, "Foliage");
    expect((await page.getByTestId("viewport-toolbar-view").boundingBox())!.height).toBe(designIslandHeight);
    await page.getByTestId("focus-layout").click();
    await expect(page.getByTestId("focus-layout")).toHaveAttribute("aria-pressed", "true");
    await selectMode(page, "Design");
    await expect(page.getByTestId("focus-layout")).toHaveAttribute("aria-pressed", "false");
    await expect(page.getByTestId("scene-outliner-panel")).toContainText("Landscape 1");
    await selectMode(page, "Foliage");
    await expect(page.getByTestId("focus-layout")).toHaveAttribute("aria-pressed", "true");
    await page.getByTestId("focus-layout").click();
    await selectMode(page, "Landscape");
    await expect(page.getByRole("tree", { name: "Landscape Components" })).toHaveCount(0);
    await saveAllIfEnabled(page);
    const saved = await heightSum();
    await closeProjectViaSettings(page);
    await page.getByTestId("open-listed-project-TestProject").click();
    await waitForEditorInteractive(page); await openMainScene(page);
    await expect(page.getByTestId("scene-mode-select")).toContainText("Landscape");
    await expect(page.getByRole("tree", { name: "Landscape Components" })).toHaveCount(0);
    expect(await heightSum()).toBe(saved);
    expect((await content(page)).actors.flatMap((actor) => actor.components).find((component) => component.classId === "LandscapeComponent")!.properties.collisionsEnabled).toBe(true);
  });

  test("selects only Models and reopens saved, undoable foliage strokes", async ({ page, isMobile }) => {
    test.setTimeout(120_000);
    const files = await landscapeProjectFiles();
    const guid = "00000000-0000-4000-8000-000000000010";
    files.set("assets/brush.model.hasset", await encodeAssetDocument({ guid, name: "Brush Model", type: "Model", version: 1, payload: {} }, {
      headerPayload: { ...normalizeModelPayload({}) },
      extraChunks: [{ id: "source", kind: "geometry", mime: "model/gltf-binary", data: encodeUvSphereGlb(4, 8) }],
    }));
    await openMinimalTestProject(page, files); await openMainScene(page);
    await selectMode(page, "Landscape");
    await page.getByRole("button", { name: "Create Landscape", exact: true }).click();
    await page.getByRole("button", { name: "Frame", exact: true }).click();
    await selectMode(page, "Foliage");
    await page.getByRole("button", { name: "New Group", exact: true }).click();
    await page.getByRole("button", { name: "Add Model", exact: true }).click();
    await expect(page.getByTestId("asset-picker")).not.toContainText("Main");
    await page.getByTestId("asset-picker").getByText("Brush Model", { exact: true }).click();
    await page.getByRole("button", { name: "Paint Foliage", exact: true }).click();
    await stroke(page, isMobile);
    const foliage = async () => (await content(page)).actors.flatMap((actor) => actor.components).filter((component) => component.classId === "FoliageComponent");
    await expect.poll(async () => (await foliage()).length).toBe(1);
    const painted = (await foliage())[0]!;
    const batches = painted.properties.batches as Array<{ modelGuid: string }>;
    expect(batches.map((batch) => batch.modelGuid)).toEqual([guid]);
    // Instances are one base64 HPFG chunk: magic, version 1, one batch, then its instance count.
    const data = Uint8Array.from(atob(painted.properties.data as string), (character) => character.charCodeAt(0));
    expect(String.fromCharCode(...data.subarray(0, 4))).toBe("HPFG");
    expect(new DataView(data.buffer).getUint32(8, true)).toBeGreaterThan(1);
    await page.getByTestId("undo-document").click();
    await expect.poll(async () => (await foliage()).length).toBe(0);
    await page.getByTestId("redo-document").click();
    await expect.poll(async () => (await foliage()).length).toBe(1);
    // A brush 50 m wide still plants when the pointer is up: Undo pressed in that instant ends that stroke and takes it
    // back, and not the one before it.
    const radius = page.getByTestId("foliage-settings").getByTestId("property-radius");
    await radius.fill("5000"); await radius.press("Enter");
    const canvas = (await page.getByTestId("viewport-canvas").boundingBox())!;
    await page.mouse.move(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2); await page.mouse.down();
    await page.getByTestId("viewport-canvas").evaluate((node, at) => {
      const undo = document.querySelector<HTMLButtonElement>('[data-testid="undo-document"]')!;
      const pointer = (target: Element, type: string) => target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, pointerType: "mouse", isPrimary: true, ...at }));
      pointer(node, "pointerup"); pointer(undo, "pointerdown"); undo.click();
    }, { clientX: canvas.x + canvas.width / 2, clientY: canvas.y + canvas.height / 2 });
    await page.mouse.up();
    expect(await foliage()).toEqual([painted]);
    await page.getByTestId("redo-document").click();
    await expect.poll(async () => (await foliage()).length).toBe(2);
    const wide = Uint8Array.from(atob((await foliage())[1]!.properties.data as string), (character) => character.charCodeAt(0));
    // The press alone plants a few hundred, however slow the machine.
    expect(new DataView(wide.buffer).getUint32(8, true)).toBeGreaterThan(300);
    await page.getByTestId("undo-document").click();
    await expect.poll(async () => (await foliage()).length).toBe(1);
    await selectMode(page, "Design");
    await expect(page.getByTestId("scene-outliner-panel")).toContainText("Foliage Group 1 Stroke");
    await saveAllIfEnabled(page);
    await closeProjectViaSettings(page);
    await page.getByTestId("open-listed-project-TestProject").click();
    await waitForEditorInteractive(page);
    await openMainScene(page);
    await waitForSceneViewportReady(page);
    expect((await foliage())[0]!.properties).toMatchObject({ batches, data: painted.properties.data });
  });
  test("switches Scene modes without reloading the scene or replacing the Viewport", async ({ page }) => {
    test.setTimeout(120_000);
    await openMinimalTestProject(page, await minimalProjectFiles()); await openMainScene(page);
    // Remember this Viewport, its last load and whether a Scene Loading dialog ever opens from here on.
    await page.evaluate(() => {
      const host = globalThis as unknown as { __hapticEditorLoadTimings?: unknown; __modeSwitch?: { panel: Element | null; timings: unknown; dialogs: number } };
      const probe = { panel: document.querySelector('[data-testid="viewport-panel"]'), timings: host.__hapticEditorLoadTimings, dialogs: 0 };
      host.__modeSwitch = probe;
      new MutationObserver(() => {
        if (document.querySelector('[data-testid="scene-loading-dialog"]')) probe.dialogs += 1;
      }).observe(document.body, { childList: true, subtree: true });
    });
    for (const mode of ["Landscape", "Foliage", "Timeline", "Script", "Design"]) {
      await page.getByTestId("scene-mode-select").click();
      await page.getByRole("option", { name: mode, exact: true }).click();
      await expect(page.getByTestId("scene-mode-select")).toContainText(mode);
      if (mode !== "Script") {
        await expect(page.getByTestId("viewport-panel")).toHaveAttribute("data-scene-ready", "true");
      }
    }
    await expect(page.getByTestId("viewport-canvas")).toBeVisible();
    const probe = await page.evaluate(() => {
      const host = globalThis as unknown as { __hapticEditorLoadTimings?: unknown; __modeSwitch: { panel: Element | null; timings: unknown; dialogs: number } };
      return {
        samePanel: host.__modeSwitch.panel === document.querySelector('[data-testid="viewport-panel"]'),
        sameLoad: host.__modeSwitch.timings === host.__hapticEditorLoadTimings,
        dialogs: host.__modeSwitch.dialogs,
      };
    });
    expect(probe).toEqual({ samePanel: true, sameLoad: true, dialogs: 0 });
  });
  test("shows a frame drawn at the Viewport's new size soon after a mode change resizes it", async ({ page }) => {
    test.setTimeout(120_000);
    await openMinimalTestProject(page, await minimalProjectFiles()); await openMainScene(page);
    // A selection gives the view its outline pass, whose graph a resize replaces.
    await page.getByRole("treeitem", { name: /Actor/ }).first().click();
    type Sizes = { box: { width: number; height: number }; scaling: number; buffer: { width: number; height: number } | null; presented: { width: number; height: number } };
    const shown = () => page.evaluate(() => (globalThis as unknown as { __hapticViewportTest: { presentationSizes: () => Sizes | null } })
      .__hapticViewportTest.presentationSizes());
    const current = (sizes: Sizes | null) => !!sizes?.buffer && sizes.box.width > 0 &&
      sizes.buffer.width === Math.floor(sizes.box.width / sizes.scaling) && sizes.buffer.height === Math.floor(sizes.box.height / sizes.scaling) &&
      sizes.presented.width === sizes.buffer.width && sizes.presented.height === sizes.buffer.height;
    await expect.poll(async () => current(await shown()), { timeout: 30_000 }).toBe(true);
    // Every animation frame from the click on: when the box last changed, and the first frame after that showing an image
    // drawn at its size. Until then the view shows its last frame scaled to the new box.
    await page.evaluate(() => {
      const host = globalThis as unknown as { __hapticViewportTest: { presentationSizes: () => Sizes | null }; __resizeProbe?: { boxAt: number; shownAt: number } };
      const probe = { boxAt: -1, shownAt: -1 };
      host.__resizeProbe = probe;
      let box = "";
      const tick = () => {
        const sizes = host.__hapticViewportTest.presentationSizes();
        const now = performance.now();
        const key = sizes ? `${sizes.box.width}x${sizes.box.height}` : "";
        if (box && key !== box) { probe.boxAt = now; probe.shownAt = -1; }
        box = key;
        const matches = !!sizes?.buffer && sizes.presented.width === sizes.buffer.width && sizes.presented.height === sizes.buffer.height &&
          sizes.buffer.width === Math.floor(sizes.box.width / sizes.scaling) && sizes.buffer.height === Math.floor(sizes.box.height / sizes.scaling);
        if (probe.boxAt >= 0 && probe.shownAt < 0 && matches) probe.shownAt = now;
        if (probe.shownAt < 0 || now - probe.boxAt < 2000) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    await page.getByTestId("scene-mode-select").click();
    await page.getByRole("option", { name: "Timeline", exact: true }).click();
    await expect(page.getByTestId("scene-mode-select")).toContainText("Timeline");
    const probe = () => page.evaluate(() => (globalThis as unknown as { __resizeProbe: { boxAt: number; shownAt: number } }).__resizeProbe);
    await expect.poll(async () => (await probe()).shownAt >= 0, { timeout: 30_000 }).toBe(true);
    const { boxAt, shownAt } = await probe();
    expect(boxAt).toBeGreaterThanOrEqual(0);
    // The view presents after the 80 ms resize hold and its graph's preparation, a frame or two on this scene (about
    // 90 ms on software GL). A replacement that built its outline masks again held the scaled frame for seconds in a
    // scene of many authored Materials; the unit tests in `scene-render-coordinator.test.ts` hold the reuse itself.
    // The bound leaves CI's software renderer room for the preparation.
    expect(shownAt - boxAt).toBeLessThan(1_000);
  });
  test("plays and simulates from every Scene mode, keeping the Viewport paused, and shows it again sized without a reload", async ({ page }) => {
    test.setTimeout(300_000);
    await openMinimalTestProject(page, await minimalProjectFiles()); await openMainScene(page);
    await page.evaluate(() => {
      const host = globalThis as unknown as { __hapticEditorLoadTimings?: unknown; __modePlay?: unknown };
      host.__modePlay = host.__hapticEditorLoadTimings;
    });
    const lifecycle = () => page.evaluate(() =>
      (globalThis as unknown as { __hapticSimulationTest: { state(): { lifecycle: string } } }).__hapticSimulationTest.state().lifecycle);
    for (const mode of ["Landscape", "Foliage", "Timeline", "Script", "Design"]) {
      await page.getByTestId("scene-mode-select").click();
      await page.getByRole("option", { name: mode, exact: true }).click();
      await expect(page.getByTestId("scene-mode-select")).toContainText(mode);
      await acceptUnsavedPlayPrompts(page);
      await page.getByTestId("play-preview").click();
      await waitForPlayLoaded(page);
      await page.getByTestId("play-overlay-close").click();
      await expect(page.getByTestId("play-overlay")).toHaveCount(0);
      await expect.poll(lifecycle).toBe("idle");
      // A Simulation runs in the Scene viewport's own area, which Script mode hides; it starts and stops all the same.
      await page.evaluate(() => (globalThis as unknown as { __hapticSimulationTest: { start(): Promise<void> } }).__hapticSimulationTest.start());
      await expect.poll(lifecycle, { timeout: 60_000 }).toBe("running");
      await page.evaluate(() => (globalThis as unknown as { __hapticSimulationTest: { stop(): Promise<unknown> } }).__hapticSimulationTest.stop());
      await expect.poll(lifecycle, { timeout: 30_000 }).toBe("idle");
    }
    // Back in Design, the kept view draws again at its panel's size, never reloaded by any of it.
    await waitForSceneViewportReady(page);
    const shown = await page.evaluate(() => {
      const host = globalThis as unknown as { __hapticEditorLoadTimings?: unknown; __modePlay?: unknown };
      const canvas = document.querySelector('[data-testid="viewport-canvas"]') as HTMLCanvasElement;
      return { reloaded: host.__hapticEditorLoadTimings !== host.__modePlay, width: canvas.clientWidth, height: canvas.clientHeight };
    });
    expect(shown.reloaded).toBe(false);
    expect(shown.width).toBeGreaterThan(100);
    expect(shown.height).toBeGreaterThan(100);
  });

  test("creates, renames and keeps a Timeline Clip in Timeline mode, with the Clips and Timeline windows", async ({ page }) => {
    test.setTimeout(120_000);
    await openMinimalTestProject(page, await minimalProjectFiles()); await openMainScene(page);
    await page.keyboard.press("Shift+5");
    await expect(page.getByTestId("scene-mode-select")).toContainText("Timeline");
    await waitForSceneViewportReady(page);
    await expect(page.getByTestId("timeline-clips-empty")).toBeVisible();
    await expect(page.getByTestId("scene-timeline-title")).toHaveText("No Timeline Clips");
    // Both windows sit in the default layout beside the Viewport, not on top of it.
    const viewport = (await page.getByTestId("viewport-panel").boundingBox())!;
    const timeline = (await page.getByTestId("scene-timeline-panel").boundingBox())!;
    expect(timeline.y).toBeGreaterThanOrEqual(viewport.y + viewport.height - 1);
    await page.getByTestId("timeline-clips-new").click();
    const rename = page.getByTestId("timeline-clips-list").getByRole("textbox");
    await rename.fill("Intro");
    await rename.press("Enter");
    await expect(page.getByTestId("scene-timeline-title")).toHaveText("Intro");
    await expect.poll(async () => (await content(page)).timelineClips?.map((clip) => clip.name)).toEqual(["Intro"]);
    await page.getByTestId("undo-document").click();
    await expect.poll(async () => (await content(page)).timelineClips?.map((clip) => clip.name)).toEqual(["Timeline Clip"]);
    await page.getByTestId("redo-document").click();
    await expect.poll(async () => (await content(page)).timelineClips?.map((clip) => clip.name)).toEqual(["Intro"]);
    await saveAllIfEnabled(page);
    await closeProjectViaSettings(page);
    await page.getByTestId("open-listed-project-TestProject").click();
    await waitForEditorInteractive(page);
    await openMainScene(page);
    await waitForSceneViewportReady(page);
    expect((await content(page)).timelineClips?.map((clip) => clip.name)).toEqual(["Intro"]);
    // The tab reopens in the mode it was saved in.
    await expect(page.getByTestId("scene-mode-select")).toContainText("Timeline");
  });
  test("animates an actor in the Timeline window: track, keys, a key drag and undo", async ({ page }) => {
    test.setTimeout(120_000);
    await openMinimalTestProject(page, await minimalProjectFiles()); await openMainScene(page);
    await page.keyboard.press("Shift+5");
    await waitForSceneViewportReady(page);
    await page.getByTestId("timeline-clips-new").click();
    await page.getByTestId("timeline-clips-list").getByRole("textbox").press("Enter");
    await expect(page.getByTestId("scene-timeline-empty")).toBeVisible();

    // Drag the actor's Outliner row onto the Timeline window.
    const row = page.getByTestId("tree-row-actor:actor-1");
    const rowBox = (await row.boundingBox())!;
    const timeline = (await page.getByTestId("scene-timeline-panel").boundingBox())!;
    await page.mouse.move(rowBox.x + 30, rowBox.y + rowBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(rowBox.x + 60, rowBox.y + rowBox.height / 2 + 20, { steps: 4 });
    await page.mouse.move(timeline.x + timeline.width / 2, timeline.y + timeline.height / 2, { steps: 8 });
    await page.mouse.up();
    await expect.poll(async () => (await content(page)).timelineClips?.[0]?.objects.map((object) => object.actorId)).toEqual(["actor-1"]);
    const objectId = (await content(page)).timelineClips![0]!.objects[0]!.id;
    await expect(page.getByTestId("outliner-timeline-badge-actor-1")).toHaveAttribute("aria-label", "In Timeline Clip");

    await page.getByTestId(`timeline-add-track-${objectId}`).click();
    const dialog = page.getByTestId("timeline-add-track-dialog");
    // The list fills the dialog right below the search field, down to the footer.
    const searchBox = (await dialog.getByTestId("timeline-add-track-dialog-search").boundingBox())!;
    const listBox = (await dialog.getByRole("list").boundingBox())!;
    const footerBox = (await dialog.getByRole("button", { name: "Add Tracks" }).boundingBox())!;
    expect(listBox.y - (searchBox.y + searchBox.height)).toBeLessThan(24);
    expect(footerBox.y - (listBox.y + listBox.height)).toBeLessThan(40);
    await dialog.getByText("Location", { exact: true }).click();
    await dialog.getByText("Visible", { exact: true }).click();
    await dialog.getByRole("button", { name: "Add Tracks" }).click();
    await expect.poll(async () => (await content(page)).timelineClips![0]!.objects[0]!.tracks.map((track) => track.target.property)).toEqual(["location", "visible"]);
    const locationId = (await content(page)).timelineClips![0]!.objects[0]!.tracks[0]!.id;
    const keyTimes = async () => (await content(page)).timelineClips![0]!.objects[0]!.tracks[0]!.keys.map((key) => key.Time);

    // Keys at the start and, after Go to End, at 5 s.
    await page.getByTestId(`timeline-key-toggle-${locationId}`).click();
    await page.getByTestId("timeline-go-end").click();
    await page.getByTestId(`timeline-key-toggle-${locationId}`).click();
    await expect.poll(keyTimes).toEqual([0, 5]);

    // Drag the 5 s key to 2.5 s: one undo entry, snapped to a frame.
    const lanes = (await page.getByTestId("keyframe-timeline-lanes").boundingBox())!;
    const x = (time: number) => lanes.x + 10 + time * ((lanes.width - 34) / 5);
    const y = lanes.y + 24 * 1.5;
    await page.mouse.move(x(5), y);
    await page.mouse.down();
    await page.mouse.move(x(4), y, { steps: 4 });
    await page.mouse.move(x(2.5), y, { steps: 4 });
    await page.mouse.up();
    await expect.poll(keyTimes).toEqual([0, 2.5]);
    await page.getByTestId("undo-document").click();
    await expect.poll(keyTimes).toEqual([0, 5]);

    // Previous Key moves the playhead to the key before it.
    await page.getByTestId("timeline-previous-key").click();
    await expect(page.getByLabel("Playhead Time")).toHaveValue(/^0(\.00)?/);

    // A selected key shows in the Inspector; its menu sets the interpolation.
    await page.mouse.click(x(5), y);
    const keyGrid = page.getByTestId("timeline-inspector-key");
    await expect(keyGrid.getByLabel("Track")).toHaveValue("Actor › Location");
    await page.mouse.click(x(5), y, { button: "right" });
    await page.getByTestId("timeline-key-menu-interpolation").click();
    await page.getByTestId("timeline-key-menu-interp-constant").click();
    await expect.poll(async () => (await content(page)).timelineClips![0]!.objects[0]!.tracks[0]!.keys[1]!.Interpolation).toBe("constant");
    await expect(page.getByTestId("timeline-inspector-clip").getByLabel("Name")).toHaveValue("Timeline Clip");
  });
  test("keys a track on a touch screen with 44 pt rows, the Add Track dialog and a long-press menu", { tag: IPAD_TEST_TAG }, async ({ page }) => {
    test.setTimeout(120_000);
    await openMinimalTestProject(page, await minimalProjectFiles()); await openMainScene(page);
    await page.keyboard.press("Shift+5");
    await waitForSceneViewportReady(page);
    await page.getByTestId("timeline-clips-new").click();
    await page.getByTestId("timeline-clips-list").getByRole("textbox").press("Enter");
    await page.getByTestId("tree-row-actor:actor-1").click();
    await page.getByTestId("timeline-add-menu").click();
    await page.getByTestId("timeline-track-menu-selected").click();
    await expect.poll(async () => (await content(page)).timelineClips?.[0]?.objects.length).toBe(1);
    const objectId = (await content(page)).timelineClips![0]!.objects[0]!.id;
    // The lanes fill the window below the actor's row, down to the scroll and zoom row, so a marquee can start there.
    const actorRow = page.getByTestId(`timeline-row-${objectId}`);
    const lastRow = (await actorRow.boundingBox())!;
    const emptyLanes = (await page.getByTestId("keyframe-timeline-lanes").boundingBox())!;
    const scrollBar = (await page.getByTestId("keyframe-timeline-scrollbar").boundingBox())!;
    expect(emptyLanes.y + emptyLanes.height).toBeGreaterThan(lastRow.y + lastRow.height + 20);
    expect(Math.abs(emptyLanes.y + emptyLanes.height - scrollBar.y)).toBeLessThanOrEqual(1);
    await page.getByTestId(`timeline-add-track-${objectId}`).click();
    const dialog = page.getByTestId("timeline-add-track-dialog");
    const isMobileLayout = await page.evaluate(() => matchMedia("(pointer: coarse)").matches);
    // The touch layout focuses the list, not the search field, so it scrolls at once and no keyboard covers it.
    if (isMobileLayout) await expect(dialog.getByRole("list")).toBeFocused();
    else await expect(dialog.getByTestId("timeline-add-track-dialog-search")).toBeFocused();
    await dialog.getByText("Scale", { exact: true }).click();
    await dialog.getByRole("button", { name: "Add Tracks" }).click();
    await expect.poll(async () => (await content(page)).timelineClips![0]!.objects[0]!.tracks.length).toBe(1);
    const trackId = (await content(page)).timelineClips![0]!.objects[0]!.tracks[0]!.id;
    const trackRow = (await page.getByTestId(`timeline-row-${trackId}`).boundingBox())!;
    if (isMobileLayout) expect(trackRow.height).toBeGreaterThanOrEqual(43);
    await page.getByTestId(`timeline-key-toggle-${trackId}`).click();
    await expect.poll(async () => (await content(page)).timelineClips![0]!.objects[0]!.tracks[0]!.keys.map((key) => key.Value))
      .toEqual([{ x: 1, y: 1, z: 1 }]);

    if (isMobileLayout) expect(scrollBar.height).toBeGreaterThanOrEqual(43);
    // A marquee started below the collapsed actor's row selects the key at 0 s; on a touch screen, hold, then drag.
    await actorRow.getByRole("button", { name: "Collapse" }).click();
    await expect(page.getByTestId(`timeline-row-${trackId}`)).toHaveCount(0);
    const lanes = (await page.getByTestId("keyframe-timeline-lanes").boundingBox())!;
    const from = { x: lanes.x + 2, y: lanes.y + lanes.height - 4 };
    const to = { x: lanes.x + 30, y: lanes.y + 2 };
    const along = (step: number) => ({ x: from.x + ((to.x - from.x) * step) / 4, y: from.y + ((to.y - from.y) * step) / 4 });
    if (isMobileLayout) {
      const session = await page.context().newCDPSession(page);
      await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [from] });
      await page.waitForTimeout(700);
      for (let step = 1; step <= 4; step++) await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [along(step)] });
      await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await session.detach();
    } else {
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      for (let step = 1; step <= 4; step++) await page.mouse.move(along(step).x, along(step).y);
      await page.mouse.up();
    }
    await expect(page.getByTestId("timeline-inspector-key").getByLabel("Track")).toHaveValue("Actor › Scale");
    await actorRow.getByRole("button", { name: "Expand" }).click();
    // Right-click stands in for a long-press here; both open the row menu.
    await page.getByTestId(`timeline-row-${trackId}`).click({ button: "right" });
    await page.getByTestId("timeline-row-menu-mute").click();
    await expect.poll(async () => (await content(page)).timelineClips![0]!.objects[0]!.tracks[0]!.muted).toBe(true);
  });
  test("previews the clip in the viewport, keys a gizmo move with Auto Key, and keeps it unkeyed without", async ({ page }) => {
    test.setTimeout(120_000);
    type Host = { __hapticViewportTest: { commitGizmoNudge(): Promise<boolean>; sceneVisuals(): Array<{ actorId: string; position: [number, number, number] }> } };
    const actorX = () => page.evaluate(() => (globalThis as unknown as Host).__hapticViewportTest.sceneVisuals().find((visual) => visual.actorId === "actor-1")?.position[0] ?? null);
    const nudge = () => page.evaluate(() => (globalThis as unknown as Host).__hapticViewportTest.commitGizmoNudge());
    await openMinimalTestProject(page, await minimalProjectFiles()); await openMainScene(page);
    await page.keyboard.press("Shift+5");
    await waitForSceneViewportReady(page);
    await page.getByTestId("timeline-clips-new").click();
    await page.getByTestId("timeline-clips-list").getByRole("textbox").press("Enter");
    await page.getByTestId("tree-row-actor:actor-1").click();
    await page.getByTestId("timeline-add-menu").click();
    await page.getByTestId("timeline-track-menu-selected").click();
    await expect.poll(async () => (await content(page)).timelineClips?.[0]?.objects.length).toBe(1);
    const objectId = (await content(page)).timelineClips![0]!.objects[0]!.id;
    await page.getByTestId(`timeline-add-track-${objectId}`).click();
    const dialog = page.getByTestId("timeline-add-track-dialog");
    await dialog.getByText("Location", { exact: true }).click();
    await dialog.getByRole("button", { name: "Add Tracks" }).click();
    await expect.poll(async () => (await content(page)).timelineClips![0]!.objects[0]!.tracks.length).toBe(1);
    const trackId = (await content(page)).timelineClips![0]!.objects[0]!.tracks[0]!.id;
    const keys = async () => (await content(page)).timelineClips![0]!.objects[0]!.tracks[0]!.keys.map((key) => [key.Time, (key.Value as { x: number }).x]);
    const startX = (await content(page)).actors.find((actor) => actor.id === "actor-1")!.transform.position[0];

    // Keys at both ends; with Auto Key, a gizmo move at the end keys it there and leaves the actor's own position alone.
    await page.getByTestId(`timeline-key-toggle-${trackId}`).click();
    await page.getByTestId("timeline-go-end").click();
    await page.getByTestId(`timeline-key-toggle-${trackId}`).click();
    await expect.poll(keys).toEqual([[0, startX], [5, startX]]);
    await page.getByTestId("timeline-auto-key").click();
    expect(await nudge()).toBe(true);
    await expect.poll(keys).toEqual([[0, startX], [5, startX + 1.5]]);
    expect((await content(page)).actors.find((actor) => actor.id === "actor-1")!.transform.position[0]).toBe(startX);

    // The viewport follows the playhead.
    await expect.poll(actorX).toBeCloseTo(startX + 1.5, 3);
    await page.getByTestId("timeline-go-start").click();
    await expect.poll(actorX).toBeCloseTo(startX, 3);

    // Without Auto Key, a move is only previewed until it is keyed or the playhead moves.
    await page.getByTestId("timeline-auto-key").click();
    expect(await nudge()).toBe(true);
    await expect(page.getByTestId(`timeline-key-toggle-${trackId}`)).toHaveAttribute("data-unkeyed", "true");
    await expect.poll(actorX).toBeCloseTo(startX + 1.5, 3);
    expect(await keys()).toEqual([[0, startX], [5, startX + 1.5]]);
    await page.getByTestId("timeline-next-key").click();
    await expect(page.getByTestId(`timeline-key-toggle-${trackId}`)).not.toHaveAttribute("data-unkeyed", "true");
    await page.getByTestId("timeline-go-start").click();
    await expect.poll(actorX).toBeCloseTo(startX, 3);
  });
});

