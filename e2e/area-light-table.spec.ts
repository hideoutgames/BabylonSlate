import { expect, test, type Page } from "@playwright/test";
import { loadPlayerDistFiles } from "../apps/editor/src/services/load-player-files";
import { createActor, identitySerializedTransform, normalizeRenderSettings } from "../packages/core/src/index";
import { exportGame } from "../packages/exporter/src/index";
import { compileGraph } from "../packages/scripting/src/compile";
import { createDefaultNodeRegistry } from "../packages/scripting-nodes/src/index";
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

test("an exported game whose host lacks the table draws on as later rectangular lights spawn and ask for it again, and lights once it comes", async ({ page, baseURL }) => {
  test.setTimeout(120_000);
  const registry = createDefaultNodeRegistry(), json = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
  // Spawns a Panel, a Class that holds the light, for each press of L. One shape turns all the while: of a still Scene the
  // view repeats its last picture, so nothing would be drawn to count.
  const data = { async: true, body: `
const shape = ctx.getActorOfClass("Actor");
for (let down = false; ; down = ctx.isKeyDown("KeyL")) {
  await ctx.delay(0);
  ctx.addActorWorldRotation(shape, { pitch: 0, yaw: 2, roll: 0 });
  if (!down && ctx.isKeyDown("KeyL")) {
    await ctx.spawnActorAsync("Panel", { position: { x: 0, y: 100, z: -400 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } });
  }
}` };
  const script = compileGraph({
    id: "spawns", kind: "event",
    nodes: [{ id: "begin", type: "flow.event.beginPlay", data: {} }, { id: "run", type: "debug.executeScript", data }]
      .map(({ id, type, data: properties }) => ({ id, typeId: type, position: { x: 0, y: 0 }, properties, pins: registry.get(type)!.pins(properties) })),
    edges: [{ id: "edge", sourceNodeId: "begin", sourcePinId: "execOut", targetNodeId: "run", targetPinId: "execIn" }],
  }, { registry, assetGuid: "keeper" });
  const scene = darkScene(false), panel = darkScene(true).actors.at(-1)!;
  scene.actors.push(createActor("keeper", "Keeper", { classId: "Keeper" }));
  const exported = await exportGame({
    platform: "web", bundleDebugger: true, startupSceneGuid: "scene",
    renderSettings: normalizeRenderSettings({ customResolution: true, width: 320, height: 180 }),
    scripts: [{ ...script, assetGuid: "keeper", classId: "Keeper", parentClassId: "Actor" }, { assetGuid: "panel", classId: "Panel", parentClassId: "Actor", source: "", anchors: [], entryPoints: [], components: panel.components }],
    assets: [{ guid: "scene", type: "Scene", sceneGuid: "scene", encoding: "json", bytes: json(scene), dependencies: ["keeper", "panel"], requiredDependencies: ["keeper", "panel"] },
      { guid: "keeper", type: "Class", sceneGuid: "scene", name: "Keeper", encoding: "json", bytes: json({ components: [] }) },
      { guid: "panel", type: "Class", sceneGuid: "scene", name: "Panel", encoding: "json", bytes: json({ components: panel.components }) }],
    playerFiles: await loadPlayerDistFiles(new URL("/player/", baseURL).href),
  });
  if (!exported.ok) throw new Error(exported.error);
  const server = await serveExportFiles(exported.value.files, { honorRange: false });
  let asked = 0, release!: () => void;
  const released = new Promise<void>((resolve) => { release = resolve; });
  const errors: string[] = [];
  page.on("console", (message) => { if (message.type() === "error" && message.text().includes("areaLightsLTC.bin)")) errors.push(message.text()); });
  await page.route(TABLE, async (route) => {
    // One request is the file and its two attempts after that.
    if (++asked <= 3) return route.fulfill({ status: 404 });
    await released;
    await route.continue();
  });
  await page.addInitScript(() => {
    // Page frames in which the game draws anything.
    const counts = { drawn: 0, frames: 0 }; let drew = false;
    Object.assign(window, { counts });
    for (const name of ["drawElements", "drawElementsInstanced"] as const) {
      const draw = WebGL2RenderingContext.prototype[name] as (...args: number[]) => void;
      WebGL2RenderingContext.prototype[name] = function (this: WebGL2RenderingContext, ...args: number[]) { drew = true; draw.apply(this, args); } as never;
    }
    const frame = () => { counts.frames++; if (drew) counts.drawn++; drew = false; requestAnimationFrame(frame); };
    requestAnimationFrame(frame);
  });
  /** How many of the next `frames` page frames the game draws in. */
  const drawn = (frames: number) => page.evaluate(async (count) => {
    const counts = (window as unknown as { counts: { drawn: number; frames: number } }).counts, before = { ...counts };
    while (counts.frames - before.frames < count) await new Promise(requestAnimationFrame);
    return counts.drawn - before.drawn;
  }, frames);
  try {
    await page.goto(server.url);
    await expect(page.getByTestId("player-root")).toHaveAttribute("data-scene-loading", "false", { timeout: 30_000 });
    // The load asked ahead for the Class that holds the light; with no such light in the Scene it drew without waiting.
    await expect.poll(() => errors.length, { timeout: 30_000 }).toBe(1);
    expect(asked).toBe(3);
    await page.getByTestId("player-canvas").click();
    // What this machine draws of thirty page frames with nothing asked for: a slow runner's game draws in fewer than half.
    const steady = await drawn(30);
    expect(steady).toBeGreaterThan(0);
    await page.keyboard.press("l", { delay: 300 });
    await expect.poll(() => asked).toBe(4);
    // A held picture draws in none of them.
    const asking = await drawn(30);
    expect(asking, `drew in ${asking} of 30 page frames while the table is asked for again, in ${steady} before`).toBeGreaterThanOrEqual(Math.max(1, Math.floor(steady / 3)));
    expect((await picture(page)).lit).toBe(0);
    release();
    await expect.poll(async () => (await picture(page)).lit, { timeout: 15_000 }).toBeGreaterThan(200);
    expect([asked, errors.length]).toEqual([4, 1]);
  } finally { await server.close(); }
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
