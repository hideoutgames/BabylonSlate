import { expect, test, type Page } from "@playwright/test";
import { decodeAssetDocument, encodeAssetDocument } from "../packages/assets/src/asset-document";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import {
  classHeaderMeta, createActor, createDefaultSceneLayer, MAIN_CLASS_FILE, MAIN_SCENE_FILE, normalizeInputAssetPayload,
  type SerializedComponent, type SerializedGraph, type SerializedScene,
} from "../packages/core/src/index";
import { readHassetHeader } from "../packages/assets/src/hasset";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { placedInstanceRows } from "./class-instance";
import { openMinimalTestProject } from "./minimal-project";
import { openMainScene } from "./open-test-project";
import { clickPlayAndWaitForOverlay } from "./play";
import { SOFTWARE_GL_ARGS } from "./software-gl";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

type PlayHost = { __hapticPlayTest: { tickIndex(): number; problemLogs(): Array<{ severity: string; message: string }> } };

/** The minimal project's starter Jump (Space) Input Action. */
const JUMP = { Name: "Jump", Asset: "10000000-0000-4000-8000-000000000001" };
/** L gives input to Scene Layers alone for a while, O silences Scene Layer controls for a while (Enter and Space activate what has the focus). */
const LAYERS_KEY = { Name: "Layers Key", Asset: "20000000-0000-4000-8000-000000000003" };
const SCENE_KEY = { Name: "Scene Key", Asset: "20000000-0000-4000-8000-000000000004" };
const LAYER_GUID = "20000000-0000-4000-8000-000000000010";
/** A Tap gesture Input Action and a Pinch gesture Input Axis. */
const TAP = { Name: "Tap", Asset: "20000000-0000-4000-8000-000000000001" };
const PINCH = { Name: "Pinch", Asset: "20000000-0000-4000-8000-000000000002" };
/** How long L gives input to Scene Layers alone, and O to the Scene alone, in game seconds. */
const LAYERS_ONLY_SECONDS = 2;

/**
 * The Main Class, on the Scene's side: L sets Layers Only, and O Scene Only, for two seconds, then Scene & Layers again.
 * It logs, as warnings the test reads, `MODE layers`, `MODE scene` and `MODE back` as it switches, and what the Scene receives: Jump's Started and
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
      node("confirm", "input.actionEvent", 0, 0, { valueType: "button", "default:binding": { Input: LAYERS_KEY } }),
      node("scene-key", "input.actionEvent", 0, 1300, { valueType: "button", "default:binding": { Input: SCENE_KEY } }),
      node("scene-only", "input.setInputMode", 260, 1300, { "default:mode": "Scene Only" }),
      log("log-scene", 520, 1300, "MODE scene"),
      node("scene-wait", "timers.delay", 780, 1300, { "default:duration": LAYERS_ONLY_SECONDS }),
      node("scene-both", "input.setInputMode", 1040, 1300, { "default:mode": "Scene & Layers" }),
      log("log-scene-back", 1300, 1300, "MODE back"),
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
      wire("scene-key", "started", "scene-only", "execIn"),
      wire("scene-only", "execOut", "log-scene", "execIn"),
      wire("log-scene", "execOut", "scene-wait", "execIn"),
      wire("scene-wait", "execOut", "scene-both", "execIn"),
      wire("scene-both", "execOut", "log-scene-back", "execIn"),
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

/**
 * A Scene Layer Class holding one 2D Button (`focusInitial` on Button A): On Click logs `LAYER click <name>`. Its instance
 * is placed at layer y `y` on a 3200 × 1800 px canvas, high above where the touches land.
 */
async function buttonClass(name: string, focusInitial: boolean) {
  const button: SerializedComponent = {
    id: "button", classId: "2DButtonComponent", parentId: null, properties: { focusInitial },
    transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [2, 1, 1] },
  };
  const graph = {
    members: [], components: [button],
    nodes: [
      { id: "click", type: "flow.event.onClick", position: { x: 0, y: 0 }, data: { componentId: "button", eventQualifier: "Button", __nodeType: "flow.event.onClick" } },
      { id: "log", type: "debug.log", position: { x: 260, y: 0 }, data: { severity: "warning", "default:message": `LAYER click ${name}`, __nodeType: "debug.log" } },
    ],
    edges: [{ id: "click-log", source: "click", sourceHandle: "execOut", target: "log", targetHandle: "execIn" }],
  };
  return { button, graph };
}

async function inputModeProject(): Promise<Map<string, Uint8Array>> {
  const files = await minimalProjectFiles();
  const versions = createDefaultMigrationRegistry();
  for (const [{ Name, Asset }, code] of [[LAYERS_KEY, "KeyL"], [SCENE_KEY, "KeyO"]] as const) {
    const payload = normalizeInputAssetPayload("InputAction", { bindings: [{ id: "binding-1", device: "key", code }] });
    files.set(`assets/Input/${Name}.inputaction.hasset`, await encodeAssetDocument(
      { guid: Asset, type: "InputAction", name: Name, version: 1, payload: payload as unknown as Record<string, unknown> },
      { headerMeta: { valueType: "button" } },
    ));
  }
  // Two buttons in a Scene Layer, B above A, for focus navigation.
  const layer = createDefaultSceneLayer();
  layer.settings.canvas = { ...layer.settings.canvas, sizeMode: "custom", customSizePx: { width: 3200, height: 1800 } };
  const classGuids: string[] = [];
  for (const [index, [name, y]] of ([["A", 600], ["B", 800]] as const).entries()) {
    const { button, graph } = await buttonClass(name, name === "A");
    const guid = `20000000-0000-4000-8000-00000000002${index}`;
    classGuids.push(guid);
    files.set(`assets/Click${name}.class.hasset`, await encodeAssetDocument(
      { guid, type: "Class", name: `Click${name}`, version: versions.currentVersion("Class"), payload: graph as unknown as Record<string, unknown> },
      { parentClass: "SceneLayerActor", headerMeta: classHeaderMeta(graph as Parameters<typeof classHeaderMeta>[0]) as unknown as Record<string, unknown> },
    ));
    layer.actors.push(createActor(`button-${name}`, `Button ${name}`, {
      classId: `Click${name}`, components: placedInstanceRows([button]),
      transform: { position: [0, y, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
    }));
  }
  files.set("assets/Buttons.scenelayer.hasset", await encodeAssetDocument({
    guid: LAYER_GUID, type: "SceneLayer", name: "Buttons", version: versions.currentVersion("SceneLayer"), payload: layer as unknown as Record<string, unknown>,
  }, { dependencies: classGuids }));
  const sceneFile = files.get(MAIN_SCENE_FILE)!;
  const sceneDocument = await decodeAssetDocument(sceneFile);
  const scene = sceneDocument.payload as unknown as SerializedScene;
  scene.settings.sceneLayers = [{ assetGuid: LAYER_GUID, zOrder: 0, enabled: true }];
  files.set(MAIN_SCENE_FILE, await encodeAssetDocument(
    { ...sceneDocument, payload: scene as unknown as Record<string, unknown> },
    { dependencies: [...readHassetHeader(sceneFile).dependencies, LAYER_GUID] },
  ));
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

/** Which of the game's lines a test reads: the Scene's (the default) or the Scene Layer buttons', with the mode's. */
const SCENE_LINES = "^(MODE|SCENE) ";
const LAYER_LINES = "^(MODE|LAYER) ";

/** The game's log lines (its warnings) that `pattern` matches, oldest first. */
const gameLines = (page: Page, pattern = SCENE_LINES) => page.evaluate((pattern) =>
  (window as unknown as PlayHost).__hapticPlayTest.problemLogs().map((log) => log.message).filter((message) => new RegExp(pattern).test(message)), pattern);

/** The lines logged after the first `since` lines. */
async function linesSince(page: Page, since: number, pattern = SCENE_LINES): Promise<string[]> {
  return (await gameLines(page, pattern)).slice(since);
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

type KeyWatch = { __keyWatch?: { pressed: string | null; describe(): string } };

/** The game's tick now, and from here on where the page's focus is as the next key goes down, for `modeKeyFailure`. */
const watchNextKey = (page: Page) => page.evaluate(() => {
  const name = (element: Element) => {
    const [testId, role, label] = ["data-testid", "role", "aria-label"].map((attribute) => element.getAttribute(attribute));
    return `${element.tagName.toLowerCase()}${testId ? ` #${testId}` : ""}${role ? ` role=${role}` : ""}${label ? ` "${label}"` : ""}${element.hasAttribute("inert") ? " inert" : ""}`;
  };
  const describe = () => {
    const path: string[] = [];
    for (let element = document.activeElement; element; element = element.parentElement) {
      path.push(name(element));
      if (element.matches(".dv-groupview")) break;
    }
    return `${path.join(" in ") || "nothing"}${document.hasFocus() ? "" : ", in a page without focus"}`;
  };
  const watch: NonNullable<KeyWatch["__keyWatch"]> = { pressed: null, describe };
  (window as KeyWatch).__keyWatch = watch;
  window.addEventListener("keydown", (event) => { watch.pressed = `${event.code} with the focus on ${describe()}`; }, { capture: true, once: true });
  return (window as unknown as PlayHost).__hapticPlayTest.tickIndex();
});

/** What a log alone can show of a key the game did not answer: the focus at the press and now, what is open, the canvas and the game. */
async function modeKeyFailure(page: Page, tick: number): Promise<string> {
  const found = await page.evaluate(() => {
    const watch = (window as KeyWatch).__keyWatch;
    const canvas = document.querySelector<HTMLElement>('[data-testid="play-canvas"]');
    const play = (window as unknown as PlayHost).__hapticPlayTest;
    return {
      pressed: watch?.pressed ?? "none reached the page", focus: watch?.describe(),
      open: [...document.querySelectorAll('[role="dialog"], [role="alertdialog"], [role="menu"], [popover]:popover-open')]
        .map((element) => `${element.getAttribute("role") ?? "popover"} "${(element.textContent ?? "").trim().slice(0, 80)}"`),
      canvas: canvas ? `connected, ${canvas.checkVisibility({ visibilityProperty: true }) ? "shown" : "hidden"}, ${canvas.tabIndex >= 0 && !canvas.closest("[inert]") ? "focusable" : "not focusable"}` : "not in the page",
      tick: play.tickIndex(), lines: play.problemLogs().slice(-5).map((log) => log.message),
    };
  });
  return [
    `Key down: ${found.pressed}`,
    `Focus now: ${found.focus}`,
    `Open: ${found.open.join("; ") || "no dialog or popover"}`,
    `Play canvas: ${found.canvas}`,
    `Game tick: ${tick} before the key, ${found.tick} now`,
    `Last game lines: ${JSON.stringify(found.lines)}`,
  ].join("\n");
}

/** Presses the key that switches the input mode, and waits for the game to say `line`, its only one after the first `since`. */
async function pressModeKey(page: Page, code: string, line: string, since: number, pattern = SCENE_LINES): Promise<void> {
  const tick = await watchNextKey(page);
  await page.keyboard.press(code);
  try {
    await expect.poll(() => linesSince(page, since, pattern), { timeout: 30_000 }).toEqual([line]);
  } catch (error) {
    throw new Error(`${(error as Error).message}\n\n${await modeKeyFailure(page, tick)}`, { cause: error });
  }
}

/** L gives input to Scene Layers alone for two seconds; resolves once Layers Only is in effect. */
async function startLayersOnly(page: Page): Promise<number> {
  const since = (await gameLines(page)).length;
  await pressModeKey(page, "KeyL", "MODE layers", since);
  return since + 1;
}

/** Waits until both sides have input again, and a few frames more. */
async function waitForSceneInput(page: Page, since: number, pattern = SCENE_LINES): Promise<number> {
  await expect.poll(() => linesSince(page, since, pattern), { timeout: 30_000 }).toEqual(["MODE back"]);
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

test("a direction held as Scene Layer controls get input back moves focus only when pressed again, and nothing gives the focus by a direction, Enter or Tab", async ({ page }) => {
  test.setTimeout(180_000);
  await play(page);
  const lines = (since: number) => linesSince(page, since, LAYER_LINES);
  const begin = (await gameLines(page, LAYER_LINES)).length;
  await pressModeKey(page, "KeyO", "MODE scene", begin, LAYER_LINES);
  // Up, pressed while Scene Layer controls take no input, is still held as they get it back.
  await page.keyboard.down("ArrowUp");
  const back = await waitForSceneInput(page, begin + 1, LAYER_LINES);
  // Nothing has the focus, neither with Up still held nor after its release, so Enter clicks nothing.
  await page.keyboard.press("Enter");
  await page.keyboard.up("ArrowUp");
  await page.keyboard.press("Enter");
  // Nor does a fresh Up give it. Space, a jump, comes last: with it the game has heard them all, and clicked nothing.
  const heard = (await gameLines(page)).length;
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Space");
  await expect.poll(() => linesSince(page, heard)).toEqual(["SCENE jump started", "SCENE jump released"]);
  expect(await lines(back)).toEqual([]);
  // A press on A that slides off it clicks nothing and gives it the focus: only this Enter clicks it.
  const box = (await page.getByTestId("play-canvas").boundingBox())!, scale = Math.min(box.width / 3200, box.height / 1800);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 - 600 * scale);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.up();
  await page.keyboard.press("Enter");
  await expect.poll(() => lines(back)).toEqual(["LAYER click A"]);
  // Now Up moves the focus to B above.
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Enter");
  await expect.poll(() => lines(back)).toEqual(["LAYER click A", "LAYER click B"]);
});
