import { expect, test, type FrameLocator, type Locator, type Page } from "@playwright/test";
import {
  createActor, createDefaultScene, createMeshComponent, createSceneStreamingActor, identitySerializedTransform, MAIN_SCENE_FILE, normalizeRenderSettings,
  type SerializedActor, type SerializedGraph,
} from "../packages/core/src/index";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { createCommandRegistry } from "../packages/debugger/src/index";
import { compileGraph } from "../packages/scripting/src/compile";
import { createDefaultNodeRegistry } from "../packages/scripting-nodes/src/index";
import { loadPlayerDistFiles } from "../apps/editor/src/services/load-player-files";
import { exportGame } from "../packages/exporter/src/index";
import { serveExportFiles } from "./export-static-server";
import { openMinimalTestProject } from "./minimal-project";
import { openMainScene } from "./open-test-project";
import { clickPlayAndWaitForOverlay, openPlayTool, waitForPreviewBuildBoot } from "./play";
import { expectPlayRefusedUntilTrusted, trustProject } from "./project-trust";

const LEVEL = "00000000-0000-4000-8000-000000000001", CAVE = "20000000-0000-4000-8000-000000000001";
const CALLER = "30000000-0000-4000-8000-000000000001", LEAVER = "30000000-0000-4000-8000-000000000002";

/** Every command of the engine: one that is new has to say here what it takes, or why it has no line, unless it is a plain on/off one. */
const COMMANDS = createCommandRegistry().list();
const RELEASED = new Set(createCommandRegistry({ includeDebug: false }).list().map(({ name }) => name));
const quality = (...settings: string[]) => ["low", "", ...settings, "nonsense"];
const ARGUMENTS: Record<string, readonly string[]> = {
  // Low first: after it every build has the same values, whatever its device started with.
  quality: quality(), "quality shadows": quality("distance 500", "enabled off"), "quality resolution": quality("scale 0.5"), "quality textures": quality(), "quality materials": quality(), "quality geometry": quality("lod off"),
  "quality water": quality("reflections sky"), "quality postprocessing": quality("ambientOcclusion off"), "quality lighting": quality("budget 4"),
  "antialiasing method": ["fxaa", "", "reset"], framecap: ["30", "", "reset"], volume: ["0.5", "", "2", "reset"], changescene: ["Nowhere"], help: ["volume", "nonsense"],
  waterdebug: ["foam off", "foam on"], worlddebug: ["locallights off", "locallights on"], gpudebug: ["mergedcompose off", "mergedcompose on"], shadowdebug: ["atlasfit off", "atlasfit on"],
  waterstyle: ["storm", "", "reset"], collections: ["on", "off"], fsrdebug: ["output device", "output view"], layerdebug: ["clears off", "clears on"], renderreset: ["graph"],
  gpuprobe: ["on", "off"], gpuload: ["1", "", "0"], framephase: ["animationframe", "", "default"], framepacing: ["everyframe", "", "default"], framesinflight: ["3", "", "2"],
  slomo: ["0.5", "", "9", "1"], inspect: ["Crate", "Nobody"], possess: ["Crate"], destroyactor: ["Nobody"],
  pause: [""], resume: [""], unpause: [""], step: [""], dumpactors: [""], gc: [""], "gc stats": [""], "snapshot start": [""], "snapshot stop": [""],
  // Stored in the browser: back to its default last.
  preservebuffer: ["off", "on"],
  // Ends the game, which the last step does.
  quit: [],
  // Its text is the game's log, which each build fills with its own start.
  dumplog: [],
};
const isFlag = ({ parameters }: (typeof COMMANDS)[number]) => parameters.length === 1 && parameters[0]!.type === "bool";
const LINES = COMMANDS.flatMap((command) => (ARGUMENTS[command.name] ?? (isFlag(command) ? ["on", "off"] : []))
  .map((args) => ({ command: command.name, line: `${command.name} ${args}`.trim() })));
// Last, so that the game goes on: a pause holds what comes after the event.
LINES.push({ command: "help", line: "help" }, { command: "resume", line: "resume" });

/** What the player presses N for, one after the other: lines, and what shows that they did something. */
const STEPS = {
  stats: ["stat unit on", "stat memory on", "stat draws on", "stat threads on"], noStats: ["stat unit off", "stat memory off", "stat draws off", "stat threads off", "showfps off"],
  overlays: ["lightsdebug on", "showocclusion on", "showaudiodebug on"], noOverlays: ["lightsdebug off", "showocclusion off", "showaudiodebug off"],
  nudge: ["collections nudge"],
  wireframe: ["wireframe on"], solid: ["wireframe off"], bounds: ["showbounds on"], noBounds: ["showbounds off"], collision: ["showcollision on"], noCollision: ["showcollision off"],
  empty: ["worlddebug world off"], full: ["worlddebug world on"], gone: ["destroyactor Crate"],
  cave: ["changescene Cave"],
} as const;

const script = (event: string, body: string): SerializedGraph => ({
  nodes: [{ id: "begin", type: event, position: { x: 0, y: 0 }, data: {} }, { id: "run", type: "debug.executeScript", position: { x: 300, y: 0 }, data: { async: true, body: `
const show = (key, text) => ctx.print(text, key, 600, { x: 1, y: 1, z: 1, w: 1 });
const pressed = async (step) => { while (ctx.isKeyDown("KeyN")) await ctx.delayOneTick(); show("ready", "ready to " + step); while (!ctx.isKeyDown("KeyN")) await ctx.delayOneTick(); };
${body}` } }],
  edges: [{ id: "edge", source: "begin", sourceHandle: "execOut", target: "run", targetHandle: "execIn" }],
});
const CLASSES = {
  [CALLER]: ["Caller", script("flow.event.beginPlay", `
const said = [];
for (const line of ${JSON.stringify(LINES.map(({ line }) => line))}) {
  const { success, output } = ctx.executeConsoleCommand(line);
  said.push((success ? "ok " : "no ") + output.replace(/\\n\\s*/g, " / ") + (success && line === "slomo 0.5" ? " => " + ctx.getTimeDilation() : ""));
}
show("said", said.join(" ~ ") + " ~ end");
for (const [step, lines] of ${JSON.stringify(Object.entries(STEPS))}) {
  await pressed(step);
  show("said", "");
  show("step", "did " + step);
  for (const line of lines) ctx.executeConsoleCommand(line);
}`)],
  [LEAVER]: ["Leaver", script("flow.event.beginPlay", `
show("step", "in the Cave");
await pressed("quit");
ctx.executeConsoleCommand("quit");`)],
} as const;

function scene(...actors: SerializedActor[]) {
  const document = createDefaultScene();
  document.settings.environmentSource = "none";
  document.settings.shadowOverrides = { enabled: false };
  document.actors = [...document.actors.filter((actor) => actor.id === document.settings.defaultCameraActorId), ...actors];
  return document;
}
const at = (x: number) => ({ ...identitySerializedTransform(), position: [x, 100, 0] as [number, number, number] });
const SCENES = {
  // A package holds only the Scenes the game names: the far streamed one brings the Cave along.
  [LEVEL]: ["Main", () => scene(createSceneStreamingActor("door", CAVE, "Cave", at(1_000_000)), createActor("caller", "Caller", { classId: "Caller" }),
    createActor("sun", "Sun", { classId: "Actor", components: [{ id: "sun-light", classId: "LightComponent", properties: { lightKind: "directional", intensity: 1 } }] }), createActor("crate", "Crate", {
    classId: "Actor", transform: at(0), components: [createMeshComponent("crate-mesh", "box"), { id: "crate-body", classId: "RigidBodyComponent", properties: { motionType: "static" } },
      { id: "crate-collider", classId: "ColliderComponent", properties: { shape: { kind: "box", halfExtents: { x: 150, y: 150, z: 150 } } } }],
  }))],
  [CAVE]: ["Cave", () => scene(createActor("leaver", "Leaver", { classId: "Leaver" }))],
} as const;

type Hook = { rendering(): { presentation: { drawn: number; held: number } } | null };
/** Waits until the view loads no Scene and has presented four frames in a row without holding its picture for what is still on its way. */
async function settled(canvas: Locator) {
  const view = () => canvas.evaluate((node) => {
    const { __hapticPlayTest, __hapticPlayerTest } = window as unknown as { __hapticPlayTest?: Hook; __hapticPlayerTest?: Hook };
    const { drawn, held } = (__hapticPlayTest ?? __hapticPlayerTest)!.rendering()!.presentation;
    return { drawn, held, loading: node.closest<HTMLElement>("[data-scene-loading]")?.dataset.sceneLoading };
  });
  let from = await view();
  await expect.poll(async () => {
    const now = await view();
    if (now.held !== from.held || now.loading !== "false") from = now;
    return now.drawn - from.drawn;
  }, { message: "the view presents frames and holds none", timeout: 60_000 }).toBeGreaterThan(3);
}

/** One build of the game: what it answers, and that each step shows. */
async function play(page: Page, root: Page | FrameLocator, { debug, logged, ended }: { debug: boolean; logged: (text: string) => Promise<void>; ended: () => Promise<void> }) {
  const prints = root.getByTestId("print-overlay"), canvas: Locator = root.locator('[data-testid="play-canvas"], [data-testid="player-canvas"]').first();
  await expect(prints).toContainText("~ end", { timeout: 60_000 });
  const lines = (await prints.getByText("~ end").innerText()).trim().split(" ~ ");
  expect(lines).toHaveLength(LINES.length + 1);
  await canvas.click({ position: { x: 40, y: 200 } });
  const line = (text: string) => prints.getByText(text, { exact: true });
  /** Holds the key from when the game waits for it until what it does is seen, however long a tick takes. */
  const press = async (name: string, seen: () => Promise<void>) => {
    await expect(line(`ready to ${name}`)).toBeVisible({ timeout: 30_000 });
    await page.keyboard.down("n");
    await seen();
    await page.keyboard.up("n");
  };
  const step = (name: keyof typeof STEPS) => press(name, () => expect(line(`did ${name}`)).toBeVisible({ timeout: 30_000 }));
  const picture = () => canvas.screenshot({ mask: [prints], animations: "disabled" });
  const stat = (group: string) => root.locator(`[data-testid="stats-hud-group-${group}"], [data-stat="${group}"]`);
  const overlays = ["lights-debug-overlay", "occlusion-debug-overlay", "audio-debug-overlay"].map((id) => root.getByTestId(id));
  await step("stats");
  if (debug) for (const group of ["unit", "memory", "draws", "threads"]) await expect(stat(group)).toBeVisible();
  await step("noStats");
  await expect(stat("unit")).toHaveCount(0);
  await step("overlays");
  if (debug) for (const overlay of overlays) await expect(overlay).toBeVisible();
  await step("noOverlays");
  for (const overlay of overlays) await expect(overlay).toBeHidden();
  await step("nudge");
  await logged("collections nudge:");
  await settled(canvas);
  let before = await picture();
  for (const [on, off] of [["wireframe", "solid"], ["bounds", "noBounds"], ["collision", "noCollision"], ["empty", "full"]] as const) {
    await step(on);
    if (debug) await expect.poll(async () => (await picture()).equals(before), { message: `${on} changes the picture`, timeout: 30_000 }).toBe(false);
    await step(off);
    await expect.poll(async () => (await picture()).equals(before), { message: `${off} gives the picture back`, timeout: 30_000 }).toBe(true);
    before = await picture();
  }
  await step("gone");
  if (debug) await expect.poll(async () => (await picture()).equals(before), { message: "the destroyed crate is gone", timeout: 30_000 }).toBe(false);
  await press("cave", () => expect(prints).toContainText("in the Cave", { timeout: 30_000 }));
  await press("quit", ended);
  return LINES.map(({ line }, index) => `${line}: ${lines[index]}`);
}

test("every console command answers and acts the same in Play, a Preview Build and a game with the debugger, and an exported game has only those the page names", async ({ page, baseURL }) => {
  test.setTimeout(300_000);
  expect(COMMANDS.filter((command) => !ARGUMENTS[command.name] && !isFlag(command)).map(({ name }) => name), "commands without a line in ARGUMENTS").toEqual([]);
  const files = await minimalProjectFiles(), versions = createDefaultMigrationRegistry();
  for (const [guid, [name, graph]] of Object.entries(CLASSES)) files.set(`assets/${name}.class.hasset`, await encodeAssetDocument({
    guid, type: "Class", name, version: versions.currentVersion("Class"), payload: graph as unknown as Record<string, unknown>,
  }, { parentClass: "Actor" }));
  for (const [guid, [name, document]] of Object.entries(SCENES)) files.set(guid === LEVEL ? MAIN_SCENE_FILE : `assets/${name}.scene.hasset`, await encodeAssetDocument({
    guid, type: "Scene", name, version: versions.currentVersion("Scene"), payload: document() as unknown as Record<string, unknown>,
  }));
  await openMinimalTestProject(page, files);
  await openMainScene(page);
  await expectPlayRefusedUntilTrusted(page, ["Caller"]);
  await trustProject(page);
  const inConsole = async (text: string) => {
    await openPlayTool(page, "console");
    await expect(page.getByTestId("debug-console-transcript")).toContainText(text, { timeout: 30_000 });
    await page.getByTestId("debug-console").getByRole("button", { name: "Close", exact: true }).click();
  };
  await clickPlayAndWaitForOverlay(page);
  const answers = await play(page, page, { debug: true, logged: inConsole, ended: () => expect(page.getByTestId("play-overlay")).toHaveCount(0) });
  await page.getByTestId("debug-menu").click();
  await page.getByTestId("preview-build-toggle").click();
  await page.getByTestId("play-preview").click();
  await waitForPreviewBuildBoot(page);
  expect(await play(page, page.frameLocator('[data-testid="preview-build-iframe"]'), { debug: true, logged: inConsole, ended: () => expect(page.getByTestId("preview-build-overlay")).toHaveCount(0) })).toEqual(answers);

  const registry = createDefaultNodeRegistry(), json = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
  const playerFiles = await loadPlayerDistFiles(new URL("/player/", baseURL).href);
  const browserLog: string[] = [];
  page.on("console", (message) => browserLog.push(message.text()));
  for (const bundleDebugger of [true, false]) {
    const artifact = await exportGame({
      platform: "web", bundleDebugger, startupSceneGuid: LEVEL, playerFiles,
      renderSettings: normalizeRenderSettings({ customResolution: false, width: 640, height: 360, blackBars: false, upscaling: "smooth" }),
      scripts: Object.entries(CLASSES).map(([guid, [name, graph]]) => ({ ...compileGraph({
        id: name, kind: "event",
        nodes: graph.nodes.map((node) => ({ id: node.id, typeId: node.type, position: node.position, properties: node.data ?? {}, pins: registry.get(node.type)!.pins(node.data ?? {}) })),
        edges: graph.edges.map((edge) => ({ id: edge.id, sourceNodeId: edge.source, sourcePinId: edge.sourceHandle!, targetNodeId: edge.target, targetPinId: edge.targetHandle! })),
      }, { registry, assetGuid: guid }), assetGuid: guid, classId: name, parentClassId: "Actor" })),
      assets: [...Object.entries(SCENES).map(([guid, [name, document]]) => ({ guid, type: "Scene", sceneGuid: guid, name, encoding: "json" as const, bytes: json(document()) })),
        ...Object.entries(CLASSES).map(([guid, [name]]) => ({ guid, type: "Class", sceneGuid: guid === CALLER ? LEVEL : CAVE, name, encoding: "json" as const, bytes: json({ components: [] }) }))],
    });
    if (!artifact.ok) throw new Error(artifact.error);
    // The page's counters are in a file of their own, which a plain export leaves out with all that is in it.
    const counting = [...artifact.value.files].filter(([path, bytes]) => path.endsWith(".js") && new TextDecoder().decode(bytes).includes("collections nudge:")).map(([path]) => path);
    expect(counting).toEqual(bundleDebugger ? ["player-debug-memory.js"] : []);
    const server = await serveExportFiles(artifact.value.files, { honorRange: true });
    try {
      await page.goto(server.url);
      const said = await play(page, page, {
        debug: bundleDebugger, ended: () => expect(page.locator("[data-booted]").first()).toHaveAttribute("data-booted", "false"),
        logged: async (text) => { if (bundleDebugger) await expect.poll(() => browserLog.some((line) => line.includes(text)), { timeout: 30_000 }).toBe(true); },
      });
      const refused = new Map(COMMANDS.filter(({ name }) => !RELEASED.has(name)).map(({ name }) => [name, `no debug command '${name}' is not available in this build`]));
      const withoutDebug = (answer: string) => answer.split(" / ").filter((row) => !refused.has(row.split(" — ")[0]!)).join(" / ");
      expect(said).toEqual(bundleDebugger ? answers : LINES.map(({ command, line }, index) => refused.has(command) ? `${line}: ${refused.get(command)}` : line === "help" ? withoutDebug(answers[index]!) : answers[index]));
    } finally { await server.close(); }
  }
});
