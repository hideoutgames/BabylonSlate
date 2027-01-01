import { expect, test, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import {
  createActor, createDefaultScene, createDefaultSceneLayer, createText2DComponent, MAIN_CLASS_FILE, MAIN_SCENE_FILE,
  type SerializedComponent,
} from "../packages/core/src/index.ts";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { createDefaultMaterialDocument } from "../packages/shader-graph/src/document";
import { openMinimalTestProject } from "./minimal-project";
import { openAssetFromBrowser, openMainScene } from "./open-test-project";
import { clickPlayAndWaitForOverlay } from "./play";
import { SOFTWARE_GL_ARGS } from "./software-gl";
import { placedInstanceRows } from "./class-instance";

if (process.env.HAPTIC_RENDER_NATIVE_GPU !== "1" || process.env.CI)
  test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

/** Optional folder for the proof screenshots, taken at twice the device pixel density. */
const SHOTS = process.env.HAPTIC_E2E_SHOTS ?? "";
if (SHOTS) test.use({ deviceScaleFactor: 2 });
const save = (name: string, buffer: Buffer) => {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  writeFileSync(`${SHOTS}/${name}.png`, buffer);
};

type PlayHost = { __hapticPlayTest: { problemLogs(): Array<{ severity: string; message: string }> } };
const clicks = (page: Page) => page.evaluate(() => (globalThis as unknown as PlayHost).__hapticPlayTest.problemLogs()
  .filter((line) => line.message.includes("State button clicked")).length);

/** One solid User Interface Material per state: numeric colours, told apart by their channels. */
const STATES = {
  normal: { guid: "00000000-0000-4000-8000-0000000000b1", color: [0, 0, 1] },
  hovered: { guid: "00000000-0000-4000-8000-0000000000b2", color: [0, 1, 1] },
  pressed: { guid: "00000000-0000-4000-8000-0000000000b3", color: [1, 0.5, 0] },
  disabled: { guid: "00000000-0000-4000-8000-0000000000b4", color: [0.5, 0.5, 0.5] },
  focused: { guid: "00000000-0000-4000-8000-0000000000b5", color: [1, 0, 1] },
} as const;
type State = keyof typeof STATES;
/** Which state's colour a sampled pixel shows, or null for none. */
function stateOf([r, g, b]: number[]): State | null {
  const high = (value: number) => value > 200, low = (value: number) => value < 60;
  if (low(r!) && low(g!) && high(b!)) return "normal";
  if (low(r!) && high(g!) && high(b!)) return "hovered";
  if (high(r!) && g! > 80 && g! < 200 && low(b!)) return "pressed";
  if (high(r!) && low(g!) && high(b!)) return "focused";
  if ([r!, g!, b!].every((value) => value > 90 && value < 200) && Math.max(r!, g!, b!) - Math.min(r!, g!, b!) < 20) return "disabled";
  return null;
}

/** The mean RGB of a 6 × 6 block of the Play canvas at a fraction of its width and height. */
const sample = (page: Page, u: number, v: number) => page.getByTestId("play-canvas").evaluate((canvas: HTMLCanvasElement, [x, y]) => {
  const copy = document.createElement("canvas");
  copy.width = canvas.width; copy.height = canvas.height;
  const context = copy.getContext("2d", { willReadFrequently: true })!;
  context.drawImage(canvas, 0, 0);
  const left = Math.floor(x! * copy.width) - 3, top = Math.floor(y! * copy.height) - 3;
  const { data } = context.getImageData(left, top, 6, 6);
  const rgb = [0, 0, 0];
  for (let index = 0; index < data.length; index += 4) for (let channel = 0; channel < 3; channel++) rgb[channel]! += data[index + channel]! / 36;
  return rgb;
}, [u, v] as const);

/** The button actor's Class graph: On Click logs; the second On Press Start turns the button's Is Enabled off mid-press. */
function stateButtonGraph() {
  const node = (id: string, type: string, data: Record<string, unknown> = {}, x = 0, y = 0) => ({ id, type, data: { __nodeType: type, ...data }, position: { x, y } });
  const edge = (source: string, sourceHandle: string, target: string, targetHandle: string) =>
    ({ id: `${source}.${sourceHandle}>${target}.${targetHandle}`, source, sourceHandle, target, targetHandle });
  const step = { variableName: "step", variableId: "var-step", scope: "member", implicitSelf: true, typeId: "int" };
  const button = { variableName: "Button", scope: "member", implicitSelf: true, typeId: "object", typeClassId: "2DButtonComponent", componentId: "hit" };
  return {
    members: [{ id: "var-step", kind: "variable", name: "step", typeId: "int", defaultValue: 0 }],
    nodes: [
      node("click", "flow.event.onClick", { componentId: "hit", eventQualifier: "Button" }),
      node("log", "debug.log", { severity: "warning", "default:message": "State button clicked" }, 300, 0),
      node("press", "flow.event.onPressStart", { componentId: "hit", eventQualifier: "Button" }, 0, 300),
      node("step", "variables.get", step, 0, 460),
      node("switch", "flow.switchInt", { cases: [0, 1] }, 250, 300),
      node("step-1", "variables.set", { ...step, "default:value": 1 }, 500, 220),
      node("button", "variables.get", button, 250, 600),
      node("disable", "variables.set", { variableName: "Is Enabled", variableId: "engine:2DButtonComponent:var:enabled", propertyKey: "enabled",
        scope: "member", typeId: "bool", classId: "2DButtonComponent", "default:value": false }, 500, 400),
      node("step-2", "variables.set", { ...step, "default:value": 2 }, 750, 400),
      node("disabled", "debug.print", { "default:value": "Button disabled", "default:key": "button-disabled", "default:duration": 60 }, 1000, 400),
    ],
    edges: [
      edge("click", "execOut", "log", "execIn"),
      edge("press", "execOut", "switch", "execIn"),
      edge("step", "value", "switch", "value"),
      edge("switch", "case:0", "step-1", "execIn"),
      edge("switch", "case:1", "disable", "execIn"),
      edge("button", "value", "disable", "target"),
      edge("disable", "execOut", "step-2", "execIn"),
      edge("step-2", "execOut", "disabled", "execIn"),
    ],
  };
}

test("a 2D Button draws its Normal, Hovered, Pressed, Focused and Disabled Materials in Play, and a disabled one takes no click and turns off what it holds", async ({ page }) => {
  test.setTimeout(300_000);
  const files = await minimalProjectFiles(), versions = createDefaultMigrationRegistry();
  for (const [state, { guid, color }] of Object.entries(STATES)) {
    const material = createDefaultMaterialDocument(`Button ${state}`, "ui");
    material.nodes[0]!.properties.value = [...color];
    files.set(`assets/Button ${state}.material.hasset`, await encodeAssetDocument({ guid, type: "Material", name: `Button ${state}`,
      version: versions.currentVersion("Material"), payload: material as unknown as Record<string, unknown> }));
  }
  const materials = Object.fromEntries((Object.keys(STATES) as State[]).map((state) => [`${state}MaterialGuid`, STATES[state].guid]));
  const components: SerializedComponent[] = [{ id: "hit", classId: "2DButtonComponent", properties: { ...materials, enabled: true } }];
  const classGuid = "00000000-0000-4000-8000-000000000002";
  files.set(MAIN_CLASS_FILE, await encodeAssetDocument({ guid: classGuid, type: "Class", name: "Main", version: versions.currentVersion("Class"),
    payload: { ...stateButtonGraph(), components } as unknown as Record<string, unknown> },
  { parentClass: "SceneLayerActor", dependencies: Object.values(STATES).map((entry) => entry.guid) }));
  const layer = createDefaultSceneLayer();
  // A Custom 3200 × 1800 px canvas: 3200 × 1800 layer units (design pixels).
  layer.settings.canvas = { ...layer.settings.canvas, sizeMode: "custom", customSizePx: { width: 3200, height: 1800 } };
  const label = createText2DComponent("text");
  const boxFill = createDefaultMaterialDocument("Box Fill", "ui");
  boxFill.nodes[0]!.properties.value = [0.9, 0.9, 0.2];
  const fillGuid = "00000000-0000-4000-8000-0000000000b6";
  files.set("assets/Box Fill.material.hasset", await encodeAssetDocument({ guid: fillGuid, type: "Material", name: "Box Fill",
    version: versions.currentVersion("Material"), payload: boxFill as unknown as Record<string, unknown> }));
  // A white User Interface Material under a Tint: the element shows the Tint as picked.
  const white = createDefaultMaterialDocument("White Fill", "ui");
  white.nodes[0]!.properties.value = [1, 1, 1];
  const whiteGuid = "00000000-0000-4000-8000-0000000000b7";
  files.set("assets/White Fill.material.hasset", await encodeAssetDocument({ guid: whiteGuid, type: "Material", name: "White Fill",
    version: versions.currentVersion("Material"), payload: white as unknown as Record<string, unknown> }));
  const TINT = [204, 102, 51] as const;
  layer.actors = [
    // A free button at (-600, 0), its label centred in it: a 100 px square at scale 1, so scale 6 × 3 is 600 × 300 px.
    createActor("button", "State Button", { classId: "main", components: placedInstanceRows(components),
      transform: { position: [-600, 0, 0], rotation: [0, 0, 0, 1], scale: [6, 3, 1] } }),
    createActor("label", "Label", { classId: "SceneLayerActor", parentId: "button",
      components: [{ ...label, properties: { ...label.properties, text: "Press", size: 40, color: [1, 1, 1] } }] }),
    // Held by the button, 80 px each in its lower corners: both are on, and white once they are off.
    { ...createActor("held-button", "Held Button", { classId: "SceneLayerActor", parentId: "button",
      components: [{ id: "held-hit", classId: "2DButtonComponent", properties: { normalMaterialGuid: fillGuid, disabledMaterialGuid: whiteGuid, layoutSize: { minWidth: 80, minHeight: 80 } } }] }),
      layoutSlot: { horizontalAlignment: "left", verticalAlignment: "bottom", paddingLeft: 20, paddingBottom: 20 } },
    { ...createActor("held-checkbox", "Held Checkbox", { classId: "SceneLayerActor", parentId: "button",
      components: [{ id: "held-check", classId: "2DCheckboxComponent", properties: { width: 80, height: 80, disabledMaterialGuid: whiteGuid } }] }),
      layoutSlot: { horizontalAlignment: "right", verticalAlignment: "bottom", paddingRight: 20, paddingBottom: 20 } },
    // A 600 × 300 px Size Box whose Max Aspect Ratio 1 gives its Fill content a centred 300 × 300 square.
    createActor("sized", "Aspect Box", { classId: "SceneLayerActor", transform: { position: [800, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, components: [
      { id: "box", classId: "2DSizeBoxComponent", properties: { widthOverride: 600, heightOverride: 300, maxAspectRatio: 1 } },
      { id: "fill", classId: "2DMaterialComponent", parentId: "box", properties: { materialGuid: fillGuid, layoutSlot: { horizontalAlignment: "fill", verticalAlignment: "fill" } } },
    ] }),
    // A free 300 × 300 px element below the box.
    createActor("tinted", "Tinted", { classId: "SceneLayerActor", transform: { position: [800, -500, 0], rotation: [0, 0, 0, 1], scale: [3, 3, 1] }, components: [
      { id: "tinted-fill", classId: "2DMaterialComponent", properties: { materialGuid: whiteGuid, tint: [TINT[0] / 255, TINT[1] / 255, TINT[2] / 255, 1] } },
    ] }),
  ];
  const layerGuid = "00000000-0000-4000-8000-0000000000a1";
  files.set("assets/Hud.scenelayer.hasset", await encodeAssetDocument({ guid: layerGuid, type: "SceneLayer", name: "Hud",
    version: versions.currentVersion("SceneLayer"), payload: layer as unknown as Record<string, unknown> },
  { dependencies: [classGuid, fillGuid, whiteGuid, ...Object.values(STATES).map((entry) => entry.guid)] }));
  const scene = createDefaultScene();
  scene.actors = scene.actors.filter((actor) => actor.id === scene.settings.defaultCameraActorId);
  scene.settings.environmentColor = [0, 0, 0];
  scene.settings.sceneLayers = [{ assetGuid: layerGuid, zOrder: 0, enabled: true }];
  files.set(MAIN_SCENE_FILE, await encodeAssetDocument({ guid: "00000000-0000-4000-8000-000000000001", type: "Scene", name: "Main",
    version: versions.currentVersion("Scene"), payload: scene as unknown as Record<string, unknown> }, { dependencies: [layerGuid] }));
  await openMinimalTestProject(page, files);
  await openMainScene(page);

  // Editor: the button shows its Normal Material; its Inspector lists a Material per state and Is Enabled.
  await openAssetFromBrowser(page, "assets/Hud.scenelayer.hasset");
  const workspace = page.getByTestId("document-workspace-scene-layer");
  await expect(workspace.getByTestId("viewport-panel")).toHaveAttribute("data-scene-ready", "true", { timeout: 30_000 });
  await workspace.getByTestId("tree-row-actor:button").click();
  const inspector = workspace.getByTestId("scene-details-panel");
  await expect(inspector.getByText("Normal Material", { exact: true })).toBeVisible();
  await expect(inspector.getByText("Is Enabled", { exact: true })).toBeVisible();
  await page.waitForTimeout(1000);
  save("p3-button-editor-viewport", await workspace.getByTestId("viewport-panel").screenshot());
  await inspector.getByText("Normal Material", { exact: true }).scrollIntoViewIfNeeded();
  save("p3-button-editor-inspector", await inspector.screenshot());
  await workspace.getByTestId("tree-row-actor:sized").click();
  await expect(inspector.getByText("Max Aspect Ratio", { exact: true })).toBeVisible();
  await inspector.getByText("Max Aspect Ratio", { exact: true }).scrollIntoViewIfNeeded();
  save("p3-size-box-aspect-viewport", await workspace.getByTestId("viewport-panel").screenshot());
  save("p3-size-box-aspect-inspector", await inspector.screenshot());

  // Play.
  await page.locator('[data-testid="document-tab"][data-document-kind="scene"]').getByTestId("document-tab-select").click();
  await clickPlayAndWaitForOverlay(page);
  const canvas = page.getByTestId("play-canvas");
  const box = (await canvas.boundingBox())!;
  // The 3200 × 1800 canvas, widened to the screen's aspect (never stretched).
  const viewWidth = Math.max(3200, 1800 * box.width / box.height), viewHeight = Math.max(1800, 3200 * box.height / box.width);
  const fraction = (x: number, y: number) => ({ u: 0.5 + x / viewWidth, v: 0.5 - y / viewHeight });
  const css = (x: number, y: number) => { const at = fraction(x, y); return { x: box.x + at.u * box.width, y: box.y + at.v * box.height }; };
  // Inside the button, clear of its label.
  const swatch = fraction(-800, 100);
  const shows = async () => stateOf(await sample(page, swatch.u, swatch.v));
  const expectState = async (state: State, shot: string) => {
    await expect.poll(shows, { timeout: 30_000 }).toBe(state);
    save(shot, await page.screenshot({ clip: box }));
  };
  // The pointer starts away from the button.
  await page.mouse.move(css(400, -600).x, css(400, -600).y);
  await expectState("normal", "p3-button-1-normal");
  // The Size Box's content is a square: yellow at its centre, the world (black) at its sides.
  const square = fraction(800, 0), side = fraction(1050, 0);
  const [r, g, b] = await sample(page, square.u, square.v);
  expect(r).toBeGreaterThan(180); expect(g).toBeGreaterThan(180); expect(b).toBeLessThan(80);
  expect(Math.max(...await sample(page, side.u, side.v))).toBeLessThan(40);
  // The Tint is a display color: over the white Material it shows as picked, not brightened by a second encoding.
  const tinted = fraction(800, -500);
  const shown = await sample(page, tinted.u, tinted.v);
  for (const [channel, picked] of TINT.entries()) expect(Math.abs(shown[channel]! - picked)).toBeLessThanOrEqual(3);

  /** Which of the two it holds are white: the button in its left corner, the Checkbox in its right. */
  const heldOff = async () => Promise.all([[-840, -90], [-360, -90]].map(async ([x, y]) => { const place = fraction(x!, y!); return Math.min(...await sample(page, place.u, place.v)) > 230; }));
  expect(await heldOff()).toEqual([false, false]);

  // Hovered, and Pressed over it.
  const at = css(-600, 90);
  await page.mouse.move(at.x, at.y, { steps: 4 });
  await expectState("hovered", "p3-button-3-hovered");
  await page.mouse.down();
  await expectState("pressed", "p3-button-4-pressed");
  await page.mouse.up();
  await expectState("hovered", "p3-button-5-released");
  await expect.poll(() => clicks(page), { timeout: 10_000 }).toBe(1);
  await page.waitForTimeout(500);
  expect(await clicks(page)).toBe(1);
  // The click left the button the focus: it shows once the pointer is gone, and Hovered wins over it.
  await page.mouse.move(css(400, -600).x, css(400, -600).y);
  await expectState("focused", "p3-button-2-focused");
  await page.mouse.move(at.x, at.y, { steps: 4 });
  await expectState("hovered", "p3-button-3-hovered-focused");

  // The second press: its On Press Start turns Is Enabled off. The press ends there, the release clicks nothing, and
  // the button draws Disabled and takes no click from then on.
  await page.mouse.down();
  await expect(page.getByTestId("print-overlay")).toContainText("Button disabled", { timeout: 30_000 });
  await expectState("disabled", "p3-button-6-disabled");
  await expect.poll(heldOff, { timeout: 10_000 }).toEqual([true, true]);
  await page.mouse.up();
  await page.mouse.move(at.x + 4, at.y, { steps: 2 });
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForTimeout(1000);
  expect(await shows()).toBe("disabled");
  expect(await clicks(page)).toBe(1);
  await page.getByTestId("play-overlay-close").click();
});
