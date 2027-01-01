import { expect, test, type Locator } from "@playwright/test";
import {
  createActor,
  createDefaultScene,
  createMeshComponent,
  createSceneStreamingActor,
  identitySerializedTransform,
  MAIN_SCENE_FILE,
  type SerializedGraph,
} from "../packages/core/src/index";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { openMinimalTestProject } from "./minimal-project";
import { openMainScene, waitForSceneViewportReady } from "./open-test-project";
import { clickPlayAndWaitForOverlay, openPlayTool } from "./play";

const MAIN_GUID = "00000000-0000-4000-8000-000000000001";
const CHILD_GUID = "20000000-0000-4000-8000-000000000001";
const PARENT_POSITION = [0, -200, 0];
const LEFT_POSITIONS = [[-250, 0, 0], [-250, 200, 0]];
const RIGHT_POSITIONS = [[550, 0, 0], [550, 200, 0]];

function commandGraph(commandName: string, actorClass: string, method: string): SerializedGraph {
  return {
    nodes: [
      { id: "run", type: "flow.event.commandRun", data: { commandName }, position: { x: 0, y: 0 } },
      { id: "target", type: "actor.getOfClass", data: { "default:classId": actorClass }, position: { x: 0, y: 200 } },
      { id: "cast", type: "casting.cast", data: { "default:class": "SceneStreamingActor" }, position: { x: 250, y: 0 } },
      { id: "stream", type: `sceneStreaming.${method}`, data: {}, position: { x: 500, y: 0 } },
    ],
    edges: [
      { id: "run-cast", source: "run", sourceHandle: "execOut", target: "cast", targetHandle: "execIn" },
      { id: "target-cast", source: "target", sourceHandle: "out", target: "cast", targetHandle: "object" },
      { id: "cast-stream", source: "cast", sourceHandle: "success", target: "stream", targetHandle: "execIn" },
      { id: "typed-target", source: "cast", sourceHandle: "result", target: "stream", targetHandle: "target" },
    ],
  };
}

async function streamingProject({ autoLoad = false } = {}) {
  const files = await minimalProjectFiles();
  const versions = createDefaultMigrationRegistry();
  // Empty graphs have no script bundle, so give the fixture subclasses an entry point.
  const streamingActorGraph = (commands: string[]): SerializedGraph => ({
    nodes: [{ id: "begin", type: "flow.event.beginPlay", data: {}, position: { x: 0, y: 0 } }],
    edges: [],
    components: [],
    // Authored references keep the test controls reachable when Preview saves the Scene.
    members: commands.map((command) => ({
      id: command, kind: "variable", name: command,
      typeId: "class", typeClassId: "DebugCommand", defaultValue: command,
    })),
  });
  const classes: Array<[string, string, SerializedGraph]> = [
    ["LeftStreaming", "SceneStreamingActor", streamingActorGraph(["LoadLeft", "UnloadLeft"])],
    ["RightStreaming", "SceneStreamingActor", streamingActorGraph(["LoadRight", "UnloadRight"])],
    ["LoadLeft", "DebugCommand", commandGraph("stream_left_load", "LeftStreaming", "loadSceneBlocking")],
    ["LoadRight", "DebugCommand", commandGraph("stream_right_load", "RightStreaming", "loadSceneAsync")],
    ["UnloadLeft", "DebugCommand", commandGraph("stream_left_unload", "LeftStreaming", "unloadSceneAsync")],
    ["UnloadRight", "DebugCommand", commandGraph("stream_right_unload", "RightStreaming", "unloadSceneBlocking")],
  ];
  for (const [index, [name, parentClass, graph]] of classes.entries()) {
    const guid = `30000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`;
    files.set(`assets/${name}.class.hasset`, await encodeAssetDocument({
      guid, type: "Class", name, version: versions.currentVersion("Class"),
      payload: graph as unknown as Record<string, unknown>,
    }, { parentClass }));
  }
  const child = createDefaultScene();
  child.name = "Streamed Room";
  child.actors = [
    createActor("room", "Room", {
      transform: { ...identitySerializedTransform(), position: [100, 0, 0] },
      components: [createMeshComponent("room-mesh", "box")],
    }),
    createActor("room-child", "Room Child", {
      parentId: "room",
      transform: { ...identitySerializedTransform(), position: [0, 200, 0] },
      components: [createMeshComponent("room-child-mesh", "box")],
    }),
  ];
  files.set("assets/StreamedRoom.scene.hasset", await encodeAssetDocument({
    guid: CHILD_GUID, type: "Scene", name: child.name,
    version: versions.currentVersion("Scene"), payload: child as unknown as Record<string, unknown>,
  }));

  const scene = createDefaultScene();
  scene.settings.environmentSource = "none";
  scene.settings.shadowOverrides = { enabled: false };
  scene.actors = scene.actors.filter((actor) => actor.id === scene.settings.defaultCameraActorId);
  scene.actors[0]!.transform = { ...identitySerializedTransform(), position: [150, 100, -1500] };
  scene.actors.push(createActor("parent-box", "Parent Box", {
    transform: { ...identitySerializedTransform(), position: [0, -200, 0] },
    components: [createMeshComponent("parent-mesh", "box")],
  }));
  scene.actors.push(createActor("fill", "Fill", {
    components: [{ id: "fill-light", classId: "HemisphericFillLightComponent", properties: { intensity: 1, color: [1, 1, 1], groundColor: [1, 1, 1] } }],
  }));
  for (const [id, classId, x] of [["left", "LeftStreaming", -400], ["right", "RightStreaming", 400]] as const) {
    const actor = createSceneStreamingActor(id, CHILD_GUID, child.name, { ...identitySerializedTransform(), position: [x, 0, 0] });
    actor.classId = classId;
    actor.components[0]!.transform!.position = [50, 0, 0];
    // The camera stands 15 m before both: only the left one reaches that far.
    if (autoLoad) Object.assign(actor.components[0]!.properties, { autoLoad: true, loadDistance: id === "left" ? 2000 : 500, unloadDistance: 3000 });
    scene.actors.push(actor);
  }
  files.set(MAIN_SCENE_FILE, await encodeAssetDocument({
    guid: MAIN_GUID, type: "Scene", name: "Main", version: versions.currentVersion("Scene"),
    payload: scene as unknown as Record<string, unknown>,
  }));
  return files;
}

async function visiblePositions(host: Locator) {
  return host.evaluate(() => {
    type VisualHost = { visuals: () => Array<{ visible: boolean; position: number[] }> };
    return (globalThis as unknown as { __hapticPlayTest?: VisualHost }).__hapticPlayTest?.visuals()
      .filter((visual) => visual.visible)
      .map((visual) => visual.position.map((value) => Math.round(value * 1000) / 1000))
      .sort((a, b) => a[0]! - b[0]! || a[1]! - b[1]!) ?? [];
  });
}

// Preview Build streaming is not part of this CI journey.
for (const mode of ["Play"] as const) {
  test(`${mode} streams two scene instances at their component origins and unloads them independently`, async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await openMinimalTestProject(page, await streamingProject());
    await openMainScene(page);
    await waitForSceneViewportReady(page);
    const editorActors = await page.evaluate(() => (globalThis as unknown as {
      __hapticViewportTest: { sceneVisuals: () => Array<{ actorId: string }> };
    }).__hapticViewportTest.sceneVisuals().map((visual) => visual.actorId));
    expect(editorActors).toEqual(expect.arrayContaining(["parent-box", "left", "right"]));
    expect(editorActors.some((id) => id === "room" || id === "room-child" || id.startsWith("scene-stream:"))).toBe(false);

    try {
      await clickPlayAndWaitForOverlay(page);
    } catch (error) {
      await page.getByRole("tab", { name: "Output Log", exact: true }).click();
      await testInfo.attach("play-preparation-output", {
        body: JSON.stringify({ errors, output: await page.getByTestId("output-log-line").allTextContents() }),
        contentType: "application/json",
      });
      throw error;
    }
    await openPlayTool(page, "console");
    const host = page.getByTestId("play-overlay");
    const run = async (command: string) => {
      await page.getByTestId("debug-console-input").fill(command);
      await page.getByTestId("debug-console-submit").click();
    };
    const positions = async (expected: number[][]) => expect.poll(() => visiblePositions(host), { timeout: 30_000 }).toEqual(expected);
    const sceneSources = async () => page.evaluate((guid) => {
      const testHost = (globalThis as unknown as { __hapticTest: {
        assetLoading: () => { sources: { entries: Array<{ assetId: string; owners: string[] }> } };
        trimAssetSources: () => void;
      } }).__hapticTest;
      testHost.trimAssetSources();
      return testHost.assetLoading().sources.entries.filter((entry) => entry.assetId === guid);
    }, CHILD_GUID);
    const sceneDocumentReads = async () => page.evaluate(() => {
      const testHost = (globalThis as unknown as { __hapticTest: {
        assetLoading: () => { chunks: { recentRequests: Array<{ path: string; chunkId: string }> } };
      } }).__hapticTest;
      return testHost.assetLoading().chunks.recentRequests.filter((entry) =>
        entry.path === "assets/StreamedRoom.scene.hasset" && entry.chunkId === "document").length;
    });
    await positions([PARENT_POSITION]);
    expect(await sceneSources()).toEqual([]);
    expect(await sceneDocumentReads()).toBe(0);
    await run("stream_left_load");
    await positions([...LEFT_POSITIONS, PARENT_POSITION]);
    await run("stream_right_load");
    await positions([...LEFT_POSITIONS, PARENT_POSITION, ...RIGHT_POSITIONS]);
    expect(await sceneDocumentReads()).toBe(1);
    await run("stream_left_unload");
    await positions([PARENT_POSITION, ...RIGHT_POSITIONS]);
    expect((await sceneSources()).some((entry) => entry.owners.length > 0)).toBe(true);
    await run("stream_left_load");
    await positions([...LEFT_POSITIONS, PARENT_POSITION, ...RIGHT_POSITIONS]);
    await run("stream_right_unload");
    await positions([...LEFT_POSITIONS, PARENT_POSITION]);
    await run("stream_left_unload");
    await positions([PARENT_POSITION]);
    await expect.poll(sceneSources).toEqual([]);
    expect(errors).toEqual([]);
    await page.getByTestId("play-overlay-close").click();
  });
}

test("Play has a Scene with Auto Load near its start camera loaded as the game begins, and a script unloads it", async ({ page }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await openMinimalTestProject(page, await streamingProject({ autoLoad: true }));
  await openMainScene(page);
  await waitForSceneViewportReady(page);
  await clickPlayAndWaitForOverlay(page);
  const host = page.getByTestId("play-overlay");
  // The first world that shows holds the room: nothing was asked for, and it never shows without it.
  await expect.poll(async () => (await visiblePositions(host)).length, { timeout: 60_000, intervals: [20] }).toBeGreaterThan(0);
  expect(await visiblePositions(host)).toEqual([...LEFT_POSITIONS, PARENT_POSITION]);
  await openPlayTool(page, "console");
  await page.getByTestId("debug-console-input").fill("stream_left_unload");
  await page.getByTestId("debug-console-submit").click();
  await expect.poll(() => visiblePositions(host), { timeout: 30_000 }).toEqual([PARENT_POSITION]);
  const ticks = () => page.evaluate(() => (globalThis as unknown as { __hapticPlayTest: { tickIndex: () => number } }).__hapticPlayTest.tickIndex());
  const unloaded = await ticks();
  await expect.poll(ticks, { timeout: 30_000 }).toBeGreaterThan(unloaded + 30);
  expect(await visiblePositions(host)).toEqual([PARENT_POSITION]);
  expect(errors).toEqual([]);
  await page.getByTestId("play-overlay-close").click();
});
