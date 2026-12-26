import { expect, test, type Page } from "@playwright/test";
import type { EngineHandle } from "../packages/render/src/create-engine";
import { createFeatureTestProject, openFeatureTestScene, seedEngineSettings } from "./feature-test-project";
import { clickPlayAndWaitForOverlay, runConsoleCommand, waitForPlayLoaded } from "./play";

/**
 * Quality changes in the Feature Test main scene in a 3840 x 2160 window, where Ultra's targets come close to all the
 * render memory a view may reserve: each level must apply or say what it left out, and the view must draw on. It needs
 * the machine's GPU: `--config playwright.perf.config.ts --project perf-gpu`. Logs what each level reserves.
 * HAPTIC_LARGE_VIEW (`<width>x<height>`) measures another window.
 */
const [width, height] = (process.env.HAPTIC_LARGE_VIEW ?? "3840x2160").split("x").map(Number) as [number, number];
test.use({ viewport: { width, height }, deviceScaleFactor: 1 });

type PlayTest = {
  rendering(): ReturnType<EngineHandle["renderDiagnostics"]> | null;
  scalability(): ReturnType<EngineHandle["scalabilityStatus"]>;
  renderTasks(): string[];
};
const read = (page: Page) => page.evaluate(() => {
  const host = (globalThis as unknown as { __hapticPlayTest: PlayTest }).__hapticPlayTest;
  return { rendering: host.rendering()!, scalability: host.scalability(), tasks: host.renderTasks() };
});

test("each quality level draws in a 4K window, and its reported effects are the ones drawn", async ({ page }) => {
  test.setTimeout(300_000);
  const warnings: string[] = [];
  page.on("console", (message) => { if (/^\[render\].*render memory/.test(message.text())) warnings.push(message.text()); });
  await seedEngineSettings(page);
  await createFeatureTestProject(page);
  await openFeatureTestScene(page, "main");
  await clickPlayAndWaitForOverlay(page);
  await waitForPlayLoaded(page, 180_000);
  await expect.poll(async () => (await read(page)).scalability?.revision, { timeout: 60_000 }).toBe(0);
  for (const [index, level] of ["ultra", "high", "medium"].entries()) {
    await runConsoleCommand(page, `quality ${level}`);
    await expect.poll(async () => (await read(page)).scalability?.revision, { timeout: 60_000 }).toBe(index + 1);
    const { rendering, scalability, tasks } = await read(page);
    expect(["applied", "clamped"], scalability!.message).toContain(scalability!.status);
    const render = scalability!.effective!.render;
    expect(render.quality.lighting.profile).toBe(level);
    // The view presents frames, not only one.
    await expect.poll(async () => (await read(page)).rendering.presentation!.drawn, { timeout: 30_000 }).toBeGreaterThan(rendering.presentation!.drawn + 5);
    const reported = {
      occlusion: render.effects!.ambientOcclusion.enabled && render.quality.postprocessing.ambientOcclusion,
      reflections: render.effects!.reflections.enabled && render.quality.postprocessing.reflections,
      screenShadows: render.shadows.screenShadows !== "off",
    };
    expect({ level, ...reported }).toEqual({
      level, occlusion: tasks.includes("Scene Ambient Occlusion"), reflections: tasks.includes("Scene Reflections"), screenShadows: tasks.includes("Screen shadows"),
    });
    const left = scalability!.message.includes("Left out for lack of render memory");
    expect(warnings.length > 0, warnings.join("\n")).toBe(left);
    const mebibytes = (bytes: number) => Math.round(bytes / 1024 ** 2), held = rendering.gpuReservations;
    expect(held.reservedBytes).toBeLessThanOrEqual(held.limit);
    console.log(`large view ${width}x${height} ${level}: world ${rendering.width}x${rendering.height}, reserved ${mebibytes(held.reservedBytes)} MiB (shadows ${mebibytes(held.shadowBytes)}), ${scalability!.message}`);
    warnings.length = 0;
  }
});

test("Pixel Art turned on in a 4K window draws at each quality level, or is named among what was left out", async ({ page }) => {
  test.setTimeout(420_000);
  await seedEngineSettings(page);
  await createFeatureTestProject(page);
  await openFeatureTestScene(page, "main");
  await clickPlayAndWaitForOverlay(page);
  await waitForPlayLoaded(page, 180_000);
  await expect.poll(async () => (await read(page)).scalability?.revision, { timeout: 60_000 }).toBe(0);
  let revision = 0;
  const run = async (command: string) => {
    await runConsoleCommand(page, command);
    revision += 1;
    await expect.poll(async () => (await read(page)).scalability?.revision, { timeout: 60_000 }).toBe(revision);
  };
  // With its outlines, whose picture is one more target of the mode.
  await run("ft_pixelart_outlines");
  for (const level of ["ultra", "medium"]) {
    await run(`quality ${level}`);
    await run("ft_pixelart");
    const { rendering, scalability, tasks } = await read(page);
    expect(["applied", "clamped"], scalability!.message).toContain(scalability!.status);
    // The view presents frames, not only one.
    await expect.poll(async () => (await read(page)).rendering.presentation!.drawn, { timeout: 30_000 }).toBeGreaterThan(rendering.presentation!.drawn + 5);
    // The mode reserves its own targets as one: either its passes draw, or the status names it and says it is off.
    const drawn = tasks.includes("Scene Effects Pixel Art Resolve");
    expect(tasks.includes("Scene Effects Pixel Art Present")).toBe(drawn);
    expect(/Left out for lack of render memory[^.]*Pixel Art/.test(scalability!.message), scalability!.message).toBe(!drawn);
    expect(scalability!.effective!.render.pixelArt?.enabled === true).toBe(drawn);
    const mebibytes = (bytes: number) => Math.round(bytes / 1024 ** 2), held = rendering.gpuReservations;
    expect(held.reservedBytes).toBeLessThanOrEqual(held.limit);
    console.log(`large view ${width}x${height} ${level} with Pixel Art: world ${rendering.width}x${rendering.height}, reserved ${mebibytes(held.reservedBytes)} MiB, ${drawn ? "drawn" : "left out"}, ${scalability!.message}`);
    await run("ft_pixelart_off");
    expect((await read(page)).tasks).not.toContain("Scene Effects Pixel Art Resolve");
  }
});
