import { normalizeRenderingQuality, normalizeShadowScalabilitySettings, type ScalabilitySettings } from "../packages/core/src/index";
import { defaultEngineSettings } from "../packages/vfs/src/app-settings";
import { expect, type Page } from "@playwright/test";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { clickListedTestProject, waitForEditorInteractive } from "./open-test-project";

/**
 * Fresh per-test OPFS fixture for generic chrome, history, and graph tests. `options.scalability` is this device's
 * Scalability (Engine Settings), which the editor, Play and Preview Build render with; `options.path` the editor's
 * address, with any test parameters.
 */
export async function openMinimalTestProject(
  page: Page,
  projectFiles?: ReadonlyMap<string, Uint8Array>,
  options: { scalability?: ScalabilitySettings; path?: string } = {},
): Promise<void> {
  const files = [...(projectFiles ?? (await minimalProjectFiles()))].map(
    ([path, bytes]) => [path, [...bytes]] as const,
  );
  // Seed the owned origin without booting the editor twice.
  const response = await page.goto("/__test_identity");
  expect(response?.ok()).toBe(true);
  const settings = defaultEngineSettings();
  // Tests keep a light render workload instead of the device's High default, at full resolution: the Medium tier's
  // Resolution Scale would resize every view the tests measure.
  settings.scalability = options.scalability ?? {
    quality: normalizeRenderingQuality({ ...normalizeRenderingQuality(undefined), resolution: { scale: 1 } }),
    shadows: normalizeShadowScalabilitySettings(undefined),
  };
  settings.recents = [
    {
      id: "opfs:TestProject",
      name: "TestProject",
      tier: "opfs",
      lastOpenedAt: "2026-01-01T00:00:00.000Z",
    },
  ];
  await page.evaluate(
    async ({ entries, settings }) => {
      const id = "opfs:TestProject";
      // The OPFS adapter's folder for this id: `project-v2-` + SHA-256 of the JSON id.
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(id)));
      const projectDirectory = `project-v2-${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
      const root = await navigator.storage.getDirectory();
      const project = await root.getDirectoryHandle(projectDirectory, {
        create: true,
      });
      for (const [path, bytes] of entries) {
        const parts = path.split("/");
        let directory = project;
        for (const part of parts.slice(0, -1))
          directory = await directory.getDirectoryHandle(part, {
            create: true,
          });
        const file = await directory.getFileHandle(parts.at(-1)!, {
          create: true,
        });
        const writer = await file.createWritable();
        await writer.write(new Uint8Array(bytes));
        await writer.close();
      }
      localStorage.setItem(
        "haptic:engine-settings",
        JSON.stringify(settings),
      );
      localStorage.setItem(
        "haptic:opfs-meta",
        JSON.stringify({
          currentId: null,
          projects: [{ id, name: "TestProject" }],
        }),
      );
    },
    { entries: files, settings },
  );
  await page.goto(options.path ?? "/?test=1");
  await page.waitForFunction(() => window.crossOriginIsolated, undefined, {
    timeout: 15_000,
  });
  // A cold application module load can outlast the default assertion timeout.
  // Use the same boot allowance as the editor's interactive readiness check.
  await expect(page.getByTestId("homepage")).toBeVisible({ timeout: 30_000 });
  await expect(
    page.getByTestId("open-listed-project-TestProject"),
  ).toBeVisible();
  await clickListedTestProject(page);
  await waitForEditorInteractive(page);
}
