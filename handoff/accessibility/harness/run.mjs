// node handoff/accessibility/harness/run.mjs contrast|audit|open   (from the repository root, with `pnpm dev` running)
// contrast: prints every token pair under its minimum. audit: audits the Homepage. open: a headed browser with
// `await __aud()` ready in its devtools console on every page you open by hand (it audits the topmost dialog or menu, else the page).
// audit and open need tools.js beside this file: see README.md.
import { readFileSync } from "node:fs";
import { chromium } from "@playwright/test";
const [mode = "contrast"] = process.argv.slice(2);
const url = process.env.EDITOR_URL ?? "http://localhost:5173/?test=1";
const file = (name) => readFileSync(new URL(name, import.meta.url), "utf8");
const browser = await chromium.launch({ headless: mode !== "open" });
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
if (mode !== "contrast") await page.addInitScript({ content: `${file("tools.js")}\n${file("audit-page.js")}` });
await page.goto(url);
await page.waitForTimeout(6000);
if (mode === "contrast") {
  await page.addScriptTag({ content: file("contrast-page.js") });
  const { rows } = await page.evaluate(() => window.__contrast());
  const low = rows.filter(([, , , , ratio, minimum]) => ratio < minimum);
  for (const [theme, kind, label, surface, ratio, minimum] of low) console.log(`${theme} | ${kind} | ${label} on ${surface} | ${ratio} (needs ${minimum})`);
  console.log(`${low.length} of ${rows.length} pairs under their minimum`);
} else if (mode === "audit") console.log((await page.evaluate(() => window.__aud())).join("\n") || "nothing found");
else await new Promise((resolve) => browser.on("disconnected", resolve));
await browser.close();
