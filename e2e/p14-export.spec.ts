import { expect, test } from "@playwright/test";
import { loadPlayerDistFiles } from "../apps/editor/src/services/load-player-files";
import { DEFAULT_RENDER_PROJECT_SETTINGS, normalizeRenderSettings } from "../packages/core/src/index.ts";
import {
  exportGame,
  GAME_MANIFEST_FILE,
  parseGameManifest,
  stripEditorOnlyFields,
  zipFileMap,
} from "../packages/exporter/src/index.ts";
import { unzipExport } from "../packages/exporter/src/test-support/unzip-export";
import { serveExportFiles } from "./export-static-server";
import { WEBKIT_SMOKE_TAG } from "./ipad-tag";
import {
  EXPECTED_PREVIEW_ACTOR_POSITIONS,
  previewPlacementScene,
} from "./preview-scene-fixture";

async function packTinyGame(playerBaseURL: string) {
  const scene = {
    ...previewPlacementScene(),
    name: "ExportBoot",
  };
  const playerFiles = await loadPlayerDistFiles(playerBaseURL);
  expect(playerFiles.has("index.html")).toBe(true);
  expect(playerFiles.has("player.js")).toBe(true);
  const packed = await exportGame({
    platform: "web",
    bundleDebugger: false,
    startupSceneGuid: "scene-guid-export",
    renderSettings: normalizeRenderSettings({
      ...DEFAULT_RENDER_PROJECT_SETTINGS,
      customResolution: true,
      width: 640,
      height: 360,
      blackBars: true,
    }),
    scripts: [],
    assets: [
      {
        guid: "scene-guid-export",
        type: "Scene",
        sceneGuid: "scene-guid-export",
        bytes: new TextEncoder().encode(JSON.stringify(scene)),
      },
    ],
    playerFiles,
  });
  expect(packed.ok).toBe(true);
  if (!packed.ok) throw new Error(packed.error);
  expect(packed.value.files.has("index.html")).toBe(true);
  const source = packed.value.manifest.assets.find(asset => asset.guid === "scene-guid-export");
  expect(source?.path).toBeTruthy();
  // The Scene ships as the game reads it: without its editor-only fields.
  const shipped = stripEditorOnlyFields("Scene", scene);
  expect(JSON.stringify(shipped)).not.toBe(JSON.stringify(scene));
  expect(packed.value.files.get(source!.path!)).toEqual(new TextEncoder().encode(JSON.stringify(shipped)));
  expect(packed.value.manifest.startupSceneGuid).toBe("scene-guid-export");
  expect(packed.value.fileCount).toBeLessThan(800);
  expect(
    [...packed.value.files.keys()].some((path) =>
      path.includes("main.scene.hasset"),
    ),
  ).toBe(false);
  return packed.value;
}

test.describe("P14 export smoke", () => {
  test("unzip-serve-boot-tick on range and range-blind servers", { tag: WEBKIT_SMOKE_TAG }, async ({
    page,
    baseURL,
  }) => {
    const artifact = await packTinyGame(new URL("/player/", baseURL).href);
    const zip = zipFileMap(artifact.files);
    const unzipped = unzipExport(zip);
    expect(Object.keys(unzipped)).toContain("index.html");
    const manifest = parseGameManifest(
      new TextDecoder().decode(unzipped[GAME_MANIFEST_FILE]),
    );
    expect(manifest.startupSceneGuid).toBe("scene-guid-export");
    const startupPath = manifest.assets.find(asset => asset.guid === manifest.startupSceneGuid)!.path!;
    expect(unzipped[startupPath]).toEqual(artifact.files.get(startupPath));

    const files = new Map<string, Uint8Array>();
    for (const [path, bytes] of Object.entries(unzipped)) {
      files.set(path, bytes);
    }
    expect(files.size).toBe(artifact.fileCount);

    for (const honorRange of [true, false]) {
      const server = await serveExportFiles(files, { honorRange });
      try {
        await page.goto(server.url);
        await expect(page.getByTestId("player-root")).toBeVisible();
        await expect(page.getByTestId("player-root")).toHaveAttribute(
          "data-startup-scene",
          "scene-guid-export",
        );
        // A missing data-ticks attribute counts as zero ticks, not progress.
        await expect
          .poll(
            async () =>
              Number(
                (await page.getByTestId("player-root").getAttribute("data-ticks")) ?? "0",
              ),
            {
              timeout: 20_000,
            },
          )
          .toBeGreaterThan(0);
        await expect(page.getByTestId("player-root")).toHaveAttribute(
          "data-booted",
          "true",
        );
        await expect
          .poll(
            () =>
              page.getByTestId("player-root").evaluate(() => {
                const host = globalThis as unknown as {
                  __hapticPlayerTest?: {
                    visuals: () => Array<{
                      visible: boolean;
                      position: [number, number, number];
                    }>;
                  };
                };
                return (host.__hapticPlayerTest?.visuals() ?? [])
                  .filter((visual) => visual.visible)
                  .map((visual) => visual.position)
                  .sort((a, b) => a[0] - b[0]);
              }),
            { timeout: 20_000 },
          )
          .toEqual(EXPECTED_PREVIEW_ACTOR_POSITIONS);
        expect(server.requests.filter(request => request.path === startupPath)).toEqual([
          { path: startupPath, status: 200, range: null, bytes: unzipped[startupPath]!.byteLength },
        ]);
      } finally {
        await server.close();
      }
    }
  });
});
