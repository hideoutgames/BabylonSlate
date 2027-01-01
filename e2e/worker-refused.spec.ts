import { expect, test } from "@playwright/test";
import { loadPlayerDistFiles } from "../apps/editor/src/services/load-player-files";
import { createDefaultScene, DEFAULT_RENDER_PROJECT_SETTINGS, normalizeRenderSettings } from "../packages/core/src/index";
import { exportGame } from "../packages/exporter/src/index";
import { serveExportFiles } from "./export-static-server";

test("an exported game whose page may make no worker says so on its error screen, and runs where it may", async ({ page, baseURL }) => {
  const artifact = await exportGame({
    platform: "web", bundleDebugger: false, startupSceneGuid: "level", scripts: [],
    renderSettings: normalizeRenderSettings({ ...DEFAULT_RENDER_PROJECT_SETTINGS, customResolution: true, width: 320, height: 180 }),
    assets: [{ guid: "level", type: "Scene", sceneGuid: "level", encoding: "json", bytes: new TextEncoder().encode(JSON.stringify(createDefaultScene())) }],
    playerFiles: await loadPlayerDistFiles(new URL("/player/", baseURL).href),
  });
  if (!artifact.ok) throw new Error(artifact.error);
  const server = await serveExportFiles(artifact.value.files, { honorRange: true });
  try {
    // A host that lets every site read its files, so a frame cut off from its own origin gets as far as the worker.
    await page.route(`${server.url}**`, async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, headers: { ...response.headers(), "access-control-allow-origin": "*" } });
    });
    let sandbox = "";
    await page.route(`${server.url}embed.html`, (route) => route.fulfill({
      contentType: "text/html", body: `<iframe sandbox="${sandbox}" src="./index.html" width="320" height="180"></iframe>`,
    }));
    const show = (value: string) => { sandbox = value; return page.goto(`${server.url}embed.html`); };
    const game = page.frameLocator("iframe");
    await show("allow-scripts");
    await expect(game.getByTestId("player-error-summary")).toContainText("The browser refused the worker the game runs in, so the game cannot start.", { timeout: 30_000 });
    await show("allow-scripts allow-same-origin");
    await expect(game.getByTestId("player-root")).toHaveAttribute("data-scene-loading", "false", { timeout: 30_000 });
    await expect(game.getByTestId("player-error-summary")).toBeHidden();
  } finally { await server.close(); }
});
