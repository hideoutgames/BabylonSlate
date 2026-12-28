import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { decodeAssetDocument, encodeAssetDocument } from "../packages/assets/src/asset-document";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import {
  createActor, createDefaultScene, createMeshComponent, MAIN_CLASS_FILE, MAIN_SCENE_FILE, normalizeInputAssetPayload,
  type SerializedComponent, type SerializedGraph, type SerializedScene,
} from "../packages/core/src/index";
import { readHassetHeader } from "../packages/assets/src/hasset";
import { placedInstanceRows } from "./class-instance";
import { openMinimalTestProject } from "./minimal-project";
import { openAssetFromBrowser, openMainScene } from "./open-test-project";
import { clickPlayAndWaitForOverlay } from "./play";
import { trustProject } from "./project-trust";
import { SOFTWARE_GL_ARGS } from "./software-gl";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS }, viewport: { width: 1280, height: 800 } });

type PlayHost = { __hapticPlayTest: {
  tickIndex(): number;
  problemLogs(): Array<{ severity: string; message: string }>;
  executeConsoleCommand(line: string): Promise<{ success: boolean; output: string }>;
} };

const LOOK = { Name: "Mouse Look", Asset: "20000000-0000-4000-8000-000000000001" };
const REPORT = { Name: "Report", Asset: "20000000-0000-4000-8000-000000000002" };
const CURSOR = { Name: "Cursor", Asset: "20000000-0000-4000-8000-000000000003" };
const FAIL = { Name: "Fail", Asset: "20000000-0000-4000-8000-000000000004" };
const STOP = { Name: "Stop", Asset: "20000000-0000-4000-8000-000000000005" };
const TURN = { id: "turn", kind: "variable", name: "Turn", typeId: "float", defaultValue: 0 };

/** The player's rows: a body, and a camera behind it on a Spring Arm, so turning the actor turns the view round it. */
const playerComponents = (): SerializedComponent[] => [
  createMeshComponent("prefab-mesh", "box"),
  { id: "arm", classId: "SpringArmComponent", parentId: null, properties: { armLength: 500 }, transform: { position: [0, 100, 0], rotation: [0.13, 0, 0, 0.99], scale: [1, 1, 1] } },
  { id: "camera", classId: "CameraComponent", parentId: "arm", properties: { fieldOfView: 70 }, transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } },
];

/**
 * A third-person player: Event Tick adds Mouse Look (Mouse X, a quarter of a degree a pixel) to Turn and turns the actor
 * to it. K logs `TURN <degrees> <locked>`; C shows the cursor for a second, then hides it again. E logs an
 * error, which stops Play there, and B runs a Log node for a breakpoint.
 */
function lookGraph(): SerializedGraph {
  const node = (id: string, type: string, x: number, y: number, data: Record<string, unknown> = {}) =>
    ({ id, type, position: { x, y }, data: { ...data, __nodeType: type } });
  const wire = (source: string, sourceHandle: string, target: string, targetHandle: string) =>
    ({ id: `${source}:${sourceHandle}:${target}:${targetHandle}`, source, sourceHandle, target, targetHandle });
  const turn = { variableName: TURN.name, variableId: TURN.id, scope: "member", implicitSelf: true, typeId: "float" };
  return {
    nodes: [
      node("tick", "flow.event.tick", 0, 0),
      node("look", "input.getAxisValue", 0, 200, { valueType: "1d", "default:input": LOOK }),
      node("turn-now", "variables.get", 0, 340, turn),
      node("add", "math.add", 300, 200),
      node("set-turn", "variables.set", 600, 0, turn),
      node("self", "actor.getSelf", 600, 340),
      node("turned", "variables.get", 600, 200, turn),
      node("rotator", "struct.makeRotator", 900, 200, { "default:pitch": 0, "default:roll": 0 }),
      node("rotate", "transform.setRotation", 1200, 0),
      node("report", "input.actionEvent", 0, 600, { valueType: "button", "default:binding": { Input: REPORT } }),
      node("report-turn", "variables.get", 0, 800, turn),
      node("report-locked", "input.isMouseLocked", 0, 940),
      node("text", "string.format", 300, 800, { "default:format": "TURN {turn} {locked}" }),
      node("log", "debug.log", 600, 600, { severity: "warning" }),
      node("cursor", "input.actionEvent", 0, 1200, { valueType: "button", "default:binding": { Input: CURSOR } }),
      node("show", "input.showCursor", 300, 1200),
      node("wait", "timers.delay", 600, 1200, { "default:duration": 1 }),
      node("hide", "input.hideCursor", 900, 1200),
      node("fail", "input.actionEvent", 0, 1500, { valueType: "button", "default:binding": { Input: FAIL } }),
      node("error", "debug.log", 300, 1500, { severity: "error", "default:message": "Health is missing" }),
      node("stop", "input.actionEvent", 0, 1800, { valueType: "button", "default:binding": { Input: STOP } }),
      node("reached", "debug.log", 300, 1800, { severity: "log", "default:message": "Reached" }),
    ],
    edges: [
      wire("tick", "execOut", "set-turn", "execIn"), wire("turn-now", "value", "add", "a"), wire("look", "value", "add", "b"),
      wire("add", "out", "set-turn", "value"), wire("set-turn", "execOut", "rotate", "execIn"),
      wire("self", "out", "rotate", "target"), wire("turned", "value", "rotator", "yaw"), wire("rotator", "out", "rotate", "rotation"),
      wire("report", "started", "log", "execIn"), wire("report-turn", "value", "text", "arg:turn"), wire("report-locked", "locked", "text", "arg:locked"),
      wire("text", "out", "log", "message"),
      wire("cursor", "started", "show", "execIn"), wire("show", "execOut", "wait", "execIn"), wire("wait", "execOut", "hide", "execIn"),
      wire("fail", "started", "error", "execIn"), wire("stop", "started", "reached", "execIn"),
    ],
    members: [TURN],
    components: playerComponents(),
  } as unknown as SerializedGraph;
}

async function mouseLookProject(): Promise<Map<string, Uint8Array>> {
  const files = await minimalProjectFiles();
  for (const [{ Name, Asset }, type, valueType, binding] of [
    [LOOK, "InputAxis", "1d", { device: "mouseAxis", code: "x", scale: 0.25 }],
    [REPORT, "InputAction", "button", { device: "key", code: "KeyK" }],
    [CURSOR, "InputAction", "button", { device: "key", code: "KeyC" }],
    [FAIL, "InputAction", "button", { device: "key", code: "KeyE" }],
    [STOP, "InputAction", "button", { device: "key", code: "KeyB" }],
  ] as const) {
    const payload = normalizeInputAssetPayload(type, { valueType, bindings: [{ id: "binding-1", ...binding }] });
    files.set(`assets/Input/${Name}.${type === "InputAction" ? "inputaction" : "inputaxis"}.hasset`, await encodeAssetDocument(
      { guid: Asset, type, name: Name, version: 1, payload: payload as unknown as Record<string, unknown> },
      { headerMeta: { valueType } },
    ));
  }
  const classDocument = await decodeAssetDocument(files.get(MAIN_CLASS_FILE)!);
  files.set(MAIN_CLASS_FILE, await encodeAssetDocument(
    { ...classDocument, payload: lookGraph() as unknown as Record<string, unknown> }, { parentClass: "Actor" },
  ));
  const sceneFile = files.get(MAIN_SCENE_FILE)!;
  const sceneDocument = await decodeAssetDocument(sceneFile);
  const scene = sceneDocument.payload as unknown as SerializedScene;
  const player = createActor("actor-1", "Player", { classId: "main", components: placedInstanceRows(playerComponents()) });
  // Boxes all round, so a turned view shows.
  const around = [0, 1, 2, 3, 4, 5].map((index) => createActor(`box-${index}`, `Box ${index}`, {
    components: [createMeshComponent(`mesh-${index}`, "box")],
    transform: { position: [Math.sin(index) * 600, 0, Math.cos(index) * 600], rotation: [0, 0, 0, 1], scale: [1, 1 + index, 1] },
  }));
  scene.actors = [player, ...around, ...createDefaultScene().actors.filter((actor) => actor.components.some((row) => row.classId === "LightComponent"))];
  scene.settings.defaultCameraActorId = player.id;
  files.set(MAIN_SCENE_FILE, await encodeAssetDocument(
    { ...sceneDocument, payload: scene as unknown as Record<string, unknown> }, { dependencies: readHassetHeader(sceneFile).dependencies },
  ));
  return files;
}

const lines = (page: Page) => page.evaluate(() =>
  (window as unknown as PlayHost).__hapticPlayTest.problemLogs().map((log) => log.message).filter((message) => message.startsWith("TURN ")));

/** The degrees the view has turned and whether the game reads the mouse as locked, as of K's own press. */
async function look(page: Page): Promise<{ turn: number; locked: boolean }> {
  const before = (await lines(page)).length;
  await page.keyboard.press("KeyK");
  await expect.poll(async () => (await lines(page)).length, { timeout: 30_000 }).toBeGreaterThan(before);
  const [, turn, locked] = (await lines(page)).at(-1)!.split(" ");
  return { turn: Number(turn), locked: locked === "true" };
}

const canvasLocked = (page: Page) => page.evaluate(() =>
  document.pointerLockElement !== null && document.pointerLockElement === document.querySelector("[data-testid=play-canvas]"));

/** Every time the mouse was locked (true) or let go (false) since `watchLock`, so a lock that comes back at once still shows. */
const watchLock = (page: Page) => page.evaluate(() => {
  const changes: boolean[] = [];
  (window as unknown as { __lockChanges: boolean[] }).__lockChanges = changes;
  document.addEventListener("pointerlockchange", () => changes.push(Boolean(document.pointerLockElement)));
});
const lockChanges = (page: Page) => page.evaluate(() => (window as unknown as { __lockChanges: boolean[] }).__lockChanges);

/**
 * Moves the locked mouse `pixels` to the right, 80 an event, as the browser reports a locked one. They are sent in the
 * page: a headless browser has no cursor to hold, so it takes back every movement of a driven mouse while it is locked.
 */
const moveLocked = (page: Page, pixels: number) => page.getByTestId("play-canvas").evaluate(async (canvas, pixels) => {
  for (let step = 0; step < pixels / 80; step++) {
    canvas.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, pointerType: "mouse", button: -1, movementX: 80 }));
    await new Promise((resolve) => setTimeout(resolve, 7));
  }
}, pixels);

const command = (page: Page, line: string) => page.evaluate((line) => (window as unknown as PlayHost).__hapticPlayTest.executeConsoleCommand(line), line);

test("the view turns with the mouse: over the view before a press, past its edge once locked, until Escape and Stop", async ({ page }) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(40_000);
  // Each poll presses K and waits for the game's answer, which software GL can hold back.
  const polled = expect.configure({ timeout: 30_000 });
  await openMinimalTestProject(page, await mouseLookProject());
  expect(await page.evaluate(() => (window as unknown as { __hapticTest: { ensureMainGraphOpen(): Promise<boolean> } }).__hapticTest.ensureMainGraphOpen())).toBe(true);
  const reached = page.getByTestId("graph-panel").locator('.react-flow__node[data-id="reached"]');
  await page.locator('[data-testid="document-tab"][data-document-kind="graph"]').getByTestId("document-tab-select").click();
  await reached.locator("[data-node-title]").click({ button: "right", timeout: 30_000 });
  await page.getByRole("menuitem", { name: "Add Breakpoint" }).click();
  await expect(reached.locator('[data-breakpoint="enabled"]')).toHaveCount(1);
  await openMainScene(page);
  await clickPlayAndWaitForOverlay(page);
  await polled.poll(() => page.evaluate(() => (window as unknown as PlayHost).__hapticPlayTest.tickIndex()), { timeout: 60_000 }).toBeGreaterThan(10);
  // Cheap frames at a rate software GL holds on a busy machine: above it they run back to back and starve the page,
  // which then neither takes the test's keys nor answers it.
  for (const line of ["quality low", "framecap 15"]) expect((await command(page, line)).success).toBe(true);
  const canvas = page.getByTestId("play-canvas");
  await canvas.focus();
  const box = (await canvas.boundingBox())!;
  const middle = { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) };

  // Unlocked, the view turns by what the mouse moved over it: 100 pixels are 25 degrees.
  await page.mouse.move(middle.x, middle.y);
  const start = await look(page);
  await page.mouse.move(middle.x + 100, middle.y, { steps: 5 });
  await polled.poll(async () => (await look(page)).turn - start.turn).toBeCloseTo(25, 3);
  expect(await canvasLocked(page)).toBe(false);

  // A press locks, without turning the view. From here movement keeps coming, however far the mouse goes.
  await page.mouse.click(middle.x + 100, middle.y);
  await polled.poll(() => canvasLocked(page)).toBe(true);
  const locked = await look(page);
  expect(locked).toEqual({ turn: expect.closeTo(start.turn + 25, 3), locked: true });
  await moveLocked(page, 4000);
  await polled.poll(async () => (await look(page)).turn - locked.turn).toBeCloseTo(1000, 2);
  // The same travel turns as far at any frame rate.
  for (const fps of [5, 15]) {
    expect((await command(page, `framecap ${fps}`)).success).toBe(true);
    const from = (await look(page)).turn;
    await moveLocked(page, 720);
    await polled.poll(async () => (await look(page)).turn - from, { message: `at ${fps} frames a second` }).toBeCloseTo(180, 2);
  }

  // Show Cursor lets go; Hide Cursor takes the lock back.
  await watchLock(page);
  await page.keyboard.press("KeyC");
  await polled.poll(() => lockChanges(page)).toEqual([false, true]);
  expect(await canvasLocked(page)).toBe(true);

  // Escape lets go and Play goes on; the next press locks again.
  await page.keyboard.press("Escape");
  await polled.poll(() => canvasLocked(page)).toBe(false);
  await expect(page.getByTestId("play-overlay")).toBeVisible();
  expect((await look(page)).locked).toBe(false);
  await page.mouse.click(middle.x, middle.y);
  await polled.poll(() => canvasLocked(page)).toBe(true);

  // A breakpoint stops Play behind the editor and lets go: the mouse works the editor again. After Resume a press locks.
  await page.keyboard.press("KeyB");
  await expect(page.getByTestId("play-overlay")).toHaveAttribute("data-play-break", "", { timeout: 30_000 });
  await polled.poll(() => canvasLocked(page)).toBe(false);
  await expect(page.getByTestId("focused-graph-node")).toHaveAttribute("data-node-id", "reached");
  await page.locator('[data-testid="document-tab"][data-document-kind="scene"]').getByTestId("document-tab-select").click();
  await expect(page.getByTestId("document-workspace-scene")).toBeVisible();
  await page.getByTestId("play-break-resume").click();
  await expect(canvas).toBeVisible();
  await polled.poll(async () => {
    await page.mouse.click(middle.x, middle.y);
    return canvasLocked(page);
  }).toBe(true);

  // An error does the same, and so does a pause.
  await page.keyboard.press("KeyE");
  await expect(page.getByTestId("play-overlay")).toHaveAttribute("data-play-break", "", { timeout: 30_000 });
  await polled.poll(() => canvasLocked(page)).toBe(false);
  await page.getByTestId("play-break-resume").click();
  await expect(canvas).toBeVisible();
  await polled.poll(async () => {
    await page.mouse.click(middle.x, middle.y);
    return canvasLocked(page);
  }).toBe(true);
  expect((await command(page, "pause")).success).toBe(true);
  await polled.poll(() => canvasLocked(page)).toBe(false);
  expect((await command(page, "resume")).success).toBe(true);
  await polled.poll(async () => {
    await page.mouse.click(middle.x, middle.y);
    return canvasLocked(page);
  }).toBe(true);

  // Stop leaves nothing locked.
  await page.evaluate(() => (document.querySelector("[data-testid=play-overlay-close]") as HTMLElement).click());
  await expect(page.getByTestId("play-overlay")).toHaveCount(0, { timeout: 60_000 });
  expect(await page.evaluate(() => document.pointerLockElement)).toBeNull();
});

/** The played camera's facing in degrees: yaw to the right, pitch down positive. */
const facing = (page: Page) => page.evaluate(() => {
  const scene = (window as unknown as { __hapticPlayTest: { measuredScene(): { activeCamera: { getWorldMatrix(): { m: ArrayLike<number> } } | null } | null } })
    .__hapticPlayTest.measuredScene();
  const m = scene?.activeCamera?.getWorldMatrix().m;
  if (!m) return null;
  return { yaw: Math.atan2(m[8]!, m[10]!) * 180 / Math.PI, pitch: Math.asin(-m[9]!) * 180 / Math.PI };
});

test("the Mouse look page's Code compiles and turns a Spring Arm's camera as the page says", async ({ page }) => {
  test.setTimeout(180_000);
  const files = await mouseLookProject();
  // The page's own text, with this project's Look axis for the reference it leaves to the reader.
  const guide = readFileSync(new URL("../docs/input/mouse-look.md", import.meta.url), "utf8");
  const sample = /```ts\n([\s\S]*?)```/.exec(guide)![1]!;
  const axisPath = `assets/Input/${LOOK.Name}.inputaxis.hasset`;
  const source = sample.replace(/"assets\/Look\.inputaxis\.hasset#[^"]*"/, `"${axisPath}#${LOOK.Asset}"`);
  expect(source).not.toBe(sample);
  const axis = normalizeInputAssetPayload("InputAxis", { valueType: "2d", bindings: [
    { id: "x", device: "mouseAxis", code: "x", component: "x", scale: 0.2 }, { id: "y", device: "mouseAxis", code: "y", component: "y", scale: 0.2 },
  ] });
  files.set(axisPath, await encodeAssetDocument(
    { guid: LOOK.Asset, type: "InputAxis", name: LOOK.Name, version: 1, payload: axis as unknown as Record<string, unknown> }, { headerMeta: { valueType: "2d" } }));
  const codeGuid = "20000000-0000-4000-8000-000000000020";
  files.set("assets/MouseLook.ts", new TextEncoder().encode(source));
  files.set("assets/MouseLook.code.hasset", await encodeAssetDocument(
    { guid: codeGuid, type: "Code", name: "MouseLook", version: 1, payload: {} }, { parentClass: "ActorComponent" }));
  const components = [...playerComponents(), { id: "look", classId: "CodeComponent", parentId: null, properties: { codeGuid },
    transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } } as SerializedComponent];
  const classDocument = await decodeAssetDocument(files.get(MAIN_CLASS_FILE)!);
  files.set(MAIN_CLASS_FILE, await encodeAssetDocument(
    { ...classDocument, payload: { nodes: [], edges: [], members: [], components } as unknown as Record<string, unknown> }, { parentClass: "Actor", dependencies: [codeGuid] }));
  const sceneFile = files.get(MAIN_SCENE_FILE)!;
  const sceneDocument = await decodeAssetDocument(sceneFile);
  (sceneDocument.payload as unknown as SerializedScene).actors.find((actor) => actor.id === "actor-1")!.components = placedInstanceRows(components);
  files.set(MAIN_SCENE_FILE, await encodeAssetDocument(sceneDocument, { dependencies: readHassetHeader(sceneFile).dependencies }));

  await openMinimalTestProject(page, files);
  await openAssetFromBrowser(page, "assets/MouseLook.code.hasset");
  await expect(page.getByTestId("code-asset-editor").locator(".cm-content")).toContainText("class MouseLook extends ActorComponent");
  await page.waitForTimeout(1_500);
  await expect(page.getByTestId("code-problems")).toHaveCount(0);
  await openMainScene(page);
  // Code opened from files runs only once the project is trusted, which the first Play asks for.
  await page.getByTestId("play-preview").click();
  await expect(page.getByTestId("project-trust-banner")).toBeVisible({ timeout: 60_000 });
  const refused = page.getByTestId("play-failed-dialog");
  if (await refused.isVisible()) await refused.getByRole("button", { name: "Close" }).click();
  await trustProject(page);
  await clickPlayAndWaitForOverlay(page);
  const polled = expect.configure({ timeout: 30_000 });
  await polled.poll(async () => (await facing(page))?.pitch ?? null, { timeout: 60_000 }).toBeCloseTo(15, 1);
  const box = (await page.getByTestId("play-canvas").boundingBox())!;
  const [x, y] = [Math.round(box.x + box.width / 2), Math.round(box.y + box.height / 2)];
  await page.mouse.move(x, y);
  // 100 pixels right turn 20 degrees right; 50 up look 10 degrees less far down.
  await page.mouse.move(x + 100, y - 50, { steps: 5 });
  await polled.poll(() => facing(page)).toEqual({ yaw: expect.closeTo(20, 1), pitch: expect.closeTo(5, 1) });
  // Moving far down stops at 60, and the camera never goes over.
  await page.mouse.move(x + 100, y + 330, { steps: 5 });
  await polled.poll(() => facing(page)).toEqual({ yaw: expect.closeTo(20, 1), pitch: expect.closeTo(60, 1) });
  expect(await page.evaluate(() => (window as unknown as PlayHost).__hapticPlayTest.problemLogs())).toEqual([]);
});
