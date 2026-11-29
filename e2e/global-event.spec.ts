import { expect, test, type Locator, type Page } from "@playwright/test";
import type { SerializedGraph } from "../packages/core/src/index.ts";
import type { SerializedScene } from "../packages/core/src/scene";
import {
  createContentBrowserAsset,
  enableTapToConnect,
  openAssetFromBrowser,
  openMainScene,
  openTestProject,
} from "./open-test-project";
import { clickPlayAndWaitForOverlay } from "./play";

const EVENT_PATH = "assets/Score.globalevent.hasset";
const GRAPH_PATH = "assets/Mannequin.class.hasset";

type TestHost = {
  __hapticTest: {
    setMainGraphContent: (graph: SerializedGraph) => Promise<boolean>;
    setActiveSceneContent: (scene: SerializedScene) => Promise<boolean>;
    activeSceneContent: () => SerializedScene | null;
    guidForPath: (path: string) => string | null;
  };
};

async function selectSceneMode(page: Page, label: string): Promise<void> {
  await page.getByTestId("scene-mode-select").click();
  await page.getByRole("option", { name: label, exact: true }).click();
  await expect(page.getByTestId("scene-mode-select")).toContainText(label);
}

async function addPaletteRow(page: Page, scope: Locator, search: string, rowId: string): Promise<void> {
  await scope.getByTestId("graph-add-node").click();
  await page.getByTestId("node-palette-search").fill(search);
  await page.getByTestId(`node-palette-item-${rowId}`).click();
  await expect(page.getByTestId("node-palette")).toHaveCount(0);
}

/** Taps an output pin, then an input pin (tap to connect). */
async function connect(source: Locator, sourcePin: string, target: Locator, targetPin: string): Promise<void> {
  await source.locator(`[data-handleid="${sourcePin}"][data-handlepos="right"]`).click({ force: true });
  await target.locator(`[data-handleid="${targetPin}"][data-handlepos="left"]`).click({ force: true });
}

test.describe("Global Events", () => {
  test.beforeEach(async ({ page }) => {
    await enableTapToConnect(page);
  });

  test("the Scene script calls a new Global Event and a Class that added it prints its field in Play", async ({ page }) => {
    test.setTimeout(240_000);
    await openTestProject(page);

    // New Asset > Scripting > Global Event, then one Integer field named Points.
    await createContentBrowserAsset(page, "GlobalEvent", "Score");
    await openAssetFromBrowser(page, EVENT_PATH);
    await expect(page.getByTestId("global-event-details-panel")).toBeVisible({ timeout: 15_000 });
    await page.getByTestId("global-event-field-add").click();
    await page.getByTestId("global-event-field-add-menu").getByTestId("search-item-int").click();
    const fieldName = page.getByTestId("global-event-fields").getByRole("textbox");
    await fieldName.fill("Points");
    await fieldName.press("Enter");
    const preview = page.getByTestId("global-event-graph-panel");
    await expect(preview.locator(".react-flow__node")).toContainText("Global Score");
    await expect(preview.locator('[data-handleid="Points"]')).toHaveCount(1);
    const guid = await page.evaluate((path) => (globalThis as unknown as TestHost).__hapticTest.guidForPath(path), EVENT_PATH);
    expect(guid).toBeTruthy();

    // The Mannequin Class: Add Global Score, wired into a keyed Print.
    expect(await page.evaluate((graph) => (globalThis as unknown as TestHost).__hapticTest.setMainGraphContent(graph), {
      nodes: [{ id: "print", type: "debug.print", position: { x: 600, y: 0 }, data: { "default:key": "global-event", "default:duration": 30 } }],
      edges: [],
    } as SerializedGraph)).toBe(true);
    await openMainScene(page);
    await openAssetFromBrowser(page, GRAPH_PATH);
    const classWorkspace = page.getByTestId("document-workspace-graph");
    const classGraph = classWorkspace.getByTestId("graph-panel");
    await expect(classGraph.locator('.react-flow__node[data-id="print"]')).toBeVisible({ timeout: 15_000 });
    await addPaletteRow(page, classWorkspace, "Score", `globalEvent.event:${guid}`);
    const received = classGraph.locator(".react-flow__node").filter({ hasText: "Global Score" });
    await expect(received).toHaveCount(1);
    const print = classGraph.locator('.react-flow__node[data-id="print"]');
    await connect(received, "execOut", print, "execIn");
    await connect(received, "Points", print, "value");
    await expect(classGraph.locator(".react-flow__edge")).toHaveCount(2);

    // The main Scene's script: Begin Play, a Delay, then Call Global Score with Points 42.
    await openMainScene(page);
    const scene = await page.evaluate(() => (globalThis as unknown as TestHost).__hapticTest.activeSceneContent());
    expect(await page.evaluate((next) => (globalThis as unknown as TestHost).__hapticTest.setActiveSceneContent(next), {
      ...scene!,
      // The Scene begins before its actors: a short Delay lets the Mannequin begin, and so receive, first.
      script: {
        nodes: [
          { id: "begin", type: "flow.event.beginPlay", position: { x: 0, y: 0 }, data: {} },
          { id: "wait", type: "timers.delay", position: { x: 260, y: 0 }, data: { "default:duration": 0.2 } },
        ],
        edges: [{ id: "begin-wait", source: "begin", sourceHandle: "execOut", target: "wait", targetHandle: "execIn" }],
      },
    } as SerializedScene)).toBe(true);
    await selectSceneMode(page, "Script");
    const sceneWorkspace = page.getByTestId("document-workspace-scene");
    const sceneGraph = sceneWorkspace.getByTestId("graph-panel");
    await expect(sceneGraph.locator('.react-flow__node[data-id="begin"]')).toBeVisible({ timeout: 15_000 });
    await addPaletteRow(page, sceneWorkspace, "Call Global Score", `globalEvent.call:${guid}`);
    const call = sceneGraph.locator(".react-flow__node").filter({ hasText: "Call Global Score" });
    await expect(call).toHaveCount(1);
    await connect(sceneGraph.locator('.react-flow__node[data-id="wait"]'), "execOut", call, "execIn");
    await expect(sceneGraph.locator(".react-flow__edge")).toHaveCount(2);
    const points = call.getByRole("textbox", { name: "Points" });
    await points.fill("42");
    await points.press("Enter");

    await clickPlayAndWaitForOverlay(page);
    await expect(page.getByTestId("print-overlay")).toContainText("42", { timeout: 20_000 });
  });
});
