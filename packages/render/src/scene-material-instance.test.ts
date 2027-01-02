import { afterEach, describe, expect, it, vi } from "vitest";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import type { Effect } from "@babylonjs/core/Materials/effect";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { TextureBlock } from "@babylonjs/core/Materials/Node/Blocks/Dual/textureBlock";
import {
  createActor, createDefaultScene, createMeshComponent, identitySerializedTransform, parseDecalProperties, type MaterialParameterValue, type SerializedScene,
} from "@haptic/core";
import { createDefaultMaterialDocument } from "@haptic/shader-graph";
import { EditorSceneSync } from "./editor-scene-sync";
import { encodeTriangleGlb } from "./glb-test-fixtures";
import { instanceParameterOf } from "./instance-parameters";
import { setSceneInstancing } from "./instance-pool";
import { isMaterialFallback } from "./material-fallback";
import { MaterialLibrary } from "./material-library";
import { applySceneToBabylonScene, editorComponentMeshName, editorMeshName } from "./scene-loader";
import { applyAuthoredMaterialInstance, authoredMaterialInstancePreparation } from "./authored-material-instance";
import type { MeshAssetContext } from "./mesh-assets";
import { isUnlitMaterial } from "./unlit-material";
import { visualMeshes } from "./visual-meshes";
import { drawnBlock, nodeBlockName } from "./test-support/material-node-blocks";

const disposers: Array<() => void> = [];
afterEach(() => { while (disposers.length) disposers.pop()?.(); vi.restoreAllMocks(); });

function parameterDocument() {
  const document = createDefaultMaterialDocument();
  document.nodes.push({ id: "roughness", type: "param.float", position: { x: 0, y: 0 },
    properties: { name: "Roughness", value: [0.5] } });
  document.edges.push({ id: "roughness-output", sourceNodeId: "roughness", sourcePinId: "out",
    targetNodeId: "output", targetPinId: "roughness" });
  return document;
}

function sceneDocument(parameters?: Record<string, MaterialParameterValue>): SerializedScene {
  const component = createMeshComponent("body", "box");
  component.properties.materialGuid = "material";
  if (parameters) component.materialInstance = { materialGuid: "material", parameters };
  return { ...createDefaultScene(), actors: [createActor("actor", "Actor", { components: [component] })] };
}

function fixture(document = parameterDocument(), libraryOptions: ConstructorParameters<typeof MaterialLibrary>[0] = {}) {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const library = new MaterialLibrary(libraryOptions);
  const assets: MeshAssetContext = {
    resolveMaterial: (guid, options) => guid === "material" ? library.resolve(scene, guid, document, options) : null,
    releaseMaterialInstance: (key, guid) => library.releaseInstance(key, guid),
    validateMaterialParameter: (guid, name, value) => guid === "material" && library.acceptsParameter(document, name, value),
  };
  const sync = new EditorSceneSync(scene, undefined, assets);
  disposers.push(() => { sync.dispose(); library.dispose(); scene.dispose(); engine.dispose(); });
  return { engine, scene, library, assets, sync };
}

describe("saved component material instances", () => {
  it("loads private uniforms, preserves shared defaults, and releases overrides on Undo and actor deletion", async () => {
    const f = fixture();
    const authored = sceneDocument({ Roughness: { kind: "float", value: 0.2 } });
    const second = structuredClone(authored.actors[0]!);
    second.id = "other";
    second.components[0]!.materialInstance!.parameters.Roughness = { kind: "float", value: 0.8 };
    authored.actors.push(second);
    const before = JSON.stringify(authored);
    f.sync.apply(authored);
    await f.sync.whenEditorModelsReady();
    const firstMaterial = f.sync.meshForActor("actor")!.material as NodeMaterial;
    const otherMaterial = f.sync.meshForActor("other")!.material as NodeMaterial;
    const shared = f.library.materialFor(f.scene, "material")!;
    expect(firstMaterial).not.toBe(shared);
    expect(firstMaterial).not.toBe(otherMaterial);
    expect(drawnBlock(firstMaterial, nodeBlockName(parameterDocument(), "roughness")).value).toBe(0.2);
    expect(drawnBlock(otherMaterial, nodeBlockName(parameterDocument(), "roughness")).value).toBe(0.8);
    expect(drawnBlock(shared, nodeBlockName(parameterDocument(), "roughness")).value).toBe(0.5);
    expect(JSON.stringify(authored)).toBe(before);

    const restored = structuredClone(authored);
    delete restored.actors[0]!.components[0]!.materialInstance;
    f.sync.apply(restored);
    expect(f.sync.meshForActor("actor")!.material).toBe(shared);
    expect(f.scene.materials).not.toContain(firstMaterial);
    expect(f.scene.materials).toContain(otherMaterial);
    f.sync.apply({ ...restored, actors: [restored.actors[0]!] });
    expect(f.scene.materials).not.toContain(otherMaterial);
    expect(f.scene.materials).toContain(shared);
  });

  it("draws the checkerboard for a component with values of its own while its Material does not compile", async () => {
    const document = parameterDocument();
    const intact = document.nodes;
    document.nodes = [...intact, { id: "bogus", type: "math.doesNotExist", position: { x: 0, y: 0 }, properties: {} }];
    const f = fixture(document);
    const authored = sceneDocument({ Roughness: { kind: "float", value: 0.2 } });
    f.sync.apply(authored);
    await f.sync.whenEditorModelsReady();
    const mesh = f.sync.meshForActor("actor")!;
    expect(isMaterialFallback(mesh.material)).toBe(true);
    await expect(authoredMaterialInstancePreparation(mesh) ?? Promise.resolve()).resolves.toBeUndefined();
  });

  it("gives a mesh back what it drew before its own values, also after its own Material failed meanwhile", async () => {
    const f = fixture(undefined, { onTextureError: vi.fn() });
    const mesh = MeshBuilder.CreateBox("body", {}, f.scene), shared = mesh.material = f.assets.resolveMaterial!("material", { scene: f.scene });
    const values = async (roughness?: number) => {
      applyAuthoredMaterialInstance(mesh, sceneDocument(roughness === undefined ? undefined : { Roughness: { kind: "float", value: roughness } }).actors[0]!.components[0]!, f.assets);
      await authoredMaterialInstancePreparation(mesh);
      return mesh.material as NodeMaterial;
    };
    const own = await values(0.2), log = "FRAGMENT SHADER ERROR: 0:2: syntax error";
    expect(own).not.toBe(shared);
    own.onError?.({ getCompilationError: () => log } as Effect, log);
    await vi.waitFor(() => expect(isMaterialFallback(mesh.material)).toBe(true));
    // Another value, which fails as well, and then none.
    expect(isMaterialFallback(await values(0.4))).toBe(true);
    expect(await values()).toBe(shared);
    expect(f.scene.materials).toContain(shared);
  });

  it("leaves a decal's guide its own material when the decal has values of its own, which the decal pass draws", () => {
    const f = fixture();
    const decal = createActor("decal", "Decal", { components: [{ id: "projector", classId: "DecalComponent", parentId: null, transform: identitySerializedTransform(),
      properties: { ...parseDecalProperties({ materialGuid: "material" }) } }] });
    const guide = (parameters?: Record<string, MaterialParameterValue>) => {
      const actor = structuredClone(decal);
      if (parameters) actor.components[0]!.materialInstance = { materialGuid: "material", parameters };
      f.sync.apply({ ...createDefaultScene(), actors: [actor] });
      return f.scene.getMeshByName(editorComponentMeshName("decal", "projector")) as Mesh;
    };
    const drawn = guide().material!.name;
    const own = guide({ Roughness: { kind: "float", value: 0.2 } });
    expect(authoredMaterialInstancePreparation(own)).toBeUndefined();
    expect(own.material!.name).toBe(drawn);
  });
  it("keeps the private material without announcing a change when the scene is applied again, moved or extended", async () => {
    const f = fixture();
    const authored = sceneDocument({ Roughness: { kind: "float", value: 0.2 } });
    f.sync.apply(authored);
    await f.sync.whenEditorModelsReady();
    const visual = f.sync.meshForActor("actor")!;
    const privateMaterial = visual.material;
    expect(privateMaterial).not.toBe(f.library.materialFor(f.scene, "material"));
    const changed = vi.fn();
    visual.onMaterialChangedObservable.add(changed);

    // The component override assigns the shared Material before the saved instance replaces it.
    f.sync.apply(structuredClone(authored));
    const moved = structuredClone(authored);
    moved.actors[0]!.transform.position = [1, 2, 3];
    f.sync.apply(moved);
    f.sync.apply({ ...moved, actors: [...moved.actors, createActor("other", "Other")] });
    await f.sync.whenEditorModelsReady();
    expect(changed).not.toHaveBeenCalled();
    expect(f.sync.meshForActor("actor")!.material).toBe(privateMaterial);

    // A changed value is announced once, when the replacement is published.
    const retuned = structuredClone(moved);
    retuned.actors[0]!.components[0]!.materialInstance!.parameters.Roughness = { kind: "float", value: 0.9 };
    f.sync.apply(retuned);
    await f.sync.whenEditorModelsReady();
    expect(f.sync.meshForActor("actor")!.material).not.toBe(privateMaterial);
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it.each([["Per Instance", true], ["other", false]] as const)("draws a Model with its saved %s values as soon as it has loaded, and without them once they clear", async (_kind, perInstance) => {
    const document = parameterDocument();
    document.nodes.find((node) => node.id === "roughness")!.properties = { name: "Roughness", value: [0.5], perInstance };
    const f = fixture(document);
    f.engine.getCaps().instancedArrays = true;
    setSceneInstancing(f.scene, true);
    f.sync.setMeshAssets({ modelBytes: new Map([["statue", encodeTriangleGlb()]]) });
    const statue = (roughness?: number) => {
      const scene = sceneDocument(roughness === undefined ? undefined : { Roughness: { kind: "float", value: roughness } });
      scene.actors[0]!.components[0]!.properties.assetGuid = "statue";
      return scene;
    };
    /** The Roughness the Model's one mesh draws with: its own instance value, or its Material's. */
    const drawn = () => {
      const leaf = visualMeshes(f.sync.meshForActor("actor")!)[0]!;
      expect(leaf).toBeInstanceOf(InstancedMesh);
      const parameter = instanceParameterOf(leaf.material!, "Roughness");
      return parameter ? leaf.instancedBuffers[parameter.attribute]
        : drawnBlock(leaf.material, nodeBlockName(document, "roughness")).value;
    };
    f.sync.apply(statue(0.2));
    await f.sync.whenEditorModelsReady();
    expect(drawn()).toBe(0.2);
    f.sync.apply(statue());
    await f.sync.whenEditorModelsReady();
    expect(drawn()).toBe(0.5);
    f.sync.apply(statue(0.8));
    await f.sync.whenEditorModelsReady();
    expect(drawn()).toBe(0.8);
  });

  it.each(["ui", "surface"] as const)("gives a 2D Material's saved values a private %s Material only in the User Interface domain", async (domain) => {
    const document = createDefaultMaterialDocument("Widget", domain);
    document.nodes.push({ id: "fade", type: "param.float", position: { x: 0, y: 0 }, properties: { name: "Fade", value: [0.5] } });
    document.edges.push({ id: "fade-output", sourceNodeId: "fade", sourcePinId: "out", targetNodeId: "output",
      targetPinId: domain === "ui" ? "opacity" : "roughness" });
    const f = fixture(document);
    f.sync.apply({ ...createDefaultScene(), actors: [createActor("actor", "Banner", { classId: "SceneLayerActor", components: [{
      id: "banner", classId: "2DMaterialComponent", properties: { materialGuid: "material", hitTest: "ignore" },
      materialInstance: { materialGuid: "material", parameters: { Fade: { kind: "float", value: 0.2 } } },
    }] })] });
    await f.sync.whenEditorModelsReady();
    const material = f.sync.meshForActor("actor")!.material;
    if (domain === "ui") {
      expect(material).not.toBe(f.library.materialFor(f.scene, "material", { unlit: true }));
      expect(drawnBlock(material, nodeBlockName(document, "fade")).value).toBe(0.2);
    } else {
      // Not drawn, and no private copy made for it: the plane keeps its unlit look.
      expect(isUnlitMaterial(material)).toBe(true);
      expect(f.scene.materials.filter((entry) => entry.metadata?.materialDomain === "surface")).toHaveLength(1);
    }
  });

  it("reapplies saved values on a full scene load and ignores values for a different assignment", async () => {
    const f = fixture();
    const authored = sceneDocument({ Roughness: { kind: "float", value: 0.3 } });
    applySceneToBabylonScene(f.scene, authored, f.assets);
    const visual = f.scene.getMeshByName(editorMeshName("actor"))!;
    await authoredMaterialInstancePreparation(visual as import("@babylonjs/core").Mesh);
    const material = visual.material as NodeMaterial;
    expect(drawnBlock(material, nodeBlockName(parameterDocument(), "roughness")).value).toBe(0.3);
    applySceneToBabylonScene(f.scene, { ...authored, actors: [] }, f.assets);
    expect(f.scene.materials).not.toContain(material);

    authored.actors[0]!.components[0]!.materialInstance!.materialGuid = "previous-assignment";
    f.sync.apply(authored);
    await f.sync.whenEditorModelsReady();
    expect(f.sync.meshForActor("actor")!.material).toBe(f.library.materialFor(f.scene, "material"));
    expect(drawnBlock(f.library.materialFor(f.scene, "material")!, nodeBlockName(parameterDocument(), "roughness")).value).toBe(0.5);
  });

  it("keeps the working private material on texture failure and cancels a superseded texture lease", async () => {
    const document = createDefaultMaterialDocument();
    document.nodes.push(
      { id: "texture", type: "param.texture", position: { x: 0, y: 0 }, properties: { name: "Albedo", textureGuid: "working" } },
      { id: "uv", type: "input.uv", position: { x: 0, y: 0 }, properties: {} },
      { id: "sample", type: "texture.sample", position: { x: 0, y: 0 }, properties: {} },
    );
    document.edges = document.edges.filter((edge) => edge.id !== "e-color-output");
    document.edges.push(
      { id: "texture-sample", sourceNodeId: "texture", sourcePinId: "out", targetNodeId: "sample", targetPinId: "texture" },
      { id: "uv-sample", sourceNodeId: "uv", sourcePinId: "uv", targetNodeId: "sample", targetPinId: "uv" },
      { id: "sample-output", sourceNodeId: "sample", sourcePinId: "rgb", targetNodeId: "output", targetPinId: "baseColor" },
    );
    let reject!: (error: Error) => void;
    let finish!: () => void;
    const failed = new Promise<void>((_yes, no) => { reject = no; });
    const cancelled = new Promise<void>((yes) => { finish = yes; });
    const leases = new Map<string, number>();
    const f = fixture(document, {
      textureIdentity: (guid) => guid,
      acquireTexture: (guid) => {
        leases.set(guid, (leases.get(guid) ?? 0) + 1);
        let released = false;
        return { key: guid, resource: texture, ready: guid === "failed" ? failed : guid === "cancelled" ? cancelled : Promise.resolve(),
          release: () => { if (!released) { released = true; leases.set(guid, leases.get(guid)! - 1); } } };
      },
    });
    const texture = RawTexture.CreateRGBATexture(new Uint8Array([255, 255, 255, 255]), 1, 1, f.scene);
    texture.getInternalTexture()!.isReady = true;
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const working = sceneDocument({ Albedo: { kind: "texture", textureAssetGuid: "working" } });
    f.sync.apply(working);
    await f.sync.whenEditorModelsReady();
    const previous = f.sync.meshForActor("actor")!.material as NodeMaterial;
    const replacement = (guid: string) => sceneDocument({ Albedo: { kind: "texture", textureAssetGuid: guid } });
    f.sync.apply(replacement("failed"));
    const readiness = f.sync.whenEditorModelsReady();
    expect(f.sync.meshForActor("actor")!.material).toBe(previous);
    reject(new Error("Texture admission failed"));
    await expect(readiness).rejects.toThrow("Texture admission failed");
    expect(f.sync.meshForActor("actor")!.material).toBe(previous);
    expect((previous.getBlockByName(nodeBlockName(document, "sample")) as TextureBlock).texture).toBe(texture);
    expect(leases.get("failed")).toBe(0);

    f.sync.apply(replacement("cancelled"));
    const superseded = f.sync.whenEditorModelsReady();
    f.sync.apply(working);
    await superseded;
    finish();
    await f.sync.whenEditorModelsReady();
    expect(f.sync.meshForActor("actor")!.material).toBe(previous);
    expect(leases.get("cancelled")).toBe(0);
    f.sync.apply({ ...working, actors: [] });
    expect(f.scene.materials).not.toContain(previous);
  });
});
