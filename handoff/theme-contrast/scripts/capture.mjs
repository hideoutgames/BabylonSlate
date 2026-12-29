// Captures the nine contrast views of the running editor in one theme, at 1280 by 720 with a device scale of 2,
// and measures each view's pairs from the picture's own pixels.
//
//   node capture.mjs <editor address> <output folder> <theme id>
//
// The editor must run in test mode (the dev server does). Each run makes its own project in a fresh browser profile.
/* global document, getComputedStyle */
import { createRequire } from "node:module";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { contrast, decodePng, luminance } from "./png.mjs";

const require = createRequire(import.meta.url);
const { chromium } = (() => {
  try {
    return require("playwright");
  } catch {
    return require("@playwright/test");
  }
})();

const [address, outputFolder, themeId] = process.argv.slice(2);
if (!address || !outputFolder || !themeId) throw new Error("Usage: node capture.mjs <editor address> <output folder> <theme id>");

const SCALE = 2;
const VIEWPORT = { width: 1280, height: 720 };
const MISMATCHED_GRAPH = {
  nodes: [
    { id: "tick", type: "flow.event.tick", position: { x: 40, y: 80 }, data: {} },
    { id: "branch", type: "flow.branch", position: { x: 320, y: 80 }, data: {} },
    { id: "check", type: "debug.assertEqual", position: { x: 320, y: 280 }, data: {} },
  ],
  edges: [
    { id: "e1", source: "tick", target: "branch", sourceHandle: "execOut", targetHandle: "execIn" },
    { id: "e2", source: "tick", target: "branch", sourceHandle: "deltaSeconds", targetHandle: "condition" },
    { id: "e3", source: "branch", target: "check", sourceHandle: "true", targetHandle: "execIn" },
  ],
};

await mkdir(outputFolder, { recursive: true });
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: SCALE });
const page = await context.newPage();
page.on("pageerror", (error) => console.log(`page error: ${error.message.slice(0, 160)}`));
await page.addInitScript((id) => {
  try {
    const stored = JSON.parse(localStorage.getItem("haptic:engine-settings") ?? "{}");
    localStorage.setItem("haptic:engine-settings", JSON.stringify({ ...stored, editorTheme: id }));
  } catch {
    // A frame without storage keeps its defaults.
  }
}, themeId);

const results = [];

/** A CSS colour as `#rrggbb`, resolved by the page. */
const hexOf = (locator, property = "color") =>
  locator.evaluate((element, name) => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const context2d = canvas.getContext("2d");
    context2d.fillStyle = getComputedStyle(element)[name];
    context2d.fillRect(0, 0, 1, 1);
    const [r, g, b] = context2d.getImageData(0, 0, 1, 1).data;
    return `#${[r, g, b].map((value) => value.toString(16).padStart(2, "0")).join("")}`;
  }, property);

const box = async (locator) => {
  const rect = await locator.boundingBox();
  if (!rect) throw new Error("The element is not on screen.");
  return { ...rect, right: rect.x + rect.width, bottom: rect.y + rect.height, midX: rect.x + rect.width / 2, midY: rect.y + rect.height / 2 };
};

/** Rests the pointer where nothing reacts to it, so no hover state is pictured. */
const restPointer = () => page.mouse.move(640, 713);

/**
 * Takes the picture and reads each pair from it. A pair names its surface by a point (`on`) and its mark by a point
 * (`mark`), by the strongest pixel along a short line that crosses it (`scan`), by a region's most frequent or
 * darkest pixel (`mode`, `darkest`), or by a colour the page reports (`css`, for text).
 */
async function picture(name, title, crop, pairs) {
  await restPointer();
  // Thumbnails still being drawn and colours still in transition would differ from run to run.
  await page.waitForTimeout(600);
  await page.waitForFunction(() => globalThis.__hapticTest?.thumbnailsBusy() !== true, null, { timeout: 120_000 });
  await page.waitForTimeout(600);
  const colours = new Map();
  for (const pair of pairs) if (pair.css) colours.set(pair, await pair.css());
  const file = path.join(outputFolder, `${name}.png`);
  const buffer = await page.screenshot({ path: file, animations: "disabled" });
  const png = decodePng(buffer);
  const at = (point) => png.at(Math.floor(point.x * SCALE), Math.floor(point.y * SCALE));
  const region = (area) => {
    const colours = [];
    for (let y = Math.floor(area.y * SCALE); y < Math.floor((area.y + area.height) * SCALE); y += 1) {
      for (let x = Math.floor(area.x * SCALE); x < Math.floor((area.x + area.width) * SCALE); x += 1) colours.push(png.at(x, y));
    }
    return colours;
  };
  const measured = pairs.map((pair) => {
    const surface = pair.onColour ?? at(pair.on);
    let mark;
    if (pair.css) mark = colours.get(pair);
    else if (pair.mark) mark = at(pair.mark);
    else if (pair.scan) {
      const steps = Math.ceil(Math.hypot(pair.scan.to.x - pair.scan.from.x, pair.scan.to.y - pair.scan.from.y) * SCALE);
      const line = Array.from({ length: steps + 1 }, (_, step) => at({
        x: pair.scan.from.x + ((pair.scan.to.x - pair.scan.from.x) * step) / steps,
        y: pair.scan.from.y + ((pair.scan.to.y - pair.scan.from.y) * step) / steps,
      }));
      mark = line.reduce((best, colour) => (contrast(colour, surface) > contrast(best, surface) ? colour : best));
    } else if (pair.mode) {
      const counts = new Map();
      for (const colour of region(pair.mode)) if (colour !== surface) counts.set(colour, (counts.get(colour) ?? 0) + 1);
      mark = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? surface;
    } else if (pair.darkest) {
      mark = region(pair.darkest).reduce((best, colour) => (luminance(colour) < luminance(best) ? colour : best));
    }
    return { label: pair.label, minimum: pair.minimum, mark, surface, ratio: Number(contrast(mark, surface).toFixed(2)) };
  });
  results.push({ name, title, crop, pairs: measured });
  console.log(`${name}: ${measured.map((pair) => `${pair.label} ${pair.mark} on ${pair.surface} ${pair.ratio}`).join("; ")}`);
}

// Open the editor on a new project.
await page.goto(`${address}/?test=1`);
await page.getByTestId("homepage").waitFor({ timeout: 180_000 });
await page.getByTestId("create-project").click();
await page.getByTestId("create-project-empty").click();
await page.getByTestId("create-project-name").fill("TestProject");
await page.getByTestId("create-project-submit").click();
await page.getByTestId("editor-chrome-bar").waitFor({ timeout: 180_000 });
await page.locator(".haptic-loading").waitFor({ state: "detached", timeout: 180_000 });
await page.evaluate(() => document.fonts.ready);
await page.getByTestId("content-item-assets/Mannequin.class.hasset").waitFor();
await page.waitForTimeout(1500);
const applied = await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme);
console.log(`theme ${themeId}, color scheme ${applied}`);

// 1. A focused button: Import, an outline button on the frame, reached with Tab.
{
  await page.getByTestId("content-browser-new-asset").focus();
  await page.keyboard.press("Tab");
  const button = page.getByTestId("content-browser-import");
  // Keyboard focus opens the button's tooltip, whose shadow falls on the button: Escape closes it and keeps the focus.
  await page.waitForTimeout(900);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  if (!(await button.evaluate((element) => element.matches(":focus-visible")))) throw new Error("Import is not focused.");
  const r = await box(button);
  const scan = { from: { x: r.x - 0.75, y: r.midY }, to: { x: r.x + 1.5, y: r.midY } };
  await picture("focused-button", "A focused button", { x: 0, y: 34, width: 400, height: 200 }, [
    { label: "Focus line on the frame", scan, on: { x: r.x - 5, y: r.midY }, minimum: 3 },
    { label: "Focus line on the button's fill", scan, on: { x: r.x + 3.5, y: r.midY }, minimum: 3 },
  ]);
}

// 2. A focused text field: the Content Browser's search field.
{
  const input = page.getByTestId("content-browser-search");
  await input.click();
  const field = page.locator(":focus");
  const r = await box(field);
  const scan = { from: { x: r.x + r.width * 0.6, y: r.y - 0.75 }, to: { x: r.x + r.width * 0.6, y: r.y + 1.5 } };
  await picture("focused-field", "A focused text field", { x: 110, y: 34, width: 400, height: 200 }, [
    { label: "Focus line on the frame", scan, on: { x: r.x + r.width * 0.6, y: r.bottom + 4.5 }, minimum: 3 },
    { label: "Focus line on the field's fill", scan, on: { x: r.x + r.width * 0.6, y: r.y + 5 }, minimum: 3 },
  ]);
}

// 3. A tree row with keyboard focus: the folder tree, one row above the clicked one. The arrow key selects the row too.
{
  await page.getByTestId("tree-row-assets/Input").click();
  await page.keyboard.press("ArrowUp");
  const tree = page.getByTestId("content-browser-folder-tree");
  const activeId = await tree.evaluate((element) => (element.matches('[role="tree"]') ? element : element.querySelector('[role="tree"]')).getAttribute("aria-activedescendant"));
  const row = page.locator(`[id="${activeId}"]`);
  const r = await box(row);
  const selected = (await row.getAttribute("aria-selected")) === "true";
  const scan = { from: { x: r.x - 0.75, y: r.midY }, to: { x: r.x + 1.5, y: r.midY } };
  await picture("tree-row-focus", "A tree row with keyboard focus", { x: 0, y: 96, width: 400, height: 200 }, [
    { label: "Focus line on the panel", scan, on: { x: r.x - 3, y: r.midY }, minimum: 3 },
    { label: selected ? "Focus line on the selected row's fill" : "Focus line on the row", scan, on: { x: r.x + 4, y: r.midY }, minimum: 3 },
  ]);
}

// 4. A selected tile in the Content Browser.
{
  await page.getByTestId("content-item-assets/Mannequin.class.hasset").click();
  const tile = page.locator(".content-tile-selected").first();
  const r = await box(tile);
  const scan = { from: { x: r.midX, y: r.y - 2.75 }, to: { x: r.midX, y: r.y - 0.25 } };
  await picture("selected-tile", "A selected tile in the Content Browser", { x: 560, y: 100, width: 400, height: 240 }, [
    { label: "Selection line on the panel", scan, on: { x: r.midX, y: r.y - 7 }, minimum: 3 },
    { label: "Selection line on the tile's fill", scan, on: { x: r.midX, y: r.y + 6 }, minimum: 3 },
  ]);
}

// 5. Selected text in a field: the search field's text, all selected.
{
  const input = page.getByTestId("content-browser-search");
  await input.click();
  await page.keyboard.type("main");
  await page.getByTestId("content-item-assets/Mannequin.class.hasset").waitFor({ state: "detached" });
  await page.keyboard.press("ControlOrMeta+a");
  const field = page.locator(":focus");
  const r = await box(field);
  const text = await field.evaluate((element) => {
    const style = getComputedStyle(element);
    const canvas = document.createElement("canvas").getContext("2d");
    canvas.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    return { left: parseFloat(style.paddingLeft) + parseFloat(style.borderLeftWidth), width: canvas.measureText(element.value).width };
  });
  const area = { x: r.x + text.left + 1, y: r.y + 3, width: text.width - 2, height: r.height - 6 };
  const fill = { x: r.x + text.left + text.width + 40, y: r.midY };
  await picture("selected-text", "Selected text in a field", { x: 110, y: 34, width: 400, height: 200 }, [
    { label: "Text selection on the field's fill", mode: area, on: fill, minimum: 3 },
  ]);
  // The text on the selection is read against the selection, which the first pair found: the glyph pixel furthest from it.
  const selection = results.at(-1).pairs[0].mark;
  const png = decodePng(await page.screenshot({ animations: "disabled" }));
  let glyph = selection;
  for (let y = Math.floor(area.y * SCALE); y < Math.floor((area.y + area.height) * SCALE); y += 1) {
    for (let x = Math.floor(area.x * SCALE); x < Math.floor((area.x + area.width) * SCALE); x += 1) {
      if (contrast(png.at(x, y), selection) > contrast(glyph, selection)) glyph = png.at(x, y);
    }
  }
  results.at(-1).pairs.push({ label: "Selected text on the selection", minimum: 4.5, mark: glyph, surface: selection, ratio: Number(contrast(glyph, selection).toFixed(2)) });
  await input.fill("");
}

// 6. A field with a validation error: New Asset, Class, with a name the folder already has.
{
  await page.getByTestId("content-browser-new-asset").click();
  await page.getByTestId("search-item-Class").click();
  const name = page.getByTestId("new-asset-name");
  await name.fill("Mannequin");
  const error = page.getByTestId("new-asset-name-taken");
  await error.waitFor();
  const e = await box(error);
  const n = await box(name);
  await picture("field-validation-error", "A field with a validation error", { x: Math.max(0, Math.round(n.x) - 20), y: Math.max(0, Math.round(n.y) - 60), width: 400, height: 160 }, [
    { label: "Error text on the dialog", css: () => hexOf(error), on: { x: e.x + e.width * 0.75, y: e.bottom + 3 }, minimum: 4.5 },
    { label: "Field text on the invalid field's fill", css: () => hexOf(name), on: { x: n.x + n.width * 0.75, y: n.midY }, minimum: 4.5 },
    { label: "Invalid field's line on the dialog", scan: { from: { x: n.x + n.width * 0.75, y: n.bottom - 1.5 }, to: { x: n.x + n.width * 0.75, y: n.bottom + 0.5 } }, on: { x: n.x + n.width * 0.75, y: n.bottom + 6 }, minimum: 3 },
  ]);
  await page.keyboard.press("Escape");
  await page.getByTestId("content-browser-new-asset-dialog").waitFor({ state: "detached" });
}

// 7. A selected row in the Outliner: the main Scene, with its Camera selected.
{
  await page.getByTestId("content-item-assets/main.scene.hasset").dblclick();
  await page.getByTestId("viewport-canvas").waitFor({ timeout: 120_000 });
  await page.getByTestId("tree-row-actor:actor-camera").waitFor({ timeout: 120_000 });
  await page.waitForFunction(() => globalThis.__hapticTest?.thumbnailsBusy() === false, null, { timeout: 120_000 });
  await page.waitForTimeout(4000);
  const row = page.getByTestId("tree-row-actor:actor-camera");
  await row.click({ position: { x: 90, y: 14 } });
  await page.waitForTimeout(2500);
  const r = await box(row);
  const tool = page.locator('[data-testid="viewport-tool-rail"] button[aria-pressed="true"]').first();
  const t = await box(tool);
  await picture("outliner-selected-row", "A selected row in the Outliner", { x: 0, y: 60, width: 400, height: 240 }, [
    { label: "Selected row's fill on the panel", mark: { x: r.x + 4, y: r.midY }, on: { x: r.x - 3, y: r.midY }, minimum: 3 },
    { label: "Row text on the selected row", css: () => hexOf(row), on: { x: r.x + 4, y: r.midY }, minimum: 4.5 },
    { label: "Chosen tool's icon on its chip", css: () => hexOf(tool), on: { x: t.x + 6, y: t.y + 6 }, minimum: 3 },
  ]);
}

// 8. A warning and an error line in the Output Log: two unreadable files, which the editor reports when it scans the project.
{
  await page.evaluate(async () => {
    const hooks = globalThis.__hapticTest;
    await hooks.touchAssetOnDisk("assets/Broken.material.hasset", []);
    await hooks.touchAssetOnDisk("assets/Low Memory Warning.material.hasset", []);
    await hooks.runForegroundRescan();
  });
  await page.locator(".dv-tab", { hasText: "Output Log" }).first().click();
  const lines = page.getByTestId("output-log-line");
  await lines.nth(1).waitFor();
  const errorLine = page.locator('[data-testid="output-log-line"][data-severity="error"]').first();
  const warningLine = page.locator('[data-testid="output-log-line"][data-severity="warning"]').first();
  const e = await box(errorLine);
  const w = await box(warningLine);
  await picture("output-log", "A warning and an error line in the Output Log", { x: 266, y: 536, width: 560, height: 120 }, [
    { label: "Error text on its row", css: () => hexOf(errorLine), on: { x: e.x + 3, y: e.midY }, minimum: 4.5 },
    { label: "Warning text on its row", css: () => hexOf(warningLine), on: { x: w.x + 3, y: w.midY }, minimum: 4.5 },
  ]);
}

// 9. Compiler Results with an error: a Float wired into a Bool pin, and two warnings.
{
  await page.evaluate(async (graph) => { await globalThis.__hapticTest.setMainGraphContent(graph); }, MISMATCHED_GRAPH);
  await page.locator('[data-testid="document-tab"][data-document-kind="content-browser"]').click();
  await page.getByTestId("content-item-assets/Mannequin.class.hasset").dblclick();
  const compile = page.getByTestId("compile-graph").filter({ visible: true });
  await compile.waitFor({ timeout: 60_000 });
  await page.waitForFunction(() => {
    const button = [...document.querySelectorAll('[data-testid="compile-graph"]')].find((element) => element.checkVisibility());
    return button && !button.disabled;
  }, null, { timeout: 60_000 });
  await compile.click();
  await page.getByTestId("compiler-result-row").first().waitFor({ timeout: 60_000 });
  await page.waitForTimeout(2500);
  const panel = page.getByTestId("compiler-results").filter({ visible: true }).first();
  const errorCount = panel.getByText("1 Error", { exact: true }).first();
  const warningCount = panel.getByText("2 Warnings", { exact: true }).first();
  const statusError = page.locator(".editor-status-errors").first();
  const badge = page.locator('.react-flow [data-slot="badge"]').first();
  const ec = await box(errorCount);
  const wc = await box(warningCount);
  const se = await box(statusError);
  const b = await box(badge);
  await picture("compiler-results", "Compiler Results with an error", { x: 120, y: 236, width: 880, height: 484 }, [
    { label: "Error count on the panel", css: () => hexOf(errorCount), on: { x: ec.x - 6, y: ec.midY }, minimum: 4.5 },
    { label: "Warning count on the panel", css: () => hexOf(warningCount), on: { x: wc.right + 4, y: wc.midY }, minimum: 4.5 },
    { label: "Error count on the frame (status bar)", css: () => hexOf(statusError), on: { x: se.right + 8, y: se.midY }, minimum: 4.5 },
    { label: "Node error count on its badge", css: () => hexOf(badge), on: { x: b.x + 2.5, y: b.midY }, minimum: 4.5 },
  ]);
}

await writeFile(path.join(outputFolder, "measures.json"), `${JSON.stringify({ theme: themeId, views: results }, null, 2)}\n`);
await browser.close();
