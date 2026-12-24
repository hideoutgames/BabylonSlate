import { expect, test, type Locator, type Page } from "@playwright/test";
import type { SerializedGraph } from "../packages/core/src/index.ts";
import { graphDistanceScale } from "../packages/graph-ui/src/graph-distance-scale.ts";
import { openAssetFromBrowser, openTestProject } from "./open-test-project";
import { saveAllIfEnabled } from "./save-all";

const GRAPH_PATH = "assets/Mannequin.class.hasset";

async function center(locator: Locator): Promise<{ x: number; y: number }> {
  await expect(locator).toBeVisible();
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  return { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 };
}

/** The Node Connection Assistant's default Connection Distance (Pixels), at the default graph zoom. */
const ASSISTANT_DISTANCE_PX = 48;

/**
 * Where to drop the Destroy Actor title so both of its inputs land in reach of Spawn Actor's matching outputs:
 * the reach is the assistant distance scaled by the canvas zoom, and each input must sit at or right of its output.
 * The two pairs' offsets differ by the pins' layout, so the drop centres them on each other.
 */
async function nearDrop(page: Page, title: Locator): Promise<{ x: number; y: number }> {
  const editor = page.getByTestId("graph-editor");
  const pin = (node: string, handle: string) =>
    center(editor.locator(`[data-id="${node}"] [data-handleid="${handle}"]`));
  const [start, execOut, execIn, out, targetIn] = [
    await center(title),
    await pin("spawn", "execOut"),
    await pin("destroy", "execIn"),
    await pin("spawn", "out"),
    await pin("destroy", "target"),
  ];
  const zoom = await editor.locator(".react-flow__viewport").evaluate((viewport) =>
    Number(/scale\(([\d.]+)\)/.exec((viewport as HTMLElement).style.transform)?.[1]),
  );
  const reach = ASSISTANT_DISTANCE_PX * graphDistanceScale(zoom);
  // The data pair's offset minus the exec pair's, whatever the drop.
  const spread = {
    x: targetIn.x - execIn.x - (out.x - execOut.x),
    y: targetIn.y - execIn.y - (out.y - execOut.y),
  };
  const exec = { x: Math.max(0, -spread.x) + 2, y: -spread.y / 2 };
  for (const offset of [exec, { x: exec.x + spread.x, y: exec.y + spread.y }]) {
    expect(offset.x).toBeGreaterThanOrEqual(0);
    expect(Math.hypot(offset.x, offset.y), `pin pair offset within ${reach}px at zoom ${zoom}`).toBeLessThan(reach - 2);
  }
  return { x: start.x + execOut.x + exec.x - execIn.x, y: start.y + execOut.y + exec.y - execIn.y };
}

async function readSavedGraph(page: Page): Promise<SerializedGraph> {
  return page.evaluate(async (path) => {
    const bytes = await (
      globalThis as unknown as {
        __hapticTest: {
          readAssetChunk: (path: string, chunk: string) => Promise<Uint8Array>;
        };
      }
    ).__hapticTest.readAssetChunk(path, "document");
    return JSON.parse(new TextDecoder().decode(bytes)) as SerializedGraph;
  }, GRAPH_PATH);
}

test("nearby unused graph pins preview during a node drag and connect only on drop", async ({
  page,
}) => {
  await openTestProject(page);
  const graph: SerializedGraph = {
    nodes: [
      {
        id: "spawn",
        type: "actor.spawn",
        position: { x: 80, y: 80 },
        data: {},
      },
      {
        id: "destroy",
        type: "actor.destroy",
        position: { x: 2000, y: 80 },
        data: {},
      },
    ],
    edges: [],
  };
  const installed = await page.evaluate(async (next) => {
    return (
      globalThis as unknown as {
        __hapticTest: {
          setMainGraphContent: (graph: SerializedGraph) => Promise<boolean>;
        };
      }
    ).__hapticTest.setMainGraphContent(next);
  }, graph);
  expect(installed).toBe(true);
  await openAssetFromBrowser(page, GRAPH_PATH);
  const editor = page.getByTestId("graph-editor");
  const preview = editor.locator(".graph-proximity-preview");
  const edges = editor.locator(".react-flow__edge");
  const title = editor
    .locator('.react-flow__node[data-id="destroy"]')
    .getByText("Destroy Actor", { exact: true });
  const start = await center(title);
  const near = await nearDrop(page, title);
  await expect(preview).toHaveCount(0);

  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  // A sustained drag lets the document host echo intermediate position frames
  // before the node enters connection range, as it does during a long move.
  for (let step = 1; step <= 30; step++) {
    await page.mouse.move(
      start.x + (near.x - start.x) * step / 30,
      start.y + (near.y - start.y) * step / 30,
    );
    await page.evaluate(() => new Promise<void>((resolve) => {
      requestAnimationFrame(() => resolve());
    }));
  }
  await expect(preview).toHaveCount(2);
  await expect(preview.first()).toHaveCSS("opacity", "0.5");
  await expect(preview.first()).toHaveCSS("pointer-events", "none");
  await expect(edges).toHaveCount(0);

  // A suggestion is cancelled when the node is moved away before releasing it.
  await page.mouse.move(start.x, start.y, { steps: 10 });
  await expect(preview).toHaveCount(0);
  // Re-enter connection range without releasing and picking the node up again.
  await page.mouse.move(near.x, near.y, { steps: 30 });
  await expect(preview).toHaveCount(2);
  await page.mouse.move(start.x, start.y, { steps: 30 });
  await expect(preview).toHaveCount(0);
  await page.mouse.up();
  await expect(edges).toHaveCount(0);
  await saveAllIfEnabled(page);
  expect((await readSavedGraph(page)).edges).toEqual([]);

  const secondStart = await center(title);
  const secondNear = await nearDrop(page, title);
  await page.mouse.move(secondStart.x, secondStart.y);
  await page.mouse.down();
  await page.mouse.move(secondNear.x, secondNear.y, { steps: 30 });
  await expect(preview).toHaveCount(2);
  await expect(edges).toHaveCount(0);
  await page.mouse.up();
  await expect(preview).toHaveCount(0);
  await expect(edges).toHaveCount(2);
  await expect(page.getByTestId("save-all-project")).toBeEnabled();
  await saveAllIfEnabled(page);
  expect((await readSavedGraph(page)).edges).toEqual([
    expect.objectContaining({
      source: "spawn",
      sourceHandle: "execOut",
      target: "destroy",
      targetHandle: "execIn",
    }),
    expect.objectContaining({
      source: "spawn",
      sourceHandle: "out",
      target: "destroy",
      targetHandle: "target",
    }),
  ]);

  // A click whose pointer slips a few pixels is no drag: beside the pins it could reach, the node stays unwired.
  await editor.getByTestId("graph-break-links").click();
  await expect(edges).toHaveCount(0);
  const resting = await center(title);
  await page.mouse.move(resting.x, resting.y);
  await page.mouse.down();
  await page.mouse.move(resting.x + 3, resting.y + 1, { steps: 3 });
  await expect(preview).toHaveCount(0);
  await page.mouse.up();
  await expect(edges).toHaveCount(0);
  expect(await center(title)).toEqual(resting);
});
