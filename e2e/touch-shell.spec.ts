import { expect, test, type Page } from "@playwright/test";
import { IPAD_TEST_TAG } from "./ipad-tag";
import { openMainScene, waitForSceneViewportReady } from "./open-test-project";
import { closeProjectViaSettings } from "./close-project";

import { openMinimalTestProject } from "./minimal-project";
import { clickPlayAndWaitForOverlay, waitForPlayLoaded, waitForPreviewBuildBoot } from "./play";

/** What a touch would reach instead of the overlay, sampled every 4 px over the whole window. */
const uncoveredBy = (page: Page, overlayTestId: string) => page.evaluate((id) => {
  const overlay = document.querySelector(`[data-testid="${id}"]`)!;
  const above = new Set<string>();
  for (let y = 1; y < innerHeight; y += 4) {
    for (let x = 1; x < innerWidth; x += 4) {
      const hit = document.elementFromPoint(x, y);
      if (!overlay.contains(hit)) above.add(hit?.className.toString() || hit?.tagName || "nothing");
    }
  }
  return [...above];
}, overlayTestId);

test.describe("Touch shell UX", { tag: IPAD_TEST_TAG }, () => {
  test("a pinch on a toolbar, a panel or a dialog never zooms the page", async ({ page }) => {
    await openMinimalTestProject(page);
    // The browser's own device decides whether Compact Mode starts on.
    await page.evaluate(() => document.documentElement.classList.add("touch-ui"));
    const session = await page.context().newCDPSession(page);
    const pinch = async (testId: string) => {
      const box = (await page.getByTestId(testId).boundingBox())!;
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      const send = (type: "touchStart" | "touchMove" | "touchEnd", spread: number) => session.send("Input.dispatchTouchEvent", {
        type, touchPoints: type === "touchEnd" ? [] : [{ x: x - spread, y, id: 0 }, { x: x + spread, y, id: 1 }],
      });
      await send("touchStart", 10);
      for (let spread = 20; spread <= 90; spread += 10) await send("touchMove", spread);
      await send("touchEnd", 0);
      return page.evaluate(() => visualViewport!.scale);
    };
    expect(await pinch("editor-chrome-bar")).toBe(1);
    expect(await pinch("content-browser-tree-area")).toBe(1);
    await page.getByTestId("settings-menu").click();
    await page.getByTestId("engine-settings").click();
    expect(await pinch("engine-settings-modal-body")).toBe(1);
  });

  test("project long-press stays open after release and can edit", async ({
    page,
  }) => {
    await openMinimalTestProject(page);
    await closeProjectViaSettings(page);
    const project = page.getByTestId("open-listed-project-TestProject");
    await project.click({ trial: true });
    const well = await project.locator(".homepage-project-well").boundingBox();
    expect(well).not.toBeNull();
    const session = await page.context().newCDPSession(page);
    await session.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [
        { x: well!.x + well!.width / 2, y: well!.y + well!.height / 2 },
      ],
    });
    await expect(page.getByTestId("homepage-project-menu")).toBeVisible();
    await session.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
    await expect(page.getByTestId("homepage-project-menu")).toBeVisible();
    await page.getByTestId("homepage-project-rename").click();
    await expect(page.getByTestId("homepage-rename-dialog")).toBeVisible();
    await page.getByTestId("homepage-rename-input").fill("Touch Project");
    await page.getByTestId("homepage-rename-confirm").click();
    await expect(project).toContainText("Touch Project");
  });
  test("Play and Preview Build take every touch over the docks", async ({ page }) => {
    test.setTimeout(180_000);
    await openMinimalTestProject(page);
    await openMainScene(page);
    // A floating window ranks above the splitters; Shift-dragging a tab makes one.
    const tab = (await page.locator(".dv-tab", { hasText: "Assets" }).boundingBox())!;
    await page.keyboard.down("Shift");
    await page.mouse.move(tab.x + 15, tab.y + tab.height / 2);
    await page.mouse.down();
    await page.mouse.move(500, 400, { steps: 12 });
    await page.mouse.up();
    await page.keyboard.up("Shift");
    await expect(page.locator(".dv-resize-container")).toBeVisible();
    // The splitter left of the Viewport.
    const splitter = page.locator(".dv-horizontal > .dv-sash-container > .dv-sash.dv-enabled:visible").first();
    const dragSplitter = async () => {
      const from = (await splitter.boundingBox())!;
      await page.mouse.move(from.x + from.width / 2, from.y + 150);
      await page.mouse.down();
      await page.mouse.move(from.x + 60, from.y + 150, { steps: 6 });
      await page.mouse.up();
      return (await splitter.boundingBox())!.x - from.x;
    };
    expect(await dragSplitter()).toBeGreaterThan(30);

    await clickPlayAndWaitForOverlay(page);
    await waitForPlayLoaded(page);
    expect(await uncoveredBy(page, "play-overlay")).toEqual([]);
    expect(await dragSplitter()).toBe(0);
    await page.getByTestId("play-overlay-close").click();
    await expect(page.getByTestId("play-overlay")).toHaveCount(0);

    await page.getByTestId("debug-menu").click();
    await page.getByTestId("preview-build-toggle").click();
    await page.getByTestId("play-preview").click();
    await waitForPreviewBuildBoot(page);
    expect(await uncoveredBy(page, "preview-build-overlay")).toEqual([]);
  });
  test("pointer context menus", async ({ page }) => {
    await openMinimalTestProject(page);
    const closeContextMenu = async () => {
      await page
        .getByTestId("context-menu-backdrop")
        .click({ position: { x: 1, y: 1 } });
      await expect(page.getByTestId("context-menu-backdrop")).toHaveCount(0);
    };

    await page
      .locator('[data-asset-path="assets/main.scene.hasset"]')
      .dblclick();
    await expect(page.getByTestId("viewport-panel")).toBeVisible({
      timeout: 15_000,
    });
    await waitForSceneViewportReady(page);
    await test.step("suppresses the native context menu across the shell", async () => {
      const suppressed = await page.evaluate(() => {
        const targets = [
          '[data-testid="editor-chrome-bar"]',
          '[data-testid="viewport-panel"]',
          ".dockview-theme-haptic .dv-tab",
        ];
        return targets.map((selector) => {
          const el = document.querySelector(selector);
          if (!el) return { selector, found: false, prevented: false };
          const event = new MouseEvent("contextmenu", {
            bubbles: true,
            cancelable: true,
          });
          el.dispatchEvent(event);
          return { selector, found: true, prevented: event.defaultPrevented };
        });
      });

      for (const result of suppressed) {
        expect(result.found, `${result.selector} should exist`).toBe(true);
        expect(
          result.prevented,
          `native menu should be suppressed on ${result.selector}`,
        ).toBe(true);
      }
    });
    await closeContextMenu();
    await test.step("keeps the native menu on opted-in selectable text", async () => {
      const prevented = await page.evaluate(() => {
        const el = document.createElement("span");
        el.className = "selectable-text";
        document.body.appendChild(el);
        const event = new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
        });
        el.dispatchEvent(event);
        el.remove();
        return event.defaultPrevented;
      });
      expect(prevented).toBe(false);
    });
    await test.step("opens context menu on right click in viewport panel", async () => {
      const panel = page.getByTestId("viewport-panel");
      await panel.click({ button: "right", position: { x: 40, y: 40 } });
      await expect(page.getByTestId("context-menu-panel")).toBeVisible();
      await expect(
        page.getByTestId("context-menu-item-reload-scene"),
      ).toBeVisible();
    });
    await closeContextMenu();
    await test.step("opens context menu after long press in viewport panel", async () => {
      const panel = page.getByTestId("viewport-panel");
      await panel.evaluate((el) => {
        const rect = el.getBoundingClientRect();
        const x = rect.left + 40;
        const y = rect.top + 40;
        el.dispatchEvent(
          new PointerEvent("pointerdown", {
            bubbles: true,
            clientX: x,
            clientY: y,
            pointerId: 1,
            pointerType: "touch",
            isPrimary: true,
          }),
        );
      });
      await page.waitForTimeout(600);
      await expect(page.getByTestId("context-menu-panel")).toBeVisible({
        timeout: 3_000,
      });
    });
    await closeContextMenu();
  });
});
