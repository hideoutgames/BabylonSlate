import { expect, test } from "@playwright/test";
import { loadPlayerDistFiles } from "../apps/editor/src/services/load-player-files";
import { createDefaultScene, DEFAULT_RENDER_PROJECT_SETTINGS, normalizeRenderSettings } from "../packages/core/src/index";
import { exportGame } from "../packages/exporter/src/index";
import { serveExportFiles } from "./export-static-server";

test("an exported game in a sandboxed frame of another site runs with its own origin, and without it says on its error screen that the browser refused its worker", async ({ page, baseURL }) => {
  const artifact = await exportGame({
    platform: "web", bundleDebugger: false, startupSceneGuid: "level", scripts: [],
    renderSettings: normalizeRenderSettings({ ...DEFAULT_RENDER_PROJECT_SETTINGS, customResolution: true, width: 320, height: 180 }),
    assets: [{ guid: "level", type: "Scene", sceneGuid: "level", encoding: "json", bytes: new TextEncoder().encode(JSON.stringify(createDefaultScene())) }],
    playerFiles: await loadPlayerDistFiles(new URL("/player/", baseURL).href),
  });
  if (!artifact.ok) throw new Error(artifact.error);
  // A host that lets every site read its files, so a frame cut off from its own origin gets as far as the worker.
  const server = await serveExportFiles(artifact.value.files, { honorRange: true, anyOrigin: true });
  // A page of another origin that shows the game in a frame, sandboxed as its address says.
  const portal = await serveExportFiles(new Map([["index.html", new TextEncoder().encode(`<script>
const game = document.createElement("iframe");
game.sandbox = decodeURIComponent(location.search.slice(1));
game.src = ${JSON.stringify(server.url)};
document.documentElement.append(game);
</script>`)]]), { honorRange: false, isolated: false });
  try {
    const show = (sandbox: string) => page.goto(`${portal.url}?${encodeURIComponent(sandbox)}`);
    const game = page.frameLocator("iframe");
    await show("allow-scripts");
    await expect(game.getByTestId("player-error-summary")).toContainText("The browser refused the worker the game runs in, so the game cannot start.", { timeout: 30_000 });
    await show("allow-scripts allow-same-origin");
    await expect(game.getByTestId("player-root")).toHaveAttribute("data-scene-loading", "false", { timeout: 30_000 });
    await expect(game.getByTestId("player-error-summary")).toBeHidden();
  } finally { await portal.close(); await server.close(); }
});
