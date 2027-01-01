import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  createActor,
  createDefaultScene,
  createMeshComponent,
  createSkyboxComponent,
  identitySerializedTransform,
  lookAtRotation,
  parseReflectionProbeProperties,
  type SerializedScene,
} from "../packages/core/src/index.ts";
import { openMainScene, openTestProject } from "./open-test-project";
import { setPreviewScene } from "./preview-parity";
import { clickPlayAndWaitForOverlay, waitForPlayLoaded } from "./play";

/** The room stands 30 m from the world's origin, where the mesh a batch draws from stands: each shape reflects by its own place. */
const AT = 3_000;
const EYE: [number, number, number] = [AT, 150, -250];
const BALL: [number, number, number] = [AT, 120, 100];

/** Mean brightness of the canvas centre, where the ball sits. */
function centreBrightness(canvas: Locator): Promise<number> {
  return canvas.evaluate((node: HTMLCanvasElement) => {
    if (!node.width || !node.height) return 0;
    const copy = document.createElement("canvas");
    copy.width = copy.height = 8;
    const context = copy.getContext("2d")!;
    const side = Math.min(node.width, node.height) * 0.08;
    context.drawImage(node, (node.width - side) / 2, (node.height - side) / 2, side, side, 0, 0, 8, 8);
    const pixels = context.getImageData(0, 0, 8, 8).data;
    let sum = 0;
    for (let i = 0; i < pixels.length; i += 4) sum += (pixels[i]! + pixels[i + 1]! + pixels[i + 2]!) / 3;
    return sum / (pixels.length / 4);
  });
}

/**
 * A closed, lightless room around a grey ball, under the default sky: only image-based lighting
 * reaches the ball. Without the probe it takes the sky's light; with it, the captured room's. The grey
 * walls reflect only part of the sky light that reaches them, so the room lights the ball more dimly
 * than the sky does, whatever the sky's colours. Its actors are the kind Place Actors makes.
 */
function room(probe: boolean): SerializedScene {
  const scene = createDefaultScene();
  scene.settings.environmentColor = [0, 0, 0];
  scene.settings.grid.showGrid = false;
  scene.settings.shadowOverrides = { enabled: false };
  // Brightness on screen stands for light: without the project's Contrast, which darkens what is dim, or its sky light.
  scene.settings.effectsOverrides = { contrast: 1 };
  scene.settings.environmentLighting = { intensity: 1 };
  const camera = scene.actors.find((actor) => actor.id === scene.settings.defaultCameraActorId)!;
  camera.transform = { position: EYE, rotation: lookAtRotation(EYE, BALL), scale: [1, 1, 1] };
  const wall = (id: string, position: [number, number, number], scale: [number, number, number]) =>
    createActor(id, id, { classId: "MeshActor", transform: { ...identitySerializedTransform(), position, scale }, components: [createMeshComponent(`${id}-mesh`, "box")] });
  scene.actors = [
    camera,
    createActor("sky", "Skybox", { components: [createSkyboxComponent("sky-component")] }),
    wall("floor", [AT, -10, 0], [8, 0.2, 8]),
    wall("ceiling", [AT, 410, 0], [8, 0.2, 8]),
    wall("north", [AT, 200, 410], [8, 4.4, 0.2]),
    wall("south", [AT, 200, -410], [8, 4.4, 0.2]),
    wall("east", [AT + 410, 200, 0], [0.2, 4.4, 8]),
    wall("west", [AT - 410, 200, 0], [0.2, 4.4, 8]),
    createActor("ball", "Ball", {
      classId: "MeshActor",
      transform: { ...identitySerializedTransform(), position: BALL, scale: [1.2, 1.2, 1.2] },
      components: [createMeshComponent("ball-mesh", "sphere")],
    }),
    createActor("probe", "Reflection Probe", {
      classId: "ReflectionProbeActor",
      transform: { ...identitySerializedTransform(), position: [AT, 200, 0] },
      components: [{ id: "probe-box", classId: "ReflectionProbeComponent", properties: { ...parseReflectionProbeProperties({ size: [800, 400, 800], enabled: probe }) }, parentId: null }],
    }),
  ];
  return scene;
}

/**
 * Wait until the ball shows the room: much darker than under the sky, since every face of the capture sees closed walls,
 * but still lit (not a black capture). Measured: 0.47 of its brightness under the sky.
 */
async function expectRoomLit(canvas: Locator, skyLit: number) {
  await expect.poll(async () => {
    const share = (await centreBrightness(canvas)) / skyLit;
    return share > 0.3 && share < 0.7 ? "room-lit" : `${share.toFixed(2)} of sky-lit brightness`;
  }, { timeout: 30_000 }).toBe("room-lit");
}

async function aimEditor(page: Page) {
  await page.evaluate(([eye, target]) => (window as unknown as {
    __hapticViewportTest: { setShadowCaptureView(position: number[], target: number[], fov: number): void };
  }).__hapticViewportTest.setShadowCaptureView(eye, target, 0.8), [EYE, BALL] as const);
}

test("a Reflection Probe lights surfaces in its box from the captured room in the editor and Play", async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on("console", (message) => {
    if (["warning", "error"].includes(message.type()) && /reflection probe|environment (filtering|lighting) failed|GL_INVALID|WebGL: INVALID_/i.test(message.text())) errors.push(message.text());
  });
  await openTestProject(page);
  await openMainScene(page);
  const viewport = page.getByTestId("viewport-canvas");
  const ready = () => expect(page.getByTestId("viewport-panel")).toHaveAttribute("data-scene-ready", "true", { timeout: 30_000 });

  await setPreviewScene(page, room(false));
  await ready();
  await aimEditor(page);
  await page.waitForTimeout(1_500);
  const skyLit = await centreBrightness(viewport);
  await viewport.screenshot({ path: testInfo.outputPath("probe-off.png") });
  expect(skyLit).toBeGreaterThan(40);

  await setPreviewScene(page, room(true));
  await ready();
  await aimEditor(page);
  // Probes recapture once editing settles, then filter on the GPU.
  try {
    await expectRoomLit(viewport, skyLit);
  } finally {
    await viewport.screenshot({ path: testInfo.outputPath("probe-on.png") });
  }

  // Every settled edit captures again. With the room gone the probe shows the ball the sky, about twice the room's
  // light; with it back, the room once more.
  const roomLit = await centreBrightness(viewport);
  const open = room(true);
  open.actors = open.actors.filter((actor) => !["floor", "ceiling", "north", "south", "east", "west"].includes(actor.id));
  await setPreviewScene(page, open);
  await ready();
  await aimEditor(page);
  try {
    await expect.poll(async () => (await centreBrightness(viewport)) / roomLit, { timeout: 30_000 }).toBeGreaterThan(1.5);
  } finally {
    await viewport.screenshot({ path: testInfo.outputPath("probe-open.png") });
  }
  await setPreviewScene(page, room(true));
  await ready();
  await aimEditor(page);
  await expectRoomLit(viewport, skyLit);

  await clickPlayAndWaitForOverlay(page);
  // The ball shows once the first frame presents.
  await waitForPlayLoaded(page, 60_000);
  const play = page.getByTestId("play-canvas");
  await expectRoomLit(play, skyLit);
  await play.screenshot({ path: testInfo.outputPath("play-probe.png") });
  expect(errors).toEqual([]);
});
