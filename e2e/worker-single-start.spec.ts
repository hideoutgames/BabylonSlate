import path from "node:path";
import { createDefaultScene, normalizeRenderSettings } from "../packages/core/src/index";
import { exportGame } from "../packages/exporter/src/index";
import { loadPlayerDistFiles } from "../apps/editor/src/services/load-player-files";
import { serveExportFiles } from "./export-static-server";
import { WEBKIT_SMOKE_TAG } from "./ipad-tag";
import { openMinimalTestProject } from "./minimal-project";
import { openMainScene } from "./open-test-project";
import { clickPlayAndWaitForOverlay, waitForPlayLoaded } from "./play";
import { expect, test as base } from "./profile-context";
import { countWorkerStarts, type WorkerStart } from "./worker-starts";

/** Workers that evaluated their entry file more than once: a second copy, which never started, answers their messages. */
const startedTwice = (starts: readonly WorkerStart[]) => starts.filter((start) => start.evaluations !== 1);
const startsOf = (starts: readonly WorkerStart[], worker: string) =>
  starts.filter((start) => start.file.includes(worker));

/** The editor, served through the counter. */
const test = base.extend<{ workers: Awaited<ReturnType<typeof countWorkerStarts>> }>({
  // Playwright reads a fixture's needs from this pattern.
  // eslint-disable-next-line no-empty-pattern
  workers: async ({}, provide) => {
    const workers = await countWorkerStarts(process.env.HAPTIC_TEST_BASE_URL!);
    await provide(workers);
    await workers.close();
  },
  baseURL: ({ workers }, provide) => provide(workers.url),
});

// Shows that the counts below can fail.
base("a worker whose lazy chunk imports the worker's own entry file counts as started twice", {
  tag: WEBKIT_SMOKE_TAG,
}, async ({ page }) => {
  const script = (text: string) => new TextEncoder().encode(text);
  const crafted = (lazy: string) => new Map([
    ["index.html", script('<!doctype html><script type="module" src="./host.js"></script>')],
    ["host.js", script('new Worker(new URL("./worker.js",import.meta.url),{type:"module"})' +
      ".onmessage=()=>{document.body.dataset.loaded=\"true\"};")],
    ["worker.js", script('import{shared}from"./start.js";export const entry=shared;import("./lazy.js").then(()=>postMessage(0));')],
    ["start.js", script("export const shared=1;")],
    ["lazy.js", script(lazy)],
  ]);
  for (const [lazy, evaluations] of [
    ['import{shared}from"./start.js";export const own=shared;', 1],
    ['import{entry}from"./worker.js";export const own=entry;', 2],
    ['export const own=await import("./worker.js");', 2],
  ] as const) {
    const upstream = await serveExportFiles(crafted(lazy), { honorRange: true });
    const workers = await countWorkerStarts(upstream.url);
    try {
      await page.goto(workers.url);
      await expect(page.locator("body")).toHaveAttribute("data-loaded", "true");
      expect(workers.starts(), lazy).toEqual([expect.objectContaining({ file: "worker.js", evaluations })]);
    } finally {
      await workers.close();
      await upstream.close();
    }
  }
});

test("importing an image and a model, then Play, starts each worker once", {
  tag: WEBKIT_SMOKE_TAG,
}, async ({ page, workers }) => {
  await openMinimalTestProject(page);
  // An FBX converts on its own worker, then its GLB imports on the import worker.
  await page.getByTestId("content-browser-import-input").setInputFiles([
    path.join(process.cwd(), "e2e/fixtures/albedo.png"),
    path.join(process.cwd(), "packages/render/src/__fixtures__/fbx/box.fbx"),
  ]);
  for (const asset of ["albedo", "box"])
    await expect(page.locator(`[data-asset-path="assets/${asset}.hasset"]`)).toBeVisible({ timeout: 30_000 });
  await openMainScene(page);
  await clickPlayAndWaitForOverlay(page);
  await waitForPlayLoaded(page);

  const starts = workers.starts();
  expect(startedTwice(starts)).toEqual([]);
  expect(startsOf(starts, "import-worker")).toHaveLength(1);
  expect(startsOf(starts, "fbx-import.worker")).toHaveLength(1);
  expect(startsOf(starts, "worker-entry"), "game workers").toHaveLength(1);
  // The second start came with the physics backend, a lazy chunk of the game worker.
  expect([...workers.requested].filter((file) => file.includes("/havok-backend-"))).toHaveLength(1);
});

base("an exported game starts its game worker once", { tag: WEBKIT_SMOKE_TAG }, async ({ page, baseURL }) => {
  const packed = await exportGame({
    platform: "web",
    bundleDebugger: false,
    startupSceneGuid: "start",
    physicsWorld: "3d",
    renderSettings: normalizeRenderSettings({ customResolution: true, width: 640, height: 360, blackBars: true }),
    scripts: [],
    assets: [{
      guid: "start", type: "Scene", sceneGuid: "start", encoding: "json",
      bytes: new TextEncoder().encode(JSON.stringify(createDefaultScene())),
    }],
    playerFiles: await loadPlayerDistFiles(new URL("/player/", baseURL).href),
  });
  if (!packed.ok) throw new Error(packed.error);
  const game = await serveExportFiles(packed.value.files, { honorRange: true });
  const workers = await countWorkerStarts(game.url);
  try {
    await page.goto(workers.url);
    const player = page.getByTestId("player-root");
    await expect(player).toHaveAttribute("data-booted", "true", { timeout: 40_000 });
    await expect(player).toHaveAttribute("data-scene-loading", "false", { timeout: 40_000 });

    const starts = workers.starts();
    expect(startedTwice(starts)).toEqual([]);
    expect(startsOf(starts, "worker-entry"), "game workers").toHaveLength(1);
    expect([...workers.requested].filter((file) => file.includes("/havok-backend-"))).toHaveLength(1);
  } finally {
    await workers.close();
    await game.close();
  }
});
