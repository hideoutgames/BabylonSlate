import { expect, test, type Page } from "@playwright/test";
import {
  createActor,
  createDefaultScene,
  createMeshComponent,
  MAIN_SCENE_FILE,
} from "../packages/core/src/index";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { openMinimalTestProject } from "./minimal-project";
import {
  openMainScene,
  openTestProject,
  waitForSceneViewportReady,
} from "./open-test-project";
import { saveAllIfEnabled } from "./save-all";

/** Engine Settings → Scalability: this device's quality and Shadows, which save at once. */
async function openScalability(page: Page) {
  await page.getByTestId("settings-menu").click();
  await page.getByTestId("engine-settings").click();
  await page.getByTestId("engine-settings-modal-category-scalability").click();
  await openSection(page, "engine-settings-modal", "Quality");
  await openSection(page, "engine-settings-modal", "Shadows");
}
async function closeScalability(page: Page) {
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("engine-settings-modal")).toHaveCount(0);
  await waitForSceneViewportReady(page);
}
async function openRendering(page: Page) {
  await page.getByTestId("settings-menu").click();
  await page.getByTestId("project-settings").click();
  await page.getByTestId("settings-modal-category-rendering").click();
}
async function openSection(page: Page, modal: string, title: string) {
  const toggle = page
    .getByTestId(modal)
    .getByRole("button", { name: title, exact: true });
  if ((await toggle.getAttribute("aria-expanded")) !== "true")
    await toggle.click();
}
async function choose(page: Page, label: string, option: string) {
  await page.getByLabel(label, { exact: true }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}
const value = (page: Page, label: string) =>
  page.getByLabel(label, { exact: true }).locator('[data-slot="select-value"]');
async function openEnvironment(page: Page) {
  const toggle = page.getByRole("button", {
    name: "Environment Lighting",
    exact: true,
  });
  if ((await toggle.getAttribute("aria-expanded")) !== "true")
    await toggle.click();
}
async function commitRendering(page: Page) {
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Project Settings" })).toBeHidden();
  await waitForSceneViewportReady(page);
}

/** The minimal project whose main Scene holds the default camera and lights and one box. */
async function boxProjectFiles() {
  const files = await minimalProjectFiles();
  const scene = createDefaultScene();
  scene.actors = scene.actors.filter(
    (actor) =>
      actor.id === scene.settings.defaultCameraActorId ||
      actor.components.some(
        (component) => component.classId === "LightComponent",
      ),
  );
  scene.actors.push(
    createActor("box", "Box", {
      components: [createMeshComponent("box-mesh", "box")],
    }),
  );
  files.set(
    MAIN_SCENE_FILE,
    await encodeAssetDocument({
      guid: "00000000-0000-4000-8000-000000000001",
      type: "Scene",
      name: "Main",
      version: createDefaultMigrationRegistry().currentVersion("Scene"),
      payload: scene as unknown as Record<string, unknown>,
    }),
  );
  return files;
}

/** The editor viewport's render settings as drawn (`RenderDiagnostics.settings`). */
const drawnSettings = (page: Page) => page.evaluate(() => (globalThis as unknown as {
  __hapticViewportTest: { renderingBaseline(): { render: { settings: Record<string, string> } } | null };
}).__hapticViewportTest.renderingBaseline()?.render.settings ?? null);

/** The saved project.json of the minimal test project, read from its OPFS folder. */
const savedProject = (page: Page) => page.evaluate(async () => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify("opfs:TestProject")));
  const folder = `project-v2-${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
  const project = await (await navigator.storage.getDirectory()).getDirectoryHandle(folder);
  return JSON.parse(await (await (await project.getFileHandle("project.json")).getFile()).text()) as { settings: { render: Record<string, unknown> } };
});

test("this device's Scalability updates budgets, persists Custom beside the project's own settings and admits an Ultra sun", async ({
  page,
}, testInfo) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await openMinimalTestProject(page, await boxProjectFiles());
  await openMainScene(page);
  await openScalability(page);
  await choose(page, "Overall Quality", "High");
  await choose(page, "Local Shadow Budget Mode", "Manual");
  await page
    .getByLabel("Local Shadow Light Budget", { exact: true })
    .fill("16");
  await page
    .getByLabel("Local Shadow Light Budget", { exact: true })
    .press("Tab");
  await expect(value(page, "Shadows Quality")).toHaveText("Custom");
  await choose(page, "Overall Quality", "Low");
  await expect(value(page, "Local Shadow Budget Mode")).toHaveText("Auto");
  await expect(
    page.getByText(/Current Auto Budget: 1 local shadow lights/),
  ).toBeVisible();
  await choose(page, "Local Shadow Budget Mode", "Manual");
  await expect(
    page.getByLabel("Local Shadow Light Budget", { exact: true }),
  ).toHaveValue("1");
  await choose(page, "Overall Quality", "Ultra");
  await expect(
    page.getByText(/Current Auto Budget: 8 local shadow lights/),
  ).toBeVisible();
  await closeScalability(page);
  // Project Settings → Rendering keeps the project's own settings: no Scalability, and only the project's shadow look.
  await openRendering(page);
  await expect(page.getByTestId("settings-modal").getByRole("button", { name: "Scalability", exact: true })).toHaveCount(0);
  await openSection(page, "settings-modal", "Shadows");
  await expect(page.getByTestId("settings-modal").getByLabel("Shadow Filter", { exact: true })).toBeVisible();
  await expect(page.getByTestId("settings-modal").getByLabel("Shadow Distance", { exact: true })).toHaveCount(0);
  await choose(page, "Render Mode", "CEL");
  await openEnvironment(page);
  await page.getByLabel("Environment Rotation", { exact: true }).fill("45");
  await page.getByLabel("Environment Rotation", { exact: true }).press("Tab");
  await commitRendering(page);
  const readAllocation = () => page.evaluate(
    () =>
      (
        globalThis as unknown as {
          __hapticViewportTest: {
            renderingBaseline(): {
              render: {
                shadowPasses: number;
                shadowMapBytes: number;
                qualityLimits: string[];
              };
            };
          };
        }
      ).__hapticViewportTest.renderingBaseline().render,
  );
  // Settings commit schedules the renderer update after React closes the dialog.
  // The previous scene can already report ready until that update is applied.
  await expect.poll(async () => (await readAllocation()).shadowPasses).toBe(4);
  const allocation = await readAllocation();
  await testInfo.attach("ultra-shadow-admission", {
    body: JSON.stringify(allocation),
    contentType: "application/json",
  });
  expect(allocation.shadowPasses).toBe(4);
  // The Ultra sun's four cascades are tiles of the Scene's shadow atlas, which holds every byte: Ultra's 8192 atlas of
  // 32-bit depth, which four 4096 cascades fill (the four passes above are those cascades).
  expect(allocation.shadowMapBytes).toBe(8192 ** 2 * 4);
  await openRendering(page);
  await expect(value(page, "Render Mode")).toHaveText("CEL");
  await openEnvironment(page);
  await expect(
    page.getByLabel("Environment Rotation", { exact: true }),
  ).toHaveValue("45");
  await commitRendering(page);
  await openScalability(page);
  await expect(value(page, "Overall Quality")).toHaveText("Ultra");
  await page.getByLabel("Texture Budget (MiB)", { exact: true }).fill("2000");
  await page.getByLabel("Texture Budget (MiB)", { exact: true }).press("Tab");
  await expect(value(page, "Textures Quality")).toHaveText("Custom");
  await closeScalability(page);
  // Scene Details has no Rendering override section.
  await expect(page.getByTestId("scene-render-pipeline")).toHaveCount(0);
  await expect(page.getByTestId("save-all-project")).toBeEnabled();
  await saveAllIfEnabled(page, 30_000);
  // Reopened, the project keeps its settings and this device its Scalability.
  await openTestProject(page);
  await openMainScene(page);
  await openScalability(page);
  await expect(value(page, "Textures Quality")).toHaveText("Custom");
  await expect(
    page.getByLabel("Texture Budget (MiB)", { exact: true }),
  ).toHaveValue("2000");
  await expect(value(page, "Shadows Quality")).toHaveText("Ultra");
  await choose(page, "Textures Quality", "Medium");
  await expect(
    page.getByLabel("Texture Budget (MiB)", { exact: true }),
  ).toHaveValue("768");
  await closeScalability(page);
  await openRendering(page);
  await expect(value(page, "Render Mode")).toHaveText("CEL");
  await page.screenshot({
    path: testInfo.outputPath("scalability-categories.png"),
  });
  expect(errors).toEqual([]);
});

test("the project's Anti-Aliasing Method changes what draws and saves with the project; this device's quality sets the MSAA samples", async ({
  page,
}, testInfo) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await openMinimalTestProject(page, await boxProjectFiles());
  await openMainScene(page);
  const drawn = async () => {
    const settings = await drawnSettings(page);
    return settings ? `${settings["post.antiAliasing"]} ${settings["post.samples"]}` : null;
  };
  const canvas = page.getByTestId("viewport-canvas");
  const setMethod = async (method: string) => {
    await openRendering(page);
    await openSection(page, "settings-modal", "Pipeline");
    await choose(page, "Anti-Aliasing Method", method);
    await commitRendering(page);
  };
  const setQuality = async (quality: string) => {
    await openScalability(page);
    await choose(page, "Anti-Aliasing Quality", quality);
    await closeScalability(page);
  };
  // The test device's Medium tier: Medium quality, so the project's MSAA draws two samples.
  await expect.poll(drawn).toBe("msaa2 2");
  const msaa = await canvas.screenshot();
  await setMethod("FXAA");
  await expect.poll(drawn).toBe("fxaa 1");
  // Another technique smooths the same edges differently.
  await expect.poll(async () => !(await canvas.screenshot()).equals(msaa)).toBe(true);
  // Quality has no effect on FXAA, and the Scalability row says so.
  await openScalability(page);
  await expect(page.getByTestId("quality-antialiasing-method")).toContainText("FXAA");
  await page.screenshot({ path: testInfo.outputPath("anti-aliasing-quality-note.png") });
  await choose(page, "Anti-Aliasing Quality", "High");
  await closeScalability(page);
  await expect.poll(drawn).toBe("fxaa 1");
  // Back on MSAA, this device's quality sets the samples: High 4, Low the FXAA fallback, Medium 2.
  await setMethod("MSAA");
  await expect.poll(drawn).toBe("msaa4 4");
  await setQuality("Low");
  await expect.poll(drawn).toBe("fxaa 1");
  await setQuality("Medium");
  await expect.poll(drawn).toBe("msaa2 2");
  // The method is the project's: it saves in project.json, and no Scalability does.
  await setMethod("Off");
  await expect.poll(drawn).toBe("off 1");
  await saveAllIfEnabled(page, 30_000);
  const saved = (await savedProject(page)).settings.render;
  expect(saved).toMatchObject({ antiAliasing: { method: "off" }, occlusionCulling: true });
  expect(saved).not.toHaveProperty("quality");
  expect(Object.keys(saved.shadows as object).sort()).toEqual(["autoBias", "depthBias", "fadeFraction", "filter", "normalBias", "softness"]);
  // Reopened, the project draws with its method.
  await openTestProject(page);
  await openMainScene(page);
  await expect.poll(drawn).toBe("off 1");
  expect(errors).toEqual([]);
});
