import { expect, test, type Page } from "@playwright/test";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { MATERIAL_PAYLOAD_VERSION } from "../packages/assets/src/migration";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import type { MaterialDomain } from "../packages/shader-graph/src/catalog";
import { createDefaultMaterialDocument } from "../packages/shader-graph/src/document";
import { openMinimalTestProject } from "./minimal-project";
import { openAssetFromBrowser } from "./open-test-project";

/** Where the review screenshots go besides the test's own output, when the run names a folder. */
const SHOT_DIR = process.env.HAPTIC_E2E_SHOT_DIR;

/**
 * A device without float colour buffers (some iPads): the preview's environment cannot prepare, so no frame draws.
 * The extension is hidden from every WebGL2 context before the editor creates its Engine.
 */
async function hideFloatColorBuffers(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const hidden = "EXT_color_buffer_float";
    const proto = WebGL2RenderingContext.prototype;
    const getExtension = proto.getExtension as (this: WebGL2RenderingContext, name: string) => unknown;
    const getSupportedExtensions = proto.getSupportedExtensions;
    proto.getExtension = function (this: WebGL2RenderingContext, name: string) {
      return name === hidden ? null : getExtension.call(this, name);
    } as typeof proto.getExtension;
    proto.getSupportedExtensions = function (this: WebGL2RenderingContext) {
      return (getSupportedExtensions.call(this) ?? []).filter((name) => name !== hidden);
    };
  });
}

const MATERIALS: readonly { domain: MaterialDomain; name: string; guid: string }[] = [
  { domain: "ui", name: "Panel", guid: "00000000-0000-4000-8000-000000000171" },
  { domain: "surface", name: "Surface", guid: "00000000-0000-4000-8000-000000000172" },
];

test("a Material preview that cannot draw says why and never reads as ready, the node preview included", async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const warnings: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "warning" && message.text().includes("Material preview presentation failed")) warnings.push(message.text());
  });
  await hideFloatColorBuffers(page);
  const files = await minimalProjectFiles();
  for (const material of MATERIALS) {
    files.set(`assets/${material.name}.material.hasset`, await encodeAssetDocument({
      guid: material.guid, type: "Material", name: material.name, version: MATERIAL_PAYLOAD_VERSION,
      payload: createDefaultMaterialDocument(material.name, material.domain) as unknown as Record<string, unknown>,
    }));
  }
  await openMinimalTestProject(page, files);
  for (const material of MATERIALS) {
    await openAssetFromBrowser(page, `assets/${material.name}.material.hasset`);
    const panel = page.getByTestId("material-preview-panel").filter({ visible: true });
    const canvas = panel.getByTestId("material-preview-canvas");
    // The Material compiles, but no frame reaches the canvas: the status says so and the error line names the cause.
    await expect(canvas).toHaveAttribute("data-status", "error", { timeout: 60_000 });
    await expect(panel.getByTestId("material-preview-error")).toHaveText(/irradiance/i);
    // It stays: nothing later (a successful compile, more frames) clears it.
    await page.waitForTimeout(2_000);
    await expect(canvas).toHaveAttribute("data-status", "error");
    await expect(panel.getByTestId("material-preview-error")).toBeVisible();
    await panel.screenshot({ path: testInfo.outputPath(`preview-error-${material.domain}.png`) });
    if (SHOT_DIR) await panel.screenshot({ path: `${SHOT_DIR}/preview-error-${material.domain}.png` });
    // Preview Node compiles another document through the same preview: still failed, still explained.
    const graph = page.getByTestId("material-graph-editor").filter({ visible: true });
    await graph.locator('.react-flow__node:not([data-id="output"])').first().click({ button: "right" });
    await page.getByTestId("material-preview-node").click();
    await expect(page.getByTestId("material-preview-node")).toHaveCount(0);
    await page.waitForTimeout(2_000);
    await expect(canvas).toHaveAttribute("data-status", "error");
    await expect(panel.getByTestId("material-preview-error")).toHaveText(/irradiance/i);
    if (material.domain === "ui" && SHOT_DIR) await panel.screenshot({ path: `${SHOT_DIR}/preview-error-node-preview.png` });
  }
  // Logged once per preview, not once per frame.
  expect(warnings.length).toBeGreaterThan(0);
  expect(warnings.length).toBeLessThanOrEqual(MATERIALS.length);
});
