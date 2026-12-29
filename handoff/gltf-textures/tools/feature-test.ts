// run.mjs feature-test <out folder> [scene]   makes a Feature Test project, opens a scene, pictures it in the viewport and
// in Play (PREVIEW=1: in a Preview Build), and counts texture uploads by format and shader programs.
import fs from "node:fs";
import path from "node:path";
import { createFeatureTestProject, openFeatureTestScene, seedEngineSettings } from "../../../e2e/feature-test-project";
import { folder, launchPage } from "./launch";

const [target, scene = "world"] = process.argv.slice(2);
const out = folder(path.resolve(target!));
const { browser, page } = await launchPage({ width: 1280, height: 800 });
const errors: string[] = [];
page.on("pageerror", (error: Error) => errors.push(error.message.slice(0, 200)));
page.on("console", (message: any) => { if (/GL_INVALID|VALIDATE_STATUS|ERROR: 0:/.test(message.text())) errors.push(message.text().slice(0, 200)); });
await page.addInitScript(() => {
  const P = WebGL2RenderingContext.prototype as any, m: any = (globalThis as any).__gl = { up: {}, programs: 0, frag: 0, sources: new WeakMap() };
  const add = (f: number, w: number, h: number, level: number, kind: string) => { const k = "0x" + f.toString(16) + " " + kind; const e = m.up[k] ??= { textures: 0, texels: 0 }; if (level === 0) e.textures++; e.texels += w * h; };
  const wrap = (n: string, f: (a: any[]) => void) => { const o = P[n]; P[n] = function (...a: any[]) { try { f(a); } catch {} return o.apply(this, a); }; };
  wrap("texImage2D", (a) => { const src = a.length === 6 ? a[5] : null; if (a.length === 6 ? src : a[8]) add(a[2], src ? src.width : a[3], src ? src.height : a[4], a[1], "image"); });
  wrap("compressedTexImage2D", (a) => add(a[2], a[3], a[4], a[1], "block"));
  wrap("texSubImage2D", (a) => { if (a.length >= 9 && a[8]) add(0, a[4], a[5], a[1], "sub"); });
  wrap("compressedTexSubImage2D", (a) => add(a[6], a[4], a[5], a[1], "block"));
  wrap("generateMipmap", () => { m.mips = (m.mips ?? 0) + 1; });
  m.linked = []; wrap("linkProgram", (a) => { m.programs++; m.linked.push((a[0].__s ?? []).join("\n//----\n")); });
  wrap("attachShader", (a) => { (a[0].__s ??= []).push(m.sources.get(a[1])); });
  wrap("shaderSource", (a) => { const s = a[1] as string; m.sources.set(a[0], s); if (s.includes("gl_FragCoord") || s.includes("glFragColor") || s.includes("out vec4")) { m.frag += s.length; } });
});
const start = Date.now(), at = () => Math.round((Date.now() - start) / 1000);
/** Uploads and programs since the page opened; the program sources go to a file, to compare two versions' (compare-programs.py). */
const counts = async (name: string) => {
  const { linked, ...rest } = await page.evaluate(() => { const { sources, ...all } = (globalThis as any).__gl; void sources; return all; });
  fs.writeFileSync(`${out}/${scene}-${name}-programs.json`, JSON.stringify(linked));
  console.log("counts", name, JSON.stringify(rest));
};
try {
  await seedEngineSettings(page); await createFeatureTestProject(page, 400000); console.log("project", at());
  await openFeatureTestScene(page, scene as any, 500000); console.log("scene", at()); await page.waitForTimeout(8000);
  await page.getByTestId("viewport-canvas").screenshot({ path: `${out}/${scene}-viewport.png` }); await counts("viewport");
  if (process.env.PREVIEW) {
    await page.getByTestId("debug-menu").click(); await page.getByTestId("preview-build-toggle").click(); await page.getByTestId("play-preview").click(); await page.getByTestId("preview-build-overlay").waitFor({ timeout: 300000 });
    const frame = page.frameLocator('[data-testid="preview-build-iframe"]'); await frame.getByTestId("player-canvas").waitFor({ timeout: 300000 });
    await frame.locator('[data-testid="player-root"][data-scene-loading="false"]').waitFor({ timeout: 300000 }); await page.waitForTimeout(5000);
    await frame.getByTestId("player-canvas").screenshot({ path: `${out}/${scene}-preview.png` }); console.log("preview", at());
  } else {
    await page.getByTestId("play-preview").click(); await page.getByTestId("play-overlay").waitFor({ timeout: 120000 });
    await page.waitForFunction(() => document.querySelector('[data-testid="play-overlay"]')?.getAttribute("data-scene-loading") === "false", undefined, { timeout: 400000 });
    await page.waitForTimeout(3000); await page.getByTestId("play-overlay").screenshot({ path: `${out}/${scene}-play.png` }); console.log("play", at()); await counts("play");
  }
} catch (error) { console.log("ERROR", at(), String(error).slice(0, 600)); await page.screenshot({ path: `${out}/error.png` }).catch(() => {}); }
console.log("errors", JSON.stringify(errors)); await browser.close();
