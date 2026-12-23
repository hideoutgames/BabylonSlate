import { expect, test, type Page } from "@playwright/test";
import {
  createActor,
  createDefaultScene,
  identitySerializedTransform,
  type SerializedGraph,
} from "../packages/core/src/index";
import { mainClassComponents, placedInstanceRows } from "./class-instance";
import { openMinimalTestProject } from "./minimal-project";
import { openMainScene } from "./open-test-project";
import { setPreviewScene } from "./preview-parity";
import { acceptUnsavedPlayPrompts } from "./unsaved-play";

type TestHost = typeof globalThis & {
  __hapticPlayTest: { tickIndex(): number };
  __hapticTest: { setMainGraphContent(graph: SerializedGraph): Promise<boolean>; editorQuiet(): boolean };
};

const node = (id: string, type: string, data: Record<string, unknown> = {}, x = 0, y = 0) =>
  ({ id, type, position: { x, y }, data });

/** Event Tick prints every tick. */
const CLASS_GRAPH = {
  nodes: [
    node("tick", "flow.event.tick", {}, 0, 0),
    node("print", "debug.print", { "default:key": "tick", "default:duration": 0.1 }, 420, 0),
  ],
  edges: [{ id: "tick.execOut>print.execIn", source: "tick", sourceHandle: "execOut", target: "print", targetHandle: "execIn" }],
  // Main keeps its own box mesh, as editing its graph in the editor does.
  components: mainClassComponents(),
} as unknown as SerializedGraph;

/** The same graph with a Log node that writes an Error in place of the Print. */
const ERROR_GRAPH = {
  ...CLASS_GRAPH,
  nodes: [
    CLASS_GRAPH.nodes[0],
    node("report", "debug.log", { severity: "error", "default:message": "Health is missing" }, 420, 0),
  ],
  edges: [{ id: "tick.execOut>report.execIn", source: "tick", sourceHandle: "execOut", target: "report", targetHandle: "execIn" }],
} as unknown as SerializedGraph;

const graphPanel = (page: Page) => page.getByTestId("graph-panel");
const printNode = (page: Page) => graphPanel(page).locator('.react-flow__node[data-id="print"]');
const tickIndex = (page: Page) => page.evaluate(() => (globalThis as TestHost).__hapticPlayTest.tickIndex());
/** The graph nodes whose run highlight is held (paused at full strength). */
const heldNodes = (page: Page) => page.evaluate(() => document.getAnimations()
  .filter((animation) => animation.playState === "paused")
  .map((animation) => (animation.effect as KeyframeEffect | null)?.target)
  .filter((target): target is Element => target instanceof Element && target.matches("[data-node-role]"))
  .map((target) => target.closest(".react-flow__node")?.getAttribute("data-id"))
  .filter((id): id is string => !!id)
  .sort());
const editorQuiet = (page: Page) => page.evaluate(() => (globalThis as TestHost).__hapticTest.editorQuiet());

test("a breakpoint stops editor Play behind the editor at the node, Resume returns to the game, and an error stops it with its text", async ({ page }) => {
  test.setTimeout(240_000);
  await openMinimalTestProject(page);
  await openMainScene(page);
  expect(await page.evaluate((graph) => (globalThis as TestHost).__hapticTest.setMainGraphContent(graph), CLASS_GRAPH)).toBe(true);
  const scene = createDefaultScene();
  scene.actors = [
    ...scene.actors.filter((actor) => actor.classId !== "main"),
    createActor("hero", "Hero", {
      classId: "main",
      transform: identitySerializedTransform(),
      components: placedInstanceRows(CLASS_GRAPH.components!),
    }),
  ];
  await setPreviewScene(page, scene);

  await page.locator('[data-testid="document-tab"][data-document-kind="graph"]').getByTestId("document-tab-select").click();
  await expect(printNode(page)).toBeVisible({ timeout: 15_000 });
  await printNode(page).locator("[data-node-title]").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Add Breakpoint" }).click();
  await expect(printNode(page).locator('[data-breakpoint="enabled"]')).toHaveCount(1);

  await acceptUnsavedPlayPrompts(page);
  await page.getByTestId("play-preview").click();
  // The first tick stops: the game pauses and hides, and the editor opens the graph at the node.
  const overlay = page.getByTestId("play-overlay");
  await expect(overlay).toHaveAttribute("data-play-break", "", { timeout: 60_000 });
  await expect(overlay).toBeHidden();
  await expect(page.getByTestId("focused-graph-node")).toHaveAttribute("data-node-id", "print");
  await expect(page.getByTestId("play-break-resume")).toBeVisible();
  await expect(page.getByTestId("simulation-breakpoint-stop")).toHaveAttribute("aria-label", "Stopped at main › Event Tick › Print on Hero");
  await expect(page.getByTestId("graph-debug-instance-select")).toContainText("Hero");
  // Nothing was watched while Play ran, yet the frame it stopped in is lit, and stepping sits beside Resume.
  await expect.poll(() => heldNodes(page), { timeout: 15_000 }).toEqual(["print", "tick"]);
  const island = page.getByTestId("debug-step-island");
  await expect(island.getByTestId("simulation-breakpoint-stop")).toHaveText("main");
  await expect(island.getByTestId("graph-stepping-bar")).toBeVisible();
  await expect(island.getByRole("button", { name: "Next Frame" })).toBeVisible();
  // The editor is back and read-only while Play is stopped.
  expect(await editorQuiet(page)).toBe(false);
  await expect(graphPanel(page).getByTestId("graph-editor")).toHaveAttribute("data-readonly", "true");
  const stoppedAt = await tickIndex(page);
  await page.waitForTimeout(300);
  expect(await tickIndex(page)).toBe(stoppedAt);

  // Breakpoints still change while stopped; Resume returns to the game, which carries on.
  await printNode(page).locator("[data-node-title]").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Disable Breakpoint" }).click();
  await expect(printNode(page).locator('[data-breakpoint="disabled"]')).toHaveCount(1);
  await page.getByTestId("play-break-resume").click();
  await expect(overlay).toBeVisible();
  await expect(overlay).not.toHaveAttribute("data-play-break");
  await expect.poll(() => tickIndex(page), { timeout: 30_000 }).toBeGreaterThan(stoppedAt + 2);
  expect(await editorQuiet(page)).toBe(true);
  await expect(page.getByTestId("play-break-resume")).toHaveCount(0);

  await page.getByTestId("play-overlay-close").click();
  await expect(overlay).toHaveCount(0, { timeout: 30_000 });

  // An error stops Play the same way. The game that would show it is hidden, so the toolbar says which.
  expect(await page.evaluate((graph) => (globalThis as TestHost).__hapticTest.setMainGraphContent(graph), ERROR_GRAPH)).toBe(true);
  await page.getByTestId("play-preview").click();
  await expect(overlay).toHaveAttribute("data-play-break", "", { timeout: 60_000 });
  const error = page.getByTestId("debug-step-island").getByTestId("simulation-error-stop");
  await expect(error).toHaveText("Health is missing");
  await expect(error).toHaveAttribute("aria-label", "Stopped on an error in Main: Health is missing");
  await expect(page.getByTestId("focused-graph-node")).toHaveAttribute("data-node-id", "report");
  await page.getByTestId("play-break-stop").click();
  await expect(overlay).toHaveCount(0, { timeout: 30_000 });
});

/** Event Tick logs an Error every tick, which Pause on Errors stops at once. */
const ERROR_GRAPH = {
  ...CLASS_GRAPH,
  nodes: [node("tick", "flow.event.tick", {}, 0, 0), node("log", "debug.log", { severity: "error", "default:message": "Out of ammo" }, 420, 0)],
  edges: [{ id: "tick.execOut>log.execIn", source: "tick", sourceHandle: "execOut", target: "log", targetHandle: "execIn" }],
} as unknown as SerializedGraph;

test("Play stopped by an error says what it is and where until it resumes", async ({ page }) => {
  test.setTimeout(240_000);
  await openMinimalTestProject(page);
  await openMainScene(page);
  expect(await page.evaluate((graph) => (globalThis as TestHost).__hapticTest.setMainGraphContent(graph), ERROR_GRAPH)).toBe(true);

  await acceptUnsavedPlayPrompts(page);
  await page.getByTestId("play-preview").click();
  const overlay = page.getByTestId("play-overlay");
  await expect(overlay).toHaveAttribute("data-play-break", "", { timeout: 60_000 });
  await expect(page.getByTestId("focused-graph-node")).toHaveAttribute("data-node-id", "log");
  const message = page.getByTestId("session-error-message");
  await expect(message).toContainText("Out of ammo");
  await expect(message).toContainText("Main › Log");

  // From the Scene, Show Source goes back to the node.
  await page.locator('[data-testid="document-tab"][data-document-kind="scene"]').getByTestId("document-tab-select").click();
  await expect(message).toContainText("Out of ammo");
  await page.getByRole("button", { name: "Show Source" }).click();
  await expect(graphPanel(page).locator('.react-flow__node[data-id="log"]')).toBeVisible();

  // The same node never pauses again.
  await page.getByTestId("play-break-resume").click();
  await expect(overlay).toBeVisible();
  await expect(page.getByTestId("session-error")).toHaveCount(0);
  await page.getByTestId("play-overlay-close").click();
  await expect(overlay).toHaveCount(0, { timeout: 30_000 });
});
