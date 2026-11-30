import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import type { SerializedGraph } from "../packages/core/src/index.ts";
import { openAssetFromBrowser, openTestProject } from "./open-test-project";

// The layout is checked by eye in these shots, so they are taken at the iPad's pixel ratio.
test.use({ deviceScaleFactor: 2 });

const GRAPH_PATH = "assets/Mannequin.class.hasset";
/** Where the review screenshots go besides the test's own output, when the run names a folder. */
const SHOT_DIR = process.env.HAPTIC_E2E_SHOT_DIR;

type NodeBox = { x: number; y: number; width: number; height: number };

/** A node's box in flow coordinates: its translate and its unscaled size. */
async function flowBox(editor: Locator, id: string): Promise<NodeBox> {
  return editor.locator(`.react-flow__node[data-id="${id}"]`).evaluate((element: HTMLElement) => {
    const match = /translate\((-?[\d.]+)px,\s*(-?[\d.]+)px\)/.exec(element.style.transform);
    return { x: Number(match![1]), y: Number(match![2]), width: element.offsetWidth, height: element.offsetHeight };
  });
}

async function shot(editor: Locator, name: string, testInfo: TestInfo) {
  await editor.screenshot({ path: testInfo.outputPath(`${name}.png`), animations: "disabled" });
  if (SHOT_DIR) await editor.screenshot({ path: `${SHOT_DIR}/${name}.png`, animations: "disabled" });
}

async function installGraph(page: Page, graph: SerializedGraph): Promise<void> {
  const installed = await page.evaluate(async (next) => (
    globalThis as unknown as { __hapticTest: { setMainGraphContent: (graph: SerializedGraph) => Promise<boolean> } }
  ).__hapticTest.setMainGraphContent(next), graph);
  expect(installed).toBe(true);
}

test("Format lays out the chain of an event bound through a delegate wire below the node that binds it", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await openTestProject(page);
  // Begin Play → Set Timer By Event (Event ← On Timer's Output Delegate). On Timer → Print → Print.
  await installGraph(page, {
    nodes: [
      { id: "begin", type: "flow.event.beginPlay", position: { x: 0, y: 0 }, data: {} },
      { id: "timer", type: "timers.setTimerByEvent", position: { x: 900, y: 600 }, data: {} },
      { id: "onTimer", type: "flow.event.custom", position: { x: 1500, y: -300 }, data: { name: "OnTimer", pins: [] } },
      { id: "print1", type: "debug.print", position: { x: -500, y: 900 }, data: {} },
      { id: "print2", type: "debug.print", position: { x: 2100, y: 1500 }, data: {} },
    ],
    edges: [
      { id: "begin-timer", source: "begin", sourceHandle: "execOut", target: "timer", targetHandle: "execIn" },
      { id: "bind", source: "onTimer", sourceHandle: "OutputDelegate", target: "timer", targetHandle: "event" },
      { id: "on-print1", source: "onTimer", sourceHandle: "execOut", target: "print1", targetHandle: "execIn" },
      { id: "print1-print2", source: "print1", sourceHandle: "execOut", target: "print2", targetHandle: "execIn" },
    ],
  });
  await openAssetFromBrowser(page, GRAPH_PATH);
  const editor = page.getByTestId("graph-editor");
  await expect(editor.locator('.react-flow__node[data-id="print2"]')).toBeVisible({ timeout: 15_000 });
  await expect(editor.locator('.react-flow__edge[data-id="bind"]')).toHaveCount(1);
  await editor.getByRole("button", { name: "Size Graph To Fit" }).click();
  await shot(editor, "delegate-format-before", testInfo);

  // Nothing selected: Format lays out the whole graph.
  await editor.getByTestId("graph-format").click();
  // One change moves every node: wait for Begin Play's row to land.
  await expect.poll(async () => (await flowBox(editor, "timer")).y).toBe(0);
  await editor.getByRole("button", { name: "Size Graph To Fit" }).click();
  await shot(editor, "delegate-format-after", testInfo);

  const box = Object.fromEntries(
    await Promise.all(["begin", "timer", "onTimer", "print1", "print2"].map(async (id) => [id, await flowBox(editor, id)] as const)),
  );
  // Set Timer By Event continues Begin Play's row.
  expect(box.timer!.y).toBe(box.begin!.y);
  expect(box.timer!.x).toBeGreaterThan(box.begin!.x + box.begin!.width);
  // On Timer ends a column gap before Set Timer By Event, below its row, so its delegate wire runs left to right.
  expect(box.onTimer!.x + box.onTimer!.width + 120).toBe(box.timer!.x);
  expect(box.onTimer!.y).toBeGreaterThan(box.timer!.y + box.timer!.height);
  // Its chain runs on to the right along its row.
  for (const [before, after] of [["onTimer", "print1"], ["print1", "print2"]] as const) {
    expect(box[after]!.x).toBe(box[before]!.x + box[before]!.width + 120);
    expect(Math.abs(box[after]!.y - box[before]!.y)).toBeLessThan(box[before]!.height);
  }
  const boxes = Object.entries(box);
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const [aId, a] = boxes[i]!;
      const [bId, b] = boxes[j]!;
      const overlap = a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
      expect(overlap, `${aId} overlaps ${bId}`).toBe(false);
    }
  }
});
