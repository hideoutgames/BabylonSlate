import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import {
  classHeaderMeta, createActor, createDefaultScene, createMeshComponent, createDefaultSceneLayer, MAIN_SCENE_FILE, type SerializedActor, type SerializedComponent,
} from "../packages/core/src/index.ts";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { createDefaultMaterialDocument } from "../packages/shader-graph/src/document";
import { openMinimalTestProject } from "./minimal-project";
import { openAssetFromBrowser, waitForSceneViewportReady } from "./open-test-project";
import { clickPlayAndWaitForOverlay } from "./play";
import { placedInstanceRows } from "./class-instance";

const LAYER_FILE = "assets/Order.scenelayer.hasset";
const LAYER_GUID = "00000000-0000-4000-8000-000000000071";
const BADGE_GUID = "00000000-0000-4000-8000-000000000072";
const versions = createDefaultMigrationRegistry();
type Rgb = [number, number, number];
type Rgba = [number, number, number, number];

const RED: Rgb = [1, 0, 0], GREEN: Rgb = [0, 1, 0], BLUE: Rgb = [0, 0, 1], YELLOW: Rgb = [1, 1, 0];
const MAGENTA: Rgb = [1, 0, 1], CYAN: Rgb = [0, 1, 1], WHITE: Rgb = [1, 1, 1], ORANGE: Rgb = [1, 0.5, 0];

/** Z-Order is the negated local Z (`depthFromZOrder`). */
const depth = (order: number) => order === 0 ? 0 : -order;
/**
 * The cases below are laid out in steps of 100 layer pixels on the Fullscreen 1920 × 1080 design canvas: x, y and the
 * mappings' points are in steps, `transform` places them at step × 100 px.
 */
const STEP = 100;
const transform = (x: number, y: number, order = 0, sx = 1, sy = 1) => ({
  position: [x * STEP, y * STEP, depth(order)] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number],
  scale: [sx, sy, 1] as [number, number, number],
});
const tint = (color: Rgb, alpha = 1): Rgba => [...color, alpha];
/**
 * A solid square of `color`, `size` steps (100 px each) across, at component Z-Order `order`: a 2D Texture with no Texture draws
 * its Tint (a 2D Panel with no image draws nothing).
 */
const panel = (id: string, color: Rgb, size: number, order = 0, x = 0, y = 0, alpha = 1): SerializedComponent => ({
  id, classId: "2DTextureComponent", parentId: null, properties: { tint: tint(color, alpha) }, transform: transform(x, y, order, size, size),
});
/** An actor drawing one panel, at actor Z-Order `order`. */
const panelActor = (id: string, color: Rgb, size: number, order: number, x: number, y: number,
  extra: { parentId?: string; alpha?: number; button?: boolean; layoutSlot?: SerializedActor["layoutSlot"] } = {}) =>
  createActor(id, id, {
    classId: "SceneLayerActor", parentId: extra.parentId ?? null, transform: transform(x, y, order),
    ...(extra.layoutSlot ? { layoutSlot: extra.layoutSlot } : {}),
    components: [panel(`${id}-panel`, color, size, 0, 0, 0, extra.alpha ?? 1),
      ...(extra.button ? [{ id: `${id}-button`, classId: "2DButtonComponent", properties: {} }] : [])],
  });

type ExtraClass = { guid: string; name: string; graph: Record<string, unknown> };
type ExtraLayer = { guid: string; name: string; actors: SerializedActor[]; zOrder: number };

async function project(actors: SerializedActor[], badge = false, extra: { classes?: ExtraClass[]; layers?: ExtraLayer[] } = {}) {
  const files = await minimalProjectFiles();
  const classes: ExtraClass[] = [...(badge ? [{ guid: BADGE_GUID, name: "Badge", graph: { members: [], nodes: [], edges: [], components: [panel("badge-panel", ORANGE, 1.6)] } }] : []),
    ...(extra.classes ?? [])];
  for (const { guid, name, graph } of classes) {
    files.set(`assets/${name}.class.hasset`, await encodeAssetDocument({
      guid, type: "Class", name, version: versions.currentVersion("Class"), payload: graph,
    }, { parentClass: "SceneLayerActor", headerMeta: classHeaderMeta(graph as never) }));
  }
  const dependencies = classes.length ? { dependencies: classes.map((entry) => entry.guid) } : undefined;
  const layers: ExtraLayer[] = [{ guid: LAYER_GUID, name: "Order", actors, zOrder: 0 }, ...(extra.layers ?? [])];
  for (const entry of layers) {
    const layer = createDefaultSceneLayer();
    layer.actors = entry.actors;
    files.set(entry.guid === LAYER_GUID ? LAYER_FILE : `assets/${entry.name}.scenelayer.hasset`, await encodeAssetDocument({
      guid: entry.guid, type: "SceneLayer", name: entry.name, version: versions.currentVersion("SceneLayer"), payload: layer as unknown as Record<string, unknown>,
    }, dependencies));
  }
  const scene = createDefaultScene();
  scene.actors = scene.actors.filter((actor) => actor.id === scene.settings.defaultCameraActorId);
  scene.settings.environmentColor = [0, 0, 0];
  scene.settings.sceneLayers = layers.map((entry) => ({ assetGuid: entry.guid, zOrder: entry.zOrder, enabled: true }));
  files.set(MAIN_SCENE_FILE, await encodeAssetDocument({
    guid: "00000000-0000-4000-8000-000000000001", type: "Scene", name: "Main", version: versions.currentVersion("Scene"), payload: scene as unknown as Record<string, unknown>,
  }, { dependencies: layers.map((entry) => entry.guid) }));
  return files;
}

/** The average colour (0-255) of a 6 × 6 pixel square around each canvas fraction. */
const sample = (canvas: Locator, points: ReadonlyArray<{ u: number; v: number }>) => canvas.evaluate((node: HTMLCanvasElement, at) => {
  const copy = document.createElement("canvas");
  copy.width = node.width; copy.height = node.height;
  const context = copy.getContext("2d")!;
  context.drawImage(node, 0, 0);
  return at.map(({ u, v }) => {
    const pixels = context.getImageData(Math.floor(u * copy.width) - 3, Math.floor(v * copy.height) - 3, 6, 6).data;
    const rgb = [0, 0, 0];
    for (let i = 0; i < pixels.length; i += 4) for (let c = 0; c < 3; c++) rgb[c]! += pixels[i + c]! / 36;
    return rgb.map(Math.round);
  });
}, points);

const shot = (target: Locator, testInfo: TestInfo, name: string) =>
  target.screenshot({ path: process.env.HAPTIC_Z_ORDER_SHOTS ? `${process.env.HAPTIC_Z_ORDER_SHOTS}/${name}` : testInfo.outputPath(name) });

type ViewportHost = typeof globalThis & { __hapticViewportTest?: { actorCanvasFraction(actorId: string): { x: number; y: number } | null } };
/** Steps to canvas fractions in the Scene Layer tab, from where two actors at known positions draw. */
async function editorMapping(page: Page, a: { id: string; x: number; y: number }, b: { id: string; x: number; y: number }) {
  const at = (id: string) => page.evaluate((actorId) => (globalThis as ViewportHost).__hapticViewportTest?.actorCanvasFraction(actorId) ?? null, id);
  const fa = (await at(a.id))!, fb = (await at(b.id))!;
  const ku = (fb.x - fa.x) / (b.x - a.x), kv = (fb.y - fa.y) / (b.y - a.y);
  return (x: number, y: number) => ({ u: fa.x + (x - a.x) * ku, v: fa.y + (y - a.y) * kv });
}
/**
 * Steps to canvas fractions in Play: the Fullscreen 1920 × 1080 px design canvas, widened to the output. Play's canvas
 * starts at the drawing size of the editor's viewport and takes its own at its first resize, so the mapping waits until
 * the drawing size has the shape of the canvas's box: read before that, it puts every point in the wrong place.
 */
async function playMapping(canvas: Locator) {
  const shape = () => canvas.evaluate((node: HTMLCanvasElement) => ({ drawn: node.width / node.height, box: node.clientWidth / node.clientHeight }));
  await expect.poll(async () => { const { drawn, box } = await shape(); return Math.abs(drawn / box - 1); }, { timeout: 30_000 }).toBeLessThan(0.01);
  const aspect = (await shape()).drawn;
  const viewHeight = aspect >= 16 / 9 ? 1080 : 1920 / aspect, viewWidth = viewHeight * aspect;
  return (x: number, y: number) => ({ u: 0.5 + x * STEP / viewWidth, v: 0.5 - y * STEP / viewHeight });
}

const close = (actual: readonly number[], expected: readonly number[], tolerance = 40) =>
  actual.every((value, index) => Math.abs(value - expected[index]!) <= tolerance);
const rgb255 = (color: Rgb) => color.map((c) => Math.round(c * 255));

async function openLayerTab(page: Page) {
  await openAssetFromBrowser(page, LAYER_FILE);
  const workspace = page.getByTestId("document-workspace-scene-layer");
  await expect(workspace).toBeVisible();
  await waitForSceneViewportReady(page);
  return workspace.getByTestId("viewport-canvas");
}

test("an actor at a large, sparse Z-Order draws in front in the Scene Layer tab and in Play", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  // Z-Order 1, 2 and 99 with nothing between 2 and 99: the largest panel, at 99, must cover the others. Far from it,
  // Z-Order -5000 sits behind and 5000 in front of a panel at 0. Each takes taps (a 2D Button).
  const button = { button: true };
  await openMinimalTestProject(page, await project([
    panelActor("one", RED, 2, 1, 0, 0, button), panelActor("two", GREEN, 4, 2, 0, 0, button), panelActor("ninety-nine", BLUE, 6, 99, 0, 0, button),
    panelActor("far-back", YELLOW, 2, -5000, -6, 1, button), panelActor("zero-left", CYAN, 1, 0, -6, 1, button),
    panelActor("zero-right", CYAN, 2, 0, 6, -1, button), panelActor("far-front", MAGENTA, 1, 5000, 6, -1, button),
  ]));
  const points = [{ x: 0, y: 0, color: BLUE }, { x: -6, y: 1, color: CYAN }, { x: -6.8, y: 1, color: YELLOW }, { x: 6, y: -1, color: MAGENTA },
    { x: 6.8, y: -1, color: CYAN }];
  const viewport = await openLayerTab(page);
  const inEditor = await editorMapping(page, { id: "far-back", x: -6, y: 1 }, { id: "ninety-nine", x: 0, y: 0 });
  const expectColors = async (canvas: Locator, map: (x: number, y: number) => { u: number; v: number }) =>
    expect.poll(async () => (await sample(canvas, points.map((p) => map(p.x, p.y))))
      .every((actual, index) => close(actual, rgb255(points[index]!.color))), { timeout: 30_000 }).toBe(true);
  await expectColors(viewport, inEditor);
  await shot(viewport, testInfo, "z-order-1-2-99-editor.png");

  await clickPlayAndWaitForOverlay(page);
  const play = page.getByTestId("play-canvas");
  const inPlay = await playMapping(play);
  await expectColors(play, inPlay);
  await shot(play, testInfo, "z-order-1-2-99-play.png");
  // A tap takes the front actor first, wherever its Z-Order is: Play's pick walks the same order the frame draws.
  const size = await play.evaluate((node: HTMLCanvasElement) => ({ width: node.width, height: node.height }));
  const pickAt = (x: number, y: number) => ({ x: inPlay(x, y).u * size.width, y: inPlay(x, y).v * size.height });
  const hits = await page.evaluate((points) => (globalThis as unknown as {
    __hapticPlayTest: { sceneLayerPickHits(points: ReadonlyArray<{ x: number; y: number }>): string[][] };
  }).__hapticPlayTest.sceneLayerPickHits(points), [pickAt(0, 0), pickAt(-6, 1), pickAt(-6.8, 1), pickAt(6, -1)]);
  expect(hits.map((list) => list[0]?.split("/")[1]?.split(":").pop())).toEqual(["ninety-nine", "zero-left", "far-back", "far-front"]);
  await page.getByTestId("play-overlay-close").click();
});

test("an Outliner reorder changes which of two actors at the same Z-Order draws in front, in the tab and in Play", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  // Equal Z-Order: the actor later in the document draws in front, so moving Green above Red in the Outliner puts Red
  // in front at once, with no reload; undo and redo follow, and Play draws what the tab shows.
  await openMinimalTestProject(page, await project([
    panelActor("red", RED, 3, 0, -1, 0), panelActor("green", GREEN, 3, 0, 1, 0), panelActor("anchor", BLUE, 1, 0, 6, 2),
  ]));
  const viewport = await openLayerTab(page);
  const inEditor = await editorMapping(page, { id: "red", x: -1, y: 0 }, { id: "anchor", x: 6, y: 2 });
  const front = async (canvas: Locator, map: (x: number, y: number) => { u: number; v: number }, color: Rgb) =>
    expect.poll(async () => close((await sample(canvas, [map(0, 0)]))[0]!, rgb255(color)), { timeout: 15_000 }).toBe(true);
  await front(viewport, inEditor, GREEN);
  await shot(viewport, testInfo, "z-order-reorder-before-editor.png");

  // Drop Green on the top edge of Red's row: Green moves before Red in the document.
  const greenRow = page.getByTestId("tree-row-actor:green"), redRow = page.getByTestId("tree-row-actor:red");
  const from = (await greenRow.boundingBox())!, to = (await redRow.boundingBox())!;
  await page.mouse.move(from.x + 24, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + 24, to.y + 3, { steps: 8 });
  await expect(redRow).toHaveAttribute("data-drop-before", "true");
  await page.mouse.up();
  await expect.poll(async () => (await greenRow.boundingBox())!.y < (await redRow.boundingBox())!.y).toBe(true);
  await front(viewport, inEditor, RED);
  await shot(viewport, testInfo, "z-order-reorder-after-editor.png");

  await page.getByTestId("undo-document").click();
  await front(viewport, inEditor, GREEN);
  await page.getByTestId("redo-document").click();
  await front(viewport, inEditor, RED);

  await clickPlayAndWaitForOverlay(page);
  const play = page.getByTestId("play-canvas");
  await front(play, await playMapping(play), RED);
  await shot(play, testInfo, "z-order-reorder-after-play.png");
  await page.getByTestId("play-overlay-close").click();
});

const RAISER_GUID = "00000000-0000-4000-8000-000000000075";
const OVER_GUID = "00000000-0000-4000-8000-000000000076";
const graphNode = (id: string, type: string, data: Record<string, unknown> = {}, x = 0) => ({ id, type, data, position: { x, y: 0 } });
const graphEdge = (source: string, sourceHandle: string, target: string, targetHandle: string) =>
  ({ id: `${source}.${sourceHandle}>${target}.${targetHandle}`, source, sourceHandle, target, targetHandle });

test("a script's Set Actor Z-Order and Set Scene Layer Z-Order change what Play draws in front", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  // Raiser (red, Z-Order 1) sits behind Cover (green, 2). 3 s after Begin Play it sets its own Z-Order to 10, and 3 s
  // later its layer's Z-Order to 5, above the Over layer (1), whose blue panel otherwise covers this layer's yellow one.
  const raiser: ExtraClass = { guid: RAISER_GUID, name: "Raiser", graph: {
    members: [], components: [panel("raiser-panel", RED, 2)],
    nodes: [
      graphNode("begin", "flow.event.beginPlay"),
      graphNode("wait", "timers.delay", { "default:duration": 3 }, 120),
      graphNode("raise", "scene-layer.setActorZOrder", { "default:zOrder": 10 }, 250),
      graphNode("wait-again", "timers.delay", { "default:duration": 3 }, 370),
      graphNode("owning", "scene-layer.getOwningSceneLayer", {}, 250),
      graphNode("lift", "scene-layer.setSceneLayerZOrder", { "default:zOrder": 5 }, 500),
    ],
    edges: [graphEdge("begin", "execOut", "wait", "execIn"), graphEdge("wait", "execOut", "raise", "execIn"), graphEdge("raise", "execOut", "wait-again", "execIn"),
      graphEdge("wait-again", "execOut", "lift", "execIn"), graphEdge("owning", "out", "lift", "layer")],
  } };
  await openMinimalTestProject(page, await project([
    panelActor("cover", GREEN, 3, 2, -3, 0),
    createActor("raiser", "Raiser", { classId: "Raiser", transform: transform(-3, 0, 1), components: placedInstanceRows([panel("raiser-panel", RED, 2)]) }),
    panelActor("under", YELLOW, 3, 0, 3, 0),
  ], false, { classes: [raiser], layers: [{ guid: OVER_GUID, name: "Over", zOrder: 1, actors: [panelActor("over", BLUE, 3, 0, 3, 0)] }] }));
  const points = [{ x: -3, y: 0 }, { x: 3, y: 0 }];
  const expectFront = async (canvas: Locator, map: (x: number, y: number) => { u: number; v: number }, colors: Rgb[]) =>
    expect.poll(async () => (await sample(canvas, points.map((p) => map(p.x, p.y)))).every((actual, index) => close(actual, rgb255(colors[index]!))),
      { timeout: 30_000 }).toBe(true);
  // The tab runs no scripts: Cover is in front of Raiser, and this layer shows its own yellow panel.
  const viewport = await openLayerTab(page);
  await expectFront(viewport, await editorMapping(page, { id: "cover", x: -3, y: 0 }, { id: "under", x: 3, y: 0.0001 }), [GREEN, YELLOW]);
  await shot(viewport, testInfo, "z-order-script-editor.png");
  await clickPlayAndWaitForOverlay(page);
  const play = page.getByTestId("play-canvas");
  const inPlay = await playMapping(play);
  // Before the script runs (3 s): as authored, Cover in front and the Over layer on top.
  await expectFront(play, inPlay, [GREEN, BLUE]);
  await shot(play, testInfo, "z-order-script-play-before.png");
  // Set Actor Z-Order 10 brings Raiser in front of Cover; then Set Scene Layer Z-Order 5 puts this layer over Over.
  await expectFront(play, inPlay, [RED, BLUE]);
  await expectFront(play, inPlay, [RED, YELLOW]);
  await shot(play, testInfo, "z-order-script-play-after.png");
  await page.getByTestId("play-overlay-close").click();
});

const UNLIT_GUID = "00000000-0000-4000-8000-000000000073";
const LIT_GUID = "00000000-0000-4000-8000-000000000074";

test("a 3D mesh on a layer looks the same in its tab and in Play, with no Material, an unlit one or a lit one", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1600, height: 900 });
  // Layers are unlit: a lit surface Material shows its Base Color, an unlit one its Color, and a mesh with no Material
  // the engine default's grey checker, never black. A 3D mesh's unit is one layer pixel: the 150-unit box primitive at scale 2 draws a 300 px box.
  const box = (id: string, x: number, materialGuid: string | null) => {
    const mesh = createMeshComponent(`${id}-mesh`, "box");
    mesh.properties.materialGuid = materialGuid;
    return createActor(id, id, { classId: "SceneLayerActor", transform: transform(x, 0, 0, 2, 2), components: [{ ...mesh, transform: transform(0, 0) }] });
  };
  const files = await project([box("no-material", -5, null), box("unlit", 0, UNLIT_GUID), box("lit", 5, LIT_GUID)]);
  for (const [guid, name, shading, color] of [[UNLIT_GUID, "Unlit", "unlit", [1, 0.5, 0]], [LIT_GUID, "Lit", "pbr", [0.2, 0.4, 1]]] as const) {
    const document = createDefaultMaterialDocument(name);
    document.shadingModel = shading;
    document.nodes[0]!.properties.value = [...color];
    files.set(`assets/${name}.material.hasset`, await encodeAssetDocument({
      guid, type: "Material", name, version: versions.currentVersion("Material"), payload: document as unknown as Record<string, unknown>,
    }));
  }
  await openMinimalTestProject(page, files);
  const viewport = await openLayerTab(page);
  const inEditor = await editorMapping(page, { id: "no-material", x: -5, y: 0 }, { id: "lit", x: 5, y: 0.0001 });
  const points = [-5, 0, 5].map((x) => ({ x, y: 0 }));
  // Each face's mean over a square of ±0.6 steps (several checker cells), so the checker compares by its average.
  const faces = async (canvas: Locator, map: (x: number, y: number) => { u: number; v: number }) => {
    const rows = await Promise.all([-0.45, -0.15, 0.15, 0.45].flatMap((dy) => [-0.45, -0.15, 0.15, 0.45].map((dx) =>
      sample(canvas, points.map((p) => map(p.x + dx, p.y + dy))))));
    return points.map((_, index) => [0, 1, 2].map((c) => Math.round(rows.reduce((sum, row) => sum + row[index]![c]!, 0) / rows.length)));
  };
  const expected = { unlit: rgb255([1, 0.5, 0]), lit: rgb255([0.2, 0.4, 1]) };
  const looksRight = (colors: number[][]) => {
    const [checker, unlit, lit] = colors as [number[], number[], number[]];
    const grey = checker.every((c) => c >= 150 && c <= 215) && Math.max(...checker) - Math.min(...checker) <= 12;
    return grey && close(unlit, expected.unlit, 30) && close(lit, expected.lit, 40);
  };
  let editor: number[][] = [];
  await expect.poll(async () => looksRight(editor = await faces(viewport, inEditor)), { timeout: 30_000 }).toBe(true).catch(() => {});
  await shot(viewport, testInfo, "z-order-materials-editor.png");
  await clickPlayAndWaitForOverlay(page);
  const play = page.getByTestId("play-canvas");
  const inPlay = await playMapping(play);
  let played: number[][] = [];
  await expect.poll(async () => looksRight(played = await faces(play, inPlay)), { timeout: 30_000 }).toBe(true).catch(() => {});
  await shot(play, testInfo, "z-order-materials-play.png");
  await page.getByTestId("play-overlay-close").click();
  expect.soft(looksRight(editor), `tab ${JSON.stringify(editor)}`).toBe(true);
  expect.soft(looksRight(played), `Play ${JSON.stringify(played)}`).toBe(true);
  editor.forEach((inTab, index) => expect.soft(close(played[index]!, inTab, 24), `mesh ${index}: Play ${played[index]} matches the tab ${inTab}`).toBe(true));
});

/**
 * Each case sits in its own cell of a 5 × 2 grid (centres `CELLS`), with the colour that must be in front at each point.
 * At equal Z-Order the actor or component later in the document draws in front, translucent or opaque.
 */
const CELLS: ReadonlyArray<[number, number]> = [[-7.2, 2.5], [-3.6, 2.5], [0, 2.5], [3.6, 2.5], [7.2, 2.5], [-7.2, -2.5], [-3.6, -2.5], [0, -2.5], [3.6, -2.5], [7.2, -2.5]];
/** `color` must be in front (null: Play only has to match the tab); `not` must not be (and the two may differ). */
type Probe = { name: string; x: number; y: number; color: Rgb | null; not?: Rgb };

const CENTERED = { horizontalAlignment: "center", verticalAlignment: "center" } as const;

function parityFixture(): { actors: SerializedActor[]; probes: Probe[]; anchors: [{ id: string; x: number; y: number }, { id: string; x: number; y: number }] } {
  const actors: SerializedActor[] = [];
  const probes: Probe[] = [];
  const cell = (index: number) => CELLS[index]!;
  const probe = (name: string, index: number, dx: number, dy: number, color: Rgb | null) => {
    const [cx, cy] = cell(index);
    probes.push({ name, x: cx + dx, y: cy + dy, color });
  };
  // 0: equal Z-Order, opaque: the later actor is in front.
  {
    const [cx, cy] = cell(0);
    actors.push(panelActor("tie-first", RED, 2, 0, cx - 0.5, cy), panelActor("tie-second", GREEN, 2, 0, cx + 0.5, cy));
    probe("tie: later actor in front", 0, 0, 0, GREEN);
  }
  // 1: equal Z-Order, a translucent actor before an opaque one: the later, opaque one draws over it, and a translucent
  // one after an opaque one blends over it (hierarchy order, whatever each draws).
  {
    const [cx, cy] = cell(1);
    actors.push(panelActor("tie-translucent", YELLOW, 2, 0, cx - 0.5, cy + 0.6, { alpha: 0.5 }), panelActor("tie-opaque", CYAN, 2, 0, cx + 0.5, cy + 0.6));
    probe("tie: later opaque over earlier translucent", 1, 0, 0.6, CYAN);
    actors.push(panelActor("tie-opaque-first", CYAN, 1, 0, cx - 0.3, cy - 1), panelActor("tie-translucent-later", YELLOW, 1, 0, cx + 0.3, cy - 1, { alpha: 0.5 }));
    probe("tie: later translucent over earlier opaque", 1, 0, -1, [0.5, 1, 0.5]);
  }
  // 2: a child's Z-Order adds to its parent's: parent 3, child local -1 (2 in all) in front of an actor at 1.
  {
    const [cx, cy] = cell(2);
    // The parent draws nothing (a drawn panel would make it a slot parent, laying its child out in its cell).
    actors.push(createActor("parent", "parent", { classId: "SceneLayerActor", transform: transform(cx, cy, 3) }));
    actors.push(panelActor("child-front", GREEN, 1.4, -1, -0.5, 0, { parentId: "parent" }));
    actors.push(panelActor("child-back", MAGENTA, 1.4, -3, 0.5, 0, { parentId: "parent" }));
    actors.push(panelActor("between", BLUE, 2.6, 1, cx, cy));
    probe("child at 3 - 1 over an actor at 1", 2, -0.6, 0, GREEN);
    probe("actor at 1 over a child at 3 - 3", 2, 0.6, 0, BLUE);
  }
  // 3: components of one actor order by their own Z-Order, then by their order in the actor.
  {
    const [cx, cy] = cell(3);
    actors.push(createActor("components", "components", {
      classId: "SceneLayerActor", transform: transform(cx, cy, 0),
      components: [panel("c-high", RED, 1.6, 2, -0.4, 0.4), panel("c-low", BLUE, 1.6, 1, 0.4, 0.4),
        panel("c-tie-first", WHITE, 1.2, 0, -0.3, -0.6), panel("c-tie-second", GREEN, 1.2, 0, 0.3, -0.6)],
    }));
    probe("component Z-Order 2 over 1 listed later", 3, 0, 0.4, RED);
    probe("tie: later component in front", 3, 0, -0.6, GREEN);
  }
  // 4: a placed SceneLayerActor Class instance (Z-Order 2) between plain actors at 1 and 3.
  {
    const [cx, cy] = cell(4);
    actors.push(panelActor("below-instance", BLUE, 1.2, 1, cx - 0.8, cy));
    actors.push(createActor("badge", "Badge", { classId: "Badge", transform: transform(cx, cy, 2), components: placedInstanceRows([panel("badge-panel", ORANGE, 1.6)]) }));
    actors.push(panelActor("above-instance", GREEN, 1.2, 3, cx + 0.8, cy));
    probe("instance over actor at 1", 4, -0.5, 0, ORANGE);
    probe("actor at 3 over instance", 4, 0.5, 0, GREEN);
  }
  // 5: slotted children of an Overlay Box keep their Z-Order: the first child (2) over the second (1). Both are centred in it
  // (an Overlay Box places its children Left and Top by default).
  {
    const [cx, cy] = cell(5);
    actors.push(createActor("box", "box", {
      classId: "SceneLayerActor", transform: transform(cx, cy, 0),
      components: [{ id: "overlay", classId: "2DOverlayBoxComponent", parentId: null, properties: { widthMode: "fixed", heightMode: "fixed", width: 3 * STEP, height: 3 * STEP }, transform: transform(0, 0) }],
    }));
    actors.push(panelActor("slot-high", RED, 1.2, 2, 0, 0, { parentId: "box", layoutSlot: CENTERED }));
    actors.push(panelActor("slot-low", BLUE, 2, 1, 0, 0, { parentId: "box", layoutSlot: CENTERED }));
    probe("slotted Z-Order 2 over 1", 5, 0, 0, RED);
    probe("slotted lower child around it", 5, 0.8, 0, BLUE);
  }
  // 6: a translucent panel over an opaque one, and an opaque one over the translucent one.
  {
    const [cx, cy] = cell(6);
    actors.push(panelActor("opaque-under", BLUE, 2.4, 1, cx, cy));
    actors.push(panelActor("translucent", RED, 1.6, 2, cx, cy, { alpha: 0.5 }));
    actors.push(panelActor("opaque-over", GREEN, 0.6, 3, cx, cy));
    probe("translucent over opaque", 6, 0.55, 0, null);
    probe("opaque over translucent", 6, 0, 0, GREEN);
  }
  // 7: three panels of one look interleaved with another: batching must keep Z-Order (red 3 over green 2 over red 1).
  {
    const [cx, cy] = cell(7);
    actors.push(panelActor("batch-top", RED, 0.8, 3, cx, cy));
    actors.push(panelActor("batch-middle", GREEN, 1.8, 2, cx, cy));
    actors.push(panelActor("batch-bottom", RED, 2.8, 1, cx, cy));
    probe("batched red at 3 on top", 7, 0, 0, RED);
    probe("green at 2 over red at 1", 7, 0.7, 0, GREEN);
    probe("red at 1 outermost", 7, 1.2, 0, RED);
  }
  // 8: negative Z-Orders keep their order: -2 over -3.
  {
    const [cx, cy] = cell(8);
    actors.push(panelActor("negative-front", YELLOW, 1.2, -2, cx, cy));
    actors.push(panelActor("negative-back", MAGENTA, 2.4, -3, cx, cy));
    probe("-2 over -3", 8, 0, 0, YELLOW);
    probe("-3 around it", 8, 0.9, 0, MAGENTA);
  }
  // 9: the opaque actor listed first at a higher Z-Order stays over a later translucent one.
  {
    const [cx, cy] = cell(9);
    actors.push(panelActor("first-high", CYAN, 1.2, 2, cx, cy));
    actors.push(panelActor("later-low", RED, 2.4, 1, cx, cy, { alpha: 0.5 }));
    probe("earlier actor at 2 over later at 1", 9, 0, 0, CYAN);
  }
  // 10 (between the rows): a 3D box at Z-Order 0 draws over a 2D panel at Z-Order 5, in Play and in the tab alike.
  {
    actors.push(panelActor("panel-over-3d", BLUE, 1.6, 5, -7.2, 0));
    actors.push(createActor("box-3d", "box-3d", {
      classId: "SceneLayerActor", transform: transform(-7.2, 0, 0, 0.6, 0.6),
      components: [{ ...createMeshComponent("box-mesh", "box"), transform: transform(0, 0, 0, 1, 1) }],
    }));
    // Not blue: what the box itself shows differs (Play's layers have no lights).
    probes.push({ name: "3D box over a nearer 2D panel", x: -7.2, y: 0, color: null, not: BLUE });
    probes.push({ name: "2D panel around the box", x: -7.2 + 0.65, y: 0, color: BLUE });
  }
  return { actors, probes, anchors: [{ id: "tie-first", x: CELLS[0]![0] - 0.5, y: CELLS[0]![1] }, { id: "batch-top", x: CELLS[7]![0], y: CELLS[7]![1] }] };
}

test("a Scene Layer orders overlapping actors the same in its tab and in Play", async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1600, height: 900 });
  const fixture = parityFixture();
  await openMinimalTestProject(page, await project(fixture.actors, true));
  const viewport = await openLayerTab(page);
  const inEditor = await editorMapping(page, ...fixture.anchors);
  const read = async (canvas: Locator, map: (x: number, y: number) => { u: number; v: number }) =>
    sample(canvas, fixture.probes.map((probe) => map(probe.x, probe.y)));
  const settled = async (canvas: Locator, map: (x: number, y: number) => { u: number; v: number }) => {
    let last: number[][] = [];
    await expect.poll(async () => {
      last = await read(canvas, map);
      return fixture.probes.every((probe, index) => (!probe.color || close(last[index]!, rgb255(probe.color))) &&
        (!probe.not || !close(last[index]!, rgb255(probe.not))));
    }, { timeout: 20_000 }).toBe(true).catch(() => {});
    return last;
  };
  const editor = await settled(viewport, inEditor);
  await shot(viewport, testInfo, "z-order-parity-editor.png");
  await clickPlayAndWaitForOverlay(page);
  const play = page.getByTestId("play-canvas");
  const played = await settled(play, await playMapping(play));
  await shot(play, testInfo, "z-order-parity-play.png");
  await page.getByTestId("play-overlay-close").click();
  fixture.probes.forEach((probe, index) => {
    const inTab = editor[index]!, inPlay = played[index]!;
    if (probe.not) {
      expect.soft(close(inTab, rgb255(probe.not)), `${probe.name} (editor ${inTab})`).toBe(false);
      expect.soft(close(inPlay, rgb255(probe.not)), `${probe.name} (Play ${inPlay})`).toBe(false);
      return;
    }
    if (probe.color) {
      expect.soft(close(inTab, rgb255(probe.color)), `${probe.name} (editor ${inTab})`).toBe(true);
      expect.soft(close(inPlay, rgb255(probe.color)), `${probe.name} (Play ${inPlay})`).toBe(true);
    }
    expect.soft(close(inPlay, inTab, 24), `${probe.name}: Play ${inPlay} matches the tab ${inTab}`).toBe(true);
  });
});
