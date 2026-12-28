import { compileGraph } from "./compile";
import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { MATERIAL_PAYLOAD_VERSION } from "../packages/assets/src/migration";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { createDefaultMaterialDocument, type MaterialDocument } from "../packages/shader-graph/src/document";
import { openMinimalTestProject } from "./minimal-project";
import { openAssetFromBrowser } from "./open-test-project";

// The shapes' edges are checked by eye in these shots, so they are taken at the iPad's pixel ratio.
test.use({ deviceScaleFactor: 2, viewport: { width: 1440, height: 900 } });

/** Where the review screenshots go besides the test's own output, when the run names a folder. */
const SHOT_DIR = process.env.HAPTIC_E2E_SHOT_DIR;

async function shot(locator: Locator, name: string, testInfo: TestInfo) {
  await locator.screenshot({ path: testInfo.outputPath(`${name}.png`), animations: "disabled" });
  if (SHOT_DIR) await locator.screenshot({ path: `${SHOT_DIR}/${name}.png`, animations: "disabled" });
}

/** A point from the Preview's centre in its pixels, y up, as the shapes measure. */
type Offset = readonly [x: number, y: number];

interface ShapeCase {
  name: string;
  type: string;
  output: "fill" | "borderMask";
  defaults: Record<string, number[]>;
  /** Points the mask covers, and points it leaves out. */
  inside: readonly Offset[];
  outside: readonly Offset[];
}

/**
 * Each shape sits in a 200 × 200 pixel box at the Preview's centre (a Line from the lower left to the upper right about it), so
 * a stretched Preview does not stretch the shape and every point below is a hand-derived distance from its edge.
 */
const SHAPES: readonly ShapeCase[] = [
  // Corner up at (0, 100); the sides' midpoints are 86.6 from the centre, straight out to the right among them.
  { name: "Hexagon", type: "ui.polygon", output: "fill", defaults: { sides: [6] },
    inside: [[0, 0], [0, 90], [80, 0]], outside: [[95, 0], [-95, 0], [0, 105]] },
  // Turned a quarter clockwise: a corner points right, at (100, 0), and the opposite side is at x = -50.
  { name: "Triangle Turned Clockwise", type: "ui.polygon", output: "fill", defaults: { sides: [3], rotation: [90] },
    inside: [[0, 0], [90, 0], [-45, 0]], outside: [[-60, 0], [0, 90], [0, -90]] },
  // An 8-pixel border just inside the rounded octagon: its sides are 92.4 from the centre (22.5° off up for the first).
  { name: "Rounded Octagon Border", type: "ui.polygon", output: "borderMask", defaults: { sides: [8], radius: [20], border: [8] },
    inside: [[34, 82], [-34, -82], [82, -34]], outside: [[0, 0], [23, 55], [0, 110]] },
  // A point up at (0, 100); the inner corners are 50 from the centre, one straight down and one 36° clockwise of up.
  { name: "Star", type: "ui.star", output: "fill", defaults: { points: [5], innerRadius: [0.5] },
    inside: [[0, 0], [0, 90], [0, -40]], outside: [[0, -60], [41, 57], [-41, 57]] },
  // 12 pixels thick along y = x (seen y up): (0, 20) is 14.1 from it, and the round caps end 6 past (80, 80). Start and
  // End are in Element Position's frame, y down, so the up-right end is (80, -80).
  { name: "Line", type: "ui.line", output: "fill", defaults: { start: [-80, 80], end: [80, -80], thickness: [12] },
    inside: [[0, 0], [40, 40], [82, 82]], outside: [[0, 20], [40, -40], [87, 87]] },
];

function shapeMaterial(shape: ShapeCase): MaterialDocument {
  const doc = createDefaultMaterialDocument(shape.name, "ui");
  const at = (column: number, row: number) => ({ x: -1900 + column * 420, y: row * 220 });
  const node = (id: string, type: string, column: number, row: number, properties: Record<string, unknown> = {}) =>
    doc.nodes.push({ id, type, position: at(column, row), properties });
  const wire = (source: string, sourcePin: string, target: string, targetPin: string) =>
    doc.edges.push({ id: `${source}-${sourcePin}-${target}-${targetPin}`, sourceNodeId: source, sourcePinId: sourcePin, targetNodeId: target, targetPinId: targetPin });
  // Position from the Preview's centre: Element Position - Element Size / 2, plus half the box for a boxed shape.
  node("element", "input.ui", 0, 1);
  node("half", "math.multiply", 1, 2, { "default:b": [0.5] });
  node("centred", "math.subtract", 2, 1);
  wire("element", "elementSize", "half", "a");
  wire("element", "elementPosition", "centred", "a");
  wire("half", "out", "centred", "b");
  const boxed = shape.type !== "ui.line";
  if (boxed) {
    node("corner", "math.add", 3, 1, { "default:b": [100] });
    wire("centred", "out", "corner", "a");
  }
  const defaults = Object.fromEntries(Object.entries(shape.defaults).map(([pin, value]) => [`default:${pin}`, value]));
  node("shape", shape.type, 4, 1, boxed ? { "default:size": [200, 200], ...defaults } : defaults);
  wire(boxed ? "corner" : "centred", "out", "shape", "position");
  wire("shape", shape.output, "output", "opacity");
  return doc;
}

const fileOf = (shape: ShapeCase) => `assets/${shape.name.replace(/ /g, "")}.material.hasset`;

/** Brightness (0 to 255) of the Preview at each offset from its centre. */
async function brightnessAt(canvas: Locator, offsets: readonly Offset[]): Promise<number[]> {
  return canvas.evaluate((node: HTMLCanvasElement, points) => {
    const copy = document.createElement("canvas");
    copy.width = node.width;
    copy.height = node.height;
    const context = copy.getContext("2d")!;
    context.drawImage(node, 0, 0);
    return points.map(([x, y]) => {
      const [r, g, b] = context.getImageData(Math.round(copy.width / 2 + x), Math.round(copy.height / 2 - y), 1, 1).data;
      return (r! + g! + b!) / 3;
    });
  }, offsets as Offset[]);
}

async function openShape(page: Page, shape: ShapeCase): Promise<Locator> {
  await openAssetFromBrowser(page, fileOf(shape));
  // Every open Material keeps its tab mounted; the shown one is the visible one.
  const graph = page.getByTestId("material-graph-editor").filter({ visible: true });
  await expect(graph.locator('.react-flow__node[data-id="shape"]')).toBeVisible({ timeout: 15_000 });
  await compileGraph(page);
  await expect(graph.getByRole("button", { name: /\d+ Errors?/ })).toHaveCount(0);
  const canvas = page.getByTestId("material-preview-canvas").filter({ visible: true });
  await expect(canvas).toHaveAttribute("data-status", "ready", { timeout: 30_000 });
  return canvas;
}

test("draws Polygon, Star and Line in a User Interface Material with their sides, points, turn and border where they belong", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  const files = await minimalProjectFiles();
  for (const [index, shape] of SHAPES.entries()) {
    files.set(fileOf(shape), await encodeAssetDocument({
      guid: `00000000-0000-4000-8000-0000000000${String(60 + index)}`, type: "Material", name: shape.name,
      version: MATERIAL_PAYLOAD_VERSION, payload: shapeMaterial(shape) as unknown as Record<string, unknown>,
    }));
  }
  await openMinimalTestProject(page, files);
  for (const shape of SHAPES) {
    const canvas = await openShape(page, shape);
    // The canvas holds the Preview at device pixels, which the shapes measure in.
    await expect.poll(() => canvas.evaluate((node: HTMLCanvasElement) => Math.min(node.width, node.height)), {
      message: "the Preview is large enough for a 200 pixel shape",
    }).toBeGreaterThan(240);
    await expect.poll(async () => {
      const [inside, outside] = await Promise.all([brightnessAt(canvas, shape.inside), brightnessAt(canvas, shape.outside)]);
      return Math.min(...inside) - Math.max(...outside);
    }, { message: `${shape.name}: every inside point brighter than every outside point`, timeout: 15_000 }).toBeGreaterThan(150);
    const slug = shape.name.toLowerCase().replace(/ /g, "-");
    await shot(page.getByTestId("material-preview-panel").filter({ visible: true }), `ui-shape-${slug}-preview`, testInfo);
    await shot(page.getByTestId("material-graph-editor").filter({ visible: true }), `ui-shape-${slug}-graph`, testInfo);
  }
});
