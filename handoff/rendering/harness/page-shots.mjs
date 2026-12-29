// Scratch: loads one of the page modules here in a dev server and saves the pictures it returns. See the README.
// node page-shots.mjs <pool|tangents> <output folder> '<json jobs>'
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
const { chromium } = createRequire(join(process.cwd(), "package.json"))("@playwright/test");
const [kind, out, jobs] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
// The software renderer unless the machine's GPU is asked for, as in the repository's specs.
const native = process.env.HAPTIC_RENDER_NATIVE_GPU === "1";
const browser = await chromium.launch({ headless: !native, args: native ? [] : ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const page = await browser.newPage();
page.on("pageerror", (error) => console.log("page error", error.message.slice(0, 300)));
await page.goto("http://localhost:5199/?triplanarProof");
await page.waitForTimeout(6000);
await page.evaluate((path) => import(path), `/src/testing/zz-${kind}.ts`);
for (const [name, ...args] of JSON.parse(jobs)) {
  if (kind === "tangents") args[0] = readFileSync(resolve(args[0])).toString("base64");
  const { url, ...rest } = await page.evaluate(([kind, args]) => window[kind === "pool" ? "pool" : "khr"](...args), [kind, args]);
  writeFileSync(join(out, `${name}.png`), Buffer.from(url.split(",")[1], "base64"));
  console.log(name, JSON.stringify(rest));
}
await browser.close();
