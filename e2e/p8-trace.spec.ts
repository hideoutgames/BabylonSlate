import { expect, test } from "@playwright/test";
import { openMainScene, openTestProject } from "./open-test-project";
import { clickPlayAndWaitForOverlay, openPlayTool } from "./play";

async function playTickIndex(
  page: import("@playwright/test").Page,
): Promise<number> {
  return page.evaluate(() => {
    const host = globalThis as unknown as {
      __hapticPlayTest?: { tickIndex?: () => number };
    };
    return host.__hapticPlayTest?.tickIndex?.() ?? 0;
  });
}

async function runPlayConsole(
  page: import("@playwright/test").Page,
  line: string,
) {
  await openPlayTool(page, "console");
  await expect(page.getByTestId("debug-console")).toBeVisible();
  await page.getByTestId("debug-console-input").fill(line);
  await page.getByTestId("debug-console-submit").click();
  await expect(page.getByTestId("debug-console-transcript")).toContainText(
    line,
    {
      timeout: 10_000,
    },
  );
  await page
    .getByTestId("debug-console")
    .getByRole("button", { name: "Close" })
    .click();
  await expect(page.getByTestId("debug-console")).toBeHidden();
}

test.describe("P8 Trace document tab", () => {
  test("Play snapshot recording opens a Trace DockView tab on Stop", async ({
    page,
  }, testInfo) => {
    test.setTimeout(90_000);
    await openTestProject(page);
    await openMainScene(page);
    await clickPlayAndWaitForOverlay(page);
    await expect(page.getByTestId("play-trace-playback")).toHaveCount(0);

    await page.getByTestId("play-stats-toggle").click();
    await expect
      .poll(
        async () => {
          const attr = await page
            .getByTestId("play-fps")
            .getAttribute("data-fps");
          return Number(attr ?? "0");
        },
        { timeout: 15_000 },
      )
      .toBeGreaterThan(0);

    await runPlayConsole(page, "snapshot start");
    // `data-fps` is a 1 Hz integer and can stay 60 on a stable CI vsync.
    // The recorder needs extra sim ticks, not an FPS string change.
    const startedTick = await playTickIndex(page);
    await expect
      .poll(async () => (await playTickIndex(page)) >= startedTick + 2, {
        timeout: 10_000,
      })
      .toBe(true);
    await expect(page.getByTestId("play-trace-playback")).toHaveCount(0);

    await page.getByTestId("play-overlay-close").click();
    await expect(page.getByTestId("play-overlay")).toHaveCount(0);

    await expect(page.getByTestId("document-workspace-trace")).toBeVisible({
      timeout: 15_000,
    });
    await expect(
      page.locator('[data-testid="document-tab"][data-document-kind="trace"]'),
    ).toBeVisible();
    await expect(page.getByTestId("trace-timeline-panel")).toBeVisible();
    await expect(page.getByTestId("trace-snapshot-panel")).toBeVisible();
    await expect(page.getByTestId("trace-log-panel")).toBeVisible();
    const timingChart = page
      .getByTestId("trace-playback-graph")
      .getByRole("group", { name: "Script and Physics Tick Times" });
    await expect(timingChart).toBeVisible();
    await expect(page.getByTestId("trace-playback-scrubber")).toBeVisible();

    const tree = page.getByRole("tree", { name: "Snapshot", exact: true });
    await expect(tree).toBeVisible();
    await page
      .getByRole("textbox", { name: "Search Snapshot" })
      .fill("position");
    const xRow = tree.getByRole("treeitem", { name: /^X / }).first();
    await expect(xRow).toBeVisible();
    await xRow.click({ position: { x: 12, y: 12 } });
    await expect(page.getByTestId("trace-value-detail")).toContainText(
      "/transform/position/0",
    );
    await expect(
      page.getByRole("button", { name: "Copy Value", exact: true }),
    ).toBeVisible();
    await expect(page.getByTestId("trace-value-detail")).toBeInViewport();

    // It opens at the last tick. Long recordings group graph bars by peak tick; the tick field picks an
    // exact one, so this check does not depend on bucket size.
    const snapshot = page.getByTestId("trace-playback-snapshot");
    const tickField = page.getByTestId("trace-playback-frame");
    const last = Number(await tickField.inputValue());
    await expect(snapshot).toHaveAttribute("data-tick", String(last));
    // A number before the recording goes to its first tick.
    await tickField.fill("0");
    await tickField.blur();
    await expect(tickField).not.toHaveValue(String(last));
    const first = Number(await tickField.inputValue());
    expect(first).toBeLessThan(last);
    await expect(snapshot).toHaveAttribute("data-tick", String(first));
    await expect(page.getByTestId("trace-playback-time")).toHaveText(/^\d+\.\d\d \/ \d+\.\d\d s$/);
    await expect(page.getByTestId("trace-frame-summary")).toContainText(/Script.*Physics.*of \d+\.\d\d ms/);
    for (const dark of [false, true]) {
      await page.evaluate(
        (enabled) => document.documentElement.classList.toggle("dark", enabled),
        dark,
      );
      // The selected tick's column is shaded in the orange selection colour in either theme, even at 0 ms.
      await expect
        .poll(() =>
          timingChart.locator("canvas").evaluate((element) => {
            const canvas = element as HTMLCanvasElement;
            const { data } = canvas
              .getContext("2d")!
              .getImageData(0, 0, canvas.width, canvas.height);
            for (let offset = 0; offset < data.length; offset += 4) {
              const [red, green, blue, alpha] = data.subarray(offset, offset + 4);
              if (alpha! > 0 && red! > green! + 30 && green! > blue! + 30) return true;
            }
            return false;
          }),
        )
        .toBe(true);
      await page.screenshot({
        path: testInfo.outputPath(dark ? "trace-dark.png" : "trace-light.png"),
      });
    }
    await page.setViewportSize({ width: 1024, height: 768 });
    await expect(tree).toBeVisible();
    expect(
      await page
        .getByTestId("trace-playback-graph")
        .evaluate((element) => element.scrollWidth <= element.clientWidth),
    ).toBe(true);

    await page.getByTestId("windows-menu").click();
    await expect(page.getByTestId("windows-menu-content")).toBeVisible();
    await expect(page.getByTestId("windows-menu-trace-timeline")).toBeVisible();
    await expect(page.getByTestId("windows-menu-trace-snapshot")).toBeVisible();
    await expect(page.getByTestId("windows-menu-trace-log")).toBeVisible();
    await page.getByTestId("windows-menu-trace-snapshot").click();
    await expect(page.getByTestId("trace-snapshot-panel")).toHaveCount(0);
    await page.getByTestId("windows-menu-trace-snapshot").click();
    await page.keyboard.press("Escape");
    await expect(
      page.getByRole("textbox", { name: "Search Snapshot" }),
    ).toHaveValue("position");
    await expect(page.getByTestId("trace-value-detail")).toContainText(
      "/transform/position/0",
    );

    // Closed, the trace stays recorded: Debug > Recent Traces opens it again.
    const traceTab = page.locator('[data-testid="document-tab"][data-document-kind="trace"]');
    await traceTab.getByTestId("document-tab-close").click();
    await expect(traceTab).toHaveCount(0);
    await page.getByTestId("debug-menu").click();
    await page.getByTestId("recent-traces-submenu").click();
    await expect(page.getByTestId("recent-trace")).toHaveCount(1);
    await page.getByTestId("recent-trace").click();
    await expect(traceTab).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("trace-timeline-panel")).toBeVisible();
  });
});
