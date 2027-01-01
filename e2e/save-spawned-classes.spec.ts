import { readFile } from "node:fs/promises";
import { expect, test, type FrameLocator, type Page } from "@playwright/test";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { decodeProjectZip } from "../packages/assets/src/hproject";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { classHeaderMeta, createActor, createDefaultScene, MAIN_SCENE_FILE, PROJECT_FILE, type SaveGameDefinition, type SerializedGraph } from "../packages/core/src/index";
import { serveExportFiles } from "./export-static-server";
import { onEvent } from "./four-hosts";
import { openMinimalTestProject } from "./minimal-project";
import { openMainScene } from "./open-test-project";
import { clickPlayAndWaitForOverlay, waitForPreviewBuildBoot } from "./play";
import { expectPlayRefusedUntilTrusted, trustProject } from "./project-trust";

const ENEMY = "30000000-0000-4000-8000-000000000002";
const SAVE: SaveGameDefinition = { id: "40000000-0000-4000-8000-000000000001", schemaVersion: 1, fields: [{ id: "coins-id", name: "coins", type: "int", defaultValue: 0 }] };
const saver = { id: "save", classId: "SaveGameComponent", properties: { saveTransform: true, actorVariables: ["m-health"] } };
const health = { id: "m-health", kind: "variable", name: "Health", typeId: "float", defaultValue: 100 };

/** Without a save it spawns an Enemy and saves. With one it loads at once, before anything else asks for the Enemy's Class. */
const MAKE = `
const loaded = await ctx.loadGame();
if (!loaded.ok && loaded.error.code !== "missing") { say("result", "refused: " + loaded.error.message); return; }
if (loaded.ok) {
  const enemies = ctx.getAllActorsOfClass("Enemy");
  say("result", "loaded " + ctx.getSaveData().coins + " coins, enemies " + JSON.stringify(enemies.map((enemy) => [ctx.$getVariableFrom(enemy, "$Health"), enemy.transform.position.x])));
  return;
}
const enemy = await ctx.spawnActorAsync("Enemy", { position: { x: 70, y: 0, z: 0 } });
ctx.$setVariableOn(enemy, "$Health", 12);
ctx.getSaveData().coins = 5;
say("result", (await ctx.saveGame()).ok ? "saved" : "not saved");`;

/** The game while its Enemy is referred to, and the next version: the Class is still in the project, but nothing names it. */
async function projectFiles(guid: string, version: "first" | "next"): Promise<Map<string, Uint8Array>> {
  const files = await minimalProjectFiles(), versions = createDefaultMigrationRegistry();
  const project = JSON.parse(new TextDecoder().decode(files.get(PROJECT_FILE)!)) as { guid: string; settings: { saveGame: object } };
  project.guid = guid;
  project.settings.saveGame = { definitionGuid: SAVE.id, defaultSlot: "one", defaultProfile: "default", wipeOnPlay: false };
  files.set(PROJECT_FILE, new TextEncoder().encode(JSON.stringify(project)));
  files.set("assets/Progress.savegame.hasset", await encodeAssetDocument({ guid: SAVE.id, name: "Progress", type: "SaveGame", version: 1, payload: { ...SAVE } }));
  const putClass = async (classGuid: string, name: string, graph: SerializedGraph) => files.set(`assets/${name}.class.hasset`, await encodeAssetDocument(
    { guid: classGuid, type: "Class", name, version: versions.currentVersion("Class"), payload: graph as unknown as Record<string, unknown> },
    { parentClass: "Actor", headerMeta: classHeaderMeta(graph, "Actor"), dependencies: name === "Maker" && version === "first" ? [ENEMY] : [] }));
  // A Soft (Load on Demand) variable: it ships the Class without loading it.
  const enemyClass = { id: "m-enemy", kind: "variable", name: "Enemy Class", typeId: "class", typeClassId: "Actor", defaultValue: "Enemy", loading: "soft" };
  await putClass("30000000-0000-4000-8000-000000000001", "Maker", { ...onEvent("flow.event.beginPlay", MAKE), members: version === "first" ? [enemyClass] : [] } as SerializedGraph);
  await putClass(ENEMY, "Enemy", { nodes: [], edges: [], members: [health], components: [saver] } as unknown as SerializedGraph);
  const scene = createDefaultScene();
  scene.actors = [...scene.actors, createActor("maker", "Maker", { classId: "Maker" })];
  files.set(MAIN_SCENE_FILE, await encodeAssetDocument({ guid: "00000000-0000-4000-8000-000000000001", type: "Scene", name: "Main", version: versions.currentVersion("Scene"), payload: scene as unknown as Record<string, unknown> }));
  return files;
}

async function open(page: Page, guid: string, version: "first" | "next") {
  await openMinimalTestProject(page, await projectFiles(guid, version));
  await openMainScene(page);
  await expectPlayRefusedUntilTrusted(page, ["Maker"]);
  await trustProject(page);
}

test("a save whose spawned actor's Class has not loaded yet, or is no longer in the game, loads the same in Play, a Preview Build and a package", async ({ page }) => {
  test.setTimeout(300_000);
  const says = (root: Page | FrameLocator, text: string) => expect(root.getByTestId("print-overlay").getByText(/^result: /)).toHaveText(`result: ${text}`, { timeout: 60_000 });
  const loaded = "loaded 5 coins, enemies [[12,70]]", left = "loaded 5 coins, enemies []";

  const play = async (text: string) => {
    await clickPlayAndWaitForOverlay(page);
    await says(page, text);
    await page.getByTestId("play-overlay-close").click();
    await expect(page.getByTestId("play-overlay")).toHaveCount(0);
  };
  await open(page, "save-classes-play", "first");
  await play("saved");
  await play(loaded);
  await open(page, "save-classes-play", "next");
  await play(left);

  const preview = async (text: string) => {
    await page.getByTestId("play-preview").click();
    await waitForPreviewBuildBoot(page);
    await says(page.frameLocator('[data-testid="preview-build-iframe"]'), text);
    await page.getByTestId("preview-build-close").click();
    await expect(page.getByTestId("preview-build-overlay")).toHaveCount(0);
  };
  const choosePreview = async () => {
    await page.getByTestId("debug-menu").click();
    await page.getByTestId("preview-build-toggle").click();
  };
  await open(page, "save-classes-preview", "first");
  await choosePreview();
  await preview("saved");
  await preview(loaded);
  const packaged = async () => {
    await page.getByTestId("settings-menu").click();
    await page.getByTestId("packaging").click();
    const download = page.waitForEvent("download", { timeout: 60_000 });
    await page.getByTestId("packaging-package").click();
    return decodeProjectZip(new Uint8Array(await readFile((await (await download).path())!))).map(({ path, data }) => [path, data] as const);
  };
  const first = await packaged();
  await open(page, "save-classes-preview", "next");
  await choosePreview();
  await preview(left);
  const next = await packaged();

  // One address, as a player has it: the next version takes the place of the first.
  const files = new Map(first), server = await serveExportFiles(files, { honorRange: true });
  try {
    await page.goto(server.url);
    await says(page, "saved");
    await page.reload();
    await says(page, loaded);
    files.clear();
    for (const [path, bytes] of next) files.set(path, bytes);
    await page.reload();
    await says(page, left);
  } finally { await server.close(); }
});
