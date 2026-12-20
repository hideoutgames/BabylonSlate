import { expect, test, type Page } from "@playwright/test";
import { openMainScene, openTestProject } from "./open-test-project";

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

/**
 * Opening a Scene and leaving it unedited changes no file of the project and leaves nothing to save: a Scene's
 * background audio reverb bake once wrote its derived chunk into the Scene file a moment after it opened, so a
 * project under Source Control showed the Scene modified and a later Pull raised a false conflict.
 */
test("opening a Scene without editing it writes nothing to the project", async ({ page }) => {
  test.setTimeout(120_000);
  await openTestProject(page);
  // What opening the project itself writes (layout, caches) has settled before the snapshot.
  await page.waitForTimeout(3_000);
  const before = await projectFileHashes(page);
  expect(Object.keys(before)).toContain("assets/main.scene.hasset");

  await openMainScene(page);
  // Longer than the reverb bake's 1.5 s debounce and its bake.
  await page.waitForTimeout(6_000);
  await expect(page.getByTestId("save-all-dirty")).toHaveCount(0);
  expect(changed(before, await projectFileHashes(page))).toEqual([]);
});
