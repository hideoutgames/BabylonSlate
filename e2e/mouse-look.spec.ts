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
import { openMainScene } from "./open-test-project";
import { clickPlayAndWaitForOverlay } from "./play";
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
 * error, which stops Play there.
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
    ],
    edges: [
      wire("tick", "execOut", "set-turn", "execIn"), wire("turn-now", "value", "add", "a"), wire("look", "value", "add", "b"),
      wire("add", "out", "set-turn", "value"), wire("set-turn", "execOut", "rotate", "execIn"),
      wire("self", "out", "rotate", "target"), wire("turned", "value", "rotator", "yaw"), wire("rotator", "out", "rotate", "rotation"),
      wire("report", "started", "log", "execIn"), wire("report-turn", "value", "text", "arg:turn"), wire("report-locked", "locked", "text", "arg:locked"),
      wire("text", "out", "log", "message"),
      wire("cursor", "started", "show", "execIn"), wire("show", "execOut", "wait", "execIn"), wire("wait", "execOut", "hide", "execIn"),
      wire("fail", "started", "error", "execIn"),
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

/**
 * Moves the locked mouse `pixels` to the right in twenty events, as the browser reports a locked one. They are sent in the
 * page: a headless browser has no cursor to hold, so it takes back every movement of a driven mouse while it is locked.
 */
const moveLocked = (page: Page, pixels: number) => page.getByTestId("play-canvas").evaluate(async (canvas, pixels) => {
  for (let step = 0; step < 20; step++) {
    canvas.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, pointerType: "mouse", button: -1, movementX: pixels / 20 }));
    await new Promise((resolve) => setTimeout(resolve, 7));
  }
}, pixels);

const command = (page: Page, line: string) => page.evaluate((line) => (window as unknown as PlayHost).__hapticPlayTest.executeConsoleCommand(line), line);

test("the view turns with the mouse: over the view before a press, past its edge once locked, until Escape and Stop", async ({ page }) => {
  test.setTimeout(240_000);
  // Each poll presses K and waits for the game's answer, which software GL can hold back.
  const polled = expect.configure({ timeout: 30_000 });
  await openMinimalTestProject(page, await mouseLookProject());
  await openMainScene(page);
  await clickPlayAndWaitForOverlay(page);
  await polled.poll(() => page.evaluate(() => (window as unknown as PlayHost).__hapticPlayTest.tickIndex()), { timeout: 60_000 }).toBeGreaterThan(10);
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
  for (const fps of [30, 60]) {
    expect((await command(page, `framecap ${fps}`)).success).toBe(true);
    const from = (await look(page)).turn;
    await moveLocked(page, 720);
    await polled.poll(async () => (await look(page)).turn - from, { message: `at ${fps} frames a second` }).toBeCloseTo(180, 2);
  }

  // Show Cursor lets go; Hide Cursor takes the lock back.
  await page.keyboard.press("KeyC");
  await polled.poll(() => canvasLocked(page)).toBe(false);
  await polled.poll(() => canvasLocked(page), { timeout: 30_000 }).toBe(true);

  // Escape lets go and Play goes on; the next press locks again.
  await page.keyboard.press("Escape");
  await polled.poll(() => canvasLocked(page)).toBe(false);
  await expect(page.getByTestId("play-overlay")).toBeVisible();
  expect((await look(page)).locked).toBe(false);
  await page.mouse.click(middle.x, middle.y);
  await polled.poll(() => canvasLocked(page)).toBe(true);

  // An error stops Play behind the editor, as a breakpoint does, and lets go; so does a pause. After either a press locks.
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
