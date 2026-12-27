import { expect, test, type Locator, type Page } from "@playwright/test";
import { createActor, createDefaultScene, createDefaultSceneLayer, createMeshComponent, MAIN_SCENE_FILE, UNITS_PER_METRE } from "../packages/core/src/index.ts";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { createDefaultMaterialDocument } from "../packages/shader-graph/src/document";
import { guidForPath } from "./material-graph";
import { openMinimalTestProject } from "./minimal-project";
import { createContentBrowserAsset, openMainScene } from "./open-test-project";
import { clickPlayAndWaitForOverlay } from "./play";
import { expectPlayRefusedUntilTrusted, trustProject } from "./project-trust";
import { saveAllIfEnabled } from "./save-all";

const CODE_PATH = "assets/Driver.code.hasset";

/** Makes the hero jump, sets the HUD's 2D Slider and writes its value into the 2D Text; says how high the jump went. */
const SOURCE = `export default class Driver extends Actor {
  movement: MovementComponent | null = null;
  ground = 0;
  peak = 0;

  override async beginPlay() {
    super.beginPlay();
    this.movement = Engine.Component.getFirstComponentOfType(MovementComponent);
    const slider = Engine.Component.getFirstComponentOfType(Slider2DComponent);
    slider.setValue(1);
    Engine.Component.getFirstComponentOfType(Text2DComponent).text = "Volume " + slider.value * 100;
    while (!this.movement.isGrounded) await Engine.Timers.delay(0.05);
    this.ground = Engine.Transform.getActorLocation(this.movement.owner).y;
    this.movement.jumpSpeed = 700;
    this.movement.jump();
    while (this.movement.isGrounded) await Engine.Timers.delay(0.02);
    while (!this.movement.isGrounded) await Engine.Timers.delay(0.02);
    this.print("Jumped " + (this.peak > 100 ? "high" : "low"), 60);
    this.print("Reads " + Engine.Component.getFirstComponentOfType(Text2DComponent).text, 60);
  }

  override tick(deltaSeconds: number) {
    if (this.ground > 0) this.peak = Math.max(this.peak, Engine.Transform.getActorLocation(this.movement.owner).y - this.ground);
  }
}
`;

/** The Code tab's CodeMirror text. */
function codeSource(page: Page) {
  return page.getByTestId("code-asset-editor").locator(".cm-content");
}

/** The play canvas's color at `x`, `y` in the Scene Layer's 3200 x 1800 pixels. */
async function colorAt(canvas: Locator, x: number, y: number) {
  return canvas.evaluate((node: HTMLCanvasElement, point) => {
    const copy = document.createElement("canvas");
    copy.width = node.width;
    copy.height = node.height;
    const context = copy.getContext("2d")!;
    context.drawImage(node, 0, 0);
    const [r, g, b] = context.getImageData(Math.round((0.5 + point.x / 3200) * copy.width), Math.round((0.5 - point.y / 1800) * copy.height), 1, 1).data;
    return r! > 220 && g! < 30 && b! < 30 ? "red" : b! > 220 && r! < 30 && g! < 30 ? "blue" : "other";
  }, { x, y });
}

test("a Code class uses engine components: completion lists their members, and in Play a character jumps, a 2D Slider moves and a 2D Text changes", async ({ page }) => {
  test.setTimeout(240_000);
  const M = UNITS_PER_METRE;
  const files = await minimalProjectFiles(), versions = createDefaultMigrationRegistry();
  const document = (guid: string, type: string, name: string, payload: unknown) =>
    encodeAssetDocument({ guid, type, name, version: versions.currentVersion(type), payload: payload as Record<string, unknown> });
  const at = (x: number, y: number, z = 0) => ({ transform: { position: [x, y, z] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [1, 1, 1] as [number, number, number] } });
  const guids = { layer: "00000000-0000-4000-8000-000000000071", red: "00000000-0000-4000-8000-000000000072", blue: "00000000-0000-4000-8000-000000000073" };
  for (const [guid, name, color] of [[guids.red, "Red", [1, 0, 0]], [guids.blue, "Blue", [0, 0, 1]]] as const) {
    const material = createDefaultMaterialDocument(name, "ui");
    material.nodes[0]!.properties.value = [...color];
    files.set(`assets/${name}.material.hasset`, await document(guid, "Material", name, material));
  }
  const layer = createDefaultSceneLayer();
  layer.settings.canvas = { ...layer.settings.canvas, sizeMode: "custom", customSizePx: { width: 3200, height: 1800 } };
  layer.actors = [
    createActor("slider", "Slider", { classId: "SceneLayerActor", ...at(0, 600), components: [{ id: "slider-control", classId: "2DSliderComponent", properties: {
      width: 800, height: 100, min: 0, max: 1, value: 0, backgroundMaterialGuid: guids.red, trackMaterialGuid: guids.red, fillMaterialGuid: guids.red, thumbMaterialGuid: guids.blue } }] }),
    createActor("label", "Label", { classId: "SceneLayerActor", ...at(0, 300), components: [{ id: "label-text", classId: "2DTextComponent", properties: { text: "Volume", size: 120 } }] }),
  ];
  files.set("assets/Hud.scenelayer.hasset", await document(guids.layer, "SceneLayer", "Hud", layer));
  const scene = createDefaultScene();
  scene.actors = [
    ...scene.actors.filter((actor) => actor.id === scene.settings.defaultCameraActorId),
    createActor("hero", "Hero", { ...at(0, 1.2 * M), components: [createMeshComponent("hero-mesh"), { id: "hero-movement", classId: "MovementComponent", properties: {} }] }),
    createActor("floor", "Floor", { ...at(0, -0.5 * M), components: [
      { id: "floor-body", classId: "RigidBodyComponent", properties: { motionType: "static" } },
      { id: "floor-collider", classId: "ColliderComponent", properties: { shape: { kind: "box", halfExtents: { x: 50 * M, y: 0.5 * M, z: 50 * M } } } },
    ] }),
  ];
  scene.settings.sceneLayers = [{ assetGuid: guids.layer, zOrder: 0, enabled: true }];
  files.set(MAIN_SCENE_FILE, await document("00000000-0000-4000-8000-000000000001", "Scene", "Main", scene));
  await openMinimalTestProject(page, files);

  await createContentBrowserAsset(page, "Code", "Driver", "Actor", { save: false });
  const codeTab = page.locator('[data-testid="document-tab"][data-document-kind="code"]');
  if ((await codeTab.getAttribute("data-active")) !== "true") await codeTab.getByTestId("document-tab-select").click();
  await expect(codeSource(page)).toContainText("export default class Driver extends Actor {");
  await codeSource(page).click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText(SOURCE);
  await expect(page.getByTestId("code-problems")).toHaveCount(0);

  // On an empty line of tick, the members of the field's component, its own first and typed.
  await codeSource(page).locator(".cm-line", { hasText: "override tick(" }).click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.insertText("this.movement");
  await page.keyboard.type(".");
  const list = page.locator(".cm-tooltip-autocomplete");
  await expect(list).toContainText("maxSpeed");
  await page.keyboard.type("jum");
  await expect(list.locator("li", { hasText: "jump()" }).or(list.locator("li", { hasText: "() => void" })).first()).toBeVisible();
  await page.keyboard.press("Escape");
  // A name the Movement does not have is a problem as soon as it is written.
  await page.keyboard.insertText("ped = 1;");
  await expect(page.getByTestId("code-problems")).toContainText("Movement has no jumped, so this sets nothing.");
  for (let index = 0; index < "this.movement.jumped = 1;".length; index++) await page.keyboard.press("Backspace");
  await expect(page.getByTestId("code-problems")).toHaveCount(0);
  await saveAllIfEnabled(page);

  await openMainScene(page);
  await page.getByTestId("outliner-add-actor").click();
  await page.getByTestId("place-actors-catalog-search").fill("Driver");
  await page.getByTestId(`place-actors-item-asset-${await guidForPath(page, CODE_PATH)}`).click();
  // The project came from outside this computer: Play refuses its Code until a person trusts the project.
  await expectPlayRefusedUntilTrusted(page, ["Driver"], "Code");
  await trustProject(page);
  await clickPlayAndWaitForOverlay(page);
  const prints = page.getByTestId("print-overlay");
  await expect(prints).toContainText("Reads Volume 100", { timeout: 90_000 });
  await expect(prints).toContainText("Jumped high");
  // The thumb stands at the right end, which the authored value 0 left red.
  const canvas = page.getByTestId("play-canvas");
  await expect.poll(() => colorAt(canvas, 390, 600), { timeout: 30_000 }).toBe("blue");
  await expect.poll(() => colorAt(canvas, -390, 600)).toBe("red");
  await page.getByTestId("play-overlay-close").click();
});
