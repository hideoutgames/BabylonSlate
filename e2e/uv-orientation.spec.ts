import { writeFileSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  MAIN_SCENE_FILE, PROJECT_FILE, createActor, createDefaultScene, createDefaultSceneLayer, createMeshComponent,
  type SerializedComponent,
} from "../packages/core/src/index";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import type { runTriplanarProof } from "../apps/editor/src/testing/triplanar-proof";
import { createDefaultMaterialDocument, type MaterialDocument, type MaterialPreviewMesh } from "../packages/shader-graph/src/document";
import { openMinimalTestProject } from "./minimal-project";
import { openAssetFromBrowser, openContentBrowser, openMainScene, selectContentBrowserAssetsFolder } from "./open-test-project";
import { SOFTWARE_GL_ARGS } from "./software-gl";

/**
 * The engine's UV convention: V = 0 at the top of every engine-made surface, as in glTF and imported models, so an
 * image sampled through a Material with plain UVs is upright everywhere. Each surface draws a four-colour texture (and a
 * UV gradient) through such a Material, and each screen quadrant of it must show that quadrant of the image.
 */
test.use({ launchOptions: { args: SOFTWARE_GL_ARGS }, deviceScaleFactor: 1 });

/** Where the matrix and contact sheet go besides the test's own output, when the run names a folder. */
const SHOT_DIR = process.env.HAPTIC_E2E_SHOT_DIR;
const TEX = "00000000-0000-4000-8000-0000000002a1";
const SPRITE = "00000000-0000-4000-8000-0000000002a2";
const versions = createDefaultMigrationRegistry();

type Quadrant = "TL" | "TR" | "BL" | "BR";
/** The texture's quadrants as its file holds them, rows top to bottom: green | blue over red | yellow. */
const IMAGE: Record<Quadrant, string> = { TL: "green", TR: "blue", BL: "red", BR: "yellow" };
/** For a UV gradient (U, V, 0): red grows to the right and green downward on screen. */
const GRADIENT = { uRight: true, vDown: true } as const;

type Kind = "tex" | "uv" | "elementUv";
interface MaterialCase { key: string; domain: "surface" | "ui"; kind: Kind; mesh: MaterialPreviewMesh; guid: string }
const MATERIALS: readonly MaterialCase[] = [
  ...(["plane", "flat"] as const).map((mesh, index) =>
    ({ key: `surfTex-${mesh}`, domain: "surface" as const, kind: "tex" as const, mesh, guid: `00000000-0000-4000-8000-0000000002b${index}` })),
  // Curved and angled shapes show only part of the image: their UV gradient's direction is checked instead.
  ...(["flat", "cube", "sphere", "cylinder"] as const).map((mesh, index) =>
    ({ key: `surfUv-${mesh}`, domain: "surface" as const, kind: "uv" as const, mesh, guid: `00000000-0000-4000-8000-0000000002c${index + 5}` })),
  { key: "uiTex", domain: "ui", kind: "tex", mesh: "plane", guid: "00000000-0000-4000-8000-0000000002c1" },
  { key: "uiUv", domain: "ui", kind: "uv", mesh: "plane", guid: "00000000-0000-4000-8000-0000000002c2" },
  { key: "uiElementUv", domain: "ui", kind: "elementUv", mesh: "plane", guid: "00000000-0000-4000-8000-0000000002c3" },
];
const guidOf = (key: string) => MATERIALS.find((entry) => entry.key === key)!.guid;
const pathOf = (key: string) => `assets/${key}.material.hasset`;

function material({ key, domain, kind, mesh }: MaterialCase): MaterialDocument {
  const doc = createDefaultMaterialDocument(key, domain);
  if (domain === "surface") doc.shadingModel = "unlit";
  doc.twoSided = true;
  doc.preview = { mesh, customMeshGuid: null };
  const output = doc.nodes.find((node) => node.type.startsWith("output."))!;
  const pin = domain === "ui" ? "color" : "baseColor";
  const at = (x: number) => ({ x, y: 0 });
  if (kind === "tex") {
    doc.nodes = [output,
      { id: "tex", type: "param.texture", position: at(-700), properties: { textureGuid: TEX, name: "Tex" } },
      { id: "sample", type: "texture.sample", position: at(-350), properties: {} }];
    doc.edges = [
      { id: "e1", sourceNodeId: "tex", sourcePinId: "out", targetNodeId: "sample", targetPinId: "texture" },
      { id: "e2", sourceNodeId: "sample", sourcePinId: "rgb", targetNodeId: output.id, targetPinId: pin },
    ];
    return doc;
  }
  doc.nodes = [output,
    kind === "elementUv" ? { id: "uv", type: "input.ui", position: at(-1050), properties: {} } : { id: "uv", type: "input.uv", position: at(-1050), properties: {} },
    { id: "split", type: "vector.split", position: at(-700), properties: {} },
    { id: "combine", type: "vector.combine", position: at(-350), properties: {} }];
  doc.edges = [
    { id: "e1", sourceNodeId: "uv", sourcePinId: kind === "elementUv" ? "elementUv" : "uv", targetNodeId: "split", targetPinId: "value" },
    { id: "e2", sourceNodeId: "split", sourcePinId: "x", targetNodeId: "combine", targetPinId: "x" },
    { id: "e3", sourceNodeId: "split", sourcePinId: "y", targetNodeId: "combine", targetPinId: "y" },
    { id: "e4", sourceNodeId: "combine", sourcePinId: "xyz", targetNodeId: output.id, targetPinId: pin },
  ];
  return doc;
}

/** A 16 × 16 PNG of four solid quadrants (numeric fixture). */
async function quadrantPng(page: Page): Promise<Uint8Array> {
  return new Uint8Array(await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 16; canvas.height = 16;
    const c = canvas.getContext("2d")!;
    const fill = (x: number, y: number, rgb: string) => { c.fillStyle = rgb; c.fillRect(x, y, 8, 8); };
    fill(0, 0, "rgb(0,200,0)"); fill(8, 0, "rgb(0,0,220)"); fill(0, 8, "rgb(220,0,0)"); fill(8, 8, "rgb(230,230,0)");
    const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!)));
    return [...new Uint8Array(await blob.arrayBuffer())];
  }));
}

async function project(page: Page): Promise<Map<string, Uint8Array>> {
  const files = await minimalProjectFiles();
  const startup = JSON.parse(new TextDecoder().decode(files.get(PROJECT_FILE)!)).settings.startupSceneGuid as string;
  const png = await quadrantPng(page);
  const texture = { width: 16, height: 16, usage: "pixelArt", downsample: 1 };
  files.set("assets/Quad.hasset", await encodeAssetDocument({ guid: TEX, type: "Texture", name: "Quad", version: 1, payload: texture },
    { headerPayload: texture, extraChunks: [{ id: "pixels", kind: "pixels", mime: "image/png", data: png }] }));
  const sprite = { textureGuid: TEX, width: 16, height: 16, pivot: { x: 0.5, y: 0.5 } };
  files.set("assets/QuadSprite.sprite.hasset", await encodeAssetDocument({ guid: SPRITE, type: "Sprite", name: "QuadSprite",
    version: versions.currentVersion("Sprite"), payload: sprite }, { dependencies: [TEX] }));
  for (const entry of MATERIALS) {
    files.set(pathOf(entry.key), await encodeAssetDocument({ guid: entry.guid, type: "Material", name: entry.key,
      version: versions.currentVersion("Material"), payload: material(entry) as unknown as Record<string, unknown> },
    { dependencies: [TEX] }));
  }
  // A 2D scene (front-on orthographic): each primitive with the texture Material, a ground turned to face the
  // camera with its far (+Z) edge up, a 2D Texture and a Sprite.
  const scene = createDefaultScene("2d");
  scene.settings.grid.showGrid = false;
  const mesh = (id: string, kind: string, x: number, y: number, rotation: [number, number, number, number] = [0, 0, 0, 1], scale = 1) => {
    const component = createMeshComponent(`${id}-mesh`, kind);
    component.properties.materialGuid = guidOf(kind === "plane" || kind === "ground" ? "surfTex-plane" : "surfUv-flat");
    return createActor(id, id, { transform: { position: [x, y, 0], rotation, scale: [scale, scale, scale] }, components: [component] });
  };
  const half = Math.SQRT1_2;
  scene.actors.push(
    mesh("plane", "plane", -400, 200),
    mesh("box", "box", -200, 200),
    mesh("sphere", "sphere", 0, 200),
    mesh("cylinder", "cylinder", 200, 200),
    // -90° about X: the ground's +Z edge turns up and its top faces the camera.
    mesh("ground", "ground", 400, 200, [-half, 0, 0, half], 0.15),
    createActor("texture2d", "texture2d", { transform: { position: [-200, -100, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
      components: [{ id: "t", classId: "2DTextureComponent", properties: { textureGuid: TEX } }] }),
    createActor("sprite", "sprite", { transform: { position: [0, -100, 0], rotation: [0, 0, 0, 1], scale: [8, 8, 1] },
      components: [{ id: "s", classId: "SpriteComponent", properties: { assetGuid: SPRITE } }] }),
  );
  files.set(MAIN_SCENE_FILE, await encodeAssetDocument({ guid: startup, type: "Scene", name: "Main",
    version: versions.currentVersion("Scene"), payload: scene as unknown as Record<string, unknown> },
  { dependencies: [TEX, SPRITE, guidOf("surfTex-plane"), guidOf("surfUv-flat")] }));
  // A Scene Layer: User Interface Materials on a 2D Material, a 2D Panel and a 2D Button, a Texture-sourced 2D Panel
  // and a 2D Texture.
  const layer = createDefaultSceneLayer();
  const element = (id: string, x: number, y: number, components: SerializedComponent[]) =>
    createActor(id, id, { classId: "SceneLayerActor", transform: { position: [x, y, 0], rotation: [0, 0, 0, 1], scale: [2, 2, 1] }, components });
  layer.actors = [
    element("layerTex", -300, 150, [{ id: "m", classId: "2DMaterialComponent", properties: { materialGuid: guidOf("uiTex") } }]),
    element("layerUv", 0, 150, [{ id: "m", classId: "2DMaterialComponent", properties: { materialGuid: guidOf("uiUv") } }]),
    element("layerElementUv", 300, 150, [{ id: "m", classId: "2DMaterialComponent", properties: { materialGuid: guidOf("uiElementUv") } }]),
    element("panelMaterial", -300, -150, [{ id: "p", classId: "2DPanelComponent", properties: { source: "material", materialGuid: guidOf("uiTex") } }]),
    element("panelTexture", 0, -150, [{ id: "p", classId: "2DPanelComponent", properties: { source: "texture", textureGuid: TEX } }]),
    element("button", 300, -150, [{ id: "b", classId: "2DButtonComponent", properties: { normalMaterialGuid: guidOf("uiTex") } }]),
    element("layerTexture2d", 300, 0, [{ id: "t", classId: "2DTextureComponent", properties: { textureGuid: TEX } }]),
  ];
  files.set("assets/Hud.scenelayer.hasset", await encodeAssetDocument({ guid: "00000000-0000-4000-8000-0000000002d1", type: "SceneLayer", name: "Hud",
    version: versions.currentVersion("SceneLayer"), payload: layer as unknown as Record<string, unknown> },
  { dependencies: [TEX, guidOf("uiTex"), guidOf("uiUv"), guidOf("uiElementUv")] }));
  return files;
}

type Point = { x: number; y: number };

/** RGB at fractions (y down) of a PNG. */
async function pixelsOf(page: Page, png: Buffer, points: Point[]): Promise<number[][]> {
  return page.evaluate(async ([data, at]) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.width; canvas.height = image.height;
    const context = canvas.getContext("2d")!;
    context.drawImage(image, 0, 0);
    return at.map((p) => Array.from(context.getImageData(Math.floor(p.x * image.width), Math.floor(p.y * image.height), 1, 1).data.slice(0, 3)));
  }, [png.toString("base64"), points] as const);
}

/** A colour's name, with generous margins for software GL and sRGB encoding. */
function colourName([r, g, b]: number[]): string {
  const max = Math.max(r!, g!, b!);
  if (max < 60) return "dark";
  if (r! > 0.6 * max && g! > 0.6 * max && b! < 0.4 * max) return "yellow";
  if (g! >= max && r! < 0.5 * max && b! < 0.5 * max) return "green";
  if (b! >= max && r! < 0.5 * max && g! < 0.5 * max) return "blue";
  if (r! >= max && g! < 0.5 * max && b! < 0.5 * max) return "red";
  return `rgb(${r},${g},${b})`;
}

const matrix: Record<string, Record<string, string | boolean>> = {};
const QUADRANTS: readonly Quadrant[] = ["TL", "TR", "BL", "BR"];

/** How long a surface may take to show its image: on a slow software-GL runner the texture can arrive frames late. */
const DRAWN_WITHIN_MS = 30_000;

/** What one surface shows about `centre` (fractions of `png`), in the shape of `expected`. */
async function readSurface(page: Page, png: Buffer, expected: Record<Quadrant, string> | typeof GRADIENT, centre: Point, half: Point): Promise<Record<string, string | boolean>> {
  if ("uRight" in expected) {
    const [left, right, up, down] = await pixelsOf(page, png, [
      { x: centre.x - half.x, y: centre.y }, { x: centre.x + half.x, y: centre.y },
      { x: centre.x, y: centre.y - half.y }, { x: centre.x, y: centre.y + half.y },
    ]);
    return {
      // A few levels of margin: near full red or green the display encoding packs the steps close together.
      uRight: right![0]! > left![0]! + 3, vDown: down![1]! > up![1]! + 3,
      left: left!.join(","), right: right!.join(","), up: up!.join(","), down: down!.join(","),
    };
  }
  const at = (q: Quadrant) => ({ x: centre.x + (q.endsWith("L") ? -half.x : half.x), y: centre.y + (q.startsWith("T") ? -half.y : half.y) });
  const pixels = await pixelsOf(page, png, QUADRANTS.map(at));
  return Object.fromEntries(QUADRANTS.map((q, index) => [q, colourName(pixels[index]!)]));
}

/**
 * Records and checks one surface: the colour named at each screen quadrant for the four-colour image, or, for a UV
 * gradient, whether red grows to the right and green downward across the centre. `shoot` captures the surface again:
 * a live view is re-captured until it shows the expected reading or `DRAWN_WITHIN_MS` passes (the editor exposes no
 * signal for a sampled texture having reached the canvas), then the last reading is asserted as it is.
 */
async function check(page: Page, label: string, shoot: () => Promise<Buffer>, expected: Record<Quadrant, string> | typeof GRADIENT, centre: Point = { x: 0.5, y: 0.5 }, half: Point = { x: 0.25, y: 0.25 }) {
  const pick = (reading: Record<string, string | boolean>) =>
    "uRight" in expected ? { uRight: reading.uRight, vDown: reading.vDown } : reading;
  const deadline = Date.now() + DRAWN_WITHIN_MS;
  let png = await shoot();
  let reading = await readSurface(page, png, expected, centre, half);
  while (JSON.stringify(pick(reading)) !== JSON.stringify(expected) && Date.now() < deadline) {
    await page.waitForTimeout(500);
    png = await shoot();
    reading = await readSurface(page, png, expected, centre, half);
  }
  if (SHOT_DIR) writeFileSync(`${SHOT_DIR}/${label}.png`, png);
  matrix[label] = reading;
  expect.soft(pick(reading), label).toEqual(expected);
}

type ViewportProbe = {
  __hapticViewportTest: {
    actorCanvasFraction: (id: string) => Point | null;
    visualBounds2D: (ids: readonly string[]) => { minX: number; minY: number; maxX: number; maxY: number } | null;
    editorCameraZoom: () => { orthoHalfHeight: number } | null;
  };
};

/** The actor's centre and a quarter of its drawn size, as fractions of the viewport canvas. */
async function actorFrame(page: Page, canvas: Locator, id: string): Promise<{ centre: Point; half: Point } | null> {
  const box = await canvas.boundingBox();
  return page.evaluate(([actorId, aspect]) => {
    const probe = (globalThis as unknown as ViewportProbe).__hapticViewportTest;
    const centre = probe.actorCanvasFraction(actorId);
    const bounds = probe.visualBounds2D([actorId]);
    const zoom = probe.editorCameraZoom();
    if (!centre || !bounds || !zoom) return null;
    const height = 2 * zoom.orthoHalfHeight;
    return { centre, half: { x: (bounds.maxX - bounds.minX) / (height * aspect) / 4, y: (bounds.maxY - bounds.minY) / height / 4 } };
  }, [id, box ? box.width / box.height : 1] as const);
}

test("an image sampled through a Material with plain UVs is upright on every engine surface", async ({ page }, testInfo) => {
  test.setTimeout(420_000);
  await openMinimalTestProject(page, await project(page));
  // Material editor previews.
  for (const entry of MATERIALS) {
    await openAssetFromBrowser(page, pathOf(entry.key));
    const canvas = page.getByTestId("material-preview-canvas").filter({ visible: true });
    await expect(canvas).toHaveAttribute("data-status", "ready", { timeout: 60_000 });
    await page.waitForTimeout(2_000);
    // The 3D preview meshes fill less of the Preview: sample near the centre of the shape.
    const half = entry.mesh === "flat" || entry.domain === "ui" ? 0.25 : 0.05;
    await check(page, `preview-${entry.key}`, () => canvas.screenshot(), entry.kind === "tex" ? IMAGE : GRADIENT, undefined, { x: half, y: half });
  }
  // Thumbnails: the sphere for a Surface, the flat quad for a User Interface Material.
  await openContentBrowser(page);
  await selectContentBrowserAssetsFolder(page);
  const tile = (key: string) => page.locator(`[data-asset-path="${pathOf(key)}"]`);
  const thumbs = ["surfUv-flat", "uiTex", "uiUv"];
  await tile(thumbs[0]!).click();
  for (const key of thumbs.slice(1)) await tile(key).click({ modifiers: ["ControlOrMeta"] });
  await tile(thumbs[0]!).click({ button: "right" });
  await page.getByRole("menuitem", { name: /Generate Thumbnails?/ }).click();
  for (const key of thumbs) {
    const image = tile(key).locator("img");
    await expect(image).toBeVisible({ timeout: 60_000 });
    const data = await image.evaluate(async (element: HTMLImageElement) => {
      await element.decode();
      const canvas = document.createElement("canvas"); canvas.width = element.naturalWidth; canvas.height = element.naturalHeight;
      canvas.getContext("2d")!.drawImage(element, 0, 0);
      return canvas.toDataURL("image/png").slice("data:image/png;base64,".length);
    });
    const half = key.startsWith("ui") ? 0.25 : 0.08;
    const thumbnail = Buffer.from(data, "base64");
    await check(page, `thumb-${key}`, async () => thumbnail, key === "uiTex" ? IMAGE : GRADIENT, undefined, { x: half, y: half });
  }
  // The 2D scene.
  await openMainScene(page);
  const workspace = page.getByTestId("document-workspace-scene");
  await expect(workspace.getByTestId("viewport-panel")).toHaveAttribute("data-scene-ready", "true", { timeout: 60_000 });
  await page.waitForTimeout(2_000);
  const sceneCanvas = workspace.getByTestId("viewport-canvas");
  for (const id of ["plane", "box", "sphere", "cylinder", "ground", "texture2d", "sprite"]) {
    const frame = await actorFrame(page, sceneCanvas, id);
    expect.soft(frame, id).not.toBeNull();
    const gradient = id === "box" || id === "sphere" || id === "cylinder";
    if (frame) await check(page, `scene-${id}`, () => sceneCanvas.screenshot(), gradient ? GRADIENT : IMAGE, frame.centre, gradient ? { x: frame.half.x / 2, y: frame.half.y / 2 } : frame.half);
  }
  // The Scene Layer.
  await openAssetFromBrowser(page, "assets/Hud.scenelayer.hasset");
  const layer = page.getByTestId("document-workspace-scene-layer");
  await expect(layer.getByTestId("viewport-panel")).toHaveAttribute("data-scene-ready", "true", { timeout: 60_000 });
  await page.waitForTimeout(2_000);
  const layerCanvas = layer.getByTestId("viewport-canvas");
  const layerExpected: Record<string, Record<Quadrant, string> | typeof GRADIENT> = { layerUv: GRADIENT, layerElementUv: GRADIENT };
  for (const id of ["layerTex", "layerUv", "layerElementUv", "panelMaterial", "panelTexture", "button", "layerTexture2d"]) {
    const frame = await actorFrame(page, layerCanvas, id);
    expect.soft(frame, id).not.toBeNull();
    if (frame) await check(page, `layer-${id}`, () => layerCanvas.screenshot(), layerExpected[id] ?? IMAGE, frame.centre, frame.half);
  }
  writeFileSync(testInfo.outputPath("uv-orientation.json"), JSON.stringify(matrix, null, 2));
  if (SHOT_DIR) writeFileSync(`${SHOT_DIR}/uv-orientation.json`, JSON.stringify(matrix, null, 2));
});

test("Triplanar shows an image upright and the right way round on every side of a box", async ({ page }) => {
  await page.goto("/?test=1&triplanarProof=1");
  await page.waitForFunction(() => typeof (window as unknown as { __triplanarProof?: unknown }).__triplanarProof === "function");
  const sides = await page.evaluate(() => (window as unknown as { __triplanarProof: typeof runTriplanarProof }).__triplanarProof());
  const image = { TL: "green", TR: "blue", BL: "red", BR: "yellow" };
  expect(Object.fromEntries(sides.map(({ side, topLeft, topRight, bottomLeft, bottomRight }) =>
    [side, { TL: colourName(topLeft), TR: colourName(topRight), BL: colourName(bottomLeft), BR: colourName(bottomRight) }])))
    .toEqual({ "front (-Z)": image, "back (+Z)": image, "left (-X)": image, "right (+X)": image, "top (+Y)": image, "bottom (-Y)": image });
});
