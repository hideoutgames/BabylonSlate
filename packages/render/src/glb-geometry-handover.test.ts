import { installAssetBytes } from "@haptic/assets";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, describe, expect, it, vi } from "vitest";
import { beginSlotModelAnimLoad, createModelActorRoot } from "./glb-anim";
import { engineGlbBlueprintCount, materializeEngineGlbBlueprint, rememberEngineGlbBlueprint } from "./glb-geometry-handover";
import { AssetContainer } from "@babylonjs/core/assetContainer";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import * as modelContainer from "./model-container";
import { encodeAnimatedLimbGlb, encodeTriangleGlb } from "./glb-test-fixtures";
import { skinnedRig, skinnedStrip } from "./skinned-test-fixtures";
import { Animation } from "@babylonjs/core/Animations/animation";
import { AnimationGroup } from "@babylonjs/core/Animations/animationGroup";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { createSnapshotSceneBinding } from "./snapshot-apply";
import { visualMeshes } from "./visual-meshes";

const engines: NullEngine[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const engine of engines.splice(0)) engine.dispose();
});

describe("Engine-scoped GLB blueprint handover", () => {
  it("reuses a decoded static GLB blueprint across Scenes on the same Engine without re-running LoadAssetContainerAsync", async () => {
    const engine = new NullEngine();
    engines.push(engine);
    const loadSpy = vi.spyOn(modelContainer, "loadModelContainer");
    const source = installAssetBytes(encodeTriangleGlb(), "model/gltf-binary");

    // First Scene (e.g. Editor Viewport): parses GLB once and remembers its CPU blueprint.
    const scene1 = new Scene(engine);
    const binding1 = createSnapshotSceneBinding();
    const root1 = createModelActorRoot(scene1, "actor-1");
    await beginSlotModelAnimLoad(scene1, binding1, 0, "crate", source, root1);
    const mesh1 = visualMeshes(root1)[0] as Mesh;
    const positions1 = Array.from(mesh1.getVerticesData(VertexBuffer.PositionKind)!);
    const normals1 = Array.from(mesh1.getVerticesData(VertexBuffer.NormalKind)!);
    const matIdx1 = modelContainer.modelMaterialIndexOf(mesh1);
    expect(loadSpy).toHaveBeenCalledTimes(1);
    expect(engineGlbBlueprintCount(engine)).toBe(1);
    scene1.dispose();

    // Second Scene on the same Engine (e.g. Play or restored Editor): materializes from CPU blueprint.
    const scene2 = new Scene(engine);
    const binding2 = createSnapshotSceneBinding();
    const root2 = createModelActorRoot(scene2, "actor-2");
    await beginSlotModelAnimLoad(scene2, binding2, 0, "crate", source, root2);
    const mesh2 = visualMeshes(root2)[0] as Mesh;
    expect(loadSpy).toHaveBeenCalledTimes(1);
    expect(Array.from(mesh2.getVerticesData(VertexBuffer.PositionKind)!)).toEqual(positions1);
    expect(Array.from(mesh2.getVerticesData(VertexBuffer.NormalKind)!)).toEqual(normals1);
    expect(modelContainer.modelMaterialIndexOf(mesh2)).toBe(matIdx1);
    scene2.dispose();

    // Disposing the Engine releases all retained CPU blueprints.
    engine.dispose();
    engines.pop();
    expect(engineGlbBlueprintCount(engine)).toBe(0);
  });

  it("reuses a node-animated GLB's blueprint, its clips intact, in a second Scene on the Engine", async () => {
    const engine = new NullEngine();
    engines.push(engine);
    const loadSpy = vi.spyOn(modelContainer, "loadModelContainer");
    const source = installAssetBytes(encodeAnimatedLimbGlb(), "model/gltf-binary");

    const scene1 = new Scene(engine);
    const binding1 = createSnapshotSceneBinding();
    await beginSlotModelAnimLoad(scene1, binding1, 0, "rig", source, createModelActorRoot(scene1, "rig-1"));
    expect(loadSpy).toHaveBeenCalledTimes(1);
    expect(engineGlbBlueprintCount(engine)).toBe(1);
    expect(binding1.slotPoseClips!.get(0)!.map((clip) => clip.name)).toEqual(["Wave"]);
    scene1.dispose();

    const scene2 = new Scene(engine);
    const binding2 = createSnapshotSceneBinding();
    await beginSlotModelAnimLoad(scene2, binding2, 0, "rig", source, createModelActorRoot(scene2, "rig-2"));
    expect(loadSpy).toHaveBeenCalledTimes(1);
    expect(binding2.slotPoseClips!.get(0)!.map((clip) => clip.name)).toEqual(["Wave"]);
    scene2.dispose();
  });

  it("materializes each clip's range, keys and node targets in the new Scene, isolated from the source keys", async () => {
    const engine = new NullEngine();
    engines.push(engine);
    const scene1 = new Scene(engine);
    const container1 = await modelContainer.loadModelContainer(scene1, encodeAnimatedLimbGlb(), "limb.glb");
    const source = container1.animationGroups[0]!;
    source.loopAnimation = true;
    source.speedRatio = 2;
    expect(rememberEngineGlbBlueprint(engine, "limb", container1)).toBe(true);
    const sourceKeys = source.targetedAnimations[0]!.animation.getKeys();
    const restY = (sourceKeys[0]!.value as Vector3).y;
    // A later write to the source's keys stays in the source Scene.
    (sourceKeys[sourceKeys.length - 1]!.value as Vector3).y = 50;
    scene1.dispose();

    const scene2 = new Scene(engine);
    new FreeCamera("camera", Vector3.Zero(), scene2);
    const container2 = materializeEngineGlbBlueprint(scene2, "limb")!;
    expect(container2.animationGroups.map((group) => group.name)).toEqual(["Wave"]);
    const group = container2.animationGroups[0]!;
    expect(scene2.animationGroups).not.toContain(group);
    expect([group.from, group.to, group.loopAnimation, group.speedRatio]).toEqual([source.from, source.to, true, 2]);
    const [channel] = group.targetedAnimations;
    const body = channel!.target as TransformNode;
    expect(body.name).toBe("body");
    expect(container2.meshes).toContain(body);
    expect(channel!.animation.targetProperty).toBe("position");
    expect(body.animations).toEqual([channel!.animation]);
    const keys = channel!.animation.getKeys();
    expect((keys[0]!.value as Vector3).y).toBe(restY);
    expect((keys[keys.length - 1]!.value as Vector3).y).toBeCloseTo(1);

    group.start(false, 1, group.to, group.to);
    scene2.render();
    expect(body.position.y).toBeCloseTo(1);
    group.stop();
    container2.dispose();
    scene2.dispose();
  });

  it("keeps a full glTF parse for skinned models and for clips that drive anything but a node's transform", () => {
    const engine = new NullEngine();
    engines.push(engine);
    const scene = new Scene(engine);
    const skinned = new AssetContainer(scene);
    const { skeleton } = skinnedRig(scene);
    const strip = skinnedStrip(scene, skeleton);
    skinned.meshes.push(strip);
    skinned.rootNodes.push(strip);
    skinned.skeletons.push(skeleton);
    expect(rememberEngineGlbBlueprint(engine, "skinned", skinned)).toBe(false);

    const tinted = new AssetContainer(scene);
    const mesh = new Mesh("tinted", scene);
    mesh.setVerticesData(VertexBuffer.PositionKind, [0, 0, 0, 1, 0, 0, 0, 1, 0]);
    tinted.meshes.push(mesh);
    tinted.rootNodes.push(mesh);
    const group = new AnimationGroup("Fade", scene);
    const visibility = new Animation("fade", "visibility", 60, Animation.ANIMATIONTYPE_FLOAT);
    visibility.setKeys([{ frame: 0, value: 1 }, { frame: 60, value: 0 }]);
    group.addTargetedAnimation(visibility, mesh);
    tinted.animationGroups.push(group);
    expect(rememberEngineGlbBlueprint(engine, "tinted", tinted)).toBe(false);
    expect(engineGlbBlueprintCount(engine)).toBe(0);
  });

  it("preserves mesh sideOrientation and disabled node state across handover", () => {
    const engine = new NullEngine();
    engines.push(engine);
    const scene1 = new Scene(engine);
    const container1 = new AssetContainer(scene1);
    const meshDefault = new Mesh("default-side", scene1);
    const meshOverride = new Mesh("override-side", scene1);
    const vd = new VertexData();
    vd.positions = [0, 0, 0, 1, 0, 0, 0, 1, 0];
    vd.indices = [0, 1, 2];
    vd.applyToMesh(meshDefault);
    vd.applyToMesh(meshOverride);
    const defaultSide = meshDefault.sideOrientation;
    meshOverride.sideOrientation = Mesh.BACKSIDE;
    meshOverride.setEnabled(false);
    scene1.removeMesh(meshDefault, false);
    scene1.removeMesh(meshOverride, false);
    container1.meshes.push(meshDefault, meshOverride);
    container1.rootNodes.push(meshDefault, meshOverride);

    expect(rememberEngineGlbBlueprint(engine, "side-and-enabled", container1)).toBe(true);
    scene1.dispose();

    const scene2 = new Scene(engine);
    const container2 = materializeEngineGlbBlueprint(scene2, "side-and-enabled")!;
    expect(container2).not.toBeNull();
    const outDefault = container2.meshes.find((m) => m.name === "default-side") as Mesh;
    const outOverride = container2.meshes.find((m) => m.name === "override-side") as Mesh;
    expect(outDefault.sideOrientation).toBe(defaultSide);
    expect(outDefault.isEnabled(false)).toBe(true);
    expect(outOverride.sideOrientation).toBe(Mesh.BACKSIDE);
    expect(outOverride.isEnabled(false)).toBe(false);
    scene2.dispose();
  });
});
