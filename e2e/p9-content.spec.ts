import { compileGraph } from "./compile";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import {
  closeWindowsMenu,
  createContentBrowserAsset,
  openAssetFromBrowser,
  openMainScene,
  enableTapToConnect,
  openTestProject,
  openWindowsMenu,
} from "./open-test-project";
import {
  addMaterialPaletteNode,
  compileMaterialPreview,
  connectMaterialPins,
  guidForPath,
  importAlbedoTexture,
  pickMaterialNodeTexture,
} from "./material-graph";
import { clickPlayAndWaitForOverlay } from "./play";
import { saveAllIfEnabled } from "./save-all";
import { previewPlacementScene } from "./preview-scene-fixture";
import { createMeshComponent } from "../packages/core/src/index.ts";
import { openMinimalTestProject } from "./minimal-project";
import { viewportPostProcessPassCount } from "./post-process-passes";

async function showContentBrowser(page: Page): Promise<void> {
  await page
    .locator(
      '[data-testid="document-tab"][data-document-kind="content-browser"]',
    )
    .click();
  await expect(
    page.getByTestId("document-workspace-content-browser"),
  ).toBeVisible();
}

function animStateMachine(page: Page) {
  return page.getByTestId("document-workspace-anim-graph");
}

async function dispatchPreviewWheel(
  canvas: ReturnType<Page["getByTestId"]>,
  deltaY: number,
): Promise<void> {
  await canvas.evaluate((node, dy) => {
    node.dispatchEvent(
      new WheelEvent("wheel", {
        deltaY: dy,
        bubbles: true,
        cancelable: true,
      }),
    );
  }, deltaY);
}

async function dispatchPreviewPinch(
  canvas: ReturnType<Page["getByTestId"]>,
  fromSpread: number,
  toSpread: number,
): Promise<void> {
  await canvas.evaluate(
    (node, spreads) => {
      const box = node.getBoundingClientRect();
      const cx = box.left + box.width / 2;
      const cy = box.top + box.height / 2;
      const fire = (type: string, pointerId: number, x: number, y: number) => {
        node.dispatchEvent(
          new PointerEvent(type, {
            pointerId,
            pointerType: "touch",
            isPrimary: pointerId === 1,
            buttons: type === "pointerup" ? 0 : 1,
            clientX: x,
            clientY: y,
            bubbles: true,
            cancelable: true,
          }),
        );
      };
      fire("pointerdown", 1, cx - spreads.from, cy);
      fire("pointerdown", 2, cx + spreads.from, cy);
      fire("pointermove", 1, cx - spreads.to, cy);
      fire("pointermove", 2, cx + spreads.to, cy);
      fire("pointerup", 1, cx - spreads.to, cy);
      fire("pointerup", 2, cx + spreads.to, cy);
    },
    { from: fromSpread, to: toSpread },
  );
}

async function dragMaterialNode(
  page: Page,
  nodePrefix: string,
  dx: number,
  dy: number,
): Promise<void> {
  const node = page
    .getByTestId("material-graph-editor")
    .locator(`.react-flow__node[data-id^="${nodePrefix}"]`);
  const title = node.locator("[data-node-role] > div").first();
  const box = await title.boundingBox();
  expect(box).not.toBeNull();
  const x = box!.x + Math.min(20, box!.width / 2);
  const y = box!.y + box!.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 8 });
  await page.mouse.up();
}

type MaterialVisualSnapshot = {
  actorId: string;
  meshUniqueId: number;
  materialUniqueId: number | null;
  materialInputs: Record<string, number[]>;
};

async function materialVisual(
  page: Page,
  viewport: "scene" | "prefab",
  actorId: string,
): Promise<MaterialVisualSnapshot | null> {
  return page.evaluate(
    ({ viewport, actorId }) => {
      const host = globalThis as unknown as {
        __hapticViewportTest?: {
          sceneVisuals: () => MaterialVisualSnapshot[];
        };
        __hapticPrefabViewportTest?: {
          visuals: () => MaterialVisualSnapshot[];
        };
      };
      const visuals =
        viewport === "scene"
          ? host.__hapticViewportTest?.sceneVisuals()
          : host.__hapticPrefabViewportTest?.visuals();
      return visuals?.find((visual) => visual.actorId === actorId) ?? null;
    },
    { viewport, actorId },
  );
}

/**
 * Whether the live shader holds an input with exactly `value`. Compiled blocks are named by plan position, never by
 * node id (Materials of one graph shape share a program), so a constant is found by its value.
 */
function holdsInput(snapshot: MaterialVisualSnapshot | null, value: readonly number[]): boolean {
  return Object.values(snapshot?.materialInputs ?? {}).some(
    (input) => input.length === value.length && input.every((component, index) => component === value[index]),
  );
}

test.describe("P9 content systems", () => {

  test("Saving a Material refreshes existing Scene and Prefab mesh shaders", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await openTestProject(page);
    const materialPath = "assets/RefreshMaterial.material.hasset";
    await createContentBrowserAsset(page, "Material", "RefreshMaterial");
    const materialGuid = await guidForPath(page, materialPath);
    expect(materialGuid).not.toBe("");
    await openMainScene(page);
    const scene = previewPlacementScene(materialGuid);
    expect(
      await page.evaluate(async (nextScene) => {
        const host = globalThis as unknown as {
          __hapticTest?: {
            setActiveSceneContent: (
              scene: typeof nextScene,
            ) => Promise<boolean>;
          };
        };
        return (
          host.__hapticTest?.setActiveSceneContent(nextScene) ?? false
        );
      }, scene),
    ).toBe(true);
    await expect
      .poll(async () => holdsInput(await materialVisual(page, "scene", "material-actor"), [0.8, 0.8, 0.8]), {
        timeout: 15_000,
      })
      .toBe(true);
    const beforeScene = await materialVisual(page, "scene", "material-actor");
    await openAssetFromBrowser(page, "assets/Mannequin.class.hasset");
    await expect(page.getByTestId("graph-panel")).toBeVisible({
      timeout: 15_000,
    });
    const mesh = createMeshComponent("refresh-prefab", "box");
    mesh.properties.materialGuid = materialGuid;
    expect(
      await page.evaluate(
        async (components) => {
          const host = globalThis as unknown as {
            __hapticTest?: {
              setMainGraphComponents: (
                value: typeof components,
              ) => Promise<boolean>;
            };
          };
          return (
            host.__hapticTest?.setMainGraphComponents(components) ?? false
          );
        },
        [mesh],
      ),
    ).toBe(true);
    await page.locator(".dv-tab").filter({ hasText: "Prefab" }).click();
    await expect(page.getByTestId("prefab-preview-canvas")).toBeVisible();
    await expect
      .poll(async () => holdsInput(await materialVisual(page, "prefab", "refresh-prefab"), [0.8, 0.8, 0.8]), {
        timeout: 15_000,
      })
      .toBe(true);
    const beforePrefab = await materialVisual(page, "prefab", "refresh-prefab");
    await saveAllIfEnabled(page);
    await openAssetFromBrowser(page, materialPath);
    await page
      .getByTestId("material-graph-editor")
      .locator('.react-flow__node[data-id="baseColor"]')
      .click();
    await page.getByTestId("property-color-hex").fill("#ff0000");
    await saveAllIfEnabled(page);
    await openMainScene(page);
    await expect
      .poll(
        async () => {
          const visual = await materialVisual(page, "scene", "material-actor");
          return holdsInput(visual, [1, 0, 0]) && !holdsInput(visual, [0.8, 0.8, 0.8]);
        },
        { timeout: 15_000 },
      )
      .toBe(true);
    const afterScene = await materialVisual(page, "scene", "material-actor");
    expect(afterScene?.meshUniqueId).toBe(beforeScene?.meshUniqueId);
    expect(afterScene?.materialUniqueId).not.toBe(
      beforeScene?.materialUniqueId,
    );
    await openAssetFromBrowser(page, "assets/Mannequin.class.hasset");
    await page.locator(".dv-tab").filter({ hasText: "Prefab" }).click();
    await expect
      .poll(
        async () => {
          const visual = await materialVisual(page, "prefab", "refresh-prefab");
          return holdsInput(visual, [1, 0, 0]) && !holdsInput(visual, [0.8, 0.8, 0.8]);
        },
        { timeout: 15_000 },
      )
      .toBe(true);
    const afterPrefab = await materialVisual(page, "prefab", "refresh-prefab");
    expect(afterPrefab?.meshUniqueId).toBe(beforePrefab?.meshUniqueId);
    expect(afterPrefab?.materialUniqueId).not.toBe(
      beforePrefab?.materialUniqueId,
    );
  });
  test("Font editor sample preview uses the compiled stack", async ({
    page,
  }) => {
    await openTestProject(page);
    await showContentBrowser(page);
    await page
      .getByTestId("content-browser-import-input")
      .setInputFiles({
        name: "display.woff2",
        mimeType: "font/woff2",
        buffer: await readFile(path.join(
          process.cwd(),
          "engine-content/fonts/Onest/Onest-Latin-Variable.woff2",
        )),
      });
    await expect(
      page.locator('[data-asset-path="assets/display.hasset"]'),
    ).toBeVisible({ timeout: 30_000 });
    await page
      .locator('[data-asset-path="assets/display.hasset"]')
      .dblclick();
    await expect(page.getByTestId("document-workspace-font")).toBeVisible();
    const sample = page.getByTestId("font-sample-preview");
    await expect(sample).toBeVisible();
    await expect(sample).toHaveAttribute("data-fonts-ready", "true");
    await expect(sample).toContainText("The quick brown fox");
    const family = await sample.evaluate(
      (el) => getComputedStyle(el).fontFamily,
    );
    expect(family.toLowerCase()).toMatch(/display|sans-serif/);
    const stack = await sample.getAttribute("data-font-stack");
    expect(stack?.toLowerCase()).toContain("sans-serif");
    expect(stack?.toLowerCase()).toMatch(/display/);
    await page.getByTestId("settings-menu").click();
    await page.getByTestId("project-settings").click();
    await page.getByTestId("settings-modal-category-fonts").click();
    await expect(page.getByTestId("settings-global-fallback")).toContainText(
      "sans-serif",
    );
    await expect(page.getByTestId("settings-modal-category-input")).toHaveCount(0);
  });

  test("Sprite, AnimationGraph, and Material open document workspaces", async ({
    page,
  }) => {
    await openTestProject(page);
    await createContentBrowserAsset(page, "Sprite", "Hero");
    await page
      .locator('[data-asset-path="assets/Hero.sprite.hasset"]')
      .dblclick();
    await expect(page.getByTestId("document-workspace-sprite")).toBeVisible();
    await expect(page.getByTestId("sprite-preview")).toBeVisible();
    await expect(page.getByTestId("sprite-editor")).toBeVisible();
    await expect(page.getByTestId("property-texture")).toBeVisible();

    await createContentBrowserAsset(page, "SpriteAnimation", "Walk");
    await page
      .locator('[data-asset-path="assets/Walk.spriteanim.hasset"]')
      .dblclick();
    await expect(
      page.getByTestId("document-workspace-sprite-animation"),
    ).toBeVisible();
    await expect(page.getByTestId("sprite-animation-preview")).toBeVisible();
    await expect(page.getByTestId("sprite-animation-play")).toBeVisible();
    await expect(page.getByTestId("sprite-animation-editor")).toBeVisible();

    await createContentBrowserAsset(page, "AnimationGraph3D", "Loco");
    await page
      .locator('[data-asset-path="assets/Loco.anim3d.hasset"]')
      .dblclick();
    await expect(
      page.getByTestId("document-workspace-anim-graph"),
    ).toBeVisible();
    // The Graph shows first; the Animation Object script is a window tabbed beside it.
    await expect(page.getByTestId("anim-graph-editor")).toBeVisible();
    const workspace = page.getByTestId("document-workspace-anim-graph");
    await workspace.locator(".dv-tab", { hasText: "Animation Object" }).click();
    await expect(workspace.getByTestId("anim-object-graph")).toBeVisible();
    await expect(page.getByTestId("anim-graph-editor")).toBeHidden();
    await workspace.locator(".dv-tab", { hasText: "Graph" }).first().click();
    await expect(page.getByTestId("anim-graph-editor")).toBeVisible();
    await expect(
      animStateMachine(page).getByTestId("anim-graph-parameters"),
    ).toBeVisible();
    await expect(page.getByTestId("anim-graph-add-state")).toBeVisible();

    await createContentBrowserAsset(page, "Material", "Surface");
    await page
      .locator('[data-asset-path="assets/Surface.material.hasset"]')
      .dblclick();
    await expect(page.getByTestId("document-workspace-material")).toBeVisible();
    await expect(page.getByTestId("material-graph-editor")).toBeVisible();
    await expect(page.getByTestId("material-preview-canvas")).toBeVisible();
  });

  test("an Animation Graph wire selects from a click beside it and stays selected after its rule closes", async ({
    page,
  }) => {
    await openTestProject(page);
    await createContentBrowserAsset(page, "AnimationGraph3D", "Loco");
    await page.locator('[data-asset-path="assets/Loco.anim3d.hasset"]').dblclick();
    await expect(page.getByTestId("anim-graph-editor")).toBeVisible();
    await page.getByTestId("anim-graph-add-state").click();
    const added = page.getByTestId("anim-state-node-state-1");
    await expect(added).toBeVisible();

    // Drag a transition from Idle's right side onto the new state.
    const from = (await page.locator('.react-flow__node[data-id="idle"] .react-flow__handle[data-handleid="right-out"]').boundingBox())!;
    const to = (await added.boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + 10, to.y + to.height / 2, { steps: 12 });
    await page.mouse.up();
    const wire = page.locator(".react-flow__edge").first();
    await expect(wire).toHaveCount(1);

    // 8px to either side of the 1.25px wire (50% zoom), a third of the way along: the hit band takes both, not the canvas.
    for (const offset of [8, -8]) {
      // Selecting a state clears the wire (two canvas clicks this close together would open Add Node).
      await page.getByTestId("anim-state-node-idle").click();
      await expect(wire).not.toHaveClass(/\bselected\b/);
      const beside = await wire.locator(".react-flow__edge-path").evaluate((path: SVGPathElement, offset) => {
        const length = path.getTotalLength();
        const at = path.getPointAtLength(length * 0.3);
        const ahead = path.getPointAtLength(length * 0.3 + 1);
        const matrix = path.getScreenCTM()!;
        const screen = (x: number, y: number) => ({ x: matrix.a * x + matrix.c * y + matrix.e, y: matrix.b * x + matrix.d * y + matrix.f });
        const a = screen(at.x, at.y);
        const b = screen(ahead.x, ahead.y);
        const norm = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        return { x: a.x - ((b.y - a.y) / norm) * offset, y: a.y + ((b.x - a.x) / norm) * offset };
      }, offset);
      await page.mouse.click(beside.x, beside.y);
      await expect(wire).toHaveClass(/\bselected\b/);
    }
    const card = animStateMachine(page).locator('[data-testid^="anim-graph-transition-"][data-testid$="-toggle"]');
    await expect(card).toHaveText("Idle to State");

    // Back to State Machine returns with the rule's transition selected and its wire highlighted.
    await animStateMachine(page).locator('[data-testid^="anim-graph-open-rule-"]').first().click();
    await expect(page.getByTestId("anim-rule-title")).toHaveText("Idle to State");
    await page.getByRole("button", { name: "Back to State Machine" }).click();
    await expect(page.getByTestId("anim-graph-editor")).toBeVisible();
    await expect(page.locator(".react-flow__edge").first()).toHaveClass(/\bselected\b/);
    await expect(card).toHaveText("Idle to State");
  });

  test("double-clicking an Animation Graph state opens its state graph in its own tab beside the Graph", async ({
    page,
  }) => {
    await openTestProject(page);
    await createContentBrowserAsset(page, "AnimationGraph3D", "Loco");
    await page.locator('[data-asset-path="assets/Loco.anim3d.hasset"]').dblclick();
    await expect(page.getByTestId("anim-graph-editor")).toBeVisible();
    await page.getByTestId("anim-state-node-idle").dblclick();
    const pose = page.getByTestId("anim-pose-graph");
    await expect(pose).toBeVisible();
    await expect(pose).toHaveAttribute("data-state-id", "idle");
    // One Sequence Player wired into the protected Output Pose.
    await expect(pose.locator('.react-flow__node[data-id="output"] .anim-pose-output-node')).toBeVisible();
    await expect(pose.locator('.react-flow__node[data-id="player"]')).toBeVisible();
    await expect(pose.locator(".react-flow__edge")).toHaveCount(1);

    // The tab is named after the state and marked as one; the Graph tab still holds the State Machine.
    const stateTab = page.locator(".dv-tab").filter({ hasText: /^Idle$/ });
    await expect(stateTab).toHaveCount(1);
    await expect(stateTab.locator('[data-tab-icon="state"]')).toHaveCount(1);
    await page.locator(".dv-tab").filter({ hasText: /^Graph$/ }).click();
    await expect(page.getByTestId("anim-graph-editor")).toBeVisible();
    await expect(page.getByTestId("anim-graph-breadcrumbs")).toHaveCount(0);
    // Opening the state again brings its tab forward rather than adding another.
    await page.getByTestId("anim-state-node-idle").dblclick();
    await expect(pose).toBeVisible();
    await expect(stateTab).toHaveCount(1);
  });

  test("double-clicking an Animation Graph transition's wire opens its rule", async ({ page }) => {
    await openTestProject(page);
    await createContentBrowserAsset(page, "AnimationGraph3D", "Loco");
    await page.locator('[data-asset-path="assets/Loco.anim3d.hasset"]').dblclick();
    await expect(page.getByTestId("anim-graph-editor")).toBeVisible();
    await page.getByTestId("anim-graph-add-state").click();
    const added = page.getByTestId("anim-state-node-state-1");
    await expect(added).toBeVisible();
    const from = (await page.locator('.react-flow__node[data-id="idle"] .react-flow__handle[data-handleid="right-out"]').boundingBox())!;
    const to = (await added.boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 });
    await page.mouse.up();
    const wire = page.locator(".react-flow__edge");
    await expect(wire).toHaveCount(1);
    // Double-click a third of the way along the wire.
    const point = await wire.locator(".react-flow__edge-path").evaluate((path: SVGPathElement) => {
      const at = path.getPointAtLength(path.getTotalLength() * 0.3);
      const matrix = path.getScreenCTM()!;
      return { x: matrix.a * at.x + matrix.c * at.y + matrix.e, y: matrix.b * at.x + matrix.d * at.y + matrix.f };
    });
    await page.mouse.dblclick(point.x, point.y);
    await expect(page.getByTestId("anim-rule-graph")).toBeVisible();
    await expect(page.getByTestId("anim-rule-title")).toHaveText("Idle to State");
  });

  test("Material preview compiles the authored graph and follows the primitive picker", async ({
    page,
  }) => {
    await openTestProject(page);
    await createContentBrowserAsset(page, "Material", "Rock");
    await page
      .locator('[data-asset-path="assets/Rock.material.hasset"]')
      .dblclick();
    await expect(page.getByTestId("document-workspace-material")).toBeVisible();
    await openWindowsMenu(page);
    await expect(page.getByTestId("windows-menu-material-preview")).toBeVisible();
    await expect(page.getByTestId("windows-menu-material-compiler-results")).toBeVisible();
    await closeWindowsMenu(page);

    // A cheap surface graph compiles on its own and reports a ready preview.
    const canvas = page.getByTestId("material-preview-canvas");
    await expect(canvas).toHaveAttribute("data-status", "ready", {
      timeout: 15000,
    });
    const renderButton = page.getByTestId("material-render");
    await expect(renderButton).toBeVisible();
    await expect(renderButton).toBeEnabled();
    await expect(
      page.getByTestId("editor-global-toolbar").getByTestId("material-render"),
    ).toHaveCount(1);
    await expect(
      page
        .getByTestId("material-preview-overlay")
        .getByTestId("material-render"),
    ).toHaveCount(0);
    await expect(page.getByTestId("material-preview-status")).toHaveCount(0);
    await expect(page.getByTestId("material-preview-custom-mesh")).toHaveCount(
      0,
    );
    await expect(page.getByTestId("material-compiler-results")).toContainText(
      "No Issues",
    );

    await renderButton.click();
    await expect(renderButton).toBeDisabled();
    await page.waitForTimeout(2_000);
    await expect(renderButton).toBeDisabled();
    await expect(renderButton).toBeEnabled({ timeout: 5_000 });

    // Every primitive is reachable from the overlay mesh ToggleGroup, and drawn: the canvas names the mesh its picture
    // shows, which follows the choice only once that mesh is drawn and read back.
    const choose = (mesh: string) => page.getByTestId(`material-preview-mesh-${mesh}`).click();
    const shows = (mesh: string) => expect(canvas).toHaveAttribute("data-drawn-mesh", mesh, { timeout: 15_000 });
    for (const mesh of ["cube", "cylinder", "cone", "plane"]) {
      await choose(mesh);
      await shows(mesh);
    }
    await page.getByTestId("material-preview-mesh-custom").click();
    await expect(
      page.getByTestId("material-preview-mesh-picker"),
    ).toBeVisible();
    await page.getByTestId("search-item-__none__").click();
    await expect(page.getByTestId("material-preview-mesh-picker")).toHaveCount(
      0,
    );

    // Read the presented pixels, not an element screenshot that hover chrome can change.
    const presentedFrame = () =>
      canvas.evaluate((node) => (node as HTMLCanvasElement).toDataURL());
    // Each frame must replace the picture before it rather than draw over it: the cube looks exactly the same again
    // after a sphere, with no trail of it.
    await shows("cube");
    const cube = await presentedFrame();
    await choose("sphere");
    await shows("sphere");
    expect(await presentedFrame()).not.toBe(cube);
    await choose("cube");
    await shows("cube");
    expect(await presentedFrame()).toBe(cube);

    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();
    await expect(canvas).toHaveAttribute("data-camera-radius");
    const radiusBefore = Number(
      await canvas.getAttribute("data-camera-radius"),
    );
    expect(radiusBefore).toBeGreaterThan(0);
    const frameBeforeOrbit = await presentedFrame();
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await page.mouse.down();
    await page.mouse.move(
      box!.x + box!.width / 2 + 48,
      box!.y + box!.height / 2 + 24,
    );
    await page.mouse.up();
    // Orbit turns the camera around the mesh (the frame changes) without zooming.
    await expect.poll(presentedFrame).not.toBe(frameBeforeOrbit);
    const radiusBeforeWheel = Number(
      await canvas.getAttribute("data-camera-radius"),
    );
    expect(radiusBeforeWheel).toBeCloseTo(radiusBefore, 3);
    await dispatchPreviewWheel(canvas, 400);
    await expect
      .poll(async () => Number(await canvas.getAttribute("data-camera-radius")))
      .not.toBeCloseTo(radiusBeforeWheel, 3);
    const radiusBeforePinch = Number(
      await canvas.getAttribute("data-camera-radius"),
    );
    await dispatchPreviewPinch(canvas, 36, 72);
    await expect(canvas).toHaveAttribute("data-status", "ready", {
      timeout: 15000,
    });
    await expect
      .poll(async () => Number(await canvas.getAttribute("data-camera-radius")))
      .not.toBeCloseTo(radiusBeforePinch, 3);
  });

  test("Custom GLSL node compiles a function body in the Material editor", async ({
    page,
  }, testInfo) => {
    test.setTimeout(90_000);
    await openMinimalTestProject(page);
    await createContentBrowserAsset(page, "Material", "Glsl");
    await page
      .locator('[data-asset-path="assets/Glsl.material.hasset"]')
      .dblclick();
    await expect(page.getByTestId("document-workspace-material")).toBeVisible();
    await expect(page.getByTestId("material-details-panel")).toBeVisible();
    await addMaterialPaletteNode(page, "Custom GLSL", "custom.glsl");
    await page.getByTestId("custom-glsl-output-add").click();
    await page.getByTestId("custom-glsl-output-add-menu").getByTestId("search-item-float").click();
    const outputName = page.getByRole("textbox", { name: "Output 1 name", exact: true });
    await expect(outputName).toBeFocused();
    await outputName.fill("Mask");
    await outputName.press("Enter");
    const glsl = page.getByTestId("material-node-glsl");
    await expect(glsl).toBeVisible();
    await expect(
      page.getByTestId("material-node-glsl-signature"),
    ).toContainText("Return the primary output");
    // The body is edited inline in the Inspector; leaving the editor commits it.
    const glslEditor = glsl.getByRole("textbox", { name: "GLSL Function Body" });
    await glslEditor.fill("norm");
    await glslEditor.press("End");
    await glslEditor.press("Control+Space");
    // The completion list shows in full over the 160px inline box: a click on it lands and applies it.
    await page.getByRole("option", { name: "normalize", exact: true }).click();
    await expect(glslEditor).toContainText("normalize");
    await glslEditor.fill("#define X 1");
    await glslEditor.blur();
    await compileGraph(page);
    await expect(
      page.getByTestId("material-diagnostic-material.customGlsl"),
    ).toBeVisible({ timeout: 10_000 });
    await glslEditor.fill("Mask = 0.5;\nreturn A + B;");
    await page.screenshot({ path: testInfo.outputPath("custom-glsl-editor.png") });
    await glslEditor.blur();
    await expect(
      page.getByTestId("material-diagnostic-material.customGlsl"),
    ).toHaveCount(0);
    const graph = page.getByTestId("material-graph-editor");
    const source = graph.locator(
      '.react-flow__node[data-id^="custom.glsl-"] [data-handleid="out"][data-handlepos="right"]',
    );
    const target = graph.locator(
      '.react-flow__node[data-id="output"] [data-handleid="metallic"][data-handlepos="left"]',
    );
    await source.dragTo(target);
    await expect(graph.locator('.react-flow__edge[data-id*=":out:output:metallic"]')).toHaveCount(1);
    await graph.locator('.react-flow__node[data-id^="custom.glsl-"] [data-handleid^="p_"][data-handlepos="right"]').dragTo(graph.locator('.react-flow__node[data-id="output"] [data-handleid="roughness"][data-handlepos="left"]'));
    await expect(graph.locator('.react-flow__edge[data-id$=":output:roughness"]')).toHaveCount(1);
    await expect(page.getByTestId("material-render")).toBeEnabled();
    await page.getByTestId("material-render").click();
    await expect(page.getByTestId("material-preview-canvas")).toHaveAttribute(
      "data-status",
      "ready",
      { timeout: 15_000 },
    );
    await graph.locator('.react-flow__node[data-id^="custom.glsl-"]').click();
    await glslEditor.fill("Mask = 0.5;\nreturn UndefinedSymbol;");
    await glslEditor.blur();
    // Compile builds the preview, as Render does, and shows what only that build finds.
    await compileGraph(page);
    await expect(page.getByTestId("material-diagnostic-material.compile.glsl")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("material-diagnostic-material.compile.glsl")).toContainText("line 2");
    await glslEditor.fill("Mask = 0.5;\nreturn A + B;");
    await glslEditor.blur();
    await expect(page.getByTestId("material-render")).toBeEnabled();
    await page.getByTestId("material-render").click();
    await expect(page.getByTestId("material-preview-canvas")).toHaveAttribute("data-status", "ready", { timeout: 15_000 });
  });

  test("Texture Parameter wires into Texture Sample for a ready preview", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await enableTapToConnect(page);
    await openMinimalTestProject(page);
    const albedoGuid = await importAlbedoTexture(page);
    await createContentBrowserAsset(page, "Material", "ParamSample");
    await openAssetFromBrowser(page, "assets/ParamSample.material.hasset");
    await expect(page.getByTestId("document-workspace-material")).toBeVisible();
    await addMaterialPaletteNode(page, "Texture Parameter", "param.texture");
    await pickMaterialNodeTexture(page, albedoGuid);
    await dragMaterialNode(page, "param.texture-", -220, -40);
    await addMaterialPaletteNode(page, "Texture Sample", "texture.sample");
    const graph = page.getByTestId("material-graph-editor");
    await connectMaterialPins(
      page,
      "param.texture-",
      "out",
      '[data-id^="texture.sample-"]',
      "texture",
    );
    await expect(
      graph.locator(
        '.react-flow__edge[data-id^="e:param.texture-"][data-id*=":texture"]',
      ),
    ).toHaveCount(1);
    await connectMaterialPins(
      page,
      "texture.sample-",
      "rgb",
      '[data-id="output"]',
      "baseColor",
    );
    await expect(
      graph.locator('.react-flow__edge[data-id*=":rgb:output:baseColor"]'),
    ).toHaveCount(1);
    await compileMaterialPreview(page);
  });

  test("scene post-process stack applies in Play and respects Engine Settings", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await openTestProject(page);
    await createContentBrowserAsset(page, "Material", "Bloom");
    await page
      .locator('[data-asset-path="assets/Bloom.material.hasset"]')
      .dblclick();
    await expect(page.getByTestId("document-workspace-material")).toBeVisible();
    await expect(page.getByTestId("property-domain")).toBeVisible();
    await page.getByTestId("property-domain").click();
    await page.getByRole("option", { name: "Post-Process" }).click();
    await expect(page.getByTestId("property-domain")).toContainText(
      "Post-Process",
    );
    await saveAllIfEnabled(page);
    await openMainScene(page);
    await expect(page.getByTestId("scene-post-process-stack")).toBeVisible();
    // The project's own passes (a Scene Linear project's Display Color) run beside the scene's stack.
    await expect.poll(async () => viewportPostProcessPassCount(page), { timeout: 30_000 }).not.toBeNull();
    const projectPasses = (await viewportPostProcessPassCount(page))!;
    await page.getByTestId("scene-post-process-stack-add").click();
    await expect(page.getByTestId("scene-post-process-picker")).toBeVisible();
    const bloomGuid = await guidForPath(page, "assets/Bloom.material.hasset");
    expect(bloomGuid.length).toBeGreaterThan(0);
    await page.getByTestId(`search-item-${bloomGuid}`).click();
    await expect(
      page.getByTestId("scene-post-process-0-material"),
    ).toContainText("Bloom");
    await clickPlayAndWaitForOverlay(page);
    const overlay = page.getByTestId("play-overlay");
    // Play's passes come up over its first frames; the count settles at the project's passes plus Bloom.
    await expect
      .poll(async () => overlay.getAttribute("data-post-process-passes"), {
        timeout: 15_000,
      })
      .toBe(String(projectPasses + 1));
    await page.getByTestId("play-overlay-close").click();
    await expect(overlay).toHaveCount(0);
    // Stop opens the session report only for runtime errors; this Play has none.
    await expect(page.getByTestId("preview-session-report")).toHaveCount(0);
    await page.getByTestId("settings-menu").click();
    await page.getByTestId("engine-settings").click();
    await page.getByTestId("engine-settings-modal-category-viewport").click();
    await expect(page.getByTestId("setting-post-processing")).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await page.getByTestId("setting-post-processing").click();
    await expect(page.getByTestId("setting-post-processing")).toHaveAttribute(
      "aria-checked",
      "false",
    );
    await page
      .getByTestId("engine-settings-modal")
      .locator('[data-slot="dialog-close"]')
      .click();
    await expect(page.getByTestId("engine-settings-modal")).toHaveCount(0);
    await clickPlayAndWaitForOverlay(page);
    await expect
      .poll(async () => overlay.getAttribute("data-post-process-passes"), {
        timeout: 15_000,
      })
      .toBe("0");
    await page.getByTestId("play-overlay-close").click();
    await expect(overlay).toHaveCount(0);
    await expect(
      page.getByTestId("scene-post-process-0-material"),
    ).toContainText("Bloom");
  });

  test("Play assigns a MeshComponent surface material", async ({ page }) => {
    test.setTimeout(180_000);
    await openTestProject(page);
    await createContentBrowserAsset(page, "Material", "Rock");
    await saveAllIfEnabled(page);
    await openMainScene(page);
    await page.getByTestId("outliner-add-actor").click();
    await expect(page.getByTestId("place-actors-catalog")).toBeVisible();
    await page.getByTestId("place-actors-item-shape-box").click();
    const materialButton = page.locator('button[data-testid$="-materialGuid"]');
    await expect(materialButton).toBeVisible();
    await materialButton.click();
    await expect(page.getByTestId("details-asset-picker")).toBeVisible();
    const rockGuid = await guidForPath(page, "assets/Rock.material.hasset");
    expect(rockGuid.length).toBeGreaterThan(0);
    await page.getByTestId(`search-item-${rockGuid}`).click();
    await expect(page.getByTestId("details-asset-picker")).toHaveCount(0);
    await clickPlayAndWaitForOverlay(page);
    const overlay = page.getByTestId("play-overlay");
    await expect
      .poll(async () => overlay.getAttribute("data-assigned-materials"), {
        timeout: 15_000,
      })
      .toBe(rockGuid);
    await page.getByTestId("play-overlay-close").click();
  });

  // Recompiling every calling material after a function edit is unit-covered
  // (material-library.test.ts); this proves the editor opens the function graph.
  test("Material Function editor opens its graph with Inputs and Outputs", async ({
    page,
  }) => {
    await openTestProject(page);
    await createContentBrowserAsset(page, "MaterialFunction", "Tint");
    await page
      .locator('[data-asset-path="assets/Tint.matfunc.hasset"]')
      .dblclick();
    await expect(
      page.getByTestId("document-workspace-material-function"),
    ).toBeVisible();
    await expect(
      page.getByTestId("material-function-graph-editor"),
    ).toBeVisible();
    await expect(page.getByTestId("material-function-inputs")).toBeVisible();
    await expect(page.getByTestId("material-function-outputs")).toBeVisible();
  });
});
