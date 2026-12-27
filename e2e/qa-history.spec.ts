import { compileGraph } from "./compile";
import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  createActor,
  createDefaultScene,
  createMeshComponent,
  type SerializedComponent,
  type SerializedGraph,
  type SerializedScene,
} from "../packages/core/src/index.ts";
import { openAssetFromBrowser, openMainScene, openTestProject } from "./open-test-project";

type HistoryTestHost = {
  __hapticTest: {
    setMainGraphComponents: (components: SerializedComponent[]) => Promise<boolean>;
    openDocumentContent: (path: string) => unknown;
  };
};

test("H10: one Undo restores a deleted graph node and its edge", async ({
  page,
}) => {
  await openTestProject(page);
  const graph: SerializedGraph = {
    nodes: [
      {
        id: "tick",
        type: "flow.event.tick",
        position: { x: 40, y: 80 },
        data: {},
      },
      {
        id: "print",
        type: "debug.print",
        position: { x: 360, y: 80 },
        data: { "default:value": "History control", "default:key": "history", "default:duration": 1 },
      },
    ],
    edges: [
      {
        id: "tick-print",
        source: "tick",
        target: "print",
        sourceHandle: "execOut",
        targetHandle: "execIn",
      },
    ],
  };
  expect(
    await page.evaluate(async (next) => {
      return (
        globalThis as unknown as {
          __hapticTest: {
            setMainGraphContent: (graph: SerializedGraph) => Promise<boolean>;
          };
        }
      ).__hapticTest.setMainGraphContent(next);
    }, graph),
  ).toBe(true);
  await openAssetFromBrowser(page, "assets/Mannequin.class.hasset");
  const panel = page.getByTestId("graph-panel");
  const node = panel.locator('.react-flow__node[data-id="print"]');
  const edge = panel.locator('.react-flow__edge[data-id="tick-print"]');
  await expect(node).toBeVisible();
  await expect(edge).toHaveCount(1);
  await node.getByText("Print", { exact: true }).click();
  const deleteNode = panel.getByTestId("graph-delete");
  await expect(deleteNode).toBeEnabled();
  await deleteNode.click();
  await expect(node).toHaveCount(0);
  await expect(edge).toHaveCount(0);

  await page.getByTestId("undo-document").click();
  await expect(node).toBeVisible();
  await expect(edge).toHaveCount(1);
  await compileGraph(page);
  await expect(page.getByTestId("compilation-error")).toHaveCount(0);

  await page.getByTestId("redo-document").click();
  await expect(node).toHaveCount(0);
  await expect(edge).toHaveCount(0);
  await page.getByTestId("undo-document").click();
  await expect(node).toBeVisible();
  await expect(edge).toHaveCount(1);
});

test("M5: one Undo restores a deleted actor subtree", async ({ page }) => {
  await openTestProject(page);
  await openMainScene(page);
  const scene: SerializedScene = {
    ...createDefaultScene(),
    actors: [
      createActor("parent", "Parent", {
        components: [createMeshComponent("parent-mesh", "box")],
      }),
      createActor("child", "Child", {
        parentId: "parent",
        components: [createMeshComponent("child-mesh", "sphere")],
      }),
      createActor("control", "Control"),
    ],
  };
  expect(
    await page.evaluate(async (next) => {
      return (
        globalThis as unknown as {
          __hapticTest: {
            setActiveSceneContent: (scene: SerializedScene) => Promise<boolean>;
          };
        }
      ).__hapticTest.setActiveSceneContent(next);
    }, scene),
  ).toBe(true);
  const parent = page.getByTestId("tree-row-actor:parent");
  const child = page.getByTestId("tree-row-actor:child");
  const control = page.getByTestId("tree-row-actor:control");
  await expect(parent).toBeVisible();
  await expect(child).toBeVisible();
  await page.getByTestId("tree-row-actor:parent").hover();
  await page.getByTestId("outliner-menu-parent").click();
  await page.getByTestId("outliner-delete-parent").click();
  await expect(parent).toHaveCount(0);
  await expect(child).toHaveCount(0);
  await expect(control).toBeVisible();

  await page.getByTestId("undo-document").click();
  await expect(parent).toBeVisible();
  await expect(child).toBeVisible();
  await expect(control).toBeVisible();
  await page.getByTestId("redo-document").click();
  await expect(parent).toHaveCount(0);
  await expect(child).toHaveCount(0);
  await expect(control).toBeVisible();
});

/** Drags a PropertyGrid slider's thumb with the mouse to `fraction` of its track, in several moves. */
async function dragSliderThumb(page: Page, slider: Locator, fraction: number): Promise<void> {
  const thumb = await slider.locator('[data-slot="slider-thumb"]').boundingBox();
  const track = await slider.locator('[data-slot="slider-track"]').boundingBox();
  expect(thumb).not.toBeNull();
  expect(track).not.toBeNull();
  const y = thumb!.y + thumb!.height / 2;
  const startX = thumb!.x + thumb!.width / 2;
  const endX = track!.x + track!.width * fraction;
  await page.mouse.move(startX, y);
  await page.mouse.down();
  for (let step = 1; step <= 12; step++) await page.mouse.move(startX + ((endX - startX) * step) / 12, y);
  await page.mouse.up();
}

/** Scrubs a NumericDragField by its handle with the mouse, `distance` pixels right in several moves. */
async function scrubField(page: Page, handle: Locator, distance: number): Promise<void> {
  const box = await handle.boundingBox();
  expect(box).not.toBeNull();
  const y = box!.y + box!.height / 2;
  const startX = box!.x + box!.width / 2;
  await page.mouse.move(startX, y);
  await page.mouse.down();
  for (let step = 1; step <= 12; step++) await page.mouse.move(startX + (distance * step) / 12, y);
  await page.mouse.up();
}

test("one drag of a Class component's slider or number field is one undo step", async ({ page }) => {
  const classFile = "assets/Mannequin.class.hasset";
  await openTestProject(page);
  await openAssetFromBrowser(page, classFile);
  await expect(page.getByTestId("graph-panel")).toBeVisible({ timeout: 15_000 });
  const text: SerializedComponent = {
    id: "hud-text",
    classId: "2DTextComponent",
    parentId: null,
    properties: { text: "Size", size: 32, wrapWidth: 0 },
    transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
  };
  expect(
    await page.evaluate(
      (components) => (globalThis as unknown as HistoryTestHost).__hapticTest.setMainGraphComponents(components),
      [text],
    ),
  ).toBe(true);
  const property = (key: string) =>
    page.evaluate(
      ({ path, name }) =>
        ((globalThis as unknown as HistoryTestHost).__hapticTest.openDocumentContent(path) as SerializedGraph | null)
          ?.components?.find((component) => component.id === "hud-text")?.properties[name],
      { path: classFile, name: key },
    );
  await page.getByTestId("tree-row-hud-text").click();
  const details = page.getByTestId("inspector-prefab-component");
  await expect(details).toBeVisible();
  const undo = page.getByTestId("undo-document");
  const redo = page.getByTestId("redo-document");
  const row = (key: string) => details.getByTestId(`property-prefab-root-hud-text-${key}`);

  const cases = [
    { key: "size", from: 32, drag: () => dragSliderThumb(page, row("size-slider"), 0.6) },
    { key: "wrapWidth", from: 0, drag: () => scrubField(page, row("wrapWidth-scrub"), 120) },
  ];
  for (const { key, from, drag } of cases) {
    await row(key).scrollIntoViewIfNeeded();
    await drag();
    await expect.poll(() => property(key)).toBeGreaterThan(from + 0.5);
    const dragged = await property(key);

    // One Undo returns to the value before the drag, not to a value on the way.
    await undo.click();
    await expect.poll(() => property(key)).toBe(from);
    await redo.click();
    await expect.poll(() => property(key)).toBe(dragged);
    await expect(redo).toBeDisabled();
  }
});
