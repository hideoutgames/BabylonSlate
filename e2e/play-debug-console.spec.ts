import { expect, test } from "@playwright/test";
import { openMainScene, openTestProject } from "./open-test-project";
import { clickPlayAndWaitForOverlay, openPlayTool } from "./play";

// Preview Build console integration is not part of this CI journey.
for (const mode of ["Play"] as const) {
  test(`${mode} console overlays the view, captures warnings and runs debug commands`, async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    await openTestProject(page);
    await openMainScene(page);
    await clickPlayAndWaitForOverlay(page);
    await page.evaluate(() => console.warn("Console integration warning"));
    await openPlayTool(page, "console", { fullScreen: true });
    const consolePanel = page.getByTestId("debug-console");
    const input = page.getByTestId("debug-console-input");
    const transcript = page.getByTestId("debug-console-transcript");
    await expect(consolePanel).toBeVisible();
    await expect(transcript.locator('[data-severity="warning"]').filter({ hasText: "Console integration warning" })).toBeVisible();
    await input.fill("nav");
    await expect(page.getByRole("option", { name: /shownavagent/ })).toBeVisible();
    await expect(page.getByRole("listbox", { name: "Console Suggestions" })).toBeVisible();
    // It opens over the whole screen; its button leaves the game the upper half, and it opens like that from then on.
    const viewport = page.viewportSize()!;
    expect(await consolePanel.boundingBox()).toEqual({ x: 0, y: 0, width: viewport.width, height: viewport.height });
    await consolePanel.getByRole("button", { name: "Half Height" }).click();
    const expectHalf = async () => {
      const rect = (await consolePanel.boundingBox())!;
      expect(rect.width).toBe(viewport.width);
      expect(Math.abs(rect.height - viewport.height / 2)).toBeLessThan(2);
      expect(Math.abs(rect.y + rect.height - viewport.height)).toBeLessThan(2);
    };
    await expectHalf();
    await consolePanel.getByRole("button", { name: "Close", exact: true }).click();
    await expect(consolePanel).toHaveCount(0);
    await page.getByTestId("play-tools-open").click();
    await expectHalf();
    await page.screenshot({ path: testInfo.outputPath("console.png") });
    for (const [index, line] of ["debugphysics on", "debugphysics off", "showpathfinding on", "showpathfinding off", "shownavagent on", "shownavagent off", "shownavdebug on", "shownavdebug off", "wireframe on", "wireframe off", "pause", "resume"].entries()) {
      await input.fill(line);
      await page.getByTestId("debug-console-submit").click();
      await expect(page.getByTestId(`debug-console-output-${index}`)).toHaveText(line === "pause" ? "paused" : line === "resume" ? "resumed" : line);
    }
    await input.fill("behaviourtreedebug on");
    await page.getByTestId("debug-console-submit").click();
    await expect(page.getByTestId("behaviour-tree-debugger")).toBeVisible();
    await expect(page.getByText("No Running Behaviour Trees")).toBeVisible();
    await page.getByTestId("behaviour-tree-debugger").getByRole("button", { name: "Close", exact: true }).click();
    await page.getByTestId("play-overlay-close").click();
    await expect(page.getByTestId("play-overlay")).toHaveCount(0);
  });
}
