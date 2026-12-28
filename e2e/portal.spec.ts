import { expect, test, type Locator, type Page } from "@playwright/test";
import { decodeAssetDocument, encodeAssetDocument } from "../packages/assets/src/asset-document";
import { readHassetHeader } from "../packages/assets/src/hasset";
import { MATERIAL_PAYLOAD_VERSION } from "../packages/assets/src/migration";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import {
  createActor, createMeshComponent, eulerDegreesToQuaternion, identitySerializedTransform, MAIN_SCENE_FILE, parsePortalProperties,
  type SerializedActor, type SerializedScene,
} from "../packages/core/src/index";
import { createDefaultMaterialDocument } from "../packages/shader-graph/src/document";
import { openMinimalTestProject } from "./minimal-project";
import { openMainScene } from "./open-test-project";
import { clickPlayAndWaitForOverlay, waitForPlayLoaded } from "./play";
import { SOFTWARE_GL_ARGS } from "./software-gl";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

type Vec = [number, number, number];
type Portals = { portals: number; views: number; culled: Record<"closed" | "behind" | "outside", number> };
type Hosts = {
  __hapticViewportTest: {
    setShadowCaptureView(position: number[], target: number[], fov: number): void;
    portalDiagnostics(): Portals | null;
  };
  __hapticPlayTest: {
    executeConsoleCommand(command: string): Promise<unknown>;
    tickIndex(): number;
    measuredScene(): { activeCamera: { globalPosition: { x: number; y: number; z: number } } | null; onAfterRenderObservable: { add(done: () => void): unknown; remove(observer: unknown): unknown } } | null;
  };
};

const COLORS = { Red: [1, 0, 0], Green: [0, 1, 0], Blue: [0, 0, 1], Grey: [0.35, 0.35, 0.35], White: [0.9, 0.9, 0.9], Magenta: [1, 0, 1] } as const;
type ColorName = keyof typeof COLORS;
const materialGuid = (color: ColorName) => `00000000-0000-4000-8000-00000000005${Object.keys(COLORS).indexOf(color)}`;

const placed = (position: Vec, rotation: Vec = [0, 0, 0], scale: Vec = [1, 1, 1]) =>
  ({ ...identitySerializedTransform(), position, rotation: eulerDegreesToQuaternion(rotation), scale });

/** A cube of `size` centimetres (the built-in one is 150), unlit: the sun differs between turned places. */
function cube(id: string, name: string, position: Vec, size: Vec, color: ColorName): SerializedActor {
  const mesh = createMeshComponent(`${id}-mesh`, "box");
  mesh.properties = { ...mesh.properties, materialGuid: materialGuid(color) };
  return createActor(id, name, { transform: placed(position, [0, 0, 0], size.map((value) => value / 150) as Vec), components: [mesh] });
}

function portal(id: string, name: string, position: Vec, rotation: Vec, link: string | null): SerializedActor {
  const linkTo = link && { $sceneValue: "reference", actorId: link, componentId: `${link}-surface` };
  return createActor(id, name, {
    transform: placed(position, rotation),
    components: [{
      id: `${id}-surface`, classId: "PortalComponent", parentId: null, transform: identitySerializedTransform(),
      properties: { ...parsePortalProperties({ width: 300, height: 300, linkTo }) },
    }],
  });
}

async function projectWith(actors: (camera: SerializedActor) => SerializedActor[]): Promise<Map<string, Uint8Array>> {
  const files = await minimalProjectFiles();
  for (const [name, value] of Object.entries(COLORS)) {
    const material = createDefaultMaterialDocument(name);
    material.shadingModel = "unlit";
    material.nodes.find((node) => node.id === "baseColor")!.properties.value = [...value];
    files.set(`assets/${name}.material.hasset`, await encodeAssetDocument({
      guid: materialGuid(name as ColorName), type: "Material", name, version: MATERIAL_PAYLOAD_VERSION, payload: material as unknown as Record<string, unknown>,
    }));
  }
  const sceneFile = files.get(MAIN_SCENE_FILE)!;
  const decoded = await decodeAssetDocument(sceneFile);
  const scene = decoded.payload as unknown as SerializedScene;
  scene.actors = actors(scene.actors.find((actor) => actor.id === scene.settings.defaultCameraActorId)!);
  files.set(MAIN_SCENE_FILE, await encodeAssetDocument(
    { ...decoded, payload: scene as unknown as Record<string, unknown> },
    { dependencies: [...readHassetHeader(sceneFile).dependencies, ...Object.keys(COLORS).map((name) => materialGuid(name as ColorName))] },
  ));
  return files;
}

/** The canvas as 48 × 32 blocks of average colour. */
async function blocks(canvas: Locator): Promise<number[]> {
  return canvas.evaluate((node: HTMLCanvasElement) => {
    // Read a copy: reading the view canvas itself would change how the browser backs it.
    const copy = document.createElement("canvas");
    copy.width = 48;
    copy.height = 32;
    const ctx = copy.getContext("2d", { willReadFrequently: true })!;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(node, 0, 0, 48, 32);
    return [...ctx.getImageData(0, 0, 48, 32).data];
  });
}

/** How many of the canvas's own pixels are magenta. */
async function magentaPixels(canvas: Locator): Promise<number> {
  return canvas.evaluate((node: HTMLCanvasElement) => {
    const copy = document.createElement("canvas");
    copy.width = node.width;
    copy.height = node.height;
    const ctx = copy.getContext("2d", { willReadFrequently: true })!;
    ctx.drawImage(node, 0, 0);
    const { data } = ctx.getImageData(0, 0, node.width, node.height);
    let count = 0;
    for (let at = 0; at < data.length; at += 4) if (data[at]! > 150 && data[at + 1]! < 90 && data[at + 2]! > 150) count++;
    return count;
  });
}

/** A block a little up and left of the middle, clear of the selection's gizmo. */
async function sample(canvas: Locator): Promise<Vec> {
  const all = await blocks(canvas), at = (11 * 48 + 19) * 4;
  return [all[at]!, all[at + 1]!, all[at + 2]!];
}

/** What shows through the opening: a primary colour, or none of them (black, grey). */
async function expectThrough(canvas: Locator, color: "Red" | "Green" | "Blue" | null, name: string): Promise<void> {
  try {
    await expect.poll(async () => {
      const [r, g, b] = await sample(canvas);
      return r > 120 && g < 90 && b < 90 ? "Red" : g > 120 && r < 90 && b < 90 ? "Green" : b > 120 && r < 90 && g < 90 ? "Blue" : null;
    }, { timeout: 30_000 }).toBe(color);
  } finally {
    await canvas.screenshot({ path: test.info().outputPath(`${name}.png`) });
  }
}

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (["error", "warning"].includes(message.type()) && /shader|VALIDATE_STATUS|ERROR: 0:|GL_INVALID|INVALID_OPERATION|feedback loop|outlived/i.test(message.text())) errors.push(message.text());
  });
  return errors;
}

test("a Portal shows the place its Link to picks, itself included, and draws nothing out of sight", async ({ page }) => {
  test.setTimeout(240_000);
  const errors = collectErrors(page);
  await openMinimalTestProject(page, await projectWith((camera) => [
    camera,
    portal("hall", "Hall Portal", [0, 200, 0], [0, 0, 0], "garden"),
    portal("garden", "Garden Portal", [5000, 200, 0], [0, 0, 0], null),
    portal("cellar", "Cellar Portal", [9000, 200, 0], [0, 0, 0], null),
    // In front of each portal, and wide enough to fill what the opening shows of it.
    cube("red", "Red Wall", [5000, 200, -700], [1200, 1200, 20], "Red"),
    cube("blue", "Blue Wall", [9000, 200, -700], [1200, 1200, 20], "Blue"),
    cube("green", "Green Wall", [0, 200, -900], [1200, 1200, 20], "Green"),
  ]));
  await openMainScene(page);
  const canvas = page.getByTestId("viewport-canvas");
  const look = (from: Vec, to: Vec) => page.evaluate(([position, target]) =>
    (window as unknown as Hosts).__hapticViewportTest.setShadowCaptureView(position!, target!, 0.8), [from, to]);
  const portals = () => page.evaluate(() => (window as unknown as Hosts).__hapticViewportTest.portalDiagnostics()!);
  await look([0, 200, -500], [0, 200, 0]);
  await expectThrough(canvas, "Red", "garden");
  await expect.poll(async () => (await portals()).views).toBe(1);

  const link = async (option: RegExp) => {
    await page.getByRole("button", { name: /^Link to/ }).or(page.getByTestId("property-component-hall-surface-linkTo")).first().click();
    const picker = page.getByTestId("details-portal-link-picker");
    await expect(picker).toBeVisible();
    await picker.getByRole("option", { name: option }).click();
    await expect(picker).toBeHidden();
  };
  await page.getByTestId("tree-row-actor:hall").click();
  await link(/^Cellar Portal/);
  await expectThrough(canvas, "Blue", "cellar");
  // Its own surroundings turned half round: the green wall stands behind this view.
  await link(/^Self/);
  await expectThrough(canvas, "Green", "self");
  await link(/^None/);
  await expectThrough(canvas, null, "none");
  await expect.poll(async () => (await portals()).views).toBe(0);
  await page.getByTestId("undo-document").click();
  await expectThrough(canvas, "Green", "undone");

  // From behind, and out of view: no view is drawn, and it says why.
  await look([0, 200, 500], [0, 200, 0]);
  await expect.poll(async () => { const { views, culled } = await portals(); return [views, culled.behind > 0]; }).toEqual([0, true]);
  await look([0, 200, -500], [0, 200, -5000]);
  await expect.poll(async () => { const { views, culled } = await portals(); return [views, culled.outside > 0]; }).toEqual([0, true]);
  expect(errors).toEqual([]);
});

test("a camera that falls through a floor Portal comes out of a wall without a visible cut", async ({ page }) => {
  test.setTimeout(300_000);
  const errors = collectErrors(page);
  await openMinimalTestProject(page, await projectWith((camera) => {
    // A dynamic body carries the camera: nothing about it knows of portals.
    camera.transform = placed([20, 260, 10]);
    camera.components = [
      ...camera.components.map((component) => ({ ...component, transform: placed([0, 0, 0], [65, 0, 0]) })),
      { id: "body", classId: "RigidBodyComponent", parentId: null, transform: identitySerializedTransform(), properties: { motionType: "dynamic", mass: 1 } },
      { id: "shape", classId: "ColliderComponent", parentId: null, transform: identitySerializedTransform(), properties: { shape: { kind: "sphere", radius: 20 } } },
    ];
    return [
      camera,
      portal("floor", "Floor Portal", [0, 0, 0], [90, 0, 0], "wall"),
      portal("wall", "Wall Portal", [5000, 200, 0], [0, 0, 0], "floor"),
      // Close behind the opening, as the wall a portal hangs on is: it never shows, also where the near plane cuts.
      cube("behind", "Behind", [0, -12, 0], [250, 20, 250], "Magenta"),
      cube("ground-l", "Ground Left", [-650, -10, 0], [1000, 20, 1000], "Grey"),
      cube("ground-r", "Ground Right", [650, -10, 0], [1000, 20, 1000], "Grey"),
      cube("far", "Far Wall", [5000, 1300, -2600], [6000, 5000, 20], "White"),
      cube("red", "Red Block", [4700, 700, -1400], [160, 240, 160], "Red"),
      cube("blue", "Blue Block", [5320, 1150, -1700], [200, 160, 160], "Blue"),
      cube("green", "Green Block", [5060, 560, -900], [60, 60, 60], "Green"),
    ];
  }));
  await openMainScene(page);
  await clickPlayAndWaitForOverlay(page);
  await waitForPlayLoaded(page);
  const canvas = page.getByTestId("play-canvas");
  await page.evaluate(() => (window as unknown as Hosts).__hapticPlayTest.executeConsoleCommand("pause"));
  // The first frame Play shows has the view through the floor already.
  const first = await blocks(canvas);
  await canvas.screenshot({ path: test.info().outputPath("first.png") });
  expect(first.filter((_, index) => index % 4 === 0 && first[index]! + first[index + 1]! + first[index + 2]! < 30).length, "black blocks").toBe(0);
  /** One tick on, drawn: where the camera is and what it shows. */
  const step = async () => {
    const x = await page.evaluate(async () => {
      const play = (window as unknown as Hosts).__hapticPlayTest, before = play.tickIndex(), scene = play.measuredScene()!;
      // A paused Play draws only what changed: the step is drawn once a render has followed it and no more come.
      let drawnAt = Infinity;
      const observer = scene.onAfterRenderObservable.add(() => { if (play.tickIndex() !== before) drawnAt = performance.now(); });
      await play.executeConsoleCommand("step");
      while (performance.now() - drawnAt < 100 || drawnAt === Infinity) await new Promise((resolve) => setTimeout(resolve, 10));
      scene.onAfterRenderObservable.remove(observer);
      return scene.activeCamera!.globalPosition.x;
    });
    return { x, picture: await blocks(canvas), behind: await magentaPixels(canvas) };
  };
  const differences: number[] = [], behind: number[] = [];
  let last = await step(), crossed = -1;
  for (let tick = 0; tick < 90 && (crossed < 0 || tick < crossed + 6); tick++) {
    const next = await step();
    if (crossed < 0 && Math.abs(next.x - last.x) > 1000) {
      crossed = tick;
      await canvas.screenshot({ path: test.info().outputPath("through.png") });
    }
    differences.push(next.picture.reduce((sum, value, index) => sum + Math.abs(value - last.picture[index]!), 0) / next.picture.length);
    behind.push(next.behind);
    last = next;
  }
  expect(crossed, "the camera went through").toBeGreaterThan(0);
  // The wall ahead is far off and the ground out of sight, so near the opening one frame hardly differs from the next: a
  // frame that shows anything else on the way through, before it or after it, differs by ten times as much.
  const around = differences.slice(crossed - 5, crossed + 6);
  expect(around).toHaveLength(11);
  expect(Math.max(...around), differences.map((value) => value.toFixed(2)).join(" ")).toBeLessThan(1.5);
  expect(behind, "what stands behind the opening").toEqual(behind.map(() => 0));
  const [r, g, b] = [0, 1, 2].map((channel) => last.picture.filter((value, index) => index % 4 === channel && value > 200).length);
  expect(Math.min(r!, g!, b!), "the far wall is in the picture").toBeGreaterThan(100);
  expect(errors).toEqual([]);
});
