import { expect, test, type Page } from "@playwright/test";
import { createActor, createDefaultScene, createSceneStreamingActor, identitySerializedTransform, MAIN_SCENE_FILE, normalizeRenderSettings, type SerializedGraph } from "../packages/core/src/index";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { DEBUG_COMMAND_NAMES } from "../packages/debugger/src/index";
import { compileGraph } from "../packages/scripting/src/compile";
import { createDefaultNodeRegistry } from "../packages/scripting-nodes/src/index";
import { loadPlayerDistFiles } from "../apps/editor/src/services/load-player-files";
import { exportGame } from "../packages/exporter/src/index";
import { serveExportFiles } from "./export-static-server";
import { openMinimalTestProject } from "./minimal-project";
import { openMainScene } from "./open-test-project";
import { clickPlayAndWaitForOverlay, waitForPreviewBuildBoot } from "./play";
import { expectPlayRefusedUntilTrusted, trustProject } from "./project-trust";

const LEVEL = "00000000-0000-4000-8000-000000000001", CAVE = "20000000-0000-4000-8000-000000000001", CALLER = "30000000-0000-4000-8000-000000000001";

/** Commands with the arguments they need. Left out: the tables of `quality` (the device's own), and what stops or reloads something. */
const ARGUMENTS: Partial<Record<string, string[]>> = {
  waterdebug: ["foam off", "foam on"], worlddebug: ["locallights off", "locallights on"], gpudebug: ["mergedcompose off", "mergedcompose on"], shadowdebug: ["atlasfit off", "atlasfit on"],
  waterstyle: ["storm", "reset"], collections: ["on", "off"], fsrdebug: ["output device", "output view"], layerdebug: ["clears off", "clears on"], renderreset: ["graph"],
  gpuprobe: ["on", "off"], gpuload: ["1", "0", ""], framephase: ["animationframe", "default"], framepacing: ["everyframe", "default"], framesinflight: ["3", "2", ""],
  slomo: ["0.5", "1", "9"], inspect: ["Crate", "Nobody"], possess: ["Crate"], destroyactor: ["Crate"], dumplog: [], allocations: ["on", "off"], preservebuffer: [], step: [],
  pause: [], resume: [""], unpause: [""], dumpactors: [""], gc: [""], "gc stats": [""], "snapshot start": [""], "snapshot stop": ["", ""],
};
const DEBUG_LINES = DEBUG_COMMAND_NAMES.flatMap((name) => (ARGUMENTS[name] ?? ["on", "off"]).map((args) => `${name} ${args}`.trim()));
const CORE_LINES = ["framecap 30", "framecap reset", "volume 0.5", "volume", "volume reset", "antialiasing method fxaa", "antialiasing method reset", "help volume", "volume 2", "nonsense"];

const graph: SerializedGraph = {
  nodes: [
    { id: "begin", type: "flow.event.beginPlay", position: { x: 0, y: 0 }, data: {} },
    { id: "run", type: "debug.executeScript", position: { x: 300, y: 0 }, data: { async: true, body: `
const said = [];
for (const line of ${JSON.stringify([...CORE_LINES, ...DEBUG_LINES])}) {
  const { success, output } = ctx.executeConsoleCommand(line);
  said.push((success ? "ok " : "no ") + output.replace(/\\n\\s*/g, " / "));
}
ctx.print(said.join(" ~ ") + " ~ end", "said", 60, { x: 1, y: 1, z: 1, w: 1 });
ctx.print(ctx.executeConsoleCommand("changescene Cave").output, "scene", 60, { x: 1, y: 1, z: 1, w: 1 });
` } },
  ],
  edges: [{ id: "edge", source: "begin", sourceHandle: "execOut", target: "run", targetHandle: "execIn" }],
};

function scene(...actors: ReturnType<typeof createActor>[]) {
  const document = createDefaultScene();
  document.settings.environmentSource = "none";
  document.settings.shadowOverrides = { enabled: false };
  document.actors = [...document.actors.filter((actor) => actor.id === document.settings.defaultCameraActorId), ...actors];
  return document;
}
// A package holds only the Scenes the game names: the far streamed one brings the Cave along.
const level = () => scene(createSceneStreamingActor("door", CAVE, "Cave", { ...identitySerializedTransform(), position: [1_000_000, 0, 0] }), createActor("crate", "Crate", { classId: "Actor" }), createActor("caller", "Caller", { classId: "Caller" }));

const transcript = async (page: Page, preview = false) => {
  const overlay = (preview ? page.frameLocator('[data-testid="preview-build-iframe"]') : page).getByTestId("print-overlay");
  await expect(overlay).toContainText(" ~ end", { timeout: 60_000 });
  await expect(overlay).toContainText("changed scene to Cave");
  const lines = (await overlay.getByText(" ~ end").innerText()).trim().split(" ~ ");
  expect(lines).toHaveLength(CORE_LINES.length + DEBUG_LINES.length + 1);
  return Object.fromEntries([...CORE_LINES, ...DEBUG_LINES].map((line, index) => [`${index} ${line}`, lines[index]]));
};

test("console commands answer the same in Play, a Preview Build and a game with the debugger, and an exported game has only those the page names", async ({ page, baseURL }) => {
  test.setTimeout(300_000);
  const files = await minimalProjectFiles(), versions = createDefaultMigrationRegistry();
  files.set("assets/Caller.class.hasset", await encodeAssetDocument({
    guid: CALLER, type: "Class", name: "Caller", version: versions.currentVersion("Class"), payload: graph as unknown as Record<string, unknown>,
  }, { parentClass: "Actor" }));
  for (const [path, guid, name, document] of [[MAIN_SCENE_FILE, LEVEL, "Main", level()], ["assets/Cave.scene.hasset", CAVE, "Cave", scene()]] as const)
    files.set(path, await encodeAssetDocument({ guid, type: "Scene", name, version: versions.currentVersion("Scene"), payload: document as unknown as Record<string, unknown> }));
  await openMinimalTestProject(page, files);
  await openMainScene(page);
  await expectPlayRefusedUntilTrusted(page, ["Caller"]);
  await trustProject(page);
  await clickPlayAndWaitForOverlay(page);
  const play = await transcript(page);
  expect(Object.values(play).slice(0, 5)).toEqual(["ok framecap 30", "ok framecap 0 (display refresh rate, Automatic)", "ok volume 0.5", "ok volume 0.5", "ok volume follows the Audio Mixer"]);
  // What a command refuses, and nothing else.
  expect(Object.entries(play).filter(([, answer]) => answer!.startsWith("no ")).map(([line]) => line.replace(/^\d+ /, ""))).toEqual(["volume 2", "nonsense", "slomo 9", "snapshot stop", "inspect Nobody", "possess Crate"]);
  await page.getByTestId("play-overlay-close").click();
  await page.getByTestId("debug-menu").click();
  await page.getByTestId("preview-build-toggle").click();
  await page.getByTestId("play-preview").click();
  await waitForPreviewBuildBoot(page);
  expect(await transcript(page, true)).toEqual(play);
  await page.getByTestId("preview-build-close").click();

  const registry = createDefaultNodeRegistry();
  const compiled = compileGraph({
    id: "caller", kind: "event",
    nodes: graph.nodes.map((node) => ({ id: node.id, typeId: node.type, position: node.position, properties: node.data ?? {}, pins: registry.get(node.type)!.pins(node.data ?? {}) })),
    edges: graph.edges.map((edge) => ({ id: edge.id, sourceNodeId: edge.source, sourcePinId: edge.sourceHandle!, targetNodeId: edge.target, targetPinId: edge.targetHandle! })),
  }, { registry, assetGuid: CALLER });
  const json = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
  const playerFiles = await loadPlayerDistFiles(new URL("/player/", baseURL).href);
  for (const bundleDebugger of [true, false]) {
    const artifact = await exportGame({
      platform: "web", bundleDebugger, startupSceneGuid: LEVEL, playerFiles,
      renderSettings: normalizeRenderSettings({ customResolution: false, width: 640, height: 360, blackBars: false, upscaling: "smooth" }),
      scripts: [{ ...compiled, assetGuid: CALLER, classId: "Caller", parentClassId: "Actor" }],
      assets: [{ guid: LEVEL, type: "Scene", sceneGuid: LEVEL, name: "Main", encoding: "json", bytes: json(level()) }, { guid: CAVE, type: "Scene", sceneGuid: CAVE, name: "Cave", encoding: "json", bytes: json(scene()) },
        { guid: CALLER, type: "Class", sceneGuid: LEVEL, name: "Caller", encoding: "json", bytes: json({ components: [] }) }],
    });
    if (!artifact.ok) throw new Error(artifact.error);
    const server = await serveExportFiles(artifact.value.files, { honorRange: true });
    try {
      await page.goto(server.url);
      const said = await transcript(page), refused = DEBUG_LINES.map((line) => `no debug command '${DEBUG_COMMAND_NAMES.filter((name) => `${line} `.startsWith(`${name} `)).sort((a, b) => b.length - a.length)[0]}' is not available in this build`);
      expect(said).toEqual(bundleDebugger ? play : Object.fromEntries(Object.entries(play).map(([line, answer], index) => [line, refused[index - CORE_LINES.length] ?? answer])));
    } finally { await server.close(); }
  }
});
