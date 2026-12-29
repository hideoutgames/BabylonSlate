import { expect, test, type Page } from "@playwright/test";
import { IPAD_TEST_TAG } from "./ipad-tag";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { createDefaultSpritePayload } from "../packages/assets/src/sprite-payload";
import { createDefaultTilemapPayload } from "../packages/assets/src/tilemap-payload";
import { createDefaultTilesetPayload } from "../packages/assets/src/tileset-payload";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultAnimGraph } from "../packages/anim-graph/src/graph";
import { createDefaultSceneLayer } from "../packages/core/src/scene-layer";
import { createDefaultTimelineClipAsset, timelineClipAssetSummaries } from "../packages/core/src/timeline-clip-assets";
import { openMinimalTestProject } from "./minimal-project";
import { closeSettings, createContentBrowserAsset, enableTouchLayout, openAssetFromBrowser, openMainScene, openTestProject } from "./open-test-project";

/** Sets Engine Settings > Accessibility > Touch Target Size, a slider in steps, with its keys. */
async function setTouchTargetSize(page: Page, scale: number): Promise<void> {
  await page.getByTestId("settings-menu").tap();
  await page.getByTestId("engine-settings").tap();
  await page.getByRole("dialog").getByRole("button", { name: "Accessibility", exact: true }).tap();
  const slider = page.getByTestId("setting-touch-target-size").locator("input");
  await slider.focus();
  await page.keyboard.press("Home");
  await expect(async () => {
    if (Number(await slider.inputValue()) < scale) await page.keyboard.press("ArrowRight");
    expect(Number(await slider.inputValue())).toBeCloseTo(scale);
  }).toPass({ intervals: [20] });
  await closeSettings(page, "engine-settings-modal");
}

/** One of each family that is 28px (a dock tab 24px, a checkbox 16px) at 1x. */
const FAMILIES = {
  "document tab": '[data-testid="document-tab-select"]',
  "document tab close": '[data-testid="document-tab-close"]',
  "dock tab": ".dv-tab",
  "Outliner row": '[data-testid^="tree-row-actor:"]',
  "Outliner row menu": '[data-testid^="outliner-menu-"]',
  "Outliner search": '[data-testid="outliner-search"]',
  "Add Actor": '[data-testid="outliner-add-actor"]',
  "viewport tool": '[data-testid="gizmo-tool-translate"]',
  "Inspector number field": '[data-testid="scene-details-panel"] [data-slot="input"][inputmode="decimal"], [data-numeric-scrub] ~ [data-slot="input"]',
  "Inspector checkbox": '[data-slot="checkbox"]',
} as const;

const heights = (page: Page) => page.evaluate((families) => Object.fromEntries(Object.entries(families).map(([name, selector]) => {
  const element = [...document.querySelectorAll(selector)].find((entry) => entry.checkVisibility());
  return [name, element ? Math.round(element.getBoundingClientRect().height * 10) / 10 : null];
})), FAMILIES);

/**
 * Taps just inside an element's top and bottom edges, each followed by `check`; the very edge is the element's too.
 * (Chromium moves a tap to a neighbour it prefers within a few pixels, so the taps keep 4px off it.)
 */
async function tapEdges(page: Page, selector: string, check: () => Promise<void>, reset: () => Promise<void>): Promise<void> {
  for (const edge of ["top", "bottom"] as const) {
    await reset();
    const target = page.locator(selector).first();
    const box = (await target.boundingBox())!;
    const x = box.x + Math.min(40, box.width / 2);
    const inward = edge === "top" ? 1 : -1;
    const y = edge === "top" ? box.y : box.y + box.height;
    expect(await target.evaluate((element, [atX, atY]) => element.contains(document.elementFromPoint(atX!, atY!)), [x, y + inward]), `${selector} ${edge} edge`).toBe(true);
    await page.touchscreen.tap(x, y + inward * 4);
    await check();
  }
}

/** Editors whose rows, fields or toolbars once lay over each other or ran out of their window, by what shows them open. */
const EDITORS = [
  { path: "assets/Memory.blackboard.hasset", ready: '[data-testid="blackboard-key-type-2"]', within: ['[data-testid="blackboard-keys-panel"]'] },
  { path: "assets/Swing.timelineclip3d.hasset", ready: '[data-testid="scene-timeline-keys"] input', within: ['[data-testid="scene-timeline-keys"]'] },
  { path: "assets/Hero.sprite.hasset", ready: '[data-testid="sprite-collision-shapes-row-0-delete"]', within: ['[data-testid="sprite-editor"]'] },
  { path: "assets/Panel.scenelayer.hasset", ready: '[data-testid="property-scene-layer-canvas-root-topRight"]', within: ['[data-testid="property-scene-layer-canvas-root"]'] },
  { path: "assets/Walk.anim3d.hasset", ready: '[data-testid="anim-preview-transport"]', within: ['[data-testid="anim-preview-transport"]', ":has(> [data-testid='anim-preview-transport'])"] },
] as const;

async function editorProjectFiles(): Promise<Map<string, Uint8Array>> {
  const files = await minimalProjectFiles();
  const add = async (path: string, type: string, payload: object, headerMeta?: Record<string, unknown>) => {
    const name = path.split("/").at(-1)!.split(".")[0]!;
    files.set(path, await encodeAssetDocument(
      { guid: `${name}-guid`, type, name, version: 1, payload: payload as Record<string, unknown> }, headerMeta ? { headerMeta } : undefined));
  };
  await add("assets/Memory.blackboard.hasset", "Blackboard", {
    name: "Memory", keys: ["home", "patrol", "alert"].map((name) => ({ name, type: { kind: "vec3" }, defaultValue: { x: 0, y: 0, z: 0 } })),
  });
  await add("assets/Story.timeline.hasset", "Timeline", { description: "" });
  const clip = {
    ...createDefaultTimelineClipAsset("Story-guid"),
    proxies: [{ id: "door", name: "Door", represents: "actor", classId: "Actor", tracks: [
      { id: "loc", target: { kind: "transform", property: "location" }, valueType: "vec3",
        keys: [{ id: "a", Time: 0, Value: { x: 0, y: 0, z: 0 }, Interpolation: "linear", ArriveTangent: 0, LeaveTangent: 0 }] },
    ] }],
  };
  await add("assets/Swing.timelineclip3d.hasset", "TimelineClip3D", clip, timelineClipAssetSummaries(clip as never, ""));
  await add("assets/Hero.sprite.hasset", "Sprite", createDefaultSpritePayload());
  await add("assets/Panel.scenelayer.hasset", "SceneLayer", { ...createDefaultSceneLayer(), name: "Panel" });
  await add("assets/Walk.anim3d.hasset", "AnimationGraph3D", createDefaultAnimGraph("Walk"));
  await add("assets/Soil.tileset.hasset", "Tileset", createDefaultTilesetPayload());
  await add("assets/Ground.tilemap.hasset", "Tilemap", { ...createDefaultTilemapPayload(), tilesets: [{ guid: "Soil-guid", firstGid: 1, tileCount: 1 }] });
  await add("assets/Mood.enum.hasset", "Enum", { kind: "enum", members: ["Calm", "Wary", "Angry"].map((name, value) => ({ id: `m-${value}`, name, value })) });
  await add("assets/World.globalparams.hasset", "GlobalParameterCollection", { parameters: [{ id: "uv", name: "UV Rect", type: "vec4", defaultValue: [0, 0, 1, 1] }] });
  return files;
}

/** Pairs of controls in `selector` that lie over each other, and controls past its sides. */
const faults = (page: Page, selector: string) => page.evaluate((selector) => {
  const root = [...document.querySelectorAll(selector)].find((element) => element.checkVisibility())!;
  const bounds = root.getBoundingClientRect();
  /** What a scroll area above the control leaves of its height. */
  const shown = (element: Element) => {
    const { left, right, top, bottom } = element.getBoundingClientRect();
    const box = { left, right, top, bottom };
    for (let parent = element.parentElement; parent && parent !== root.parentElement; parent = parent.parentElement) {
      if (getComputedStyle(parent).overflowY === "visible") continue;
      const clip = parent.getBoundingClientRect();
      box.top = Math.max(box.top, clip.top);
      box.bottom = Math.min(box.bottom, clip.bottom);
    }
    return box;
  };
  const controls = [...root.querySelectorAll('button, input:not([type="range"]), [role="combobox"], [role="treeitem"]')]
    // A select's hidden native field is a pixel wide.
    .filter((element) => element.checkVisibility() && element.getBoundingClientRect().width > 1)
    .map((element) => ({ element, name: element.getAttribute("data-testid") ?? element.getAttribute("aria-label") ?? element.textContent, box: shown(element) }));
  const found = controls.filter(({ box }) => box.right > bounds.right + 1 || box.left < bounds.left - 1).map(({ name }) => `${name} past the side`);
  for (const [index, a] of controls.entries()) {
    for (const b of controls.slice(index + 1)) {
      if (a.element.contains(b.element) || b.element.contains(a.element)) continue;
      const width = Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left);
      const height = Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top);
      if (width > 2 && height > 2) found.push(`${a.name} over ${b.name}`);
    }
  }
  return found;
}, selector);

/** Dock views that scroll as a whole, past the scroll area of the window in them. */
const scrollingDockViews = (page: Page) => page.evaluate(() => [...document.querySelectorAll(".dv-view")]
  .filter((view) => view.checkVisibility() && view.scrollHeight > view.clientHeight + 1)
  .map((view) => `${view.scrollHeight}px in ${view.clientHeight}px: ${view.textContent?.slice(0, 40)}`));

/** `openAssetFromBrowser` on a phone, where a menu lists the open documents. */
async function openOnPhone(page: Page, path: string): Promise<void> {
  await page.getByTestId("document-switcher").tap();
  await page.getByRole("menuitemradio", { name: /^Content Browser/ }).tap();
  await openAssetFromBrowser(page, path);
}

test.describe("Touch Target Size", { tag: IPAD_TEST_TAG }, () => {
  test.use({ hasTouch: true });

  // One size a test: each makes some seventy touch actions in a 3D Scene, and every action waits for frames to be drawn.
  for (const scale of [1, 1.5, 2]) test(`scales every control and row at ${scale}x, whose edges take the tap, and rows stay where they are drawn`, async ({ page }) => {
    test.setTimeout(180_000);
    await enableTouchLayout(page);
    await openTestProject(page);
    await openMainScene(page);
    const rows = page.locator('[data-testid^="tree-row-actor:"]');
    const first = '[data-testid^="tree-row-actor:"] >> nth=0';
    await rows.first().tap({ position: { x: 40, y: 10 } });
    await expect(page.locator('[data-slot="checkbox"]').first()).toBeVisible();
    const base = await heights(page);
    for (const [name, height] of Object.entries(base)) expect(height, name).not.toBeNull();
    expect(base).toMatchObject({ "Outliner row": 28, "Outliner row menu": 28, "viewport tool": 28, "Outliner search": 28, "Inspector number field": 28, "dock tab": 24, "Inspector checkbox": 16 });

    await setTouchTargetSize(page, scale);
    await rows.first().tap({ position: { x: 40, y: 10 } });
    const now = await heights(page);
    for (const [name, height] of Object.entries(base)) {
      expect(Math.abs(now[name]! - height! * scale), `${name} at ${scale}x: ${now[name]}`).toBeLessThanOrEqual(1);
    }

    await tapEdges(page, first,
      () => expect(rows.first()).toHaveAttribute("aria-selected", "true"),
      () => rows.nth(1).tap({ position: { x: 40, y: 10 } }));
    await tapEdges(page, '[data-testid="gizmo-tool-rotate"]',
      () => expect(page.getByTestId("gizmo-tool-rotate")).toHaveAttribute("aria-pressed", "true"),
      () => page.getByTestId("gizmo-tool-translate").tap());
    await tapEdges(page, '[data-testid="outliner-search"]',
      () => expect(page.getByTestId("outliner-search")).toBeFocused(),
      () => page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()));
    const scene = page.locator('[data-testid="document-tab"][data-document-kind="scene"]');
    await tapEdges(page, '[data-testid="document-tab"][data-document-kind="scene"]',
      () => expect(scene).toHaveAttribute("data-active", "true"),
      () => page.locator('[data-testid="document-tab"][data-document-kind="content-browser"]').tap());

    // The rename field opens on the last actor's row, scrolled into the list.
    const last = rows.last();
    await last.scrollIntoViewIfNeeded();
    const name = (await last.locator("[data-tree-label]").innerText()).trim();
    await last.click({ button: "right", position: { x: 40, y: 10 } });
    await page.getByRole("menuitem", { name: "Rename" }).tap();
    const field = page.getByRole("textbox", { name: `Rename ${name}` });
    await expect(field).toBeFocused();
    const [row, input, tree] = await Promise.all([last, field, page.getByTestId("outliner-tree")].map(async (locator) => (await locator.boundingBox())!));
    expect(input!.y).toBeGreaterThanOrEqual(row!.y - 0.5);
    expect(input!.y + input!.height).toBeLessThanOrEqual(row!.y + row!.height + 0.5);
    expect(row!.y + row!.height).toBeLessThanOrEqual(tree!.y + tree!.height + 0.5);
    await page.keyboard.press("Escape");
  });

  test("shows a layer's whole name at every size, its buttons under it where both do not fit", async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1194, height: 834 });
    await enableTouchLayout(page);
    await openMinimalTestProject(page, await editorProjectFiles());
    const name = page.locator('[data-testid="tilemap-layers"] .truncate').first();
    for (const scale of [1, 1.5, 2]) {
      await setTouchTargetSize(page, scale);
      await openAssetFromBrowser(page, "assets/Ground.tilemap.hasset");
      await expect(name).toBeVisible();
      await expect.poll(() => name.evaluate((element) => element.scrollWidth - element.clientWidth), { message: `hidden at ${scale}x` }).toBe(0);
      expect(await faults(page, '[data-testid="tilemap-layers"]')).toEqual([]);
    }
  });

  test("keeps a narrow Outliner's search wide enough to read at every size", async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1194, height: 834 });
    await enableTouchLayout(page);
    await openMinimalTestProject(page);
    await openMainScene(page);
    const panel = page.getByTestId("scene-outliner-panel"), search = page.getByTestId("outliner-search");
    for (const scale of [1, 1.5, 2]) {
      await setTouchTargetSize(page, scale);
      for (const width of [256, 200]) {
        await panel.evaluate((element, width) => { element.style.width = `${width}px`; }, width);
        // "Search actors" takes 84px beside the field's icon: all but its last letter shows.
        const message = `the search in ${width}px at ${scale}x`;
        await expect.poll(() => search.evaluate((element) => element.clientWidth), { message }).toBeGreaterThan(76);
        expect(await faults(page, '[data-testid="scene-outliner-panel"]'), message).toEqual([]);
      }
    }
  });

  test("leaves no editor's controls over each other or past their window at 2x", async ({ page }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 1194, height: 834 });
    await enableTouchLayout(page);
    await openMinimalTestProject(page, await editorProjectFiles());
    // The Tilemap toolbar's tile swatch shares its row with the name beside it, and stays square.
    await setTouchTargetSize(page, 1.5);
    await openAssetFromBrowser(page, "assets/Ground.tilemap.hasset");
    const swatch = page.getByTestId("tilemap-selected-tile");
    await expect.poll(async () => { const box = await swatch.boundingBox(); return box && [Math.round(box.width), Math.round(box.height)]; }).toEqual([48, 48]);

    await setTouchTargetSize(page, 2);
    await page.getByTestId("global-search").tap();
    const close = (await page.getByRole("button", { name: "Close", exact: true }).boundingBox())!;
    expect(close.y + close.height).toBeLessThanOrEqual((await page.getByTestId("global-search-query").boundingBox())!.y);
    await page.keyboard.press("Escape");
    for (const { path, ready, within } of EDITORS) {
      await openAssetFromBrowser(page, path);
      await expect(page.locator(ready).first(), path).toBeVisible({ timeout: 30_000 });
      for (const selector of within) await expect.poll(() => faults(page, selector), { message: `${path} ${selector}` }).toEqual([]);
      expect(await scrollingDockViews(page), path).toEqual([]);
      await page.locator('[data-testid="document-tab"][data-active="true"]').getByTestId("document-tab-close").tap();
    }
  });

  test("keeps a phone's rows apart and shows every axis's number", async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 393, height: 852 });
    await enableTouchLayout(page);
    await openMinimalTestProject(page, await editorProjectFiles());
    await openOnPhone(page, "assets/Mood.enum.hasset");
    await expect(page.getByLabel("Angry value")).toBeVisible();
    expect(await faults(page, '[data-testid="document-workspace-enum"]')).toEqual([]);

    await openOnPhone(page, "assets/Swing.timelineclip3d.hasset");
    await page.getByTestId("phone-window-switcher").filter({ visible: true }).tap();
    await page.getByRole("option", { name: "Timeline", exact: true }).tap();
    await expect(page.getByRole("textbox", { name: "Filter Tracks" })).toBeVisible();
    expect(await faults(page, '[data-testid="scene-timeline-keys"]')).toEqual([]);

    await openOnPhone(page, "assets/World.globalparams.hasset");
    const axes = page.getByTestId("global-parameter-list").locator('input[inputmode="text"]');
    await expect(axes).toHaveCount(4);
    // Its padding and border take 18px; two digits need about 16px more.
    for (const axis of await axes.all()) expect((await axis.boundingBox())!.width).toBeGreaterThanOrEqual(34);
    expect(await faults(page, '[data-testid="global-parameter-list"]')).toEqual([]);

    // At 2x every Tilemap tool is still on screen.
    await page.setViewportSize({ width: 1194, height: 834 });
    await setTouchTargetSize(page, 2);
    await page.setViewportSize({ width: 393, height: 852 });
    await openOnPhone(page, "assets/Ground.tilemap.hasset");
    await expect(page.getByTestId("tilemap-tool-picker")).toBeVisible();
    expect(await faults(page, '[data-testid="tilemap-paint-toolbar"]')).toEqual([]);
    // Nor do a list's buttons and grips take the room its numbers need.
    await openOnPhone(page, "assets/World.globalparams.hasset");
    await expect(axes).toHaveCount(4);
    for (const axis of await axes.all()) expect((await axis.boundingBox())!.width).toBeGreaterThanOrEqual(34);
    expect(await faults(page, '[data-testid="global-parameter-list"]')).toEqual([]);
  });

  test("wraps the New Project dialog's choices and enlarges the Homepage's sections at 2x", async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1194, height: 834 });
    await enableTouchLayout(page);
    await openTestProject(page);
    await setTouchTargetSize(page, 2);
    await page.goto("/?test=1");
    const section = page.locator(".homepage-navigation button").first();
    await expect.poll(async () => (await section.boundingBox())?.height).toBe(60);
    await page.getByTestId("create-project").tap();
    const icons = page.locator(".homepage-composer-icon-grid > *");
    await expect(icons.first()).toBeVisible();
    const grid = (await page.locator(".homepage-composer-icon-grid").boundingBox())!;
    for (const icon of await icons.all()) {
      const box = (await icon.boundingBox())!;
      expect(box.x + box.width).toBeLessThanOrEqual(grid.x + grid.width + 0.5);
    }
  });

  test("a list row's name and buttons stay in a narrow Inspector", async ({ page }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 1194, height: 834 });
    await enableTouchLayout(page);
    await openTestProject(page);
    /** The buttons and names under `root` that leave its sides or show less than their whole text. */
    const cut = (root: string) => page.getByTestId(root).evaluate((panel) => {
      const sides = panel.getBoundingClientRect();
      return [...panel.querySelectorAll("button, [data-testid^='tilemap-layer-'] span, h3 > span:first-child")].filter((element) => {
        const box = element.getBoundingClientRect();
        return box.left < sides.left - 0.5 || box.right > sides.right + 0.5 || (element.tagName === "SPAN" && element.scrollWidth > element.clientWidth);
      }).map((element) => element.getAttribute("aria-label") ?? element.textContent);
    });

    await setTouchTargetSize(page, 2);
    await createContentBrowserAsset(page, "Tilemap", "Overworld");
    await page.getByTestId("document-tab-select").filter({ hasText: "Overworld" }).tap();
    await page.getByTestId("tilemap-layers-duplicate").tap();
    await expect(page.locator('[data-testid^="tilemap-layer-visibility-"]')).toHaveCount(2);
    expect(await cut("tilemap-details")).toEqual([]);

    // The mouse still rests on Save All, whose tooltip covers the Content Browser tab.
    await page.mouse.move(600, 450);
    await createContentBrowserAsset(page, "SpriteAnimation", "Walk");
    await page.getByTestId("document-tab-select").filter({ hasText: "Walk" }).tap();
    await page.getByTestId("sprite-animation-collision-shapes-add").tap();
    await page.getByTestId("sprite-animation-collision-shapes-add-box").tap();
    await expect(page.getByTestId("sprite-animation-collision-shapes-row-0-delete")).toBeVisible();
    expect(await cut("sprite-animation-editor")).toEqual([]);
  });
});
