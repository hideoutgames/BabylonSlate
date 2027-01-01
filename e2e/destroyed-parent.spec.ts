import { expect, test, type Page } from "@playwright/test";
import {
  createActor, createDefaultScene, createMeshComponent, MAIN_SCENE_FILE, normalizeRenderSettings, type SerializedGraph,
} from "../packages/core/src/index";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { compileGraph } from "../packages/scripting/src/compile";
import { createDefaultNodeRegistry } from "../packages/scripting-nodes/src/index";
import { loadPlayerDistFiles } from "../apps/editor/src/services/load-player-files";
import { exportGame } from "../packages/exporter/src/index";
import { serveExportFiles } from "./export-static-server";
import { openMinimalTestProject } from "./minimal-project";
import { openMainScene } from "./open-test-project";
import { clickPlayAndWaitForOverlay, waitForPreviewBuildBoot } from "./play";
import { expectPlayRefusedUntilTrusted, trustProject } from "./project-trust";

const LEVEL = "00000000-0000-4000-8000-000000000001", KEEPER = "30000000-0000-4000-8000-000000000001";

/** Destroys the cart under the rider and prints where the rider stands before and after. */
const graph: SerializedGraph = {
  nodes: [
    { id: "begin", type: "flow.event.beginPlay", position: { x: 0, y: 0 }, data: {} },
    { id: "run", type: "debug.executeScript", position: { x: 300, y: 0 }, data: { async: true, body: `
const named = (name) => ctx.getAllActorsOfClass("Actor").find((actor) => ctx.getActorName(actor) === name);
const rider = named("Rider");
const place = () => {
  const { x, y, z } = ctx.getActorWorldLocation(rider), { pitch, yaw, roll } = ctx.getActorWorldRotation(rider), scale = ctx.getActorWorldScale(rider).x;
  return [x, y, z, pitch, yaw, roll, scale].map(Math.round).join(" ");
};
const before = place();
ctx.destroyActor(named("Cart"));
await ctx.delay(0.1);
ctx.print("before " + before + "; after " + place() + "; parent " + ctx.getParent(rider), "place", 60, { x: 1, y: 1, z: 1, w: 1 });
` } },
  ],
  edges: [{ id: "edge", source: "begin", sourceHandle: "execOut", target: "run", targetHandle: "execIn" }],
};

function level() {
  const scene = createDefaultScene(), half = Math.PI / 12;
  scene.settings.environmentSource = "none";
  scene.settings.shadowOverrides = { enabled: false };
  // The cart is turned by 30 degrees about the vertical axis, and twice its size.
  scene.actors = [...scene.actors.filter((actor) => actor.id === scene.settings.defaultCameraActorId),
    createActor("cart", "Cart", { classId: "Actor", transform: { position: [100, 20, 0], rotation: [0, Math.sin(half), 0, Math.cos(half)], scale: [2, 2, 2] } }),
    createActor("rider", "Rider", { classId: "Actor", parentId: "cart", transform: { position: [100, 10, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, components: [createMeshComponent("rider-mesh", "box")] }),
    createActor("keeper", "Keeper", { classId: "Keeper" })];
  return scene;
}

async function expectKept(page: Page, preview = false) {
  const overlay = (preview ? page.frameLocator('[data-testid="preview-build-iframe"]') : page).getByTestId("print-overlay");
  await expect(overlay).toContainText("parent null", { timeout: 60_000 });
  expect((await overlay.innerText()).trim()).toBe("before 273 40 -100 0 30 0 2; after 273 40 -100 0 30 0 2; parent null");
}

test("an actor keeps its place when its parent is destroyed, the same in Play, a Preview Build and an exported game", async ({ page, baseURL }) => {
  test.setTimeout(240_000);
  const files = await minimalProjectFiles(), versions = createDefaultMigrationRegistry();
  files.set("assets/Keeper.class.hasset", await encodeAssetDocument({
    guid: KEEPER, type: "Class", name: "Keeper", version: versions.currentVersion("Class"), payload: graph as unknown as Record<string, unknown>,
  }, { parentClass: "Actor" }));
  files.set(MAIN_SCENE_FILE, await encodeAssetDocument({
    guid: LEVEL, type: "Scene", name: "Main", version: versions.currentVersion("Scene"), payload: level() as unknown as Record<string, unknown>,
  }));
  await openMinimalTestProject(page, files);
  await openMainScene(page);
  await expectPlayRefusedUntilTrusted(page, ["Keeper"]);
  await trustProject(page);
  await clickPlayAndWaitForOverlay(page);
  await expectKept(page);
  await page.getByTestId("play-overlay-close").click();
  await page.getByTestId("debug-menu").click();
  await page.getByTestId("preview-build-toggle").click();
  await page.getByTestId("play-preview").click();
  await waitForPreviewBuildBoot(page);
  await expectKept(page, true);
  await page.getByTestId("preview-build-close").click();

  const registry = createDefaultNodeRegistry();
  const compiled = compileGraph({
    id: "keeper", kind: "event",
    nodes: graph.nodes.map((node) => ({ id: node.id, typeId: node.type, position: node.position, properties: node.data ?? {}, pins: registry.get(node.type)!.pins(node.data ?? {}) })),
    edges: graph.edges.map((edge) => ({ id: edge.id, sourceNodeId: edge.source, sourcePinId: edge.sourceHandle!, targetNodeId: edge.target, targetPinId: edge.targetHandle! })),
  }, { registry, assetGuid: KEEPER });
  const json = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
  const artifact = await exportGame({
    // Print draws in an exported game only with the debugger in it.
    platform: "web", bundleDebugger: true, startupSceneGuid: LEVEL,
    renderSettings: normalizeRenderSettings({ customResolution: false, width: 640, height: 360, blackBars: false, upscaling: "smooth" }),
    scripts: [{ ...compiled, assetGuid: KEEPER, classId: "Keeper", parentClassId: "Actor" }],
    assets: [{ guid: LEVEL, type: "Scene", sceneGuid: LEVEL, encoding: "json", bytes: json(level()) },
      { guid: KEEPER, type: "Class", sceneGuid: LEVEL, name: "Keeper", encoding: "json", bytes: json({ components: [] }) }],
    playerFiles: await loadPlayerDistFiles(new URL("/player/", baseURL).href),
  });
  if (!artifact.ok) throw new Error(artifact.error);
  const server = await serveExportFiles(artifact.value.files, { honorRange: true });
  try {
    await page.goto(server.url);
    await expectKept(page);
  } finally { await server.close(); }
});
