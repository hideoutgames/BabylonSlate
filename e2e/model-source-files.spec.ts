import { expect, test, type Page } from "@playwright/test";
import { boxMesh, sceneGlb } from "../packages/assets/src/test-support/collision-glb";
import { openMinimalTestProject } from "./minimal-project";
import { openAssetFromBrowser } from "./open-test-project";

const FILE = "assets/Rock.glb";
const MODEL = "assets/Rock.hasset";

type TestHost = typeof globalThis & {
  __hapticTest: {
    touchAssetOnDisk(path: string, bytes: number[]): Promise<void>;
    runForegroundRescan(): Promise<void>;
    guidForPath(path: string): string | null;
    dirtyDocuments(): unknown[];
  };
};

/** What a modeling app exports: a box for each of its materials. */
const rock = (...materials: string[]) => sceneGlb(
  materials.map((name, material) => ({ name, material, mesh: boxMesh([50, 50, 50], [material * 100, 0, 0]) })),
  { materials: materials.map((name) => ({ name })) },
);

/** Another app saves the file, and the editor comes back to the front. */
async function saveOutside(page: Page, bytes: Uint8Array) {
  await page.evaluate(async ({ path, bytes }) => {
    const host = (globalThis as TestHost).__hapticTest;
    await host.touchAssetOnDisk(path, bytes);
    await host.runForegroundRescan();
  }, { path: FILE, bytes: [...bytes] });
}

const modelGuid = (page: Page) => page.evaluate((path) => (globalThis as TestHost).__hapticTest.guidForPath(path), MODEL);

test("a GLB that another app saves into the project becomes a Model, and its open tab follows every later version", async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await openMinimalTestProject(page);

  await saveOutside(page, rock("Stone"));
  const guid = await modelGuid(page);
  expect(guid).not.toBeNull();
  await openAssetFromBrowser(page, MODEL);
  const slots = page.getByTestId("model-editor");
  await expect(slots).toContainText("Stone", { timeout: 15_000 });

  // Nothing is asked and nothing is left to save: the file was the only one to change it.
  await saveOutside(page, rock("Stone", "Moss"));
  await expect(slots).toContainText("Moss");
  expect(await modelGuid(page)).toBe(guid);
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  expect(await page.evaluate(() => (globalThis as TestHost).__hapticTest.dirtyDocuments())).toEqual([]);

  // Edits that are not saved yet are never replaced without a question.
  await slots.getByRole("checkbox", { name: "Auto LOD" }).click();
  await saveOutside(page, rock("Stone", "Moss", "Snow"));
  await expect(page.getByTestId("external-change-dirty-disk")).toBeVisible();
  await expect(slots).not.toContainText("Snow");
  await page.getByTestId("external-change-reload-from-disk").click();
  await expect(slots).toContainText("Snow");
  expect(errors).toEqual([]);
});
