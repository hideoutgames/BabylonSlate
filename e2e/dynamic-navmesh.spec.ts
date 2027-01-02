import { expect, test, type Page } from "@playwright/test";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { encodeGlbJsonBin } from "../packages/assets/src/importers/glb-parse";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { normalizeModelPayload } from "../packages/assets/src/model-payload";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { createActor, createDefaultScene, identitySerializedTransform, MAIN_SCENE_FILE } from "../packages/core/src/index";
import { openMinimalTestProject } from "./minimal-project";
import { openMainScene } from "./open-test-project";
import { clickPlayAndWaitForOverlay, waitForPreviewBuildBoot } from "./play";

const MODEL = "5a7e0000-0000-4000-8000-0000000000e1";

/** A Model that is one quad 20 m wide and faces up. */
function floorGlb(): Uint8Array {
  const bin = new Uint8Array(60);
  bin.set(new Uint8Array(new Float32Array([-10, 0, -10, -10, 0, 10, 10, 0, 10, 10, 0, -10]).buffer));
  bin.set(new Uint8Array(new Uint16Array([0, 1, 2, 0, 2, 3]).buffer), 48);
  return encodeGlbJsonBin({
    asset: { version: "2.0" }, buffers: [{ byteLength: 60 }], bufferViews: [{ buffer: 0, byteLength: 48 }, { buffer: 0, byteOffset: 48, byteLength: 12 }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 4, type: "VEC3", min: [-10, 0, -10], max: [10, 0, 10] }, { bufferView: 1, componentType: 5123, count: 6, type: "SCALAR" }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }], nodes: [{ mesh: 0 }], scenes: [{ nodes: [0] }], scene: 0,
  }, bin);
}

/** A Guard whose Class sends it over a floor that only a Model makes, and prints how that ended and where it is. */
async function project(): Promise<Map<string, Uint8Array>> {
  const files = await minimalProjectFiles();
  const versions = createDefaultMigrationRegistry(), transform = identitySerializedTransform();
  const save = async (path: string, guid: string, type: string, name: string, payload: Record<string, unknown>, extra = {}) =>
    files.set(path, await encodeAssetDocument({ guid, type, name, version: versions.currentVersion(type), payload }, extra));
  const node = (id: string, type: string, data: Record<string, unknown> = {}) => ({ id, type, position: { x: 0, y: 0 }, data });
  const wire = (source: string, sourceHandle: string, target: string, targetHandle: string) =>
    ({ id: `${source}-${sourceHandle}-${target}-${targetHandle}`, source, sourceHandle, target, targetHandle });
  await save("assets/Guard.class.hasset", "5a7e0000-0000-4000-8000-0000000000e0", "Class", "Guard", {
    nodes: [
      node("begin", "flow.event.beginPlay"),
      node("move", "navigation.moveTo", { implicitSelf: true, "default:destination": { x: 600, y: 0, z: 300 } }),
      node("where", "transform.getLocation"), node("print", "debug.print", { "default:duration": 120 }),
    ],
    edges: [wire("begin", "execOut", "move", "execIn"), wire("move", "onFinished", "print", "execIn"), wire("where", "out", "print", "value")],
    members: [], components: [],
  }, { parentClass: "Actor" });
  await save("assets/Floor.model.hasset", MODEL, "Model", "Floor", {}, {
    headerPayload: { ...normalizeModelPayload({}) }, extraChunks: [{ id: "source", kind: "geometry", mime: "model/gltf-binary", data: floorGlb() }],
  });
  const scene = createDefaultScene();
  scene.actors = [
    ...scene.actors.filter((actor) => actor.id === scene.settings.defaultCameraActorId),
    createActor("navmesh", "NavMesh", { components: [{ id: "navmesh-c", classId: "NavMeshComponent", properties: { type: "dynamic" }, parentId: null, transform }] }),
    createActor("floor", "Floor", { components: [{ id: "floor-mesh", classId: "MeshComponent", properties: { assetGuid: MODEL }, parentId: null, transform }] }),
    createActor("guard", "Guard One", { classId: "Guard", transform: { ...transform, position: [-300, 0, 300] },
      components: [{ id: "guard-nav", classId: "NavAgentComponent", properties: { maxSpeed: 400 }, parentId: null, transform }] }),
  ];
  await save(MAIN_SCENE_FILE, "00000000-0000-4000-8000-000000000001", "Scene", "Main", scene as unknown as Record<string, unknown>);
  return files;
}

test("an agent walks over a Model's floor that no one baked, in Play and in a Preview Build", async ({ page }) => {
  test.setTimeout(300_000);
  await openMinimalTestProject(page, await project());
  await openMainScene(page);
  const reached = (overlay: ReturnType<Page["getByTestId"]>) => expect(overlay).toContainText(/x: (5[2-9]\d|60\d)[.,].* z: (29\d|30\d)/, { timeout: 60_000 });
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
