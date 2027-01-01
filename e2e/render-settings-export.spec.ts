import { expect, test, type Page } from "@playwright/test";
import { loadPlayerDistFiles } from "../apps/editor/src/services/load-player-files";
import {
  applyScalabilityPatch, normalizeRenderSettings, qualityGroupLabel, qualityPresetPatch, qualitySettingPatch, resolveRenderingQuality,
  QUALITY_GROUPS, type QualityGroup, type QualityLevel, type RenderSettings,
} from "../packages/core/src/index";
import { exportGame, GAME_MANIFEST_FILE } from "../packages/exporter/src/index";
import type { PlayerTestHandle } from "../apps/player/src/boot";
import { previewPlacementScene } from "./preview-scene-fixture";
import { serveExportFiles } from "./export-static-server";
import { SOFTWARE_GL_ARGS } from "./software-gl";
import { scalabilityGraphScripts } from "./scalability-graph-fixture";
import { renderingEvidence } from "./rendering-evidence";

const SOFTWARE_GL = process.env.HAPTIC_RENDER_NATIVE_GPU !== "1" || Boolean(process.env.CI);
if (SOFTWARE_GL) test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

const command = (page: Page, line: string) => page.evaluate((line) =>
  (window as unknown as { __hapticPlayerTest: PlayerTestHandle }).__hapticPlayerTest.executeConsoleCommand(line), line);
const read = (page: Page) => page.evaluate(() => {
  const host = (window as unknown as { __hapticPlayerTest: PlayerTestHandle }).__hapticPlayerTest;
  return { rendering: host.rendering(), visuals: host.visuals(), tasks: host.renderTasks(), scalability: host.scalability() };
});
// Capture the presented surface. Reading a non-preserved GPU canvas with
// drawImage between frames can return the cleared drawing buffer.
const pixels = async (page: Page) =>
  (await page.getByTestId("player-canvas").screenshot({
    style: "#player-hud { visibility: hidden !important; }",
  })).toString("base64");

// Decode the actual presented screenshot, not the transient GPU canvas buffer.
const magentaPixels = (page: Page, captured: string) => page.evaluate(async (base64) => {
  const image = await createImageBitmap(new Blob([Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))], { type: "image/png" }));
  const canvas = new OffscreenCanvas(image.width, image.height), context = canvas.getContext("2d")!;
  context.drawImage(image, 0, 0); image.close();
  const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
  let count = 0;
  for (let index = 0; index < data.length; index += 4) if (data[index]! > 170 && data[index + 1]! < 100 && data[index + 2]! > 170) count++;
  return count;
}, captured);

// One export keeps the standalone settings and deferred-loading journey in CI.
test("non-default settings reach the standalone player", async ({ page, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => { Error.stackTraceLimit = 30; });
  const errors: string[] = [];
  const rendererMessages: string[] = [];
  page.on("console", (message) => { if (message.type() === "warning" || message.type() === "error") rendererMessages.push(message.text()); });
  page.on("pageerror", (error) => errors.push(error.message));
  const renderSettings = normalizeRenderSettings({
    mode: "cel",
    cel: { shadowBands: 5, lightMixing: "blend", specularEnabled: false },
    // The project's method and shadow look; the packaging device's quality.
    antiAliasing: { method: "fxaa" },
    occlusionCulling: false,
    shadows: { enabled: false, filter: "pcss", normalBias: 2 },
    quality: { resolution: { scale: 0.8 }, postprocessing: { antiAliasingQuality: "high" } },
    environmentLighting: { enabled: false, intensity: 2 },
    customResolution: true, width: 480, height: 270, blackBars: true,
  });
  const scripts = scalabilityGraphScripts();
  const exported = await exportGame({
    platform: "web",
    bundleDebugger: true, startupSceneGuid: "first",
    renderSettings, playFrameCap: 30, scripts,
    assets: [...scripts.map((script) => ({ guid: script.assetGuid, type: "Class", sceneGuid: "first", name: script.classId,
      bytes: new TextEncoder().encode(JSON.stringify({ components: [] })) })), ...["first", "second"].map((guid) => {
      const scene = { ...previewPlacementScene(), name: guid };
      // This setter fixture qualifies transactions, not large shadow-map
      // allocations. Dedicated shadow fixtures own actual caster coverage.
      for (const actor of scene.actors) for (const component of actor.components)
        if (component.classId === "LightComponent") component.properties.castShadows = false;
      // Serialized authored state reaches runtime hydration; only this actor
      // receives the magenta style.
      scene.actors.find((actor) => actor.id === "material-actor")!.components.push({ id: "authored-ink", classId: "OutlineComponent", properties: { enabled: true, color: [1, 0, 1], width: 4, throughMeshes: false } });
      if (guid === "second") {
        scene.actors.find((actor) => actor.id === "far-actor")!.transform.position[2] = 300;
        scene.settings.celShading = { shadowBands: 7 };
        scene.settings.environmentLighting = { intensity: 3 };
      }
      return { guid, type: "Scene", sceneGuid: guid, bytes: new TextEncoder().encode(JSON.stringify(scene)) };
    })],
    playerFiles: await loadPlayerDistFiles(new URL("/player/", baseURL).href),
  });
  if (!exported.ok) throw new Error(exported.error);
  // The packaged player may use only included files on this local origin.
  // This simulates a host without Internet/editor services, while retaining
  // local HTTP needed to serve cold files to the browser.
  const server = await serveExportFiles(exported.value.files, { honorRange: false });
  const blockedOrigins: string[] = [];
  const origin = new URL(server.url).origin;
  await page.context().route(/^https?:\/\//, async route => {
    if (new URL(route.request().url()).origin === origin) await route.continue();
    else { blockedOrigins.push(route.request().url()); await route.abort("blockedbyclient"); }
  });
  const entry = (guid: string) => exported.value.manifest.assets.find(asset => asset.guid === guid)!;
  const secondPath = entry("second").path!;
  const commandClass = exported.value.manifest.assets.find(asset => asset.classId === "qual_pbr" && asset.type === "Class")!;
  const commandCode = exported.value.manifest.assets.find(asset => asset.ownerGuid === commandClass.guid && asset.type === "CompiledScript")!;
  // A Class ships as a catalog entry with no file: its command runs from its compiled script alone.
  expect(commandClass.path).toBeUndefined();
  const requestsFor = (path: string) => server.requests.filter(request => request.path === path);
  try {
    await page.goto(server.url);
    const root = page.getByTestId("player-root");
    const ready = async (scale: number, scene = "first") => {
      await expect(root).toHaveAttribute("data-booted", "true", { timeout: 30_000 });
      await expect(root).toHaveAttribute("data-scene-loading", "false", { timeout: 30_000 });
      await expect.poll(async () => (await read(page)).rendering?.scalingLevel).toBeCloseTo(scale, 5);
      await expect.poll(async () => (await read(page)).visuals.find((visual) => visual.position[0] === 400)?.position[2]).toBe(scene === "second" ? 300 : 0);
      // Published on the first presented frame after the load, which on software GL waits for the GPU's first draw.
      await expect.poll(async () => (await read(page)).scalability?.effective?.render.quality?.resolution.scale, { timeout: 30_000 }).toBeCloseTo(1 / scale, 5);
      try {
        await expect.poll(async () => (await read(page)).tasks?.some((name) => /FXAA/i.test(name)), { message: "prepared FXAA graph after output resizing" }).toBe(true);
      } finally {
        await testInfo.attach(`readiness-${scale}-${scene}`, { body: JSON.stringify({ state: await read(page), rendererMessages, errors }), contentType: "application/json" });
      }
      const live = await read(page);
      await testInfo.attach(`effective-output-${scale}-${scene}`, { body: JSON.stringify(live), contentType: "application/json" });
      expect(live.rendering?.width).toBe(Math.floor(480 / scale));
      expect(live.rendering?.height).toBe(Math.floor(270 / scale));
      expect(live.rendering?.shadowPasses).toBe(0);
      expect(live.visuals.filter((visual) => visual.visible)).toHaveLength(3);
      expect(live.tasks?.some((name) => /FXAA/i.test(name))).toBe(true);
      return live;
    };
    const boot = await ready(1.25);
    expect(requestsFor(secondPath), "deferred Scene document stays unread at startup").toEqual([]);
    expect(requestsFor(commandCode.path!), "available compiled command code stays unread at startup").toEqual([]);
    const startupRequests = server.requests.map(request => ({ ...request }));
    // Graph surfaces keep their names when switching mode: compare actual
    // presented shading, then restore the complete authored settings.
    const celPixels = await pixels(page);
    await testInfo.attach("authored-cel", { body: Buffer.from(celPixels, "base64"), contentType: "image/png" });
    expect(await command(page, "qual_pbr")).toMatchObject({ success: true });
    expect(requestsFor(commandCode.path!)).toEqual([{ path: commandCode.path!, status: 200, range: null, bytes: commandCode.byteLength! }]);
    await expect.poll(async () => (await read(page)).scalability?.effective?.render.mode).toBe("pbr");
    await expect.poll(async () => await pixels(page) !== celPixels).toBe(true);
    await testInfo.attach("runtime-pbr", { body: Buffer.from(await pixels(page), "base64"), contentType: "image/png" });
    expect(await command(page, "qual_cel")).toMatchObject({ success: true });
    await expect.poll(async () => (await read(page)).scalability?.effective?.render.mode).toBe("cel");
    await expect.poll(async () => await pixels(page) === celPixels).toBe(true);
    expect(await command(page, "qual_outlines_off")).toMatchObject({ success: true });
    await expect.poll(async () => (await read(page)).scalability?.effective?.render.cel?.outlinesEnabled).toBe(false);
    const componentOnly = await pixels(page);
    expect(componentOnly).not.toBe(celPixels);
    expect(await magentaPixels(page, componentOnly)).toBeGreaterThan(8);
    await testInfo.attach("authored-component-only", { body: Buffer.from(componentOnly, "base64"), contentType: "image/png" });
    expect(await command(page, "qual_outlines")).toMatchObject({ success: true });
    await expect.poll(async () => (await read(page)).scalability?.effective?.render.cel?.outlineWidth).toBe(4);
    await expect.poll(async () => await pixels(page) !== componentOnly).toBe(true);
    const outlined = await read(page);
    expect(outlined.scalability?.effective?.render.cel).toMatchObject({ outlinesEnabled: true, outlineColor: [0.1875, 0.75, 0.375], outlineWidth: 4 });
    expect(await command(page, "qual_outline_roundtrip")).toMatchObject({ success: true });
    expect((await read(page)).scalability?.revision).toBe(outlined.scalability?.revision);
    expect(await command(page, "framecap")).toMatchObject({ success: true, output: "framecap 30" });
    expect(await command(page, "qual_runtime")).toMatchObject({ success: true });
    const changed = await ready(2);
    expect(changed.scalability?.effective?.frameCap).toBe(20);
    for (let repeat = 0; repeat < 20; repeat++) expect(await command(page, "qual_runtime")).toMatchObject({ success: true });
    expect((await read(page)).scalability?.revision).toBe(changed.scalability?.revision);
    expect(requestsFor(secondPath), "unrelated commands do not prepare the deferred Scene").toEqual([]);
    expect(await command(page, "changescene second")).toMatchObject({ success: true });
    const transitioned = await ready(2, "second");
    expect(requestsFor(secondPath)).toEqual([{ path: secondPath, status: 200, range: null, bytes: entry("second").byteLength! }]);
    expect(transitioned.scalability?.effective?.render.cel).toMatchObject({ outlinesEnabled: true, outlineColor: [0.1875, 0.75, 0.375], outlineWidth: 4 });
    await expect.poll(async () => (await read(page)).scalability?.effective?.render.cel?.shadowBands).toBe(7);
    expect((await read(page)).scalability?.effective?.render.environmentLighting?.intensity).toBe(3);
    expect(await command(page, "framecap")).toMatchObject({ success: true, output: "framecap 20" });
    const stored = await (await page.request.get(new URL(GAME_MANIFEST_FILE, server.url).href)).json();
    expect(stored.render).toMatchObject({
      mode: "cel", antiAliasing: { method: "fxaa" }, occlusionCulling: false, shadows: { enabled: false, filter: "pcss", normalBias: 2 },
      quality: { resolution: { scale: 0.8 }, postprocessing: { antiAliasingQuality: "high" } },
    });
    // The packaged game starts from the project's values.
    expect(boot.scalability?.effective?.render).toMatchObject({ antiAliasing: { method: "fxaa" }, occlusionCulling: false, shadows: { filter: "pcss", normalBias: 2 } });
    const environment = await page.evaluate(() => ({ userAgent: navigator.userAgent, devicePixelRatio: window.devicePixelRatio }));
    await testInfo.attach("standalone-settings", { body: JSON.stringify({
      evidence: renderingEvidence("e2e/render-settings-export.spec.ts", SOFTWARE_GL ? SOFTWARE_GL_ARGS : undefined), environment,
      boot, transitioned, stored, startupRequests,
      deferredLoading: { secondPath, commandCodePath: commandCode.path, requests: server.requests, blockedOrigins },
    }), contentType: "application/json" });
    await testInfo.attach("standalone-settings-canvas", { body: await page.getByTestId("player-canvas").screenshot(), contentType: "image/png" });
    expect(await command(page, "qual_reset")).toMatchObject({ success: true });
    const reset = await ready(1.25, "second");
    expect(reset.scalability?.effective?.frameCap).toBe(30);
    expect(reset.scalability?.effective?.render.cel).toMatchObject({ outlinesEnabled: true, outlineColor: [0.03, 0.03, 0.03], outlineWidth: 1.5 });
    expect(await magentaPixels(page, await pixels(page))).toBeGreaterThan(8);
    for (const preset of ["low", "medium", "high", "ultra"]) {
      expect(await command(page, `qual_${preset}`)).toMatchObject({ success: true });
      await expect.poll(async () => (await read(page)).scalability?.effective?.render.quality?.lighting.profile).toBe(preset);
      const applied = (await read(page)).scalability!;
      expect(applied.effective?.render.mode).toBe("cel");
      // A tier sets its Anti-Aliasing Quality, never the project's method or shadow look.
      expect(applied.effective?.render.quality?.postprocessing.antiAliasingQuality).toBe(preset === "low" || preset === "medium" ? preset : "high");
      expect(applied.effective?.render.antiAliasing?.method).toBe("fxaa");
      expect(applied.effective?.render.shadows).toMatchObject({ filter: "pcss", normalBias: 2 });
      expect(applied.effective?.render.cel?.shadowBands).toBe(7);
      expect(applied.effective?.frameCap).toBe(30);
    }
    expect(await command(page, "qual_settings")).toMatchObject({ success: true });
    await expect.poll(async () => (await read(page)).scalability?.effective?.render.environmentLighting?.rotationYDegrees).toBe(23);
    const custom = await read(page);
    expect(custom.rendering).toMatchObject({ width: 300, height: 180, scalingLevel: 1 / 0.75 });
    expect(custom.scalability?.effective).toMatchObject({ frameCap: 24, render: {
      width: 400, height: 240, customResolution: true, blackBars: true,
      quality: { resolution: { scale: 0.75 }, lighting: { localLightMode: "manual", maxLocalLights: 3 }, textures: { lodBias: 1, anisotropy: 2, byteBudget: 128 * 1024 ** 2 }, materials: { qualitySwitch: "high" }, geometry: { autoLod: false, lodDistanceScale: 2 }, postprocessing: { resolutionScale: 0.5, antiAliasingQuality: "low" } },
      antiAliasing: { method: "off" }, occlusionCulling: false,
      shadows: { enabled: false, distance: 8000, fadeFraction: 0.2, mapSize: 512, cascades: 1, filterQuality: "low", autoBias: false, depthBias: 0.002, normalBias: 1, localLightMode: "manual", maxLocalLights: 1, localMapSize: 256 },
      effects: { exposure: 1.5, contrast: 1.2, vignette: { enabled: true, weight: 1.1, color: [0.2, 0.1, 0.3] } },
      cel: { shadowBands: 6, shadowThreshold: 0.4, shadowStrength: 0.7, specularEnabled: false, specularStrength: 0.1, specularSize: 0.3, lightColorInfluence: 0.8, lightMixing: "additive" },
      environmentLighting: { enabled: false, intensity: 0.3, rotationYDegrees: 23, celStrength: 0.5 },
    } });
    expect(custom.tasks?.some((name) => /FXAA/.test(name))).toBe(false);
    await testInfo.attach("compiled-setters", { body: JSON.stringify(custom), contentType: "application/json" });
    expect(await command(page, "qual_invalid")).toMatchObject({ success: true });
    expect((await read(page)).scalability?.revision).toBe(custom.scalability?.revision);
    expect(await command(page, "qual_aa")).toMatchObject({ success: true });
    await expect.poll(async () => (await read(page)).tasks?.some((name) => /FXAA/.test(name))).toBe(true);
    expect(await command(page, "qual_clamped")).toMatchObject({ success: true });
    await expect.poll(async () => (await read(page)).scalability?.effective?.render.quality?.resolution.scale).toBe(0.25);
    expect((await read(page)).scalability?.status).toBe("clamped");
    expect(await command(page, "qual_reset")).toMatchObject({ success: true });
    await ready(1.25, "second");
    await page.reload();
    await ready(1.25);
    expect(requestsFor(secondPath), "restarting Scene A does not request Scene B again").toHaveLength(1);
    expect(await magentaPixels(page, await pixels(page))).toBeGreaterThan(8);
    expect(await command(page, "framecap")).toMatchObject({ success: true, output: "framecap 30" });
    expect(errors).toEqual([]);
    expect(blockedOrigins, "packaged startup and cold loads need no external origin").toEqual([]);
  } finally {
    await testInfo.attach("standalone-final-diagnostics", {
      body: JSON.stringify({ errors, rendererMessages, servedRequests: server.requests, blockedOrigins,
        state: await read(page).catch((error: unknown) => ({ unavailable: String(error) })),
        shutdown: await page.evaluate(() =>
          (window as unknown as { __hapticPlayerTest: PlayerTestHandle }).__hapticPlayerTest.stop()
        ).catch((error: unknown) => ({ unavailable: String(error) })),
        evidence: renderingEvidence("e2e/render-settings-export.spec.ts", SOFTWARE_GL ? SOFTWARE_GL_ARGS : undefined),
      }), contentType: "application/json",
    });
    await server.close();
  }
});

const PACKAGED: Record<Exclude<QualityGroup, "resolution">, QualityLevel> = {
  shadows: "ultra", textures: "high", materials: "low", geometry: "medium", water: "low", postprocessing: "high", lighting: "ultra",
};
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15";
for (const [device, userAgent, touchPoints] of [
  ["phone", "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1", 5],
  ["tablet, which reports a Mac with touch", MAC, 5],
  ["desktop", MAC, 0],
] as const) test(`a game opens at every quality level as it was packaged on a ${device}`, async ({ browser, baseURL }) => {
  // One game with a group at each level, Low to Ultra, and one Custom.
  let render: RenderSettings = normalizeRenderSettings({ customResolution: true, width: 320, height: 180 });
  for (const [group, level] of Object.entries(PACKAGED)) render = applyScalabilityPatch(render, qualityPresetPatch(level, group as QualityGroup));
  render = applyScalabilityPatch(render, qualitySettingPatch("resolution", { scale: 0.6 }));
  const scene = previewPlacementScene();
  // The levels are what is read here, not their shadow maps.
  for (const actor of scene.actors) for (const component of actor.components)
    if (component.classId === "LightComponent") component.properties.castShadows = false;
  const exported = await exportGame({
    platform: "web", bundleDebugger: true, startupSceneGuid: "scene", renderSettings: render, scripts: [],
    assets: [{ guid: "scene", type: "Scene", sceneGuid: "scene", bytes: new TextEncoder().encode(JSON.stringify(scene)) }],
    playerFiles: await loadPlayerDistFiles(new URL("/player/", baseURL).href),
  });
  if (!exported.ok) throw new Error(exported.error);
  const server = await serveExportFiles(exported.value.files, { honorRange: false });
  const context = await browser.newContext({ userAgent });
  try {
    const page = await context.newPage();
    await page.addInitScript((count) => Object.defineProperty(Navigator.prototype, "maxTouchPoints", { get: () => count }), touchPoints);
    await page.goto(server.url);
    await expect(page.getByTestId("player-root")).toHaveAttribute("data-booted", "true", { timeout: 30_000 });
    await expect.poll(async () => Boolean((await read(page)).scalability?.effective), { timeout: 30_000 }).toBe(true);
    const opened = (await read(page)).scalability!.effective!.render;
    const effective = resolveRenderingQuality(normalizeRenderSettings(opened));
    expect(Object.fromEntries(QUALITY_GROUPS.map((group) => [group, qualityGroupLabel(effective, group)])))
      .toEqual({ ...PACKAGED, resolution: "custom" });
    expect(opened.quality).toEqual(render.quality);
    expect(opened.shadows).toEqual(render.shadows);
    // The package leaves Play Frame Cap on Automatic, which follows the display on every device.
    expect(await command(page, "framecap")).toMatchObject({ success: true, output: "framecap 0 (display refresh rate, Automatic)" });
    if (device !== "desktop") return;
    // The free camera flies by Haptic's own code: a game holds none of Babylon's camera inputs.
    const still = async () => {
      let last = "", next = await pixels(page);
      await expect.poll(async () => { last = next; next = await pixels(page); return next === last; }).toBe(true);
      return next;
    };
    expect(await command(page, "freecam on")).toMatchObject({ success: true });
    const shown = await still();
    await page.getByTestId("player-canvas").click();
    await page.keyboard.down("w");
    await expect.poll(async () => await pixels(page) !== shown).toBe(true);
    await page.keyboard.up("w");
  } finally {
    await context.close();
    await server.close();
  }
});
