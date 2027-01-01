import { expect, test, type Locator, type Page } from "@playwright/test";
import { decodeAssetDocument, encodeAssetDocument } from "../packages/assets/src/asset-document";
import { readHassetHeader } from "../packages/assets/src/hasset";
import { createDefaultMigrationRegistry, MATERIAL_PAYLOAD_VERSION } from "../packages/assets/src/migration";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import {
  createActor, createDefaultScene, createMeshComponent, createSceneStreamingActor, eulerDegreesToQuaternion, identitySerializedTransform, MAIN_SCENE_FILE, parseMirrorProperties, parsePortalProperties, PROJECT_FILE,
  type SerializedActor, type SerializedScene,
} from "../packages/core/src/index";
import { createDefaultMaterialDocument } from "../packages/shader-graph/src/document";
import { openMinimalTestProject } from "./minimal-project";
import { openMainScene } from "./open-test-project";
import { clickPlayAndWaitForOverlay, waitForPlayLoaded, waitForPreviewBuildBoot } from "./play";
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

function portal(id: string, name: string, position: Vec, rotation: Vec, link: string | null, materialGuid: string | null = null): SerializedActor {
  const linkTo = link && { $sceneValue: "reference", actorId: link, componentId: `${link}-surface` };
  return createActor(id, name, {
    transform: placed(position, rotation),
    components: [{
      id: `${id}-surface`, classId: "PortalComponent", parentId: null, transform: identitySerializedTransform(),
      properties: { ...parsePortalProperties({ width: 300, height: 300, linkTo, materialGuid }) },
    }],
  });
}

const GAUGE = "00000000-0000-4000-8000-000000000059";
/** The world height above which the Gauge cuts its opening away, in centimetres. */
const CUT = 200;

/** A Portal Material to measure: open below `CUT`, and there green, with a linear Fresnel (1 - cosine) as its red. */
function gaugeMaterial() {
  const doc = createDefaultMaterialDocument("Gauge", "portal");
  const node = (id: string, type: string, properties: Record<string, unknown> = {}) => doc.nodes.push({ id, type, position: { x: 0, y: 0 }, properties });
  const wire = (from: string, out: string, to: string, into: string) =>
    doc.edges.push({ id: `${from}-${to}-${into}`, sourceNodeId: from, sourcePinId: out, targetNodeId: to, targetPinId: into });
  node("world", "input.worldPosition");
  node("axes", "vector.split");
  node("below", "math.subtract", { "default:a": [CUT + doc.alphaCutoff] });
  node("fresnel", "shading.fresnel", { "default:exponent": [1], "default:baseReflectFraction": [0] });
  node("light", "vector.combine", { "default:y": [1] });
  wire("world", "position", "axes", "value");
  wire("axes", "y", "below", "b");
  wire("below", "out", "output", "mask");
  wire("fresnel", "out", "light", "x");
  wire("light", "xyz", "output", "emissive");
  return doc;
}

async function projectWith(actors: (camera: SerializedActor) => SerializedActor[]): Promise<Map<string, Uint8Array>> {
  const files = await minimalProjectFiles();
  files.set("assets/Gauge.material.hasset", await encodeAssetDocument({
    guid: GAUGE, type: "Material", name: "Gauge", version: MATERIAL_PAYLOAD_VERSION, payload: gaugeMaterial() as unknown as Record<string, unknown>,
  }));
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
    { dependencies: [...readHassetHeader(sceneFile).dependencies, GAUGE, ...Object.keys(COLORS).map((name) => materialGuid(name as ColorName))] },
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

test("a Portal Material's World Position and Fresnel hold on a turned opening, through another Portal, in a Mirror and at the near plane", async ({ page }) => {
  test.setTimeout(240_000);
  const errors = collectErrors(page);
  type Opening = { position: Vec; rotation: Vec };
  const turned: Opening = { position: [0, 200, 0], rotation: [0, 35, 0] }, rolled: Opening = { position: [3000, 260, 0], rotation: [0, -20, 40] };
  // Seen through the opening of `window`, in front of `exit`; the Mirror's shows only its back to the eye itself.
  const beyond: Opening = { position: [9000, 240, -600], rotation: [0, 155, 0] }, reflected: Opening = { position: [12250, 250, -450], rotation: [0, 160, 0] };
  const near: Opening = { position: [15000, 200, 0], rotation: [0, 50, 0] };
  const files = await projectWith((camera) => [
    camera,
    ...Object.entries({ turned, rolled, beyond, reflected, near }).map(([id, { position, rotation }]) => portal(id, id, position, rotation, null, GAUGE)),
    portal("window", "Window", [6000, 200, 0], [0, 0, 0], "exit"),
    portal("exit", "Exit", [9000, 200, 0], [0, 0, 0], null),
    createActor("mirror", "Mirror", {
      transform: placed([12000, 200, 0]),
      components: [{ id: "mirror-surface", classId: "MirrorComponent", parentId: null, transform: identitySerializedTransform(), properties: { ...parseMirrorProperties({ width: 800, height: 400 }) } }],
    }),
  ]);
  const project = JSON.parse(new TextDecoder().decode(files.get(PROJECT_FILE)!));
  // The gauge is read from its colours: no tone curve.
  project.settings.render.effects = { ...project.settings.render.effects, colorPipeline: { mode: "displaySpace" }, toneMapping: "none" };
  files.set(PROJECT_FILE, new TextEncoder().encode(JSON.stringify(project)));
  await openMinimalTestProject(page, files);
  await openMainScene(page);
  const canvas = page.getByTestId("viewport-canvas");
  const add = (a: Vec, b: Vec, scale = 1): Vec => [a[0] + b[0] * scale, a[1] + b[1] * scale, a[2] + b[2] * scale];
  const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const unit = (a: Vec): Vec => add([0, 0, 0], a, 1 / Math.hypot(...a));
  const turn = (rotation: Vec, v: Vec): Vec => {
    const [x, y, z, w] = eulerDegreesToQuaternion(rotation), q: Vec = [x, y, z], t = add([0, 0, 0], cross(q, v), 2);
    return add(add(v, t, w), cross(q, t));
  };
  const same = (at: Vec): Vec => at, FOV = 0.8;
  /**
   * Looks at `target` from `eye` and compares the opening with what it should show at each place on it: `shown` says
   * where the picture puts a place of the world (through a Portal, in a Mirror), and `eyeThere` whose eye sees it there.
   */
  const measure = async (name: string, { position, rotation }: Opening, eye: Vec, target: Vec, places: readonly (readonly [number, number])[], shown = same, eyeThere = eye, margin = 5) => {
    await page.evaluate(([from, to, fov]) => (window as unknown as Hosts).__hapticViewportTest.setShadowCaptureView(from as Vec, to as Vec, fov as number), [eye, target, FOV] as const);
    const forward = unit(add(target, eye, -1)), right = unit(cross([0, 1, 0], forward)), up = cross(forward, right), normal = turn(rotation, [0, 0, -1]);
    const samples = places.map(([x, y]) => {
      const at = add(position, turn(rotation, [x, y, 0])), ray = add(shown(at), eye, -1), depth = dot(ray, forward);
      return { place: [x, y], at, x: dot(ray, right) / depth / Math.tan(FOV / 2), y: dot(ray, up) / depth / Math.tan(FOV / 2), fresnel: 1 - Math.abs(dot(normal, unit(add(eyeThere, at, -1)))) };
    }).filter(({ at, x, y }) => Math.abs(at[1] - CUT) > margin && Math.abs(x) < 0.85 && Math.abs(y) < 0.7);
    const read = () => canvas.evaluate((node: HTMLCanvasElement, points) => {
      const copy = document.createElement("canvas");
      copy.width = node.width;
      copy.height = node.height;
      const ctx = copy.getContext("2d", { willReadFrequently: true })!;
      ctx.drawImage(node, 0, 0);
      return points.map(({ x, y }) => {
        const [r, g, b] = ctx.getImageData(Math.round(node.width / 2 + x * node.height / 2), Math.round((node.height - y * node.height) / 2), 1, 1).data;
        const red = r! / 255;
        // Black and out of the canvas read the same: neither is the opening's green.
        return g! > 200 && b! < 60 ? red <= 0.04045 ? red / 12.92 : ((red + 0.055) / 1.055) ** 2.4 : null;
      });
    }, samples);
    const report = async () => {
      const found = await read();
      return samples.map(({ place, at, fresnel }, index) => {
        const open = at[1] < CUT, value = found[index]!;
        return { place, height: at[1], open, expected: Number(fresnel.toFixed(3)), value, right: open ? value !== null && Math.abs(value - fresnel) < 0.03 : value === null };
      });
    };
    try {
      await expect.poll(async () => (await report()).filter((row) => !row.right), { timeout: 30_000, message: name }).toEqual([]);
    } finally {
      await canvas.screenshot({ path: test.info().outputPath(`${name}.png`) });
      await test.info().attach(`${name}.json`, { body: JSON.stringify(await report(), null, 1), contentType: "application/json" });
    }
    const rows = await report();
    expect([rows.some((row) => row.open), rows.some((row) => !row.open)], `${name}: both sides of the cut`).toEqual([true, true]);
    return rows.filter((row) => row.open).map((row) => row.expected);
  };
  const grid = [-120, -60, 0, 60, 120].flatMap((x) => [-120, -90, -60, -30, 30, 60, 90, 120].map((y) => [x, y] as const));

  await measure("turned", turned, [0, 200, -500], [0, 200, 0], grid);
  await measure("rolled", rolled, [3000, 230, -500], [3000, 240, 0], grid);
  // Facing it, a Fresnel is 0; along it, it nears 1.
  expect(Math.min(...await measure("facing", turned, add(turned.position, turn(turned.rotation, [0, -30, -500])), add(turned.position, [0, -30, 0]), grid))).toBeLessThan(0.01);
  expect(Math.max(...await measure("grazing", turned, add(turned.position, turn(turned.rotation, [-400, 0, -40])), turned.position, grid))).toBeGreaterThan(0.85);
  // The way through `window` is half a turn about its middle, and on to `exit`.
  await measure("through", beyond, [6000, 200, -500], [6000, 200, 0], grid, ([x, y, z]) => [15000 - x, y, -z], [9000, 200, 500]);
  await measure("mirrored", reflected, [11800, 200, -500], [12030, 220, 0], grid, ([x, y, z]) => [x, y, -z], [11800, 200, 500]);
  // Nearer than the near plane (10 cm), where flat geometry on that plane, facing the eye, stands in for the opening: its
  // own heights and normal are others.
  const eye = add(near.position, turn(near.rotation, [0, 1, -5]));
  await measure("near", near, eye, add(near.position, turn(near.rotation, [0, 1, 500])), [-1.5, -0.7, 0, 0.7, 1.5].flatMap((x) => [[x, 0.3], [x, -0.4]] as const), same, eye, 0.2);
  expect(errors).toEqual([]);
});

const ROOM = "00000000-0000-4000-8000-000000000058";
for (const host of ["Play", "a Preview Build"] as const) {
  test(`a Portal in view brings the Scene behind it by Auto Load in ${host}`, async ({ page }) => {
    test.setTimeout(240_000);
    const errors = collectErrors(page);
    const files = await projectWith((camera) => {
      camera.transform = placed([0, 200, -500]);
      const streaming = createSceneStreamingActor("room", ROOM, "Room", placed([9000, 0, 0]));
      // 4 m from the Portal and 90 m from the room: only the view asks for it.
      Object.assign(streaming.components[0]!.properties, { autoLoad: true, boundsSize: [1000, 1000, 2000], loadDistance: 100, unloadDistance: 100 });
      return [camera, portal("door", "Door", [0, 200, 0], [0, 0, 0], "exit"), portal("exit", "Exit", [9000, 200, 0], [0, 0, 0], null), streaming];
    });
    const room = createDefaultScene();
    Object.assign(room, { name: "Room", actors: [cube("red", "Red Wall", [0, 200, -700], [1200, 1200, 20], "Red")] });
    room.settings.defaultCameraActorId = null;
    files.set("assets/Room.scene.hasset", await encodeAssetDocument({
      guid: ROOM, type: "Scene", name: "Room", version: createDefaultMigrationRegistry().currentVersion("Scene"), payload: room as unknown as Record<string, unknown>,
    }, { dependencies: [materialGuid("Red")] }));
    const main = await decodeAssetDocument(files.get(MAIN_SCENE_FILE)!);
    files.set(MAIN_SCENE_FILE, await encodeAssetDocument(main, { dependencies: [...readHassetHeader(files.get(MAIN_SCENE_FILE)!).dependencies, ROOM] }));
    await openMinimalTestProject(page, files);
    await openMainScene(page);
    let canvas = page.getByTestId("play-canvas");
    if (host === "Play") {
      await clickPlayAndWaitForOverlay(page);
      await waitForPlayLoaded(page);
    } else {
      await page.getByTestId("debug-menu").click();
      await page.getByTestId("preview-build-toggle").click();
      await page.getByTestId("play-preview").click();
      await waitForPreviewBuildBoot(page);
      canvas = page.frameLocator('[data-testid="preview-build-iframe"]').getByTestId("player-canvas");
    }
    await expectThrough(canvas, "Red", "room");
    expect(errors).toEqual([]);
  });
}
