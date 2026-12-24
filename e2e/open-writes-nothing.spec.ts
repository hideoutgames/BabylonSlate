import { expect, test, type Page } from "@playwright/test";
import { createContentBrowserAsset, openAssetFromBrowser, openMainScene, openTestProject } from "./open-test-project";

/** Every file of the open project's OPFS folder, by path, as a SHA-256 of its bytes. */
async function projectFileHashes(page: Page): Promise<Record<string, string>> {
  return page.evaluate(async () => {
    type Dir = FileSystemDirectoryHandle & { entries(): AsyncIterable<[string, FileSystemHandle]> };
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify("opfs:TestProject")));
    const folder = `project-v2-${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
    const hashes: Record<string, string> = {};
    const walk = async (dir: Dir, prefix: string) => {
      for await (const [name, handle] of dir.entries()) {
        if (handle.kind === "directory") { await walk(handle as Dir, `${prefix}${name}/`); continue; }
        const bytes = await (await (handle as FileSystemFileHandle).getFile()).arrayBuffer();
        hashes[`${prefix}${name}`] = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (byte) => byte.toString(16).padStart(2, "0")).join("");
      }
    };
    await walk(await (await navigator.storage.getDirectory()).getDirectoryHandle(folder) as Dir, "");
    return hashes;
  });
}

/** Files whose bytes differ, but `layout.json`: per-person editor state (open tabs, cameras) that Source Control ignores. */
function changed(before: Record<string, string>, after: Record<string, string>): string[] {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((path) => path !== "layout.json" && before[path] !== after[path]).sort();
}

type TestHost = { __hapticTest: { readAssetChunk(path: string, chunk: string): Promise<Uint8Array | null> } };
const reverbChunk = (page: Page, path: string) =>
  page.evaluate((file) => (globalThis as unknown as TestHost).__hapticTest.readAssetChunk(file, "audioReverb").then((bytes) => bytes?.length ?? 0), path);

/**
 * Opening a document and leaving it unedited changes no file of the project and leaves nothing to save, for every
 * kind: a Scene's background audio reverb bake once wrote its derived chunk into the Scene file a moment after it
 * opened, so a project under Source Control showed the Scene modified and a later Pull raised a false conflict.
 */
test("opening a Scene, a Class, a Scene Layer, a Material and a Particle Graph without editing them writes nothing to the project", async ({ page }) => {
  test.setTimeout(150_000);
  await openTestProject(page);
  // The other kinds, made and saved through the Content Browser as a person would.
  for (const [type, name] of [["SceneLayer", "Hud"], ["Material", "Paint"], ["ParticleGraph", "Sparks"]] as const) {
    await createContentBrowserAsset(page, type, name);
  }
  // A new asset opens at once: closed here, each opens from its file below.
  await page.getByTestId("document-switcher").click();
  await page.getByRole("menuitem", { name: /^Close Open Tab/ }).click();
  await expect(page.getByTestId("document-tab").filter({ hasText: /Hud|Paint|Sparks/ })).toHaveCount(0);
  // What opening the project and making the assets wrote (layout, caches) has settled before the snapshot.
  await page.waitForTimeout(3_000);
  const before = await projectFileHashes(page);
  const pathOf = (pattern: RegExp) => {
    const path = Object.keys(before).find((entry) => entry.startsWith("assets/") && pattern.test(entry));
    expect(path, `${pattern} in ${Object.keys(before).join(", ")}`).toBeDefined();
    return path!;
  };
  const documents: Array<[string, string]> = [
    [pathOf(/\.class\.hasset$/), "document-workspace-graph"],
    [pathOf(/Hud\.scenelayer\.hasset$/), "document-workspace-scene-layer"],
    [pathOf(/Paint\.material\.hasset$/), "document-workspace-material"],
    [pathOf(/Sparks\.[a-z]+\.hasset$/), "document-workspace-particle-graph"],
  ];

  await openMainScene(page);
  for (const [path, workspace] of documents) {
    await openAssetFromBrowser(page, path);
    await expect(page.getByTestId(workspace)).toBeVisible({ timeout: 30_000 });
  }
  // Longer than the reverb bake's 1.5 s debounce and its bake.
  await page.waitForTimeout(6_000);
  await expect(page.getByTestId("save-all-dirty")).toHaveCount(0);
  expect(changed(before, await projectFileHashes(page))).toEqual([]);
});

/** A Scene saved without a reverb chunk, and a new one, get theirs at the first Save, which bakes every Scene. */
test("the first Save writes every Scene's reverb chunk, a new Scene's included", async ({ page }) => {
  test.setTimeout(120_000);
  await openTestProject(page);
  expect(await reverbChunk(page, "assets/main.scene.hasset")).toBe(0);
  // Making a Scene saves it with Save All.
  await createContentBrowserAsset(page, "Scene", "Second");
  const second = Object.keys(await projectFileHashes(page)).find((path) => /Second\.scene\.hasset$/.test(path))!;
  await expect.poll(() => reverbChunk(page, "assets/main.scene.hasset"), { timeout: 30_000 }).toBeGreaterThan(0);
  await expect.poll(() => reverbChunk(page, second), { timeout: 30_000 }).toBeGreaterThan(0);
});
