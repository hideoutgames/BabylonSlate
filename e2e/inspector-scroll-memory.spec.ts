import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  createActor,
  createDefaultScene,
  createMeshComponent,
  type SerializedComponent,
  type SerializedGraph,
  type SerializedScene,
} from "../packages/core/src/index";
import { openMinimalTestProject } from "./minimal-project";
import { openMainScene } from "./open-test-project";

type TestHost = typeof globalThis & {
  __hapticTest: {
    setActiveSceneContent(scene: SerializedScene): Promise<boolean>;
    setMainGraphContent(graph: SerializedGraph): Promise<boolean>;
  };
};

/** Two components whose Inspector rows run well past a short window: a Mesh and a Rigid Body. */
const components = (prefix: string): SerializedComponent[] => [
  createMeshComponent(`${prefix}-mesh`, "box"),
  { id: `${prefix}-body`, classId: "RigidBodyComponent", properties: {} },
];

/** The Inspector's scrolling body: the visible Inspector's last child. */
function inspectorScroller(page: Page, testId: string): Locator {
  return page.getByTestId(testId).filter({ visible: true }).locator(":scope > div").last();
}

/** Scrolls the Inspector with the mouse wheel, as a person does, and returns where it settled. */
async function wheelInspector(page: Page, scroller: Locator, deltaY: number): Promise<number> {
  const box = (await scroller.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, deltaY);
  let settled = -1;
  await expect.poll(async () => {
    const top = await scroller.evaluate((element) => element.scrollTop);
    const stable = top === settled && top > 0;
    settled = top;
    return stable;
  }).toBe(true);
  return settled;
}

const scrollTop = (scroller: Locator) => scroller.evaluate((element) => Math.round(element.scrollTop));

test("the Inspector brings each component and each actor back to where it was scrolled", async ({ page }) => {
  test.setTimeout(120_000);
  // A short window, so every component's rows scroll.
  await page.setViewportSize({ width: 1280, height: 640 });
  await openMinimalTestProject(page);
  await openMainScene(page);

  // Class: a component selected in the Components panel.
  expect(await page.evaluate(
    (graph) => (globalThis as TestHost).__hapticTest.setMainGraphContent(graph),
    { nodes: [], edges: [], components: components("class") } as unknown as SerializedGraph,
  )).toBe(true);
  const classTab = page.locator('[data-testid="document-tab"][data-document-kind="graph"]').getByTestId("document-tab-select");
  await classTab.click();
  const tree = page.getByTestId("actor-prefab-panel").getByTestId("prefab-tree");
  await expect(tree.getByTestId("tree-row-class-body")).toBeVisible({ timeout: 15_000 });
  const classInspector = inspectorScroller(page, "inspector-panel");

  await tree.getByTestId("tree-row-class-mesh").click();
  await expect(page.getByTestId("inspector-prefab-component-header-class-mesh")).toBeVisible();
  const meshTop = await wheelInspector(page, classInspector, 600);

  await tree.getByTestId("tree-row-class-body").click();
  await expect(page.getByTestId("inspector-prefab-component-header-class-body")).toBeVisible();
  await expect.poll(() => scrollTop(classInspector)).toBe(0);
  const bodyTop = await wheelInspector(page, classInspector, 250);
  expect(bodyTop).not.toBe(meshTop);

  await tree.getByTestId("tree-row-class-mesh").click();
  await expect.poll(() => scrollTop(classInspector)).toBe(Math.round(meshTop));
  await tree.getByTestId("tree-row-class-body").click();
  await expect.poll(() => scrollTop(classInspector)).toBe(Math.round(bodyTop));

  // Another document tab and back: the Class's Inspector is where it was left.
  await openMainScene(page);
  await classTab.click();
  await expect.poll(() => scrollTop(classInspector)).toBe(Math.round(bodyTop));

  // Scene: an actor, another actor, and back.
  await openMainScene(page);
  const scene = createDefaultScene();
  scene.actors = [
    createActor("a", "Crate A", { components: components("a") }),
    createActor("b", "Crate B", { components: components("b") }),
  ];
  expect(await page.evaluate((next) => (globalThis as TestHost).__hapticTest.setActiveSceneContent(next), scene)).toBe(true);
  const sceneInspector = inspectorScroller(page, "scene-details-panel");
  await page.getByTestId("tree-row-actor:a").click();
  await expect(page.getByTestId("actor-transform-grid").filter({ visible: true })).toContainText("Crate A");
  const actorATop = await wheelInspector(page, sceneInspector, 700);

  await page.getByTestId("tree-row-actor:b").click();
  await expect(page.getByTestId("actor-transform-grid").filter({ visible: true })).toContainText("Crate B");
  await expect.poll(() => scrollTop(sceneInspector)).toBe(0);
  const actorBTop = await wheelInspector(page, sceneInspector, 300);
  expect(actorBTop).not.toBe(actorATop);

  await page.getByTestId("tree-row-actor:a").click();
  await expect.poll(() => scrollTop(sceneInspector)).toBe(Math.round(actorATop));
  await page.getByTestId("tree-row-actor:b").click();
  await expect.poll(() => scrollTop(sceneInspector)).toBe(Math.round(actorBTop));
});
