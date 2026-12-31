import { expect, test, type Page } from "@playwright/test";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { createActor, createDefaultScene, createMeshComponent, identitySerializedTransform, MAIN_SCENE_FILE } from "../packages/core/src/index";
import { engineScriptApiFor } from "../packages/object-model/src/index";
import { openMinimalTestProject } from "./minimal-project";
import { openMainScene } from "./open-test-project";
import { pickCatalogItem } from "./pick-catalog-item";
import { clickPlayAndWaitForOverlay, waitForPreviewBuildBoot } from "./play";
import { saveAllIfEnabled } from "./save-all";

const TREE = "5a7e0000-0000-4000-8000-0000000000d2";

/**
 * A floor and two actors without components, whose Classes only use what the Inspector is to add. The Runner holds input
 * through a Movement and prints its Speed; the Guard gives its Behaviour Tree a goal through the Blackboard and prints
 * where it is once it had the time to walk there.
 */
async function project(): Promise<Map<string, Uint8Array>> {
  const files = await minimalProjectFiles();
  const versions = createDefaultMigrationRegistry();
  const transform = identitySerializedTransform();
  const save = async (path: string, guid: string, type: string, name: string, payload: Record<string, unknown>, extra = {}) =>
    files.set(path, await encodeAssetDocument({ guid, type, name, version: versions.currentVersion(type), payload }, extra));
  const node = (id: string, type: string, data: Record<string, unknown> = {}) => ({ id, type, position: { x: 0, y: 0 }, data });
  const wire = (source: string, sourceHandle: string, target: string, targetHandle: string) =>
    ({ id: `${source}-${sourceHandle}-${target}-${targetHandle}`, source, sourceHandle, target, targetHandle });
  const component = (id: string, componentClassId: string) => node(id, "component.getNamed", { componentClassId, implicitSelf: true });
  const setInput = engineScriptApiFor("MovementComponent")!.functions!.find((entry) => entry.name === "Set Movement Input")!;

  await save("assets/Runner.class.hasset", "5a7e0000-0000-4000-8000-0000000000d0", "Class", "Runner", {
    nodes: [
      node("begin", "flow.event.beginPlay"), component("movement", "MovementComponent"),
      node("run", "functions.call", {
        functionName: setInput.name, classId: "MovementComponent", implicitSelf: false, pins: setInput.pins.map((pin) => ({ ...pin })),
        runtime: setInput.runtime, "default:direction": { x: 1, y: 0, z: 0 },
      }),
      node("wait", "timers.delay", { "default:duration": 1 }),
      node("speed", "variables.get", {
        variableName: "Speed", variableId: "engine:MovementComponent:var:speed", scope: "member", implicitSelf: false,
        typeId: "float", classId: "MovementComponent", propertyKey: "speed", getOnly: true,
      }),
      node("print", "debug.print", { "default:duration": 120 }),
    ],
    edges: [
      wire("begin", "execOut", "run", "exec"), wire("movement", "out", "run", "target"), wire("run", "then", "wait", "execIn"),
      wire("wait", "execOut", "print", "execIn"), wire("movement", "out", "speed", "target"), wire("speed", "value", "print", "value"),
    ],
    members: [], components: [],
  }, { parentClass: "Actor" });
  await save("assets/Guard.class.hasset", "5a7e0000-0000-4000-8000-0000000000d1", "Class", "Guard", {
    nodes: [
      node("begin", "flow.event.beginPlay"), component("tree", "BehaviourTreeComponent"),
      node("goal", "bt.component.setBlackboardValue", { "default:key": "goal", "default:value": { x: 300, y: 0, z: 300 }, "type:value": "vec3" }),
      node("wait", "timers.delay", { "default:duration": 6 }),
      node("where", "transform.getLocation"), node("print", "debug.print", { "default:duration": 120 }),
    ],
    edges: [
      wire("begin", "execOut", "goal", "execIn"), wire("tree", "out", "goal", "target"), wire("goal", "execOut", "wait", "execIn"),
      wire("wait", "execOut", "print", "execIn"), wire("where", "out", "print", "value"),
    ],
    members: [], components: [],
  }, { parentClass: "Actor" });
  await save("assets/Board.blackboard.hasset", "5a7e0000-0000-4000-8000-0000000000d3", "Blackboard", "Board",
    { name: "Board", keys: [{ name: "goal", type: { kind: "vec3" }, defaultValue: { x: 0, y: 0, z: 0 } }] });
  const task = (id: string, classId: string, properties: Record<string, unknown>) => ({ id, kind: "task", classId, children: [], decorators: [], services: [], properties });
  await save("assets/Patrol.bt.hasset", TREE, "BehaviourTree", "Patrol", {
    name: "Patrol", rootId: "root", blackboardGuid: "5a7e0000-0000-4000-8000-0000000000d3",
    nodes: [
      { id: "root", kind: "sequence", classId: "bt.composite.sequence", children: ["go", "rest"], decorators: [], services: [], properties: {} },
      task("go", "bt.task.moveToBlackboardKey", { key: "goal", acceptRadius: 50 }), task("rest", "bt.task.wait", { durationMs: 600_000 }),
    ],
  });

  const scene = createDefaultScene();
  scene.actors = [
    ...scene.actors.filter((actor) => actor.id === scene.settings.defaultCameraActorId),
    createActor("floor", "Floor", {
      transform: { ...transform, position: [0, -75, 0], scale: [20, 1, 20] },
      components: [
        createMeshComponent("floor-mesh", "box"),
        { id: "floor-body", classId: "RigidBodyComponent", properties: { motionType: "static" }, parentId: null, transform },
        { id: "floor-shape", classId: "ColliderComponent", properties: { shape: { kind: "box", halfExtents: { x: 75, y: 75, z: 75 } } }, parentId: null, transform },
      ],
    }),
    createActor("runner", "Runner One", { classId: "Runner", transform: { ...transform, position: [-1000, 92, -600] }, components: [] }),
    createActor("guard", "Guard One", { classId: "Guard", transform: { ...transform, position: [-300, 0, 300] }, components: [] }),
  ];
  await save(MAIN_SCENE_FILE, "00000000-0000-4000-8000-000000000001", "Scene", "Main", scene as unknown as Record<string, unknown>);
  return files;
}

const select = (page: Page, name: string) => page.getByTestId("outliner-tree").getByText(name, { exact: true }).click();

async function addComponent(page: Page, classId: string, name: string): Promise<void> {
  await page.getByTestId("details-add-component").click();
  await pickCatalogItem(page, "add-component-catalog", classId, name);
}

async function setNumber(page: Page, property: string, value: string): Promise<void> {
  const field = page.locator(`input[data-testid^="property-"][data-testid$="-${property}"]`);
  await field.fill(value);
  await field.blur();
  await expect(field).toHaveValue(new RegExp(`^${value}`));
}

test("Movement, Nav Agent and Behaviour Tree added and set in the Inspector do in Play and in a Preview Build what they say", async ({ page }) => {
  test.setTimeout(300_000);
  await openMinimalTestProject(page, await project());
  await openMainScene(page);

  await select(page, "Runner One");
  await addComponent(page, "MovementComponent", "Movement");
  await setNumber(page, "maxSpeed", "200");

  await select(page, "Guard One");
  await addComponent(page, "NavAgentComponent", "Nav Agent");
  await setNumber(page, "maxSpeed", "250");
  await addComponent(page, "BehaviourTreeComponent", "Behaviour Tree");
  await page.locator('button[data-testid^="property-"][data-testid$="-treeGuid"]').click();
  await page.getByTestId(`search-item-${TREE}`).click();

  await page.getByTestId("outliner-add-actor").click();
  await page.getByTestId("place-actors-catalog-search").fill("navmesh");
  await page.getByTestId("place-actors-item-navmesh").click();
  await select(page, "NavMesh");
  await page.getByRole("button", { name: "Bake NavMesh" }).click();
  await expect(page.getByTestId("nav-bake-dialog")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("nav-bake-dialog")).toHaveCount(0, { timeout: 30_000 });
  await saveAllIfEnabled(page);

  // The Runner's Speed is the Max Speed typed above; the Guard walked to within its task's Accept Radius of the goal its graph put into the Blackboard.
  const reached = async (overlay: ReturnType<Page["getByTestId"]>) => {
    await expect(overlay).toContainText(/(?<!\d)(200|199\.9|200\.0)/, { timeout: 60_000 });
    await expect(overlay).toContainText(/x: (2[5-9]\d|300)[.,].* z: (299|300)/, { timeout: 60_000 });
  };
  await clickPlayAndWaitForOverlay(page);
  await reached(page.getByTestId("print-overlay"));
  await page.getByTestId("play-overlay-close").click();

  await page.getByTestId("debug-menu").click();
  await page.getByTestId("preview-build-toggle").click();
  await page.getByTestId("play-preview").click();
  await waitForPreviewBuildBoot(page);
  await reached(page.frameLocator('[data-testid="preview-build-iframe"]').getByTestId("print-overlay"));
  await page.getByTestId("preview-build-close").click();
});
