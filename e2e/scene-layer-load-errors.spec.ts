import { expect, test } from "@playwright/test";
import {
  classHeaderMeta, createActor, createDefaultScene, createDefaultSceneLayer, MAIN_CLASS_FILE, MAIN_SCENE_FILE, type SerializedGraph,
} from "../packages/core/src/index.ts";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { openMinimalTestProject } from "./minimal-project";
import { openMainScene } from "./open-test-project";
import { clickPlayAndWaitForOverlay } from "./play";
import { SOFTWARE_GL_ARGS } from "./software-gl";

if (process.env.HAPTIC_RENDER_NATIVE_GPU !== "1" || process.env.CI)
  test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

const SCENE_GUID = "00000000-0000-4000-8000-000000000001";
const MAIN_GUID = "00000000-0000-4000-8000-000000000002";
const WIDGET_GUID = "00000000-0000-4000-8000-000000000003";
const HUD_GUID = "00000000-0000-4000-8000-000000000081";
/** The Widget's Call of a Function it no longer declares. */
const STALE_NODE = "call-trigger-appear";

const node = (id: string, type: string, data: Record<string, unknown> = {}, x = 0, y = 0) => ({ id, type, data, position: { x, y } });
const edge = (source: string, sourceHandle: string, target: string, targetHandle: string) =>
  ({ id: `${source}.${sourceHandle}>${target}.${targetHandle}`, source, sourceHandle, target, targetHandle });

/**
 * The minimal project plus HUD_Main, a Scene Layer holding an Actor of the Widget Class, whose Begin Play calls
 * "Trigger Appear", a Function it does not declare. Main (the Scene's world Class) creates HUD_Main at Begin Play from
 * a Soft (Load On Demand) variable; nothing else names the layer, so Play loads it on demand. (Picked on Create Scene
 * Layer's pin it would be Hard, load with Main, and its compile error would block Play before it starts.)
 */
async function staleLayerProject() {
  const files = await minimalProjectFiles();
  const versions = createDefaultMigrationRegistry();
  const classFile = async (path: string, guid: string, name: string, parentClass: string, graph: SerializedGraph, dependencies: string[]) =>
    files.set(path, await encodeAssetDocument({
      guid, type: "Class", name, version: versions.currentVersion("Class"), payload: graph as unknown as Record<string, unknown>,
    }, { parentClass, dependencies, headerMeta: classHeaderMeta(graph as Parameters<typeof classHeaderMeta>[0]) as unknown as Record<string, unknown> }));
  await classFile("assets/Widget.class.hasset", WIDGET_GUID, "Widget", "SceneLayerActor", {
    members: [],
    nodes: [
      node("begin", "flow.event.beginPlay", {}, 0, 0),
      node(STALE_NODE, "functions.call", { functionName: "Trigger Appear", implicitSelf: true }, 280, 0),
    ],
    edges: [edge("begin", "execOut", STALE_NODE, "execIn")],
  }, []);
  const layer = createDefaultSceneLayer();
  layer.name = "HUD_Main";
  layer.actors = [createActor("widget-1", "Widget", { classId: "Widget" })];
  files.set("assets/HUD_Main.scenelayer.hasset", await encodeAssetDocument({
    guid: HUD_GUID, type: "SceneLayer", name: "HUD_Main", version: versions.currentVersion("SceneLayer"),
    payload: layer as unknown as Record<string, unknown>,
  }, { dependencies: [WIDGET_GUID] }));
  await classFile(MAIN_CLASS_FILE, MAIN_GUID, "Main", "Actor", {
    members: [{
      id: "var-hud", kind: "variable", name: "HUD", typeId: "asset", typeClassId: "SceneLayer", defaultValue: HUD_GUID,
      loading: "soft",
    }],
    nodes: [
      node("begin", "flow.event.beginPlay", {}, 0, 0),
      node("get-hud", "variables.get", {
        variableName: "HUD", variableId: "var-hud", scope: "member", implicitSelf: true, typeId: "asset", typeClassId: "SceneLayer",
      }, 0, 160),
      node("create", "scene-layer.create", { "default:zOrder": 5 }, 280, 0),
    ],
    edges: [edge("begin", "execOut", "create", "execIn"), edge("get-hud", "value", "create", "asset")],
  }, []);
  const scene = createDefaultScene();
  scene.actors = [
    createActor("actor-1", "Actor", { classId: "main" }),
    ...scene.actors.filter((actor) => actor.id === scene.settings.defaultCameraActorId),
  ];
  files.set(MAIN_SCENE_FILE, await encodeAssetDocument({
    guid: SCENE_GUID, type: "Scene", name: "Main", version: versions.currentVersion("Scene"),
    payload: scene as unknown as Record<string, unknown>,
  }, { dependencies: [MAIN_GUID] }));
  return files;
}

test.describe("Scene Layer load errors", () => {
  test("a Scene Layer whose Class does not compile reports the stale node and opens it", async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    const consoleErrors: string[] = [];
    page.on("console", (message) => { if (message.type() === "error") consoleErrors.push(message.text()); });
    await openMinimalTestProject(page, await staleLayerProject());
    await openMainScene(page);
    // Mounted before Play, so the session's log lines are readable afterwards.
    await page.getByRole("tab", { name: "Output Log", exact: true }).click();
    await clickPlayAndWaitForOverlay(page);
    // Pause On Errors pauses the session on the failed creation; Escape stops Play like Stop.
    await expect(page.getByTestId("play-overlay-pause")).toHaveAttribute("aria-label", "Resume", { timeout: 60_000 });
    await page.keyboard.press("Escape");
    const report = page.getByTestId("preview-session-report");
    await expect(report).toBeVisible();
    const toggles = page.getByTestId("session-report-group-toggle");
    for (let index = 0; index < await toggles.count(); index += 1) await toggles.nth(index).click();
    const rows = page.getByTestId("session-report-row");
    const groupTexts = await toggles.allInnerTexts();
    const rowTexts = await rows.allInnerTexts();
    // Whether each row's message shows in full, not cut off at the end.
    const messageClipped = await rows.evaluateAll((elements) => elements.map((row) => {
      const text = row.querySelector<HTMLElement>("span.flex-col > :first-child")!;
      return text.scrollWidth > text.clientWidth || text.scrollHeight > text.clientHeight + 1;
    }));
    const outputLog = await page.getByTestId("output-log-line").allInnerTexts();
    await testInfo.attach("session-report", {
      body: JSON.stringify({ groupTexts, rowTexts, messageClipped, outputLog, consoleErrors }, null, 2), contentType: "application/json" });
    await report.screenshot({ path: testInfo.outputPath("session-report.png") });

    // One row, under the Class that does not compile, naming both assets and the cause in full, and no id.
    const message = 'Scene Layer "HUD_Main" could not be created: Class "Widget" does not compile. Trigger Appear: the function Trigger Appear no longer exists on Widget. Choose another function or delete the node.';
    expect(groupTexts.map((text) => text.split("\n")[0])).toEqual(["Widget"]);
    expect(rowTexts).toHaveLength(1);
    expect(rowTexts[0]).toContain(message);
    expect(messageClipped).toEqual([false]);
    for (const text of [...rowTexts, ...outputLog, ...consoleErrors]) {
      expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-|actor-1|requested by|No Source|missing/i);
    }
    // Its location is the stale node; choosing it opens the Class with that node focused.
    await rows.first().click();
    await expect(page.getByTestId("focused-graph-node")).toHaveAttribute("data-node-id", STALE_NODE);
  });
});
