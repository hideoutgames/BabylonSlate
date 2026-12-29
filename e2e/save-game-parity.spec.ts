import { expect, test, type Page } from "@playwright/test";
import { createDefaultScene, normalizeRenderSettings, PROJECT_FILE, type SaveGameDefinition, type SerializedGraph } from "../packages/core/src/index";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { compileGraph } from "../packages/scripting/src/compile";
import { createDefaultNodeRegistry } from "../packages/scripting-nodes/src/index";
import { loadPlayerDistFiles } from "../apps/editor/src/services/load-player-files";
import { exportGame } from "../packages/exporter/src/index";
import { openMinimalTestProject } from "./minimal-project";
import { openMainScene } from "./open-test-project";
import { clickPlayAndWaitForOverlay, waitForPreviewBuildBoot } from "./play";
import { expectPlayRefusedUntilTrusted, expectTrustBannerReadable, trustProject } from "./project-trust";
import { serveExportFiles } from "./export-static-server";

const definition: SaveGameDefinition = {
  id: "save-parity-definition", schemaVersion: 1,
  fields: [{ id: "visits-id", name: "visits", type: "int", defaultValue: 0 }],
};
const graph: SerializedGraph = {
  nodes: [
    { id: "loaded", type: "flow.event.firstSceneLoaded", position: { x: 0, y: 0 }, data: {} },
    { id: "save", type: "debug.executeScript", position: { x: 300, y: 0 }, data: { async: true, body: `
const loaded = await ctx.loadGame();
if (!loaded.ok && loaded.error.code !== "missing") {
  ctx.print("Save Failed: " + loaded.error.code, "save", 60, { x: 1, y: 1, z: 1, w: 1 });
  return;
}
if (loaded.ok && loaded.value.recovered) {
  ctx.print("Recovered Sequence: " + loaded.value.sequence, "recovery", 60, { x: 1, y: 1, z: 1, w: 1 });
}
const data = ctx.getSaveData();
data.visits += 1;
const result = await ctx.saveGame();
ctx.print(result.ok ? "Saved Visits: " + data.visits : "Save Failed: " + result.error.code, "save", 60, { x: 1, y: 1, z: 1, w: 1 });
` } },
  ],
  edges: [{ id: "load-save", source: "loaded", sourceHandle: "execOut", target: "save", targetHandle: "execIn" }],
};
const registry = createDefaultNodeRegistry();
const compiled = compileGraph({
  id: "save-flow", kind: "event",
  nodes: graph.nodes.map((node) => ({ id: node.id, typeId: node.type, position: node.position,
    properties: node.data ?? {}, pins: registry.get(node.type)!.pins(node.data ?? {}) })),
  edges: graph.edges.map((edge) => ({ id: edge.id, sourceNodeId: edge.source, sourcePinId: edge.sourceHandle!,
    targetNodeId: edge.target, targetPinId: edge.targetHandle! })),
}, { registry, assetGuid: "save-flow-class" });

test("editor Play and Preview Build share persistent preview progress", async ({ page }, info) => {
  test.setTimeout(180_000);
  const files = await minimalProjectFiles();
  const project = JSON.parse(new TextDecoder().decode(files.get(PROJECT_FILE)!));
  project.guid = "save-parity-project";
  project.settings.gameInstanceClass = "SaveFlow";
  project.settings.saveGame = { definitionGuid: "save-parity-definition", defaultSlot: "default", defaultProfile: "default", wipeOnPlay: false };
  files.set(PROJECT_FILE, new TextEncoder().encode(JSON.stringify(project)));
  files.set("assets/Progress.savegame.hasset", await encodeAssetDocument({ guid: definition.id, name: "Progress", type: "SaveGame", version: 1, payload: { ...definition } }));
  files.set("assets/SaveFlow.class.hasset", await encodeAssetDocument({ guid: "save-flow-class", name: "SaveFlow", type: "Class", version: createDefaultMigrationRegistry().currentVersion("Class"), payload: { ...graph } }, { parentClass: "GameInstance" }));
  await openMinimalTestProject(page, files);
  await openMainScene(page);
  // Opened from files, the project is not trusted here, and its Game Instance runs Execute Script.
  await expectPlayRefusedUntilTrusted(page, ["SaveFlow"]);
  await expectTrustBannerReadable(page);
  await trustProject(page);
  await clickPlayAndWaitForOverlay(page);
  await expect(page.getByTestId("print-overlay")).toContainText("Saved Visits: 1", { timeout: 30_000 });
  await page.getByTestId("play-overlay-close").click();
  await clickPlayAndWaitForOverlay(page);
  await expect(page.getByTestId("print-overlay")).toContainText("Saved Visits: 2", { timeout: 30_000 });
  await page.screenshot({ path: info.outputPath("play-save-roundtrip.png") });
  await page.getByTestId("play-overlay-close").click();
  await page.getByTestId("debug-menu").click();
  await page.getByTestId("preview-build-toggle").click();
  await page.getByTestId("play-preview").click();
  await waitForPreviewBuildBoot(page);
  await expect(page.frameLocator('[data-testid="preview-build-iframe"]').getByTestId("print-overlay")).toContainText("Saved Visits: 3", { timeout: 30_000 });
  await page.screenshot({ path: info.outputPath("preview-save-roundtrip.png") });
  await page.getByTestId("preview-build-close").click();
});

/** Loads the save and prints it at the start; adds a visit and saves only as the game ends. */
const endSaveGraph: SerializedGraph = {
  nodes: [
    { id: "loaded", type: "flow.event.firstSceneLoaded", position: { x: 0, y: 0 }, data: {} },
    { id: "load", type: "debug.executeScript", position: { x: 300, y: 0 }, data: { async: true, body: `
const loaded = await ctx.loadGame();
ctx.print(loaded.ok || loaded.error.code === "missing" ? "Loaded Visits: " + ctx.getSaveData().visits : "Load Failed: " + loaded.error.code, "load", 60, { x: 1, y: 1, z: 1, w: 1 });
` } },
    { id: "end", type: "flow.event.end", position: { x: 0, y: 300 }, data: {} },
    { id: "save", type: "debug.executeScript", position: { x: 300, y: 300 }, data: { async: true, body: `
ctx.getSaveData().visits += 1;
await ctx.saveGame();
` } },
  ],
  edges: [
    { id: "load-start", source: "loaded", sourceHandle: "execOut", target: "load", targetHandle: "execIn" },
    { id: "end-save", source: "end", sourceHandle: "execOut", target: "save", targetHandle: "execIn" },
  ],
};

test("Stop runs Event On End in Play and in a Preview Build, and the next start finds what it saved", async ({ page }) => {
  test.setTimeout(180_000);
  const files = await minimalProjectFiles();
  const project = JSON.parse(new TextDecoder().decode(files.get(PROJECT_FILE)!));
  project.guid = "save-at-end-project";
  project.settings.gameInstanceClass = "SaveFlow";
  project.settings.saveGame = { definitionGuid: "save-parity-definition", defaultSlot: "default", defaultProfile: "default", wipeOnPlay: false };
  files.set(PROJECT_FILE, new TextEncoder().encode(JSON.stringify(project)));
  files.set("assets/Progress.savegame.hasset", await encodeAssetDocument({ guid: definition.id, name: "Progress", type: "SaveGame", version: 1, payload: { ...definition } }));
  files.set("assets/SaveFlow.class.hasset", await encodeAssetDocument({ guid: "save-flow-class", name: "SaveFlow", type: "Class", version: createDefaultMigrationRegistry().currentVersion("Class"), payload: { ...endSaveGraph } }, { parentClass: "GameInstance" }));
  await openMinimalTestProject(page, files);
  await openMainScene(page);
  await expectPlayRefusedUntilTrusted(page, ["SaveFlow"]);
  await trustProject(page);
  await clickPlayAndWaitForOverlay(page);
  await expect(page.getByTestId("print-overlay")).toContainText("Loaded Visits: 0", { timeout: 30_000 });
  await page.getByTestId("play-overlay-close").click();
  await page.getByTestId("debug-menu").click();
  await page.getByTestId("preview-build-toggle").click();
  const preview = page.frameLocator('[data-testid="preview-build-iframe"]').getByTestId("print-overlay");
  // Started again right after each Stop: the save the last game makes as it ends must be in place by then.
  for (const visits of [1, 2]) {
    await page.getByTestId("play-preview").click();
    await waitForPreviewBuildBoot(page);
    await expect(preview).toContainText(`Loaded Visits: ${visits}`, { timeout: 30_000 });
    await page.getByTestId("preview-build-close").click();
  }
});

/** Inspect only this fixture's known slot through public OPFS APIs. */
async function savedGenerations(page: Page, projectId: string, corruptNewest = false) {
  return page.evaluate(async ({ projectId, corruptNewest }) => {
    const encode = (part: string) => `k${Array.from(new TextEncoder().encode(part), byte => byte.toString(16).padStart(2, "0")).join("")}`;
    let directory = await (await navigator.storage.getDirectory()).getDirectoryHandle("haptic-game-saves");
    for (const part of ["save-games", encodeURIComponent(projectId), "game", "default", "default"]) {
      directory = await directory.getDirectoryHandle(encode(part));
    }
    const generations = await Promise.all(["generation-a.save", "generation-b.save"].map(async name => {
      const text = await (await (await directory.getFileHandle(encode(name))).getFile()).text();
      // `haptic-save <format> <sha256>`, a newline, then the JSON body.
      const newline = text.indexOf("\n");
      const stored = text.slice(0, newline).split(" ")[2];
      const payload = text.slice(newline + 1);
      const body = JSON.parse(payload) as { sequence: number; fields: Record<string, number> };
      const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(payload));
      const checksum = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
      return { name, text, sequence: body.sequence, visits: body.fields["visits-id"], checksumValid: stored === checksum };
    }));
    generations.sort((left, right) => left.sequence - right.sequence);
    if (corruptNewest) {
      const newest = generations[1]!;
      const prefix = "haptic-save 1 ";
      const flipped = newest.text[prefix.length] === "0" ? "1" : "0";
      const damaged = prefix + flipped + newest.text.slice(prefix.length + 1);
      const writer = await (await directory.getFileHandle(encode(newest.name))).createWritable();
      try { await writer.write(damaged); await writer.close(); }
      catch (error) { await writer.abort().catch(() => {}); throw error; }
    }
    return generations;
  }, { projectId, corruptNewest });
}

async function verifyCrossTabRecovery(page: Page, url: string, projectId: string) {
  const lockName = `haptic:game-saves:save-games/${encodeURIComponent(projectId)}/game`;
  // Queue both real browser contexts behind the same public Web Lock before releasing them.
  await page.evaluate(name => new Promise<void>((held, reject) => {
    void navigator.locks.request(name, { mode: "exclusive" }, () => new Promise<void>(release => {
      window.addEventListener("save-parity-release-lock", () => release(), { once: true });
      held();
    })).catch(reject);
  }), lockName);
  const tabs = await Promise.all([page.context().newPage(), page.context().newPage()]);
  const releaseGate = () => page.evaluate(() => window.dispatchEvent(new Event("save-parity-release-lock")));
  try {
    await Promise.all(tabs.map(tab => tab.goto(url)));
    await expect.poll(() => page.evaluate(async name => {
      const locks = await navigator.locks.query();
      return locks.pending?.filter(lock => lock.name === name).length ?? 0;
    }, lockName), { timeout: 40_000 }).toBeGreaterThanOrEqual(2);
    await releaseGate();
    // Load and Save are distinct operations: gameplay counters may race, commit sequences may not.
    await Promise.all(tabs.map(tab => expect(tab.getByTestId("print-overlay"))
      .toContainText(/Saved Visits: [34]\b/, { timeout: 40_000 })));
  } finally {
    await releaseGate();
    await Promise.all(tabs.map(tab => tab.close()));
  }
  const before = await savedGenerations(page, projectId);
  expect(before.map(generation => generation.sequence)).toEqual([3, 4]);
  expect(before.every(generation => generation.checksumValid)).toBe(true);
  const previous = before[0]!;
  const newest = before[1]!;
  await savedGenerations(page, projectId, true);
  await page.reload();
  await expect(page.getByTestId("print-overlay")).toContainText("Recovered Sequence: 3", { timeout: 40_000 });
  await expect(page.getByTestId("print-overlay")).toContainText(`Saved Visits: ${previous.visits + 1}`, { timeout: 40_000 });
  const recovered = await savedGenerations(page, projectId);
  expect(recovered.map(generation => generation.sequence)).toEqual([3, 4]);
  expect(recovered.find(generation => generation.name === previous.name)?.text).toBe(previous.text);
  expect(recovered.find(generation => generation.name === newest.name))
    .toMatchObject({ sequence: 4, visits: previous.visits + 1, checksumValid: true });
}

test("exported game restores OPFS progress after a cold page reload", async ({ page, baseURL }, info) => {
  test.setTimeout(240_000);
  const scene = createDefaultScene("2d");
  const artifact = await exportGame({
    platform: "web",
    bundleDebugger: true, startupSceneGuid: "start", gameInstanceClass: "SaveFlow",
    renderSettings: normalizeRenderSettings({ customResolution: false, width: 640, height: 360, blackBars: false, upscaling: "smooth" }),
    physicsWorld: "2d",
    saveGame: { projectId: "export-save-game", definition, preview: false },
    scripts: [{ ...compiled, assetGuid: "save-flow-class", classId: "SaveFlow", parentClassId: "GameInstance" }],
    assets: [{ guid: "start", type: "Scene", sceneGuid: "start", encoding: "json", bytes: new TextEncoder().encode(JSON.stringify(scene)) },
      { guid: "save-flow-class", type: "Class", sceneGuid: "start", name: "SaveFlow", encoding: "json", bytes: new TextEncoder().encode(JSON.stringify({ components: [] })) }],
    playerFiles: await loadPlayerDistFiles(new URL("/player/", baseURL).href),
  });
  if (!artifact.ok) throw new Error(artifact.error);
  const server = await serveExportFiles(artifact.value.files, { honorRange: true });
  try {
    await page.goto(server.url);
    await expect(page.getByTestId("print-overlay")).toContainText("Saved Visits: 1", { timeout: 40_000 });
    await page.reload();
    await expect(page.getByTestId("print-overlay")).toContainText("Saved Visits: 2", { timeout: 40_000 });
    await page.screenshot({ path: info.outputPath("export-save-roundtrip.png") });
    await verifyCrossTabRecovery(page, server.url, "export-save-game");
    await page.screenshot({ path: info.outputPath("export-cross-tab-recovery.png") });
  } finally { await server.close(); }
});
