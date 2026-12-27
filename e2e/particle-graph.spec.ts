import { compileGraph } from "./compile";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { guidForPath } from "./material-graph";
import {
  closeWindowsMenu,
  createContentBrowserAsset,
  openAssetFromBrowser,
  openMainScene,
  enableTapToConnect,
  openTestProject,
  openWindowsMenu,
  pickAsset,
  setDeviceScalability,
} from "./open-test-project";
import { clickPlayAndWaitForOverlay, waitForPlayLoaded } from "./play";
import { saveAllIfEnabled } from "./save-all";

/** New Material switched to the Particle Domain, which draws each particle's own color. */
async function createParticleMaterial(page: Page, name: string): Promise<string> {
  await createContentBrowserAsset(page, "Material", name);
  await openAssetFromBrowser(page, `assets/${name}.material.hasset`);
  await expect(page.getByTestId("document-workspace-material")).toBeVisible();
  await page.getByTestId("property-domain").click();
  await page.getByRole("option", { name: "Particle", exact: true }).click();
  await expect(page.getByTestId("property-domain")).toContainText("Particle");
  const guid = await guidForPath(page, `assets/${name}.material.hasset`);
  expect(guid.length).toBeGreaterThan(0);
  return guid;
}

function particleGraphEditor(page: Page): Locator {
  return page.getByTestId("particle-graph-editor");
}

/** Adds a node from the Particle Graph palette and selects it. */
async function addParticleGraphNode(page: Page, search: string, type: string): Promise<Locator> {
  const graph = particleGraphEditor(page);
  await expect(graph).toBeVisible();
  await graph.getByTestId("graph-add-node").click();
  await expect(page.getByTestId("node-palette")).toBeVisible();
  await page.getByTestId("node-palette-search").fill(search);
  await page.getByTestId(`node-palette-item-${type}`).click();
  await expect(page.getByTestId("node-palette")).toHaveCount(0);
  const node = graph.locator(`.react-flow__node[data-id^="${type}-"]`);
  await expect(node).toHaveCount(1);
  await node.click();
  return node;
}

/** Taps one node's output handle, then another node's input handle (`data-id` selector values); needs `enableTapToConnect`. */
async function connectHandles(page: Page, source: string, sourcePin: string, target: string, targetPin: string): Promise<void> {
  const graph = particleGraphEditor(page);
  await graph.locator(`.react-flow__node[data-id${source}] [data-handleid="${sourcePin}"][data-handlepos="right"]`).click({ force: true });
  await graph.locator(`.react-flow__node[data-id${target}] [data-handleid="${targetPin}"][data-handlepos="left"]`).click({ force: true });
}

/** Wires the Float node's Value through a Local Variable into Emitter Output's Emit Rate. */
async function connectFloatToEmitRate(page: Page): Promise<void> {
  const graph = particleGraphEditor(page);
  await connectHandles(page, '^="const.float-"', "out", '^="utility.localVariable-"', "value");
  await connectHandles(page, '^="utility.localVariable-"', "out", '="output"', "emitRate");
  await expect(graph.locator('.react-flow__edge[data-id*=":out:output:emitRate"]')).toHaveCount(1);
  await expect(graph.locator('.react-flow__edge[data-id*=":utility.localVariable-"][data-id$=":value"]')).toHaveCount(1);
}

async function setNumberRow(details: Locator, rowId: string, value: string, unit = ""): Promise<void> {
  const input = details.getByTestId(`property-${rowId}`);
  await input.fill(value);
  await input.press("Tab");
  // A row with a unit shows it after the value (Rate: "60/s").
  await expect(input).toHaveValue(`${value}${unit}`);
}

async function closeDocumentTab(page: Page, kind: string): Promise<void> {
  await page
    .locator(`[data-testid="document-tab"][data-document-kind="${kind}"]`)
    .getByTestId("document-tab-close")
    .click();
  await expect(page.getByTestId("dirty-close-dialog")).toHaveCount(0);
  await expect(page.getByTestId(`document-workspace-${kind}`)).toHaveCount(0);
}

/** Adds the emitter or graph as the next slot of the open Particle System. */
async function addSystemEmitter(page: Page, emitterPath: string, index: number, name: RegExp): Promise<void> {
  const emitterGuid = await guidForPath(page, emitterPath);
  expect(emitterGuid.length).toBeGreaterThan(0);
  await page.getByTestId("particle-system-emitters-add").click();
  await pickAsset(page, "particle-system-emitter-picker", emitterGuid);
  await expect(page.getByTestId(`particle-system-emitter-${index}`)).toContainText(name);
}

/** Pixels that changed by more than 32 levels across 600 ms of real time. */
function changedPixels(canvas: Locator): () => Promise<number> {
  return () =>
    canvas.evaluate(async (element: HTMLCanvasElement) => {
      const context = element.getContext("2d");
      if (!context) return 0;
      const before = context.getImageData(0, 0, element.width, element.height).data;
      await new Promise((resolve) => setTimeout(resolve, 600));
      const after = context.getImageData(0, 0, element.width, element.height).data;
      let changed = 0;
      for (let i = 0; i < Math.min(before.length, after.length); i += 4) {
        if (Math.abs(before[i]! - after[i]!) > 32) changed += 1;
      }
      return changed;
    });
}

/** Pixels drawn over the corner background colour, and how many of them are blue. */
async function bluePixels(canvas: Locator): Promise<{ drawn: number; blue: number }> {
  return canvas.evaluate((element: HTMLCanvasElement) => {
    const context = element.getContext("2d");
    if (!context) return { drawn: 0, blue: 0 };
    const data = context.getImageData(0, 0, element.width, element.height).data;
    const background = [data[0]!, data[1]!, data[2]!];
    let drawn = 0;
    let blue = 0;
    for (let i = 0; i < data.length; i += 4) {
      const [r, g, b] = [data[i]!, data[i + 1]!, data[i + 2]!];
      if (Math.max(r - background[0]!, g - background[1]!, b - background[2]!) <= 40) continue;
      drawn += 1;
      if (b - Math.max(r, g) > 40) blue += 1;
    }
    return { drawn, blue };
  });
}

/** Picks a Value Mode for a Basic emitter Details row (`value-mode-<rowId>`). */
async function chooseValueMode(page: Page, rowId: string, mode: "constant" | "range" | "curve"): Promise<void> {
  const menu = page.getByTestId(`value-mode-${rowId}-menu`);
  await page.getByTestId(`value-mode-${rowId}`).click();
  await expect(menu).toBeVisible();
  await page.getByTestId(`value-mode-${rowId}-${mode}`).click();
  // Radio items keep the menu open unless the host closes on click.
  if (await menu.isVisible()) await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
}

/** The pixels each slot's particles light in one image of the canvas. */
type ParticleFrame = { green: number; blue: number };
/** The fewest with which a slot counts as shown: without its particles there are none. */
const SHOWN_PIXELS = 100;

/**
 * Reads the images the canvas shows, at half resolution, until `steady` in a row show both slots or `timeout` is over:
 * the particles build up over the first ones, and a slow GPU, whose image stays for several animation frames, takes
 * longer. Particles blend additively and move, so each pixel's minimum over the images so far is the particle-free
 * background; an image's particles are what it adds to that: green (Basic emitter) or blue (Particle Graph).
 */
async function particleFrames(canvas: Locator, steady: number, timeout: number): Promise<ParticleFrame[]> {
  return canvas.evaluate(async (element: HTMLCanvasElement, { steady, timeout, least }) => {
    const copy = document.createElement("canvas");
    const context = copy.getContext("2d", { willReadFrequently: true });
    let frames: ParticleFrame[] = [];
    let background: Uint8ClampedArray | undefined;
    let shown: Uint32Array | undefined;
    let inARow = 0;
    for (const deadline = performance.now() + timeout; context && inARow < steady && performance.now() < deadline;) {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      const width = Math.floor(element.width / 2);
      const height = Math.floor(element.height / 2);
      if (!width || !height) continue;
      // An output resize starts over, so every image shares one background.
      if (copy.width !== width || copy.height !== height) {
        copy.width = width;
        copy.height = height;
        frames = [];
        background = shown = undefined;
        inARow = 0;
      }
      context.drawImage(element, 0, 0, width, height);
      const { data } = context.getImageData(0, 0, width, height);
      const pixels = new Uint32Array(data.buffer);
      if (shown?.every((pixel, index) => pixel === pixels[index])) continue;
      shown = pixels;
      background ??= new Uint8ClampedArray(data);
      const frame = { green: 0, blue: 0 };
      for (let i = 0; i < data.length; i += 4) {
        for (let channel = i; channel < i + 3; channel += 1) if (data[channel]! < background[channel]!) background[channel] = data[channel]!;
        const r = data[i]! - background[i]!;
        const g = data[i + 1]! - background[i + 1]!;
        const b = data[i + 2]! - background[i + 2]!;
        if (g > 40 && r < 25 && b < 25) frame.green += 1;
        else if (b > 30 && r < 25 && g < 25) frame.blue += 1;
      }
      frames.push(frame);
      inARow = Math.min(frame.green, frame.blue) >= least ? inARow + 1 : 0;
    }
    return frames;
  }, { steady, timeout, least: SHOWN_PIXELS });
}

async function particleStats(page: Page): Promise<{
  systems: number;
  playing: number;
  graphSystems: number;
} | null> {
  return page.evaluate(() => {
    const stats = (
      window as {
        __hapticParticleStats?: { systems: number; playing: number; graphSystems: number };
      }
    ).__hapticParticleStats;
    return stats
      ? { systems: stats.systems, playing: stats.playing, graphSystems: stats.graphSystems }
      : null;
  });
}

test.describe("Particle Graph", () => {
  test("authors a Particle Graph, previews it on the CPU, and plays it beside a Basic emitter", async ({
    page,
  }, testInfo) => {
    test.setTimeout(240_000);
    const shaderErrors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error" && /shader error|error compiling effect/i.test(message.text())) shaderErrors.push(message.text());
    });
    const shaderFallbacks: string[] = [];
    page.on("request", (request) => {
      if (/\/Shaders\/material:.*\.fx(?:\?|$)/.test(request.url())) shaderFallbacks.push(request.url());
    });
    await enableTapToConnect(page);
    // At the default quality a software GPU can take seconds for an image of this project, longer than a particle lives.
    await setDeviceScalability(page, "low");
    await openTestProject(page);
    const materialGuid = await createParticleMaterial(page, "EmberMat");
    await saveAllIfEnabled(page);

    await createContentBrowserAsset(page, "ParticleGraph", "Embers");
    await openAssetFromBrowser(page, "assets/Embers.particlegraph.hasset");
    await expect(page.getByTestId("document-workspace-particle-graph")).toBeVisible();
    await expect(page.getByTestId("windows-menu")).toBeEnabled();
    await openWindowsMenu(page);
    for (const [id, title] of [
      ["canvas", "Graph"],
      ["preview", "Preview"],
      ["details", "Inspector"],
      ["compiler-results", "Compiler Results"],
    ] as const) {
      await expect(page.getByTestId(`windows-menu-particle-graph-${id}`)).toContainText(title);
    }
    await closeWindowsMenu(page);

    // The default graph validates with only the missing Material warning. The save after New Asset compiled it.
    const results = page.getByTestId("particle-graph-compiler-results");
    await expect(results.getByTestId("particle-graph-diagnostic-particle.missingMaterial")).toBeVisible();
    await expect(results.locator('[data-testid^="particle-graph-diagnostic-"]')).toHaveCount(1);
    const preview = page.getByTestId("particle-graph-preview");
    await expect(preview.getByTestId("particle-preview-empty")).toContainText("No Material");
    await preview.getByTestId("particle-preview-action").click();
    await pickAsset(page, "particle-preview-material-picker", materialGuid);
    const details = page.getByTestId("particle-graph-details-panel");
    await expect(details.getByTestId("property-material")).toContainText(/EmberMat/);
    await expect(results).toContainText("No Issues");
    const previewCanvas = preview.getByTestId("particle-graph-preview-canvas");
    await expect(previewCanvas).toBeVisible();
    // The badge shows only while a native system runs; graphs always simulate on the CPU.
    await expect(preview.getByTestId("particle-preview-backend")).toHaveText("CPU", { timeout: 30_000 });
    await expect.poll(changedPixels(previewCanvas), { timeout: 15_000 }).toBeGreaterThan(200);

    // Emit Rate is a Details row until a wire drives it.
    await expect(details.getByTestId("property-emitRate")).toBeVisible();
    await addParticleGraphNode(page, "Float", "const.float");
    await setNumberRow(details, "value", "40");
    // A Local Variable in Loop scope keeps one value per frame between them.
    await addParticleGraphNode(page, "Local Variable", "utility.localVariable");
    await details.getByTestId("property-scope").click();
    await page.getByRole("option", { name: "Loop", exact: true }).click();
    await expect(details.getByTestId("property-scope")).toContainText("Loop");
    await connectFloatToEmitRate(page);
    // Noise joins the spine between Apply Velocity and Update Color, on the built-in noise.
    await addParticleGraphNode(page, "Noise", "update.noise");
    await expect(details.getByTestId("property-textureGuid")).toContainText("Built-In Noise");
    await connectHandles(page, '="velocity"', "out", '^="update.noise-"', "particle");
    await connectHandles(page, '^="update.noise-"', "out", '="updateColor"', "particle");
    await expect(particleGraphEditor(page).locator('.react-flow__edge[data-id*="update.noise-"][data-id$=":updateColor:particle"]')).toHaveCount(1);
    // A Mesh Shape reading a Model asks for one until it is picked; it is then deleted again.
    const meshShape = await addParticleGraphNode(page, "Mesh Shape", "shape.mesh");
    await expect(details.getByTestId("property-modelGuid")).toHaveCount(0);
    await details.getByTestId("property-source").click();
    await page.getByRole("option", { name: "Model", exact: true }).click();
    await expect(details.getByTestId("property-modelGuid")).toContainText("No Model");
    await compileGraph(page);
    await expect(results.getByTestId("particle-graph-diagnostic-particle.meshShapeModel")).toBeVisible();
    const deleteNode = particleGraphEditor(page).getByTestId("graph-delete");
    await expect(deleteNode).toBeEnabled();
    await deleteNode.click();
    await expect(meshShape).toHaveCount(0);
    // Sprite Sheet and Animate Sprite Sheet join the spine after Noise: the preview builds the
    // Material's particle effect with Babylon's animation sheet.
    await addParticleGraphNode(page, "Sprite Sheet", "sprite.setup");
    await expect(details.getByTestId("property-columns")).toBeVisible();
    await addParticleGraphNode(page, "Animate Sprite Sheet", "update.basicSprite");
    await connectHandles(page, '^="update.noise-"', "out", '^="sprite.setup-"', "particle");
    await connectHandles(page, '^="sprite.setup-"', "out", '^="update.basicSprite-"', "particle");
    await connectHandles(page, '^="update.basicSprite-"', "out", '="updateColor"', "particle");
    await expect(particleGraphEditor(page).locator('.react-flow__edge[data-id*="update.basicSprite-"][data-id$=":updateColor:particle"]')).toHaveCount(1);
    await particleGraphEditor(page).locator('.react-flow__node[data-id="output"]').click();
    await expect(details.getByTestId("property-capacity")).toBeVisible();
    await expect(details.getByTestId("property-emitRate")).toHaveCount(0);
    // The rebuilt graph still emits, and neither validation nor the build reports anything.
    await expect.poll(changedPixels(previewCanvas), { timeout: 15_000 }).toBeGreaterThan(200);
    await expect(preview.getByTestId("particle-preview-backend")).toHaveText("CPU");
    await compileGraph(page);
    await expect(results).toContainText("No Issues");
    await expect(results.locator('[data-testid^="particle-graph-diagnostic-"]')).toHaveCount(0);

    // Neither the Particle Domain Material nor the default graph replaces Create Particle's Color.
    await particleGraphEditor(page)
      .locator('.react-flow__node[data-id="create"]')
      .click({ position: { x: 12, y: 6 } });
    const createColor = details.getByTestId("property-color-hex");
    await createColor.fill("#0000ff");
    await createColor.press("Tab");
    await expect(createColor).toHaveValue("#0000ff");
    await expect(async () => {
      const { drawn, blue } = await bluePixels(previewCanvas);
      expect(drawn).toBeGreaterThan(200);
      expect(blue / drawn, `${blue} of ${drawn} drawn pixels are blue`).toBeGreaterThan(0.9);
    }).toPass({ timeout: 15_000 });
    await saveAllIfEnabled(page);

    await createContentBrowserAsset(page, "ParticleEmitter", "EmberSparks");
    await openAssetFromBrowser(page, "assets/EmberSparks.emitter.hasset");
    await expect(page.getByTestId("document-workspace-particle-emitter")).toBeVisible();
    const emitterDetails = page.getByTestId("particle-emitter-details-panel");
    await emitterDetails.getByTestId("property-material").click();
    await pickAsset(page, "particle-emitter-material-picker", materialGuid);
    const basicBackend = page.getByTestId("particle-emitter-preview").getByTestId("particle-preview-backend");
    await expect(basicBackend).toHaveText(/^(GPU|CPU)$/, { timeout: 30_000 });
    // Constant green, dense and large, so Play can tell this emitter's pixels from the blue graph.
    await chooseValueMode(page, "color", "constant");
    const hex = emitterDetails.getByTestId("property-color-hex");
    await hex.fill("#00ff00");
    await hex.press("Tab");
    await expect(hex).toHaveValue(/00ff00/i);
    await setNumberRow(emitterDetails, "rate", "60", "/s");
    await setNumberRow(emitterDetails, "size-max", "80");
    await setNumberRow(emitterDetails, "size-min", "60");
    // Each slot keeps its own backend: a GPU Basic emitter next to a graph reads GPU + CPU.
    const systemBackend = (await basicBackend.textContent()) === "GPU" ? "GPU + CPU" : "CPU";
    await saveAllIfEnabled(page);
    // Closed tabs make the System and Play load both kinds from disk.
    await closeDocumentTab(page, "particle-emitter");
    await closeDocumentTab(page, "particle-graph");

    await createContentBrowserAsset(page, "ParticleSystem", "EmberMix");
    await openAssetFromBrowser(page, "assets/EmberMix.particles.hasset");
    await expect(page.getByTestId("particle-system-details-panel")).toBeVisible();
    await addSystemEmitter(page, "assets/EmberSparks.emitter.hasset", 0, /EmberSparks/);
    await addSystemEmitter(page, "assets/Embers.particlegraph.hasset", 1, /Embers/);
    const systemPreview = page.getByTestId("particle-system-preview");
    await expect(systemPreview.getByTestId("particle-system-preview-canvas")).toBeVisible();
    await expect(systemPreview.getByTestId("particle-preview-backend")).toHaveText(systemBackend, {
      timeout: 30_000,
    });
    await expect(systemPreview.getByTestId("particle-preview-notice")).toHaveCount(0);
    await saveAllIfEnabled(page);

    await openMainScene(page);
    await page.getByTestId("outliner-add-actor").click();
    await expect(page.getByTestId("place-actors-catalog")).toBeVisible();
    await page.getByTestId("place-actors-item-particle").click();
    const particleCard = page
      .locator("[data-testid^='component-card-']")
      .filter({ has: page.getByRole("button", { name: /^Particle(?: \(|$)/ }) });
    await expect(particleCard).toBeVisible();
    // Place on Surfaces rests the emitter on the surface at the view centre, the
    // Mannequin's feet. The frame check expects it in clear view in front of the
    // Mannequin, where view-centre placement put it before.
    for (const [axis, value] of [["y", "100"], ["z", "-300"]] as const) {
      const field = page.getByTestId(`property-actor-position-${axis}`);
      await field.fill(value);
      await field.press("Enter");
    }
    await particleCard.locator('button[data-testid$="-particleSystemGuid"]').click();
    const systemGuid = await guidForPath(page, "assets/EmberMix.particles.hasset");
    expect(systemGuid.length).toBeGreaterThan(0);
    await pickAsset(page, "details-asset-picker", systemGuid);

    await saveAllIfEnabled(page);
    await clickPlayAndWaitForOverlay(page);
    await expect(page.getByTestId("play-canvas")).toBeVisible();
    try {
      await waitForPlayLoaded(page, 30_000);
    } catch (error) {
      await testInfo.attach("particle-graph-shader-failure.json", {
        body: JSON.stringify({ shaderErrors, shaderFallbacks }),
        contentType: "application/json",
      });
      await page.getByTestId("play-overlay-close").click({ timeout: 5_000 });
      await expect(page.getByTestId("play-overlay")).toHaveCount(0);
      throw error;
    }
    // One component playing one System: a Basic system and a graph-built system.
    await expect
      .poll(async () => particleStats(page), { timeout: 15_000 })
      .toEqual({ systems: 2, playing: 1, graphSystems: 1 });
    // Play draws through the FrameGraph, whose culling gates each particle draw on its emitter.
    // Both slots must show in image after image, not only in the first one after a resize.
    // Without particles the animated scene still adds up to ~130 grey pixels, never green or blue.
    const frames = await particleFrames(page.getByTestId("play-canvas"), 20, 120_000);
    await testInfo.attach("play-particle-frames.json", { body: JSON.stringify(frames), contentType: "application/json" });
    expect(frames.length, "images the canvas showed").toBeGreaterThanOrEqual(20);
    expect(frames.slice(-20).filter(({ green, blue }) => Math.min(green, blue) < SHOWN_PIXELS),
      `images without both slots, of the last 20 of ${frames.length}`).toEqual([]);

    await page.getByTestId("play-overlay-close").click();
    await expect(page.getByTestId("play-overlay")).toHaveCount(0);
    await expect
      .poll(async () => particleStats(page), { timeout: 10_000 })
      .toEqual(expect.objectContaining({ systems: 0, playing: 0 }));
    expect(shaderFallbacks).toEqual([]);
    expect(shaderErrors).toEqual([]);
  });
});
