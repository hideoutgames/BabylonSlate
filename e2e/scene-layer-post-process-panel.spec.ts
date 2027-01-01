import { expect, test, type Page } from "@playwright/test";
import {
  createActor, createDefaultScene, createDefaultSceneLayer, MAIN_CLASS_FILE, MAIN_SCENE_FILE, PROJECT_FILE, renderTransformOf,
  type ProjectDocument, type SerializedActor, type SerializedComponent,
} from "../packages/core/src/index.ts";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { createDefaultMaterialDocument } from "../packages/shader-graph/src/document";
import { openMinimalTestProject } from "./minimal-project";
import { openMainScene } from "./open-test-project";
import { clickPlayAndWaitForOverlay, openPlayTool, waitForPlayLoaded } from "./play";
import { SOFTWARE_GL_ARGS } from "./software-gl";
import { GAIN_GUID, PANEL_COMPONENT_ID, PANEL_STEPS_GRAPH } from "./scene-layer-post-process-panel-graph";
import { placedInstanceRows } from "./class-instance";

if (process.env.HAPTIC_RENDER_NATIVE_GPU !== "1" || process.env.CI)
  test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

const PLAIN_SCENE_GUID = "00000000-0000-4000-8000-000000000001";
const CLASS_GUID = "00000000-0000-4000-8000-000000000002";
const PANEL_SCENE_GUID = "00000000-0000-4000-8000-000000000061";
const PLAIN_LAYER_GUID = "00000000-0000-4000-8000-000000000062";
const PANEL_LAYER_GUID = "00000000-0000-4000-8000-000000000063";
const BLUE_GUID = "00000000-0000-4000-8000-000000000064";
const GREEN_GUID = "00000000-0000-4000-8000-000000000065";

type FrameHost = { __panelFrames: Record<string, ImageData> };

/** Copies the Play canvas into `name` and returns a hash of its bytes. */
const capture = (page: Page, name: string) => page.getByTestId("play-canvas").evaluate((canvas: HTMLCanvasElement, key) => {
  const copy = document.createElement("canvas");
  copy.width = canvas.width; copy.height = canvas.height;
  const context = copy.getContext("2d", { willReadFrequently: true })!;
  context.drawImage(canvas, 0, 0);
  const image = context.getImageData(0, 0, copy.width, copy.height);
  const host = globalThis as unknown as FrameHost;
  (host.__panelFrames ??= {})[key] = image;
  let hash = 2166136261;
  for (let index = 0; index < image.data.length; index += 1) hash = Math.imul(hash ^ image.data[index]!, 16777619);
  return `${image.width}x${image.height}:${hash >>> 0}`;
}, name);

/** Captures `name` until two reads in a row hold the same bytes and differ from `unlike` (when given). */
async function settledFrame(page: Page, name: string, unlike?: string): Promise<string> {
  let previous = "";
  let current = "";
  await expect.poll(async () => {
    current = await capture(page, name);
    const settled = current === previous && current !== unlike;
    previous = current;
    return settled;
  }, { timeout: 60_000, intervals: [250] }).toBe(true);
  return current;
}

/** The mean RGB of a 6 × 6 block of a captured frame at a fraction of its width and height. */
const sample = (page: Page, name: string, u: number, v: number) => page.evaluate(([key, x, y]) => {
  const image = (globalThis as unknown as FrameHost).__panelFrames[key as string]!;
  const left = Math.floor((x as number) * image.width) - 3, top = Math.floor((y as number) * image.height) - 3;
  const rgb = [0, 0, 0];
  for (let row = 0; row < 6; row += 1) for (let column = 0; column < 6; column += 1) {
    const offset = ((top + row) * image.width + left + column) * 4;
    for (let channel = 0; channel < 3; channel += 1) rgb[channel]! += image.data[offset + channel]! / 36;
  }
  return rgb;
}, [name, u, v] as const);

/**
 * How many pixels `frame` holds differently from `reference`, among the world's pixels (where `plain` equals the
 * world-only frame `world`) or, with `rightOf`, among every pixel right of that fraction of the width.
 */
const changedPixels = (page: Page, frame: string, reference: string, region: { world: [string, string] } | { rightOf: number }) =>
  page.evaluate(([test, against, area]) => {
    const frames = (globalThis as unknown as FrameHost).__panelFrames;
    const a = frames[test as string]!, b = frames[against as string]!;
    const scope = area as { world?: [string, string]; rightOf?: number };
    const plain = scope.world ? frames[scope.world[0]]!.data : null, world = scope.world ? frames[scope.world[1]]!.data : null;
    let counted = 0, changed = 0;
    for (let index = 0; index < a.data.length; index += 4) {
      if (plain && world) {
        let same = true;
        for (let channel = 0; channel < 4; channel += 1) if (plain[index + channel] !== world[index + channel]) same = false;
        if (!same) continue;
      } else if (((index / 4) % a.width) / a.width <= (scope.rightOf ?? 0)) continue;
      counted += 1;
      for (let channel = 0; channel < 4; channel += 1) if (a.data[index + channel] !== b.data[index + channel]) { changed += 1; break; }
    }
    return { counted, changed };
  }, [frame, reference, region] as const);

// Layer pixels: a Custom 3200 × 1800 canvas fitted to the screen, so x -1600..1600 spans the width of any screen at
// least 16:9 wide. The panel covers x -800..0 and y -300..300 (width fractions 0.25..0.5). Its child, a blue quad at Opacity 0.8,
// covers x -280..120: inside the panel at INSIDE, past its right edge at PAST_EDGE, where the panel cuts it off. A
// green quad beside it, under no panel, covers x 200..600 (SIDE). Everything right of RIGHT is outside the panel and its child.
const INSIDE = 0.45, PAST_EDGE = 0.52, SIDE = 0.62, RIGHT = 0.545, MIDDLE = 0.5;

test("A Post-Processing Panel without a Material draws as a plain parent; with one it grades only its clipped rectangle, under the shared stack", async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error" && /webgl|shader|glsl|gl_invalid|program|compile/i.test(message.text())) errors.push(message.text());
  });
  const files = await minimalProjectFiles();
  const versions = createDefaultMigrationRegistry();
  const material = async (guid: string, name: string, color: [number, number, number]) => {
    const document = createDefaultMaterialDocument(name, "ui");
    document.nodes[0]!.properties.value = color;
    files.set(`assets/${name}.material.hasset`, await encodeAssetDocument({
      guid, type: "Material", name, version: versions.currentVersion("Material"), payload: document as unknown as Record<string, unknown>,
    }));
  };
  await material(BLUE_GUID, "Blue", [0, 0, 1]);
  await material(GREEN_GUID, "Green", [0, 1, 0]);
  // A post-process pass that scales colour and alpha by Gain (0.5): transparent pixels stay transparent.
  const gain = createDefaultMaterialDocument("Gain", "postProcess");
  gain.nodes.push(
    { id: "gain", type: "param.float", position: { x: 0, y: 0 }, properties: { name: "Gain", value: [0.5] } },
    { id: "multiply", type: "math.multiply", position: { x: 0, y: 0 }, properties: {} },
  );
  gain.edges = gain.edges.filter((entry) => entry.id !== "e-scene-output");
  gain.edges.push(
    { id: "color", sourceNodeId: "sceneColor", sourcePinId: "color", targetNodeId: "multiply", targetPinId: "a" },
    { id: "gain", sourceNodeId: "gain", sourcePinId: "out", targetNodeId: "multiply", targetPinId: "b" },
    { id: "out", sourceNodeId: "multiply", sourcePinId: "out", targetNodeId: "output", targetPinId: "color" },
  );
  files.set("assets/Gain.material.hasset", await encodeAssetDocument({
    guid: GAIN_GUID, type: "Material", name: "Gain", version: versions.currentVersion("Material"), payload: gain as unknown as Record<string, unknown>,
  }));

  const quad = (id: string, materialGuid: string, scale: [number, number], opacity = 1): SerializedComponent =>
    ({ id, classId: "2DMaterialComponent", properties: { materialGuid, opacity }, transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [scale[0], scale[1], 1] } });
  const placed = (position: [number, number], scale: [number, number]) =>
    ({ position: [position[0], position[1], 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [scale[0], scale[1], 1] as [number, number, number] });
  // The panel actor's Class: a Post-Processing Panel without a Material, which its graph reaches, and the steps graph.
  // Play draws a layer document's actors with the components the document holds (the editor copies a Class's
  // components into its instances), so the instance carries the same panel.
  const postProcessingPanel: SerializedComponent =
    { id: PANEL_COMPONENT_ID, classId: "2DPostProcessingPanelComponent", properties: { enabled: true, materialGuid: null } };
  files.set(MAIN_CLASS_FILE, await encodeAssetDocument({
    guid: CLASS_GUID, type: "Class", name: "Main", version: versions.currentVersion("Class"),
    payload: { ...PANEL_STEPS_GRAPH, components: [postProcessingPanel] } as unknown as Record<string, unknown>,
  }, { parentClass: "SceneLayerActor", dependencies: [GAIN_GUID] }));
  /** The same actors in both layers; only the frame differs: a plain parent, or the panel Class. */
  const actors = (frameClass: string): SerializedActor[] => [
    // Scale 8 × 6 (800 × 600 px) is the panel's size. The icon is 400 × 300 px with its centre 320 px right of the
    // frame's: under the empty frame it inherits half the frame's scale; under the panel, which places it as a slot, it
    // has its own size and a Left margin of 520 px, so both layers draw it in the same place.
    createActor("frame", "Frame", { classId: frameClass, transform: placed([-400, 0], [8, 6]),
      components: frameClass === "main" ? placedInstanceRows([postProcessingPanel]) : [] }),
    createActor("icon", "Icon", { classId: "SceneLayerActor", parentId: "frame",
      transform: frameClass === "main" ? placed([0, 0], [4, 3]) : placed([40, 0], [0.5, 0.5]),
      // Its Min Width keeps it past the panel's right edge (a placed child is otherwise at most its cell), and Center its own height.
      layoutSlot: { horizontalAlignment: "left", verticalAlignment: "center", paddingLeft: 520, paddingRight: 0, paddingTop: 0, paddingBottom: 0 },
      layoutSize: { minWidth: 400 },
      components: [quad("blue", BLUE_GUID, [1, 1], 0.8)] }),
    createActor("side", "Side", { classId: "SceneLayerActor", transform: placed([400, 0], [1, 1]), components: [quad("green", GREEN_GUID, [4, 3])] }),
    // Editor Play loads the Materials a layer's components name, not one a script names first: a switched-off panel
    // with nothing under it names Gain in both layers, so the script's Material is loaded. It draws nothing.
    createActor("spare", "Spare", { classId: "SceneLayerActor", transform: placed([1200, 600], [1, 1]),
      components: [{ id: "spare-panel", classId: "2DPostProcessingPanelComponent", properties: { enabled: false, materialGuid: GAIN_GUID } }] }),
  ];
  const layer = async (guid: string, name: string, frameClass: string, dependencies: string[]) => {
    const document = createDefaultSceneLayer();
    document.settings.canvas = { ...document.settings.canvas, sizeMode: "custom", customSizePx: { width: 3200, height: 1800 } };
    document.actors = actors(frameClass);
    files.set(`assets/${name}.scenelayer.hasset`, await encodeAssetDocument({
      guid, type: "SceneLayer", name, version: versions.currentVersion("SceneLayer"), payload: document as unknown as Record<string, unknown>,
    }, { dependencies }));
  };
  await layer(PLAIN_LAYER_GUID, "Plain", "SceneLayerActor", [BLUE_GUID, GREEN_GUID, GAIN_GUID]);
  await layer(PANEL_LAYER_GUID, "Paneled", "main", [CLASS_GUID, BLUE_GUID, GREEN_GUID, GAIN_GUID]);
  const scene = async (guid: string, file: string, name: string, layerGuid: string) => {
    const document = createDefaultScene();
    document.actors = document.actors.filter((actor) => actor.id === document.settings.defaultCameraActorId);
    // A grey world, so a blend that darkens or tints it shows.
    document.settings.environmentColor = [0.25, 0.25, 0.25];
    document.settings.sceneLayers = [{ assetGuid: layerGuid, zOrder: 1, enabled: true }];
    files.set(file, await encodeAssetDocument({
      guid, type: "Scene", name, version: versions.currentVersion("Scene"), payload: document as unknown as Record<string, unknown>,
    }, { dependencies: [layerGuid] }));
  };
  await scene(PLAIN_SCENE_GUID, MAIN_SCENE_FILE, "Main", PLAIN_LAYER_GUID);
  await scene(PANEL_SCENE_GUID, "assets/Paneled.scene.hasset", "Paneled", PANEL_LAYER_GUID);

  await openMinimalTestProject(page, files);
  await openMainScene(page);
  await clickPlayAndWaitForOverlay(page);
  const canvas = page.getByTestId("play-canvas");
  const isBlue = (rgb: number[]) => rgb[2]! > 200 && rgb[0]! < 70 && rgb[1]! < 70;
  const isGreen = (rgb: number[]) => rgb[1]! > 200 && rgb[0]! < 40 && rgb[2]! < 40;
  await expect.poll(async () => {
    await capture(page, "plain");
    return isBlue(await sample(page, "plain", INSIDE, MIDDLE)) && isBlue(await sample(page, "plain", PAST_EDGE, MIDDLE)) &&
      isGreen(await sample(page, "plain", SIDE, MIDDLE));
  }, { timeout: 60_000 }).toBe(true);
  // The plain parent's layer.
  const plain = await settledFrame(page, "plain");

  await openPlayTool(page, "console");
  const command = async (line: string) => {
    await page.getByTestId("debug-console-input").fill(line);
    await page.getByTestId("debug-console-submit").click();
    await expect(page.getByTestId("debug-console-input")).toHaveValue("");
  };
  // The world alone, for the pixels outside every layer.
  await command("scenelayers off");
  // Kept by its hash: capturing "world" again once the layers are back would overwrite the world-only frame.
  const world = await settledFrame(page, "world", plain);
  await command("scenelayers on");
  expect(await settledFrame(page, "plain-again", world)).toBe(plain);

  // (a) The same layer with the frame a Post-Processing Panel without a Material: byte for byte the plain parent's.
  await command(`changescene ${PANEL_SCENE_GUID}`);
  await page.getByTestId("debug-console").getByRole("button", { name: "Close", exact: true }).click();
  // The panel layer's actor began play: the new Scene and its layer are up.
  await expect(page.getByTestId("print-overlay")).toContainText("Panel ready", { timeout: 60_000 });
  await waitForPlayLoaded(page, 60_000);
  await expect.poll(() => capture(page, "panel-plain"), { timeout: 60_000, intervals: [250] }).toBe(plain);
  expect(await settledFrame(page, "panel-plain")).toBe(plain);

  const step = async (text: string) => {
    await canvas.focus();
    await expect(canvas).toBeFocused();
    await page.keyboard.press("KeyN");
    await expect(page.getByTestId("print-overlay")).toContainText(text, { timeout: 30_000 });
  };
  const worldUnchanged = async (frame: string) => expect((await changedPixels(page, frame, "world", { world: ["plain", "world"] })).changed).toBe(0);
  const rightUnchanged = async (frame: string) => {
    const right = await changedPixels(page, frame, "plain", { rightOf: RIGHT });
    expect(right.counted).toBeGreaterThan(0);
    expect(right.changed).toBe(0);
  };
  const near = (a: number[], b: number[]) => a.every((value, channel) => Math.abs(value - b[channel]!) <= 2);

  // (b) The Material at Gain 0.5: the panel's content is graded and cut to its rectangle; nothing else changes.
  await step("Material set");
  const graded = await settledFrame(page, "graded", plain);
  const plainInside = await sample(page, "plain", INSIDE, MIDDLE);
  const gradedInside = await sample(page, "graded", INSIDE, MIDDLE);
  expect(plainInside[2]! - gradedInside[2]!).toBeGreaterThan(40);
  expect(gradedInside[2]!).toBeGreaterThan(gradedInside[1]! + 40);
  // Past the panel's edge the child is gone: the world shows there.
  expect(near(await sample(page, "graded", PAST_EDGE, MIDDLE), await sample(page, "world", PAST_EDGE, MIDDLE))).toBe(true);
  await worldUnchanged("graded");
  await rightUnchanged("graded");

  // (c) A live parameter write through the panel's Material Object: Gain 1 draws the content at full strength.
  await step("Gain written");
  const written = await settledFrame(page, "written", graded);
  const writtenInside = await sample(page, "written", INSIDE, MIDDLE);
  expect(writtenInside[2]! - gradedInside[2]!).toBeGreaterThan(40);
  // As see-through as without the panel: its image is composited once, not by its alpha twice.
  expect(near(writtenInside, plainInside), `${writtenInside} against ${plainInside}`).toBe(true);
  await worldUnchanged("written");
  await rightUnchanged("written");

  // (d) The shared Scene Layer stack (the same Gain 0.5 pass) runs over the whole layer, the panel's result included.
  await step("Pass registered");
  await settledFrame(page, "stacked", written);
  const plainSide = await sample(page, "plain", SIDE, MIDDLE);
  const stackedSide = await sample(page, "stacked", SIDE, MIDDLE);
  expect(plainSide[1]! - stackedSide[1]!).toBeGreaterThan(40);
  const stackedInside = await sample(page, "stacked", INSIDE, MIDDLE);
  expect(writtenInside[2]! - stackedInside[2]!).toBeGreaterThan(40);
  await worldUnchanged("stacked");

  await canvas.screenshot({ path: testInfo.outputPath("scene-layer-post-process-panel.png") });
  await page.getByTestId("play-overlay-close").click();
  expect(errors).toEqual([]);
});

const TINT_GUID = "00000000-0000-4000-8000-000000000066";
const WHITE_GUID = "00000000-0000-4000-8000-000000000067";
const TURNED_LAYER_GUID = "00000000-0000-4000-8000-000000000068";
const UPRIGHT_LAYER_GUID = "00000000-0000-4000-8000-000000000069";
const UPRIGHT_SCENE_GUID = "00000000-0000-4000-8000-00000000006a";

test.describe("a Post-Processing Panel under a Render Transform", () => {
  test.use({ deviceScaleFactor: 2 });

  test("tints the turned rectangle as one picture with its content, not the upright one", async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const files = await minimalProjectFiles();
    const versions = createDefaultMigrationRegistry();
    const white = createDefaultMaterialDocument("White", "ui");
    white.nodes[0]!.properties.value = [1, 1, 1];
    files.set("assets/White.material.hasset", await encodeAssetDocument({
      guid: WHITE_GUID, type: "Material", name: "White", version: versions.currentVersion("Material"), payload: white as unknown as Record<string, unknown>,
    }));
    // A strong colour pass: colour times (1, 0.15, 0.15), alpha kept.
    const tint = createDefaultMaterialDocument("Tint", "postProcess");
    tint.nodes.push(
      { id: "tint", type: "param.vec4", position: { x: 0, y: 0 }, properties: { name: "Tint", value: [1, 0.15, 0.15, 1] } },
      { id: "multiply", type: "math.multiply", position: { x: 0, y: 0 }, properties: {} },
    );
    tint.edges = tint.edges.filter((entry) => entry.id !== "e-scene-output");
    tint.edges.push(
      { id: "color", sourceNodeId: "sceneColor", sourcePinId: "color", targetNodeId: "multiply", targetPinId: "a" },
      { id: "tint", sourceNodeId: "tint", sourcePinId: "out", targetNodeId: "multiply", targetPinId: "b" },
      { id: "out", sourceNodeId: "multiply", sourcePinId: "out", targetNodeId: "output", targetPinId: "color" },
    );
    files.set("assets/Tint.material.hasset", await encodeAssetDocument({
      guid: TINT_GUID, type: "Material", name: "Tint", version: versions.currentVersion("Material"), payload: tint as unknown as Record<string, unknown>,
    }));
    // An 800 × 600 px panel at the centre of a 3200 × 1800 px canvas, filled by a white child it places; one layer turns it 30°.
    const layer = async (guid: string, name: string, rotation: number) => {
      const document = createDefaultSceneLayer();
      document.settings.canvas = { ...document.settings.canvas, sizeMode: "custom", customSizePx: { width: 3200, height: 1800 } };
      document.actors = [
        { ...createActor("panel", "Panel", { classId: "SceneLayerActor", transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [8, 6, 1] },
          components: [{ id: "pp", classId: "2DPostProcessingPanelComponent", properties: { enabled: true, materialGuid: TINT_GUID } }] }),
        ...(rotation ? { renderTransform: renderTransformOf({ rotation }) } : {}) },
        createActor("fill", "Fill", { classId: "SceneLayerActor", parentId: "panel",
          layoutSlot: { horizontalAlignment: "fill", verticalAlignment: "fill", paddingLeft: 0, paddingTop: 0, paddingRight: 0, paddingBottom: 0 },
          components: [{ id: "white", classId: "2DMaterialComponent", properties: { materialGuid: WHITE_GUID } }] }),
      ];
      files.set(`assets/${name}.scenelayer.hasset`, await encodeAssetDocument({
        guid, type: "SceneLayer", name, version: versions.currentVersion("SceneLayer"), payload: document as unknown as Record<string, unknown>,
      }, { dependencies: [TINT_GUID, WHITE_GUID] }));
    };
    await layer(TURNED_LAYER_GUID, "Turned", 30);
    await layer(UPRIGHT_LAYER_GUID, "Upright", 0);
    const scene = async (guid: string, file: string, name: string, layerGuid: string) => {
      const document = createDefaultScene();
      document.actors = document.actors.filter((actor) => actor.id === document.settings.defaultCameraActorId);
      // A dark blue world, so the tint and the world never look alike.
      document.settings.environmentColor = [0, 0, 0.3];
      document.settings.sceneLayers = [{ assetGuid: layerGuid, zOrder: 1, enabled: true }];
      files.set(file, await encodeAssetDocument({
        guid, type: "Scene", name, version: versions.currentVersion("Scene"), payload: document as unknown as Record<string, unknown>,
      }, { dependencies: [layerGuid] }));
    };
    await scene(PLAIN_SCENE_GUID, MAIN_SCENE_FILE, "Main", TURNED_LAYER_GUID);
    await scene(UPRIGHT_SCENE_GUID, "assets/Upright.scene.hasset", "Upright", UPRIGHT_LAYER_GUID);

    await openMinimalTestProject(page, files);
    await openMainScene(page);
    await clickPlayAndWaitForOverlay(page);
    const canvas = page.getByTestId("play-canvas");
    /** The mean RGB around a point in layer pixels (Fit to Screen: the 3200 × 1800 canvas widened to the frame's aspect). */
    const at = async (name: string, [x, y]: readonly [number, number]) => {
      const size = await page.evaluate((key) => {
        const image = (globalThis as unknown as FrameHost).__panelFrames[key]!;
        return { width: image.width, height: image.height };
      }, name);
      const aspect = size.width / size.height;
      const spanX = aspect >= 3200 / 1800 ? 1800 * aspect : 3200, spanY = aspect >= 3200 / 1800 ? 1800 : 3200 / aspect;
      return sample(page, name, 0.5 + x / spanX, 0.5 - y / spanY);
    };
    const tinted = (rgb: number[]) => rgb[0]! > 170 && rgb[1]! < 110 && rgb[2]! < 110;
    const world = (rgb: number[]) => rgb[0]! < 40 && rgb[1]! < 40;
    // Inside the turned panel only (near its top-right corner), inside the upright one only, and the centre.
    const TURNED_ONLY = [178, 392] as const, UPRIGHT_ONLY = [370, 270] as const, CENTRE = [0, 0] as const;
    const shots = process.env.HAPTIC_E2E_SHOTS;
    const shot = (name: string) => shots ? `${shots}/${name}.png` : testInfo.outputPath(`${name}.png`);

    await expect.poll(async () => {
      await capture(page, "turned");
      return tinted(await at("turned", CENTRE)) && tinted(await at("turned", TURNED_ONLY));
    }, { timeout: 60_000, intervals: [250] }).toBe(true);
    await settledFrame(page, "turned");
    // The tint covers the turned rectangle, as its content does, and leaves the upright one's corner alone.
    expect(tinted(await at("turned", TURNED_ONLY))).toBe(true);
    expect(world(await at("turned", UPRIGHT_ONLY))).toBe(true);
    await canvas.screenshot({ path: shot("pp-panel-rotated-play") });

    await openPlayTool(page, "console");
    await page.getByTestId("debug-console-input").fill(`changescene ${UPRIGHT_SCENE_GUID}`);
    await page.getByTestId("debug-console-submit").click();
    await page.getByTestId("debug-console").getByRole("button", { name: "Close", exact: true }).click();
    await waitForPlayLoaded(page, 60_000);
    await expect.poll(async () => {
      await capture(page, "upright");
      return tinted(await at("upright", UPRIGHT_ONLY));
    }, { timeout: 60_000, intervals: [250] }).toBe(true);
    await settledFrame(page, "upright");
    expect(tinted(await at("upright", CENTRE))).toBe(true);
    expect(world(await at("upright", TURNED_ONLY))).toBe(true);
    await canvas.screenshot({ path: shot("pp-panel-upright-play") });
    await page.getByTestId("play-overlay-close").click();
    expect(errors).toEqual([]);
  });
});

/** A 1600 × 900 canvas at 1 unit a pixel: two half-opaque black squares, one over the other, at x in `PLACES`. */
const PLACES = { panel: -500, plain: -100, nested: 300 } as const;

// Half-opaque black over half-opaque black leaves a quarter of the white world, with the upper square in a panel too. The
// panel's picture is drawn among other content into a target whose alpha is read later: the layer's own where it has a
// post-process pass, a Layer Component's in the world, and an outer panel's.
test("See-through content in a Post-Processing Panel covers what is under it once, in a layer with a pass, in an outer panel and in the world", async ({ page }) => {
  test.setTimeout(120_000);
  const files = await minimalProjectFiles(), versions = createDefaultMigrationRegistry();
  const write = async (guid: string, type: "Material" | "SceneLayer" | "Scene", name: string, file: string, payload: unknown, dependencies: string[] = []) =>
    files.set(file, await encodeAssetDocument({ guid, type, name, version: versions.currentVersion(type), payload: payload as Record<string, unknown> }, { dependencies }));
  const black = createDefaultMaterialDocument("Black", "ui");
  black.nodes[0]!.properties.value = [0, 0, 0];
  await write(BLUE_GUID, "Material", "Black", "assets/Black.material.hasset", black);
  await write(GAIN_GUID, "Material", "Same", "assets/Same.material.hasset", createDefaultMaterialDocument("Same", "postProcess"));
  const square = (id: string, x: number, parentId: string | null = null, size = 2): SerializedActor => createActor(id, id, { classId: "SceneLayerActor", parentId,
    transform: { position: [x, 0, 0], rotation: [0, 0, 0, 1], scale: [size, size, 1] },
    components: [{ id: `${id}-quad`, classId: "2DMaterialComponent", properties: { materialGuid: BLUE_GUID, opacity: 0.5 } }] });
  const panel = (id: string, x: number, parentId: string | null = null): SerializedActor => createActor(id, id, { classId: "SceneLayerActor", parentId,
    transform: { position: [x, 0, 0], rotation: [0, 0, 0, 1], scale: parentId ? [1, 1, 1] : [2, 2, 1] },
    components: [{ id: `${id}-panel`, classId: "2DPostProcessingPanelComponent", properties: { enabled: true, materialGuid: GAIN_GUID } }] });
  const layer = createDefaultSceneLayer();
  layer.settings.canvas = { ...layer.settings.canvas, sizeMode: "custom", customSizePx: { width: 1600, height: 900 } };
  layer.actors = [
    square("under", PLACES.panel), panel("panel", PLACES.panel), square("in-panel", 0, "panel", 1),
    square("plain-under", PLACES.plain), square("plain-over", PLACES.plain),
    panel("outer", PLACES.nested), square("outer-under", 0, "outer", 1), panel("inner", 0, "outer"), square("in-inner", 0, "inner", 1),
  ];
  await write(PANEL_LAYER_GUID, "SceneLayer", "Squares", "assets/Squares.scenelayer.hasset", layer, [BLUE_GUID, GAIN_GUID]);
  const scene = createDefaultScene(), cameraId = scene.settings.defaultCameraActorId;
  scene.actors = scene.actors.filter((actor) => actor.id === cameraId).map((actor) => ({ ...actor, transform: { position: [0, 0, -1000], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } }));
  // The same layer once more on a plane in the world, below the one on the screen.
  scene.actors.push(createActor("sign", "Sign", { transform: { position: [0, -330, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
    components: [{ id: "sign-layer", classId: "LayerComponent", properties: { layerAssetGuid: PANEL_LAYER_GUID, space: "world", drawSize: [1600, 900], pixelsPerUnit: 1 } }] }));
  scene.settings.environmentColor = [1, 1, 1];
  scene.settings.environmentSource = "none";
  scene.settings.sceneLayers = [{ assetGuid: PANEL_LAYER_GUID, zOrder: 1, enabled: true }];
  await write(PLAIN_SCENE_GUID, "Scene", "Main", MAIN_SCENE_FILE, scene, [PANEL_LAYER_GUID]);
  const project = JSON.parse(new TextDecoder().decode(files.get(PROJECT_FILE)!)) as ProjectDocument;
  project.settings.sceneLayerPostProcessStack = [{ id: "same-pass", materialGuid: GAIN_GUID, enabled: true }];
  files.set(PROJECT_FILE, new TextEncoder().encode(JSON.stringify(project)));

  await openMinimalTestProject(page, files);
  await openMainScene(page);
  await clickPlayAndWaitForOverlay(page);
  await waitForPlayLoaded(page, 60_000);
  await settledFrame(page, "squares");
  // The sign's plane is 1000 units from a camera of 60 degrees: 1155 units of it span the view's height, at 16:9.
  const size = await page.getByTestId("play-canvas").evaluate((canvas: HTMLCanvasElement) => canvas.width / canvas.height), high = 2 * 1000 * Math.tan(Math.PI / 6);
  const read = async (x: number) => ({
    screen: (await sample(page, "squares", 0.5 + x / 1600, 0.5))[0]!,
    world: (await sample(page, "squares", 0.5 + x / (high * size), 0.5 + 330 / high))[0]!,
  });
  const plain = await read(PLACES.plain), inPanel = await read(PLACES.panel), nested = await read(PLACES.nested);
  console.log(`see-through squares: ${JSON.stringify({ plain, inPanel, nested })}`);
  for (const where of ["screen", "world"] as const) {
    expect.soft(plain[where], `${where}: a quarter of the world shows`).toBeGreaterThan(40);
    expect.soft(Math.abs(inPanel[where] - plain[where]), `${where}: in a panel`).toBeLessThan(3);
    expect.soft(Math.abs(nested[where] - plain[where]), `${where}: in a panel in a panel`).toBeLessThan(3);
  }
});
