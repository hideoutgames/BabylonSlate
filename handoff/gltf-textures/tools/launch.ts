import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";

/** Where pictures, fetched models and bundles go: ignored by git. */
export const WORK = path.resolve(process.env.HANDOFF_WORK ?? ".cache/handoff");
export const ORIGIN = process.env.ORIGIN ?? "http://localhost:5175";

/** A page on the machine's GPU with HAPTIC_RENDER_NATIVE_GPU=1 (the arguments of `perf-gpu`), else on the software renderer (in the browser at HANDOFF_CHROME, or Playwright's own). */
export async function launchPage(viewport: { width: number; height: number }) {
  const gpu = process.env.HAPTIC_RENDER_NATIVE_GPU === "1";
  const browser = await chromium.launch(gpu
    ? { channel: "chromium", args: [`--use-angle=${process.platform === "darwin" ? "metal" : "d3d11"}`, "--ignore-gpu-blocklist", "--enable-gpu-rasterization"] }
    : { executablePath: process.env.HANDOFF_CHROME, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  const page = await (await browser.newContext({ baseURL: ORIGIN, viewport })).newPage();
  const renderer = await page.evaluate(() => {
    const gl = document.createElement("canvas").getContext("webgl2");
    const info = gl?.getExtension("WEBGL_debug_renderer_info");
    return { renderer: gl && info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : null, astc: !!gl?.getExtension("WEBGL_compressed_texture_astc"), bptc: !!gl?.getExtension("EXT_texture_compression_bptc") };
  });
  // A backend the machine does not have falls back to SwiftShader without an error: read this line.
  console.log("GPU", JSON.stringify(renderer));
  return { browser, page };
}

export const folder = (name: string) => { fs.mkdirSync(name, { recursive: true }); return name; };
