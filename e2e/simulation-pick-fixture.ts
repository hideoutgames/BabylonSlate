import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { createActor, createDefaultScene, createMeshComponent, identitySerializedTransform, MAIN_SCENE_FILE, PROJECT_FILE } from "../packages/core/src/index";
import { createDefaultMaterialDocument } from "../packages/shader-graph/src/document";

/**
 * A blue box its Material draws 3 m right of its rest shape, as a skeleton, a morph or waves would, and a green one that
 * stands where the blue one's rest shape is, behind it.
 */
export async function simulationPickProject() {
  const files = await minimalProjectFiles();
  const migrations = createDefaultMigrationRegistry();
  const shiftedGuid = "00000000-0000-4000-8000-000000000081";
  const plainGuid = "00000000-0000-4000-8000-000000000082";
  const material = (name: string, color: [number, number, number]) => {
    const document = createDefaultMaterialDocument(name);
    document.shadingModel = "unlit";
    document.nodes.find((node) => node.id === "baseColor")!.properties.value = color;
    return document;
  };
  const shifted = material("Shifted", [0, 0, 1]);
  shifted.boundsPadding = 300;
  shifted.nodes.push(
    { id: "shift", type: "const.float", position: { x: 0, y: 0 }, properties: { value: [300] } },
    { id: "offset", type: "vector.combine", position: { x: 0, y: 0 }, properties: {} },
  );
  shifted.edges.push(
    { id: "shift-offset", sourceNodeId: "shift", sourcePinId: "out", targetNodeId: "offset", targetPinId: "x" },
    { id: "offset-output", sourceNodeId: "offset", sourcePinId: "xyz", targetNodeId: "output", targetPinId: "worldPositionOffset" },
  );
  const cameraId = "pick-camera";
  const scene = createDefaultScene();
  scene.settings.environmentColor = [0, 0, 0];
  scene.settings.grid.showGrid = false;
  scene.settings.defaultCameraActorId = cameraId;
  const box = (id: string, name: string, z: number, materialGuid: string) => {
    const mesh = createMeshComponent(`${id}-mesh`, "box");
    mesh.properties.materialGuid = materialGuid;
    return createActor(id, name, { transform: { ...identitySerializedTransform(), position: [0, 0, z] }, components: [mesh] });
  };
  scene.actors = [
    createActor(cameraId, "Camera", {
      transform: { ...identitySerializedTransform(), position: [0, 0, -1000] },
      components: [{ id: "lens", classId: "CameraComponent", properties: { nearClip: 10, farClip: 10000, fieldOfView: 60 } }],
    }),
    box("shifted", "Shifted Box", 0, shiftedGuid),
    box("behind", "Box Behind", 200, plainGuid),
  ];
  const project = JSON.parse(new TextDecoder().decode(files.get(PROJECT_FILE)!));
  // The spec finds each box by its pure colour: no tone curve.
  project.settings.render.effects = { ...project.settings.render.effects, colorPipeline: { mode: "displaySpace" }, toneMapping: "none" };
  files.set(PROJECT_FILE, new TextEncoder().encode(JSON.stringify(project)));
  const assets = [
    { path: MAIN_SCENE_FILE, guid: "00000000-0000-4000-8000-000000000001", type: "Scene", name: "Main", payload: scene, dependencies: [shiftedGuid, plainGuid] },
    { path: "assets/Shifted.material.hasset", guid: shiftedGuid, type: "Material", name: "Shifted", payload: shifted, dependencies: [] },
    { path: "assets/Plain.material.hasset", guid: plainGuid, type: "Material", name: "Plain", payload: material("Plain", [0, 1, 0]), dependencies: [] },
  ];
  for (const asset of assets) files.set(asset.path, await encodeAssetDocument({
    ...asset, version: migrations.currentVersion(asset.type), payload: asset.payload as unknown as Record<string, unknown>,
  }, { dependencies: asset.dependencies }));
  return files;
}
