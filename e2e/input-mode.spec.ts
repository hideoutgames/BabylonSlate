import { expect, test, type Page } from "@playwright/test";
import { decodeAssetDocument, encodeAssetDocument } from "../packages/assets/src/asset-document";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { MAIN_CLASS_FILE, normalizeInputAssetPayload, type SerializedGraph } from "../packages/core/src/index";
import { openMinimalTestProject } from "./minimal-project";
import { openMainScene } from "./open-test-project";
import { clickPlayAndWaitForOverlay } from "./play";
import { SOFTWARE_GL_ARGS } from "./software-gl";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

type PlayHost = { __hapticPlayTest: { tickIndex(): number; problemLogs(): Array<{ severity: string; message: string }> } };

/** The minimal project's starter Jump (Space) and Confirm (Enter) Input Actions. */
const JUMP = { Name: "Jump", Asset: "10000000-0000-4000-8000-000000000001" };
const CONFIRM = { Name: "Confirm", Asset: "10000000-0000-4000-8000-000000000002" };
/** A Tap gesture Input Action and a Pinch gesture Input Axis. */
const TAP = { Name: "Tap", Asset: "20000000-0000-4000-8000-000000000001" };
const PINCH = { Name: "Pinch", Asset: "20000000-0000-4000-8000-000000000002" };
/** How long Confirm gives input to Scene Layers alone, in game seconds. */
const LAYERS_ONLY_SECONDS = 2;

/**
 * The Main Class, on the Scene's side: Confirm sets Layers Only for two seconds, then Scene & Layers again. It logs, as
 * warnings the test reads, `MODE layers` and `MODE back` as it switches, and what the Scene receives: Jump's Started and
 * Released, each touch beginning and ending, Tap and the start of a Pinch.
 */
function inputModeGraph(): SerializedGraph {
  const node = (id: string, type: string, x: number, y: number, data: Record<string, unknown> = {}) =>
    ({ id, type, position: { x, y }, data: { ...data, __nodeType: type } });
  const wire = (source: string, sourceHandle: string, target: string, targetHandle: string) =>
    ({ id: `${source}:${sourceHandle}:${target}:${targetHandle}`, source, sourceHandle, target, targetHandle });
  const log = (id: string, x: number, y: number, message: string) => node(id, "debug.log", x, y, { severity: "warning", "default:message": message });
  return {
    nodes: [
      node("confirm", "input.actionEvent", 0, 0, { valueType: "button", "default:binding": { Input: CONFIRM } }),
      node("layers-only", "input.setInputMode", 260, 0, { "default:mode": "Layers Only" }),
      log("log-layers", 520, 0, "MODE layers"),
      node("wait", "timers.delay", 780, 0, { "default:duration": LAYERS_ONLY_SECONDS }),
      node("both", "input.setInputMode", 1040, 0, { "default:mode": "Scene & Layers" }),
      log("log-back", 1300, 0, "MODE back"),
      node("jump", "input.actionEvent", 0, 300, { valueType: "button", "default:binding": { Input: JUMP } }),
      log("log-jump-started", 260, 300, "SCENE jump started"),
      log("log-jump-released", 260, 420, "SCENE jump released"),
      node("began", "input.onTouchBegan", 0, 600),
      log("log-began", 260, 600, "SCENE touch began"),
      node("ended", "input.onTouchEnded", 0, 720),
      log("log-ended", 260, 720, "SCENE touch ended"),
      node("tap", "input.actionEvent", 0, 900, { valueType: "button", "default:binding": { Input: TAP } }),
      log("log-tap", 260, 900, "SCENE tap"),
      node("pinch", "input.axisEvent", 0, 1100, { valueType: "1d", "default:binding": { Input: PINCH } }),
      log("log-pinch", 260, 1100, "SCENE pinch"),
    ],
    edges: [
      wire("confirm", "started", "layers-only", "execIn"),
      wire("layers-only", "execOut", "log-layers", "execIn"),
      wire("log-layers", "execOut", "wait", "execIn"),
      wire("wait", "execOut", "both", "execIn"),
      wire("both", "execOut", "log-back", "execIn"),
      wire("jump", "started", "log-jump-started", "execIn"),
      wire("jump", "released", "log-jump-released", "execIn"),
      wire("began", "execOut", "log-began", "execIn"),
      wire("ended", "execOut", "log-ended", "execIn"),
      wire("tap", "started", "log-tap", "execIn"),
      wire("pinch", "started", "log-pinch", "execIn"),
    ],
    members: [],
    components: [],
  } as unknown as SerializedGraph;
}

async function inputModeProject(): Promise<Map<string, Uint8Array>> {
  const files = await minimalProjectFiles();
  for (const [{ Name, Asset }, type, valueType, code] of [[TAP, "InputAction", "button", "tap"], [PINCH, "InputAxis", "1d", "pinch"]] as const) {
    const payload = normalizeInputAssetPayload(type, { valueType, bindings: [{ id: "binding-1", device: "touch", code }] });
    files.set(`assets/Input/${Name}.${type === "InputAction" ? "inputaction" : "inputaxis"}.hasset`, await encodeAssetDocument(
      { guid: Asset, type, name: Name, version: 1, payload: payload as unknown as Record<string, unknown> },
      { headerMeta: { valueType } },
    ));
  }
  const classDocument = await decodeAssetDocument(files.get(MAIN_CLASS_FILE)!);
  files.set(MAIN_CLASS_FILE, await encodeAssetDocument(
    { ...classDocument, payload: { ...inputModeGraph(), components: (classDocument.payload as { components: unknown[] }).components } as unknown as Record<string, unknown> },
    { parentClass: "Actor" },
  ));
  return files;
}

/** The game's log lines (its warnings), oldest first. */
const gameLines = (page: Page) => page.evaluate(() =>
  (window as unknown as PlayHost).__hapticPlayTest.problemLogs().map((log) => log.message).filter((message) => /^(MODE|SCENE) /.test(message)));

/** The lines logged after the first `since` lines. */
async function linesSince(page: Page, since: number): Promise<string[]> {
  return (await gameLines(page)).slice(since);
}

/** Starts Play and waits until the game runs and its view takes keys. */
async function play(page: Page) {
  await openMinimalTestProject(page, await inputModeProject());
  await openMainScene(page);
  await clickPlayAndWaitForOverlay(page);
  await expect.poll(() => page.evaluate(() => (window as unknown as PlayHost).__hapticPlayTest.tickIndex()), { timeout: 60_000 }).toBeGreaterThan(30);
  const canvas = page.getByTestId("play-canvas");
  // CDP touches have no actionability checks: wait until the canvas owns hits.
  await canvas.click({ trial: true });
  await canvas.focus();
  return canvas;
}

/** Confirm (Enter) gives input to Scene Layers alone for two seconds; resolves once Layers Only is in effect. */
async function startLayersOnly(page: Page): Promise<number> {
  const since = (await gameLines(page)).length;
  await page.keyboard.press("Enter");
  await expect.poll(() => linesSince(page, since), { timeout: 30_000 }).toEqual(["MODE layers"]);
  return since + 1;
}

/** Waits until the Scene has input again, and a few frames more. */
async function waitForSceneInput(page: Page, since: number): Promise<number> {
  await expect.poll(() => linesSince(page, since), { timeout: 30_000 }).toEqual(["MODE back"]);
  const tick = await page.evaluate(() => (window as unknown as PlayHost).__hapticPlayTest.tickIndex());
  await expect.poll(() => page.evaluate(() => (window as unknown as PlayHost).__hapticPlayTest.tickIndex())).toBeGreaterThan(tick + 3);
  return since + 1;
}

test("a key pressed while the Scene has no input and held as it gets input back reaches it only when pressed again", async ({ page }) => {
  test.setTimeout(180_000);
  await play(page);
  const since = await startLayersOnly(page);
  await page.keyboard.down("Space");
  const back = await waitForSceneInput(page, since);
  // Held across the switch, Space neither starts nor releases Jump for the Scene.
  await page.keyboard.up("Space");
  const tick = await page.evaluate(() => (window as unknown as PlayHost).__hapticPlayTest.tickIndex());
  await expect.poll(() => page.evaluate(() => (window as unknown as PlayHost).__hapticPlayTest.tickIndex())).toBeGreaterThan(tick + 5);
  expect(await linesSince(page, back)).toEqual([]);
  // A fresh press does.
  await page.keyboard.press("Space");
  await expect.poll(() => linesSince(page, back)).toEqual(["SCENE jump started", "SCENE jump released"]);
});

test("a finger put down while the Scene has no input and held as it gets input back starts nothing for it, while a fresh finger taps", async ({ page }) => {
  test.setTimeout(180_000);
  const canvas = await play(page);
  const box = (await canvas.boundingBox())!;
  const at = (fx: number, fy: number, id: number) => ({ x: box.x + fx * box.width, y: box.y + fy * box.height, id });
  const session = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", touchPoints: ReturnType<typeof at>[]) =>
    session.send("Input.dispatchTouchEvent", { type, touchPoints });
  /** Puts a finger down while the Scene has no input and keeps it down until the Scene has input again. */
  const holdAcrossSwitch = async (held: ReturnType<typeof at>) => {
    const since = await startLayersOnly(page);
    await touch("touchStart", [held]);
    return waitForSceneInput(page, since);
  };
  const ticksPass = async () => {
    const tick = await page.evaluate(() => (window as unknown as PlayHost).__hapticPlayTest.tickIndex());
    await expect.poll(() => page.evaluate(() => (window as unknown as PlayHost).__hapticPlayTest.tickIndex())).toBeGreaterThan(tick + 5);
  };
  // A fresh finger is the Scene's only one: it begins, ends and taps, though the held finger is still down. (Touch
  // events end every finger at once: the held one's lift does not reach the Scene either.)
  const held = at(0.3, 0.5, 1);
  let since = await holdAcrossSwitch(held);
  await touch("touchStart", [held, at(0.6, 0.5, 2)]);
  await touch("touchEnd", []);
  await expect.poll(() => linesSince(page, since)).toEqual(["SCENE touch began", "SCENE touch ended", "SCENE tap"]);
  await ticksPass();
  expect(await linesSince(page, since)).toEqual(["SCENE touch began", "SCENE touch ended", "SCENE tap"]);
  // A held finger and a fresh one spreading apart: no pinch for the Scene, only the fresh finger's touch.
  since = await holdAcrossSwitch(held);
  await touch("touchStart", [held, at(0.5, 0.5, 3)]);
  for (const step of [1, 2, 3]) await touch("touchMove", [at(0.3 - step * 0.05, 0.5, 1), at(0.5 + step * 0.05, 0.5, 3)]);
  await touch("touchEnd", []);
  await expect.poll(() => linesSince(page, since)).toEqual(["SCENE touch began", "SCENE touch ended"]);
  await ticksPass();
  expect(await linesSince(page, since)).toEqual(["SCENE touch began", "SCENE touch ended"]);
  // Lifted, the held finger's place is the Scene's again from its next touch.
  await touch("touchStart", [at(0.3, 0.5, 4)]);
  await touch("touchEnd", []);
  await expect.poll(() => linesSince(page, since + 2)).toEqual(["SCENE touch began", "SCENE touch ended", "SCENE tap"]);
  await session.detach();
});
