// Builds one sheet per view: the same part of the before and the after picture side by side, with plain text labels
// and each picture's measured ratios under it. A sheet only arranges the captures; nothing is drawn.
//
//   node sheets.mjs <pictures folder> <sheets folder> <theme folder> <before label> <after label>
/* global document */
import { createRequire } from "node:module";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = (() => {
  try {
    return require("playwright");
  } catch {
    return require("@playwright/test");
  }
})();

const [picturesFolder, sheetsFolder, theme, beforeLabel, afterLabel] = process.argv.slice(2);
if (!afterLabel) throw new Error("Usage: node sheets.mjs <pictures folder> <sheets folder> <theme folder> <before label> <after label>");

const SCALE = 2;
const read = async (side) => JSON.parse(await readFile(path.join(picturesFolder, side, theme, "measures.json"), "utf8"));
const before = await read("before");
const after = await read("after");
const escape = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;");

await mkdir(sheetsFolder, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });
for (const view of before.views) {
  const other = after.views.find((entry) => entry.name === view.name);
  const { x, y, width, height } = view.crop;
  const column = (side, label, entry) => `
    <section>
      <h2>${escape(label)}</h2>
      <div class="crop"><img src="${pathToFileURL(path.resolve(picturesFolder, side, theme, `${view.name}.png`))}" alt=""></div>
      ${entry.pairs.map((pair) => `<p>${escape(pair.label)}: <b>${pair.ratio.toFixed(2)}</b> (${pair.mark} on ${pair.surface}, minimum ${pair.minimum}, ${pair.ratio >= pair.minimum ? "met" : "not met"})</p>`).join("\n      ")}
    </section>`;
  const html = `<!doctype html>
<meta charset="utf-8">
<style>
  body { margin: 0; padding: 24px; width: max-content; background: #ffffff; color: #111111; font: 22px/1.4 sans-serif; }
  h1 { margin: 0 0 4px; font-size: 30px; }
  h2 { margin: 0 0 8px; font-size: 24px; }
  p { margin: 6px 0 0; max-width: ${width * SCALE}px; }
  .note { margin: 0 0 18px; color: #444444; }
  main { display: flex; gap: 24px; }
  .crop { position: relative; overflow: hidden; width: ${width * SCALE}px; height: ${height * SCALE}px; outline: 1px solid #888888; }
  .crop img { position: absolute; left: ${-x * SCALE}px; top: ${-y * SCALE}px; }
</style>
<h1>${escape(view.title)}, ${theme === "haptic-white" ? "Haptic White" : "Haptic Dark"}</h1>
<p class="note">The same part of two captures of the running editor (1280 by 720, device scale 2), shown pixel for pixel. Ratios are read from each picture.</p>
<main>${column("before", beforeLabel, view)}${column("after", afterLabel, other)}</main>
`;
  const file = path.join(sheetsFolder, `${view.name}.html`);
  await writeFile(file, html);
  await page.goto(pathToFileURL(path.resolve(file)).href);
  await page.waitForFunction(() => [...document.images].every((image) => image.complete && image.naturalWidth > 0));
  const size = await page.evaluate(() => ({ width: Math.ceil(document.body.getBoundingClientRect().width), height: Math.ceil(document.body.getBoundingClientRect().height) }));
  await page.setViewportSize(size);
  await page.screenshot({ path: path.join(sheetsFolder, `${view.name}.png`) });
  await rm(file);
  console.log(`${view.name}: ${size.width} by ${size.height}`);
}
await browser.close();
