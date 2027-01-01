import { expect, test, type Page } from "@playwright/test";
import { createDefaultScene, DEFAULT_RENDER_PROJECT_SETTINGS, normalizeRenderSettings } from "../packages/core/src/index";
import { compileGraph } from "../packages/scripting/src/compile";
import { createDefaultNodeRegistry } from "../packages/scripting-nodes/src/index";
import { loadPlayerDistFiles } from "../apps/editor/src/services/load-player-files";
import { exportGame } from "../packages/exporter/src/index";
import { serveExportFiles } from "./export-static-server";
import { openMinimalTestProject } from "./minimal-project";
import { openMainScene } from "./open-test-project";
import { waitForPreviewBuildBoot } from "./play";

/** Says it runs once its first Scene has loaded, and then changes to `next` when there is one. */
const nodes = (next?: string) => [
  { id: "loaded", type: "flow.event.firstSceneLoaded", data: {} },
  { id: "runs", type: "debug.executeScript", data: { body: `
ctx.print("Running", "running", 60, { x: 1, y: 1, z: 1, w: 1 });
${next ? `ctx.changeScene(${JSON.stringify(next)});` : ""}` } },
];
const registry = createDefaultNodeRegistry();

async function serveGame(baseURL: string | undefined, next?: string) {
  const script = compileGraph({
    id: "running", kind: "event",
    nodes: nodes(next).map(({ id, type, data }) => ({ id, typeId: type, position: { x: 0, y: 0 }, properties: data, pins: registry.get(type)!.pins(data) })),
    edges: [{ id: "loaded-runs", sourceNodeId: "loaded", sourcePinId: "execOut", targetNodeId: "runs", targetPinId: "execIn" }],
  }, { registry, assetGuid: "game-class" });
  const json = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
  const scene = json(createDefaultScene());
  const artifact = await exportGame({
    platform: "web", bundleDebugger: true, startupSceneGuid: "first", gameInstanceClass: "Game", physicsWorld: "3d",
    renderSettings: normalizeRenderSettings({ ...DEFAULT_RENDER_PROJECT_SETTINGS, customResolution: true, width: 320, height: 180 }),
    scripts: [{ ...script, assetGuid: "game-class", classId: "Game", parentClassId: "GameInstance" }],
    assets: [
      { guid: "first", type: "Scene", sceneGuid: "first", encoding: "json", bytes: scene },
      { guid: "second", type: "Scene", sceneGuid: "second", encoding: "json", bytes: scene },
      { guid: "game-class", type: "Class", sceneGuid: "first", name: "Game", encoding: "json", bytes: json({ components: [] }) },
    ],
    playerFiles: await loadPlayerDistFiles(new URL("/player/", baseURL).href),
  });
  if (!artifact.ok) throw new Error(artifact.error);
  return serveExportFiles(artifact.value.files, { honorRange: true });
}

/** Loses every WebGL2 context when the player's Scene load `load` reaches `phase`, in the first `pages` player pages of the tab. */
async function loseContext(page: Page, options: { phase: string; load: string; pages: number }) {
  await page.addInitScript(({ phase, load, pages }) => {
    // A Preview Build's player is a frame of the editor, which shares its storage.
    if (window.parent === window && sessionStorage.getItem("preview-build")) return;
    const count = (key: string) => { const next = Number(sessionStorage.getItem(key) ?? 0) + 1; sessionStorage.setItem(key, String(next)); return next; };
    const loses = count("pages") <= pages;
    const contexts = new Set<WebGL2RenderingContext>();
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...args: unknown[]) {
      const context = (getContext as (...all: unknown[]) => unknown).apply(this, args);
      if (context instanceof WebGL2RenderingContext) contexts.add(context);
      return context;
    } as typeof getContext;
    let lost = false;
    new MutationObserver(() => {
      if (document.querySelector("#player-error:not([hidden])")) count("errors");
      const { sceneLoadPhase, sceneLoadId } = document.getElementById("player-root")?.dataset ?? {};
      if (lost || !loses || sceneLoadPhase !== phase || sceneLoadId !== load) return;
      lost = true;
      for (const context of contexts) context.getExtension("WEBGL_lose_context")?.loseContext();
    }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-scene-load-phase", "hidden"] });
  }, options);
}

const seen = (page: Page) => page.evaluate(() => ({
  pages: Number(sessionStorage.getItem("pages")), errors: Number(sessionStorage.getItem("errors") ?? 0), address: location.search,
}));

for (const phase of ["Loading Textures", "Presenting First Frame"]) {
  test(`a game that loses its graphics context at ${phase} of its startup load restarts once and runs`, async ({ page, baseURL }) => {
    const server = await serveGame(baseURL);
    const warnings: string[] = [];
    page.on("console", (message) => { if (message.type() === "warning") warnings.push(message.text()); });
    try {
      await loseContext(page, { phase, load: "1", pages: 1 });
      await page.goto(server.url);
      await expect(page.getByTestId("print-overlay")).toContainText("Running", { timeout: 60_000 });
      expect(await seen(page)).toEqual({ pages: 2, errors: 0, address: "" });
      expect(warnings.filter((line) => line.includes("The game restarted once: the graphics context was lost"))).toHaveLength(1);
    } finally { await server.close(); }
  });
}

test("a game that loses its graphics context in the restart too stops with the error screen", async ({ page, baseURL }) => {
  const server = await serveGame(baseURL);
  try {
    await loseContext(page, { phase: "Loading Textures", load: "1", pages: 9 });
    await page.goto(server.url);
    await expect(page.getByTestId("player-error-summary")).toContainText("Rendering context was lost during scene loading", { timeout: 60_000 });
    await expect(page.getByTestId("player-error-details")).toContainText("Restarted once before: the graphics context was lost");
    expect(await seen(page)).toMatchObject({ pages: 2, address: "" });
  } finally { await server.close(); }
});

test("a game that loses its graphics context as a later Scene loads stops without restarting", async ({ page, baseURL }) => {
  const server = await serveGame(baseURL, "second");
  try {
    await loseContext(page, { phase: "Loading Textures", load: "2", pages: 9 });
    await page.goto(server.url);
    await expect(page.getByTestId("player-error-summary")).toContainText("Rendering context was lost during scene loading", { timeout: 60_000 });
    expect(await seen(page)).toMatchObject({ pages: 1, address: "" });
  } finally { await server.close(); }
});

test("a running game shows its picture again after its graphics context is lost and restored", async ({ page, baseURL }) => {
  test.setTimeout(120_000);
  const server = await serveGame(baseURL);
  try {
    await page.addInitScript(() => {
      const host = globalThis as unknown as { __contexts: Set<WebGL2RenderingContext> };
      host.__contexts = new Set();
      const make = HTMLCanvasElement.prototype.getContext as (this: HTMLCanvasElement, ...args: unknown[]) => unknown;
      (HTMLCanvasElement.prototype as unknown as { getContext: typeof make }).getContext = function (...args) {
        const context = make.apply(this, args);
        if (context instanceof WebGL2RenderingContext) host.__contexts.add(context);
        return context;
      };
    });
    await page.goto(server.url);
    await expect(page.getByTestId("print-overlay")).toContainText("Running", { timeout: 60_000 });
    // The game's picture alone: the frame rate over it changes.
    const picture = () => page.getByTestId("player-canvas").screenshot({ style: "#player-overlays { visibility: hidden !important; }" });
    let before = await picture();
    await expect.poll(async () => { const last = before; before = await picture(); return before.equals(last); }, { timeout: 30_000 }).toBe(true);
    const emptied = await page.evaluate(async () => {
      const contexts = [...(globalThis as unknown as { __contexts: Set<WebGL2RenderingContext> }).__contexts].filter((context) => !context.isContextLost());
      await Promise.all(contexts.map(async (context) => {
        const lost = context.getExtension("WEBGL_lose_context")!;
        lost.loseContext();
        await new Promise((resolve) => setTimeout(resolve, 200));
        lost.restoreContext();
      }));
      return contexts.length;
    });
    expect(emptied).toBeGreaterThan(0);
    await expect.poll(async () => (await picture()).equals(before), { timeout: 60_000 }).toBe(true);
    await expect(page.getByTestId("player-error")).toBeHidden();
  } finally { await server.close(); }
});

async function enablePreviewBuild(page: Page) {
  await page.getByTestId("debug-menu").click();
  await page.getByTestId("preview-build-toggle").click();
}

test.describe("a Preview Build that loses its graphics context as its Startup Scene loads", () => {
  /** Starts a Preview Build of the minimal project whose first `pages` player pages lose their context. */
  async function preview(page: Page, pages: number) {
    await openMinimalTestProject(page);
    await openMainScene(page);
    await enablePreviewBuild(page);
    // From here on only the frames count: the editor's own page is already loaded.
    await page.evaluate(() => sessionStorage.setItem("preview-build", "1"));
    await loseContext(page, { phase: "Loading Textures", load: "1", pages });
    await page.getByTestId("play-preview").click();
  }
  const playerPages = (page: Page) => page.evaluate(() => Number(sessionStorage.getItem("pages")));
  const game = (page: Page) => page.frameLocator('[data-testid="preview-build-iframe"]');

  test("restarts once, runs, and says so in the Preview Session Report", async ({ page }) => {
    test.setTimeout(120_000);
    await preview(page, 1);
    // The first page stops before the second one loads.
    await expect.poll(() => playerPages(page), { timeout: 60_000 }).toBe(2);
    await waitForPreviewBuildBoot(page);
    expect(await playerPages(page)).toBe(2);
    await expect(game(page).getByTestId("player-error")).toBeHidden();
    // The console talks to the new page, whose input it takes.
    await page.getByTestId("preview-build-tools-open").click();
    await page.getByTestId("debug-console-input").fill("showfps on");
    await page.getByTestId("debug-console-submit").click();
    await expect(page.getByRole("button", { name: /Stats/ })).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("Escape");
    await page.getByTestId("preview-build-close").click();
    const report = page.getByTestId("preview-session-report");
    await expect(report.getByTestId("session-report-group-counts")).toHaveText("1 Warning");
    await report.getByTestId("session-report-group-toggle").click();
    await expect(report.getByTestId("session-report-row")).toContainText("The graphics were lost while the Startup Scene loaded, so the game started again.");
  });

  test("closes at once when it is stopped before the restarted page listens", async ({ page }) => {
    test.setTimeout(120_000);
    // The second page stops loading before its game's code runs, as on a slow device.
    await page.addInitScript(() => {
      if (window.parent !== window && location.search.includes("haptic-restarted")) window.stop();
    });
    await preview(page, 1);
    await expect.poll(() => playerPages(page), { timeout: 60_000 }).toBe(2);
    await page.getByTestId("preview-build-close").click();
    await expect(page.getByTestId("preview-build-overlay")).toHaveCount(0, { timeout: 2_000 });
  });

  test("shows the error screen when the restart loses it too", async ({ page }) => {
    test.setTimeout(120_000);
    await preview(page, 9);
    await expect(game(page).getByTestId("player-error-summary")).toContainText("Rendering context was lost during scene loading", { timeout: 60_000 });
    await expect(game(page).getByTestId("player-error-details")).toContainText("Restarted once before: the graphics context was lost");
    expect(await playerPages(page)).toBe(2);
  });
});
