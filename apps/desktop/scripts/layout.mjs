import { access, cp, readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { slimDocsSite } from "../../../scripts/docs-site-slim.mjs";

const markerNames = new Set([".nojekyll", ".keep", ".gitkeep"]);

/**
 * Copies the built editor into a desktop app's `renderer/`, refusing dotfiles, symlinks and credential-shaped files.
 * Packaging requires the distribution build's `build-manifest.json`; the development launcher (`dev.mjs`) passes
 * `{ requireManifest: false }`, since only a distribution build writes it.
 */
export async function stageRenderer(source, destination, { requireManifest = true } = {}) {
  const skippedMarkers = new Set();
  async function inspect(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isFile() && markerNames.has(entry.name)) {
        skippedMarkers.add(path);
        continue;
      }
      if (entry.isSymbolicLink() || /^(?:\.|node_modules$)/.test(entry.name) || /\.(?:p8|p12|pem|key|mobileprovision|ipa|xcarchive|keychain-db|log|map)$/i.test(entry.name)) {
        const projectPath = relative(source, path).replaceAll("\\", "/");
        throw new Error(`Forbidden private file or symlink in renderer output: ${projectPath}`);
      }
      if (entry.isDirectory()) await inspect(path);
    }
  }
  await inspect(source);
  const required = ["index.html", "player/index.html", ...(requireManifest ? ["build-manifest.json"] : []), "engine-plugins", "assets"];
  for (const path of required) await access(join(source, path));
  await cp(source, destination, { recursive: true, errorOnExist: true, force: false, filter: candidate => !skippedMarkers.has(candidate) });
  // The app's Documentation tab loads only the documentation's home page and page chunks (scripts/docs-site-slim.mjs).
  await slimDocsSite(join(destination, "docs"));
}

/** `app://babylonslate/` serves the renderer root, so the editor must be built with `VITE_BASE_PATH=/`; any other base 404s every asset. */
export async function assertRootBase(rendererDir) {
  if (!/<script\b[^>]*\bsrc="\/assets\//.test(await readFile(join(rendererDir, "index.html"), "utf8"))) throw new Error("Renderer must be built with VITE_BASE_PATH=/");
}
