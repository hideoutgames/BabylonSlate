import { expect, test, type Locator, type Page } from "@playwright/test";
import type { SerializedGraph } from "../packages/core/src/index.ts";
import { openAssetFromBrowser, openTestProject } from "./open-test-project";

const GRAPH_PATH = "assets/Mannequin.class.hasset";
/** Where review screenshots go besides the test's own output, when the run names a folder. */
const SHOT_DIR = process.env.HAPTIC_E2E_SHOT_DIR;

/**
 * Begin Play wired to a Print, whose Key and Duration show inline value fields. The unwired Prints far below make the
 * graph large enough for compact drawing (40 nodes), without entering the view.
 */
const GRAPH: SerializedGraph = {
  nodes: [
    { id: "begin", type: "flow.event.beginPlay", position: { x: 0, y: 0 }, data: {} },
    { id: "print", type: "debug.print", position: { x: 520, y: 0 }, data: { "default:key": "Score" } },
    ...Array.from({ length: 38 }, (_, index) => ({
      id: `filler-${index}`, type: "debug.print", position: { x: (index % 8) * 520, y: 20_000 + Math.floor(index / 8) * 400 }, data: {},
    })),
  ],
  edges: [{ id: "wire", source: "begin", sourceHandle: "execOut", target: "print", targetHandle: "execIn" }],
};

type Point = { x: number; y: number };

async function openGraph(page: Page, graph: SerializedGraph = GRAPH, shownNode = "print"): Promise<Locator> {
  await openTestProject(page);
  const installed = await page.evaluate(async (next) => (
    globalThis as unknown as { __hapticTest: { setMainGraphContent: (graph: SerializedGraph) => Promise<boolean> } }
  ).__hapticTest.setMainGraphContent(next), graph);
  expect(installed).toBe(true);
  await openAssetFromBrowser(page, GRAPH_PATH);
  const editor = page.getByTestId("graph-editor");
  await expect(editor.locator(`.react-flow__node[data-id="${shownNode}"]`)).toBeVisible({ timeout: 15_000 });
  return editor;
}

/** What the canvas draws, in flow coordinates so zoom cancels out: the wire's two ends, the pins they meet, Print's box. */
function geometry(editor: Locator) {
  return editor.evaluate((root) => {
    const viewport = root.querySelector<HTMLElement>(".react-flow__viewport")!;
    const zoom = Number(/scale\(([^)]+)\)/.exec(viewport.style.transform)![1]);
    const origin = viewport.getBoundingClientRect();
    const toFlow = (x: number, y: number) => ({ x: (x - origin.left) / zoom, y: (y - origin.top) / zoom });
    const path = root.querySelector<SVGPathElement>('.react-flow__edge[data-id="wire"] path.react-flow__edge-path')!;
    const matrix = path.getScreenCTM()!;
    const screen = (point: DOMPoint) => toFlow(point.x * matrix.a + point.y * matrix.c + matrix.e, point.x * matrix.b + point.y * matrix.d + matrix.f);
    const pin = (selector: string, side: "left" | "right") => {
      const box = root.querySelector(selector)!.getBoundingClientRect();
      return toFlow(side === "left" ? box.left : box.right, box.top + box.height / 2);
    };
    const print = root.querySelector('.react-flow__node[data-id="print"]')!.getBoundingClientRect();
    return {
      zoom,
      detail: root.getAttribute("data-graph-detail"),
      wireStart: screen(path.getPointAtLength(0)),
      wireEnd: screen(path.getPointAtLength(path.getTotalLength())),
      sourcePin: pin('[data-id="begin"] [data-handleid="execOut"]', "right"),
      targetPin: pin('[data-id="print"] [data-handleid="execIn"]', "left"),
      printSize: { width: print.width / zoom, height: print.height / zoom },
      labelVisibility: getComputedStyle(root.querySelector('[data-id="print"] [data-pin-label="Key"]')!).visibility,
      fieldVisibility: getComputedStyle(root.querySelector('[data-id="print"] [data-pin-default="string"]')!).visibility,
      titleVisibility: getComputedStyle(root.querySelector('[data-id="print"] [data-node-title]')!).visibility,
    };
  });
}

function expectNear(actual: Point, expected: Point) {
  expect(Math.abs(actual.x - expected.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(actual.y - expected.y)).toBeLessThanOrEqual(1);
}

test.describe("zoomed far out", () => {
  test.use({ deviceScaleFactor: 2 });

  test("nodes stop drawing pin names and value fields, keep their boxes and pins, and draw them again zoomed back in", async ({ page }) => {
    test.setTimeout(120_000);
    const editor = await openGraph(page);
    const zoomOut = editor.getByRole("button", { name: "Zoom Out" });
    const zoomIn = editor.getByRole("button", { name: "Zoom In" });
    // Two nodes fit at the default zoom, 50%: pin names are 8 screen px, drawn.
    const full = await geometry(editor);
    expect(full.detail).toBe("full");
    expect(full.labelVisibility).toBe("visible");
    expect(full.fieldVisibility).toBe("visible");
    expectNear(full.wireStart, full.sourcePin);
    expectNear(full.wireEnd, full.targetPin);
    if (SHOT_DIR) await editor.screenshot({ path: `${SHOT_DIR}/graph-compact-full.png` });

    // 50% / 1.2 / 1.2 = 35%: under 5.6 screen px a name is not drawn.
    await zoomOut.click();
    await zoomOut.click();
    await expect(editor).toHaveAttribute("data-graph-detail", "compact");
    const compact = await geometry(editor);
    expect(compact.zoom).toBeLessThan(full.zoom);
    expect(compact.labelVisibility).toBe("hidden");
    expect(compact.fieldVisibility).toBe("hidden");
    expect(compact.titleVisibility).toBe("visible");
    // Nothing moved: the same node box, the same pins, and the wire still ends on them.
    expect(Math.abs(compact.printSize.width - full.printSize.width)).toBeLessThanOrEqual(1);
    expect(Math.abs(compact.printSize.height - full.printSize.height)).toBeLessThanOrEqual(1);
    expectNear(compact.sourcePin, full.sourcePin);
    expectNear(compact.targetPin, full.targetPin);
    expectNear(compact.wireStart, compact.sourcePin);
    expectNear(compact.wireEnd, compact.targetPin);
    if (SHOT_DIR) await editor.screenshot({ path: `${SHOT_DIR}/graph-compact-compact.png` });

    // Back in one step, to 42%: names are drawn again.
    await zoomIn.click();
    await expect(editor).toHaveAttribute("data-graph-detail", "full");
    const restored = await geometry(editor);
    expect(restored.labelVisibility).toBe("visible");
    expect(restored.fieldVisibility).toBe("visible");
    expectNear(restored.wireEnd, restored.targetPin);
  });

  test("a dragged wire hides every breakpoint tab until it ends", async ({ page }) => {
    test.setTimeout(120_000);
    const editor = await openGraph(page);
    const tab = editor.locator('[data-id="print"] .graph-breakpoint-tab');
    await expect(tab).toHaveCount(1);
    const display = () => tab.evaluate((element) => getComputedStyle(element).display);
    expect(await display()).not.toBe("none");
    const pin = (await editor.locator('[data-id="print"] [data-handleid="execOut"]').boundingBox())!;
    await page.mouse.move(pin.x + pin.width / 2, pin.y + pin.height / 2);
    await page.mouse.down();
    await page.mouse.move(pin.x + 200, pin.y + 120, { steps: 8 });
    await expect(editor).toHaveAttribute("data-wire-drag", "");
    expect(await display()).toBe("none");
    // Released on empty canvas the wire ends and Add Node opens for it; Escape closes that too.
    await page.mouse.up();
    await expect(editor).not.toHaveAttribute("data-wire-drag");
    await page.keyboard.press("Escape");
    await expect(editor.locator(".react-flow__connection-path")).toHaveCount(0);
    expect(await display()).not.toBe("none");
  });

  test("a wheel zoom at compact zoom draws each node as a plain box in its title colour, and everything again when it ends", async ({ page }) => {
    test.setTimeout(120_000);
    const editor = await openGraph(page);
    await editor.getByRole("button", { name: "Zoom Out" }).click();
    await editor.getByRole("button", { name: "Zoom Out" }).click();
    await expect(editor).toHaveAttribute("data-graph-detail", "compact");
    const look = () => editor.evaluate((root) => {
      const viewport = root.querySelector<HTMLElement>(".react-flow__viewport")!;
      const zoom = Number(/scale\(([^)]+)\)/.exec(viewport.style.transform)![1]);
      const origin = viewport.getBoundingClientRect();
      const box = root.querySelector<SVGRectElement>('.graph-gesture-boxes rect[data-role="debug"]');
      const rect = box?.getBoundingClientRect();
      return {
        gesture: root.hasAttribute("data-graph-gesture"),
        nodeLayer: getComputedStyle(root.querySelector(".react-flow__nodes")!).contentVisibility,
        titleColour: getComputedStyle(root.querySelector('[data-id="print"] [data-node-title]')!).backgroundColor,
        boxColour: box ? getComputedStyle(box).fill : null,
        boxes: root.querySelectorAll(".graph-gesture-boxes rect").length,
        box: rect ? { x: (rect.left - origin.left) / zoom, y: (rect.top - origin.top) / zoom, width: rect.width / zoom, height: rect.height / zoom } : null,
        wire: getComputedStyle(root.querySelector('.react-flow__edge[data-id="wire"]')!).visibility,
      };
    });
    const before = await geometry(editor);
    const drawn = await look();
    expect(drawn).toMatchObject({ gesture: false, nodeLayer: "visible", boxes: 40 });
    const printBox = await editor.locator('.react-flow__node[data-id="print"]').evaluate((node, zoom) => {
      const viewport = node.closest(".react-flow__viewport")!.getBoundingClientRect();
      const rect = node.getBoundingClientRect();
      return { x: (rect.left - viewport.left) / zoom, y: (rect.top - viewport.top) / zoom, width: rect.width / zoom, height: rect.height / zoom };
    }, before.zoom);
    if (SHOT_DIR) await editor.screenshot({ path: `${SHOT_DIR}/graph-gesture-before.png` });

    // A wheel zoom kept going: tiny ticks every 40 ms, in and out, so the gesture lasts while the page is inspected.
    const pane = (await editor.locator(".react-flow").boundingBox())!;
    await page.evaluate(({ x, y }) => {
      let tick = 0;
      const target = document.elementFromPoint(x, y)!;
      (window as unknown as { __wheel: number }).__wheel = window.setInterval(() => {
        tick += 1;
        target.dispatchEvent(new WheelEvent("wheel", { deltaY: tick % 2 ? 2 : -2, clientX: x, clientY: y, bubbles: true, cancelable: true }));
      }, 40);
    }, { x: pane.x + pane.width * 0.5, y: pane.y + pane.height * 0.75 });
    await expect(editor).toHaveAttribute("data-graph-gesture", "");
    const boxes = await look();
    // The node layer is skipped and every node (40) is a box; Print's box has its title colour, place and size.
    // (Boxes are built ahead while compact, undrawn; `boxes` counts them in either state.)
    expect(boxes).toMatchObject({ nodeLayer: "hidden", boxes: 40, boxColour: drawn.titleColour, wire: "visible" });
    for (const key of ["x", "y", "width", "height"] as const) {
      expect(Math.abs(boxes.box![key] - printBox[key])).toBeLessThanOrEqual(1);
    }
    if (SHOT_DIR) await editor.screenshot({ path: `${SHOT_DIR}/graph-gesture-during.png` });

    await page.evaluate(() => window.clearInterval((window as unknown as { __wheel: number }).__wheel));
    await expect(editor).not.toHaveAttribute("data-graph-gesture");
    expect(await look()).toMatchObject({ nodeLayer: "visible", gesture: false });
    const after = await geometry(editor);
    expectNear(after.wireEnd, after.targetPin);
    expectNear(after.targetPin, before.targetPin);
    expectNear(after.sourcePin, before.sourcePin);
    expect(Math.abs(after.printSize.width - before.printSize.width)).toBeLessThanOrEqual(1);
    if (SHOT_DIR) await editor.screenshot({ path: `${SHOT_DIR}/graph-gesture-after.png` });
  });
});

test.describe("pickers on nodes", () => {
  /** Begin Play wired to Set Input Mode (Scene & Layers by default), a second one set to Layers Only, and an unset Spawn Actor. */
  const PICKERS: SerializedGraph = {
    nodes: [
      { id: "begin", type: "flow.event.beginPlay", position: { x: 0, y: 0 }, data: {} },
      { id: "mode", type: "input.setInputMode", position: { x: 400, y: 0 }, data: {} },
      { id: "layers", type: "input.setInputMode", position: { x: 400, y: 200 }, data: { "default:mode": "Layers Only" } },
      { id: "spawn", type: "actor.spawn", position: { x: 400, y: 400 }, data: {} },
    ],
    edges: [{ id: "wire", source: "begin", sourceHandle: "execOut", target: "mode", targetHandle: "execIn" }],
  };

  test("an enum picker shows its whole label and the node grows to fit it, with its wires still on its pins", async ({ page }) => {
    test.setTimeout(120_000);
    const editor = await openGraph(page, PICKERS, "mode");
    const picker = (node: string) => editor.locator(`.react-flow__node[data-id="${node}"] [data-pin-default="enumRef"] [data-slot="select-value"]`);
    await expect(picker("mode")).toHaveText("Scene & Layers");
    await expect(picker("layers")).toHaveText("Layers Only");
    // The label is not cut short: its text fits the room it has.
    for (const node of ["mode", "layers"]) {
      const fits = await picker(node).locator("span").first().evaluate((label) => label.scrollWidth <= label.clientWidth);
      expect(fits, node).toBe(true);
    }
    // An unset Class pin reads None, not the base class.
    await expect(editor.locator('.react-flow__node[data-id="spawn"] [data-pin-default-sized] button')).toHaveText("None");
    // The wire still ends on the Exec pin of the widened node.
    const ends = await editor.evaluate((root) => {
      const path = root.querySelector<SVGPathElement>('.react-flow__edge[data-id="wire"] path.react-flow__edge-path')!;
      const end = path.getPointAtLength(path.getTotalLength());
      const matrix = path.getScreenCTM()!;
      const pin = root.querySelector('[data-id="mode"] [data-handleid="execIn"]')!.getBoundingClientRect();
      return { x: end.x * matrix.a + end.y * matrix.c + matrix.e, y: end.x * matrix.b + end.y * matrix.d + matrix.f, pinX: pin.left, pinY: pin.top + pin.height / 2 };
    });
    expect(Math.abs(ends.x - ends.pinX)).toBeLessThanOrEqual(1);
    expect(Math.abs(ends.y - ends.pinY)).toBeLessThanOrEqual(1);
    if (SHOT_DIR) await editor.screenshot({ path: `${SHOT_DIR}/graph-node-pickers.png` });
  });
});
