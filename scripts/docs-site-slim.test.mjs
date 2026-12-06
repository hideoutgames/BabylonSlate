import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { slimDocsSite, slimDrops } from "./docs-site-slim.mjs";

test("the slim site keeps the shell, the not-found page, page chunks and shared assets", () => {
  for (const kept of [
    "index.html",
    "404.html",
    "assets/index.md.Ab1-_2.lean.js",
    "assets/index.md.Ab1-_2.js",
    "assets/scripting_class_branch.md.Cd3.js",
    "assets/chunks/@localSearchIndexroot.Ef4.js",
    "assets/chunks/metadata.12ab.js",
    "assets/style.Gh5.css",
    "branding/HapticWordmark-DarkMode.png",
  ]) assert.equal(slimDrops(kept), false, kept);
  for (const dropped of [
    "start/index.html",
    "scripting/class/branch.html",
    "editor/404.html",
    "assets/scripting_class_branch.md.Cd3.lean.js",
    "assets/start_index.md.Ij6.lean.js",
    "sitemap.xml",
  ]) assert.equal(slimDrops(dropped), true, dropped);
});

test("slimDocsSite removes what the tab never loads, and changes nothing the second time", async () => {
  const site = await mkdtemp(join(tmpdir(), "docs-slim-"));
  try {
    const files = {
      "index.html": "home",
      "404.html": "missing",
      "sitemap.xml": "<urlset/>",
      "scripting/class/branch.html": "branch page",
      "assets/index.md.A1.lean.js": "home chunk",
      "assets/scripting_class_branch.md.B2.lean.js": "lean",
      "assets/scripting_class_branch.md.B2.js": "page",
    };
    for (const [path, text] of Object.entries(files)) {
      await mkdir(join(site, path, ".."), { recursive: true });
      await writeFile(join(site, path), text);
    }
    const removed = await slimDocsSite(site);
    assert.deepEqual(removed, { files: 3, bytes: "<urlset/>".length + "branch page".length + "lean".length });
    const left = (await readdir(site, { recursive: true, withFileTypes: true }))
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name).slice(site.length + 1).replaceAll("\\", "/"))
      .sort();
    assert.deepEqual(left, ["404.html", "assets/index.md.A1.lean.js", "assets/scripting_class_branch.md.B2.js", "index.html"]);
    assert.deepEqual(await slimDocsSite(site), { files: 0, bytes: 0 });
  } finally {
    await rm(site, { recursive: true, force: true });
  }
});

test("slimDocsSite refuses a folder that is not a built site", async () => {
  const empty = await mkdtemp(join(tmpdir(), "docs-slim-"));
  try {
    await assert.rejects(slimDocsSite(empty));
  } finally {
    await rm(empty, { recursive: true, force: true });
  }
});
