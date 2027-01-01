import { expect, test, type Locator } from "@playwright/test";
import { classHeaderMeta, createActor, createDefaultScene, createDefaultSceneLayer, createRichText2DComponent, MAIN_SCENE_FILE, type SerializedGraph } from "../packages/core/src/index.ts";
import { engineScriptApiFor } from "../packages/object-model/src/engine-script-api";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { createDefaultMaterialDocument } from "../packages/shader-graph/src/document";
import { openMinimalTestProject } from "./minimal-project";
import { openAssetFromBrowser, openMainScene } from "./open-test-project";
import { clickPlayAndWaitForOverlay } from "./play";

async function colorAt(canvas: Locator, x: number, y: number) {
  return canvas.evaluate((node: HTMLCanvasElement, point) => {
    const copy = document.createElement("canvas");
    copy.width = node.width; copy.height = node.height;
    const context = copy.getContext("2d")!;
    context.drawImage(node, 0, 0);
    const [r, g, b] = context.getImageData(Math.round((0.5 + point.x / 3200) * copy.width), Math.round((0.5 - point.y / 1800) * copy.height), 1, 1).data;
    return r! > 220 && g! < 30 && b! < 30 ? "red" : b! > 220 && r! < 30 && g! < 30 ? "blue" : "other";
  }, { x, y });
}

// Preview Build SceneLayer input is not part of this CI journey.
for (const mode of ["Play"] as const) {
  test(`SceneLayer controls retain authored materials and edited values in ${mode}`, async ({ page }) => {
    test.setTimeout(120000);
    const files = await minimalProjectFiles(), versions = createDefaultMigrationRegistry();
    const layerGuid = "00000000-0000-4000-8000-000000000061";
    const redGuid = "00000000-0000-4000-8000-000000000062";
    const blueGuid = "00000000-0000-4000-8000-000000000063";
    for (const [guid, name, color] of [[redGuid, "Control Red", [1, 0, 0]], [blueGuid, "Control Blue", [0, 0, 1]]] as const) {
      const material = createDefaultMaterialDocument(name, "ui");
      material.nodes[0]!.properties.value = [...color];
      files.set(`assets/${name}.material.hasset`, await encodeAssetDocument({ guid, type: "Material", name,
        version: versions.currentVersion("Material"), payload: material as unknown as Record<string, unknown> }));
    }
    const layer = createDefaultSceneLayer();
    // A Custom 3200 x 1800 px canvas: positions and sizes below are its pixels.
    layer.settings.canvas = { ...layer.settings.canvas, sizeMode: "custom", customSizePx: { width: 3200, height: 1800 } };
    layer.actors = [
      createActor("slider", "Slider", { classId: "SceneLayerActor", transform: { position: [0, 300, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, components: [{
        id: "slider-control", classId: "2DSliderComponent", properties: { width: 800, height: 100, value: 0.5,
          backgroundMaterialGuid: redGuid, trackMaterialGuid: redGuid, fillMaterialGuid: redGuid, thumbMaterialGuid: blueGuid },
      }] }),
      createActor("checkbox", "Checkbox", { classId: "SceneLayerActor", components: [{
        id: "checkbox-control", classId: "2DCheckboxComponent", properties: { width: 100, height: 100, checked: false,
          backgroundMaterialGuid: redGuid, indicatorMaterialGuid: blueGuid },
      }] }),
      createActor("text-input", "Text Input", { classId: "SceneLayerActor", transform: { position: [0, -300, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, components: [{
        id: "text-control", classId: "2DTextInputComponent", properties: { width: 800, height: 100, text: "Initial", maxLength: 12 },
      }] }),
      createActor("dropdown", "Dropdown", { classId: "SceneLayerActor", transform: { position: [1100, 300, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, components: [{
        id: "dropdown-control", classId: "2DDropdownComponent", properties: { width: 400, height: 100, options: ["a", "b", "c"], selectedIndex: 1, backgroundMaterialGuid: redGuid },
      }] }),
    ];
    files.set("assets/Controls.scenelayer.hasset", await encodeAssetDocument({ guid: layerGuid, type: "SceneLayer", name: "Controls",
      version: versions.currentVersion("SceneLayer"), payload: layer as unknown as Record<string, unknown> }));
    const scene = createDefaultScene();
    scene.actors = scene.actors.filter(actor => actor.id === scene.settings.defaultCameraActorId);
    scene.settings.environmentColor = [0, 0, 0];
    scene.settings.sceneLayers = [{ assetGuid: layerGuid, zOrder: 0, enabled: true }];
    files.set(MAIN_SCENE_FILE, await encodeAssetDocument({ guid: "00000000-0000-4000-8000-000000000001", type: "Scene", name: "Main",
      version: versions.currentVersion("Scene"), payload: scene as unknown as Record<string, unknown> }));
    await openMinimalTestProject(page, files);
    await openMainScene(page);
    await clickPlayAndWaitForOverlay(page);
    const canvas = page.getByTestId("play-canvas");
    await expect.poll(() => colorAt(canvas, 0, 300), { timeout: 30000 }).toBe("blue");
    await expect.poll(() => colorAt(canvas, 200, 300)).toBe("red");
    // A click on the slider gives it the focus: Tab steps on from there in order and opens the text field's editor.
    const nativeInput = page.getByTestId("scene-layer-native-input");
    const box = (await canvas.boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 3);
    for (let step = 0; step < 2; step++) await page.keyboard.press("Tab");
    await expect(nativeInput).toHaveValue("Initial");
    await nativeInput.press("Escape");
    await expect(nativeInput).toHaveCount(0);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 3);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.5625, box.y + box.height / 3);
    await page.mouse.up();
    await expect.poll(() => colorAt(canvas, 200, 300)).toBe("blue");
    await expect.poll(() => colorAt(canvas, 0, 300)).toBe("red");
    // The Debug Tools and another window take the page's focus, not the slider's: End still reaches it.
    await page.getByTestId("play-tools-open").click();
    await expect(page.getByTestId("play-panel-tab-console")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("play-panel-tab-console")).toHaveCount(0);
    await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    await canvas.press("End");
    await expect.poll(() => colorAt(canvas, 360, 300)).toBe("blue");
    await expect.poll(() => colorAt(canvas, 0, 0)).toBe("red");
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect.poll(() => colorAt(canvas, 0, 0)).toBe("blue");
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect.poll(() => colorAt(canvas, 0, 0)).toBe("red");
    await page.mouse.click(box.x + box.width / 2, box.y + box.height * 2 / 3);
    await expect(nativeInput).toHaveValue("Initial");
    await nativeInput.fill("Edited Text", { force: true });
    // A press inside the field being edited moves the caret in the same native editor.
    await nativeInput.evaluate((node: HTMLInputElement) => { node.dataset.kept = "true"; });
    await page.mouse.click(box.x + box.width * 0.4, box.y + box.height * 2 / 3);
    await expect(nativeInput).toHaveAttribute("data-kept", "true");
    await expect(nativeInput).toBeFocused();
    expect(await nativeInput.evaluate((node: HTMLInputElement) => node.selectionStart)).toBe(0);
    await nativeInput.press("Enter");
    await page.mouse.click(box.x + box.width / 2, box.y + box.height * 2 / 3);
    await expect(nativeInput).toHaveValue("Edited Text");
    // An open Dropdown marks its selected option over the rows' own Material, and the mark follows the selection.
    const rows = () => Promise.all([200, 100, 0].map((y) => colorAt(canvas, 920, y)));
    const press = (x: number, y: number) => page.mouse.click(box.x + box.width * (0.5 + x / 3200), box.y + box.height * (0.5 - y / 1800));
    await press(1100, 300);
    await expect.poll(rows).toEqual(["red", "other", "red"]);
    await press(1100, 0);
    await press(1100, 300);
    await expect.poll(rows).toEqual(["red", "red", "other"]);
    await page.getByTestId("play-overlay-close").click();
  });
}

test("Begin Editing takes typing into a 2D Text Input without a tap and End Editing confirms it", async ({ page }) => {
  test.setTimeout(120000);
  const files = await minimalProjectFiles(), versions = createDefaultMigrationRegistry();
  const layerGuid = "00000000-0000-4000-8000-000000000064", classGuid = "00000000-0000-4000-8000-000000000065";
  const node = (id: string, type: string, data: Record<string, unknown> = {}) => ({ id, type, data, position: { x: 0, y: 0 } });
  const edge = (source: string, sourceHandle: string, target: string, targetHandle: string) =>
    ({ id: `${source}.${sourceHandle}>${target}.${targetHandle}`, source, sourceHandle, target, targetHandle });
  const call = (id: string, name: string) => {
    const fn = engineScriptApiFor("2DTextInputComponent")!.functions!.find(entry => entry.name === name)!;
    return node(id, "functions.call", { functionName: fn.name, classId: "2DTextInputComponent", implicitSelf: false, pins: fn.pins.map(pin => ({ ...pin })), runtime: fn.runtime });
  };
  const control = { classId: "2DTextInputComponent", properties: { width: 800, height: 100, text: "Initial", maxLength: 12 } };
  // Round: Begin Play starts editing its field; the field confirms itself once it holds ten characters.
  const graph = {
    members: [],
    components: [{ id: "control", name: "Field", ...control }],
    nodes: [
      node("begin", "flow.event.beginPlay"),
      node("field", "component.getNamed", { componentClassId: "2DTextInputComponent", implicitSelf: true }),
      call("begin-editing", "Begin Editing"),
      node("changed", "flow.event.uiTextChanged", { componentId: "control", eventQualifier: "Field", title: "Event On UI Text Changed (Field)" }),
      node("length", "string.length"),
      node("full", "math.greaterEqual", { "default:b": 10 }),
      node("when-full", "flow.branch"),
      call("end-editing", "End Editing"),
    ],
    edges: [
      edge("begin", "execOut", "begin-editing", "exec"), edge("field", "out", "begin-editing", "target"),
      edge("changed", "execOut", "when-full", "execIn"), edge("changed", "text", "length", "in"), edge("length", "out", "full", "a"),
      edge("full", "out", "when-full", "condition"), edge("when-full", "true", "end-editing", "exec"), edge("field", "out", "end-editing", "target"),
    ],
  } as unknown as SerializedGraph;
  files.set("assets/Round.class.hasset", await encodeAssetDocument({ guid: classGuid, type: "Class", name: "Round",
    version: versions.currentVersion("Class"), payload: graph as unknown as Record<string, unknown> },
  { parentClass: "SceneLayerActor", dependencies: [], headerMeta: classHeaderMeta(graph as Parameters<typeof classHeaderMeta>[0]) as unknown as Record<string, unknown> }));
  const layer = createDefaultSceneLayer();
  layer.settings.canvas = { ...layer.settings.canvas, sizeMode: "custom", customSizePx: { width: 3200, height: 1800 } };
  layer.actors = [createActor("round", "Round", { classId: "Round", components: [{ id: "round-control", sourceId: "control", name: "Field", ...control }] })];
  files.set("assets/Typing.scenelayer.hasset", await encodeAssetDocument({ guid: layerGuid, type: "SceneLayer", name: "Typing",
    version: versions.currentVersion("SceneLayer"), payload: layer as unknown as Record<string, unknown> }, { dependencies: [classGuid] }));
  const scene = createDefaultScene();
  scene.actors = scene.actors.filter(actor => actor.id === scene.settings.defaultCameraActorId);
  scene.settings.sceneLayers = [{ assetGuid: layerGuid, zOrder: 0, enabled: true }];
  files.set(MAIN_SCENE_FILE, await encodeAssetDocument({ guid: "00000000-0000-4000-8000-000000000001", type: "Scene", name: "Main",
    version: versions.currentVersion("Scene"), payload: scene as unknown as Record<string, unknown> }));
  await openMinimalTestProject(page, files);
  await openMainScene(page);
  await clickPlayAndWaitForOverlay(page);
  // No tap and no Tab: the editor is open with the caret after the text, and the keyboard reaches it.
  const nativeInput = page.getByTestId("scene-layer-native-input");
  await expect(nativeInput).toHaveValue("Initial", { timeout: 30000 });
  await expect(nativeInput).toBeFocused();
  expect(await nativeInput.evaluate((input: HTMLInputElement) => [input.selectionStart, input.selectionEnd])).toEqual([7, 7]);
  await page.keyboard.type("ab");
  await expect(nativeInput).toHaveValue("Initialab");
  // The tenth character makes the graph call End Editing, which closes the editor and keeps the text.
  await page.keyboard.type("c");
  await expect(nativeInput).toHaveCount(0);
  const box = (await page.getByTestId("play-canvas").boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(nativeInput).toHaveValue("Initialabc");
  await page.getByTestId("play-overlay-close").click();
});

test("a 2D Rich Text's Text opens in a Text Editor tab that completes tags at the cursor and commits to the component", async ({ page }) => {
  test.setTimeout(120000);
  const files = await minimalProjectFiles(), versions = createDefaultMigrationRegistry();
  const rich = createRichText2DComponent("rich");
  const layer = createDefaultSceneLayer();
  layer.actors = [createActor("label", "Label", { classId: "SceneLayerActor", components: [{ ...rich, properties: { ...rich.properties, text: "Hello " } }] })];
  files.set("assets/Labels.scenelayer.hasset", await encodeAssetDocument({ guid: "00000000-0000-4000-8000-000000000071", type: "SceneLayer", name: "Labels",
    version: versions.currentVersion("SceneLayer"), payload: layer as unknown as Record<string, unknown> }));
  await openMinimalTestProject(page, files);
  await openAssetFromBrowser(page, "assets/Labels.scenelayer.hasset");
  const workspace = page.getByTestId("document-workspace-scene-layer");
  await expect(workspace.getByTestId("viewport-panel")).toHaveAttribute("data-scene-ready", "true", { timeout: 30_000 });
  await workspace.getByTestId("tree-row-actor:label").click();
  const field = page.getByTestId("text2d-text-rich-editor");
  await expect(field).toHaveValue("Hello ");

  await page.getByTestId("text2d-text-rich-open-tab").click();
  const source = page.getByTestId("document-workspace-text-editor").getByTestId("text-editor-workspace-editor").locator(".cm-content");
  await expect(source).toBeFocused();
  await page.keyboard.press("ControlOrMeta+End");
  // Running text opens no list; an open tag does, narrowed by its name.
  await page.keyboard.type("[co");
  const list = page.locator(".cm-tooltip-autocomplete");
  await expect(list).toContainText("Color");
  // Accept ignores keys within its interaction delay (75 ms) of the list opening.
  await page.waitForTimeout(150);
  await page.keyboard.press("Enter");
  await expect(source).toHaveText("Hello [color=][/color]");
  // The caret is at the value, where the colours are offered.
  await page.keyboard.type("re");
  await expect(list).toContainText("red");
  await page.waitForTimeout(150);
  await page.keyboard.press("Enter");
  await page.keyboard.type("Hi");
  await expect(source).toHaveText("Hello [color=red]Hi[/color]");

  // Leaving the tab commits the text to the component.
  await page.locator('[data-testid="document-tab"][data-document-kind="scene-layer"]').getByTestId("document-tab-select").click();
  await expect(field).toHaveValue("Hello [color=red]Hi[/color]");
});
