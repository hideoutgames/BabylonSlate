import { expect, test, type Page } from "@playwright/test";
import { createActor, createDefaultScene, createMeshComponent, identitySerializedTransform, MAIN_SCENE_FILE } from "../packages/core/src/index";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { openMinimalTestProject } from "./minimal-project";
import { openMainScene, openTestProject } from "./open-test-project";
import { pickCatalogItem } from "./pick-catalog-item";
import { clickPlayAndWaitForOverlay, waitForPlayLoaded, waitForPreviewBuildBoot } from "./play";
import { saveAllIfEnabled } from "./save-all";
import { guidForPath } from "./material-graph";

async function showContentBrowser(page: Page): Promise<void> {
  await page
    .locator('[data-testid="document-tab"][data-document-kind="content-browser"]')
    .click();
  await expect(page.getByTestId("document-workspace-content-browser")).toBeVisible();
}

async function createAsset(
  page: Page,
  type: "BehaviourTree" | "Blackboard",
  name: string,
): Promise<void> {
  await showContentBrowser(page);
  await page.getByTestId("content-browser-new-asset").click();
  await expect(page.getByTestId("new-asset-type-menu")).toBeVisible();
  await page.getByTestId(`search-item-${type}`).click();
  await page.getByTestId("new-asset-name").fill(name);
  await page.getByTestId("content-browser-new-asset-create").click();
  await expect(page.getByTestId("content-browser-new-asset-dialog")).toHaveCount(0);
}

async function placeActor(page: Page, itemId: string): Promise<void> {
  await page.getByTestId("outliner-add-actor").click();
  await expect(page.getByTestId("place-actors-catalog")).toBeVisible();
  await page.getByTestId("place-actors-catalog-search").fill(
    itemId.replace(/^shape-/, "").replace(/-/g, " "),
  );
  await page.getByTestId(`place-actors-item-${itemId}`).click();
}

/** A project with a wide ground, whose Walker sends itself 8 m along it at Begin Play and prints how the move ended. */
async function walkerProject(): Promise<Map<string, Uint8Array>> {
  const files = await minimalProjectFiles();
  const versions = createDefaultMigrationRegistry();
  const transform = identitySerializedTransform();
  const agent = { classId: "NavAgentComponent", parentId: null, properties: {}, transform };
  files.set("assets/Walker.class.hasset", await encodeAssetDocument({
    guid: "5a7e0000-0000-4000-8000-0000000000e1", type: "Class", name: "Walker", version: versions.currentVersion("Class"),
    payload: {
      nodes: [
        { id: "begin", type: "flow.event.beginPlay", position: { x: 0, y: 0 }, data: {} },
        { id: "move", type: "navigation.moveTo", position: { x: 300, y: 0 }, data: { "default:destination": { x: 400, y: 0, z: 0 } } },
        { id: "report", type: "debug.print", position: { x: 600, y: 0 }, data: { "default:duration": 60 } },
      ],
      edges: [
        { id: "begin-move", source: "begin", sourceHandle: "execOut", target: "move", targetHandle: "execIn" },
        { id: "move-report", source: "move", sourceHandle: "onFinished", target: "report", targetHandle: "execIn" },
        { id: "result", source: "move", sourceHandle: "result", target: "report", targetHandle: "value" },
      ],
      members: [],
      components: [{ id: "agent", ...agent }],
    },
  }, { parentClass: "Actor" }));
  const scene = createDefaultScene();
  scene.actors = [
    ...scene.actors.filter((actor) => actor.id === scene.settings.defaultCameraActorId),
    createActor("ground", "Ground", {
      transform: { ...transform, scale: [20, 1, 20] }, components: [createMeshComponent("ground-mesh", "ground")],
    }),
    createActor("walker", "Walker", {
      classId: "Walker", transform: { ...transform, position: [-400, 0, 0] }, components: [{ id: "walker-agent", ...agent, sourceId: "agent" }],
    }),
  ];
  files.set(MAIN_SCENE_FILE, await encodeAssetDocument({
    guid: "00000000-0000-4000-8000-000000000001", type: "Scene", name: "Main", version: versions.currentVersion("Scene"),
    payload: scene as unknown as Record<string, unknown>,
  }));
  return files;
}

async function pickSelectedAsset(
  page: Page,
  componentName: string,
  guid: string,
  property = "treeGuid",
): Promise<void> {
  const card = page.locator("[data-testid^='component-card-']").filter({
    has: page.getByRole("button", { name: new RegExp(`^${componentName}(?: \\(|$)`) }),
  });
  await expect(card).toBeVisible();
  await card.locator(`button[data-testid$="-${property}"]`).click();
  const picker = page.getByTestId("details-asset-picker");
  await expect(picker).toBeVisible();
  const item = page.getByTestId(`search-item-${guid}`);
  await expect(item).toBeVisible();
  await item.click();
  await expect(picker).toBeHidden();
}

async function openGraphNodePalette(page: Page): Promise<void> {
  const pane = page.getByTestId("graph-editor").locator(".react-flow__pane");
  await expect(async () => {
    const box = await pane.boundingBox();
    expect(box).toBeTruthy();
    const position = {
      x: Math.max(16, (box?.width ?? 0) - 36),
      y: Math.max(16, (box?.height ?? 0) - 36),
    };
    await pane.click({ position });
    await pane.click({ position });
    await expect(page.getByTestId("node-palette")).toBeVisible({ timeout: 800 });
  }).toPass({ timeout: 10_000 });
}

test.describe("P11 behaviour tree and navigation acceptance", () => {

  test("3D Place NavMesh + ground bakes, then Play starts", async ({ page }) => {
    test.setTimeout(180_000);
    await openTestProject(page);
    await openMainScene(page);

    await placeActor(page, "shape-ground");
    await placeActor(page, "navmesh");
    await placeActor(page, "navmesh-blocker");

    await page.getByTestId("outliner-tree").getByText("NavMesh", { exact: true }).click();
    const bake = page.getByRole("button", { name: "Bake NavMesh" });
    await expect(bake).toBeVisible();
    await bake.click();
    await expect(page.getByTestId("nav-bake-dialog")).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByTestId("nav-bake-dialog")).toHaveCount(0, {
      timeout: 30_000,
    });

    await clickPlayAndWaitForOverlay(page);
    await page.getByTestId("play-overlay-close").click();
  });

  test("an agent walks a baked NavMesh in Play and in a Preview Build", async ({ page }) => {
    test.setTimeout(240_000);
    await openMinimalTestProject(page, await walkerProject());
    await openMainScene(page);
    await placeActor(page, "navmesh");
    await page.getByTestId("outliner-tree").getByText("NavMesh", { exact: true }).click();
    await page.getByRole("button", { name: "Bake NavMesh" }).click();
    await expect(page.getByTestId("nav-bake-dialog")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("nav-bake-dialog")).toHaveCount(0, { timeout: 30_000 });
    await saveAllIfEnabled(page);

    // Without a NavMesh it can read, the move ends in Failed.
    await clickPlayAndWaitForOverlay(page);
    await expect(page.getByTestId("print-overlay")).toContainText("Success", { timeout: 30_000 });
    await page.getByTestId("play-overlay-close").click();

    await page.getByTestId("debug-menu").click();
    await page.getByTestId("preview-build-toggle").click();
    await page.getByTestId("play-preview").click();
    await waitForPreviewBuildBoot(page);
    await expect(page.frameLocator('[data-testid="preview-build-iframe"]').getByTestId("print-overlay"))
      .toContainText("Success", { timeout: 30_000 });
    await page.getByTestId("preview-build-close").click();
  });

  test("a NavMesh's Plane decides its bake, not the scene's 3D view or physics", async ({ page }) => {
    test.setTimeout(180_000);
    await openTestProject(page);
    await openMainScene(page);
    await placeActor(page, "navmesh");
    await page.getByTestId("outliner-tree").getByText("NavMesh", { exact: true }).click();

    // Preset from the 3D Physics World.
    const plane = page.locator('button[data-testid^="property-"][data-testid$="-plane"]');
    const climb = page.locator('[data-testid^="property-row-"][data-testid$="-walkableClimb"]');
    await expect(plane).toContainText("Ground (X/Z)");
    await expect(climb).toBeVisible();
    await plane.click();
    await page.getByRole("option", { name: "2D (X/Y)", exact: true }).click();
    await expect(plane).toContainText("2D (X/Y)");
    await expect(climb).toHaveCount(0);
    await expect(page.getByText("This Scene's Physics World is 3D (Havok), so characters may not follow this NavMesh.")).toBeVisible();

    await page.getByRole("button", { name: "Bake NavMesh" }).click();
    // The dialog stays with its reason when a bake fails.
    await expect(page.getByTestId("nav-bake-dialog")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("nav-bake-dialog")).toHaveCount(0, { timeout: 30_000 });
    await clickPlayAndWaitForOverlay(page);
    await page.getByTestId("play-overlay-close").click();
  });

  test("tree editor can add a Wait child, set duration, add a decorator, and remove it", async ({
    page,
  }) => {
    await openTestProject(page);
    await createAsset(page, "BehaviourTree", "Patrol");
    await page.locator('[data-asset-path="assets/Patrol.bt.hasset"]').dblclick();
    await expect(page.getByTestId("behaviour-tree-editor")).toBeVisible();
    await expect(page.getByTestId("bt-node-root")).toBeVisible();

    const graph = page.getByTestId("graph-editor");
    await expect(graph).toBeVisible();
    await openGraphNodePalette(page);
    await page.getByTestId("node-palette-search").fill("Wait");
    await page.getByTestId("node-palette-item-bt.task.wait").click();
    await expect(page.getByTestId("node-palette")).toHaveCount(0);
    const duration = page.getByTestId("property-durationMs");
    await expect(duration).toBeVisible({ timeout: 15_000 });
    await duration.fill("250");
    await duration.blur();

    await page.getByTestId("bt-add-decorator").click();
    await expect(page.getByTestId("bt-attachment-catalog")).toBeVisible();
    await page.getByTestId("bt-attachment-item-bt.decorator.blackboardIsSet").click();
    // Without a Blackboard asset the Key is a free-text field.
    const keyField = page.getByTestId("property-key");
    await expect(keyField).toBeVisible();
    await keyField.fill("alert");
    await keyField.blur();
    await expect(keyField).toHaveValue("alert");

    await page.getByTestId("bt-remove-attachment").click();
    await expect(page.getByTestId("bt-remove-attachment")).toHaveCount(0);
  });

  test("task throw session report focuses the tree node", async ({ page }, testInfo) => {
    // Leave room to attach the original preparation log after Play's own
    // bounded wait, rather than losing it to the overall test deadline.
    test.setTimeout(120_000);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    // One box to draw: Stop is clicked in Play's first seconds, and a click waits for frames a software GPU is slow at.
    await openMinimalTestProject(page, undefined, { path: "/?test=1&previewThrow=1" });
    await createAsset(page, "BehaviourTree", "Patrol");
    await page.locator('[data-asset-path="assets/Patrol.bt.hasset"]').dblclick();
    await expect(page.getByTestId("behaviour-tree-editor")).toBeVisible();

    await openMainScene(page);
    await placeActor(page, "empty");
    await page.getByTestId("details-add-component").click();
    await pickCatalogItem(
      page,
      "add-component-catalog",
      "BehaviourTreeComponent",
      "Behaviour Tree",
    );
    const treeGuid = await guidForPath(page, "assets/Patrol.bt.hasset");
    expect(treeGuid.length).toBeGreaterThan(0);
    await pickSelectedAsset(page, "Behaviour Tree", treeGuid);

    // Mount the log before an overlay or premature session report can cover
    // its tab; diagnostic reads below work without dismissing either surface.
    await page.getByRole("tab", { name: "Output Log", exact: true }).click();
    try {
      await clickPlayAndWaitForOverlay(page);
      // Play loads the Scene cold (Play releases the editor's); the overlay publishes when the load finishes.
      await waitForPlayLoaded(page, 30_000);
      await page.getByTestId("play-overlay-close").click({ timeout: 5_000 });
      await expect(page.getByTestId("preview-session-report")).toBeVisible();
      const treeGroup = page.locator(
        `[data-testid="session-report-group"][data-asset-ref="${treeGuid}"]`,
      );
      const treeToggle = treeGroup.getByTestId("session-report-group-toggle");
      await expect(treeToggle).toContainText("Patrol");
      await treeToggle.click();
      const taskRow = treeGroup.getByTestId("session-report-row");
      await expect(taskRow).toHaveAttribute("data-node-id", "task");
      await expect(taskRow).toContainText("Patrol › Succeed");
      await taskRow.click();
      await expect(page.getByTestId("focused-graph-node")).toHaveAttribute(
        "data-node-id",
        "task",
      );
      await expect(page.getByTestId("behaviour-tree-editor")).toBeVisible();
    } catch (error) {
      await testInfo.attach("task-throw-play-preparation", {
        body: JSON.stringify({
          errors,
          output: await page.getByTestId("output-log-line").allTextContents(),
          report: await page.getByTestId("session-report-row").evaluateAll((rows) => rows.map((row) => ({
            nodeId: row.getAttribute("data-node-id"),
            text: row.textContent,
          }))),
        }),
        contentType: "application/json",
      });
      throw error;
    }
  });
});
