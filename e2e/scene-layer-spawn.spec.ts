import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  classHeaderMeta, createActor, createDefaultScene, createDefaultSceneLayer, MAIN_CLASS_FILE, MAIN_SCENE_FILE, type SerializedActor,
  type SerializedComponent, type SerializedGraph,
} from "../packages/core/src/index.ts";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { createDefaultMaterialDocument } from "../packages/shader-graph/src/document";
import { openMinimalTestProject } from "./minimal-project";
import { enableTapToConnect, openAssetFromBrowser, openMainScene } from "./open-test-project";
import { clickPlayAndWaitForOverlay } from "./play";
import { SOFTWARE_GL_ARGS } from "./software-gl";

if (process.env.HAPTIC_RENDER_NATIVE_GPU !== "1" || process.env.CI)
  test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

const SCENE_GUID = "00000000-0000-4000-8000-000000000001";
const MAIN_GUID = "00000000-0000-4000-8000-000000000002";
const BADGE_GUID = "00000000-0000-4000-8000-000000000003";
const RED_GUID = "00000000-0000-4000-8000-000000000073";
const BLUE_GUID = "00000000-0000-4000-8000-000000000071";
const HUD_GUID = "00000000-0000-4000-8000-000000000081";
const PLAIN_GUID = "00000000-0000-4000-8000-000000000082";
const BADGE_FILE = "assets/Badge.class.hasset";
const HUD_FILE = "assets/Hud.scenelayer.hasset";
/** The Badge's exposed variable, and so the Spawn Actor input's pin id. */
const OFFSET_ID = "var-offset";
/** Where the Hud's Spawn Actor puts the Badge, through its Offset input: the spawn Transform itself is the origin. */
const OFFSET = { x: 800, y: 400, z: 0 };
/** Where the Plain layer's quad sits. */
const PLAIN_AT: [number, number] = [-800, -400];

const node = (id: string, type: string, data: Record<string, unknown> = {}, x = 0, y = 0) => ({ id, type, data, position: { x, y } });
const edge = (source: string, sourceHandle: string, target: string, targetHandle: string) =>
  ({ id: `${source}.${sourceHandle}>${target}.${targetHandle}`, source, sourceHandle, target, targetHandle });

/**
 * The minimal project plus:
 * - Badge, a SceneLayerActor Class with a red 200 × 200 px quad and an Offset variable marked Expose On Spawn, whose Begin Play
 *   moves it to Offset;
 * - Hud, a Scene Layer the Scene lists, whose script's Begin Play spawns a Badge with Offset (800, 400) px;
 * - Plain, a Scene Layer with no script and a blue quad, which Main's Begin Play (a world Class) adds with Create Scene Layer.
 */
async function spawnProject() {
  const files = await minimalProjectFiles();
  const versions = createDefaultMigrationRegistry();
  const material = async (guid: string, name: string, color: [number, number, number]) => {
    const document = createDefaultMaterialDocument(name, "ui");
    document.nodes[0]!.properties.value = color;
    files.set(`assets/${name}.material.hasset`, await encodeAssetDocument({
      guid, type: "Material", name, version: versions.currentVersion("Material"), payload: document as unknown as Record<string, unknown>,
    }));
  };
  await material(RED_GUID, "Red", [1, 0, 0]);
  await material(BLUE_GUID, "Blue", [0, 0, 1]);
  const quadComponent = (id: string, materialGuid: string, scale: number): SerializedComponent =>
    ({ id, classId: "2DMaterialComponent", properties: { materialGuid }, transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [scale, scale, 1] } });

  // The header a save writes: Play reads a closed Class's Expose On Spawn variables from it.
  const classFile = async (path: string, guid: string, name: string, parentClass: string, graph: SerializedGraph, dependencies: string[]) =>
    files.set(path, await encodeAssetDocument({
      guid, type: "Class", name, version: versions.currentVersion("Class"), payload: graph as unknown as Record<string, unknown>,
    }, { parentClass, dependencies, headerMeta: classHeaderMeta(graph as Parameters<typeof classHeaderMeta>[0]) as unknown as Record<string, unknown> }));
  await classFile(BADGE_FILE, BADGE_GUID, "Badge", "SceneLayerActor", {
    members: [{ id: OFFSET_ID, kind: "variable", name: "Offset", typeId: "vec3", defaultValue: { x: 0, y: 0, z: 0 }, exposeOnSpawn: true }],
    components: [quadComponent("badge-quad", RED_GUID, 2)],
    nodes: [
      node("begin", "flow.event.beginPlay", {}, 0, 0),
      node("offset", "variables.get", { variableName: "Offset", variableId: OFFSET_ID, scope: "member", implicitSelf: true, typeId: "vec3" }, 0, 160),
      node("move", "transform.setLocation", {}, 280, 0),
    ],
    edges: [edge("begin", "execOut", "move", "execIn"), edge("offset", "value", "move", "location")],
  }, [RED_GUID]);

  const layer = async (guid: string, name: string, actors: SerializedActor[], script?: Record<string, unknown>, dependencies: string[] = []) => {
    const document = createDefaultSceneLayer();
    document.name = name;
    document.settings.canvas = { ...document.settings.canvas, sizeMode: "custom", customSizePx: { width: 3200, height: 1800 } };
    document.actors = actors;
    files.set(`assets/${name}.scenelayer.hasset`, await encodeAssetDocument({
      guid, type: "SceneLayer", name, version: versions.currentVersion("SceneLayer"),
      payload: { ...document, ...(script ? { script } : {}) } as unknown as Record<string, unknown>,
    }, { dependencies }));
  };
  await layer(HUD_GUID, "Hud", [], {
    // A variable of the layer's own script: no spawn node spawns a Scene Layer, so it offers no Expose On Spawn.
    members: [{ id: "var-score", kind: "variable", name: "Score", typeId: "int", defaultValue: 0 }],
    nodes: [
      node("begin", "flow.event.beginPlay", {}, 0, 0),
      node("spawn", "actor.spawn", { "default:classId": "Badge", [`default:${OFFSET_ID}`]: OFFSET }, 280, 0),
    ],
    edges: [edge("begin", "execOut", "spawn", "execIn")],
  }, [BADGE_GUID]);
  await layer(PLAIN_GUID, "Plain", [createActor("plain-quad", "Plain Quad", {
    classId: "SceneLayerActor",
    transform: { position: [PLAIN_AT[0], PLAIN_AT[1], 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
    components: [quadComponent("plain-quad-quad", BLUE_GUID, 3)],
  })], undefined, [BLUE_GUID]);

  // Main (a world Actor Class on actor-1) adds the scriptless Plain layer when Play begins.
  await classFile(MAIN_CLASS_FILE, MAIN_GUID, "Main", "Actor", {
    members: [],
    nodes: [
      node("begin", "flow.event.beginPlay", {}, 0, 0),
      node("create", "scene-layer.create", { "default:asset": PLAIN_GUID, "default:zOrder": 5 }, 280, 0),
    ],
    edges: [edge("begin", "execOut", "create", "execIn")],
  }, [PLAIN_GUID]);

  const scene = createDefaultScene();
  scene.actors = [
    createActor("actor-1", "Actor", { classId: "main" }),
    ...scene.actors.filter((actor) => actor.id === scene.settings.defaultCameraActorId),
  ];
  scene.settings.environmentColor = [0.25, 0.25, 0.25];
  scene.settings.sceneLayers = [{ assetGuid: HUD_GUID, zOrder: 1, enabled: true }];
  files.set(MAIN_SCENE_FILE, await encodeAssetDocument({
    guid: SCENE_GUID, type: "Scene", name: "Main", version: versions.currentVersion("Scene"),
    payload: scene as unknown as Record<string, unknown>,
  }, { dependencies: [MAIN_GUID, HUD_GUID] }));
  return files;
}

/** The RGB of the Play canvas at a point of its layer pixels (the 3200 × 1800 canvas, x right, y up, fitted to the screen). */
const colourAt = (page: Page, x: number, y: number) => page.getByTestId("play-canvas").evaluate((canvas: HTMLCanvasElement, [u, v]) => {
  const copy = document.createElement("canvas");
  copy.width = canvas.width; copy.height = canvas.height;
  const context = copy.getContext("2d", { willReadFrequently: true })!;
  context.drawImage(canvas, 0, 0);
  const pixel = context.getImageData(Math.floor((u! + 1600) / 3200 * copy.width), Math.floor((900 - v!) / 1800 * copy.height), 1, 1).data;
  return [pixel[0]!, pixel[1]!, pixel[2]!];
}, [x, y] as const);
const isColour = (rgb: number[], channel: 0 | 1 | 2) => rgb[channel]! > 200 && rgb.every((value, index) => index === channel || value < 60);

async function addPaletteRow(page: Page, search: string, rowId: string, screenshot?: string) {
  // Open Class documents keep their graph windows mounted; only the visible one is in play.
  await page.locator('[data-testid="graph-add-node"]:visible').click();
  await page.getByTestId("node-palette-search").fill(search);
  const row = page.getByTestId(`node-palette-item-${rowId}`);
  await expect(row).toBeVisible();
  if (screenshot) await page.screenshot({ path: screenshot });
  await row.click();
}

async function placeNodeTitle(page: Page, title: Locator, x: number, y: number): Promise<void> {
  const box = (await title.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, y, { steps: 12 });
  await page.mouse.up();
}

/** Taps an output pin, then an input pin (tap to connect). */
async function connect(source: Locator, sourcePin: string, target: Locator, targetPin: string): Promise<void> {
  await source.locator(`[data-handleid="${sourcePin}"][data-handlepos="right"]`).click({ force: true });
  await target.locator(`[data-handleid="${targetPin}"][data-handlepos="left"]`).click({ force: true });
}

/** A screenshot clip around the given nodes, with a margin. */
async function around(...nodes: Locator[]) {
  const boxes = await Promise.all(nodes.map(async (entry) => (await entry.boundingBox())!));
  const left = Math.min(...boxes.map((box) => box.x)) - 24;
  const top = Math.min(...boxes.map((box) => box.y)) - 24;
  const right = Math.max(...boxes.map((box) => box.x + box.width)) + 24;
  const bottom = Math.max(...boxes.map((box) => box.y + box.height)) + 24;
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** The project Class pins of `graphNode` pick from; picks `classId` after checking the picker lists `listed`. */
async function pickClass(page: Page, graphNode: Locator, classId: string, listed: string[], unlisted: string[] = []) {
  await graphNode.locator('[data-pin-default="classRef"]').getByRole("button").first().click();
  const picker = page.getByTestId("graph-pin-class-picker");
  await expect(picker).toBeVisible();
  for (const id of listed) await expect(picker.getByTestId(`search-item-${id}`)).toBeVisible();
  for (const id of unlisted) await expect(picker.getByTestId(`search-item-${id}`)).toHaveCount(0);
  await picker.getByTestId(`search-item-${classId}`).click();
  await expect(picker).toHaveCount(0);
}

const noDiagnostics = async (page: Page) => {
  await expect(page.getByTestId("compilation-error")).toHaveCount(0);
  await expect(page.getByTestId("play-error-badge")).toHaveCount(0);
};

test.describe("Spawn Actor in a Scene Layer", () => {
  test("a Scene Layer script spawns a SceneLayerActor with its Expose On Spawn value, and a world script adds a scriptless layer", async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await openMinimalTestProject(page, await spawnProject());
    await openMainScene(page);
    await noDiagnostics(page);
    await clickPlayAndWaitForOverlay(page);
    // The Badge stands at its Offset (800, 400), set on the node, not at the spawn Transform's origin.
    await expect.poll(async () => isColour(await colourAt(page, OFFSET.x, OFFSET.y), 0), { timeout: 60_000 }).toBe(true);
    expect(isColour(await colourAt(page, 0, 0), 0), "nothing red at the origin").toBe(false);
    // The Plain layer, which has no script, came in through Main's Create Scene Layer.
    await expect.poll(async () => isColour(await colourAt(page, ...PLAIN_AT), 2), { timeout: 60_000 }).toBe(true);
    await page.getByTestId("play-canvas").screenshot({ path: testInfo.outputPath("scene-layer-spawn-play.png") });
    await page.getByTestId("play-overlay-close").click();
    await noDiagnostics(page);
    expect(errors).toEqual([]);
  });

  test("places Spawn Actor in a Scene Layer script, picks a SceneLayerActor Class and shows its exposed input", async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 1600, height: 1000 });
    await enableTapToConnect(page);
    await openMinimalTestProject(page, await spawnProject());

    // The Badge's Offset variable carries the Expose On Spawn row.
    await openAssetFromBrowser(page, BADGE_FILE);
    const classPanel = page.locator('[data-testid="my-class-panel"]:visible');
    await expect(classPanel).toBeVisible({ timeout: 15_000 });
    await classPanel.getByText("Offset", { exact: true }).click();
    // Each open document keeps its own Inspector mounted; only the visible one is in play.
    const inspector = page.locator('[data-testid="inspector-panel"]:visible');
    await expect(inspector.getByText("Expose On Spawn", { exact: true })).toBeVisible();
    await inspector.screenshot({ path: testInfo.outputPath("expose-on-spawn-row.png") });

    await openAssetFromBrowser(page, HUD_FILE);
    await page.getByTestId("scene-mode-select").click();
    await page.getByRole("option", { name: "Script", exact: true }).click();
    const graph = page.getByTestId("document-workspace-scene-layer").getByTestId("graph-panel");
    await expect(graph).toBeVisible();
    await classPanel.getByText("Score", { exact: true }).click();
    await expect(inspector.getByText("Score", { exact: true }).first()).toBeVisible();
    await expect(inspector.getByText("Expose On Spawn", { exact: true })).toHaveCount(0);

    await addPaletteRow(page, "spawn", "actor.spawn", testInfo.outputPath("add-node-spawn.png"));
    const spawn = graph.locator('.react-flow__node[data-id^="actor.spawn-"]');
    await expect(spawn).toHaveCount(1);
    await expect(spawn.getByText("Spawn Actor", { exact: true })).toBeVisible();
    // The Class picker lists Actor Classes: the SceneLayerActor Badge and the world Main.
    await pickClass(page, spawn, "Badge", ["Badge", "main"]);
    await expect(spawn.locator(`[data-handleid="${OFFSET_ID}"]`)).toBeVisible();
    await expect(spawn.getByText("Offset", { exact: true })).toBeVisible();
    await expect(spawn.locator('[data-handleid="out"]')).toHaveAttribute("data-pin-type", /object/);
    await expect(spawn.getByRole("button", { name: /^\d+ (errors?|warnings?)$/ })).toHaveCount(0);

    await addPaletteRow(page, "Destroy Actor", "actor.destroy");
    const destroy = graph.locator('.react-flow__node[data-id^="actor.destroy-"]');
    const pane = (await graph.locator(".react-flow__pane").boundingBox())!;
    await placeNodeTitle(page, spawn.getByText("Spawn Actor", { exact: true }), pane.x + 140, pane.y + pane.height - 140);
    await placeNodeTitle(page, destroy.getByText("Destroy Actor", { exact: true }), pane.x + 420, pane.y + pane.height - 140);
    await page.screenshot({ path: testInfo.outputPath("spawn-actor-node.png"), clip: await around(spawn, destroy) });

    // Spawn Actor Deferred into Finish Deferred Spawn Actor: the finished actor is typed as the picked Class.
    await addPaletteRow(page, "Spawn Actor Deferred", "actor.deferredSpawn");
    const deferred = graph.locator('.react-flow__node[data-id^="actor.deferredSpawn-"]');
    await pickClass(page, deferred, "Badge", ["Badge"]);
    await expect(deferred.locator(`[data-handleid="${OFFSET_ID}"]`)).toBeVisible();
    await addPaletteRow(page, "Finish Deferred Spawn Actor", "actor.finishDeferredSpawn");
    const finish = graph.locator('.react-flow__node[data-id^="actor.finishDeferredSpawn-"]');
    await placeNodeTitle(page, deferred.getByText("Spawn Actor Deferred", { exact: true }), pane.x + 140, pane.y + 40);
    await placeNodeTitle(page, finish.getByText("Finish Deferred Spawn Actor", { exact: true }), pane.x + 460, pane.y + 40);
    const edges = await graph.locator(".react-flow__edge").count();
    await connect(deferred, "execOut", finish, "execIn");
    await connect(deferred, "out", finish, "actor");
    await expect(graph.locator(".react-flow__edge")).toHaveCount(edges + 2);
    // The pin's menu names its type: a Badge, not a plain Actor.
    await finish.locator('[data-handleid="out"][data-handlepos="right"]').click({ button: "right", force: true });
    await expect(page.getByRole("menu")).toContainText("Badge");
    await page.keyboard.press("Escape");
    await page.screenshot({ path: testInfo.outputPath("finish-deferred-spawn.png"), clip: await around(deferred, finish) });
    await expect(graph.getByRole("button", { name: /^\d+ errors?$/ })).toHaveCount(0);
    await noDiagnostics(page);
  });
});
