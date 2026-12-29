import { closeSync, openSync, writeFileSync, writeSync } from "node:fs";
import { expect, test, type CDPSession, type Page } from "@playwright/test";
import { createFeatureTestProject, openFeatureTestScene, seedEngineSettings, waitForTextureEncodes } from "./feature-test-project";
import { installGlMemoryLedger, readGlMemoryLedger } from "./gl-memory-ledger";
import { liveHeapMegabytes } from "./live-heap";
import { openAssetFromBrowser, openMainScene, openTestProject } from "./open-test-project";

/* Editor costs the sweep may have changed: what idles after a load, and the first selections. Reports, asserts no time. */
const report: Record<string, unknown> = {};
const IDLE_MS = 20_000;
test.beforeEach(() => { test.setTimeout(240_000); });
// On a GPU keep the project's own launch arguments, which choose the ANGLE backend.
if (process.env.HAPTIC_RENDER_NATIVE_GPU !== "1") test.use({ launchOptions: { args: ["--enable-precise-memory-info"] } });
test.afterEach(() => { if (process.env.HAPTIC_PERF_OUT) writeFileSync(process.env.HAPTIC_PERF_OUT, JSON.stringify(report, null, 1)); });

type Hosts = typeof globalThis & {
  __links: number; __textures: number;
  __hapticViewportTest?: { actorCanvasFraction: (id: string) => { x: number; y: number } | null; renderingBaseline: () => { render: { selectionWarmUp?: { settled: boolean; prepared: number }; drawPasses?: { outlines: number } } } | null };
  __hapticPrefabViewportTest?: { actorCanvasFraction: (id: string) => { x: number; y: number } | null; diagnostics: () => { selectionWarmUp?: { settled: boolean; prepared: number } } | null };
};
async function hooks(page: Page) {
  await page.addInitScript(() => {
    const host = globalThis as Hosts; host.__links = 0; host.__textures = 0;
    const proto = WebGL2RenderingContext.prototype, { linkProgram, createTexture } = proto;
    proto.linkProgram = function (program) { host.__links++; linkProgram.call(this, program); };
    proto.createTexture = function () { host.__textures++; return createTexture.call(this); };
  });
  await seedEngineSettings(page, (settings) => { settings.viewportIdleHalfRate = false; settings.thumbnailsEnabled = false; });
  await installGlMemoryLedger(page, 500);
}
const counts = (page: Page) => page.evaluate(() => ({ at: performance.now(), links: (globalThis as Hosts).__links, textures: (globalThis as Hosts).__textures }));
async function metrics(cdp: CDPSession) {
  const { metrics: list } = await cdp.send("Performance.getMetrics");
  const read = (name: string) => list.find((entry) => entry.name === name)?.value ?? 0;
  return { task: read("TaskDuration"), script: read("ScriptDuration") };
}
/** What the page holds: live heap after a collection, and what WebGL was asked to keep, in megabytes. */
async function held(page: Page, cdp: CDPSession) {
  const heap = await liveHeapMegabytes(cdp);
  const ledger = await readGlMemoryLedger(page, 0);
  const last = ledger?.samples.at(-1);
  const mb = (value: number | undefined) => Math.round((value ?? 0) / 1024 ** 2 * 10) / 10;
  return { heapMb: Math.round(heap * 10) / 10, textureMb: mb(last?.[1]), renderbufferMb: mb(last?.[3]), bufferMb: mb(last?.[5]), textures: last?.[2], programs: last?.[6] };
}
/** The window after a load in which the view is left alone. */
async function idle(page: Page, cdp: CDPSession, settled: () => Promise<{ settled: boolean; prepared: number } | null | undefined>) {
  const startCounts = await counts(page), start = await metrics(cdp), startHeld = await held(page, cdp);
  let settledAfter: number | null = null, prepared: number | null = null;
  const began = Date.now();
  while (Date.now() - began < IDLE_MS) {
    const state = await settled();
    if (state?.settled && settledAfter === null) { settledAfter = Date.now() - began; prepared = state.prepared; }
    await page.waitForTimeout(250);
  }
  const end = await metrics(cdp), endCounts = await counts(page);
  return { settledAfterMs: settledAfter, prepared, taskSeconds: end.task - start.task, scriptSeconds: end.script - start.script, links: endCounts.links - startCounts.links, textures: endCounts.textures - startCounts.textures, before: startHeld, after: await held(page, cdp) };
}
/** A click, timed in the page from its pointerdown to the row being selected, to an outline drawn, and to the next frame after. */
async function select(page: Page, at: { x: number; y: number }, row: string, outlines: boolean) {
  const before = await counts(page);
  await page.evaluate(({ row, outlines }) => { (globalThis as any).__outcome = new Promise<{ selectedMs: number; outlinedMs: number | null; longest: number }>((resolve) => {
    let down = 0, selected = 0, longest = 0, last = 0;
    addEventListener("pointerdown", (event) => { down = event.timeStamp; last = performance.now(); }, { capture: true, once: true });
    const look = () => {
      const now = performance.now();
      if (down) {
        longest = Math.max(longest, now - last); last = now;
        if (!selected && document.querySelector(`[data-testid="${row}"]`)?.getAttribute("aria-selected") === "true") selected = now;
        const drawn = !outlines || ((globalThis as Hosts).__hapticViewportTest?.renderingBaseline()?.render.drawPasses?.outlines ?? 0) > 0;
        if (selected && drawn) { resolve({ selectedMs: selected - down, outlinedMs: outlines ? now - down : null, longest }); return; }
        if (now - down > 30_000) { resolve({ selectedMs: selected ? selected - down : -1, outlinedMs: -1, longest }); return; }
      }
      requestAnimationFrame(look);
    };
    look();
  }); }, { row, outlines });
  await page.mouse.click(at.x, at.y);
  const result = await page.evaluate(() => (globalThis as any).__outcome as Promise<{ selectedMs: number; outlinedMs: number | null; longest: number }>);
  await page.waitForTimeout(3_000);
  const after = await counts(page);
  return { ...result, links: after.links - before.links, textures: after.textures - before.textures };
}
const sceneState = (page: Page) => () => page.evaluate(() => (globalThis as Hosts).__hapticViewportTest?.renderingBaseline()?.render.selectionWarmUp);
const prefabState = (page: Page) => () => page.evaluate(() => (globalThis as Hosts).__hapticPrefabViewportTest?.diagnostics()?.selectionWarmUp);

for (const waited of [true, false]) test(`Scene selections, ${waited ? "left alone first" : "at once"}`, async ({ page }) => {
  await hooks(page);
  const cdp = await page.context().newCDPSession(page); await cdp.send("Performance.enable");
  const opened = Date.now(); await openTestProject(page); const usable = Date.now() - opened;
  await openMainScene(page); const ready = Date.now() - opened;
  const idled = waited ? await idle(page, cdp, sceneState(page)) : null;
  const box = (await page.getByTestId("viewport-canvas").boundingBox())!;
  const at = (point: { x: number; y: number }) => ({ x: box.x + point.x * box.width, y: box.y + point.y * box.height });
  const model = at((await page.evaluate(() => (globalThis as Hosts).__hapticViewportTest!.actorCanvasFraction("actor-1")))!);
  const first = await select(page, model, "tree-row-actor:actor-1", true);
  const second = await select(page, at({ x: 0.25, y: 0.75 }), "tree-row-actor:actor-floor", true);
  const again = await select(page, model, "tree-row-actor:actor-1", true);
  report[waited ? "scene" : "sceneAtOnce"] = { usableMs: usable, readyMs: ready, idle: idled, first, second, again, held: await held(page, cdp) };
});

test("Prefab preview selection", async ({ page }) => {
  await hooks(page);
  const cdp = await page.context().newCDPSession(page); await cdp.send("Performance.enable");
  await openTestProject(page);
  await openAssetFromBrowser(page, "assets/Mannequin.class.hasset");
  await page.getByText("Prefab", { exact: true }).first().click();
  const canvas = page.getByTestId("prefab-preview-canvas");
  await expect(canvas).toBeVisible();
  await expect.poll(() => page.evaluate(() => (globalThis as Hosts).__hapticPrefabViewportTest?.actorCanvasFraction("prefab-mesh") ?? null), { timeout: 60_000 }).not.toBeNull();
  const idled = await idle(page, cdp, prefabState(page));
  const box = (await canvas.boundingBox())!;
  const mesh = (await page.evaluate(() => (globalThis as Hosts).__hapticPrefabViewportTest!.actorCanvasFraction("prefab-mesh")))!;
  const point = { x: box.x + (mesh.x - 0.03) * box.width, y: box.y + (mesh.y - 0.13) * box.height };
  report.prefab = { idle: idled, first: await select(page, point, "tree-row-prefab-mesh", false) };
});

test("Feature Test left alone after its load", async ({ page }) => {
  await hooks(page);
  const cdp = await page.context().newCDPSession(page); await cdp.send("Performance.enable");
  const create = await createFeatureTestProject(page);
  await waitForTextureEncodes(page);
  const start = Date.now();
  await openFeatureTestScene(page, "main");
  const ready = Date.now() - start;
  if (process.env.SWEEP_SNAPSHOT_READY) {
    const parts: string[] = []; cdp.on("HeapProfiler.addHeapSnapshotChunk", ({ chunk }) => { parts.push(chunk); });
    await cdp.send("HeapProfiler.takeHeapSnapshot", { reportProgress: false });
    const fd = openSync(process.env.SWEEP_SNAPSHOT_READY, "w"); for (const part of parts) writeSync(fd, part); closeSync(fd);
  }
  const idled = await idle(page, cdp, sceneState(page));
  if (process.env.SWEEP_SNAPSHOT) {
    const parts: string[] = []; cdp.on("HeapProfiler.addHeapSnapshotChunk", ({ chunk }) => { parts.push(chunk); });
    await cdp.send("HeapProfiler.takeHeapSnapshot", { reportProgress: false });
    const fd = openSync(process.env.SWEEP_SNAPSHOT, "w"); for (const part of parts) writeSync(fd, part); closeSync(fd);
  }
  report.featureTest = { createMs: create, readyMs: ready, idle: idled };
});
