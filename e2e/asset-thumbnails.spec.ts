import { expect, test, type Locator, type Page } from "@playwright/test";
import { createMeshComponent, PROJECT_FILE } from "../packages/core/src/index.ts";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultMigrationRegistry, MATERIAL_PAYLOAD_VERSION } from "../packages/assets/src/migration";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { createDefaultMaterialDocument } from "../packages/shader-graph/src/document";
import { openMinimalTestProject } from "./minimal-project";
import { openContentBrowser, openListedTestProject, selectContentBrowserAssetsFolder } from "./open-test-project";
import { opfsProjectDirectory } from "./opfs-project";

const PROJECT_GUID = "00000000-0000-4000-8000-000000000100";
const MATERIAL_GUID = "00000000-0000-4000-8000-000000000101";
const BASE_GUID = "00000000-0000-4000-8000-000000000102";
const PREFAB_GUID = "00000000-0000-4000-8000-000000000103";
const MATERIAL_PATH = "assets/ThumbnailRed.material.hasset";
const PREFAB_PATH = "assets/ThumbnailPrefab.class.hasset";

async function thumbnailProjectFiles() {
  const files = await minimalProjectFiles();
  const project = JSON.parse(new TextDecoder().decode(files.get(PROJECT_FILE)!));
  project.guid = PROJECT_GUID;
  files.set(PROJECT_FILE, new TextEncoder().encode(JSON.stringify(project)));
  const material = createDefaultMaterialDocument("ThumbnailRed");
  material.shadingModel = "unlit";
  material.preview.mesh = "cube"; // Browser thumbnails still use a sphere.
  material.nodes.find((node) => node.id === "baseColor")!.properties.value = [1, 0, 0];
  files.set(MATERIAL_PATH, await encodeAssetDocument({
    guid: MATERIAL_GUID, type: "Material", name: "ThumbnailRed", version: MATERIAL_PAYLOAD_VERSION,
    payload: material as unknown as Record<string, unknown>,
  }));

  const baseMesh = createMeshComponent("base-mesh", "box");
  baseMesh.properties.materialGuid = MATERIAL_GUID;
  baseMesh.transform = { position: [-200, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] };
  const childMesh = createMeshComponent("child-mesh", "box");
  childMesh.properties.materialGuid = MATERIAL_GUID;
  childMesh.parentId = baseMesh.id;
  childMesh.transform = { position: [400, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] };
  const version = createDefaultMigrationRegistry().currentVersion("Class");
  files.set("assets/ThumbnailBase.class.hasset", await encodeAssetDocument({
    guid: BASE_GUID, type: "Class", name: "ThumbnailBase", version,
    payload: { nodes: [], edges: [], members: [], components: [baseMesh] },
  }, { parentClass: "Actor", dependencies: [MATERIAL_GUID] }));
  files.set(PREFAB_PATH, await encodeAssetDocument({
    guid: PREFAB_GUID, type: "Class", name: "ThumbnailPrefab", version,
    payload: { nodes: [], edges: [], members: [], components: [childMesh] },
  }, { parentClass: "ThumbnailBase", dependencies: [BASE_GUID, MATERIAL_GUID] }));
  return files;
}

/** Decode the real saved PNG, independently of the tile's CSS size/background. */
async function thumbnailPixels(image: Locator) {
  return image.evaluate(async (element: HTMLImageElement) => {
    await element.decode();
    const canvas = document.createElement("canvas");
    canvas.width = element.naturalWidth;
    canvas.height = element.naturalHeight;
    const context = canvas.getContext("2d")!;
    context.drawImage(element, 0, 0);
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    const mask = new Uint8Array(canvas.width * canvas.height);
    let opaque = 0;
    let red = 0;
    let minX = canvas.width;
    let minY = canvas.height;
    let maxX = -1;
    let maxY = -1;
    for (let pixel = 0; pixel < mask.length; pixel++) {
      const offset = pixel * 4;
      if (data[offset + 3]! < 128) continue;
      mask[pixel] = 1;
      opaque++;
      if (data[offset]! > 150 && data[offset + 1]! < 70 && data[offset + 2]! < 70) red++;
      const x = pixel % canvas.width;
      const y = Math.floor(pixel / canvas.width);
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
    const islands: number[] = [];
    for (let pixel = 0; pixel < mask.length; pixel++) {
      if (!mask[pixel]) continue;
      const pending = [pixel];
      mask[pixel] = 0;
      let size = 0;
      while (pending.length) {
        const next = pending.pop()!;
        size++;
        const x = next % canvas.width;
        const neighbors = [next - canvas.width, next + canvas.width,
          ...(x > 0 ? [next - 1] : []), ...(x < canvas.width - 1 ? [next + 1] : [])];
        for (const neighbor of neighbors) {
          if (neighbor < 0 || neighbor >= mask.length || !mask[neighbor]) continue;
          mask[neighbor] = 0;
          pending.push(neighbor);
        }
      }
      if (size > 20) islands.push(size);
    }
    return {
      width: canvas.width, height: canvas.height, opaque, red, islands,
      boundsWidth: maxX - minX + 1, boundsHeight: maxY - minY + 1,
    };
  });
}

async function persistedCaptures(page: Page) {
  const directoryName = await opfsProjectDirectory(page, "opfs:__haptic_derived__");
  return page.evaluate(async ({ storageDirectory, projectGuid, guids }) => {
    type Listable = FileSystemDirectoryHandle & { values(): AsyncIterableIterator<FileSystemHandle> };
    let directory = await navigator.storage.getDirectory();
    for (const path of [storageDirectory, "derived", projectGuid, "thumbnails"])
      directory = await directory.getDirectoryHandle(path);
    const captures: Array<{ name: string; size: number; modified: number }> = [];
    for await (const handle of (directory as Listable).values()) {
      if (handle.kind !== "file" || !guids.some((guid) => handle.name.startsWith(`${guid}.`))) continue;
      const file = await (handle as FileSystemFileHandle).getFile();
      captures.push({ name: handle.name, size: file.size, modified: file.lastModified });
    }
    return captures.sort((a, b) => a.name.localeCompare(b.name));
  }, { storageDirectory: directoryName, projectGuid: PROJECT_GUID, guids: [MATERIAL_GUID, PREFAB_GUID] });
}

async function showThumbnails(page: Page, generate = false) {
  await openContentBrowser(page);
  await selectContentBrowserAssetsFolder(page);
  await page.getByTestId("content-browser-search").fill("Thumbnail");
  if (generate) {
    const materialTile = page.locator(`[data-asset-path="${MATERIAL_PATH}"]`);
    const prefabTile = page.locator(`[data-asset-path="${PREFAB_PATH}"]`);
    await materialTile.click();
    await prefabTile.click({ modifiers: ["ControlOrMeta"] });
    await prefabTile.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Generate Thumbnails", exact: true }).click();
  }
  const material = page.locator(`[data-asset-path="${MATERIAL_PATH}"] img`);
  const prefab = page.locator(`[data-asset-path="${PREFAB_PATH}"] img`);
  await expect(material).toBeVisible({ timeout: 30_000 });
  await expect(prefab).toBeVisible({ timeout: 30_000 });
  return { material: await thumbnailPixels(material), prefab: await thumbnailPixels(prefab) };
}

test("Content Browser captures a material sphere and inherited actor geometry, then reuses saved thumbnails", async ({ page }) => {
  test.setTimeout(120_000);
  await openMinimalTestProject(page, await thumbnailProjectFiles());
  const pixels = await showThumbnails(page, true);
  for (const image of [pixels.material, pixels.prefab]) {
    expect([image.width, image.height]).toEqual([128, 128]);
    expect(image.red).toBeGreaterThan(100);
    expect(image.red / image.opaque).toBeGreaterThan(0.9);
    expect(image.opaque).toBeLessThan(128 * 128 * 0.8);
  }
  expect(pixels.material.islands).toHaveLength(1);
  expect(pixels.material.boundsWidth / pixels.material.boundsHeight).toBeGreaterThan(0.85);
  expect(pixels.material.boundsWidth / pixels.material.boundsHeight).toBeLessThan(1.15);
  // Two separated red boxes prove both inheritance and child offset/material binding.
  expect(pixels.prefab.islands).toHaveLength(2);
  expect(pixels.prefab.boundsWidth / pixels.prefab.boundsHeight).toBeGreaterThan(1.7);
  const persisted = await persistedCaptures(page);
  expect(persisted).toHaveLength(2);

  await page.reload();
  await expect(page.getByTestId("homepage")).toBeVisible({ timeout: 30_000 });
  await openListedTestProject(page);
  expect(await showThumbnails(page)).toEqual(pixels);
  // Unchanged write timestamps prove the reload read disk without another capture.
  expect(await persistedCaptures(page)).toEqual(persisted);
});

test("a Multiply Material's thumbnail shows its color, clear around it", async ({ page }) => {
  test.setTimeout(90_000);
  const files = await minimalProjectFiles();
  const domains = ["text", "ui", "surface"] as const;
  const path = (domain: string) => `assets/Multiply_${domain}.material.hasset`;
  for (const [index, domain] of domains.entries()) {
    const material = createDefaultMaterialDocument("Ink", domain);
    material.blendMode = "multiply";
    if (domain === "surface") material.shadingModel = "unlit";
    material.nodes = [material.nodes.find((node) => node.id === "output")!, { id: "ink", type: "const.vec3", position: { x: 0, y: 0 }, properties: { value: [0, 0, 1] } }];
    material.edges = [{ id: "ink-output", sourceNodeId: "ink", sourcePinId: "out", targetNodeId: "output", targetPinId: domain === "surface" ? "baseColor" : "color" }];
    files.set(path(domain), await encodeAssetDocument({
      guid: `00000000-0000-4000-8000-00000000020${index}`, type: "Material", name: `Multiply_${domain}`, version: MATERIAL_PAYLOAD_VERSION,
      payload: material as unknown as Record<string, unknown>,
    }));
  }
  await openMinimalTestProject(page, files);
  await openContentBrowser(page);
  await selectContentBrowserAssetsFolder(page);
  await page.getByTestId("content-browser-search").fill("Multiply");
  const tile = (domain: string) => page.locator(`[data-asset-path="${path(domain)}"][data-testid], [data-asset-path="${path(domain)}"]`).first();
  await tile("text").click();
  for (const domain of ["ui", "surface"]) await tile(domain).click({ modifiers: ["ControlOrMeta"] });
  await tile("surface").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Generate Thumbnails", exact: true }).click();
  for (const domain of domains) {
    const image = page.locator(`[data-asset-path="${path(domain)}"] img`);
    await expect(image).toBeVisible({ timeout: 30_000 });
    const [middle, corner] = await image.evaluate(async (element: HTMLImageElement) => {
      await element.decode();
      const canvas = document.createElement("canvas");
      canvas.width = element.naturalWidth;
      canvas.height = element.naturalHeight;
      const context = canvas.getContext("2d")!;
      context.drawImage(element, 0, 0);
      return [canvas.width / 2, 1].map((at) => Array.from(context.getImageData(at, at, 1, 1).data));
    });
    expect(middle, domain).toEqual([0, 0, 255, 255]);
    // A User Interface Material fills the frame.
    expect(corner![3], domain).toBe(domain === "ui" ? 255 : 0);
  }
});
