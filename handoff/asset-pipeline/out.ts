import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import type { Page } from "@playwright/test";

/** Where a script leaves its pictures and numbers: `test-results/handoff/<name>`, which git ignores. */
export function outputFolder(name: string): string {
  const folder = resolve("test-results/handoff", name);
  mkdirSync(folder, { recursive: true });
  return folder;
}

/** The development server has no build identity, which the repository's own helpers ask for. */
export const answerIdentity = (page: Page) =>
  page.route("**/__test_identity", (route) => route.fulfill({ status: 200, contentType: "text/html", body: "<html></html>" }));

/** What draws the page: a software renderer names SwiftShader here. */
export const renderer = (page: Page) => page.evaluate(() => {
  const gl = document.createElement("canvas").getContext("webgl2")!, info = gl.getExtension("WEBGL_debug_renderer_info");
  return String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
});
